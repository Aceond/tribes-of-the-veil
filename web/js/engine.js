/* 种族纷争 · 规则引擎
 * 纯逻辑，不碰 DOM。所有随机走 R()，方便测试。
 */
window.Engine = (function () {
  'use strict';

  const RARITY_W = { common: 60, rare: 25, epic: 10, legend: 4, mythic: 1 };
  const SELL = { common: 1, rare: 2, epic: 3, legend: 5, mythic: 8 };
  // 每名随从一生只能升一次「一级」。所有稀有度统一 4 金；传说 / 神话额外强化技能。
  const UPGRADE_COST = { common: 4, rare: 4, epic: 4, legend: 4, mythic: 4 };
  const UP_ATK = 2, UP_HP = 2;
  const RARITY_CN = { common: '普通', rare: '稀有', epic: '史诗', legend: '传说', mythic: '神话' };
  const TYPE_CN = { minion: '随从', spell: '法术', equip: '装备' };
  const FACTION_CN = {
    orc: '兽族', human: '人族', undead: '亡灵', elf: '精灵', naga: '娜迦', dragon: '巨龙',
    demon: '恶魔', troll: '巨魔', dwarf: '矮人', elemental: '元素', neutral: '中立',
    guild: '灰烬商盟', merc: '自由佣兵团', cult: '蚀界教团', scholar: '三环学社', smuggler: '海上走私者',
  };
  // 可被 F 战场奇遇「种族支援」抽到的种族（不含中立）
  const SUPPORT_RACES = ['orc', 'human', 'undead', 'elf', 'naga', 'dragon', 'demon', 'troll', 'dwarf', 'elemental'];
  // 随从上限：固定 10 张。备战期靠抽卡补到 10，决斗期满员就只能替换。
  const MINION_CAP = 10;

  const KW_CN = {
    battlecry: '战吼', deathrattle: '亡语', enrage: '激怒', grow: '成长', evo: '进化', synth: '合成',
    tech: '科技', ctrl: '控场', revive: '复活', elem: '元素材料', combo: '组合',
    defense: '防御', dodge: '闪避', firstStrike: '先手攻击', doubleAttack: '双重攻击', immune: '免疫',
    reflect: '反弹', pierce: '无视防御', silence: '沉默', nullify: '否决', disarm: '缴械',
    extraEquip: '额外装备', elemMat: '元素材料', choice: '抉择',
  };
  // 新卡池通用衍生标记（天赋/召唤物默认数值）
  const SUMMON_TOKENS = {
    '水元素': { atk: 4, hp: 3 }, '火元素': { atk: 2, hp: 1 }, '电元素': { atk: 1, hp: 1 },
    '民兵': { atk: 1, hp: 2 }, '骷髅兵': { atk: 1, hp: 2 }, '小骷髅': { atk: 1, hp: 1 },
    '大胡子': { atk: 2, hp: 2 }, '黑龙崽': { atk: 4, hp: 1 }, '绿龙': { atk: 3, hp: 3 },
    '巨龙': { atk: 5, hp: 5 }, '鼠人': { atk: 2, hp: 2 }, '小蜘蛛': { atk: 2, hp: 3 },
    '小蛇妖': { atk: 1, hp: 2 }, '小海龟': { atk: 1, hp: 5 }, '树人': { atk: 2, hp: 2 },
    '食人魔': { atk: 3, hp: 3 }, '三头蛇': { atk: 3, hp: 4 }, '地狱火': { atk: 5, hp: 10 },
    'token': { atk: 2, hp: 2 },
  };
  // 人族科技阈值与全族加成（每突破一档，已达成档位累计生效）
  const TECH_TIERS = [
    { need: 3, atk: 1, hp: 0 },
    { need: 6, atk: 1, hp: 1 },
    { need: 10, atk: 1, hp: 1 },
  ];

  let uidSeq = 1;
  const uid = () => 'u' + (uidSeq++);

  // ───────── 工具 ─────────
  function R() { return Math.random(); }
  function pick(arr) { return arr[Math.floor(R() * arr.length)]; }
  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(R() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }
  function rollRarity(pity) {
    // pity：连续未出史诗及以上的次数，9 次后必出
    if (pity >= 9) {
      const r = R();
      return r < 0.7 ? 'epic' : r < 0.93 ? 'legend' : 'mythic';
    }
    const total = Object.values(RARITY_W).reduce((s, v) => s + v, 0);
    let x = R() * total;
    for (const k of Object.keys(RARITY_W)) { x -= RARITY_W[k]; if (x <= 0) return k; }
    return 'common';
  }

  function byId(id) { return (window.CARDS || []).find(c => c.id === id); }
  function cardsOf(race, type) { return (window.CARDS || []).filter(c => !c.token && c.race === race && c.type === type); }

  // ───────── 卡牌实例 ─────────
  function makeMinion(card) {
    return {
      uid: uid(), cardId: card.id, name: card.name, rarity: card.rarity, race: card.race,
      atk: card.atk, hp: card.hp, maxHp: card.hp, level: 0, wins: 0,
      kw: (card.kw || []).slice(), fx: (card.fx || []).map(f => ({ ...f })),
      grow: card.grow || null, evo: card.evo || null, text: card.text || '',
      equips: [], cdRound: -99,
      mods: [],   // 属性增减层：{ id, tag: perm|round|equip, atk, hp, source }
      synth: card.synth ? { ...card.synth } : null,
      tech: card.tech || 0,       // 人族 · 科技：参战时为持有者累积科技
      ctrl: card.ctrl || 0,       // 精灵 · 控场：本小回合压制其他战场的敌方随从
      revive: !!card.revive,      // 亡灵 · 复活：首次阵亡时以 1 点生命复活
      revived: false,             // 是否已用掉这次复活（整局一次）
      // 新卡池通用战斗属性（默认 0/false，不影响旧卡）
      defense: card.defense || 0, dodge: card.dodge || 0, dodgeP: card.dodgeP || 0,
      firstStrike: !!card.firstStrike, doubleAttack: !!card.doubleAttack,
      immuneHits: card.immuneHits || 0, immuneLethal: !!card.immuneLethal, immuneLethalP: card.immuneLethalP || 0,
      reflect: card.reflect || 0, reflectN: card.reflectN || 0, pierce: !!card.pierce,
      reviveP: card.reviveP || 0,
      silenceEnemy: !!card.silenceEnemy, nullifySpell: !!card.nullifySpell, disarmEnemy: !!card.disarmEnemy,
      extraEquipSlots: card.extraEquipSlots || 0, tags: (card.tags || []).slice(),
    };
  }
  function makeSpell(card) {
    return {
      uid: uid(), cardId: card.id, name: card.name, rarity: card.rarity, race: card.race, type: 'spell',
      fx: (card.fx || []).map(f => ({ ...f })), text: card.text || '',
      modes: card.modes ? card.modes.map(m => ({ fx: (m.fx || []).map(f => ({ ...f })) })) : null,
      speed: Number.isFinite(card.speed) ? card.speed : 50,
      active: false,
    };
  }
  function makeEquip(card) {
    return { uid: uid(), cardId: card.id, name: card.name, rarity: card.rarity, race: card.race, type: 'equip', fx: (card.fx || []).map(f => ({ ...f })), text: card.text || '' };
  }

  // ───────── 合成：同类型合成卡只占 1 个随从格 ─────────
  // 占用随从格数：普通随从每张 1 格；每种合成类型的所有卡（无论几张 / 几个名字）合计 1 格
  function minionSlotCount(minions) {
    let slots = 0;
    const types = new Set();
    for (const m of minions || []) {
      if (m && m.synth && m.synth.type) types.add(m.synth.type);
      else slots++;
    }
    return slots + types.size;
  }
  function removalFreesSlot(minions, target) {
    if (!target || !target.synth) return true;
    return !minions.some(x => x !== target && x.synth && x.synth.type === target.synth.type);
  }
  function synthGroups(p) {
    const map = new Map();
    for (const m of p.minions || []) {
      if (!m.synth) continue;
      let g = map.get(m.synth.type);
      if (!g) { g = { type: m.synth.type, need: m.synth.need, to: m.synth.to, toId: m.synth.toId, kind: m.synth.kind || 'syn', count: 0 }; map.set(m.synth.type, g); }
      g.count++;
    }
    return [...map.values()].map(g => Object.assign(g, { ready: g.count >= g.need }));
  }
  const RAR_RANK = { common: 0, rare: 1, epic: 2, legend: 3, mythic: 4 };
  // 合成：同一类型的合成卡凑够合成描述里的张数 → 合成为目标卡（消耗对应张数）
  function combine(g, pid, type) {
    const p = g.players[pid];
    if (!p) return { ok: false, msg: '玩家不存在' };
    const group = (p.minions || []).filter(m => m.synth && m.synth.type === type);
    if (!group.length) return { ok: false, msg: '没有该类型的合成卡' };
    const need = group[0].synth.need;
    if (group.length < need) return { ok: false, msg: `「${type}」还需 ${need - group.length} 张合成卡` };
    const targetCard = byId(group[0].synth.toId) || (window.CARDS || []).find(c => c.name === group[0].synth.to);
    if (!targetCard || targetCard.type !== 'minion') return { ok: false, msg: '合成目标不存在' };
    const sorted = group.slice().sort((a, b) => (RAR_RANK[a.rarity] || 0) - (RAR_RANK[b.rarity] || 0) || String(a.uid).localeCompare(String(b.uid)));
    const consume = sorted.slice(0, need);
    // 决斗期已派上场（待结算）的材料不能合掉，否则会把已派出的随从凭空抽走
    if (g.phase === 'duel' && g.duel && !g.duel.revealed) {
      const assigned = new Set();
      for (const fid of Object.keys(g.duel.picks || {})) {
        const pk = g.duel.picks[fid] && g.duel.picks[fid][pid];
        if (pk && pk.minion) assigned.add(pk.minion);
      }
      if (consume.some(m => assigned.has(m.uid))) return { ok: false, msg: '有材料本小回合已派出，等结算或下一小回合再合成' };
    }
    const remaining = p.minions.filter(x => !consume.includes(x));
    if (minionSlotCount(remaining) + 1 > MINION_CAP) return { ok: false, msg: `合成后还需 1 个随从格（当前 ${minionSlotCount(p.minions)}/${MINION_CAP}），先腾出空位` };
    for (const m of consume) {
      if (m.equips && m.equips.length) m.equips.forEach(e => p.equips.push(e));
      p.minions.splice(p.minions.indexOf(m), 1);
    }
    const inst = makeMinion(targetCard);
    p.minions.push(inst);
    applyTechMods(p, inst);
    const kind = group[0].synth.kind || 'syn';
    const verb = kind === 'elem' ? '以元素材料合成' : kind === 'combo' ? '以组合部件合体出' : '合成';
    log(g, `${p.name} ${verb}「${type}」${need} 张 → 获得「${targetCard.name}」`, pid);
    return { ok: true, card: inst, consumed: consume.map(m => ({ uid: m.uid, name: m.name })) };
  }

  // ───────── 属性增减层（临时 / 永久 / 装备） ─────────
  let modSeq = 1;
  const newModId = () => 'm' + (modSeq++);
  function addStatMod(m, mod) {
    const atk = mod.atk || 0, hp = mod.hp || 0;
    if (atk) m.atk = Math.max(0, m.atk + atk);
    if (hp) {
      m.maxHp = Math.max(1, m.maxHp + hp);
      m.hp = Math.max(1, Math.min(m.maxHp, m.hp + hp));
    }
    if (!Array.isArray(m.mods)) m.mods = [];
    m.mods.push({ id: mod.id || newModId(), tag: mod.tag || 'perm', atk, hp, source: mod.source || null });
    return m.mods[m.mods.length - 1];
  }
  function removeStatMod(m, id) {
    const arr = m.mods || [];
    const i = arr.findIndex(x => x.id === id);
    if (i < 0) return false;
    const mod = arr.splice(i, 1)[0];
    if (mod.atk) m.atk = Math.max(0, m.atk - mod.atk);
    if (mod.hp) {
      m.maxHp = Math.max(1, m.maxHp - mod.hp);
      m.hp = Math.max(1, Math.min(m.maxHp, m.hp - mod.hp));
    }
    return true;
  }
  function shiftMod(m, id, da, dh) {
    const mod = (m.mods || []).find(x => x.id === id);
    if (!mod) return false;
    if (da) { mod.atk += da; m.atk = Math.max(0, m.atk + da); }
    if (dh) {
      mod.hp += dh;
      m.maxHp = Math.max(1, m.maxHp + dh);
      m.hp = Math.max(1, Math.min(m.maxHp, m.hp + dh));
    }
    return true;
  }
  function modsSum(m, tags) {
    const out = { atk: 0, hp: 0 };
    for (const x of m.mods || []) {
      if (tags && !tags.includes(x.tag)) continue;
      out.atk += x.atk || 0; out.hp += x.hp || 0;
    }
    return out;
  }

  // ───────── 人族 · 科技 ─────────
  // 给随从补齐玩家已解锁的科技档位加成（永久层，进化后由 modsSum 带过去）
  function applyTechMods(p, m) {
    if (!p || !p.techTier || !m) return;
    for (let t = 1; t <= p.techTier && t <= TECH_TIERS.length; t++) {
      const b = TECH_TIERS[t - 1];
      const id = 'tech:' + t;
      if ((m.mods || []).some(x => x.id === id)) continue;
      addStatMod(m, { id, tag: 'perm', atk: b.atk, hp: b.hp, source: 'tech' });
    }
  }
  // 参战累积科技；跨过阈值时给全体随从（含场下）加永久属性
  function addTech(g, p, n) {
    if (!n || !p) return;
    p.tech = (p.tech || 0) + n;
    let tier = p.techTier || 0;
    while (tier < TECH_TIERS.length && p.tech >= TECH_TIERS[tier].need) {
      const b = TECH_TIERS[tier];
      tier++;
      p.techTier = tier;
      for (const m of p.minions) applyTechMods(p, m);
      const gain = [b.atk ? `攻击力 +${b.atk}` : '', b.hp ? `生命 +${b.hp}` : ''].filter(Boolean).join('、');
      log(g, `<b>科技突破 ${b.need} 点</b>：「${p.name}」全体随从 ${gain}（科技 ${p.tech}）`, p.id);
    }
  }

  function makeInstance(card) {
    if (card.type === 'minion') return makeMinion(card);
    if (card.type === 'spell') return makeSpell(card);
    return makeEquip(card);
  }

  // ───────── 开局 ─────────
  function newGame(cfg) {
    const c = Object.assign({
      playerCount: 3, startGold: 20, startHp: 20, drawCost: 2, eventCount: 10,
      subRounds: 3, cooldownMode: 'round', allowEmpty: false, minMinions: 10,
      twoPlayerThreeLanes: true,
      // 决胜期：从第 suddenFrom 大回合起，所有随从攻击力每大回合 +(round - suddenFrom + 1)
      suddenFrom: 6, suddenStep: 1,
      // F 战场奇遇：每隔 fRewardEvery 轮 F 战斗，该轮 F 的唯一获胜者获得随机奖励
      // （金币 / 基地回血 / 某族史诗及以上支援卡：随从·法术·装备）
      fReward: true, fRewardEvery: 2,
    }, cfg || {});
    const g = {
      cfg: c, phase: 'setup', log: [], logMeta: [],
      players: [], adventure: null, prep: null, duel: null, winner: null,
    };
    for (let i = 0; i < c.playerCount; i++) {
      g.players.push({
        id: i, name: '玩家' + (i + 1), race: null,
        gold: c.startGold, hp: c.startHp,
        minions: [], spells: [], equips: [],
        pendingCards: [], discardNeed: 0,   // 跑团卡牌奖励：先记账，进备战时再随机抽取
        pendingCard: null,                  // 满格抽到的随从：先抽到、再让玩家选一个旧随从替换
        activeSpells: [],   // 生效中的永久法术（可被否决）
        tech: 0, techTier: 0,   // 人族科技值与已解锁档位
        pity: 0, freeDraws: 0, alive: true,
      });
    }
    return g;
  }

  // 找不到本族卡时的兜底（新卡池里没有娜迦 / 巨魔等种族，或某族没有普通法术）
  function cardsOfWithFallback(race, type) {
    let list = cardsOf(race, type);
    if (!list.length) list = cardsOf('neutral', type);
    if (!list.length) list = (window.CARDS || []).filter(c => !c.token && c.type === type);
    return list;
  }
  function setRace(g, pid, race) {
    const p = g.players[pid];
    p.race = race;
    // 起始牌：3 张本族普通随从 + 1 张本族普通法术（无本族卡时回退到中立 / 全池，保证任何种族可开局）
    let commons = cardsOf(race, 'minion').filter(c => c.rarity === 'common');
    if (!commons.length) commons = cardsOfWithFallback(race, 'minion').filter(c => c.rarity === 'common');
    if (!commons.length) commons = cardsOfWithFallback(race, 'minion');
    shuffle(commons).slice(0, 3).forEach(c => p.minions.push(makeMinion(c)));
    let sp = cardsOf(race, 'spell').filter(c => c.rarity === 'common');
    if (!sp.length) sp = cardsOfWithFallback(race, 'spell').filter(c => c.rarity === 'common');
    if (!sp.length) sp = cardsOfWithFallback(race, 'spell');
    if (sp.length) p.spells.push(makeSpell(pick(sp)));
  }

  function escText(sTxt) { return String(sTxt == null ? '' : sTxt).replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch])); }

  // 战报。privPid：这条只给该玩家（及主持台）看；省略则公开。
  // g.logMeta 与 g.log 等长，存每条的私有归属（null = 公开），联机时服务器据此脱敏。
  function log(g, html, privPid) {
    if (!g.logMeta) g.logMeta = new Array(g.log.length).fill(null);
    g.log.push(html);
    g.logMeta.push(privPid === undefined ? null : privPid);
    if (g.log.length > 400) { g.log.shift(); g.logMeta.shift(); }
  }

  // 读档后把 uid 计数器推到已用最大值之后，避免新卡 uid 撞车
  function syncUidSeq(g) {
    let max = 0;
    const scan = arr => (arr || []).forEach(x => {
      const n = parseInt(String(x.uid || '').replace(/\D/g, ''), 10);
      if (n > max) max = n;
      if (x.equips) scan(x.equips);
    });
    (g.players || []).forEach(p => { scan(p.minions); scan(p.spells); scan(p.equips); });
    if (max >= uidSeq) uidSeq = max + 1;
    return uidSeq;
  }

  // ───────── 阶段一：跑团 ─────────
  function startAdventure(g) {
    const groups = (window.EVENT_GROUPS || []).filter(x => x && Array.isArray(x.events));
    const count = Math.max(1, Math.ceil((Number(g.cfg.eventCount) || 10) / 10));
    // 玩家导入的自定义事件组优先进入牌堆；不足的目标事件数再由内置事件组补齐
    const custom = shuffle(groups.filter(x => x.custom));
    const builtin = shuffle(groups.filter(x => !x.custom));
    const picked = custom.slice(0, count);
    const target = count * 10;
    let filled = picked.reduce((s, x) => s + x.events.length, 0);
    while (filled < target && builtin.length) {
      const grp = builtin.shift();
      picked.push(grp);
      filled += grp.events.length;
    }
    const deck = picked.flatMap(group => group.events.map(e => `${group.id}:${e.n}`));
    g.adventure = { deck, idx: 0, choices: {}, revealed: false, results: null, history: [] };
    if (!deck.length) return startPrep(g);
    g.phase = 'adventure';
    log(g, `<b>跑团阶段开始</b>，共 ${deck.length} 个事件。`);
  }
  function currentEvent(g, pid) {
    const a = g.adventure;
    const id = a && a.deck[a.idx];
    if (id == null) return null;
    if (a.revealed && a.results?.[pid]?.view) return a.results[pid].view;
    const [gid, n] = String(id).split(':');
    const group = (window.EVENT_GROUPS || []).find(x => x.id === gid);
    const e = group && group.events[Number(n) - 1];
    if (!e) return null;
    const p = g.players[pid];
    if (p && e.when && !conditionMet(p, e.when)) {
      // 未卷入该事件：文案与选项都取自事件本身的 miss 设计，不再复用一套全服通用的固定选项
      const bonus = [['gold', 1], ['hp', 1], ['free', 1], ['gold', 0]];
      const labels = e.miss && Array.isArray(e.miss.opts) && e.miss.opts.length === 4
        ? e.miss.opts
        : ['沿路拾取补给', '扎营修缮', '整理交易凭证', '记下旧路标并离开'];
      const fx = Array.isArray(e.miss?.fx) ? e.miss.fx : [];
      return {
        title: e.title, theme: group.name, text: e.miss?.note || e.bg,
        options: labels.map((label, i) => {
          const [t, k] = bonus[i];
          return { label, miss: true, effects: [...fx, ...(k ? [{ t, n: k }] : [])] };
        }),
      };
    }
    return { title: e.title, theme: group.name, text: e.bg, options: e.opts.map(o => ({ ...o, locked: !!p && !!((o.need && !conditionMet(p, o.need)) || (o.closed && conditionMet(p, o.closed))) })) };
  }
  function conditionMet(p, cond) {
    if (!cond) return true;
    return cond.terms.some(and => and.every(t => {
      if (t.k === 'flag') return !!p.flags?.[t.name] !== t.not;
      const a = t.k === 'rep' ? (p.rep?.[t.faction] || 0) : p[t.res];
      return ({ '>=': a >= t.n, '<=': a <= t.n, '>': a > t.n, '<': a < t.n, '=': a === t.n })[t.op];
    }));
  }
  function choose(g, pid, optIdx) {
    if (g.adventure.revealed) return { ok: false, msg: '本事件已揭晓' };
    const opt = Number.isInteger(optIdx) && currentEvent(g, pid)?.options[optIdx];
    if (!opt || !g.players[pid]?.alive) return { ok: false, msg: '选项不存在' };
    if (opt.locked) return { ok: false, msg: '当前剧情条件不满足' };
    g.adventure.choices[pid] = optIdx;
    return { ok: true };
  }
  function allChosen(g) {
    return g.players.filter(p => p.alive).every(p => g.adventure.choices[p.id] !== undefined);
  }
  function revealEvent(g) {
    const a = g.adventure;
    if (a.revealed) return;
    a.revealed = true;
    a.results = {};
    for (const p of g.players) {
      if (!p.alive) continue;
      const oi = a.choices[p.id];
      const view = currentEvent(g, p.id);
      const opt = view?.options[oi];
      if (!opt || opt.locked) { a.results[p.id] = { skipped: true }; continue; }
      const hidden = opt.hidden && conditionMet(p, opt.hidden.need) ? opt.hidden : null;
      for (const key of Object.keys(p.rep || {})) p.rep[key] -= Math.sign(p.rep[key]);
      const applied = applyEffects(g, p, [...(opt.effects || []), ...(opt.set || []), ...(hidden ? [...hidden.cost, ...hidden.give] : [])]);
      // 隐藏奖励的实际内容（奖励 / 代价 / 说明）——界面与历史记录都据此展示，不能再只写 flavor 文案
      const hiddenInfo = hidden ? {
        why: hidden.why || '',
        giveText: fxText(hidden.give || []),
        costText: fxText(hidden.cost || []),
        pendingDraw: (hidden.give || []).some(f => f.t === 'card' && !f.name && f.pool !== 'equip' && f.pool !== 'spell'),
      } : null;
      a.results[p.id] = { optIdx: oi, applied, long: opt.long, res: opt.res || opt.long, ref: opt.ref || '', label: opt.label, bonus: hidden?.why, hiddenInfo, involved: !opt.miss, view: { ...view, options: view.options.map(({ label, locked }) => ({ label, locked })) } };
      if (hidden) {
        const costPart = hiddenInfo.costText ? `；代价：${hiddenInfo.costText}` : '';
        const drawPart = hiddenInfo.pendingDraw ? '（卡牌奖励在备战开始时抽取）' : '';
        log(g, `<b>🎁 隐藏奖励触发</b>：${p.name}「${opt.label}」→ ${hiddenInfo.giveText}${drawPart}${costPart}${hiddenInfo.why ? ` — ${hiddenInfo.why}` : ''}`);
      }
    }
    // 记录已揭晓事件历史（供主持台 / 玩家随时回看；只含已公开的揭晓结果）
    if (!Array.isArray(a.history)) a.history = [];
    const curId = a.deck[a.idx];
    const [gid, en] = String(curId || '').split(':');
    const grp = (window.EVENT_GROUPS || []).find(x => x.id === gid);
    const evDef = grp && grp.events[Number(en) - 1];
    const histResults = {};
    for (const pid of Object.keys(a.results)) {
      const r = a.results[pid];
      const pl = g.players[pid];
      if (!r) continue;
      histResults[pid] = r.skipped
        ? { skipped: true, name: pl ? pl.name : ('玩家' + (Number(pid) + 1)) }
        : {
          name: pl ? pl.name : ('玩家' + (Number(pid) + 1)),
          optIdx: r.optIdx, label: r.label, involved: r.involved !== false,
          applied: r.applied || [], res: r.res || '', ref: r.ref || '',
          bonus: r.bonus || '', hiddenInfo: r.hiddenInfo || null,
        };
    }
    a.history.push({
      id: curId || '', n: a.idx + 1,
      title: evDef ? evDef.title : '', theme: grp ? grp.name : '', text: evDef ? evDef.bg : '',
      results: histResults,
    });
    const ev = currentEvent(g);
    if (ev) log(g, `<b>事件「${ev.title}」</b>揭晓。`);
  }
  function nextEvent(g) {
    const a = g.adventure;
    a.idx++; a.choices = {}; a.revealed = false; a.results = null;
    if (a.idx >= a.deck.length) startPrep(g);
  }

  // ───────── 效果结算 ─────────
  function cardRewardLabel(f) {
    if (f.name) return `【${f.name}】`;
    if (f.race) return `${FACTION_CN[f.race] || f.race} 种族卡`;
    const rar = ({ c: '普通', r: '稀有', e: '史诗', l: '传说', m: '神话' })[f.rarity];
    if (rar) return `${rar}卡`;
    if (f.pool === 'equip') return '装备卡';
    if (f.pool === 'spell') return '法术卡';
    if (f.pool === 'minion') return '随从卡';
    if (f.pool === 'neutral') return '中立卡';
    return '卡牌';
  }
  // 把效果列表写成中文摘要（隐藏奖励明细 / 历史记录用）
  function fxText(fxList) {
    const parts = [];
    let gold = 0;
    for (const f of fxList || []) {
      if (!f) continue;
      const n = f.n || 1;
      switch (f.t) {
        case 'gold': gold += n; break;
        case 'hp': parts.push(`基地生命 ${n > 0 ? '+' : ''}${n}`); break;
        case 'rep': parts.push(`${FACTION_CN[f.faction] || f.faction}声望 ${n > 0 ? '+' : ''}${n}`); break;
        case 'card': parts.push(`获得${cardRewardLabel(f)}${n > 1 ? ` ×${n}` : ''}`); break;
        case 'losecard': parts.push(`失去随机卡牌 ×${n}`); break;
        case 'buff': parts.push(`随机随从 ${f.a >= 0 ? '+' : ''}${f.a}/${f.h >= 0 ? '+' : ''}${f.h}`); break;
        case 'lvl': parts.push(`随机随从升级 ×${n}`); break;
        case 'free': parts.push(`免费抽卡 ×${n}`); break;
        case 'flag': parts.push(`获得剧情标记「${f.name}」`); break;
        case 'unflag': parts.push(`清除剧情标记「${f.name}」`); break;
        default: break;
      }
    }
    if (gold) parts.unshift(`金币 ${gold > 0 ? '+' : ''}${gold}`);
    return parts.join('，');
  }
  function applyEffects(g, p, fxList) {
    const out = [];
    for (const f of fxList || []) {
      switch (f.t) {
        case 'gold':
          p.gold = Math.max(0, p.gold + f.n);
          out.push(`金币 ${f.n > 0 ? '+' : ''}${f.n}`);
          break;
        case 'hp':
          // 基地生命没有上限：加血可以直接超过初始值
          p.hp += f.n;
          if (p.hp <= 0) p.hp = 1; // 跑团阶段不致死
          out.push(`基地生命 ${f.n > 0 ? '+' : ''}${f.n}`);
          break;
        case 'rep': {
          const rep = p.rep || (p.rep = {});
          rep[f.faction] = Math.max(-5, Math.min(5, (rep[f.faction] || 0) + f.n));
          break;
        }
        case 'flag': (p.flags || (p.flags = {}))[f.name] = true; break;
        case 'unflag': if (p.flags) delete p.flags[f.name]; break;
        case 'card': {
          // 例外：事件直接给的装备 / 法术（含指定名字的特殊装备，如【沉重铠甲】）当场到手，不延后随机抽；
          // 其余随机卡牌奖励先记在待抽卡账上，进入备战阶段再统一随机抽取；
          // 抽出来的随从即使超过 10 格也不折金币，由玩家自己挑多余的丢弃。
          const nameFound = !f.name || (window.CARDS || []).some(x => x.name === f.name);
          const direct = (!!f.name && nameFound) || f.pool === 'equip' || f.pool === 'spell';
          if (g.phase === 'adventure' && !direct) {
            const n = f.n || 1;
            if (!Array.isArray(p.pendingCards)) p.pendingCards = [];
            for (let i = 0; i < n; i++) {
              p.pendingCards.push({ name: f.name || null, rarity: f.rarity || null, race: f.race || null, pool: f.pool || null });
            }
            out.push(`战利品：${cardRewardLabel(f)} ×${n}（备战时抽取）`);
            break;
          }
          for (let i = 0; i < (f.n || 1); i++) {
            let c;
            const rarity = ({ c: 'common', r: 'rare', e: 'epic', l: 'legend', m: 'mythic' })[f.rarity] || f.rarity;
            if (f.name) {
              c = (window.CARDS || []).find(x => x.name === f.name);
              // 旧事件点名的卡不在新卡池时：回退为随机同类型 / 任意卡，避免奖励丢失
              if (!c) c = rollCard(g, p, f.pool || 'any', rarity || null);
            } else if (f.race) {
              const pool = (window.CARDS || []).filter(x => !x.token && x.race === f.race && (!f.pool || x.type === f.pool));
              c = pool.length ? pick(pool) : rollCard(g, p, f.pool || 'any', rarity || null);
            } else {
              c = rollCard(g, p, f.pool, rarity);
            }
            if (!c) continue;
            pushCard(p, c); out.push(`获得「${c.name}」`);
          }
          break;
        }
        case 'losecard': {
          for (let i = 0; i < (f.n || 1); i++) {
            const pool = p.minions.concat(p.spells, p.equips);
            if (!pool.length) break;
            const victim = pick(pool);
            removeCard(p, victim.uid);
            out.push(`失去「${victim.name}」`);
          }
          break;
        }
        case 'buff': {
          const ms = p.minions;
          if (ms.length) {
            const m = pick(ms);
            addStatMod(m, { tag: 'perm', atk: f.a, hp: f.h, source: 'event' });
            out.push(`「${m.name}」${f.a >= 0 ? '+' : ''}${f.a}/${f.h >= 0 ? '+' : ''}${f.h}`);
          }
          break;
        }
        case 'lvl': {
          const ms = p.minions.filter(m => m.level < 1);
          if (ms.length) { const m = pick(ms); upgradeMinion(m); if (isSkillRarity(m)) upgradeSkill(m); out.push(`「${m.name}」已升级`); }
          break;
        }
        case 'free':
          p.freeDraws += f.n; out.push(`免费抽卡 ×${f.n}`);
          break;
      }
    }
    return out;
  }

  function rollCard(g, p, pool, rarity) {
    let cands = (window.CARDS || []).filter(c => !c.token);
    if (pool === 'neutral') cands = cands.filter(c => c.race === 'neutral');
    else if (pool === 'minion') cands = cands.filter(c => c.race === p.race && c.type === 'minion');
    else if (pool === 'spell') cands = cands.filter(c => c.race === p.race && c.type === 'spell');
    else if (pool === 'equip') cands = cands.filter(c => (c.race === p.race || c.race === 'neutral') && c.type === 'equip');
    else cands = cands.filter(c => c.race === p.race || c.race === 'neutral');
    // 新卡池里某些种族（娜迦/巨魔）没有卡：按类型回退到中立 / 全池
    if (!cands.length && pool && pool !== 'any' && pool !== 'neutral') {
      const tp = pool === 'minion' ? 'minion' : pool === 'spell' ? 'spell' : pool === 'equip' ? 'equip' : null;
      cands = (window.CARDS || []).filter(c => !c.token && (!tp || c.type === tp));
    }
    if (rarity) {
      const sub = cands.filter(c => c.rarity === rarity);
      if (sub.length) cands = sub;
    }
    if (!cands.length) return null;
    const want = rarity || rollRarity(p.pity);
    let pool2 = cands.filter(c => c.rarity === want);
    if (!pool2.length) pool2 = cands;
    return pick(pool2);
  }

  function insertInstance(p, inst, type) {
    if (type === 'minion') {
      p.minions.push(inst); applyTechMods(p, inst);
      // 新卡「你的下一张卡牌 +N攻/+N血」：加在本张获得的随从上
      if (p.nextCardBuff && (p.nextCardBuff.a || p.nextCardBuff.h)) {
        const b = p.nextCardBuff; p.nextCardBuff = null;
        addStatMod(inst, { tag: 'perm', atk: b.a || 0, hp: b.h || 0, source: 'nextBuff' });
      }
    } else if (type === 'spell') p.spells.push(inst);
    else p.equips.push(inst);
    return inst;
  }
  function pushCard(p, card) {
    return insertInstance(p, makeInstance(card), card.type);
  }
  function removeCard(p, uidStr) {
    for (const k of ['minions', 'spells', 'equips']) {
      const i = p[k].findIndex(x => x.uid === uidStr);
      if (i >= 0) { p[k].splice(i, 1); return true; }
    }
    return false;
  }

  // ───────── 阶段二：备战 ─────────
  // 把跑团阶段攒下的卡牌奖励在备战开始时统一随机抽取（超过随从格的部分不折金币，交给玩家丢弃）
  function resolveEventCards(g, p) {
    const list = Array.isArray(p.pendingCards) ? p.pendingCards : [];
    p.pendingCards = [];
    const draws = [];
    for (const spec of list) {
      let c = null;
      const rarity = ({ c: 'common', r: 'rare', e: 'epic', l: 'legend', m: 'mythic' })[spec.rarity] || spec.rarity;
      if (spec.name) {
        c = (window.CARDS || []).find(x => x.name === spec.name);
        if (!c) c = rollCard(g, p, spec.pool || 'any', rarity || null);
      } else if (spec.race) {
        const pool = (window.CARDS || []).filter(x => !x.token && x.race === spec.race && (!spec.pool || x.type === spec.pool));
        c = pool.length ? pick(pool) : rollCard(g, p, spec.pool || 'any', rarity || null);
      } else {
        c = rollCard(g, p, spec.pool, rarity);
      }
      if (!c) continue;
      const inst = pushCard(p, c);
      draws.push({ uid: inst.uid, name: c.name, rarity: c.rarity, type: c.type });
    }
    if (draws.length) log(g, `${p.name} 抽取跑团卡牌：${draws.map(d => `「${d.name}」`).join('、')}`, p.id);
    return draws;
  }
  function startPrep(g) {
    g.phase = 'prep';
    g.prep = { active: pid0(g), eventDraws: {} };
    for (const p of g.players) {
      if (!p.alive) continue;
      g.prep.eventDraws[p.id] = resolveEventCards(g, p);
      p.discardNeed = Math.max(0, minionSlotCount(p.minions) - MINION_CAP);
      if (p.discardNeed > 0) log(g, `<b>${p.name} 的随从格超出上限</b>：请处理 ${p.discardNeed} 格多余随从（出售可按稀有度换金币，丢弃不返还金币），处理完才能继续行动。`, p.id);
    }
    log(g, '<b>备战阶段开始</b>：抽卡、装备、升级、出售。');
  }
  // 丢弃事件抽卡后超出随从格上限的多余随从（不返还金币，只有这种处理方式；随从身上的装备退回装备栏）
  function discardMinion(g, pid, uidStr) {
    const p = g.players[pid];
    if (!p) return { ok: false, msg: '玩家不存在' };
    if (g.phase !== 'prep') return { ok: false, msg: '只能在备战阶段丢弃多余随从' };
    if (!(p.discardNeed > 0)) return { ok: false, msg: '没有多余随从需要丢弃' };
    const m = p.minions.find(x => x.uid === uidStr);
    if (!m) return { ok: false, msg: '随从不存在' };
    if (!removalFreesSlot(p.minions, m)) return { ok: false, msg: '这张合成卡与同类型卡共用一格，丢弃它腾不出随从格' };
    if (m.equips && m.equips.length) m.equips.forEach(e => p.equips.push(e));
    p.minions.splice(p.minions.indexOf(m), 1);
    p.discardNeed = Math.max(0, minionSlotCount(p.minions) - MINION_CAP);
    log(g, `${p.name} 丢弃多余随从「${m.name}」（随从格 ${minionSlotCount(p.minions)}/${MINION_CAP}）`, pid);
    return { ok: true, name: m.name, discardNeed: p.discardNeed };
  }
  function pid0(g) { const p = g.players.find(x => x.alive); return p ? p.id : 0; }

  function drawCost(g) { return g.cfg.drawCost; }

  // 抽卡：先抽卡，再处理替换。
  // 若随从格已满且抽到的是随从（又不能并入同类型合成组），新卡先挂到 p.pendingCard 等玩家挑一个旧随从替换；
  // 期间其他操作锁住，直到 replaceDraw 完成。抽到法术 / 装备不需要替换。
  function draw(g, pid, pool) {
    const p = g.players[pid];
    if (!p) return { ok: false, msg: '玩家不存在' };
    if (p.pendingCard) return { ok: false, msg: `请先处理刚抽到的「${p.pendingCard.name}」：替换一张旧随从，或直接出售 / 丢弃新卡` };
    const cost = drawCost(g, p);
    if (p.freeDraws > 0) p.freeDraws--;
    else if (p.gold >= cost) p.gold -= cost;
    else return { ok: false, msg: '金币不足' };

    const want = rollRarity(p.pity);
    let card;
    if (pool === 'minion') card = rollCard(g, p, 'minion', want);
    else if (pool === 'neutral') card = rollCard(g, p, 'neutral', want);
    else if (pool === 'equip') card = rollCard(g, p, 'equip', want);
    else if (pool === 'spell') card = rollCard(g, p, 'spell', want);
    else card = rollCard(g, p, 'any', want);
    if (!card) return { ok: false, msg: '该卡池为空' };

    if (['epic', 'legend', 'mythic'].includes(card.rarity)) p.pity = 0; else p.pity++;
    const inst = makeInstance(card);
    if (card.type === 'minion') {
      // 同类型合成卡直接并入现有合成组，不占新的随从格，也无需替换
      const mergeSynth = card.synth && p.minions.some(x => x.synth && x.synth.type === card.synth.type);
      if (!mergeSynth && minionSlotCount(p.minions) >= MINION_CAP) {
        p.pendingCard = inst;   // 先抽到；玩家看到牌之后再指定替换谁
        log(g, `${p.name} 抽到「${card.name}」（${RARITY_CN[card.rarity]}），随从格已满：可替换一张旧随从，或直接出售 / 丢弃新卡`, pid);
        return { ok: true, card: inst, pendingReplace: true };
      }
    }
    insertInstance(p, inst, card.type);
    log(g, `${p.name} 抽到「${card.name}」${card.type === 'minion' && card.synth && p.minions.some(x => x !== inst && x.synth && x.synth.type === card.synth.type) ? `（并入合成[${card.synth.type}]组，共占 1 格）` : ''}（${RARITY_CN[card.rarity]}）`, pid);
    return { ok: true, card: inst, pendingReplace: false };
  }

  // 满格抽到随从后的「替换」步骤：用 pendingCard 换掉指定旧随从（旧随从身上的装备退回装备栏）
  function replaceDraw(g, pid, targetUid) {
    const p = g.players[pid];
    if (!p) return { ok: false, msg: '玩家不存在' };
    if (!p.pendingCard) return { ok: false, msg: '没有等待处理的新随从' };
    if (!['prep', 'duel'].includes(g.phase)) return { ok: false, msg: '当前阶段不能替换随从' };
    if (g.phase === 'duel' && g.duel && g.duel.revealed) return { ok: false, msg: '本小回合已揭晓，下一小回合再替换' };
    const target = p.minions.find(x => x.uid === targetUid);
    if (!target) return { ok: false, msg: '要替换的随从不存在' };
    // 正在战场上的随从不能当替换目标，否则会把已派出的兵抽走
    if (g.phase === 'duel' && g.duel && !g.duel.revealed) {
      const onField = Object.values(g.duel.picks || {}).some(o => o[pid] && o[pid].minion === targetUid);
      if (onField) return { ok: false, msg: '该随从本小回合已派出，换一个' };
    }
    if (!removalFreesSlot(p.minions, target)) return { ok: false, msg: '这张合成卡与同类型卡共用一格，替换它腾不出随从格，换一张' };
    if (target.equips && target.equips.length) target.equips.forEach(e => p.equips.push(e));
    p.minions.splice(p.minions.indexOf(target), 1);
    const inst = p.pendingCard;
    p.pendingCard = null;
    insertInstance(p, inst, 'minion');
    log(g, `${p.name} 用「${inst.name}」替换掉「${target.name}」（${RARITY_CN[inst.rarity]}）`, pid);
    return { ok: true, card: inst, replaced: { uid: target.uid, name: target.name } };
  }

  // 随从格空出后，把挂起的抽卡随从自动补入随从列（满格抽卡后出售旧随从 / 卖出其他卡有空位时）
  function finishPending(g, p) {
    const inst = p.pendingCard;
    if (!inst) return null;
    if (minionSlotCount(p.minions) >= MINION_CAP) return null;
    p.pendingCard = null;
    insertInstance(p, inst, 'minion');
    log(g, `${p.name} 随从格已空出，刚抽到的「${inst.name}」自动加入随从列`, p.id);
    return inst;
  }
  // 满格抽到不想要的随从：直接出售新抽到的卡（按稀有度换金币，不占随从格）
  function sellPending(g, pid) {
    const p = g.players[pid];
    if (!p) return { ok: false, msg: '玩家不存在' };
    if (!p.pendingCard) return { ok: false, msg: '没有等待处理的新随从' };
    if (!['prep', 'duel'].includes(g.phase)) return { ok: false, msg: '当前阶段不能出售' };
    if (g.phase === 'duel' && g.duel && g.duel.revealed) return { ok: false, msg: '本小回合已揭晓，下一小回合再处理' };
    const inst = p.pendingCard;
    p.pendingCard = null;
    const gain = SELL[inst.rarity] || 1;
    p.gold += gain;
    log(g, `${p.name} 出售刚抽到的「${inst.name}」+${gain} 金（不占随从格）`, pid);
    return { ok: true, gain, name: inst.name };
  }
  // 满格抽到不想要的随从：直接丢弃新抽到的卡（不返还金币，不占随从格）
  function discardPending(g, pid) {
    const p = g.players[pid];
    if (!p) return { ok: false, msg: '玩家不存在' };
    if (!p.pendingCard) return { ok: false, msg: '没有等待处理的新随从' };
    if (!['prep', 'duel'].includes(g.phase)) return { ok: false, msg: '当前阶段不能丢弃' };
    if (g.phase === 'duel' && g.duel && g.duel.revealed) return { ok: false, msg: '本小回合已揭晓，下一小回合再处理' };
    const inst = p.pendingCard;
    p.pendingCard = null;
    log(g, `${p.name} 丢弃刚抽到的「${inst.name}」（不占随从格，不返还金币）`, pid);
    return { ok: true, name: inst.name };
  }

  function upgradeCost(m) { return m.level >= 1 ? null : (UPGRADE_COST[m.rarity] || 4); }
  function isSkillRarity(m) { return m.rarity === 'legend' || m.rarity === 'mythic'; }

  // 只升一级。所有稀有度都是 +2/+2；传说 / 神话多付 2 金换技能强化。
  // 如果给它们减半属性，每金收益只有普通的 1/3，高稀有度随从反而没人愿意升。
  function upgradeMinion(m) {
    if (m.level >= 1) return false;
    m.level = 1;
    m.atk += UP_ATK; m.hp += UP_HP; m.maxHp += UP_HP;
    m.upBonus = { a: UP_ATK, h: UP_HP };   // 进化时要把这份升级加成带过去
    return true;
  }

  // 传说 / 神话的技能强化：战吼、亡语、激怒、光环、成长三类都抬一档。
  // 没有任何数值技能的，补一条「战吼：对敌方随从造成 1 点伤害」，保证「升了就变强」。
  function upgradeSkill(m) {
    const bumpable = ['atk', 'hp', 'heal', 'gold', 'draw', 'free', 'siege', 'dmg', 'weak', 'enrage'];
    let touched = false;
    for (const fx of m.fx) {
      if (!bumpable.includes(fx.op)) continue;
      fx.n += 1;
      touched = true;
    }
    if (!touched && m.grow) { m.grow.a += 1; m.grow.h += 1; touched = true; }
    if (!touched) {
      m.fx.push({ trigger: 'battlecry', op: 'dmg', n: 1 });
      if (!m.kw.includes('battlecry')) m.kw.push('battlecry');
    }
    m.text = skillText(m);
  }

  // 按当前 fx / kw / grow / evo 重新生成卡面文案。
  // 不能用全局替换数字 —— 那会把「成长 +2/+2」也改掉，与真实数值对不上。
  const OP_TEXT = {
    dmg: n => `对敌方随从造成 ${n} 点伤害`,
    siege: n => `对敌方基地造成 ${n} 点伤害`,
    heal: n => `为己方基地恢复 ${n} 点生命`,
    atk: n => `攻击力 ${n > 0 ? '+' : ''}${n}`,
    hp: n => `生命 ${n > 0 ? '+' : ''}${n}`,
    weak: n => `敌方随从攻击力 -${n}`,
    gold: n => `获得 ${n} 金币`,
    draw: n => `抽 ${n} 张牌`,
    enrage: n => `受伤后攻击力 +${n}`,
    freeze: () => '冻结敌方随从（本场无法攻击）',
    nullify: () => '无效化敌方本场法术',
  };
  function skillText(m) {
    const parts = [];
    const grouped = { 战吼: [], 亡语: [] };
    for (const f of m.fx) {
      const label = f.trigger === 'battlecry' ? '战吼' : f.trigger === 'deathrattle' ? '亡语' : null;
      const txt = OP_TEXT[f.op] ? OP_TEXT[f.op](f.n) : null;
      if (!txt) continue;
      if (label) grouped[label].push(txt); else parts.push(txt);
    }
    for (const k of ['战吼', '亡语']) if (grouped[k].length) parts.push(`${k}：${grouped[k].join('，')}`);
    const simple = (m.kw || []).filter(k => !['battlecry', 'deathrattle', 'enrage', 'grow', 'evo', 'synth', 'combo', 'elem', 'tech', 'ctrl', 'revive'].includes(k));
    for (const k of simple) parts.push(KW_CN[k] || k);
    if (m.grow) parts.push(`成长：每获胜一次，永久 +${m.grow.a}/+${m.grow.h}`);
    if (m.evo) parts.push(`进化：累计获胜 ${m.evo.wins} 场后进化为「${m.evo.to}」`);
    if (m.tech) parts.push(`科技 ${m.tech}：参战时人族科技 +${m.tech}（人族科技达 3/6/10 点解锁全族加成）`);
    if (m.ctrl) parts.push(`控场 ${m.ctrl}：本小回合其他战场上的敌方随从攻击力 -${m.ctrl}`);
    if (m.revive) parts.push('复活：首次阵亡时以 1 点生命复活（整局一次）');
    if (m.synth) {
      if ((m.synth.kind || 'syn') === 'elem') parts.push(`元素材料（${m.synth.tier} 阶）：集齐 ${m.synth.need} 张同阶元素材料，合成为「${m.synth.to}」`);
      else if ((m.synth.kind || 'syn') === 'combo') parts.push(`组合[${m.synth.type}]：集齐 ${m.synth.need} 个部件，合体为「${m.synth.to}」`);
      else parts.push(`合成[${m.synth.type}]：集齐 ${m.synth.need} 张同类型合成卡，合成为「${m.synth.to}」`);
    }
    return parts.join('。') + (parts.length ? '。' : '');
  }

  function upgrade(g, pid, minionUid) {
    const p = g.players[pid];
    const m = p.minions.find(x => x.uid === minionUid);
    if (!m) return { ok: false, msg: '随从不存在' };
    const cost = upgradeCost(m);
    if (cost === null) return { ok: false, msg: '每个随从只能升级一次' };
    if (p.gold < cost) return { ok: false, msg: '金币不足' };
    p.gold -= cost;
    upgradeMinion(m);
    if (isSkillRarity(m)) upgradeSkill(m);
    log(g, `${p.name} 将「${m.name}」升级${isSkillRarity(m) ? '，技能同步强化' : ''}（${cost} 金）`, pid);
    return { ok: true, skill: isSkillRarity(m), cost };
  }

  function sell(g, pid, uidStr) {
    const p = g.players[pid];
    if (!p) return { ok: false, msg: '玩家不存在' };
    let inst = null;
    for (const k of ['minions', 'spells', 'equips']) inst = inst || p[k].find(x => x.uid === uidStr);
    if (!inst) return { ok: false, msg: '卡牌不存在' };
    // 卖随从时，其身上装备退回装备栏
    if (inst.equips && inst.equips.length) {
      inst.equips.forEach(e => p.equips.push(e));
    }
    removeCard(p, uidStr);
    const gain = SELL[inst.rarity] || 1;
    p.gold += gain;
    log(g, `${p.name} 出售「${inst.name}」+${gain} 金`, pid);
    // 事件抽卡后超出 10 格：卖掉随从腾出格位即减少待处理数（可以出售换金币，也可以丢弃不返金）
    const beforeNeed = p.discardNeed || 0;
    if (beforeNeed > 0) {
      p.discardNeed = Math.max(0, minionSlotCount(p.minions) - MINION_CAP);
      if (p.discardNeed < beforeNeed) log(g, `${p.name} 处理多余随从（还需处理 ${p.discardNeed} 格）`, pid);
    }
    // 满格抽卡挂起中：卖掉其他卡腾出随从格后，刚抽到的随从自动入列，不必再强制替换
    let placed = null;
    if (p.pendingCard && minionSlotCount(p.minions) < MINION_CAP) placed = finishPending(g, p);
    return { ok: true, gain, placed: placed ? { uid: placed.uid, name: placed.name } : null, discardNeed: p.discardNeed || 0 };
  }

  const DUR_CN = { battle: '临时', round: '本大回合', next: '下一回合生效', perm: '永久' };
  function describeEquip(e) {
    const parts = [];
    for (const f of e.fx || []) {
      if (f.trigger !== 'aura') continue;
      if (f.op === 'decay') { parts.push(`每次使用后，装备加成 -${f.n}`); continue; }
      if (f.op === 'slot') { parts.push(`特殊：可额外装备 ${f.n} 件`); continue; }
      if (!['atk', 'hp'].includes(f.op)) continue;
      let t = f.op === 'atk' ? `攻击力 ${f.n >= 0 ? '+' : ''}${f.n}` : `生命 ${f.n >= 0 ? '+' : ''}${f.n}`;
      t += `（${DUR_CN[f.dur || 'perm']}）`;
      if (f.p != null && f.p < 1) t = `${Math.round(f.p * 100)}% 概率：` + t;
      parts.push(t);
    }
    return parts.join('。') + (parts.length ? '。' : '');
  }
  function equipSlotsOf(m) {
    let cap = 1 + (m.extraEquipSlots || 0);
    for (const e of m.equips || []) {
      for (const f of e.fx || []) if (f.op === 'slot') cap += f.n;
      const ec = cardDefOf(e.cardId);
      if (ec && ec.extraEquipSlots) cap += ec.extraEquipSlots;
    }
    return cap;
  }
  // 装备的临时（本大回合）效果：每大回合开始时判定概率并生效，到下一大回合自动失效
  function applyEquipRoundFx(g, p, m, e, f, i, quiet) {
    if (f.dur !== 'round') return;
    const round = g.duel ? g.duel.round : 1;
    const modId = `eqr:${e.uid}:${i}:r${round}`;
    if ((m.mods || []).some(x => x.id === modId)) return;
    const prob = f.p == null ? 1 : f.p;
    if (prob < 1 && R() >= prob) {
      if (!quiet) log(g, `装备「${e.name}」${Math.round(prob * 100)}% 概率未触发`, p.id);
      return;
    }
    const atk = f.op === 'atk' ? f.n : 0, hp = f.op === 'hp' ? f.n : 0;
    addStatMod(m, { id: modId, tag: 'round', atk, hp, source: e.uid });
    if (m._atkNow !== undefined && atk) m._atkNow = Math.max(0, m._atkNow + atk);
    if (!quiet) log(g, `装备「${e.name}」临时生效：${atk ? '攻击力 ' + (atk >= 0 ? '+' : '') + atk : '生命 ' + (hp >= 0 ? '+' : '') + hp}（本大回合）`, p.id);
  }
  function refreshEquipRoundMods(g) {
    for (const p of g.players) for (const m of p.minions) for (const e of m.equips || []) {
      (e.fx || []).forEach((f, i) => { if ((f.op === 'atk' || f.op === 'hp') && f.dur === 'round') applyEquipRoundFx(g, p, m, e, f, i, false); });
    }
  }
  function expireRoundMods(g) {
    for (const p of g.players) for (const m of p.minions) {
      for (const id of (m.mods || []).filter(x => x.tag === 'round').map(x => x.id)) removeStatMod(m, id);
    }
  }
  // 临时效果的另一形态：施放/装备时挂起，到下一个大回合开始时才生效
  function scheduleNextMod(m, mod, round) {
    if (!Array.isArray(m.pendingMods)) m.pendingMods = [];
    m.pendingMods.push({ id: newModId(), atk: mod.atk || 0, hp: mod.hp || 0, source: mod.source || null, applyRound: round });
  }
  function applyPendingMods(g) {
    const round = g.duel ? g.duel.round : 1;
    for (const p of g.players) for (const m of p.minions) {
      if (!m.pendingMods || !m.pendingMods.length) continue;
      const keep = [];
      for (const pm of m.pendingMods) {
        if (pm.applyRound > round) { keep.push(pm); continue; }
        addStatMod(m, { id: 'next:' + pm.id, tag: 'round', atk: pm.atk, hp: pm.hp, source: pm.source });
        log(g, `「${m.name}」的下一回合效果生效：${pm.atk ? '攻击力 ' + (pm.atk >= 0 ? '+' : '') + pm.atk : '生命 ' + (pm.hp >= 0 ? '+' : '') + pm.hp}（本大回合）`, p.id);
      }
      m.pendingMods = keep;
    }
  }
  // 装备的「下一回合生效」效果：到点后判定概率并生效（持续该大回合），只触发一次
  function activateEquipNextMods(g) {
    const d = g.duel;
    if (!d) return;
    for (const p of g.players) for (const m of p.minions) for (const e of m.equips || []) {
      (e.fx || []).forEach((f, i) => {
        if (!['atk', 'hp'].includes(f.op) || f.dur !== 'next') return;
        const due = e.nextRound == null ? 1 : e.nextRound;
        if (d.round < due) return;
        e.nextApplied = e.nextApplied || {};
        if (e.nextApplied[i]) return;
        e.nextApplied[i] = true;
        const prob = f.p == null ? 1 : f.p;
        if (prob < 1 && R() >= prob) {
          log(g, `装备「${e.name}」下一回合效果 ${Math.round(prob * 100)}% 概率未触发`, p.id);
          return;
        }
        const atk = f.op === 'atk' ? f.n : 0, hp = f.op === 'hp' ? f.n : 0;
        addStatMod(m, { id: `eqn:${e.uid}:${i}:r${d.round}`, tag: 'round', atk, hp, source: e.uid });
        log(g, `装备「${e.name}」下一回合生效：${f.op === 'atk' ? '攻击力 ' + (atk >= 0 ? '+' : '') + atk : '生命 ' + (hp >= 0 ? '+' : '') + hp}（本大回合）`, p.id);
      });
    }
  }

  // 装备：每名角色 1 件（特殊装备可额外 +N 件）；备战期与决斗期（揭晓前）都能装，装上永久绑定。
  // 永久效果装备时判定概率；本大回合效果在每大回合开始时判定，跨战场生效；带 decay 的装备每次参战损耗。
  function equip(g, pid, equipUid, minionUid) {
    const p = g.players[pid];
    const e = p.equips.find(x => x.uid === equipUid);
    const m = p.minions.find(x => x.uid === minionUid);
    if (!e || !m) return { ok: false, msg: '目标不存在' };
    if (g.phase === 'duel' && g.duel && g.duel.revealed) return { ok: false, msg: '本小回合已揭晓，下一回合再装备' };
    const extraSlot = (e.fx || []).filter(f => f.op === 'slot').reduce((n, f) => n + f.n, 0);
    const cap = equipSlotsOf(m);
    if (m.equips.length >= cap + extraSlot) return { ok: false, msg: `每名角色最多携带 ${cap} 件装备（特殊装备除外）` };
    p.equips.splice(p.equips.indexOf(e), 1);
    m.equips.push(e);
    const notes = [];
    (e.fx || []).forEach((f, i) => {
      if (f.trigger !== 'aura') return;
      if (f.op === 'decay' || f.op === 'slot') return;
      if (!['atk', 'hp'].includes(f.op)) return;
      const dur = f.dur || 'perm';
      if (dur === 'round') {
        if (g.phase === 'duel') applyEquipRoundFx(g, p, m, e, f, i, true);
        notes.push('本大回合生效');
        return;
      }
      if (dur === 'next') {
        e.nextRound = (g.phase === 'duel' && g.duel ? g.duel.round : 0) + 1;
        notes.push(`下一回合生效（第 ${e.nextRound} 大回合）`);
        return;
      }
      const prob = f.p == null ? 1 : f.p;
      if (prob < 1 && R() >= prob) {
        notes.push(`${Math.round(prob * 100)}% 概率未触发`);
        return;
      }
      addStatMod(m, { id: `eq:${e.uid}:${i}`, tag: 'equip', atk: f.op === 'atk' ? f.n : 0, hp: f.op === 'hp' ? f.n : 0, source: e.uid });
      if (m._atkNow !== undefined && f.op === 'atk') m._atkNow = Math.max(0, m._atkNow + f.n);
    });
    const finalCap = equipSlotsOf(m);
    log(g, `${p.name} 给「${m.name}」装上「${e.name}」（永久绑定${finalCap > 1 ? `，可携带 ${finalCap} 件` : ''}${notes.length ? '；' + notes.join('，') : ''}）`, pid);
    return { ok: true };
  }

  // 装备一旦装上就永久绑定，不再支持脱下
  function unequip() {
    return { ok: false, msg: '装备已永久绑定在随从上，不能脱下或更换' };
  }

  // 装备耐久：带 decay 的装备每参战一次，其属性加成减少 N（不低于 0）
  function applyEquipDurability(g, ownerPid, m) {
    for (const e of m.equips || []) {
      const dec = (e.fx || []).find(f => f.op === 'decay');
      if (!dec || dec.n <= 0) continue;
      let changed = false;
      for (let i = 0; i < e.fx.length; i++) {
        const f = e.fx[i];
        if (f.trigger !== 'aura' || !['atk', 'hp'].includes(f.op) || f.n <= 0) continue;
        const cut = Math.min(f.n, dec.n);
        const modId = `eq:${e.uid}:${i}`;
        if (!shiftMod(m, modId, f.op === 'atk' ? -cut : 0, f.op === 'hp' ? -cut : 0)) continue;
        f.n -= cut; changed = true;
      }
      if (changed) {
        e.text = describeEquip(e);
        log(g, `装备「${e.name}」使用一次后损耗：${e.text}`, ownerPid);
      }
    }
  }

  // 保底：补齐到 minMinions 张随从（但绝不超过随从上限 10 格）
  function topUpMinions(g, pid) {
    const p = g.players[pid];
    const target = Math.max(1, Math.min(g.cfg.minMinions || 10, MINION_CAP));
    const need = target - minionSlotCount(p.minions);
    if (need <= 0) return 0;
    let commons = cardsOf(p.race, 'minion').filter(c => c.rarity === 'common');
    if (!commons.length) commons = cardsOfWithFallback(p.race, 'minion').filter(c => c.rarity === 'common');
    if (!commons.length) commons = cardsOfWithFallback(p.race, 'minion');
    let added = 0;
    while (minionSlotCount(p.minions) < target && added < 80) {
      const inst = makeMinion(pick(commons));
      p.minions.push(inst);
      applyTechMods(p, inst);
      added++;
    }
    log(g, `${p.name} 保底补发 ${added} 张随从（占 ${minionSlotCount(p.minions)} 格）`);
    return added;
  }

  // ───────── 阶段三：决斗 ─────────
  // keepF：这局之前有 F 中央战场（3/4 人局）——人数收缩到 2 人时 F 不能删，按 1v1 结算
  function buildFields(g, keepF) {
    const ps = g.players.filter(p => p.alive).map(p => p.id);
    const fields = [];
    const n = ps.length;
    if (n === 2) {
      if (keepF) {
        // 3/4 人局有人出局后只剩 2 人：F 中央战场保留，由剩下的两人按 1v1 持续混战结算
        fields.push({ id: 'A', players: ps.slice(), melee: false });
        fields.push({ id: 'F', players: ps.slice(), melee: true, cycle: true });
      } else {
        const lanes = g.cfg.twoPlayerThreeLanes ? 3 : 1;
        for (let i = 0; i < lanes; i++) fields.push({ id: 'ABCDEFG'[i], players: ps.slice(), melee: false });
      }
    } else if (n === 3) {
      // 三人局：A/B/C 两两互打 + F 中央战场（全员混战，持续打到只剩一人或全灭）
      fields.push({ id: 'A', players: [ps[0], ps[1]], melee: false });
      fields.push({ id: 'B', players: [ps[0], ps[2]], melee: false });
      fields.push({ id: 'C', players: [ps[1], ps[2]], melee: false });
      fields.push({ id: 'F', players: ps.slice(), melee: true, cycle: true });
    } else if (n === 4) {
      // 四人局：正方形四条边 A 甲乙 / B 乙丙 / C 丙丁 / D 丁甲，中间 F 中央战场
      // 不设对角线 —— 每人正好 2 条边 + F = 3 个战场
      const [jia, yi, bing, ding] = ps;
      fields.push({ id: 'A', players: [jia, yi], melee: false });    // 左边
      fields.push({ id: 'B', players: [yi, bing], melee: false });   // 下边
      fields.push({ id: 'C', players: [bing, ding], melee: false }); // 右边
      fields.push({ id: 'D', players: [ding, jia], melee: false });  // 上边
      fields.push({ id: 'F', players: ps.slice(), melee: true, cycle: true });
    } else {
      // 兜底：5 人以上（正常不会出现）按全组合两两对打
      let k = 0;
      for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
        fields.push({ id: 'ABCDEFGHIJ'[k++] || ('X' + k), players: [ps[i], ps[j]], melee: false });
      }
    }
    return fields;
  }

  // 玩家阵亡后按存活人数重排战场。返回是否发生了重排
  function syncFields(g) {
    const d = g.duel;
    const ps = g.players.filter(p => p.alive).map(p => p.id);
    const cur = new Set();
    d.fields.forEach(f => f.players.forEach(pid => cur.add(pid)));
    if (cur.size === ps.length && ps.every(pid => cur.has(pid))) return false;
    const hadF = d.fields.some(f => f.id === 'F');
    d.fields = buildFields(g, hadF);
    d.picks = {};
    for (const f of d.fields) d.picks[f.id] = {};
    log(g, `<b>战场重新编组</b>：剩余 ${ps.length} 人，共 ${d.fields.length} 个战场${hadF ? '（保留 F 中央战场）' : ''}`);
    return true;
  }

  function startDuel(g) {
    g.players.forEach(p => { if (p.alive) topUpMinions(g, p.id); });
    g.phase = 'duel';
    g.duel = { round: 1, sub: 1, fields: buildFields(g, false), picks: {}, revealed: false, results: null, history: [] };
    g.duel.picks = {};
    for (const f of g.duel.fields) g.duel.picks[f.id] = {};
    startRound(g);
    log(g, '<b>决斗阶段开始</b>');
  }

  function startRound(g) {
    const d = g.duel;
    d.sub = 1;
    // 临时（本大回合）属性层过期；结算「下一回合生效」挂起项；再重判装备的临时效果
    expireRoundMods(g);
    applyPendingMods(g);
    activateEquipNextMods(g);
    refreshEquipRoundMods(g);
  }

  function minionUsable(g, pid, m) {
    const d = g.duel;
    if (g.cfg.cooldownMode === 'strict') return d.round >= m.cdRound + 2;
    return m.cdRound !== d.round;
  }

  function fieldsOf(g, pid) {
    return g.duel.fields.filter(f => f.players.includes(pid));
  }

  function assign(g, pid, fieldId, minionUid) {
    const d = g.duel;
    if (d.revealed) return { ok: false, msg: '本小回合已揭晓' };
    const f = d.fields.find(x => x.id === fieldId);
    if (!f || !f.players.includes(pid)) return { ok: false, msg: '不属于该战场' };
    const p = g.players[pid];
    if (minionUid) {
      const m = p.minions.find(x => x.uid === minionUid);
      if (!m) return { ok: false, msg: '随从不存在' };
      if (!minionUsable(g, pid, m)) return { ok: false, msg: '该随从冷却中' };
      // 同一小回合不能重复派
      for (const fid of Object.keys(d.picks)) {
        const pk = d.picks[fid][pid];
        if (pk && pk.minion === minionUid && fid !== fieldId) return { ok: false, msg: '该随从已派往其他战场' };
      }
    }
    d.picks[fieldId][pid] = Object.assign(d.picks[fieldId][pid] || {}, { minion: minionUid || null });
    return { ok: true };
  }

  function cast(g, pid, fieldId, spellUid, modeIdx) {
    const d = g.duel;
    if (d.revealed) return { ok: false, msg: '本小回合已揭晓' };
    const f = d.fields.find(x => x.id === fieldId);
    if (!f || !f.players.includes(pid)) return { ok: false, msg: '不属于该战场' };
    const p = g.players[pid];
    let sp = null;
    if (spellUid) {
      sp = p.spells.find(x => x.uid === spellUid);
      if (!sp) return { ok: false, msg: '法术不存在' };
      if (sp.active) return { ok: false, msg: '该持续性法术正在生效中，被否决后才能重新释放' };
      // 法术和随从同一套冷却：本大回合用过就不能再用，大回合结束刷新
      if (sp.cdRound === d.round) return { ok: false, msg: '该法术本大回合已用过，大回合结束后刷新' };
      // 持续性抉择法术：每次释放都必须明确选择效果
      if (sp.modes && sp.modes.length > 1) {
        if (!Number.isInteger(modeIdx) || modeIdx < 0 || modeIdx >= sp.modes.length) {
          return { ok: false, msg: `请选择法术效果（1~${sp.modes.length}），每次释放都要重新选择` };
        }
      }
      // 同一小回合不能把同一个法术派到两个战场
      for (const fid of Object.keys(d.picks)) {
        const pk = d.picks[fid][pid];
        if (pk && pk.spell === spellUid && fid !== fieldId) return { ok: false, msg: '该法术已派往其他战场' };
      }
    }
    const cur = Object.assign({}, d.picks[fieldId][pid] || {});
    cur.spell = spellUid || null;
    if (spellUid && sp.modes && sp.modes.length > 1) cur.spellMode = modeIdx;
    else delete cur.spellMode;
    d.picks[fieldId][pid] = cur;
    return { ok: true };
  }

  // 派遣校验：列出所有「存活玩家 × 参战战场」里还没派随从的空位（不能空放）
  function unfilledSlots(g) {
    const out = [];
    const d = g && g.duel;
    if (!d || !Array.isArray(d.fields)) return out;
    for (const f of d.fields) {
      for (const pid of f.players) {
        const p = g.players[pid];
        if (!p || !p.alive) continue;
        const pk = d.picks && d.picks[f.id] ? d.picks[f.id][pid] : null;
        // 脱敏视图里别人的派遣只有 hasMinion 标记（minion 为 null），也要算已派
        if (!pk || (!pk.minion && !pk.hasMinion)) out.push({ pid, fieldId: f.id, name: p.name });
      }
    }
    return out;
  }
  // 全员就绪：每个存活玩家在每个参战战场都必须派出 1 名随从（不能空放）
  function allAssigned(g) { return unfilledSlots(g).length === 0; }

  // 结算期伤害明细：记录「谁（玩家 + 随从/法术/效果名）对谁（随从或基地）造成多少伤害」，
  // 揭晓界面按条展示。非结算期（g._dmgEvents 未开）静默跳过。
  function noteDamage(g, ev) {
    if (!Array.isArray(g._dmgEvents)) return;
    g._dmgEvents.push(ev);
  }
  // 一条明细的文案：「玩家1「大酋长」对 玩家2「圣骑士」造成 4 点伤害」
  function eventDmgText(g, e) {
    const fp = e.fp != null && g.players[e.fp] ? g.players[e.fp] : null;
    const tp = e.tp != null && g.players[e.tp] ? g.players[e.tp] : null;
    const from = fp ? `${fp.name}${e.fn ? '「' + e.fn + '」' : ''}` : '';
    const to = tp ? `${tp.name}${e.kind === 'base' ? ' 基地' : (e.tn ? '「' + e.tn + '」' : '')}` : (e.tn || '');
    return from ? `${from}对 ${to}造成 ${e.n} 点伤害` : `${e.fn || '余波'}：${to}受到 ${e.n} 点伤害`;
  }

  // 基地受伤。minDmg：随从自杀式攻击至少造成的伤害，防止对局僵死
  // sourceName：造成伤害的随从 / 法术 / 效果名（有则写进日志与明细）
  function damageBase(g, target, dmg, sourcePlayer, note, minDmg, sourceName) {
    if (!target.alive) return 0;   // 已出局的基地不再吃伤害，避免出现负生命
    let d = dmg;
    if (d < 0) d = 0;
    if (minDmg && d < minDmg) d = minDmg;
    target.hp -= d;
    if (target.hp <= 0) target.hp = 0;
    const tpid = g.players.indexOf(target);
    noteDamage(g, { fp: sourcePlayer ? sourcePlayer.id : null, fn: sourceName || null, tp: tpid, kind: 'base', n: d });
    const from = sourcePlayer
      ? `${sourcePlayer.name}${sourceName ? '「' + sourceName + '」' : ''} 对 `
      : (sourceName ? `${sourceName}：` : '');
    const tail = note.length ? `（${note.join('，')}）` : '';
    log(g, `${from}${target.name} 基地造成 ${d} 点伤害${tail}`);
    if (target.hp <= 0) {
      target.alive = false; target.hp = 0;
      log(g, `<b style="color:#e74c3c">${target.name} 的基地被摧毁！</b>`);
    }
    return d;
  }

  function healBase(p, n) { if (!p.alive) return; p.hp += n; }

  // 卡牌定义查询（新卡池的静态属性都存于 cards.json）
  function cardDefOf(id) {
    if (window.CARD_BY_ID && window.CARD_BY_ID[id]) return window.CARD_BY_ID[id];
    return (window.CARDS || []).find(c => c.id === id) || {};
  }
  // 条件判断（新卡池：对手种族 / 基地血量 / 敌方金币 / 敌方史诗）
  function fxCondMet(g, ctx, m, owner, f) {
    if (!f || !f.cond) return true;
    const c = f.cond;
    const oppUnits = () => (ctx.fieldPlayers || []).filter(x => x !== owner.id).map(t => ctx.units[t]).filter(u => u && u.hp > 0);
    if (c.startsWith('enemyRace:')) {
      const r = c.split(':')[1];
      return oppUnits().some(u => { const cd = cardDefOf(u.cardId); return cd && (cd.race === r || (r === 'dragon' && cd.tribe && cd.tribe.includes('龙族'))); });
    }
    if (c === 'enemyRarity:epic') return oppUnits().some(u => ['epic', 'legend', 'mythic'].includes(u.rarity));
    if (c.startsWith('ownHp>=')) return owner.hp >= +c.split('>=')[1];
    if (c.startsWith('ownHp<=')) return owner.hp <= +c.split('<=')[1];
    if (c === 'enemyGold>') return (ctx.fieldPlayers || []).some(t => t !== owner.id && g.players[t].gold > 0);
    return true;
  }

  // 单次打击（含新卡池：闪避 / 免疫 / 防御 / 无视防御 / 反弹 / 双重攻击）
  function strike(g, attacker, defender) {
    const times = attacker._double ? 2 : 1;
    for (let t = 0; t < times; t++) {
      let dmg = attacker._atkNow;
      if (dmg <= 0) continue;
      const fp = attacker._owner, tp = defender._owner;
      const from = fp != null && g.players[fp] ? `${g.players[fp].name}「${attacker.name}」` : `「${attacker.name}」`;
      const to = tp != null && g.players[tp] ? `${g.players[tp].name}「${defender.name}」` : `「${defender.name}」`;
      // 闪避：次数型优先，其次概率型
      if (defender._dodgeLeft > 0) {
        defender._dodgeLeft--;
        log(g, `${from} 的攻击被 ${to} 闪避了（剩余闪避 ${defender._dodgeLeft} 次）`);
        continue;
      }
      if (defender._dodgeP > 0 && R() < defender._dodgeP) {
        log(g, `${from} 的攻击被 ${to} ${Math.round(defender._dodgeP * 100)}% 概率闪避`);
        continue;
      }
      // 免疫整次伤害
      if (defender._immuneHits > 0) {
        defender._immuneHits--;
        log(g, `${to} 免疫了这次伤害（免疫剩余 ${defender._immuneHits} 次）`);
        continue;
      }
      // 防御减伤（无视防御则跳过）
      if (defender._defense > 0 && !attacker._pierce) {
        const before = dmg;
        dmg = Math.max(0, dmg - defender._defense);
        log(g, `${to} 的防御 ${defender._defense} 减免了 ${before - dmg} 点伤害`);
        if (dmg <= 0) continue;
      }
      // 免疫第一次致死伤害（static / 概率）
      if (defender.hp - dmg <= 0 && defender._immuneLethal) {
        defender._immuneLethal = false;
        dmg = Math.max(0, defender.hp - 1);
        log(g, `${to} 免疫了致命伤害，保留 1 点生命`);
        if (dmg <= 0) continue;
      } else if (defender.hp - dmg <= 0 && defender._immuneLethalP > 0 && R() < defender._immuneLethalP) {
        dmg = Math.max(0, defender.hp - 1);
        log(g, `${to} ${Math.round(defender._immuneLethalP * 100)}% 概率免疫致命伤害，保留 1 点生命`);
        if (dmg <= 0) continue;
      }
      defender.hp -= dmg;
      if (defender._enrageNow > 0) { defender._atkNow += defender._enrageNow; }
      noteDamage(g, { fp, fn: attacker.name, tp, tn: defender.name, kind: 'unit', n: dmg });
      log(g, `${from} 对 ${to} 造成 ${dmg} 点伤害`);
      // 反弹（按实际伤害的百分比 / 固定点数，对攻击方随从）
      let rf = 0;
      if (defender._reflect > 0) rf += Math.floor(dmg * defender._reflect);
      if (defender._reflectN > 0) rf += defender._reflectN;
      if (rf > 0 && attacker.hp > 0) {
        attacker.hp -= rf;
        noteDamage(g, { fp: tp, fn: defender.name + '（反弹）', tp: fp, tn: attacker.name, kind: 'unit', n: rf });
        log(g, `${to} 反弹 ${rf} 点伤害给 ${from}`);
      }
    }
  }

  function checkDeath(g, m, owner, ctx) {
    if (m.hp > 0) return false;
    // 复活：首次阵亡时以 1 点生命站起来（每名随从整局一次，不触发亡语）
    const canRevive = (m.revive && !m.revived) || (m._reviveP > 0 && !m.revived && R() < m._reviveP);
    if (canRevive && !m._silenced) {
      m.revived = true; m.hp = 1;
      log(g, `复活：「${m.name}」倒下了又站起来（1 点生命）`);
      return false;
    }
    // 亡语（被沉默则跳过）
    if (!m._silenced) {
      for (const f of m.fx) {
        if (f.trigger !== 'deathrattle') continue;
        if (f.p != null && f.p < 1 && R() >= f.p) { log(g, `「${m.name}」亡语 ${Math.round(f.p * 100)}% 概率未触发`); continue; }
        if (!fxCondMet(g, ctx, m, owner, f)) continue;
        applyUnitFx(g, m, owner, f, ctx, true);
      }
    }
    log(g, `「${m.name}」阵亡`);
    return true;
  }

  function prepareUnit(g, m, owner, enemyPlayers, field) {
    m._atkNow = m.atk;
    m._enrageNow = (m.fx.find(f => f.op === 'enrage') || {}).n || 0;
    // 精灵 · 控场：本小回合其他战场的控场削减（控制映射在 revealAndResolve 开头统一算好）
    const ctrlMap = (g.duel && g.duel._control) || {};
    const fieldId = field ? field.id : null;
    const ctrl = fieldId && ctrlMap[fieldId] ? (ctrlMap[fieldId][owner.id] || 0) : 0;
    if (ctrl) m._atkNow = Math.max(0, m._atkNow - ctrl);
    if (m._atkNow < 0) m._atkNow = 0;
    // 决胜期：到指定大回合后，所有随从攻击力每回合递增。
    if (g.duel.round >= g.cfg.suddenFrom) {
      m._atkNow += (g.duel.round - g.cfg.suddenFrom + 1) * g.cfg.suddenStep;
    }
  }

  // 战斗准备：合并随从自身与装备提供的新卡池属性；先判定「沉默敌方效果」「敌方法术失效」
  function armFieldUnits(g, ctx) {
    Object.values(ctx.units).forEach(m => { if (m) { m._silenced = false; m._token = false; m._reviveP = 0; } });
    // 1) 沉默：敌方随从卡牌效果无效
    Object.keys(ctx.units).forEach(k => {
      const m = ctx.units[k]; if (!m) return;
      const pid = +k;
      let sil = !!cardDefOf(m.cardId).silenceEnemy;
      for (const e of m.equips || []) if (cardDefOf(e.cardId).silenceEnemy) sil = true;
      if (sil) ctx.fieldPlayers.filter(x => x !== pid).forEach(t => { if (ctx.units[t]) ctx.units[t]._silenced = true; });
      let dis = !!cardDefOf(m.cardId).disarmEnemy;
      for (const e of m.equips || []) if (cardDefOf(e.cardId).disarmEnemy) dis = true;
      if (dis) { ctx.disarmEnemy = true; }
    });
    // 2) 法术封锁：敌方法术效果无效（战斗开始时生效）
    ctx.spellBlock = new Set();
    Object.keys(ctx.units).forEach(k => {
      const m = ctx.units[k]; if (!m) return;
      const pid = +k;
      let nsp = !!cardDefOf(m.cardId).nullifySpell, allsp = !!cardDefOf(m.cardId).nullifyAllSpell;
      for (const e of m.equips || []) { const ec = cardDefOf(e.cardId); nsp = nsp || !!ec.nullifySpell; allsp = allsp || !!ec.nullifyAllSpell; }
      if (allsp) ctx.fieldPlayers.forEach(t => ctx.spellBlock.add(t));
      if (nsp) ctx.fieldPlayers.filter(t => t !== pid).forEach(t => ctx.spellBlock.add(t));
    });
    // 3) 运行时标记
    Object.values(ctx.units).forEach(m => { if (m) armUnit(g, m, ctx); });
  }
  function armUnit(g, m, ctx) {
    const cd = cardDefOf(m.cardId);
    const flags = {
      defense: m.defense || 0, dodge: m.dodge || 0, dodgeP: m.dodgeP || 0,
      firstStrike: !!m.firstStrike, doubleAttack: !!m.doubleAttack,
      immuneHits: m.immuneHits || 0, immuneLethal: !!m.immuneLethal, immuneLethalP: m.immuneLethalP || 0,
      reflect: m.reflect || 0, reflectN: m.reflectN || 0, pierce: !!m.pierce, reviveP: m.reviveP || 0,
    };
    if (!cd.silenceEnemy) { /* 无特别 */ }
    for (const e of m.equips || []) {
      if (ctx.disarmEnemy) continue; // 敌方装备效果失效（简化：不叠加敌方装备的额外关键字）
      const ec = cardDefOf(e.cardId);
      flags.defense += (ec.defense || 0);
      for (const f of e.fx || []) if (f.op === 'defense') flags.defense += (f.n || 0);
      flags.dodge += ec.dodge || 0; flags.dodgeP = Math.max(flags.dodgeP, ec.dodgeP || 0);
      if (ec.firstStrike) flags.firstStrike = true; if (ec.doubleAttack) flags.doubleAttack = true;
      flags.immuneHits += ec.immuneHits || 0; if (ec.immuneLethal) flags.immuneLethal = true; if (ec.immuneLethalP) flags.immuneLethalP = Math.max(flags.immuneLethalP, ec.immuneLethalP);
      flags.reflect = Math.max(flags.reflect, ec.reflect || 0); flags.reflectN = Math.max(flags.reflectN, ec.reflectN || 0);
      if (ec.pierce) flags.pierce = true;
      if (ec.revive) m.revive = true;
      if (ec.reviveP) flags.reviveP = Math.max(flags.reviveP, ec.reviveP);
    }
    if (m._silenced) {
      flags.defense = 0; flags.dodge = 0; flags.dodgeP = 0; flags.firstStrike = false; flags.doubleAttack = false;
      flags.immuneHits = 0; flags.immuneLethal = false; flags.immuneLethalP = 0; flags.reflect = 0; flags.reflectN = 0; flags.pierce = false;
    }
    m._defense = flags.defense || 0; m._dodgeLeft = flags.dodge || 0; m._dodgeP = flags.dodgeP || 0;
    m._firstStrike = !!flags.firstStrike; m._double = !!flags.doubleAttack;
    m._immuneHits = flags.immuneHits || 0; m._immuneLethal = !!flags.immuneLethal; m._immuneLethalP = flags.immuneLethalP || 0;
    m._reflect = flags.reflect || 0; m._reflectN = flags.reflectN || 0; m._pierce = !!flags.pierce;
    if (flags.reviveP) m._reviveP = Math.max(m._reviveP || 0, flags.reviveP);
  }

  function runBattlecry(g, m, owner, ctx) {
    if (m._silenced) return;
    for (const f of m.fx) {
      if (f.trigger !== 'battlecry') continue;
      if (f.p != null && f.p < 1 && R() >= f.p) { log(g, `「${m.name}」战吼 ${Math.round(f.p * 100)}% 概率未触发`); continue; }
      if (!fxCondMet(g, ctx, m, owner, f)) continue;
      applyUnitFx(g, m, owner, f, ctx);
    }
    // 装备附带的战斗前触发效果（金币/回血/召唤/偷取等非数值型 aura）
    for (const e of m.equips || []) {
      for (const f of e.fx || []) {
        if (f.trigger !== 'aura') continue;
        if (['atk', 'hp', 'decay', 'slot', 'defense'].includes(f.op)) continue;
        if (f.p != null && f.p < 1 && R() >= f.p) continue;
        applyUnitFx(g, m, owner, f, ctx, true);
      }
    }
  }

  function summonToken(g, owner, tokenName, ctx, tokenDef) {
    let def = tokenDef || SUMMON_TOKENS[tokenName];
    const cd = (window.CARDS || []).find(x => x.name === tokenName && x.type === 'minion');
    if (cd && !tokenDef) def = { atk: cd.atk, hp: cd.hp, defense: cd.defense || 0 };
    if (!def) def = SUMMON_TOKENS['token'];
    const tmp = {
      name: tokenName || '召唤物', cardId: (cd && cd.id) || '__token__', rarity: (cd && cd.rarity) || 'common',
      _atkNow: def.atk || 0, hp: def.hp || 1, _owner: owner.id, _token: true,
      _defense: def.defense || 0, _dodgeLeft: 0, _dodgeP: 0, _immuneHits: 0, _immuneLethal: false, _immuneLethalP: 0,
      _reflect: 0, _reflectN: 0, _pierce: true, _enrageNow: 0, _firstStrike: true, _double: false,
    };
    log(g, `${owner.name} 召唤「${tmp.name}」率先发起攻击`);
    /* global noteDamage */
    (ctx.fieldPlayers || []).filter(x => x !== owner.id).forEach(tid => {
      const om = ctx.units[tid];
      if (om && om.hp > 0) strike(g, tmp, om);
    });
  }

  function drawByKind(g, owner, n, kind) {
    const poolMap = { '随从': 'minion', '法术': 'spell', '装备': 'equip' };
    const pool = poolMap[kind] || null;
    for (let i = 0; i < n; i++) {
      const c = rollCard(g, owner, pool || 'any', null);
      if (c) {
        const inst = insertInstance(owner, makeInstance(c), c.type);
        log(g, `${owner.name} 抽取「${c.name}」（${RARITY_CN[c.rarity]}${TYPE_CN[c.type]}）`, owner.id);
      }
    }
  }
  function stripOpponentEquips(g, owner, ctx) {
    (ctx.fieldPlayers || []).filter(x => x !== owner.id).forEach(tid => {
      const om = ctx.units[tid]; if (!om) return;
      const op = g.players[tid];
      for (const e of (om.equips || []).slice()) {
        om.mods = (om.mods || []).filter(md => md.source !== e.uid && !String(md.id || '').startsWith('eq:') && !String(md.id || '').startsWith('eqr:') && !String(md.id || '').startsWith('eqn:'));
      }
      if (om.equips && om.equips.length) {
        log(g, `${owner.name} 弃置了 ${op.name}「${om.name}」的装备：${om.equips.map(e => '「' + e.name + '」').join('、')}`);
        om.equips = [];
      }
    });
  }
  function grantToOwnUnit(g, owner, ctx, op, n, dur) {
    const t = ctx.units[owner.id];
    if (!t) return;
    if (op === 'grantDefense') { t._defense = (t._defense || 0) + n; if (dur === 'perm') t.defense = (t.defense || 0) + n; log(g, `「${t.name}」获得 ${n} 点防御（${dur === 'perm' ? '永久' : '本场'}）`); }
    else if (op === 'grantDodge') { t._dodgeLeft = (t._dodgeLeft || 0) + n; log(g, `「${t.name}」获得闪避 ${n} 次`); }
    else if (op === 'grantDodgeP') { t._dodgeP = Math.max(t._dodgeP || 0, n); log(g, `「${t.name}」获得 ${Math.round(n * 100)}% 闪避`); }
    else if (op === 'grantFirstStrike') { t._firstStrike = true; log(g, `「${t.name}」获得先手攻击`); }
    else if (op === 'grantDoubleAttack') { t._double = true; log(g, `「${t.name}」获得双重攻击`); }
    else if (op === 'grantImmune') { t._immuneHits = (t._immuneHits || 0) + n; log(g, `「${t.name}」免疫下一次伤害`); }
    else if (op === 'grantImmuneLethal') { t._immuneLethal = true; log(g, `「${t.name}」免疫下一次致死伤害`); }
    else if (op === 'grantReflect') { t._reflect = Math.max(t._reflect || 0, n); log(g, `「${t.name}」获得 ${Math.round(n * 100)}% 反伤`); }
    else if (op === 'grantReflectN') { t._reflectN = (t._reflectN || 0) + n; log(g, `「${t.name}」获得反弹 ${n} 点伤害`); }
    else if (op === 'grantPierce') { t._pierce = true; log(g, `「${t.name}」获得无视防御`); }
  }

  // 执行一条效果（战吼 / 亡语 / 结束触发 / 法术通用）
  // asSpell=true 时：己方随从 = ctx.units[owner.id]，目标随从为战场上的双方单位（由 op 决定）
  function applyUnitFx(g, m, owner, f, ctx, fromDeath) {
    if (f.cond && !fxCondMet(g, ctx, m, owner, f)) return;
    const opps = (ctx.fieldPlayers || []).filter(x => x !== owner.id);
    const oppUnits = () => opps.map(t => ({ tid: t, om: ctx.units[t] })).filter(o => o.om && o.om.hp > 0);
    const label = fromDeath ? '亡语' : '效果';
    const fxName = fromDeath ? m.name + '（亡语）' : m.name;
    switch (f.op) {
      case 'dmg': {
        oppUnits().forEach(({ tid, om }) => {
          om.hp -= f.n;
          noteDamage(g, { fp: owner.id, fn: fxName, tp: tid, tn: om.name, kind: 'unit', n: f.n });
          log(g, `${owner.name}「${m.name}」${label} 对 ${g.players[tid].name}「${om.name}」造成 ${f.n} 点伤害`);
        });
        return;
      }
      case 'siege':
        opps.forEach(tid => damageBase(g, g.players[tid], f.n, owner, [], 0, fxName));
        return;
      case 'heal': healBase(owner, f.n); log(g, `「${m.name}」使己方基地 +${f.n}`); return;
      case 'enemyHeal': opps.forEach(tid => { healBase(g.players[tid], f.n); }); log(g, `「${m.name}」使敌方基地回复 ${f.n} 点生命`); return;
      case 'gold': owner.gold += f.n; log(g, `${owner.name}「${m.name}」获得 ${f.n} 金币`); return;
      case 'bothGold': (ctx.fieldPlayers || []).forEach(tid => { if (g.players[tid].alive) g.players[tid].gold += f.n; }); return;
      case 'enemyGold': opps.forEach(tid => { g.players[tid].gold += f.n; }); return;
      case 'stealGold': opps.forEach(tid => { const tp = g.players[tid]; const take = Math.min(tp.gold, f.n); tp.gold -= take; owner.gold += take; log(g, `${owner.name} 偷取 ${tp.name} ${take} 金币`); }); return;
      case 'stealBase': opps.forEach(tid => { const tp = g.players[tid]; if (!tp.alive) return; const take = Math.min(tp.hp, f.n); tp.hp -= take; healBase(owner, take); log(g, `${owner.name} 偷取 ${tp.name} 基地 ${take} 点生命`); }); return;
      case 'damageSelfBase': damageBase(g, owner, f.n, null, [], 0, m.name); return;
      case 'healByAtk': { const n = m._atkNow != null ? m._atkNow : (m.atk || 0); if (n > 0) { healBase(owner, n); log(g, `「${m.name}」为己方基地回复 ${n} 点生命`); } return; }
      case 'tech': {
        if (f.n >= 0) addTech(g, owner, f.n);
        else { owner.tech = Math.max(0, (owner.tech || 0) + f.n); log(g, `${owner.name} 科技 ${f.n}`); }
        return;
      }
      case 'draw': drawByKind(g, owner, f.n || 1, f.kind); return;
      case 'nextBuff': owner.nextCardBuff = { a: (owner.nextCardBuff?.a || 0) + (f.a || 0), h: (owner.nextCardBuff?.h || 0) + (f.h || 0) }; log(g, `${owner.name} 下一张随从卡获得 ${f.a >= 0 ? '+' : ''}${f.a || 0}/${f.h >= 0 ? '+' : ''}${f.h || 0}（备战待抽的下一张随从）`); return;
      case 'nextLifesteal': owner.nextLifesteal = true; return;
      case 'weak':
        oppUnits().forEach(({ om }) => {
          if (f.dur === 'perm') { addStatMod(om, { tag: 'perm', atk: -f.n, hp: 0, source: 'weak' }); }
          else if (f.dur === 'round' || f.dur === 'next') { addStatMod(om, { tag: f.dur === 'next' ? 'round' : 'round', atk: -f.n, hp: 0, source: 'weak' }); }
          else { om._atkNow = Math.max(0, (om._atkNow || om.atk) - f.n); }
        });
        log(g, `「${m.name}」使敌方随从攻击力 -${f.n}${f.dur === 'perm' ? '（永久）' : ''}`);
        return;
      case 'enemyHp':
        oppUnits().forEach(({ tid, om }) => {
          const n = Math.min(om.hp, f.n);
          om.hp -= n;
          noteDamage(g, { fp: owner.id, fn: fxName, tp: tid, tn: om.name, kind: 'unit', n });
          log(g, `${owner.name}「${m.name}」使 ${g.players[tid].name}「${om.name}」生命 -${n}`);
        });
        return;
      case 'freeze': oppUnits().forEach(({ om }) => { om._atkNow = 0; }); log(g, `「${m.name}」冻结了敌方随从（本场无法攻击）`); return;
      case 'nullify':
        opps.forEach(tid => { const ep = g.players[tid]; const pk = g.duel && g.duel.picks && g.duel.picks[ctx.field.id] ? g.duel.picks[ctx.field.id][tid] : null; if (pk && pk.spell) { pk.spell = null; delete pk.spellMode; log(g, `「${m.name}」无效化了 ${ep.name} 的法术`); } });
        return;
      case 'execute': {
        const p = f.p == null ? 1 : f.p;
        oppUnits().forEach(({ tid, om }) => {
          if (R() < p) {
            const n = om.hp;
            om.hp = 0;
            noteDamage(g, { fp: owner.id, fn: m.name + '（秒杀）', tp: tid, tn: om.name, kind: 'unit', n });
            log(g, `${owner.name}「${m.name}」${Math.round(p * 100)}% 概率秒杀了 ${g.players[tid].name}「${om.name}」`);
          }
        });
        return;
      }
      case 'summon': summonToken(g, owner, f.token || 'token', ctx, f.atk ? { atk: f.atk, hp: f.hp || f.atk } : null); return;
      case 'stripEquip': stripOpponentEquips(g, owner, ctx); return;
      case 'discardEnemySpell':
        opps.forEach(tid => { const tp = g.players[tid]; if (tp.spells && tp.spells.length) { const i = Math.floor(R() * tp.spells.length); const [sp] = tp.spells.splice(i, 1); log(g, `${tp.name} 丢弃了法术「${sp.name}」`); } });
        return;
      case 'clearField':
        Object.values(ctx.units).forEach(u => { if (u) { u._silenced = true; } });
        log(g, `「${m.name}」使本场双方随从效果无效`);
        return;
      case 'grantDefense': case 'grantDodge': case 'grantDodgeP': case 'grantFirstStrike': case 'grantDoubleAttack': case 'grantImmune': case 'grantImmuneLethal': case 'grantReflect': case 'grantReflectN': case 'grantPierce':
        grantToOwnUnit(g, owner, ctx, f.op, f.n || 1, f.dur); return;
      case 'atk': case 'hp': {
        const dur = f.dur || 'battle';
        const atk = f.op === 'atk' ? f.n : 0, hp = f.op === 'hp' ? f.n : 0;
        // 法术只作用于己方出战随从；随从战吼/亡语作用于自身
        const target = ctx._spellMode ? ctx.units[owner.id] : m;
        if (!target) return;
        if (dur === 'next') {
          scheduleNextMod(target, { atk, hp, source: m.uid }, (g.duel ? g.duel.round : 1) + 1);
          log(g, `「${target.name}」的下一回合效果已挂起`);
        } else if (dur === 'round' || dur === 'perm') {
          addStatMod(target, { tag: dur, atk, hp, source: m.uid });
          if (atk && target._atkNow !== undefined) target._atkNow = Math.max(0, target._atkNow + atk);
        } else {
          if (atk && target._atkNow !== undefined) target._atkNow = Math.max(0, target._atkNow + atk);
          else if (atk) target.atk = Math.max(0, target.atk + atk);
          if (hp) target.hp = Math.max(1, target.hp + hp);
        }
        return;
      }
      default:
        return;
    }
  }

  // 战斗结束触发：获胜者触发 onWin；其他人触发 onLose（平局时代替触发 onLose/onDraw）；所有人触发 onEnd
  function runFieldEndTriggers(g, ctx, winner) {
    for (const pid of ctx.fieldPlayers) {
      const m = ctx.units[pid];
      if (!m) continue;
      const owner = g.players[pid];
      if (!owner || !owner.alive) continue;
      const trigs = ['onEnd'];
      if (winner === pid) trigs.push('onWin');
      else if (winner === null) { trigs.push('onLose'); trigs.push('onDraw'); }
      else trigs.push('onLose');
      if (!m._silenced) {
        for (const trig of trigs) {
          for (const f of m.fx) {
            if (f.trigger !== trig) continue;
            if (f.p != null && f.p < 1 && R() >= f.p) { log(g, `「${m.name}」${trig === 'onWin' ? '获胜' : trig === 'onEnd' ? '战后' : '战败'}效果 ${Math.round(f.p * 100)}% 概率未触发`); continue; }
            if (!fxCondMet(g, ctx, m, owner, f)) continue;
            applyUnitFx(g, m, owner, f, ctx);
          }
        }
      }
      // 装备的战后 / 获胜触发
      for (const e of m.equips || []) {
        for (const f of e.fx || []) {
          if (!trigs.includes(f.trigger)) continue;
          if (['atk', 'hp', 'decay', 'slot', 'defense'].includes(f.op)) continue;
          applyUnitFx(g, m, owner, f, ctx, true);
        }
      }
    }
  }

  // 否决一个生效中的永久法术：撤掉它在随从身上的永久属性层，法术恢复可释放
  function dispelActiveSpell(g, owner) {
    const list = owner.activeSpells || [];
    if (!list.length) return null;
    const rec = list.shift();
    for (const t of rec.targets || []) {
      const mp = g.players[t.pid];
      const mm = mp && mp.minions.find(x => x.uid === t.minionUid);
      if (mm) removeStatMod(mm, t.modId);
    }
    const sp = owner.spells.find(x => x.uid === rec.spellUid);
    if (sp) { sp.active = false; sp.cdRound = -99; }
    log(g, `<b>「${rec.name}」被法术否决</b>：效果失效，${owner.name} 需要重新释放`);
    return rec;
  }

  function runSpell(g, sp, owner, ctx, modeIdx) {
    const fxList = (sp.modes && sp.modes.length)
      ? ((sp.modes[modeIdx] || sp.modes[0]).fx || [])
      : sp.fx;
    const permTargets = [];
    for (const f of fxList) {
      if (f.trigger !== 'cast') continue;
      // 概率效果：每次结算都要判定
      if (f.p != null && f.p < 1 && R() >= f.p) {
        log(g, `法术「${sp.name}」${Math.round(f.p * 100)}% 概率未触发`);
        continue;
      }
      const mine = ctx.units[owner.id];
      const enemies = ctx.fieldPlayers.filter(x => x !== owner.id);
      if (f.op === 'atk' || f.op === 'hp') {
        if (!mine) continue;
        const dur = f.dur || 'battle';
        const atk = f.op === 'atk' ? f.n : 0, hp = f.op === 'hp' ? f.n : 0;
        if (dur === 'next') {
          const nr = (g.duel ? g.duel.round : 1) + 1;
          scheduleNextMod(mine, { atk, hp, source: sp.uid }, nr);
          log(g, `法术「${sp.name}」使「${mine.name}」${f.op === 'atk' ? '攻击力' : '生命'} ${f.n >= 0 ? '+' : ''}${f.n}，将在第 ${nr} 大回合（下一回合）生效`, owner.id);
          continue;
        }
        if (dur === 'battle') {
          if (atk) mine._atkNow = Math.max(0, mine._atkNow + atk);
          if (hp) mine.hp = Math.max(1, mine.hp + hp);
        } else {
          const modId = newModId();
          addStatMod(mine, { id: modId, tag: dur, atk, hp, source: sp.uid });
          if (atk) mine._atkNow = Math.max(0, mine._atkNow + atk);
          if (dur === 'perm') permTargets.push({ pid: owner.id, minionUid: mine.uid, modId });
        }
        log(g, `法术「${sp.name}」使「${mine.name}」${f.op === 'atk' ? '攻击力' : '生命'} ${f.n >= 0 ? '+' : ''}${f.n}（${DUR_CN[dur]}）`);
        continue;
      }
      if (f.op === 'weak') {
        const dur = f.dur || 'battle';
        enemies.forEach(tid => {
          const om = ctx.units[tid];
          if (!om) return;
          if (dur === 'next') {
            const nr = (g.duel ? g.duel.round : 1) + 1;
            scheduleNextMod(om, { atk: -f.n, source: sp.uid }, nr);
            log(g, `法术「${sp.name}」使「${om.name}」攻击力 -${f.n}，将在下一回合生效`, tid);
            return;
          }
          if (dur === 'battle') { om._atkNow = Math.max(0, om._atkNow - f.n); return; }
          const modId = newModId();
          addStatMod(om, { id: modId, tag: dur, atk: -f.n, hp: 0, source: sp.uid });
          om._atkNow = Math.max(0, om._atkNow - f.n);
          if (dur === 'perm') permTargets.push({ pid: tid, minionUid: om.uid, modId });
        });
        log(g, `法术「${sp.name}」使敌方随从攻击力 -${f.n}（${DUR_CN[dur]}）`);
        continue;
      }
      switch (f.op) {
        case 'dmg': enemies.forEach(tid => {
          const om = ctx.units[tid];
          if (om && om.hp > 0) {
            om.hp -= f.n;
            noteDamage(g, { fp: owner.id, fn: `法术·${sp.name}`, tp: tid, tn: om.name, kind: 'unit', n: f.n });
            log(g, `${owner.name} 的法术「${sp.name}」对 ${g.players[tid].name}「${om.name}」造成 ${f.n} 点伤害`);
          }
        }); break;
        case 'siege': enemies.forEach(tid => damageBase(g, g.players[tid], f.n, owner, [], 0, `法术·${sp.name}`)); break;
        case 'heal': healBase(owner, f.n); log(g, `法术「${sp.name}」为基地 +${f.n}`); break;
        case 'gold': owner.gold += f.n; break;
        case 'draw': for (let i = 0; i < f.n; i++) { const c = rollCard(g, owner, 'any'); if (c) pushCard(owner, c); } break;
        case 'freeze': enemies.forEach(tid => { const om = ctx.units[tid]; if (om) om._atkNow = 0; }); break;
        case 'nullify':
          enemies.forEach(tid => {
            const pk = g.duel.picks[ctx.field.id][tid];
            if (pk && pk.spell) {
              const ep = g.players[tid];
              const cs = ep.spells.find(x => x.uid === pk.spell);
              if (cs) { pk.spell = null; delete pk.spellMode; log(g, `「${sp.name}」无效化了 ${ep.name} 的法术`); }
            }
          });
          // 同时否决每个对手一个生效中的永久法术（被否决后需要重新释放）
          enemies.forEach(tid => { const ep = g.players[tid]; if ((ep.activeSpells || []).length) dispelActiveSpell(g, ep); });
          break;
        default: applyUnitFx(g, mine || { name: sp.name, cardId: sp.cardId, uid: sp.uid, atk: 0, _atkNow: 0 }, owner, f, ctx);
      }
    }
    if (permTargets.length && fxList.some(f => f.dur === 'perm')) {
      owner.activeSpells = owner.activeSpells || [];
      owner.activeSpells.push({
        id: newModId(), spellUid: sp.uid, cardId: sp.cardId, name: sp.name,
        mode: modeIdx || 0, targets: permTargets, round: g.duel ? g.duel.round : 0,
      });
      sp.active = true;
      log(g, `「${sp.name}」永久生效（可被法术否决，否决后需要重新释放）`);
    }
  }

  // ───────── F 战场奇遇（随机奖励） ─────────
  // 每隔 X 轮 F 战斗（cfg.fRewardEvery），该轮 F 的唯一获胜者随机获得：
  //   金币 +2~4 / 基地生命 +2~4（基地无上限）/ 某族「史诗及以上」支援卡（随从·法术·装备随机）
  // 支援随从若遇随从格已满且不能并入合成组：挂到 pendingCard（可替换 / 出售 / 丢弃）；已有挂起卡时改为 +3 金币。
  function grantSupport(g, pid) {
    const p = g.players[pid];
    const race = pick(SUPPORT_RACES);
    const type = pick(['minion', 'spell', 'equip']);
    const pool = (window.CARDS || []).filter(c => !c.token && c.race === race && c.type === type && ['epic', 'legend', 'mythic'].includes(c.rarity));
    if (!pool.length) return null;
    const card = pick(pool);
    // 提示必须写清：X族 什么级别 什么类型的支援卡
    const label = `${FACTION_CN[race]} ${RARITY_CN[card.rarity]}级 ${TYPE_CN[type]}支援卡「${card.name}」`;
    if (type === 'minion') {
      const mergeSynth = card.synth && p.minions.some(x => x.synth && x.synth.type === card.synth.type);
      if (!mergeSynth && minionSlotCount(p.minions) >= MINION_CAP) {
        if (p.pendingCard) {
          p.gold += 3;
          return { text: `支援卡「${label}」因随从格已满且已有待处理随从，改为 金币 +3`, card: null };
        }
        p.pendingCard = makeInstance(card);
        return { text: `获得 ${label}（随从格已满，待你选择替换 / 出售 / 丢弃）`, card };
      }
    }
    insertInstance(p, makeInstance(card), type);
    return { text: `获得 ${label}`, card };
  }
  function grantFReward(g, pid) {
    const p = g.players[pid];
    let kind = pick(['gold', 'heal', 'support']);
    if (kind === 'support') {
      const sup = grantSupport(g, pid);
      if (sup) return { pid, kind, text: sup.text, card: sup.card ? { name: sup.card.name, rarity: sup.card.rarity, type: sup.card.type, race: sup.card.race } : null };
      kind = 'gold';   // 支援池为空时兜底发金币
    }
    if (kind === 'gold') {
      const n = 2 + Math.floor(R() * 3);
      p.gold += n;
      return { pid, kind: 'gold', text: `金币 +${n}`, gold: n };
    }
    const n = 2 + Math.floor(R() * 3);
    healBase(p, n);
    return { pid, kind: 'heal', text: `基地生命 +${n}`, hp: n };
  }

  // 结算单个战场，返回该场结果
  function resolveField(g, f, d) {
      const ctx = { field: f, fieldPlayers: f.players.filter(pid => g.players[pid].alive), units: {} };
      // 场上不足 2 名存活参与者：没有对手，本小回合不结算（下一小回合会重排战场）
      if (ctx.fieldPlayers.length < 2) {
        log(g, `战场 ${f.id}：无对手，本小回合不结算`);
        return { field: f.id, winner: null, dmg: 0, hits: [], events: [], units: {} };
      }
      g._dmgEvents = [];   // 开启本场伤害明细收集（法术 / 战吼 / 亡语 / 对打 / 基地）
      // 装配单位
      for (const pid of ctx.fieldPlayers) {
        const p = g.players[pid];
        const pk = d.picks[f.id][pid] || {};
        const m = pk.minion ? p.minions.find(x => x.uid === pk.minion) : null;
        if (m) {
          ctx.units[pid] = m;
          m.hp = m.maxHp;   // 每次上场按当前（含永久/本大回合）最大生命回满
          const enemies = ctx.fieldPlayers.filter(x => x !== pid).map(x => g.players[x]);
          prepareUnit(g, m, p, enemies, f);
          m._owner = pid;
        }
      }
      // 新卡池：合并随从 / 装备属性，判定沉默与法术封锁
      armFieldUnits(g, ctx);
      // 法术：同战场按速度从低到高依次结算。同速双方一起结算，
      // 所以「无效化」这类先手牌必须速度更低，才真的抢在对手前面。
      const casters = ctx.fieldPlayers.map(pid => {
        const pk = d.picks[f.id][pid] || {};
        const sp = pk.spell ? g.players[pid].spells.find(x => x.uid === pk.spell) : null;
        return sp ? { pid, sp, mode: pk.spellMode || 0 } : null;
      }).filter(Boolean).sort((a, b) => (a.sp.speed ?? 50) - (b.sp.speed ?? 50));
      for (let i = 0; i < casters.length;) {
        const speed = casters[i].sp.speed ?? 50;
        let j = i;
        while (j < casters.length && (casters[j].sp.speed ?? 50) === speed) j++;
        for (const c of casters.slice(i, j)) {
          const p = g.players[c.pid];
          // 同速对手可能已把这张牌无效化掉（nullify 会把 picks 里的 spell 清空）
          if (((d.picks[f.id] || {})[c.pid] || {}).spell !== c.sp.uid) continue;
          if (ctx.spellBlock && ctx.spellBlock.has(c.pid)) {
            log(g, `${p.name} 的法术「${c.sp.name}」被敌方效果无效`);
            c.sp.cdRound = d.round;
            continue;
          }
          log(g, `${p.name} 施放「${c.sp.name}」${c.sp.modes && c.sp.modes.length > 1 ? `（抉择 ${c.mode + 1}）` : ''}（速度 ${c.sp.speed}）`);
          ctx._spellMode = true;
          runSpell(g, c.sp, p, ctx, c.mode);
          ctx._spellMode = false;
          c.sp.cdRound = d.round;   // 不消耗：本大回合锁定，下个大回合刷新
        }
        i = j;
      }
      // 战吼（基地已在本场法术阶段被摧毁的玩家不再触发战吼/参战）
      for (const pid of ctx.fieldPlayers) {
        const m = ctx.units[pid];
        if (g.players[pid].alive && m && m.hp > 0) runBattlecry(g, m, g.players[pid], ctx);
      }
      // 战斗
      const alive = ctx.fieldPlayers.filter(pid => g.players[pid].alive && ctx.units[pid] && ctx.units[pid].hp > 0);
      if (alive.length >= 2) {
        if (f.cycle || (f.melee && alive.length > 2)) {
          // 混战（中央 F）：每轮统一结算、没有先后手 —— 所有存活随从同时出手，各对其余所有随从造成一次攻击伤害，
          // 再统一判定死亡（被击杀的随从这一轮照样出手）。只要场上还有 2 名及以上玩家存活就继续下一轮，
          // 一直打到全员阵亡、或只剩一名玩家单独存活为止。
          const done = new Set();   // 已做过阵亡结算的玩家（避免重复触发亡语）
          let cur = alive.slice();
          let rounds = 0;
          while (cur.length >= 2 && rounds < 200) {
            rounds++;
            const snap = cur.slice();
            const hpBefore = snap.map(pid => ctx.units[pid].hp);
            const firsts = snap.filter(p => ctx.units[p]._firstStrike);
            if (firsts.length) {
              // 有先手攻击：先手方先打；被先手击杀的随从本轮不再出手
              for (const aPid of firsts) for (const bPid of snap) {
                if (aPid === bPid || ctx.units[bPid].hp <= 0) continue;
                strike(g, ctx.units[aPid], ctx.units[bPid]);
              }
              const rest = snap.filter(p => !ctx.units[p]._firstStrike && ctx.units[p].hp > 0);
              for (const aPid of rest) for (const bPid of snap) {
                if (aPid === bPid || ctx.units[bPid].hp <= 0) continue;
                strike(g, ctx.units[aPid], ctx.units[bPid]);
              }
            } else {
              for (const aPid of snap) for (const bPid of snap) {
                if (aPid === bPid) continue;
                strike(g, ctx.units[aPid], ctx.units[bPid]);
              }
            }
            // 统一判死亡：循环到没有新的阵亡为止（亡语伤害可能继续击倒本轮已出手过的随从；复活只触发一次）
            let again = true;
            while (again) {
              again = false;
              for (const pid of snap) {
                if (done.has(pid)) continue;
                const m = ctx.units[pid];
                if (!m || m.hp > 0) continue;
                if (checkDeath(g, m, g.players[pid], ctx)) { done.add(pid); again = true; }
              }
            }
            const hpChanged = snap.some((pid, i) => ctx.units[pid].hp !== hpBefore[i]);
            const died = snap.some(pid => done.has(pid));
            // 本轮没有任何生命变化（全员 0 攻）→ 再打也不会有结果，按平局收场
            if (!hpChanged && !died) break;
            cur = ctx.fieldPlayers.filter(pid => g.players[pid].alive && ctx.units[pid] && ctx.units[pid].hp > 0 && !done.has(pid));
          }
          if (rounds > 1) log(g, `战场 ${f.id}：混战共进行 ${rounds} 轮，打到${cur.length ? '只剩 ' + g.players[cur[0]].name + ' 存活' : '全员阵亡'}`);
        } else {
          // 两人对打：同时出手（先手攻击：先手方先打，击杀后对方无法还手）
          const [p1, p2] = alive;
          const A = ctx.units[p1], B = ctx.units[p2];
          if (A._firstStrike && !B._firstStrike) {
            strike(g, A, B);
            if (B.hp > 0) strike(g, B, A);
          } else if (B._firstStrike && !A._firstStrike) {
            strike(g, B, A);
            if (A.hp > 0) strike(g, A, B);
          } else {
            strike(g, A, B);
            strike(g, B, A);
          }
          checkDeath(g, A, g.players[p1], ctx);
          checkDeath(g, B, g.players[p2], ctx);
        }
      }
      // 胜者：只有「击杀对方」才算赢；双方都存活视为平局（低攻击力下很常见）
      const fielded = ctx.fieldPlayers.filter(pid => g.players[pid].alive && ctx.units[pid]);
      const survivors = fielded.filter(pid => ctx.units[pid].hp > 0);
      let winner = null;
      if (survivors.length === 1) {
        const killed = fielded.some(pid => ctx.units[pid].hp <= 0);
        const walkover = fielded.length === 1; // 对手没派兵：不战而胜，避免靠空场拖时间
        if (killed || walkover) winner = survivors[0];
      }
      const res = { field: f.id, winner, dmg: 0, units: {} };
      for (const pid of ctx.fieldPlayers) {
        const m = ctx.units[pid];
        // 战报里阵亡随从显示 0 血（不能把战斗扣成负数的生命原样抛给界面）
        res.units[pid] = m ? { name: m.name, hp: Math.max(0, m.hp), atk: m._atkNow, dead: m.hp <= 0 } : null;
      }
      if (winner !== null) {
        const wm = ctx.units[winner];
        const wp = g.players[winner];
        const dmg = wm._double ? wm._atkNow * 2 : wm._atkNow;
        // 决胜期加成已在 prepareUnit 里加到随从攻击力上，这里不再重复
        const targets = ctx.fieldPlayers.filter(pid => pid !== winner);
        // res.hits 记录每个对手基地实际受到的伤害（混战胜者会同时打其余所有人）；
        // res.dmg 是这些伤害的合计（仅用于统计），界面展示按 hits 逐目标写清楚。
        res.hits = [];
        targets.forEach(tid => {
          const tp = g.players[tid];
          const note = [];
          const dealt = damageBase(g, tp, dmg, wp, note, 1, wm.name);
          res.dmg += dealt;
          res.hits.push({ pid: tid, dmg: dealt });
        });
        log(g, `<b>战场 ${f.id}：${wp.name} 的「${wm.name}」获胜，攻击 ${targets.map(tid => g.players[tid].name + ' 基地（-' + res.hits.find(h => h.pid === tid).dmg + '）').join('、')}</b>`);
        applyWin(g, wm, wp);
      } else {
        // 决胜期平局余波：残局里双方同归于尽 / 都打不死对方时，只靠攻击力递增仍可能无限平局。
        // 从决胜期起，平局的战场所有参战玩家基地各受 1 点伤害（空场也算），保证对局一定收束。
        if (d.round >= g.cfg.suddenFrom) {
          const aliveInField = ctx.fieldPlayers.filter(pid => g.players[pid].alive);
          aliveInField.forEach(pid => damageBase(g, g.players[pid], 1, null, [], 0, '决胜期余波'));
          res.dmg = 1;
          res.hits = aliveInField.map(pid => ({ pid, dmg: 1 }));
          log(g, `战场 ${f.id}：平局；${aliveInField.map(pid => g.players[pid].name).join('、')} 基地受到决胜期余波各 1 点伤害`);
        } else {
          log(g, `战场 ${f.id}：平局，无人攻击基地`);
        }
      }
      // 战斗结束触发（获胜 / 战败 / 平局 / 战后效果）
      runFieldEndTriggers(g, ctx, winner);
      // 冷却
      for (const pid of ctx.fieldPlayers) {
        const m = ctx.units[pid];
        if (!m) continue;
        m.cdRound = d.round;
        // 战后回满：所有参战随从（含本场阵亡的）生命值都复原为最大生命，不留下负数
        // （随从没有永久阵亡：阵亡只是本场战斗失败，进入冷却后下一大回合还能再上场）
        m.hp = m.maxHp;
        // 装备耐久：带 decay 的装备每参战一次损耗
        applyEquipDurability(g, pid, m);
        delete m._atkNow; delete m._enrageNow; delete m._owner;
      }
      // F 战场奇遇：每隔 fRewardEvery 轮 F 战斗，该轮 F 的「唯一获胜者」可获随机奖励
      // 只有真正发生 F 战斗（双方都有人到场）才计轮；空场不战而胜不计轮也不发奖
      if (f.id === 'F' && g.cfg.fReward !== false && fielded.length >= 2) {
        d.fRound = (d.fRound || 0) + 1;
        const every = Math.max(1, Math.floor(Number(g.cfg.fRewardEvery) || 2));
        if (winner !== null && d.fRound % every === 0) {
          const reward = grantFReward(g, winner);
          if (reward) {
            res.fReward = reward;
            log(g, `<b>🎁 F 战场奇遇（第 ${d.fRound} 轮）</b>：唯一获胜者 ${g.players[winner].name} 获得 ${reward.text}`);
          }
        }
      }
    res.events = g._dmgEvents || [];
    delete g._dmgEvents;
    return res;
  }

  // 结算整个小回合：所有战场按字母顺序依次结算（A → B → C → D → F）。
  // F 是中央战场，排在最后；它内部全员混战（每轮同时出手、没有先后手），一直打到只剩一人或全灭。
  // 顺序结算下，前面场次把某人打出场后，他后面本来要参与的场自然结算不了
  // （resolveField 会按存活者过滤），等价于「当场收缩」，不需要额外迁移派兵。
  // 精灵 · 控场：盘算本小回合来自「其他战场」的控场压制
  // 每个带控场的已派随从，对除自己所在战场外的所有战场中、非己方玩家的随从施加攻击力 -N
  function computeControl(g, d) {
    const map = {};
    for (const f of d.fields) {
      const picks = d.picks[f.id] || {};
      for (const pid of f.players) {
        const p = g.players[pid];
        if (!p || !p.alive) continue;
        const pk = picks[pid];
        if (!pk || !pk.minion) continue;
        const m = p.minions.find(x => x.uid === pk.minion);
        if (!m || !m.ctrl) continue;
        const n = m.ctrl;
        let affected = 0;
        for (const f2 of d.fields) {
          if (f2.id === f.id) continue;
          for (const pid2 of f2.players) {
            if (pid2 === pid) continue;
            if (!g.players[pid2] || !g.players[pid2].alive) continue;
            map[f2.id] = map[f2.id] || {};
            map[f2.id][pid2] = (map[f2.id][pid2] || 0) + n;
            affected++;
          }
        }
        if (affected) log(g, `控场：「${m.name}」压制其他战场的敌方随从（攻击力 -${n}）`, pid);
      }
    }
    return map;
  }

  // 人族 · 科技：本小回合所有参战的科技随从先把科技累积好，再统一结算，
  // 让同小回合内的每个战场都吃到突破后的加成（不按字母顺序吃亏）。
  function applyDuelTech(g, d) {
    for (const f of d.fields) {
      const picks = d.picks[f.id] || {};
      for (const pid of f.players) {
        const p = g.players[pid];
        if (!p || !p.alive) continue;
        const pk = picks[pid];
        if (!pk || !pk.minion) continue;
        const m = p.minions.find(x => x.uid === pk.minion);
        if (!m || !m.tech) continue;
        addTech(g, p, m.tech);
        log(g, `科技：「${m.name}」为 ${p.name} 累积 +${m.tech}（当前 ${p.tech || 0} 点）`, pid);
      }
    }
  }

  function revealAndResolve(g) {
    const d = g.duel;
    d.revealed = true;
    d.results = [];
    applyDuelTech(g, d);
    d._control = computeControl(g, d);
    const order = d.fields.slice().sort((a, b) => String(a.id).localeCompare(String(b.id)));
    for (const f of order) d.results.push(resolveField(g, f, d));
    delete d._control;
    d.history.push({ round: d.round, sub: d.sub, results: d.results });
    checkWinner(g);
  }

  function applyWin(g, m, owner) {
    m.wins++;
    if (m.grow) {
      m.atk += m.grow.a; m.hp += m.grow.h; m.maxHp += m.grow.h;
      log(g, `成长：「${m.name}」+${m.grow.a}/+${m.grow.h}（第 ${m.wins} 胜）`);
    }
    if (m.evo && m.wins >= m.evo.wins) {
      const target = byId(m.evo.toId || m.evo.to);
      if (target && target.type === 'minion') {
        const keepEquips = m.equips, keepLevel = m.level, up = m.upBonus || { a: 0, h: 0 };
        const mods = modsSum(m);
        m.cardId = target.id; m.name = target.name; m.rarity = target.rarity;
        m.atk = Math.max(0, target.atk + up.a + mods.atk);
        m.maxHp = Math.max(1, target.hp + up.h + mods.hp); m.hp = m.maxHp;
        m.kw = (target.kw || []).slice(); m.fx = (target.fx || []).map(f => ({ ...f }));
        m.grow = target.grow || null; m.evo = target.evo || null; m.text = target.text || '';
        m.synth = target.synth ? { ...target.synth } : null;
        m.tech = target.tech || 0; m.ctrl = target.ctrl || 0; m.revive = !!target.revive;
        m.equips = keepEquips; m.level = keepLevel; m.wins = 0;
        log(g, `<b style="color:#f1c40f">进化！「${m.name}」重生</b>`);
      }
    }
  }

  function checkWinner(g) {
    const alive = g.players.filter(p => p.alive);
    if (alive.length <= 1) {
      g.phase = 'over';
      g.winner = alive[0] ? alive[0].id : null;
      log(g, alive[0] ? `<b style="color:#2ecc71">${alive[0].name} 获胜！</b>` : '全员同归于尽，平局。');
      return true;
    }
    return false;
  }

  function nextSub(g) {
    const d = g.duel;
    if (g.phase !== 'duel') return;
    d.revealed = false; d.results = null;
    syncFields(g);
    for (const f of d.fields) d.picks[f.id] = {};
    if (d.sub >= g.cfg.subRounds) { d.round++; startRound(g); }
    else d.sub++;
  }

  // ───────── 编辑器 ─────────
  const overrides = {};
  function applyOverrides() {
    const ov = window.CARD_OVERRIDES || {};
    (window.CARDS || []).forEach(c => {
      const o = ov[c.id];
      if (!o) return;
      Object.assign(c, o);
    });
  }

  // 战场结算标题（结果徽标用）：只写谁赢 / 平局，具体伤害由 fieldDamageLines 逐条列出
  function fieldResultText(g, res) {
    if (!res) return '';
    if (res.winner == null) return res.dmg > 0 ? '平局 · 决胜期余波' : '平局';
    return `${g.players[res.winner].name} 胜`;
  }
  // 结算明细：逐条列出「谁对谁造成了多少伤害」（随从对打、法术、战吼、亡语、攻击基地、余波）
  function fieldDamageLines(g, res) {
    return ((res && res.events) || []).map(e => eventDmgText(g, e));
  }
  // F 战场奇遇奖励单列一行（不混进伤害明细，避免把奖励误当伤害）
  function fieldRewardText(g, res) {
    const rw = res && res.fReward;
    if (!rw || !g.players[rw.pid]) return '';
    return `🎁 F 战场奇遇：${g.players[rw.pid].name} 获得 ${rw.text}`;
  }

  return {
    RARITY_CN, TYPE_CN, KW_CN, FACTION_CN, SELL, UPGRADE_COST, MINION_CAP, TECH_TIERS,
    fieldResultText, fieldDamageLines, fieldRewardText, fxText,
    newGame, setRace, startAdventure, currentEvent, choose, allChosen, revealEvent, nextEvent,
    startPrep, draw, drawCost, upgrade, upgradeCost, isSkillRarity, sell, sellPending, discardPending, equip, unequip, topUpMinions, discardMinion, replaceDraw,
    minionSlotCount, removalFreesSlot, synthGroups, combine,
    startDuel, assign, cast, allAssigned, unfilledSlots, revealAndResolve, nextSub, fieldsOf, minionUsable,
    buildFields, byId, cardsOf, pick, shuffle, makeInstance, removeCard,
    equipSlotsOf, refreshEquipRoundMods, expireRoundMods, addStatMod, removeStatMod,
    applyOverrides, applyEffects, checkWinner, log, syncUidSeq,
  };
})();
