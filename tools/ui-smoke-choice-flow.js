// tools/ui-smoke-choice-flow.js —— 离线 UI 冒烟：卡牌「抉择」弹窗由玩家选择 + 决斗结算流程逐条动画
const path = require('path');
const fs = require('fs');
const PW = process.env.PLAYWRIGHT_CORE || 'playwright-core';
const { chromium } = require(PW);
const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, '.workbuddy');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const sleep = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log('  ✗ ' + m); } };

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ executablePath: EDGE, headless: true });
  const page = await browser.newPage({ viewport: { width: 1500, height: 950 } });
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !/ERR_FILE_NOT_FOUND/.test(m.text())) errors.push('console: ' + m.text()); });
  try {
    await page.goto('file:///' + path.join(ROOT, 'web/index.html').replace(/\\/g, '/'));
    await page.evaluate(() => { try { localStorage.setItem('wowtribes.playSpeed', '2'); } catch (e) {} });
    await page.waitForSelector('#btnStart');
    for (let i = 0; i < 3; i++) await page.click(`.racebtn[data-pid="${i}"][data-race="${['orc', 'human', 'undead'][i]}"]`);
    await page.click('#btnStart');
    await page.waitForSelector('.evtitle');
    for (let i = 0; i < 10; i++) {
      for (let pid = 0; pid < 3; pid++) { await page.click(`.pcard[data-pid="${pid}"]`); await page.click('.opt >> nth=0'); }
      await page.click('#btnReveal'); await page.click('#btnNext');
    }
    await page.waitForSelector('.drawbar');
    // 补满 10 格随从
    const slotsOf = pid => page.evaluate(id => {
      const g = window.UI.getGame(); const p = g && g.players[id]; if (!p) return null;
      let s = 0; const types = new Set();
      for (const m of p.minions || []) { if (m.synth && m.synth.type) types.add(m.synth.type); else s++; }
      return { slots: s + types.size, pending: !!p.pendingCard, canDraw: p.gold >= (g.cfg.drawCost || 2) || !!p.freeDraws };
    }, pid);
    for (let pid = 0; pid < 3; pid++) {
      await page.click(`.pcard[data-pid="${pid}"]`);
      let guard = 0;
      while (guard++ < 30) {
        const st = await slotsOf(pid);
        if (st && st.slots >= 10) break;
        if (st && st.pending) { const rb = await page.$('#hMain [data-replace]'); if (rb) { await rb.click(); continue; } break; }
        if (st && !st.canDraw) { const sb = await page.$('#hMain [data-sell]'); if (sb) { await sb.click(); continue; } break; }
        const b = await page.$('#hMain [data-pool="minion"]');
        if (!b || await b.evaluate(el => el.disabled)) break;
        await b.click();
      }
    }
    page.on('dialog', d => d.accept());
    await page.click('#btnToDuel');
    await page.waitForSelector('.d2-field');

    // 全员派满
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
    await assignAll();

    // 注入一张带「抉择」的随从（年幼的安度因 x010：3 选 1）并派到 A 场，验证弹窗真正让玩家选
    await page.evaluate(() => {
      const g = window.UI.getGame();
      const card = window.CARD_BY_ID['x010'];
      const inst = window.Engine.makeInstance(card);
      g.players[0].minions.push(inst);
      window.UI.setGame(g);
    });
    await page.click('.d2-pill[data-selpid="0"]');
    await page.evaluate(() => window.__choiceUid = window.UI.getGame().players[0].minions.find(m => m.cardId === 'x010').uid);
    const choiceUid = await page.evaluate(() => window.__choiceUid);
    // 点选该抉择随从卡（避免冷却中）
    await page.evaluate(uid => {
      const cards = Array.from(document.querySelectorAll('.d2-minions .card'));
      const el = cards.find(c => c.dataset.uid === uid);
      if (el) el.click();
    }, choiceUid);
    await page.click('.d2-mine[data-fid="A"]');
    // #7：派遣时不弹窗、不预选；结算触发到该卡才出现内联抉择面板
    await sleep(250);
    ok(!(await page.$('.choice-mask')) && !(await page.$('[data-bchoice]')), '派遣抉择卡时不应立刻弹出选择框（改为战斗结算触发时选择）');
    const pkBefore = await page.evaluate(() => window.UI.getGame().duel.picks.A[0]);
    ok(pkBefore && pkBefore.minion === choiceUid && !pkBefore.choice, '派遣后只记录随从派遣，不预写 choices 索引');

    // 结算流程逐条动画：揭晓后伤害明细逐条增加；遇到抉择暂停在内联面板
    await page.click('#btnResolve');
    await page.waitForSelector('[data-bchoice]', { timeout: 8000 });
    ok(await page.$eval('#btnNextSub', el => el.disabled), '抉择未完成时「下一个小回合」按钮应禁用');
    const bInfo = await page.evaluate(() => ({
      mine: !!document.querySelector('[data-bchoice].mine'),
      opts: Array.from(document.querySelectorAll('[data-bchoice] .bco')).map(e => e.textContent.trim()),
      fieldABadge: (Array.from(document.querySelectorAll('#hMain .d2-field')).find(f => f.querySelector('.d2-letter') && f.querySelector('.d2-letter').textContent === 'A') || {}).textContent || '',
      tileText: document.querySelector('#hMain') ? document.querySelector('#hMain').textContent : '',
    }));
    ok(bInfo.mine && bInfo.opts.length === 3 && /基地回复 3 血/.test(bInfo.opts.join('|')), '结算触发抉择时内联面板列出 3 个选项，实际 ' + JSON.stringify(bInfo.opts));
    ok(/等待抉择/.test(bInfo.fieldABadge) && !/未派遣/.test(bInfo.fieldABadge), '暂停战场显示参战随从与「等待抉择」徽标，不误报未派遣');
    await page.screenshot({ path: path.join(OUT, 'choice-dialog.png') });
    await page.click('[data-bchoice] .bco[data-bco="1"]');
    await page.waitForFunction(() => { const d = window.UI.getGame().duel; return d.revealed && !d.pendingChoice && !d.resolving; }, null, { timeout: 8000 });
    const { drainChoices } = require('./ui-smoke-util');
    await drainChoices(page, 8000);
    await sleep(120);
    const snap = async () => page.evaluate(() => {
      const g = window.UI.getGame();
      const fields = document.querySelectorAll('#hMain .d2-field');
      const fieldsShown = Array.from(fields).filter(f => f.classList.contains('just-revealed') || f.classList.contains('ended')).length;
      return {
        revealed: !!(g && g.duel && g.duel.revealed),
        lines: document.querySelectorAll('#hMain .d2-report .rl').length,
        waits: document.querySelectorAll('#hMain .d2-report .rl-wait').length,
        waitBadges: document.querySelectorAll('#hMain .d2-field .badge.wait').length,
        inlineAnimated: document.querySelectorAll('#hMain .d2-report .rl.line-in').length,
      };
    });
    const seenLines = new Set();
    let sawProgress = false, sawLineIn = false, maxLines = 0;
    for (let i = 0; i < 320; i++) {
      const s = await snap();
      if (s.revealed) {
        seenLines.add(s.lines);
        if (s.inlineAnimated > 0) sawLineIn = true;
        maxLines = Math.max(maxLines, s.lines);
        if (i > 0 && s.lines > 0 && s.waits > 0) sawProgress = true;
        if (s.lines > 0 && s.waitBadges === 0) break;
      }
      await sleep(160);
    }
    ok(seenLines.size >= 2, '结算明细应随时间逐条出现（观察到 ' + seenLines.size + ' 个不同条数：' + Array.from(seenLines).join('→') + '）');
    ok(sawLineIn, '逐条出现时应带当前条高亮入场动画（.rl.line-in）');
    const done = await snap();
    ok(done.waitBadges === 0 && done.waits === 0, '播完后所有战场的胜负徽标/明细应完整显示（不再有结算中）');
    ok(await page.$('#btnConfirmSettle') !== null, '结算完成后出现「确认本场结果」按钮（#6 不再自动推进）');
    await sleep(350);
    await page.screenshot({ path: path.join(OUT, 'choice-flow-resolved.png') });
    const logTxt = await page.evaluate(() => (window.UI.getGame().log || []).join('\n'));
    ok(/年幼的安度因」抉择：基地回复 3 血/.test(logTxt), '结算日志应记录玩家所选的抉择项');
    ok(!/年幼的安度因」抉择：\+2 攻击/.test(logTxt), '不应再自动执行未选择的第 1 项');
    const hp0 = await page.evaluate(() => window.UI.getGame().players[0].hp);
    ok(typeof hp0 === 'number', '结算后基地血量可读');

    console.log(errors.length ? '前端报错：' : '无前端报错');
    errors.slice(0, 10).forEach(e => console.log('  ' + e));
    if (errors.length) fails++;
  } catch (e) {
    fails++;
    console.log('冒烟异常：', e.message.split('\n')[0]);
  } finally {
    await browser.close();
  }
  console.log(fails ? `✗ ${fails} 项失败` : '✓ 抉择弹窗与结算流程动画 UI 冒烟通过');
  process.exit(fails ? 1 : 0);
})();
