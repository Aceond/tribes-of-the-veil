// tools/test-balance.js —— 卡牌体质平衡回归（2026-12-25）
// 1) 传说 / 神话随从整体下调，品质梯度仍保持（史诗 < 传说 < 神话），低体质功能卡不被误伤；
// 2) 带成长（成长/进化类）的随从初始体质明显偏低，总属性不超过同稀有度上限；进化卡初始弱、进化后强；
// 3) 关键卡（山岭巨人、兽王等）平衡后的具体数值与技能保留。
const fs = require('fs');
const path = require('path');
const WEB = path.join(__dirname, '..', 'web');
const CARDS = JSON.parse(fs.readFileSync(path.join(WEB, 'data/cards.json'), 'utf8'));
let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log('  ✗ ' + m); } };
const byId = id => CARDS.find(c => c.id === id);
const byName = n => CARDS.find(c => c.name === n);
const minions = CARDS.filter(c => c.type === 'minion' && !c.token);
const avgSum = r => {
  const l = minions.filter(c => c.rarity === r);
  return l.reduce((s, c) => s + (c.atk || 0) + (c.hp || 0), 0) / l.length;
};
const avgAtk = r => {
  const l = minions.filter(c => c.rarity === r);
  return l.reduce((s, c) => s + (c.atk || 0), 0) / l.length;
};
const avgHp = r => {
  const l = minions.filter(c => c.rarity === r);
  return l.reduce((s, c) => s + (c.hp || 0), 0) / l.length;
};

console.log('· 稀有度体质梯度（传说 / 神话下调后）');
{
  const e = avgSum('epic'), l = avgSum('legend'), m = avgSum('mythic');
  console.log('  平均总属性：史诗 ' + e.toFixed(1) + ' / 传说 ' + l.toFixed(1) + ' / 神话 ' + m.toFixed(1));
  ok(e < l && l < m, '品质梯度应保持 史诗 < 传说 < 神话，实际 ' + e.toFixed(1) + ' / ' + l.toFixed(1) + ' / ' + m.toFixed(1));
  ok(l <= 9.3, '传说随从平均总属性应下调到 9 左右，实际 ' + l.toFixed(1));
  ok(m <= 10.9, '神话随从平均总属性应下调到 10.5 左右，实际 ' + m.toFixed(1));
  ok(avgAtk('legend') <= 4.0 && avgHp('legend') <= 5.2, '传说平均攻/血应各自下调，实际 ' + avgAtk('legend').toFixed(1) + '/' + avgHp('legend').toFixed(1));
  ok(avgAtk('mythic') <= 5.0 && avgHp('mythic') <= 6.0, '神话平均攻/血应各自下调，实际 ' + avgAtk('mythic').toFixed(1) + '/' + avgHp('mythic').toFixed(1));
  ok((l - e) <= 1.6 && (m - e) <= 3.2, '高品质与史诗的体质差距应收窄（≤1.6 / ≤3.2），实际 ' + (l - e).toFixed(2) + ' / ' + (m - e).toFixed(2));
  // 低体质功能卡不被误伤
  const banshee = byName('死灵女妖'), tinker = byName('修补匠');
  ok(banshee && banshee.atk === 3 && banshee.hp === 2, '低体质传说（死灵女妖 3/2）不应被下调');
  ok(tinker && tinker.atk === 4 && tinker.hp === 2, '低血量传说（修补匠 4/2）不应被下调');
  // 高体质传说/神话示例
  const beast = byName('兽王');
  ok(beast && beast.atk === 4 && beast.hp === 6, '兽王（传说）应由 4/9 下调为 4/6（削高血保留攻击），实际 ' + (beast && beast.atk + '/' + beast.hp));
  ok(beast && (beast.kw || []).includes('doubleAttack'), '兽王应保留双重攻击关键词');
}

console.log('· 成长 / 进化类卡牌：初始体质偏弱');
{
  const grow = minions.filter(c => c.grow);
  const caps = { common: 3, rare: 4, epic: 5, legend: 6, mythic: 7 };
  const over = grow.filter(c => (c.atk || 0) + (c.hp || 0) > (caps[c.rarity] || 99));
  ok(grow.length >= 55, '应存在成长类随从（实际 ' + grow.length + ' 张）');
  ok(over.length === 0, '成长类随从初始总属性不应超过上限：' + over.map(c => c.name + ' ' + c.atk + '/' + c.hp + '(' + c.rarity + ')').join('、'));
  const gAvg = grow.reduce((s, c) => s + (c.atk || 0) + (c.hp || 0), 0) / grow.length;
  console.log('  成长卡平均总属性：' + gAvg.toFixed(1) + '（全随从平均 ' + (minions.reduce((s, c) => s + c.atk + c.hp, 0) / minions.length).toFixed(1) + '）');
  ok(gAvg <= 4.6, '成长卡初始平均总属性应明显低于全卡池平均（≤4.6），实际 ' + gAvg.toFixed(1));
  // 具体样本
  const saur = byId('x148') || byName('元素领袖 萨尔');
  ok(saur && saur.atk === 3 && saur.hp === 3 && saur.grow, '元素领袖 萨尔（传说·成长）应下调为 3/3，实际 ' + (saur && saur.atk + '/' + saur.hp));
  const skel = byId('x1000');
  ok(skel && skel.atk === 2 && skel.hp === 3, '诅咒骸骨骑士（史诗·成长）应下调为 2/3，实际 ' + (skel && skel.atk + '/' + skel.hp));
  // 进化卡：阿克蒙德初始 4/4，进化目标恶魔领主阿克蒙德 7/10（明显提升）
  const ak = byId('x241'), aklord = byId('x242');
  ok(ak && ak.atk === 3 && ak.hp === 3, '阿克蒙德（可进化）初始体质应明显偏弱（3/3），实际 ' + (ak && ak.atk + '/' + ak.hp));
  ok(aklord && aklord.atk === 7 && aklord.hp === 10, '进化目标「恶魔领主阿克蒙德」应保持强力（7/10），实际 ' + (aklord && aklord.atk + '/' + aklord.hp));
  ok((aklord.atk + aklord.hp) >= (ak.atk + ak.hp) + 8, '进化后的总属性应明显高于初始（+8 以上）');
  ok(ak && (ak.fx || []).some(f => f.op === 'evolveIfAtkSet'), '阿克蒙德应保留进化战吼');
}

console.log('· 山岭巨人：数值回调 + 传说体质平衡');
{
  const g1 = byId('x078'), g2 = byId('x079');
  ok(g1 && g1.atk === 2 && g1.hp === 8, '山岭巨人 x078 应为 2/8（原 2/10 传说下调 1 血），实际 ' + (g1 && g1.atk + '/' + g1.hp));
  ok(g2 && g2.atk === 2 && g2.hp === 9, '山岭巨人 x079 应为 2/9（原 2/12 传说下调 1 血），实际 ' + (g2 && g2.atk + '/' + g2.hp));
  ok(g1 && (g1.fx || []).some(f => f.op === 'atk' && f.n === 3), '山岭巨人战吼 +3 攻应保留');
  ok(g2 && (g2.fx || []).some(f => f.op === 'atk' && f.n === 3) && (g2.fx || []).some(f => f.op === 'hp' && f.n === 3) && (g2.fx || []).some(f => f.op === 'gold' && f.n === 1), '山岭巨人二号 +3/+3 与金币 +1 应保留');
}

console.log(fails ? `✗ ${fails} 项失败` : '✓ 全部通过');
process.exit(fails ? 1 : 0);
