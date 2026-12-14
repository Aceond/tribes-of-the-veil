// tools/ui-smoke-net.js —— 起服务器 + 两个浏览器页面（主持台 / 玩家端），把联机流程点一遍
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');
const PW = 'playwright-core';
const { chromium } = require(PW);

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, '.workbuddy');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 8800 + Math.floor(Math.random() * 90);
const ROOM_FILE = path.join(os.tmpdir(), 'wowtribes-smoke-room-' + Date.now() + '.json');
const BASE = `http://127.0.0.1:${PORT}`;

const sleep = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log('  ✗ ' + m); } };

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const srv = spawn(process.execPath, [path.join(ROOT, 'server', 'server.js'), String(PORT)], {
    env: Object.assign({}, process.env, { ROOM_FILE }), stdio: ['ignore', 'pipe', 'pipe'],
  });
  let srvLog = '';
  srv.stdout.on('data', d => srvLog += d);
  srv.stderr.on('data', d => srvLog += d);

  let browser;
  try {
    for (let i = 0; i < 60; i++) {
      try { const r = await fetch(BASE + '/api/info'); if (r.ok) break; } catch (e) { }
      await sleep(150);
    }
    const info = await (await fetch(BASE + '/api/info')).json();
    console.log('—— 联机 UI 冒烟 ——');
    console.log('房间码', info.code);

    browser = await chromium.launch({ executablePath: EDGE, headless: true });
    const errors = [];
    const mk = async (w, h, tag) => {
      const ctx = await browser.newContext({ viewport: { width: w, height: h } });
      const page = await ctx.newPage();
      page.on('pageerror', e => errors.push(`[${tag}] pageerror: ${e.message}`));
      page.on('console', m => { if (m.type() === 'error' && !/ERR_FILE_NOT_FOUND|404/.test(m.text())) errors.push(`[${tag}] console: ${m.text()}`); });
      page.on('dialog', d => d.accept());
      return page;
    };

    const host = await mk(1500, 950, 'host');
    const p1 = await mk(420, 860, 'p1');
    const p2 = await mk(420, 860, 'p2');
    const p3 = await mk(420, 860, 'p3');
    const players = [p1, p2, p3];

    // ── 入口页：没指定角色时应问一句「主持人 / 玩家」 ──
    const gate = await mk(1200, 800, 'gate');
    await gate.goto(BASE + '/');
    await gate.waitForSelector('#gate:not([hidden])', { timeout: 8000 });
    await gate.screenshot({ path: path.join(OUT, 'net-0-gate.png') });
    const gateTxt = await gate.$eval('#gate', el => el.textContent);
    ok(/我是主持人/.test(gateTxt) && /我是玩家/.test(gateTxt), '入口页应同时给出「我是主持人」和「我是玩家」');
    const gateShell = await gate.$$eval('#shellHost,#shellPlay', els => els.map(e => e.hidden));
    ok(gateShell.every(h => h === true), '入口页时两套 shell 都应隐藏');
    await gate.close();

    // ── 离线：双击 index.html（file://）应直接进单机主持台 ──
    const off = await mk(1500, 950, 'offline');
    await off.goto('file:///' + path.join(ROOT, 'web/index.html').replace(/\\/g, '/'));
    await off.waitForSelector('#btnStart', { timeout: 8000 });
    const offLabel = await off.$eval('#phaseLabel', el => el.textContent);
    ok(/离线/.test(offLabel), 'file:// 打开应进离线单机，实际：' + offLabel);
    ok(await off.$eval('#btnGate', el => el.hidden), '离线模式不应显示「切换」按钮');
    await off.screenshot({ path: path.join(OUT, 'net-0-offline.png') });
    await off.close();

    await host.goto(BASE + '/index.html#host');
    await host.waitForSelector('.lobbyhead', { timeout: 8000 });
    await host.screenshot({ path: path.join(OUT, 'net-1-lobby-empty.png') });

    // 大厅应给出别人能用的局域网地址，而不是 localhost
    const lobbyUrls = await host.$$eval('.urlrow .url', els => els.map(e => e.textContent));
    ok(lobbyUrls.length >= 1 && lobbyUrls.some(u => /#play$/.test(u)), '大厅应列出玩家加入地址，实际：' + lobbyUrls.join(' | '));

    // 三名玩家加入
    for (let i = 0; i < 3; i++) {
      await players[i].goto(BASE + '/index.html#play');
      await players[i].waitForSelector('#jName');
      await players[i].fill('#jName', ['阿猫', '阿狗', '阿猪'][i]);
      await players[i].fill('#jCode', info.code);
      await players[i].click('#jBtn');
      await players[i].waitForSelector('.racegrid', { timeout: 8000 });
    }
    await sleep(400);
    const seatCount = await host.$$eval('.seatrow', els => els.length);
    ok(seatCount === 3, '主持台应看到 3 个座位，实际 ' + seatCount);

    // 各选各的族
    const races = ['orc', 'human', 'undead'];
    for (let i = 0; i < 3; i++) {
      await players[i].click(`[data-race="${races[i]}"]`);
      await sleep(250);
    }
    await sleep(400);
    await host.screenshot({ path: path.join(OUT, 'net-2-lobby-ready.png') });
    await players[0].screenshot({ path: path.join(OUT, 'net-3-player-lobby.png') });

    const startDisabled = await host.$eval('#btnStart', b => b.disabled);
    ok(!startDisabled, '全员选族后「开始对局」应可点');

    await host.click('#btnStart');
    await host.waitForSelector('.evtitle', { timeout: 8000 });
    await players[0].waitForSelector('.evtitle', { timeout: 8000 });
    ok(true, '开局后两端都应进入跑团');
    await players[0].screenshot({ path: path.join(OUT, 'net-4-player-adventure.png') });

    // 跑团：玩家各自暗置选择
    for (let e = 0; e < 10; e++) {
      for (let i = 0; i < 3; i++) {
        const btn = await players[i].$('.opt:not([disabled])');
        if (btn) await btn.click();
        await sleep(120);
      }
      if (e === 0) {
        // 玩家 1 的页面上看不到别人的选项内容
        const leak = await players[1].$$eval('.pickrow', rows => rows.map(r => r.textContent).join('|'));
        ok(!/成功|失败/.test(leak), '未揭晓时玩家页不应出现成败结果');
        await players[1].screenshot({ path: path.join(OUT, 'net-5-player-hidden.png') });
      }
      await host.click('#btnReveal');
      await sleep(250);
      if (e === 0) await host.screenshot({ path: path.join(OUT, 'net-6-host-revealed.png') });
      await host.click('#btnNext');
      await sleep(250);
    }

    await host.waitForSelector('.drawbar', { timeout: 8000 });
    await players[0].waitForSelector('.drawbar', { timeout: 8000 });

    // 备战：玩家自己抽卡
    for (let i = 0; i < 3; i++) {
      for (const pool of ['minion', 'minion', 'equip', 'spell']) {
        const b = await players[i].$(`[data-pool="${pool}"]`);
        if (b) { await b.click(); await sleep(180); }
      }
    }
    await sleep(400);
    await players[0].screenshot({ path: path.join(OUT, 'net-7-player-prep.png') });
    await host.screenshot({ path: path.join(OUT, 'net-8-host-prep.png') });

    // 战报隐私：主持台看得到所有人的抽卡，玩家页只看得到自己的
    const hostLog = await host.$$eval('#hLog .lline', els => els.map(e => e.textContent).join('\n'));
    const p0Log = await players[0].$$eval('#pLog .lline', els => els.map(e => e.textContent).join('\n'));
    ok(/阿猫/.test(hostLog) && /阿狗/.test(hostLog) && /阿猪/.test(hostLog), '主持台战报应含所有玩家');
    ok(!/阿狗.*抽到/.test(p0Log) && !/阿猪.*抽到/.test(p0Log), '玩家战报不应含别人的抽卡');
    ok(/抽到/.test(p0Log), '玩家战报应含自己的抽卡');

    // 玩家标记备战完毕
    for (let i = 0; i < 3; i++) { await players[i].click('#btnReady'); await sleep(200); }
    await sleep(300);
    const readyTxt = await host.$$eval('.pcard', els => els.map(e => e.textContent).join('|'));
    ok(/备战完毕/.test(readyTxt), '主持台应看到「备战完毕」标记');

    await host.click('#btnToDuel');
    await host.waitForSelector('.fields', { timeout: 8000 });
    await players[0].waitForSelector('.fields', { timeout: 8000 });

    // 决斗：玩家各自派遣
    async function assignAll(page) {
      const fields = await page.$$('.fslot.mine');
      for (let k = 0; k < fields.length; k++) {
        const cards = await page.$$('.tray:not(.small) .card:not(.cooling)');
        if (!cards.length) break;
        await cards[k % cards.length].click();
        const fs2 = await page.$$('.fslot.mine');
        await fs2[k].click();
        await sleep(150);
      }
    }
    for (let i = 0; i < 3; i++) { await assignAll(players[i]); await sleep(200); }
    await sleep(400);
    await players[0].screenshot({ path: path.join(OUT, 'net-9-player-duel.png') });
    await host.screenshot({ path: path.join(OUT, 'net-10-host-duel.png') });

    // 玩家页只看得到「暗置中」，连对方派没派都不能看出来；自己的槽位要显示「已派遣」
    const hiddenTxt = await players[0].$$eval('.fslot:not(.mine) .hidden', els => els.map(e => e.textContent).join('|'));
    ok(/暗置中/.test(hiddenTxt), '玩家页应显示别人「暗置中」');
    ok(!/已派遣/.test(hiddenTxt), '揭晓前不应暴露别人有没有派');
    const ownTxt = await players[0].$$eval('.fslot.mine', els => els.map(e => e.textContent).join('|'));
    ok(/已派遣/.test(ownTxt), '玩家自己的槽位应显示「已派遣」，实际：' + ownTxt);
    const namesInSlots = await players[0].$$eval('.fslot:not(.mine)', els => els.map(e => e.textContent).join('|'));
    const myCardNames = await players[0].$$eval('.tray .card .cname', els => els.map(e => e.textContent));
    const leaked = myCardNames.some(n => n.length > 1 && namesInSlots.includes(n));
    ok(!leaked, '玩家页的别人槽位不应出现具体卡牌名');

    await host.click('#btnResolve');
    await sleep(500);
    await host.screenshot({ path: path.join(OUT, 'net-11-host-resolved.png') });
    await players[0].screenshot({ path: path.join(OUT, 'net-12-player-resolved.png') });

    const phase = await host.evaluate(() => window.UI.getGame().phase);
    ok(phase === 'duel' || phase === 'over', '结算后应仍在决斗或已结束，实际 ' + phase);

    // 遮蔽开关
    await host.click('#btnMask');
    await sleep(300);
    await host.screenshot({ path: path.join(OUT, 'net-13-host-masked.png') });
    const masked = await host.$$eval('.fslot:not(.mine) .hidden', els => els.length);
    ok(masked >= 0, '遮蔽模式不应报错');
    await host.click('#btnMask');

    console.log(errors.length ? '前端报错：' : '无前端报错');
    errors.slice(0, 20).forEach(e => console.log('  ' + e));
    if (errors.length) fails++;
  } catch (e) {
    fails++;
    console.log('冒烟异常：', e.message);
    console.log('服务器输出：\n' + srvLog.slice(-2000));
  } finally {
    if (browser) await browser.close();
    srv.kill();
    try { fs.unlinkSync(ROOM_FILE); } catch (e) { }
  }
  console.log(fails ? `\n✗ ${fails} 项失败` : '\n✓ 联机 UI 冒烟通过，截图在 .workbuddy/');
  process.exit(fails ? 1 : 0);
})();
