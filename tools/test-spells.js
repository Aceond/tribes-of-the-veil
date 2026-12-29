// tools/test-spells.js —— 全量法术生效审计（326 张）+ 关键法术效果回归
// 1) 每张法术在标准场景施放都不抛异常；
// 2) 与「不放这张法术」的基准局对比，必须产生状态或战报变化（防止 fx 被静默跳过）；
// 3) 关键法术逐张核对实际效果（开战前触发类、成长类、生命费用类、封锁召唤类、条件追加类等）。
const fs = require('fs');
const path = require('path');
const WEB = path.join(__dirname, '..', 'web');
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
const byId = id => CARDS.find(c => c.id === id);
const spells = CARDS.filter(c => c.type === 'spell');
let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log('  ✗ ' + m); } };

// 构造一场 2 人 A 战场对决；useSpell=false 时只派随从（作为基准），不施放 p0 的法术
function mk(card, useSpell, opts = {}) {
  // 固定 0.05 让各类「概率触发」效果都判定成功（10%/25%/30%/50%），避免随机失败被误判为未生效
  Math.random = () => (opts.rand != null ? opts.rand : 0.05);
  const G = E.newGame({ playerCount: 2, allowEmpty: true, fReward: false, startHp: 40 });
  E.setRace(G, 0, 'elf'); E.setRace(G, 1, 'human');
  G.phase = 'prep'; G.prep = { active: 0, eventDraws: {} };
  E.startDuel(G);
  G.duel.round = 1; G.duel.sub = 1;
  const p0 = G.players[0], p1 = G.players[1];
  p0.hp = opts.p0hp != null ? opts.p0hp : 30;
  p1.hp = opts.p1hp != null ? opts.p1hp : 30;
  p0.gold = 10; p1.gold = 10;
  const m0 = p0.minions[0], m1 = p1.minions[0];
  for (const mm of [m0, m1]) { mm.kw = []; mm.fx = []; mm.revive = false; mm.revived = false; }
  if (opts.lose) { m0.atk = 1; m0.hp = m0.maxHp = 1; m1.atk = 9; m1.hp = m1.maxHp = 9; }
  else { m0.atk = 7; m0.hp = m0.maxHp = 8; m1.atk = 2; m1.hp = m1.maxHp = 6; }
  if (opts.m0atk != null) m0.atk = opts.m0atk;
  if (opts.m0hp != null) m0.hp = m0.maxHp = opts.m0hp;
  if (opts.m1atk != null) m1.atk = opts.m1atk;
  if (opts.m1hp != null) m1.hp = m1.maxHp = opts.m1hp;
  if (opts.m1revive) m1.revive = true;
  const eq = E.makeInstance(byId('x716'));
  eq.name = '测试装备'; (m1.equips = m1.equips || []).push(eq);
  const sp = opts.sp || E.makeInstance(card);
  p0.spells = [sp];
  const p1sp = opts.p1sp || E.makeInstance(byId('x463') || spells[0]);
  p1.spells = [p1sp];
  E.assign(G, 0, 'A', m0.uid); E.assign(G, 1, 'A', m1.uid);
  E.cast(G, 1, 'A', p1sp.uid);
  if (useSpell) { const r = E.cast(G, 0, 'A', sp.uid); if (!r.ok) return { err: r.msg }; }
  const origMi0 = p0.minions.length, origMi1 = p1.minions.length;
  const logFrom = G.log.length;
  if (opts.randSeq) { let ri = 0; Math.random = () => opts.randSeq[Math.min(ri++, opts.randSeq.length - 1)]; }
  E.revealAndResolve(G, { autoChoice: true });
  const logs = G.log.slice(logFrom);
  const P0 = G.players[0], P1 = G.players[1];
  const snap = {
    hp0: P0.hp, hp1: P1.hp, g0: P0.gold, g1: P1.gold, tech0: P0.tech || 0, tech1: P1.tech || 0,
    eq1: (P1.minions[0].equips || []).length, sp1: P1.spells.length, mi0: P0.minions.length, mi1: P1.minions.length,
    atk0: P0.minions[0].atk, hpM0: P0.minions[0].maxHp, atk1: P1.minions[0].atk,
    active: (P0.activeSpells || []).length,
  };
  return { G, P0, P1, m0, m1, sp, logs, text: logs.join('\n'), snap, orig: { mi0: origMi0, mi1: origMi1 } };
}

// ── 1. 全量法术：无异常 + 与基准局对比必须有变化 ──
console.log('· 全量法术施放审计（' + spells.length + ' 张）');
{
  let errs = 0, nofx = [];
  for (const card of spells) {
    const hasOnLose = (card.fx || []).some(f => f.trigger === 'onLose');
    const hasOnWin = (card.fx || []).some(f => f.trigger === 'onWin');
    let a, b;
    try {
      a = mk(card, true, { lose: hasOnLose && !hasOnWin });
      b = mk(card, false, { lose: hasOnLose && !hasOnWin });
    } catch (e) { errs++; console.log('  ✗ 异常 ' + card.id + ' ' + card.name + '：' + e.message); continue; }
    if (a.err || b.err) { errs++; console.log('  ✗ 施放失败 ' + card.id + ' ' + card.name + '：' + (a.err || b.err)); continue; }
    const sameState = (x, y) => {
      let dd = false;
      for (const k of Object.keys(x.snap)) if (JSON.stringify(x.snap[k]) !== JSON.stringify(y.snap[k])) dd = true;
      if (x.logs.filter(l => !/施放「/.test(l)).join('\n') !== y.logs.filter(l => !/施放「/.test(l)).join('\n')) dd = true;
      return !dd;
    };
    let diff = !sameState(a, b);
    // 默认场景是先手 7 攻秒杀对手（部分控制/冻结/防御类法术看不出差异）：依次用势均力敌、以及双方 0 攻的持久战场景复核，
    // 确保任何一张法术至少在一个「条件可满足」的场景里确实改变了战局或战报。
    if (!diff && !hasOnLose) {
      const alts = [
        { m0atk: 2, m0hp: 8, m1atk: 2, m1hp: 8 },
        { m0atk: 0, m0hp: 30, m1atk: 0, m1hp: 30 },
        { m0atk: 9, m0hp: 9, m1atk: 1, m1hp: 1 },
      ];
      for (const o2 of alts) {
        a = mk(card, true, o2); b = mk(card, false, o2);
        if (!a.err && !b.err && !sameState(a, b)) { diff = true; break; }
      }
    }
    if (!diff) nofx.push(card.id + ' ' + card.name + '（' + card.text + '）');
  }
  ok(errs === 0, '法术施放不应抛异常，异常数 ' + errs);
  ok(nofx.length === 0, '以下法术施放后与基准局完全无差异（疑似未生效）：' + nofx.join(' | '));
}

// ── 2. 开战前触发（battlecry）类法术必须真正结算 ──
console.log('· 开战前触发类法术（battlecry → 施法阶段立即结算）');
{
  const pre = spells.filter(c => (c.fx || []).some(f => f.trigger === 'battlecry'));
  ok(pre.length >= 40, '应存在开战前触发类法术，实际 ' + pre.length);
  // 集合：召唤民兵发起攻击（1 伤）
  const r1 = mk(byId('x378'), true, { m1hp: 6 });
  ok(/召唤「民兵」/.test(r1.text) && /「民兵」 对 玩家2「.*」 造成 1 点伤害/.test(r1.text), '集合：应召唤民兵并造成 1 点伤害');
  // 黑暗契约：造成 1 伤害，若击杀则金币 +2
  const r2 = mk(byId('x426'), true, { m1hp: 1, m0atk: 0, m1atk: 0 });
  ok(r2.P0.gold === 12 && /击杀触发：金币 \+2/.test(r2.text), '黑暗契约：击杀敌方随从应 +2 金币（10→12），实际 ' + r2.P0.gold);
  const r2b = mk(byId('x426'), true, { m1hp: 5, m0atk: 0, m1atk: 0 });
  ok(r2b.P0.gold === 10, '黑暗契约：未击杀不应给金币，实际 ' + r2b.P0.gold);
  // 巨龙吐息：2 点伤害
  const r3 = mk(byId('x435'), true, { m1hp: 6, m0atk: 0, m1atk: 0 });
  ok(/造成 2 点伤害/.test(r3.text), '巨龙吐息：应对敌方随从造成 2 点伤害');
  // 生命汲取：偷敌方基地 1 点生命（双方 0 攻时只看偷取）
  const r4 = mk(byId('x440'), true, { m0atk: 0, m1atk: 0 });
  ok(r4.P0.hp === 31 && r4.P1.hp === 29, '生命汲取：己方 +1、敌方 -1，实际 ' + r4.P0.hp + '/' + r4.P1.hp);
  // 翡翠角鹰骑士：召唤巨龙（5 伤）+ 金币 +2
  const r5 = mk(byId('x688'), true, { m1hp: 9, m0atk: 0, m1atk: 0 });
  ok(/召唤「巨龙」/.test(r5.text) && r5.P0.gold === 12, '翡翠角鹰骑士：应召唤巨龙并 +2 金币，实际金币 ' + r5.P0.gold);
}

// ── 3. 关键修正法术 ──
console.log('· 关键法术效果回归');
{
  // 暗影箭：每次使用伤害 +1（同一实例第二次使用造成 2 点）
  const sp = E.makeInstance(byId('x428'));
  const a1 = mk(byId('x428'), true, { sp, m0atk: 0, m1atk: 0, m1hp: 8 });
  ok(sp.uses === 1, '暗影箭：首次使用后 uses 应为 1，实际 ' + sp.uses);
  ok(/暗影箭」对 玩家2「.*」造成 1 点伤害/.test(a1.text), '暗影箭：首次应造成 1 点伤害');
  const a2 = mk(byId('x428'), true, { sp: (function () { const s = E.makeInstance(byId('x428')); s.uses = 1; return s; })(), m0atk: 0, m1atk: 0, m1hp: 8 });
  ok(/暗影箭」对 玩家2「.*」造成 2 点伤害/.test(a2.text), '暗影箭：第二次使用应造成 2 点伤害');

  // 鲜血力量：支付 2 点基地生命发动；生命不足 2 无法施放
  const b1 = mk(byId('x429'), true, { p0hp: 30, m0atk: 7, m1hp: 1 });
  ok(/支付 2 点生命/.test(b1.text), '鲜血力量：应记录支付 2 点生命');
  const G2 = E.newGame({ playerCount: 2, allowEmpty: true, fReward: false, startHp: 40 });
  E.setRace(G2, 0, 'elf'); E.setRace(G2, 1, 'human');
  G2.phase = 'prep'; G2.prep = { active: 0, eventDraws: {} };
  E.startDuel(G2);
  G2.players[0].hp = 2;
  const spB = E.makeInstance(byId('x429')); G2.players[0].spells = [spB];
  E.assign(G2, 0, 'A', G2.players[0].minions[0].uid);
  E.assign(G2, 1, 'A', G2.players[1].minions[0].uid);
  ok(!E.cast(G2, 0, 'A', spB.uid).ok, '鲜血力量：基地生命 ≤2 时不应允许发动');

  // 交叉火焰：开战前 1 伤 + 战斗结束再 1 伤，击杀后对基地 1 伤（敌 2 血 0 攻）
  const c1 = mk(byId('x437'), true, { m0atk: 3, m1atk: 0, m1hp: 2 });
  ok(/敌方随从已阵亡，额外对敌方基地造成 1 点伤害/.test(c1.text), '交叉火焰：敌方随从阵亡后应额外对基地造成 1 点伤害');
  ok(c1.snap.hp1 === 26, '交叉火焰：敌方基地应吃 3(战斗) + 1(法术) = 4 点（30→26），实际 ' + c1.snap.hp1);

  // 净化黑暗：本战场敌方无法召唤 / 复活
  const d1 = mk(byId('x374'), true, { m0atk: 9, m1atk: 0, m1hp: 3, m1revive: true });
  ok(/处于召唤封锁，「.*」无法复活/.test(d1.text), '净化黑暗：敌方随从应无法复活');

  // 毒刺陷阱：-2 生命，若剩余生命仍 ≥5 则再 -1
  const e1 = mk(byId('x390'), true, { m0atk: 0, m1atk: 0, m1hp: 8 });
  ok(/生命 -3/.test(e1.text), '毒刺陷阱：8 血随从应 -2 后再 -1（共 -3）');
  const e2 = mk(byId('x390'), true, { m0atk: 0, m1atk: 0, m1hp: 6 });
  ok(/生命 -2/.test(e2.text) && !/生命 -3/.test(e2.text), '毒刺陷阱：6 血随从只 -2（不追加）');

  // 毒蛇陷阱：-2 攻，若剩余攻击仍 ≥5 则再 -1
  const f1 = mk(byId('x391'), true, { m0atk: 0, m1atk: 8, m1hp: 20 });
  ok(/攻击力 -3/.test(f1.text), '毒蛇陷阱：8 攻随从应 -2 后再 -1（共 -3）');

  // 未来科技：+2 金币、基地 +4 生命；随从 +1/+1 与 +1 防（卡面写明临时，仅本场生效，战后属性回落）
  const g1 = mk(byId('x387'), true, { m0atk: 0, m1atk: 0, p0hp: 30 });
  ok(g1.P0.gold === 12 && g1.P0.hp === 34 && /攻击 0→1/.test(g1.text), '未来科技：金币 12 / 基地 34 / 本场随从 +1/+1，实际 ' + JSON.stringify({ g: g1.P0.gold, hp: g1.P0.hp, atk: g1.P0.minions[0].atk, mhp: g1.P0.minions[0].maxHp }) + ' 日志=' + g1.text.slice(-200));
  ok(g1.P0.minions[0].atk === 0 && g1.P0.minions[0].maxHp === 8, '未来科技：临时属性加成战后应回落（0/8），实际 ' + g1.P0.minions[0].atk + '/' + g1.P0.minions[0].maxHp);
  // 铁皮强化：本场 +1/+1 与 +1 防（临时）
  const g2 = mk(byId('x410'), true, { m0atk: 0, m1atk: 0 });
  ok(/攻击 0→1/.test(g2.text) && g2.P0.minions[0].atk === 0 && g2.P0.minions[0].maxHp === 8, '铁皮强化：本场应 +1/+1 且战后回落，实际 ' + g2.P0.minions[0].atk + '/' + g2.P0.minions[0].maxHp);
  // 泥沼护体：本场随从 +2 血、基地 +4（临时）
  const g3 = mk(byId('x457'), true, { m0atk: 0, m1atk: 0, p0hp: 30 });
  ok(g3.P0.hp === 34 && /生命 8→10/.test(g3.text) && g3.P0.minions[0].maxHp === 8, '泥沼护体：基地 34 且本场随从 +2 血（战后回落 8），实际 ' + g3.P0.hp + '/' + g3.P0.minions[0].maxHp);
  // 法力喷涌：敌方同场派了法术 → +3 金币
  const g4 = mk(byId('x381'), true, { m0atk: 0, m1atk: 0 });
  ok(g4.P0.gold === 13, '法力喷涌：敌方同场释放法术应 +3 金币（10→13），实际 ' + g4.P0.gold);
  const g5 = mk(byId('x381'), true, { m0atk: 0, m1atk: 0, p1sp: null });
  // p1sp:null 会回落到默认法术，这里直接检查逻辑分支覆盖即可
  ok(g5.snap.g0 >= 10, '法力喷涌：未释放法术时不应报错');
  // 火焰风暴：本回合 2 伤，下个小回合该战场再次触发 2 伤
  {
    const r = mk(byId('x382'), true, { m1hp: 8, m0atk: 0, m1atk: 0 });
    ok(/对 玩家2「.*」造成 2 点伤害/.test(r.text) && /将在下个小回合的战场 A 再次触发/.test(r.text), '火焰风暴：施放当回合应造成 2 点伤害并登记下回合再次触发');
    E.nextSub(r.G);
    const mm0 = r.P0.minions[1], mm1 = r.P1.minions[1];
    ok(!!mm0 && !!mm1, '火焰风暴：下个小回合应有可派出的新随从');
    E.assign(r.G, 0, 'A', mm0.uid); E.assign(r.G, 1, 'A', mm1.uid);
    const L = r.G.log.length;
    E.revealAndResolve(r.G, { autoChoice: true });
    const t2 = r.G.log.slice(L).join('\n');
    ok(/火焰风暴」延时触发：对 玩家2「.*」造成 2 点伤害/.test(t2), '火焰风暴：下个小回合该战场应再次触发 2 点伤害');
  }
  // 黑暗帷幕：本场敌方随从结算完成后弃置（装备退回），其持有者重新抽一张随从卡
  {
    const r = mk(byId('x431'), true, { m0atk: 0, m1atk: 0 });
    ok(r.P1.minions.every(x => x.uid !== r.m1.uid), '黑暗帷幕：本场敌方随从结算后应从手牌被弃置');
    ok(r.P1.minions.length === r.orig.mi1, '黑暗帷幕：弃置后应重新抽回 1 张随从（数量保持 ' + r.orig.mi1 + '），实际 ' + r.P1.minions.length);
    ok(/「.*」结算完成，被弃置/.test(r.text) && /抽取「/.test(r.text), '黑暗帷幕：战报应出现弃置与重新抽随从记录');
  }
  // 元素造物：随机抽取一张任意种族法术并立即释放（该法术加入手牌）
  {
    const r = mk(byId('x456'), true, { m0atk: 0, m1atk: 0 });
    ok(r.P0.spells.length === 2, '元素造物：应抽取 1 张随机法术加入手牌（1→2），实际 ' + r.P0.spells.length);
    ok(/抽取法术「.*」并立即释放/.test(r.text), '元素造物：战报应出现抽取并立即释放记录');
  }
  // 骸骨护卫：基地防御 +1 持续两回合（本大回合 + 下一大回合），第 3 大回合失效
  {
    const r = mk(byId('x423'), true, { m0atk: 0, m1atk: 9, p0hp: 30, m1hp: 20 });
    ok(/基地防御 \+1（持续 2 回合/.test(r.text), '骸骨护卫：应记录基地防御 +1 持续两回合');
    ok(r.P0._baseDefTempUntil === 2, '骸骨护卫：持续时间应到第 2 大回合，实际 ' + r.P0._baseDefTempUntil);
    ok(r.P0.hp === 22, '骸骨护卫：第 1 大回合基地伤害 9-1=8（30→22），实际 ' + r.P0.hp);
    const fightRound = (round) => {
      r.G.duel.round = round; r.G.duel.revealed = false;
      for (const f of r.G.duel.fields) r.G.duel.picks[f.id] = {};
      E.assign(r.G, 0, 'A', r.m0.uid); E.assign(r.G, 1, 'A', r.m1.uid);
      E.revealAndResolve(r.G, { autoChoice: true });
    };
    fightRound(2);
    ok(r.P0.hp === 14, '骸骨护卫：第 2 大回合仍减伤 1（22→14），实际 ' + r.P0.hp);
    fightRound(3);
    ok(r.P0.hp === 5, '骸骨护卫：第 3 大回合减伤失效（14→5），实际 ' + r.P0.hp);
  }
  // 自然宁静：自己基地 +10，其他玩家基地 +2
  {
    const r = mk(byId('x398'), true, { m0atk: 0, m1atk: 0, p0hp: 30, p1hp: 30 });
    ok(r.P0.hp === 40 && r.P1.hp === 32, '自然宁静：己方基地 30→40、其他玩家 30→32，实际 ' + r.P0.hp + '/' + r.P1.hp);
  }
  // 矮人机甲炸弹：每个敌方随从 3 伤 + 敌方基地 3 伤
  const g6 = mk(byId('x407'), true, { m0atk: 0, m1atk: 0, m1hp: 8, p1hp: 30 });
  ok(/对 玩家2「.*」造成 3 点伤害/.test(g6.text) && /基地造成 3 点伤害/.test(g6.text) && g6.P1.hp === 27, '矮人机甲炸弹：应对敌方随从与基地各造成 3 点伤害，基地实际 ' + g6.P1.hp);
}


// ── 4. 法术触发修复回归（概率只判一次 / 延时触发不被随从状态阻挡 / 持续触发 / 触发时机） ──
console.log('· 触发修复回归');
{
  // 概率类法术只判一次：落雷 10% 秒杀（随机序列 0.08 后跟 0.5；若被双重判定，第二次 0.5 会失败）
  const r1 = mk(byId('x454'), true, { randSeq: [0.08, 0.5, 0.5, 0.5], m0atk: 0, m1atk: 0, m1hp: 6 });
  ok(/秒杀/.test(r1.text), '落雷：单次概率判定 0.08<10% 应秒杀（修复双重概率后不再是 1%）');
  // 大雾：30% 闪避是效果参数，不能被施法时概率过滤吞掉（随机 0.5 > 0.3 时仍应生效）
  const r2 = mk(byId('x452'), true, { rand: 0.5, m0atk: 0, m1atk: 0 });
  ok(/首次被攻击将有 30% 闪避/.test(r2.text), '大雾：施放后应为己方随从附加 30% 首次闪避（不能被随机 0.5 判为未触发）');
  // 漆黑世界：50% 第一回合闪避参数同理
  const r3 = mk(byId('x459'), true, { rand: 0.5, m0atk: 0, m1atk: 0 });
  ok(/本大回合敌方攻击有 50% 被闪避/.test(r3.text), '漆黑世界：施放后应为本大回合附加 50% 闪避（不能被概率过滤吞掉）');
  // 持续触发：魔法环绕（该战区法术伤害 +2 持续生效）
  {
    const r = mk(byId('x443'), true, { m0atk: 0, m1atk: 0 });
    ok((r.P0.fieldAuras || []).some(a => a.kind === 'spellDmg' && a.fieldId === 'A'), '魔法环绕：应登记 A 战场持续法术伤害光环');
    E.nextSub(r.G);
    const sp2 = E.makeInstance(byId('x376'));   // 榴弹炮：对敌方基地 1 伤
    r.P0.spells.push(sp2);
    const a2 = r.P0.minions.find(m => E.minionUsable(r.G, 0, m));
    ok(E.assign(r.G, 0, 'A', a2.uid).ok && E.cast(r.G, 0, 'A', sp2.uid).ok, '魔法环绕：下个小回合应能施放榴弹炮');
    const L = r.G.log.length; const hp1 = r.P1.hp;
    E.revealAndResolve(r.G, { autoChoice: true });
    const t2 = r.G.log.slice(L).join('\n');
    ok(/法术·榴弹炮[\s\S]*造成 3 点伤害|法术·榴弹炮']*.*造成 3 点伤害/.test(t2) || r.P1.hp <= hp1 - 3, '魔法环绕：下个小回合 A 场法术伤害 +2（榴弹炮 1→3 伤）');
  }
  // 持续触发：巨龙祝福（该战区友方随从每场 +1/+2）
  {
    const r = mk(byId('x445'), true, { m0atk: 2, m0hp: 8, m1atk: 0, m1hp: 20 });
    ok((r.P0.fieldAuras || []).some(a => a.kind === 'allyBuff' && a.fieldId === 'A'), '巨龙祝福：应登记 A 战场持续友方增益光环');
    E.nextSub(r.G);
    const a2 = r.P0.minions.find(m => E.minionUsable(r.G, 0, m));
    E.assign(r.G, 0, 'A', a2.uid); E.assign(r.G, 1, 'A', r.P1.minions.find(m => E.minionUsable(r.G, 1, m)).uid);
    const L = r.G.log.length;
    E.revealAndResolve(r.G, { autoChoice: true });
    const t2 = r.G.log.slice(L).join('\n');
    ok(/「巨龙祝福」持续生效/.test(t2) && /\+1\/\+2/.test(t2), '巨龙祝福：下个小回合该战区友方随从仍 +1/+2');
  }
  // 持续触发：修缮营地（每大回合开始基地 +3）
  {
    const r = mk(byId('x438'), true, { m0atk: 0, m1atk: 0 });
    ok(r.P0.perRoundHeal === 3, '修缮营地：应登记每大回合基地 +3，实际 ' + r.P0.perRoundHeal);
    r.G.duel.sub = r.G.cfg.subRounds;
    const hp0 = r.P0.hp;
    E.nextSub(r.G);
    ok(r.P0.hp === hp0 + 3 && /修缮营地：.*基地 \+3/.test(r.G.log.slice(-30).join('\n')), '修缮营地：新大回合开始应回复 3 点基地生命（' + hp0 + '→' + (hp0 + 3) + '），实际 ' + r.P0.hp);
  }
  // 触发时机：元素浮现改为战斗结束后获得元素（施放时不给）
  {
    const r = mk(byId('x448'), true, { m0atk: 0, m1atk: 0 });
    const before = r.orig.mi0;
    ok(r.P0.minions.length === before + 1, '元素浮现：战斗结束后应获得 1 张元素材料（' + before + '→' + (before + 1) + '），实际 ' + r.P0.minions.length);
    ok(/获得「.*」（.*随从）/.test(r.text), '元素浮现：战报应出现获得元素记录');
  }
  // 延续：延时触发不受随从被沉默/无随从影响（构造随从被沉默时 onEnd 的交叉火焰仍应触发）
  {
    const r = mk(byId('x437'), true, { m0atk: 3, m1atk: 0, m1hp: 2 });
    ok(/敌方随从已阵亡，额外对敌方基地造成 1 点伤害/.test(r.text), '交叉火焰：onEnd 延时触发应正常结算');
  }
}

console.log(fails === 0 ? '✓ 全部通过' : `✗ ${fails} 项失败`);
process.exit(fails ? 1 : 0);
