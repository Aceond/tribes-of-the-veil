// tools/build-xlsx-cards.js —— 把《卡牌.xlsx》转录的 data/src/cards-xlsx.psv 编译成游戏卡池
// 产出：web/data/cards.json / cards.js、web/data/races.json（如缺失）、docs/卡牌表分析.md
// 用法：node tools/build-xlsx-cards.js
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'data', 'src', 'cards-xlsx.psv');
const WEB = path.join(ROOT, 'web', 'data');

// 原表 505 张中「需裁定」卡的完整效果覆盖表（见 data/src/card-overrides.js）
let OVERRIDES = {};
try { OVERRIDES = require(path.join(ROOT, 'data', 'src', 'card-overrides.js')); } catch (e) { console.warn('未找到 card-overrides.js：' + e.message); }
const RACE_MAP = { '人族': 'human', '精灵': 'elf', '矮人': 'dwarf', '兽族': 'orc', '亡灵': 'undead', '恶魔': 'demon', '龙族': 'dragon', '元素': 'elemental', '中立': 'neutral', '通用': 'neutral', '娜迦': 'naga', '巨魔': 'troll' };
const TYPE_MAP = { '随从': 'minion', '法术': 'spell', '装备': 'equip' };
const RAR_MAP = { '普通': 'common', '稀有': 'rare', '史诗': 'epic', '传说': 'legend', '神话': 'mythic', '防御塔': 'epic' };
const RARITY_CN = { common: '普通', rare: '稀有', epic: '史诗', legend: '传说', mythic: '神话' };
const TYPE_CN = { minion: '随从', spell: '法术', equip: '装备' };
const RACE_CN = { human: '人族', elf: '精灵', dwarf: '矮人', orc: '兽族', undead: '亡灵', demon: '恶魔', dragon: '龙族', elemental: '元素', neutral: '中立' };

function clean(s) { return String(s == null ? '' : s).replace(/\u3000/g, ' ').trim(); }
function normText(s) {
  return clean(s)
    .replace(/，/g, ',').replace(/；/g, ';')
    .replace(/＝/g, '=').replace(/＋/g, '+').replace(/－/g, '-')
    .replace(/,。/g, '。').replace(/。(?:,|;)+/g, '。')
    .replace(/(\d+)\s*概率/g, '$1%概率').replace(/(\d+)\s*几率/g, '$1%概率')
    .replace(/(\d+)\s*%\s*概率?/g, '$1%概率').replace(/%概率概率/g, '%概率').replace(/%概率%概率/g, '%概率')
    .replace(/\s+/g, ' ').trim();
}
// 体质平衡（2026-12-25，第二轮加深）：
// 1) 传说 / 神话随从整体下调体质：总属性越高削得越多，低体质功能卡（总属性低于门槛）不动；
//    每次削减从较高的一项属性扣（相同则扣血），避免把高攻/高血极端值继续拉大。
// 2) 带成长（grow）能力的随从：初始总属性压到同稀有度上限（明显低于同稀有度平均），成长后的每胜 +N 才是强度来源。
function balanceSteps(rarity, sum) {
  if (rarity === 'legend') return sum >= 16 ? 4 : sum >= 13 ? 3 : sum >= 10 ? 2 : sum >= 8 ? 1 : 0;
  if (rarity === 'mythic') {
    if (sum >= 30) return 12;
    if (sum >= 24) return 9;
    if (sum >= 18) return 6;
    if (sum >= 16) return 5;
    if (sum >= 14) return 4;
    if (sum >= 12) return 3;
    if (sum >= 10) return 2;
    return 0;
  }
  return 0;
}
function applyBalance(c) {
  if (!c || c.type !== 'minion' || c.token) return;
  const r = c.rarity;
  let a = Math.max(1, c.atk || 0), h = Math.max(1, c.hp || 0);
  const steps = balanceSteps(r, a + h);
  for (let i = 0; i < steps; i++) {
    if (a >= h) a = Math.max(1, a - 1); else h = Math.max(1, h - 1);
  }
  c.atk = a; c.hp = h;
  if (c.grow) {
    const caps = { common: 3, rare: 4, epic: 5, legend: 6, mythic: 7 };
    const cap = caps[r] || 0;
    const sum = (c.atk || 0) + (c.hp || 0);
    if (cap && sum > cap) {
      let na = Math.max(1, Math.round((c.atk || 0) * cap / sum));
      if (na >= cap) na = Math.max(1, cap - 1);
      c.atk = na;
      c.hp = Math.max(1, cap - na);
    }
  }
}
function parseStat(raw, kind) {
  let s = clean(raw).replace(/[攻击血]/g, '').replace(/\s+/g, '');
  if (!s || s === '∅') return 0;
  s = s.replace(/？|\?/g, '0').replace(/[+＋]0$/, '').replace(/x|X|×/g, '*');
  if (/^\d+\*\d+$/.test(s)) return s.split('*').reduce((a, b) => a * b, 1);
  const m = s.match(/^(\d+)(?:\+(\d+))?/);
  const n = m ? (+m[1] + (m[2] ? +m[2] : 0)) : 0;
  if (kind === 'hp') return Math.max(1, n || 1);
  return Math.max(0, n || 0);
}
function isBlankEffect(s) { const t = clean(s); return !t || t === '∅'; }

// 稀有度：装备行原表留空，按描述强度做确定性补档
function equipRarityHeuristic(text) {
  if (/任意数量|复活|法术伤害\+2|防御\+3|防御\+2|攻击\+3|攻\+3|攻\+2.*先手|20%概率加5|抽5|任意种族|免费|敌方.*永久|免疫/.test(text)) return 'rare';
  if (/法术伤害\+1|攻击\+3|攻\+3|防御\+2|每次战斗胜利|双重攻击|先手攻击|血\+3|攻\+2|防御\+1/.test(text)) return 'common';
  return 'common';
}

// ───────── 效果解析 ─────────
// 输出：{ kw, fx, flags, tags, manual[], triggers[] }
function parseEffects(text, type) {
  const raw = clean(text);
  const t = normText(raw);
  const out = { kw: [], fx: [], flags: {}, tags: [], manual: [], triggers: [] };
  if (isBlankEffect(raw)) return out;
  const addKw = k => { if (!out.kw.includes(k)) out.kw.push(k); };
  const addFx = f => { out.fx.push(f); if (f.trigger && !out.triggers.includes(f.trigger)) out.triggers.push(f.trigger); };
  const baseTrig = type === 'spell' ? 'cast' : type === 'equip' ? 'aura' : 'battlecry';
  const isMinionOrEquip = type !== 'spell';

  let rest = t;
  // 静态关键字（数值）：随从/装备作为持续属性；法术转成「对目标随从生效」的 grant 效果
  const eat = (re, fn) => { rest = rest.replace(re, (...m) => { try { fn(m); } catch (e) { } return ' '; }); };
  const grant = (op, n, extra) => addFx(Object.assign({ trigger: 'cast', op, n }, extra || {}));
  eat(/防御\s*=\s*(\d+)/g, m => { if (isMinionOrEquip) { out.flags.defense = Math.max(out.flags.defense || 0, +m[1]); addKw('defense'); } else grant('grantDefense', +m[1], { dur: 'battle' }); });
  eat(/闪避前两次攻击/g, () => { if (isMinionOrEquip) { out.flags.dodge = 2; addKw('dodge'); } else grant('grantDodge', 2); });
  eat(/闪避第一次攻击|闪避一次攻击|闪避一次/g, () => { if (isMinionOrEquip) { out.flags.dodge = Math.max(out.flags.dodge || 0, 1); addKw('dodge'); } else grant('grantDodge', 1); });
  eat(/(\d+)%概率闪避(?:攻击)?/g, m => { if (isMinionOrEquip) { out.flags.dodgeP = Math.max(out.flags.dodgeP || 0, +m[1] / 100); addKw('dodge'); } else grant('grantDodgeP', +m[1] / 100); });
  eat(/先手攻击/g, () => { if (isMinionOrEquip) { out.flags.firstStrike = true; addKw('firstStrike'); } else grant('grantFirstStrike', 1); });
  eat(/双重攻击/g, () => { if (isMinionOrEquip) { out.flags.doubleAttack = true; addKw('doubleAttack'); } else grant('grantDoubleAttack', 1); });
  eat(/免疫第一次伤害|免疫第一次攻击/g, () => { if (isMinionOrEquip) { out.flags.immuneHits = Math.max(out.flags.immuneHits || 0, 1); addKw('immune'); } else grant('grantImmune', 1); });
  eat(/免疫第一次致死伤害/g, () => { if (isMinionOrEquip) { out.flags.immuneLethal = true; addKw('immune'); } else grant('grantImmuneLethal', 1); });
  eat(/(\d+)%概率免疫致命伤害(?:一次)?/g, m => { if (isMinionOrEquip) { out.flags.immuneLethalP = Math.max(out.flags.immuneLethalP || 0, +m[1] / 100); addKw('immune'); } else grant('grantImmuneLethal', 1); });
  eat(/反弹攻击者伤害一半|反弹二分之一伤害|每次受到伤害反弹(?:攻击者)?二分之一伤害|反弹(?:攻击者)?伤害的?二分之一/g, () => { if (isMinionOrEquip) { out.flags.reflect = 0.5; addKw('reflect'); } else grant('grantReflect', 0.5); });
  eat(/反弹(?:敌方随从)?(\d+)点?(?:无视护甲)?伤害|反弹1伤害/g, m => { if (isMinionOrEquip) { out.flags.reflectN = Math.max(out.flags.reflectN || 0, +(m[1] || 1)); addKw('reflect'); } else grant('grantReflectN', +(m[1] || 1)); });
  eat(/无视敌方防御/g, () => { if (isMinionOrEquip) { out.flags.pierce = true; addKw('pierce'); } else grant('grantPierce', 1); });
  eat(/复活/g, () => { if (isMinionOrEquip) { out.flags.revive = true; addKw('revive'); } });
  eat(/元素材料/g, () => { out.tags.push('元素材料'); addKw('elemMat'); });
  eat(/成长/g, () => { out.flags.grow = { a: 1, h: 1 }; addKw('grow'); if (!out.triggers.includes('onWin')) out.triggers.push('onWin'); });
  eat(/(?:该随从)?可装备两件物品|可装备2(?:可|件)物品|可装备2可物品/g, () => { out.flags.extraEquipSlots = Math.max(out.flags.extraEquipSlots || 0, 1); addKw('extraEquip'); });
  eat(/可以携带任意数量的装备/g, () => { out.flags.extraEquipSlots = 99; addKw('extraEquip'); });
  eat(/该随从可以装备三件装备|可装备三件装备/g, () => { out.flags.extraEquipSlots = Math.max(out.flags.extraEquipSlots || 0, 2); addKw('extraEquip'); });
  eat(/敌方随从卡牌效果无效|敌方随从\/法术效果无效|敌方随从效果无效|敌方随从效果失效/g, () => { out.flags.silenceEnemy = true; addKw('silence'); });
  eat(/敌方法术卡牌效果无效|敌方法术效果失效|敌方法术效果无效|使敌方法术无效/g, () => { if (type === 'spell') addFx({ trigger: 'cast', op: 'nullify', n: 1 }); else out.flags.nullifySpell = true; addKw('nullify'); });
  eat(/敌方装备效果失效|敌方装备效果无效|敌方装备无效/g, () => { out.flags.disarmEnemy = true; addKw('disarm'); });
  eat(/敌我双方法术效果无效/g, () => { out.flags.nullifyAllSpell = true; addKw('nullify'); });

  // 装备的数值型：攻±N / 血±N / 防+N → aura 永久（除非注明每次使用/战斗结束）
  if (type === 'equip') {
    const eqDur = /每次战斗胜利/.test(rest) ? 'perm' : 'perm';
    rest = rest.replace(/(攻击|攻)\s*([+-])\s*(\d+)/g, (m, k, sg, n) => { addFx({ trigger: 'aura', op: 'atk', n: (sg === '-' ? -1 : 1) * +n, dur: 'perm' }); return ' '; });
    rest = rest.replace(/(血量|生命|血)\s*([+-])\s*(\d+)/g, (m, k, sg, n) => { addFx({ trigger: 'aura', op: 'hp', n: (sg === '-' ? -1 : 1) * +n, dur: 'perm' }); return ' '; });
    rest = rest.replace(/防(?:御)?\s*[+＋]\s*(\d+)/g, (m, n) => { addFx({ trigger: 'aura', op: 'defense', n: +n, dur: 'perm' }); addKw('defense'); return ' '; });
    rest = rest.replace(/每次使用(?:防御)?-\s*(\d+)/g, (m, n) => { addFx({ trigger: 'aura', op: 'decay', n: +n }); return ' '; });
  } else if (type === 'minion') {
    // 随从：生命/攻击 +/-N 作为自身永久调整（无触发词时按战吼/常驻；带条件由下方句子处理）
  }

  // 剩余部分按句/分号/逗号合并处理：先按句号/分号切，再在句内识别触发词与效果
  const sentences = rest.split(/[。;]+/).map(s => s.trim()).filter(Boolean);
  for (let sent of sentences) {
    sent = sent.replace(/^\d+[\.、]\s*/, '').trim();
    if (!sent) continue;
    if (/^(科技带来生产力|只剩一[只手腿]了|一瓶似乎没什么用|与[该这]随从战斗)/.test(sent)) { out.tags.push(sent.slice(0, 8)); continue; }
    // 已被前面关键字规则消费掉的句式残片（如「使一个随从获得」后只剩连接词）不再记为未解析
    if (/^使?(一个|一名)?(友方)?(随从)?(获得)?$/.test(sent.replace(/[\s,]/g, ''))) continue;
    // 多选一 / 抉择（只认明确的"选择一项/两项/三次/以下N项/抉择/1. 2."结构）
    if (/以下[两三]项|选择(?:一项|两项|三次|两项|一项发动)|抉择/.test(sent) || /(?:^|\s)[1-3][\.、]/.test(sent)) {
      out.tags.push('多选效果'); addKw('choice');
      const healM = sent.match(/(?:为基地回复|使基地回复)\s*(\d+)\s*血/);
      if (healM) addFx({ trigger: 'choice', op: 'heal', n: +healM[1] });
      const atkM = sent.match(/使自己(?:永久)?\+(\d+)(?:攻击|攻)/); if (atkM) addFx({ trigger: 'choice', op: 'atk', n: +atkM[1], dur: /永久/.test(sent) ? 'perm' : 'battle' });
      out.manual.push('多选/抉择：' + sent);
      continue;
    }
    let trig = baseTrig;
    if (/死亡后|死亡时|阵亡|如果该随从死亡|如果死亡|死亡后还/.test(sent)) trig = 'deathrattle';
    else if (/如果[^。]{0,14}(?:获胜|胜利)|战斗获胜后|每次战斗胜利|如果该随从战胜|如果战斗胜利|战斗胜利后/.test(sent)) trig = 'onWin';
    else if (/战败|战斗失败|打平/.test(sent)) trig = 'onLose';
    else if (/战斗结束后|战斗结束时|战斗完后|回合结束时|出场一次|每出场|每次出场|进场1次|每次攻击/.test(sent)) trig = 'onEnd';
    else if (/受伤时|受到(?:不至死)?伤害/.test(sent)) trig = 'onDamaged';
    else if (/登场时|进场时|进场触发|进场后|开战前|战斗开始前|战斗开始时|派遣结束|派遣后|进场判定|率先|初始/.test(sent)) trig = 'battlecry';
    let cond = null;
    if (/对手是亡灵/.test(sent)) cond = 'enemyRace:undead';
    else if (/对手是精灵|敌人是精灵/.test(sent)) cond = 'enemyRace:elf';
    else if (/对方是人类/.test(sent)) cond = 'enemyRace:human';
    else if (/(?:如果)?(?:你的)?基地生命(?:值)?(?:大于等于|>=)\s*(\d+)/.test(sent)) cond = 'ownHp>=' + sent.match(/(?:大于等于|>=)\s*(\d+)/)[1];
    else if (/(?:如果)?(?:你的)?基地生命(?:值)?(?:小于等于|<=)\s*(\d+)/.test(sent)) cond = 'ownHp<=' + sent.match(/(?:小于等于|<=)\s*(\d+)/)[1];
    else if (/敌方有金币|敌人有金币/.test(sent)) cond = 'enemyGold>';
    else if (/敌人是史诗|敌方是史诗/.test(sent)) cond = 'enemyRarity:epic';

    // 句内含多个概率片段（判定 N 次 / 50%…50%…）：逐段解析
    const segments = [];
    if (/(\d+)%/.test(sent) && (sent.match(/(\d+)%/g) || []).length >= 1 && /判定|次|概率|%/.test(sent)) {
      const parts = sent.split(/(?=(?<!\d)\d+%)/).map(x => x.trim()).filter(Boolean);
      if (parts.length >= 2 || parts[0].match(/^\d+%/)) {
        for (const pt of parts) {
          const m = pt.match(/^(\d+)%\s*(?:概率)?\s*(.*)$/);
          segments.push({ p: m ? +m[1] / 100 : null, body: m ? m[2] : pt });
        }
      }
    }
    if (!segments.length) {
      // 单句带条件触发："如果…则…" 或 "……则…"
      let mProb = sent.match(/^(\d+)%\s*(?:概率)?\s*(.*)$/);
      const body = mProb ? mProb[2] : sent.replace(/^(?:开战前触发[:：]?|进场触发[.。]?|战斗开始时[,]?|战斗开始前[,]?)\s*/, '');
      const prob = mProb ? +mProb[1] / 100 : null;
      if (!parseSimpleOp(body, type, trig, cond, out, prob) && !parseSimpleOp(sent, type, trig, cond, out, prob)) out.manual.push('未自动结算：' + sent.slice(0, 60));
    } else {
      let any = false;
      for (const seg of segments) {
        if (seg.body.replace(/^\s*(?:判定\s*\d+\s*次)?\s*/, '').trim() === '') continue;
        if (parseSimpleOp(seg.body, type, trig, cond, out, seg.p)) any = true;
      }
      if (!any) out.manual.push('未自动结算：' + sent.slice(0, 60));
    }
  }
  out.manual.push(...[]);
  return out;
}

// 抽取单句中的效果；命中返回 true
function parseSimpleOp(s0raw, type, trig, cond, out, prob) {
  const s0 = String(s0raw || '').trim();
  if (!s0) return false;
  const baseTrig = type === 'spell' ? 'cast' : type === 'equip' ? 'aura' : 'battlecry';
  const tg = (trig === undefined || trig === null) ? baseTrig : trig;
  let hit = false;
  const push = (op, n, extra) => {
    const f = Object.assign({ trigger: tg, op, n: n == null ? 1 : n }, cond ? { cond } : {}, extra || {});
    if (prob != null && prob < 1) f.p = prob;
    out.fx.push(f);
    if (tg && !out.triggers.includes(tg)) out.triggers.push(tg);
    hit = true;
  };
  const numCn = w => ({ 一: 1, 两: 2, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6 }[w] || +w || 1);
  let m;

  // 你的下一张卡牌增益
  if ((m = s0.match(/你的下一张卡牌[^。]{0,20}?([+-]?\d+)\s*攻(?:击)?(?:[，,]?\s*([+-]?\d+)\s*血)?/))) { push('nextBuff', 1, { a: +m[1], h: m[2] ? +m[2] : 0 }); return true; }
  if ((m = s0.match(/你的下一张卡牌[^。]{0,12}?([+-]?\d+)\s*血/))) { push('nextBuff', 1, { a: 0, h: +m[1] }); return true; }
  if (/你的下一张卡牌造成的首次伤害会回复/.test(s0)) { push('nextLifesteal', 1); return true; }

  // 金币类
  if ((m = s0.match(/(?:偷取|抢夺)敌方\s*(\d+)\s*金币/))) { push('stealGold', +m[1]); }
  if ((m = s0.match(/(?:获得|得到|额外获得|金币)\s*\+?\s*(\d+)\s*金币|金币\s*\+\s*(\d+)|\+\s*(\d+)\s*金币/))) { push('gold', +(m[1] || m[2] || m[3])); }
  if (/敌方[、,，]?我方金币\+1|敌方、我方金币\+1/.test(s0)) { push('bothGold', 1); }
  if (/敌方金币\+1/.test(s0)) { push('enemyGold', 1); }
  if (/科技带来生产力/.test(s0)) { /* tag only */ }
  if ((m = s0.match(/科技\s*([+-])\s*(\d+)/))) { push('tech', (m[1] === '-' ? -1 : 1) * +m[2]); }

  // 基地生命
  if ((m = s0.match(/敌方基地回复\s*(\d+)/))) { push('enemyHeal', +m[1]); }
  if ((m = s0.match(/对(?:自己|你的|我方)基地造成\s*(\d+)|自己基地\s*-\s*(\d+)/))) { push('damageSelfBase', +(m[1] || m[2])); }
  if ((m = s0.match(/对(?:每个)?敌方基地造成\s*(\d+)|敌方基地(?:生命)?\s*-\s*(\d+)|敌人基地生命\s*-\s*(\d+)/))) { push('siege', +(m[1] || m[2] || m[3])); }
  if ((m = s0.match(/偷取敌方基地\s*(\d+)\s*点?生命/))) { push('stealBase', +m[1]); }
  if ((m = s0.match(/(?:你的)?基地(?:生命)?(?:回复|增加|恢复)\s*(\d+)|为基地回复\s*(\d+)\s*点?生命?|回复\s*(\d+)\s*点?生命|基地生命\s*\+\s*(\d+)|（永久）|基地生命恢复\s*(\d+)/))) {
    const n = +(m[1] || m[2] || m[3] || m[4] || m[5]);
    if (n) push('heal', n);
  }
  if (/回复该战场友方随从攻击力的生命|回复随从攻击力的生命|给自己基地回复攻击力的生命/.test(s0)) { push('healByAtk', 1); }

  // 伤害 / 削弱
  if ((m = s0.match(/对(?:一个分路的)?(?:该战场的?)?(?:敌方|敌人)(?:随从)?造成\s*(\d+)\s*点?伤害|敌方随从受到\s*(\d+)\s*点?伤害|对一个敌方随从造成\s*(\d+)/))) { push('dmg', +(m[1] || m[2] || m[3])); }
  if ((m = s0.match(/敌方随从-\s*(\d+)\s*血|敌人-\s*(\d+)\s*血|-\s*(\d+)\s*生命值|使一个战场敌人-\s*(\d+)\s*生命/))) { push('enemyHp', +(m[1] || m[2] || m[3] || m[4])); }
  if ((m = s0.match(/(?:使)?敌方(?:随从)?(?:攻击力?)?(?:永久)?\s*-\s*(\d+)|敌方攻击力?-\s*(\d+)|你的敌人-\s*(\d+)\s*攻|敌人-\s*(\d+)\s*攻|敌方(?:随从)?攻击力?(?:永久)?-\s*(\d+)|敌方第一回合攻击-\s*(\d+)/))) { push('weak', +(m[1] || m[2] || m[3] || m[4] || m[5] || m[6]), /永久/.test(s0) ? { dur: 'perm' } : {}); }

  // 属性增减（自身/友方；带有 敌方/敌人 字样且不是明确指自己时不当作自身增益）
  const enemyWord = /敌方|敌人|对方|对手/.test(s0) && !/自己|自身|该随从|我方随从|你的随从|友方随从|所有战场友军/.test(s0);
  if (!enemyWord) {
    const spellPerm = type === 'spell' && !/本轮|临时|本场|本回合/.test(s0);
    if ((m = s0.match(/(?:永久)?\s*([+-])\s*(\d+)\s*攻(?:击)?\s*(?:[,，、]\s*([+-])\s*(\d+)\s*(?:血|生命))?/))) {
      const dur = /永久|成长/.test(s0) || tg === 'onWin' || spellPerm ? 'perm' : 'battle';
      push('atk', (m[1] === '-' ? -1 : 1) * +m[2], { dur });
      if (m[3]) push('hp', (m[3] === '-' ? -1 : 1) * +m[4], { dur });
      return true;
    }
    if ((m = s0.match(/\+?\s*(\d+)\s*\/\s*\+?\s*(\d+)/))) {
      const dur = /永久|成长/.test(s0) || tg === 'onWin' || spellPerm ? 'perm' : 'battle';
      push('atk', +m[1], { dur }); push('hp', +m[2], { dur });
      return true;
    }
    if ((m = s0.match(/(?:永久)?\s*([+-])\s*(\d+)\s*(?:血|生命)/))) {
      push('hp', (m[1] === '-' ? -1 : 1) * +m[2], { dur: /永久/.test(s0) || tg === 'onWin' || spellPerm ? 'perm' : 'battle' });
      return true;
    }
  }
  if ((m = s0.match(/(?:使)?(?:一个|一名)?(?:友方)?(?:随从)?(?:获得)?\s*(\d+)\s*点?防御|防御\s*\+\s*(\d+)/))) { push(type === 'spell' ? 'grantDefense' : 'defense', +(m[1] || m[2]), { dur: (type === 'spell' && /本轮|临时|本回合/.test(s0)) ? 'battle' : 'perm' }); return true; }
  if (/先手攻击/.test(s0) && /(获得|使)/.test(s0)) { push('grantFirstStrike', 1); return true; }
  if (/双重攻击/.test(s0) && /(获得|使)/.test(s0)) { push('grantDoubleAttack', 1); return true; }

  // 抽牌 / 弃牌
  if ((m = s0.match(/(?:抽取?|抽)\s*([一二两三四五\d])?\s*张?\s*(随从|法术|装备|任意种族法术)?\s*卡?/)) && /抽/.test(s0)) {
    const n = numCn(m[1] || '一');
    const sub = m[2] || '';
    push('draw', n, { kind: sub });
  }
  if (/丢弃一张法术牌/.test(s0)) { push('discardEnemySpell', 1); }

  // 法术/效果无效
  if (/使敌方法术无效|敌方法术失效|敌方法术效果无效/.test(s0)) { push('nullify', 1); }
  if (/解除.*效果|使双方.*无效/.test(s0)) { push('clearField', 1); }

  // 秒杀 / 冻结
  if (/秒杀/.test(s0)) { push('execute', 1); }
  if (/冻结/.test(s0)) { push('freeze', 1, { dur: 'battle' }); }

  // 召唤（率先发起攻击）
  if (/召唤/.test(s0) && /攻击/.test(s0)) {
    let token = 'token';
    const tm = s0.match(/召唤(?:一个|一只|1个|1只)?\s*(?:3-3)?\s*([\u4e00-\u9fa5]{2,6}?)(?:发起攻击|率先|战斗)/);
    if (tm) token = tm[1];
    push('summon', 1, { token });
    if ((m = s0.match(/([+-]?\d+)\s*金币|\+(\d+)\s*金币/))) push('gold', +(m[1] || m[2]));
  } else if (/召唤/.test(s0)) { push('summon', 1, { token: (s0.match(/召唤(?:一个|一只|1个)?\s*([\u4e00-\u9fa5]{2,6}?)(?:发起攻击|$|[。，,])/) || [])[1] || 'token' }); }

  // 装备移除
  if (/弃置.*装备|摧毁.*装备|卸下.*装备|拆卸.*装备|装备弃置/.test(s0)) { push('stripEquip', 1); }

  // 治疗/回复无效等 → 标注
  if (/回复效果无效|回复无效|禁疗/.test(s0)) { out.tags.push('禁疗'); out.manual.push('回复无效：' + s0); return true; }
  if (/获得感染|控制他|复制|返回手牌|回到手牌|重新派遣|重新分配|弃置.*卡池|清空|退化|置换|吞噬|查看|观察|预测/.test(s0)) { out.tags.push('特殊'); out.manual.push(s0.slice(0, 60)); return true; }
  return hit;
}

// 从原文推导分析字段（触发/目标/结算/移除）
const TRIG_CN = { battlecry: '登场/开战前（战吼）', deathrattle: '阵亡时（亡语）', onWin: '该场获胜后', onLose: '该场战败/打平时', onEnd: '战斗结束后', onDamaged: '受伤时', cast: '施放时（法术）', aura: '装备/持续光环', choice: '开战时多选一' };
function analyze(card, parsed, rawText) {
  const trigs = [...new Set([...parsed.triggers, ...(card.kw.includes('choice') ? ['choice'] : [])])].map(t => TRIG_CN[t] || t);
  if (!trigs.length) trigs.push(card.type === 'minion' ? '常驻/无触发（白板）' : card.type === 'spell' ? '施放时（法术）' : '装备后持续');
  const targets = new Set();
  const res = [];
  for (const f of parsed.fx) {
    switch (f.op) {
      case 'dmg': targets.add('敌方随从（本战场）'); res.push(`对敌方随从造成 ${f.n} 点伤害`); break;
      case 'siege': targets.add('敌方基地'); res.push(`对敌方基地造成 ${f.n} 点伤害`); break;
      case 'heal': targets.add('己方基地'); res.push(`己方基地回复 ${f.n} 点生命`); break;
      case 'enemyHeal': targets.add('敌方基地'); res.push(`敌方基地回复 ${f.n} 点生命`); break;
      case 'gold': targets.add('己方'); res.push(`获得 ${f.n} 金币`); break;
      case 'stealGold': targets.add('敌方'); res.push(`偷取敌方 ${f.n} 金币`); break;
      case 'tech': targets.add('己方'); res.push(`科技 ${f.n >= 0 ? '+' : ''}${f.n}`); break;
      case 'draw': targets.add('己方牌库'); res.push(`抽 ${f.n} 张牌`); break;
      case 'atk': targets.add('自身/友方随从'); res.push(`攻击力 +${f.n}`); break;
      case 'hp': targets.add('自身/友方随从'); res.push(`生命 +${f.n}`); break;
      case 'weak': targets.add('敌方随从'); res.push(`敌方随从攻击力 -${f.n}`); break;
      case 'enemyHp': targets.add('敌方随从'); res.push(`敌方随从生命 -${f.n}`); break;
      case 'freeze': targets.add('敌方随从'); res.push('冻结敌方随从'); break;
      case 'nullify': targets.add('敌方法术'); res.push('无效化敌方本场法术'); break;
      case 'execute': targets.add('敌方随从'); res.push(`概率 ${f.p ? Math.round(f.p * 100) + '% ' : ''}秒杀敌方随从`); break;
      case 'damageSelfBase': targets.add('己方基地'); res.push(`对己方基地造成 ${f.n} 点伤害`); break;
      case 'summon': targets.add('召唤物'); res.push('召唤援军率先发起攻击'); break;
      case 'stripEquip': targets.add('敌方装备'); res.push('弃置/摧毁敌方随从装备'); break;
      case 'discardEnemySpell': targets.add('敌方'); res.push('敌方丢弃一张法术牌'); break;
      default: res.push(f.op + (f.n != null ? ' ' + f.n : '')); break;
    }
  }
  const chips = [];
  if (parsed.flags.defense) chips.push(`防御 ${parsed.flags.defense}`);
  if (parsed.flags.dodge) chips.push(`闪避 ${parsed.flags.dodge} 次`);
  if (parsed.flags.dodgeP) chips.push(`${Math.round(parsed.flags.dodgeP * 100)}% 闪避`);
  if (parsed.flags.firstStrike) chips.push('先手攻击');
  if (parsed.flags.doubleAttack) chips.push('双重攻击');
  if (parsed.flags.immuneHits) chips.push(`免疫 ${parsed.flags.immuneHits} 次伤害`);
  if (parsed.flags.immuneLethal) chips.push('免疫一次致死伤害');
  if (parsed.flags.immuneLethalP) chips.push(`${Math.round(parsed.flags.immuneLethalP * 100)}% 免疫致死`);
  if (parsed.flags.reflect) chips.push(`反弹 ${Math.round(parsed.flags.reflect * 100)}% 伤害`);
  if (parsed.flags.reflectN) chips.push(`受击反弹 ${parsed.flags.reflectN} 点`);
  if (parsed.flags.pierce) chips.push('无视防御');
  if (parsed.flags.revive) chips.push('复活（首次阵亡以 1 血站起）');
  if (parsed.flags.silenceEnemy) chips.push('沉默敌方随从效果');
  if (parsed.flags.nullifySpell) chips.push('使敌方法术失效');
  if (parsed.flags.disarmEnemy) chips.push('使敌方装备失效');
  if (parsed.tags.includes('元素材料')) chips.push('元素材料');
  if (parsed.flags.extraEquipSlots) chips.push(`可装备 ${parsed.flags.extraEquipSlots > 90 ? '任意数量' : 1 + parsed.flags.extraEquipSlots} 件`);
  if (chips.length) { targets.add('自身/持有者'); res.unshift(...chips); }
  if (!res.length) res.push(card.type === 'minion' ? '无特殊效果（白板随从）' : rawText);
  if (parsed.manual.length) res.push('⚠ 需裁定：' + parsed.manual.map(s => s.replace(/^未自动结算：/, '')).join('；'));
  targets.add('—');
  let removal;
  if (card.type === 'equip') removal = '装备装上后永久绑定、不可脱下；随从阵亡不丢失装备（战后回满冷却）；带“耐久/每次使用”类效果按描述消耗';
  else if (card.type === 'spell') removal = '施放后进入本大回合冷却（下个大回合刷新）；一次性法术结算后进弃牌/冷却；持续型按描述持续';
  else removal = '随从每场战斗后回满生命并进入本回合冷却（下一大回合可再次派遣）；阵亡只影响本场战斗，不永久移除；带“复活”者首次可 1 血站起';
  return { triggers: trigs, target: [...targets].filter(x => x !== '—').join('；') || '—', resolution: res.join('；'), removal };
}

// ───────── 读取数据并编译 ─────────
const readPSV = f => fs.existsSync(path.join(ROOT, 'data', 'src', f)) ? fs.readFileSync(path.join(ROOT, 'data', 'src', f), 'utf8').replace(/\r/g, '').split('\n').filter(l => l.trim()) : [];
const baseLines = readPSV('cards-xlsx.psv');
const genLines = readPSV('cards-generated.psv');
const tokenLines = readPSV('cards-tokens.psv');
if (baseLines.length !== 505) { console.error(`✗ 原始表转录应为 505 行，实际 ${baseLines.length}`); process.exit(1); }
const lines = baseLines.concat(genLines);
if (lines.length !== 1760) { console.error(`✗ 收集卡总数应为 1760（505 原表 + ${genLines.length} 补卡），实际 ${lines.length}`); process.exit(1); }
const cards = [];
const analysisRows = [];
const stat = { auto: 0, manual: 0 };

function compileRow(line, idx, isToken, tokenIdx) {
  const a = line.split('|');
  if (a.length !== 7) { console.error(`行字段数 ${a.length} ≠ 7：${line}`); process.exit(1); }
  const [nameR, typeR, raceR, atkR, hpR, rarR, effR] = a.map(x => x.trim());
  const name = nameR.replace(/\s+/g, ' ').trim();
  const type = TYPE_MAP[typeR];
  const raceRaw = raceR;
  const race = RACE_MAP[raceRaw] || (raceRaw === '龙族/恶魔' ? 'dragon' : null);
  const id = isToken ? ('t' + String(tokenIdx + 1).padStart(3, '0')) : ('x' + String(idx + 1).padStart(3, '0'));
  if (!name || !type || !race) { console.error(`卡牌无法映射：name=${name} type=${typeR} race=${raceR}`); process.exit(1); }
  let rarity = RAR_MAP[rarR];
  const rawEff = isBlankEffect(effR) ? '' : effR;
  if (!rarity) rarity = type === 'equip' ? equipRarityHeuristic(normText(rawEff)) : 'common';
  const card = {
    id, name, race, type, rarity,
    atk: type === 'minion' ? parseStat(atkR, 'atk') : 0,
    hp: type === 'minion' ? parseStat(hpR, 'hp') : 0,
    cost: 0,
    text: rawEff,
    art: `assets/cards/${id}.svg`,
    row: idx + 2,
  };
  if (raceRaw === '龙族/恶魔') card.tribe = '龙族/恶魔';
  if (rarR === '防御塔') card.tags = ['防御塔'];
  // 空攻击/生命兜底
  if (type === 'minion') { if (!card.atk && /[0-9]/.test(atkR) === false) card.atk = 0; if (!card.hp) card.hp = 1; }
  const parsed = parseEffects(rawEff, type);
  card.kw = [...new Set(parsed.kw)];
  card.fx = parsed.fx;
  Object.assign(card, parsed.flags);
  if (parsed.tags.length) card.tags = [...new Set([...(card.tags || []), ...parsed.tags])];
  // 体质平衡（2026-12-25）：在覆盖表之前对解析/生成结果统一调整；覆盖表显式写的 atk/hp 可作例外（如进化目标卡）
  applyBalance(card);
  // 覆盖表：为原表「需裁定」卡补齐完整效果（fx / flags / choices / 关键词）
  const ov = !isToken && OVERRIDES[id];
  if (ov) {
    if (ov.kw) card.kw = [...new Set(ov.kw)];
    if (ov.fx) card.fx = ov.fx.map(f => Object.assign({}, f));
    if (ov.flags) Object.assign(card, ov.flags);
    if (ov.choices) {
      card.choices = ov.choices.map(c => ({ label: c.label, when: c.when || null, fx: (c.fx || []).map(f => Object.assign({}, f)) }));
      card.choiceCount = ov.choiceCount || 1;
      if (ov.choiceRepeat) card.choiceRepeat = true;
    }
    if (ov.atk != null) card.atk = ov.atk;
    if (ov.hp != null) card.hp = ov.hp;
    if (ov.costHp != null) card.costHp = ov.costHp;
    if (ov.text != null) card.text = ov.text;
    if (ov.tags) card.tags = [...new Set([...(card.tags || []), ...ov.tags])];
    card.overridden = true;
  }
  // 持续效果：确保卡面 fx 里的大回合时长同步到 text（若覆盖表已写明持续 X 个大回合则保留）
  if (type === 'spell' && !/持续\s*\d+\s*个?大回合/.test(card.text || '')) {
    const auraFx = (card.fx || []).concat(card.choices ? card.choices.flatMap(c => c.fx || []) : []).find(f => f.op === 'fieldAura' || f.op === 'perRoundHeal' || f.op === 'perRoundGold');
    if (auraFx) card.text = `${card.text}（持续 ${auraFx.big || 2} 个大回合）`;
  }
  // #14 / #17：法术卡面文本未写「永久」的负向属性减益不得永久残留到后续回合或板凳随从，统一改成本场有效（dur:'battle'）
  if (type === 'spell' && !(card.text || '').includes('永久')) {
    const fixNeg = arr => (arr || []).forEach(f => {
      if ((f.op === 'atk' || f.op === 'hp') && (f.n || 0) < 0 && f.dur === 'perm') f.dur = 'battle';
      if (f.op === 'enemyStat' && ((f.atk || 0) < 0 || (f.hp || 0) < 0) && f.dur === 'perm') f.dur = 'battle';
    });
    fixNeg(card.fx);
    (card.choices || []).forEach(c => fixNeg(c.fx));
  }
  // 注：#22/#25/#26 的卡面文案与 dur 统一在 diluteCommons() 之后的 applyIssue20to29CardFixes() 里处理，
  // 避免普通卡升稀有并 +1/+1 后文案里的复活点数/数值不同步。
  if (isToken) { card.token = true; }
  if (idx >= baseLines.length && !isToken) card.generated = true;
  if (type === 'spell') {
    // 法术速度：按已解析效果估算（越小越先结算）；未识别给 50
    const SPEED_BASE = { nullify: 0, freeze: 10, execute: 15, dmg: 20, weak: 38, atk: 45, hp: 47, heal: 62, siege: 78, gold: 90, draw: 94 };
    const sp = parsed.fx.map(f => SPEED_BASE[f.op]).filter(x => x != null);
    card.speed = sp.length ? Math.max(...sp) : 50;
  }
  const an = analyze(card, parsed, rawEff);
  card.analysis = { triggers: an.triggers, target: an.target };
  card.needsAdjudication = ov ? false : (parsed.manual.length > 0 || parsed.fx.some(f => f.trigger === 'choice') || card.kw.includes('choice'));
  if (card.needsAdjudication) stat.manual++; else stat.auto++;
  cards.push(card);
  analysisRows.push({ row: isToken ? ('T' + (tokenIdx + 1)) : (idx + 2), id, name, type, race: RACE_CN[race], rarity: RARITY_CN[rarity], atk: card.atk, hp: card.hp, raw: rawEff, triggers: an.triggers.join(' / '), target: an.target, resolution: an.resolution, removal: an.removal, status: isToken ? '召唤物/衍生卡' : (idx >= baseLines.length ? '自动结算（补齐生成）' : (card.needsAdjudication ? '部分自动 / 需裁定' : (card.overridden ? '自动结算（补齐覆盖）' : '自动结算'))) });
}
lines.forEach((line, idx) => compileRow(line, idx, false, 0));
tokenLines.forEach((line, idx) => compileRow(line, idx, true, idx));

// 稀释普通卡浓度（issue #4）：在自动生成的补齐普通卡里挑一部分升为稀有并小幅加强，配合抽卡稀有度权重上调。
// 只挑 generated 补齐卡（不碰原表 505 张与覆盖表卡，避免影响平衡/词条测试基准），确定性按排序后索引挑选。
function diluteCommons() {
  const byRarity = c => c.rarity === 'common' && c.generated && !c.token;
  const pickEvery = (list, mod, offset) => list.filter((_, i) => i % mod === offset);
  const minCands = cards.filter(c => byRarity(c) && c.type === 'minion' && !c.grow && !c.synth && !c.evo);
  const spellCands = cards.filter(c => byRarity(c) && c.type === 'spell');
  const eqCands = cards.filter(c => byRarity(c) && c.type === 'equip');
  const promoted = [];
  const promote = c => {
    c.rarity = 'rare';
    c.promotedFromCommon = true;
    const ar = analysisRows.find(r => r.row === c.row);
    if (ar) ar.rarity = '稀有';
    promoted.push(c);
  };
  for (const m of pickEvery(minCands, 10, 2).concat(pickEvery(minCands, 10, 7))) {
    m.atk = (m.atk || 0) + 1; m.hp = (m.hp || 0) + 1;
    promote(m);
  }
  for (const s of pickEvery(spellCands, 4, 1).concat(pickEvery(eqCands, 4, 3))) {
    // 简单数值效果同步 +1 并更新文案对应数字（找不到原文数字则只升稀有度不改数值）
    const f = (s.fx || []).find(x => typeof x.n === 'number' && x.n >= 1 && ['dmg', 'heal', 'atk', 'hp', 'weak', 'siege', 'gold'].includes(x.op));
    if (f && s.text && s.text.includes(String(f.n))) {
      const old = f.n; f.n = old + 1;
      s.text = s.text.replace(String(old), String(f.n));
    }
    promote(s);
  }
  return promoted.length;
}
const promotedN = diluteCommons();

// ───────── issues #22/#25/#26 卡面规则后处理（在普通卡升稀有之后统一执行，保证数值/文案一致） ─────────
function applyIssue20to29CardFixes() {
  const rarRankLocal = { common: 0, rare: 1, epic: 2, legend: 3, mythic: 4 };
  const revPtsOf = c => {
    const raw = Math.max(1, Math.min(5, 1 + (rarRankLocal[c.rarity] || 0) + (((c.atk || 0) + (c.hp || 0)) >= 8 ? 1 : 0)));
    return Math.max(1, Math.min(c.hp || raw, raw));
  };
  for (const card of cards) {
    // #26 未写明永久/持久/持续的法术：属性/防御效果 dur 强制 battle，并写明临时
    if (card.type === 'spell' && !/永久|持久|持续/.test(card.text || '')) {
      const statOps = ['atk', 'hp', 'weak', 'grantDefense', 'enemyStat'];
      let touchedSp = false;
      const fixDur = arr => (arr || []).forEach(f => {
        if (statOps.includes(f.op) && f.dur === 'perm') { f.dur = 'battle'; touchedSp = true; }
      });
      fixDur(card.fx); (card.modes || []).forEach(m => fixDur(m.fx)); (card.choices || []).forEach(c => fixDur(c.fx));
      card.text = card.text.replace(/（临时效果：属性\/防御加成仅本场战斗有效）/g, '');
      if (touchedSp && !/临时/.test(card.text)) card.text = `${card.text}（临时效果：属性/防御加成仅本场战斗有效）`;
    }
    // #22 复活：概率复活不重复给必复活 flag；文案按最终稀有度/攻血写清血量
    if (card.type === 'minion') {
      card.text = (card.text || '').replace(/（复活说明：[^（）]*）/g, '').replace(/（概率复活）$/, '').trim();
      if (card.reviveP && /概率复活/.test(card.text || '') && card.revive) card.revive = false;
      if (card.revive || card.reviveP) {
        const isUndead = card.race === 'undead';
        const desc = isUndead ? `满血复活，生命恢复至 ${card.hp} 点` : `以 ${revPtsOf(card)} 点生命复活，按稀有度与强度分 1~5 点、血量随稀有度与强度递增`;
        const timing = card.revive ? '首次阵亡时' : '触发概率复活时';
        card.text = `${card.text || '复活'}（复活说明：${timing}${desc}，整局一次）`;
      }
    }
    if (card.type === 'equip' && /复活/.test(card.text || '') && !/装备复活规则/.test(card.text)) {
      card.text = `${card.text}（装备复活规则：亡灵随从满血复活，非亡灵随从按稀有度与强度以 1~5 点生命复活）`;
    }
    // #33 「下一张卡牌」改为「下一个战场」循环生效（A→B、B→F、F→下一轮 A）
    if (card.type === 'minion' && Array.isArray(card.fx)) {
      const nb = card.fx.find(f => f.op === 'nextBuff');
      if (nb) {
        const a = nb.a || 0, h = nb.h || 0;
        const parts = [];
        if (a) parts.push(`${a > 0 ? '+' : ''}${a}攻`);
        if (h) parts.push(`${h > 0 ? '+' : ''}${h}血`);
        const seg = `下一个战场你的随从永久 ${parts.join(' / ') || '+0攻'}（部署战场的下一席，循环顺延）`;
        if (/你的下一张卡牌/.test(card.text || '')) card.text = card.text.replace(/你的下一张卡牌[^。]*/, seg);
        else if (!card.text.includes(seg)) card.text = `${seg}。${card.text || ''}`;
      }
      if (card.fx.some(f => f.op === 'nextLifesteal')) {
        card.text = '下一个战场你的卡牌造成首次伤害时，为你的基地回复等量生命（部署战场的下一席，循环顺延）';
      }
    }
    // #25 成长 = 变更卡牌形态（进化换卡，不只是加属性；装备保留）
    const GROW_CHAIN_LABEL = {
      x010: '信仰圣光的安度因', x023: '信仰圣光的安度因', x032: '联盟领袖 安度因',
      x129: '大酋长 萨尔', x131: '大酋长 萨尔', x143: '元素领袖 萨尔', x148: '艾泽拉斯守护者 萨尔',
    };
    if (['x010', 'x023', 'x032'].includes(card.id)) {
      const nextName = GROW_CHAIN_LABEL[card.id];
      card.grow = null; delete card.growOnEnd;
      card.kw = (card.kw || []).filter(k => k !== 'grow');
      if (card.choices) card.choices.forEach(ch => {
        if ((ch.fx || []).some(f => f.op === 'addGrow')) ch.label = `成长进化为「${nextName}」（变更卡牌，保留装备）`;
      });
      card.text = (card.text || '').replace(/3\.成长[^。]*。?/g, '').trim();
      if (!card.text.endsWith('。')) card.text += '。';
      card.text = card.text.replace(/。+$/, '') + `。3.成长进化为「${nextName}」（变更卡牌形态，保留装备）。`;
      card.text = card.text.replace(/。+/, '。');
      // 规范序号前格式：「…回复X血。3.成长进化为…。」
      card.text = card.text.replace(/。?3\.成长/, '3.成长').replace(/血3\./, '血。3.');
      if (!card.text.includes('。3.')) card.text = card.text.replace('3.成长', '。3.成长');
    } else if (card.grow) {
      let t = (card.text || '')
        .replace(/（成长：[^（）]*）/g, '')
        .replace(/成长（[^（）]*）/g, '成长')
        .replace(/（无论胜负永久\+1\/\+1）/g, '')
        .trim();
      const nextName = GROW_CHAIN_LABEL[card.id];
      const phrase = nextName ? `成长进化为「${nextName}」（变更卡牌，保留装备）` : '成长进化为同族更高一阶的随机随从（变更卡牌，保留装备）';
      t = t.replace(/成长(?!进化)/g, phrase);
      t = t.replace(/战斗结束后[。.]\s*成长进化/g, '战斗结束后成长进化');
      t = t.replace(/）\s+风暴/g, '），风暴');
      card.text = t;
      if (nextName && nextName !== '艾泽拉斯守护者 萨尔' || (nextName === '艾泽拉斯守护者 萨尔' && /战斗结束后/.test(card.text))) {
        if (/战斗结束后/.test(card.text)) card.growOnEnd = true;
      }
      if (card.id === 'x143') card.growOnEnd = true;   // 大酋长萨尔原表「战斗结束后。成长」
    }
  }
}
applyIssue20to29CardFixes();

fs.mkdirSync(WEB, { recursive: true });
fs.writeFileSync(path.join(WEB, 'cards.json'), JSON.stringify(cards));
fs.writeFileSync(path.join(WEB, 'cards.js'), 'window.CARDS=' + JSON.stringify(cards) + ';');
// 种族元数据（沿用现有 races.json，保证玩家可选 7 族结构不变）
if (!fs.existsSync(path.join(WEB, 'races.json'))) { console.error('缺少 web/data/races.json'); process.exit(1); }
// 校验：进化/合成目标等暂无（新表未给明确目标卡名）；仅做字段完整性校验
const errs = [];
cards.forEach(c => {
  if (c.type === 'minion' && (c.atk < 0 || c.hp < 1)) errs.push(`${c.id}「${c.name}」攻血非法 ${c.atk}/${c.hp}`);
  if (c.type === 'spell' && c.speed < 0) errs.push(`${c.id} 速度非法`);
});
const collect = cards.filter(c => !c.token);
if (collect.length !== 1760) errs.push(`收集卡应为 1760，实际 ${collect.length}`);
const stillAdj = collect.filter(c => c.needsAdjudication);
if (stillAdj.length) errs.push(`仍有 ${stillAdj.length} 张未补齐效果：${stillAdj.slice(0, 12).map(c => c.id + '「' + c.name + '」').join('、')}`);
const dupNames = {}; collect.forEach(c => { dupNames[c.name] = (dupNames[c.name] || 0) + 1; });
const dups = Object.keys(dupNames).filter(n => dupNames[n] > 1);

// 生成分析文档
const md = [];
md.push('# 卡牌表（卡牌.xlsx）解析报告\n');
md.push(`> 由 \`tools/build-xlsx-cards.js\` 从 \`data/src/cards-xlsx.psv\`（505 行原件转录）+ \`data/src/cards-generated.psv\`（${genLines.length} 张按原表风格补齐，使 11 族 × 160 = 1760 规模）+ \`data/src/cards-tokens.psv\`（${tokenLines.length} 张召唤物/衍生卡，不计入 1760）生成，共 **${collect.length}** 张收集卡（随从 ${collect.filter(c => c.type === 'minion').length} / 法术 ${collect.filter(c => c.type === 'spell').length} / 装备 ${collect.filter(c => c.type === 'equip').length}）+ **${cards.length - collect.length}** 张召唤物/衍生卡，总计 ${cards.length} 条记录。\n`);
md.push(`- 自动结算：${stat.auto} 张；含多选/需裁定条款（仍可出牌与显示，未识别部分保留原文）：${stat.manual} 张。\n`);
md.push('- 字段映射：卡牌种类→type（随从 minion / 法术 spell / 装备 equip）；种族→race（通用→neutral、龙族/恶魔按龙族并保留 tribe 标注）；稀有度→rarity（防御塔并为 epic 并保留 tags；装备空稀有度按描述强度启发式补档）。\n');
md.push('- 战斗规则统一：攻/血取「N攻/N血」的数值（`3+1` 视为 4、`2*2` 视为 4、`？` 视为 0 并在文本保留）；法术无显式速度时按效果估算；装备无攻血字段。\n');
md.push('\n## 通用触发 / 目标 / 结算 / 移除规则\n');
md.push('- **触发**：战吼（登场/进场/开战前）→ 战斗前结算；亡语（死亡后/死亡时）→ 阵亡时结算；获胜/战败/打平时 → 该场结果确定后；战斗结束后 → 每场结束；受伤时 → 受到伤害当次。\n- **目标**：随从/法术没有单独选随从的界面，按「所选战场」结算：打敌方随从=该战场敌方随从；增益己方随从=该战场己方随从；基地/全局效果直接作用于对应玩家。\n- **结算**：随从同时出手（先手攻击者先打，被击杀者当轮照打；持续混战 F 多轮直至只剩一人/全灭）；伤害先过防御、闪避、免疫，再扣血，受伤/反伤在命中后触发。\n- **移除**：随从阵亡只影响本场，战后回满进入冷却；装备永久绑定不随阵亡掉落；法术结算进大回合冷却；持续/光环效果按所在战场或装备存续。\n');
md.push('\n## 逐卡解析总表\n');
md.push('| 行 | ID | 卡名 | 类型 | 种族 | 稀有度 | 攻/血 | 原始描述 | 触发时机 | 目标 | 结算规则 | 移除规则 | 状态 |');
md.push('|---|---|---|---|---|---|---|---|---|---|---|---|---|');
for (const r of analysisRows) {
  const esc = s => String(s || '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
  md.push(`| ${r.row} | ${r.id} | ${esc(r.name)} | ${TYPE_CN[r.type]} | ${r.race} | ${r.rarity} | ${r.type === 'minion' ? r.atk + '/' + r.hp : '—'} | ${esc(r.raw) || '—'} | ${esc(r.triggers)} | ${esc(r.target)} | ${esc(r.resolution)} | ${esc(r.removal)} | ${r.status} |`);
}
fs.mkdirSync(path.join(ROOT, 'docs'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'docs', '卡牌表分析.md'), md.join('\n') + '\n');

console.log('—— 构建统计 ——');
console.log('收集卡总数:', collect.length, '随从', collect.filter(c => c.type === 'minion').length, '法术', collect.filter(c => c.type === 'spell').length, '装备', collect.filter(c => c.type === 'equip').length, '｜召唤物/衍生卡:', cards.length - collect.length);
if (dups.length) console.warn('提示：同名收集卡（多版本/同批重复）共', dups.length, '个：', dups.slice(0, 12).join('、'));
console.log('自动结算:', stat.auto, '含需裁定条款:', stat.manual);
const byR = {}; cards.forEach(c => byR[c.rarity] = (byR[c.rarity] || 0) + 1); console.log('稀有度:', JSON.stringify(byR), `（普通升稀有 ${promotedN} 张）`);
console.log('解析报告 → docs/卡牌表分析.md');
const kwCount = {}; cards.forEach(c => (c.kw || []).forEach(k => kwCount[k] = (kwCount[k] || 0) + 1)); console.log('关键字分布:', JSON.stringify(kwCount));
if (errs.length) { console.error('✗ 校验失败：\n' + errs.slice(0, 20).join('\n')); process.exit(1); }
console.log('✓ 构建成功 → web/data/cards.json / cards.js');
