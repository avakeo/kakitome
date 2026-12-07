# /// script
# requires-python = ">=3.12"
# dependencies = []
# ///
"""PWA のアイコン（PNG）を作る。外部のライブラリを使わず、四角と線だけで描く。

使い方: uv run scripts/make-icons.py
"""

import struct
import zlib
from pathlib import Path

BG = (58, 110, 165)
CARD = (255, 255, 255)
LINE = (58, 110, 165)
OUT = Path(__file__).resolve().parent.parent / "public" / "icons"


def png(size: int, padding: float, rounded: bool) -> bytes:
    """背景の上に、メモの紙（白い四角）と 3 本の線を描く。"""
    radius = size * 0.18 if rounded else 0
    card = (size * padding, size * (padding + 0.04), size * (1 - padding), size * (1 - padding - 0.04))
    lines = [card[1] + (card[3] - card[1]) * f for f in (0.28, 0.5, 0.72)]
    thickness = size * 0.045
    rows = []
    for y in range(size):
        row = bytearray([0])
        for x in range(size):
            color, alpha = BG, 255
            if rounded and not inside_rounded(x + 0.5, y + 0.5, size, radius):
                alpha = 0
            elif card[0] <= x < card[2] and card[1] <= y < card[3]:
                color = CARD
                inner = card[0] + size * 0.08 <= x < card[2] - size * 0.08
                if inner and any(abs(y - ly) < thickness / 2 for ly in lines):
                    color = LINE
            row += bytes([*color, alpha])
        rows.append(bytes(row))
    raw = zlib.compress(b"".join(rows), 9)

    def chunk(kind: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))

    header = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", raw) + chunk(b"IEND", b"")


def inside_rounded(x: float, y: float, size: int, r: float) -> bool:
    cx = min(max(x, r), size - r)
    cy = min(max(y, r), size - r)
    return (x - cx) ** 2 + (y - cy) ** 2 <= r * r


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    # 通常のアイコンは角を丸める。maskable と apple-touch-icon は OS が切り抜くので、四角のまま余白を広く取る
    (OUT / "icon-192.png").write_bytes(png(192, 0.22, rounded=True))
    (OUT / "icon-512.png").write_bytes(png(512, 0.22, rounded=True))
    (OUT / "maskable-512.png").write_bytes(png(512, 0.3, rounded=False))
    (OUT / "apple-touch-icon.png").write_bytes(png(180, 0.24, rounded=False))


if __name__ == "__main__":
    main()
