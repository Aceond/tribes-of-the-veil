/* 种族纷争 · 阵营主题切换
 * 只负责把当前视角对应的阵营写到 <html data-faction="…">，所有颜色 / 字体 / 圆角 / 纹理由 theme.css 按阵营分发。
 * 视角：玩家端 = 自己的种族；主持台 = 当前选中席位的种族；大厅 / 入口 / 观战 = neutral。
 */
(function () {
  'use strict';
  const IDS = ['orc', 'human', 'undead', 'elf', 'naga', 'dragon', 'demon', 'troll', 'dwarf', 'elemental', 'neutral'];
  const ID_SET = new Set(IDS);
  let current = null;

  function normalize(id) {
    return ID_SET.has(id) ? id : 'neutral';
  }

  function apply(id) {
    const fid = normalize(id);
    if (fid === current) return fid;
    current = fid;
    document.documentElement.setAttribute('data-faction', fid);
    return fid;
  }

  function currentFaction() { return current || normalize(document.documentElement.getAttribute('data-faction')); }

  window.FactionTheme = { apply, normalize, current: currentFaction, ids: IDS.slice() };
})();
