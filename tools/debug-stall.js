const fs = require('fs'), path = require('path');
const ROOT = 'E:/projects/output/wow-tribes';
const WEB = path.join(ROOT, 'web');
global.window = {
  CARDS: JSON.parse(fs.readFileSync(path.join(WEB, 'data/cards.json'), 'utf8')),
  RACES: JSON.parse(fs.readFileSync(path.join(WEB, 'data/races.json'), 'utf8')),
  TOWERS: require(path.join(ROOT, 'data/src/towers.js')),
  EVENTS: JSON.parse(fs.readFileSync(path.join(WEB, 'data/events.json'), 'utf8')),
};
global.localStorage = { getItem: () => null, setItem: () => { } };
require(path.join(WEB, 'js/engine.js'));
const E = window.Engine;
const races = window.RACES.filter(r => r.id !== 'neutral').map(r => r.id);

let unfinished = 0;
for (let k = 0; k < 20; k++) {
  const G = E.newGame({ playerCount: 4, minMinions: 10, allowEmpty: true });
  for (let i = 0; i < 4; i++) E.setRace(G, i, races[(i + k) % races.length]);
  E.startAdventure(G);
  while (G.phase === 'adventure') { const ev = E.currentEvent(G); G.players.forEach(p => E.choose(G, p.id, 0)); E.revealEvent(G); E.nextEvent(G); }
  G.players.forEach(p => { let g = 0; while (p.gold >= E.drawCost(G, p) && g++ < 40) E.draw(G, p.id, ['minion', 'minion', 'neutral', 'equip', 'spell'][g % 5]); });
  E.startDuel(G);
  let guard = 0, empty = 0, total = 0, wins = 0;
  while (G.phase === 'duel' && guard++ < 120) {
    const d = G.duel;
    for (const f of d.fields) for (const pid of f.players) {
      const p = G.players[pid]; if (!p.alive) continue;
      const used = new Set();
      Object.values(d.picks).forEach(o => { if (o[pid] && o[pid].minion) used.add(o[pid].minion); });
      const m = p.minions.find(x => E.minionUsable(G, pid, x) && !used.has(x.uid));
      if (m) E.assign(G, pid, f.id, m.uid); else empty++;
      total++;
    }
    E.revealAndResolve(G);
    if (d.results) d.results.forEach(r => { if (r.winner != null) wins++; });
    if (G.phase === 'duel') E.nextSub(G);
  }
  if (G.phase !== 'over') unfinished++;
  console.log(`#${k} 结束=${G.phase === 'over'} 回合=${G.duel.round} 空场=${empty}/${total} 胜场=${wins} hp=${G.players.map(p => p.hp + (p.alive ? '' : 'x')).join(',')} 随从=${G.players.map(p => p.minions.length).join(',')}`);
}
console.log('未结束', unfinished, '/20');
