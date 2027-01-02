"""Start the app: one local server, one window, one overlay.

The window is the page opened by Edge or Chrome without the browser frame, or a
normal tab in the default browser if neither is there. Closing it ends the app,
unless the coach is armed and StarCraft II is running; then it keeps coaching
until the game closes.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import threading
import time
import traceback
import urllib.request
import webbrowser
from pathlib import Path
from typing import Optional

from ..optimizer import build_page
from ..optimizer.server import OptimizerServer
from ..replay.locate import newest_replay
from .service import Copilot

AWAY = 150  # seconds without the page before it counts as closed; hidden windows only check in once a minute


def find_browser() -> Optional[str]:
    """Edge or Chrome: both can show a page as an app window."""
    if sys.platform == "win32":
        roots = [os.environ.get(k, "") for k in ("ProgramFiles(x86)", "ProgramFiles", "LocalAppData")]
        for tail in (r"Microsoft\Edge\Application\msedge.exe", r"Google\Chrome\Application\chrome.exe"):
            for root in roots:
                if root and (Path(root) / tail).exists():
                    return str(Path(root) / tail)
    return None


def open_window(url: str) -> None:
    browser = find_browser()
    if browser:
        subprocess.Popen([browser, f"--app={url}", "--window-size=1360,940"])
    else:
        webbrowser.open(url)


class Pages:
    """The page with your newest Zerg game in it, made once per replay."""

    def __init__(self, app: Copilot):
        self.app, self.key, self.html = app, None, ""
        self.lock = threading.Lock()

    def __call__(self) -> str:
        with self.lock:
            replay = newest_replay(self.app.replay_dirs)
            key = (replay, self.app.settings["player_name"])
            if key != self.key or not self.html:
                try:
                    self.html = build_page(str(replay) if replay else None, key[1] or None, in_app=True)
                except Exception:  # an unreadable replay must not keep the app from opening
                    self.html = build_page(in_app=True)
                self.key = key
            return self.html


def stamp() -> str:
    """Changes when the code does, so an update replaces a running older copy."""
    here = Path(__file__).resolve().parent.parent
    return str(max(int(p.stat().st_mtime) for p in here.rglob("*.*") if p.suffix in (".py", ".js", ".html")))


def call(url: str, name: str) -> bool:
    try:
        request = urllib.request.Request(f"{url}api/{name}", data=b"{}", method="POST")
        with urllib.request.urlopen(request, timeout=2) as reply:
            return reply.status == 200
    except OSError:
        return False


def already_running(home: Path) -> bool:
    """Show the copy that is running, or close it if it is an older version."""
    try:
        other = json.loads((home / "running.json").read_text(encoding="utf-8"))
        if other["stamp"] == stamp() and call(other["url"], "ping"):
            open_window(other["url"])
            return True
        call(other["url"], "quit")
    except (OSError, ValueError, KeyError):
        pass
    return False


def finished(app: Copilot, now: float) -> bool:
    if app.quitting:
        return True
    if now - app.seen < AWAY:
        return False
    return not (app.session and app.last_state is not None)


def main(show=open_window) -> None:
    home = Path.home() / "SC2Copilot"
    home.mkdir(parents=True, exist_ok=True)
    try:
        if already_running(home):
            return
        app = Copilot(home)
        server = OptimizerServer(app.coach_plan, app)
        server.make_page = pages = Pages(app)
        threading.Thread(target=pages, daemon=True).start()  # read the newest replay while the window opens
        app.start_threads()
        (home / "running.json").write_text(json.dumps({"url": server.url, "stamp": stamp()}), encoding="utf-8")
        show(server.url)
        try:
            import tkinter

            from ..practice.overlay import Overlay

            root = tkinter.Tk()
            root.withdraw()
            Overlay(root, app.overlay_view, app.screen.window)

            def check():
                if finished(app, time.monotonic()):
                    root.destroy()
                else:
                    root.after(1000, check)

            check()
            root.mainloop()
        except Exception as exc:  # no display for the overlay: the page and the voice still work
            app.log(f"The overlay could not start ({exc}).")
            while not finished(app, time.monotonic()):
                time.sleep(1)
        app.do_stop()
        server.close()
    except Exception:
        (home / "error.log").write_text(traceback.format_exc(), encoding="utf-8")
        raise


if __name__ == "__main__":
    main()
