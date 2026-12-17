// tools/build-card-art.js
// 给全部 1760 张卡牌生成手写风格的 SVG 插画 → web/assets/cards/<id>.svg
// 画风：暗底渐变 + 阵营色调 + 剪影主体 + 单侧轮廓光 + 粒子；按 种族 × 类型 × 稀有度 × 卡名种子 变化
// 用法：node tools/build-card-art.js
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'web', 'assets', 'cards');
const CARDS = JSON.parse(fs.readFileSync(path.join(ROOT, 'web', 'data', 'cards.json'), 'utf8'));

// ───────── 工具 ─────────
const f1 = n => Math.round(n * 10) / 10;
const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function hashStr(s) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function makeRng(seed) {
  let a = (seed || 1) >>> 0;
  return function () {
    a += 0x6D2B79F5;
    let t = a;
    t = Math.imul(t ^ t >>> 15, t | 1);
    t ^= t + Math.imul(t ^ t >>> 7, t | 61);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
const pick = (rng, arr) => arr[Math.floor(rng() * arr.length) % arr.length];

// ───────── 种族配色 ─────────
const PAL = {
  orc: { sky: ['#180b10', '#5c1d17', '#d3672a'], accent: '#ff9c3c', rim: '#ffb057', gnd: '#080505', gnd2: '#2c1411', ink: '#0b0707' },
  human: { sky: ['#081120', '#15345e', '#2b5b93'], accent: '#ffd465', rim: '#ffe9ae', gnd: '#0a1a30', gnd2: '#173459', ink: '#0a1626' },
  undead: { sky: ['#0b0818', '#221338', '#2b3d2a'], accent: '#8dff7a', rim: '#6be05a', gnd: '#0a0d0a', gnd2: '#182418', ink: '#070b0c' },
  elf: { sky: ['#050d1c', '#0f2b4c', '#1c5a60'], accent: '#dff5e2', rim: '#9fe3c4', gnd: '#05121c', gnd2: '#0a1c2a', ink: '#04101a' },
  naga: { sky: ['#04121c', '#0b3145', '#17708a'], accent: '#6ff0e0', rim: '#a8fff2', gnd: '#041018', gnd2: '#0b2a3c', ink: '#04111a' },
  dragon: { sky: ['#05151c', '#0f3f46', '#b96a32'], accent: '#ffc46a', rim: '#ffcf87', gnd: '#06080b', gnd2: '#1c232b', ink: '#120c0d' },
  demon: { sky: ['#120616', '#3a1140', '#7d2a8c'], accent: '#ff7a5c', rim: '#ffb02e', gnd: '#0c0510', gnd2: '#2a0f30', ink: '#0d0611' },
  troll: { sky: ['#07140d', '#123b26', '#1f7a52'], accent: '#b6ff8a', rim: '#7dff9a', gnd: '#06100a', gnd2: '#123020', ink: '#06100b' },
  dwarf: { sky: ['#150b07', '#3d1d0e', '#a0522d'], accent: '#ffb347', rim: '#ffd27a', gnd: '#0e0705', gnd2: '#2a140b', ink: '#0d0806' },
  elemental: { sky: ['#081226', '#1e3a6e', '#4a6fa5'], accent: '#8fd4ff', rim: '#bfe7ff', gnd: '#070c18', gnd2: '#16233d', ink: '#081120' },
  neutral: { sky: ['#171208', '#3a2c17', '#8a6a3a'], accent: '#ffd98a', rim: '#f2d8a0', gnd: '#100c07', gnd2: '#2a2012', ink: '#120d07' },
};

// ───────── 公共碎片 ─────────
function defs(u, p) {
  return `<defs>
<linearGradient id="${u}s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${p.sky[0]}"/><stop offset=".56" stop-color="${p.sky[1]}"/><stop offset="1" stop-color="${p.sky[2]}"/></linearGradient>
<linearGradient id="${u}g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${p.gnd2}"/><stop offset="1" stop-color="${p.gnd}"/></linearGradient>
<radialGradient id="${u}a" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#fff2cf"/><stop offset=".38" stop-color="${p.accent}" stop-opacity=".9"/><stop offset="1" stop-color="${p.accent}" stop-opacity="0"/></radialGradient>
<radialGradient id="${u}w" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#ffffff"/><stop offset=".35" stop-color="${p.rim}" stop-opacity=".85"/><stop offset="1" stop-color="${p.rim}" stop-opacity="0"/></radialGradient>
<linearGradient id="${u}st" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f3f6fd"/><stop offset=".5" stop-color="#a8b6cc"/><stop offset="1" stop-color="#4c5a72"/></linearGradient>
<linearGradient id="${u}mt" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#e8d7b7"/><stop offset=".55" stop-color="#9a7b4d"/><stop offset="1" stop-color="#3e2d17"/></linearGradient>
</defs>`;
}
function motes(rng, color, n, yMin, yMax) {
  let s = '';
  for (let i = 0; i < n; i++) {
    s += `<circle cx="${f1(12 + rng() * 316)}" cy="${f1(yMin + rng() * (yMax - yMin))}" r="${f1(0.8 + rng() * 1.3)}" fill="${color}" opacity="${f1(0.35 + rng() * 0.5)}"/>`;
  }
  return `<g>${s}</g>`;
}
function rays(cx, cy, color, n, rng, op) {
  let s = '';
  for (let i = 0; i < n; i++) {
    const a = rng() * Math.PI * 2, w = 0.05 + rng() * 0.07, r = 260;
    const a2 = a + w, a3 = a - w;
    s += `<polygon points="${cx},${cy} ${f1(cx + Math.cos(a2) * r)},${f1(cy + Math.sin(a2) * r)} ${f1(cx + Math.cos(a3) * r)},${f1(cy + Math.sin(a3) * r)}" fill="${color}"/>`;
  }
  return `<g opacity="${op == null ? 0.16 : op}">${s}</g>`;
}
function seal(c) {
  const ch = esc((c.name || '?').trim().slice(0, 1));
  return `<g transform="translate(304 12)"><rect width="26" height="26" rx="5" fill="#8f2418" stroke="#f4c36a" stroke-width="1.2" opacity=".92"/><text x="13" y="19.5" font-size="17" text-anchor="middle" fill="#ffe9c4" font-family="KaiTi,STKaiti,serif" font-weight="700">${ch}</text></g>`;
}
// 稀有度背景光环（史诗以上更亮，传说/神话带日蚀环）
function rarityFx(tier, p, u, rng) {
  if (tier <= 0) return '';
  if (tier === 1) return `<circle cx="170" cy="100" r="122" fill="none" stroke="${p.accent}" stroke-width="1" opacity=".25"/>`;
  const extra = tier >= 4 ? `<circle cx="170" cy="96" r="70" fill="none" stroke="#ff5d6c" stroke-width="3" opacity=".45"/><circle cx="170" cy="96" r="60" fill="none" stroke="${p.rim}" stroke-width="1.2" opacity=".6"/>` : '';
  const crown = tier >= 3 ? `<g fill="${p.rim}" opacity=".8"><path d="M140 34 L148 22 L156 34 L164 18 L172 34 L180 18 L188 34 L196 22 L204 34 Z"/></g>` : '';
  return `${extra}${crown}<g opacity="${tier >= 3 ? 0.35 : 0.22}">${rays(170, 96, p.accent, 10, rng)}</g>`;
}

// ───────── 武器 / 物件（剪影风，带轮廓光） ─────────
function weapon(kind, p, x, y, sc, rot) {
  const ink = p.ink, rim = p.accent;
  const g = (body) => `<g transform="translate(${x} ${y}) rotate(${rot || 0}) scale(${sc || 1})">${body}</g>`;
  switch (kind) {
    case 'axe': return g(`<path d="M-4 18 L6 -112 L15 -112 L5 18 Z" fill="${ink}"/><path d="M8 -108 Q46 -120 54 -88 Q40 -68 9 -78 Z" fill="${ink}" stroke="${rim}" stroke-width="2"/><path d="M18 -100 Q38 -102 43 -86" fill="none" stroke="${rim}" stroke-width="1.4" opacity=".7"/>`);
    case 'sword': return g(`<rect x="-4" y="-118" width="9" height="128" rx="2" fill="${ink}"/><rect x="-2" y="-112" width="2.6" height="116" fill="${rim}" opacity=".75"/><rect x="-19" y="8" width="39" height="8" rx="3" fill="${ink}" stroke="${rim}" stroke-width="1.2"/><rect x="-3" y="16" width="7" height="24" rx="2" fill="${ink}"/>`);
    case 'greatsword': return g(`<path d="M-6 -136 L6 -136 L8 -14 L0 2 L-8 -14 Z" fill="${ink}"/><rect x="-24" y="-16" width="48" height="9" rx="3" fill="${ink}" stroke="${rim}" stroke-width="1.2"/><rect x="-4" y="-7" width="8" height="30" rx="2" fill="${ink}"/><circle cx="0" cy="26" r="5" fill="${ink}" stroke="${rim}" stroke-width="1"/>`);
    case 'spear': return g(`<rect x="-2.5" y="-150" width="5" height="176" rx="2" fill="${ink}"/><path d="M0 -172 L9 -146 L0 -136 L-9 -146 Z" fill="${ink}" stroke="${rim}" stroke-width="1.6"/>`);
    case 'staff': return g(`<rect x="-3" y="-104" width="6" height="126" rx="2" fill="${ink}"/><circle cx="0" cy="-116" r="22" fill="${p.accent}" opacity=".16"/><circle cx="0" cy="-116" r="9" fill="${ink}" stroke="${rim}" stroke-width="2"/><circle cx="0" cy="-116" r="3.4" fill="${rim}"/>`);
    case 'hammer': return g(`<rect x="-3.5" y="-92" width="7" height="114" rx="2" fill="${ink}"/><rect x="-26" y="-118" width="52" height="32" rx="5" fill="${ink}" stroke="${rim}" stroke-width="1.6"/><path d="M-20 -110 H20" stroke="${rim}" stroke-width="1.2" opacity=".55"/>`);
    case 'trident': return g(`<rect x="-2.5" y="-132" width="5" height="156" rx="2" fill="${ink}"/><path d="M-16 -128 L-16 -154 L-9 -140 L-3 -158 L0 -136 L3 -158 L9 -140 L16 -154 L16 -128 Z" fill="${ink}" stroke="${rim}" stroke-width="1.4"/>`);
    case 'club': return g(`<path d="M-4 16 L4 -70 L-10 -112 Q0 -126 12 -112 L6 -70 L7 16 Z" fill="${ink}" stroke="${rim}" stroke-width="1.4"/>`);
    default: return g(`<rect x="-3" y="-110" width="6" height="130" rx="2" fill="${ink}"/>`);
  }
}

// ───────── 种族背景 ─────────
const backdrop = {
  orc(rng, p, u) {
    const sx = f1(130 + rng() * 80);
    let mt = `M0 140 L38 ${f1(98 + rng() * 12)} L70 128 L108 ${f1(86 + rng() * 10)} L148 132 L188 ${f1(102 + rng() * 8)} L230 136 L268 ${f1(108 + rng() * 8)} L304 134 L340 ${f1(104 + rng() * 8)} L340 164 L0 164Z`;
    const flagX = [52, 288];
    return `<rect width="340" height="200" fill="url(#${u}s)"/><circle cx="${sx}" cy="116" r="66" fill="url(#${u}a)"/><circle cx="${sx}" cy="116" r="34" fill="#ffd37e" opacity=".92"/><path d="${mt}" fill="#2c1613" opacity=".9"/>` +
      flagX.map((x, i) => `<g fill="#6d1a14" transform="translate(${x} ${i ? 56 : 62})"><path d="M0 0 L4 90 L8 90 L4 -4 Z"/><path d="M-10 2 L22 6 L15 28 L4 21 L-7 32 Z" fill="#a8221a"/></g>`).join('') +
      `<path d="M0 152 Q82 136 170 148 T340 142 L340 200 L0 200Z" fill="url(#${u}g)"/>`;
  },
  human(rng, p, u) {
    const rx = f1(120 + rng() * 100);
    return `<rect width="340" height="200" fill="url(#${u}s)"/>${rays(rx, 70, p.accent, 14, rng, 0.16)}<g fill="#0a1a30" opacity=".88"><path d="M0 200 L0 70 Q30 40 60 70 L60 200 Z"/><path d="M340 200 L340 70 Q310 40 280 70 L280 200 Z"/><path d="M46 200 L46 86 Q60 74 74 86 L74 200 Z" fill="#0d2138"/><path d="M266 200 L266 86 Q280 74 294 86 L294 200 Z" fill="#0d2138"/></g><circle cx="${rx}" cy="88" r="66" fill="url(#${u}a)"/><circle cx="${rx}" cy="90" r="38" fill="none" stroke="#ffe29b" stroke-width="2" opacity=".7"/><path d="M0 176 Q90 162 170 172 T340 166 L340 200 L0 200Z" fill="url(#${u}g)"/>`;
  },
  undead(rng, p, u) {
    const mx = f1(220 + rng() * 60);
    return `<rect width="340" height="200" fill="url(#${u}s)"/><circle cx="${mx}" cy="58" r="46" fill="#cfe6c0" opacity=".16"/><circle cx="${mx}" cy="58" r="32" fill="#cfe6c0" opacity=".82"/><g fill="#a8c39a" opacity=".35"><circle cx="${mx - 9}" cy="50" r="5"/><circle cx="${mx + 10}" cy="66" r="3.6"/><circle cx="${mx + 6}" cy="46" r="2.6"/></g><g fill="none" stroke="#070a08" stroke-linecap="round"><path d="M44 200 L48 130 L34 96 M48 150 L72 118 M48 158 L24 140 M36 98 L20 78 M34 96 L46 74 M72 118 L84 96" stroke-width="7"/><path d="M306 200 L302 146 L318 112 M302 162 L282 136 M318 112 L334 96 M318 112 L306 92" stroke-width="6"/></g><g fill="#10150f"><path d="M86 200 L86 174 Q86 160 98 160 Q110 160 110 174 L110 200 Z"/><path d="M122 200 L122 180 Q122 170 130 170 Q138 170 138 180 L138 200 Z"/><path d="M232 200 L232 178 Q232 168 241 168 Q250 168 250 178 L250 200 Z"/></g><path d="M0 168 Q80 154 170 166 T340 160 L340 200 L0 200Z" fill="#0a0d0a"/><rect y="152" width="340" height="48" fill="${p.accent}" opacity=".1"/>`;
  },
  elf(rng, p, u) {
    const mx = f1(140 + rng() * 60);
    return `<rect width="340" height="200" fill="url(#${u}s)"/><circle cx="${mx}" cy="86" r="76" fill="url(#${u}a)" opacity=".5"/><circle cx="${mx}" cy="86" r="44" fill="#eef9ea" opacity=".94"/><g fill="#a9c9b4" opacity=".32"><circle cx="${mx - 12}" cy="72" r="6.5"/><circle cx="${mx + 14}" cy="98" r="4.5"/><circle cx="${mx + 10}" cy="68" r="3.5"/><circle cx="${mx - 15}" cy="98" r="2.8"/></g><g fill="#061521"><path d="M0 200 L0 130 L16 104 L30 132 L44 92 L58 134 L72 112 L86 200 Z"/><path d="M254 200 L270 118 L284 140 L298 96 L312 134 L326 106 L340 138 L340 200 Z"/><path d="M92 200 L100 152 L112 168 L122 146 L134 200 Z" opacity=".9"/><path d="M206 200 L216 148 L228 168 L238 142 L250 200 Z" opacity=".9"/></g><path d="M0 182 Q80 168 170 178 T340 172 L340 200 L0 200Z" fill="url(#${u}g)"/>`;
  },
  naga(rng, p, u) {
    const mx = f1(230 + rng() * 60);
    const wave = (y, c, o) => `<path d="M0 ${y} Q45 ${y - 12} 90 ${y} T180 ${y} T270 ${y} T360 ${y} L340 200 L0 200 Z" fill="${c}" opacity="${o}"/>` +
      `<path d="M0 ${y} Q45 ${y - 12} 90 ${y} T180 ${y} T270 ${y} T360 ${y}" fill="none" stroke="${p.rim}" stroke-width="1.2" opacity=".35"/>`;
    return `<rect width="340" height="200" fill="url(#${u}s)"/><circle cx="${mx}" cy="56" r="52" fill="url(#${u}a)" opacity=".8"/><circle cx="${mx}" cy="56" r="24" fill="#d9fff6" opacity=".8"/><path d="M0 128 L0 200 L340 200 L340 128 Q300 112 260 128 T180 128 T100 128 T0 128Z" fill="#062430" opacity=".75"/>` +
      wave(146, '#0a3a4d', 0.7) + wave(164, '#0d4d63', 0.8) + `<g fill="none" stroke="${p.accent}" stroke-width="1.4" opacity=".5"><path d="M28 170 Q50 146 64 170 Q78 146 92 170"/><path d="M250 178 Q272 154 286 178 Q300 154 314 178"/></g><g fill="${p.accent}" opacity=".55"><circle cx="110" cy="132" r="2.2"/><circle cx="126" cy="118" r="1.4"/><circle cx="96" cy="108" r="1.2"/></g><path d="M0 186 Q90 176 170 184 T340 180 L340 200 L0 200Z" fill="url(#${u}g)"/>`;
  },
  dragon(rng, p, u) {
    const sx = f1(150 + rng() * 50);
    return `<rect width="340" height="200" fill="url(#${u}s)"/><circle cx="${sx}" cy="112" r="70" fill="url(#${u}a)"/><circle cx="${sx}" cy="112" r="32" fill="#ffe7b0" opacity=".95"/><g fill="#0c2a30" opacity=".75"><path d="M0 78 Q60 66 110 80 T220 76 T340 82 L340 92 L0 90 Z"/><path d="M0 100 Q80 90 150 102 T340 98 L340 106 L0 108 Z" opacity=".7"/></g><g fill="#0d1116"><path d="M0 200 L0 156 L46 120 L86 150 L128 116 L176 154 L224 126 L268 152 L306 124 L340 150 L340 200 Z"/></g>`;
  },
  demon(rng, p, u) {
    const cx = f1(140 + rng() * 60);
    return `<rect width="340" height="200" fill="url(#${u}s)"/><circle cx="${cx}" cy="92" r="58" fill="url(#${u}a)" opacity=".9"/><circle cx="${cx}" cy="92" r="30" fill="#1a0a20" stroke="${p.rim}" stroke-width="2"/><g fill="#0d0611"><path d="M0 200 L0 148 L36 122 L58 146 L88 128 L112 152 L130 138 L150 158 L170 140 L192 160 L214 136 L244 154 L276 128 L304 148 L340 132 L340 200 Z"/></g><g fill="${p.accent}" opacity=".55"><path d="M40 200 Q34 164 52 142 Q56 168 48 200 Z"/><path d="M300 200 Q308 160 288 140 Q284 170 292 200 Z"/></g>${motes(rng, p.accent, 8, 100, 190)}`;
  },
  troll(rng, p, u) {
    return `<rect width="340" height="200" fill="url(#${u}s)"/><circle cx="${f1(150 + rng() * 40)}" cy="84" r="72" fill="url(#${u}a)" opacity=".7"/><g fill="#06140d"><path d="M0 200 L0 96 L26 112 L40 70 L62 110 L84 88 L108 140 L126 200 Z"/><path d="M340 200 L340 92 L316 110 L302 66 L280 108 L258 86 L236 140 L218 200 Z"/></g><g fill="#0a2216"><path d="M0 200 L0 160 Q40 140 84 156 L104 200 Z"/><path d="M340 200 L340 158 Q300 138 256 154 L236 200 Z"/></g><g fill="#0e2c1c"><path d="M60 200 L66 138 L78 200 Z"/><path d="M280 200 L272 132 L262 200 Z"/></g>${motes(rng, p.rim, 8, 40, 170)}`;
  },
  dwarf(rng, p, u) {
    const cx = f1(140 + rng() * 60);
    return `<rect width="340" height="200" fill="url(#${u}s)"/><circle cx="${cx}" cy="118" r="70" fill="url(#${u}a)" opacity=".8"/><g fill="#170c08"><path d="M0 200 L0 46 Q40 22 80 46 L80 200 Z"/><path d="M340 200 L340 46 Q300 22 260 46 L260 200 Z"/></g><g fill="none" stroke="#2c170e" stroke-width="6"><path d="M36 200 L36 58 Q58 44 80 58"/><path d="M304 200 L304 58 Q282 44 260 58"/></g><g fill="#0e0705"><path d="M0 200 L0 168 Q40 154 76 166 L94 200 Z"/><path d="M340 200 L340 168 Q300 154 264 166 L246 200 Z"/></g><g fill="#ffb347" opacity=".7"><circle cx="${f1(70 + rng() * 200)}" cy="148" r="2"/><circle cx="${f1(60 + rng() * 220)}" cy="126" r="1.2"/><circle cx="${f1(70 + rng() * 200)}" cy="112" r="1.4"/></g>${motes(rng, p.accent, 7, 80, 190)}`;
  },
  elemental(rng, p, u) {
    const cx = f1(140 + rng() * 60), cy = f1(88 + rng() * 16);
    return `<rect width="340" height="200" fill="url(#${u}s)"/><circle cx="${cx}" cy="${cy}" r="78" fill="url(#${u}a)" opacity=".75"/><g fill="none" stroke="${p.accent}" opacity=".4"><ellipse cx="${cx}" cy="${cy}" rx="120" ry="34" stroke-width="2" transform="rotate(${f1(-18 + rng() * 36)} ${cx} ${cy})"/><ellipse cx="${cx}" cy="${cy}" rx="92" ry="24" stroke-width="1.2" opacity=".6" transform="rotate(${f1(-24 + rng() * 48)} ${cx} ${cy})"/></g><g fill="${p.ink}" opacity=".9"><path d="M28 200 L40 152 L64 140 L72 168 L58 200 Z"/><path d="M312 200 L300 158 L276 148 L270 174 L282 200 Z"/></g>${motes(rng, p.accent, 10, 20, 180)}`;
  },
  neutral(rng, p, u) {
    const cx = f1(140 + rng() * 60);
    return `<rect width="340" height="200" fill="url(#${u}s)"/><circle cx="${cx}" cy="102" r="70" fill="url(#${u}a)" opacity=".85"/><circle cx="${cx}" cy="102" r="24" fill="#ffe6ad" opacity=".85"/><g fill="#1b1208" opacity=".85"><path d="M0 138 L44 112 L78 132 L112 104 L150 132 L188 114 L228 134 L268 108 L304 132 L340 112 L340 170 L0 170 Z"/></g><path d="M0 164 Q86 150 170 160 T340 154 L340 200 L0 200Z" fill="url(#${u}g)"/><path d="M-10 190 Q120 158 350 188" fill="none" stroke="${p.rim}" stroke-width="1.2" opacity=".3" stroke-dasharray="7 7"/>`;
  },
};

// ───────── 英雄剪影 ─────────
const hero = {
  orc(rng, p) {
    const wk = pick(rng, ['axe', 'axe', 'greatsword', 'club']);
    return `<g fill="${p.ink}"><path d="M150 152 L155 198 L168 198 L166 160 Z"/><path d="M189 152 L183 198 L170 198 L174 160 Z"/><path d="M145 112 Q170 95 197 112 L193 160 Q170 168 147 160 Z"/><path d="M124 108 Q139 91 158 103 L154 121 Q137 116 127 126 Z"/><path d="M216 108 Q201 91 182 103 L186 121 Q203 116 213 126 Z"/><path d="M131 99 L122 80 L140 95 Z"/><path d="M209 99 L218 80 L200 95 Z"/><circle cx="171" cy="92" r="13"/><path d="M158 87 L149 78 L161 82 Z"/><path d="M184 87 L193 78 L181 82 Z"/><path d="M163 98 Q166 109 171 109 Q176 109 180 98 L176 98 Q171 104 167 98Z" fill="#e9c98d"/></g>${weapon(wk, p, 226, 62, 1.2, 12)}<path d="M146 112 Q170 96 196 112" fill="none" stroke="${p.accent}" stroke-width="1.6" opacity=".55"/>`;
  },
  human(rng, p) {
    const wk = pick(rng, ['sword', 'sword', 'greatsword', 'hammer']);
    return `<g><path d="M122 170 Q138 120 170 116 Q202 120 218 170 L224 200 L116 200 Z" fill="#173459"/><path d="M122 200 L128 150 Q150 134 170 134 Q190 134 212 150 L218 200 Z" fill="url(#${'STEEL'})" opacity=".85"/><path d="M146 122 Q170 96 194 122 L198 142 Q170 132 142 142 Z" fill="url(#STEEL)"/><path d="M152 108 Q170 80 188 108 L186 122 Q170 110 154 122 Z" fill="#c9d7ec"/><path d="M156 104 Q170 78 184 104 L176 88 Q170 80 164 88 Z" fill="#e8b33c"/><rect x="160" y="104" width="20" height="4" rx="1.5" fill="#0d1a2c"/><path d="M164 92 L160 78 L169 86 Z" fill="#e8b33c"/><path d="M176 92 L180 78 L171 86 Z" fill="#e8b33c"/></g><g transform="translate(96 108)"><path d="M0 8 Q28 -6 56 8 L50 54 Q28 78 6 54 Z" fill="#d8e3f5" stroke="#f3c34f" stroke-width="3"/><path d="M10 16 Q28 8 46 16 L42 50 Q28 66 14 50 Z" fill="#1f4f8f"/><circle cx="28" cy="36" r="9" fill="#f3c34f"/></g>${weapon(wk, p, 246, 82, 1.05, 18)}`;
  },
  undead(rng, p) {
    if (rng() < 0.42) {
      // 死亡骑士
      return `<g fill="${p.ink}"><path d="M150 152 L155 198 L168 198 L166 160 Z"/><path d="M189 152 L183 198 L170 198 L174 160 Z"/><path d="M146 110 Q170 94 195 110 L191 160 Q170 168 148 160 Z"/><path d="M128 106 Q142 92 158 102 L155 120 Q140 116 130 124 Z"/><path d="M212 106 Q198 92 182 102 L185 120 Q200 116 210 124 Z"/><path d="M150 100 Q170 78 190 100 L188 112 Q170 104 152 112 Z"/><path d="M154 94 L144 70 L162 88 Z"/><path d="M186 94 L196 70 L178 88 Z"/><circle cx="168" cy="108" r="2.4" fill="${p.accent}"/><circle cx="178" cy="108" r="2.4" fill="${p.accent}"/></g>${weapon('greatsword', p, 230, 70, 1.15, 16)}<path d="M146 110 Q170 95 195 110" fill="none" stroke="${p.accent}" stroke-width="1.4" opacity=".5"/>`;
    }
    return `<g><path d="M148 200 L150 124 Q152 96 176 94 Q200 96 202 124 L208 200 Z" fill="#080b12"/><path d="M158 100 Q176 80 194 100 Q188 108 176 104 Q164 108 158 100Z" fill="#0d111b"/><path d="M150 142 Q130 150 122 176 L140 178 Q148 160 158 156 Z" fill="#080b12"/><ellipse cx="176" cy="108" rx="10" ry="11" fill="#04060a"/><circle cx="172" cy="108" r="2" fill="${p.accent}"/><circle cx="181" cy="108" r="2" fill="${p.accent}"/><path d="M168 124 L184 124 M170 130 L182 130 M172 136 L180 136" stroke="${p.accent}" stroke-width="1.2" opacity=".55"/></g>${weapon('staff', p, 226, 70, 1.05, 4)}`;
  },
  elf(rng, p) {
    const wk = pick(rng, ['staff', 'staff', 'spear']);
    return `<g fill="${p.ink}"><path d="M156 200 L160 128 Q162 112 176 110 Q190 112 192 128 L198 200 Z"/><path d="M162 132 Q150 146 142 172 L150 174 Q158 154 164 144 Z"/><path d="M186 114 Q204 120 212 142 L204 146 Q196 128 184 122 Z"/><circle cx="176" cy="98" r="11"/><path d="M166 96 Q154 88 150 94 Q160 98 166 100 Z"/><path d="M186 96 Q198 88 202 94 Q192 98 186 100 Z"/><path d="M170 86 Q162 66 156 54 Q166 64 174 82 Z"/><path d="M182 86 Q190 66 196 54 Q186 64 178 82 Z"/></g>${weapon(wk, p, 214, 66, 1.05, 6)}<path d="M160 128 Q162 112 176 110" fill="none" stroke="${p.rim}" stroke-width="1.4" opacity=".6"/>`;
  },
  naga(rng, p) {
    const wk = pick(rng, ['trident', 'trident', 'spear', 'staff']);
    return `<g fill="${p.ink}"><path d="M140 200 Q130 176 144 160 Q160 146 178 152 Q198 158 210 146 L230 156 Q216 176 190 174 Q170 172 166 186 Q164 194 172 200 Z"/><path d="M158 160 Q156 130 170 112 Q186 100 200 112 L206 148 Q190 158 170 154 Z"/><path d="M170 112 Q182 94 196 104 L192 116 Q182 110 172 120 Z"/><path d="M168 98 L158 84 L174 94 Z"/><path d="M186 92 L196 76 L194 94 Z"/><circle cx="180" cy="106" r="1.8" fill="${p.accent}"/><circle cx="188" cy="106" r="1.8" fill="${p.accent}"/><path d="M160 152 Q176 164 202 154" fill="none" stroke="${p.rim}" stroke-width="1.4" opacity=".45"/></g>${weapon(wk, p, 228, 78, 1.12, 10)}`;
  },
  dragon(rng, p) {
    return `<g><path d="M120 108 C138 92 176 88 204 96 C222 84 238 76 252 80 L267 72 L262 86 L277 90 L254 96 C244 102 236 108 228 114 C220 122 206 128 184 126 C166 140 140 152 106 160 C84 166 64 162 52 150 C72 154 96 148 118 134 C126 126 126 116 120 108 Z" fill="${p.ink}"/><path d="M176 96 C150 70 118 44 78 30 C92 52 100 70 104 88 C118 82 136 88 152 102 Z" fill="${p.ink}"/><path d="M196 94 C220 66 254 44 298 32 C284 54 276 72 272 90 C254 82 232 86 210 100 Z" fill="${p.ink}"/><g fill="none" stroke="${p.accent}" stroke-width="1.2" opacity=".5"><path d="M176 96 C150 70 118 44 78 30"/><path d="M196 94 C220 66 254 44 298 32"/><path d="M160 84 L128 58 M140 70 L104 46 M132 84 L98 78"/><path d="M214 82 L250 60 M236 66 L274 50 M238 84 L272 74"/><path d="M120 108 C138 92 176 88 204 96"/><path d="M52 150 C64 162 84 166 106 160"/></g><path d="M247 82 L243 72 L254 79 Z" fill="${p.ink}"/><path d="M262 82 L270 71 L259 78 Z" fill="${p.ink}"/><circle cx="252" cy="86" r="1.7" fill="${p.accent}"/></g>`;
  },
  demon(rng, p) {
    const wk = pick(rng, ['greatsword', 'sword', 'staff', 'axe']);
    return `<g fill="${p.ink}"><path d="M112 96 Q84 70 58 76 Q78 94 92 118 Z" fill="#1a0b22" opacity=".9"/><path d="M230 96 Q258 70 284 76 Q264 94 250 118 Z" fill="#1a0b22" opacity=".9"/><path d="M150 152 L156 198 L168 198 L166 160 Z"/><path d="M190 152 L184 198 L172 198 L174 160 Z"/><path d="M146 110 Q170 96 195 110 L191 160 Q170 168 148 160 Z"/><circle cx="170" cy="92" r="13"/><path d="M158 86 Q144 66 146 48 Q160 62 166 82 Z"/><path d="M182 86 Q196 66 194 48 Q180 62 174 82 Z"/><circle cx="165" cy="92" r="2.2" fill="${p.accent}"/><circle cx="176" cy="92" r="2.2" fill="${p.accent}"/><path d="M163 102 Q170 108 177 102 L174 98 Q170 102 166 98 Z" fill="${p.rim}" opacity=".7"/></g>${weapon(wk, p, 226, 66, 1.15, 14)}`;
  },
  troll(rng, p) {
    const wk = pick(rng, ['spear', 'spear', 'staff', 'club']);
    return `<g fill="${p.ink}"><path d="M150 200 L154 146 L164 146 L166 200 Z"/><path d="M188 200 L184 146 L174 146 L172 200 Z"/><path d="M142 146 Q136 110 154 96 Q170 86 190 96 Q208 110 202 146 Q186 156 168 154 Q152 154 142 146 Z"/><circle cx="170" cy="82" r="15"/><path d="M156 86 L148 78 L160 82 Z"/><path d="M184 86 L192 78 L180 82 Z"/><path d="M161 92 Q164 104 170 104 Q176 104 179 92 L175 92 Q170 98 165 92 Z" fill="#e9c98d"/><path d="M136 106 Q120 126 134 150 L148 142 Q140 124 148 112 Z"/><path d="M204 104 Q220 120 214 144 L202 140 Q208 122 196 112 Z"/></g>${weapon(wk, p, 226, 70, 1.15, 8)}`;
  },
  dwarf(rng, p) {
    const wk = pick(rng, ['hammer', 'hammer', 'axe']);
    return `<g fill="${p.ink}"><path d="M142 200 L148 158 L160 158 L162 200 Z"/><path d="M182 200 L176 158 L164 158 L164 200 Z"/><path d="M138 156 Q132 120 150 106 Q170 96 190 106 Q208 120 202 156 Q186 168 170 166 Q152 168 138 156 Z"/><path d="M150 100 Q170 82 190 100 L188 114 Q170 106 152 114 Z"/><path d="M152 120 Q170 142 188 120 L184 140 Q170 154 156 140 Z" fill="#e9c98d" opacity=".8"/><circle cx="164" cy="104" r="2" fill="${p.accent}"/><circle cx="176" cy="104" r="2" fill="${p.accent}"/></g>${weapon(wk, p, 222, 92, 1.1, 18)}`;
  },
  elemental(rng, p) {
    const v = Math.floor(rng() * 4);
    if (v === 0) { // 火
      return `<g><path d="M170 40 Q206 78 196 118 Q210 108 214 92 Q236 138 204 172 Q190 190 168 190 Q142 190 126 168 Q108 138 130 112 Q130 136 142 144 Q138 92 170 40 Z" fill="${p.ink}" stroke="${p.accent}" stroke-width="2"/><path d="M170 98 Q190 124 180 152 Q170 172 156 152 Q146 130 170 98 Z" fill="${p.accent}" opacity=".55"/></g>`;
    }
    if (v === 1) { // 水浪
      return `<g><path d="M96 190 Q88 130 132 92 Q150 76 168 60 Q162 92 186 108 Q214 126 214 160 Q196 148 182 154 Q200 174 196 190 Z" fill="${p.ink}" stroke="${p.accent}" stroke-width="2"/><path d="M128 160 Q136 128 160 112" fill="none" stroke="${p.rim}" stroke-width="2" opacity=".6"/></g>`;
    }
    if (v === 2) { // 石像
      return `<g fill="${p.ink}"><rect x="128" y="92" width="84" height="76" rx="10"/><rect x="136" y="58" width="68" height="46" rx="8"/><rect x="140" y="164" width="22" height="36" rx="4"/><rect x="178" y="164" width="22" height="36" rx="4"/><rect x="112" y="104" width="18" height="52" rx="6"/><rect x="210" y="104" width="18" height="52" rx="6"/><circle cx="158" cy="80" r="4" fill="${p.accent}"/><circle cx="182" cy="80" r="4" fill="${p.accent}"/><path d="M140 132 Q170 120 200 132" fill="none" stroke="${p.accent}" stroke-width="2" opacity=".6"/></g>`;
    }
    return `<g><circle cx="170" cy="118" r="34" fill="${p.ink}" stroke="${p.accent}" stroke-width="2"/><circle cx="170" cy="118" r="14" fill="${p.accent}" opacity=".7"/><g fill="none" stroke="${p.rim}" stroke-width="2" opacity=".65"><path d="M96 118 Q126 96 152 116"/><path d="M188 120 Q216 100 244 118"/><path d="M120 78 Q146 100 140 130"/><path d="M220 82 Q198 104 204 136"/></g></g>`;
  },
  neutral(rng, p) {
    const wk = pick(rng, ['sword', 'staff', 'spear']);
    return `<g fill="${p.ink}"><path d="M150 200 L154 128 Q158 104 174 104 Q192 104 196 128 L202 200 Z"/><path d="M158 94 Q174 76 190 94 Q186 104 174 102 Q162 104 158 94 Z"/><path d="M136 118 Q120 142 132 176 L148 172 Q142 146 150 130 Z"/><circle cx="174" cy="72" r="2" fill="${p.accent}"/><circle cx="174" cy="72" r="8" fill="${p.accent}" opacity=".28"/></g>${weapon(wk, p, 220, 72, 1.08, 10)}`;
  },
};
function heroSvg(race, rng, p, steelId) {
  let s = hero[race](rng, p);
  // 用当前 SVG 的钢甲渐变 id 替换占位
  s = s.split('STEEL').join(steelId);
  if (rng() < 0.5) s = `<g transform="translate(340 0) scale(-1 1)">${s}</g>`;
  return s;
}

// ───────── 法术特效 ─────────
function spellFx(rng, p, u) {
  const kind = pick(rng, ['burst', 'pillar', 'wave', 'vortex', 'shards', 'bolts', 'sigil', 'rain']);
  const a = p.accent, r = p.rim, k = p.ink;
  switch (kind) {
    case 'burst': return `<circle cx="170" cy="100" r="86" fill="url(#${u}a)" opacity=".9"/><g fill="none" stroke="${r}" opacity=".7"><circle cx="170" cy="100" r="34" stroke-width="3"/><circle cx="170" cy="100" r="58" stroke-width="1.6" opacity=".6"/><circle cx="170" cy="100" r="80" stroke-width="1" stroke-dasharray="6 8" opacity=".5"/></g><path d="M170 100 L170 20 M170 100 L238 52 M170 100 L250 118 M170 100 L208 176 M170 100 L132 176 M170 100 L90 118 M170 100 L102 52" stroke="${r}" stroke-width="2.4" opacity=".75" stroke-linecap="round"/>`;
    case 'pillar': return `<circle cx="170" cy="160" r="86" fill="url(#${u}a)" opacity=".8"/><path d="M140 200 Q146 110 160 36 Q170 16 180 36 Q194 110 200 200 Z" fill="${a}" opacity=".8"/><path d="M158 200 Q162 100 170 28 Q178 100 182 200 Z" fill="#fff3cf" opacity=".85"/>${motes(rng, r, 10, 20, 170)}`;
    case 'wave': return `<path d="M0 150 Q50 100 110 132 Q150 152 190 118 Q240 78 300 118 Q325 134 340 120 L340 200 L0 200 Z" fill="${a}" opacity=".75"/><path d="M0 162 Q60 122 120 148 Q170 168 214 136 Q260 104 316 138 L340 132 L340 200 L0 200 Z" fill="${k}" opacity=".55"/><g fill="none" stroke="${r}" stroke-width="2" opacity=".75"><path d="M20 146 Q66 108 116 134"/><path d="M180 126 Q228 92 282 118"/></g>${motes(rng, r, 10, 40, 150)}`;
    case 'vortex': return `<circle cx="170" cy="100" r="80" fill="url(#${u}a)" opacity=".6"/><g fill="none" stroke="${r}" stroke-width="2.4" opacity=".8"><path d="M170 100 Q200 70 230 90 Q252 108 228 128 Q198 148 164 132 Q128 114 140 84 Q156 46 206 52"/><path d="M170 100 Q140 130 110 110 Q88 92 112 72 Q142 52 176 68 Q212 86 200 116 Q184 154 134 148" opacity=".6"/><circle cx="170" cy="100" r="10" stroke-width="3"/></g>${motes(rng, a, 12, 30, 170)}`;
    case 'shards': return `<circle cx="170" cy="104" r="76" fill="url(#${u}a)" opacity=".55"/><g fill="${r}" stroke="${k}" stroke-width="1.6"><path d="M170 96 L196 40 L176 100 Z"/><path d="M170 100 L240 86 L176 112 Z"/><path d="M166 104 L216 168 L162 114 Z"/><path d="M160 104 L112 166 L156 112 Z"/><path d="M156 96 L96 62 L160 100 Z"/><path d="M170 62 L174 24 L180 62 Z"/></g><circle cx="168" cy="106" r="12" fill="${r}"/>${motes(rng, a, 8, 20, 180)}`;
    case 'bolts': return `<circle cx="170" cy="70" r="70" fill="url(#${u}a)" opacity=".55"/><g fill="${r}" stroke="${k}" stroke-width="1.4"><path d="M172 18 L150 92 L174 88 L154 150 L198 84 L178 90 L200 22 Z"/><path d="M104 58 L86 122 L100 118 L88 166 L116 112 L104 116 Z" opacity=".85"/><path d="M238 62 L226 118 L240 114 L228 160 L252 102 L240 108 Z" opacity=".85"/></g>${motes(rng, a, 10, 20, 180)}`;
    case 'sigil': return `<circle cx="170" cy="102" r="82" fill="url(#${u}a)" opacity=".55"/><g fill="none" stroke="${r}" stroke-width="2.4" opacity=".85"><circle cx="170" cy="102" r="64"/><circle cx="170" cy="102" r="50" stroke-dasharray="4 7"/><path d="M170 38 L226 134 L114 134 Z"/><path d="M170 166 L114 70 L226 70 Z" opacity=".65"/></g><circle cx="170" cy="102" r="14" fill="${r}" opacity=".9"/><g fill="${a}"><circle cx="170" cy="38" r="4"/><circle cx="226" cy="134" r="4"/><circle cx="114" cy="134" r="4"/><circle cx="170" cy="166" r="4"/><circle cx="114" cy="70" r="4"/><circle cx="226" cy="70" r="4"/></g>`;
    default: return `<circle cx="170" cy="40" r="80" fill="url(#${u}a)" opacity=".5"/><g fill="${a}" opacity=".85"><path d="M60 20 L64 70 L56 70 Z"/><path d="M110 10 L114 86 L106 86 Z"/><path d="M170 0 L174 96 L166 96 Z"/><path d="M230 10 L234 86 L226 86 Z"/><path d="M284 20 L288 70 L280 70 Z"/></g><g fill="none" stroke="${r}" stroke-width="1.6" opacity=".55"><path d="M20 150 Q90 132 150 152 Q220 172 320 146"/><path d="M0 170 Q100 150 180 172 Q250 190 340 166"/></g>${motes(rng, r, 12, 60, 190)}`;
  }
}

// ───────── 装备静物 ─────────
function equipItem(kind, p, u, rng) {
  const ink = p.ink, rim = p.accent, steel = `url(#${u}st)`;
  switch (kind) {
    case 'axe': return `<g transform="translate(170 104) rotate(${f1(-30 + rng() * 60)}) scale(1.25)"><rect x="-8" y="-96" width="16" height="176" rx="5" fill="url(#${u}mt)"/><g fill="${steel}" stroke="${ink}" stroke-width="2"><path d="M8 -92 Q58 -112 70 -70 Q50 -42 10 -54 Z"/><path d="M-8 -92 Q-50 -104 -60 -76 Q-42 -52 -10 -60 Z" opacity=".8"/></g><path d="M14 -84 Q40 -84 50 -68" fill="none" stroke="${rim}" stroke-width="2.4" opacity=".85"/><g fill="${rim}" opacity=".8"><rect x="-20" y="-60" width="40" height="6" rx="2"/><rect x="-20" y="-18" width="40" height="6" rx="2"/><rect x="-20" y="24" width="40" height="6" rx="2"/></g></g>`;
    case 'sword': return `<g transform="translate(170 102) rotate(${f1(-24 + rng() * 48)}) scale(1.35)"><path d="M-9 -110 L9 -110 L11 -12 L0 8 L-11 -12 Z" fill="${steel}" stroke="${ink}" stroke-width="2"/><path d="M-3 -104 L-3 -16" stroke="#ffffff" stroke-width="2" opacity=".65"/><rect x="-30" y="-14" width="60" height="11" rx="4" fill="${rim}" stroke="${ink}" stroke-width="2"/><rect x="-6" y="0" width="12" height="34" rx="4" fill="#3a2614"/><circle cx="0" cy="40" r="7" fill="${rim}"/></g>`;
    case 'greatsword': return `<g transform="translate(170 102) rotate(${f1(-20 + rng() * 40)}) scale(1.3)"><path d="M-11 -118 L11 -118 L13 -10 L0 10 L-13 -10 Z" fill="${steel}" stroke="${ink}" stroke-width="2"/><path d="M-4 -112 L-4 -12" stroke="#ffffff" stroke-width="2" opacity=".6"/><path d="M-36 -16 Q0 -26 36 -16 L32 -2 Q0 -10 -32 -2 Z" fill="${rim}" stroke="${ink}" stroke-width="2"/><rect x="-6" y="0" width="12" height="38" rx="4" fill="#3a2614"/><circle cx="0" cy="44" r="7" fill="${rim}"/><path d="M0 60 L4 78 L-4 78 Z" fill="${rim}"/></g>`;
    case 'staff': return `<g transform="translate(170 104) rotate(${f1(-16 + rng() * 32)}) scale(1.2)"><rect x="-5" y="-96" width="10" height="178" rx="4" fill="url(#${u}mt)"/><circle cx="0" cy="-112" r="34" fill="${p.accent}" opacity=".2"/><circle cx="0" cy="-112" r="18" fill="${ink}" stroke="${rim}" stroke-width="3"/><circle cx="0" cy="-112" r="8" fill="${rim}"/><path d="M-24 -100 Q-34 -82 -18 -70 M24 -100 Q34 -82 18 -70" fill="none" stroke="${rim}" stroke-width="2.4" opacity=".8"/></g>`;
    case 'hammer': return `<g transform="translate(170 104) rotate(${f1(-28 + rng() * 56)}) scale(1.2)"><rect x="-7" y="-72" width="14" height="152" rx="4" fill="url(#${u}mt)"/><rect x="-42" y="-112" width="84" height="48" rx="8" fill="${steel}" stroke="${ink}" stroke-width="2.4"/><path d="M-32 -98 H32 M-32 -78 H32" stroke="${rim}" stroke-width="2" opacity=".7"/><g fill="${rim}"><circle cx="-28" cy="-104" r="3"/><circle cx="28" cy="-104" r="3"/><circle cx="-28" cy="-72" r="3"/><circle cx="28" cy="-72" r="3"/></g></g>`;
    case 'trident': return `<g transform="translate(170 102) rotate(${f1(-14 + rng() * 28)}) scale(1.25)"><rect x="-5" y="-104" width="10" height="184" rx="4" fill="url(#${u}mt)"/><path d="M-30 -98 L-30 -132 L-16 -108 L-6 -140 L0 -102 L6 -140 L16 -108 L30 -132 L30 -98 Z" fill="${steel}" stroke="${ink}" stroke-width="2"/><path d="M-30 -98 H30" stroke="${rim}" stroke-width="3"/></g>`;
    case 'shield': return `<g transform="translate(170 104) scale(1.15)"><path d="M-58 -78 Q0 -108 58 -78 L50 24 Q0 78 -50 24 Z" fill="${steel}" stroke="${rim}" stroke-width="5"/><path d="M-40 -62 Q0 -84 40 -62 L34 18 Q0 56 -34 18 Z" fill="${p.ink}" opacity=".8"/><path d="M0 -58 L18 10 L0 44 L-18 10 Z" fill="${p.accent}"/><circle cx="0" cy="-6" r="12" fill="${rim}"/><g fill="${rim}" opacity=".8"><circle cx="-30" cy="-48" r="3.4"/><circle cx="30" cy="-48" r="3.4"/><circle cx="-26" cy="14" r="3"/><circle cx="26" cy="14" r="3"/></g></g>`;
    case 'armor': return `<g transform="translate(170 104)"><path d="M-54 -68 Q0 -96 54 -68 L62 -12 Q50 34 34 44 L28 74 L-28 74 L-34 44 Q-50 34 -62 -12 Z" fill="${steel}" stroke="${ink}" stroke-width="2.4"/><path d="M-26 -62 Q0 -48 26 -62 L22 -28 Q0 -18 -22 -28 Z" fill="${p.ink}" opacity=".85"/><path d="M0 -56 V70" stroke="${rim}" stroke-width="2.6" opacity=".85"/><path d="M-44 -6 H44 M-34 26 H34" stroke="${rim}" stroke-width="2" opacity=".6"/><circle cx="0" cy="-8" r="10" fill="${p.accent}"/></g>`;
    case 'tome': return `<g transform="translate(170 108) rotate(-8)"><rect x="-58" y="-70" width="116" height="142" rx="8" fill="${p.ink}" stroke="${rim}" stroke-width="3"/><rect x="-44" y="-56" width="88" height="114" rx="4" fill="url(#${u}mt)" opacity=".9"/><rect x="-58" y="-70" width="18" height="142" rx="6" fill="${steel}"/><g fill="none" stroke="${rim}" stroke-width="2.4" opacity=".85"><circle cx="14" cy="-14" r="22"/><path d="M14 -33 V5 M-5 -14 H33 M1 -27 L27 -1 M27 -27 L1 -1"/></g><path d="M-30 44 H40" stroke="${ink}" stroke-width="3" opacity=".6"/></g>`;
    default: return `<g transform="translate(170 104)"><circle cx="0" cy="-6" r="62" fill="url(#${u}a)" opacity=".8"/><circle cx="0" cy="-6" r="34" fill="${steel}" stroke="${rim}" stroke-width="4"/><circle cx="0" cy="-6" r="16" fill="${p.accent}"/><g fill="${rim}"><circle cx="0" cy="-96" r="7"/><circle cx="90" cy="-6" r="6"/><circle cx="-90" cy="-6" r="6"/><circle cx="0" cy="84" r="6"/></g></g>`;
  }
}

// ───────── 主渲染 ─────────
const RACE_ITEMS = {
  orc: ['axe', 'axe', 'greatsword', 'hammer'],
  human: ['sword', 'greatsword', 'hammer', 'shield', 'tome'],
  undead: ['sword', 'staff', 'tome', 'greatsword'],
  elf: ['staff', 'staff', 'sword', 'shield'],
  naga: ['trident', 'trident', 'staff', 'shield'],
  dragon: ['axe', 'sword', 'staff', 'greatsword'],
  demon: ['greatsword', 'sword', 'staff', 'tome'],
  troll: ['trident', 'hammer', 'staff', 'axe'],
  dwarf: ['hammer', 'hammer', 'axe', 'shield', 'armor'],
  elemental: ['staff', 'staff', 'shield', 'orb'],
  neutral: ['sword', 'staff', 'hammer', 'shield', 'armor', 'tome'],
};
const TIER = { common: 0, rare: 1, epic: 2, legend: 3, mythic: 4 };

function renderCard(card) {
  const race = card.race || 'neutral';
  const p = PAL[race] || PAL.neutral;
  const u = card.id;
  const rng = makeRng(hashStr(card.id + '|' + card.name + '|' + card.type));
  const tier = TIER[card.rarity] || 0;
  let body = '';
  if (card.type === 'spell') {
    body = `<rect width="340" height="200" fill="url(#${u}s)"/>` + backdrop[race](rng, p, u) + `<rect width="340" height="200" fill="#06070c" opacity=".28"/>` + rarityFx(tier, p, u, rng) + spellFx(rng, p, u);
  } else if (card.type === 'equip') {
    const itemKind = pick(rng, RACE_ITEMS[race] || RACE_ITEMS.neutral);
    body = `<rect width="340" height="200" fill="url(#${u}s)"/><circle cx="170" cy="104" r="108" fill="url(#${u}a)" opacity=".55"/><g opacity=".28">${backdrop[race](rng, p, u)}</g><rect width="340" height="200" fill="#05060a" opacity=".35"/>` +
      (tier >= 2 ? `<g opacity=".22">${rays(170, 104, p.accent, 10, rng)}</g>` : '') +
      `<ellipse cx="170" cy="186" rx="92" ry="9" fill="#000" opacity=".55"/>` + equipItem(itemKind, p, u, rng);
  } else {
    body = `<rect width="340" height="200" fill="url(#${u}s)"/>` + backdrop[race](rng, p, u) + rarityFx(tier, p, u, rng) + heroSvg(race, rng, p, `${u}st`) +
      (tier >= 2 ? `<g opacity=".55">${motes(rng, p.rim, tier >= 3 ? 12 : 7, 20, 170)}</g>` : '');
  }
  // 统一前景火星
  if (tier >= 1) body += motes(rng, p.rim, tier >= 3 ? 9 : 5, 24, 180);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 340 200" preserveAspectRatio="xMidYMid slice">` + defs(u, p) + body + seal(card) + `</svg>`;
}

// ───────── 输出 ─────────
fs.mkdirSync(OUT, { recursive: true });
let total = 0;
for (const c of CARDS) {
  const svg = renderCard(c);
  fs.writeFileSync(path.join(OUT, c.id + '.svg'), svg, 'utf8');
  total += svg.length;
}
console.log(`✓ 已生成 ${CARDS.length} 张 SVG 卡图 → web/assets/cards/（共 ${(total / 1024).toFixed(0)} KB，平均 ${(total / CARDS.length / 1024).toFixed(2)} KB/张）`);

// ───────── 浏览页：web/card-art-gallery.html ─────────
try {
  const RACES = JSON.parse(fs.readFileSync(path.join(ROOT, 'web', 'data', 'races.json'), 'utf8'));
  const RAR = { common: '普通', rare: '稀有', epic: '史诗', legend: '传说', mythic: '神话' };
  const TYP = { minion: '随从', spell: '法术', equip: '装备' };
  let html = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>全部卡图 · 种族纷争</title><style>
body{margin:0;background:#12141a;color:#e6e9f0;font:14px/1.6 "Microsoft YaHei","PingFang SC",system-ui,sans-serif;padding:24px 22px 60px}
h1{font-size:20px;letter-spacing:2px;color:#f1c40f;margin:0 0 4px}.sub{color:#8b93a7;font-size:13px;margin-bottom:18px}
details{margin:10px 0;background:#1a1d26;border:1px solid #2c3242;border-radius:10px;overflow:hidden}
summary{cursor:pointer;padding:10px 14px;font-weight:700;font-size:15px;display:flex;align-items:center;gap:8px;background:#1f232e}
summary .dot{width:12px;height:12px;border-radius:50%;display:inline-block}
summary small{color:#8b93a7;font-weight:400}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(168px,1fr));gap:10px;padding:12px}
.item{background:#1f232e;border:1px solid #2c3242;border-radius:8px;overflow:hidden;transition:.12s}
.item:hover{transform:translateY(-2px);border-color:#5a6688}
.item img{display:block;width:100%;aspect-ratio:340/200;object-fit:cover;background:#111}
.item .cap{padding:4px 7px;font-size:12px;display:flex;justify-content:space-between;gap:4px;align-items:center}
.item .cap b{font-size:12.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.item .cap span{color:#8b93a7;font-size:10.5px;flex:none}
.item .fx{padding:0 7px 7px;font-size:11px;line-height:1.42;color:#b8c0d0;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
</style></head><body><h1>全部卡图（SVG）</h1><div class="sub">共 ${CARDS.length} 张 · 全部为 tools/build-card-art.js 程序化生成的矢量插画 · 点击分组展开</div>`;
  for (const r of RACES) {
    const list = CARDS.filter(c => c.race === r.id);
    if (!list.length) continue;
    html += `<details${r.id === 'orc' || r.id === 'human' ? ' open' : ''}><summary><span class="dot" style="background:${r.color}"></span>${esc(r.name)} <small>${list.length} 张</small></summary><div class="grid">`;
    for (const c of list) {
      html += `<div class="item"><img loading="lazy" src="assets/cards/${c.id}.svg" alt="${esc(c.name)}"><div class="cap"><b>${esc(c.name)}</b><span>${TYP[c.type] || ''}·${RAR[c.rarity] || ''}</span></div><div class="fx">${esc(c.text || '')}</div></div>`;
    }
    html += `</div></details>`;
  }
  html += `</body></html>`;
  fs.writeFileSync(path.join(ROOT, 'web', 'card-art-gallery.html'), html, 'utf8');
  console.log('✓ 已生成浏览页 web/card-art-gallery.html');

  // 精选预览页：每个种族挑一张史诗/传说随从 + 几张法术与装备
  const sample = [];
  for (const r of RACES) {
    const ms = CARDS.filter(c => c.race === r.id && c.type === 'minion');
    const pickC = ms.find(c => c.rarity === 'legend') || ms.find(c => c.rarity === 'epic') || ms[0];
    if (pickC) sample.push(pickC);
  }
  for (const nm of ['裂地', '部落战歌', '血祭', '祖灵庇护', '血吼', '大萨满之杖', '联盟圣剑']) {
    const c = CARDS.find(x => x.name === nm);
    if (c) sample.push(c);
  }
  let pv = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>卡图 SVG 预览 · 全部卡牌</title><style>
body{margin:0;background:radial-gradient(1200px 500px at 50% -10%,#232a3d,#12141a 60%);color:#e6e9f0;font:14px/1.6 "Microsoft YaHei","PingFang SC",system-ui,sans-serif;padding:28px 22px 60px}
h1{font-size:20px;letter-spacing:2px;color:#f1c40f;margin:0 0 4px}.sub{color:#8b93a7;font-size:13px;margin-bottom:20px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:14px;max-width:1500px}
.g{background:#1f232e;border:1px solid #2c3242;border-radius:10px;overflow:hidden;box-shadow:0 8px 20px rgba(0,0,0,.35);transition:.12s}
.g:hover{transform:translateY(-3px);border-color:#5a6688}
.g img{display:block;width:100%;aspect-ratio:340/200;object-fit:cover;background:#111}
.g .cap{padding:6px 9px;display:flex;justify-content:space-between;gap:6px;align-items:center;border-top:1px solid #2a3042}
.g .cap b{font-size:13.5px}.g .cap span{font-size:11px;color:#8b93a7;white-space:nowrap}
.g .fx{padding:0 9px 8px;font-size:11.5px;line-height:1.45;color:#b8c0d0;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.note{max-width:980px;color:#8b93a7;font-size:12.5px;margin-top:20px}
</style></head><body><h1>卡图 SVG 预览</h1><div class="sub">共 ${CARDS.length} 张卡牌全部已生成 SVG 插画（web/assets/cards/&lt;id&gt;.svg）· 每种族 1 张随从 + 7 张法术/装备节选</div><div class="grid">`;
  for (const c of sample) {
    const r = RACES.find(x => x.id === c.race) || { name: c.race, color: '#666' };
    pv += `<div class="g"><img loading="lazy" src="assets/cards/${c.id}.svg" alt="${esc(c.name)}"><div class="cap"><b>${esc(c.name)}</b><span>${esc(r.name)}·${TYP[c.type] || ''}·${RAR[c.rarity] || ''}</span></div><div class="fx">${esc(c.text || '')}</div></div>`;
  }
  pv += `</div><div class="note">画风：暗底渐变 + 种族色调 + 剪影主体（按卡名种子随机翻转/换武器/换构图）+ 单侧轮廓光 + 粒子 + 右上角朱印首字；稀有度越高，光环/日冕/火星越丰富。法术是纯特效构图，装备是静物特写。完整浏览见 <a style="color:#7fd1ff" href="card-art-gallery.html">card-art-gallery.html</a>。</div></body></html>`;
  fs.writeFileSync(path.join(ROOT, 'web', 'card-art-preview.html'), pv, 'utf8');
  console.log('✓ 已更新预览页 web/card-art-preview.html（' + sample.length + ' 张节选）');
} catch (e) {
  console.log('（跳过浏览页生成：' + e.message + '）');
}
