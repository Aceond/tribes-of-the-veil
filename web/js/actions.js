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

  // 待处理事项锁：备战期超出随从格待处理 / 满格抽到随从待处理（替换 / 出售 / 丢弃），
  // 未处理完前抽卡、升级、合成、装备、标记完毕等操作等它；出售始终放行（卖出可腾格 / 处理超限）
  const blockedByPending = (G, pid) => {
    const p = G.players && G.players[pid];
    if (!p) return null;
    if (G.phase === 'prep' && p.discardNeed > 0) return `请先处理多余的随从（还需腾出 ${p.discardNeed} 格：可出售换金币或丢弃）`;
    if ((G.phase === 'prep' || G.phase === 'duel') && p.pendingCard) return `请先处理刚抽到的「${p.pendingCard.name}」：替换一张旧随从，或直接出售 / 丢弃新卡`;
    return null;
  };

  // ───── #21 撤回上一步：仅备战与决斗未揭晓阶段；只保留每玩家最近一步可撤快照，撤完即清，不能连撤 ─────
  const UNDOABLE = {
    draw: '抽卡', upgrade: '升级随从', sell: '出售卡牌', sellPending: '出售新抽的随从', discardPending: '丢弃新抽的随从',
    discard: '丢弃随从', replace: '替换随从', combine: '合成卡牌', equip: '给随从装装备', unequip: '卸下装备',
    invest: '投金进化', feed: '投喂龙卡', assign: '派遣/撤回随从', cast: '派遣/取消法术',
  };
  const canUndoPhase = G => !!(G && ((G.phase === 'prep') || (G.phase === 'duel' && G.duel && !G.duel.revealed)));
  function computeUndoLabel(G, pid) {
    if (!canUndoPhase(G) || !G._undo || !G._undo[pid]) return null;
    const s = G._undo[pid];
    const r = G.duel ? G.duel.round : 0, sub = G.duel ? G.duel.sub : 0;
    if (s.phase !== G.phase || s.round !== r || s.sub !== sub) return null;
    return s.label || '上一步操作';
  }
  function undoInfo(G, pid) {
    if (!G || pid == null) return null;
    if (G._undo) return computeUndoLabel(G, pid);
    return (G.undoInfo && G.undoInfo[pid]) || null;
  }
  function takeUndoSnap(G, pid, label) {
    const snap = {
      phase: G.phase,
      round: G.duel ? G.duel.round : 0,
      sub: G.duel ? G.duel.sub : 0,
      label,
      player: JSON.parse(JSON.stringify(G.players[pid])),
      picks: {},
    };
    if (G.phase === 'duel' && G.duel && G.duel.picks) {
      for (const f of G.duel.fields || []) {
        const fp = G.duel.picks[f.id] || {};
        const has = Object.prototype.hasOwnProperty.call(fp, pid);
        snap.picks[f.id] = { has, val: has && fp[pid] !== undefined ? JSON.parse(JSON.stringify(fp[pid])) : null };
      }
    }
    return snap;
  }
  function applyUndoSnap(G, pid, snap) {
    // 原位恢复该玩家的完整手牌/资源状态（保持对象引用不变），只动自己、不影响其他玩家
    const cur = G.players[pid];
    for (const k of Object.keys(cur)) delete cur[k];
    Object.assign(cur, JSON.parse(JSON.stringify(snap.player)));
    cur.ready = false; cur.duelReady = false;
    if (G.phase === 'duel' && G.duel && G.duel.picks) {
      for (const fid of Object.keys(snap.picks || {})) {
        if (!G.duel.picks[fid]) continue;
        const ps = snap.picks[fid];
        if (ps.has && ps.val !== null) G.duel.picks[fid][pid] = JSON.parse(JSON.stringify(ps.val));
        else delete G.duel.picks[fid][pid];
      }
    }
  }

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
        if (G.players.some(p => p.alive && (p.discardNeed > 0 || p.pendingCard))) return { ok: false, msg: '还有待处理的随从（超限多余随从 / 抽到的新随从），处理完才能进入决斗' };
        // 进入战场硬性要求：每名存活玩家必须自己带满 10 格随从（不再自动补齐）
        const short = G.players.filter(p => p.alive && E.minionSlotCount(p.minions) < E.MINION_CAP);
        if (short.length) {
          return { ok: false, msg: `进入决斗前每名存活玩家都必须带满 ${E.MINION_CAP} 格随从：` + short.map(p => `${p.name}（${E.minionSlotCount(p.minions)}/${E.MINION_CAP}）`).join('、') };
        }
        E.startDuel(G); return ok();
      },
    },
    resolve: {
      host: true, phase: 'duel',
      run(E, G) {
        if (G.duel.revealed) return { ok: false, msg: '本小回合已结算' };
        // 派遣校验：每个存活玩家在每个参战战场都必须派 1 名随从，不能空放
        const miss = E.blockingSlots ? E.blockingSlots(G) : (E.unfilledSlots ? E.unfilledSlots(G) : []);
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
        if (G.duel.resolving || G.duel.pendingChoice) return { ok: false, msg: '本场还有玩家抉择未完成，不能跳过结算' };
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
      // 出售不锁：满格抽卡等待处理时也能卖（卖出腾出格位则新随从自动入列）；超出 10 格时可卖随从换金币
      phase: 'prep',
      run(E, G, pid, a) {
        return E.sell(G, pid, a.uid);
      },
    },
    sellPending: {
      // 满格抽到不想要的随从：直接出售新卡（按稀有度换金币，不占随从格）
      phase: null,
      run(E, G, pid, a) {
        if (!['prep', 'duel'].includes(G.phase)) return { ok: false, msg: '当前阶段不能出售' };
        if (G.phase === 'duel' && G.duel.revealed) return { ok: false, msg: '本小回合已揭晓，下一个小回合再处理' };
        return E.sellPending(G, pid);
      },
    },
    discardPending: {
      // 满格抽到不想要的随从：直接丢弃新卡（不返还金币，不占随从格）
      phase: null,
      run(E, G, pid, a) {
        if (!['prep', 'duel'].includes(G.phase)) return { ok: false, msg: '当前阶段不能丢弃' };
        if (G.phase === 'duel' && G.duel.revealed) return { ok: false, msg: '本小回合已揭晓，下一个小回合再处理' };
        return E.discardPending(G, pid);
      },
    },
    discard: {
      // 处理事件抽卡后超出随从格上限的多余随从（不返还金币）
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
      // 备战阶段与决斗阶段都能准备：备战 → 全员准备自动进入决斗；决斗每小回合 → 全员准备自动揭晓结算
      phase: null,
      run(E, G, pid, a) {
        const p = G.players[pid];
        if (!p) return { ok: false, msg: '玩家不存在' };
        const ready = !!a.ready;
        if (G.phase === 'prep') {
          if (!p.alive) return { ok: false, msg: '已出局玩家不能准备' };
          const blk = blockedByPending(G, pid); if (blk) return { ok: false, msg: blk };
          if (ready && E.minionSlotCount(p.minions) < E.MINION_CAP) {
            return { ok: false, msg: `进入决斗前必须带满 ${E.MINION_CAP} 格随从（当前 ${E.minionSlotCount(p.minions)}/${E.MINION_CAP}），补满后再准备` };
          }
          p.ready = ready;
          return ok();
        }
        if (G.phase === 'duel') {
          if (G.duel.revealed) {
            // 结算后阶段：setReady 等同「确认本场结果」
            if (G.duel.resolving || G.duel.pendingChoice) return { ok: false, msg: '结算尚未完成，请先处理当前抉择' };
            if (!p.alive) return { ok: false, msg: '已出局玩家无需确认' };
            p.duelConfirm = ready;
            return ok();
          }
          if (!p.alive) return { ok: false, msg: '已出局玩家不能准备' };
          if (ready) {
            const blk = blockedByPending(G, pid); if (blk) return { ok: false, msg: blk };
            const unf = (E.blockingSlots ? E.blockingSlots(G) : (E.unfilledSlots ? E.unfilledSlots(G) : [])).filter(u => u.pid === pid);
            if (unf.length) return { ok: false, msg: `还有战场没派随从：${unf.map(u => u.fieldId).join('、')}（每个参战战场必须派 1 名随从）` };
          }
          p.duelReady = ready;
          return ok();
        }
        return { ok: false, msg: '当前阶段不能准备' };
      },
    },
    assign: {
      phase: 'duel',
      run(E, G, pid, a) { return E.assign(G, pid, a.fieldId, a.minionUid || null, Array.isArray(a.choices) ? a.choices : null); },
    },
    cast: {
      phase: 'duel',
      run(E, G, pid, a) { return E.cast(G, pid, a.fieldId, a.spellUid || null, a.mode, Array.isArray(a.choices) ? a.choices : null); },
    },
    // #7 战斗结算过程中触发抉择时，由对应玩家当场提交选择（主持台可代为兜底）
    battleChoice: {
      phase: 'duel',
      run(E, G, pid, a, opts) {
        const targetPid = (opts && opts.host && a && a.pid !== undefined && a.pid !== null) ? (a.pid | 0) : pid;
        return E.submitBattleChoice(G, targetPid, a && (a.choices || a.sel), { host: !!(opts && opts.host) });
      },
    },
    // #6 战斗结算后等待全员确认再进入下一小回合
    confirmSettle: {
      phase: 'duel',
      run(E, G, pid, a) {
        if (!G.duel.revealed) return { ok: false, msg: '本小回合尚未结算' };
        if (G.duel.resolving || G.duel.pendingChoice) return { ok: false, msg: '结算尚未完成，请先处理当前抉择' };
        const p = G.players[pid];
        if (!p || !p.alive) return { ok: false, msg: '已出局玩家无需确认' };
        p.duelConfirm = !a || a.ready !== false;
        return ok();
      },
    },
    // #3 战斗/备战中整理手牌：按稀有度从高到低排序
    sortHand: {
      phase: null,
      run(E, G, pid) {
        if (!['prep', 'duel'].includes(G.phase)) return { ok: false, msg: '当前阶段不能整理卡牌' };
        return E.sortHand(G, pid);
      },
    },
    // #11 龙王子/迷惘龙王子：主动投入金币进化或清醒（备战或未揭晓决斗阶段）
    invest: {
      phase: null,
      run(E, G, pid, a) { return E.investMinion(G, pid, a.uid); },
    },
    // #11 食龙系列：手动选择手牌中的一张龙卡投喂给吞噬随从
    feed: {
      phase: null,
      run(E, G, pid, a) { return E.feedMinion(G, pid, a.uid, a.foodUid); },
    },
    undo: {
      phase: null,
      run(E, G, pid) {
        if (!canUndoPhase(G)) return { ok: false, msg: '只能在备战阶段或决斗揭晓前撤回上一步' };
        const label = computeUndoLabel(G, pid);
        if (!label) return { ok: false, msg: '当前没有可撤回的上一步操作（只能撤回一步，且不能跨小回合撤回）' };
        const snap = G._undo[pid];
        applyUndoSnap(G, pid, snap);
        delete G._undo[pid];   // 立即消费快照：连续再点第二次会失败
        if (E.log) E.log(G, `${G.players[pid].name} 撤回了上一步操作（${label}）`, pid);
        return ok({ undone: label });
      },
    },
  };

  // 全员准备即自动推进（无需主持台手动点下一步）：
  //  - 备战：所有存活玩家已准备、无待处理、且都带满 10 格随从 → 自动进入决斗
  //  - 决斗：所有存活玩家本小回合已准备、且每个战场都派满随从 → 自动揭晓结算
  function autoAdvance(E, G, opts) {
    if (!G || !Array.isArray(G.players)) return null;
    const alive = G.players.filter(p => p.alive);
    if (!alive.length) return null;
    if (G.phase === 'prep') {
      if (!alive.every(p => p.ready)) return null;
      if (G.players.some(p => p.alive && (p.discardNeed > 0 || p.pendingCard))) return null;
      if (alive.some(p => E.minionSlotCount(p.minions) < E.MINION_CAP)) return null;
      E.startDuel(G);
      return 'startDuel';
    }
    if (G.phase === 'duel' && G.duel && !G.duel.revealed) {
      if (G.duel.resolving || G.duel.pendingChoice) return null;
      if (!alive.every(p => p.duelReady)) return null;
      const miss = E.blockingSlots ? E.blockingSlots(G) : (E.unfilledSlots ? E.unfilledSlots(G) : []);
      if (miss.length) return null;
      E.revealAndResolve(G);
      return 'resolve';
    }
    // #6 结算完成且抉择都处理完后：等所有存活玩家确认本场结果才进入下一小回合
    if (G.phase === 'duel' && G.duel && G.duel.revealed) {
      if (G.duel.resolving || G.duel.pendingChoice) return null;
      if (!alive.every(p => p.duelConfirm)) return null;
      // 联机（服务端传 deferNextSub）：先不推进，由服务端确认所有在线客户端都看完回放后再 nextSub
      if (opts && opts.deferNextSub) return 'nextSubDeferred';
      E.nextSub(G);
      return 'nextSub';
    }
    return null;
  }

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
      // 动作执行前抓本人快照；动作成功且属于可撤回列表才登记，失败动作不覆盖旧快照
      const preSnap = (UNDOABLE[name] && pid != null && G.players && G.players[pid] && canUndoPhase(G))
        ? takeUndoSnap(G, pid, UNDOABLE[name]) : null;
      const r = def.run(E, G, pid, args || {}, opts);
      const res = r && typeof r === 'object' ? r : ok();
      if (res.ok === false) return res;
      if (preSnap && name !== 'undo') {
        if (!G._undo) G._undo = {};
        G._undo[pid] = preSnap;   // 覆盖旧快照：任何时刻最多只保留最近一步
      }
      // 玩家在已准备后继续操作（抽卡 / 派遣 / 装备 / 升级等）→ 撤销其准备标记，避免“已准备”状态下悄悄改动
      if (G && G.phase && pid != null && name !== 'setReady' && name !== 'confirmSettle' && name !== 'sortHand' && name !== 'battleChoice' && !def.host) {
        const pp = G.players && G.players[pid];
        if (pp) {
          if (G.phase === 'prep' && pp.ready) pp.ready = false;
          if (G.phase === 'duel' && pp.duelReady) pp.duelReady = false;
        }
      }
      const auto = autoAdvance(E, G, opts);
      if (auto) res.auto = auto;
      return res;
    } catch (e) {
      return { ok: false, msg: '执行出错：' + (e && e.message || e) };
    }
  }

  const isHostOnly = name => !!(TABLE[name] && TABLE[name].host);

  /* ───── 脱敏 ─────
   * 给某位玩家看的对局快照：别人的手牌、暗置选择、派遣全部抹掉。
   * viewerPid：视角玩家；extraPids：额外允许看到手牌的玩家（如房主代操作的无设备席位 / 托管席位）。
   * viewerPid = -1 表示观战者 / 无席位的纯主持：所有人都看不到手牌与暗置选择。
   * viewerPid = null（离线单机主持台）返回全量。
   */
  function mask(G, viewerPid, extraPids) {
    if (viewerPid === null || viewerPid === undefined) return G;
    const allow = new Set();
    if (viewerPid !== null && viewerPid !== undefined) allow.add(viewerPid);
    (extraPids || []).forEach(x => { if (x !== null && x !== undefined) allow.add(x); });
    // 撤回快照体积大且含本人操作前状态：不进深拷贝，只给 allow 视角下发一句「可撤回什么」的摘要
    const undoMap = {};
    allow.forEach(pid => { undoMap[pid] = computeUndoLabel(G, pid); });
    const g = JSON.parse(JSON.stringify(G));
    delete g._undo;
    g.undoInfo = undoMap;

    // 随从格占用是公开信息（用来判断能否进入决斗 / 显示随从数），脱敏时保留数量
    const slotCount = arr => {
      let s = 0; const types = new Set();
      for (const m of arr || []) { if (m && m.synth && m.synth.type) types.add(m.synth.type); else s++; }
      return s + types.size;
    };
    g.players.forEach(p => {
      p.minionSlots = slotCount(p.minions);
      if (allow.has(p.id)) return;
      p.handHidden = true;
      p.minionCount = p.minions.length;
      p.spellCount = p.spells.length;
      p.equipCount = p.equips.length;
      p.minions = []; p.spells = []; p.equips = [];
      p.pendingCard = null; p.justDrawnUids = [];
      p.pity = 0; p.freeDraws = 0;
      delete p.flags; delete p.rep;
    });

    if (g.adventure) {
      const a = g.adventure;
      // 未来事件不可见：只留当前事件的 id
      a.deck = a.deck.map((id, i) => (i === a.idx ? id : null));
      const srcChoices = a.choices || {};
      a.chosen = {};
      g.players.forEach(p => { a.chosen[p.id] = srcChoices[p.id] !== undefined; });
      a.choices = {};
      allow.forEach(pid => { if (srcChoices[pid] !== undefined) a.choices[pid] = srcChoices[pid]; });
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
          if (allow.has(pid)) { picks[f.id][pid] = pk || {}; return; }
          if (!pk) { picks[f.id][pid] = {}; return; }
          // 只告诉「派了没」，不告诉派了什么
          picks[f.id][pid] = { hidden: true, hasMinion: !!pk.minion, hasSpell: !!pk.spell };
        });
      });
      d.picks = picks;
      if (!d.revealed) d.results = null;
      // #7 结算中的抉择：选项文字来自已公开卡面，所有视角都能看到当前在等谁做抉择（提交权限仍严格限定本人）
      // history 里是已揭晓的结果，保留（全部公开）
    }

    // 战报：私有条目只给归属玩家（与允许查看的席位）
    const meta = g.logMeta || [];
    const keep = [];
    g.log.forEach((line, i) => {
      const owner = meta[i];
      if (owner === null || owner === undefined || allow.has(owner)) keep.push(line);
    });
    g.log = keep;
    delete g.logMeta;

    return g;
  }

  const api = { TABLE, run, mask, isHostOnly, autoAdvance, undoInfo, UNDOABLE };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.Actions = api;
})(typeof window !== 'undefined' ? window : globalThis);
