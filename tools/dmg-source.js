// tools/dmg-source.js —— 统计基地伤害来源构成
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..'), WEB = path.join(ROOT, 'web');
global.window = {
  CARDS: JSON.parse(fs.readFileSync(path.join(WEB, 'data/cards.json'), 'utf8')),
  RACES: JSON.parse(fs.readFileSync(path.join(WEB, 'data/races.json'), 'utf8')),
  TOWERS: require(path.join(ROOT, 'data/src/towers.js')),
  EVENTS: JSON.parse(fs.readFileSync(path.join(WEB, 'data/events.json'), 'utf8')),
};
global.localStorage = { getItem: () => null, setItem: () => {} };
require(path.join(WEB, 'js/engine.js'));
const E = window.Engine;
const races = window.RACES.filter(r => r.id !== 'neutral').map(r => r.id);
const tally = { 随从自杀: 0, 战吼攻城: 0, 亡语献祭: 0, 法术攻城: 0 };
let wins = 0, draws = 0, rounds = [], hits = 0;
for (let k = 0; k < 40; k++) {
  const G = E.newGame({ playerCount: 3, minMinions: 10, allowEmpty: true });
  for (let i = 0; i < 3; i++) E.setRace(G, i, races[(i + k) % races.length]);
  E.startAdventure(G);
  while (G.phase === 'adventure') {
    const ev = E.currentEvent(G);
    G.players.forEach(p => E.choose(G, p.id, Math.floor(Math.random() * ev.options.length)));
    E.revealEvent(G); E.nextEvent(G);
  }
  G.players.forEach(p => {
    let g = 0; const pools = ['minion', 'minion', 'neutral', 'equip', 'spell'];
    while (p.gold >= E.drawCost(G, p) && g++ < 40) E.draw(G, p.id, pools[g % pools.length]);
    p.equips.slice().forEach(e => { const m = p.minions.find(x => x.equips.length < 2); if (m) E.equip(G, p.id, e.uid, m.uid); });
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
    const before = G.log.length;
    E.revealAndResolve(G);
    const lines = G.log.slice(before);
    for (let i = 0; i < lines.length; i++) {
      const L = lines[i];
      const m2 = L.match(/基地 -(\d+)/);
      if (!m2) continue;
      const n = +m2[1]; hits++;
      const prev = lines[i - 1] || '';
      const next = lines[i + 1] || '';
      if (/获胜，攻击基地/.test(L) || /获胜，攻击基地/.test(next)) tally['随从自杀'] += n;
      else if (/施放|法术/.test(prev) || /法术/.test(L)) tally['法术攻城'] += n;
      else if (/阵亡|亡语/.test(prev) || /亡语/.test(L)) tally['亡语献祭'] += n;
      else tally['战吼攻城'] += n;
    }
    if (lines.some(l => /平局，无人攻击基地/.test(l))) draws++;
    G.duel.results.forEach(r => { if (r.winner !== null) wins++; });
    if (G.phase === 'duel') E.nextSub(G);
  }
  rounds.push(G.duel.round);
}
const total = Object.values(tally).reduce((a, b) => a + b, 0) || 1;
console.log('40 局 3 人 · 平均大回合', (rounds.reduce((a, b) => a + b, 0) / rounds.length).toFixed(2));
console.log('胜场', wins, '平局场次', draws, '基地受击次数', hits);
Object.entries(tally).forEach(([k, v]) => console.log('  ' + k.padEnd(8) + String(v).padStart(5) + '  ' + (v / total * 100).toFixed(1) + '%'));
