// tools/test-issues-11-19.js —— 2026-12-25 GitHub issues #11～#19（含 #11 评论黑龙火焰）引擎与动作回归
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
require(path.join(WEB, 'js/engine.js'));
const Actions = require(path.join(WEB, 'js/actions.js'));
const E = window.Engine, CARDS = window.CARDS;
let fails = 0, total = 0;
const ok = (cond, msg) => { total++; if (!cond) { fails++; console.log('  ✗ ' + msg); } else console.log('  ✓ ' + msg); };
const byId = id => CARDS.find(c => c.id === id);
const byName = n => CARDS.find(c => c.name === n && !c.token);

function mkDuel(n = 2, m0 = '步兵', m1 = '步兵') {
  const G = E.newGame({ playerCount: n, minMinions: 1, allowEmpty: true, fReward: false, twoPlayerThreeLanes: false, startHp: 50 });
  for (let i = 0; i < n; i++) E.setRace(G, i, ['orc', 'human', 'undead', 'elf'][i % 4]);
  G.phase = 'prep'; G.prep = { active: 0, eventDraws: {} };
  G.players.forEach((p, i) => {
    const names = i === 0 ? [].concat(m0) : i === 1 ? [].concat(m1) : ['步兵'];
    p.minions = names.map(nm => E.makeInstance(typeof nm === 'string' ? byName(nm) : nm));
    p.gold = 20; p.hp = 50;
  });
  E.startDuel(G);
  G.duel.fields.forEach(f => { G.duel.picks[f.id] = {}; });
  return G;
}
function firstField(G) { return G.duel.fields[0].id; }
function place(G, fid, pid, m, sp) {
  const mu = m ? (typeof m === 'string' ? m : m.uid) : null;
  G.duel.picks[fid] = G.duel.picks[fid] || {};
  G.duel.picks[fid][pid] = mu ? (sp ? { minion: mu, spell: sp.uid } : { minion: mu }) : (sp ? { spell: sp.uid } : {});
}
function cleanM(m) { m.kw = []; m.fx = []; m.revive = false; m.revived = false; return m; }
function castCustomSpell(G, ownerPid, fid, fx, name) {
  const base = byName('铁皮强化');
  const inst = E.makeInstance(Object.assign({}, base, { name: name || '测试法术', text: name || '', fx }));
  const sp = Object.assign(inst, { name: name || '测试法术', fx: fx.map(f => Object.assign({}, f)) });
  G.players[ownerPid].spells.push(sp);
  place(G, fid, ownerPid, G.duel.picks[fid][ownerPid] && G.duel.picks[fid][ownerPid].minion, sp);
  return sp;
}
function lastFieldRes(G, fid) { return (G.duel.results || []).find(r => r.field === fid); }

// ───────── #11 稚嫩的龙王子 / 白龙王子：主动投金进化、清醒与防重复成长 ─────────
console.log('· #11 龙王子投金进化 / 迷惘清醒 / 食龙吞噬与投喂');
{
  const G = mkDuel(2, '步兵', '步兵');
  const prince = E.makeInstance(byId('x254'));
  const p0 = G.players[0];
  p0.minions = [prince, E.makeInstance(byName('步兵'))];
  p0.gold = 10;
  const a0 = prince.atk, h0 = prince.maxHp, g0 = p0.gold;
  const r1 = E.investMinion(G, 0, prince.uid);
  ok(r1.ok && p0.gold === g0 - 2 && prince.atk === a0 + 2 && prince.maxHp === h0 + 2, `#11 手动投入 2 金进化立即永久 +2/+2（${a0}/${h0}→${prince.atk}/${prince.maxHp}）`);
  const r2 = E.investMinion(G, 0, prince.uid);
  ok(!r2.ok && prince.atk === a0 + 2 && p0.gold === g0 - 2, '#11 已投金进化后不重复扣费成长');
  // 上场战吼不再重复扣费成长，且首胜不再额外触发 growUpWin
  const fid = firstField(G);
  G.players[1].minions = [cleanM(E.makeInstance(byName('步兵')))];
  G.players[1].minions[0].atk = 0;
  prince.fx = (byId('x254').fx || []).map(f => Object.assign({}, f));
  place(G, fid, 0, prince); place(G, fid, 1, G.players[1].minions[0]);
  E.revealAndResolve(G, { autoChoice: true });
  ok(p0.gold === g0 - 2, `#11 已投金长大的龙王子上场不再重复投金（金币 ${p0.gold}，应 ${g0 - 2}）`);

  // 迷惘的龙王子：投金清醒恢复 2 攻
  const G2 = mkDuel(2);
  const lost = E.makeInstance(byId('x258'));
  G2.players[0].minions = [lost]; G2.players[0].gold = 5;
  ok(lost.atk === 1, '#11 迷惘的龙王子初始攻击为 1（已含迷惘 -1）');
  const ur = E.investMinion(G2, 0, lost.uid);
  ok(ur.ok && lost.atk === 2 && lost._unconfused === true, `#11 投金清醒后解除迷惘恢复 +1 攻击（实际 ${lost.atk}）`);

  // 食龙巨龙：手动投喂稀有龙、继承身材、装备退回、手动喂过不再自动偷吃
  const G3 = mkDuel(2, '步兵', '步兵');
  const eater = E.makeInstance(byId('x274')); // 食龙巨龙 5/4 吞稀有龙
  const food1 = E.makeInstance(CARDS.find(c => c.type === 'minion' && c.race === 'dragon' && c.rarity === 'rare' && c.name !== eater.name));
  const food2 = E.makeInstance(CARDS.find(c => c.type === 'minion' && c.race === 'dragon' && c.rarity === 'rare' && c.name !== eater.name && c.name !== food1.name));
  const commonD = E.makeInstance(CARDS.find(c => c.type === 'minion' && c.race === 'dragon' && c.rarity === 'common'));
  const eq = E.makeInstance(byId('x1062'));
  food1.equips.push(eq); // 模拟被吞卡带着装备
  G3.players[0].minions = [eater, food1, food2, commonD];
  G3.players[0].equips = [];
  const badFeed = E.feedMinion(G3, 0, eater.uid, commonD.uid);
  ok(!badFeed.ok && G3.players[0].minions.includes(commonD), '#11 食龙巨龙不能吞食普通稀有度龙卡，拒绝且不消耗目标');
  const fa0 = eater.atk, fh0 = eater.maxHp;
  const fr = E.feedMinion(G3, 0, eater.uid, food1.uid);
  ok(fr.ok && eater.atk === fa0 + food1.atk && eater.maxHp === fh0 + food1.maxHp, `#11 手动投喂继承目标身材（${fa0}/${fh0}→${eater.atk}/${eater.maxHp}）`);
  ok(!G3.players[0].minions.includes(food1) && G3.players[0].equips.some(x => x.name === eq.name), '#11 被投喂随从从手牌移除，且身上的装备退回装备栏');
  // 上场后不应自动把 food2 再吃掉（已手动投喂过）
  const fid3 = firstField(G3);
  const foe = cleanM(E.makeInstance(byName('步兵'))); foe.atk = 0;
  G3.players[1].minions = [foe];
  eater.fx = byId('x274').fx.map(f => Object.assign({}, f));
  place(G3, fid3, 0, eater); place(G3, fid3, 1, foe);
  E.revealAndResolve(G3, { autoChoice: true });
  ok(G3.players[0].minions.includes(food2), '#11 手动投喂过的食龙巨龙上场战吼不会擅自再吃第二只龙');

  // 自动吞食（未手动投喂时）：食龙幼龙吃普通龙
  const G4 = mkDuel(2);
  const babyEater = E.makeInstance(byId('x260'));
  const autoFood = E.makeInstance(byId(commonD.cardId));
  G4.players[0].minions = [babyEater, autoFood];
  babyEater.fx = byId('x260').fx.map(f => Object.assign({}, f));
  const ba0 = babyEater.atk;
  const fid4 = firstField(G4);
  G.players && null;
  const foe4 = cleanM(E.makeInstance(byName('步兵'))); foe4.atk = 0;
  G4.players[1].minions = [foe4];
  place(G4, fid4, 0, babyEater); place(G4, fid4, 1, foe4);
  E.revealAndResolve(G4, { autoChoice: true });
  ok(!G4.players[0].minions.includes(autoFood) && babyEater.atk > ba0, `#11 未手动投喂时食龙幼龙战吼自动吞食手牌普通龙（攻击 ${ba0}→${babyEater.atk}）`);
}

// ───────── #11 评论：黑龙火焰结算 ─────────
console.log('· #11 黑龙火焰：计数与单体伤害日志');
{
  const G = mkDuel(2, ['步兵', '步兵'], ['步兵', '步兵']); // mkDuel 收 string/array
  const bdNames = ['黑龙幼崽', '黑色巨龙'];
  const blackMinions = CARDS.filter(c => c.type === 'minion' && (c.name.includes('黑龙') || c.name.includes('黑色巨龙')) && c.rarity !== 'token').slice(0, 2);
  const extraBd = CARDS.find(c => c.type === 'minion' && c.name.includes('黑龙') && !blackMinions.includes(c));
  const p0 = G.players[0];
  p0.minions = [cleanM(E.makeInstance(byName('步兵')))];
  blackMinions.forEach(c => p0.minions.push(E.makeInstance(c)));
  if (extraBd) p0.minions.push(E.makeInstance(extraBd));
  const expectedCnt = p0.minions.filter(m => m.name.includes('黑龙') || m.name.includes('黑色巨龙')).length;
  p0.spells = [E.makeInstance(byId('x444'))]; // 黑龙火焰自身不能计入黑龙数
  const sp = p0.spells[0];
  const enemyA = G.players[1].minions[0], enemyB = G.players[1].minions[1];
  enemyA.atk = 0; enemyA.maxHp = enemyA.hp = 30; enemyB.atk = 0; enemyB.maxHp = enemyB.hp = 30;
  const fid = firstField(G);
  place(G, fid, 0, p0.minions[0], sp); place(G, fid, 1, enemyA);
  // enemyB 留在手牌（不上场），验证单体伤害只打 A 场的一个目标且结果以 res.units 结算快照为准
  p0.minions[0].atk = 0;
  E.revealAndResolve(G, { autoChoice: true });
  const resB = lastFieldRes(G, fid);
  const totalLost = (30 - (resB.units[1] ? resB.units[1].hp : 30));
  ok(expectedCnt >= 1 && totalLost === expectedCnt, `#11 黑龙火焰按手中黑龙牌数量（${expectedCnt}）结算单体伤害，敌方实际掉血 ${totalLost}（自身法术未重复计入）`);
  const allLogs = (G.log || []).join('\n');
  ok(/黑龙火焰」计数/.test(allLogs) && allLogs.includes(`相关黑龙牌 ${expectedCnt} 张`), '#11 黑龙火焰日志写明计数来源与伤害数值');
}

// ───────── #12 / #15 满格抽卡详情字段、替换与脱敏、准备字段公开 ─────────
console.log('· #12 新抽卡详情与替换 + #15 准备状态公开脱敏');
{
  const G = mkDuel(2);
  G.phase = 'prep'; G.duel = null;
  const p0 = G.players[0];
  p0.minions = [];
  for (let i = 0; i < 10; i++) p0.minions.push(E.makeInstance(byName('步兵')));
  p0.gold = 60;
  let guard = 0;
  while (!p0.pendingCard && guard++ < 40) {
    const r = E.draw(G, 0, 'minion');
    if (!r.ok) p0.gold = 60;
  }
  ok(!!p0.pendingCard && p0.pendingCard.text != null && p0.pendingCard.atk != null && !!p0.pendingCard.cardId, '#12 pendingCard 完整保留 cardId/名字/身材/文本供前端展示详情');
  ok((p0.justDrawnUids || []).length >= 1, '#12 新抽卡 uid 记入 justDrawnUids 供前端高亮「新抽到」');
  p0.ready = false; G.players[1].ready = true;
  const masked = Actions.mask(G, 1);
  ok(masked.players[0].pendingCard === null && (masked.players[0].justDrawnUids || []).length === 0, '#12 脱敏快照不向其他玩家泄露 pendingCard 与新抽 uid');
  ok(masked.players[0].ready === false && masked.players[1].ready === true, '#15 脱敏快照保留每位玩家的 ready 准备状态');
  const newName = p0.pendingCard.name, oldUid = p0.minions[0].uid;
  const rep = Actions.run(E, G, 'replace', 0, { uid: oldUid });
  ok(rep.ok && !p0.pendingCard && p0.minions.some(m => m.name === newName), '#12 点选旧随从替换成功（pendingCard 清空、新卡入手）');
  // Actions 新动作 invest/feed 可通过 run 调用
  const prince = E.makeInstance(byId('x254'));
  p0.minions[0] = prince; p0.gold = 10;
  const ar = Actions.run(E, G, 'invest', 0, { uid: prince.uid });
  ok(ar.ok && prince.atk === (byId('x254').atk + 2), '#11 Actions.run(invest) 动作通路可用');
}

// ───────── #14 战后莫名强化 / 属性漂移 / 装备剥离恢复 ─────────
console.log('· #14 / #17 属性精确还原与非永久减益不残留');
{
  // 0 点下限截断不漂移
  const m = E.makeInstance(byName('步兵')); m.atk = 3;
  const mod = E.addStatMod(m, { tag: 'battle', atk: -10, hp: 0, label: '测试减攻' });
  ok(m.atk === 0, '#14 攻击扣到 0 下限正常截断');
  E.removeStatMod(m, mod.id);
  ok(m.atk === 3, `#14 移除减攻层后精确恢复到 3 攻（无负值累积漂移），实际 ${m.atk}`);

  // 孵化（文本未写永久）减攻只在本场 _atkNow 生效，战后 m.atk 保持基础值
  const G = mkDuel(2, '圣光巨龙', '步兵');
  const dragon = G.players[0].minions[0];
  ok(dragon.name === '圣光巨龙' && dragon.atk === 4, `#17 圣光巨龙基础攻击为 4（实际 ${dragon.atk}）`);
  const fid = firstField(G);
  const sp = castCustomSpell(G, 1, fid, [{ trigger: 'cast', op: 'atk', n: -2, dur: 'battle' }], '测试本场减攻');
  // 把减攻挂到敌方？runSpell atk 只加己方，这里测试 hatch 负向法术作用在敌方逻辑——直接用 weak
  sp.fx = [{ trigger: 'cast', op: 'weak', n: 2, dur: 'battle' }];
  place(G, fid, 1, G.players[1].minions[0], sp);
  G.players[1].minions[0].atk = 0;
  E.revealAndResolve(G, { autoChoice: true });
  ok(dragon.atk === 4, `#17 圣光巨龙被本场减攻后基础攻击仍是 4（没有永久掉到 2），实际 ${dragon.atk}`);
  ok(!(dragon.mods || []).some(x => x.tag === 'perm' && x.atk < 0), '#17 圣光巨龙身上没有残留永久负向属性层');

  // 卡表规则：孵化/展开双翼 dur 已变 battle；所有文本未写「永久」的法术均无负向 perm 属性层
  const negPermSpells = CARDS.filter(c => c.type === 'spell' && !(c.text || '').includes('永久')
    && (c.fx || []).some(f => (f.op === 'atk' || f.op === 'hp') && (f.n || 0) < 0 && f.dur === 'perm'));
  ok(negPermSpells.length === 0 && byId('x433').fx.some(f => f.op === 'atk' && f.dur === 'battle'), '#14 卡表层面未注明「永久」的法术负向减益已全部改为本场有效');

  // 荣耀决斗（totalNullify）：不销毁装备，战后装备属性与卡牌都恢复
  const G2 = mkDuel(2, '步兵', '步兵');
  const p0u = G2.players[0].minions[0];
  p0u.atk = 2; p0u.hp = p0u.maxHp = 3;
  const eq = E.makeInstance(byId('x1062')); // +5/+3 装备
  G2.players[0].equips.push(eq);
  E.equip(G2, 0, eq.uid, p0u.uid);
  const eqA = p0u.atk, eqH = p0u.maxHp;
  const fid2 = firstField(G2);
  place(G2, fid2, 0, p0u); place(G2, fid2, 1, G2.players[1].minions[0]);
  castCustomSpell(G2, 1, fid2, [{ trigger: 'cast', op: 'totalNullify' }], '荣耀决斗测试');
  E.revealAndResolve(G2, { autoChoice: true });
  ok(p0u.equips.length === 1 && p0u.atk === eqA && p0u.maxHp === eqH, `#14 荣耀决斗只临时剥离装备效果，战后装备卡与属性完整恢复（${p0u.atk}/${p0u.maxHp}）`);

  // 装备被剥离（stripEquip）：属性层精确回滚
  const G3 = mkDuel(2, '步兵', '步兵');
  const u3 = G3.players[0].minions[0]; u3.atk = 2; u3.hp = u3.maxHp = 3; u3.fx = []; u3.kw = [];
  const eq3 = E.makeInstance(byId('x1062')); G3.players[0].equips.push(eq3);
  E.equip(G3, 0, eq3.uid, u3.uid);
  const fid3 = firstField(G3);
  place(G3, fid3, 0, u3); place(G3, fid3, 1, G3.players[1].minions[0]);
  castCustomSpell(G3, 1, fid3, [{ trigger: 'cast', op: 'stripEquip' }], '破甲测试');
  E.revealAndResolve(G3, { autoChoice: true });
  ok(u3.atk === 2 && u3.maxHp === 3, `#14 装备被剥离后随从攻击/生命上限精确回落到 2/3（实际 ${u3.atk}/${u3.maxHp}）`);
}

// ───────── #16 死亡的随从也触发战吼 ─────────
console.log('· #16 死亡随从战吼触发');
{
  const G = mkDuel(2, '步兵', '步兵');
  const m0 = G.players[0].minions[0], m1 = G.players[1].minions[0];
  m0.hp = m0.maxHp = 2; m0.atk = 0;
  m0.fx = [{ trigger: 'battlecry', op: 'dmg', n: 4 }];
  m1.hp = m1.maxHp = 20; m1.atk = 0;
  const fid = firstField(G);
  place(G, fid, 0, m0); place(G, fid, 1, m1);
  castCustomSpell(G, 1, fid, [{ trigger: 'cast', op: 'dmg', n: 5 }], '先手高伤法术');
  // runSpell dmg 打敌方随从 m0（速度确保比结算早——法术阶段天然在战吼之前）
  const hpBefore = m1.hp;
  E.revealAndResolve(G, { autoChoice: true });
  const resD = lastFieldRes(G, fid);
  const logs = (resD.logs || []).join('\n');
  ok(resD.units[0].dead === true || logs.includes('阵亡'), '#16 前提：m0 在法术阶段已被击杀');
  ok(logs.includes('死亡的随从也触发效果') || logs.includes('虽已被击杀/阵亡'), '#16 日志明确说明阵亡随从仍触发战吼');
  ok(resD.units[1] && resD.units[1].hp === hpBefore - 4, `#16 阵亡的 m0 战吼造成 4 点伤害结算到敌方（敌方 ${hpBefore}→${resD.units[1] && resD.units[1].hp}）`);
}

// ───────── #18 持续法术写明大回合时长、触发机制与到期消失 ─────────
console.log('· #18 持续法术时长与周期触发');
{
  for (const id of ['x438', 'x442', 'x443', 'x445', 'x430', 'x447']) {
    const c = byId(id);
    ok(/持续\s*\d+\s*个?大回合/.test(c.text || ''), `#18 ${c.name} 卡面文本写明持续大回合数：${c.text.slice(0, 36)}…`);
  }
  // 修缮营地：立即 +3，随后每个大回合开始 +3，共 3 次大回合后结束
  {
    const G = mkDuel(2);
    G.players[0].hp = 30;
    const sp = E.makeInstance(byId('x438'));
    G.players[0].spells.push(sp);
    const fid = firstField(G);
    place(G, fid, 0, G.players[0].minions[0], sp); place(G, fid, 1, G.players[1].minions[0]);
    G.players[0].minions[0].atk = 0; G.players[1].minions[0].atk = 0;
    E.revealAndResolve(G, { autoChoice: true });
    const afterCast = G.players[0].hp;
    ok(afterCast === 33 && G.players[0].perRoundHeal === 3, `#18 修缮营地施放立即回复 3 点基地生命（30→${afterCast}）`);
    G.duel.revealed = false; G.duel.sub = G.cfg.subRounds;
    E.nextSub(G); // 进入下一个大回合
    const afterR2 = G.players[0].hp;
    G.duel.sub = G.cfg.subRounds;
    E.nextSub(G); // 第 3 个大回合
    const afterR3 = G.players[0].hp;
    G.duel.sub = G.cfg.subRounds;
    E.nextSub(G); // 第 4 个大回合：应已到期不再回血
    const afterR4 = G.players[0].hp;
    ok(afterR2 === 36 && afterR3 === 39 && afterR4 === 39 && G.players[0].perRoundHeal === 0 && !(G.players[0].perRoundHealList || []).length,
      `#18 修缮营地持续 3 个大回合后准时结束（生命轨迹 33→${afterR2}→${afterR3}→${afterR4}）`);
  }
  // 巨龙祝福：fieldAura 每小回合触发，leftSubs 到期消失
  {
    const G = mkDuel(2);
    const sp = E.makeInstance(byId('x445'));
    G.players[0].spells.push(sp);
    const fid = firstField(G);
    G.players[0].minions[0].fx = []; G.players[1].minions[0].fx = [];
    // 先直接把光环施放出来（通过 resolveField 跑一次结算）
    place(G, fid, 0, G.players[0].minions[0], sp); place(G, fid, 1, G.players[1].minions[0]);
    G.players[0].minions[0].atk = 0; G.players[1].minions[0].atk = 0;
    E.revealAndResolve(G, { autoChoice: true });
    const au = (G.players[0].fieldAuras || []).find(a => a.kind === 'allyBuff');
    ok(au && au.leftSubs === 2 * G.cfg.subRounds - 1, `#18 巨龙祝福登记战区光环并按小回合计时（首小回合生效后剩 ${au && au.leftSubs} 小回合）`);
    // 再跑一个小回合，确认光环在场次结算中加成
    const G2 = mkDuel(2);
    G2.players[0].fieldAuras = [{ kind: 'allyBuff', fieldId: fid, atk: 1, hp: 2, src: '巨龙祝福', leftSubs: 4, big: 2 }];
    G2.duel.fields = G2.duel.fields.filter(f => f.id === fid || true);
    const f2 = G2.duel.fields.find(f => f.id === fid);
    place(G2, fid, 0, G2.players[0].minions[0]); place(G2, fid, 1, G2.players[1].minions[0]);
    G2.players[0].minions[0].atk = 3; G2.players[0].minions[0].maxHp = G2.players[0].minions[0].hp = 5;
    G2.players[1].minions[0].atk = 0;
    // 直接调用引擎 resolveField 不可达（未导出），用完整小回合：保证 picks 全部有效
    E.revealAndResolve(G2, { autoChoice: true });
    const logs2 = (lastFieldRes(G2, fid).logs || []).join('\n');
    ok(/「巨龙祝福」持续生效/.test(logs2), '#18 巨龙祝福光环在下一次该战区结算时自动触发并写日志');
  }
  // 巨龙传送门：立即召唤 + 每大回合首次在该战区结算召唤，同大回合第二小回合不重复召唤
  {
    const G = mkDuel(2);
    const sp = E.makeInstance(byId('x447'));
    G.players[0].spells.push(sp);
    const fid = firstField(G);
    place(G, fid, 0, G.players[0].minions[0], sp); place(G, fid, 1, G.players[1].minions[0]);
    G.players[0].minions[0].atk = 0; G.players[1].minions[0].maxHp = G.players[1].minions[0].hp = 60; G.players[1].minions[0].atk = 0;
    E.revealAndResolve(G, { autoChoice: true });
    const au = (G.players[0].fieldAuras || []).find(a => a.kind === 'summonDragon');
    ok(au && au.leftSubs > 0, '#18 巨龙传送门施放后登记持续 3 个大回合的召唤光环');
    const summonLogs1 = (lastFieldRes(G, fid).logs || []).filter(l => l.includes('巨龙传送门') || l.includes('召唤')).length;
    ok(summonLogs1 >= 1, '#18 巨龙传送门首回合已触发召唤日志');
  }
}

// ───────── #19 详细战斗日志（前后生命、来源、身材变化、法术/装备机制） ─────────
console.log('· #19 详细战斗日志');
{
  const G = mkDuel(2, '圣光巨龙', '步兵');
  const a = G.players[0].minions[0], b = G.players[1].minions[0];
  a.fx = []; b.fx = []; b.kw = [];
  const eq = E.makeInstance(byId('x1062')); G.players[0].equips.push(eq);
  E.equip(G, 0, eq.uid, a.uid);
  const fid = firstField(G);
  place(G, fid, 0, a); place(G, fid, 1, b);
  E.revealAndResolve(G, { autoChoice: true });
  const res = lastFieldRes(G, fid);
  const logs = res.logs || [];
  const joined = logs.join('\n');
  ok(Array.isArray(res.logs) && logs.length >= 3, `#19 战场结果携带 res.logs 详细日志数组（共 ${logs.length} 条）`);
  ok(/对 .* 造成 \d+ 点伤害/.test(joined) && /生命 \d+→\d+（降低 \d+ 点/.test(joined), '#19 日志记录每次攻击的生命前后变化与降低数值');
  ok(/入场面板/.test(joined) && joined.includes('荒冢骨龙骑手') && joined.includes('攻+5'), '#19 日志入场明细写明装备带来的身材加成与来源');
  // 战斗内属性变化（来源与时长）也要进入 res.logs
  a.fx = [{ trigger: 'battlecry', op: 'weak', n: 1, dur: 'perm' }];
  G.duel.revealed = false;
  G.duel.fields.forEach(f => { G.duel.picks[f.id] = {}; });
  place(G, fid, 0, a); place(G, fid, 1, b);
  b.hp = b.maxHp = 30; b.atk = 2; b._atkNow = null;
  E.revealAndResolve(G, { autoChoice: true });
  const logs2 = lastFieldRes(G, fid).logs.join('\n');
  ok(/属性回落|属性变化/.test(logs2) || /攻击力 -1/.test(logs2), '#19 战斗内属性变化写入战场详细日志');
  ok(logs.every(l => typeof l === 'string' && !l.includes('<b>')), '#19 res.logs 输出为纯文本（可直接安全渲染与检索）');
}

console.log(`\n${fails ? '✗ 失败 ' + fails + ' 项' : '✓ 全部通过'}（共 ${total} 项断言）`);
process.exit(fails ? 1 : 0);
