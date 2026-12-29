/* 种族纷争 · 玩家端
 * 只拿到脱敏状态：别人的手牌、暗置选择、派遣都看不到。
 * 所有动作发给服务器，由服务器裁决。
 */
(function () {
  'use strict';
  const E = window.Engine;
  const esc = window.CardView.esc;
  const $ = s => document.querySelector(s);

  let S = null;              // 服务器状态
  let G = null;              // S.game（已脱敏）
  let ME = 0;                // 我的 pid（观战者为 null）
  let ONLINE = true;
  const WATCH = !!window.PLAYER_WATCH;
  let sel = { minion: null, equip: null, spell: null };

  // 隐藏奖励明细（引擎 hiddenInfo：实际奖励 / 代价 / 说明；缺省兼容旧字段 bonus）
  function hiddenDetail(r) {
    if (!r) return '';
    const h = r.hiddenInfo;
    if (!h) return r.bonus ? `<span class="hidden-bonus">（隐藏奖励：${esc(r.bonus)}）</span>` : '';
    const give = h.giveText || '';
    const cost = h.costText ? `；代价：${esc(h.costText)}` : '';
    const why = h.why ? ` — ${esc(h.why)}` : '';
    return `<span class="hidden-bonus">（🎁 隐藏奖励：${esc(give)}${h.pendingDraw ? '（卡牌备战时抽取）' : ''}${cost}${why}）</span>`;
  }

  // 跑团历史（已揭晓事件 + 所有玩家当时的选择与结果）
  function historyHTML() {
    const a = G && G.adventure;
    const hist = (a && Array.isArray(a.history)) ? a.history : [];
    if (!hist.length) return '<div class="hist-empty dim">还没有已揭晓的跑团事件。</div>';
    return hist.slice().reverse().map(h => {
      const rows = Object.keys(h.results || {}).map(pid => {
        const r = h.results[pid];
        if (!r) return '';
        let txt;
        if (r.skipped) txt = '<span class="dim">未参与</span>';
        else if (r.involved === false) txt = `未卷入 · ${'ABCD'[r.optIdx] || ''} ${esc(r.label || '')}：${(r.applied || []).map(esc).join('，') || '无资源变化'}`;
        else {
          const main = r.res || (r.applied || []).join('，') || '无资源变化';
          txt = `${'ABCD'[r.optIdx] || ''} ${esc(r.label || '')}：${esc(main)}${r.ref ? ' → ' + esc(r.ref) : ''}${hiddenDetail(r)}`;
        }
        return `<div class="histrow ${r.skipped ? 'skip' : 'ok'}"><b>${esc(r.name || ('玩家' + (Number(pid) + 1)))}${r.name && G && G.players[pid] && pid === ME ? '（你）' : ''}</b><span>${txt}</span></div>`;
      }).join('');
      return `<div class="hist-item">
        <div class="hist-head"><b>事件 ${h.n} · ${esc(h.title || '')}</b><span class="theme">${esc(h.theme || '')}</span></div>
        <div class="hist-text">${esc(h.text || '')}</div>
        <div class="hist-rows">${rows || '<div class="dim">无玩家记录</div>'}</div>
      </div>`;
    }).join('');
  }
  function openPHistory() {
    if (!G) return;
    const a = G.adventure;
    const n = (a && Array.isArray(a.history)) ? a.history.length : 0;
    const m = document.querySelector('#modal'), body = document.querySelector('#modalBody');
    if (!m || !body) return;
    m.hidden = false;
    body.innerHTML = `<div class="dexhead histhead">
  <h2>📜 跑团历史 <small>已揭晓 ${n} / 共 ${a ? a.deck.length : 0} 个事件</small></h2>
  <button class="btn ghost" id="phistClose">关闭</button>
</div>
<div class="histlist">${historyHTML()}</div>`;
    document.querySelector('#phistClose').onclick = () => { m.hidden = true; };
  }
  // #21 撤回上一步按钮：仅在备战 / 决斗揭晓前可撤，无快照时禁用
  function undoBtnHTML(G, pid, id) {
    if (!G || pid == null || !G.players || !G.players[pid] || G.players[pid].handHidden) return '';
    const canPhase = G.phase === 'prep' || (G.phase === 'duel' && G.duel && !G.duel.revealed);
    if (!canPhase) return '';
    const label = window.Actions && window.Actions.undoInfo ? window.Actions.undoInfo(G, pid) : null;
    return `<button class="btn sm undo-btn" id="${id}" ${label ? '' : 'disabled'} title="${label ? '撤回：' + esc(label) : '没有可撤回的上一步操作（只能撤回一步，不能连撤）'}">↩ 撤回上一步${label ? `（${esc(label)}）` : ''}</button>`;
  }
  function pendingWinHTML(G) {
    if (!G || G.pendingWinner == null) return '';
    const w = G.pendingWinner >= 0 && G.players[G.pendingWinner];
    return `<div class="pending-win-banner">🏆 ${w ? esc(w.name) + ' 已决出最终胜负' : '双方已同归于尽'}：本场结算流程与伤害明细照常展示，确认结果进入下一步后再进入胜利页。</div>`;
  }
  function historyBtnHTML(id) {
    const n = (G && G.adventure && Array.isArray(G.adventure.history)) ? G.adventure.history.length : 0;
    return `<button class="btn sm" id="${id}">📜 跑团历史（${n}）</button>`;
  }

  // 持续性抉择法术：每次施放都要让玩家重新选效果
  function askSpellMode(sp) {
    if (!sp || !sp.modes || sp.modes.length <= 1) return 0;
    const card = window.CARD_BY_ID && window.CARD_BY_ID[sp.cardId];
    const txt = (card ? card.text : sp.text) + '\n\n请输入 1~' + sp.modes.length + ' 选择本次施放的效果：';
    const raw = window.prompt(txt, '1');
    if (raw === null) return null;
    const i = parseInt(raw, 10) - 1;
    if (!(i >= 0 && i < sp.modes.length)) { alert('选择无效，请重新点选法术'); return null; }
    return i;
  }

  // 合成条：同类型合成卡只占 1 个随从格；凑齐描述张数可合成为目标卡
  function synthBar(p) {
    const gs = E.synthGroups(p);
    if (!gs.length) return '';
    return `<div class="drawbar">
    <span class="lbl">合成（同类型多张只占 1 个随从格）</span>
    ${gs.map(g => {
      const label = g.kind === 'elem' ? `元素材料 ${esc(String(g.type).replace('元素材料·', ''))}` : g.kind === 'combo' ? `组合[${esc(g.type)}]` : `合成[${esc(g.type)}]`;
      return `<button class="btn sm ${g.ready ? 'gold' : ''}" data-syn="${esc(g.type)}" ${g.ready ? '' : 'disabled'}>${label} ${g.count}/${g.need} → ${esc(g.to)}</button>`;
    }).join('')}
  </div>`;
  }

  // 逐场揭晓节奏（和主持台一致）
  let revealStep = 0, revealTimer = null, revealKey = '';
  // 回放完成回执：看完本小回合结算动画后告知服务器，服务器集齐所有在线端回执才推进
  let ackKey = '';
  function ackReplayDone(d) {
    if (!d || !window.Net || !Net.roomPost) return;
    const key = d.round + '-' + d.sub + '|' + (d.results || []).map(r => r.field + ':' + ((r.timeline || r.events || []).length)).join(',');
    if (ackKey === key) return;
    ackKey = key;
    try { const p = Net.roomPost('/replayDone', { round: d.round, sub: d.sub }); if (p && p.catch) p.catch(() => { }); } catch (e) { }
  }

  let ROOM_ID = String(window.PLAYER_ROOM_ID || '').toUpperCase() || '';
  let ROOM_CODE = ROOM_ID;
  function tokenKey() { return 'wowtribes.room.' + ROOM_ID + (WATCH ? '.watchToken' : '.playerToken'); }
  const cardHTML = (c, o) => window.CardView.cardHTML(c, Object.assign({ game: G }, o || {}));

  function act(type, args) {
    return Net.act(type, args).then(r => {
      if (r && r.ok === false && r.msg) toast(r.msg);
      return r || { ok: false };
    });
  }
  function bindExtraMinionBtns(rootEl, p) {
    if (!rootEl || !p) return;
    rootEl.querySelectorAll('[data-invest]').forEach(b => b.onclick = e => {
      e.preventDefault(); e.stopPropagation();
      if (!b.disabled) act('invest', { uid: b.dataset.invest });
    });
    rootEl.querySelectorAll('[data-feedopen]').forEach(b => b.onclick = e => {
      e.preventDefault(); e.stopPropagation();
      if (b.disabled) return;
      const eaterUid = b.dataset.feedopen;
      window.CardView.openFeedModal(G, ME, eaterUid, foodUid => act('feed', { uid: eaterUid, foodUid }));
    });
  }
  function evDrawsChipsHTML(evDraws) {
    if (!evDraws || !evDraws.length) return '';
    return `<div class="eventdraws">跑团抽到的卡（点 ℹ 看详情）：${evDraws.map(d => {
      const dc = (window.CARDS || []).find(x => x.name === d.name) || {};
      return `<span class="evdraw-chip"><b>${esc(d.name)}</b>${dc.type === 'minion' ? ` ${dc.atk}/${dc.hp}` : ''}${dc.id ? ` <button type="button" class="cinfo-mini" data-cinfo="${esc(dc.id)}" title="查看卡牌详情">ℹ</button>` : ''}</span>`;
    }).join('')}</div>`;
  }

  let toastTimer = null;
  function toast(msg) {
    let el = $('#toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'toast';
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
  }

  // 抉择标签 / 抉择弹窗（玩家端：选择后随本次派遣/施法生效）
  function choiceLabels(cardDef, picked) {
    if (!cardDef || !Array.isArray(cardDef.choices) || !Array.isArray(picked) || !picked.length) return '';
    return picked.map(i => cardDef.choices[i] && cardDef.choices[i].label).filter(Boolean).join(' / ');
  }
  function askDuelChoice(cd, fid) {
    const d = G.duel;
    const choices = (cd && cd.choices) || [];
    const pl = G.players[ME];
    const f = d.fields.find(x => x.id === fid);
    const others = f ? f.players.filter(x => x !== ME && G.players[x].alive) : [];
    const enemyHas = others.some(op => { const pk = (d.picks[fid] || {})[op] || {}; return !!(pk.minion || pk.hasMinion); });
    const calc = w => {
      if (!w) return true;
      if (w === 'enemyUnit') return enemyHas;
      if (w === 'noEnemyUnit') return !enemyHas;
      if (w === 'selfBaseLt15') return pl.hp < 15;
      if (w === 'enemyBaseGt15') return others.some(op => G.players[op].hp > 15);
      if (w === 'hasCooldown') return (pl.minions || []).some(x => x.cdRound === d.round);
      return true;
    };
    const anyUsable = choices.some(c => calc(c && c.when));
    return window.CardView.openChoiceDialog({
      title: cd.name, note: '选择后本次派遣生效',
      choices, count: cd.choiceCount || 1, repeat: !!cd.choiceRepeat,
      whenOk: w => (!anyUsable || calc(w)),
    });
  }

  // ───────── 顶栏 ─────────
  function renderTop() {
    if (!S) { $('#pTitle').textContent = WATCH ? '种族纷争 · 观战' : '种族纷争'; $('#pStatus').textContent = ''; return; }
    const me = S.you || {};
    $('#pTitle').textContent = WATCH ? ('观战 · 房间 ' + S.code) : (me.name || '种族纷争');
    const st = $('#pStatus');
    st.textContent = ONLINE ? (WATCH ? '● 观战中' : `房间 ${S.code}`) : '断线重连中…';
    st.className = ONLINE ? 'on' : 'off';
  }

  // ───────── 加入 ─────────
  function renderJoin(m) {
    m.innerHTML = `<div class="panel center">
  <h2 class="ptitle">${WATCH ? '观战' : '种族纷争'}</h2>
  <p class="dim">${WATCH ? '输入名字和房间码，只读观战（不占座位、看不到玩家手牌）' : '输入名字和房间码，加入主持台开的房间'}</p>
  <div class="joinform">
    <input id="jName" placeholder="${WATCH ? '你的名字（观战者）' : '你的名字'}" maxlength="16" autocomplete="off">
    <input id="jCode" placeholder="房间码（6 位，必填）" maxlength="8" autocomplete="off" value="${esc(ROOM_ID || '')}">
    <button class="btn primary big" id="jBtn">${WATCH ? '进入观战' : '加入房间'}</button>
  </div>
  <div id="jMsg" class="dim"></div>
</div>`;
    const go = async () => {
      const name = $('#jName').value.trim();
      const code = ($('#jCode').value || '').trim().toUpperCase();
      if (!name) return ($('#jMsg').textContent = WATCH ? '先填名字（可留空，默认观战者）' : '先填名字');
      if (!code) return ($('#jMsg').textContent = '房间码也要填，问一下主持人');
      $('#jMsg').textContent = '连接中…';
      try {
        const r = await fetch('/api/rooms/' + encodeURIComponent(code) + (WATCH ? '/watch' : '/join'), {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, code }),
        }).then(x => x.json());
        if (!r.ok) return ($('#jMsg').textContent = r.msg || '加入失败');
        ROOM_ID = r.roomId || code; ROOM_CODE = r.code || ROOM_ID;
        try { localStorage.setItem(tokenKey(), r.token); } catch (e) { }
        if (window.RoomStore) RoomStore.setRoomMeta(ROOM_ID, { code: ROOM_CODE, name, role: WATCH ? 'watch' : 'player' });
        history.replaceState(null, '', (WATCH ? '#watch=' : '#play=') + ROOM_ID);
        connect(r.token);
      } catch (e) {
        $('#jMsg').textContent = '连不上服务器，确认地址没打错、服务器开着';
      }
    };
    $('#jBtn').onclick = go;
    $('#jName').onkeydown = e => { if (e.key === 'Enter') go(); };
    $('#jCode').onkeydown = e => { if (e.key === 'Enter') go(); };
  }

  // ───────── 大厅 ─────────
  function renderLobby(m) {
    const me = S.seats.find(s => s.pid === ME) || {};
    const allRaces = window.RACES || [];
    const races = allRaces.filter(r => r.id !== 'neutral' && r.playable !== false);
    m.innerHTML = `<div class="panel">
  <div class="lobbyhead">
    <h2>${WATCH ? '大厅 · 观战' : '大厅'}</h2>
    <div class="roomcode">房间码 <b>${esc(S.code)}</b></div>
  </div>
  ${WATCH ? `<div class="dim">你正在观战（${esc((S.you || {}).name || '观战者')}）：不占座位、不能操作、看不到玩家手牌，开局后自动同步进度。</div>` : `<div class="dim">你是 <b>${esc(me.name || '')}</b>，选一个种族：</div>
  <div class="racegrid big">
    ${races.map(r => `<button class="racebtn f-${r.id} ${me.race === r.id ? 'on' : ''}" data-race="${r.id}" style="--rc:${r.color}">${esc(r.name)}</button>`).join('')}
  </div>
  ${me.race ? `<p class="raceDesc">${esc((allRaces.find(r => r.id === me.race) || {}).desc || '')}</p>` : ''}`}
  <h3>座位</h3>
  <div class="seatlist">
    ${S.seats.map(s => {
      const race = allRaces.find(r => r.id === s.race);
      return `<div class="seatrow f-${s.race || 'neutral'} ${s.pid === ME ? 'me' : ''}">
        <span class="sname">${esc(s.name)}${s.pid === ME ? '（你）' : ''}</span>
        <span class="prace f-${s.race || 'neutral'}" style="--rc:${race ? race.color : '#666'}">${race ? esc(race.name) : '未选族'}</span>
        <span class="snet ${s.online ? 'on' : 'off'}">${s.online ? '在线' : '离线'}</span>
      </div>`;
    }).join('')}
  </div>
  <div class="dim wait">${WATCH ? '观战中，等待主持台开局…' : (S.seats.every(s => s.race) ? '全员就绪，等主持台开始对局…' : '等所有人选好种族…')}</div>
</div>`;
    if (!WATCH) m.querySelectorAll('[data-race]').forEach(b => b.onclick = () => act('setSeat', { race: b.dataset.race }));
  }

  // ───────── 跑团 ─────────
  function renderAdventure(m) {
    const a = G.adventure;
    const ev = E.currentEvent(G, ME);
    if (!ev) { m.innerHTML = '<div class="panel center"><p class="dim">等待主持台…</p></div>'; return; }
    const mine = WATCH ? undefined : a.choices[ME];
    m.innerHTML = `<div class="panel">
  <div class="evhead">事件 ${a.idx + 1} / ${a.deck.length}<span class="theme">${esc(ev.theme)}</span>${historyBtnHTML('pHistBtn')}</div>
  <h2 class="evtitle">${esc(ev.title)}</h2>
  <p class="evtext">${esc(ev.text)}</p>
  <div class="opts">
    ${ev.options.map((o, i) => `
      <button class="opt ${mine === i ? 'on' : ''}" data-i="${i}" ${a.revealed || o.locked || WATCH ? 'disabled' : ''}>
        <b>${'ABCD'[i]}</b> ${esc(o.label)}${o.locked ? '（条件未满足）' : ''}
      </button>`).join('')}
  </div>
  <div class="selrow">${a.revealed ? '已揭晓' : WATCH ? '观战中：已揭晓的结果对所有人公开' : (mine !== undefined ? '✔ 已暗置选择，等主持台揭晓' : '请选择一个选项')}</div>
  <div class="picktable">
    ${G.players.map(pl => {
      const r = a.revealed && a.results ? a.results[pl.id] : null;
      let txt;
      if (r) {
        if (r.skipped) txt = '未参与';
        else if (r.res || r.ref) txt = `${'ABCD'[r.optIdx]} ${esc(r.label || '')}：${esc(r.res || r.long || '')}${r.ref ? ' → ' + esc(r.ref) : ''}${hiddenDetail(r)}`;
        else txt = `${'ABCD'[r.optIdx]} · ${r.applied.length ? r.applied.map(esc).join('，') : '无资源变化'}${r.long ? '。' + esc(r.long) : ''}${hiddenDetail(r)}`;
      } else {
        txt = a.chosen && a.chosen[pl.id] ? '✔ 已选择' : '<span class="dim">未选择</span>';
      }
      return `<div class="pickrow ${r && !r.skipped ? 'ok' : ''}"><b>${esc(pl.name)}${pl.id === ME ? '（你）' : ''}</b><span>${txt}</span></div>`;
    }).join('')}
  </div>
</div>`;
    const hb = document.querySelector('#pHistBtn'); if (hb) hb.onclick = openPHistory;
    if (!WATCH) m.querySelectorAll('.opt').forEach(b => b.onclick = () => act('choose', { optIdx: +b.dataset.i }));
  }

  // ───────── 备战 ─────────
  function renderPrep(m) {
    if (WATCH) {
      m.innerHTML = `<div class="panel">
  <div class="prephead"><h2>备战 · 观战</h2><div class="res">${historyBtnHTML('pHistPrep')} ${window.CardView.duelHistoryBtnHTML(G, 'pDuelHistPrepW')}</div></div>
  <div class="dim">手牌仅玩家本人可见；观战只能看到公开信息（金币 / 基地生命 / 卡牌数量 / 是否完毕）。</div>
  <div class="picktable">${G.players.map(pl => `<div class="pickrow ${pl.alive ? '' : 'skip'}"><b>${esc(pl.name)}</b><span>🪙 ${pl.gold} · 🏰 ${pl.hp} · ⚔ ${pl.minionCount != null ? pl.minionCount : 0} · ✦ ${pl.spellCount != null ? pl.spellCount : 0} · ⛨ ${pl.equipCount != null ? pl.equipCount : 0}${pl.ready ? ' · ✔ 备战完毕' : ' · 备战中…'}${pl.alive ? '' : ' · 已出局'}</span></div>`).join('')}</div>
</div>`;
      const hb = document.querySelector('#pHistPrep'); if (hb) hb.onclick = openPHistory;
      return;
    }
    const p = G.players[ME];
    const cost = E.drawCost(G, p);
    const blocked = p.discardNeed > 0;
    const pending = p.pendingCard || null;
    const locked = blocked || !!pending;
    const slots = E.minionSlotCount(p.minions);
    const evDraws = ((G.prep && G.prep.eventDraws) || {})[ME] || [];
    m.innerHTML = `<div class="panel">
  <div class="prephead">
    <h2>备战</h2>
    <div class="res">🪙 ${p.gold}　🏰 ${p.hp}${p.tech ? `　⚙ 科技 ${p.tech}` : ''}${p.freeDraws ? `　<span class="free">免费抽卡 ×${p.freeDraws}</span>` : ''}</div>
  </div>
  ${window.CardView.publicResHTML(G, ME)}
  ${window.CardView.activeAurasHTML(G)}
  ${slots < E.MINION_CAP ? `<div class="duelneed">⚠ 进入决斗前必须带满 ${E.MINION_CAP} 格随从：当前 <b>${slots}/${E.MINION_CAP}</b>，还差 <b>${E.MINION_CAP - slots}</b> 格。请用金币抽「种族随从 / 中立随从」补齐（不再自动补齐）。</div>` : ''}
  ${evDrawsChipsHTML(evDraws)}
  ${blocked ? `<div class="discardwarn">事件抽卡后随从超出 ${E.MINION_CAP} 格上限：请处理多余的随从（还需腾出 <b>${p.discardNeed}</b> 格）——可以<b>出售</b>多余随从按稀有度换金币，也可以<b>丢弃</b>（不返还金币）。</div>` : ''}
  ${pending ? window.CardView.pendingPanelHTML(G, p) : ''}
  <div class="drawbar">
    <span class="lbl">抽卡（每次 ${cost} 金）</span>
    <button class="btn primary" data-pool="minion" ${locked ? 'disabled' : ''}>种族随从</button>
    <button class="btn primary" data-pool="neutral" ${locked ? 'disabled' : ''}>中立随从</button>
    <button class="btn primary" data-pool="equip" ${locked ? 'disabled' : ''}>装备</button>
    <button class="btn primary" data-pool="spell" ${locked ? 'disabled' : ''}>法术</button>
    <span class="hint">保底 ${p.pity}/9</span>
    <button class="btn sm" id="btnPSort" title="把没用过的可用卡牌放前面，同组按稀有度从高到低">⇅ 整理卡牌（未用在前）</button>
    ${undoBtnHTML(G, ME, 'btnPUndo')}
    ${slots >= E.MINION_CAP
      ? `<span class="hint">随从已满 ${E.MINION_CAP} 格（抽到随从后可替换）</span>`
      : `<span class="hint warn">随从 ${slots}/${E.MINION_CAP} · 还差 ${E.MINION_CAP - slots} 格，必须带满才能进决斗</span>`}
  </div>
  <h3>随从（${p.minions.length} 张 · 占 ${E.minionSlotCount(p.minions)}/${E.MINION_CAP} 格）<small>每名随从只能升级一次；传说 / 神话升级时额外强化技能</small></h3>
  <div class="grid">
    ${p.minions.map(mn => {
      const uc = E.upgradeCost(mn);
      const skill = E.isSkillRarity(mn);
      return `<div class="slot">
        ${cardHTML(window.CARD_BY_ID[mn.cardId], { inst: mn, pid: ME, sel: sel.minion === mn.uid, game: G })}
        <div class="acts">
          ${locked ? '' : `<button class="btn sm ${skill ? 'gold' : ''}" data-up="${mn.uid}" ${uc === null ? 'disabled' : ''}>${uc === null ? '已升级' : `${skill ? '强化技能 ' : '升级 '}${uc} 金`}</button>`}
          ${window.CardView.minionExtraBtnsHTML(G, p.id, mn, locked)}
          ${pending ? '' : `<button class="btn sm danger" data-sell="${mn.uid}">出售</button>`}
          ${blocked ? `<button class="btn sm danger" data-discard="${mn.uid}">丢弃</button>` : ''}
        </div>
      </div>`;
    }).join('') || '<div class="dim">还没有随从</div>'}
  </div>
  ${synthBar(p)}
  <h3>装备（${p.equips.length}）<small>点装备，再点随从装上；每名随从只能带 1 件，装上永久绑定</small></h3>
  <div class="grid small">
    ${p.equips.map(e => `<div class="slot">
        ${cardHTML(window.CARD_BY_ID[e.cardId], { inst: e, pid: ME, sel: sel.equip === e.uid })}
        <div class="acts"><button class="btn sm danger" data-sell="${e.uid}">出售</button></div>
      </div>`).join('') || '<div class="dim">还没有装备</div>'}
  </div>
  <h3>法术（${p.spells.length}）</h3>
  <div class="grid small">
    ${p.spells.map(s => `<div class="slot">
        ${cardHTML(window.CARD_BY_ID[s.cardId], { inst: s, pid: ME })}
        <div class="acts"><button class="btn sm danger" data-sell="${s.uid}">出售</button></div>
      </div>`).join('') || '<div class="dim">还没有法术</div>'}
  </div>
  <div class="row center">
    ${historyBtnHTML('pHistPrep')}
    ${window.CardView.duelHistoryBtnHTML(G, 'pDuelHistPrep')}
    <button class="btn ${p.ready ? '' : 'primary'} big" id="btnReady" ${(locked || (!p.ready && slots < E.MINION_CAP)) ? 'disabled' : ''}>${p.ready ? '✔ 已准备（点此取消）' : '准备'}</button>
  </div>
  <div class="dim wait">${p.ready ? '已准备，等其他人准备后自动进入决斗。' : (slots < E.MINION_CAP ? `带满 ${E.MINION_CAP} 格随从后才能准备（当前 ${slots}/${E.MINION_CAP}）。` : '全员点「准备」后自动进入决斗，无需主持台操作。')}</div>
</div>`;

    const hbp = document.querySelector('#pHistPrep'); if (hbp) hbp.onclick = openPHistory;
    const psb = document.querySelector('#btnPSort'); if (psb) psb.onclick = () => act('sortHand', {});
    const pub = document.querySelector('#btnPUndo'); if (pub) pub.onclick = () => { if (!pub.disabled) { sel.minion = sel.equip = sel.spell = null; act('undo', {}); } };
    m.querySelectorAll('[data-sellpend]').forEach(b => b.onclick = () => { sel.minion = null; sel.equip = null; act('sellPending', {}); });
    m.querySelectorAll('[data-discardpend]').forEach(b => b.onclick = () => { sel.minion = null; sel.equip = null; act('discardPending', {}); });
    m.querySelectorAll('[data-pool]').forEach(b => b.onclick = () => {
      act('draw', { pool: b.dataset.pool });
    });
    m.querySelectorAll('[data-replace]').forEach(b => b.onclick = () => {
      sel.minion = null; sel.equip = null;
      act('replace', { uid: b.dataset.replace });
    });
    bindExtraMinionBtns(m, p);
    m.querySelectorAll('[data-up]').forEach(b => b.onclick = e => { e.stopPropagation(); act('upgrade', { uid: b.dataset.up }); });
    m.querySelectorAll('[data-syn]').forEach(b => b.onclick = () => {
      act('combine', { type: b.dataset.syn });
    });
    m.querySelectorAll('[data-sell]').forEach(b => b.onclick = e => {
      e.stopPropagation();
      if (!confirm('确定出售这张卡？')) return;
      sel.minion = null; sel.equip = null;
      act('sell', { uid: b.dataset.sell });
    });
    m.querySelectorAll('[data-discard]').forEach(b => b.onclick = e => {
      e.stopPropagation();
      if (!confirm('丢弃这张多余的随从？不会返还金币。')) return;
      sel.minion = null; sel.equip = null;
      act('discard', { uid: b.dataset.discard });
    });
    // 点装备：选中
    m.querySelectorAll('.grid.small .card').forEach(el => el.onclick = () => {
      const uidv = el.dataset.uid;
      if (!p.equips.find(x => x.uid === uidv)) return;
      sel.equip = sel.equip === uidv ? null : uidv;
      sel.minion = null;
      render();
    });
    // 点随从：装装备 / 选中（装备永久绑定，没有拆除）
    m.querySelectorAll('.grid:not(.small) .card').forEach(el => el.onclick = () => {
      const uidv = el.dataset.uid;
      if (sel.equip) {
        const eq = sel.equip; sel.equip = null;
        act('equip', { equipUid: eq, minionUid: uidv });
        return;
      }
      sel.minion = sel.minion === uidv ? null : uidv;
      render();
    });
    $('#btnReady').onclick = () => act('setReady', { ready: !p.ready });
  }

  // 观战视角的决斗界面：只读、脱敏（看不到任何手牌与暗置内容，揭晓后看结果）
  function renderDuelWatch(m) {
    const d = G.duel;
    const duelKey = d.round + '-' + d.sub;
    const flow = window.CardView.flowPlan(d);
    if (!d.revealed) {
      revealStep = 0; revealKey = duelKey;
      if (revealTimer) { clearInterval(revealTimer); revealTimer = null; }
    } else {
      if (revealKey !== duelKey) {
        revealKey = duelKey; revealStep = 0;
        if (revealTimer) { clearInterval(revealTimer); revealTimer = null; }
      }
      if (revealStep === 0) revealStep = 1;
      if (!revealTimer && revealStep < flow.total && !d.pendingChoice) {
        revealTimer = setInterval(() => {
          revealStep++;
          if (revealStep >= flow.total) { clearInterval(revealTimer); revealTimer = null; }
          if (G && G.duel && G.duel.revealed) render();
        }, (window.CardView.flowTickMs ? window.CardView.flowTickMs() : (window.CardView.FLOW_MS || 1000)));
      }
    }
    // 抉择暂停时：已完成的战场照常展示结果，播放指针停在暂停战场处
    if (d.pendingChoice && flow.map[d.pendingChoice.fieldId]) {
      revealStep = flow.map[d.pendingChoice.fieldId].start;
      if (revealTimer) { clearInterval(revealTimer); revealTimer = null; }
    }
    if (d.revealed && !d.pendingChoice && revealStep >= flow.total) ackReplayDone(d);   // 播完回执：服务器等所有在线端看完才推进
    const revealOrder = d.fields.map(f => f.id);
    const bcpW = d.pendingChoice || null;
    const sudden = d.round >= G.cfg.suddenFrom ? (d.round - G.cfg.suddenFrom + 1) * (G.cfg.suddenStep || 1) : 0;
    const fieldsHTML = d.fields.map(f => {
      const fst = window.CardView.flowFieldState(flow, f.id, revealStep);
      const shown = d.revealed && fst.shown;
      const just = d.revealed && fst.justField;
      const fDone = d.revealed && fst.done;
      const res = d.revealed && d.results ? (d.results.find(r => r.field === f.id) || null) : null;
      const alivePlayers = window.CardView.fieldViewPlayers(f, res, G);
      const who = alivePlayers.length ? alivePlayers.map(pid => G.players[pid].name).join(f.melee ? ' / ' : ' vs ') : '无存活玩家';
      const evAll = window.CardView.timelineOf(res);
      const curEv = (shown && !fDone && fst.newLine >= 0) ? (evAll[fst.newLine] || null) : null;
      const ustep = (res && d.revealed) ? window.CardView.unitsAtStep(res, fst) : {};
      const tiles = alivePlayers.map(pid => {
        const pl = G.players[pid];
        const r = res && res.units ? (ustep[pid] || res.units[pid]) : null;
        if (d.revealed && shown && r) {
          const ufx = window.CardView.unitFx(curEv, pid, revealStep);
          const mhp = r.maxHp || r.hp || 1;
          return `<div class="d2-unit ${r.dead ? 'dead' : ''} ${ufx.cls}" data-card-tip="${esc(r.cardId || '')}"><div class="uinfo"><b>${esc(r.name)}</b>
            <div class="urow"><i class="d2-owner">${esc(pl.name)}</i><i class="u-atk">${r.atk}</i><i class="u-hp ${r.hp < mhp && !r.dead ? 'hurt' : ''}">${r.hp}</i><span class="u-tag">${r.dead ? '阵亡' : '存活'}</span></div>${window.CardView.eqBadgesHTML(r)}</div>${ufx.html}</div>`;
        }
        if (d.revealed && shown) return `<div class="d2-unit unknown"><span class="q">∅</span><span><i class="d2-owner">${esc(pl.name)}</i>未派遣</span></div>`;
        return `<div class="d2-unit unknown"><span class="q">${d.revealed ? '…' : '?'}</span><span><i class="d2-owner">${esc(pl.name)}</i>${d.revealed ? '结算中…' : '暗置中'}</span></div>`;
      }).join('<span class="d2-vs">VS</span>');
      let badge = `<span class="badge wait">${d.revealed ? (shown && !fDone ? `结算中 ${fst.lines}/${Math.max(1, evAll.length)}` : '结算中…') : '未揭晓'}</span>`;
      let rep = `<div class="wait">${d.revealed ? '⏳ 正在结算本场…' : '暗置中，揭晓后显示结果与伤害明细'}</div>`;
      if (d.revealed && res) {
        const linesAll = E.fieldEventLines(G, res);
        const evHTML = idx => {
          const ev = evAll[idx] || null;
          const ico = window.CardView.eventIcon(ev);
          const cls = ['rl', 'rl-' + (ev ? ev.kind : 'x')];
          if (ev && ev.kind === 'base') cls.push('rl-base');
          if (ev && ev.kind === 'fx') { cls.push('rl-fx'); if (ev.tag) cls.push('rl-tag-' + ev.tag); }
          if (idx === fst.newLine) cls.push('line-in');
          return `<div class="${cls.join(' ')}"><span class="rl-i">${ico}</span><span class="rl-t">${esc(linesAll[idx] || '')}</span></div>`;
        };
        if (fDone) {
          badge = `<span class="badge ${res.winner != null ? 'win' : 'draw'}">${esc(E.fieldResultText(G, res))}</span>`;
          const rwTxt = E.fieldRewardText ? E.fieldRewardText(G, res) : '';
          rep = (linesAll.length ? linesAll.map((_, i) => evHTML(i)).join('') : '<div class="wait">本场无伤害</div>') + (rwTxt ? `<div class="rl reward">${esc(rwTxt)}</div>` : '');
        } else if (shown) {
          const upto = Math.max(0, Math.min(linesAll.length, fst.lines));
          rep = (upto ? linesAll.slice(0, upto).map((_, i) => evHTML(i)).join('') : '') + `<div class="rl rl-wait">⏳ 正在结算本场…</div>`;
        }
      }
      const ffx = (shown && !fDone) ? window.CardView.fieldFx(curEv, revealStep) : { cls: '', html: '' };
      const spellCur = shown && !fDone && curEv && (curEv.kind === 'cast' || (curEv.kind === 'fx' && curEv.trig === 'spell'));
      return `<div class="d2-field ${f.melee ? 'melee' : ''} ${d.revealed ? 'ended' : ''} ${just ? 'just-revealed' : ''} ${ffx.cls} ${spellCur ? 'spell-aura' : ''}">
        <div class="d2-letter" title="战场 ${f.id}">${f.id}</div>
        <div class="d2-box">
          <div class="d2-boxh"><span class="fname">战场 ${f.id}${f.melee ? ' · 混战' : ''}</span><span class="fwho">${esc(who)}</span>${badge}${d.revealed ? window.CardView.battleLogBtnHTML(G, null, f.id) : ''}</div>
          <div class="d2-units">${tiles}</div>
          ${(shown && !fDone && curEv) ? window.CardView.fieldBannerHTML(curEv, G, revealStep) : ''}
          ${ffx.html}${spellCur ? `<div class="spell-burst ${revealStep % 2 ? 'fx-a' : 'fx-b'}">✦</div>` : ''}
        </div>
        <div class="d2-report">${rep}</div>
      </div>`;
    }).join('');
    m.innerHTML = `<div class="duel2 d2-watch">
  <header class="d2-head">
    <div class="d2-title"><b>决斗 · 观战</b><span class="d2-round">大回合 ${d.round} · 小回合 ${d.sub}/${G.cfg.subRounds}</span>
      ${sudden ? `<span class="d2-sudden">⚡ 决胜期：全体攻击力 +${sudden}；平局双方基地各 -1</span>` : ''}
    </div>
    <div class="d2-pills">${G.players.map(pl => `<span class="d2-pill ${pl.alive ? '' : 'dead'}"><b>${esc(pl.name)}</b><span>🪙${pl.gold} · 🏰${pl.hp}${pl.alive ? '' : ' · 已出局'}</span></span>`).join('')}</div>
    ${window.CardView.playSpeedBtnHTML ? window.CardView.playSpeedBtnHTML() : ''}
  </header>
  <div class="d2-body watch-body">
    <section class="d2-right">
      ${pendingWinHTML(G)}
      <div class="bchoice-slot">${bcpW ? window.CardView.battleChoiceHTML(G, bcpW, false) : ''}</div>
      ${fieldsHTML}
      ${window.CardView.duelResStripHTML(G, ME)}
      ${window.CardView.activeAurasHTML(G)}
      <div class="row center" style="margin:8px 0">${window.CardView.duelHistoryBtnHTML(G, 'pDuelHistW')}${window.CardView.battleLogBtnHTML(G, 'pBattleLogW')}</div>
      <div class="d2-note">观战视角：看不到任何玩家手牌与暗置内容；每场揭晓后显示胜负、逐条伤害明细与 F 战场奇遇奖励。</div>
    </section>
  </div>
</div>`;
  }
  // 决斗界面（新布局：左 手牌 / 操作 · 右 战场与逐条伤害明细）
  function renderDuel(m) {
    const d = G.duel;
    if (WATCH) return renderDuelWatch(m);
    const p = G.players[ME];
    const duelKey = d.round + '-' + d.sub;
    const flow = window.CardView.flowPlan(d);
    if (!d.revealed) {
      revealStep = 0; revealKey = duelKey;
      if (revealTimer) { clearInterval(revealTimer); revealTimer = null; }
    } else {
      if (revealKey !== duelKey) {
        revealKey = duelKey; revealStep = 0;
        if (revealTimer) { clearInterval(revealTimer); revealTimer = null; }
      }
      if (revealStep === 0) revealStep = 1;
      if (!revealTimer && revealStep < flow.total && !d.pendingChoice) {
        revealTimer = setInterval(() => {
          revealStep++;
          if (revealStep >= flow.total) { clearInterval(revealTimer); revealTimer = null; }
          if (G && G.duel && G.duel.revealed) render();
        }, (window.CardView.flowTickMs ? window.CardView.flowTickMs() : (window.CardView.FLOW_MS || 1000)));
      }
    }
    // 抉择暂停时：已完成的战场照常展示结果，播放指针停在暂停战场处
    if (d.pendingChoice && flow.map[d.pendingChoice.fieldId]) {
      revealStep = flow.map[d.pendingChoice.fieldId].start;
      if (revealTimer) { clearInterval(revealTimer); revealTimer = null; }
    }
    if (d.revealed && !d.pendingChoice && revealStep >= flow.total) ackReplayDone(d);   // 播完回执：服务器等所有在线端看完才推进
    const revealOrder = d.fields.map(f => f.id);
    const bcp = d.pendingChoice || null;
    const confCount = G.players.filter(pl => pl.alive && pl.duelConfirm).length;
    // #28 出局玩家（含决胜回合被淘汰者）也要能看到本小回合完整结算流程与动画，用只读观战布局展示
    if (!p.alive) return renderDuelWatch(m);
    const cost = E.drawCost(G, p);
    const sudden = d.round >= G.cfg.suddenFrom ? (d.round - G.cfg.suddenFrom + 1) * (G.cfg.suddenStep || 1) : 0;
    const pc = p.pendingCard;
    // 派遣校验：自己的每个战场都必须派 1 名随从，不能空放
    // 只统计自己还有兵可派的战场；冷却中无兵可派的战场不阻塞「准备」
    const myUnfilled = (E.blockingSlots ? E.blockingSlots(G) : E.unfilledSlots(G)).filter(u => u.pid === ME).map(u => u.fieldId);
    const revealing = d.revealed && !bcp && revealStep < flow.total;
    const aliveCount = G.players.filter(pl => pl.alive).length;
    const readyCount = G.players.filter(pl => pl.alive && pl.duelReady).length;
    // 回放播完前不让确认：否则全员确认会自动推进，把正在播的回放截断
    const settleDone = d.revealed && !bcp && !d.resolving && !revealing;
    const statusTxt = d.revealed
      ? (bcp ? `⚡ 结算到「${bcp.cardName}」触发抉择，等待 ${esc(G.players[bcp.pid] ? G.players[bcp.pid].name : '')} 选择…`
        : (revealing ? `⏳ 正在播放结算流程（${Math.min(revealStep, flow.total)}/${flow.total}）…` : `✔ 本小回合已结算，请确认结果（已确认 ${confCount}/${aliveCount}）`))
      : (myUnfilled.length ? `⚠ 派遣不能空放：还差 ${esc(myUnfilled.join('、'))} 未派随从` : (pc ? '先处理下方多余的随从' : (p.duelReady ? `✔ 你已准备，等待其他人准备（已准备 ${readyCount}/${aliveCount}）` : `全员点「准备」后自动揭晓结算（已准备 ${readyCount}/${aliveCount}）`)));

    const head = `<header class="d2-head">
      <div class="d2-title"><b>决斗</b><span class="d2-round">大回合 ${d.round} · 小回合 ${d.sub}/${G.cfg.subRounds}</span>
        ${sudden ? `<span class="d2-sudden">⚡ 决胜期：全体攻击力 +${sudden}；平局双方基地各 -1</span>` : ''}
      </div>
      <div class="d2-tools">${window.CardView.playSpeedBtnHTML ? window.CardView.playSpeedBtnHTML() : ''}${window.CardView.duelHistoryBtnHTML(G, 'pDuelHistDuel')}${window.CardView.battleLogBtnHTML(G, 'pBattleLogDuel')}</div>
      <div class="d2-status ${(!d.revealed && myUnfilled.length) || revealing || bcp ? 'warn' : ''}">${statusTxt}</div>
    </header>`;

    // ── 右侧战场行 ──
    const fieldsHTML = d.fields.map(f => {
      const fst = window.CardView.flowFieldState(flow, f.id, revealStep);
      const shown = d.revealed && fst.shown;
      const just = d.revealed && fst.justField;
      const fDone = d.revealed && fst.done;
      const res = d.revealed && d.results ? (d.results.find(r => r.field === f.id) || null) : null;
      const alivePlayers = window.CardView.fieldViewPlayers(f, res, G);
      const mineHere = alivePlayers.includes(ME);
      const noOpp = alivePlayers.length < 2;
      const who = alivePlayers.length ? alivePlayers.map(pid => G.players[pid].name).join(f.melee ? ' / ' : ' vs ') : '无存活玩家';
      const evAll = window.CardView.timelineOf(res);
      const curEv = (shown && !fDone && fst.newLine >= 0) ? (evAll[fst.newLine] || null) : null;
      const ustep = (res && d.revealed) ? window.CardView.unitsAtStep(res, fst) : {};
      const tileItems = alivePlayers.map(pid => {
        const pl = G.players[pid];
        const pk = (d.picks[f.id] || {})[pid] || {};
        const mn = pk.minion ? pl.minions.find(x => x.uid === pk.minion) : null;
        const mine = pid === ME;
        const r = res && res.units ? res.units[pid] : null;
        let tile;
        if (d.revealed) {
          if (!shown) {
            tile = `<div class="d2-unit unknown"><span class="q">…</span><span><i class="d2-owner">${esc(pl.name)}</i>结算中…</span></div>`;
          } else if (r) {
            const card = mn ? window.CARD_BY_ID[mn.cardId] : null;
            const ur = ustep[pid] || r;
            const ufx = window.CardView.unitFx(curEv, pid, revealStep);
            const tipCid = (mn && mn.cardId) || r.cardId || '';
            tile = `<div class="d2-unit ${mine ? 'mine' : ''} ${ur.dead ? 'dead' : ''} ${ufx.cls}" data-card-tip="${esc(tipCid)}">
              ${card ? `<img src="${Art.url(card)}" alt="" loading="lazy">` : ''}
              <div class="uinfo"><b>${esc(ur.name || r.name)}</b>
                <div class="urow"><i class="d2-owner">${esc(pl.name)}</i><i class="u-atk">${ur.atk}</i><i class="u-hp ${ur.hp < (ur.maxHp || r.maxHp || ur.hp) && !ur.dead ? 'hurt' : ''}">${ur.hp}</i><span class="u-tag">${ur.dead ? '阵亡' : '存活'}</span></div>${(card && choiceLabels(card, pk.choice)) ? `<span class="d2-ctag">抉择：${esc(choiceLabels(card, pk.choice))}</span>` : ''}${window.CardView.eqBadgesHTML(ur)}</div>${ufx.html}
            </div>`;
          } else if (mn) {
            const pendTag = bcp && bcp.fieldId === f.id ? '等待抉择' : '待结算';
            tile = `<div class="d2-unit ${mine ? 'mine' : ''} pending-u" data-card-tip="${esc(mn.cardId)}">
              <img src="${Art.url(window.CARD_BY_ID[mn.cardId])}" alt="" loading="lazy">
              <div class="uinfo"><b>${esc(mn.name)}</b>
                <div class="urow"><i class="d2-owner">${esc(pl.name)}</i><i class="u-atk">${mn.atk}</i><i class="u-hp">${mn.hp}</i><span class="u-tag">${pendTag}</span></div></div>
            </div>`;
          } else {
            tile = `<div class="d2-unit unknown"><span class="q">∅</span><span><i class="d2-owner">${esc(pl.name)}</i>未派遣</span></div>`;
          }
        } else if (mine) {
          tile = mn
            ? `<div class="d2-unit mine" data-card-tip="${esc(mn.cardId)}">
                <img src="${Art.url(window.CARD_BY_ID[mn.cardId])}" alt="" loading="lazy">
                <div class="uinfo"><b>${esc(mn.name)}</b>
                  <div class="urow"><i class="d2-owner">${esc(pl.name)}</i><i class="u-atk">${mn.atk}</i><i class="u-hp">${mn.hp}</i></div>${choiceLabels(window.CARD_BY_ID[mn.cardId], pk.choice) ? `<span class="d2-ctag">抉择：${esc(choiceLabels(window.CARD_BY_ID[mn.cardId], pk.choice))}</span>` : ''}</div>
              </div>`
            : `<div class="d2-unit unknown empty-slot"><span class="q">＋</span><span><i class="d2-owner">${esc(pl.name)}</i>点击派遣</span></div>`;
        } else {
          tile = `<div class="d2-unit unknown"><span class="q">?</span><span><i class="d2-owner">${esc(pl.name)}</i>暗置中</span></div>`;
        }
        if (!d.revealed && mine) {
          const armed = (sel.minion || sel.spell) ? ' armed' : '';
          return { mine: true, html: `<div class="d2-mine${armed}" data-fid="${f.id}" title="点击派遣 / 撤回随从；取消法术请点下方法术标签的 ×">${tile}</div>` };
        }
        return { mine, html: tile };
      });
      // 普通战场：双方之间一个 VS；混战：我方在左，VS 之后并排其余对手（人多自动换行）
      const unitsHTML = f.melee
        ? (() => {
            const mine = tileItems.filter(x => x.mine).map(x => x.html).join('');
            const others = tileItems.filter(x => !x.mine).map(x => x.html).join('');
            return mine ? mine + '<span class="d2-vs">VS</span>' + others : others;
          })()
        : tileItems.map(x => x.html).join('<span class="d2-vs">VS</span>');

      const spChips = [];
      for (const pid of alivePlayers) {
        const pk = (d.picks[f.id] || {})[pid] || {};
        const pl = G.players[pid];
        const sp = pk.spell ? pl.spells.find(x => x.uid === pk.spell) : null;
        if (!sp) continue;
        const mine = pid === ME;
        if (!d.revealed && !mine) continue;
        if (d.revealed && !shown) continue;
        const chTxt = choiceLabels(window.CARD_BY_ID[sp.cardId], pk.spellChoice);
        spChips.push(`<span class="d2-sp ${mine ? 'mine' : ''}" data-card-tip="${esc(sp.cardId || '')}"><i class="spx">✦</i>${esc(sp.name)}<em>速 ${sp.speed}</em><i class="d2-owner">${esc(pl.name)}${mine ? '（你）' : ''}</i>${chTxt ? `<i class="d2-ctag">抉择：${esc(chTxt)}</i>` : ''}${mine && !d.revealed ? `<button type="button" class="d2-sp-cancel" data-cspell="${esc(f.id)}" title="取消派遣这张法术（保留已派随从）">×</button>` : ''}</span>`);
      }

      let badge = `<span class="badge wait">${d.revealed ? (bcp && bcp.fieldId === f.id ? '等待抉择' : (shown && !fDone ? `结算中 ${fst.lines}/${Math.max(1, evAll.length)}` : '结算中…')) : (mineHere ? '等待揭晓' : '未揭晓')}</span>`;
      let rep = `<div class="wait">${d.revealed ? (bcp && bcp.fieldId === f.id ? '⏸ 本场触发抉择，等待玩家选择后继续结算' : '⏳ 正在结算本场…') : (mineHere ? '已暗置 · 揭晓后显示攻击 / 受击明细' : '非我方战场 · 等待揭晓')}</div>`;
      if (d.revealed && res && noOpp) {
        badge = `<span class="badge draw">无对手 · 不结算</span>`;
        rep = `<div class="wait">本场不足 2 名存活玩家</div>`;
      } else if (d.revealed && res) {
        const linesAll = E.fieldEventLines(G, res);
        const evHTML = idx => {
          const ev = evAll[idx] || null;
          const ico = window.CardView.eventIcon(ev);
          const cls = ['rl', 'rl-' + (ev ? ev.kind : 'x')];
          if (ev && ev.kind === 'base') cls.push('rl-base');
          if (ev && ev.kind === 'fx') { cls.push('rl-fx'); if (ev.tag) cls.push('rl-tag-' + ev.tag); }
          if (idx === fst.newLine) cls.push('line-in');
          return `<div class="${cls.join(' ')}"><span class="rl-i">${ico}</span><span class="rl-t">${esc(linesAll[idx] || '')}</span></div>`;
        };
        if (fDone) {
          const cls = res.winner === ME ? 'win' : (res.winner != null ? 'lose' : 'draw');
          const label = res.winner != null && res.winner !== ME ? E.fieldResultText(G, res) + '（对方）' : E.fieldResultText(G, res);
          badge = `<span class="badge ${cls}">${esc(label)}</span>`;
          const rwTxt = E.fieldRewardText ? E.fieldRewardText(G, res) : '';
          rep = (linesAll.length ? linesAll.map((_, i) => evHTML(i)).join('') : `<div class="wait">本场无伤害</div>`) + (rwTxt ? `<div class="rl reward">${esc(rwTxt)}</div>` : '');
        } else if (shown) {
          const upto = Math.max(0, Math.min(linesAll.length, fst.lines));
          rep = (upto ? linesAll.slice(0, upto).map((_, i) => evHTML(i)).join('') : '') + `<div class="rl rl-wait">⏳ 正在结算本场…</div>`;
        }
      }

      const ffx = (shown && !fDone) ? window.CardView.fieldFx(curEv, revealStep) : { cls: '', html: '' };
      const spellCur = shown && !fDone && curEv && (curEv.kind === 'cast' || (curEv.kind === 'fx' && curEv.trig === 'spell'));
      return `<div class="d2-field ${f.melee ? 'melee' : ''} ${d.revealed ? 'ended' : ''} ${just ? 'just-revealed' : ''} ${ffx.cls} ${spellCur ? 'spell-aura' : ''} ${bcp && bcp.fieldId === f.id ? 'just-revealed' : ''}">
        <div class="d2-letter" title="战场 ${f.id}">${f.id}</div>
        <div class="d2-box">
          <div class="d2-boxh"><span class="fname">战场 ${f.id}${f.melee ? ' · 混战' : ''}</span><span class="fwho">${esc(who)}</span>${badge}${d.revealed ? window.CardView.battleLogBtnHTML(G, null, f.id) : ''}</div>
          <div class="d2-units">${unitsHTML}</div>
          ${spChips.length ? `<div class="d2-spl">${spChips.join('')}</div>` : ''}
          ${(shown && !fDone && curEv) ? window.CardView.fieldBannerHTML(curEv, G, revealStep) : ''}
          ${ffx.html}${spellCur ? `<div class="spell-burst ${revealStep % 2 ? 'fx-a' : 'fx-b'}">✦</div>` : ''}
        </div>
        <div class="d2-report">${rep}</div>
      </div>`;
    }).join('');

    const pendHTML = (pc && !d.revealed) ? window.CardView.pendingPanelHTML(G, p) : '';

    m.innerHTML = `<div class="duel2">
  ${head}
  <div class="d2-body">
    <section class="d2-left">
      <div class="d2-sec">
        <div class="d2-sech"><b>随从</b><small>占 ${E.minionSlotCount(p.minions)}/${E.MINION_CAP} 格 · 冷却中的置灰，同一小回合不可重复派遣；每名随从只能升级一次</small><button class="btn sm d2-sort" id="btnDSort" title="把没用过的可用卡放前面，同组按稀有度从高到低">⇅ 整理（未用在前）</button></div>
        <div class="d2-minions">
          ${p.minions.map(mn => {
            const usable = E.minionUsable(G, ME, mn);
            const uc = E.upgradeCost(mn);
            const skill = E.isSkillRarity(mn);
            return `<div class="d2-mslot">
              ${cardHTML(window.CARD_BY_ID[mn.cardId], { inst: mn, pid: ME, sel: sel.minion === mn.uid, cls: usable ? '' : 'cooling', game: G })}
              <div class="d2-msbtns">${d.revealed ? '' : `<button class="btn sm d2-up ${skill ? 'gold' : ''}" data-up="${mn.uid}" ${uc === null ? 'disabled' : ''}>${uc === null ? '已升级' : `${skill ? '强化技能 ' : '升级 '}${uc} 金`}</button>`}${window.CardView.minionExtraBtnsHTML(G, p.id, mn, !!d.revealed || !!pc)}</div>
            </div>`;
          }).join('') || '<div class="dim">还没有随从</div>'}
        </div>
      </div>
      <div class="d2-sec">
        <div class="d2-sech"><b>装备</b><small>点装备选中，再点下方随从装上（每名随从 1 件，永久绑定；场上 / 场下揭晓前都能装）</small></div>
        <div class="d2-equips ${d.revealed ? 'locked' : ''}">
          ${p.equips.map(e => `<div class="d2-mcard">${cardHTML(window.CARD_BY_ID[e.cardId], { inst: e, pid: ME, sel: !d.revealed && sel.equip === e.uid })}</div>`).join('') || '<div class="dim">没有装备</div>'}
        </div>
      </div>
      <div class="d2-sec">
        <div class="d2-sech"><b>法术</b><small>本大回合用过即锁定，大回合结束后刷新；同战场按速度从低到高结算</small></div>
        <div class="d2-spells ${d.revealed ? 'locked' : ''}">
          ${p.spells.map(s => { const ready = s.cdRound !== d.round; return `<div class="d2-mcard">${cardHTML(window.CARD_BY_ID[s.cardId], { inst: s, pid: ME, sel: !d.revealed && sel.spell === s.uid, cls: ready ? '' : 'cooling' })}</div>`; }).join('') || '<div class="dim">没有法术</div>'}
        </div>
      </div>
      ${pendHTML}
      <footer class="d2-acts">
        ${d.revealed ? '' : synthBar(p)}
        <div class="d2-res">
          <span>🪙 <b>${p.gold}</b></span><span>🏰 <b>${p.hp}</b></span>${p.tech ? `<span>⚙ <b>${p.tech}</b></span>` : ''}<span>⚔ <b>${E.minionSlotCount(p.minions)}/${E.MINION_CAP}</b></span>
          <span class="dim">保底 ${p.pity}/9</span>
          <span class="d2-tip ${!d.revealed && myUnfilled.length ? 'warn' : ''}">${d.revealed ? (bcp ? `⚡ 等待 ${esc(G.players[bcp.pid] ? G.players[bcp.pid].name : '')} 完成战斗抉择` : `本小回合已结算，等待全员确认（已确认 ${confCount}/${aliveCount}）`) : (myUnfilled.length ? `⚠ 每个战场必须派 1 名随从：还差 ${esc(myUnfilled.join('、'))}` : (p.duelReady ? `✔ 已准备（已准备 ${readyCount}/${aliveCount}），全员准备后自动揭晓` : (sel.equip ? '已选装备 → 点随从装上' : `① 点选随从 / 法术　② 点右方己方战场派遣　③ 点「准备」（已准备 ${readyCount}/${aliveCount}）`)))}</span>
        </div>
        <div class="d2-btns">
          <span class="d2-lbl">抽卡 ${cost} 金</span>
          <button class="btn sm primary" data-dd="minion" ${d.revealed || pc ? 'disabled' : ''}>种族随从</button>
          <button class="btn sm primary" data-dd="neutral" ${d.revealed || pc ? 'disabled' : ''}>中立随从</button>
          <button class="btn sm primary" data-dd="equip" ${d.revealed || pc ? 'disabled' : ''}>装备</button>
          <button class="btn sm primary" data-dd="spell" ${d.revealed || pc ? 'disabled' : ''}>法术</button>
          ${sel.equip && !d.revealed ? '<button class="btn sm" data-unequip="1">取消选装备</button>' : ''}
          ${!d.revealed ? undoBtnHTML(G, ME, 'btnDUndo') : ''}
          ${d.revealed ? `<button class="btn ${p.duelConfirm ? 'gold' : 'primary'} sm" id="btnConfirmSettle" ${!settleDone ? `disabled title="${bcp ? '请先完成当前战斗抉择后再确认' : (revealing ? '回放播放完后才能确认' : '暂不能确认')}"` : ''}>${p.duelConfirm ? `✔ 已确认（${confCount}/${aliveCount}）` : `${G.pendingWinner != null ? '确认结果并进入胜利页' : '确认本场结果'}（${confCount}/${aliveCount}）`}</button>` : `<button class="btn ${p.duelReady ? 'gold' : 'primary'} sm" id="btnDuelReady" ${(!p.duelReady && (myUnfilled.length || !!pc)) ? 'disabled title="先派满所有战场随从（并处理待抽随从）后再准备"' : ''}>${p.duelReady ? '✔ 已准备（点此取消）' : '准备'}</button>`}
        </div>
      </footer>
    </section>
    <div class="d2-div" aria-hidden="true"></div>
    <section class="d2-right">
      ${pendingWinHTML(G)}
      ${window.CardView.duelResStripHTML(G, ME)}
      ${window.CardView.activeAurasHTML(G)}
      <div class="bchoice-slot">${bcp ? window.CardView.battleChoiceHTML(G, bcp, bcp.pid === ME, '卡面效果将在你选定后立即执行') : ''}</div>
      ${fieldsHTML}
      <div class="d2-note">${d.revealed ? `按 ${revealOrder.join(' → ')} 顺序逐场揭晓；右侧逐条列出谁对谁造成了多少伤害。` : '暗置阶段：只有自己派出的随从 / 法术可见，对手一律显示「暗置中」；揭晓后显示逐条伤害明细。'}</div>
    </section>
  </div>
</div>`;

    m.querySelectorAll('[data-syn]').forEach(b => b.onclick = () => {
      act('combine', { type: b.dataset.syn });
    });
    m.querySelectorAll('[data-unequip]').forEach(b => b.onclick = () => { sel.equip = null; render(); });
    const drb = document.querySelector('#btnDuelReady');
    if (drb) drb.onclick = () => act('setReady', { ready: !p.duelReady });
    const dsb = document.querySelector('#btnDSort');
    if (dsb) dsb.onclick = () => act('sortHand', {});
    const dub = document.querySelector('#btnDUndo');
    if (dub) dub.onclick = () => { if (!dub.disabled) { sel.minion = sel.spell = sel.equip = null; act('undo', {}); } };
    m.querySelectorAll('[data-cspell]').forEach(b => b.onclick = e => {
      e.preventDefault(); e.stopPropagation();
      if (d.revealed) return;
      sel.spell = null;
      act('cast', { fieldId: b.dataset.cspell, spellUid: null });
    });
    const csb = document.querySelector('#btnConfirmSettle');
    if (csb) csb.onclick = () => { if (!csb.disabled) act('confirmSettle', { ready: !p.duelConfirm }); };
    m.querySelectorAll('[data-dd]').forEach(b => b.onclick = () => {
      if (b.disabled) return;
      act('draw', { pool: b.dataset.dd });
    });
    m.querySelectorAll('[data-replace]').forEach(b => b.onclick = () => {
      sel.minion = null; sel.spell = null;
      act('replace', { uid: b.dataset.replace });
    });
    m.querySelectorAll('[data-sellpend]').forEach(b => b.onclick = () => { sel.minion = null; sel.spell = null; act('sellPending', {}); });
    m.querySelectorAll('[data-discardpend]').forEach(b => b.onclick = () => { sel.minion = null; sel.spell = null; act('discardPending', {}); });
    bindExtraMinionBtns(m, p);
    m.querySelectorAll('[data-up]').forEach(b => b.onclick = e => {
      e.stopPropagation();
      if (b.disabled) return;
      act('upgrade', { uid: b.dataset.up });
    });
    m.querySelectorAll('.d2-minions .card').forEach(el => el.onclick = () => {
      const mn = p.minions.find(x => x.uid === el.dataset.uid);
      if (!mn) return;
      if (sel.equip && !d.revealed) {
        const eqUid = sel.equip; sel.equip = null;
        act('equip', { equipUid: eqUid, minionUid: mn.uid });
        return;
      }
      if (d.revealed) return;
      if (!E.minionUsable(G, ME, mn)) return toast('该随从冷却中');
      sel.minion = sel.minion === mn.uid ? null : mn.uid; sel.spell = null; render();
    });
    m.querySelectorAll('.d2-equips .card').forEach(el => el.onclick = () => {
      if (d.revealed) return;
      const uid = el.dataset.uid;
      sel.equip = sel.equip === uid ? null : uid;
      if (sel.equip) { sel.minion = null; sel.spell = null; }
      render();
    });
    m.querySelectorAll('.d2-spells .card').forEach(el => el.onclick = () => {
      if (d.revealed) return;
      const sp = p.spells.find(x => x.uid === el.dataset.uid);
      if (!sp) return;
      if (sp.active) return toast('该持续性法术正在生效中，被否决后才能重新释放');
      if (sp.cdRound === G.duel.round) return toast('该法术本大回合已用过，大回合结束后刷新');
      sel.spell = sel.spell === sp.uid ? null : sp.uid; sel.minion = null; sel.equip = null; render();
    });
    m.querySelectorAll('.d2-mine').forEach(el => el.onclick = () => {
      if (d.revealed) return;
      const fid = el.dataset.fid;
      const pk = (d.picks[fid] || {})[ME] || {};
      if (sel.minion) {
        const uidv = sel.minion; sel.minion = null;
        // #7 抉择改为战斗结算触发到时再选，派遣时不再预弹窗
        act('assign', { fieldId: fid, minionUid: uidv });
        return;
      }
      if (sel.spell) {
        const uidv = sel.spell; sel.spell = null;
        const sp = p.spells.find(x => x.uid === uidv);
        const mode = askSpellMode(sp);
        if (mode === null) { render(); return; }
        act('cast', { fieldId: fid, spellUid: uidv, mode });
        return;
      }
      if (pk.minion) {
        // #23 点战场只撤回随从，不再连带把法术也撤掉；取消法术走法术标签上的 ×
        act('assign', { fieldId: fid, minionUid: null });
        if (pk.spell) toast('已撤回该战场的随从；如需取消法术请点下方法术右侧的 ×');
      } else if (pk.spell) {
        toast('点法术右侧的 × 可单独取消派遣法术');
      } else {
        toast('派遣不能空放：先在左侧点选一个随从或法术，再点这个战场');
      }
    });
  }
  // ───────── 结束 ─────────
  function renderOver(m) {
    const w = G.winner != null ? G.players[G.winner] : null;
    m.innerHTML = `<div class="panel center">
  <h2 class="winner">${w ? (WATCH ? esc(w.name) + ' 获胜' : (w.id === ME ? '你赢了！' : esc(w.name) + ' 获胜')) : '平局'}</h2>
  <p>共进行 ${G.duel ? G.duel.round : 0} 个大回合。</p>
  <p class="dim">${WATCH ? '观战结束，等主持台开下一局。' : '等主持台开下一局。'}</p>
  <div class="row center"><button class="btn sm" id="pHistEnd">📜 跑团历史（${(G.adventure && G.adventure.history || []).length}）</button>${window.CardView.duelHistoryBtnHTML(G, 'pDuelHistEnd')}</div>
</div>`;
    const he = document.querySelector('#pHistEnd'); if (he) he.onclick = openPHistory;
  }

  // ───────── 渲染 ─────────
  function renderLog() {
    window.CardView.setListHTML($('#pLog'), G ? G.log.slice(-120).reverse().map(l => `<div class="lline">${l}</div>`).join('') : '');
  }

  function currentFaction() {
    if (WATCH) return null;
    if (G && G.players && G.players[ME]) return G.players[ME].race;
    if (S && S.seats) {
      const seat = S.seats.find(x => x.pid === ME);
      if (seat && seat.race) return seat.race;
    }
    return null;
  }

  function render() {
    if (window.FactionTheme) window.FactionTheme.apply(currentFaction());
    renderTop();
    renderLog();
    const m = $('#pMain');
    // 决斗阶段放宽容器并切到两栏对战布局；同时锁定页面，手机战斗时不随手指滑动偏移
    const inDuel = !!(S && !S.inLobby && G && G.phase === 'duel');
    if (m) m.classList.toggle('pmain-wide', inDuel);
    document.body.classList.toggle('duel-lock', inDuel);
    if (!S) return renderJoin(m);
    if (S.inLobby || !G) return renderLobby(m);
    if (G.phase === 'adventure') return renderAdventure(m);
    if (G.phase === 'prep') return renderPrep(m);
    if (G.phase === 'duel') {
      renderDuel(m);
      const spb = m.querySelector('[data-playspeed]');
      if (spb) spb.onclick = () => {
        if (revealTimer) { clearInterval(revealTimer); revealTimer = null; }
        window.CardView.cyclePlaySpeed();
        render();
      };
      return;
    }
    if (G.phase === 'over') return renderOver(m);
    m.innerHTML = '<div class="panel center"><p class="dim">等待中…</p></div>';
  }

  function connect(token) {
    Net.connect(ROOM_ID, token, {
      onState: s => {
        if (!s || !s.you) return;
        const wantRole = WATCH ? 'spectator' : 'player';
        if (s.you.role !== wantRole) return;
        if (s.roomId) { ROOM_ID = s.roomId; ROOM_CODE = s.code || ROOM_CODE; }
        if (window.EventDSL && Array.isArray(s.customGroups)) EventDSL.installCustom(window.EVENT_GROUPS, s.customGroups);
        if (window.CardDSL && Array.isArray(s.customCards)) CardDSL.installCustom(window.CARDS, s.customCards);
        S = s;
        ME = WATCH ? null : s.you.pid;
        G = s.game || null;
        if (!WATCH && G && !G.players[ME]) { S = null; G = null; }
        render();
      },
      onStatus: ok => { ONLINE = ok; renderTop(); },
      onNotice: n => {
        if (!n) return;
        if (n.type === 'roomClosed' || n.type === 'kicked') {
          toast(n.msg || '房间已关闭');
          try { localStorage.removeItem(tokenKey()); } catch (e) { }
          setTimeout(() => { location.hash = 'gate'; location.reload(); }, 900);
        }
      },
    });
  }

  async function leaveRoom() {
    if (!S) { location.hash = 'gate'; location.reload(); return; }
    if (!confirm(WATCH ? '离开观战？' : '离开这个房间？大厅离开会释放席位，对局中离开席位会转为托管。')) return;
    try { await Net.leave(); } catch (e) { }
    try { localStorage.removeItem(tokenKey()); } catch (e) { }
    location.hash = 'gate'; location.reload();
  }

  async function init() {
    window.CardView.indexCards();
    E.applyOverrides();
    // #7 结算中内联抉择提交（仅本人可提交，服务端二次校验）
    window.CardView.setBattleChoiceHandler(selArr => { act('battleChoice', { choices: selArr }); });
    // 主区 / 战报改为增量重绘：状态刷新与结算动画节拍不再整块替换 DOM，页面不再跳动
    ['#pMain', '#pLog'].forEach(sel => { const el = $(sel); if (el) window.CardView.morphify(el); });
    const lg = $('#btnPGate');
    if (lg) lg.onclick = leaveRoom;
    if (!ROOM_ID) { render(); return; }
    let token = null;
    try { token = localStorage.getItem(tokenKey()); } catch (e) { }
    if (token) {
      let st = null;
      try { st = await fetch('/api/rooms/' + encodeURIComponent(ROOM_ID) + '/state?token=' + encodeURIComponent(token)).then(x => x.json()); } catch (e) { }
      if (st && st.you && st.you.role === (WATCH ? 'spectator' : 'player')) { connect(token); return; }
      try { localStorage.removeItem(tokenKey()); } catch (e) { }
    }
    render();
  }

  // 由 boot.js 决定何时启动（仅联机玩家端）
  window.__getMainGame = () => G;
  window.Player = { init, getGame: () => G };
})();
