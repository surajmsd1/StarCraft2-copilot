// node bake.js  -> baked.json: the example goals solved ahead of time with a larger search budget.
// Rerun after changing RULES or costs in engine.js. Takes several minutes on four cores.
// baked[goal] = { best: {drones: list}, one|pool|hatch|hatch2: {drones: list} }
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');
const E = require('./engine.js'), fs = require('fs'), path = require('path');
const LO = 10, HI = 66;
const LET = ['Drone', 'Overlord', 'Hatchery', 'Extractor', E.TRICK, 'Queen',
  ...Object.keys(E.D).filter((k) => !['Drone', 'Overlord', 'Hatchery', 'Extractor', 'Queen'].includes(k))];
const GOALS = [{ Roach: 4 }, { Roach: 8 }, { Zergling: 12 }, { Zergling: 12, ZerglingSpeed: 1 }, { Roach: 40 }, { Mutalisk: 6 }, { BroodLord: 1 }];
const key = (u) => Object.keys(u).sort().map((k) => k + u[k]).join(',');

if (isMainThread) {
  const out = {}; let left = 0;
  const jobs = GOALS.flatMap((units) => ['best', ...E.OPENERS].map((part) => ({ units, part })));
  jobs.sort((a, b) => (b.units.Roach || 0) - (a.units.Roach || 0)); left = jobs.length;
  const next = () => {
    const job = jobs.shift(); if (!job) return;
    new Worker(__filename, { workerData: job }).on('message', (m) => {
      const k = key(job.units); (out[k] = out[k] || {})[job.part] = m; console.log(k, job.part, 'done');
      if (!--left) fs.writeFileSync(path.join(__dirname, 'baked.json'), JSON.stringify(out)); next();
    });
  };
  for (let i = 0; i < Math.min(4, require('os').cpus().length); i++) next();
} else {
  const { units, part } = workerData, plans = {}, big = Object.values(units)[0] > 20, best = part === 'best';
  const B = (big ? 9000 : 20000) * (best ? 1 : 0.6), step = best ? 1 : 2;
  const take = (n, list) => { for (let k = n; k >= LO; k--) { const r = E.simulate(list, { units, drones: k }); if (plans[k] && plans[k].score <= r.score + 1e-9) { if (k < n) break; continue; } plans[k] = r; } };
  for (let pass = 0; pass < (best ? 4 : 3); pass++) for (let i = 0; i <= HI - LO; i += step) {
    const n = pass % 2 ? LO + i : HI - i, warm = [0, 1, -1, 2, -2, 3, 5].map((q) => plans[n + q]).filter(Boolean).map((p) => p.list);
    const r = E.optimize({ units, drones: n }, { evals: B, seed: n * 31 + pass, warm, opener: best ? undefined : part }); if (r) take(n, r.list);
  }
  const o = {}; for (const n in plans) if (best || (n - LO) % 2 === 0) o[n] = E.prune(plans[n].list, { units, drones: +n }).map((a) => String.fromCharCode(65 + LET.indexOf(a))).join('');
  parentPort.postMessage(o);
}
