// tools/ui-smoke-stable.js —— 页面「不跳动」回归：重绘时 DOM 节点与滚动位置必须保持
// 覆盖：① 同一状态重复渲染不替换节点；② 战报滚动位置不被重置；③ 决斗逐条结算动画播放期间节点不重建、滚动不跳。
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
  const ok = (c, m) => { if (!c) errors.push(m); };

  await page.goto('file:///' + path.join(ROOT, 'web/index.html').replace(/\\/g, '/'));
  if (process.env.STABLE_CONTROL === '1') {
    // 反向对照：关掉增量重绘，确认本测试确实能抓到「整块重建导致跳动」
    await page.evaluate(() => {
      const proto = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML');
      ['#hMain', '#players', '#steps', '#hLog'].forEach(sel => { const el = document.querySelector(sel); if (el) { delete el.__wbMorph; Object.defineProperty(el, 'innerHTML', proto); } });
      window.CardView.morphify = () => { };
      window.CardView.setListHTML = (el, html) => { if (el) el.innerHTML = html; };
    });
  }
  await page.waitForSelector('#btnStart');
  for (let i = 0; i < 3; i++) await page.click(`.racebtn[data-pid="${i}"][data-race="${['orc', 'human', 'undead'][i]}"]`);
  await page.click('#btnStart');
  await page.waitForSelector('.evtitle');

  // 快进跑团
  await page.evaluate(() => {
    const G = window.UI.getGame(), E = window.Engine, A = window.Actions;
    let guard = 0;
    while (G.phase === 'adventure' && guard++ < 40) {
      for (const p of G.players) if (p.alive && G.adventure.choices[p.id] === undefined) A.run(E, G, 'choose', p.id, { optIdx: 0 }, {});
      A.run(E, G, 'revealEvent', null, {}, { host: true });
      A.run(E, G, 'nextEvent', null, {}, { host: true });
    }
    window.UI.render();
  });
  await page.waitForSelector('.drawbar');

  // 备战：每人补满 10 格随从
  await page.evaluate(() => {
    const G = window.UI.getGame(), E = window.Engine;
    for (const p of G.players) {
      let guard = 0;
      while (E.minionSlotCount(p.minions) < E.MINION_CAP && guard++ < 80) {
        if (p.pendingCard) { E.sellPending(G, p.id); continue; }
        if (p.discardNeed > 0) { E.discardMinion(G, p.id, p.minions[0].uid); continue; }
        const r = E.draw(G, p.id, 'minion');
        if (!r.ok) {
          if (p.spells[0]) E.sell(G, p.id, p.spells[0].uid);
          else if (p.equips[0]) E.sell(G, p.id, p.equips[0].uid);
          else break;
        }
      }
    }
    window.UI.render();
  });
  page.on('dialog', d => d.accept());
  await page.click('#btnToDuel');
  await page.waitForSelector('.d2-field');

  // ① / ②：重复渲染不替换节点、战报滚动不重置
  const before = await page.evaluate(() => {
    const f = document.querySelector('#hMain .d2-field');
    window.__probe = f;
    const lg = document.querySelector('#hLog');
    lg.scrollTop = Math.min(80, Math.max(0, lg.scrollHeight - lg.clientHeight));
    window.__logTop = lg.scrollTop;
    window.__scrollY = window.scrollY;
    const card = document.querySelector('#hMain .card');
    window.__card = card;
    return { has: !!f, logTop: lg.scrollTop, logH: lg.scrollHeight };
  });
  ok(before.has, '决斗界面应存在战场块');
  await page.evaluate(() => { window.UI.render(); window.UI.render(); });
  const after = await page.evaluate(() => {
    const f = document.querySelector('#hMain .d2-field');
    const lg = document.querySelector('#hLog');
    return { same: f === window.__probe, sameCard: document.querySelector('#hMain .card') === window.__card, logTop: lg.scrollTop, expect: window.__logTop, scrollY: window.scrollY, expectY: window.__scrollY };
  });
  ok(after.same, '重复渲染后战场块节点应保持同一对象（不应整块重建）');
  ok(after.sameCard, '重复渲染后卡牌节点应保持同一对象');
  ok(after.logTop === after.expect, `战报滚动位置应保持（${after.expect}），实际 ${after.logTop}`);
  ok(after.scrollY === after.expectY, `页面滚动位置应保持（${after.expectY}），实际 ${after.scrollY}`);

  // ③：逐条结算动画期间节点与滚动稳定
  await page.evaluate(() => {
    const G = window.UI.getGame(), E = window.Engine;
    for (const f of G.duel.fields) for (const pid of f.players) {
      const p = G.players[pid]; if (!p || !p.alive) continue;
      const used = new Set();
      Object.values(G.duel.picks).forEach(o => { if (o[pid] && o[pid].minion) used.add(o[pid].minion); });
      const m = p.minions.find(x => E.minionUsable(G, pid, x) && !used.has(x.uid));
      if (m) E.assign(G, pid, f.id, m.uid);
    }
    window.UI.render();
  });
  await page.evaluate(() => {
    window.__probe2 = document.querySelector('#hMain .d2-field');
    const lg = document.querySelector('#hLog');
    lg.scrollTop = Math.min(80, Math.max(0, lg.scrollHeight - lg.clientHeight));
    window.__logTop2 = lg.scrollTop;
  });
  await page.click('#btnResolve');
  const pDrain = require('./ui-smoke-util').drainChoices(page, 10000);
  let replaced = 0, jumped = 0, samples = 0;
  for (let i = 0; i < 12; i++) {
    await page.waitForTimeout(400);
    const s = await page.evaluate(() => {
      const f = document.querySelector('#hMain .d2-field');
      const lg = document.querySelector('#hLog');
      return { same: f === window.__probe2, logTop: lg.scrollTop, expect: window.__logTop2 };
    });
    samples++;
    if (!s.same) replaced++;
    if (s.expect > 2 && s.logTop === 0) jumped++;
  }
  await pDrain;
  ok(replaced === 0, `结算动画期间战场块节点被重建 ${replaced}/${samples} 次`);
  ok(jumped === 0, `结算动画期间战报滚动被重置 ${jumped}/${samples} 次`);
  await page.screenshot({ path: path.join(OUT, 'stable-resolved.png') });

  await browser.close();
  if (errors.length) { errors.forEach(e => console.log('  ✗ ' + e)); console.log(`✗ ${errors.length} 项失败`); process.exit(1); }
  console.log('✓ 重绘稳定性冒烟通过（节点不重建、滚动不跳动）');
})();
