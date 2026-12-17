// tools/test-event-import.js —— 事件组导入器（DSL 编译 / 消毒 / 优先入牌堆 / 隐藏奖励与条件触发）
const fs = require('fs');
const path = require('path');
const WEB = path.join(__dirname, '..', 'web');
const EventDSL = require(path.join(WEB, 'js', 'eventdsl.js'));

const CARDS = JSON.parse(fs.readFileSync(path.join(WEB, 'data', 'cards.json'), 'utf8'));
const RACES = JSON.parse(fs.readFileSync(path.join(WEB, 'data', 'races.json'), 'utf8'));
const BASE_GROUPS = JSON.parse(fs.readFileSync(path.join(WEB, 'data', 'groups.json'), 'utf8'));

global.window = {
  CARDS, RACES,
  EVENTS: JSON.parse(fs.readFileSync(path.join(WEB, 'data', 'events.json'), 'utf8')),
  EVENT_GROUPS: BASE_GROUPS.map(g => JSON.parse(JSON.stringify(g))),
};
global.localStorage = { getItem: () => null, setItem: () => { } };
require(path.join(WEB, 'js', 'engine.js'));
const E = window.Engine;

let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log('  ✗ ' + m); } };

console.log('· DSL 编译示例');
const res = EventDSL.compile(EventDSL.SAMPLE_DSL, { cards: CARDS });
ok(res.ok, '示例应编译通过，错误：' + JSON.stringify(res.errors));
ok(res.errors.length === 0, '示例不应有编译错误');
ok(res.group && res.group.events.length === 3, '示例应有 3 个事件，实际 ' + (res.group && res.group.events.length));
ok(res.group && res.group.custom === true, '编译结果应带 custom:true');
ok(res.group && res.group.hiddenCount === 1, '示例应有 1 个隐藏奖励，实际 ' + (res.group && res.group.hiddenCount));
ok(res.warnings.some(w => /3 个事件/.test(w)), '应提示事件数不是 10 个');
if (res.group) {
  const ev1 = res.group.events[0];
  ok(ev1.n === 1 && ev1.title === '雪线上的商队', '事件 1 标题/编号不对');
  ok(ev1.when === null, '事件 1 不应有触发条件');
  ok(ev1.opts.length === 4 && ev1.opts.map(o => o.k).join('') === 'ABCD', '事件 1 应有 A–D 四个选项');
  const oA = ev1.opts[0];
  ok(oA.effects.some(f => f.t === 'gold' && f.n === 1), 'A 应有 g+1 效果');
  ok(oA.effects.some(f => f.t === 'rep' && f.faction === 'guild' && f.n === 1), 'A 应有 rep:guild+1');
  ok(oA.effects.some(f => f.t === 'flag' && f.name === 'saved_caravan'), 'A 应打上 flag:saved_caravan');
  ok(oA.long === '商盟记你一份人情，狼骑觉得你多管闲事。', 'A 的 # 后应成为长期说明，实际 ' + oA.long);
  const oD = ev1.opts[3];
  ok(oD.need && oD.need.terms[0][0].k === 'flag' && oD.need.terms[0][0].not === true, 'D 的 [需 !flag:saved_caravan] 应解析为 need（not=true）');
  ok(oD.hidden && oD.hidden.need.terms[0][0].faction === 'orc' && oD.hidden.need.terms[0][0].n === 1, '隐藏D 条件应解析为 rep.orc>=1');
  ok(oD.hidden && oD.hidden.give.length === 1 && oD.hidden.give[0].n === 4 && oD.hidden.cost.length === 1 && oD.hidden.cost[0].n === -2, '隐藏D 奖励/代价应为 g+4 / g-2');
  ok(oD.hidden && oD.hidden.why === '狼骑把抢来的粮分你一份。', '隐藏D 说明不对');
  const ev2 = res.group.events[1];
  ok(ev2.when && ev2.when.terms[0][0].name === 'raided_caravan', '事件 2 应带 触发: flag:raided_caravan');
  ok(ev2.miss && ev2.miss.opts && ev2.miss.opts.length === 4 && ev2.miss.opts[0] === '帮伙计卸货', '事件 2 未触发选项应解析为 4 条');
  ok(ev2.miss && ev2.miss.fx.length === 1 && ev2.miss.fx[0].t === 'gold' && ev2.miss.fx[0].n === 1, '事件 2 未触发效果应为 g+1');
  const ev3 = res.group.events[2];
  ok(ev3.opts[2].closed && ev3.opts[2].closed.terms[0][0].name === 'raided_caravan', '事件 3 C 的 [禁 flag:raided_caravan] 应解析为 closed');
  const oC = ev2.opts[2];
  ok(oC.effects.some(f => f.t === 'unflag' && f.name === 'raided_caravan'), '事件 2 C 应清除标记 raided_caravan');
}

console.log('· 编译报错与安全校验');
{
  const missing = EventDSL.compile('组名: 残缺\n事件: 只有 A\n正文: 一段文字\nA 唯一选项 => g+1\n', { cards: CARDS });
  ok(!missing.ok && missing.errors.filter(e => /缺少选项/.test(e)).length === 3, '缺 B/C/D 应报 3 条错误');
  const bad = EventDSL.compile('组名: 乱写\n事件: 错误\n正文: x\n触发: flag:x\nA 甲 [需 gold>=1] => g+1\nB 乙 [禁 flag:x] => g+abc\nC 丙 [需 flag:x] => c:nosuch\nD 丁 [需 flag:x] => rep:nope+1\n', { cards: CARDS });
  ok(!bad.ok, '错误写法应编译失败');
  ok(bad.errors.some(e => /未知效果「g\+abc」/.test(e)), '应报未知效果 g+abc');
  ok(bad.errors.some(e => /未知效果「c:nosuch」/.test(e)), '应报未知效果 c:nosuch');
  ok(bad.errors.some(e => /未知势力「nope」/.test(e)), '应报未知势力 nope');
  // 取消保底要求：四个选项都带 [需]/[禁] 也应允许编译通过（由作者自行承担无人可选的风险）
  const gate = EventDSL.compile('组名: 全锁\n事件: 全锁\n正文: x\nA 甲 [需 flag:a] => g+1\nB 乙 [禁 flag:b] => g+1\nC 丙 [需 flag:c] => g+1\nD 丁 [需 flag:d] => g+1\n', { cards: CARDS });
  ok(gate.ok, '四选项全带 [需]/[禁] 不应再被拒（已取消保底要求）：' + JSON.stringify(gate.errors));
  const gateSan = gate.ok ? EventDSL.sanitizeGroup(gate.group) : { ok: false };
  ok(gateSan.ok, '四选项全带条件的组也应能通过服务器消毒校验');
  const ncardBad = EventDSL.compile('组名: 卡名\n事件: 卡名\n正文: x\nA 给卡 => ncard:不存在的卡\nB 乙 => g+1\nC 丙 => g+1\nD 丁 => g+1\n', { cards: CARDS });
  ok(!ncardBad.ok && ncardBad.errors.some(e => /未知卡名/.test(e)), 'ncard 未知卡名应报错');
  const ncardGood = EventDSL.compile('组名: 卡名\n事件: 卡名\n正文: x\nA 给卡 => ncard:沉重铠甲\nB 乙 => 金币+2\nC 丙 [需 金币>=5] => 生命+1, 声望.orc+1, 标记:hello\nD 丁 => unflag:hello\n', { cards: CARDS });
  ok(ncardGood.ok, 'ncard 已知卡名 + 中文别名应可编译：' + JSON.stringify(ncardGood.errors));
  if (ncardGood.ok) {
    ok(ncardGood.group.events[0].opts[0].effects[0].name === '沉重铠甲', 'ncard 应解析出卡名');
    ok(ncardGood.group.events[0].opts[1].effects[0].t === 'gold' && ncardGood.group.events[0].opts[1].effects[0].n === 2, '金币+2 别名应生效');
    const oc = ncardGood.group.events[0].opts[2];
    ok(oc.need && oc.need.terms[0][0].k === 'res' && oc.need.terms[0][0].res === 'gold' && oc.need.terms[0][0].n === 5, '金币>=5 条件别名应生效');
    ok(oc.effects.some(f => f.t === 'hp') && oc.effects.some(f => f.t === 'flag' && f.name === 'hello'), '中文效果别名应生效');
  }
  const tooMany = EventDSL.compile('组名: 太多\n' + Array.from({ length: 21 }, (_, i) => `事件: 第${i + 1}个\n正文: x\nA 甲 => g+1\nB 乙 => g+1\nC 丙 => g+1\nD 丁 => g+1`).join('\n'), { cards: CARDS });
  ok(!tooMany.ok && tooMany.errors.some(e => /最多 20/.test(e)), '超过 20 个事件应被拒');
}

console.log('· JSON 导入与 sanitizeGroup');
{
  const j = EventDSL.compile(JSON.stringify(res.group), { cards: CARDS });
  ok(j.ok && j.group.events.length === 3, 'JSON 往返导入应通过');
  ok(!EventDSL.sanitizeGroup(Object.assign({}, res.group, { id: 'g01' })).ok, 'sanitizeGroup 应拒绝内置风格 id（g01）');
  const dirty = JSON.parse(JSON.stringify(res.group));
  dirty.events[0].opts[0].effects.push({ t: 'hack', n: 1 });
  dirty.evil = 'x';
  const sg = EventDSL.sanitizeGroup(dirty);
  ok(!sg.ok, 'sanitizeGroup 应拒绝未知效果类型');
  const clean = JSON.parse(JSON.stringify(res.group));
  clean.evil = 'x';
  clean.events[0].evil = 1;
  const c = EventDSL.sanitizeGroup(clean);
  ok(c.ok && c.group.evil === undefined && c.group.events[0].evil === undefined, 'sanitizeGroup 应剔除未知字段');
}

console.log('· 安装到选组池 & 优先进入跑团牌堆');
{
  const custom = EventDSL.sanitizeGroup(res.group).group;
  EventDSL.installCustom(window.EVENT_GROUPS, [custom]);
  ok(window.EVENT_GROUPS.length === BASE_GROUPS.length + 1, '安装后应多 1 个事件组');
  ok(window.EVENT_GROUPS.filter(g => g.custom).length === 1, '应只有 1 个 custom 组');
  // 重复安装应替换而不是叠加
  EventDSL.installCustom(window.EVENT_GROUPS, [custom]);
  ok(window.EVENT_GROUPS.filter(g => g.custom).length === 1 && window.EVENT_GROUPS.length === BASE_GROUPS.length + 1, '重复安装应替换旧 custom 组');

  const G = E.newGame({ playerCount: 2, allowEmpty: true });
  E.setRace(G, 0, 'orc'); E.setRace(G, 1, 'human');
  E.startAdventure(G);
  ok(G.phase === 'adventure', '应进入跑团');
  const cid = custom.id + ':';
  ok(G.adventure.deck[0].startsWith(cid) && G.adventure.deck[1].startsWith(cid) && G.adventure.deck[2].startsWith(cid),
    '导入组应排在最前进入牌堆，实际 ' + G.adventure.deck.slice(0, 5).join(','));
  ok(G.adventure.deck.length >= 10, '不足 10 个事件应用内置组补齐，实际 ' + G.adventure.deck.length);

  // 只留自定义 3 个事件，逐事件验证运行时
  G.adventure.deck = custom.events.map(e => `${custom.id}:${e.n}`);
  G.adventure.idx = 0; G.adventure.choices = {}; G.adventure.revealed = false; G.adventure.results = null;
  const p0 = G.players[0], p1 = G.players[1];

  // 事件 1：0 选 C（趁乱抢一车粮）；1 选 D（押上全部家当，条件 !flag:saved_caravan 成立）
  const v1 = E.currentEvent(G, 0);
  ok(v1 && v1.title === '雪线上的商队' && v1.options.length === 4, '事件 1 应正常显示 4 个选项');
  ok(v1.options.every(o => !o.locked), '事件 1 初始所有选项都不应被锁');
  p1.rep = { orc: 1 };   // 触发隐藏D（rep.orc>=1）
  const g0 = p0.gold, g1 = p1.gold;
  ok(E.choose(G, 0, 2).ok, '玩家 1 选 C 应成功');
  ok(E.choose(G, 1, 3).ok, '玩家 2 选 D 应成功');
  E.revealEvent(G);
  const r0 = G.adventure.results[0], r1 = G.adventure.results[1];
  ok(p0.gold === g0 + 3, `玩家1 C 应 +3 金（${g0}→${p0.gold}）`);
  ok(p0.flags && p0.flags.raided_caravan === true, '玩家1 C 应打上 raided_caravan');
  ok(p0.rep && p0.rep.guild === -1 && p0.rep.orc === 1, '玩家1 C 声望应为 guild-1 / orc+1，实际 ' + JSON.stringify(p0.rep));
  ok(Array.isArray(p0.pendingCards) && p0.pendingCards.length === 1 && p0.pendingCards[0].rarity === 'e', '玩家1 C 的 c:e 应记入备战待抽卡');
  ok(r0 && !r0.bonus, '玩家1 C 不应触发隐藏奖励');
  ok(p1.gold === g1 + 6 + 4 - 2, `玩家2 D + 隐藏D 应为 +6+4-2=+8（${g1}→${p1.gold}）`);
  ok(r1 && /狼骑把抢来的粮分你一份/.test(r1.bonus || ''), '玩家2 D 应显示隐藏奖励说明，实际 ' + (r1 && r1.bonus));
  ok(r1 && /押上全部家当/.test(r1.label) && /赢了够吃一冬/.test(r1.res || ''), '玩家2 D 的 res 应取 # 后的长期说明，实际 ' + (r1 && r1.res));

  // 事件 2（触发 flag:raided_caravan）：玩家1 卷入；玩家2 未卷入 → 走 miss 分支
  E.nextEvent(G);
  const v2a = E.currentEvent(G, 0), v2b = E.currentEvent(G, 1);
  ok(v2a && v2a.title === '粮价牌' && v2b && v2b.title === '粮价牌', '事件 2 标题应为粮价牌');
  ok(v2a.text.includes('灰烬驿站') && v2a.options[0].label === '替商盟清点货', '玩家1 有标记应进入正式分支');
  ok(v2b.options.map(o => o.label).join('|') === '帮伙计卸货|在炭盆边烤干靴子|听掌柜讲行情|喝完汤继续赶路', '玩家2 未触发分支应使用自定义未触发选项，实际 ' + v2b.options.map(o => o.label).join('|'));
  ok(v2b.miss === true || v2b.options.every(o => o.miss === true), '未触发选项应带 miss 标记');
  // 玩家1 选 C 清除标记；玩家2 选第 1 个未触发选项
  const g2a = p0.gold, g2b = p1.gold, h2b = p1.hp;
  ok(E.choose(G, 0, 2).ok && E.choose(G, 1, 0).ok, '事件 2 选择应成功');
  E.revealEvent(G);
  ok(!p0.flags || !p0.flags.raided_caravan, '玩家1 选 C 应清除 raided_caravan 标记');
  ok(p0.gold === g2a + 4, `玩家1 事件2 C 应 +4 金（${g2a}→${p0.gold}）`);
  // 未触发分支：引擎在原 miss 逻辑上按选项序号再加一份安抚奖励（A 额外 g+1），所以 g+1 效果 + g+1 = +2
  ok(p1.gold === g2b + 2, `玩家2 未触发应吃 未触发效果 g+1 + 选项 A 安抚 g+1（${g2b}→${p1.gold}）`);
  ok(G.adventure.results[1] && G.adventure.results[1].involved === false, '玩家2 结果应标记 involved:false');

  // 事件 3：[禁 flag:raided_caravan] —— 玩家1 的标记已被清掉，不应再锁；把标记加回去验证锁定
  E.nextEvent(G);
  p0.flags.raided_caravan = true;
  const v3 = E.currentEvent(G, 0);
  ok(v3 && v3.options[2].locked === true, '玩家1 带 raided_caravan 时选项 C 应被 [禁] 锁住');
  p1.flags.saved_caravan = true;
  const v3b = E.currentEvent(G, 1);
  ok(v3b && v3b.options[2].locked === false, '玩家2 无 raided_caravan 时选项 C 不应被锁');
  const bad3 = E.choose(G, 0, 2);
  ok(bad3.ok === false, '锁住的选项不能被选择');
}

console.log('· 本地存档 read/write');
{
  // 模拟 localStorage 读写
  const store = {};
  global.localStorage = { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = v; } };
  const g = EventDSL.sanitizeGroup(res.group).group;
  EventDSL.saveLocal([g]);
  const back = EventDSL.loadLocal();
  ok(back.length === 1 && back[0].id === g.id && back[0].events.length === 3, 'loadLocal 应读回保存的事件组');
  store[EventDSL.LS_KEY] = 'not json';
  ok(EventDSL.loadLocal().length === 0, '损坏的本地存档应安全回退为空');
}

if (fails) { console.log(`\n✗ ${fails} 项失败`); process.exit(1); }
console.log('\n✓ 全部通过');
