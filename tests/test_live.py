import json

import pytest

from png import load
from sc2copilot.analyze.macro import macro, next_goal, what_to_fix
from sc2copilot.models import Build, BuildStep
from sc2copilot.practice.game_client import GameState
from sc2copilot.practice.hints import Hinter, key_steps, money_limit
from sc2copilot.practice.screen import DigitReader, Picture, place, red_spots
from sc2copilot.practice.session import Session, my_race, only_computers

ME, AI, HUMAN = ({"name": "Me", "type": "user", "race": "Zerg"}, {"name": "A.I.", "type": "computer", "race": "Terr"},
                 {"name": "Them", "type": "user", "race": "Prot"})
BUILD = Build(name="b", race="Zerg", steps=[
    BuildStep(0, "Drone", supply=12), BuildStep(20, "SpawningPool", supply=13), BuildStep(40, "Overlord", supply=14),
    BuildStep(60, "Hatchery", supply=17), BuildStep(90, "Roach", supply=22, count=2), BuildStep(96, "Roach", supply=26)])


# ---------- reading the screen ----------

@pytest.mark.parametrize("name,height,want", [
    ("numbers_1080", 1080, (457, 88, 23, 30)), ("numbers_blocked", 1080, (1620, 305, 62, 62)), ("numbers_1440", 1440, (75, 0, 12, 14))])
def test_reads_the_numbers(name, height, want):
    r = DigitReader().read(load(name), height)
    assert (r.minerals, r.gas, r.used, r.cap) == want


def test_an_empty_picture_reads_as_nothing():
    assert not DigitReader().read(Picture(400, 50, bytes(400 * 50 * 4)), 1080).ok


def test_learns_the_digits_of_this_screen_from_a_replay(tmp_path):
    own = tmp_path / "digits.json"
    r = DigitReader(own)
    right = dict(r.known)
    order = sorted(right)
    r.known = {d: right[order[(i + 3) % len(order)]] for i, d in enumerate(order)}  # every digit looks like another
    seen = [("numbers_1080", 1080, (457, 88, 23, 30)), ("numbers_blocked", 1080, (1620, 305, 62, 62)), ("numbers_1440", 1440, (75, 0, 12, 14))] * 4
    samples, truth = [], []
    for i, (name, height, numbers) in enumerate(seen):
        samples.append((i * 7.0 + 0.4, r.read(load(name), height).groups))
        truth.append((i * 7.0, *numbers))
    assert r.check(samples, truth)[0] == 0
    assert r.learn(samples, truth) == (12, 12)
    assert DigitReader(own).read(load("numbers_1080"), 1080).minerals == 457  # kept for next time


def test_red_on_the_minimap():
    w, h = 240, 240
    px = bytearray(bytes((30, 40, 20, 255)) * (w * h))
    for y in range(200, 206):
        for x in range(20, 26):
            px[(y * w + x) * 4:(y * w + x) * 4 + 3] = bytes((10, 15, 230))
    spots = red_spots(Picture(w, h, bytes(px)))
    assert [place(s) for s in spots] == ["bottom left"]


# ---------- what it says ----------

def feed(h, t0, t1, minerals, gas=0, used=20, cap=30):
    got = []
    for t in range(t0, t1):
        hint = h.numbers(t, minerals, gas, used, cap)
        if hint:
            got.append((t, hint.kind, hint.spoken))
    return got


def test_too_much_money_is_called_out_and_not_every_second():
    got = feed(Hinter(None, "Zerg"), 100, 130, 450)
    assert got[0][1] == "money" and "450 minerals" in got[0][2]
    assert len([g for g in got if g[1] == "money"]) <= 3
    assert feed(Hinter(None, "Zerg"), 100, 110, 250, used=20) == []


def test_strictness_moves_the_limit():
    assert money_limit(100, "strict") < money_limit(100) < money_limit(100, "gentle")


def test_supply_block_names_the_right_building():
    for race, word in (("Zerg", "overlords"), ("Terran", "depots"), ("Protoss", "pylons")):
        assert word in feed(Hinter(None, race), 100, 105, 100, used=30, cap=30)[0][2].lower()
    assert feed(Hinter(None, "Zerg"), 700, 705, 100, used=200, cap=200) == []


def test_saving_for_a_hatchery_is_not_floating():
    quiet = Hinter(BUILD, "Zerg", on={"idle": False, "pace": False})
    assert feed(quiet, 50, 62, 320, used=17) == []


def test_one_misread_is_ignored():
    h = Hinter(None, "Zerg", on={"idle": False})
    feed(h, 100, 103, 100)
    assert h.numbers(103, 9100, 0, 20, 30) is None
    assert feed(h, 104, 112, 100) == []


def test_behind_the_build():
    assert ("pace" in [g[1] for g in feed(Hinter(BUILD, "Zerg"), 80, 90, 50, used=12, cap=30)])


def test_switched_off_hints_stay_off():
    off = {k: False for k in ("money", "supply", "idle", "pace", "rounds", "minimap", "red")}
    h = Hinter(BUILD, "Zerg", on=off)
    assert feed(h, 100, 140, 2000, used=30, cap=30) == [] and all(h.tick(t) is None for t in range(100, 300))


def test_key_steps_leave_out_workers_overlords_and_repeats():
    assert [s.action for s in key_steps(BUILD)] == ["SpawningPool", "Hatchery", "Roach"]


# ---------- a whole session ----------

class Voice:
    def __init__(self):
        self.lines = []

    def announce(self, t, text, spoken=""):
        self.lines.append((t, text))

    def say(self, text):
        self.lines.append((None, text))


class Screen:
    problem = ""

    def __init__(self, shots):
        self.shots, self.looks = shots, 0

    def numbers(self):
        self.looks += 1
        return self.shots(self.looks), 1080.0

    def minimap(self):
        return Picture(60, 60, bytes(60 * 60 * 4))


def session(players, shots, **settings):
    s = Session(BUILD, Voice(), None, {"hints": {}, **settings}, lambda line: None, Screen(shots), DigitReader())
    for t in range(1, 40):
        s.step(GameState(True, False, float(t), players))
    return s


def test_money_hints_need_proof_that_the_reading_is_right():
    blocked = load("numbers_blocked")  # 62 of 62 supply can not be the start of a game
    s = session([ME, AI], lambda n: blocked)
    assert not s.trusted and not any("Supply blocked" in line for _, line in s.voice.lines)
    start = load("numbers_1440")
    s = session([ME, AI], lambda n: start if n < 10 else blocked)
    s.screen.numbers  # 12 of 14 was seen first
    assert s.trusted


def test_the_screen_is_left_alone_against_people_unless_asked():
    shot = load("numbers_blocked")
    s = session([ME, HUMAN], lambda n: shot)
    assert s.mode == "people" and s.screen.looks == 0
    assert any("Pool" in line for _, line in s.voice.lines)  # build cues still work
    s = session([ME, HUMAN], lambda n: shot, hints_vs_people=True)
    assert s.screen.looks > 0 and s.hinter.on["red"] is False


def test_help_levels():
    shot = load("numbers_1440")
    say = lambda level: [line for _, line in session([ME, AI], lambda n: shot, help=level).voice.lines]
    assert any("Drone" in x for x in say("all")) and not any("Drone at" in x or x == "Drone" for x in say("key"))
    assert not any("Pool" in x for x in say("hints"))


def test_replays_are_not_coached_and_the_next_game_starts_over():
    s = Session(BUILD, Voice(), None, {}, lambda line: None, None, None)
    s.step(GameState(True, True, 50.0, [ME, AI]))
    assert s.voice.lines == [] and s.clock is None
    for _ in range(2):
        for t in range(1, 30):
            s.step(GameState(True, False, float(t), [ME, AI]))
        s.step(GameState(False))
    assert sum("SpawningPool at" in line for _, line in s.voice.lines) == 2


def test_who_is_playing():
    assert only_computers([ME, AI]) and not only_computers([ME, HUMAN])
    assert my_race([ME, HUMAN], "Them", None) == "Protoss" and my_race([ME, AI], "", BUILD) == "Zerg"


# ---------- after the game ----------

def bank(minerals, used=20, made=30, workers=20):
    return [(t * 7.0, minerals, 0, used, made, workers) for t in range(0, 60)]


def test_the_biggest_problem_is_the_one_thing_to_fix():
    assert what_to_fix(macro(bank(50, used=30, made=30, workers=50), "Zerg"), None, "Zerg")["title"] == "Do not get supply blocked"
    assert what_to_fix(macro(bank(1500, workers=50), "Terran"), None, "Terran")["title"] == "Spend your money"
    assert what_to_fix(macro(bank(50, workers=12), "Zerg"), None, "Zerg")["title"] == "Make more workers"
    assert what_to_fix(macro(bank(50, workers=50), "Zerg"), None, "Zerg")["title"] == "Clean game"


def test_three_clean_games_turn_the_help_down():
    clean = {"build": "x", "matched": 9, "total": 10, "late": 4}
    assert "key steps" in next_goal([clean] * 3, "x", "all")
    assert "2 more" in next_goal([clean], "x", "all")
    assert "against the computer" in next_goal([{**clean, "matched": 2}] * 3, "x", "all")
