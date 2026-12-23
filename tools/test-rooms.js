// tools/test-rooms.js —— 房间制服务端：多房间隔离 / 创建加入离开 / 权限 / 服务端玩家 / 存档恢复
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');

const ROOT = path.join(__dirname, '..');
const PORT = 9000 + Math.floor(Math.random() * 80);
const ROOM_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'wowtribes-rooms-test-'));
const LEGACY = path.join(os.tmpdir(), 'wowtribes-legacy-' + Date.now() + '.json');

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

function startServer(port) {
  const srv = spawn(process.execPath, [path.join(ROOT, 'server', 'server.js'), String(port)], {
    cwd: ROOT,
    env: Object.assign({}, process.env, { ROOMS_DIR: ROOM_DIR, ROOM_FILE: LEGACY, CUSTOM_GROUPS_FILE: LEGACY + '.g', CUSTOM_CARDS_FILE: LEGACY + '.c', ROOM_TTL_HOURS: '999', LOBBY_TTL_HOURS: '999' }),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  srv.log = '';
  srv.stdout.on('data', d => srv.log += d);
  srv.stderr.on('data', d => srv.log += d);
  return srv;
}
async function waitUp() {
  for (let i = 0; i < 80; i++) {
    try { const r = await req('GET', '/api/meta'); if (r && r.ok) return r; } catch (e) { }
    await sleep(120);
  }
  throw new Error('服务器没起来');
}

(async () => {
  let srv = startServer(PORT);
  let srvLog = '';
  try {
    const meta = await waitUp();
    ok(meta.version === 2, 'meta 应返回版本 2');

    // ── 两房间并行创建与隔离 ──
    const A = await req('POST', '/api/rooms', { hostName: '房主A', joinAsPlayer: true });
    const B = await req('POST', '/api/rooms', { hostName: '房主B', joinAsPlayer: false });
    ok(A.ok && A.roomId && A.hostToken && A.playerToken && A.pid === 0, '创建房间 A（创建者同时参战）应成功');
    ok(B.ok && B.roomId && B.hostToken, '创建房间 B（纯主持）应成功');
    ok(A.roomId !== B.roomId, '两个房间应有不同房间码');

    // 跨房间令牌拒绝
    const cross = await req('GET', '/api/rooms/' + B.roomId + '/state', null, A.hostToken);
    ok(!cross.you && /令牌无效/.test(cross.msg || ''), 'A 的主持令牌不能访问 B 房间');
    const crossAct = await act(B.roomId, A.hostToken, 'setCfg', { startHp: 99 });
    ok(!crossAct.ok, 'A 的主持令牌不能在 B 房间执行动作');

    // 加入 B：错误房间码 / 正确加入 / 同名在线重入 / 离开 / 重连
    const badCode = await req('POST', '/api/rooms/' + B.roomId + '/join', { name: '路人', code: 'ZZZZZZ' });
    ok(!badCode.ok && badCode.code === 'INVALID', '错误房间码应被拒绝');
    const jb = await req('POST', '/api/rooms/' + B.roomId + '/join', { name: '阿猫', code: B.roomId });
    ok(jb.ok && jb.token && jb.pid === 0, '凭房间码应能加入 B');
    // SSE 建立在线状态，再同名顶号应被拒
    // （这里直接看 join 同名的行为：无连接时同名重入允许并换令牌；在线检查由 SSE 测试覆盖）
    const jb2 = await req('POST', '/api/rooms/' + B.roomId + '/join', { name: '阿狗', code: B.roomId });
    ok(jb2.ok && jb2.pid === 1, '第二个人加入应占 pid 1');

    // 玩家端不能改规则/踢人/关闭房间；只能改自己的种族
    const pSet = await act(B.roomId, jb.token, 'setSeat', { pid: 1, race: 'orc' });
    ok(pSet.ok, '玩家应能改自己的种族');
    const bAfter = await state(B.roomId, B.hostToken);
    ok(bAfter.seats.find(s => s.pid === 0).race === 'orc' && bAfter.seats.find(s => s.pid === 1).race === null, '玩家 setSeat 只能改自己（传入 pid=1 也应被忽略）');
    ok(!(await act(B.roomId, jb.token, 'setCfg', { startHp: 99 })).ok, '玩家不能改规则');
    ok(!(await act(B.roomId, jb.token, 'kick', { pid: 0 })).ok, '玩家不能踢人');
    ok(!(await act(B.roomId, jb.token, 'startGame', {})).ok, '玩家不能开局');

    // 主持台设置种族并开局
    await act(B.roomId, B.hostToken, 'setSeat', { pid: 0, race: 'human' });
    await act(B.roomId, B.hostToken, 'setSeat', { pid: 1, race: 'undead' });
    const startB = await act(B.roomId, B.hostToken, 'startGame', {});
    ok(startB.ok, '主持台应能开局 B：' + (startB.msg || ''));
    // 对局中禁止陌生人加入
    const late = await req('POST', '/api/rooms/' + B.roomId + '/join', { name: '迟到的', code: B.roomId });
    ok(!late.ok && /对局已开始/.test(late.msg || ''), '对局中应禁止新玩家加入');
    // ── 房主隐私：看不到其他玩家手牌与暗置选择、不能代为操作 ──
    const hb0 = await state(B.roomId, B.hostToken);
    ok(hb0.game.players[0].minions.length === 0 && (hb0.game.players[0].minionCount || 0) > 0 && hb0.game.players[0].handHidden === true, '房主看不到玩家手牌（随从）');
    ok(hb0.game.players[1].spells.length === 0 && hb0.game.adventure.choices[0] === undefined, '房主看不到玩家手牌与暗置选择');
    const hostProxy = await act(B.roomId, B.hostToken, 'choose', { pid: 0, optIdx: 0 });
    ok(!hostProxy.ok, '房主不应能替正在游戏的玩家操作');

    // ── 开房选项：主持台可查看所有玩家事件与手牌（hostSeeAll: true） ──
    const H = await req('POST', '/api/rooms', { hostName: '房主H', joinAsPlayer: true, hostSeeAll: true });
    ok(H.ok && H.roomId, '创建房间 H（hostSeeAll）应成功');
    const hp = await req('POST', '/api/rooms/' + H.roomId + '/join', { name: '乙', code: H.roomId });
    ok(hp.ok && hp.pid === 1, 'H 房间应能加入玩家乙');
    await act(H.roomId, hp.token, 'setSeat', { race: 'orc' });
    await act(H.roomId, H.hostToken, 'setSeat', { pid: 0, race: 'human' });
    const stH0 = await state(H.roomId, H.hostToken);
    ok(stH0.hostSeeAll === true, '房间选项 hostSeeAll 应随房间视图下发');
    const startH = await act(H.roomId, H.hostToken, 'startGame', {});
    ok(startH.ok, 'H 房间应能开局：' + (startH.msg || ''));
    const hv = await state(H.roomId, H.hostToken);
    ok(hv.game.players[1].minions.length > 0 && hv.game.players[1].handHidden !== true, 'hostSeeAll：主持台应能看到玩家乙的手牌');
    ok(hv.game.adventure.choices[1] === undefined, 'hostSeeAll：开局时玩家尚未选择');
    const hChoose = await act(H.roomId, H.hostToken, 'choose', { pid: 1, optIdx: 0 });
    ok(hChoose.ok, 'hostSeeAll：主持台应能替玩家乙选择事件');
    const hv2 = await state(H.roomId, H.hostToken);
    ok(hv2.game.adventure.choices[1] === 0, 'hostSeeAll：主持台应能看到玩家乙的事件选择（choices[1]=0）');
    // 默认房间（未勾选 hostSeeAll）仍不可看
    const hAfterDefault = await state(B.roomId, B.hostToken);
    ok(hAfterDefault.hostSeeAll === false, '默认房间 hostSeeAll 应为 false（保护隐私）');

    // ── 观战系统：可随时加入、只读、看不到任何手牌；离开后令牌失效 ──
    const w1 = await req('POST', '/api/rooms/' + B.roomId + '/watch', { name: '观众甲', code: B.roomId });
    ok(w1.ok && w1.token && w1.spectator === true, '对局中应允许加入观战');
    const badWatch = await req('POST', '/api/rooms/' + B.roomId + '/watch', { name: '错码', code: 'ZZZZZZ' });
    ok(!badWatch.ok, '观战房间码错误应被拒绝');
    const wv = await state(B.roomId, w1.token);
    ok(wv.you && wv.you.role === 'spectator' && wv.you.pid === null, '观战者视图应标记 role=spectator 且无席位');
    ok(wv.game && wv.game.players.every(pl => pl.minions.length === 0 && pl.spells.length === 0 && pl.equips.length === 0 && pl.handHidden === true), '观战者看不到任何玩家手牌');
    ok(wv.game.adventure.choices[0] === undefined && wv.game.adventure.choices[1] === undefined, '观战者看不到暗置选择');
    const specAct = await act(B.roomId, w1.token, 'choose', { optIdx: 0 });
    ok(!specAct.ok && specAct.code === 'FORBIDDEN', '观战者不能执行对局动作');
    const hbw = await state(B.roomId, B.hostToken);
    ok((hbw.spectators || []).some(s => s.name === '观众甲'), '房间视图应列出观战者');
    // 玩家 / 主持台仍可正常推进；观战者能看到公开结果
    await act(B.roomId, jb.token, 'choose', { optIdx: 0 });
    await act(B.roomId, jb2.token, 'choose', { optIdx: 0 });
    const revB = await act(B.roomId, B.hostToken, 'revealEvent', {});
    ok(revB.ok, '有观战者时仍可正常揭晓');
    const wv2 = await state(B.roomId, w1.token);
    ok(wv2.game.adventure.revealed === true && wv2.game.adventure.results && Object.keys(wv2.game.adventure.results).length === 2, '观战者能看到揭晓后的公开结果');
    const wl = await req('POST', '/api/rooms/' + B.roomId + '/leave', {}, w1.token);
    ok(wl.ok, '观战者应能离开');
    ok(!(await state(B.roomId, w1.token)).you, '观战者离开后令牌应失效');

    // 玩家离开对局：pid 稳定、席位标记 left，令牌失效
    const leaveB = await req('POST', '/api/rooms/' + B.roomId + '/leave', {}, jb.token);
    ok(leaveB.ok, '对局中玩家应能离开');
    const stB = await state(B.roomId, B.hostToken);
    ok(stB.seats.length === 2 && stB.seats[0].left === true && stB.game.players.length === 2, '离开后席位应保留并标记 left，对局人数不变');
    const gone = await state(B.roomId, jb.token);
    ok(gone.code === 'BAD_TOKEN' || !gone.you, '离开后旧玩家令牌应失效');
    // 大厅阶段离开：移除席位并重排 pid
    const C = await req('POST', '/api/rooms', { hostName: '房主C', joinAsPlayer: true });
    const c1 = await req('POST', '/api/rooms/' + C.roomId + '/join', { name: '甲', code: C.roomId });
    const c2 = await req('POST', '/api/rooms/' + C.roomId + '/join', { name: '乙', code: C.roomId });
    ok(c1.ok && c2.ok && c2.pid === 2, 'C 房间应有房主+甲+乙 三个席位');
    // 直接由主持台移除中间席位，验证剩余 pid 重排与令牌仍然有效
    const rm = await act(C.roomId, C.hostToken, 'removeSeat', { pid: 1 });
    ok(rm.ok, '大厅移除席位应成功');
    const stC = await state(C.roomId, C.hostToken);
    ok(stC.seats.length === 2 && stC.seats[1].name === '乙' && stC.seats[1].pid === 1, '移除中间席位后应重排 pid');
    const c2st = await state(C.roomId, c2.token);
    ok(c2st.you && c2st.you.pid === 1, '重排后乙的令牌会话应指向新 pid');
    ok(!(await state(C.roomId, c1.token)).you, '被移除席位的令牌应失效');
    // 关闭房间：所有令牌失效，meta 房间数减少
    const closeC = await act(C.roomId, C.hostToken, 'closeRoom', {});
    ok(closeC.ok, '主持台应能关闭房间');
    const afterClose = await state(C.roomId, C.hostToken);
    ok(!afterClose.you, '关闭房间后令牌应失效');
    ok((await req('GET', '/api/meta')).rooms === 3, '关闭房间后房间数应减少（A、B、H 仍在）');

    // ── 服务端玩家：自动选事件 / 自动备战 ──
    const D = await req('POST', '/api/rooms', { hostName: '房主D', joinAsPlayer: false });
    const ridD = D.roomId, hostD = D.hostToken;
    ok((await act(ridD, hostD, 'addSeat', { name: '真甲', race: 'orc', controller: 'host' })).ok, '应能添加托管真人席位');
    const addBot = await act(ridD, hostD, 'addSeat', { name: '电脑乙', controller: 'server' });
    ok(addBot.ok, '主持台应能添加服务端玩家：' + (addBot.msg || ''));
    const stD0 = await state(ridD, hostD);
    ok(stD0.seats.length === 2 && stD0.seats[1].controller === 'server' && stD0.seats[1].isServer === true && !!stD0.seats[1].race, '服务端玩家应占席位并带 isServer 标记与种族');
    const startD = await act(ridD, hostD, 'startGame', {});
    ok(startD.ok, '含服务端玩家的房间应能开局：' + (startD.msg || ''));
    // 等 agent 自动选完第一个事件
    let stD = null;
    for (let i = 0; i < 50; i++) {
      stD = await state(ridD, hostD);
      if (stD.game && stD.game.adventure && stD.game.adventure.chosen && stD.game.adventure.chosen[1]) break;
      await sleep(80);
    }
    ok(stD && stD.game && stD.game.adventure.chosen && stD.game.adventure.chosen[1], '服务端玩家应自动完成事件选择');
    // 玩家侧视图看不到主持台全量（脱敏由 Actions.mask 保证：不能有 tokens 等本来就无；验证 host 视图与玩家视图分区）
    // 托管席位选事件，推进完整跑团
    let guard = 0;
    while (guard++ < 30 && (await state(ridD, hostD)).game.phase === 'adventure') {
      const st = await state(ridD, hostD);
      if (st.game.adventure.choices[0] === undefined) await act(ridD, hostD, 'choose', { pid: 0, optIdx: 0 });
      // 等 agent 选完当前事件
      let a = null;
      for (let i = 0; i < 50; i++) {
        a = (await state(ridD, hostD)).game.adventure;
        if (a.revealed || (a.chosen && a.chosen[1])) break;
        await sleep(50);
      }
      const rv = await act(ridD, hostD, 'revealEvent', {});
      ok(rv.ok, '揭晓应成功：' + (rv.msg || ''));
      const nx = await act(ridD, hostD, 'nextEvent', {});
      ok(nx.ok, '推进事件应成功：' + (nx.msg || ''));
    }
    stD = await state(ridD, hostD);
    ok(stD.game.phase === 'prep', '跑团结束进入备战，实际 ' + stD.game.phase);
    // 托管席位标记 ready，然后等 agent 自动抽卡/升级/标记 ready
    await act(ridD, hostD, 'setReady', { pid: 0, ready: true });
    let readyBot = false;
    for (let i = 0; i < 120; i++) {
      const s = await state(ridD, hostD);
      if (s.seats[1].ready) { readyBot = true; break; }
      await sleep(80);
    }
    ok(readyBot, '服务端玩家应在备战阶段自动抽卡并标记完毕');
    const sBot = await state(ridD, hostD);
    ok((sBot.game.players[1].minionCount || 0) > 0 || sBot.game.players[1].gold < 20, '服务端玩家应实际执行过抽卡/升级等备战动作');

    // ── 存档恢复：重启服务器后 A / B / D 仍在且令牌可用 ──
    srvLog = srv.log;
    srv.kill();
    await sleep(500);
    srv = startServer(PORT);
    await waitUp();
    const meta2 = await req('GET', '/api/meta');
    ok(meta2.rooms >= 3, '重启后应恢复多个房间，实际 ' + meta2.rooms);
    const aAfter = await state(A.roomId, A.hostToken);
    ok(aAfter.you && aAfter.you.role === 'host' && aAfter.code === A.roomId, '重启后主持令牌仍可续上房间 A');
    const dAfter = await state(ridD, hostD);
    ok(dAfter.game && (dAfter.game.phase === 'prep' || dAfter.game.phase === 'duel' || dAfter.game.phase === 'over'), '重启后对局状态应恢复');
    const hAfter = await state(H.roomId, H.hostToken);
    ok(hAfter.hostSeeAll === true && hAfter.game && hAfter.game.players[1].minions.length > 0, '重启后 hostSeeAll 选项与完整视图应保留');

    console.log(fails ? `\n✗ ${fails} 项失败` : '\n✓ 全部通过');
    if (fails) console.log('服务器输出：\n' + (srvLog + srv.log).slice(-2000));
  } catch (e) {
    fails++;
    console.log('测试异常：', e);
    console.log('服务器输出：\n' + (srv.log || '').slice(-2000));
  } finally {
    try { srv.kill(); } catch (e) { }
    try { fs.rmSync(ROOM_DIR, { recursive: true, force: true }); } catch (e) { }
    try { fs.unlinkSync(LEGACY); } catch (e) { }
  }
  process.exit(fails ? 1 : 0);
})();
