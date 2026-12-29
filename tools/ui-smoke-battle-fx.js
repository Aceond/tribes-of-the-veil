// tools/ui-smoke-battle-fx.js —— 战斗结算动画 v2 冒烟
// 验证：① 施法时战场出现法术横幅（卡牌图 + 完整效果文字）；② 战吼触发时出现触发横幅（类型 + 效果文字）；
//       ③ 效果结果出现底部结果条 / 随从飘字；④ 右侧明细逐条列出施法 / 触发 / 效果 / 伤害；⑤ 回放结束无残留「结算中」。
const path = require('path');
const fs = require('fs');
const PW = process.env.PLAYWRIGHT_CORE || 'playwright-core';
const { chromium } = require(PW);
const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, '.workbuddy');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ executablePath: EDGE, headless: true });
  const page = await browser.newPage({ viewport: { width: 1500, height: 950 } });
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !/ERR_FILE_NOT_FOUND/.test(m.text())) errors.push('console: ' + m.text()); });
  const ok = (c, m) => { if (!c) errors.push(m); };

  await page.goto('file:///' + path.join(ROOT, 'web/index.html').replace(/\\/g, '/'));
  await page.waitForSelector('#btnStart');
  for (let i = 0; i < 3; i++) await page.click(`.racebtn[data-pid="${i}"][data-race="${['orc', 'human', 'undead'][i]}"]`);
  await page.click('#btnStart');
  await page.waitForSelector('.evtitle');

  // 快进跑团 → 补满随从 → 进入决斗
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

  // 布置：所有存活玩家每个战场都派随从；再把 A 战场的随从改成带战吼的测试效果，并给玩家1 一张法术
  const setup = await page.evaluate(() => {
    const G = window.UI.getGame(), E = window.Engine, CV = window.CardView;
    G.players.forEach(p => { p.spells = []; });
    for (const f of G.duel.fields) {
      for (const pid of f.players) {
        const p = G.players[pid]; if (!p || !p.alive) continue;
        const used = new Set();
        Object.values(G.duel.picks).forEach(o => { if (o[pid] && o[pid].minion) used.add(o[pid].minion); });
        const m = p.minions.find(x => E.minionUsable(G, pid, x) && !used.has(x.uid));
        if (m) E.assign(G, pid, f.id, m.uid);
      }
    }
    const p0 = G.players[0], p1 = G.players[1];
    const uid0 = G.duel.picks.A[0].minion, uid1 = G.duel.picks.A[1].minion;
    const m0 = p0.minions.find(x => x.uid === uid0), m1 = p1.minions.find(x => x.uid === uid1);
    m0.fx = [{ trigger: 'battlecry', op: 'weak', n: 2 }]; m0.kw = []; m0.choices = null;
    m0.text = '战吼：使敌方随从攻击力-2';
    m0.atk = 4; m0.hp = m0.maxHp = 8;
    m1.fx = [{ trigger: 'battlecry', op: 'gold', n: 2 }, { trigger: 'battlecry', op: 'heal', n: 3 }]; m1.kw = []; m1.choices = null;
    m1.text = '战吼：金币+2，己方基地回复3点生命';
    m1.atk = 3; m1.hp = m1.maxHp = 8;
    const spCard = (window.CARDS || []).find(c => c.name === '风暴之锤') || (window.CARDS || []).find(c => c.type === 'spell' && (c.fx || []).some(f => f.op === 'dmg'));
    const sp = E.makeInstance(spCard);
    p0.spells = [sp];
    E.cast(G, 0, 'A', sp.uid);
    window.UI.render();
    return { spName: sp.name, spText: sp.text, m0Name: m0.name, m1Name: m1.name, m0Text: m0.text, m1Text: m1.text };
  });

  // 回放速度按钮：默认 ×1，点击可循环切换（1→1.5→2→0.75→0.5→1），并记住选择
  const spdInit = await page.$eval('[data-playspeed]', el => el.textContent.trim());
  ok(/×1\b/.test(spdInit), '决斗界面应显示回放速度按钮（默认 ×1），实际 ' + spdInit);
  const spdSeq = [];
  for (let i = 0; i < 5; i++) { await page.click('[data-playspeed]'); spdSeq.push(await page.$eval('[data-playspeed]', el => el.textContent.trim())); }
  ok(spdSeq.some(s => /×1\.5/.test(s)) && spdSeq.some(s => /×2\b/.test(s)) && /×1\b/.test(spdSeq[4]), '点击回放速度按钮应循环切换档位并回到 ×1，实际 ' + JSON.stringify(spdSeq));

  // 冒烟本身用 2× 速度跑完回放（默认 1× 每事件 1.5s 已由上面的按钮断言覆盖）
  await page.evaluate(() => { try { localStorage.setItem('wowtribes.playSpeed', '2'); } catch (e) { } });
  await page.click('#btnResolve');
  const { drainChoices } = require('./ui-smoke-util');
  const drainP = drainChoices(page, 30000).catch(() => { });

  const seen = { cast: null, trig: null, strip: false, float: false, tag: false, lines: [], kinds: {} };
  let done = false;
  for (let i = 0; i < 1200; i++) {
    const s = await page.evaluate(() => {
      const g = window.UI.getGame();
      const res = g && g.duel && g.duel.results ? (g.duel.results.find(r => r.field === 'A') || null) : null;
      const banners = Array.from(document.querySelectorAll('#hMain .d2-field .bfx-banner')).map(b => ({
        cls: b.className,
        who: (b.querySelector('.bfx-who') || {}).textContent || '',
        name: (b.querySelector('.bfx-name') || {}).textContent || '',
        text: (b.querySelector('.bfx-text') || {}).textContent || '',
        tag: (b.querySelector('.bfx-tag') || {}).textContent || '',
      }));
      return {
        banners,
        strip: Array.from(document.querySelectorAll('#hMain .d2-field .bfx-strip')).map(x => x.textContent.trim()),
        float: Array.from(document.querySelectorAll('#hMain .d2-field .fx-float')).map(x => x.textContent.trim()),
        tag: Array.from(document.querySelectorAll('#hMain .d2-field .fx-tag')).map(x => x.textContent.trim()),
        lines: Array.from(document.querySelectorAll('#hMain .d2-report .rl')).map(x => x.textContent.trim()),
        waitBadges: document.querySelectorAll('#hMain .d2-field .badge.wait').length,
        waits: document.querySelectorAll('#hMain .d2-report .rl-wait').length,
        tlKinds: res && res.timeline ? res.timeline.map(e => e.kind) : [],
      };
    });
    for (const b of s.banners) {
      if (/bfx-cast/.test(b.cls) && !seen.cast) {
        seen.cast = b;
        await page.screenshot({ path: path.join(OUT, 'battle-fx-cast.png') });
        // 动画播放中：鼠标放到横幅卡图上应弹出卡牌内容提示
        if (!seen.tipMid) {
          const box = await page.evaluate(() => {
            const el = document.querySelector('#hMain .bfx-banner[data-card-tip]');
            if (!el) return null;
            const r = el.getBoundingClientRect();
            return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
          });
          if (box) {
            await page.mouse.move(box.x, box.y);
            await sleep(120);
            seen.tipMid = await page.evaluate(() => { const t = document.getElementById('cardTip'); return t && !t.hidden ? t.textContent : ''; });
            await page.screenshot({ path: path.join(OUT, 'battle-fx-tooltip-mid.png') });
          }
        }
      }
      if (/bfx-trig/.test(b.cls) && !seen.trig) { seen.trig = b; await page.screenshot({ path: path.join(OUT, 'battle-fx-trig.png') }); }
    }
    if (s.strip.length && !seen.strip) { seen.strip = true; await page.screenshot({ path: path.join(OUT, 'battle-fx-strip.png') }); }
    if (s.float.length) seen.float = true;
    if (s.tag.length) seen.tag = true;
    if (s.lines.length > seen.lines.length) seen.lines = s.lines;
    s.tlKinds.forEach(k => { seen.kinds[k] = (seen.kinds[k] || 0) + 1; });
    if (s.waitBadges === 0 && s.waits === 0 && s.lines.length > 0) { done = true; break; }
    await sleep(70);
  }
  await drainP;

  ok(!!seen.cast, '施放法术时应出现法术横幅（.bfx-banner.bfx-cast）');
  if (seen.cast) {
    ok(seen.cast.name.includes(setup.spName), `法术横幅应显示法术名「${setup.spName}」，实际「${seen.cast.name}」`);
    ok(seen.cast.text.includes((setup.spText || '').slice(0, 8)), `法术横幅应展示卡牌完整效果文字，实际「${seen.cast.text}」`);
    ok(/施放/.test(seen.cast.who), '法术横幅应写明施放者');
  }
  ok(!!seen.trig, '随从战吼触发时应出现触发横幅（.bfx-banner.bfx-trig）');
  if (seen.trig) {
    ok(seen.trig.name.includes(setup.m0Name) || seen.trig.name.includes(setup.m1Name), `触发横幅应显示随从名，实际「${seen.trig.name}」`);
    ok(/战吼/.test(seen.trig.tag), `触发横幅应标注「战吼」，实际「${seen.trig.tag}」`);
    ok(seen.trig.text.includes('战吼') && (seen.trig.text.includes('攻击力-2') || seen.trig.text.includes('金币+2')), `触发横幅应展示卡牌效果文字，实际「${seen.trig.text}」`);
  }
  ok(seen.strip || seen.float, '效果结果应出现底部结果条（.bfx-strip）或随从飘字（.fx-float）');
  ok(seen.tag, '施法 / 触发时应给对应随从加标签动画（.fx-tag）');
  ok(seen.kinds.cast >= 1, '结算结果时间线应包含 cast 事件');
  ok(seen.kinds.trig >= 1, '结算结果时间线应包含 trig 事件');
  ok(seen.kinds.fx >= 1, '结算结果时间线应包含 fx 事件');
  ok(seen.lines.some(l => /施放/.test(l) && l.includes(setup.spName) && l.includes((setup.spText || '').slice(0, 8))), '右侧明细应包含法术施放行与完整效果文字：' + JSON.stringify(seen.lines.slice(0, 8)));
  ok(seen.lines.some(l => /战吼/.test(l) && (l.includes(setup.m0Name) || l.includes(setup.m1Name)) && /攻击力|金币/.test(l)), '右侧明细应包含战吼触发行与卡牌效果文字：' + JSON.stringify(seen.lines.slice(0, 8)));
  ok(seen.lines.some(l => /获得 2 金币|基地/.test(l)), '右侧明细应包含效果结果行：' + JSON.stringify(seen.lines.slice(0, 10)));
  ok(done, '回放结束后所有战场应播完（不再有「结算中」徽标与等待行）');
  ok(!!seen.tipMid && /⚔|❤|速|法术/.test(seen.tipMid), '动画播放中把鼠标放到横幅卡图上应显示卡牌内容提示，实际：' + JSON.stringify(seen.tipMid));

  // 动画播放结束后：鼠标放到战场随从 / 法术条上，仍应显示卡牌内容
  const hoverTip = async sel => {
    const box = await page.evaluate(s => {
      const el = document.querySelector(s);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    }, sel);
    if (!box) return '';
    await page.mouse.move(box.x, box.y);
    await sleep(150);
    return page.evaluate(() => { const t = document.getElementById('cardTip'); return t && !t.hidden ? t.textContent : ''; });
  };
  const unitTipDone = await hoverTip('#hMain .d2-field .d2-unit[data-card-tip]');
  ok(unitTipDone.length > 4 && /⚔|❤|法术|速/.test(unitTipDone), '播放结束后悬停战场随从应显示卡牌内容提示，实际：' + JSON.stringify(unitTipDone));
  await page.screenshot({ path: path.join(OUT, 'battle-fx-tooltip-done.png') });
  const spTipDone = await hoverTip('#hMain .d2-field .d2-sp[data-card-tip]');
  ok(spTipDone.length > 4 && /法术|速/.test(spTipDone), '播放结束后悬停法术条应显示法术卡内容，实际：' + JSON.stringify(spTipDone));

  await page.screenshot({ path: path.join(OUT, 'battle-fx-done.png') });
  await browser.close();
  if (errors.length) { errors.forEach(e => console.log('  ✗ ' + e)); console.log(`✗ ${errors.length} 项失败`); process.exit(1); }
  console.log('✓ 战斗结算动画冒烟通过（施法/触发横幅 + 效果文字 + 结果条 + 明细）');
})();
