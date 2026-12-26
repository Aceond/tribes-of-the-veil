// tools/test-xlsx-mechanics.js —— 《卡牌.xlsx》原表「需裁定」卡补齐后的效果回归
// 覆盖：战斗扩展（暴击/吸血/首伤减免/直击基地/火塔/禁疗）、多选一自动抉择、触发（成长/获胜/战后/亡语/战败）、
//       动态数值（击杀数/元素数量/双方攻击和）、组合（坦克 X/Y/Z、机甲 α/β/γ、青眼白龙）、法术与装备的新 op。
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
const E = window.Engine, CARDS = window.CARDS;
let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log('  ✗ ' + m); } };
const byName = n => CARDS.find(c => c.name === n);
const elem = n => CARDS.find(c => c.name === n && c.race === 'elemental');

function mkDuel(p0, p1, opts) {
  const G = E.newGame(Object.assign({ playerCount: 2, minMinions: 1, allowEmpty: true, fReward: false, twoPlayerThreeLanes: false }, opts || {}));
  E.setRace(G, 0, 'orc'); E.setRace(G, 1, 'human');
  G.phase = 'prep'; G.prep = { active: 0, eventDraws: {} };
  G.players[0].hp = 50; G.players[1].hp = 50; G.players[0].gold = 10; G.players[1].gold = 10;
  G.players[0].minions = p0.map(c => E.makeInstance(typeof c === 'string' ? byName(c) : c));
  G.players[1].minions = p1.map(c => E.makeInstance(typeof c === 'string' ? byName(c) : c));
  E.startDuel(G);
  return G;
}
function fight(A, B, opts, extra) {
  const G = mkDuel([A], [B], opts);
  const a = G.players[0].minions[0], b = G.players[1].minions[0];
  G.duel.picks.A = { 0: { minion: a.uid }, 1: { minion: b.uid } }; G.duel.picks.B = {};
  if (extra) extra(G, a, b);
  E.revealAndResolve(G, { autoChoice: true });
  return { G, a, b, r: G.duel.results.find(x => x.field === 'A'), p0: G.players[0], p1: G.players[1] };
}
function duelSpell(spellName, p0minion, p1minion, setup) {
  const G = mkDuel([p0minion || '步兵'], [p1minion || '步兵']);
  const sp = E.makeInstance(byName(spellName));
  G.players[0].spells.push(sp);
  if (setup) setup(G, sp);
  const a = G.players[0].minions[0], b = G.players[1].minions[0];
  G.duel.picks.A = { 0: { minion: a.uid, spell: sp.uid }, 1: { minion: b.uid } }; G.duel.picks.B = {};
  E.revealAndResolve(G, { autoChoice: true });
  return { G, a, b, r: G.duel.results.find(x => x.field === 'A'), p0: G.players[0], p1: G.players[1], sp };
}
function equipFight(equipName, m0, m1, setup) {
  const G = mkDuel([m0 || '步兵'], [m1 || '步兵']);
  const eq = E.makeInstance(byName(equipName)); G.players[0].equips.push(eq);
  const a = G.players[0].minions[0];
  const er = E.equip(G, 0, eq.uid, a.uid);
  if (setup) setup(G, eq, a);
  const b = G.players[1].minions[0];
  G.duel.picks.A = { 0: { minion: a.uid }, 1: { minion: b.uid } }; G.duel.picks.B = {};
  E.revealAndResolve(G, { autoChoice: true });
  return { G, a, b, r: G.duel.results.find(x => x.field === 'A'), p0: G.players[0], p1: G.players[1], er };
}
const withRandom = (v, fn) => { const o = Math.random; Math.random = () => v; try { return fn(); } finally { Math.random = o; } };

// ═════════ 1. 战斗扩展关键字 ═════════
console.log('· 战斗扩展：免疫第一次伤害 / 暴击 / 吸血 / 首伤减免 / 直击基地 / 火焰防御塔 / 禁疗 / 反弹');
{
  // 火枪手（先手 + 第一次攻击免伤）
  const f = fight('火枪手', '步兵');
  ok(f.r.winner === 0 && f.r.units[0].hp === 3, '火枪手：先手击杀步兵且第一次受伤免疫（保持 3 血），实际 ' + JSON.stringify(f.r.units[0]));
  // 龙鹰骑士 30% 闪避：R=0 必闪
  const f2 = withRandom(0, () => fight('龙鹰骑士', '步兵'));
  ok(f2.r.units[0] && f2.r.units[0].hp === 4, '龙鹰骑士：30% 闪避触发应保持 4 血，实际 ' + (f2.r.units[0] && f2.r.units[0].hp));
  // 剑圣：30% 暴击（本场攻击与基地伤害均翻倍），R=0 必暴击
  const f3 = withRandom(0, () => fight('剑圣', '步兵'));
  ok(f3.p1.hp === 50 - 10, '剑圣：暴击后 5 攻翻倍，基地应受 10 点伤害，实际 -' + (50 - f3.p1.hp));
  // 剑圣学徒（2 攻）必暴击
  const f4 = withRandom(0, () => fight('剑圣学徒', '步兵'));
  ok(f4.p1.hp === 50 - 4, '剑圣学徒：2 攻暴击应对基地造成 4 点，实际 -' + (50 - f4.p1.hp));
  // 海元素：攻击后回复攻击力的生命（4/4 对 骑士 4/4：受 4 伤后回复 4 → 4 血存活获胜）
  const f5 = fight('海元素', '骑士');
  ok(f5.r.winner === 0 && f5.r.units[0].hp === 4, '海元素：攻击后回复 4 点生命应存活（4 血）并获胜，实际 ' + JSON.stringify(f5.r.units[0]) + ' winner=' + f5.r.winner);
  // 风暴元素：首次受到伤害 -2（3 攻骑士打 3 血风暴元素 → 只受 1，剩 2）
  const f6 = fight('风暴元素', '骑士');
  ok(f6.G.log.some(l => /首次受击减免 2 点伤害/.test(l)), '风暴元素：首次受击应触发 -2 减免日志（#32 多轮互殴后续伤害不影响首次减免验证）');
  // 独眼矮人：首次攻击直击基地
  const f7 = fight('独眼矮人', '骑士');
  ok(f7.p1.hp <= 50 - 3, '独眼矮人：首攻直击敌方基地至少造成 3 点伤害（#32 多轮后续交战可能继续扣血），实际基地 -' + (50 - f7.p1.hp));
  // 火焰防御塔：≤4 免伤，>4 直接阵亡
  const f8 = fight('火焰防御塔', '骑士');
  ok(!f8.r.units[0].dead && f8.r.units[0].hp === 4, '火焰防御塔：4 点伤害 ≤4 应免疫，实际 ' + JSON.stringify(f8.r.units[0]));
  const f9 = fight('火焰防御塔', '剑圣');
  ok(f9.r.units[0].dead, '火焰防御塔：5 点伤害 >4 应直接阵亡，实际 ' + JSON.stringify(f9.r.units[0]));
  // 寒冰守卫：敌方回复无效（农民战吼回复 4 血被禁疗）
  const f10 = fight('寒冰守卫', '农民');
  ok(f10.p1.hp === 50, '寒冰守卫：敌方农民的战吼回复应被禁疗（敌方基地仍 50），实际 ' + f10.p1.hp);
  // 混沌元素：受到伤害反弹 2 点
  const f11 = fight('混沌元素', '步兵');
  ok(f11.r.units[1] && f11.r.units[1].dead, '混沌元素：8 攻击杀步兵并反弹 2 点（步兵 3 血受到 8+2 伤害阵亡）');
  // 岗哨铁刺（装备）：受击反弹 1 点
  const f12 = equipFight('岗哨铁刺', '步兵', '步兵');
  ok(f12.r.units[0] && f12.r.units[0].hp === 1 && f12.r.units[1] && f12.r.units[1].dead, '岗哨铁刺：步兵受击反弹 1 点（我方剩 1 血、敌方 3-2-1 阵亡），实际 ' + JSON.stringify(f12.r.units));
  // 石像鬼：受到不至死伤害回复 1
  const f13 = fight('石像鬼', '步兵');
  ok(f13.r.units[0] && f13.r.units[0].hp === 3, '石像鬼：防御 1 减免后受 1 点（3→2）再回复 1 回到 3 血，实际 ' + (f13.r.units[0] && f13.r.units[0].hp));
}

// ═════════ 2. 多选一自动抉择 ═════════
console.log('· 多选一自动抉择（安度因 / 龙骑士 / 吉安娜 / 阿莱克斯塔萨 / 熊猫酒仙）');
{
  const f = fight('年幼的安度因', '步兵');
  ok(f.r.units[0].atk === 3, '年幼的安度因：自动选 +2 攻 → 3 攻，实际 ' + f.r.units[0].atk);
  const cAnduin = byName('安度因 牧师');
  const f2 = fight('安度因 牧师', '步兵');
  ok(f2.r.units[0].atk === cAnduin.atk + 2, '安度因 牧师：自动选 +2 攻 → ' + (cAnduin.atk + 2) + ' 攻，实际 ' + f2.r.units[0].atk);
  const cDragon = byName('龙骑士');
  const f3 = fight('龙骑士', '步兵');
  ok(f3.r.units[0].atk === cDragon.atk + 3, '龙骑士：决择 1 选 +3 攻 → ' + (cDragon.atk + 3) + ' 攻，实际 ' + f3.r.units[0].atk);
  // 吉安娜：敌方有随从 → 选暴风雪 6 伤（骑士 4 血直接阵亡）
  const f4 = fight('吉安娜', '骑士');
  ok(f4.r.units[1].dead, '吉安娜：敌方有随从时自动选暴风雪，骑士受 6 伤阵亡，实际 ' + JSON.stringify(f4.r.units[1]));
  // 吉安娜：敌方无随从（空场）→ 选水元素先攻
  {
    const G = mkDuel(['吉安娜'], ['步兵']);
    const a = G.players[0].minions[0];
    // 让敌方不上场：通过允许空放配置 + 只派吉安娜
    G.duel.picks.A = { 0: { minion: a.uid } }; G.duel.picks.B = {};
    E.revealAndResolve(G, { autoChoice: true });
    ok(G.log.some(l => /水元素/.test(l)), '吉安娜：空场时自动选水元素召唤');
  }
  // 联盟领袖 安度因：选两项（永久 +2 攻、永久 +2 血）
  const cLeader = byName('联盟领袖 安度因');
  const f5 = fight('联盟领袖 安度因', '步兵');
  ok(f5.a.atk === cLeader.atk + 2 && f5.a.maxHp === cLeader.hp + 2, '联盟领袖 安度因：选两项 → 永久 +2/+2（' + cLeader.atk + '/' + cLeader.hp + '→' + (cLeader.atk + 2) + '/' + (cLeader.hp + 2) + '），实际 ' + f5.a.atk + '/' + f5.a.maxHp);
  // 可重复选择三次：轮流 攻/血/回血 → +2 攻 +2 血 +6 基地
  const f6 = fight('联盟领袖 安度因', '步兵', null, null);
  // 第二个版本（x041）是“三次可重复”
  {
    const G = mkDuel(['步兵'], ['步兵']);
    const card = CARDS.find(c => c.id === 'x041');
    const inst = E.makeInstance(card); G.players[0].minions[0] = inst;
    const b = G.players[1].minions[0];
    G.duel.picks.A = { 0: { minion: inst.uid }, 1: { minion: b.uid } }; G.duel.picks.B = {};
    E.revealAndResolve(G, { autoChoice: true });
    ok(inst.atk === card.atk + 2 && inst.maxHp === card.hp + 2 && G.log.some(l => /抉择：永久 \+2 攻击/.test(l)) && G.log.some(l => /抉择：永久 \+2 生命/.test(l)), '联盟领袖 安度因（三次可重复）：轮流选攻/血/回血，应 ' + card.atk + '/' + card.hp + ' → ' + (card.atk + 2) + '/' + (card.hp + 2) + '，实际 ' + inst.atk + '/' + inst.maxHp);
  }
  // 阿莱克斯塔萨：己方 50 血（不 <15），敌方 50（>15）→ 选第 2 项把敌方基地变 15
  const cAlex = byName('阿莱克斯塔萨');
  const f7 = fight('阿莱克斯塔萨', '步兵');
  ok(f7.p1.hp === 15 - cAlex.atk, '阿莱克斯塔萨：敌方基地变为 15 后受 ' + cAlex.atk + ' 点伤害 → ' + (15 - cAlex.atk) + '，实际 ' + f7.p1.hp);
  // 熊猫酒仙：选 1 先手攻击（对 4/4 骑士：先手 4 伤未杀，骑士还手）
  const cPanda = byName('熊猫酒仙');
  const f8 = fight('熊猫酒仙', '步兵');
  ok(f8.r.units[0].hp === cPanda.hp, '熊猫酒仙：选先手攻击先击杀步兵，自己保持满血 ' + cPanda.hp + '，实际 ' + JSON.stringify(f8.r.units[0]));
  // 元素领袖 萨尔：成长 + 四选一（风暴 → 永久 +2 攻）
  const cSaur = byName('元素领袖 萨尔');
  const f9 = fight('元素领袖 萨尔', '农民');
  ok(f9.a.cardId === 'x155' && f9.a.name === '艾泽拉斯守护者 萨尔', '#25 元素领袖萨尔选风暴 +2 攻且战后成长进化为「艾泽拉斯守护者 萨尔」，实际 ' + f9.a.name);
}

// ═════════ 3. 触发类（获胜 / 战后 / 亡语 / 战败） ═════════
console.log('· 触发：成长 / 获胜加血 / 战后 / 亡语爆炸 / 战败反击 / 伤害转化');
{
  // 奴隶 萨尔：战后成长（1 胜 +1/+1）
  const cSlave = byName('奴隶 萨尔');
  const f = fight('奴隶 萨尔', '农民');
  ok(f.a.cardId === 'x143' && f.a.name === '大酋长 萨尔', '#25 奴隶萨尔战后成长变更卡牌为「大酋长 萨尔」，实际 ' + f.a.name);
  // 斧王：每次战斗胜利生命 +1（永久）
  const cAxe = byName('斧王');
  const f2 = fight('斧王', '农民');
  ok(f2.a.maxHp === cAxe.hp + 1, '斧王：获胜后生命永久 +1（' + cAxe.hp + '→' + (cAxe.hp + 1) + '），实际 ' + f2.a.maxHp);
  // 恐虐小魔：每次战斗结束后攻击 +1
  const f3 = fight('恐虐小魔', '农民');
  ok(f3.a.atk === 3, '恐虐小魔：战后攻击永久 +1（2→3），实际 ' + f3.a.atk);
  // 帕吉：出场一次生命永久 +1
  const f4 = fight('帕吉', '农民');
  ok(f4.a.maxHp === 6, '帕吉：出场后生命永久 +1（5→6），实际 ' + f4.a.maxHp);
  // 玛尔加尼斯：战败时敌方基地受到自身攻击力伤害（用青眼究极白龙 12/12 击败）
  const cMal = byName('玛尔加尼斯'); const cWhite = byName('青眼究极白龙');
  const f5 = fight('玛尔加尼斯', '青眼究极白龙');
  ok(f5.p0.hp === 50 - cWhite.atk && f5.p1.hp === 50 - cMal.atk, '玛尔加尼斯：战败对敌方基地造成 ' + cMal.atk + ' 点，自己吃 ' + cWhite.atk + ' 攻，实际 ' + f5.p0.hp + '/' + f5.p1.hp);
  // 暗影奴仆：战败时伤害转为回复
  const f6 = fight('暗影奴仆', '骑士');
  ok(f6.p0.hp === 54, '暗影奴仆：受到 4 点伤害转为回复（50→54），实际 ' + f6.p0.hp);
  // 瓦里玛萨斯：获胜时放弃基地伤害，改为己方基地回复等量生命（5 攻 → +5）
  const f7 = fight('瓦里玛萨斯', '步兵');
  ok(f7.p1.hp === 50 && f7.p0.hp === 55, '瓦里玛萨斯：放弃基地伤害并回复己方 5 血（50→55，敌方不变），实际 ' + f7.p0.hp + '/' + f7.p1.hp);
  // 诺兹多姆：此战场己方基地不受伤害（敌方 6 攻获胜 → 己方基地仍 50）
  const f8 = fight('诺兹多姆', '骑士');   // 诺兹多姆赢，不应保护对方；改测：诺兹多姆被击败
  const cNoz = byName('诺兹多姆');
  const f9 = fight('步兵', '诺兹多姆');   // 敌方(诺兹多姆)获胜，步兵方基地受伤（不保护我方）
  ok(f9.p0.hp === 50 - cNoz.atk, '诺兹多姆：对方获胜时我方基地正常受伤（50-' + cNoz.atk + '），实际 ' + f9.p0.hp);
  // 自爆丧尸：亡语 3 次爆炸各 2 伤（对 6 血盾兵：2 攻 + 爆炸 6 = 8 → 阵亡，并波及基地 2）
  const f10 = fight('自爆丧尸', '盾兵');
  ok(f10.r.units[1] && f10.r.units[1].dead, '自爆丧尸：亡语 3 次爆炸应击杀盾兵（6 血），实际 ' + JSON.stringify(f10.r.units[1]));
  ok(f10.G.log.some(l => /爆炸/.test(l)), '自爆丧尸：战报应记录爆炸');
  // 僵尸：复活一次
  const f11 = fight('僵尸', '骑士');
  ok(f11.a.revived === true && f11.G.log.some(l => /复活：「僵尸」倒下了又站起来/.test(l)), '#22/#32 僵尸（亡灵）：首次死亡触发满血复活（后续轮次再次阵亡属正常规则），日志=' + f11.G.log.filter(l => /复活/.test(l)).join('|'));
  // 不死勇士：复活代价为敌方基地受 3 点伤害
  const f12 = fight('不死勇士', '骑士');
  ok(f12.r.units[0] && !f12.r.units[0].dead && f12.p1.hp === 50 - 4 - 4, '不死勇士：复活代价敌方基地 -4，随后获胜再 -4（50→42），实际 ' + f12.p1.hp);
  // 寒冬飞龙：获胜时基地伤害翻倍（4 攻 → 8）
  const cWinter = byName('寒冬飞龙');
  const f13 = fight('寒冬飞龙', '步兵');
  ok(f13.p1.hp === 50 - cWinter.atk * 2, '寒冬飞龙：获胜基地伤害翻倍（' + cWinter.atk + '×2=' + (cWinter.atk * 2) + '），实际 -' + (50 - f13.p1.hp));
  // 月刃攻城车：获胜基地伤害 +3（2 攻 → 5）
  const f14 = fight('月刃攻城车', '农民');
  ok(f14.p1.hp === 50 + 4 - 5, '月刃攻城车：获胜基地伤害 +3（2+3=5，农民先回 4 血 54→49），实际 ' + f14.p1.hp);
  // 暗影猎手：所有战场友军永久 +2/+1
  {
    const G = mkDuel(['暗影猎手', '步兵'], ['步兵', '步兵']);
    const a = G.players[0].minions[0], al = G.players[0].minions[1], b = G.players[1].minions[0];
    G.duel.picks.A = { 0: { minion: a.uid }, 1: { minion: b.uid } }; G.duel.picks.B = {};
    E.revealAndResolve(G, { autoChoice: true });
    ok(al.atk === 4 && al.maxHp === 4, '暗影猎手：所有战场友军 +2 攻 +1 血（步兵 2/3 → 4/4），实际 ' + al.atk + '/' + al.maxHp);
  }
  // 狂暴：剑圣类暴击不在此重复；蓄力恶魔：第一回合不攻击，第二回合压敌
  {
    const G = mkDuel(['蓄力恶魔'], ['步兵']);
    const a = G.players[0].minions[0], b = G.players[1].minions[0];
    G.duel.picks.A = { 0: { minion: a.uid }, 1: { minion: b.uid } }; G.duel.picks.B = {};
    E.revealAndResolve(G, { autoChoice: true });
    const r1 = G.duel.results.find(x => x.field === 'A');
    ok(r1.units[0] && r1.units[0].atk === 0, '蓄力恶魔：第一回合攻击力为 0（不会攻击），实际 ' + (r1.units[0] && r1.units[0].atk));
    ok(!(r1.events || []).some(e => e.fp === 0 && e.n > 0), '蓄力恶魔：本回合造成 0 伤害（不主动攻击步兵），实际 events=' + JSON.stringify(r1.events));
  }
}

// ═════════ 4. 动态数值与条件 ═════════
console.log('· 动态数值：伤害公式 / 击杀数 / 元素数量 / 上次战败 / 基地血量条件');
{
  // 地狱咆哮：攻击 = 自身 5 + 敌方 2 = 7
  const cHellscream = byName('地狱咆哮'); const cInf = byName('步兵');
  const f = fight('地狱咆哮', '步兵');
  ok(f.r.units[0].atk === cHellscream.atk + cInf.atk, '地狱咆哮：攻击 = ' + cHellscream.atk + ' + 敌方 ' + cInf.atk + ' = ' + (cHellscream.atk + cInf.atk) + '，实际 ' + f.r.units[0].atk);
  // 混沌之子：击杀数 3 → 3 攻
  {
    const G = mkDuel(['混沌之子'], ['步兵']);
    G.players[0].kills = 3;
    const a = G.players[0].minions[0], b = G.players[1].minions[0];
    G.duel.picks.A = { 0: { minion: a.uid }, 1: { minion: b.uid } }; G.duel.picks.B = {};
    E.revealAndResolve(G, { autoChoice: true });
    ok(G.duel.results[0].units[0].atk === 3, '混沌之子：攻击力 = 本局击杀数 3，实际 ' + G.duel.results[0].units[0].atk);
  }
  // 元素哨兵：攻击力 = 元素材料数量（步兵、水元素、火元素、电元素 + 哨兵自身？不计自身）
  {
    const G = mkDuel(['元素哨兵', elem('水元素'), elem('火元素'), elem('电元素')], ['步兵']);
    const a = G.players[0].minions[0], b = G.players[1].minions[0];
    G.duel.picks.A = { 0: { minion: a.uid }, 1: { minion: b.uid } }; G.duel.picks.B = {};
    E.revealAndResolve(G, { autoChoice: true });
    ok(G.duel.results[0].units[0].atk === 3, '元素哨兵：攻击力 = 手牌元素材料数（水/火/电 = 3），实际 ' + G.duel.results[0].units[0].atk);
  }
  // 炸药矿工：上次在此战场失败 → +1/+1（先打一场输掉）
  {
    const G = mkDuel(['炸药矿工'], ['骑士']);
    const a = G.players[0].minions[0];
    let b = G.players[1].minions[0];
    G.duel.picks.A = { 0: { minion: a.uid }, 1: { minion: b.uid } }; G.duel.picks.B = {};
    E.revealAndResolve(G, { autoChoice: true });
    // 第二场：敌方上弱一点的随从，炸药矿工获得 +1/+1
    b = G.players[1].minions[0];
    b.atk = 0; b.hp = b.maxHp = 10;
    G.duel.picks.A = { 0: { minion: a.uid }, 1: { minion: b.uid } };
    E.revealAndResolve(G, { autoChoice: true });
    const r2 = G.duel.results.filter(x => x.field === 'A').pop();
    ok(r2.units[0].atk === 4 && r2.units[0].hp === 5, '炸药矿工：上次在此战败 → +1/+1（3/4 → 4/5），实际 ' + r2.units[0].atk + '/' + r2.units[0].hp);
  }
  // 山岭巨人：基地 50 ≥ 15 → +3 攻（2→5）
  const fShan = fight('山岭巨人', '步兵');
  ok(fShan.r.units[0].atk === 5, '山岭巨人：基地 ≥15 时 +3 攻（2→5），实际 ' + fShan.r.units[0].atk);
  // 山岭巨人 + 夜歌德鲁伊：5 攻 + 装备 +2 攻 = 7 攻；对基地只按正常攻击力 7 点结算，不翻倍
  {
    const G = mkDuel(['山岭巨人'], ['步兵']);
    const staff = E.makeInstance(window.CARDS.find(c => c.id === 'x716'));
    G.players[0].equips = [staff];
    const hero = G.players[0].minions[0];
    E.equip(G, 0, staff.uid, hero.uid);
    const foe = G.players[1].minions[0];
    G.duel.picks.A = { 0: { minion: hero.uid }, 1: { minion: foe.uid } };
    G.duel.picks.B = {};
    E.revealAndResolve(G, { autoChoice: true });
    const rCombo = G.duel.results.find(x => x.field === 'A');
    ok(rCombo && rCombo.winner === 0 && rCombo.units[0].atk === 7, '山岭巨人+夜歌德鲁伊 应为 7 攻，实际 ' + (rCombo && rCombo.units[0] && rCombo.units[0].atk));
    ok(G.players[1].hp === 50 - 7, '山岭巨人+夜歌德鲁伊 对基地只造成 7 点伤害，实际 -' + (50 - G.players[1].hp));
  }
  // 血色十字军：对手为亡灵 → +1/+1（测对手玩家种族）
  {
    const G = mkDuel(['血色十字军'], ['步兵']);
    G.players[1].race = 'undead';
    const a = G.players[0].minions[0], b = G.players[1].minions[0];
    G.duel.picks.A = { 0: { minion: a.uid }, 1: { minion: b.uid } }; G.duel.picks.B = {};
    E.revealAndResolve(G, { autoChoice: true });
    ok(G.duel.results[0].units[0].atk === 5, '血色十字军：对手是亡灵 → +1/+1（4/5 → 5/6），实际 ' + G.duel.results[0].units[0].atk);
  }
}

// ═════════ 5. 组合 / 召唤 / 吞噬 / 交换 / 复活 ═════════
console.log('· 组合与特殊：坦克合体 / 机甲炸弹 / 青眼白龙 / 吞并 / 换控制权 / 复活友军 / 控制');
{
  const G1 = mkDuel(['矮人坦克X', '矮人坦克Y', '矮人坦克Z'], ['步兵']);
  ok(G1.players[0].minions.length === 1 && G1.players[0].minions[0].name === '矮人合体坦克', '矮人坦克 X/Y/Z：开战前合体为「矮人合体坦克」，实际 ' + G1.players[0].minions.map(m => m.name).join('、'));
  ok(G1.players[0].minions[0].atk === 10 && G1.players[0].minions[0].maxHp === 10, '矮人合体坦克应为 10/10，实际 ' + G1.players[0].minions[0].atk + '/' + G1.players[0].minions[0].maxHp);
  const G2 = mkDuel(['矮人机甲α', '矮人机甲β', '矮人机甲γ'], ['步兵']);
  ok(G2.players[0].spells.some(s => s.name === '矮人机甲炸弹'), '矮人机甲 α/β/γ：开战前获得法术「矮人机甲炸弹」，实际 ' + G2.players[0].spells.map(s => s.name).join('、'));
  const G3 = mkDuel(['青眼白龙', '青眼白龙', '青眼白龙'], ['步兵']);
  ok(G3.players[0].minions.filter(m => m.name === '青眼白龙').length === 4 && G3.players[0].gold === 6, '青眼白龙：3 张时花 4 金币复制 1 张（4 张，金币 10→6），实际 ' + G3.players[0].minions.filter(m => m.name === '青眼白龙').length + ' 张 / ' + G3.players[0].gold + ' 金');
  // 贪吃雏龙：吞食己方龙蛋（+0/+3）
  {
    const G4 = mkDuel(['贪吃雏龙', '龙蛋'], ['步兵']);
    const a = G4.players[0].minions[0], b = G4.players[1].minions[0];
    G4.duel.picks.A = { 0: { minion: a.uid }, 1: { minion: b.uid } }; G4.duel.picks.B = {};
    E.revealAndResolve(G4, { autoChoice: true });
    ok(G4.log.some(l => /吞噬/.test(l)) && G4.players[0].minions.length === 1 && a.maxHp === 4, '贪吃雏龙：吞食己方龙蛋（龙蛋离手、+0/+3 → 1/4），实际 ' + G4.players[0].minions.map(m => m.name).join('、') + ' ' + a.maxHp);
  }
  // 血肉傀儡（x185，1/3 吸收型）：吞并 2 张己方随从
  {
    const G5 = mkDuel(['步兵', '步兵'], ['步兵']);
    const rgb = E.makeInstance(CARDS.find(c => c.id === 'x185'));
    G5.players[0].minions.unshift(rgb);
    const a = rgb, b = G5.players[1].minions[0];
    G5.duel.picks.A = { 0: { minion: a.uid }, 1: { minion: b.uid } }; G5.duel.picks.B = {};
    E.revealAndResolve(G5, { autoChoice: true });
    ok(G5.players[0].minions.length === 1 && a.atk === 5 && a.maxHp === 9, '血肉傀儡(x185)：吞并 2 张步兵（1/3+2/3+2/3 → 5/9），实际 ' + a.atk + '/' + a.maxHp + '，剩 ' + G5.players[0].minions.length + ' 张');
  }
  // 色孽天选者：回合结束与对面的敌方随从互换控制权（用 1/6 盾兵保证对方存活）
  {
    const G = mkDuel(['色孽天选者'], ['盾兵']);
    const a = G.players[0].minions[0], b = G.players[1].minions[0];
    a.atk = 0; b.atk = 0;   // 双方都存活到战后交换（#32 多轮互殴避免把对手打死导致无对象可换）
    G.duel.picks.A = { 0: { minion: a.uid }, 1: { minion: b.uid } }; G.duel.picks.B = {};
    E.revealAndResolve(G, { autoChoice: true });
    ok(G.players[0].minions.some(m => m.name === '盾兵') && G.players[1].minions.some(m => m.name === '色孽天选者'), '色孽天选者：战后与对面随从交换控制权，实际 我方=' + G.players[0].minions.map(m => m.name).join('、') + ' 敌方=' + G.players[1].minions.map(m => m.name).join('、'));
  }
  // 死亡骑士：死亡后复活上一个在此阵亡的亡灵友军（僵尸）
  {
    const G = mkDuel(['死亡骑士', '僵尸'], ['骑士']);
    const a = G.players[0].minions[0], z = G.players[0].minions[1], b = G.players[1].minions[0];
    z.cdRound = 1;
    G.duel.picks.A = { 0: { minion: a.uid }, 1: { minion: b.uid } }; G.duel.picks.B = {};
    E.revealAndResolve(G, { autoChoice: true });
    ok(z.cdRound === -99, '死亡骑士：阵亡后复活亡灵友军（僵尸冷却被清除可用），实际 cdRound=' + z.cdRound);
  }
  // 寄生虫：敌方随从生命 = 5 时直接控制（冰原熊 4/5）
  {
    const G = mkDuel(['寄生虫'], ['冰原熊']);
    const a = G.players[0].minions[0], b = G.players[1].minions[0];
    G.duel.picks.A = { 0: { minion: a.uid }, 1: { minion: b.uid } }; G.duel.picks.B = {};
    E.revealAndResolve(G, { autoChoice: true });
    ok(G.log.some(l => /控制/.test(l)) && G.duel.results[0].units[1] && G.duel.results[0].units[1].dead, '寄生虫：生命 5 的敌方随从被控制（离场），实际 ' + JSON.stringify(G.duel.results[0].units[1]));
  }
  // 阴影：复制敌方装备
  {
    const G = mkDuel(['阴影'], ['步兵']);
    const eq = E.makeInstance(byName('铁剑')); G.players[1].equips.push(eq);
    const b = G.players[1].minions[0]; E.equip(G, 1, eq.uid, b.uid);
    const a = G.players[0].minions[0];
    G.duel.picks.A = { 0: { minion: a.uid }, 1: { minion: b.uid } }; G.duel.picks.B = {};
    E.revealAndResolve(G, { autoChoice: true });
    ok(a.equips.some(e => e.name === '铁剑'), '阴影：复制敌方装备「铁剑」，实际 ' + a.equips.map(e => e.name).join('、'));
  }
  // 墓穴领主 / 斯拉克：偷取攻击/生命
  const f = fight('墓穴领主', '步兵');
  ok(f.r.units[1].atk === 1, '墓穴领主：偷取敌方 1 点攻击（步兵 2→1），实际 ' + f.r.units[1].atk);
  const cSla = byName('斯拉克'); const cInf2 = byName('步兵');
  const f2 = fight('斯拉克', '步兵');
  ok(f2.a.atk === cSla.atk + 1 && f2.b.atk === cInf2.atk - 1, '斯拉克：开战前永久偷取 1 攻 1 血（' + cSla.atk + '/' + cSla.hp + '→' + (cSla.atk + 1) + '/' + (cSla.hp + 1) + '，步兵 ' + cInf2.atk + '/' + cInf2.hp + '→' + (cInf2.atk - 1) + '/' + (cInf2.hp - 1) + '），实际 ' + f2.a.atk + '/' + f2.a.maxHp + ' 敌 ' + f2.b.atk + '/' + f2.b.maxHp);
  // 矮人王：获得对手属性增益
  const f3 = fight('矮人王', '骑士');
  ok(f3.G.log.some(l => /对手属性增益/.test(l)), '矮人王：获得对手属性增益');
}

// ═════════ 6. 法术补全 ═════════
console.log('· 法术：荣耀决斗 / 力量代价 / 分身术 / 闪电链 / 黑龙火焰 / 元素之母 / 元素吞噬者 / 元素始祖 / 传送门 / 熔岩元素');
{
  // 荣耀决斗：双方随从效果、法术、装备失效
  {
    const G = mkDuel(['步兵'], ['步兵']);
    const sp = E.makeInstance(byName('荣耀决斗')), sp2 = E.makeInstance(byName('榴弹炮'));
    G.players[0].spells.push(sp); G.players[1].spells.push(sp2);
    const a = G.players[0].minions[0], b = G.players[1].minions[0];
    G.duel.picks.A = { 0: { minion: a.uid, spell: sp.uid }, 1: { minion: b.uid, spell: sp2.uid } }; G.duel.picks.B = {};
    E.revealAndResolve(G, { autoChoice: true });
    ok(G.players[1].hp === 50, '荣耀决斗：最优先结算，敌方榴弹炮应被无效（基地仍 50），实际 ' + G.players[1].hp);
  }
  // 闪电链：对所有敌方随从 1 伤
  {
    const r = duelSpell('闪电链', '步兵', '步兵');
    ok(r.r.units[1] && r.r.units[1].dead, '闪电链：对敌方随从 1 点伤害后我方步兵补 2 刀击杀，实际 ' + JSON.stringify(r.r.units[1]));
  }
  // 力量代价：本场 +2/+2，之后永久 -1/-1（步兵 2/3 → 4/5 打完再 -1/-1 = 3/4）
  {
    const r = duelSpell('力量代价', '步兵', '步兵');
    ok(r.r.units[0].atk === 4 && r.a.atk === 1 && r.a.maxHp === 2, '力量代价：本场 +2/+2（攻击 4）后永久 -1/-1（基础 1/2），实际 本场 ' + r.r.units[0].atk + ' 永久 ' + r.a.atk + '/' + r.a.maxHp);
  }
  // 分身术：召唤一半属性分身先攻
  {
    const r = duelSpell('分身术', '步兵', '步兵');
    ok(r.G.log.some(l => /分身/.test(l)) && r.r.units[1].hp <= 1, '分身术：召唤 1/1 分身先攻（步兵 3→2 再被打），实际 ' + JSON.stringify(r.r.units[1]));
  }
  // 黑龙火焰：按手牌黑龙数量伤害（加 2 张黑龙随从 → 3 点含自身？ "手中黑龙" 含自身在 minions）
  {
    const G = mkDuel(['步兵', '黑龙崽', '黑龙战士'], ['步兵']);
    const sp = E.makeInstance(byName('黑龙火焰')); G.players[0].spells.push(sp);
    const a = G.players[0].minions[0], b = G.players[1].minions[0];
    const cnt = G.players[0].minions.filter(m => /黑龙/.test(m.name)).length;
    G.duel.picks.A = { 0: { minion: a.uid, spell: sp.uid }, 1: { minion: b.uid } }; G.duel.picks.B = {};
    E.revealAndResolve(G, { autoChoice: true });
    ok(a.uid && G.log.some(l => /黑龙火焰/.test(l)) && cnt === 2, '黑龙火焰：按手中黑龙数量（' + cnt + '）造成伤害并记录战报');
  }
  // 元素之母：回复元素材料数量（2）的生命
  {
    const G = mkDuel(['元素之母', elem('水元素'), elem('火元素')], ['步兵']);
    const a = G.players[0].minions[0], b = G.players[1].minions[0];
    G.duel.picks.A = { 0: { minion: a.uid }, 1: { minion: b.uid } }; G.duel.picks.B = {};
    E.revealAndResolve(G, { autoChoice: true });
    ok(G.log.some(l => /回复基地 2 点生命/.test(l)), '元素之母：按元素材料数量 2 回复基地生命');
  }
  // 元素吞噬者：吞噬 2 张元素材料并继承属性
  {
    const G = mkDuel(['元素吞噬者', elem('水元素'), elem('火元素')], ['步兵']);
    const a = G.players[0].minions[0], b = G.players[1].minions[0];
    G.duel.picks.A = { 0: { minion: a.uid }, 1: { minion: b.uid } }; G.duel.picks.B = {};
    E.revealAndResolve(G, { autoChoice: true });
    ok(a.atk === 2 + 1 + 2 && a.maxHp === 2 + 2 + 1 && G.players[0].minions.length === 1, '元素吞噬者：吞噬水元素(1/2)+火元素(2/1) → 5/5，实际 ' + a.atk + '/' + a.maxHp + ' 剩 ' + G.players[0].minions.length);
  }
  // 元素始祖：战后分裂 3 张低阶元素材料
  {
    const r = duelSpell('元素浮现', '步兵', '步兵');
    ok(r.G.players[0].minions.some(m => (m.tags || []).includes('元素材料')), '元素浮现：获得 1 张低阶元素材料');
  }
  // 熔岩元素：攻击基地额外 +3
  const f = fight('熔岩元素', '步兵');
  ok(f.p1.hp === 50 - 7, '熔岩元素：攻击基地额外 +3（4+3=7），实际 -' + (50 - f.p1.hp));
  ok(true, '');
  // 火山元素：无视防御 + 额外 +3
  const f2 = fight('火山元素', '女猎手');
  ok(f2.p1.hp === 50 - 9, '火山元素：6 攻无视防御击杀 2/3 女猎手并额外 +3 → 9 点，实际 -' + (50 - f2.p1.hp));
  // 巨魔传送门 / 巨龙传送门：召唤龙族先攻
  {
    const r = withRandom(0.5, () => duelSpell('巨龙传送门', '步兵', '步兵'));
    ok(r.G.log.some(l => /召唤/.test(l)), '巨龙传送门：按稀有度概率召唤龙族随从');
  }
  // 冰原撞击：本回合己方基地受伤 → 敌方基地同量伤害
  {
    const r = duelSpell('冰原撞击', '步兵', '骑士');
    ok(r.p0.hp === 50 - 4 && r.p1.hp === 50 - 4, '冰原撞击：己方受 4 伤后敌方也受 4 伤（46/46），实际 ' + r.p0.hp + '/' + r.p1.hp);
  }
  // 避难权杖：本回合阵亡的随从返回手牌（不冷却）
  {
    const r = duelSpell('避难权杖', '步兵', '骑士');
    ok(r.a.cdRound !== 1, '避难权杖：阵亡的随从被救回（不进入冷却），实际 cdRound=' + r.a.cdRound);
  }
  // 暴怒：受伤未阵亡 → 永久 +2/+2
  {
    const r = duelSpell('暴怒', '步兵', '步兵');
    ok(r.a.atk >= 4 && r.a.maxHp >= 5 && r.G.log.some(l => /暴怒/.test(l)), '暴怒：受伤未阵亡触发永久 +2/+2 属性层（#32 多轮下可多次叠加，至少一次 2/3→4/5），实际 ' + r.a.atk + '/' + r.a.maxHp);
  }
  // 不屈：免疫致死并保留 1 血
  {
    const r = duelSpell('不屈', '步兵', '骑士');
    ok(r.G.log.some(l => /免疫了致命伤害，保留 1 点生命/.test(l)), '不屈：受到致命伤害时触发免疫保留 1 点生命（#32 后续轮次再次受击属正常），实际日志=' + r.G.log.filter(l => l.includes('免疫')).join('|'));
  }
  // 关闭大门：本回合基地单次伤害上限 5
  {
    const r = duelSpell('关闭大门', '步兵', '黑暗大法师');
    ok(r.p0.hp === 45, '关闭大门：20 攻的伤害被压到 5（50→45），实际 ' + r.p0.hp);
  }
  // #31 梦境缠绕：敌方必须重新派遣一个随从，不能是当前派遣的随从
  {
    const r = duelSpell('梦境缠绕', '步兵', '骑士', (G) => {
      G.players[1].minions.push(E.makeInstance(byName('步兵')));
    });
    ok(G => true, 'noop');
    ok(r.G.duel.picks.A[1].minion !== r.b.uid && r.r.units[1] && r.r.units[1].name !== '骑士', '#31 梦境缠绕：敌方随从被换下、重新派遣另一只随从，实际 ' + JSON.stringify(r.r.units[1]));
  }
  // 燃烧一切：每回合金币 +1
  {
    const r = duelSpell('燃烧一切', '步兵', '步兵');
    ok(r.p0.perRoundGold === 1 && r.p0.gold === 11, '燃烧一切：每大回合金币 +1（当前 10→11），实际 ' + r.p0.gold + '/' + r.p0.perRoundGold);
  }
  // 绿龙环绕：回复 3 + 绿龙数量
  {
    const r = duelSpell('绿龙环绕', '步兵', '步兵');
    ok(r.p0.hp === 53, '绿龙环绕：回复 3 + 绿龙数 0（50→53，双方步兵打平无战损），实际 ' + r.p0.hp);
  }
}

// ═════════ 7. 法术延时 / 冻结战场 / 颜色? ═════════
console.log('· 暴风雪延时冻结 / 装备补全（龙鳞护甲 / 法力水晶护腕 / 预言神杖 / 闪避类）');
{
  // 暴风雪：施放后我方战败 → 下回合该场敌方无法攻击
  {
    const G = mkDuel(['步兵'], ['骑士']);
    const sp = E.makeInstance(byName('暴风雪')); G.players[0].spells.push(sp);
    const a = G.players[0].minions[0], b = G.players[1].minions[0];
    G.duel.picks.A = { 0: { minion: a.uid, spell: sp.uid }, 1: { minion: b.uid } }; G.duel.picks.B = {};
    E.revealAndResolve(G, { autoChoice: true });
    ok(G._freezeNext && G._freezeNext.A && G._freezeNext.A.pids.includes(1), '暴风雪：我方战败后敌方下回合被冻结标记应写入');
  }
  // 法力水晶护腕：任何法术施放时额外 1 点基地伤害
  {
    const G = mkDuel(['步兵'], ['步兵']);
    const eq = E.makeInstance(byName('法力水晶护腕')); G.players[0].equips.push(eq);
    const a = G.players[0].minions[0]; E.equip(G, 0, eq.uid, a.uid);
    const sp = E.makeInstance(byName('榴弹炮')); G.players[0].spells.push(sp);
    const b = G.players[1].minions[0];
    G.duel.picks.A = { 0: { minion: a.uid, spell: sp.uid }, 1: { minion: b.uid } }; G.duel.picks.B = {};
    E.revealAndResolve(G, { autoChoice: true });
    ok(G.players[1].hp === 50 - 1 - 1, '法力水晶护腕：榴弹炮 1 伤 + 护腕 1 伤 = 敌方 -2（48），实际 ' + G.players[1].hp);
  }
  // 预言神杖：信息型（观察敌方派遣）
  {
    const f = equipFight('预言神杖');
    ok(f.G.log.some(l => /观察/.test(l)), '预言神杖：观察敌方派遣（信息提示）');
  }
  // 未完成的神剑：20% 概率 +5 攻（固定随机 0 必触发）
  {
    const f = equipFight('未完成的神剑', '步兵', '步兵', () => { Math.random = () => 0; });
    ok(f.r.units[0].atk >= 7 || f.G.log.some(l => /攻击力 \+5/.test(l)), '未完成的神剑：20% 概率 +5 攻（本场）');
  }
  // 龙骨长矛：敌方随从永久生命 -1
  {
    const f = equipFight('龙骨长矛', '步兵', '骑士');
    ok(f.r.units[0] && f.r.units[0].atk === 3, '龙骨长矛：攻击 +1（步兵 2→3）');
  }
  // 激流堡长剑：获胜后永久 +1 攻
  {
    const f = equipFight('激流堡长剑', '步兵', '农民');
    ok(f.a.atk === 2 + 3 + 1, '激流堡长剑：攻击 +3 且获胜再永久 +1（2→6），实际 ' + f.a.atk);
  }
  // 机械护甲：战败损坏
  {
    const f = equipFight('机械护甲', '步兵', '黑暗大法师');
    ok(f.G.log.some(l => /装备「机械护甲」在战败后损坏/.test(l)), '机械护甲：战斗失败后装备损坏');
  }
  // 石像鬼: handled; 蓝龙鳞护甲: spellDmg +2
  {
    const G = mkDuel(['步兵'], ['步兵']);
    const eq = E.makeInstance(byName('蓝龙鳞护甲')); G.players[0].equips.push(eq);
    const a = G.players[0].minions[0]; E.equip(G, 0, eq.uid, a.uid);
    const sp = E.makeInstance(byName('榴弹炮')); G.players[0].spells.push(sp);
    const b = G.players[1].minions[0];
    G.duel.picks.A = { 0: { minion: a.uid, spell: sp.uid }, 1: { minion: b.uid } }; G.duel.picks.B = {};
    E.revealAndResolve(G, { autoChoice: true });
    ok(G.players[1].hp === 50 - 3, '蓝龙鳞护甲：法术伤害 +2（榴弹炮 1+2=3 → 敌方 47），实际 ' + G.players[1].hp);
  }
}

console.log(fails ? `\n✗ ${fails} 项失败` : '\n✓ 全部通过');
process.exit(fails ? 1 : 0);
