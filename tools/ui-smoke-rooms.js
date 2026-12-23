// tools/ui-smoke-rooms.js —— 房间制界面冒烟：创建房间 / 加入 / 服务端玩家 / 开局跑团 / 离开 / 继续我的房间
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');
const PW = process.env.PLAYWRIGHT_CORE || 'playwright-core';
const { chromium } = require(PW);

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, '.workbuddy');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 8750 + Math.floor(Math.random() * 90);
const BASE = `http://127.0.0.1:${PORT}`;
const ROOM_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-rooms-ui-'));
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
      page.on('dialog', d => d.accept(d.type() === 'prompt' ? undefined : undefined));
      return page;
    };
    console.log('—— 房间制 UI 冒烟 ——');

    // 1) 入口页：创建房间 / 加入房间 / 我的房间
    const host = await mk('host');
    await host.goto(BASE + '/');
    await host.waitForSelector('#gateCreate', { timeout: 8000 });
    await sleep(300);
    const gateTxt = await host.$eval('#gate', el => el.textContent);
    ok(/创建房间/.test(gateTxt) && /加入房间/.test(gateTxt), '入口页应有创建房间与加入房间');
    await host.screenshot({ path: path.join(OUT, 'rooms-1-gate.png') });

    // 创建房间（创建者同时占一个席位）
    ok(await host.$('#gateHostSee') !== null, '创建房间卡片应提供「主持台可查看玩家事件与手牌」选项');
    ok(await host.$eval('#gateHostSee', el => el.checked === false), '该选项默认不勾选（联机默认保护玩家隐私）');
    await host.fill('#gateHostName', '房主甲');
    await host.click('#gateCreate');
    await host.waitForSelector('.lobbyhead', { timeout: 8000 });
    await sleep(300);
    const code = (await host.$eval('.roomcode b', el => el.textContent)).trim();
    ok(/^[0-9A-F]{6}$/.test(code), '应生成 6 位房间码，实际 ' + code);
    ok((await host.evaluate(() => location.hash)).toUpperCase().includes('HOST=' + code), '创建后应进入 #host=房间码');
    const urls = await host.$$eval('.urlrow .url', els => els.map(e => e.textContent));
    ok(urls.length >= 1 && urls.some(u => u.includes('#play=' + code)), '大厅应给出带房间码的加入链接，实际：' + urls.join(' | '));

    // 添加服务端玩家
    await host.click('#btnAddServer');
    await sleep(350);
    const seatTxt = await host.$eval('.seats', el => el.textContent.replace(/\s+/g, ' '));
    ok(/服务端玩家|电脑/.test(seatTxt) && /🤖/.test(seatTxt), '大厅应出现服务端玩家席位：' + seatTxt.slice(0, 120));
    await host.screenshot({ path: path.join(OUT, 'rooms-2-host-lobby.png') });

    // 2) 玩家通过入口页输入房间码加入
    const p1 = await mk('player1');
    await p1.goto(BASE + '/');
    await p1.waitForSelector('#gateJoinCode', { timeout: 8000 });
    await p1.fill('#gateJoinCode', code);
    await p1.fill('#gateJoinName', '阿猫');
    await p1.click('#gateJoin');
    await p1.waitForSelector('#pMain .racegrid', { timeout: 8000 });
    await sleep(300);
    ok((await p1.evaluate(() => location.hash)).toUpperCase().includes('PLAY=' + code), '加入后应进入 #play=房间码');
    ok(/房间码/.test(await p1.textContent('#pMain')) && (await p1.textContent('#pMain')).includes(code), '玩家大厅应显示房间码');
    await p1.screenshot({ path: path.join(OUT, 'rooms-3-player-lobby.png') });
    // 玩家在等待页应显示房间信息
    const pTxt = await p1.textContent('#pMain');
    ok(/大厅/.test(pTxt), '玩家端应显示大厅');

    // 3) 主持台选种族并开局（服务端玩家自带随机种族）
    for (const [pid, race] of [[0, 'orc'], [2, 'human']]) {
      const btn = await host.$(`[data-seat-race="${pid}"][data-race="${race}"]`);
      ok(!!btn, `主持台应有席位 ${pid} 的种族按钮`);
      if (btn) await btn.click();
      await sleep(200);
    }
    await host.waitForFunction(() => !document.querySelector('#btnStart').disabled, { timeout: 5000 });
    await host.screenshot({ path: path.join(OUT, 'rooms-4-seats-ready.png') });
    await host.click('#btnStart');
    await host.waitForSelector('.evtitle', { timeout: 8000 });
    await p1.waitForSelector('.evtitle', { timeout: 8000 });
    await sleep(400);

    // 4) 跑团：玩家和服务端玩家（自动）选选项，主持台揭晓推进
    for (let round = 0; round < 2; round++) {
      // 主持台代房主席位 0 选
      await host.click('.pcard[data-pid="0"]');
      await host.click('#hMain .opt >> nth=0');
      // 玩家选自己的
      await p1.click('.opt >> nth=0');
      // 等服务端玩家自动选择
      await host.waitForFunction(() => {
        const g = window.UI && window.UI.getGame && window.UI.getGame();
        return g && g.adventure && (!g.adventure.revealed ? !!(g.adventure.chosen && g.adventure.chosen[1]) : true);
      }, { timeout: 6000 });
      await host.click('#btnReveal');
      await host.waitForFunction(() => { const g = window.UI.getGame(); return !g || g.adventure.revealed; }, { timeout: 6000 });
      if (round === 0) await host.screenshot({ path: path.join(OUT, 'rooms-5-revealed.png') });
      await host.click('#btnNext');
      await host.waitForTimeout(350);
    }
    const phase = await host.evaluate(() => window.UI.getGame().phase);
    ok(phase === 'adventure', '跑团阶段应正常推进，实际 ' + phase);

    // 5) 玩家主动离开房间
    await p1.click('#btnPGate');
    await p1.waitForSelector('#gateJoinCode', { timeout: 8000 });
    ok((await p1.evaluate(() => location.pathname)).endsWith('/'), '离开后应回到入口页');
    // 玩家令牌应从本机清除
    const pTokenLeft = await p1.evaluate((c) => localStorage.getItem('wowtribes.room.' + c + '.playerToken'), code);
    ok(!pTokenLeft, '离开后应清除该房间玩家令牌');

    // 6) 主持台刷新后从入口页「继续我的房间」回到本房间
    await host.goto(BASE + '/');
    await host.waitForSelector('.gate-roomrow', { timeout: 8000 });
    const roomRow = await host.$eval('.gate-roomrow', el => el.textContent.replace(/\s+/g, ' '));
    ok(roomRow.includes(code) && /主持台/.test(roomRow), '入口页应列出本机保存的房间并可继续主持：' + roomRow);
    await host.screenshot({ path: path.join(OUT, 'rooms-6-continue.png') });
    await host.click('[data-continue="host"]');
    await host.waitForSelector('#hMain .evtitle', { timeout: 8000 });
    ok((await host.evaluate(() => location.hash)).includes('host=' + code), '继续主持应回到原房间');

    await host.screenshot({ path: path.join(OUT, 'rooms-7-rejoined.png') });
    console.log('房间码', code, '阶段', phase);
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
