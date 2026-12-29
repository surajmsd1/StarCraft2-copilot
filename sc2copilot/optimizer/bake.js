// node bake.js  -> baked.json: the example goals solved ahead of time with a larger search budget.
// Rerun after changing RULES or costs in engine.js.
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');
const E = require('./engine.js'), fs = require('fs'), path = require('path');
const LO = 10, HI = 66;
const LET = ['Drone', 'Overlord', 'Hatchery', 'Extractor', E.TRICK, 'Queen',
  ...Object.keys(E.D).filter((k) => !['Drone', 'Overlord', 'Hatchery', 'Extractor', 'Queen'].includes(k))];
const GOALS = [{ Roach: 4 }, { Roach: 8 }, { Zergling: 12 }, { Roach: 40 }, { Mutalisk: 6 }, { BroodLord: 1 }];
const key = (u) => Object.keys(u).sort().map((k) => k + u[k]).join(',');

if (isMainThread) {
  const out = {}; let left = GOALS.length;
  const jobs = GOALS.slice(), next = () => {
    const units = jobs.shift(); if (!units) return;
    new Worker(__filename, { workerData: units }).on('message', (m) => {
      out[key(units)] = m; console.log(key(units), 'done');
      if (!--left) fs.writeFileSync(path.join(__dirname, 'baked.json'), JSON.stringify(out)); next();
    });
  };
  for (let i = 0; i < Math.min(4, require('os').cpus().length); i++) next();
} else {
  const units = workerData, plans = {}, big = Object.values(units)[0] > 20, B = big ? 9000 : 20000;
  const take = (n, list) => { for (let k = n; k >= LO; k--) { const r = E.simulate(list, { units, drones: k }); if (plans[k] && plans[k].score <= r.score + 1e-9) { if (k < n) break; continue; } plans[k] = r; } };
  for (let pass = 0; pass < 4; pass++) for (let i = 0; i <= HI - LO; i++) {
    const n = pass % 2 ? LO + i : HI - i, warm = [0, 1, -1, 2, -2, 3, 5].map((q) => plans[n + q]).filter(Boolean).map((p) => p.list);
    const r = E.optimize({ units, drones: n }, { evals: B, seed: n * 31 + pass, warm }); if (r) take(n, r.list);
  }
  const o = {}; for (const n in plans) o[n] = plans[n].list.map((a) => String.fromCharCode(65 + LET.indexOf(a))).join('');
  parentPort.postMessage(o);
}
