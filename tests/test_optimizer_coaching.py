import json
import time
import urllib.error
import urllib.request

from sc2copilot.analyze.compare import compare, render_report
from sc2copilot.models import Build, BuildStep
from sc2copilot.optimizer.server import OptimizerServer, plan_to_build
from sc2copilot.practice.announce import MAX_WAIT, Announcer
from sc2copilot.practice.coach import run_coach

PLAN = {"name": "4 Roaches with 16 drones (2:20)", "patch": "5.0.17", "steps": [
    {"a": "Drone", "t": 0, "u": 12, "n": 1},
    {"a": "SpawningPool", "t": 21.2, "u": 13, "n": 1},
    {"a": "Extractor", "t": 46, "u": 13, "n": 1},
    {"a": "gas", "t": 67.4, "u": None, "n": 3},
    {"a": "Drone", "t": 69, "u": 12, "n": 3},
    {"a": "Roach", "t": 107, "u": 15, "n": 3},
]}


class Recorder:
    def __init__(self):
        self.shown, self.spoken = [], []

    def announce(self, game_time, text, spoken=""):
        self.shown.append((game_time, text))
        self.spoken.append(spoken or text)


def coach(build, times, **kwargs):
    rec, clock = Recorder(), iter(times)
    now = [None]

    def tick():
        now[0] = next(clock, "end")
        return None if now[0] == "end" else now[0]

    run_coach(build, rec, tick, sleep=lambda _: None, should_stop=lambda: now[0] == "end", **kwargs)
    return rec


def seconds(start, stop):
    return [t / 4 for t in range(int(start * 4), int(stop * 4))]


def test_plan_becomes_a_speakable_build():
    build = plan_to_build(PLAN)
    assert build.race == "Zerg"
    assert Build.from_dict(build.to_dict()).to_dict() == build.to_dict()
    rec = coach(build, seconds(0, 120))
    assert "Pool, 21 seconds" in rec.spoken
    assert "3 Roaches, 1 47" in rec.spoken
    assert "Drones to gas" in rec.spoken and "3 Drones" in rec.spoken  # 2s apart: no times


def test_stays_armed_for_the_next_game():
    build = plan_to_build(PLAN)
    rec = coach(build, seconds(0, 120) + [None] * 5 + seconds(0, 120), repeat=True)
    assert sum("Pool at" in text for _, text in rec.shown) == 2
    assert sum("Build complete" in text for _, text in rec.shown) == 2


def test_starting_mid_game_does_not_read_out_the_past():
    rec = coach(plan_to_build(PLAN), seconds(100, 120))
    assert [t for _, t in rec.shown if "Pool" in t or "Extractor" in t] == []
    assert any("Roach" in t for _, t in rec.shown)


def test_voice_joins_waiting_cues_and_drops_old_ones():
    voice = Announcer(use_tts=False)
    now = time.monotonic()
    for item in [(now - MAX_WAIT - 1, "Pool"), (now, "Drone"), (now, "Overlord")]:
        voice._queue.put(item)
    assert voice._next_utterance() == "Drone, Overlord"


def test_review_sums_up_drones():
    planned = plan_to_build(PLAN)
    actual = Build(name="g", race="Zerg", steps=[
        BuildStep(time=2, action="Drone"), BuildStep(time=24, action="SpawningPool"),
        BuildStep(time=75, action="Drone", count=2), BuildStep(time=110, action="Roach", count=3),
        BuildStep(time=60, action="Queen"), BuildStep(time=400, action="Spire")])
    text = render_report(compare(planned, actual))
    assert "Workers: made 3 of the 4 planned, on average 5s late" in text
    assert "MISS" in text and text.count("Drone") == 1  # only the "Drones to gas" chore
    assert "1:00  Queen" in text and "Spire" not in text  # after the plan ended


def test_page_server_round_trip():
    got = []
    server = OptimizerServer(lambda b: got.append(b) or "on")
    try:
        server.page = "<p>hi</p>"
        assert urllib.request.urlopen(server.url, timeout=5).read() == b"<p>hi</p>"

        def post(url, data):
            req = urllib.request.Request(url, data=data, headers={"Content-Type": "application/json"})
            try:
                with urllib.request.urlopen(req, timeout=5) as r:
                    return r.status, json.loads(r.read())
            except urllib.error.HTTPError as e:
                return e.code, None

        assert post(server.url + "coach", json.dumps(PLAN).encode()) == (200, {"message": "on"})
        assert got[0].name == PLAN["name"]
        assert post(server.url + "coach", b"{}")[0] == 400
        root = server.url.split("/", 3)
        assert post("/".join(root[:3]) + "/coach", json.dumps(PLAN).encode())[0] == 404
        assert len(got) == 1
    finally:
        server.close()


def test_upgrades_are_spoken_and_reviewed_by_their_replay_name():
    build = plan_to_build({"name": "x", "steps": [{"a": "ZerglingSpeed", "t": 67, "u": 15, "n": 1}]})
    assert build.steps[0].action == "Metabolic Boost"
    assert build.steps[0].spoken_cue == "Ling speed"
