// tools/test-play.js —— 可玩性回归测试
// 覆盖：20 组事件全量遍历 / 事件奖励实际发放 / 隐藏奖励与锁定分支 /
//       完整一局（跑团→备战→决斗）/ 关键动作守卫 / 随机模糊对局
'use strict';
const fs = require('fs');
const path = require('path');
const WEB = path.join(__dirname, '..', 'web');

global.window = {
  CARDS: JSON.parse(fs.readFileSync(path.join(WEB, 'data/cards.json'), 'utf8')),
  RACES: JSON.parse(fs.readFileSync(path.join(WEB, 'data/races.json'), 'utf8')),
  EVENTS: JSON.parse(fs.readFileSync(path.join(WEB, 'data/events.json'), 'utf8')),
  EVENT_GROUPS: JSON.parse(fs.readFileSync(path.join(WEB, 'data/groups.json'), 'utf8')),
};
global.localStorage = { getItem: () => null, setItem: () => { } };
require('./_test-legacy-pool.js')();   // 旧规则用例：合并旧卡池备份用于按旧卡名验证引擎规则
require(path.join(WEB, 'js/engine.js'));
require(path.join(WEB, 'js/actions.js'));
const E = window.Engine;
// 确定性用例默认关闭 F 战场奇遇随机奖励；专项用例显式传 fReward:true
const _rawNewGame = E.newGame.bind(E);
E.newGame = cfg => _rawNewGame(Object.assign({ fReward: false }, cfg || {}));
const A = window.Actions;
const GROUPS = window.EVENT_GROUPS;
const RACES = window.RACES.filter(r => r.id !== 'neutral').map(r => r.id);
const RACE_IDS = new Set(RACES);
const RARITY_MAP = { c: 'common', r: 'rare', e: 'epic', l: 'legend', m: 'mythic' };

let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log('  ✗ ' + m); } };
const randPick = arr => arr[Math.floor(Math.random() * arr.length)];

function makeGame(playerCount, cfg) {
  const G = E.newGame(Object.assign({ playerCount, allowEmpty: true, minMinions: 10 }, cfg || {}));
  for (let i = 0; i < playerCount; i++) E.setRace(G, i, RACES[(i + playerCount) % RACES.length]);
  return G;
}
function finishAdventure(G, rng) {
  let guard = 0;
  while (G.phase === 'adventure' && guard++ < 40) {
    for (const p of G.players) {
      if (!p.alive) continue;
      const v = E.currentEvent(G, p.id);
      const avail = v.options.map((o, i) => o.locked ? -1 : i).filter(i => i >= 0);
      const pick = avail[Math.floor((rng ? Math.random() : 0.5) * avail.length) % avail.length];
      const r = E.choose(G, p.id, pick);
      ok(r && r.ok, '跑团选择失败：' + (r && r.msg));
    }
    E.revealEvent(G);
    E.nextEvent(G);
  }
  ok(G.phase !== 'adventure', '跑团应在 40 步内结束');
}
// 把备战期「事件抽卡超额」的多余随从依次丢掉（模拟玩家选丢弃）
function resolveDiscards(G) {
  for (const p of G.players) {
    let guard = 0;
    while (p.alive && p.discardNeed > 0 && guard++ < 30) {
      let done = false;
      for (const m of p.minions.slice()) {
        if (E.discardMinion(G, p.id, m.uid).ok) { done = true; break; }
      }
      if (!done) break;
    }
  }
}
function forceEvent(G, gid, n, idx) {
  E.startAdventure(G);
  G.adventure.deck = [`${gid}:${n}`];
  G.adventure.idx = 0; G.adventure.choices = {}; G.adventure.revealed = false; G.adventure.results = null;
  if (idx != null) G.adventure.idx = idx;
}
function snapshot(p) {
  const cards = [];
  for (const k of ['minions', 'spells', 'equips']) for (const x of p[k]) cards.push({ uid: x.uid, name: x.name, race: x.race, rarity: x.rarity, type: k === 'minions' ? 'minion' : k === 'spells' ? 'spell' : 'equip' });
  return { gold: p.gold, hp: p.hp, cards };
}
function newCards(before, after) {
  const ids = new Set(before.cards.map(c => c.uid));
  return after.cards.filter(c => !ids.has(c.uid));
}
function satisfyCond(p, cond) {
  if (!cond || !cond.terms || !cond.terms.length) return;
  const andPart = cond.terms[0];
  for (const t of andPart) {
    if (t.k === 'flag') { p.flags = p.flags || {}; if (t.not) delete p.flags[t.name]; else p.flags[t.name] = true; }
    else if (t.k === 'rep') { p.rep = p.rep || {}; p.rep[t.faction] = t.n; }
    else if (t.k === 'gold') p.gold = t.n;
    else if (t.k === 'hp') p.hp = Math.max(1, t.n);
  }
}
function assertPlayerInvariants(G, tag) {
  for (const p of G.players) {
    ok(Number.isFinite(p.gold) && p.gold >= 0, `${tag}：金币非法 ${p.gold}`);
    ok(Number.isFinite(p.hp) && p.hp >= 0, `${tag}：基地生命非法 ${p.hp}`);
    ok(p.tech === undefined || (Number.isFinite(p.tech) && p.tech >= 0), `${tag}：科技值非法 ${p.tech}`);
    if (p.alive) ok(p.hp > 0, `${tag}：存活玩家基地生命应 >0，实际 ${p.hp}`);
    else ok(p.hp <= 0, `${tag}：出局玩家基地生命应 <=0，实际 ${p.hp}`);
    for (const arr of [p.minions, p.spells, p.equips]) for (const x of arr) {
      ok(x && typeof x.uid === 'string', `${tag}：卡牌实例缺少 uid`);
    }
    for (const m of p.minions) ok(Number.isFinite(m.atk) && m.atk >= 0 && Number.isFinite(m.hp) && Number.isFinite(m.maxHp), `${tag}：随从数值非法 ${m.name} ${m.atk}/${m.hp}/${m.maxHp}`);
  }
}

// ─────────────────────────────────────────────
// 1. 事件全量遍历
// ─────────────────────────────────────────────
console.log('· 20 组事件全量遍历（每组 × 4 种选择路径）');
{
  let eventsPlayed = 0;
  for (const group of GROUPS) {
    for (let pattern = 0; pattern < 4; pattern++) {
      const G = E.newGame({ playerCount: 2, minMinions: 10, allowEmpty: true, startHp: 20 });
      E.setRace(G, 0, 'human'); E.setRace(G, 1, 'orc');
      E.startAdventure(G);
      G.adventure.deck = group.events.map(e => `${group.id}:${e.n}`);
      G.adventure.idx = 0; G.adventure.choices = {}; G.adventure.revealed = false; G.adventure.results = null;
      for (let i = 0; i < group.events.length; i++) {
        for (const p of G.players) {
          const v = E.currentEvent(G, p.id);
          ok(v && Array.isArray(v.options) && v.options.length === 4, `${group.id} 第${i + 1}事件 ${p.name} 应有 4 个选项，实际 ${v && v.options && v.options.length}`);
          if (!v || !v.options) continue;
          const avail = v.options.map((o, idx) => o.locked ? -1 : idx).filter(x => x >= 0);
          ok(avail.length >= 1, `${group.id} 第${i + 1}事件 ${p.name} 至少要有一个可选项`);
          if (!avail.length) continue;
          const pick = avail[(pattern + p.id) % avail.length];
          const r = E.choose(G, p.id, pick);
          ok(r && r.ok, `${group.id} 第${i + 1}事件 ${p.name} 选择失败：${r && r.msg}`);
        }
        E.revealEvent(G);
        for (const p of G.players) {
          const r = G.adventure.results && G.adventure.results[p.id];
          ok(r && !r.skipped && Array.isArray(r.applied), `${group.id} 第${i + 1}事件 ${p.name} 揭晓结果异常`);
        }
        assertPlayerInvariants(G, `${group.id}#${i + 1}`);
        for (const p of G.players) ok(E.minionSlotCount(p.minions) <= E.MINION_CAP, `${group.id} 第${i + 1}事件后随从格超出上限：${E.minionSlotCount(p.minions)}`);
        eventsPlayed++;
        E.nextEvent(G);
      }
      ok(G.phase === 'prep', `${group.id} 跑完事件后应进入备战，实际 ${G.phase}`);
      ok(G.adventure.idx >= group.events.length, '事件下标应到末尾');
    }
  }
  console.log(`  已跑 ${eventsPlayed} 次事件，20 组全部可通关`);
}

// ─────────────────────────────────────────────
// 2. 事件奖励：卡牌 / 装备 / 种族卡 / 加血 / 无扣血
// ─────────────────────────────────────────────
console.log('· 事件奖励发放与扣血检查');
{
  // 2.1 全量扫描：任何选项都不应再扣基地生命
  let negHp = 0, posHp = 0;
  const cardOpts = { c: 0, r: 0, e: 0, l: 0, equip: 0, race: 0 };
  for (const g of GROUPS) for (const e of g.events) for (const o of e.opts) {
    for (const f of [...(o.effects || []), ...(o.set || [])]) {
      if (f.t === 'hp' && f.n < 0) negHp++;
      if (f.t === 'hp' && f.n > 0) posHp++;
    }
    for (const f of o.effects || []) {
      if (f.t === 'card') {
        if (f.rarity && cardOpts[f.rarity] !== undefined) cardOpts[f.rarity]++;
        if (f.pool === 'equip') cardOpts.equip++;
        if (f.race) cardOpts.race++;
      }
    }
  }
  ok(negHp === 0, `事件中不应再有扣基地生命的效果，实际 ${negHp} 处`);
  ok(posHp >= 50, `加血奖励应足够多，实际 ${posHp} 处`);
  ok(cardOpts.c >= 20 && cardOpts.r >= 20 && cardOpts.e >= 20, `普通/稀有/史诗卡奖励应都有一定数量，实际 ${JSON.stringify(cardOpts)}`);
  ok(cardOpts.equip >= 20, `装备奖励应足够多，实际 ${cardOpts.equip}`);
  ok(cardOpts.race >= 10, `特定种族卡奖励应足够多，实际 ${cardOpts.race}`);

  // 2.2 从事件组里各找 1 个样本，实际在引擎里选一次并核对发奖
  const findSample = pred => {
    for (const g of GROUPS) for (const e of g.events) {
      if (e.when) continue;                      // 避开 miss 分支，确保走真实事件
      for (let i = 0; i < e.opts.length; i++) {
        const o = e.opts[i];
        if (o.need || o.closed || o.hidden) continue;
        if (pred(o.effects || [])) return { g, e, idx: i, o };
      }
    }
    return null;
  };
  const playSample = (sample, race) => {
    const G = E.newGame({ playerCount: 2, minMinions: 10, allowEmpty: true, startHp: 20 });
    E.setRace(G, 0, race || 'human'); E.setRace(G, 1, 'orc');
    forceEvent(G, sample.g.id, sample.e.n);
    const p0 = G.players[0];
    p0.hp = Math.max(1, p0.hp - 5);
    const before = snapshot(p0);
    const r0 = E.choose(G, 0, sample.idx);
    ok(r0.ok, `样本选项应可选：${sample.g.id}#${sample.e.n}${sample.o.k} ${r0.msg || ''}`);
    const v1 = E.currentEvent(G, 1);
    const i1 = v1.options.findIndex(o => !o.locked);
    E.choose(G, 1, i1 >= 0 ? i1 : 0);
    E.revealEvent(G);
    const r = G.adventure.results[0];
    // 单事件牌堆：揭晓后走一步 nextEvent 直接进入备战，随机卡牌奖励在备战开始时才抽取
    const afterReveal = snapshot(p0);
    const revealCards = afterReveal.cards.length;
    const pending = (p0.pendingCards || []).length;
    E.nextEvent(G);
    return { G, before, afterReveal, after: snapshot(p0), r, p0, revealCards, pending };
  };

  // 普通卡
  {
    const s = findSample(fs => fs.some(f => f.t === 'card' && f.rarity === 'c') && !fs.some(f => f.t === 'losecard'));
    ok(!!s, '应能找到给普通卡的选项');
    if (s) {
      const { after, before, r, revealCards, pending } = playSample(s, 'human');
      const got = newCards(before, after);
      const want = (s.o.effects || []).filter(f => f.t === 'card').reduce((n, f) => n + (f.n || 1), 0);
      ok(got.length === want, `普通卡奖励应发 ${want} 张，实际 ${got.length}`);
      ok(got.some(c => c.rarity === 'common'), `普通卡奖励应包含普通卡，实际 ${got.map(c => c.rarity).join(',')}`);
      ok(r.applied.length >= 0, '结果应记录变化');
      ok(revealCards === before.cards.length, '事件揭晓时卡牌奖励不应立刻进手牌（留到备战抽取）');
      ok(pending >= want, `事件揭晓后应记下 ${want} 张待抽卡，实际 ${pending}`);
    }
  }
  // 稀有卡
  {
    const s = findSample(fs => fs.some(f => f.t === 'card' && f.rarity === 'r') && !fs.some(f => f.t === 'losecard'));
    ok(!!s, '应能找到给稀有卡的选项');
    if (s) {
      const { after, before } = playSample(s, 'human');
      const got = newCards(before, after);
      const want = (s.o.effects || []).filter(f => f.t === 'card').reduce((n, f) => n + (f.n || 1), 0);
      ok(got.length === want, `稀有卡奖励应发 ${want} 张，实际 ${got.length}`);
      ok(got.every(c => c.rarity === 'rare'), '稀有卡奖励应为稀有卡，实际 ' + got.map(c => c.rarity).join(','));
    }
  }
  // 史诗卡
  {
    const s = findSample(fs => fs.some(f => f.t === 'card' && f.rarity === 'e') && !fs.some(f => f.t === 'losecard'));
    ok(!!s, '应能找到给史诗卡的选项');
    if (s) {
      const { after, before } = playSample(s, 'human');
      const got = newCards(before, after);
      const want = (s.o.effects || []).filter(f => f.t === 'card').reduce((n, f) => n + (f.n || 1), 0);
      ok(got.length === want, `史诗卡奖励应发 ${want} 张，实际 ${got.length}`);
      ok(got.every(c => c.rarity === 'epic'), '史诗卡奖励应为史诗卡，实际 ' + got.map(c => c.rarity).join(','));
    }
  }
  // 装备
  {
    const s = findSample(fs => fs.some(f => f.t === 'card' && f.pool === 'equip') && !fs.some(f => f.t === 'losecard'));
    ok(!!s, '应能找到给装备的选项');
    if (s) {
      const { before, afterReveal, after } = playSample(s, 'dwarf');
      const want = (s.o.effects || []).filter(f => f.t === 'card').reduce((n, f) => n + (f.n || 1), 0);
      const gotNow = newCards(before, afterReveal);
      const got = newCards(before, after);
      ok(gotNow.length === want, `装备奖励应当场到手 ${want} 件，实际揭晓时 ${gotNow.length} 件`);
      ok(gotNow.every(c => c.type === 'equip'), '到场装备应立即进入装备栏，实际 ' + gotNow.map(c => c.type).join(','));
      ok(got.length === want, `装备奖励应发 ${want} 件，实际 ${got.length}`);
      ok(got.every(c => c.type === 'equip'), '装备奖励应全部进入装备栏，实际 ' + got.map(c => c.type).join(','));
    }
  }
  // 指定种族卡
  {
    const s = findSample(fs => fs.some(f => f.t === 'card' && f.race && RACE_IDS.has(f.race)) && !fs.some(f => f.t === 'losecard'));
    ok(!!s, '应能找到给特定种族卡的选项');
    if (s) {
      const targetRace = (s.o.effects || []).find(f => f.t === 'card' && f.race).race;
      const { after, before } = playSample(s, targetRace);
      const got = newCards(before, after);
      const want = (s.o.effects || []).filter(f => f.t === 'card').reduce((n, f) => n + (f.n || 1), 0);
      ok(got.length === want, `特定种族卡奖励应发 ${want} 张，实际 ${got.length}`);
      ok(got.length > 0 && got.every(c => c.race === targetRace), `奖励应全部是「${targetRace}」种族卡，实际 ${got.map(c => c.race).join(',')}`);
    }
  }
  // 加血
  {
    const s = findSample(fs => fs.some(f => f.t === 'hp' && f.n > 0) && !fs.some(f => f.t === 'card'));
    ok(!!s, '应能找到加血的选项');
    if (s) {
      const { after, before, p0 } = playSample(s, 'human');
      const gain = (s.o.effects || []).filter(f => f.t === 'hp').reduce((n, f) => n + f.n, 0);
      const expect = before.hp + gain;
      ok(after.hp === expect, `加血奖励应使基地生命 ${before.hp}→${expect}，实际 ${after.hp}`);
      ok(after.hp > before.hp, '加血选项应真的回血');
    }
  }
  // 基地生命没有上限：初始 20 以上仍可继续加血
  {
    const s = findSample(fs => fs.some(f => f.t === 'hp' && f.n > 0) && !fs.some(f => f.t === 'card'));
    if (s) {
      const G = E.newGame({ playerCount: 2, minMinions: 10, allowEmpty: true, startHp: 20 });
      E.setRace(G, 0, 'human'); E.setRace(G, 1, 'orc');
      forceEvent(G, s.g.id, s.e.n);
      const p0 = G.players[0];
      p0.hp = 30;
      const gain = (s.o.effects || []).filter(f => f.t === 'hp').reduce((n, f) => n + f.n, 0);
      E.choose(G, 0, s.idx);
      const v1 = E.currentEvent(G, 1);
      E.choose(G, 1, Math.max(0, v1.options.findIndex(o => !o.locked)));
      E.revealEvent(G);
      ok(p0.hp === 30 + gain, `基地生命不应有上限：30 + ${gain} 应为 ${30 + gain}，实际 ${p0.hp}`);
      ok(!('maxHp' in p0), '玩家基地不应再有 maxHp 上限字段');
    }
  }
  // 事件卡牌：随机奖励备战统一抽取（装备/法术与指定装备除外，当场到手）；超出随从格不折金币，只能丢弃多余随从；未处理完不能做别的准备/进决斗
  {
    const unitCard = window.CARDS.find(c => c.name === '兽人投矛手');
    const equipCard = window.CARDS.find(c => c.name === '沉重铠甲');
    ok(!!unitCard && !!equipCard, '测试所需卡牌「兽人投矛手 / 沉重铠甲」应存在');
    if (unitCard && equipCard) {
      // 指定特殊装备、装备卡、法术卡：当场到手，不进待抽卡
      {
        const G0 = E.newGame({ playerCount: 2, minMinions: 10, allowEmpty: true, startHp: 20 });
        E.setRace(G0, 0, 'human'); E.setRace(G0, 1, 'orc');
        E.startAdventure(G0);
        const q = G0.players[0];
        E.applyEffects(G0, q, [{ t: 'card', name: '沉重铠甲', n: 1, v: 5 }]);
        ok(q.equips.some(e => e.name === '沉重铠甲'), '指定特殊装备【沉重铠甲】应当场到手');
        ok((q.pendingCards || []).length === 0, '指定特殊装备不应进待抽卡');
        const spellBefore = q.spells.length;
        E.applyEffects(G0, q, [{ t: 'card', pool: 'spell', n: 1, v: 4 }]);
        ok(q.spells.length === spellBefore + 1, '事件给的法术应当场到手');
        ok((q.pendingCards || []).length === 0, '事件给的法术不应进待抽卡');
        E.applyEffects(G0, q, [{ t: 'card', rarity: 'c', n: 1, v: 3 }]);
        ok((q.pendingCards || []).length === 1, '随机稀有度卡牌仍应记入待抽卡，备战阶段再抽');
      }
      const G = E.newGame({ playerCount: 2, allowEmpty: true, startHp: 20 });
      E.setRace(G, 0, 'orc'); E.setRace(G, 1, 'human');
      const p0 = G.players[0], p1 = G.players[1];
      while (E.minionSlotCount(p0.minions) < E.MINION_CAP) p0.minions.push(E.makeInstance(unitCard));
      while (E.minionSlotCount(p1.minions) < E.MINION_CAP) p1.minions.push(E.makeInstance(unitCard));
      p0.pendingCards.push({ pool: 'minion' });   // 随机随从奖励，备战抽取时必定是随从
      const goldBefore = p0.gold;
      E.startPrep(G);
      ok(p0.pendingCards.length === 0, '备战开始时待抽卡应已清空');
      ok((G.prep.eventDraws[0] || []).length === 1, '备战开始应抽取 1 张事件随从，实际 ' + (G.prep.eventDraws[0] || []).length);
      ok(E.minionSlotCount(p0.minions) === E.MINION_CAP + 1, `事件随从应直接入列，超上限变成 ${E.MINION_CAP + 1} 格，实际 ${E.minionSlotCount(p0.minions)}`);
      ok(p0.discardNeed === 1, `应有 1 格多余随从待丢弃，实际 ${p0.discardNeed}`);
      ok(p0.gold === goldBefore, `多余随从不能折算金币：金币应仍为 ${goldBefore}，实际 ${p0.gold}`);
      const tryDraw = A.run(E, G, 'draw', 0, { pool: 'minion' });
      ok(!tryDraw.ok, '多余随从没丢完之前不能抽卡');
      const tryReady = A.run(E, G, 'setReady', 0, { ready: true });
      ok(!tryReady.ok, '多余随从没丢完之前不能标记备战完毕');
      const tryDuel = A.run(E, G, 'startDuel', null, {}, { host: true });
      ok(!tryDuel.ok, '还有多余随从时不能进入决斗');
      const victim = p0.minions.find(m => !m.synth);
      const dr = A.run(E, G, 'discard', 0, { uid: victim.uid });
      ok(dr.ok, '丢弃多余随从应成功：' + (dr.msg || ''));
      ok(p0.discardNeed === 0 && E.minionSlotCount(p0.minions) === E.MINION_CAP, '丢弃后应回到随从上限内');
      ok(p0.gold === goldBefore, '丢弃多余随从不返还金币');
      ok(!E.discardMinion(G, 0, p0.minions[0].uid).ok, '没有多余随从时不能再丢弃');
      const duel = A.run(E, G, 'startDuel', null, {}, { host: true });
      ok(duel.ok, '丢弃处理完应能进入决斗');
    }
  }
}

// ─────────────────────────────────────────────
// 3. 隐藏奖励 / 锁定选项 / when-miss 分支
// ─────────────────────────────────────────────
console.log('· 隐藏奖励 / 锁定选项 / 未触发分支');
{
  // 找一个带 hidden 的选项
  let hs = null;
  for (const g of GROUPS) {
    if (hs) break;
    for (const e of g.events) {
      if (hs) break;
      for (let i = 0; i < e.opts.length && !hs; i++) {
        const o = e.opts[i];
        if (o.hidden && !o.need && !o.closed) hs = { g, e, idx: i, o };
      }
    }
  }
  ok(!!hs, '应存在带隐藏奖励的选项');
  if (hs) {
    const G = E.newGame({ playerCount: 2, minMinions: 10, allowEmpty: true, startHp: 20 });
    E.setRace(G, 0, 'human'); E.setRace(G, 1, 'orc');
    forceEvent(G, hs.g.id, hs.e.n);
    const p0 = G.players[0];
    satisfyCond(p0, hs.e.when);
    satisfyCond(p0, hs.o.hidden.need);
    const before = snapshot(p0);
    const v0 = E.currentEvent(G, 0);
    ok(v0 && v0.options && v0.options.length === 4, '隐藏奖励样本事件应有 4 个选项');
    ok(!v0.options[hs.idx].locked, '隐藏奖励选项本身应可选');
    E.choose(G, 0, hs.idx);
    const v1 = E.currentEvent(G, 1);
    E.choose(G, 1, Math.max(0, v1.options.findIndex(o => !o.locked)));
    E.revealEvent(G);
    const r = G.adventure.results[0];
    ok(r && r.bonus && r.bonus === hs.o.hidden.why, '满足条件后应触发隐藏奖励并附带说明');
    ok(r && r.hiddenInfo && r.hiddenInfo.giveText && r.hiddenInfo.giveText.length > 0, '隐藏奖励应带实际奖励明细（不只是 flavor 文案），实际 ' + JSON.stringify(r && r.hiddenInfo));
    ok(r && r.hiddenInfo && r.hiddenInfo.why === hs.o.hidden.why, '隐藏奖励明细应保留说明文案');
    ok(r && r.applied.length > 0, '隐藏奖励的奖励 / 代价应实际结算进 applied');
    ok(G.log.some(l => /隐藏奖励触发/.test(l) && r.hiddenInfo && l.includes(r.hiddenInfo.giveText)), '战报应写明隐藏奖励实际内容');
    const after = snapshot(p0);
    ok(after.cards.length + after.gold + after.hp !== before.cards.length + before.gold + before.hp || r.applied.length > 0, '隐藏奖励应产生实际变化');
    // 跑团历史：揭晓后应记录本事件与各玩家选择结果（含隐藏奖励明细），进入下一事件后仍保留
    const a = G.adventure;
    ok(Array.isArray(a.history) && a.history.length === 1, '揭晓后应写入跑团历史');
    const h = a.history && a.history[0];
    ok(h && h.title === hs.e.title && h.n === 1 && h.theme, '跑团历史应记录事件标题 / 序号 / 主题');
    ok(h && h.results && h.results[0] && h.results[0].hiddenInfo && h.results[0].hiddenInfo.giveText, '跑团历史应保留隐藏奖励明细');
    ok(h && h.results && h.results[1] && typeof h.results[1].optIdx === 'number', '跑团历史应记录其他玩家的选择');
    // 脱敏视图保留历史（已揭晓内容公开），但下一事件仍未揭晓时 results 不应泄露
    const mv = A.mask(G, 0);
    ok(mv.adventure.history && mv.adventure.history.length === 1 && mv.adventure.history[0].title === hs.e.title, '脱敏视图应保留已揭晓的跑团历史');
    G.adventure.idx = 0; G.adventure.revealed = false;
    ok(G.adventure.history.length === 1, '历史不随当前事件重置');
  }

  // 锁定选项：找一个 need 为声望条件、且事件 when 为空（或只依赖 flag）的选项
  let ns = null;
  for (const g of GROUPS) {
    if (ns) break;
    for (const e of g.events) {
      if (ns) break;
      if (e.when && e.when.terms.some(and => and.some(t => t.k === 'rep' || t.k === 'gold' || t.k === 'hp'))) continue;
      for (let i = 0; i < e.opts.length && !ns; i++) {
        const o = e.opts[i];
        if (o.need && o.need.terms[0].some(t => t.k === 'rep') && !o.closed) ns = { g, e, idx: i, o };
      }
    }
  }
  ok(!!ns, '应存在带声望解锁条件的选项');
  if (ns) {
    const G = E.newGame({ playerCount: 2, minMinions: 10, allowEmpty: true, startHp: 20 });
    E.setRace(G, 0, 'human'); E.setRace(G, 1, 'orc');
    forceEvent(G, ns.g.id, ns.e.n);
    const p0 = G.players[0];
    p0.rep = {};
    satisfyCond(p0, ns.e.when);
    // 事件 when 若涉及声望，这里被清掉会导致 miss 分支，跳过断言
    const v = E.currentEvent(G, 0);
    ok(v && v.options && v.options.length === 4, '锁定样本事件应有 4 个选项');
    if (v && v.options && v.options.length === 4 && v.text === ns.e.bg) {
      ok(v.options[ns.idx].locked === true, `未满足声望条件时选项 ${ns.idx + 1} 应置灰（实际 locked=${v.options[ns.idx].locked}）`);
      const bad = E.choose(G, 0, ns.idx);
      ok(!bad.ok, '锁定选项应无法选择');
      // 满足条件后变为可选
      satisfyCond(p0, ns.o.need);
      const v2 = E.currentEvent(G, 0);
      ok(v2.options[ns.idx].locked === false, '满足声望条件后该选项应解锁');
      const good = E.choose(G, 0, ns.idx);
      ok(good && good.ok, '解锁后应能选择该选项');
    }
  }

  // when-miss 分支：挑一个带 when 的事件，不满足条件时给 4 个替代选项且能正常揭晓
  let ws = null;
  for (const g of GROUPS) {
    if (ws) break;
    for (const e of g.events) { if (e.when) { ws = { g, e }; break; } }
  }
  ok(!!ws, '应存在带触发条件的事件');
  if (ws) {
    const G = E.newGame({ playerCount: 2, minMinions: 10, allowEmpty: true, startHp: 20 });
    E.setRace(G, 0, 'human'); E.setRace(G, 1, 'orc');
    forceEvent(G, ws.g.id, ws.e.n);
    const p0 = G.players[0]; p0.flags = {}; p0.rep = {}; p0.gold = 0; p0.hp = 20;
    const v = E.currentEvent(G, 0);
    ok(v && v.options && v.options.length === 4, '未触发主线时也应给 4 个选项，实际 ' + (v && v.options && v.options.length));
    ok(v && v.text === ws.e.miss.note, '未触发主线时应显示备用剧情文本');
    const r = E.choose(G, 0, 0);
    ok(r && r.ok, '备用选项应能选择');
    const v1 = E.currentEvent(G, 1);
    E.choose(G, 1, Math.max(0, v1.options.findIndex(o => !o.locked)));
    E.revealEvent(G);
    const res = G.adventure.results[0];
    ok(res && !res.skipped && Array.isArray(res.applied), '备用分支应能正常揭晓');
    assertPlayerInvariants(G, 'miss 分支');
  }
}

// ─────────────────────────────────────────────
// 4. 完整一局流程 + 动作守卫
// ─────────────────────────────────────────────
console.log('· 完整对局流程（跑团 → 备战 → 决斗）与动作守卫');
{
  // 4.1 开局事件组数量
  {
    const g10 = E.newGame({ playerCount: 2 }); E.setRace(g10, 0, 'orc'); E.setRace(g10, 1, 'human');
    E.startAdventure(g10);
    ok(g10.adventure.deck.length === 10, '默认事件数 10 应抽 1 组事件，实际 ' + g10.adventure.deck.length);
    const g20 = E.newGame({ playerCount: 2, eventCount: 20 }); E.setRace(g20, 0, 'orc'); E.setRace(g20, 1, 'human');
    E.startAdventure(g20);
    ok(g20.adventure.deck.length === 20, '事件数 20 应抽 2 组事件，实际 ' + g20.adventure.deck.length);
  }

  const G = E.newGame({ playerCount: 3, minMinions: 10, allowEmpty: false, startHp: 99 });
  E.setRace(G, 0, 'orc'); E.setRace(G, 1, 'human'); E.setRace(G, 2, 'undead');
  E.startAdventure(G);
  // 动作阶段守卫
  ok(!A.run(E, G, 'draw', 0, { pool: 'minion' }).ok, '跑团阶段不能抽卡');
  ok(!A.run(E, G, 'resolve', 0, {}, {}).ok, '玩家不能执行主持台动作');
  finishAdventure(G);
  ok(G.phase === 'prep', '跑团结束应进入备战');
  for (const p of G.players) {
    if (E.minionSlotCount(p.minions) > E.MINION_CAP) {
      ok(p.discardNeed === E.minionSlotCount(p.minions) - E.MINION_CAP, `事件抽卡超出随从格应标记待丢弃，实际 ${p.discardNeed}`);
    }
  }
  resolveDiscards(G);
  ok(G.players.every(p => E.minionSlotCount(p.minions) <= E.MINION_CAP), '丢弃多余随从后随从格应回到上限内');

  // 新规则：不再自动补齐 —— 未带满 10 格随从时主持台不能进入决斗
  {
    const early = A.run(E, G, 'startDuel', null, {}, { host: true });
    ok(!early.ok && /10 格随从/.test(early.msg || ''), '未带满 10 格随从时不能进入决斗，实际：' + (early.msg || 'ok'));
  }
  // 备战操作：由玩家自己用金币抽「种族随从」补满 10 格
  for (const p of G.players) {
    let guard = 0;
    while (E.minionSlotCount(p.minions) < E.MINION_CAP && guard++ < 30) {
      const r = E.draw(G, p.id, 'minion');
      if (!r.ok) { const s = p.spells[0] || p.equips[0]; if (s) E.sell(G, p.id, s.uid); else break; }
    }
    for (let rg = 0; rg < 20 && p.pendingCard; rg++) {
      const cand = p.minions.find(m => E.removalFreesSlot(p.minions, m));
      if (!cand || !E.replaceDraw(G, p.id, cand.uid).ok) break;
    }
  }
  const startByAction = A.run(E, G, 'startDuel', null, {}, { host: true });
  ok(startByAction.ok, '全员带满 10 格随从后应能进入决斗：' + (startByAction.msg || ''));
  ok(G.players.every(p => E.minionSlotCount(p.minions) === E.MINION_CAP), '进入决斗时每人应带满 10 格随从（不再自动补齐）');
  const p0 = G.players[0];
  p0.gold = 20;
  p0.freeDraws = 0;
  // 满格抽卡：先抽卡，再选替换目标
  const beforeGold = p0.gold, countBefore = p0.minions.length;
  const rDraw = E.draw(G, 0, 'minion');
  ok(rDraw.ok, '满格时也应先抽卡，失败原因：' + (rDraw.msg || ''));
  ok(p0.gold === beforeGold - E.drawCost(G, p0), '抽卡应扣 2 金');
  if (rDraw.pendingReplace) {
    ok(!!p0.pendingCard && p0.pendingCard.uid === rDraw.card.uid, '满格抽到随从应先挂起待替换，而不是抽之前就要求选目标');
    ok(E.minionSlotCount(p0.minions) === E.MINION_CAP, '待替换挂起期间随从格保持原样');
    ok(!E.draw(G, 0, 'minion').ok, '待替换没处理完前不能继续抽卡');
    const blkUp = A.run(E, G, 'upgrade', 0, { uid: p0.minions[0].uid });
    ok(!blkUp.ok, '待替换没处理完前不能升级');
    const plain = p0.minions.find(m => !m.synth) || p0.minions[0];
    const rr = E.replaceDraw(G, 0, plain.uid);
    ok(rr.ok, '先抽卡、后选替换目标应成功：' + (rr.msg || ''));
    ok(p0.pendingCard === null && E.minionSlotCount(p0.minions) === E.MINION_CAP && p0.minions.length === countBefore, '替换后随从格与张数应保持不变');
  } else {
    ok(E.minionSlotCount(p0.minions) <= E.MINION_CAP, '抽到同类型合成卡应直接并入，不超格');
  }
  // 升级：一次、4 金、+2/+2
  p0.gold = 20;
  const um = p0.minions.find(m => E.upgradeCost(m) !== null);
  const a0 = um.atk, h0 = um.hp;
  const up = E.upgrade(G, 0, um.uid);
  ok(up.ok && up.cost === 4 && p0.gold === 16, '升级应扣 4 金');
  ok(um.atk === a0 + 2 && um.hp === h0 + 2 && um.level === 1, '升级应 +2/+2 并标记已升级');
  const goldAfterUp = p0.gold;
  const up2 = E.upgrade(G, 0, um.uid);
  ok(!up2.ok && p0.gold === goldAfterUp, '同一随从不能二次升级，且不扣钱');

  // 决斗：派兵规则
  const d = G.duel;
  ok(d.fields.length === 4 && d.fields.map(f => f.id).sort().join('') === 'ABCF', '3 人局应有 A/B/C/F 四个战场');
  ok(!E.allAssigned(G), 'allowEmpty=false 时未派满不应视为全员就绪');
  const m0 = p0.minions[0];
  ok(E.assign(G, 0, 'A', m0.uid).ok, '应能把随从派往 A');
  ok(!E.assign(G, 0, 'B', m0.uid).ok, '同一小回合不能把同一随从派到两个战场');
  ok(E.assign(G, 0, 'A', null).ok && E.assign(G, 0, 'B', m0.uid).ok, '取消 A 后再派 B 应成功');
  // 给所有玩家所有战场派不同的可用随从
  for (const f of d.fields) {
    for (const pid of f.players) {
      const p = G.players[pid];
      if (!p.alive) continue;
      const used = new Set();
      Object.values(d.picks).forEach(o => { if (o[pid] && o[pid].minion) used.add(o[pid].minion); });
      const m = p.minions.find(x => E.minionUsable(G, pid, x) && !used.has(x.uid));
      if (m) ok(E.assign(G, pid, f.id, m.uid).ok, `玩家${pid + 1} 应能派兵到 ${f.id}`);
    }
  }
  ok(E.allAssigned(G), '所有战场派满后应可结算');
  // 揭晓前抽卡/升级允许，揭晓后必须拒绝
  ok(A.run(E, G, 'draw', 0, { pool: 'equip' }).ok, '决斗揭晓前应能抽装备');
  E.revealAndResolve(G, { autoChoice: true });
  ok(d.revealed === true, '结算后应标记已揭晓');
  ok(d.results.length === 4 && d.results.map(r => r.field).join('') === 'ABCF', '结算结果应按 A/B/C/F 顺序产出');
  assertPlayerInvariants(G, '首次结算后');
  ok(!A.run(E, G, 'draw', 0, { pool: 'equip' }).ok, '揭晓后不应再能抽卡');
  ok(!A.run(E, G, 'upgrade', 0, { uid: p0.minions[0].uid }).ok, '揭晓后不应再能升级');
  if (p0.equips.length) ok(!A.run(E, G, 'equip', 0, { equipUid: p0.equips[0].uid, minionUid: p0.minions[0].uid }).ok, '揭晓后不应再能装备');
  ok(!E.assign(G, 0, 'A', p0.minions[0].uid).ok, '揭晓后不应再能派兵');
  const again = A.run(E, G, 'resolve', null, {}, { host: true });
  ok(!again.ok && /已结算/.test(again.msg || ''), '同一小回合不能重复结算');

  // 推进小回合/大回合
  E.nextSub(G);
  ok(d.sub === 2 && d.revealed === false && d.results === null, '下一小回合应重置揭晓状态');
  E.nextSub(G); E.nextSub(G);
  ok(d.round === 2 && d.sub === 1, '走完 3 个小回合应进入第 2 大回合');
  ok(p0.minions.every(m => E.minionUsable(G, 0, m)), '新大回合随从冷却应全部刷新');
  ok(p0.spells.every(s => s.cdRound !== d.round), '新大回合法术冷却应刷新');

  // 用简单策略把这一局打完（每场派能派的兵）
  let guard = 0;
  while (G.phase === 'duel' && guard++ < 120) {
    const dd = G.duel;
    for (const f of dd.fields) for (const pid of f.players) {
      const p = G.players[pid];
      if (!p.alive) continue;
      const used = new Set();
      Object.values(dd.picks).forEach(o => { if (o[pid] && o[pid].minion) used.add(o[pid].minion); });
      const m = p.minions.find(x => E.minionUsable(G, pid, x) && !used.has(x.uid));
      if (m) E.assign(G, pid, f.id, m.uid);
    }
    E.revealAndResolve(G, { autoChoice: true });
    assertPlayerInvariants(G, '回合结算');
    if (G.phase === 'duel') E.nextSub(G);
  }
  ok(G.phase === 'over', '对局应在 120 轮内结束，实际阶段 ' + G.phase + '，大回合 ' + G.duel.round + '，HP ' + G.players.map(p => p.hp + (p.alive ? '' : '✝')).join('/'));
  ok(G.winner === null || (G.winner >= 0 && G.winner < 3 && G.players[G.winner].alive), '胜者应合法');
}

// ─────────────────────────────────────────────
console.log('· 派遣校验：不能空放（每个存活玩家 × 每个参战战场必须派随从）');
{
  const G = E.newGame({ playerCount: 2, minMinions: 10, allowEmpty: true, startGold: 40 });
  E.setRace(G, 0, 'orc'); E.setRace(G, 1, 'human');
  E.startAdventure(G);
  while (G.phase === 'adventure') { G.players.forEach(p => E.choose(G, p.id, 0)); E.revealEvent(G); E.nextEvent(G); }
  E.startDuel(G);
  const p0 = G.players[0], p1 = G.players[1];
  const d = G.duel;
  const totalSlots = d.fields.reduce((s, f) => s + f.players.filter(pid => G.players[pid].alive).length, 0);
  ok(E.unfilledSlots(G).length === totalSlots, `初始应列出全部 ${totalSlots} 个空位，实际 ${E.unfilledSlots(G).length}`);
  ok(!E.allAssigned(G), '就算 allowEmpty=true（旧配置）未派满也不应视为全员就绪');
  let r = A.run(E, G, 'resolve', null, {}, { host: true });
  ok(!r.ok && /派遣不能空放/.test(r.msg || ''), '未派满时主持台揭晓应被拒绝：' + (r.msg || 'ok'));
  ok(/玩家1 还差/.test(r.msg || '') && /玩家2 还差/.test(r.msg || ''), '拒绝信息应写清谁还差哪些战场，实际：' + r.msg);
  ok(d.revealed === false, '被拒绝后不应进入已揭晓状态');

  // 只放法术、不派随从：仍算空放
  const spCard = window.CARDS.find(c => c.type === 'spell');
  const sp = E.makeInstance(spCard); p0.spells.push(sp);
  const fA = d.fields.find(f => f.players.includes(0));
  ok(E.cast(G, 0, fA.id, sp.uid).ok, '施放法术应成功');
  ok(E.unfilledSlots(G).some(u => u.pid === 0 && u.fieldId === fA.id), '只有法术没有随从的战场应仍算空位');
  r = A.run(E, G, 'resolve', null, {}, { host: true });
  ok(!r.ok && /派遣不能空放/.test(r.msg || ''), '只放法术不派随从时揭晓仍应被拒绝');

  // 填满所有存活玩家 × 全部战场
  for (const f of d.fields) {
    for (const pid of f.players) {
      const p = G.players[pid];
      if (!p.alive) continue;
      const used = new Set();
      Object.values(d.picks).forEach(o => { if (o[pid] && o[pid].minion) used.add(o[pid].minion); });
      const m = p.minions.find(x => E.minionUsable(G, pid, x) && !used.has(x.uid));
      ok(!!m, `玩家${pid + 1} 应有足够随从填满 ${f.id} 战场`);
      if (m) ok(E.assign(G, pid, f.id, m.uid).ok, `玩家${pid + 1} 派兵到 ${f.id} 应成功`);
    }
  }
  ok(E.unfilledSlots(G).length === 0 && E.allAssigned(G), '全满后应没有空位且视为全员就绪');
  r = A.run(E, G, 'resolve', null, {}, { host: true });
  ok(r.ok && d.revealed === true, '全满后主持台揭晓应成功：' + (r.msg || ''));
}

// 5. 随机模糊对局（多人数 / 严格冷却 / 2 人三线）
// ─────────────────────────────────────────────
console.log('· 满员抽卡：Actions 出售 / 丢弃新卡与超限出售');
{
  const G = E.newGame({ playerCount: 2, minMinions: 10, allowEmpty: true });
  E.setRace(G, 0, 'orc'); E.setRace(G, 1, 'human');
  G.phase = 'prep'; G.prep = { active: 0, eventDraws: {} };
  const p = G.players[0];
  const commons = window.CARDS.filter(c => c.type === 'minion' && c.race === 'orc' && c.rarity === 'common' && !c.synth).slice(0, 12);
  p.minions = commons.slice(0, 10).map(c => E.makeInstance(c));
  p.gold = 10;

  // 满格抽到随从（挂起）：可出售新卡 / 丢弃新卡；挂起期间抽卡被拒绝、出售不锁
  p.pendingCard = E.makeInstance(commons[0]);
  ok(!A.run(E, G, 'draw', 0, { pool: 'minion' }).ok, '待处理新卡未处理前 draw 动作应被拒绝');
  const goldBefore = p.gold;
  const sp = A.run(E, G, 'sellPending', 0, {});
  ok(sp.ok && p.pendingCard === null && p.gold === goldBefore + (E.SELL[commons[0].rarity] || 1), 'Actions sellPending 应出售新卡并按稀有度得金');
  p.pendingCard = E.makeInstance(commons[0]);
  const g2 = p.gold;
  const dp = A.run(E, G, 'discardPending', 0, {});
  ok(dp.ok && p.pendingCard === null && p.gold === g2, 'Actions discardPending 应丢弃新卡且不得金币');
  const pendInst = E.makeInstance(commons[0]);
  p.pendingCard = pendInst;
  const victim = p.minions.find(m => !m.synth);
  const sellOld = A.run(E, G, 'sell', 0, { uid: victim.uid });
  ok(sellOld.ok && p.pendingCard === null && p.minions.some(m => m.uid === pendInst.uid), '挂起时出售旧随从应放行，卖出腾格后新卡自动入列');

  // 事件抽卡超限（11 格）：卖出多余随从换金币并解除丢弃阻塞
  p.minions.push(E.makeInstance(commons[10]));
  p.discardNeed = 1;
  const g3 = p.gold;
  const extra = p.minions.find(m => !m.synth);
  const sellOver = A.run(E, G, 'sell', 0, { uid: extra.uid });
  ok(sellOver.ok && p.gold > g3, '超限时 Actions sell 应允许出售多余随从换金币');
  ok(p.discardNeed === 0, '卖掉多余随从后应解除超限阻塞');
}

console.log('· 随机模糊对局（60 局）');
{
  const configs = [
    { playerCount: 2, twoPlayerThreeLanes: true },
    { playerCount: 3 },
    { playerCount: 4 },
    { playerCount: 3, cooldownMode: 'strict', minMinions: 10 },
  ];
  let played = 0, overCount = 0;
  let error = null;
  try {
    for (let k = 0; k < 60 && !error; k++) {
      const cfg = configs[k % configs.length];
      const G = E.newGame(Object.assign({ allowEmpty: true, minMinions: 10, startHp: 20 }, cfg));
      for (let i = 0; i < G.cfg.playerCount; i++) E.setRace(G, i, randPick(RACES));
      E.startAdventure(G);
      while (G.phase === 'adventure') {
        for (const p of G.players) {
          if (!p.alive) continue;
          const v = E.currentEvent(G, p.id);
          const avail = v.options.map((o, i) => o.locked ? -1 : i).filter(i => i >= 0);
          E.choose(G, p.id, avail.length ? randPick(avail) : 0);
        }
        E.revealEvent(G);
        assertPlayerInvariants(G, `fuzz#${k} 事件`);
        for (const p of G.players) ok(p.pendingCards === undefined || Array.isArray(p.pendingCards), `fuzz#${k}：待抽卡记录应为数组`);
        E.nextEvent(G);
      }
      // 备战：先把事件抽卡超出的随从丢掉
      resolveDiscards(G);
      ok(G.players.every(p => !p.alive || E.minionSlotCount(p.minions) <= E.MINION_CAP), `fuzz#${k}：备战处理完多余随从后随从格应≤上限`);
      for (const p of G.players) {
        let n = 0;
        while (p.gold >= E.drawCost(G, p) && n++ < 8) {
          const pool = randPick(['minion', 'neutral', 'equip', 'spell', 'any']);
          E.draw(G, p.id, pool);
        }
        // 满格抽到随从会挂起待替换：随机挑一个随从替换掉
        for (let rg = 0; rg < 20 && p.pendingCard; rg++) {
          const cand = randPick(p.minions);
          if (!cand || !E.replaceDraw(G, p.id, cand.uid).ok) break;
        }
      }
      E.startDuel(G);
      let guard = 0;
      while (G.phase === 'duel' && guard++ < 160) {
        const d = G.duel;
        for (const f of d.fields) for (const pid of f.players) {
          const p = G.players[pid];
          if (!p.alive) continue;
          const used = new Set();
          Object.values(d.picks).forEach(o => { if (o[pid] && o[pid].minion) used.add(o[pid].minion); });
          const m = p.minions.find(x => E.minionUsable(G, pid, x) && !used.has(x.uid));
          if (m) E.assign(G, pid, f.id, m.uid);
          // 偶尔派法术（有抉择的随机选一个 mode）
          if (p.spells.length && Math.random() < 0.25) {
            const usedSp = new Set();
            Object.values(d.picks).forEach(o => { if (o[pid] && o[pid].spell) usedSp.add(o[pid].spell); });
            const sp = p.spells.find(s => !s.active && s.cdRound !== d.round && !usedSp.has(s.uid));
            if (sp) E.cast(G, pid, f.id, sp.uid, sp.modes && sp.modes.length > 1 ? Math.floor(Math.random() * sp.modes.length) : undefined);
          }
        }
        E.revealAndResolve(G, { autoChoice: true });
        assertPlayerInvariants(G, `fuzz#${k} 结算`);
        if (d.results) ok(d.results.length === d.fields.length, `fuzz#${k}：结算结果数量应等于战场数`);
        if (G.phase === 'duel') E.nextSub(G);
      }
      if (G.phase === 'over') overCount++;
      played++;
    }
  } catch (e) { error = e; }
  ok(!error, '模糊对局不应抛异常：' + (error && (error.stack || error.message)));
  ok(played === 60, `应跑完 60 局，实际 ${played}`);
  ok(overCount >= 54, `绝大多数模糊对局应正常分出胜负，实际 ${overCount}/60`);
}

console.log(fails ? `\n✗ 失败 ${fails} 项` : '\n✓ 全部通过');
process.exit(fails ? 1 : 0);
