import json
import time
import urllib.error
import urllib.request

import pytest

from sc2copilot.app.launcher import AWAY, finished
from sc2copilot.app.service import Copilot, pick_player
from sc2copilot.optimizer.server import OptimizerServer, plan_to_build
from sc2copilot.practice.game_client import GameState


class Api:
    state = None

    def poll(self):
        return self.state


class Screen:
    problem = "StarCraft II is not open."

    def window(self):
        return None

    def numbers(self):
        return None


@pytest.fixture
def app(tmp_path):
    made = Copilot(tmp_path, Api(), Screen(), [])
    yield made
    made.do_stop()


def ask(server, name, body=b"{}", **headers):
    request = urllib.request.Request(server.url + "api/" + name, data=body, method="POST", headers=headers)
    try:
        with urllib.request.urlopen(request, timeout=5) as r:
            return r.status, json.loads(r.read())
    except urllib.error.HTTPError as e:
        text = e.read().decode()
        return e.code, json.loads(text) if text.startswith("{") else text


def test_the_page_can_use_the_app(app):
    server = OptimizerServer(app.coach_plan, app)
    try:
        code, all_ = ask(server, "all")
        assert code == 200 and [b["race"] for b in all_["builds"]] == ["Terran"]
        assert ask(server, "settings", b'{"help": "key", "hints": {"money": false}, "nonsense": 1}')[1]["help"] == "key"
        build = all_["builds"][0]["id"]
        assert "on" in ask(server, "start", json.dumps({"id": build}).encode())[1]["message"]
        state = ask(server, "state")[1]
        assert state["coaching"] and state["view"]["clock"] is None
        ask(server, "stop")
        assert not ask(server, "state")[1]["coaching"]
        assert ask(server, "look", b'{"wait": 0}')[1] == {"ok": False, "message": "StarCraft II is not open."}
    finally:
        server.close()


def test_only_listed_things_can_be_called(app):
    server = OptimizerServer(app.coach_plan, app)
    try:
        for name in ("log", "_save", "__init__", "nothing", "../coach"):
            assert ask(server, name)[0] == 404
        assert ask(server, "build", b'{"id": "../settings"}')[0] == 400
        assert ask(server, "review", b'{"file": "../../secret.txt"}')[0] == 400
        assert ask(server, "upload", b"not a replay", **{"X-Name": "x.SC2Replay"})[0] == 400
        bad = server.url.rsplit("/", 2)[0] + "/guess/api/state"
        with pytest.raises(urllib.error.HTTPError):
            urllib.request.urlopen(urllib.request.Request(bad, data=b"{}"), timeout=5)
    finally:
        server.close()


def test_settings_survive_a_restart(app, tmp_path):
    app.do_settings({"player_name": "Someone", "hints": {"red": False}})
    again = Copilot(tmp_path, Api(), Screen(), [])
    assert again.settings["player_name"] == "Someone"
    assert again.settings["hints"]["red"] is False and again.settings["hints"]["money"] is True
    assert again.settings["hints_vs_people"] is False


def test_removed_builds_are_kept_in_a_folder(app, tmp_path):
    build = app.do_all()["builds"][0]["id"]
    app.do_delete_build({"id": build})
    assert app.do_all()["builds"] == [] and list((tmp_path / "deleted builds").glob("*.json"))


def test_a_terran_build_from_the_page_is_speakable_and_scored():
    build = plan_to_build({"name": "x", "race": "Terran", "steps": [
        {"a": "Depot", "t": 17, "u": 14}, {"a": "Reactor:Factory", "t": 120, "u": 20}, {"a": "Marine", "t": 130, "u": 21, "n": 2}]})
    assert build.race == "Terran"
    assert [(s.action, s.kind, s.spoken_cue) for s in build.steps] == [
        ("SupplyDepot", "build", "Depot"), ("Reactor for the Factory", "note", "Reactor for the Factory"), ("Marine", "build", "Marines")]


def test_closing_the_window_ends_the_app_unless_it_is_coaching_a_running_game(app):
    now = time.monotonic()
    app.seen = now
    assert not finished(app, now)
    app.seen = now - AWAY - 1
    assert finished(app, now)
    app._start(app.do_all()["builds"][0]["id"])
    app.last_state = GameState(False)
    assert not finished(app, now)
    app.last_state = None  # StarCraft II was closed
    assert finished(app, now)


def test_reviews_look_at_your_side():
    players = [{"name": "A", "race": "Zerg"}, {"name": "<clan> Me", "race": "Terran"}]
    assert pick_player(players, "me", "Zerg")[0]["name"] == "<clan> Me"
    assert pick_player(players, "", "Terran")[0]["race"] == "Terran"
    assert pick_player(players, "", "")[0]["name"] == "A"
