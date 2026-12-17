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
  let ME = 0;                // 我的 pid
  let ONLINE = true;
  let sel = { minion: null, equip: null, spell: null };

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

  const TOKEN_KEY = 'wowtribes.playerToken';
  const cardHTML = (c, o) => window.CardView.cardHTML(c, Object.assign({ game: G }, o || {}));

  function act(type, args) {
    return Net.act(type, args).then(r => {
      if (r && r.ok === false && r.msg) toast(r.msg);
      return r || { ok: false };
    });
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

  // ───────── 顶栏 ─────────
  function renderTop() {
    if (!S) { $('#pTitle').textContent = '种族纷争'; $('#pStatus').textContent = ''; return; }
    const me = S.you || {};
    $('#pTitle').textContent = me.name || '种族纷争';
    const st = $('#pStatus');
    st.textContent = ONLINE ? `房间 ${S.code}` : '断线重连中…';
    st.className = ONLINE ? 'on' : 'off';
  }

  // ───────── 加入 ─────────
  function renderJoin(m) {
    m.innerHTML = `<div class="panel center">
  <h2 class="ptitle">种族纷争</h2>
  <p class="dim">输入名字和房间码，加入主持台开的房间</p>
  <div class="joinform">
    <input id="jName" placeholder="你的名字" maxlength="16" autocomplete="off">
    <input id="jCode" placeholder="房间码（主持台屏幕上那串，必填）" maxlength="8" autocomplete="off">
    <button class="btn primary big" id="jBtn">加入房间</button>
  </div>
  <div id="jMsg" class="dim"></div>
</div>`;
    const go = async () => {
      const name = $('#jName').value.trim();
      const code = $('#jCode').value.trim();
      if (!name) return ($('#jMsg').textContent = '先填名字');
      if (!code) return ($('#jMsg').textContent = '房间码也要填，问一下主持人');
      $('#jMsg').textContent = '连接中…';
      try {
        const r = await fetch('/api/join', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, code }),
        }).then(x => x.json());
        if (!r.ok) return ($('#jMsg').textContent = r.msg || '加入失败');
        try { localStorage.setItem(TOKEN_KEY, r.token); } catch (e) { }
        connect(r.token);
      } catch (e) {
        $('#jMsg').textContent = '连不上服务器，确认地址没打错、主机开着服务器';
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
    <h2>大厅</h2>
    <div class="roomcode">房间码 <b>${esc(S.code)}</b></div>
  </div>
  <div class="dim">你是 <b>${esc(me.name || '')}</b>，选一个种族：</div>
  <div class="racegrid big">
    ${races.map(r => `<button class="racebtn ${me.race === r.id ? 'on' : ''}" data-race="${r.id}" style="--rc:${r.color}">${esc(r.name)}</button>`).join('')}
  </div>
  ${me.race ? `<p class="raceDesc">${esc((allRaces.find(r => r.id === me.race) || {}).desc || '')}</p>` : ''}
  <h3>座位</h3>
  <div class="seatlist">
    ${S.seats.map(s => {
      const race = allRaces.find(r => r.id === s.race);
      return `<div class="seatrow ${s.pid === ME ? 'me' : ''}">
        <span class="sname">${esc(s.name)}${s.pid === ME ? '（你）' : ''}</span>
        <span class="prace" style="background:${race ? race.color : '#444'}">${race ? esc(race.name) : '未选族'}</span>
        <span class="snet ${s.online ? 'on' : 'off'}">${s.online ? '在线' : '离线'}</span>
      </div>`;
    }).join('')}
  </div>
  <div class="dim wait">${S.seats.every(s => s.race) ? '全员就绪，等主持台开始对局…' : '等所有人选好种族…'}</div>
</div>`;
    m.querySelectorAll('[data-race]').forEach(b => b.onclick = () => act('setSeat', { race: b.dataset.race }));
  }

  // ───────── 跑团 ─────────
  function renderAdventure(m) {
    const a = G.adventure;
    const ev = E.currentEvent(G, ME);
    if (!ev) { m.innerHTML = '<div class="panel center"><p class="dim">等待主持台…</p></div>'; return; }
    const mine = a.choices[ME];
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
  <div class="selrow">${a.revealed ? '已揭晓' : mine !== undefined ? '✔ 已暗置选择，等主持台揭晓' : '请选择一个选项'}</div>
  <div class="picktable">
    ${G.players.map(pl => {
      const r = a.revealed && a.results ? a.results[pl.id] : null;
      let txt;
      if (r) {
        if (r.skipped) txt = '未参与';
        else if (r.res || r.ref) txt = `${'ABCD'[r.optIdx]} ${esc(r.label || '')}：${esc(r.res || r.long || '')}${r.ref ? ' → ' + esc(r.ref) : ''}${r.bonus ? '（隐藏奖励：' + esc(r.bonus) + '）' : ''}`;
        else txt = `${'ABCD'[r.optIdx]} · ${r.applied.length ? r.applied.map(esc).join('，') : '无资源变化'}${r.long ? '。' + esc(r.long) : ''}${r.bonus ? ' 隐藏奖励：' + esc(r.bonus) : ''}`;
      } else {
        txt = a.chosen && a.chosen[pl.id] ? '✔ 已选择' : '<span class="dim">未选择</span>';
      }
      return `<div class="pickrow ${r && !r.skipped ? 'ok' : ''}"><b>${esc(pl.name)}${pl.id === ME ? '（你）' : ''}</b><span>${txt}</span></div>`;
    }).join('')}
  </div>
</div>`;
    m.querySelectorAll('.opt').forEach(b => b.onclick = () => act('choose', { optIdx: +b.dataset.i }));
  }

  // ───────── 备战 ─────────
  function renderPrep(m) {
    const p = G.players[ME];
    const cost = E.drawCost(G, p);
    const blocked = p.discardNeed > 0;
    const pending = p.pendingCard || null;
    const locked = blocked || !!pending;
    const evDraws = ((G.prep && G.prep.eventDraws) || {})[ME] || [];
    m.innerHTML = `<div class="panel">
  <div class="prephead">
    <h2>备战</h2>
    <div class="res">🪙 ${p.gold}　🏰 ${p.hp}${p.tech ? `　⚙ 科技 ${p.tech}` : ''}${p.freeDraws ? `　<span class="free">免费抽卡 ×${p.freeDraws}</span>` : ''}</div>
  </div>
  ${evDraws.length ? `<div class="eventdraws">跑团抽到的卡：${evDraws.map(d => `<b>${esc(d.name)}</b>`).join('、')}</div>` : ''}
  ${blocked ? `<div class="discardwarn">事件抽卡后随从超出 ${E.MINION_CAP} 格上限：请丢弃多余的随从（还需腾出 <b>${p.discardNeed}</b> 格）。多余的随从不能折算金币。</div>` : ''}
  ${pending ? `<div class="discardwarn">抽到随从「${esc(pending.name)}」，但随从格已满 ${E.MINION_CAP} 格：请选择要用它替换掉的随从（先抽卡、再替换）。
    <div class="pendcard">${cardHTML(window.CARD_BY_ID[pending.cardId], { inst: pending, pid: ME })}</div>
    <div class="replrow">${p.minions.map(mn => `<button class="btn sm" data-replace="${mn.uid}">替换「${esc(mn.name)}」</button>`).join('')}</div>
  </div>` : ''}
  <div class="drawbar">
    <span class="lbl">抽卡（每次 ${cost} 金）</span>
    <button class="btn primary" data-pool="minion" ${locked ? 'disabled' : ''}>种族随从</button>
    <button class="btn primary" data-pool="neutral" ${locked ? 'disabled' : ''}>中立随从</button>
    <button class="btn primary" data-pool="equip" ${locked ? 'disabled' : ''}>装备</button>
    <button class="btn primary" data-pool="spell" ${locked ? 'disabled' : ''}>法术</button>
    <span class="hint">保底 ${p.pity}/9</span>
    ${E.minionSlotCount(p.minions) >= E.MINION_CAP
      ? `<span class="hint warn">随从已满 ${E.MINION_CAP} 张：抽到随从后再选替换目标</span>`
      : `<span class="hint">随从 ${E.minionSlotCount(p.minions)}/${E.MINION_CAP}</span>`}
  </div>
  <h3>随从（${p.minions.length} 张 · 占 ${E.minionSlotCount(p.minions)}/${E.MINION_CAP} 格）<small>每名随从只能升级一次；传说 / 神话升级时额外强化技能</small></h3>
  <div class="grid">
    ${p.minions.map(mn => {
      const uc = E.upgradeCost(mn);
      const skill = E.isSkillRarity(mn);
      return `<div class="slot">
        ${cardHTML(window.CARD_BY_ID[mn.cardId], { inst: mn, pid: ME, sel: sel.minion === mn.uid })}
        <div class="acts">
          ${locked ? '' : `<button class="btn sm ${skill ? 'gold' : ''}" data-up="${mn.uid}" ${uc === null ? 'disabled' : ''}>${uc === null ? '已升级' : `${skill ? '强化技能 ' : '升级 '}${uc} 金`}</button>
          <button class="btn sm danger" data-sell="${mn.uid}">出售</button>`}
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
    <button class="btn ${p.ready ? '' : 'primary'} big" id="btnReady" ${locked ? 'disabled' : ''}>${p.ready ? '✔ 已标记完毕（点此取消）' : '备战完毕'}</button>
  </div>
  <div class="dim wait">标记完毕后等主持台进入决斗。</div>
</div>`;

    m.querySelectorAll('[data-pool]').forEach(b => b.onclick = () => {
      act('draw', { pool: b.dataset.pool });
    });
    m.querySelectorAll('[data-replace]').forEach(b => b.onclick = () => {
      sel.minion = null; sel.equip = null;
      act('replace', { uid: b.dataset.replace });
    });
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

  // ───────── 决斗 ─────────
  function renderDuel(m) {
    const d = G.duel;
    const p = G.players[ME];
    const duelKey = d.round + '-' + d.sub;
    if (!d.revealed) {
      revealStep = 0; revealKey = duelKey;
      if (revealTimer) { clearInterval(revealTimer); revealTimer = null; }
    } else {
      if (revealKey !== duelKey) { revealKey = duelKey; revealStep = 0; }
      if (!revealTimer && revealStep < d.fields.length) {
        revealTimer = setInterval(() => {
          revealStep++;
          if (revealStep >= d.fields.length) { clearInterval(revealTimer); revealTimer = null; }
          if (G && G.duel && G.duel.revealed) render();
        }, 650);
      }
    }
    const revealOrder = d.fields.map(f => f.id).slice().sort();
    if (!p.alive) {
      m.innerHTML = `<div class="panel center"><h2>你的基地被摧毁了</h2><p class="dim">观战中…</p></div>`;
      return;
    }
    const myFields = E.fieldsOf(G, ME);
    const sudden = d.round >= G.cfg.suddenFrom ? (d.round - G.cfg.suddenFrom + 1) * (G.cfg.suddenStep || 1) : 0;
    m.innerHTML = `<div class="panel">
  <div class="duelhead">
    <h2>大回合 ${d.round} · 小回合 ${d.sub}/${G.cfg.subRounds}</h2>
    <div class="res">🪙 ${p.gold}　🏰 ${p.hp}${p.tech ? `　⚙ 科技 ${p.tech}` : ''}</div>
  </div>
  ${sudden ? `<div class="howto sudden">⚡ 决胜期：全体随从攻击力 +${sudden}；平局战场双方基地各 -1</div>` : ''}
  <div class="howto">① 先在下方点选随从　② 再点上方你的战场槽位派遣　③ 撤回：点已派遣的槽位。法术同理（每战场至多 1 个）。</div>
  <div class="fields">
    ${myFields.map(f => {
      const fIdx = revealOrder.indexOf(f.id);
      const shown = d.revealed && revealStep > fIdx;
      const res = shown && d.results ? d.results.find(r => r.field === f.id) : null;
      return `<div class="field ${f.melee ? 'melee' : ''}">
        <div class="fid">战场 ${f.id}${f.melee ? ' · 混战' : ''}</div>
        <div class="slots">
          ${f.players.filter(pid => G.players[pid].alive).map(pid => {
            const pl = G.players[pid];
            const pk = (d.picks[f.id] || {})[pid] || {};
            const mine = pid === ME;
            const mn = pk.minion ? pl.minions.find(x => x.uid === pk.minion) : null;
            const sp = pk.spell ? pl.spells.find(x => x.uid === pk.spell) : null;
            const r = res && res.units ? res.units[pid] : null;
            let inner;
            if (d.revealed) {
              if (!shown) inner = '<div class="hidden">结算中…</div>';
              else if (r) inner = `<div class="rv ${r.dead ? 'dead' : ''}"><b>${esc(r.name)}</b><span>${r.dead ? '阵亡' : '存活 ' + r.hp}</span></div>`;
              else inner = '<div class="rv none">未派遣</div>';
              if (shown && pk.spell && sp) inner += `<div class="rvsp">✦ ${esc(sp.name)}</div>`;
            } else if (mine) {
              // 自己派出的暗置牌：别人看不到，但自己要看到放的是哪张随从 / 法术
              const bits = [];
              if (mn) bits.push(`<div class="placed"><span class="pico">⚔</span><b>${esc(mn.name)}</b><span class="pstat">${mn.atk}/${mn.hp}</span></div>`);
              if (sp) bits.push(`<div class="placed sp"><span class="pico">✦</span><b>${esc(sp.name)}</b><span class="pstat">速 ${sp.speed}</span></div>`);
              inner = bits.length ? bits.join('') : '<div class="empty">点击派遣</div>';
            } else {
              // 别人派没派、派了什么，揭晓前一律不可见
              inner = '<div class="hidden">暗置中</div>';
            }
            return `<div class="fslot ${mine ? 'mine' : ''} ${mine && (pk.minion || pk.spell) ? 'filled' : ''}" data-fid="${f.id}" data-pid="${pid}">
              <div class="who">${esc(pl.name)}${mine ? '（你）' : ''}</div>${inner}
            </div>`;
          }).join('')}
        </div>
        ${res ? `<div class="fres ${res.winner != null ? 'win' : 'draw'}">${esc(E.fieldResultText(G, res))}</div>` : ''}
        ${res && E.fieldDamageLines(G, res).length ? `<div class="fdmg">${E.fieldDamageLines(G, res).map(t => `<div class="fdmgline">${esc(t)}</div>`).join('')}</div>` : ''}
      </div>`;
    }).join('')}
  </div>
  <h3>待命随从 <small>${E.minionSlotCount(p.minions)}/${E.MINION_CAP} 张；冷却中的置灰，同一小回合不可重复派遣</small></h3>
  <div class="tray">
    ${p.minions.map(mn => {
      const usable = E.minionUsable(G, ME, mn);
      return `<div class="tslot ${usable ? '' : 'cooling'}">${cardHTML(window.CARD_BY_ID[mn.cardId], { inst: mn, pid: ME, sel: sel.minion === mn.uid, cls: usable ? '' : 'cooling' })}</div>`;
    }).join('')}
  </div>
  ${d.revealed ? '' : `<div class="drawbar">
    <span class="lbl">装备（每名角色 1 件，特殊可多带；场上 / 场下揭晓前都能装）</span>
    ${p.equips.length
      ? p.equips.map(e => `<button class="btn sm eqbtn ${sel.equip === e.uid ? 'primary' : ''}" data-eq="${e.uid}" title="${esc(e.text || '')}"><b>${esc(e.name)}</b><small>${esc(e.text || '无效果说明')}</small></button>`).join('')
      : '<span class="dim">没有装备</span>'}
    ${sel.equip ? `<span class="hint ok">已选装备 → 点下方随从装上<button class="btn sm" data-eq="none">取消</button></span>` : '<span class="hint">先点装备，再点随从</span>'}
  </div>`}
  ${d.revealed ? '' : synthBar(p)}
  <h3>法术 <small>本大回合用过即锁定，大回合结束后刷新；同战场按速度从低到高结算</small></h3>
  <div class="tray small">
    ${p.spells.map(s => { const ready = s.cdRound !== G.duel.round; return `<div class="tslot ${ready ? '' : 'cooling'}">${cardHTML(window.CARD_BY_ID[s.cardId], { inst: s, pid: ME, sel: sel.spell === s.uid, cls: ready ? '' : 'cooling' })}</div>`; }).join('') || '<div class="dim">没有法术</div>'}
  </div>
  ${d.revealed ? '' : (p.pendingCard ? `<div class="discardwarn">抽到随从「${esc(p.pendingCard.name)}」，但随从格已满 ${E.MINION_CAP} 格：请选择要用它替换掉的随从（先抽卡、再替换）。
    <div class="pendcard">${cardHTML(window.CARD_BY_ID[p.pendingCard.cardId], { inst: p.pendingCard, pid: ME })}</div>
    <div class="replrow">${p.minions.map(mn => `<button class="btn sm" data-replace="${mn.uid}">替换「${esc(mn.name)}」</button>`).join('')}</div>
  </div>` : '')}
  ${d.revealed ? '' : `<div class="drawbar">
    <span class="lbl">决斗中抽卡（每次 ${E.drawCost(G, p)} 金）</span>
    <button class="btn primary" data-dd="minion" ${p.pendingCard ? 'disabled' : ''}>种族随从</button>
    <button class="btn primary" data-dd="neutral" ${p.pendingCard ? 'disabled' : ''}>中立随从</button>
    <button class="btn primary" data-dd="equip" ${p.pendingCard ? 'disabled' : ''}>装备</button>
    <button class="btn primary" data-dd="spell" ${p.pendingCard ? 'disabled' : ''}>法术</button>
    ${E.minionSlotCount(p.minions) >= E.MINION_CAP
      ? `<span class="hint warn">随从已满 ${E.MINION_CAP} 张：抽到随从后再选替换目标</span>`
      : `<span class="hint">随从 ${E.minionSlotCount(p.minions)}/${E.MINION_CAP}</span>`}
  </div>`}
  ${d.revealed ? '' : `<div class="drawbar">
    <span class="lbl">升级随从（每名限一次）</span>
    ${p.minions.filter(mn => E.upgradeCost(mn) !== null).length
      ? p.minions.filter(mn => E.upgradeCost(mn) !== null).map(mn =>
          `<button class="btn sm ${E.isSkillRarity(mn) ? 'gold' : ''}" data-up="${mn.uid}">${E.isSkillRarity(mn) ? '强化' : '升级'}「${esc(mn.name)}」${E.upgradeCost(mn)}金</button>`).join('')
      : `<span class="dim">没有可升级的随从</span>`}
  </div>`}
  <div class="dim wait">${d.revealed ? '本小回合已结算，等主持台推进。' : '全员派遣后由主持台揭晓结算。'}</div>
</div>`;

    m.querySelectorAll('[data-syn]').forEach(b => b.onclick = () => {
      act('combine', { type: b.dataset.syn });
    });
    m.querySelectorAll('[data-eq]').forEach(b => b.onclick = () => {
      const u = b.dataset.eq;
      if (u === 'none' || sel.equip === u) sel.equip = null;
      else { sel.equip = u; sel.minion = null; sel.spell = null; }
      render();
    });
    m.querySelectorAll('[data-dd]').forEach(b => b.onclick = () => {
      act('draw', { pool: b.dataset.dd });
    });
    m.querySelectorAll('[data-replace]').forEach(b => b.onclick = () => {
      sel.minion = null; sel.equip = null;
      act('replace', { uid: b.dataset.replace });
    });
    m.querySelectorAll('[data-up]').forEach(b => b.onclick = e => {
      e.stopPropagation();
      act('upgrade', { uid: b.dataset.up });
    });
    m.querySelectorAll('.tray:not(.small) .card').forEach(el => el.onclick = () => {
      const mn = p.minions.find(x => x.uid === el.dataset.uid);
      if (!mn) return;
      if (sel.equip) {
        const eqUid = sel.equip; sel.equip = null;
        act('equip', { equipUid: eqUid, minionUid: mn.uid });
        return;
      }
      if (!E.minionUsable(G, ME, mn)) return toast('该随从冷却中');
      sel.minion = sel.minion === mn.uid ? null : mn.uid; sel.spell = null; render();
    });
    m.querySelectorAll('.tray.small .card').forEach(el => el.onclick = () => {
      const sp = p.spells.find(x => x.uid === el.dataset.uid);
      if (!sp) return;
      if (sp.active) return alert('该持续性法术正在生效中，被否决后才能重新释放');
      if (sp.cdRound === G.duel.round) return alert('该法术本大回合已用过，大回合结束后刷新');
      sel.spell = sel.spell === sp.uid ? null : sp.uid; sel.minion = null; sel.equip = null; render();
    });
    m.querySelectorAll('.fslot.mine').forEach(el => el.onclick = () => {
      const fid = el.dataset.fid;
      if (d.revealed) return;
      const pk = (d.picks[fid] || {})[ME] || {};
      if (sel.minion) {
        const uidv = sel.minion; sel.minion = null;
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
      if (pk.minion || pk.spell) {
        act('assign', { fieldId: fid, minionUid: null });
        act('cast', { fieldId: fid, spellUid: null });
      } else {
        toast('先在下方点选一个随从或法术，再点这个槽位');
      }
    });
  }

  // ───────── 结束 ─────────
  function renderOver(m) {
    const w = G.winner != null ? G.players[G.winner] : null;
    m.innerHTML = `<div class="panel center">
  <h2 class="winner">${w ? (w.id === ME ? '你赢了！' : esc(w.name) + ' 获胜') : '平局'}</h2>
  <p>共进行 ${G.duel ? G.duel.round : 0} 个大回合。</p>
  <p class="dim">等主持台开下一局。</p>
</div>`;
  }

  // ───────── 渲染 ─────────
  function renderLog() {
    $('#pLog').innerHTML = G ? G.log.slice(-60).reverse().map(l => `<div class="lline">${l}</div>`).join('') : '';
  }

  function render() {
    renderTop();
    renderLog();
    const m = $('#pMain');
    if (!S) return renderJoin(m);
    if (S.inLobby || !G) return renderLobby(m);
    if (G.phase === 'adventure') return renderAdventure(m);
    if (G.phase === 'prep') return renderPrep(m);
    if (G.phase === 'duel') return renderDuel(m);
    if (G.phase === 'over') return renderOver(m);
    m.innerHTML = '<div class="panel center"><p class="dim">等待中…</p></div>';
  }

  function connect(token) {
    Net.connect(token, {
      onState: s => {
        if (!s || !s.you || s.you.role !== 'player') { return; }
        S = s;
        ME = s.you.pid;
        G = s.game || null;
        if (G && !G.players[ME]) { S = null; G = null; }
        render();
      },
      onStatus: ok => { ONLINE = ok; renderTop(); },
    });
  }

  async function init() {
    window.CardView.indexCards();
    E.applyOverrides();
    const lg = $('#btnPGate');
    if (lg) lg.onclick = () => { location.hash = 'gate'; location.reload(); };
    let token = null;
    try { token = localStorage.getItem(TOKEN_KEY); } catch (e) { }
    if (token) {
      const st = await Net.get('/api/state');
      if (st && st.you && st.you.role === 'player') { connect(token); return; }
      try { localStorage.removeItem(TOKEN_KEY); } catch (e) { }
    }
    render();
  }

  // 由 boot.js 决定何时启动（仅联机玩家端）
  window.Player = { init };
})();
