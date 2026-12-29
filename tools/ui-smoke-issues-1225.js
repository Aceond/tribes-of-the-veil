// tools/ui-smoke-issues-1225.js —— 2026-12-25 GitHub issues #1/#3/#6/#7/#9/#10 浏览器端 UI 冒烟
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');
const PW = process.env.PLAYWRIGHT_CORE || 'playwright-core';
const { chromium } = require(PW);
const { drainChoices, sleep } = require('./ui-smoke-util');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, '.workbuddy');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9700 + Math.floor(Math.random() * 200);
const BASE = `http://127.0.0.1:${PORT}`;
const ROOM_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-iss-ui-'));
let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log('  ✗ ' + m); } };

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  let srv = null, browser = null;
  const errors = [];
  try {
    srv = spawn(process.execPath, [path.join(ROOT, 'server', 'server.js'), String(PORT)], {
      cwd: ROOT, env: Object.assign({}, process.env, { ROOMS_DIR: ROOM_DIR, ROOM_FILE: path.join(ROOM_DIR, 'legacy.json') }),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let srvLog = '';
    srv.stdout.on('data', d => srvLog += d);
    srv.stderr.on('data', d => srvLog += d);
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

    // ═══════════ Part A：离线 ui.js（#3 / #6 / #7 / #9 / #10） ═══════════
    console.log('—— Part A：离线端 #3 整理 / #7 结算抉择 / #9 战斗动画 / #6 确认推进 / #10 对战历史 ——');
    const off = await mk(1500, 950, 'offline');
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
    // #3 备战整理按钮
    await off.evaluate(() => {
      const g = window.UI.getGame();
      const mk = r => { const m = window.Engine.makeInstance(window.CARD_BY_ID['步兵'] || Object.values(window.CARD_BY_ID).find(c => c.name === '步兵')); m.rarity = r; m.fx = []; m.kw = []; return m; };
      const p = g.players[0];
      p.minions = [mk('common'), mk('mythic'), mk('rare'), mk('legend'), mk('epic')];
      window.UI.setGame(g);
    });
    await off.click('.pcard[data-pid="0"]');
    await off.click('#btnPrepSort');
    const prepOrder = await off.evaluate(() => window.UI.getGame().players[0].minions.map(m => m.rarity).join(','));
    ok(prepOrder === 'mythic,legend,epic,rare,common', '#3 备战点「整理卡牌」后按稀有度从高到低排列，实际 ' + prepOrder);

    // 直接补齐 10 格进决斗（走主持台 UI 按钮）
    await off.evaluate(() => {
      const g = window.UI.getGame();
      const base = g.players[0].minions[0];
      for (const p of g.players) {
        while (p.minions.length < 10) {
          const m = window.Engine.makeInstance(base.cardId);
          m.rarity = 'common'; m.fx = []; m.kw = []; m.revive = false;
          if (p.id === 1) { m.atk = 4; m.hp = m.maxHp = 12; }
          p.minions.push(m);
        }
      }
      window.UI.setGame(g);
    });
    await off.click('#btnToDuel');
    await off.waitForSelector('.d2-field');

    // 决斗中 #3 整理按钮 + 注入 x010 到 A 场（结算触发抉择），B 场安排对打（产生 #9 攻击/受击/伤害飘字动画）
    await off.click('.d2-pill[data-selpid="0"]');
    const setupRes = await off.evaluate(() => {
      const g = window.UI.getGame(), E = window.Engine;
      const p0 = g.players[0], p1 = g.players[1];
      const byName = n => Object.values(window.CARD_BY_ID).find(c => c.name === n);
      // 打乱 p0 稀有度顺序验证决斗整理
      const rar = ['common', 'mythic', 'rare'];
      p0.minions.forEach((m, i) => { m.rarity = rar[i % 3]; });
      const x010 = E.makeInstance(byName('年幼的安度因') || window.CARD_BY_ID['x010']);
      const bigA = E.makeInstance(byName('步兵')); bigA.atk = 8; bigA.hp = bigA.maxHp = 20; bigA.kw = []; bigA.fx = []; bigA.revive = false;
      p0.minions.push(x010, bigA);
      const eB = p1.minions[1]; eB.atk = 6; eB.hp = eB.maxHp = 20;
      E.assign(g, 0, 'A', x010.uid);
      E.assign(g, 0, 'B', bigA.uid);
      // 其余战场用普通兵填满（避免空放阻塞），同时保证 B 场对手派 eB 与 bigA 对打
      for (const f of g.duel.fields) {
        if (!g.duel.picks[f.id][0]) {
          const used = new Set(Object.values(g.duel.picks).map(mp => mp && mp[0] && mp[0].minion).filter(Boolean));
          const m = p0.minions.find(x => !used.has(x.uid));
          if (m) E.assign(g, 0, f.id, m.uid);
        }
        if (!g.duel.picks[f.id][1]) {
          const m = f.id === 'B' ? eB : p1.minions.find(x => !Object.values(g.duel.picks).some(mp => mp && mp[1] && mp[1].minion === x.uid));
          if (m) E.assign(g, 1, f.id, m.uid);
        }
      }
      window.UI.setGame(g);
      return { xUid: x010.uid };
    });
    await off.click('.d2-pill[data-selpid="0"]');
    await off.click('#btnDSort');
    const duelOrder = await off.evaluate(() => window.UI.getGame().players[0].minions.map(m => m.rarity).join(','));
    ok(duelOrder.split(',').every((r, i, a) => i === 0 || ['mythic', 'legend', 'epic', 'rare', 'common'].indexOf(r) >= ['mythic', 'legend', 'epic', 'rare', 'common'].indexOf(a[i - 1])), '#3 决斗点「整理卡牌」后随从按稀有度从高到低排序，实际 ' + duelOrder);
    ok(setupRes.xUid, '测试卡 x010 已就位');

    // 安装 MutationObserver 捕获一闪而过的攻击/受击/飘字动画类名
    await off.evaluate(() => {
      window.__fxSeen = {};
      const scan = el => {
        if (!el || el.nodeType !== 1) return;
        for (const cls of ['u-lunge', 'u-hit', 'dmg-float', 'fx-slash', 'base-float', 'line-in', 'spell-burst']) {
          if (el.classList && el.classList.contains(cls)) window.__fxSeen[cls] = (window.__fxSeen[cls] || 0) + 1;
        }
      };
      const ob = new MutationObserver(muts => {
        for (const mu of muts) {
          if (mu.type === 'attributes') scan(mu.target);
          for (const n of mu.addedNodes || []) {
            scan(n);
            if (n.querySelectorAll) n.querySelectorAll('[class]').forEach(scan);
          }
        }
      });
      ob.observe(document.querySelector('#hMain'), { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
      window.__fxOb = ob;
    });
    const subBefore = await off.evaluate(() => ({ round: window.UI.getGame().duel.round, sub: window.UI.getGame().duel.sub }));
    await off.click('#btnResolve');
    await off.waitForSelector('[data-bchoice]', { timeout: 8000 });
    ok(await off.$eval('#btnNextSub', el => el.disabled), '#7 抉择未完成时不能推进下一个小回合');
    const choiceInfo = await off.evaluate(() => ({
      mine: !!document.querySelector('[data-bchoice].mine'),
      pid: (window.UI.getGame().duel.pendingChoice || {}).pid,
      fid: (window.UI.getGame().duel.pendingChoice || {}).fieldId,
      fieldBadge: Array.from(document.querySelectorAll('#hMain .d2-field')).map(f => f.textContent).find(t => /等待抉择/.test(t)) || '',
    }));
    ok(choiceInfo.mine && choiceInfo.pid === 0 && choiceInfo.fid === 'A', '#7 结算触发 x010 抉择并暂停在 A 场，内联面板归属玩家1可操作');
    ok(!!choiceInfo.fieldBadge, '#7 暂停战场徽标显示「等待抉择」');
    // 抉择未决时即便满员确认也不推进
    await off.waitForTimeout(300);
    ok(await off.evaluate(() => window.UI.getGame().duel.revealed && !!window.UI.getGame().duel.pendingChoice), '#7 抉择挂起期间不会自动结算完或自动推进');
    // 点击「基地回复 3 血」（x010 的第 2 项，索引 1；先确认文案匹配）
    const pickIdx = await off.evaluate(() => {
      const btns = Array.from(document.querySelectorAll('[data-bchoice].mine .bco'));
      const i = btns.findIndex(b => /基地回复 3 血/.test(b.textContent));
      return i >= 0 ? i : 1;
    });
    await off.click(`[data-bchoice].mine .bco[data-bco="${pickIdx}"]`);
    await drainChoices(off, 8000);
    await off.waitForFunction(() => {
      const d = window.UI.getGame().duel;
      return d.revealed && !d.pendingChoice && !d.resolving && document.querySelectorAll('#hMain .badge.wait').length === 0;
    }, null, { timeout: 20000 });
    const fxSeen = await off.evaluate(() => { window.__fxOb.disconnect(); return window.__fxSeen; });
    ok((fxSeen['u-lunge'] || 0) > 0 && (fxSeen['u-hit'] || 0) > 0 && (fxSeen['dmg-float'] || 0) > 0, '#9 战斗播放中出现进攻位移 u-lunge、受击震动 u-hit 与伤害飘字 dmg-float，实际 ' + JSON.stringify(fxSeen));
    ok(await off.$('#btnConfirmSettle') !== null, '#6 结算完成后出现「确认本场结果」按钮');
    await off.screenshot({ path: path.join(OUT, 'issues-1225-duel-resolved.png') });

    // #6 只确认玩家1，不能推进；主持兜底按钮此时仍可看到
    await off.click('.d2-pill[data-selpid="0"]');
    await off.click('#btnConfirmSettle');
    await sleep(300);
    let stAfterOne = await off.evaluate(() => ({ round: window.UI.getGame().duel.round, sub: window.UI.getGame().duel.sub, conf: window.UI.getGame().players.map(p => !!p.duelConfirm), revealed: window.UI.getGame().duel.revealed }));
    ok(stAfterOne.revealed && stAfterOne.round === subBefore.round && stAfterOne.sub === subBefore.sub && stAfterOne.conf[0] && !stAfterOne.conf[1], '#6 只有部分玩家确认时不进入下一小回合，实际 ' + JSON.stringify(stAfterOne));

    // #10 对战历史弹窗：包含往期参战随从名、胜负与基地血量
    await off.click('[data-duelhist]');
    await off.waitForSelector('#modal:not([hidden]) .dh-list', { timeout: 4000 });
    const histTxt = await off.$eval('#modalBody', el => el.textContent);
    ok(/对战历史/.test(histTxt) && /战场 /.test(histTxt) && /胜|平局/.test(histTxt), '#10 对战历史弹窗展示往期战场与胜负信息');
    ok(histTxt.includes(setupRes ? '年幼的安度因' : '') || /安度因/.test(histTxt), '#10 对战历史记录了 x010 参战');
    await off.click('#dhClose');
    ok(await off.evaluate(() => document.querySelector('#modal').hidden), '#10 历史弹窗可正常关闭');

    // 补齐其余玩家确认（切席位点击确认按钮，验证走玩家动作 confirmSettle）
    for (let pid = 1; pid < 2; pid++) {
      await off.click(`.d2-pill[data-selpid="${pid}"]`);
      await off.click('#btnConfirmSettle');
    }
    await off.waitForFunction(sb => {
      const d = window.UI.getGame().duel;
      return !d.revealed && (d.round !== sb.round || d.sub !== sb.sub);
    }, subBefore, { timeout: 4000 });
    ok(true, '#6 全员确认后才推进到下一小回合');
    await off.close();

    // ═══════════ Part B：联机 player.js（#1 公开资源 / #3 整理 / #6 确认 / #10 历史） ═══════════
    console.log('—— Part B：联机玩家端 #1 公开资源与手牌保密 / #3 整理 / #6 确认推进 / #10 历史 ——');
    const host = await mk(1500, 950, 'host');
    await host.goto(BASE + '/');
    await host.waitForSelector('#gateHostName');
    await host.fill('#gateHostName', '房主');
    await host.click('#gateCreate');
    await host.waitForSelector('.lobbyhead');
    const code = (await host.$eval('.roomcode b', el => el.textContent)).trim();
    const p1 = await mk(430, 880, 'p1'), p2 = await mk(430, 880, 'p2');
    for (const [pg, nm] of [[p1, '阿狗'], [p2, '阿猪']]) {
      await pg.goto(BASE + '/');
      await pg.waitForSelector('#gateJoinCode');
      await pg.fill('#gateJoinCode', code);
      await pg.fill('#gateJoinName', nm);
      await pg.click('#gateJoin');
      await pg.waitForSelector('#pMain .racegrid');
    }
    await host.click('[data-seat-race="0"][data-race="orc"]');
    await p1.locator('#pMain [data-race="human"]').first().click();
    await p2.locator('#pMain [data-race="undead"]').first().click();
    await sleep(400);
    await host.click('#btnStart');
    await host.waitForSelector('.evtitle', { timeout: 8000 });
    for (let e = 0; e < 10; e++) {
      await host.click('.pcard[data-pid="0"]');
      await host.click('#hMain .opt >> nth=0');
      await p1.click('#pMain .opt >> nth=0');
      await p2.click('#pMain .opt >> nth=0');
      await sleep(120);
      await host.click('#btnReveal'); await sleep(180);
      await host.click('#btnNext'); await sleep(180);
    }
    await p1.waitForSelector('#pMain .drawbar', { timeout: 8000 });
    await p2.waitForSelector('#pMain .drawbar', { timeout: 8000 });
    await sleep(400);

    // #1 备战公开资源：显示他人金币/血量卡片，不显示他人手牌名称
    const pub1 = await p1.evaluate(() => {
      const gm = window.Player.getGame();
      const other = gm.players.find(pl => pl.id !== (gm.players.find(q => !q.handHidden) || {}).id);
      const el = document.querySelector(`#pMain [data-pubpid="${other.id}"]`);
      const otherOwnView = other.minions.map(m => m.name);
      return {
        pubresExists: !!document.querySelector('#pMain .pubres'),
        cardText: el ? el.textContent : '',
        gold: other.gold, hp: other.hp,
        otherMinions: otherOwnView,
        mainText: document.querySelector('#pMain').textContent,
        myMinions: (gm.players.find(q => !q.handHidden) || { minions: [] }).minions.map(m => m.name),
        handHiddenForOthers: other.handHidden === true && other.minions.length === 0,
      };
    });
    ok(pub1.pubresExists && pub1.cardText.includes(String(pub1.gold)) && pub1.cardText.includes(String(pub1.hp)), '#1 玩家端备战公开资源条显示其他玩家金币与血量，实际 ' + pub1.cardText);
    ok(pub1.handHiddenForOthers, '#1 服务端下发快照中他人手牌为空且标记 handHidden');
    const leakNames = pub1.otherMinions.filter(n => n && n.length >= 2 && !pub1.myMinions.includes(n) && pub1.mainText.includes(n));
    ok(leakNames.length === 0, '#1 玩家端页面不出现他人手牌专属卡名（泄露检查），疑似泄露：' + leakNames.join(','));

    // #3 玩家端整理按钮（联机走服务端动作）
    await p1.click('#btnPSort');
    await sleep(400);
    const p1Order = await p1.evaluate(() => {
      const gm = window.Player.getGame();
      const me = gm.players.find(q => !q.handHidden);
      return me.minions.map(m => m.rarity);
    });
    const rk = { mythic: 4, legend: 3, epic: 2, rare: 1, common: 0 };
    ok(p1Order.every((r, i) => i === 0 || rk[r] <= rk[p1Order[i - 1]]), '#3 联机玩家端点 #btnPSort 后手牌按稀有度排序，实际 ' + p1Order.join(','));

    // 三家补齐 10 格随从进决斗
    const clickQ = async (pg, sel) => { try { const l = pg.locator(sel).first(); if (!(await l.count())) return false; await l.click({ timeout: 2000 }); return true; } catch (e) { return false; } };
    const fillNet = async (pg, isHost) => {
      for (let i = 0; i < 30; i++) {
        const st = await pg.evaluate(h => {
          const gm = h ? window.UI.getGame() : window.Player.getGame();
          const p = h ? gm.players[0] : gm.players.find(q => !q.handHidden);
          let s = 0; for (const m of p.minions || []) s++;
          return { slots: s, pending: !!p.pendingCard, canDraw: p.gold >= (gm.cfg.drawCost || 2) || !!p.freeDraws, handHiddenOthers: gm.players.filter(q => q.id !== p.id).every(q => q.handHidden) };
        }, isHost);
        if (st.slots >= 10) return true;
        if (st.pending) { if (await clickQ(pg, isHost ? '#hMain [data-replace]' : '#pMain [data-replace]')) { await sleep(200); continue; } return false; }
        if (!st.canDraw) { if (await clickQ(pg, isHost ? '#hMain [data-sell]' : '#pMain [data-sell]')) { await sleep(200); continue; } return false; }
        if (!(await clickQ(pg, isHost ? '#hMain [data-pool="minion"]' : '#pMain [data-pool="minion"]'))) return false;
        await sleep(200);
      }
      return false;
    };
    await host.click('.pcard[data-pid="0"]');
    ok(await fillNet(host, true) && await fillNet(p1, false) && await fillNet(p2, false), '联机三家补齐 10 格随从');
    await host.click('#btnToDuel');
    await p1.waitForSelector('#pMain .d2-field', { timeout: 8000 });
    await p2.waitForSelector('#pMain .d2-field', { timeout: 8000 });
    await sleep(300);
    // 决斗中玩家端 #btnDSort 与备战历史按钮可见性
    ok(await p1.$('#pMain #btnDSort') !== null, '#3 玩家端决斗界面有「整理卡牌」按钮');
    ok(await p1.$('#pMain [data-duelhist]') !== null, '#10 玩家端决斗界面有「对战历史」入口');

    // 全员派兵（三小回合内每个玩家每个战场派 1 个；2~3 人局按实际战场与可派兵处理）并用服务端联机验证 #6 全员确认
    // 这里用页面内 HTTP 动作通道（带玩家 token）直接派遣，避免移动版点击选择态差异
    const subInfoBefore = await p1.evaluate(() => ({ round: window.Player.getGame().duel.round, sub: window.Player.getGame().duel.sub }));
    async function assignPage(page, selRoot) {
      const nFields = await page.evaluate(() => {
        const gm = window.Player && window.Player.getGame ? window.Player.getGame() : window.UI.getGame();
        return gm && gm.duel ? gm.duel.fields.length : 1;
      });
      for (let k = 0; k < nFields; k++) {
        const cards = await page.$$(`${selRoot} .d2-minions .card:not(.cooling)`);
        if (!cards.length) break;
        await cards[k % cards.length].click();
        await sleep(120);
        const fs2 = await page.$$(`${selRoot} .d2-mine`);
        if (!fs2[k]) break;
        await fs2[k].click();
        await sleep(180);
      }
    }
    await assignPage(p1, '#pMain');
    await assignPage(p2, '#pMain');
    await assignPage(host, '#hMain');
    await sleep(300);
    const canRes = await host.$('#btnResolve:not([disabled])');
    if (canRes) await host.click('#btnResolve');
    // 若出现抉择由房主代选直至结算完成（UI 层或接口层）
    await drainChoices(host, 8000);
    await host.waitForFunction(() => {
      const d = window.UI.getGame().duel;
      return d.revealed && !d.pendingChoice && !d.resolving;
    }, null, { timeout: 8000 });
    // 等所有客户端同步到已揭晓状态（#6 不再自动推进：等 600ms 检查仍未自动进下一小回合）
    await sleep(700);
    const stillRev = await p1.evaluate(() => window.Player.getGame().duel.revealed && !window.Player.getGame().duel.resolving);
    ok(stillRev, '#6 联机结算完成后不自动推进，等待玩家确认');
    ok(await p1.$('#btnConfirmSettle') !== null && await p2.$('#btnConfirmSettle') !== null, '#6 两名联机玩家端都出现确认结算按钮');
    // 历史弹窗在玩家端也能打开查看刚结算的小回合（mask 保留 duel.history）
    await p1.click('[data-duelhist]');
    await p1.waitForSelector('#modal:not([hidden]) .dh-list', { timeout: 4000 });
    const pHistTxt = await p1.$eval('#modalBody', el => el.textContent);
    ok(/已结算 1 个小回合/.test(pHistTxt) && /战场 /.test(pHistTxt), '#10 联机玩家端能查看刚结算的对战历史，实际片段 ' + pHistTxt.slice(0, 80));
    await p1.click('#dhClose');

    // 三名玩家各自点确认（房主端代席位0点击、玩家1/2点各自按钮）→ 自动进入下一小回合
    await host.click('.d2-pill[data-selpid="0"]');
    await host.click('#btnConfirmSettle');
    await sleep(300);
    ok(await p1.evaluate(sb => { const d = window.Player.getGame().duel; return d.revealed && d.round === sb.round && d.sub === sb.sub; }, subInfoBefore), '#6 联机只有房主确认后其他玩家仍停留在结算画面');
    await p1.click('#btnConfirmSettle');
    await p2.click('#btnConfirmSettle');
    await p1.waitForFunction(sb => { const d = window.Player.getGame().duel; return !d.revealed && (d.round !== sb.round || d.sub !== sb.sub); }, subInfoBefore, { timeout: 6000 });
    ok(true, '#6 联机全员点击确认后自动进入下一小回合');

    console.log(errors.length ? '前端报错：' : '无前端报错');
    errors.slice(0, 10).forEach(e => console.log('  ' + e));
    if (errors.length) fails++;
  } catch (e) {
    fails++;
    console.log('冒烟异常：', e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : e.message);
  } finally {
    if (browser) await browser.close();
    if (srv) srv.kill();
  }
  console.log(fails ? `✗ ${fails} 项失败` : '✓ issues #1/#3/#6/#7/#9/#10 UI 冒烟全部通过');
  process.exit(fails ? 1 : 0);
})();
