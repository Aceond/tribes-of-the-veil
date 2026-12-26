// tools/test-server.js —— 无头跑联机服务器：主持台 + 3 名玩家打完整局
// 重点验证：脱敏（玩家看不到别人手牌/暗置选择/派遣）与权限（玩家不能执行主持动作）
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');

const ROOT = path.join(__dirname, '..');
const PORT = 8900 + Math.floor(Math.random() * 90);
const ROOM_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'wowtribes-test-rooms-'));
const ROOM_FILE = path.join(os.tmpdir(), 'wowtribes-test-legacy-' + Date.now() + '.json');
let RID = '';

let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log('  ✗ ' + m); } };

function req(method, p, body, token) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const r = http.request({
      host: '127.0.0.1', port: PORT, path: p + (token ? (p.includes('?') ? '&' : '?') + 'token=' + token : ''),
      method, headers: data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {},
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

const act = (token, type, args) => req('POST', '/api/rooms/' + RID + '/act', { type, args: args || {} }, token);

async function waitReady() {
  for (let i = 0; i < 60; i++) {
    try { const r = await req('GET', '/api/meta'); if (r && r.ok) return r; } catch (e) { }
    await new Promise(r => setTimeout(r, 150));
  }
  throw new Error('服务器没起来');
}

(async () => {
  const srv = spawn(process.execPath, [path.join(ROOT, 'server', 'server.js'), String(PORT)], {
    env: Object.assign({}, process.env, { ROOMS_DIR: ROOM_DIR, ROOM_FILE }),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let srvLog = '';
  srv.stdout.on('data', d => srvLog += d);
  srv.stderr.on('data', d => srvLog += d);

  try {
    await waitReady();
    console.log('—— 联机服务器测试（房间制） ——');
    const created = await req('POST', '/api/rooms', { hostName: '主持', joinAsPlayer: false });
    ok(created.ok && created.hostToken && created.roomId, '应能创建房间并拿到主持令牌');
    RID = created.roomId;
    const info = { code: created.code, needHostPass: created.needHostPass };
    console.log('房间码', info.code);
    const host = { token: created.hostToken };

    // 3 名玩家加入
    const names = ['阿猫', '阿狗', '阿猪'];
    const T = [];
    for (const n of names) {
      const r = await req('POST', '/api/rooms/' + RID + '/join', { name: n, code: info.code });
      ok(r.ok && r.token, `${n} 应能加入：${r.msg || ''}`);
      T.push(r.token);
    }
    const pid = T.map((_, i) => i);

    // 房间码错误应被拒
    const bad = await req('POST', '/api/rooms/' + RID + '/join', { name: '路人', code: 'ZZZZZZ' });
    ok(!bad.ok, '错误房间码应被拒绝');
    // 不填房间码也应被拒（公网穿透时这是唯一的门槛）
    const none = await req('POST', '/api/rooms/' + RID + '/join', { name: '路人2' });
    ok(!none.ok, '不填房间码应被拒绝');
    ok(info.needHostPass === false, '未设密码时 needHostPass 应为 false');

    // 玩家不能执行主持动作
    const denied = await act(T[0], 'startGame', {});
    ok(!denied.ok, '玩家不应能开局');
    const denied2 = await act(T[0], 'setCfg', { startHp: 99 });
    ok(!denied2.ok, '玩家不应能改规则');

    // 玩家不能替别人选族（pid 会被忽略，只能改自己）
    await act(T[0], 'setSeat', { pid: 1, race: 'orc' });
    const st0 = await req('GET', '/api/rooms/' + RID + '/state', null, T[0]);
    ok(st0.seats[1].race === null && st0.seats[2].race === null, '玩家 setSeat 不应影响别人的座位');

    // 各选各的族
    const races = ['orc', 'human', 'undead'];
    for (let i = 0; i < 3; i++) {
      const r = await act(T[i], 'setSeat', { race: races[i] });
      ok(r.ok, `玩家${i + 1} 选族应成功`);
    }

    // 主持台开局
    const sg = await act(host.token, 'startGame', {});
    ok(sg.ok, '主持台应能开局：' + (sg.msg || ''));

    // ── 脱敏校验：跑团阶段 ──
    let v = await req('GET', '/api/rooms/' + RID + '/state', null, T[0]);
    ok(v.you.role === 'player' && v.you.pid === 0, '玩家视图应带自己的 pid');
    const g = v.game;
    ok(g.players[0].minions.length > 0, '应能看到自己的随从');
    ok(g.players[1].minions.length === 0 && g.players[1].minionCount > 0, '不应看到别人的随从牌面');
    ok(g.players[1].spells.length === 0 && g.players[1].spellCount > 0, '不应看到别人的法术');
    ok(g.adventure.deck.filter(x => x !== null).length === 1, '只应看到当前事件');
    ok(g.logMeta === undefined, '不应下发 logMeta');

    // 暗置选择：玩家 0 选完后，玩家 1 的视图里看不到选项内容
    await act(T[0], 'choose', { optIdx: 1 });
    const v1 = await req('GET', '/api/rooms/' + RID + '/state', null, T[1]);
    ok(v1.game.adventure.choices[0] === undefined, '不应看到别人的暗置选择');
    ok(v1.game.adventure.chosen[0] === true, '应能看到别人「已选择」');
    const vh = await req('GET', '/api/rooms/' + RID + '/state', null, host.token);
    // 这个测试的主持台没有占席位（纯房主）：按新规则房主也看不到任何玩家的手牌与暗置选择，只能看到「谁已选」
    ok(vh.game.adventure.choices[0] === undefined && vh.game.adventure.choices[1] === undefined, '房主不应看到玩家的暗置选择');
    ok(vh.game.adventure.chosen[0] === true && vh.game.adventure.chosen[1] !== true, '房主仍能看到谁已选择');
    ok(vh.game.players[0].minions.length === 0 && vh.game.players[0].minionCount > 0, '房主不应看到玩家手牌（随从）');
    // 房主不能替其他正在游戏的玩家操作
    const proxy = await act(host.token, 'choose', { pid: 1, optIdx: 0 });
    ok(!proxy.ok, '房主不应能替其他玩家操作');

    // 主持台不能提前揭晓
    const early = await act(host.token, 'revealEvent', {});
    ok(!early.ok, '还有人没选时不应揭晓');

    // 跑完 10 个事件
    for (let e = 0; e < 10; e++) {
      const cur = await req('GET', '/api/rooms/' + RID + '/state', null, host.token);
      if (cur.game.phase !== 'adventure') break;
      for (let i = 0; i < 3; i++) {
        const s = await req('GET', '/api/rooms/' + RID + '/state', null, T[i]);
        if (s.game.adventure.choices[i] === undefined) await act(T[i], 'choose', { optIdx: 0 });
      }
      const rv = await act(host.token, 'revealEvent', {});
      ok(rv.ok, `事件 ${e + 1} 揭晓应成功：${rv.msg || ''}`);
      const nx = await act(host.token, 'nextEvent', {});
      ok(nx.ok, `事件 ${e + 1} 推进应成功：${nx.msg || ''}`);
    }

    v = await req('GET', '/api/rooms/' + RID + '/state', null, host.token);
    ok(v.game.phase === 'prep', '跑团后应进入备战，实际 ' + v.game.phase);

    // ── 备战：日志隐私 ──
    for (let i = 0; i < 3; i++) {
      for (let k = 0; k < 3; k++) await act(T[i], 'draw', { pool: 'minion' });
    }
    const hView = await req('GET', '/api/rooms/' + RID + '/state', null, host.token);
    const p0 = await req('GET', '/api/rooms/' + RID + '/state', null, T[0]);
    const p1 = await req('GET', '/api/rooms/' + RID + '/state', null, T[1]);
    const drawn = hView.game.log.filter(l => /抽到/.test(l));
    ok(drawn.length === 0, '房主不应看到玩家的私有抽卡日志，实际 ' + drawn.length);
    ok(hView.game.players[0].minions.length === 0 && hView.game.players[1].minions.length === 0 && hView.game.players[2].equips.length === 0 && hView.game.players[2].spells.length === 0, '房主备战期也看不到玩家手牌');
    const p1Log = p1.game.log.filter(l => /抽到/.test(l));
    ok(p1Log.every(l => l.includes(names[1])), '玩家日志只应含自己的抽卡');
    ok(!p1Log.some(l => l.includes(names[0])), '玩家日志不应含别人的抽卡');
    ok(p0.game.players[1].minions.length === 0, '备战期仍不应看到别人手牌');

    // 玩家不能替别人抽卡
    const goldBefore = (await req('GET', '/api/rooms/' + RID + '/state', null, T[1])).game.players[1].gold;
    await act(T[0], 'draw', { pid: 1, pool: 'minion' });
    const goldAfter = (await req('GET', '/api/rooms/' + RID + '/state', null, T[1])).game.players[1].gold;
    ok(goldBefore === goldAfter, '玩家不应能替别人抽卡');

    // 新规则：不再自动补齐随从，进入决斗前每名玩家必须自己带满 10 格随从
    const slotsOf = arr => {
      let s = 0; const types = new Set();
      for (const m of arr || []) { if (m && m.synth && m.synth.type) types.add(m.synth.type); else s++; }
      return s + types.size;
    };
    let someoneShort = false;
    for (let i = 0; i < 3; i++) {
      const ps = await req('GET', '/api/rooms/' + RID + '/state', null, T[i]);
      if (slotsOf(ps.game.players[i].minions) < 10) someoneShort = true;
    }
    if (someoneShort) {
      const earlyDuel = await act(host.token, 'startDuel', {});
      ok(!earlyDuel.ok && /10 格随从/.test(earlyDuel.msg || ''), '未带满 10 格随从时主持台不应能开始决斗：' + (earlyDuel.msg || 'ok'));
    }
    for (let i = 0; i < 3; i++) {
      let guard = 0;
      while (guard++ < 25) {
        const s = await req('GET', '/api/rooms/' + RID + '/state', null, T[i]);
        const p = s.game.players[i];
        if (slotsOf(p.minions) >= 10) break;
        if (p.pendingCard) {
          const cand = (p.minions || []).find(m => !(m.synth && m.synth.type)) || (p.minions || [])[0];
          if (!cand) break;
          const rr = await act(T[i], 'replace', { uid: cand.uid });
          if (!rr.ok) break;
          continue;
        }
        const d = await act(T[i], 'draw', { pool: 'minion' });
        if (!d.ok) {
          const sellable = (p.spells && p.spells[0]) || (p.equips && p.equips[0]);
          if (sellable) { const sr = await act(T[i], 'sell', { uid: sellable.uid }); if (sr.ok) continue; }
          break;
        }
      }
      const s2 = await req('GET', '/api/rooms/' + RID + '/state', null, T[i]);
      ok(slotsOf(s2.game.players[i].minions) === 10, `玩家${i + 1} 应自己带满 10 格随从进入决斗，实际 ${slotsOf(s2.game.players[i].minions)}`);
    }

    // 备战完毕：全员点准备 → 自动进入决斗（不再需要主持台手动 startDuel）
    for (let i = 0; i < 3; i++) await act(T[i], 'setReady', { ready: true });
    let autoDuel = null;
    for (let i = 0; i < 40; i++) {
      const s = await req('GET', '/api/rooms/' + RID + '/state', null, host.token);
      if (s.game && s.game.phase === 'duel') { autoDuel = s; break; }
      await sleep(80);
    }
    ok(autoDuel && autoDuel.game.phase === 'duel', '全员准备后应自动进入决斗，实际 ' + (autoDuel && autoDuel.game.phase));
    if (!autoDuel || autoDuel.game.phase !== 'duel') {
      const sd = await act(host.token, 'startDuel', {});
      ok(sd.ok, '进入决斗应成功：' + (sd.msg || ''));
    }

    // ── 决斗：派遣脱敏 ──
    let guard = 0;
    let checkedHidden = false;
    while (guard++ < 80) {
      const hs = await req('GET', '/api/rooms/' + RID + '/state', null, host.token);
      if (hs.game.phase !== 'duel') break;
      const d = hs.game.duel;
      for (let i = 0; i < 3; i++) {
        const ps = await req('GET', '/api/rooms/' + RID + '/state', null, T[i]);
        if (!ps.game.players[i].alive) continue;
        const used = new Set();
        Object.values(ps.game.duel.picks).forEach(o => { if (o[i] && o[i].minion) used.add(o[i].minion); });
        for (const f of ps.game.duel.fields) {
          if (!f.players.includes(i)) continue;
          const m = ps.game.players[i].minions.find(x => E_usable(ps.game, i, x, d.round) && !used.has(x.uid));
          if (m) { await act(T[i], 'assign', { fieldId: f.id, minionUid: m.uid }); used.add(m.uid); }
        }
      }
      if (!checkedHidden) {
        const a = await req('GET', '/api/rooms/' + RID + '/state', null, T[0]);
        const f = a.game.duel.fields.find(x => x.players.includes(0) && x.players.includes(1));
        const pk = f ? a.game.duel.picks[f.id][1] : null;
        if (pk && pk.hasMinion) {
          ok(pk.hidden === true, '别人的派遣应标记为暗置');
          ok(pk.minion === undefined && pk.spell === undefined, '不应泄露别人派了哪张牌');
          checkedHidden = true;
        }
      }
      const rs = await act(host.token, 'resolve', {});
      if (!rs.ok) { ok(false, '结算失败：' + rs.msg); break; }
      let mid = await req('GET', '/api/rooms/' + RID + '/state', null, host.token);
      // 若本场触发战斗抉择：由主持台兜底选第 1 项继续结算，直到抉择清空
      let bcGuard = 0;
      while (mid.game.duel && mid.game.duel.pendingChoice && bcGuard++ < 30) {
        const pc = mid.game.duel.pendingChoice;
        const list = pc.choices || [];
        const enabledIdx = list.map((c, i) => (c && c.enabled !== false ? i : -1)).filter(i => i >= 0);
        const restIdx = list.map((_, i) => i).filter(i => !enabledIdx.includes(i));
        const pool = enabledIdx.concat(restIdx);
        const count = pc.count || 1;
        const choices = [];
        for (let i = 0; pool.length && i < count; i++) choices.push(pc.repeat ? pool[i % pool.length] : pool[i]);
        const bc = await act(host.token, 'battleChoice', { pid: pc.pid, choices });
        if (!bc.ok) { ok(false, '战斗抉择提交失败：' + bc.msg); break; }
        mid = await req('GET', '/api/rooms/' + RID + '/state', null, host.token);
      }
      if (mid.game.phase !== 'duel') break;
      const ns = await act(host.token, 'nextSub', {});
      if (!ns.ok) { ok(false, '推进失败：' + ns.msg); break; }
    }
    ok(checkedHidden, '应至少检查过一次派遣脱敏');

    const fin = await req('GET', '/api/rooms/' + RID + '/state', null, host.token);
    ok(fin.game.phase === 'over', '对局应结束，实际 ' + fin.game.phase + ' 回合 ' + (fin.game.duel && fin.game.duel.round));
    console.log('  对局结束于大回合', fin.game.duel && fin.game.duel.round, '胜者', fin.game.winner);

    // 玩家不能重开房间
    const rr = await act(T[0], 'resetRoom', {});
    ok(!rr.ok, '玩家不应能重开房间');

    // 主持台重开 → 回到大厅，座位保留
    const rst = await act(host.token, 'resetRoom', {});
    ok(rst.ok, '主持台应能回大厅');
    const after = await req('GET', '/api/rooms/' + RID + '/state', null, host.token);
    ok(after.inLobby && after.seats.length === 3, '回大厅后应保留 3 个座位');
    ok(after.seats.every(s => s.race), '回大厅后应保留种族');

    console.log(fails ? `\n✗ ${fails} 项失败` : '\n✓ 全部通过');
  } catch (e) {
    fails++;
    console.log('测试异常：', e);
    console.log('服务器输出：\n' + srvLog);
  } finally {
    srv.kill();
    try { fs.rmSync(ROOM_DIR, { recursive: true, force: true }); } catch (e) { }
  }

  // ── 第二台：带主持密码（公网穿透场景） ──
  const PORT2 = PORT + 200;
  const ROOM2 = path.join(os.tmpdir(), 'wowtribes-test-room2-' + Date.now() + '.json');
  const srv2 = spawn(process.execPath, [path.join(ROOT, 'server', 'server.js'), String(PORT2), '--pass=s3cret'], {
    env: Object.assign({}, process.env, { ROOMS_DIR: ROOM_DIR + '2', ROOM_FILE: ROOM2 }),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const req2 = (method, p, body) => new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const r = http.request({
      host: '127.0.0.1', port: PORT2, path: p, method,
      headers: data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {},
    }, res => {
      let buf = '';
      res.on('data', d => buf += d);
      res.on('end', () => { try { resolve(JSON.parse(buf)); } catch (e) { resolve({ raw: buf }); } });
    });
    r.on('error', reject);
    if (data) r.write(data);
    r.end();
  });
  try {
    let info2 = null;
    for (let i = 0; i < 60; i++) {
      try { const r = await req2('GET', '/api/meta'); if (r && r.ok) { info2 = r; break; } } catch (e) { }
      await new Promise(r => setTimeout(r, 150));
    }
    ok(!!info2, '带密码的服务器应能起来');
    if (info2) {
      const c2 = await req2('POST', '/api/rooms', { hostName: '主持', joinAsPlayer: false });
      ok(c2.ok && c2.needHostPass === true, '设了默认主持密码后新房间 needHostPass 应为 true');
      const r2 = c2.roomId;
      const wrong = await req2('POST', '/api/rooms/' + r2 + '/host', { pass: 'nope' });
      ok(!wrong.ok && wrong.needPass === true && /密码/.test(wrong.msg || ''), '错误主持密码应被拒绝并提示需要密码');
      const none = await req2('POST', '/api/rooms/' + r2 + '/host', {});
      ok(!none.ok, '不填主持密码应被拒绝');
      const right = await req2('POST', '/api/rooms/' + r2 + '/host', { pass: 's3cret' });
      ok(right.ok && right.token, '正确主持密码应拿到令牌');
      const j = await req2('POST', '/api/rooms/' + r2 + '/join', { name: '阿猫', code: c2.code });
      ok(j.ok && j.token, '玩家仍可用房间码正常加入');
    }
  } catch (e) {
    fails++;
    console.log('密码测试异常：', e.message);
  } finally {
    srv2.kill();
    try { fs.rmSync(ROOM_DIR + '2', { recursive: true, force: true }); } catch (e) { }
    try { fs.unlinkSync(ROOM2); } catch (e) { }
  }

  process.exit(fails ? 1 : 0);
})();

// 冷却判断（与引擎一致，避免测试里再 require 引擎）
function E_usable(g, pid, m, round) { return m.cdRound !== round; }
