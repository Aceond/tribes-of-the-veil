/* 种族纷争 · 卡牌渲染（主持台与玩家端共用） */
window.CardView = (function () {
  'use strict';
  const E = window.Engine;

  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  function indexCards() {
    window.CARD_BY_ID = {};
    (window.CARDS || []).forEach(c => { window.CARD_BY_ID[c.id] = c; });
  }

  // opts: { inst, pid, sel, cls, game }
  //   inst  卡牌实例（有则显示实例数值/装备/胜场）
  //   game  对局状态，用于判断冷却；不传则不置灰
  function cardHTML(c, opts) {
    opts = opts || {};
    if (!c) return '<div class="card"><div class="ctext dim">未知卡牌</div></div>';
    const race = (window.RACES || []).find(r => r.id === c.race);
    const inst = opts.inst;
    const isMinion = c.type === 'minion' || (inst && inst.atk !== undefined && !c.type);
    const hasBattleAtk = !!(inst && inst._atkNow != null && inst._atkNow !== undefined);
    const atk = inst ? (hasBattleAtk ? inst._atkNow : inst.atk) : c.atk;
    const atkCls = hasBattleAtk ? (inst._atkNow > inst.atk ? 'atk-up' : inst._atkNow < inst.atk ? 'atk-down' : '') : '';
    const hp = inst ? inst.hp : c.hp;
    const maxHp = inst ? inst.maxHp : c.hp;
    const justGot = !!opts.justDrawn || !!(inst && opts.game && opts.pid != null && (((opts.game.players || [])[opts.pid] || {}).justDrawnUids || []).includes(inst.uid));
    const stars = inst && inst.level ? (E.isSkillRarity && E.isSkillRarity(inst) ? '✦' : '★') : '';
    const wins = inst && inst.wins ? `胜${inst.wins}` : '';
    const cds = inst && opts.game && opts.game.phase === 'duel' && !E.minionUsable(opts.game, opts.pid, inst);
    const kwBadges = ((inst ? inst.kw : c.kw) || []).filter(k => !['battlecry', 'deathrattle', 'grow', 'evo', 'synth', 'combo', 'elem', 'tech', 'ctrl', 'revive'].includes(k))
      .map(k => `<span class="kw">${esc(E.KW_CN[k] || k)}</span>`).join('');
    const speed = c.type === 'spell' ? (inst && inst.speed != null ? inst.speed : c.speed) : null;
    // 速度 0~100，越小越快。用色相从青蓝（快）过渡到橙红（慢）表示先后，不再分档。
    const speedBadge = (speed != null)
      ? (() => {
          const t = Math.max(0, Math.min(100, speed)) / 100;
          const hue = Math.round(185 - 165 * t); // 185° 青 → 20° 橙
          return `<span class="spd" style="background:hsl(${hue},78%,72%)" title="法术速度：数字越小越先结算，同速同时">速 ${speed}</span>`;
        })()
      : '';
    const eqTextOf = e => (E.equipFullText ? E.equipFullText(e) : (e.text || ''));
    const eq = inst && inst.equips && inst.equips.length
      ? `<div class="eq">${inst.equips.map(e => `<span class="eqchip" data-eqview="${esc(e.cardId || '')}" data-eqinst="${esc(e.uid || '')}" data-eqtext="${esc(eqTextOf(e))}" title="点击查看装备「${esc(e.name)}」效果">${esc(e.name)}</span>`).join('')}</div>` : '';
    return `<div class="card r-${c.rarity} t-${c.type || 'minion'} f-${c.race || 'neutral'} ${opts.cls || ''} ${cds ? 'cooling' : ''} ${opts.sel ? 'selected' : ''} ${justGot ? 'just-got' : ''}" data-uid="${inst ? inst.uid : ''}" data-id="${c.id}" data-card-tip="${esc(c.id)}" data-faction="${c.race || 'neutral'}">
  <div class="art"><img loading="lazy" src="${Art.url(c)}" onerror="this.onerror=null;this.src=Art.placeholder(window.CARD_BY_ID['${c.id}'])"></div>
  <button type="button" class="cinfo" data-cinfo="${esc(c.id)}" data-cinst="${inst ? esc(inst.uid) : ''}" title="查看卡牌详情与属性来源">ℹ</button>
  ${justGot ? '<span class="newtag">新抽到</span>' : ''}
  <div class="gem"></div>
  ${isMinion ? `<div class="stats"><span class="atk ${atkCls}" title="${hasBattleAtk && inst._atkNow !== inst.atk ? `本场攻击 ${inst.atk}→${inst._atkNow}` : '攻击力'}">${atk}</span><span class="hp ${inst && inst.hp < maxHp ? 'hurt' : ''}">${hp}</span></div>` : ''}
  <div class="cname">${esc(inst ? inst.name : c.name)}</div>
  <div class="ctext">${esc(inst ? inst.text : c.text || '')}${kwBadges}${eq}</div>
  <div class="cmeta">
    <span class="tag">${race ? race.name : ''}</span>
    <span class="rar">${E.RARITY_CN[c.rarity] || ''}</span>
    ${speedBadge}
    ${stars ? `<span class="stars">${stars}</span>` : ''}
    ${wins ? `<span class="wins">${wins}</span>` : ''}
    <span class="ctype">${E.TYPE_CN[c.type || 'minion'] || ''}</span>
  </div>
</div>`;
  }

  // ───────── 决斗「结算流程」时间线（与 engine 的 flowPlanFor 规则一致；FLOW_MS 与 engine FLOW_STEP_MS 保持相同） ─────────
  // 每场：1 拍亮出战场 + 每条时间线事件按权重占拍（施法 3、触发/效果 2、伤害 1）+ 1 拍收尾
  const FLOW_MS = 1500;
  // 回放速度（默认 1× = 每个事件停留 1.5s）。可循环切换并记住
  const PLAY_SPEEDS = [1, 1.5, 2, 0.75, 0.5];
  const SPEED_KEY = 'wowtribes.playSpeed';
  function getPlaySpeed() {
    if (window.WOW_PLAY_SPEED) return parseFloat(window.WOW_PLAY_SPEED) || 1;   // 测试/调试可强制覆盖
    try { const v = parseFloat(localStorage.getItem(SPEED_KEY)); return PLAY_SPEEDS.includes(v) ? v : 1; } catch (e) { return 1; }
  }
  function cyclePlaySpeed() {
    const cur = getPlaySpeed();
    const next = PLAY_SPEEDS[(PLAY_SPEEDS.indexOf(cur) + 1) % PLAY_SPEEDS.length];
    try { localStorage.setItem(SPEED_KEY, String(next)); } catch (e) { }
    return next;
  }
  function flowTickMs() { return Math.round(FLOW_MS / getPlaySpeed()); }
  function playSpeedBtnHTML() {
    const sp = getPlaySpeed();
    return `<button type="button" class="btn sm bfx-speed" data-playspeed="1" title="结算回放速度（点击切换：1× → 1.5× → 2× → 0.75× → 0.5×）">⏩ 回放 ×${sp}</button>`;
  }
  function timelineOf(res) {
    if (!res) return [];
    if (Array.isArray(res.timeline)) return res.timeline;
    return Array.isArray(res.events) ? res.events : [];
  }
  function flowPlan(d) {
    const order = (d && Array.isArray(d.fields) ? d.fields.map(f => f.id) : []);
    const wFn = (E && E.flowEvWeight) || (() => 1);
    let cursor = 1; const list = []; const map = {};
    for (const id of order) {
      const res = d && Array.isArray(d.results) ? (d.results.find(r => r.field === id) || null) : null;
      const tl = timelineOf(res);
      const weights = tl.map(wFn);
      const span = 2 + weights.reduce((a, b) => a + b, 0);
      const item = { fieldId: id, start: cursor, span, evCount: tl.length, weights, res };
      list.push(item); map[id] = item; cursor += span;
    }
    return { list, map, total: cursor - 1 };
  }
  // 第 step 步时，某战场的播放状态：
  //   shown       战场是否已亮出（第 start 步）
  //   justField   是否刚亮出（入场动画）
  //   lines       已开始播放的事件条数（含非伤害的效果事件）
  //   newLine     当前正在播放的事件索引（-1 表示无）
  //   done        该场是否已播完（显示胜负徽标与完整结果）
  function flowFieldState(plan, fieldId, step) {
    const p = plan && plan.map ? plan.map[fieldId] : null;
    if (!p) return { shown: false, lines: 0, done: false, justField: false, newLine: -1, plan: null };
    const rel = step - p.start;
    const shown = rel >= 0;
    let lines = 0, newLine = -1;
    if (rel >= 1) {
      const r = rel - 1; let acc = 0;
      for (let i = 0; i < p.weights.length; i++) {
        const w = p.weights[i] || 1;
        if (r >= acc) { lines = i + 1; if (r < acc + w) newLine = i; }
        acc += w;
      }
    }
    const done = !!p.res && rel >= p.span - 1;
    return { shown, lines, done, justField: rel === 0, newLine, plan: p };
  }

  // 按已播放的事件逐拍更新面板：伤害事件扣血 / 效果事件的属性变化（atk/hp 增量或复活）即时反映
  function unitsAtStep(res, fst) {
    if (!res || !res.units) return {};
    if (fst.done || !res.initUnits) return res.units;
    const out = {};
    const pids = new Set([...Object.keys(res.units), ...Object.keys(res.initUnits)]);
    for (const pid of pids) {
      if (!res.units[pid] && !res.initUnits[pid]) { out[pid] = null; continue; }
      out[pid] = Object.assign({}, res.units[pid] || {}, res.initUnits[pid] || {}, { dead: false });
    }
    const evs = timelineOf(res).slice(0, Math.max(0, fst.lines || 0));
    for (const ev of evs) {
      if (!ev) continue;
      if (ev.kind === 'unit' && ev.tp != null && out[ev.tp]) {
        out[ev.tp].hp = Math.max(0, (out[ev.tp].hp || 0) - (ev.n || 0));
        if (out[ev.tp].hp <= 0) out[ev.tp].dead = true;
      } else if (ev.kind === 'fx' && Array.isArray(ev.deltas)) {
        for (const d of ev.deltas) {
          const u = out[d.pid]; if (!u) continue;
          if (d.atk) u.atk = Math.max(0, (u.atk || 0) + d.atk);
          if (d.atkSet != null) u.atk = d.atkSet;
          if (d.hp) u.hp = Math.max(0, (u.hp || 0) + d.hp);
          if (d.hpSet != null) u.hp = d.hpSet;
          if (d.revive) u.dead = false;
        }
      }
    }
    return out;
  }

  // 揭晓回放时按「结算前参战名单」渲染席位：本场被打死（alive=false）的玩家也必须完整出现在回放里
  function fieldViewPlayers(f, res, G) {
    if (res) {
      if (Array.isArray(res.players) && res.players.length) return res.players.slice();
      if (res.units && Object.keys(res.units).length) return Object.keys(res.units).map(Number);
    }
    return f.players.filter(pid => G.players[pid] && G.players[pid].alive);
  }

  // 卡牌「抉择」弹窗：单选 / 多选（可选重复）。返回 Promise<number[]|null>（null = 取消本次派遣/施法）
  // opts: { title, note, choices:[{label,when}], count, repeat, whenOk(when)->bool }
  function openChoiceDialog(opts) {
    return new Promise(resolve => {
      const choices = (opts && opts.choices) || [];
      const count = Math.max(1, (opts && opts.count) || 1);
      const repeat = !!(opts && opts.repeat);
      const whenOk = (opts && opts.whenOk) || (() => true);
      let picked = [];
      const mask = document.createElement('div');
      mask.className = 'choice-mask';
      if (opts && opts.themeRace) mask.setAttribute('data-faction', opts.themeRace);
      function draw() {
        mask.innerHTML = `<div class="choice-box">
          <div class="choice-head"><b>抉择 · ${esc(opts.title || '')}</b>
            <span class="choice-sub">${count > 1 ? `选择 ${count} 项${repeat ? '（可重复选择）' : '（不可重复）'}` : '选择一项'}${opts.note ? ' · ' + esc(opts.note) : ''}</span></div>
          <div class="choice-opts">${choices.map((c, i) => {
            const n = picked.filter(x => x === i).length;
            const usable = whenOk(c && c.when);
            return `<button type="button" class="choice-opt ${n ? 'on' : ''}" data-ci="${i}" ${usable ? '' : 'disabled'}>
              <span class="ci">${i + 1}</span><span class="cl">${esc((c && c.label) || ('选项 ' + (i + 1)))}</span>
              ${usable ? '' : '<em class="cx">条件未满足</em>'}${n ? `<em class="cn">×${n}</em>` : ''}
            </button>`;
          }).join('')}</div>
          <div class="choice-foot"><span class="choice-hint">已选 ${picked.length}/${count}</span>
            <button type="button" class="btn sm" data-cancel="1">取消</button>
            ${(count > 1 || repeat) ? `<button type="button" class="btn primary sm" data-ok="1" ${picked.length === count ? '' : 'disabled'}>确认抉择</button>` : ''}
          </div></div>`;
      }
      function close(val) { try { mask.remove(); } catch (e) { } resolve(val); }
      mask.addEventListener('click', e => {
        const opt = e.target.closest && e.target.closest('[data-ci]');
        if (opt) {
          if (opt.disabled) return;
          const i = +opt.dataset.ci;
          if (!whenOk(choices[i] && choices[i].when)) return;
          if (count === 1 && !repeat) { close([i]); return; }
          if (repeat) { if (picked.length < count) picked.push(i); }
          else {
            const k = picked.indexOf(i);
            if (k >= 0) picked.splice(k, 1);
            else if (picked.length < count) picked.push(i);
          }
          draw();
          return;
        }
        if (e.target.closest && e.target.closest('[data-ok]')) { if (picked.length === count) close(picked.slice()); return; }
        if (e.target.closest && e.target.closest('[data-cancel]')) { close(null); return; }
        if (e.target === mask) close(null);
      });
      draw();
      document.body.appendChild(mask);
    });
  }

  // ───────── 增量重绘：避免整块 innerHTML 重写造成的「一跳一跳」 ─────────
  // 每次状态更新 / 结算动画节拍都会重绘主区；整块替换会让滚动位置、悬停态、CSS 动画全部重置。
  // 这里改为按节点对比，只改真正变化的文本 / 属性 / 子节点，滚动位置原样保留。
  function syncAttrs(a, b) {
    for (let i = a.attributes.length - 1; i >= 0; i--) {
      const n = a.attributes[i].name;
      if (!b.hasAttribute(n)) a.removeAttribute(n);
    }
    for (let i = 0; i < b.attributes.length; i++) {
      const at = b.attributes[i];
      if (a.getAttribute(at.name) !== at.value) a.setAttribute(at.name, at.value);
    }
  }
  function morphChildren(a, b) {
    let ac = a.firstChild, bc = b.firstChild;
    while (bc) {
      if (!ac) { a.appendChild(bc.cloneNode(true)); }
      else if (ac.nodeType !== bc.nodeType || ac.nodeName !== bc.nodeName) {
        const nn = bc.cloneNode(true);
        a.replaceChild(nn, ac);
        ac = nn.nextSibling;
      } else if (ac.nodeType === 3 || ac.nodeType === 8) {
        if (ac.nodeValue !== bc.nodeValue) ac.nodeValue = bc.nodeValue;
        ac = ac.nextSibling;
      } else if (ac.nodeType === 1) {
        syncAttrs(ac, bc);
        const tag = ac.nodeName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
          // 表单控件：保留用户正在输入的内容
          if (tag === 'INPUT' && (ac.type === 'checkbox' || ac.type === 'radio')) {
            if (document.activeElement !== ac && ac.checked !== bc.hasAttribute('checked')) ac.checked = bc.hasAttribute('checked');
          } else if (document.activeElement !== ac && bc.getAttribute('value') != null && ac.value !== bc.getAttribute('value')) {
            ac.value = bc.getAttribute('value');
          }
        } else {
          morphChildren(ac, bc);
        }
        ac = ac.nextSibling;
      } else {
        ac = ac.nextSibling;
      }
      bc = bc.nextSibling;
    }
    while (ac) { const nx = ac.nextSibling; a.removeChild(ac); ac = nx; }
  }
  function setHTML(el, html) {
    if (!el) return;
    html = html == null ? '' : String(html);
    const scrollers = [];
    const collect = n => { if (n && (n.scrollTop || n.scrollLeft)) scrollers.push([n, n.scrollTop, n.scrollLeft]); };
    collect(el);
    if (el.querySelectorAll) el.querySelectorAll('*').forEach(collect);
    const wy = window.scrollY, wx = window.scrollX;
    const tmp = document.createElement('div');
    tmp.innerHTML = html;
    morphChildren(el, tmp);
    for (const [n, t, l] of scrollers) { if (n.isConnected) { n.scrollTop = t; n.scrollLeft = l; } }
    if (window.scrollY !== wy || window.scrollX !== wx) window.scrollTo(wx, wy);
  }
  // 让某个容器后续的 innerHTML 赋值走增量重绘
  function morphify(el) {
    if (!el || el.__wbMorph) return el;
    const desc = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML');
    Object.defineProperty(el, 'innerHTML', {
      configurable: true,
      get() { return desc.get.call(this); },
      set(v) { setHTML(this, v); },
    });
    el.__wbMorph = true;
    return el;
  }
  // 战报这类「新的在最上面」的列表：保持用户当前看到的那几行不跳动
  function setListHTML(el, html) {
    if (!el) return;
    const top = el.scrollTop, h = el.scrollHeight;
    setHTML(el, html);
    if (top > 2) el.scrollTop = top + (el.scrollHeight - h);
  }

  // ───────── #1 / #13 / #15 公开资源与准备状态栏：备战与决斗内都公开可见金币/血量与已/未准备名单 ─────────
  function publicResHTML(G, mePid) {
    if (!G || !G.players) return '';
    const alive = G.players.filter(p => p.alive);
    const subLine = pl => {
      const slots = E.minionSlotCount ? E.minionSlotCount(pl.minions || []) : (pl.minionSlots != null ? pl.minionSlots : (pl.minionCount || 0));
      return slots > 0 ? `<small class="dim">随从格 ${slots}/${E.MINION_CAP || 10}</small>` : '';
    };
    let summary = '', badgeOf = () => '';
    if (G.phase === 'prep') {
      const ready = alive.filter(p => p.ready), notReady = alive.filter(p => !p.ready);
      summary = `<div class="rdy-summary">准备进度：<b>${ready.length}/${alive.length}</b>　${
        notReady.length ? `<span class="st-wait">⏳ 未准备（${notReady.length}）：${notReady.map(p => esc(p.name) + (p.id === mePid ? '（你）' : '')).join('、')}</span>`
          : `<span class="st-rdy">✔ 全员已准备</span>`}</div>`;
      badgeOf = pl => pl.alive
        ? (pl.ready ? `<span class="pubst st-rdy">✔ 已准备</span>` : `<span class="pubst st-wait">⏳ 未准备</span>`)
        : '<span class="pubst dim">已出局</span>';
    } else if (G.phase === 'duel' && G.duel) {
      const d = G.duel;
      const isSettle = d.revealed;
      const flag = p => isSettle ? (p.duelConfirm || p.duelReady) : p.duelReady;
      const yes = alive.filter(flag), no = alive.filter(p => !flag(p));
      summary = `<div class="rdy-summary">${isSettle ? '结果确认' : '派遣准备'}进度：<b>${yes.length}/${alive.length}</b>　${
        no.length ? `<span class="st-wait">⏳ 未确认（${no.length}）：${no.map(p => esc(p.name) + (p.id === mePid ? '（你）' : '')).join('、')}</span>`
          : `<span class="st-rdy">✔ 全员已确认</span>`}</div>`;
      badgeOf = pl => pl.alive
        ? (flag(pl) ? `<span class="pubst st-rdy">✔ ${isSettle ? '已确认' : '已准备'}</span>` : `<span class="pubst st-wait">⏳ 未${isSettle ? '确认' : '准备'}</span>`)
        : '<span class="pubst dim">已出局</span>';
    } else {
      badgeOf = pl => pl.alive ? '' : '<span class="pubst dim">已出局</span>';
    }
    return `<div class="pubres" data-pubres="1">
  <div class="pubres-h"><b>全场公开资源${G.phase === 'duel' ? '（决斗中实时可见）' : '与准备状态'}</b><small>金币、基地生命与准备状态公开；他人手牌内容保密</small></div>
  ${summary}
  <div class="pubres-grid">
    ${G.players.map(pl => `<div class="pubres-card ${pl.id === mePid ? 'me' : ''} ${pl.alive ? '' : 'out'}" data-pubpid="${pl.id}">
      <div class="pubres-n"><b>${esc(pl.name)}</b>${pl.id === mePid ? '<i>（你）</i>' : ''}${pl.alive ? '' : '<i class="outtag">已出局</i>'}</div>
      <div class="pubres-v"><span title="金币">🪙 <b>${pl.gold}</b></span><span title="基地生命">🏰 <b>${pl.hp}</b></span>${badgeOf(pl)}</div>
      ${G.phase === 'prep' && pl.alive ? subLine(pl) : ''}
    </div>`).join('')}
  </div>
</div>`;
  }

  // 决斗内紧凑公开资源条（放在右栏顶部，不挤压左栏滚动区）
  function duelResStripHTML(G, mePid) {
    if (!G || !G.players) return '';
    const d = G.duel;
    const isSettle = !!(d && d.revealed);
    const alive = G.players.filter(p => p.alive);
    const flag = p => isSettle ? (p.duelConfirm || p.duelReady) : p.duelReady;
    const noList = alive.filter(p => !flag(p));
    const phaseTxt = G.phase === 'prep' ? '准备' : (isSettle ? '结果确认' : '派遣准备');
    const noWord = isSettle ? '未确认' : '未准备';
    return `<div class="d2-resstrip" data-pubres-duel="1">
  <div class="drs-pills">${G.players.map(pl => `<span class="drs-pill ${pl.id === mePid ? 'me' : ''} ${pl.alive ? '' : 'out'}" data-drspid="${pl.id}"><b>${esc(pl.name)}</b><span>🪙${pl.gold}</span><span>🏰${pl.hp}</span>${!pl.alive ? '<i class="dim">出局</i>' : (G.phase === 'duel' ? (flag(pl) ? `<i class="st-rdy">✔已${isSettle ? '确认' : '准备'}</i>` : `<i class="st-wait">⏳未${isSettle ? '确认' : '准备'}</i>`) : (pl.ready ? '<i class="st-rdy">✔已准备</i>' : '<i class="st-wait">⏳未准备</i>'))}</span>`).join('')}</div>
  <div class="drs-sum">公开资源（金币/生命/状态）· ${phaseTxt}：${alive.length - noList.length}/${alive.length}${noList.length ? ` · <span class="st-wait">${noWord}：${noList.map(p => esc(p.name)).join('、')}</span>` : ''}</div>
</div>`;
  }

  // ───────── #18 持续法术光环与每大回合效果状态条 ─────────
  function auraKindText(au) {
    switch (au.kind) {
      case 'prob': return `触发概率 +${Math.round((au.n || 0) * 100)}%`;
      case 'spellDmg': return `法术伤害 +${au.n || 0}`;
      case 'allyBuff': return `出战随从 +${au.atk || 0}/+${au.hp || 0}`;
      case 'drain': return `敌方每小回合 -${au.atk || 1}/-${au.hp || 1}`;
      case 'summonDragon': return '每大回合首次结算召唤巨龙';
      default: return au.kind || '持续光环';
    }
  }
  function activeAurasHTML(G) {
    if (!G || !G.players) return '';
    const chips = [];
    for (const pl of G.players) {
      const subRounds = (G.cfg && G.cfg.subRounds) || 4;
      for (const au of (pl.fieldAuras || [])) {
        const leftSubs = au.leftSubs != null ? au.leftSubs : (au.totalSubs || 0);
        const leftBig = Math.max(1, Math.ceil(leftSubs / subRounds));
        chips.push(`<span class="aura-chip" title="持续光环由 ${esc(pl.name)} 施放">✦ ${esc(pl.name)}·「${esc(au.src || '持续法术')}」@战场 ${esc(au.fieldId)}：${auraKindText(au)}（剩约 ${leftBig} 大回合 / ${leftSubs} 小回合）</span>`);
      }
      for (const rec of (pl.perRoundGoldList || [])) if ((rec.leftBig || 0) > 0) chips.push(`<span class="aura-chip gold" title="每大回合开始触发">🪙 ${esc(pl.name)}·${esc(rec.src || '持续金币')}：每大回合 +${rec.n}（还可触发 ${rec.leftBig} 个大回合）</span>`);
      for (const rec of (pl.perRoundHealList || [])) if ((rec.leftBig || 0) > 0) chips.push(`<span class="aura-chip heal" title="每大回合开始触发">💚 ${esc(pl.name)}·${esc(rec.src || '持续回复')}：每大回合基地 +${rec.n}（还可触发 ${rec.leftBig} 个大回合）</span>`);
    }
    return chips.length ? `<div class="auras-bar"><b>生效中的持续法术（${chips.length}）：</b>${chips.join('')}</div>` : '';
  }

  // ───────── #12 满格抽到随从：完整新卡展示 + 可点击的完整旧随从网格替换 ─────────
  function pendingPanelHTML(G, p) {
    const pend = p && p.pendingCard;
    if (!pend) return '';
    const def = (window.CARD_BY_ID || {})[pend.cardId] || { id: pend.cardId, name: pend.name, type: 'minion', rarity: pend.rarity, race: pend.race, atk: pend.atk, hp: pend.maxHp, kw: pend.kw, text: pend.text };
    const gain = (E.SELL && E.SELL[pend.rarity]) || 1;
    return `<div class="discardwarn pend-wrap" data-pendpanel="1">
  <div class="pend-wrap-h">⚠ 抽到随从「<b>${esc(pend.name)}</b>」，但随从格已满 ${E.MINION_CAP || 10} 格。请查看下方新卡详情后，<b>点击任意一张旧随从卡</b>完成替换；也可以直接出售 / 丢弃这张新卡。</div>
  <div class="pend-cols">
    <div class="pendnew">
      ${cardHTML(def, { inst: pend, pid: p.id, justDrawn: true, cls: 'pend-new-card' })}
      <div class="pend-desc">
        <div><b>新抽到的卡：</b>${esc(def.name || pend.name)}（${E.RARITY_CN[pend.rarity] || ''}${E.TYPE_CN[def.type || 'minion'] || ''}）</div>
        <div>基础身材：<b>${pend.atk}/${pend.maxHp}</b>${pend.level ? ` · 等级 ${pend.level}` : ''}</div>
        <div class="pend-fulltext">${esc(pend.text || def.text || '')}</div>
        <div class="pend-btns">
          <button type="button" class="btn sm gold" data-sellpend="1">出售新卡（+${gain} 金）</button>
          <button type="button" class="btn sm danger" data-discardpend="1">丢弃新卡</button>
        </div>
      </div>
    </div>
    <div class="pendtargets">
      <div class="pendtargets-h">选择要替换掉的旧随从（共 ${p.minions.length} 张，点卡片即替换）：</div>
      <div class="pend-grid">
        ${(p.minions || []).map(mn => {
          const cd = (window.CARD_BY_ID || {})[mn.cardId] || { id: mn.cardId, name: mn.name, type: 'minion', rarity: mn.rarity, race: mn.race, atk: mn.atk, hp: mn.maxHp, kw: mn.kw, text: mn.text };
          return `<div class="pendtarget" data-replace="${mn.uid}" role="button" title="点击用「${esc(pend.name)}」替换「${esc(mn.name)}」">
            ${cardHTML(cd, { inst: mn, pid: p.id, game: G })}
            <div class="pend-cta">⇄ 点此替换</div>
          </div>`;
        }).join('') || '<div class="dim">没有可替换的旧随从</div>'}
      </div>
    </div>
  </div>
</div>`;
  }

  // ───────── #11 食龙系手动投喂选择弹窗 / 投金与投喂小按钮 ─────────
  function minionExtraBtnsHTML(G, pid, mn, locked) {
    if (!mn || locked) return '';
    const p = G.players[pid];
    const inv = E.investInfoOf ? E.investInfoOf(mn) : null;
    let out = '';
    if (inv && !inv.done) {
      const poor = !p || p.gold < inv.gold;
      out += `<button type="button" class="btn sm gold inv-btn" data-invest="${mn.uid}" ${poor ? 'disabled' : ''} title="投入 ${inv.gold} 金币，永久 +${inv.atk}/+${inv.hp}">${inv.label} ${inv.gold}金</button>`;
    }
    const ef = E.eatFilterOf ? E.eatFilterOf(mn) : null;
    if (ef) {
      const hasFood = (p && p.minions || []).some(x => E.eatMatches(mn, x, ef));
      out += `<button type="button" class="btn sm feed-btn" data-feedopen="${mn.uid}" ${!hasFood || locked ? 'disabled' : ''} title="${hasFood ? '从手牌挑一张龙卡投喂给它（继承身材，装备退回）' : '手牌中没有符合它食量的龙族随从'}">投喂龙卡</button>`;
    }
    return out;
  }

  function openFeedModal(G, pid, eaterUid, onPick) {
    const p = G && G.players && G.players[pid];
    const m = document.querySelector('#modal'), body = document.querySelector('#modalBody');
    if (!p || !m || !body) return;
    const eater = p.minions.find(x => x.uid === eaterUid);
    if (!eater) return;
    const ef = E.eatFilterOf(eater);
    const foods = p.minions.filter(x => E.eatMatches(eater, x, ef));
    const filterDesc = `${ef && ef.rarity ? (E.RARITY_CN[ef.rarity] || '') : ''}${ef && ef.race ? ((window.RACES || []).find(r => r.id === ef.race) || {}).name || ef.race : ''}${ef && ef.name ? '「' + ef.name + '」' : ''}随从`;
    m.hidden = false;
    body.innerHTML = `<div class="dexhead histhead"><h2>🐉 给「${esc(eater.name)}」投喂龙卡 <small>只能投喂：${esc(filterDesc)} · 被吃者的装备会退回装备栏</small></h2><button class="btn ghost" id="feedClose">取消</button></div>
  <div class="feed-modal">
    <div class="feed-eater"><div class="pendtargets-h">吞噬者（当前 ${eater.atk}/${eater.maxHp}）：</div>${cardHTML((window.CARD_BY_ID || {})[eater.cardId] || eater, { inst: eater, game: G, pid: pid })}</div>
    <div class="feed-foods"><div class="pendtargets-h">可投喂的目标（${foods.length} 张，点击即喂）：</div><div class="pend-grid">${
      foods.map(fd => `<div class="pendtarget" data-feedpick="${fd.uid}" role="button">${cardHTML((window.CARD_BY_ID || {})[fd.cardId] || fd, { inst: fd, game: G, pid: pid })}<div class="pend-cta">🐉 投喂给「${esc(eater.name)}」（+${fd.atk}/+${fd.maxHp}）</div></div>`).join('') || '<div class="dim">手牌中没有符合它食量的其他龙族随从</div>'
    }</div></div>
  </div>`;
    body.querySelector('#feedClose').onclick = () => { m.hidden = true; };
    body.querySelectorAll('[data-feedpick]').forEach(el => {
      el.onclick = e => {
        e.preventDefault(); e.stopPropagation();
        m.hidden = true;
        if (typeof onPick === 'function') onPick(el.dataset.feedpick);
      };
    });
  }

  // ───────── #19 详细战斗日志弹窗（按战场查看 / 全场总日志） ─────────
  function stripHtml(s) { return String(s == null ? '' : s).replace(/<[^>]+>/g, ''); }
  function fieldLogsOf(G) {
    const out = [];
    const d = G && G.duel;
    if (d) {
      for (const r of (d.results || [])) if (r) out.push({ field: r.field, winner: r.winner, logs: r.logs || [] });
      if (!out.length && Array.isArray(d.history) && d.history.length) {
        const last = d.history[d.history.length - 1];
        for (const r of (last.results || [])) if (r) out.push({ field: r.field, winner: r.winner, logs: r.logs || [] });
      }
    }
    return out;
  }
  function battleLogBtnHTML(G, id, fieldId) {
    const n = fieldId ? (fieldLogsOf(G).find(x => x.field === fieldId) || { logs: [] }).logs.length : fieldLogsOf(G).reduce((s, x) => s + (x.logs ? x.logs.length : 0), 0);
    return `<button type="button" class="btn sm blog-btn" ${id ? `id="${esc(id)}"` : ''} data-battlelog="${fieldId || ''}" title="查看详细战斗日志（身材变化、法术与装备来源）">📋 日志${n ? `（${n}）` : ''}</button>`;
  }
  function openBattleLogModal(G, fieldId, logGame) {
    const m = document.querySelector('#modal'), body = document.querySelector('#modalBody');
    if (!m || !body) return;
    G = G || logGame;
    const render = fid => {
      const fieldLogs = fieldLogsOf(G || {});
      let lines = [];
      if (fid === '__global') lines = ((G && G.log) || []).slice(-200).map(stripHtml);
      else if (fid) { const f = fieldLogs.find(x => x.field === fid); lines = (f && f.logs) || []; }
      else fieldLogs.forEach(f => { lines.push(`【战场 ${f.field}】`); lines.push(...(f.logs || [])); });
      if (!lines.length) lines = ((G && G.log) || []).slice(-150).map(stripHtml);
      body.innerHTML = `<div class="dexhead histhead"><h2>📋 详细战斗日志 <small>包含每次攻击生命前后变化、属性增减来源与时长、法术/装备/亡语触发</small></h2><button class="btn ghost" id="blClose">关闭</button></div>
    <div class="blog-tabs">
      <button type="button" class="btn sm ${fid ? '' : 'primary'}" data-blogtab="">全部战场</button>
      ${fieldLogs.map(f => `<button type="button" class="btn sm ${fid === f.field ? 'primary' : ''}" data-blogtab="${esc(f.field)}">战场 ${esc(f.field)}（${(f.logs || []).length}）</button>`).join('')}
      <button type="button" class="btn sm ${fid === '__global' ? 'primary' : ''}" data-blogtab="__global">最近全局战报</button>
    </div>
    <div class="blog-list">${lines.map((l, i) => `<div class="blog-line ${/^——|^【/.test(l) ? 'sec' : ''}"><span class="bl-no">${i + 1}</span>${esc(l)}</div>`).join('') || '<div class="dim">暂无日志</div>'}</div>`;
      body.querySelector('#blClose').onclick = () => { m.hidden = true; };
      body.querySelectorAll('[data-blogtab]').forEach(b => b.onclick = () => render(b.dataset.blogtab || null));
      const list = body.querySelector('.blog-list');
      if (list && fid) list.scrollTop = 0;
    };
    m.hidden = false;
    render(fieldId || null);
  }

  // ───────── 卡牌详情弹窗：完整卡面文本 + 当前实例属性层来源 ─────────
  function findInst(G, uidStr) {
    if (!G || !uidStr) return null;
    for (const p of (G.players || [])) {
      for (const arr of [p.minions || [], p.equips || [], p.spells || []]) {
        const f = arr.find(x => x && x.uid === uidStr);
        if (f) return f;
      }
      // #20 已穿在随从身上的装备实例也要能找到（否则点开的是默认模板而非当前耐久/加成实例）
      for (const mn of (p.minions || [])) {
        const e = (mn.equips || []).find(x => x && x.uid === uidStr);
        if (e) return e;
      }
      if (p.pendingCard && p.pendingCard.uid === uidStr) return p.pendingCard;
    }
    return null;
  }
  const DUR_TEXT = { perm: '永久', round: '本大回合', battle: '本场战斗', next: '下一回合' };
  function equipTextOf(e) { return (E.equipFullText ? E.equipFullText(e) : (e && e.text)) || ''; }
  // #20 装备详情弹窗：直接展示完整装备效果文本（含耐久当前值与复活规则），支持返回上级详情
  function openEquipDetail(G, cid, instUid, fallbackText, back) {
    const m = document.querySelector('#modal'), body = document.querySelector('#modalBody');
    if (!m || !body) return;
    const def = (window.CARD_BY_ID || {})[cid] || (window.CARDS || []).find(x => x.id === cid);
    if (!def) return;
    const inst = findInst(G, instUid);
    const full = (inst && equipTextOf(inst)) || fallbackText || equipTextOf(def) || def.text || '';
    m.hidden = false;
    body.innerHTML = `<div class="dexhead histhead"><h2>⛨ 装备详情 <small>${esc(def.name)}</small></h2><div class="row">${back ? '<button class="btn sm" id="eqBack">← 返回上级详情</button>' : ''}<button class="btn ghost" id="eqClose">关闭</button></div></div>
  <div class="cdetail">
    <div class="cdetail-left">${cardHTML(def, { inst: inst || undefined, cls: 'cdetail-card' })}</div>
    <div class="cdetail-right">
      <h3>${esc(def.name)} <span class="dim">${esc(E.RARITY_CN[def.rarity] || '')} · 装备</span></h3>
      <div class="cdetail-text"><b>装备效果全文：</b><p style="font-size:15px;line-height:1.7">${esc(full || '（无特殊文本效果）')}</p></div>
      ${def.type === 'equip' && (inst || def).text !== full ? `<div class="dim" style="margin-top:6px">原始卡面：${esc((inst || def).text)}</div>` : ''}
      <div class="dim" style="margin-top:10px">规则提示：装备装上后永久绑定在随从身上；带耐久损耗的装备会在此同步当前剩余加成。</div>
    </div>
  </div>`;
    body.querySelector('#eqClose').onclick = () => { m.hidden = true; };
    const bb = body.querySelector('#eqBack');
    if (bb) bb.onclick = () => openCardDetail(G, back.cid, back.instUid || null, back.back || null);
  }
  let curDetailCtx = null;
  function openCardDetail(G, cid, instUid, back) {
    curDetailCtx = { cid, instUid: instUid || null, back: back || null };
    const m = document.querySelector('#modal'), body = document.querySelector('#modalBody');
    if (!m || !body) return;
    const def = (window.CARD_BY_ID || {})[cid] || (window.CARDS || []).find(x => x.id === cid);
    if (!def) return;
    const inst = findInst(G, instUid);
    const info = inst ? E.investInfoOf && E.investInfoOf(inst) : null;
    const choicesList = (inst && inst.choices) || def.choices || null;
    const kw = ((inst && inst.kw) || def.kw || []).map(k => E.KW_CN[k] || k).filter(Boolean);
    m.hidden = false;
    body.innerHTML = `<div class="dexhead histhead"><h2>🔎 卡牌详情 <small>${esc(def.name)}${inst ? '（当前手牌/场上实例）' : ''}</small></h2><div class="row">${back ? '<button class="btn sm" id="cdBack">← 返回</button>' : ''}<button class="btn ghost" id="cdClose">关闭</button></div></div>
  <div class="cdetail">
    <div class="cdetail-left">${cardHTML(def, { inst: inst || undefined, cls: 'cdetail-card' })}
      ${inst && inst.text !== def.text ? `<div class="cdetail-curtext"><b>当前卡面描述：</b>${esc(inst.text || '')}</div>` : ''}
    </div>
    <div class="cdetail-right">
      <h3>${esc((inst && inst.name) || def.name)} <span class="dim">${E.RARITY_CN[def.rarity] || ''} · ${E.TYPE_CN[def.type || 'minion'] || ''}</span></h3>
      <div class="cdetail-stats">
        ${def.type === 'minion' || (inst && inst.atk != null) ? `<span>当前身材：<b>${inst ? inst.atk : def.atk} / ${inst ? (inst.maxHp || inst.hp) : def.hp}</b></span>` : ''}
        ${inst && inst._atkNow != null ? `<span>本场攻击：<b class="${inst._atkNow !== inst.atk ? 'atk-up' : ''}">${inst._atkNow}</b>（基础 ${inst.atk}）</span>` : ''}
        ${def.type === 'minion' && (inst ? (inst.maxHp || inst.hp) : def.hp) !== def.hp ? `<span class="dim">原始生命上限：${def.hp}</span>` : ''}
        ${def.costHp ? `<span>生命费用：${def.costHp}</span>` : ''}
        ${def.type === 'spell' ? `<span>法术速度：${inst && inst.speed != null ? inst.speed : def.speed}</span>` : ''}
        ${kw.length ? `<span>关键词：${kw.map(esc).join('、')}</span>` : ''}
      </div>
      <div class="cdetail-text"><b>卡牌效果全文：</b><p>${esc((inst && inst.text) || def.text || '（无特殊文本效果）')}</p></div>
      ${choicesList && choicesList.length ? `<div class="cdetail-fx"><b>抉择选项（需选 ${inst ? (inst.choiceCount || 1) : (def.choiceCount || 1)} 项${(inst ? inst.choiceRepeat : def.choiceRepeat) ? '，可重复' : ''}）：</b><ul>${choicesList.map((ch, i) => `<li>${i + 1}. ${esc(ch.label)}</li>`).join('')}</ul></div>` : ''}
      ${info ? `<div class="cdetail-extra">${info.done ? '<b>状态：</b>已完成成长 / 解除迷惘（不会重复触发）' : `<b>可主动操作：</b>${esc(info.label)}，投入 ${info.gold} 金币永久 +${info.atk}/+${info.hp}`}</div>` : ''}
      ${inst && inst.mods && inst.mods.length ? `<div class="cdetail-mods"><b>当前属性增减来源（共 ${inst.mods.length} 层）：</b><table class="modtable"><thead><tr><th>来源</th><th>时长</th><th>攻击</th><th>生命</th></tr></thead><tbody>${inst.mods.map(md => `<tr><td>${esc(E.modSourceLabel ? E.modSourceLabel(inst, md) : (md.label || md.source || '卡牌/装备效果'))}</td><td>${esc(DUR_TEXT[md.tag] || md.tag || '永久')}</td><td class="${md.atk > 0 ? 'up' : md.atk < 0 ? 'down' : ''}">${md.atk > 0 ? '+' : ''}${md.atk || 0}</td><td class="${md.hp > 0 ? 'up' : md.hp < 0 ? 'down' : ''}">${md.hp > 0 ? '+' : ''}${md.hp || 0}</td></tr>`).join('')}</tbody></table></div>` : '<div class="dim">当前没有额外属性增减层（显示的是基础身材）。</div>'}
      ${inst && inst.equips && inst.equips.length ? `<div class="cdetail-eq"><b>携带装备（点击装备或「查看效果」看详情）：</b><div class="eqdetail-list">${inst.equips.map(e => {
          const eft = equipTextOf(e);
          return `<div class="eqdetail-item"><div class="eqdetail-head"><b>⛨ ${esc(e.name)}</b><button type="button" class="btn sm" data-eqview="${esc(e.cardId || '')}" data-eqinst="${esc(e.uid)}" data-eqtext="${esc(eft)}">查看装备详情</button></div><div class="eqdetail-text">${esc(eft)}</div></div>`;
        }).join('')}</div></div>` : ''}
      <div class="dim" style="margin-top:8px">提示：卡牌左上/右上角的「ℹ」随时可点开本详情页，查看完整文本与属性来源；装备名可直接点击看效果。</div>
    </div>
  </div>`;
    body.querySelector('#cdClose').onclick = () => { m.hidden = true; };
    const cb = body.querySelector('#cdBack');
    if (cb) cb.onclick = () => openCardDetail(G, back.cid, back.instUid || null, back.back || null);
  }

  // 全局事件委托（捕获阶段）：点击「ℹ」或「战斗日志」按钮时不触发外层卡牌的选中/替换逻辑
  if (typeof document !== 'undefined' && !window.__cardViewDelegateBound) {
    window.__cardViewDelegateBound = true;
    document.addEventListener('click', e => {
      const eqBtn = e.target && e.target.closest ? e.target.closest('[data-eqview]') : null;
      if (eqBtn) {
        e.preventDefault(); e.stopPropagation();
        const G = window.__getMainGame ? window.__getMainGame() : null;
        const body = document.querySelector('#modalBody');
        let back = (body && body.contains(eqBtn) && curDetailCtx) ? curDetailCtx : null;
        if (back && String(back.cid) === String(eqBtn.dataset.eqview) && (!eqBtn.dataset.eqinst || String(back.instUid || '') === String(eqBtn.dataset.eqinst))) back = null;
        openEquipDetail(G, eqBtn.dataset.eqview, eqBtn.dataset.eqinst || null, eqBtn.dataset.eqtext || '', back ? { cid: back.cid, instUid: back.instUid, back: back.back } : null);
        return;
      }
      const infoBtn = e.target && e.target.closest ? e.target.closest('[data-cinfo]') : null;
      if (infoBtn) {
        e.preventDefault(); e.stopPropagation();
        const G = window.__getMainGame ? window.__getMainGame() : null;
        openCardDetail(G, infoBtn.dataset.cinfo, infoBtn.dataset.cinst || null);
        return;
      }
      const blBtn = e.target && e.target.closest ? e.target.closest('[data-battlelog]') : null;
      if (blBtn) {
        e.preventDefault(); e.stopPropagation();
        const G = window.__getMainGame ? window.__getMainGame() : null;
        openBattleLogModal(G, blBtn.dataset.battlelog || null);
      }
    }, true);
  }

  // ───────── #10 对战历史：往期每个小回合各战场出战、胜负与基地伤害 ─────────
  function duelHistoryHTML(G) {
    const hist = (G && G.duel && Array.isArray(G.duel.history)) ? G.duel.history : [];
    if (!hist.length) return '<div class="hist-empty dim">还没有已结算的决斗回合。完成一次决斗揭晓后，这里会记录每场的参战随从、法术、胜负与基地伤害。</div>';
    const names = {};
    (G.players || []).forEach(p => { names[p.id] = p.name; });
    return hist.slice().reverse().map((h, idx) => {
      const no = hist.length - idx;
      const pSum = Object.keys(h.players || {}).map(pid => {
        const pp = h.players[pid];
        return `<span class="${pp.alive ? '' : 'out'}">${esc(pp.name || names[pid] || ('玩家' + (+pid + 1)))} 🏰<b>${pp.hp}</b>${pp.alive ? '' : '（出局）'}</span>`;
      }).join('');
      const rows = (h.fields || []).map(f => {
        const ps = (f.picks || []).filter(pk => pk.minion || pk.spell).map(pk =>
          `<div class="dh-pk ${f.winner === pk.pid ? 'w' : ''}"><b>${esc(pk.name)}</b><span>${pk.minion ? '⚔ ' + esc(pk.minion) : ''}${pk.minion && pk.spell ? ' ＋ ' : ''}${pk.spell ? '✦ ' + esc(pk.spell) : ''}</span></div>`).join('');
        const wTxt = f.winner != null ? `${esc(names[f.winner] || ('玩家' + (f.winner + 1)))} 胜` : '平局 / 无胜者';
        const hits = (f.hits || []).map(ht => `${esc(names[ht.pid] || ('玩家' + (ht.pid + 1)))} -${ht.dmg}`).join('，');
        const rw = f.fReward ? `<div class="dh-rw">🎁 ${esc(typeof f.fReward === 'string' ? f.fReward : (f.fReward.text || JSON.stringify(f.fReward)))}</div>` : '';
        return `<div class="dh-field">
          <div class="dh-fh"><b>战场 ${esc(f.field)}</b><span class="dh-w ${f.winner != null ? 'win' : 'draw'}">${wTxt}</span>${hits ? `<span class="dh-hits">基地伤害：${esc(hits)}</span>` : '<span class="dim">无基地伤害</span>'}</div>
          <div class="dh-pks">${ps || '<div class="dim">无人出战</div>'}</div>${rw}
        </div>`;
      }).join('');
      return `<div class="hist-item dh-item">
        <div class="hist-head"><b>第 ${no} 场记录 · 大回合 ${h.round} / 小回合 ${h.sub}</b><span class="dh-hps">${pSum}</span></div>
        ${rows}
      </div>`;
    }).join('');
  }
  function duelHistoryBtnHTML(G, id) {
    const n = (G && G.duel && Array.isArray(G.duel.history)) ? G.duel.history.length : 0;
    return `<button type="button" class="btn sm dh-btn" ${id ? `id="${id}"` : ''} data-duelhist="1">⚔ 对战历史（${n}）</button>`;
  }
  function openDuelHistory(G) {
    const m = document.querySelector('#modal'), body = document.querySelector('#modalBody');
    if (!m || !body) return;
    m.hidden = false;
    const n = (G && G.duel && Array.isArray(G.duel.history)) ? G.duel.history.length : 0;
    body.innerHTML = `<div class="dexhead histhead">
  <h2>⚔ 对战历史 <small>已结算 ${n} 个小回合 · 往期出战与结果公开可查</small></h2>
  <button class="btn ghost" id="dhClose">关闭</button>
</div>
<div class="histlist dh-list">${duelHistoryHTML(G)}</div>`;
    const c = body.querySelector('#dhClose');
    if (c) c.onclick = () => { m.hidden = true; };
  }

  // ───────── #7 结算触发到抉择卡时：内联抉择面板（不可取消，条件不满足禁用） ─────────
  let bcState = { token: null, picked: [] };
  let bcHandler = null;
  let bcCur = null; // 当前页面正在展示的 pendingChoice（供委托事件读取，避免增量重绘后闭包过期）
  function setBattleChoiceHandler(fn) { bcHandler = fn; }
  function battleChoiceHTML(G, pc, canSubmit, hint) {
    if (!pc) return '';
    if (bcState.token !== pc.token) bcState = { token: pc.token, picked: [] };
    bcCur = { pc, canSubmit: !!canSubmit };
    const count = pc.count || 1;
    const owner = (G.players[pc.pid] && G.players[pc.pid].name) || ('玩家' + (pc.pid + 1));
    const needOk = count > 1 || pc.repeat;
    const pickCount = bcState.picked.length;
    return `<div class="bchoice ${canSubmit ? 'mine' : 'wait'} ${bcState.picked.length ? 'has-pick' : ''}" data-bchoice="1" data-token="${esc(pc.token)}">
  <div class="bchoice-head">
    <b>⚡ 战斗抉择 · ${esc(pc.cardName || '卡牌')}</b>
    <span>${pc.kind === 'spell' ? '法术' : '随从'} · 战场 ${esc(pc.fieldId || '')} · ${count > 1 ? `请选择 ${count} 项${pc.repeat ? '（可重复）' : '（不可重复）'}` : '请选择 1 项'}</span>
  </div>
  <div class="bchoice-sub">${canSubmit
    ? `<b class="hl">现在轮到你做选择</b>（选择后立即继续结算${hint ? ' · ' + esc(hint) : ''}）`
    : `正在等待 <b>${esc(owner)}</b> 做出抉择，全桌结算暂停中…`}</div>
  <div class="bchoice-opts">
    ${(pc.choices || []).map((c, i) => {
      const idx = c.index !== undefined ? c.index : i;
      const times = bcState.picked.filter(x => x === idx).length;
      const dis = !canSubmit || (c.enabled === false && (pc.choices || []).filter(x => x.enabled !== false).length >= count);
      return `<button type="button" class="bco ${times ? 'on' : ''}" data-bco="${idx}" ${dis ? 'disabled' : ''}>
        <span class="ci">${i + 1}</span><span class="cl">${esc(c.label)}</span>
        ${c.enabled === false ? '<em class="cx">条件未满足</em>' : ''}${times ? `<em class="cn">×${times}</em>` : ''}
      </button>`;
    }).join('')}
  </div>
  ${needOk && canSubmit ? `<div class="bchoice-foot">
    <span class="bc-hint" data-bc-hint>已选 ${pickCount}/${count}</span>
    <button type="button" class="btn primary sm" data-bc-ok="1" ${pickCount === count ? '' : 'disabled'}>确认抉择并继续</button>
  </div>` : (canSubmit ? '' : `<div class="bchoice-foot dim">无需你操作，请等待对方选择</div>`)}
</div>`;
  }
  // 面板重绘后的视觉同步（不重排 DOM，只改按钮选中态与确认按钮）
  function refreshBcDom() {
    const box = document.querySelector('[data-bchoice]');
    if (!box || !bcCur) return;
    box.classList.toggle('has-pick', bcState.picked.length > 0);
    box.querySelectorAll('[data-bco]').forEach(b => {
      const i = +b.dataset.bco;
      const n = bcState.picked.filter(x => x === i).length;
      b.classList.toggle('on', n > 0);
      const cn = b.querySelector('.cn');
      if (n) { if (cn) cn.textContent = '×' + n; else { const e = document.createElement('em'); e.className = 'cn'; e.textContent = '×' + n; b.appendChild(e); } }
      else if (cn) cn.remove();
    });
    const hint = box.querySelector('[data-bc-hint]');
    if (hint) hint.textContent = `已选 ${bcState.picked.length}/${bcCur.pc.count || 1}`;
    const okBtn = box.querySelector('[data-bc-ok]');
    if (okBtn) okBtn.disabled = bcState.picked.length !== (bcCur.pc.count || 1);
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('click', e => {
      const t = e.target && e.target.closest ? e.target : null;
      if (!t) return;
      const histBtn = t.closest('[data-duelhist]');
      if (histBtn) {
        const G = (window.__getMainGame && window.__getMainGame()) || (window.Player && window.Player.getGame && window.Player.getGame()) || null;
        if (G) openDuelHistory(G);
        return;
      }
      if (!bcCur || !bcCur.canSubmit || !bcHandler) return;
      const pc = bcCur.pc;
      const opt = t.closest('[data-bco]');
      if (opt && !opt.disabled) {
        const idx = +opt.dataset.bco;
        const count = pc.count || 1;
        if (count === 1 && !pc.repeat) { bcState.picked = []; bcHandler([idx]); return; }
        if (pc.repeat) { if (bcState.picked.length < count) bcState.picked.push(idx); }
        else {
          const k = bcState.picked.indexOf(idx);
          if (k >= 0) bcState.picked.splice(k, 1);
          else if (bcState.picked.length < count) bcState.picked.push(idx);
        }
        refreshBcDom();
        return;
      }
      if (t.closest('[data-bc-ok]')) {
        const okBtn = t.closest('[data-bc-ok]');
        if (okBtn.disabled || bcState.picked.length !== (pc.count || 1)) return;
        const sel = bcState.picked.slice();
        bcState.picked = [];
        bcHandler(sel);
      }
    });
  }

  // ───────── 战斗动画：根据当前播放事件生成 突进 / 受击 / 飘字 / 施法 / 触发 / 效果飘字 ─────────
  // 使用 fx-a / fx-b 双类名按步交替，确保连续两拍同类动画也能重新触发（增量重绘下属性不变不会重启动画）
  const TRIG_CN = () => (E && E.TRIG_CN) || {};
  function fxIcon(ev) {
    if (!ev) return '✦';
    if (ev.kind === 'cast') return '✦';
    if (ev.kind === 'trig') return '💬';
    if (ev.kind === 'fx') {
      const t = ev.tag || 'other';
      if (t === 'heal') return '💚';
      if (t === 'buff') return '⬆';
      if (t === 'debuff') return '⬇';
      if (t === 'resource') return '🪙';
      if (t === 'summon') return '🐾';
      if (t === 'dodge') return '💨';
      if (t === 'dmg') return '💥';
      return '✦';
    }
    if (ev.kind === 'base') return '🏰';
    return '⚔';
  }
  function eventIcon(ev) { return ev ? fxIcon(ev) : '•'; }
  // 效果飘字短文案：从结果日志里提取最关键的一条（金币 / 基地 / 攻击 / 生命 / 冻结 / 召唤…），提取不到时用分类标签
  function shortFxLabel(ev) {
    const txt = ((Array.isArray(ev.res) ? ev.res.join('；') : '') + ' ' + (ev.text || ''));
    let m;
    if ((m = txt.match(/金币[^；。]*?[+＋]\s*(\d+)/)) || (m = txt.match(/金币\s*(\d+)/))) return `🪙 +${m[1]}`;
    if ((m = txt.match(/基地(?:生命)?\s*(?:回复|\+)\s*(\d+)/)) || (m = txt.match(/回复\s*(\d+)\s*点/))) return `🏰 +${m[1]}`;
    if ((m = txt.match(/基地[^，。；]*?-\s*(\d+)/))) return `🏰 -${m[1]}`;
    if (/冻结/.test(txt)) return '❄ 冻结';
    if (/无效化|无效了/.test(txt)) return '✖ 无效化';
    if (/攻击/.test(txt) && (m = txt.match(/[（(]\s*[-−]\s*(\d+)\s*[）)]/))) return `⚔ -${m[1]}`;
    if (/攻击/.test(txt) && (m = txt.match(/[（(]\s*\+\s*(\d+)\s*[）)]/))) return `⚔ +${m[1]}`;
    if ((m = txt.match(/攻击(?:力)?\s*(?:-|降低)\s*(\d+)/))) return `⚔ -${m[1]}`;
    if ((m = txt.match(/攻击(?:力)?\s*[+＋]\s*(\d+)/))) return `⚔ +${m[1]}`;
    if (/生命/.test(txt) && (m = txt.match(/[（(]\s*[-−]\s*(\d+)\s*[）)]/))) return `❤ -${m[1]}`;
    if (/生命/.test(txt) && (m = txt.match(/[（(]\s*\+\s*(\d+)\s*[）)]/))) return `❤ +${m[1]}`;
    if ((m = txt.match(/生命\s*(?:-|降低)\s*(\d+)/))) return `❤ -${m[1]}`;
    if ((m = txt.match(/生命\s*[+＋]\s*(\d+)/))) return `❤ +${m[1]}`;
    if ((m = txt.match(/科技\s*[+＋]?\s*(\d+)/))) return `⚙ +${m[1]}`;
    if ((m = txt.match(/抽取\s*(\d+)\s*张/))) return `🃏 抽 ${m[1]} 张`;
    if ((m = txt.match(/召唤「?([^」\s，。]+)/))) return `🐾 ${m[1]}`;
    if (/秒杀|击杀|摧毁/.test(txt)) return '💀 击杀';
    if (/形态变更|进化/.test(txt)) return '✨ 进化';
    if (/复活/.test(txt)) return '✨ 复活';
    if (/闪避/.test(txt)) return '💨 闪避';
    if (/先手/.test(txt)) return '⚡ 先手';
    if (/双重/.test(txt)) return '⚔⚔ 双重';
    if (/免疫/.test(txt)) return '🛡 免疫';
    if (/防御/.test(txt)) return '🛡 防御';
    if (/[+＋]\d+\s*\/\s*[+＋]\d+/.test(txt) || /永久\s*[+＋]/.test(txt)) return '⬆ 增益';
    const TAG = { buff: '⬆ 增益', debuff: '⬇ 削弱', heal: '💚 回复', resource: '🪙 资源', summon: '🐾 召唤', dodge: '💨 闪避', other: '✦ 效果' };
    return TAG[ev.tag] || '✦ 效果';
  }
  function unitFx(ev, pid, step) {
    if (!ev || pid == null) return { cls: '', html: '' };
    const par = step % 2 ? 'fx-a' : 'fx-b';
    if (ev.kind === 'unit' && ev.fp === pid && ev.tp !== pid) {
      const spell = /法术|吐息|火球|冰|雷|奥术/.test(ev.fn || '');
      return { cls: `u-lunge ${par}${spell ? ' spell-atk' : ''}`, html: `<i class="fx-slash ${par}">${spell ? '✦' : '⚔'}</i>` };
    }
    if (ev.kind === 'unit' && ev.tp === pid) {
      const spell = /法术|吐息|火球|冰|雷|奥术/.test(ev.fn || '');
      const crit = Array.isArray(ev.notes) && ev.notes.some(s => /暴击/.test(s));
      return { cls: `u-hit ${par}${spell ? ' spell-hit' : ''}${crit ? ' crit-hit' : ''}`, html: `<span class="dmg-float ${par}">${crit ? '💥 ' : (spell ? '✦ ' : '')}-${ev.n}</span>` };
    }
    if (ev.kind === 'base' && ev.fp === pid && ev.tp !== pid) {
      return { cls: `u-lunge ${par}`, html: `<i class="fx-slash ${par}">🏰</i>` };
    }
    // 法术施放 / 随从效果触发：来源随从高亮 + 标签
    if ((ev.kind === 'cast' || ev.kind === 'trig') && ev.fp === pid) {
      const lab = ev.kind === 'cast' ? '✦ 施法' : (TRIG_CN()[ev.trig] || '触发');
      return { cls: `${ev.kind === 'cast' ? 'u-cast' : 'u-trig'} ${par}`, html: `<span class="fx-tag ${par}">${esc(lab)}</span>` };
    }
    // 效果结果：目标随从飘字；无目标的效果给来源随从一圈光环
    if (ev.kind === 'fx') {
      const tps = Array.isArray(ev.tps) ? ev.tps : (ev.tp != null ? [ev.tp] : []);
      const isTarget = tps.includes(pid);
      const tag = ev.tag || 'other';
      if (isTarget && tag !== 'dmg') {
        return { cls: `${ev.fp === pid ? 'u-src ' : ''}u-fx u-fx-${tag} ${par}`, html: `<span class="fx-float fx-${tag} ${par}">${esc(shortFxLabel(ev))}</span>` };
      }
      if (ev.fp === pid) return { cls: `u-src ${par}`, html: '' };
    }
    return { cls: '', html: '' };
  }
  function fieldFx(ev, step) {
    if (!ev) return { cls: '', html: '' };
    if (ev.kind === 'base') {
      const par = step % 2 ? 'fx-a' : 'fx-b';
      return { cls: `base-hit ${par}`, html: `<div class="base-float ${par}">🏰 -${ev.n}</div>` };
    }
    // 效果命中敌方基地（siege 等）也给基地一个飘字
    if (ev.kind === 'fx' && ev.tag === 'dmg' && Array.isArray(ev.res) && ev.res.some(s => /基地/.test(s))) {
      const par = step % 2 ? 'fx-a' : 'fx-b';
      const m = (ev.res.join(' ').match(/基地[^，。；]*?-\s*(\d+)/) || ev.res.join(' ').match(/造成\s*(\d+)\s*点伤害/));
      return { cls: `base-hit ${par}`, html: `<div class="base-float ${par}">🏰 -${m ? m[1] : ''}</div>` };
    }
    return { cls: '', html: '' };
  }
  // 战场中央的动作横幅：施法 / 战吼亡语装备触发 展示卡牌图 + 完整效果文字；效果结果用底部细条展示结果
  function fieldBannerHTML(ev, G, step) {
    if (!ev || !G) return '';
    const par = step % 2 ? 'fx-a' : 'fx-b';
    const pl = ev.fp != null && G.players ? G.players[ev.fp] : null;
    const who = pl ? pl.name : '';
    const card = ev.cardId && window.CARD_BY_ID ? window.CARD_BY_ID[ev.cardId] : null;
    const art = card ? `<img class="bfx-art" src="${Art.url(card)}" alt="" loading="lazy">` : '';
    if (ev.kind === 'cast') {
      return `<div class="bfx-banner bfx-cast ${par}" ${ev.cardId ? `data-card-tip="${esc(ev.cardId)}"` : ''}>${art}<div class="bfx-bh">
        <div class="bfx-top"><span class="bfx-who">${esc(who)} 施放法术</span>${ev.speed != null ? `<em class="bfx-spd">速 ${ev.speed}</em>` : ''}${ev.delayed ? '<em class="bfx-spd">延时触发</em>' : ''}${ev.blocked ? '<em class="bfx-block">被无效化</em>' : ''}</div>
        <div class="bfx-name">「${esc(ev.fn)}」</div>
        ${ev.text ? `<div class="bfx-text">${esc(ev.text)}</div>` : ''}
      </div></div>`;
    }
    if (ev.kind === 'trig') {
      const lab = ev.trig === 'equip' ? '装备' : (TRIG_CN()[ev.trig] || '效果');
      return `<div class="bfx-banner bfx-trig bfx-${esc(ev.trig || 'effect')} ${par}" ${ev.cardId ? `data-card-tip="${esc(ev.cardId)}"` : ''}>${art}<div class="bfx-bh">
        <div class="bfx-top"><span class="bfx-who">${esc(who)}</span><em class="bfx-tag">${esc(lab)}</em></div>
        <div class="bfx-name">「${esc(ev.fn)}」</div>
        ${ev.text ? `<div class="bfx-text">${esc(ev.text)}</div>` : ''}
      </div></div>`;
    }
    if (ev.kind === 'fx') {
      const line = E.eventLine ? E.eventLine(G, ev) : '';
      if (!line) return '';
      return `<div class="bfx-strip fx-${esc(ev.tag || 'other')} ${par}"><i class="bfx-ico">${fxIcon(ev)}</i><span>${esc(line)}</span></div>`;
    }
    return '';
  }

  // 战场单位装备徽标：揭晓后可点击查看装备列表与效果（其他玩家手牌被脱敏时走 res.units 里的装备摘要）
  function eqBadgesHTML(r) {
    if (!r || !Array.isArray(r.equips) || !r.equips.length) return '';
    return `<div class="d2-eqbadges">${r.equips.map(e => `<button type="button" class="d2-eqchip" data-eqview="${esc(e.cardId || '')}" data-card-tip="${esc(e.cardId || '')}" data-eqtext="${esc(e.text || '')}" title="点击查看装备效果">⛨ ${esc(e.name)}</button>`).join('')}</div>`;
  }

  // ───────── 卡牌悬浮提示：鼠标放在战场随从 / 法术条 / 装备 / 横幅卡图上显示卡牌内容（动画播放时与播完后都可用） ─────────
  let tipEl = null;
  function ensureTipEl() {
    if (tipEl && document.body && document.body.contains(tipEl)) return tipEl;
    tipEl = document.getElementById('cardTip');
    if (!tipEl) {
      tipEl = document.createElement('div');
      tipEl.id = 'cardTip';
      tipEl.className = 'card-tip';
      tipEl.hidden = true;
      document.body.appendChild(tipEl);
    }
    return tipEl;
  }
  function cardTipHTML(cardId) {
    const c = window.CARD_BY_ID && window.CARD_BY_ID[cardId];
    if (!c) return '';
    const race = (window.RACES || []).find(r => r.id === c.race);
    const kw = (c.kw || []).map(k => `<span class="ct-kw">${esc((E.KW_CN || {})[k] || k)}</span>`).join('');
    const stats = c.type === 'spell'
      ? `<span class="ct-spd">✦ 法术 · 速 ${c.speed != null ? c.speed : 50}</span>`
      : (c.type === 'minion' ? `<span class="ct-atk">⚔ ${c.atk}</span><span class="ct-hp">❤ ${c.hp}</span>` : '');
    const typeCn = (E.TYPE_CN || {})[c.type] || (c.type === 'equip' ? '装备' : c.type || '');
    return `<div class="ct-head"><b>${esc(c.name)}</b><span class="ct-meta">${esc(race ? race.name : '')} · ${esc((E.RARITY_CN || {})[c.rarity] || c.rarity || '')}${typeCn ? ' · ' + esc(typeCn) : ''}</span></div>
      ${stats ? `<div class="ct-stats">${stats}</div>` : ''}
      <div class="ct-body">${esc(c.text || '（无特殊效果）')}</div>${kw ? `<div class="ct-kws">${kw}</div>` : ''}`;
  }
  function placeTip(x, y) {
    if (!tipEl || tipEl.hidden) return;
    const pad = 14;
    const w = tipEl.offsetWidth || 270, h = tipEl.offsetHeight || 130;
    let left = x + pad, top = y + pad;
    if (left + w > window.innerWidth - 8) left = Math.max(8, x - w - pad);
    if (top + h > window.innerHeight - 8) top = Math.max(8, y - h - pad);
    tipEl.style.left = left + 'px'; tipEl.style.top = top + 'px';
  }
  function showTip(cardId, x, y, srcEl) {
    if (!cardId) return;
    const html = cardTipHTML(cardId);
    if (!html) return;
    const el = ensureTipEl();
    if (el.dataset.cid !== cardId) { el.innerHTML = html; el.dataset.cid = cardId; }
    el.hidden = false;
    tipSrc = srcEl || null;
    placeTip(x, y);
    if (tipRaf) cancelAnimationFrame(tipRaf);
    const loop = () => {
      if (!tipEl || tipEl.hidden) return;
      // 悬停的节点在动画重绘中被替换/移除时自动收起，避免提示卡残留
      if (!tipSrc || !document.body.contains(tipSrc)) { hideTip(); return; }
      tipRaf = requestAnimationFrame(loop);
    };
    tipRaf = requestAnimationFrame(loop);
  }
  let tipSrc = null, tipRaf = 0;
  function hideTip() { if (tipEl) { tipEl.hidden = true; tipEl.dataset.cid = ''; } if (tipRaf) { cancelAnimationFrame(tipRaf); tipRaf = 0; } tipSrc = null; }
  function installCardTip() {
    if (window.__cardTipInstalled || typeof document === 'undefined') return;
    window.__cardTipInstalled = true;
    const hit = e => (e.target && e.target.closest ? e.target.closest('[data-card-tip]') : null);
    document.addEventListener('mouseover', e => {
      const t = hit(e);
      if (!t) return;
      showTip(t.getAttribute('data-card-tip'), e.clientX, e.clientY, t);
    });
    document.addEventListener('mousemove', e => {
      if (!tipEl || tipEl.hidden) return;
      const t = hit(e);
      if (!t) { hideTip(); return; }
      const cid = t.getAttribute('data-card-tip');
      if (tipEl.dataset.cid !== cid) showTip(cid, e.clientX, e.clientY, t); else { tipSrc = t; placeTip(e.clientX, e.clientY); }
    });
    document.addEventListener('mouseout', e => {
      const t = hit(e);
      if (!t) return;
      const to = e.relatedTarget;
      if (to && t.contains && t.contains(to)) return;
      hideTip();
    });
    document.addEventListener('scroll', hideTip, true);
  }
  installCardTip();

  return {
    esc, cardHTML, indexCards, openChoiceDialog, flowPlan, flowFieldState, unitsAtStep, fieldViewPlayers, FLOW_MS, getPlaySpeed, cyclePlaySpeed, flowTickMs, playSpeedBtnHTML, setHTML, morphify, setListHTML,
    publicResHTML, duelResStripHTML, activeAurasHTML, pendingPanelHTML, minionExtraBtnsHTML, openFeedModal,
    battleLogBtnHTML, openBattleLogModal, openCardDetail, openEquipDetail, eqBadgesHTML,
    duelHistoryHTML, duelHistoryBtnHTML, openDuelHistory,
    battleChoiceHTML, setBattleChoiceHandler, unitFx, fieldFx, fieldBannerHTML, eventIcon, fxIcon, shortFxLabel, timelineOf,
    installCardTip, cardTipHTML, hideTip,
  };
})();
