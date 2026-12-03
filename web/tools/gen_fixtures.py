#!/usr/bin/env python3
"""Фикстуры паритета: эталонный ответ python-версии на синтетических кадрах.

Скрипт берёт функции из `app/server.py` (метрики, сглаживание, автомат повторов,
сравнение с эталоном), прогоняет по ним синтетические скелеты и складывает результат
в `web/tests/fixtures/parity.json`. Тот же вход прогоняется через `web/js/*` в
`web/tools/test-parity.mjs`: расхождение хотя бы в одном поле означает, что порт
перестал совпадать с оригиналом.

    python3 web/tools/gen_fixtures.py            # из корня репозитория
"""

from __future__ import annotations

import json
import math
import random
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
APP = ROOT / "app"
sys.path.insert(0, str(APP))

import server  # noqa: E402  (нужен sys.path выше)

W, H = 640, 480
TORSO = 130.0
EXERCISES = server.load_exercises()
FIXTURES = ROOT / "web" / "tests" / "fixtures" / "parity.json"


# --- синтетический скелет ---------------------------------------------------
# Настоящий человек не нужен: важны только числа, которые получаются из точек.
# Скелет строится в сагиттальной плоскости (вид сбоку) либо фронтально.
def make_pose(params):
    """params: knee, tilt, hip_y, up, wide, lift, frontal, vis_knees."""
    p = {"knee": 170.0, "tilt": 8.0, "hip_y": 300.0, "up": 0.0, "wide": 0.0,
         "lift": 0.0, "stance": 0.0, "frontal": 0.0, "vis_knees": 0.99}
    p.update(params)
    knee = p["knee"]
    up = p["up"]
    wide = p["wide"]
    lift = p["lift"]
    frontal = p["frontal"] > 0.5
    hip_c = (320.0, p["hip_y"])

    rad = math.radians(p["tilt"])
    sho_c = (hip_c[0] + TORSO * math.sin(rad), hip_c[1] - TORSO * math.cos(rad))

    # таз и плечи: сбоку линия таза схлопывается, фронтально — широкая
    hip_half = 50.0 if frontal else 6.0
    sho_half = 70.0 if frontal else 5.0

    def leg(hip_x):
        a = b = 95.0
        th = math.radians(knee)
        d = math.sqrt(max(a * a + b * b - 2 * a * b * math.cos(th), 1.0))
        cos_a = max(-1.0, min(1.0, (a * a + d * d - b * b) / (2 * a * d)))
        alpha = math.acos(cos_a)
        kne = (hip_x + a * math.sin(alpha), hip_c[1] + a * math.cos(alpha))
        ank = (hip_x, hip_c[1] + d)
        return kne, ank, d

    kne_l, ank_l, _ = leg(hip_c[0] - hip_half)
    kne_r, ank_r, d_r = leg(hip_c[0] + hip_half)
    stance = p["stance"]
    if stance > 0:
        # ширина стойки: разводим стопы, колени уходят вполовину (прыжки, ноги вместе/врозь)
        ank_l = (hip_c[0] - stance * TORSO, ank_l[1])
        ank_r = (hip_c[0] + stance * TORSO, ank_r[1])
        kne_l = ((hip_c[0] - hip_half + ank_l[0]) / 2, kne_l[1])
        kne_r = ((hip_c[0] + hip_half + ank_r[0]) / 2, kne_r[1])
    if lift > 0:                       # поднимаем правую стопу (поза дерева)
        ank_r = (hip_c[0] + 10.0, hip_c[1] + d_r - lift * TORSO)
        kne_r = ((ank_r[0] + hip_c[0] + hip_half) / 2, (ank_r[1] + hip_c[1]) / 2)

    def arm(side):
        # рука: вниз (up=0) -> в стороны (wide) -> над головой, кисти сведены (up=1)
        out_x = (sho_half + 35.0) * (1.0 - up) + 25.0 * up + wide * 85.0
        elb = (sho_c[0] + side * (sho_half + 20.0 * (1.0 - up)),
               sho_c[1] + 70.0 * (1.0 - 1.4 * up))
        wri = (sho_c[0] + side * out_x, sho_c[1] + 130.0 * (1.0 - 1.85 * up))
        return elb, wri

    elb_l, wri_l = arm(-1.0)
    elb_r, wri_r = arm(1.0)

    pts = [(0.0, 0.0)] * 33
    pts[0] = (sho_c[0], sho_c[1] - 55.0)                      # нос
    for i, dx in ((1, -6.0), (2, 6.0), (3, -11.0), (4, 11.0),
                  (5, -15.0), (6, 15.0), (7, -19.0), (8, 19.0)):
        pts[i] = (sho_c[0] + dx, sho_c[1] - 62.0)
    pts[9] = (sho_c[0] - 4.0, sho_c[1] - 57.0)
    pts[10] = (sho_c[0] + 4.0, sho_c[1] - 57.0)
    pts[11] = (sho_c[0] - sho_half, sho_c[1])
    pts[12] = (sho_c[0] + sho_half, sho_c[1])
    pts[13], pts[14] = elb_l, elb_r
    pts[15], pts[16] = wri_l, wri_r
    pts[17] = pts[19] = pts[21] = wri_l                       # кисть левая
    pts[18] = pts[20] = pts[22] = wri_r                       # кисть правая
    pts[23] = (hip_c[0] - hip_half, hip_c[1])
    pts[24] = (hip_c[0] + hip_half, hip_c[1])
    pts[25], pts[26] = kne_l, kne_r
    pts[27], pts[28] = ank_l, ank_r
    pts[29] = pts[31] = ank_l
    pts[30] = pts[32] = ank_r

    vis_knees = p["vis_knees"]
    lms = []
    for i, (x, y) in enumerate(pts):
        vis = vis_knees if i in (25, 26) else 0.99
        # округляем до 4 знаков: фикстура и python-эталон считают по одному и тому же входу
        lms.append([round(x / W, 4), round(y / H, 4), 0.0, round(vis, 2)])
    return lms


def make_world(lms, depth=0.35):
    """Псевдо-3D: разносим точки по z, чтобы 3D-углы отличались от 2D."""
    return [[(p[0] - 0.5) * 2.0, (p[1] - 0.5) * 2.0, ((i % 7) - 3) * depth * 0.02]
            for i, p in enumerate(lms)]


# --- сценарии: ключевые кадры (время, параметры позы) -----------------------
def lerp(a, b, u):
    return a + (b - a) * u


def params_at(keys, t):
    if t <= keys[0][0]:
        return dict(keys[0][1])
    for (t0, p0), (t1, p1) in zip(keys, keys[1:]):
        if t0 <= t <= t1:
            u = 0.0 if t1 == t0 else (t - t0) / (t1 - t0)
            return {k: lerp(p0[k], p1.get(k, p0[k]), u) for k in p0}
    return dict(keys[-1][1])


def build(keys, duration, dt=100, world=False):
    """Ключевые кадры -> список кадров {t, lms, world}."""
    frames = []
    t = 0
    while t <= duration:
        lms = make_pose(params_at(keys, t))
        frames.append({"t": t, "lms": lms, "world": make_world(lms) if world else None})
        t += dt
    return frames


STAND = {"knee": 168.0, "tilt": 8.0, "hip_y": 300.0}
DEEP = {"knee": 92.0, "tilt": 30.0, "hip_y": 370.0}


def scenario_squat():
    """Присед: стойка -> присед (держать 2.5 с) -> стойка, два повтора. Вид сбоку."""
    keys = [
        (0, STAND), (700, STAND),
        (1300, DEEP), (4400, DEEP),
        (5000, STAND), (6600, STAND),
        (7200, DEEP), (10300, DEEP),
        (10900, STAND), (11500, STAND),
    ]
    return build(keys, 11500)


def scenario_burpee():
    """Берпи: стойка -> присед -> планка (2 с) -> присед -> стойка."""
    stand = {"knee": 170.0, "tilt": 8.0, "hip_y": 300.0}
    squat = {"knee": 95.0, "tilt": 40.0, "hip_y": 360.0}
    plank = {"knee": 165.0, "tilt": 70.0, "hip_y": 350.0}
    keys = [
        (0, stand), (400, stand),
        (900, squat), (1900, squat),
        (2400, plank), (4700, plank),
        (5200, squat), (6200, squat),
        (6700, stand), (7300, stand),
    ]
    return build(keys, 7300)


def scenario_arm_raise():
    """Подъём рук фронтально: вниз -> в стороны -> над головой (0.7 с)."""
    down = {"knee": 175.0, "tilt": 0.0, "hip_y": 300.0, "up": 0.0, "wide": 0.0,
            "frontal": 1.0}
    side = {"knee": 175.0, "tilt": 0.0, "hip_y": 300.0, "up": 0.5, "wide": 1.0,
            "frontal": 1.0}
    up = {"knee": 175.0, "tilt": 0.0, "hip_y": 300.0, "up": 1.0, "wide": 0.0,
          "frontal": 1.0}
    keys = [
        (0, down), (700, down),
        (1400, side), (2400, side),
        (3100, up), (4500, up),
        (5100, down), (5800, down),
    ]
    return build(keys, 5800, world=True)


def scenario_tree():
    """Поза дерева: стопа к бедру, затем руки вверх, удержание (hold-режим)."""
    base = {"knee": 175.0, "tilt": 0.0, "hip_y": 300.0, "up": 0.0, "wide": 0.0,
            "lift": 0.0, "frontal": 1.0}
    one_leg = {**base, "lift": 0.5}
    thigh = {**base, "lift": 0.75}
    hands = {**base, "lift": 0.75, "up": 1.0}
    keys = [
        (0, base), (500, base),
        (1000, one_leg), (3500, one_leg),
        (4000, thigh), (6500, thigh),
        (7000, hands), (10500, hands),
        (11500, base),
    ]
    return build(keys, 11500)


def scenario_jumps():
    """Прыжки на месте: ноги вместе -> врозь с руками над головой -> вместе."""
    base = {"knee": 175.0, "tilt": 0.0, "hip_y": 300.0, "up": 0.0, "wide": 0.0,
            "frontal": 1.0, "stance": 0.385}
    together = {**base}
    apart = {**base, "stance": 0.62, "up": 1.0}
    keys = [
        (0, together), (800, together),
        (1100, apart), (2200, apart),
        (2500, together), (3300, together),
        (3600, apart), (4700, apart),
        (5000, together), (5800, together),
    ]
    return build(keys, 5800)


def scenario_not_recognised():
    """Колени закрыты: приложение должно сказать «тело не распознано», а не считать."""
    pose = {"knee": 150.0, "tilt": 0.0, "hip_y": 320.0, "vis_knees": 0.12, "frontal": 1.0}
    return build([(0, pose)], 2900)


def scenario_wrong_view():
    """Упражнение требует вид сбоку, а человек стоит фронтально -> «не тот ракурс»."""
    pose = {"knee": 140.0, "tilt": 5.0, "hip_y": 300.0, "frontal": 1.0}
    return build([(0, pose)], 2900)


# --- прогон через python-логику --------------------------------------------
def run_scenario(exercise_id, frames, view_override="auto"):
    spec = EXERCISES[exercise_id]
    counter = server.PoseSequenceCounter(spec)
    smoother = server.MetricSmoother()
    required = tuple(spec.get("recognition") or server.DEFAULT_RECOGNITION)
    out = []
    for fr in frames:
        lms, world, t = fr["lms"], fr["world"], fr["t"]
        metrics = server.compute_metrics(lms, W, H, view_override)

        angles3d = server.compute_3d_angles(world)
        used3d = False
        if angles3d:
            metrics.update(angles3d)
            mode3d = spec.get("angles_3d", "off")
            if mode3d == "on" or (mode3d == "auto" and metrics["basis"] == "hip_line"):
                metrics["knee_l"] = angles3d["knee3d_l"]
                metrics["knee_r"] = angles3d["knee3d_r"]
                metrics["knee"] = min(angles3d["knee3d_l"], angles3d["knee3d_r"])
                used3d = True

        metrics = smoother.apply(metrics, t)
        parts, recognized = server.recognition_state(metrics, required)

        need = spec.get("requires_basis", "any")
        view_ok = need == "any" or (metrics["basis"] == "hip_line") == (need == "hip_line")

        if not recognized:
            warn = {"code": "not_recognized",
                    "msg": server.missing_parts_message(parts, required)}
            events = [{"type": "warn", **warn}]
            state = dict(counter.state(None, warn), phase="not_recognized")
        elif not view_ok:
            warn = {"code": "view", "msg": spec["view_hint"]}
            events = [{"type": "warn", **warn}]
            state = dict(counter.state(None, warn), phase="wrong_view")
        else:
            events, state = counter.update(t, metrics)

        state["view"] = spec["view"]
        state["view_ok"] = view_ok
        state["recognized"] = recognized
        state["view_override"] = view_override
        state["angles_3d"] = used3d

        metrics_out = {k: v for k, v in metrics.items() if k != "norm"}
        out.append({
            "t": t,
            "detected": True,
            "recognized": recognized,
            "parts": parts,
            "required": list(required),
            "metrics": metrics_out,
            "state": state,
            "events": events,
            "angles_3d": used3d,
        })
    return out


def round_samples():
    """Проверка pyRound: половина к чётному, как round() в Python."""
    rnd = random.Random(20241203)
    values = [0.5, 1.5, 2.5, -0.5, -1.5, -2.5, 0.0625, 0.1875, 0.03125,
              2.675, 1.005, 0.125, 1.0625, 12.3456, -12.3456, 100.0, 0.0]
    values += [rnd.uniform(-200.0, 200.0) for _ in range(60)]
    values += [rnd.uniform(-2.0, 2.0) for _ in range(60)]
    out = []
    for v in values:
        out.append([[v, nd, round(v, nd)] for nd in (0, 1, 2, 3, 4)])
    return out


SCENARIOS = [
    {"id": "squat_side", "exercise": "squat", "view": "auto", "frames": scenario_squat},
    {"id": "burpee_side", "exercise": "burpee", "view": "auto", "frames": scenario_burpee},
    {"id": "arm_raise_front", "exercise": "arm_raise", "view": "auto",
     "frames": scenario_arm_raise},
    {"id": "tree_hold", "exercise": "tree", "view": "front", "frames": scenario_tree},
    {"id": "jumps_front", "exercise": "jumps", "view": "auto",
     "frames": scenario_jumps},
    {"id": "not_recognised", "exercise": "side_bend", "view": "auto",
     "frames": scenario_not_recognised},
    {"id": "wrong_view", "exercise": "squat", "view": "auto", "frames": scenario_wrong_view},
]


def main():
    result = {
        "format": "fitaura.web/parity-v1",
        "generated_by": "web/tools/gen_fixtures.py",
        "frame": {"w": W, "h": H},
        "round_samples": round_samples(),
        "scenarios": [],
    }
    for sc in SCENARIOS:
        frames = sc["frames"]()
        expected = run_scenario(sc["exercise"], frames, sc["view"])
        result["scenarios"].append({
            "id": sc["id"],
            "exercise": sc["exercise"],
            "view": sc["view"],
            "frames": frames,
            "expected": expected,
        })

    FIXTURES.parent.mkdir(parents=True, exist_ok=True)
    FIXTURES.write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":")),
                        encoding="utf-8")
    size = FIXTURES.stat().st_size
    total = sum(len(s["frames"]) for s in result["scenarios"])
    print(f"готово: {FIXTURES.relative_to(ROOT)} — {size / 1024:.0f} КБ, "
          f"{len(result['scenarios'])} сценариев, {total} кадров")
    for sc in result["scenarios"]:
        reps = max(f["state"]["reps"] for f in sc["expected"])
        poses = sum(1 for f in sc["expected"] for e in f["events"] if e["type"] == "pose")
        hints = sum(1 for f in sc["expected"] for e in f["events"] if e["type"] == "hint")
        warns = sum(1 for f in sc["expected"] for e in f["events"] if e["type"] == "warn")
        print(f"  {sc['id']:16s} кадров {len(sc['frames']):3d}  повторов {reps}  "
              f"поз {poses}  подсказок {hints}  предупреждений {warns}")


if __name__ == "__main__":
    main()
