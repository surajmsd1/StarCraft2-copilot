"""Everything the app can do, without any window code.

The page (optimizer/page.html) calls these through the local server as
`api/<name>`; methods named `do_<name>` are the whole list. The overlay reads
`overlay_view`. Slow work runs on the calling server thread, so the page just
waits for its answer; the coach and the replay watcher have their own threads.
"""

from __future__ import annotations

import json
import subprocess
import sys
import threading
import time
from datetime import datetime
from pathlib import Path
from typing import Optional

from ..models import Build, format_time
from ..practice.announce import Announcer, humanize
from ..practice.game_client import SC2ClientAPI
from ..practice.screen import DigitReader, GameScreen
from ..practice.session import Session
from ..replay.locate import find_replay_dirs, newest_replay

EXAMPLE = Path(__file__).resolve().parent.parent / "data" / "builds" / "example-proxy-4-reaper.json"
DEFAULTS = {
    "player_name": "", "voice": "", "speak": True, "help": "all", "strict": "normal", "extra_lead": 0,
    "overlay": True, "hints_vs_people": False, "selected": "",
    "hints": {"money": True, "supply": True, "idle": True, "pace": True, "rounds": True, "minimap": True, "red": True},
}


def safe_name(name: str) -> str:
    return "".join(c if c.isalnum() or c in " -_" else "_" for c in name).strip()[:80] or "build"


class Copilot:
    def __init__(self, home: Optional[Path] = None, api=None, screen=None, replay_dirs=None):
        self.home = home or Path.home() / "SC2Copilot"
        self.builds_dir = self.home / "builds"
        self.builds_dir.mkdir(parents=True, exist_ok=True)
        if EXAMPLE.exists() and not (self.builds_dir / EXAMPLE.name).exists():
            (self.builds_dir / EXAMPLE.name).write_text(EXAMPLE.read_text(encoding="utf-8"), encoding="utf-8")
        self.settings = self._load("settings.json", {})
        self.history = self._load("history.json", [])
        self.api = api or SC2ClientAPI(timeout=0.8)
        self.screen = screen or GameScreen()
        self.reader = DigitReader(self.home / "digits.json")
        self.replay_dirs = find_replay_dirs() if replay_dirs is None else replay_dirs
        self.session: Optional[Session] = None
        self.voice: Optional[Announcer] = None
        self.lines: list = []
        self.review: Optional[dict] = None
        self.version = 0  # goes up when builds or reviews change, so the page reloads them
        self.seen = time.monotonic()  # when the page last asked for anything
        self.quitting = False
        self.last_state = None
        self._lock = threading.RLock()
        self._reviewed = newest_replay(self.replay_dirs)

    # ---------- files ----------

    def _load(self, name: str, default):
        try:
            value = json.loads((self.home / name).read_text(encoding="utf-8"))
        except (OSError, ValueError):
            value = default
        if name == "settings.json":
            value = value if isinstance(value, dict) else {}
            return {**DEFAULTS, **value, "hints": {**DEFAULTS["hints"], **(value.get("hints") or {})}}
        return value if isinstance(value, list) else default

    def _save(self, name: str, value) -> None:
        (self.home / name).write_text(json.dumps(value, indent=2), encoding="utf-8")

    def log(self, text: str) -> None:
        with self._lock:
            self.lines.append(text)
            del self.lines[:-400]

    def start_threads(self) -> None:
        threading.Thread(target=self._watch_replays, daemon=True).start()
        threading.Thread(target=self._watch_game, daemon=True).start()

    def _path(self, build_id: str) -> Path:
        path = self.builds_dir / f"{safe_name(build_id)}.json"
        if not path.exists():
            raise ValueError("That build is not in your list any more.")
        return path

    def _replay(self, name: str) -> Path:
        for folder in [*self.replay_dirs, self.home / "imports"]:
            path = folder / Path(name).name
            if path.suffix == ".SC2Replay" and path.exists():
                return path
        raise ValueError("That replay could not be found.")

    # ---------- state ----------

    def do_ping(self, _=None) -> dict:
        return {"ok": True}

    def do_quit(self, _=None) -> dict:
        self.quitting = True
        return {"ok": True}

    def do_state(self, _=None) -> dict:
        s, session = self.last_state, self.session
        if s is None:
            game = {"open": False, "text": "StarCraft II is not running"}
        elif s.in_game:
            game = {"open": True, "text": f"In a {'replay' if s.is_replay else 'game'}, {format_time(s.display_time)}"}
        else:
            game = {"open": True, "text": "StarCraft II is open, in the menus"}
        return {"game": game, "version": self.version, "coaching": session is not None, "view": session.view() if session else None,
                "lines": self.lines[-60:], "can_read": not self.screen.problem.endswith("Windows only."),
                "learned": self.reader.learned}

    def do_all(self, _=None) -> dict:
        builds = []
        for path in sorted(self.builds_dir.glob("*.json"), key=lambda p: -p.stat().st_mtime):
            try:
                b = Build.load(path)
                builds.append({"id": path.stem, "name": b.name, "race": b.race, "steps": len(b.steps),
                               "length": max((s.time for s in b.steps), default=0)})
            except Exception:
                continue
        return {"builds": builds, "settings": self.settings, "review": self.review, "history": self.history[-40:],
                "replays": self._replay_list(), "version": self.version}

    def _replay_list(self) -> list:
        found = [p for d in self.replay_dirs for p in d.glob("*.SC2Replay")]
        found.sort(key=lambda p: -p.stat().st_mtime)
        return [{"file": p.name, "name": p.stem, "when": datetime.fromtimestamp(p.stat().st_mtime).strftime("%a %d %b, %H:%M")} for p in found[:60]]

    def do_settings(self, d: dict) -> dict:
        for k, v in d.items():
            if k == "hints" and isinstance(v, dict):
                self.settings["hints"].update({h: bool(on) for h, on in v.items() if h in DEFAULTS["hints"]})
            elif k in DEFAULTS and k != "hints":
                self.settings[k] = type(DEFAULTS[k])(v)
        self._save("settings.json", self.settings)
        if self.session and {"help", "strict", "hints", "hints_vs_people", "speak", "voice", "extra_lead"} & set(d) and self.session.clock is None:
            self._start(self._coached)  # nothing is running: take the change now
        return self.settings

    # ---------- builds ----------

    def do_build(self, d: dict) -> dict:
        return Build.load(self._path(d["id"])).to_dict()

    def do_delete_build(self, d: dict) -> dict:
        path = self._path(d["id"])
        kept = self.home / "deleted builds"
        kept.mkdir(exist_ok=True)
        path.replace(kept / path.name)
        self.version += 1
        return {"message": "Moved to the 'deleted builds' folder."}

    def do_open_folder(self, _=None) -> dict:
        opener = {"win32": "explorer", "darwin": "open"}.get(sys.platform, "xdg-open")
        subprocess.Popen([opener, str(self.home)])
        return {"message": "Opened."}

    def do_players(self, d: dict) -> dict:
        from ..replay.extract import list_players

        return {"players": list_players(str(self._replay(d["file"]))), "me": self.settings["player_name"]}

    def do_import(self, d: dict) -> dict:
        from ..replay.extract import extract_build

        replay = self._replay(d["file"])
        build = extract_build(str(replay), player=d["player"], until=float(d.get("until") or 300))
        build.name = f"{d['player']} - {replay.stem}"[:80]
        if d.get("me"):
            self.do_settings({"player_name": d["player"]})
        return self.add_build(build)

    def upload(self, name: str, body: bytes) -> dict:
        """A replay file dropped on the page."""
        if not name.endswith(".SC2Replay") or body[:3] != b"MPQ":
            raise ValueError("That is not a StarCraft II replay.")
        folder = self.home / "imports"
        folder.mkdir(exist_ok=True)
        (folder / f"{safe_name(Path(name).stem)}.SC2Replay").write_bytes(body)
        return {"file": f"{safe_name(Path(name).stem)}.SC2Replay"}

    def add_build(self, build: Build) -> dict:
        path = self.builds_dir / f"{safe_name(build.name)}.json"
        build.save(path)
        self.do_settings({"selected": path.stem})
        self.version += 1
        return {"id": path.stem, "message": f"Saved '{build.name}' with {len(build.steps)} steps."}

    # ---------- coach ----------

    def coach_plan(self, build: Build) -> str:
        """A build sent from the planner: save it and coach it."""
        self._start(self.add_build(build)["id"])
        return "Coaching is on. Start a match, and the voice follows the game clock."

    def do_start(self, d: dict) -> dict:
        self._start(d.get("id", ""))
        return {"message": "Coaching is on. Start a match when you are ready."}

    def _start(self, build_id: str) -> None:
        build = Build.load(self._path(build_id)) if build_id else None
        self.do_stop()
        self._coached = build_id
        if build_id and self.settings["selected"] != build_id:
            self.do_settings({"selected": build_id})
        self.voice = Announcer(use_tts=self.settings["speak"], sink=self.log, voice=self.settings["voice"])
        self.session = Session(build, self.voice, self.api, self.settings, self.log, self.screen, self.reader)
        self.log(f"Coach armed with {build.name if build else 'live hints only'}. Nothing happens until a match starts.")
        threading.Thread(target=self.session.run, daemon=True).start()

    def do_stop(self, _=None) -> dict:
        if self.session:
            self.session.stopped = True
            self.session = None
            self.log("Coach stopped.")
        if self.voice:
            self.voice.close()
            self.voice = None
        return {"message": "Coach stopped."}

    def overlay_view(self) -> Optional[dict]:
        s = self.session
        if not s or not self.settings["overlay"] or s.clock is None or self.screen.window() is None:
            return None
        return s.view()

    def do_test_voice(self, _=None) -> dict:
        voice = Announcer(use_tts=True, sink=self.log, voice=self.settings["voice"])
        if not voice.tts_available:
            return {"ok": False, "message": "No speech engine was found on this computer. Cues will only show in the overlay and here."}
        voice.say("Voice check. 450 minerals. Spend it on drones or army.")
        voice.close()
        return {"ok": True, "message": "You should hear a sentence now. Nothing? Check that Windows sound is not muted."}

    def do_voices(self, _=None) -> dict:
        return {"voices": Announcer(use_tts=False).list_voices() if sys.platform != "win32" else Announcer(use_tts=True).list_voices()}

    def do_look(self, d: dict) -> dict:
        """What the coach can read right now. Waits a few seconds, so the game can be brought to the front."""
        for _ in range(int(d.get("wait", 6) * 2)):
            if self.screen.window():
                break
            time.sleep(0.5)
        shot = self.screen.numbers()
        if not shot:
            return {"ok": False, "message": self.screen.problem or "Could not see the game."}
        r = self.reader.read(*shot)
        sure = r.ok and r.cap >= 14 and r.used <= r.cap + 8
        out = {"ok": sure, "picture": shot[0].data_uri()}
        if sure:
            out["message"] = f"Reads {r.minerals} minerals, {r.gas} gas, {r.used}/{r.cap} supply. Does that match the picture?"
        elif r.groups:
            out["message"] = ("It finds the numbers but cannot read them yet. Play one game with the coach on: it learns your"
                              " screen's digits from the replay.")
        else:
            out["message"] = "It cannot find the numbers in this picture. Is a game running, with the top right corner visible?"
        return out

    # ---------- after a game ----------

    def do_review(self, d: dict) -> dict:
        return self._review(self._replay(d["file"]), d.get("build") or self.settings["selected"])

    def _review(self, replay: Path, build_id: str, samples: Optional[list] = None) -> dict:
        import sc2reader

        from ..analyze.compare import WORKER_ACTIONS, compare
        from ..analyze.macro import bank_points, macro, next_goal, what_to_fix
        from ..replay.extract import extract_build, list_players

        planned = None
        try:
            planned = Build.load(self._path(build_id)) if build_id else None
        except (ValueError, OSError):
            pass
        players = list_players(str(replay))
        if not players:
            raise ValueError("No players found in that replay.")
        target, how = pick_player(players, self.settings["player_name"], planned.race if planned else "")
        actual = extract_build(str(replay), player=target["name"], include_workers=True)
        points = bank_points(sc2reader.load_replay(str(replay), load_level=4), target["pid"])
        m = macro(points, target["race"])
        scored = bool(planned and (not planned.race or planned.race.lower() == str(target["race"]).lower()))
        c = compare(planned, actual) if scored else None
        out = {
            "file": replay.name, "name": replay.stem, "player": target["name"], "how": how, "race": target["race"],
            "when": datetime.fromtimestamp(replay.stat().st_mtime).strftime("%a %d %b, %H:%M"),
            "build": planned.name if scored else "", "other_race": planned.race if planned and not scored else "",
            "macro": m, "fix": what_to_fix(m, c, target["race"]),
            "timings": [{"t": b.time, "name": b.name, "about": b.description} for b in actual.benchmarks if b.time <= 600][:14],
            "played": [{"t": s.time, "name": s.label} for s in actual.sorted_steps() if s.time <= 360 and s.action not in WORKER_ACTIONS],
        }
        if c:
            steps = [r for r in c.results if r.planned.action not in WORKER_ACTIONS and r.planned.kind == "build"]
            workers = [r for r in c.results if r.planned.action in WORKER_ACTIONS and r.planned.kind == "build"]
            late = [max(0.0, r.delta) for r in steps if r.delta is not None]
            out["steps"] = [{"name": humanize(r.planned.action), "t": r.planned.time, "did": r.actual_time} for r in steps]
            out["workers"] = {"planned": len(workers), "made": sum(r.matched for r in workers)}
            out["matched"], out["total"] = sum(r.matched for r in steps), len(steps)
            out["late"] = round(sum(late) / len(late), 1) if late else None
        if samples:
            got = self.reader.learn(samples, [p[:5] for p in points])
            if got:
                out["read"] = {"right": got[0], "of": got[1]}
                self.log(f"Screen reading checked against the replay: {got[0]} of {got[1]} right.")
        entry = {"file": replay.name, "when": out["when"], "build": out["build"], "matched": out.get("matched"), "total": out.get("total"),
                 "late": out.get("late"), "floating": m and m["floating"], "blocked": m and m["blocked"], "bank": m and m["average_bank"]}
        self.history = [h for h in self.history if h.get("file") != replay.name] + [entry]
        self._save("history.json", self.history[-200:])
        out["next"] = next_goal(self.history, out["build"], self.settings["help"]) if out["build"] else ""
        self.review = out
        self.version += 1
        return out

    def _watch_replays(self) -> None:
        while not self.quitting:
            time.sleep(4)
            try:
                replay = newest_replay(self.replay_dirs)
                # wait until the game has finished writing the file
                if replay is None or replay == self._reviewed or time.time() - replay.stat().st_mtime < 4:
                    continue
                self._reviewed = replay
                self.log(f"New game: {replay.stem}. Reviewing it.")
                session = self.session
                samples = session.finished_samples if session else None
                self._review(replay, self.settings["selected"], samples)
                self.log("Review ready.")
                fix = self.review["fix"]["title"]
                if self.voice and session:
                    self.voice.say(f"Review ready. Next game: {fix}")
            except Exception as exc:
                self.log(f"Could not review that game: {exc}")

    def _watch_game(self) -> None:
        while not self.quitting:
            self.last_state = self.api.poll()
            time.sleep(1.5)


def pick_player(players: list, me: str, race: str) -> tuple:
    """Whose side to review, and why, so a wrong pick is visible."""
    if me:
        for p in players:
            if me.lower() in str(p["name"]).lower():
                return p, "your name"
    same = [p for p in players if race and str(p["race"]).lower() == race.lower()]
    if len(same) == 1:
        return same[0], f"the only {race} player. Set your name in Practice to be sure"
    return players[0], "the first player. Set your name in Practice to get your own side"
