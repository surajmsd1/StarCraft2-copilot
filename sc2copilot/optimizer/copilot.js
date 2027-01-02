/* Tabs, the guided start, and the Practice and Review tabs. Talks to the app through POST api/<name>;
 * in the online copy (IN_APP false) those two tabs explain how to get the app instead. */
{
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');
const clock = (t) => { t = Math.max(0, Math.round(t)); return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0'); };
const mem = { get: (k) => { try { return localStorage.getItem('sc2c-' + k); } catch (e) { return null; } }, set: (k, v) => { try { localStorage.setItem('sc2c-' + k, v); } catch (e) { /* private window */ } } };
let data = { builds: [], settings: {}, review: null, history: [], replays: [] }, live = null, seenVersion = -1, heard = mem.get('heard'), looked = mem.get('looked');

async function api(name, body) {
  const res = await fetch('api/' + name, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
  const out = await res.json(); if (!res.ok) throw new Error(out.message); return out;
}
const tell = (id, text) => { $(id).textContent = text; };
const attempt = async (id, fn) => { try { await fn(); } catch (e) { tell(id, e.message || 'The app did not answer. If you closed it, start it again.'); } };

// ---------- tabs ----------
const VIEWS = [...$('tabs').children].map((b) => b.dataset.v);
function go(view, quiet) {
  if (!VIEWS.includes(view)) view = 'start';
  for (const v of VIEWS) $('v-' + v).hidden = v !== view;
  for (const b of $('tabs').children) b.setAttribute('aria-pressed', b.dataset.v === view);
  if (!quiet) { try { history.replaceState(null, '', '#' + view); } catch (e) { /* framed */ } scrollTo(0, 0); }
  dispatchEvent(new Event('resize')); // graphs and the map measure themselves once visible
  if (view === 'review') drawBank();
}
$('tabs').addEventListener('click', (e) => { if (e.target.dataset.v) go(e.target.dataset.v); });
addEventListener('go', (e) => go(e.detail)); addEventListener('hashchange', () => go(location.hash.slice(1), true));
document.addEventListener('toggle', () => dispatchEvent(new Event('resize')), true); // a fold opened: its graph needs a size

// ---------- start ----------
function drawStart() {
  const s = data.settings, rev = data.review, build = data.builds.find((b) => b.id === s.selected), on = live && live.coaching;
  const steps = [
    ['Plan', 'Pick an army and a drone count, and send the build to the coach.', IN_APP ? build && `Chosen: ${build.name}` : 'Try it here', IN_APP && !!build && build.id !== 'example-proxy-4-reaper', 'plan', 'Open the planner'],
    ['Set up once', 'Hear the voice, switch the game to Fullscreen (Windowed), and check it can read your money.', heard ? looked ? 'Voice and screen checked' : 'Voice checked, screen not yet' : 'Not done yet', !!(heard && looked), 'practice', 'Do the checks'],
    ['Play', 'Start the coach, then play. First against the computer, until three games are clean.', on ? 'The coach is on' : 'The coach is off', !!on, 'practice', on ? 'See the coach' : 'Start the coach'],
    ['Fix one thing', 'After each game the app picks the one habit that cost you the most. Work on only that.', rev ? `${rev.name}: ${rev.fix.title}` : 'No game reviewed yet', !!rev, 'review', 'See the review']];
  $('loop').innerHTML = steps.map(([t, p, st, ok, v, b], i) => `<li class="${ok ? 'done' : ''}"><b>${i + 1}. ${t}${ok ? ' ✓' : ''}</b><p>${p}</p><span class="state">${esc(st || 'Nothing chosen yet')}</span><button data-v="${v}">${b}</button></li>`).join('');
  const h = data.history.slice(-6).reverse();
  $('progress').innerHTML = h.length < 2 ? '' : `<h3>Your last games</h3><table class="steps"><thead><tr><th>Game</th><th>Steps done</th><th>Late</th><th>Supply blocked</th><th>Too much money</th></tr></thead><tbody>${h.map((g) => `<tr><td>${esc(g.file.replace('.SC2Replay', ''))}<br><span class="dim small">${esc(g.when)}</span></td><td>${g.total ? `${g.matched} of ${g.total}` : '–'}</td><td>${g.late == null ? '–' : g.late + 's'}</td><td>${g.blocked == null ? '–' : g.blocked + 's'}</td><td>${g.floating == null ? '–' : g.floating + 's'}</td></tr>`).join('')}</tbody></table>`;
  const at = steps.findIndex((q) => !q[3]), i = at < 0 ? 2 : at;
  $('s-next').textContent = rev && on ? 'See your last review' : steps[i][5]; $('s-next').dataset.v = rev && on ? 'review' : steps[i][4];
  $('drill').innerHTML = rev ? `<b>Next game: ${esc(rev.fix.title.toLowerCase())}.</b> ${esc(rev.fix.how)} ${esc(rev.next)}` : 'Plan a build, hear it called out while you play, then see the one thing to fix. This page walks you through it.';
}
$('loop').addEventListener('click', (e) => { if (e.target.dataset.v) go(e.target.dataset.v); });
$('s-next').onclick = () => go($('s-next').dataset.v);

// ---------- practice ----------
const HELP = { all: ['Every step', 'Every drone, overlord and building is called out. Best for a new build.'], key: ['Key steps', 'Only buildings, bases, upgrades and the first of each unit. For when your hands know the early part.'], hints: ['Hints only', 'No build cues. Only tells you when you float money, get supply blocked or stop making things.'] };
const STRICT = { gentle: 'Relaxed', normal: 'Normal', strict: 'Strict' };
const HINTS = { money: ['Too much money', 'More than about 300 minerals early, 600 later.'], supply: ['Supply', 'When you are blocked, or about to be.'], idle: ['Nothing being made', 'Supply has not moved for 18 seconds.'], pace: ['Behind the build', 'Four or more supply under the plan.'], rounds: ['Injects', 'Every half minute once the build is over. Zerg only.'], minimap: ['Look at the minimap', 'A reminder every 40 seconds.'], red: ['Red on the minimap', 'Says where. Only in games against the computer.'] };
const choices = (id, all, field) => {
  $(id).innerHTML = Object.keys(all).map((k) => `<button data-k="${k}">${Array.isArray(all[k]) ? all[k][0] : all[k]}</button>`).join('');
  $(id).addEventListener('click', (e) => { if (e.target.dataset.k) set({ [field]: e.target.dataset.k }); });
};
choices('c-help', HELP, 'help'); choices('c-strict', STRICT, 'strict');
$('c-hints').innerHTML = Object.entries(HINTS).map(([k, [t, p]]) => `<label class="switch"><input type="checkbox" data-h="${k}"><span><b>${t}</b><br><span class="dim">${p}</span></span></label>`).join('');
$('c-hints').addEventListener('change', (e) => set({ hints: { [e.target.dataset.h]: e.target.checked } }));
const set = (d) => attempt('c-say', async () => { data.settings = await api('settings', d); drawPractice(); drawStart(); if (live && live.view && live.view.clock != null) tell('c-say', 'Saved. Changes start with the next game.'); });
for (const [id, field] of [['c-people', 'hints_vs_people'], ['c-speak', 'speak'], ['c-overlay', 'overlay']]) $(id).addEventListener('change', (e) => set({ [field]: e.target.checked }));
$('c-name').addEventListener('change', (e) => set({ player_name: e.target.value.trim() })); $('c-voice').addEventListener('change', (e) => set({ voice: e.target.value })); $('c-early').addEventListener('change', (e) => set({ extra_lead: +e.target.value }));
$('c-build').addEventListener('change', (e) => set({ selected: e.target.value }));
function drawPractice() {
  const s = data.settings;
  $('c-build').innerHTML = '<option value="">No build, live hints only</option>' + data.builds.map((b) => `<option value="${esc(b.id)}">${esc(b.name)}${b.race ? ` (${b.race})` : ''}</option>`).join(''); $('c-build').value = s.selected || '';
  for (const [id, v] of [['c-help', s.help], ['c-strict', s.strict]]) for (const b of $(id).children) b.setAttribute('aria-pressed', b.dataset.k === v);
  $('c-about').textContent = (HELP[s.help] || HELP.all)[1];
  for (const i of $('c-hints').querySelectorAll('input')) i.checked = !!(s.hints || {})[i.dataset.h];
  $('c-people').checked = s.hints_vs_people; $('c-speak').checked = s.speak; $('c-overlay').checked = s.overlay; $('c-early').value = String(s.extra_lead || 0);
  if (document.activeElement !== $('c-name')) $('c-name').value = s.player_name || '';
  $('b-list').innerHTML = data.builds.map((b) => `<li><span>${esc(b.name)}<br><span class="dim small">${b.race || 'Any race'}, ${b.steps} steps, until ${clock(b.length)}</span></span><button data-del="${esc(b.id)}">Remove</button></li>`).join('') || '<li>None yet.</li>';
  const keep = $('i-replay').value; $('i-replay').innerHTML = `<option value="">${data.replays.length ? 'Choose a game' : 'No replay folder found. Pick a file below'}</option>` + data.replays.map((r) => `<option value="${esc(r.file)}">${esc(r.name)}, ${esc(r.when)}</option>`).join(''); $('i-replay').value = keep;
}
$('c-go').onclick = () => attempt('c-say', async () => { const out = live && live.coaching ? await api('stop') : await api('start', { id: $('c-build').value }); tell('c-say', out.message); await poll(); });
$('t-voice').onclick = () => attempt('o-voice', async () => { const out = await api('test_voice'); tell('o-voice', out.message); if (out.ok) { heard = '1'; mem.set('heard', 1); drawStart(); } });
$('t-look').onclick = () => attempt('o-look', async () => { tell('o-look', 'Click into the game now…'); const out = await api('look', { wait: 6 }); $('o-look').innerHTML = (out.picture ? `<img alt="What the coach sees" src="${out.picture}">` : '') + esc(out.message); if (out.ok) { looked = '1'; mem.set('looked', 1); drawStart(); } });
$('b-folder').onclick = () => attempt('i-say', () => api('open_folder'));
$('b-list').addEventListener('click', (e) => { const id = e.target.dataset.del; if (id) attempt('i-say', async () => { tell('i-say', (await api('delete_build', { id })).message); await reload(); }); });
async function who(file) {
  tell('i-say', 'Reading the replay…'); $('i-who').innerHTML = ''; const out = await api('players', { file }); tell('i-say', 'Whose build do you want?');
  $('i-who').innerHTML = out.players.map((p) => `<button data-p="${esc(p.name)}">${esc(p.name)} (${esc(p.race)})${p.name === out.me ? ', you' : ''}</button>`).join(''); $('i-who').dataset.file = file;
}
$('i-replay').addEventListener('change', (e) => { if (e.target.value) attempt('i-say', () => who(e.target.value)); });
$('i-who').addEventListener('click', (e) => { const player = e.target.dataset.p; if (player) attempt('i-say', async () => { tell('i-say', 'Taking the first five minutes…'); const out = await api('import', { file: $('i-who').dataset.file, player }); $('i-who').innerHTML = ''; await reload(); tell('i-say', out.message + ' It is selected above.'); }); });
$('i-file').addEventListener('change', (e) => { const f = e.target.files[0]; if (f) attempt('i-say', async () => { const res = await fetch('api/upload', { method: 'POST', headers: { 'X-Name': encodeURIComponent(f.name) }, body: f }); const out = await res.json(); if (!res.ok) throw new Error(out.message); await who(out.file); }); });

function drawLive() {
  const v = live.view, on = live.coaching;
  tell('live', live.game.text + (on ? '. Coach on' : ''));
  $('c-go').textContent = on ? 'Stop coaching' : 'Start coaching'; $('c-go').classList.toggle('go', !on);
  tell('n-clock', v && v.clock != null ? clock(v.clock) : '–:––');
  tell('n-mode', !on ? 'Coach is off' : v.clock == null ? 'Waiting for a match' : v.mode === 'computer' ? 'Against the computer' : 'Against people');
  tell('n-hint', (v && v.hint) || '');
  $('n-next').innerHTML = v && v.next.length ? v.next.map((s) => `<li><b>${clock(s.t)}</b>${esc(s.label)}</li>`).join('') : on ? '' : '<li>Press Start, then play a match.</li>';
  tell('n-read', !v || v.clock == null ? '' : v.reading ? `On screen: ${v.reading[0]} minerals, ${v.reading[1]} gas, ${v.reading[2]}/${v.reading[3]} supply` : v.problem || (v.learning ? 'Learning what your screen\'s digits look like. Money and supply hints start with the next game.' : v.hints_on ? 'Looking for your minerals…' : 'Live hints are off in this game.'));
  const log = $('c-log'), low = log.scrollTop + log.clientHeight > log.scrollHeight - 30, text = live.lines.join('\n'); if (log.textContent !== text) { log.textContent = text; if (low) log.scrollTop = log.scrollHeight; }
}

// ---------- review ----------
function drawReview() {
  const r = data.review;
  $('r-list').innerHTML = data.replays.map((q) => { const h = data.history.find((x) => x.file === q.file); return `<li><button data-f="${esc(q.file)}" aria-pressed="${!!r && r.file === q.file}"><span>${esc(q.name)}<br><span class="dim small">${esc(q.when)}</span></span><span class="dim">${h ? h.total ? `${h.matched} of ${h.total}` : 'seen' : ''}</span></button></li>`; }).join('') || '<li class="dim">No replays found. They show up here after you play.</li>';
  if (!r) { $('r-top').innerHTML = '<h2 class="lead">No game reviewed yet</h2><p>Play a match, or click one of your games below. You get one thing to fix, and where the time went.</p>'; $('r-steps').innerHTML = $('r-times').innerHTML = ''; tell('r-money', ''); return; }
  const m = r.macro, fact = (b, t) => `<div><b>${b}</b><span class="dim">${t}</span></div>`;
  $('r-top').innerHTML = `<span class="dim">${esc(r.name)}, ${esc(r.when)}. ${esc(r.player)}, ${esc(r.race)} (picked by ${esc(r.how)}).</span><h2 id="fix">${esc(r.fix.title)}</h2><p class="wide" style="font-size:19px">${esc(r.fix.why)} ${esc(r.fix.how)}</p>${r.next ? `<p class="wide dim">${esc(r.next)}</p>` : ''}<div class="facts">`
    + (r.total ? fact(`${r.matched} of ${r.total}`, 'steps done') : '') + (r.late != null ? fact(`${r.late}s`, 'late on average') : '') + (m ? fact(`${m.blocked}s`, 'supply blocked') + fact(`${m.floating}s`, 'with too much money') + m.workers.map((w) => fact(w.had, `workers at ${clock(w.t)}, aim for ${w.goal}`)).join('') : '') + (r.read ? fact(`${r.read.right} of ${r.read.of}`, 'screen readings right') : '') + '</div>';
  $('r-steps').innerHTML = r.steps ? `<table class="steps"><thead><tr><th>Step</th><th>Plan</th><th>You</th><th></th></tr></thead><tbody>${r.steps.map((s) => { const d = s.did == null ? null : Math.round(s.did - s.t); return `<tr><td>${esc(s.name)}</td><td>${clock(s.t)}</td><td>${s.did == null ? '–' : clock(s.did)}</td><td class="${d == null ? 'bad' : d > 10 ? 'mid' : 'good'}">${d == null ? 'not done' : Math.abs(d) <= 5 ? 'on time' : `${Math.abs(d)}s ${d > 0 ? 'late' : 'early'}`}</td></tr>`; }).join('')}</tbody></table><p class="dim">Workers made: ${r.workers.made} of ${r.workers.planned} planned.</p>`
    : `<p>${r.other_race ? `Not scored: you played ${esc(r.race)}, but the chosen build is ${esc(r.other_race)}. Choose a ${esc(r.race)} build in Practice, then click the game again.` : 'No build was chosen, so this is just what you made.'}</p><table class="steps"><tbody>${r.played.map((s) => `<tr><td>${clock(s.t)}</td><td>${esc(s.name)}</td></tr>`).join('')}</tbody></table>`;
  $('r-times').innerHTML = `<table class="steps"><tbody>${r.timings.map((b) => `<tr><td>${clock(b.t)}</td><td>${esc(b.name)}</td><td class="dim">${esc(b.about)}</td></tr>`).join('')}</tbody></table>`;
  tell('r-money', m ? `On average ${m.average_bank} minerals sat unspent. The most was ${m.most[0]} at ${clock(m.most[1])}.` : ''); drawBank();
}
function drawBank() {
  const svg = $('r-bank'), m = data.review && data.review.macro; if (!m) { svg.innerHTML = ''; return; }
  const W = svg.clientWidth || 600, H = 220, p = m.points, end = p[p.length - 1][0], lim = (t) => t < 180 ? 300 : t < 300 ? 400 : t < 480 ? 600 : 800, hi = Math.max(900, ...p.map((q) => q[1])) * 1.05, x = (t) => 4 + t / end * (W - 50), y = (v) => H - 24 - v / hi * (H - 34);
  let s = ''; for (let t = 0; t <= end; t += 60) s += `<line x1="${x(t)}" x2="${x(t)}" y1="0" y2="${H - 22}" stroke="#ffffff1c"/><text x="${Math.max(14, x(t))}" y="${H - 5}" text-anchor="middle" font-size="13" fill="#c3a9c4">${clock(t)}</text>`;
  for (const [a, b] of m.blocks) s += `<rect x="${x(a)}" y="0" width="${Math.max(2, x(b) - x(a))}" height="${H - 22}" fill="#ff6f7d" opacity=".25"/>`;
  s += `<path d="M${p.map((q) => x(q[0]) + ' ' + y(q[1])).join('L')}" fill="none" stroke="var(--min)" stroke-width="4" stroke-linejoin="round"/><path d="M${[0, 179, 181, 299, 301, Math.min(end, 479)].filter((t) => t <= end).map((t) => x(t) + ' ' + y(lim(t))).join('L')}" fill="none" stroke="var(--gold)" stroke-width="2" stroke-dasharray="7 5"/>`;
  s += `<text x="${W - 4}" y="${y(hi / 1.05) + 12}" text-anchor="end" font-size="13" fill="#c3a9c4">${Math.round(hi / 1.05)}</text>${m.blocks.length ? `<text x="6" y="14" font-size="13" fill="#ff6f7d">Red: supply blocked</text>` : ''}`;
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.innerHTML = s;
}
addEventListener('resize', () => drawBank());
$('r-list').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; b.disabled = true; $('r-top').innerHTML = '<h2 class="lead">Reading the replay…</h2>'; api('review', { file: b.dataset.f }).then((r) => { data.review = r; return reload(); }).catch((x) => { $('r-top').innerHTML = `<h2 class="lead">Could not review that game</h2><p>${esc(x.message)}</p>`; b.disabled = false; }); });

// ---------- walkthrough ----------
const TOUR = [['plan', 'presets', 'Start with an army. Click one of these examples.'], ['plan', 'chart', 'Pick how many drones you want. Go straight up from that number to see when everything happens in that build.'], ['plan', 'fullbar', 'These show where one, two and three bases are full. They are good places to stop.'], ['plan', 'coach', 'Happy with it? This hands the build to the voice coach.'],
  ['enemies', 'races', 'Here you learn what the other races do to you, when it lands, and what holds it.'], ...(IN_APP ? [['practice', 'f-setup', 'Do these checks once, so you can hear it and it can read your money.'], ['practice', 'c-go', 'Press this, then play a match. It waits for the game to start and speaks along with it.'], ['review', 'r-top', 'After every game, this is the one thing to work on next.']] : [['practice', 'needapp', 'The coach itself runs in the app on your PC. This tells you how to get it.']])];
let tourAt = -1;
function guide(i) {
  document.querySelectorAll('.spot').forEach((e) => e.classList.remove('spot')); tourAt = i; const box = $('guide'); if (i < 0 || i >= TOUR.length) { box.hidden = true; if (i >= TOUR.length) go('start'); return; }
  const [view, id, text] = TOUR[i]; go(view); const el = $(id); el.classList.add('spot'); el.scrollIntoView({ block: 'center' });
  tell('g-text', text); tell('g-n', `${i + 1} of ${TOUR.length}`); tell('g-next', i === TOUR.length - 1 ? 'Done' : 'Next'); box.hidden = false;
  requestAnimationFrame(() => { const r = el.getBoundingClientRect(), h = box.offsetHeight, below = r.bottom + 16 + h < innerHeight; box.style.left = Math.max(12, Math.min(innerWidth - box.offsetWidth - 12, r.left)) + 'px'; box.style.top = (below ? r.bottom + 16 : Math.max(12, r.top - h - 16 > 60 ? r.top - h - 16 : innerHeight - h - 12)) + 'px'; $('g-next').focus({ preventScroll: true }); });
}
$('tour').onclick = () => guide(0); $('g-next').onclick = () => guide(tourAt + 1); $('g-stop').onclick = () => guide(-1);
addEventListener('keydown', (e) => { if (e.key === 'Escape' && tourAt >= 0) guide(-1); });

// ---------- keeping up with the app ----------
async function reload() { data = await api('all'); seenVersion = data.version; drawPractice(); drawReview(); drawStart(); }
async function poll() {
  try {
    const was = live && live.coaching; live = await api('state'); drawLive();
    if (live.version !== seenVersion) { const fresh = seenVersion >= 0 && data.review; await reload(); if (data.review && (!fresh || fresh.file !== data.review.file) && !$('v-practice').hidden) go('review'); } else if (was !== live.coaching) drawStart();
  } catch (e) { tell('live', 'The app is not answering'); }
}
if (IN_APP) {
  const loop = async () => { await poll(); setTimeout(loop, 1000); }; loop();
  api('voices').then((v) => { $('c-voice').innerHTML += v.voices.map((n) => `<option>${esc(n)}</option>`).join(''); $('c-voice').value = data.settings.voice || ''; }).catch(() => {});
} else {
  document.querySelectorAll('.inapp').forEach((e) => { e.hidden = true; }); $('needapp').hidden = false;
  $('needapp').innerHTML = '<h2 class="lead">The coach runs on your PC</h2><p class="wide">This online copy is for planning and learning enemy attacks. The voice, live hints and reviews need the app, because it has to hear the game clock, read your screen and find your replays.</p><p class="wide">On the PC you play on, double-click <b>SC2Copilot.bat</b>. It updates itself and opens this same page with everything switched on.</p>';
  $('r-top').innerHTML = '<h2 class="lead">Reviews come from your replays</h2><p class="wide">The app reviews every game by itself and shows the one thing to fix. This copy only has the comparison below.</p>';
  drawStart();
}
go(location.hash.slice(1) || 'start', true);
}
