// tools/test-flow.js —— 跑团 / 备战 / 决斗 全流程随机模糊测试（走 Actions 动作层，含非法动作）
// 1) 随机玩家数 / 种族 / 规则配置，完整跑完 跑团 → 备战 → 决斗 → 结束；
// 2) 每一步动作后校验不变量（金币 / 基地血 / 随从格 / 派遣唯一性 / 法术冷却 / 阶段顺序 / 存活一致性等）；
// 3) 夹杂非法动作（未选完就揭晓、未满 10 格进决斗、重复派遣、重复施法、揭晓后操作等），必须被拒绝且不破坏状态。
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
require(path.join(WEB, 'js/actions.js'));
const E = window.Engine;
const A = window.Actions;
const RACES = window.RACES.filter(r => r.id && r.id !== 'neutral').map(r => r.id);
const POOLS = ['minion', 'minion', 'neutral', 'equip', 'spell', 'any'];

let fails = 0;
const problems = [];
const bad = (m) => { fails++; if (problems.length < 40) problems.push(m); };

// 确定性随机
let seed = 20261225;
function rnd() { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }
const pick = arr => arr[Math.floor(rnd() * arr.length)];

function invariants(G, tag) {
  if (!G || !Array.isArray(G.players)) { bad(`${tag}: 对局对象异常`); return; }
  const uids = new Set();
  const scan = (arr, kind, p) => {
    for (const c of arr || []) {
      if (!c || !c.uid) { bad(`${tag}: ${p.name} 的${kind}缺少 uid`); continue; }
      if (uids.has(c.uid)) bad(`${tag}: uid 重复（${c.name}）`);
      uids.add(c.uid);
    }
  };
  for (const p of G.players) {
    if (!Number.isFinite(p.gold) || p.gold < 0) bad(`${tag}: ${p.name} 金币异常 ${p.gold}`);
    if (!Number.isFinite(p.hp) || p.hp < 0) bad(`${tag}: ${p.name} 基地生命异常 ${p.hp}`);
    if (p.alive !== (p.hp > 0)) bad(`${tag}: ${p.name} alive(${p.alive}) 与基地生命(${p.hp}) 不一致`);
    const slots = E.minionSlotCount(p.minions);
    if (slots > E.MINION_CAP + (p.discardNeed || 0)) bad(`${tag}: ${p.name} 随从格超限 ${slots}/${E.MINION_CAP}（discardNeed=${p.discardNeed}）`);
    if (p.pendingCard && slots < E.MINION_CAP && !(p.discardNeed > 0)) bad(`${tag}: ${p.name} 未满格却挂着待处理新卡`);
    scan(p.minions, '随从', p); scan(p.spells, '法术', p); scan(p.equips, '装备', p);
    for (const m of p.minions) {
      if (!Number.isFinite(m.atk) || m.atk < 0) bad(`${tag}: ${p.name}「${m.name}」攻击异常 ${m.atk}`);
      if (!Number.isFinite(m.hp) || !Number.isFinite(m.maxHp) || m.maxHp < 1) bad(`${tag}: ${p.name}「${m.name}」生命异常 ${m.hp}/${m.maxHp}`);
      for (const e of m.equips || []) { if (uids.has(e.uid)) uids.add(e.uid); }
    }
  }
  if (G.phase === 'adventure') {
    const a = G.adventure;
    if (!a || !Array.isArray(a.deck)) { bad(`${tag}: 跑团牌堆异常`); return; }
    if (a.idx < 0 || a.idx > a.deck.length) bad(`${tag}: 跑团进度异常 idx=${a.idx}`);
  }
  if (G.phase === 'duel' && G.duel && !G.duel.revealed) {
    const d = G.duel;
    for (const f of d.fields) {
      const seenMin = new Map(), seenSpell = new Map();
      for (const pid of f.players) {
        const p = G.players[pid]; if (!p) continue;
        const pk = (d.picks[f.id] || {})[pid];
        if (!pk) continue;
        if (pk.minion) {
          if (!p.minions.some(m => m.uid === pk.minion)) bad(`${tag}: 战场 ${f.id} 派遣了不存在的随从（${p.name}）`);
          if (seenMin.has(pk.minion)) bad(`${tag}: 战场 ${f.id} 同一随从被派了两次（${p.name}）`);
          seenMin.set(pk.minion, pid);
          const m = p.minions.find(x => x.uid === pk.minion);
          if (m && m.cdRound === d.round && !d.revealed) bad(`${tag}: ${p.name} 派遣了本大回合冷却中的随从「${m.name}」`);
        }
        if (pk.spell) {
          if (!p.spells.some(s => s.uid === pk.spell)) bad(`${tag}: 战场 ${f.id} 施放了不存在的法术（${p.name}）`);
          if (seenSpell.has(pk.spell)) bad(`${tag}: 战场 ${f.id} 同一法术被派了两次（${p.name}）`);
          seenSpell.set(pk.spell, pid);
        }
      }
    }
    // 同一玩家不能把同一随从 / 法术派到两个战场
    for (const p of G.players) {
      const mins = new Set(), sps = new Set();
      for (const f of d.fields) {
        const pk = (d.picks[f.id] || {})[p.id]; if (!pk) continue;
        if (pk.minion) { if (mins.has(pk.minion)) bad(`${tag}: ${p.name} 把同一随从派到两个战场`); mins.add(pk.minion); }
        if (pk.spell) { if (sps.has(pk.spell)) bad(`${tag}: ${p.name} 把同一法术派到两个战场`); sps.add(pk.spell); }
      }
    }
  }
}

function host(G, name, args) { return A.run(E, G, name, null, args || {}, { host: true }); }
function act(G, pid, name, args) { return A.run(E, G, name, pid, args || {}, {}); }

function runGame(n, cfg) {
  const tag = `局#${n}(${cfg.playerCount}人)`;
  const races = [];
  for (let i = 0; i < cfg.playerCount; i++) races.push(RACES[(n + i * 3) % RACES.length]);
  const seats = races.map((r, i) => ({ name: 'P' + (i + 1), race: r }));
  const r0 = host(null, 'startGame', { seats, cfg });
  if (!r0.ok || !r0.game) { bad(`${tag}: 开局失败 ${r0.msg}`); return null; }
  let G = r0.game;
  invariants(G, tag + ' 开局');

  // ── 跑团 ──
  let guard = 0;
  while (G.phase === 'adventure' && guard++ < 80) {
    const a = G.adventure;
    // 非法：还有玩家没选就揭晓
    if (rnd() < 0.25 && G.players.some(p => p.alive && a.choices[p.id] === undefined)) {
      const before = a.revealed;
      if (host(G, 'revealEvent', {}).ok) bad(`${tag}: 还有人没选就揭晓应被拒绝`);
      if (a.revealed !== before) bad(`${tag}: 被拒绝的揭晓改变了状态`);
    }
    for (const p of G.players) {
      if (!p.alive || a.choices[p.id] !== undefined) continue;
      const ev = E.currentEvent(G, p.id);
      const opts = ev.options.map((o, i) => (o.locked ? -1 : i)).filter(i => i >= 0);
      const r = act(G, p.id, 'choose', { optIdx: opts[Math.floor(rnd() * opts.length)] });
      if (!r.ok) bad(`${tag}: 选择事件失败 ${r.msg}`);
    }
    const r = host(G, 'revealEvent', {});
    if (!r.ok) bad(`${tag}: 揭晓失败 ${r.msg}`);
    // 非法：重复揭晓 / 未揭晓就下一个
    if (rnd() < 0.15) { if (host(G, 'revealEvent', {}).ok) bad(`${tag}: 重复揭晓应被拒绝`); }
    const r2 = host(G, 'nextEvent', {});
    if (!r2.ok) bad(`${tag}: 下一个事件失败 ${r2.msg}`);
    invariants(G, tag + ' 跑团');
  }
  if (G.phase !== 'prep') { bad(`${tag}: 跑团结束应进入备战，实际 ${G.phase}`); return G; }

  // ── 备战 ──
  guard = 0;
  const need = G.players.filter(p => p.alive).map(p => p.id);
  while (G.phase === 'prep' && guard++ < 400) {
    const pid = pick(need);
    const p = G.players[pid];
    const r = rnd();
    if (p.pendingCard) {
      const k = rnd();
      let res;
      if (k < 0.4) res = act(G, pid, 'replace', { uid: pick(p.minions).uid });
      else if (k < 0.7) res = act(G, pid, 'sellPending', {});
      else res = act(G, pid, 'discardPending', {});
      if (!res.ok && /不存在|不能|已/.test(res.msg || '')) { /* 合法拒绝 */ }
      else if (!res.ok) bad(`${tag}: 处理待处理卡失败 ${res.msg}`);
    } else if (p.discardNeed > 0) {
      const m = pick(p.minions);
      const res = rnd() < 0.5 ? act(G, pid, 'sell', { uid: m.uid }) : act(G, pid, 'discard', { uid: m.uid });
      if (!res.ok) bad(`${tag}: 处理多余随从失败 ${res.msg}`);
    } else if (r < 0.45) {
      const res = act(G, pid, 'draw', { pool: pick(POOLS) });
      if (!res.ok && !/金币|不足/.test(res.msg || '')) bad(`${tag}: 抽卡异常失败 ${res.msg}`);
    } else if (r < 0.55) {
      const m = p.minions.find(x => E.upgradeCost(x) !== null && p.gold >= E.upgradeCost(x));
      if (m) { const res = act(G, pid, 'upgrade', { uid: m.uid }); if (!res.ok) bad(`${tag}: 升级失败 ${res.msg}`); }
    } else if (r < 0.65) {
      const e = p.equips[0], m = p.minions.find(x => E.equipSlotsOf(x) > (x.equips || []).length);
      if (e && m) { const res = act(G, pid, 'equip', { equipUid: e.uid, minionUid: m.uid }); if (!res.ok) bad(`${tag}: 装备失败 ${res.msg}`); }
    } else if (r < 0.7) {
      if (!p.minions.length) continue;
      const m = pick(p.minions); const res = act(G, pid, 'sell', { uid: m.uid });
      if (!res.ok) bad(`${tag}: 出售失败 ${res.msg}`);
    } else if (r < 0.75) {
      // 非法：未满 10 格就准备
      if (E.minionSlotCount(p.minions) < E.MINION_CAP) { if (act(G, pid, 'setReady', { ready: true }).ok) bad(`${tag}: 未满 10 格不应允许准备`); }
      else { const res = act(G, pid, 'setReady', { ready: true }); if (!res.ok) bad(`${tag}: 准备失败 ${res.msg}`); }
    } else if (r < 0.8) {
      // 非法：未满 10 格进决斗
      if (host(G, 'startDuel', {}).ok && G.phase === 'duel') {
        const short = G.players.filter(q => q.alive && E.minionSlotCount(q.minions) < E.MINION_CAP);
        if (short.length) bad(`${tag}: 有人未满 10 格却进入了决斗`);
      }
    } else {
      // 兜底：补满 10 格（抽随从 / 中立随从），再准备
      for (let k = 0; k < 30 && G.phase === 'prep' && E.minionSlotCount(p.minions) < E.MINION_CAP; k++) {
        if (p.pendingCard) { act(G, pid, rnd() < 0.5 ? 'sellPending' : 'discardPending', {}); continue; }
        if (p.discardNeed > 0) { act(G, pid, 'discard', { uid: pick(p.minions).uid }); continue; }
        const res = act(G, pid, 'draw', { pool: rnd() < 0.7 ? 'minion' : 'neutral' });
        if (!res.ok && /金币/.test(res.msg || '')) {
          // 没钱：卖一张法术 / 装备 / 随从凑钱
          const sp = p.spells[0], eq = p.equips[0];
          if (sp) act(G, pid, 'sell', { uid: sp.uid });
          else if (eq) act(G, pid, 'sell', { uid: eq.uid });
          else if (p.minions.length > 3) act(G, pid, 'sell', { uid: pick(p.minions).uid });
          else break;
        }
      }
      if (G.phase === 'prep' && E.minionSlotCount(p.minions) >= E.MINION_CAP && !p.pendingCard && !(p.discardNeed > 0)) {
        const res = act(G, pid, 'setReady', { ready: true });
        if (!res.ok) bad(`${tag}: 补满后准备失败 ${res.msg}`);
      }
    }
    invariants(G, tag + ' 备战');
    // 全员准备后应自动进入决斗
    if (G.phase === 'prep' && G.players.filter(q => q.alive).every(q => q.ready) && !G.players.some(q => q.alive && (q.pendingCard || q.discardNeed > 0))) {
      const short = G.players.filter(q => q.alive && E.minionSlotCount(q.minions) < E.MINION_CAP);
      if (short.length) bad(`${tag}: 全员已准备但有人未满 10 格`);
      else if (host(G, 'startDuel', {}).ok) { /* 兜底手动推进 */ }
    }
  }
  if (G.phase !== 'duel') {
    bad(`${tag}: 备战结束应进入决斗，实际 ${G.phase}；` + G.players.map(p => `${p.name}[${p.alive ? '活' : '亡'} 格${E.minionSlotCount(p.minions)} 金${p.gold} 法${p.spells.length} 装${p.equips.length} 待${p.pendingCard ? p.pendingCard.name : '-'} 弃${p.discardNeed || 0} 备${p.ready ? 1 : 0}]`).join(' '));
    return G;
  }

  // ── 决斗 ──
  guard = 0;
  while (G.phase === 'duel' && guard++ < 400) {
    const d = G.duel;
    if (!d.revealed) {
      for (const p of G.players) {
        if (!p.alive) continue;
        // 效果赠卡在满格时会挂起待处理：先处理掉（出售 / 丢弃 / 替换）
        if (p.pendingCard) {
          const k = rnd();
          const r = k < 0.4 ? act(G, p.id, 'sellPending', {}) : k < 0.7 ? act(G, p.id, 'discardPending', {}) : act(G, p.id, 'replace', { uid: pick(p.minions).uid });
          if (!r.ok) bad(`${tag}: 决斗中处理待处理卡失败 ${r.msg}`);
          invariants(G, tag + ' 决斗处理待处理卡');
          if (p.pendingCard) continue;
        }
        const used = new Set();
        for (const f of d.fields) { const pk = (d.picks[f.id] || {})[p.id]; if (pk && pk.minion) used.add(pk.minion); }
        for (const f of d.fields) {
          if (!f.players.includes(p.id)) continue;
          const pk = (d.picks[f.id] || {})[p.id];
          if (pk && pk.minion) continue;
          const cand = p.minions.filter(m => E.minionUsable(G, p.id, m) && !used.has(m.uid));
          if (!cand.length) continue;   // 冷却中无兵可派：该战场按空放处理，不算错误
          const m = pick(cand);
          const res = act(G, p.id, 'assign', { fieldId: f.id, minionUid: m.uid });
          if (!res.ok) bad(`${tag}: 派遣失败 ${res.msg}`);
          used.add(m.uid);
          // 非法：同一随从再派到别的战场
          if (rnd() < 0.1) {
            const other = d.fields.find(x => x.id !== f.id && x.players.includes(p.id));
            if (other) { if (act(G, p.id, 'assign', { fieldId: other.id, minionUid: m.uid }).ok) bad(`${tag}: 同一随从不应能派到两个战场`); }
          }
        }
        // 施法：随机挑一个可用法术
        const sps = p.spells.filter(s => s.cdRound !== d.round && !s.active && !(s.costHp && p.hp <= s.costHp) && !Object.values(d.picks).some(o => o[p.id] && o[p.id].spell === s.uid));
        if (sps.length && rnd() < 0.8) {
          const sp = pick(sps);
          const fields = d.fields.filter(x => x.players.includes(p.id));
          const f = pick(fields);
          const mode = sp.modes && sp.modes.length > 1 ? Math.floor(rnd() * sp.modes.length) : undefined;
          const res = act(G, p.id, 'cast', { fieldId: f.id, spellUid: sp.uid, mode });
          if (!res.ok) bad(`${tag}: 施法失败（${sp.name}）${res.msg}`);
          // 非法：同一法术再施放到另一个战场 / 同大回合重复施放
          if (res.ok && rnd() < 0.3) {
            const other = d.fields.find(x => x.id !== f.id && x.players.includes(p.id));
            if (other && act(G, p.id, 'cast', { fieldId: other.id, spellUid: sp.uid, mode }).ok) bad(`${tag}: 同一法术不应能派到两个战场`);
          }
        }
        // 非法：揭晓前就 nextSub
        if (rnd() < 0.1 && host(G, 'nextSub', {}).ok) bad(`${tag}: 未结算就推进小回合应被拒绝`);
        const res = act(G, p.id, 'setReady', { ready: true });
        if (!res.ok) bad(`${tag}: 决斗准备失败 ${res.msg}`);
      }
      invariants(G, tag + ' 决斗');
      if (!G.duel.revealed) {
        const rr = host(G, 'resolve', {});
        if (!rr.ok) bad(`${tag}: 揭晓结算失败 ${rr.msg}`);
      }
      // #7：结算暂停在抉择时，先验证 nextSub 被拦，再由归属玩家提交选择直至跑完
      for (let cg = 0; G.duel && G.duel.pendingChoice && cg < 40; cg++) {
        if (host(G, 'nextSub', {}).ok) bad(`${tag}: 有待处理抉择时 nextSub 不应成功`);
        const pc = G.duel.pendingChoice;
        if (A.run(E, G, 'battleChoice', (pc.pid + 1) % G.players.length, { choices: [0] }, { host: false }).ok) bad(`${tag}: 非本人提交抉择不应成功`);
        const en = pc.choices.filter(c => c.enabled !== false).map(c => c.index);
        const pool = en.length ? en : pc.choices.map(c => c.index);
        const sel = Array.from({ length: pc.count }, (_, k) => pool[pc.repeat ? k % pool.length : k]);
        const rb = A.run(E, G, 'battleChoice', pc.pid, { choices: sel }, { host: false });
        if (!rb.ok) bad(`${tag}: 提交抉择失败 ${rb.msg}`);
      }
      if (G.duel.pendingChoice || G.duel.resolving) bad(`${tag}: 抉择循环后结算仍未完成`);
      invariants(G, tag + ' 结算后');
    } else {
      const r = host(G, 'nextSub', {});
      if (!r.ok) bad(`${tag}: 推进小回合失败 ${r.msg}`);
      invariants(G, tag + ' 新小回合');
    }
  }
  if (G.phase !== 'over') bad(`${tag}: 对局未在限定步数内结束（phase=${G.phase}，大回合 ${G.duel && G.duel.round}）`);
  else {
    const alive = G.players.filter(p => p.alive);
    if (alive.length > 1) bad(`${tag}: 结束时仍有 ${alive.length} 人存活`);
  }
  return G;
}

const CASES = [
  { playerCount: 2 }, { playerCount: 3 }, { playerCount: 4 },
  { playerCount: 3, suddenFrom: 4 }, { playerCount: 3, cooldownMode: 'strict' },
  { playerCount: 2, twoPlayerThreeLanes: true }, { playerCount: 3, startGold: 40, startHp: 15 },
  { playerCount: 3, startGold: 6 }, { playerCount: 4, startGold: 10, drawCost: 3 },
];
let games = 0;
const ROUNDS = +(process.env.FLOW_ROUNDS || 6);
for (let round = 0; round < ROUNDS; round++) {
  for (const cfg of CASES) { games++; runGame(games, Object.assign({ fReward: true }, cfg)); }
}
console.log(`· 模糊对局 ${games} 局`);
if (problems.length) problems.forEach(p => console.log('  ✗ ' + p));
console.log(fails ? `✗ ${fails} 项失败` : '✓ 全部通过');
process.exit(fails ? 1 : 0);
