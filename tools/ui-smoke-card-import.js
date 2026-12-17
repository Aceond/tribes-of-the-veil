// tools/ui-smoke-card-import.js —— 卡牌导入器：打开 / 编译预览 / 报错 / 导入 / 删除 / 事件导入器不受影响
const path = require('path');
const fs = require('fs');
const PW = process.env.PLAYWRIGHT_CORE || 'playwright-core';
const { chromium } = require(PW);
const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, '.workbuddy');

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
  const page = await browser.newPage({ viewport: { width: 1500, height: 1000 } });
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !/ERR_FILE_NOT_FOUND/.test(m.text())) errors.push('console: ' + m.text()); });
  page.on('dialog', d => d.accept());

  await page.goto('file:///' + path.join(ROOT, 'web/index.html').replace(/\\/g, '/'));
  await page.waitForSelector('#btnCardImport');
  await page.click('#btnCardImport');
  await page.waitForSelector('#cimpText');
  await page.screenshot({ path: path.join(OUT, 'card-imp-1-open.png') });

  // 编译示例
  await page.click('#cimpPreview');
  await page.waitForSelector('.cds-card');
  const preview = await page.evaluate(() => ({
    cards: document.querySelectorAll('.cds-card').length,
    ok: (document.querySelector('.imp-ok') || {}).textContent || '',
    imgs: [...document.querySelectorAll('.cds-face img')].map(i => i.getAttribute('src').slice(0, 24)),
  }));
  if (preview.cards !== 3 || !/3 张卡牌/.test(preview.ok) || !preview.imgs.every(s => s.startsWith('data:image/svg+xml'))) {
    errors.push('示例预览异常：' + JSON.stringify(preview));
  }
  await page.screenshot({ path: path.join(OUT, 'card-imp-2-preview.png') });

  // 报错场景
  await page.fill('#cimpText', '卡牌: 坏卡\n类型: 随从\n种族: orc\n稀有度: c\n攻击: 99\n效果: kb:dmg2\n');
  await page.click('#cimpPreview');
  await page.waitForSelector('.imp-err');
  await page.screenshot({ path: path.join(OUT, 'card-imp-3-error.png') });

  // 回示例并导入
  await page.click('#cimpSample');
  await page.waitForSelector('.cds-card');
  await page.click('#cimpSave');
  await page.waitForSelector('.imp-status.good');
  await page.waitForSelector('[data-cdelid]');
  const saved = await page.evaluate(() => ({
    ls: JSON.parse(localStorage.getItem('wowtribes.customCards') || '[]').map(c => c.id + ':' + c.name),
    pool: window.CARDS.filter(c => c.custom).map(c => c.name),
    indexed: window.CARDS.filter(c => c.custom).every(c => !!window.CARD_BY_ID[c.id]),
    list: [...document.querySelectorAll('[data-cdelid]')].length,
  }));
  console.log('保存结果:', JSON.stringify(saved));
  if (saved.ls.length !== 3 || saved.pool.length !== 3 || !saved.indexed || saved.list !== 3) errors.push('导入保存异常：' + JSON.stringify(saved));
  await page.screenshot({ path: path.join(OUT, 'card-imp-4-saved.png') });

  // 删除 1 张（删列表最后一张，保留「雪原狼骑」给图鉴检查）
  await page.evaluate(() => { const xs = document.querySelectorAll('[data-cdelid]'); xs[xs.length - 1].click(); });
  await page.waitForFunction(() => document.querySelectorAll('[data-cdelid]').length === 2);
  const afterDel = await page.evaluate(() => ({
    ls: JSON.parse(localStorage.getItem('wowtribes.customCards') || '[]').length,
    pool: window.CARDS.filter(c => c.custom).length,
  }));
  console.log('删除后:', JSON.stringify(afterDel));
  if (afterDel.ls !== 2 || afterDel.pool !== 2) errors.push('删除自定义卡异常：' + JSON.stringify(afterDel));

  // 同名覆盖（改示例中剩余卡的攻击）—— 先把第三张恢复导入，验证事件导入器仍可打开
  await page.click('#cimpClose');
  await page.click('#btnEventImport');
  await page.waitForSelector('#impText');
  await page.click('#impPreview');
  await page.waitForSelector('.imp-ok');
  await page.click('#impClose');

  // 图鉴里应能搜到导入卡
  await page.click('#btnDex');
  await page.waitForSelector('.dexgrid');
  const dexHTML = await page.$eval('.dexgrid', el => el.textContent);
  if (!/雪原狼骑/.test(dexHTML)) errors.push('图鉴未显示导入卡「雪原狼骑」');

  await browser.close();
  if (errors.length) { console.log('✗ 失败：'); errors.slice(0, 10).forEach(e => console.log('  · ' + e)); process.exit(1); }
  console.log('✓ 卡牌导入器 UI 冒烟通过，截图在 .workbuddy/');
})();
