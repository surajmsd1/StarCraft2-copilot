"""A small see-through panel over the game: the clock, what comes next, and the
latest hint. Clicks go straight through it. Visible when StarCraft II runs in a
window or in Fullscreen (Windowed); ordinary fullscreen covers it.
"""

from __future__ import annotations

import sys
from typing import Callable, Optional

from ..models import format_time

BACK, INK, HOT, DIM = "#120914", "#f6ecf4", "#ff8b45", "#c3a9c4"


class Overlay:
    def __init__(self, root, view: Callable[[], Optional[dict]], box: Callable[[], Optional[tuple]] = lambda: None):
        """view: returns Session.view() or None to hide. box: the game window."""
        import tkinter as tk

        self.view, self.box = view, box
        self.win = win = tk.Toplevel(root)
        win.withdraw()
        win.overrideredirect(True)
        win.attributes("-topmost", True)
        win.configure(bg=BACK)
        try:
            win.attributes("-alpha", 0.86)
        except tk.TclError:
            pass
        self.time = tk.Label(win, bg=BACK, fg=DIM, font=("Segoe UI", 12), anchor="w", padx=12)
        self.lines = [tk.Label(win, bg=BACK, fg=INK if i else HOT, font=("Segoe UI", 15 if i else 20, "normal" if i else "bold"),
                               anchor="w", padx=12) for i in range(3)]
        self.hint = tk.Label(win, bg=HOT, fg="#241005", font=("Segoe UI", 16, "bold"), anchor="w", padx=12, pady=6,
                             wraplength=420, justify="left")
        for w in (self.time, *self.lines):
            w.pack(fill="x")
        self.shown = False
        self._clicks_through = False
        root.after(300, self._tick)
        self.root = root

    def _let_clicks_through(self) -> None:
        if sys.platform != "win32" or self._clicks_through:
            return
        import ctypes

        u = ctypes.windll.user32
        u.GetParent.restype = ctypes.c_void_p
        h = ctypes.c_void_p(u.GetParent(self.win.winfo_id()) or self.win.winfo_id())
        # layered, transparent to the mouse, never takes the keyboard, not in the taskbar
        u.SetWindowLongW(h, -20, u.GetWindowLongW(h, -20) | 0x80000 | 0x20 | 0x08000000 | 0x80)
        self._clicks_through = True

    def _tick(self) -> None:
        try:
            self._draw(self.view())
        finally:
            self.root.after(250, self._tick)

    def _draw(self, v: Optional[dict]) -> None:
        if not v:
            if self.shown:
                self.win.withdraw()
                self.shown = False
            return
        r = v.get("reading")
        self.time.config(text=format_time(v["clock"] or 0) + (f"    {r[0]} minerals    {r[1]} gas    {r[2]}/{r[3]}" if r else ""))
        steps = v["next"]
        for i, label in enumerate(self.lines):
            label.config(text=f"{format_time(steps[i]['t'])}   {steps[i]['label']}" if i < len(steps) else "" if i or steps else "Keep spending")
        if v["hint"]:
            self.hint.config(text=v["hint"])
            self.hint.pack(fill="x")
        else:
            self.hint.pack_forget()
        if not self.shown:
            x, y, w, h = self.box() or (0, 0, self.win.winfo_screenwidth(), self.win.winfo_screenheight())
            self.win.geometry(f"+{x + int(h * 0.02)}+{y + int(h * 0.09)}")
            self.win.deiconify()
            self.win.attributes("-topmost", True)
            self.win.update_idletasks()
            self._let_clicks_through()
            self.shown = True
