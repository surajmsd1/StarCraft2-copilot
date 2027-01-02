# sc2copilot

A StarCraft 2 build creator, practice coach, and post-game analyzer — driven by your own replays, running entirely outside the game.

**The loop:**

1. **Import** — play a build once (or grab any replay of it) and extract the build order + key timings. No manual build entry.
2. **Practice** — while you play, get audio + console cues synced to the real in-game clock: *"Depot now"*, *"Send two SCVs across the map, now"*, *"First proxy barracks"*.
3. **Review** — after the game, compare the replay against the plan: which steps were late, which were missed, and key timings the in-game tab never shows you (first blood at 2:35, when your proxy SCVs actually left, when reaper #4 popped).
4. Repeat until the timings live in your head, not the tool.

## Easiest way to try it (Windows)

1. Install Python from [python.org/downloads](https://www.python.org/downloads/) — tick **"Add Python to PATH"** in the installer.
2. Download this repo (green **Code** button → **Download ZIP**) and unzip it anywhere.
3. Double-click **`SC2Copilot.bat`**. First run installs everything (~1 min), then the app opens.

The launcher **updates itself from GitHub on every start** — download once, always current. (Offline? It just runs the version you have.)

It opens as one window with six tabs:

| Tab | What it is for |
|---|---|
| **Start** | The practice loop, what is done, and a walkthrough ("Show me around") |
| **Plan** | Pick an army and a drone count, get the fastest Zerg build, send it to the coach |
| **Enemies** | Eighteen Terran, Protoss and Zerg attacks: when they land, how to spot them, what holds them. Practise the Terran and Protoss ones yourself |
| **Practice** | The voice coach, live hints, the panel over the game, your builds |
| **Review** | After each game: one thing to fix, the build step by step, your money over time |
| **Help** | Full screen, how it knows the clock, what the words mean |

**While you play:** leave it running and minimised. It hears the game clock from StarCraft II itself, so it knows when a match starts, and says "Coach is on". Build cues and the voice work in every display mode. Live hints ("450 minerals, spend it") and the panel need **Options > Graphics > Display Mode > Fullscreen (Windowed)**.

**Live hints read the screen.** Before the first review they may stay quiet: the app checks that it reads the opening supply correctly, and after each game it learns your screen's digits from the replay.

Your builds live in `~/SC2Copilot/builds` as editable JSON. If something breaks, `~/SC2Copilot/error.log` has the details.

## Install (command line)

```
pip install -e .[tts,dev]
```

Requires Python 3.9+. `tts` adds spoken cues (pyttsx3, offline); without it cues are console-only. `sc2copilot gui` opens the same graphical app.

## Quick start (command line)

```bash
# See who's in a replay
sc2copilot import "path/to/game.SC2Replay" --list-players

# Extract your opener (first 5 minutes) into a build file
sc2copilot import "path/to/game.SC2Replay" -p YourName --until 300 -o builds/proxy-reaper.json

# Inspect / hand-tune it (it's plain JSON — add cues, move steps, notes)
sc2copilot show builds/proxy-reaper.json

# Start the coach, then start a game. Cues fire against the live in-game clock.
sc2copilot practice builds/proxy-reaper.json

# Try the coach without SC2 running (wall-clock simulation, 2x speed)
sc2copilot practice sc2copilot/data/builds/example-proxy-4-reaper.json --sim --speed 2

# After a ladder game: how did I actually execute it?
sc2copilot review "path/to/new-game.SC2Replay" -b builds/proxy-reaper.json -p YourName

# Just the key timings from any replay (first blood, proxy send, unit counts)
sc2copilot timings "path/to/game.SC2Replay" -p YourName
```

Replays live under `Documents/StarCraft II/Accounts/<id>/<handle>/Replays/Multiplayer/` — the newest file there is the game you just played.

## Changing the numbers

Patch numbers live in one block at the top of `sc2copilot/optimizer/engine.js`. After changing them, run `node sc2copilot/optimizer/bake.js` (about half an hour) to re-solve the example goals, and `node sc2copilot/optimizer/bake_foes.js` (about two minutes) to re-solve the Zerg attacks and the armies that hold each enemy build (`terran.js`, `protoss.js`, `zergfoe.js`). `sc2copilot optimize [game.SC2Replay] [-p YourExactName]` writes the planning half of the page to a file.

## Is this allowed?

It never reads or changes the game's memory and never presses a key. It uses three things:

- **Replay files**, after the game.
- The game's **own local API** (`http://127.0.0.1:6119`): whether a match is running, who is in it, and the clock.
- **Your screen**, for live hints: a picture of the corner with minerals, gas and supply, and of the minimap.

Blizzard does not approve outside tools and can suspend accounts for them, so nobody can promise it is safe. Reading the screen is therefore **off in games against people** until you turn it on in Practice, and the "red on the minimap" hint only runs in games against the computer.

## Surviving balance patches

SC2 is patching heavily right now. sc2copilot's answer is: **the replay is the source of truth.** Build files record the game version they were extracted from; after a patch, play the build once and re-import — every timing regenerates from reality instead of stale notes. Replay decoding rides on `s2protocol`/`sc2reader`/`spawningtool`, which track new game builds upstream, so a `pip install -U` picks up new patches.
