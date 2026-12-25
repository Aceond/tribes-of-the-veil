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
    const done = rel >= p.span - 1;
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

  return { esc, cardHTML, indexCards, openChoiceDialog, flowPlan, flowFieldState, FLOW_MS, setHTML, morphify, setListHTML };
})();
