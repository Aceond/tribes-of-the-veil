// tools/test-xlsx-cards.js —— 新卡池（卡牌.xlsx → 505 张）字段映射、备份恢复与代表性效果回归
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawnSync } = require('child_process');
const WEB = path.join(__dirname, '..', 'web');
const ROOT = path.join(__dirname, '..');

global.window = {
  CARDS: JSON.parse(fs.readFileSync(path.join(WEB, 'data/cards.json'), 'utf8')),
  RACES: JSON.parse(fs.readFileSync(path.join(WEB, 'data/races.json'), 'utf8')),
  EVENTS: JSON.parse(fs.readFileSync(path.join(WEB, 'data/events.json'), 'utf8')),
  EVENT_GROUPS: require(path.join(WEB, 'data/groups.json')),
};
global.localStorage = { getItem: () => null, setItem: () => { } };
require(path.join(WEB, 'js/engine.js'));
const E = window.Engine;
const CARDS = window.CARDS;
let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log('  ✗ ' + m); } };
const byName = n => CARDS.find(c => c.name === n);
const idx = (n, k = 0) => CARDS.filter(c => c.name === n)[k];

// ── 1. 新卡池数据完整性 ──
console.log('· 新卡池字段映射与完整性');
{
  const collect = CARDS.filter(c => !c.token);
  const toks = CARDS.filter(c => c.token);
  ok(CARDS.length === 1765 && collect.length === 1760 && toks.length === 5, '卡池应为 1760 张收集卡 + 5 张召唤物，实际 ' + CARDS.length + '/' + collect.length + '/' + toks.length);
  ok(collect.filter(c => c.type === 'minion').length === 1088 && collect.filter(c => c.type === 'spell').length === 326 && collect.filter(c => c.type === 'equip').length === 346, '类型数量应为 随从1088/法术326/装备346');
  ok(new Set(CARDS.map(c => c.id)).size === 1765 && collect[0].id === 'x001' && collect[1759].id === 'x1760', '收集卡 ID 应唯一为 x001~x1760');
  ok(toks.some(c => c.name === '小骷髅') && toks.some(c => c.name === '绿龙') && toks.some(c => c.name === '食人魔') && toks.some(c => c.name === '矮人合体坦克'), '应补齐缺失的召唤物/衍生卡（小骷髅/绿龙/食人魔/矮人合体坦克）');
  const races = new Set(collect.map(c => c.race));
  ['human', 'elf', 'dwarf', 'orc', 'undead', 'demon', 'dragon', 'elemental', 'neutral', 'naga', 'troll'].forEach(r => ok(races.has(r), `应存在种族 ${r}`));
  for (const r of ['human', 'elf', 'dwarf', 'orc', 'undead', 'demon', 'dragon', 'elemental', 'neutral', 'naga', 'troll']) {
    const m = collect.filter(c => c.race === r);
    ok(m.length === 160, `种族 ${r} 应补齐到 160 张，实际 ${m.length}`);
    ok(m.filter(c => c.type === 'equip').length >= 30, `种族 ${r} 应有至少 30 张专属装备，实际 ${m.filter(c => c.type === 'equip').length}`);
  }
  ok(collect.filter(c => c.generated).length === 1255, '应生成 1255 张补齐卡（505 → 1760）');
  ok(!collect.some(c => c.token), '召唤物不应混入收集卡池');
  ok(collect.every(c => !c.needsAdjudication), '1760 张收集卡应全部自动结算（0 张需裁定）');
  ok(collect.filter(c => c.overridden).length >= 185, '原表需裁定卡应已全部由覆盖表补齐，实际 ' + collect.filter(c => c.overridden).length);
  ok(idx('凤凰', 0).hp === 9 && idx('凤凰', 1).hp === 10, '凤凰两版本血量应为 9 与 10（"10" 也能解析）');
  ok(byName('兽王').atk === 4 && byName('兽王').hp === 6, '兽王 2*2 攻基础 4/9，经传说档体质平衡后应为 4/6，实际 ' + byName('兽王').atk + '/' + byName('兽王').hp);
  ok(byName('森林虎').hp === 5 || idx('森林虎', 1).hp === 5, '森林虎 3+2 血应解析为 5 血');
  ok(byName('重弩手').speed === undefined && byName('步兵').speed === undefined, '随从不应带法术速度字段');
  ok(CARDS.filter(c => c.type === 'spell').every(c => c.speed >= 0 && c.speed <= 100), '法术速度应在 0~100');
  ok(CARDS.filter(c => c.type === 'equip').every(c => ['common', 'rare', 'epic', 'legend', 'mythic'].includes(c.rarity)), '装备空稀有度应被启发式补齐为合法稀有度');
  ok(CARDS.filter(c => c.type === 'minion').every(c => c.atk >= 0 && c.hp >= 1), '随从攻 ≥0、血 ≥1');
  ok(CARDS.filter(c => c.type === 'minion').every(c => c.hp >= 1 && c.maxHp === undefined), '随从基础血量合法');
  const xi = CARDS.filter(c => c.rarity === 'epic' && c.tags && c.tags.includes('防御塔'));
  ok(xi.length === 5, '5 张防御塔应映射为 epic 并保留「防御塔」标签，实际 ' + xi.length);
  ok(CARDS.some(c => c.tribe === '龙族/恶魔'), '龙族/恶魔 应保留 tribe 标注');
  // 分析报告
  const doc = fs.readFileSync(path.join(ROOT, 'docs', '卡牌表分析.md'), 'utf8');
  ok(doc.includes('逐卡解析总表') && doc.includes('农民') && doc.includes('黑龙鳞护甲'), '分析报告应包含逐卡解析总表');
  ok(fs.existsSync(path.join(ROOT, 'web', 'assets', 'cards', 'x001.svg')), '新卡应生成 SVG 卡图 x001.svg');
}

// ── 2. 旧卡池备份可恢复（用临时目录验证，不污染线上数据） ──
console.log('· 旧卡池备份与恢复');
{
  const bk = path.join(ROOT, 'data', 'card-backups', '20261223-before-xlsx');
  ok(fs.existsSync(path.join(bk, 'manifest.json')) && fs.existsSync(path.join(bk, 'cards.json')), '旧卡池备份应存在');
  const mf = JSON.parse(fs.readFileSync(path.join(bk, 'manifest.json'), 'utf8'));
  ok(mf.cardCount === 1760, '备份应含旧卡池 1760 张');
  const v = spawnSync(process.execPath, [path.join(__dirname, 'card-backup.js'), 'verify', '20261223-before-xlsx'], { encoding: 'utf8' });
  ok(v.status === 0 && /备份完整/.test(v.stdout), '备份校验命令应通过');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-restore-'));
  const r = spawnSync(process.execPath, [path.join(__dirname, 'card-backup.js'), 'restore', '20261223-before-xlsx'], { encoding: 'utf8', env: Object.assign({}, process.env, { CARDS_DATA_DIR: tmp }) });
  ok(r.status === 0 && /已用备份/.test(r.stdout), '恢复命令应成功：' + (r.stderr || r.stdout));
  const restored = JSON.parse(fs.readFileSync(path.join(tmp, 'cards.json'), 'utf8'));
  ok(restored.length === 1760 && restored.some(c => c.name === '兽人投矛手') && restored.some(c => c.id === 'orc_m005'), '恢复后的 cards.json 应还原 1760 张旧卡');
  const cur = JSON.parse(fs.readFileSync(path.join(ROOT, 'web', 'data', 'cards.json'), 'utf8'));
  ok(cur.length === 1765 && cur[0].id === 'x001' && cur.some(c => c.name === '娜迦海卫士') === false, '恢复测试不应改动当前新卡池');
  fs.rmSync(tmp, { recursive: true, force: true });
}

// ── 3. 新卡池机制实测 ──
console.log('· 新卡效果：防御 / 闪避 / 先手 / 双重攻击 / 战吼 / 亡语 / 法术 / 战后触发');
function mkDuel(p0cards, p1cards, opts) {
  const G = E.newGame(Object.assign({ playerCount: 2, minMinions: 1, allowEmpty: true, fReward: false, twoPlayerThreeLanes: false }, opts || {}));
  E.setRace(G, 0, 'orc'); E.setRace(G, 1, 'human');
  G.phase = 'prep'; G.prep = { active: 0, eventDraws: {} };
  G.players[0].hp = 50; G.players[1].hp = 50; G.players[0].gold = 10; G.players[1].gold = 10;
  G.players[0].minions = p0cards.map(c => E.makeInstance(typeof c === 'string' ? byName(c) : c));
  G.players[1].minions = p1cards.map(c => E.makeInstance(typeof c === 'string' ? byName(c) : c));
  E.startDuel(G);
  G.players.forEach(pp => pp.minions.forEach(m => { m.kw = (m.kw || []); m.fx = (m.fx || []); }));
  return G;
}
function fight(A, B, opts) {
  const G = mkDuel([A], [B], opts);
  const a = G.players[0].minions[0], b = G.players[1].minions[0];
  G.duel.picks.A = { 0: { minion: a.uid }, 1: { minion: b.uid } };
  G.duel.picks.B = {};
  E.revealAndResolve(G, { autoChoice: true });
  const r = G.duel.results.find(x => x.field === 'A');
  return { G, r, a, b, p0: G.players[0], p1: G.players[1] };
}
{
  // 防御：女猎手 2/3 防御 1 vs 步兵 2/3 → 步兵只吃 1 点（3→2）；步兵打女猎手 2 伤被防 1 → 2 点（3→1）
  const { r, a, b } = fight('女猎手', '步兵');
  ok(r && r.units[1] && r.units[1].hp === 1, '防御：女猎手 2 攻打步兵（无防御）→ 步兵 3→1，实际 ' + (r && r.units[1] && r.units[1].hp));
  ok(r && r.units[0] && r.units[0].hp === 2, '防御：女猎手防御 1 应把步兵 2 攻打成 1 伤害（3→2），实际 ' + (r && r.units[0] && r.units[0].hp));
  // 闪避第一次攻击：森林女妖 2/4 闪避 1 vs 步兵 2/3 → 步兵的攻击被闪避（女妖 4 血不掉），女妖反击 2 → 步兵 1 血
  const f2 = fight('森林女妖', '步兵');
  ok(f2.r && f2.r.units[0] && f2.r.units[0].hp === 4, '闪避：森林女妖应闪避第一次攻击保持 4 血，实际 ' + (f2.r && f2.r.units[0] && f2.r.units[0].hp));
  ok(f2.r && f2.r.units[1] && f2.r.units[1].hp === 1, '闪避：步兵仍应吃到女妖 2 点（3→1），实际 ' + (f2.r && f2.r.units[1] && f2.r.units[1].hp));
  // 先手攻击：火枪手 3/3 先手 vs 步兵 2/3 → 先手击杀，步兵无法还手（火枪手 3 血）
  const f3 = fight('火枪手', '步兵');
  ok(f3.r && f3.r.winner === 0, '先手：火枪手应击杀步兵获胜，实际 ' + (f3.r && f3.r.winner));
  ok(f3.r && f3.r.units[0] && f3.r.units[0].hp === 3, '先手：被先手击杀的步兵不应还手（火枪手保持 3 血），实际 ' + (f3.r && f3.r.units[0] && f3.r.units[0].hp));
  // 双重攻击：兽王 4/9 双重攻击 vs 步兵 2/3 → 对随从连打两次直接击杀；但对基地只按正常攻击力 4 点结算，不翻倍
  const cBeast = byName('兽王');
  const f4 = fight('兽王', '步兵');
  ok(f4.r && f4.r.winner === 0 && f4.p1.hp === 50 - cBeast.atk, '双重攻击：对基地不应生效，兽王获胜只造成 ' + cBeast.atk + ' 点基地伤害，实际 -' + (50 - f4.p1.hp));
  // 战吼回复：农民 1/1 → 己方基地 +4
  const f5 = fight('农民', '步兵');
  // 农民 1/1 与步兵 2/3 对打：农民阵亡，步兵 2 攻打基地 2 → 50 +4(回复) -2(战损) = 52
  ok(f5.p0.hp === 52, '战吼：农民回复 4 血再吃 2 点基地伤害应为 52，实际 ' + f5.p0.hp);
  // 战吼金币：民兵 1/2 → +1 金币
  const f6 = fight('民兵', '步兵');
  ok(f6.p0.gold === 11, '战吼：民兵登场应 +1 金币（10→11），实际 ' + f6.p0.gold);
  // 亡语：钢背兽 1/4 死亡后对敌方随从 2 伤害；对手放 5 攻随从击杀它
  const f7 = fight('钢背兽', '骑士');
  ok(f7.r && f7.r.units[0] && f7.r.units[0].dead, '亡语：钢背兽应被 4 攻骑士击杀');
  ok(f7.r && f7.r.units[1] && f7.r.units[1].hp === 1, '亡语：钢背兽 1 攻 + 亡语 2 伤共打骑士 3 点（4→1），实际 ' + (f7.r && f7.r.units[1] && f7.r.units[1].hp));
  ok(f7.G.log.some(l => /亡语/.test(l)), '亡语：战报应出现亡语触发记录');
  // 战后触发：士兵龙 1/3 战斗获胜后永久 +2/+2
  const f8 = fight('士兵龙', '农民');
  ok(f8.r && f8.r.winner === 0, '士兵龙应获胜');
  ok(f8.a.atk === 3 && f8.a.maxHp === 5, '战后触发：士兵龙获胜后应永久 +2/+2（1/3→3/5），实际 ' + f8.a.atk + '/' + f8.a.maxHp);
  // 法术：榴弹炮 1 费直伤 → 敌方基地 -1
  {
    const G = mkDuel(['步兵'], ['步兵']);
    const sp = E.makeInstance(byName('榴弹炮'));
    G.players[0].spells = [sp];
    const a = G.players[0].minions[0], b = G.players[1].minions[0];
    G.duel.picks.A = { 0: { minion: a.uid, spell: sp.uid }, 1: { minion: b.uid } };
    G.duel.picks.B = {};
    E.revealAndResolve(G, { autoChoice: true });
    ok(G.players[1].hp === 49, '法术：榴弹炮应对敌方基地造成 1 点伤害（50→49），实际 ' + G.players[1].hp);
  }
  // 法术：神圣祝福（选择一个随从 +1/+1）→ 己方战场随从 +1/+1
  {
    const G = mkDuel(['步兵'], ['步兵']);
    const sp = E.makeInstance(byName('神圣祝福'));
    G.players[0].spells = [sp];
    const a = G.players[0].minions[0], b = G.players[1].minions[0];
    G.duel.picks.A = { 0: { minion: a.uid, spell: sp.uid }, 1: { minion: b.uid } };
    G.duel.picks.B = {};
    E.revealAndResolve(G, { autoChoice: true });
    const rA = G.duel.results.find(x => x.field === 'A');
    ok(a.atk === 3 && a.maxHp === 4 && rA.units[0] && rA.units[0].atk === 3 && rA.units[0].hp === 2, '法术：神圣祝福使己方步兵 2/3→3/4（战后 hp 回到 4，战报内 2），实际 ' + JSON.stringify(rA && rA.units[0]) + '/' + a.atk + '/' + a.maxHp);
  }
  // 新卡池各个种族都能开局（含没有卡牌的娜迦 / 巨魔回退）
  for (const race of ['orc', 'human', 'undead', 'elf', 'naga', 'dragon', 'demon', 'troll']) {
    const G = E.newGame({ playerCount: 2, minMinions: 3, allowEmpty: true, fReward: false });
    let bad = null;
    try { E.setRace(G, 0, race); E.setRace(G, 1, 'orc'); E.startAdventure(G); } catch (e) { bad = e.message; }
    ok(!bad && G.players[0].minions.length >= 3 && G.players[0].spells.length >= 1, `种族 ${race} 应能正常开局(回退)，错误: ${bad}`);
  }
}
console.log(fails ? `\n✗ ${fails} 项失败` : '\n✓ 全部通过');
process.exit(fails ? 1 : 0);
