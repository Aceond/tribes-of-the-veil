// 防御塔定义。id 被事件效果 tw:<id> 引用。
// effect 字段由 web/js/engine.js 的 resolveTower 解释。
module.exports = [
  { id: 'wall',   name: '壁垒塔',   desc: '基地每次受到伤害 -1',                     uses: 3, icon: '🛡' },
  { id: 'arrow',  name: '箭塔',     desc: '己方随从攻击基地伤害 +1',                 uses: 3, icon: '🏹' },
  { id: 'frost',  name: '冰霜塔',   desc: '敌方随从攻击力 -1',                       uses: 3, icon: '❄' },
  { id: 'light',  name: '圣光塔',   desc: '每大回合开始，基地 +1 生命',              uses: 3, icon: '✨' },
  { id: 'thorn',  name: '荆棘塔',   desc: '敌方随从攻击基地后受到 2 点伤害',         uses: 3, icon: '🌵' },
  { id: 'arcane', name: '奥术塔',   desc: '敌方随从攻击力 -2',                       uses: 3, icon: '🔮' },
  { id: 'horn',   name: '战争号角', desc: '己方随从攻击力 +1',                       uses: 3, icon: '📯' },
  { id: 'portal', name: '传送塔',   desc: '每大回合可让 1 个参战随从不进冷却',       uses: 3, icon: '🌀' },
  { id: 'watch',  name: '瞭望塔',   desc: '抽卡费用 2 → 1 金',                      uses: 3, icon: '👁' },
  { id: 'shadow', name: '暗影塔',   desc: '敌方随从无法触发战吼',                   uses: 3, icon: '🌑' },
  { id: 'storm',  name: '风暴塔',   desc: '每大回合首个小回合，己方随从攻击力 +1',    uses: 3, icon: '⚡' },
  { id: 'sac',    name: '献祭塔',   desc: '基地生命 ≤5 时，己方随从永久 +2 攻',     uses: 0, icon: '🔥' },
];
