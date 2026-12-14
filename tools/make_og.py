#!/usr/bin/env python3
"""Draw og.png (1200x630 link preview). Needs Pillow and the three Google Fonts TTFs in FONT_DIR."""
import os, random, sys
from PIL import Image, ImageDraw, ImageFont
FONT_DIR = sys.argv[1] if len(sys.argv) > 1 else "/home/claude/fonts"
R = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
NAVY, IVORY, ORANGE, GOLD = (15, 27, 45), (246, 240, 227), (232, 100, 27), (184, 150, 62)
W, H = 1200, 630
im = Image.new("RGB", (W, H), NAVY); d = ImageDraw.Draw(im)
title = ImageFont.truetype(os.path.join(FONT_DIR, "BowlbyOne-Regular.ttf"), 92)
head = ImageFont.truetype(os.path.join(FONT_DIR, "BigShouldersDisplay"), 46); head.set_variation_by_axes([800])
mono = ImageFont.truetype(os.path.join(FONT_DIR, "IBMPlexMono-SemiBold.ttf"), 26)
mono_s = ImageFont.truetype(os.path.join(FONT_DIR, "IBMPlexMono-SemiBold.ttf"), 20)
# grid on the right
gx, gy, cs = 760, 95, 40
rnd = random.Random(7); rows = list(range(10)); cols = list(range(10)); rnd.shuffle(rows); rnd.shuffle(cols)
for i, v in enumerate(cols): d.text((gx + i * cs + cs / 2, gy - 22), str(v), fill=ORANGE, font=mono_s, anchor="mm")
for j, v in enumerate(rows): d.text((gx - 20, gy + j * cs + cs / 2), str(v), fill=ORANGE, font=mono_s, anchor="mm")
for j in range(10):
    for i in range(10):
        x, y = gx + i * cs, gy + j * cs
        fill = (28, 44, 68) if (i + j) % 2 else (22, 37, 58)
        d.rounded_rectangle([x + 2, y + 2, x + cs - 2, y + cs - 2], 4, fill=fill)
win = [(3, 6), (7, 2), (5, 5)]
for i, j in win: d.rounded_rectangle([gx + i * cs + 2, gy + j * cs + 2, gx + i * cs + cs - 2, gy + j * cs + cs - 2], 4, outline=GOLD, width=4)
i, j = 6, 8; d.rounded_rectangle([gx + i * cs + 2, gy + j * cs + 2, gx + i * cs + cs - 2, gy + j * cs + cs - 2], 4, fill=ORANGE)
# words: one image per page (site and welcome page share the art, not the headline)
TAG = "Live scores · live odds · 188 payouts"  # no "free" / money wording: the site never names the buy-in
base = im.copy()
for name, lines in [("og.png", ["ONE GRID. 47 GAMES.", "ALL THE WAY TO LAS VEGAS."]),
                    ("og-welcome.png", ["EVERY BOWL. THE WHOLE PLAYOFF.", "ONE GRID."])]:
    im = base.copy(); d = ImageDraw.Draw(im)
    d.text((60, 120), "PLAYOFF", fill=IVORY, font=title)
    d.text((60, 235), "SQUARES", fill=IVORY, font=title)
    d.text((64, 365), lines[0], fill=ORANGE, font=head)
    d.text((64, 415), lines[1], fill=ORANGE, font=head)
    d.text((64, 500), TAG, fill=GOLD, font=mono)
    d.rectangle([0, H - 14, W, H], fill=ORANGE)
    im.save(os.path.join(R, name), optimize=True)
    print(name, os.path.getsize(os.path.join(R, name)), "bytes")
