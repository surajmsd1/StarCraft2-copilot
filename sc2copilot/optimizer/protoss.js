/* Protoss builds, played out by the same mining rules as the Zerg side. Same idea and output as terran.js.
 * Building times and mining were read from six Protoss players in patch 5.0.15 replays; unit times are standard values.
 */
(function (root) {
  'use strict';
  // cool: seconds a warp gate rests after warping this in
  const T = {
    Probe: { m: 50, s: 1, t: 12.1 }, Zealot: { m: 100, s: 2, t: 27.1, at: 'Gateway', cool: 20 },
    Stalker: { m: 125, g: 50, s: 2, t: 30, at: 'Gateway', cool: 23, req: 'CyberneticsCore' },
    Adept: { m: 100, g: 25, s: 2, t: 30, at: 'Gateway', cool: 20, req: 'CyberneticsCore' },
    DarkTemplar: { m: 125, g: 125, s: 2, t: 39.3, at: 'Gateway', cool: 32, req: 'DarkShrine' },
    Archon: { m: 100, g: 300, s: 4, t: 12.5, at: 'Gateway', cool: 64, req: 'TemplarArchives' }, // two templar, merged
    Oracle: { m: 150, g: 150, s: 3, t: 37.1, at: 'Stargate' }, VoidRay: { m: 250, g: 150, s: 4, t: 43, at: 'Stargate' },
    Immortal: { m: 275, g: 100, s: 4, t: 39.3, at: 'RoboticsFacility' },
    Pylon: { m: 100, t: 17.9, b: 1 }, Assimilator: { m: 75, t: 21.4, b: 1 }, Gateway: { m: 150, t: 46.4, b: 1, req: 'Pylon' },
    Nexus: { m: 400, t: 71.4, b: 1 }, CyberneticsCore: { m: 150, t: 35.7, b: 1, req: 'Gateway' }, Forge: { m: 150, t: 32.1, b: 1, req: 'Pylon' },
    Stargate: { m: 150, g: 150, t: 42.9, b: 1, req: 'CyberneticsCore' }, RoboticsFacility: { m: 150, g: 100, t: 46.4, b: 1, req: 'CyberneticsCore' },
    TwilightCouncil: { m: 150, g: 100, t: 35.7, b: 1, req: 'CyberneticsCore' }, DarkShrine: { m: 150, g: 150, t: 71.4, b: 1, req: 'TwilightCouncil' },
    TemplarArchives: { m: 150, g: 200, t: 35.7, b: 1, req: 'TwilightCouncil' }, ShieldBattery: { m: 100, t: 28.6, b: 1, req: 'CyberneticsCore' },
    WarpGate: { m: 50, g: 50, t: 100, up: 1, req: 'CyberneticsCore' }, Glaives: { m: 100, g: 100, t: 100, up: 1, req: 'TwilightCouncil' },
    Charge: { m: 100, g: 100, t: 100, up: 1, req: 'TwilightCouncil' },
  };
  const FIGHTERS = ['Zealot', 'Stalker', 'Adept', 'DarkTemplar', 'Archon', 'Oracle', 'VoidRay', 'Immortal'], UPS = ['Glaives', 'Charge', 'WarpGate'];

  /* order: 'Gateway' build one, 'Adept' make one, 'Adept*' keep making them, 'Adept!' stop, '@230' nothing more from the list before 3:50. Probes, pylons after the
   * first and chrono look after themselves; chrono goes to `chrono` units while one is being made, else to probes. */
  function play(build, until) {
    const R = root.SC2Engine ? root.SC2Engine.RULES : require('./engine.js').RULES, dt = 0.25, end = until || 520;
    let min = 50, gas = 0, probes = 12, used = 12, cap = 15, coming = 0, i = 0, refs = 0, away = 0;
    const bases = [{ free: 0, energy: 50, fast: 0 }], prod = { Gateway: [], Stargate: [], RoboticsFacility: [] };
    const have = {}, steps = [], curve = [], queue = [], loops = [], list = build.order;
    const later = (t, f) => { const q = { t, f }; queue.push(q); return q; }, add = (n) => { have[n] = (have[n] || 0) + 1; };
    const can = (d) => min >= d.m && gas >= (d.g || 0) && (!d.s || used + d.s <= cap) && (!d.req || have[d.req]);
    const pay = (d, t, a, auto, time) => { min -= d.m; gas -= d.g || 0; if (d.s) used += d.s; const s = { a, t, u: used - (d.s || 0), done: t + (time || d.t), auto }; steps.push(s); return s; };
    const make = (u, t, auto) => {
      const d = T[u], p = prod[d.at].find((q) => q.up <= t && q.busy <= t); if (!p || !can(d)) return false;
      const warp = d.at === 'Gateway' && have.WarpGate, s = pay(d, t, u, auto, warp ? 3.6 + (u === 'Archon' ? 9 : 0) : d.t);
      p.busy = t + (warp ? d.cool : d.t); p.job = { s, q: later(s.done, () => add(u)), fast: 0 }; return true;
    };
    const pylon = (t, auto) => { pay(T.Pylon, t, 'Pylon', auto); coming += 8; later(t + T.Pylon.t, () => { cap += 8; coming -= 8; add('Pylon'); }); };
    const step = (t) => {
      const s = list[i]; if (s[0] === '@') return t >= +s.slice(1);
      const d = T[s.replace(/[*!]$/, '')];
      if (s.endsWith('*')) { loops.push(s.slice(0, -1)); return true; }
      if (s.endsWith('!')) { const k = loops.indexOf(s.slice(0, -1)); if (k >= 0) loops.splice(k, 1); return true; }
      if (!d.b && !d.up) return make(s, t);
      if (!can(d)) return false;
      if (s === 'Pylon') { pylon(t); return true; }
      pay(d, t, s); if (d.b) { away++; later(t + 4, () => { away--; }); }
      if (prod[s]) prod[s].push({ up: t + d.t, busy: 0 });
      if (s === 'Nexus') coming += 15;
      later(t + d.t, () => { add(s); if (s === 'Assimilator') refs++; if (s === 'Nexus') { cap += 15; coming -= 15; bases.push({ free: t + d.t, energy: 50, fast: 0 }); } });
      return true;
    };
    for (let t = 0; t <= end + 1e-9; t += dt) {
      for (let k = 0; k < queue.length; k++) if (queue[k].t <= t + 1e-9) { queue[k].f(); queue.splice(k--, 1); }
      const work = probes - away, gasMen = Math.min(refs * 3, work), onMin = t < R.firstTrip ? 0 : work - gasMen, full = Math.min(onMin, 16 * bases.length);
      const rate = full * R.mine + Math.min(onMin - full, 8 * bases.length) * R.mineThird;
      min += rate * dt; gas += gasMen * R.gas * dt;
      if (Math.abs(t / 2 - Math.round(t / 2)) < 1e-6) curve.push({ t, m: min, g: gas, d: probes, u: used, c: cap, r: rate * 60 });
      for (const b of bases) { // chrono: half again as fast for 20 seconds, so ten seconds sooner
        b.energy = Math.min(200, b.energy + .7875 * dt); if (b.energy < 50) continue;
        const p = [].concat(prod.Stargate, prod.RoboticsFacility, prod.Gateway).find((q) => q.job && !q.job.fast && q.busy > t + 12 && (build.chrono || []).includes(q.job.s.a));
        if (p) { p.job.fast = 1; p.busy -= 10; if (p.job.s.done > t + 12) { p.job.s.done -= 10; p.job.q.t -= 10; } b.energy -= 50; }
        else if (!(build.chrono || []).length || t < 150) { b.fast = t + 20; b.energy -= 50; }
      }
      if (probes < (build.probes || 62)) for (const b of bases) if (b.free <= t && can(T.Probe)) { const q = T.Probe.t / (b.fast > t ? 1.5 : 1); pay(T.Probe, t, 'Probe', 1, q); b.free = t + q; later(t + q, () => { probes++; }); }
      const pace = 2 + bases.length * 2 + [].concat(prod.Gateway, prod.Stargate, prod.RoboticsFacility).filter((p) => p.up <= t + 18).length * 2;
      if (have.Pylon && used + pace > cap + coming && cap + coming < 200) { if (min >= 100) pylon(t, 1); else if (used + 2 >= cap + coming) continue; }
      // a building that is due comes before more units
      const due = list[i] && T[list[i]] && T[list[i]].b && (!T[list[i]].req || have[T[list[i]].req]) ? T[list[i]].m : 0;
      for (const u of loops) while ((!due || min >= due + T[u].m) && make(u, t, 1));
      while (i < list.length && step(t)) i++;
    }
    const count = (t, names) => { const o = {}; for (const s of steps) if (names.includes(s.a) && s.done <= t + 1e-6) o[s.a] = (o[s.a] || 0) + 1; return o; };
    const party = {}, at = count(build.leave || 0, FIGHTERS), lands = (build.leave || 0) + (build.cross || 0);
    for (const u in build.send) if (at[u]) party[u] = Math.min(at[u], build.send[u]);
    return { party, lands, partyUps: count(lands, ['Glaives', 'Charge']), steps, curve, army: (t) => count(t, FIGHTERS), stuck: list[i] };
  }

  const ST = 'https://lotv.spawningtool.com/build/', OPEN = ['Pylon', 'Gateway', 'Assimilator', 'CyberneticsCore', 'Nexus', 'Assimilator', 'Pylon'];
  const BUILDS = [
    { id: 'zealots', name: 'Two gateway zealots', order: ['Pylon', 'Gateway', 'Gateway', 'Zealot*', 'Pylon', '@165', 'CyberneticsCore', 'Assimilator', 'Nexus'], chrono: ['Zealot'], probes: 20, leave: 160, cross: 15, send: { Zealot: 6 },
      src: 'https://liquipedia.net/starcraft2/2_Gate_Rush_(vs._Zerg)', check: 'Modelled on a published rush that brings 3 to 7 zealots. The times are from the simulation, with the gateways hidden near you.',
      tell: 'No second nexus and no gas by 1:20, and maybe no gateway in the main at all.', next: 'A nexus far too late. If you lost few drones you are well ahead.', beat: 'Zealots are slow, so pull back to your queens and let them chase. Fight next to a spine, and never trickle in lings.',
      hold: [{ Queen: 2, SpineCrawler: 3 }, { Roach: 6 }, { Queen: 2, Zergling: 16 }] },
    { id: 'oracle', name: 'Early oracle', order: [...OPEN, 'Stargate', 'Adept', 'WarpGate', 'Oracle', 'Nexus', 'Oracle', 'Gateway'], chrono: ['Oracle'], leave: 220, cross: 20, send: { Oracle: 1, Adept: 1 },
      src: ST + '121574/', check: 'Published builds start the oracle at about 3:07 to 3:10.',
      tell: 'A stargate right after the cybernetics core, about 2:00 to 2:30.', next: 'A third nexus behind it, and often adepts or void rays.', beat: 'A queen in each mineral line, and a spore if you can spare it. Move drones away the moment the beam starts.',
      hold: [{ Queen: 3 }, { Queen: 2, SporeCrawler: 1 }] },
    { id: 'adepts', name: 'Glaive adepts', order: [...OPEN, 'TwilightCouncil', 'WarpGate', 'Glaives', 'Gateway', 'Gateway', 'Adept*', '@245', 'Nexus', 'Gateway'], leave: 285, cross: 15, send: { Adept: 8 },
      src: ST + '69408/', check: 'Published builds add waves of adepts from about 4:17 to 4:40.',
      tell: 'A twilight council with three gateways, and no stargate or robotics facility.', next: 'A third nexus and charge zealots behind it.', beat: 'Roaches and queens. Adepts kill zerglings and drones in two shots, so do not make more lings.',
      hold: [{ Queen: 2, Roach: 7 }, { Roach: 9 }, { Queen: 4, Roach: 5 }] },
    { id: 'dark', name: 'Dark templar', order: [...OPEN, 'TwilightCouncil', 'WarpGate', 'Stalker', 'Gateway', 'Stalker', 'Nexus', '@222', 'DarkShrine', 'Gateway', 'DarkTemplar', 'DarkTemplar', 'DarkTemplar'], leave: 308, cross: 8, send: { DarkTemplar: 3 },
      src: ST + '87943/', check: 'Published builds warp them in at about 5:10 to 5:16.',
      tell: 'A twilight council but no glaives, blink or charge being used, and a hidden building.', next: 'Archons, made from the same templar, and a third nexus.', beat: 'One spore in each mineral line by 5:00 and an overseer once you have a lair. Without either, nothing you have can hit them.',
      hold: [{ Queen: 7, SporeCrawler: 2 }, { Roach: 7, SporeCrawler: 2 }] },
    { id: 'void', name: 'Void rays', order: [...OPEN, 'Stargate', 'WarpGate', 'VoidRay', 'Nexus', 'Stargate', 'VoidRay*', 'ShieldBattery'], chrono: ['VoidRay'], leave: 330, cross: 25, send: { VoidRay: 4 },
      src: ST + '121574/', check: 'The opening follows a published stargate build. When the void rays arrive is only from the simulation.',
      tell: 'Two stargates, and a few shield batteries at home.', next: 'Carriers, if he is left alone.', beat: 'Queens first, then hydralisks. Roaches and zerglings cannot shoot up, so send those at his bases instead.',
      hold: [{ Queen: 7 }, { Queen: 5, SporeCrawler: 2 }, { Hydralisk: 8 }] },
    { id: 'charge', name: 'Charge zealots, immortals, archons', order: [...OPEN, 'TwilightCouncil', 'WarpGate', 'RoboticsFacility', 'Charge', 'Nexus', 'Immortal', 'Gateway', 'Gateway', 'Assimilator', 'Assimilator', 'TemplarArchives', 'Immortal', 'Archon', 'Archon', 'Gateway', 'Gateway', 'Zealot*', 'Immortal'], chrono: ['Immortal'], leave: 400, cross: 30, send: { Zealot: 12, Immortal: 3, Archon: 2 },
      src: ST + '94919/', check: 'A published build moves out at 7:00 with 3 immortals and 2 archons. Another has two archons at 5:58.',
      tell: 'A robotics facility, a twilight council and then four or more gateways, behind three bases.', next: 'The same army, bigger, with upgrades.', beat: 'Meet it in the open with everything at once, and have your lair tech and upgrades ready. Zerglings die in front of archons.',
      hold: [{ Queen: 4, Roach: 34 }, { Roach: 20, Hydralisk: 12 }] },
  ];
  const api = { T, FIGHTERS, UPS, BUILDS, play };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.SC2Protoss = api;
})(typeof self !== 'undefined' ? self : globalThis);
