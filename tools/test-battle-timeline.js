// tools/test-battle-timeline.js —— 战斗时间线（动画数据源）全量覆盖审计
// 目标：所有法术的施放、所有随从的战吼/亡语/战后触发、所有带触发效果的装备，
//       在结算结果 res.timeline 里都有对应事件，且事件携带卡牌效果文字（text），
//       前端据此逐拍播放动画并把效果文字展示给玩家。
'use strict';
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
const E = window.Engine;
const CARDS = window.CARDS;
const byId = id => CARDS.find(c => c.id === id);
let fails = 0;
const ok = (c, m) => { if (!c) { fails++; if (fails <= 30) console.log('  ✗ ' + m); } };

function mkDuel(card, opts = {}) {
  Math.random = () => 0.05;
  const G = E.newGame({ playerCount: 2, allowEmpty: true, fReward: false, startHp: 40 });
  E.setRace(G, 0, 'human'); E.setRace(G, 1, 'human');
  G.phase = 'prep'; G.prep = { active: 0, eventDraws: {} };
  E.startDuel(G);
  G.duel.round = 1; G.duel.sub = 1;
  const p0 = G.players[0], p1 = G.players[1];
  p0.hp = 30; p1.hp = 30; p0.gold = 10; p1.gold = 10;
  const plain = CARDS.find(c => c.type === 'minion' && c.race === 'human' && !(c.fx || []).length && !(c.choices || []).length);
  const m0 = card.type === 'minion' ? E.makeInstance(card) : E.makeInstance(plain);
  const m1 = E.makeInstance(plain);
  m1.fx = []; m1.kw = []; m1.revive = false; m1.revived = false;
  const lose = !!opts.lose;
  if (lose) { m0.atk = 1; m0.hp = m0.maxHp = 1; m1.atk = 9; m1.hp = m1.maxHp = 9; }
  else { m0.atk = 7; m0.hp = m0.maxHp = 8; m1.atk = 2; m1.hp = m1.maxHp = 6; }
  p0.minions = [m0]; p1.minions = [m1];
  p0.spells = []; p1.spells = [];
  if (card.type === 'spell') {
    const sp = E.makeInstance(card);
    p0.spells = [sp];
    E.assign(G, 0, 'A', m0.uid); E.assign(G, 1, 'A', m1.uid);
    E.cast(G, 0, 'A', sp.uid);
  } else if (card.type === 'equip') {
    const eq = E.makeInstance(card);
    (m0.equips = m0.equips || []).push(eq);
    E.assign(G, 0, 'A', m0.uid); E.assign(G, 1, 'A', m1.uid);
  } else {
    E.assign(G, 0, 'A', m0.uid); E.assign(G, 1, 'A', m1.uid);
  }
  const logFrom = G.log.length;
  E.revealAndResolve(G, { autoChoice: true });
  const res = G.duel.results.find(r => r.field === 'A');
  const logs = G.log.slice(logFrom).join('\n');
  return { G, res, logs, timeline: (res && res.timeline) || [], events: (res && res.events) || [] };
}

const norm = s => String(s || '').replace(/\s+/g, '').replace(/[「」『』""'']/g, '');

// ── 1. 所有法术：时间线必须有 cast 事件并携带卡牌效果文字 ──
console.log('· 法术施放时间线');
{
  const spells = CARDS.filter(c => c.type === 'spell');
  let miss = 0, noText = 0;
  for (const card of spells) {
    let r;
    try { r = mkDuel(card, {}); } catch (e) { ok(false, `${card.id} ${card.name} 异常：${e.message}`); continue; }
    const cast = r.timeline.find(e => e.kind === 'cast' && e.fn === card.name);
    if (!cast) { miss++; ok(false, `${card.id} ${card.name}：时间线缺少 cast 事件`); continue; }
    if ((card.text || '').trim() && !norm(cast.text)) { noText++; ok(false, `${card.id} ${card.name}：cast 事件缺少效果文字`); }
    if (card.type === 'spell' && !r.events.length && !r.timeline.some(e => e.kind === 'fx')) {
      // 允许无伤害法术，但时间线应至少有 cast；这里只确认事件顺序 cast 在第一条
      ok(r.timeline[0] === cast, `${card.id} ${card.name}：cast 事件应位于时间线开头`);
    }
  }
  ok(miss === 0, `法术 cast 事件缺失 ${miss} 张`);
  ok(noText === 0, `法术 cast 缺少效果文字 ${noText} 张`);
  console.log(`  法术 ${spells.length} 张，cast 事件覆盖 ${spells.length - miss}/${spells.length}`);
}

// ── 2. 所有带触发效果的随从：战吼 / 亡语 / 战后（获胜或战败）必须出现在时间线并带效果文字 ──
console.log('· 随从触发效果时间线');
{
  const mins = CARDS.filter(c => c.type === 'minion' && ((c.fx || []).some(f => ['battlecry', 'deathrattle', 'onWin', 'onLose', 'onEnd'].includes(f.trigger)) || (c.choices || []).length));
  let miss = 0, noText = 0, skipped = 0;
  for (const card of mins) {
    const fx = card.fx || [];
    const needsLose = fx.some(f => ['deathrattle', 'onLose', 'onEnd'].includes(f.trigger));
    const needsWin = fx.some(f => f.trigger === 'onWin');
    const scenarios = [];
    if (needsLose) scenarios.push(true);
    if (needsWin || fx.some(f => f.trigger === 'battlecry') || (card.choices || []).length) scenarios.push(false);
    if (!scenarios.length) scenarios.push(false);
    let hit = null, allLogs = '';
    for (const lose of scenarios) {
      let r;
      try { r = mkDuel(card, { lose }); } catch (e) { ok(false, `${card.id} ${card.name} 异常：${e.message}`); hit = null; break; }
      allLogs += '\n' + r.logs;
      const ev = r.timeline.find(e => (e.kind === 'trig' || e.kind === 'fx') && e.fn === card.name);
      if (ev) { hit = ev; break; }
    }
    if (!hit) {
      // 条件未满足 / 概率未触发 / 被沉默等合法跳过：必须能在日志里找到说明
      const explain = new RegExp(`「${card.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}」[^\\n]*(条件未满足|概率未触发|沉默|未触发|跳过|无效)`).test(allLogs);
      if (explain) { skipped++; continue; }
      miss++; ok(false, `${card.id} ${card.name}：时间线缺少该随从的触发事件（${fx.map(f => f.trigger + ':' + f.op).join(',')}）`);
      continue;
    }
    if ((card.text || '').trim() && !norm(hit.text)) { noText++; ok(false, `${card.id} ${card.name}：触发事件缺少卡牌效果文字`); }
  }
  ok(miss === 0, `随从触发事件缺失 ${miss} 张`);
  ok(noText === 0, `随从触发事件缺少效果文字 ${noText} 张`);
  console.log(`  随从 ${mins.length} 张，覆盖 ${mins.length - miss - skipped}/${mins.length}（合法跳过 ${skipped}）`);
}

// ── 3. 带触发效果的装备：装备触发也要进入时间线并带装备效果文字 ──
console.log('· 装备触发时间线');
{
  const eqs = CARDS.filter(c => c.type === 'equip' && (c.fx || []).some(f => ['battlecry', 'aura', 'onWin', 'onLose', 'onEnd'].includes(f.trigger) && !['atk', 'hp', 'decay', 'slot', 'defense', 'nullify'].includes(f.op)));
  let miss = 0, noText = 0;
  for (const card of eqs) {
    const fx = card.fx || [];
    const lose = fx.some(f => ['onLose', 'onEnd'].includes(f.trigger));
    let r;
    try { r = mkDuel(card, { lose }); } catch (e) { ok(false, `${card.id} ${card.name} 异常：${e.message}`); continue; }
    const ev = r.timeline.find(e => (e.kind === 'trig' || e.kind === 'fx') && e.fn === card.name);
    if (!ev) { miss++; ok(false, `${card.id} ${card.name}：时间线缺少装备触发事件（${fx.map(f => f.trigger + ':' + f.op).join(',')}）`); continue; }
    if ((card.text || '').trim() && !norm(ev.text)) { noText++; ok(false, `${card.id} ${card.name}：装备触发事件缺少效果文字`); }
  }
  ok(miss === 0, `装备触发事件缺失 ${miss} 张`);
  ok(noText === 0, `装备触发缺少效果文字 ${noText} 张`);
  console.log(`  装备 ${eqs.length} 张，覆盖 ${eqs.length - miss}/${eqs.length}`);
}

// ── 4. 时间线语义：伤害明细 events 保持只含伤害；timeline 含非伤害效果；eventLine 可读；flowPlanFor 与权重一致 ──
console.log('· 时间线与回放流程语义');
{
  const card = CARDS.find(c => c.type === 'spell' && (c.fx || []).some(f => f.op === 'gold')) || CARDS.find(c => c.type === 'spell');
  const r = mkDuel(card, {});
  ok(r.events.every(e => e.kind === 'unit' || e.kind === 'base'), 'events 仍只包含伤害事件（兼容旧伤害明细）');
  ok(r.timeline.length >= r.events.length, 'timeline 应包含全部事件（伤害 + 效果 + 施法/触发）');
  const lines = E.fieldEventLines(r.G, r.res);
  ok(lines.length === r.timeline.length, 'fieldEventLines 应与 timeline 一一对应');
  ok(lines.every(s => typeof s === 'string' && s.length > 0), '每条事件都应有可读中文说明');
  const plan = E.flowPlanFor(r.G);
  const item = plan.map['A'];
  const expectW = r.timeline.map(E.flowEvWeight).reduce((a, b) => a + b, 0);
  ok(item && item.span === 2 + expectW, `flowPlanFor 权重之和应与事件匹配（期望 ${2 + expectW}，实际 ${item && item.span}）`);
  ok(E.FLOW_STEP_MS === 1500, `每个事件统一停留 1.5s（FLOW_STEP_MS 应为 1500，实际 ${E.FLOW_STEP_MS}）`);
  ok(['cast', 'trig', 'fx', 'unit', 'base'].every(k => E.flowEvWeight({ kind: k }) === 1), '所有事件类型拍数应一致（每事件 1 拍 × 1.5s）');
}

// ── 5. 非伤害效果（金币 / 回复 / 减攻 / 冻结 / 抽卡）必须带 tag 与结果文字，供前端飘字分类 ──
console.log('· 效果分类与结果文案');
{
  const cases = [
    { op: 'gold', tag: 'resource', re: /金币/ },
    { op: 'heal', tag: 'heal', re: /基地/ },
    { op: 'weak', tag: 'debuff', re: /攻击/ },
    { op: 'freeze', tag: 'debuff', re: /冻结/ },
    { op: 'draw', tag: 'resource', re: /抽/ },
  ];
  for (const c of cases) {
    const card = CARDS.find(x => x.type === 'minion' && (x.fx || []).some(f => f.trigger === 'battlecry' && f.op === c.op && !f.cond && (f.p == null || f.p >= 1)));
    if (!card) { ok(false, `找不到用于验证 ${c.op} 的随从卡`); continue; }
    const r = mkDuel(card, {});
    const ev = r.timeline.find(e => e.kind === 'fx' && e.op === c.op);
    ok(!!ev, `${card.name}（${c.op}）：应记录 fx 事件`);
    if (!ev) continue;
    ok(ev.tag === c.tag, `${card.name}（${c.op}）：tag 应为 ${c.tag}，实际 ${ev.tag}`);
    ok(Array.isArray(ev.res) && ev.res.length > 0 && c.re.test(ev.res.join('')), `${card.name}（${c.op}）：结果文案应可读，实际 ${JSON.stringify(ev.res)}`);
    ok(Array.isArray(ev.tps) && ev.tps.length > 0, `${card.name}（${c.op}）：应标注受影响玩家（前端高亮/飘字）`);
  }
}

if (fails) { console.log(`✗ ${fails} 项失败`); process.exit(1); }
console.log('✓ 全部通过');
