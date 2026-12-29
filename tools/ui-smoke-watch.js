// tools/ui-smoke-watch.js —— 观战系统 + 跑团历史 UI 冒烟（主持台 / 玩家 / 观战者三端）
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');
const PW = process.env.PLAYWRIGHT_CORE || 'playwright-core';
const { chromium } = require(PW);

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, '.workbuddy');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 8900 + Math.floor(Math.random() * 80);
const BASE = `http://127.0.0.1:${PORT}`;
const ROOM_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-watch-ui-'));
const sleep = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log('  ✗ ' + m); } };

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const srv = spawn(process.execPath, [path.join(ROOT, 'server', 'server.js'), String(PORT)], {
    cwd: ROOT, env: Object.assign({}, process.env, { ROOMS_DIR: ROOM_DIR, ROOM_FILE: path.join(ROOM_DIR, 'legacy.json') }),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let srvLog = '';
  srv.stdout.on('data', d => srvLog += d);
  srv.stderr.on('data', d => srvLog += d);
  let browser;
  const errors = [];
  try {
    for (let i = 0; i < 80; i++) {
      try { const r = await fetch(BASE + '/api/meta'); if (r.ok) break; } catch (e) { }
      await sleep(120);
    }
    browser = await chromium.launch({ executablePath: EDGE, headless: true });
    const mk = async (w, h, tag) => {
      const ctx = await browser.newContext({ viewport: { width: w, height: h } });
      await ctx.addInitScript(() => { window.WOW_PLAY_SPEED = 3; });   // 冒烟用 3× 回放，避免默认 1.5s/事件 拖慢测试
      const page = await ctx.newPage();
      page.on('pageerror', e => errors.push(`[${tag}] pageerror: ${e.message}`));
      page.on('console', m => { if (m.type() === 'error' && !/favicon|404|ERR_FILE_NOT_FOUND/.test(m.text())) errors.push(`[${tag}] console: ${m.text()}`); });
      page.on('dialog', d => d.accept());
      return page;
    };
    console.log('—— 观战 / 跑团历史 UI 冒烟 ——');
    const host = await mk(1400, 900, 'host');
    await host.goto(BASE + '/');
    await host.waitForSelector('#gateHostName', { timeout: 8000 });
    await host.fill('#gateHostName', '房主');
    await host.click('#gateCreate');
    await host.waitForSelector('.lobbyhead', { timeout: 8000 });
    await sleep(250);
    const code = (await host.$eval('.roomcode b', el => el.textContent)).trim();
    ok(/^[0-9A-F]{6}$/.test(code), '应生成房间码');
    // 玩家加入
    const p1 = await mk(430, 880, 'p1');
    await p1.goto(BASE + '/');
    await p1.waitForSelector('#gateJoinCode', { timeout: 8000 });
    await p1.fill('#gateJoinCode', code);
    await p1.fill('#gateJoinName', '阿狗');
    await p1.click('#gateJoin');
    await p1.waitForSelector('#pMain .racegrid', { timeout: 8000 });
    // 观战者通过首页「观战」进入
    const w1 = await mk(1200, 850, 'watch');
    await w1.goto(BASE + '/');
    await w1.waitForSelector('#gateWatchCode', { timeout: 8000 });
    await w1.fill('#gateWatchCode', code);
    await w1.fill('#gateWatchName', '观众甲');
    await w1.click('#gateWatch');
    await w1.waitForFunction(() => /观战/.test(document.querySelector('#pTitle').textContent), { timeout: 8000 });
    await w1.waitForFunction(() => /大厅/.test(document.querySelector('#pMain').textContent), { timeout: 8000 });
    ok(/观战/.test(await w1.textContent('#pMain')), '观战端大厅应显示观战中');
    ok(await w1.evaluate(() => !document.querySelector('#pMain [data-race]')), '观战端不应有种族选择按钮');
    // 观战者应出现在主持台大厅观战列表
    await host.waitForFunction(() => /观众甲/.test(document.body.textContent), { timeout: 5000 });
    ok(true, '主持台大厅应显示观战者');

    // 选种族开局
    await host.click('[data-seat-race="0"][data-race="orc"]'); await sleep(150);
    await p1.locator('[data-race="human"]').click(); await sleep(300);
    await host.click('#btnStart');
    await host.waitForSelector('.evtitle', { timeout: 8000 });
    await p1.waitForSelector('.evtitle', { timeout: 8000 });
    await w1.waitForSelector('.evtitle', { timeout: 8000 });
    await sleep(250);
    ok(await w1.evaluate(() => Array.from(document.querySelectorAll('#pMain .opt')).every(b => b.disabled)), '观战端事件选项应全部禁用（只读）');

    // 跑团：主持台代自己选，玩家选，观战者看不到别人的暗置选择
    await host.click('#hMain .opt >> nth=0');
    await p1.click('.opt >> nth=0');
    await sleep(350);
    const wText = await w1.textContent('#pMain');
    ok(/已选择/.test(wText) || /未选择/.test(wText), '观战端应只显示谁已选择');
    await host.click('#btnReveal');
    await host.waitForFunction(() => { const g = window.UI.getGame(); return g && g.adventure.revealed; }, { timeout: 6000 });
    await sleep(350);
    // 主持台历史弹窗
    await host.click('#btnHist, #btnHistPrep'); await sleep(300);
    await host.waitForSelector('.histlist .hist-item', { timeout: 4000 });
    const hTxt = await host.textContent('#modalBody');
    ok(/跑团历史/.test(hTxt) && /房主/.test(hTxt) && /阿狗/.test(hTxt), '主持台跑团历史应列出所有玩家与选择结果');
    await host.click('#histClose');
    // 玩家端历史弹窗
    await p1.click('#pHistBtn'); await sleep(300);
    await p1.waitForSelector('.histlist .hist-item', { timeout: 4000 });
    const pTxt = await p1.textContent('#modalBody');
    ok(/跑团历史/.test(pTxt) && /阿狗/.test(pTxt), '玩家端跑团历史应可查看事件与选择');
    await p1.click('#phistClose');
    // 观战端：揭晓后可看到结果与历史
    await w1.waitForFunction(() => /已揭晓/.test(document.querySelector('#pMain').textContent) && document.querySelectorAll('#pMain .pickrow.ok').length >= 1, { timeout: 5000 });
    await w1.click('#pHistBtn'); await sleep(300);
    await w1.waitForSelector('.histlist .hist-item', { timeout: 4000 });
    ok(/阿狗/.test(await w1.textContent('#modalBody')), '观战端应能查看已揭晓的跑团历史');
    await w1.click('#phistClose');
    // 观战端不能操作：直接调用 Net.act 也应被服务端拒绝
    const actRes = await w1.evaluate(async () => {
      try { return await Net.act('choose', { optIdx: 0 }); } catch (e) { return { ok: false, err: String(e) }; }
    });
    ok(!actRes || actRes.ok === false, '观战端动作应被拒绝');
    // 玩家查看观战端状态里没有任何玩家手牌数据
    const leaks = await w1.evaluate(() => {
      const g = window.Player && window.Player.getGame ? window.Player.getGame() : null;
      return g ? { cards: g.players.some(p => (p.minions || []).length || (p.spells || []).length || (p.equips || []).length), hidden: g.players.every(p => p.handHidden) } : null;
    });
    ok(!leaks || leaks.cards === false, '观战端状态不应包含任何玩家手牌');
    ok(!errors.length, '不应有前端报错：' + errors.slice(0, 3).join(' | '));
    // ── 推进到备战 → 决斗，验证观战端决斗视图（只读、揭晓后看结果） ──
    for (let e = 1; e < 10; e++) {
      const preN = await host.$('#btnNext');
      if (preN) { await preN.click(); await sleep(300); }
      await host.waitForSelector('#hMain .opt:not([disabled])', { timeout: 6000 });
      await host.locator('#hMain .opt:not([disabled])').first().click();
      await p1.waitForSelector('.opt:not([disabled])', { timeout: 6000 });
      await p1.locator('.opt:not([disabled])').first().click();
      await sleep(300);
      await host.waitForFunction(() => { const b = document.querySelector('#btnReveal'); return b && !b.disabled; }, { timeout: 6000 }).catch(() => { });
      await host.click('#btnReveal').catch(() => { });
      await host.waitForFunction(() => { const g = window.UI.getGame(); return g && g.adventure && g.adventure.revealed; }, { timeout: 6000 });
      await sleep(250);
      const nb = await host.$('#btnNext');
      if (nb) await nb.click();
      await sleep(260);
    }
    await w1.waitForFunction(() => /备战/.test(document.querySelector('#pMain').textContent), { timeout: 8000 });
    ok(/手牌仅玩家本人可见|观战/.test(await w1.textContent('#pMain')), '观战端备战页只显示公开信息');
    await host.waitForSelector('#btnToDuel', { timeout: 8000 });
    // 新规则：不再自动补齐随从，房主与玩家都要自己抽随从带满 10 格才能进决斗
    const clickQ = async (page, sel) => {
      const loc = page.locator(sel).first();
      try { if (!(await loc.count())) return false; await loc.click({ timeout: 2500 }); return true; } catch (e) { return false; }
    };
    const fillHost = async (pid) => {
      await host.click(`.pcard[data-pid="${pid}"]`);
      for (let g = 0; g < 25; g++) {
        const st = await host.evaluate(id => {
          const gm = window.UI && window.UI.getGame ? window.UI.getGame() : null;
          const p = gm && gm.players[id];
          if (!p) return null;
          let s = 0; const types = new Set();
          for (const m of p.minions || []) { if (m.synth && m.synth.type) types.add(m.synth.type); else s++; }
          return { slots: s + types.size, pending: !!p.pendingCard, canDraw: p.gold >= (gm.cfg.drawCost || 2) || !!p.freeDraws };
        }, pid);
        if (!st || st.slots >= 10) return true;
        if (st.pending) { if (await clickQ(host, '#hMain [data-replace]')) { await sleep(220); continue; } return false; }
        if (!st.canDraw) { if (await clickQ(host, '#hMain [data-sell]')) { await sleep(220); continue; } return false; }
        if (!(await clickQ(host, '#hMain [data-pool="minion"]'))) return false;
        await sleep(220);
      }
      return false;
    };
    const fillPlayer = async (page) => {
      for (let g = 0; g < 25; g++) {
        const st = await page.evaluate(() => {
          const gm = window.Player && window.Player.getGame ? window.Player.getGame() : null;
          if (!gm) return null;
          const p = (gm.players || []).find(pl => !pl.handHidden);
          if (!p) return null;
          let s = 0; const types = new Set();
          for (const m of p.minions || []) { if (m.synth && m.synth.type) types.add(m.synth.type); else s++; }
          return { slots: s + types.size, pending: !!p.pendingCard, canDraw: p.gold >= (gm.cfg.drawCost || 2) || !!p.freeDraws };
        });
        if (!st || st.slots >= 10) return true;
        if (st.pending) { if (await clickQ(page, '#pMain [data-replace]')) { await sleep(220); continue; } return false; }
        if (!st.canDraw) { if (await clickQ(page, '#pMain [data-sell]')) { await sleep(220); continue; } return false; }
        if (!(await clickQ(page, '#pMain [data-pool="minion"]'))) return false;
        await sleep(220);
      }
      return false;
    };
    ok(await fillHost(0), '房主应能在备战阶段抽随从带满 10 格');
    ok(await fillPlayer(p1), '玩家应能在备战阶段抽随从带满 10 格');
    await host.waitForFunction(() => { const b = document.querySelector('#btnToDuel'); return b && !b.disabled; }, { timeout: 6000 }).catch(() => { });
    await host.click('#btnToDuel');
    await w1.waitForSelector('.d2-watch .d2-field', { timeout: 8000 });
    ok(/决斗 · 观战/.test(await w1.textContent('#pMain')), '观战端决斗视图应显示「决斗 · 观战」');
    ok(await w1.evaluate(() => !document.querySelector('#pMain .d2-acts')), '观战端决斗视图不应有操作条');
    await p1.waitForSelector('.d2-field', { timeout: 8000 });
    await sleep(300);
    // 玩家端各自派遣
    async function assignAll(page) {
      const fields = await page.$$('.d2-mine');
      for (let k = 0; k < fields.length; k++) {
        const cards = await page.$$('.d2-minions .card:not(.cooling)');
        if (!cards.length) break;
        await cards[k % cards.length].click();
        const fs2 = await page.$$('.d2-mine');
        await fs2[k].click();
        await sleep(180);
      }
    }
    await assignAll(host); await sleep(200);
    await assignAll(p1); await sleep(300);
    await host.click('#btnResolve');
    await require('./ui-smoke-util').drainChoices(host, 15000);
    // 逐场揭晓 1s 一战场，等观战端所有战场亮完（不再有“结算中…”等待徽标）
    await w1.waitForFunction(() => {
      const fs = document.querySelectorAll('#pMain .d2-watch .d2-field');
      return fs.length > 0 && Array.from(fs).every(f => !f.querySelector('.badge.wait'));
    }, { timeout: 25000 });
    await sleep(300);
    const wDuelTxt = await w1.textContent('#pMain');
    ok(/胜|平局/.test(wDuelTxt) && !/暗置中/.test(wDuelTxt), '观战端揭晓后应显示胜负 / 伤害明细（不再显示暗置中）');
    await w1.screenshot({ path: path.join(OUT, 'watch-duel.png') });
    // 观战者离开
    await w1.click('#btnPGate');
    await w1.waitForSelector('#gateWatchCode', { timeout: 8000 });
    ok(true, '观战者应能离开观战回到入口页');
    console.log('观战房间码', code);
  } catch (e) {
    fails++;
    console.log('冒烟异常：', e.message.split('\n')[0]);
    console.log('服务器输出：\n' + srvLog.slice(-1200));
  } finally {
    if (browser) await browser.close();
    try { srv.kill(); } catch (e) { }
    try { fs.rmSync(ROOM_DIR, { recursive: true, force: true }); } catch (e) { }
  }
  console.log(fails ? `\n✗ ${fails} 项失败` : '\n✓ 观战 / 跑团历史 UI 冒烟通过');
  process.exit(fails ? 1 : 0);
})();
