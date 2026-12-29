// tools/test-bot-replay-gate.js —— 全电脑房回放不被服务端提前推进截断
// 场景：主持台（或观战）有 SSE 在线观看时，电脑席位在结算完成后必须等客户端回放播完（E.duelFlowMs 量级）才确认推进下一小回合；
//       无人在线观看（纯后台电脑房）时不等待，保持极速推进。
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');

const ROOT = path.join(__dirname, '..');
const PORT = 9180 + Math.floor(Math.random() * 80);
const ROOM_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'wowtribes-gate-test-'));
const LEGACY = path.join(os.tmpdir(), 'wowtribes-gate-legacy-' + Date.now() + '.json');
let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log('  ✗ ' + m); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));

function req(method, p, body, token) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const r = http.request({
      host: '127.0.0.1', port: PORT,
      path: p + (token ? (p.includes('?') ? '&' : '?') + 'token=' + encodeURIComponent(token) : ''),
      method,
      headers: data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {},
    }, res => {
      let buf = '';
      res.on('data', d => buf += d);
      res.on('end', () => { try { resolve(JSON.parse(buf)); } catch (e) { resolve({ raw: buf, status: res.statusCode }); } });
    });
    r.on('error', reject);
    if (data) r.write(data);
    r.end();
  });
}
const act = (rid, token, type, args) => req('POST', '/api/rooms/' + rid + '/act', { type, args: args || {} }, token);
const state = (rid, token) => req('GET', '/api/rooms/' + rid + '/state', null, token);
async function waitFor(fn, ms, label) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const v = await fn();
    if (v) return v;
    await sleep(60);
  }
  throw new Error('等待超时：' + label);
}
// 模拟浏览器端观看（主持台页面走的就是这条 SSE 连接）
function openWatcher(rid, token) {
  const holder = { req: null, res: null };
  const r = http.request({ host: '127.0.0.1', port: PORT, path: '/api/rooms/' + rid + '/stream?token=' + encodeURIComponent(token), method: 'GET' });
  holder.req = r;
  r.on('response', res => { holder.res = res; res.on('data', () => { }); res.on('error', () => { }); res.on('close', () => { }); });
  r.on('error', () => { });
  r.end();
  holder.destroy = () => { try { r.destroy(); } catch (e) { } try { holder.res && holder.res.destroy(); } catch (e) { } };
  return holder;
}
// 客户端 flowPlanFor 的步数：每个战场 2 + 时间线事件数（权重均为 1）
function stepsOf(game) {
  const d = game && game.duel;
  if (!d || !Array.isArray(d.results)) return 0;
  return d.results.reduce((s, r) => {
    const n = (r.timeline && r.timeline.length) || (r.events && r.events.length) || 0;
    return s + 2 + n;
  }, 0);
}

(async () => {
  const srv = spawn(process.execPath, [path.join(ROOT, 'server', 'server.js'), String(PORT)], {
    cwd: ROOT,
    env: Object.assign({}, process.env, { ROOMS_DIR: ROOM_DIR, ROOM_FILE: LEGACY, CUSTOM_GROUPS_FILE: LEGACY + '.g', CUSTOM_CARDS_FILE: LEGACY + '.c', ROOM_TTL_HOURS: '999', LOBBY_TTL_HOURS: '999' }),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let srvLog = '';
  srv.stdout.on('data', d => srvLog += d);
  srv.stderr.on('data', d => srvLog += d);
  let watcher = null;
  try {
    await waitFor(async () => { try { return (await req('GET', '/api/meta')).ok; } catch (e) { return false; } }, 8000, '服务器启动');
    const H = await req('POST', '/api/rooms', { hostName: '主持', joinAsPlayer: false, hostSeeAll: true });
    ok(H.ok && H.hostToken, '创建纯主持房间应成功');
    const rid = H.roomId, tk = H.hostToken;
    ok((await act(rid, tk, 'addSeat', { controller: 'server' })).ok && (await act(rid, tk, 'addSeat', { controller: 'server' })).ok, '应能添加两名服务端电脑玩家');
    await act(rid, tk, 'setCfg', { eventCount: 1, startHp: 20, fReward: false });
    ok((await act(rid, tk, 'startGame', {})).ok, '主持台应能开局');

    // 跑团：电脑自动选，主持台逐事件揭晓推进
    for (let step = 0; step < 40; step++) {
      const s = await state(rid, tk);
      const g = s.game;
      if (!g || g.phase !== 'adventure') break;
      const a = g.adventure;
      if (a.revealed) await act(rid, tk, 'nextEvent', {});
      else {
        await waitFor(async () => {
          const st2 = await state(rid, tk);
          const aa = st2.game && st2.game.adventure;
          return aa && aa.revealed === false && st2.game.players.every(p => aa.choices && aa.choices[p.id] !== undefined);
        }, 6000, '电脑跑团选择');
        await act(rid, tk, 'revealEvent', {});
      }
      await sleep(50);
    }

    // 备战 → 决斗：电脑自己补齐并准备（若已进入决斗则跳过）
    await waitFor(async () => {
      const s = await state(rid, tk);
      const g = s.game;
      if (!g) return false;
      if (g.phase === 'duel') return true;
      if (g.phase === 'prep' && g.players.every(p => p.ready)) { await act(rid, tk, 'startDuel', {}); return true; }
      return false;
    }, 20000, '电脑备战完成并进入决斗');

    // 打开观看端 SSE（主持台页面 / 观战页面在线的等价条件）
    watcher = openWatcher(rid, tk);
    await sleep(150);

    // 等到本小回合结算完成（revealed 且无抉择/无 resolving）
    const rev = await waitFor(async () => {
      const s = await state(rid, tk);
      const g = s.game, d = g && g.duel;
      if (g && g.phase === 'duel' && d && d.revealed && !d.resolving && !d.pendingChoice) return { t: Date.now(), sub: d.sub, round: d.round, steps: stepsOf(g), phase: g.phase };
      return null;
    }, 20000, '首次结算完成');
    const expectMs = Math.max(0, (rev.steps - 1) * 1500);
    const nextSub = await waitFor(async () => {
      const s = await state(rid, tk);
      const g = s.game, d = g && g.duel;
      if (!g || g.phase !== 'duel' || !d) return { t: Date.now(), ended: true };
      if (d.round !== rev.round || d.sub !== rev.sub || !d.revealed) return { t: Date.now() };
      return null;
    }, 60000, '观看时推进下一小回合');
    const dtWatch = nextSub.t - rev.t;
    ok(dtWatch >= expectMs * 0.85, `有观看端时，电脑应等回放播完再推进：步数 ${rev.steps}，期望约 ${expectMs}ms，实际 ${dtWatch}ms`);

    // 关闭观看端：无人在线时电脑立即推进（不应再等待回放）
    try { watcher.destroy(); } catch (e) { }
    watcher = null;
    await sleep(200);
    const rev2 = await waitFor(async () => {
      const s = await state(rid, tk);
      const g = s.game, d = g && g.duel;
      if (g && g.phase === 'duel' && d && d.revealed && !d.resolving && !d.pendingChoice) return { t: Date.now(), sub: d.sub, round: d.round, steps: stepsOf(g) };
      return null;
    }, 60000, '第二次结算完成（无观看）');
    const expect2 = Math.max(0, (rev2.steps - 1) * 1500);
    const nextSub2 = await waitFor(async () => {
      const s = await state(rid, tk);
      const g = s.game, d = g && g.duel;
      if (!g || g.phase !== 'duel' || !d) return { t: Date.now(), ended: true };
      if (d.round !== rev2.round || d.sub !== rev2.sub || !d.revealed) return { t: Date.now() };
      return null;
    }, 20000, '无观看时推进下一小回合');
    const dtNoWatch = nextSub2.t - rev2.t;
    ok(dtNoWatch < Math.max(6000, expect2 * 0.6), `无观看端时电脑应继续极速推进（不等回放）：期望回放约 ${expect2}ms，实际推进 ${dtNoWatch}ms`);
    console.log(`  观看端等待：步数=${rev.steps} 期望≈${expectMs}ms 实际=${dtWatch}ms`);
    console.log(`  无观看推进：步数=${rev2.steps} 期望回放≈${expect2}ms 实际=${dtNoWatch}ms`);
  } catch (e) {
    fails++;
    console.log('测试异常：', e.message);
    console.log('服务器输出：\n' + srvLog.slice(-1200));
  } finally {
    try { if (watcher) watcher.destroy(); } catch (e) { }
    try { srv.kill(); } catch (e) { }
    try { fs.rmSync(ROOM_DIR, { recursive: true, force: true }); } catch (e) { }
  }
  console.log(fails ? `✗ ${fails} 项失败` : '✓ 全部通过');
  process.exit(fails ? 1 : 0);
})();
