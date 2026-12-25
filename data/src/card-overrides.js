// data/src/card-overrides.js —— 《卡牌.xlsx》原表 505 张中「需裁定」卡的完整效果覆盖表
// 每条：{ fx?: [], flags?: {}, kw?: [], choices?: [], choiceCount?: 1, choiceRepeat?: bool, atk?: n, hp?: n, tags?: [] }
// fx 条目：{ trigger, op, ...参数 }，op 由 web/js/engine.js 的 applyUnitFx / runFieldEndTriggers / resolveField 解释；
// choices：自动选择（按排列顺序取前 choiceCount 项；带 when 的选项不满足则跳过；choiceRepeat=true 时轮流循环选择）。
'use strict';

module.exports = {
  // ═════════ 人族 ═════════
  // 年幼的安度因：三项选一（+2攻 / 回复3血 / 成长）
  x010: {
    kw: ['choice'], fx: [], choiceCount: 1,
    choices: [
      { label: '+2 攻击（本场）', fx: [{ op: 'atk', n: 2, dur: 'battle' }] },
      { label: '基地回复 3 血', fx: [{ op: 'heal', n: 3 }] },
      { label: '成长', fx: [{ op: 'addGrow' }] },
    ],
  },
  // 火枪手：先手攻击，第一次攻击免伤
  x013: { fx: [], kw: ['firstStrike', 'immune'], flags: { firstStrike: true, immuneHits: 1 } },
  // 瞭望兵：观察指定战场敌方卡牌（信息型）
  x015: { fx: [{ trigger: 'battlecry', op: 'insight', text: '观察指定战场的敌方部署' }] },
  // 龙鹰骑士：30% 闪避攻击
  x017: { fx: [], kw: ['dodge'], flags: { dodgeP: 0.3 } },
  // 安度因 牧师：三项选一（+2攻 / 回复4血 / 成长）
  x023: {
    kw: ['choice'], fx: [], choiceCount: 1,
    choices: [
      { label: '+2 攻击（本场）', fx: [{ op: 'atk', n: 2, dur: 'battle' }] },
      { label: '基地回复 4 血', fx: [{ op: 'heal', n: 4 }] },
      { label: '成长', fx: [{ op: 'addGrow' }] },
    ],
  },
  // 海元素：每次攻击为本卡牌回复攻击值的生命
  x025: { fx: [], flags: { healOnHit: true } },
  // 炮手：先手攻击，第一次攻击免伤
  x026: { fx: [], kw: ['firstStrike', 'immune'], flags: { firstStrike: true, immuneHits: 1 } },
  // 血色十字军：如果对手是亡灵，则 +1攻 +1血
  x030: {
    fx: [
      { trigger: 'battlecry', op: 'atk', n: 1, dur: 'battle', cond: 'enemyRace:undead' },
      { trigger: 'battlecry', op: 'hp', n: 1, dur: 'battle', cond: 'enemyRace:undead' },
    ],
  },
  // 信仰圣光的安度因：三项选一（+2攻 / 回复5血 / 成长）
  x032: {
    kw: ['choice'], fx: [], choiceCount: 1,
    choices: [
      { label: '+2 攻击（本场）', fx: [{ op: 'atk', n: 2, dur: 'battle' }] },
      { label: '基地回复 5 血', fx: [{ op: 'heal', n: 5 }] },
      { label: '成长', fx: [{ op: 'addGrow' }] },
    ],
  },
  // 时空旅行者：查看所有战场敌人情况 + 重新分配已派遣随从（信息型）
  x035: { fx: [{ trigger: 'battlecry', op: 'insight', text: '查看所有战场的敌方部署，并可重新分配已派遣的随从' }] },
  // 龙骑士：战斗开始前抉择：1. +3攻 2. 敌方 -3攻
  x036: {
    kw: ['choice'], fx: [], choiceCount: 1,
    choices: [
      { label: '+3 攻击（本场）', fx: [{ op: 'atk', n: 3, dur: 'battle' }] },
      { label: '敌方随从 -3 攻击（本场）', fx: [{ op: 'weak', n: 3 }] },
    ],
  },
  x037: {
    kw: ['choice'], fx: [], choiceCount: 1,
    choices: [
      { label: '+3 攻击（本场）', fx: [{ op: 'atk', n: 3, dur: 'battle' }] },
      { label: '敌方随从 -3 攻击（本场）', fx: [{ op: 'weak', n: 3 }] },
    ],
  },
  // 吉安娜：派遣结束时三选一（暴风雪 6 伤 / 水元素先攻 / 传送刷新 2 个冷却随从）
  x038: {
    kw: ['choice'], fx: [], choiceCount: 1,
    choices: [
      { label: '暴风雪：敌方随从开战前受 6 点伤害', when: 'enemyUnit', fx: [{ op: 'dmg', n: 6 }] },
      { label: '水元素：召唤水元素率先发起攻击', fx: [{ op: 'summon', token: '水元素' }] },
      { label: '传送：刷新 2 个冷却中的随从', when: 'hasCooldown', fx: [{ op: 'refresh', n: 2 }] },
    ],
  },
  x039: {
    kw: ['choice'], choiceCount: 1,
    fx: [
      { trigger: 'battlecry', op: 'gold', n: 1 },
      { trigger: 'onEnd', op: 'draw', n: 1, kind: '法术', p: 0.5 },
    ],
    choices: [
      { label: '暴风雪：敌方随从开战前受 6 点伤害', when: 'enemyUnit', fx: [{ op: 'dmg', n: 6 }] },
      { label: '水元素：召唤水元素率先发起攻击', fx: [{ op: 'summon', token: '水元素' }] },
      { label: '传送：刷新 2 个冷却中的随从', when: 'hasCooldown', fx: [{ op: 'refresh', n: 2 }] },
    ],
  },
  // 联盟领袖 安度因：三项选两项（永久+2攻 / 永久+2血 / 回复6血）
  x040: {
    kw: ['choice'], fx: [], choiceCount: 2,
    choices: [
      { label: '永久 +2 攻击', fx: [{ op: 'atk', n: 2, dur: 'perm' }] },
      { label: '永久 +2 生命', fx: [{ op: 'hp', n: 2, dur: 'perm' }] },
      { label: '基地回复 6 血', fx: [{ op: 'heal', n: 6 }] },
    ],
  },
  x041: {
    kw: ['choice'], fx: [], choiceCount: 3, choiceRepeat: true,
    choices: [
      { label: '永久 +2 攻击', fx: [{ op: 'atk', n: 2, dur: 'perm' }] },
      { label: '永久 +2 生命', fx: [{ op: 'hp', n: 2, dur: 'perm' }] },
      { label: '基地回复 6 血', fx: [{ op: 'heal', n: 6 }] },
    ],
  },
  x042: {
    kw: ['choice'], fx: [], choiceCount: 3, choiceRepeat: true,
    choices: [
      { label: '永久 +2 攻击', fx: [{ op: 'atk', n: 2, dur: 'perm' }] },
      { label: '永久 +2 生命', fx: [{ op: 'hp', n: 2, dur: 'perm' }] },
      { label: '基地回复 6 血', fx: [{ op: 'heal', n: 6 }] },
    ],
  },
  // 炮塔：你的所有随从攻击 +1，持续一个大回合
  x043: { fx: [{ trigger: 'battlecry', op: 'allAlly', atk: 1, hp: 0, dur: 'round' }] },

  // ═════════ 精灵 ═════════
  // 猫头鹰：使另一个敌方战场攻击 -1（本回合）
  x049: { fx: [{ trigger: 'battlecry', op: 'allEnemy', atk: -1, hp: 0, dur: 'round', excludeSelf: true }] },
  // 月刃攻城车：如果获胜，对敌方基地造成的伤害 +3
  x053: { fx: [], flags: { extraBaseDmg: 3 } },
  // 树精：指定另一个友方战场随从获得闪避一次攻击
  x054: { fx: [{ trigger: 'battlecry', op: 'grantAllyDodge', n: 1 }], kw: ['dodge'] },
  // 猛禽德鲁伊：登场时对另一友方战场的敌人造成攻击力的伤害
  x069: { fx: [{ trigger: 'battlecry', op: 'dmgOtherField', by: 'atk' }] },
  x070: { fx: [{ trigger: 'battlecry', op: 'dmgOtherField', by: 'atk' }] },
  // 生命古树：让一张已使用的卡牌下次继续可用（刷新一张冷却中的法术）
  x071: { fx: [{ trigger: 'battlecry', op: 'refreshSpell', n: 1 }] },
  // 艾欧：使其他战场一名友方随从获得艾欧的属性加成（+2/+4）
  x075: { fx: [{ trigger: 'battlecry', op: 'buffOtherAlly', atk: 2, hp: 4 }] },
  // 古夫：1. 登场时对另一战场的敌人造成攻击力伤害 2. 30% 回复 5 血
  x077: {
    fx: [
      { trigger: 'battlecry', op: 'dmgOtherField', by: 'atk' },
      { trigger: 'battlecry', op: 'heal', n: 5, p: 0.3 },
    ],
  },
  // 山岭巨人：防御=1；若己方基地 ≥15 则 +3 攻击（2026-12-24 回调为原数值）
  x078: {
    kw: ['defense'], flags: { defense: 1 },
    fx: [{ trigger: 'battlecry', op: 'atk', n: 3, dur: 'battle', cond: 'ownHp>=15' }],
  },
  // 山岭巨人二号：防御=1；若己方基地 ≥15 则 +3/+3 并金币+1（2026-12-24 回调为原数值）
  x079: {
    kw: ['defense'], flags: { defense: 1 },
    fx: [
      { trigger: 'battlecry', op: 'atk', n: 3, dur: 'battle', cond: 'ownHp>=15' },
      { trigger: 'battlecry', op: 'hp', n: 3, dur: 'battle', cond: 'ownHp>=15' },
      { trigger: 'battlecry', op: 'gold', n: 1 },
    ],
  },
  // 恶魔猎手：如果获胜，按剩余生命回复基地
  x080: { fx: [], flags: { winHealRemain: true } },
  // 首席建造官：战斗结束后推进建造防御塔进度（0/100，满 100 获得防御塔）
  x098: { fx: [{ trigger: 'onEnd', op: 'buildTower', times: 100 }] },

  // ═════════ 平衡性调整：双重攻击装备（2026-12-24） ═════════
  // 双重攻击本身已只对随从对战生效、对基地不翻倍；这里把附带攻击加成整体 -1，
  // 避免高攻/高血传说随从装上后一回合清场并连斩两家基地。
  // 夜歌德鲁伊（精灵·传说）：攻击+2 血+2 双重攻击
  x716: {
    kw: ['doubleAttack'], flags: { doubleAttack: true },
    fx: [
      { trigger: 'aura', op: 'atk', n: 2, dur: 'perm' },
      { trigger: 'aura', op: 'hp', n: 2, dur: 'perm' },
    ],
    text: '攻击+2 血+2 双重攻击',
  },
  // 暗墓怨灵（亡灵·传说）：攻击+2 血+2 双重攻击
  x1060: {
    kw: ['doubleAttack'], flags: { doubleAttack: true },
    fx: [
      { trigger: 'aura', op: 'atk', n: 2, dur: 'perm' },
      { trigger: 'aura', op: 'hp', n: 2, dur: 'perm' },
    ],
    text: '攻击+2 血+2 双重攻击',
  },
  // 丛林火祭舞者（巨魔·传说）：攻击+2 血+2 双重攻击
  x1758: {
    kw: ['doubleAttack'], flags: { doubleAttack: true },
    fx: [
      { trigger: 'aura', op: 'atk', n: 2, dur: 'perm' },
      { trigger: 'aura', op: 'hp', n: 2, dur: 'perm' },
    ],
    text: '攻击+2 血+2 双重攻击',
  },
  // 圣光狮鹫骑手（人族·神话）：攻击+3 血+3 双重攻击 无视敌方防御
  x608: {
    kw: ['doubleAttack', 'pierce'], flags: { doubleAttack: true, pierce: true },
    fx: [
      { trigger: 'aura', op: 'atk', n: 3, dur: 'perm' },
      { trigger: 'aura', op: 'hp', n: 3, dur: 'perm' },
    ],
    text: '攻击+3 血+3 双重攻击 无视敌方防御',
  },
  // 烈焰虚空恶魔（恶魔·神话）：攻击+3 血+3 双重攻击 无视敌方防御
  x1163: {
    kw: ['doubleAttack', 'pierce'], flags: { doubleAttack: true, pierce: true },
    fx: [
      { trigger: 'aura', op: 'atk', n: 3, dur: 'perm' },
      { trigger: 'aura', op: 'hp', n: 3, dur: 'perm' },
    ],
    text: '攻击+3 血+3 双重攻击 无视敌方防御',
  },

  // ═════════ 矮人 ═════════
  // 炸药矿工 / 仇恨投石机 / 矮人屠夫 / 屠夫王：上次在此战场失败 → 增益
  x087: {
    fx: [
      { trigger: 'battlecry', op: 'atk', n: 1, dur: 'perm', cond: 'lastLose' },
      { trigger: 'battlecry', op: 'hp', n: 1, dur: 'perm', cond: 'lastLose' },
    ],
  },
  // 矮人坦克 X/Y/Z：同时拥有三张 → 合体为「矮人合体坦克」
  x088: { fx: [], flags: { combo: { id: 'dwarfTank', need: 3, mode: 'merge', to: '矮人合体坦克' } } },
  x089: { fx: [], flags: { combo: { id: 'dwarfTank', need: 3, mode: 'merge', to: '矮人合体坦克' } } },
  x090: { fx: [], flags: { combo: { id: 'dwarfTank', need: 3, mode: 'merge', to: '矮人合体坦克' } } },
  // 矮人机甲 α/β/γ：同时拥有三张 → 获得法术「矮人机甲炸弹」
  x091: { fx: [], flags: { combo: { id: 'dwarfMecha', need: 3, mode: 'grant', to: '矮人机甲炸弹' } } },
  x092: { fx: [], flags: { combo: { id: 'dwarfMecha', need: 3, mode: 'grant', to: '矮人机甲炸弹' } } },
  x093: { fx: [], flags: { combo: { id: 'dwarfMecha', need: 3, mode: 'grant', to: '矮人机甲炸弹' } } },
  // 矮人酒鬼：判定 2 次，各 50% +3 基地生命 / -3 基地生命
  x096: { fx: [{ trigger: 'battlecry', op: 'rollPick', times: 2, options: [{ op: 'heal', n: 3 }, { op: 'baseSelfDmg', n: 3 }] }] },
  x100: {
    fx: [
      { trigger: 'battlecry', op: 'atk', n: 1, dur: 'perm', cond: 'lastLose' },
      { trigger: 'battlecry', op: 'hp', n: 1, dur: 'perm', cond: 'lastLose' },
    ],
  },
  // 独眼矮人：第一次攻击直接攻击敌方基地
  x104: { fx: [], flags: { firstAttackBase: true } },
  x105: { fx: [{ trigger: 'battlecry', op: 'atk', n: 2, dur: 'perm', cond: 'lastLose' }] },
  // 重甲矮人：可装备两件物品
  x108: { fx: [], kw: ['extraEquip'], flags: { extraEquipSlots: 99 } },
  // 首席锻造师：战斗结束后锻造装备（≤70 普通，>70 稀有）
  x109: { fx: [{ trigger: 'onEnd', op: 'forgeEquip' }] },
  x112: {
    fx: [
      { trigger: 'battlecry', op: 'atk', n: 2, dur: 'perm', cond: 'lastLose' },
      { trigger: 'battlecry', op: 'hp', n: 2, dur: 'perm', cond: 'lastLose' },
    ],
  },
  // 无敌坦克：弃置所有其他坦克并禁抽坦克，抽 2 张随从卡
  x113: { fx: [{ trigger: 'battlecry', op: 'clearTanks' }, { trigger: 'battlecry', op: 'draw', n: 2, kind: '随从' }] },
  // 矮人王：登场获得与对手相同的攻/血增益
  x115: { fx: [{ trigger: 'battlecry', op: 'buffByEnemy' }] },

  // ═════════ 兽族 ═════════
  // 剑圣学徒 / 剑圣：每次攻击 30% 造成双倍伤害（攻击基地也触发）
  x125: { fx: [], flags: { critP: 0.3 } },
  // 野猪骑士 / 冰原熊：战败或打平 → 为敌人（对手）回复 3 点生命
  x121: { fx: [{ trigger: 'onLose', op: 'enemyHeal', n: 3 }] },
  x124: { fx: [{ trigger: 'onLose', op: 'enemyHeal', n: 3 }] },
  // 奸奇小鬼：敌我双方各 +1 金币
  x195: { fx: [{ trigger: 'battlecry', op: 'bothGold', n: 1 }] },
  // 森林之怒：敌方基地 -3；己方基地 -1
  x389: { fx: [{ trigger: 'cast', op: 'siege', n: 3 }, { trigger: 'cast', op: 'damageSelfBase', n: 1 }] },
  // 黑暗契约：开战前对敌方随从 1 点伤害，若击杀则金币 +2
  x426: { fx: [{ trigger: 'battlecry', op: 'dmgKillGold', n: 1, gold: 2 }] },
  // 奴隶 萨尔 / 年幼的萨尔 / 大酋长 萨尔：战斗结束后成长
  x129: { fx: [], kw: ['grow'] },
  x131: { fx: [], kw: ['grow'] },
  x134: { fx: [{ trigger: 'battlecry', op: 'rollPick', options: [{ op: 'hp', n: 3, dur: 'battle' }, { op: 'hp', n: -3, dur: 'battle' }] }] },
  x140: { fx: [], flags: { critP: 0.3 } },
  x143: { fx: [], kw: ['grow'] },
  // 瞭望塔：若获胜，不攻击基地，且不冷却、留场继续参战
  x146: { fx: [], flags: { winNoBase: true, surviveWin: true } },
  // 元素领袖 萨尔：成长 + 四形态选一
  x148: {
    kw: ['grow', 'choice'], fx: [], choiceCount: 1,
    choices: [
      { label: '风暴萨尔：永久 +2 攻击', fx: [{ op: 'atk', n: 2, dur: 'perm' }] },
      { label: '火焰萨尔：开战前敌方随从受 2 点伤害', fx: [{ op: 'dmg', n: 2 }] },
      { label: '闪电萨尔：获得反弹 2 点伤害', fx: [{ op: 'grantReflectN', n: 2 }] },
      { label: '自然萨尔：己方基地回复 3 点生命', fx: [{ op: 'heal', n: 3 }] },
    ],
  },
  // 斧王：每次战斗胜利生命 +1（永久）
  x150: { fx: [{ trigger: 'onWin', op: 'hp', n: 1, dur: 'perm' }] },
  // 暗影猎手：所有战场友军 +1 生命、+2 攻击（永久）
  x151: { fx: [{ trigger: 'battlecry', op: 'allAlly', atk: 2, hp: 1, dur: 'perm' }] },
  // 地狱咆哮：攻击力 = 自身攻击 + 敌方攻击之和
  x153: { fx: [], flags: { atkFormula: 'sumAtk' } },
  // 艾泽拉斯守护者 萨尔：四形态同时生效
  x155: {
    kw: ['reflect'],
    fx: [
      { trigger: 'battlecry', op: 'atk', n: 3, dur: 'perm' },
      { trigger: 'battlecry', op: 'dmg', n: 3 },
      { trigger: 'battlecry', op: 'siege', n: 3 },
      { trigger: 'battlecry', op: 'gold', n: 1 },
      { trigger: 'battlecry', op: 'heal', n: 5 },
    ],
    flags: { reflectN: 3 },
  },

  // ═════════ 亡灵 ═════════
  x156: { fx: [], kw: ['revive'], flags: { revive: true } },
  // 寒冰守卫：敌方回复效果无效
  x158: { fx: [], flags: { noEnemyHeal: true }, kw: ['禁疗'] },
  // 活死鬼：若对手是人类，令其随从 -1/-1（本场）
  x161: { fx: [{ trigger: 'battlecry', op: 'allEnemy', atk: -1, hp: -1, dur: 'battle', cond: 'enemyRace:human' }] },
  // 亡灵学者：预测敌方随从稀有度，猜中（预测为稀有）金币 +2
  x164: { fx: [{ trigger: 'battlecry', op: 'predict', rarity: 'rare', n: 2 }] },
  // 感染丧尸：敌方随从获得感染——其每次获胜后己方基地 +1 血
  x169: { fx: [{ trigger: 'battlecry', op: 'infect' }] },
  // 阴影：复制敌方随从的装备
  x173: { fx: [{ trigger: 'battlecry', op: 'copyEquip' }] },
  // 墓穴领主：偷取敌方 1 点攻击（永久）
  x176: { fx: [{ trigger: 'battlecry', op: 'stealAtk', n: 1, dur: 'perm' }] },
  // 寄生虫：若敌方随从生命值 = 5，直接控制它
  x177: { fx: [{ trigger: 'battlecry', op: 'controlIfHp', n: 5 }] },
  // 帕吉：每出场一次生命永久 +1
  x179: { fx: [{ trigger: 'battlecry', op: 'hp', n: 1, dur: 'perm' }] },
  // 暗影奴仆：战斗失败后，敌方对基地的伤害转为回复
  x180: { fx: [], flags: { loseToHeal: true } },
  // 湮灭法师：进场 50% 基地 +4 生命
  x181: { fx: [{ trigger: 'battlecry', op: 'heal', n: 4, p: 0.5 }] },
  // 石像鬼：防御 1；受到不至死伤害回复 1
  x182: { kw: ['defense'], fx: [], flags: { defense: 1, healOnHurt: 1 } },
  x183: { fx: [], kw: ['revive'], flags: { revive: true } },
  // 自爆丧尸：死亡后 3 次爆炸各 2 点伤害，若击杀敌方随从则对敌方基地造成 2 点
  x184: { fx: [{ trigger: 'deathrattle', op: 'explode', times: 3, dmg: 2 }] },
  // 血肉傀儡：登场时吞并至多 2 张己方随从并继承其属性
  x185: { fx: [{ trigger: 'battlecry', op: 'absorbAllies', n: 2 }] },
  // 骷髅王：20% 概率双倍伤害 + 20% 概率复活
  x186: { fx: [], flags: { critP: 0.2, reviveP: 0.2 } },
  // 克尔苏加德：战斗结束后复制敌方随从的能力
  x187: { fx: [{ trigger: 'onEnd', op: 'copyAbility' }] },
  // 寒冬飞龙：若获胜，对敌方基地造成双倍伤害
  x188: { fx: [], flags: { doubleBaseDmg: true } },
  // 死亡骑士：死亡后复活上一个在此阵亡的亡灵友军（不是自己），本身不复活
  x189: { kw: [], fx: [{ trigger: 'deathrattle', op: 'reviveLastAlly', race: 'undead' }], flags: { revive: false } },
  // 死灵法师：每出场一次，己方所有回复效果 +1
  x191: { fx: [{ trigger: 'battlecry', op: 'healBoost', n: 1 }] },

  // ═════════ 恶魔 ═════════
  // 恐虐小魔 / 恐虐天选者：每次战斗结束后攻击 +1
  x197: { fx: [{ trigger: 'onEnd', op: 'atk', n: 1, dur: 'perm' }] },
  // 残破的右手/左手、腐朽的右腿/左腿：无效果（背景文字）
  x199: { fx: [] }, x200: { fx: [] }, x203: { fx: [] }, x204: { fx: [] },
  // 瘟疫小鬼 / 瘟疫天选者：敌方每回合生命 -1（每场战后敌方基地 -1）
  x202: { fx: [{ trigger: 'onEnd', op: 'siege', n: 1 }] },
  x206: { fx: [{ trigger: 'onEnd', op: 'atk', n: 1, dur: 'perm' }] },
  x211: { fx: [{ trigger: 'onEnd', op: 'siege', n: 1 }] },
  // 死灵车：生命增加（吸收）敌方随从的生命属性
  x208: { fx: [{ trigger: 'battlecry', op: 'gainEnemyHp' }] },
  // 混沌之子：攻击力 = 本局击杀的敌方随从数
  x209: { fx: [], kw: [], flags: { atkFormula: 'kills' } },
  // 鲜血之子：生命力 = 本局击杀的敌方随从数
  x215: { fx: [], kw: [], flags: { hpFormula: 'kills' } },
  // 黑暗守卫：双方（己方+敌方）基地生命 -2
  x218: { fx: [{ trigger: 'battlecry', op: 'bothBase', n: 2 }] },
  // 不死勇士：死亡时可对敌方基地造成自身攻击力伤害以复活
  x220: { kw: ['revive'], fx: [], flags: { revive: true, reviveBaseDmg: true } },
  // 头颅收集者：可装备两件物品
  x222: { fx: [], kw: ['extraEquip'], flags: { extraEquipSlots: 1 } },
  // 混沌勇士：登场复制敌方随从效果
  x225: { fx: [{ trigger: 'battlecry', op: 'copyAbility' }] },
  // 玛尔加尼斯：战败时敌方基地受到同等（攻击力）伤害
  x227: { fx: [], flags: { loseBaseDmg: true } },
  // 瓦里玛萨斯：战胜时放弃基地伤害，改为己方基地回复等量生命
  x228: { fx: [], flags: { winNoBase: true, winHealAtk: true } },
  // 色孽天选者：回合结束时与对面的敌方随从互换控制权
  x229: { fx: [{ trigger: 'onEnd', op: 'swapUnits' }] },
  // 蓄力恶魔：第一回合不攻击；第二回合起敌方随从效果失效且攻/血变 1
  x240: { kw: [], fx: [], flags: { round1NoAtk: true, round2Crush: true, silenceEnemy: false } },
  // 阿克蒙德：手牌中随从攻击力含 1~6 → 进化为恶魔领主阿克蒙德
  x241: { fx: [{ trigger: 'battlecry', op: 'evolveIfAtkSet', n: 6, to: '恶魔领主阿克蒙德' }] },
  // 黑暗大法师：沉默敌方随从；战后清除残肢并抽 5 张随从卡
  x243: { kw: ['silence'], fx: [{ trigger: 'onEnd', op: 'clearLimbsDraw', n: 5 }], flags: { silenceEnemy: true } },

  // ═════════ 龙族 ═════════
  // 贪吃雏龙：可吞食己方龙蛋
  x248: { fx: [{ trigger: 'battlecry', op: 'eatAlly', name: '龙蛋' }] },
  // 稚嫩的龙王子 / 白龙王子：获胜 1 次或花 2 金币长大（永久 +2/+2）
  x254: {
    text: '需要获得1次胜利、或投入2金币让其长大（永久 +2/+2）。可点击手牌上的「投金进化」主动投入金币，或派遣上场触发战吼时自动投金（已成长过的不会重复成长）。',
    fx: [
      { trigger: 'battlecry', op: 'growUp', gold: 2, atk: 2, hp: 2 },
      { trigger: 'onWin', op: 'growUpWin', atk: 2, hp: 2 },
    ],
  },
  x267: {
    text: '需要获得1次胜利、或投入2金币让其长大（永久 +2/+2）。可点击手牌上的「投金进化」主动投入金币，或派遣上场触发战吼时自动投金（已成长过的不会重复成长）。',
    fx: [
      { trigger: 'battlecry', op: 'growUp', gold: 2, atk: 2, hp: 2 },
      { trigger: 'onWin', op: 'growUpWin', atk: 2, hp: 2 },
    ],
  },
  // 蓝龙战士：战斗结束后永久获得法术伤害 +1
  x257: { fx: [{ trigger: 'onEnd', op: 'spellDmgPerm', n: 1 }] },
  // 迷惘的龙王子：迷惘光环；获胜或花 2 金币解除迷惘（+1 攻恢复）
  x258: {
    atk: 1,
    text: '自身攻击 -1（迷惘期间为 1 攻）。投入 2 金币（点手牌「投金清醒」或上场战吼自动投金）或获胜 1 次可解除迷惘并恢复 +1 攻击（变为 2 攻）。',
    fx: [
      { trigger: 'battlecry', op: 'unconfuse', gold: 2, atk: 1 },
      { trigger: 'onWin', op: 'unconfuse', gold: 0, atk: 1 },
    ],
  },
  // 食龙幼龙：可吞食普通龙族随从
  x260: { text: '可以将普通龙族卡丢给它。可点击手牌上的「投喂龙卡」手动挑选要吞食的普通龙族随从（立即继承身材，被吃者的装备退回装备栏）；未手动投喂时，派遣上场会在战吼阶段自动吞食一只。', fx: [{ trigger: 'battlecry', op: 'eatAlly', race: 'dragon', rarity: 'common' }] },
  // 骸骨龙：若对手是亡灵，获得复活
  x261: { kw: [], fx: [{ trigger: 'battlecry', op: 'grantRevive', cond: 'enemyRace:undead' }], flags: { revive: false } },
  // 黑龙战士：下一个在此战场的友方随从永久 +1 攻击
  x264: { fx: [{ trigger: 'battlecry', op: 'nextFieldBuff', atk: 1, hp: 0 }] },
  // 圣光巨龙：每次受到不至死伤害时回复 2 生命
  x265: { fx: [], flags: { healOnHurt: 2 } },
  // 紫色巨龙：每次战斗结束按敌方金币永久增加属性（攻击/生命各半）
  x269: { fx: [{ trigger: 'onEnd', op: 'gainByEnemyGold' }] },
  x270: { fx: [{ trigger: 'onEnd', op: 'gainByEnemyGold' }] },
  // 食龙巨龙：无视防御 + 可吞食稀有龙族随从
  x274: { kw: ['pierce'], text: '无视敌方防御。可以将稀有龙族卡丢给它：点击手牌「投喂龙卡」手动挑选稀有龙族随从吞噬（继承身材，装备退回）；未手动投喂时上场战吼自动吞食一只。', fx: [{ trigger: 'battlecry', op: 'eatAlly', race: 'dragon', rarity: 'rare' }], flags: { pierce: true } },
  // 五帝龙：每次使用后退化（-1/-1）；战后花 3 金币可免退化
  x279: { fx: [{ trigger: 'onEnd', op: 'degradeUnlessPay', gold: 3, atk: -1, hp: -1 }] },
  // 伊瑟拉：查看两个战场的敌人部署（信息型）
  x280: { fx: [{ trigger: 'battlecry', op: 'insight', text: '查看两个战场的敌方部署' }] },
  // 诺兹多姆：此战场己方基地不会受到伤害
  x283: { fx: [], flags: { baseImmune: true } },
  x284: { fx: [], flags: { baseImmune: true } },
  // 阿莱克斯塔萨：开战选择 1.己方基地变 15 2.敌方基地变 15
  x285: {
    kw: ['choice'], fx: [], choiceCount: 1,
    choices: [
      { label: '己方基地生命变为 15', when: 'selfBaseLt15', fx: [{ op: 'setBaseHp', who: 'self', n: 15 }] },
      { label: '敌方基地生命变为 15', when: 'enemyBaseGt15', fx: [{ op: 'setBaseHp', who: 'enemy', n: 15 }] },
    ],
  },
  // 青眼白龙：拥有 3 张时开战前可花 4 金币复制 1 张
  x286: { fx: [], flags: { cloneIf3: true } },
  x287: { fx: [], flags: { cloneIf3: true } },
  // 死亡之翼：所有战场的敌方随从攻/血 -2（本场）
  x288: { fx: [], flags: { enemyAura: { atk: -2, hp: -2 } } },
  // 腐化巨龙：无视防御 + 敌方法术无效 + 可吞食史诗龙族随从
  x291: { kw: ['pierce', 'nullify'], text: '无视敌方防御，敌方法术效果无效。可以将史诗龙族卡丢给它：点击手牌「投喂龙卡」手动挑选史诗龙族随从吞噬（继承身材，装备退回）；未手动投喂时上场战吼自动吞食一只。', fx: [{ trigger: 'battlecry', op: 'eatAlly', race: 'dragon', rarity: 'epic' }], flags: { pierce: true, nullifySpell: true } },

  // ═════════ 元素 ═════════
  // 元素商人 / 配方学者：战斗结束后置换一张低阶元素材料
  x297: { fx: [{ trigger: 'onEnd', op: 'exchangeElement' }] },
  x308: { fx: [{ trigger: 'onEnd', op: 'exchangeElement' }] },
  // 元素铸墙师：战斗结束后建造防御塔（3 次完成）
  x299: { fx: [{ trigger: 'onEnd', op: 'buildTower', times: 3 }] },
  // 熔岩元素：元素材料；攻击敌方基地额外 +3
  x303: { kw: ['elemMat'], fx: [], flags: { extraBaseDmg: 3 } },
  // 风暴元素：第一次受到的攻击伤害 -2
  x311: { kw: ['elemMat'], fx: [], flags: { firstHitReduce: 2 } },
  // 元素之母：回复（手牌中）元素材料数量的生命
  x313: { kw: ['elemMat'], fx: [{ trigger: 'battlecry', op: 'healByCount', by: 'element' }] },
  // 元素吞噬者：吞噬至多 2 张元素材料并继承属性
  x316: { kw: ['elemMat'], fx: [{ trigger: 'battlecry', op: 'eatAllyElement', n: 2 }] },
  // 元素哨兵：攻击力 = 手牌中元素材料数量
  x317: { kw: ['elemMat'], fx: [], flags: { atkFormula: 'elementCount' } },
  // 元素核心：在手中时元素合成少消耗 1 个
  x318: { kw: ['elemMat'], fx: [], flags: { elemCore: true } },
  // 火山元素：元素材料 + 无视防御 + 攻击基地额外 +3
  x323: { kw: ['elemMat', 'pierce'], fx: [], flags: { pierce: true, extraBaseDmg: 3 } },
  // 熔火核心：元素材料 + 第一回合攻击 +2
  x324: { kw: ['elemMat'], fx: [], flags: { firstRoundAtk: 2 } },
  // 雷云元素：元素材料 + 法术伤害 +2
  x325: { kw: ['elemMat'], fx: [], flags: { spellDmg: 2 } },
  // 元素始祖：战斗结束后分裂成 3 张低阶元素材料
  x327: { kw: ['elemMat'], fx: [{ trigger: 'onEnd', op: 'drawElement', n: 3 }] },
  // 混沌元素：每次受到伤害反弹敌方 2 点伤害
  x332: { kw: ['reflect'], fx: [], flags: { reflectN: 2 } },
  // 冰霜防御塔：基地防御永久 +1
  x335: { fx: [{ trigger: 'battlecry', op: 'baseDef', n: 1 }] },
  // 火焰防御塔：受到伤害 ≤4 免疫，超过 4 直接阵亡
  x336: { fx: [], flags: { capHit: 4 } },
  // 闪电攻城塔：每次攻击后造成伤害永久 +1（永久 +1 攻击）
  x337: { fx: [], flags: { growAtkOnHit: true } },
  // 魔法塔：敌方法术无效（2 次后摧毁）
  x338: { kw: ['nullify'], fx: [], flags: { nullifySpell: true, nullifyLeft: 2 } },
  // 奴隶鼠：死亡后复活一次
  x339: { fx: [], kw: ['revive'], flags: { revive: true } },

  // ═════════ 中立 ═════════
  // 泥石傀儡：战斗失败时敌方对基地伤害 -2
  x346: { fx: [], flags: { loseReduce: 2 } },
  // 雪怪：你的下一张卡牌 -1/-1
  x362: { fx: [{ trigger: 'battlecry', op: 'nextBuff', a: -1, h: -1 }] },
  // 修补匠：登场回复基地生命 = 自身血量 + 敌方随从血量
  x368: { fx: [{ trigger: 'battlecry', op: 'healByHp' }] },
  // 斯拉克：开战前永久偷取敌方 1 攻 1 血（其一 50% 概率免疫致命伤害）
  x369: {
    kw: ['immune'],
    fx: [{ trigger: 'battlecry', op: 'stealStat', atk: 1, hp: 1, dur: 'perm' }],
    flags: { immuneLethalP: 0.5 },
  },
  x370: { fx: [{ trigger: 'battlecry', op: 'stealStat', atk: 1, hp: 1, dur: 'perm' }] },
  // 熊猫酒仙：开战前二选一（先手攻击 / 双重攻击）
  x372: {
    kw: ['choice'], fx: [], flags: { firstStrike: false }, choiceCount: 1,
    choices: [
      { label: '先手攻击', fx: [{ op: 'grantFirstStrike', n: 1 }] },
      { label: '双重攻击', fx: [{ op: 'grantDoubleAttack', n: 1 }] },
    ],
  },

  // ═════════ 法术 ═════════
  // 避难权杖：己方随从本回合阵亡则返回手牌（可继续使用）
  x384: { fx: [{ trigger: 'cast', op: 'preserveRound' }] },
  // 暴冰雪 / 暴风雪：若此路我方战败，下回合冻结敌方（该场敌方随从下回合攻击归零）
  x385: { fx: [{ trigger: 'onLose', op: 'freezeNextField' }] },
  x386: { fx: [{ trigger: 'onLose', op: 'freezeNextField' }] },
  // 魔法禁地：使敌方本场法术无效
  x394: { fx: [{ trigger: 'cast', op: 'nullify', n: 1 }] },
  // 梦境缠绕：开战前敌方被迫重新派遣（其随从攻击 -2 本场）
  x396: { fx: [{ trigger: 'cast', op: 'forceRedeploy' }] },
  // 重装火药：此随从本场获胜时额外对敌方基地造成 3 点伤害
  x399: { fx: [{ trigger: 'cast', op: 'winBonusMark', n: 3 }] },
  // 关闭大门：本回合己方基地单次受伤上限 5
  x402: { fx: [{ trigger: 'cast', op: 'baseCapRound', n: 5 }] },
  // 暴怒：己方随从受伤未阵亡时永久 +2/+2
  x409: { fx: [{ trigger: 'cast', op: 'grantRage', atk: 2, hp: 2 }] },
  // 闪电链：对所有敌方随从造成 1 点伤害
  x411: { fx: [{ trigger: 'cast', op: 'allEnemyDmg', n: 1 }] },
  // 不屈：己方随从免疫下一次致死伤害
  x415: { fx: [{ trigger: 'cast', op: 'grantImmuneLethal', n: 1 }] },
  // 分身术：召唤己方随从的分身（一半属性、不继承效果）率先攻击
  x416: { fx: [{ trigger: 'cast', op: 'summonCopy', ratio: 0.5 }] },
  // 暴力掠夺：该随从本场获胜或打平则抢夺敌方 2 金币
  x418: { fx: [{ trigger: 'cast', op: 'stealOnWinMark', n: 2 }] },
  // 荣耀决斗：最优先——双方随从效果、法术、装备全部失效
  x419: { fx: [{ trigger: 'cast', op: 'totalNullify' }] },
  // 力量代价：己方随从本场 +2/+2，此后永久 -1/-1
  x424: { fx: [{ trigger: 'cast', op: 'buffThenDebuff', atk: 2, hp: 2, da: -1, dh: -1 }] },
  // 吮吸魔法：复制敌方本场法术并立即释放
  x427: { fx: [{ trigger: 'cast', op: 'copyEnemySpell' }] },
  // 燃烧一切：选一项持续触发（每大回合金币 +1 / 该战场每场敌方随从 -1/-1 持续生效）
  x430: {
    kw: ['choice'], choiceCount: 1,
    text: '抉择一项持续触发（持续 3 个大回合）：1. 施放时立即金币 +1，此后每个大回合开始再 +1（共 3 次）；2. 该战区敌方随从每小回合结算时本场攻击 -1、生命 -1（持续 3 个大回合）。',
    fx: [],
    choices: [
      { label: '每大回合金币 +1（持续 3 大回合，施放先 +1）', fx: [{ op: 'perRoundGold', n: 1, big: 3, label: '燃烧一切' }] },
      { label: '该战区敌方每小回合 -1/-1（持续 3 大回合）', fx: [{ op: 'fieldAura', kind: 'drain', atk: 1, hp: 1, big: 3, label: '燃烧一切' }] },
    ],
  },
  // 展开双翼：己方随从 -2 攻击（永久），获得闪避一次攻击
  x434: { fx: [{ trigger: 'cast', op: 'atk', n: -2, dur: 'perm' }, { trigger: 'cast', op: 'grantDodge', n: 1 }] },
  // 破壳一击：对敌方随从造成「手牌中龙蛋数量」的伤害
  x436: { fx: [{ trigger: 'cast', op: 'dmgByCount', by: 'egg' }] },
  // 巨龙苏醒：50% 概率己方随从永久生命 +3
  x439: { fx: [{ trigger: 'cast', op: 'hp', n: 3, dur: 'perm', p: 0.5 }] },
  // 绿龙环绕：己方基地回复 3 + 手牌中绿龙数量
  x441: { fx: [{ trigger: 'cast', op: 'healByCount', by: 'greenDragon', add: 3 }] },
  // 黑龙火焰：对一个敌方随从造成「手牌中黑龙牌数量」的伤害
  x444: { text: '对一个敌方随从造成你手中黑龙牌数量的伤害（手牌里名字含「黑龙」或「黑色巨龙」的牌每张计 1 点伤害，不含这张法术本身；未手动指定目标时攻击当前攻击力最高的敌方存活随从）。', fx: [{ trigger: 'cast', op: 'dmgByCount', by: 'blackDragon' }] },
  // 蓝龙吐息：将敌方随从攻击力永久修正为 5
  x446: { fx: [{ trigger: 'cast', op: 'setEnemyAtk', n: 5 }] },
  // 巨龙传送门：施放召唤 1 只，并在持续 3 个大回合内每个大回合首次结算再召唤 1 只
  x447: {
    text: '持续触发（持续 3 个大回合）：施放时立即随机召唤 1 只巨龙率先发起攻击；在持续 3 个大回合内，每个大回合该战区首次结算战斗时，再召唤 1 只巨龙率先发起攻击。（稀有度概率：普通 40% / 稀有 30% / 史诗 20% / 传说 9% / 神话 1%）',
    fx: [{ trigger: 'cast', op: 'randomDragonSummon' }, { trigger: 'cast', op: 'fieldAura', kind: 'summonDragon', big: 3, label: '巨龙传送门' }],
  },
  // 元素浮现：获得一张低阶元素材料
  x448: { fx: [{ trigger: 'cast', op: 'drawElement', n: 1 }] },
  // 冰原撞击：本回合己方基地受伤时敌方基地受到同量伤害
  x449: { fx: [{ trigger: 'cast', op: 'baseReflectRound' }] },
  // 大雾：己方随从首次被攻击时 30% 闪避
  x452: { fx: [{ trigger: 'cast', op: 'grantFirstDodgeP', p: 0.3 }] },
  // 漆黑世界：本大回合敌方攻击己方随从时 50% 闪避
  x459: { fx: [{ trigger: 'cast', op: 'firstRoundDodgeP', p: 0.5 }] },

  // ───────── 原表法术效果补全与修正（2026-12-24 法术全量审计） ─────────
  // 净化黑暗：本战场敌方召唤物（召唤 & 复活）无效
  x374: { fx: [{ trigger: 'cast', op: 'blockEnemySummon' }] },
  // 法力喷涌：若敌方本战场也释放了法术，则 +3 金币
  x381: { fx: [{ trigger: 'cast', op: 'goldIfEnemySpell', n: 3 }] },
  // 未来科技：+2 金币，基地 +4 生命，己方随从 +1/+1 并 +1 防御
  x387: {
    fx: [
      { trigger: 'cast', op: 'gold', n: 2 },
      { trigger: 'cast', op: 'heal', n: 4 },
      { trigger: 'cast', op: 'atk', n: 1, dur: 'perm' },
      { trigger: 'cast', op: 'hp', n: 1, dur: 'perm' },
      { trigger: 'cast', op: 'grantDefense', n: 1, dur: 'perm' },
    ],
  },
  // 毒刺陷阱：敌方随从 -2 生命，若剩余生命仍 ≥5 则再 -1
  x390: { fx: [{ trigger: 'cast', op: 'enemyHpCond', n: 2, condHp: 5, extra: 1 }] },
  // 毒蛇陷阱：敌方随从 -2 攻击，若剩余攻击仍 ≥5 则再 -1
  x391: { fx: [{ trigger: 'cast', op: 'weakCond', n: 2, condAtk: 5, extra: 1 }] },
  // 火焰风暴：对敌方随从 2 点伤害；下个小回合该战场再次触发 2 点伤害
  x382: { fx: [{ trigger: 'cast', op: 'dmgDelayed', n: 2, name: '火焰风暴' }] },
  // 自然宁静：己方基地回复 10 点生命，其他玩家基地回复 2 点生命
  x398: { fx: [{ trigger: 'cast', op: 'heal', n: 10 }, { trigger: 'cast', op: 'enemyHeal', n: 2 }] },
  // 啤酒节：敌方随从攻击 -2，己方出战随从攻击 -1（所有战场生效）
  x403: { fx: [{ trigger: 'cast', op: 'weak', n: 2 }, { trigger: 'cast', op: 'fieldAllyBuff', atk: -1, hp: 0 }] },
  // 矮人机甲炸弹：对每个战场敌方随从造成 3 点伤害，同时对每个敌方基地造成 3 点伤害
  x407: { fx: [{ trigger: 'cast', op: 'allEnemyDmg', n: 3 }, { trigger: 'cast', op: 'siege', n: 3 }] },
  // 铁皮强化：己方随从 +1 攻击、+1 生命、+1 防御（永久）
  x410: {
    fx: [
      { trigger: 'cast', op: 'atk', n: 1, dur: 'perm' },
      { trigger: 'cast', op: 'hp', n: 1, dur: 'perm' },
      { trigger: 'cast', op: 'grantDefense', n: 1, dur: 'perm' },
    ],
  },
  // 献祭仪式：己方出战随从 -3 攻击、-3 生命，获得 3 金币
  x422: {
    fx: [
      { trigger: 'cast', op: 'gold', n: 3 },
      { trigger: 'cast', op: 'atk', n: -3, dur: 'perm' },
      { trigger: 'cast', op: 'hp', n: -3, dur: 'perm' },
    ],
  },
  // 骸骨护卫：己方基地防御 +1，持续两回合（当前大回合 + 下一大回合）
  x423: { fx: [{ trigger: 'cast', op: 'baseDefTemp', n: 1, rounds: 2 }] },
  // 黑暗帷幕：本场结算完成后弃置敌方出战随从（装备退回），其持有者重新抽一张随从卡
  x431: { fx: [{ trigger: 'cast', op: 'discardEnemyAfterField' }] },
  // 元素造物：随机抽取一张任意种族法术卡加入手牌并立即释放
  x456: { fx: [{ trigger: 'cast', op: 'drawCastSpell' }] },
  // 暗影箭：开战前对敌方随从造成 1 点伤害，每次使用伤害 +1（永久成长）
  x428: { fx: [{ trigger: 'battlecry', op: 'dmg', n: 1, grow: 1 }] },
  // 鲜血力量：支付 2 点基地生命发动；若本次战场获胜，回复随从攻击力的生命
  x429: { costHp: 2, fx: [{ trigger: 'onWin', op: 'healByAtk', n: 1 }] },
  // 交叉火焰：开战前对敌方随从 1 点伤害；战斗结束再造成 1 点，若击杀则对敌方基地 1 点
  x437: { fx: [{ trigger: 'battlecry', op: 'dmg', n: 1 }, { trigger: 'onEnd', op: 'dmgKillSiege', n: 1 }] },
  // 泥沼护体：己方随从生命 +2（永久），己方基地回复 4 点生命
  x457: { fx: [{ trigger: 'cast', op: 'hp', n: 2, dur: 'perm' }, { trigger: 'cast', op: 'heal', n: 4 }] },

  // ───────── 法术触发修复与卡牌平衡（2026-12-25） ─────────
  // 持续触发类法术：改为持久战场光环 / 每回合触发（此前只结算一次或只本场一次性生效），并写明持续大回合数
  // 修缮营地：持续触发——施放立即 +3，之后每大回合开始基地 +3（共持续 3 个大回合）
  x438: { text: '持续触发（持续 3 个大回合）：施放时立即为己方基地回复 3 点生命，之后每个大回合开始时再自动回复 3 点基地生命（共 3 次大回合触发）。', fx: [{ trigger: 'cast', op: 'perRoundHeal', n: 3, big: 3, label: '修缮营地' }] },
  // 魔法涌动：持续触发——该战区所有触发概率 +20%（敌我双方，持续 2 个大回合）
  x442: { text: '持续触发（持续 2 个大回合）：该战区的所有触发概率提升 20%（敌我双方都生效）。施放后持续 2 个大回合，期间每个小回合战场结算自动生效。', fx: [{ trigger: 'cast', op: 'fieldAura', kind: 'prob', n: 0.2, big: 2, label: '魔法涌动' }] },
  // 魔法环绕：持续触发——该战区所有法术伤害 +2（敌我双方，持续 2 个大回合）
  x443: { text: '持续触发（持续 2 个大回合）：该战区的所有法术伤害增加 2（敌我双方都生效）。施放后持续 2 个大回合，期间每个小回合施放法术时自动生效。', fx: [{ trigger: 'cast', op: 'fieldAura', kind: 'spellDmg', n: 2, big: 2, label: '魔法环绕' }] },
  // 巨龙祝福：持续触发——该战区友方随从每小回合 +1/+2（持续 2 个大回合）
  x445: { text: '持续触发（持续 2 个大回合）：该战区的己方出战随从每小回合获得本场攻击 +1、生命 +2（战后恢复，不永久残留）。施放后持续 2 个大回合自动生效。', fx: [{ trigger: 'cast', op: 'fieldAura', kind: 'allyBuff', atk: 1, hp: 2, big: 2, label: '巨龙祝福' }] },
  // 元素浮现：战斗结束后获得一张低阶元素（触发时机修正为战后）
  x448: { fx: [{ trigger: 'onEnd', op: 'drawElement', n: 1 }] },
  // 索尔格林：判定 2 次，每次 50% 概率召唤一个「大胡子」率先攻击（此前只判定 1 次）
  x116: {
    fx: [
      { trigger: 'battlecry', op: 'summon', n: 1, token: '大胡子', p: 0.5 },
      { trigger: 'battlecry', op: 'summon', n: 1, token: '大胡子', p: 0.5 },
    ],
  },
  // 不稳定的恶魔：50% 获得 +2/+2，否则 -2/-2（本场；此前失败时没有任何效果）
  x221: { fx: [{ trigger: 'battlecry', op: 'coinBuff', atk: 2, hp: 2, p: 0.5 }] },
  // 育母蜘蛛：50% 召唤小蜘蛛率先攻击；成功则继续判定，失败即止
  x373: { fx: [{ trigger: 'battlecry', op: 'summon', n: 1, token: '小蜘蛛', p: 0.5, chain: true }] },
  // 阿克蒙德：拥有进化能力 → 初始体质明显偏弱（3/3），进化后「恶魔领主阿克蒙德」保持强力（7/10）
  x241: { atk: 3, hp: 3, fx: [{ trigger: 'battlecry', op: 'evolveIfAtkSet', n: 6, to: '恶魔领主阿克蒙德' }] },
  x242: { atk: 7, hp: 10 },

  // ═════════ 装备 ═════════
  // 岗哨铁刺：每次受到攻击反弹 1 点伤害
  x467: { kw: ['reflect'], fx: [], flags: { reflectN: 1 } },
  // 暗黑戒指：开战前偷取敌方 1 点攻击（本场）
  x469: { fx: [{ trigger: 'aura', op: 'stealAtk', n: 1, dur: 'battle' }] },
  // 未完成的神剑：20% 概率 +5 攻击（本场）
  x470: { fx: [{ trigger: 'aura', op: 'equipAtkRoll', n: 5, p: 0.2 }] },
  // 机械护甲：防御 +3；战斗失败后装备损坏
  x471: { kw: ['defense'], fx: [{ trigger: 'aura', op: 'defense', n: 3, dur: 'perm' }, { trigger: 'onLose', op: 'breakEquip' }] },
  // 法力水晶护腕：本场任何法术施放时，对施放者的对手基地造成 1 点伤害
  x474: { fx: [{ trigger: 'aura', op: 'anySpellDmgMark', n: 1 }] },
  // 激流堡长剑：攻击 +3/+1；每次战斗胜利再永久 +1 攻击
  x476: { fx: [{ trigger: 'aura', op: 'atk', n: 3, dur: 'perm' }, { trigger: 'onWin', op: 'equipGrow', atk: 1, hp: 0 }] },
  x477: { fx: [{ trigger: 'aura', op: 'atk', n: 1, dur: 'perm' }, { trigger: 'onWin', op: 'equipGrow', atk: 1, hp: 0 }] },
  // 神秘法杖 / 蓝龙鳞护甲：法术伤害 +1 / +2
  x480: { fx: [], flags: { spellDmg: 1 } },
  x485: { fx: [], flags: { spellDmg: 2 } },
  // 预言神杖：观察敌人派遣情况（信息型）
  x498: { fx: [{ trigger: 'aura', op: 'insight', text: '观察敌方派遣情况' }] },
  // 骷髅戒指：10% 概率复活
  x499: { kw: [], fx: [], flags: { revive: false, reviveP: 0.1 } },
  // 龙骨护符：每次出战生命永久 +2
  x504: { fx: [{ trigger: 'aura', op: 'equipGrow', atk: 0, hp: 2 }] },
  // 龙骨长矛：攻击 +1；敌方随从生命永久 -1
  x505: { fx: [{ trigger: 'aura', op: 'atk', n: 1, dur: 'perm' }, { trigger: 'aura', op: 'enemyStat', hp: -1, dur: 'perm' }] },

  // ───────── 结算正确性修复（2026-12-25 第二批） ─────────
  // 暴躁鬼：上一张获得的卡牌不是亡灵才 +2 攻（本场）
  x159: { fx: [{ trigger: 'battlecry', op: 'atk', n: 2, dur: 'battle', cond: 'lastCardNotRace:undead' }] },
  // 灵魂行者 / 科多兽：本小回合其他战场的己方随从 +1 血 / +1 攻
  x135: { fx: [{ trigger: 'battlecry', op: 'buffOtherFieldAllies', hp: 1, dur: 'battle' }] },
  x137: { fx: [{ trigger: 'battlecry', op: 'buffOtherFieldAllies', atk: 1, dur: 'battle' }] },
  // 帕吉的腐肉：另一战线有【帕吉】则帕吉永久 +1/+1
  x168: { fx: [{ trigger: 'battlecry', op: 'buffOtherFieldAllies', atk: 1, hp: 1, dur: 'perm', name: '帕吉' }] },
  // 元素使者：下一个战场的己方随从是元素材料则 +2/+2
  x315: { fx: [{ trigger: 'battlecry', op: 'buffOtherFieldAllies', atk: 2, hp: 2, dur: 'battle', elemMat: true }] },
  // 纳卡里：敌方攻击永久 -2；减攻后敌方攻击力 ≤4 才永久 +1/+1
  x239: { fx: [{ trigger: 'battlecry', op: 'weak', n: 2, dur: 'perm' }, { trigger: 'battlecry', op: 'atk', n: 1, dur: 'perm', cond: 'enemyAtkNow<=4' }, { trigger: 'battlecry', op: 'hp', n: 1, dur: 'perm', cond: 'enemyAtkNow<=4' }] },
  // 元素暴君：手牌中元素材料 ≥3 张才永久 +2/+2
  x328: { fx: [{ trigger: 'battlecry', op: 'atk', n: 2, dur: 'perm', cond: 'elemMatCount>=3' }, { trigger: 'battlecry', op: 'hp', n: 2, dur: 'perm', cond: 'elemMatCount>=3' }] },
  // 阿克蒙德的前哨：战斗结束时定向抽取一张史诗及以下随从卡
  x233: { fx: [{ trigger: 'onEnd', op: 'drawCapped', kind: 'minion', maxRarity: 'epic' }] },
  // 元素学徒 / 蒸汽元素 / 元素领主：战斗结束后抽取低阶元素材料
  x298: { fx: [{ trigger: 'onEnd', op: 'drawElement', n: 1 }] },
  x307: { fx: [{ trigger: 'onEnd', op: 'drawElement', n: 1 }] },
  x330: { fx: [{ trigger: 'onEnd', op: 'drawElement', n: 3 }] },
  x331: { fx: [{ trigger: 'onEnd', op: 'drawElement', n: 4 }] },
};
