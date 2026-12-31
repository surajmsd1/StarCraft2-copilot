/* Terran builds, played out by the same mining rules as the Zerg side. Runs in a page or in Node.
 *
 * play(build) -> {steps, curve, army(t), has(t)}: what that Terran has at every moment, if nothing goes wrong.
 * Build times of buildings, and mining, were read from eight Terran players in patch 5.0.15 replays.
 * Patch 5.0.17 went back to those values. Unit and upgrade times are standard values.
 */
(function (root) {
  'use strict';
  // m minerals, g gas, s supply, t seconds, at: made in
  const T = {
    SCV: { m: 50, s: 1, t: 12.1, at: 'Base' }, Marine: { m: 50, s: 1, t: 17.9, at: 'Barracks' },
    Reaper: { m: 50, g: 50, s: 1, t: 32.1, at: 'Barracks' }, Hellion: { m: 100, s: 2, t: 21.4, at: 'Factory' },
    Hellbat: { m: 100, s: 2, t: 21.4, at: 'Factory', req: 'Armory' }, SiegeTank: { m: 150, g: 125, s: 3, t: 32.1, at: 'Factory' },
    Medivac: { m: 100, g: 100, s: 2, t: 30, at: 'Starport' }, Banshee: { m: 150, g: 100, s: 3, t: 42.9, at: 'Starport' },
    Battlecruiser: { m: 400, g: 300, s: 6, t: 64.3, at: 'Starport', req: 'FusionCore' },
    Depot: { m: 100, t: 21.4, b: 1 }, Refinery: { m: 75, t: 21.4, b: 1 }, Barracks: { m: 150, t: 46.4, b: 1, req: 'Depot' },
    CommandCenter: { m: 400, t: 71.4, b: 1 }, Factory: { m: 150, g: 100, t: 42.9, b: 1, req: 'Barracks' },
    Starport: { m: 150, g: 100, t: 35.7, b: 1, req: 'Factory' }, Armory: { m: 150, g: 100, t: 46.4, b: 1, req: 'Factory' },
    FusionCore: { m: 150, g: 150, t: 46.4, b: 1, req: 'Starport' }, Bunker: { m: 100, t: 28.6, b: 1, req: 'Barracks' },
    EngineeringBay: { m: 125, t: 25, b: 1 },
    Orbital: { m: 150, t: 25, at: 'Base', req: 'Barracks' },
    Reactor: { m: 50, g: 50, t: 35.7 }, TechLab: { m: 50, g: 25, t: 17.9 },
    Stim: { m: 100, g: 100, t: 100, lab: 1 }, Cloak: { m: 100, g: 100, t: 78.6, lab: 1 },
  };
  const FIGHTERS = ['Marine', 'Reaper', 'Hellion', 'Hellbat', 'SiegeTank', 'Medivac', 'Banshee', 'Battlecruiser'];
  const NEEDS_LAB = { SiegeTank: 1, Banshee: 1, Battlecruiser: 1 };

  /* An order is a list of steps, each done as soon as it can be paid for:
   *   'Barracks'            a building               'Reactor:Factory' built by any idle producer, used by the Factory
   *   'Reaper'              one unit                 'Marine*'         from now on, never stop making these
   *   'Marine!'             stop making these
   * SCVs, MULEs and supply depots after the first look after themselves. */
  function play(build, until) {
    const R = root.SC2Engine ? root.SC2Engine.RULES : require('./engine.js').RULES, dt = 0.25, end = until || 480;
    let min = 50, gas = 0, scv = 12, busy = 0, used = 12, cap = 15, coming = 0, i = 0, refs = 0, gasMen = 0;
    const bases = [{ free: 0, orbital: 0, mule: 0 }], prod = { Barracks: [], Factory: [], Starport: [] };
    const spare = { Barracks: [], Factory: [], Starport: [] }; // add-ons waiting for a building that is still going up
    const have = {}, steps = [], curve = [], queue = [], loops = [], mules = [], list = build.order;
    const later = (t, f) => queue.push({ t, f }), add = (n, k = 1) => { have[n] = (have[n] || 0) + k; };
    const pay = (d, t, a, free) => { min -= d.m; gas -= d.g || 0; if (d.s) used += d.s; steps.push({ a, t, u: used - (d.s || 0), done: t + d.t, auto: free }); };
    const can = (d) => min >= d.m && gas >= (d.g || 0) && (!d.s || used + d.s <= cap);
    const slot = (u, t) => { // a producer with room for this unit
      const ps = prod[T[u].at].filter((p) => p.up <= t && p.line.filter((x) => x > t).length < (p.add === 'Reactor' ? 2 : 1));
      return ps.find((p) => NEEDS_LAB[u] ? p.add === 'TechLab' : p.add === 'Reactor') || (NEEDS_LAB[u] ? null : ps.find((p) => !p.add) || ps[0]);
    };
    const make = (u, t, auto) => { const p = slot(u, t); if (!p || !can(T[u]) || (T[u].req && !have[T[u].req])) return false;
      pay(T[u], t, u, auto); p.line = p.line.filter((x) => x > t).concat(t + T[u].t); later(t + T[u].t, () => add(u)); return true; };
    const depot = (t, auto) => { pay(T.Depot, t, 'Depot', auto); busy++; coming += 8; later(t + T.Depot.t, () => { cap += 8; coming -= 8; busy--; add('Depot'); }); };
    const step = (t) => { // try to do list[i]; true when done
      const s = list[i]; let m;
      if (s.endsWith('*')) { loops.push(s.slice(0, -1)); return true; }
      if (s.endsWith('!')) { const k = loops.indexOf(s.slice(0, -1)); if (k >= 0) loops.splice(k, 1); return true; }
      if ((m = /^(Reactor|TechLab):(\w+)$/.exec(s))) {
        const own = prod[m[2]].filter((p) => !p.add && !p.wait), to = own[own.length - 1] || { up: Infinity, line: [], none: 1 }; if (!can(T[m[1]])) return false;
        // built by the target itself, or by the building it will swap places with
        const by = to.up <= t && !to.line.some((x) => x > t) ? to : [].concat(prod.Barracks, prod.Factory).find((p) => p !== to && p.up <= t && !p.add && !p.line.some((x) => x > t));
        if (!by) return false;
        pay(T[m[1]], t, m[1] + ':' + m[2]); const e = t + T[m[1]].t; by.line = [e]; to.wait = 1; later(e, () => { const p = to.none ? prod[m[2]].find((q) => !q.add) : to; if (p) { p.add = m[1]; p.wait = 0; } else spare[m[2]].push(m[1]); add(m[1] + ':' + m[2]); }); return true;
      }
      const d = T[s]; if (d.req && !have[d.req]) return false;
      if (s === 'Depot') { if (!can(d)) return false; depot(t); return true; }
      if (s === 'Orbital') { const b = bases.find((q) => !q.orbital && q.free <= t); if (!b || !can(d)) return false;
        pay(d, t, s); b.orbital = 1; b.free = t + d.t; later(t + d.t, () => { add(s); b.mule = t + d.t; b.live = 1; }); return true; }
      if (d.lab) { const p = prod[s === 'Cloak' ? 'Starport' : 'Barracks'].find((q) => q.up <= t && q.add === 'TechLab' && !q.lab); if (!p || !can(d)) return false; pay(d, t, s); p.lab = 1; later(t + d.t, () => add(s)); return true; }
      if (d.b) {
        if (!can(d) || scv - busy < 3) return false;
        pay(d, t, s); busy++;
        const p = prod[s] && { up: t + d.t, line: [], add: spare[s].shift() }; if (p) prod[s].push(p);
        later(t + d.t, () => { busy--; add(s); if (s === 'Refinery') refs++; if (s === 'CommandCenter') { cap += 15; coming -= 15; bases.push({ free: t + d.t, orbital: 0 }); } });
        if (s === 'CommandCenter') coming += 15; return true;
      }
      return make(s, t);
    };
    for (let t = 0; t <= end + 1e-9; t += dt) {
      for (let k = 0; k < queue.length; k++) if (queue[k].t <= t + 1e-9) { queue[k].f(); queue.splice(k--, 1); }
      const work = Math.max(0, scv - busy); gasMen = Math.min(refs * 3, work);
      const onMin = t < R.firstTrip ? 0 : work - gasMen, full = Math.min(onMin, 16 * bases.length);
      for (const b of bases) if (b.live && b.mule <= t) { mules.push(t + 64); b.mule = t + 64; }
      const muleRate = mules.filter((x) => x > t).length * 225 / 64;
      const rate = full * R.mine + Math.min(onMin - full, 8 * bases.length) * R.mineThird + muleRate;
      min += rate * dt; gas += gasMen * R.gas * dt;
      if (Math.abs(t / 2 - Math.round(t / 2)) < 1e-6) curve.push({ t, m: min, g: gas, d: scv, u: used, c: cap, r: rate * 60 });
      const next = list[i];
      if (scv < (build.scvs || 60)) for (const b of bases) if (b.free <= t && can(T.SCV) && !(next === 'Orbital' && have.Barracks && !b.orbital)) { pay(T.SCV, t, 'SCV', 1); b.free = t + T.SCV.t; later(t + T.SCV.t, () => { scv++; }); }
      // after the first depot, keep far enough ahead of the supply being used
      const pace = 2 + bases.length * 2 + [].concat(prod.Barracks, prod.Factory, prod.Starport).filter((p) => p.up <= t + 20).reduce((a, p) => a + (p.add === 'Reactor' ? 4 : 2), 0);
      if (have.Depot && used + pace > cap + coming && cap + coming < 200) { if (min >= 100) depot(t, 1); else if (used + 2 >= cap + coming) continue; }
      for (const u of loops) while (make(u, t, 1));
      while (i < list.length && step(t)) i++;
    }
    const count = (t, names) => { const o = {}; for (const s of steps) if (names.includes(s.a) && s.done <= t + 1e-6) o[s.a] = (o[s.a] || 0) + 1; return o; };
    const BUILDINGS = ['CommandCenter', 'Barracks', 'Factory', 'Starport', 'Armory', 'FusionCore', 'EngineeringBay', 'Bunker', 'Refinery'];
    // what a scout would see: buildings show from the moment they are started
    const has = (t) => { const o = {}; for (const s of steps) if (s.t <= t && (BUILDINGS.includes(s.a) || /:/.test(s.a))) o[s.a] = (o[s.a] || 0) + 1; o.CommandCenter = (o.CommandCenter || 0) + 1; return o; };
    // the attacking party: what is finished when it sets off, and which upgrades are done when it lands
    const party = {}, at = count(build.leave || 0, FIGHTERS); for (const u in build.turn || {}) { at[build.turn[u]] = (at[build.turn[u]] || 0) + (at[u] || 0); delete at[u]; }
    for (const u in build.send) if (at[u]) party[u] = Math.min(at[u], build.send[u]);
    const lands = (build.leave || 0) + (build.cross || 0);
    return { party, lands, partyUps: count(lands, ['Stim', 'Cloak']), steps, curve, army: (t) => count(t, FIGHTERS), ups: (t) => count(t, ['Stim', 'Cloak']), has, stuck: list[i] };
  }

  const ST = 'https://lotv.spawningtool.com/build/', OPEN = ['Depot', 'Barracks', 'Refinery'];
  /* leave: seconds on the clock when the attack sets off, cross: rough seconds to reach you.
   * send: the most of each unit that goes along. check: what the linked guide says, to compare with. */
  const BUILDS = [
    { id: 'proxy', name: 'Two barracks reapers', order: [...OPEN, 'Barracks', 'Refinery', 'Reaper*', 'Orbital', 'Bunker', 'Factory', 'CommandCenter'], leave: 180, cross: 20, send: { Reaper: 9 },
      src: 'https://icy-veins.com/sc2/tvz-build-order-marus-200-000-proxy-2-rax-terran-vs-zerg', check: 'Modelled on a published two barracks reaper opening. It gives no exact times, so these are from the simulation.',
      tell: 'No command center by 2:00, two gases, and a barracks missing from the main because it is hidden near you.', next: 'A factory and a late base follow. If the reapers killed nothing, you are well ahead.', beat: 'Queens on time and zerglings that stay home. Do not send lings after reapers one by one.',
      hold: [{ Queen: 2, Zergling: 6 }, { Queen: 2, SpineCrawler: 1 }, { Roach: 3 }] },
    { id: 'hellion', name: 'Hellions, three bases', order: [...OPEN, 'Reaper', 'Orbital', 'CommandCenter', 'Factory', 'Reactor:Factory', 'Hellion*', 'CommandCenter', 'Orbital', 'Starport'], leave: 222, cross: 25, send: { Hellion: 6, Reaper: 1 },
      src: ST + '58271/', check: 'A published build runs four hellions past you around 4:00 to 4:30.',
      tell: 'Reactor being built early, a third command center by about 2:40, no second barracks.', next: 'It is greedy: the hellions keep you busy while a third base goes up. Expect banshees or two more barracks next.', beat: 'Block your ramps with queens and stand near the drones. Hellions that keep running beat slow zerglings, so do not chase them. Then take your own third base.',
      hold: [{ Queen: 3 }, { Queen: 2, SpineCrawler: 1 }, { Roach: 4 }] },
    { id: 'banshee', name: 'Hellions into cloaked banshees', order: [...OPEN, 'Reaper', 'Orbital', 'CommandCenter', 'Factory', 'Reactor:Factory', 'Refinery', 'CommandCenter', 'Hellion', 'Hellion', 'Starport', 'TechLab:Starport', 'Hellion', 'Hellion', 'Orbital', 'Banshee*', 'Cloak', 'Marine*'], leave: 320, cross: 25, send: { Hellion: 4, Banshee: 2 },
      src: 'https://spawningtool.com/90060/', check: 'A 2026 guide has the third base at 2:37, starport 2:58, banshee 3:41 and cloak started 3:58.',
      tell: 'Second gas by about 2:20 and a tech lab on the starport.', next: 'It turns into tanks or marines behind three bases, so the banshees must pay for themselves.', beat: 'One spore in each mineral line before cloak finishes, queens beside them. Without a spore or overseer nothing you have can shoot a cloaked banshee.',
      hold: [{ Queen: 5, SporeCrawler: 2 }, { Queen: 3, Roach: 6, SporeCrawler: 2 }] },
    { id: 'drop', name: '2-1-1 medivac drop', order: [...OPEN, 'Reaper', 'Orbital', 'CommandCenter', 'Reactor:Barracks', 'Factory', 'Barracks', 'Marine*', 'Refinery', 'TechLab:Barracks', 'Starport', 'Stim', 'Reactor:Starport', 'Orbital', 'Medivac', 'Medivac'], leave: 295, cross: 20, send: { Marine: 16, Medivac: 2 },
      src: ST + '193844/', check: 'Published builds have 2 medivacs and 16 marines at 4:45 to 4:55, landing at about 5:00 to 5:15.',
      tell: 'Reactor on the barracks right after the reaper, a second barracks, then factory and starport. No third command center.', next: 'More marines keep coming, then a third base and two more barracks with upgrades.', beat: 'Overlords at the edges to see the medivacs coming, banelings or roaches waiting where they land, queens to shoot the medivacs.',
      hold: [{ Queen: 3, Zergling: 12, Baneling: 6 }, { Queen: 2, Roach: 8 }, { Zergling: 16, Baneling: 10, ZerglingSpeed: 1 }] },
    { id: 'hellbat', name: 'Hellbat and marine push', order: [...OPEN, 'Reaper', 'Orbital', 'CommandCenter', 'Refinery', 'Factory', 'Reactor:Factory', 'Hellion', 'Hellion', 'Starport', 'Hellion', 'Hellion', 'Marine*', 'Armory', 'Medivac', 'Orbital', 'Hellbat*', 'Medivac'], leave: 270, cross: 40, send: { Hellbat: 8, Marine: 8, Medivac: 1 }, turn: { Hellion: 'Hellbat' },
      src: ST + '37315/', check: 'A published build has the armory at 3:36 and sets off at about 4:00 with 4 hellbats and a medivac of marines, then keeps sending more.',
      tell: 'An armory before a third command center.', next: 'It keeps sending units while it works. If it fails he is behind on workers.', beat: 'Roaches and queens, fought near a spine. Zerglings burn before they reach hellbats, at any number.',
      hold: [{ Queen: 2, Roach: 10 }, { Roach: 12 }, { Queen: 4, Roach: 6, SpineCrawler: 1 }] },
    { id: 'bc', name: 'Battlecruiser rush', order: [...OPEN, 'Reaper', 'Orbital', 'CommandCenter', 'Refinery', 'Factory', 'Starport', 'Hellion', 'Hellion', 'FusionCore', 'TechLab:Starport', 'Battlecruiser*', 'Orbital', 'Marine*'], leave: 320, cross: 5, send: { Battlecruiser: 1 },
      src: ST + '127594/', check: 'Published builds have the fusion core at 3:22 to 3:33 and start the battlecruiser at 4:09 to 4:21.',
      tell: 'A fusion core next to a starport with a tech lab, and very few units outside.', next: 'More battlecruisers, one about every minute, then mech or marines.', beat: 'Queens in both mineral lines and spores. He has little at home, so roaches at his front door hurt more than chasing the ship.',
      hold: [{ Queen: 5 }, { Queen: 4, SporeCrawler: 2 }, { Queen: 4, Roach: 6 }] },
  ];
  const api = { T, FIGHTERS, BUILDS, ST, play };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.SC2Terran = api;
})(typeof self !== 'undefined' ? self : globalThis);
