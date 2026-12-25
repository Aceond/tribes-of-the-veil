// tools/test-choices.js —— 卡牌「抉择」由玩家选择（不再一律自动按顺序选）
// 覆盖：随从派遣时选（单选 / 多选 / 可重复）、法术施法时选、条件不满足跳过、非法选择兜底自动、脱敏不泄露、旧行为兼容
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
require(path.join(WEB, 'js/actions.js'));
const E = window.Engine, A = window.Actions, CARDS = window.CARDS;
let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log('  ✗ ' + m); } };
const byId = id => CARDS.find(c => c.id === id);
const byName = n => CARDS.find(c => c.name === n);
const card = id => { if (!byId(id)) throw new Error('no card ' + id); return byId(id); };

function mkDuel(p0, p1) {
  Math.random = () => 0.5;
  const G = E.newGame({ playerCount: 2, allowEmpty: true, fReward: false, twoPlayerThreeLanes: false, startHp: 40 });
  E.setRace(G, 0, 'human'); E.setRace(G, 1, 'human');
  G.phase = 'prep'; G.prep = { active: 0, eventDraws: {} };
  G.players[0].hp = 40; G.players[1].hp = 40; G.players[0].gold = 10; G.players[1].gold = 10;
  G.players[0].minions = p0.map(c => E.makeInstance(typeof c === 'string' ? byName(c) : c));
  G.players[1].minions = p1.map(c => E.makeInstance(typeof c === 'string' ? byName(c) : c));
  E.startDuel(G);
  return G;
}
function runDuel(G, pickFn) {
  const a = G.players[0].minions[0], b = G.players[1].minions[0];
  G.duel.picks.A = { 0: { minion: a.uid }, 1: { minion: b.uid } }; G.duel.picks.B = {};
  if (pickFn) pickFn(G, a, b);
  E.revealAndResolve(G);
  return { G, a, b, r: G.duel.results.find(x => x.field === 'A'), p0: G.players[0], p1: G.players[1] };
}

console.log('· 随从抉择：玩家选定后按所选生效（不再一律选第 1 项）');
{
  // 安度因 牧师（x023）：选第 2 项「基地回复 4 血」而不是自动的 +2 攻
  const c = card('x023');
  const base = { atk: c.atk, hp: c.hp };
  // 场景：双方 0 攻对打，避免基地伤害干扰
  const G = mkDuel([c, '步兵'], ['步兵']);
  G.players[0].minions[0].atk = 0; G.players[1].minions[0].atk = 0;
  G.players[0].hp = 30;
  const a = G.players[0].minions[0], b = G.players[1].minions[0];
  E.assign(G, 0, 'A', a.uid, [1]);
  E.assign(G, 1, 'A', b.uid);
  ok(G.duel.picks.A[0].choice && G.duel.picks.A[0].choice[0] === 1, 'assign 应把抉择选择存入 picks.A[0].choice');
  E.revealAndResolve(G);
  ok(G.players[0].hp === 34, '安度因 牧师：选第 2 项应回复基地 4 血（30→34），实际 ' + G.players[0].hp);
  ok(G.log.some(l => /安度因 牧师」抉择：基地回复 4 血/.test(l)), '战报应记录玩家所选的抉择项');
  ok(!G.log.some(l => /安度因 牧师」抉择：\+2 攻击/.test(l)), '不应再自动追加第 1 项');

  // 同一张卡选第 1 项：+2 攻（本场）
  const G2 = mkDuel([c], ['步兵']);
  G2.players[0].minions[0].atk = 0; G2.players[1].minions[0].atk = 0; G2.players[0].hp = 30;
  const a2 = G2.players[0].minions[0], b2 = G2.players[1].minions[0];
  E.assign(G2, 0, 'A', a2.uid, [0]); E.assign(G2, 1, 'A', b2.uid);
  E.revealAndResolve(G2);
  ok(G2.duel.results[0].units[0].atk === 2, '安度因 牧师：选第 1 项应 +2 攻（0→2），实际 ' + G2.duel.results[0].units[0].atk);
  ok(G2.players[0].hp === 30, '选第 1 项不应回血');
  // 选第 3 项：成长
  const G3 = mkDuel([c], ['步兵']);
  G3.players[0].minions[0].atk = 0; G3.players[1].minions[0].atk = 0;
  const a3 = G3.players[0].minions[0], b3 = G3.players[1].minions[0];
  E.assign(G3, 0, 'A', a3.uid, [2]); E.assign(G3, 1, 'A', b3.uid);
  E.revealAndResolve(G3);
  ok(a3.grow && a3.grow.a === 2 && a3.grow.h === 2, '安度因 牧师：选第 3 项应叠加成长（原 +1/+1 → +2/+2），实际 ' + JSON.stringify(a3.grow));
}

console.log('· 多选 / 可重复 / 条件不满足');
{
  // 联盟领袖 安度因（x040）：选两项：第 2 项 +2 永久血、第 3 项 回 6 血
  const c5 = card('x040');
  const G = mkDuel([c5], ['步兵']);
  G.players[0].minions[0].atk = 0; G.players[1].minions[0].atk = 0; G.players[0].hp = 30;
  const a = G.players[0].minions[0], b = G.players[1].minions[0];
  E.assign(G, 0, 'A', a.uid, [1, 2]); E.assign(G, 1, 'A', b.uid);
  E.revealAndResolve(G);
  ok(a.atk === 0 && a.maxHp === c5.hp + 2 && G.players[0].hp === 36, '联盟领袖 安度因：选血+回血 → 攻保持 0（未 +2 攻）、血 +2、基地 30→36，实际 ' + a.atk + '/' + a.maxHp + ' 基地 ' + G.players[0].hp);
  ok(!G.log.some(l => /联盟领袖 安度因」抉择：永久 \+2 攻击/.test(l)), '未选 +2 攻击时不应生效');

  // x041：三次可重复，选 [2,2,2] → 每次回 6 血共 18
  const c6 = card('x041');
  const G2 = mkDuel([c6], ['步兵']);
  G2.players[0].minions[0].atk = 0; G2.players[1].minions[0].atk = 0; G2.players[0].hp = 30;
  const a2 = G2.players[0].minions[0], b2 = G2.players[1].minions[0];
  E.assign(G2, 0, 'A', a2.uid, [2, 2, 2]); E.assign(G2, 1, 'A', b2.uid);
  E.revealAndResolve(G2);
  ok(G2.players[0].hp === 48, '联盟领袖（可重复三次）：选三次回血应回 18（30→48），实际 ' + G2.players[0].hp);

  // 吉安娜 x038：敌方有随从时选暴风雪（0）→ 敌方随从受 6 伤阵亡
  const c7 = card('x038');
  const G3 = mkDuel([c7], ['骑士']);
  const a3 = G3.players[0].minions[0], b3 = G3.players[1].minions[0];
  E.assign(G3, 0, 'A', a3.uid, [0]); E.assign(G3, 1, 'A', b3.uid);
  E.revealAndResolve(G3);
  ok(G3.duel.results[0].units[1].dead, '吉安娜：选暴风雪应令敌方随从（4 血）受 6 伤阵亡');
  // 选水元素（1）：召唤水元素
  const G4 = mkDuel([c7], ['步兵']);
  const a4 = G4.players[0].minions[0], b4 = G4.players[1].minions[0];
  E.assign(G4, 0, 'A', a4.uid, [1]); E.assign(G4, 1, 'A', b4.uid);
  E.revealAndResolve(G4);
  ok(G4.log.some(l => /召唤「水元素」/.test(l)), '吉安娜：选水元素应召唤水元素率先攻击');

  // 阿莱克斯塔萨 x285：选第 2 项把敌方基地变 15（敌方 40>15 满足 when）
  const c8 = card('x285');
  const G5 = mkDuel([c8], ['步兵']);
  const a5 = G5.players[0].minions[0], b5 = G5.players[1].minions[0];
  E.assign(G5, 0, 'A', a5.uid, [1]); E.assign(G5, 1, 'A', b5.uid);
  E.revealAndResolve(G5);
  ok(G5.players[1].hp <= 15, '阿莱克斯塔萨：选第 2 项后敌方基地应变为 15（再吃本次战斗伤害），实际 ' + G5.players[1].hp);

  // 选择不满足条件的项：应记录未生效，不执行效果
  const G6 = mkDuel([c8], ['步兵']);
  G6.players[0].hp = 40; G6.players[1].hp = 10;   // selfBaseLt15 不满足、enemyBaseGt15 也不满足
  const a6 = G6.players[0].minions[0], b6 = G6.players[1].minions[0];
  E.assign(G6, 0, 'A', a6.uid, [0]); E.assign(G6, 1, 'A', b6.uid);
  E.revealAndResolve(G6);
  ok(G6.log.some(l => /条件未满足/.test(l)), '选择条件不满足的选项时应提示未生效');
  ok(G6.players[0].hp <= 40, '条件不满足的选择不应生效');

  // 非法选择（越界）→ 退回自动选择（选第 1 项），不卡流程、不报错
  const c9 = card('x023');
  const G7 = mkDuel([c9], ['步兵']);
  G7.players[0].minions[0].atk = 0; G7.players[1].minions[0].atk = 0;
  const a7 = G7.players[0].minions[0], b7 = G7.players[1].minions[0];
  E.assign(G7, 0, 'A', a7.uid, [99]); E.assign(G7, 1, 'A', b7.uid);
  E.revealAndResolve(G7);
  ok(G7.duel.results[0].units[0].atk === 2, '非法选择索引应退回自动选择第 1 项（+2 攻），实际 ' + G7.duel.results[0].units[0].atk);
  // 不可重复却重复选：退回自动
  const c10 = card('x040');
  const G8 = mkDuel([c10], ['步兵']);
  G8.players[0].minions[0].atk = 0; G8.players[1].minions[0].atk = 0; G8.players[0].hp = 30;
  const a8 = G8.players[0].minions[0], b8 = G8.players[1].minions[0];
  E.assign(G8, 0, 'A', a8.uid, [0, 0]); E.assign(G8, 1, 'A', b8.uid);
  E.realAndResolve ? null : E.revealAndResolve(G8);
  ok(a8.atk === 2 && a8.maxHp === c10.hp + 2, '不可重复的多选出现重复索引应退回自动（+2/+2，基础攻 0），实际 ' + a8.atk + '/' + a8.maxHp);
}

console.log('· 法术抉择：施法时由玩家选择（燃烧一切）');
{
  const c430 = card('x430');
  // 选第 2 项：该战场持续使敌方随从每场 -1/-1
  const G = mkDuel(['步兵'], ['步兵']);
  const sp = E.makeInstance(c430); G.players[0].spells.push(sp);
  const a = G.players[0].minions[0], b = G.players[1].minions[0];
  ok(E.cast(G, 0, 'A', sp.uid, undefined, [1]).ok, '燃烧一切：带 choices 施法应成功');
  ok(Array.isArray(G.duel.picks.A[0].spellChoice) && G.duel.picks.A[0].spellChoice[0] === 1, 'cast 应把法术抉择存入 picks.A[0].spellChoice');
  E.assign(G, 0, 'A', a.uid); E.assign(G, 1, 'A', b.uid);
  E.cast(G, 0, 'A', sp.uid, undefined, [1]);
  E.revealAndResolve(G);
  ok((G.players[0].fieldAuras || []).some(x => x.kind === 'drain' && x.fieldId === 'A'), '燃烧一切：选第 2 项应登记 A 场持续 -1/-1 光环');
  ok(!G.players[0].perRoundGold, '选第 2 项不应获得「每大回合金币 +1」');
  ok(G.log.some(l => /燃烧一切」抉择：每回合敌方随从 -1\/-1/.test(l)), '战报应记录所选的持续触发项');
  // 选第 1 项：每大回合金币 +1
  const G2 = mkDuel(['步兵'], ['步兵']);
  const sp2 = E.makeInstance(c430); G2.players[0].spells.push(sp2);
  const a2 = G2.players[0].minions[0], b2 = G2.players[1].minions[0];
  E.assign(G2, 0, 'A', a2.uid); E.assign(G2, 1, 'A', b2.uid);
  ok(E.cast(G2, 0, 'A', sp2.uid, undefined, [0]).ok, '燃烧一切：选第 1 项施法应成功');
  E.revealAndResolve(G2);
  ok(G2.players[0].perRoundGold === 1, '燃烧一切：选第 1 项应登记每大回合金币 +1');
  G2.duel.sub = G2.cfg.subRounds;
  const g0 = G2.players[0].gold;
  E.nextSub(G2);
  ok(G2.players[0].gold === g0 + 1, '燃烧一切：新大回合开始应 +1 金币（' + g0 + '→' + (g0 + 1) + '），实际 ' + G2.players[0].gold);
}

console.log('· 脱敏与兼容');
{
  // 他人视角看不到 picks 里的抉择选择
  const c = card('x040');
  const G = mkDuel([c], ['步兵']);
  const a = G.players[0].minions[0], b = G.players[1].minions[0];
  E.assign(G, 0, 'A', a.uid, [1, 2]); E.assign(G, 1, 'A', b.uid);
  const v1 = A.mask(G, 1);
  ok(v1.duel.picks.A[0].choice === undefined && v1.duel.picks.A[0].hidden === true, '对手视角的派遣应隐藏，不泄露抉择选择');
  const v0 = A.mask(G, 0);
  ok(JSON.stringify(v0.duel.picks.A[0].choice) === '[1,2]', '自己的视角应保留已选抉择');
  // 未带 choices 调用（旧接口）仍能走自动抉择，不报错
  const G2 = mkDuel([card('x023')], ['步兵']);
  G2.players[0].minions[0].atk = 0; G2.players[1].minions[0].atk = 0;
  const a2 = G2.players[0].minions[0], b2 = G2.players[1].minions[0];
  E.assign(G2, 0, 'A', a2.uid); E.assign(G2, 1, 'A', b2.uid);
  E.revealAndResolve(G2);
  ok(G2.duel.results[0].units[0].atk === 2, '未传 choices 的旧调用仍按自动抉择（第 1 项 +2 攻）生效');
}

console.log(fails ? `✗ ${fails} 项失败` : '✓ 全部通过');
process.exit(fails ? 1 : 0);
