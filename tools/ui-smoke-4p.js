// tools/ui-smoke-4p.js —— 四人局战场布局截图（正方形排布 + 中央 F 混战）
const path = require('path');
const fs = require('fs');
const PW = process.env.PLAYWRIGHT_CORE || 'playwright-core';
const { chromium } = require(PW);

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, '.workbuddy');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ executablePath: EDGE, headless: true });
  const page = await browser.newPage({ viewport: { width: 1500, height: 1000 } });
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !/ERR_FILE_NOT_FOUND/.test(m.text())) errors.push('console: ' + m.text()); });
  page.on('dialog', d => d.accept());

  await page.goto('file:///' + path.join(ROOT, 'web/index.html').replace(/\\/g, '/'));
  await page.waitForSelector('#btnStart');

  await page.click('[data-count="4"]');
  const races = ['orc', 'human', 'undead', 'elf'];
  for (let i = 0; i < 4; i++) {
    const b = await page.$(`.racebtn[data-pid="${i}"][data-race="${races[i]}"]`);
    await b.click();
  }
  await page.screenshot({ path: path.join(OUT, 'p4-1-setup.png') });
  await page.click('#btnStart');
  await page.waitForSelector('.evtitle');

  for (let i = 0; i < 10; i++) {
    for (let pid = 0; pid < 4; pid++) {
      await page.click(`.pcard[data-pid="${pid}"]`);
      await page.click('.opt >> nth=0');
    }
    await page.click('#btnReveal');
    await page.click('#btnNext');
  }

  await page.waitForSelector('.drawbar');
  await page.click('#btnToDuel');
  await page.waitForSelector('.d2-field');
  await page.screenshot({ path: path.join(OUT, 'p4-2-duel.png') });

  const layout = await page.evaluate(() => {
    const g = window.UI.getGame();
    return g.duel.fields.map(f => ({
      id: f.id, players: f.players, cycle: !!f.cycle, order: f.order || null,
    }));
  });
  console.log('战场:', JSON.stringify(layout));
  if (layout.length !== 5) { console.log('✗ 四人局应为 5 个战场，实际', layout.length); process.exit(1); }
  const f = layout.find(x => x.id === 'F');
  if (!f || !f.cycle) { console.log('✗ 未找到 F 中央战场'); process.exit(1); }
  if (f.order) { console.log('✗ F 不应再有出手顺序:', f.order); process.exit(1); }

  await browser.close();
  if (errors.length) { console.log('✗ 前端报错：'); errors.slice(0, 20).forEach(e => console.log('  ' + e)); process.exit(1); }
  console.log('✓ 四人局布局正确，截图在 .workbuddy/');
})();
