/* 种族纷争 · 主持台 UI
 * 两种模式：
 *   离线（index.html）  状态在本机，动作直接调引擎，存档在 localStorage
 *   联机（host.html）   状态来自服务器，动作走 Net.act，主持台拿全量视图
 */
(function () {
  'use strict';
  const E = window.Engine;
  const $ = s => document.querySelector(s);
  const esc = window.CardView.esc;
  const cardHTML = (c, opts) => window.CardView.cardHTML(c, Object.assign({ game: G }, opts || {}));
  const indexCards = window.CardView.indexCards;

  let G = null;
  let sel = { player: 0, minion: null, spell: null, equip: null, replace: null };

  // 隐藏奖励明细（引擎 hiddenInfo：实际奖励 / 代价 / 说明；缺省兼容旧字段 bonus）
  function hiddenDetail(r) {
    if (!r) return '';
    const h = r.hiddenInfo;
    if (!h) return r.bonus ? `<span class="hidden-bonus">🎁 隐藏奖励：${esc(r.bonus)}</span>` : '';
    const give = h.giveText || '';
    const cost = h.costText ? `；代价：${esc(h.costText)}` : '';
    const why = h.why ? ` — ${esc(h.why)}` : '';
    return `<span class="hidden-bonus">🎁 隐藏奖励：${esc(give)}${h.pendingDraw ? '（卡牌备战时抽取）' : ''}${cost}${why}</span>`;
  }

  // 随从格占用：全量视图直接算；脱敏视图用服务端下发的公开字段 minionSlots
  function slotsOf(p) {
    if (!p) return 0;
    if (p.minionSlots != null) return p.minionSlots;
    return E.minionSlotCount(p.minions || []);
  }

  // 是否已暗置选择：脱敏视图只有 a.chosen 布尔表；全量视图（离线 / 主持台全可见）直接看 a.choices
  function hasChosen(a, pl) {
    if (!a) return false;
    if (a.chosen) return !!a.chosen[pl.id];
    return !!(a.choices && a.choices[pl.id] !== undefined);
  }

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
        return `<div class="histrow ${r.skipped ? 'skip' : 'ok'}"><b>${esc(r.name || ('玩家' + (Number(pid) + 1)))}</b><span>${txt}</span></div>`;
      }).join('');
      return `<div class="hist-item">
        <div class="hist-head"><b>事件 ${h.n} · ${esc(h.title || '')}</b><span class="theme">${esc(h.theme || '')}</span></div>
        <div class="hist-text">${esc(h.text || '')}</div>
        <div class="hist-rows">${rows || '<div class="dim">无玩家记录</div>'}</div>
      </div>`;
    }).join('');
  }

  function openHistory() {
    if (!G) return;
    const a = G.adventure;
    const n = (a && Array.isArray(a.history)) ? a.history.length : 0;
    const m = $('#modal'), body = $('#modalBody');
    m.hidden = false;
    body.innerHTML = `<div class="dexhead histhead">
  <h2>📜 跑团历史 <small>已揭晓 ${n} / 共 ${a ? a.deck.length : 0} 个事件</small></h2>
  <button class="btn ghost" id="histClose">关闭</button>
</div>
<div class="histlist">${historyHTML()}</div>`;
    $('#histClose').onclick = () => { m.hidden = true; };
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

  // 抉择标签：把玩家所选的选项索引转成可读文案
  function choiceLabels(cardDef, picked) {
    if (!cardDef || !Array.isArray(cardDef.choices) || !Array.isArray(picked) || !picked.length) return '';
    return picked.map(i => cardDef.choices[i] && cardDef.choices[i].label).filter(Boolean).join(' / ');
  }
  // 带抉择的卡牌在派遣 / 施法前，让玩家自己选（单选 / 多选 / 可重复）；条件不满足的选项禁用
  function askDuelChoice(cd, pid, fid) {
    const d = G.duel;
    const choices = (cd && cd.choices) || [];
    const pl = G.players[pid];
    const f = d.fields.find(x => x.id === fid);
    const others = f ? f.players.filter(x => x !== pid && G.players[x].alive) : [];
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


  // 决斗期的抽卡 / 升级入口。与备战一致：先抽卡；抽到随从且满格时再由玩家选择替换谁。
  function duelDrawBar(p, d) {
    const cost = E.drawCost(G, p);
    const full = E.minionSlotCount(p.minions) >= E.MINION_CAP;
    const locked = !!p.pendingCard;
    if (d.revealed) return `<div class="drawbar dim">本小回合已结算，下一个小回合开始前可以继续抽卡。</div>`;
    return `<div class="drawbar">
    <span class="lbl">决斗中抽卡（每次 ${cost} 金）</span>
    <button class="btn primary" data-dd="minion" ${locked ? 'disabled' : ''}>种族随从</button>
    <button class="btn primary" data-dd="neutral" ${locked ? 'disabled' : ''}>中立随从</button>
    <button class="btn primary" data-dd="equip" ${locked ? 'disabled' : ''}>装备</button>
    <button class="btn primary" data-dd="spell" ${locked ? 'disabled' : ''}>法术</button>
    ${full
      ? `<span class="hint warn">随从已满 ${E.MINION_CAP} 张：抽到随从后再选替换目标</span>`
      : `<span class="hint">随从 ${E.minionSlotCount(p.minions)}/${E.MINION_CAP}</span>`}
    <span class="hint">保底 ${p.pity}/9</span>
  </div>`;
  }
  let setup = { count: 3, races: [null, null, null, null], cfg: {} };

  // 逐场揭晓：揭晓后按字母序一场一场亮出来，避免一次全亮
  let revealStep = 0, revealTimer = null, revealKey = '';
  // 回放完成回执（联机）：每个客户端看完本小回合结算动画后告知服务器，服务器集齐所有在线客户端回执才推进
  let ackKey = '';
  function ackReplayDone(d) {
    if (!REMOTE || !d || !window.Net || !Net.roomPost) return;
    const key = d.round + '-' + d.sub + '|' + (d.results || []).map(r => r.field + ':' + ((r.timeline || r.events || []).length)).join(',');
    if (ackKey === key) return;
    ackKey = key;
    try { const p = Net.roomPost('/replayDone', { round: d.round, sub: d.sub }); if (p && p.catch) p.catch(() => { }); } catch (e) { }
  }

  // ───────── 联机 ─────────
  let REMOTE = false;
  let ROOM_ID = String(window.UI_ROOM_ID || '').toUpperCase() || null;
  let ROOM = null;        // 服务器下发的房间视图（座位 / 房间码 / 规则）
  let ONLINE = true;      // 与服务器的连接状态

  // #6：揭晓结算后不再定时自动进入下一小回合，等全员「确认本场结果」（主持台仍可手动兜底推进）
  let offlineAutoNextTimer = null;
  function scheduleOfflineAutoNext() {
    if (offlineAutoNextTimer) { clearTimeout(offlineAutoNextTimer); offlineAutoNextTimer = null; }
  }

  // 统一动作入口：离线直接调引擎，联机发给服务器
  function act(type, args) {
    args = args || {};
    if (REMOTE) {
      return Net.act(type, args).then(r => {
        if (r && r.ok === false && r.msg) alert(r.msg);
        return r || { ok: false };
      });
    }
    const pid = args.pid === undefined ? sel.player : args.pid;
    const r = Actions.run(E, G, type, pid, args, { host: true });
    if (r && r.ok === false && r.msg) alert(r.msg);
    save(); render();
    scheduleOfflineAutoNext();
    return Promise.resolve(r);
  }

  // #11 投金进化 / 投喂龙卡按钮绑定（主持台可代任意席位操作，传入 p.id）
  function bindExtraMinionBtns(rootEl, p) {
    if (!rootEl || !p) return;
    rootEl.querySelectorAll('[data-invest]').forEach(b => b.onclick = e => {
      e.preventDefault(); e.stopPropagation();
      if (!b.disabled) act('invest', { pid: p.id, uid: b.dataset.invest });
    });
    rootEl.querySelectorAll('[data-feedopen]').forEach(b => b.onclick = e => {
      e.preventDefault(); e.stopPropagation();
      if (b.disabled) return;
      const eaterUid = b.dataset.feedopen;
      window.CardView.openFeedModal(G, p.id, eaterUid, foodUid => act('feed', { pid: p.id, uid: eaterUid, foodUid }));
    });
  }
  function evDrawsChipsHTML(evDraws) {
    if (!evDraws || !evDraws.length) return '';
    return `<div class="eventdraws">跑团抽到的卡（点 ℹ 看详情）：${evDraws.map(d => {
      const dc = (window.CARDS || []).find(x => x.name === d.name) || {};
      return `<span class="evdraw-chip"><b>${esc(d.name)}</b>${dc.type === 'minion' ? ` ${dc.atk}/${dc.hp}` : ''}${dc.id ? ` <button type="button" class="cinfo-mini" data-cinfo="${esc(dc.id)}" title="查看卡牌详情">ℹ</button>` : ''}</span>`;
    }).join('')}</div>`;
  }

  // ───────── 存档 ─────────
  // v2：跑团事件改用事件组数据（gXX:n）。旧版 ev 编号的存档不再兼容，直接作废重新开局。
  const SAVE_KEY = 'wowtribes.save.v2';
  const OLD_SAVE_KEY = 'wowtribes.save';
  function save() { if (REMOTE) return; try { localStorage.setItem(SAVE_KEY, JSON.stringify(G)); } catch (e) { } }
  function load() {
    if (REMOTE) return false;
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      if (!raw) { localStorage.removeItem(OLD_SAVE_KEY); return false; }
      const data = JSON.parse(raw);
      if (data && data.adventure && Array.isArray(data.adventure.deck)) {
        const ok = data.adventure.deck.every(id => (window.EVENT_GROUPS || []).some(gr => gr.id === String(id).split(':')[0]));
        if (!ok) { localStorage.removeItem(SAVE_KEY); return false; }
      }
      G = data; return true;
    } catch (e) { }
    return false;
  }

  // ───────── 顶栏 ─────────
  function renderTop() {
    const ph = G ? G.phase : 'setup';
    const names = { setup: '准备开局', adventure: '① 跑团阶段', prep: '② 备战阶段', duel: '③ 决斗阶段', over: '对局结束' };
    $('#phaseLabel').textContent = REMOTE && ROOM
      ? `房间 ${ROOM.code}　${ONLINE ? '● 已连接' : '○ 断线重连中…'}`
      : (names[ph] || '') + ' · 离线单机';
    const order = ['adventure', 'prep', 'duel'];
    $('#steps').innerHTML = order.map(k =>
      `<span class="step ${ph === k ? 'on' : ''} ${order.indexOf(ph) > order.indexOf(k) ? 'done' : ''}">${names[k]}</span>`
    ).join('<i>›</i>');
  }

  // ───────── 玩家侧栏 ─────────
  function renderPlayers() {
    if (!G) {
      // 大厅阶段：显示座位
      if (REMOTE && ROOM) {
        $('#players').innerHTML = ROOM.seats.map(s => {
          const race = (window.RACES || []).find(r => r.id === s.race);
          return `<div class="pcard f-${s.race || 'neutral'}">
  <div class="phead"><b>${esc(s.name)}</b><span class="prace f-${s.race || 'neutral'}" style="--rc:${race ? race.color : '#666'}">${race ? race.name : '未选族'}</span></div>
  <div class="pstats"><span>${s.controller === 'server' ? '🤖 服务端玩家（自动）' : s.controller === 'host' ? '🎮 无设备（主持台代操作）' : (s.online ? '● 在线' : '○ 离线')}</span></div>
</div>`;
        }).join('') || '<div class="dim">还没有人加入</div>';
      } else {
        $('#players').innerHTML = '';
      }
      return;
    }
    $('#players').innerHTML = G.players.map(p => {
      const race = (window.RACES || []).find(r => r.id === p.race);
      const seat = REMOTE && ROOM ? ROOM.seats.find(s => s.pid === p.id) : null;
      const net = seat ? `<span class="netdot ${seat.online ? 'on' : 'off'}" title="${seat.online ? '在线' : '离线'}"></span>` : '';
      const ready = G.phase === 'prep' && p.ready ? '<span class="ready">✔ 已准备</span>' : '';
      return `<div class="pcard f-${p.race || 'neutral'} ${sel.player === p.id ? 'active' : ''} ${p.alive ? '' : 'dead'}" data-pid="${p.id}">
  <div class="phead"><b>${net}${esc(p.name)}</b><span class="prace f-${p.race || 'neutral'}" style="--rc:${race ? race.color : '#666'}">${race ? race.name : '未选族'}</span></div>
  <div class="pstats">
    <span title="金币">🪙 ${p.gold}</span>
    <span title="基地生命">🏰 ${p.hp}</span>
    <span title="随从">${p.handHidden ? '🔒 ' : ''}⚔ ${slotsOf(p)}</span>
    <span title="法术">✦ ${p.handHidden ? (p.spellCount || 0) : p.spells.length}</span>
    <span title="装备">⛨ ${p.handHidden ? (p.equipCount || 0) : p.equips.length}</span>
    ${p.tech ? `<span title="科技（3/6/10 点解锁全族加成）">⚙ ${p.tech}</span>` : ''}
    ${ready}
  </div>
</div>`;
    }).join('');
    document.querySelectorAll('.pcard').forEach(el => el.onclick = () => {
      sel.player = +el.dataset.pid; sel.minion = null; sel.spell = null; render();
    });
  }

  function renderLog() {
    // 跑团历史入口固定在右侧战报栏顶部（不再挤在主区底部）
    const hb = $('#btnHist');
    if (hb) {
      const a = G && G.adventure;
      const n = (a && Array.isArray(a.history)) ? a.history.length : 0;
      hb.hidden = !(G && a);
      hb.innerHTML = `📜 跑团历史 <span class="hist-count">${n}</span>`;
      hb.title = `已揭晓 ${n} 个事件，点击查看跑团历史`;
      hb.onclick = openHistory;
    }
    const lg = $('#hLog');
    if (!G) { window.CardView.setListHTML(lg, ''); return; }
    window.CardView.setListHTML(lg, G.log.slice(-120).reverse().map(l => `<div class="lline">${l}</div>`).join(''));
  }

  // ───────── 主区路由 ─────────
  function renderMain() {
    const m = $('#hMain');
    // 决斗阶段切到全宽对战布局（隐藏左侧玩家栏与右侧战报，玩家切换放进决斗顶栏）
    const lay = document.querySelector('.layout');
    if (lay) lay.classList.toggle('duel-full', !!(G && G.phase === 'duel' && G.duel));
    if (REMOTE && !G) return renderLobby(m);
    if (!G) return renderSetup(m);
    if (G.phase === 'setup') return renderSetup(m);
    if (G.phase === 'adventure') return renderAdventure(m);
    if (G.phase === 'prep') return renderPrep(m);
    if (G.phase === 'duel') return renderDuel(m);
    if (G.phase === 'over') return renderOver(m);
  }

  // ───────── 规则参数表单（离线开局与联机大厅共用） ─────────
  function cfgHTML(cfg) {
    return `<div class="cfg">
    <label>初始金币 <input type="number" id="cGold" value="${cfg.startGold}"></label>
    <label>初始基地生命 <input type="number" id="cHp" value="${cfg.startHp}"></label>
    <label>抽卡费用 <input type="number" id="cDraw" value="${cfg.drawCost}"></label>
    <label>跑团事件数 <input type="number" id="cEv" value="${cfg.eventCount}"></label>
    <label>每大回合小回合数 <input type="number" id="cSub" value="${cfg.subRounds}"></label>
    <label>决胜期起始大回合 <input type="number" id="cSudden" value="${cfg.suddenFrom}" min="2"></label>
    <label title="每隔多少轮 F 战场战斗（发生真实交战），该轮 F 的唯一获胜者获得随机奇遇奖励：金币 / 基地回血 / 某族史诗及以上随从·法术·装备支援卡">F 奇遇间隔（轮） <input type="number" id="cFRew" value="${cfg.fRewardEvery || 2}" min="1" max="20"></label>
    <label>随从 / 法术冷却
      <select id="cCd">
        <option value="round" selected>大回合内不可复用，大回合结束刷新</option>
      </select>
    </label>
    <label class="chk"><input type="checkbox" id="cLanes" ${cfg.twoPlayerThreeLanes ? 'checked' : ''}> 2 人时开三线</label>
  </div>`;
  }

  function readCfg() {
    return {
      startGold: +$('#cGold').value || 20,
      startHp: +$('#cHp').value || 20,
      drawCost: +$('#cDraw').value || 2,
      eventCount: +$('#cEv').value || 10,
      subRounds: +$('#cSub').value || 3,
      suddenFrom: Math.max(2, +$('#cSudden').value || 6),
      fReward: true,
      fRewardEvery: Math.max(1, +($('#cFRew') ? $('#cFRew').value : 2) || 2),
      cooldownMode: $('#cCd').value,
      allowEmpty: false,   // 派遣不能空放：每个存活玩家在每个战场都必须派 1 名随从
      twoPlayerThreeLanes: $('#cLanes').checked,
    };
  }

  // ───────── 联机大厅 ─────────
  function renderLobby(m) {
    const seats = (ROOM && ROOM.seats) || [];
    const races = (window.RACES || []).filter(r => r.id !== 'neutral' && r.playable !== false);
    const cfg = (ROOM && ROOM.cfg) || {};
    const path = location.pathname.replace(/[^/]*$/, '') + 'index.html#play=' + encodeURIComponent(ROOM ? ROOM.code : '');
    // 有公网地址时只展示公网入口，不把容器内网 / localhost 这种别人打不开的地址露出来
    const pubUrl = ROOM && ROOM.publicUrl ? ROOM.publicUrl.replace(/\/$/, '') + path : '';
    const lans = pubUrl ? [] : ((ROOM && ROOM.lanUrls && ROOM.lanUrls.length) ? ROOM.lanUrls : [location.origin]);
    const allRace = seats.length >= 2 && seats.every(s => s.race);
    const urlRow = (label, url) => `<div class="urlrow"><span class="ulbl">${label}</span><b class="url">${esc(url)}</b><button class="btn sm" data-copy="${esc(url)}">复制</button></div>`;
    m.innerHTML = `<div class="panel">
  <div class="lobbyhead">
    <h2>联机大厅</h2>
    <div class="roomcode">房间码 <b>${esc(ROOM ? ROOM.code : '----')}</b></div>
  </div>
  <div class="howto">
    ${lans.map(u => urlRow('局域网', u + path)).join('')}
    ${pubUrl ? urlRow(pubUrl.indexOf('trycloudflare') >= 0 ? '公网穿透' : '公网地址', pubUrl) : '<div class="dim">公网穿透未开启（需要时在主机上用 <code>start-tunnel.bat</code> 启动，或部署到公网服务器）。</div>'}
    <div class="dim">玩家用手机 / 电脑浏览器打开上面任一地址，填名字和<b>房间码</b>加入；其他人也可在首页选「观战」输入房间码只读观看（不占座位、看不到任何人手牌）。没设备的玩家可以由主持台「加一个座位」，开局后在左侧点选该玩家代为操作。${ROOM && ROOM.hostSeeAll ? '<b>本房间已开启「主持台可查看玩家事件与手牌」</b>：主持台可在左侧点选任意玩家查看其手牌、事件选择并代为操作。' : '房主不能查看/操作其他正在游戏的玩家手牌（创建房间时勾选「主持台可查看玩家事件与手牌」可开启）。'}（离线游玩默认可看全部。）</div>
  </div>
  ${((ROOM && ROOM.spectators) || []).length ? `<div class="dim">👁 观战 ${ROOM.spectators.length} 人：${ROOM.spectators.map(s => esc(s.name)).join('、')}</div>` : ''}
  <h3>座位（${seats.length}/4）</h3>
  <div class="seats">
    ${seats.map(s => `<div class="seatrow">
      <span class="sname">${s.controller === 'server' ? '🤖 ' : s.controller === 'host' ? '🎮 ' : ''}${esc(s.name)}<i class="${s.controller === 'server' ? 'on' : s.online ? 'on' : s.claimed ? 'off' : 'ghost'}">${s.controller === 'server' ? '服务端玩家' : s.online ? '在线' : s.claimed ? '离线' : '无设备'}</i></span>
      <span class="srace">${races.map(r => `<button class="racebtn sm f-${r.id} ${s.race === r.id ? 'on' : ''}" data-seat-race="${s.pid}" data-race="${r.id}" style="--rc:${r.color}">${r.name}</button>`).join('')}</span>
      <button class="btn sm danger" data-seat-del="${s.pid}">移除</button>
    </div>`).join('') || '<div class="dim">还没有人加入</div>'}
  </div>
  <div class="row">
    <button class="btn" id="btnAddSeat">+ 加一个座位（主持台代操作）</button>
    <button class="btn" id="btnAddServer" title="由服务端自动决策的玩家席位，只使用脱敏视图">🤖 + 添加服务端玩家</button>
    <button class="btn danger" id="btnCloseRoom" style="margin-left:auto">关闭房间</button>
  </div>
  <h3>规则参数</h3>
  ${cfgHTML(cfg)}
  <div class="warn">每人每大回合要派「战场数 × 3 小回合」次：3/4 人局都是 9 次。随从上限 10 张刚好够，决斗中不够可以继续抽（满员时先抽卡，抽到随从后再选替换目标）。</div>
  <div class="row end"><button class="btn primary big" id="btnStart" ${allRace ? '' : 'disabled'}>开始对局</button></div>
  ${allRace ? '' : '<div class="hint">所有座位都选好种族后才能开局。</div>'}
</div>`;

    m.querySelectorAll('[data-copy]').forEach(b => b.onclick = () => {
      const u = b.dataset.copy;
      const done = () => { b.textContent = '已复制'; setTimeout(() => { b.textContent = '复制'; }, 1400); };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(u).then(done, () => prompt('手动复制这个地址：', u));
      } else prompt('手动复制这个地址：', u);
    });
    m.querySelectorAll('[data-seat-race]').forEach(b => b.onclick = () => {
      act('setSeat', { pid: +b.dataset.seatRace, race: b.dataset.race });
    });
    m.querySelectorAll('[data-seat-del]').forEach(b => b.onclick = () => {
      if (confirm('移除这个座位？')) act('removeSeat', { pid: +b.dataset.seatDel });
    });
    $('#btnAddSeat').onclick = () => act('addSeat', {});
    const bs = $('#btnAddServer');
    if (bs) bs.onclick = () => act('addSeat', { controller: 'server' });
    const bc = $('#btnCloseRoom');
    if (bc) bc.onclick = () => {
      if (!confirm('关闭房间？所有玩家会被断开，房间存档删除，无法恢复。')) return;
      act('closeRoom', {}).then(r => {
        if (!r || !r.ok) return;
        if (window.RoomStore && ROOM) RoomStore.forgetRoom(ROOM.code);
        location.hash = 'gate'; location.reload();
      });
    };
    m.querySelectorAll('.cfg input,.cfg select').forEach(el => el.onchange = () => act('setCfg', readCfg()));
    $('#btnStart').onclick = () => act('startGame', {});
  }

  // ───────── 开局设置 ─────────
  function renderSetup(m) {
    const races = (window.RACES || []).filter(r => r.id !== 'neutral' && r.playable !== false);
    const cfg = Object.assign({
      playerCount: setup.count, startGold: 20, startHp: 20, drawCost: 2, eventCount: 10,
      subRounds: 3, cooldownMode: 'round', allowEmpty: false,
      twoPlayerThreeLanes: true, suddenFrom: 6, suddenStep: 1, fReward: true, fRewardEvery: 2,
    }, setup.cfg);
    m.innerHTML = `<div class="panel">
  <h2>开局设置</h2>
  <div class="row">
    <label>玩家数</label>
    ${[2, 3, 4].map(n => `<button class="btn ${setup.count === n ? 'primary' : ''}" data-count="${n}">${n} 人</button>`).join('')}
    <span class="hint">${setup.count === 3 ? '4 个战场：A/B/C 两两决斗 + F 三人混战' : setup.count === 4 ? '5 个战场：A/B/C/D 四条边 + F 四人混战（每人 3 场）' : '1 个战场（可开三线）'}</span>
  </div>
  <h3>选择种族</h3>
  <div class="raceset">
    ${Array.from({ length: setup.count }).map((_, i) => `
      <div class="raceslot">
        <div class="slotname">玩家${i + 1}</div>
        <div class="racegrid">
          ${races.map(r => `<button class="racebtn f-${r.id} ${setup.races[i] === r.id ? 'on' : ''}" data-pid="${i}" data-race="${r.id}" style="--rc:${r.color}">${r.name}</button>`).join('')}
        </div>
      </div>`).join('')}
  </div>
  <h3>规则参数</h3>
  ${cfgHTML(cfg)}
  <div class="warn">每人每大回合要派「战场数 × 3 小回合」次：3/4 人局都是 9 次。随从上限 10 张刚好够，决斗中不够可以继续抽（满员时先抽卡，抽到随从后再选替换目标）。</div>
  <div class="row end"><button class="btn primary big" id="btnStart">开始对局</button></div>
</div>`;

    m.querySelectorAll('[data-count]').forEach(b => b.onclick = () => { setup.count = +b.dataset.count; render(); });
    m.querySelectorAll('.racebtn').forEach(b => b.onclick = () => { setup.races[+b.dataset.pid] = b.dataset.race; render(); });
    $('#btnStart').onclick = () => {
      const missing = Array.from({ length: setup.count }).some((_, i) => !setup.races[i]);
      if (missing) return alert('请先为所有玩家选择种族');
      const c = readCfg();
      setup.cfg = c;
      const seats = Array.from({ length: setup.count }).map((_, i) => ({ name: '玩家' + (i + 1), race: setup.races[i] }));
      const r = Actions.run(E, null, 'startGame', null, { seats, cfg: c }, { host: true });
      if (!r.ok) return alert(r.msg);
      G = r.game;
      sel.player = 0;
      save(); render();
    };
  }

  // ───────── 跑团 ─────────
  function renderAdventure(m) {
    const a = G.adventure;
    const p = G.players[sel.player];
    if (p && p.handHidden) {
      m.innerHTML = `<div class="panel">
  <div class="evhead">事件 ${a.idx + 1} / ${a.deck.length}</div>
  <h2>🔒 ${esc(p.name)} 的选择仅本人可见</h2>
  <p class="dim">房主不能查看其他玩家的手牌与暗置选择。请在左侧切回自己的席位操作，或等待该玩家选择后由主持台「揭晓结算」。</p>
  <div class="row end">
    ${a.revealed ? `<button class="btn primary big" id="btnNext">${a.idx + 1 >= a.deck.length ? '进入备战阶段 →' : '下一个事件 →'}</button>` : `<button class="btn primary big" id="btnReveal" ${G.players.filter(pl => pl.alive).every(pl => hasChosen(a, pl)) ? '' : 'disabled'}>揭晓结算</button>`}</div>
  <div class="picktable">${G.players.map(pl => `<div class="pickrow"><b>${esc(pl.name)}</b><span>${a.revealed ? '已揭晓（见跑团历史）' : (hasChosen(a, pl) ? '✔ 已选择' : '未选择')}</span></div>`).join('')}</div>
</div>`;
      const rv0 = $('#btnReveal'); if (rv0) rv0.onclick = () => act('revealEvent', {});
      if (a.revealed) { const nx0 = $('#btnNext'); if (nx0) nx0.onclick = () => act('nextEvent', {}); }
      return;
    }
    const ev = E.currentEvent(G, sel.player);
    if (!ev) { if (!REMOTE) { E.nextEvent(G); } return render(); }
    const mine = a.choices[p.id];
    m.innerHTML = `<div class="panel">
  <div class="evhead">事件 ${a.idx + 1} / ${a.deck.length}<span class="theme">${esc(ev.theme)}</span></div>
  <h2 class="evtitle">${esc(ev.title)}</h2>
  <p class="evtext">${esc(ev.text)}</p>
  <div class="opts">
    ${ev.options.map((o, i) => `
      <button class="opt ${mine === i ? 'on' : ''}" data-i="${i}" ${a.revealed || o.locked ? 'disabled' : ''}>
        <b>${'ABCD'[i]}</b> ${esc(o.label)}${o.locked ? '（条件未满足）' : ''}
      </button>`).join('')}
  </div>
  <div class="selrow">当前操作：<b>${esc(p.name)}</b>${mine !== undefined ? '（已暗置选择）' : '（未选择）'}</div>
  <div class="picktable">
    ${G.players.map(pl => {
      const r = a.revealed && a.results ? a.results[pl.id] : null;
      const picked = a.choices[pl.id] !== undefined;
      let txt = picked ? '✔ 已选择' : '<span class="dim">未选择</span>';
      if (r) {
        if (r.skipped) txt = '未参与';
        else if (r.involved === false) txt = `未卷入 · ${'ABCD'[r.optIdx]} ${esc(r.label || '')}：${r.applied.length ? esc(r.applied.join('，')) : '无资源变化'}`;
        else if (r.res || r.ref) txt = `${'ABCD'[r.optIdx]} ${esc(r.label || '')}：${esc(r.res || r.long || '')}${r.ref ? ' → ' + esc(r.ref) : ''}${hiddenDetail(r)}`;
        else txt = `${'ABCD'[r.optIdx]} · ${r.applied.length ? r.applied.map(esc).join('，') : '无资源变化'}${r.long ? '。' + esc(r.long) : ''}${hiddenDetail(r)}`;
      }
      return `<div class="pickrow ${r && !r.skipped ? 'ok' : ''}"><b>${esc(pl.name)}</b><span>${txt}</span></div>`;
    }).join('')}
  </div>
  <div class="row end">
    ${a.revealed
      ? `<button class="btn primary big" id="btnNext">${a.idx + 1 >= a.deck.length ? '进入备战阶段 →' : '下一个事件 →'}</button>`
      : `<button class="btn primary big" id="btnReveal" ${(REMOTE ? G.players.filter(pl => pl.alive).every(pl => hasChosen(a, pl)) : E.allChosen(G)) ? '' : 'disabled'}>揭晓结算</button>`}
  </div>
</div>`;

    m.querySelectorAll('.opt').forEach(b => b.onclick = () => {
      act('choose', { pid: sel.player, optIdx: +b.dataset.i });
    });
    const rv = $('#btnReveal');
    if (rv) rv.onclick = () => act('revealEvent', {});
    const nx = $('#btnNext');
    if (nx) nx.onclick = () => act('nextEvent', {});
  }

  // ───────── 备战 ─────────
  function toastHost(msg) {
    if (typeof window.toast === 'function') return window.toast(msg);
    const t = document.createElement('div');
    t.className = 'toast-tip';
    t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(() => { try { t.remove(); } catch (e) {} }, 2200);
  }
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
    return `<div class="pending-win-banner">🏆 ${w ? esc(w.name) + ' 已决出最终胜负' : '双方已同归于尽'}：本场结算流程与伤害明细照常展示，确认结果进入下一小回合后进入胜利页。</div>`;
  }
  function renderPrep(m) {
    const p = G.players[sel.player];
    if (p && p.handHidden) {
      m.innerHTML = `<div class="panel">
  <h2>🔒 ${esc(p.name)} 的手牌仅本人可见</h2>
  <p class="dim">房主不能查看其他玩家的手牌（随从 / 法术 / 装备）。请在左侧切回自己的席位操作。</p>
  <p class="dim">准备状态：${p.ready ? '✔ 已准备' : '准备中…'}（请该玩家在自己的设备上点「准备」；全员准备后自动进入决斗）</p>
  ${window.CardView.publicResHTML(G, sel.player)}
</div>`;
      return;
    }
    const cost = E.drawCost(G, p);
    const blocked = p.discardNeed > 0;
    const pending = p.pendingCard || null;   // 满格抽到的随从：先抽到、再选择替换谁
    const locked = blocked || !!pending;
    const shortDuel = G.players.filter(pl => pl.alive && slotsOf(pl) < E.MINION_CAP);
    const anyPending = G.players.some(pl => pl.alive && (pl.discardNeed > 0 || pl.pendingCard));
    const mySlots = slotsOf(p);
    const evDraws = ((G.prep && G.prep.eventDraws) || {})[p.id] || [];
    m.innerHTML = `<div class="panel">
  <div class="prephead">
    <h2>备战 · ${esc(p.name)}</h2>
    <div class="res">🪙 ${p.gold}　🏰 ${p.hp}　${p.freeDraws ? `<span class="free">免费抽卡 ×${p.freeDraws}</span>` : ''}</div>
  </div>
  ${window.CardView.publicResHTML(G, sel.player)}
  ${window.CardView.activeAurasHTML(G)}
  ${mySlots < E.MINION_CAP ? `<div class="duelneed">⚠ 进入决斗前必须带满 ${E.MINION_CAP} 格随从：${esc(p.name)} 当前 <b>${mySlots}/${E.MINION_CAP}</b>，还差 <b>${E.MINION_CAP - mySlots}</b> 格。请用金币抽「种族随从 / 中立随从」补齐（不再自动补齐）。</div>` : ''}
  ${evDrawsChipsHTML(evDraws)}
  ${blocked ? `<div class="discardwarn">事件抽卡后随从超出 ${E.MINION_CAP} 格上限：请处理多余的随从（还需腾出 <b>${p.discardNeed}</b> 格）——可以<b>出售</b>多余随从按稀有度换金币，也可以<b>丢弃</b>（不返还金币）。</div>` : ''}
  ${pending ? window.CardView.pendingPanelHTML(G, p) : ''}
  <div class="drawbar">
    <span class="lbl">抽卡（每次 ${cost} 金）</span>
    <button class="btn primary" data-pool="minion" ${locked ? 'disabled' : ''}>种族随从</button>
    <button class="btn primary" data-pool="neutral" ${locked ? 'disabled' : ''}>中立随从</button>
    <button class="btn primary" data-pool="equip" ${locked ? 'disabled' : ''}>装备</button>
    <button class="btn primary" data-pool="spell" ${locked ? 'disabled' : ''}>法术</button>
    <span class="hint">保底进度：${p.pity}/9（满 9 必出史诗+）</span>
    ${mySlots >= E.MINION_CAP
      ? `<span class="hint">随从已满 ${E.MINION_CAP} 格（抽到随从后可替换）</span>`
      : `<span class="hint warn">随从 ${mySlots}/${E.MINION_CAP} · 还差 ${E.MINION_CAP - mySlots} 格，进入决斗前必须带满 ${E.MINION_CAP} 格</span>`}
  </div>
  <h3>随从（${p.minions.length} 张 · 占 ${E.minionSlotCount(p.minions)}/${E.MINION_CAP} 格）<small>每名随从只能升级一次；传说 / 神话升级时额外强化技能</small></h3>
  <div class="grid">
    ${p.minions.map(mn => {
      const c = window.CARD_BY_ID[mn.cardId];
      const uc = E.upgradeCost(mn);
      const skill = E.isSkillRarity(mn);
      return `<div class="slot">
        ${cardHTML(c, { inst: mn, pid: p.id, sel: sel.minion === mn.uid, game: G })}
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
  <h3>装备（${p.equips.length}）<small>先点装备，再点随从装上；每名随从只能带 1 件，装上永久绑定，不可更换或脱下</small></h3>
  <div class="grid small">
    ${p.equips.map(e => `<div class="slot">
        ${cardHTML(window.CARD_BY_ID[e.cardId], { inst: e, pid: p.id, sel: sel.equip === e.uid })}
        <div class="acts"><button class="btn sm danger" data-sell="${e.uid}">出售</button></div>
      </div>`).join('') || '<div class="dim">还没有装备</div>'}
  </div>
  <h3>法术（${p.spells.length}）</h3>
  <div class="grid small">
    ${p.spells.map(s => `<div class="slot">
        ${cardHTML(window.CARD_BY_ID[s.cardId], { inst: s, pid: p.id })}
        <div class="acts"><button class="btn sm danger" data-sell="${s.uid}">出售</button></div>
      </div>`).join('') || '<div class="dim">还没有法术</div>'}
  </div>
  <div class="prepready">${G.players.filter(pl => pl.alive).map(pl => `<span class="ready-pill ${pl.ready ? 'on' : ''}">${esc(pl.name)} ${pl.ready ? '✔ 已准备' : '准备中…'}</span>`).join('')}<button class="btn sm" id="btnPrepSort" title="把没用过的可用卡放前面，同组按稀有度从高到低">⇅ 整理卡牌（未用在前）</button>${undoBtnHTML(G, p.id, 'btnHPrepUndo')}${window.CardView.duelHistoryBtnHTML(G, 'hDuelHistPrep')}<span class="hint">全员点「准备」后自动进入决斗</span></div>
  <div class="row end">
    ${shortDuel.length ? `<span class="hint duel-need-warn">进入决斗前每名存活玩家都必须带满 ${E.MINION_CAP} 格随从：${shortDuel.map(pl => `${esc(pl.name)} ${slotsOf(pl)}/${E.MINION_CAP}`).join('、')}</span>` : ''}
    <button class="btn ${p.ready ? '' : 'gold'} big" id="btnSeatReady" ${(!p.ready && (locked || mySlots < E.MINION_CAP)) ? 'disabled title="带满 10 格随从后才能准备"' : ''}>${p.ready ? '✔ 已准备（点此取消）' : '准备'}</button>
    <button class="btn primary big" id="btnToDuel" ${(locked || anyPending || shortDuel.length) ? 'disabled' : ''}>结束备战，进入决斗 →</button>
  </div>
</div>`;

    m.querySelectorAll('[data-sellpend]').forEach(b => b.onclick = () => { sel.minion = null; sel.spell = null; act('sellPending', { pid: p.id }); });
    m.querySelectorAll('[data-discardpend]').forEach(b => b.onclick = () => { sel.minion = null; sel.spell = null; act('discardPending', { pid: p.id }); });
    m.querySelectorAll('[data-pool]').forEach(b => b.onclick = () => {
      act('draw', { pid: p.id, pool: b.dataset.pool });
    });
    m.querySelectorAll('[data-replace]').forEach(b => b.onclick = () => {
      sel.minion = null; sel.spell = null;
      act('replace', { pid: p.id, uid: b.dataset.replace });
    });
    m.querySelectorAll('[data-rep]').forEach(b => b.onclick = () => { });
    const pso = document.querySelector('#btnPrepSort'); if (pso) pso.onclick = () => act('sortHand', { pid: p.id });
    const hpu = document.querySelector('#btnHPrepUndo'); if (hpu) hpu.onclick = () => { if (!hpu.disabled) { sel.minion = sel.equip = sel.spell = null; act('undo', { pid: p.id }); } };
    bindExtraMinionBtns(m, p);
    m.querySelectorAll('[data-up]').forEach(b => b.onclick = e => {
      e.stopPropagation();
      act('upgrade', { pid: p.id, uid: b.dataset.up });
    });
    m.querySelectorAll('[data-syn]').forEach(b => b.onclick = () => {
      act('combine', { pid: p.id, type: b.dataset.syn });
    });
    m.querySelectorAll('[data-sell]').forEach(b => b.onclick = e => {
      e.stopPropagation();
      if (!confirm('确定出售这张卡？')) return;
      sel.minion = null; sel.spell = null;
      act('sell', { pid: p.id, uid: b.dataset.sell });
    });
    m.querySelectorAll('[data-discard]').forEach(b => b.onclick = e => {
      e.stopPropagation();
      if (!confirm('丢弃这张多余的随从？不会返还金币。')) return;
      sel.minion = null; sel.spell = null;
      act('discard', { pid: p.id, uid: b.dataset.discard });
    });
    // 装备：点装备选中 → 点随从装上
    m.querySelectorAll('.grid.small .card').forEach(el => el.onclick = () => {
      const uidv = el.dataset.uid;
      const eq = p.equips.find(x => x.uid === uidv);
      if (!eq) return;
      sel.equip = sel.equip === uidv ? null : uidv;
      sel.minion = null; sel.spell = null;
      render();
    });
    m.querySelectorAll('.grid:not(.small) .card').forEach(el => el.onclick = () => {
      const uidv = el.dataset.uid;
      if (sel.equip) {
        const eqUid = sel.equip;
        sel.equip = null;
        act('equip', { pid: p.id, equipUid: eqUid, minionUid: uidv });
        return;
      }
      // 装备永久绑定，没有「脱下 / 更换」这回事
      sel.minion = sel.minion === uidv ? null : uidv;
      render();
    });
    const bs = $('#btnSeatReady'); if (bs) bs.onclick = () => act('setReady', { pid: p.id, ready: !p.ready });
    $('#btnToDuel').onclick = () => {
      if (!confirm(`结束备战并进入决斗？（每名存活玩家必须带满 ${E.MINION_CAP} 格随从）`)) return;
      act('startDuel', {});
    };
  }

  // 决斗界面（新布局：左 手牌 / 操作 · 右 战场与逐条伤害明细）
  function renderDuel(m) {
    const d = G.duel;
    const p = G.players[sel.player];
    const hh = !!p.handHidden;   // 联机房主视角：其他玩家手牌被脱敏隐藏
    // 结算流程时间线：逐场亮出 → 每场伤害事件逐条播放 → 播完显示胜负结果（约 380ms 一拍）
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
          if (G && G.duel && G.duel.revealed) renderMain();
        }, (window.CardView.flowTickMs ? window.CardView.flowTickMs() : (window.CardView.FLOW_MS || 1500)));
      }
    }
    if (d.pendingChoice && flow.map[d.pendingChoice.fieldId]) {
      revealStep = flow.map[d.pendingChoice.fieldId].start;
      if (revealTimer) { clearInterval(revealTimer); revealTimer = null; }
    }
    const revealOrder = d.fields.map(f => f.id);
    const cost = E.drawCost(G, p);
    const sudden = d.round >= G.cfg.suddenFrom ? (d.round - G.cfg.suddenFrom + 1) * (G.cfg.suddenStep || 1) : 0;
    // 派遣校验：任何存活玩家有空战场时都不能揭晓，主办台能看到还差谁 / 哪些战场
    const unfilled = E.unfilledSlots(G);
    const unfilledBy = {};
    unfilled.forEach(u => { (unfilledBy[u.pid] = unfilledBy[u.pid] || []).push(u.fieldId); });
    const unfilledText = Object.keys(unfilledBy).map(pid => `${G.players[pid].name} 还差 ${unfilledBy[pid].join('、')}`).join('；');
    const blocking = E.blockingSlots ? E.blockingSlots(G) : unfilled;
    const readyToResolve = blocking.length === 0;
    const noTroopsText = (!readyToResolve || unfilled.length === 0) ? '' : `⚠ 无兵可派（冷却中）：${unfilledText}，本小回合将空放`;
    const bcp = d.pendingChoice || null;
    const confCount = G.players.filter(pl => pl.alive && pl.duelConfirm).length;
    const revealDone = !d.revealed || (!bcp && revealStep >= flow.total);
    if (d.revealed && !bcp && revealDone) ackReplayDone(d);   // 播完回执：服务器等所有在线端看完才推进
    const revealing = d.revealed && !bcp && !revealDone;
    // 回放播完前不让确认：否则全员确认会自动推进，把正在播的回放截断
    const settleDone = d.revealed && !bcp && !d.resolving && revealDone;
    const aliveCount = G.players.filter(pl => pl.alive).length;
    const readyCount = G.players.filter(pl => pl.alive && pl.duelReady).length;

    const head = `<header class="d2-head">
      <div class="d2-title"><b>决斗</b><span class="d2-round">大回合 ${d.round} · 小回合 ${d.sub}/${G.cfg.subRounds}</span>
        ${sudden ? `<span class="d2-sudden">⚡ 决胜期：全体随从攻击力 +${sudden}；平局战场双方基地各 -1</span>` : ''}
      </div>
      <div class="d2-pills" title="切换当前操作的玩家">
        ${G.players.map(pl => `<button class="d2-pill ${sel.player === pl.id ? 'on' : ''} ${pl.alive ? '' : 'dead'}" data-selpid="${pl.id}">
          <b>${esc(pl.name)}</b><span>🪙${pl.gold} · 🏰${pl.hp}${pl.tech ? ' · ⚙' + pl.tech : ''}${d.revealed && pl.duelConfirm ? ' · ✔已确认' : ''}</span></button>`).join('')}
      </div>
      ${window.CardView.playSpeedBtnHTML ? window.CardView.playSpeedBtnHTML() : ''}
    </header>`;

    if (!p.alive && !d.revealed) {
      m.innerHTML = `<div class="duel2">${head}<div class="panel center d2-dead"><h2>${esc(p.name)} 已出局</h2>
        <p class="dim">点上方玩家按钮切换其他玩家继续操作。</p></div></div>`;
      m.querySelectorAll('[data-selpid]').forEach(b => b.onclick = () => {
        sel.player = +b.dataset.selpid; sel.minion = sel.spell = sel.equip = null; render();
      });
      return;
    }

    // ── 右侧战场行 ──
    const fieldsHTML = d.fields.map(f => {
      const fst = window.CardView.flowFieldState(flow, f.id, revealStep);
      const shown = d.revealed && fst.shown;
      const just = d.revealed && fst.justField;
      const fDone = d.revealed && fst.done;
      const res = d.revealed && d.results ? (d.results.find(r => r.field === f.id) || null) : null;
      const alivePlayers = window.CardView.fieldViewPlayers(f, res, G);
      const mineHere = alivePlayers.includes(p.id);
      const noOpp = alivePlayers.length < 2;
      const who = alivePlayers.length ? alivePlayers.map(pid => G.players[pid].name).join(f.melee ? ' / ' : ' vs ') : '无存活玩家';
      const evAll = window.CardView.timelineOf(res);
      const curEv = (shown && !fDone && fst.newLine >= 0) ? (evAll[fst.newLine] || null) : null;
      const ustep = (res && d.revealed) ? window.CardView.unitsAtStep(res, fst) : {};
      const tileItems = alivePlayers.map(pid => {
        const pl = G.players[pid];
        const pk = (d.picks[f.id] || {})[pid] || {};
        const mn = pk.minion ? pl.minions.find(x => x.uid === pk.minion) : null;
        const mine = pid === p.id;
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
          } else if (mn || pk.hasMinion) {
            const pendTag = bcp && bcp.fieldId === f.id ? '等待抉择' : '待结算';
            tile = `<div class="d2-unit ${mine ? 'mine' : ''} pending-u" data-card-tip="${esc(mn ? mn.cardId : '')}">
              ${mn ? `<img src="${Art.url(window.CARD_BY_ID[mn.cardId])}" alt="" loading="lazy">` : '<span class="q">⚔</span>'}
              <div class="uinfo"><b>${esc(mn ? mn.name : '已派遣随从')}</b>
                <div class="urow"><i class="d2-owner">${esc(pl.name)}</i>${mn ? `<i class="u-atk">${mn.atk}</i><i class="u-hp">${mn.hp}</i>` : ''}<span class="u-tag">${pendTag}</span></div></div>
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
          return { mine: true, html: `<div class="d2-mine${armed}" data-fid="${f.id}" title="点击派遣 / 撤回随从；取消法术请点法术标签右侧的 ×">${tile}</div>` };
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

      // 法术条：暗置时只显示自己的；揭晓后该场亮出才显示
      const spChips = [];
      for (const pid of alivePlayers) {
        const pk = (d.picks[f.id] || {})[pid] || {};
        const pl = G.players[pid];
        const sp = pk.spell ? pl.spells.find(x => x.uid === pk.spell) : null;
        if (!sp) continue;
        const mine = pid === p.id;
        if (!d.revealed && !mine) continue;
        if (d.revealed && !shown) continue;
        const chTxt = choiceLabels(window.CARD_BY_ID[sp.cardId], pk.spellChoice);
        spChips.push(`<span class="d2-sp ${mine ? 'mine' : ''}" data-card-tip="${esc(sp.cardId || '')}"><i class="spx">✦</i>${esc(sp.name)}<em>速 ${sp.speed}</em><i class="d2-owner">${esc(pl.name)}${mine ? '（你）' : ''}</i>${chTxt ? `<i class="d2-ctag">抉择：${esc(chTxt)}</i>` : ''}${mine && !d.revealed && !hh ? `<button type="button" class="d2-sp-cancel" data-cspell="${esc(f.id)}" title="取消派遣这张法术（保留已派随从）">×</button>` : ''}</span>`);
      }

      // 结果徽标 + 伤害明细：结算流程逐条出现（当前条高亮），播完才亮胜负徽标
      let badge = `<span class="badge wait">${d.revealed ? (bcp && bcp.fieldId === f.id ? '等待抉择' : (shown && !fDone ? `结算中 ${fst.lines}/${Math.max(1, evAll.length)}` : '结算中…')) : (mineHere ? '等待揭晓' : '未揭晓')}</span>`;
      let rep = `<div class="wait">${d.revealed ? (bcp && bcp.fieldId === f.id ? '⏸ 本场触发抉择，等待玩家选择后继续结算' : '⏳ 正在结算本场…') : (mineHere ? '已暗置 · 揭晓后显示攻击 / 受击明细' : '非当前玩家战场 · 等待揭晓')}</div>`;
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
          const cls = res.winner === p.id ? 'win' : (res.winner != null ? 'lose' : 'draw');
          const label = res.winner != null && res.winner !== p.id ? E.fieldResultText(G, res) + '（对方）' : E.fieldResultText(G, res);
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

    // ── 左侧手牌 / 操作 ──
    const pc = p.pendingCard;
    const pendHTML = (pc && !d.revealed && !hh) ? window.CardView.pendingPanelHTML(G, p) : '';

    m.innerHTML = `<div class="duel2">
  ${head}
  <div class="d2-body">
    <section class="d2-left">
      ${hh ? `<div class="d2-sec"><div class="d2-dim">🔒 <b>${esc(p.name)}</b> 的手牌（随从 / 法术 / 装备）仅本人可见，房主不能查看他人手牌。可点上方自己的席位操作，或直接揭晓 / 推进。</div></div>` : `
      <div class="d2-sec">
        <div class="d2-sech"><b>随从</b><small>占 ${E.minionSlotCount(p.minions)}/${E.MINION_CAP} 格 · 冷却中的置灰，同一小回合不可重复派遣；每名随从只能升级一次</small><button class="btn sm d2-sort" id="btnDSort" title="把没用过的可用卡放前面，同组按稀有度从高到低">⇅ 整理（未用在前）</button></div>
        <div class="d2-minions">
          ${p.minions.map(mn => {
            const usable = E.minionUsable(G, p.id, mn);
            const uc = E.upgradeCost(mn);
            const skill = E.isSkillRarity(mn);
            return `<div class="d2-mslot">
              ${cardHTML(window.CARD_BY_ID[mn.cardId], { inst: mn, pid: p.id, sel: sel.minion === mn.uid, cls: usable ? '' : 'cooling', game: G })}
              <div class="d2-msbtns">${d.revealed ? '' : `<button class="btn sm d2-up ${skill ? 'gold' : ''}" data-up="${mn.uid}" ${uc === null ? 'disabled' : ''}>${uc === null ? '已升级' : `${skill ? '强化技能 ' : '升级 '}${uc} 金`}</button>`}${window.CardView.minionExtraBtnsHTML(G, p.id, mn, !!d.revealed || !!pc)}</div>
            </div>`;
          }).join('') || '<div class="dim">还没有随从</div>'}
        </div>
      </div>
      <div class="d2-sec">
        <div class="d2-sech"><b>装备</b><small>点装备选中，再点下方随从装上（每名随从 1 件，永久绑定；场上 / 场下揭晓前都能装）</small></div>
        <div class="d2-equips ${d.revealed ? 'locked' : ''}">
          ${p.equips.map(e => `<div class="d2-mcard">${cardHTML(window.CARD_BY_ID[e.cardId], { inst: e, pid: p.id, sel: !d.revealed && sel.equip === e.uid })}</div>`).join('') || '<div class="dim">没有装备</div>'}
        </div>
      </div>
      <div class="d2-sec">
        <div class="d2-sech"><b>法术</b><small>本大回合用过即锁定，大回合结束后刷新；同战场按速度从低到高结算</small></div>
        <div class="d2-spells ${d.revealed ? 'locked' : ''}">
          ${p.spells.map(s => { const ready = s.cdRound !== d.round; return `<div class="d2-mcard">${cardHTML(window.CARD_BY_ID[s.cardId], { inst: s, pid: p.id, sel: !d.revealed && sel.spell === s.uid, cls: ready ? '' : 'cooling' })}</div>`; }).join('') || '<div class="dim">没有法术</div>'}
        </div>
      </div>`}
      ${pendHTML}
      <footer class="d2-acts">
        ${d.revealed || hh ? '' : synthBar(p)}
        <div class="d2-res">
          <span>🪙 <b>${p.gold}</b></span><span>🏰 <b>${p.hp}</b></span>${p.tech ? `<span>⚙ <b>${p.tech}</b></span>` : ''}<span>⚔ <b>${slotsOf(p)}/${E.MINION_CAP}</b></span>
          <span class="dim">${hh ? '' : `保底 ${p.pity}/9`}</span>
          <span class="d2-tip ${(!d.revealed && !readyToResolve) || revealing || bcp ? 'warn' : ''}">${bcp ? `⚡ 结算触发抉择：${esc(bcp.cardName)}（等待 ${esc(G.players[bcp.pid] ? G.players[bcp.pid].name : '')} 选择）` : (hh ? '🔒 该玩家手牌仅本人可见；由玩家本人在自己的设备上点「准备」；房主可直接揭晓 / 推进，或切到自己的席位操作' : (d.revealed ? (revealing ? `⏳ 正在播放结算流程（${Math.min(revealStep, flow.total)}/${flow.total}）…` : `本小回合已结算，等待全员确认结果（已确认 ${confCount}/${aliveCount}）`) : (!readyToResolve ? `⚠ 派遣不能空放：${esc(unfilledText)}（每个战场必须派 1 名随从）` : (p.duelReady ? `✔ ${esc(p.name)} 已准备（已准备 ${readyCount}/${aliveCount}），全员准备后自动揭晓` : (sel.equip ? '已选装备 → 点随从装上' : `① 点选随从 / 法术　② 点右方己方战场派遣　③ 点「准备」（已准备 ${readyCount}/${aliveCount}）`)))))}</span>
        </div>
        <div class="d2-btns">
          <span class="d2-lbl">抽卡 ${cost} 金</span>
          <button class="btn sm primary" data-dd="minion" ${d.revealed || pc || hh ? 'disabled' : ''}>种族随从</button>
          <button class="btn sm primary" data-dd="neutral" ${d.revealed || pc || hh ? 'disabled' : ''}>中立随从</button>
          <button class="btn sm primary" data-dd="equip" ${d.revealed || pc || hh ? 'disabled' : ''}>装备</button>
          <button class="btn sm primary" data-dd="spell" ${d.revealed || pc || hh ? 'disabled' : ''}>法术</button>
          ${sel.equip && !d.revealed ? '<button class="btn sm" data-unequip="1">取消选装备</button>' : ''}
          ${!d.revealed && !hh ? undoBtnHTML(G, p.id, 'btnHUndo') : ''}
          ${d.revealed
            ? `${(!hh && p.alive) ? `<button class="btn ${p.duelConfirm ? 'gold' : 'primary'} sm" id="btnConfirmSettle" ${!settleDone ? `disabled title="${bcp ? '请先处理当前抉择' : (revealing ? '回放播放完后才能确认' : '暂不能确认')}"` : ''}>${p.duelConfirm ? `✔ 已确认（${confCount}/${aliveCount}）` : `确认本场结果（${confCount}/${aliveCount}）`}</button>` : ''}
               <button class="btn ghost sm d2-go" id="btnNextSub" ${(!revealDone || bcp) ? 'disabled title="正在结算或等待抉择，不能跳过"' : ''}>${revealing ? '结算中…' : (bcp ? '等待抉择…' : (G.pendingWinner != null ? '确认结果并进入胜利页 →' : `主持推进（兜底）${d.sub >= G.cfg.subRounds ? '下个大回合 →' : '下个小回合 →'}`))}</button>`
            : `${(!hh) ? `<button class="btn ${p.duelReady ? 'gold' : 'primary'} d2-go" id="btnDuelReady" ${(!p.duelReady && (!readyToResolve || !!pc)) ? 'disabled title="先派满所有战场随从（并处理待抽随从）后准备"' : ''}>${p.duelReady ? '✔ 已准备（点此取消）' : '准备'}</button>` : ''}
               <button class="btn d2-go" id="btnResolve" ${readyToResolve ? '' : 'disabled title="还有战场没有派随从，不能空放"'}>主持揭晓</button>`}
          <span class="d2-lbl">${window.CardView.duelHistoryBtnHTML(G, 'hDuelHistDuel')}${window.CardView.battleLogBtnHTML(G, null)}</span>
        </div>
      </footer>
    </section>
    <div class="d2-div" aria-hidden="true"></div>
    <section class="d2-right">
      ${pendingWinHTML(G)}
      ${window.CardView.duelResStripHTML(G, sel.player)}
      ${window.CardView.activeAurasHTML(G)}
      <div class="bchoice-slot">${bcp ? window.CardView.battleChoiceHTML(G, bcp, true, '主持台 / 对应玩家可点击选项') : ''}</div>
      ${fieldsHTML}
      <div class="d2-note">${d.revealed ? `按 ${revealOrder.join(' → ')} 顺序逐场揭晓；右侧逐条列出谁对谁造成了多少伤害。` : '暗置阶段：只有自己派出的随从 / 法术可见，对手一律显示「暗置中」；揭晓后显示逐条伤害明细。'}</div>
    </section>
  </div>
</div>`;

    // ── 事件绑定 ──
    m.querySelectorAll('[data-selpid]').forEach(b => b.onclick = () => {
      sel.player = +b.dataset.selpid; sel.minion = sel.spell = sel.equip = null; render();
    });
    m.querySelectorAll('[data-syn]').forEach(b => b.onclick = () => {
      act('combine', { pid: p.id, type: b.dataset.syn });
    });
    m.querySelectorAll('[data-unequip]').forEach(b => b.onclick = () => { sel.equip = null; render(); });
    m.querySelectorAll('[data-dd]').forEach(b => b.onclick = () => {
      if (b.disabled) return;
      act('draw', { pid: p.id, pool: b.dataset.dd });
    });
    m.querySelectorAll('[data-replace]').forEach(b => b.onclick = () => {
      sel.minion = null; sel.spell = null;
      act('replace', { pid: p.id, uid: b.dataset.replace });
    });
    m.querySelectorAll('[data-sellpend]').forEach(b => b.onclick = () => { sel.minion = null; sel.spell = null; act('sellPending', { pid: p.id }); });
    m.querySelectorAll('[data-discardpend]').forEach(b => b.onclick = () => { sel.minion = null; sel.spell = null; act('discardPending', { pid: p.id }); });
    bindExtraMinionBtns(m, p);
    m.querySelectorAll('[data-up]').forEach(b => b.onclick = e => {
      e.stopPropagation();
      if (b.disabled) return;
      act('upgrade', { pid: p.id, uid: b.dataset.up });
    });
    m.querySelectorAll('.d2-minions .card').forEach(el => el.onclick = () => {
      const mn = p.minions.find(x => x.uid === el.dataset.uid);
      if (!mn) return;
      if (sel.equip && !d.revealed) {
        const eqUid = sel.equip; sel.equip = null;
        act('equip', { pid: p.id, equipUid: eqUid, minionUid: mn.uid });
        return;
      }
      if (d.revealed) return;
      if (!E.minionUsable(G, p.id, mn)) return alert('该随从冷却中');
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
      if (sp.active) return alert('该持续性法术正在生效中，被否决后才能重新释放');
      if (sp.cdRound === d.round) return alert('该法术本大回合已用过，大回合结束后刷新');
      sel.spell = sel.spell === sp.uid ? null : sp.uid; sel.minion = null; sel.equip = null; render();
    });
    m.querySelectorAll('.d2-mine').forEach(el => el.onclick = () => {
      if (d.revealed) return;
      const fid = el.dataset.fid;
      const pk = (d.picks[fid] || {})[p.id] || {};
      if (sel.minion) {
        const uidv = sel.minion; sel.minion = null;
        // #7 派遣时不再预弹抉择，等结算触发到该卡时在内联面板选择
        act('assign', { pid: p.id, fieldId: fid, minionUid: uidv });
        return;
      }
      if (sel.spell) {
        const uidv = sel.spell; sel.spell = null;
        const sp = p.spells.find(x => x.uid === uidv);
        const mode = askSpellMode(sp);
        if (mode === null) { render(); return; }
        act('cast', { pid: p.id, fieldId: fid, spellUid: uidv, mode });
        return;
      }
      if (pk.minion) {
        // #23 点战场只撤回随从，取消法术走法术标签右侧的 ×
        act('assign', { pid: p.id, fieldId: fid, minionUid: null });
      } else if (pk.spell) {
        toastHost('点下方法术标签右侧的 × 可单独取消派遣法术');
      } else {
        alert('派遣不能空放：请先在左侧点选一个随从或法术，再点这个战场。');
      }
    });
    const rs = $('#btnResolve');
    if (rs) rs.onclick = () => act('resolve', {});
    const drb = $('#btnDuelReady');
    if (drb) drb.onclick = () => act('setReady', { pid: p.id, ready: !p.duelReady });
    const ns = $('#btnNextSub');
    if (ns) ns.onclick = () => { if (ns.disabled) return; sel.minion = null; sel.spell = null; act('nextSub', {}); };
    const dsb = $('#btnDSort');
    if (dsb) dsb.onclick = () => act('sortHand', { pid: p.id });
    const hub = document.querySelector('#btnHUndo');
    if (hub) hub.onclick = () => { if (!hub.disabled) { sel.minion = sel.spell = sel.equip = null; act('undo', { pid: p.id }); } };
    m.querySelectorAll('[data-cspell]').forEach(b => b.onclick = e => {
      e.preventDefault(); e.stopPropagation();
      if (d.revealed) return;
      sel.spell = null;
      act('cast', { pid: p.id, fieldId: b.dataset.cspell, spellUid: null });
    });
    const csb = $('#btnConfirmSettle');
    if (csb) csb.onclick = () => { if (!csb.disabled) act('confirmSettle', { pid: p.id, ready: !p.duelConfirm }); };
    const spd = m.querySelector('[data-playspeed]');
    if (spd) spd.onclick = () => {
      // 切换回放速度：清掉旧的计时器，renderMain 会按新速度重新起播（当前进度保留）
      if (revealTimer) { clearInterval(revealTimer); revealTimer = null; }
      window.CardView.cyclePlaySpeed();
      renderMain();
    };
  }
  // ───────── 结束 ─────────
  function renderOver(m) {
    const w = G.winner != null ? G.players[G.winner] : null;
    m.innerHTML = `<div class="panel center">
  <h2 class="winner">${w ? esc(w.name) + ' 获胜！' : '平局'}</h2>
  <p>共进行 ${G.duel ? G.duel.round : 0} 个大回合。</p>
  <div class="row center"><button class="btn primary big" id="btnAgain">再来一局</button></div>
</div>`;
    $('#btnAgain').onclick = () => {
      if (REMOTE) { act('resetRoom', {}); return; }
      G = null; localStorage.removeItem(SAVE_KEY); render();
    };
  }

  // ───────── 图鉴 + 编辑器 ─────────
  const dex = { race: 'all', type: 'all', rarity: 'all', q: '', editing: null };
  function openDex() {
    const m = $('#modal'), body = $('#modalBody');
    m.hidden = false;
    const list = (window.CARDS || []).filter(c =>
      (dex.race === 'all' || c.race === dex.race) &&
      (dex.type === 'all' || c.type === dex.type) &&
      (dex.rarity === 'all' || c.rarity === dex.rarity) &&
      (!dex.q || c.name.includes(dex.q) || (c.text || '').includes(dex.q))
    ).slice(0, 300);
    body.innerHTML = `<div class="dexhead">
  <h2>卡牌图鉴 <small>共 ${(window.CARDS || []).length} 张</small></h2>
  <button class="btn ghost" id="dexClose">关闭</button>
</div>
<div class="dexbar">
  <select id="dRace"><option value="all">全部种族</option>${(window.RACES || []).map(r => `<option value="${r.id}" ${dex.race === r.id ? 'selected' : ''}>${r.name}</option>`).join('')}</select>
  <select id="dType"><option value="all">全部类型</option><option value="minion" ${dex.type === 'minion' ? 'selected' : ''}>随从</option><option value="spell" ${dex.type === 'spell' ? 'selected' : ''}>法术</option><option value="equip" ${dex.type === 'equip' ? 'selected' : ''}>装备</option></select>
  <select id="dRar"><option value="all">全部稀有度</option>${Object.keys(E.RARITY_CN).map(k => `<option value="${k}" ${dex.rarity === k ? 'selected' : ''}>${E.RARITY_CN[k]}</option>`).join('')}</select>
  <input id="dQ" placeholder="搜索名称/效果" value="${esc(dex.q)}">
  <button class="btn" id="dExport">导出改动</button>
  <button class="btn danger" id="dClear">清空改动</button>
</div>
<div class="dexnote">点任意卡牌可编辑（名称 / 攻击 / 生命 / 文本 / 稀有度）。改动存在浏览器本地，可导出 JSON。</div>
<div class="dexgrid">
  ${list.map(c => cardHTML(c, {})).join('')}
</div>`;
    $('#dexClose').onclick = () => { m.hidden = true; };
    $('#dRace').onchange = e => { dex.race = e.target.value; openDex(); };
    $('#dType').onchange = e => { dex.type = e.target.value; openDex(); };
    $('#dRar').onchange = e => { dex.rarity = e.target.value; openDex(); };
    $('#dQ').oninput = e => { dex.q = e.target.value; openDex(); };
    $('#dExport').onclick = () => {
      const blob = new Blob([JSON.stringify(window.CARD_OVERRIDES, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = 'card-overrides.json'; a.click();
    };
    $('#dClear').onclick = () => {
      if (!confirm('清空所有卡牌改动？')) return;
      localStorage.removeItem('wowtribes.overrides');
      location.reload();
    };
    body.querySelectorAll('.card').forEach(el => el.onclick = () => openEditor(el.dataset.id));
  }

  function openEditor(id) {
    const c = window.CARD_BY_ID[id];
    if (!c) return;
    const body = $('#modalBody');
    body.innerHTML = `<div class="dexhead"><h2>编辑卡牌</h2><button class="btn ghost" id="edBack">返回图鉴</button></div>
<div class="editor">
  <div class="edpreview">${cardHTML(c, {})}</div>
  <div class="edform">
    <label>名称 <input id="eName" value="${esc(c.name)}"></label>
    <label>稀有度 <select id="eRar">${Object.keys(E.RARITY_CN).map(k => `<option value="${k}" ${c.rarity === k ? 'selected' : ''}>${E.RARITY_CN[k]}</option>`).join('')}</select></label>
    ${c.type === 'minion' ? `<label>攻击 <input type="number" id="eAtk" value="${c.atk}"></label><label>生命 <input type="number" id="eHp" value="${c.hp}"></label>` : ''}
    <label>效果文本 <textarea id="eText" rows="5">${esc(c.text || '')}</textarea></label>
    <label>美术路径 <input id="eArt" value="${esc(c.art || '')}"></label>
    <div class="row"><button class="btn primary" id="eSave">保存</button><button class="btn danger" id="eReset">还原此卡</button></div>
    <div class="dim">卡牌 ID：${c.id}　｜　改动只保存在本机浏览器，导出 JSON 后可并回 data/src。</div>
  </div>
</div>`;
    $('#edBack').onclick = openDex;
    $('#eSave').onclick = () => {
      const o = { name: $('#eName').value, rarity: $('#eRar').value, text: $('#eText').value, art: $('#eArt').value };
      if (c.type === 'minion') { o.atk = +$('#eAtk').value; o.hp = +$('#eHp').value; }
      window.CARD_OVERRIDES[id] = Object.assign(window.CARD_OVERRIDES[id] || {}, o);
      localStorage.setItem('wowtribes.overrides', JSON.stringify(window.CARD_OVERRIDES));
      Object.assign(c, o);
      openDex(); render();
    };
    $('#eReset').onclick = () => {
      delete window.CARD_OVERRIDES[id];
      localStorage.setItem('wowtribes.overrides', JSON.stringify(window.CARD_OVERRIDES));
      alert('已移除本卡改动，刷新页面后恢复原始数据。');
      openDex();
    };
  }

  // ───────── 事件导入器（简易文本 DSL → 自定义事件组） ─────────
  let impDraft = null;      // 编辑框草稿（开关弹窗不丢）
  let impCompile = null;    // 最近一次编译结果
  let impStatus = '';       // 状态提示

  function currentCustomGroups() {
    if (REMOTE) return ((ROOM && ROOM.customGroups) || []).slice();
    return window.EventDSL ? EventDSL.loadLocal() : [];
  }

  // 保存自定义事件组：离线写 localStorage，联机发给服务器存档并广播；同时并入当前页面 EVENT_GROUPS
  async function persistCustomGroups(list) {
    if (REMOTE) {
      const r = await Net.post('/api/groups', { groups: list });
      if (!r || !r.ok) return { ok: false, msg: (r && r.msg) || '保存失败' };
      if (ROOM) ROOM.customGroups = list;
      EventDSL.installCustom(window.EVENT_GROUPS, list);
      render();
      return { ok: true };
    }
    EventDSL.saveLocal(list);
    EventDSL.installCustom(window.EVENT_GROUPS, list);
    render();
    return { ok: true };
  }

  function importPreviewHTML(res, status) {
    const esc2 = esc;
    const note = status ? `<div class="imp-status ${/失败|无效|错误/.test(status) ? 'bad' : 'good'}">${esc2(status)}</div>` : '';
    if (!res) {
      return `${note}<div class="imp-empty"><b>写一段事件组，然后点「编译预览」</b>
        <p class="dim">左侧是一份可直接运行的示例（3 个事件 + 条件触发 + 隐藏奖励）。写法是每行一句的「简易编程」：<code>组名:</code> / <code>事件:</code> / <code>A 选项名 [需 条件] [禁 条件] =&gt; 效果串 # 说明</code>，语法速查看左下角折叠区。</p>
        <p class="dim">支持 1~20 个事件（推荐 10 个一组）；导入后优先进入跑团牌堆；也可以直接粘贴 JSON 格式的事件组。</p></div>`;
    }
    const warns = (res.warnings || []).length
      ? `<div class="imp-warns"><b>提示（不影响导入）</b>${res.warnings.map(w => `<div>· ${esc2(w)}</div>`).join('')}</div>` : '';
    if (!res.ok) {
      return `${note}<div class="imp-err"><b>编译失败（${res.errors.length} 项）</b>${res.errors.map(e => `<div>· ${esc2(e)}</div>`).join('')}</div>${warns}`;
    }
    const g = res.group;
    const totalOpts = g.events.reduce((s, e) => s + e.opts.length, 0);
    const race = (window.RACES || []).find(r => r.id === g.focus);
    const eventsHTML = g.events.map(ev => `
      <div class="imp-ev">
        <div class="imp-evtitle"><b>${ev.n}. ${esc2(ev.title)}</b>
          ${ev.when ? `<span class="imp-tag need">触发：${esc2(EventDSL.condText(ev.when))}</span>` : ''}
        </div>
        <div class="imp-bg">${esc2(ev.bg)}</div>
        ${ev.when ? `<div class="imp-miss">未触发：${esc2(ev.miss.note)}${ev.miss.fx && ev.miss.fx.length ? `（${esc2(EventDSL.fxText(ev.miss.fx))}）` : ''}${ev.miss.opts ? `<br><span class="dim">未触发选项：${ev.miss.opts.map((t, i) => 'ABCD'[i] + ' ' + esc2(t)).join(' / ')}</span>` : ''}</div>` : ''}
        <div class="imp-opts">
          ${ev.opts.map(o => `<div class="imp-opt">
            <div class="imp-optline"><b>${o.k}</b><span class="imp-lbl">${esc2(o.label)}</span>
              ${o.need ? `<span class="imp-tag need">需 ${esc2(EventDSL.condText(o.need))}</span>` : ''}
              ${o.closed ? `<span class="imp-tag closed">禁 ${esc2(EventDSL.condText(o.closed))}</span>` : ''}
              <span class="imp-fx">${esc2(EventDSL.fxText(o.effects))}</span>
            </div>
            ${o.long ? `<div class="imp-long">${esc2(o.long)}</div>` : ''}
            ${o.hidden ? `<div class="imp-hidden">隐藏奖励（${esc2(EventDSL.condText(o.hidden.need))}）：${esc2(EventDSL.fxText(o.hidden.give))}${o.hidden.cost.length ? `；代价：${esc2(EventDSL.fxText(o.hidden.cost))}` : ''}${o.hidden.why ? ` — ${esc2(o.hidden.why)}` : ''}</div>` : ''}
          </div>`).join('')}
        </div>
      </div>`).join('');
    return `${note}${warns}
      <div class="imp-ok">✓ 编译通过 · 事件组 ID <code>${esc2(g.id)}</code> · ${g.events.length} 个事件 · ${totalOpts} 个选项 · ${g.hiddenCount} 个隐藏奖励</div>
      <div class="imp-card">
        <h3>${esc2(g.name)} ${g.focus ? `<span class="prace f-${g.focus}" style="--rc:${race ? race.color : '#666'}">${esc2(race ? race.name : g.focus)}</span>` : ''}</h3>
        <p class="imp-sum">${esc2(g.summary)}</p>
        <div class="imp-chain">主线：${esc2(g.chain)}</div>
        ${eventsHTML}
      </div>`;
  }

  function importListHTML() {
    const list = currentCustomGroups();
    return `<h3 class="imp-lh">已导入的事件组 <small>${list.length} 个</small></h3>
      ${list.length
        ? list.map(g => `<div class="imp-item">
            <div class="imp-iteminfo"><b>${esc(g.name)}</b><small>ID ${esc(g.id)} · ${g.events.length} 个事件 · ${g.events.reduce((s, e) => s + e.opts.length, 0)} 个选项</small></div>
            <button class="btn sm danger" data-delid="${esc(g.id)}">删除</button>
          </div>`).join('')
        : '<div class="dim">还没有导入的事件组。</div>'}
      <div class="dim imp-note">导入的事件组会<b>优先加入跑团牌堆</b>（组内事件数不足 10 时用内置事件组补齐到目标事件数）。${REMOTE ? '联机时随房间存档并广播给所有玩家。' : '离线时保存在本机浏览器。'}新开局 / 下一局生效；若当前正在跑团，本局牌堆已定，下一局才会进。</div>`;
  }

  function openEventImport() {
    if (!window.EventDSL) { alert('事件导入器脚本未加载（js/eventdsl.js）'); return; }
    $('#modal').hidden = false;
    if (impDraft == null) impDraft = EventDSL.SAMPLE_DSL;
    $('#modalBody').innerHTML = `<div class="dexhead">
  <h2>事件组导入器 <small>简易文本编程 · 写完点「编译预览」再导入</small></h2>
  <button class="btn ghost" id="impClose">关闭</button>
</div>
<div class="imp-grid">
  <div class="imp-left">
    <div class="imp-tools">
      <button class="btn sm primary" id="impPreview">编译预览</button>
      <button class="btn sm gold" id="impSave">导入并启用</button>
      <button class="btn sm" id="impSample">载入示例</button>
      <button class="btn sm" id="impClear">清空</button>
      <span class="dim imp-kbd">Ctrl + Enter 编译预览</span>
    </div>
    <textarea id="impText" spellcheck="false" placeholder="在这里写事件组 DSL…">${esc(impDraft)}</textarea>
    <details class="imp-help">
      <summary>语法速查（点开）</summary>
      <div class="imp-syntax">
        <div class="syn-grp">组信息（字段：中文说明（英文别名））</div>
        <div class="syn-row"><code>组名</code>：事件组名称（<code>name</code> / <code>名称</code>）</div>
        <div class="syn-row"><code>组ID</code>：自定义编号，可选（<code>id</code>，如 <code>u01</code>）</div>
        <div class="syn-row"><code>势力</code>：聚焦势力，可选（<code>focus</code>）：兽族（orc）| 人族（human）| 亡灵（undead）| 精灵（elf）| 娜迦（naga）| 巨龙（dragon）| 恶魔（demon）| 巨魔（troll）| 矮人（dwarf）| 元素（elemental）| 灰烬商盟（guild）| 自由佣兵团（merc）| 蚀界教团（cult）| 三环学社（scholar）| 海上走私者（smuggler）</div>
        <div class="syn-row"><code>简介</code>：事件组简介（<code>summary</code> / <code>摘要</code>）　<code>主线</code>：主线说明（<code>chain</code>）</div>
        <div class="syn-grp">事件字段</div>
        <div class="syn-row"><code>事件</code>：事件标题（<code>event</code> / <code>事件名</code>）　<code>正文</code>：场景描述，可多行（<code>text</code> / <code>背景</code>）</div>
        <div class="syn-row"><code>触发</code>：触发条件，可选（<code>when</code>，如 <code>flag:raided_caravan</code>）；不满足的玩家走「未触发」分支</div>
        <div class="syn-row"><code>未触发</code>：未卷入时的场景（<code>miss</code>）　<code>未触发选项</code>：4 个，用 <code>/</code> 隔开（<code>missopts</code> / <code>未触发时选项</code>）　<code>未触发效果</code>：如 <code>g+1</code>（<code>missfx</code>）</div>
        <div class="syn-row"><code>A / B / C / D</code>：4 个选项各一行，格式 <code>A 选项名 [需 条件] [禁 条件] =&gt; 效果串 # 长期说明</code>；<code>需</code>（<code>need</code>）= 满足才可选，<code>禁</code>（<code>closed</code>）= 满足时锁定，均可省略；箭头也可写 <code>-&gt;</code> 或 <code>→</code></div>
        <div class="syn-row"><code>隐藏A / 隐藏B / 隐藏C / 隐藏D</code>：紧跟对应选项的条件奖励（<code>隐藏A: 条件 =&gt; 奖励效果 ; 代价效果 # 说明</code>；奖励与代价用 <code>;</code> 隔开，代价可省）</div>
        <div class="syn-grp">效果串（写在 =&gt; 后，用逗号分隔；可直接写中文别名）</div>
        <div class="syn-row"><code>g+2</code>：金币 +2（中文 <code>金币+2</code>，英文 gold = 金币）　<code>g-2</code>：扣 2 金币</div>
        <div class="syn-row"><code>h+1</code>：基地生命 +1（中文 <code>生命+1</code>，英文 hp = 生命）</div>
        <div class="syn-row"><code>c:minion</code>：种族随从卡（minion 随从）| <code>c:neutral</code>：中立随从卡（neutral 中立）| <code>c:equip</code>：装备卡（equip 装备）| <code>c:spell</code>：法术卡（spell 法术）| <code>c:any</code>：随机卡牌（any 任意）</div>
        <div class="syn-row"><code>c:orc</code>：指定种族卡（race 种族）：兽族（orc）| 人族（human）| 亡灵（undead）| 精灵（elf）| 娜迦（naga）| 巨龙（dragon）| 恶魔（demon）| 巨魔（troll）| 矮人（dwarf）| 元素（elemental）</div>
        <div class="syn-row"><code>c:c</code>：普通卡（common 普通）| <code>c:r</code>：稀有卡（rare 稀有）| <code>c:e</code>：史诗卡（epic 史诗）| <code>c:l</code>：传说卡（legend 传说）| <code>c:m</code>：神话卡（mythic 神话）；以上 <code>c:</code> 后均可加 <code>:N</code> 给 N 张（N ≤ 5），如 <code>c:e:2</code></div>
        <div class="syn-row"><code>ncard:卡名</code>：指定卡（ncard = 指定名字的卡牌）　<code>lc</code> / <code>lc:2</code>：失去随机卡牌（losecard 失去卡牌，默认 1 张）</div>
        <div class="syn-row"><code>rep:guild+1</code>：势力声望 +1（中文 <code>声望.guild+1</code>，英文 rep = 声望，单次 ±3 以内）　<code>free:1</code>：免费抽卡 ×1（英文 free = 免费，中文 <code>免费抽卡:1</code>，1~5）</div>
        <div class="syn-row"><code>flag:名</code>：设置剧情标记（英文 flag = 标记，中文 <code>标记:名</code>）　<code>unflag:名</code>：清除剧情标记（英文 unflag = 取消标记，中文 <code>取消标记:名</code>）</div>
        <div class="syn-row"><code>b+1/+1</code>：随机随从 +攻击/+生命（英文 buff = 增益）　<code>lvl+1</code>：随机随从升级（英文 level = 升级）</div>
        <div class="syn-grp">条件（写在 [需 …] / [禁 …] / 触发: / 隐藏A: 后）</div>
        <div class="syn-row"><code>flag:x</code>：拥有标记 x（中文 <code>标记:x</code>）| <code>!flag:x</code>：没有标记 x</div>
        <div class="syn-row"><code>rep.orc&gt;=2</code>：某势力声望 ≥ 2（中文 <code>声望.orc&gt;=2</code>，英文 rep = 声望）| <code>gold&gt;=10</code>：金币 ≥ 10（中文 <code>金币&gt;=10</code>，英文 gold = 金币）| <code>hp&lt;=10</code>：基地生命 ≤ 10（中文 <code>生命&lt;=10</code> / <code>基地生命&lt;=10</code>，英文 hp = 生命）</div>
        <div class="syn-row">比较符：<code>&gt;=</code> <code>&lt;=</code> <code>&gt;</code> <code>&lt;</code> <code>=</code>；<code>&amp;</code> = 且（and），<code>|</code> = 或（or）；<code>none</code> / <code>无</code> = 无条件</div>
        <div class="syn-grp">注释与规则</div>
        <div class="syn-row">以 <code>#</code> 或 <code>//</code> 开头的整行是注释；每事件必须 4 个选项（A/B/C/D 各一行）；声望单次 ±3 以内；可配 4 个未触发专属选项；也可直接粘贴 JSON 格式的事件组。</div>
      </div>
    </details>
  </div>
  <div class="imp-right">
    <div id="impList">${importListHTML()}</div>
    <div id="impOut">${importPreviewHTML(impCompile, '')}</div>
  </div>
</div>`;

    const ta = $('#impText');
    const refreshOut = () => { $('#impOut').innerHTML = importPreviewHTML(impCompile, ''); };
    const runCompile = () => {
      impDraft = ta.value;
      impCompile = EventDSL.compile(impDraft, { cards: window.CARDS });
      refreshOut();
    };
    const bindDel = () => {
      document.querySelectorAll('[data-delid]').forEach(b => b.onclick = async () => {
        const id = b.dataset.delid;
        const victim = currentCustomGroups().find(x => x.id === id);
        if (!confirm(`删除导入的事件组「${(victim && victim.name) || id}」？`)) return;
        impStatus = `已删除事件组「${(victim && victim.name) || id}」`;
        const r = await persistCustomGroups(currentCustomGroups().filter(x => x.id !== id));
        if (!r.ok) impStatus = '删除失败：' + r.msg;
        $('#impList').innerHTML = importListHTML();
        $('#impOut').innerHTML = importPreviewHTML(impCompile, impStatus);
        bindDel();
      });
    };
    bindDel();

    $('#impClose').onclick = () => { $('#modal').hidden = true; };
    $('#impPreview').onclick = runCompile;
    $('#impSample').onclick = () => {
      ta.value = EventDSL.SAMPLE_DSL; impDraft = ta.value; runCompile();
    };
    $('#impClear').onclick = () => {
      ta.value = ''; impDraft = ''; impCompile = null; refreshOut();
    };
    ta.oninput = () => { impDraft = ta.value; };
    ta.onkeydown = e => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); runCompile(); }
    };
    $('#impSave').onclick = async () => {
      impDraft = ta.value;
      impCompile = EventDSL.compile(impDraft, { cards: window.CARDS });
      if (!impCompile.ok) { impStatus = ''; refreshOut(); return; }
      const list = currentCustomGroups().slice();
      const g = JSON.parse(JSON.stringify(impCompile.group));
      const sameIdx = list.findIndex(x => x && (x.id === g.id || x.name === g.name));
      if (sameIdx >= 0) {
        g.id = list[sameIdx].id;
        list[sameIdx] = g;
        impStatus = `已更新同名事件组「${g.name}」`;
      } else {
        const taken = new Set([...(window.EVENT_GROUPS || []).map(x => x && x.id), ...list.map(x => x.id)]);
        if (taken.has(g.id)) {
          const base = g.id.slice(0, 18);
          let k = 2;
          while (taken.has(base + '_' + k)) k++;
          g.id = base + '_' + k;
        }
        list.push(g);
        impStatus = `已导入事件组「${g.name}」（ID ${g.id}）`;
      }
      const r = await persistCustomGroups(list);
      if (!r.ok) impStatus = '保存失败：' + r.msg;
      $('#impOut').innerHTML = importPreviewHTML(impCompile, impStatus);
      $('#impList').innerHTML = importListHTML();
      bindDel();
    };
  }

  // ───────── 卡牌导入器（简易文本 DSL → 自定义卡牌） ─────────
  let cimpDraft = null;      // 编辑框草稿（开关弹窗不丢）
  let cimpCompile = null;    // 最近一次编译结果
  let cimpStatus = '';       // 状态提示

  function currentCustomCards() {
    if (REMOTE) return ((ROOM && ROOM.customCards) || []).slice();
    return window.CardDSL ? CardDSL.loadLocal() : [];
  }

  // 保存自定义卡牌：离线写 localStorage，联机发给服务器存档并广播；同时并入当前页面 CARDS 并重建卡牌索引
  async function persistCustomCards(list) {
    if (REMOTE) {
      const r = await Net.post('/api/cards', { cards: list });
      if (!r || !r.ok) return { ok: false, msg: (r && r.msg) || '保存失败' };
      if (ROOM) ROOM.customCards = list;
      CardDSL.installCustom(window.CARDS, list);
      render();
      return { ok: true };
    }
    CardDSL.saveLocal(list);
    CardDSL.installCustom(window.CARDS, list);
    render();
    return { ok: true };
  }

  function cardPreviewHTML(res, status) {
    const note = status ? `<div class="imp-status ${/失败|无效|错误|占用|冲突|超过/.test(status) ? 'bad' : 'good'}">${esc(status)}</div>` : '';
    if (!res) {
      return `${note}<div class="imp-empty"><b>写一张或多张卡牌，然后点「编译预览」</b>
        <p class="dim">每张卡以 <code>卡牌: 卡名</code> 开头；必填 <code>类型</code> / <code>种族</code> / <code>稀有度</code>，随从还要 <code>攻击</code> 与 <code>生命</code>，法术 / 装备至少一条 <code>效果</code>。可一次写多张（≤30 张）；也可以直接粘贴 JSON（单张卡对象或数组）。语法速查看左下角折叠区。</p>
        <p class="dim">导入卡 ID 自动以 <code>uc</code> 开头、不与内置卡冲突；卡图自动用阵营配色占位图；同名导入卡再次导入视为覆盖更新；导入后立即进入全部卡池。</p></div>`;
    }
    const warns = (res.warnings || []).length
      ? `<div class="imp-warns"><b>提示（不影响导入）</b>${res.warnings.map(w => `<div>· ${esc(w)}</div>`).join('')}</div>` : '';
    if (!res.ok) {
      return `${note}<div class="imp-err"><b>编译失败（${res.errors.length} 项）</b>${res.errors.map(e => `<div>· ${esc(e)}</div>`).join('')}</div>${warns}`;
    }
    const cardsHTML = res.cards.map(c => `<div class="cds-card">
        <div class="cds-face">${CardView.cardHTML(c, {})}</div>
        <div class="cds-info">
          <b>${esc(c.name)}</b>
          <div class="cds-tags">
            <span class="cds-tag t-${c.type}">${esc(E.TYPE_CN[c.type] || c.type)}</span>
            <span class="cds-tag">${esc(CardDSL.RACE_CN[c.race] || c.race)}</span>
            <span class="cds-tag r-${c.rarity}">${esc(E.RARITY_CN[c.rarity] || c.rarity)}</span>
            <span class="cds-tag">ID ${esc(c.id)}</span>
          </div>
          <div class="cds-line">${c.type === 'minion' ? `攻击 <b>${c.atk}</b> ／ 生命 <b>${c.hp}</b>` : ''}${c.type === 'spell' ? `速度 <b>${c.speed}</b>` : ''}${c.kw && c.kw.length ? `　词条：${c.kw.map(k => esc(E.KW_CN[k] || k)).join('、')}` : ''}${c.grow ? `　成长 +${c.grow.a}/+${c.grow.h}` : ''}${c.evo ? `　进化 ${c.evo.wins} 胜 → ${esc(c.evo.to)}` : ''}${c.synth ? `　${esc(c.synth.type)} ${c.synth.need} 张 → ${esc(c.synth.to)}` : ''}${c.tech ? `　科技 ${c.tech}` : ''}${c.ctrl ? `　控场 ${c.ctrl}` : ''}${c.revive ? '　复活' : ''}</div>
          <div class="cds-line cds-text">${esc(c.text)}</div>
        </div>
      </div>`).join('');
    return `${note}${warns}
      <div class="imp-ok">✓ 编译通过 · ${res.cards.length} 张卡牌</div>
      <div class="cds-list">${cardsHTML}</div>`;
  }

  function cardListHTML() {
    const list = currentCustomCards();
    return `<h3 class="imp-lh">已导入的卡牌 <small>${list.length} 张</small></h3>
      ${list.length
        ? list.map(c => `<div class="imp-item">
            <div class="imp-iteminfo"><b>${esc(c.name)}</b><small>ID ${esc(c.id)} · ${esc(E.TYPE_CN[c.type] || c.type)} · ${esc(CardDSL.RACE_CN[c.race] || c.race)} · ${esc(E.RARITY_CN[c.rarity] || c.rarity)}${c.type === 'minion' ? ` · ${c.atk}/${c.hp}` : c.type === 'spell' ? ` · 速 ${c.speed}` : ''}</small></div>
            <button class="btn sm danger" data-cdelid="${esc(c.id)}">删除</button>
          </div>`).join('')
        : '<div class="dim">还没有导入的卡牌。</div>'}
      <div class="dim imp-note">导入的卡牌<b>立即并入全局卡池</b>：抽卡、事件指定卡（ncard:卡名）、随机奖励、进化 / 合成目标与图鉴都会出现。${REMOTE ? '联机时随房间存档并广播给所有玩家。' : '离线时保存在本机浏览器。'}游戏进行中也立即生效；若删除一张已被当前对局持有的导入卡，该实例的卡面会退化为未知卡，建议在下局前调整。</div>`;
  }

  function openCardImport() {
    if (!window.CardDSL) { alert('卡牌导入器脚本未加载（js/carddsl.js）'); return; }
    $('#modal').hidden = false;
    if (cimpDraft == null) cimpDraft = CardDSL.SAMPLE_DSL;
    $('#modalBody').innerHTML = `<div class="dexhead">
  <h2>卡牌导入器 <small>简易文本编程 · 写完点「编译预览」再导入</small></h2>
  <button class="btn ghost" id="cimpClose">关闭</button>
</div>
<div class="imp-grid">
  <div class="imp-left">
    <div class="imp-tools">
      <button class="btn sm primary" id="cimpPreview">编译预览</button>
      <button class="btn sm gold" id="cimpSave">导入并启用</button>
      <button class="btn sm" id="cimpSample">载入示例</button>
      <button class="btn sm" id="cimpClear">清空</button>
      <span class="dim imp-kbd">Ctrl + Enter 编译预览</span>
    </div>
    <textarea id="cimpText" spellcheck="false" placeholder="在这里写卡牌 DSL…">${esc(cimpDraft)}</textarea>
    <details class="imp-help">
      <summary>语法速查（点开）</summary>
      <div class="imp-syntax">
        <div class="syn-grp">卡牌头（每张卡以「卡牌: 卡名」开头，可一次写多张）</div>
        <div class="syn-row"><code>卡牌</code>：卡名（<code>name</code> / <code>卡名</code> / <code>名称</code>）　<code>卡牌ID</code>：自定义编号，可选（<code>id</code>，必须以 <code>uc</code> 开头，小写字母/数字/下划线，总长 3~24）</div>
        <div class="syn-grp">字段（中文字段名 与 英文别名）</div>
        <div class="syn-row"><code>类型</code>（<code>type</code>）：随从（minion）| 法术（spell）| 装备（equip）</div>
        <div class="syn-row"><code>种族</code>（<code>race</code>）：兽族（orc）| 人族（human）| 亡灵（undead）| 精灵（elf）| 娜迦（naga）| 巨龙（dragon）| 恶魔（demon）| 巨魔（troll）| 矮人（dwarf）| 元素（elemental）| 中立（neutral）（也可直接写中文名）</div>
        <div class="syn-row"><code>稀有度</code>（<code>rarity</code>）：普通（c / common）| 稀有（r / rare）| 史诗（e / epic）| 传说（l / legend）| 神话（m / mythic）（也可直接写中文名）</div>
        <div class="syn-row"><code>攻击</code>（<code>atk</code>，别名 <code>攻击力</code>）：0~10，随从必填　<code>生命</code>（<code>hp</code>，别名 <code>血量</code>）：1~20，随从必填</div>
        <div class="syn-row"><code>速度</code>（<code>speed</code>）：0~100，法术可选（不写按效果自动估算）　<code>效果</code>（<code>effects</code> / <code>fx</code>）：效果串，逗号分隔</div>
        <div class="syn-row"><code>文本</code>（<code>text</code>，别名 <code>效果文本</code>）：卡面描述，可选（不写按效果自动生成）</div>
        <div class="syn-grp">随从词条（写在「效果:」里，逗号分隔）</div>
        <div class="syn-row"><code>kb:效果</code> = 战吼（battlecry）：登场时触发，多条用 <code>|</code> 隔开</div>
        <div class="syn-row"><code>dr:效果</code> = 亡语（deathrattle）：阵亡时触发，多条用 <code>|</code> 隔开</div>
        <div class="syn-row"><code>growA/H</code> = 成长（grow）：每获胜一次永久 +A/+H，如 <code>grow1/1</code></div>
        <div class="syn-row"><code>evoN:目标卡名</code> = 进化（evo）：第 N 场胜利后变成目标卡（N 1~9），如 <code>evo2:狼王</code></div>
        <div class="syn-row"><code>enrageN</code> = 激怒（enrage）：受伤后攻击力 +N　<code>techN</code> = 科技（tech）：参战累积科技 +N（人族）　<code>ctrlN</code> = 控场（ctrl）：压制其他战场敌方随从攻击力 -N（精灵）</div>
        <div class="syn-row"><code>revive</code> = 复活（revive）：首次阵亡时以 1 点生命站起（每局一次）</div>
        <div class="syn-row"><code>syn:类型:N:目标</code> = 合成（synth）：同类型合成卡凑 N 张变成目标卡（N 2~5，共占 1 格，如 <code>syn:零件:2:铁甲战车</code>）</div>
        <div class="syn-row"><code>combo:类型:N:目标</code> = 组合（combo）：组合部件凑 N 个变成目标卡（N 2~5）　<code>elem:阶:目标</code> = 元素材料（elem）：阶数 1~3，凑 3 张合成目标卡</div>
        <div class="syn-grp">战吼 / 亡语可用的效果（写在 kb: / dr: 后，多条用 | 隔开）</div>
        <div class="syn-row"><code>dmgN</code> = 对敌方随从造成 N 点伤害（dmg 伤害）　<code>siegeN</code> = 对敌方基地造成 N 点伤害（siege 攻城）　<code>healN</code> = 己方基地恢复 N 点生命（heal 治疗）　<code>goldN</code> = 获得 N 金币（gold 金币）　<code>atk+N</code> / <code>hp+N</code> = 攻击力/生命增减（可带 <code>@持续</code>，见下）</div>
        <div class="syn-grp">法术效果（写在「效果:」里，逗号分隔）</div>
        <div class="syn-row"><code>dmgN</code> = 对敌方随从造成 N 点伤害　<code>siegeN</code> = 对敌方基地造成 N 点伤害　<code>healN</code> = 己方基地恢复 N 点生命　<code>goldN</code> = 获得 N 金币　<code>drawN</code> = 抽 N 张牌（draw 抽牌，最多 5）</div>
        <div class="syn-row"><code>freeze</code> = 冻结（freeze）：敌方随从本场无法攻击　<code>nullify</code> = 否决（nullify）：无效化敌方本场法术，并撤掉一个生效中的永久法术</div>
        <div class="syn-row"><code>atk±N</code> = 己方随从攻击力增减（atk 攻击力）　<code>hp±N</code> = 己方随从生命增减（hp 生命）　<code>weakN</code> = 敌方随从攻击力 -N（weak 削弱）</div>
        <div class="syn-row"><code>持续</code>（写在属性后）：<code>@battle</code> = 本场战斗临时（默认）| <code>@round</code> = 本大回合 | <code>@next</code> = 下一回合生效 | <code>@perm</code> = 永久，如 <code>atk+2@perm</code></div>
        <div class="syn-row"><code>~概率</code> = 触发概率（1~100），如 <code>hp+2~70</code> = 70% 概率生命 +2（仅法术 / 装备的属性效果支持）</div>
        <div class="syn-row"><code>ch:分支1|分支2</code> = 抉择（choice）：施放时 2~4 选 1，如 <code>ch:dmg2|heal3</code></div>
        <div class="syn-grp">装备效果（写在「效果:」里，逗号分隔）</div>
        <div class="syn-row"><code>atk+N</code> = 装备者攻击力 +N　<code>hp+N</code> = 装备者生命 +N（可带 <code>@round</code> / <code>@next</code> / <code>@perm</code>，省略 = 永久；可加 <code>~概率</code>；装备不支持 <code>@battle</code> 与 <code>weak</code>）</div>
        <div class="syn-row"><code>decayN</code> = 耐久损耗（decay）：每次使用后装备加成 -N　<code>slotN</code> = 额外装备槽（slot）：可额外装备 N 件（1~2，也可写 <code>slot+N</code>）</div>
        <div class="syn-grp">属性缩写对照</div>
        <div class="syn-row"><code>atk</code> = 攻击力　<code>hp</code> = 生命　<code>dmg</code> = 伤害　<code>siege</code> = 攻城（打基地）　<code>heal</code> = 治疗（回基地）　<code>gold</code> = 金币　<code>draw</code> = 抽牌　<code>weak</code> = 削弱　<code>decay</code> = 耐久损耗　<code>slot</code> = 装备槽　<code>~P</code> = 概率 P%</div>
        <div class="syn-grp">规则</div>
        <div class="syn-row">每批最多 30 张；不能与内置卡重名或重 ID；同名导入卡再次导入 = 覆盖更新（沿用原 ID）；进化 / 合成 / 组合 / 元素材料的目标必须是已有卡或同批新卡；也可以直接粘贴 JSON（单张或数组）。</div>
      </div>
    </details>
  </div>
  <div class="imp-right">
    <div id="cimpList">${cardListHTML()}</div>
    <div id="cimpOut">${cardPreviewHTML(cimpCompile, '')}</div>
  </div>
</div>`;

    const ta = $('#cimpText');
    const refreshOut = () => { $('#cimpOut').innerHTML = cardPreviewHTML(cimpCompile, ''); };
    const runCompile = () => {
      cimpDraft = ta.value;
      cimpCompile = CardDSL.compile(cimpDraft, { cards: window.CARDS });
      refreshOut();
    };
    const bindDel = () => {
      document.querySelectorAll('[data-cdelid]').forEach(b => b.onclick = async () => {
        const id = b.dataset.cdelid;
        const victim = currentCustomCards().find(x => x.id === id);
        if (!confirm(`删除导入的卡牌「${(victim && victim.name) || id}」？进行中的对局若已持有它，卡面会变成未知卡。`)) return;
        cimpStatus = `已删除导入卡牌「${(victim && victim.name) || id}」`;
        const r = await persistCustomCards(currentCustomCards().filter(x => x.id !== id));
        if (!r.ok) cimpStatus = '删除失败：' + r.msg;
        $('#cimpList').innerHTML = cardListHTML();
        $('#cimpOut').innerHTML = cardPreviewHTML(cimpCompile, cimpStatus);
        bindDel();
      });
    };
    bindDel();

    $('#cimpClose').onclick = () => { $('#modal').hidden = true; };
    $('#cimpPreview').onclick = runCompile;
    $('#cimpSample').onclick = () => { ta.value = CardDSL.SAMPLE_DSL; cimpDraft = ta.value; runCompile(); };
    $('#cimpClear').onclick = () => { ta.value = ''; cimpDraft = ''; cimpCompile = null; refreshOut(); };
    ta.oninput = () => { cimpDraft = ta.value; };
    ta.onkeydown = e => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); runCompile(); } };
    $('#cimpSave').onclick = async () => {
      cimpDraft = ta.value;
      cimpCompile = CardDSL.compile(cimpDraft, { cards: window.CARDS });
      if (!cimpCompile.ok) { cimpStatus = ''; refreshOut(); return; }
      const list = currentCustomCards().slice();
      let added = 0, updated = 0;
      let conflicts = [];
      for (const raw of cimpCompile.cards) {
        const c = JSON.parse(JSON.stringify(raw));
        const sameIdx = list.findIndex(x => x.id === c.id || x.name === c.name);
        if (sameIdx >= 0) {
          c.id = list[sameIdx].id;
          list[sameIdx] = c; updated++;
        } else if (list.some(x => x.id === c.id) || (window.CARDS || []).some(x => !x.custom && (x.id === c.id || x.name === c.name))) {
          conflicts.push(c.name);
        } else {
          list.push(c); added++;
        }
      }
      if (conflicts.length) {
        cimpStatus = '保存失败：与现有卡牌重名或 ID 冲突（' + conflicts.join('、') + '）';
        $('#cimpOut').innerHTML = cardPreviewHTML(cimpCompile, cimpStatus);
        return;
      }
      if (list.length > 100) {
        cimpStatus = `保存失败：自定义卡牌最多 100 张（当前 ${list.length} 张）`;
        $('#cimpOut').innerHTML = cardPreviewHTML(cimpCompile, cimpStatus);
        return;
      }
      cimpStatus = `已导入 ${added + updated} 张卡牌（新增 ${added}、覆盖更新 ${updated}）`;
      const r = await persistCustomCards(list);
      if (!r.ok) cimpStatus = '保存失败：' + r.msg;
      $('#cimpOut').innerHTML = cardPreviewHTML(cimpCompile, cimpStatus);
      $('#cimpList').innerHTML = cardListHTML();
      bindDel();
    };
  }

  // ───────── 规则弹窗 ─────────
  function openRules() {
    $('#modal').hidden = false;
    $('#modalBody').innerHTML = `<div class="dexhead"><h2>规则速查</h2><button class="btn ghost" id="rClose">关闭</button></div>
<div class="rules">
  <h3>三大阶段</h3>
  <p>① <b>跑团</b>：10 个事件，暗置选择后同时揭晓，结算金币 / 基地生命 / 卡牌 / 声望。<br>
  ② <b>备战</b>：2 金抽 1 次（种族随从 / 中立随从 / 装备 / 法术），装备、升级、出售。保底补齐 10 张随从。<br>
  升级每名随从只能一次：所有稀有度统一 4 金 +2/+2；传说 / 神话额外强化技能。<br>
  ③ <b>决斗</b>：大回合 = 3 小回合；每小回合每战场必派 1 随从，至多 1 法术。<br>
  随从与法术**同一大回合内不可重复使用**，大回合结束全部刷新（10 张随从 → 每大回合上 9 张不重复的）。<br>
  派遣是暗置的：别人派了什么、派没派，都要等该战场结算才亮出来。</p>
  <h3>战场配对</h3>
  <p>3 人：A/B/C 两两决斗 + F 三人混战（每人正好 3 个战场）<br>
  4 人：正方形排布 —— 甲(左上) 乙(左下) 丙(右下) 丁(右上)，四条边 A 甲乙 / B 乙丙 / C 丙丁 / D 丁甲，中央 F 四人混战（每人 3 个战场）<br>
  战场结算顺序：全部按字母 A→B→C→D→F 依次结算，F 排在最后。<br>
  F 混战：每轮全员同时出手（没有先后手，被击杀的随从这一轮照样出手）—— 每个随从同时打其余所有随从各一次，再统一判死亡；只要场上还剩 2 名及以上玩家存活就继续下一轮，一直打到全员阵亡或只剩一名玩家单独存活为止；活到最后的玩家对其余所有玩家基地造成攻击力伤害。<b>双重攻击</b>每场战斗只有第一次出手连打两次，且只在 F 的第一轮（尚未出现击杀时）生效：一旦有人被击杀，之后剩余者的交手属于同一场战斗的延续、不算新一轮，不能再触发双重攻击，血量与状态沿用击杀时的数值继续结算。
  击杀者胜，对其余所有玩家基地各造成攻击力伤害（其余玩家基地各吃一次）；两人以上存活则平局。顺序结算中有人出局，他后面本要参与的场自动跳过，下一小回合按剩余人数重排（4→3→2），F 中央战场始终保留：4 人剩 3 人按三人混战，剩 2 人时 F 由这两人按 1v1 结算（A 仍是普通 1v1）。<br>
  <b>F 战场奇遇</b>：每隔 X 轮 F 战斗（默认 2 轮，主持台规则参数可调），该轮 F 的<b>唯一获胜者</b>随机获得：金币 +2~4 / 基地生命 +2~4 / 某族『史诗及以上』支援卡（随从·法术·装备随机，提示会写清种族、级别与类型）。</p>
  <h3>斗蛐蛐</h3>
  <p>双方互相造成攻击力伤害；生命 ≤0 死亡；同归于尽为平局。<br>
  胜者对敌方基地造成攻击力伤害（自杀式），随后进入冷却（本大回合不可再用）。<br>
  战吼在战斗前触发，亡语在死亡时触发；成长 / 进化在获胜后结算。</p>
  <h3>决胜期</h3>
  <p>从决胜期起始大回合（默认第 6 回合）起：全体随从战斗攻击力每大回合递增；<b>平局战场双方基地各 -1</b>（双方同归于尽 / 都存活 / 都空场都算平局），避免残局无限僵持。</p>
  <h3>冷却</h3>
  <p>默认「本大回合内不可复用」，大回合结束刷新。每人每大回合要派 9 次，10 张随从刚好够。</p>
  <h3>属性层 · 持续法术 · 装备</h3>
  <p>属性增减分（临时）/（本大回合·跨战场）/（下一回合生效）/（永久）；永久法术施放后持续生效，可被「无效化」否决，否决后需要重新释放。<br>
  持续性抉择法术每次施放都要重新选择效果，不记忆上次选择。<br>
  装备每名角色 1 件（带「特殊：可额外装备」的装备可多带），备战期场下、决斗期揭晓前场上都能装；
  效果分永久、本大回合临时、下一回合生效、概率（触发/每回合判定）与耐久（每次参战加成 -1）。</p>
  <h3>合成 · 组合 · 元素材料</h3>
  <p>带「合成 / 组合 / 元素材料」的卡写明类型、需求张数和目标卡：**同类型的所有材料卡合计只占 1 个随从格**（普通卡每张 1 格）。<br>
  凑够描述张数后，点合成栏的按钮即可合成为目标卡（消耗对应材料）；抽到已有类型的卡会自动并入该组，不占新格。</p>
  <h3>种族专属机制</h3>
  <p><b>人族 · 科技</b>：带「科技 N」的随从参战时为人族累积科技 N 点（跨回合累计）；科技达到 <b>3 / 6 / 10</b> 点分别解锁全体随从加成：+1 攻 / 再 +1 攻 +1 血 / 再 +1 攻 +1 血（已解锁档位对新获得的随从同样生效）。<br>
  <b>元素 · 元素材料</b>：3 张同阶元素材料可合成 1 张高一阶元素（同阶材料共占 1 格）。<br>
  <b>巨龙 · 成长</b>：巨龙随从每获胜一次，永久 +X/+Y。<br>
  <b>矮人 · 组合</b>：凑齐 3 个同组机械部件可合体为强力机械（同组部件共占 1 格）。<br>
  <b>亡灵 · 复活</b>：带复活的随从首次阵亡时以 1 点生命复活（每名随从整局一次，不触发亡语）。<br>
  <b>精灵 · 控场</b>：带控场的随从参战时，本小回合其他战场上的敌方随从攻击力 -N（不影响同战场与己方）。</p>
  <h3>胜负</h3>
  <p>基地生命 ≤0 出局；只剩 1 人时该玩家获胜。<br>
  <b>派遣不能空放</b>：每个存活玩家在每个参战战场都必须派出 1 名随从（法术可选），未派满时主持台无法揭晓。<br>
  <b>满格抽卡</b>：随从满 10 格时抽到随从，可替换一张旧随从，也可直接出售 / 丢弃刚抽到的新卡；事件抽卡超出 10 格时，多余随从可出售换金币或直接丢弃。<br>
  <b>隐藏奖励</b>：选项满足隐藏条件时触发，揭晓界面与历史记录会写出实际奖励 / 代价与说明。<br>
  <b>联机隐私</b>：房主不能查看 / 操作其他正在游戏的玩家手牌；其他人可输入房间码「观战」，只读、不占座位、看不到任何手牌。</p>
</div>`;
    $('#rClose').onclick = () => { $('#modal').hidden = true; };
  }

  // ───────── 渲染 ─────────
  let MASK = false; // 联机主持台的「遮蔽他方信息」：按当前选中玩家的视角渲染

  function render() {
    // 主持台整体主题跟随当前选中席位的种族；大厅 / 未选族时用中性主题
    const themeRace = G && G.players && G.players[sel.player] ? G.players[sel.player].race : null;
    if (window.FactionTheme) window.FactionTheme.apply(themeRace);
    // 联机主持台由服务端直接下发脱敏视图（房主也看不到其他玩家手牌），遮蔽开关只用于离线单机
    let restore = null;
    if (!REMOTE && MASK && G && G.phase !== 'over') {
      restore = G;
      G = Actions.mask(G, sel.player);
    }
    document.body.classList.toggle('duel-lock', !!(G && G.phase === 'duel'));
    try {
      renderTop(); renderPlayers(); renderMain(); renderLog();
    } finally {
      if (restore) G = restore;
    }
  }

  // ───────── 联机启动（房间制） ─────────
  function hostTokenKey() { return 'wowtribes.room.' + ROOM_ID + '.hostToken'; }

  async function acquireHostToken() {
    if (!ROOM_ID) return null;
    for (let i = 0; i < 3; i++) {
      let pass = '';
      try { pass = sessionStorage.getItem('wowtribes.room.' + ROOM_ID + '.hostPass') || ''; } catch (e) { }
      let r;
      try {
        r = await fetch('/api/rooms/' + encodeURIComponent(ROOM_ID) + '/host', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ pass }),
        }).then(x => x.json());
      } catch (e) { return null; }
      if (r && r.ok && r.token) return r.token;
      if (r && r.needPass) {
        const p = prompt('房间 ' + ROOM_ID + ' 设置了主持密码：');
        if (p === null) return null;
        try { sessionStorage.setItem('wowtribes.room.' + ROOM_ID + '.hostPass', p); } catch (e) { }
        continue;
      }
      return null;
    }
    return null;
  }

  async function bootRemote() {
    REMOTE = true;
    if (!ROOM_ID) {
      $('#hMain').innerHTML = '<div class="panel center"><h2>没有指定房间</h2><p class="dim">请从首页创建或加入房间。</p><button class="btn primary" onclick="location.hash=\'gate\';location.reload()">回首页</button></div>';
      return;
    }
    let token = '';
    try { token = localStorage.getItem(hostTokenKey()) || ''; } catch (e) { }
    // 先校验令牌（直接用房间接口）
    if (token) {
      let st = null;
      try { st = await fetch('/api/rooms/' + encodeURIComponent(ROOM_ID) + '/state?token=' + encodeURIComponent(token)).then(x => x.json()); } catch (e) { st = null; }
      if (!st || !st.you || st.you.role !== 'host') token = '';
    }
    if (!token) {
      token = await acquireHostToken();
      if (!token) {
        $('#hMain').innerHTML = '<div class="panel center"><h2>进不了主持台</h2><p class="dim">没有房间令牌，或主持密码不对。可回首页重新进入，或让原主持台继续。</p><button class="btn primary" onclick="location.hash=\'gate\';location.reload()">回首页</button></div>';
        return;
      }
      try { localStorage.setItem(hostTokenKey(), token); } catch (e) { }
    }
    if (window.EventDSL) EventDSL.installCustom(window.EVENT_GROUPS, []);
    Net.connect(ROOM_ID, token, {
      onState: s => {
        if (!s || !s.you) return;
        ROOM = s;
        if (s.roomId) { ROOM_ID = s.roomId; }
        if (window.EventDSL) EventDSL.installCustom(window.EVENT_GROUPS, Array.isArray(s.customGroups) ? s.customGroups : []);
        if (window.CardDSL) CardDSL.installCustom(window.CARDS, Array.isArray(s.customCards) ? s.customCards : []);
        G = s.game || null;
        if (G && sel.player >= G.players.length) sel.player = 0;
        render();
      },
      onStatus: ok => { ONLINE = ok; renderTop(); },
      onNotice: n => {
        if (!n) return;
        if (n.type === 'roomClosed' || n.type === 'kicked') {
          alert(n.msg || '房间已关闭');
          if (window.RoomStore && ROOM) RoomStore.forgetRoom(ROOM.code);
          location.hash = 'gate'; location.reload();
        }
      },
    });
  }

  function init() {
    indexCards();
    E.applyOverrides();
    window.__getMainGame = () => G;
    window.CardView.setBattleChoiceHandler(selArr => {
      const pc = G && G.duel && G.duel.pendingChoice;
      if (pc) act('battleChoice', { pid: pc.pid, choices: selArr });
    });
    // 主区 / 玩家栏 / 步骤条 / 战报改为增量重绘：状态刷新与结算动画节拍不再整块替换 DOM，页面不再跳动
    ['#hMain', '#players', '#steps', '#hLog'].forEach(sel => { const el = $(sel); if (el) window.CardView.morphify(el); });
    $('#btnDex').onclick = openDex;
    $('#btnRules').onclick = openRules;
    const bei = $('#btnEventImport');
    if (bei) bei.onclick = openEventImport;
    const bci = $('#btnCardImport');
    if (bci) bci.onclick = openCardImport;
    // 离线：载入本机浏览器里保存的导入事件组（并入选组池）与导入卡牌（并入选牌池）
    if (!window.UI_REMOTE && window.EventDSL) EventDSL.installCustom(window.EVENT_GROUPS, EventDSL.loadLocal());
    if (!window.UI_REMOTE && window.CardDSL) CardDSL.installCustom(window.CARDS, CardDSL.loadLocal());
    $('#btnReset').onclick = () => {
      if (REMOTE) {
        if (!confirm('结束当前对局回到大厅？座位和种族会保留。')) return;
        act('resetRoom', {});
        return;
      }
      if (!confirm('放弃当前对局并重新开局？')) return;
      G = null; localStorage.removeItem(SAVE_KEY); render();
    };
    const bm = $('#btnMask');
    if (bm) bm.onclick = () => {
      MASK = !MASK;
      bm.textContent = MASK ? '👁 显示全部' : '🙈 遮蔽他方';
      bm.classList.toggle('on', MASK);
      render();
    };
    const bg = $('#btnGate');
    if (bg) bg.onclick = () => { location.hash = 'gate'; location.reload(); };
    $('#modal').onclick = e => { if (e.target.id === 'modal') $('#modal').hidden = true; };
    if (window.UI_REMOTE) { bootRemote(); return; }
    load();
    render();
    scheduleOfflineAutoNext();
  }

  // 由 boot.js 决定何时启动（离线 / 联机主持台）
  window.UI = { init, render, getGame: () => G, setGame: g => { G = g; render(); } };
})();
