/* 种族纷争 · 动作表
 * 服务器（权威）与离线主持台共用同一份，保证两边规则完全一致。
 * 浏览器里挂 window.Actions，Node 里 module.exports。
 */
(function (root) {
  'use strict';

  // 阶段守卫：返回 null 表示放行，否则返回错误信息
  const PHASE = {
    adventure: g => g.phase === 'adventure' ? null : '当前不是跑团阶段',
    prep: g => g.phase === 'prep' ? null : '当前不是备战阶段',
    duel: g => g.phase === 'duel' ? null : '当前不是决斗阶段',
  };

  const ok = extra => Object.assign({ ok: true }, extra || {});

  // 待处理事项锁：备战期超出随从格待丢弃 / 满格抽到随从待选择替换对象，未处理完前其他操作一律等它
  const blockedByPending = (G, pid) => {
    const p = G.players && G.players[pid];
    if (!p) return null;
    if (G.phase === 'prep' && p.discardNeed > 0) return `请先丢弃多余的随从（还需腾出 ${p.discardNeed} 格）`;
    if ((G.phase === 'prep' || G.phase === 'duel') && p.pendingCard) return `请先为刚抽到的「${p.pendingCard.name}」选择要替换的随从`;
    return null;
  };

  // run(E, G, pid, a) —— pid：动作归属的玩家；主持台可指定任意 pid
  const TABLE = {
    // ───── 主持台专属 ─────
    startGame: {
      host: true,
      run(E, G, pid, a) {
        const seats = a.seats || [];
        const cfg = Object.assign({}, a.cfg || {});
        cfg.playerCount = seats.length;
        const g = E.newGame(cfg);
        seats.forEach((s, i) => {
          g.players[i].name = s.name || ('玩家' + (i + 1));
          E.setRace(g, i, s.race);
        });
        E.startAdventure(g);
        return ok({ game: g });
      },
    },
    revealEvent: {
      host: true, phase: 'adventure',
      run(E, G) {
        if (G.adventure.revealed) return { ok: false, msg: '本事件已揭晓' };
        if (!E.allChosen(G)) return { ok: false, msg: '还有玩家没选' };
        E.revealEvent(G);
        return ok();
      },
    },
    nextEvent: {
      host: true, phase: 'adventure',
      run(E, G) {
        if (!G.adventure.revealed) return { ok: false, msg: '请先揭晓本事件' };
        E.nextEvent(G);
        return ok();
      },
    },
    startDuel: {
      host: true, phase: 'prep',
      run(E, G) {
        if (G.players.some(p => p.alive && (p.discardNeed > 0 || p.pendingCard))) return { ok: false, msg: '还有待处理的随从（多余待丢弃 / 抽到待替换），处理完才能进入决斗' };
        E.startDuel(G); return ok();
      },
    },
    resolve: {
      host: true, phase: 'duel',
      run(E, G) {
        if (G.duel.revealed) return { ok: false, msg: '本小回合已结算' };
        // 派遣校验：每个存活玩家在每个参战战场都必须派 1 名随从，不能空放
        const miss = E.unfilledSlots ? E.unfilledSlots(G) : [];
        if (miss.length) {
          const by = {};
          miss.forEach(m => { const p = G.players[m.pid]; const nm = p ? p.name : ('玩家' + (m.pid + 1)); (by[nm] = by[nm] || []).push(m.fieldId); });
          return { ok: false, msg: '派遣不能空放：' + Object.keys(by).map(n => `${n} 还差 ${by[n].join('、')}`).join('；') + '（每个战场必须派 1 名随从）' };
        }
        E.revealAndResolve(G);
        return ok();
      },
    },
    nextSub: {
      host: true, phase: 'duel',
      run(E, G) {
        if (!G.duel.revealed) return { ok: false, msg: '请先结算本小回合' };
        E.nextSub(G);
        return ok();
      },
    },

    // ───── 玩家动作 ─────
    choose: {
      phase: 'adventure',
      run(E, G, pid, a) {
        if (G.adventure.revealed) return { ok: false, msg: '本事件已揭晓' };
        return E.choose(G, pid, a.optIdx);
      },
    },
    draw: {
      // 备战期和决斗期都能抽卡；决斗期满员要带 replaceUid 指定替换目标
      phase: null,
      run(E, G, pid, a) {
        if (!['prep', 'duel'].includes(G.phase)) return { ok: false, msg: '当前阶段不能抽卡' };
        if (G.phase === 'duel' && G.duel.revealed) return { ok: false, msg: '本小回合已结算，下一小回合再操作' };
        const blk = blockedByPending(G, pid); if (blk) return { ok: false, msg: blk };
        return E.draw(G, pid, a.pool, a.replaceUid || null);
      },
    },
    upgrade: {
      phase: null,
      run(E, G, pid, a) {
        if (!['prep', 'duel'].includes(G.phase)) return { ok: false, msg: '当前阶段不能升级' };
        if (G.phase === 'duel' && G.duel.revealed) return { ok: false, msg: '本小回合已结算，下一小回合再操作' };
        const blk = blockedByPending(G, pid); if (blk) return { ok: false, msg: blk };
        return E.upgrade(G, pid, a.uid);
      },
    },
    sell: {
      phase: 'prep',
      run(E, G, pid, a) {
        const blk = blockedByPending(G, pid); if (blk) return { ok: false, msg: blk };
        return E.sell(G, pid, a.uid);
      },
    },
    discard: {
      // 只处理事件抽卡后超出随从格上限的多余随从（不返还金币）
      phase: 'prep',
      run(E, G, pid, a) { return E.discardMinion(G, pid, a.uid); },
    },
    replace: {
      // 满格抽到随从后，选一个旧随从替换掉（先抽卡，再替换）
      phase: null,
      run(E, G, pid, a) {
        if (!['prep', 'duel'].includes(G.phase)) return { ok: false, msg: '当前阶段不能替换随从' };
        if (G.phase === 'duel' && G.duel.revealed) return { ok: false, msg: '本小回合已揭晓，下一个小回合再替换' };
        return E.replaceDraw(G, pid, a.uid);
      },
    },
    combine: {
      // 合成：备战期与决斗期揭晓前都能把凑齐的同类型合成卡合成目标卡
      phase: null,
      run(E, G, pid, a) {
        if (!['prep', 'duel'].includes(G.phase)) return { ok: false, msg: '当前阶段不能合成' };
        if (G.phase === 'duel' && G.duel.revealed) return { ok: false, msg: '本小回合已揭晓，下一个小回合再合成' };
        const blk = blockedByPending(G, pid); if (blk) return { ok: false, msg: blk };
        return E.combine(G, pid, a.type);
      },
    },
    equip: {
      // 备战期（场下）与决斗期（揭晓前，含已派上场的随从）都能装装备
      phase: null,
      run(E, G, pid, a) {
        if (!['prep', 'duel'].includes(G.phase)) return { ok: false, msg: '当前阶段不能装备' };
        if (G.phase === 'duel' && G.duel.revealed) return { ok: false, msg: '本小回合已揭晓，下一小回合再装备' };
        const blk = blockedByPending(G, pid); if (blk) return { ok: false, msg: blk };
        return E.equip(G, pid, a.equipUid, a.minionUid);
      },
    },
    unequip: {
      phase: 'prep',
      run(E, G, pid, a) {
        const blk = blockedByPending(G, pid); if (blk) return { ok: false, msg: blk };
        return E.unequip(G, pid, a.minionUid, a.equipUid);
      },
    },
    setReady: {
      phase: 'prep',
      run(E, G, pid, a) {
        const blk = blockedByPending(G, pid); if (blk) return { ok: false, msg: blk };
        const p = G.players[pid];
        p.ready = !!a.ready;
        return ok();
      },
    },
    assign: {
      phase: 'duel',
      run(E, G, pid, a) { return E.assign(G, pid, a.fieldId, a.minionUid || null); },
    },
    cast: {
      phase: 'duel',
      run(E, G, pid, a) { return E.cast(G, pid, a.fieldId, a.spellUid || null, a.mode); },
    },
  };

  // 执行动作。opts.host=true 表示调用方是主持台（可执行 host 专属动作、可指定任意 pid）
  function run(E, G, name, pid, args, opts) {
    const def = TABLE[name];
    if (!def) return { ok: false, msg: '未知动作：' + name };
    if (def.host && !(opts && opts.host)) return { ok: false, msg: '只有主持台能执行此操作' };
    if (def.phase && G && PHASE[def.phase]) {
      const err = PHASE[def.phase](G);
      if (err) return { ok: false, msg: err };
    }
    try {
      const r = def.run(E, G, pid, args || {});
      return r && typeof r === 'object' ? r : ok();
    } catch (e) {
      return { ok: false, msg: '执行出错：' + (e && e.message || e) };
    }
  }

  const isHostOnly = name => !!(TABLE[name] && TABLE[name].host);

  /* ───── 脱敏 ─────
   * 给某位玩家看的对局快照：别人的手牌、暗置选择、派遣全部抹掉。
   * 主持台（viewerPid = null）拿全量。
   */
  function mask(G, viewerPid) {
    if (viewerPid === null || viewerPid === undefined) return G;
    const g = JSON.parse(JSON.stringify(G));

    g.players.forEach(p => {
      if (p.id === viewerPid) return;
      p.minionCount = p.minions.length;
      p.spellCount = p.spells.length;
      p.equipCount = p.equips.length;
      p.minions = []; p.spells = []; p.equips = [];
      p.pity = 0; p.freeDraws = 0;
      delete p.flags; delete p.rep;
    });

    if (g.adventure) {
      const a = g.adventure;
      // 未来事件不可见：只留当前事件的 id
      a.deck = a.deck.map((id, i) => (i === a.idx ? id : null));
      a.chosen = {};
      g.players.forEach(p => { a.chosen[p.id] = a.choices[p.id] !== undefined; });
      const mine = a.choices[viewerPid];
      a.choices = {};
      if (mine !== undefined) a.choices[viewerPid] = mine;
      if (!a.revealed) a.results = null;
    }

    if (g.duel) {
      const d = g.duel;
      const picks = {};
      d.fields.forEach(f => {
        picks[f.id] = {};
        const cur = (d.picks && d.picks[f.id]) || {};
        f.players.forEach(pid => {
          const pk = cur[pid];
          if (pid === viewerPid) { picks[f.id][pid] = pk || {}; return; }
          if (!pk) { picks[f.id][pid] = {}; return; }
          // 只告诉「派了没」，不告诉派了什么
          picks[f.id][pid] = { hidden: true, hasMinion: !!pk.minion, hasSpell: !!pk.spell };
        });
      });
      d.picks = picks;
      if (!d.revealed) d.results = null;
      // history 里是已揭晓的结果，保留
    }

    // 战报：私有条目只给归属玩家
    const meta = g.logMeta || [];
    const keep = [];
    g.log.forEach((line, i) => {
      const owner = meta[i];
      if (owner === null || owner === undefined || owner === viewerPid) keep.push(line);
    });
    g.log = keep;
    delete g.logMeta;

    return g;
  }

  const api = { TABLE, run, mask, isHostOnly };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.Actions = api;
})(typeof window !== 'undefined' ? window : globalThis);
