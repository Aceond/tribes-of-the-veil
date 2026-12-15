// tools/balance-sim.js —— 批量模拟，统计对局长度分布
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..');
const WEB = path.join(ROOT, 'web');
global.window = {
  CARDS: JSON.parse(fs.readFileSync(path.join(WEB, 'data/cards.json'), 'utf8')),
  RACES: JSON.parse(fs.readFileSync(path.join(WEB, 'data/races.json'), 'utf8')),
  TOWERS: require(path.join(ROOT, 'data/src/towers.js')),
  EVENTS: JSON.parse(fs.readFileSync(path.join(WEB, 'data/events.json'), 'utf8')),
  EVENT_GROUPS: require(path.join(WEB, 'data/groups.json')),
};
global.localStorage = { getItem: () => null, setItem: () => { } };
require(path.join(WEB, 'js/engine.js'));
const E = window.Engine;
const races = window.RACES.filter(r => r.id !== 'neutral').map(r => r.id);

function sim(n, cfg, prepDraw) {
  const rounds = [];
  let none = 0;
  for (let k = 0; k < n; k++) {
    const G = E.newGame(Object.assign({ playerCount: 3, minMinions: 10, allowEmpty: true }, cfg));
    for (let i = 0; i < G.cfg.playerCount; i++) E.setRace(G, i, races[(i + k) % races.length]);
    E.startAdventure(G);
    while (G.phase === 'adventure') {
      G.players.forEach(p => {
        const choices = E.currentEvent(G, p.id).options.map((o, i) => o.locked ? -1 : i).filter(i => i >= 0);
        E.choose(G, p.id, choices[Math.floor(Math.random() * choices.length)]);
      });
      E.revealEvent(G); E.nextEvent(G);
    }
    G.players.forEach(p => {
      let g = 0;
      const pools = prepDraw || ['minion', 'minion', 'neutral', 'equip', 'spell'];
      while (p.gold >= E.drawCost(G, p) && g++ < 40) E.draw(G, p.id, pools[g % pools.length]);
      p.equips.slice().forEach(e => { const m = p.minions.find(x => x.equips.length < 1); if (m) E.equip(G, p.id, e.uid, m.uid); });
      // 有钱就把没升过的随从升级（每名随从只升一次）
      for (let k = 0; k < 3; k++) {
        const cand = p.minions.filter(m => E.upgradeCost(m) !== null && p.gold >= E.upgradeCost(m));
        if (!cand.length) break;
        const best = cand.sort((a, b) => (b.rarity === 'mythic' || b.rarity === 'legend' ? 1 : 0) - (a.rarity === 'mythic' || a.rarity === 'legend' ? 1 : 0))[0];
        E.upgrade(G, p.id, best.uid);
      }
    });
    E.startDuel(G);
    let guard = 0;
    while (G.phase === 'duel' && guard++ < 120) {
      const d = G.duel;
      for (const f of d.fields) for (const pid of f.players) {
        const p = G.players[pid]; if (!p.alive) continue;
        const used = new Set();
        Object.values(d.picks).forEach(o => { if (o[pid] && o[pid].minion) used.add(o[pid].minion); });
        const m = p.minions.find(x => E.minionUsable(G, pid, x) && !used.has(x.uid));
        if (m) E.assign(G, pid, f.id, m.uid);
        const sp = p.spells.find(s => !Object.values(d.picks).some(o => o[pid] && o[pid].spell === s.uid));
        if (sp && Math.random() < 0.4) E.cast(G, pid, f.id, sp.uid);
      }
      E.revealAndResolve(G);
      if (G.phase === 'duel') E.nextSub(G);
    }
    if (G.phase !== 'over') none++;
    rounds.push(G.duel.round);
  }
  rounds.sort((a, b) => a - b);
  const avg = rounds.reduce((s, v) => s + v, 0) / rounds.length;
  return { avg: avg.toFixed(1), min: rounds[0], p25: rounds[Math.floor(n * .25)], med: rounds[Math.floor(n * .5)], p75: rounds[Math.floor(n * .75)], max: rounds[n - 1], none };
}

const N = 60;
const CASES = [
  ['3人 默认', { playerCount: 3 }, null],
  ['4人 默认', { playerCount: 4 }, null],
  ['2人 三线', { playerCount: 2, twoPlayerThreeLanes: true }, null],
  ['3人 严格冷却+18随从', { playerCount: 3, cooldownMode: 'strict', minMinions: 18 }, null],
  ['3人 纯随从备战', { playerCount: 3 }, ['minion']],
];
// 决胜期档位扫描
const SWEEP = process.argv[2] === 'sweep';
if (SWEEP) {
  for (const sf of [4, 5, 6, 7, 8]) {
    for (const [label, cfg, prep] of CASES) {
      const r = sim(40, Object.assign({ suddenFrom: sf }, cfg), prep);
      console.log(`决胜第${sf}回合 ${label.padEnd(18)} 平均 ${r.avg} | 中位 ${r.med} | P75 ${r.p75} | 最长 ${r.max}${r.none ? ' | 未结束 ' + r.none : ''}`);
    }
    console.log('');
  }
} else {
  for (const [label, cfg, prep] of CASES) {
    const r = sim(N, cfg, prep);
    console.log(`${label.padEnd(20)} 平均 ${r.avg} 回合 | 最短 ${r.min} | P25 ${r.p25} | 中位 ${r.med} | P75 ${r.p75} | 最长 ${r.max}${r.none ? ' | 未结束 ' + r.none : ''}`);
  }
}
