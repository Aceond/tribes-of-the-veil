// tools/gen-remaining-cards.js —— 按《卡牌.xlsx》已有 505 张卡的写法/机制，补齐到旧 1760 规模（11 族 × 160 张）
// 同时补齐每族专属装备、娜迦 / 巨魔两族全套、缺失的召唤物 / 衍生卡
// 用法：node tools/gen-remaining-cards.js   → 产出 data/src/cards-generated.psv、data/src/cards-tokens.psv
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const CUR = JSON.parse(fs.readFileSync(path.join(ROOT, 'web', 'data', 'cards.json'), 'utf8')).filter(c => !c.token);
const RACE_CN = { human: '人族', elf: '精灵', dwarf: '矮人', orc: '兽族', undead: '亡灵', demon: '恶魔', dragon: '龙族', elemental: '元素', neutral: '中立', naga: '娜迦', troll: '巨魔' };
const RACES = ['human', 'elf', 'dwarf', 'orc', 'undead', 'demon', 'dragon', 'elemental', 'neutral', 'naga', 'troll'];
const RAR_CN = { common: '普通', rare: '稀有', epic: '史诗', legend: '传说', mythic: '神话' };
const TYPE_CN = { minion: '随从', spell: '法术', equip: '装备' };
const BASE = {
  minion: { common: 40, rare: 30, epic: 20, legend: 8, mythic: 2 },
  spell: { common: 12, rare: 9, epic: 6, legend: 2, mythic: 1 },
  equip: { common: 12, rare: 9, epic: 6, legend: 2, mythic: 1 },
};
// 确定性随机
function hash(s) { let h = 2166136261 >>> 0; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
function rng(seed) { let a = seed >>> 0; return () => { a += 0x6D2B79F5; let t = a; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function pick(r, arr) { return arr[Math.floor(r() * arr.length) % arr.length]; }

// ───────── 名称素材（按种族主题） ─────────
const NAMES = {
  human: { pre: ['暴风', '铁炉', '圣光', '白银', '狮心', '王国', '洛丹伦', '赤脊', '黑石', '湖畔', '晨曦', '圣殿', '皇家', '边境', '北郡'],
    core: ['卫兵', '骑士', '步兵', '弓箭手', '牧师', '法师', '火枪手', '斥候', '旗手', '学者', '工匠', '医师', '审判官', '见习生', '指挥官', '守夜人', '狮鹫骑手', '铸甲师', '圣骑士', '炮手', '退役老兵', '见习法师', '修道者', '巡逻兵'] },
  elf: { pre: ['月影', '银月', '星风', '幽林', '翡翠', '暮光', '晨露', '苍叶', '月泉', '古树', '银溪', '星语', '夜歌', '清风'],
    core: ['哨兵', '德鲁伊', '猎手', '祭司', '树妖', '守望者', '弓手', '林语者', '风行射手', '月刃舞者', '引路人', '织梦者', '树人守卫', '星辉术士', '草药师', '巡林客', '角鹰骑士', '月光使者', '藤蔓织者', '溪谷守卫', '远行者', '沉睡者', '花语者', '晨星射手'] },
  dwarf: { pre: ['铁炉', '黑铁', '烈酒', '熔火', '石锤', '铜须', '寒铁', '爆轰', '齿轮', '地脉', '矿石', '炉火', '雷管', '钢须', '酒桶'],
    core: ['火枪手', '工程师', '矿工', '掷斧者', '酿酒师', '锻炉匠', '坦克手', '爆破手', '重装兵', '火炮手', '盾卫', '机械师', '钻探工', '符文铁匠', '步枪兵', '雷管兵', '矮人战车', '守卫者', '勘探者', '投石手', '炮台匠', '铁匠学徒', '山丘守卫', '战锤手'] },
  orc: { pre: ['血吼', '战歌', '霜狼', '雷王', '黑石', '碎骨', '烈焰', '铁蹄', '狂风', '焦土', '裂地', '咆哮', '血斧', '荒原'],
    core: ['步兵', '狼骑', '萨满', '猎头者', '狂战士', '督军', '斧手', '投矛手', '鼓手', '斥候', '兽栏守卫', '图腾师', '战歌手', '盾卫', '长矛手', '驯狼人', '劫掠者', '军团兵', '斗士', '老兵', '狂暴者', '火焰萨满', '猎手', '战争酋长'] },
  undead: { pre: ['腐骨', '瘟疫', '天灾', '墓穴', '幽魂', '寒冰', '血骨', '荒冢', '凋零', '女妖', '尸鬼', '诅咒', '暗墓', '骸骨'],
    core: ['骷髅兵', '食尸鬼', '女妖', '死灵法师', '缝合怪', '墓穴守卫', '瘟疫使者', '骸骨骑士', '怨灵', '腐尸', '骨法师', '侍僧', '收割者', '地穴领主', '幽魂术士', '冻结行者', '尸车', '骨龙骑手', '咒术师', '黑暗祭司', '不死战士', '残骸构造体', '掘墓人', '血蛆'] },
  demon: { pre: ['炼狱', '扭曲', '血怒', '暗影', '混沌', '邪能', '虚空', '深渊', '烈焰', '憎恨', '腐蚀', '痛苦', '末日', '暴虐'],
    core: ['小鬼', '魅魔', '地狱犬', '末日守卫', '恶魔卫士', '术士', '鞭笞者', '邪能行者', '痛苦使者', '虚空恶魔', '炎魔', '血魔', '诅咒祭司', '折磨者', '腐蚀者', '深渊守卫', '混沌领主', '邪能火炮', '狂暴恶魔', '恶魔猎犬', '灵魂收割者', '末日先知', '邪能巫师', '裂魂者'] },
  dragon: { pre: ['赤鳞', '苍穹', '熔岩', '霜翼', '雷云', '暮光', '黄金', '翡翠', '暗影', '星光', '烈焰', '风暴', '水晶', '远古'],
    core: ['幼龙', '飞龙', '龙人', '龙骑士', '龙兽', '龙祭司', '翼卫', '鳞甲卫', '龙法师', '驭风者', '龙巢守卫', '吐息者', '龙卵守卫', '天空猎手', '火龙战士', '冰龙幼崽', '雷龙', '巨龙信使', '龙语学者', '翔空领主', '幼龙驯养师', '龙族守卫', '星辰幼龙', '碎鳞龙兽'] },
  elemental: { pre: ['烈焰', '寒冰', '雷电', '岩石', '风暴', '熔岩', '霜雪', '潮汐', '沙尘', '水晶', '蒸汽', '磁爆', '大地', '虚空'],
    core: ['元素', '元素守卫', '元素法师', '火灵', '水灵', '风灵', '土灵', '雷灵', '冰灵', '熔岩兽', '石像', '风暴使者', '元素使者', '火元素领主', '潮汐守卫', '元素工匠', '晶石兽', '灰烬之灵', '元素哨兵', '沙暴行者', '元素织者', '雷鸣兽', '熔火核心', '元素傀儡'] },
  neutral: { pre: ['荒野', '旅店', '河口', '沼泽', '山岭', '古路', '沙丘', '密林', '海岸', '边地', '集市', '营火', '旧桥', '矿道'],
    core: ['雇佣兵', '流浪者', '探险家', '渔夫', '猎人', '商贩', '苦力', '游侠', '斥候', '镖师', '向导', '拾荒者', '守卫', '船夫', '药师', '游荡者', '捕兽人', '旅人', '矿工', '铁匠', '小贩', '水手', '掘金者', '赏金猎人'] },
  naga: { pre: ['潮汐', '深海', '珊瑚', '海歌', '碧波', '暗流', '海妖', '海渊', '潮鸣', '盐风', '珍珠', '寒潮', '漩涡', '海月'],
    core: ['海卫士', '潮汐法师', '海妖', '鳞甲战士', '深渊祭司', '海龙骑手', '潮汐守卫', '珊瑚女妖', '海渊猎手', '浪涛使者', '潮鸣术士', '海蛇守卫', '碧波射手', '海歌吟者', '漩涡使者', '海月祭司', '深海守卫', '盐风战士', '潮汐猎手', '海灵', '潮汐领主', '鳞卫', '波浪织者', '海渊哨兵'] },
  troll: { pre: ['丛林', '巫毒', '裂颅', '血矛', '暗矛', '荆棘', '狂野', '毒牙', '祖灵', '巨魔岭', '蛮荒', '蛇祭', '火祭', '骨舞'],
    core: ['投矛手', '巫医', '狂战士', '猎头者', '祭师', '巨魔战士', '毒矛猎手', '骨舞者', '祖灵守卫', '暗矛斥候', '血矛斗士', '丛林猎手', '巫毒术士', '裂颅者', '毒牙战士', '荆棘守卫', '蛇祭司', '火祭舞者', '部落勇士', '祖灵使者', '蛮荒战士', '猎豹骑手', '毒镖手', '丛林猎手'] },
};
const SUFFIX = ['', '', '', '', '', '·老兵', '·新兵', '·队长', '·斥候', '·学徒', '·精锐', '·守卫', '·行者', '·使者'];

// ───────── 卡牌描述模板（全部使用编译器可识别的句式） ─────────
const KW_BY_RACE = {
  human: ['防御=1', '先手攻击', '成长', '闪避第一次攻击'],
  elf: ['防御=1', '闪避第一次攻击', '防御=1', '先手攻击'],
  dwarf: ['防御=1', '防御=1', '先手攻击', '免疫第一次伤害'],
  orc: ['成长', '先手攻击', '免疫第一次伤害', '反弹攻击者伤害一半'],
  undead: ['复活', '死亡后对敌方随从造成2点伤害', '防御=1', '先手攻击'],
  demon: ['先手攻击', '无视敌方防御', '反弹攻击者伤害一半', '闪避第一次攻击'],
  dragon: ['成长', '防御=1', '先手攻击', '免疫第一次伤害'],
  elemental: ['元素材料', '防御=1', '先手攻击', '成长'],
  neutral: ['防御=1', '闪避第一次攻击', '先手攻击', '成长'],
  naga: ['防御=1', '闪避第一次攻击', '先手攻击', '成长', '反弹攻击者伤害一半'],
  troll: ['成长', '先手攻击', '免疫第一次伤害', '无视敌方防御', '复活'],
};
const ROMAN = ['', '·一', '·二', '·三', '·四', '·五', '·六', '·七', '·八'];

function genMinionDesc(r, race, rarity, i) {
  const parts = [];
  const kws = KW_BY_RACE[race];
  const sumPool = ['民兵', '水元素', '骷髅兵', '小骷髅', '大胡子', '鼠人', '小蜘蛛', '小蛇妖', '小海龟', '树人', '黑龙崽', '绿龙', '食人魔'];
  const roll = r();
  if (rarity === 'common') {
    if (roll < 0.4) {
      const opts = ['金币+1', '你的基地回复2血', '你的基地回复3血', '使敌方随从攻击力-1', '你的下一张卡牌+1攻', '你的下一张卡牌+1血'];
      parts.push(pick(r, opts));
    } else if (roll < 0.72) {
      parts.push(pick(r, kws));
    } else {
      parts.push(pick(r, ['使敌方随从攻击力-1', '金币+1', '对敌方基地造成1点伤害', '你的敌人-1攻', '你的基地回复2血']));
    }
  } else if (rarity === 'rare') {
    const a = pick(r, ['金币+1', '你的基地回复2血', '你的基地回复3血', '使敌方随从攻击力-1', '你的敌人-2攻', '对敌方基地造成1点伤害', '你的下一张卡牌+2攻']);
    parts.push(a);
    if (roll < 0.5) parts.push(pick(r, kws));
    else if (roll < 0.68) parts.push(`开战前召唤一个${pick(r, sumPool)}发起攻击`);
    else parts.push(pick(r, ['战斗结束后，抽取一张随从卡', '如果获胜，金币+1', '死亡后对敌方随从造成1点伤害', '死亡后召唤骷髅兵']));
  } else if (rarity === 'epic') {
    const a = pick(r, ['金币+2', '你的基地回复3血', '使敌方随从攻击力-2', '对敌方基地造成2点伤害', '对敌方随从造成2点伤害', '你的下一张卡牌+3攻', '偷取敌方1金币']);
    parts.push(a);
    parts.push(pick(r, ['复活', '先手攻击', '双重攻击', '无视敌方防御', '反弹攻击者伤害一半', '免疫第一次伤害', '闪避第一次攻击', '防御=1', '成长']));
    if (roll < 0.45) parts.push(pick(r, ['如果获胜，获得+2/+2', '战斗结束后，抽取一张法术卡', '死亡后对敌方随从造成2点伤害', '如果获胜，金币+2', '战斗结束后，抽取一张装备卡', '死亡后召唤小骷髅']));
  } else if (rarity === 'legend') {
    parts.push(pick(r, ['对敌方随从造成3点伤害', '对敌方基地造成3点伤害', '你的基地回复5血', '使敌方随从攻击力-3', '偷取敌方2金币', '你的下一张卡牌+4攻，+4血', '金币+2']));
    parts.push(pick(r, ['先手攻击', '双重攻击', '无视敌方防御', '复活', '防御=1', '免疫第一次伤害', '反弹攻击者伤害一半']));
    parts.push(pick(r, ['如果获胜，获得+3/+3', '如果获胜，抽取一张随从卡', '死亡后对敌方随从造成3点伤害', '战斗结束后，你的基地回复3血', '使敌方随从攻击力-2', '开战前召唤一个绿龙发起攻击']));
    if (roll < 0.5) parts.push(pick(r, ['成长', '闪避第一次攻击', '每次战斗胜利，金币+1', '如果获胜，永久+2/+2']));
  } else {
    parts.push(pick(r, ['对敌方随从造成4点伤害', '对敌方基地造成4点伤害', '你的基地回复6血', '使敌方随从攻击力-3', '偷取敌方2金币', '你的下一张卡牌+5攻，+5血', '金币+3']));
    parts.push(pick(r, ['先手攻击', '双重攻击', '无视敌方防御', '复活', '防御=2', '免疫第一次伤害', '反弹攻击者伤害一半']));
    parts.push(pick(r, ['如果获胜，获得+3/+3', '如果获胜，抽取一张随从卡', '死亡后对敌方随从造成4点伤害', '战斗结束后，抽取一张法术卡', '开战前召唤一个巨龙发起攻击', '使敌方随从攻击力-2']));
    parts.push(pick(r, ['成长', '闪避前两次攻击', '每次战斗胜利，金币+1', '敌方法术效果失效', '敌方随从卡牌效果无效', '可装备两件物品']));
  }
  return [...new Set(parts)].join('。');
}

function genSpellDesc(r, race, rarity) {
  const common = [
    '对敌方随从造成2点伤害', '对敌方基地造成2点伤害', '你的基地回复4血', '金币+2', '使敌方随从攻击力-2',
    '使一个随从+1攻，+1血', '科技+1', '抽取一张随从卡', '开战前召唤一个民兵发起攻击', '对一个敌方随从造成1点伤害',
  ];
  const rare = [
    '对敌方随从造成3点伤害', '对敌方基地造成3点伤害', '你的基地回复5血', '金币+3', '使敌方随从攻击力-2',
    '使一个随从+2攻，+2血', '使一个随从获得1防御', '使一个随从获得闪避一次攻击', '冻结敌方随从', '使敌方法术无效',
    '偷取敌方1金币', '抽取一张法术卡', '开战前召唤一个水元素发起攻击', '对敌方随从造成2点伤害。同时对敌方基地造成1点伤害',
  ];
  const epic = [
    '对敌方随从造成4点伤害。同时对敌方基地造成2点伤害', '对敌方基地造成4点伤害', '你的基地回复7血',
    '使敌方随从攻击力-3。你的基地回复3血', '使一个随从+3攻，+3血', '使一个随从获得先手攻击',
    '使一个随从获得反弹攻击者伤害一半', '使一个随从获得免疫第一次伤害', '对敌方随从造成3点伤害。你的基地回复3血',
    '金币+2。科技+2', '开战前召唤一个绿龙发起攻击', '10%概率秒杀敌方随从', '使敌方随从攻击力-2。使敌方随从攻击力-2',
  ];
  const legend = [
    '对敌方随从造成5点伤害。同时对敌方基地造成2点伤害', '对敌方基地造成5点伤害', '你的基地回复8血。金币+2',
    '使一个随从+4攻，+4血', '使一个随从获得双重攻击', '使一个随从获得先手攻击。使一个随从+2攻',
    '使敌方随从攻击力-4', '抽取两张随从卡', '25%概率秒杀敌方随从', '开战前召唤一个巨龙发起攻击',
  ];
  const mythic = [
    '对敌方随从造成6点伤害。同时对敌方基地造成4点伤害', '对敌方基地造成7点伤害', '你的基地回复10血。金币+3',
    '使一个随从+5攻，+5血。使一个随从获得先手攻击', '使一个随从获得双重攻击。使一个随从+3攻',
    '使敌方随从攻击力-5。你的基地回复4血', '30%概率秒杀敌方随从', '抽取三张随从卡', '开战前召唤一个巨龙发起攻击。金币+2',
  ];
  const pools = { common, rare, epic, legend, mythic };
  let s = pick(r, pools[rarity]);
  // 史诗以上偶发双句组合
  if (rarity !== 'common' && rarity !== 'rare' && r() < 0.4) s = pick(r, pools[rarity]);
  return s;
}

function genEquipDesc(r, race, rarity) {
  const common = ['攻+1', '血+2', '攻+1 血+1', '血+1', '攻+2', '防御+1', '攻-1 血+2', '血+3'];
  const rare = ['攻+2 血+1', '攻+1 血+2', '防御+1 血+1', '攻击+2 先手攻击', '攻击+1 血+1 防御+1', '血+2 闪避一次攻击', '攻+2 血+1 先手攻击', '防御+2', '攻击+1 血+1 防御+1'];
  const epic = ['攻击+3 血+2', '攻击+2 血+2 防御+1', '攻击+2 先手攻击', '攻击+2 血+1 闪避一次攻击', '防御+2 血+2', '攻击+3 无视敌方防御', '攻击+2 血+2 反弹攻击者伤害一半', '攻击+2 血+1 免疫第一次伤害'];
  const legend = ['攻击+4 血+3 先手攻击', '攻击+3 血+3 防御+2', '攻击+3 血+2 双重攻击', '攻击+3 血+2 闪避前两次攻击', '攻击+4 血+2 无视敌方防御', '攻击+3 血+3 复活'];
  const mythic = ['攻击+5 血+4 先手攻击', '攻击+4 血+4 防御+2 闪避一次攻击', '攻击+4 血+3 双重攻击 无视敌方防御', '攻击+5 血+3 复活', '攻击+4 血+4 免疫第一次伤害 先手攻击'];
  const pools = { common, rare, epic, legend, mythic };
  return pick(r, pools[rarity]);
}

// ───────── 计算每族缺口（凑满 11 族 × 160 = 1760） ─────────
const namesUsed = new Set(CUR.map(c => c.name));
const out = [];
const outKeys = new Set();
function uniqueName(race, r) {
  const N = NAMES[race];
  for (let t = 0; t < 500; t++) {
    const n = pick(r, N.pre) + pick(r, N.core) + (t > 60 ? ROMAN[t % ROMAN.length] + ROMAN[(t * 7) % ROMAN.length] : (r() < 0.18 ? pick(r, SUFFIX) : ''));
    if (n && !namesUsed.has(n)) { namesUsed.add(n); return n; }
  }
  let k = 1; while (namesUsed.has(`${RACE_CN[race]}补位${k}`)) k++;
  namesUsed.add(`${RACE_CN[race]}补位${k}`); return `${RACE_CN[race]}补位${k}`;
}
for (const race of RACES) {
  const haveAll = CUR.filter(c => c.race === race);
  const targetTotal = 160;
  let need = targetTotal - haveAll.length;
  if (need < 0) need = 0;
  // 各类目标数量：默认 随从100/法术30/装备30；某类已有超出则锁定为已有数，剩余按 100:30:30 比例重分
  const curByType = { minion: haveAll.filter(c => c.type === 'minion').length, spell: haveAll.filter(c => c.type === 'spell').length, equip: haveAll.filter(c => c.type === 'equip').length };
  const baseT = { minion: 100, spell: 30, equip: 30 };
  const locked = {}; let free = 160;
  for (const t of ['minion', 'spell', 'equip']) if (curByType[t] >= baseT[t]) { locked[t] = curByType[t]; free -= curByType[t]; }
  const freeTypes = ['minion', 'spell', 'equip'].filter(t => locked[t] === undefined);
  const freeBase = freeTypes.reduce((s, t) => s + baseT[t], 0) || 1;
  const typeTarget = {};
  let assigned = 0;
  freeTypes.forEach((t, i) => {
    const share = i === freeTypes.length - 1 ? free - assigned : Math.round(free * baseT[t] / freeBase);
    typeTarget[t] = share; assigned += share;
  });
  for (const t of Object.keys(locked)) typeTarget[t] = locked[t];
  if (race !== 'neutral') { typeTarget.minion = 100; typeTarget.spell = 30; typeTarget.equip = 30; }
  // 每个类型按稀有度补齐到 typeTarget 总数
  for (const type of ['minion', 'spell', 'equip']) {
    const tgtTotal = typeTarget[type];
    const haveT = haveAll.filter(c => c.type === type);
    let addTotal = Math.max(0, tgtTotal - haveT.length);
    if (!addTotal) continue;
    const addByRar = {};
    for (const q of Object.keys(BASE[type])) {
      const haveQ = haveT.filter(c => c.rarity === q).length;
      addByRar[q] = Math.max(0, BASE[type][q] - haveQ);
    }
    let sum = Object.values(addByRar).reduce((a, b) => a + b, 0);
    // 如果因为某些稀有度已超编导致缺口和大于 addTotal，从缺口最大的开始削减
    while (sum > addTotal) {
      const order = Object.keys(addByRar).filter(q => addByRar[q] > 0).sort((a, b) => addByRar[b] - addByRar[a]);
      if (!order.length) break;
      addByRar[order[0]]--; sum--;
    }
    // 如果缺口和小于 addTotal（全稀有度都超编或基线总和不足），把剩余加进最低的普通/稀有
    while (sum < addTotal) {
      const q = type === 'minion' ? 'common' : 'common';
      addByRar[q] = (addByRar[q] || 0) + 1; sum++;
    }
    for (const q of Object.keys(BASE[type])) {
      for (let k = 0; k < addByRar[q]; k++) {
        const seed = hash(race + '|' + type + '|' + q + '|' + k + '|xlsx-rem');
        const r = rng(seed);
        const name = uniqueName(race, r);
        let atk = '', hp = '', desc = '';
        if (type === 'minion') {
          const cap = { common: [2, 4], rare: [3, 5], epic: [4, 6], legend: [5, 8], mythic: [6, 9] }[q];
          let a = Math.max(1, Math.round(cap[0] * (0.5 + 0.5 * r())));
          let h = Math.max(1, Math.round(cap[1] * (0.5 + 0.5 * r())));
          if (q === 'mythic' && r() < 0.4) a = Math.min(10, a + 1);
          atk = a + '攻'; hp = h + '血';
          desc = genMinionDesc(r, race, q, k);
        } else if (type === 'spell') {
          desc = genSpellDesc(r, race, q);
        } else {
          desc = genEquipDesc(r, race, q);
        }
        const key = name;
        if (outKeys.has(key)) continue;
        outKeys.add(key);
        out.push([name, TYPE_CN[type], RACE_CN[race], atk, hp, RAR_CN[q], desc].join('|'));
      }
    }
  }
}
// tokens
const tokens = [
  ['小骷髅', '随从', '中立', '1攻', '1血', '普通', ''],
  ['绿龙', '随从', '龙族', '3攻', '3血', '普通', ''],
  ['食人魔', '随从', '中立', '3攻', '3血', '普通', ''],
  ['龙骨守卫', '随从', '龙族', '4攻', '4血', '稀有', ''],
];
fs.writeFileSync(path.join(ROOT, 'data', 'src', 'cards-generated.psv'), out.join('\n') + '\n');
fs.writeFileSync(path.join(ROOT, 'data', 'src', 'cards-tokens.psv'), tokens.map(t => t.join('|')).join('\n') + '\n');
const byRaceType = {};
for (const l of out) { const a = l.split('|'); const k = a[2] + a[1]; byRaceType[k] = (byRaceType[k] || 0) + 1; }
console.log('生成补齐卡:', out.length, '张（现有', CUR.length, '→ 总共', CUR.length + out.length, '张），召唤物/衍生卡:', tokens.length, '张');
console.log('按种族×类型:', JSON.stringify(byRaceType));
