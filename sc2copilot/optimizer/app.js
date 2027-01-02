{
const E = SC2Engine, { D, TRICK } = E, F = SC2Fight, SEEDS = {}, HOLDS = FOES.holds;
const $ = (id) => document.getElementById(id);
const clock = (t) => { t = Math.round(t); return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0'); };
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');
const NAMES = { ExtractorTrick: 'Extractor trick', SpawningPool: 'Spawning Pool', RoachWarren: 'Roach Warren', BanelingNest: 'Baneling Nest',
  HydraliskDen: 'Hydralisk Den', LurkerDen: 'Lurker Den', InfestationPit: 'Infestation Pit', UltraliskCavern: 'Ultralisk Cavern',
  GreaterSpire: 'Greater Spire', BroodLord: 'Brood Lord', SwarmHost: 'Swarm Host', EvolutionChamber: 'Evolution Chamber',
  SpineCrawler: 'Spine Crawler', SporeCrawler: 'Spore Crawler', ZerglingSpeed: 'Zergling speed', BanelingSpeed: 'Baneling speed',
  RoachSpeed: 'Roach speed', HydraSpeed: 'Hydra speed', Melee1: '+1 melee', Missile1: '+1 missile' };
const isUp = (a) => E.UPGRADES.includes(a);
const nice = (a) => NAMES[a] || a;
const plural = (a, n) => n === 1 ? nice(a) : a === 'SpawningPool' ? 'Spawning Pools' : a === 'Hatchery' ? 'Hatcheries' : nice(a) + (/ch$/.test(nice(a)) ? 'es' : 's');
const armyText = (units) => Object.entries(units).map(([u, n]) => isUp(u) ? nice(u) : `${n} ${plural(u, n)}`).join(', ');
const kind = (a) => a === 'Extractor' || a === TRICK ? 'gasc' : E.TECH.has(a) ? 'tech' : ['Drone', 'Overlord', 'Hatchery', 'Queen'].includes(a) ? 'eco' : 'army';
const PRESETS = [['4 roaches', { Roach: 4 }, 16], ['8 roaches', { Roach: 8 }, 20], ['12 zerglings', { Zergling: 12 }, 14], ['12 zerglings + speed', { Zergling: 12, ZerglingSpeed: 1 }, 16],
  ['40 roaches', { Roach: 40 }, 38], ['6 mutalisks', { Mutalisk: 6 }, 30], ['1 brood lord', { BroodLord: 1 }, 24]];
const LO = 10, HI = 66;
const me = GAME && GAME.players.find((p) => p.name === GAME.me && p.started);

const OPENER = { one: ['One base', '#f4cf6a'], pool: ['Pool first, then expand', '#ff9fd0'], hatch: ['Hatchery first', '#6cc9f2'], hatch2: ['Two hatcheries first', '#8fe3b0'] };
// opener: which version of the build is shown; hold: a build kept aside to compare with; hit: when an attack lands
const state = { units: { Roach: 4 }, drones: 16, t: 0, mode: 'best', playing: false, wide: false, opener: 'best', tab: 'when', hold: null, hit: null, metric: 'd', off: {} };
try { const s = JSON.parse(localStorage.getItem('zbf') || 'null'); if (s && s.units) Object.assign(state, { units: s.units, drones: s.drones }); } catch (e) {}
let fams = { one: {}, pool: {}, hatch: {}, hatch2: {} }, plans = {}, workers = [], cache = {}, plan = null, done = 0, total = 1;

// ---------- search across every drone count, on worker threads ----------
const src = $('engine').textContent + `
;onmessage=(m)=>{const j=m.data;const r=SC2Engine.optimize(j.goal,{evals:j.evals,seed:j.seed,warm:j.warm,opener:j.opener});postMessage({n:j.goal.drones,list:r&&r.list,opener:j.opener});};`;
const key = (u) => Object.keys(u).filter((k) => u[k] > 0).sort().map((k) => k + u[k]).join(',');
const LET = ['Drone', 'Overlord', 'Hatchery', 'Extractor', TRICK, 'Queen', ...Object.keys(D).filter((k) => !['Drone', 'Overlord', 'Hatchery', 'Extractor', 'Queen'].includes(k))];
const unpack = (s) => [...s].map((c) => LET[c.charCodeAt(0) - 65]);

// Keep a build if it beats what `into` has, for this drone count and every lower one.
function take(into, n, list) {
  for (let k = n; k >= LO; k--) {
    const r = E.simulate(list, { units: state.units, drones: k }, true);
    if (r.T === Infinity || (into[k] && into[k].score <= r.score + 1e-9)) { if (k < n) break; else continue; }
    into[k] = r;
  }
}
// Final pass: fill gaps, drop steps that do not help, and where two builds tie keep the one with more
// drones, which also stops the opener flipping back and forth over a second.
function settle(all) {
  const out = {}; let above = null;
  for (let n = HI; n >= LO; n--) {
    const goal = { units: state.units, drones: n }; let p = all[n], up = above && E.simulate(above.list, goal, true);
    if (up && (!p || up.T <= p.T + 1)) p = up;
    if (!p) continue;
    out[n] = above = E.simulate(E.prune(p.list, goal), goal, true);
  }
  return out;
}
function finish(k) {
  for (const f in fams) { fams[f] = settle(fams[f]); for (const n in fams[f]) if (!plans[n] || fams[f][n].score < plans[n].score) plans[n] = fams[f][n]; }
  plans = settle(plans); done = total; cache[k] = { plans, fams };
}
function search() {
  workers.forEach((w) => w.terminate()); workers = []; plans = {}; fams = { one: {}, pool: {}, hatch: {}, hatch2: {} }; done = 0; total = 1;
  const k = key(state.units);
  if (!k) { render(); return; }
  if (cache[k]) { ({ plans, fams } = cache[k]); done = 1; render(); return; }
  if (BAKED[k]) {
    const load = (from, into) => { for (const n in from) into[n] = E.simulate(unpack(from[n]), { units: state.units, drones: +n }, true); };
    load(BAKED[k].best, plans); for (const f in fams) load(BAKED[k][f], fams[f]);
    finish(k); render(); return;
  }
  for (const [n, list] of SEEDS[k] || []) { take(plans, n, list); take(fams[E.opener(list)], n, list); } // solved ahead of time
  const mine = plans, size = E.UNITS.reduce((a, u) => a + (state.units[u] || 0), 0), evals = size > 20 ? 14000 : 24000;
  const near = [...Array(HI - LO + 1).keys()].map((i) => i + LO).sort((a, b) => Math.abs(a - state.drones) - Math.abs(b - state.drones));
  const some = near.filter((n) => (HI - n) % 4 === 0);
  const jobs = near.map((n) => ({ n, pass: 1 })).concat(some.flatMap((n) => E.OPENERS.map((opener) => ({ n, pass: 3, opener }))), near.map((n) => ({ n, pass: 2 })));
  total = jobs.length;
  const count = Math.max(1, Math.min(6, (navigator.hardwareConcurrency || 4) - 1));
  const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
  const feed = (w) => {
    const j = jobs.shift(); if (!j) return;
    const from = j.opener ? fams[j.opener] : plans;
    const warm = (j.opener ? [0, 4, -4, 8] : [0, 1, -1, 2, -2, 4]).map((q) => from[j.n + q]).filter(Boolean).map((p) => p.list);
    w.postMessage({ goal: { units: state.units, drones: j.n }, evals: j.opener ? evals * .6 : evals, seed: j.n * 7 + j.pass, warm, opener: j.opener });
  };
  for (let i = 0; i < count; i++) {
    const w = new Worker(url); workers.push(w);
    w.onmessage = (m) => {
      if (plans !== mine) return;
      const { n, list, opener } = m.data;
      if (list) { take(plans, n, list); take(fams[E.opener(list)], n, list); if (opener && opener !== E.opener(list)) take(fams[opener], n, list); }
      if (++done === total) finish(k);
      feed(w); render();
    };
    feed(w);
  }
  render();
}

// ---------- goal ----------
$('presets').innerHTML = PRESETS.map((p, i) => `<button data-i="${i}">${p[0]}</button>`).join('') +
  (me && me.attack ? '<button id="fromgame">Your first attack</button>' : '') + '<button id="clear">Clear</button>';
$('units').innerHTML = E.UNITS.map((u) => `<div class="unit" id="b-${u}"><label for="u-${u}">${nice(u)}</label><input id="u-${u}" type="number" min="0" max="80" inputmode="numeric" data-u="${u}"></div>`).join('');
$('ups').innerHTML = E.UPGRADES.map((u) => `<button data-u="${u}" aria-pressed="false">${nice(u)}</button>`).join('');
$('ups').addEventListener('click', (e) => { const u = e.target.dataset.u; if (!u) return; const n = { ...state.units }; if (n[u]) delete n[u]; else n[u] = 1; setGoal(n); });
const setGoal = (units, drones) => { state.units = { ...units }; if (drones) state.drones = drones; state.t = 0; save(); search(); };
const save = () => { try { localStorage.setItem('zbf', JSON.stringify({ units: state.units, drones: state.drones })); } catch (e) {} };
$('presets').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.id === 'clear') setGoal({});
  else if (b.id === 'fromgame') setGoal(me.attack.units, Math.max(LO, Math.min(HI, dronesAt(me.attack.t))));
  else { const p = PRESETS[+b.dataset.i]; setGoal(p[1], p[2]); }
});
let typing;
$('units').addEventListener('input', (e) => {
  const u = e.target.dataset.u, v = Math.max(0, Math.min(80, parseInt(e.target.value, 10) || 0));
  clearTimeout(typing);
  typing = setTimeout(() => { const n = { ...state.units }; if (v) n[u] = v; else delete n[u]; setGoal(n); }, 350);
});
$('drones').min = LO; $('drones').max = HI;
$('drones').addEventListener('input', (e) => { state.drones = +e.target.value; state.t = 0; save(); render(); });

// ---------- the graph ----------
const LINES = [['Extractor', 0, 'Gas', '--gas'], ['Hatchery', 0, '2nd base', '--min'], ['Hatchery', 1, '3rd base', '--min', '7 6'], ['SpawningPool', 0, 'Pool', '--gold'], ['Queen', 0, '1st queen', '--queen']];
const lines = () => LINES.concat(E.UPGRADES.filter((u) => state.units[u]).map((u) => [u, 0, nice(u), '--up']));
function firstTimes(p) { const o = {}; for (const s of p.steps) if (!(s.a in o)) o[s.a] = s.t; return o; }
function nth(p, a, i) { const m = p.times || (p.times = {}); const l = m[a] || (m[a] = p.steps.filter((s) => s.a === a).map((s) => s.t)); return l[i]; }
const shownPlans = () => state.opener === 'best' ? plans : fams[state.opener];
const BASES = [[1, 16, 22], [2, 32, 44], [3, 48, 66]]; // bases, drones on minerals only, drones with both gases
let hover = null, scale = null;
function drawChart() {
  const svg = $('chart'), W = svg.clientWidth || 600, H = svg.clientHeight || 440, B = 30, set = shownPlans(), ns = Object.keys(plans).map(Number).sort((a, b) => a - b);
  if (!ns.length) { svg.innerHTML = ''; scale = null; return; }
  const best = Math.max(...ns.map((n) => plans[n].T)), top = Math.max(state.tab === 'openers' || state.opener !== 'best' ? best * 1.3 : best * 1.06, state.hit ? Math.min(state.hit * 1.08, best * 1.6) : 0);
  const x = (n) => 8 + (n - LO) / (HI - LO) * (W - 16), y = (t) => H - B - t / top * (H - B - 14); // 8px: lines up with the slider thumb below
  scale = { x, y, W };
  const text = (px, py, t, fill, anchor, size, weight) => `<text x="${px}" y="${py}" text-anchor="${anchor || 'start'}" fill="${fill}" font-size="${size || 13}" font-weight="${weight || 400}" stroke="#331a38" stroke-width="5" paint-order="stroke" stroke-linejoin="round">${t}</text>`;
  const path = (from, f) => { let d = '', pen = false; for (const n of ns) { const t = from[n] && f(from[n]); if (t == null) { pen = false; continue; } d += (pen ? 'L' : 'M') + x(n).toFixed(1) + ' ' + y(t).toFixed(1); pen = true; } return d; };
  const line = (d, c, w, dash, o) => `<path d="${d}" fill="none" stroke="${c}" stroke-width="${w}" stroke-linejoin="round" stroke-linecap="round"${dash ? ` stroke-dasharray="${dash}"` : ''} opacity="${o || 1}"/>`;
  const step = top > 420 ? 120 : top > 200 ? 60 : 30;
  let s = `<clipPath id="plot"><rect x="0" y="0" width="${W}" height="${H - B + 2}"/></clipPath>`;
  for (let t = 0; t < top; t += step) s += `<line x1="0" x2="${W}" y1="${y(t)}" y2="${y(t)}" stroke="#ffffff1f"/>`;
  for (const [k, a, b] of BASES) s += `<rect x="${x(a)}" y="0" width="${x(b) - x(a)}" height="${H - B}" fill="#6cc9f2" opacity=".07"/>`;
  s += '<g clip-path="url(#plot)">';
  if (state.hit) s += `<rect x="0" y="0" width="${W}" height="${Math.max(0, y(state.hit))}" fill="#ff6f7d" opacity=".13"/><line x1="0" x2="${W}" y1="${y(state.hit)}" y2="${y(state.hit)}" stroke="var(--warn)" stroke-width="3" stroke-dasharray="10 6"/>`;
  const dots = [], n0 = hover == null ? state.drones : hover, add = (t, name, c) => { if (t != null) dots.push({ t, name, c }); };
  if (state.tab === 'when') {
    for (const [a, i, name, c, dash] of lines()) if (!state.off[name]) { s += line(path(set, (p) => nth(p, a, i)), `var(${c})`, 3.5, dash); if (set[n0]) add(nth(set[n0], a, i), name, `var(${c})`); }
    if (state.opener !== 'best') s += line(path(plans, (p) => p.T), 'var(--hot)', 3, '3 7', .8);
    s += line(path(set, (p) => p.T), 'var(--hot)', 6); if (set[n0]) add(set[n0].T, 'All ready', 'var(--hot)');
  } else for (const f of E.OPENERS) if (!state.off[f]) { s += line(path(fams[f], (p) => p.T), OPENER[f][1], state.opener === f ? 7 : 4); if (fams[f][n0]) add(fams[f][n0].T, OPENER[f][0], OPENER[f][1]); }
  s += '</g>';
  for (let t = step; t < top - step * .25; t += step) s += text(W - 2, y(t) - 5, clock(t), '#e2cfe3', 'end');
  if (state.hit && y(state.hit) > 8) s += text(6, y(state.hit) - 8, 'Attack lands ' + clock(state.hit), 'var(--warn)', 'start', 15, 600);
  // readout: every line's time at this drone count, written next to its dot
  const gx = x(n0), right = gx < W * .6; s += `<line x1="${gx}" x2="${gx}" y1="0" y2="${H - B}" stroke="#fff" stroke-width="1.5" stroke-dasharray="3 4"/>`;
  dots.sort((p, q) => p.t - q.t); let last = H - B + 14;
  for (const d of dots) { if (y(d.t) < 0) continue; const ly = Math.min(y(d.t) + 5, last - 20); last = ly; s += `<circle cx="${gx}" cy="${y(d.t)}" r="6" fill="${d.c}" stroke="#331a38" stroke-width="2"/>` + text(gx + (right ? 13 : -13), ly, `${d.name} ${clock(d.t)}`, d.c, right ? 'start' : 'end', 16, 600); }
  if (state.hold && key(state.hold.units) === key(state.units)) s += `<circle cx="${x(state.hold.n)}" cy="${y(state.hold.T)}" r="9" fill="none" stroke="#fff" stroke-width="3"/>` + text(x(state.hold.n), y(state.hold.T) - 16, 'Held', '#fff', state.hold.n < 14 ? 'start' : 'middle', 14, 600);
  for (const n of [LO, ...BASES.flatMap((q) => [q[1], q[2]])]) if (Math.abs(n - n0) > (W < 420 ? 4 : 2)) s += `<text x="${Math.max(10, Math.min(W - 10, x(n)))}" y="${H - 8}" text-anchor="middle" fill="#c3a9c4" font-size="14">${n}</text>`;
  s += `<text x="${Math.max(10, Math.min(W - 10, gx))}" y="${H - 7}" text-anchor="middle" fill="#fff" font-size="17" font-weight="600">${n0}</text>`;
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.innerHTML = s;
}
// under the graph: where each base is full, from minerals only to minerals and both gases
$('fullbar').innerHTML = BASES.map(([k, a, b]) => `<button data-a="${a}" data-b="${b}" style="left:calc(8px + (100% - 16px) * ${(a - LO) / (HI - LO)});width:calc((100% - 16px) * ${(b - a) / (HI - LO)})" title="${a} drones fill the minerals of ${k} base${k > 1 ? 's' : ''}. ${b} also fill both gases of each.">${k} base${k > 1 ? 's' : ''}<span> full</span></button>`).join('');
$('fullbar').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; state.drones = state.drones === +b.dataset.a ? +b.dataset.b : +b.dataset.a; state.t = 0; save(); render(); });
function drawFull() {
  if (!plan) { $('full').innerHTML = ''; return; }
  const k = plan.bases, g = plan.offGas ? 0 : plan.extractors, full = 16 * k + 3 * g, room = full - state.drones, set = shownPlans();
  const what = `${k} finished base${k > 1 ? 's' : ''}${g ? ` and ${g} gas${g > 1 ? 'es' : ''}` : plan.extractors ? ' and drones back off gas' : ' and no gas'}`;
  let s = `<b>${room > 1 ? `Room for ${room} more drones.` : room >= -1 ? 'Full. A good place to stop.' : `${-room} more drones than fit.`}</b> This build ends with ${what}, which is full at ${full}${room < -1 ? `. The extra ones mine about a third as much, so ${Math.ceil(-room / 3) <= 2 * k - g ? `put them on ${Math.ceil(-room / 3)} ${g ? 'more ' : ''}gas${Math.ceil(-room / 3) > 1 ? 'es' : ''} or ` : ''}get another base` : ''}.`;
  const next = BASES.flatMap(([q, a, b]) => [[a, `minerals of ${q} base${q > 1 ? 's' : ''} full`], [b, `${q} base${q > 1 ? 's' : ''} full with both gases${q > 1 ? ' each' : ''}`]]).find((q) => q[0] > state.drones);
  if (next && set[next[0]]) s += ` <span class="dim">Next stop is ${next[0]} drones (${next[1]}): ${Math.max(0, Math.round(set[next[0]].T - plan.T))} seconds later.</span>`;
  $('full').innerHTML = s;
}
const droneAt = (e) => { const b = $('chart').getBoundingClientRect(); return Math.round(LO + Math.max(0, Math.min(1, (e.clientX - b.left - 8) / (b.width - 16))) * (HI - LO)); };
const pickDrones = (e) => { hover = null; state.drones = droneAt(e); state.t = 0; save(); render(); };
$('chart').addEventListener('pointerdown', pickDrones);
$('chart').addEventListener('pointermove', (e) => { if (e.buttons) return pickDrones(e); if (e.pointerType === 'mouse') { hover = droneAt(e); drawChart(); } });
$('chart').addEventListener('pointerleave', () => { hover = null; drawChart(); });
function drawLegend() {
  const items = state.tab === 'when' ? lines().map((l) => [l[2], l[2] + ' started', `var(${l[3]})`, l[4]]) : E.OPENERS.map((f) => [f, OPENER[f][0], OPENER[f][1]]);
  $('legend').innerHTML = (state.tab === 'when' ? '<span class="key"><i style="background:var(--hot);height:6px"></i>Army and drones all ready</span>' : '') + items.map(([id, name, c, dash]) => `<button data-off="${id}" aria-pressed="${!state.off[id]}"><i style="background:${dash ? `repeating-linear-gradient(90deg,${c} 0 6px,transparent 6px 10px)` : c}"></i>${name}</button>`).join('');
  $('how').textContent = (done < total ? 'Still searching, so the lines will keep moving. ' : '') + (state.tab === 'when' ? 'Every drone count is its own build. Go straight up from it: each dot is the game clock when that build starts something. Lower is earlier. Click a name to hide its line.'
    : 'The best version of each opener, by when your army and drones are all ready. Lower is better. Where two lines touch, either opener is fine.');
  $('t-when').setAttribute('aria-pressed', state.tab === 'when'); $('t-openers').setAttribute('aria-pressed', state.tab === 'openers');
}
$('legend').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; const k = b.dataset.off; state.off[k] = !state.off[k]; drawLegend(); drawChart(); });
$('t-when').onclick = () => { state.tab = 'when'; render(); }; $('t-openers').onclick = () => { state.tab = 'openers'; render(); };

// opener buttons: time at this drone count, and how much each one costs
function drawOpeners() {
  const p0 = plans[state.drones];
  const b = (id, name, p, c) => `<button data-o="${id}" aria-pressed="${state.opener === id}"${p ? '' : ' disabled'}><i style="background:${c}"></i><span>${name}</span><b>${p ? clock(p.T) : '–'}</b><small>${!p || !p0 || id === 'best' ? '' : p.T - p0.T < 1.5 ? 'as fast' : `${Math.round(p.T - p0.T)}s slower`}</small></button>`;
  $('openers').innerHTML = b('best', 'Fastest', p0, 'var(--hot)') + E.OPENERS.map((f) => b(f, OPENER[f][0], fams[f][state.drones], OPENER[f][1])).join('');
  // in words: over which drone counts each opener keeps up
  const said = []; if (done >= total) for (const f of E.OPENERS) {
    const runs = []; for (let n = LO; n <= HI; n++) if (fams[f][n] && plans[n] && fams[f][n].T - plans[n].T <= 8) { const r = runs[runs.length - 1]; if (r && r[1] === n - 1) r[1] = n; else runs.push([n, n]); }
    said.push(`<span>${OPENER[f][0]}: ${!runs.length ? 'never' : runs.length === 1 && runs[0][0] === LO && runs[0][1] === HI ? 'any drone count' : runs.map(([a, b]) => a === b ? a : `${a} to ${b}`).join(', ') + ' drones'}</span>`);
  }
  $('verdict').innerHTML = said.length ? '<b>Within 8 seconds of the fastest at:</b> ' + said.join('') : '';
}
$('openers').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; state.opener = b.dataset.o; state.t = 0; render(); });

// ---------- enemies ----------
const ENEMY = {
  Terran: { B: SC2Terran.BUILDS, play: (b) => SC2Terran.play(b), T: SC2Terran.T, army: SC2Terran.FIGHTERS, workers: 'SCVs', extra: ', plus the extra income from MULEs',
    signs: [['CommandCenter', 2], ['CommandCenter', 3], ['Barracks', 2], ['Refinery', 2], ['Factory', 1], ['Starport', 1], ['Reactor:Barracks', 1], ['Reactor:Factory', 1], ['TechLab:Starport', 1], ['Armory', 1], ['FusionCore', 1]] },
  Protoss: { B: SC2Protoss.BUILDS, play: (b) => SC2Protoss.play(b), T: SC2Protoss.T, army: SC2Protoss.FIGHTERS, workers: 'probes', extra: '',
    signs: [['Nexus', 2], ['Nexus', 3], ['Gateway', 1], ['Gateway', 2], ['Gateway', 3], ['CyberneticsCore', 1], ['Assimilator', 2], ['Stargate', 1], ['Stargate', 2], ['TwilightCouncil', 1], ['RoboticsFacility', 1], ['DarkShrine', 1], ['TemplarArchives', 1]] },
  Zerg: { B: SC2ZergFoe.BUILDS, play: (b) => SC2ZergFoe.play(b, E, unpack(FOES.orders[b.id])), T: D, army: SC2ZergFoe.FIGHTERS, workers: 'drones', extra: '',
    signs: [['SpawningPool', 1], ['Extractor', 1], ['Extractor', 2], ['Hatchery', 2], ['Hatchery', 3], ['Queen', 1], ['Queen', 2], ['BanelingNest', 1], ['RoachWarren', 1], ['Lair', 1], ['Spire', 1]] },
};
const BASE = { CommandCenter: 1, Nexus: 1, Hatchery: 1 };
state.race = 'Terran';
const played = {}; const foePlay = (b) => played[b.id] || (played[b.id] = Object.values(ENEMY).find((q) => q.B.includes(b)).play(b));
const foeNow = () => { const v = $('threat').value.split('|'); return ENEMY[v[0]] ? ENEMY[v[0]].B[+v[1]] : null; };
const TN = { CommandCenter: 'Command Center', SiegeTank: 'Siege Tank', EngineeringBay: 'Engineering Bay', FusionCore: 'Fusion Core', Depot: 'Supply Depot', Stim: 'Stimpack', Cloak: 'Cloaking Field', TechLab: 'Tech Lab', Orbital: 'Orbital Command',
  CyberneticsCore: 'Cybernetics Core', RoboticsFacility: 'Robotics Facility', TwilightCouncil: 'Twilight Council', DarkShrine: 'Dark Shrine', TemplarArchives: 'Templar Archives', ShieldBattery: 'Shield Battery', WarpGate: 'Warp Gate research', DarkTemplar: 'Dark Templar', VoidRay: 'Void Ray' };
const tn = (a) => { const m = a.split(':'); return (TN[m[0]] || nice(m[0])) + (m[1] ? ` for the ${TN[m[1]] || m[1]}` : ''); };
const tArmy = (o) => Object.entries(o).map(([u, n]) => `${n} ${n === 1 || u === 'DarkTemplar' ? tn(u) : tn(u) + (/ch$/.test(u) ? 'es' : 's')}`).join(', ') || 'nothing';

// what your build has finished by a moment, including queens made for their eggs
function myArmy(p, t) {
  const o = {}; for (const s of p.steps) if (s.t + (D[s.a] ? D[s.a].t : 0) <= t + .01 && (F.U[s.a] || isUp(s.a))) { o[s.a] = (o[s.a] || 0) + (D[s.a].n || 1); const from = D[s.a].from; if (o[from]) o[from]--; }
  for (const u in o) if (!o[u]) delete o[u]; return o;
}
const pickFoe = (i) => { const v = `${state.race}|${i}`; $('threat').value = $('threat').value === v ? '' : v; $('threat').dispatchEvent(new Event('change')); };
function pickRace(race) {
  state.race = race; SIGHT.seen = {}; if (foeNow() && !ENEMY[race].B.includes(foeNow())) { $('threat').value = ''; $('threat').dispatchEvent(new Event('change')); }
  $('foes').innerHTML = ENEMY[race].B.map((b, i) => `<button data-i="${i}"><span>${b.name}</span><b>${clock(foePlay(b).lands)}</b></button>`).join('');
  [...$('races').children].forEach((b) => b.setAttribute('aria-pressed', b.dataset.r === race)); drawFoe();
}
$('races').innerHTML = Object.keys(ENEMY).map((r) => `<button data-r="${r}">${r}</button>`).join('');
$('races').addEventListener('click', (e) => { if (e.target.dataset.r) pickRace(e.target.dataset.r); });
$('foes').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { state.ft = null; pickFoe(+b.dataset.i); } });

// scouting: which builds still fit what was seen by a time. Real players are slower than the simulation, so be generous.
const SIGHT = { t: 170, seen: {} };
const signs = () => ENEMY[state.race].signs;
const signName = ([a, n]) => BASE[a] ? `${n === 2 ? 'Second' : 'Third'} base` : (n > 1 ? `${n === 2 ? 'Second' : 'Third'} ` : '') + (/Refinery|Assimilator|Extractor/.test(a) ? (n > 1 ? 'gas' : 'Gas') : n > 1 ? tn(a).toLowerCase() : tn(a));
const signAt = (b, [a, n]) => { const s = foePlay(b).steps.filter((q) => q.a === a)[n - 1 - (BASE[a] || 0)]; return s ? s.t : Infinity; };
const fits = (b) => signs().every((g, i) => { const v = SIGHT.seen[i], t = signAt(b, g); return !v || (v === 1 ? t <= SIGHT.t + 25 : t >= SIGHT.t - 25); });
function drawScout() {
  $('sight').value = SIGHT.t; $('sightt').textContent = clock(SIGHT.t);
  const left = ENEMY[state.race].B.filter(fits);
  $('signs').innerHTML = signs().map((g, i) => { const v = SIGHT.seen[i], by = ENEMY[state.race].B.filter((b) => signAt(b, g) <= SIGHT.t).length; return !v && !by ? '' : `<button data-g="${i}" class="s${v || 0}" aria-label="${signName(g)}: ${v === 1 ? 'seen' : v === 2 ? 'not there' : 'not checked'}">${v === 1 ? 'Seen: ' : v === 2 ? 'Not there: ' : ''}${signName(g)}</button>`; }).join('');
  const any = Object.values(SIGHT.seen).some(Boolean);
  // the sign that splits what is left most evenly is the best thing to look at next
  let ask = null, bestSplit = 0; if (left.length > 1) signs().forEach((g, i) => { if (SIGHT.seen[i]) return; const k = left.filter((b) => signAt(b, g) <= SIGHT.t).length, q = Math.min(k, left.length - k); if (q > bestSplit) { bestSplit = q; ask = g; } });
  $('fits').innerHTML = (!any ? 'Tap what you saw. Tap again if you looked and it was not there. ' : left.length ? `<b>Fits:</b> ${left.map((b) => `${b.name} (lands about ${clock(foePlay(b).lands)})`).join(', ')}. ` : '<b>None of these builds fits.</b> Be ready for anything and scout again. ') + (ask ? `Most useful thing to check at ${clock(SIGHT.t)}: <b>${signName(ask).toLowerCase()}</b>.` : any && left.length > 1 ? 'They still look the same at this time. Look again later.' : '');
  [...$('foes').children].forEach((b, i) => { b.classList.toggle('no', any && !fits(ENEMY[state.race].B[i])); b.setAttribute('aria-pressed', foeNow() === ENEMY[state.race].B[i]); });
}
$('sight').addEventListener('input', (e) => { SIGHT.t = +e.target.value; drawScout(); });
$('signs').addEventListener('click', (e) => { const g = e.target.dataset.g; if (g == null) return; SIGHT.seen[g] = ((SIGHT.seen[g] || 0) + 1) % 3; drawScout(); });
$('forget').onclick = () => { SIGHT.seen = {}; drawScout(); };

const FM = { d: ['Workers', (b, t) => point(b, t).d, (p, t) => point(p, t).d], r: ['Income a minute', (b, t) => point(b, t).r, (p, t) => point(p, t).r],
  a: ['Army value', (b, t) => b.steps.reduce((s, q) => s + (ENEMY[state.race].army.includes(q.a) && q.done <= t ? ENEMY[state.race].T[q.a].m + (ENEMY[state.race].T[q.a].g || 0) : 0), 0), (p, t) => Object.entries(myArmy(p, t)).reduce((s, [u, n]) => s + (F.U[u] ? F.U[u].v * n : 0), 0)] };
$('fmetrics').innerHTML = Object.keys(FM).map((m) => `<button data-m="${m}">${FM[m][0]}</button>`).join(''); state.fm = 'd';
$('fmetrics').addEventListener('click', (e) => { if (e.target.dataset.m) { state.fm = e.target.dataset.m; drawFoe(); } });
const fend = () => foePlay(foeNow()).lands + 30;
const fpick = (e) => { const b = $('frace').getBoundingClientRect(); state.ft = Math.max(0, Math.min(fend(), (e.clientX - b.left - 4) / (b.width - 44) * fend())); drawFoe(); };
$('frace').addEventListener('pointerdown', fpick); $('frace').addEventListener('pointermove', (e) => { if (e.buttons) fpick(e); });

const memo = {}; let battle = null, bt = 0, fighting = 0;
function drawFoe() {
  drawScout(); const b = foeNow(); $('foe').hidden = !b; if (!b) { battle = null; return; }
  const p = foePlay(b), t = state.ft == null ? p.lands : state.ft;
  $('foename').textContent = b.name;
  $('foesay').innerHTML = `<b>Lands about ${clock(p.lands)}</b> with ${tArmy(p.party)}${Object.keys(p.partyUps).filter((u) => u !== 'WarpGate').map((u) => u === 'Cloak' ? ', cloaked' : `, with ${({ Stim: 'stimpack', Glaives: 'glaives', Charge: 'charge' })[u] || nice(u).toLowerCase()}`).join('')}.`;
  $('foenotes').innerHTML = `<dt>How to spot it</dt><dd>${b.tell}</dd><dt>What to do</dt><dd>${b.beat}</dd><dt>If it does not kill you</dt><dd>${b.next}</dd><dt>How sure is this</dt><dd>${b.check} <a href="${b.src}" target="_blank" rel="noopener">Source</a></dd>`;
  $('foeplay').hidden = state.race === 'Zerg'; $('foeplan').hidden = state.race !== 'Zerg';
  let last = null; $('foesteps').innerHTML = p.steps.filter((s) => !s.auto && s.t < p.lands).reduce((o, s) => { if (last && last.a === s.a && s.t - last.t < 12) last.n++; else o.push(last = { ...s, n: 1 }); return o; }, []).map((s) => `<li class="${s.t <= t ? 'past' : ''}"><b>${s.u}</b><span>${s.n > 1 ? s.n + ' ' : ''}${tn(s.a)}</span><i>${clock(s.t)}</i></li>`).join('');
  [...$('fmetrics').children].forEach((x) => x.setAttribute('aria-pressed', x.dataset.m === state.fm));
  const m = FM[state.fm]; $('frace').parentNode.classList.toggle('none', !plan);
  if (plan) {
    twoLines($('frace'), fend(), t, [[(q) => m[1](p, q), fend(), 'var(--min)'], [(q) => m[2](plan, q), plan.T, 'var(--hot)']], p.lands);
    const dw = point(plan, t).d - point(p, t).d, en = ENEMY[state.race]; $('fsay').innerHTML = `${t > plan.T + 1 ? `Your build ends at ${clock(plan.T)} with ${point(plan, t).d} drones. At ${clock(t)}` : `At ${clock(t)} you have ${point(plan, t).d} drones and`} your opponent has ${point(p, t).d} ${en.workers}${Math.abs(dw) > 1 && t <= plan.T + 1 ? `, ${Math.abs(dw)} ${dw > 0 ? 'fewer' : 'more'}` : ''}${en.extra}. They have ${tArmy(p.army(t))}.`;
    const mine = myArmy(plan, p.lands), k = b.id + key(mine), units = Object.keys(mine).some((u) => F.U[u]);
    const r = memo[k] || (memo[k] = { o: F.odds(mine, p.party, p.partyUps), f: F.fight(mine, p.party, { ups: p.partyUps, seed: 11, record: true }) });
    if (battle !== r.f) { battle = r.f; bt = 0; fighting = 0; }
    const w = r.o.wins / r.o.n, late = plan.T > p.lands + 1;
    $('fverdict').innerHTML = (!units ? '<b class="bad">You have no army finished when it lands.</b>' : w === 1 && r.o.share >= .5 ? `<b class="good">Your ${armyText(mine)} should hold</b>, with about ${Math.round(r.o.share * 100)}% of your army left.` : w >= .5 ? `<b class="mid">Close.</b> Your ${armyText(mine)} win${w < 1 ? ' most of the time' : ''}, but only about ${Math.round(r.o.share * 100)}% survives.` : `<b class="bad">Your ${armyText(mine)} would lose.</b> About ${Math.round(r.o.foe * 100)}% of the attack survives.${(p.partyUps.Cloak || p.party.DarkTemplar) && !mine.SporeCrawler ? ' You have nothing that can see cloaked units.' : ''}`) + (late ? ` This build finishes ${Math.round(plan.T - p.lands)} seconds after the attack lands.` : p.lands - plan.T > 20 ? ` It is finished ${Math.round(p.lands - plan.T)} seconds before the attack, so you can go for more drones or more army.` : '') + (units && mine.Zergling && (p.party.Hellion || p.party.Reaper) ? ' <span class="dim">In a real game hellions and reapers run away while shooting, so trust zerglings less than this.</span>' : '');
    drawFight();
  } else $('fverdict').textContent = 'Pick units at the top to see how your build does.';
  $('holds').innerHTML = (HOLDS[b.id] || []).map((h, i) => h ? `<li><div><b>${armyText(h.units)}</b><br><span class="dim">up to ${h.n}${h.n >= HI ? ' or more' : ''} drones, ready ${clock(h.T)}</span></div><button data-h="${i}">Show build</button></li>` : '').join('');
}
$('holds').addEventListener('click', (e) => { const i = e.target.dataset.h; if (i == null) return; const h = HOLDS[foeNow().id][i], k = key(h.units);
  (SEEDS[k] = SEEDS[k] || []).push([h.n, unpack(h.list)]); state.opener = 'best'; state.drones = h.n; state.t = 0; setGoal({ ...h.units }); save(); render(); dispatchEvent(new CustomEvent('go', { detail: 'plan' })); });

// play it yourself: with the coach (Terran, Protoss) or opened in the planner (Zerg)
$('foeplan').onclick = () => { const b = foeNow(), u = { ...b.goal.units }; state.opener = 'best'; state.drones = Math.max(LO, b.goal.drones); state.t = 0; (SEEDS[key(u)] = SEEDS[key(u)] || []).push([state.drones, unpack(FOES.orders[b.id])]); setGoal(u); save(); render(); dispatchEvent(new CustomEvent('go', { detail: 'plan' })); };
$('foeplay').onclick = () => {
  const b = foeNow(), p = foePlay(b), out = []; for (const s of p.steps) { if (s.t > p.lands || /^(SCV|Probe)$/.test(s.a)) continue; const l = out[out.length - 1]; if (l && l.a === s.a && s.t - l.t < 3) l.n++; else out.push({ a: s.a, t: Math.round(s.t * 10) / 10, u: s.u, n: 1 }); }
  send({ name: `${b.name} (${state.race})`, race: state.race, patch: E.RULES.patch, steps: out }, (m) => { $('foesaid').textContent = m; });
};

// the fight, seen from above
function drawFight() {
  const c = $('arena'), W = c.clientWidth || 600, H = c.clientHeight || 240, q = Math.min(2, devicePixelRatio || 1); if (c.width !== W * q) { c.width = W * q; c.height = H * q; }
  const g = c.getContext('2d'); g.setTransform(q, 0, 0, q, 0, 0); g.clearRect(0, 0, W, H); if (!battle || !battle.frames.length) return;
  const fr = battle.frames[Math.min(battle.frames.length - 1, Math.floor(bt / .16))], z = Math.min(W / 30, H / 15);
  battle.units.forEach(([u, side, r, air], i) => { const o = fr[i]; if (!o) return; const x = W / 2 + o[0] * z, y = H / 2 + o[1] * z, R = Math.max(3, r * z);
    g.beginPath(); g.arc(x, y, R, 0, 7); g.fillStyle = side ? '#6cc9f2' : '#ff8d3f'; g.globalAlpha = .25; g.fill(); g.beginPath(); g.moveTo(x, y); g.arc(x, y, R, -Math.PI / 2, -Math.PI / 2 + o[2] * 6.2832); g.globalAlpha = 1; g.fill(); if (air) { g.strokeStyle = '#fff'; g.lineWidth = 1.5; g.beginPath(); g.arc(x, y, R + 2, 0, 7); g.stroke(); } });
  $('fightgo').textContent = fighting ? 'Stop' : bt > 0 && bt >= battle.time ? 'Watch again' : 'Watch the fight';
}
$('fightgo').onclick = () => { if (fighting) { fighting = 0; drawFight(); return; } if (!battle) return; if (bt >= battle.time) bt = 0; let was = performance.now(); const me = fighting = was; const go = (now) => { if (fighting !== me) return; bt += (now - was) / 1000; was = now; if (bt >= battle.time) { bt = battle.time; fighting = 0; } drawFight(); if (fighting) requestAnimationFrame(go); }; requestAnimationFrame(go); };

// ---------- an attack to be ready for ----------
const foe = GAME && GAME.players.find((p) => p !== me);
const THREATS = Object.fromEntries(Object.entries(ENEMY).map(([r, q]) => [r, q.B.map((b) => [b.name, foePlay(b).lands, b.check, b.src])]));
if (foe && foe.attack) THREATS['Your game'] = [['Their first real attack', foe.attack.t, `Your opponent had made ${armyText(foe.attack.units)} by then${foe.stats ? `, on ${(foe.stats.filter((s) => s[0] <= foe.attack.t).pop() || [])[3]} drones` : ''}.`]];
$('threat').innerHTML = '<option value="">No attack</option>' + Object.keys(THREATS).map((r) => `<optgroup label="${r}">${THREATS[r].map((t, i) => `<option value="${r}|${i}">${esc(t[0])}, ${clock(t[1])}</option>`).join('')}</optgroup>`).join('') + '<option value="own">My own time</option>';
const parse = (v) => { const m = /^\s*(\d+)(?::(\d{1,2}))?\s*$/.exec(v); return m ? (m[2] == null ? +m[1] : +m[1] * 60 + +m[2]) : null; };
$('threat').addEventListener('change', (e) => { const v = e.target.value; if (!v) state.hit = null; else if (v === 'own') state.hit = state.hit || (plan ? Math.round(plan.T / 10) * 10 : 180); else { const [r, i] = v.split('|'); state.hit = THREATS[r][i][1]; } $('hit').value = state.hit ? clock(state.hit) : ''; render(); });
$('hit').addEventListener('change', (e) => { const t = parse(e.target.value); state.hit = t && t >= 30 ? Math.min(t, 1200) : null; $('hit').value = state.hit ? clock(state.hit) : ''; $('threat').value = state.hit ? 'own' : ''; render(); });
function drawHit() {
  const v = $('threat').value; if (ENEMY[v.split('|')[0]] && v.split('|')[0] !== state.race) pickRace(v.split('|')[0]);
  const th = v.includes('|') ? THREATS[v.split('|')[0]][v.split('|')[1]] : null;
  let s = '', go = null;
  if (state.hit && plan) {
    const ok = Object.keys(plans).map(Number).filter((n) => plans[n].T <= state.hit), most = ok.length ? Math.max(...ok) : 0;
    if (!most) s = `<b>${armyText(state.units)} cannot be ready by ${clock(state.hit)}.</b> Ask for fewer units.`;
    else {
      s = `<b>By ${clock(state.hit)} you can have ${armyText(state.units)} and up to ${most}${most === HI ? ' or more' : ''} drones.</b> `;
      if (plan.T > state.hit) s += `The build shown is ${Math.round(plan.T - state.hit)} seconds too late. `; else if (most > state.drones + 1) s += `The build shown has ${most - state.drones} fewer than you could afford. `;
      if (most !== state.drones || state.opener !== 'best') go = most;
    }
  }
  if (th) s += `<br><span class="dim small">${esc(th[2])}${th[3] ? ` <a href="${th[3]}" target="_blank" rel="noopener">Source</a>. Change the time to match what you see.` : ''}</span>`;
  $('hitsay').innerHTML = s; $('hitgo').hidden = go == null; $('hitgo').textContent = `Show the ${go}-drone build`; $('hitgo').onclick = () => { state.drones = go; state.opener = 'best'; state.t = 0; save(); render(); };
}

// ---------- hold a build and compare ----------
$('hold').addEventListener('click', () => {
  if (state.hold) { state.hold = null; if (state.mode === 'vs') state.mode = 'best'; }
  else if (plan) { state.hold = { list: plan.list, units: { ...state.units }, n: state.drones, T: plan.T, name: `${armyText(state.units)}, ${state.drones} drones, ${OPENER[E.opener(plan.list)][0].toLowerCase()}` }; state.mode = 'vs'; }
  shown = null; render();
});
let A = null, Z = null; // held build and shown build, both played on until they have the same drones
function pair() {
  A = Z = null; if (!state.hold || !plan) return;
  const n = Math.max(state.hold.n, state.drones);
  A = E.simulate(state.hold.list, { units: state.hold.units, drones: n }, true); Z = E.simulate(plan.list, { units: state.units, drones: n }, true); A.n = Z.n = n;
}
const point = (p, t) => t >= p.T - .01 ? p.curve[p.curve.length - 1] : p.curve[Math.max(0, Math.min(p.curve.length - 2, Math.floor(t / 2)))];
const army = (p, t) => p.steps.reduce((s, q) => s + (kind(q.a) === 'army' && q.t + D[q.a].t <= t + .01 ? D[q.a].m + (D[q.a].g || 0) : 0), 0);
const METRIC = { d: ['Drones', (p, t) => point(p, t).d], r: ['Income a minute', (p, t) => Math.round(point(p, t).r)], a: ['Army value', army], m: ['Unspent minerals', (p, t) => Math.max(0, Math.round(point(p, t).m))] };
$('metrics').innerHTML = Object.keys(METRIC).map((m) => `<button data-m="${m}">${METRIC[m][0]}</button>`).join('');
$('metrics').addEventListener('click', (e) => { if (e.target.dataset.m) { state.metric = e.target.dataset.m; drawRace(); } });
function insight() {
  const same = plan && A && state.hold.n === state.drones && key(state.hold.units) === key(state.units) && plan.list.join() === state.hold.list.join();
  if (same) return 'This is the build you are holding. Move the drone slider, pick another opener, or change the goal to see the difference.';
  const end = Math.min(A.T, Z.T); let heldMax = [0, 0], newMax = [0, 0], turn = null, sign = 0;
  for (let t = 0; t <= end; t += 2) { const k = point(Z, t).d - point(A, t).d; if (-k > heldMax[0]) heldMax = [-k, t]; if (k > newMax[0]) newMax = [k, t]; if (k && Math.sign(k) !== sign) { if (sign) turn = t; sign = Math.sign(k); } }
  const gap = Math.round(A.T - Z.T), out = [];
  out.push(Math.abs(gap) < 2 ? `Both have their army and ${A.n} drones at about ${clock(Z.T)}.` : `<b>To have the army and ${A.n} drones, the held build needs until ${clock(A.T)} and this one ${clock(Z.T)}: ${Math.abs(gap)} seconds ${gap > 0 ? 'faster' : 'slower'}.</b>`);
  if (turn && heldMax[0] && newMax[0]) out.push(sign > 0 ? `The held build is ahead on drones early, by up to ${heldMax[0]} at ${clock(heldMax[1])}. From ${clock(turn)} this one is ahead, by up to ${newMax[0]}.` : `This build is ahead on drones early, by up to ${newMax[0]} at ${clock(newMax[1])}. From ${clock(turn)} the held one is ahead, by up to ${heldMax[0]}.`);
  else if (newMax[0]) out.push(`This build is never behind on drones, and leads by up to ${newMax[0]} at ${clock(newMax[1])}.`); else if (heldMax[0]) out.push(`The held build is never behind on drones, and leads by up to ${heldMax[0]} at ${clock(heldMax[1])}.`); else out.push('They have the same number of drones the whole way.');
  return out.join(' ');
}
// two values against the game clock, with both read out at time `at`
function twoLines(svg, end, at, rows, mark) {
  const W = svg.clientWidth || 600, H = 220, X = (t) => 4 + t / end * (W - 44), ts = []; for (let t = 0; t < end; t += 2) ts.push(t); ts.push(end);
  const hi = Math.max(1, ...rows.flatMap(([f, T]) => ts.filter((t) => t <= T + .01).map(f))) * 1.1, Y = (v) => H - 26 - v / hi * (H - 40);
  let s = ''; for (let t = 0; t <= end; t += end > 240 ? 60 : 30) s += `<line x1="${X(t)}" x2="${X(t)}" y1="0" y2="${H - 24}" stroke="#ffffff1c"/><text x="${Math.max(14, X(t))}" y="${H - 6}" text-anchor="middle" font-size="13" fill="#c3a9c4">${clock(t)}</text>`;
  if (mark) s += `<line x1="${X(mark)}" x2="${X(mark)}" y1="0" y2="${H - 24}" stroke="var(--warn)" stroke-width="3" stroke-dasharray="8 5"/>`;
  for (const [f, T, c] of rows) s += `<path d="${ts.filter((t) => t <= T + .01).map((t, i) => (i ? 'L' : 'M') + X(t).toFixed(1) + ' ' + Y(f(t)).toFixed(1)).join('')}" fill="none" stroke="${c}" stroke-width="4"/>`;
  const t = Math.min(at, end), v = rows.map(([f, T]) => f(Math.min(t, T))), left = X(t) > W - 110, y = v.map((q) => Y(q) + 5); if (Math.abs(y[0] - y[1]) < 19) { if (v[1] >= v[0]) y[1] = y[0] - 19; else y[0] = y[1] - 19; }
  s += `<line x1="${X(t)}" x2="${X(t)}" y1="0" y2="${H - 24}" stroke="#fff" stroke-dasharray="3 4"/>`;
  rows.forEach(([, , c], i) => { s += `<circle cx="${X(t)}" cy="${Y(v[i])}" r="6" fill="${c}"/><text x="${X(t) + (left ? -12 : 12)}" y="${Math.max(16, y[i])}" text-anchor="${left ? 'end' : 'start'}" font-size="18" font-weight="600" fill="${c}" stroke="#1b0f1e" stroke-width="5" paint-order="stroke">${Math.round(v[i])}</text>`; });
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.innerHTML = s;
}
function drawRace() {
  $('versus').hidden = state.mode !== 'vs' || !A; if ($('versus').hidden) return;
  [...$('metrics').children].forEach((b) => b.setAttribute('aria-pressed', b.dataset.m === state.metric));
  $('insight').innerHTML = insight(); $('nameA').textContent = 'Held: ' + state.hold.name; $('nameZ').textContent = `Shown: ${armyText(state.units)}, ${state.drones} drones, ${OPENER[E.opener(plan.list)][0].toLowerCase()}`;
  const f = METRIC[state.metric][1]; twoLines($('race'), Math.max(A.T, Z.T), state.t, [[(t) => f(A, t), A.T, 'var(--held)'], [(t) => f(Z, t), Z.T, 'var(--hot)']]);
}
$('race').addEventListener('pointerdown', (e) => { const b = $('race').getBoundingClientRect(); state.t = (e.clientX - b.left - 4) / (b.width - 44) * Math.max(A.T, Z.T); tick(); });
$('race').addEventListener('pointermove', (e) => { if (!e.buttons || !A) return; const b = $('race').getBoundingClientRect(); state.t = (e.clientX - b.left - 4) / (b.width - 44) * Math.max(A.T, Z.T); tick(); });
function drawDiff() { // the same step in both builds, side by side
  if (!A || state.mode !== 'vs') return;
  const list = (p) => { const c = {}, o = {}; for (const s of p.steps) { if (s.a === 'Drone' || kind(s.a) === 'army') continue; const n = c[s.a] = (c[s.a] || 0) + 1; o[s.a + '|' + n] = s.t; } return o; };
  const a = list(A), z = list(Z), keys = [...new Set([...Object.keys(a), ...Object.keys(z)])], many = {}; keys.forEach((k) => { const n = k.split('|')[0]; many[n] = (many[n] || 0) + 1; });
  const when = (k) => Math.min(a[k] == null ? 1e9 : a[k], z[k] == null ? 1e9 : z[k]); keys.sort((p, q) => when(p) - when(q));
  const name = (k) => { const [n, i] = k.split('|'); return n === 'Hatchery' ? `Base ${+i + 1}` : nice(n) + (many[n] > 1 ? ' ' + i : ''); };
  $('diff').innerHTML = '<thead><tr><th>Step</th><th>Held</th><th>Shown</th><th>Change</th></tr></thead><tbody>' + keys.slice(0, 16).map((k) => { const g = a[k] != null && z[k] != null ? Math.round(z[k] - a[k]) : null; return `<tr class="${g != null && Math.abs(g) < 3 ? 'dim' : ''}"><td>${name(k)}</td><td>${a[k] == null ? 'never' : clock(a[k])}</td><td>${z[k] == null ? 'never' : clock(z[k])}</td><td>${g == null ? (z[k] == null ? 'dropped' : 'added') : Math.abs(g) < 3 ? 'same' : `${Math.abs(g)}s ${g < 0 ? 'earlier' : 'later'}`}</td></tr>`; }).join('') + '</tbody>';
}

// ---------- build order ----------
function grouped(steps) { // runs of the same step within a few seconds become one line
  const out = [];
  for (const s of steps) { const q = out[out.length - 1]; if (q && q.a === s.a && s.t - q.last < 6) { q.n++; q.last = s.t; } else out.push({ ...s, n: 1, last: s.t }); }
  return out;
}
const amount = (s) => (D[s.a] && D[s.a].n || 1) * s.n;
const CHORES = { off: () => 'Drones off gas (enough banked)', gas: (r) => r.n + ' drones to gas', inject: () => 'Queen inject' };
const stepText = (r) => CHORES[r.a] ? CHORES[r.a](r) : amount(r) > 1 ? amount(r) + ' ' + plural(r.a, 2) : nice(r.a);
let rows = [];
function drawSteps() {
  rows = plan ? grouped(plan.steps) : [];
  if (plan) {
    const extra = plan.chores.filter((c) => c.a !== 'inject' || c.t < plan.T - E.RULES.injectTime); // later injects give no larva in time
    if (plan.offGas && plan.offGas < plan.T - 3) extra.push({ a: 'off', t: plan.offGas, n: 1 });
    rows = rows.concat(extra.map((c) => ({ ...c, u: '' }))).sort((p, q) => p.t - q.t);
  }
  const seen = {}; rows.forEach((r) => { seen[r.u] = (seen[r.u] || 0) + 1; });
  $('steps').innerHTML = rows.map((r, i) => `<li data-i="${i}" class="${r.u !== '' && seen[r.u] > 1 ? 'same' : ''}"><span class="sup">${r.u}</span><span class="${CHORES[r.a] ? 'dim' : kind(r.a)}">${stepText(r)}</span><span class="t">${clock(r.t)}</span></li>`).join('');
}
$('steps').addEventListener('click', (e) => { const li = e.target.closest('li'); if (li) { if (state.mode === 'mine') setMode('best'); state.t = rows[+li.dataset.i].t; tick(); } });
$('copy').addEventListener('click', () => {
  if (!plan) return;
  const text = goalText() + ' at ' + clock(plan.T) + '\n' + rows.map((r) => `${String(r.u).padStart(3)}  ${clock(r.t)}  ${stepText(r)}`).join('\n');
  navigator.clipboard.writeText(text).then(() => { $('copy').textContent = 'Copied'; }, () => { $('copy').textContent = 'Copy blocked here'; });
  setTimeout(() => { $('copy').textContent = 'Copy build'; }, 1600);
});

// ---------- hand the build to the voice coach (the desktop app serves this page and listens) ----------
const say = (text) => { $('coached').textContent = text; };
async function send(build, show) {
  if (!IN_APP) return show('The coach runs in the SC2 Copilot app on your PC, because it has to hear the game clock. The Help tab says how to get it.');
  show('Sending…');
  try {
    const res = await fetch('coach', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(build) });
    const out = await res.json(); show(out.message); if (res.ok) dispatchEvent(new CustomEvent('go', { detail: 'practice' }));
  } catch (e) { show('The app did not answer. If you closed it, start it again.'); }
}
$('coach').addEventListener('click', () => { if (plan) send({ name: `${goalText()} (${clock(plan.T)})`, patch: E.RULES.patch, steps: rows.map((r) => ({ a: r.a, t: r.t, u: r.u === '' ? null : r.u, n: CHORES[r.a] ? r.n : amount(r) })) }, say); });

const goalText = () => `${armyText(state.units)} with ${state.drones} drones`;
function describe(p) {
  const f = firstTimes(p), bits = [`${p.hatcheries} base${p.hatcheries > 1 ? 's' : ''}`, `${p.extractors} extractor${p.extractors === 1 ? '' : 's'}`, `${p.queens} queen${p.queens === 1 ? '' : 's'}`];
  const tricks = p.steps.filter((s) => s.a === TRICK).length; if (tricks) bits.push(tricks > 1 ? `${tricks} extractor tricks` : 'extractor trick');
  const open = ['Hatchery', 'SpawningPool', 'Extractor', 'Overlord'].filter((a) => a in f).sort((a, b) => f[a] - f[b]).slice(0, 3).map(nice);
  let s = `${bits.join(', ')}.<br><span class="dim">Order: ${open.join(', then ')}.`;
  if (p.drones > state.drones) s += ` You end up with ${p.drones} drones for free.`;
  return s + '</span>';
}

// ---------- your game ----------
function dronesAt(t) { let d = 12; for (const s of me.stats) { if (s[0] > t) break; d = s[3]; } return d; }
function reached(units, drones) { // when your game first had made these units and had the drones
  let t = 0;
  for (const u in units) {
    const morph = { Roach: 'Ravager', Zergling: 'Baneling', Hydralisk: 'Lurker', Corruptor: 'BroodLord' }[u];
    void morph; const times = me.finished.filter((f) => f[1] === u).map((f) => f[0]);
    if (times.length < units[u]) return null; t = Math.max(t, times[units[u] - 1]);
  }
  for (const s of me.stats) if (s[0] >= t - 7 && s[3] >= drones) return Math.max(t, s[0] > t ? s[0] : t);
  return null;
}
function drawMine() {
  const box = $('mine');
  if (!me) { box.innerHTML = '<h2>Compare with your own game</h2><p class="dim">In the SC2 Copilot app, press “Build optimizer” after a Zerg 1v1 and that game appears here.</p>'; return; }
  if (!plan) { box.innerHTML = ''; return; }
  const title = `Your ${esc(GAME.map)} game`, at = reached(state.units, state.drones), unitsAt = reached(state.units, 0);
  if (!unitsAt) { box.innerHTML = `<h2>${title}</h2><p>You never had ${esc(armyText(state.units))} in this game. Try the “Your first attack” goal.</p>`; return; }
  const mine = unitsAt, had = dronesAt(mine), fair = plans[Math.max(LO, Math.min(HI, had))] || plan;
  // your own order, with every pause removed
  const left = { ...state.units }, order = [];
  for (const s of me.started) {
    if (!(D[s.a] || s.a === TRICK) || s.t > mine) continue;
    if (s.a in left) { if (left[s.a] <= 0) continue; left[s.a] -= D[s.a].n || 1; }
    order.push(s.a);
  }
  const clean = E.simulate(order, { units: state.units, drones: 0 }, true), cleanT = Math.min(mine, clean.T);
  const bar = (label, t, c) => `<div class="bar"><span>${label}</span><i style="--c:${c};width:${(t / mine * 100).toFixed(1)}%">${clock(t)}</i></div>`;
  const unitsOnly = esc(armyText(state.units));
  const gap = mine - fair.T;
  const f = firstTimes(fair), g = {}; for (const s of me.started) if (!(s.a in g) && !s.lost) g[s.a] = s.t;
  const why = [];
  for (const b of me.blocks) if (b[0] < mine - 15) why.push([b[1] - b[0], `Supply blocked ${clock(b[0])} to ${clock(Math.min(b[1], mine))}`, `You could not make another two-supply unit for ${Math.round(Math.min(b[1], mine) - b[0])} seconds, with up to ${b[2]} minerals in the bank. An Overlord takes 18 seconds, so it had to start by ${clock(Math.max(0, b[0] - 18))}.`]);
  const gasNeed = fair.steps.reduce((s, q) => s + (D[q.a] && D[q.a].g || 0), 0), before = me.started.filter((s) => s.t < mine - 5 && D[s.a] && D[s.a].g);
  const extraGas = before.filter((s) => !(s.a in state.units) && !fair.steps.some((q) => q.a === s.a));
  for (const s of extraGas) why.push([35, `${nice(s.a)} took ${D[s.a].g} gas at ${clock(s.t)}`, `The goal needs ${gasNeed} gas in total. Paying for this first pushed the units back.`]);
  const units = Object.keys(state.units)[0], lastFair = fair.steps.filter((s) => s.a === units).pop(), made = me.started.filter((s) => s.a === units);
  const k = Math.ceil(state.units[units] / (D[units].n || 1));
  if (lastFair && made[k - 1] && made[0]) { const spread = made[k - 1].t - made[0].t; if (spread > 25) why.push([spread / 2, `Your ${plural(units, 2)} came out ${Math.round(spread)} seconds apart`, `First one started ${clock(made[0].t)}, number ${state.units[units]} at ${clock(made[k - 1].t)}. The fast build starts them ${Math.round(lastFair.t - fair.steps.find((s) => s.a === units).t)} seconds apart.`]); }
  for (const a of ['SpawningPool', 'RoachWarren', 'Extractor', 'Lair']) if (a in f && a in g && g[a] - f[a] > 6) why.push([g[a] - f[a], `${nice(a)} ${Math.round(g[a] - f[a])} seconds late`, `You: ${clock(g[a])}. Fast build: ${clock(f[a])}.`]);
  const other = {}; for (const f2 of me.finished) if (f2[0] <= mine && !(f2[1] in state.units) && !fair.steps.some((q) => q.a === f2[1]) && f2[1] !== 'Drone') other[f2[1]] = (other[f2[1]] || 0) + 1;
  const also = Object.entries(other).map(([u, n]) => (n > 1 ? n + ' ' : 'a ') + plural(u, n)).join(', ');
  const lost = mine - cleanT, orderCost = cleanT - fair.T;
  const verdict = gap <= 4 ? '' : lost < gap * .25 ? 'You played your order close to perfectly. The order itself is what made the units late.' : lost > gap * .6 ? 'Your order was fine. Most of the time went on pauses between steps.' : `About ${Math.round(orderCost)} seconds came from the order and ${Math.round(lost)} from pauses between steps.`;
  why.sort((a, b) => b[0] - a[0]);
  box.innerHTML = `<h2>${title}: ${gap > 4 ? `${unitsOnly} could be ${Math.round(gap)} seconds earlier` : `${unitsOnly} about as fast as possible`}</h2>
   <p class="dim">You had ${had} drones when the units finished, so the fast build below also ends with at least ${had}.${also ? ` By then you had also made ${also}, which the fast build skips. Add any you want to keep to the goal.` : ''}</p>
   ${GAME.patch === E.RULES.patch ? '' : `<p style="color:var(--warn)">This game is from patch ${esc(GAME.patch)}. The fast build uses ${E.RULES.patch} rules, so treat the gap as rough.</p>`}
   <div class="bars">${bar('Fastest build', fair.T, 'var(--hot)')}${clean.T < Infinity ? bar('Your order, no delays', cleanT, 'var(--gold)') : ''}${bar('What happened', mine, 'var(--dim)')}</div>
   <p style="font-size:18px">${verdict}</p>
   <div class="cmp"><section><h2>Step by step</h2><p class="dim small">Orange is the fast build, grey is you. The line between is the time you lost.</p><svg id="lanes"></svg></section>
   <section><h2>What cost you time</h2><ul id="why">${why.length ? why.slice(0, 5).map((w) => `<li><b>${w[1]}</b>${w[2]}</li>`).join('') : '<li>Nothing big stands out.</li>'}</ul></section></div>`;
  // lanes
  const lanes = [], count = {}, mc = {};
  for (const s of me.started) if (!s.lost) (mc[s.a] = mc[s.a] || []).push(s.t);
  for (const s of fair.steps) { const n = count[s.a] = (count[s.a] || 0) + 1; if (s.a === 'Drone' || s.a === TRICK || lanes.length > 13) continue; const y = (mc[s.a] || [])[n - 1]; lanes.push([nice(s.a) + (n > 1 || ['Overlord', 'Roach', 'Extractor', 'Hatchery'].includes(s.a) ? ' ' + n : ''), s.t, y]); }
  const svg = $('lanes'), W = svg.clientWidth || 560, rowH = 30, H = lanes.length * rowH + 26, L = 130, top = Math.max(mine, fair.T) * 1.04, X = (t) => L + t / top * (W - L - 44);
  let s = ''; for (let t = 0; t < top; t += top > 330 || W < 480 ? 60 : 30) s += `<line x1="${X(t)}" x2="${X(t)}" y1="0" y2="${H - 22}" stroke="#ffffff1c"/><text x="${X(t)}" y="${H - 6}" text-anchor="middle" font-size="13" fill="#c3a9c4">${clock(t)}</text>`;
  lanes.forEach((l, i) => { const y = i * rowH + 15, m = l[2] != null && l[2] <= mine + 1; s += `<text x="0" y="${y + 5}" font-size="15" fill="#f6ecf4">${l[0]}</text>` + (m ? `<line x1="${X(l[1])}" x2="${X(l[2])}" y1="${y}" y2="${y}" stroke="${l[2] > l[1] + 3 ? '#ff6f7d' : '#54305a'}" stroke-width="5"/><circle cx="${X(l[2])}" cy="${y}" r="7" fill="#c3a9c4"/>` : '') + `<circle cx="${X(l[1])}" cy="${y}" r="7" fill="#ff8b45"/>` + (m ? '' : `<text x="${X(l[1]) + 14}" y="${y + 5}" font-size="13" fill="#c3a9c4">you skipped this</text>`); });
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.style.height = H + 'px'; svg.innerHTML = s;
}

// ---------- 3D map ----------
const map3 = (() => {
  if (!GAME || !window.THREE) return null;
  const T = GAME.terrain, view = $('view'), pl = me || GAME.players[0], S = pl.start;
  let renderer; try { renderer = new THREE.WebGLRenderer({ antialias: true }); } catch (e) { return null; }
  view.prepend(renderer.domElement); renderer.setPixelRatio(Math.min(2, devicePixelRatio));
  const scene = new THREE.Scene(); scene.background = new THREE.Color('#0c060e'); scene.fog = new THREE.Fog('#0c060e', 170, 330);
  const cam = new THREE.PerspectiveCamera(38, 1, 1, 600);
  scene.add(new THREE.HemisphereLight('#e9d5ff', '#2a1330', .75)); const sun = new THREE.DirectionalLight('#ffe2c2', .95); sun.position.set(-60, 90, 30); scene.add(sun);
  const starts = GAME.players.map((p) => p.start), cx = (starts[0][0] + starts[1][0]) / 2, cy = (starts[0][1] + starts[1][1]) / 2;
  // turn the map so your main is always at the top of the screen
  const a = Math.atan2(S[0] - cx, S[1] - cy), ca = Math.cos(a), sa = Math.sin(a);
  const place = (x, y) => { const dx = x - cx, dy = y - cy; return [dx * ca - dy * sa, -(dx * sa + dy * ca)]; };
  // heights from clicks; on maps with rotational symmetry each click also tells us the opposite spot
  const turned = T.minerals.filter((p) => T.minerals.some((q) => Math.abs(2 * cx - p[0] - q[0]) < 3 && Math.abs(2 * cy - p[1] - q[1]) < 3)).length > T.minerals.length * .8;
  const pts = []; for (const [x, y, h] of T.heights) { pts.push([x, y, h]); if (turned) pts.push([2 * cx - x, 2 * cy - y, h]); }
  { const keep = pts.filter((p) => { const n = pts.map((q) => [(p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2, q[2]]).sort((a, b) => a[0] - b[0]).slice(1, 8).map((q) => q[1]).sort((a, b) => a - b); return Math.abs(p[2] - n[3]) < 1.1; }); pts.length = 0; pts.push(...keep); }
  const land = (x, y) => { let near = 1e9, w = 0, s = 0; for (const p of pts) { const d = (p[0] - x) ** 2 + (p[1] - y) ** 2; if (d < near) near = d; if (d < 260) { const q = 1 / (d + .5) ** 1.6; w += q; s += q * p[2]; } } return near > 130 ? null : s / w; };
  const terrace = (h) => { const r = Math.round(h / 2) * 2, d = h - r; return r + Math.sign(d) * Math.max(0, Math.abs(d) - .7) * 3; };
  const top = land(...S) == null ? 12 : terrace(land(...S)); // heights are shown relative to your main
  const up = (h) => (h == null ? -7 : Math.max(-3, 8.4 + (terrace(h) - top) * 2.1));
  const res = T.minerals.concat(T.geysers), X0 = Math.min(...res.map((p) => p[0])) - 7, X1 = Math.max(...res.map((p) => p[0])) + 7, Y0 = Math.min(...res.map((p) => p[1])) - 7, Y1 = Math.max(...res.map((p) => p[1])) + 7;
  const N = 2, nx = Math.ceil((X1 - X0) / N), ny = Math.ceil((Y1 - Y0) / N), H = [], P = [], C = [], c = new THREE.Color();
  for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) H.push(land(X0 + i * N, Y0 + j * N));
  const vert = (i, j) => { const h = H[j * (nx + 1) + i], q = place(X0 + i * N, Y0 + j * N); return [q[0], up(h), q[1], h]; };
  const low = new THREE.Color('#3a2742'), mid = new THREE.Color('#6b5147'), high = new THREE.Color('#a98a68'), voidC = new THREE.Color('#150a18');
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const q = [vert(i, j), vert(i + 1, j), vert(i + 1, j + 1), vert(i, j + 1)];
    for (const tri of [[0, 1, 2], [0, 2, 3]]) {
      const v = tri.map((k) => q[k]), hs = v.map((p) => p[3]), miss = hs.some((h) => h == null), mean = v.reduce((s, p) => s + p[1], 0) / 3, slope = Math.max(...v.map((p) => p[1])) - Math.min(...v.map((p) => p[1]));
      if (miss) c.copy(voidC); else { const k = Math.max(0, Math.min(1, mean / 10.5)); c.copy(k < .5 ? low : mid).lerp(k < .5 ? mid : high, k < .5 ? k * 2 : k * 2 - 1); if (slope > 1.6) c.multiplyScalar(.62); }
      for (const p of v) { P.push(p[0], p[1], p[2]); C.push(c.r, c.g, c.b); }
    }
  }
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); geo.setAttribute('color', new THREE.Float32BufferAttribute(C, 3)); geo.computeVertexNormals();
  scene.add(new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 1, side: THREE.DoubleSide })));
  const at = (x, y) => { const q = place(x, y); return new THREE.Vector3(q[0], up(land(x, y)), q[1]); };
  const mat = (color, glow) => new THREE.MeshStandardMaterial({ color, flatShading: true, roughness: .5, emissive: color, emissiveIntensity: glow || 0 });
  const M = { min: mat('#5cc6f5', .35), gas: mat('#52d684', .4), hatch: mat('#8c3f63', .08), spike: mat('#e0b48a'), tech: mat('#c78a35', .15), army: mat('#ff7a3a', .35), queen: mat('#d15bb0', .3), drone: mat('#f0a765', .3), lord: mat('#a06ac0', .15), foe: mat('#8a3340', .1) };
  const G = { cry: new THREE.OctahedronGeometry(1.1), gey: new THREE.CylinderGeometry(1, 1.9, 1.4, 7), dome: new THREE.SphereGeometry(3, 9, 5, 0, 6.3, 0, 1.6), spike: new THREE.ConeGeometry(.5, 3, 5), pod: new THREE.DodecahedronGeometry(1.7), unit: new THREE.ConeGeometry(.75, 1.8, 5), dot: new THREE.IcosahedronGeometry(.42), lord: new THREE.SphereGeometry(1.2, 7, 5) };
  const put = (g, m, v, parent, s) => { const o = new THREE.Mesh(g, m); o.position.copy(v); if (s) o.scale.setScalar(s); (parent || scene).add(o); return o; };
  for (const p of T.minerals) { const o = put(G.cry, M.min, at(...p)); o.position.y += .7; o.scale.set(1.2, 1, .8); o.rotation.y = p[0]; }
  for (const p of T.geysers) { const o = put(G.gey, M.gas, at(...p)); o.position.y += .6; }
  const hatch = (v, parent, m) => { const g = new THREE.Group(); put(G.dome, m || M.hatch, new THREE.Vector3(0, 0, 0), g); for (let i = 0; i < 6; i++) { const r = i * 1.047, o = put(G.spike, M.spike, new THREE.Vector3(Math.cos(r) * 2.7, 1.1, Math.sin(r) * 2.7), g); o.rotation.z = -Math.cos(r) * .5; o.rotation.x = Math.sin(r) * .5; } g.position.copy(v); (parent || scene).add(g); return g; };
  const label = (text, v, parent, col, size) => { const cv = document.createElement('canvas'), k = cv.getContext('2d'), font = '600 44px "Saira Condensed",sans-serif'; k.font = font; cv.width = Math.ceil(k.measureText(text).width) + 24; cv.height = 60; k.font = font; k.lineWidth = 9; k.lineJoin = 'round'; k.strokeStyle = '#12091a'; k.strokeText(text, 12, 45); k.fillStyle = col || '#fff'; k.fillText(text, 12, 45); const tx = new THREE.CanvasTexture(cv); const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tx, depthTest: false, transparent: true })); const z = size || 2.7; s.scale.set(z * cv.width / 60, z, 1); s.position.copy(v); s.renderOrder = 9; (parent || scene).add(s); return s; };
  const foe = GAME.players.find((p) => p !== pl); hatch(at(...foe.start), scene, M.foe); label('Enemy', at(...foe.start).add(new THREE.Vector3(0, 7, 0)), scene, '#ff6f7d', 6);
  // your bases, nearest first; the natural is wherever either player really took it
  const d2 = (p, q) => (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2, flip = (p) => [2 * cx - p[0], 2 * cy - p[1]];
  let nat = null; for (const p of GAME.players) { const h = (p.started || []).find((s) => s.a === 'Hatchery'); if (h && !nat) nat = p === pl ? [h.x, h.y] : flip([h.x, h.y]); }
  const bases = T.bases.slice().sort((p, q) => d2(p, S) - d2(q, S)); if (nat) { bases.splice(0, 0, ...bases.splice(bases.findIndex((b) => d2(b, nat) < 40), 1)); }
  { const m = bases.findIndex((b) => d2(b, S) < 150); if (m >= 0) bases.splice(m, 1); bases.unshift(S.slice()); }
  const spots = (b) => { const r = T.minerals.filter((p) => d2(p, b) < 130), mx = r.reduce((s, p) => s + p[0], 0) / r.length - b[0], my = r.reduce((s, p) => s + p[1], 0) / r.length - b[1], away = Math.atan2(-my, -mx); return [0, .7, -.7, 1.35, -1.35, .35, -.35, 1, -1].map((q, i) => { const w = i < 5 ? 8 : 12; return [b[0] + Math.cos(away + q) * w, b[1] + Math.sin(away + q) * w]; }); };
  const gasOf = (b) => T.geysers.filter((p) => d2(p, b) < 150).slice(0, 2);
  const creepM = new THREE.MeshBasicMaterial({ color: '#7a2f86', transparent: true, opacity: .34, depthWrite: false });
  const sides = [0, 1].map(() => { const layer = new THREE.Group(); scene.add(layer); return { layer, things: [], wide: 0 }; });
  let two = false;

  function load(list) { two = list.length > 1; list.forEach((l, i) => fill(sides[i], l[0], l[1])); }
  function fill(side, steps, own) { // turn a list of steps into things that appear on the map
    const layer = side.layer, things = side.things = []; while (layer.children.length) layer.remove(layer.children[0]);
    const tags = [], slots = spots(bases[0]), used = { h: 1, e: 0, s: 0, u: 0, l: 0 }, gasSpots = bases.flatMap(gasOf), rally = bases[1] || bases[0], front = Math.atan2(cy - rally[1], cx - rally[0]);
    const show = (o, t0, t1, tag, col, h) => { const v = o.position.clone().add(new THREE.Vector3(0, h || 3.4, 0)); if (tag) { while (tags.some((q) => Math.abs(q.z - v.z - (q.y - v.y) * .7) < 2.9 && Math.abs(q.x - v.x) < 9)) v.y += 1; tags.push(v.clone()); } const l = tag ? label(tag, v, layer, col) : null; things.push({ o, l, t0, t1 }); };
    const creep = (p, t, r) => { const o = new THREE.Mesh(new THREE.CircleGeometry(r, 28), creepM); o.rotation.x = -1.5708; o.position.copy(at(...p)); o.position.y += .35; layer.add(o); things.push({ o, t0: t, t1: t + 25, grow: 1 }); };
    creep(bases[0], -30, 13); show(hatch(at(...bases[0]), layer), -9, -1, 'Main', '#fff', 7);
    const drones = Array(12).fill(0).map((_, i) => ({ t: -1, i }));
    for (const s of steps) {
      const b = D[s.a] ? D[s.a].t : 25, real = own && s.x != null ? [s.x, s.y] : null;
      if (isUp(s.a)) continue;
      if (s.a === 'Drone') drones.push({ t: s.t + b, i: drones.length });
      else if (s.a === TRICK) { if (!own) drones.push({ t: s.t + 12, i: drones.length }); }
      else if (s.a === 'Hatchery') { const p = real || bases[used.h] || bases[0]; used.h++; creep(p, s.t + b, 11); show(hatch(at(...p), layer), s.t, s.t + b, used.h === 2 ? 'Natural' : 'Base ' + used.h, '#6cc9f2', 7); }
      else if (s.a === 'Extractor') { const p = real || gasSpots[used.e] || bases[0]; used.e++; const o = put(G.pod, M.gas, at(...p), layer, 1.25); o.position.y += 1.6; show(o, s.t, s.t + b, 'Gas', '#63d98a'); }
      else if (s.a === 'Lair' || s.a === 'Hive') { const o = put(G.dome, M.tech, at(...bases[0]), layer, .75); o.position.y += 2; show(o, s.t, s.t + b, nice(s.a), '#f4cf6a', 9); }
      else if (E.TECH.has(s.a) || (own && real)) { const p = real || slots[used.s % slots.length]; used.s++; const o = put(G.pod, M.tech, at(...p), layer, 1.2); o.position.y += 1.3; show(o, s.t, s.t + b, nice(s.a), '#f4cf6a'); }
      else if (s.a === 'Overlord') { const r = used.l++ * 1.3, o = put(G.lord, M.lord, at(...bases[0]), layer); o.position.add(new THREE.Vector3(Math.cos(r) * 13, 9, Math.sin(r) * 9)); show(o, s.t, s.t + b, ''); }
      else if (D[s.a]) for (let q = 0; q < (D[s.a].n || 1); q++) { const i = used.u++, row = Math.floor(i / 8), k = front + ((i % 8) - 3.5) * .16, r = 9 + row * 2.2, queen = s.a === 'Queen', p = queen ? [bases[0][0] + 5 + i % 3, bases[0][1] - 5] : [rally[0] + Math.cos(k) * r, rally[1] + Math.sin(k) * r]; const o = put(G.unit, queen ? M.queen : M.army, at(...p), layer, ['Zergling', 'Baneling'].includes(s.a) ? .6 : queen ? 1.3 : 1); o.position.y += .9; show(o, s.t + b - .1, s.t + b, ''); }
    }
    side.wide = [0, 0, 0, .16, .24, .3, .3][Math.min(6, used.h)];
    for (const w of drones) { const o = put(G.dot, M.drone, at(...bases[0]), layer); things.push({ o, t0: w.t, drone: w.i }); }
  }
  const mines = bases.slice(0, 4).map((b) => ({ b: at(...b), m: T.minerals.filter((p) => d2(p, b) < 130).map((p) => at(...p)) }));
  const wide = () => Math.max(sides[0].wide, two ? sides[1].wide : 0), seen = () => Math.max(zoom, wide());
  function draw(t) { sides.forEach((s, i) => { if (!i || two) pose(s.things, t); }); paint(); }
  function pose(things, t) {
    let live = 0, open = 1; for (const x of things) if (x.l && /Group/.test(x.o.type) && x.t1 > 0 && t >= x.t1) open++;
    for (const x of things) {
      x.o.visible = t >= x.t0; if (x.l) x.l.visible = x.o.visible;
      if (!x.o.visible) continue;
      if (x.drone != null) { const i = live++, base = mines[Math.min(open, mines.length) > 1 && i >= 14 ? Math.min(open - 1, 1 + Math.floor((i - 14) / 14)) : 0] || mines[0], m = base.m[i % base.m.length], q = (Math.sin(t * 1.15 + i * 2.4) + 1) / 2; x.o.position.lerpVectors(base.b, m, .3 + q * .62); x.o.position.y += .7; continue; }
      const k = x.t1 > x.t0 ? Math.max(0, Math.min(1, (t - x.t0) / (x.t1 - x.t0))) : 1;
      x.base = x.base || x.o.scale.clone(); x.o.scale.copy(x.base).multiplyScalar(x.grow ? Math.max(.02, k) : .45 + .55 * k);
      if (x.l) x.l.material.opacity = k < 1 ? .75 : 1;
    }
  }
  let turn = 0, zoom = 0;
  function paint() {
    const w = view.clientWidth, h = view.clientHeight; if (renderer.domElement.width !== Math.round(w * renderer.getPixelRatio()) || renderer.domElement.height !== Math.round(h * renderer.getPixelRatio())) renderer.setSize(w, h);
    // two builds: side by side, or one above the other on a narrow screen
    const across = two && w >= 600; $('view').classList.toggle('stack', two && !across); const vw = across ? w / 2 : w, vh = two && !across ? h / 2 : h;
    cam.aspect = vw / vh; const m = at(...bases[0]), n = at(...(bases[1] || bases[0])), focus = m.clone().lerp(n, .5).lerp(new THREE.Vector3(0, 0, 4), zoom || wide() * 1.3), narrow = Math.max(1, 1.35 / cam.aspect), dist = (66 + seen() * 152) * narrow, tilt = .98;
    cam.position.set(focus.x + Math.sin(turn) * Math.cos(tilt) * dist, focus.y + Math.sin(tilt) * dist, focus.z + Math.cos(turn) * Math.cos(tilt) * dist); cam.lookAt(focus); cam.updateProjectionMatrix();
    scene.fog.near = dist * 1.2; scene.fog.far = dist * 2.6;
    renderer.setScissorTest(two);
    for (let i = 0; i < (two ? 2 : 1); i++) { const px = i && across ? vw : 0, py = two && !across && !i ? vh : 0; sides[0].layer.visible = !i; sides[1].layer.visible = !!i; renderer.setViewport(px, py, vw, vh); renderer.setScissor(px + (i && across ? 1 : 0), py, vw, vh); renderer.render(scene, cam); }
  }
  let drag = null; view.addEventListener('pointerdown', (e) => { drag = [e.clientX, turn]; view.setPointerCapture(e.pointerId); }); view.addEventListener('pointermove', (e) => { if (drag) { turn = drag[1] - (e.clientX - drag[0]) * .006; paint(); } }); view.addEventListener('pointerup', () => { drag = null; });
  new ResizeObserver(() => paint()).observe(view);
  return { load, draw, zoom: (z) => { zoom = z; turn = 0; paint(); } };
})();
$('mapnote').textContent = map3 ? `${GAME.map}, turned so ${me ? 'your' : 'one player’s'} main is at the top and expansions run downwards. Ground height is rebuilt from ${GAME.terrain.heights.length} clicks in the replay, so spots nobody clicked are dark. Drag to turn.` : 'The 3D map needs a replay and WebGL.';
if (!me) $('m-mine').hidden = true;

// ---------- playback ----------
const span = () => state.mode === 'mine' ? Math.max(plan ? plan.T : 0, reached(state.units, 0) || 0, 60) : state.mode === 'vs' && A ? Math.max(A.T, Z.T) : plan ? plan.T : 60;
function setMode(m) { if (state.mode === m) return; state.mode = m; loadMap(); tick(); }
function loadMap() {
  $('scrub').max = span(); for (const m of ['best', 'mine', 'vs']) $('m-' + m).setAttribute('aria-pressed', state.mode === m);
  $('view').classList.toggle('two', state.mode === 'vs' && !!A); drawRace(); drawDiff();
  if (map3 && plan) map3.load(state.mode === 'mine' ? [[me.started.filter((s) => s.a !== TRICK && s.t <= span()), true]] : state.mode === 'vs' && A ? [[A.steps], [Z.steps]] : [[plan.steps]]);
}
const bankText = (b) => b ? `${Math.max(0, Math.round(b.m))} minerals, ${Math.round(b.g)} gas, ${b.d} drones, ${b.u}/${b.c} supply` : '';
const nextText = (list, t) => { const n = list.find((s) => s.t > t); return n ? `Next: ${nice(n.a)} at ${clock(n.t)}` : 'All started, units hatching'; };
function tick() {
  state.t = Math.max(0, Math.min(state.t, span())); $('scrub').value = state.t; $('clock').textContent = clock(state.t);
  const vs = state.mode === 'vs' && A;
  if (vs) {
    for (const [p, x, tag] of [[A, '', 'Held build. '], [Z, '2', 'Shown build. ']]) { $('bank' + x).textContent = tag + bankText(point(p, state.t)); $('next' + x).textContent = state.t >= p.T - .01 ? `Reached ${p.n} drones and army at ${clock(p.T)}` : nextText(p.steps, state.t); }
    drawRace();
  } else if (state.mode === 'mine') { let b = null; for (const s of me.stats) if (s[0] <= state.t) b = { m: s[1], g: s[2], d: s[3], u: s[4], c: s[5] }; $('bank').textContent = bankText(b); $('next').textContent = nextText(me.started, state.t); }
  else if (plan) { $('bank').textContent = bankText(point(plan, state.t)); $('next').textContent = nextText(plan.steps, state.t); }
  let now = -1; if (state.mode !== 'mine') rows.forEach((r, i) => { if (r.t <= state.t + .01) now = i; });
  [...$('steps').children].forEach((li, i) => li.classList.toggle('now', i === now && (state.playing || state.t > 0)));
  if (map3 && plan) map3.draw(state.t);
}
$('m-vs').onclick = () => { if (!state.hold) return $('hold').click(); setMode('vs'); };
$('m-best').onclick = () => setMode('best'); $('m-mine').onclick = () => setMode('mine');
$('scrub').addEventListener('input', (e) => { state.t = +e.target.value; tick(); });
$('zoom').onclick = () => { state.wide = !state.wide; $('zoom').textContent = state.wide ? 'My bases' : 'Whole map'; if (map3) map3.zoom(state.wide ? 1 : 0); };
let prev = 0; const loop = (now) => { if (!state.playing) return; state.t += Math.min(.1, (now - prev) / 1000) * 8; prev = now; if (state.t >= span()) stop(); tick(); requestAnimationFrame(loop); };
const stop = () => { state.playing = false; $('play').textContent = 'Play'; };
$('play').onclick = () => { if (state.playing) return stop(); if (state.t >= span() - .5) state.t = 0; state.playing = true; $('play').textContent = 'Pause'; prev = performance.now(); requestAnimationFrame(loop); };

// ---------- render ----------
let shown = null;
function render() {
  $('drones').value = state.drones; $('dn').textContent = state.drones;
  for (const u of E.UNITS) { const v = state.units[u] || 0, i = $('u-' + u); if (document.activeElement !== i) i.value = v || ''; i.placeholder = '0'; $('b-' + u).classList.toggle('on', v > 0); }
  $('busy').value = done / total; $('busy').style.visibility = done >= total || !key(state.units) ? 'hidden' : 'visible';
  $('ups').querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', !!state.units[b.dataset.u]));
  plan = shownPlans()[state.drones] || null;
  $('goal').textContent = key(state.units) ? goalText() : 'Pick at least one unit above.';
  $('time').textContent = plan ? clock(plan.T) : '–';
  $('plan').innerHTML = plan ? describe(plan) : key(state.units) ? 'Searching…' : '';
  drawLegend(); drawChart(); drawFull(); drawOpeners(); drawHit(); drawFoe();
  $('coach').disabled = !plan; $('hold').disabled = !plan && !state.hold; $('hold').textContent = state.hold ? 'Stop comparing' : 'Hold this build to compare';
  if (plan !== shown || !state.hold) { if (plan !== shown) pair(); $('heldsay').innerHTML = A && state.hold ? `<span class="dim small">Held: ${esc(state.hold.name)}.</span><br>${insight()} <span class="dim small">Watch both on the map below.</span>` : ''; }
  if (plan !== shown) { shown = plan; say(''); $('trick').hidden = !(plan && plan.steps.some((s) => s.a === TRICK)); drawSteps(); drawMine(); if (plan && state.t === 0 && !state.playing) state.t = plan.T; loadMap(); }
  tick();
}
$('patch').textContent = E.RULES.patch;
let rs; addEventListener('resize', () => { clearTimeout(rs); rs = setTimeout(() => { drawChart(); drawMine(); drawRace(); drawFoe(); tick(); }, 120); });
pickRace('Terran');
search();
if (document.fonts) document.fonts.ready.then(() => { loadMap(); tick(); });
}
