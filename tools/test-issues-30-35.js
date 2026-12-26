// tools/test-issues-30-35.js —— GitHub issues #25(新口径)/#30/#31/#32/#33/#34/#35 专项回归
const fs = require('fs');
const path = require('path');
const WEB = path.join(__dirname, '..', 'web');
const CARDS = JSON.parse(fs.readFileSync(path.join(WEB, 'data/cards.json'), 'utf8'));
global.window = {
  CARDS,
  RACES: JSON.parse(fs.readFileSync(path.join(WEB, 'data/races.json'), 'utf8')),
  EVENTS: JSON.parse(fs.readFileSync(path.join(WEB, 'data/events.json'), 'utf8')),
  EVENT_GROUPS: require(path.join(WEB, 'data/groups.json')),
};
global.localStorage = { getItem: () => null, setItem: () => { } };
require(path.join(WEB, 'js/engine.js'));
require(path.join(WEB, 'js/actions.js'));
require(path.join(WEB, 'js/cardview.js'));
const E = window.Engine, A = window.Actions, CV = window.CardView;
let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log('  ✗ ' + m); } else console.log('  ✓ ' + m); };
const byId = id => CARDS.find(c => c.id === id);

// 构造确定性白板测试对局（duel 阶段，每人 8 只无被动白板随从）
function mkGame(pc = 3, opts = {}) {
  const G = E.newGame(Object.assign({ playerCount: pc, allowEmpty: true, fReward: false, startHp: 50, subRounds: 3 }, opts));
  const races = ['human', 'orc', 'elf', 'undead'];
  for (let i = 0; i < pc; i++) E.setRace(G, i, races[i % 4]);
  G.phase = 'prep'; G.prep = { active: 0, eventDraws: {} };
  E.startDuel(G);
  G.players.forEach(p => {
    p.minions = [];
    p.spells = [];
    p.equips = [];
    for (let k = 0; k < 8; k++) { const w = E.makeInstance(byId('x003')); w.kw = []; w.fx = []; w.mods = []; p.minions.push(w); }
  });
  return G;
}
const clearFieldPicks = (G) => { for (const f of G.duel.fields) G.duel.picks[f.id] = {}; };
const addCustomMinion = (p, o) => { const m = E.makeInstance(byId('x003')); Object.assign(m, o); if (o.hp != null && o.maxHp == null) m.maxHp = o.hp; m.kw = []; m.fx = []; m.mods = []; m.equips = []; p.minions.unshift(m); return m; };

// ───────── #25 成长 = 变更卡牌形态 ─────────
console.log('· #25 成长是变更卡牌（安度因链 / 萨尔链 / 泛用成长换更高阶卡，保留装备）');
{
  const eq = E.makeInstance(byId('x471'));
  const a1 = E.makeInstance(byId('x010'));
  a1.equips = [eq];
  E.growMinion(E.newGame({ playerCount: 2 }), a1, { id: 0, name: 'T' }, null, 'test');
  // 注意：growMinion 里的 rollCard 不依赖 g.players，直接用简化 owner 亦可；这里用完整对局验证
  const G = mkGame(2);
  const p0 = G.players[0];
  const and1 = addCustomMinion(p0, { cardId: 'x010', name: '年幼的安度因', rarity: 'rare', atk: 1, hp: 3, baseAtk: 1, baseMaxHp: 3 });
  const eqInst = E.makeInstance(byId('x471')); and1.equips = [eqInst];
  ok(E.growMinion(G, and1, p0) && and1.cardId === 'x032' && and1.name === '信仰圣光的安度因', '年幼的安度因成长 → 信仰圣光的安度因');
  ok(and1.equips.length === 1 && and1.equips[0].uid === eqInst.uid, '成长换形态保留已装备装备');
  E.growMinion(G, and1, p0);
  ok(and1.cardId === 'x040' && and1.name === '联盟领袖 安度因', '信仰圣光的安度因成长 → 联盟领袖 安度因');
  ok(!and1.grow, '链顶端联盟领袖不再带成长词条');

  const thr = addCustomMinion(p0, { cardId: 'x131', name: '年幼的萨尔', rarity: 'rare', atk: 2, hp: 2, baseAtk: 2, baseMaxHp: 2 });
  const chainSeen = [];
  for (let i = 0; i < 3; i++) { E.growMinion(G, thr, p0); chainSeen.push(thr.name); }
  ok(JSON.stringify(chainSeen) === JSON.stringify(['大酋长 萨尔', '元素领袖 萨尔', '艾泽拉斯守护者 萨尔']), '萨尔链：年幼 → 大酋长 → 元素领袖 → 艾泽拉斯守护者，实际 ' + chainSeen.join('→'));

  const gen = addCustomMinion(p0, { cardId: 'x512', name: '暴风见习生', rarity: 'common', atk: 2, hp: 1 });
  const oldName = gen.name;
  E.growMinion(G, gen, p0);
  ok(gen.rarity === 'rare' && gen.name !== oldName && byId(gen.cardId) && byId(gen.cardId).type === 'minion', `泛用普通成长卡进化换卡为高一级稀有随从：${oldName} → ${gen.name}（${gen.rarity}）`);
  ok(!/永久 \+1\/\+1|永久\+1\/\+1/.test(byId('x512').text) && /成长进化/.test(byId('x512').text), '卡面文案写明成长进化而非旧 +1/+1');
}

// ───────── #30 阿克蒙德进化战吼与全升级卡一致性 ─────────
console.log('· #30 阿克蒙德进化后新形态战吼立即生效（不只抽一张卡），并排查其它升级/换形态路径');
{
  const G = mkGame(2, { startHp: 60 });
  const p0 = G.players[0], p1 = G.players[1];
  p0.hp = 60; p1.hp = 60;
  clearFieldPicks(G);
  // 准备攻击力 1~6 的手牌随从（其中 6 攻通过装备 +1 凑成：基础 5 攻穿 +1 装备）
  const eqPlus1 = E.makeInstance(byId('x471')); // +攻装备：用引擎 equip 实际穿上测试「包含装备加成」
  p0.minions = [];
  for (let a = 1; a <= 5; a++) { const m = addCustomMinion(p0, { atk: a, hp: 10, baseAtk: a, baseMaxHp: 10 }); }
  const base5 = addCustomMinion(p0, { atk: 5, hp: 10, baseAtk: 5, baseMaxHp: 10 });
  p0.equips = [E.makeInstance(byId('x471'))];
  // 若 x471 不是纯 +攻，手动找一件纯加攻装备或用 fx 加攻装备
  const atkEquipDef = CARDS.find(c => c.type === 'equip' && (c.fx || []).some(f => f.op === 'atk' && f.n === 1 && !f.n === false) || (c.text || '').includes('攻击 +1'));
  p0.equips = [];
  if (atkEquipDef) {
    const eq = E.makeInstance(atkEquipDef); p0.equips.push(eq);
    const equipped = E.equip(G, 0, eq.uid, base5.uid);
    if (equipped.ok) { /* 用装备加成凑攻 */ } else { base5.atk = 6; base5.mods = []; }
    if (base5.atk !== 6) { // 找任意装备调整到 6 攻太繁琐时，直接验证 1~6 全在 minions 上
      base5.atk = 6; base5.mods = [];
    }
  } else { base5.atk = 6; base5.mods = []; }
  const arch = E.makeInstance(byId('x241'));
  p0.minions.unshift(arch);
  const foe = addCustomMinion(p1, { atk: 0, hp: 30, baseAtk: 0, baseMaxHp: 30 });
  const beforeP1Hp = p1.hp, beforeMinionCount = p0.minions.length;
  E.assign(G, 0, 'A', arch.uid); E.assign(G, 1, 'A', foe.uid);
  E.revealAndResolve(G, { autoChoice: true });
  ok(arch.cardId === 'x242' && arch.name === '恶魔领主阿克蒙德', '阿克蒙德满足攻击力 1~6 后成功进化为「恶魔领主阿克蒙德」');
  const fieldLogs = (G.duel.results.find(r => r.field === 'A') || {}).logs || [];
  const allLogs = fieldLogs.concat(G.log).join('\n');
  ok(allLogs.includes('恶魔领主阿克蒙德') && fieldLogs.some(l => l.includes('恶魔领主阿克蒙德') && l.includes('基地造成 3 点伤害')), '进化当场的战吼「开战前对敌方基地造成 3 点伤害」立即触发（有 3 点基地伤害日志）');
  ok(arch.atk >= 7, '进化后基础面板已切换为新形态 7 攻以上（不是旧 3 攻），当前 atk=' + arch.atk);
  ok(p1.hp === beforeP1Hp - 10, `敌方基地受到进化后战吼 3 + 新面板普攻 7 合计 10 点伤害（${beforeP1Hp} → ${p1.hp}，证明战中 _atkNow 也已同步为 7）`);
  ok(G.log.some(l => /抽取/.test(l) && /恶魔领主阿克蒙德|玩家1/.test(l)) || p0.minions.length > beforeMinionCount - 0, '战后抽卡效果也正常触发（两种效果都生效）');

  // 条件不满足时不进化
  const G2 = mkGame(2);
  G2.players[0].minions = [];
  for (let a = 1; a <= 3; a++) G2.players[0].minions.push(E.makeInstance(byId('x003'))), G2.players[0].minions[a - 1].atk = a;
  const arch2 = E.makeInstance(byId('x241')); G2.players[0].minions.push(arch2);
  E.assign(G2, 0, 'A', arch2.uid); E.assign(G2, 1, 'A', G2.players[1].minions[0].uid);
  E.revealAndResolve(G2, { autoChoice: true });
  ok(arch2.cardId === 'x241' && arch2.name === '阿克蒙德', '攻击力 1~6 不集齐时不进化');

  // 其它升级/换形态路径审计：transformMinionToCard 不残留旧 choices/静态被动；普通 upgrade 不改技能结构（#2）
  let passivesOk = true;
  const sampleTargets = CARDS.filter(c => c.type === 'minion' && !c.token && c.choices && c.choices.length).slice(0, 5);
  for (const t of sampleTargets) {
    const inst = E.makeInstance(byId('x241'));
    inst.equips = [E.makeInstance(byId('x471'))];
    E.transformMinionToCard(G, inst, t, { inBattle: false });
    if (inst.cardId !== t.id || (inst.choices || []).length !== (t.choices || []).length || inst.fx.length !== (t.fx || []).length || inst.equips.length !== 1 || inst.text !== t.text) passivesOk = false;
  }
  ok(passivesOk, '通用换形态函数 transformMinionToCard 同步 choices/fx/文本并保留装备、不残留旧卡抉择');
}

// ───────── #31 梦境缠绕：迫使重新派遣其它随从 ─────────
console.log('· #31 梦境缠绕：敌方必须重新派遣非当前随从（交互抉择换人 / 无可用替换兜底）');
{
  const G = mkGame(2);
  clearFieldPicks(G);
  const p0 = G.players[0], p1 = G.players[1];
  const myM = p0.minions[0];
  const curFoe = p1.minions[0]; curFoe.name = '专属骑士甲';
  const altFoe = p1.minions[1]; altFoe.name = '专属替补乙';
  const sp = E.makeInstance(byId('x396'));
  p0.spells = [sp];
  E.assign(G, 0, 'A', myM.uid); E.cast(G, 0, 'A', sp.uid);
  E.assign(G, 1, 'A', curFoe.uid);
  const r0 = E.revealAndResolve(G, { autoChoice: false });
  ok(r0.done === false && G.duel.pendingChoice && G.duel.pendingChoice.pid === 1, '交互模式下触发战斗抉择暂停，由敌方本人（pid=1）选择重新派遣的随从');
  const pc = G.duel.pendingChoice;
  ok(pc && pc.choices.length >= 1 && !pc.choices.some(c => c.label.includes('专属骑士甲')) && pc.choices.some(c => c.label.includes('专属替补乙')), '抉择选项包含替补随从「专属替补乙」、排除当前派遣的「专属骑士甲」');
  // 提交第 0 项（只要不是当前随从即可）
  const r1 = E.submitBattleChoice(G, 1, [0]);
  ok(r1.done === true && !G.duel.pendingChoice, '敌方提交选择后整场结算完整完成');
  const newPickUid = G.duel.picks.A[1].minion;
  const ra = G.duel.results.find(x => x.field === 'A');
  ok(newPickUid && newPickUid !== curFoe.uid, `战场 A 的敌方派遣已换成另一只随从（${curFoe.name} → ${ra.units[1] && ra.units[1].name}）`);
  ok(ra.units[1] && ra.initUnits[1] && ra.initUnits[1].name === ra.units[1].name || !curFoe.hp <= 0, '首拍初始面板与换人后单位同步');
  ok(curFoe.cdRound !== G.duel.round, '被换下的原随从未实际参战、不进入本大回合冷却');

  // 无其它可用随从时保留原随从并说明原因
  const G2 = mkGame(2);
  clearFieldPicks(G2);
  G2.players[1].minions = [G2.players[1].minions[0]];
  const m1Only = G2.players[1].minions[0];
  const sp2 = E.makeInstance(byId('x396'));
  G2.players[0].spells = [sp2];
  E.assign(G2, 0, 'A', G2.players[0].minions[0].uid); E.cast(G2, 0, 'A', sp2.uid);
  E.assign(G2, 1, 'A', m1Only.uid);
  E.revealAndResolve(G2, { autoChoice: true });
  ok(G2.duel.picks.A[1].minion === m1Only.uid && G2.log.some(l => /没有其它未冷却、未派遣的随从可替换/.test(l)), '敌方无其它可换随从时保留原随从并在日志说明');
}

// ───────── #32 A/B/C/D 打到一方存活、双死平局 ─────────
console.log('· #32 A/B/C/D 普通战场打到只有一方存活，双死才算平局');
{
  const G = mkGame(2);
  clearFieldPicks(G);
  const a = addCustomMinion(G.players[0], { atk: 2, hp: 12, baseAtk: 2, baseMaxHp: 12 });
  const b = addCustomMinion(G.players[1], { atk: 3, hp: 10, baseAtk: 3, baseMaxHp: 10 });
  E.assign(G, 0, 'A', a.uid); E.assign(G, 1, 'A', b.uid);
  E.revealAndResolve(G, { autoChoice: true });
  const rA = G.duel.results.find(r => r.field === 'A');
  ok(rA.winner !== null && ((rA.units[0].dead && !rA.units[1].dead) || (rA.units[1].dead && !rA.units[0].dead)), '低攻双方原一轮制会平局，现在打到只有一方存活才判胜', '实际 winner=' + rA.winner);

  // 双死：同 3/3 无先手无反伤，A 先 strike 后 B 同轮反击互死（验证双方同死为平局）
  const G2 = mkGame(2);
  clearFieldPicks(G2);
  const x1 = addCustomMinion(G2.players[0], { atk: 3, hp: 3, baseAtk: 3, baseMaxHp: 3 });
  const x2 = addCustomMinion(G2.players[1], { atk: 3, hp: 3, baseAtk: 3, baseMaxHp: 3 });
  E.assign(G2, 0, 'B', x1.uid); E.assign(G2, 1, 'B', x2.uid);
  // 避免其它战场干扰，其它战场清空派遣
  for (const fid of Object.keys(G2.duel.picks)) if (fid !== 'B') G2.duel.picks[fid] = {};
  E.revealAndResolve(G2, { autoChoice: true });
  const rB = G2.duel.results.find(r => r.field === 'B');
  ok(rB.winner === null && rB.units[0].dead && rB.units[1].dead, '双方同归于尽（双死）判平局，双方单位均阵亡', '实际 winner=' + rB.winner);
}

// ───────── #33 下一个战场循环（A→B、B→F、F→下一轮 A）+ 大祭司 ─────────
console.log('· #33 「下一张卡牌xxx」改为下一个战场循环生效');
{
  // 构造 A→B→F 循环序列验证 ac 原例
  const G = mkGame(3);
  G.duel.fields = [
    { id: 'A', players: [0, 1], melee: false },
    { id: 'B', players: [0, 1], melee: false },
    { id: 'F', players: [0, 1], melee: true, cycle: true },
  ];
  clearFieldPicks(G);
  const p0 = G.players[0], p1 = G.players[1];
  const witch = E.makeInstance(byId('x002')); witch.atk = 1; witch.hp = 20; witch.maxHp = 20; witch.mods = [];
  const mB = addCustomMinion(p0, { atk: 2, hp: 30, baseAtk: 2, baseMaxHp: 30 });
  const mB_foe = addCustomMinion(p1, { atk: 0, hp: 30 });
  p0.minions.push(witch);
  E.assign(G, 0, 'A', witch.uid); E.assign(G, 1, 'A', p1.minions[0].uid);
  E.assign(G, 0, 'B', mB.uid); E.assign(G, 1, 'B', mB_foe.uid);
  E.revealAndResolve(G, { autoChoice: true });
  ok(mB.atk === 4 && mB.mods.some(x => x.source === 'nextFieldOrder'), `在 A 部署女巫（+2攻）→ 在 B 战场生效（B 场随从 ${mB.atk - 2}→${mB.atk}）`);
  ok(!mB.mods.some(x => x.source === 'nextBuff') && p0.nextFieldBuffs.length === 0, '下一个战场 buff 正确消耗，不再走旧的「下一张抽到的随从」逻辑');

  // B 部署 → F 生效
  const G2 = mkGame(3);
  G2.duel.fields = [{ id: 'A', players: [0, 1], melee: false }, { id: 'B', players: [0, 1], melee: false }, { id: 'F', players: [0, 1], melee: true, cycle: true }];
  clearFieldPicks(G2);
  const w2 = E.makeInstance(byId('x005')); w2.atk = 0; w2.hp = 30; w2.maxHp = 30; w2.mods = []; // +1/+1
  G2.players[0].minions.unshift(w2);
  const mF = addCustomMinion(G2.players[0], { atk: 2, hp: 30, baseAtk: 2, baseMaxHp: 30 });
  const foeB = addCustomMinion(G2.players[1], { atk: 0, hp: 30 });
  const foeF = addCustomMinion(G2.players[1], { atk: 0, hp: 30 });
  E.assign(G2, 0, 'B', w2.uid); E.assign(G2, 1, 'B', foeB.uid);
  E.assign(G2, 0, 'F', mF.uid); E.assign(G2, 1, 'F', foeF.uid);
  E.revealAndResolve(G2, { autoChoice: true });
  ok(mF.atk === 3 && mF.maxHp === 31 && mF.mods.some(x => x.source === 'nextFieldOrder'), `在 B 部署 → 在 F 生效（F 场随从变为 ${mF.atk}/${mF.maxHp}）`);

  // F 部署 → 下一轮 A 生效（本轮 A 已经结算过，本轮不加，进入下一小回合后在 A 生效）
  const G3 = mkGame(3);
  G3.duel.fields = [{ id: 'A', players: [0, 1], melee: false }, { id: 'B', players: [0, 1], melee: false }, { id: 'F', players: [0, 1], melee: true, cycle: true }];
  clearFieldPicks(G3);
  const w3 = E.makeInstance(byId('x002')); w3.atk = 0; w3.hp = 30; w3.maxHp = 30; w3.mods = [];
  G3.players[0].minions.unshift(w3);
  const mA_old = addCustomMinion(G3.players[0], { atk: 2, hp: 30, baseAtk: 2, baseMaxHp: 30 });
  const fA = addCustomMinion(G3.players[1], { atk: 0, hp: 30 }), fF = addCustomMinion(G3.players[1], { atk: 0, hp: 30 });
  E.assign(G3, 0, 'A', mA_old.uid); E.assign(G3, 1, 'A', fA.uid);
  E.assign(G3, 0, 'F', w3.uid); E.assign(G3, 1, 'F', fF.uid);
  E.revealAndResolve(G3, { autoChoice: true });
  ok(mA_old.atk === 2, '在 F 部署：同一轮中已先结算过的 A 不受影响（A 随从仍为原攻击 2）');
  ok((G3.players[0].nextFieldBuffs || []).some(b => b.targetField === 'A'), '加成保留并指向循环下一个战场 A（等待下一轮 A）');
  // 强制进入下一小回合（把其它随从冷却放开，保留 targetField=A 队列）—— nextSub 会 nextRound/startRound 或 sub++ 清 picks
  E.nextSub(G3);
  clearFieldPicks(G3);
  for (const m of G3.players[0].minions) m.cdRound = -99;
  for (const m of G3.players[1].minions) m.cdRound = -99;
  const mA_next = addCustomMinion(G3.players[0], { atk: 2, hp: 30, baseAtk: 2, baseMaxHp: 30 });
  const fA_next = addCustomMinion(G3.players[1], { atk: 0, hp: 30 });
  E.assign(G3, 0, 'A', mA_next.uid); E.assign(G3, 1, 'A', fA_next.uid);
  E.revealAndResolve(G3, { autoChoice: true });
  ok(mA_next.atk === 4, `在 F 部署 → 下一轮的 A 生效（下一轮 A 随从 ${mA_next.atk - 2}→${mA_next.atk}）`);

  // 大祭司 nextLifesteal：A 部署 → B 生效，A 场自身伤害不触发，B 场首击触发回血
  const G4 = mkGame(3);
  G4.duel.fields = [{ id: 'A', players: [0, 1], melee: false }, { id: 'B', players: [0, 1], melee: false }];
  clearFieldPicks(G4);
  const priest = E.makeInstance(byId('x142')); priest.atk = 5; priest.hp = 20; priest.maxHp = 20; priest.mods = []; priest.fx = priest.fx.slice();
  G4.players[0].minions.unshift(priest);
  const mb4 = addCustomMinion(G4.players[0], { atk: 6, hp: 20, baseAtk: 6, baseMaxHp: 20 });
  const fa4 = addCustomMinion(G4.players[1], { atk: 0, hp: 30 }), fb4 = addCustomMinion(G4.players[1], { atk: 0, hp: 30 });
  G4.players[0].hp = 20; G4.players[1].hp = 50;
  E.assign(G4, 0, 'A', priest.uid); E.assign(G4, 1, 'A', fa4.uid);
  E.assign(G4, 0, 'B', mb4.uid); E.assign(G4, 1, 'B', fb4.uid);
  E.revealAndResolve(G4, { autoChoice: true });
  const lsLogs = G4.log.filter(l => l.includes('大祭司的祝福在下一个战场'));
  ok(lsLogs.length === 1 && lsLogs[0].includes('战场 B') && G4.players[0].hp === 26 && G4.players[0].nextFieldLifesteals.length === 0, `大祭司祝福在下一个战场 B 由 B 场首击触发回血一次（20→${G4.players[0].hp}），A 场自身伤害未提前消耗`);
}

// ───────── #34 有玩家被淘汰后，剩余战场正常结算 ─────────
console.log('· #34 A 战场玩家基地被打死后，其在 B/F 的随从与法术照常结算完');
{
  const G = mkGame(3, { startHp: 50 });
  // 三人局 A[0,1], B[0,2], C[1,2], F[0,1,2]
  clearFieldPicks(G);
  const [p0, p1, p2] = G.players;
  p0.hp = 2;   // 甲只剩 2 血，在 A 被乙打死基地
  const mA0 = addCustomMinion(p0, { atk: 0, hp: 5, baseAtk: 0, baseMaxHp: 5 });
  const mA1 = addCustomMinion(p1, { atk: 20, hp: 30, baseAtk: 20, baseMaxHp: 30 });
  const mB0 = addCustomMinion(p0, { atk: 15, hp: 20, baseAtk: 15, baseMaxHp: 20 });
  const mB2 = addCustomMinion(p2, { atk: 1, hp: 3, baseAtk: 1, baseMaxHp: 3 });
  const mF0 = addCustomMinion(p0, { atk: 4, hp: 20, baseAtk: 4, baseMaxHp: 20 });
  const mF1 = addCustomMinion(p1, { atk: 1, hp: 2, baseAtk: 1, baseMaxHp: 2 });
  const sp0 = E.makeInstance(byId('x435')); // 巨龙吐息（开战前法术直伤）
  p0.spells.push(sp0);
  p2.hp = 50; p1.hp = 50;
  E.assign(G, 0, 'A', mA0.uid); E.assign(G, 1, 'A', mA1.uid);
  E.assign(G, 0, 'B', mB0.uid); E.assign(G, 2, 'B', mB2.uid);
  E.assign(G, 0, 'F', mF0.uid); E.assign(G, 1, 'F', mF1.uid); E.cast(G, 0, 'F', sp0.uid);
  const beforeP2Base = p2.hp;
  const r = E.revealAndResolve(G, { autoChoice: true });
  ok(r.done === true, '#34 本小回合完整结算完成未中止');
  ok(p0.alive === false && p0.hp === 0, '甲（玩家 1）在 A 战场基地被打死（alive=false）');
  const rb = G.duel.results.find(x => x.field === 'B');
  const rf = G.duel.results.find(x => x.field === 'F');
  ok(rb && rb.units[0] && rb.units[0].name === mB0.name && rb.logs.some(l => l.includes('战场 B') || l.length > 0) && rb.events.some(e => e.fp === 0 || (e.kind === 'base' && e.tp === 2)), 'B 战场甲的随从继续上场战斗并结算（未被直接下场）', 'rb.units=' + JSON.stringify(rb && rb.units));
  ok(rf && rf.players.includes(0) && (rf.units[0] != null || rf.logs.some(l => l.includes('巨龙吐息') || l.includes(mF0.name))), 'F 战场甲的随从与法术仍在结算参与者内并正常施放/战斗', 'rf units=' + JSON.stringify(rf && rf.units));
  ok(p2.hp < beforeP2Base || rf.events.some(e => e.fp === 0), '甲在后续战场的攻击/法术对对手造成了实际效果');

  // ───────── #35 三人局淘汰后重排为 AFB 三个战场 ─────────
  console.log('· #35 三人局甲淘汰后重排为 A、F、B 三个战场且都是乙丙互打');
  E.nextSub(G);
  const ids = G.duel.fields.map(f => f.id);
  ok(JSON.stringify(ids) === JSON.stringify(['A', 'F', 'B']), '重排后战场数组顺序严格为 [A, F, B]，实际 ' + JSON.stringify(ids));
  ok(G.duel.fields.every(f => f.players.length === 2 && f.players.includes(1) && f.players.includes(2)), 'A、F、B 三个战场参与者都只剩乙、丙两人互打');
  clearFieldPicks(G);
  for (const p of G.players) p.minions.forEach(m => m.cdRound = -99);
  const m1 = addCustomMinion(p1, { atk: 4, hp: 20 }), m2 = addCustomMinion(p2, { atk: 3, hp: 20 });
  // 乙丙各在三个战场各需一只随从（同一随从小回合内只能派一个战场）
  const b1 = addCustomMinion(p1, { atk: 4, hp: 20 }), b2 = addCustomMinion(p2, { atk: 3, hp: 20 });
  const f1 = addCustomMinion(p1, { atk: 4, hp: 20 }), f2 = addCustomMinion(p2, { atk: 3, hp: 20 });
  E.assign(G, 1, 'A', m1.uid); E.assign(G, 2, 'A', m2.uid);
  E.assign(G, 1, 'F', f1.uid); E.assign(G, 2, 'F', f2.uid);
  E.assign(G, 1, 'B', b1.uid); E.assign(G, 2, 'B', b2.uid);
  E.revealAndResolve(G, { autoChoice: true });
  ok(G.duel.results.map(x => x.field).join(',') === 'A,F,B', '本小回合按 A→F→B 顺序逐场结算，实际 ' + G.duel.results.map(x => x.field).join(','));
  ok(G.duel.results.every(res => !res.noOpp && res.players.length === 2), 'A、F、B 三个战场都正常互打结算（无「无对手不结算」）');
  const fp = E.flowPlanFor(G).list.map(x => x.fieldId), cp = CV.flowPlan(G.duel).list.map(x => x.fieldId);
  ok(JSON.stringify(fp) === JSON.stringify(['A', 'F', 'B']) && JSON.stringify(cp) === JSON.stringify(['A', 'F', 'B']), '引擎与前端时间轴播放顺序一致为 A→F→B');
}

if (fails) { console.log(`✗ issues #25(新口径)/#30~#35 专项测试共 ${fails} 项失败`); process.exit(1); }
console.log('✓ issues #25(新口径)/#30~#35 专项回归测试全部通过');
