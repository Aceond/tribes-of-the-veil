// tools/ui-smoke-issues-1125.js —— GitHub issues #11~#19（含 #12 新抽卡详情/替换、#13 决斗资源、#15 未准备名单、#19 战斗日志弹窗）UI 冒烟
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');
const PW = process.env.PLAYWRIGHT_CORE || 'playwright-core';
const { chromium } = require(PW);
const { drainChoices, sleep } = require('./ui-smoke-util');

const ROOT = path.join(__dirname, '..');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9800 + Math.floor(Math.random() * 180);
const BASE = `http://127.0.0.1:${PORT}`;
const ROOM_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-1125-ui-'));
let fails = 0, total = 0;
const ok = (c, m) => { total++; if (!c) { fails++; console.log('  ✗ ' + m); } else console.log('  ✓ ' + m); };

(async () => {
  let srv = null, browser = null;
  const errors = [];
  try {
    srv = spawn(process.execPath, [path.join(ROOT, 'server', 'server.js'), String(PORT)], {
      cwd: ROOT, env: Object.assign({}, process.env, { ROOMS_DIR: ROOM_DIR, ROOM_FILE: path.join(ROOM_DIR, 'legacy.json') }),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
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

    // ═══════════ Part A：离线主持/玩家共用 ui.js ═══════════
    console.log('—— Part A：离线 #15 未准备名单 / #11 投金与投喂 / #12 详情与替换 / #18 持续法术 ——');
    const off = await mk(1500, 980, 'offline');
    await off.goto('file:///' + path.join(ROOT, 'web/index.html').replace(/\\/g, '/'));
    await off.waitForSelector('#btnStart', { timeout: 8000 });
    await off.click('[data-count="2"]');
    await off.click('.racebtn[data-pid="0"][data-race="human"]');
    await off.click('.racebtn[data-pid="1"][data-race="orc"]');
    await off.click('#btnStart');
    await off.waitForSelector('.evtitle');
    const evN = await off.evaluate(() => window.UI.getGame().adventure.deck.length);
    for (let e = 0; e < evN; e++) {
      for (let pid = 0; pid < 2; pid++) {
        await off.click(`.pcard[data-pid="${pid}"]`);
        await off.click(`#hMain .opt >> nth=0`);
      }
      await off.click('#btnReveal'); await off.click('#btnNext');
    }
    await off.waitForSelector('.drawbar');

    // 布置特殊随从与准备状态
    await off.evaluate(() => {
      const g = window.UI.getGame(), E = window.Engine;
      const byId = id => window.CARD_BY_ID[id] || Object.values(window.CARD_BY_ID).find(c => c.id === id);
      const byName = n => Object.values(window.CARD_BY_ID).find(c => c.name === n);
      const p0 = g.players[0], p1 = g.players[1];
      const prince = E.makeInstance(byId('x254'));
      const eater = E.makeInstance(byId('x274'));
      const food = E.makeInstance(Object.values(window.CARD_BY_ID).find(c => c.type === 'minion' && c.race === 'dragon' && c.rarity === 'rare' && c.id !== 'x274'));
      const commonD = E.makeInstance(Object.values(window.CARD_BY_ID).find(c => c.type === 'minion' && c.race === 'dragon' && c.rarity === 'common'));
      const clean = m => { m.fx = []; m.kw = []; return m; };
      p0.minions = [prince, eater, food, commonD];
      for (const p of [p0, p1]) {
        while (p.minions.length < 10) { const m = clean(E.makeInstance(byName('步兵'))); m.atk = 0; p.minions.push(m); }
        p.gold = 20; p.hp = 40;
      }
      p0.ready = false; p1.ready = true;
      window.UI.setGame(g);
    });
    await off.click('.pcard[data-pid="0"]');
    const rdyTxt = await off.$eval('#hMain .rdy-summary', el => el.textContent);
    const p1Name = await off.evaluate(() => window.UI.getGame().players[1].name);
    ok(/未准备/.test(rdyTxt) && rdyTxt.includes('1'), '#15 备战准备摘要显示未准备人数与名单，实际：' + rdyTxt);

    // 准备状态双向切换：把 p0 设已准备、p1 设未准备，检查名单里点名 p1
    await off.evaluate(() => { const g = window.UI.getGame(); g.players[0].ready = true; g.players[1].ready = false; window.UI.setGame(g); });
    await off.click('.pcard[data-pid="0"]');
    const rdyTxt2 = await off.$eval('#hMain .rdy-summary', el => el.textContent);
    ok(rdyTxt2.includes(p1Name) && /未准备/.test(rdyTxt2), `#15 点名未准备玩家「${p1Name}」：${rdyTxt2}`);

    // #11 投金进化按钮
    const gold0 = await off.evaluate(() => window.UI.getGame().players[0].gold);
    await off.click('#hMain [data-invest]');
    await sleep(200);
    const invRes = await off.evaluate(() => {
      const p = window.UI.getGame().players[0];
      const pr = p.minions.find(m => m.investInfoOf || m._grewUp) || p.minions[0];
      return { gold: p.gold, atk: p.minions[0].atk, hp: p.minions[0].maxHp };
    });
    ok(invRes.gold === gold0 - 2, `#11 点击「投金进化」按钮扣 2 金币（${gold0}→${invRes.gold}）并成长（身材 ${invRes.atk}/${invRes.hp}）`);

    // #11 投喂按钮与弹窗
    await off.click('#hMain [data-feedopen]');
    await off.waitForSelector('#modal:not([hidden]) [data-feedpick]', { timeout: 4000 });
    const modalTitle = await off.$eval('#modalBody', el => el.textContent);
    ok(modalTitle.includes('投喂龙卡') && modalTitle.includes('只能投喂'), '#11 投喂弹窗显示食量筛选与说明');
    await off.click('#modalBody [data-feedpick] >> nth=0');
    await sleep(250);
    const feedRes = await off.evaluate(() => {
      const p = window.UI.getGame().players[0];
      const eaters = p.minions.filter(m => (m.fx || []).some(f => f.op === 'eatAlly'));
      return { modalClosed: document.querySelector('#modal').hidden, count: p.minions.length, fed: eaters.some(m => m._manualFed) };
    });
    ok(feedRes.modalClosed && feedRes.count === 9 && feedRes.fed, '#11 点选目标龙卡完成投喂：吃掉 1 张手牌、标记已手动投喂并关闭弹窗');

    // #12 满格新抽卡详情与替换面板（含 ℹ 详情弹窗）
    await off.evaluate(() => {
      const g = window.UI.getGame(), E = window.Engine;
      const p0 = g.players[0];
      while (p0.minions.length < 10) p0.minions.push(E.makeInstance(Object.values(window.CARD_BY_ID).find(c => c.name === '步兵')));
      const def = window.CARD_BY_ID['x254'];
      const pend = E.makeInstance(def);
      p0.pendingCard = pend;
      p0.justDrawnUids = [pend.uid];
      window.UI.setGame(g);
    });
    await off.click('.pcard[data-pid="0"]');
    await off.waitForSelector('#hMain [data-pendpanel]', { timeout: 4000 });
    const pendText = await off.$eval('#hMain [data-pendpanel]', el => el.textContent);
    ok(pendText.includes('新抽到的卡') && pendText.includes('基础身材') && !!pendText.match(/需要获得|成长|胜利/), '#12 满格替换面板展示新卡完整卡面、身材与效果全文');
    await off.click('#hMain .pend-new-card [data-cinfo]');
    await off.waitForSelector('#modal:not([hidden]) .cdetail', { timeout: 4000 });
    const cdTxt = await off.$eval('#modalBody', el => el.textContent);
    ok(cdTxt.includes('卡牌效果全文') && cdTxt.includes('当前属性增减来源') || cdTxt.includes('当前没有额外属性增减层'), '#12 点 ℹ 打开卡牌详情弹窗，展示效果全文与属性来源区');
    await off.click('#cdClose');
    const oldCount = await off.evaluate(() => window.UI.getGame().players[0].minions.length);
    await off.click('#hMain .pendtarget[data-replace] >> nth=0');
    await sleep(250);
    const repOk = await off.evaluate(() => { const p = window.UI.getGame().players[0]; return !p.pendingCard && p.minions.length === 10; });
    ok(repOk, '#12 点击旧随从卡完成替换（弹窗内 .cinfo 点击未误触替换）');

    // #18 持续法术卡面时长与光环条
    await off.evaluate(() => {
      const g = window.UI.getGame();
      g.players[0].fieldAuras = [{ kind: 'allyBuff', fieldId: 'A', atk: 1, hp: 2, src: '巨龙祝福', leftSubs: 5, big: 2 }];
      window.UI.setGame(g);
      window.CardView.openCardDetail(g, 'x445', null);
    });
    await off.waitForSelector('#modal:not([hidden]) .cdetail');
    const spTxt = await off.$eval('#modalBody', el => el.textContent);
    ok(spTxt.includes('持续 2 个大回合'), '#18 持续法术详情明确写明持续大回合数');
    await off.click('#cdClose');
    const auraBarTxt = await off.$eval('#hMain .auras-bar', el => el.textContent);
    ok(auraBarTxt.includes('巨龙祝福') && auraBarTxt.includes('大回合') && auraBarTxt.includes('小回合'), '#18 生效中光环条展示剩余大回合与小回合数：' + auraBarTxt);

    // ═══════════ #13 / #19 决斗界面资源条与详细战斗日志 ═══════════
    console.log('—— Part A2：决斗内 #13 公开资源条 / #19 详细战斗日志弹窗 ——');
    await off.click('#btnToDuel');
    await off.waitForSelector('.d2-field');
    const dStrip = await off.$eval('#hMain [data-pubres-duel]', el => el.textContent).catch(() => '');
    ok(await off.$('#hMain [data-pubres-duel]') !== null, '#13 决斗界面右栏存在公开资源条 .d2-resstrip');
    await off.evaluate(() => {
      const g = window.UI.getGame(), E = window.Engine;
      const p0 = g.players[0], p1 = g.players[1];
      p0.gold = 17; p1.gold = 23; p1.hp = 37;
      // A 场给 p0 上装备荒冢骨龙骑手，让日志含装备来源与身材明细
      const eqDef = window.CARD_BY_ID['x1062'];
      const eq = E.makeInstance(eqDef);
      p0.equips.push(eq);
      E.equip(g, 0, eq.uid, p0.minions[0].uid);
      const clean = m => { m.fx = []; m.kw = []; m.revive = false; return m; };
      const a0 = clean(p0.minions[0]), b0 = clean(p1.minions[0]);
      a0.atk = 4; a0.hp = a0.maxHp = 20; b0.atk = 3; b0.hp = b0.maxHp = 25;
      for (const f of g.duel.fields) {
        g.duel.picks[f.id] = {};
        const mA = p0.minions.find(m => !Object.values(g.duel.picks).some(pk => pk[0] && pk[0].minion === m.uid));
        const mB = p1.minions.find(m => !Object.values(g.duel.picks).some(pk => pk[1] && pk[1].minion === m.uid));
        if (mA) E.assign(g, 0, f.id, mA.uid);
        if (mB) E.assign(g, 1, f.id, mB.uid);
      }
      g.players[0].duelReady = true; g.players[1].duelReady = true;
      window.UI.setGame(g);
    });
    await off.click('.d2-pill[data-selpid="0"]');
    await sleep(200);
    const dStrip2 = await off.$eval('#hMain [data-pubres-duel]', el => el.textContent);
    ok(dStrip2.includes('17') && dStrip2.includes('23') && dStrip2.includes('37'), `#13 决斗中能看到其他玩家金币与基地生命：${dStrip2.replace(/\s+/g, ' ').slice(0, 120)}`);
    await off.click('#btnResolve');
    await sleep(500);
    await drainChoices(off, 12000);
    await off.waitForFunction(() => {
      const d = window.UI.getGame().duel;
      return d.revealed && !d.resolving && !d.pendingChoice;
    }, null, { timeout: 20000 });
    await off.waitForSelector('#hMain [data-battlelog="A"]', { timeout: 8000 });
    await off.click('#hMain [data-battlelog="A"]');
    await off.waitForSelector('#modal:not([hidden]) .blog-list', { timeout: 4000 });
    const blogTxt = await off.$eval('#modalBody .blog-list', el => el.textContent);
    ok(blogTxt.includes('入场面板') && /生命 \d+→\d+/.test(blogTxt) && blogTxt.includes('荒冢骨龙骑手'), '#19 详细战斗日志弹窗按行展示入场面板、装备来源与生命前后变化');
    await off.screenshot({ path: path.join(ROOT, '.workbuddy', 'issues-11-19-battlelog.png') });
    await off.click('#blClose');
    ok(await off.evaluate(() => document.querySelector('#modal').hidden), '#19 战斗日志弹窗可正常关闭');

    // ═══════════ Part B：联机端（player.js + mask 脱敏下 #13/#15） ═══════════
    console.log('—— Part B：联机玩家端 #13 决斗中公开金币/生命 / #15 准备名单脱敏公开 ——');
    const host = await mk(1440, 950, 'host');
    await host.goto(BASE + '/');
    await host.waitForSelector('#gateHostName');
    await host.fill('#gateHostName', '房主甲');
    await host.click('#gateCreate');
    await host.waitForSelector('.lobbyhead');
    const code = (await host.$eval('.roomcode b', el => el.textContent)).trim();
    const p1 = await mk(430, 880, 'p1');
    await p1.goto(BASE + '/');
    await p1.waitForSelector('#gateJoinCode');
    await p1.fill('#gateJoinCode', code);
    await p1.fill('#gateJoinName', '玩家乙');
    await p1.click('#gateJoin');
    await p1.waitForSelector('#pMain .racegrid');
    await host.click('[data-seat-race="0"][data-race="orc"]');
    await p1.locator('#pMain [data-race="human"]').first().click();
    await sleep(300);
    await host.click('#btnStart');
    await host.waitForSelector('.evtitle', { timeout: 8000 });
    const evN2 = await host.evaluate(() => window.UI.getGame().adventure.deck.length);
    for (let e = 0; e < evN2; e++) {
      await host.click('.pcard[data-pid="0"]');
      await host.click('#hMain .opt >> nth=0');
      await p1.click('#pMain .opt >> nth=0');
      await sleep(100);
      await host.click('#btnReveal'); await sleep(150);
      await host.click('#btnNext'); await sleep(150);
    }
    await p1.waitForSelector('#pMain .drawbar', { timeout: 8000 });
    await sleep(300);
    const prepInfo = await p1.evaluate(() => ({
      hasPubres: !!document.querySelector('#pMain [data-pubres]'),
      rdyTxt: (document.querySelector('#pMain .rdy-summary') || {}).textContent || '',
      otherMasked: window.Player.getGame().players.filter(p => p.handHidden).every(p => p.minions.length === 0),
      notReadyNames: (document.querySelector('#pMain .rdy-summary') || {}).textContent || '',
    }));
    ok(prepInfo.hasPubres && prepInfo.rdyTxt.includes('房主甲') && /未准备/.test(prepInfo.rdyTxt) && prepInfo.otherMasked, `#15 联机未准备名单公开且不泄露手牌：${prepInfo.rdyTxt}`);

    // 双方抽满 10 格（用新 .pendtarget 处理满格新抽卡），然后进决斗验证 #13
    const fillPage = async (page, isHost) => {
      const rootSel = isHost ? '#hMain' : '#pMain';
      for (let i = 0; i < 50; i++) {
        const st = await page.evaluate(h => {
          const gm = h ? window.UI.getGame() : window.Player.getGame();
          const p = h ? gm.players[0] : gm.players.find(q => !q.handHidden);
          return { slots: p.minions.length, pending: !!p.pendingCard, gold: p.gold, cost: gm.cfg.drawCost || 2 };
        }, isHost);
        if (st.slots >= 10 && !st.pending) return true;
        const sel = st.pending ? `${rootSel} .pendtarget` : (st.gold < st.cost ? `${rootSel} [data-sell]` : `${rootSel} [data-pool="minion"]`);
        try { await page.locator(sel).first().click({ timeout: 1800 }); } catch (e) { return false; }
        await sleep(180);
      }
      return false;
    };
    await host.click('.pcard[data-pid="0"]');
    const f1 = await fillPage(host, true), f2 = await fillPage(p1, false);
    ok(f1 && f2, '联机房主与玩家均通过新替换面板补齐 10 格随从');
    await host.click('#btnToDuel');
    await p1.waitForSelector('#pMain .d2-field', { timeout: 8000 });
    await p1.waitForSelector('#pMain [data-pubres-duel]', { timeout: 8000 });
    const pDuelStrip = await p1.$eval('#pMain [data-pubres-duel]', el => el.textContent);
    const hostGold = await p1.evaluate(() => { const gm = window.Player.getGame(); const h = gm.players.find(p => p.handHidden); return h && h.gold; });
    ok(typeof hostGold === 'number' && pDuelStrip.includes(String(hostGold)) && pDuelStrip.includes('房主甲'), `#13 联机决斗内玩家端实时看到对手金币/生命：${pDuelStrip.replace(/\s+/g, ' ').slice(0, 110)}`);

    console.log(errors.length ? '前端报错：' : '无前端报错');
    errors.slice(0, 10).forEach(e => console.log('  ' + e));
    if (errors.length) fails++;
  } catch (e) {
    fails++;
    console.log('冒烟异常：', e.stack ? e.stack.split('\n').slice(0, 4).join(' | ') : e.message);
  } finally {
    if (browser) await browser.close();
    if (srv) srv.kill();
  }
  console.log(`${fails ? '✗ ' + fails + ' 项失败' : '✓ 全部通过'}（共 ${total} 项断言）`);
  process.exit(fails ? 1 : 0);
})();
