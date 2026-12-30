{
const E = SC2Engine, { D, TRICK } = E;
const $ = (id) => document.getElementById(id);
const clock = (t) => { t = Math.round(t); return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0'); };
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');
const NAMES = { ExtractorTrick: 'Extractor trick', SpawningPool: 'Spawning Pool', RoachWarren: 'Roach Warren', BanelingNest: 'Baneling Nest',
  HydraliskDen: 'Hydralisk Den', LurkerDen: 'Lurker Den', InfestationPit: 'Infestation Pit', UltraliskCavern: 'Ultralisk Cavern',
  GreaterSpire: 'Greater Spire', BroodLord: 'Brood Lord', SwarmHost: 'Swarm Host', EvolutionChamber: 'Evolution Chamber',
  SpineCrawler: 'Spine Crawler', SporeCrawler: 'Spore Crawler' };
const nice = (a) => NAMES[a] || a;
const plural = (a, n) => n === 1 ? nice(a) : a === 'SpawningPool' ? 'Spawning Pools' : a === 'Hatchery' ? 'Hatcheries' : nice(a) + (/ch$/.test(nice(a)) ? 'es' : 's');
const kind = (a) => a === 'Extractor' || a === TRICK ? 'gasc' : E.TECH.has(a) ? 'tech' : ['Drone', 'Overlord', 'Hatchery', 'Queen'].includes(a) ? 'eco' : 'army';
const PRESETS = [['4 roaches', { Roach: 4 }, 16], ['8 roaches', { Roach: 8 }, 20], ['12 zerglings', { Zergling: 12 }, 14],
  ['40 roaches', { Roach: 40 }, 38], ['6 mutalisks', { Mutalisk: 6 }, 30], ['1 brood lord', { BroodLord: 1 }, 24]];
const LO = 10, HI = 66;
const me = GAME && GAME.players.find((p) => p.name === GAME.me && p.started);

const state = { units: { Roach: 4 }, drones: 16, t: 0, mode: 'best', playing: false, wide: false };
try { const s = JSON.parse(localStorage.getItem('zbf') || 'null'); if (s && s.units) Object.assign(state, { units: s.units, drones: s.drones }); } catch (e) {}
let plans = {}, workers = [], cache = {}, plan = null, done = 0, total = 1;

// ---------- search across every drone count, on worker threads ----------
const src = $('engine').textContent + `
;onmessage=(m)=>{const j=m.data;const r=SC2Engine.optimize(j.goal,{evals:j.evals,seed:j.seed,warm:j.warm});postMessage({n:j.goal.drones,list:r&&r.list,id:j.id});};`;
const key = (u) => Object.keys(u).filter((k) => u[k] > 0).sort().map((k) => k + u[k]).join(',');
const LET = ['Drone', 'Overlord', 'Hatchery', 'Extractor', TRICK, 'Queen', ...Object.keys(D).filter((k) => !['Drone', 'Overlord', 'Hatchery', 'Extractor', 'Queen'].includes(k))];
const unpack = (s) => [...s].map((c) => LET[c.charCodeAt(0) - 65]);

function take(n, list) { // keep a plan if it beats what we have, for this drone count and every lower one
  for (let k = n; k >= LO; k--) {
    const r = E.simulate(list, { units: state.units, drones: k }, true);
    if (r.T === Infinity || (plans[k] && plans[k].score <= r.score + 1e-9)) { if (k < n) break; else continue; }
    plans[k] = r;
  }
}
function settle(all) {
  const out = {}, ns = Object.keys(all).map(Number).sort((a, b) => b - a); let above = null;
  for (const n of ns) {
    let p = all[n];
    if (above) { const r = E.simulate(above.list, { units: state.units, drones: n }, true); if (r.T <= p.T + 0.5) p = r; }
    out[n] = above = p;
  }
  return out;
}
function search() {
  workers.forEach((w) => w.terminate()); workers = []; plans = {}; done = 0; total = 1;
  const k = key(state.units);
  if (!k) { render(); return; }
  if (cache[k]) { plans = cache[k]; done = 1; render(); return; }
  if (BAKED[k]) {
    for (const n in BAKED[k]) plans[n] = E.simulate(unpack(BAKED[k][n]), { units: state.units, drones: +n }, true);
    cache[k] = plans = settle(plans); done = 1; render(); return;
  }
  const mine = plans, size = Object.values(state.units).reduce((a, b) => a + b, 0), evals = size > 20 ? 14000 : 24000;
  const near = [...Array(HI - LO + 1).keys()].map((i) => i + LO).sort((a, b) => Math.abs(a - state.drones) - Math.abs(b - state.drones));
  const jobs = near.map((n) => ({ n, pass: 1 })).concat(near.map((n) => ({ n, pass: 2 })));
  total = jobs.length;
  const count = Math.max(1, Math.min(6, (navigator.hardwareConcurrency || 4) - 1));
  const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
  const feed = (w) => {
    const j = jobs.shift(); if (!j) return;
    const warm = [0, 1, -1, 2, -2, 4].map((q) => plans[j.n + q]).filter(Boolean).map((p) => p.list);
    w.postMessage({ goal: { units: state.units, drones: j.n }, evals, seed: j.n * 7 + j.pass, warm });
  };
  for (let i = 0; i < count; i++) {
    const w = new Worker(url); workers.push(w);
    w.onmessage = (m) => {
      if (plans !== mine) return;
      if (m.data.list) take(m.data.n, m.data.list);
      done++; if (done === total) cache[k] = plans = settle(plans);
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

// ---------- chart: when each key moment happens, for every drone count ----------
const LINES = [['Extractor', '--gas'], ['Hatchery', '--min'], ['SpawningPool', '--gold'], ['Queen', '--dim']];
function firstTimes(p) { const o = {}; for (const s of p.steps) if (!(s.a in o)) o[s.a] = s.t; return o; }
function drawChart() {
  const svg = $('chart'), W = svg.clientWidth || 600, H = 300, L = 40, Rr = 14, B = 24, ns = Object.keys(plans).map(Number).sort((a, b) => a - b);
  if (!ns.length) { svg.innerHTML = ''; return; }
  const top = Math.max(...ns.map((n) => plans[n].T)) * 1.05;
  // line the plot up with the slider thumb underneath
  const x = (n) => 8 + (n - LO) / (HI - LO) * (W - 16), y = (t) => H - B - t / top * (H - B - 20);
  const step = top > 420 ? 120 : top > 200 ? 60 : 30;
  let s = '';
  for (let t = step; t < top; t += step) s += `<line x1="0" x2="${W}" y1="${y(t)}" y2="${y(t)}" stroke="#ffffff1c"/>`;
  const path = (f) => { let d = '', pen = false; for (const n of ns) { const t = f(plans[n]); if (t == null) { pen = false; continue; } d += (pen ? 'L' : 'M') + x(n).toFixed(1) + ' ' + y(t).toFixed(1); pen = true; } return d; };
  const area = path((p) => p.T); if (ns.length > 1) s += `<path d="${area}L${x(ns[ns.length - 1])} ${H - B}L${x(ns[0])} ${H - B}Z" fill="#ff8b45" opacity=".12"/>`;
  for (const [a, c] of LINES) s += `<path d="${path((p) => firstTimes(p)[a])}" fill="none" stroke="var(${c})" stroke-width="2" stroke-linejoin="round"/>`;
  s += `<path d="${area}" fill="none" stroke="var(--hot)" stroke-width="4" stroke-linejoin="round"/>`;
  for (let t = step; t < top; t += step) s += `<text x="${W}" y="${y(t) - 5}" text-anchor="end" fill="#e2cfe3" font-size="13" stroke="#331a38" stroke-width="5" paint-order="stroke">${clock(t)}</text>`;
  if (plan) s += `<line x1="${x(state.drones)}" x2="${x(state.drones)}" y1="${y(plan.T)}" y2="${H}" stroke="#fff" stroke-dasharray="3 4"/><circle cx="${x(state.drones)}" cy="${y(plan.T)}" r="8" fill="#fff" stroke="var(--hot)" stroke-width="4"/>`;
  for (let n = LO; n <= HI; n += W < 420 ? 14 : 7) s += `<text x="${Math.max(10, Math.min(W - 10, x(n)))}" y="${H - 6}" text-anchor="middle" fill="#c3a9c4" font-size="13">${n}</text>`;
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.innerHTML = s;
}
const pickDrones = (e) => { const r = $('chart').getBoundingClientRect(); state.drones = Math.round(LO + Math.max(0, Math.min(1, (e.clientX - r.left - 8) / (r.width - 16))) * (HI - LO)); state.t = 0; save(); render(); };
$('chart').addEventListener('pointerdown', pickDrones);
$('chart').addEventListener('pointermove', (e) => { if (e.buttons) pickDrones(e); });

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
$('steps').addEventListener('click', (e) => { const li = e.target.closest('li'); if (li) { setMode('best'); state.t = rows[+li.dataset.i].t; tick(); } });
$('copy').addEventListener('click', () => {
  if (!plan) return;
  const text = goalText() + ' at ' + clock(plan.T) + '\n' + rows.map((r) => `${String(r.u).padStart(3)}  ${clock(r.t)}  ${stepText(r)}`).join('\n');
  navigator.clipboard.writeText(text).then(() => { $('copy').textContent = 'Copied'; }, () => { $('copy').textContent = 'Copy blocked here'; });
  setTimeout(() => { $('copy').textContent = 'Copy build'; }, 1600);
});

// ---------- hand the build to the voice coach (the desktop app serves this page and listens) ----------
const say = (text) => { $('coached').textContent = text; };
$('coach').addEventListener('click', async () => {
  if (!plan) return;
  if (!IN_APP) return say('Voice coaching runs in the SC2 Copilot app. Open the app, press “Build optimizer (Zerg)”, and use this button on the page it opens.');
  say('Sending…');
  const steps = rows.map((r) => ({ a: r.a, t: r.t, u: r.u === '' ? null : r.u, n: CHORES[r.a] ? r.n : amount(r) }));
  try {
    const res = await fetch('coach', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: `${goalText()} (${clock(plan.T)})`, patch: E.RULES.patch, steps }) });
    const out = await res.json(); say(out.message);
  } catch (e) { say('The SC2 Copilot app did not answer. If you closed it, open it and press “Build optimizer (Zerg)” again.'); }
});

const goalText = () => Object.entries(state.units).map(([u, n]) => `${n} ${plural(u, n)}`).join(', ') + ` with ${state.drones} drones`;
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
  if (!unitsAt) { box.innerHTML = `<h2>${title}</h2><p>You never had ${esc(goalText().replace(/ with.*/, ''))} in this game. Try the “Your first attack” goal.</p>`; return; }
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
  const unitsOnly = esc(goalText().replace(/ with.*/, ''));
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
  const layer = new THREE.Group(); scene.add(layer);
  let things = [], bank = null, spanT = 1;

  function load(steps, own) { // turn a list of steps into things that appear on the map
    while (layer.children.length) layer.remove(layer.children[0]); things = [];
    const tags = [], slots = spots(bases[0]), used = { h: 1, e: 0, s: 0, u: 0, l: 0 }, gasSpots = bases.flatMap(gasOf), rally = bases[1] || bases[0], front = Math.atan2(cy - rally[1], cx - rally[0]);
    const show = (o, t0, t1, tag, col, h) => { const v = o.position.clone().add(new THREE.Vector3(0, h || 3.4, 0)); if (tag) { while (tags.some((q) => Math.abs(q.z - v.z - (q.y - v.y) * .7) < 2.9 && Math.abs(q.x - v.x) < 9)) v.y += 1; tags.push(v.clone()); } const l = tag ? label(tag, v, layer, col) : null; things.push({ o, l, t0, t1 }); };
    const creep = (p, t, r) => { const o = new THREE.Mesh(new THREE.CircleGeometry(r, 28), creepM); o.rotation.x = -1.5708; o.position.copy(at(...p)); o.position.y += .35; layer.add(o); things.push({ o, t0: t, t1: t + 25, grow: 1 }); };
    creep(bases[0], -30, 13); show(hatch(at(...bases[0]), layer), -9, -1, 'Main', '#fff', 7);
    const drones = Array(12).fill(0).map((_, i) => ({ t: -1, i }));
    for (const s of steps) {
      const b = D[s.a] ? D[s.a].t : 25, real = own && s.x != null ? [s.x, s.y] : null;
      if (s.a === 'Drone') drones.push({ t: s.t + b, i: drones.length });
      else if (s.a === TRICK) { if (!own) drones.push({ t: s.t + 12, i: drones.length }); }
      else if (s.a === 'Hatchery') { const p = real || bases[used.h] || bases[0]; used.h++; creep(p, s.t + b, 11); show(hatch(at(...p), layer), s.t, s.t + b, used.h === 2 ? 'Natural' : 'Base ' + used.h, '#6cc9f2', 7); }
      else if (s.a === 'Extractor') { const p = real || gasSpots[used.e] || bases[0]; used.e++; const o = put(G.pod, M.gas, at(...p), layer, 1.25); o.position.y += 1.6; show(o, s.t, s.t + b, 'Gas', '#63d98a'); }
      else if (s.a === 'Lair' || s.a === 'Hive') { const o = put(G.dome, M.tech, at(...bases[0]), layer, .75); o.position.y += 2; show(o, s.t, s.t + b, nice(s.a), '#f4cf6a', 9); }
      else if (E.TECH.has(s.a) || (own && real)) { const p = real || slots[used.s % slots.length]; used.s++; const o = put(G.pod, M.tech, at(...p), layer, 1.2); o.position.y += 1.3; show(o, s.t, s.t + b, nice(s.a), '#f4cf6a'); }
      else if (s.a === 'Overlord') { const r = used.l++ * 1.3, o = put(G.lord, M.lord, at(...bases[0]), layer); o.position.add(new THREE.Vector3(Math.cos(r) * 13, 9, Math.sin(r) * 9)); show(o, s.t, s.t + b, ''); }
      else if (D[s.a]) for (let q = 0; q < (D[s.a].n || 1); q++) { const i = used.u++, row = Math.floor(i / 8), k = front + ((i % 8) - 3.5) * .16, r = 9 + row * 2.2, queen = s.a === 'Queen', p = queen ? [bases[0][0] + 5 + i % 3, bases[0][1] - 5] : [rally[0] + Math.cos(k) * r, rally[1] + Math.sin(k) * r]; const o = put(G.unit, queen ? M.queen : M.army, at(...p), layer, ['Zergling', 'Baneling'].includes(s.a) ? .6 : queen ? 1.3 : 1); o.position.y += .9; show(o, s.t + b - .1, s.t + b, ''); }
    }
    wide = [0, 0, 0, .16, .24, .3, .3][Math.min(6, used.h)];
    for (const w of drones) { const o = put(G.dot, M.drone, at(...bases[0]), layer); things.push({ o, t0: w.t, drone: w.i }); }
  }
  const mines = bases.slice(0, 4).map((b) => ({ b: at(...b), m: T.minerals.filter((p) => d2(p, b) < 130).map((p) => at(...p)) }));
  let wide = 0; const seen = () => Math.max(zoom, wide);
  function draw(t) {
    let live = 0, open = 1; for (const x of things) if (x.l && /Group/.test(x.o.type) && x.t1 > 0 && t >= x.t1) open++;
    for (const x of things) {
      x.o.visible = t >= x.t0; if (x.l) x.l.visible = x.o.visible;
      if (!x.o.visible) continue;
      if (x.drone != null) { const i = live++, base = mines[Math.min(open, mines.length) > 1 && i >= 14 ? Math.min(open - 1, 1 + Math.floor((i - 14) / 14)) : 0] || mines[0], m = base.m[i % base.m.length], q = (Math.sin(t * 1.15 + i * 2.4) + 1) / 2; x.o.position.lerpVectors(base.b, m, .3 + q * .62); x.o.position.y += .7; continue; }
      const k = x.t1 > x.t0 ? Math.max(0, Math.min(1, (t - x.t0) / (x.t1 - x.t0))) : 1;
      x.base = x.base || x.o.scale.clone(); x.o.scale.copy(x.base).multiplyScalar(x.grow ? Math.max(.02, k) : .45 + .55 * k);
      if (x.l) x.l.material.opacity = k < 1 ? .75 : 1;
    }
    paint();
  }
  let turn = 0, zoom = 0;
  function paint() {
    const w = view.clientWidth, h = view.clientHeight; if (renderer.domElement.width !== Math.round(w * renderer.getPixelRatio()) || renderer.domElement.height !== Math.round(h * renderer.getPixelRatio())) renderer.setSize(w, h);
    cam.aspect = w / h; const m = at(...bases[0]), n = at(...(bases[1] || bases[0])), focus = m.clone().lerp(n, .5).lerp(new THREE.Vector3(0, 0, 4), zoom || wide * 1.3), narrow = Math.max(1, 1.35 / cam.aspect), dist = (66 + seen() * 152) * narrow, tilt = .98;
    cam.position.set(focus.x + Math.sin(turn) * Math.cos(tilt) * dist, focus.y + Math.sin(tilt) * dist, focus.z + Math.cos(turn) * Math.cos(tilt) * dist); cam.lookAt(focus); cam.updateProjectionMatrix();
    scene.fog.near = dist * 1.2; scene.fog.far = dist * 2.6; renderer.render(scene, cam);
  }
  let drag = null; view.addEventListener('pointerdown', (e) => { drag = [e.clientX, turn]; view.setPointerCapture(e.pointerId); }); view.addEventListener('pointermove', (e) => { if (drag) { turn = drag[1] - (e.clientX - drag[0]) * .006; paint(); } }); view.addEventListener('pointerup', () => { drag = null; });
  new ResizeObserver(() => paint()).observe(view);
  return { load, draw, zoom: (z) => { zoom = z; turn = 0; paint(); } };
})();
$('mapnote').textContent = map3 ? `${GAME.map}, turned so ${me ? 'your' : 'one player’s'} main is at the top and expansions run downwards. Ground height is rebuilt from ${GAME.terrain.heights.length} clicks in the replay, so spots nobody clicked are dark. Drag to turn.` : 'The 3D map needs a replay and WebGL.';
if (!me) $('m-mine').hidden = true;

// ---------- playback ----------
const span = () => state.mode === 'mine' ? Math.max(plan ? plan.T : 0, reached(state.units, 0) || 0, 60) : plan ? plan.T : 60;
function setMode(m) { if (state.mode === m) return; state.mode = m; $('m-best').setAttribute('aria-pressed', m === 'best'); $('m-mine').setAttribute('aria-pressed', m === 'mine'); loadMap(); tick(); }
function loadMap() { $('scrub').max = span(); if (map3 && plan) map3.load(state.mode === 'mine' ? me.started.filter((s) => s.a !== TRICK && s.t <= span()) : plan.steps, state.mode === 'mine'); }
function tick() {
  state.t = Math.max(0, Math.min(state.t, span())); $('scrub').value = state.t; $('clock').textContent = clock(state.t);
  let b = null, list;
  if (state.mode === 'mine') { for (const s of me.stats) if (s[0] <= state.t) b = { m: s[1], g: s[2], d: s[3], u: s[4], c: s[5] }; list = me.started; }
  else if (plan) { b = state.t >= plan.T - .01 ? plan.curve[plan.curve.length - 1] : plan.curve[Math.min(plan.curve.length - 2, Math.floor(state.t / 2))]; list = plan.steps; }
  $('bank').textContent = b ? `${Math.max(0, Math.round(b.m))} minerals, ${Math.round(b.g)} gas, ${b.d} drones, ${b.u}/${b.c} supply` : '';
  const n = (list || []).find((s) => s.t > state.t); $('next').textContent = n ? `Next: ${nice(n.a)} at ${clock(n.t)}` : 'All started, units hatching';
  let now = -1; if (state.mode === 'best') rows.forEach((r, i) => { if (r.t <= state.t + .01) now = i; });
  [...$('steps').children].forEach((li, i) => li.classList.toggle('now', i === now && (state.playing || state.t > 0)));
  if (map3 && plan) map3.draw(state.t);
}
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
  plan = plans[state.drones] || null;
  $('goal').textContent = key(state.units) ? goalText() : 'Pick at least one unit above.';
  $('time').textContent = plan ? clock(plan.T) : '–';
  $('plan').innerHTML = plan ? describe(plan) : key(state.units) ? 'Searching…' : '';
  drawChart();
  $('coach').disabled = !plan;
  if (plan !== shown) { shown = plan; say(''); $('trick').hidden = !(plan && plan.steps.some((s) => s.a === TRICK)); drawSteps(); drawMine(); if (plan && state.t === 0 && !state.playing) state.t = plan.T; loadMap(); }
  tick();
}
$('legend').innerHTML = [['Goal reached', '--hot'], ...LINES.map((l) => ['First ' + nice(l[0]), l[1]])].map((l) => `<span><i style="background:var(${l[1]})"></i>${l[0]}</span>`).join('');
$('patch').textContent = E.RULES.patch;
let rs; addEventListener('resize', () => { clearTimeout(rs); rs = setTimeout(() => { drawChart(); drawMine(); }, 120); });
search();
if (document.fonts) document.fonts.ready.then(() => { loadMap(); tick(); });
}
