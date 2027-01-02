import json
import shutil
import subprocess
from pathlib import Path

import pytest

from sc2copilot.optimizer import HERE, build_page
from sc2copilot.optimizer.replay_data import _bases, _first_fight, _supply_blocks

node = pytest.mark.skipif(not shutil.which("node"), reason="needs node")


def run_js(code: str):
    script = f"const E=require({json.dumps(str(HERE / 'engine.js'))});console.log(JSON.stringify((()=>{{{code}}})()))"
    return json.loads(subprocess.run(["node", "-e", script], check=True, capture_output=True, text=True).stdout)


def test_page_is_complete_without_a_replay():
    page = build_page()
    assert "const GAME = null" in page
    assert "/*APP*/" not in page and "/*ENGINE*/" not in page


@node
def test_simulator_matches_a_real_opener():
    # Order and times from a 5.0.17 ladder game.
    order = ["SpawningPool", "Extractor", "Drone", "Drone", "Drone", "Drone", "Overlord", "Zergling",
             "RoachWarren", "Zergling", "Drone", "Zergling", "Hatchery", "Drone", "Roach", "Lair"]  # Lair: drones stayed on gas
    real = {"SpawningPool": 21, "Extractor": 24, "Overlord": 51, "RoachWarren": 71, "Hatchery": 104, "Roach": 121}
    steps = run_js(f"return E.simulate({json.dumps(order)},{{units:{{}},drones:0}},true).steps")
    for s in steps:
        if s["a"] in real:
            assert abs(s["t"] - real[s["a"]]) <= 7, s


@node
def test_finds_a_fast_roach_build_and_more_drones_never_come_sooner():
    r = run_js("return [12,16,24].map(n=>{const r=E.optimize({units:{Roach:4},drones:n},{evals:8000});"
               "return {T:r.T,d:r.drones,roaches:r.have.Roach}})")
    assert r[0]["T"] < 138
    assert r[0]["T"] <= r[1]["T"] <= r[2]["T"]
    assert all(x["roaches"] == 4 for x in r)
    assert r[2]["d"] >= 24


@node
def test_simulation_never_overspends_or_exceeds_supply():
    r = run_js("return E.optimize({units:{Mutalisk:4},drones:20},{evals:3000})")
    assert all(p["m"] > -30 and p["g"] > -1e-6 for p in r["curve"])
    assert all(p["u"] <= p["c"] + 2 for p in r["curve"])  # extractor trick may go over by one or two


def test_supply_block_edges_come_from_real_events():
    stats = [[0, 50, 0, 12, 12, 14], [7, 160, 0, 12, 14, 14], [14, 300, 0, 12, 14, 14], [21, 200, 0, 12, 14, 22]]
    blocks = _supply_blocks(stats, [{"t": 5, "a": "Drone"}], [[18, "Overlord"]])
    assert blocks == [[5, 18, 300]]


def test_first_fight_ignores_lone_deaths():
    assert _first_fight([(60, 50), (200, 150), (210, 100), (215, 75)]) == 200
    assert _first_fight([(60, 50)]) is None


def test_town_hall_sits_beside_its_minerals():
    fields = [(20, 40 + 2 * i) for i in range(8)]
    ((x, y),) = _bases(fields, [(27, 33), (27, 60)])
    assert x > 22 and 40 <= y <= 54


@node
def test_ling_speed_is_a_goal_and_brings_its_own_gas():
    r = run_js("const r=E.optimize({units:{Zergling:12,ZerglingSpeed:1},drones:16},{evals:6000});"
               "return {T:r.T,steps:r.steps.map(s=>[s.a,s.t]),have:r.have}")
    starts = dict((a, t) for a, t in reversed(r["steps"]))
    assert r["have"]["Zergling"] == 12 and r["have"]["ZerglingSpeed"] == 1
    assert "Extractor" in starts
    assert r["T"] >= starts["ZerglingSpeed"] + 78.6 - 0.01


@node
def test_one_building_researches_one_upgrade_at_a_time():
    r = run_js("return E.simulate(['EvolutionChamber'],{units:{Melee1:1,Missile1:1},drones:12},true).steps"
               ".filter(s=>/1$/.test(s.a)).map(s=>s.t)")
    assert abs(r[1] - r[0]) >= 114.2


@node
def test_pointless_steps_are_removed():
    # a Queen started at the very end can not make 12 zerglings any sooner
    r = run_js("const g={units:{Zergling:12},drones:12};const l=['SpawningPool','Drone','Drone','Overlord',"
               "...Array(6).fill('Zergling'),'Queen'];const p=E.prune(l,g);"
               "return [p.includes('Queen'),E.simulate(l,g).T,E.simulate(p,g).T]")
    assert r[0] is False and r[2] <= r[1] + 0.02


@node
@pytest.mark.parametrize("opener", ["one", "pool", "hatch", "hatch2"])
def test_search_can_be_held_to_one_opener(opener):
    got = run_js(f"const r=E.optimize({{units:{{Zergling:12}},drones:24}},{{evals:3000,opener:'{opener}'}});return E.opener(r.list)")
    assert got == opener


@node
def test_solved_examples_match_the_current_rules():
    r = run_js("const b=require(" + json.dumps(str(HERE / "baked.json")) + ");"
               "const L=['Drone','Overlord','Hatchery','Extractor',E.TRICK,'Queen',...Object.keys(E.D).filter(k=>!['Drone','Overlord','Hatchery','Extractor','Queen'].includes(k))];"
               "const o={};for(const k in b){const units={};k.split(',').forEach(q=>{const m=q.match(/(.*?)(\\d+)$/);units[m[1]]=+m[2]});"
               "o[k]=['best',...E.OPENERS].map(p=>{const r=E.simulate([...b[k][p][24]].map(c=>L[c.charCodeAt(0)-65]),{units,drones:24});return [p,r.T,E.opener(r.list)]})}return o")
    assert "Zergling12,ZerglingSpeed1" in r
    for goal, parts in r.items():
        best = parts[0][1]
        for part, time, opener in parts:
            assert time and time >= best - 3, (goal, part)
            assert part == "best" or part == opener, (goal, part, opener)


def run_foes(body: str):
    parts = "".join(f"const {n}=require({json.dumps(str(HERE / f))});" for n, f in
                    (("T", "terran.js"), ("P", "protoss.js"), ("Z", "zergfoe.js"), ("F", "fight.js"), ("H", "foes.json")))
    tools = ("const L=['Drone','Overlord','Hatchery','Extractor',E.TRICK,'Queen',...Object.keys(E.D).filter(k=>!['Drone','Overlord','Hatchery','Extractor','Queen'].includes(k))];"
             "const un=s=>[...s].map(c=>L[c.charCodeAt(0)-65]);"
             "const play=b=>T.BUILDS.includes(b)?T.play(b):P.BUILDS.includes(b)?P.play(b):Z.play(b,E,un(H.orders[b.id]));"
             "const all=[...T.BUILDS,...P.BUILDS,...Z.BUILDS];const find=id=>all.find(b=>b.id===id);")
    return run_js("return (()=>{" + parts + tools + body + "})()")


@node
@pytest.mark.parametrize("build,step,nth,published", [
    ("banshee", "CommandCenter", 1, 157), ("banshee", "Starport", 0, 178), ("banshee", "Cloak", 0, 238),
    ("bc", "FusionCore", 0, 208), ("bc", "Battlecruiser", 0, 255), ("hellbat", "Armory", 0, 216),
    ("drop", "Stim", 0, 182), ("drop", "Medivac", 0, 250),
    ("oracle", "Oracle", 0, 187), ("adepts", "Adept", 5, 257), ("charge", "Immortal", 0, 244),
])
def test_enemy_builds_match_published_timings(build, step, nth, published):
    steps = run_foes(f"return play(find('{build}')).steps.filter(s=>s.a==='{step}').map(s=>s.t)")
    assert abs(steps[nth] - published) <= 40 if build == "charge" else abs(steps[nth] - published) <= 20


@node
def test_enemy_builds_finish_their_order_and_stay_in_supply():
    r = run_foes("return all.map(b=>{const p=play(b);return [b.id,p.stuck||null,Object.keys(p.party).length,"
                 "p.curve.every(c=>c.u<=c.c+1&&c.m>-15&&c.g>-1),p.lands]})")
    assert len(r) == 18 and len({row[0] for row in r}) == 18
    for name, stuck, party, legal, lands in r:
        assert stuck is None and party and legal and 90 < lands < 480, name


@node
def test_fights_come_out_the_way_players_know():
    r = run_foes("const w=(z,t,u)=>F.odds(z,t,u||{}).wins;return ["
                 "w({Roach:8},{Marine:8}),w({Zergling:12},{Hellbat:4}),w({Queen:4},{Battlecruiser:1}),"
                 "w({Roach:20},{Banshee:1}),w({Queen:8},{Banshee:1},{Cloak:1}),w({Queen:8,SporeCrawler:1},{Banshee:1},{Cloak:1}),"
                 "w({Roach:20},{DarkTemplar:1}),w({Roach:20},{VoidRay:1}),w({Roach:8},{Roach:4}),w({Roach:4},{Roach:8})]")
    assert r == [7, 0, 7, 0, 0, 7, 0, 0, 7, 0]


@node
def test_every_suggested_army_holds_and_is_ready_in_time():
    r = run_foes("return all.flatMap(b=>{const p=play(b);return b.hold.map((u,i)=>{const h=(H.holds[b.id]||[])[i];if(!h)return [b.id,i,false];"
                 "const s=E.simulate(un(h.list),{units:h.units,drones:h.n});const o=F.odds(h.units,p.party,p.partyUps);"
                 "return [b.id,JSON.stringify(u),JSON.stringify(u)===JSON.stringify(h.units),s.T<=p.lands+.01,o.wins===o.n&&o.share>=.45]})})")
    assert len(r) >= 40
    for row in r:
        assert all(row[2:]), row


def test_page_has_every_part_and_no_two_things_share_an_id():
    import collections
    import re

    from sc2copilot.optimizer import build_page

    page = build_page()
    assert not re.search(r"/\*[A-Z]{3,}\*/", page)
    body = page[page.index("<body>"):page.index('<script id="engine">')]
    twice = [k for k, n in collections.Counter(re.findall(r'\sid="([^"]+)"', body)).items() if n > 1]
    assert twice == []
    script = (HERE / "copilot.js").read_text(encoding="utf-8") + (HERE / "app.js").read_text(encoding="utf-8")
    used = set(re.findall(r"\$\('([a-z][\w-]*)'\)", script))
    made_later = {"lanes", "engine"}
    assert used - made_later - set(re.findall(r'id="([^"]+)"', body)) == set()
