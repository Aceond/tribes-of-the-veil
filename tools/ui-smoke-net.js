// tools/ui-smoke-net.js —— 房间制联机 UI 冒烟：主持台 + 2 名玩家（3 人局）跑完整流程
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');
const PW = process.env.PLAYWRIGHT_CORE || 'playwright-core';
const { chromium } = require(PW);

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, '.workbuddy');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 8800 + Math.floor(Math.random() * 90);
const BASE = `http://127.0.0.1:${PORT}`;
const ROOM_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-net-ui-'));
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
      const page = await ctx.newPage();
      page.on('pageerror', e => errors.push(`[${tag}] pageerror: ${e.message}`));
      page.on('console', m => { if (m.type() === 'error' && !/favicon|404|ERR_FILE_NOT_FOUND/.test(m.text())) errors.push(`[${tag}] console: ${m.text()}`); });
      page.on('dialog', d => d.accept());
      return page;
    };
    console.log('—— 联机 UI 冒烟（房间制 3 人局） ——');

    // 离线 file:// 路径不受房间系统影响
    const off = await mk(1400, 900, 'offline');
    await off.goto('file:///' + path.join(ROOT, 'web/index.html').replace(/\\/g, '/'));
    await off.waitForSelector('#btnStart', { timeout: 8000 });
    ok(/离线/.test(await off.$eval('#phaseLabel', el => el.textContent)), 'file:// 打开应进离线单机');
    await off.close();

    // 入口页
    const gate = await mk(1200, 800, 'gate');
    await gate.goto(BASE + '/');
    await gate.waitForSelector('#gateCreate', { timeout: 8000 });
    await gate.screenshot({ path: path.join(OUT, 'net-0-gate.png') });
    await gate.close();

    // 主持台创建房间（创建即占席位 0）
    const host = await mk(1500, 950, 'host');
    await host.goto(BASE + '/');
    await host.waitForSelector('#gateHostName', { timeout: 8000 });
    await host.fill('#gateHostName', '房主');
    await host.click('#gateCreate');
    await host.waitForSelector('.lobbyhead', { timeout: 8000 });
    await sleep(250);
    const code = (await host.$eval('.roomcode b', el => el.textContent)).trim();
    ok(/^[0-9A-F]{6}$/.test(code), '应生成房间码');
    await host.screenshot({ path: path.join(OUT, 'net-1-lobby-empty.png') });

    // 两名玩家加入
    const p1 = await mk(430, 880, 'p1');
    const p2 = await mk(430, 880, 'p2');
    const names = ['阿狗', '阿猪'];
    for (const [i, p] of [p1, p2].entries()) {
      await p.goto(BASE + '/');
      await p.waitForSelector('#gateJoinCode', { timeout: 8000 });
      await p.fill('#gateJoinCode', code);
      await p.fill('#gateJoinName', names[i]);
      await p.click('#gateJoin');
      await p.waitForSelector('#pMain .racegrid', { timeout: 8000 });
    }
    await sleep(400);
    ok((await host.$$eval('.seatrow', els => els.length)) === 3, '主持台应看到 3 个座位');

    // 选种族：主持台给 3 个席位选
    await host.click('[data-seat-race="0"][data-race="orc"]');
    await sleep(150);
    await p1.locator('[data-race="human"]').click();
    await sleep(200);
    await p2.locator('[data-race="undead"]').click();
    await sleep(350);
    await host.screenshot({ path: path.join(OUT, 'net-2-lobby-ready.png') });
    await p1.screenshot({ path: path.join(OUT, 'net-3-player-lobby.png') });
    ok(!(await host.$eval('#btnStart', b => b.disabled)), '全员选族后应可开局');

    await host.click('#btnStart');
    await host.waitForSelector('.evtitle', { timeout: 8000 });
    await p1.waitForSelector('.evtitle', { timeout: 8000 });
    await p1.screenshot({ path: path.join(OUT, 'net-4-player-adventure.png') });

    // 跑团 10 个事件（主持台代房主选、玩家各自暗置选）
    for (let e = 0; e < 10; e++) {
      await host.click('.pcard[data-pid="0"]');
      await host.click('#hMain .opt >> nth=0');
      await p1.click('.opt >> nth=0');
      await p2.click('.opt >> nth=0');
      await sleep(180);
      if (e === 0) {
        const leak = await p1.$$eval('.pickrow', rows => rows.map(r => r.textContent).join('|'));
        ok(!/成功|失败/.test(leak), '未揭晓时玩家页不应出现成败结果');
        await p1.screenshot({ path: path.join(OUT, 'net-5-player-hidden.png') });
      }
      await host.click('#btnReveal');
      await sleep(280);
      if (e === 0) await host.screenshot({ path: path.join(OUT, 'net-6-host-revealed.png') });
      await host.click('#btnNext');
      await sleep(280);
    }

    // 备战
    await host.waitForSelector('.drawbar', { timeout: 8000 });
    await p1.waitForSelector('.drawbar', { timeout: 8000 });
    await p2.waitForSelector('.drawbar', { timeout: 8000 });
    // 新规则：不再自动补齐随从，三名玩家各自用金币抽随从带满 10 格才能进决斗
    const clickQ = async (page, sel) => {
      const loc = page.locator(sel).first();
      try { if (!(await loc.count())) return false; await loc.click({ timeout: 2500 }); return true; } catch (e) { return false; }
    };
    const fillPlayerMinions = async (page) => {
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
    const fillHostMinions = async () => {
      await host.click('.pcard[data-pid="0"]');
      for (let g = 0; g < 25; g++) {
        const st = await host.evaluate(() => {
          const gm = window.UI && window.UI.getGame ? window.UI.getGame() : null;
          const p = gm && gm.players && gm.players[0];
          if (!p) return null;
          let s = 0; const types = new Set();
          for (const m of p.minions || []) { if (m.synth && m.synth.type) types.add(m.synth.type); else s++; }
          return { slots: s + types.size, pending: !!p.pendingCard, canDraw: p.gold >= (gm.cfg.drawCost || 2) || !!p.freeDraws };
        });
        if (!st || st.slots >= 10) return true;
        if (st.pending) { if (await clickQ(host, '#hMain [data-replace]')) { await sleep(220); continue; } return false; }
        if (!st.canDraw) { if (await clickQ(host, '#hMain [data-sell]')) { await sleep(220); continue; } return false; }
        if (!(await clickQ(host, '#hMain [data-pool="minion"]'))) return false;
        await sleep(220);
      }
      return false;
    };
    ok(await fillHostMinions(), '房主应能抽随从带满 10 格');
    ok(await fillPlayerMinions(p1), '玩家阿狗应能抽随从带满 10 格');
    ok(await fillPlayerMinions(p2), '玩家阿猪应能抽随从带满 10 格');
    // 玩家阿狗补满后再抽装备/法术，截图里能看到备战手牌
    await clickQ(p1, '#pMain [data-pool="equip"]'); await sleep(240);
    await clickQ(p1, '#pMain [data-pool="spell"]'); await sleep(240);
    // 主持台也给房主席位抽装备/法术，确保战报里双方名字都有来源
    await clickQ(host, '#hMain [data-pool="spell"]'); await sleep(260);
    await clickQ(host, '#hMain [data-pool="equip"]'); await sleep(260);
    await sleep(350);
    await p1.screenshot({ path: path.join(OUT, 'net-7-player-prep.png') });
    await host.screenshot({ path: path.join(OUT, 'net-8-host-prep.png') });

    // 战报隐私
    const hostLog = await host.$$eval('#hLog .lline', els => els.map(e => e.textContent).join('\n'));
    const p1Log = await p1.$$eval('#pLog .lline', els => els.map(e => e.textContent).join('\n'));
    ok(/房主.*抽到/.test(hostLog), '主持台战报应含自己的抽卡');
    ok(!/阿狗.*抽到/.test(hostLog), '房主不应看到其他玩家（阿狗）的抽卡（房主不能看他人手牌）');
    ok(!/房主.*抽到/.test(p1Log), '玩家战报不应含别人的抽卡');
    ok(/抽到/.test(p1Log), '玩家战报应含自己的抽卡');
    // 房主视角看不到其他玩家的手牌：选中对手席位时显示脱敏提示
    await host.click('.pcard[data-pid="1"]');
    await sleep(250);
    const hostMaskedText = await host.textContent('#hMain');
    ok(/仅本人可见/.test(hostMaskedText), '房主选中其他玩家时应显示手牌仅本人可见的提示');
    await host.click('.pcard[data-pid="0"]');
    await sleep(200);

    // 双端进入决斗并各自派遣
    for (const p of [p1, p2]) {
      const btn = await p.$('#btnReady');
      if (btn) { await btn.click(); await sleep(180); }
    }
    await host.click('.pcard[data-pid="0"]');
    const hr = await host.$('#btnReady'); if (hr) await hr.click();
    await sleep(300);
    await host.click('#btnToDuel');
    await host.waitForSelector('.d2-field', { timeout: 8000 });
    await p1.waitForSelector('.d2-field', { timeout: 8000 });

    async function assignPage(page) {
      const fields = await page.$$('.d2-mine');
      for (let k = 0; k < fields.length; k++) {
        const cards = await page.$$('.d2-minions .card:not(.cooling)');
        if (!cards.length) break;
        await cards[k % cards.length].click();
        const fs2 = await page.$$('.d2-mine');
        await fs2[k].click();
        await sleep(160);
      }
    }
    await assignPage(p1); await sleep(200);
    await assignPage(p2); await sleep(250);
    await p1.screenshot({ path: path.join(OUT, 'net-9-player-duel.png') });
    await host.screenshot({ path: path.join(OUT, 'net-10-host-duel.png') });

    // 玩家页只看得到别人「暗置中」，自己槽位显示已派出的随从
    const hiddenTxt = await p1.$$eval('.d2-unit.unknown', els => els.map(e => e.textContent).join('|'));
    ok(/暗置中/.test(hiddenTxt), '玩家页应显示别人「暗置中」');
    const ownCount = await p1.$$eval('.d2-mine .d2-unit.mine', els => els.length);
    ok(ownCount >= 1, '玩家自己的槽位应显示已派出的随从卡块，实际 ' + ownCount);
    const namesInSlots = await p1.$$eval('.d2-unit.unknown', els => els.map(e => e.textContent).join('|'));
    const myCardNames = await p1.$$eval('.d2-minions .card .cname', els => els.map(e => e.textContent));
    ok(!myCardNames.some(n => n.length > 1 && namesInSlots.includes(n)), '玩家页的别人槽位不应出现具体卡牌名');

    // 主持台给房主席位也派兵，然后揭晓
    await host.click('.d2-pill[data-selpid="0"]');
    const hf = await host.$$('.d2-mine');
    for (let k = 0; k < hf.length; k++) {
      const cards = await host.$$('.d2-minions .card:not(.cooling)');
      if (!cards.length) break;
      await cards[k % cards.length].click();
      const fs2 = await host.$$('.d2-mine');
      await fs2[k].click();
      await sleep(160);
    }
    const rb = await host.$('#btnResolve');
    ok(rb && !(await host.$eval('#btnResolve', el => el.disabled)), '全员派满后揭晓按钮应可用');
    if (rb) await host.click('#btnResolve');
    await require('./ui-smoke-util').drainChoices(host, 15000);
    // 逐场揭晓 1s 一战场：等主持台与玩家端全部战场亮完再截图
    await host.waitForFunction(() => {
      const fs = document.querySelectorAll('#hMain .d2-field');
      return fs.length > 0 && Array.from(fs).every(f => !f.querySelector('.badge.wait'));
    }, { timeout: 25000 }).catch(() => { });
    await p1.waitForFunction(() => {
      const fs = document.querySelectorAll('#pMain .d2-field');
      return fs.length > 0 && Array.from(fs).every(f => !f.querySelector('.badge.wait'));
    }, { timeout: 25000 }).catch(() => { });
    await sleep(350);
    await host.screenshot({ path: path.join(OUT, 'net-11-host-resolved.png') });
    await p1.screenshot({ path: path.join(OUT, 'net-12-player-resolved.png') });
    const phase = await host.evaluate(() => window.UI.getGame().phase);
    ok(phase === 'duel' || phase === 'over', '结算后应仍在决斗或结束，实际 ' + phase);

    // 联机主持台由服务端下发脱敏视图：遮蔽他方开关已隐藏
    ok(await host.$eval('#btnMask', el => el.hidden), '联机主持台的遮蔽开关应隐藏（已由服务端脱敏）');

    console.log(errors.length ? '前端报错：' : '无前端报错');
    errors.slice(0, 20).forEach(e => console.log('  ' + e));
    if (errors.length) fails++;
  } catch (e) {
    fails++;
    console.log('冒烟异常：', e.message);
    console.log('服务器输出：\n' + srvLog.slice(-1800));
  } finally {
    if (browser) await browser.close();
    try { srv.kill(); } catch (e) { }
    try { fs.rmSync(ROOM_DIR, { recursive: true, force: true }); } catch (e) { }
  }
  console.log(fails ? `\n✗ ${fails} 项失败` : '\n✓ 联机 UI 冒烟通过，截图在 .workbuddy/');
  process.exit(fails ? 1 : 0);
})();
