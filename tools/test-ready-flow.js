// tools/test-ready-flow.js —— 全员准备按钮 + 自动推进（无需主持台点下一步）
// Part A：动作层（离线单机同款逻辑）——准备校验、准备后操作撤销准备、全员准备自动开局 / 自动结算
// Part B：联机服务器——全员准备自动进入决斗、全员派满+准备自动揭晓、揭晓后自动进入下一小回合
const fs = require('fs');
const path = require('path');
const os = require('os');
const http = require('http');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const WEB = path.join(ROOT, 'web');
global.window = {
  CARDS: JSON.parse(fs.readFileSync(path.join(WEB, 'data/cards.json'), 'utf8')),
  RACES: JSON.parse(fs.readFileSync(path.join(WEB, 'data/races.json'), 'utf8')),
  EVENTS: JSON.parse(fs.readFileSync(path.join(WEB, 'data/events.json'), 'utf8')),
  EVENT_GROUPS: require(path.join(WEB, 'data/groups.json')),
};
global.localStorage = { getItem: () => null, setItem: () => { } };
require(path.join(WEB, 'js/engine.js'));
require(path.join(WEB, 'js/actions.js'));
const E = global.window.Engine;
const A = global.window.Actions;
const CARDS = global.window.CARDS;
const RACES = global.window.RACES;

let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log('  ✗ ' + m); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const unitCard = CARDS.find(c => c.type === 'minion' && c.rarity === 'common' && c.race === 'human') || CARDS.find(c => c.type === 'minion');
const races = RACES.filter(r => r.id && r.id !== 'neutral' && r.playable !== false).map(r => r.id);

function makePrepGame(n = 3) {
  const G = E.newGame({ playerCount: n, allowEmpty: true, fReward: false });
  for (let i = 0; i < n; i++) E.setRace(G, i, races[i % races.length]);
  E.startAdventure(G);
  let guard = 0;
  while (G.phase === 'adventure' && guard++ < 50) {
    E.currentEvent(G);
    G.players.forEach(p => E.choose(G, p.id, 0));
    E.revealEvent(G); E.nextEvent(G);
  }
  ok(G.phase === 'prep', '测试局应进入备战阶段，实际 ' + G.phase);
  return G;
}
function fillMinions(G, pid) {
  const p = G.players[pid];
  let guard = 0;
  while (E.minionSlotCount(p.minions) < E.MINION_CAP && guard++ < 30) p.minions.push(E.makeInstance(unitCard));
  return E.minionSlotCount(p.minions);
}
function assignAll(G) {
  for (const p of G.players) {
    if (!p.alive) continue;
    const used = new Set();
    for (const f of G.duel.fields) {
      if (!f.players.includes(p.id)) continue;
      const m = p.minions.find(x => !used.has(x.uid) && E.minionUsable(G, p.id, x));
      if (m) { E.assign(G, p.id, f.id, m.uid); used.add(m.uid); }
    }
  }
}

(async () => {
  // ══════════ Part A：动作层 ══════════
  console.log('· 准备按钮与自动推进（动作层）');
  {
    // 1) 备战：未带满 10 格随从不能准备
    const G = makePrepGame(3);
    ok(!A.run(E, G, 'setReady', 0, { ready: true }).ok, '备战未带满 10 格随从时点准备应被拒绝');
    for (let i = 0; i < 3; i++) fillMinions(G, i);
    ok(A.run(E, G, 'setReady', 0, { ready: true }).ok, '带满后玩家 1 应能准备');
    ok(G.phase === 'prep', '只有 1 人准备时不应自动开局');
    ok(A.run(E, G, 'setReady', 1, { ready: true }).ok, '玩家 2 应能准备');
    ok(G.phase === 'prep', '只有 2 人准备时不应自动开局');
    const r3 = A.run(E, G, 'setReady', 2, { ready: true });
    ok(r3.ok && r3.auto === 'startDuel', '全员准备后应自动进入决斗（auto=startDuel），实际 ' + JSON.stringify(r3));
    ok(G.phase === 'duel', '全员准备后阶段应变为决斗，实际 ' + G.phase);
    ok(G.players.every(p => !p.ready && !p.duelReady), '进入决斗后备战准备标记与决斗准备标记应重置');

    // 2) 准备后继续操作 → 自动撤销准备标记
    {
      const G2 = makePrepGame(2);
      for (let i = 0; i < 2; i++) fillMinions(G2, i);
      ok(A.run(E, G2, 'setReady', 0, { ready: true }).ok && G2.players[0].ready === true, '玩家 1 准备后 ready 应为 true');
      G2.players[0].gold = 20;
      const dr = A.run(E, G2, 'draw', 0, { pool: 'minion' });
      ok(dr.ok, '准备后仍可抽卡（随后会撤销准备）：' + (dr.msg || ''));
      ok(G2.players[0].ready === false, '已准备玩家继续操作后应自动撤销准备标记');
      ok(G2.phase === 'prep', '撤销准备后不应自动开局');
    }

    // 3) 决斗：未派满不能准备；准备后操作撤销准备；全员准备自动揭晓
    {
      const G3 = makePrepGame(3);
      for (let i = 0; i < 3; i++) fillMinions(G3, i);
      for (let i = 0; i < 3; i++) A.run(E, G3, 'setReady', i, { ready: true });
      ok(G3.phase === 'duel', '应已自动进入决斗');
      const r0 = A.run(E, G3, 'setReady', 0, { ready: true });
      ok(r0.ok === false && /派/.test(r0.msg || ''), '决斗未派满随从时点准备应被拒绝，实际 ' + JSON.stringify(r0));
      assignAll(G3);
      ok(A.run(E, G3, 'setReady', 0, { ready: true }).ok && G3.players[0].duelReady === true, '派满后玩家 1 应能准备');
      ok(G3.duel.revealed === false, '只有部分玩家准备时不应揭晓');
      // 已准备玩家继续操作（升级）→ 撤销准备
      G3.players[0].gold = 20;
      const up = G3.players[0].minions.find(m => E.upgradeCost(m) !== null && !m.level);
      const ur = A.run(E, G3, 'upgrade', 0, { uid: up.uid });
      ok(ur.ok, '决斗准备后仍可升级（随后撤销准备）：' + (ur.msg || ''));
      ok(G3.players[0].duelReady === false, '决斗中已准备玩家继续操作后应撤销准备标记');
      ok(A.run(E, G3, 'setReady', 0, { ready: true }).ok, '玩家 1 重新准备应成功');
      ok(A.run(E, G3, 'setReady', 1, { ready: true }).ok, '玩家 2 准备应成功');
      ok(G3.duel.revealed === false, '两人准备时仍未揭晓');
      const r2 = A.run(E, G3, 'setReady', 2, { ready: true });
      ok(r2.ok && r2.auto === 'resolve', '全员派满并准备后应自动揭晓结算（auto=resolve），实际 ' + JSON.stringify(r2));
      ok(G3.duel.revealed === true, '全员准备后应已揭晓，实际 revealed=' + G3.duel.revealed);
      // #6：结算中有抉择先处理；未全员确认前不得进入下一小回合
      E.autoResolveDuelChoices(G3);
      ok(G3.players.every(p => !p.duelConfirm), '新揭晓结算后所有人的确认标记应为 false');
      ok(A.run(E, G3, 'confirmSettle', 0, { ready: true }).ok && G3.players[0].duelConfirm, '玩家 1 确认本场结果成功');
      ok(A.run(E, G3, 'confirmSettle', 1, { ready: true }).ok && G3.duel.revealed === true, '玩家 2 确认后仍停留在本场');
      ok(A.run(E, G3, 'nextSub', null, {}, { host: true }).ok === true && G3.duel.revealed === false, '主持台手动 nextSub 作为兜底仍可推进（引擎层未卡死）');
      // 回到揭晓态重新验证全员确认自动推进
      G3.duel.revealed = true; G3.players.forEach(p => { p.duelConfirm = false; });
      A.run(E, G3, 'confirmSettle', 0, { ready: true });
      A.run(E, G3, 'confirmSettle', 1, { ready: true });
      const nc = A.run(E, G3, 'confirmSettle', 2, { ready: true });
      ok(nc.ok && nc.auto === 'nextSub' && G3.duel.revealed === false, '全员 confirmSettle 后自动进入下一小回合（auto=nextSub）');
      ok(G3.players.every(p => !p.duelReady && !p.duelConfirm), '进入新小回合后准备与确认标记全部重置');
    }
  }

  // ══════════ Part B：联机服务器自动推进 ══════════
  console.log('· 联机服务器：全员准备自动开局 / 自动结算 / 自动下一小回合');
  const PORT = 9300 + Math.floor(Math.random() * 90);
  const ROOM_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'wowtribes-ready-test-'));
  const LEGACY = path.join(os.tmpdir(), 'wowtribes-ready-legacy-' + Date.now() + '.json');
  const srv = spawn(process.execPath, [path.join(ROOT, 'server', 'server.js'), String(PORT)], {
    cwd: ROOT,
    env: Object.assign({}, process.env, {
      ROOMS_DIR: ROOM_DIR, ROOM_FILE: LEGACY, CUSTOM_GROUPS_FILE: LEGACY + '.g', CUSTOM_CARDS_FILE: LEGACY + '.c',
      ROOM_TTL_HOURS: '999', LOBBY_TTL_HOURS: '999',
      WOW_FLOW_MS: '40', WOW_AUTO_NEXT_EXTRA: '60',
    }),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let srvLog = '';
  srv.stdout.on('data', d => srvLog += d);
  srv.stderr.on('data', d => srvLog += d);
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
  try {
    let up = false;
    for (let i = 0; i < 80; i++) { try { const m = await req('GET', '/api/meta'); if (m && m.ok) { up = true; break; } } catch (e) { } await sleep(100); }
    ok(up, '服务器应能启动');
    const H = await req('POST', '/api/rooms', { hostName: '主持', joinAsPlayer: false });
    ok(H.ok && H.hostToken && H.roomId, '创建房间应成功');
    const rid = H.roomId, host = H.hostToken;
    const T = [];
    for (const n of ['甲', '乙', '丙']) {
      const j = await req('POST', '/api/rooms/' + rid + '/join', { name: n, code: H.code });
      ok(j.ok && j.token, n + ' 应能加入');
      T.push(j.token);
    }
    for (let i = 0; i < 3; i++) await act(rid, T[i], 'setSeat', { race: races[i % races.length] });
    ok((await act(rid, host, 'setCfg', { eventCount: 1, startGold: 60, drawCost: 1 })).ok, '设置规则应成功');
    ok((await act(rid, host, 'startGame', {})).ok, '开局应成功');
    // 跑完所有跑团事件（eventCount 按事件组取整，最少 1 组）
    for (let guard = 0; guard < 60; guard++) {
      const s = await state(rid, host);
      if (!s.game || s.game.phase !== 'adventure') break;
      if (s.game.adventure.revealed) { await act(rid, host, 'nextEvent', {}); continue; }
      for (let i = 0; i < 3; i++) {
        const si = await state(rid, T[i]);
        if (si.game.adventure.choices[i] === undefined) await act(rid, T[i], 'choose', { optIdx: 0 });
      }
      await act(rid, host, 'revealEvent', {});
    }
    let s = await state(rid, host);
    ok(s.game.phase === 'prep', '跑团后应进入备战，实际 ' + s.game.phase);

    // 未带满 10 格随从准备应被拒绝
    const early = await act(rid, T[0], 'setReady', { ready: true });
    ok(!early.ok && /带满/.test(early.msg || ''), '未带满 10 格随从时准备应被拒绝，实际 ' + JSON.stringify(early));

    // 各玩家自己抽随从补满 10 格（满格抽到随从时用替换处理）
    for (let i = 0; i < 3; i++) {
      for (let g = 0; g < 30; g++) {
        const si = await state(rid, T[i]);
        if (si.game.phase !== 'prep') break;
        const p = si.game.players[i];
        const slots = p.minionSlots != null ? p.minionSlots : 0;
        if (slots >= 10 && !p.pendingCard) break;
        if (p.pendingCard) { await act(rid, T[i], 'replace', { uid: p.minions[0].uid }); continue; }
        await act(rid, T[i], 'draw', { pool: 'minion' });
      }
      const si = await state(rid, T[i]);
      const p = si.game.players[i];
      ok((p.minionSlots != null ? p.minionSlots : 0) >= 10 || si.game.phase === 'duel', '玩家 ' + (i + 1) + ' 应能带满 10 格随从');
    }
    // 全员准备 → 自动进入决斗（无需主持台 startDuel）
    ok((await act(rid, T[0], 'setReady', { ready: true })).ok, '玩家 1 准备应成功');
    ok((await act(rid, T[1], 'setReady', { ready: true })).ok, '玩家 2 准备应成功');
    let stillPrep = await state(rid, host);
    ok(stillPrep.game.phase === 'prep', '前两人准备时仍应停留在备战阶段，实际 ' + stillPrep.game.phase);
    ok((await act(rid, T[2], 'setReady', { ready: true })).ok, '玩家 3 准备应成功');
    let inDuel = false;
    for (let i = 0; i < 30; i++) {
      const st = await state(rid, host);
      if (st.game.phase === 'duel') { inDuel = true; break; }
      await sleep(60);
    }
    ok(inDuel, '全员准备后应自动进入决斗（无需主持台）');
    const hs0 = await state(rid, host);
    ok(hs0.game.players.every(p => !p.ready && !p.duelReady), '自动进入决斗后准备标记应重置');

    // 每名玩家各自派随从到参战战场
    const assignAllRemote = async () => {
      for (let i = 0; i < 3; i++) {
        for (let f = 0; f < 6; f++) {
          const si = await state(rid, T[i]);
          if (!si.game || si.game.phase !== 'duel' || si.game.duel.revealed) return;
          const d = si.game.duel;
          // 从本玩家视角只看到自己的 picks 与所有战场的需要（用脱敏字段 hasMinion 判断别人与我自己的）
          let todo = null;
          const used = new Set();
          for (const fld of d.fields) {
            if (!fld.players.includes(i)) continue;
            const pk = (d.picks[fld.id] || {})[i] || {};
            if (pk.minion || pk.hasMinion) { if (pk.minion) used.add(pk.minion); continue; }
            todo = fld.id; break;
          }
          if (!todo) break;
          const p = si.game.players[i];
          const m = (p.minions || []).find(x => !used.has(x.uid) && E.minionUsable(si.game, i, x));
          if (!m) break;
          await act(rid, T[i], 'assign', { fieldId: todo, minionUid: m.uid });
          await sleep(15);
        }
      }
    };
    // 未派满时准备应被拒绝
    const noAssign = await act(rid, T[0], 'setReady', { ready: true });
    ok(!noAssign.ok && /派/.test(noAssign.msg || ''), '决斗未派满随从时准备应被拒绝，实际 ' + JSON.stringify(noAssign));
    await assignAllRemote();
    // 全员派满后：前两人准备不揭晓，第三人准备 → 自动揭晓
    ok((await act(rid, T[0], 'setReady', { ready: true })).ok, '决斗派满后玩家 1 准备应成功');
    ok((await act(rid, T[1], 'setReady', { ready: true })).ok, '决斗派满后玩家 2 准备应成功');
    let midDuel = await state(rid, host);
    ok(midDuel.game.phase === 'duel' && !midDuel.game.duel.revealed, '前两人准备时不应揭晓');
    ok((await act(rid, T[2], 'setReady', { ready: true })).ok, '决斗派满后玩家 3 准备应成功');
    let resolved = false;
    for (let i = 0; i < 30; i++) {
      const st = await state(rid, host);
      if (st.game.phase !== 'duel' || st.game.duel.revealed) { resolved = true; break; }
      await sleep(50);
    }
    ok(resolved, '全员派满并准备后应自动揭晓结算（无需主持台点揭晓）');
    const rvState = await state(rid, host);
    // 若结算途中遇到抉择，由归属玩家提交 battleChoice
    for (let guard = 0; guard < 20; guard++) {
      const st = await state(rid, host);
      const pc = st.game && st.game.duel && st.game.duel.pendingChoice;
      if (!pc) break;
      ok(!(await act(rid, T[(pc.pid + 1) % 3], 'battleChoice', { choices: [0] })).ok, '非归属玩家不能提交该抉择');
      const pc2 = (await state(rid, host)).game.duel.pendingChoice;
      if (!pc2) break;
      const en = pc2.choices.filter(c => c.enabled !== false).map(c => c.index);
      const pool = en.length ? en : pc2.choices.map(c => c.index);
      const sel = Array.from({ length: pc2.count }, (_, k) => pool[pc2.repeat ? k % pool.length : k]);
      const r = await act(rid, T[pc2.pid], 'battleChoice', { choices: sel });
      ok(r.ok, '归属玩家提交 battleChoice 成功：' + (r.msg || ''));
      await sleep(20);
    }
    const doneSt = await state(rid, host);
    ok(doneSt.game.duel.revealed && !doneSt.game.duel.pendingChoice && !doneSt.game.duel.resolving, '抉择全部处理完后本场结算完成');
    // #6：不点确认就不自动进入下一小回合
    await sleep(400);
    const still = await state(rid, host);
    ok(still.game.phase === 'duel' && still.game.duel.revealed === true, '未确认时不会定时自动进入下一小回合');
    ok((await act(rid, T[0], 'confirmSettle', { ready: true })).ok, '玩家 1 确认本场结果');
    ok((await act(rid, T[1], 'confirmSettle', { ready: true })).ok, '玩家 2 确认本场结果');
    await sleep(150);
    const partial = await state(rid, host);
    ok(partial.game.duel && partial.game.duel.revealed === true, '仅两人确认时仍等待未确认玩家');
    ok((await act(rid, T[2], 'confirmSettle', { ready: true })).ok, '玩家 3 确认本场结果');
    let advanced = false;
    for (let i = 0; i < 30; i++) {
      const st = await state(rid, host);
      if (!st.game || st.game.phase !== 'duel' || st.game.duel.revealed === false) { advanced = true; break; }
      await sleep(50);
    }
    ok(advanced, '全员确认后自动进入下一小回合（无需主持台点下一步）');
    const nx = await state(rid, host);
    if (nx.game && nx.game.phase === 'duel') {
      ok(nx.game.duel.revealed === false, '全员确认进入下一小回合后应为未揭晓状态');
      ok(nx.game.players.every(p => !p.duelReady && !p.duelConfirm), '新小回合所有玩家准备与确认标记应重置');
      const anyPick = Object.values(nx.game.duel.picks || {}).some(o => Object.values(o || {}).some(pk => pk && (pk.minion || pk.spell)));
      ok(!anyPick, '新小回合派遣应已清空');
    }
  } catch (e) {
    fails++;
    console.log('联机部分异常：', e.message);
    console.log('服务器输出：\n' + srvLog.slice(-1200));
  } finally {
    try { srv.kill(); } catch (e) { }
    try { fs.rmSync(ROOM_DIR, { recursive: true, force: true }); } catch (e) { }
    try { fs.unlinkSync(LEGACY); } catch (e) { }
  }
  console.log(fails ? `✗ ${fails} 项失败` : '✓ 全部通过');
  process.exit(fails ? 1 : 0);
})();
