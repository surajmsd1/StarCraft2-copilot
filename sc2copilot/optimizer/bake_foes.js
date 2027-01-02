// node bake_foes.js -> foes.json: { orders: the Zerg attacks' build orders, holds: for every enemy build and every army
// that holds it, the most drones you can have by the time it lands, with the build order }.
// Rerun after changing any of the .js data here. About four minutes on four cores.
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');
const E = require('./engine.js'), F = require('./fight.js'), Z = require('./zergfoe.js'), fs = require('fs'), path = require('path');
const X = { Terran: require('./terran.js'), Protoss: require('./protoss.js') };
const LET = ['Drone', 'Overlord', 'Hatchery', 'Extractor', E.TRICK, 'Queen', ...Object.keys(E.D).filter((k) => !['Drone', 'Overlord', 'Hatchery', 'Extractor', 'Queen'].includes(k))];
const pack = (list) => list.map((a) => String.fromCharCode(65 + LET.indexOf(a))).join('');
if (isMainThread) {
  const out = { orders: {}, holds: {} };
  const run = (jobs, done) => { let left = jobs.length; const next = () => { const j = jobs.shift(); if (!j) return; new Worker(__filename, { workerData: j }).on('message', (m) => { m.job = j; take(m); if (!--left) done(); next(); }); }; for (let i = 0; i < Math.min(4, require('os').cpus().length); i++) next(); };
  const take = ({ job: j, order, hold }) => {
    if (order) { out.orders[j.id] = order; return; }
    (out.holds[j.id] = out.holds[j.id] || [])[j.k] = hold; console.log(j.id, JSON.stringify(j.units), hold ? `${hold.n} drones, ready ${hold.T} of ${hold.lands}, wins ${hold.odds}` : 'NOT IN TIME');
  };
  run(Z.BUILDS.map((b) => ({ id: b.id, goal: b.goal })), () => {
    const jobs = []; for (const race of ['Terran', 'Protoss', 'Zerg']) for (const b of (X[race] || Z).BUILDS) { const p = X[race] ? X[race].play(b) : Z.play(b, E, unpack(out.orders[b.id])); b.hold.forEach((units, k) => jobs.push({ id: b.id, k, units, party: p.party, ups: p.partyUps, lands: p.lands })); }
    run(jobs, () => fs.writeFileSync(path.join(__dirname, 'foes.json'), JSON.stringify(out)));
  });
} else if (workerData.goal) {
  let best = null; for (const seed of [1, 2, 3]) { const r = E.optimize({ ...workerData.goal }, { evals: 30000, seed, warm: best ? [best.list] : [] }); if (!best || r.score < best.score) best = r; }
  parentPort.postMessage({ order: pack(best.list) });
} else {
  const { units, party, ups, lands } = workerData; let best = null, warm = [], lo = 10, hi = 66; const size = Object.values(units).reduce((a, n) => a + n, 0);
  while (lo <= hi) {
    const n = (lo + hi) >> 1, r = E.optimize({ units, drones: n }, { evals: size > 20 ? 9000 : 15000, seed: n, warm }); if (r) warm = [r.list, ...warm].slice(0, 4);
    if (r && r.T <= lands) { best = { n: Math.min(66, Math.max(n, r.drones)), T: Math.round(r.T), list: r.list }; lo = best.n + 1; } else hi = n - 1;
  }
  const o = F.odds(units, party, ups);
  parentPort.postMessage({ hold: best && { units, n: best.n, T: best.T, lands, odds: [o.wins, o.n, Math.round(o.share * 100)], list: pack(best.list) } });
}
function unpack(s) { return [...s].map((c) => LET[c.charCodeAt(0) - 65]); }
