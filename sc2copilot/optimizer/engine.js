/* Zerg build simulator + optimizer. No dependencies; runs in a page, a Web Worker, or Node.
 *
 * simulate(genome, goal)  plays a list of actions in order, each as early as it can happen.
 * optimize(goal, opts)    searches for the action list that reaches the goal soonest.
 *
 * goal = { units: {Roach: 4}, drones: 16 }  -> "4 roaches finished AND 16 drones alive"
 * Times are real seconds, i.e. what the in-game clock shows.
 */
(function (root) {
  'use strict';

  // Patch 5.0.17. Everything patch-specific is in this block.
  const RULES = {
    patch: '5.0.17',
    start: { minerals: 50, drones: 12, larva: 3, cap: 14 },
    // Measured from replays: ~56 minerals/min per drone up to 2 per patch.
    mine: 0.935, mineThird: 0.33, gas: 0.905,
    firstTrip: 3.6,          // seconds before a new drone's income starts to show
    larvaEvery: 10.71, larvaMax: 3,
    injectLarva: 3, injectTime: 29, injectEvery: 31.75,
    hatchSupply: 6, overlordSupply: 8,
    trickRefund: 19,         // cancelled extractor returns 19 of 25
  };

  // m minerals, g gas, s supply, t build seconds, req finished tech, from: what it is made from
  // ok: cost and time were read out of real 5.0.17 replay data (others are standard values)
  const D = {
    Drone: { m: 50, s: 1, t: 12.1, from: 'larva', ok: 1 },
    Overlord: { m: 100, s: 0, t: 17.9, from: 'larva', ok: 1 },
    Zergling: { m: 50, s: 1, t: 17.1, from: 'larva', req: ['SpawningPool'], n: 2, ok: 1 },
    Roach: { m: 75, g: 25, s: 2, t: 19.3, from: 'larva', req: ['RoachWarren'], ok: 1 },
    Hydralisk: { m: 100, g: 50, s: 2, t: 23.6, from: 'larva', req: ['HydraliskDen'] },
    Mutalisk: { m: 100, g: 100, s: 2, t: 23.6, from: 'larva', req: ['Spire'] },
    Corruptor: { m: 150, g: 100, s: 2, t: 28.6, from: 'larva', req: ['Spire'] },
    Infestor: { m: 100, g: 150, s: 2, t: 35.7, from: 'larva', req: ['InfestationPit'] },
    SwarmHost: { m: 100, g: 75, s: 3, t: 28.6, from: 'larva', req: ['InfestationPit'] },
    Viper: { m: 100, g: 200, s: 3, t: 28.6, from: 'larva', req: ['Hive'] },
    Ultralisk: { m: 275, g: 200, s: 6, t: 39.3, from: 'larva', req: ['UltraliskCavern'] },
    Queen: { m: 175, s: 2, t: 35.7, from: 'hatch', req: ['SpawningPool'], ok: 1 },
    Baneling: { m: 25, g: 25, s: 0, t: 14.3, from: 'Zergling', req: ['BanelingNest'] },
    Ravager: { m: 25, g: 75, s: 1, t: 8.6, from: 'Roach', req: ['RoachWarren'], ok: 1 },
    Lurker: { m: 50, g: 100, s: 1, t: 17.9, from: 'Hydralisk', req: ['LurkerDen'] },
    BroodLord: { m: 150, g: 150, s: 2, t: 24.3, from: 'Corruptor', req: ['GreaterSpire'] },

    // walk: seconds of mining the builder loses getting there
    Hatchery: { m: 275, t: 71.4, from: 'drone', walk: 10, ok: 1 },
    Extractor: { m: 25, t: 21.4, from: 'drone', walk: 1, ok: 1 },
    SpawningPool: { m: 200, t: 46.4, from: 'drone', walk: 2, ok: 1 },
    RoachWarren: { m: 150, t: 39.3, from: 'drone', walk: 2, req: ['SpawningPool'], ok: 1 },
    BanelingNest: { m: 100, g: 50, t: 42.9, from: 'drone', walk: 2, req: ['SpawningPool'] },
    HydraliskDen: { m: 100, g: 100, t: 28.6, from: 'drone', walk: 2, req: ['Lair'] },
    LurkerDen: { m: 100, g: 150, t: 57.1, from: 'drone', walk: 2, req: ['HydraliskDen'] },
    Spire: { m: 150, g: 150, t: 66, from: 'drone', walk: 2, req: ['Lair'], ok: 1 },
    InfestationPit: { m: 100, g: 100, t: 35.7, from: 'drone', walk: 2, req: ['Lair'] },
    UltraliskCavern: { m: 200, g: 200, t: 46.4, from: 'drone', walk: 2, req: ['Hive'] },
    Lair: { m: 150, g: 100, t: 57.1, from: 'hatch', req: ['SpawningPool'], ok: 1 },
    Hive: { m: 200, g: 150, t: 71.4, from: 'hatch', req: ['Lair', 'InfestationPit'] },
    GreaterSpire: { m: 100, g: 150, t: 71.4, from: 'tech', req: ['Spire', 'Hive'] },
    EvolutionChamber: { m: 75, t: 25, from: 'drone', walk: 2, ok: 1 },

    // Upgrades. `at` is the building that is busy meanwhile.
    ZerglingSpeed: { m: 100, g: 100, t: 78.6, from: 'research', at: 'SpawningPool', req: ['SpawningPool'], ok: 1 },
    BanelingSpeed: { m: 100, g: 100, t: 78.6, from: 'research', at: 'BanelingNest', req: ['BanelingNest', 'Lair'] },
    RoachSpeed: { m: 100, g: 100, t: 78.6, from: 'research', at: 'RoachWarren', req: ['RoachWarren', 'Lair'], ok: 1 },
    HydraSpeed: { m: 100, g: 100, t: 64.3, from: 'research', at: 'HydraliskDen', req: ['HydraliskDen'], ok: 1 },
    Melee1: { m: 100, g: 100, t: 114.3, from: 'research', at: 'EvolutionChamber', req: ['EvolutionChamber'] },
    Missile1: { m: 100, g: 100, t: 114.3, from: 'research', at: 'EvolutionChamber', req: ['EvolutionChamber'], ok: 1 },
    Burrow: { m: 100, g: 100, t: 71.4, from: 'hatch', req: ['SpawningPool'] },
    SpineCrawler: { m: 100, t: 35.7, from: 'drone', walk: 4, req: ['SpawningPool'] },
    SporeCrawler: { m: 75, t: 21.4, from: 'drone', walk: 2, req: ['SpawningPool'] },
  };
  const UPGRADES = ['ZerglingSpeed', 'BanelingSpeed', 'RoachSpeed', 'HydraSpeed', 'Melee1', 'Missile1', 'Burrow'];
  const TRICK = 'ExtractorTrick';
  const UNITS = ['Zergling', 'Baneling', 'Roach', 'Ravager', 'Hydralisk', 'Lurker', 'Mutalisk', 'Corruptor',
    'BroodLord', 'Infestor', 'SwarmHost', 'Viper', 'Ultralisk', 'Queen', 'SpineCrawler', 'SporeCrawler'];
  const TECH = new Set(['SpawningPool', 'RoachWarren', 'BanelingNest', 'HydraliskDen', 'LurkerDen', 'Spire',
    'InfestationPit', 'UltraliskCavern', 'Lair', 'Hive', 'GreaterSpire', 'EvolutionChamber', ...UPGRADES]);
  const MAX_T = 1500;

  /** Goal units plus everything they morph from, as production counts. */
  function production(goal) {
    const need = {};
    const add = (u, k) => {
      const d = D[u];
      need[u] = (need[u] || 0) + k;
      if (D[d.from]) add(d.from, k);
    };
    for (const u in goal.units) if (goal.units[u] > 0) add(u, UPGRADES.includes(u) ? 1 : goal.units[u]);
    if (need.Zergling) need.Zergling = Math.ceil(need.Zergling / 2); // made in pairs
    return need;
  }

  function simulate(genome, goal, record) {
    const R = RULES, need = goal.need || (goal.need = production(goal));
    const list = genome.slice();
    let t = 0, min = R.start.minerals, gas = 0;
    let mining = 0, onGas = 0, slots = 0, drones = R.start.drones;
    let used = R.start.drones, cap = R.start.cap, capSoon = 0, bases = 1, hatchStarted = 1;
    let extractors = 0, extractorsDone = 0, broken = false;
    const started = {}, done = {}, made = {}, soon = {}, have = {};
    const hatches = [{ larva: R.start.larva, timer: 0, busy: 0, queen: 0 }];
    const lab = {}; // building -> when its current research ends
    let idleQueens = 0, rateM = 0, rateG = 0, larvaTotal = R.start.larva;
    const steps = [], curve = [], chores = [];
    const ev = []; // sorted by time, soonest last

    const push = (time, kind, x) => {
      let i = ev.length;
      while (i > 0 && ev[i - 1].t < time) i--;
      ev.splice(i, 0, { t: time, k: kind, x });
    };
    const rates = () => {
      const full = Math.min(mining, 16 * bases);
      rateM = full * R.mine + Math.min(mining - full, 8 * bases) * R.mineThird;
      rateG = onGas * R.gas;
    };
    const wait = (to) => {
      if (record) while (curve.length * 2 <= to) {
        const at = curve.length * 2, q = Math.max(0, at - t);
        curve.push({ t: at, m: min + rateM * q, g: gas + rateG * q, d: drones, u: used, c: cap, l: larvaTotal,
          r: rateM * 60 });
      }
      const dt = to - t;
      if (dt > 0) { min += rateM * dt; gas += rateG * dt; t = to; }
    };
    const larvaTimer = (h) => {
      if (!h.timer && h.larva < R.larvaMax) { h.timer = 1; push(t + R.larvaEvery, 'larva', h); }
    };
    const seatQueens = (delay) => {
      for (const h of hatches) if (idleQueens && !h.queen) { h.queen = 1; idleQueens--; push(t + delay, 'cast', h); }
    };
    // Gas still to be spent from action i on: once banked, drones go back to minerals.
    let gasLeft = 0;
    for (const a of list) if (D[a] && D[a].g) gasLeft += D[a].g;
    const setGas = () => {
      const want = gas + 1e-6 < gasLeft ? Math.min(slots, onGas + mining) : 0;
      if (want !== onGas) {
        if (record && want < onGas && !steps.offGas) steps.offGas = t;
        if (record && want > onGas + 1) chores.push({ a: 'gas', t, n: want - onGas });
        mining += onGas - want; onGas = want; rates();
      }
    };
    const fire = () => {
      const e = ev.pop(), x = e.x; wait(e.t);
      switch (e.k) {
        case 'mine': mining += x; rates(); break;
        case 'larva':
          x.timer = 0;
          if (x.larva < R.larvaMax) { x.larva++; larvaTotal++; larvaTimer(x); }
          break;
        case 'cast': if (record) chores.push({ a: 'inject', t, n: 1 }); push(t + R.injectTime, 'inject', x); push(t + R.injectEvery, 'cast', x); break;
        case 'inject': x.larva += R.injectLarva; larvaTotal += R.injectLarva; break;
        default: // something finished
          soon[e.k]--; done[e.k] = (done[e.k] || 0) + 1;
          if (e.k === 'Drone') { drones++; push(t + R.firstTrip, 'mine', 1); }
          else if (e.k === 'Overlord') { cap += R.overlordSupply; capSoon -= R.overlordSupply; }
          else if (e.k === 'Hatchery') {
            bases++; cap += R.hatchSupply; capSoon -= R.hatchSupply;
            const h = { larva: 1, timer: 0, busy: 0, queen: 0 };
            hatches.push(h); larvaTotal++; larvaTimer(h); seatQueens(8); rates();
          } else if (e.k === 'Extractor') { extractorsDone++; slots += 3; }
          else {
            have[e.k] = (have[e.k] || 0) + (D[e.k].n || 1);
            if (e.k === 'Queen') { idleQueens++; seatQueens(2); }
          }
      }
    };

    push(R.firstTrip, 'mine', R.start.drones);
    let guard = 0, lastGoal = 0;

    for (let i = 0; i <= list.length; i++) {
      if (i === list.length) { // top up whatever the goal still lacks
        let extra = null;
        for (const u in need) if ((made[u] || 0) < need[u]) { extra = u; break; }
        // make morph sources before the morphs themselves
        while (extra && D[D[extra].from] && (made[D[extra].from] || 0) < need[D[extra].from]) extra = D[extra].from;
        if (!extra && drones + (soon.Drone || 0) < goal.drones) extra = 'Drone';
        if (!extra) break;
        list.push(extra); gasLeft += D[extra].g || 0;
      }
      if (++guard > 900) { broken = true; break; }
      const a = list[i];
      const insert = (b) => { list.splice(i, 0, b); gasLeft += D[b].g || 0; i--; };
      const drop = () => { list.splice(i, 1); gasLeft -= (D[a] && D[a].g) || 0; i--; };

      if (a === TRICK && used < cap) { drop(); continue; }
      const d = a === TRICK ? { m: 75, from: 'larva', s: 0 } : D[a];

      // --- things that can never happen as written: fix the list ---
      if (TECH.has(a) && started[a]) { drop(); continue; }
      if (d.req) {
        const miss = d.req.find((q) => !started[q]);
        if (miss) { insert(miss); continue; }
      }
      if (d.g && !extractors) { insert('Extractor'); continue; }
      if (a === 'Extractor' && extractors >= 2 * hatchStarted) { drop(); continue; }
      if (a === 'Hatchery' && hatchStarted >= 6) { drop(); continue; }
      if (d.s && used + d.s > 200) { broken = true; break; }
      if (d.s && a !== TRICK && used + d.s > cap + capSoon) { insert('Overlord'); continue; }
      if (D[d.from] && !(have[d.from] || soon[d.from])) { insert(d.from); continue; }
      if (d.from === 'drone' && drones + (soon.Drone || 0) < 2) { insert('Drone'); continue; }

      // --- wait until it can happen ---
      let ok = false;
      while (t < MAX_T) {
        setGas();
        let h = null, free = true;
        if (d.from === 'larva') {
          for (const q of hatches) if (q.larva > 0 && (!h || q.larva > h.larva)) h = q;
          free = !!h;
        } else if (d.from === 'hatch') {
          for (const q of hatches) if (q.busy <= t + 1e-9 && (!h || (q.queen < h.queen))) h = q;
          free = !!h;
        } else if (d.from === 'drone') free = mining + onGas > 0;
        else if (D[d.from]) free = have[d.from] > 0;
        else if (d.at) free = !(lab[d.at] > t + 1e-9);
        if (free && d.req) for (const q of d.req) if (!done[q]) { free = false; break; }
        if (free && d.s && a !== TRICK && used + d.s > cap) free = false;
        if (free && a === 'Extractor' && extractors >= 2 * bases) free = false;
        const next = ev.length ? ev[ev.length - 1].t : Infinity;
        if (free) {
          const dm = d.m - min, dg = (d.g || 0) - gas;
          const w = Math.max(dm > 1e-6 ? dm / rateM : 0, dg > 1e-6 ? dg / rateG : 0);
          if (t + w <= next) {
            wait(t + w);
            const step = record && { a, t, u: used, c: cap, m: min, g: gas };
            if (record) steps.push(step);
            min -= d.m; if (d.g) { gas -= d.g; gasLeft -= d.g; }
            if (d.from === 'larva') { h.larva--; larvaTotal--; larvaTimer(h); }
            if (a === TRICK) {
              min += R.trickRefund - 3; used++;
              soon.Drone = (soon.Drone || 0) + 1; push(t + D.Drone.t, 'Drone');
            } else {
              started[a] = (started[a] || 0) + 1; soon[a] = (soon[a] || 0) + 1; made[a] = (made[a] || 0) + 1;
              if (d.s) used += d.s;
              if (d.from === 'hatch') h.busy = t + d.t;
              if (d.at) lab[d.at] = t + d.t;
              if (d.from === 'drone') {
                drones--; used--; min -= d.walk * R.mine;
                if (mining > 0) mining--; else onGas--;
                rates();
              }
              if (D[d.from]) have[d.from]--;
              if (a === 'Overlord') capSoon += R.overlordSupply;
              if (a === 'Hatchery') { hatchStarted++; capSoon += R.hatchSupply; }
              if (a === 'Extractor') extractors++;
              push(t + d.t, a);
              if (need[a]) lastGoal = Math.max(lastGoal, t + d.t);
            }
            ok = true; break;
          }
          // stop at the moment enough gas is banked, so drones leave gas on time
        }
        let to = next;
        if (rateG > 0 && gas < gasLeft) to = Math.min(to, t + (gasLeft - gas) / rateG + 1e-6);
        if (to === Infinity) break;
        if (to < next) wait(to); else fire();
      }
      if (!ok) { broken = true; break; }
    }

    if (broken) return { T: Infinity, score: Infinity, list };
    // run the clock on until every goal unit is out and enough drones are alive
    while ((t < lastGoal - 1e-6 || drones < goal.drones) && ev.length && t < MAX_T) {
      setGas();
      const next = ev[ev.length - 1].t;
      if (next > lastGoal && drones >= goal.drones) { wait(lastGoal); break; }
      fire();
    }
    const T = Math.max(t, lastGoal);
    let clutter = 0;
    for (const a of list) if (a === 'Overlord' || a === TRICK || (D[a].from === 'drone')) clutter++;
    for (const u in made) if (need[u] && made[u] > need[u]) clutter += 3 * (made[u] - need[u]);
    // Time decides. Between near-equal times prefer more drones, then fewer throwaway steps.
    const score = T - 0.06 * Math.min(drones - goal.drones, 30) + 0.02 * clutter;
    const out = { T, score, list, drones, bases, hatcheries: hatchStarted, supply: used, cap, extractors };
    if (record) {
      wait(T); curve.push({ t: T, m: min, g: gas, d: drones, u: used, c: cap, l: larvaTotal, r: rateM * 60 }); out.steps = steps; out.curve = curve; out.offGas = steps.offGas || null; out.chores = chores.filter((c) => c.t < T - 1);
      out.queens = made.Queen || 0; out.have = have; out.mineralRate = rateM * 60;
    }
    return out;
  }

  // ---------- search ----------

  function rng(seed) {
    let s = seed >>> 0 || 1;
    return () => { s = (s + 0x6D2B79F5) >>> 0; let x = Math.imul(s ^ (s >>> 15), 1 | s);
      x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
  }

  /** Whole-plan starting points: how many bases/gas/queens, how many drones before units. */
  function seeds(goal, rand, count) {
    const need = goal.need, out = [], units = [], tech = [];
    const addTech = (x) => { for (const q of D[x].req || []) if (!tech.includes(q)) { addTech(q); tech.push(q); } };
    let size = 0, gasNeed = 0;
    for (const u in need) { addTech(u); size += need[u]; gasNeed += (D[u].g || 0) * need[u]; }
    const order = Object.keys(need).sort((a, b) => (D[D[a].from] ? 1 : 0) - (D[D[b].from] ? 1 : 0));
    for (const u of order) for (let k = 0; k < need[u]; k++) units.push(u);
    const pick = (n) => Math.floor(rand() * n);
    const maxBases = goal.drones > 50 || size > 24 ? 4 : goal.drones > 18 || size > 8 ? 3 : 2;
    for (let n = 0; n < count; n++) {
      const bases = pick(maxBases), queens = pick(maxBases + 1);
      const gases = Math.max(gasNeed ? 1 : 0, pick(Math.min(8, 2 + Math.ceil(gasNeed / 400)) + 1));
      const peak = Math.max(12, goal.drones - 4 + pick(12) + (rand() < 0.5 ? pick(Math.min(40, size + 6)) : 0));
      const econ = [];
      for (let k = 12; k < peak + bases + gases + tech.length; k++) econ.push('Drone');
      const put = (a, at) => econ.splice(Math.max(0, Math.min(econ.length, at)), 0, a);
      const poolAt = pick(8);
      for (let b = 0; b < bases; b++) put('Hatchery', 2 + pick(6) + b * (4 + pick(8)));
      let at = poolAt;
      for (const q of tech) { put(q, at); at += 1 + pick(q === 'SpawningPool' ? Math.max(2, econ.length - at) : 6); }
      for (let g = 0; g < gases; g++) put('Extractor', poolAt - 2 + pick(4) + g * (1 + pick(9)));
      for (let q = 0; q < queens; q++) put('Queen', poolAt + 4 + pick(10) + q * 3);
      if (rand() < 0.6) put('Overlord', 1 + pick(3));
      out.push(econ.concat(units));
    }
    return out;
  }

  function mutate(g, rand, econ) {
    const n = g.length, out = g.slice(), pick = (k) => Math.floor(rand() * k), r = rand();
    if (!n || r < 0.24) out.splice(pick(n + 1), 0, econ[pick(econ.length)]);
    else if (r < 0.42) out.splice(pick(n), 1);
    else if (r < 0.70) { // move one step, usually not far
      const i = pick(n), [x] = out.splice(i, 1);
      const j = rand() < 0.7 ? i + pick(9) - 4 : pick(n);
      out.splice(Math.max(0, Math.min(out.length, j)), 0, x);
    } else if (r < 0.80) { // move a block
      const i = pick(n), len = 1 + pick(6), b = out.splice(i, len);
      out.splice(pick(out.length + 1), 0, ...b);
    } else if (r < 0.90) out[pick(n)] = econ[pick(econ.length)];
    else if (r < 0.96) { // a run of drones
      out.splice(pick(n + 1), 0, ...Array(1 + pick(5)).fill('Drone'));
    } else { const i = pick(n); out.splice(i, 1 + pick(4)); }
    return out;
  }

  // ---------- openers ----------
  const OPENERS = ['one', 'pool', 'hatch', 'hatch2'];
  /** Which opener a list of actions is: what comes first, the pool or expanding. */
  function opener(list) {
    const pool = list.indexOf('SpawningPool'); let before = 0, all = 0;
    list.forEach((a, i) => { if (a === 'Hatchery') { all++; if (pool < 0 || i < pool) before++; } });
    return !all ? 'one' : !before ? 'pool' : before === 1 ? 'hatch' : 'hatch2';
  }
  /** Rewrite a list so it starts with the given opener. */
  function coerce(list, want, rand) {
    const pick = (n) => Math.floor(rand() * n), extra = Math.max(1, list.filter((a) => a === 'Hatchery').length);
    const out = list.filter((a) => a !== 'Hatchery' && a !== 'SpawningPool');
    const pool = 1 + pick(8), first = want === 'one' ? [] : want === 'pool' ? [] : want === 'hatch' ? ['Hatchery'] : ['Hatchery', 'Hatchery'];
    let at = pool; for (const h of first) { out.splice(at, 0, h); at += 1 + pick(5); }
    out.splice(at, 0, 'SpawningPool');
    if (want === 'pool' || want === 'hatch') for (let k = first.length; k < extra; k++) { at += 1 + pick(6); out.splice(at, 0, 'Hatchery'); }
    return out;
  }

  /** Take out every step that does not make the goal any sooner (a Queen that hatches too late, say). */
  function prune(list, goal) {
    let cur = simulate(list, goal);
    const keep = opener(cur.list), need = goal.need || production(goal);
    for (let i = cur.list.length - 1; i >= 0; i--) {
      const a = cur.list[i];
      if (a === 'Drone' || need[a] || !['Queen', 'Hatchery', 'Overlord', 'Extractor', TRICK].includes(a)) continue;
      const r = simulate(cur.list.filter((_, k) => k !== i), goal);
      if (r.T <= cur.T + 0.01 && r.list.length < cur.list.length && (a !== 'Hatchery' || opener(r.list) === keep)) cur = r;
    }
    return cur.list;
  }

  /** opts: evals (budget), seed, warm (genomes to start from), opener (only consider this one) */
  function optimize(goal, opts = {}) {
    goal = { units: { ...goal.units }, drones: goal.drones | 0 };
    goal.need = production(goal);
    const rand = rng(opts.seed || 7), budget = opts.evals || 20000;
    const econ = ['Drone', 'Drone', 'Drone', 'Drone', 'Overlord', 'Overlord', TRICK, 'Hatchery', 'Queen'];
    if (Object.keys(goal.need).some((u) => D[u].g || (D[u].req || []).some((q) => q !== 'SpawningPool')))
      econ.push('Extractor', 'Extractor');
    const only = opts.opener, fits = (r) => r.T < Infinity && (!only || opener(r.list) === only);
    let first = (opts.warm || []).concat(seeds(goal, rand, Math.round(budget * 0.12)));
    if (only) first = first.concat(first.slice(0, 400).map((g) => coerce(g, only, rand)));
    const pool = first.map((g) => simulate(g, goal)).filter(fits).sort((a, b) => a.score - b.score);
    if (!pool.length) return null;
    let best = pool[0];
    // distinct starting points, so different base counts all get a real chance
    const starts = [], seen = new Set();
    for (const p of pool) {
      const key = p.hatcheries + '/' + p.extractors;
      if (!seen.has(key)) { seen.add(key); starts.push(p); if (starts.length === 5) break; }
    }
    const run = (from, evals, hot) => {
      let cur = from, top = from;
      for (let k = 0; k < evals; k++) {
        const temp = hot * Math.pow(0.012, k / evals);
        let g = mutate(cur.list, rand, econ);
        if (rand() < 0.3) g = mutate(g, rand, econ);
        const r = simulate(g, goal);
        if (only && !fits(r)) continue;
        if (r.score <= cur.score || rand() < Math.exp((cur.score - r.score) / temp)) {
          cur = r; if (r.score < top.score) top = r;
        }
      }
      return top;
    };
    const each = Math.round(budget * 0.45 / starts.length);
    const tops = starts.map((s) => run(s, each, 5)).sort((a, b) => a.score - b.score);
    if (tops[0].score < best.score) best = tops[0];
    const last = run(best, Math.round(budget * 0.43), 2.5);
    if (last.score < best.score) best = last;
    const full = simulate(prune(best.list, goal), goal, true);
    full.goal = { units: goal.units, drones: goal.drones };
    return full;
  }

  const api = { RULES, D, UNITS, UPGRADES, OPENERS, TECH, TRICK, production, simulate, opener, prune, optimize };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.SC2Engine = api;
})(typeof self !== 'undefined' ? self : globalThis);
