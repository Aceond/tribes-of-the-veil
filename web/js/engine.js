/* 种族纷争 · 规则引擎
 * 纯逻辑，不碰 DOM。所有随机走 R()，方便测试。
 */
window.Engine = (function () {
  'use strict';

  const RARITY_W = { common: 60, rare: 25, epic: 10, legend: 4, mythic: 1 };
  const SELL = { common: 1, rare: 2, epic: 3, legend: 5, mythic: 8 };
  // 每名随从一生只能升一次「一级」。传说 / 神话额外强化技能，所以价钱更高。
  const UPGRADE_COST = { common: 4, rare: 4, epic: 4, legend: 6, mythic: 6 };
  const UP_ATK = 2, UP_HP = 2;
  const RARITY_CN = { common: '普通', rare: '稀有', epic: '史诗', legend: '传说', mythic: '神话' };
  const TYPE_CN = { minion: '随从', spell: '法术', equip: '装备' };
  const SPEED_CN = { 1: '瞬发', 2: '快速', 3: '中速', 4: '缓速', 5: '蓄力' };
  // 随从上限：固定 10 张。备战期靠抽卡补到 10，决斗期满员就只能替换。
  const MINION_CAP = 10;

  const KW_CN = {
    first: '先攻', shield: '圣盾', poison: '剧毒', lifesteal: '吸血', rebirth: '复生',
    tough: '坚韧', wind: '风怒', guard: '护卫', battlecry: '战吼', deathrattle: '亡语',
    enrage: '激怒', sac: '献祭', grow: '成长', evo: '进化',
  };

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
  function cardsOf(race, type) { return (window.CARDS || []).filter(c => c.race === race && c.type === type); }
  function towerById(id) { return (window.TOWERS || []).find(t => t.id === id); }

  // ───────── 卡牌实例 ─────────
  function makeMinion(card) {
    return {
      uid: uid(), cardId: card.id, name: card.name, rarity: card.rarity, race: card.race,
      atk: card.atk, hp: card.hp, maxHp: card.hp, level: 0, wins: 0,
      kw: (card.kw || []).slice(), fx: (card.fx || []).map(f => ({ ...f })),
      grow: card.grow || null, evo: card.evo || null, text: card.text || '',
      equips: [], cdRound: -99, shieldUsed: false, rebirthUsed: false,
    };
  }
  function makeSpell(card) {
    return {
      uid: uid(), cardId: card.id, name: card.name, rarity: card.rarity, race: card.race, type: 'spell',
      fx: (card.fx || []).map(f => ({ ...f })), text: card.text || '',
      speed: card.speed || 3,
    };
  }
  function makeEquip(card) {
    return { uid: uid(), cardId: card.id, name: card.name, rarity: card.rarity, race: card.race, type: 'equip', fx: (card.fx || []).map(f => ({ ...f })), text: card.text || '' };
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
      subRounds: 3, cooldownMode: 'round', allowEmpty: true, minMinions: 10,
      twoPlayerThreeLanes: true,
      // 决胜期：从第 suddenFrom 大回合起，所有随从攻击力每大回合 +(round - suddenFrom + 1)
      suddenFrom: 6, suddenStep: 1,
    }, cfg || {});
    const g = {
      cfg: c, phase: 'setup', log: [], logMeta: [],
      players: [], adventure: null, prep: null, duel: null, winner: null,
    };
    for (let i = 0; i < c.playerCount; i++) {
      g.players.push({
        id: i, name: '玩家' + (i + 1), race: null,
        gold: c.startGold, hp: c.startHp, maxHp: c.startHp,
        towers: [], minions: [], spells: [], equips: [],
        pity: 0, freeDraws: 0, alive: true,
      });
    }
    return g;
  }

  function setRace(g, pid, race) {
    const p = g.players[pid];
    p.race = race;
    // 起始牌：3 张本族普通随从 + 1 张本族普通法术
    const commons = cardsOf(race, 'minion').filter(c => c.rarity === 'common');
    shuffle(commons).slice(0, 3).forEach(c => p.minions.push(makeMinion(c)));
    const sp = cardsOf(race, 'spell').filter(c => c.rarity === 'common');
    p.spells.push(makeSpell(pick(sp)));
  }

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
    const groups = window.EVENT_GROUPS || [];
    const count = Math.max(1, Math.ceil((Number(g.cfg.eventCount) || 10) / 10));
    const deck = shuffle(groups).slice(0, count).flatMap(group => group.events.map(e => `${group.id}:${e.n}`));
    g.adventure = { deck, idx: 0, choices: {}, revealed: false, results: null };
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
    if (!e) {
      // 兼容已开始的旧存档，直到该局跑团结束。
      const old = (window.EVENTS || []).find(x => x.id === id);
      if (!old) return null;
      const options = old.options.map(o => ({ label: o.label, effects: o.ok }));
      while (options.length < 4) options.push({ label: ['观察情况', '整理补给', '原地休整', '记下见闻'][options.length], effects: [{ t: 'gold', n: 1 }] });
      return { ...old, options: options.slice(0, 4) };
    }
    const p = g.players[pid];
    if (p && e.when && !conditionMet(p, e.when)) {
      const choices = [ ['沿路拾取补给', 'gold', 1], ['扎营修缮', 'hp', 1], ['整理交易凭证', 'free', 1], ['记下旧路标并离开', 'gold', 0] ];
      return { title: e.title, theme: group.name, text: e.miss.note, options: choices.map(([label,t,n]) => ({ label, effects: [...e.miss.fx, ...(n ? [{t,n}] : [])] })) };
    }
    return { title: e.title, theme: group.name, text: e.bg, options: e.opts.map(o => ({ ...o, locked: !!p && ((o.need && !conditionMet(p, o.need)) || (o.closed && conditionMet(p, o.closed))) })) };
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
      a.results[p.id] = { optIdx: oi, applied, long: opt.long, bonus: hidden?.why, view: { ...view, options: view.options.map(({ label, locked }) => ({ label, locked })) } };
    }
    const ev = currentEvent(g);
    if (ev) log(g, `<b>事件「${ev.title}」</b>揭晓。`);
  }
  function nextEvent(g) {
    const a = g.adventure;
    a.idx++; a.choices = {}; a.revealed = false; a.results = null;
    if (a.idx >= a.deck.length) startPrep(g);
  }

  // ───────── 效果结算 ─────────
  function applyEffects(g, p, fxList) {
    const out = [];
    for (const f of fxList || []) {
      switch (f.t) {
        case 'gold':
          p.gold = Math.max(0, p.gold + f.n);
          out.push(`金币 ${f.n > 0 ? '+' : ''}${f.n}`);
          break;
        case 'hp':
          p.hp = Math.min(p.maxHp, p.hp + f.n);
          if (p.hp <= 0) p.hp = 1; // 跑团阶段不致死
          out.push(`基地生命 ${f.n > 0 ? '+' : ''}${f.n}`);
          break;
        case 'tower': {
          const t = towerById(f.id);
          if (t && p.towers.length < 3) { p.towers.push({ id: t.id, uses: t.uses, max: t.uses }); out.push(`获得防御塔「${t.name}」`); }
          else if (t) out.push(`防御塔已满（3 座），「${t.name}」作废`);
          break;
        }
        case 'rep': {
          const rep = p.rep || (p.rep = {});
          rep[f.faction] = Math.max(-5, Math.min(5, (rep[f.faction] || 0) + f.n));
          break;
        }
        case 'flag': (p.flags || (p.flags = {}))[f.name] = true; break;
        case 'unflag': if (p.flags) delete p.flags[f.name]; break;
        case 'card': {
          for (let i = 0; i < (f.n || 1); i++) {
            const rarity = ({ c: 'common', r: 'rare', e: 'epic', l: 'legend', m: 'mythic' })[f.rarity] || f.rarity;
            const c = f.race ? pick((window.CARDS || []).filter(c => c.race === f.race)) : rollCard(g, p, f.pool, rarity);
            if (c) { pushCard(p, c); out.push(`获得「${c.name}」`); }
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
            m.atk = Math.max(0, m.atk + f.a); m.hp += f.h; m.maxHp += f.h;
            if (m.hp < 1) m.hp = 1;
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
    let cands = (window.CARDS || []);
    if (pool === 'neutral') cands = cands.filter(c => c.race === 'neutral');
    else if (pool === 'minion') cands = cands.filter(c => c.race === p.race && c.type === 'minion');
    else if (pool === 'spell') cands = cands.filter(c => c.race === p.race && c.type === 'spell');
    else if (pool === 'equip') cands = cands.filter(c => (c.race === p.race || c.race === 'neutral') && c.type === 'equip');
    else cands = cands.filter(c => c.race === p.race || c.race === 'neutral');
    if (rarity) cands = cands.filter(c => c.rarity === rarity);
    if (!cands.length) return null;
    const want = rarity || rollRarity(p.pity);
    let pool2 = cands.filter(c => c.rarity === want);
    if (!pool2.length) pool2 = cands;
    return pick(pool2);
  }

  function pushCard(p, card) {
    const inst = makeInstance(card);
    if (card.type === 'minion') p.minions.push(inst);
    else if (card.type === 'spell') p.spells.push(inst);
    else p.equips.push(inst);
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
  function startPrep(g) {
    g.phase = 'prep';
    g.prep = { active: pid0(g) };
    log(g, '<b>备战阶段开始</b>：抽卡、装备、升级、出售。');
  }
  function pid0(g) { const p = g.players.find(x => x.alive); return p ? p.id : 0; }

  function drawCost(g, p) {
    const watch = p.towers.find(t => t.id === 'watch' && t.uses > 0);
    return watch ? 1 : g.cfg.drawCost;
  }

  // 抽卡。决斗期也能抽；随从数已满 10 时，抽到的随从要替换掉指定的旧随从。
  // replaceUid：要被替换掉的随从 uid（不传则满员时拒抽，除非是中立 / 装备 / 法术池）
  function draw(g, pid, pool, replaceUid) {
    const p = g.players[pid];
    const cost = drawCost(g, p);
    const poolIsMinion = pool === 'minion' || pool === 'neutral' || pool === 'any';
    if (poolIsMinion && p.minions.length >= MINION_CAP) {
      if (!replaceUid) return { ok: false, msg: `随从已满 ${MINION_CAP} 张，请先选择要替换的随从` };
      if (!p.minions.some(x => x.uid === replaceUid)) return { ok: false, msg: '要替换的随从不存在' };
      // 正在战场上的随从不能当替换目标，否则会把已派出的兵抽走
      if (g.duel && !g.duel.revealed) {
        const onField = Object.values(g.duel.picks).some(o => o[pid] && o[pid].minion === replaceUid);
        if (onField) return { ok: false, msg: '该随从本小回合已派出，换一个' };
      }
    }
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
    let replaced = null;
    if (card.type === 'minion' && p.minions.length >= MINION_CAP) {
      replaced = p.minions.find(x => x.uid === replaceUid) || null;
      if (replaced) {
        // 被替换掉的随从如果带着装备，装备退回装备栏（与出售一致）
        if (replaced.equips && replaced.equips.length) replaced.equips.forEach(e => p.equips.push(e));
        p.minions.splice(p.minions.indexOf(replaced), 1);
      }
    }
    const inst = pushCard(p, card);
    const watch = p.towers.find(t => t.id === 'watch' && t.uses > 0);
    if (watch) watch.uses--;
    log(g, replaced
      ? `${p.name} 抽到「${card.name}」，替换掉「${replaced.name}」（${RARITY_CN[card.rarity]}）`
      : `${p.name} 抽到「${card.name}」（${RARITY_CN[card.rarity]}）`, pid);
    return { ok: true, card: inst, replaced: replaced ? { uid: replaced.uid, name: replaced.name } : null };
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

  // 传说 / 神话的技能强化：战吼、亡语、激怒、光环三类都抬一档。
  // 纯 keyword（先攻 / 圣盾 / 剧毒…）的随从换成等值的先攻 + 坚韧，保证「升了就变强」。
  function upgradeSkill(m) {
    const bumpable = ['atk', 'hp', 'heal', 'gold', 'draw', 'free', 'siege', 'dmg', 'weak', 'enrage'];
    let touched = false;
    for (const fx of m.fx) {
      if (!bumpable.includes(fx.op)) continue;
      fx.n += 1;
      touched = true;
    }
    if (!touched) {
      // 纯关键字随从：按强度顺位补一个还没有的强力关键字
      const pickOne = ['shield', 'lifesteal', 'rebirth', 'poison', 'first', 'tough'].find(k => !m.kw.includes(k));
      if (pickOne) m.kw.push(pickOne);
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
    shield: () => '获得圣盾', poison: () => '获得剧毒', first: () => '获得先攻',
    lifesteal: () => '获得吸血', rebirth: () => '获得复生', wind: () => '获得风怒',
    tough: () => '获得坚韧', guard: () => '获得护卫',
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
    const simple = (m.kw || []).filter(k => !['battlecry', 'deathrattle', 'enrage', 'sac', 'grow', 'evo'].includes(k));
    for (const k of simple) parts.push(KW_CN[k] || k);
    if (m.grow) parts.push(`成长：每获胜一次，永久 +${m.grow.a}/+${m.grow.h}`);
    if (m.evo) parts.push(`进化：累计获胜 ${m.evo.wins} 场后进化为「${m.evo.to}」`);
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
    return { ok: true, gain };
  }

  function equip(g, pid, equipUid, minionUid) {
    const p = g.players[pid];
    const e = p.equips.find(x => x.uid === equipUid);
    const m = p.minions.find(x => x.uid === minionUid);
    if (!e || !m) return { ok: false, msg: '目标不存在' };
    // 装备永久固定在随从上：一件不可换、不可脱
    if (m.equips.length >= 1) return { ok: false, msg: '这名随从已经带了一件装备，装备不可更换' };
    p.equips.splice(p.equips.indexOf(e), 1);
    m.equips.push(e);
    for (const f of e.fx) {
      if (f.op === 'atk') m.atk = Math.max(0, m.atk + f.n);
      else if (f.op === 'hp') { m.hp += f.n; m.maxHp += f.n; }
      else if (f.trigger === 'aura' && !m.kw.includes(f.op)) m.kw.push(f.op);
    }
    log(g, `${p.name} 给「${m.name}」装上「${e.name}」（永久绑定）`, pid);
    return { ok: true };
  }

  // 装备一旦装上就永久绑定，不再支持脱下
  function unequip() {
    return { ok: false, msg: '装备已永久绑定在随从上，不能脱下或更换' };
  }

  // 保底：补齐到 minMinions 张随从
  function topUpMinions(g, pid) {
    const p = g.players[pid];
    const need = g.cfg.minMinions - p.minions.length;
    if (need <= 0) return 0;
    const commons = cardsOf(p.race, 'minion').filter(c => c.rarity === 'common');
    for (let i = 0; i < need; i++) p.minions.push(makeMinion(pick(commons)));
    log(g, `${p.name} 保底补发 ${need} 张随从`);
    return need;
  }

  // ───────── 阶段三：决斗 ─────────
  function buildFields(g) {
    const ps = g.players.filter(p => p.alive).map(p => p.id);
    const fields = [];
    const n = ps.length;
    if (n === 2) {
      const lanes = g.cfg.twoPlayerThreeLanes ? 3 : 1;
      for (let i = 0; i < lanes; i++) fields.push({ id: 'ABCDEFG'[i], players: ps.slice(), melee: false });
    } else if (n === 3) {
      // 三人局：A/B/C 两两互打 + F 三人循环（每小回合轮换起始玩家）
      fields.push({ id: 'A', players: [ps[0], ps[1]], melee: false });
      fields.push({ id: 'B', players: [ps[0], ps[2]], melee: false });
      fields.push({ id: 'C', players: [ps[1], ps[2]], melee: false });
      fields.push({ id: 'F', players: ps.slice(), melee: true, cycle: true, order: ps.slice() });
    } else if (n === 4) {
      // 四人局：正方形四条边 A 甲乙 / B 乙丙 / C 丙丁 / D 丁甲，中间 F 四人循环
      // 不设对角线 —— 每人正好 2 条边 + F = 3 个战场
      const [jia, yi, bing, ding] = ps;
      fields.push({ id: 'A', players: [jia, yi], melee: false });    // 左边
      fields.push({ id: 'B', players: [yi, bing], melee: false });   // 下边
      fields.push({ id: 'C', players: [bing, ding], melee: false }); // 右边
      fields.push({ id: 'D', players: [ding, jia], melee: false });  // 上边
      fields.push({ id: 'F', players: ps.slice(), melee: true, cycle: true, order: ps.slice() });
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
    d.fields = buildFields(g);
    d.picks = {};
    for (const f of d.fields) d.picks[f.id] = {};
    log(g, `<b>战场重新编组</b>：剩余 ${ps.length} 人，共 ${d.fields.length} 个战场`);
    return true;
  }

  function startDuel(g) {
    g.players.forEach(p => { if (p.alive) topUpMinions(g, p.id); });
    g.phase = 'duel';
    g.duel = { round: 1, sub: 1, fields: buildFields(g), picks: {}, revealed: false, results: null, history: [] };
    g.duel.picks = {};
    for (const f of g.duel.fields) g.duel.picks[f.id] = {};
    startRound(g);
    log(g, '<b>决斗阶段开始</b>');
  }

  function startRound(g) {
    const d = g.duel;
    d.sub = 1;
    // 圣光塔：回合开始回血
    for (const p of g.players) {
      if (!p.alive) continue;
      const t = p.towers.find(x => x.id === 'light' && x.uses > 0);
      if (t) { p.hp = Math.min(p.maxHp, p.hp + 1); t.uses--; log(g, `${p.name} 的圣光塔生效，基地 +1`); }
      // 献祭塔
      if (p.hp <= 5 && p.towers.some(x => x.id === 'sac') && !p._sacDone) {
        p._sacDone = true;
        p.minions.forEach(m => { m.atk += 2; });
        log(g, `${p.name} 的献祭塔触发，全体随从 +2 攻`);
      }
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

  function cast(g, pid, fieldId, spellUid) {
    const d = g.duel;
    if (d.revealed) return { ok: false, msg: '本小回合已揭晓' };
    const f = d.fields.find(x => x.id === fieldId);
    if (!f || !f.players.includes(pid)) return { ok: false, msg: '不属于该战场' };
    const p = g.players[pid];
    if (spellUid) {
      const sp = p.spells.find(x => x.uid === spellUid);
      if (!sp) return { ok: false, msg: '法术不存在' };
      // 法术和随从同一套冷却：本大回合用过就不能再用，大回合结束刷新
      if (sp.cdRound === d.round) return { ok: false, msg: '该法术本大回合已用过，大回合结束后刷新' };
      // 同一小回合不能把同一个法术派到两个战场
      for (const fid of Object.keys(d.picks)) {
        const pk = d.picks[fid][pid];
        if (pk && pk.spell === spellUid && fid !== fieldId) return { ok: false, msg: '该法术已派往其他战场' };
      }
    }
    d.picks[fieldId][pid] = Object.assign(d.picks[fieldId][pid] || {}, { spell: spellUid || null });
    return { ok: true };
  }

  function allAssigned(g) {
    const d = g.duel;
    for (const f of d.fields) {
      for (const pid of f.players) {
        if (!g.players[pid].alive) continue;
        const pk = d.picks[f.id][pid];
        if (!pk || !pk.minion) {
          if (!g.cfg.allowEmpty) return false;
        }
      }
    }
    return true;
  }

  // 塔消耗
  function useTower(p, id) {
    const t = p.towers.find(x => x.id === id && x.uses > 0);
    if (t) { t.uses--; return true; }
    return false;
  }
  function hasTower(p, id) { return p.towers.some(x => x.id === id && (x.uses > 0 || x.max === 0)); }

  // 基地受伤。minDmg：随从自杀式攻击至少造成的伤害，防止对局僵死
  function damageBase(g, target, dmg, sourcePlayer, note, minDmg) {
    let d = dmg;
    if (d > 0 && hasTower(target, 'wall') && useTower(target, 'wall')) { d -= 1; note.push(`壁垒塔 -1`); }
    if (d < 0) d = 0;
    if (minDmg && d < minDmg) d = minDmg;
    target.hp -= d;
    log(g, `${target.name} 基地 -${d}${note.length ? '（' + note.join('，') + '）' : ''}`);
    if (target.hp <= 0 && target.alive) {
      target.alive = false; target.hp = 0;
      log(g, `<b style="color:#e74c3c">${target.name} 的基地被摧毁！</b>`);
    }
    return d;
  }

  function healBase(p, n) { p.hp = Math.min(p.maxHp, p.hp + n); }

  // 单次打击
  function strike(g, attacker, defender, aOwner, dOwner, ctx) {
    let dmg = attacker._atkNow;
    if (dmg <= 0) return;
    const note = [];
    if (defender._shieldNow) { defender._shieldNow = false; note.push('圣盾抵消'); log(g, `「${defender.name}」的圣盾抵消了伤害`); return; }
    if (defender._toughNow && dmg > 0) { dmg -= 1; if (dmg < 0) dmg = 0; }
    if (dmg > 0) {
      defender.hp -= dmg;
      if (attacker._poisonNow) { defender.hp = 0; note.push('剧毒'); }
      if (attacker._lifestealNow) { healBase(aOwner, dmg); note.push(`吸血 +${dmg}`); }
      if (defender._enrageNow > 0) { defender._atkNow += defender._enrageNow; }
    }
    log(g, `「${attacker.name}」→「${defender.name}」造成 ${dmg} 伤害${note.length ? '（' + note.join('，') + '）' : ''}`);
  }

  function checkDeath(g, m, owner, ctx) {
    if (m.hp > 0) return false;
    if (m._rebirthNow) { m._rebirthNow = false; m.hp = 1; log(g, `「${m.name}」复生`); return false; }
    // 亡语
    for (const f of m.fx) {
      if (f.trigger !== 'deathrattle') continue;
      if (f.op === 'siege') {
        const others = ctx.fieldPlayers.filter(x => x !== owner);
        others.forEach(tid => {
          const note = [];
          damageBase(g, g.players[tid], f.n, owner, note);
        });
      } else if (f.op === 'heal') healBase(owner, f.n);
      else if (f.op === 'gold') owner.gold += f.n;
      else if (f.op === 'dmg') {
        const others = ctx.fieldPlayers.filter(x => x !== owner);
        others.forEach(tid => {
          const om = ctx.units[tid];
          if (om && om.hp > 0) { om.hp -= f.n; log(g, `亡语：「${m.name}」对「${om.name}」造成 ${f.n} 伤害`); }
        });
      }
    }
    log(g, `「${m.name}」阵亡`);
    return true;
  }

  function prepareUnit(g, m, owner, enemyPlayers, field) {
    m._atkNow = m.atk;
    m._shieldNow = m.kw.includes('shield');
    m._poisonNow = m.kw.includes('poison');
    m._lifestealNow = m.kw.includes('lifesteal');
    m._toughNow = m.kw.includes('tough');
    m._rebirthNow = m.kw.includes('rebirth');
    m._windNow = m.kw.includes('wind');
    m._enrageNow = (m.fx.find(f => f.op === 'enrage') || {}).n || 0;
    m._firstNow = m.kw.includes('first');
    // 塔
    if (hasTower(owner, 'horn')) { if (useTower(owner, 'horn')) m._atkNow += 1; }
    if (g.duel.sub === 1 && hasTower(owner, 'storm')) { if (useTower(owner, 'storm')) m._firstNow = true; }
    enemyPlayers.forEach(ep => {
      if (hasTower(ep, 'frost')) { if (useTower(ep, 'frost')) m._atkNow = Math.max(0, m._atkNow - 1); }
      if (hasTower(ep, 'arcane')) { if (useTower(ep, 'arcane')) m._firstNow = false; }
    });
    if (m._atkNow < 0) m._atkNow = 0;
    // 决胜期：到指定大回合后，所有随从攻击力每回合递增。
    // 加在「战斗攻击力」上（而不是只加基地伤害），否则在「必须击杀才算胜」的规则下
    // 残局双方都打不死对方，决胜期等于没生效。
    if (g.duel.round >= g.cfg.suddenFrom) {
      m._atkNow += (g.duel.round - g.cfg.suddenFrom + 1) * g.cfg.suddenStep;
    }
  }

  function runBattlecry(g, m, owner, ctx) {
    const blocked = ctx.fieldPlayers.some(pid => hasTower(g.players[pid], 'shadow') && pid !== owner.id);
    for (const f of m.fx) {
      if (f.trigger !== 'battlecry') continue;
      if (blocked && f.op !== 'heal' && f.op !== 'gold') { log(g, `暗影塔：「${m.name}」的战吼被无效化`); continue; }
      applyUnitFx(g, m, owner, f, ctx);
    }
  }

  function applyUnitFx(g, m, owner, f, ctx) {
    if (f.op === 'dmg') {
      ctx.fieldPlayers.filter(x => x !== owner.id).forEach(tid => {
        const om = ctx.units[tid];
        if (om && om.hp > 0) { om.hp -= f.n; log(g, `「${m.name}」对「${om.name}」造成 ${f.n} 伤害`); }
      });
    } else if (f.op === 'siege') {
      ctx.fieldPlayers.filter(x => x !== owner.id).forEach(tid => damageBase(g, g.players[tid], f.n, owner, []));
    } else if (f.op === 'heal') { healBase(owner, f.n); log(g, `「${m.name}」为基地 +${f.n}`); }
    else if (f.op === 'gold') { owner.gold += f.n; }
    else if (f.op === 'atk') { m._atkNow = Math.max(0, m._atkNow + f.n); }
    else if (f.op === 'hp') { m.hp += f.n; }
    else if (f.op === 'shield') m._shieldNow = true;
    else if (f.op === 'poison') m._poisonNow = true;
    else if (f.op === 'first') m._firstNow = true;
    else if (f.op === 'lifesteal') m._lifestealNow = true;
    else if (f.op === 'rebirth') m._rebirthNow = true;
    else if (f.op === 'wind') m._windNow = true;
    else if (f.op === 'tough') m._toughNow = true;
  }

  function runSpell(g, sp, owner, ctx) {
    for (const f of sp.fx) {
      if (f.trigger !== 'cast') continue;
      const mine = ctx.units[owner.id];
      const enemies = ctx.fieldPlayers.filter(x => x !== owner.id);
      switch (f.op) {
        case 'dmg': enemies.forEach(tid => { const om = ctx.units[tid]; if (om && om.hp > 0) { om.hp -= f.n; log(g, `法术「${sp.name}」对「${om.name}」造成 ${f.n} 伤害`); } }); break;
        case 'siege': enemies.forEach(tid => damageBase(g, g.players[tid], f.n, owner, [])); break;
        case 'heal': healBase(owner, f.n); log(g, `法术「${sp.name}」为基地 +${f.n}`); break;
        case 'atk': if (mine) mine._atkNow = Math.max(0, mine._atkNow + f.n); break;
        case 'hp': if (mine) mine.hp += f.n; break;
        case 'weak': enemies.forEach(tid => { const om = ctx.units[tid]; if (om) om._atkNow = Math.max(0, om._atkNow - f.n); }); break;
        case 'gold': owner.gold += f.n; break;
        case 'draw': for (let i = 0; i < f.n; i++) { const c = rollCard(g, owner, 'any'); if (c) pushCard(owner, c); } break;
        case 'freeze': enemies.forEach(tid => { const om = ctx.units[tid]; if (om) om._atkNow = 0; }); break;
        case 'nullify': enemies.forEach(tid => { const pk = g.duel.picks[ctx.field.id][tid]; if (pk && pk.spell) { const ep = g.players[tid]; const s = ep.spells.find(x => x.uid === pk.spell); if (s) { pk.spell = null; log(g, `「${sp.name}」无效化了 ${ep.name} 的法术`); } } }); break;
        default: if (mine) applyUnitFx(g, mine, owner, f, ctx);
      }
    }
  }

  // 结算单个战场，返回该场结果
  function resolveField(g, f, d) {
      const ctx = { field: f, fieldPlayers: f.players.filter(pid => g.players[pid].alive), units: {} };
      // 场上不足 2 名存活参与者：没有对手，本小回合不结算（下一小回合会重排战场）
      if (ctx.fieldPlayers.length < 2) {
        log(g, `战场 ${f.id}：无对手，本小回合不结算`);
        return { field: f.id, winner: null, dmg: 0, units: {} };
      }
      // 装配单位
      for (const pid of ctx.fieldPlayers) {
        const p = g.players[pid];
        const pk = d.picks[f.id][pid] || {};
        const m = pk.minion ? p.minions.find(x => x.uid === pk.minion) : null;
        if (m) {
          ctx.units[pid] = m;
          const enemies = ctx.fieldPlayers.filter(x => x !== pid).map(x => g.players[x]);
          prepareUnit(g, m, p, enemies, f);
          m._owner = pid;
        }
      }
      // 法术：同战场按速度从低到高依次结算。同速双方一起结算，
      // 所以「无效化」这类先手牌必须速度更低，才真的抢在对手前面。
      const casters = ctx.fieldPlayers.map(pid => {
        const pk = d.picks[f.id][pid] || {};
        const sp = pk.spell ? g.players[pid].spells.find(x => x.uid === pk.spell) : null;
        return sp ? { pid, sp } : null;
      }).filter(Boolean).sort((a, b) => (a.sp.speed || 3) - (b.sp.speed || 3));
      for (let i = 0; i < casters.length;) {
        const speed = casters[i].sp.speed || 3;
        let j = i;
        while (j < casters.length && (casters[j].sp.speed || 3) === speed) j++;
        for (const c of casters.slice(i, j)) {
          const p = g.players[c.pid];
          // 同速对手可能已把这张牌无效化掉
          if (!p.spells.some(x => x.uid === c.sp.uid)) continue;
          log(g, `${p.name} 施放「${c.sp.name}」（${SPEED_CN[c.sp.speed] || '中速'}）`);
          runSpell(g, c.sp, p, ctx);
          c.sp.cdRound = d.round;   // 不消耗：本大回合锁定，下个大回合刷新
        }
        i = j;
      }
      // 战吼
      for (const pid of ctx.fieldPlayers) {
        const m = ctx.units[pid];
        if (m && m.hp > 0) runBattlecry(g, m, g.players[pid], ctx);
      }
      // 战斗
      const alive = ctx.fieldPlayers.filter(pid => ctx.units[pid] && ctx.units[pid].hp > 0);
      if (alive.length >= 2) {
        if (f.cycle) {
          // 中央循环场：每人只打「下一个」，单向下手，先手击杀则后手本轮出不了手。
          // 起始下单者每小回合轮换：第 1 小回合 甲→乙→丙(→丁)，第 2 小回合 乙→丙→甲，以此类推。
          const base = f.order || f.players;
          const shift = base.length ? (((d.sub - 1) % base.length) + base.length) % base.length : 0;
          const rotated = base.slice(shift).concat(base.slice(0, shift));
          const order = rotated.filter(pid => ctx.units[pid]);
          for (let i = 0; i < order.length; i++) {
            const aPid = order[i], bPid = order[(i + 1) % order.length];
            const A = ctx.units[aPid], B = ctx.units[bPid];
            if (!A || !B || A.hp <= 0 || B.hp <= 0) continue;
            const aHits = A._windNow ? 2 : 1;
            for (let k = 0; k < aHits && B.hp > 0; k++) strike(g, A, B, g.players[aPid], g.players[bPid], ctx);
            checkDeath(g, B, g.players[bPid], ctx);
          }
          for (const pid of alive) checkDeath(g, ctx.units[pid], g.players[pid], ctx);
        } else if (f.melee && alive.length > 2) {
          // 混战：互相各打一次
          const snap = alive.map(pid => ctx.units[pid]);
          for (const a of snap) for (const b of snap) {
            if (a === b || a.hp <= 0 || b.hp <= 0) continue;
            strike(g, a, b, g.players[a._owner], g.players[b._owner], ctx);
          }
          for (const pid of alive) checkDeath(g, ctx.units[pid], g.players[pid], ctx);
        } else {
          const [p1, p2] = alive;
          const A = ctx.units[p1], B = ctx.units[p2];
          const aFirst = A._firstNow && !B._firstNow;
          const bFirst = B._firstNow && !A._firstNow;
          const aHits = A._windNow ? 2 : 1, bHits = B._windNow ? 2 : 1;
          if (aFirst) {
            for (let i = 0; i < aHits && B.hp > 0; i++) strike(g, A, B, g.players[p1], g.players[p2], ctx);
            if (B.hp > 0) for (let i = 0; i < bHits && A.hp > 0; i++) strike(g, B, A, g.players[p2], g.players[p1], ctx);
          } else if (bFirst) {
            for (let i = 0; i < bHits && A.hp > 0; i++) strike(g, B, A, g.players[p2], g.players[p1], ctx);
            if (A.hp > 0) for (let i = 0; i < aHits && B.hp > 0; i++) strike(g, A, B, g.players[p1], g.players[p2], ctx);
          } else {
            // 同时出手：双方都先完成攻击，再判定死亡
            for (let i = 0; i < aHits; i++) strike(g, A, B, g.players[p1], g.players[p2], ctx);
            for (let i = 0; i < bHits; i++) strike(g, B, A, g.players[p2], g.players[p1], ctx);
          }
          checkDeath(g, A, g.players[p1], ctx);
          checkDeath(g, B, g.players[p2], ctx);
        }
      }
      // 胜者：只有「击杀对方」才算赢；双方都存活视为平局（低攻击力下很常见）
      const fielded = ctx.fieldPlayers.filter(pid => ctx.units[pid]);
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
        res.units[pid] = m ? { name: m.name, hp: m.hp, atk: m._atkNow, dead: m.hp <= 0 } : null;
      }
      if (winner !== null) {
        const wm = ctx.units[winner];
        const wp = g.players[winner];
        let dmg = wm._atkNow;
        if (hasTower(wp, 'arrow')) { if (useTower(wp, 'arrow')) { dmg += 1; } }
        // 决胜期加成已在 prepareUnit 里加到随从攻击力上，这里不再重复
        const targets = ctx.fieldPlayers.filter(pid => pid !== winner);
        targets.forEach(tid => {
          const tp = g.players[tid];
          const note = [];
          const dealt = damageBase(g, tp, dmg, wp, note, 1);
          res.dmg += dealt;
          // 荆棘塔
          if (hasTower(tp, 'thorn')) {
            if (useTower(tp, 'thorn')) { wm.hp -= 2; log(g, `荆棘塔：「${wm.name}」受到 2 点伤害`); }
          }
        });
        log(g, `<b>战场 ${f.id}：${wp.name} 的「${wm.name}」获胜，攻击基地 ${dmg}</b>`);
        applyWin(g, wm, wp);
      } else {
        log(g, `战场 ${f.id}：平局，无人攻击基地`);
      }
      // 冷却
      for (const pid of ctx.fieldPlayers) {
        const m = ctx.units[pid];
        if (!m) continue;
        m.cdRound = d.round;
        if (m.hp > 0) { m.hp = m.maxHp; } // 战后回满
        delete m._atkNow; delete m._shieldNow; delete m._poisonNow; delete m._lifestealNow;
        delete m._toughNow; delete m._rebirthNow; delete m._windNow; delete m._enrageNow; delete m._firstNow;
        delete m._owner;
      }
    return res;
  }

  // 结算整个小回合：所有战场按字母顺序依次结算（A → B → C → D → F）。
  // F 是中央循环场，排在最后；它每次内部的起始下单者随小回合轮换。
  // 顺序结算下，前面场次把某人打出场后，他后面本来要参与的场自然结算不了
  // （resolveField 会按存活者过滤），等价于「当场收缩」，不需要额外迁移派兵。
  function revealAndResolve(g) {
    const d = g.duel;
    d.revealed = true;
    d.results = [];
    const order = d.fields.slice().sort((a, b) => String(a.id).localeCompare(String(b.id)));
    for (const f of order) d.results.push(resolveField(g, f, d));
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
        m.cardId = target.id; m.name = target.name; m.rarity = target.rarity;
        m.atk = target.atk + up.a; m.hp = target.hp + up.h; m.maxHp = m.hp;
        m.kw = (target.kw || []).slice(); m.fx = (target.fx || []).map(f => ({ ...f }));
        m.grow = target.grow || null; m.evo = target.evo || null; m.text = target.text || '';
        m.equips = keepEquips; m.level = keepLevel; m.wins = 0;
        m.equips.forEach(e => e.fx.forEach(f => {
          if (f.op === 'atk') m.atk += f.n; else if (f.op === 'hp') { m.hp += f.n; m.maxHp += f.n; }
          else if (f.trigger === 'aura' && !m.kw.includes(f.op)) m.kw.push(f.op);
        }));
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

  return {
    RARITY_CN, TYPE_CN, KW_CN, SPEED_CN, SELL, UPGRADE_COST, MINION_CAP,
    newGame, setRace, startAdventure, currentEvent, choose, allChosen, revealEvent, nextEvent,
    startPrep, draw, drawCost, upgrade, upgradeCost, isSkillRarity, sell, equip, unequip, topUpMinions,
    startDuel, assign, cast, allAssigned, revealAndResolve, nextSub, fieldsOf, minionUsable,
    buildFields, byId, cardsOf, towerById, pick, shuffle, makeInstance, removeCard,
    applyOverrides, applyEffects, checkWinner, log, syncUidSeq,
  };
})();
