"""One coaching session: build cues, live hints and the overlay text, all driven
by the game clock. It stays armed from game to game until stopped.

Who it listens to: the clock and the players come from the game's own local API.
Money and supply come from the screen (see screen.py) and only while StarCraft II
is in front. Against people, that reading is off unless `hints_vs_people` is set.
Watching the minimap for red only ever runs in games where every opponent is the
computer: it reports on the opponent, not on your own habits.
"""

from __future__ import annotations

import time
from dataclasses import replace
from typing import Callable, List, Optional

from ..models import Build, format_time
from .announce import speak_time
from .coach import STALE, CueScheduler
from .hints import Hinter, key_steps
from .screen import DigitReader, GameScreen, place, red_spots

HELP = ("all", "key", "hints")  # every step, key steps, live hints only


def only_computers(players: List[dict], me: str = "") -> bool:
    """True when you are the one human in the game."""
    people = [p for p in players if str(p.get("type", "")).lower() != "computer"]
    return len(players) >= 2 and len(people) <= 1


def my_race(players: List[dict], me: str, build: Optional[Build]) -> str:
    names = {"zerg": "Zerg", "terr": "Terran", "terran": "Terran", "prot": "Protoss", "protoss": "Protoss"}
    people = [p for p in players if str(p.get("type", "")).lower() != "computer"]
    mine = [p for p in people if me and me.lower() == str(p.get("name", "")).lower()] or (people if len(people) == 1 else [])
    race = names.get(str(mine[0].get("race", "")).lower(), "") if mine else ""
    return race or (build.race if build and build.race else "Zerg")


class Session:
    def __init__(self, build: Optional[Build], announcer, api, settings: dict, log: Callable[[str], None] = print,
                 screen: Optional[GameScreen] = None, reader: Optional[DigitReader] = None):
        self.build, self.voice, self.api, self.settings, self.log = build, announcer, api, settings, log
        self.screen, self.reader = screen, reader
        self.stopped = False
        self.clock: Optional[float] = None
        self.hint, self.hint_at = "", 0.0
        self.reading = None  # last good (minerals, gas, used, cap)
        self.samples: list = []  # shapes seen this game, for learning after it
        self.finished_samples: list = []
        self.mode = "waiting"
        self.hints_on = False
        self._joined = 0.0
        self._arm()

    def _arm(self) -> None:
        build = self.build
        help_level = self.settings.get("help", "all")
        if build:
            steps = build.sorted_steps() if help_level == "all" else key_steps(build) if help_level == "key" else []
            build = replace(build, steps=steps)
        self.cued = build
        extra = self.settings.get("extra_lead") or 0
        self.scheduler = CueScheduler(build, extra_lead=float(extra)) if build else None
        self.hinter = Hinter(self.build, self.build.race if self.build else "Zerg", self.settings.get("strict", "normal"), self.settings.get("hints"))
        self._proof = 0  # times the known opening supply was read correctly this game
        self._last_look = self._last_map = self._last_tick = -9.0
        self._complete = False

    # ---------- one step of the loop ----------

    def step(self, state) -> None:
        """state: what the game API says now (None when the game is closed)."""
        live = state is not None and state.in_game and not state.is_replay
        if not live:
            if self.clock is not None:  # a game just ended
                self.finished_samples, self.samples = self.samples, []
                self.log("Game over. Coach is ready for the next one.")
                self._arm()
            self.clock, self.reading, self.mode = None, None, "waiting"
            return
        t = state.display_time
        if self.clock is None or t < self.clock - 1:
            self._begin(state, t)
        self.clock = t
        self._cues(t)
        if t - self._last_tick >= 1:
            self._last_tick = t
            self._habits(t)
            if self.hints_on:
                self._look(t)

    def _begin(self, state, t: float) -> None:
        self._arm()
        self.samples = []
        self._joined = t
        alone = only_computers(state.players)
        self.mode = "computer" if alone else "people"
        self.hinter.race = my_race(state.players, self.settings.get("player_name", ""), self.build)
        readable = self.screen is not None and not (self.screen.problem and "Windows only" in self.screen.problem)
        self.hints_on = readable and (alone or bool(self.settings.get("hints_vs_people")))
        self.hinter.on["red"] = alone and self.hinter.on.get("red", True)
        what = "Live hints are on." if self.hints_on else (
            "Live hints are off: this is a game against people." if readable else "Live hints need Windows.")
        self.log(f"Game started at {format_time(t)}, {'against the computer' if alone else 'against people'}. {what}")
        if t < 15:
            self.voice.say("Coach is on")

    def _cues(self, t: float) -> None:
        if not self.scheduler:
            return
        for event in self.scheduler.advance(t):
            s = event.step
            if s.time < t - STALE:
                continue
            label = s.spoken_cue if s.count <= 1 else f"{s.count} {s.spoken_cue}"
            early = s.time - t > 1.5
            if event.warning:
                text, spoken = f"{label} coming up, {format_time(s.time)}", f"{label} coming up"
            else:
                text = f"{label} at {format_time(s.time)}" if early else label
                spoken = f"{label}, {speak_time(s.time)}" if early and not event.crowded else label
            self.voice.announce(t, text, spoken=spoken)
            self.hinter.hold(t + 2.5)
        if self.scheduler.done and not self._complete and self.cued.steps:
            self._complete = True
            self.voice.announce(t, "Build complete. Now keep spending.", spoken="Build complete. Keep spending.")

    def _habits(self, t: float) -> None:
        self._give(t, self.hinter.tick(t))

    def _give(self, t: float, hint) -> None:
        if hint:
            self.hint, self.hint_at = hint.text, t
            self.voice.announce(t, "! " + hint.text, spoken=hint.spoken)

    @property
    def trusted(self) -> bool:
        """Whether its reading of the screen can be believed. Every game opens on
        12 supply out of 14 or 15, so reading that right is the proof. Joining
        late, only digits already learned from a replay will do."""
        return self._proof >= 2 or (self._joined > 25 and self.reader.learned)

    def _look(self, t: float) -> None:
        shot = self.screen.numbers()
        if shot:
            r = self.reader.read(*shot)
            if r.groups and len(self.samples) < 1500:
                self.samples.append((t, r.groups))
            if r.ok and t < 40 and 12 <= r.used <= 15 and r.cap in (14, 15) and r.minerals <= 300:
                self._proof += 1
            if r.ok and self.trusted and 6 <= r.used <= r.cap + 8 and r.cap >= 14:
                self.reading = (r.minerals, r.gas, r.used, r.cap)
                self._give(t, self.hinter.numbers(t, *self.reading))
        if self.hinter.on["red"] and t - self._last_map >= 2:
            self._last_map = t
            pic = self.screen.minimap()
            if pic:
                spots = red_spots(pic)
                if t < 12 and len(spots) > 2:
                    self.hinter.on["red"] = False
                    self.log("Your own units look red on the minimap, so red alerts are off. Press Alt+F in the game to"
                             " switch to green for you and red for enemies.")
                else:
                    self._give(t, self.hinter.red(t, spots, place))

    # ---------- what the page and the overlay show ----------

    def coming_up(self, n: int = 3) -> list:
        if not self.cued:
            return []
        t = self.clock or 0
        return [{"t": s.time, "label": s.spoken_cue if s.count <= 1 else f"{s.count} {s.spoken_cue}", "supply": s.supply}
                for s in self.cued.sorted_steps() if s.time >= t - 1][:n]

    def view(self) -> dict:
        fresh = self.clock is not None and self.clock - self.hint_at < 7
        return {"clock": self.clock, "mode": self.mode, "next": self.coming_up(), "hint": self.hint if fresh else "",
                "reading": self.reading, "hints_on": self.hints_on, "learning": self.hints_on and not self.trusted and (self.clock or 0) > 20, "build": self.build.name if self.build else "",
                "problem": self.screen.problem if self.screen and self.clock is not None else ""}

    def run(self, sleep=time.sleep) -> None:
        while not self.stopped:
            try:
                self.step(self.api.poll())
            except Exception as exc:  # a bad frame must never end the coaching
                self.log(f"Coach hiccup: {exc}")
                sleep(1)
            sleep(0.25)
