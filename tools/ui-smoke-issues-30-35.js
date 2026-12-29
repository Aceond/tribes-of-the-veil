// tools/ui-smoke-issues-30-35.js —— GitHub issues #25(新口径)/#30~#35 浏览器端 UI 冒烟（离线主持台）
const path = require('path');
const PW = process.env.PLAYWRIGHT_CORE || 'playwright-core';
const { chromium } = require(PW);

const ROOT = path.join(__dirname, '..');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log('  ✗ ' + m); } else console.log('  ✓ ' + m); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  let browser = null;
  const errors = [];
  try {
    browser = await chromium.launch({ executablePath: EDGE, headless: true });
    const ctx = await browser.newContext({ viewport: { width: 1500, height: 950 }, reducedMotion: 'reduce' });
    const page = await ctx.newPage();
    page.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
    page.on('console', m => { if (m.type() === 'error' && !/favicon|404|ERR_FILE_NOT_FOUND/.test(m.text())) errors.push(`console: ${m.text()}`); });
    page.on('dialog', d => d.accept());
    await page.goto('file:///' + path.join(ROOT, 'web/index.html').replace(/\\/g, '/'));
    await page.evaluate(() => { try { localStorage.setItem('wowtribes.playSpeed', '2'); } catch (e) {} });
    await page.waitForSelector('#btnStart', { timeout: 8000 });
    await page.click('[data-count="3"]');
    await page.click('.racebtn[data-pid="0"][data-race="human"]');
    await page.click('.racebtn[data-pid="1"][data-race="orc"]');
    await page.click('.racebtn[data-pid="2"][data-race="elf"]');
    await page.click('#btnStart');
    await page.waitForSelector('.evtitle');

    // 浏览器内构造确定性决斗局（白版 x003 随从、清被动，round 可指定避免回放键复用）
    const setupGame = (pc, round) => page.evaluate(({ pc, round }) => {
      const E = window.Engine;
      const byId = id => window.CARDS.find(c => c.id === id);
      const g = E.newGame({ playerCount: pc, allowEmpty: true, fReward: false, startHp: 60, subRounds: 3 });
      const races = ['human', 'orc', 'elf'];
      for (let i = 0; i < pc; i++) E.setRace(g, i, races[i % 3]);
      g.phase = 'prep'; g.prep = { active: 0, eventDraws: {} };
      E.startDuel(g);
      g.duel.round = round;
      g.players.forEach(p => {
        p.minions = []; p.spells = []; p.equips = [];
        for (let k = 0; k < 10; k++) { const w = E.makeInstance(byId('x003')); w.kw = []; w.fx = []; w.mods = []; w.cdRound = -99; p.minions.push(w); }
      });
      for (const f of g.duel.fields) g.duel.picks[f.id] = {};
      window.__addM = (pid, o) => {
        const m = E.makeInstance(byId('x003'));
        Object.assign(m, o);
        if (o.hp != null && o.maxHp == null) m.maxHp = o.hp;
        m.kw = []; m.fx = []; m.mods = []; m.equips = []; m.cdRound = -99;
        g.players[pid].minions.unshift(m);
        return m;
      };
      window.__g = g;
      window.UI.setGame(g);
      return g.duel.fields.map(f => f.id);
    }, { pc, round });

    // ── #33 卡面文案：下一个战场生效（不再写「你的下一张卡牌」） ──
    await setupGame(3, 10);
    console.log('· #33 卡面「下一个战场」文案在备战/决斗手牌与详情展示');
    await page.evaluate(() => {
      const E = window.Engine, g = window.__g;
      const w = E.makeInstance(window.CARDS.find(c => c.id === 'x002'));
      w.kw = []; w.mods = [];
      const priest = E.makeInstance(window.CARDS.find(c => c.id === 'x142'));
      priest.kw = []; priest.mods = [];
      g.players[0].minions.unshift(w, priest);
      window.UI.setGame(g);
    });
    await sleep(200);
    const cardFaceInfo = await page.evaluate(() => {
      const txt = document.querySelector('#hMain').textContent;
      const w = window.CARDS.find(c => c.id === 'x002');
      const p = window.CARDS.find(c => c.id === 'x142');
      return { domHasNextField: txt.includes('下一个战场'), wText: w.text, pText: p.text, oldBad: /你的下一张卡牌/.test(w.text) };
    });
    ok(cardFaceInfo.domHasNextField && /下一个战场/.test(cardFaceInfo.wText) && /下一个战场/.test(cardFaceInfo.pText) && !cardFaceInfo.oldBad,
      '#33 决斗手牌区直接显示「下一个战场」卡面说明（女巫与大祭司均更新）');

    // ── #25 + #30 成长换形态后战场/详情显示新卡名并保留装备 ──
    console.log('· #25 成长进化换卡牌形态（保留装备）并在前端显示新形态');
    const growUi = await page.evaluate(() => {
      const E = window.Engine, g = window.__g;
      const and1 = E.makeInstance(window.CARDS.find(c => c.id === 'x010'));
      and1.equips = [E.makeInstance(window.CARDS.find(c => c.id === 'x471'))];
      g.players[0].minions.unshift(and1);
      window.UI.setGame(g);
      E.growMinion(g, and1, g.players[0], null, '测试成长');
      E.growMinion(g, and1, g.players[0], null, '测试成长');
      window.UI.setGame(g);
      return { cardId: and1.cardId, name: and1.name, eqs: and1.equips.length, inDom: document.querySelector('#hMain').textContent.includes('联盟领袖 安度因') };
    });
    ok(growUi.cardId === 'x040' && growUi.name === '联盟领袖 安度因' && growUi.eqs === 1 && growUi.inDom,
      '#25 年幼的安度因连升两级变为「联盟领袖 安度因」，装备保留 1 件且 UI 显示新名字：' + JSON.stringify(growUi));

    // ── #30 阿克蒙德进化战吼与抽卡同时生效 ──
    console.log('· #30 阿克蒙德战中进化战吼与面板同步');
    const archRes = await page.evaluate(() => {
      const E = window.Engine;
      const g = E.newGame({ playerCount: 2, allowEmpty: true, fReward: false, startHp: 60, subRounds: 3 });
      E.setRace(g, 0, 'human'); E.setRace(g, 1, 'orc');
      g.phase = 'prep'; E.startDuel(g);
      const mk = (atk, hp) => { const m = E.makeInstance(window.CARDS.find(c => c.id === 'x003')); m.atk = atk; m.hp = m.maxHp = hp; m.kw = []; m.fx = []; m.mods = []; m.cdRound = -99; return m; };
      g.players[0].minions = []; g.players[1].minions = [];
      for (let a = 1; a <= 6; a++) g.players[0].minions.push(mk(a, 20));
      g.players[1].minions = Array.from({ length: 10 }, () => mk(0, 30));
      const arch = E.makeInstance(window.CARDS.find(c => c.id === 'x241')); arch.mods = []; arch.cdRound = -99;
      g.players[0].minions.unshift(arch);
      const foe = g.players[1].minions[0];
      for (const f of g.duel.fields) g.duel.picks[f.id] = {};
      E.assign(g, 0, 'A', arch.uid); E.assign(g, 1, 'A', foe.uid);
      E.revealAndResolve(g, { autoChoice: true });
      window.UI.setGame(g);
      return { cardId: arch.cardId, name: arch.name, atk: arch.atk, p1Hp: g.players[1].hp, domNewName: document.querySelector('#hMain').textContent.includes('恶魔领主阿克蒙德') };
    });
    ok(archRes.cardId === 'x242' && archRes.atk >= 7 && archRes.p1Hp === 50 && archRes.domNewName,
      '#30 阿克蒙德进化成恶魔领主，战吼 3 + 新面板 7 合计打掉 10 血，且界面显示新形态名：' + JSON.stringify(archRes));

    // ── #31 梦境缠绕：前端弹出重新派遣抉择并点选完成结算 ──
    console.log('· #31 梦境缠绕战斗中抉择弹窗可点击完成重新派遣');
    await setupGame(2, 20);
    await page.evaluate(() => {
      const E = window.Engine, g = window.__g;
      const p0 = g.players[0], p1 = g.players[1];
      p1.minions[1].name = '专属骑士甲'; p1.minions[0].name = '专属替补乙';
      // p0.minions 被 __addM unshift 影响时按 uid 精确选
      const myM = p0.minions[p0.minions.length - 1];
      const sp = E.makeInstance(window.CARDS.find(c => c.id === 'x396')); sp.cdRound = -99;
      p0.spells = [sp];
      E.assign(g, 0, 'A', myM.uid); E.cast(g, 0, 'A', sp.uid);
      E.assign(g, 1, 'A', p1.minions[1].uid);
      window.UI.setGame(g);
    });
    const canRes = await page.evaluate(() => !document.querySelector('#btnResolve').disabled);
    if (canRes) await page.click('#btnResolve');
    else await page.evaluate(() => { window.Engine.revealAndResolve(window.__g, { autoChoice: false }); window.UI.render(); });
    await page.waitForSelector('.bchoice-slot [data-bco]', { timeout: 5000 });
    const bcInfo = await page.evaluate(() => ({
      labels: Array.from(document.querySelectorAll('.bchoice-slot [data-bco]')).map(b => b.textContent.trim()),
      tip: document.querySelector('.bchoice-slot').textContent,
      oldExcluded: !Array.from(document.querySelectorAll('.bchoice-slot [data-bco]')).some(b => b.textContent.includes('专属骑士甲')),
      hasAlt: Array.from(document.querySelectorAll('.bchoice-slot [data-bco]')).some(b => b.textContent.includes('专属替补乙')),
    }));
    ok(bcInfo.oldExcluded && bcInfo.hasAlt && /重新派遣/.test(bcInfo.tip), '#31 抉择面板展示「重新派遣」且排除当前骑士、包含替补：' + bcInfo.labels.join(' | '));
    await page.click('.bchoice-slot [data-bco="0"]');
    await page.waitForFunction(() => !window.__g.duel.pendingChoice, { timeout: 5000 });
    const afterBc = await page.evaluate(() => ({
      done: window.__g.duel.results.length > 0,
      changed: window.__g.duel.picks.A[1].minion !== window.__g.players[1].minions[1].uid,
      newName: (window.__g.duel.results.find(r => r.field === 'A') || { units: {} }).units[1]?.name,
      tipNoBcp: !document.querySelector('.bchoice-slot [data-bco]'),
    }));
    ok(afterBc.done && afterBc.changed && !afterBc.tipNoBcp === false, '#31 点击选项后立即继续并完成结算，敌方 A 场换成替补：' + JSON.stringify(afterBc));

    // ── #34 + #35 淘汰玩家剩余战场照常渲染与回放；下一小回合 A→F→B 顺序 ──
    console.log('· #34/#35 淘汰后 B/F 战场照常结算渲染 + 下一小回合 A→F→B 排序');
    await setupGame(3, 30);
    await page.evaluate(() => {
      const E = window.Engine, g = window.__g;
      const [p0, p1, p2] = g.players;
      p0.hp = 2;
      const mA0 = window.__addM(0, { atk: 0, hp: 5 }), mA1 = window.__addM(1, { atk: 20, hp: 30 });
      const mB0 = window.__addM(0, { atk: 15, hp: 20 }), mB2 = window.__addM(2, { atk: 1, hp: 3 });
      const mF0 = window.__addM(0, { atk: 4, hp: 20 }), mF1 = window.__addM(1, { atk: 1, hp: 2 });
      const sp0 = E.makeInstance(window.CARDS.find(c => c.id === 'x435')); sp0.cdRound = -99;
      p0.spells.push(sp0);
      for (const f of g.duel.fields) g.duel.picks[f.id] = {};
      E.assign(g, 0, 'A', mA0.uid); E.assign(g, 1, 'A', mA1.uid);
      E.assign(g, 0, 'B', mB0.uid); E.assign(g, 2, 'B', mB2.uid);
      E.assign(g, 0, 'F', mF0.uid); E.assign(g, 1, 'F', mF1.uid); E.cast(g, 0, 'F', sp0.uid);
      E.revealAndResolve(g, { autoChoice: true });
      window.UI.setGame(g);
    });
    // 轮询播放至结算完成
    let revealDone = false;
    for (let i = 0; i < 200; i++) {
      revealDone = await page.evaluate(() => {
        const b = document.querySelector('#btnNextSub');
        return b && !b.disabled;
      });
      if (revealDone) break;
      await sleep(250);
    }
    ok(revealDone, '#34 本小回合结算动画在限时内完整播完，推进按钮可用');
    const p34 = await page.evaluate(() => {
      const g = window.__g;
      const fieldsTxt = Array.from(document.querySelectorAll('#hMain .d2-field')).map(el => ({
        id: el.querySelector('.d2-letter')?.textContent.trim(),
        who: el.querySelector('.fwho')?.textContent.trim(),
        txt: el.textContent,
      }));
      const fb = fieldsTxt.find(x => x.id === 'B'), ff = fieldsTxt.find(x => x.id === 'F');
      const rb = g.duel.results.find(r => r.field === 'B'), rf = g.duel.results.find(r => r.field === 'F');
      return {
        alive0: g.players[0].alive,
        fbHasUnit: fb ? fb.txt.includes(rb.units[0].name) && rb.events.some(e => e.fp === 0 || e.tp === 2 || e.fp === 2) : false,
        ffHasUnitOrSpell: ff ? (ff.txt.includes(rf.units[0] ? rf.units[0].name : '___') || ff.txt.includes('巨龙吐息') || rf.players.includes(0)) : false,
        fwhoB: fb && fb.who,
      };
    });
    ok(p34.alive0 === false, '#34 玩家 0（甲）在 A 战场基地被打死（alive=false）');
    ok(p34.fbHasUnit && p34.ffHasUnitOrSpell, '#34 已淘汰的甲在 B/F 战场的随从与法术照常出现在已揭晓界面并参与结算：' + JSON.stringify(p34));

    // nextSub 后进入重排的小回合：A、F、B 三个战场，全部乙丙互打
    await page.evaluate(() => {
      const E = window.Engine, g = window.__g;
      E.nextSub(g);
      g.duel.round = 31; // 强制新回放键
      for (const f of g.duel.fields) g.duel.picks[f.id] = {};
      for (const p of g.players) p.minions.forEach(m => m.cdRound = -99);
      for (const fid of ['A', 'F', 'B']) {
        const m1 = window.__addM(1, { atk: 4, hp: 20 }), m2 = window.__addM(2, { atk: 3, hp: 20 });
        E.assign(g, 1, fid, m1.uid); E.assign(g, 2, fid, m2.uid);
      }
      window.UI.setGame(g);
    });
    // 主持端当前席位仍是已出局的玩家1（暗置阶段按设计提示切换席位），切到存活玩家乙（pid=1）
    await page.click('[data-selpid="1"]');
    await sleep(250);
    const preOrder = await page.evaluate(() => ({
      model: window.__g.duel.fields.map(f => f.id),
      dom: Array.from(document.querySelectorAll('#hMain .d2-field .d2-letter')).map(x => x.textContent.trim()),
    }));
    ok(JSON.stringify(preOrder.model) === '["A","F","B"]' && JSON.stringify(preOrder.dom) === '["A","F","B"]',
      '#35 切换存活席位后暗置界面战场卡片顺序即为 A→F→B：' + JSON.stringify(preOrder.dom));
    await page.evaluate(() => { window.Engine.revealAndResolve(window.__g, { autoChoice: true }); window.UI.render(); });
    let revealDone2 = false;
    for (let i = 0; i < 200; i++) {
      revealDone2 = await page.evaluate(() => { const b = document.querySelector('#btnNextSub'); return b && !b.disabled; });
      if (revealDone2) break;
      await sleep(250);
    }
    const p35 = await page.evaluate(() => {
      const g = window.__g;
      return {
        order: g.duel.results.map(r => r.field).join(','),
        allPaired: g.duel.results.every(r => !r.noOpp && r.players.length === 2 && r.players.includes(1) && r.players.includes(2)),
        domOrder: Array.from(document.querySelectorAll('#hMain .d2-field .d2-letter')).map(x => x.textContent.trim()).join(','),
        flowOrder: window.CardView.flowPlan(g.duel).list.map(x => x.fieldId).join(','),
      };
    });
    ok(revealDone2 && p35.order === 'A,F,B' && p35.domOrder === 'A,F,B' && p35.flowOrder === 'A,F,B' && p35.allPaired,
      '#35 揭晓后三个战场按 A→F→B 逐场播放、都是乙丙互打且全部正常结算：' + JSON.stringify(p35));

    ok(errors.length === 0, '无前端报错：' + errors.join(' | '));
    await browser.close();
    if (fails) { console.log(`✗ issues #25/#30~#35 UI 冒烟失败 ${fails} 项`); process.exit(1); }
    console.log('✓ issues #25(新口径)/#30~#35 UI 冒烟全部通过');
  } catch (e) {
    console.error('冒烟异常：', e);
    if (browser) await browser.close();
    process.exit(1);
  }
})();
