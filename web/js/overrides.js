/* 种族纷争 · 占位图与卡牌编辑覆盖层
 * overrides.js 由 UI 写入（localStorage），这里只做读取与合并。
 */
window.CARD_OVERRIDES = {};
try {
  window.CARD_OVERRIDES = JSON.parse(localStorage.getItem('wowtribes.overrides') || '{}');
} catch (e) { window.CARD_OVERRIDES = {}; }

window.Art = {
  // 真实美术槽位：assets/cards/<id>.svg（由 tools/build-card-art.js 生成的 SVG 插画）；不存在时回落到程序化占位
  // 导入的自定义卡（card.custom）直接使用程序化占位图，不请求不存在的 svg
  url(card) {
    if (card && card.custom) return window.Art.placeholder(card);
    return 'assets/cards/' + card.id + '.svg';
  },

  placeholder(card) {
    const race = (window.RACES || []).find(r => r.id === card.race);
    const base = (race && race.color) || '#666';
    let h = 0;
    const s = card.id + card.name;
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360;
    const glyph = { minion: '⚔', spell: '✦', equip: '⛨' }[card.type] || '?';
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 180">
<defs>
<linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
<stop offset="0" stop-color="hsl(${h},45%,32%)"/>
<stop offset="1" stop-color="${base}"/>
</linearGradient>
</defs>
<rect width="240" height="180" fill="url(#g)"/>
<circle cx="120" cy="86" r="52" fill="rgba(0,0,0,.28)"/>
<text x="120" y="104" font-size="60" text-anchor="middle" fill="rgba(255,255,255,.85)">${glyph}</text>
</svg>`;
    return 'data:image/svg+xml;utf8,' + encodeURIComponent(svg);
  },
};
