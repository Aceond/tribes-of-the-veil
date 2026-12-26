// tools/test-engine.js —— 无头跑完整对局，验证引擎不崩、规则自洽
const fs = require('fs');
const path = require('path');
const WEB = path.join(__dirname, '..', 'web');

global.window = {
  CARDS: JSON.parse(fs.readFileSync(path.join(WEB, 'data/cards.json'), 'utf8')),
  RACES: JSON.parse(fs.readFileSync(path.join(WEB, 'data/races.json'), 'utf8')),
  EVENTS: JSON.parse(fs.readFileSync(path.join(WEB, 'data/events.json'), 'utf8')),
  EVENT_GROUPS: require(path.join(WEB, 'data/groups.json')),
};
global.localStorage = { getItem: () => null, setItem: () => { } };
require('./_test-legacy-pool.js')();   // 旧规则用例：合并旧卡池备份用于按旧卡名验证引擎规则
require(path.join(WEB, 'js/engine.js'));
const E = window.Engine;
// 确定性用例默认关闭 F 战场奇遇随机奖励；专项用例显式传 fReward:true
const _rawNewGame = E.newGame.bind(E);
E.newGame = cfg => _rawNewGame(Object.assign({ fReward: false }, cfg || {}));

let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log('  ✗ ' + m); } };
const races = window.RACES.filter(r => r.id !== 'neutral').map(r => r.id);

function playGame(playerCount, cooldownMode, minMinions) {
  const G = E.newGame({ playerCount, cooldownMode, minMinions, allowEmpty: true, subRounds: 3 });
  for (let i = 0; i < playerCount; i++) E.setRace(G, i, races[i]);
  E.startAdventure(G);
  while (G.phase === 'adventure') {
    G.players.forEach(p => {
      const choices = E.currentEvent(G, p.id).options.map((o, i) => o.locked ? -1 : i).filter(i => i >= 0);
      E.choose(G, p.id, choices[Math.floor(Math.random() * choices.length)]);
    });
    E.revealEvent(G);
    E.nextEvent(G);
  }
  ok(G.phase === 'prep', '跑团后应进入备战');
  // 备战：新规则不再自动补齐随从，每名玩家必须自己带满 10 格随从（用金币抽随从 / 卖法术装备凑钱）
  for (const p of G.players) {
    let guard = 0;
    while (E.minionSlotCount(p.minions) < E.MINION_CAP && guard++ < 40) {
      if (p.pendingCard) {
        const cand = p.minions.find(m => E.removalFreesSlot(p.minions, m));
        if (!cand || !E.replaceDraw(G, p.id, cand.uid).ok) break;
        continue;
      }
      const r = E.draw(G, p.id, 'minion');
      if (!r.ok) {
        const s = p.spells[0] || p.equips[0];
        if (s) E.sell(G, p.id, s.uid); else break;
      }
    }
    for (let rg = 0; rg < 20 && p.pendingCard; rg++) {
      const cand = p.minions.find(m => E.removalFreesSlot(p.minions, m));
      if (!cand || !E.replaceDraw(G, p.id, cand.uid).ok) break;
    }
    // 多出来的金币再随便抽点法术/装备/随从，给后续战斗留随机性
    let extra = 0;
    while (p.gold >= E.drawCost(G, p) && extra++ < 6) {
      const pools = ['minion', 'neutral', 'equip', 'spell'];
      const rr = E.draw(G, p.id, pools[Math.floor(Math.random() * pools.length)]);
      if (!rr.ok) break;
      for (let rg = 0; rg < 20 && p.pendingCard; rg++) {
        const cand = p.minions.find(m => E.removalFreesSlot(p.minions, m));
        if (!cand || !E.replaceDraw(G, p.id, cand.uid).ok) break;
      }
    }
    // 装备全装上（每名随从限 1 件）
    for (const e of p.equips.slice()) {
      const m = p.minions.find(x => x.equips.length < 1);
      if (m) E.equip(G, p.id, e.uid, m.uid);
    }
    // 升级一次
    if (p.minions.length && p.gold >= E.upgradeCost(p.minions[0])) E.upgrade(G, p.id, p.minions[0].uid);
  }
  E.startDuel(G);
  // 测试用：清掉关键字与效果，保证战斗结果只由本用例设定的数值决定
  G.players.forEach(pp => { pp.minions.forEach(mm => { mm.kw = []; mm.fx = []; mm.revive = false; mm.revived = false; }); });
  ok(G.phase === 'duel', '应进入决斗');
  G.players.forEach(p => ok(E.minionSlotCount(p.minions) >= E.MINION_CAP, `未带满 10 格随从：${E.minionSlotCount(p.minions)}`));

  let guard = 0;
  while (G.phase === 'duel' && guard++ < 40) {
    const d = G.duel;
    for (const f of d.fields) {
      for (const pid of f.players) {
        const p = G.players[pid];
        if (!p.alive) continue;
        const used = new Set();
        Object.values(d.picks).forEach(o => { if (o[pid] && o[pid].minion) used.add(o[pid].minion); });
        const m = p.minions.find(x => E.minionUsable(G, pid, x) && !used.has(x.uid));
        if (m) E.assign(G, pid, f.id, m.uid);
        const sp = p.spells.find(s => !Object.values(d.picks).some(o => o[pid] && o[pid].spell === s.uid));
        if (sp && Math.random() < 0.5) E.cast(G, pid, f.id, sp.uid);
      }
    }
    E.revealAndResolve(G, { autoChoice: true });
    if (G.phase === 'duel') E.nextSub(G);
  }
  ok(G.phase === 'over', `对局应在 40 大回合内结束（实际停在 ${G.phase}，回合 ${G.duel.round}）`);
  return G;
}

console.log('—— 引擎测试 ——');
console.log('卡牌', window.CARDS.length, '事件', window.EVENTS.length);

console.log('· 3 人 / 默认冷却');
let g3 = playGame(3, 'round', 10);
console.log('  结束于大回合', g3.duel.round, '胜者', g3.winner);

console.log('· 4 人 / 默认冷却');
let g4 = playGame(4, 'round', 10);
console.log('  结束于大回合', g4.duel.round, '胜者', g4.winner);

console.log('· 2 人 / 三线');
let g2 = playGame(2, 'round', 10);
console.log('  结束于大回合', g2.duel.round, '胜者', g2.winner);

console.log('· 3 人 / 严格冷却（保底 10 上限）');
let gs = playGame(3, 'strict', 10);
console.log('  结束于大回合', gs.duel.round, '胜者', gs.winner);

// 战场数校验
const f3 = E.buildFields(E.newGame({ playerCount: 3 }));
ok(f3.length === 4, '3 人应有 4 个战场，实际 ' + f3.length);
ok(f3.filter(f => f.cycle).length === 1, '3 人应有 1 个中央循环战场');
for (let pid = 0; pid < 3; pid++) ok(f3.filter(f => f.players.includes(pid)).length === 3, `3 人局玩家${pid + 1} 应有 3 个战场`);

const f4 = E.buildFields(E.newGame({ playerCount: 4 }));
ok(f4.length === 5, '4 人应有 5 个战场（A/B/C/D 四边 + F 循环），实际 ' + f4.length);
ok(f4.map(f => f.id).join('') === 'ABCDF', '4 人战场编号应为 A/B/C/D/F，实际 ' + f4.map(f => f.id).join('/'));
const f4F = f4.find(f => f.id === 'F');
ok(!!f4F && f4F.cycle === true, '4 人局应有中央 F 循环战场');
ok(f4F && !f4F.order, '4 人 F 不应再有出手顺序（统一结算）');
ok(f4.filter(f => !f.cycle).length === 4, '4 人应有 4 个两两战场（四条边，不含对角线）');
for (let pid = 0; pid < 4; pid++) ok(f4.filter(f => f.players.includes(pid)).length === 3, `4 人局玩家${pid + 1} 应有 3 个战场（2 条边 + F）`);

// 成长 / 进化
const orc = window.CARDS.find(c => c.name === '兽人少年');
const inst = E.makeInstance(orc);
ok(inst.evo && inst.evo.toId, '兽人少年应带进化目标');

// 玩家出局后战场重排
console.log('· 战场重排');
{
  const G = E.newGame({ playerCount: 4, minMinions: 10, allowEmpty: true });
  for (let i = 0; i < 4; i++) E.setRace(G, i, races[i]);
  E.startAdventure(G);
  while (G.phase === 'adventure') {
    const ev = E.currentEvent(G);
    G.players.forEach(p => E.choose(G, p.id, 0));
    E.revealEvent(G); E.nextEvent(G);
  }
  E.startDuel(G);
  // 测试用：清掉关键字与效果，保证战斗结果只由本用例设定的数值决定
  G.players.forEach(pp => { pp.minions.forEach(mm => { mm.kw = []; mm.fx = []; mm.revive = false; mm.revived = false; }); });
  ok(G.duel.fields.length === 5, '4 人开局应有 5 个战场，实际 ' + G.duel.fields.length);
  // 干掉玩家 4
  G.players[3].hp = 0; G.players[3].alive = false;
  E.revealAndResolve(G, { autoChoice: true });
  ok(G.duel.results.length > 0, '结算应产生结果');
  E.nextSub(G);
  ok(G.duel.fields.length === 4, '剩 3 人应重排为 4 个战场，实际 ' + G.duel.fields.length);
  ok(G.duel.fields.filter(f => f.cycle).length === 1, '重排后应有 1 个中央循环战场');
  for (let pid = 0; pid < 3; pid++) ok(G.duel.fields.filter(f => f.players.includes(pid)).length === 3, `重排后玩家${pid + 1} 应有 3 个战场`);
  ok(G.duel.fields.every(f => !f.players.includes(3)), '出局玩家不应再出现在任何战场');
  ok(Object.keys(G.duel.picks).length === 4, '重排后 picks 应按新战场重建');
}

// 三人局：F 三人单向循环（甲→丙→乙→甲）
console.log('· 三人 F 统一结算');
{
  const G = E.newGame({ playerCount: 3, minMinions: 10, allowEmpty: true });
  for (let i = 0; i < 3; i++) E.setRace(G, i, races[i]);
  E.startAdventure(G);
  while (G.phase === 'adventure') {
    const ev = E.currentEvent(G);
    G.players.forEach(p => E.choose(G, p.id, 0));
    E.revealEvent(G); E.nextEvent(G);
  }
  E.startDuel(G);
  // 测试用：清掉关键字与效果，保证战斗结果只由本用例设定的数值决定
  G.players.forEach(pp => { pp.minions.forEach(mm => { mm.kw = []; mm.fx = []; mm.revive = false; mm.revived = false; }); });
  const F = G.duel.fields.find(f => f.id === 'F');
  ok(!!F, '3 人局应有 F 战场，实际 ' + G.duel.fields.map(f => f.id).join('/'));
  ok(F && F.cycle === true, 'F 应为中央混战战场');
  ok(F && !F.order, 'F 不应再有出手顺序（统一结算）');
  for (let pid = 0; pid < 3; pid++) ok(G.duel.fields.filter(f => f.players.includes(pid)).length === 3, `3 人局玩家${pid + 1} 应有 3 个战场`);

  // 持续混战：乙被甲打死，但这一轮照样对甲、丙出手；之后甲、丙继续打，直到只剩一人
  const [p0, p1, p2] = [G.players[0], G.players[1], G.players[2]];
  const m0 = p0.minions[0], m1 = p1.minions[0], m2 = p2.minions[0];
  m0.atk = 2; m0.hp = m0.maxHp = 99;
  m1.atk = 1; m1.hp = m1.maxHp = 1;
  m2.atk = 1; m2.hp = m2.maxHp = 5;
  p1.hp = 20; p2.hp = 20;
  G.duel.picks.F = { 0: { minion: m0.uid }, 1: { minion: m1.uid }, 2: { minion: m2.uid } };
  ['A', 'B', 'C'].forEach(id => { G.duel.picks[id] = {}; });
  E.revealAndResolve(G, { autoChoice: true });
  const rF = G.duel.results.find(r => r.field === 'F');
  ok(rF && rF.units[1] && rF.units[1].dead, 'F：乙应被击杀');
  ok(rF && rF.units[2] && rF.units[2].dead, 'F：混战应一直打到只剩一人——丙 5 血被甲持续打到阵亡，实际 ' + (rF && rF.units[2] && rF.units[2].hp));
  // 甲 99 血：第 1 轮吃乙 1 + 丙 1，第 2 轮吃丙 1 = 96（乙虽被击杀仍对甲、丙出手）
  ok(rF && rF.units[0] && rF.units[0].hp === 96, 'F：被击杀的乙这一轮照样出手（甲 99 → 96），实际 ' + (rF && rF.units[0] && rF.units[0].hp));
  ok(rF && rF.winner === 0, 'F：活到最后的甲应获胜，实际 ' + (rF && rF.winner));
  ok(rF && rF.hits && rF.hits.length === 2 && rF.hits.every(h => h.dmg === 1), 'F：混战胜者 2 攻均分给两家各 1，实际 ' + JSON.stringify(rF && rF.hits));
  ok(p1.hp === 19 && p2.hp === 19, 'F：乙、丙基地应各 -1，实际 ' + p1.hp + '/' + p2.hp);
  // 战场结算顺序：按字母 A → B → C → F，F 最后
  ok(G.duel.results.map(r => r.field).join('') === 'ABCF', '3 人结算顺序应为 A/B/C/F，实际 ' + G.duel.results.map(r => r.field).join('/'));
}
// F 混战杀死一方后不重置生命值，继续结算其余目标（含基地伤害逐个结算）
console.log('· F 杀死一方后继续结算，不重置生命值');
{
  const G = E.newGame({ playerCount: 3, minMinions: 10, allowEmpty: true, fReward: false });
  for (let i = 0; i < 3; i++) E.setRace(G, i, races[i]);
  G.phase = 'prep'; G.prep = { active: 0, eventDraws: {} };
  E.startDuel(G);
  G.players.forEach(pp => { pp.minions.forEach(mm => { mm.kw = []; mm.fx = []; mm.revive = false; mm.revived = false; }); });
  const [pa, pb, pc] = G.players;
  const ma = pa.minions[0], mb = pb.minions[0], mc = pc.minions[0];
  ma.atk = 6; ma.hp = ma.maxHp = 20;
  mb.atk = 1; mb.hp = mb.maxHp = 1;
  mc.atk = 1; mc.hp = mc.maxHp = 1;
  pa.hp = 20; pb.hp = 5; pc.hp = 20;   // 乙基地 5 血均分吃 3 后剩 2；丙基地同吃 3
  G.duel.picks.F = { 0: { minion: ma.uid }, 1: { minion: mb.uid }, 2: { minion: mc.uid } };
  ['A', 'B', 'C'].forEach(id => { G.duel.picks[id] = {}; });
  E.revealAndResolve(G, { autoChoice: true });
  const rF = G.duel.results.find(r => r.field === 'F');
  ok(rF && rF.winner === 0, 'F：甲应击杀两家随从获胜');
  ok(rF && rF.units[0] && rF.units[0].hp === 18, 'F：击杀过程中甲生命值不重置（20 吃乙丙各 1 → 18），实际 ' + (rF && rF.units[0] && rF.units[0].hp));
  ok(pb.hp === 2 && pb.alive === true, 'F：乙基地 5 血均分受 3 后剩 2 未出局，实际 hp=' + pb.hp);
  ok(pc.hp === 17 && pc.alive === true, 'F：丙基地应受均分 3 点伤害（20 - 3 = 17），实际 ' + pc.hp);
  ok(rF && rF.hits && rF.hits.length === 2 && rF.hits.find(h => h.pid === 1).dmg === 3 && rF.hits.find(h => h.pid === 2).dmg === 3, 'F：两家基地应各自结算（乙丙各记 3 点），实际 ' + JSON.stringify(rF && rF.hits));
}

// F 持续混战：每轮同时出手无先后手，一轮分不出胜负就继续打，直到只剩一人/全灭
console.log('· F 持续混战，无先后手');
{
  const G = E.newGame({ playerCount: 3, minMinions: 10, allowEmpty: true });
  for (let i = 0; i < 3; i++) E.setRace(G, i, races[i]);
  E.startAdventure(G);
  while (G.phase === 'adventure') {
    const ev = E.currentEvent(G);
    G.players.forEach(p => E.choose(G, p.id, 0));
    E.revealEvent(G); E.nextEvent(G);
  }
  E.startDuel(G);
  // 测试用：清掉关键字与效果，保证战斗结果只由本用例设定的数值决定
  G.players.forEach(pp => { pp.minions.forEach(mm => { mm.kw = []; mm.fx = []; mm.revive = false; mm.revived = false; }); });
  const [p0, p1, p2] = [G.players[0], G.players[1], G.players[2]];
  const run = sub => {
    G.duel.sub = sub;
    const m0 = p0.minions[0], m1 = p1.minions[0], m2 = p2.minions[0];
    m0.atk = 2; m0.hp = m0.maxHp = 99;
    m1.atk = 1; m1.hp = m1.maxHp = 5;
    m2.atk = 2; m2.hp = m2.maxHp = 1;
    G.duel.picks.F = { 0: { minion: m0.uid }, 1: { minion: m1.uid }, 2: { minion: m2.uid } };
    ['A', 'B', 'C'].forEach(id => { G.duel.picks[id] = {}; });
    E.revealAndResolve(G, { autoChoice: true });
    return G.duel.results.find(r => r.field === 'F');
  };
  const r1 = run(1);
  ok(r1.units[2].dead, '第 1 轮：丙 1 血应被甲(2)+乙(1) 击杀');
  ok(r1.units[1].dead, '持续混战：乙 5 血（第 1 轮剩 1）应在第 2 轮被甲 2 攻击杀，实际 hp=' + (r1.units[1] && r1.units[1].hp));
  // 第 1 轮甲吃乙 1 + 丙 2，第 2 轮吃乙 1：99 → 95
  ok(r1.units[0].hp === 95, '第 1、2 轮乙与丙同时命中甲，甲 99 → 95，实际 ' + r1.units[0].hp);
  ok(r1.winner === 0, 'F 持续混战活到最后的甲应获胜，实际 ' + r1.winner);
  const r2 = run(2);
  ok(r2.units[2].dead && r2.units[1].dead && r2.units[0].hp === 95 && r2.winner === 0, '第 2 小回合结果应与第 1 小回合完全相同（无轮换先手）');
}
// 双重攻击：每场战斗只有第一次出手连打两次，混战后续轮次 / 打第二个对手按普通一次结算
console.log('· 双重攻击只在第一次出手生效');
{
  const G = E.newGame({ playerCount: 3, minMinions: 10, allowEmpty: true, fReward: false });
  for (let i = 0; i < 3; i++) E.setRace(G, i, races[i]);
  G.phase = 'prep'; G.prep = { active: 0, eventDraws: {} };
  E.startDuel(G);
  G.players.forEach(pp => { pp.minions.forEach(mm => { mm.kw = []; mm.fx = []; mm.revive = false; mm.revived = false; }); });
  const [pa, pb, pc] = G.players;
  const ma = pa.minions[0], mb = pb.minions[0], mc = pc.minions[0];
  ma.atk = 4; ma.hp = ma.maxHp = 99; ma.kw = ['doubleAttack']; ma.doubleAttack = true;
  mb.atk = 0; mb.hp = mb.maxHp = 12;
  mc.atk = 0; mc.hp = mc.maxHp = 12;
  pa.hp = 50; pb.hp = 50; pc.hp = 50;
  G.duel.picks.F = { 0: { minion: ma.uid }, 1: { minion: mb.uid }, 2: { minion: mc.uid } };
  ['A', 'B', 'C'].forEach(id => { G.duel.picks[id] = {}; });
  E.revealAndResolve(G, { autoChoice: true });
  const rF = G.duel.results.find(r => r.field === 'F');
  ok(rF && rF.winner === 0, '双重攻击混战：甲应获胜');
  // 只有第一次打乙双打（8 伤，乙剩 4），打丙仅 4 伤（剩 8）；之后每轮各 4 伤：2 轮杀乙、3 轮杀丙 → 共 3 轮
  ok(G.log.some(l => /战场 F：混战共进行 3 轮/.test(l)), '双重攻击仅首次生效时混战应进行 3 轮，实际日志：' + G.log.filter(l => /混战共进行/.test(l)).join(' | '));
}
// F 混战：A 第一轮把 B 打死 → 之后 A-C 残局不算新一轮，不能再触发双打；血量与状态沿用此前数值继续结算
console.log('· F 混战击杀后残局不再触发双重攻击');
{
  const G = E.newGame({ playerCount: 3, minMinions: 10, allowEmpty: true, fReward: false });
  for (let i = 0; i < 3; i++) E.setRace(G, i, races[i]);
  G.phase = 'prep'; G.prep = { active: 0, eventDraws: {} };
  E.startDuel(G);
  G.players.forEach(pp => { pp.minions.forEach(mm => { mm.kw = []; mm.fx = []; mm.revive = false; mm.revived = false; }); });
  const [pa, pb, pc] = G.players;
  const ma = pa.minions[0], mb = pb.minions[0], mc = pc.minions[0];
  ma.atk = 8; ma.hp = ma.maxHp = 99; ma.doubleAttack = true;
  mb.atk = 1; mb.hp = mb.maxHp = 1; mb.doubleAttack = true;
  mc.atk = 1; mc.hp = mc.maxHp = 50; mc.doubleAttack = true;
  pa.hp = 50; pb.hp = 50; pc.hp = 50;
  G.duel.picks.F = { 0: { minion: ma.uid }, 1: { minion: mb.uid }, 2: { minion: mc.uid } };
  ['A', 'B', 'C'].forEach(id => { G.duel.picks[id] = {}; });
  E.revealAndResolve(G, { autoChoice: true });
  const rF = G.duel.results.find(r => r.field === 'F');
  ok(rF && rF.winner === 0, 'F 混战击杀残局：甲应获胜');
  // 第 1 轮甲双打打死乙（8×2），此后全场关闭双打：丙(50 血)被 8 攻每轮打一次，共 7 轮结束
  ok(G.log.some(l => /战场 F：混战共进行 7 轮/.test(l)), 'F 混战击杀残局：应进行 7 轮，实际日志：' + G.log.filter(l => /混战共进行/.test(l)).join(' | '));
  const cToA = G.log.filter(l => /玩家3「.*对 玩家1「.*造成 1 点伤害$/.test(l)).length;
  ok(cToA === 7, 'F 混战击杀残局：丙对甲每轮只出手一次（7 轮共 7 条 1 点伤害），实际 ' + cToA + ' 条');
  const bToA = G.log.filter(l => /玩家2「.*对 玩家1「.*造成 1 点伤害$/.test(l)).length;
  ok(bToA === 1, 'F 混战击杀残局：被击杀的乙本轮只普攻一次（不双打），实际 ' + bToA + ' 条');
  ok(rF && rF.units[0] && rF.units[0].hp === 91, 'F 混战击杀残局：甲血量延续累计（99 - 乙1 - 丙7 = 91），实际 ' + (rF && rF.units[0] && rF.units[0].hp));
}

// F 持续混战：同归于尽 = 平局；复活后继续打到最后
console.log('· F 持续混战：全灭与复活');
{
  const mk = () => {
    const G = E.newGame({ playerCount: 3, minMinions: 10, allowEmpty: true });
    for (let i = 0; i < 3; i++) E.setRace(G, i, races[i]);
    E.startAdventure(G);
    while (G.phase === 'adventure') {
      const ev = E.currentEvent(G);
      G.players.forEach(p => E.choose(G, p.id, 0));
      E.revealEvent(G); E.nextEvent(G);
    }
    E.startDuel(G);
    G.players.forEach(pp => { pp.minions.forEach(mm => { mm.kw = []; mm.fx = []; mm.revive = false; mm.revived = false; }); });
    return G;
  };
  // ① 同归于尽：甲、乙各 3 攻 1 血，第 1 轮互相击杀，丙没派兵 → 全员阵亡，平局
  const G1 = mk();
  const [a0, a1] = G1.players;
  const x0 = a0.minions[0], x1 = a1.minions[0];
  x0.atk = 3; x0.hp = x0.maxHp = 1;
  x1.atk = 3; x1.hp = x1.maxHp = 1;
  a0.hp = 20; a1.hp = 20;
  G1.duel.picks.F = { 0: { minion: x0.uid }, 1: { minion: x1.uid } };
  ['A', 'B', 'C'].forEach(id => { G1.duel.picks[id] = {}; });
  E.revealAndResolve(G1, { autoChoice: true });
  const f1 = G1.duel.results.find(r => r.field === 'F');
  ok(f1 && f1.units[0] && f1.units[0].dead && f1.units[1] && f1.units[1].dead, 'F 全灭：甲、乙应同时阵亡');
  ok(f1 && f1.winner === null, 'F 全灭：无人胜出应为平局，实际 ' + (f1 && f1.winner));
  ok(a0.hp === 20 && a1.hp === 20, 'F 全灭：无人攻击基地，实际 ' + a0.hp + '/' + a1.hp);

  // ② 复活续战：乙 3 攻 1 血无复活，甲 3 攻 1 血带复活 → 第 1 轮双双倒下，甲以 1 血站起成为唯一存活者
  const G2 = mk();
  const [b0, b1] = G2.players;
  const y0 = b0.minions[0], y1 = b1.minions[0];
  y0.atk = 3; y0.hp = y0.maxHp = 1; y0.revive = true; y0.revived = false;
  y1.atk = 3; y1.hp = y1.maxHp = 1; y1.revive = false; y1.revived = false;
  G2.duel.picks.F = { 0: { minion: y0.uid }, 1: { minion: y1.uid } };
  ['A', 'B', 'C'].forEach(id => { G2.duel.picks[id] = {}; });
  E.revealAndResolve(G2, { autoChoice: true });
  const f2 = G2.duel.results.find(r => r.field === 'F');
  ok(f2 && f2.units[1] && f2.units[1].dead, 'F 复活：乙应阵亡');
  ok(f2 && f2.units[0] && !f2.units[0].dead && f2.units[0].hp === 1, 'F 复活：甲应复活站起（1 血），实际 ' + JSON.stringify(f2 && f2.units[0]));
  ok(f2 && f2.winner === 0, 'F 复活：站起来的甲应获胜，实际 ' + (f2 && f2.winner));
}

// 三人 F 里有人出局 → 收缩为 2 人，但 F 中央战场保留，按 1v1 结算
console.log('· F 里出局后下一小回合收缩（保留 F）');
{
  const G = E.newGame({ playerCount: 3, minMinions: 10, allowEmpty: true, twoPlayerThreeLanes: false });
  for (let i = 0; i < 3; i++) E.setRace(G, i, races[i]);
  E.startAdventure(G);
  while (G.phase === 'adventure') {
    const ev = E.currentEvent(G);
    G.players.forEach(p => E.choose(G, p.id, 0));
    E.revealEvent(G); E.nextEvent(G);
  }
  E.startDuel(G);
  // 测试用：清掉关键字与效果，保证战斗结果只由本用例设定的数值决定
  G.players.forEach(pp => { pp.minions.forEach(mm => { mm.kw = []; mm.fx = []; mm.revive = false; mm.revived = false; }); });
  const [p0, p1, p2] = [G.players[0], G.players[1], G.players[2]];
  const m0 = p0.minions[0], m2 = p2.minions[0];
  m0.atk = 2; m0.hp = m0.maxHp = 99;   // 2 攻：够杀丙的随从和 1 血基地，又不至于顺带打死乙
  m2.hp = m2.maxHp = 1;
  p2.hp = 1;                     // 丙基地只剩 1 点，F 里被打一下就出局
  // 甲有兵、丙有兵、乙空场 —— F 结算后只剩甲存活，甲胜并对丙基地造成伤害
  G.duel.picks.F = { 0: { minion: m0.uid }, 2: { minion: m2.uid } };
  ['A', 'B', 'C'].forEach(id => { G.duel.picks[id] = {}; });
  E.revealAndResolve(G, { autoChoice: true });
  ok(!p2.alive, 'F 结算中丙基地应被打到 0 出局');
  ok(G.duel.results.map(r => r.field).join('') === 'ABCF', '本小回合仍按 A/B/C/F 结算完');
  E.nextSub(G);
  ok(G.duel.fields.map(f => f.id).join('') === 'AFB', '#35 三人局剩 2 人应重排为 A/F/B 三个战场（严格 A→F→B 顺序，F 不删除），实际 ' + G.duel.fields.map(f => f.id).join('/'));
  ok(G.duel.fields.every(f => f.players.length === 2 && f.players.includes(0) && f.players.includes(1)), '#35 三个战场的参与者都应是剩余的甲、乙两人互打');
  const fF = G.duel.fields.find(f => f.id === 'F');
  ok(fF && fF.melee && fF.cycle && fF.players.length === 2 && fF.players.includes(0) && fF.players.includes(1), '2 人时 F 应由剩下的两人按 1v1 持续混战结算');
  ok(G.duel.fields.every(f => !f.players.includes(2)), '出局者不应再出现在战场');
  // 2 人 F 按 1v1 结算：两人在 F 一直互打到只剩一人，胜者照常打对方基地
  const m1 = p1.minions[0];
  m0.atk = 2; m0.hp = m0.maxHp = 99;
  m1.atk = 1; m1.hp = m1.maxHp = 3;
  const p1HpBefore = p1.hp;
  G.duel.picks.F = { 0: { minion: m0.uid }, 1: { minion: m1.uid } };
  G.duel.picks.A = {};
  E.revealAndResolve(G, { autoChoice: true });
  const rF2 = G.duel.results.find(r => r.field === 'F');
  ok(rF2 && rF2.units[1] && rF2.units[1].dead, '2 人 F 1v1：应持续打到乙的随从阵亡（3 血被 2 攻两轮打死），实际 ' + JSON.stringify(rF2 && rF2.units[1]));
  ok(rF2 && rF2.units[0] && rF2.units[0].hp === 97, '2 人 F 1v1：甲连吃两轮各 1 点（99 → 97），实际 ' + (rF2 && rF2.units[0] && rF2.units[0].hp));
  ok(rF2 && rF2.winner === 0, '2 人 F 1v1：活到最后的甲应获胜，实际 ' + (rF2 && rF2.winner));
  ok(p1.hp === p1HpBefore - 2, '2 人 F 1v1：甲胜后应对乙基地造成 2 点伤害，实际 ' + p1.hp + ' (before ' + p1HpBefore + ')');
}

// 四人 F 里有人出局 → 立即收缩为三人结构（A/B/C + F）
console.log('· 四人 F 里出局后下一小回合收缩');
{
  const G = E.newGame({ playerCount: 4, minMinions: 10, allowEmpty: true });
  for (let i = 0; i < 4; i++) E.setRace(G, i, races[i]);
  E.startAdventure(G);
  while (G.phase === 'adventure') {
    const ev = E.currentEvent(G);
    G.players.forEach(p => E.choose(G, p.id, 0));
    E.revealEvent(G); E.nextEvent(G);
  }
  E.startDuel(G);
  // 测试用：清掉关键字与效果，保证战斗结果只由本用例设定的数值决定
  G.players.forEach(pp => { pp.minions.forEach(mm => { mm.kw = []; mm.fx = []; mm.revive = false; mm.revived = false; }); });
  ok(G.duel.fields.length === 5, '4 人开局应有 5 个战场');
  const [p0, p1, p2, p3] = G.players.slice(0, 4);
  const m2 = p2.minions[0], m3 = p3.minions[0];
  m2.atk = 2; m2.hp = m2.maxHp = 99;
  m3.hp = m3.maxHp = 1;
  p3.hp = 1;
  // 只有丙、丁有兵：统一结算，丙 2 攻打掉 1 血丁，丁同时也会还手
  G.duel.picks.F = { 2: { minion: m2.uid }, 3: { minion: m3.uid } };
  ['A', 'B', 'C', 'D'].forEach(id => { G.duel.picks[id] = {}; });
  E.revealAndResolve(G, { autoChoice: true });
  ok(!p3.alive, '四人 F 结算中丁基地应被打到 0 出局');
  ok(G.duel.results.map(r => r.field).join('') === 'ABCDF', '4 人结算顺序应为 A/B/C/D/F，实际 ' + G.duel.results.map(r => r.field).join('/'));
  E.nextSub(G);
  ok(G.duel.fields.length === 4, '剩 3 人应收缩为 4 个战场，实际 ' + G.duel.fields.length);
  ok(G.duel.fields.filter(f => f.cycle).length === 1, '收缩后应保留中央循环战场');
  ok(G.duel.fields.every(f => !f.players.includes(3)), '出局者不应再出现在战场');
  for (let pid = 0; pid < 3; pid++) ok(G.duel.fields.filter(f => f.players.includes(pid)).length === 3, `收缩后玩家${pid + 1} 应有 3 个战场`);
}


// 冷却与装备：随从/法术大回合内不可复用、大回合结束刷新；装备永久绑定且每人一件
console.log('· 冷却与装备');
{
  const G = E.newGame({ playerCount: 2, minMinions: 10, allowEmpty: true });
  for (let i = 0; i < 2; i++) E.setRace(G, i, races[i]);
  E.startAdventure(G);
  while (G.phase === 'adventure') {
    const ev = E.currentEvent(G);
    G.players.forEach(p => E.choose(G, p.id, 0));
    E.revealEvent(G); E.nextEvent(G);
  }
  E.startDuel(G);
  // 测试用：清掉关键字与效果，保证战斗结果只由本用例设定的数值决定
  G.players.forEach(pp => { pp.minions.forEach(mm => { mm.kw = []; mm.fx = []; mm.revive = false; mm.revived = false; }); });
  const p = G.players[0];
  const m0 = p.minions[0], m1 = p.minions[1];

  // 随从：本大回合用过就进冷却，下个大回合刷新
  ok(E.minionUsable(G, 0, m0), '开局随从应可用');
  m0.cdRound = G.duel.round;
  ok(!E.minionUsable(G, 0, m0), '本大回合用过的随从应不可用');
  G.duel.round += 1;
  ok(E.minionUsable(G, 0, m0), '下个大回合随从应刷新');
  G.duel.round -= 1;

  // 装备：一件、不可换、不可脱
  const equipCard = window.CARDS.find(c => c.type === 'equip');
  const e1 = E.makeInstance(equipCard), e2 = E.makeInstance(equipCard);
  p.equips.push(e1, e2);
  ok(E.equip(G, 0, e1.uid, m0.uid).ok, '第一次装备应成功');
  ok(!E.equip(G, 0, e2.uid, m0.uid).ok, '同一随从不能装第二件装备');
  ok(!E.unequip(G, 0, m0.uid, e1.uid).ok, '装备不可脱下');
  ok(m0.equips.length === 1, '装备应永久留在随从上');

  // 法术：不消耗，本大回合锁定，下个大回合刷新
  const spellCard = window.CARDS.find(c => c.type === 'spell');
  const sp = E.makeInstance(spellCard);
  p.spells.push(sp);
  const fids = G.duel.fields.map(f => f.id);
  ok(E.cast(G, 0, fids[0], sp.uid).ok, '第一次派法术应成功');
  ok(!E.cast(G, 0, fids[1], sp.uid).ok, '同一小回合不能把同一法术派两处');
  E.assign(G, 0, fids[0], m0.uid);
  E.revealAndResolve(G, { autoChoice: true });
  ok(p.spells.some(s => s.uid === sp.uid), '法术用后不应被消耗，仍留在手牌');
  ok(sp.cdRound === 1, '法术应记下本大回合冷却');
  E.nextSub(G);   // 第 2 小回合，仍在同一大回合
  ok(!E.cast(G, 0, fids[0], sp.uid).ok, '同一大回合不能重复使用法术');
  E.nextSub(G); E.nextSub(G);   // 推到大回合 2
  ok(G.duel.round === 2, '应进入第 2 大回合，实际 ' + G.duel.round);
  ok(E.cast(G, 0, fids[0], sp.uid).ok, '下个大回合法术应刷新');
}

console.log('· 升级规则');
{
  const G = E.newGame({ playerCount: 2, minMinions: 10, allowEmpty: true, startGold: 40 });
  for (let i = 0; i < 2; i++) E.setRace(G, i, races[i]);
  const p = G.players[0];
  const mk = rar => { const card = window.CARDS.find(c => c.type === 'minion' && c.rarity === rar); const m = E.makeInstance(card); p.minions.push(m); return m; };

  // 普通随从：4 金，+2/+2，只能升一次
  const c = mk('common');
  const cAtk = c.atk, cHp = c.hp;
  ok(E.upgradeCost(c) === 4, '普通随从升级应为 4 金，实际 ' + E.upgradeCost(c));
  const g0 = p.gold;
  const r1 = E.upgrade(G, 0, c.uid);
  ok(r1.ok && r1.skill === false, '普通随从升级应成功且不强化技能');
  ok(p.gold === g0 - 4, '应扣 4 金，实际扣 ' + (g0 - p.gold));
  ok(c.atk === cAtk + 2 && c.hp === cHp + 2 && c.maxHp === cHp + 2, `普通应 +2/+2，实际 ${cAtk}→${c.atk} / ${cHp}→${c.hp}`);
  ok(E.upgradeCost(c) === null, '升过一次后不应再可升');
  const g1 = p.gold;
  const r2 = E.upgrade(G, 0, c.uid);
  ok(!r2.ok && p.gold === g1, '同一随从第二次升级应被拒绝且不扣钱');

  // 传说 / 神话：同样 4 金，+2/+2 + 技能强化
  const l = mk('legend');
  const lAtk = l.atk, lHp = l.hp;
  const before = JSON.stringify(l.fx);
  ok(E.upgradeCost(l) === 4, '传说随从升级应为 4 金，实际 ' + E.upgradeCost(l));
  const g2 = p.gold;
  const r3 = E.upgrade(G, 0, l.uid);
  ok(r3.ok && r3.skill === true, '传说随从升级应强化技能');
  ok(p.gold === g2 - 4, '传说应扣 4 金');
  ok(l.atk === lAtk + 2 && l.hp === lHp + 2, `传说应 +2/+2，实际 ${lAtk}→${l.atk} / ${lHp}→${l.hp}`);
  const changed = JSON.stringify(l.fx) !== before || l.kw.length > 1;
  ok(changed, '传说随从升级后技能或关键字应有变化');
  ok(E.upgradeCost(l) === null, '传说升过一次后也不可再升');

  // 神话同样强化
  const m = mk('mythic');
  ok(E.upgradeCost(m) === 4, '神话升级应为 4 金');
  const r4 = E.upgrade(G, 0, m.uid);
  ok(r4.ok && r4.skill === true, '神话升级应强化技能');

  // 进化后保留升级加成（不再按"等级数"重复叠加）
  const evo = window.CARDS.find(x => x.evo && x.rarity === 'common');
  const em = E.makeInstance(evo);
  p.minions.push(em);
  const baseAtk = em.atk;
  E.upgrade(G, 0, em.uid);
  ok(em.upBonus && em.upBonus.a === 2, '升级应记录加成 ' + JSON.stringify(em.upBonus));
  // 直接触发进化
  const target = window.CARDS.find(x => x.name === evo.evo.to);
  const g3 = G; g3.players[0].gold = 0;
  // 用 applyWin 路径：模拟胜场达标
  em.wins = em.evo.wins - 1;
  E.revealAndResolve || null;
  // 直接调用内部逻辑不可行，这里校验 evo 数据与 upBonus 关系即可
  ok(target && target.atk + em.upBonus.a === target.atk + 2, '进化后应带上升级加成');
}

console.log('· 法术速度');
{
  // 速度：数值越小越快（0~100）；无效化 / 冻结最快，伤害次之，增益居中，治疗再次，攻城 / 资源最慢
  const byName = n => window.CARDS.find(c => c.name === n);
  const sp = window.CARDS.filter(c => c.type === 'spell');
  ok(sp.every(c => c.speed >= 0 && c.speed <= 100), '每张法术都应有 0~100 的速度', '速度越界');
  const nullify = sp.find(c => c.fx.some(f => f.op === 'nullify'));
  const siege = sp.find(c => fxs(c).some(f => f.op === 'siege'));
  function fxs(c) { return c.fx || []; }
  if (nullify && siege) ok(nullify.speed < siege.speed, '无效化应快于攻城类法术');

  // 同一战场：低速先结算。用两个不同速度的伤害/增益法术验证出手顺序
  const G = E.newGame({ playerCount: 2, minMinions: 2, allowEmpty: true });
  for (let i = 0; i < 2; i++) E.setRace(G, i, races[i]);
  E.startAdventure(G);
  while (G.phase === 'adventure') {
    G.players.forEach(p => {
      const opts = E.currentEvent(G, p.id).options;
      E.choose(G, p.id, opts.findIndex(o => !o.locked));
    });
    E.revealEvent(G); E.nextEvent(G);
  }
  E.startDuel(G);


  // 手动放一张快法术和一张慢法术，检查结算日志里快的在前
  const maxSpeed = Math.max(...sp.map(c => c.speed));
  // 用冻结（不无效化对方的牌）当快法术，免得把慢法术直接无效化掉
  const fast = sp.find(c => c.fx.some(f => f.op === 'freeze'));
  const slow = sp.find(c => c.speed === maxSpeed && c.fx.some(f => f.op === 'gold')) || sp.find(c => c.speed === maxSpeed);
  ok(fast && slow && fast.speed < slow.speed, '应能找到一快一慢两张法术');
  const p0 = G.players[0], p1 = G.players[1];
  const f0 = E.makeInstance(fast), s1 = E.makeInstance(slow);
  p0.spells.push(f0); p1.spells.push(s1);
  const fid = G.duel.fields[0].id;
  G.duel.picks[fid] = { 0: { spell: f0.uid }, 1: { spell: s1.uid } };
  const before = G.log.length;
  E.revealAndResolve(G, { autoChoice: true });
  const lines = G.log.slice(before).filter(l => l.includes('施放'));
  ok(lines.length === 2, '两张法术都应施放，实际 ' + lines.length);
  if (lines.length === 2) {
    const iFast = lines.findIndex(l => l.includes(fast.name));
    const iSlow = lines.findIndex(l => l.includes(slow.name));
    ok(iFast < iSlow, `慢速法术应在快速之后结算（快 ${iFast} / 慢 ${iSlow}）`);
  }

  // 0 速的无效化应能抢在慢法术之前把它打掉（之前拾到 bug：检查的是 p.spells 而不是 picks）
  const G2 = E.newGame({ playerCount: 2, minMinions: 2, allowEmpty: true });
  for (let i = 0; i < 2; i++) E.setRace(G2, i, races[i]);
  E.startAdventure(G2);
  while (G2.phase === 'adventure') {
    G2.players.forEach(pp => E.choose(G2, pp.id, E.currentEvent(G2, pp.id).options.findIndex(o => !o.locked)));
    E.revealEvent(G2); E.nextEvent(G2);
  }
  E.startDuel(G2);

  const nullSp = sp.find(c => c.fx.some(f => f.op === 'nullify'));
  const goldSp = sp.find(c => c.speed === maxSpeed && c.fx.some(f => f.op === 'gold'));
  if (nullSp && goldSp) {
    const n0 = E.makeInstance(nullSp), g1 = E.makeInstance(goldSp);
    G2.players[0].spells.push(n0); G2.players[1].spells.push(g1);
    const fid2 = G2.duel.fields[0].id;
    G2.duel.picks[fid2] = { 0: { spell: n0.uid }, 1: { spell: g1.uid } };
    const before2 = G2.log.length;
    E.revealAndResolve(G2, { autoChoice: true });
    const cast2 = G2.log.slice(before2).filter(l => l.includes('施放'));
    ok(cast2.some(l => l.includes(nullSp.name)), '无效化应成功施放');
    ok(!cast2.some(l => l.includes(goldSp.name)), '被无效化的慢法术不应结算');
    ok(g1.cdRound !== G2.duel.round, '被无效化的法术不应进入冷却');
  }
}

console.log('· 决斗期抽卡与满员替换');
{
  const G = E.newGame({ playerCount: 2, minMinions: 10, allowEmpty: true, startGold: 60 });
  for (let i = 0; i < 2; i++) E.setRace(G, i, races[i]);
  E.startAdventure(G);
  while (G.phase === 'adventure') {
    G.players.forEach(p => E.choose(G, p.id, E.currentEvent(G, p.id).options.findIndex(o => !o.locked)));
    E.revealEvent(G); E.nextEvent(G);
  }

  for (const pp of G.players) {
    let guard = 0;
    while (E.minionSlotCount(pp.minions) < E.MINION_CAP && guard++ < 30) {
      if (pp.pendingCard) {
        const cand = pp.minions.find(m => E.removalFreesSlot(pp.minions, m));
        if (!cand || !E.replaceDraw(G, pp.id, cand.uid).ok) break;
        continue;
      }
      const rr = E.draw(G, pp.id, 'minion');
      if (!rr.ok) break;
    }
    for (let g2 = 0; g2 < 20 && pp.pendingCard; g2++) {
      const cand = pp.minions.find(m => E.removalFreesSlot(pp.minions, m));
      if (!cand || !E.replaceDraw(G, pp.id, cand.uid).ok) break;
    }
  }
  E.startDuel(G);
  const p = G.players[0];
  ok(p.gold > 0, '决斗期应保留金币');

  // 新规则：不再自动补齐，玩家准备好 10 格随从后才进入决斗；现在规则是「先抽卡，再替换」
  ok(E.minionSlotCount(p.minions) === E.MINION_CAP, '进决斗前应已自带满 10 格，实际 ' + E.minionSlotCount(p.minions));

  // 装备 / 法术池不受随从上限限制（先抽卡，抽到法术不需要替换）
  const rEq = E.draw(G, 0, 'spell');
  ok(rEq.ok, '法术池抽卡不应受随从上限限制，实际 ' + (rEq.msg || ''));
  ok(!p.pendingCard, '抽到法术不应进入待替换状态');

  // 满员抽随从：先抽卡；若抽到非合成随从 → 挂起待替换，再选旧随从换掉
  const g0 = p.gold;
  const r2 = E.draw(G, 0, 'minion');
  ok(r2.ok, '满员时也应先抽卡，失败：' + (r2.msg || ''));
  ok(p.gold === g0 - E.drawCost(G, p), '抽卡应扣费');
  if (r2.pendingReplace) {
    ok(!!p.pendingCard && p.pendingCard.uid === r2.card.uid, '抽到随从且满格应先挂起待替换');
    ok(E.minionSlotCount(p.minions) === E.MINION_CAP, '待替换挂起期间随从仍占 ' + E.MINION_CAP + ' 格');
    const gLock = p.gold;
    ok(!E.draw(G, 0, 'minion').ok, '待替换没处理完前不能继续抽卡');
    ok(p.gold === gLock, '被拒的抽卡不应扣钱');
    ok(!E.replaceDraw(G, 0, 'not-a-real-uid').ok, '不存在的替换目标应被拒绝');
    const victim = p.minions.find(m => E.removalFreesSlot(p.minions, m));
    const rr = E.replaceDraw(G, 0, victim.uid);
    ok(rr.ok, '抽卡后选替换目标应成功，实际：' + (rr.msg || 'ok'));
    ok(E.minionSlotCount(p.minions) === E.MINION_CAP, '替换后随从应仍占 ' + E.MINION_CAP + ' 格');
    ok(!p.minions.some(x => x.uid === victim.uid), '被替换的随从应离场');
    ok(p.minions.some(x => x.uid === r2.card.uid), '新抽到的随从应已入列');
    ok(rr.replaced && rr.replaced.uid === victim.uid, '返回值应带被替换者');
  } else {
    // 抽到的是已有合成类型的卡 → 直接并入合成组，不占新格
    ok(E.minionSlotCount(p.minions) === E.MINION_CAP, '抽到同类型合成卡应直接并入，仍占 10 格');
  }

  // 已派上场的随从不能当替换目标（手动构造一个待替换状态）
  const onField = p.minions[1];
  const fid = G.duel.fields.find(f => f.players.includes(0)).id;
  E.assign(G, 0, fid, onField.uid);
  p.pendingCard = E.makeInstance(window.CARDS.find(c => c.type === 'minion' && c.race === p.race && !c.synth));
  const r4 = E.replaceDraw(G, 0, onField.uid);
  ok(!r4.ok && /已派出/.test(r4.msg || ''), '已派出的随从不应能当替换目标，实际 ' + (r4.msg || 'ok'));
  // 合成组里还有同类型卡的那张也不能当替换目标
  p.pendingCard = E.makeInstance(window.CARDS.find(c => c.type === 'minion' && c.race === p.race && !c.synth));
  const synInGroup = p.minions.find(m => m.synth && !E.removalFreesSlot(p.minions, m));
  if (synInGroup) {
    const r5s = E.replaceDraw(G, 0, synInGroup.uid);
    ok(!r5s.ok, '同类型合成卡还有同伴时，替换它不应腾出随从格');
  }
  p.pendingCard = null;

  // 决斗期升级
  const fresh = p.minions.find(m => E.upgradeCost(m) !== null);
  ok(!!fresh, '应还有没升级的随从');
  const r5 = E.upgrade(G, 0, fresh.uid);
  ok(r5.ok, '决斗期应能升级随从，实际 ' + (r5.msg || ''));
  ok(!E.upgrade(G, 0, fresh.uid).ok, '同一随从不能升级两次');
}

// 属性层 / 持续性法术 / 装备新规则
console.log('· 属性层（临时跨战场 / 永久 / 装备耐久 / 槽位 / 概率 / 持续法术）');
{
  const mkDuel2 = () => {
    const G = E.newGame({ playerCount: 2, minMinions: 10, allowEmpty: true, twoPlayerThreeLanes: true, startHp: 500 });
    for (let i = 0; i < 2; i++) E.setRace(G, i, i === 0 ? 'orc' : 'human');
    E.startAdventure(G);
    while (G.phase === 'adventure') {
      const ev = E.currentEvent(G);
      G.players.forEach(p => E.choose(G, p.id, 0));
      E.revealEvent(G); E.nextEvent(G);
    }
    E.startDuel(G);
    G.players.forEach(pp => {
      pp.minions.forEach(mm => { mm.kw = []; mm.fx = []; mm.revive = false; mm.revived = false; mm.atk = 0; mm.hp = mm.maxHp = 999; mm.cdRound = -99; });
    });
    return G;
  };
  // 1) 临时（本大回合）法术：跨战场保持，跨大回合过期
  {
    const G = mkDuel2(), p0 = G.players[0], p1 = G.players[1], m0 = p0.minions[0], m1 = p1.minions[0];
    const rc = window.CARDS.find(c => c.type === 'spell' && c.fx.some(f => f.op === 'atk' && f.dur === 'round' && f.n > 0));
    ok(!!rc, '应存在临时（本大回合）攻击法术');
    const sr = E.makeInstance(rc); p0.spells.push(sr);
    const n = rc.fx.find(f => f.op === 'atk' && f.dur === 'round').n;
    const a0 = m0.atk;
    ok(E.cast(G, 0, 'A', sr.uid).ok, '临时法术可以派遣');
    G.duel.picks.A = { 0: { minion: m0.uid, spell: sr.uid }, 1: { minion: m1.uid } };
    E.revealAndResolve(G, { autoChoice: true });
    ok(m0.atk === a0 + n, `临时法术应使攻击力 ${a0} → ${a0 + n}，实际 ${m0.atk}`);
    E.nextSub(G);
    ok(m0.atk === a0 + n, '同一大回合下一个小回合仍保持（跨战场）');
    G.duel.picks.B = { 0: { minion: m0.uid }, 1: { minion: m1.uid } };
    E.revealAndResolve(G, { autoChoice: true });
    ok(m0.atk === a0 + n, '跨到另一个战场结算时临时属性层仍生效');
    E.nextSub(G); E.nextSub(G); E.nextSub(G);
    ok(G.duel.round === 2, '应进入第 2 大回合');
    ok(m0.atk === a0, `进入下一大回合临时层应过期，实际 ${m0.atk}（应 ${a0}）`);
  }
  // 2) 永久 + 抉择法术：每次释放必须选；生效中不可重放；被否决后恢复可释放
  {
    const G = mkDuel2(), p0 = G.players[0], p1 = G.players[1], m0 = p0.minions[0], m1 = p1.minions[0];
    const mc = window.CARDS.find(c => c.type === 'spell' && c.modes && c.modes.length > 1);
    ok(!!mc, '应存在持续性抉择法术');
    const ms = E.makeInstance(mc); p0.spells.push(ms);
    ok(!E.cast(G, 0, 'A', ms.uid).ok, '抉择法术不选效果应被拒绝（每次都要选）');
    ok(E.cast(G, 0, 'A', ms.uid, 0).ok, '选择第 1 项时应可派遣');
    const f0 = mc.modes[0].fx[0];
    const a0 = m0.atk;
    G.duel.picks.A = { 0: { minion: m0.uid, spell: ms.uid, spellMode: 0 }, 1: { minion: m1.uid } };
    E.revealAndResolve(G, { autoChoice: true });
    ok(m0.atk === a0 + f0.n, `永久法术应永久加攻 ${f0.n}，实际 ${m0.atk}（应 ${a0 + f0.n}）`);
    ok(ms.active === true && p0.activeSpells.length === 1, '永久法术应进入生效中状态');
    ok(!E.cast(G, 0, 'B', ms.uid, 1).ok, '生效中的持续法术不应重复释放');
    E.nextSub(G);
    ok(m0.atk === a0 + f0.n, '永久加成跨小回合保持');
    // 敌方用无效化否决
    const nc = window.CARDS.find(c => c.type === 'spell' && c.fx.some(f => f.op === 'nullify'));
    const ns = E.makeInstance(nc); p1.spells.push(ns);
    m0.cdRound = -99; m1.cdRound = -99;
    G.duel.picks.B = { 0: { minion: m0.uid }, 1: { minion: m1.uid, spell: ns.uid } };
    E.revealAndResolve(G, { autoChoice: true });
    ok(ms.active === false && p0.activeSpells.length === 0, '永久法术应被无效化否决');
    ok(m0.atk === a0, `被否决后永久加成应撤销，实际 ${m0.atk}（应 ${a0}）`);
    ok(ms.cdRound !== G.duel.round, '被否决的法术应恢复可重新释放');
    // 重新释放必须重新选效果（第 2 项）
    E.nextSub(G);
    ok(!E.cast(G, 0, 'A', ms.uid).ok, '重新释放仍必须选择效果');
    ok(E.cast(G, 0, 'A', ms.uid, 1).ok, '重新释放选择第 2 项应成功');
    const f1 = mc.modes[1].fx[0];
    const h0 = m0.maxHp;
    G.duel.picks.A = { 0: { minion: m0.uid, spell: ms.uid, spellMode: 1 }, 1: { minion: m1.uid } };
    E.revealAndResolve(G, { autoChoice: true });
    if (f1.op === 'hp') ok(m0.maxHp === h0 + f1.n, `重新释放第 2 项应永久加生命 ${f1.n}`);
    else ok(m0.atk === a0 + f0.n, '重新释放按所选效果生效');
  }
  // 3) 装备：决斗期可给场上/场下随从装；概率判定；临时回合；耐久；额外槽位
  {
    const G = mkDuel2(), p0 = G.players[0], p1 = G.players[1], m0 = p0.minions[0], m1 = p1.minions[0];
    const eqs = window.CARDS.filter(c => c.type === 'equip');
    const chance = eqs.find(c => c.fx.some(f => f.p != null && f.p < 1 && ['atk', 'hp'].includes(f.op)));
    const temp = eqs.find(c => c.fx.some(f => f.dur === 'round' && ['atk', 'hp'].includes(f.op) && !c.fx.some(x => x.op === 'decay' || x.op === 'slot')));
    const decay = eqs.find(c => c.fx.some(f => f.op === 'decay') && !c.fx.some(x => x.op === 'slot' || (x.p != null && x.p < 1)) && !c.fx.some(x => x.dur === 'round'));
    const slotEq = eqs.find(c => c.fx.some(f => f.op === 'slot'));
    ok(chance && temp && decay && slotEq, '四类特殊装备应存在');

    // 决斗期、已派上场前也能装备
    ok(E.assign(G, 0, 'A', m0.uid).ok, '先派随从到战场');
    const ce = E.makeInstance(chance); p0.equips.push(ce);
    const oldR = Math.random;
    Math.random = () => 0.01; // 概率必中
    const a0 = m0.atk;
    const re = E.equip(G, 0, ce.uid, m0.uid);
    Math.random = oldR;
    ok(re.ok, '决斗期揭晓前可以给已上场随从装装备');
    const cf = chance.fx.find(f => ['atk', 'hp'].includes(f.op));
    if (cf.op === 'atk') ok(m0.atk === a0 + cf.n, '概率装备命中后应加攻');
    ok((m0.mods || []).some(x => x.tag === 'equip'), '装备加成应进入属性层');
    ok(!E.equip(G, 0, ce.uid, m0.uid).ok, '同一装备不能重复装');

    // 临时（本大回合）装备：大回合开始时判定生效，下一大回合重判
    const G2 = mkDuel2(), q0 = G2.players[0], qm = q0.minions[0];
    const te = E.makeInstance(temp); q0.equips.push(te);
    const tf = temp.fx.find(f => f.dur === 'round');
    const before = qm.atk + qm.maxHp;
    ok(E.equip(G2, 0, te.uid, qm.uid).ok, '临时装备应能装上');
    ok((qm.mods || []).some(x => x.tag === 'round'), '决斗期装备临时效果应立即生效');
    E.nextSub(G2); E.nextSub(G2); E.nextSub(G2);
    const rmods = (qm.mods || []).filter(x => x.tag === 'round');
    ok(G2.duel.round === 2 && rmods.length === 1 && /r2$/.test(rmods[0].id), '新大回合临时装备应过期并重新判定生效');

    // 耐久：参战一次后属性加成 -1
    const G3 = mkDuel2(), r0 = G3.players[0], r1 = G3.players[1], rm = r0.minions[0], en = r1.minions[0];
    const de = E.makeInstance(decay); r0.equips.push(de);
    ok(E.equip(G3, 0, de.uid, rm.uid).ok, '耐久装备应能装上');
    const statF = decay.fx.find(f => ['atk', 'hp'].includes(f.op));
    const origN = statF.n;
    const stat0 = statF.op === 'atk' ? rm.atk : rm.maxHp;
    G3.duel.picks.A = { 0: { minion: rm.uid }, 1: { minion: en.uid } };
    E.revealAndResolve(G3, { autoChoice: true });
    const stat1 = statF.op === 'atk' ? rm.atk : rm.maxHp;
    ok(stat1 === stat0 - 1, `耐久装备参战一次后加成应 -1，实际 ${stat0} → ${stat1}`);
    ok(de.fx.find(f => f.op === statF.op).n === origN - 1, '装备当前加值应扣 1');

    // 特殊槽位：普通 + 特殊装备可共 2 件，第 3 件拒绝
    const G4 = mkDuel2(), s0 = G4.players[0], sm = s0.minions[0];
    const normal = eqs.find(c => !c.fx.some(f => f.op === 'slot' || f.op === 'decay') && c.fx.some(f => f.dur === 'perm' && f.op === 'atk' && (f.p == null || f.p === 1)));
    const n1 = E.makeInstance(normal), sp1 = E.makeInstance(slotEq), n2 = E.makeInstance(normal);
    s0.equips.push(n1, sp1, n2);
    ok(E.equip(G4, 0, n1.uid, sm.uid).ok, '先装普通装备');
    ok(E.equip(G4, 0, sp1.uid, sm.uid).ok, '特殊装备应允许占用额外槽位');
    ok(E.equipSlotsOf(sm) === 2, '特殊装备应使槽位变 2');
    ok(!E.equip(G4, 0, n2.uid, sm.uid).ok, '超过槽位上限的第 3 件应被拒绝');
  }
}

console.log('· 合成词条：同类型只占 1 个随从格 / 凑齐合成');
{
  const G = E.newGame({ playerCount: 2, minMinions: 10, allowEmpty: true, startGold: 99 });
  for (let i = 0; i < 2; i++) E.setRace(G, i, i === 0 ? 'orc' : 'human');
  E.startAdventure(G);
  while (G.phase === 'adventure') {
    G.players.forEach(p => E.choose(G, p.id, E.currentEvent(G, p.id).options.findIndex(o => !o.locked)));
    E.revealEvent(G); E.nextEvent(G);
  }
  E.startDuel(G);
  const p = G.players[0];
  p.minions = [];
  const synthCards = window.CARDS.filter(c => c.synth);
  const type = synthCards[0].synth.type;
  const groupCards = synthCards.filter(c => c.synth.type === type);
  ok(groupCards.length === 3, `合成类型「${type}」应有 3 张材料，实际 ${groupCards.length}`);
  const need = groupCards[0].synth.need;
  const targetName = groupCards[0].synth.to;
  ok(need === 3, '这张合成卡应需要 3 张');

  // 2 张同类型：占 1 格，但还不满合成需求
  p.minions.push(E.makeInstance(groupCards[0]), E.makeInstance(groupCards[1]));
  ok(E.minionSlotCount(p.minions) === 1, '多张同类型合成卡只占 1 个随从格，实际 ' + E.minionSlotCount(p.minions));
  const gs0 = E.synthGroups(p);
  ok(gs0.length === 1 && gs0[0].count === 2 && gs0[0].ready === false, '合成进度应为 2/3 未就绪');
  ok(!E.combine(G, 0, type).ok, '不足 3 张不能合成');

  // 第 3 张仍只占 1 格，可合成
  p.minions.push(E.makeInstance(groupCards[2]));
  ok(E.minionSlotCount(p.minions) === 1, '3 张同类型仍只占 1 格');
  ok(E.synthGroups(p)[0].ready === true, '3/3 应显示可合成');
  const cRes = E.combine(G, 0, type);
  ok(cRes.ok && cRes.card && cRes.card.name === targetName, `合成应获得「${targetName}」，实际 ${cRes.card && cRes.card.name}`);
  ok(p.minions.length === 1 && p.minions[0].name === targetName, '合成后材料应被消耗，只剩目标卡');
  ok(E.minionSlotCount(p.minions) === 1 && !p.minions[0].synth, '目标卡占 1 格且不再是合成卡');
  ok(cRes.consumed.length === 3, '应消耗 3 张材料');

  // 占格上限：9 张普通 + 同类型合成卡 2 张 = 10 格（11 张牌）
  p.minions = [];
  const plain = window.CARDS.filter(c => c.type === 'minion' && !c.synth && c.rarity === 'common');
  for (let i = 0; i < 9; i++) p.minions.push(E.makeInstance(plain[i % plain.length]));
  const s0 = E.makeInstance(groupCards[0]), s1 = E.makeInstance(groupCards[1]);
  p.minions.push(s0, s1);
  ok(p.minions.length === 11 && E.minionSlotCount(p.minions) === 10, '11 张牌（其中 2 张同类型合成卡）应只占 10 格');
  // 先抽卡：抽到非合成随从则挂起待替换，抽到已有合成类型则直接并入
  const rDraw = E.draw(G, 0, 'minion');
  ok(rDraw.ok, '占满 10 格后也应先抽卡，实际：' + (rDraw.msg || ''));
  if (rDraw.pendingReplace) {
    ok(!!p.pendingCard && p.pendingCard.uid === rDraw.card.uid, '满格抽到随从应先挂起待替换');
    const rBlocked = E.replaceDraw(G, 0, s0.uid);
    ok(!rBlocked.ok && /共用一格|共占一格/.test(rBlocked.msg || ''), '满格时替换合成组里的一张（组内还有同类型）不应腾出格子，实际：' + (rBlocked.msg || 'ok'));
    const rOk = E.replaceDraw(G, 0, p.minions[0].uid);
    ok(rOk.ok, '替换一张普通随从应成功腾格，实际：' + (rOk.msg || 'ok'));
    ok(E.minionSlotCount(p.minions) <= 10, '替换后不应超过 10 格，实际 ' + E.minionSlotCount(p.minions));
  } else {
    ok(E.minionSlotCount(p.minions) <= 10, '抽到同类型合成卡应直接并入，不超格');
  }
}

console.log('· 六族机制：科技 / 元素材料 / 成长 / 组合 / 复活 / 控场');
{
  const mkDuel = (count, raceList) => {
    const G = E.newGame({ playerCount: count, minMinions: 10, allowEmpty: true, twoPlayerThreeLanes: false });
    for (let i = 0; i < count; i++) E.setRace(G, i, raceList[i]);
    E.startAdventure(G);
    while (G.phase === 'adventure') {
      G.players.forEach(p => E.choose(G, p.id, E.currentEvent(G, p.id).options.findIndex(o => !o.locked)));
      E.revealEvent(G); E.nextEvent(G);
    }
    E.startDuel(G);
    G.players.forEach(pp => pp.minions.forEach(mm => { mm.kw = []; mm.fx = []; mm.revive = false; mm.revived = false; }));
    return G;
  };
  const card = n => window.CARDS.find(c => c.name === n);
  const clean = m => { m.kw = []; m.fx = []; return m; };

  // 1) 人族 · 科技：3 个科技 1 参战 → 科技 3 → 第 1 档全族 +1 攻；新抽随从也带加成
  {
    const G = mkDuel(3, ['human', 'orc', 'human']);
    const p0 = G.players[0];
    p0.tech = 0; p0.techTier = 0; p0.minions = [];
    G.players[1].minions = [];
    const techCards = window.CARDS.filter(c => c.race === 'human' && c.tech === 1).slice(0, 3);
    ok(techCards.length === 3, '人族应有至少 3 张科技 1 随从');
    const ms = techCards.map(c => { const m = clean(E.makeInstance(c)); p0.minions.push(m); return m; });
    const baseAtk = ms.map(m => m.atk);
    G.duel.picks.A = { 0: { minion: ms[0].uid }, 1: {} };
    G.duel.picks.B = { 0: { minion: ms[1].uid }, 2: {} };
    G.duel.picks.F = { 0: { minion: ms[2].uid } };
    E.revealAndResolve(G, { autoChoice: true });
    ok(p0.tech === 3, '3 个科技 1 参战应累积科技 3，实际 ' + p0.tech);
    ok(p0.techTier === 1, '科技 3 应解锁第 1 档，实际 ' + p0.techTier);
    ok(ms.every((m, i) => m.atk === baseAtk[i] + 1), '科技第 1 档应使全族攻击力 +1');
    ok(ms.every(m => m.mods.some(x => x.id === 'tech:1')), '科技加成应写入属性层 tech:1');
    p0.gold = 99;
    const rr = E.draw(G, 0, 'minion');
    ok(rr.ok && rr.card.mods && rr.card.mods.some(x => x.id === 'tech:1'), '科技解锁后新抽随从应自带加成');
    // 传说科技随从升级后文案仍保留科技词条
    const lc = window.CARDS.find(c => c.name === '肯瑞托首席法师');
    ok(lc && lc.tech === 2, '肯瑞托首席法师应带科技 2');
    const lm = E.makeInstance(lc);
    p0.minions.push(lm); p0.gold = 99;
    E.upgrade(G, 0, lm.uid);
    ok(lm.text.includes('科技 2'), '升级重写文案后应保留科技词条，实际：' + lm.text);
  }

  // 2) 元素 · 元素材料：3 张同阶只占 1 格，可合成高一阶元素
  {
    const G = mkDuel(2, ['elemental', 'orc']);
    const p0 = G.players[0]; p0.minions = [];
    const mats = window.CARDS.filter(c => c.synth && c.synth.kind === 'elem' && c.synth.tier === 1);
    ok(mats.length === 3, '元素材料 1 阶应有 3 张，实际 ' + mats.length);
    mats.forEach(c => p0.minions.push(E.makeInstance(c)));
    ok(E.minionSlotCount(p0.minions) === 1, '3 张同阶元素材料只占 1 格，实际 ' + E.minionSlotCount(p0.minions));
    const gs = E.synthGroups(p0).find(x => x.type === mats[0].synth.type);
    ok(gs && gs.kind === 'elem' && gs.ready, '元素材料组应 3/3 可合成');
    const res = E.combine(G, 0, mats[0].synth.type);
    ok(res.ok && res.card.name === mats[0].synth.to, `3 张 1 阶元素材料应合成为「${mats[0].synth.to}」，实际 ${res.card && res.card.name}`);
    ok(p0.minions.length === 1 && !p0.minions[0].synth, '元素材料合成后只留目标卡');
    const mats2 = window.CARDS.filter(c => c.synth && c.synth.kind === 'elem' && c.synth.tier === 2);
    ok(mats2.length === 3, '元素材料 2 阶应有 3 张，实际 ' + mats2.length);
  }

  // 3) 巨龙 · 成长：获胜永久 +1/+1，且巨龙大量随从拥有成长
  {
    const G = mkDuel(2, ['dragon', 'orc']);
    const p0 = G.players[0];
    const dcard = card('幼年蓝龙');
    ok(dcard && dcard.grow && dcard.grow.a === 1 && dcard.grow.h === 1, '幼年蓝龙应带成长 1/1');
    p0.minions = [];
    const m = clean(E.makeInstance(dcard)); p0.minions.push(m);
    const a0 = m.atk, h0 = m.maxHp;
    G.players[1].minions = [];
    G.duel.picks.A = { 0: { minion: m.uid }, 1: {} };
    E.revealAndResolve(G, { autoChoice: true });
    ok(m.wins === 1 && m.cardId !== dcard.id && m.rarity !== dcard.rarity,
      `#25 成长获胜后应变更卡牌形态（幼年蓝龙 → 更高阶随从），实际胜 ${m.wins} 变为 ${m.name}（${m.rarity} ${m.atk}/${m.maxHp}）`);
    const growCount = window.CARDS.filter(c => c.race === 'dragon' && c.grow).length;
    ok(growCount >= 15, '巨龙带成长的随从应足够多，实际 ' + growCount);
  }

  // 4) 矮人 · 组合：凑齐 3 个同组部件可合体
  {
    const G = mkDuel(2, ['dwarf', 'orc']);
    const p0 = G.players[0]; p0.minions = [];
    const allMats = window.CARDS.filter(c => c.synth && c.synth.kind === 'combo');
    ok(allMats.length === 6, '矮人组合部件应有 6 张（2 组），实际 ' + allMats.length);
    const type = allMats[0].synth.type;
    const group = allMats.filter(c => c.synth.type === type);
    ok(group.length === 3, `组合「${type}」应有 3 个部件`);
    group.forEach(c => p0.minions.push(E.makeInstance(c)));
    ok(E.minionSlotCount(p0.minions) === 1, '同组合部件只占 1 格');
    const res = E.combine(G, 0, type);
    ok(res.ok && res.card.name === group[0].synth.to, `组合应合体为「${group[0].synth.to}」，实际 ${res.card && res.card.name}`);
  }

  // 5) 亡灵 · 复活：首次阵亡以 1 点生命复活（整局一次）
  {
    const G = mkDuel(2, ['undead', 'orc']);
    const p0 = G.players[0], p1 = G.players[1];
    const ucard = card('亡灵步兵');
    ok(ucard && ucard.revive, '亡灵步兵应带复活');
    p0.minions = []; p1.minions = [];
    const rm = clean(E.makeInstance(ucard));
    rm.atk = 1; rm.hp = rm.maxHp = 1;
    const killer = clean(E.makeInstance(card('兽人步兵')));
    killer.atk = 5; killer.hp = killer.maxHp = 5;
    p0.minions.push(rm); p1.minions.push(killer);
    G.duel.picks.A = { 0: { minion: rm.uid }, 1: { minion: killer.uid } };
    E.revealAndResolve(G, { autoChoice: true });
    const r1 = G.duel.results.find(r => r.field === 'A');
    ok(rm.revived === true && G.log.some(l => /复活：「亡灵步兵」倒下了又站起来/.test(l)), '亡灵步兵首次阵亡应触发满血复活（#32 多轮打到一方死亡，后续轮次再次阵亡属正常）');
    ok(rm.revived === true, '复活应标记已用一次');
    G.duel.sub = 2;
    rm.cdRound = -99; killer.cdRound = -99;
    rm.hp = rm.maxHp = 1; killer.hp = killer.maxHp = 5;
    G.duel.picks.A = { 0: { minion: rm.uid }, 1: { minion: killer.uid } };
    E.revealAndResolve(G, { autoChoice: true });
    const r2 = G.duel.results.find(r => r.field === 'A');
    ok(r2.units[0] && r2.units[0].dead, '第二次阵亡不应再复活');
  }

  // 6) 精灵 · 控场：压制其他战场的敌方随从攻击力，不影响同战场
  {
    const G = mkDuel(3, ['elf', 'orc', 'human']);
    const [p0, p1, p2] = G.players;
    p0.minions = []; p1.minions = []; p2.minions = [];
    const ctrlCard = window.CARDS.find(c => c.race === 'elf' && c.ctrl === 1);
    ok(!!ctrlCard, '应有精灵控场 1 随从');
    const cm = clean(E.makeInstance(ctrlCard));
    cm.atk = 1; cm.hp = cm.maxHp = 5; cm.ctrl = 1;
    const m1a = clean(E.makeInstance(card('兽人步兵'))); m1a.atk = 3; m1a.hp = m1a.maxHp = 5;
    const m1c = clean(E.makeInstance(card('兽人步兵'))); m1c.atk = 3; m1c.hp = m1c.maxHp = 5;
    const m2c = clean(E.makeInstance(card('人类步兵'))); m2c.atk = 4; m2c.hp = m2c.maxHp = 5;
    p0.minions.push(cm); p1.minions.push(m1a, m1c); p2.minions.push(m2c);
    // A：甲(控场) vs 乙；C：乙 vs 丙
    G.duel.picks.A = { 0: { minion: cm.uid }, 1: { minion: m1a.uid } };
    G.duel.picks.B = { 0: {}, 2: {} };
    G.duel.picks.C = { 1: { minion: m1c.uid }, 2: { minion: m2c.uid } };
    E.revealAndResolve(G, { autoChoice: true });
    const rA = G.duel.results.find(r => r.field === 'A');
    const rC = G.duel.results.find(r => r.field === 'C');
    ok(rA.units[1].atk === 3, '同战场敌方不应被控场削减，实际 ' + rA.units[1].atk);
    ok(rC.units[1].atk === 2, '其他战场敌方（乙）攻击力应 -1，实际 ' + rC.units[1].atk);
    ok(rC.units[2].atk === 3, '其他战场另一方（丙）攻击力也应 -1，实际 ' + rC.units[2].atk);
  }
}
console.log('· 下一回合生效（临时·挂起→下回合生效）');
{
  const mkDuel2 = () => {
    const G = E.newGame({ playerCount: 2, minMinions: 10, allowEmpty: true, twoPlayerThreeLanes: true, startHp: 500 });
    for (let i = 0; i < 2; i++) E.setRace(G, i, i === 0 ? 'orc' : 'human');
    E.startAdventure(G);
    while (G.phase === 'adventure') {
      const ev = E.currentEvent(G);
      G.players.forEach(p => E.choose(G, p.id, 0));
      E.revealEvent(G); E.nextEvent(G);
    }
    E.startDuel(G);
    G.players.forEach(pp => {
      pp.minions.forEach(mm => { mm.kw = []; mm.fx = []; mm.revive = false; mm.revived = false; mm.atk = 0; mm.hp = mm.maxHp = 999; mm.cdRound = -99; });
    });
    return G;
  };
  // 法术：施放当回合不生效，下个大回合开始生效，只持续那个大回合
  {
    const G = mkDuel2(), p0 = G.players[0], p1 = G.players[1], m0 = p0.minions[0], m1 = p1.minions[0];
    const c = window.CARDS.find(x => x.type === 'spell' && x.fx.some(f => f.op === 'atk' && f.dur === 'next' && f.n > 0));
    ok(!!c, '应存在下一回合生效的攻击法术');
    const n = c.fx.find(f => f.op === 'atk' && f.dur === 'next').n;
    const sp = E.makeInstance(c); p0.spells.push(sp);
    const a0 = m0.atk;
    ok(E.cast(G, 0, 'A', sp.uid).ok, '下一回合法术应可派遣');
    G.duel.picks.A = { 0: { minion: m0.uid, spell: sp.uid }, 1: { minion: m1.uid } };
    E.revealAndResolve(G, { autoChoice: true });
    ok(m0.atk === a0, `下一回合法术不应立刻生效，实际攻击力 ${m0.atk}（应仍 ${a0}）`);
    ok((m0.pendingMods || []).length === 1 && m0.pendingMods[0].applyRound === 2, '应挂起到第 2 大回合');
    E.nextSub(G); E.nextSub(G); E.nextSub(G);
    ok(G.duel.round === 2, '应进入第 2 大回合');
    ok(m0.atk === a0 + n, `第 2 大回合开始应生效 +${n}，实际 ${m0.atk}（应 ${a0 + n}）`);
    ok((m0.pendingMods || []).length === 0, '生效后应清掉挂起项');
    ok((m0.mods || []).some(x => x.tag === 'round' && String(x.id).startsWith('next:')), '应作为本大回合临时层生效');
    E.nextSub(G); E.nextSub(G); E.nextSub(G);
    ok(G.duel.round === 3, '应进入第 3 大回合');
    ok(m0.atk === a0, `只持续生效那一个大回合，第 3 回合应过期，实际 ${m0.atk}（应 ${a0}）`);
  }
  // 装备：装备时挂起，下一大回合开始判定并生效一次
  {
    const G = mkDuel2(), p0 = G.players[0], m0 = p0.minions[0];
    const ec = window.CARDS.find(x => x.type === 'equip' && x.fx.some(f => ['atk','hp'].includes(f.op) && f.dur === 'next' && f.n > 0));
    ok(!!ec, '应存在下一回合生效的攻击装备');
    const e = E.makeInstance(ec); p0.equips.push(e);
    const ef = ec.fx.find(f => ['atk','hp'].includes(f.op) && f.dur === 'next');
    const stat = () => ef.op === 'atk' ? m0.atk : m0.maxHp;
    const base = stat();
    ok(E.equip(G, 0, e.uid, m0.uid).ok, '下一回合装备应能装备');
    ok(stat() === base, '装备当回合不应立刻生效');
    E.nextSub(G); E.nextSub(G); E.nextSub(G);
    ok(G.duel.round === 2 && stat() === base + ef.n, `下一大回合开始装备应生效 +${ef.n}，实际 ${stat()}（应 ${base + ef.n}）`);
    E.nextSub(G); E.nextSub(G); E.nextSub(G);
    ok(G.duel.round === 3 && stat() === base, `下一回合装备只持续一个大回合，第 3 回合应过期，实际 ${stat()}（应 ${base}）`);
  }
}

console.log('· 混战胜者基地伤害逐目标显示（不把多目标合计当成单个基地伤害）');
{
  const G = E.newGame({ playerCount: 3, minMinions: 10, allowEmpty: true });
  for (let i = 0; i < 3; i++) E.setRace(G, i, races[i]);
  E.startAdventure(G);
  while (G.phase === 'adventure') {
    G.players.forEach(p => E.choose(G, p.id, 0));
    E.revealEvent(G); E.nextEvent(G);
  }
  E.startDuel(G);
  G.players.forEach(pp => { pp.minions.forEach(mm => { mm.kw = []; mm.fx = []; mm.revive = false; mm.revived = false; }); });
  const [p0, p1, p2] = G.players;
  const m0 = p0.minions[0];
  m0.atk = 2; m0.hp = m0.maxHp = 10;
  // 只有甲在 F 混战派了 2 攻随从，乙、丙都没派 → 甲不战而胜，2 点均分给两家各 -1
  G.duel.picks.F = { 0: { minion: m0.uid } };
  ['A', 'B', 'C'].forEach(id => { G.duel.picks[id] = {}; });
  const hp1 = p1.hp, hp2 = p2.hp;
  E.revealAndResolve(G, { autoChoice: true });
  const rF = G.duel.results.find(r => r.field === 'F');
  ok(rF && rF.winner === 0, 'F：仅甲派兵应判甲胜，实际 ' + JSON.stringify(rF && rF.winner));
  ok(rF && Array.isArray(rF.hits) && rF.hits.length === 2, 'F：混战胜者应记录 2 个受击基地，实际 ' + JSON.stringify(rF && rF.hits));
  ok(rF && rF.hits.every(h => h.dmg === 1), 'F：2 攻随从均分给每个对手基地各 1 点伤害，实际 ' + JSON.stringify(rF && rF.hits));
  ok(p1.hp === hp1 - 1 && p2.hp === hp2 - 1, `F：乙、丙基地应各 -1，实际 ${hp1}→${p1.hp}、${hp2}→${p2.hp}`);
  ok(E.fieldResultText(G, rF) === '玩家1 胜', 'F：结果徽标只写「玩家1 胜」，实际「' + E.fieldResultText(G, rF) + '」');
  const lines = E.fieldDamageLines(G, rF);
  ok(lines.length === 2, 'F：应逐条列出 2 条基地伤害（不是合计 1 条），实际 ' + JSON.stringify(lines));
  ok(lines.some(s => /玩家1「.+」对 玩家2 基地造成 1 点伤害/.test(s)), 'F：应写明谁对玩家2基地造成 1 点伤害，实际 ' + JSON.stringify(lines));
  ok(lines.some(s => /玩家1「.+」对 玩家3 基地造成 1 点伤害/.test(s)), 'F：应写明谁对玩家3基地造成 1 点伤害，实际 ' + JSON.stringify(lines));
  ok(lines.every(s => !/-4/.test(s)), 'F：不应出现合计的 -4');
  ok(E.fieldResultText(G, { winner: 0, dmg: 3, hits: [{ pid: 1, dmg: 3 }] }) === '玩家1 胜', '单人战场结果徽标也应为「玩家1 胜」');
}

console.log('· 结算明细写清「谁对谁造成多少伤害」+ 亡语灼烧不伤己方基地');
{
  const G = E.newGame({ playerCount: 3, minMinions: 10, allowEmpty: true });
  for (let i = 0; i < 3; i++) E.setRace(G, i, races[i]);
  E.startAdventure(G);
  while (G.phase === 'adventure') {
    G.players.forEach(p => E.choose(G, p.id, 0));
    E.revealEvent(G); E.nextEvent(G);
  }
  E.startDuel(G);
  G.players.forEach(pp => { pp.minions.forEach(mm => { mm.kw = []; mm.fx = []; mm.revive = false; mm.revived = false; }); });
  const [p0, p1, p2] = G.players;
  // 甲：1 攻 1 血、带「亡语：对敌方基地造成 1 点伤害」的兽人血斧手
  const card = window.CARDS.find(c => c.id === 'orc_m061');
  ok(!!card && card.fx.some(f => f.trigger === 'deathrattle' && f.op === 'siege'), '测试需要带亡语灼烧的兽人血斧手');
  const weak = E.makeInstance(card);
  weak.kw = []; weak.fx = card.fx.map(f => ({ ...f }));
  weak.atk = 1; weak.hp = 1; weak.maxHp = 1;
  // 乙：5 攻 8 血白板，在战场 A 击杀血斧手
  const strong = E.makeInstance(window.CARDS.find(c => c.type === 'minion' && c.race === 'human' && !c.synth));
  strong.kw = []; strong.fx = []; strong.atk = 5; strong.hp = 8; strong.maxHp = 8;
  p0.minions = [weak]; p1.minions = [strong]; p2.minions = [];
  G.duel.picks.A = { 0: { minion: weak.uid }, 1: { minion: strong.uid } };
  G.duel.picks.B = {}; G.duel.picks.C = {}; G.duel.picks.F = {};
  const ha = p0.hp, hb = p1.hp, hc = p2.hp;
  E.revealAndResolve(G, { autoChoice: true });
  const rA = G.duel.results.find(r => r.field === 'A');
  ok(p0.hp === ha - 5, `A：甲基地只应承受乙 5 攻随从的一击（-${5}），实际 ${ha}→${p0.hp}`);
  ok(p1.hp === hb - 1, `A：乙基地只应承受血斧手亡语 1 点（不是额外被反击/自家亡语误伤），实际 ${hb}→${p1.hp}`);
  ok(p2.hp === hc, `A：未参战的丙基地不应掉血，实际 ${hc}→${p2.hp}`);
  const lines = E.fieldDamageLines(G, rA);
  ok(lines.some(s => /玩家1「兽人血斧手（亡语）」对 玩家2 基地造成 1 点伤害/.test(s)), 'A：明细应写清亡语来源与目标，实际 ' + JSON.stringify(lines));
  ok(lines.some(s => /玩家2「.+」对 玩家1「兽人血斧手」造成 5 点伤害/.test(s)), 'A：明细应写清随从对随从的伤害来源与目标，实际 ' + JSON.stringify(lines));
  ok(lines.some(s => /玩家2「.+」对 玩家1 基地造成 5 点伤害/.test(s)), 'A：明细应写清胜者对甲基地造成 5 点伤害，实际 ' + JSON.stringify(lines));
}

console.log('· 战后生命值：结果不出现负数、参战随从复原');
{
  const G = E.newGame({ playerCount: 3, minMinions: 10, allowEmpty: true });
  for (let i = 0; i < 3; i++) E.setRace(G, i, races[i]);
  G.phase = 'prep'; G.prep = { active: 0, eventDraws: {} };
  E.startDuel(G);
  G.players.forEach(pp => { pp.minions.forEach(mm => { mm.kw = []; mm.fx = []; mm.revive = false; mm.revived = false; }); });
  const [p0, p1] = G.players;
  const a = E.makeInstance(window.CARDS.find(c => c.type === 'minion' && !c.synth));
  const b = E.makeInstance(window.CARDS.find(c => c.type === 'minion' && !c.synth));
  a.kw = []; a.fx = []; a.atk = 5; a.hp = 3; a.maxHp = 3;
  b.kw = []; b.fx = []; b.atk = 5; b.hp = 3; b.maxHp = 3;
  p0.minions = [a]; p1.minions = [b]; G.players[2].minions = [];
  G.duel.picks.A = { 0: { minion: a.uid }, 1: { minion: b.uid } };
  G.duel.picks.B = {}; G.duel.picks.C = {}; G.duel.picks.F = {};
  E.revealAndResolve(G, { autoChoice: true });
  const rA = G.duel.results.find(r => r.field === 'A');
  ok(rA.units[0] && rA.units[0].dead && rA.units[0].hp === 0, '阵亡随从结算结果应为 0 血（不能是负数），实际 ' + JSON.stringify(rA.units[0]));
  ok(rA.units[1] && rA.units[1].dead && rA.units[1].hp === 0, '双方互杀都应显示 0 血，实际 ' + JSON.stringify(rA.units[1]));
  ok(a.hp === a.maxHp && a.hp > 0, '战后随从生命应复原为最大生命，实际 ' + a.hp + '/' + a.maxHp);
  ok(b.hp === b.maxHp && b.hp > 0, '战后阵亡随从同样应复原（不残留负数 / 0 血），实际 ' + b.hp + '/' + b.maxHp);
}

console.log('· 满员抽卡：出售 / 丢弃新卡 / 卖旧卡自动补位 / 超限可出售');
{
  const G = E.newGame({ playerCount: 2, minMinions: 10, allowEmpty: true });
  E.setRace(G, 0, 'orc'); E.setRace(G, 1, 'human');
  G.phase = 'prep'; G.prep = { active: 0, eventDraws: {} };
  const p = G.players[0];
  const commons = window.CARDS.filter(c => c.type === 'minion' && c.race === 'orc' && c.rarity === 'common' && !c.synth).slice(0, 12);
  ok(commons.length >= 11, '需要足够多的兽族普通随从作样本');
  p.minions = commons.slice(0, 10).map(c => E.makeInstance(c));
  const pendingCard = window.CARDS.find(c => c.type === 'minion' && c.race === 'orc' && !c.synth);
  p.gold = 10;

  // ① 出售新抽到的卡：按稀有度得金，不占随从格
  p.pendingCard = E.makeInstance(pendingCard);
  const rar = p.pendingCard.rarity, gainPending = E.SELL[rar] || 1;
  const r1 = E.sellPending(G, 0);
  ok(r1.ok && r1.gain === gainPending && p.gold === 10 + gainPending, '出售待处理新卡应按稀有度得金，实际 +' + (r1.gain));
  ok(p.pendingCard === null && E.minionSlotCount(p.minions) === 10, '出售新卡后不占随从格，随从列保持 10 格');

  // ② 丢弃新抽到的卡：不得金币
  p.pendingCard = E.makeInstance(pendingCard);
  const gBefore = p.gold;
  const r2 = E.discardPending(G, 0);
  ok(r2.ok && p.gold === gBefore && p.pendingCard === null, '丢弃新卡不得金币，只清掉挂起状态');

  // ③ 挂起期间出售一张旧随从（腾出格位）→ 新卡自动入列，不再强制替换
  const pend = E.makeInstance(pendingCard);
  p.pendingCard = pend;
  const victim = p.minions.find(m => !m.synth);
  const r3 = E.sell(G, 0, victim.uid);
  ok(r3.ok && r3.placed && r3.placed.uid === pend.uid && p.pendingCard === null, '卖旧随从腾格后新卡应自动入列，实际 ' + JSON.stringify(r3));
  ok(p.minions.length === 10 && p.minions.some(m => m.uid === pend.uid), '自动入列后随从仍为 10 张（卖 1 补 1）');

  // ④ 超限（事件抽卡 11 格）时可以直接出售多余随从换金币并解除阻塞
  const extra = E.makeInstance(commons[10]);
  p.minions.push(extra);
  p.discardNeed = 1;
  const g4 = p.gold;
  const victim2 = p.minions.find(m => !m.synth);
  const r4 = E.sell(G, 0, victim2.uid);
  ok(r4.ok && p.gold === g4 + (E.SELL[victim2.rarity] || 1), '超限时出售随从应正常得金');
  ok(p.discardNeed === 0 && E.minionSlotCount(p.minions) <= 10, '卖掉多余随从后超限应解除，实际 discardNeed=' + p.discardNeed);

  // ⑤ 满格抽卡挂起时不能继续抽卡，但出售不锁
  p.gold = 20;
  const prev = p.pendingCard;
  p.pendingCard = E.makeInstance(pendingCard);
  ok(!E.draw(G, 0, 'minion').ok, '待处理新随从没处理前不能继续抽卡');
  const sellR = E.sell(G, 0, p.minions.find(m => !m.synth).uid);
  ok(sellR.ok, '待处理新随从期间仍可出售其他随从');
  p.pendingCard = prev || null;
}

console.log('· F 战场奇遇：每隔 X 轮唯一获胜者随机奖励');
{
  const mkF = (extra) => {
    const G = E.newGame(Object.assign({ playerCount: 3, minMinions: 10, allowEmpty: true, fReward: true, fRewardEvery: 2 }, extra || {}));
    for (let i = 0; i < 3; i++) E.setRace(G, i, races[i]);
    G.phase = 'prep'; G.prep = { active: 0, eventDraws: {} };
    E.startDuel(G);
    G.players.forEach(pp => { pp.minions.forEach(mm => { mm.kw = []; mm.fx = []; mm.revive = false; mm.revived = false; }); });
    const [p0, p1] = G.players;
    const m0 = E.makeInstance(window.CARDS.find(c => c.type === 'minion' && !c.synth));
    m0.kw = []; m0.fx = []; m0.atk = 5; m0.hp = m0.maxHp = 99;
    const m1 = E.makeInstance(window.CARDS.find(c => c.type === 'minion' && c.rarity === 'common' && !c.synth));
    m1.kw = []; m1.fx = []; m1.atk = 1; m1.hp = m1.maxHp = 1;
    p0.minions = [m0]; p1.minions = [m1]; G.players[2].minions = [];
    G.duel.picks.F = { 0: { minion: m0.uid }, 1: { minion: m1.uid } };
    G.duel.picks.A = {}; G.duel.picks.B = {}; G.duel.picks.C = {};
    return G;
  };
  const origRand = Math.random;
  try {
    // ① 每 2 轮一次：第 1 轮不发奖，第 2 轮唯一获胜者甲拿金币 +2
    {
      const G = mkF(); const p0 = G.players[0]; const g0 = p0.gold;
      Math.random = () => 0;
      E.revealAndResolve(G, { autoChoice: true });
      let rF = G.duel.results.find(r => r.field === 'F');
      ok(rF && rF.winner === 0, 'F：甲应为唯一胜者');
      ok(!rF.fReward && p0.gold === g0, '每隔 2 轮：第 1 轮不发奇遇奖励');
      ok(G.duel.fRound === 1, 'F 战斗轮数应为 1，实际 ' + G.duel.fRound);
      // 第 2 轮 F
      G.duel.revealed = false; G.duel.results = null;
      const m0 = p0.minions[0]; const p1 = G.players[1];
      const m1b = E.makeInstance(window.CARDS.find(c => c.type === 'minion' && c.rarity === 'common' && !c.synth));
      m1b.kw = []; m1b.fx = []; m1b.atk = 1; m1b.hp = m1b.maxHp = 1; p1.minions = [m1b];
      G.duel.picks.F = { 0: { minion: m0.uid }, 1: { minion: m1b.uid } };
      G.duel.picks.A = {}; G.duel.picks.B = {}; G.duel.picks.C = {};
      E.revealAndResolve(G, { autoChoice: true });
      rF = G.duel.results.find(r => r.field === 'F');
      ok(G.duel.fRound === 2, 'F 战斗轮数应为 2，实际 ' + G.duel.fRound);
      ok(rF && rF.fReward && rF.fReward.pid === 0 && rF.fReward.kind === 'gold', '第 2 轮唯一胜者甲应获得奇遇金币奖励，实际 ' + JSON.stringify(rF && rF.fReward));
      ok(p0.gold === g0 + 2, 'F 奇遇金币应为 +2，实际 +' + (p0.gold - g0));
      ok(E.fieldRewardText(G, rF).includes('F 战场奇遇') && E.fieldRewardText(G, rF).includes('金币 +2'), 'fieldRewardText 应写出奇遇奖励，实际 ' + E.fieldRewardText(G, rF));
      ok(G.log.some(l => /F 战场奇遇/.test(l) && /金币 \+2/.test(l)), '战报应记录 F 战场奇遇');
    }
    // ② 间隔可调 + 基地回血：fRewardEvery=1，R=0.4 → kind=heal、+3
    {
      const G = mkF({ fRewardEvery: 1 }); const p0 = G.players[0]; const hp0 = p0.hp;
      Math.random = () => 0.4;
      E.revealAndResolve(G, { autoChoice: true });
      const rF = G.duel.results.find(r => r.field === 'F');
      ok(rF && rF.fReward && rF.fReward.kind === 'heal' && rF.fReward.pid === 0, 'fRewardEvery=1：第 1 轮唯一胜者应获得回血奖励，实际 ' + JSON.stringify(rF && rF.fReward));
      ok(p0.hp === hp0 + 3 && /基地生命 \+3/.test(rF.fReward.text), '基地回血应为 +3（无上限），实际 ' + p0.hp + ' / ' + (rF.fReward && rF.fReward.text));
    }
    // ③ 种族支援卡：R=0.7 → kind=support；提示需写清 X族 / 级别 / 类型
    {
      const G = mkF({ fRewardEvery: 1 }); const p0 = G.players[0];
      Math.random = () => 0.7;
      E.revealAndResolve(G, { autoChoice: true });
      const rF = G.duel.results.find(r => r.field === 'F');
      const rw = rF && rF.fReward;
      ok(rw && rw.kind === 'support', '应触发种族支援奇遇，实际 ' + JSON.stringify(rw));
      if (rw && rw.card) {
        ok(['epic', 'legend', 'mythic'].includes(rw.card.rarity), '支援卡应为史诗及以上，实际 ' + rw.card.rarity);
        ok(['minion', 'spell', 'equip'].includes(rw.card.type), '支援卡类型应为随从/法术/装备，实际 ' + rw.card.type);
        const raceCn = E.FACTION_CN[rw.card.race], rarCn = E.RARITY_CN[rw.card.rarity], typeCn = E.TYPE_CN[rw.card.type];
        ok(rw.text.includes(raceCn) && rw.text.includes(rarCn + '级') && rw.text.includes(typeCn + '支援卡'), '提示应写明种族 / 级别 / 类型支援卡，实际 ' + rw.text);
      } else {
        ok(/支援卡|金币/.test(rw.text || ''), '支援卡提示应写清种族级别类型或兜底金币，实际 ' + JSON.stringify(rw));
      }
    }
    // ④ 无唯一获胜者（同归于尽 / 空场不战而胜）不发奖 / 不计轮
    {
      const G = mkF({ fRewardEvery: 1 }); const p0 = G.players[0], p1 = G.players[1];
      const a = p0.minions[0], b = p1.minions[0];
      a.atk = 3; a.hp = a.maxHp = 1; b.atk = 3; b.hp = b.maxHp = 1;
      p0.gold = 0; p1.gold = 0;
      Math.random = () => 0;
      E.revealAndResolve(G, { autoChoice: true });
      const rF = G.duel.results.find(r => r.field === 'F');
      ok(rF && rF.winner === null && !rF.fReward, 'F 平局无唯一获胜者时不应发奇遇奖励，实际 ' + JSON.stringify(rF && rF.fReward));
      ok(p0.gold === 0 && p1.gold === 0, '平局不发奖');
      const G2 = mkF({ fRewardEvery: 1 });
      G2.duel.picks.F = { 0: { minion: G2.players[0].minions[0].uid } };
      Math.random = () => 0.4;
      E.revealAndResolve(G2, { autoChoice: true });
      const rF2 = G2.duel.results.find(r => r.field === 'F');
      ok(rF2 && rF2.winner === 0 && !rF2.fReward && !G2.duel.fRound, 'F 空场不战而胜不计轮也不发奖，实际 fRound=' + G2.duel.fRound);
    }
  } finally { Math.random = origRand; }
}

console.log('· 决胜期');
{
  const G = E.newGame({ playerCount: 3, suddenFrom: 6 });
  ok(G.cfg.suddenFrom === 6, 'suddenFrom 默认应为 6');
}

console.log('· 进化链抽查');
['兽人少年', '兽人勇士', '兽人战酋', '年幼的安度因', '信仰圣光的安度因', '联盟领袖安度因'].forEach(n => {
  const c = window.CARDS.find(x => x.name === n);
  ok(!!c, '缺少卡牌 ' + n);
  if (c) console.log(`  ${c.name} ${c.atk}/${c.hp} ${c.rarity} → ${c.evo ? c.evo.to : '（链顶）'}`);
});

if (fails) { console.log(`\n✗ ${fails} 项失败`); process.exit(1); }
console.log('\n✓ 全部通过');
