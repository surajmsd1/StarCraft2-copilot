"""What to call out while you play. Pure rules: numbers in, at most one sentence
out, so every rule can be tested without a game.

The point is to be annoying about the few habits that decide most games (spend
your money, never get supply blocked, keep making things, look at the minimap)
and silent about everything else.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Dict, List, Optional

from ..models import Build

QUIET = 6.0  # seconds between any two hints
STRICT = {"gentle": 1.6, "normal": 1.0, "strict": 0.7}

SUPPLY = {"Zerg": ("overlord", "overlords"), "Terran": ("supply depot", "depots"), "Protoss": ("pylon", "pylons")}
SPEND = {
    "Zerg": ("Spend it on drones or army.", "Still too much. No larva left? Another queen or hatchery."),
    "Terran": ("Queue workers and army.", "Still too much. Add another barracks or a command center."),
    "Protoss": ("Warp in, and keep probes coming.", "Still too much. Add gateways or a nexus."),
}
DEAR = {"Hatchery": 275, "Nexus": 400, "CommandCenter": 400, "SpawningPool": 200}
WORKERS = {"Drone", "SCV", "Probe"}


@dataclass
class Hint:
    kind: str
    text: str
    spoken: str


def money_limit(t: float, level: str = "normal") -> float:
    """How much unspent minerals is fine at this point in the game."""
    base = 300 if t < 180 else 400 if t < 300 else 600 if t < 480 else 800
    return base * STRICT.get(level, 1.0)


class Hinter:
    """Call `numbers` with each screen reading, `red` with each minimap look and
    `tick` every second. Each returns a Hint or None."""

    def __init__(self, build: Optional[Build], race: str, level: str = "normal", on: Optional[dict] = None):
        self.build, self.race, self.level = build, race if race in SUPPLY else "Zerg", level
        self.on = {"money": True, "supply": True, "idle": True, "pace": True, "rounds": True, "minimap": True, "red": True}
        self.on.update(on or {})
        self.reset()

    def reset(self) -> None:
        self._last: Dict[str, float] = {}
        self._any = -99.0
        self._rich_since = self._tight_since = self._still_since = None
        self._rich_count = 0
        self._used = None
        self._previous = None
        self._spots: Dict[tuple, float] = {}
        self._busy_until = -1.0

    def hold(self, until: float) -> None:
        """A build cue is being spoken: no hints before `until`."""
        self._busy_until = max(self._busy_until, until)

    def _say(self, t: float, kind: str, every: float, text: str, spoken: str = "", urgent: bool = False) -> Optional[Hint]:
        if t - self._last.get(kind, -999) < every or t - self._any < QUIET or (t < self._busy_until and not urgent):
            return None
        self._last[kind] = self._any = t
        return Hint(kind, text, spoken or text)

    # ---------- from the screen ----------

    def numbers(self, t: float, minerals: int, gas: int, used: int, cap: int) -> Optional[Hint]:
        last, self._previous = self._previous, (minerals, gas, used, cap)
        # one odd reading is a misread; two alike are believed
        if last is None or abs(last[0] - minerals) > 400 or abs(last[2] - used) > 20 or abs(last[3] - cap) > 32:
            return None
        one, many = SUPPLY[self.race]
        if self._used != used:
            self._used, self._still_since = used, t
        if t < 20:
            return None

        full = used >= cap and cap < 200
        if self.on["supply"] and full:
            hint = self._say(t, "blocked", 9, f"Supply blocked at {used}/{cap}. Make {many} now.",
                             f"Supply blocked. {many.capitalize()}.", urgent=True)
            if hint:
                return hint
        tight = cap < 200 and not full and cap - used <= (1 if used < 40 else 3)
        self._tight_since = (self._tight_since or t) if tight else None
        if self.on["supply"] and tight and t - self._tight_since >= 5:
            hint = self._say(t, "tight", 30, f"{used}/{cap} supply. Is the next {one} on the way?", f"Check your {one}")
            if hint:
                return hint

        limit = money_limit(t, self.level)
        if used >= 185:
            limit *= 2.5
        rich = minerals > limit and not self._saving(t, minerals)
        if not rich:
            self._rich_since, self._rich_count = None, 0
        else:
            self._rich_since = self._rich_since or t
        if self.on["money"] and rich and not full and t - self._rich_since >= 3:
            first, again = SPEND[self.race]
            tail = again if self._rich_count >= 2 else first
            hint = self._say(t, "money", 14, f"{minerals} minerals unspent. {tail}", f"{round(minerals, -1)} minerals. {tail}")
            if hint:
                self._rich_count += 1
                return hint
        if self.on["money"] and gas > max(300, limit * 1.1) and not full:
            hint = self._say(t, "gas", 40, f"{gas} gas unspent. Upgrades, tech, or units that cost gas.",
                             f"{round(gas, -1)} gas. Upgrades or tech.")
            if hint:
                return hint

        if (self.on["idle"] and self._still_since is not None and t - self._still_since >= 18
                and minerals >= 150 and not full and used < 190 and not self._saving(t, minerals)):
            hint = self._say(t, "idle", 20, f"Supply has been {used} for {t - self._still_since:.0f} seconds. Make something.",
                             "Nothing is being made. Make something.")
            if hint:
                return hint

        want = self._planned_supply(t - 6)
        if self.on["pace"] and want and want - used >= 4:
            return self._say(t, "pace", 60, f"{want - used} supply behind the build ({used}, planned {want}).",
                             f"{want - used} supply behind the build")
        return None

    def red(self, t: float, cells: set, where) -> Optional[Hint]:
        """cells: minimap squares with enemy red; where: turns one into words."""
        new = [c for c in sorted(cells) if t - self._spots.get(c, -999) > 30]
        for c in cells:
            self._spots[c] = t
        if not self.on["red"] or not new or t < 15:
            return None
        spot = where(new[0])
        return self._say(t, "red", 10, f"Red on the minimap, {spot}. Look.", f"Red on the minimap, {spot}", urgent=True)

    # ---------- by the clock alone ----------

    def tick(self, t: float) -> Optional[Hint]:
        end = max((s.time for s in self.build.steps), default=0) if self.build else 0
        if self.on["rounds"] and self.race == "Zerg" and t > max(end, 150):
            hint = self._say(t, "rounds", 29, "Inject your hatcheries.", "Inject")
            if hint:
                return hint
        if self.on["minimap"] and t > 100:
            return self._say(t, "minimap", 40, "Look at the minimap.", "Minimap")
        return None

    # ---------- the plan ----------

    def _saving(self, t: float, minerals: int) -> bool:
        """Money kept for something dear that the build wants soon is fine."""
        if not self.build:
            return False
        return any(DEAR.get(s.action, 0) and -8 <= s.time - t <= 15 and minerals <= DEAR[s.action] + 150 for s in self.build.steps)

    def _planned_supply(self, t: float) -> Optional[int]:
        best = None
        for s in self.build.sorted_steps() if self.build else []:
            if s.time > t:
                return best
            if s.supply is not None:
                best = s.supply
        return None  # the plan is over


def key_steps(build: Build) -> List:
    """The steps worth hearing once you know a build: no workers, supply or repeats."""
    skip = WORKERS | {"Overlord", "SupplyDepot", "Pylon", "Supply Depot"}
    out, seen = [], set()
    for s in build.sorted_steps():
        if s.action in skip or (s.action in seen and s.action not in DEAR and s.kind == "build"):
            continue
        seen.add(s.action)
        out.append(s)
    return out
