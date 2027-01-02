/* Zerg attacks on you, as goals for the same engine that plans your own builds: the fastest way to that army.
 * The build orders are solved ahead of time by bake_foes.js and come in as `orders`. */
(function (root) {
  'use strict';
  const ST = 'https://lotv.spawningtool.com/build/';
  const BUILDS = [
    { id: 'pool12', name: '12 pool zerglings', goal: { units: { Zergling: 8 }, drones: 11 }, cross: 30,
      src: ST + '153110/', check: 'A published 12 pool sends eight zerglings. The times are the fastest the engine finds.',
      tell: 'A spawning pool already building before 0:25, or six to eight zerglings at 1:30.', next: 'A late hatchery, or banelings if he is all in.', beat: 'Your pool should be down by about 0:45. Pull drones beside your first lings and queen, and place one spine.',
      hold: [{ Zergling: 10 }, { Queen: 1, Zergling: 8 }] },
    { id: 'speed', name: 'Zergling speed flood', goal: { units: { Zergling: 20, ZerglingSpeed: 1 }, drones: 17 }, cross: 20,
      src: ST + '42852/', check: 'The times are the fastest the engine finds for 20 zerglings with speed.',
      tell: 'Gas before or right after the pool, and few drones.', next: 'Banelings, or drones behind the damage.', beat: 'Queens in your ramps and natural, and banelings or roaches behind them.',
      hold: [{ Queen: 2, Zergling: 12, Baneling: 4 }, { Queen: 2, Roach: 6 }, { Queen: 3, SpineCrawler: 3 }] },
    { id: 'bust', name: 'Baneling bust', goal: { units: { Zergling: 12, Baneling: 8 }, drones: 17 }, cross: 30,
      src: ST + '114979/', check: 'A published one base version has the baneling nest at 1:46 and the first banelings at 2:37.',
      tell: 'A baneling nest before 2:00 and no second queen.', next: 'If it fails he is far behind.', beat: 'Keep your lings spread and away from walls. Roaches shrug banelings off.',
      hold: [{ Roach: 7 }, { Queen: 3, Roach: 4 }, { Queen: 3, SpineCrawler: 3 }] },
    { id: 'roach', name: 'Roach rush', goal: { units: { Roach: 8 }, drones: 16 }, cross: 45,
      src: ST + '52590/', check: 'The times are the fastest the engine finds for 8 roaches with 16 drones.',
      tell: 'A roach warren before 1:45 and a single base or a very late one.', next: 'More roaches, then ravagers that break spines.', beat: 'Your own roaches, fought at home where yours arrive first, plus a spine and queens.',
      hold: [{ Queen: 2, Roach: 8 }, { Roach: 10 }] },
    { id: 'ravager', name: 'Roaches and ravagers', goal: { units: { Roach: 8, Ravager: 4 }, drones: 28 }, cross: 45,
      src: ST + '52590/', check: 'No published time was found for this one. The times are the fastest the engine finds.',
      tell: 'Two or three gases early, a roach warren by 2:30 and two bases.', next: 'Lair, and more roaches with speed.', beat: 'Step out of the red circles on the ground, then fight. Roaches and queens hold it, zerglings around the sides help.',
      hold: [{ Queen: 3, Roach: 12 }, { Roach: 16 }] },
    { id: 'muta', name: 'Fast mutalisks', goal: { units: { Mutalisk: 6 }, drones: 34 }, cross: 25,
      src: ST + '52590/', check: 'No published time was found for this one. The times are the fastest the engine finds.',
      tell: 'A lair by 2:40 and then no roach warren or hydralisk den.', next: 'More mutalisks for as long as they do damage.', beat: 'A spore and a queen in each mineral line. Then attack: mutalisks cannot hold a roach army at home.',
      hold: [{ Queen: 4, SporeCrawler: 2 }, { Queen: 6 }, { Hydralisk: 7 }] },
  ];
  const WORKER = { Drone: 1, Overlord: 1 }, FIGHTERS = ['Zergling', 'Baneling', 'Roach', 'Ravager', 'Mutalisk', 'Queen', 'Hydralisk'];
  /** Same output as the Terran and Protoss play(): steps, curve, army(t), party, lands. */
  function play(build, E, order) {
    const r = E.simulate(order, { units: { ...build.goal.units }, drones: build.goal.drones }, true), D = E.D;
    const steps = r.steps.map((s) => ({ a: s.a, t: s.t, u: s.u, done: s.t + (D[s.a] ? D[s.a].t : 0), auto: WORKER[s.a] }));
    const army = (t) => { const o = {}; for (const s of steps) if (s.done <= t + .01 && FIGHTERS.includes(s.a)) { o[s.a] = (o[s.a] || 0) + (D[s.a].n || 1); const from = D[s.a].from; if (o[from]) o[from]--; } for (const u in o) if (!o[u]) delete o[u]; return o; };
    const party = {}, partyUps = {}; for (const u in build.goal.units) (E.UPGRADES.includes(u) ? partyUps : party)[u] = build.goal.units[u];
    return { steps, curve: r.curve, army, party, partyUps, lands: Math.round(r.T + build.cross) };
  }
  const api = { BUILDS, FIGHTERS, play };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.SC2ZergFoe = api;
})(typeof self !== 'undefined' ? self : globalThis);
