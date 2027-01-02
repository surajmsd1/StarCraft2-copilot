"""A tiny PNG reader, so picture tests need no extra packages."""
import struct
import zlib
from pathlib import Path

from sc2copilot.practice.screen import Picture

DATA = Path(__file__).parent / "data"


def load(name: str) -> Picture:
    raw = (DATA / f"{name}.png").read_bytes()
    at, body, w, h, kind, palette = 8, b"", 0, 0, 2, b""
    while at < len(raw):
        n, tag = struct.unpack(">I4s", raw[at:at + 8])
        part = raw[at + 8:at + 8 + n]
        if tag == b"IHDR":
            w, h, depth, kind = struct.unpack(">IIBB", part[:10])
            assert depth == 8 and kind == 2
        elif tag == b"IDAT":
            body += part
        at += 12 + n
    data, row, step, out = zlib.decompress(body), bytearray(w * 3), w * 3 + 1, bytearray()
    for y in range(h):
        f, line = data[y * step], bytearray(data[y * step + 1:(y + 1) * step])
        for i in range(w * 3):
            a, b, c = line[i - 3] if i > 2 else 0, row[i], row[i - 3] if i > 2 else 0
            if f == 1:
                line[i] = (line[i] + a) & 255
            elif f == 2:
                line[i] = (line[i] + b) & 255
            elif f == 3:
                line[i] = (line[i] + (a + b) // 2) & 255
            elif f == 4:
                p = a + b - c
                near = min((abs(p - a), 0, a), (abs(p - b), 1, b), (abs(p - c), 2, c))[2]
                line[i] = (line[i] + near) & 255
        row = line
        px = bytearray(w * 4)
        px[0::4], px[1::4], px[2::4] = line[2::3], line[1::3], line[0::3]
        out += px
    return Picture(w, h, bytes(out))
