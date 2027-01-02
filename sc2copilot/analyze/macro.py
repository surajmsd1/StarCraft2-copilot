"""How well the money was spent, from a replay, and the one thing to fix next.

Everything here is read from the replay after the game: the bank and supply are
recorded in it about every seven seconds.
"""

from __future__ import annotations

from typing import List, Optional

from ..models import FRAMES_PER_SECOND, Build, format_time
from ..practice.announce import humanize
from ..practice.hints import money_limit
from .compare import WORKER_ACTIONS, Comparison

UNTIL = 480.0  # judge the first eight minutes: later games differ too much
# worker counts to aim for. Terran and Protoss are what good players in patch 5.0.15
# replays had; Zerg is a round goal for learning players.
WORKERS = {"Zerg": {180: 28, 300: 45}, "Terran": {180: 22, 300: 34}, "Protoss": {180: 25, 300: 42}}


def bank_points(replay, pid: int) -> List[tuple]:
    """[(second, minerals, gas, supply used, supply made, workers)]"""
    return [(e.frame / FRAMES_PER_SECOND, int(e.minerals_current), int(e.vespene_current),
             int(round(e.food_used)), min(200, int(round(e.food_made))), int(e.workers_active_count))
            for e in replay.tracker_events if type(e).__name__ == "PlayerStatsEvent" and e.pid == pid]


def macro(points: List[tuple], race: str) -> Optional[dict]:
    points = [p for p in points if p[0] <= UNTIL]
    if len(points) < 4:
        return None
    floating = blocked = money = 0.0
    spans, worst = [], (0, 0.0)
    for a, b in zip(points, points[1:]):
        dt = b[0] - a[0]
        money += a[1] * dt
        if a[1] > money_limit(a[0]):
            floating += dt
        if a[3] >= a[4] and a[4] < 200:
            blocked += dt
            if spans and abs(spans[-1][1] - a[0]) < 0.5:
                spans[-1][1] = b[0]
            else:
                spans.append([a[0], b[0]])
        if a[1] > worst[0]:
            worst = (a[1], a[0])
    length = points[-1][0] - points[0][0]
    at = lambda t: next((p[5] for p in points if p[0] >= t), None)
    goals = WORKERS.get(race, WORKERS["Zerg"])
    return {
        "length": round(length), "average_bank": round(money / length), "floating": round(floating), "blocked": round(blocked),
        "blocks": [[round(a), round(b)] for a, b in spans], "most": [worst[0], round(worst[1])],
        "workers": [{"t": t, "had": at(t), "goal": g} for t, g in goals.items() if at(t) is not None],
        "points": [[round(p[0]), p[1], p[2], p[5]] for p in points],
    }


def what_to_fix(m: Optional[dict], comparison: Optional[Comparison], race: str) -> dict:
    """The one habit that cost the most this game: {title, why, how}."""
    found = []
    supply = {"Terran": "supply depot", "Protoss": "pylon"}.get(race, "overlord")
    if m:
        if m["blocked"] >= 10:
            spans = ", ".join(f"{format_time(a)} to {format_time(b)}" for a, b in m["blocks"][:3])
            found.append((m["blocked"] * 2.2, "Do not get supply blocked",
                          f"You could not make anything for about {m['blocked']} seconds ({spans}).",
                          f"Start the next {supply} when you have 2 supply left early on, and 6 to 8 left after 4:00."))
        if m["floating"] >= 20:
            found.append((m["floating"] * 1.0, "Spend your money",
                          f"You sat on too many minerals for {m['floating']} seconds. The most was {m['most'][0]} at {format_time(m['most'][1])}.",
                          {"Zerg": "Every time you look up and see more than 300, make drones or army. No larva means you need another queen or hatchery.",
                           "Terran": "Every time you see more than 300, queue a round of units. If it keeps happening, add a barracks.",
                           "Protoss": "Every time you see more than 300, warp in a round. If it keeps happening, add a gateway."}.get(race, "")))
        for w in m["workers"]:
            short = w["goal"] - w["had"]
            if short >= 5:
                found.append((short * 5, "Make more workers", f"You had {w['had']} workers at {format_time(w['t'])}. Aim for about {w['goal']}.",
                              "Keep making workers between build steps, until each base has 16 on minerals."))
                break
    if comparison:
        late = [r for r in comparison.results if r.delta and r.delta > 8 and r.planned.action not in WORKER_ACTIONS]
        missed = [r for r in comparison.results if not r.matched and r.planned.kind == "build" and r.planned.action not in WORKER_ACTIONS]
        if late:
            first = min(late, key=lambda r: r.planned.time)
            found.append((min(60, first.delta * 1.6), f"Get your {humanize(first.planned.action)} started on time",
                          f"It was the first step to slip: planned {format_time(first.planned.time)}, done {format_time(first.actual_time)}. Everything after it slips too.",
                          "Know what comes next before you can afford it, and press it the moment the money is there."))
        if missed and len(missed) >= 3:
            found.append((30, "Follow the build to the end", f"{len(missed)} steps never happened, starting with {humanize(missed[0].planned.action)} at {format_time(missed[0].planned.time)}.",
                          "Play it against the computer until you can finish it, then go back to people."))
    if not found:
        return {"title": "Clean game", "why": "Nothing big went wrong in the first eight minutes.",
                "how": "Turn the help down a step, or pick a build with more drones."}
    _, title, why, how = max(found)
    return {"title": title, "why": why, "how": how}


def next_goal(history: List[dict], build: str, help_level: str) -> str:
    """What to do in the next game, from the last few with this build."""
    same = [h for h in history if h.get("build") == build and h.get("total")][-3:]
    good = [h for h in same if h["matched"] >= 0.8 * h["total"] and h.get("late", 99) <= 10]
    if len(good) >= 3:
        return ("You have this build down with every step spoken. Switch help to key steps." if help_level == "all" else
                "Three clean games with key steps only. Switch help to hints only." if help_level == "key" else
                "You can play this without help. Pick a new build, or the same army with more drones.")
    if len(same) < 3 or good:
        left = 3 - len(good)
        return f"Play it until you get {left} more clean game{'s' if left > 1 else ''} (most steps done, within 10 seconds)."
    return "Still slipping after three games. Play the next one against the computer and only try to fix the one thing above."
