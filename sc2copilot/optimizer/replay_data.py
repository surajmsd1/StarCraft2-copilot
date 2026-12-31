"""Pull out of a replay what the build optimizer page needs.

Per player: every production start (in the engine's action names), when each
unit finished, bank/worker/supply over time, supply blocks and the first real
fight. Per map: resource spots, start locations, and terrain height sampled
from click positions (every ground click in a replay carries its height, so no
map file is needed).
"""

from __future__ import annotations

from collections import Counter, defaultdict
from typing import Dict, List, Optional

FPS = 22.4

# tracker name -> (engine action, build seconds)
UNITS = {
    "Drone": ("Drone", 12.1), "Overlord": ("Overlord", 17.9), "Queen": ("Queen", 35.7),
    "Zergling": ("Zergling", 17.1), "Roach": ("Roach", 19.3), "Hydralisk": ("Hydralisk", 23.6),
    "Mutalisk": ("Mutalisk", 23.6), "Corruptor": ("Corruptor", 28.6), "Infestor": ("Infestor", 35.7),
    "SwarmHostMP": ("SwarmHost", 28.6), "Viper": ("Viper", 28.6), "Ultralisk": ("Ultralisk", 39.3),
}
MORPHS = {
    "Ravager": ("Ravager", 8.6), "Baneling": ("Baneling", 14.3), "LurkerMP": ("Lurker", 17.9),
    "BroodLord": ("BroodLord", 24.3), "Lair": ("Lair", 57.1), "Hive": ("Hive", 71.4),
    "GreaterSpire": ("GreaterSpire", 71.4),
}
STRUCTURES = {
    "Hatchery", "Extractor", "SpawningPool", "RoachWarren", "BanelingNest", "HydraliskDen", "Spire",
    "InfestationPit", "UltraliskCavern", "LurkerDenMP", "EvolutionChamber", "SpineCrawler", "SporeCrawler",
}
# tracker name (lower case) -> (engine action, research seconds)
UPGRADES = {
    "zerglingmovementspeed": ("ZerglingSpeed", 78.6), "glialreconstitution": ("RoachSpeed", 78.6),
    "evolvemuscularaugments": ("HydraSpeed", 64.3), "centrificalhooks": ("BanelingSpeed", 78.6),
    "zergmissileweaponslevel1": ("Missile1", 114.3), "zergmeleeweaponslevel1": ("Melee1", 114.3),
    "burrow": ("Burrow", 71.4),
}
RENAME = {"LurkerDenMP": "LurkerDen"}
NOT_ARMY = {"Drone", "Overlord", "Overseer", "Larva", "Egg", "Broodling", "Changeling"}
TOWNHALLS = {"Hatchery", "Nexus", "CommandCenter"}


def _sec(frame: int) -> float:
    return round(frame / FPS, 1)


def load(path: str) -> dict:
    import sc2reader

    r = sc2reader.load_replay(path, load_map=False)
    tracker = r.tracker_events
    data = {
        "map": r.map_name,
        "patch": ".".join(r.release_string.split(".")[:3]),
        "length": _sec(r.frames),
        "date": r.start_time.strftime("%Y-%m-%d") if r.start_time else "",
        "terrain": _terrain(r),
        "players": [],
    }
    for player in r.players:
        entry = {"name": player.name, "race": player.play_race, "won": player.result == "Win"}
        entry["start"] = next(
            ([e.x, e.y] for e in tracker if type(e).__name__ == "UnitBornEvent" and e.frame == 0
             and e.control_pid == player.pid and e.unit_type_name in TOWNHALLS), None)
        if player.play_race == "Zerg":
            entry.update(_zerg(tracker, player))
        data["players"].append(entry)
    if len(data["players"]) != 2 or not all(p["start"] for p in data["players"]):
        raise ValueError("The optimizer needs a 1v1 replay.")
    return data


def _zerg(tracker, player) -> dict:
    pid = player.pid
    started: List[dict] = []
    finished: List[list] = []
    open_sites: Dict[int, dict] = {}
    deaths = []
    stats = []
    zerglings = []

    for e in tracker:
        kind, t = type(e).__name__, _sec(e.frame)
        if kind == "PlayerStatsEvent" and e.pid == pid:
            stats.append([t, e.minerals_current, e.vespene_current, e.workers_active_count,
                          round(e.food_used, 1), round(e.food_made)])
        elif kind == "UnitBornEvent" and e.control_pid == pid and e.frame > 0:
            if e.unit_type_name in UNITS:
                name, build = UNITS[e.unit_type_name]
                finished.append([t, name])
                if name == "Zergling":
                    zerglings.append(t)
                else:
                    started.append({"t": round(max(0.0, t - build), 1), "a": name})
        elif kind == "UnitInitEvent" and e.control_pid == pid and e.unit_type_name in STRUCTURES:
            site = {"t": t, "a": RENAME.get(e.unit_type_name, e.unit_type_name), "x": e.x, "y": e.y}
            open_sites[e.unit_id] = site
            started.append(site)
        elif kind == "UnitDoneEvent" and e.unit_id in open_sites:
            site = open_sites.pop(e.unit_id)
            finished.append([t, site["a"]])
        elif kind == "UnitTypeChangeEvent" and _owner(e.unit) == pid and e.unit_type_name in MORPHS:
            name, build = MORPHS[e.unit_type_name]
            started.append({"t": round(t - build, 1), "a": name})
            finished.append([t, name])
        elif kind == "UpgradeCompleteEvent" and e.pid == pid and e.upgrade_type_name.lower() in UPGRADES:
            name, build = UPGRADES[e.upgrade_type_name.lower()]
            started.append({"t": round(t - build, 1), "a": name})
            finished.append([t, name])
        elif kind == "UnitDiedEvent" and e.unit is not None:
            name = e.unit.name
            if e.unit_id in open_sites:  # cancelled or killed before it finished
                site = open_sites.pop(e.unit_id)
                if site["a"] == "Extractor" and t - site["t"] < 21:
                    site["a"] = "ExtractorTrick"
                else:
                    site["lost"] = True
                continue
            if name in NOT_ARMY or _owner(e.unit) is None:
                continue
            if not getattr(e.unit, "is_building", False):
                value = (getattr(e.unit, "minerals", 0) or 0) + (getattr(e.unit, "vespene", 0) or 0)
                deaths.append((t, value / (2 if name == "Zergling" else 1) or 50))

    zerglings.sort()
    for i in range(0, len(zerglings), 2):  # one egg, two zerglings
        started.append({"t": round(max(0.0, zerglings[i] - 17.1), 1), "a": "Zergling"})
    started.sort(key=lambda s: s["t"])
    finished.sort()

    fight = _first_fight(deaths)
    out = {
        "started": started,
        "finished": finished,
        "stats": stats,
        "blocks": _supply_blocks(stats, started, finished),
        "attack": None,
    }
    if fight:
        army = Counter(n for t, n in finished if t <= fight and n in _ARMY_NAMES)
        for name, source in (("Ravager", "Roach"), ("Baneling", "Zergling"), ("Lurker", "Hydralisk"),
                             ("BroodLord", "Corruptor")):
            army[source] -= army[name]
        out["attack"] = {"t": fight, "units": {k: v for k, v in army.items() if v > 0}}
    return out


_FOOD = {v[0] for v in UNITS.values()} - {"Overlord"}
_ARMY_NAMES = ({v[0] for v in UNITS.values()} | {"Ravager", "Baneling", "Lurker", "BroodLord"}) - {
    "Drone", "Overlord", "Queen"}


def _owner(unit) -> Optional[int]:
    return getattr(getattr(unit, "owner", None), "pid", None)


def _first_fight(deaths, value: float = 300, window: float = 30) -> Optional[float]:
    """When armies first really traded: 300 resources dead inside 30 seconds."""
    deaths = sorted(deaths)
    for i, (t, _) in enumerate(deaths):
        if sum(v for u, v in deaths[i:] if u - t <= window) >= value:
            return t
    return None


def _supply_blocks(stats, started, finished) -> List[list]:
    """[from, to, bank]: no room for a two-supply unit while 150+ minerals sat there.

    The game samples supply every 7 seconds; the edges are tightened with the
    exact moments supply was spent (starts) and added (Overlord/Hatchery done)."""
    runs: List[list] = []
    for i, (t, bank, _gas, _workers, used, cap) in enumerate(stats):
        if cap < 200 and cap - used < 2 and t > 0:
            if runs and runs[-1][3] == i - 1:
                runs[-1][1], runs[-1][3] = t, i
                runs[-1][2] = max(runs[-1][2], bank)
            else:
                runs.append([t, t, bank, i])
    out = []
    for a, b, bank, _ in runs:
        spent = [s["t"] for s in started if a - 7.2 <= s["t"] <= a and s["a"] in _FOOD]
        added = [t for t, n in finished if b <= t <= b + 7.2 and n in ("Overlord", "Hatchery")]
        start, end = (max(spent) if spent else a), (min(added) if added else b)
        if end - start >= 7 and bank >= 150:
            out.append([round(start, 1), round(end, 1), bank])
    return out


def _terrain(r) -> dict:
    fields, geysers = [], []
    for e in r.tracker_events:
        if e.frame > 0:
            break
        if type(e).__name__ == "UnitBornEvent" and e.control_pid == 0:
            if "MineralField" in e.unit_type_name:
                fields.append((e.x, e.y))
            elif "Geyser" in e.unit_type_name:
                geysers.append((e.x, e.y))
    heights: Dict[tuple, List[float]] = defaultdict(list)
    for e in r.game_events:
        loc = getattr(e, "location", None)
        if loc and len(loc) == 3 and loc[2] and (loc[0] or loc[1]):
            heights[(round(loc[0]), round(loc[1]))].append(loc[2] / 4096)
    return {
        "minerals": fields,
        "geysers": geysers,
        "bases": _bases(fields, geysers),
        "heights": [[x, y, round(sorted(h)[len(h) // 2], 2)] for (x, y), h in sorted(heights.items())],
    }


def _bases(fields, geysers) -> List[list]:
    """Group resources into mineral lines, then place the town hall opposite them."""
    left = list(fields) + list(geysers)
    groups = []
    while left:
        group, frontier = [], [left.pop()]
        while frontier:
            p = frontier.pop()
            group.append(p)
            near = [q for q in left if (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 <= 11 ** 2]
            for q in near:
                left.remove(q)
            frontier += near
        groups.append(group)
    out = []
    for g in groups:
        if len(g) < 5:
            continue
        cx, cy = (min(p[0] for p in g) + max(p[0] for p in g)) / 2, (min(p[1] for p in g) + max(p[1] for p in g)) / 2
        best = None
        for x in range(int(cx) - 12, int(cx) + 13):
            for y in range(int(cy) - 12, int(cy) + 13):
                d = [((x - p[0]) ** 2 + (y - p[1]) ** 2) ** 0.5 for p in g]
                if min(d) < 5.9:
                    continue
                if best is None or sum(d) < best[0]:
                    best = (sum(d), x, y)
        if best:
            out.append([best[1], best[2]])
    return out
