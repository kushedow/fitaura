#!/usr/bin/env python3
"""Превью иллюстраций поз: читает static/figures.json и рисует PNG.

Один источник данных для приложения (Vue-клиент рисует SVG) и для этого превью (PIL) —
иконки можно проверить глазами, не открывая браузер.

    .venv/bin/python tools/preview_figures.py            # -> figures_preview.png
    .venv/bin/python tools/preview_figures.py --scale 4
"""

from __future__ import annotations

import argparse
import json
import math
from pathlib import Path

from PIL import Image, ImageDraw

APP = Path(__file__).resolve().parent.parent
DATA = json.loads((APP / "static" / "figures.json").read_text(encoding="utf-8"))
PAL = DATA["palette"]


def rgb(h: str):
    h = h.lstrip("#")
    return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))


def limb(d, a, b, color, w):
    """Отрезок с круглыми концами (stroke-linecap: round)."""
    d.line([a, b], fill=rgb(color), width=int(round(w)))
    r = w / 2.0
    for p in (a, b):
        d.ellipse([p[0] - r, p[1] - r, p[0] + r, p[1] + r], fill=rgb(color))


def rounded_poly(d, pts, color, w):
    """Полигон с закруглёнными углами: заливка + толстая обводка кругами в вершинах."""
    d.polygon(pts, fill=rgb(color))
    for a, b in zip(pts, pts[1:] + pts[:1]):
        d.line([a, b], fill=rgb(color), width=int(round(w)))
    r = w / 2.0
    for p in pts:
        d.ellipse([p[0] - r, p[1] - r, p[0] + r, p[1] + r], fill=rgb(color))


def ground_of(fig, k, P):
    """Линия земли и центр тени — по самой низкой точке стоп/таза."""
    pts = [P(p) for p in fig["ankles"]] + [P(fig["hip"])]
    low = max(p[1] for p in pts)
    cx = sum(p[0] for p in pts) / len(pts)
    return low, cx


def draw_figure(d: ImageDraw.ImageDraw, fig, ox, oy, size):
    k = size / 100.0

    def P(p):
        return (ox + p[0] * k, oy + p[1] * k)

    def W(w):
        return w * k

    ground, gx = ground_of(fig, k, P)
    d.ellipse([gx - W(22), ground + W(1.5), gx + W(22), ground + W(7)],
              fill=(226, 214, 190))

    sho = [P(p) for p in fig["shoulders"]]
    hip = P(fig["hip"])
    head = P(fig["head"])
    head_r = fig["headR"] * k
    knees = [P(p) for p in fig["knees"]]
    ankles = [P(p) for p in fig["ankles"]]
    elbows = [P(p) for p in fig["elbows"]]
    wrists = [P(p) for p in fig["wrists"]]

    sho_c = ((sho[0][0] + sho[1][0]) / 2, (sho[0][1] + sho[1][1]) / 2)

    # ноги
    for i in range(2):
        limb(d, hip, knees[i], PAL["pants"], W(12.5))
        limb(d, knees[i], ankles[i], PAL["pants"], W(11))
        ax, ay = ankles[i]
        if fig.get("feet", "front") == "side":
            d.ellipse([ax - W(3.2), ay - W(3.2), ax + W(9.5), ay + W(3.2)], fill=rgb(PAL["skinDark"]))
        else:
            d.ellipse([ax - W(4.6), ay - W(3.2), ax + W(5.4), ay + W(3.2)], fill=rgb(PAL["skinDark"]))

    # торс: с точкой chest — два сегмента (изогнутая спина), без неё — трапеция
    tw = fig.get("torsoWidth", 19)
    if fig.get("chest"):
        chest = P(fig["chest"])
        limb(d, hip, chest, PAL["shirt"], W(tw - 1))
        limb(d, chest, sho_c, PAL["shirt"], W(tw))
    else:
        ax_, ay_ = hip[0] - sho_c[0], hip[1] - sho_c[1]
        ln = math.hypot(ax_, ay_) or 1
        px, py = -ay_ / ln, ax_ / ln
        hip_l = (hip[0] + px * W(7.6), hip[1] + py * W(7.6))
        hip_r = (hip[0] - px * W(7.6), hip[1] - py * W(7.6))
        rounded_poly(d, [sho[0], sho[1], hip_r, hip_l], PAL["shirt"], W(7))

    # руки: плечо->локоть в футболке, локоть->кисть кожа
    for i in range(2):
        limb(d, sho[i], elbows[i], PAL["shirt"], W(8.4))
        limb(d, elbows[i], wrists[i], PAL["skin"], W(7.2))
        wx, wy = wrists[i]
        d.ellipse([wx - W(3.6), wy - W(3.6), wx + W(3.6), wy + W(3.6)], fill=rgb(PAL["skin"]))

    # шея
    neck = ((sho_c[0] + head[0]) / 2, (sho_c[1] + head[1]) / 2)
    limb(d, sho_c, neck, PAL["skin"], W(7.5))

    # голова: лицо, борода, волосы, глаза
    box = [head[0] - head_r, head[1] - head_r, head[0] + head_r, head[1] + head_r]
    d.ellipse(box, fill=rgb(PAL["skin"]))
    br = head_r * 0.86
    bcy = head[1] + head_r * 0.34
    d.pieslice([head[0] - br, bcy - br, head[0] + br, bcy + br], 52, 128, fill=rgb(PAL["hair"]))
    hr = head_r * 1.04
    d.pieslice([head[0] - hr, head[1] - hr * 1.04, head[0] + hr, head[1] + hr * 0.96],
               180, 360, fill=rgb(PAL["hair"]))
    er = max(1.1, head_r * 0.12)
    for dx in (-0.38, 0.38):
        ex = head[0] + dx * head_r
        ey = head[1] + head_r * 0.10
        d.ellipse([ex - er, ey - er, ex + er, ey + er], fill=rgb(PAL["eye"]))


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--scale", type=int, default=4, help="суперсэмплинг")
    ap.add_argument("--out", default=str(APP / "figures_preview.png"))
    ap.add_argument("--cell", type=int, default=110, help="размер плитки в превью")
    ap.add_argument("--only", default="", help="только эти фигуры, через запятую")
    args = ap.parse_args(argv)

    cell = args.cell
    if args.only:
        wanted = [n.strip() for n in args.only.split(",") if n.strip()]
        DATA["figures"] = {n: DATA["figures"][n] for n in wanted if n in DATA["figures"]}
    names = list(DATA["figures"])
    W, H = cell * len(names), cell
    img = Image.new("RGB", (W * args.scale, H * args.scale), (250, 245, 233))
    d = ImageDraw.Draw(img)

    for i, (name, fig) in enumerate(DATA["figures"].items()):
        ox = i * cell * args.scale
        d.rectangle([ox + 3, 3, ox + cell * args.scale - 3, cell * args.scale - 3],
                    outline=(227, 214, 188), width=2)
        draw_figure(d, fig, ox + 3, 3, (cell - 6) * args.scale)

    img = img.resize((W, H), Image.LANCZOS)
    img.save(args.out)
    print(f"сохранено: {args.out} ({W}x{H})")
    print("позы:", ", ".join(names))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
