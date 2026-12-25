// tools/test-choices.js —— #7 抉择改到「战斗结算触发到效果时」由玩家当场选择
// 覆盖：结算触发暂停、本人校验、严格选项校验（数量/越界/不可重复/条件禁用）、连续多张依次暂停、
//       快照重放确定性（不重复叠加随机/资源副作用）、显式预选兼容、法术抉择、脱敏可见性。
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

function mkDuel(p0, p1, threeLanes) {
  Math.random = () => 0.5;
  const G = E.newGame({ playerCount: 2, allowEmpty: true, fReward: false, twoPlayerThreeLanes: !!threeLanes, startHp: 40 });
  E.setRace(G, 0, 'human'); E.setRace(G, 1, 'human');
  G.phase = 'prep'; G.prep = { active: 0, eventDraws: {} };
  G.players[0].hp = 40; G.players[1].hp = 40; G.players[0].gold = 10; G.players[1].gold = 10;
  G.players[0].minions = p0.map(c => E.makeInstance(typeof c === 'string' ? byName(c) : c));
  G.players[1].minions = p1.map(c => E.makeInstance(typeof c === 'string' ? byName(c) : c));
  E.startDuel(G);
  return G;
}
function basicPick(G) {
  const a = G.players[0].minions[0], b = G.players[1].minions[0];
  G.duel.picks.A = { 0: { minion: a.uid }, 1: { minion: b.uid } }; G.duel.picks.B = {};
  return { a, b };
}

console.log('· 结算触发抉择才暂停：未触发前不弹、不在派遣时预选');
{
  const c = card('x023'); // 安度因 牧师：0 +2攻 / 1 基地回4 / 2 成长
  const G = mkDuel([c], ['步兵']);
  G.players[0].minions[0].atk = 0; G.players[1].minions[0].atk = 0;
  G.players[0].hp = 30;
  const { a, b } = basicPick(G);
  ok(E.assign(G, 0, 'A', a.uid).ok && E.assign(G, 1, 'A', b.uid).ok, '派遣时不带 choice 应成功且不报错');
  ok(!G.duel.pendingChoice && G.duel.picks.A[0].choice === undefined, '派遣时不应立刻要求抉择（等结算触发）');
  const rv = E.revealAndResolve(G);
  ok(rv.ok && rv.done === false && G.duel.pendingChoice, 'revealAndResolve 触发到抉择卡时应暂停并给出 pendingChoice');
  const pc = G.duel.pendingChoice;
  ok(pc.pid === 0 && pc.kind === 'minion' && pc.cardName.includes('安度因') && pc.fieldId === 'A', 'pendingChoice 应标明归属玩家/类型/卡牌/战场');
  ok(pc.choices.length >= 3 && pc.choices.every(x => typeof x.label === 'string' && typeof x.enabled === 'boolean'), 'pendingChoice 应带全部选项文案与可用状态');
  ok(G.players[0].hp === 30 && G.duel.resolving === true, '暂停时本卡效果尚未执行（基地仍 30 血、仍在结算中）');
  ok(E.nextSub(G) === undefined && G.duel.pendingChoice, '引擎 nextSub 在抉择未完成时不推进');
  ok(A.run(E, G, 'nextSub', null, {}, { host: true }).ok === false, '主持 nextSub 也不能跳过未完成抉择');

  // 权限与合法性
  ok(E.submitBattleChoice(G, 1, [1]).ok === false, '对手不能替本人提交抉择');
  ok(A.run(E, G, 'battleChoice', 1, { choices: [1] }, { host: false }).ok === false, 'Actions 层对手提交 battleChoice 被拒绝');
  ok(E.submitBattleChoice(G, 0, [99]).ok === false, '越界索引被拒绝');
  ok(E.submitBattleChoice(G, 0, [1, 2]).ok === false, '单选给 2 项被拒绝');
  ok(E.submitBattleChoice(G, 0, []).ok === false, '空数组被拒绝');
  ok(G.duel.pendingChoice && G.players[0].hp === 30, '非法提交后仍处于原抉择暂停状态，不擅自乱选');

  // 本人提交第 2 项：回血 4（30→34）
  const sub = A.run(E, G, 'battleChoice', 0, { choices: [1] }, { host: false });
  ok(sub.ok && sub.done === true && !G.duel.pendingChoice && !G.duel.resolving, '本人提交合法选项后结算继续跑完，不残留暂停');
  ok(G.players[0].hp === 34, '选「基地回复 4 血」后 30→34，实际 ' + G.players[0].hp);
  ok(G.log.some(l => /安度因 牧师」抉择：基地回复 4 血/.test(l)), '战报记录结算中选择的选项');
  ok(!G.log.some(l => /安度因 牧师」抉择：\+2 攻击/.test(l)), '未选 +2 攻时不生效');
  ok(a.atk === 0, '未选 +2 攻时随从攻击不增加');
  ok(E.submitBattleChoice(G, 0, [0]).ok === false, '结算完成后不能再提交抉择');
}

console.log('· 显式预选兼容 / 多选 / 可重复');
{
  const c = card('x023');
  const G = mkDuel([c], ['步兵']);
  G.players[0].minions[0].atk = 0; G.players[1].minions[0].atk = 0; G.players[0].hp = 30;
  const a = G.players[0].minions[0], b = G.players[1].minions[0];
  E.assign(G, 0, 'A', a.uid, [0]); E.assign(G, 1, 'A', b.uid);
  E.revealAndResolve(G);
  ok(!G.duel.pendingChoice && G.duel.results[0].units[0].atk === 2 && G.players[0].hp === 30, '显式合法预选仍直接执行，不重复暂停');

  const c5 = card('x040');
  const G2 = mkDuel([c5], ['步兵']);
  G2.players[0].minions[0].atk = 0; G2.players[1].minions[0].atk = 0; G2.players[0].hp = 30;
  basicPick(G2);
  E.revealAndResolve(G2);
  ok(G2.duel.pendingChoice && G2.duel.pendingChoice.count === 2 && G2.duel.pendingChoice.repeat === false, '多选卡暂停时 count/repeat 正确');
  ok(E.submitBattleChoice(G2, 0, [0, 0]).ok === false, '不可重复的多选传重复索引被拒绝');
  ok(E.submitBattleChoice(G2, 0, [1, 2]).ok === true, '不可重复多选合法提交成功');
  const a2 = G2.players[0].minions[0];
  ok(a2.atk === 0 && a2.maxHp === c5.hp + 2 && G2.players[0].hp === 36, '多选选血+回血生效且未加攻，实际 ' + a2.atk + '/' + a2.maxHp + ' 基地 ' + G2.players[0].hp);

  const c6 = card('x041');
  const G3 = mkDuel([c6], ['步兵']);
  G3.players[0].minions[0].atk = 0; G3.players[1].minions[0].atk = 0; G3.players[0].hp = 30;
  basicPick(G3);
  E.revealAndResolve(G3);
  ok(E.submitBattleChoice(G3, 0, [2, 2, 2]).ok === true, '可重复三次多选提交 [2,2,2] 成功');
  ok(G3.players[0].hp === 48, '三次回血共 18（30→48），实际 ' + G3.players[0].hp);
}

console.log('· 条件不满足选项：标记 enabled=false，可用项足够时禁止误选');
{
  const c8 = card('x285'); // 阿莱克斯塔萨
  const G = mkDuel([c8], ['步兵']);
  G.players[0].hp = 40; G.players[1].hp = 10;
  basicPick(G);
  E.revealAndResolve(G);
  const pc = G.duel.pendingChoice;
  ok(pc, '阿莱克斯塔萨结算时暂停');
  ok(pc.choices.some(x => x.enabled === false), '条件未满足的选项 enabled=false');
  const enCount = pc.choices.filter(x => x.enabled !== false).length;
  if (enCount >= pc.count) {
    const badIdx = pc.choices.find(x => x.enabled === false).index;
    ok(E.submitBattleChoice(G, 0, [badIdx]).ok === false && G.duel.pendingChoice, '可用项足够时选择禁用项被拒绝且继续等待');
  }
  const en = pc.choices.filter(x => x.enabled !== false).map(x => x.index);
  const pool = en.length ? en : pc.choices.map(x => x.index);
  ok(E.submitBattleChoice(G, 0, [pool[0]]).ok === true && !G.duel.pendingChoice, '改选可用（或兜底首项）选项后完成结算');
}

console.log('· 多张抉择卡依次暂停 + 快照重放确定性（随机/资源不重复结算）');
{
  // A 场 吉安娜 + B 场 安度因（三线模式），两张抉择依次暂停
  const G = mkDuel([card('x038'), card('x023')], ['步兵', '步兵'], true);
  G.duel.picks.A = { 0: { minion: G.players[0].minions[0].uid }, 1: { minion: G.players[1].minions[0].uid } };
  G.duel.picks.B = { 0: { minion: G.players[0].minions[1].uid }, 1: { minion: G.players[1].minions[1].uid } };
  G.duel.picks.C = {};
  E.revealAndResolve(G);
  ok(G.duel.pendingChoice && G.duel.pendingChoice.fieldId === 'A' && G.duel.results.length === 0, '第一张抉择（A 场）暂停时尚无已完成战场结果');
  const firstTok = G.duel.pendingChoice.token;
  E.submitBattleChoice(G, 0, [1]); // 水元素
  ok(G.duel.pendingChoice && G.duel.pendingChoice.token !== firstTok && G.duel.pendingChoice.fieldId === 'B', '提交 A 场抉择后推进到 B 场下一张抉择再暂停，已完成 A 场结果保留 1 条');
  ok(G.duel.results.length === 1 && G.duel.results[0].field === 'A', '已完成 A 场结果可在等待下一张抉择时查看');
  E.submitBattleChoice(G, 0, [0]);
  ok(!G.duel.pendingChoice && G.duel.resolving === false && G.duel.results.length === G.duel.fields.length, '两张抉择都提交后完成整场结算');
  const ra = G.duel.results.find(r => r.field === 'A');
  ok(ra && ra.units && (ra.units[0] || Object.keys(ra.units).length) && G.players[1].hp !== undefined, '结果包含参战单位与基地伤害');

  // 确定性对照：autoChoice（首项）与逐个提交首项重放结果一致
  const G1 = mkDuel([card('x038'), card('x023')], ['步兵', '步兵'], true);
  G1.duel.picks.A = { 0: { minion: G1.players[0].minions[0].uid }, 1: { minion: G1.players[1].minions[0].uid } };
  G1.duel.picks.B = { 0: { minion: G1.players[0].minions[1].uid }, 1: { minion: G1.players[1].minions[1].uid } };
  G1.duel.picks.C = {};
  E.revealAndResolve(G1, { autoChoice: true });
  const G2 = mkDuel([card('x038'), card('x023')], ['步兵', '步兵'], true);
  G2.duel.picks.A = { 0: { minion: G2.players[0].minions[0].uid }, 1: { minion: G2.players[1].minions[0].uid } };
  G2.duel.picks.B = { 0: { minion: G2.players[0].minions[1].uid }, 1: { minion: G2.players[1].minions[1].uid } };
  G2.duel.picks.C = {};
  E.revealAndResolve(G2);
  while (G2.duel.pendingChoice) {
    const pc = G2.duel.pendingChoice;
    const en = pc.choices.filter(x => x.enabled !== false).map(x => x.index);
    const pool = en.length ? en : pc.choices.map(x => x.index);
    E.submitBattleChoice(G2, pc.pid, Array.from({ length: pc.count }, (_, i) => pool[pc.repeat ? i % pool.length : i]), { host: true });
  }
  ok(JSON.stringify(G1.duel.results) === JSON.stringify(G2.duel.results), 'autoChoice 与「逐个提交首项」确定性重放结果完全一致');
  ok(G1.players[0].gold === G2.players[0].gold && G1.players[1].hp === G2.players[1].hp, '重放不重复结算金币与基地血量');
}

console.log('· 法术抉择：结算施放到法术时暂停选择（燃烧一切）');
{
  const c430 = card('x430');
  const G = mkDuel(['步兵'], ['步兵']);
  const sp = E.makeInstance(c430); G.players[0].spells.push(sp);
  const a = G.players[0].minions[0], b = G.players[1].minions[0];
  E.assign(G, 0, 'A', a.uid); E.assign(G, 1, 'A', b.uid);
  E.cast(G, 0, 'A', sp.uid); // 不预选
  E.revealAndResolve(G);
  ok(G.duel.pendingChoice && G.duel.pendingChoice.kind === 'spell', '法术未预选时，结算施放触发处暂停并标记 kind=spell');
  ok(E.submitBattleChoice(G, 0, [1]).ok && !G.duel.pendingChoice, '提交法术抉择第 2 项后结算完成');
  ok((G.players[0].fieldAuras || []).some(x => x.kind === 'drain' && x.fieldId === 'A'), '法术抉择第 2 项（持续 -1/-1 光环）生效');
  ok(!G.players[0].perRoundGold, '未选每回合金币项则不获得');
}

console.log('· 脱敏与自动兜底');
{
  const c = card('x040');
  const G = mkDuel([c], ['步兵']);
  const a = G.players[0].minions[0], b = G.players[1].minions[0];
  E.assign(G, 0, 'A', a.uid, [1, 2]); E.assign(G, 1, 'A', b.uid);
  const v1 = A.mask(G, 1);
  ok(v1.duel.picks.A[0].choice === undefined && v1.duel.picks.A[0].hidden === true, '未揭晓时对手看不到预选 choices');
  // 另开一局不预选 → 结算暂停时 pendingChoice 对双方可见
  const Gm = mkDuel([c], ['步兵']);
  E.assign(Gm, 0, 'A', Gm.players[0].minions[0].uid); E.assign(Gm, 1, 'A', Gm.players[1].minions[0].uid);
  E.revealAndResolve(Gm);
  const vm = A.mask(Gm, 1);
  ok(vm.duel.pendingChoice && vm.duel.pendingChoice.pid === 0, '暂停时双方都能看到当前在等谁抉择（公开卡面选项）');
  E.autoResolveDuelChoices(Gm);
  ok(!Gm.duel.pendingChoice && E.autoResolveDuelChoices(G).ok && !G.duel.pendingChoice, 'autoResolveDuelChoices 兜底清空全部待决');
  const G2 = mkDuel([card('x023')], ['步兵']);
  G2.players[0].minions[0].atk = 0; G2.players[1].minions[0].atk = 0;
  basicPick(G2);
  E.revealAndResolve(G2, { autoChoice: true });
  ok(G2.duel.results[0].units[0].atk === 2 && !G2.duel.pendingChoice, 'autoChoice:true 模式按第 1 项直接结算不暂停');
}

console.log(fails ? `✗ ${fails} 项失败` : '✓ 全部通过');
process.exit(fails ? 1 : 0);
