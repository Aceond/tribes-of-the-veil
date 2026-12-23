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

  return { esc, cardHTML, indexCards };
})();
