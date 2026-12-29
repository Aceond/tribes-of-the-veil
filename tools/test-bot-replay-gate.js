// tools/test-bot-replay-gate.js —— 回放强制播完门控（全电脑房 / 联机多端）
// 规则：结算完成后，当前所有在线客户端（主持台 / 玩家 / 观战）都回报「回放已播完」(/replayDone) 后，电脑才确认、才推进下一小回合；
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
const replayDone = (rid, token, d) => req('POST', '/api/rooms/' + rid + '/replayDone', { round: d.round, sub: d.sub }, token);
async function waitFor(fn, ms, label) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const v = await fn();
    if (v) return v;
    await sleep(50);
  }
  throw new Error('等待超时：' + label);
}
// 模拟浏览器端观看（主持台 / 玩家 / 观战页面走的就是这条 SSE 连接）
function openWatcher(rid, token) {
  const holder = { req: null, res: null };
  const r = http.request({ host: '127.0.0.1', port: PORT, path: '/api/rooms/' + rid + '/stream?token=' + encodeURIComponent(token), method: 'GET' });
  holder.req = r;
  r.on('response', res => { holder.res = res; res.on('data', () => { }); res.on('error', () => { }); });
  r.on('error', () => { });
  r.end();
  holder.destroy = () => { try { r.destroy(); } catch (e) { } try { holder.res && holder.res.destroy(); } catch (e) { } };
  return holder;
}
function duelSig(g) {
  const d = g && g.duel;
  if (!d) return '';
  return d.round + '-' + d.sub;
}
const revealedComplete = g => { const d = g && g.duel; return !!(g && g.phase === 'duel' && d && d.revealed && !d.resolving && !d.pendingChoice); };

(async () => {
  const srv = spawn(process.execPath, [path.join(ROOT, 'server', 'server.js'), String(PORT)], {
    cwd: ROOT,
    env: Object.assign({}, process.env, { ROOMS_DIR: ROOM_DIR, ROOM_FILE: LEGACY, CUSTOM_GROUPS_FILE: LEGACY + '.g', CUSTOM_CARDS_FILE: LEGACY + '.c', ROOM_TTL_HOURS: '999', LOBBY_TTL_HOURS: '999' }),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let srvLog = '';
  srv.stdout.on('data', d => srvLog += d);
  srv.stderr.on('data', d => srvLog += d);
  let wHost = null, wSpec = null;
  try {
    await waitFor(async () => { try { return (await req('GET', '/api/meta')).ok; } catch (e) { return false; } }, 8000, '服务器启动');
    const H = await req('POST', '/api/rooms', { hostName: '主持', joinAsPlayer: false, hostSeeAll: true });
    ok(H.ok && H.hostToken, '创建纯主持房间应成功');
    const rid = H.roomId, tk = H.hostToken, code = H.code;
    ok((await act(rid, tk, 'addSeat', { controller: 'server' })).ok && (await act(rid, tk, 'addSeat', { controller: 'server' })).ok, '应能添加两名服务端电脑玩家');
    await act(rid, tk, 'setCfg', { eventCount: 1, startHp: 20, fReward: false });
    ok((await act(rid, tk, 'startGame', {})).ok, '主持台应能开局');

    // 跑团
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
      await sleep(40);
    }
    // 备战 → 决斗
    await waitFor(async () => {
      const s = await state(rid, tk);
      const g = s.game;
      if (!g) return false;
      if (g.phase === 'duel') return true;
      if (g.phase === 'prep' && g.players.every(p => p.ready)) { await act(rid, tk, 'startDuel', {}); return true; }
      return false;
    }, 20000, '电脑备战完成并进入决斗');

    // 打开两个观看端：主持台 + 观战
    const spec = await req('POST', '/api/rooms/' + rid + '/watch', { code, name: '观战甲' });
    ok(spec.ok && spec.token, '观战令牌应成功获取');
    wHost = openWatcher(rid, tk);
    wSpec = openWatcher(rid, spec.token);
    await sleep(150);

    // 1) 首次结算完成：两个观看端都未回报 → 电脑不得确认推进
    const rev1 = await waitFor(async () => {
      const s = await state(rid, tk);
      if (revealedComplete(s.game)) { const d = s.game.duel; return { round: d.round, sub: d.sub }; }
      return null;
    }, 20000, '首次结算完成');
    await sleep(1600);
    const held1 = await state(rid, tk);
    ok(duelSig(held1.game) === rev1.round + '-' + rev1.sub && held1.game.duel.revealed, '无人回报回放完成时，电脑应停在当前小回合不推进');

    // 2) 只有主持台回报（观战未回报）→ 仍需等待
    await replayDone(rid, tk, rev1);
    await sleep(1200);
    const held2 = await state(rid, tk);
    ok(duelSig(held2.game) === rev1.round + '-' + rev1.sub && held2.game.duel.revealed, '只有主持台回报「看完」时仍应等待观战端，不推进');

    // 3) 观战也回报「看完」→ 立刻推进（远小于 1× 回放时长，证明是回执驱动）
    const tAck = Date.now();
    await replayDone(rid, spec.token, rev1);
    const adv1 = await waitFor(async () => {
      const s = await state(rid, tk);
      return s.game && s.game.phase === 'duel' && duelSig(s.game) !== rev1.round + '-' + rev1.sub ? { t: Date.now(), sig: duelSig(s.game) } : null;
    }, 3000, '两端都回报后推进下一小回合');
    ok(adv1.t - tAck < 1500, `所有在线端回报「看完」后应立即推进（实际 ${adv1.t - tAck}ms）`);

    // 4) 关闭观看端：无人在线 → 不再等待回放，电脑直接推进（下一小回合切换只需几毫秒~百毫秒级，而不是 1× 回放时长）
    wHost.destroy(); wHost = null;
    wSpec.destroy(); wSpec = null;
    await sleep(150);
    const s0 = await state(rid, tk);
    const sig0 = duelSig(s0.game);
    const t0 = Date.now();
    const adv2 = await waitFor(async () => {
      const s = await state(rid, tk);
      const g = s.game;
      if (!g || g.phase !== 'duel' || !g.duel) return { t: Date.now(), ended: true };
      return duelSig(g) !== sig0 ? { t: Date.now() } : null;
    }, 6000, '无观看端时推进下一小回合');
    const dtNoWatch = adv2.t - t0;
    ok(dtNoWatch < 4000, `无观看端时应保持极速推进（不等回放），实际 ${dtNoWatch}ms`);
    console.log(`  有观看端：停留 1600ms 未推进 → 主持回报后仍等待 → 观战回报后 ${adv1.t - tAck}ms 推进`);
    console.log(`  无观看端：结算切换仅 ${dtNoWatch}ms（不等回放）`);
  } catch (e) {
    fails++;
    console.log('测试异常：', e.message);
    console.log('服务器输出：\n' + srvLog.slice(-1200));
  } finally {
    try { if (wHost) wHost.destroy(); } catch (e) { }
    try { if (wSpec) wSpec.destroy(); } catch (e) { }
    try { srv.kill(); } catch (e) { }
    try { fs.rmSync(ROOM_DIR, { recursive: true, force: true }); } catch (e) { }
  }
  console.log(fails ? `✗ ${fails} 项失败` : '✓ 全部通过');
  process.exit(fails ? 1 : 0);
})();
