#!/usr/bin/env python3
"""Draw the home-screen icons into icons/ (navy tile, gold 3x3 grid, one orange winning square)."""
import os
from PIL import Image, ImageDraw
R = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
NAVY, GOLD, ORANGE, IVORY = (15, 27, 45), (184, 150, 62), (232, 100, 27), (246, 240, 227)

def draw(size, safe=1.0, radius=0):
    S = 1024
    im = Image.new("RGB", (S, S), NAVY); d = ImageDraw.Draw(im)
    g = int(S * 0.56 * safe); x0 = (S - g) // 2; y0 = (S - g) // 2; c = g / 3; w = max(10, int(S * 0.028 * safe))
    for i in range(3):
        for j in range(3):
            x, y = x0 + i * c, y0 + j * c
            pad = w * 0.9
            fill = ORANGE if (i, j) == (2, 0) else (44, 66, 100)
            d.rounded_rectangle([x + pad, y + pad, x + c - pad, y + c - pad], radius=int(c * 0.12), fill=fill)
    d.rounded_rectangle([x0 - w, y0 - w, x0 + g + w, y0 + g + w], radius=int(c * 0.18), outline=GOLD, width=w)
    return im.resize((size, size), Image.LANCZOS)

os.makedirs(os.path.join(R, "icons"), exist_ok=True)
for name, size, safe in [("apple-touch-icon.png", 180, 1.0), ("icon-192.png", 192, 1.0), ("icon-512.png", 512, 1.0),
                         ("icon-maskable-512.png", 512, 0.78), ("favicon-32.png", 32, 1.25)]:
    draw(size, safe).save(os.path.join(R, "icons", name), optimize=True)
    print(name, os.path.getsize(os.path.join(R, "icons", name)))
