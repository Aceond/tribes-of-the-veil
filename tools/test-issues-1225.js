// tools/test-issues-1225.js —— 2026-12-25 GitHub issues #1~#10 专项回归（规则 / 引擎 / 动作层）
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
const E = window.Engine, A = window.Actions;
let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log('  ✗ ' + m); } };
const byId = id => CARDS.find(c => c.id === id);
const byName = n => CARDS.find(c => c.name === n);

function mkGame(pc = 2, opts = {}) {
  Math.random = () => 0.42;
  const G = E.newGame(Object.assign({ playerCount: pc, minMinions: 10, allowEmpty: true, fReward: false, twoPlayerThreeLanes: pc === 2 ? false : undefined, startHp: 40 }, opts));
  for (let i = 0; i < pc; i++) E.setRace(G, i, ['human', 'orc', 'undead', 'elf'][i]);
  G.phase = 'prep'; G.prep = { active: 0, eventDraws: {} };
  G.players.forEach(p => { p.hp = 40; p.gold = 30; });
  E.startDuel(G);
  G.players.forEach(p => p.minions.forEach(m => { m.kw = []; m.fx = []; m.revive = false; m.revived = false; m.equips = []; }));
  return G;
}

// ───────── #1 备战资源公开（金币/血量不脱敏，手牌严格脱敏） ─────────
console.log('· #1 备战公开资源与手牌保密');
{
  const G = E.newGame({ playerCount: 3, startGold: 17, startHp: 26 });
  G.phase = 'prep'; G.prep = { active: 0, eventDraws: {} };
  G.players[0].gold = 13; G.players[0].hp = 23;
  const v1 = A.mask(G, 1);
  ok(v1.players[0].gold === 13 && v1.players[0].hp === 23, '他人视角保留金币与血量数值');
  ok(v1.players[0].handHidden === true && v1.players[0].minions.length === 0 && v1.players[0].spells.length === 0 && v1.players[0].equips.length === 0, '他人手牌/装备在脱敏视图中完全清空');
}

// ───────── #2 升级不新增/替换技能，只强化原效果数值或身材 ─────────
console.log('· #2 升级保留原技能结构并增强');
{
  const G = mkGame(2);
  const p = G.players[0];
  // 用真实传说/神话带数值 fx 的卡测试
  const legCard = CARDS.find(c => c.type === 'minion' && (c.rarity === 'legend' || c.rarity === 'mythic') && (c.fx || []).some(f => typeof f.n === 'number' && f.n > 0));
  const m = E.makeInstance(legCard);
  p.minions = [m]; p.gold = 50;
  const fxLenBefore = m.fx.length, kwBefore = m.kw.slice(), trigBefore = m.fx.map(f => f.trigger + ':' + f.op).join('|');
  const r = E.upgrade(G, 0, m.uid);
  ok(r.ok && r.skill === true, '传说/神话带数值技能升级返回 skill=true');
  ok(m.fx.length === fxLenBefore && m.fx.map(f => f.trigger + ':' + f.op).join('|') === trigBefore, '升级后 fx 数量与触发时机/效果类型完全不变');
  ok(JSON.stringify(m.kw) === JSON.stringify(kwBefore), '升级后关键词列表不变（不擅自追加战吼等词条）');
  ok(m.text.startsWith(legCard.text.slice(0, 4)) && /（强化：/.test(m.text), '卡面文案保留原文并追加强化说明，实际：' + m.text);

  // 普通卡只加身材，不动技能
  const cm = E.makeInstance(byName('步兵')); cm.fx = [{ trigger: 'battlecry', op: 'dmg', n: 2 }];
  p.minions = [cm]; p.gold = 50;
  const atk0 = cm.atk, hp0 = cm.maxHp;
  const r2 = E.upgrade(G, 0, cm.uid);
  ok(r2.ok && r2.skill === false && cm.atk === atk0 + 2 && cm.maxHp === hp0 + 2, '普通随从升级只 +2/+2 身材');
  ok(cm.fx.length === 1 && cm.fx[0].n === 2 && cm.kw.length === 0, '普通随从升级不改动技能 fx / kw');
}

// ───────── #3 整理卡牌按稀有度从高到低（稳定） ─────────
console.log('· #3 整理卡牌稀有度排序');
{
  const G = mkGame(2);
  const p = G.players[0];
  const mks = r => { const m = E.makeInstance(byName('步兵')); m.rarity = r; m.name = r + '-' + Math.random().toFixed(3); return m; };
  const a1 = mks('common'), a2 = mks('mythic'), a3 = mks('rare'), a4 = mks('legend'), a5 = mks('common'), a6 = mks('epic');
  p.minions = [a1, a2, a3, a4, a5, a6];
  const sp1 = E.makeInstance(byId('x430')); sp1.rarity = 'common'; const sp2 = E.makeInstance(byId('x430')); sp2.rarity = 'legend';
  p.spells = [sp1, sp2];
  const r = A.run(E, G, 'sortHand', 0, {}, { host: false });
  ok(r.ok, 'sortHand 动作执行成功');
  ok(p.minions.map(m => m.rarity).join(',') === 'mythic,legend,epic,rare,common,common', '随从按神话>传说>史诗>稀有>普通排序，实际 ' + p.minions.map(m => m.rarity).join(','));
  ok(p.minions.indexOf(a1) < p.minions.indexOf(a5), '同稀有度保持原有相对顺序（稳定排序）');
  ok(p.spells[0] === sp2 && p.spells[1] === sp1, '法术栏也按稀有度排序');
}

// ───────── #4 普通卡稀释与稀有度权重 ─────────
console.log('· #4 卡池稀有度浓度与抽取权重');
{
  const w = E.RARITY_W;
  ok(w && w.common < w.rare + w.epic, '普通卡权重低于其余稀有度总和（权重配置合理）');
  const rarePlusW = w.rare + w.epic + w.legend + w.mythic;
  ok(w.common === 45 && rarePlusW === 55, '稀有及以上权重总和提升至 55%（普通 45%），实际 ' + JSON.stringify(w));
  const promoted = CARDS.filter(c => c.promotedFromCommon && c.rarity === 'rare');
  const minionPromoted = promoted.filter(c => c.type === 'minion');
  ok(promoted.length >= 100, '至少 100 张自动扩充普通卡晋升为稀有，实际 ' + promoted.length);
  ok(minionPromoted.length > 0 && minionPromoted.every(c => (c.atk || 0) >= 1), '晋升稀有的普通随从已同步增强数值');
  const counts = {};
  CARDS.forEach(c => { counts[c.rarity] = (counts[c.rarity] || 0) + 1; });
  console.log('  当前卡池稀有度分布：', JSON.stringify(counts));
}

// ───────── #5 F 战场胜者伤害均分 + 余数从胜者下家循环分配 ─────────
console.log('· #5 F 战场伤害均分与余数顺序');
{
  // 用户原例：A->B->C->A，B 胜、身材 7/9 → 打 C 4、打 A 3
  const G = mkGame(3);
  const [pa, pb, pc] = G.players;
  const ma = E.makeInstance(byName('步兵')), mb = E.makeInstance(byName('步兵')), mc = E.makeInstance(byName('步兵'));
  ma.atk = 0; ma.hp = ma.maxHp = 10; ma.kw = []; ma.fx = [];
  mb.atk = 7; mb.hp = mb.maxHp = 9; mb.kw = []; mb.fx = [];
  mc.atk = 0; mc.hp = mc.maxHp = 10; mc.kw = []; mc.fx = [];
  pa.minions = [ma]; pb.minions = [mb]; pc.minions = [mc];
  G.duel.picks.F = { 0: { minion: ma.uid }, 1: { minion: mb.uid }, 2: { minion: mc.uid } };
  ['A', 'B', 'C', 'D'].forEach(id => { G.duel.picks[id] = {}; });
  E.revealAndResolve(G, { autoChoice: true });
  const rF = G.duel.results.find(r => r.field === 'F');
  ok(rF && rF.winner === 1, 'B 在 F 混战获胜');
  const hA = (rF.hits || []).find(h => h.pid === 0), hC = (rF.hits || []).find(h => h.pid === 2);
  ok(hA && hA.dmg === 3 && hC && hC.dmg === 4, '7 攻打两家均分 3+余 1：按胜者下家先分余数 → C 吃 4、A 吃 3，实际 hits=' + JSON.stringify(rF.hits));
  ok(pa.hp === 37 && pc.hp === 36, '基地血量同步扣减（A 40→37、C 40→36），实际 ' + pa.hp + '/' + pc.hp);

  // 4 人场（1 胜 3 负）6 攻 → 每人 2
  const G4 = mkGame(4);
  G4.players.forEach((pl, i) => {
    const m = E.makeInstance(byName('步兵')); m.atk = i === 1 ? 6 : 0; m.hp = m.maxHp = 10; m.kw = []; m.fx = [];
    pl.minions = [m]; pl.hp = 40;
  });
  G4.duel.picks.F = { 0: { minion: G4.players[0].minions[0].uid }, 1: { minion: G4.players[1].minions[0].uid }, 2: { minion: G4.players[2].minions[0].uid }, 3: { minion: G4.players[3].minions[0].uid } };
  ['A', 'B', 'C', 'D'].forEach(id => { G4.duel.picks[id] = {}; });
  E.revealAndResolve(G4, { autoChoice: true });
  const r4 = G4.duel.results.find(r => r.field === 'F');
  ok(r4 && r4.winner === 1 && r4.hits.length === 3 && r4.hits.every(h => h.dmg === 2), '4 人场 6 攻均分给其余 3 家各 2，实际 ' + JSON.stringify(r4 && r4.hits));
}

// ───────── #8 荒冢骨龙骑手（x1062）复活：对打 / 法术 / 战吼死法全触发、整局一次、不污染常驻词条 ─────────
console.log('· #8 荒冢骨龙骑手复活与属性加成');
{
  const eqCard = byId('x1062');
  ok(eqCard && eqCard.revive === true && eqCard.name.includes('骨龙'), '荒冢骨龙骑手 x1062 卡牌数据存在且带 revive 标记');

  // 1) 法术打死装备随从 → 触发复活（旧 bug：法术阶段未走 checkDeath）
  {
    const G = mkGame(2);
    const m = E.makeInstance(byName('步兵')); m.kw = []; m.fx = []; m.atk = 1; m.hp = m.maxHp = 2; m.revive = false; m.revived = false;
    const eq = E.makeInstance(eqCard);
    const p0 = G.players[0], p1 = G.players[1];
    p0.minions = [m]; p0.equips = [eq]; p1.minions = [E.makeInstance(byName('农民'))];
    ok(E.equip(G, 0, eq.uid, m.uid).ok, '装备荒冢骨龙骑手成功');
    const sp = E.makeInstance(byId('x435')); sp.fx = [{ trigger: 'cast', op: 'dmg', n: 20 }]; sp.modes = null; sp.speed = 20;
    p1.spells = [sp];
    G.duel.picks.A = { 0: { minion: m.uid }, 1: { minion: p1.minions[0].uid, spell: sp.uid } };
    E.revealAndResolve(G, { autoChoice: true });
    ok(m.revived === true && m.hp >= 1, '被敌方法术打死时应触发装备复活（hp=' + m.hp + ', revived=' + m.revived + '）');
    ok(G.log.some(l => /复活：「步兵」/.test(l)), '战报记录复活事件');
    ok(m.revive === false, '装备复活不污染随从自身的常驻 revive 词条');
    ok(m._equipRevive === undefined, '场末清理本场装备复活标记 _equipRevive');
  }

  // 2) 敌方战吼打死装备随从 → 触发复活（以 1 血站起，场末统一回满至 maxHp=5）
  {
    const G = mkGame(2);
    const m = E.makeInstance(byName('步兵')); m.kw = []; m.fx = []; m.atk = 1; m.hp = m.maxHp = 2; m.revive = false; m.revived = false;
    const eq = E.makeInstance(eqCard);
    const p0 = G.players[0], p1 = G.players[1];
    const killer = E.makeInstance(byName('步兵')); killer.atk = 0; killer.hp = killer.maxHp = 30; killer.fx = [{ trigger: 'battlecry', op: 'dmg', n: 20 }];
    p0.minions = [m]; p0.equips = [eq]; p1.minions = [killer];
    E.equip(G, 0, eq.uid, m.uid);
    ok(m.atk === 6 && m.maxHp === 5, '装备 aura 加成生效：攻击 +5（1→6）、生命 +3（2→5），实际 ' + m.atk + '/' + m.maxHp);
    G.duel.picks.A = { 0: { minion: m.uid }, 1: { minion: killer.uid } };
    E.revealAndResolve(G, { autoChoice: true });
    ok(m.revived === true && G.log.some(l => /复活：「步兵」倒下了又站起来（以 \d+ 点生命复活/.test(l)) && !G.log.some(l => l.includes('「步兵」阵亡')), '被敌方战吼打死时应触发装备复活并按分档血量站起（非亡灵 1~5 点，写明点数）', '实际日志=' + G.log.filter(l => l.includes('复活')).join('|'));
  }

  // 3) 对打复活一次，下一个小回合再次阵亡不再二次复活（整局一次）
  {
    const G = mkGame(2, { twoPlayerThreeLanes: true });
    const m = E.makeInstance(byName('步兵')); m.kw = []; m.fx = []; m.atk = 1; m.hp = m.maxHp = 2; m.revive = false; m.revived = false;
    const eq = E.makeInstance(eqCard);
    const p0 = G.players[0], p1 = G.players[1];
    const big = E.makeInstance(byName('步兵')); big.atk = 30; big.hp = big.maxHp = 50; big.kw = []; big.fx = [];
    p0.minions = [m]; p0.equips = [eq]; p1.minions = [big];
    E.equip(G, 0, eq.uid, m.uid);
    G.duel.picks.A = { 0: { minion: m.uid }, 1: { minion: big.uid } };
    G.duel.picks.B = {}; G.duel.picks.C = {};
    E.revealAndResolve(G, { autoChoice: true });
    ok(m.revived === true, '第一次对打阵亡应复活（整局首次）');
    ok(m.revive === false && !m._equipRevive, '战后随从未被永久改写 revive 属性');
    // 推进下一小回合再次派上同一个随从
    p0.duelConfirm = true; p1.duelConfirm = true;
    E.nextSub(G);
    G.duel.picks.A = { 0: { minion: m.uid }, 1: { minion: big.uid } };
    G.duel.picks.B = {}; G.duel.picks.C = {};
    E.revealAndResolve(G, { autoChoice: true });
    const res2 = G.duel.results.find(r => r.field === 'A');
    const reviveLogs = G.log.filter(l => /复活：「步兵」/.test(l));
    ok(res2 && res2.units[0] && res2.units[0].dead === true && reviveLogs.length === 1, '整局第二次阵亡不再复活，实际 revive 次数=' + reviveLogs.length + ', dead=' + (res2 && res2.units[0] && res2.units[0].dead));
  }
}

// ───────── #6 全员确认后推进（引擎与动作层标记） ─────────
console.log('· #6 结算确认推进辅助');
{
  const G = mkGame(2);
  G.players.forEach((p, i) => {
    const m = E.makeInstance(byName('步兵')); m.atk = 1; m.kw = []; m.fx = [];
    p.minions = [m]; G.duel.picks.A[i] = { minion: m.uid };
  });
  E.revealAndResolve(G, { autoChoice: true });
  ok(!E.duelAllConfirmed(G), '未确认时 duelAllConfirmed=false');
  ok(A.run(E, G, 'confirmSettle', 0, { ready: true }, { host: false }).ok && !E.duelAllConfirmed(G), '一人确认后仍非全员确认');
  const r = A.run(E, G, 'confirmSettle', 1, { ready: true }, { host: false });
  ok(r.ok && r.auto === 'nextSub' && G.duel.revealed === false, '最后一人 confirmSettle 后 autoAdvance 推进下一小回合');
}

// ───────── #10 对战历史记录完整且跨小回合累积 ─────────
console.log('· #10 对战历史引擎数据');
{
  const G = mkGame(2);
  const m0 = E.makeInstance(byName('农民')), m1 = E.makeInstance(byName('步兵'));
  G.players[0].minions = [m0]; G.players[1].minions = [m1];
  const sp = E.makeInstance(byId('x435')); G.players[0].spells = [sp];
  G.duel.picks.A = { 0: { minion: m0.uid, spell: sp.uid }, 1: { minion: m1.uid } };
  E.revealAndResolve(G, { autoChoice: true });
  ok(Array.isArray(G.duel.history) && G.duel.history.length === 1, '结算完成后写入 1 条对战历史');
  const h = G.duel.history[0];
  const pk0 = (h.fields.find(f => f.field === 'A') || {}).picks.find(p => p.pid === 0);
  ok(pk0 && pk0.minion === m0.name && pk0.spell === sp.name, '历史记录参战随从与法术名称（含卡牌名供查看）');
  ok(h.players[0] && typeof h.players[0].hp === 'number' && typeof h.fields[0].winner !== 'undefined', '历史含战后基地血量与各战场胜负/伤害');
  E.autoResolveDuelChoices(G);
  G.players.forEach(p => { p.duelConfirm = true; p.duelReady = false; });
  E.nextSub(G);
  G.duel.picks.A = { 0: { minion: m0.uid }, 1: { minion: m1.uid } };
  E.revealAndResolve(G, { autoChoice: true });
  ok(G.duel.history.length === 2 && G.duel.history[0] !== G.duel.history[1], '下一小回合结算后历史累积为 2 条且各自独立');
  const mv = A.mask(G, 1);
  ok(Array.isArray(mv.duel.history) && mv.duel.history.length === 2, '脱敏视图保留公开对战历史供所有玩家查看');
}

console.log(fails ? `✗ ${fails} 项失败` : '✓ issues #1~#10 专项测试全部通过');
process.exit(fails ? 1 : 0);
