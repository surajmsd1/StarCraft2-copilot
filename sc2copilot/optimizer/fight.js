/* A rough fight: both armies walk at each other, shoot the nearest thing they can, no retreating and no spells.
 * fight(zerg, terran, opts) -> {won, zerg: {left, value}, terran: {left, value}, time, frames}
 * Unit stats are standard Legacy of the Void values and were not checked against a replay.
 */
(function (root) {
  'use strict';
  // hp, ar armor, L light, A armored, air; ground attack g:[damage, seconds between shots, range], bonus L/A, times; same for a: against air
  // sp speed, r size, splash: radius around the target (line: along the shot), v: minerals + gas
  const U = {
    Zergling: { hp: 35, L: 1, sp: 4.13, r: .38, v: 25, g: [5, .497, .1] },
    Baneling: { hp: 30, sp: 3.5, r: .38, v: 50, g: [16, 0, .25], bL: 19, boom: 2.2 },
    Roach: { hp: 145, ar: 1, A: 1, sp: 3.15, r: .63, v: 100, g: [16, 1.43, 4] },
    Ravager: { hp: 120, sp: 3.85, r: .63, v: 200, g: [16, 1.14, 6] },
    Queen: { hp: 175, ar: 1, sp: 1.31, creep: 2.67, r: .88, v: 175, g: [4, .71, 5], n: 2, a: [9, .71, 7] },
    Hydralisk: { hp: 90, L: 1, sp: 3.15, r: .63, v: 150, g: [12, .59, 5], a: [12, .59, 5] },
    Mutalisk: { hp: 120, L: 1, air: 1, sp: 5.6, r: .5, v: 200, g: [9, 1.09, 3], a: [9, 1.09, 3] },
    SpineCrawler: { hp: 300, ar: 1, A: 1, sp: 0, r: .88, v: 150, g: [25, 1.32, 7], bA: 5 },
    SporeCrawler: { hp: 400, ar: 1, A: 1, sp: 0, r: .88, v: 125, a: [20, .61, 7] },
    Marine: { hp: 45, L: 1, bio: 1, sp: 3.15, r: .38, v: 50, g: [6, .61, 5], a: [6, .61, 5] },
    Reaper: { hp: 60, L: 1, bio: 1, sp: 5.25, r: .38, v: 100, g: [4, .79, 5], n: 2 },
    Hellion: { hp: 90, L: 1, sp: 5.95, r: .63, v: 100, g: [8, 1.79, 5], bL: 6, line: 5 },
    Hellbat: { hp: 135, L: 1, bio: 1, sp: 3.15, r: .63, v: 100, g: [18, 1.43, 2], line: 2 },
    SiegeTank: { hp: 175, ar: 1, A: 1, sp: 3.15, r: .88, v: 275, g: [15, .74, 7], bA: 10 },
    Medivac: { hp: 150, ar: 1, A: 1, air: 1, sp: 3.5, r: .75, v: 200, heal: 12.6 },
    Banshee: { hp: 140, L: 1, air: 1, sp: 3.85, r: .75, v: 250, g: [12, .89, 6], n: 2 },
    Zealot: { hp: 150, ar: 1, L: 1, sp: 3.15, r: .5, v: 100, g: [8, .86, .1], n: 2 },
    Stalker: { hp: 160, ar: 1, A: 1, sp: 4.13, r: .63, v: 175, g: [13, 1.34, 6], a: [13, 1.34, 6], bA: 5 },
    Adept: { hp: 140, ar: 1, L: 1, sp: 3.5, r: .5, v: 125, g: [10, 1.61, 4], bL: 12 },
    DarkTemplar: { hp: 120, ar: 1, L: 1, sp: 3.94, r: .38, v: 250, g: [45, 1.21, .1], cloak: 1 },
    Archon: { hp: 360, sp: 3.94, r: 1, v: 400, g: [25, 1.25, 3], a: [25, 1.25, 3], bB: 10, burst: .8 },
    Oracle: { hp: 160, A: 1, air: 1, sp: 5.6, r: .75, v: 300, g: [15, .61, 4], bL: 7 },
    VoidRay: { hp: 250, A: 1, air: 1, sp: 3.85, r: 1, v: 400, g: [6, .36, 6], a: [6, .36, 6], bA: 4 },
    Immortal: { hp: 400, ar: 1, A: 1, sp: 3.15, r: 1, v: 375, g: [20, 1.04, 6], bA: 30 },
    Battlecruiser: { hp: 550, ar: 3, A: 1, air: 1, sp: 2.62, r: 1.25, v: 700, g: [8, .16, 6], a: [5, .16, 6] },
  };
  const FAST = { Zergling: 'ZerglingSpeed', Roach: 'RoachSpeed', Baneling: 'BanelingSpeed' }, PLUS = { Zergling: 2.45, Roach: 1.05, Baneling: .63 };

  function fight(zerg, terran, opts = {}) {
    let seed = opts.seed || 3; const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const all = [], up = opts.ups || {}, start = [0, 0];
    const place = (army, side) => {
      const list = []; for (const u in army) if (U[u]) for (let i = 0; i < army[u]; i++) list.push(u);
      list.sort((a, b) => ((U[a].g || U[a].a || [0, 0, 9])[2]) - ((U[b].g || U[b].a || [0, 0, 9])[2])); // short range in front
      const wide = Math.max(4, Math.ceil(Math.sqrt(list.length * 2.5)));
      list.forEach((u, i) => { const d = U[u], row = Math.floor(i / wide), k = i % wide - (Math.min(wide, list.length - row * wide) - 1) / 2;
        let sp = d.sp; if ((side ? up : zerg)[FAST[u]]) sp += PLUS[u]; if (!side) sp *= d.creep || 1.3;
        if (side && up.Charge && u === 'Zealot') sp += 1.6;
        let cd = 1; const o = { u, d, side, hp: d.hp, x: (side ? 1 : -1) * (6 + row * 1.3 + rand() * .4), y: k * 1.25 + rand() * .3, sp, cool: rand() * .3, cd };
        if (side && up.Stim && u === 'Marine') { o.sp *= 1.5; o.cd = 1 / 1.5; o.hp -= 10; }
        if (side && up.Glaives && u === 'Adept') o.cd = 1 / 1.45;
        if (side && (d.cloak || (up.Cloak && u === 'Banshee'))) o.hidden = !zerg.SporeCrawler;
        start[side] += d.v; all.push(o); });
    };
    place(zerg, 0); place(terran, 1);
    const alive = (s) => all.some((o) => o.side === s && o.hp > 0 && (o.d.g || o.d.a)), frames = [], dt = .08;
    const hurt = (from, to, w) => { const n = from.d.n || 1; let dmg = w[0] + (to.d.L ? from.d.bL || 0 : 0) + (to.d.A ? from.d.bA || 0 : 0) + (to.side ? 0 : from.d.bB || 0); to.hp -= n * Math.max(.5, dmg - (to.d.ar || 0)); };
    let t = 0, idle = 0;
    for (; t < 90 && alive(0) && alive(1) && idle < 8; t += dt) {
      if (opts.record && frames.length <= t / .16) frames.push(all.map((o) => o.hp > 0 ? [Math.round(o.x * 20) / 20, Math.round(o.y * 20) / 20, Math.max(.05, Math.round(o.hp / o.d.hp * 20) / 20)] : null));
      let acted = false;
      for (const o of all) {
        if (o.hp <= 0) continue; o.cool -= dt;
        if (o.d.heal) { // follow and heal the most hurt soldier
          let b = null; for (const q of all) if (q.side === o.side && q.hp > 0 && q.d.bio && (!b || q.hp / q.d.hp < b.hp / b.d.hp)) b = q;
          if (b) { const dx = b.x - o.x, dy = b.y - o.y, e = Math.hypot(dx, dy) || 1; if (e > 3) { o.x += dx / e * o.sp * dt; o.y += dy / e * o.sp * dt; } if (e < 4) b.hp = Math.min(b.d.hp, b.hp + o.d.heal * dt); }
          continue;
        }
        let best = null, near = 1e9;
        for (const q of all) { if (q.side === o.side || q.hp <= 0 || q.hidden) continue; const w = q.d.air ? o.d.a : o.d.g; if (!w) continue;
          const e = Math.hypot(q.x - o.x, q.y - o.y) - o.d.r - q.d.r + (q.d.heal ? 4 : 0); if (e < near) { near = e; best = q; } }
        if (!best) continue;
        const w = best.d.air ? o.d.a : o.d.g, dx = best.x - o.x, dy = best.y - o.y, e = Math.hypot(dx, dy) || 1;
        if (near <= w[2] + .05) {
          acted = true;
          if (o.cool <= 0) {
            o.cool = w[1] * o.cd;
            if (o.d.boom) { for (const q of all) if (q.side !== o.side && q.hp > 0 && !q.d.air && Math.hypot(q.x - o.x, q.y - o.y) < o.d.boom + q.d.r) hurt(o, q, w); o.hp = 0; }
            else if (o.d.line) { const lx = dx / e, ly = dy / e; for (const q of all) { if (q.side === o.side || q.hp <= 0 || q.d.air) continue; const px = q.x - o.x, py = q.y - o.y, along = px * lx + py * ly, off = Math.abs(px * ly - py * lx); if (q === best || (along > 0 && along < o.d.line + o.d.r + .4 && off < (o.d.line < 3 ? along * .4 + q.d.r : .15 + q.d.r))) hurt(o, q, w); } }
            else { hurt(o, best, w); if (o.d.burst) for (const q of all) if (q !== best && q.side !== o.side && q.hp > 0 && !q.d.air === !best.d.air && Math.hypot(q.x - best.x, q.y - best.y) < o.d.burst + q.d.r) hurt(o, q, [w[0] / 2]); }
          }
        } else if (o.sp) { acted = true; o.x += dx / e * o.sp * dt; o.y += dy / e * o.sp * dt; }
      }
      idle = acted ? 0 : idle + dt;
      for (let i = 0; i < all.length; i++) { const p = all[i]; if (p.hp <= 0) continue; for (let k = i + 1; k < all.length; k++) { const q = all[k]; if (q.hp <= 0 || !p.d.air !== !q.d.air) continue;
        const dx = q.x - p.x, dy = q.y - p.y, gap = (p.d.r + q.d.r) * .9, e = Math.hypot(dx, dy) || .01; if (e < gap) { const m = (gap - e) / 2 / e; if (p.sp) { p.x -= dx * m; p.y -= dy * m; } if (q.sp) { q.x += dx * m; q.y += dy * m; } } } }
    }
    const sum = (side) => { const left = {}; let value = 0; for (const o of all) if (o.side === side && o.hp > 0) { left[o.u] = (left[o.u] || 0) + 1; value += o.d.v; } return { left, value, share: start[side] ? value / start[side] : 0 }; };
    const Z = sum(0), X = sum(1);
    return { won: !alive(1) && alive(0), stuck: alive(0) && alive(1), zerg: Z, terran: X, time: t, frames, units: opts.record ? all.map((o) => [o.u, o.side, o.d.r, o.d.air ? 1 : 0]) : null };
  }
  /** Several slightly different fights: how many the Zerg wins and what is left on average. */
  function odds(zerg, terran, ups, n = 7) {
    let wins = 0, share = 0, foe = 0; for (let i = 0; i < n; i++) { const r = fight(zerg, terran, { ups, seed: 11 + i * 977 }); if (r.won) wins++; share += r.zerg.share; foe += r.terran.share; }
    return { wins, n, share: share / n, foe: foe / n };
  }
  const api = { U, fight, odds };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.SC2Fight = api;
})(typeof self !== 'undefined' ? self : globalThis);
