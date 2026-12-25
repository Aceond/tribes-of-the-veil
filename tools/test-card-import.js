// tools/test-card-import.js —— 卡牌导入器（DSL 编译 / 校验 / 重复项 / 服务器消毒 / 运行时）
const fs = require('fs');
const path = require('path');
const WEB = path.join(__dirname, '..', 'web');
const CardDSL = require(path.join(WEB, 'js', 'carddsl.js'));

const BASE_CARDS = JSON.parse(fs.readFileSync(path.join(WEB, 'data', 'cards.json'), 'utf8'));
const RACES = JSON.parse(fs.readFileSync(path.join(WEB, 'data', 'races.json'), 'utf8'));

global.window = {
  CARDS: BASE_CARDS.map(c => JSON.parse(JSON.stringify(c))),
  RACES,
  EVENTS: JSON.parse(fs.readFileSync(path.join(WEB, 'data', 'events.json'), 'utf8')),
  EVENT_GROUPS: JSON.parse(fs.readFileSync(path.join(WEB, 'data', 'groups.json'), 'utf8')),
};
global.localStorage = { getItem: () => null, setItem: () => { } };
require(path.join(WEB, 'js', 'engine.js'));
const E = window.Engine;

let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log('  ✗ ' + m); } };

console.log('· DSL 编译示例（随从 / 法术 / 装备）');
const res = CardDSL.compile(CardDSL.SAMPLE_DSL, { cards: window.CARDS });
ok(res.ok, '示例应编译通过，错误：' + JSON.stringify(res.errors));
ok(res.errors.length === 0, '示例不应有编译错误');
ok(res.warnings.length === 0, '示例不应有提示，实际 ' + JSON.stringify(res.warnings));
ok(res.cards && res.cards.length === 3, '示例应编译出 3 张卡，实际 ' + (res.cards && res.cards.length));
if (res.cards && res.cards.length === 3) {
  const [mn, sp, eq] = res.cards;
  ok(/^uc[a-z0-9_]{1,22}$/.test(mn.id) && /^uc/.test(sp.id) && /^uc/.test(eq.id), '导入卡 ID 应以 uc 开头');
  ok(new Set(res.cards.map(c => c.id)).size === 3, '3 张卡 ID 应互不相同');
  ok(mn.name === '雪原狼骑' && mn.type === 'minion' && mn.race === 'orc' && mn.rarity === 'legend', '随从基础字段映射错误');
  ok(mn.atk === 4 && mn.hp === 5, '随从攻/血应为 4/5');
  ok(mn.kw.includes('battlecry') && mn.kw.includes('grow'), '随从词条应含战吼/成长，实际 ' + JSON.stringify(mn.kw));
  ok(mn.fx.some(f => f.trigger === 'battlecry' && f.op === 'dmg' && f.n === 2), '战吼 dmg2 应解析到 fx');
  ok(mn.grow && mn.grow.a === 1 && mn.grow.h === 1, 'grow1/1 应解析为 {a:1,h:1}');
  ok(mn.custom === true && /^战吼：/.test(mn.text), '随从应带 custom 标记与文本');

  ok(sp.type === 'spell' && sp.race === 'neutral' && sp.rarity === 'rare' && sp.speed === 18, '法术基础字段 / 显式速度 18 错误');
  ok(sp.fx.some(f => f.trigger === 'cast' && f.op === 'freeze') && sp.fx.some(f => f.trigger === 'cast' && f.op === 'dmg' && f.n === 2), '法术 freeze + dmg2 解析错误');
  ok(sp.atk === 0 && sp.hp === 0, '法术攻/血应固定为 0/0');

  ok(eq.type === 'equip' && eq.rarity === 'legend', '装备基础字段错误');
  ok(eq.fx.some(f => f.trigger === 'aura' && f.op === 'atk' && f.n === 3 && f.dur === 'perm'), '装备 atk+3@perm 解析错误');
  ok(eq.fx.some(f => f.trigger === 'aura' && f.op === 'decay' && f.n === 1), '装备 decay1 解析错误');
  ok(CardDSL.validatePool(window.CARDS.concat(res.cards), res.cards).length === 0, '示例卡池跨卡校验不应有错');
}

console.log('· 自动文本 / 速度 / 别名 / 多张 / 复杂词条');
{
  const r = CardDSL.compile(`卡牌: 测试法术
类型: 法术
种族: 中立
稀有度: 稀有
效果: ch:dmg2|heal3

卡牌: 测试随从
类型: 随从
种族: 人族
稀有度: c
攻击: 1
生命: 2
效果: kb:dmg2, tech1

卡牌: 自动速度
类型: spell
种族: neutral
稀有度: 史诗
效果: atk+2, hp+2@round, weak2, freeze
`, { cards: window.CARDS });
  ok(r.ok, '多张 + 中文别名 + 抉择法术应编译通过：' + JSON.stringify(r.errors));
  if (r.ok) {
    const [ch, tn, auto] = r.cards;
    ok(ch.modes && ch.modes.length === 2 && ch.modes[0].fx[0].op === 'dmg' && ch.modes[1].fx[0].op === 'heal', 'ch: 抉择法术应生成 2 个 modes');
    ok(ch.speed === 68, '抉择法术速度应按最慢分支自动估算为 68，实际 ' + ch.speed);
    ok(/持续性法术，每次施放都要选择：① 对敌方随从造成 2 点伤害；② 为己方基地恢复 3 点生命。/.test(ch.text), '抉择法术自动文本不对：' + ch.text);
    ok(tn.race === 'human' && tn.rarity === 'common' && tn.tech === 1 && tn.kw.includes('tech'), '中文种族/稀有度与 tech 映射错误');
    ok(/战吼：对敌方随从造成 2 点伤害。科技 1：/.test(tn.text), '随从自动文本不对：' + tn.text);
    ok(auto.type === 'spell' && auto.fx.length === 4 && auto.speed >= 0 && auto.speed <= 100, '法术多效果 / 自动速度错误');
    ok(auto.fx.find(f => f.op === 'atk').dur === 'battle' && auto.fx.find(f => f.op === 'hp').dur === 'round', '法术默认/显式持续时间错误');
  }
}

console.log('· 编译报错与边界校验');
{
  const bad1 = CardDSL.compile('卡牌: 缺字段\n卡名啥的\n', { cards: window.CARDS });
  ok(!bad1.ok && bad1.errors.some(e => /无法识别的字段/.test(e)), '未识别字段应报错');

  const bad2 = CardDSL.compile('卡牌: 缺类型\n种族: orc\n稀有度: c\n攻击: 1\n生命: 2\n', { cards: window.CARDS });
  ok(!bad2.ok && bad2.errors.some(e => /类型无效/.test(e)), '缺类型应报错');
  const bad2b = CardDSL.compile('卡牌: 缺攻血\n类型: 随从\n种族: 火星\n稀有度: 超神\n', { cards: window.CARDS });
  ok(!bad2b.ok && bad2b.errors.some(e => /种族无效/.test(e)) && bad2b.errors.some(e => /稀有度无效/.test(e)), '种族/稀有度无效应报错');
  const bad2c = CardDSL.compile('卡牌: 缺攻血\n类型: 随从\n种族: orc\n稀有度: c\n', { cards: window.CARDS });
  ok(!bad2c.ok && bad2c.errors.some(e => /攻击.*生命/.test(e)), '随从缺攻击/生命应报错');

  const bad3 = CardDSL.compile('卡牌: 数值超限\n类型: 随从\n种族: orc\n稀有度: c\n攻击: 99\n生命: 0\n', { cards: window.CARDS });
  ok(!bad3.ok && bad3.errors.some(e => /攻击应在 0~10/.test(e)) && bad3.errors.some(e => /生命应在 1~20/.test(e)), '随从攻血范围应校验');

  const bad4 = CardDSL.compile('卡牌: 空法术\n类型: 法术\n种族: neutral\n稀有度: rare\n', { cards: window.CARDS });
  ok(!bad4.ok && bad4.errors.some(e => /至少需要一条「效果」/.test(e)), '法术无效应报错');

  const bad5 = CardDSL.compile('卡牌: 坏效果\n类型: 法术\n种族: neutral\n稀有度: rare\n效果: kb:dmg2, dmgabc, heal99\n', { cards: window.CARDS });
  ok(!bad5.ok && bad5.errors.some(e => /只有随从卡能使用战吼\/亡语（「kb:dmg2」）/.test(e)) && bad5.errors.some(e => /未知法术效果「dmgabc」/.test(e)) && bad5.errors.some(e => /heal 数值应在 1~20/.test(e)), '非法法术效果应逐条报错');

  const bad6 = CardDSL.compile('卡牌: 坏装备\n类型: 装备\n种族: orc\n稀有度: rare\n效果: freeze, atk+2@battle, decay9\n', { cards: window.CARDS });
  ok(!bad6.ok && bad6.errors.some(e => /只有法术能使用「freeze」/.test(e)) && bad6.errors.some(e => /不能 @battle/.test(e)), '非法装备效果应报错：' + JSON.stringify(bad6.errors));

  const bad7 = CardDSL.compile('卡牌: 随从乱写\n类型: 随从\n种族: orc\n稀有度: rare\n攻击: 1\n生命: 1\n效果: frozen\n', { cards: window.CARDS });
  ok(!bad7.ok && bad7.errors.some(e => /未知随从词条/.test(e)), '未知随从词条应报错');

  const bad8 = CardDSL.compile('卡牌: 速度错\n类型: 法术\n种族: neutral\n稀有度: rare\n速度: 120\n效果: dmg1\n', { cards: window.CARDS });
  ok(!bad8.ok && bad8.errors.some(e => /速度应为 0~100/.test(e)), '速度超范围应报错');
  const bad8b = CardDSL.compile('卡牌: 随从速度\n类型: 随从\n种族: orc\n稀有度: rare\n攻击: 1\n生命: 1\n速度: 10\n', { cards: window.CARDS });
  ok(!bad8b.ok && bad8b.errors.some(e => /只有法术能设置「速度」/.test(e)), '非随从设置速度应报错');

  const bad9 = CardDSL.compile('卡牌: 坏ID\n类型: 法术\n种族: neutral\n稀有度: rare\n卡牌ID: g01\n效果: dmg1\n', { cards: window.CARDS });
  ok(!bad9.ok && bad9.errors.some(e => /必须以 uc 开头/.test(e)), '非法卡牌ID应报错');

  const bad10 = CardDSL.compile('卡牌: 同名1\n类型: 法术\n种族: neutral\n稀有度: rare\n效果: dmg1\n卡牌: 同名1\n类型: 法术\n种族: neutral\n稀有度: rare\n效果: dmg2\n', { cards: window.CARDS });
  ok(!bad10.ok && bad10.errors.some(e => /卡名重复/.test(e)), '同批卡名重复应报错');

  const bad11 = CardDSL.compile('卡牌: 冰封雪线\n类型: 法术\n种族: neutral\n稀有度: rare\n效果: dmg1\n', { cards: window.CARDS });
  const builtin = window.CARDS.find(c => c.name === '冰封雪线');
  if (builtin) ok(!bad11.ok && bad11.errors.some(e => /重名/.test(e)), '与内置卡重名应报错');
  const realBuiltin = window.CARDS[0].name;
  const bad11b = CardDSL.compile(`卡牌: ${realBuiltin}\n类型: 法术\n种族: neutral\n稀有度: rare\n效果: dmg1\n`, { cards: window.CARDS });
  ok(!bad11b.ok && bad11b.errors.some(e => /内置卡牌重名/.test(e)), '与内置卡（真实名）重名应报错');

  const bad12 = CardDSL.compile('卡牌: 引用不存在\n类型: 随从\n种族: orc\n稀有度: common\n攻击: 1\n生命: 1\n效果: evo2:不存在的卡\n', { cards: window.CARDS });
  ok(!bad12.ok && bad12.errors.some(e => /进化目标「不存在的卡」不存在/.test(e)), '进化目标不存在应报错');
  const bad12b = CardDSL.compile(`卡牌: 进化成法术\n类型: 随从\n种族: orc\n稀有度: common\n攻击: 1\n生命: 1\n效果: evo2:${window.CARDS.find(c => c.type === 'spell').name}\n`, { cards: window.CARDS });
  ok(!bad12b.ok && bad12b.errors.some(e => /进化目标.*必须是随从/.test(e)), '进化目标必须是随从');
  // 新卡池没有旧合成类型：用一张合成样本卡模拟「已有同类型合成卡」的冲突校验
  const synthSample = { id: 'test_syn', name: '旧合成样本', custom: true, type: 'minion', race: 'orc', rarity: 'common', atk: 1, hp: 1, kw: ['synth'], fx: [], synth: { type: '战歌图腾', need: 3, to: '血吼大酋长', kind: 'syn' }, text: '', art: '' };
  const bad12c = CardDSL.compile('卡牌: 合成类型冲突\n类型: 随从\n种族: orc\n稀有度: common\n攻击: 1\n生命: 1\n效果: syn:战歌图腾:4:血吼大酋长\n', { cards: window.CARDS.concat([synthSample]) });
  ok(!bad12c.ok && bad12c.errors.some(e => /合成类型「战歌图腾」描述不一致/.test(e)), '合成类型与已有卡不一致应报错');

  const warn1 = CardDSL.compile('卡牌: 超模卡\n类型: 随从\n种族: orc\n稀有度: common\n攻击: 2\n生命: 8\n效果: revive\n', { cards: window.CARDS });
  ok(warn1.ok && warn1.warnings.some(w => /参考上限/.test(w)), '超模卡应只提示不拒绝：' + JSON.stringify(warn1.errors));

  const tooMany = CardDSL.compile(Array.from({ length: 31 }, (_, i) => `卡牌: 批量${i}\n类型: 法术\n种族: neutral\n稀有度: rare\n效果: dmg1`).join('\n'), { cards: window.CARDS });
  ok(!tooMany.ok && tooMany.errors.some(e => /最多导入 30 张/.test(e)), '超过 30 张应报错');
}

console.log('· 进化 / 合成 目标解析（同批新卡）');
{
  const r = CardDSL.compile(`卡牌: 新兵
类型: 随从
种族: orc
稀有度: common
攻击: 1
生命: 2
效果: evo2:新勇士

卡牌: 新勇士
类型: 随从
种族: orc
稀有度: rare
攻击: 3
生命: 4

卡牌: 图腾1
类型: 随从
种族: orc
稀有度: common
攻击: 1
生命: 1
效果: syn:新图腾:3:新图腾王

卡牌: 新图腾王
类型: 随从
种族: orc
稀有度: epic
攻击: 5
生命: 5
`, { cards: window.CARDS });
  ok(r.ok, '同批引用应可解析：' + JSON.stringify(r.errors));
  if (r.ok) {
    const [a, b, c, d] = r.cards;
    ok(a.evo && a.evo.toId === b.id, '进化 toId 应指向同批目标卡 ID');
    ok(c.synth && c.synth.toId === d.id && c.synth.kind === 'syn' && c.synth.need === 3, '合成 toId 应指向同批目标卡 ID');
    ok(CardDSL.validatePool(window.CARDS.concat(r.cards), r.cards).length === 0, '同批引用通过服务器池校验');
  }
}

console.log('· JSON 导入 / sanitizeCard / 重复项');
{
  const g = CardDSL.compile(CardDSL.SAMPLE_DSL, { cards: window.CARDS }).cards;
  const j = CardDSL.compile(JSON.stringify(g), { cards: window.CARDS });
  ok(j.ok && j.cards.length === 3, 'JSON 数组导入应通过：' + JSON.stringify(j.errors));
  const j1 = CardDSL.compile(JSON.stringify(g[0]), { cards: window.CARDS });
  ok(j1.ok && j1.cards.length === 1, 'JSON 单张导入应通过');
  ok(!CardDSL.sanitizeCard(Object.assign({}, g[0], { id: 'g01' })).ok, 'sanitizeCard 应拒绝内置风格 ID');
  const dirty = JSON.parse(JSON.stringify(g[0]));
  dirty.evil = 1;
  dirty.fx.push({ trigger: 'battlecry', op: 'hack', n: 1 });
  ok(!CardDSL.sanitizeCard(dirty).ok, 'sanitizeCard 应拒绝未知效果 op');
  const clean = JSON.parse(JSON.stringify(g[2]));
  clean.evil = 2;
  const sc = CardDSL.sanitizeCard(clean);
  ok(sc.ok && sc.card.evil === undefined && sc.card.custom === true, 'sanitizeCard 应剔除未知字段并强制 custom');
  ok(!CardDSL.sanitizeCard({ id: 'uc_x', name: 'x', race: 'orc', type: 'spell', rarity: 'rare', text: 't', speed: 50, fx: [{ trigger: 'cast', op: 'kb', n: 1 }] }).ok, 'sanitizeCard 应拒绝非法法术效果');

  // 同名导入卡覆盖：沿用旧 ID，不报重名
  const installed = JSON.parse(JSON.stringify(g));
  CardDSL.installCustom(window.CARDS, installed);
  const same = window.CARDS.find(c => c.name === '雪原狼骑');
  ok(!!same && same.custom, '安装后 CARDS 应包含导入卡');
  const upd = CardDSL.compile('卡牌: 雪原狼骑\n类型: 随从\n种族: orc\n稀有度: 传说\n攻击: 5\n生命: 6\n效果: kb:dmg3\n', { cards: window.CARDS });
  ok(upd.ok, '同名覆盖编译应通过：' + JSON.stringify(upd.errors));
  ok(upd.ok && upd.cards[0].id === same.id, '同名覆盖应沿用原导入卡 ID');
  const upd2 = CardDSL.compile('卡牌: 换名字\n类型: 随从\n种族: orc\n稀有度: 传说\n攻击: 1\n生命: 1\n卡牌ID: ' + same.id + '\n', { cards: window.CARDS });
  ok(!upd2.ok && upd2.errors.some(e => /已被导入卡「雪原狼骑」占用/.test(e)), '不同名字占用已有导入卡 ID 应报错');

  // validatePool 拒绝与内置冲突 / 重复
  const badCustom = JSON.parse(JSON.stringify(g[0]));
  badCustom.id = 'ucdup1'; badCustom.name = '重名测试';
  const b2 = JSON.parse(JSON.stringify(g[0]));
  b2.id = 'ucdup2'; b2.name = '重名测试';
  ok(CardDSL.validatePool(window.CARDS.concat([badCustom, b2]), [badCustom, b2]).some(e => /卡名重复/.test(e)), 'validatePool 应拒绝自定义卡重名');
}

console.log('· 安装 / 移除 / 运行时结算');
{
  const sample = CardDSL.compile(CardDSL.SAMPLE_DSL, { cards: BASE_CARDS }).cards;
  window.CARDS.length = 0; BASE_CARDS.forEach(c => window.CARDS.push(JSON.parse(JSON.stringify(c))));
  CardDSL.installCustom(window.CARDS, sample);
  ok(window.CARDS.length === BASE_CARDS.length + 3, '安装 3 张后 CARDS 应多 3 张');
  ok(window.CARDS.filter(c => c.custom).length === 3, '应只有 3 张 custom 卡');
  ok(E.byId(sample[0].id) && E.cardsOf('orc', 'minion').some(c => c.id === sample[0].id), 'E.byId / cardsOf 应能取到导入卡');
  // 重复安装替换不叠加
  CardDSL.installCustom(window.CARDS, sample);
  ok(window.CARDS.filter(c => c.custom).length === 3 && window.CARDS.length === BASE_CARDS.length + 3, '重复安装应替换不叠加');
  // 删除：传空列表
  CardDSL.installCustom(window.CARDS, []);
  ok(window.CARDS.filter(c => c.custom).length === 0 && window.CARDS.length === BASE_CARDS.length, '清空自定义卡应恢复内置卡池');
  // 重新安装用于运行时
  CardDSL.installCustom(window.CARDS, sample);
  const mnCard = window.CARDS.find(c => c.name === '雪原狼骑');

  // 用自定义随从打一场决斗（验证战吼 + 成长字段 + 实例构造）
  const G = E.newGame({ playerCount: 2, allowEmpty: true, twoPlayerThreeLanes: false, startHp: 30 });
  E.setRace(G, 0, 'orc'); E.setRace(G, 1, 'human');
  E.startAdventure(G);
  while (G.phase === 'adventure') { G.players.forEach(p => E.choose(G, p.id, 0)); E.revealEvent(G); E.nextEvent(G); }
  E.startDuel(G);
  const p0 = G.players[0], p1 = G.players[1];
  const cu = E.makeInstance(mnCard);
  ok(cu.name === '雪原狼骑' && cu.atk === 4 && cu.hp === 5 && cu.kw.includes('battlecry') && cu.grow && cu.grow.a === 1, '自定义随从 makeInstance 字段不完整');
  const enemyCard = BASE_CARDS.find(c => c.type === 'minion' && c.race === 'human' && !c.synth && !c.kw.includes('deathrattle') && c.rarity === 'common');
  const eu = E.makeInstance(enemyCard);
  eu.kw = []; eu.fx = []; eu.evo = null; eu.grow = null; eu.atk = 1; eu.hp = eu.maxHp = 6;
  p0.minions = [cu]; p1.minions = [eu];
  const hp1 = p1.hp;
  G.duel.picks.A = { 0: { minion: cu.uid }, 1: { minion: eu.uid } };
  E.revealAndResolve(G, { autoChoice: true });
  const rA = G.duel.results.find(r => r.field === 'A');
  ok(rA && rA.winner === 0, '自定义随从应获胜（战吼 2 伤害 + 4 攻打掉 6 血），实际 ' + JSON.stringify(rA && { w: rA.winner, units: rA.units }));
  ok(rA && rA.units[1] && rA.units[1].dead, '敌方随从应阵亡');
  ok(p1.hp === hp1 - 4, `胜者应对敌方基地造成 4 点伤害（${hp1}→${p1.hp}）`);
  ok(cu.wins === 1 && cu.atk === 5 && cu.maxHp === 6, `成长应触发：胜 1 次后 4/5 → 5/6，实际 ${cu.atk}/${cu.maxHp}`);
  ok(G.log.some(l => /雪原狼骑.*造成 2 点伤害/.test(l)), '战报应记录自定义卡的战吼伤害');

  // 自定义法术：用抉择/冻结？用样例外再建一张带 dmg2 + freeze 的简单法术并手动施放
  const spCard = window.CARDS.find(c => c.name === '冰封雪线');
  const G2 = E.newGame({ playerCount: 2, allowEmpty: true, twoPlayerThreeLanes: false, startHp: 30 });
  E.setRace(G2, 0, 'orc'); E.setRace(G2, 1, 'human');
  E.startAdventure(G2);
  while (G2.phase === 'adventure') { G2.players.forEach(p => E.choose(G2, p.id, 0)); E.revealEvent(G2); E.nextEvent(G2); }
  E.startDuel(G2);
  const q0 = G2.players[0], q1 = G2.players[1];
  const spellInst = E.makeInstance(spCard);
  q0.spells = [spellInst];
  const u0 = E.makeInstance(BASE_CARDS.find(c => c.type === 'minion' && c.race === 'orc' && !c.synth && !c.kw.includes('battlecry') && !c.kw.includes('deathrattle')));
  const u1 = E.makeInstance(enemyCard);
  u0.kw = []; u0.fx = []; u0.evo = null; u0.grow = null; u0.atk = 3; u0.hp = u0.maxHp = 4;
  u1.kw = []; u1.fx = []; u1.evo = null; u1.grow = null; u1.atk = 5; u1.hp = u1.maxHp = 5;
  q0.minions = [u0]; q1.minions = [u1];
  ok(E.cast(G2, 0, 'A', spellInst.uid).ok, '自定义法术应能派上场');
  G2.duel.picks.A = { 0: { minion: u0.uid, spell: spellInst.uid }, 1: { minion: u1.uid } };
  E.revealAndResolve(G2, { autoChoice: true });
  const r2 = G2.duel.results.find(r => r.field === 'A');
  ok(r2 && r2.units[1] && r2.units[1].dead && r2.units[1].hp === 0, `自定义法术 freeze+dmg2 后我方 3 攻应击毙敌方（5→3→0），实际 ${JSON.stringify(r2 && r2.units[1])}`);
  ok(r2 && r2.winner === 0, '被冻结（攻击力 0）的敌方随从应打不死我方（我方 4 血），自定义方胜');
}

console.log('· 本地存档');
{
  const store = {};
  global.localStorage = { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = v; } };
  const sample = CardDSL.compile(CardDSL.SAMPLE_DSL, { cards: BASE_CARDS }).cards;
  CardDSL.saveLocal(sample);
  const back = CardDSL.loadLocal();
  ok(back.length === 3 && back[0].name === '雪原狼骑' && back[0].custom === true, 'loadLocal 应读回 3 张导入卡');
  store[CardDSL.LS_KEY] = 'broken';
  ok(CardDSL.loadLocal().length === 0, '损坏的本地存档应安全回退为空');
}

if (fails) { console.log(`\n✗ ${fails} 项失败`); process.exit(1); }
console.log('\n✓ 全部通过');
