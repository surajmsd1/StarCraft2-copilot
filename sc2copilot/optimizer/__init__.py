"""Build optimizer: a self-contained web page, separate from the practice coach."""

from __future__ import annotations

import json
import webbrowser
from pathlib import Path
from typing import Optional

HERE = Path(__file__).parent


def open_page(replay: Optional[str] = None, me: Optional[str] = None) -> Path:
    """Write the page to ~/SC2Copilot and open it in the default browser."""
    out = Path.home() / "SC2Copilot" / "optimizer.html"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(build_page(replay, me), encoding="utf-8")
    webbrowser.open(out.as_uri())
    return out


def build_page(replay: Optional[str] = None, me: Optional[str] = None, in_app: bool = False) -> str:
    """The optimizer as one HTML file, with a replay's game built in if given."""
    game = "null"
    if replay:
        from .replay_data import load

        data = load(replay)
        zerg = [p for p in data["players"] if p["race"] == "Zerg"]
        if me:  # someone else's Zerg must never be shown as "your game"
            mine = next((p for p in zerg if p["name"].lower() == me.lower()), None)
        else:
            mine = zerg[0] if zerg else None
        for i, p in enumerate(data["players"]):  # names are not needed on the page
            p["name"] = "me" if p is mine else f"player {i + 1}"
        data["me"] = "me" if mine else None
        game = json.dumps(data, separators=(",", ":"))
    page = (HERE / "page.html").read_text(encoding="utf-8")
    parts = {
        "/*ENGINE*/": (HERE / "engine.js").read_text(encoding="utf-8"),
        "/*GAME*/null": game.replace("</", "<\\/"),
        "/*IN_APP*/false": "true" if in_app else "false",
        "/*BAKED*/{}": (HERE / "baked.json").read_text(encoding="utf-8"),
        "/*TERRAN*/": (HERE / "terran.js").read_text(encoding="utf-8"),
        "/*FIGHT*/": (HERE / "fight.js").read_text(encoding="utf-8"),
        "/*PROTOSS*/": (HERE / "protoss.js").read_text(encoding="utf-8"),
        "/*ZERGFOE*/": (HERE / "zergfoe.js").read_text(encoding="utf-8"),
        "/*FOES*/{}": (HERE / "foes.json").read_text(encoding="utf-8"),
        "/*COPILOT*/": (HERE / "copilot.js").read_text(encoding="utf-8"),
        "/*APP*/": (HERE / "app.js").read_text(encoding="utf-8"),
    }
    for mark, text in parts.items():
        assert page.count(mark) == 1, mark
        page = page.replace(mark, text)
    return page
