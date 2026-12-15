// tools/export-cards.js —— 把全部卡牌导出成 CSV / Markdown / JSON
// 用法：node tools/export-cards.js [输出目录]
// 默认输出到 docs/cards/，产物：
//   cards-all.csv     全部 1760 张，一行一张，Excel 可直接打开
//   cards-spells.csv  只有法术，带速度分档
//   cards.md          按种族分组的可读清单
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const WEB = path.join(ROOT, 'web');
const OUT = path.resolve(process.argv[2] || path.join(ROOT, 'docs', 'cards'));

const cards = JSON.parse(fs.readFileSync(path.join(WEB, 'data', 'cards.json'), 'utf8'));
const races = JSON.parse(fs.readFileSync(path.join(WEB, 'data', 'races.json'), 'utf8'));
const raceName = {};
races.forEach(r => { raceName[r.id] = r.name; });

const RARITY_CN = { common: '普通', rare: '稀有', epic: '史诗', legend: '传说', mythic: '神话' };
const TYPE_CN = { minion: '随从', spell: '法术', equip: '装备' };
const SPEED_CN = { 1: '瞬发', 2: '快速', 3: '中速', 4: '缓速', 5: '蓄力' };
const KW_CN = {
  first: '先攻', shield: '圣盾', poison: '剧毒', lifesteal: '吸血', rebirth: '复生',
  tough: '坚韧', wind: '风怒', guard: '护卫', enrage: '激怒', sac: '献祭', grow: '成长', evo: '进化',
};

// CSV 字段转义：包含逗号 / 引号 / 换行就用双引号包起来
function csvCell(v) {
  const s = String(v == null ? '' : v);
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
function toCSV(rows) {
  return rows.map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

function keywords(c) {
  return (c.kw || []).filter(k => KW_CN[k]).map(k => KW_CN[k]).join(' / ');
}
function upgradeNote(c) {
  if (c.type !== 'minion') return '';
  const cost = c.rarity === 'legend' || c.rarity === 'mythic' ? 6 : 4;
  const skill = c.rarity === 'legend' || c.rarity === 'mythic' ? '，并强化技能' : '';
  return `${cost} 金 +2/+2${skill}`;
}

fs.mkdirSync(OUT, { recursive: true });

// ---------- cards-all.csv ----------
const HEAD = ['卡牌ID', '名称', '种族', '类型', '稀有度', '攻击力', '生命值', '法术速度', '速度档', '关键字', '效果文本', '升级'];
const rowsAll = [HEAD];
for (const c of cards) {
  rowsAll.push([
    c.id, c.name, raceName[c.race] || c.race, TYPE_CN[c.type] || c.type, RARITY_CN[c.rarity] || c.rarity,
    c.type === 'minion' ? c.atk : '', c.type === 'minion' ? c.hp : '',
    c.type === 'spell' ? c.speed : '', c.type === 'spell' ? (SPEED_CN[c.speed] || '') : '',
    keywords(c), c.text || '', upgradeNote(c),
  ]);
}
fs.writeFileSync(path.join(OUT, 'cards-all.csv'), '\uFEFF' + toCSV(rowsAll), 'utf8');

// ---------- cards-spells.csv ----------
const spells = cards.filter(c => c.type === 'spell').sort((a, b) => (a.speed - b.speed) || a.race.localeCompare(b.race));
const rowsSpell = [['速度', '速度档', '卡牌ID', '名称', '种族', '稀有度', '效果文本']];
for (const c of spells) {
  rowsSpell.push([c.speed, SPEED_CN[c.speed] || '', c.id, c.name, raceName[c.race] || c.race, RARITY_CN[c.rarity] || c.rarity, c.text || '']);
}
fs.writeFileSync(path.join(OUT, 'cards-spells.csv'), '\uFEFF' + toCSV(rowsSpell), 'utf8');

// ---------- cards.json（便于后续程序处理）----------
fs.writeFileSync(path.join(OUT, 'cards-export.json'), JSON.stringify(cards.map(c => ({
  ...c, raceName: raceName[c.race] || c.race, typeName: TYPE_CN[c.type] || c.type,
  rarityName: RARITY_CN[c.rarity] || c.rarity, speedName: c.type === 'spell' ? SPEED_CN[c.speed] : undefined,
})), null, 2), 'utf8');

// ---------- cards.md ----------
const stat = {};
for (const c of cards) {
  const k = `${c.race}.${c.type}`;
  stat[k] = (stat[k] || 0) + 1;
}
let md = `# 卡牌总表（自动生成）\n\n> 由 \`tools/export-cards.js\` 从 \`web/data/cards.json\` 生成，请勿手改。\n\n`;
md += `共 **${cards.length}** 张：随从 ${cards.filter(c => c.type === 'minion').length} / 法术 ${spells.length} / 装备 ${cards.filter(c => c.type === 'equip').length}。\n\n`;
md += `## 目录\n\n| 种族 | 随从 | 法术 | 装备 | 合计 |\n|---|---:|---:|---:|---:|\n`;
const order = races.map(r => r.id);
for (const rid of order) {
  const m = cards.filter(c => c.race === rid);
  if (!m.length) continue;
  const n = t => m.filter(c => c.type === t).length;
  md += `| ${raceName[rid] || rid} | ${n('minion')} | ${n('spell')} | ${n('equip')} | ${m.length} |\n`;
}
md += `\n---\n\n`;

for (const rid of order) {
  const list = cards.filter(c => c.race === rid);
  if (!list.length) continue;
  md += `## ${raceName[rid] || rid}（${list.length}）\n\n`;
  const groups = [
    ['随从', list.filter(c => c.type === 'minion'), c => `${c.atk}/${c.hp}`],
    ['法术', list.filter(c => c.type === 'spell'), c => `${SPEED_CN[c.speed] || ''}（${c.speed}）`],
    ['装备', list.filter(c => c.type === 'equip'), () => '—'],
  ];
  for (const [label, arr, col] of groups) {
    if (!arr.length) continue;
    md += `### ${label}（${arr.length}）\n\n`;
    md += label === '随从'
      ? `| 名称 | 稀有度 | 攻/血 | 关键字 | 效果 |\n|---|---|---|---|---|\n`
      : `| 名称 | 稀有度 | ${label === '法术' ? '速度' : '加成'} | 效果 |\n|---|---|---|---|\n`;
    for (const c of arr) {
      const kw = keywords(c) || '—';
      const txt = (c.text || '—').replace(/\|/g, '\\|');
      if (label === '随从') md += `| ${c.name} | ${RARITY_CN[c.rarity]} | ${col(c)} | ${kw} | ${txt} |\n`;
      else md += `| ${c.name} | ${RARITY_CN[c.rarity]} | ${col(c)} | ${txt} |\n`;
    }
    md += `\n`;
  }
  md += `---\n\n`;
}
fs.writeFileSync(path.join(OUT, 'cards.md'), md, 'utf8');

console.log(`导出完成 → ${path.relative(ROOT, OUT)}`);
console.log(`  cards-all.csv     ${cards.length} 行`);
console.log(`  cards-spells.csv  ${spells.length} 行（按速度排序）`);
console.log(`  cards-export.json ${cards.length} 条`);
console.log(`  cards.md          ${cards.length} 张，按 ${order.length} 个种族分组`);
const bySpeed = {};
spells.forEach(c => { bySpeed[c.speed] = (bySpeed[c.speed] || 0) + 1; });
console.log('  法术速度分布：' + [1, 2, 3, 4, 5].map(k => `${SPEED_CN[k]}(${k}) ${bySpeed[k] || 0}`).join(' · '));
