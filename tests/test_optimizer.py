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
