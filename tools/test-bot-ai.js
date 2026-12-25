// tools/test-bot-ai.js —— 服务端电脑玩家：备战期会装装备、决斗期会派随从并施放法术
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');

const ROOT = path.join(__dirname, '..');
const PORT = 9100 + Math.floor(Math.random() * 80);
const ROOM_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'wowtribes-bot-test-'));
const LEGACY = path.join(os.tmpdir(), 'wowtribes-bot-legacy-' + Date.now() + '.json');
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
    await sleep(80);
  }
  throw new Error('等待超时：' + label);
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
  try {
    await waitFor(async () => { try { return (await req('GET', '/api/meta')).ok; } catch (e) { return false; } }, 8000, '服务器启动');
    const H = await req('POST', '/api/rooms', { hostName: '主持', joinAsPlayer: false, hostSeeAll: true });
    ok(H.ok && H.hostToken, '创建纯主持房间（全可见）应成功');
    const rid = H.roomId, tk = H.hostToken;
    const a1 = await act(rid, tk, 'addSeat', { controller: 'server' });
    const a2 = await act(rid, tk, 'addSeat', { controller: 'server' });
    ok(a1.ok && a2.ok, '应能添加两名服务端电脑玩家');
    await act(rid, tk, 'setCfg', { eventCount: 1, startGold: 12, drawCost: 1 });
    const st = await act(rid, tk, 'startGame', {});
    ok(st.ok, '主持台应能开局：' + (st.msg || ''));

    // 1) 跑团：电脑自动选事件，主持台逐事件揭晓推进直到进入备战
    for (let step = 0; step < 30; step++) {
      const s = await state(rid, tk);
      const g = s.game;
      if (!g || g.phase !== 'adventure') break;
      const a = g.adventure;
      if (a.revealed) {
        ok((await act(rid, tk, 'nextEvent', {})).ok, '推进下一个事件应成功');
      } else {
        await waitFor(async () => {
          const st2 = await state(rid, tk);
          const aa = st2.game && st2.game.adventure;
          return aa && aa.revealed === false && st2.game.players.every(p => aa.choices && aa.choices[p.id] !== undefined);
        }, 5000, '电脑跑团选择');
        ok((await act(rid, tk, 'revealEvent', {})).ok, '揭晓事件应成功');
      }
      await sleep(60);
    }

    // 2) 备战：电脑抽卡、自动穿装备并标记完毕；全员准备后会自动进入决斗
    const prepS = await waitFor(async () => {
      const s = await state(rid, tk);
      const g = s.game;
      if (!g) return null;
      if (g.phase === 'duel') return s;
      if (g.phase === 'prep' && g.players.every(p => p.ready)) return s;
      return null;
    }, 12000, '电脑备战完成');
    const gp = prepS.game;
    ok(gp.players.every(p => p.spells.length > 0), '电脑备战应抽到法术，实际：' + gp.players.map(p => p.spells.length).join('/'));
    ok(gp.players.every(p => (p.equips || []).length === 0 || p.minions.every(m => (m.equips || []).length >= 1 + (m.extraEquipSlots || 0))), '电脑应把所有装得下的装备都装上（装不下的留背包），剩余：' + gp.players.map(p => (p.equips || []).length).join('/'));
    ok(gp.players.some(p => p.minions.some(m => (m.equips || []).length > 0)), '电脑随从身上应能看到已装备的装备');
    const eqOnField = gp.players.reduce((n, p) => n + p.minions.reduce((k, m) => k + (m.equips || []).length, 0), 0);
    ok(eqOnField >= 2, '两名电脑各至少装上装备，实际总数 ' + eqOnField);

    // 3) 决斗：全员准备后自动进入决斗（若还未进入则由主持台手动开始）
    if (prepS.game.phase === 'prep') {
      const sd = await act(rid, tk, 'startDuel', {});
      ok(sd.ok, '进入决斗应成功：' + (sd.msg || ''));
    }
    // #6：电脑结算完会立即确认进入下一小回合，战斗可能在轮询间隙已推进——用战报/历史与当前揭晓状态综合判断
    let sawSpellPick = 0, sawRevealed = null;
    const duelS = await waitFor(async () => {
      const s = await state(rid, tk);
      const g = s.game;
      if (!g || g.phase !== 'duel' || !g.duel) return null;
      const d = g.duel;
      for (const f of d.fields || []) for (const pid of f.players) {
        const pk = (d.picks[f.id] || {})[pid] || {};
        if (pk.spell || pk.hasSpell) sawSpellPick++;
      }
      for (const h of (d.history || [])) {
        for (const f of (h.fields || [])) for (const pk of (f.picks || [])) if (pk.spell) sawSpellPick++;
      }
      const logs = (g.log || []).join('\n');
      if (d.revealed) sawRevealed = s;
      // 电脑已完成至少一场完整结算（含自动确认推进后落进 d.history 的结果）且有施法记录
      if (/施放「/.test(logs) && (d.history || []).length >= 1 && !d.pendingChoice) return s;
      return null;
    }, 12000, '电脑派遣并施法');
    const gd = duelS.game;
    ok(sawSpellPick > 0 || /施放「/.test((gd.log || []).join('\n')), '电脑应在战场派上法术');

    const curDuel = await state(rid, tk);
    if (curDuel.game.phase === 'duel' && !(curDuel.game.duel && curDuel.game.duel.revealed) && !((curDuel.game.duel || {}).history || []).length) {
      const rv = await act(rid, tk, 'resolve', {});
      ok(rv.ok, '揭晓结算应成功：' + (rv.msg || ''));
    }
    const after = await waitFor(async () => { const s = await state(rid, tk); return s.game && ((s.game.duel && (s.game.duel.revealed || (s.game.duel.history || []).length)) || s.game.phase !== 'duel') ? s : null; }, 6000, '结算完成');
    const logs = (after.game.log || []).join('\n') + '\n' + ((after.game.duel && after.game.duel.history) || []).map(h => JSON.stringify(h)).join('\n');
    ok(/施放「/.test(logs), '战报应出现电脑施放法术的记录');
    const resList = (after.game.duel && after.game.duel.results || []).length ? after.game.duel.results : (((after.game.duel || {}).history || []).slice(-1)[0] || {}).results || [];
    ok(resList.length > 0 || sawRevealed, '结算后应有各战场结果');
    const lines = resList.flatMap(r => (r.events || []));
    ok(lines.some(e => e.fn && /法术|烈焰|火球|冰|雷|治愈|祝福/.test(e.fn)) || /施放「/.test(logs), '结算明细/战报应能看到法术效果');
    console.log('电脑装备数', eqOnField, '施法战场数(含历史)', sawSpellPick, '结算战场数', resList.length);
  } catch (e) {
    fails++;
    console.log('测试异常：', e.message);
    console.log('服务器输出：\n' + srvLog.slice(-1500));
  } finally {
    try { srv.kill(); } catch (e) { }
    try { fs.rmSync(ROOM_DIR, { recursive: true, force: true }); } catch (e) { }
  }
  console.log(fails ? `✗ ${fails} 项失败` : '✓ 全部通过');
  process.exit(fails ? 1 : 0);
})();
