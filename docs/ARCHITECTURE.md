# Architecture & decision record

## The problem

Help a player create, execute, and internalize SC2 openers (e.g. proxy 4-reaper into macro):

- Build creation without tedious manual entry.
- Live execution help: audio/visual cues at the right in-game moments, including "meta" actions replays of pros reveal (send proxy SCVs at 0:38).
- Post-game analytics beyond the in-game tab: first blood time, actual vs planned step timings, when the proxy SCVs really left.
- Say timings out loud so the player learns them like a pro and eventually doesn't need the tool.
- Survive a period of rapid balance patches.

## Decision 1: external app, not in-game features

Three ways to put information in front of a player:

| Approach | Ranked? | Control | Verdict |
|---|---|---|---|
| In-game (custom maps, triggers, mods) | **No** — arcade/custom only | High inside the sandbox | Rejected: the whole point is ladder practice |
| Memory reading / injection overlays | Bannable (Warden) | Total | Rejected: account risk, breaks every patch |
| External app + passive data sources | Works there; Blizzard approves no outside tool | Full (our code, our data) | **Chosen** |

"Passive data sources" started as two things:

1. **Replay files** — complete ground truth, available seconds after each game.
2. **SC2 Client API** — the game client serves a read-only HTTP API on `127.0.0.1:6119` while running (`/ui` → active screens, `/game` → players, `isReplay`, `displayTime`). It exists for stream overlays; established tools have polled it for years. `displayTime` matches the in-game clock, so cues survive pauses and slow loads. No injection, no automation, no memory access. Live hints add a third source, the screen (Decision 3).

This is the same category of tool as existing accepted software (Spawning Tool Build Advisor, SC2ReplayStats uploader), so we're not pioneering legally grey ground — we're rebuilding it under our own control, which was the stated goal.

## Decision 2: replays are the source of truth

Nobody wants to type build orders in. So the input format for a build **is a replay**:

- `sc2copilot import game.SC2Replay` → `Build` JSON (steps with times/supply, plus extracted benchmarks). Works on your own games *and any pro replay you can download* — that's the "populate many builds" path.
- The JSON is deliberately human-editable: add spoken cues, add `move`/`note` steps (send proxy SCVs, move out), trim the tail. The replay gives 90% for free; the player curates the last 10%.
- This also answers **patch volatility**: after a balance patch, play the build once, re-import, and every timing is regenerated from the new reality. Build files carry `game_version` so stale ones are identifiable. Patch-notes parsing was considered and rejected — notes describe *changes*, replays describe *outcomes*, and outcomes are what we cue on.

Parsing stack: `spawningtool` (build-order extraction, powers spawningtool.com) on top of `sc2reader`, with Blizzard's `s2protocol` definitions underneath. New game builds get supported upstream; our exposure to patch churn is `pip install -U`.

## Decision 3: the plan runs on the clock, hints run on the screen, the replay judges

- **Cues** follow `displayTime` from the game's local API. They never depend on reading the screen, so they always work.
- **Live hints** come from two small screen copies a second (`practice/screen.py`) and plain rules (`practice/hints.py`). A wrong hint is worse than none, so money and supply hints wait until the opening supply (12 of 14 or 15) has been read correctly in that game.
- **The replay** is the truth. After a game it judges the build and the spending (`analyze/`), and labels the digit shapes seen during that game, so the next game is read better (`DigitReader.learn`).

Screen reading is off against people by default. Watching the minimap for red is limited to games against the computer, because it reports on the opponent rather than on the player's own habits.

## Decision 4: one local app, the page is the whole interface

It has to run on the player's PC: the clock API, speech, the screen and the replays are all local. `app/launcher.py` starts one server on 127.0.0.1 behind a random path, opens the page in a browser app window, and runs the overlay. The same page without the app (`IN_APP` false) is the online copy, for planning only.

## Benchmarks: the analytics the game doesn't give you

Extracted from tracker + game events (`sc2copilot/replay/benchmarks.py`):

- **First blood** — first enemy unit death credited to the player.
- **Combat unit timings** — reaper #1–#4 pop times, etc.
- **Proxy detection** — a structure closer to the enemy start than to yours is a proxy.
- **Proxy SCV send time** — earliest player order targeting near the eventual proxy site before the structure started. This is a heuristic (replays record commands, not intent) but it directly answers "when should my SCVs leave" — import a replay where the timing worked, and the send time becomes a cue.

All benchmark extraction is defensive: a patch that changes event shapes degrades to "benchmark missing", never a crashed import.

## Code map

```
sc2copilot/
  models.py              Build / BuildStep / Benchmark, JSON round-trip (times as in-game seconds)
  replay/extract.py      replay -> Build (spawningtool)
  replay/benchmarks.py   replay -> key timings (sc2reader tracker/game events)
  practice/game_client.py  localhost:6119 poller (GameState: in_game, display_time)
  practice/coach.py      CueScheduler (pure, tested) + run_coach loop for the command line
  practice/session.py    one coaching session: cues, hints, overlay text, samples for learning
  practice/hints.py      what to call out and when (pure rules)
  practice/screen.py     copy the screen (Windows), read digits, find red, learn from a replay
  practice/overlay.py    see-through panel over the game (tkinter)
  practice/announce.py   speech on a worker thread; one Windows speech process stays open
  analyze/compare.py     plan vs actual matching + text report
  analyze/macro.py       money, supply blocks, workers, and the one thing to fix
  app/service.py         everything the page can ask for (do_<name> = api/<name>)
  app/launcher.py        server, window, overlay, single copy, shutting down
  optimizer/             the page and the simulators behind it
    engine.js            patch numbers + Zerg production simulator + search (page, worker and Node)
    terran.js, protoss.js, zergfoe.js   enemy builds, simulated; fight.js: rough fights
    page.html, app.js    Plan and Enemies; copilot.js: tabs, Start, Practice, Review, walkthrough
    replay_data.py       replay -> the player's steps, supply blocks, first fight, map heights
    server.py            serves the page to this PC only and passes requests to the service
    bake.js, bake_foes.js   solve examples and answers ahead of time (baked.json, foes.json)
  cli.py                 import / show / practice / review / timings
```

`CueScheduler` and the benchmark geometry are pure functions with unit tests; everything touching SC2 (HTTP API, replay files) is a thin adapter around them, testable by hand on a real machine.

## Not built yet

- Planning with the drone slider for Terran and Protoss players (their builds can be practised, not searched).
- Practice against your own best run instead of the plan.

## Non-goals

- Anything that reads game memory, injects, or acts in-game on the player's behalf.
- Showing anything the player could not see, or reporting on the opponent in games against people.
- Maintaining our own per-patch unit database (replays + upstream parsers already encode it).
