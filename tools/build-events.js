// tools/build-events.js
// 读取 data/src/events-*.js → 校验 → 产出 web/data/events.json
const fs = require('fs');
const path = require('path');

const SRC = path.join(__dirname, '..', 'data', 'src');
const OUT = path.join(__dirname, '..', 'web', 'data');
const TOWERS = path.join(__dirname, '..', 'data', 'src', 'towers.js');

const errors = [];
const err = m => errors.push(m);

// 效果串解析
const TOWER_IDS = require(TOWERS).map(t => t.id);
const RAR = ['c', 'r', 'e', 'l', 'm'];

function parseFx(str) {
  const out = [];
  if (!str) return out;
  for (const raw of String(str).split(',')) {
    const s = raw.trim();
    if (!s) continue;
    let m;
    if ((m = s.match(/^g([+-]\d+)$/))) out.push({ t: 'gold', n: +m[1] });
    else if ((m = s.match(/^h([+-]\d+)$/))) out.push({ t: 'hp', n: +m[1] });
    else if ((m = s.match(/^tw:(\w+)$/))) {
      if (!TOWER_IDS.includes(m[1])) err(`未知防御塔 ${m[1]}`);
      out.push({ t: 'tower', id: m[1] });
    }
    else if ((m = s.match(/^c:(minion|spell|equip|neutral|any)(?::(\d+))?$/))) out.push({ t: 'card', pool: m[1], n: m[2] ? +m[2] : 1 });
    else if ((m = s.match(/^c:([crelm])(?::(\d+))?$/))) out.push({ t: 'card', rarity: m[1], n: m[2] ? +m[2] : 1 });
    else if ((m = s.match(/^lc(?::(\d+))?$/))) out.push({ t: 'losecard', n: m[1] ? +m[1] : 1 });
    else if ((m = s.match(/^b([+-]?\d+)\/([+-]?\d+)$/))) out.push({ t: 'buff', a: +m[1], h: +m[2] });
    else if ((m = s.match(/^lvl\+(\d+)$/))) out.push({ t: 'lvl', n: +m[1] });
    else if ((m = s.match(/^free:(\d+)$/))) out.push({ t: 'free', n: +m[1] });
    else err(`未知效果 "${s}"`);
  }
  return out;
}

const files = fs.readdirSync(SRC).filter(f => /^events-.*\.js$/.test(f)).sort();
const events = [];
const titles = new Map();

for (const f of files) {
  const list = require(path.join(SRC, f));
  list.forEach((row, i) => {
    const [title, text, opts] = row;
    const id = 'ev' + String(events.length + 1).padStart(3, '0');
    if (!title || typeof title !== 'string') { err(`${f}#${i} 标题无效`); return; }
    if (titles.has(title)) err(`事件重名「${title}」（${titles.get(title)} 与 ${id}）`);
    titles.set(title, id);
    if (!text) err(`${id}「${title}」缺少描述`);
    if (!Array.isArray(opts) || opts.length < 2) { err(`${id}「${title}」至少需要 2 个选项`); return; }
    const options = opts.map((o, k) => {
      const [label, p, ok, fail] = o;
      if (!label) err(`${id}「${title}」选项 ${k} 缺少文本`);
      return {
        label,
        p: typeof p === 'number' ? p : 1,
        ok: parseFx(ok),
        fail: parseFx(fail),
      };
    });
    events.push({ id, theme: f.replace(/^events-|\.js$/g, ''), title, text, options });
  });
}

console.log('—— 事件构建 ——');
console.log('事件总数:', events.length, '(应为 500)');
console.log('主题数:', new Set(events.map(e => e.theme)).size);
const optCount = events.reduce((s, e) => s + e.options.length, 0);
console.log('选项总数:', optCount);

if (events.length !== 500) err(`事件总数应为 500，实际 ${events.length}`);

fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'events.json'), JSON.stringify(events));
fs.writeFileSync(path.join(OUT, 'events.js'), 'window.EVENTS=' + JSON.stringify(events) + ';');

if (errors.length) {
  console.log(`\n✗ 错误 ${errors.length} 条：`);
  errors.slice(0, 50).forEach(e => console.log('  ' + e));
  process.exit(1);
}
console.log('\n✓ 构建成功 → web/data/events.json');
