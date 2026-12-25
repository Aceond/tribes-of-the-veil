// tools/ui-smoke.js —— 用 playwright-core 驱动本机 Edge，把三个阶段点一遍并截图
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
  const page = await browser.newPage({ viewport: { width: 1500, height: 950 } });
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !/ERR_FILE_NOT_FOUND/.test(m.text())) errors.push('console: ' + m.text()); });

  await page.goto('file:///' + path.join(ROOT, 'web/index.html').replace(/\\/g, '/'));
  await page.waitForSelector('#btnStart');

  // 开局
  const raceBtns = await page.$$('.racebtn');
  for (let i = 0; i < 3; i++) {
    const b = await page.$(`.racebtn[data-pid="${i}"][data-race="${['orc', 'human', 'undead'][i]}"]`);
    await b.click();
  }
  await page.screenshot({ path: path.join(OUT, 'smoke-1-setup.png') });
  await page.click('#btnStart');
  await page.waitForSelector('.evtitle');

  // 跑团 10 个事件
  let optTops = null;
  for (let i = 0; i < 10; i++) {
    for (let pid = 0; pid < 3; pid++) {
      await page.click(`.pcard[data-pid="${pid}"]`);
      await page.click('.opt >> nth=0');
    }
    // 固定选项位置：不同事件正文长短不同，但四个选项的落点必须一致
    const tops = await page.$$eval('#hMain .opt', els => els.map(e => Math.round(e.getBoundingClientRect().top)));
    if (optTops === null) optTops = tops;
    else if (tops.length !== optTops.length || tops.some((v, k) => Math.abs(v - optTops[k]) > 1)) {
      errors.push(`事件 ${i + 1} 选项位置漂移：${JSON.stringify(tops)} vs ${JSON.stringify(optTops)}`);
    }
    if (i === 0) await page.screenshot({ path: path.join(OUT, 'smoke-2-adventure.png') });
    await page.click('#btnReveal');
    if (i === 0) await page.screenshot({ path: path.join(OUT, 'smoke-3-revealed.png') });
    await page.click("#btnNext"); console.log("事件", i+1, await page.evaluate(()=>window.UI.getGame().phase));
  }

  // 备战
  console.log('phase now', await page.evaluate(()=>window.UI.getGame().phase)); console.log('errors', errors); await page.waitForSelector('.drawbar');
  // 新规则：不再自动补齐随从，每个人必须自己带满 10 格随从才能进入决斗
  const slotsOf = pid => page.evaluate(id => {
    const g = window.UI.getGame();
    const p = g && g.players[id];
    if (!p) return null;
    let s = 0; const types = new Set();
    for (const m of p.minions || []) { if (m.synth && m.synth.type) types.add(m.synth.type); else s++; }
    return { slots: s + types.size, pending: !!p.pendingCard, canDraw: p.gold >= (g.cfg.drawCost || 2) || !!p.freeDraws };
  }, pid);
  const anyShort = await page.evaluate(() => {
    const g = window.UI.getGame();
    return g.players.some(p => {
      let s = 0; const types = new Set();
      for (const m of p.minions || []) { if (m.synth && m.synth.type) types.add(m.synth.type); else s++; }
      return s + types.size < 10;
    });
  });
  if (anyShort) {
    const dis = await page.$eval('#btnToDuel', b => b.disabled);
    if (!dis) errors.push('未带满 10 格随从时「结束备战，进入决斗」按钮应禁用');
  }
  for (let pid = 0; pid < 3; pid++) {
    await page.click(`.pcard[data-pid="${pid}"]`);
    let guard = 0, full = false;
    while (guard++ < 25) {
      const st = await slotsOf(pid);
      if (st && st.slots >= 10) { full = true; break; }
      if (st && st.pending) {
        const rb = await page.$('#hMain [data-replace]');
        if (rb) { await rb.click(); continue; }
        break;
      }
      if (st && !st.canDraw) {
        const sb = await page.$('#hMain [data-sell]');
        if (sb) { await sb.click(); continue; }
        break;
      }
      const b = await page.$('#hMain [data-pool="minion"]');
      if (!b || await b.evaluate(el => el.disabled)) break;
      await b.click();
    }
    if (!full) errors.push(`玩家 ${pid + 1} 未能带满 10 格随从进入决斗`);
  }
  // 补满后给当前玩家再抽装备/法术用于展示（不影响 10 格随从）
  for (const pool of ['equip', 'spell']) {
    const b = await page.$(`#hMain [data-pool="${pool}"]`);
    if (b && !(await b.evaluate(el => el.disabled))) await b.click();
  }
  await page.screenshot({ path: path.join(OUT, 'smoke-4-prep.png') });

  // 装备：点装备 → 点随从
  const eq = await page.$('.grid.small .card');
  if (eq) {
    await eq.click();
    const mn = await page.$('.grid:not(.small) .card');
    if (mn) await mn.click();
  }
  // 升级
  const up = await page.$('[data-up]');
  if (up) await up.click();
  await page.screenshot({ path: path.join(OUT, 'smoke-5-prep2.png') });

  page.on('dialog', d => d.accept());
  await page.waitForFunction(() => { const b = document.querySelector('#btnToDuel'); return b && !b.disabled; }, { timeout: 4000 }).catch(() => { errors.push('全员带满 10 格随从后进入决斗按钮应可用'); });
  await page.click('#btnToDuel');
  await page.waitForSelector('.d2-field');

  // 决斗：每人每战场派一个
  async function assignAll() {
    for (let pid = 0; pid < 3; pid++) {
      await page.click(`.d2-pill[data-selpid="${pid}"]`);
      const fields = await page.$$('.d2-mine');
      for (let k = 0; k < fields.length; k++) {
        const cards = await page.$$('.d2-minions .card:not(.cooling)');
        if (!cards.length) break;
        await cards[k % cards.length].click();
        const fs2 = await page.$$('.d2-mine');
        await fs2[k].click();
      }
    }
  }
  // 派遣校验：未派满时揭晓按钮禁用并提示谁还差哪个战场
  const pre = await page.evaluate(() => ({ disabled: document.querySelector('#btnResolve').disabled, tip: document.querySelector('.d2-tip').textContent.trim() }));
  if (!pre.disabled || !/派遣不能空放/.test(pre.tip)) { console.log('✗ 空放校验未生效：', JSON.stringify(pre)); errors.push('空放校验未生效'); }
  await page.screenshot({ path: path.join(OUT, 'smoke-6-duel-empty.png') });
  await assignAll();
  const post = await page.evaluate(() => ({ disabled: document.querySelector('#btnResolve').disabled, tip: document.querySelector('.d2-tip').textContent.trim() }));
  if (post.disabled) { console.log('✗ 全员派满后揭晓按钮仍禁用：', JSON.stringify(post)); errors.push('派满后按钮仍禁用'); }
  await page.screenshot({ path: path.join(OUT, 'smoke-6-duel.png') });
  await page.click('#btnResolve');
  await require('./ui-smoke-util').drainChoices(page, 20000);
  // 逐场揭晓：1s 一个战场，等所有战场亮完（无“结算中”等待徽标）再看结果
  await page.waitForFunction(() => {
    const fs = document.querySelectorAll('#hMain .d2-field');
    return fs.length > 0 && Array.from(fs).every(f => !f.querySelector('.badge.wait'));
  }, { timeout: 25000 }).catch(() => { });
  await page.waitForTimeout(700);   // 等最后一场入场动画播完
  await page.screenshot({ path: path.join(OUT, 'smoke-7-resolved.png') });

  const state = await page.evaluate(() => {
    const g = window.UI.getGame();
    return { phase: g.phase, round: g.duel.round, sub: g.duel.sub, hp: g.players.map(p => p.hp), minions: g.players.map(p => p.minions.length) };
  });
  console.log('状态:', JSON.stringify(state));

  // 图鉴
  await page.click('#btnDex');
  await page.waitForSelector('.dexgrid');
  await page.screenshot({ path: path.join(OUT, 'smoke-8-dex.png') });
  const first = await page.$('.dexgrid .card');
  if (first) { await first.click(); await page.screenshot({ path: path.join(OUT, 'smoke-9-editor.png') }); }

  await browser.close();
  if (errors.length) { console.log('✗ 前端报错：'); errors.slice(0, 20).forEach(e => console.log('  ' + e)); process.exit(1); }
  console.log('✓ UI 冒烟通过，截图在 .workbuddy/');
})();
