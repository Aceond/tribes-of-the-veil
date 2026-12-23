// tools/card-backup.js —— 卡池可恢复备份 / 还原 / 列表
// 用法：
//   node tools/card-backup.js backup <名称>    把当前 web/data 卡池快照到 data/card-backups/<名称>/
//   node tools/card-backup.js restore <名称>   用指定备份还原 web/data 卡池（并校验 sha256）
//   node tools/card-backup.js list             列出所有备份
//   node tools/card-backup.js verify <名称>    校验备份完整性
// 备份内容：cards.json / cards.js / races.json / races.js + manifest.json（数量、sha256、时间）
// 旧卡图（web/assets/cards 下以旧卡 ID 命名的 SVG）保持不动，还原后照常可用；
// 新卡池使用不同的 ID 前缀（x001…），不会覆盖旧卡图。
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const DATA = process.env.CARDS_DATA_DIR ? path.resolve(process.env.CARDS_DATA_DIR) : path.join(ROOT, 'web', 'data');
const BDIR = path.join(ROOT, 'data', 'card-backups');
const FILES = ['cards.json', 'cards.js', 'races.json', 'races.js'];
const sha = buf => crypto.createHash('sha256').update(buf).digest('hex');

function copyBackup(name) {
  if (!name || !/^[A-Za-z0-9._-]+$/.test(name)) {
    console.error('备份名称只能包含字母 / 数字 / . _ -');
    process.exit(1);
  }
  const dir = path.join(BDIR, name);
  if (fs.existsSync(path.join(dir, 'manifest.json'))) {
    console.error(`备份「${name}」已存在，不覆盖旧备份。换一个名称。`);
    process.exit(1);
  }
  fs.mkdirSync(dir, { recursive: true });
  const files = {};
  for (const f of FILES) {
    const src = path.join(DATA, f);
    if (!fs.existsSync(src)) continue;
    const buf = fs.readFileSync(src);
    fs.writeFileSync(path.join(dir, f), buf);
    files[f] = { bytes: buf.length, sha256: sha(buf) };
  }
  let count = 0, ids = [];
  try {
    const cards = JSON.parse(fs.readFileSync(path.join(dir, 'cards.json'), 'utf8'));
    count = cards.length;
    ids = cards.slice(0, 3).map(c => c.id);
  } catch (e) { }
  const manifest = {
    name, createdAt: new Date().toISOString(), cardCount: count, sampleIds: ids,
    source: 'web/data', files,
  };
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  console.log(`✓ 已备份当前卡池 → data/card-backups/${name}/（${count} 张）`);
  for (const f of Object.keys(files)) console.log(`  ${f}  ${files[f].bytes} B  sha256 ${files[f].sha256.slice(0, 16)}…`);
  return manifest;
}

function loadManifest(name) {
  const dir = path.join(BDIR, name);
  const mf = path.join(dir, 'manifest.json');
  if (!fs.existsSync(mf)) { console.error(`找不到备份「${name}」`); process.exit(1); }
  return { dir, manifest: JSON.parse(fs.readFileSync(mf, 'utf8')) };
}

function verifyBackup(name) {
  const { dir, manifest } = loadManifest(name);
  let ok = true;
  for (const [f, meta] of Object.entries(manifest.files || {})) {
    const p = path.join(dir, f);
    if (!fs.existsSync(p)) { console.error(`  ✗ 缺少 ${f}`); ok = false; continue; }
    const buf = fs.readFileSync(p);
    if (sha(buf) !== meta.sha256) { console.error(`  ✗ ${f} 哈希不一致`); ok = false; }
  }
  return ok;
}

function restoreBackup(name) {
  const { dir, manifest } = loadManifest(name);
  if (!verifyBackup(name)) { console.error('备份校验失败，终止还原'); process.exit(1); }
  fs.mkdirSync(DATA, { recursive: true });
  for (const f of Object.keys(manifest.files || {})) {
    fs.copyFileSync(path.join(dir, f), path.join(DATA, f));
  }
  console.log(`✓ 已用备份「${name}」还原卡池到 web/data（${manifest.cardCount} 张，备份时间 ${manifest.createdAt}）`);
}

const cmd = process.argv[2];
const arg = process.argv[3];
if (cmd === 'backup') copyBackup(arg);
else if (cmd === 'restore') restoreBackup(arg);
else if (cmd === 'verify') { const ok = verifyBackup(arg); console.log(ok ? '✓ 备份完整' : '✗ 备份损坏'); process.exit(ok ? 0 : 1); }
else if (cmd === 'list') {
  if (!fs.existsSync(BDIR)) { console.log('还没有备份'); process.exit(0); }
  for (const d of fs.readdirSync(BDIR)) {
    try {
      const m = JSON.parse(fs.readFileSync(path.join(BDIR, d, 'manifest.json'), 'utf8'));
      console.log(`${d}\t${m.cardCount} 张\t${m.createdAt}`);
    } catch (e) { }
  }
} else {
  console.log('用法：node tools/card-backup.js backup <名称> | restore <名称> | verify <名称> | list');
}
