// tools/build-groups.js
// 读取 data/src/groups/g*.js → 校验（结构 + 因果闭环 + 平衡）→ 产出
//   web/data/groups.json / groups.js   （引擎用）
//   docs/事件组全览.md                 （给人读）
//
// 用法：node tools/build-groups.js [--no-doc]
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'data', 'src', 'groups');
const OUT = path.join(ROOT, 'web', 'data');
const DOC = path.join(ROOT, 'docs', '事件组全览.md');

const errors = [];
const warns = [];
const err = m => errors.push(m);
const warn = m => warns.push(m);

// ───────── 常量 ─────────
const FACTIONS = ['orc', 'human', 'undead', 'elf', 'naga', 'dragon', 'demon', 'troll', 'dwarf', 'elemental',
  'guild', 'merc', 'cult', 'scholar', 'smuggler'];
const FACTION_CN = {
  orc: '兽族', human: '人族', undead: '亡灵', elf: '精灵', naga: '娜迦', dragon: '巨龙',
  demon: '恶魔', troll: '巨魔', dwarf: '矮人', elemental: '元素',
  guild: '灰烬商盟', merc: '自由佣兵团', cult: '蚀界教团', scholar: '三环学社', smuggler: '海上走私者',
};
const RISKS = ['稳', '中', '险', '赌'];
const CARD_BY_NAME = {};
try {
  JSON.parse(fs.readFileSync(path.join(OUT, 'cards.json'), 'utf8')).forEach(c => { CARD_BY_NAME[c.name] = c; });
} catch (e) { /* 首次构建前 cards.json 可能还不存在 */ }
const RARITY_CN_SHORT = { c: '普通', r: '稀有', e: '史诗', l: '传说', m: '神话' };
const REP_MAX = 5;

// 估值表（与 docs/事件体系.md §3.5 一致）
const VAL = { gold: 1, hp: 1.5, pool: 4, neutral: 3.5, rarity: { c: 3, r: 5, e: 8, l: 12, m: 18 }, losecard: -4, buffA: 2, buffH: 1.5, lvl: 5, free: 3, rep: 1.5 };

// ───────── 效果解析 ─────────
function parseFx(str, where) {
  const out = [];
  if (str == null || str === '') return out;
  for (const raw of String(str).split(',')) {
    const s = raw.trim();
    if (!s) continue;
    let m;
    if ((m = s.match(/^g([+-]\d+)$/))) out.push({ t: 'gold', n: +m[1], v: m[1] * VAL.gold });
    else if ((m = s.match(/^h([+-]\d+)$/))) out.push({ t: 'hp', n: +m[1], v: m[1] * VAL.hp });
    else if ((m = s.match(/^c:(minion|spell|equip|any)(?::(\d+))?$/))) out.push({ t: 'card', pool: m[1], n: m[2] ? +m[2] : 1, v: VAL.pool * (m[2] ? +m[2] : 1) });
    else if ((m = s.match(/^c:neutral(?::(\d+))?$/))) out.push({ t: 'card', pool: 'neutral', n: m[1] ? +m[1] : 1, v: VAL.neutral * (m[1] ? +m[1] : 1) });
    // 指定种族的卡（如 c:troll）——非可选种族（巨魔/矮人/元素）的卡只能靠事件奖励拿到
    else if ((m = s.match(/^c:(orc|human|undead|elf|naga|dragon|demon|troll|dwarf|elemental)(?::(\d+))?$/))) out.push({ t: 'card', race: m[1], n: m[2] ? +m[2] : 1, v: VAL.pool * (m[2] ? +m[2] : 1) });
    else if ((m = s.match(/^c:([crelm])(?::(\d+))?$/))) out.push({ t: 'card', rarity: m[1], n: m[2] ? +m[2] : 1, v: VAL.rarity[m[1]] * (m[2] ? +m[2] : 1) });
    // 指定卡名的奖励（如 ncard:沉重铠甲）：直接获得那张卡
    else if ((m = s.match(/^ncard:(.+)$/))) {
      const c = CARD_BY_NAME[m[1].trim()];
      if (!c) err(`${where}：未知卡名「${m[1].trim()}」`);
      else {
        const rm = { common: 'c', rare: 'r', epic: 'e', legend: 'l', mythic: 'm' }[c.rarity] || 'c';
        out.push({ t: 'card', name: c.name, cardType: c.type, rarity: rm, n: 1, v: VAL.rarity[rm] || VAL.pool });
      }
    }
    else if ((m = s.match(/^lc(?::(\d+))?$/))) out.push({ t: 'losecard', n: m[1] ? +m[1] : 1, v: VAL.losecard * (m[1] ? +m[1] : 1) });
    else if ((m = s.match(/^b([+-]?\d+)\/([+-]?\d+)$/))) out.push({ t: 'buff', a: +m[1], h: +m[2], v: m[1] * VAL.buffA + m[2] * VAL.buffH });
    else if ((m = s.match(/^lvl\+(\d+)$/))) out.push({ t: 'lvl', n: +m[1], v: VAL.lvl * +m[1] });
    else if ((m = s.match(/^free:(\d+)$/))) out.push({ t: 'free', n: +m[1], v: VAL.free * +m[1] });
    else if ((m = s.match(/^rep:(\w+)([+-]\d+)$/))) {
      if (!FACTIONS.includes(m[1])) err(`${where}：未知势力 ${m[1]}`);
      if (Math.abs(+m[2]) > 3) err(`${where}：声望单次变化 ${m[2]} 超过上限 3（规则 12）`);
      out.push({ t: 'rep', faction: m[1], n: +m[2], v: m[2] * VAL.rep });
    }
    else if ((m = s.match(/^flag:([\w-]+)$/))) out.push({ t: 'flag', name: m[1], v: 0 });
    else if ((m = s.match(/^unflag:([\w-]+)$/))) out.push({ t: 'unflag', name: m[1], v: 0 });
    else err(`${where}：未知效果 "${s}"`);
  }
  return out;
}
const valOf = list => list.reduce((s, f) => s + (f.v || 0), 0);

// 把效果列表写成给人看的结算摘要（用于事件文档 / 界面揭晓）
function fxRef(fxList) {
  const parts = [];
  let gold = 0;   // 金币正负合并成一条净额，避免「获得 2 金币；失去 1 金币；失去 4 金币」这种拆分
  for (const f of fxList || []) {
    if (!f) continue;
    const n = f.n || 1;
    switch (f.t) {
      case 'gold': gold += n; break;
      case 'hp': parts.push(`基地生命 ${n > 0 ? '+' : ''}${n}`); break;
      case 'rep': parts.push(`${FACTION_CN[f.faction] || f.faction}声望 ${n > 0 ? '+' : ''}${n}`); break;
      case 'card': {
        if (f.name) {
          const c = CARD_BY_NAME[f.name];
          const unit = c && c.type === 'equip' ? '件装备' : c && c.type === 'spell' ? '张法术' : '张随从';
          parts.push(`获得 ${n} ${unit}【${f.name}】`);
        } else if (f.rarity) {
          parts.push(`获得 ${n} 张${RARITY_CN_SHORT[f.rarity] || ''}卡`);
        } else if (f.pool) {
          const pool = { minion: '种族随从', neutral: '中立随从', spell: '法术', equip: '装备', any: '随机卡牌' }[f.pool] || '卡牌';
          parts.push(`获得 ${n} 张${pool}`);
        } else if (f.race) {
          parts.push(`获得 ${n} 张${FACTION_CN[f.race] || f.race}卡`);
        }
        break;
      }
      case 'losecard': parts.push(`失去 ${n} 张随机卡`); break;
      case 'buff': parts.push(`随机随从 ${f.a >= 0 ? '+' : ''}${f.a}/${f.h >= 0 ? '+' : ''}${f.h}`); break;
      case 'lvl': parts.push(`随机随从升级 ×${n}`); break;
      case 'free': parts.push(`免费抽卡 ×${n}`); break;
      default: break; // flag / unflag 属于剧情标记，不写成奖励
    }
  }
  if (gold) parts.unshift(gold > 0 ? `获得 ${gold} 金币` : `失去 ${-gold} 金币`);
  return parts.length ? parts.join('；') : '无直接属性变化（影响后续剧情）';
}

// ───────── 条件解析 ─────────
function parseCond(str, where) {
  if (!str) return null;
  const terms = [];
  for (const orPart of String(str).split('|')) {
    const ands = [];
    for (const raw of orPart.split('&')) {
      const s = raw.trim();
      if (!s) continue;
      let m;
      if ((m = s.match(/^(!?)flag:([\w-]+)$/))) ands.push({ k: 'flag', name: m[2], not: m[1] === '!' });
      else if ((m = s.match(/^rep\.(\w+)(>=|<=|>|<|=)([+-]?\d+)$/))) {
        if (!FACTIONS.includes(m[1])) err(`${where}：条件里未知势力 ${m[1]}`);
        ands.push({ k: 'rep', faction: m[1], op: m[2], n: +m[3] });
      }
      else if ((m = s.match(/^(gold|hp)(>=|<=|>|<|=)(\d+)$/))) ands.push({ k: 'res', res: m[1], op: m[2], n: +m[3] });
      else err(`${where}：无法解析条件 "${s}"`);
    }
    if (!ands.length) err(`${where}：空条件`);
    terms.push(ands);
  }
  return { raw: String(str), terms };
}

// ───────── 读取 ─────────
if (!fs.existsSync(SRC)) {
  console.error(`✗ 找不到 ${SRC}`);
  process.exit(1);
}
const files = fs.readdirSync(SRC).filter(f => /^g\d+\.js$/.test(f)).sort();
const groups = [];
const titles = new Map();

for (const f of files) {
  const g = require(path.join(SRC, f));
  const gid = g.id || f.replace(/\.js$/, '');
  const G = `${gid}`;
  if (!g.name) err(`${G}：缺 name`);
  if (!g.summary) err(`${G}：缺 summary`);
  if (!g.chain) err(`${G}：缺 chain`);
  if (g.focus && !FACTIONS.includes(g.focus)) err(`${G}：focus 未知势力 ${g.focus}`);

  if (!Array.isArray(g.events) || g.events.length !== 10) {
    err(`${G}：事件数应为 10，实际 ${g.events ? g.events.length : 0}`);
    continue;
  }

  // 状态定义/消费表：defAt[flag] = 最早定义的事件号；repTouched[faction] = 最早改动的事件号
  const flagDef = new Map();
  const repTouched = new Map();
  const flagUsed = new Map();
  const repUsed = new Map();

  const noteDef = (fxList, n) => {
    for (const x of fxList) {
      if (x.t === 'flag' && !flagDef.has(x.name)) flagDef.set(x.name, n);
      if (x.t === 'rep' && !repTouched.has(x.faction)) repTouched.set(x.faction, n);
    }
  };
  const noteUse = (cond, n) => {
    if (!cond) return;
    for (const ands of cond.terms) for (const t of ands) {
      if (t.k === 'flag') { if (!flagUsed.has(t.name)) flagUsed.set(t.name, n); }
      if (t.k === 'rep' && !repUsed.has(t.faction)) repUsed.set(t.faction, n);
    }
  };

  const events = [];
  let evSum = 0, optCount = 0, hiddenCount = 0;
  const repTotals = {};

  g.events.forEach((ev, i) => {
    const n = i + 1;
    const E = `${G} 事件${n}`;
    if (ev.n !== n) err(`${E}：编号应为 ${n}，实际 ${ev.n}`);
    if (!ev.title) err(`${E}：缺 title`);
    if (!ev.bg) err(`${E}：缺 bg`);
    if (titles.has(ev.title)) err(`${E}：事件重名「${ev.title}」（与 ${titles.get(ev.title)} 冲突）`);
    titles.set(ev.title, E);

    const when = parseCond(ev.when, `${E}.when`);
    if (when && !ev.miss) err(`${E}：有 when 就必须有 miss（保住编号不跳号）`);
    if (ev.miss && !ev.miss.note) err(`${E}：miss 缺 note`);
    if (ev.miss && ev.miss.opts !== undefined) {
      if (!Array.isArray(ev.miss.opts) || ev.miss.opts.length !== 4 || ev.miss.opts.some(s => typeof s !== 'string' || !s.trim())) {
        err(`${E}：miss.opts 必须是 4 个非空选项文案`);
      }
    }
    if (when && ev.miss && !Array.isArray(ev.miss.opts)) err(`${E}：有 when 的 miss 必须写 opts（4 个未卷入时的选项）`);
    const missFx = ev.miss ? parseFx(ev.miss.fx, `${E}.miss.fx`) : null;
    // miss 发生在事件开始时，消费的是更早的状态；不定义新状态

    if (!Array.isArray(ev.opts) || ev.opts.length !== 4) {
      err(`${E}：选项数应为 4，实际 ${ev.opts ? ev.opts.length : 0}`);
      return;
    }

    const opts = [];
    const evs = [];
    let refsEarlier = !!when;
    noteUse(when, n);
    const evRep = {}; // 本事件里，单个选项对各势力的最大 |Δ|

    ev.opts.forEach((o, k) => {
      const K = 'ABCD'[k];
      const O = `${E}${K}`;
      if (o.k !== K) err(`${O}：k 应为 ${K}，实际 ${o.k}`);
      if (!o.label) err(`${O}：缺 label`);
      if (!RISKS.includes(o.risk)) err(`${O}：risk 必须是 ${RISKS.join('/')}，实际 ${o.risk}`);
      if (typeof o.p !== 'number' || o.p <= 0 || o.p > 1) err(`${O}：p 必须在 (0,1]，实际 ${o.p}`);
      if (!o.long) err(`${O}：缺 long（长期影响说明）`);

      const ok = parseFx(o.ok, `${O}.ok`);
      const fail = parseFx(o.fail, `${O}.fail`);
      const set = parseFx(o.set, `${O}.set`);
      if (!ok.length && !fail.length) err(`${O}：ok 与 fail 不能同时为空（规则 7）`);

      const need = parseCond(o.need, `${O}.need`);
      const closed = parseCond(o.closed, `${O}.closed`);
      noteUse(need, n); noteUse(closed, n);
      if (need || closed) refsEarlier = true;

      let hidden = null;
      if (o.hidden) {
        hiddenCount++;
        const hNeed = parseCond(o.hidden.need, `${O}.hidden.need`);
        const give = parseFx(o.hidden.give, `${O}.hidden.give`);
        const cost = parseFx(o.hidden.cost, `${O}.hidden.cost`);
        if (!hNeed) err(`${O}.hidden：缺 need（规则 9）`);
        if (!give.length) err(`${O}.hidden：缺 give`);
        if (!cost.length) err(`${O}.hidden：缺 cost（规则 8，隐藏奖励必须有代价）`);
        if (!o.hidden.why) err(`${O}.hidden：缺 why`);
        const net = valOf(give) + valOf(cost);
        if (net < 1 || net > 7) err(`${O}.hidden：净值 ${net.toFixed(1)} 不在 [1,7] 内（规则 8）`);
        noteUse(hNeed, n);
        noteDef(give, n); noteDef(cost, n);
        hidden = { need: hNeed, give, cost, why: o.hidden.why, net };
      }

      noteDef(ok, n); noteDef(fail, n); noteDef(set, n);

      const ev = o.p * valOf(ok) + (1 - o.p) * valOf(fail) + valOf(set);
      evSum += ev; optCount++;
      evs.push({ K, risk: o.risk, ev });
      // 一个事件只选一个选项，所以按「单个选项的最大 |Δ|」累计，才接近实际一局的变化幅度
      const optRep = {};
      for (const x of ok.concat(fail, set)) if (x.t === 'rep') optRep[x.faction] = (optRep[x.faction] || 0) + Math.abs(x.n);
      Object.entries(optRep).forEach(([fac, v]) => { evRep[fac] = Math.max(evRep[fac] || 0, v); });

      const hiddenCostGold = hidden ? hidden.cost.filter(x => x.t === 'gold' && x.n < 0).reduce((s, x) => s + x.n, 0) : 0;
      const fixed = fixedFx({ okFx: ok, failFx: fail, p: o.p, hiddenCostGold, need, closed, hidden, risk: o.risk });
      opts.push({
        k: K, label: o.label, risk: o.risk, p: o.p,
        ok: o.ok || '', fail: o.fail || '', set: o.set || '', long: o.long,
        res: o.res || o.long, ref: o.ref || fxRef([...fixed, ...set]),
        need: o.need || null, closed: o.closed || null,
        okFx: ok, failFx: fail, setFx: set, hidden, hiddenCostGold, ev: +ev.toFixed(2),
      });
    });

    // 规则 3：至少一个稳且必成
    if (!opts.some(o => o.risk === '稳' && o.p === 1)) err(`${E}：至少要有一个 risk=稳 且 p=1 的保底选项（规则 3）`);
    // 规则 3b：保底选项必须永远可选（不被 need / closed 挡住），否则玩家可能无路可走
    if (!opts.some(o => !o.need && !o.closed)) err(`${E}：至少要有一个不受 need/closed 限制的选项（规则 3b）`);
    if (!opts.some(o => o.risk === '稳' && o.p === 1 && !o.need && !o.closed)) err(`${E}：保底选项（稳 + p=1）必须永远可选（规则 3b）`);
    // 规则 4：EV 极差
    const evList = evs.map(x => x.ev);
    const spread = Math.max(...evList) - Math.min(...evList);
    if (spread > 6) err(`${E}：选项 EV 极差 ${spread.toFixed(1)} > 6（规则 4）`);
    // 规则 5：风险溢价
    const safeEv = Math.min(...evs.filter(x => x.risk === '稳').map(x => x.ev));
    evs.filter(x => x.risk === '险' || x.risk === '赌').forEach(x => {
      if (x.ev < safeEv - 0.5) err(`${E}${x.K}：${x.risk} 档 EV ${x.ev.toFixed(1)} 低于稳档 ${safeEv.toFixed(1)} − 0.5（规则 5）`);
    });
    // 软提示
    evs.forEach(x => { if (x.ev < -1) warn(`${E}${x.K}：EV ${x.ev.toFixed(1)} 为纯亏，除非解锁关键分支否则应重设计`); });
    Object.entries(evRep).forEach(([fac, v]) => { repTotals[fac] = (repTotals[fac] || 0) + v; });

    // 规则 11：n≥2 必须引用前面的状态
    if (n >= 2 && !refsEarlier) err(`${E}：事件 ${n} 没有引用任何前面事件留下的状态（规则 11）`);

    events.push({
      n, title: ev.title, bg: ev.bg,
      when: when ? when.raw : null, whenCond: when,
      miss: ev.miss ? { note: ev.miss.note, opts: ev.miss.opts || null, fx: ev.miss.fx || '', fxList: missFx } : null,
      opts,
    });
  });

  // 规则 10：标记闭环
  for (const [name, at] of flagDef) {
    const usedAt = flagUsed.get(name);
    if (usedAt === undefined) err(`${G}：标记 ${name}（事件${at} 定义）从未被任何条件消费（规则 10）`);
    else if (usedAt <= at) err(`${G}：标记 ${name} 在事件${at} 定义，却在事件${usedAt} 就被消费——必须先定义后使用（规则 10）`);
  }
  // 条件里引用了没定义过的标记
  for (const [name, at] of flagUsed) {
    if (!flagDef.has(name)) err(`${G}：事件${at} 的条件引用了从未定义的标记 ${name}（规则 10）`);
  }
  // 声望条件必须是被本组改动过的势力
  for (const [fac, at] of repUsed) {
    if (!repTouched.has(fac)) err(`${G}：事件${at} 的条件引用了本组从未改动过的势力声望 rep.${fac}（规则 11）`);
    else if (repTouched.get(fac) >= at) err(`${G}：rep.${fac} 在事件${repTouched.get(fac)} 才首次改动，却在事件${at} 就被引用`);
  }

  // 规则 8：隐藏奖励数量
  if (hiddenCount < 2 || hiddenCount > 3) err(`${G}：隐藏奖励应为 2~3 个，实际 ${hiddenCount}（规则 8）`);
  // 规则 6：组平均 EV
  const avgEv = optCount ? evSum / optCount : 0;
  if (avgEv < 2 || avgEv > 6) err(`${G}：组平均 EV ${avgEv.toFixed(2)} 不在 [2,6] 内（规则 6）`);
  // 软提示：声望累计
  Object.entries(repTotals).forEach(([fac, tot]) => {
    if (tot > 12) warn(`${G}：rep.${fac} 累计变化幅度 ${tot}，容易把玩家锁死在极端档位`);
  });

  groups.push({ id: gid, name: g.name, focus: g.focus || '', summary: g.summary, chain: g.chain, events, avgEv: +avgEv.toFixed(2), hiddenCount });
}

// ───────── 输出 ─────────
console.log('—— 事件组构建 ——');
console.log('事件组数:', groups.length);
console.log('事件总数:', groups.reduce((s, g) => s + g.events.length, 0));
console.log('选项总数:', groups.reduce((s, g) => s + g.events.reduce((a, e) => a + e.opts.length, 0), 0));
console.log('隐藏奖励:', groups.reduce((s, g) => s + g.hiddenCount, 0));
groups.forEach(g => console.log(`  ${g.id} ${g.name.padEnd(10, '　')} 平均EV ${String(g.avgEv).padStart(5)}  隐藏 ${g.hiddenCount}`));

fs.mkdirSync(OUT, { recursive: true });
// 旧稿的 p 只作为迁移数值权重，不进入游戏数据，也不参与运行时判定。
function fixedFx(o) {
  const numeric = new Set(['gold', 'hp', 'rep', 'free', 'lvl']);
  const fx = o.okFx.map(x => numeric.has(x.t) && x.n > 0 && x.t !== 'rep'
    ? { ...x, n: Math.max(1, Math.round(x.n * o.p)) } : x);
  for (const x of o.failFx) {
    if (x.t !== 'gold' && x.t !== 'hp') continue;
    const n = Math.round(x.n * (1 - o.p));
    if (n < 0) fx.push({ t: x.t, n });
  }
  // 不可拆分的高价值奖励保留，但把旧稿的风险折成固定成本。
  const premium = o.okFx.filter(x => x.t === 'card' || x.t === 'buff').reduce((sum, x) => sum + x.v, 0);
  const fee = Math.round(premium * (1 - o.p));
  if (fee) fx.push({ t: 'gold', n: -fee });
  // 金币合并为一笔净值，且任何选项的净金币损失最多 2（惩罚不再叠加成一串扣款）；
  // 若该选项还挂着隐藏奖励的金币代价，基础扣款收紧到「连同隐藏代价合计仍不超过 2」。
  const gold = fx.filter(x => x.t === 'gold').reduce((s, x) => s + x.n, 0);
  const rest = fx.filter(x => x.t !== 'gold');
  const hcg = o.hiddenCostGold != null ? o.hiddenCostGold
    : (o.hidden && Array.isArray(o.hidden.cost) ? o.hidden.cost.filter(x => x.t === 'gold' && x.n < 0).reduce((s, x) => s + x.n, 0) : 0);
  const floor = -2 - hcg;
  let net = Math.max(floor, gold);
  // 金币奖励封顶 +4，按选项难度（稳 / 中 / 险 / 赌）分档：
  //   普通选项：稳 +1、中 +2、险 +3、赌 +4；
  //   联动选项（need / closed / hidden）：在难度档基础上 +1 档，封顶 +4（稳 +2、中 +3、险/赌 +4）。
  if (net > 0) {
    const linked = !!(o.need || o.closed || o.hidden);
    const baseTier = ({ '稳': 1, '中': 2, '险': 3, '赌': 4 })[o.risk] || 1;
    net = Math.min(4, baseTier + (linked ? 1 : 0));
  }
  return net ? [{ t: 'gold', n: net }, ...rest] : rest;
}

const slim = groups.map(g => ({
  id: g.id, name: g.name, focus: g.focus, summary: g.summary, chain: g.chain,
  events: g.events.map(e => ({
    n: e.n, title: e.title, bg: e.bg, when: e.whenCond,
    miss: e.miss ? { note: e.miss.note, opts: e.miss.opts || null, fx: e.miss.fxList } : null,
    opts: e.opts.map(o => ({
      k: o.k, label: o.label,
      effects: fixedFx(o), set: o.setFx, long: o.long, res: o.res, ref: o.ref,
      need: parseCond(o.need, o.label), closed: parseCond(o.closed, o.label),
      hidden: o.hidden ? { need: o.hidden.need, give: o.hidden.give, cost: o.hidden.cost, why: o.hidden.why } : null,
    })),
  })),
}));
fs.writeFileSync(path.join(OUT, 'groups.json'), JSON.stringify(slim));
fs.writeFileSync(path.join(OUT, 'groups.js'), 'window.EVENT_GROUPS=' + JSON.stringify(slim) + ';');

// ───────── 可读全览文档 ─────────
if (!process.argv.includes('--no-doc') && !errors.length) {
  const cond = s => (s ? '`' + s + '`' : '—');
  const fx = s => (s ? '`' + s + '`' : '—');
  let md = `# 事件组全览（自动生成）\n\n> 由 \`tools/build-groups.js\` 生成，请勿手改。数据源：\`data/src/groups/g*.js\`。\n> 规则与格式见 \`docs/事件体系.md\`，世界观见 \`docs/世界观.md\`。\n\n`;
  md += `共 ${groups.length} 组 / ${groups.reduce((s, g) => s + g.events.length, 0)} 事件 / ${groups.reduce((s, g) => s + g.events.reduce((a, e) => a + e.opts.length, 0), 0)} 选项 / ${groups.reduce((s, g) => s + g.hiddenCount, 0)} 个隐藏奖励。\n\n`;
  md += `## 目录\n\n| 组 | 名称 | 主线 | 平均EV | 隐藏奖励 |\n|---|---|---|---|---|\n`;
  groups.forEach(g => { md += `| [${g.id}](#${g.id}) | ${g.name} | ${FACTION_CN[g.focus] || g.focus} | ${g.avgEv} | ${g.hiddenCount} |\n`; });
  md += `\n---\n\n`;
  groups.forEach(g => {
    md += `<a id="${g.id}"></a>\n## ${g.id} · ${g.name}\n\n`;
    md += `**主线势力**：${FACTION_CN[g.focus] || g.focus}　|　**平均 EV**：${g.avgEv}　|　**隐藏奖励**：${g.hiddenCount} 个\n\n`;
    md += `**梗概**：${g.summary}\n\n**因果链**：${g.chain}\n\n`;
    g.events.forEach(e => {
      md += `### ${g.id}-${e.n}　${e.title}\n\n${e.bg}\n\n`;
      if (e.when) {
        md += `- **触发条件**：${cond(e.when)}\n- **未触发时**：${e.miss ? e.miss.note + (e.miss.fx ? '（' + '`' + e.miss.fx + '`' + '）' : '') : '—'}\n`;
        if (e.miss && e.miss.opts) md += `  - 未卷入时的选项：${e.miss.opts.map((s, i) => `${'ABCD'[i]} ${s}`).join(' / ')}\n`;
        md += `\n`;
      }
      e.opts.forEach(o => {
        const gate = [o.need ? '需 ' + cond(o.need) : '', o.closed ? '禁 ' + cond(o.closed) : ''].filter(Boolean).join('；');
        md += `- **${o.k} ${o.label}**${gate ? `（${gate}）` : ''}：${o.res || o.long} → ${o.ref || fxRef([...fixedFx(o), ...o.setFx])}\n`;
      });
      md += `\n`;
      e.opts.filter(o => o.hidden).forEach(o => {
        md += `> **隐藏奖励（${o.k}）**　触发：${cond(o.hidden.need.raw)}　奖励：${fx(o.hidden.give.map(x => rawOf(x)).join(','))}　代价：${fx(o.hidden.cost.map(x => rawOf(x)).join(','))}　净值 ${o.hidden.net.toFixed(1)}\n>\n> ${o.hidden.why}\n\n`;
      });
    });
    md += `---\n\n`;
  });
  fs.writeFileSync(DOC, md);
  console.log(`✓ 已生成 ${path.relative(ROOT, DOC)}`);
}

// 把解析后的效果还原成原始写法（用于文档）
function rawOf(x) {
  switch (x.t) {
    case 'gold': return 'g' + (x.n > 0 ? '+' : '') + x.n;
    case 'hp': return 'h' + (x.n > 0 ? '+' : '') + x.n;
    case 'card': return x.name ? 'ncard:' + x.name : 'c:' + (x.rarity || x.pool) + (x.n > 1 ? ':' + x.n : '');
    case 'losecard': return 'lc' + (x.n > 1 ? ':' + x.n : '');
    case 'buff': return `b${x.a >= 0 ? '+' : ''}${x.a}/${x.h >= 0 ? '+' : ''}${x.h}`;
    case 'lvl': return 'lvl+' + x.n;
    case 'free': return 'free:' + x.n;
    case 'rep': return `rep:${x.faction}${x.n > 0 ? '+' : ''}${x.n}`;
    case 'flag': return 'flag:' + x.name;
    case 'unflag': return 'unflag:' + x.name;
    default: return '';
  }
}

if (warns.length) {
  console.log(`\n提示 ${warns.length} 条：`);
  warns.slice(0, 40).forEach(w => console.log('  · ' + w));
}
if (errors.length) {
  console.log(`\n✗ 错误 ${errors.length} 条：`);
  errors.slice(0, 80).forEach(e => console.log('  ' + e));
  process.exit(1);
}
console.log('\n✓ 构建成功 → web/data/groups.json');
