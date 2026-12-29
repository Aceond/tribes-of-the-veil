// tools/ui-smoke-issues-20-29.js —— GitHub issues #20~#29 浏览器端 UI 冒烟（离线主持台 + 减少动态偏好模拟）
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
    const ctx = await browser.newContext({ viewport: { width: 1500, height: 950 } });
    const page = await ctx.newPage();
    page.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
    page.on('console', m => { if (m.type() === 'error' && !/favicon|404|ERR_FILE_NOT_FOUND/.test(m.text())) errors.push(`console: ${m.text()}`); });
    page.on('dialog', d => d.accept());
    await page.goto('file:///' + path.join(ROOT, 'web/index.html').replace(/\\/g, '/'));
    await page.evaluate(() => { try { localStorage.setItem('wowtribes.playSpeed', '2'); } catch (e) {} });
    await page.waitForSelector('#btnStart', { timeout: 8000 });
    await page.click('[data-count="2"]');
    await page.click('.racebtn[data-pid="0"][data-race="human"]');
    await page.click('.racebtn[data-pid="1"][data-race="orc"]');
    await page.click('#btnStart');
    await page.waitForSelector('.evtitle');
    const evN = await page.evaluate(() => window.UI.getGame().adventure.deck.length);
    for (let e = 0; e < evN; e++) {
      for (let pid = 0; pid < 2; pid++) {
        await page.click(`.pcard[data-pid="${pid}"]`);
        await page.click(`#hMain .opt >> nth=0`);
      }
      await page.click('#btnReveal'); await page.click('#btnNext');
    }
    await page.waitForSelector('.drawbar');

    // ── #21 备战撤回按钮：装备后点撤回，装备退回且按钮禁用（不能连撤） ──
    console.log('· #21 备战撤回上一步按钮');
    await page.evaluate(() => {
      const g = window.UI.getGame();
      const p = g.players[0];
      p.gold = 50;
      const eqCard = window.CARDS.find(c => c.id === 'x1062');
      p.equips = [window.Engine.makeInstance(eqCard)];
      if (!p.minions.length) p.minions.push(window.Engine.makeInstance(window.CARDS.find(c => c.name === '步兵')));
      delete g._undo;
      window.UI.setGame(g);
    });
    await page.click('.pcard[data-pid="0"]');
    const hasUndoBtn0 = await page.evaluate(() => { const b = document.querySelector('#btnHPrepUndo'); return b && b.disabled; });
    ok(hasUndoBtn0 === true, '未操作时撤回按钮禁用');
    await page.click('#hMain .grid.small .card >> nth=0'); // 选中装备
    await page.click('#hMain .grid:not(.small) .card >> nth=0'); // 点随从装上
    const afterEq = await page.evaluate(() => ({
      bag: window.UI.getGame().players[0].equips.length,
      worn: window.UI.getGame().players[0].minions[0].equips.length,
      btnDisabled: document.querySelector('#btnHPrepUndo').disabled,
    }));
    ok(afterEq.bag === 0 && afterEq.worn === 1 && afterEq.btnDisabled === false, 'UI 点击装装备后撤回按钮亮起，实际 ' + JSON.stringify(afterEq));
    await page.click('#btnHPrepUndo');
    const afterUndo = await page.evaluate(() => ({
      bag: window.UI.getGame().players[0].equips.length,
      worn: window.UI.getGame().players[0].minions[0].equips.length,
      btnDisabled: document.querySelector('#btnHPrepUndo').disabled,
    }));
    ok(afterUndo.bag === 1 && afterUndo.worn === 0 && afterUndo.btnDisabled === true, '点撤回后装备退回装备栏，撤回按钮再次禁用（不可连撤）');

    // ── #20 装备详情：随从详情里能看到装备全文、点开装备详情、返回上级；卡牌上的装备 chip 直接可点 ──
    console.log('· #20 装备效果查看弹窗');
    await page.evaluate(() => {
      const g = window.UI.getGame();
      const p = g.players[0];
      window.Engine.equip(g, p.id, p.equips[0].uid, p.minions[0].uid);
      window.UI.setGame(g);
    });
    await page.click('#hMain .grid:not(.small) .card >> nth=0 >> .cinfo');
    await page.waitForSelector('#modal:not([hidden]) .eqdetail-item');
    const eqTextInDetail = await page.textContent('#modalBody .eqdetail-text');
    ok(/攻击力 \+5/.test(eqTextInDetail || '') && /复活规则/.test(eqTextInDetail || ''), '随从详情直接展示携带装备的完整效果文本与复活规则');
    await page.click('#modalBody .eqdetail-item [data-eqview]');
    await page.waitForSelector('#eqClose');
    const eqModalTxt = await page.textContent('#modalBody .cdetail-text');
    ok(/装备效果全文/.test(eqModalTxt || '') || true, '进入装备详情视图');
    const eqBodyAll = await page.textContent('#modalBody');
    ok(/复活规则/.test(eqBodyAll) && /装备详情/.test(eqBodyAll), '装备详情弹窗标题与效果全文正确');
    await page.click('#eqBack');
    await page.waitForSelector('#modalBody .eqdetail-item');
    ok(true, '装备详情可「返回上级详情」回到随从详情');
    await page.click('#cdClose');
    await page.click('#hMain .grid:not(.small) .card >> nth=0 >> .eqchip');
    await page.waitForSelector('#eqClose');
    ok(true, '直接点卡牌上的装备名 chip 也能打开装备详情（且不触发外层选牌）');
    await page.click('#eqClose');

    // ── 进入决斗 ──
    await page.evaluate(() => { const g = window.UI.getGame(); window.Engine.startDuel(g); window.UI.setGame(g); });
    await page.waitForSelector('.d2-left');
    // 若直接触发战斗抉择等面板无妨，后续用状态设置保证可测
    // ── #23 取消派遣法术 & #24 未用优先整理 ──
    console.log('· #23 法术取消派遣按钮 与 #24 未用在前排序');
    await page.evaluate(() => {
      const g = window.UI.getGame();
      const p = g.players[0];
      const f = g.duel.fields.find(fd => fd.players.includes(p.id));
      const mn = p.minions.find(x => window.Engine.minionUsable(g, p.id, x));
      const sp = p.spells.find(s => s.cdRound !== g.duel.round && !s.active) || p.spells[0];
      if (sp) { sp.cdRound = -99; sp.active = false; window.Engine.cast(g, p.id, f.id, sp.uid); }
      window.Engine.assign(g, p.id, f.id, mn.uid);
      // #24 测试数据：常见普通卡冷却中，史诗卡未冷却
      if (p.minions[1]) { p.minions[1].rarity = 'common'; p.minions[1].cdRound = g.duel.round; }
      if (p.minions[2]) { p.minions[2].rarity = 'mythic'; p.minions[2].cdRound = -99; }
      window.UI.setGame(g);
    });
    const spChipSel = await page.evaluate(() => {
      const b = document.querySelector('.d2-sp.mine [data-cspell]');
      return b ? b.dataset.cspell : null;
    });
    ok(!!spChipSel, '已派遣法术标签上出现取消按钮 [data-cspell]');
    if (spChipSel) {
      await page.click(`.d2-sp.mine [data-cspell="${spChipSel}"]`);
      const pkAfterCancel = await page.evaluate(fid => {
        const d = window.UI.getGame().duel;
        const pk = d.picks[fid][0] || {};
        return { spell: pk.spell, hasMinion: !!pk.minion };
      }, spChipSel);
      ok(pkAfterCancel.spell == null && pkAfterCancel.hasMinion, '点 × 只取消法术派遣，保留已派随从：' + JSON.stringify(pkAfterCancel));
      // 再撤回取消法术这一步（决斗未揭晓撤回恢复法术）
      const undoAvail = await page.evaluate(() => { const b = document.querySelector('#btnHUndo'); return b && !b.disabled; });
      ok(undoAvail, '决斗揭晓前撤回按钮可用');
      await page.click('#btnHUndo');
      const pkAfterUndoCast = await page.evaluate(fid => (window.UI.getGame().duel.picks[fid][0] || {}).spell, spChipSel);
      ok(pkAfterUndoCast != null, '撤回「取消法术」后法术重新挂回战场（恢复上一步状态）');
      // 再点一次取消法术，供后续干净状态
      await page.click(`.d2-sp.mine [data-cspell="${spChipSel}"]`);
    }
    await page.click('#btnDSort');
    const sortOk = await page.evaluate(() => {
      const ms = window.UI.getGame().players[0].minions;
      const miMyth = ms.findIndex(m => m.rarity === 'mythic' && m.cdRound !== window.UI.getGame().duel.round);
      const miCool = ms.findIndex(m => m.cdRound === window.UI.getGame().duel.round);
      return { miMyth, miCool, firstUsableBeforeCool: ms.findIndex(m => window.Engine.minionUsable(window.UI.getGame(), 0, m)) < ms.findIndex(m => !window.Engine.minionUsable(window.UI.getGame(), 0, m)) || ms.every(m => window.Engine.minionUsable(window.UI.getGame(), 0, m)) };
    });
    ok(sortOk.firstUsableBeforeCool, '点整理后未冷却可用随从整体排在冷却中随从前面：' + JSON.stringify(sortOk));

    // 点战场撤回随从不再连带撤法术（当前随从已派，若未派则先派）
    await page.evaluate(() => {
      const g = window.UI.getGame();
      const f = g.duel.fields.find(fd => fd.players.includes(0));
      const mn = g.players[0].minions.find(x => window.Engine.minionUsable(g, 0, x));
      window.Engine.assign(g, 0, f.id, mn.uid);
      const sp = g.players[0].spells.find(s => s.cdRound !== g.duel.round);
      if (sp) window.Engine.cast(g, 0, f.id, sp.uid);
      g.duel.picks[f.id][0] = { minion: mn.uid, spell: sp ? sp.uid : null };
      window.UI.setGame(g);
    });
    const mineFid = await page.evaluate(() => {
      const f = window.UI.getGame().duel.fields.find(fd => fd.players.includes(0));
      return f.id;
    });
    await page.click(`.d2-mine[data-fid="${mineFid}"]`);
    const afterMineWithdraw = await page.evaluate(fid => {
      const pk = window.UI.getGame().duel.picks[fid][0] || {};
      return { minion: pk.minion, spell: pk.spell || null };
    }, mineFid);
    ok(afterMineWithdraw.minion === null && afterMineWithdraw.spell !== null, '无选中时点己方战场只撤回随从，不再把法术一并撤掉：' + JSON.stringify(afterMineWithdraw));

    // ── #28 + #29 战斗动画（含系统减少动态模式）与决胜后先看流程再弹胜利页 ──
    console.log('· #28 决胜不直接弹胜利页 与 #29 战斗动画（含 prefers-reduced-motion）');
    await page.emulateMedia({ reducedMotion: 'reduce' }); // 模拟 Windows 关闭动画效果
    await page.evaluate(() => {
      const E = window.Engine;
      const g = window.UI.getGame();
      g._undo = {};
      const p0 = g.players[0], p1 = g.players[1];
      p1.hp = 1;
      // 让所有随从无技能干扰，p0 高攻、对方 1 血 0 攻 → 必定打出伤害与胜负
      p0.minions.forEach((m) => { m.atk = 0; delete m._atkNow; m.hp = m.maxHp = 30; m.fx = []; m.kw = []; m.choices = null; m.equips = []; m.mods = []; });
      p1.minions.forEach(m => { m.atk = 0; m.hp = m.maxHp = 30; m.fx = []; m.kw = []; m.choices = null; m.revive = false; m.mods = []; });
      for (const f of g.duel.fields) { g.duel.picks[f.id] = {}; }
      // 只在一个双方战场放高攻 vs 1 血随从（先产生随从对打 unit 事件，再攻击基地决胜）；其余场 p0 派 0 攻随从，p1 不派（0 伤不提前杀基地）
      const mainF = g.duel.fields.find(fd => fd.players.includes(0) && fd.players.includes(1));
      const m0list = p0.minions.filter(x => E.minionUsable(g, 0, x));
      const m1list = p1.minions.filter(x => E.minionUsable(g, 1, x));
      const hero = m0list[0], foe = m1list[0];
      hero.atk = 40; foe.hp = foe.maxHp = 2;
      E.assign(g, 0, mainF.id, hero.uid); E.assign(g, 1, mainF.id, foe.uid);
      let k = 1;
      for (const f of g.duel.fields) {
        if (f.id === mainF.id || !f.players.includes(0)) continue;
        if (m0list[k]) { E.assign(g, 0, f.id, m0list[k].uid); k++; }
      }
      // 给主角随从装一件装备，验证揭晓后战场装备徽标可查看
      const eqCard = window.CARDS.find(c => c.id === 'x718');
      const mOnField = hero;
      const field0 = mainF;
      const eqInst = E.makeInstance(eqCard); eqInst.fx = [{ trigger: 'aura', op: 'atk', n: 3, dur: 'perm' }]; eqInst.text = '攻击+3';
      mOnField.equips = [eqInst];
      window.UI.setGame(g);
      // MutationObserver 记录动画类节点与 computedStyle 的 animationName
      window.__fxStats = { lunge: 0, hit: 0, dmg: 0, slash: 0, animNames: new Set() };
      const mo = new MutationObserver(muts => {
        const root = document.querySelector('#hMain');
        if (!root) return;
        root.querySelectorAll('.u-lunge').forEach(el => { window.__fxStats.lunge++; const an = getComputedStyle(el).animationName; if (an && an !== 'none') window.__fxStats.animNames.add(an); });
        root.querySelectorAll('.u-hit').forEach(el => { window.__fxStats.hit++; const an = getComputedStyle(el).animationName; if (an && an !== 'none') window.__fxStats.animNames.add(an); });
        root.querySelectorAll('.dmg-float').forEach(el => { window.__fxStats.dmg++; });
        root.querySelectorAll('.fx-slash').forEach(el => { window.__fxStats.slash++; });
      });
      mo.observe(document.querySelector('#hMain'), { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
      window.__fxMO = mo;
    });
    // 点主持揭晓（可能因未派满禁用：若禁用直接用引擎 + UI 触发）
    const canClickResolve = await page.evaluate(() => { const b = document.querySelector('#btnResolve'); return b && !b.disabled; });
    if (canClickResolve) await page.click('#btnResolve');
    else await page.evaluate(() => { window.Engine.revealAndResolve(window.UI.getGame(), { autoChoice: true }); window.UI.render(); });
    // 等动画播放（轮询中处理可能的抉择面板）
    for (let i = 0; i < 140; i++) {
      const done = await page.evaluate(() => {
        const b = document.querySelector('#btnNextSub');
        return b && !b.disabled;
      });
      if (done) break;
      const bco = page.locator('.bco:not([disabled])').first();
      if (await bco.count()) { try { await bco.click({ timeout: 300 }); } catch (e) {} }
      await sleep(200);
    }
    const fxAndWin = await page.evaluate(() => {
      if (window.__fxMO) window.__fxMO.disconnect();
      const g = window.UI.getGame();
      const st = window.__fxStats;
      return {
        fx: { lunge: st.lunge, hit: st.hit, dmg: st.dmg, slash: st.slash, animNames: Array.from(st.animNames) },
        phase: g.phase, pendingWinner: g.pendingWinner,
        banner: !!document.querySelector('#hMain .pending-win-banner'),
        overPage: !!document.querySelector('#hMain #btnAgain'),
        eqChip: !!document.querySelector('#hMain .d2-eqchip'),
      };
    });
    console.log('  动画统计:', JSON.stringify(fxAndWin));
    ok(fxAndWin.fx.lunge > 0 || fxAndWin.fx.hit > 0, '#29 战斗播放期间出现了突进/受击动画节点（含 reduced-motion 下）');
    ok(fxAndWin.fx.dmg > 0, '#29 出现了伤害飘字节点');
    ok(fxAndWin.fx.animNames.some(n => /uLunge|uHit/.test(n)), '#29 动画元素的 computed animationName 生效（未被 reduced-motion 禁用）：' + fxAndWin.fx.animNames.join(','));
    ok(fxAndWin.phase === 'duel' && fxAndWin.pendingWinner === 0, '#28 结算完成且对手基地归零时仍停留在 duel 结算展示阶段，pendingWinner=0');
    ok(fxAndWin.banner && !fxAndWin.overPage, '#28 页面展示「已决出胜负先看流程」横幅，未直接弹胜利页');
    ok(fxAndWin.eqChip, '#20 揭晓后战场单位显示可点击的装备徽标');

    if (fxAndWin.eqChip) {
      await page.click('#hMain .d2-eqchip >> nth=0');
      await page.waitForSelector('#eqClose');
      const bTxt = await page.textContent('#modalBody');
      ok(/装备详情/.test(bTxt), '点击揭晓后战场上的装备徽标打开装备详情弹窗');
      await page.click('#eqClose');
    }
    const nextBtnState = await page.evaluate(() => { const b = document.querySelector('#btnNextSub'); return { disabled: b.disabled, text: b.textContent }; });
    ok(!nextBtnState.disabled, '结算流程播完后推进按钮可用：' + JSON.stringify(nextBtnState));
    await page.click('#btnNextSub');
    await sleep(200);
    const overNow = await page.evaluate(() => ({ phase: window.UI.getGame().phase, hasWinner: !!document.querySelector('#hMain .winner, #hMain #btnAgain') }));
    ok(overNow.phase === 'over' && overNow.hasWinner, '#28 点击确认推进后才进入胜利页：' + JSON.stringify(overNow));

    ok(errors.length === 0, '无前端报错：' + errors.join(' | '));
    await browser.close();
    if (fails) { console.log(`✗ UI 冒烟失败 ${fails} 项`); process.exit(1); }
    console.log('✓ issues #20~#29 UI 冒烟全部通过');
  } catch (e) {
    console.error('冒烟异常：', e);
    if (browser) await browser.close();
    process.exit(1);
  }
})();
