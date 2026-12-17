/* 种族纷争 · 卡牌导入器 DSL
 * 把一段简易文本（一张或多张卡牌）编译成游戏运行时使用的卡牌对象（结构同 web/data/cards.json，带 custom:true，id 以 uc 开头）。
 * 浏览器：window.CardDSL；Node：module.exports（服务器用 sanitizeCard / validatePool 校验存档）。
 * 语法说明见 docs/卡牌导入器.md，示例见 SAMPLE_DSL。
 */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory();
  else root.CardDSL = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const RACES = ['orc', 'human', 'undead', 'elf', 'naga', 'dragon', 'demon', 'troll', 'dwarf', 'elemental', 'neutral'];
  const RACE_CN = {
    orc: '兽族', human: '人族', undead: '亡灵', elf: '精灵', naga: '娜迦', dragon: '巨龙',
    demon: '恶魔', troll: '巨魔', dwarf: '矮人', elemental: '元素', neutral: '中立',
  };
  const RARITIES = ['common', 'rare', 'epic', 'legend', 'mythic'];
  const RARITY_CN = { common: '普通', rare: '稀有', epic: '史诗', legend: '传说', mythic: '神话' };
  const RARITY_MAP = {
    c: 'common', r: 'rare', e: 'epic', l: 'legend', m: 'mythic',
    common: 'common', rare: 'rare', epic: 'epic', legend: 'legend', mythic: 'mythic',
    '普通': 'common', '稀有': 'rare', '史诗': 'epic', '传说': 'legend', '神话': 'mythic',
  };
  const TYPE_MAP = {
    minion: 'minion', spell: 'spell', equip: 'equip',
    '随从': 'minion', '法术': 'spell', '装备': 'equip',
  };
  const TYPE_CN = { minion: '随从', spell: '法术', equip: '装备' };
  const KW_ALLOWED = ['battlecry', 'deathrattle', 'enrage', 'grow', 'evo', 'synth', 'combo', 'elem', 'tech', 'ctrl', 'revive'];
  // 内置稀有度参考上限（只做提示，不阻止导入）
  const CAP = { common: 5, rare: 7, epic: 9, legend: 11, mythic: 13 };
  const NERF_ATK = { common: 2, rare: 3, epic: 3, legend: 4, mythic: 5 };
  // 法术速度自动估算（与 tools/build-cards.js 一致）
  const SPEED_BASE = { nullify: 0, freeze: 10, dmg: 20, weak: 38, atk: 45, hp: 47, heal: 62, siege: 78, gold: 90, draw: 94 };
  const SPEED_PER_POWER = { dmg: 4, heal: 3, siege: 3, atk: 2, hp: 2, gold: 2 };
  const MAX_FX = 12;
  const MAX_CARDS = 30;

  const SAMPLE_DSL = `# ── 示例：一次可写多张卡（每张以「卡牌: 卡名」开头）──
卡牌: 雪原狼骑
类型: 随从
种族: orc
稀有度: 传说
攻击: 4
生命: 5
效果: kb:dmg2, grow1/1
文本: 战吼：对敌方随从造成 2 点伤害。成长：每获胜一次，永久 +1/+1。

卡牌: 冰封雪线
类型: 法术
种族: neutral
稀有度: 稀有
速度: 18
效果: freeze, dmg2
文本: 冻结敌方随从（本场无法攻击），并对其造成 2 点伤害。

卡牌: 狼王战斧
类型: 装备
种族: orc
稀有度: 传说
效果: atk+3@perm, decay1
文本: 攻击力 +3（永久）。每次使用后，装备加成 -1。
`;

  function normalizeType(s) {
    const k = String(s || '').trim().toLowerCase();
    return TYPE_MAP[k] || TYPE_MAP[String(s || '').trim()] || '';
  }
  function normalizeRace(s) {
    const t = String(s || '').trim();
    if (!t) return '';
    if (RACES.includes(t.toLowerCase())) return t.toLowerCase();
    for (const k of RACES) if (RACE_CN[k] === t) return k;
    return '';
  }
  function normalizeRarity(s) {
    const t = String(s || '').trim();
    return RARITY_MAP[t.toLowerCase()] || RARITY_MAP[t] || '';
  }
  function hashStr(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return (h >>> 0).toString(36);
  }
  function isInt(n) { return typeof n === 'number' && Number.isFinite(n) && Math.floor(n) === n; }

  // ───────── 效果 / 关键字解析（对齐 tools/build-cards.js 的语法） ─────────
  const OPS = {
    dmg: /^dmg(\d+)$/, siege: /^siege(\d+)$/, heal: /^heal(\d+)$/,
    gold: /^gold(\d+)$/, draw: /^draw(\d+)$/,
  };
  const STAT_RE = /^(atk|hp|weak)([+-]?\d+)(?:@(battle|round|next|perm))?(?:~(\d+))?$/;
  const PLAIN = ['freeze', 'nullify'];
  const TRIGGER_OPS = ['dmg', 'siege', 'heal', 'gold', 'atk', 'hp'];      // 战吼 / 亡语支持的操作
  const SPELL_OPS = ['dmg', 'siege', 'heal', 'gold', 'draw', 'atk', 'hp', 'weak', 'freeze', 'nullify'];
  const DUR_OK = ['battle', 'round', 'next', 'perm'];

  function fxText(f) {
    const OP_TEXT = {
      dmg: n => `对敌方随从造成 ${n} 点伤害`,
      siege: n => `对敌方基地造成 ${n} 点伤害`,
      heal: n => `为己方基地恢复 ${n} 点生命`,
      atk: n => n > 0 ? `攻击力 +${n}` : `攻击力 ${n}`,
      hp: n => n > 0 ? `生命 +${n}` : `生命 ${n}`,
      weak: n => `敌方随从攻击力 -${n}`,
      gold: n => `获得 ${n} 金币`,
      draw: n => `抽 ${n} 张牌`,
      freeze: () => '冻结敌方随从（本场无法攻击）',
      nullify: () => '否决敌方本场法术与一个生效中的永久法术',
      enrage: n => `受伤后攻击力 +${n}`,
      decay: n => `每次使用后，装备加成 -${n}`,
      slot: n => `特殊：可额外装备 ${n} 件`,
    };
    const base = OP_TEXT[f.op] ? OP_TEXT[f.op](f.n) : null;
    if (!base) return null;
    let t = base;
    if (['atk', 'hp', 'weak'].includes(f.op)) {
      const DUR_TEXT = { battle: '（临时）', round: '（本大回合）', next: '（下一回合生效）', perm: '（永久）' };
      t += DUR_TEXT[f.dur || 'battle'] || '';
    }
    if (f.p != null && f.p < 1) t = `${Math.round(f.p * 100)}% 概率：${t}`;
    return t;
  }

  function buildText(card) {
    if (card.modes && card.modes.length) {
      const labels = ['①', '②', '③', '④'];
      const opts = card.modes.map((m, i) => `${labels[i] || '•'} ${m.fx.map(fxText).join('，')}`).join('；');
      return `持续性法术，每次施放都要选择：${opts}。`;
    }
    const parts = [];
    const grouped = {};
    for (const f of card.fx || []) {
      const key = f.trigger === 'battlecry' ? '战吼' : f.trigger === 'deathrattle' ? '亡语' : null;
      const txt = fxText(f);
      if (!txt) continue;
      if (key) (grouped[key] = grouped[key] || []).push(txt);
      else parts.push(txt);
    }
    for (const k of ['战吼', '亡语']) if (grouped[k]) parts.push(`${k}：${grouped[k].join('，')}`);
    if (card.grow) parts.push(`成长：每获胜一次，永久 +${card.grow.a}/+${card.grow.h}`);
    if (card.evo) parts.push(`进化：累计获胜 ${card.evo.wins} 场后进化为「${card.evo.to}」`);
    if (card.tech) parts.push(`科技 ${card.tech}：参战时人族科技 +${card.tech}（人族科技达 3/6/10 点解锁全族加成）`);
    if (card.ctrl) parts.push(`控场 ${card.ctrl}：本小回合其他战场上的敌方随从攻击力 -${card.ctrl}`);
    if (card.revive) parts.push('复活：首次阵亡时以 1 点生命复活（整局一次）');
    if (card.synth) {
      if (card.synth.kind === 'elem') parts.push(`元素材料（${card.synth.tier} 阶）：集齐 ${card.synth.need} 张同阶元素材料，合成为「${card.synth.to}」`);
      else if (card.synth.kind === 'combo') parts.push(`组合[${card.synth.type}]：集齐 ${card.synth.need} 个部件，合体为「${card.synth.to}」`);
      else parts.push(`合成[${card.synth.type}]：集齐 ${card.synth.need} 张同类型合成卡，合成为「${card.synth.to}」`);
    }
    return parts.join('。') + (parts.length ? '。' : '');
  }

  // 解析一条操作（属性 / 伤害 / 等）。allowedOps 用来按卡牌类型限制。
  function pushOp(list, raw, trigger, type, where, errs, extra) {
    const o = String(raw || '').trim();
    if (!o) return true;
    const allowProb = extra && extra.allowProb;
    let m = o.match(STAT_RE);
    if (m) {
      const op = m[1], n = +m[2];
      if (!allowProb && m[4]) { errs.push(`${where}：战吼/亡语等触发效果不支持 ~概率（「${o}」）`); return false; }
      if (op === 'weak' && n <= 0) { errs.push(`${where}：weak 数值必须大于 0（「${o}」）`); return false; }
      if (op !== 'weak' && !/^[+-]/.test(m[2])) { errs.push(`${where}：${op} 必须带正负号（「${o}」，例：${op}+2）`); return false; }
      const fx = { trigger, op, n, dur: m[3] || (trigger === 'aura' ? 'perm' : 'battle') };
      if (type === 'equip' && op === 'weak') { errs.push(`${where}：装备不支持 weak（只支持 atk±N / hp±N）`); return false; }
      if (type === 'equip' && fx.dur === 'battle') { errs.push(`${where}：装备只能使用 @round / @next / @perm（或省略 = @perm），不能 @battle（「${o}」）`); return false; }
      if (m[4]) {
        const pct = +m[4];
        if (pct < 1 || pct > 100) { errs.push(`${where}：概率须在 1~100（「${o}」）`); return false; }
        fx.p = pct / 100;
      }
      list.push(fx);
      return true;
    }
    for (const [name, re] of Object.entries(OPS)) {
      m = o.match(re);
      if (m) {
        const n = +m[1];
        if (n < 1 || n > 20) { errs.push(`${where}：${name} 数值应在 1~20（「${o}」）`); return false; }
        if (n > 10) errs.push(`${where}：${name} 数值 ${n} 偏大（建议 ≤10，仍会导入）`);
        if (trigger === 'battlecry' || trigger === 'deathrattle') {
          if (!TRIGGER_OPS.includes(name)) { errs.push(`${where}：战吼/亡语不支持「${name}」（可用：dmg / siege / heal / gold / atk / hp）`); return false; }
        } else if (type === 'spell') {
          if (!SPELL_OPS.includes(name)) { errs.push(`${where}：法术效果不支持「${name}」`); return false; }
          if (name === 'draw' && n > 5) { errs.push(`${where}：抽牌最多 5 张（「${o}」）`); return false; }
        } else {
          errs.push(`${where}：${type === 'equip' ? '装备' : '随从'}不支持「${o}」`); return false;
        }
        list.push({ trigger, op: name, n });
        return true;
      }
    }
    if (PLAIN.includes(o)) {
      if (trigger === 'battlecry' || trigger === 'deathrattle') { errs.push(`${where}：战吼/亡语不支持「${o}」（可用：dmg / siege / heal / gold / atk / hp）`); return false; }
      if (type !== 'spell') { errs.push(`${where}：只有法术能使用「${o}」`); return false; }
      list.push({ trigger, op: o, n: 1 });
      return true;
    }
    return false;
  }

  function parseMods(str, type, where, errs) {
    const kw = [];
    const fx = [];
    const modes = [];
    let evo = null, grow = null, synth = null, tech = 0, ctrl = 0, revive = false;
    if (!str || !String(str).trim()) return { kw, fx, modes, evo, grow, synth, tech, ctrl, revive };
    const bareTrigger = type === 'spell' ? 'cast' : type === 'equip' ? 'aura' : null;
    for (const raw of String(str).replace(/，/g, ',').split(',')) {
      const t = raw.trim();
      if (!t) continue;
      let m;
      if ((m = t.match(/^evo(\d+):(.+)$/))) {
        if (type !== 'minion') { errs.push(`${where}：只有随从卡能使用进化词条「${t}」`); continue; }
        const wins = +m[1];
        if (wins < 1 || wins > 9) { errs.push(`${where}：进化所需胜场应为 1~9（「${t}」）`); continue; }
        if (!m[2].trim()) { errs.push(`${where}：进化缺少目标卡名（「${t}」）`); continue; }
        evo = { wins, to: m[2].trim() };
        kw.push('evo'); continue;
      }
      if ((m = t.match(/^grow(\d+)\/(\d+)$/))) {
        if (type !== 'minion') { errs.push(`${where}：只有随从卡能使用成长词条「${t}」`); continue; }
        const a = +m[1], h = +m[2];
        if (a > 9 || h > 9) { errs.push(`${where}：成长数值过大（「${t}」）`); continue; }
        grow = { a, h }; kw.push('grow'); continue;
      }
      if ((m = t.match(/^(kb|dr):(.+)$/))) {
        if (type !== 'minion') { errs.push(`${where}：只有随从卡能使用战吼/亡语（「${t}」）`); continue; }
        const trigger = m[1] === 'kb' ? 'battlecry' : 'deathrattle';
        let bad = false;
        for (const op of m[2].split('|')) {
          const be = errs.length;
          if (!pushOp(fx, op, trigger, type, where, errs, { allowProb: false })) {
            if (errs.length === be) errs.push(`${where}：未知战吼/亡语效果「${op.trim()}」`);
            bad = true;
          }
        }
        if (!bad) kw.push(trigger);
        continue;
      }
      if ((m = t.match(/^ch:(.+)$/))) {
        if (type !== 'spell') { errs.push(`${where}：只有法术能使用抉择效果（「${t}」）`); continue; }
        const alts = m[1].split('|');
        if (alts.length < 2 || alts.length > 4) { errs.push(`${where}：抉择效果需要 2~4 个分支，用 | 隔开（「${t}」）`); continue; }
        let bad = false;
        for (const alt of alts) {
          const af = [];
          const be = errs.length;
          if (!pushOp(af, alt.trim(), 'cast', type, where, errs, { allowProb: true }) || !af.length) {
            if (errs.length === be) errs.push(`${where}：抉择分支无效「${alt.trim()}」`);
            bad = true;
          } else modes.push({ fx: af });
        }
        if (bad) modes.length = 0;
        continue;
      }
      if ((m = t.match(/^syn:([^:]+):(\d+):(.+)$/))) {
        if (type !== 'minion') { errs.push(`${where}：只有随从卡能使用合成词条「${t}」`); continue; }
        const need = +m[2];
        if (need < 2 || need > 5) { errs.push(`${where}：合成需求应为 2~5 张（「${t}」）`); continue; }
        if (!m[1].trim() || !m[3].trim()) { errs.push(`${where}：合成词条缺少类型或目标（「${t}」）`); continue; }
        synth = { type: m[1].trim(), need, to: m[3].trim(), kind: 'syn' }; kw.push('synth'); continue;
      }
      if ((m = t.match(/^combo:([^:]+):(\d+):(.+)$/))) {
        if (type !== 'minion') { errs.push(`${where}：只有随从卡能使用组合词条「${t}」`); continue; }
        const need = +m[2];
        if (need < 2 || need > 5) { errs.push(`${where}：组合需求应为 2~5 个（「${t}」）`); continue; }
        synth = { type: m[1].trim(), need, to: m[3].trim(), kind: 'combo' }; kw.push('combo'); continue;
      }
      if ((m = t.match(/^elem:(\d+):(.+)$/))) {
        if (type !== 'minion') { errs.push(`${where}：只有随从卡能使用元素材料「${t}」`); continue; }
        const tier = +m[1];
        if (tier < 1 || tier > 3) { errs.push(`${where}：元素材料阶数应为 1~3（「${t}」）`); continue; }
        if (!m[2].trim()) { errs.push(`${where}：元素材料缺少目标（「${t}」）`); continue; }
        synth = { type: `元素材料·${tier}阶`, need: 3, to: m[2].trim(), kind: 'elem', tier }; kw.push('elem'); continue;
      }
      if ((m = t.match(/^tech(\d+)$/))) {
        if (type !== 'minion') { errs.push(`${where}：只有随从卡能使用科技「${t}」`); continue; }
        const n = +m[1]; if (n < 1 || n > 9) { errs.push(`${where}：科技数值应为 1~9（「${t}」）`); continue; }
        tech = Math.max(tech, n); kw.push('tech'); continue;
      }
      if ((m = t.match(/^ctrl(\d+)$/))) {
        if (type !== 'minion') { errs.push(`${where}：只有随从卡能使用控场「${t}」`); continue; }
        const n = +m[1]; if (n < 1 || n > 9) { errs.push(`${where}：控场数值应为 1~9（「${t}」）`); continue; }
        ctrl = Math.max(ctrl, n); kw.push('ctrl'); continue;
      }
      if (t === 'revive') {
        if (type !== 'minion') { errs.push(`${where}：只有随从卡能使用复活词条`); continue; }
        revive = true; kw.push('revive'); continue;
      }
      if ((m = t.match(/^enrage(\d+)$/))) {
        if (type !== 'minion') { errs.push(`${where}：只有随从卡能使用激怒「${t}」`); continue; }
        const n = +m[1]; if (n < 1 || n > 9) { errs.push(`${where}：激怒数值应为 1~9（「${t}」）`); continue; }
        kw.push('enrage'); fx.push({ trigger: 'passive', op: 'enrage', n }); continue;
      }
      if (type === 'equip') {
        if ((m = t.match(/^decay(\d+)$/))) {
          const n = +m[1]; if (n < 1 || n > 9) { errs.push(`${where}：耐久损耗应为 1~9（「${t}」）`); continue; }
          fx.push({ trigger: 'aura', op: 'decay', n }); continue;
        }
        if ((m = t.match(/^slot\+?(\d+)$/))) {
          const n = +m[1]; if (n < 1 || n > 2) { errs.push(`${where}：额外装备件数应为 1~2（「${t}」）`); continue; }
          fx.push({ trigger: 'aura', op: 'slot', n }); continue;
        }
      }
      if (bareTrigger) {
        const before = fx.length;
        const be = errs.length;
        if (!pushOp(fx, t, bareTrigger, type, where, errs, { allowProb: true })) {
          if (errs.length === be) errs.push(`${where}：未知${TYPE_CN[type]}效果「${t}」（${type === 'spell' ? '可用 dmgN / siegeN / healN / goldN / drawN / atk±N@dur / hp±N@dur / weakN / freeze / nullify / ch:…' : '装备可用 atk±N / hp±N（可带 @round / @next / @perm / ~概率）/ decayN / slotN'}）`);
          continue;
        }
        if (fx.length > before) continue;
        continue;
      }
      errs.push(`${where}：未知随从词条「${t}」（可用：kb:效果 / dr:效果 / evoN:目标 / growA/H / enrageN / techN / ctrlN / revive / syn:类型:N:目标 / combo:类型:N:目标 / elem:阶:目标）`);
    }
    return { kw, fx, modes, evo, grow, synth, tech, ctrl, revive };
  }

  function spellSpeed(card) {
    const all = (card.fx || []).concat((card.modes || []).flatMap(m => m.fx));
    const speeds = all.map(f => {
      const base = SPEED_BASE[f.op];
      if (base === undefined) return null;
      const per = SPEED_PER_POWER[f.op] || 0;
      return base + Math.max(0, (f.n || 1) - 1) * per;
    }).filter(x => x !== null && x !== undefined);
    if (!speeds.length) return 50;
    return Math.min(100, Math.max(0, Math.max(...speeds)));
  }

  // ───────── 编译：文本 DSL → 卡牌列表 ─────────
  function compile(text, options) {
    options = options || {};
    const errs = [], warns = [];
    const existing = Array.isArray(options.cards) ? options.cards : null;
    const src = String(text == null ? '' : text).replace(/^\uFEFF/, '');
    const trimmed = src.trim();
    if (!trimmed) return { ok: false, cards: [], errors: ['内容为空：请写一张或多张卡牌（可点「载入示例」看写法）'], warnings: [] };

    // JSON 导入：编译好的卡牌对象（数组或单张；结构同 cards.json / server/custom-cards.json）
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      let j;
      try { j = JSON.parse(trimmed); } catch (e) { return { ok: false, cards: [], errors: ['JSON 解析失败：' + e.message], warnings: [] }; }
      const arr = Array.isArray(j) ? j : [j];
      if (!arr.length) return { ok: false, cards: [], errors: ['JSON 数组为空'], warnings: [] };
      if (arr.length > MAX_CARDS) return { ok: false, cards: [], errors: [`一次最多导入 ${MAX_CARDS} 张卡`], warnings: [] };
      const clean = [];
      arr.forEach((raw, i) => {
        const r = sanitizeCard(raw);
        if (!r.ok) r.errors.forEach(e => errs.push(`第 ${i + 1} 张：${e}`));
        else clean.push(r.card);
      });
      if (errs.length) return { ok: false, cards: [], errors: errs, warnings: [] };
      const ctx = { existing: existing || [], newCards: clean, errs };
      checkBatch(ctx);
      resolveTargets(ctx);
      if (errs.length) return { ok: false, cards: [], errors: errs, warnings: [] };
      return { ok: true, cards: ctx.newCards, errors: [], warnings: ['已按 JSON 格式导入'] };
    }

    const rawCards = [];
    let cur = null;
    const lines = src.split(/\r?\n/);
    const newCard = (name, ln) => {
      cur = { name: String(name).trim(), line: ln, typeStr: '', raceStr: '', rarityStr: '', atkStr: '', hpStr: '', speedStr: '', fxStr: '', textLines: [], idStr: '' };
      rawCards.push(cur);
    };
    for (let i = 0; i < lines.length; i++) {
      const ln = i + 1;
      let line = lines[i].trim();
      if (!line || line.startsWith('#') || line.startsWith('//')) continue;
      let m;
      if ((m = line.match(/^(卡牌|卡名|名称|name)\s*[:：]\s*(.+)$/i))) { newCard(m[2], ln); continue; }
      if (!cur) { errs.push(`第 ${ln} 行：要先写「卡牌: 卡名」，再写这张卡的字段（${line.slice(0, 16)}）`); continue; }
      if ((m = line.match(/^(类型|type)\s*[:：]\s*(.*)$/i))) { cur.typeStr = m[2].trim(); continue; }
      if ((m = line.match(/^(种族|race)\s*[:：]\s*(.*)$/i))) { cur.raceStr = m[2].trim(); continue; }
      if ((m = line.match(/^(稀有度|rarity)\s*[:：]\s*(.*)$/i))) { cur.rarityStr = m[2].trim(); continue; }
      if ((m = line.match(/^(攻击|攻击力|atk)\s*[:：]\s*(.*)$/i))) { cur.atkStr = m[2].trim(); continue; }
      if ((m = line.match(/^(生命|血量|hp)\s*[:：]\s*(.*)$/i))) { cur.hpStr = m[2].trim(); continue; }
      if ((m = line.match(/^(速度|speed)\s*[:：]\s*(.*)$/i))) { cur.speedStr = m[2].trim(); continue; }
      if ((m = line.match(/^(效果|effects|fx)\s*[:：]\s*(.*)$/i))) { cur.fxStr = cur.fxStr ? cur.fxStr + ',' + m[2].trim() : m[2].trim(); continue; }
      if ((m = line.match(/^(文本|效果文本|text)\s*[:：]\s*(.*)$/i))) { if (m[2].trim()) cur.textLines.push(m[2].trim()); continue; }
      if ((m = line.match(/^(卡牌ID|卡牌id|id)\s*[:：]\s*(.*)$/i))) { cur.idStr = m[2].trim().toLowerCase(); continue; }
      errs.push(`第 ${ln} 行：无法识别的字段「${line.slice(0, 24)}」（可用：卡牌 / 类型 / 种族 / 稀有度 / 攻击 / 生命 / 速度 / 效果 / 文本 / 卡牌ID）`);
    }
    if (!rawCards.length) return { ok: false, cards: [], errors: ['至少要写一张「卡牌: 卡名」'], warnings: [] };
    if (rawCards.length > MAX_CARDS) errs.push(`一次最多导入 ${MAX_CARDS} 张卡牌（当前 ${rawCards.length} 张）`);

    const newCards = [];
    rawCards.forEach((rc, idx) => {
      const W = `第 ${rc.line} 行「${rc.name || '未命名'}」`;
      const name = rc.name;
      if (!name) errs.push(`${W}：缺少卡名`);
      if (name.length > 30) errs.push(`${W}：卡名过长（≤30 字）`);
      const type = normalizeType(rc.typeStr);
      if (!type) errs.push(`${W}：类型无效「${rc.typeStr}」（可选：随从 / 法术 / 装备，或 minion / spell / equip）`);
      const race = normalizeRace(rc.raceStr);
      if (!race) errs.push(`${W}：种族无效「${rc.raceStr}」（可选：${RACES.join('/')}，或 兽族/人族/…/中立）`);
      const rarity = normalizeRarity(rc.rarityStr);
      if (!rarity) errs.push(`${W}：稀有度无效「${rc.rarityStr}」（可选：普通/稀有/史诗/传说/神话，或 c/r/e/l/m）`);
      if (!type || !race || !rarity) return;

      // ID
      let id = rc.idStr;
      if (id) {
        if (!/^uc[a-z0-9_]{1,22}$/.test(id)) errs.push(`${W}：卡牌ID「${id}」无效——必须以 uc 开头，只用小写字母/数字/下划线，总长 3~24 字符（例：uc_wolf）`);
      } else {
        id = 'uc' + hashStr(name + '|' + idx + '|' + src).slice(0, 7);
      }
      // 同名导入卡视为「覆盖更新」：沿用旧 ID，避免已有引用（进化 / 合成 / 卡组）失效
      const sameOld = (existing || []).find(c => c && c.custom && c.name === name);
      if (sameOld && sameOld.id !== id) {
        if (rc.idStr) warns.push(`${W}：同名覆盖更新，ID 沿用原导入卡 ${sameOld.id}（忽略写的 ${id}）`);
        id = sameOld.id;
      }

      let atk = 0, hp = 0, speed = 0;
      if (type === 'minion') {
        if (!/^\d+$/.test(rc.atkStr) || !/^\d+$/.test(rc.hpStr)) errs.push(`${W}：随从必须写「攻击: 数字」与「生命: 数字」`);
        else {
          atk = +rc.atkStr; hp = +rc.hpStr;
          if (atk < 0 || atk > 10) errs.push(`${W}：攻击应在 0~10 之间（当前 ${atk}）`);
          if (hp < 1 || hp > 20) errs.push(`${W}：生命应在 1~20 之间（当前 ${hp}）`);
          if (NERF_ATK[rarity] && atk > NERF_ATK[rarity]) warns.push(`${W}：攻击 ${atk} 超过内置${RARITY_CN[rarity]}卡参考上限 ${NERF_ATK[rarity]}`);
          if (CAP[rarity] && atk + hp > CAP[rarity]) warns.push(`${W}：攻防合计 ${atk + hp} 超过内置${RARITY_CN[rarity]}卡参考上限 ${CAP[rarity]}`);
        }
        if (rc.speedStr) errs.push(`${W}：只有法术能设置「速度」`);
      } else {
        if (rc.atkStr || rc.hpStr) warns.push(`${W}：${TYPE_CN[type]}没有攻/血，已忽略攻击/生命字段`);
        if (type === 'spell') {
          if (rc.speedStr) {
            if (!/^\d+$/.test(rc.speedStr) || +rc.speedStr > 100) errs.push(`${W}：速度应为 0~100 的整数（当前「${rc.speedStr}」）`);
            else speed = +rc.speedStr;
          }
        } else if (rc.speedStr) errs.push(`${W}：只有法术能设置「速度」`);
      }

      const mods = parseMods(rc.fxStr, type, W, errs);
      if ((type === 'spell' || type === 'equip') && !mods.fx.length && !mods.modes.length) {
        errs.push(`${W}：${TYPE_CN[type]}至少需要一条「效果」（如 ${type === 'spell' ? '效果: dmg2 或 效果: ch:dmg2|heal3' : '效果: atk+2@perm'}）`);
      }
      if (mods.modes.length && mods.fx.length) warns.push(`${W}：同时写了抉择与普通效果——抉择法术只会执行所选的抉择分支，普通效果不会生效`);
      if (mods.modes.length && mods.fx.length) mods.fx.length = 0;

      const card = {
        id, name, race, type, rarity,
        atk: type === 'minion' ? atk : 0,
        hp: type === 'minion' ? hp : 0,
        cost: 0,
        kw: [...new Set(mods.kw)],
        fx: mods.fx,
      };
      if (mods.modes.length) card.modes = mods.modes;
      if (mods.grow) card.grow = mods.grow;
      if (mods.evo) card.evo = mods.evo;
      if (mods.synth) card.synth = mods.synth;
      if (mods.tech) card.tech = mods.tech;
      if (mods.ctrl) card.ctrl = mods.ctrl;
      if (mods.revive) card.revive = true;
      if (type === 'spell') card.speed = rc.speedStr && /^\d+$/.test(rc.speedStr) && +rc.speedStr <= 100 ? speed : spellSpeed({ fx: card.fx, modes: card.modes });
      const manualText = rc.textLines.join(' ').trim();
      card.text = (manualText || buildText(card) || '').slice(0, 300);
      if (!card.text) {
        if (type === 'minion') card.text = '无特殊效果。';
        else errs.push(`${W}：缺少效果文本（「效果」无法自动生成文案时请写「文本: …」）`);
      }
      card.art = `assets/cards/${id}.png`;
      card.custom = true;
      newCards.push(card);
    });

    if (errs.length) return { ok: false, cards: [], errors: errs, warnings: warns };
    const ctx = { existing: existing || [], newCards, errs };
    checkBatch(ctx);
    resolveTargets(ctx);
    if (errs.length) return { ok: false, cards: [], errors: errs, warnings: warns };
    return { ok: true, cards: ctx.newCards, errors: [], warnings: warns };
  }

  // 批内 / 与现有内置卡重名、重 ID 检查，并补齐自动 ID 冲突
  function checkBatch(ctx) {
    const { existing, newCards, errs } = ctx;
    const base = existing.filter(c => c && !c.custom);
    const seenName = new Map(), seenId = new Map();
    newCards.forEach(c => {
      if (seenName.has(c.name)) errs.push(`卡名重复：两张新卡都叫「${c.name}」`);
      seenName.set(c.name, c);
      if (seenId.has(c.id)) errs.push(`卡牌 ID 重复：${c.id}（「${seenId.get(c.id).name}」与「${c.name}」）`);
      seenId.set(c.id, c);
      if (base.some(b => b.name === c.name)) errs.push(`卡名与现有内置卡牌重名「${c.name}」，请换一个名字`);
      if (base.some(b => b.id === c.id)) errs.push(`卡牌 ID 与内置卡牌冲突：${c.id}`);
    });
    // 与现有自定义卡 ID 冲突（且不是同名覆盖）时拒绝，避免覆盖掉别的导入卡
    const oldCustom = existing.filter(c => c && c.custom);
    newCards.forEach(c => {
      const hit = oldCustom.find(o => o.id === c.id && o.name !== c.name);
      if (hit) errs.push(`卡牌 ID「${c.id}」已被导入卡「${hit.name}」占用，请换一个 ID 或卡名`);
    });
  }

  // 解析进化 / 合成 / 组合 / 元素材料目标（按卡名 → toId），并校验合成类型一致性
  function resolveTargets(ctx) {
    const { existing, newCards, errs } = ctx;
    const newNames = new Set(newCards.map(c => c.name));
    const newIds = new Set(newCards.map(c => c.id));
    const basePool = existing.filter(c => c && !(c.custom && (newNames.has(c.name) || newIds.has(c.id))));
    const pool = basePool.concat(newCards);
    const byName = new Map(), byId = new Map();
    pool.forEach(c => { byName.set(c.name, c); byId.set(c.id, c); });
    newCards.forEach(c => {
      if (c.evo) {
        const t = byName.get(c.evo.to) || byId.get(c.evo.to);
        if (!t) errs.push(`「${c.name}」的进化目标「${c.evo.to}」不存在`);
        else if (t.type !== 'minion') errs.push(`「${c.name}」的进化目标「${c.evo.to}」必须是随从`);
        else if (t === c) errs.push(`「${c.name}」的进化目标不能是自己`);
        else c.evo.toId = t.id;
      }
      if (c.synth) {
        const t = byName.get(c.synth.to) || byId.get(c.synth.to);
        if (!t) errs.push(`「${c.name}」的${c.synth.kind === 'combo' ? '组合' : c.synth.kind === 'elem' ? '元素材料' : '合成'}目标「${c.synth.to}」不存在`);
        else if (t.type !== 'minion') errs.push(`「${c.name}」的合成目标「${c.synth.to}」必须是随从`);
        else if (t.synth) errs.push(`「${c.name}」的合成目标「${c.synth.to}」自身不能再是合成卡`);
        else if (t === c) errs.push(`「${c.name}」的合成目标不能是自己`);
        else c.synth.toId = t.id;
      }
    });
    // 合成类型一致性：同 type 的 need / to 必须一致
    const groups = new Map();
    pool.forEach(c => {
      if (!c.synth) return;
      const g = groups.get(c.synth.type);
      if (g && (g.need !== c.synth.need || g.to !== c.synth.to)) {
        if (newCards.includes(c)) errs.push(`「${c.name}」的合成类型「${c.synth.type}」描述不一致（应为 ${g.need} 张 → 「${g.to}」，与「${g.owner.name}」一致）`);
      } else if (!g) groups.set(c.synth.type, { need: c.synth.need, to: c.synth.to, owner: c });
    });
  }

  // ───────── 结构清洗 / 校验（JSON 导入、服务器存档共用） ─────────
  function cleanFx(x, type, where, errs) {
    if (!x || typeof x !== 'object') { errs.push(`${where}：效果项格式错误`); return null; }
    const op = String(x.op || '');
    const num = Number(x.n);
    if (!Number.isFinite(num)) { errs.push(`${where}：效果数值无效`); return null; }
    const o = { trigger: String(x.trigger || ''), op, n: num };
    if (type === 'minion') {
      if (o.trigger === 'passive') {
        if (op !== 'enrage' || !isInt(num) || num < 1 || num > 9) { errs.push(`${where}：随从被动效果只能是 enrage1~9`); return null; }
        return o;
      }
      if (!['battlecry', 'deathrattle'].includes(o.trigger)) { errs.push(`${where}：随从效果触发时机无效（battlecry / deathrattle / passive）`); return null; }
      if (op === 'atk' || op === 'hp') {
        if (!Number.isInteger(num) || Math.abs(num) > 10) { errs.push(`${where}：属性变化无效`); return null; }
        const dur = x.dur ? String(x.dur) : 'battle';
        if (!['battle', 'round', 'next', 'perm'].includes(dur)) { errs.push(`${where}：持续时间无效`); return null; }
        o.dur = dur;
      } else if (['dmg', 'siege', 'heal', 'gold'].includes(op)) {
        if (!isInt(num) || num < 1 || num > 20) { errs.push(`${where}：${op} 数值无效`); return null; }
      } else { errs.push(`${where}：战吼/亡语不支持效果「${op}」`); return null; }
      return o;
    }
    if (type === 'spell') {
      if (o.trigger !== 'cast') { errs.push(`${where}：法术效果触发时机应为 cast`); return null; }
      if (op === 'atk' || op === 'hp' || op === 'weak') {
        if (!Number.isInteger(num) || Math.abs(num) > 10) { errs.push(`${where}：属性变化无效`); return null; }
        if (op === 'weak' && num <= 0) { errs.push(`${where}：weak 数值须大于 0`); return null; }
        const dur = x.dur ? String(x.dur) : 'battle';
        if (!['battle', 'round', 'next', 'perm'].includes(dur)) { errs.push(`${where}：持续时间无效`); return null; }
        o.dur = dur;
      } else if (['dmg', 'siege', 'heal', 'gold', 'draw'].includes(op)) {
        if (!isInt(num) || num < 1 || num > 20) { errs.push(`${where}：${op} 数值无效`); return null; }
      } else if (op === 'freeze' || op === 'nullify') {
        o.n = 1;
      } else { errs.push(`${where}：法术不支持效果「${op}」`); return null; }
      if (x.p != null) {
        const p = Number(x.p);
        if (!Number.isFinite(p) || p <= 0 || p > 1) { errs.push(`${where}：概率 p 应在 (0,1]`); return null; }
        if (p < 1) o.p = p;
      }
      return o;
    }
    if (type === 'equip') {
      if (o.trigger !== 'aura') { errs.push(`${where}：装备效果触发时机应为 aura`); return null; }
      if (op === 'atk' || op === 'hp') {
        if (!Number.isInteger(num) || Math.abs(num) > 15) { errs.push(`${where}：装备属性变化无效`); return null; }
        const dur = x.dur ? String(x.dur) : 'perm';
        if (!['round', 'next', 'perm'].includes(dur)) { errs.push(`${where}：装备持续时间只能是 round / next / perm`); return null; }
        o.dur = dur;
      } else if (op === 'decay') {
        if (!isInt(num) || num < 1 || num > 9) { errs.push(`${where}：decay 数值应为 1~9`); return null; }
      } else if (op === 'slot') {
        if (!isInt(num) || num < 1 || num > 2) { errs.push(`${where}：slot 数值应为 1~2`); return null; }
      } else { errs.push(`${where}：装备不支持效果「${op}」`); return null; }
      if (x.p != null) {
        const p = Number(x.p);
        if (!Number.isFinite(p) || p <= 0 || p > 1) { errs.push(`${where}：概率 p 应在 (0,1]`); return null; }
        if (p < 1) o.p = p;
      }
      return o;
    }
    return null;
  }

  function sanitizeCard(c) {
    const errs = [];
    if (!c || typeof c !== 'object' || Array.isArray(c)) return { ok: false, errors: ['卡牌必须是对象'] };
    const id = String(c.id || '').toLowerCase();
    if (!/^uc[a-z0-9_]{1,22}$/.test(id)) errs.push('卡牌 ID 必须以 uc 开头，仅小写字母/数字/下划线，总长 3~24 字符（如 uc01）');
    const name = String(c.name || '').trim().slice(0, 30);
    if (!name) errs.push('缺少卡名');
    const race = String(c.race || '');
    if (!RACES.includes(race)) errs.push(`种族无效：${race}（可选 ${RACES.join('/')}）`);
    const type = String(c.type || '');
    if (!['minion', 'spell', 'equip'].includes(type)) errs.push(`类型无效：${type}`);
    const rarity = String(c.rarity || '');
    if (!RARITIES.includes(rarity)) errs.push(`稀有度无效：${rarity}`);
    if (errs.length) return { ok: false, errors: errs };

    let atk = 0, hp = 0;
    const out = { id, name, race, type, rarity, atk: 0, hp: 0, cost: 0 };
    if (type === 'minion') {
      atk = Number(c.atk); hp = Number(c.hp);
      if (!Number.isInteger(atk) || atk < 0 || atk > 10) errs.push('随从攻击应为 0~10 的整数');
      if (!Number.isInteger(hp) || hp < 1 || hp > 20) errs.push('随从生命应为 1~20 的整数');
      out.atk = atk; out.hp = hp;
    }
    const kw = Array.isArray(c.kw) ? [...new Set(c.kw.map(String))] : [];
    for (const k of kw) if (!KW_ALLOWED.includes(k)) errs.push(`未知词条：${k}`);
    if (type !== 'minion' && kw.length) errs.push('只有随从可以带词条（kw）');
    out.kw = type === 'minion' ? kw : [];

    const fx = [];
    if (c.fx != null && !Array.isArray(c.fx)) errs.push('fx 必须是数组');
    else (c.fx || []).slice(0, MAX_FX).forEach((x, i) => {
      const cf = cleanFx(x, type, `效果[${i + 1}]`, errs);
      if (cf) fx.push(cf);
    });
    out.fx = fx;

    if (c.modes != null) {
      if (type !== 'spell') errs.push('只有法术可以带抉择模式（modes）');
      else if (!Array.isArray(c.modes) || c.modes.length < 2 || c.modes.length > 4) errs.push('抉择模式应为 2~4 个分支');
      else {
        out.modes = c.modes.map((m, mi) => {
          const mfx = [];
          const list = m && Array.isArray(m.fx) ? m.fx : [];
          if (list.length !== 1) errs.push(`抉择分支[${mi + 1}]应恰好 1 条效果`);
          list.slice(0, 1).forEach((x, i) => {
            const cf = cleanFx(x, 'spell', `抉择[${mi + 1}]效果[${i + 1}]`, errs);
            if (cf) mfx.push(cf);
          });
          return { fx: mfx };
        });
      }
    }
    if ((type === 'spell' || type === 'equip') && !fx.length && !(out.modes && out.modes.length)) errs.push(`${TYPE_CN[type]}至少需要一条效果`);

    if (type === 'spell') {
      let sp = 50;
      if (c.speed != null) {
        sp = Number(c.speed);
        if (!Number.isInteger(sp) || sp < 0 || sp > 100) errs.push('法术速度应为 0~100 的整数');
      }
      out.speed = sp;
    } else if (c.speed != null) errs.push('只有法术可以设置速度（speed）');

    if (type === 'minion') {
      if (c.grow != null) {
        const a = Number(c.grow.a), h = Number(c.grow.h);
        if (!Number.isInteger(a) || !Number.isInteger(h) || Math.abs(a) > 9 || Math.abs(h) > 9) errs.push('成长数值无效（a/h 应为 -9~9 整数）');
        else out.grow = { a, h };
      }
      if (c.evo != null) {
        const wins = Number(c.evo.wins), to = String(c.evo.to || '').trim();
        if (!Number.isInteger(wins) || wins < 1 || wins > 9) errs.push('进化所需胜场应为 1~9 的整数');
        else if (!to) errs.push('进化缺少目标卡名（to）');
        else {
          out.evo = { wins, to };
          if (c.evo.toId) out.evo.toId = String(c.evo.toId);
        }
      }
      if (c.synth != null) {
        const kind = String(c.synth.kind || 'syn');
        const need = Number(c.synth.need), to = String(c.synth.to || '').trim(), st = String(c.synth.type || '').trim();
        if (!['syn', 'combo', 'elem'].includes(kind)) errs.push('合成类型 kind 无效（syn / combo / elem）');
        else if (!st || !to) errs.push('合成缺少类型（type）或目标（to）');
        else if (!Number.isInteger(need) || need < 2 || need > 5) errs.push('合成需求张数应为 2~5');
        else {
          out.synth = { type: st, need, to, kind };
          if (kind === 'elem' && Number.isInteger(Number(c.synth.tier))) out.synth.tier = Number(c.synth.tier);
          if (c.synth.toId) out.synth.toId = String(c.synth.toId);
        }
      }
      if (c.tech != null) {
        const n = Number(c.tech);
        if (!Number.isInteger(n) || n < 1 || n > 9) errs.push('科技数值应为 1~9 的整数');
        else out.tech = n;
      }
      if (c.ctrl != null) {
        const n = Number(c.ctrl);
        if (!Number.isInteger(n) || n < 1 || n > 9) errs.push('控场数值应为 1~9 的整数');
        else out.ctrl = n;
      }
      if (c.revive) out.revive = true;
    } else {
      for (const k of ['grow', 'evo', 'synth', 'tech', 'ctrl', 'revive']) {
        if (c[k] != null && c[k] !== false && c[k] !== 0) errs.push(`只有随从可以带 ${k}`);
      }
    }

    const text = String(c.text || '').trim().slice(0, 300);
    if (!text) errs.push('缺少效果文本（text）');
    if (text) out.text = text;
    out.art = `assets/cards/${id}.png`;
    out.custom = true;
    if (errs.length) return { ok: false, errors: errs };
    return { ok: true, card: out, errors: [] };
  }

  // 校验一整套卡池（内置 + 自定义）的跨卡引用与合成一致性；customList 为其中自定义卡
  function validatePool(pool, customList) {
    const errs = [];
    const byId = new Map(pool.map(c => [c.id, c]));
    const byName = new Map(pool.map(c => [c.name, c]));
    const customs = customList || [];
    const inNew = c => customs.includes(c);
    // 自定义卡与内置卡重名 / 重 ID
    const builtins = pool.filter(c => !c.custom);
    customs.forEach(c => {
      if (builtins.some(b => b.id === c.id)) errs.push(`「${c.name}」的 ID 与内置卡冲突：${c.id}`);
      if (builtins.some(b => b.name === c.name)) errs.push(`「${c.name}」与内置卡重名`);
    });
    const seenId = new Set(), seenName = new Set();
    customs.forEach(c => {
      if (seenId.has(c.id)) errs.push(`自定义卡 ID 重复：${c.id}`);
      if (seenName.has(c.name)) errs.push(`自定义卡卡名重复：${c.name}`);
      seenId.add(c.id); seenName.add(c.name);
    });
    customs.forEach(c => {
      if (c.evo) {
        const t = byId.get(c.evo.toId) || byName.get(c.evo.to);
        if (!t) errs.push(`「${c.name}」的进化目标「${c.evo.to}」不存在`);
        else if (t.type !== 'minion') errs.push(`「${c.name}」的进化目标必须是随从`);
      }
      if (c.synth) {
        const t = byId.get(c.synth.toId) || byName.get(c.synth.to);
        if (!t) errs.push(`「${c.name}」的合成目标「${c.synth.to}」不存在`);
        else if (t.type !== 'minion') errs.push(`「${c.name}」的合成目标必须是随从`);
        else if (t.synth) errs.push(`「${c.name}」的合成目标「${t.name}」自身不能再是合成卡`);
      }
    });
    const groups = new Map();
    pool.forEach(c => {
      if (!c.synth) return;
      const g = groups.get(c.synth.type);
      if (g && (g.need !== c.synth.need || g.to !== c.synth.to)) {
        if (inNew(c)) errs.push(`「${c.name}」的合成类型「${c.synth.type}」描述不一致（应为 ${g.need} 张 → 「${g.to}」，与「${g.owner.name}」一致）`);
      } else if (!g) groups.set(c.synth.type, { need: c.synth.need, to: c.synth.to, owner: c });
    });
    return errs;
  }

  // ───────── 安装 / 本地存档 ─────────
  const LS_KEY = 'wowtribes.customCards';
  function installCustom(cards, customList) {
    if (!Array.isArray(cards)) return cards;
    const base = cards.filter(c => c && !c.custom);
    const clean = (customList || []).map(g => sanitizeCard(g)).filter(r => r.ok).map(r => r.card)
      .filter(c => !base.some(b => b.id === c.id || b.name === c.name));
    // 导入卡放在数组最前：图鉴默认列表（最多显示前 300 张）能直接看到，卡池抽取不受顺序影响
    cards.length = 0;
    clean.forEach(c => cards.push(c));
    base.forEach(c => cards.push(c));
    if (typeof window !== 'undefined' && window.CardView && typeof window.CardView.indexCards === 'function') {
      try { window.CardView.indexCards(); } catch (e) { }
    }
    return cards;
  }
  function loadLocal() {
    try {
      const raw = localStorage.getItem(LS_KEY);
      if (!raw) return [];
      const arr = JSON.parse(raw);
      return (Array.isArray(arr) ? arr : []).map(g => sanitizeCard(g)).filter(r => r.ok).map(r => r.card);
    } catch (e) { return []; }
  }
  function saveLocal(list) {
    try { localStorage.setItem(LS_KEY, JSON.stringify(list || [])); } catch (e) { }
  }

  return {
    SAMPLE_DSL, RACES, RACE_CN, RARITIES, RARITY_CN, RARITIES_MAP: RARITY_MAP, TYPE_CN, KW_ALLOWED,
    compile, sanitizeCard, validatePool, parseMods, spellSpeed, buildText, fxText,
    installCustom, loadLocal, saveLocal, LS_KEY, hashStr,
  };
});
