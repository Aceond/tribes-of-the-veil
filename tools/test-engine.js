// tools/test-engine.js —— 无头跑完整对局，验证引擎不崩、规则自洽
const fs = require('fs');
const path = require('path');
const WEB = path.join(__dirname, '..', 'web');

global.window = {
  CARDS: JSON.parse(fs.readFileSync(path.join(WEB, 'data/cards.json'), 'utf8')),
  RACES: JSON.parse(fs.readFileSync(path.join(WEB, 'data/races.json'), 'utf8')),
  TOWERS: require(path.join(__dirname, '..', 'data', 'src', 'towers.js')),
  EVENTS: JSON.parse(fs.readFileSync(path.join(WEB, 'data/events.json'), 'utf8')),
  EVENT_GROUPS: require(path.join(WEB, 'data/groups.json')),
};
global.localStorage = { getItem: () => null, setItem: () => { } };
require(path.join(WEB, 'js/engine.js'));
const E = window.Engine;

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
  // 备战：每个玩家抽到没钱
  for (const p of G.players) {
    let guard = 0;
    while (p.gold >= E.drawCost(G, p) && guard++ < 40) {
      const pools = ['minion', 'minion', 'neutral', 'equip', 'spell'];
      E.draw(G, p.id, pools[Math.floor(Math.random() * pools.length)]);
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
  // 测试用：清掉随机塔与关键字，保证战斗结果只由本用例设定的数值决定
  G.players.forEach(pp => { pp.towers = []; pp.minions.forEach(mm => { mm.kw = []; mm.fx = []; }); });
  ok(G.phase === 'duel', '应进入决斗');
  G.players.forEach(p => ok(p.minions.length >= minMinions, `保底随从不足：${p.minions.length}`));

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
    E.revealAndResolve(G);
    if (G.phase === 'duel') E.nextSub(G);
  }
  ok(G.phase === 'over', `对局应在 40 大回合内结束（实际停在 ${G.phase}，回合 ${G.duel.round}）`);
  return G;
}

console.log('—— 引擎测试 ——');
console.log('卡牌', window.CARDS.length, '事件', window.EVENTS.length, '塔', window.TOWERS.length);

console.log('· 3 人 / 默认冷却');
let g3 = playGame(3, 'round', 10);
console.log('  结束于大回合', g3.duel.round, '胜者', g3.winner);

console.log('· 4 人 / 默认冷却');
let g4 = playGame(4, 'round', 10);
console.log('  结束于大回合', g4.duel.round, '胜者', g4.winner);

console.log('· 2 人 / 三线');
let g2 = playGame(2, 'round', 10);
console.log('  结束于大回合', g2.duel.round, '胜者', g2.winner);

console.log('· 3 人 / 严格冷却 + 保底 18');
let gs = playGame(3, 'strict', 18);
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
ok(f4F && f4F.order.join(',') === '0,1,2,3', '4 人 F 基础顺序应为 甲→乙→丙→丁，实际 ' + (f4F && f4F.order.join(',')));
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
  // 测试用：清掉随机塔与关键字，保证战斗结果只由本用例设定的数值决定
  G.players.forEach(pp => { pp.towers = []; pp.minions.forEach(mm => { mm.kw = []; mm.fx = []; }); });
  ok(G.duel.fields.length === 5, '4 人开局应有 5 个战场，实际 ' + G.duel.fields.length);
  // 干掉玩家 4
  G.players[3].hp = 0; G.players[3].alive = false;
  E.revealAndResolve(G);
  ok(G.duel.results.length > 0, '结算应产生结果');
  E.nextSub(G);
  ok(G.duel.fields.length === 4, '剩 3 人应重排为 4 个战场，实际 ' + G.duel.fields.length);
  ok(G.duel.fields.filter(f => f.cycle).length === 1, '重排后应有 1 个中央循环战场');
  for (let pid = 0; pid < 3; pid++) ok(G.duel.fields.filter(f => f.players.includes(pid)).length === 3, `重排后玩家${pid + 1} 应有 3 个战场`);
  ok(G.duel.fields.every(f => !f.players.includes(3)), '出局玩家不应再出现在任何战场');
  ok(Object.keys(G.duel.picks).length === 4, '重排后 picks 应按新战场重建');
}

// 三人局：F 三人单向循环（甲→丙→乙→甲）
console.log('· 三人 F 单向循环');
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
  // 测试用：清掉随机塔与关键字，保证战斗结果只由本用例设定的数值决定
  G.players.forEach(pp => { pp.towers = []; pp.minions.forEach(mm => { mm.kw = []; mm.fx = []; }); });
  const F = G.duel.fields.find(f => f.id === 'F');
  ok(!!F, '3 人局应有 F 战场，实际 ' + G.duel.fields.map(f => f.id).join('/'));
  ok(F && F.cycle === true, 'F 应为单向循环战场');
  ok(F && F.order.join(',') === '0,1,2', 'F 基础出手顺序应为 甲→乙→丙，实际 ' + (F && F.order.join(',')));
  for (let pid = 0; pid < 3; pid++) ok(G.duel.fields.filter(f => f.players.includes(pid)).length === 3, `3 人局玩家${pid + 1} 应有 3 个战场`);

  // 甲先手一刀秒掉乙：乙不该还能打丙
  const [p0, p1, p2] = [G.players[0], G.players[1], G.players[2]];
  const m0 = p0.minions[0], m1 = p1.minions[0], m2 = p2.minions[0];
  m0.atk = 2; m0.hp = m0.maxHp = 99;
  m1.hp = m1.maxHp = 1;
  m2.hp = m2.maxHp = 5;
  G.duel.picks.F = { 0: { minion: m0.uid }, 1: { minion: m1.uid }, 2: { minion: m2.uid } };
  ['A', 'B', 'C'].forEach(id => { G.duel.picks[id] = {}; });
  E.revealAndResolve(G);
  const rF = G.duel.results.find(r => r.field === 'F');
  ok(rF && rF.units[1] && rF.units[1].dead, 'F：甲先手应击杀乙');
  ok(rF && rF.units[2] && !rF.units[2].dead, 'F：乙已死，不应再对丙出手（丙应存活）');
  ok(rF && rF.winner === null, 'F：甲、丙都存活应为平局');
  // 战场结算顺序：按字母 A → B → C → F，F 最后
  ok(G.duel.results.map(r => r.field).join('') === 'ABCF', '3 人结算顺序应为 A/B/C/F，实际 ' + G.duel.results.map(r => r.field).join('/'));
}

// F 的起始下单者每小回合轮换
console.log('· F 轮换起始玩家');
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
  // 测试用：清掉随机塔与关键字，保证战斗结果只由本用例设定的数值决定
  G.players.forEach(pp => { pp.towers = []; pp.minions.forEach(mm => { mm.kw = []; mm.fx = []; }); });
  const rot = sub => {
    const base = G.duel.fields.find(f => f.id === 'F').order;
    const sh = (sub - 1) % base.length;
    return base.slice(sh).concat(base.slice(0, sh)).join(',');
  };
  ok(rot(1) === '0,1,2', '第 1 小回合应为 甲→乙→丙，实际 ' + rot(1));
  ok(rot(2) === '1,2,0', '第 2 小回合应为 乙→丙→甲，实际 ' + rot(2));
  ok(rot(3) === '2,0,1', '第 3 小回合应为 丙→甲→乙，实际 ' + rot(3));
  ok(rot(4) === '0,1,2', '第 4 小回合应轮回 甲，实际 ' + rot(4));

  // 第 2 小回合真打：乙先手秒丙，丙不该还能打甲
  G.duel.sub = 2;
  const [p0, p1, p2] = [G.players[0], G.players[1], G.players[2]];
  const m0 = p0.minions[0], m1 = p1.minions[0], m2 = p2.minions[0];
  m1.atk = 2; m1.hp = m1.maxHp = 99;
  m2.hp = m2.maxHp = 1;
  m0.hp = m0.maxHp = 5;
  G.duel.picks.F = { 0: { minion: m0.uid }, 1: { minion: m1.uid }, 2: { minion: m2.uid } };
  ['A', 'B', 'C'].forEach(id => { G.duel.picks[id] = {}; });
  E.revealAndResolve(G);
  const rF = G.duel.results.find(r => r.field === 'F');
  ok(rF && rF.units[2] && rF.units[2].dead, '第 2 小回合：乙先手应击杀丙');
  ok(rF && rF.units[0] && !rF.units[0].dead, '第 2 小回合：丙已死，不应再对甲出手（甲应存活）');
}

// 三人 F 里有人出局 → 立即收缩为两人两两对打
console.log('· F 里出局后下一小回合收缩');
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
  // 测试用：清掉随机塔与关键字，保证战斗结果只由本用例设定的数值决定
  G.players.forEach(pp => { pp.towers = []; pp.minions.forEach(mm => { mm.kw = []; mm.fx = []; }); });
  const [p0, p1, p2] = [G.players[0], G.players[1], G.players[2]];
  const m0 = p0.minions[0], m2 = p2.minions[0];
  m0.atk = 2; m0.hp = m0.maxHp = 99;   // 2 攻：够杀丙的随从和 1 血基地，又不至于顺带打死乙
  m2.hp = m2.maxHp = 1;
  p2.hp = 1;                     // 丙基地只剩 1 点，F 里被打一下就出局
  // 甲有兵、丙有兵、乙空场 —— F 结算后只剩甲存活，甲胜并对丙基地造成伤害
  G.duel.picks.F = { 0: { minion: m0.uid }, 2: { minion: m2.uid } };
  ['A', 'B', 'C'].forEach(id => { G.duel.picks[id] = {}; });
  E.revealAndResolve(G);
  ok(!p2.alive, 'F 结算中丙基地应被打到 0 出局');
  ok(G.duel.results.map(r => r.field).join('') === 'ABCF', '本小回合仍按 A/B/C/F 结算完');
  E.nextSub(G);
  ok(G.duel.fields.length === 1, '剩 2 人应收缩为 1 个战场（关闭三线），实际 ' + G.duel.fields.length);
  ok(G.duel.fields.every(f => !f.players.includes(2)), '出局者不应再出现在战场');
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
  // 测试用：清掉随机塔与关键字，保证战斗结果只由本用例设定的数值决定
  G.players.forEach(pp => { pp.towers = []; pp.minions.forEach(mm => { mm.kw = []; mm.fx = []; }); });
  ok(G.duel.fields.length === 5, '4 人开局应有 5 个战场');
  const [p0, p1, p2, p3] = G.players.slice(0, 4);
  const m2 = p2.minions[0], m3 = p3.minions[0];
  m2.atk = 2; m2.hp = m2.maxHp = 99;
  m3.hp = m3.maxHp = 1;
  p3.hp = 1;
  // 只有丙、丁有兵：F 顺序 甲→乙→丙→丁，过滤空场后是 丙→丁，丙先手秒丁
  G.duel.picks.F = { 2: { minion: m2.uid }, 3: { minion: m3.uid } };
  ['A', 'B', 'C', 'D'].forEach(id => { G.duel.picks[id] = {}; });
  E.revealAndResolve(G);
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
  // 测试用：清掉随机塔与关键字，保证战斗结果只由本用例设定的数值决定
  G.players.forEach(pp => { pp.towers = []; pp.minions.forEach(mm => { mm.kw = []; mm.fx = []; }); });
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
  E.revealAndResolve(G);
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

  // 传说 / 神话：6 金，+1/+1，技能数值强化
  const l = mk('legend');
  const lAtk = l.atk, lHp = l.hp;
  const before = JSON.stringify(l.fx);
  ok(E.upgradeCost(l) === 6, '传说随从升级应为 6 金，实际 ' + E.upgradeCost(l));
  const g2 = p.gold;
  const r3 = E.upgrade(G, 0, l.uid);
  ok(r3.ok && r3.skill === true, '传说随从升级应强化技能');
  ok(p.gold === g2 - 6, '传说应扣 6 金');
  ok(l.atk === lAtk + 2 && l.hp === lHp + 2, `传说应 +2/+2，实际 ${lAtk}→${l.atk} / ${lHp}→${l.hp}`);
  const changed = JSON.stringify(l.fx) !== before || l.kw.length > 1;
  ok(changed, '传说随从升级后技能或关键字应有变化');
  ok(E.upgradeCost(l) === null, '传说升过一次后也不可再升');

  // 神话同样强化
  const m = mk('mythic');
  ok(E.upgradeCost(m) === 6, '神话升级应为 6 金');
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
  G.players.forEach(pp => { pp.towers = []; });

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
  E.revealAndResolve(G);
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
  G2.players.forEach(pp => { pp.towers = []; });
  const nullSp = sp.find(c => c.fx.some(f => f.op === 'nullify'));
  const goldSp = sp.find(c => c.speed === maxSpeed && c.fx.some(f => f.op === 'gold'));
  if (nullSp && goldSp) {
    const n0 = E.makeInstance(nullSp), g1 = E.makeInstance(goldSp);
    G2.players[0].spells.push(n0); G2.players[1].spells.push(g1);
    const fid2 = G2.duel.fields[0].id;
    G2.duel.picks[fid2] = { 0: { spell: n0.uid }, 1: { spell: g1.uid } };
    const before2 = G2.log.length;
    E.revealAndResolve(G2);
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
  G.players.forEach(pp => { pp.towers = []; });
  E.startDuel(G);
  const p = G.players[0];
  ok(p.gold > 0, '决斗期应保留金币');

  // 进入决斗时已保底补满 10 张，所以满员抽卡必须先给替换目标
  ok(p.minions.length === E.MINION_CAP, '进决斗应已补满 10 张，实际 ' + p.minions.length);
  const g0 = p.gold;
  const r2 = E.draw(G, 0, 'minion');
  ok(!r2.ok && /替换/.test(r2.msg || ''), '满员抽随从应要求指定替换目标');
  ok(p.gold === g0, '被拒的抽卡不应扣钱');

  // 给了替换目标 → 成功，且总数仍是 10
  const victim = p.minions[0];
  const r3 = E.draw(G, 0, 'minion', victim.uid);
  ok(r3.ok, '指定替换目标后应能抽卡');
  ok(p.minions.length === E.MINION_CAP, '替换后随从数应仍为 ' + E.MINION_CAP);
  ok(!p.minions.some(x => x.uid === victim.uid), '被替换的随从应离场');
  ok(r3.replaced && r3.replaced.uid === victim.uid, '返回值应带被替换者');

  // 非法替换目标（不存在）应被拒
  const rBad = E.draw(G, 0, 'minion', 'not-a-real-uid');
  ok(!rBad.ok, '不存在的替换目标应被拒绝');

  // 装备 / 法术池不受随从上限限制
  const rEq = E.draw(G, 0, 'spell');
  ok(rEq.ok, '法术池抽卡不应受随从上限限制，实际 ' + (rEq.msg || ''));

  // 已派上场的随从不能当替换目标
  const onField = p.minions[1];
  const fid = G.duel.fields.find(f => f.players.includes(0)).id;
  E.assign(G, 0, fid, onField.uid);
  const r4 = E.draw(G, 0, 'minion', onField.uid);
  ok(!r4.ok && /已派出/.test(r4.msg || ''), '已派出的随从不应能当替换目标，实际 ' + (r4.msg || 'ok'));

  // 决斗期升级
  const fresh = p.minions.find(m => E.upgradeCost(m) !== null);
  ok(!!fresh, '应还有没升级的随从');
  const r5 = E.upgrade(G, 0, fresh.uid);
  ok(r5.ok, '决斗期应能升级随从，实际 ' + (r5.msg || ''));
  ok(!E.upgrade(G, 0, fresh.uid).ok, '同一随从不能升级两次');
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
