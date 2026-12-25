// tools/ui-smoke-util.js —— UI 冒烟公共辅助：自动处理结算过程中出现的内联抉择（#7）
const sleep = ms => new Promise(r => setTimeout(r, ms));

// 在给定 page 上把当前出现的本人（或主持台可代选的）抉择全部点完，直到本小回合结算完成或超时
async function drainChoices(page, ms = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const handled = await page.evaluate(() => {
      const box = document.querySelector('[data-bchoice].mine');
      if (!box) return false;
      const okBtn = box.querySelector('[data-bc-ok]:not([disabled])');
      if (okBtn) { okBtn.click(); return true; }
      const opt = box.querySelector('[data-bco]:not([disabled]):not(.on)');
      if (opt) { opt.click(); return true; }
      const anyOpt = box.querySelector('[data-bco]:not([disabled])');
      if (anyOpt) { anyOpt.click(); return true; }
      return false;
    }).catch(() => false);
    const st = await page.evaluate(() => {
      const g = (window.__getMainGame && window.__getMainGame()) || (window.UI && window.UI.getGame && window.UI.getGame && window.UI.getGame());
      if (!g || g.phase !== 'duel' || !g.duel) return 'other';
      if (g.duel.revealed && !g.duel.pendingChoice && !g.duel.resolving) return 'done';
      return 'running';
    }).catch(() => 'other');
    if (st !== 'running' && !handled) return st === 'done';
    await sleep(140);
  }
  return false;
}

module.exports = { drainChoices, sleep };
