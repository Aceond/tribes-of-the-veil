// tools/test-effects.js —— 随从 / 装备词条与全部效果 op 的可用性回归（2026-12-25）
// 1) 静态：卡池里出现的所有关键词、fx op、trigger、cond 都能在引擎里找到对应实现；
// 2) 动态：逐项构造对局，验证每个关键词与装备/随从特殊效果真的产生效果（含本次修复的
//    恶魔猎手胜后回血、大祭司吸血祝福、禁魔权杖封锁法术、护腕开战前召唤、护臂耐久、预言神杖情报等）。
const fs = require('fs');
const path = require('path');
const WEB = path.join(__dirname, '..', 'web');
const CARDS = JSON.parse(fs.readFileSync(path.join(WEB, 'data/cards.json'), 'utf8'));
const SRC = fs.readFileSync(path.join(WEB, 'js', 'engine.js'), 'utf8');
global.window = {
  CARDS,
  RACES: JSON.parse(fs.readFileSync(path.join(WEB, 'data/races.json'), 'utf8')),
  EVENTS: JSON.parse(fs.readFileSync(path.join(WEB, 'data/events.json'), 'utf8')),
  EVENT_GROUPS: require(path.join(WEB, 'data/groups.json')),
};
global.localStorage = { getItem: () => null, setItem: () => { } };
require(path.join(WEB, 'js', 'engine.js'));
require(path.join(WEB, 'js', 'actions.js'));
const E = window.Engine;
const A_run = (G, name, args) => window.Actions.run(E, G, name, null, args || {}, { host: true });
const byId = id => CARDS.find(c => c.id === id);
let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log('  ✗ ' + m); } };

// ── 通用对局脚手架 ──
function duel(opt) {
  Math.random = () => (opt && opt.seed != null ? opt.seed : 0.05);
  const G = E.newGame({ playerCount: 2, allowEmpty: true, fReward: false, startHp: 40 });
  E.setRace(G, 0, opt.race0 || 'elf'); E.setRace(G, 1, 'human');
  G.phase = 'prep'; G.prep = { active: 0, eventDraws: {} };
  E.startDuel(G); G.duel.round = 1; G.duel.sub = 1;
  const p0 = G.players[0], p1 = G.players[1];
  p0.hp = opt.p0hp != null ? opt.p0hp : 30; p1.hp = 30; p0.gold = 10; p1.gold = 10;
  const a = opt.a, b = opt.b;
  p0.minions = [a].concat(opt.extra || []);
  p1.minions = [b]; p0.spells = opt.spells || []; p1.spells = opt.p1spells || []; p0.equips = []; p1.equips = [];
  if (opt.equipA) for (const eid of opt.equipA) { const eq = E.makeInstance(byId(eid)); p0.equips.push(eq); E.equip(G, 0, eq.uid, a.uid); }
  if (opt.equipB) for (const eid of opt.equipB) { const eq = E.makeInstance(byId(eid)); p1.equips.push(eq); E.equip(G, 1, eq.uid, b.uid); }
  E.assign(G, 0, 'A', a.uid); E.assign(G, 1, 'A', b.uid);
  if (opt.before) opt.before(G, p0, p1, a, b);
  const L = G.log.length;
  E.revealAndResolve(G, { autoChoice: true });
  const res = G.duel.results ? G.duel.results.find(r => r.field === 'A') : null;
  return { G, p0, p1, a, b, res, u0: res && res.units[0], u1: res && res.units[1], logs: G.log.slice(L), text: G.log.slice(L).join('\n') };
}
const mk = (id, o) => { const m = E.makeInstance(byId(id)); if (o) { Object.assign(m, o); if (o.hp != null && o.maxHp == null) m.maxHp = o.hp; } return m; };
const plain = o => Object.assign({ id: 't', name: '测试兵', race: 'human', type: 'minion', rarity: 'common', atk: 3, hp: 6, kw: [], fx: [], text: '' }, o);

// ───────── 1. 静态覆盖审计 ─────────
console.log('· 关键词 / op / 触发器 / 条件 静态覆盖');
{
  // 引擎里没有 `case 'kw'` 但由 armUnit / 源码直接处理的关键词白名单
  const KW_ENGINE = ['defense', 'firstStrike', 'doubleAttack', 'dodge', 'pierce', 'immune', 'reflect', 'revive', 'grow', 'extraEquip', 'silence', 'disarm', 'nullify', 'choice', 'elemMat', '禁疗'];
  const kwUsed = new Set();
  for (const c of CARDS) for (const k of (c.kw || [])) kwUsed.add(k);
  const kwMissing = [...kwUsed].filter(k => !KW_ENGINE.includes(k));
  ok(kwMissing.length === 0, '存在未登记实现的关键词：' + kwMissing.join('、'));

  const cases = new Set([...SRC.matchAll(/case '([^']+)'/g)].map(m => m[1]));
  // 装备/随从里不走 applyUnitFx case、而由专门逻辑处理的 op
  const SPECIAL_OPS = ['defense', 'breakEquip', 'anySpellDmgMark', 'decay'];
  const allOps = new Set(); const allTrigs = new Set(); const allConds = new Set(); const allWhens = new Set();
  const walk = (arr) => {
    for (const f of arr || []) {
      if (f.op) allOps.add(f.op);
      if (f.trigger) allTrigs.add(f.trigger);
      if (f.cond) allConds.add(f.cond);
      if (f.when) allWhens.add(f.when);
    }
  };
  for (const c of CARDS) {
    if (c.token) continue;
    walk(c.fx);
    for (const ch of c.choices || []) { if (ch.when) allWhens.add(ch.when); walk(ch.fx); }
    for (const m of c.modes || []) walk(m.fx);
  }
  const opMissing = [...allOps].filter(o => !cases.has(o) && !SPECIAL_OPS.includes(o));
  ok(opMissing.length === 0, '存在引擎未实现的 fx op：' + opMissing.join('、'));
  const TRIGS = ['battlecry', 'deathrattle', 'onWin', 'onLose', 'onEnd', 'aura', 'cast'];
  const trigMissing = [...allTrigs].filter(t => !TRIGS.includes(t));
  ok(trigMissing.length === 0, '存在引擎未处理的触发器：' + trigMissing.join('、'));
  const COND_OK = ['lastLose', 'lastWin', 'enemyRarity:epic', 'enemyGold>', 'ownHp>=', 'ownHp<=', 'enemyRace:', 'lastCardNotRace:', 'enemyAtkNow<=', 'elemMatCount>='];
  const condMissing = [...allConds].filter(c => !COND_OK.some(p => c === p || c.startsWith(p)));
  ok(condMissing.length === 0, '存在引擎未处理的条件 cond：' + condMissing.join('、'));
  const whenOk = ['enemyUnit', 'noEnemyUnit', 'selfBaseLt15', 'enemyBaseGt15', 'hasCooldown'];
  const whenMissing = [...allWhens].filter(w => !whenOk.includes(w));
  ok(whenMissing.length === 0, '存在引擎未处理的抉择条件 when：' + whenMissing.join('、'));
}

// ───────── 2. 核心关键词逐个生效 ─────────
console.log('· 关键词逐项实测');
{
  // 先手攻击：8/8 对 8/8，先手直接击杀且不受反击
  let r = duel({ a: mk('x003', { atk: 8, hp: 8, firstStrike: true, kw: [] }), b: mk('x003', { atk: 8, hp: 8, kw: [] }) });
  ok(r.u0 && !r.u0.dead && r.u1 && r.u1.dead, '先手攻击：8/8 先手应直接击杀 8/8 并存活');
  // 双重攻击：5/8 双击 8/6 → 两下击杀
  r = duel({ a: mk('x003', { atk: 5, hp: 8, doubleAttack: true }), b: mk('x003', { atk: 8, hp: 6 }) });
  ok(r.u1 && r.u1.dead, '双重攻击：5 攻双击应击杀 6 血目标');
  // #32 后普通战场打到一方存活：单次防御/闪避/免疫/反震数值直接用单次 strike 精确验证（不掺入后续轮次补刀）
  const strikeOnce = (aOpt, bOpt) => {
    const G = E.newGame({ playerCount: 2, allowEmpty: true });
    E.setRace(G, 0, 'human'); E.setRace(G, 1, 'human');
    const a = E.makeInstance(byId('x003')), b = E.makeInstance(byId('x003'));
    Object.assign(a, aOpt); Object.assign(b, bOpt);
    if (aOpt.hp != null && aOpt.maxHp == null) a.maxHp = aOpt.hp;
    if (bOpt.hp != null && bOpt.maxHp == null) b.maxHp = bOpt.hp;
    a._owner = 0; b._owner = 1; a._atkNow = a.atk; b._atkNow = b.atk;
    a._pierce = !!a.pierce; a._double = !!a.doubleAttack;
    b._defense = b.defense || 0; b._dodgeLeft = b.dodge || 0; b._dodgeP = b.dodgeP || 0;
    b._immuneHits = b.immuneHits || 0; b._immuneLethal = !!b.immuneLethal; b._immuneLethalP = 0;
    b._reflectN = b.reflectN || 0; b._reflect = b.reflect || 0; b._critP = 0; a._critP = 0;
    const L = G.log.length;
    E.strike(G, a, b);
    if (b._atkNow > 0) E.strike(G, b, a);
    return { a, b, text: G.log.slice(L).join('\n') };
  };
  let so = strikeOnce({ atk: 5, hp: 10 }, { atk: 5, hp: 10, defense: 3 });
  ok(so.b.hp === 8, '防御 3：单次受到 5 点攻击应只掉 2 血，实际 ' + so.b.hp);
  so = strikeOnce({ atk: 5, hp: 8, pierce: true }, { atk: 2, hp: 10, defense: 5 });
  ok(so.b.hp === 5, '无视防御：单次 5 攻应打满 5 点，实际剩 ' + so.b.hp);
  so = strikeOnce({ atk: 5, hp: 10 }, { atk: 3, hp: 5, dodge: 1 });
  ok(/闪避/.test(so.text) && so.b.hp === 5, '闪避：单次攻击应被闪掉并保持 5 血');
  so = strikeOnce({ atk: 5, hp: 10 }, { atk: 3, hp: 5, immuneHits: 1 });
  ok(/免疫/.test(so.text) && so.b.hp === 5, '免疫：单次攻击应免疫并保持 5 血');
  so = strikeOnce({ atk: 3, hp: 10 }, { atk: 0, hp: 10, reflectN: 2 });
  ok(so.a.hp === 8 && /反弹/.test(so.text), '反弹 2：攻击方受击反弹 2 点（10→8），实际 ' + so.a.hp);
  // 复活：首次阵亡 1 血站起
  r = duel({ a: mk('x003', { atk: 1, hp: 1, revive: true }), b: mk('x003', { atk: 5, hp: 10 }) });
  ok(r.a.revived === true && /复活/.test(r.text), '复活：首次阵亡应以 1 血站起');
  // 沉默：敌方战吼失效（萨特 3/2 vs 山岭巨人 2/9）
  r = duel({ a: mk('x061'), b: mk('x078') });
  ok(r.u1 && r.u1.atk === 2, '沉默：山岭巨人战吼 +3 攻应被无效（保持 2 攻），实际 ' + (r.u1 && r.u1.atk));
  // 缴械：敌方装备失效（鲜血小鬼 4/1 vs 步兵 + 夜歌德鲁伊）
  r = duel({ a: mk('x216'), b: mk('x003'), equipB: ['x716'] });
  ok(r.u1 && r.u1.atk === 2, '缴械：敌方装备加成应失效（步兵保持 2 攻），实际 ' + (r.u1 && r.u1.atk));
  // 否决法术：沉默术士 vs 步兵，敌方施放巨龙吐息（2 伤应被无效，只吃步兵的 2 点普攻）
  {
    const sp = E.makeInstance(byId('x435'));
    r = duel({ a: mk('x012', { hp: 8 }), b: mk('x003'), p1spells: [sp], before: (G, p0, p1) => { E.cast(G, 1, 'A', sp.uid); } });
    ok(/被敌方效果无效/.test(r.text) && r.u0 && r.u0.hp === 6, '否决法术：敌方巨龙吐息应被无效，沉默术士只吃普攻 2 点（8→6），实际 ' + (r.u0 && r.u0.hp));
  }
  // 禁疗：寒冰守卫 2/1 使敌方回复无效（泥沼元素战吼为敌方基地回复 2 点）
  {
    r = duel({ a: mk('x158', { atk: 0, hp: 10 }), b: mk('x301'), p0hp: 30, before: (G, p0, p1) => { p1.hp = 20; } });
    ok(r.p1.hp === 20 && /禁疗|回复无效/.test(r.text), '禁疗：敌方基地回复应被阻止，实际 ' + r.p1.hp + ' / ' + (r.logs.find(l => /回复|禁疗/.test(l)) || ''));
  }
  // 成长：萨尔卡面为「战斗结束后成长」（无论胜负永久 +1/+1，6 血 → 7 血，战报出现成长记录）
  r = duel({ a: mk('x148', { atk: 8, hp: 6 }), b: mk('x003', { atk: 0, hp: 1 }) });
  ok(/成长/.test(r.text) && r.a.name === '艾泽拉斯守护者 萨尔' && r.a.cardId === 'x155', '#25 萨尔战后成长应变更卡牌为下一形态「艾泽拉斯守护者 萨尔」，实际 ' + r.a.name);
}

// ───────── 3. 装备词条与特殊效果 ─────────
console.log('· 装备效果实测');
{
  // 额外装备：重甲矮人可装多件；元素主宰可装 3 件
  const G = E.newGame({ playerCount: 2, allowEmpty: true, fReward: false, startHp: 40 });
  E.setRace(G, 0, 'dwarf'); E.setRace(G, 1, 'elf'); G.phase = 'prep'; G.prep = { active: 0, eventDraws: {} };
  const p0 = G.players[0];
  const m = E.makeInstance(byId('x108')); p0.minions = [m];
  p0.equips = ['x471', 'x473', 'x487', 'x503'].map(id => E.makeInstance(byId(id)));
  let n = 0;
  while (p0.equips.length && E.equip(G, 0, p0.equips[0].uid, m.uid).ok) n++;
  ok(n === 4 && m.equips.length === 4, '额外装备（任意数量）：重甲矮人应装上 4 件，实际 ' + n);
  const m2 = E.makeInstance(byId('x107')); p0.minions.push(m2);
  p0.equips = ['x471', 'x473', 'x487'].map(id => E.makeInstance(byId(id)));
  let n2 = 0;
  while (p0.equips.length && E.equip(G, 0, p0.equips[0].uid, m2.uid).ok) n2++;
  ok(n2 === 2 && E.equip(G, 0, E.makeInstance(byId('x471')).uid, m2.uid).ok === false, '额外装备（两件）：重甲矮人 x107 应只能装 2 件，实际 ' + n2);
}
{
  // 机械护甲：防御 +3，战败后损坏
  let r = duel({ a: mk('x003', { atk: 2, hp: 10 }), b: mk('x003', { atk: 5, hp: 10 }), equipA: ['x471'] });
  ok(/防御 3 减免/.test(r.text), '机械护甲：防御 +3 应减伤 3');
  ok(r.a.equips.length === 0 && /损坏/.test(r.text), '机械护甲：战败后应损坏移除');
  // 黑铁护臂：防御 +2，每次使用防御 -1
  r = duel({ a: mk('x003', { atk: 2, hp: 20 }), b: mk('x003', { atk: 2, hp: 20 }), equipA: ['x502'] });
  ok(/损耗：防御 \+1/.test(r.text), '黑铁护臂：使用一次后防御 2→1，实际日志：' + (r.logs.find(l => /损耗/.test(l)) || '无'));
  // 禁魔权杖：敌方法术失效
  {
    const sp = E.makeInstance(byId('x435'));
    r = duel({ a: mk('x003', { atk: 3, hp: 8 }), b: mk('x003', { atk: 2, hp: 20 }), equipA: ['x481'], p1spells: [sp], before: (G, p0, p1) => { E.cast(G, 1, 'A', sp.uid); } });
    const spellDmgLines = r.logs.filter(l => l.includes('巨龙吐息') && l.includes('造成') && l.includes('伤害') && !l.includes('无效'));
    ok(/被敌方效果无效/.test(r.text) && spellDmgLines.length === 0, '禁魔权杖：敌方法术应在结算前被无效（日志有无效记录且法术未造成任何伤害；后续普攻结算不影响判定）');
  }
  // 天灾审讯者护腕：开战前召唤
  for (const eid of ['x465', 'x466']) {
    r = duel({ a: mk('x003', { atk: 2, hp: 10 }), b: mk('x003', { atk: 2, hp: 20 }), equipA: [eid] });
    ok(/召唤「(骷髅兵|小骷髅)」/.test(r.text), '护腕 ' + eid + '：开战前应召唤随从');
  }
  // 预言神杖：战报写出敌方派出的随从
  r = duel({ a: mk('x003', { atk: 3, hp: 8 }), b: mk('x003', { atk: 2, hp: 20 }), equipA: ['x498'] });
  ok(/观察敌方派遣情况：敌方派出 步兵/.test(r.text), '预言神杖：应写出敌方派出的随从');
  // 龙骨护符：每次出战永久 +2 血
  r = duel({ a: mk('x003', { atk: 8, hp: 6 }), b: mk('x003', { atk: 0, hp: 1 }), equipA: ['x504'] });
  ok((r.a.mods || []).some(m => m.hp === 2), '龙骨护符：每次出战永久 +2 血');
  // 龙骨长矛：攻击 +1，敌方永久生命 -1
  r = duel({ a: mk('x003', { atk: 2, hp: 10 }), b: mk('x003', { atk: 0, hp: 10 }), equipA: ['x505'] });
  ok(r.u0 && r.u0.atk === 3 && r.b.mods.some(m => m.hp === -1), '龙骨长矛：自身 +1 攻且敌方永久 -1 血');
  // 暗黑戒指：开战前偷取敌方 1 点攻击
  r = duel({ a: mk('x003', { atk: 2, hp: 10 }), b: mk('x003', { atk: 5, hp: 10 }), equipA: ['x469'] });
  ok(r.u0 && r.u0.atk === 3 && r.u1 && r.u1.atk === 4, '暗黑戒指：偷取敌方 1 攻（2→3 / 5→4）');
  // 城墙：基地回复 2
  r = duel({ a: mk('x003', { atk: 2, hp: 10 }), b: mk('x003', { atk: 0, hp: 20 }), p0hp: 20, equipA: ['x464'] });
  ok(r.p0.hp === 22, '城墙：基地回复 2 点，实际 ' + r.p0.hp);
  // 吸金手套：金币 +1
  r = duel({ a: mk('x003', { atk: 8, hp: 6 }), b: mk('x003', { atk: 0, hp: 1 }), equipA: ['x461'] });
  ok(r.p0.gold === 11, '吸金手套：金币 +1，实际 ' + r.p0.gold);
  // 未完成的神剑：20% 概率 +5 攻
  r = duel({ a: mk('x003', { atk: 2, hp: 10 }), b: mk('x003', { atk: 0, hp: 30 }), equipA: ['x470'], seed: 0.05 });
  ok(r.u0 && r.u0.atk === 7, '未完成的神剑：20% 触发时攻击 +5（2→7），实际 ' + (r.u0 && r.u0.atk));
  // 法力水晶护腕：敌方施法时反伤敌方基地 1
  {
    const sp = E.makeInstance(byId('x435'));
    r = duel({ a: mk('x003', { atk: 0, hp: 20 }), b: mk('x003', { atk: 0, hp: 20 }), equipA: ['x474'], p1spells: [sp], before: (G, p0, p1) => { E.cast(G, 1, 'A', sp.uid); } });
    ok(r.p0.hp === 30 && r.p1.hp === 29, '法力水晶护腕：敌方施法时其基地受 1 点伤害');
  }
}

// ───────── 4. 随从特殊效果（含本轮修复） ─────────
console.log('· 随从特殊效果实测');
{
  // 恶魔猎手：获胜后按剩余生命回复基地
  let r = duel({ a: mk('x080', { atk: 9, hp: 6 }), b: mk('x003', { atk: 0, hp: 1 }) });
  ok(r.p0.hp === 36 && /基地回复 6 点生命/.test(r.text), '恶魔猎手：胜后基地应按剩余生命 +6，实际 ' + r.p0.hp);
  // 大祭司 #33：改为下一个战场生效（当前战场自己造成的伤害不立即触发）
  r = duel({ a: mk('x142', { atk: 8, hp: 6 }), b: mk('x003', { atk: 0, hp: 1 }) });
  ok(r.p0.hp === 30 && (r.p0.nextFieldLifesteals || []).some(e => e.targetField && e.targetField !== 'A'), '#33 大祭司在当前战场造成的伤害不消耗祝福，祝福挂到下一个战场，实际 p0.hp=' + r.p0.hp);
  // 首席建造官 / 元素铸墙师：战后推进建造防御塔进度
  r = duel({ a: mk('x098', { atk: 8, hp: 6 }), b: mk('x003', { atk: 0, hp: 1 }) });
  ok(r.p0.towerBuild === 1 && /进度 1\/100/.test(r.text), '首席建造官：战后推进进度 1/100');
  r = duel({ a: mk('x299', { atk: 8, hp: 6 }), b: mk('x003', { atk: 0, hp: 1 }) });
  ok(r.p0.towerBuild === 1 && /进度 1\/3/.test(r.text), '元素铸墙师：战后推进进度 1/3');
  // 生命古树：刷新已用法术冷却
  {
    const sp = E.makeInstance(byId('x435')); sp.cdRound = 1;
    r = duel({ a: mk('x071', { atk: 8, hp: 6 }), b: mk('x003', { atk: 0, hp: 1 }), spells: [sp], before: (G) => { E.cast(G, 0, 'A', sp.uid); } });
    ok(sp.cdRound === -99, '生命古树：应刷新已用法术冷却');
  }
  // 死亡骑士：亡语复活亡灵友军
  {
    const ally = E.makeInstance(byId('x163')); ally.cdRound = 1; ally.hp = 0;
    r = duel({ a: mk('x189', { atk: 0, hp: 1 }), b: mk('x003', { atk: 9, hp: 20 }), extra: [ally] });
    ok(ally.cdRound === -99 && /复活了亡者/.test(r.text), '死亡骑士：亡语应复活亡灵友军');
  }
  // 元素商人：战后置换元素材料
  {
    const el = E.makeInstance(byId('x292'));
    r = duel({ a: mk('x297', { atk: 8, hp: 6 }), b: mk('x003', { atk: 0, hp: 1 }), extra: [el] });
    ok(el.cardId !== 'x292' && (el.tags || []).includes('元素材料'), '元素商人：战后应置换一个元素材料');
  }
  // 元素之母：回复元素材料数量的生命
  {
    const e1 = E.makeInstance(byId('x292')), e2 = E.makeInstance(byId('x293'));
    r = duel({ a: mk('x313', { atk: 8, hp: 6 }), b: mk('x003', { atk: 0, hp: 1 }), p0hp: 20, extra: [e1, e2] });
    ok(r.p0.hp === 22, '元素之母：应回复 2 点（2 张元素材料），实际 ' + r.p0.hp);
  }
  // 元素吞噬者：吞噬元素材料获取属性
  {
    const e1 = E.makeInstance(byId('x292')), e2 = E.makeInstance(byId('x293'));
    r = duel({ a: mk('x316', { atk: 8, hp: 6 }), b: mk('x003', { atk: 0, hp: 1 }), extra: [e1, e2] });
    ok((r.a.mods || []).filter(m => m.source === 'eatElement').length === 2 && r.p0.minions.length === 1, '元素吞噬者：应吞噬 2 张元素材料并转为永久属性');
  }
  // 雷云元素：法术伤害 +2
  {
    const sp = E.makeInstance(byId('x376'));
    r = duel({ a: mk('x325', { atk: 1, hp: 8 }), b: mk('x003', { atk: 0, hp: 20 }), spells: [sp], before: (G) => { E.cast(G, 0, 'A', sp.uid); } });
    ok(/法术·榴弹炮」.*造成 3 点伤害/.test(r.text), '雷云元素：1 伤法术应变为 3 伤');
  }
  // 青眼白龙：3 张 + 4 金币开战前复制 1 张
  {
    Math.random = () => 0.05;
    const G = E.newGame({ playerCount: 2, allowEmpty: true, fReward: false, startHp: 40 });
    E.setRace(G, 0, 'dragon'); E.setRace(G, 1, 'elf'); G.phase = 'prep'; G.prep = { active: 0, eventDraws: {} };
    const p0 = G.players[0]; p0.gold = 10;
    p0.minions = [E.makeInstance(byId('x286')), E.makeInstance(byId('x286')), E.makeInstance(byId('x286'))];
    E.startDuel(G);
    ok(p0.minions.length === 4 && p0.gold === 6, '青眼白龙：3 张 + 4 金币应复制 1 张（4 张 / 6 金币），实际 ' + p0.minions.length + ' / ' + p0.gold);
  }
  // 矮人坦克合体 / 矮人机甲炸弹（开战前）
  {
    Math.random = () => 0.05;
    const G = E.newGame({ playerCount: 2, allowEmpty: true, fReward: false, startHp: 40 });
    E.setRace(G, 0, 'dwarf'); E.setRace(G, 1, 'elf'); G.phase = 'prep'; G.prep = { active: 0, eventDraws: {} };
    const p0 = G.players[0];
    p0.minions = ['x088', 'x089', 'x090'].map(id => E.makeInstance(byId(id)));
    E.startDuel(G);
    ok(p0.minions.length === 1 && /合体坦克/.test(p0.minions[0].name), '矮人坦克 X/Y/Z：应合体为矮人合体坦克');
  }
  {
    Math.random = () => 0.05;
    const G = E.newGame({ playerCount: 2, allowEmpty: true, fReward: false, startHp: 40 });
    E.setRace(G, 0, 'dwarf'); E.setRace(G, 1, 'elf'); G.phase = 'prep'; G.prep = { active: 0, eventDraws: {} };
    const p0 = G.players[0];
    p0.minions = ['x091', 'x092', 'x093'].map(id => E.makeInstance(byId(id)));
    E.startDuel(G);
    ok(/机甲炸弹/.test(G.log.join('\n')), '矮人机甲 α/β/γ：应获得机甲炸弹');
  }
}


// ───────── 5. 本轮结算修复（赠卡上限 / 无兵可派 / 免费征召 / 跨战场增益 / 定向抽取 / 新条件） ─────────
console.log('· 结算修复回归');
{
  // 效果赠卡在随从格已满时挂到 pendingCard，不再超上限
  {
    Math.random = () => 0.05;
    const G = E.newGame({ playerCount: 2, allowEmpty: true, fReward: false, startHp: 40 });
    E.setRace(G, 0, 'human'); E.setRace(G, 1, 'elf'); G.phase = 'prep'; G.prep = { active: 0, eventDraws: {} };
    E.startDuel(G); G.duel.round = 1; G.duel.sub = 1;
    const p0 = G.players[0], p1 = G.players[1];
    p0.hp = 30; p1.hp = 30;
    const a = E.makeInstance(byId('x669')); a.atk = 9; a.hp = a.maxHp = 6;   // 银溪弓手：获胜抽随从
    const b = E.makeInstance(byId('x003')); b.atk = 0; b.hp = b.maxHp = 1;
    p0.minions = [a];
    for (let i = 0; i < E.MINION_CAP - 1; i++) p0.minions.push(E.makeInstance(byId('x003')));
    p1.minions = [b]; p0.spells = []; p1.spells = []; p0.equips = []; p1.equips = [];
    E.assign(G, 0, 'A', a.uid); E.assign(G, 1, 'A', b.uid);
    E.revealAndResolve(G, { autoChoice: true });
    ok(E.minionSlotCount(p0.minions) === E.MINION_CAP && !!p0.pendingCard, '满格时效果赠卡应挂到待处理而不是超上限，实际格 ' + E.minionSlotCount(p0.minions) + ' / pending=' + (p0.pendingCard && p0.pendingCard.name));
  }
  // 无兵可派（全部冷却）不阻塞结算
  {
    Math.random = () => 0.05;
    const G = E.newGame({ playerCount: 2, allowEmpty: true, fReward: false, startHp: 40 });
    E.setRace(G, 0, 'human'); E.setRace(G, 1, 'elf'); G.phase = 'prep'; G.prep = { active: 0, eventDraws: {} };
    E.startDuel(G); G.duel.round = 1; G.duel.sub = 1;
    const p0 = G.players[0], p1 = G.players[1];
    const a = E.makeInstance(byId('x003')), b = E.makeInstance(byId('x003'));
    a.cdRound = 1; b.cdRound = 1;   // 双方唯一随从都在冷却
    p0.minions = [a]; p1.minions = [b]; p0.spells = []; p1.spells = []; p0.equips = []; p1.equips = [];
    ok(E.unfilledSlots(G).length > 0 && E.blockingSlots(G).length === 0, '无兵可派时不应阻塞结算');
    const r = A_run(G, 'resolve');
    ok(r.ok, '无兵可派时主持揭晓应成功：' + (r.msg || ''));
  }
  // 免费征召：金币不足、无可出售卡牌、随从格未满时抽随从免费
  {
    Math.random = () => 0.05;
    const G = E.newGame({ playerCount: 2, allowEmpty: true, fReward: false, startHp: 40 });
    E.setRace(G, 0, 'human'); E.setRace(G, 1, 'elf'); G.phase = 'prep'; G.prep = { active: 0, eventDraws: {} };
    const p0 = G.players[0];
    p0.minions = [E.makeInstance(byId('x003'))]; p0.spells = []; p0.equips = []; p0.gold = 0; p0.freeDraws = 0;
    ok(E.canFreeRecruit(G, p0) === true, '金币不足且无可出售卡牌时应可免费征召');
    const before = p0.minions.length;
    const r = E.draw(G, 0, 'minion');
    ok(r.ok && r.freeRecruit === true && p0.minions.length === before + 1 && p0.gold === 0, '免费征召应成功且不扣金币');
    p0.spells = [E.makeInstance(byId('x435'))];
    ok(E.canFreeRecruit(G, p0) === false, '有法术可卖时不应免费征召');
  }
  // 跨战场增益：灵魂行者 / 科多兽 / 帕吉的腐肉 / 元素使者
  {
    const cross = (cardId, allyId) => {
      Math.random = () => 0.05;
      const G = E.newGame({ playerCount: 2, twoPlayerThreeLanes: true, allowEmpty: true, fReward: false, startHp: 40 });
      E.setRace(G, 0, 'undead'); E.setRace(G, 1, 'elf'); G.phase = 'prep'; G.prep = { active: 0, eventDraws: {} };
      E.startDuel(G); G.duel.round = 1; G.duel.sub = 1;
      const p0 = G.players[0], p1 = G.players[1];
      const a = E.makeInstance(byId(cardId)), ally = E.makeInstance(byId(allyId));
      const foe = E.makeInstance(byId('x003')); foe.atk = 0; foe.hp = foe.maxHp = 20;
      p0.minions = [a, ally]; p1.minions = [foe]; p0.spells = []; p1.spells = []; p0.equips = []; p1.equips = [];
      E.assign(G, 0, 'A', a.uid); E.assign(G, 1, 'A', foe.uid);
      E.assign(G, 0, 'B', ally.uid); E.assign(G, 1, 'B', foe.uid);
      E.revealAndResolve(G, { autoChoice: true });
      return { a, ally, text: G.log.join('\n') };
    };
    let r = cross('x135', 'x003');
    ok((r.ally.mods || []).some(m => m.hp === 1) && /战场 B 的「步兵」本大回合 \+0\/\+1/.test(r.text), '灵魂行者：其他战场友军 +1 血');
    r = cross('x137', 'x003');
    ok((r.ally.mods || []).some(m => m.atk === 1), '科多兽：其他战场友军 +1 攻');
    r = cross('x168', 'x179');
    ok((r.ally.mods || []).some(m => m.atk === 1 && m.hp === 1 && m.tag === 'perm'), '帕吉的腐肉：另一战线的帕吉永久 +1/+1');
    r = cross('x315', 'x292');
    ok((r.ally.mods || []).some(m => m.atk === 2 && m.hp === 2), '元素使者：其他战场的元素材料 +2/+2');
    r = cross('x315', 'x003');
    ok(!(r.ally.mods || []).length, '元素使者：非元素材料友军不应被加成');
  }
  // 定向抽取：阿克蒙德的前哨只抽史诗及以下随从
  {
    Math.random = () => 0.05;
    const G = E.newGame({ playerCount: 2, allowEmpty: true, fReward: false, startHp: 40 });
    E.setRace(G, 0, 'demon'); E.setRace(G, 1, 'elf'); G.phase = 'prep'; G.prep = { active: 0, eventDraws: {} };
    E.startDuel(G); G.duel.round = 1; G.duel.sub = 1;
    const p0 = G.players[0], p1 = G.players[1];
    const a = E.makeInstance(byId('x233')); a.atk = 9; a.hp = a.maxHp = 6;
    const b = E.makeInstance(byId('x003')); b.atk = 0; b.hp = b.maxHp = 1;
    p0.minions = [a]; p1.minions = [b]; p0.spells = []; p1.spells = []; p0.equips = []; p1.equips = [];
    E.assign(G, 0, 'A', a.uid); E.assign(G, 1, 'A', b.uid);
    E.revealAndResolve(G, { autoChoice: true });
    const got = p0.minions[p0.minions.length - 1];
    ok(p0.minions.length === 2 && ['common', 'rare', 'epic'].includes(got.rarity), '阿克蒙德的前哨：应抽到史诗及以下随从，实际 ' + (got && got.name + '/' + got.rarity));
  }
  // 元素领主：战斗结束后抽取 3 张低阶元素材料
  {
    Math.random = () => 0.05;
    const G = E.newGame({ playerCount: 2, allowEmpty: true, fReward: false, startHp: 40 });
    E.setRace(G, 0, 'elemental'); E.setRace(G, 1, 'elf'); G.phase = 'prep'; G.prep = { active: 0, eventDraws: {} };
    E.startDuel(G); G.duel.round = 1; G.duel.sub = 1;
    const p0 = G.players[0], p1 = G.players[1];
    const a = E.makeInstance(byId('x330')); a.atk = 9; a.hp = a.maxHp = 6;
    const b = E.makeInstance(byId('x003')); b.atk = 0; b.hp = b.maxHp = 1;
    p0.minions = [a]; p1.minions = [b]; p0.spells = []; p1.spells = []; p0.equips = []; p1.equips = [];
    E.assign(G, 0, 'A', a.uid); E.assign(G, 1, 'A', b.uid);
    E.revealAndResolve(G, { autoChoice: true });
    const gained = p0.minions.slice(1);
    ok(gained.length === 3 && gained.every(m => m.rarity === 'common' && (m.tags || []).includes('元素材料')), '元素领主：应获得 3 张低阶元素材料，实际 ' + p0.minions.map(m => m.name + '/' + m.rarity).join(','));
  }
  // 新条件：暴躁鬼 / 纳卡里 / 元素暴君
  {
    Math.random = () => 0.05;
    // 暴躁鬼：上一张获得的卡牌非亡灵才 +2 攻
    const G = E.newGame({ playerCount: 2, allowEmpty: true, fReward: false, startHp: 40 });
    E.setRace(G, 0, 'undead'); E.setRace(G, 1, 'elf'); G.phase = 'prep'; G.prep = { active: 0, eventDraws: {} };
    E.startDuel(G); G.duel.round = 1; G.duel.sub = 1;
    const p0 = G.players[0], p1 = G.players[1];
    p0.minions = []; p1.minions = [];
    const human = E.makeInstance(byId('x003')), ghost = E.makeInstance(byId('x159')), foe = E.makeInstance(byId('x003'));
    foe.atk = 0; foe.hp = foe.maxHp = 20;
    p0.minions = [human, ghost]; p1.minions = [foe]; p0.spells = []; p1.spells = []; p0.equips = []; p1.equips = [];
    E.assign(G, 0, 'A', ghost.uid); E.assign(G, 1, 'A', foe.uid);
    E.revealAndResolve(G, { autoChoice: true });
    const u = G.duel.results.find(r => r.field === 'A').units[0];
    ok(u.atk === byId('x159').atk + 2, '暴躁鬼：上一张卡牌是人族时应 +2 攻，实际 ' + u.atk);
  }
  {
    Math.random = () => 0.05;
    // 纳卡里：敌方攻击力 ≤4 才永久 +1/+1
    const G = E.newGame({ playerCount: 2, allowEmpty: true, fReward: false, startHp: 40 });
    E.setRace(G, 0, 'demon'); E.setRace(G, 1, 'elf'); G.phase = 'prep'; G.prep = { active: 0, eventDraws: {} };
    E.startDuel(G); G.duel.round = 1; G.duel.sub = 1;
    const p0 = G.players[0], p1 = G.players[1];
    const a = E.makeInstance(byId('x239')), weak = E.makeInstance(byId('x003')); weak.atk = 5; weak.hp = weak.maxHp = 20;
    p0.minions = [a]; p1.minions = [weak]; p0.spells = []; p1.spells = []; p0.equips = []; p1.equips = [];
    E.assign(G, 0, 'A', a.uid); E.assign(G, 1, 'A', weak.uid);
    E.revealAndResolve(G, { autoChoice: true });
    ok((a.mods || []).some(m => m.atk === 1) && (a.mods || []).some(m => m.hp === 1), '纳卡里：敌方 5 攻被减 2 后 ≤4，应永久 +1/+1');
    const G2 = E.newGame({ playerCount: 2, allowEmpty: true, fReward: false, startHp: 40 });
    E.setRace(G2, 0, 'demon'); E.setRace(G2, 1, 'elf'); G2.phase = 'prep'; G2.prep = { active: 0, eventDraws: {} };
    E.startDuel(G2); G2.duel.round = 1; G2.duel.sub = 1;
    const a2 = E.makeInstance(byId('x239')), strong = E.makeInstance(byId('x003')); strong.atk = 12; strong.hp = strong.maxHp = 20;
    G2.players[0].minions = [a2]; G2.players[1].minions = [strong];
    E.assign(G2, 0, 'A', a2.uid); E.assign(G2, 1, 'A', strong.uid);
    E.revealAndResolve(G2, { autoChoice: true });
    ok(!(a2.mods || []).some(m => m.atk === 1 && m.hp === 1), '纳卡里：敌方攻击力仍 >4 时不应 +1/+1');
  }
  {
    Math.random = () => 0.05;
    // 元素暴君：手牌元素材料 ≥3 才永久 +2/+2
    const G = E.newGame({ playerCount: 2, allowEmpty: true, fReward: false, startHp: 40 });
    E.setRace(G, 0, 'elemental'); E.setRace(G, 1, 'elf'); G.phase = 'prep'; G.prep = { active: 0, eventDraws: {} };
    E.startDuel(G); G.duel.round = 1; G.duel.sub = 1;
    const p0 = G.players[0], p1 = G.players[1];
    const a = E.makeInstance(byId('x328')), foe = E.makeInstance(byId('x003')); foe.atk = 0; foe.hp = foe.maxHp = 20;
    p0.minions = [a, E.makeInstance(byId('x292')), E.makeInstance(byId('x293')), E.makeInstance(byId('x294'))];
    p1.minions = [foe]; p0.spells = []; p1.spells = []; p0.equips = []; p1.equips = [];
    E.assign(G, 0, 'A', a.uid); E.assign(G, 1, 'A', foe.uid);
    E.revealAndResolve(G, { autoChoice: true });
    ok((a.mods || []).some(m => m.atk === 2) && (a.mods || []).some(m => m.hp === 2), '元素暴君：手牌 3 张元素材料时应永久 +2/+2');
  }
  // 失效派遣清理：随从已不在手牌时结算不应报错
  {
    Math.random = () => 0.05;
    const G = E.newGame({ playerCount: 2, allowEmpty: true, fReward: false, startHp: 40 });
    E.setRace(G, 0, 'human'); E.setRace(G, 1, 'elf'); G.phase = 'prep'; G.prep = { active: 0, eventDraws: {} };
    E.startDuel(G); G.duel.round = 1; G.duel.sub = 1;
    const p0 = G.players[0], p1 = G.players[1];
    const a = E.makeInstance(byId('x003')), b = E.makeInstance(byId('x003'));
    p0.minions = [a]; p1.minions = [b]; p0.spells = []; p1.spells = []; p0.equips = []; p1.equips = [];
    E.assign(G, 0, 'A', a.uid); E.assign(G, 1, 'A', b.uid);
    p0.minions = [];   // 模拟随从被弃置
    let threw = null;
    try { E.revealAndResolve(G, { autoChoice: true }); } catch (e) { threw = e; }
    ok(!threw, '失效派遣应被清理且结算不报错：' + (threw && threw.message));
  }
}

console.log(fails ? `✗ ${fails} 项失败` : '✓ 全部通过');
process.exit(fails ? 1 : 0);
