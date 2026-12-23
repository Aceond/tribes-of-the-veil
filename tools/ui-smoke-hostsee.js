// tools/ui-smoke-hostsee.js —— 开房勾选「主持台可查看玩家事件与手牌」后，主持台跑团「揭晓结算」应可点击并成功结算
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');
const PW = process.env.PLAYWRIGHT_CORE || 'playwright-core';
const { chromium } = require(PW);

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, '.workbuddy');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 8840 + Math.floor(Math.random() * 50);
const BASE = `http://127.0.0.1:${PORT}`;
const ROOM_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-hostsee-ui-'));
const sleep = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log('  ✗ ' + m); } };

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const srv = spawn(process.execPath, [path.join(ROOT, 'server', 'server.js'), String(PORT)], {
    cwd: ROOT,
    env: Object.assign({}, process.env, { ROOMS_DIR: ROOM_DIR, ROOM_FILE: path.join(ROOM_DIR, 'legacy.json') }),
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
    const mk = async tag => {
      const ctx = await browser.newContext({ viewport: { width: 1420, height: 920 } });
      const page = await ctx.newPage();
      page.on('pageerror', e => errors.push(`[${tag}] pageerror: ${e.message}`));
      page.on('console', m => { if (m.type() === 'error' && !/favicon|404|ERR_FILE_NOT_FOUND/.test(m.text())) errors.push(`[${tag}] console: ${m.text()}`); });
      page.on('dialog', d => d.accept());
      return page;
    };
    console.log('—— 主持台全可见 UI 冒烟 ——');

    const host = await mk('host');
    await host.goto(BASE + '/');
    await host.waitForSelector('#gateHostSee', { timeout: 8000 });
    await host.fill('#gateHostName', '全见房主');
    await host.check('#gateHostSee');
    await host.click('#gateCreate');
    await host.waitForSelector('.lobbyhead', { timeout: 8000 });
    await sleep(300);
    const code = (await host.$eval('.roomcode b', el => el.textContent)).trim();
    ok(/^[0-9A-F]{6}$/.test(code), '应生成 6 位房间码，实际 ' + code);

    await host.click('#btnAddServer');
    await sleep(350);

    const p1 = await mk('player1');
    await p1.goto(BASE + '/');
    await p1.waitForSelector('#gateJoinCode', { timeout: 8000 });
    await p1.fill('#gateJoinCode', code);
    await p1.fill('#gateJoinName', '阿猫');
    await p1.click('#gateJoin');
    await p1.waitForSelector('#pMain .racegrid', { timeout: 8000 });
    await sleep(250);

    for (const [pid, race] of [[0, 'orc'], [2, 'human']]) {
      const btn = await host.$(`[data-seat-race="${pid}"][data-race="${race}"]`);
      if (btn) await btn.click();
      await sleep(200);
    }
    await host.waitForFunction(() => !document.querySelector('#btnStart').disabled, { timeout: 5000 });
    await host.click('#btnStart');
    await host.waitForSelector('.evtitle', { timeout: 8000 });
    await p1.waitForSelector('.evtitle', { timeout: 8000 });
    await sleep(400);

    // 一开始全员未选：结算按钮应禁用
    ok(await host.$eval('#btnReveal', b => b.disabled) === true, '未全员选择时揭晓结算应处于禁用');

    // 房主代自己席位选，玩家选自己，服务端玩家自动选
    await host.click('.pcard[data-pid="0"]');
    await host.click('#hMain .opt >> nth=0');
    await p1.click('.opt >> nth=0');
    await host.waitForFunction(() => {
      const g = window.UI && window.UI.getGame && window.UI.getGame();
      if (!g || !g.adventure) return false;
      const a = g.adventure;
      if (a.revealed) return true;
      if (a.choices) return a.choices[1] !== undefined && a.choices[0] !== undefined && a.choices[2] !== undefined;
      return a.chosen && a.chosen[1];
    }, { timeout: 8000 });

    const btnState = await host.$eval('#btnReveal', b => ({ disabled: b.disabled, text: b.textContent }));
    ok(btnState.disabled === false, '全员已选后（hostSeeAll 全量视图）揭晓结算应可点击，实际仍禁用');
    await host.screenshot({ path: path.join(OUT, 'hostsee-1-reveal-ready.png') });
    if (!btnState.disabled) {
      await host.click('#btnReveal');
      await host.waitForFunction(() => { const g = window.UI.getGame(); return g && g.adventure && g.adventure.revealed; }, { timeout: 6000 });
      ok(await host.$('#btnNext') !== null, '揭晓后应出现「下一个事件 / 进入备战阶段」按钮');
      await host.screenshot({ path: path.join(OUT, 'hostsee-2-revealed.png') });
    }
    console.log('房间码', code);
  } catch (e) {
    fails++;
    console.log('测试异常：', e.message);
    console.log('服务器输出：\n' + srvLog.slice(-1500));
  } finally {
    if (browser) await browser.close();
    try { srv.kill(); } catch (e) { }
    try { fs.rmSync(ROOM_DIR, { recursive: true, force: true }); } catch (e) { }
  }
  if (errors.length) { fails++; console.log('浏览器错误：'); errors.slice(0, 8).forEach(e => console.log('  · ' + e)); }
  console.log(fails ? `\n✗ ${fails} 项失败` : '\n✓ 全部通过');
  process.exit(fails ? 1 : 0);
})();
