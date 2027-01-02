"""Read what the game already shows you: minerals, gas, supply, and red dots on
the minimap. Windows only, standard library only.

It copies two small pieces of the screen, the same way a screenshot does. It
never opens the game's memory, never changes the game and never presses a key.

Reading numbers: bright shapes in the top right corner are cut out, lined up
into groups, and each is compared with known digit shapes. The shapes that ship
with the app are a close relative of the game's font. After a game, the replay
says exactly how much you had and when, so `learn` labels the shapes seen during
that game and keeps the ones from your own screen.
"""

from __future__ import annotations

import base64
import json
import struct
import sys
import zlib
from dataclasses import dataclass, field
from pathlib import Path
from typing import Dict, List, Optional, Tuple

COLS, ROWS = 9, 12  # every shape is compared on this grid
BUILT_IN = Path(__file__).resolve().parent.parent / "data" / "digits.json"

# parts of the game picture, as fractions of its HEIGHT (the interface scales with height)
TOP_WIDTH, TOP_HEIGHT = 0.46, 0.05  # measured back from the right edge
MAP_BOX = (0.022, 0.745, 0.272, 0.99)  # left, top, right, bottom of the minimap


@dataclass
class Picture:
    """Pixels as blue, green, red, unused bytes, top row first."""

    width: int
    height: int
    data: bytes

    def png(self) -> bytes:
        rows = bytearray()
        for y in range(self.height):
            row = self.data[y * self.width * 4:(y + 1) * self.width * 4]
            rgb = bytearray(self.width * 3)
            rgb[0::3], rgb[1::3], rgb[2::3] = row[2::4], row[1::4], row[0::4]
            rows += b"\0" + rgb

        def chunk(kind: bytes, body: bytes) -> bytes:
            return struct.pack(">I", len(body)) + kind + body + struct.pack(">I", zlib.crc32(kind + body))

        head = struct.pack(">IIBBBBB", self.width, self.height, 8, 2, 0, 0, 0)
        return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", head) + chunk(b"IDAT", zlib.compress(bytes(rows), 6)) + chunk(b"IEND", b"")

    def data_uri(self) -> str:
        return "data:image/png;base64," + base64.b64encode(self.png()).decode("ascii")

    @property
    def blank(self) -> bool:
        return not any(self.data[i] for i in range(0, len(self.data), 97) if i % 4 != 3)


@dataclass
class Shape:
    x: int
    y: int
    w: int
    h: int
    grid: List[float] = field(default_factory=list)  # COLS * ROWS brightness, then width / height


@dataclass
class Reading:
    minerals: Optional[int] = None
    gas: Optional[int] = None
    used: Optional[int] = None
    cap: Optional[int] = None
    groups: List[List[Shape]] = field(default_factory=list)  # every group of shapes in that row, for learning

    @property
    def ok(self) -> bool:
        return None not in (self.minerals, self.gas, self.used, self.cap)


# ---------- shapes ----------

CUTS = (0.66, 0.52, 0.8)  # how bright a pixel must be, against the brightest text


def _text_light(pic: Picture) -> List[int]:
    """How much each pixel looks like interface text: white, or the red that
    supply turns when it is full. Coloured ground and icons stay dark."""
    d = pic.data
    return [max(min(b, g, r), r if r > 185 and g < 120 and b < 120 and r > 2.1 * max(g, b) else 0)
            for b, g, r in zip(d[0::4], d[1::4], d[2::4])]


def _shapes(pic: Picture, scale: float, cut: float = CUTS[0], light: Optional[List[int]] = None, judge=None) -> List[Shape]:
    """Connected text-coloured blobs about as tall as the interface's digits.
    judge(grid) says how much a piece looks like a digit; it decides where to
    cut neighbours that touch."""
    w, h = pic.width, pic.height
    light = light or _text_light(pic)
    level = max(85, int(cut * sorted(light)[int(len(light) * 0.995)]))
    seen = bytearray(w * h)
    lo, hi = max(6, scale * 0.0075), scale * 0.026
    out = []
    for start in range(w * h):
        if seen[start] or light[start] < level:
            continue
        seen[start] = 1
        stack, x0, x1, y0, y1, n = [start], w, 0, h, 0, 0
        while stack:
            p = stack.pop()
            y, x = divmod(p, w)
            n += 1
            x0, x1, y0, y1 = min(x0, x), max(x1, x), min(y0, y), max(y1, y)
            for q in (p - 1 if x else -1, p + 1 if x < w - 1 else -1, p - w, p + w,
                      p - w - 1 if x else -1, p - w + 1 if x < w - 1 else -1,
                      p + w - 1 if x else -1, p + w + 1 if x < w - 1 else -1):
                if 0 <= q < w * h and not seen[q] and light[q] >= level:
                    seen[q] = 1
                    stack.append(q)
        sw, sh = x1 - x0 + 1, y1 - y0 + 1
        if not lo <= sh <= hi or sw > sh * 4.5 or n < sh * 0.7:
            continue
        def cut_up(parts):
            edges = [x0 + sw * k // parts for k in range(parts + 1)]
            return [Shape(a, y0, b - a, sh, _grid(light, w, a, y0, b - a, sh, level)) for a, b in zip(edges, edges[1:])]

        if sw <= sh * 1.7:
            out += cut_up(1)
        elif judge:
            out += max((cut_up(k) for k in range(1, 6) if 0.4 * sh <= sw / k <= 1.6 * sh),
                       key=lambda p: sum(judge(q.grid) for q in p) / len(p))
        else:
            out += cut_up(max(1, round(sw / (sh * 1.1))))
    return out


def _grid(light, width, x, y, w, h, level) -> List[float]:
    out = []
    for r in range(ROWS):
        ya, yb = y + r * h / ROWS, y + (r + 1) * h / ROWS
        for c in range(COLS):
            xa, xb = x + c * w / COLS, x + (c + 1) * w / COLS
            total = weight = 0.0
            for yy in range(int(ya), min(y + h, int(yb - 1e-9) + 1)):
                wy = min(yb, yy + 1) - max(ya, yy)
                for xx in range(int(xa), min(x + w, int(xb - 1e-9) + 1)):
                    k = wy * (min(xb, xx + 1) - max(xa, xx))
                    total += k * light[yy * width + xx]
                    weight += k
            out.append(round(min(1.0, max(0.0, (total / max(weight, 1e-9) - level * 0.5) / (255 - level * 0.5))), 3))
    return out + [round(w / h, 3)]


def _alike(a: List[float], b: List[float]) -> float:
    """1 = same shape. Correlation of the two grids, less for different proportions."""
    n = COLS * ROWS
    ma, mb = sum(a[:n]) / n, sum(b[:n]) / n
    top = sa = sb = 0.0
    for i in range(n):
        da, db = a[i] - ma, b[i] - mb
        top += da * db
        sa += da * da
        sb += db * db
    return (top / (sa * sb) ** 0.5 if sa and sb else 0.0) - 0.45 * abs(a[n] - b[n])


def _line_up(shapes: List[Shape]) -> List[List[Shape]]:
    """The biggest row of equally tall shapes, split where there is a wide gap."""
    best: List[Shape] = []
    for s in shapes:
        slack = max(2, s.h * 0.2)  # the game's slash hangs below the digits
        row = [q for q in shapes if abs(q.y - s.y) <= slack and -slack <= q.y + q.h - s.y - s.h <= max(2, s.h * 0.45)]
        if len(row) > len(best):
            best = row
    best.sort(key=lambda q: q.x)
    groups: List[List[Shape]] = []
    for s in best:
        if groups and s.x - (groups[-1][-1].x + groups[-1][-1].w) <= s.h * 0.95:
            groups[-1].append(s)
        else:
            groups.append([s])
    return groups


class DigitReader:
    def __init__(self, own: Optional[Path] = None):
        """own: file with digit shapes learned from this screen, if any yet."""
        self.own = own
        self.known: Dict[str, List[List[float]]] = {}
        self.learned = False
        for path in (own, BUILT_IN):
            try:
                self.known = json.loads(Path(path).read_text(encoding="utf-8"))
                self.learned = path == own
                break
            except (OSError, ValueError, TypeError):
                continue

    def name(self, shape: Shape) -> Tuple[str, float]:
        best, score = "", -1.0
        for digit, examples in self.known.items():
            for e in examples:
                s = _alike(shape.grid, e)
                if s > score:
                    best, score = digit, s
        return best, score

    def read(self, pic: Picture, scale: float) -> Reading:
        """scale: height of the whole game picture."""
        light = _text_light(pic)
        judge = lambda grid: self.name(Shape(0, 0, 0, 0, grid))[1]
        best = Reading()
        for cut in CUTS:
            r = self.decode(_line_up(_shapes(pic, scale, cut, light, judge)))
            if r.ok:
                return r
            if r.groups and not best.groups:
                best = r
        return best

    def decode(self, groups: List[List[Shape]]) -> Reading:
        named = []
        for g in groups:
            marks = [(s, *self.name(s)) for s in g]
            good = [m for m in marks if m[2] >= 0.5]  # an icon beside a number looks like no digit
            if good:
                named.append("".join(m[1] for m in good))
        out = Reading(groups=groups if len(groups) >= 3 else [])
        for i in range(len(named) - 1, 1, -1):
            text = named[i]
            if text.count("/") == 1 and all(text.split("/")):
                minerals, gas = named[i - 2], named[i - 1]
                if "/" not in minerals + gas and len(minerals) < 6 and len(gas) < 6:
                    used, cap = (int(p) for p in text.split("/"))
                    if 0 < used <= 250 and 0 < cap <= 200:
                        out.minerals, out.gas, out.used, out.cap = int(minerals), int(gas), used, cap
                break
        return out

    # ---------- learning from a replay ----------

    def check(self, samples, truth) -> Tuple[int, int]:
        """(numbers read right, numbers compared). Minerals may be a second old."""
        right = total = 0
        for groups, (minerals, gas, used, cap) in _pairs(samples, truth):
            r = self.decode(groups)
            total += 1
            right += bool(r.ok and r.used == used and r.cap == cap and abs(r.gas - gas) <= 12 and abs(r.minerals - minerals) <= 120)
        return right, total

    def learn(self, samples, truth) -> Optional[Tuple[int, int]]:
        """samples: [(game second, groups of shapes)] seen during a game;
        truth: [(game second, minerals, gas, used, cap)] from its replay.
        Keeps what it learns only if that reads this game better. Returns
        (right, compared) after learning, or None if nothing could be compared."""
        before = self.check(samples, truth)
        if before[1] < 6:
            return None
        votes: Dict[str, List[List[float]]] = {}
        for groups, (minerals, gas, used, cap) in _pairs(samples, truth):
            texts = (str(minerals), str(gas), f"{used}/{cap}")
            # the three groups with as many shapes as the replay says there were digits
            for i in range(len(groups) - 3, -1, -1):
                three = groups[i:i + 3]
                if [len(g) for g in three] == [len(x) for x in texts]:
                    for g, text in zip(three, texts):
                        for shape, digit in zip(g, text):
                            votes.setdefault(digit, []).append(shape.grid)
                    break
        old, best, score = self.known, None, before[0]
        fresh = dict(self.known)
        for digit, seen in votes.items():
            seen = seen[:60]
            centre = max(seen, key=lambda v: sum(_alike(v, o) for o in seen))
            close = [v for v in seen if _alike(v, centre) > 0.75]
            if len(close) >= 2 and len(close) >= len(seen) * 0.3:
                # the average, and a few as they are, since blur varies with what is behind them
                fresh[digit] = [[round(sum(col) / len(close), 3) for col in zip(*close)]] + close[:: max(1, len(close) // 4)][:4]
        for candidate in (fresh, {d: old.get(d, []) + fresh.get(d, []) for d in {*old, *fresh}}):
            self.known = candidate
            right = self.check(samples, truth)[0]
            if right > score:
                best, score = candidate, right
        if best is None:
            self.known = old
            return before
        self.known, self.learned = best, True
        if self.own:
            self.own.write_text(json.dumps(best), encoding="utf-8")
        return score, before[1]


def _pairs(samples, truth):
    out = []
    for t, *values in truth:
        near = min(samples, key=lambda s: abs(s[0] - t), default=None)
        if near and abs(near[0] - t) <= 1.0 and len(near[1]) >= 3:
            out.append((near[1], values))
    return out


# ---------- minimap ----------

def red_spots(pic: Picture) -> set:
    """Cells of a 6 by 6 grid over the minimap that hold enemy red."""
    w, h, d = pic.width, pic.height, pic.data
    count: Dict[Tuple[int, int], int] = {}
    for y in range(h):
        for x in range(w):
            i = (y * w + x) * 4
            if d[i + 2] > 150 and d[i + 1] < 75 and d[i] < 75:
                cell = (x * 6 // w, y * 6 // h)
                count[cell] = count.get(cell, 0) + 1
    need = max(3, w * h // 12000)
    return {c for c, n in count.items() if n >= need}


def place(cell: Tuple[int, int]) -> str:
    across, down = ("left", "middle", "right")[cell[0] // 2], ("top", "middle", "bottom")[cell[1] // 2]
    return "middle" if across == down == "middle" else across if down == "middle" else down if across == "middle" else f"{down} {across}"


# ---------- Windows ----------

class GameScreen:
    """Copies parts of the StarCraft II window. `problem` says why it cannot."""

    TITLE = "StarCraft II"

    def __init__(self):
        self.problem = ""
        if sys.platform != "win32":
            self.problem = "Reading the screen works on Windows only."
            return
        import ctypes

        self._u, self._g = ctypes.WinDLL("user32"), ctypes.WinDLL("gdi32")
        self._c = ctypes
        for lib, name in ((self._u, "GetDC"), (self._u, "FindWindowW"), (self._u, "GetForegroundWindow"),
                          (self._g, "CreateCompatibleDC"), (self._g, "CreateCompatibleBitmap"), (self._g, "SelectObject")):
            getattr(lib, name).restype = ctypes.c_void_p
        try:  # real pixels, not scaled ones
            self._u.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4))
        except (AttributeError, OSError):
            pass

    def window(self) -> Optional[Tuple[int, int, int, int]]:
        """Game picture on the screen: left, top, width, height."""
        if sys.platform != "win32":
            return None
        from ctypes import wintypes

        hwnd = self._u.FindWindowW(None, self.TITLE)
        if not hwnd:
            self.problem = "StarCraft II is not open."
            return None
        h = self._c.c_void_p(hwnd)
        if self._u.IsIconic(h) or self._u.GetForegroundWindow() != hwnd:
            self.problem = "StarCraft II is not in front."
            return None
        rect, corner = wintypes.RECT(), wintypes.POINT(0, 0)
        self._u.GetClientRect(h, self._c.byref(rect))
        self._u.ClientToScreen(h, self._c.byref(corner))
        if rect.right < 600 or rect.bottom < 400:
            self.problem = "The game window is too small to read."
            return None
        self.problem = ""
        return corner.x, corner.y, rect.right, rect.bottom

    def grab(self, x: int, y: int, w: int, h: int) -> Optional[Picture]:
        c, u, g = self._c, self._u, self._g
        vp = c.c_void_p

        class Header(c.Structure):
            _fields_ = [("size", c.c_uint32), ("w", c.c_int32), ("h", c.c_int32), ("planes", c.c_uint16),
                        ("bits", c.c_uint16), ("comp", c.c_uint32), ("image", c.c_uint32), ("xp", c.c_int32),
                        ("yp", c.c_int32), ("used", c.c_uint32), ("important", c.c_uint32)]

        screen = vp(u.GetDC(None))
        memory = vp(g.CreateCompatibleDC(screen))
        bitmap = vp(g.CreateCompatibleBitmap(screen, w, h))
        old = vp(g.SelectObject(memory, bitmap))
        try:
            if not g.BitBlt(memory, 0, 0, w, h, screen, x, y, 0x00CC0020):
                self.problem = "Windows would not copy the screen."
                return None
            head = Header(c.sizeof(Header), w, -h, 1, 32, 0, 0, 0, 0, 0, 0)
            buf = c.create_string_buffer(w * h * 4)
            g.SelectObject(memory, old)
            if not g.GetDIBits(memory, bitmap, 0, h, buf, c.byref(head), 0):
                self.problem = "Windows would not copy the screen."
                return None
            return Picture(w, h, buf.raw)
        finally:
            g.DeleteObject(bitmap)
            g.DeleteDC(memory)
            u.ReleaseDC(None, screen)

    def numbers(self) -> Optional[Tuple[Picture, float]]:
        """The corner with minerals, gas and supply, and the game's height."""
        box = self.window()
        if not box:
            return None
        x, y, w, h = box
        part = min(w, int(h * TOP_WIDTH))
        pic = self.grab(x + w - part, y, part, int(h * TOP_HEIGHT))
        if pic and pic.blank:
            self.problem = ('The game picture comes out black. In StarCraft II open Options, Graphics, and set'
                            ' Display Mode to "Fullscreen (Windowed)".')
            return None
        return (pic, float(h)) if pic else None

    def minimap(self) -> Optional[Picture]:
        box = self.window()
        if not box:
            return None
        x, y, _, h = box
        a, b, c, d = (int(v * h) for v in MAP_BOX)
        return self.grab(x + a, y + b, c - a, d - b)
