/* 种族纷争 · 规则引擎
 * 纯逻辑，不碰 DOM。所有随机走 R()，方便测试。
 */
window.Engine = (function () {
  'use strict';

  // 抽卡稀有度权重（#4 稀释普通卡浓度）：普通 45% / 稀有 32% / 史诗 15% / 传说 6% / 神话 2%（稀有及以上由 40% 提升至 55%）
  const RARITY_W = { common: 45, rare: 32, epic: 15, legend: 6, mythic: 2 };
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

  // 这些 op 的 f.p 是效果参数（秒杀概率 / 闪避率 / 触发概率加成），不是『触发概率』：
  // 通用概率过滤遇到它们时不能再判一次，否则实际概率会被平方衰减
  // （如 10% 秒杀变 1%、30% 闪避变 9%）。由各 op 内部自行判定一次。
  const P_PARAM_OPS = ['execute', 'grantFirstDodgeP', 'firstRoundDodgeP', 'equipAtkRoll'];
  // 人族科技阈值与全族加成（每突破一档，已达成档位累计生效）
  const TECH_TIERS = [
    { need: 3, atk: 1, hp: 0 },
    { need: 6, atk: 1, hp: 1 },
    { need: 10, atk: 1, hp: 1 },
  ];

  let uidSeq = 1;
  const uid = () => 'u' + (uidSeq++);

  // ───────── 工具 ─────────
  // 随机带：战斗结算遇到未决抉择暂停重放时，重放过程用随机带保证前半段结果完全一致
  let rngTape = null, rngPos = 0, rngRecord = false;
  let battleSession = null;   // 当前正在跑的一轮决斗结算会话（同步单线程，跑完即清）
  const duelSessions = new WeakMap(); // g.duel -> { snap, uidSeq, modSeq, tape, decisions, auto }
  function R() {
    if (!rngTape) return Math.random();
    if (!rngRecord && rngPos < rngTape.length) return rngTape[rngPos++];
    const v = Math.random();
    rngTape[rngPos++] = v;   // 超出已录段时补录，保证下一次重放依然确定
    return v;
  }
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
  // 「战斗结束后成长」词条（如萨尔系列：文本「战斗结束后。成长」）与「每获胜一次成长」区分
  function isGrowOnEndText(text) { return /战斗结束后[。.，,\s]*成长/.test(String(text || '')); }
  // #22 复活血量：亡灵带复活词条的卡满血复活；其他按稀有度与强度分 1~5 点（稀有度 / 基础属性越高血越多）
  function reviveBasePoints(m) {
    const raw = Math.max(1, Math.min(5, 1 + (RAR_RANK[m.rarity] || 0) + (((m.baseAtk || m.atk || 0) + (m.baseMaxHp || m.maxHp || 0)) >= 8 ? 1 : 0)));
    return Math.max(1, Math.min(m.maxHp || raw, raw));
  }
  function reviveHpFor(m) {
    if (!m) return 1;
    if (m.race === 'undead') return Math.max(1, m.maxHp || 1);
    return reviveBasePoints(m);
  }
  function makeMinion(card) {
    return {
      uid: uid(), cardId: card.id, name: card.name, rarity: card.rarity, race: card.race,
      atk: card.atk, hp: card.hp, maxHp: card.hp, baseAtk: card.atk, baseMaxHp: card.hp, level: 0, wins: 0,
      kw: (card.kw || []).slice(), fx: (card.fx || []).map(f => ({ ...f })),
      grow: card.grow || null, growOnEnd: !!card.growOnEnd || isGrowOnEndText(card.text), evo: card.evo || null, text: card.text || '', baseText: card.text || '',
      equips: [], cdRound: -99,
      mods: [],   // 属性增减层：{ id, tag: perm|round|equip, atk, hp, source }
      synth: card.synth ? { ...card.synth } : null,
      tech: card.tech || 0,       // 人族 · 科技：参战时为持有者累积科技
      ctrl: card.ctrl || 0,       // 精灵 · 控场：本小回合压制其他战场的敌方随从
      revive: !!card.revive,      // 复活：首次阵亡时按 reviveHpFor 血量复活（亡灵满血，其他 1~5 点）
      revived: false,             // 是否已用掉这次复活（整局一次）
      // 新卡池通用战斗属性（默认 0/false，不影响旧卡）
      defense: card.defense || 0, dodge: card.dodge || 0, dodgeP: card.dodgeP || 0,
      firstStrike: !!card.firstStrike, doubleAttack: !!card.doubleAttack,
      immuneHits: card.immuneHits || 0, immuneLethal: !!card.immuneLethal, immuneLethalP: card.immuneLethalP || 0,
      reflect: card.reflect || 0, reflectN: card.reflectN || 0, pierce: !!card.pierce,
      reviveP: card.reviveP || 0,
      silenceEnemy: !!card.silenceEnemy, nullifySpell: !!card.nullifySpell, disarmEnemy: !!card.disarmEnemy,
      extraEquipSlots: card.extraEquipSlots || 0, tags: (card.tags || []).slice(),
      // 新卡池扩展字段（暴击 / 吸血 / 受击回复 / 首击减伤 / 基地 / 动态公式等）
      critP: card.critP || 0, healOnHit: !!card.healOnHit, healOnHurt: card.healOnHurt || 0,
      firstHitReduce: card.firstHitReduce || 0, firstAttackBase: !!card.firstAttackBase,
      extraBaseDmg: card.extraBaseDmg || 0, doubleBaseDmg: !!card.doubleBaseDmg,
      winHealBase: card.winHealBase || 0, winHealRemain: !!card.winHealRemain, winHealAtk: !!card.winHealAtk,
      winNoBase: !!card.winNoBase, loseBaseDmg: !!card.loseBaseDmg, loseReduce: card.loseReduce || 0,
      loseToHeal: !!card.loseToHeal, surviveWin: !!card.surviveWin, baseImmune: !!card.baseImmune,
      noEnemyHeal: !!card.noEnemyHeal, atkFormula: card.atkFormula || null, hpFormula: card.hpFormula || null,
      round1NoAtk: !!card.round1NoAtk, round2Crush: !!card.round2Crush, enemyAura: card.enemyAura || null,
      capHit: card.capHit || 0, growAtkOnHit: !!card.growAtkOnHit, nullifyLeft: card.nullifyLeft || 0,
      firstRoundAtk: card.firstRoundAtk || 0, elemCore: !!card.elemCore, reviveBaseDmg: !!card.reviveBaseDmg,
      cloneIf3: !!card.cloneIf3, combo: card.combo || null, spellDmg: card.spellDmg || 0, anySpellDmg: card.anySpellDmg || 0,
      choices: card.choices ? card.choices.map(c => ({ label: c.label, when: c.when || null, fx: (c.fx || []).map(f => Object.assign({}, f)) })) : null,
      choiceCount: card.choiceCount || 1, choiceRepeat: !!card.choiceRepeat,
    };
  }
  function makeSpell(card) {
    return {
      uid: uid(), cardId: card.id, name: card.name, rarity: card.rarity, race: card.race, type: 'spell',
      fx: (card.fx || []).map(f => ({ ...f })), text: card.text || '',
      modes: card.modes ? card.modes.map(m => ({ fx: (m.fx || []).map(f => ({ ...f })) })) : null,
      speed: Number.isFinite(card.speed) ? card.speed : 50,
      costHp: card.costHp || 0,
      active: false,
      choices: card.choices ? card.choices.map(c => ({ label: c.label, when: c.when || null, fx: (c.fx || []).map(f => Object.assign({}, f)) })) : null,
      choiceCount: card.choiceCount || 1, choiceRepeat: !!card.choiceRepeat,
    };
  }
  function makeEquip(card) {
    return { uid: uid(), cardId: card.id, name: card.name, rarity: card.rarity, race: card.race, type: 'equip', fx: (card.fx || []).map(f => ({ ...f })), text: card.text || '', baseText: card.text || '' };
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
    let need = group[0].synth.need;
    // 元素核心：在手中时元素材料合成少消耗 1 张
    if ((group[0].synth.kind || 'syn') === 'elem' && p.minions.some(x => x.elemCore && !group.includes(x))) need = Math.max(1, need - 1);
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
  const MOD_TAG_CN = { perm: '永久', round: '本大回合', battle: '本场战斗', equip: '装备绑定' };
  const fmtDelta = n => (n > 0 ? '+' : '') + n;
  function modsSum(m, tags) {
    const out = { atk: 0, hp: 0 };
    for (const x of m.mods || []) {
      if (tags && !tags.includes(x.tag)) continue;
      out.atk += x.atk || 0; out.hp += x.hp || 0;
    }
    return out;
  }
  // 精确重算：通过 _modsAtkSum / _modsHpSum 反推「未含属性层的裸值」，再叠加上当前所有属性层之和。
  // 好处：1) 负数先被下限截断也不会在移除属性层时漂移；2) 外部直接改 m.atk/m.maxHp 也不会被旧 baseAtk 覆盖。
  function recomputeStats(m) {
    if (!m) return;
    if (!Array.isArray(m.mods)) m.mods = [];
    const s = modsSum(m);
    const bExtra = m._battleMaxHpApplied || 0;
    const bareAtk = (m.atk || 0) - (m._modsAtkSum || 0);
    const bareHp = (m.maxHp || m.hp || 1) - (m._modsHpSum || 0) - bExtra;
    m.atk = Math.max(0, bareAtk + s.atk);
    m.maxHp = Math.max(1, bareHp + s.hp + bExtra);
    m._modsAtkSum = m.atk - bareAtk;
    m._modsHpSum = m.maxHp - bareHp - bExtra;
    m.baseAtk = bareAtk;
    m.baseMaxHp = bareHp;
  }
  function ownerOfMinion(g, m) {
    if (!g || !m) return null;
    for (const p of g.players || []) {
      if ((p.minions || []).some(x => x === m)) return p;
    }
    for (const p of g.players || []) {
      if (m._owner != null && p.id === m._owner) return p;
    }
    return null;
  }
  function sourceLabelOf(m, mod) {
    if (mod.label) return mod.label;
    const s = mod.source;
    // 装备 uid（u123 等）：优先从随从当前装备列表里找出装备名
    if (s != null && m && Array.isArray(m.equips)) {
      const eq = m.equips.find(e => e && String(e.uid) === String(s));
      if (eq) return `装备「${eq.name}」`;
    }
    if (s && !/^u\d+$/.test(String(s)) && !/^m\d+$/.test(String(s))) return String(s);
    const map = { tech: '科技加成', growUp: '龙王子成长', grow: '成长', eatAlly: '吞噬', eatElement: '吞噬元素', absorb: '吞并', nextFieldBuff: '战场预埋增益', stealStat: '偷取属性', stealAtk: '偷取攻击', setAtk: '攻击力修正', enemyGold: '金币分配', rage: '暴怒', towerGrow: '攻击成长', weak: '敌方减攻效果' };
    return map[s] || '卡牌/装备效果';
  }
  function logModDelta(m, mod, a0, h0, hp0, removed) {
    const g = activeLogGame;
    if (!g || mod.silent || (!mod.atk && !mod.hp)) return;
    const own = ownerOfMinion(g, m);
    const who = (own ? own.name + '的' : '') + `「${m.name}」`;
    const parts = [];
    if (mod.atk) parts.push(`攻击 ${a0}→${m.atk}（${fmtDelta(m.atk - a0)}）`);
    if (mod.hp) parts.push(`生命上限 ${h0}→${m.maxHp}（${fmtDelta(m.maxHp - h0)}），当前生命 ${hp0}→${m.hp}`);
    const tagCN = MOD_TAG_CN[mod.tag] || mod.tag || '永久';
    log(g, `${who} 属性${removed ? '回落' : '变化'}：${parts.join('，')}（${removed ? '移除属性层：' : '来源：'}${sourceLabelOf(m, mod)}，${tagCN}）`);
  }
  function addStatMod(m, mod) {
    if (!m) return null;
    if (!Array.isArray(m.mods)) m.mods = [];
    if (mod.id && m.mods.some(x => x.id === mod.id)) return m.mods.find(x => x.id === mod.id);
    const a0 = m.atk || 0, h0 = m.maxHp || m.hp || 1, hp0 = m.hp || 1;
    const atk = mod.atk || 0, hp = mod.hp || 0;
    const rec = { id: mod.id || newModId(), tag: mod.tag || 'perm', atk, hp, source: mod.source || null, label: mod.label || null };
    m.mods.push(rec);
    recomputeStats(m);
    if (hp) m.hp = Math.max(1, Math.min(m.maxHp, m.hp + hp));
    else m.hp = Math.max(1, Math.min(m.maxHp, m.hp));
    logModDelta(m, rec, a0, h0, hp0, false);
    return rec;
  }
  function removeStatMod(m, id) {
    const arr = m.mods || [];
    const i = arr.findIndex(x => x.id === id);
    if (i < 0) return false;
    const a0 = m.atk || 0, h0 = m.maxHp || m.hp || 1, hp0 = m.hp || 1;
    const mod = arr.splice(i, 1)[0];
    recomputeStats(m);
    m.hp = Math.max(1, Math.min(m.maxHp, m.hp));
    logModDelta(m, mod, a0, h0, hp0, true);
    return true;
  }
  function shiftMod(m, id, da, dh) {
    const mod = (m.mods || []).find(x => x.id === id);
    if (!mod) return false;
    const a0 = m.atk || 0, h0 = m.maxHp || m.hp || 1, hp0 = m.hp || 1;
    if (da) mod.atk += da;
    if (dh) mod.hp += dh;
    recomputeStats(m);
    if (dh) m.hp = Math.max(1, Math.min(m.maxHp, m.hp + dh));
    logModDelta(m, Object.assign({}, mod, { atk: da, hp: dh, label: '装备损耗' }), a0, h0, hp0, false);
    return true;
  }
  function removeModsWhere(m, pred) {
    if (!m || !Array.isArray(m.mods)) return;
    for (const md of m.mods.slice()) if (pred(md)) removeStatMod(m, md.id);
  }
  // 某件装备失效（被弃置/损坏）时，完整撤掉它的全部属性层（攻/血/最大生命同步回滚）
  function removeEquipStatMods(m, e) {
    removeModsWhere(m, md => md.source === e.uid || String(md.id || '').startsWith('eq:' + e.uid) || String(md.id || '').startsWith('eqr:' + e.uid) || String(md.id || '').startsWith('eqn:' + e.uid));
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
      subRounds: 3, cooldownMode: 'round', allowEmpty: false,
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
        kills: 0, healBoost: 0, spellDmg: 0, baseDef: 0, perRoundGold: 0,   // 新卡池：击杀数 / 回复加成 / 法术伤害加成 / 基地防御 / 每大回合额外金币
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
  let activeLogGame = null;   // 供 addStatMod / removeStatMod 等属性层自动写详细战斗日志（不入存档）
  function log(g, html, privPid) {
    activeLogGame = g;
    let out = String(html == null ? '' : html);
    let txt = out.replace(/<[^>]+>/g, '');
    // 来源前缀（法术 / 战吼 / 装备 / 亡语）：日志正文未点名来源时自动补上，保证每条日志能追溯到具体卡牌
    if (g && g._srcLabel && !txt.includes(g._srcLabel) && g._srcPrefix) {
      out = `<b>${g._srcPrefix}</b> ` + out;
      txt = `${g._srcPrefix} ` + txt;
    }
    if (!g.logMeta) g.logMeta = new Array(g.log.length).fill(null);
    g.log.push(out);
    g.logMeta.push(privPid === undefined ? null : privPid);
    if (g.log.length > 600) { g.log.shift(); g.logMeta.shift(); }
    if (g && Array.isArray(g._fieldLogSink)) g._fieldLogSink.push(txt);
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
          // 升级只提升原技能数值或身材（不新增技能）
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
    if (g && g._banned && g._banned.length) cands = cands.filter(c => !g._banned.some(b => (c.name || '').includes(b)));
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
    // 记录上一张获得的卡牌（供「上一张卡牌非 X 族」类条件判断）
    inst.prevCardRace = p.lastCardRace || null;
    p.lastCardRace = inst.race || null;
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
  // 效果赠卡（战后抽卡 / 法术抽卡等）：随从格已满时不超上限——空位挂到 pendingCard 等玩家处理；
  // 若已有待处理新卡，则按稀有度折成金币
  // 随从栏腾出空位后自动落位已挂起的新卡（例如同场吞噬/弃置减少随从后），避免空位挂着待处理卡
  function settlePendingCards(g) {
    for (const p of (g.players || [])) {
      if (p.pendingCard && minionSlotCount(p.minions) < MINION_CAP) {
        const inst = p.pendingCard;
        p.pendingCard = null;
        insertInstance(p, inst, 'minion');
        log(g, `${p.name} 随从栏腾出空位，挂起的「${inst.name}」自动进入手牌`, p.id);
      }
    }
  }
  function cardBrief(c) {
    const parts = [`${RARITY_CN[c.rarity] || ''}${TYPE_CN[c.type] || ''}`];
    if (c.type === 'minion') parts.push(`身材 ${c.atk}/${c.hp}`);
    if (c.costHp) parts.push(`生命费用 ${c.costHp}`);
    const t = String(c.text || '').replace(/\s+/g, ' ').slice(0, 60);
    if (t) parts.push(t + (String(c.text || '').length > 60 ? '…' : ''));
    return parts.join(' · ');
  }
  function noteJustDrawn(p, inst) {
    if (!p || !inst) return;
    if (!Array.isArray(p.justDrawnUids)) p.justDrawnUids = [];
    if (!p.justDrawnUids.includes(inst.uid)) p.justDrawnUids.push(inst.uid);
    if (p.justDrawnUids.length > 30) p.justDrawnUids.shift();
  }
  function grantCard(g, p, card, verb) {
    if (!card) return null;
    verb = verb || '获得';
    settlePendingCards(g);
    const inst = makeInstance(card);
    noteJustDrawn(p, inst);
    if (card.type === 'minion') {
      const mergeSynth = card.synth && p.minions.some(x => x.synth && x.synth.type === card.synth.type);
      if (!mergeSynth && minionSlotCount(p.minions) >= MINION_CAP) {
        if (!p.pendingCard) {
          p.pendingCard = inst;
          log(g, `${p.name} ${verb}「${card.name}」（${RARITY_CN[card.rarity]}），随从格已满：可替换一张旧随从，或直接出售 / 丢弃新卡`, p.id);
          return inst;
        }
        const gain = SELL[card.rarity] || 1;
        p.gold += gain;
        log(g, `${p.name} 随从格已满且仍有待处理新卡，${verb}的「${card.name}」折为 +${gain} 金`, p.id);
        return null;
      }
    }
    insertInstance(p, inst, card.type);
    log(g, `${p.name} ${verb}「${card.name}」（${cardBrief(card)}）`, p.id);
    return inst;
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

  // 死局兜底：金币不够抽卡、手里又没有法术 / 装备可卖、随从格还没满时，抽随从免费。
  // 只在「不这样就永远补不满 10 格、进不了决斗」的情况下生效，避免备战阶段卡死。
  function canFreeRecruit(g, p) {
    if (!p || !p.alive) return false;
    if (p.pendingCard || (p.discardNeed || 0) > 0) return false;
    if ((p.freeDraws || 0) > 0) return false;
    if (minionSlotCount(p.minions) >= MINION_CAP) return false;
    if ((p.gold || 0) >= drawCost(g, p)) return false;
    return (p.spells || []).length === 0 && (p.equips || []).length === 0;
  }

  // 抽卡：先抽卡，再处理替换。
  // 若随从格已满且抽到的是随从（又不能并入同类型合成组），新卡先挂到 p.pendingCard 等玩家挑一个旧随从替换；
  // 期间其他操作锁住，直到 replaceDraw 完成。抽到法术 / 装备不需要替换。
  function draw(g, pid, pool) {
    const p = g.players[pid];
    if (!p) return { ok: false, msg: '玩家不存在' };
    if (p.pendingCard) return { ok: false, msg: `请先处理刚抽到的「${p.pendingCard.name}」：替换一张旧随从，或直接出售 / 丢弃新卡` };
    const cost = drawCost(g, p);
    let freeRecruit = false;
    if (p.freeDraws > 0) p.freeDraws--;
    else if (p.gold >= cost) p.gold -= cost;
    else if ((pool === 'minion' || pool === 'neutral' || pool === 'any' || !pool) && canFreeRecruit(g, p)) freeRecruit = true;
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
    noteJustDrawn(p, inst);
    if (card.type === 'minion') {
      // 同类型合成卡直接并入现有合成组，不占新的随从格，也无需替换
      const mergeSynth = card.synth && p.minions.some(x => x.synth && x.synth.type === card.synth.type);
      if (!mergeSynth && minionSlotCount(p.minions) >= MINION_CAP) {
        p.pendingCard = inst;   // 先抽到；玩家看到牌之后再指定替换谁
        log(g, `${p.name} 抽到「${card.name}」（${cardBrief(card)}），随从格已满：点击下方任意一张旧随从即可替换，也可出售 / 丢弃新卡`, pid);
        return { ok: true, card: inst, pendingReplace: true };
      }
    }
    insertInstance(p, inst, card.type);
    log(g, `${p.name} ${freeRecruit ? '金币不足且无可出售卡牌，免费征召' : '抽到'}「${card.name}」（${cardBrief(card)}）${card.type === 'minion' && card.synth && p.minions.some(x => x !== inst && x.synth && x.synth.type === card.synth.type) ? '（并入同类型合成组，共占 1 格）' : ''}`, pid);
    return { ok: true, card: inst, pendingReplace: false, freeRecruit };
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

  // 只升一级。所有稀有度都是 +2/+2；传说 / 神话额外基于原有技能数值做提升（不新增/替换技能）。
  function upgradeMinion(m) {
    if (m.level >= 1) return false;
    m.level = 1;
    m.atk = (m.atk || 0) + UP_ATK; m.maxHp = (m.maxHp || 1) + UP_HP;
    recomputeStats(m);
    m.hp = Math.min(m.maxHp, m.hp + UP_HP);
    m.upBonus = { a: UP_ATK, h: UP_HP };   // 进化时要把这份升级加成带过去
    return true;
  }

  // 传说 / 神话技能强化（#2）：绝不新增 fx / 关键词，不改变触发时机与效果类型（op），
  // 只在原有卡牌效果基础上提升数值参数；卡面文案保留原文并附「（强化：…）」说明新数值。
  function upgradeSkill(m) {
    const nBumpable = ['atk', 'hp', 'heal', 'gold', 'draw', 'free', 'siege', 'dmg', 'weak', 'enrage', 'stealGold'];
    const notes = [];
    let touched = false;
    for (const fx of (m.fx || [])) {
      if (nBumpable.includes(fx.op) && typeof fx.n === 'number' && fx.n > 0) {
        const d = Math.max(1, Math.round(fx.n * 0.25));
        fx.n += d;
        touched = true;
        const label = (OP_TEXT[fx.op] && OP_TEXT[fx.op](fx.n)) || `原有效果数值提升至 ${fx.n}`;
        notes.push(`${fx.trigger === 'deathrattle' ? '亡语：' : fx.trigger === 'battlecry' ? '战吼：' : ''}${label}`);
      } else if (fx.op === 'nextBuff') {
        // nextBuff 的 n 是「后续几张卡」次数，不改次数；提升的是 a / h 增幅
        const da = fx.a > 0 ? Math.max(1, Math.round(fx.a * 0.2)) : 0;
        const dh = fx.h > 0 ? Math.max(1, Math.round(fx.h * 0.2)) : 0;
        if (da || dh) { fx.a = (fx.a || 0) + da; fx.h = (fx.h || 0) + dh; touched = true; notes.push(`下一个战场随从 +${fx.a}/+${fx.h}`); }
      }
    }
    if (m.grow && (m.grow.a || m.grow.h)) {
      m.grow.a += 1; m.grow.h += 1; touched = true;
      notes.push(`${m.growOnEnd ? '战后成长' : '成长每胜'} +${m.grow.a}/+${m.grow.h}`);
    }
    if (notes.length) {
      const base = m.baseText || (cardDefOf(m.cardId).text || m.text || '').replace(/（强化：.*）$/, '');
      m.baseText = base;
      m.text = base + `（强化：${notes.join('；')}）`;
    }
    return touched;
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
    if (m.grow) parts.push(m.growOnEnd ? `战后成长：每场战斗结束时（无论胜负）成长进化，变更卡牌形态（保留装备）` : `成长：每获胜一次成长进化，变更卡牌形态（保留装备）`);
    if (m.evo) parts.push(`进化：累计获胜 ${m.evo.wins} 场后进化为「${m.evo.to}」`);
    if (m.tech) parts.push(`科技 ${m.tech}：参战时人族科技 +${m.tech}（人族科技达 3/6/10 点解锁全族加成）`);
    if (m.ctrl) parts.push(`控场 ${m.ctrl}：本小回合其他战场上的敌方随从攻击力 -${m.ctrl}`);
    if (m.revive) parts.push(m.race === 'undead' ? '复活：首次阵亡时满血复活（亡灵规则，整局一次）' : `复活：首次阵亡时以 ${reviveHpFor(m)} 点生命复活（按稀有度与强度 1~5 点，整局一次）`);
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
    const skillUp = isSkillRarity(m) ? upgradeSkill(m) : false;
    log(g, `${p.name} 将「${m.name}」升级${skillUp ? '（基于原技能数值强化，技能类型不变）' : ''}（${cost} 金）`, pid);
    return { ok: true, skill: skillUp, cost };
  }

  // 整理手牌（#3 + #24）：没用过的可用卡放前面，同组内按稀有度从高到低稳定排序。
  // 随从「用过」判定为本大回合已参战冷却（minionUsable=false）；法术为本大回合已释放或持续生效中；装备不分冷却。
  function sortHand(g, pid) {
    const p = g.players[pid];
    if (!p) return { ok: false, msg: '玩家不存在' };
    const rank = r => (RAR_RANK[r] !== undefined ? RAR_RANK[r] : 0);
    const inDuel = g.phase === 'duel' && g.duel;
    const round = inDuel ? g.duel.round : -999;
    const mUsed = m => (inDuel ? !minionUsable(g, pid, m) : false) ? 1 : 0;
    const sUsed = s => ((inDuel && s.cdRound === round) || s.active) ? 1 : 0;
    p.minions.sort((a, b) => (mUsed(a) - mUsed(b)) || (rank(b.rarity) - rank(a.rarity)));
    p.spells.sort((a, b) => (sUsed(a) - sUsed(b)) || (rank(b.rarity) - rank(a.rarity)));
    p.equips.sort((a, b) => rank(b.rarity) - rank(a.rarity));
    log(g, `${p.name} 整理了手牌（没用过的可用卡在前，同组按稀有度从高到低）`, pid);
    return { ok: true };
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
      if (f.op === 'defense') { parts.push(`防御 +${f.n}（${DUR_CN[f.dur || 'perm']}）`); continue; }
      if (!['atk', 'hp'].includes(f.op)) continue;
      let t = f.op === 'atk' ? `攻击力 ${f.n >= 0 ? '+' : ''}${f.n}` : `生命 ${f.n >= 0 ? '+' : ''}${f.n}`;
      t += `（${DUR_CN[f.dur || 'perm']}）`;
      if (f.p != null && f.p < 1) t = `${Math.round(f.p * 100)}% 概率：` + t;
      parts.push(t);
    }
    return parts.join('。') + (parts.length ? '。' : '');
  }
  // #20 装备完整效果说明：原始卡面文本 + 当前耐久加成 + 复活装备的具体血量规则（避免 describeEquip 只写攻血丢掉原效果）
  function equipFullText(e) {
    if (!e) return '';
    const def = cardDefOf(e.cardId) || {};
    const base = e.baseText || def.text || e.text || '';
    const cur = describeEquip(e);
    let extra = '';
    const raw = (base || '') + ' ' + JSON.stringify(e.fx || []);
    if (/复活/.test(raw)) extra = '复活规则：携带者首次阵亡时，若携带者是亡灵则满血复活，非亡灵按稀有度与强度以 1~5 点生命复活（装备未被缴械/沉默且本场未用过）';
    if (base && cur && !base.includes(cur)) return `${base}｜当前加成：${cur}${extra ? '。' + extra : ''}`;
    return (base || cur || e.text || '') + (extra ? (base || cur ? `（${extra}）` : extra) : '');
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
      addStatMod(m, { id: `eq:${e.uid}:${i}`, tag: 'equip', atk: f.op === 'atk' ? f.n : 0, hp: f.op === 'hp' ? f.n : 0, source: e.uid, label: `装备「${e.name}」` });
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
        if (f.trigger !== 'aura' || !['atk', 'hp', 'defense'].includes(f.op) || f.n <= 0) continue;
        const cut = Math.min(f.n, dec.n);
        if (f.op === 'defense') {
          // 黑铁护臂：每次使用防御 -N（防御值直接存在 fx 上，开战时由 armUnit 读取）
          f.n -= cut; changed = true;
          if (m._defense > 0) m._defense = Math.max(0, m._defense - cut);
          continue;
        }
        const modId = `eq:${e.uid}:${i}`;
        if (!shiftMod(m, modId, f.op === 'atk' ? -cut : 0, f.op === 'hp' ? -cut : 0)) continue;
        f.n -= cut; changed = true;
      }
      if (changed) {
        e.text = equipFullText(e);
        log(g, `装备「${e.name}」使用一次后损耗：${describeEquip(e)}`, ownerPid);
      }
    }
  }

  // （已移除「补齐随从」保底机制：进入决斗前每名存活玩家必须自己带满 10 格随从，
  //   由 Actions.startDuel 校验；startDuel 不再自动发牌。）

  // ───────── 阶段三：决斗 ─────────
  // keepF：这局之前有 F 中央战场（3/4 人局）——人数收缩到 2 人时 F 不能删，按 1v1 结算
  function buildFields(g, keepF) {
    const ps = g.players.filter(p => p.alive).map(p => p.id);
    const fields = [];
    const n = ps.length;
    if (n === 2) {
      if (keepF) {
        // #35 三人局（ABCF）有人淘汰后只剩 2 人：重排为 A、F、B 三个战场（严格按 A→F→B 顺序），三个战场都是剩余两人互打
        fields.push({ id: 'A', players: ps.slice(), melee: false });
        fields.push({ id: 'F', players: ps.slice(), melee: true, cycle: true });
        fields.push({ id: 'B', players: ps.slice(), melee: false });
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

  // 开战前自动结算的牌组静态效果：矮人坦克 X/Y/Z 合体、矮人机甲 α/β/γ 获得机甲炸弹、青眼白龙 3 张复制
  function applyDeckStartEffects(g) {
    for (const p of g.players) {
      if (!p.alive) continue;
      const groups = {};
      for (const m of p.minions || []) { const c = m.combo; if (c && c.id) (groups[c.id] = groups[c.id] || []).push(m); }
      for (const id of Object.keys(groups)) {
        const c = groups[id][0].combo;
        p.comboDone = p.comboDone || {};
        if (p.comboDone[id] || groups[id].length < (c.need || 3)) continue;
        const names = new Set(groups[id].map(x => cardDefOf(x.cardId).name));
        if (names.size < (c.need || 3)) continue;
        p.comboDone[id] = true;
        if (c.mode === 'merge') {
          const target = (window.CARDS || []).find(x => x.name === c.to);
          const use = groups[id].slice(0, c.need || 3);
          use.forEach(x => { const i = p.minions.indexOf(x); if (i >= 0) { if (x.equips && x.equips.length) x.equips.forEach(e => p.equips.push(e)); p.minions.splice(i, 1); } });
          if (target) {
            if (minionSlotCount(p.minions) < MINION_CAP) { p.minions.push(makeMinion(target)); log(g, `${p.name} 合体：${use.map(x => '「' + x.name + '」').join('')} → 「${target.name}」`); }
            else { p.gold += 2; log(g, `${p.name} 的坦克合体因随从格已满改为 金币 +2`); }
          }
        } else {
          const target = (window.CARDS || []).find(x => x.name === c.to && x.type === 'spell');
          if (target) { p.spells.push(makeSpell(target)); log(g, `${p.name} 的组合生效：获得法术「${target.name}」`); }
        }
      }
      const clones = p.minions.filter(m => m.cloneIf3);
      if (clones.length >= 3 && (p.gold || 0) >= 4 && minionSlotCount(p.minions) < MINION_CAP) {
        p.gold -= 4;
        p.minions.push(makeMinion(cardDefOf(clones[0].cardId)));
        log(g, `${p.name} 花费 4 金币复制了一张「${clones[0].name}」`);
      }
    }
  }
  function startDuel(g) {
    applyDeckStartEffects(g);
    // 进入决斗：清空备战准备标记，并初始化决斗准备与结算确认标记
    g.players.forEach(p => { p.ready = false; p.duelReady = false; p.duelConfirm = false; });
    g.phase = 'duel';
    g.duel = { round: 1, sub: 1, fields: buildFields(g, false), picks: {}, revealed: false, results: null, history: [] };
    g.duel.picks = {};
    for (const f of g.duel.fields) g.duel.picks[f.id] = {};
    startRound(g);
    log(g, '<b>决斗阶段开始</b>');
  }

  function syncPerRoundTotals(owner) {
    owner.perRoundGold = (owner.perRoundGoldList || []).reduce((s, x) => s + (x.n || 0), 0);
    owner.perRoundHeal = (owner.perRoundHealList || []).reduce((s, x) => s + (x.n || 0), 0);
  }
  function tickList(g, p, list, kindLabel, applyFn) {
    if (!Array.isArray(list) || !list.length) return list || [];
    const keep = [];
    for (const rec of list) {
      if ((rec.leftBig || 0) <= 0) continue;
      rec.leftBig -= 1;
      if (p.alive) applyFn(rec);
      if (rec.leftBig > 0) keep.push(rec);
      else log(g, `持续效果「${rec.src}」对 ${p.name} 的持续大回合已结束，效果消失`, p.id);
    }
    return keep;
  }

  function startRound(g) {
    const d = g.duel;
    d.sub = 1;
    // 临时（本大回合）属性层过期；结算「下一回合生效」挂起项；再重判装备的临时效果
    expireRoundMods(g);
    applyPendingMods(g);
    activateEquipNextMods(g);
    refreshEquipRoundMods(g);
    for (const p of g.players) {
      p.justDrawnUids = [];
      for (const m of (p.minions || [])) m._manualFed = false;
      if (p._baseDefTempUntil && p._baseDefTempUntil < d.round) { p._baseDefTempN = 0; p._baseDefTempUntil = 0; }
      if (!Array.isArray(p.perRoundGoldList) && p.perRoundGold) p.perRoundGoldList = [{ src: '持续金币效果', n: p.perRoundGold, leftBig: 3 }];
      if (!Array.isArray(p.perRoundHealList) && p.perRoundHeal) p.perRoundHealList = [{ src: '修缮营地', n: p.perRoundHeal, leftBig: 3 }];
      p.perRoundGoldList = tickList(g, p, p.perRoundGoldList, '金币', rec => { const gb = p.gold; p.gold += rec.n; log(g, `${rec.src}：${p.name} 每大回合金币 +${rec.n}（金币 ${gb}→${p.gold}，本次后剩余 ${rec.leftBig} 次大回合触发）`, p.id); });
      p.perRoundHealList = tickList(g, p, p.perRoundHealList, '基地回复', rec => { const b = p.hp; healBase(p, rec.n); log(g, `${rec.src}：${p.name} 基地 +${rec.n}（基地生命 ${b}→${p.hp}，本次后剩余 ${rec.leftBig} 次大回合触发）`); });
      syncPerRoundTotals(p);
    }
  }

  function minionUsable(g, pid, m) {
    const d = g.duel;
    if (g.cfg.cooldownMode === 'strict') return d.round >= m.cdRound + 2;
    return m.cdRound !== d.round;
  }

  function fieldsOf(g, pid) {
    return g.duel.fields.filter(f => f.players.includes(pid));
  }

  function assign(g, pid, fieldId, minionUid, choice) {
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
    const nextPk = Object.assign(d.picks[fieldId][pid] || {}, { minion: minionUid || null });
    // 带「抉择」的随从：记录玩家在派遣时选好的选项（索引数组，可重复时允许相同索引）
    if (minionUid && Array.isArray(choice) && choice.length) nextPk.choice = choice.slice(0, 8).map(x => Math.max(0, parseInt(x, 10) || 0));
    else delete nextPk.choice;
    d.picks[fieldId][pid] = nextPk;
    return { ok: true };
  }

  function cast(g, pid, fieldId, spellUid, modeIdx, choice) {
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
      // 生命费用（鲜血力量：支付 2 点基地生命才能发动）
      if (sp.costHp && p.hp <= sp.costHp) return { ok: false, msg: `生命不足：发动「${sp.name}」需支付 ${sp.costHp} 点基地生命` };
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
    // 带「抉择」的法术：记录玩家施法时选好的选项（与随从的 choice 分开存）
    if (spellUid && Array.isArray(choice) && choice.length) cur.spellChoice = choice.slice(0, 8).map(x => Math.max(0, parseInt(x, 10) || 0));
    else delete cur.spellChoice;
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
  // 「必须派满」判定：只统计玩家还有可用随从可派的战场。
  // 若可用随从不够填满剩余战场（都在冷却 / 没有随从），多出来的战场按空放处理、不阻塞结算，避免对局卡死。
  function blockingSlots(g) {
    const all = unfilledSlots(g);
    if (!all.length) return [];
    const d = g.duel;
    const out = [];
    const byPid = {};
    for (const u of all) (byPid[u.pid] = byPid[u.pid] || []).push(u);
    for (const pid of Object.keys(byPid)) {
      const p = g.players[pid];
      const open = byPid[pid];
      if (!p) { out.push(...open); continue; }
      const used = new Set();
      for (const f of d.fields) { const pk = (d.picks[f.id] || {})[pid]; if (pk && pk.minion) used.add(pk.minion); }
      const avail = (p.minions || []).filter(m => minionUsable(g, +pid, m) && !used.has(m.uid)).length;
      out.push(...open.slice(0, Math.min(open.length, avail)));
    }
    return out;
  }

  // 结算期伤害明细：记录「谁（玩家 + 随从/法术/效果名）对谁（随从或基地）造成多少伤害」，
  // 揭晓界面按条展示。非结算期（g._dmgEvents 未开）静默跳过。
  function noteDamage(g, ev) {
    // #33 大祭司（nextLifesteal）：作用于「下一个战场」——你在该目标战场下一张卡牌造成首次伤害时，按伤害量给基地回血（只触发一次）
    if (g && ev && ev.fp != null && ev.n > 0 && g.players && g.players[ev.fp]) {
      const lp = g.players[ev.fp];
      const curFid = g._currentResolvingFieldId;
      if (Array.isArray(lp.nextFieldLifesteals) && lp.nextFieldLifesteals.length && curFid) {
        const idx = lp.nextFieldLifesteals.findIndex(e0 => e0.targetField === curFid);
        if (idx >= 0) {
          lp.nextFieldLifesteals.splice(idx, 1);
          healBase(lp, ev.n);
          log(g, `大祭司的祝福在下一个战场 ${curFid} 生效：${lp.name} 的卡牌造成 ${ev.n} 点伤害，基地回复 ${ev.n} 点生命`);
        }
      }
      if (lp.alive && lp.nextLifesteal) {
        lp.nextLifesteal = false;
        healBase(lp, ev.n);
        log(g, `大祭司的祝福：${lp.name} 造成 ${ev.n} 点伤害，基地回复 ${ev.n} 点生命`);
      }
    }
    if (!Array.isArray(g._dmgEvents)) return;
    g._dmgEvents.push(ev);
    if (Array.isArray(g._battleTimeline)) g._battleTimeline.push(ev);
  }
  // 一条明细的文案：「玩家1「大酋长」对 玩家2「圣骑士」造成 4 点伤害」
  function eventDmgText(g, e) {
    const fp = e.fp != null && g.players[e.fp] ? g.players[e.fp] : null;
    const tp = e.tp != null && g.players[e.tp] ? g.players[e.tp] : null;
    const from = fp ? `${fp.name}${e.fn ? '「' + e.fn + '」' : ''}` : '';
    const to = tp ? `${tp.name}${e.kind === 'base' ? ' 基地' : (e.tn ? '「' + e.tn + '」' : '')}` : (e.tn || '');
    return from ? `${from}对 ${to}造成 ${e.n} 点伤害` : `${e.fn || '余波'}：${to}受到 ${e.n} 点伤害`;
  }
  // ───────── 战斗时间线（动画用）：除伤害外，按发生顺序记录 法术施放 / 战吼亡语触发 / 各类效果结果 ─────────
  // 每条事件都带卡牌效果文字（text）与结果（res），前端逐拍播放并展示给玩家，让结算逻辑可见
  function noteTimeline(g, ev) {
    if (g && Array.isArray(g._battleTimeline)) { g._battleTimeline.push(ev); return ev; }
    return null;
  }
  const FX_OP_TAGS = {
    dmg: 'dmg', siege: 'dmg', enemyHp: 'dmg', enemyHpCond: 'dmg', execute: 'dmg', dmgKillSiege: 'dmg', allEnemyDmg: 'dmg', dmgOtherField: 'dmg',
    dmgByCount: 'dmg', explode: 'dmg', dmgKillGold: 'dmg', dmgDelayed: 'dmg', baseSelfDmg: 'dmg', damageSelfBase: 'dmg', bothBase: 'dmg', clearField: 'dmg',
    heal: 'heal', enemyHeal: 'heal', healByAtk: 'heal', healByHp: 'heal', healByCount: 'heal', stealBase: 'heal', gainEnemyHp: 'heal', healBoost: 'heal',
    weak: 'debuff', weakCond: 'debuff', freeze: 'debuff', freezeNextField: 'debuff', nullify: 'debuff', totalNullify: 'debuff', stripEquip: 'debuff',
    discardEnemySpell: 'debuff', discardEnemyAfterField: 'debuff', stealAtk: 'debuff', stealStat: 'debuff', setEnemyAtk: 'debuff', degradeUnlessPay: 'debuff',
    exchangeElement: 'debuff', blockEnemySummon: 'debuff', forceRedeploy: 'debuff', controlIfHp: 'debuff', swapUnits: 'debuff', infect: 'debuff',
    atk: 'buff', hp: 'buff', allAlly: 'buff', buffOtherAlly: 'buff', buffOtherFieldAllies: 'buff', grantDefense: 'buff', grantDodge: 'buff', grantDodgeP: 'buff',
    grantFirstStrike: 'buff', grantDoubleAttack: 'buff', grantImmune: 'buff', grantImmuneLethal: 'buff', grantReflect: 'buff', grantReflectN: 'buff',
    grantPierce: 'buff', grantRevive: 'buff', grantAllyDodge: 'buff', grantRage: 'buff', grantFirstDodgeP: 'buff', addGrow: 'buff', growUp: 'buff', growUpWin: 'buff',
    unconfuse: 'buff', nextBuff: 'buff', nextLifesteal: 'buff', nextFieldBuff: 'buff', baseDef: 'buff', baseCapRound: 'buff', baseReflectRound: 'buff',
    baseDefTemp: 'buff', spellDmgPerm: 'buff', fieldAllyBuff: 'buff', fieldSpellDmg: 'buff', fieldProb: 'buff', fieldAura: 'buff', perRoundHeal: 'buff',
    coinBuff: 'buff', firstRoundDodgeP: 'buff', buffByEnemy: 'buff', buffThenDebuff: 'buff', gainByEnemyGold: 'buff', absorbAllies: 'buff', eatAlly: 'buff',
    eatAllyElement: 'buff', copyEquip: 'buff', copyAbility: 'buff', copyEnemySpell: 'buff', summonCopy: 'summon', randomDragonSummon: 'summon',
    reviveLastAlly: 'summon', summon: 'summon', buildTower: 'summon', forgeEquip: 'summon', revive: 'heal', grow: 'buff', dodge: 'dodge', delayed: 'dmg',
    gold: 'resource', bothGold: 'resource', enemyGold: 'resource', stealGold: 'resource', tech: 'resource', draw: 'resource', drawCapped: 'resource',
    drawCastSpell: 'resource', drawElement: 'resource', insight: 'resource', predict: 'resource', refresh: 'resource', refreshSpell: 'resource', perRoundGold: 'resource',
  };
  const FX_OP_ENEMY = new Set(['dmg', 'siege', 'enemyHp', 'enemyHpCond', 'execute', 'dmgKillSiege', 'allEnemyDmg', 'dmgOtherField', 'dmgByCount', 'explode', 'dmgKillGold',
    'enemyHeal', 'enemyGold', 'stealGold', 'stealBase', 'weak', 'weakCond', 'freeze', 'freezeNextField', 'nullify', 'totalNullify', 'stripEquip', 'discardEnemySpell',
    'discardEnemyAfterField', 'infect', 'stealAtk', 'stealStat', 'setEnemyAtk', 'allEnemy', 'enemyStat', 'degradeUnlessPay', 'exchangeElement', 'blockEnemySummon',
    'forceRedeploy', 'controlIfHp', 'swapUnits', 'clearField', 'dmgDelayed']);
  const FX_OP_ALL = new Set(['bothGold', 'bothBase']);
  function fxTagOf(op) { return FX_OP_TAGS[op] || 'other'; }
  // 触发类型中文标签（前端横幅/明细展示）
  const TRIG_CN = { cast: '法术', battlecry: '战吼', deathrattle: '亡语', aura: '光环', equip: '装备', choice: '抉择', end: '战后', effect: '效果', spell: '法术', delayed: '延时法术' };
  function eventLine(g, e) {
    if (!e) return '';
    if (e.kind === 'unit' || e.kind === 'base') return eventDmgText(g, e);
    const fp = e.fp != null && g.players[e.fp] ? g.players[e.fp] : null;
    const who = fp ? fp.name : '';
    if (e.kind === 'cast') {
      return `${who ? who + ' ' : ''}施放「${e.fn}」${e.speed != null ? `（速 ${e.speed}）` : ''}${e.blocked ? '——被无效化' : ''}${e.text ? `：${e.text}` : ''}`;
    }
    const cleanTrigText = t => String(t || '').replace(/^(战吼|亡语|光环|装备|战后|抉择|效果)\s*[:：]\s*/, '');
    if (e.kind === 'trig') {
      const lab = e.trig === 'equip' ? '装备' : (TRIG_CN[e.trig] || '效果');
      const body = cleanTrigText(e.text);
      return `${who ? who + ' ' : ''}${lab}「${e.fn}」${body ? `：${body}` : ''}`;
    }
    if (e.kind === 'fx') {
      const lines = Array.isArray(e.res) ? e.res : [];
      const body = lines.map(s => String(s).replace(/^<b>|<\/b>$/g, '')).join('；');
      if (body) return body;
      return e.text ? cleanTrigText(e.text) : (TRIG_CN[e.trig] || '效果');
    }
    return e.text || '';
  }
  // 结果明细（逐条）：时间线全部事件的中文说明
  function fieldEventLines(g, res) {
    const tl = res && Array.isArray(res.timeline) ? res.timeline : ((res && res.events) || []);
    return tl.map(e => eventLine(g, e));
  }

  // 基地受伤。minDmg：随从自杀式攻击至少造成的伤害，防止对局僵死
  // sourceName：造成伤害的随从 / 法术 / 效果名（有则写进日志与明细）
  function damageBase(g, target, dmg, sourcePlayer, note, minDmg, sourceName) {
    if (!target.alive) return 0;   // 已出局的基地不再吃伤害，避免出现负生命
    let d = dmg;
    if (d < 0) d = 0;
    if (minDmg && d < minDmg) d = minDmg;
    const hpBefore = target.hp;
    target.hp -= d;
    if (target.hp <= 0) target.hp = 0;
    const tpid = g.players.indexOf(target);
    noteDamage(g, { fp: sourcePlayer ? sourcePlayer.id : null, fn: sourceName || null, tp: tpid, kind: 'base', n: d });
    const from = sourcePlayer
      ? `${sourcePlayer.name}${sourceName ? '「' + sourceName + '」' : ''} 对 `
      : (sourceName ? `${sourceName}：` : '');
    const tail = note.length ? `（${note.join('，')}）` : '';
    log(g, `${from}${target.name} 基地造成 ${d} 点伤害：基地生命 ${hpBefore}→${target.hp}（降低 ${hpBefore - target.hp} 点）${tail}`);
    if (target.hp <= 0) {
      target.alive = false; target.hp = 0;
      log(g, `<b style="color:#e74c3c">${target.name} 的基地被摧毁！</b>`);
    }
    return d;
  }

  function healBase(p, n) { if (!p.alive) return; if (n > 0 && p.healBoost) n += p.healBoost; p.hp += n; }

  // 法术伤害加成：玩家永久加成 + 手牌 / 场上随从与装备提供的法术伤害
  function playerSpellDmg(p) {
    let n = p.spellDmg || 0;
    for (const m of p.minions || []) {
      n += m.spellDmg || 0;
      for (const e of m.equips || []) { const ec = cardDefOf(e.cardId); n += (ec && ec.spellDmg) || 0; }
    }
    return n;
  }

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
      // 对手是某族：敌方玩家种族或敌方随从种族匹配任一即算
      if ((ctx.fieldPlayers || []).some(t => t !== owner.id && g.players[t] && g.players[t].race === r)) return true;
      return oppUnits().some(u => { const cd = cardDefOf(u.cardId); return cd && (cd.race === r || (r === 'dragon' && cd.tribe && cd.tribe.includes('龙族'))); });
    }
    if (c === 'lastLose' || c === 'lastWin') {
      const fl = g._fieldLast && ctx.field && g._fieldLast[ctx.field.id];
      const res = fl && fl[owner.id];
      return c === 'lastLose' ? res === 'lose' : res === 'win';
    }
    if (c === 'enemyRarity:epic') return oppUnits().some(u => ['epic', 'legend', 'mythic'].includes(u.rarity));
    if (c.startsWith('ownHp>=')) return owner.hp >= +c.split('>=')[1];
    if (c.startsWith('ownHp<=')) return owner.hp <= +c.split('<=')[1];
    if (c === 'enemyGold>') return (ctx.fieldPlayers || []).some(t => t !== owner.id && g.players[t].gold > 0);
    // 上一张获得的卡牌不是某族（暴躁鬼）
    if (c.startsWith('lastCardNotRace:')) { const r = c.split(':')[1]; return ((m && m.prevCardRace) || null) !== r; }
    // 敌方当前攻击力全部 ≤ N（纳卡里）
    if (c.startsWith('enemyAtkNow<=')) { const n = +c.split('<=')[1]; const us = oppUnits(); return us.length > 0 && us.every(u => (u._atkNow || 0) <= n); }
    // 手牌中元素材料数量 ≥ N（元素暴君）
    if (c.startsWith('elemMatCount>=')) {
      const n = +c.split('>=')[1];
      return (owner.minions || []).filter(x => x !== m && ((x.tags || []).includes('元素材料') || ((cardDefOf(x.cardId).tags || []).includes('元素材料')))).length >= n;
    }
    return true;
  }

  // 单次打击（含新卡池：暴击 / 闪避 / 免疫 / 防御 / 反弹 / 双重攻击 / 吸血 / 首击减伤 等）
  function strike(g, attacker, defender) {
    const tlStart = Array.isArray(g._battleTimeline) ? g._battleTimeline.length : 0;
    const logStart = Array.isArray(g._fieldLogSink) ? g._fieldLogSink.length : 0;
    // 双重攻击：每场战斗只有第一次出手连打两次（混战后续轮次、再打其他对手都按普通一次结算）
    let times = 1;
    if (attacker._double && !attacker._doubleUsed) { times = 2; attacker._doubleUsed = true; }
    for (let t = 0; t < times; t++) {
      let dmg = attacker._atkNow;
      if (dmg <= 0) continue;
      const fp = attacker._owner, tp = defender._owner;
      const from = fp != null && g.players[fp] ? `${g.players[fp].name}「${attacker.name}」` : `「${attacker.name}」`;
      const to = tp != null && g.players[tp] ? `${g.players[tp].name}「${defender.name}」` : `「${defender.name}」`;
      // 暴击（剑圣 / 骷髅王：概率双倍伤害）
      if (attacker._critP > 0 && R() < attacker._critP + (g._probBonus || 0)) {
        dmg *= 2;
        log(g, `${from} 触发暴击，伤害翻倍`);
      }
      // 独眼矮人：首次攻击直接攻击敌方基地
      if (attacker._firstAttackBase && !attacker._fabUsed) {
        attacker._fabUsed = true;
        if (tp != null && g.players[tp]) damageBase(g, g.players[tp], dmg, fp != null ? g.players[fp] : null, [], 0, attacker.name + '（直击基地）');
        continue;
      }
      // 闪避：次数型优先，其次概率型
      if (defender._dodgeLeft > 0) {
        defender._dodgeLeft--;
        log(g, `${from} 的攻击被 ${to} 闪避了（剩余闪避 ${defender._dodgeLeft} 次）`);
        continue;
      }
      if (defender._dodgeP > 0 && R() < defender._dodgeP + (g._probBonus || 0)) {
        log(g, `${from} 的攻击被 ${to} ${Math.round(defender._dodgeP * 100)}% 概率闪避`);
        continue;
      }
      // 大雾：首次被攻击概率闪避
      if (defender._firstDodgeP > 0 && !defender._fdUsed) {
        defender._fdUsed = true;
        if (R() < defender._firstDodgeP + (g._probBonus || 0)) {
          log(g, `${from} 的攻击被 ${to} 首次闪避（${Math.round(defender._firstDodgeP * 100)}%）`);
          continue;
        }
      }
      // 漆黑世界：敌方第一回合攻击概率被闪避
      if (tp != null && g.players[tp] && g.players[tp]._firstRoundDodgeP && g.duel && g.duel.round === 1 && R() < g.players[tp]._firstRoundDodgeP + (g._probBonus || 0)) {
        log(g, `${to} 在漆黑世界中闪避了第一回合的攻击（${Math.round(g.players[tp]._firstRoundDodgeP * 100)}%）`);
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
      // 风暴元素：首次受到的攻击伤害 -N
      if (defender._firstHitReduce > 0 && !defender._fhrUsed) {
        defender._fhrUsed = true;
        const before = dmg;
        dmg = Math.max(0, dmg - defender._firstHitReduce);
        log(g, `${to} 首次受击减免 ${before - dmg} 点伤害`);
        if (dmg <= 0) continue;
      }
      // 火焰防御塔：≤N 免疫，>N 直接阵亡
      if (defender._capHit > 0) {
        if (dmg <= defender._capHit) {
          log(g, `${to} 承受 ${dmg} 点伤害（不超过 ${defender._capHit} 点，免疫）`);
          continue;
        }
        noteDamage(g, { fp, fn: attacker.name, tp, tn: defender.name, kind: 'unit', n: defender.hp });
        defender.hp = 0;
        log(g, `${to} 受到的伤害超过 ${defender._capHit} 点，防御塔被摧毁`);
        continue;
      }
      // 免疫第一次致死伤害（static / 概率）
      if (defender.hp - dmg <= 0 && defender._immuneLethal) {
        defender._immuneLethal = false;
        dmg = Math.max(0, defender.hp - 1);
        log(g, `${to} 免疫了致命伤害，保留 1 点生命`);
        if (dmg <= 0) continue;
      } else if (defender.hp - dmg <= 0 && defender._immuneLethalP > 0 && R() < defender._immuneLethalP + (g._probBonus || 0)) {
        dmg = Math.max(0, defender.hp - 1);
        log(g, `${to} ${Math.round(defender._immuneLethalP * 100)}% 概率免疫致命伤害，保留 1 点生命`);
        if (dmg <= 0) continue;
      }
      const hpBefore = defender.hp;
      defender.hp -= dmg;
      // 击杀统计（混沌之子 / 鲜血之子）
      if (defender.hp <= 0 && hpBefore > 0 && fp != null && g.players[fp] && !attacker._token) g.players[fp].kills = (g.players[fp].kills || 0) + 1;
      if (defender._enrageNow > 0) { defender._atkNow += defender._enrageNow; }
      noteDamage(g, { fp, fn: attacker.name, tp, tn: defender.name, kind: 'unit', n: dmg });
      log(g, `${from} 对 ${to} 造成 ${dmg} 点伤害`);
      log(g, `└ 攻击结果：${to} 生命 ${hpBefore}→${Math.max(0, defender.hp)}（降低 ${Math.max(0, hpBefore - Math.max(0, defender.hp))} 点${defender.hp <= 0 ? '，阵亡' : ''}；来源 ${from} 普攻）`);
      // 石像鬼 / 圣光巨龙：受到不至死伤害后回复生命（不超过生命上限）
      if (defender.hp > 0 && defender._healOnHurt > 0) {
        const b = defender.hp;
        defender.hp = Math.min(defender.maxHp || defender.hp, defender.hp + defender._healOnHurt);
        log(g, `${to} 触发「受击回复」：生命 ${b}→${defender.hp}（回复 ${defender.hp - b} 点）`);
      }
      // 暴怒（法术）：受伤未阵亡 → 永久 +2/+2
      if (defender.hp > 0 && defender._rage) {
        const rg = defender._rage;
        const om = tp != null && g.players[tp] ? g.players[tp].minions.find(x => x.uid === defender.uid) : null;
        addStatMod(om || defender, { tag: 'perm', atk: rg.atk, hp: rg.hp, source: 'rage', label: '暴怒法术' });
        defender._atkNow = (defender._atkNow || 0) + rg.atk;
      }
      // 海元素：攻击后回复相当于攻击力的生命
      if (attacker._healOnHit && attacker._atkNow > 0) {
        const b = attacker.hp;
        attacker.hp = attacker.hp + attacker._atkNow;
        log(g, `${from} 攻击后回复 ${attacker._atkNow} 点生命（触发「海元素式攻击回血」，生命 ${b}→${attacker.hp}）`);
      }
      // 闪电攻城塔：每次攻击后攻击力永久 +1
      if (attacker._growAtkNow) {
        const am = fp != null && g.players[fp] ? g.players[fp].minions.find(x => x.uid === attacker.uid) : null;
        addStatMod(am || attacker, { tag: 'perm', atk: 1, hp: 0, source: 'towerGrow', label: '攻击成长效果' });
        attacker._atkNow = (attacker._atkNow || 0) + 1;
      }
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
    // 时间线：本次出手没造成伤害（闪避 / 免疫 / 减伤到 0）时记录一条说明事件；造成伤害时把暴击 / 减免等说明附到伤害事件上
    if (Array.isArray(g._battleTimeline)) {
      const added = g._battleTimeline.slice(tlStart);
      const dmgEvs = added.filter(e => e.kind === 'unit' || e.kind === 'base');
      const notes = (Array.isArray(g._fieldLogSink) ? g._fieldLogSink.slice(logStart) : []).map(s => String(s))
        .filter(s => /暴击|闪避|免疫|减免|防御|反弹|先手|双重|致死|受击回复|攻击后回复/.test(s));
      if (!dmgEvs.length && notes.length) {
        noteTimeline(g, { kind: 'fx', fp: attacker._owner, fn: attacker.name, tp: defender._owner, tn: defender.name, op: 'strike', tag: 'dodge', text: '', res: notes, tps: defender._owner != null ? [defender._owner] : [] });
      } else if (notes.length) {
        for (const e of dmgEvs) if (!e.notes) e.notes = notes.slice(0, 3);
      }
    }
  }

  function checkDeath(g, m, owner, ctx) {
    if (m.hp > 0) return false;
    // 复活：首次阵亡时按 reviveHpFor 站起（亡灵满血，非亡灵 1~5 点；每名随从整局一次，不触发亡语）
    // 净化黑暗：处于召唤封锁的玩家无法复活；装备复活（_equipRevive）只在装备有效且本场内生效
    const reviveBlocked = !!(ctx && ctx.noSummon && ctx.noSummon.has(owner.id));
    const hasRevive = !!m.revive || (!m._disarmed && !!m._equipRevive);
    const canRevive = !reviveBlocked && hasRevive && !m.revived;
    if (reviveBlocked && !m.revived && (hasRevive || m._reviveP > 0)) log(g, `${owner.name} 处于召唤封锁，「${m.name}」无法复活`);
    if ((canRevive || (!reviveBlocked && m._reviveP > 0 && !m.revived && R() < m._reviveP + (g._probBonus || 0))) && !m._silenced) {
      const rhp = reviveHpFor(m);
      m.revived = true; m.hp = Math.min(Math.max(1, m.maxHp || rhp), rhp);
      // 不死勇士：以对敌方基地造成自身攻击力伤害为代价复活
      if (m.reviveBaseDmg) {
        (g.players || []).filter(t => t.id !== owner.id && t.alive).forEach(t => damageBase(g, t, m._atkNow != null ? m._atkNow : (m.atk || 0), owner, [], 0, m.name + '（复活代价）'));
      }
      log(g, `复活：「${m.name}」倒下了又站起来（以 ${m.hp} 点生命复活${m.race === 'undead' ? '·亡灵满血复活' : `·稀有度/强度分档`}）`);
      if (Array.isArray(g._battleTimeline)) noteTimeline(g, { kind: 'fx', fp: owner.id, fn: m.name, tp: owner.id, tn: m.name, op: 'revive', tag: 'heal', text: '复活', res: [`「${m.name}」以 ${m.hp} 点生命复活`], tps: [owner.id], deltas: [{ pid: owner.id, hpSet: m.hp, revive: true }] });
      return false;
    }
    // 亡语（被沉默则跳过）
    if (!m._silenced) {
      const prevL = g._srcLabel, prevP = g._srcPrefix;
      g._srcLabel = m.name; g._srcPrefix = `「${m.name}」亡语`;
      for (const f of m.fx) {
        if (f.trigger !== 'deathrattle') continue;
        if (f.p != null && f.p < 1 && !P_PARAM_OPS.includes(f.op) && R() >= f.p + (g._probBonus || 0)) { log(g, `「${m.name}」亡语 ${Math.round(f.p * 100)}% 概率未触发`); continue; }
        if (!fxCondMet(g, ctx, m, owner, f)) continue;
        applyUnitFx(g, m, owner, f, ctx, true);
      }
      g._srcLabel = prevL; g._srcPrefix = prevP;
    }
    log(g, `「${m.name}」阵亡（当前生命 0，本场剩余时间不再站起${m.revive || m._equipRevive ? '，复活次数已用尽或本场不可用' : ''}）`);
    return true;
  }

  // 统一死亡结算（#8）：被法术 / 战吼 / 延时伤害 / 亡语波及的随从也必须走 checkDeath（复活 + 亡语），
  // 不能只在对打 strike 后判定。ctx._deadDone 记录本场已结算亡语的随从 uid，避免重复触发；复活站起后移出可再次触发。
  function settleDeaths(g, ctx, doneSet) {
    const done = doneSet || (ctx._deadDone = ctx._deadDone || new Set());
    const pool = ctx.fieldPlayers.map(pid => ctx.units[pid]).filter(Boolean);
    let again = true, guard = 0;
    while (again && guard++ < 60) {
      again = false;
      for (const m of pool) {
        if (!m || m.hp > 0) continue;
        const key = m.uid || (m.name + ':' + m._owner);
        if (done.has(key)) continue;
        done.add(key);
        if (checkDeath(g, m, g.players[m._owner], ctx)) again = true;
        else done.delete(key); // 复活站起来了：之后若再次阵亡仍要正常结算亡语
      }
    }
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
    // 蓄力恶魔：第一回合不会攻击
    if (m.round1NoAtk && g.duel.round === 1) m._atkNow = 0;
    // 熔火核心：第一回合攻击 +N
    if (m.firstRoundAtk && g.duel.round === 1) m._atkNow += m.firstRoundAtk;
    // 暴风雪：上回合被冻结的玩家，敌方随从在本战场无法攻击
    if (g._freezeNext && field && g._freezeNext[field.id] && g.duel.round <= g._freezeNext[field.id].until && g._freezeNext[field.id].pids.includes(owner.id)) {
      m._atkNow = 0;
      log(g, `「${m.name}」被暴风雪冻结，本回合无法攻击`);
    }
  }

  // 战斗准备：合并随从自身与装备提供的新卡池属性；先判定「沉默敌方效果」「敌方法术失效」
  function armFieldUnits(g, ctx) {
    Object.values(ctx.units).forEach(m => {
      if (!m) return;
      m._silenced = false; m._token = false; m._reviveP = 0;
      m._firstDodgeP = 0; m._rage = null; m._stealOnWin = 0; m._winBonusBase = 0; m._infected = null;
    });
    // 1) 沉默：敌方随从卡牌效果无效
    Object.values(ctx.units).forEach(m => { if (m) m._disarmed = false; });
    ctx.disarmEnemy = false;
    const disarmers = new Set();
    Object.keys(ctx.units).forEach(k => {
      const m = ctx.units[k]; if (!m) return;
      const pid = +k;
      let sil = !!cardDefOf(m.cardId).silenceEnemy;
      for (const e of m.equips || []) if (cardDefOf(e.cardId).silenceEnemy) sil = true;
      if (sil) ctx.fieldPlayers.filter(x => x !== pid).forEach(t => { if (ctx.units[t]) ctx.units[t]._silenced = true; });
      let dis = !!cardDefOf(m.cardId).disarmEnemy;
      for (const e of m.equips || []) if (cardDefOf(e.cardId).disarmEnemy) dis = true;
      if (dis) disarmers.add(pid);
    });
    if (disarmers.size) {
      ctx.disarmEnemy = true;
      // 只有敌方（与缴械者不同阵营）随从的装备失效：临时剥离装备带来的攻/血属性层，战场结束再原样恢复
      ctx._disarmRestore = ctx._disarmRestore || [];
      for (const pid of ctx.fieldPlayers) {
        if (disarmers.has(pid)) continue;
        const u = ctx.units[pid]; if (!u) continue;
        u._disarmed = true;
        const mods = (u.mods || []).filter(x => x.tag === 'equip' || String(x.id || '').startsWith('eq:'));
        if (!mods.length) continue;
        let atkSum = 0, hpSum = 0;
        for (const x of mods) { removeStatMod(u, x.id); atkSum += (x.atk || 0); hpSum += (x.hp || 0); }
        if (u._atkNow != null) u._atkNow = Math.max(0, u._atkNow - atkSum);
        log(g, `${g.players[pid].name} 的「${u.name}」被缴械：装备效果失效（攻击 ${atkSum >= 0 ? '-' : '+'}${Math.abs(atkSum)}、生命 ${hpSum >= 0 ? '-' : '+'}${Math.abs(hpSum)} 本场不计）`);
        ctx._disarmRestore.push({ m: u, mods: mods.map(x => ({ id: x.id, tag: x.tag, atk: x.atk, hp: x.hp, source: x.source })) });
      }
    }
    // 2) 法术封锁：敌方法术效果无效（战斗开始时生效）；魔法塔记录无效次数
    ctx.spellBlock = new Set(); ctx.nullifier = {};
    Object.keys(ctx.units).forEach(k => {
      const m = ctx.units[k]; if (!m) return;
      const pid = +k;
      let nsp = !!cardDefOf(m.cardId).nullifySpell, allsp = !!cardDefOf(m.cardId).nullifyAllSpell;
      for (const e of m.equips || []) {
        const ec = cardDefOf(e.cardId);
        nsp = nsp || !!ec.nullifySpell; allsp = allsp || !!ec.nullifyAllSpell;
        // 禁魔权杖等装备：aura nullify 在开战准备阶段生效，才能抢在敌方法术结算前封锁
        if ((e.fx || []).some(f => f.trigger === 'aura' && f.op === 'nullify')) nsp = true;
      }
      if (m._silenced) { nsp = false; allsp = false; }
      if (allsp) ctx.fieldPlayers.forEach(t => { ctx.spellBlock.add(t); if (t !== pid && m.nullifyLeft) (ctx.nullifier[t] = ctx.nullifier[t] || []).push(m); });
      if (nsp) ctx.fieldPlayers.filter(t => t !== pid).forEach(t => { ctx.spellBlock.add(t); if (m.nullifyLeft) (ctx.nullifier[t] = ctx.nullifier[t] || []).push(m); });
    });
    // 3) 新卡池：治疗封锁（寒冰守卫：敌方回复效果无效）
    ctx.noHeal = new Set();
    Object.keys(ctx.units).forEach(k => { const u = ctx.units[k]; if (u && u.noEnemyHeal && !u._silenced) ctx.fieldPlayers.filter(x => x !== +k).forEach(t => ctx.noHeal.add(t)); });
    // 4) 运行时标记
    Object.values(ctx.units).forEach(m => { if (m) armUnit(g, m, ctx); });
    // 5) 动态数值公式
    for (const pid of ctx.fieldPlayers) {
      const m = ctx.units[pid]; if (!m || m._silenced) continue;
      const p = g.players[pid];
      if (m.atkFormula === 'kills') m._atkNow = p.kills || 0;
      else if (m.atkFormula === 'elementCount') m._atkNow = (p.minions || []).filter(x => x !== m && (x.tags || []).includes('元素材料')).length;
      else if (m.atkFormula === 'sumAtk') {
        let sum = 0; for (const pid2 of ctx.fieldPlayers) if (pid2 !== pid && ctx.units[pid2]) sum += Math.max(0, ctx.units[pid2]._atkNow || 0);
        m._atkNow = (m.atk || 0) + sum;
      }
      if (m.hpFormula === 'kills') { const targetH = Math.max(1, p.kills || 0); bumpBattleMaxHp(m, targetH - m.maxHp); m.hp = m.maxHp; }
    }
    // 6) 敌方光环（死亡之翼等）
    for (const pid of ctx.fieldPlayers) {
      const m = ctx.units[pid]; if (!m || !m.enemyAura || m._silenced) continue;
      const au = m.enemyAura;
      for (const pid2 of ctx.fieldPlayers) {
        if (pid2 === pid) continue;
        const om = ctx.units[pid2]; if (!om) continue;
        const a0 = om._atkNow || 0;
        om._atkNow = Math.max(0, a0 + (au.atk || 0));
        if (au.hp) { bumpBattleMaxHp(om, au.hp); om.hp = Math.max(1, Math.min(om.maxHp, om.hp)); }
        log(g, `「${m.name}」光环压制：${g.players[pid2].name}「${om.name}」本场攻击 ${a0}→${om._atkNow}，生命/上限变化 ${au.hp || 0}（战后恢复）`);
      }
      log(g, `「${m.name}」压制全场敌方随从 ${au.atk || 0}/${au.hp || 0}（本场）`);
    }
    // 7) 蓄力恶魔：第二回合起敌方随从效果失效、攻/血变 1
    const crush = ctx.fieldPlayers.map(pid => ctx.units[pid]).find(m => m && m.round2Crush && !m._silenced);
    if (crush && g.duel && g.duel.round >= 2) {
      for (const pid2 of ctx.fieldPlayers) {
        const om = ctx.units[pid2]; if (!om || om === crush) continue;
        om._silenced = true; om._atkNow = 1; bumpBattleMaxHp(om, 1 - om.maxHp); om.hp = 1; om._defense = 0; om._pierce = false; om._immuneHits = 0; om._dodgeLeft = 0;
      }
      log(g, `「${crush.name}」压制敌方：敌方随从效果失效，攻/血变为 1（本场有效，战后恢复）`);
    }
    // 8) 迷惘的龙王子：迷惘期间自身攻击已降为 1（原始 2），解除迷惘后 +1 恢复为 2（不削弱对手）
    for (const pid of ctx.fieldPlayers) {
      const m = ctx.units[pid];
      if (!m || m._unconfused || !(m.fx || []).some(f => f.op === 'unconfuse')) continue;
      log(g, `「${m.name}」处于迷惘：本场攻击为 ${m._atkNow != null ? m._atkNow : m.atk}（已含迷惘 -1 惩罚，投入 2 金币或获胜 1 次即可解除并 +1）`);
    }
  }
  // 仅本场生效的生命上限调整：记入 _battleMaxHpDelta，场末统一还原，绝不残留到下场战斗
  function bumpBattleMaxHp(m, delta) {
    if (!m || !delta) return;
    const h0 = m.maxHp;
    m._battleMaxHpDelta = (m._battleMaxHpDelta || 0) + delta;
    m._battleMaxHpApplied = (m._battleMaxHpApplied || 0) + delta;
    recomputeStats(m);
    log(activeLogGame, `「${m.name}」本场生命上限 ${h0}→${m.maxHp}（${m.maxHp - h0 >= 0 ? '+' : ''}${m.maxHp - h0}，仅本场有效，战后恢复）`);
  }
  // 汇总当前属性层来源（用于入场明细与卡牌详情展示）
  function statBreakdownText(m) {
    if (!m) return '';
    const groups = new Map();
    for (const md of (m.mods || [])) {
      if (!md.atk && !md.hp) continue;
      const key = `${sourceLabelOf(m, md)}|${md.tag || 'perm'}`;
      const g0 = groups.get(key) || { label: sourceLabelOf(m, md), tag: md.tag || 'perm', atk: 0, hp: 0 };
      g0.atk += md.atk || 0; g0.hp += md.hp || 0;
      groups.set(key, g0);
    }
    if (!groups.size) return '无额外属性增减层';
    return [...groups.values()].map(x => `${x.label} ${x.atk ? `攻${x.atk > 0 ? '+' : ''}${x.atk}` : ''}${x.atk && x.hp ? '/' : ''}${x.hp ? `血${x.hp > 0 ? '+' : ''}${x.hp}` : ''}（${MOD_TAG_CN[x.tag] || x.tag}）`).join('；');
  }
  function armUnit(g, m, ctx) {
    const flags = {
      defense: m.defense || 0, dodge: m.dodge || 0, dodgeP: m.dodgeP || 0,
      firstStrike: !!m.firstStrike, doubleAttack: !!m.doubleAttack,
      immuneHits: m.immuneHits || 0, immuneLethal: !!m.immuneLethal, immuneLethalP: m.immuneLethalP || 0,
      reflect: m.reflect || 0, reflectN: m.reflectN || 0, pierce: !!m.pierce, reviveP: m.reviveP || 0,
      critP: m.critP || 0, healOnHit: !!m.healOnHit, healOnHurt: m.healOnHurt || 0,
      firstHitReduce: m.firstHitReduce || 0, firstAttackBase: !!m.firstAttackBase,
    };
    for (const e of m.equips || []) {
      if (m._disarmed) continue;
      const ec = cardDefOf(e.cardId);
      flags.defense += (ec.defense || 0);
      for (const f of e.fx || []) if (f.op === 'defense') flags.defense += (f.n || 0);
      flags.dodge += ec.dodge || 0; flags.dodgeP = Math.max(flags.dodgeP, ec.dodgeP || 0);
      if (ec.firstStrike) flags.firstStrike = true; if (ec.doubleAttack) flags.doubleAttack = true;
      flags.immuneHits += ec.immuneHits || 0; if (ec.immuneLethal) flags.immuneLethal = true; if (ec.immuneLethalP) flags.immuneLethalP = Math.max(flags.immuneLethalP, ec.immuneLethalP);
      flags.reflect = Math.max(flags.reflect, ec.reflect || 0); flags.reflectN = Math.max(flags.reflectN, ec.reflectN || 0);
      if (ec.pierce) flags.pierce = true;
      if (ec.revive) flags.equipRevive = true;   // 装备给的复活按本场标记，不永久改写随从自身词条（#8）
      if (ec.reviveP) flags.reviveP = Math.max(flags.reviveP, ec.reviveP);
      flags.critP = Math.max(flags.critP, ec.critP || 0);
      flags.healOnHurt += ec.healOnHurt || 0;
      flags.healOnHit = flags.healOnHit || !!ec.healOnHit;
      flags.firstHitReduce += ec.firstHitReduce || 0;
      flags.firstAttackBase = flags.firstAttackBase || !!ec.firstAttackBase;
    }
    if (m._silenced) {
      flags.defense = 0; flags.dodge = 0; flags.dodgeP = 0; flags.firstStrike = false; flags.doubleAttack = false;
      flags.immuneHits = 0; flags.immuneLethal = false; flags.immuneLethalP = 0; flags.reflect = 0; flags.reflectN = 0; flags.pierce = false;
      flags.critP = 0; flags.healOnHit = false; flags.healOnHurt = 0; flags.firstHitReduce = 0; flags.firstAttackBase = false;
    }
    m._defense = flags.defense || 0; m._dodgeLeft = (flags.dodge || 0) + (m._dodgeGranted || 0); m._dodgeP = flags.dodgeP || 0;
    m._firstStrike = !!flags.firstStrike; m._double = !!flags.doubleAttack;
    m._immuneHits = flags.immuneHits || 0; m._immuneLethal = !!flags.immuneLethal; m._immuneLethalP = flags.immuneLethalP || 0;
    m._reflect = flags.reflect || 0; m._reflectN = flags.reflectN || 0; m._pierce = !!flags.pierce;
    m._equipRevive = m._silenced || m._disarmed ? false : !!flags.equipRevive;
    if (flags.reviveP) m._reviveP = Math.max(m._reviveP || 0, flags.reviveP);
    m._critP = flags.critP || 0; m._healOnHit = !!flags.healOnHit; m._healOnHurt = flags.healOnHurt || 0;
    m._firstHitReduce = flags.firstHitReduce || 0; m._firstAttackBase = !!flags.firstAttackBase;
    m._fabUsed = false; m._fhrUsed = false; m._fdUsed = false; m._doubleUsed = false;
    m._capHit = m.capHit || 0; m._growAtkNow = !!m.growAtkOnHit;
    m._winNoBase = !!m.winNoBase; m._surviveWin = !!m.surviveWin; m._baseImmune = !!m.baseImmune;
    m._loseBaseDmg = !!m.loseBaseDmg; m._loseReduce = m.loseReduce || 0; m._loseToHeal = !!m.loseToHeal;
    m._winHealBase = m.winHealBase || 0; m._winHealRemain = !!m.winHealRemain; m._winHealAtk = !!m.winHealAtk;
    m._extraBaseDmg = m.extraBaseDmg || 0; m._doubleBaseDmg = !!m.doubleBaseDmg;
    if (m._silenced) { m._capHit = 0; m._growAtkNow = false; m._winNoBase = false; m._surviveWin = false; m._baseImmune = false; m._loseBaseDmg = false; m._loseReduce = 0; m._loseToHeal = false; m._extraBaseDmg = 0; m._doubleBaseDmg = false; m._winHealBase = 0; m._winHealRemain = false; m._winHealAtk = false; }
  }

  // 多选一 / 抉择选项条件（自动选择时判断）
  function choiceWhenMet(g, m, owner, ctx, w) {
    if (!w) return true;
    const enemy = () => (ctx.fieldPlayers || []).filter(x => x !== owner.id).map(t => ctx.units[t]).filter(u => u && u.hp > 0);
    if (w === 'enemyUnit') return enemy().length > 0;
    if (w === 'noEnemyUnit') return enemy().length === 0;
    if (w === 'selfBaseLt15') return owner.hp < 15;
    if (w === 'enemyBaseGt15') return (ctx.fieldPlayers || []).some(t => t !== owner.id && g.players[t] && g.players[t].hp > 15);
    if (w === 'hasCooldown') return (owner.minions || []).some(x => g.duel && x.cdRound === g.duel.round);
    return true;
  }
  // 自动执行多选一：选项按排列顺序取（带 when 的不满足则跳过；可重复选择则循环选取）
  // 取玩家在派遣 / 施法时做出的抉择（picks 里记录的索引数组）
  function pickChoice(g, ctx, owner, kind, uid) {
    const d = g && g.duel;
    if (!d || !d.picks || !ctx || !ctx.field || !owner) return null;
    const pk = d.picks[ctx.field.id] ? d.picks[ctx.field.id][owner.id] : null;
    if (!pk) return null;
    if (kind === 'minion') return (pk.minion === uid && Array.isArray(pk.choice)) ? pk.choice : null;
    return (pk.spell === uid && Array.isArray(pk.spellChoice)) ? pk.spellChoice : null;
  }
  function validChoiceIndices(list, count, repeat, arr) {
    if (!Array.isArray(arr) || arr.length !== count) return null;
    const sel = [];
    for (const raw of arr) {
      const i = Number(raw);
      if (!Number.isInteger(i) || i < 0 || i >= list.length) return null;
      sel.push(i);
    }
    if (!repeat && new Set(sel).size !== sel.length) return null;
    return sel;
  }
  function runChoices(g, m, owner, ctx, picked, kindHint) {
    const list = (m.choices || []).slice();
    if (!list.length) return;
    const count = Math.max(1, m.choiceCount || 1);
    // 1) 显式传入且合法的预选（API / 测试 / 旧调用）：直接使用，不打断结算
    const pre = validChoiceIndices(list, count, !!m.choiceRepeat, picked);
    if (pre) {
      for (const i of pre) {
        const c = list[i];
        if (!choiceWhenMet(g, m, owner, ctx, c.when)) { log(g, `「${m.name}」抉择：${c.label || '效果'}（条件未满足，未生效）`); continue; }
        log(g, `「${m.name}」抉择：${c.label || '效果'}`);
        for (const f0 of c.fx || []) applyUnitFx(g, m, owner, Object.assign({ trigger: 'choice', cond: null }, f0), ctx);
      }
      return;
    }
    // 2) 战斗结算中的抉择（#7）：默认在结算触发到该卡时暂停，等玩家当场选，不再悄悄自动选第 1 项
    if (battleSession && !battleSession.auto) {
      const fieldId = ctx.field ? ctx.field.id : '';
      const token = `${fieldId}:${owner.id}:${m.cardId || m.uid || m.name}:${battleSession.tokenOrd++}`;
      const decided = battleSession.decisions[token];
      const dsel = decided && validChoiceIndices(list, count, !!m.choiceRepeat, decided);
      if (dsel) {
        for (const i of dsel) {
          const c = list[i];
          if (!choiceWhenMet(g, m, owner, ctx, c.when)) { log(g, `「${m.name}」抉择：${c.label || '效果'}（条件未满足，未生效）`); continue; }
          log(g, `「${m.name}」抉择：${c.label || '效果'}`);
          for (const f0 of c.fx || []) applyUnitFx(g, m, owner, Object.assign({ trigger: 'choice', cond: null }, f0), ctx);
        }
        return;
      }
      // 抛出暂停信号，由 revealAndResolve 捕获并保存快照现场（整个战场状态在下次重放前回滚）
      const enabledArr = list.map(c => !!choiceWhenMet(g, m, owner, ctx, c.when));
      throw {
        __battleChoicePause: true,
        req: {
          token, pid: owner.id, kind: kindHint || 'minion',
          cardId: m.cardId || null, cardName: m.name || '卡牌',
          fieldId: fieldId || null,
          count, repeat: !!m.choiceRepeat,
          choices: list.map((c, i) => ({ index: i, label: (c && c.label) || ('选项 ' + (i + 1)), enabled: enabledArr[i] })),
        },
      };
    }
    // 3) 非交互 / 自动模式兜底：沿用按顺序自动选择（跳过不满足条件项）
    const pool = list.filter(c => choiceWhenMet(g, m, owner, ctx, c.when));
    const use = pool.length ? pool : list;
    for (let i = 0; i < count; i++) {
      const c = m.choiceRepeat ? use[i % use.length] : use[i];
      if (!c) break;
      log(g, `「${m.name}」抉择：${c.label || '效果'}`);
      for (const f0 of c.fx || []) applyUnitFx(g, m, owner, Object.assign({ trigger: 'choice', cond: null }, f0), ctx);
    }
  }
  function withSource(g, label, prefix, fn) {
    const prevL = g._srcLabel, prevP = g._srcPrefix;
    g._srcLabel = label; g._srcPrefix = prefix;
    try { return fn(); } finally { g._srcLabel = prevL; g._srcPrefix = prevP; }
  }

  function runBattlecry(g, m, owner, ctx) {
    if (m._silenced) { log(g, `「${m.name}」处于沉默状态，战吼与装备触发被跳过`); return; }
    withSource(g, m.name, `「${m.name}」战吼`, () => {
      let ranAny = false;
      // #30 战中进化（如阿克蒙德）会换掉整张卡的 fx / choices：若本轮战吼中 cardId 变了，立即补跑新形态的战吼与抉择，避免只触发战后效果
      let bcCardId = m.cardId;
      let choicesDone = false;
      let evoGuard = 0;
      while (evoGuard++ < 5) {
        for (const f of m.fx.slice()) {
          if (f.trigger !== 'battlecry') continue;
          // 链式判定（育母蜘蛛：成功则继续判定，失败即止）
          if (f.chain) {
            ranAny = true;
            let tries = 0;
            while (tries++ < 10) {
              const okRoll = (f.p == null || f.p >= 1) || R() < f.p + (g._probBonus || 0);
              if (!okRoll) break;
              applyUnitFx(g, m, owner, Object.assign({}, f, { chain: false }), ctx);
            }
            continue;
          }
          if (f.p != null && f.p < 1 && !P_PARAM_OPS.includes(f.op) && R() >= f.p + (g._probBonus || 0)) { log(g, `「${m.name}」战吼 ${Math.round(f.p * 100)}% 概率未触发`); continue; }
          if (!fxCondMet(g, ctx, m, owner, f)) { log(g, `「${m.name}」战吼条件未满足，未触发`); continue; }
          ranAny = true;
          applyUnitFx(g, m, owner, f, ctx);
          if (m._silenced) { log(g, `「${m.name}」战吼中被沉默，剩余战吼跳过`); break; }
        }
        if (!choicesDone && m.choices && m.choices.length && !m._silenced) { choicesDone = true; runChoices(g, m, owner, ctx, pickChoice(g, ctx, owner, 'minion', m.uid), 'minion'); }
        if (m.cardId !== bcCardId) {
          bcCardId = m.cardId;
          log(g, `<b>「${m.name}」进化完成，立即触发新形态的战吼（新形态的抉择留待后续使用，不沿用旧预选连跳）！</b>`);
          continue;
        }
        break;
      }
      // 装备附带的战斗前触发效果（aura 非数值型：金币/回血/召唤/偷取等；以及 battlecry 开战前触发）
      // 被缴械时装备效果不触发；每条装备日志单独打上装备名前缀
      for (const e of (m.equips || []).slice()) {
        if (m._disarmed) { log(g, `装备「${e.name}」因「${m.name}」被缴械，未触发`); break; }
        withSource(g, e.name, `装备「${e.name}」`, () => {
          for (const f of e.fx || []) {
            if (f.trigger !== 'aura' && f.trigger !== 'battlecry') continue;
            if (['atk', 'hp', 'decay', 'slot', 'defense', 'nullify'].includes(f.op)) continue;
            if (f.p != null && f.p < 1 && !P_PARAM_OPS.includes(f.op) && R() >= f.p + (g._probBonus || 0)) { log(g, `装备「${e.name}」${Math.round(f.p * 100)}% 概率未触发`); continue; }
            log(g, `装备「${e.name}」触发（${f.op}）`);
            applyUnitFx(g, m, owner, f, ctx, false);
          }
        });
      }
      if (!ranAny && (!m.choices || !m.choices.length)) {
        // 无 fx 型战吼的词条类随从不必刷噪声日志
      }
    });
  }

  function summonToken(g, owner, tokenName, ctx, tokenDef) {
    // 净化黑暗：本战场敌方召唤物（召唤）无效
    if (ctx && ctx.noSummon && ctx.noSummon.has(owner.id)) {
      log(g, `${owner.name} 处于召唤封锁，「${tokenName || '召唤物'}」召唤失败`);
      return;
    }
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
      if (c) grantCard(g, owner, c, '抽取');
    }
  }
  function stripOpponentEquips(g, owner, ctx) {
    (ctx.fieldPlayers || []).filter(x => x !== owner.id).forEach(tid => {
      const om = ctx.units[tid]; if (!om) return;
      const op = g.players[tid];
      for (const e of (om.equips || []).slice()) {
        removeEquipStatMods(om, e);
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

  function markGrownText(m, suffix) {
    m.text = m.baseText || m.text || '';
    if (!m.text.includes(suffix)) m.text += suffix;
  }
  // 吞噬/吞并移除随从时：把它身上的装备退回玩家装备栏，绝不凭空销毁
  function consumeAllyMinion(g, owner, x) {
    const i = owner.minions.indexOf(x);
    if (i < 0) return false;
    owner.minions.splice(i, 1);
    if (x.equips && x.equips.length) {
      const names = x.equips.map(e => e.name).join('、');
      owner.equips.push(...x.equips);
      x.equips = [];
      log(g, `被吞噬随从身上的装备「${names}」已退回 ${owner.name} 的装备栏`);
    }
    return true;
  }
  function eatFilterText(f) {
    const rc = RARITY_CN[f.rarity] || f.rarity || '';
    return `${rc}${f.race ? (FACTION_CN[f.race] || f.race) + '族' : ''}${f.name ? '「' + f.name + '」' : ''}卡`;
  }
  function eatFilterOf(m) {
    const f = (m.fx || []).find(x => x.op === 'eatAlly');
    return f || null;
  }
  function eatMatches(eater, food, f) {
    if (!eater || !food || eater === food || food.uid === eater.uid) return false;
    f = f || eatFilterOf(eater);
    if (!f) return false;
    const cd = cardDefOf(food.cardId) || {};
    const race = food.race || cd.race, rarity = food.rarity || cd.rarity;
    if (f.name && food.name !== f.name) return false;
    if (f.race && race !== f.race) return false;
    if (f.rarity && rarity !== f.rarity) return false;
    return true;
  }
  // 玩家主动投喂：在备战或决斗未揭晓前，将一张符合条件的其他龙族卡喂给食龙系随从
  function feedMinion(g, pid, eaterUid, foodUid) {
    const p = g.players[pid];
    if (!p) return { ok: false, msg: '玩家不存在' };
    if (!['prep', 'duel'].includes(g.phase)) return { ok: false, msg: '当前阶段不能投喂随从' };
    if (g.phase === 'duel' && g.duel && g.duel.revealed) return { ok: false, msg: '本小回合已揭晓，下一小回合再投喂' };
    const eater = p.minions.find(x => x.uid === eaterUid);
    if (!eater) return { ok: false, msg: '找不到投喂目标随从' };
    const f = eatFilterOf(eater);
    if (!f) return { ok: false, msg: `「${eater.name}」没有吞噬龙卡的能力` };
    const food = (p.minions || []).find(x => x.uid === foodUid);
    if (!food) return { ok: false, msg: '要投喂的随从已不在手牌中' };
    if (!eatMatches(eater, food, f)) return { ok: false, msg: `「${eater.name}」只能吞噬${eatFilterText(f)}，不能吃「${food.name}」` };
    const ga = food.atk || 0, gh = food.hp || 0;
    consumeAllyMinion(g, p, food);
    eater._manualFed = true;
    addStatMod(eater, { tag: 'perm', atk: ga, hp: gh, source: 'eatAlly', label: `投喂吞噬「${food.name}」` });
    log(g, `${p.name} 手动投喂：把「${food.name}」（${ga}/${gh}）喂给「${eater.name}」，永久 +${ga}/+${gh}，当前身材 ${eater.atk}/${eater.maxHp}`);
    return { ok: true, eaterUid: eater.uid, eatenName: food.name, gain: { atk: ga, hp: gh } };
  }
  function investInfoOf(m) {
    if (!m) return null;
    const f = (m.fx || []).find(x => x.op === 'growUp' || (x.op === 'unconfuse' && x.trigger === 'battlecry'));
    if (!f) return null;
    return { op: f.op, gold: f.gold || 0, atk: f.atk || 0, hp: f.hp || 0, label: f.op === 'growUp' ? '投金进化' : '投金清醒', done: !!(m._grewUp || m._unconfused) };
  }
  function investMinion(g, pid, uid) {
    const p = g.players[pid];
    if (!p) return { ok: false, msg: '玩家不存在' };
    if (!['prep', 'duel'].includes(g.phase)) return { ok: false, msg: '当前阶段不能投入金币进化' };
    if (g.phase === 'duel' && g.duel && g.duel.revealed) return { ok: false, msg: '本小回合已揭晓，下一小回合再进化' };
    const m = p.minions.find(x => x.uid === uid);
    if (!m) return { ok: false, msg: '目标随从不在手牌中' };
    const info = investInfoOf(m);
    if (!info) return { ok: false, msg: `「${m.name}」不支持投入金币进化` };
    if (info.done) return { ok: false, msg: `「${m.name}」已经完成成长/解除迷惘，不会重复进化` };
    if (p.gold < info.gold) return { ok: false, msg: `金币不足：需要 ${info.gold} 金，当前只有 ${p.gold} 金` };
    p.gold -= info.gold;
    m._grewUp = true; m._unconfused = true;
    addStatMod(m, { tag: 'perm', atk: info.atk, hp: info.hp, source: info.op === 'growUp' ? 'growUp' : 'unconfuse', label: info.label });
    markGrownText(m, info.op === 'growUp' ? '（已长大）' : '（已不再迷惘）');
    log(g, `${p.name} 投入 ${info.gold} 金币使「${m.name}」${info.op === 'growUp' ? '长大进化' : '解除迷惘'}：永久 +${info.atk}/+${info.hp}，当前身材 ${m.atk}/${m.maxHp}（金币剩余 ${p.gold}）`);
    return { ok: true, gold: info.gold };
  }

  // 执行一条效果（战吼 / 亡语 / 结束触发 / 法术通用）
  // asSpell=true 时：己方随从 = ctx.units[owner.id]，目标随从为战场上的双方单位（由 op 决定）
  // #33 战场序列（保持 d.fields 数组顺序，如 ['A','B','F'] 或淘汰后的 ['A','F','B']）中当前战场的「下一个战场」（循环）
  function fieldOrderIds(g) {
    return (g.duel && Array.isArray(g.duel.fields)) ? g.duel.fields.map(f => f.id) : [];
  }
  function nextFieldIdOf(g, curId) {
    const ids = fieldOrderIds(g);
    if (!ids.length) return null;
    const i = ids.indexOf(curId);
    return ids[(Math.max(0, i) + 1) % ids.length];
  }

  // 统一换卡/进化/成长换形态：替换卡牌名称、卡面文本、稀有度、基础身材、技能 fx/choices、进化/成长词条与全部被动静态字段；
  // 保留 uid、已穿戴装备、升级次数与已有属性层（装备加成/养成属性不丢），本场战斗中换形态时立即同步 _atkNow 与被动标志。
  function transformMinionToCard(g, m, target, opts) {
    opts = opts || {};
    if (!m || !target || target.type !== 'minion') return false;
    const keepEquips = m.equips || [], keepLevel = m.level || 0, up = m.upBonus || { a: 0, h: 0 };
    const oldName = m.name;
    m.cardId = target.id; m.name = target.name; m.rarity = target.rarity;
    m.atk = target.atk + (up.a || 0) + (m._modsAtkSum || 0);
    m.maxHp = target.hp + (up.h || 0) + (m._modsHpSum || 0);
    recomputeStats(m);
    m.hp = m.maxHp;
    m.kw = (target.kw || []).slice();
    m.fx = (target.fx || []).map(x => ({ ...x }));
    m.text = opts.text != null ? opts.text : (target.text || '');
    m.baseText = opts.baseText != null ? opts.baseText : (target.text || '');
    m.choices = target.choices ? target.choices.map(c => ({ label: c.label, when: c.when || null, fx: (c.fx || []).map(x => ({ ...x })) })) : null;
    m.choiceCount = target.choiceCount || 1; m.choiceRepeat = !!target.choiceRepeat;
    m.grow = target.grow ? { ...target.grow } : null;
    m.growOnEnd = !!target.growOnEnd || isGrowOnEndText(target.text);
    m.evo = target.evo ? { ...target.evo } : null;
    m.synth = target.synth ? { ...target.synth } : null;
    m.tech = target.tech || 0; m.ctrl = target.ctrl || 0;
    m.revive = !!target.revive; m.reviveP = target.reviveP || 0; m.revived = false;
    copyPassiveStatics(m, target);
    m.equips = keepEquips; m.level = keepLevel;
    if (opts.inBattle) {
      prepareUnit(g, m, opts.owner || null, [], opts.field || null);
      armUnit(g, m, opts.ctx || null);
      m.hp = m.maxHp;
    }
    log(g, `<b style="color:#f1c40f">形态变更：「${oldName}」→「${m.name}」（${RARITY_CN[m.rarity] || m.rarity}，${m.atk}/${m.maxHp}，装备保留 ${m.equips.length} 件）</b>`);
    if (Array.isArray(g._battleTimeline)) {
      const oPid = (opts.owner && opts.owner.id != null) ? opts.owner.id : (m._owner != null ? m._owner : null);
      noteTimeline(g, { kind: 'fx', fp: oPid, fn: m.name, cardId: m.cardId, op: 'grow', tag: 'buff', text: target.text || '', res: [`形态变更：「${oldName}」→「${m.name}」（${m.atk}/${m.maxHp}）`], tps: oPid != null ? [oPid] : [] });
    }
    return true;
  }

  // #25 成长进化链：指定英雄按固定下一张卡牌进化（安度因按 ac 指定：年幼 → 信仰圣光 → 联盟领袖；牧师过渡形态也汇入信仰圣光）
  const GROWTH_CHAIN = {
    x010: 'x032',   // 年幼的安度因 → 信仰圣光的安度因
    x023: 'x032',   // 安度因 牧师 → 信仰圣光的安度因
    x032: 'x040',   // 信仰圣光的安度因 → 联盟领袖 安度因
    x131: 'x143',   // 年幼的萨尔 → 大酋长 萨尔
    x129: 'x143',   // 奴隶 萨尔 → 大酋长 萨尔
    x143: 'x148',   // 大酋长 萨尔 → 元素领袖 萨尔
    x148: 'x155',   // 元素领袖 萨尔 → 艾泽拉斯守护者 萨尔
  };
  // 泛用成长：无固定英雄链时进化为同族（或卡池回退）高一稀有度的随机随从；传说 → 神话，神话到顶则永久 +2/+2
  const GROW_RARITY_UP = { common: 'rare', rare: 'epic', epic: 'legend', legend: 'mythic' };
  function growMinion(g, m, owner, ctx, reason) {
    if (!m) return false;
    ctx = ctx || { field: (g.duel && g.duel.fields && g.duel.fields[0]) || null };
    const chainTo = GROWTH_CHAIN[m.cardId];
    if (chainTo) {
      const target = byId(chainTo);
      if (target) return transformMinionToCard(g, m, target, { inBattle: !!opts_in_battle(m), owner, field: ctx.field, ctx });
    }
    const nextRarity = GROW_RARITY_UP[m.rarity];
    if (nextRarity) {
      let nc = rollCard(g, owner, 'minion', nextRarity);
      if (!nc) nc = rollCard(g, owner, 'minion', nextRarity); // rollCard 内部稀有度缺失回退该池
      if (nc) {
        const customText = (nc.text || '') + `（由「${m.name}」成长进化而来）`;
        return transformMinionToCard(g, m, nc, { inBattle: !!opts_in_battle(m), owner, field: ctx.field, ctx, text: customText });
      }
    }
    addStatMod(m, { tag: 'perm', atk: 2, hp: 2, source: 'grow', label: '满阶成长' });
    if (m._atkNow != null) m._atkNow += 2;
    log(g, `成长：「${m.name}」已达最高阶（${reason || '成长'}），改为永久 +2/+2（当前 ${m.atk}/${m.maxHp}）`);
    return false;
  }
  function opts_in_battle(m) { return m && m._atkNow != null; }

  // 战斗内动态单选抉择（如 #31 梦境缠绕让敌方选要换上的随从）：与 runChoices 共用暂停/重放 token 机制
  function pickDynamicOption(g, ctx, owner, cardId, cardName, list) {
    if (!list.length) return -1;
    if (battleSession && !battleSession.auto) {
      const fieldId = ctx.field ? ctx.field.id : '';
      const token = `${fieldId}:${owner.id}:${cardName}:${battleSession.tokenOrd++}`;
      const decided = battleSession.decisions[token];
      if (Array.isArray(decided) && decided.length === 1 && decided[0] >= 0 && decided[0] < list.length) return decided[0];
      throw {
        __battleChoicePause: true,
        req: {
          token, pid: owner.id, kind: 'minion',
          cardId: cardId || null, cardName: cardName || '卡牌',
          fieldId: fieldId || null,
          count: 1, repeat: false,
          choices: list.map((c, i) => ({ index: i, label: c.label || ('选项 ' + (i + 1)), enabled: true })),
        },
      };
    }
    return 0;   // 自动模式确定性取第 1 项，不额外消耗随机数
  }

  function applyUnitFx(g, m, owner, f, ctx, fromDeath) {
    if (f.cond && !fxCondMet(g, ctx, m, owner, f)) return;
    const opps = (ctx.fieldPlayers || []).filter(x => x !== owner.id);
    const oppUnits = () => opps.map(t => ({ tid: t, om: ctx.units[t] })).filter(o => o.om && o.om.hp > 0);
    const label = fromDeath ? '亡语' : '效果';
    const fxName = fromDeath ? m.name + '（亡语）' : m.name;
    // ── 战斗时间线记录（动画用）：判定触发类型与卡牌效果文字，先占位推进时间线，结果日志在 finally 补全 ──
    const tl = Array.isArray(g._battleTimeline) ? g._battleTimeline : null;
    const logStart = Array.isArray(g._fieldLogSink) ? g._fieldLogSink.length : 0;
    const inSpell = !!ctx._spellMode || /^法术「/.test(g._srcPrefix || '');
    const isEquip = !inSpell && /^装备「/.test(g._srcPrefix || '');
    const endTrig = ['win', 'lose', 'draw', 'end', 'onWin', 'onLose', 'onDraw', 'onEnd'].includes(f.trigger);
    const delayedSpell = endTrig && !inSpell && !isEquip && !!f._spellText;
    let trig = 'effect';
    if (inSpell) trig = 'spell';
    else if (isEquip) trig = 'equip';
    else if (fromDeath && !endTrig) trig = 'deathrattle';
    else if (f.trigger === 'battlecry') trig = 'battlecry';
    else if (f.trigger === 'aura') trig = 'aura';
    else if (f.trigger === 'choice') trig = 'choice';
    else if (delayedSpell) trig = 'delayed';
    else if (endTrig) trig = 'end';
    const eq = isEquip ? (m.equips || []).find(e => e.name === g._srcLabel) : null;
    const srcName = inSpell ? (ctx._spellCastName || g._srcLabel || m.name)
      : isEquip ? (g._srcLabel || (eq && eq.name) || m.name)
        : endTrig ? (g._srcLabel || m.name) : m.name;
    const cardId = inSpell ? (ctx._spellCardId || m.cardId) : isEquip ? ((eq && eq.cardId) || m.cardId) : delayedSpell ? (f._spellCardId || m.cardId) : m.cardId;
    const cardText = inSpell ? (ctx._spellText || '')
      : isEquip ? ((eq && (eq.text || (cardDefOf(eq.cardId) || {}).text)) || '')
        : delayedSpell ? (f._spellText || '')
          : (m.text || (cardDefOf(m.cardId) || {}).text || '');
    let ev = null;
    if (tl) {
      const key = trig + '|' + owner.id + '|' + srcName + '|' + (inSpell ? '' : (m.uid || '')) + '|' + (fromDeath ? 1 : 0);
      if (trig !== 'spell' && g._tlTrigKey !== key) {
        g._tlTrigKey = key;
        noteTimeline(g, { kind: 'trig', fp: owner.id, fn: srcName, cardId, trig, text: cardText });
      }
      ev = noteTimeline(g, { kind: 'fx', fp: owner.id, fn: srcName, cardId, trig, op: f.op, tag: fxTagOf(f.op), text: cardText, res: [] });
      if (ctx) ctx._tlInnerEmitted = true;
    }
    try {
    switch (f.op) {
      case 'dmg': {
        const targets = oppUnits();
        targets.forEach(({ tid, om }) => {
          const b = om.hp;
          om.hp -= f.n;
          noteDamage(g, { fp: owner.id, fn: fxName, tp: tid, tn: om.name, kind: 'unit', n: f.n });
          log(g, `${owner.name}「${m.name}」${label} 对 ${g.players[tid].name}「${om.name}」造成 ${f.n} 点伤害：生命 ${b}→${Math.max(0, om.hp)}（降低 ${Math.max(0, b - Math.max(0, om.hp))} 点${om.hp <= 0 ? '，阵亡' : ''}）`);
        });
        if (!targets.length) log(g, `${owner.name}「${m.name}」${label} 伤害效果未命中：当前战场没有存活的敌方随从`);
        return;
      }
      case 'siege':
        opps.forEach(tid => damageBase(g, g.players[tid], f.n, owner, [], 0, fxName));
        return;
      case 'heal': if (ctx.noHeal && ctx.noHeal.has(owner.id)) { log(g, `${owner.name} 处于禁疗状态，「${m.name}」的回复无效`); return; } healBase(owner, f.n); log(g, `「${m.name}」使己方基地 +${f.n}`); return;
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
      case 'nextBuff': {
        // #33 下一个战场循环生效：在 A 部署 → 下一个战场 B 生效，在 B → F 生效，在 F → 下一轮 A 生效（按当前 d.fields 顺序循环）
        const curFid = (ctx.field && ctx.field.id) || g._currentResolvingFieldId || null;
        const nf = nextFieldIdOf(g, curFid);
        const a0 = f.a || 0, h0 = f.h || 0;
        const srcName = (g._srcLabel || (m && m.name) || '卡牌');
        if (nf) {
          owner.nextFieldBuffs = Array.isArray(owner.nextFieldBuffs) ? owner.nextFieldBuffs : [];
          owner.nextFieldBuffs.push({ targetField: nf, a: a0, h: h0, src: srcName });
          log(g, `${owner.name} 的「${srcName}」生效：作用于下一个战场 ${nf}（${curFid || '部署'} → ${nf}），你在该战场派出的随从永久 ${a0 >= 0 ? '+' : ''}${a0}攻 / ${h0 >= 0 ? '+' : ''}${h0}血（若未派随从则保留到下次在该场派出随从时生效）`);
        } else {
          addStatMod(m, { tag: 'perm', atk: a0, hp: h0, source: 'nextBuff' });
        }
        return;
      }
      case 'nextLifesteal': {
        const curFid = (ctx.field && ctx.field.id) || g._currentResolvingFieldId || null;
        const nf = nextFieldIdOf(g, curFid);
        const srcName = (g._srcLabel || (m && m.name) || '大祭司');
        if (nf) {
          owner.nextFieldLifesteals = Array.isArray(owner.nextFieldLifesteals) ? owner.nextFieldLifesteals : [];
          owner.nextFieldLifesteals.push({ targetField: nf, src: srcName });
          log(g, `${owner.name} 的「${srcName}」祝福：作用于下一个战场 ${nf}（${curFid || '部署'} → ${nf}），你在该战场下一张卡牌造成首次伤害时基地回复等量生命`);
        } else owner.nextLifesteal = true;
        return;
      }
      case 'weak':
        oppUnits().forEach(({ om }) => {
          if (f.dur === 'perm') { addStatMod(om, { tag: 'perm', atk: -f.n, hp: 0, source: 'weak' }); }
          else if (f.dur === 'round' || f.dur === 'next') { addStatMod(om, { tag: f.dur === 'next' ? 'round' : 'round', atk: -f.n, hp: 0, source: 'weak' }); }
          // 本场攻击力同步下调（永久 / 本大回合的减攻也要立刻反映到本场战斗与后续条件判断）
          om._atkNow = Math.max(0, (om._atkNow != null ? om._atkNow : om.atk) - f.n);
        });
        if (ev) ev.deltas = oppUnits().map(({ tid }) => ({ pid: tid, atk: -f.n }));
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
      case 'freeze': oppUnits().forEach(({ om }) => { om._atkNow = 0; }); if (ev) ev.deltas = oppUnits().map(({ tid }) => ({ pid: tid, atkSet: 0 })); log(g, `「${m.name}」冻结了敌方随从（本场无法攻击）`); return;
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
      // 净化黑暗：本战场敌方召唤与复活全部无效
      case 'blockEnemySummon': {
        ctx.noSummon = ctx.noSummon || new Set();
        opps.forEach(tid => ctx.noSummon.add(tid));
        log(g, `${owner.name}「${m.name}」封锁了本战场敌方的召唤与复活`);
        return;
      }
      // 毒刺陷阱：对敌方随从造成 n 点伤害，若其剩余生命仍 ≥ condHp 则再造成 extra 点伤害
      case 'enemyHpCond': {
        oppUnits().forEach(({ tid, om }) => {
          let dealt = 0;
          om.hp -= (f.n || 0); dealt += (f.n || 0);
          if (om.hp > 0 && om.hp >= (f.condHp || 5) && f.extra) { om.hp -= f.extra; dealt += f.extra; }
          noteDamage(g, { fp: owner.id, fn: fxName, tp: tid, tn: om.name, kind: 'unit', n: dealt });
          log(g, `${owner.name}「${m.name}」使 ${g.players[tid].name}「${om.name}」生命 -${dealt}`);
        });
        return;
      }
      // 毒蛇陷阱：使敌方随从攻击 -n，若剩余攻击仍 ≥ condAtk 则再 -extra
      case 'weakCond': {
        oppUnits().forEach(({ om }) => {
          const cur = om._atkNow != null ? om._atkNow : (om.atk || 0);
          let left = Math.max(0, cur - (f.n || 0)); let total = f.n || 0;
          if (left > 0 && left >= (f.condAtk || 5) && f.extra) { left = Math.max(0, left - f.extra); total += f.extra; }
          om._atkNow = left;
          log(g, `${owner.name}「${m.name}」使敌方随从攻击力 -${total}（本场）`);
        });
        return;
      }
      // 交叉火焰：战斗结束对敌方随从造成 n 点伤害，若其阵亡（含已被战斗击杀）则对敌方基地再造成 n 点伤害
      case 'dmgKillSiege': {
        const n = f.n || 1; let killed = false;
        for (const tid of opps) {
          const om = ctx.units[tid];
          if (!om) continue;
          if (om.hp > 0) {
            om.hp -= n;
            noteDamage(g, { fp: owner.id, fn: fxName, tp: tid, tn: om.name, kind: 'unit', n });
            log(g, `${owner.name}「${m.name}」对 ${g.players[tid].name}「${om.name}」造成 ${n} 点伤害`);
            if (om.hp <= 0) killed = true;
          } else killed = true;
        }
        if (killed) {
          opps.forEach(tid => { if (g.players[tid] && g.players[tid].alive) damageBase(g, g.players[tid], f.base || n, owner, [], 0, fxName); });
          log(g, `${owner.name}「${m.name}」敌方随从已阵亡，额外对敌方基地造成 ${f.base || n} 点伤害`);
        }
        return;
      }
      // 火焰风暴：对敌方随从造成 n 点伤害，并在下个小回合该战场再次触发
      case 'dmgDelayed': {
        const cur = ctx.field ? ctx.field.id : null;
        const n = f.n || 2;
        oppUnits().forEach(({ tid, om }) => {
          om.hp -= n;
          noteDamage(g, { fp: owner.id, fn: fxName, tp: tid, tn: om.name, kind: 'unit', n });
          log(g, `${owner.name}「${m.name}」对 ${g.players[tid].name}「${om.name}」造成 ${n} 点伤害`);
        });
        if (cur && g.duel) {
          g._delayedFieldDmg = g._delayedFieldDmg || [];
          g._delayedFieldDmg.push({ ownerId: owner.id, fieldId: cur, n, round: g.duel.round, sub: g.duel.sub, name: f.name || '延时法术' });
          log(g, `「${f.name || '延时法术'}」将在下个小回合的战场 ${cur} 再次触发`);
        }
        return;
      }
      // 黑暗帷幕：本场结算完成后弃置敌方出战随从（从手牌移除、装备退回），其持有者重新抽一张随从卡
      case 'discardEnemyAfterField': {
        oppUnits().forEach(({ om }) => { om._discardAfterField = owner.id; });
        log(g, `${owner.name}「${m.name}」：本场结算完成后，敌方随从将被弃置并重新抽随从卡`);
        return;
      }
      // 元素造物：随机抽取一张任意种族法术卡加入手牌并立即释放
      case 'drawCastSpell': {
        if ((ctx._castDepth || 0) >= 2) return;
        const pool = (window.CARDS || []).filter(c => c.type === 'spell' && !c.token && c.id !== (m && m.cardId));
        if (!pool.length) return;
        const c = pick(pool);
        const inst = makeSpell(c);
        owner.spells = owner.spells || [];
        owner.spells.push(inst);
        log(g, `${owner.name}「${m.name}」抽取法术「${c.name}」并立即释放`);
        ctx._castDepth = (ctx._castDepth || 0) + 1;
        ctx._spellMode = true;
        runSpell(g, inst, owner, ctx, 0);
        ctx._spellMode = false;
        ctx._castDepth--;
        inst.cdRound = g.duel ? g.duel.round : 0;
        return;
      }
      // 骸骨护卫：基地防御 +n，持续指定大回合数（当前大回合算第 1 回合）
      case 'baseDefTemp': {
        const cur = g.duel ? g.duel.round : 1;
        const rounds = Math.max(1, f.rounds || 2);
        owner._baseDefTempN = (owner._baseDefTempN || 0) + (f.n || 1);
        owner._baseDefTempUntil = Math.max(owner._baseDefTempUntil || 0, cur + rounds - 1);
        log(g, `${owner.name} 基地防御 +${f.n || 1}（持续 ${rounds} 回合：至第 ${owner._baseDefTempUntil} 大回合）`);
        return;
      }
      // 法力喷涌：若敌方本战场也释放了法术，则获得金币
      case 'goldIfEnemySpell': {
        const cur = ctx.field ? ctx.field.id : null;
        const has = opps.some(tid => { const pk = g.duel && g.duel.picks && cur ? g.duel.picks[cur][tid] : null; return pk && pk.spell; });
        if (has) { owner.gold += f.n || 3; log(g, `${owner.name}「${m.name}」敌方在此战场释放法术，金币 +${f.n || 3}`); }
        else log(g, `${owner.name}「${m.name}」敌方未在此战场释放法术，未获得金币`);
        return;
      }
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
        if (target._atkNow === undefined || target._atkNow === null) target._atkNow = target.atk || 0;
        if (dur === 'next') {
          scheduleNextMod(target, { atk, hp, source: m.uid, label: m.name }, (g.duel ? g.duel.round : 1) + 1);
          log(g, `「${target.name}」的下一回合效果已挂起（攻 ${atk} / 血 ${hp}，下个大回合生效）`);
        } else if (dur === 'round' || dur === 'perm') {
          addStatMod(target, { tag: dur, atk, hp, source: m.uid, label: m.name });
          if (atk) target._atkNow = Math.max(0, target._atkNow + atk);
          log(g, `「${target.name}」当前攻击变为 ${target._atkNow}（本场战斗内）`);
        } else {
          const aBefore = target._atkNow, hBefore = target.hp;
          if (atk) target._atkNow = Math.max(0, target._atkNow + atk);
          if (hp) target.hp = Math.max(1, target.hp + hp);
          log(g, `「${target.name}」本场属性变化：攻击 ${aBefore}→${target._atkNow}（${fmtDelta(target._atkNow - aBefore)}），生命 ${hBefore}→${target.hp}（来源：${m.name || '效果'}）`);
        }
        if (ev && dur !== 'next') ev.deltas = [{ pid: owner.id, atk: atk || 0, hp: hp || 0 }];
        return;
      }
      // ═════════ 新卡池扩展 op（补齐原表 186 张需裁定卡） ═════════
      case 'addGrow': {
        // #25 抉择「成长」：成长是变更卡牌形态（按成长链换成下一张卡，非单纯加属性），装备保留
        log(g, `「${m.name}」选择成长：卡牌形态即将变更（装备保留）`);
        growMinion(g, m, owner, ctx, '抉择成长');
        return;
      }
      // 跨战场增益：本小回合其他战场上己方已派出的随从（可按名称 / 元素材料筛选）
      case 'buffOtherFieldAllies': {
        const d = g.duel; if (!d || !ctx.field) return;
        const tag = f.dur === 'perm' ? 'perm' : 'round';
        let n = 0;
        for (const fld of d.fields) {
          if (fld.id === ctx.field.id) continue;
          const pk = (d.picks[fld.id] || {})[owner.id];
          if (!pk || !pk.minion) continue;
          const inst = (owner.minions || []).find(x => x.uid === pk.minion);
          if (!inst) continue;
          if (f.name && inst.name !== f.name) continue;
          const isElem = (inst.tags || []).includes('元素材料') || ((cardDefOf(inst.cardId).tags || []).includes('元素材料'));
          if (f.elemMat && !isElem) continue;
          addStatMod(inst, { tag, atk: f.atk || 0, hp: f.hp || 0, source: m.uid });
          n++;
          log(g, `${owner.name}「${m.name}」使战场 ${fld.id} 的「${inst.name}」${tag === 'perm' ? '永久' : '本大回合'} +${f.atk || 0}/+${f.hp || 0}`);
        }
        if (!n) log(g, `${owner.name}「${m.name}」没有符合条件的其他战场友方随从`);
        return;
      }
      // 定向抽取：指定类型、稀有度不超过上限（阿克蒙德的前哨：史诗及以下随从）
      case 'drawCapped': {
        const order = ['common', 'rare', 'epic', 'legend', 'mythic'];
        const max = order.indexOf(f.maxRarity || 'epic');
        const kind = f.kind || 'minion';
        const pool = (window.CARDS || []).filter(c => !c.token && c.type === kind && order.indexOf(c.rarity) <= max && (c.race === owner.race || c.race === 'neutral'));
        const c = pool.length ? pick(pool) : rollCard(g, owner, kind, null);
        if (c) grantCard(g, owner, c, '定向抽取');
        return;
      }
      case 'insight': {
        const seen = oppUnits().map(({ om }) => om.name);
        log(g, `${owner.name}「${m.name}」${f.text || '观察敌方部署'}：${seen.length ? '敌方派出 ' + seen.join('、') : '敌方本场未派随从'}`);
        return;
      }
      case 'predict': {
        const eu = oppUnits()[0];
        const hit = eu && eu.om.rarity === f.rarity;
        if (hit) { owner.gold += f.n || 2; log(g, `${owner.name}「${m.name}」预测命中敌方稀有度，金币 +${f.n || 2}`); }
        else log(g, `${owner.name}「${m.name}」预测未命中（敌方为 ${eu ? (eu.om.rarity || '未知') : '无随从'}）`);
        return;
      }
      case 'infect': oppUnits().forEach(({ om }) => { om._infected = owner.id; }); log(g, `${owner.name}「${m.name}」使敌方随从感染：其每次获胜后 ${owner.name} 基地 +1 生命`); return;
      case 'copyEquip': {
        const src = oppUnits()[0];
        if (!src || !(src.om.equips || []).length) { log(g, `「${m.name}」未发现可复制的敌方装备`); return; }
        src.om.equips.slice(0, 3).forEach(e => {
          const copy = JSON.parse(JSON.stringify(e));
          copy.uid = 'cp_' + e.uid + '_' + Math.floor(R() * 1e6);
          (m.equips = m.equips || []).push(copy);
          const ec = cardDefOf(e.cardId);
          if (ec.defense) m._defense = (m._defense || 0) + ec.defense;
          if (ec.spellDmg) m.spellDmg = (m.spellDmg || 0) + ec.spellDmg;
          for (const ef of copy.fx || []) if (ef.trigger === 'aura' && ef.op === 'atk') m._atkNow = Math.max(0, (m._atkNow || 0) + (ef.n || 0));
        });
        log(g, `${owner.name}「${m.name}」复制了敌方装备 ${src.om.equips.map(e => '「' + e.name + '」').join('')}`);
        return;
      }
      case 'copyAbility': {
        const src = oppUnits()[0];
        if (!src) { log(g, `「${m.name}」未发现可复制的敌方随从`); return; }
        const keys = ['defense', 'dodge', 'dodgeP', 'firstStrike', 'doubleAttack', 'immuneHits', 'immuneLethal', 'immuneLethalP', 'reflect', 'reflectN', 'pierce', 'critP', 'healOnHit', 'healOnHurt', 'firstHitReduce', 'extraBaseDmg', 'doubleBaseDmg', 'winHealBase', 'winHealRemain', 'winHealAtk', 'winNoBase', 'loseBaseDmg', 'loseReduce', 'loseToHeal', 'surviveWin', 'baseImmune', 'noEnemyHeal', 'capHit', 'enemyAura', 'spellDmg', 'extraEquipSlots', 'grow'];
        keys.forEach(k => { const v = src.om[k]; if (v !== undefined && v !== null && v !== false && v !== 0) m[k] = JSON.parse(JSON.stringify(v)); });
        armUnit(g, m, ctx);
        log(g, `${owner.name}「${m.name}」复制了「${src.om.name}」的能力`);
        return;
      }
      case 'stealAtk': {
        const n = f.n || 1;
        oppUnits().forEach(({ tid, om }) => {
          if (f.dur === 'perm') {
            addStatMod(om, { tag: 'perm', atk: -n, hp: 0, source: 'stealAtk' });
            om._atkNow = Math.max(0, (om._atkNow != null ? om._atkNow : om.atk) - n);
            addStatMod(m, { tag: 'perm', atk: n, hp: 0, source: 'stealAtk' });
            m._atkNow = (m._atkNow != null ? m._atkNow : m.atk) + n;
          } else if (f.dur === 'battle') {
            om._atkNow = Math.max(0, (om._atkNow || 0) - n);
            m._atkNow = (m._atkNow != null ? m._atkNow : m.atk) + n;
          } else {
            addStatMod(om, { tag: 'round', atk: -n, hp: 0, source: 'stealAtk' });
            om._atkNow = Math.max(0, (om._atkNow || 0) - n);
            addStatMod(m, { tag: 'round', atk: n, hp: 0, source: 'stealAtk' });
            m._atkNow = (m._atkNow != null ? m._atkNow : m.atk) + n;
          }
          log(g, `${owner.name}「${m.name}」偷取 ${g.players[tid].name}「${om.name}」${n} 点攻击力${f.dur === 'perm' ? '（永久）' : ''}`);
        });
        return;
      }
      case 'stealStat': {
        const src = oppUnits()[0];
        if (!src) return;
        const dur = f.dur === 'perm' ? 'perm' : (f.dur === 'round' ? 'round' : 'battle');
        addStatMod(src.om, { tag: dur, atk: -(f.atk || 0), hp: -(f.hp || 0), source: 'stealStat', label: m.name + ' 偷取属性' });
        src.om._atkNow = Math.max(0, (src.om._atkNow != null ? src.om._atkNow : src.om.atk) - (f.atk || 0));
        addStatMod(m, { tag: dur, atk: f.atk || 0, hp: f.hp || 0, source: 'stealStat', label: '从对手偷取属性' });
        m._atkNow = (m._atkNow != null ? m._atkNow : m.atk) + (f.atk || 0);
        log(g, `${owner.name}「${m.name}」永久偷取「${src.om.name}」${f.atk || 0} 攻 / ${f.hp || 0} 血`);
        return;
      }
      case 'allAlly': {
        const dur = f.dur === 'perm' ? 'perm' : (f.dur === 'round' ? 'round' : 'battle');
        if (dur === 'battle') {
          // 本场增益只作用于本小回合已派到战场上的友方随从，绝不永久强化手牌里的板凳随从
          const d = g.duel, seen = new Set();
          const list = [];
          if (d && d.fields) {
            for (const fld of d.fields) {
              const pk = (d.picks[fld.id] || {})[owner.id];
              if (pk && pk.minion && !seen.has(pk.minion)) { seen.add(pk.minion); const inst = owner.minions.find(x => x.uid === pk.minion); if (inst) list.push(inst); }
            }
          }
          if (!list.length && ctx.units[owner.id]) list.push(ctx.units[owner.id]);
          for (const inst of list) {
            addStatMod(inst, { tag: 'battle', atk: f.atk || 0, hp: f.hp || 0, source: m.uid, label: m.name });
            if (inst._atkNow != null) inst._atkNow = Math.max(0, inst._atkNow + (f.atk || 0));
          }
          log(g, `${owner.name}「${m.name}」使本小回合已派出的友方随从 ${f.atk ? (f.atk > 0 ? '+' : '') + f.atk + ' 攻 ' : ''}${f.hp ? (f.hp > 0 ? '+' : '') + f.hp + ' 血' : ''}（本小回合有效，战后恢复）`);
          return;
        }
        for (const am of owner.minions || []) addStatMod(am, { tag: dur, atk: f.atk || 0, hp: f.hp || 0, source: m.uid, label: m.name });
        if (ctx.units && ctx.units[owner.id]) ctx.units[owner.id]._atkNow = Math.max(0, (ctx.units[owner.id]._atkNow || 0) + (f.atk || 0));
        log(g, `${owner.name}「${m.name}」使所有友军 ${f.atk ? (f.atk > 0 ? '+' : '') + f.atk + ' 攻 ' : ''}${f.hp ? (f.hp > 0 ? '+' : '') + f.hp + ' 血' : ''}（${dur === 'perm' ? '永久' : '本大回合'}）`);
        return;
      }
      case 'allEnemy': {
        const dur = f.dur === 'perm' ? 'perm' : (f.dur === 'round' ? 'round' : 'battle');
        opps.forEach(tid => {
          const tp = g.players[tid];
          for (const om of tp.minions || []) {
            if (dur === 'battle') continue;
            addStatMod(om, { tag: dur, atk: f.atk || 0, hp: f.hp || 0, source: m.uid });
          }
        });
        opps.forEach(tid => {
          const om = ctx.units[tid]; if (!om) return;
          if (dur === 'battle') { om._atkNow = Math.max(0, (om._atkNow || 0) + (f.atk || 0)); if (f.hp) om.hp = Math.max(1, om.hp + f.hp); }
          else om._atkNow = Math.max(0, (om._atkNow || 0) + (f.atk || 0));
        });
        log(g, `${owner.name}「${m.name}」使敌方随从 ${f.atk ? (f.atk > 0 ? '+' : '') + f.atk + ' 攻 ' : ''}${f.hp ? (f.hp > 0 ? '+' : '') + f.hp + ' 血' : ''}（${dur === 'battle' ? '本场' : dur === 'round' ? '本大回合' : '永久'}）`);
        return;
      }
      case 'baseSelfDmg': damageBase(g, owner, f.n, null, [], 0, m.name); return;
      case 'bothBase': {
        damageBase(g, owner, f.n, null, [], 0, m.name);
        opps.forEach(tid => damageBase(g, g.players[tid], f.n, null, [], 0, m.name));
        return;
      }
      case 'gainEnemyHp': {
        const src = oppUnits()[0];
        if (!src) return;
        addStatMod(m, { tag: 'perm', atk: 0, hp: Math.max(0, src.om.hp || 0), source: 'gainEnemyHp' });
        log(g, `${owner.name}「${m.name}」吸收「${src.om.name}」的生命：永久 +${src.om.hp || 0} 生命`);
        return;
      }
      case 'buffByEnemy': {
        const src = oppUnits()[0];
        if (!src) return;
        addStatMod(m, { tag: 'perm', atk: src.om.atk || 0, hp: src.om.hp || 0, source: 'buffByEnemy' });
        m._atkNow = (m._atkNow != null ? m._atkNow : m.atk) + (src.om.atk || 0);
        log(g, `${owner.name}「${m.name}」获得对手属性增益 +${src.om.atk || 0}/+${src.om.hp || 0}`);
        return;
      }
      case 'healByHp': {
        const src = oppUnits()[0];
        const n = Math.max(1, (m.hp || 0) + (src ? (src.om.hp || 0) : 0));
        healBase(owner, n);
        log(g, `${owner.name}「${m.name}」回复基地 ${n} 点生命`);
        return;
      }
      case 'healByCount': {
        let cnt = 0;
        if (f.by === 'element') cnt = (owner.minions || []).filter(x => x !== m && (x.tags || []).includes('元素材料')).length;
        else if (f.by === 'greenDragon') cnt = (owner.minions || []).filter(x => (x.name || '').includes('绿龙')).length;
        const n = (f.add || 0) + cnt + (f.n || 0);
        if (n > 0) { healBase(owner, n); log(g, `${owner.name}「${m.name}」回复基地 ${n} 点生命（计数 ${cnt}）`); }
        return;
      }
      case 'dmgByCount': {
        const srcName = ctx._spellCastName || m.name || '法术';
        const isBlack = f.by === 'blackDragon';
        let poolItems = [];
        if (f.by === 'egg') poolItems = (owner.minions || []).filter(x => x.name === '龙蛋');
        else if (isBlack) {
          // 手中黑龙牌：统计手牌中的黑龙系随从与法术（排除正在施放的本张法术自身），黑色巨龙同样计入
          const inSpells = (owner.spells || []).filter(x => x.uid !== ctx._spellUid && ((x.name || '').includes('黑龙') || (x.name || '').includes('黑色巨龙')));
          const inMinions = (owner.minions || []).filter(x => x.uid !== m.uid && ((x.name || '').includes('黑龙') || (x.name || '').includes('黑色巨龙')));
          poolItems = inMinions.concat(inSpells);
        }
        const cnt = poolItems.length + (f.add || 0) + (f.n || 0);
        log(g, `法术「${srcName}」计数：当前手中相关黑龙牌 ${poolItems.length} 张（${poolItems.map(x => x.name).join('、') || '无'}），造成 ${Math.max(0, cnt)} 点伤害`);
        if (cnt <= 0) return;
        // 文本「对一个随从造成…伤害」：单体伤害，优先选指定目标，否则打本战场攻击力最高的存活敌方随从
        let targetList = [];
        if (f.by === 'blackDragon') {
          const aliveOpp = oppUnits();
          if (!aliveOpp.length) { log(g, `「${srcName}」结算时本战场没有存活的敌方随从可攻击，效果落空（若随从已被提前击杀属正常结果）`); return; }
          const chosen = ctx._targetUnitUid ? aliveOpp.find(o => o.om.uid === ctx._targetUnitUid) : null;
          targetList = [chosen || aliveOpp.slice().sort((a, b) => (b.om._atkNow || 0) - (a.om._atkNow || 0))[0]];
        } else {
          targetList = oppUnits();
        }
        for (const { tid, om } of targetList) {
          const b = om.hp;
          om.hp -= cnt;
          noteDamage(g, { fp: owner.id, fn: srcName, tp: tid, tn: om.name, kind: 'unit', n: cnt });
          log(g, `法术「${srcName}」对 ${g.players[tid].name}「${om.name}」造成 ${cnt} 点伤害：生命 ${b}→${Math.max(0, om.hp)}（降低 ${Math.max(0, b - om.hp)} 点）`);
        }
        return;
      }
      case 'drawElement': {
        const pool = (window.CARDS || []).filter(c => !c.token && c.type === 'minion' && c.race === 'elemental' && (c.tags || []).includes('元素材料') && c.rarity === 'common');
        const list = pool.length ? pool : (window.CARDS || []).filter(c => !c.token && c.type === 'minion' && c.race === 'elemental');
        for (let i = 0; i < (f.n || 1); i++) {
          if (minionSlotCount(owner.minions) >= MINION_CAP) { owner.pendingCard = owner.pendingCard || makeInstance(pick(list)); continue; }
          const c = pick(list); if (!c) break;
          const inst = insertInstance(owner, makeMinion(c), 'minion');
          log(g, `${owner.name}「${m.name}」获得「${c.name}」（${RARITY_CN[c.rarity]}随从）`, owner.id);
        }
        return;
      }
      case 'eatAllyElement': {
        const pool = (owner.minions || []).filter(x => x !== m && (x.tags || []).includes('元素材料'));
        pool.slice(0, f.n || 2).forEach(x => {
          const ga = x.atk || 0, gh = x.hp || 0;
          consumeAllyMinion(g, owner, x);
          addStatMod(m, { tag: 'perm', atk: ga, hp: gh, source: 'eatElement', label: `吞噬「${x.name}」` });
          log(g, `${owner.name}「${m.name}」吞噬「${x.name}」：永久 +${ga}/+${gh}（当前 ${m.atk}/${m.maxHp}）`);
        });
        return;
      }
      case 'eatAlly': {
        // 手动投喂过的随从不再在战吼中擅自吃掉玩家其他卡（尊重玩家选好的搭配）
        if (m._manualFed) { log(g, `「${m.name}」由玩家手动投喂，本次不自动吞食其他随从`); return; }
        const cands = (owner.minions || []).filter(x => eatMatches(m, x, f));
        const x = cands[0];
        if (!x) { log(g, `「${m.name}」没有可吞噬的目标：需要手牌中有符合条件的其他龙族随从（当前筛选：${eatFilterText(f)}）`); return; }
        const gainA = x.atk || 0, gainH = x.hp || 0;
        consumeAllyMinion(g, owner, x);
        addStatMod(m, { tag: 'perm', atk: gainA, hp: gainH, source: 'eatAlly', label: `吞噬「${x.name}」` });
        if (m._atkNow != null) m._atkNow = Math.max(0, m._atkNow + gainA);
        log(g, `${owner.name}「${m.name}」吞噬「${x.name}」（攻血 ${gainA}/${gainH}）：永久 +${gainA}/+${gainH}，当前身材 ${m.atk}/${m.maxHp}`);
        return;
      }
      case 'absorbAllies': {
        const others = (owner.minions || []).filter(x => x !== m).slice().sort((a, b) => (a.atk || 0) - (b.atk || 0));
        others.slice(0, f.n || 2).forEach(x => {
          const ga = x.atk || 0, gh = x.hp || 0;
          consumeAllyMinion(g, owner, x);
          addStatMod(m, { tag: 'perm', atk: ga, hp: gh, source: 'absorb', label: `吞并「${x.name}」` });
          log(g, `${owner.name}「${m.name}」吞并「${x.name}」：永久 +${ga}/+${gh}（当前 ${m.atk}/${m.maxHp}）`);
        });
        return;
      }
      case 'refresh': {
        const list = (owner.minions || []).filter(x => g.duel && x.cdRound === g.duel.round).slice(0, f.n || 1);
        list.forEach(x => { x.cdRound = -99; log(g, `${owner.name} 刷新了「${x.name}」的冷却`); });
        if (!list.length) log(g, `${owner.name} 没有可刷新的随从`);
        return;
      }
      case 'refreshSpell': {
        const list = (owner.spells || []).filter(x => g.duel && x.cdRound === g.duel.round).slice(0, f.n || 1);
        list.forEach(x => { x.cdRound = -99; log(g, `${owner.name} 刷新了法术「${x.name}」的冷却`); });
        return;
      }
      case 'buffOtherAlly': {
        // 文本「选择一个其他战场友方随从」：优先选其他已部署战场的随从，且作为本小回合临时增益不永久残留
        const d = g.duel;
        let list = [];
        if (d && d.fields) {
          for (const fld of d.fields) {
            if (ctx.field && fld.id === ctx.field.id) continue;
            const pk = (d.picks[fld.id] || {})[owner.id];
            if (pk && pk.minion) { const inst = owner.minions.find(x => x.uid === pk.minion); if (inst) list.push(inst); }
          }
        }
        if (!list.length) list = (owner.minions || []).filter(x => x !== m);
        if (!list.length) { log(g, `「${m.name}」没有其他友方随从可加成`); return; }
        const tgt = list.slice().sort((a, b) => (b.atk || 0) - (a.atk || 0))[0];
        addStatMod(tgt, { tag: 'battle', atk: f.atk || 0, hp: f.hp || 0, source: m.uid, label: `${m.name} 属性加成` });
        if (tgt._atkNow != null) tgt._atkNow = Math.max(0, tgt._atkNow + (f.atk || 0));
        log(g, `${owner.name}「${m.name}」使「${tgt.name}」获得 +${f.atk || 0}/+${f.hp || 0}（本小回合有效）`);
        return;
      }
      case 'grantAllyDodge': {
        // 只给友方出战随从本场闪避，绝不改写场下随从的常驻 dodge 属性
        const d = g.duel;
        let buffed = 0;
        if (d && d.fields) {
          for (const fld of d.fields) {
            if (ctx.field && fld.id === ctx.field.id) continue;
            const pk = (d.picks[fld.id] || {})[owner.id];
            if (pk && pk.minion && pk.minion !== m.uid) {
              const inst = owner.minions.find(x => x.uid === pk.minion);
              if (inst) { inst._dodgeGranted = (inst._dodgeGranted || 0) + (f.n || 1); inst._dodgeLeft = (inst._dodgeLeft || 0) + (f.n || 1); buffed++; }
            }
          }
        }
        if (!buffed) { log(g, `「${m.name}」没有其他战场友方随从可获得闪避`); return; }
        log(g, `「${m.name}」使其他 ${buffed} 个战场友方随从获得本场闪避 ${f.n || 1} 次（战后失效）`);
        return;
      }
      case 'nextFieldBuff': {
        owner.nextFieldAtk = owner.nextFieldAtk || {};
        owner.nextFieldAtk[ctx.field.id] = { atk: f.atk || 0, hp: f.hp || 0, forNotUid: m.uid };
        log(g, `战场 ${ctx.field.id} 的下一个友方随从将获得永久 +${f.atk || 0}/+${f.hp || 0}`);
        return;
      }
      case 'growUp': {
        if (!m._grewUp && !m._unconfused && owner.gold >= (f.gold || 0)) {
          owner.gold -= (f.gold || 0);
          m._grewUp = true; m._unconfused = true;
          addStatMod(m, { tag: 'perm', atk: f.atk || 0, hp: f.hp || 0, source: 'growUp', label: '龙王子投金长大' });
          if (m._atkNow != null) m._atkNow = Math.max(0, m._atkNow + (f.atk || 0));
          markGrownText(m, '（已长大）');
          log(g, `${owner.name}「${m.name}」花费 ${f.gold || 0} 金长大：永久 +${f.atk || 0}/+${f.hp || 0}，当前身材 ${m.atk}/${m.maxHp}`);
        } else if (!m._grewUp && !m._unconfused) {
          log(g, `「${m.name}」尚未长大：需要 ${f.gold || 0} 金（当前金币 ${owner.gold}），可在备战/决斗派遣前点击「投 ${f.gold || 0} 金进化」，或获胜 1 次自动长大`);
        }
        return;
      }
      case 'growUpWin': {
        if (!m._grewUp && (m.wins || 0) >= 1 && !m._grewUpWin) {
          m._grewUpWin = true; m._grewUp = true; m._unconfused = true;
          addStatMod(m, { tag: 'perm', atk: f.atk || 0, hp: f.hp || 0, source: 'growUp', label: '首胜长大' });
          if (m._atkNow != null) m._atkNow = Math.max(0, m._atkNow + (f.atk || 0));
          markGrownText(m, '（已长大）');
          log(g, `「${m.name}」获得首胜后长大：永久 +${f.atk || 0}/+${f.hp || 0}，当前身材 ${m.atk}/${m.maxHp}`);
        }
        return;
      }
      case 'unconfuse': {
        if (m._unconfused) return;
        if (f.gold && owner.gold < f.gold) {
          log(g, `「${m.name}」仍处迷惘：投入 ${f.gold} 金可立即清醒（当前金币 ${owner.gold}），或获胜 1 次免费解除`);
          return;
        }
        if (f.gold) owner.gold -= f.gold;
        m._unconfused = true; m._grewUp = true;
        addStatMod(m, { tag: 'perm', atk: f.atk || 1, hp: 0, source: 'unconfuse', label: '解除迷惘' });
        if (m._atkNow != null) m._atkNow = Math.max(0, m._atkNow + (f.atk || 1));
        markGrownText(m, '（已不再迷惘）');
        log(g, `${owner.name}「${m.name}」解除迷惘：攻击力 +${f.atk || 1}，当前身材 ${m.atk}/${m.maxHp}（不再迷惘，本场及以后攻击恢复正常）`);
        return;
      }
      case 'clearTanks': {
        const others = (owner.minions || []).filter(x => x !== m && (x.name || '').includes('坦克'));
        others.forEach(x => { const i = owner.minions.indexOf(x); if (i >= 0) owner.minions.splice(i, 1); });
        g._banned = g._banned || [];
        if (!g._banned.includes('坦克')) g._banned.push('坦克');
        log(g, `${owner.name} 弃置了其他坦克 ${others.length} 张，并清空卡池中的坦克`);
        return;
      }
      case 'clearLimbsDraw': {
        const limbs = (owner.minions || []).filter(x => /残破的|腐朽的/.test(x.name || ''));
        limbs.forEach(x => { const i = owner.minions.indexOf(x); if (i >= 0) owner.minions.splice(i, 1); });
        g._banned = g._banned || [];
        if (!g._banned.includes('残破的')) g._banned.push('残破的');
        if (!g._banned.includes('腐朽的')) g._banned.push('腐朽的');
        log(g, `${owner.name} 丢弃所有残肢 ${limbs.length} 张，并清空卡池残肢`);
        drawByKind(g, owner, f.n || 5, '随从');
        return;
      }
      case 'grantRevive': { m.revive = true; log(g, `「${m.name}」获得复活（${m.race === 'undead' ? '亡灵满血复活' : '首次阵亡以 ' + reviveHpFor(m) + ' 点生命复活'}）`); return; }
      case 'degradeUnlessPay': {
        if (owner.gold >= (f.gold || 0)) {
          owner.gold -= (f.gold || 0);
          log(g, `${owner.name} 花费 ${f.gold || 0} 金币阻止「${m.name}」退化`);
        } else {
          addStatMod(m, { tag: 'perm', atk: f.atk || 0, hp: f.hp || 0, source: 'degrade' });
          m._atkNow = Math.max(0, (m._atkNow != null ? m._atkNow : m.atk) + (f.atk || 0));
          log(g, `「${m.name}」退化：永久 ${f.atk || 0}/${f.hp || 0}`);
        }
        return;
      }
      case 'exchangeElement': {
        const list = (owner.minions || []).filter(x => (x.tags || []).includes('元素材料'));
        if (!list.length) return;
        const x = pick(list);
        const pool = (window.CARDS || []).filter(c => !c.token && c.type === 'minion' && c.race === 'elemental' && (c.tags || []).includes('元素材料') && c.id !== x.cardId);
        if (!pool.length) return;
        const nc = pick(pool);
        const oldName = x.name;
        x.cardId = nc.id; x.name = nc.name; x.atk = nc.atk; x.hp = nc.maxHp = nc.hp; x.rarity = nc.rarity; x.text = nc.text; x.fx = (nc.fx || []).map(f => ({ ...f })); x.kw = (nc.kw || []).slice(); x.tags = (nc.tags || []).slice();
        log(g, `${owner.name} 将元素材料「${oldName}」置换为「${nc.name}」`);
        return;
      }
      case 'buildTower': {
        owner.towerBuild = (owner.towerBuild || 0) + 1;
        const need = f.times || 3;
        if (owner.towerBuild >= need) {
          owner.towerBuild = 0;
          const towers = (window.CARDS || []).filter(c => !c.token && (c.tags || []).includes('防御塔') && c.type === 'minion');
          if (towers.length && minionSlotCount(owner.minions) < MINION_CAP) {
            const tc = pick(towers);
            owner.minions.push(makeMinion(tc));
            log(g, `${owner.name} 建造完成，获得防御塔「${tc.name}」`);
          }
        } else log(g, `${owner.name} 建造防御塔进度 ${owner.towerBuild}/${need}`);
        return;
      }
      case 'forgeEquip': {
        const roll = R() * 100;
        const rarity = roll <= 70 ? 'common' : 'rare';
        const pool = (window.CARDS || []).filter(c => !c.token && c.type === 'equip' && c.rarity === rarity);
        if (!pool.length) return;
        const ec = pick(pool);
        owner.equips.push(makeEquip(ec));
        log(g, `${owner.name} 锻造装备：获得「${ec.name}」（${RARITY_CN[rarity]}）`, owner.id);
        return;
      }
      case 'stealOnWinMark': m._stealOnWin = (m._stealOnWin || 0) + (f.n || 1); log(g, `「${m.name}」本场获胜或打平将抢夺 ${f.n || 1} 金币`); return;
      case 'winBonusMark': m._winBonusBase = (m._winBonusBase || 0) + (f.n || 0); log(g, `「${m.name}」本场获胜时额外造成 ${f.n || 0} 点基地伤害`); return;
      case 'preserveRound': owner._preserveRound = g.duel ? g.duel.round : 1; log(g, `${owner.name} 的随从本回合阵亡将返回手牌`); return;
      case 'perRoundGold': {
        const n = f.n || 1, big = Math.max(1, f.big || 3);
        owner.perRoundGoldList = Array.isArray(owner.perRoundGoldList) ? owner.perRoundGoldList : [];
        owner.perRoundGoldList.push({ src: f.label || '持续金币效果', n, leftBig: big - 1, big });
        syncPerRoundTotals(owner);
        // 施放时立即给第 1 次收益（计入第 1 个大回合），后续 big-1 个大回合开始时再触发，共持续 big 个大回合
        const gb = owner.gold;
        owner.gold += n;
        log(g, `${owner.name} 持续法术「${f.label || '每大回合金币'}」生效：立即金币 +${n}（${gb}→${owner.gold}），之后每大回合开始再 +${n}（还可触发 ${big - 1} 次，共持续 ${big} 个大回合）`);
        return;
      }
      case 'fieldDrain': {
        opps.forEach(tid => { const tp = g.players[tid]; for (const om of tp.minions || []) addStatMod(om, { tag: 'round', atk: -(f.atk || 1), hp: -(f.hp || 1), source: 'drain' }); });
        log(g, `${owner.name} 的持续效果：敌方随从每个大回合 -${f.atk || 1}/-${f.hp || 1}`);
        return;
      }
      case 'forceRedeploy': {
        // #31 梦境缠绕：敌方必须重新派遣一个随从，不能是当前派遣的随从（由该敌方玩家在可替换随从中选择；无可用替换时保留原随从）
        const targets = ctx.fieldPlayers.filter(tid => tid !== owner.id && ctx.units[tid]);
        if (!targets.length) { log(g, `${owner.name} 的「${fxName}」没有可迫使重新派遣的敌方随从`); return; }
        for (const tid of targets) {
          const p = g.players[tid];
          const oldM = ctx.units[tid];
          const pk = (g.duel && g.duel.picks && g.duel.picks[ctx.field.id]) ? (g.duel.picks[ctx.field.id][tid] || {}) : {};
          const usedElsewhere = new Set();
          if (g.duel && g.duel.picks) {
            for (const fid of Object.keys(g.duel.picks)) {
              if (fid === ctx.field.id) continue;
              const opk = g.duel.picks[fid] && g.duel.picks[fid][tid];
              if (opk && opk.minion) usedElsewhere.add(opk.minion);
            }
          }
          const cands = (p.minions || []).filter(c =>
            c.uid !== pk.minion && c.uid !== oldM.uid && !usedElsewhere.has(c.uid) && minionUsable(g, tid, c)
          );
          if (!cands.length) {
            log(g, `「${fxName}」命中 ${p.name}：但没有其它未冷却、未派遣的随从可替换，「${oldM.name}」只能继续留在战场 ${ctx.field.id}`);
            continue;
          }
          const list = cands.map(c => ({ label: `重新派遣「${c.name}」（${RARITY_CN[c.rarity] || ''}，${c.atk}/${c.maxHp}）` }));
          log(g, `「${fxName}」迫使 ${p.name} 重新派遣战场 ${ctx.field.id} 的随从（原随从「${oldM.name}」不能继续派遣），等待其选择新随从`);
          const pickIdx = pickDynamicOption(g, ctx, p, (m && m.cardId) || 'x396', (m && m.name) || '梦境缠绕', list);
          const newM = cands[Math.max(0, pickIdx)] || cands[0];
          // 旧随从本场下场：清理本场临时状态并回满，不进入冷却（未实际参战）
          for (const md of (oldM.mods || []).filter(x => x.tag === 'battle').map(x => x.id)) removeStatMod(oldM, md);
          oldM.hp = oldM.maxHp;
          delete oldM._atkNow;
          // 更新派遣记录与在场单位，重新装配新随从并同步被动/装备标志
          if (g.duel.picks[ctx.field.id] && g.duel.picks[ctx.field.id][tid]) g.duel.picks[ctx.field.id][tid].minion = newM.uid;
          ctx.units[tid] = newM;
          newM._owner = tid;
          newM.mods = (newM.mods || []).filter(x => x.tag !== 'battle');
          recomputeStats(newM);
          newM.hp = newM.maxHp;
          prepareUnit(g, newM, p, ctx.fieldPlayers.filter(x => x !== tid).map(x => g.players[x]), ctx.field);
          armUnit(g, newM, ctx);
          newM.hp = newM.maxHp;
          if (ctx.initUnits) ctx.initUnits[tid] = { name: newM.name, hp: newM.hp, maxHp: newM.maxHp, atk: newM._atkNow != null ? newM._atkNow : newM.atk };
          log(g, `<b>${p.name} 被迫重新派遣：战场 ${ctx.field.id} 的「${oldM.name}」下场，换上「${newM.name}」（${newM.atk}/${newM.maxHp}）</b>`);
        }
        return;
      }
      case 'baseDef': owner.baseDef = (owner.baseDef || 0) + (f.n || 1); log(g, `${owner.name} 基地防御永久 +${f.n || 1}`); return;
      case 'baseCapRound': owner._baseCapRound = (g.duel ? g.duel.round : 1); owner._baseCapN = f.n || 5; log(g, `${owner.name} 本大回合基地单次受伤上限 ${f.n || 5}`); return;
      case 'baseReflectRound': owner._baseReflectRound = g.duel ? g.duel.round : 1; log(g, `${owner.name} 本大回合基地受伤时敌方同量受伤`); return;
      case 'spellDmgPerm': owner.spellDmg = (owner.spellDmg || 0) + (f.n || 1); log(g, `${owner.name} 永久获得法术伤害 +${f.n || 1}`); return;
      // 持续触发法术：登记战场光环（每场结算持续生效）
      case 'fieldAura': {
        const cur = ctx.field ? ctx.field.id : null;
        if (!cur) { log(g, `「${f.label || m.name}」需要在具体战场中施放才能登记战区持续光环`); return; }
        const kind = f.kind || 'prob';
        const subRounds = Math.max(1, (g.cfg && g.cfg.subRounds) || 4);
        const big = Math.max(1, f.big || 2);
        const leftSubs = f.subs ? f.subs : big * subRounds;
        owner.fieldAuras = owner.fieldAuras || [];
        // 同来源同名光环重复施放时刷新剩余时长（取较长者），不无限叠层刷爆数值
        const exist = kind !== 'summonDragon' ? owner.fieldAuras.find(x => x.kind === kind && x.fieldId === cur && x.src === (f.label || m.name)) : null;
        if (exist) { exist.leftSubs = Math.max(exist.leftSubs || 0, leftSubs); exist.atk = f.atk || 0; exist.hp = f.hp || 0; exist.n = f.n || 0; }
        else owner.fieldAuras.push({ kind, fieldId: cur, atk: f.atk || 0, hp: f.hp || 0, n: f.n || 0, src: f.label || m.name, leftSubs, totalSubs: leftSubs, big });
        log(g, `战场 ${cur} 持续光环「${f.label || m.name}」已生效：持续 ${big} 个大回合（约 ${leftSubs} 小回合）`);
        if (kind === 'prob') {
          g._probBonus = (g._probBonus || 0) + (f.n || 0); ctx.probBonus = (ctx.probBonus || 0) + (f.n || 0);
          log(g, `「${f.label || m.name}」本次施放立即生效：战场 ${cur} 所有触发概率 +${Math.round((f.n || 0) * 100)}%（后续小回合进入该战区时也会持续生效）`);
        } else if (kind === 'spellDmg') {
          ctx.spellDmgBonus = (ctx.spellDmgBonus || 0) + (f.n || 0);
          log(g, `「${f.label || m.name}」本次施放立即生效：战场 ${cur} 所有法术伤害 +${f.n || 0}（后续小回合持续生效）`);
        } else if (kind === 'allyBuff') {
          const mu = ctx.units[owner.id];
          if (mu && mu.hp > 0) {
            const a0 = mu._atkNow || 0, h0 = mu.hp;
            mu._atkNow = Math.max(0, a0 + (f.atk || 0));
            mu.hp = Math.max(1, mu.hp + (f.hp || 0));
            log(g, `「${f.label || m.name}」立即强化本战区「${mu.name}」：本场攻击 ${a0}→${mu._atkNow}（+${f.atk || 0}），生命 ${h0}→${mu.hp}（+${f.hp || 0}）`);
          } else {
            log(g, `「${f.label || m.name}」已挂在战场 ${cur}：本小回合你没有存活随从在该战区，光环将从下个小回合进入该战区的友方随从起持续生效`);
          }
        } else if (kind === 'drain') {
          const hits = [];
          oppUnits().forEach(({ tid, om }) => {
            const a0 = om._atkNow || 0, h0 = om.hp;
            om._atkNow = Math.max(0, a0 - (f.atk || 1));
            bumpBattleMaxHp(om, -(f.hp || 1));
            om.hp = Math.max(1, Math.min(om.maxHp, om.hp - (f.hp || 1)));
            hits.push(`${g.players[tid].name}「${om.name}」攻 ${a0}→${om._atkNow}、生命 ${h0}→${om.hp}`);
          });
          log(g, `「${f.label || m.name}」本次施放立即削弱该战区敌方随从：${hits.join('；') || '本小回合敌方暂无存活随从'}`);
        } else if (kind === 'summonDragon') {
          log(g, `「${f.label || m.name}」传送门已开启：每个大回合战场 ${cur} 首次结算时会再召唤一只巨龙发起攻击`);
        }
        return;
      }
      // 持续触发：施放时立即回复一次，之后每大回合开始回复（有明确剩余大回合数，到期自动消失）
      case 'perRoundHeal': {
        const n = f.n || 1, big = Math.max(1, f.big || 3);
        owner.perRoundHealList = Array.isArray(owner.perRoundHealList) ? owner.perRoundHealList : [];
        owner.perRoundHealList.push({ src: f.label || '持续回复效果', n, leftBig: big - 1, big });
        syncPerRoundTotals(owner);
        const b = owner.hp;
        healBase(owner, n);
        log(g, `${owner.name} 持续法术「${f.label || '持续回复'}」生效：立即基地生命 +${n}（${b}→${owner.hp}），之后每大回合开始再 +${n}（还可触发 ${big - 1} 次，共持续 ${big} 个大回合）`);
        return;
      }
      // 不稳定的恶魔：50% 获得 +a/+h，否则 -a/-h（本场）
      case 'coinBuff': {
        const win = R() < (f.p == null ? 0.5 : f.p) + (g._probBonus || 0);
        const da = win ? (f.atk || 2) : -(f.atk || 2);
        const dh = win ? (f.hp || 2) : -(f.hp || 2);
        const mu = ctx.units[owner.id] || m;
        if (mu) {
          if (mu._atkNow == null) mu._atkNow = mu.atk || 0;
          const a0 = mu._atkNow, h0 = mu.hp;
          mu._atkNow = Math.max(0, mu._atkNow + da);
          mu.hp = Math.max(1, Math.min(mu.maxHp || mu.hp, (mu.hp || 1) + dh));
          log(g, `${owner.name}「${m.name}」判定${win ? '成功' : '失败'}：本场攻击 ${a0}→${mu._atkNow}，生命 ${h0}→${mu.hp}`);
        }
        return;
      }
      case 'fieldProb': ctx.probBonus = (ctx.probBonus || 0) + (f.n || 0); g._probBonus = ctx.probBonus; log(g, `本战场所有概率触发 +${Math.round((f.n || 0) * 100)}%`); return;
      case 'fieldSpellDmg': ctx.spellDmgBonus = (ctx.spellDmgBonus || 0) + (f.n || 0); log(g, `本战场所有法术伤害 +${f.n || 0}`); return;
      case 'fieldAllyBuff': {
        const mu = ctx.units[owner.id] || m;
        mu._atkNow = (mu._atkNow || 0) + (f.atk || 0); mu.hp = (mu.hp || 1) + (f.hp || 0);
        log(g, `${owner.name} 本战场友方随从攻击 +${f.atk || 0}、生命 +${f.hp || 0}`);
        return;
      }
      case 'setEnemyAtk': {
        oppUnits().forEach(({ tid, om }) => {
          const cur = om._atkNow != null ? om._atkNow : om.atk;
          addStatMod(om, { tag: 'perm', atk: (f.n || 0) - (om.atk || 0), hp: 0, source: 'setAtk', label: m.name + ' 攻击力修正' });
          om._atkNow = f.n || 0;
          log(g, `${owner.name} 将 ${g.players[tid].name}「${om.name}」攻击力永久修正为 ${f.n || 0}`);
        });
        return;
      }
      case 'setBaseHp': {
        const tgt = f.who === 'enemy' ? opps.map(t => g.players[t]).find(pl => pl && pl.alive) : owner;
        if (!tgt) return;
        tgt.hp = f.n;
        log(g, `${owner.name} 将 ${tgt.name} 的基地生命变为 ${f.n}`);
        return;
      }
      case 'allEnemyDmg': {
        opps.forEach(tid => {
          const om = ctx.units[tid];
          if (om && om.hp > 0) {
            om.hp -= (f.n || 1);
            noteDamage(g, { fp: owner.id, fn: m.name, tp: tid, tn: om.name, kind: 'unit', n: f.n || 1 });
            log(g, `${owner.name}「${m.name}」对 ${g.players[tid].name}「${om.name}」造成 ${f.n || 1} 点伤害`);
          }
        });
        return;
      }
      case 'dmgOtherField': {
        const n = f.by === 'atk' ? (m._atkNow != null ? m._atkNow : (m.atk || 0)) : (f.n || 0);
        if (n <= 0 || !g.duel || !ctx.field) return;
        const curField = ctx.field.id;
        let tgt = null, tpid = null;
        for (const f2 of g.duel.fields) {
          if (f2.id === curField) continue;
          const picks = (g.duel.picks && g.duel.picks[f2.id]) || {};
          for (const pid2 of f2.players) {
            if (pid2 === owner.id || !g.players[pid2] || !g.players[pid2].alive) continue;
            const pk = picks[pid2]; if (!pk || !pk.minion) continue;
            const om = g.players[pid2].minions.find(x => x.uid === pk.minion);
            if (om) { tgt = om; tpid = pid2; break; }
          }
          if (tgt) break;
        }
        if (!tgt) {
          const eu = oppUnits()[0];
          if (eu) { eu.om.hp -= n; noteDamage(g, { fp: owner.id, fn: m.name, tp: eu.tid, tn: eu.om.name, kind: 'unit', n }); log(g, `${owner.name}「${m.name}」对 ${g.players[eu.tid].name}「${eu.om.name}」造成 ${n} 点伤害`); }
          return;
        }
        tgt.hp = Math.max(0, tgt.hp - n); tgt._carryHp = tgt.hp;
        noteDamage(g, { fp: owner.id, fn: m.name, tp: tpid, tn: tgt.name, kind: 'unit', n });
        log(g, `${owner.name}「${m.name}」对另一战场的 ${g.players[tpid].name}「${tgt.name}」造成 ${n} 点伤害`);
        return;
      }
      case 'rollPick': {
        const opts = f.options || [];
        if (!opts.length) return;
        for (let k = 0; k < (f.times || 1); k++) {
          const opt = opts[Math.floor(R() * opts.length) % opts.length];
          applyUnitFx(g, m, owner, Object.assign({ trigger: f.trigger, cond: null }, opt), ctx);
        }
        return;
      }
      case 'equipGrow': {
        addStatMod(m, { tag: 'perm', atk: f.atk || 0, hp: f.hp || 0, source: 'equipGrow' });
        m._atkNow = Math.max(0, (m._atkNow != null ? m._atkNow : m.atk) + (f.atk || 0));
        log(g, `装备使「${m.name}」永久 +${f.atk || 0}/+${f.hp || 0}`);
        return;
      }
      case 'equipAtkRoll': {
        if (R() < (f.p || 1)) {
          m._atkNow = (m._atkNow || 0) + (f.n || 0);
          log(g, `装备触发：${Math.round((f.p || 1) * 100)}% 概率「${m.name}」攻击力 +${f.n || 0}（本场）`);
        } else log(g, `装备的 ${Math.round((f.p || 1) * 100)}% 概率加成未触发`);
        return;
      }
      case 'enemyStat': {
        const dur = f.dur === 'perm' ? 'perm' : (f.dur === 'round' ? 'round' : 'battle');
        oppUnits().forEach(({ om }) => { addStatMod(om, { tag: dur, atk: f.atk || 0, hp: f.hp || 0, source: 'enemyStat', label: m.name }); if (f.atk) om._atkNow = Math.max(0, (om._atkNow || 0) + (f.atk || 0)); });
        log(g, `${owner.name}「${m.name}」使敌方随从 ${f.atk || 0}/${f.hp || 0}`);
        return;
      }
      case 'totalNullify': {
        const cur = ctx.field ? ctx.field.id : null;
        opps.forEach(tid => {
          const pk = g.duel && g.duel.picks && cur != null ? g.duel.picks[cur][tid] : null;
          if (pk && pk.spell) { pk.spell = null; delete pk.spellMode; }
        });
        ctx._equipFlagRestore = ctx._equipFlagRestore || [];
        Object.values(ctx.units).forEach(u => {
          if (u && u !== m) {
            u._silenced = true;
            // 装备只是本场失效，绝不能销毁装备卡或把属性永久抹掉：剥离属性层并登记场末恢复
            const eqMods = (u.mods || []).filter(x => x.tag === 'equip' || String(x.id || '').startsWith('eq:'));
            if (eqMods.length || (u.equips && u.equips.length)) {
              ctx._disarmRestore = ctx._disarmRestore || [];
              const rec = { m: u, mods: eqMods.map(x => Object.assign({}, x)) };
              ctx._disarmRestore.push(rec);
              for (const md of eqMods) removeStatMod(u, md.id);
              let defLost = 0;
              for (const e of u.equips || []) { const ec = cardDefOf(e.cardId); defLost += ec.defense || 0; for (const ef of e.fx || []) if (ef.op === 'defense') defLost += ef.n || 0; }
              if (u._defense && defLost) { const cut = Math.min(u._defense, defLost); u._defense -= cut; ctx._equipFlagRestore.push({ u, def: cut }); }
            }
            u._disarmed = true;
          }
        });
        log(g, `${owner.name}「${m.name}」荣耀决斗：本场双方随从效果、法术与装备失效（战后恢复）`);
        return;
      }
      case 'copyEnemySpell': {
        if ((ctx._copyDepth || 0) > 2) return;
        const cur = ctx.field ? ctx.field.id : null;
        for (const tid of opps) {
          const pk = g.duel && g.duel.picks && cur != null ? g.duel.picks[cur][tid] : null;
          if (!pk || !pk.spell) continue;
          const es = g.players[tid].spells.find(x => x.uid === pk.spell);
          if (!es) continue;
          log(g, `${owner.name}「${m.name}」复制并释放了 ${g.players[tid].name} 的法术「${es.name}」`);
          ctx._copyDepth = (ctx._copyDepth || 0) + 1;
          ctx._spellMode = true;
          runSpell(g, es, owner, ctx, 0);
          ctx._spellMode = false;
          ctx._copyDepth--;
          return;
        }
        log(g, `${owner.name}「${m.name}」没有可复制的敌方法术`);
        return;
      }
      case 'summonCopy': {
        const mu = ctx.units[owner.id] || m;
        const ratio = f.ratio || 0.5;
        const atk = Math.max(1, Math.floor((mu._atkNow != null ? mu._atkNow : (mu.atk || 1)) * ratio));
        const hp = Math.max(1, Math.floor((mu.hp || 1) * ratio));
        summonToken(g, owner, mu.name + '（分身）', ctx, { atk, hp });
        return;
      }
      case 'swapUnits': {
        const tid = opps.find(t => ctx.units[t] && ctx.units[t].hp > 0);
        if (tid == null) return;
        // 按 uid 找到两只随从当前实际所在的随从栏（避免同场多次交换后 ctx.units 指向旧归属导致重复入栏）
        let im = null, imHolder = null, em = null, emHolder = null;
        for (const p of g.players) {
          for (const x of p.minions || []) {
            if (x.uid === m.uid && !im) { im = x; imHolder = p; }
            if (ctx.units[tid] && x.uid === ctx.units[tid].uid && !em) { em = x; emHolder = p; }
          }
        }
        if (!im || !em || im === em || imHolder === emHolder) return;
        imHolder.minions.splice(imHolder.minions.indexOf(im), 1); im.cdRound = -99;
        emHolder.minions.splice(emHolder.minions.indexOf(em), 1); em.cdRound = -99;
        emHolder.minions.push(im); imHolder.minions.push(em);
        log(g, `${imHolder.name}「${im.name}」与 ${emHolder.name}「${em.name}」交换控制权`);
        return;
      }
      case 'reviveLastAlly': {
        const cands = (owner.minions || []).filter(x => x !== m && g.duel && x.cdRound === g.duel.round && (!f.race || (cardDefOf(x.cardId).race === f.race)));
        const x = cands[0];
        if (x) { x.cdRound = -99; x.hp = reviveHpFor(x); log(g, `「${m.name}」以自身阵亡为代价，复活了亡者「${x.name}」（${x.race === 'undead' ? '满血复活' : '以 ' + x.hp + ' 点生命复活'}）`); }
        return;
      }
      case 'randomDragonSummon': {
        const r = R();
        const rarity = r < 0.4 ? 'common' : r < 0.7 ? 'rare' : r < 0.9 ? 'epic' : r < 0.99 ? 'legend' : 'mythic';
        const pool = (window.CARDS || []).filter(c => !c.token && c.type === 'minion' && c.race === 'dragon' && c.rarity === rarity);
        if (!pool.length) return;
        const c = pick(pool);
        summonToken(g, owner, c.name, ctx, { atk: c.atk, hp: c.hp });
        return;
      }
      case 'firstRoundDodgeP': owner._firstRoundDodgeP = f.p || 0.5; log(g, `${owner.name} 本大回合敌方攻击有 ${Math.round((f.p || 0.5) * 100)}% 被闪避`); return;
      case 'grantFirstDodgeP': { const tu = ctx.units[owner.id]; if (tu) { tu._firstDodgeP = f.p || 0.3; log(g, `「${tu.name}」首次被攻击将有 ${Math.round((f.p || 0.3) * 100)}% 闪避`); } return; }
      case 'grantRage': { const tu = ctx.units[owner.id]; if (tu) { tu._rage = { atk: f.atk || 2, hp: f.hp || 2 }; log(g, `「${tu.name}」受伤未阵亡将永久 +${f.atk || 2}/+${f.hp || 2}`); } return; }
      case 'freezeNextField': {
        g._freezeNext = g._freezeNext || {};
        g._freezeNext[ctx.field.id] = { until: (g.duel ? g.duel.round : 1) + 1, pids: opps.slice() };
        log(g, `战场 ${ctx.field.id}：${opps.map(t => g.players[t].name).join('、')} 下回合将被冻结，无法攻击`);
        return;
      }
      case 'moveNextRound': owner._nextRoundSpell = owner._nextRoundSpell || []; owner._nextRoundSpell.push({ field: ctx.field.id, fx: f.fx || [] }); return;
      case 'controlIfHp': {
        const cands = oppUnits().filter(o => (o.om.hp || 0) === (f.n || 5));
        if (!cands.length) { log(g, `${owner.name}「${m.name}」未找到生命值为 ${f.n || 5} 的敌方随从`); return; }
        const o = cands[0];
        o.om.hp = 0;
        log(g, `${owner.name}「${m.name}」控制了 ${g.players[o.tid].name} 的「${o.om.name}」（生命值 = ${f.n || 5}）`);
        summonToken(g, owner, o.om.name + '（被控制）', ctx, { atk: o.om.atk || 0, hp: 1 });
        return;
      }
      case 'explode': {
        for (let k = 0; k < (f.times || 1); k++) {
          const o = oppUnits().find(x => x.om.hp > 0);
          if (!o) break;
          o.om.hp -= (f.dmg || 2);
          noteDamage(g, { fp: owner.id, fn: fxName, tp: o.tid, tn: o.om.name, kind: 'unit', n: f.dmg || 2 });
          log(g, `${owner.name}「${m.name}」爆炸（第 ${k + 1} 次）对「${o.om.name}」造成 ${f.dmg || 2} 点伤害`);
          if (o.om.hp <= 0) {
            damageBase(g, g.players[o.tid], f.dmg || 2, owner, [], 0, m.name + '（爆炸余波）');
          }
        }
        return;
      }
      case 'healBoost': owner.healBoost = (owner.healBoost || 0) + (f.n || 1); log(g, `${owner.name}「${m.name}」使己方所有回复效果 +${f.n || 1}`); return;
      case 'evolveIfAtkSet': {
        const have = new Set((owner.minions || []).map(x => x.atk || 0));
        let all = true;
        for (let i = 1; i <= (f.n || 6); i++) if (!have.has(i)) { all = false; break; }
        if (!all) { log(g, `${owner.name}「${m.name}」的进化条件未满足（需要攻击力 1~${f.n || 6} 的随从）`); return; }
        const target = (window.CARDS || []).find(x => x.name === f.to);
        if (!target) return;
        // #30 统一换形态函数：同步被动静态、choices、_atkNow 等，新形态战吼由 runBattlecry 的外层循环立即补触发
        transformMinionToCard(g, m, target, { inBattle: true, owner, field: ctx.field, ctx });
        return;
      }
      case 'gainByEnemyGold': {
        const eg = Math.max(0, ...opps.map(tid => (g.players[tid] && g.players[tid].gold) || 0));
        const n = Math.min(eg, 20);
        if (n <= 0) return;
        const da = Math.floor(n / 2), dh = n - da;
        addStatMod(m, { tag: 'perm', atk: da, hp: dh, source: 'enemyGold' });
        m._atkNow = (m._atkNow != null ? m._atkNow : m.atk) + da;
        log(g, `${owner.name}「${m.name}」按敌方 ${n} 金币永久分配属性 +${da}/+${dh}`);
        return;
      }
      case 'buffThenDebuff': {
        m._atkNow = Math.max(0, (m._atkNow != null ? m._atkNow : m.atk) + (f.atk || 0));
        m.hp = Math.max(1, (m.hp || 1) + (f.hp || 0));
        addStatMod(m, { tag: 'perm', atk: f.da || 0, hp: f.dh || 0, source: 'buffThenDebuff' });
        log(g, `「${m.name}」本场 +${f.atk || 0}/+${f.hp || 0}，之后永久 ${f.da || 0}/${f.dh || 0}`);
        return;
      }
      case 'anySpellDmg': return;
      case 'dmgKillGold': {
        const o = oppUnits()[0];
        if (!o) return;
        o.om.hp -= (f.n || 1);
        noteDamage(g, { fp: owner.id, fn: fxName, tp: o.tid, tn: o.om.name, kind: 'unit', n: f.n || 1 });
        log(g, `${owner.name}「${m.name}」对「${o.om.name}」造成 ${f.n || 1} 点伤害`);
        if (o.om.hp <= 0) { owner.gold += (f.gold || 0); log(g, `${owner.name} 击杀触发：金币 +${f.gold || 0}`); }
        return;
      }

      default:
        return;
    }
    } finally {
      if (ev) {
        ev.res = (Array.isArray(g._fieldLogSink) ? g._fieldLogSink.slice(logStart) : []).map(s => String(s));
        if (FX_OP_ENEMY.has(f.op)) ev.tps = opps.slice();
        else if (FX_OP_ALL.has(f.op)) ev.tps = (ctx.fieldPlayers || []).slice();
        else ev.tps = [owner.id];
        // 伤害类效果已由随后的伤害事件呈现（同场后续 unit/base 事件），不重复记一条结果事件
        if (tl && fxTagOf(f.op) === 'dmg') {
          const idx = tl.indexOf(ev);
          if (idx >= 0 && tl.slice(idx + 1).some(x => x.kind === 'unit' || x.kind === 'base')) ev.skip = true;
        }
      }
    }
  }

  // 战斗结束触发：获胜者触发 onWin；其他人触发 onLose（平局时代替触发 onLose/onDraw）；所有人触发 onEnd
  // 另外结算：法术挂在此战场的延时触发（ctx.extraTriggers，如暴风雪 onLose）与装备的战后/损坏触发
  function runFieldEndTriggers(g, ctx, winner) {
    const extra = ctx.extraTriggers || {};
    for (const pid of ctx.fieldPlayers) {
      const m = ctx.units[pid];
      const owner = g.players[pid];
      if (!owner) continue;   // #34 参战名单已在场开始时冻结，玩家即使本场被淘汰，战后触发与抽卡等照常结算
      const trigs = ['onEnd'];
      if (winner === pid) trigs.push('onWin');
      else if (winner === null) { trigs.push('onLose'); trigs.push('onDraw'); }
      else trigs.push('onLose');
      const trigCN = t => t === 'onWin' ? '获胜' : t === 'onEnd' ? '战后' : t === 'onDraw' ? '平局' : '战败';
      if (m && !m._silenced) {
        if (m.hp <= 0) log(g, `「${m.name}」虽已阵亡，但按规则其战后/胜负效果仍照常触发（特殊说明或沉默除外）`);
        withSource(g, m.name, `「${m.name}」`, () => {
          for (const trig of trigs) {
            for (const f of m.fx) {
              if (f.trigger !== trig) continue;
              if (f.p != null && f.p < 1 && !P_PARAM_OPS.includes(f.op) && R() >= f.p + (g._probBonus || 0)) { log(g, `「${m.name}」${trigCN(trig)}效果 ${Math.round(f.p * 100)}% 概率未触发`); continue; }
              if (!fxCondMet(g, ctx, m, owner, f)) { log(g, `「${m.name}」${trigCN(trig)}条件未满足，未触发`); continue; }
              log(g, `「${m.name}」触发${trigCN(trig)}效果（${f.op}）`);
              applyUnitFx(g, m, owner, f, ctx);
            }
          }
        });
      }
      // 法术的延时触发（暴风雪 onLose / 鲜血力量 onWin / 交叉火焰 onEnd 等）
      // 不依赖出战随从是否存在或被沉默：法术一旦成功施放，延时效果就应按时机触发
      const castUnit = m || { name: '法术', cardId: '', uid: 'sp_' + pid, atk: 0, _atkNow: 0 };
      for (const trig of trigs) {
        for (const f of (extra[pid] || [])) {
          if (f.trigger !== trig) continue;
          if (f.p != null && f.p < 1 && !P_PARAM_OPS.includes(f.op) && R() >= f.p + (g._probBonus || 0)) { log(g, `${trigCN(trig)}延时法术效果 ${Math.round(f.p * 100)}% 概率未触发`); continue; }
          withSource(g, f.label || null, f.label || '延时法术', () => applyUnitFx(g, castUnit, owner, f, ctx));
        }
      }
      // 装备的战后 / 获胜 / 战败触发（含损坏、成长、偷取等 aura 之外的 op）
      if (m) {
        for (const e of (m.equips || []).slice()) {
          if (m._disarmed && !(e.fx || []).some(f => f.op === 'breakEquip')) {
            log(g, `装备「${e.name}」因「${m.name}」被缴械，${trigCN(trigs[0])}触发被跳过`);
            continue;
          }
          for (const f of e.fx || []) {
            if (f.trigger === 'onLose' && f.op === 'breakEquip') {
              m.equips = m.equips.filter(x => x !== e);
              removeEquipStatMods(m, e);
              log(g, `装备「${e.name}」在战败后损坏：其提供的属性加成已全部移除`);
              if (Array.isArray(g._battleTimeline)) noteTimeline(g, { kind: 'fx', fp: pid, fn: e.name, cardId: e.cardId, trig: 'equip', op: 'breakEquip', tag: 'debuff', text: e.text || (cardDefOf(e.cardId) || {}).text || '', res: [`装备「${e.name}」在战败后损坏：其提供的属性加成已全部移除`], tps: [pid] });
              continue;
            }
            if (!trigs.includes(f.trigger)) continue;
            if (['atk', 'hp', 'decay', 'slot', 'defense'].includes(f.op)) continue;
            if (f.p != null && f.p < 1 && !P_PARAM_OPS.includes(f.op) && R() >= f.p + (g._probBonus || 0)) { log(g, `装备「${e.name}」${trigCN(f.trigger)}效果 ${Math.round(f.p * 100)}% 概率未触发`); continue; }
            withSource(g, e.name, `装备「${e.name}」`, () => {
              log(g, `装备「${e.name}」触发${trigCN(f.trigger)}效果（${f.op}）`);
              applyUnitFx(g, m, owner, f, ctx, true);
            });
          }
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
    return withSource(g, sp.name, `法术「${sp.name}」`, () => runSpellInner(g, sp, owner, ctx, modeIdx));
  }
  // #26 只有卡面明确写明「永久 / 持久 / 持续」的法术才保留持久属性/防御效果，其余一律临时（本场有效）
  const SPELL_PERM_OPS = ['atk', 'hp', 'weak', 'grantDefense', 'enemyStat'];
  function isPersistentSpell(sp) {
    const t = (sp && sp.text) || (sp && cardDefOf(sp.cardId).text) || '';
    return /永久|持久|持续/.test(t);
  }
  function normalizeSpellFx(f, persistent) {
    if (!f || persistent) return f;
    if (f.dur === 'perm' && SPELL_PERM_OPS.includes(f.op)) return Object.assign({}, f, { dur: 'battle' });
    return f;
  }
  function runSpellInner(g, sp, owner, ctx, modeIdx) {
    ctx._spellCastName = sp.name;
    ctx._spellUid = sp.uid;
    ctx._spellCardId = sp.cardId;
    ctx._spellText = sp.text || (cardDefOf(sp.cardId) || {}).text || '';
    const persistentSp = isPersistentSpell(sp);
    const rawFxList = (sp.modes && sp.modes.length)
      ? ((sp.modes[modeIdx] || sp.modes[0]).fx || [])
      : (sp.fx || []);
    const fxList = rawFxList.map(f => normalizeSpellFx(f, persistentSp));
    const permTargets = [];
    // 生命费用（如鲜血力量：支付 2 点生命才能发动）
    if (sp.costHp) {
      damageBase(g, owner, sp.costHp, null, [], 0, `法术·${sp.name}（生命费用）`);
      log(g, `${owner.name} 支付 ${sp.costHp} 点生命发动「${sp.name}」`);
    }
    // 法术伤害加成：玩家 / 随从 / 装备的永久加成 + 本战场法术伤害光环（魔法环绕）
    const sBonus = playerSpellDmg(owner) + (ctx.spellDmgBonus || 0);
    // 法力水晶护腕：本战场每次有法术施放，装备者对手的基地受到 1 点伤害
    if (ctx.field && ctx.fieldPlayers) {
      for (const pid of ctx.fieldPlayers) {
        const u = ctx.units[pid]; if (!u) continue;
        let n = 0;
        for (const e of u.equips || []) for (const ef of (cardDefOf(e.cardId).fx || [])) if (ef.op === 'anySpellDmg' || ef.op === 'anySpellDmgMark') n += ef.n || 1;
        if (n > 0) ctx.fieldPlayers.filter(t => t !== pid).forEach(t => { if (g.players[t] && g.players[t].alive) damageBase(g, g.players[t], n, g.players[pid], [], 0, '法力水晶护腕'); });
      }
    }
    for (const f0 of fxList) {
      const itLogStart = Array.isArray(g._fieldLogSink) ? g._fieldLogSink.length : 0;
      const itTlStart = Array.isArray(g._battleTimeline) ? g._battleTimeline.length : 0;
      const itPrevInner = ctx._tlInnerEmitted;
      ctx._tlInnerEmitted = false; ctx._tlTps = null; ctx._tlDeltas = null;
      try {
      let f = f0;
      // 延时触发（暴风雪 onLose / 鲜血力量 onWin 等）：挂到本战场结束时结算；
      // 法术标注 battlecry 的效果（「开战前触发 / 率先召唤…」）等同于施法时立即结算
      if (f.trigger !== 'cast') {
        if (['onWin', 'onLose', 'onDraw', 'onEnd'].includes(f.trigger)) {
          ctx.extraTriggers = ctx.extraTriggers || {};
          // 附上法术名与效果文字：战后触发时时间线横幅显示的是这张法术，而不是出战随从的卡面
          (ctx.extraTriggers[owner.id] = ctx.extraTriggers[owner.id] || []).push(Object.assign({}, f, {
            label: sp.name, _spellText: sp.text || (cardDefOf(sp.cardId) || {}).text || '', _spellCardId: sp.cardId,
          }));
          continue;
        }
        if (f.trigger !== 'battlecry') continue;
      }
      // 法术伤害加成（只加在伤害类效果上）
      if (sBonus && ['dmg', 'siege', 'allEnemyDmg', 'enemyHp'].includes(f.op)) f = Object.assign({}, f, { n: (f.n || 0) + sBonus });
      // 每次使用递增（暗影箭：每次使用伤害 +1）
      if (f.grow) f = Object.assign({}, f, { n: (f.n || 0) + (sp.uses || 0) * f.grow });
      // 概率效果：每次结算都要判定（受战场概率光环加成）
      if (f.p != null && f.p < 1 && !P_PARAM_OPS.includes(f.op) && R() >= f.p + (g._probBonus || 0)) {
        log(g, `「${sp.name}」${Math.round(f.p * 100)}% 概率判定未通过，效果未触发`);
        continue;
      }
      const mine = ctx.units[owner.id];
      const enemies = ctx.fieldPlayers.filter(x => x !== owner.id);
      if (f.op === 'atk' || f.op === 'hp') {
        if (!mine) {
          log(g, `「${sp.name}」需要你在本战场派出随从才能加成，当前未派出随从，该项 +${f.op === 'atk' ? f.n : 0}/+${f.op === 'hp' ? f.n : 0} 未生效`);
          continue;
        }
        const dur = f.dur || 'battle';
        const atk = f.op === 'atk' ? f.n : 0, hp = f.op === 'hp' ? f.n : 0;
        if (dur === 'next') {
          const nr = (g.duel ? g.duel.round : 1) + 1;
          scheduleNextMod(mine, { atk, hp, source: sp.uid, label: `法术·${sp.name}` }, nr);
          log(g, `法术「${sp.name}」使「${mine.name}」${f.op === 'atk' ? '攻击力' : '生命'} ${f.n >= 0 ? '+' : ''}${f.n}，将在第 ${nr} 大回合（下一回合）生效`, owner.id);
          continue;
        }
        const a0 = mine._atkNow || 0, h0 = mine.hp, mh0 = mine.maxHp;
        if (dur === 'battle') {
          if (atk) mine._atkNow = Math.max(0, mine._atkNow + atk);
          if (hp) mine.hp = Math.max(1, mine.hp + hp);
        } else {
          const modId = newModId();
          addStatMod(mine, { id: modId, tag: dur, atk, hp, source: sp.uid, label: `法术·${sp.name}` });
          if (atk) mine._atkNow = Math.max(0, mine._atkNow + atk);
          if (dur === 'perm') permTargets.push({ pid: owner.id, minionUid: mine.uid, modId });
        }
        log(g, `法术「${sp.name}」生效（${DUR_CN[dur]}）：「${mine.name}」本场攻击 ${a0}→${mine._atkNow}（${fmtDelta(mine._atkNow - a0)}），生命 ${h0}→${mine.hp}${mine.maxHp !== mh0 ? `（上限 ${mh0}→${mine.maxHp}）` : ''}`);
        ctx._tlTps = [owner.id]; ctx._tlDeltas = [{ pid: owner.id, atk: atk || 0, hp: hp || 0 }];
        continue;
      }
      if (f.op === 'weak') {
        const dur = f.dur || 'battle';
        let affected = 0;
        enemies.forEach(tid => {
          const om = ctx.units[tid];
          if (!om) return;
          affected++;
          if (dur === 'next') {
            const nr = (g.duel ? g.duel.round : 1) + 1;
            scheduleNextMod(om, { atk: -f.n, source: sp.uid, label: `法术·${sp.name}` }, nr);
            log(g, `法术「${sp.name}」使「${om.name}」攻击力 -${f.n}，将在下一回合生效`, tid);
            return;
          }
          const a0 = om._atkNow || 0;
          if (dur === 'battle') {
            om._atkNow = Math.max(0, om._atkNow - f.n);
            log(g, `法术「${sp.name}」使 ${g.players[tid].name}「${om.name}」本场攻击 ${a0}→${om._atkNow}（降低 ${a0 - om._atkNow} 点）`);
            return;
          }
          const modId = newModId();
          addStatMod(om, { id: modId, tag: dur, atk: -f.n, hp: 0, source: sp.uid, label: `法术·${sp.name}` });
          om._atkNow = Math.max(0, om._atkNow - f.n);
          log(g, `法术「${sp.name}」使 ${g.players[tid].name}「${om.name}」攻击 ${a0}→${om._atkNow}（${DUR_CN[dur]}）`);
          if (dur === 'perm') permTargets.push({ pid: tid, minionUid: om.uid, modId });
        });
        if (!affected) log(g, `法术「${sp.name}」的减攻（-${f.n}）未生效：本战场没有可作用的敌方随从`);
        else log(g, `法术「${sp.name}」共使 ${affected} 个敌方随从攻击力 -${f.n}（${DUR_CN[dur]}）`);
        ctx._tlTps = enemies.slice(); ctx._tlDeltas = enemies.map(tid => ctx.units[tid] ? { pid: tid, atk: -f.n } : null).filter(Boolean);
        continue;
      }
      switch (f.op) {
        case 'dmg': {
          let hitAny = 0;
          enemies.forEach(tid => {
            const om = ctx.units[tid];
            if (om && om.hp > 0) {
              const hb = om.hp;
              om.hp -= f.n;
              hitAny++;
              noteDamage(g, { fp: owner.id, fn: `法术·${sp.name}`, tp: tid, tn: om.name, kind: 'unit', n: f.n });
              log(g, `${owner.name} 的法术「${sp.name}」对 ${g.players[tid].name}「${om.name}」造成 ${f.n} 点伤害：生命 ${hb}→${Math.max(0, om.hp)}（降低 ${Math.max(0, hb - Math.max(0, om.hp))} 点${om.hp <= 0 ? '，阵亡' : ''}）`);
            }
          });
          if (!hitAny) log(g, `法术「${sp.name}」未命中敌方随从：本战场敌方无可作用的存活随从`);
          ctx._tlTps = enemies.slice();
          break;
        }
        case 'siege': enemies.forEach(tid => damageBase(g, g.players[tid], f.n, owner, [], 0, `法术·${sp.name}`)); ctx._tlTps = enemies.slice(); break;
        case 'heal': if (ctx.noHeal && ctx.noHeal.has(owner.id)) { log(g, `${owner.name} 处于禁疗状态，「${sp.name}」回复无效`); break; } { const b = owner.hp; healBase(owner, f.n); log(g, `法术「${sp.name}」使 ${owner.name} 基地生命 ${b}→${owner.hp}（回复 ${owner.hp - b} 点）`); ctx._tlTps = [owner.id]; } break;
        case 'gold': { const gb = owner.gold; owner.gold += f.n; log(g, `法术「${sp.name}」使 ${owner.name} 金币 ${gb}→${owner.gold}（+${f.n}）`); ctx._tlTps = [owner.id]; break; }
        case 'draw': {
          // #27 按卡牌写明类别抽卡（如苍叶月刃舞者 kind:'法术' 只能抽法术，绝不能出随从）
          const poolMap = { '随从': 'minion', '法术': 'spell', '装备': 'equip' };
          const pool = poolMap[f.kind] || 'any';
          const kindLabel = f.kind ? `${f.kind}卡` : '牌';
          const names = [];
          for (let i = 0; i < f.n; i++) { const c = rollCard(g, owner, pool); if (c) { names.push(`${c.name}（${TYPE_CN[c.type] || c.type}）`); grantCard(g, owner, c, `法术抽取${f.kind || ''}`); } }
          log(g, `法术「${sp.name}」为 ${owner.name} 抽取 ${names.length} 张${kindLabel}${names.length ? `：${names.join('、')}` : ''}`);
          ctx._tlTps = [owner.id];
          break;
        }
        case 'freeze': enemies.forEach(tid => { const om = ctx.units[tid]; if (om) { const a0 = om._atkNow; om._atkNow = 0; log(g, `法术「${sp.name}」冻结「${om.name}」：本场攻击 ${a0}→0`); } }); ctx._tlTps = enemies.slice(); ctx._tlDeltas = enemies.map(tid => ctx.units[tid] ? { pid: tid, atkSet: 0 } : null).filter(Boolean); break;
        case 'nullify':
          enemies.forEach(tid => {
            const pk = g.duel.picks[ctx.field.id][tid];
            if (pk && pk.spell) {
              const ep = g.players[tid];
              const cs = ep.spells.find(x => x.uid === pk.spell);
              if (cs) { pk.spell = null; delete pk.spellMode; log(g, `「${sp.name}」无效化了 ${ep.name} 的法术`); }
            }
          });
          enemies.forEach(tid => { const ep = g.players[tid]; if ((ep.activeSpells || []).length) dispelActiveSpell(g, ep); });
          ctx._tlTps = enemies.slice();
          break;
        default: applyUnitFx(g, mine || { name: sp.name, cardId: sp.cardId, uid: sp.uid, atk: 0, _atkNow: 0 }, owner, f, ctx);
      }
      } finally {
        // 本拍没有走 applyUnitFx（法术专属分支）时，由这里把该效果结果记入时间线
        if (!ctx._tlInnerEmitted && Array.isArray(g._battleTimeline)) {
          const itLogs = (g._fieldLogSink || []).slice(itLogStart).map(s => String(s));
          const itDmgAdded = g._battleTimeline.slice(itTlStart).some(e => e.kind === 'unit' || e.kind === 'base');
          // 伤害类效果已经由伤害事件本身呈现，不重复记一条结果事件
          if (itLogs.length && !(itDmgAdded && fxTagOf(f0.op) === 'dmg')) {
            noteTimeline(g, { kind: 'fx', fp: owner.id, fn: sp.name, cardId: sp.cardId, trig: 'spell', op: f0.op, tag: fxTagOf(f0.op), text: ctx._spellText || '', res: itLogs, tps: ctx._tlTps || null, deltas: ctx._tlDeltas || null });
          }
        }
        ctx._tlInnerEmitted = itPrevInner;
        ctx._tlTps = null; ctx._tlDeltas = null;
      }
    }
    // 法术的多选一（如燃烧一切）
    if (sp.choices && sp.choices.length) {
      const chList = persistentSp ? sp.choices : sp.choices.map(c => Object.assign({}, c, { fx: (c.fx || []).map(cf => normalizeSpellFx(cf, false)) }));
      const unit = ctx.units[owner.id];
      const chooser = unit
        ? Object.assign({}, unit, { name: sp.name, cardId: sp.cardId, uid: sp.uid, choices: chList, choiceCount: sp.choiceCount, choiceRepeat: sp.choiceRepeat })
        : { name: sp.name, cardId: sp.cardId, uid: sp.uid, atk: 0, _atkNow: 0, choices: chList, choiceCount: sp.choiceCount, choiceRepeat: sp.choiceRepeat };
      ctx._spellMode = true;
      runChoices(g, chooser, owner, ctx, pickChoice(g, ctx, owner, 'spell', sp.uid), 'spell');
      ctx._spellMode = false;
    }
    if (fxList.some(f => f.grow)) sp.uses = (sp.uses || 0) + 1;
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
  function d_round(g) { return g.duel ? g.duel.round : 1; }
  function resolveField(g, f, d) {
      g._fieldLogSink = [];   // 本场专属详细日志收集（#19，重放时由快照自动丢弃重建）
      g._currentResolvingFieldId = f.id;   // #33 下一个战场效果命中判定（noteDamage 读取）
      // #34 本小回合参战资格按「本小回合开始时的存活名单」冻结：A 战场基地被打爆的玩家，其在 B/F 等剩余战场已派出的随从与法术照常结算完
      const subAlive = Array.isArray(g._subAliveIds) ? g._subAliveIds : g.players.filter(p => p.alive).map(p => p.id);
      const ctx = { field: f, fieldPlayers: f.players.filter(pid => subAlive.includes(pid)), units: {} };
      // 场上不足 2 名本小回合参战者：没有对手，本小回合不结算（下一小回合会重排战场）
      if (ctx.fieldPlayers.length < 2) {
        log(g, `战场 ${f.id}：无对手，本小回合不结算`);
        const earlyLogs = g._fieldLogSink.slice();
        delete g._fieldLogSink;
        return { field: f.id, winner: null, dmg: 0, hits: [], events: [], timeline: [], logs: earlyLogs, units: {}, players: ctx.fieldPlayers.slice(), noOpp: true };
      }
      log(g, `———— 战场 ${f.id} 结算开始（参与者：${ctx.fieldPlayers.map(pid => g.players[pid].name).join('、')}）————`);
      g._dmgEvents = [];   // 开启本场伤害明细收集（法术 / 战吼 / 亡语 / 对打 / 基地）
      g._battleTimeline = [];   // 本场完整结算时间线（动画用：施法 / 触发 / 效果结果 / 伤害，按发生顺序）
      g._tlTrigKey = '';
      // 装配单位
      for (const pid of ctx.fieldPlayers) {
        const p = g.players[pid];
        const pk = d.picks[f.id][pid] || {};
        const m = pk.minion ? p.minions.find(x => x.uid === pk.minion) : null;
        if (m) {
          ctx.units[pid] = m;
          if (m._carryHp != null) {
            m.hp = Math.max(1, Math.min(m.maxHp, m._carryHp));
            log(g, `「${m.name}」带伤进入战场：生命 ${m.maxHp}→${m.hp}（来自上一场未回满的伤害）`);
            delete m._carryHp;
          } else m.hp = m.maxHp;   // 每次上场按当前（含永久/本大回合）最大生命回满
          // 黑龙战士：本战场上「下一个友方随从」的永久增益
          const nfa = p.nextFieldAtk && p.nextFieldAtk[f.id];
          if (nfa && m.uid !== nfa.forNotUid) {
            addStatMod(m, { tag: 'perm', atk: nfa.atk || 0, hp: nfa.hp || 0, source: 'nextFieldBuff' });
            log(g, `「${m.name}」获得战场预埋增益 +${nfa.atk || 0}/+${nfa.hp || 0}`);
            delete p.nextFieldAtk[f.id];
          }
          const enemies = ctx.fieldPlayers.filter(x => x !== pid).map(x => g.players[x]);
          prepareUnit(g, m, p, enemies, f);
          m._owner = pid;
        }
      }
      // 新卡池：合并随从 / 装备属性，判定沉默与法术封锁
      armFieldUnits(g, ctx);
      // #33 「下一个战场」nextBuff 结算：到达目标战场且你在本场派出了随从时，加成到该随从并消耗对应条目（未派随从则保留）
      for (const pid of ctx.fieldPlayers) {
        const p = g.players[pid];
        if (!Array.isArray(p.nextFieldBuffs) || !p.nextFieldBuffs.length) continue;
        const matched = p.nextFieldBuffs.filter(b => b.targetField === f.id);
        if (!matched.length) continue;
        const mu = ctx.units[pid];
        if (!mu) { log(g, `下一个战场 ${f.id} 的增益：${p.name} 本场未在 ${f.id} 派出随从，+属性效果继续保留`); continue; }
        p.nextFieldBuffs = p.nextFieldBuffs.filter(b => b.targetField !== f.id);
        for (const b of matched) {
          const beforeAtk = mu.atk || 0, beforeMax = mu.maxHp || 1;
          addStatMod(mu, { tag: 'perm', atk: b.a || 0, hp: b.h || 0, source: 'nextFieldOrder', label: `下一个战场增益（来自「${b.src}」）` });
          mu._atkNow = Math.max(0, (mu._atkNow != null ? mu._atkNow : mu.atk) + (mu.atk - beforeAtk));
          mu.hp = Math.min(mu.maxHp, mu.hp + Math.max(0, mu.maxHp - beforeMax));
          armUnit(g, mu, ctx);
          log(g, `战场 ${f.id} 收到上一个战场传来的增益：${p.name} 的「${mu.name}」永久 ${b.a >= 0 ? '+' : ''}${b.a}攻 / ${b.h >= 0 ? '+' : ''}${b.h}血（本场攻击 ${mu._atkNow}，生命 ${mu.hp}/${mu.maxHp}）`);
        }
      }
      g._probBonus = 0;
      // 持续触发类法术（战场光环）：每场结算开始时按战场重新生效（法术 / 概率 / 随从攻血）
      for (const auraOwner of g.players) {
        if (!ctx.fieldPlayers.includes(auraOwner.id) || !auraOwner.fieldAuras || !auraOwner.fieldAuras.length) continue;
        for (const au of auraOwner.fieldAuras) {
          if (au.fieldId !== f.id) continue;
          const auStart = Array.isArray(g._fieldLogSink) ? g._fieldLogSink.length : 0;
          const auTps = [];
          if (au.kind === 'prob') { g._probBonus = (g._probBonus || 0) + (au.n || 0); }
          else if (au.kind === 'spellDmg') { ctx.spellDmgBonus = (ctx.spellDmgBonus || 0) + (au.n || 0); }
          else if (au.kind === 'allyBuff') {
            const mu = ctx.units[auraOwner.id];
            if (mu && mu.hp > 0) {
              const a0 = mu._atkNow || 0, h0 = mu.hp;
              mu._atkNow = Math.max(0, (mu._atkNow || 0) + (au.atk || 0));
              mu.hp = Math.min(mu.maxHp, Math.max(1, mu.hp + (au.hp || 0)));
              auTps.push(auraOwner.id);
              log(g, `「${au.src || '持续法术'}」持续生效：${auraOwner.name}「${mu.name}」+${au.atk || 0}/+${au.hp || 0}（本场攻击 ${a0}→${mu._atkNow}，生命 ${h0}→${mu.hp}）`);
            } else {
              log(g, `持续光环「${au.src || '持续法术'}」：${auraOwner.name} 在本战场没有派出的存活随从，加成未生效`);
            }
          } else if (au.kind === 'drain') {
            let hitDrain = 0;
            for (const tid of ctx.fieldPlayers) {
              if (tid === auraOwner.id) continue;
              const om = ctx.units[tid];
              if (om && om.hp > 0) {
                const a0 = om._atkNow || 0, h0 = om.hp;
                om._atkNow = Math.max(0, (om._atkNow || 0) - (au.atk || 1));
                om.hp = Math.max(1, om.hp - (au.hp || 1));
                hitDrain++;
                auTps.push(tid);
                log(g, `持续光环「${au.src || '持续法术'}」削弱：${g.players[tid].name}「${om.name}」本场攻击 ${a0}→${om._atkNow}（-${a0 - om._atkNow}），生命 ${h0}→${om.hp}（-${h0 - om.hp}）`);
              }
            }
            if (!hitDrain) log(g, `持续光环「${au.src || '持续法术'}」：战场 ${f.id} 当前没有敌方存活随从可削弱`);
          } else if (au.kind === 'summonDragon') {
            if (au.lastRound !== d.round) {
              au.lastRound = d.round;
              log(g, `持续光环「${au.src || '巨龙传送门'}」触发：每大回合首次在战场 ${f.id} 结算，召唤一只随机龙`);
              applyUnitFx(g, ctx.units[auraOwner.id] || { name: '巨龙传送门', atk: 0, _atkNow: 0 }, auraOwner, { trigger: 'aura', op: 'randomDragonSummon' }, ctx);
            }
          }
          // 持续光环的生效/削弱也记入时间线（召唤龙已由 applyUnitFx 记录）
          if (au.kind !== 'summonDragon' && Array.isArray(g._battleTimeline)) {
            const auLogs = (g._fieldLogSink || []).slice(auStart).map(s => String(s));
            const auCard = (window.CARDS || []).find(c => c.name === au.src);
            noteTimeline(g, { kind: 'fx', fp: auraOwner.id, fn: au.src || '持续法术', cardId: auCard ? auCard.id : null, trig: 'aura', op: 'fieldAura', tag: au.kind === 'drain' ? 'debuff' : 'buff', text: auCard ? (auCard.text || '') : '', res: auLogs, tps: auTps });
          }
        }
      }
      // #29 动画播放基准面板：记录伤害/法术结算前的初始生命与攻击，前端按已播伤害事件逐拍扣减展示
      const initUnits = {};
      ctx.initUnits = initUnits;   // 供 #31 梦境缠绕换人后同步首拍面板
      for (const pid of ctx.fieldPlayers) {
        const mu = ctx.units[pid];
        if (mu) initUnits[pid] = { name: mu.name, hp: Math.max(0, mu.hp), maxHp: mu.maxHp, atk: mu._atkNow != null ? mu._atkNow : mu.atk };
      }
      // #14/#19 入场属性明细：把面板来源（基础值 + 装备 + 属性层 + 本场临时光环/削减）写清楚，避免「莫名其妙强化/变攻」
      for (const pid of ctx.fieldPlayers) {
        const mu = ctx.units[pid];
        if (!mu) { log(g, `${g.players[pid].name} 在战场 ${f.id} 未派出随从（空场）；若本场有光环/法术需注意其无随从目标`); continue; }
        const eqNames = (mu.equips || []).map(e => `「${e.name}」`).join('、');
        log(g, `${g.players[pid].name}的「${mu.name}」入场面板：本场攻击 ${mu._atkNow != null ? mu._atkNow : mu.atk}（基础攻 ${mu.atk}），生命 ${mu.hp}/${mu.maxHp}（基础生命上限 ${mu.baseMaxHp || mu.maxHp}）；装备：${eqNames || '无'}；属性明细：${statBreakdownText(mu)}`);
      }
      // 延时法术（火焰风暴）：下个小回合该战场再次触发，对敌方出战随从造成伤害
      if (g._delayedFieldDmg && g._delayedFieldDmg.length) {
        const keep = [];
        for (const rec of g._delayedFieldDmg) {
          if (rec.fieldId !== f.id) { keep.push(rec); continue; }
          const due = (d.round > rec.round) || (d.round === rec.round && d.sub > rec.sub);
          if (!due) { keep.push(rec); continue; }
          const dlCard = (window.CARDS || []).find(c => c.name === rec.name);
          noteTimeline(g, { kind: 'cast', fp: rec.ownerId, fn: rec.name, cardId: dlCard ? dlCard.id : null, text: dlCard ? (dlCard.text || '') : '', delayed: true });
          let hit = 0;
          for (const tid of ctx.fieldPlayers) {
            if (tid === rec.ownerId) continue;
            const om = ctx.units[tid];
            if (om && om.hp > 0) {
              om.hp -= rec.n;
              noteDamage(g, { fp: rec.ownerId, fn: '法术·' + rec.name, tp: tid, tn: om.name, kind: 'unit', n: rec.n });
              log(g, `${g.players[rec.ownerId] ? g.players[rec.ownerId].name : ''} 的「${rec.name}」延时触发：对 ${g.players[tid].name}「${om.name}」造成 ${rec.n} 点伤害`);
              hit++;
            }
          }
          if (!hit) log(g, `「${rec.name}」延时触发：战场 ${f.id} 没有敌方随从受到伤害`);
        }
        g._delayedFieldDmg = keep;
        settleDeaths(g, ctx);   // 延时伤害击杀也要触发复活/亡语
      }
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
            noteTimeline(g, { kind: 'cast', fp: c.pid, fn: c.sp.name, cardId: c.sp.cardId, text: c.sp.text || (cardDefOf(c.sp.cardId) || {}).text || '', speed: c.sp.speed, blocked: true });
            log(g, `${p.name} 的法术「${c.sp.name}」被敌方效果无效`);
            c.sp.cdRound = d.round;
            // 魔法塔：每无效化一次消耗一层，2 次后摧毁
            for (const nu of (ctx.nullifier && ctx.nullifier[c.pid]) || []) {
              if (!nu || nu.hp <= 0 || nu.nullifyLeft <= 0) continue;
              nu.nullifyLeft--;
              log(g, `「${nu.name}」无效化了法术（剩余 ${nu.nullifyLeft} 次）`);
              if (nu.nullifyLeft <= 0) { nu.hp = 0; log(g, `<b>「${nu.name}」无效次数用尽，被摧毁</b>`); }
            }
            continue;
          }
          log(g, `${p.name} 施放「${c.sp.name}」${c.sp.modes && c.sp.modes.length > 1 ? `（抉择 ${c.mode + 1}）` : ''}（速度 ${c.sp.speed}）`);
          // 时间线：先亮出法术卡与完整效果文字，再逐条播放效果结果
          const castEv = noteTimeline(g, { kind: 'cast', fp: c.pid, fn: c.sp.name, cardId: c.sp.cardId, text: c.sp.text || (cardDefOf(c.sp.cardId) || {}).text || '', speed: c.sp.speed, mode: c.mode || 0, choice: ((d.picks[f.id] || {})[c.pid] || {}).spellChoice || null });
          const castLogStart = Array.isArray(g._fieldLogSink) ? g._fieldLogSink.length : 0;
          g._tlTrigKey = 'cast|' + c.pid + '|' + c.sp.uid;
          ctx._spellMode = true;
          runSpell(g, c.sp, p, ctx, c.mode);
          ctx._spellMode = false;
          if (castEv) castEv.res = (g._fieldLogSink || []).slice(castLogStart).map(s => String(s));
          c.sp.cdRound = d.round;   // 不消耗：本大回合锁定，下个大回合刷新
          // 每个法术结算后立即处理死亡：带复活/亡语的随从被法术击倒时当场复活/触发亡语（#8）
          settleDeaths(g, ctx);
        }
        i = j;
      }
      // 战吼（#16：死亡的随从也需要触发效果，除非特殊说明；#34 本小回合参战者即使基地在别的战场被打爆，其随从战吼仍照常结算）
      const bcDone = new Set();
      for (const pid of ctx.fieldPlayers) {
        const m = ctx.units[pid];
        if (m && !bcDone.has(m.uid)) {
          bcDone.add(m.uid);
          if (m.hp <= 0) log(g, `「${m.name}」虽已被击杀/阵亡，但战吼仍会触发（规则：死亡的随从也触发效果）`);
          runBattlecry(g, m, g.players[pid], ctx);
        }
        settleDeaths(g, ctx);   // 战吼击杀（及亡语连锁）立即结算，被复活者仍可继续战吼/战斗
      }
      // 战斗
      const alive = ctx.fieldPlayers.filter(pid => ctx.units[pid] && ctx.units[pid].hp > 0);
      if (alive.length >= 2) {
        if (f.cycle || (f.melee && alive.length > 2)) {
          // 混战（中央 F）：每轮统一结算、没有先后手 —— 所有存活随从同时出手，各对其余所有随从造成一次攻击伤害，
          // 再统一判定死亡（被击杀的随从这一轮照样出手）。只要场上还有 2 名及以上玩家存活就继续下一轮，
          // 一直打到全员阵亡、或只剩一名玩家单独存活为止。
          const done = new Set();   // 兼容保留：已阵亡的玩家集合（实际以生命与 _deadDone 判定）
          let cur = alive.slice();
          let rounds = 0;
          while (cur.length >= 2 && rounds < 200) {
            rounds++;
            const snap = cur.slice();
            const hpBefore = snap.map(pid => ctx.units[pid].hp);
            // 双重攻击只在第一轮的首次出手生效：一旦有人被击杀，剩余者的交手属于同一场战斗的残局、
            // 不算新一轮，血量与状态沿用当前数值继续，且全场都不能再触发双重攻击
            const shutDouble = () => { for (const pid of snap) { const u = ctx.units[pid]; if (u) u._doubleUsed = true; } };
            const hit = (aPid, bPid) => {
              strike(g, ctx.units[aPid], ctx.units[bPid]);
              if (snap.some(p => ctx.units[p] && ctx.units[p].hp <= 0)) shutDouble();
            };
            const firsts = snap.filter(p => ctx.units[p]._firstStrike);
            if (firsts.length) {
              // 有先手攻击：先手方先打；被先手击杀的随从本轮不再出手
              for (const aPid of firsts) for (const bPid of snap) {
                if (aPid === bPid || ctx.units[bPid].hp <= 0) continue;
                hit(aPid, bPid);
              }
              const rest = snap.filter(p => !ctx.units[p]._firstStrike && ctx.units[p].hp > 0);
              for (const aPid of rest) for (const bPid of snap) {
                if (aPid === bPid || ctx.units[bPid].hp <= 0) continue;
                hit(aPid, bPid);
              }
            } else {
              for (const aPid of snap) for (const bPid of snap) {
                if (aPid === bPid) continue;
                hit(aPid, bPid);
              }
            }
            // 统一判死亡：循环到没有新的阵亡为止（亡语伤害可能继续击倒本轮已出手过的随从；复活只触发一次）
            const deadBefore = ctx._deadDone ? ctx._deadDone.size : 0;
            settleDeaths(g, ctx);
            const hpChanged = snap.some((pid, i) => ctx.units[pid].hp !== hpBefore[i]);
            const died = (ctx._deadDone ? ctx._deadDone.size : 0) > deadBefore;
            // 本轮没有任何生命变化（全员 0 攻）→ 再打也不会有结果，按平局收场
            if (!hpChanged && !died) break;
            cur = ctx.fieldPlayers.filter(pid => ctx.units[pid] && ctx.units[pid].hp > 0);
          }
          if (rounds > 1) log(g, `战场 ${f.id}：混战共进行 ${rounds} 轮，打到${cur.length ? '只剩 ' + g.players[cur[0]].name + ' 存活' : '全员阵亡'}`);
        } else {
          // #32 A/B/C/D 普通战场：随从要一直打到只有一方存活，双方同归于尽（双死）才算平局（不再打一轮就比血判平）
          let cur = alive.slice(), rounds = 0, stillRounds = 0;
          while (cur.length >= 2 && rounds < 100) {
            rounds++;
            const [p1, p2] = cur;
            const A = ctx.units[p1], B = ctx.units[p2];
            const hpBefore = [A.hp, B.hp];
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
            const deadBefore = ctx._deadDone ? ctx._deadDone.size : 0;
            settleDeaths(g, ctx);
            const died = (ctx._deadDone ? ctx._deadDone.size : 0) > deadBefore;
            const changed = (A.hp !== hpBefore[0]) || (B.hp !== hpBefore[1]);
            stillRounds = (!changed && !died) ? stillRounds + 1 : 0;
            cur = ctx.fieldPlayers.filter(pid => ctx.units[pid] && ctx.units[pid].hp > 0);
            if (stillRounds >= 3) { log(g, `战场 ${f.id}：连续多轮双方均无法造成生命变化，提前结束互殴按平局处理`); break; }
          }
          if (rounds > 1) log(g, `战场 ${f.id}：双方交战共 ${rounds} 轮，结果：${cur.length === 1 ? '只剩「' + ctx.units[cur[0]].name + '」一方存活' : '双方同归于尽 / 未分出生死'}`);
        }
      }
      // 胜者：只有一方存活（且击杀对手或不战而胜）才判胜；双方双死或均未倒下为平局
      const fielded = ctx.fieldPlayers.filter(pid => ctx.units[pid]);
      const survivors = fielded.filter(pid => ctx.units[pid].hp > 0);
      let winner = null;
      if (survivors.length === 1) {
        const killed = fielded.some(pid => ctx.units[pid].hp <= 0);
        const walkover = fielded.length === 1; // 对手没派兵：不战而胜，避免靠空场拖时间
        if (killed || walkover) winner = survivors[0];
      }
      const res = { field: f.id, winner, dmg: 0, units: {}, initUnits, players: ctx.fieldPlayers.slice() };
      for (const pid of ctx.fieldPlayers) {
        const m = ctx.units[pid];
        // 战报里阵亡随从显示 0 血（不能把战斗扣成负数的生命原样抛给界面）；携带装备摘要公开可见，方便揭晓后查看装备效果（#20）
        res.units[pid] = m ? { name: m.name, hp: Math.max(0, m.hp), maxHp: m.maxHp, atk: m._atkNow, dead: m.hp <= 0, equips: (m.equips || []).map(e => ({ uid: e.uid, cardId: e.cardId, name: e.name, text: equipFullText(e) })) } : null;
      }
      // 记录本战场上一轮结果（供「上次在此战败 → 增益」类条件判断）
      g._fieldLast = g._fieldLast || {};
      g._fieldLast[f.id] = g._fieldLast[f.id] || {};
      for (const pid of ctx.fieldPlayers) g._fieldLast[f.id][pid] = winner === null ? 'draw' : (winner === pid ? 'win' : 'lose');
      if (winner !== null) {
        const wm = ctx.units[winner];
        const wp = g.players[winner];
        let dmg = wm._atkNow;
        // 双重攻击只作用于随从对战（strike 内连打两次），对基地伤害不翻倍
        if (wm._critP > 0 && R() < wm._critP) { dmg *= 2; log(g, `「${wm.name}」暴击！基地伤害翻倍`); }
        if (wm._extraBaseDmg) dmg += wm._extraBaseDmg;
        if (wm._doubleBaseDmg) dmg *= 2;
        if (wm._winBonusBase) dmg += wm._winBonusBase;
        const targets = ctx.fieldPlayers.filter(pid => pid !== winner);
        res.hits = [];
        if (wm._winNoBase) {
          // 瓦里玛萨斯 / 瞭望塔：放弃攻击基地（改回合己方基地 / 不造成伤害）
          const healN = wm._winHealAtk ? (wm._atkNow || 0) : (wm._winHealBase || 0);
          if (healN > 0) { healBase(wp, healN); res.hits.push({ pid: winner, heal: healN }); }
          log(g, `<b>战场 ${f.id}：${wp.name} 的「${wm.name}」获胜，放弃攻击基地${healN ? `，己方基地回复 ${healN}` : ''}</b>`);
        } else {
          // #5 F 战场胜者伤害均分给其余败者（多人落败时）：向下取整均分，余数优先加给循环顺序中排在前面的对手。
          // 循环顺序以胜者之后在 f.players 中的下家为第一个目标（如 A→B→C→A、B 胜、7 攻 → 打 C 4、打 A 3）。
          // 单人落败时均分即全额，非 F 的普通 1v1 战场不受影响。
          const ring = Array.isArray(f.players) && f.players.length ? f.players : ctx.fieldPlayers.slice();
          let orderedTargets = targets.slice();
          if (targets.length > 1) {
            const wi = ring.indexOf(winner);
            orderedTargets = [];
            for (let k = 1; k <= ring.length; k++) {
              const cand = ring[(wi + k) % ring.length];
              if (cand !== winner && targets.includes(cand) && !orderedTargets.includes(cand)) orderedTargets.push(cand);
            }
            for (const t of targets) if (!orderedTargets.includes(t)) orderedTargets.push(t);
          }
          const nT = orderedTargets.length;
          const shareBase = nT ? Math.floor(dmg / nT) : dmg;
          const rem = nT ? (dmg % nT) : 0;
          orderedTargets.forEach((tid, tIdx) => {
            const tp = g.players[tid];
            const tu = ctx.units[tid];
            const note = [];
            let d = shareBase + (tIdx < rem ? 1 : 0);
            // 诺兹多姆：此战场己方基地不会受到伤害
            if (tu && tu._baseImmune) { log(g, `${tp.name} 的「${tu.name}」保护基地，免受 ${dmg} 点伤害`); res.hits.push({ pid: tid, dmg: 0 }); return; }
            // 泥石傀儡：战败时本次基地伤害 -N
            if (tu && tu._loseReduce) d = Math.max(0, d - tu._loseReduce);
            // 暗影奴仆：战败时伤害转为回复
            if (tu && tu._loseToHeal) { healBase(tp, d); log(g, `${tp.name} 的「${tu.name}」将受到的 ${d} 点伤害转化为基地回复`); res.hits.push({ pid: tid, dmg: 0 }); return; }
            // 关闭大门：本大回合基地单次受伤上限
            if (tp._baseCapRound === d_round(g) && tp._baseCapN) d = Math.min(d, tp._baseCapN);
            // 冰霜防御塔：基地防御永久减伤
            if (tp.baseDef) d = Math.max(0, d - tp.baseDef);
            // 骸骨护卫：基地防御临时 +N（在持续回合内有效）
            if (tp._baseDefTempN && d_round(g) <= (tp._baseDefTempUntil || 0)) d = Math.max(0, d - tp._baseDefTempN);
            const dealt = d > 0 ? damageBase(g, tp, d, wp, note, 0, wm.name) : 0;
            res.dmg += dealt;
            res.hits.push({ pid: tid, dmg: dealt });
            // 冰原撞击：本大回合己方基地受伤时，对手基地受到同量伤害
            if (dealt > 0 && tp._baseReflectRound === d_round(g)) {
              for (const other of g.players) if (other.id !== tid && other.alive) { other.hp -= dealt; if (other.hp <= 0) { other.hp = 0; other.alive = false; log(g, `<b style="color:#e74c3c">${other.name} 的基地被摧毁！</b>`); } }
              log(g, `${tp.name} 的冰原撞击反弹 ${dealt} 点伤害`);
            }
          });
          const hitName = pid => `${g.players[pid].name} 基地（-${(res.hits.find(h => h.pid === pid) || {}).dmg || 0}）`;
          log(g, `<b>战场 ${f.id}：${wp.name} 的「${wm.name}」获胜${nT > 1 ? `，伤害 ${dmg} 均分` : ''}，攻击 ${orderedTargets.map(hitName).join('、')}</b>`);
        }
        // 感染：被感染的敌方随从获胜后，感染源基地回复 1 生命
        if (wm._infected != null && g.players[wm._infected] && g.players[wm._infected].alive) { healBase(g.players[wm._infected], 1); log(g, `${g.players[wm._infected].name} 的感染效果触发：基地 +1 生命`); }
        // 玛尔加尼斯：战败方随从令胜者基地受到其攻击力伤害
        for (const pid of ctx.fieldPlayers) {
          if (pid === winner) continue;
          const lm = ctx.units[pid];
          if (lm && lm._loseBaseDmg && lm.hp <= 0) damageBase(g, wp, lm.atk || 0, g.players[pid], [], 0, lm.name + '（战败反击）');
        }
        // 暴力掠夺：该随从获胜时抢夺金币
        if (wm._stealOnWin > 0) targets.forEach(tid => { const tp = g.players[tid]; const take = Math.min(tp.gold || 0, wm._stealOnWin); tp.gold -= take; wp.gold += take; log(g, `${wp.name} 的「${wm.name}」抢夺 ${tp.name} ${take} 金币`); });
        // 恶魔猎手：获胜后按自身剩余生命为基地回复
        if (wm._winHealRemain) {
          const hn = Math.max(0, wm.hp || 0);
          if (hn > 0) { healBase(wp, hn); res.hits.push({ pid: winner, heal: hn }); log(g, `${wp.name} 的「${wm.name}」获胜，基地回复 ${hn} 点生命`); }
        }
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
        // 暴力掠夺：打平也抢夺
        for (const pid of ctx.fieldPlayers) {
          const mm = ctx.units[pid];
          if (!mm || mm._stealOnWin <= 0) continue;
          ctx.fieldPlayers.filter(t => t !== pid).forEach(tid => {
            const tp = g.players[tid]; const take = Math.min(tp.gold || 0, mm._stealOnWin);
            tp.gold -= take; g.players[pid].gold += take;
            log(g, `${g.players[pid].name} 的「${mm.name}」打平抢夺 ${tp.name} ${take} 金币`);
          });
        }
      }
      // 战斗结束触发（获胜 / 战败 / 平局 / 战后效果）
      runFieldEndTriggers(g, ctx, winner);
      // #25 「战斗结束后成长」（萨尔系列等）：每场战斗结束无论胜负都触发一次成长——#25 新口径：成长是变更卡牌形态（进化换卡），不只是加属性
      for (const pid of ctx.fieldPlayers) {
        const m = ctx.units[pid];
        if (!m || !m.grow || !m.growOnEnd) continue;
        log(g, `战后成长触发（${winner === pid ? '获胜' : winner == null ? '平局' : '未获胜'}均成长）：「${m.name}」开始成长进化`);
        growMinion(g, m, g.players[pid], ctx, '战后成长');
      }
      // 战报单位刷新为战后（含成长等永久增益后）的面板，冷却与回满生命前记录
      for (const pid of ctx.fieldPlayers) {
        const m = ctx.units[pid];
        if (m && res.units[pid]) {
          res.units[pid].name = m.name;   // 成长/进化换形态后同步新卡名（#25）
          res.units[pid].cardId = m.cardId;
          res.units[pid].hp = Math.max(0, m.hp);
          res.units[pid].maxHp = m.maxHp;
          res.units[pid].atk = m._atkNow != null ? m._atkNow : m.atk;
          res.units[pid].dead = m.hp <= 0;
          res.units[pid].equips = (m.equips || []).map(e => ({ uid: e.uid, cardId: e.cardId, name: e.name, text: equipFullText(e) }));
        }
      }
      // 黑暗帷幕：本场结算完成后，被标记的敌方随从弃置（从手牌移除、装备退回），其持有者重新抽一张随从卡
      {
        const discardedPids = [];
        for (const pid of ctx.fieldPlayers) {
          const m = ctx.units[pid];
          if (!m || m._discardAfterField == null) continue;
          const byPid = m._discardAfterField;
          delete m._discardAfterField;
          if (byPid === pid) continue;
          const ownerP = g.players[pid];
          const idx = ownerP.minions.findIndex(x => x.uid === m.uid);
          if (idx < 0) continue;
          ownerP.minions.splice(idx, 1);
          if (m.equips && m.equips.length) { m.equips.forEach(e => ownerP.equips.push(e)); m.equips = []; }
          log(g, `<b>${ownerP.name} 的「${m.name}」结算完成，被弃置</b>`);
          discardedPids.push(pid);
        }
        for (const pid of discardedPids) {
          const ownerP = g.players[pid];
          if (minionSlotCount(ownerP.minions) < MINION_CAP) drawByKind(g, ownerP, 1, '随从');
          else log(g, `${ownerP.name} 的随从格已满，未能重新抽取随从卡`);
        }
      }
      delete g._probBonus;
      // 缴械恢复：被缴械随从的装备属性层原样加回（装备本身没有消失，只是本场失效）
      if (ctx._disarmRestore) {
        for (const rec of ctx._disarmRestore) {
          for (const md of rec.mods) {
            if (!(rec.m.mods || []).some(x => x.id === md.id)) addStatMod(rec.m, md);
          }
          rec.m._disarmed = false;
        }
        ctx._disarmRestore = null;
      }
      if (ctx._equipFlagRestore && ctx._equipFlagRestore.length) {
        for (const rec of ctx._equipFlagRestore) rec.u._defense = (rec.u._defense || 0) + (rec.def || 0);
        ctx._equipFlagRestore = null;
      }
      // 冷却
      for (const pid of ctx.fieldPlayers) {
        const m = ctx.units[pid];
        if (!m) continue;
        // 瞭望塔：获胜后留场不冷却；避难权杖：本回合阵亡的随从被救回（不冷却）
        const preserved = m.hp <= 0 && g.players[pid]._preserveRound === d.round;
        const keep = m._surviveWin && winner === pid;
        if (!keep && !preserved) m.cdRound = d.round;
        if (preserved) log(g, `「${m.name}」被避难权杖救回，下回合可继续使用`);
        if (keep) log(g, `「${m.name}」获胜后留在战场，下回合可再次参战`);
        // 恢复本场临时生命上限（_battleMaxHpDelta）与荣耀决斗临时剥离的装备防御层，再回满生命
        if (m._battleMaxHpDelta) { delete m._battleMaxHpDelta; delete m._battleMaxHpApplied; recomputeStats(m); }
        m.hp = m.maxHp;
        // 装备耐久：带 decay 的装备每参战一次损耗
        applyEquipDurability(g, pid, m);
        delete m._atkNow; delete m._enrageNow; delete m._owner; delete m._equipRevive;
        delete m._stealOnWin; delete m._winBonusBase; delete m._rage; delete m._firstDodgeP; delete m._infected;
        m._unconfused = m._unconfused || false;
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
    res.timeline = (g._battleTimeline || []).filter(e => !e.skip);
    delete g._dmgEvents;
    delete g._battleTimeline;
    delete g._tlTrigKey;
    res.logs = (g._fieldLogSink || []).slice();
    delete g._fieldLogSink;
    log(g, `———— 战场 ${f.id} 结算结束：${fieldResultText(g, res)} ————`);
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

  // ───────── 抉择暂停与快照重放结算（#7） ─────────
  // 触发到没有预选的「抉择」效果时抛内部暂停信号 → 回滚到本小回合结算前快照，记录 pendingChoice 等玩家选择；
  // 玩家提交后把选择写进 session.decisions，从快照确定性重放（随机带保证重放到暂停点之前的骰子完全一致）。
  function cleanStalePicks(g) {
    const d = g.duel;
    for (const f of d.fields) {
      for (const pid of f.players) {
        const pk = (d.picks[f.id] || {})[pid];
        if (!pk) continue;
        const p = g.players[pid];
        if (!p) continue;
        if (pk.minion && !p.minions.some(m => m.uid === pk.minion)) { delete pk.minion; delete pk.choice; }
        if (pk.spell && !p.spells.some(sp => sp.uid === pk.spell)) { delete pk.spell; delete pk.spellMode; delete pk.spellChoice; }
      }
    }
  }
  function buildHistoryEntry(g, d) {
    const players = {};
    for (const p of g.players) players[p.id] = { name: p.name, hp: p.hp, alive: p.alive };
    const fields = d.fields.map(f => {
      const res = (d.results || []).find(r => r.field === f.id) || null;
      const picks = f.players.map(pid => {
        const pk = (d.picks[f.id] || {})[pid] || {};
        const m = pk.minion ? g.players[pid].minions.find(x => x.uid === pk.minion) : null;
        const sp = pk.spell ? g.players[pid].spells.find(x => x.uid === pk.spell) : null;
        return { pid, name: g.players[pid].name, minion: m ? m.name : null, spell: sp ? sp.name : null };
      });
      return { field: f.id, picks, winner: res ? res.winner : null, dmg: res ? res.dmg : 0, hits: res && res.hits ? res.hits : [], fReward: res ? (res.fReward || null) : null, units: res ? res.units : {} };
    });
    return { round: d.round, sub: d.sub, players, fields, results: d.results };
  }
  // 原地深度恢复：把 src 的数据写回 dst 现有对象/数组里（保持 g、d、g.duel、玩家与随从实例引用不变）
  function deepRestore(dst, src) {
    if (Array.isArray(src)) {
      if (!Array.isArray(dst)) return JSON.parse(JSON.stringify(src));
      if (dst.length > src.length) dst.length = src.length;
      for (let i = 0; i < src.length; i++) {
        const s = src[i];
        if (s && typeof s === 'object') dst[i] = deepRestore(dst[i], s);
        else dst[i] = s;
      }
      return dst;
    }
    if (src && typeof src === 'object') {
      if (!dst || typeof dst !== 'object' || Array.isArray(dst)) dst = {};
      for (const k of Object.keys(dst)) if (!(k in src)) delete dst[k];
      for (const k of Object.keys(src)) {
        const s = src[k];
        if (s && typeof s === 'object') dst[k] = deepRestore(dst[k], s);
        else dst[k] = s;
      }
      return dst;
    }
    return src;
  }
  // 小回合全部结算完毕后统一收尾（只在 completed 时执行，抉择暂停/快照重放不会重复扣次数）：
  // 1) 移除本小回合临时属性层（tag:'battle'）并精确还原攻/血；2) 清空本场赠送闪避；3) 持续光环剩余小回合 -1，归零消失
  function finishSubRoundCleanup(g, d) {
    const subRounds = Math.max(1, (g.cfg && g.cfg.subRounds) || 4);
    log(g, `—— 小回合结算收尾：本小回合临时属性恢复，持续光环计时扣减 ——`);
    for (const p of g.players || []) {
      for (const m of (p.minions || [])) {
        if (m._dodgeGranted) { delete m._dodgeGranted; delete m._dodgeLeft; }
        const bIds = (m.mods || []).filter(x => x.tag === 'battle').map(x => x.id);
        for (const id of bIds) removeStatMod(m, id);
        m.hp = m.maxHp;
      }
      if (Array.isArray(p.fieldAuras) && p.fieldAuras.length) {
        const keep = [];
        for (const au of p.fieldAuras) {
          au.leftSubs = (au.leftSubs != null ? au.leftSubs : subRounds * 2) - 1;
          if (au.leftSubs > 0) keep.push(au);
          else log(g, `持续法术「${au.src}」在战场 ${au.fieldId} 的持续大回合已结束，光环消散`, p.id);
        }
        p.fieldAuras = keep;
      }
    }
  }

  function runResolutionPass(g, session) {
    // 回滚到结算前快照（原位深度恢复，外部持有的 d / 玩家 / 随从引用全部保持有效）
    deepRestore(g, session.snap);
    const d = g.duel;
    d.revealed = true; d.resolving = true; d.results = []; delete d.pendingChoice; delete d.pausedField;
    duelSessions.set(d, session);
    uidSeq = session.uidSeq; modSeq = session.modSeq;

    rngTape = session.tape; rngPos = 0; rngRecord = (session.tape.length === 0);
    session.tokenOrd = 0;
    battleSession = session;
    const results = [];
    let completed = false, pauseReq = null;
    try {
      applyDuelTech(g, d);
      d._control = computeControl(g, d);
      g._subAliveIds = (session.subAliveIds || g.players.filter(p => p.alive).map(p => p.id)).slice();
      // #35 战场顺序严格按 d.fields 数组顺序（含三人局淘汰后 A→F→B 的特殊顺序），与前端时间轴一致
      const order = d.fields.slice();
      for (const f of order) {
        session.currentFieldId = f.id;
        results.push(resolveField(g, f, d));
        settlePendingCards(g);
      }
      completed = true;
    } catch (e) {
      if (e && e.__battleChoicePause) pauseReq = e.req;
      else { throw e; }
    } finally {
      rngTape = null; rngRecord = false; battleSession = null;
      delete g._subAliveIds; delete g._currentResolvingFieldId;
      delete d._control;
    }
    d.results = results;
    if (completed) {
      d.resolving = false;
      delete d.pendingChoice; delete d.pausedField;
      duelSessions.delete(d);
      finishSubRoundCleanup(g, d);
      d.history.push(buildHistoryEntry(g, d));
      // #28 不在这里直接切 phase='over'（否则玩家看不到本小回合结算流程），先记 pendingWinner，nextSub 时再判胜
      const aliveLeft = g.players.filter(p => p.alive);
      if (aliveLeft.length <= 1) {
        g.pendingWinner = aliveLeft[0] ? aliveLeft[0].id : -1;
        log(g, `<b style="color:#f1c40f">${aliveLeft[0] ? aliveLeft[0].name + ' 已决出最终胜负' : '双方基地同归于尽'}，请先查看本场结算流程，确认结果后进入胜利页</b>`);
      } else delete g.pendingWinner;
      return { ok: true, done: true };
    }
    d.pendingChoice = pauseReq;
    d.pausedField = session.currentFieldId || (pauseReq && pauseReq.fieldId) || null;
    return { ok: true, done: false, pendingChoice: pauseReq };
  }
  function revealAndResolve(g, opts) {
    const d = g && g.duel;
    if (!d) return { ok: false, msg: '当前不在决斗阶段' };
    // 是否允许重复揭晓由上层（Actions.resolve / setReady）把关；引擎层每次未在处理中调用都视为新的一轮结算
    // 已在进行中：继续跑当前快照会话（供恢复 / 重入）
    let session = duelSessions.get(d);
    if (!d.resolving || !session) {
      cleanStalePicks(g);
      session = {
        snap: JSON.parse(JSON.stringify(g)),
        uidSeq, modSeq,
        tape: [], decisions: {},
        auto: !!(opts && opts.autoChoice),
        tokenOrd: 0, currentFieldId: null,
        subAliveIds: g.players.filter(p => p.alive).map(p => p.id),   // #34 本小回合参战资格名单冻结
      };
      duelSessions.set(d, session);
      // 新一次结算：所有人确认标记清零
      g.players.forEach(p => { p.duelConfirm = false; });
    }
    return runResolutionPass(g, session);
  }
  // 玩家在战斗结算触发抉择时提交所选索引数组（严格校验，不合法则拒绝并保持等待，不乱选）
  function submitBattleChoice(g, pid, choices, opts) {
    const d = g && g.duel;
    if (!d || !d.revealed || !d.pendingChoice) return { ok: false, msg: '当前没有等待选择的结算抉择' };
    const pc = d.pendingChoice;
    const isHostOverride = !!(opts && opts.host);
    if (!isHostOverride && pc.pid !== pid) return { ok: false, msg: `该抉择需要由 ${g.players[pc.pid] ? g.players[pc.pid].name : '对应玩家'} 本人选择` };
    const ownerPid = pc.pid;
    const sel = validChoiceIndices(pc.choices, pc.count, pc.repeat, choices);
    if (!sel) return { ok: false, msg: `请选择 ${pc.count} 项有效选项${pc.repeat ? '（可重复）' : '（不可重复）'}` };
    const enabledCount = pc.choices.filter(c => c.enabled !== false).length;
    if (enabledCount >= pc.count) {
      for (const i of sel) {
        if (!pc.choices[i] || pc.choices[i].enabled === false) return { ok: false, msg: '所选选项当前条件未满足，请换一项' };
      }
    }
    let session = duelSessions.get(d);
    if (!session) {
      // 极端恢复（如进程重启丢了内存快照）：无法重放前半段，记录所选效果日志并把剩余未结算战场自动跑完
      session = { snap: JSON.parse(JSON.stringify(g)), uidSeq, modSeq, tape: [], decisions: {}, auto: true, tokenOrd: 0 };
    }
    session.decisions[pc.token] = sel;
    // 重放前先把 pendingChoice 清掉，防止旧引用残留
    d.pendingChoice = null;
    return runResolutionPass(g, session);
  }
  // 自动完成当前未决的所有抉择（服务端玩家 / 电脑兜底 / 模拟测试用）：每次挑第一个满足条件的选项
  function autoResolveDuelChoices(g, maxSteps) {
    let n = 0;
    while (g && g.duel && g.duel.pendingChoice && n++ < (maxSteps || 64)) {
      const pc = g.duel.pendingChoice;
      const enabled = pc.choices.filter(c => c.enabled !== false).map(c => c.index);
      const allIdx = pc.choices.map(c => c.index);
      const pool = enabled.concat(allIdx.filter(i => !enabled.includes(i)));
      const sel = [];
      if (pool.length) for (let i = 0; i < pc.count; i++) sel.push(pc.repeat ? pool[i % pool.length] : pool[i]);
      const r = submitBattleChoice(g, pc.pid, sel, { host: true });
      if (!r.ok) break;
    }
    return { ok: !g.duel || !g.duel.pendingChoice };
  }
  function duelAllConfirmed(g) {
    const alive = (g.players || []).filter(p => p.alive);
    return alive.length > 0 && alive.every(p => p.duelConfirm) && !(g.duel && (g.duel.resolving || g.duel.pendingChoice));
  }

  // 进化后同步新形态的常驻被动字段（避免进化丢失受击回血/暴击等卡面机制）
  function copyPassiveStatics(m, target) {
    const bools = ['healOnHit', 'firstStrike', 'doubleAttack', 'immuneLethal', 'pierce', 'silenceEnemy', 'nullifySpell', 'disarmEnemy', 'firstAttackBase', 'doubleBaseDmg', 'winHealRemain', 'winHealAtk', 'winNoBase', 'loseBaseDmg', 'loseToHeal', 'surviveWin', 'baseImmune', 'noEnemyHeal', 'round1NoAtk', 'round2Crush', 'growAtkOnHit'];
    const nums = ['defense', 'dodge', 'dodgeP', 'immuneHits', 'immuneLethalP', 'reflect', 'reflectN', 'reviveP', 'critP', 'healOnHurt', 'firstHitReduce', 'extraBaseDmg', 'winHealBase', 'loseReduce', 'capHit', 'spellDmg'];
    for (const k of bools) m[k] = !!target[k];
    for (const k of nums) m[k] = target[k] || 0;
    m.atkFormula = target.atkFormula || null; m.hpFormula = target.hpFormula || null;
    m.enemyAura = target.enemyAura || null; m.tags = (target.tags || []).slice();
  }

  function applyWin(g, m, owner) {
    m.wins++;
    if (m.grow && !m.growOnEnd) {
      log(g, `成长触发（累计第 ${m.wins} 次获胜）：「${m.name}」开始成长进化`);
      growMinion(g, m, owner, null, '获胜成长');
    }
    if (m.evo && m.wins >= m.evo.wins) {
      const target = byId(m.evo.toId || m.evo.to);
      if (target && target.type === 'minion') {
        transformMinionToCard(g, m, target, { inBattle: false });
        m.wins = 0;
        log(g, `<b style="color:#f1c40f">进化！「${m.name}」重生</b>`);
      }
    }
  }

  function checkWinner(g) {
    const alive = g.players.filter(p => p.alive);
    if (alive.length <= 1) {
      g.phase = 'over';
      g.winner = alive[0] ? alive[0].id : null;
      delete g.pendingWinner;
      log(g, alive[0] ? `<b style="color:#2ecc71">${alive[0].name} 获胜！</b>` : '全员同归于尽，平局。');
      return true;
    }
    return false;
  }

  function nextSub(g) {
    const d = g.duel;
    if (g.phase !== 'duel') return;
    if (d.resolving || d.pendingChoice) return;   // 抉择未完成不允许跳过结算
    // #28 胜负已分出时先展示完整结算流程，等确认结果进入下一小回合时才弹出胜利页
    if (checkWinner(g)) return;
    delete g.pendingWinner;
    if (g._undo) g._undo = {};   // 跨小回合快照作废
    duelSessions.delete(d);
    d.revealed = false; d.results = null; d.resolving = false;
    delete d.pendingChoice; delete d.pausedField;
    // 新小回合：全员重新准备与重新确认结算
    g.players.forEach(p => { p.duelReady = false; p.duelConfirm = false; });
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

  // 结算流程时间线（前端逐条播放 / 服务器自动进入下一小回合的延时都以此为准）：
  // 每场 1 步「亮出该战场」+ 每条时间线事件按权重占拍（施法 3 拍、触发/效果 2 拍、伤害 1 拍）+ 1 步收尾显示胜负结果；
  // FLOW_STEP_MS 与 web/js/cardview.js 的 FLOW_MS 保持一致
  const FLOW_STEP_MS = 520;
  function flowEvWeight(e) {
    if (!e) return 1;
    if (e.kind === 'cast') return 4;   // 法术卡 + 完整效果文字：停留最久，方便读完
    if (e.kind === 'trig') return 3;   // 战吼 / 亡语 / 装备 / 光环触发 + 效果文字
    if (e.kind === 'fx') return 2;     // 效果结果（增益 / 削弱 / 资源 / 召唤等）
    return 1;                           // 伤害 / 基地伤害
  }
  function flowPlanFor(g) {
    const d = g && g.duel;
    const order = d && Array.isArray(d.fields) ? d.fields.map(f => f.id) : [];
    let cursor = 1; const list = []; const map = {};
    for (const id of order) {
      const res = d && Array.isArray(d.results) ? (d.results.find(r => r.field === id) || null) : null;
      const tl = res ? (Array.isArray(res.timeline) ? res.timeline : (res.events || [])) : [];
      const weights = tl.map(flowEvWeight);
      const span = 2 + weights.reduce((a, b) => a + b, 0);
      const item = { fieldId: id, start: cursor, span, evCount: tl.length, weights };
      list.push(item); map[id] = item; cursor += span;
    }
    return { list, map, total: cursor - 1 };
  }
  function duelFlowSteps(g) { return flowPlanFor(g).total; }
  function duelFlowMs(g) { return duelFlowSteps(g) * FLOW_STEP_MS; }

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
    RARITY_CN, TYPE_CN, KW_CN, FACTION_CN, SELL, UPGRADE_COST, MINION_CAP, TECH_TIERS, RARITY_W,
    fieldResultText, fieldDamageLines, fieldEventLines, eventLine, flowEvWeight, fieldRewardText, fxText, TRIG_CN, FLOW_STEP_MS, flowPlanFor, duelFlowSteps, duelFlowMs,
    newGame, setRace, startAdventure, currentEvent, choose, allChosen, revealEvent, nextEvent,
    startPrep, draw, drawCost, upgrade, upgradeCost, isSkillRarity, sell, sellPending, discardPending, equip, unequip, discardMinion, replaceDraw, sortHand,
    minionSlotCount, removalFreesSlot, synthGroups, combine,
    startDuel, assign, cast, allAssigned, unfilledSlots, blockingSlots, canFreeRecruit, revealAndResolve, submitBattleChoice, autoResolveDuelChoices, duelAllConfirmed, nextSub, fieldsOf, minionUsable,
    buildFields, byId, cardsOf, pick, shuffle, makeInstance, removeCard,
    equipSlotsOf, refreshEquipRoundMods, expireRoundMods, addStatMod, removeStatMod, recomputeStats,
    statBreakdownText, modSourceLabel: sourceLabelOf,
    investMinion, feedMinion, investInfoOf, eatFilterOf, eatMatches,
    applyOverrides, applyEffects, checkWinner, log, syncUidSeq,
    equipFullText, reviveHpFor, reviveBasePoints, isGrowOnEndText,
    transformMinionToCard, growMinion, GROWTH_CHAIN, nextFieldIdOf, strike,
  };
})();
