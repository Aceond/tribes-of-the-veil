// tools/build-cards.js
// 读取 data/src/*.js（可手工编辑的卡牌源文件）→ 校验 → 产出 web/data/cards.json
// 用法：node tools/build-cards.js
const fs = require('fs');
const path = require('path');

const SRC = path.join(__dirname, '..', 'data', 'src');
const OUT = path.join(__dirname, '..', 'web', 'data');

const RACES = ['orc', 'human', 'undead', 'elf', 'naga', 'dragon', 'demon', 'troll', 'dwarf', 'elemental', 'neutral'];
// 玩家开局可选的种族（ac 最初给的那 7 个）。其余种族仍保留完整卡池与图鉴，
// 但不进种族选择器 —— 只能通过事件奖励等特殊途径拿到。改这里即可增减可选种族。
const PLAYABLE = ['orc', 'human', 'undead', 'elf', 'naga', 'dragon', 'demon'];
for (const r of PLAYABLE) if (!RACES.includes(r)) throw new Error(`PLAYABLE 里的 ${r} 不在 RACES 中`);
const RARITY = { c: 'common', r: 'rare', e: 'epic', l: 'legend', m: 'mythic' };
const RARITY_CN = { common: '普通', rare: '稀有', epic: '史诗', legend: '传说', mythic: '神话' };
const CAP = { common: 5, rare: 7, epic: 9, legend: 11, mythic: 13 };
// 适度放宽攻击上限：不超过卡牌原始设计值，普通 1 攻卡仍保留。
const NERF_ATK = { common: 2, rare: 3, epic: 3, legend: 4, mythic: 5 };
// 装备永久绑定且每随从限一件：提高部分稀有及以上装备的攻血上限。
const NERF_EQUIP_ATK = { common: 1, rare: 2, epic: 2, legend: 3, mythic: 4 };
const NERF_EQUIP_HP = { common: 2, rare: 3, epic: 4, legend: 4, mythic: 5 };

function tuneCombatEffects(mods, type, rarity) {
  const premium = ['epic', 'legend', 'mythic'].includes(rarity);
  // 多效果牌只增强一项。优先强化场内交锋和防守，不放大可反复施放的攻城、抽牌或金币。
  const candidates = type === 'spell'
    ? { dmg: premium ? 4 : 2, hp: premium ? 4 : 2, atk: premium ? 3 : 2, heal: premium ? 4 : 3 }
    : type === 'minion' && premium ? { dmg: 4, heal: 4 } : {};
  const fx = mods.fx.find(f => f.n > 0 && f.n < (candidates[f.op] || 0));
  if (fx) fx.n++;
}
const KW_COST = {
  enrage1: 1, enrage2: 1.5,
  grow1_1: 1.5, grow1_2: 1.5, grow2_1: 2, grow2_2: 2,
};

// 法术速度（0~100，数字越小越先结算）。同战场按速度从低到高依次出手；同速则同时结算。
// 设计原则：能改变结算结果的（无效化 / 冻结）必须先手；伤害次之，先削再打；
// 增益居中；治疗再次；纯资源型（攻城 / 金币 / 抽牌）最慢，让它们拿不到先手便宜。
// 同一类效果里数值越大越慢（强势效果需要更久准备），所以速度 = 基础值 + 强度偏移。
const SPEED_BASE = {
  nullify: 0, freeze: 10,
  dmg: 20, weak: 38,
  atk: 45, hp: 47,
  heal: 62,
  siege: 78, gold: 90, draw: 94,
};
// 数值型效果的强度偏移：每多 1 点强度，往后挪几格
const SPEED_PER_POWER = { dmg: 4, heal: 3, siege: 3, atk: 2, hp: 2, gold: 2 };

function spellSpeed(mods) {
  const allFx = (mods.fx || []).concat((mods.modes || []).flatMap(m => m.fx));
  const speeds = allFx.map(f => {
    const base = SPEED_BASE[f.op];
    if (base === undefined) return null;
    const per = SPEED_PER_POWER[f.op] || 0;
    return base + Math.max(0, (f.n || 1) - 1) * per;
  }).filter(x => x !== null && x !== undefined);
  if (!speeds.length) return 50;
  // 多效果取最慢的那一项：一张牌不能靠附带一条快效果就整体提速
  return Math.min(100, Math.max(0, Math.max(...speeds)));
}

const errors = [];
const warns = [];
function err(m) { errors.push(m); }
function warn(m) { warns.push(m); }

// ---------- 关键字 / 效果 解析 ----------
// 效果对象：{ trigger, op, n, dur?, p? }
//   dur: battle = 临时（仅本战场）｜round = 临时（本大回合，跨战场生效）｜next = 临时（下一回合生效，持续该回合）｜perm = 永久
//   p:   触发概率 0~1（不写 = 1）
// atk/hp/weak 支持后缀：atk+2@round / hp+2@perm / atk+2~70（70% 概率）/ atk+2@round~70
const OPS = {
  dmg: /^dmg(\d+)$/, siege: /^siege(\d+)$/, heal: /^heal(\d+)$/,
  gold: /^gold(\d+)$/, draw: /^draw(\d+)$/,
};
const STAT_RE = /^(atk|hp|weak)([+-]?\d+)(?:@(battle|round|next|perm))?(?:~(\d+))?$/;
const PLAIN = ['freeze', 'nullify'];

function pushOp(list, raw, trigger) {
  const o = raw.trim();
  if (!o) return true;
  let m = o.match(STAT_RE);
  if (m) {
    const op = m[1], n = +m[2];
    if (op !== 'weak' && !/^[+-]/.test(m[2])) { err(`${op} 必须带正负号: "${o}"`); return false; }
    if (op === 'weak' && n <= 0) { err(`weak 数值无效: "${o}"`); return false; }
    // 默认时长：装备光环 = 永久；法术 / 战吼 / 亡语 = 临时（本战场）
    const dur = m[3] || (trigger === 'aura' ? 'perm' : 'battle');
    const fx = { trigger, op, n, dur };
    if (m[4]) {
      const pct = +m[4];
      if (pct < 1 || pct > 100) { err(`概率须在 1~100: "${o}"`); return false; }
      fx.p = pct / 100;
    }
    list.push(fx);
    return true;
  }
  for (const [name, re] of Object.entries(OPS)) {
    m = o.match(re);
    if (m) { list.push({ trigger, op: name, n: +m[1] }); return true; }
  }
  if (PLAIN.includes(o)) { list.push({ trigger, op: o, n: 1 }); return true; }
  return false;
}

function parseMods(str, type) {
  const kw = [];
  const fx = [];
  const modes = [];
  let evo = null;
  let grow = null;
  let synth = null;
  let tech = 0, ctrl = 0, revive = false;
  if (!str) return { kw, fx, evo, grow, modes, synth, tech, ctrl, revive };
  const bareTrigger = type === 'spell' ? 'cast' : type === 'equip' ? 'aura' : null;

  for (const raw of String(str).split(',')) {
    const t = raw.trim();
    if (!t) continue;
    let m;
    if ((m = t.match(/^evo(\d+):(.+)$/))) { evo = { wins: +m[1], to: m[2].trim() }; kw.push('evo'); continue; }
    if ((m = t.match(/^grow(\d+)\/(\d+)$/))) { grow = { a: +m[1], h: +m[2] }; kw.push('grow'); continue; }
    if ((m = t.match(/^(kb|dr):(.+)$/))) {
      const trigger = m[1] === 'kb' ? 'battlecry' : 'deathrattle';
      for (const op of m[2].split('|')) {
        if (!pushOp(fx, op, trigger)) err(`未知效果操作 "${op}"`);
      }
      kw.push(trigger);
      continue;
    }
    if ((m = t.match(/^ch:(.+)$/))) {
      if (type !== 'spell') { err(`只有法术能使用抉择效果 "${t}"`); continue; }
      for (const alt of m[1].split('|')) {
        const af = [];
        if (!pushOp(af, alt.trim(), 'cast') || !af.length) { err(`抉择效果无效 "${alt}"`); continue; }
        modes.push({ fx: af });
      }
      continue;
    }
    if ((m = t.match(/^syn:([^:]+):(\d+):(.+)$/))) {
      if (type !== 'minion') { err(`只有随从卡能使用合成词条 "${t}"`); continue; }
      if (+m[2] < 2) { err(`合成需求至少 2 张: "${t}"`); continue; }
      synth = { type: m[1].trim(), need: +m[2], to: m[3].trim(), kind: 'syn' };
      kw.push('synth');
      continue;
    }
    // 矮人 · 组合：凑齐 N 个同类型部件，合体为目标机械
    if ((m = t.match(/^combo:([^:]+):(\d+):(.+)$/))) {
      if (type !== 'minion') { err(`只有随从卡能使用组合词条 "${t}"`); continue; }
      if (+m[2] < 2) { err(`组合需求至少 2 个: "${t}"`); continue; }
      synth = { type: m[1].trim(), need: +m[2], to: m[3].trim(), kind: 'combo' };
      kw.push('combo');
      continue;
    }
    // 元素 · 元素材料：3 张同阶材料合成高一阶元素
    if ((m = t.match(/^elem:(\d+):(.+)$/))) {
      if (type !== 'minion') { err(`只有随从卡能使用元素材料词条 "${t}"`); continue; }
      const tier = +m[1];
      if (tier < 1 || tier > 3) { err(`元素材料阶数应为 1~3: "${t}"`); continue; }
      synth = { type: `元素材料·${tier}阶`, need: 3, to: m[2].trim(), kind: 'elem', tier };
      kw.push('elem');
      continue;
    }
    // 人族 · 科技：参战时累积科技值，达到阈值给全族加成
    if ((m = t.match(/^tech(\d+)$/))) {
      if (type !== 'minion') { err(`只有随从卡能使用科技词条 "${t}"`); continue; }
      if (+m[1] < 1) { err(`科技数值至少 1: "${t}"`); continue; }
      tech = Math.max(tech, +m[1]);
      kw.push('tech');
      continue;
    }
    // 精灵 · 控场：跨战场削弱敌方随从攻击力
    if ((m = t.match(/^ctrl(\d+)$/))) {
      if (type !== 'minion') { err(`只有随从卡能使用控场词条 "${t}"`); continue; }
      if (+m[1] < 1) { err(`控场数值至少 1: "${t}"`); continue; }
      ctrl = Math.max(ctrl, +m[1]);
      kw.push('ctrl');
      continue;
    }
    // 亡灵 · 复活：首次阵亡时以 1 点生命复活（整局一次）
    if (t === 'revive') {
      if (type !== 'minion') { err(`只有随从卡能使用复活词条 "${t}"`); continue; }
      revive = true;
      kw.push('revive');
      continue;
    }
    if ((m = t.match(/^enrage(\d+)$/))) { kw.push('enrage'); fx.push({ trigger: 'passive', op: 'enrage', n: +m[1] }); continue; }
    if (type === 'equip') {
      if ((m = t.match(/^decay(\d+)$/))) { fx.push({ trigger: 'aura', op: 'decay', n: +m[1] }); continue; }
      if ((m = t.match(/^slot\+?(\d+)$/))) { fx.push({ trigger: 'aura', op: 'slot', n: +m[1] }); continue; }
    }
    if (bareTrigger) {
      if (!pushOp(fx, t, bareTrigger)) err(`未知${type}效果 "${t}"`);
      continue;
    }
    err(`未知关键字 "${t}"`);
  }
  return { kw, fx, evo, grow, modes, synth, tech, ctrl, revive };
}

const KW_TEXT = {
  battlecry: '战吼', deathrattle: '亡语', enrage: '激怒', grow: '成长', evo: '进化', synth: '合成',
};
const DUR_TEXT = { battle: '（临时）', round: '（本大回合）', next: '（下一回合生效）', perm: '（永久）' };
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

function fxText(f) {
  const base = OP_TEXT[f.op] ? OP_TEXT[f.op](f.n) : null;
  if (!base) return null;
  let t = base;
  if (['atk', 'hp', 'weak'].includes(f.op)) t += DUR_TEXT[f.dur || 'battle'] || '';
  if (f.p != null && f.p < 1) t = `${Math.round(f.p * 100)}% 概率：${t}`;
  return t;
}

function buildText(mods) {
  if (mods.modes && mods.modes.length) {
    const labels = ['①', '②', '③', '④'];
    const opts = mods.modes.map((m, i) => `${labels[i] || '•'} ${m.fx.map(fxText).join('，')}`).join('；');
    return `持续性法术，每次施放都要选择：${opts}。`;
  }
  const parts = [];
  const grouped = {};
  for (const f of mods.fx) {
    const key = f.trigger === 'battlecry' ? '战吼' : f.trigger === 'deathrattle' ? '亡语' : null;
    const txt = fxText(f);
    if (!txt) continue;
    if (key) (grouped[key] = grouped[key] || []).push(txt);
    else parts.push(txt);
  }
  for (const k of ['战吼', '亡语']) if (grouped[k]) parts.push(`${k}：${grouped[k].join('，')}`);
  const simple = mods.kw.filter(k => !['battlecry', 'deathrattle', 'enrage', 'grow', 'evo', 'synth', 'combo', 'elem', 'tech', 'ctrl', 'revive'].includes(k));
  for (const k of simple) parts.push(KW_TEXT[k] || k);
  if (mods.grow) parts.push(`成长：每获胜一次，永久 +${mods.grow.a}/+${mods.grow.h}`);
  if (mods.evo) parts.push(`进化：累计获胜 ${mods.evo.wins} 场后进化为「${mods.evo.to}」`);
  if (mods.tech) parts.push(`科技 ${mods.tech}：参战时人族科技 +${mods.tech}（人族科技达 3/6/10 点解锁全族加成）`);
  if (mods.ctrl) parts.push(`控场 ${mods.ctrl}：本小回合其他战场上的敌方随从攻击力 -${mods.ctrl}`);
  if (mods.revive) parts.push('复活：首次阵亡时以 1 点生命复活（整局一次）');
  if (mods.synth) {
    if (mods.synth.kind === 'elem') parts.push(`元素材料（${mods.synth.tier} 阶）：集齐 ${mods.synth.need} 张同阶元素材料，合成为「${mods.synth.to}」`);
    else if (mods.synth.kind === 'combo') parts.push(`组合[${mods.synth.type}]：集齐 ${mods.synth.need} 个部件，合体为「${mods.synth.to}」`);
    else parts.push(`合成[${mods.synth.type}]：集齐 ${mods.synth.need} 张同类型合成卡，合成为「${mods.synth.to}」`);
  }
  return parts.join('。') + (parts.length ? '。' : '');
}

// ---------- 读取源文件 ----------
const all = [];
const byName = new Map();

for (const race of RACES) {
  const file = path.join(SRC, race + '.js');
  if (!fs.existsSync(file)) { err(`缺少源文件 ${race}.js`); continue; }
  const mod = require(file);
  const meta = mod.meta || {};
  if (meta.id !== race) err(`${race}.js 的 meta.id 应为 "${race}"，实际 "${meta.id}"`);

  const sections = [
    { key: 'minions', type: 'minion', want: 100 },
    { key: 'spells', type: 'spell', want: 30 },
    { key: 'equips', type: 'equip', want: 30 },
  ];

  for (const sec of sections) {
    const list = mod[sec.key] || [];
    if (list.length !== sec.want) err(`${race}.${sec.key} 应有 ${sec.want} 张，实际 ${list.length}`);
    const rarityCount = { common: 0, rare: 0, epic: 0, legend: 0, mythic: 0 };
    list.forEach((row, i) => {
      const [name, rar, rawA, h, modsStr, extra] = row;
      let a = rawA;
      const id = `${race}_${sec.type[0]}${String(i + 1).padStart(3, '0')}`;
      if (typeof name !== 'string' || !name) { err(`${id} 名称无效`); return; }
      if (byName.has(name)) err(`卡牌重名「${name}」（${byName.get(name)} 与 ${id}）`);
      byName.set(name, id);
      const rarity = RARITY[rar];
      if (!rarity) { err(`${id}「${name}」稀有度代码无效: ${rar}`); return; }
      rarityCount[rarity]++;

      const mods = parseMods(modsStr, sec.type);
      if (sec.type !== 'minion' && !mods.fx.length && !mods.modes.length) err(`${id}「${name}」${sec.type === 'spell' ? '法术' : '装备'}没有任何效果`);
      tuneCombatEffects(mods, sec.type, rarity);
      let card;
      if (sec.type === 'minion') {
        if (typeof a !== 'number' || typeof h !== 'number') { err(`${id}「${name}」缺少攻/血`); return; }
        const cap = CAP[rarity];
        const rawAtk = a;
        if (NERF_ATK && a > NERF_ATK[rarity]) a = NERF_ATK[rarity];
        if (rawAtk + h > cap) warn(`${id}「${name}」原始攻血合计 ${rawAtk + h} 超过 ${RARITY_CN[rarity]}上限 ${cap}`);
        if (a < 0 || h < 1) err(`${id}「${name}」数值非法 a=${a} h=${h}`);
        card = { id, name, race, type: 'minion', rarity, atk: a, hp: h, cost: 0 };
        if (rawAtk !== a) card.nerfedFrom = rawAtk;
      } else {
        card = { id, name, race, type: sec.type, rarity, atk: 0, hp: 0, cost: 0 };
      }
      card.kw = [...new Set(mods.kw)];
      card.fx = mods.fx;
      if (mods.modes && mods.modes.length) card.modes = mods.modes;
      if (sec.type === 'equip') {
        card.fx.forEach(f => {
          if (f.op === 'atk' && f.n > NERF_EQUIP_ATK[rarity]) f.n = NERF_EQUIP_ATK[rarity];
          if (f.op === 'hp' && f.n > NERF_EQUIP_HP[rarity]) f.n = NERF_EQUIP_HP[rarity];
        });
      }
      if (mods.grow) card.grow = mods.grow;
      if (mods.evo) card.evo = mods.evo;
      if (mods.synth) card.synth = mods.synth;
      if (mods.tech) card.tech = mods.tech;
      if (mods.ctrl) card.ctrl = mods.ctrl;
      if (mods.revive) card.revive = true;
      if (sec.type === 'spell') card.speed = spellSpeed(mods);
      card.text = (extra && extra.text) || buildText({ kw: card.kw, fx: card.fx, modes: mods.modes, grow: mods.grow, evo: mods.evo, synth: mods.synth, tech: mods.tech, ctrl: mods.ctrl, revive: mods.revive });
      if (extra && extra.tribe) card.tribe = extra.tribe;
      card.art = `assets/cards/${id}.png`;
      all.push(card);
    });

    if (sec.type === 'minion') {
      const want = { common: 40, rare: 30, epic: 20, legend: 8, mythic: 2 };
      for (const k of Object.keys(want)) {
        if (rarityCount[k] !== want[k]) err(`${race}.minions ${RARITY_CN[k]} 应 ${want[k]} 张，实际 ${rarityCount[k]}`);
      }
    } else {
      const want = { common: 12, rare: 9, epic: 6, legend: 2, mythic: 1 };
      for (const k of Object.keys(want)) {
        if (rarityCount[k] !== want[k]) err(`${race}.${sec.key} ${RARITY_CN[k]} 应 ${want[k]} 张，实际 ${rarityCount[k]}`);
      }
    }
  }

  // 记录种族元数据（美术风格等）
  all.push({ __meta: true, race, playable: PLAYABLE.includes(race), ...meta });
}

// ---------- 进化链 / 合成目标校验 ----------
const cardById = new Map(all.filter(c => !c.__meta).map(c => [c.id, c]));
for (const c of all) {
  if (c.__meta || !c.evo) continue;
  const target = byName.get(c.evo.to);
  if (!target) err(`${c.id}「${c.name}」进化目标「${c.evo.to}」不存在`);
  else c.evo.toId = target;
}
const synthTypes = new Map();
for (const c of all) {
  if (c.__meta || !c.synth) continue;
  const targetId = byName.get(c.synth.to);
  const target = targetId && cardById.get(targetId);
  if (!target) { err(`${c.id}「${c.name}」合成目标「${c.synth.to}」不存在`); continue; }
  if (target.type !== 'minion') { err(`${c.id}「${c.name}」合成目标「${c.synth.to}」必须是随从`); continue; }
  if (target.synth) { err(`${c.id}「${c.name}」合成目标「${c.synth.to}」自身不能再是合成卡`); continue; }
  c.synth.toId = target.id;
  const prev = synthTypes.get(c.synth.type);
  if (prev && (prev.need !== c.synth.need || prev.to !== c.synth.to)) {
    err(`合成类型「${c.synth.type}」的合成描述不一致（${c.id} 与 ${prev.id}）`);
  } else if (!prev) synthTypes.set(c.synth.type, { id: c.id, need: c.synth.need, to: c.synth.to });
}

const cards = all.filter(c => !c.__meta);
const metas = all.filter(c => c.__meta);

// ---------- 统计 ----------
const stats = {};
for (const c of cards) {
  const k = `${c.race}.${c.type}`;
  stats[k] = (stats[k] || 0) + 1;
}
const evoCount = cards.filter(c => c.evo).length;
const growCount = cards.filter(c => c.grow).length;

console.log('—— 构建统计 ——');
console.log('卡牌总数:', cards.length, '(应为 1760)');
console.log('种族数:', metas.length);
console.log('进化卡:', evoCount, '｜成长卡:', growCount);
const rarityTotal = {};
for (const c of cards) rarityTotal[c.rarity] = (rarityTotal[c.rarity] || 0) + 1;
console.log('稀有度分布:', JSON.stringify(rarityTotal));

if (cards.length !== 1760) err(`卡牌总数应为 1760，实际 ${cards.length}`);

// ---------- 输出 ----------
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'cards.json'), JSON.stringify(cards));
fs.writeFileSync(path.join(OUT, 'races.json'), JSON.stringify(metas, null, 2));
// 同时产出可直接 file:// 加载的 JS 包装（避免 fetch 在本地协议下失败）
fs.writeFileSync(path.join(OUT, 'cards.js'), 'window.CARDS=' + JSON.stringify(cards) + ';');
fs.writeFileSync(path.join(OUT, 'races.js'), 'window.RACES=' + JSON.stringify(metas) + ';');

if (warns.length) {
  console.log(`\n⚠ 警告 ${warns.length} 条：`);
  warns.slice(0, 40).forEach(w => console.log('  ' + w));
  if (warns.length > 40) console.log(`  ... 其余 ${warns.length - 40} 条省略`);
}
if (errors.length) {
  console.log(`\n✗ 错误 ${errors.length} 条：`);
  errors.slice(0, 60).forEach(e => console.log('  ' + e));
  if (errors.length > 60) console.log(`  ... 其余 ${errors.length - 60} 条省略`);
  process.exit(1);
}
console.log('\n✓ 构建成功 → web/data/cards.json');
