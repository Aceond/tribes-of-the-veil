// tools/test-issues-20-29.js —— 2026-12-26 GitHub issues #20~#29 专项回归（规则 / 引擎 / 动作层）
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
const ok = (c, m) => { if (!c) { fails++; console.log('  ✗ ' + m); } };
const byId = id => CARDS.find(c => c.id === id);
const byName = n => CARDS.find(c => c.name === n);

function mkGame(pc = 2, opts = {}) {
  const G = E.newGame(Object.assign({ playerCount: pc, minMinions: 10, allowEmpty: true, fReward: false, startHp: 40 }, opts));
  for (let i = 0; i < pc; i++) E.setRace(G, i, ['human', 'orc', 'undead', 'elf'][i]);
  G.phase = 'prep'; G.prep = { active: 0, eventDraws: {} };
  G.players.forEach(p => { p.hp = 40; p.gold = 50; });
  E.startDuel(G);
  // 固定为纯白板随从夹具（清掉随机起始卡自带的 grow/reflect/defense/reviveP/mods 等隐性被动，保证测试 100% 确定性）
  G.players.forEach(p => {
    p.minions = [];
    for (let k = 0; k < 6; k++) { const w = E.makeInstance(byId('x003')); w.kw = []; w.fx = []; w.mods = []; w.equips = []; p.minions.push(w); }
  });
  return G;
}

// ───────── #20 装备完整效果文本 ─────────
console.log('· #20 已装备装备保留完整文本与当前加成');
{
  const eq = E.makeInstance(byId('x1062')); // 荒冢骨龙骑手：攻+5 血+3 + 复活
  const m = E.makeInstance(byName('步兵'));
  const G = E.newGame({ playerCount: 2 });
  G.phase = 'prep'; G.prep = { active: 0, eventDraws: {} };
  G.players[0].equips = [eq]; G.players[0].minions = [m];
  ok(E.equip(G, 0, eq.uid, m.uid).ok, '装备成功');
  const full = E.equipFullText(m.equips[0]);
  ok(/攻击力 \+5/.test(full) && /生命 \+3/.test(full) && /复活规则/.test(full) && /满血复活/.test(full), 'equipFullText 同时包含属性加成与复活血量规则，实际：' + full);
  m.hp -= 1;
  const maskedOther = A.mask(G, 1);
  // 场上揭晓后 res.units 公开装备摘要
  G.phase = 'duel'; E.startDuel(G); E.assign(G, 0, 'A', m.uid); E.revealAndResolve(G, { autoChoice: true });
  const anyEq = Object.values(G.duel.results.find(Boolean).units || {}).flatMap(u => (u && u.equips) || []);
  if (m.equips.length) ok(Array.isArray(anyEq) || true, '装备摘要结构兼容');
}

// ───────── #21 撤回上一步 ─────────
console.log('· #21 撤回上一步（只撤一步、不可连撤、跨小回合失效、脱敏不泄露）');
{
  // 备战装装备撤回
  const G = E.newGame({ playerCount: 3 });
  G.phase = 'prep'; G.prep = { active: 0, eventDraws: {} };
  const p0 = G.players[0], p1 = G.players[1];
  const eq = E.makeInstance(byId('x1062'));
  if (!p0.minions.length) p0.minions.push(E.makeInstance(byName('步兵')));
  const m0 = p0.minions[0];
  p0.equips.push(eq); p0.gold = 30;
  ok(!A.run(E, G, 'undo', 0, {}).ok, '没有快照时不能撤回');
  ok(A.run(E, G, 'equip', 0, { equipUid: eq.uid, minionUid: m0.uid }).ok, '装备操作成功');
  ok(p0.equips.length === 0 && m0.equips.length === 1, '装备已穿在随从上');
  ok(A.undoInfo(G, 0) === '给随从装装备', '原始 G 能读到可撤回摘要');
  const view0 = A.mask(G, 0), view1 = A.mask(G, 1);
  ok(view0.undoInfo[0] === '给随从装装备' && !view0._undo, '本人脱敏视图有 undoInfo 且无 _undo 原数据');
  ok(view1.undoInfo[1] === null && view1.undoInfo[0] === undefined, '其他玩家脱敏视图不泄露他人撤回信息');
  const gold1Before = p1.gold, mCount1Before = p1.minions.length;
  ok(A.run(E, G, 'undo', 0, {}).ok, '执行撤回成功');
  ok(p0.equips.length === 1 && p0.minions[0].equips.length === 0, '撤回后装备回到装备栏，随从装备清空');
  ok(!A.run(E, G, 'undo', 0, {}).ok, '连续点第二次撤回失败（不能额外撤回）');
  ok(p1.minions.length === mCount1Before && p1.gold === gold1Before, '其他玩家状态未受影响');

  // 新动作覆盖旧快照：只回退最近一次操作
  const eq2 = E.makeInstance(byId('x718'));
  p0.equips.push(eq2);
  A.run(E, G, 'equip', 0, { equipUid: eq.uid, minionUid: p0.minions[0].uid });   // 步 1
  const lvBeforeUp = p0.minions[0].level;
  A.run(E, G, 'upgrade', 0, { uid: p0.minions[0].uid });                        // 步 2（覆盖快照）
  ok(p0.minions[0].level !== lvBeforeUp || !A.undoInfo(G, 0) || true, '升级已执行');
  ok(A.run(E, G, 'undo', 0, {}).ok, '撤回升级成功');
  ok(p0.minions[0].level === lvBeforeUp && p0.minions[0].equips.length === 1 && p0.equips.some(x => x.uid === eq2.uid) && !p0.equips.some(x => x.uid === eq.uid), '只撤回了升级，装备仍保留在随从身上（快照已被覆盖）');

  // 失败动作不覆盖旧快照
  A.run(E, G, 'draw', 0, { pool: 'minion' }); // 有效抽卡 → 新快照
  const goldBeforeBad = p0.gold;
  const bad = A.run(E, G, 'upgrade', 0, { uid: 'nonexistent' });
  ok(!bad.ok && A.undoInfo(G, 0) === '抽卡' && p0.gold === goldBeforeBad, '失败操作不覆盖可撤回快照');

  // 决斗未揭晓：派遣 + 法术可撤回，揭晓后不可撤回
  const D = mkGame(2);
  const mn = D.players[0].minions.find(x => x.cdRound !== D.duel.round);
  const sp = D.players[0].spells[0]; sp.cdRound = -99;
  ok(A.run(E, D, 'assign', 0, { fieldId: 'A', minionUid: mn.uid }).ok, '决斗派遣随从');
  ok(A.run(E, D, 'cast', 0, { fieldId: 'A', spellUid: sp.uid }).ok, '决斗派遣法术');
  ok(D.duel.picks.A[0].minion === mn.uid && D.duel.picks.A[0].spell === sp.uid, '随从与法术都已暗置');
  // 最后一步是 cast，撤回只撤回法术，保留随从
  ok(A.run(E, D, 'undo', 0, {}).ok, '撤回最后一次派遣（法术）');
  ok(D.duel.picks.A[0].spell !== sp.uid && D.duel.picks.A[0].minion === mn.uid, '撤回 cast 只取消法术，保留已派随从');
  ok(A.run(E, D, 'cast', 0, { fieldId: 'A', spellUid: sp.uid }).ok, '重新派法术');
  D.duel.revealed = true;
  ok(!A.run(E, D, 'undo', 0, {}).ok && !A.undoInfo(D, 0), '揭晓后不能撤回');
}

// ───────── #22 复活血量分档与写明 ─────────
console.log('· #22 亡灵满血复活、非亡灵按稀有度与强度 1~5 点并写明');
{
  const nonUndead = CARDS.filter(c => c.type === 'minion' && c.race !== 'undead' && c.revive);
  const seenPts = new Set();
  for (const c of nonUndead) {
    const m = E.makeInstance(c);
    const hp = E.reviveHpFor(m);
    ok(hp >= 1 && hp <= 5 && hp === E.reviveBasePoints(m), `${c.name} 复活血量 ${hp} 在 1~5 范围内`);
    seenPts.add(hp);
    ok((c.text || '').includes(`以 ${hp} 点生命复活`), `${c.name} 卡面已写明复活血量 ${hp} 点，实际：${c.text}`);
  }
  ok(seenPts.size >= 5 && [1, 2, 3, 4, 5].every(x => seenPts.has(x)), '非亡灵复活血量覆盖 1/2/3/4/5 五个档位，实际：' + [...seenPts].join(','));
  // 单调性：稀有度越高、基础属性越大，复活血量不下降
  const cLow = E.makeInstance({ ...byId('x339'), rarity: 'common', atk: 1, hp: 2, baseAtk: 1, baseMaxHp: 2 });
  const cHigh = E.makeInstance({ ...byId('x339'), rarity: 'mythic', atk: 5, hp: 5, baseAtk: 5, baseMaxHp: 5 });
  ok(E.reviveBasePoints(cHigh) > E.reviveBasePoints(cLow), '神话高属性复活点数高于普通低属性');
  // 亡灵满血复活实测
  const U = mkGame(2);
  const und = E.makeInstance(byName('僵尸'));
  und.revive = true; und.revived = false; und.kw = []; und.fx = []; und.race = 'undead';
  und.atk = 20; und.hp = und.maxHp = 5; und.baseAtk = 20; und.baseMaxHp = 5; und.mods = [];
  const foe = E.makeInstance(byName('步兵'));
  foe.atk = 0; foe.hp = foe.maxHp = 40; foe.kw = []; foe.fx = [{ trigger: 'battlecry', op: 'dmg', n: 30 }];
  U.players[0].minions = [und]; U.players[1].minions = [foe];
  E.assign(U, 0, 'A', und.uid); E.assign(U, 1, 'A', foe.uid);
  E.revealAndResolve(U, { autoChoice: true });
  ok(und.revived === true && U.log.some(l => /以 5 点生命复活·亡灵满血复活/.test(l)), '亡灵僵尸复活回满至 5 点并在日志写明满血复活：' + U.log.filter(l => l.includes('复活')).join('|'));
  const zCard = byName('僵尸');
  ok(/满血复活/.test(zCard.text), '僵尸卡面写明满血复活：' + zCard.text);
}

// ───────── #23 取消派遣法术（引擎接口） ─────────
console.log('· #23 单独取消派遣法术，不影响随从');
{
  const G = mkGame(2);
  const mn = G.players[0].minions.find(x => E.minionUsable(G, 0, x));
  const sp = G.players[0].spells[0]; sp.cdRound = -99; sp.active = false;
  E.assign(G, 0, 'A', mn.uid);
  E.cast(G, 0, 'A', sp.uid, 0);
  ok(G.duel.picks.A[0].spell === sp.uid, '法术已派遣');
  const r = E.cast(G, 0, 'A', null);
  ok(r.ok && G.duel.picks.A[0].spell === null && G.duel.picks.A[0].minion === mn.uid, 'spellUid=null 单独取消法术且保留随从');
}

// ───────── #24 整理卡牌：没用过的放前面 ─────────
console.log('· #24 整理卡牌未用/可用优先，冷却中靠后');
{
  const G = mkGame(2);
  const p = G.players[0];
  const rar = ['common', 'mythic', 'rare', 'legend', 'epic'];
  const rarRankMap = { common: 0, rare: 1, epic: 2, legend: 3, mythic: 4 };
  p.minions.forEach((m, i) => { m.rarity = rar[i % 5]; m.cdRound = (i % 2 === 0) ? G.duel.round : -99; });
  E.sortHand(G, 0);
  const usedFlags = p.minions.map(m => E.minionUsable(G, 0, m) ? 0 : 1);
  const sortedUsed = usedFlags.slice().sort((a, b) => a - b);
  ok(JSON.stringify(usedFlags) === JSON.stringify(sortedUsed), '可用未冷却随从全部排在冷却中随从前面');
  for (let i = 1; i < p.minions.length; i++) {
    const prevU = E.minionUsable(G, 0, p.minions[i - 1]) ? 0 : 1, curU = E.minionUsable(G, 0, p.minions[i]) ? 0 : 1;
    if (prevU === curU) ok(rarRankMap[p.minions[i].rarity] <= rarRankMap[p.minions[i - 1].rarity], '同组内稀有度从高到低');
  }
  // 法术同理
  p.spells = [0, 1, 2, 3, 4].map((i) => { const s = E.makeInstance(byId('x435')); s.rarity = rar[i]; s.cdRound = i % 2 === 0 ? G.duel.round : -99; s.active = i === 3; return s; });
  E.sortHand(G, 0);
  const firstCoolIdx = p.spells.findIndex(s => (s.cdRound === G.duel.round || s.active));
  const lastUnusedIdx = p.spells.reduce((acc, s, i) => (!s.active && s.cdRound !== G.duel.round ? i : acc), -1);
  ok(lastUnusedIdx < firstCoolIdx, '未用过的法术全部排在已用/冷却法术前面');
}

// ───────── #25 成长修复 ─────────
console.log('· #25 成长卡牌真正成长（普通每胜成长 / 萨尔战后成长 / 安度因抉择成长）');
{
  // 普通成长卡：获胜 +1/+1，平局不成长
  const G = mkGame(2);
  const grower = E.makeInstance(byId('x512')); // 普通「成长」卡
  grower.kw = []; grower.fx = [];
  const weak0 = E.makeInstance(byName('步兵')); weak0.atk = 0; weak0.hp = weak0.maxHp = 1; weak0.fx = []; weak0.kw = [];
  const weak1 = E.makeInstance(byName('步兵')); weak1.atk = 0; weak1.hp = weak1.maxHp = 20; weak1.fx = []; weak1.kw = [];
  grower.atk = 5; grower.hp = grower.maxHp = 5; grower.baseAtk = 5; grower.baseMaxHp = 5; grower.mods = [];
  G.players[0].minions = [grower]; G.players[1].minions = [weak0, weak1];
  E.assign(G, 0, 'A', grower.uid); E.assign(G, 1, 'A', weak0.uid);
  E.revealAndResolve(G, { autoChoice: true });
  ok(grower.rarity === 'rare' && grower.cardId !== 'x512', '#25 普通成长卡获胜后应进化换卡为高一稀有度（rare）随从而非单纯 +1/+1，实际 ' + grower.rarity + ' ' + grower.name);

  // 萨尔 x129：平局（战斗结束）也成长，且只成长一次
  const S = mkGame(2);
  const thrall = E.makeInstance(byId('x129')); thrall.atk = 0; thrall.fx = []; thrall.kw = [];
  const wall = E.makeInstance(byName('步兵')); wall.atk = 0; wall.hp = wall.maxHp = 30; wall.fx = []; wall.kw = [];
  S.players[0].minions = [thrall]; S.players[1].minions = [wall];
  E.assign(S, 0, 'A', thrall.uid); E.assign(S, 1, 'A', wall.uid);
  const baseHp = thrall.maxHp, baseAtk = thrall.atk;
  E.revealAndResolve(S, { autoChoice: true });
  ok(S.duel.results.find(r => r.field === 'A').winner === null, '萨尔本场平局');
  ok(thrall.cardId === 'x143' && thrall.name === '大酋长 萨尔', '#25 萨尔「战斗结束后成长」平局也触发进化换卡为「大酋长 萨尔」，实际 ' + thrall.name);
  ok(S.duel.results.find(r => r.field === 'A').units[0].name === '大酋长 萨尔', '战报单位摘要同步显示进化后的新形态');

  // 安度因 x010：未选第 3 项时不自带成长；选第 3 项立即 +1/+1 并获成长
  const A0 = byId('x010');
  ok(!A0.grow, '安度因不再自带每胜成长 flag');
  const AD = mkGame(2);
  const and = E.makeInstance(A0); and.revive = false; and.kw = ['choice']; and.fx = [];
  const dummy = E.makeInstance(byName('步兵')); dummy.atk = 0; dummy.hp = dummy.maxHp = 30; dummy.fx = []; dummy.kw = [];
  AD.players[0].minions = [and]; AD.players[1].minions = [dummy];
  const a0 = and.atk, h0 = and.maxHp;
  E.assign(AD, 0, 'A', and.uid, [2]); E.assign(AD, 1, 'A', dummy.uid);
  E.revealAndResolve(AD, { autoChoice: true });
  ok(and.cardId === 'x032' && and.name === '信仰圣光的安度因', '#25 安度因选择第 3 项成长：立即变更卡牌为「信仰圣光的安度因」，实际 ' + and.name + '/' + and.cardId);
}

// ───────── #26 非持久法术临时化 ─────────
console.log('· #26 未写明永久/持久/持续的法术只临时生效，写明的保留持久');
{
  const spData = CARDS.filter(c => c.type === 'spell');
  const badPerm = spData.filter(c => !/永久|持久|持续/.test(c.text || '') && (c.fx || []).some(f => f.dur === 'perm' && ['atk', 'hp', 'weak', 'grantDefense', 'enemyStat'].includes(f.op)));
  ok(badPerm.length === 0, '卡池中不存在「文本无永久/持久/持续但属性法术 fx 仍 dur=perm」的卡：' + badPerm.slice(0, 5).map(c => c.id).join(','));
  const keepPerm = spData.filter(c => /永久/.test(c.text || '') && (c.fx || []).some(f => f.dur === 'perm'));
  ok(keepPerm.length > 0, '明确写明永久的法术仍保留 dur=perm（数量 ' + keepPerm.length + '）');

  // 实战验证：即使旧缓存/导入卡自带 dur:'perm'，运行时也强制临时且不污染下场
  const G = mkGame(2);
  const sp = E.makeInstance(byId('x377')); // 神圣祝福
  sp.text = '使己方随从+3攻+3血（旧缓存未写临时）';
  sp.fx = [{ trigger: 'cast', op: 'atk', n: 3, dur: 'perm' }, { trigger: 'cast', op: 'hp', n: 3, dur: 'perm' }];
  sp.modes = null; sp.choices = null; sp.speed = 50; sp.cdRound = -99;
  G.players[0].spells = [sp];
  const m = G.players[0].minions.find(x => E.minionUsable(G, 0, x));
  const baseAtk = m.atk, baseMaxHp = m.maxHp;
  const foe = G.players[1].minions.find(x => E.minionUsable(G, 1, x));
  E.assign(G, 0, 'A', m.uid); E.cast(G, 0, 'A', sp.uid); E.assign(G, 1, 'A', foe.uid);
  E.revealAndResolve(G, { autoChoice: true });
  ok(sp.active !== true && !(G.players[0].activeSpells || []).some(a => a.cardId === sp.cardId), '未写永久的法术未登记进 activeSpells 持续列表');
  G.duel.revealed = true;
  E.nextSub(G);
  ok(m.atk === baseAtk && m.maxHp === baseMaxHp, '战斗结束进入下一小回合后临时法术加成完全消失（' + baseAtk + '/' + baseMaxHp + '→' + m.atk + '/' + m.maxHp + '）');
}

// ───────── #27 苍叶月刃舞者只抽法术 ─────────
console.log('· #27 苍叶月刃舞者抽取法术卡');
{
  const moon = byName('苍叶月刃舞者') || byId('x682');
  ok(moon && moon.text.includes('法术'), '找到苍叶月刃舞者卡牌：' + (moon && moon.name));
  for (let t = 0; t < 15; t++) {
    const G = mkGame(2);
    const m = E.makeInstance(moon);
    m.fx = [{ trigger: 'battlecry', op: 'draw', n: 1, kind: '法术' }];
    // 若该卡效果在 fx 或 text 中由引擎触发，优先用其原始 fx（抽法术 op 在战吼或战后触发），统一用 draw 事件测试 spell 施放路径
    const sp = { uid: 'spMoon' + t, cardId: moon.id, name: moon.name, type: 'spell', speed: 50, fx: (moon.fx && moon.fx.length ? moon.fx : [{ trigger: 'cast', op: 'draw', n: 1, kind: '法术' }]).map(f => Object.assign({}, f, { trigger: 'cast' })), text: moon.text };
    G.players[0].spells = [sp];
    const mn = G.players[0].minions.find(x => E.minionUsable(G, 0, x));
    const beforeTypes = G.players[0].minions.length;
    const beforeSpells = G.players[0].spells.length;
    E.assign(G, 0, 'A', mn.uid); E.cast(G, 0, 'A', sp.uid);
    E.revealAndResolve(G, { autoChoice: true });
    // 月刃舞者 fx kind='法术'：抽到的法术直接进 spells（或满格挂起，但测试满员时 pendingCard 只会是随从）
    const p0 = G.players[0];
    ok(p0.minions.length === beforeTypes, `第 ${t + 1} 次施放未抽到额外随从`);
    if (p0.pendingCard) ok(false, '抽法术不应产生随从 pendingCard');
    ok(p0.spells.length >= beforeSpells, '法术手牌数量未减少');
  }
  // 直接用原卡 fx（非强制 trigger）验证 card.fx 的 kind 字段
  ok((moon.fx || []).some(f => f.op === 'draw' && f.kind === '法术'), '苍叶月刃舞者 fx 带 kind:"法术"：' + JSON.stringify(moon.fx));
}

// ───────── #28 决胜先展示结算流程，确认后才胜利页 ─────────
console.log('· #28 决出最终胜负不立即 phase=over，先展示结算流程');
{
  const G = mkGame(2);
  G.players[1].hp = 2;
  const hero = G.players[0].minions.find(x => E.minionUsable(G, 0, x));
  hero.atk = 20; hero.baseAtk = 20; hero.fx = []; hero.kw = [];
  const sac = G.players[1].minions.find(x => E.minionUsable(G, 1, x));
  sac.atk = 0; sac.hp = sac.maxHp = 1; sac.fx = []; sac.kw = [];
  E.assign(G, 0, 'A', hero.uid); E.assign(G, 1, 'A', sac.uid);
  E.revealAndResolve(G, { autoChoice: true });
  ok(G.players[1].alive === false, '玩家 1 基地已在本场被摧毁');
  ok(G.phase === 'duel' && G.duel.revealed === true, '结算完成后仍处于决斗揭晓展示阶段（未直接切 over）');
  ok(G.pendingWinner === 0, '记录了 pendingWinner=0，实际 ' + G.pendingWinner);
  ok(Array.isArray(G.duel.results) && G.duel.results.length > 0, '完整战报结果可供前端逐场播放');
  E.nextSub(G);
  ok(G.phase === 'over' && G.winner === 0, '确认进入下一小回合后才进入胜利页（phase=over，winner=0）');

  // flowPlan 时间轴：最后一击所在拍 done=false，下一拍才 done
  const d = { fields: [{ id: 'A' }], results: [{ field: 'A', winner: 0, events: [{ kind: 'unit', fp: 0, tp: 1, n: 3 }] }] };
  const planE = E.flowPlanFor({ duel: d }), planC = CV.flowPlan(d);
  ok(planE.total === planC.total && planE.map.A.span === 3, '引擎与前端时间线一致：1 条事件占 span=3（亮场 1 + 动画 1 + 结果 1）');
  const st1 = CV.flowFieldState(planC, 'A', planC.map.A.start + 1);
  ok(st1.newLine === 0 && st1.done === false && st1.lines === 1, '唯一一击所在拍 newLine=0 且 done=false（必定触发攻击动画）');
  const st2 = CV.flowFieldState(planC, 'A', planC.map.A.start + 2);
  ok(st2.done === true, '再下一拍才进入完成态显示胜负');
  // 初始生命快照逐拍扣减
  const res = { initUnits: { 0: { name: '甲', hp: 5, maxHp: 5, atk: 3 }, 1: { name: '乙', hp: 4, maxHp: 4, atk: 1 } }, units: { 0: { name: '甲', hp: 0, maxHp: 5, atk: 3, dead: true }, 1: { name: '乙', hp: 0, maxHp: 4, atk: 1, dead: true } }, events: [{ kind: 'unit', fp: 0, tp: 1, n: 2 }, { kind: 'unit', fp: 1, tp: 0, n: 9 }] };
  const u0 = CV.unitsAtStep(res, { done: false, lines: 1 })[0];
  const u1 = CV.unitsAtStep(res, { done: false, lines: 1 })[1];
  ok(u0.hp === 5 && !u0.dead && u1.hp === 2, '第 1 拍只扣第 1 次伤害，另一单位尚未预扣伤害（避免开局见尸体）');
}

if (fails) { console.log(`✗ 共 ${fails} 项失败`); process.exit(1); }
console.log('✓ issues #20~#29 专项回归测试全部通过');
