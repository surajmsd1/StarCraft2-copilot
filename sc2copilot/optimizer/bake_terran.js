// node bake_terran.js -> terran.json: for every Terran build and every army that holds it (terran.js), the most
// drones you can have by the time it lands, with the build order. Rerun after changing any of the .js data. A few minutes.
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');
const E = require('./engine.js'), X = require('./terran.js'), F = require('./fight.js'), fs = require('fs'), path = require('path');
const LET = ['Drone', 'Overlord', 'Hatchery', 'Extractor', E.TRICK, 'Queen', ...Object.keys(E.D).filter((k) => !['Drone', 'Overlord', 'Hatchery', 'Extractor', 'Queen'].includes(k))];
if (isMainThread) {
  const out = {}, jobs = X.BUILDS.flatMap((b, i) => b.hold.map((units, k) => ({ i, k, units }))); let left = jobs.length;
  const next = () => { const j = jobs.shift(); if (!j) return; new Worker(__filename, { workerData: j }).on('message', (m) => {
    const id = X.BUILDS[j.i].id; (out[id] = out[id] || [])[j.k] = m; console.log(id, JSON.stringify(j.units), m && m.n, m && m.T, JSON.stringify(m && m.odds));
    if (!--left) fs.writeFileSync(path.join(__dirname, 'terran.json'), JSON.stringify(out)); next(); }); };
  for (let i = 0; i < Math.min(4, require('os').cpus().length); i++) next();
} else {
  const { units } = workerData, p = X.play(X.BUILDS[workerData.i]); let best = null, warm = [], lo = 10, hi = 66;
  while (lo <= hi) {
    const n = (lo + hi) >> 1, r = E.optimize({ units, drones: n }, { evals: 16000, seed: n, warm }); if (r) warm = [r.list, ...warm].slice(0, 4);
    if (r && r.T <= p.lands) { best = { n: r.drones > n ? Math.min(66, r.drones) : n, T: Math.round(r.T), list: r.list }; lo = best.n + 1; } else hi = n - 1;
  }
  const o = F.odds(units, p.party, p.partyUps);
  parentPort.postMessage(best && { units, n: best.n, T: best.T, odds: [o.wins, o.n, Math.round(o.share * 100)], list: best.list.map((a) => String.fromCharCode(65 + LET.indexOf(a))).join('') });
}
