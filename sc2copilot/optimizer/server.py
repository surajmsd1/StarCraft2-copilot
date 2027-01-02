"""Serve the page to this computer's browser and answer what it asks for.

Listens on 127.0.0.1 only. The address holds a random token, so another web
page open in the same browser cannot guess it and post a build.
"""

from __future__ import annotations

import json
import secrets
import threading
import time
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Callable

from ..models import Build, BuildStep

LEAD = 5.0  # one lead for every step: these builds are dense and order matters
MAX_BODY = 200_000
MAX_REPLAY = 30_000_000

# engine name -> name used in replay build orders, where they differ
REPLAY_NAMES = {
    "LurkerDen": "LurkerDenMP", "ZerglingSpeed": "Metabolic Boost", "RoachSpeed": "Glial Reconstitution",
    "HydraSpeed": "Muscular Augments", "BanelingSpeed": "Centrifugal Hooks",
    "Missile1": "Zerg Missile Weapons Level 1", "Melee1": "Zerg Melee Weapons Level 1",
    "Depot": "SupplyDepot", "Orbital": "OrbitalCommand",
}
# what the voice says, where the split-up name is not enough; (one, several)
SPOKEN = {
    "Hatchery": ("Hatchery", "Hatcheries"), "SwarmHost": ("Swarm Host", "Swarm Hosts"),
    "ExtractorTrick": ("Extractor trick", "Extractor tricks"),
    "SpawningPool": ("Pool", "Pools"), "LurkerDen": ("Lurker Den", "Lurker Dens"),
    "Roach": ("Roach", "Roaches"),
    "Depot": ("Depot", "Depots"), "Orbital": ("Orbital command", "Orbital commands"), "Stim": ("Stim", ""),
    "Cloak": ("Banshee cloak", ""), "WarpGate": ("Warp gate research", ""), "Glaives": ("Adept glaives", ""),
    "CyberneticsCore": ("Cyber core", "Cyber cores"), "CommandCenter": ("Command center", "Command centers"),
    "Nexus": ("Nexus", "Nexus"), "DarkTemplar": ("Dark templar", "Dark templar"),
    "ZerglingSpeed": ("Ling speed", ""), "BanelingSpeed": ("Baneling speed", ""), "RoachSpeed": ("Roach speed", ""),
    "HydraSpeed": ("Hydra speed", ""), "Missile1": ("Plus one missile", ""), "Melee1": ("Plus one melee", ""),
}
# cue-only steps: chores, and morphs that replay build orders do not list
CHORES = {"gas": "Drones to gas", "off": "Drones off gas", "inject": "Inject"}
UNJUDGED = {"ExtractorTrick", "Ravager", "Lurker", "Orbital", "Stim", "Cloak", "WarpGate", "Glaives", "Charge", "Archon"}


def plan_to_build(plan: dict) -> Build:
    """The page's step list as a Build the coach and the review understand."""
    steps = []
    for s in plan["steps"]:
        name, count = str(s["a"]), max(1, int(s.get("n") or 1))
        if name in CHORES:
            steps.append(BuildStep(time=float(s["t"]), action=CHORES[name], kind="note", lead=LEAD))
            continue
        if ":" in name:  # an add-on: "Reactor:Factory"
            addon, where = name.split(":", 1)
            steps.append(BuildStep(time=float(s["t"]), action=f"{addon} for the {where}", kind="note", lead=LEAD))
            continue
        one, many = SPOKEN.get(name, (None, None))
        cue = (many or name + "s") if count > 1 else one
        steps.append(BuildStep(
            time=float(s["t"]), action=REPLAY_NAMES.get(name, name), count=count, cue=cue, lead=LEAD,
            supply=None if s.get("u") is None else int(s["u"]),
            kind="note" if name in UNJUDGED else "build",
        ))
    if not steps:
        raise ValueError("The build has no steps.")
    return Build(
        name=str(plan["name"])[:80], race=str(plan.get("race") or "Zerg"), game_version=str(plan.get("patch", "")),
        notes="Made by the build optimizer.", steps=steps,
    )


class OptimizerServer:
    """Runs until the app exits. Set `page` to what should be shown."""

    def __init__(self, on_build: Callable[[Build], str], app=None):
        """on_build: called with each build sent from the page, on a server
        thread; returns the line to show there.
        app: its do_<name> methods answer api/<name>, its upload takes replays."""
        self.page = ""
        self.make_page = None  # called for each page load when set
        path = f"/{secrets.token_urlsafe(16)}/"
        owner = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def _reply(self, status: int, body: str, kind: str) -> None:
                data = body.encode("utf-8")
                self.send_response(status)
                self.send_header("Content-Type", f"{kind}; charset=utf-8")
                self.send_header("Content-Length", str(len(data)))
                self.send_header("Cache-Control", "no-store")
                self.send_header("Referrer-Policy", "no-referrer")
                self.end_headers()
                self.wfile.write(data)

            def do_GET(self):
                if self.path == path:
                    self._reply(200, owner.make_page() if owner.make_page else owner.page, "text/html")
                else:
                    self._reply(404, "Not found", "text/plain")

            def _api(self, name: str, size: int) -> None:
                app.seen = time.monotonic()
                try:
                    if name == "upload":
                        if not 0 < size <= MAX_REPLAY:
                            raise ValueError("That file is too big for a replay.")
                        answer = app.upload(urllib.parse.unquote(self.headers.get("X-Name") or ""), self.rfile.read(size))
                    else:
                        call = getattr(app, "do_" + name, None) if name.isidentifier() and size <= MAX_BODY else None
                        if call is None:
                            self._reply(404, "Not found", "text/plain")
                            return
                        answer = call(json.loads(self.rfile.read(size) or b"{}"))
                    self._reply(200, json.dumps(answer), "application/json")
                except Exception as exc:
                    self._reply(400, json.dumps({"message": str(exc) or type(exc).__name__}), "application/json")

            def do_POST(self):
                size = int(self.headers.get("Content-Length") or 0)
                if app and self.path.startswith(path + "api/"):
                    self._api(self.path[len(path) + 4:], size)
                    return
                if self.path != path + "coach" or not 0 < size <= MAX_BODY:
                    self._reply(404, "Not found", "text/plain")
                    return
                try:
                    message = on_build(plan_to_build(json.loads(self.rfile.read(size))))
                    self._reply(200, json.dumps({"message": message}), "application/json")
                except Exception as exc:
                    self._reply(400, json.dumps({"message": f"The app could not use this build: {exc}"}),
                                "application/json")

        self._httpd = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self._httpd.daemon_threads = True
        self.url = f"http://127.0.0.1:{self._httpd.server_port}{path}"
        threading.Thread(target=self._httpd.serve_forever, daemon=True).start()

    def close(self) -> None:
        self._httpd.shutdown()
        self._httpd.server_close()
