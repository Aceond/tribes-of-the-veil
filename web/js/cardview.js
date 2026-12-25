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
    const atk = inst ? inst.atk : c.atk;
    const hp = inst ? inst.hp : c.hp;
    const maxHp = inst ? inst.maxHp : c.hp;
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
    const eq = inst && inst.equips && inst.equips.length
      ? `<div class="eq">${inst.equips.map(e => `<span title="${esc(e.text)}">${esc(e.name)}</span>`).join('')}</div>` : '';
    return `<div class="card r-${c.rarity} t-${c.type || 'minion'} f-${c.race || 'neutral'} ${opts.cls || ''} ${cds ? 'cooling' : ''} ${opts.sel ? 'selected' : ''}" data-uid="${inst ? inst.uid : ''}" data-id="${c.id}" data-faction="${c.race || 'neutral'}">
  <div class="art"><img loading="lazy" src="${Art.url(c)}" onerror="this.onerror=null;this.src=Art.placeholder(window.CARD_BY_ID['${c.id}'])"></div>
  <div class="gem"></div>
  ${isMinion ? `<div class="stats"><span class="atk">${atk}</span><span class="hp ${inst && inst.hp < maxHp ? 'hurt' : ''}">${hp}</span></div>` : ''}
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
  const FLOW_MS = 380;
  function flowPlan(d) {
    const order = (d && Array.isArray(d.fields) ? d.fields.map(f => f.id) : []).slice().sort();
    let cursor = 1; const list = []; const map = {};
    for (const id of order) {
      const res = d && Array.isArray(d.results) ? (d.results.find(r => r.field === id) || null) : null;
      const evCount = res && Array.isArray(res.events) ? res.events.length : 0;
      const span = 1 + Math.max(1, evCount);
      const item = { fieldId: id, start: cursor, span, evCount, res };
      list.push(item); map[id] = item; cursor += span;
    }
    return { list, map, total: cursor - 1 };
  }
  // 第 step 步时，某战场的播放状态：
  //   shown       战场是否已亮出（第 start+1 步）
  //   justField   是否刚亮出（入场动画）
  //   lines       已播出的伤害事件条数（逐条推进）
  //   done        该场是否已播完（显示胜负徽标与完整结果）
  //   newLine     本次新出现的事件索引（加逐条高亮动画）
  function flowFieldState(plan, fieldId, step) {
    const p = plan && plan.map ? plan.map[fieldId] : null;
    if (!p) return { shown: false, lines: 0, done: false, justField: false, newLine: -1, plan: null };
    const rel = step - p.start;   // 0 = 亮出该场；1.. = 依次出事件（每拍一条）
    const shown = rel >= 0;
    const lines = Math.max(0, Math.min(p.evCount, rel));
    const done = !!p.res && rel >= p.span - 1;
    const newLine = (rel >= 1 && rel <= p.evCount) ? rel - 1 : -1;
    return { shown, lines, done, justField: rel === 0, newLine, plan: p };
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

  // ───────── #1 备战公开资源栏：所有人可见金币 / 血量，绝不展示他人卡牌 ─────────
  function publicResHTML(G, mePid) {
    if (!G || !G.players) return '';
    return `<div class="pubres" data-pubres="1">
  <div class="pubres-h"><b>全场资源（公开）</b><small>其他玩家的卡牌内容仍保密，仅公开金币与基地生命</small></div>
  <div class="pubres-grid">
    ${G.players.map(pl => `<div class="pubres-card ${pl.id === mePid ? 'me' : ''} ${pl.alive ? '' : 'out'}" data-pubpid="${pl.id}">
      <div class="pubres-n"><b>${esc(pl.name)}</b>${pl.id === mePid ? '<i>（你）</i>' : ''}${pl.alive ? '' : '<i class="outtag">已出局</i>'}</div>
      <div class="pubres-v"><span title="金币">🪙 ${pl.gold}</span><span title="基地生命">🏰 ${pl.hp}</span>${pl.ready && G.phase === 'prep' ? '<em class="dim">已准备</em>' : ''}</div>
    </div>`).join('')}
  </div>
</div>`;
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

  // ───────── #9 战斗动画：根据当前播放事件生成突进 / 受击抖动 / 飘字 / 法术爆发 HTML ─────────
  // 使用 fx-a / fx-b 双类名按步交替，确保连续两拍同类动画也能重新触发（增量重绘下属性不变不会重启动画）
  function unitFx(ev, pid, step) {
    if (!ev || pid == null || (ev.fp !== pid && ev.tp !== pid)) return { cls: '', html: '' };
    const par = step % 2 ? 'fx-a' : 'fx-b';
    if (ev.kind === 'unit' && ev.fp === pid && ev.tp !== pid) {
      const spell = /法术|吐息|火球|冰|雷|奥术/.test(ev.fn || '');
      return { cls: `u-lunge ${par}${spell ? ' spell-atk' : ''}`, html: `<i class="fx-slash ${par}">${spell ? '✦' : '⚔'}</i>` };
    }
    if (ev.kind === 'unit' && ev.tp === pid) {
      const spell = /法术|吐息|火球|冰|雷|奥术/.test(ev.fn || '');
      return { cls: `u-hit ${par}${spell ? ' spell-hit' : ''}`, html: `<span class="dmg-float ${par}">${spell ? '✦ ' : ''}-${ev.n}</span>` };
    }
    if (ev.kind === 'base' && ev.fp === pid && ev.tp !== pid) {
      return { cls: `u-lunge ${par}`, html: `<i class="fx-slash ${par}">🏰</i>` };
    }
    return { cls: '', html: '' };
  }
  function fieldFx(ev, step) {
    if (!ev || ev.kind !== 'base') return { cls: '', html: '' };
    const par = step % 2 ? 'fx-a' : 'fx-b';
    return { cls: `base-hit ${par}`, html: `<div class="base-float ${par}">🏰 -${ev.n}</div>` };
  }

  return {
    esc, cardHTML, indexCards, openChoiceDialog, flowPlan, flowFieldState, FLOW_MS, setHTML, morphify, setListHTML,
    publicResHTML, duelHistoryHTML, duelHistoryBtnHTML, openDuelHistory,
    battleChoiceHTML, setBattleChoiceHandler, unitFx, fieldFx,
  };
})();
