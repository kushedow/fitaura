#!/usr/bin/env python3
"""Генератор синтетической сессии fitaura.skeleton/v1 — для отладки парсеров и алгоритмов.

Это не приложение и не данные реального человека: скелет собран аналитически
(2D IK ног, вид сбоку, приседание). Служит эталоном формата и тестом читателя.

Запуск:
    python3 examples/generate_example.py
Пишет рядом с собой:
    2026-12-02T18-40-12Z_squat.frames.jsonl
    2026-12-02T18-40-12Z_squat.session.yaml
"""

from __future__ import annotations

import hashlib
import json
import math
from pathlib import Path

HERE = Path(__file__).resolve().parent
SESSION_ID = "2026-12-02T18-40-12Z_squat"

# --- антропометрия в долях торса (нормализованные единицы, y вверх) ---------
FEMUR = 1.00      # бедро
SHIN = 0.85       # голень  -> torso/femur = 1.00, torso/shin = 1.18
FOOT = 0.26
NECK_UP = 0.62    # от центра плеч до носа
UPPER_ARM = 0.62
FORE_ARM = 0.55
SHOULDER_HALF = 0.20
HIP_HALF = 0.10
RECORD_FPS = 15
SCALE_PX = 118.4  # пикселей на торс (штатив, дистанция не меняется)
ORG_PX = (612.0, 401.5)

MP33 = [
    "nose", "left_eye_inner", "left_eye", "left_eye_outer", "right_eye_inner",
    "right_eye", "right_eye_outer", "left_ear", "right_ear", "mouth_left",
    "mouth_right", "left_shoulder", "right_shoulder", "left_elbow", "right_elbow",
    "left_wrist", "right_wrist", "left_pinky", "right_pinky", "left_index",
    "right_index", "left_thumb", "right_thumb", "left_hip", "right_hip",
    "left_knee", "right_knee", "left_ankle", "right_ankle", "left_heel",
    "right_heel", "left_foot_index", "right_foot_index",
]
IDX = {name: i for i, name in enumerate(MP33)}


def ang(a, b, c) -> float:
    """Угол в вершине b."""
    v1 = (a[0] - b[0], a[1] - b[1])
    v2 = (c[0] - b[0], c[1] - b[1])
    n1 = math.hypot(*v1)
    n2 = math.hypot(*v2)
    cos = max(-1.0, min(1.0, (v1[0] * v2[0] + v1[1] * v2[1]) / (n1 * n2)))
    return math.degrees(math.acos(cos))


def lerp(a: float, b: float, u: float) -> float:
    return a + (b - a) * u


def ease(u: float) -> float:
    return u * u * (3 - 2 * u)


def skeleton(hip, knee, ankle, trunk_deg, arm_deg, facing=+1):
    """Строит 33 точки в нормализованных координатах (вид сбоку, +x = вперёд)."""
    pts = [None] * 33
    trunk = math.radians(trunk_deg)          # наклон корпуса вперёд от вертикали
    sx = math.sin(trunk) * facing
    sy = math.cos(trunk)
    shoulder = (hip[0] + sx * 1.0, hip[1] + sy * 1.0)

    # таз и плечи «поперёк» кадра в виде сбоку почти совпадают — разводим символически
    for side, k in (("left", -1), ("right", +1)):
        pts[IDX[f"{side}_hip"]] = (hip[0] + k * HIP_HALF * 0.15, hip[1] + k * HIP_HALF * 0.55)
        pts[IDX[f"{side}_shoulder"]] = (shoulder[0] + k * SHOULDER_HALF * 0.15,
                                        shoulder[1] + k * SHOULDER_HALF * 0.55)
        pts[IDX[f"{side}_knee"]] = (knee[0] + k * 0.02, knee[1] + k * 0.02)
        pts[IDX[f"{side}_ankle"]] = (ankle[0] + k * 0.02, ankle[1] + k * 0.02)
        pts[IDX[f"{side}_heel"]] = (ankle[0] - FOOT * 0.7 + k * 0.02, ankle[1] - 0.03)
        pts[IDX[f"{side}_foot_index"]] = (ankle[0] + FOOT * 0.8 * facing + k * 0.02, ankle[1] - 0.03)

        # рука: плечо -> локоть -> запястье, arm_deg = 0 повисает вниз, 90 вперёд
        a = math.radians(arm_deg)
        ex = shoulder[0] + math.sin(a) * UPPER_ARM * facing + k * 0.03
        ey = shoulder[1] - math.cos(a) * UPPER_ARM + k * 0.01
        wx = ex + math.sin(a) * FORE_ARM * facing
        wy = ey - math.cos(a) * FORE_ARM
        pts[IDX[f"{side}_elbow"]] = (ex, ey)
        pts[IDX[f"{side}_wrist"]] = (wx, wy)
        pts[IDX[f"{side}_pinky"]] = (wx + 0.05 * facing, wy - 0.02)
        pts[IDX[f"{side}_index"]] = (wx + 0.06 * facing, wy)
        pts[IDX[f"{side}_thumb"]] = (wx + 0.04 * facing, wy + 0.03)

    nose = (shoulder[0] + sx * NECK_UP, shoulder[1] + sy * NECK_UP)
    pts[IDX["nose"]] = nose
    for name, dx, dy in (
        ("left_eye_inner", -0.02, 0.02), ("left_eye", -0.03, 0.02), ("left_eye_outer", -0.04, 0.02),
        ("right_eye_inner", 0.02, 0.02), ("right_eye", 0.03, 0.02), ("right_eye_outer", 0.04, 0.02),
        ("left_ear", -0.05, -0.01), ("right_ear", 0.05, -0.01),
        ("mouth_left", -0.02, -0.02), ("mouth_right", 0.02, -0.02),
    ):
        pts[IDX[name]] = (nose[0] + dx * facing, nose[1] + dy)
    return pts


def pose(t_phase: float):
    """t_phase: 0 = стойка, 1 = дно приседа (глубина 0.45 торса)."""
    depth = 0.45 * t_phase
    hip = (-0.17 * t_phase, -depth)
    ankle = (0.0, -(FEMUR + SHIN))
    d = math.dist(hip, ankle)
    a_len = (FEMUR ** 2 - SHIN ** 2 + d ** 2) / (2 * d)
    h = math.sqrt(max(FEMUR ** 2 - a_len ** 2, 1e-6))
    ux, uy = ((hip[0] - ankle[0]) / d, (hip[1] - ankle[1]) / d)
    # перпендикуляр в сторону «вперёд» (+x), чтобы колено уходило вперёд
    px, py = -uy, ux
    if px < 0:
        px, py = -px, -py
    knee = (ankle[0] + a_len * ux + h * px, ankle[1] + a_len * uy + h * py)
    trunk = lerp(4.0, 34.0, t_phase)
    arm = lerp(6.0, 78.0, t_phase)
    return skeleton(hip, knee, ankle, trunk, arm)


def frame(seq: int, t_ms: int, pts):
    conf = [0.99] * 33
    for i in range(23, 33):          # стопы и ноги сбоку — чуть менее уверены
        conf[i] = 0.94
    hip_l, hip_r = pts[IDX["left_hip"]], pts[IDX["right_hip"]]
    hip_c = ((hip_l[0] + hip_r[0]) / 2, (hip_l[1] + hip_r[1]) / 2)
    sho_l, sho_r = pts[IDX["left_shoulder"]], pts[IDX["right_shoulder"]]
    sho_c = ((sho_l[0] + sho_r[0]) / 2, (sho_l[1] + sho_r[1]) / 2)

    trunk_axis = (sho_c[0] - hip_c[0], sho_c[1] - hip_c[1])
    trunk_deg = math.degrees(math.atan2(abs(trunk_axis[0]), trunk_axis[1]))
    angles = {
        "knee_l": round(ang(pts[IDX["left_hip"]], pts[IDX["left_knee"]], pts[IDX["left_ankle"]]), 1),
        "knee_r": round(ang(pts[IDX["right_hip"]], pts[IDX["right_knee"]], pts[IDX["right_ankle"]]), 1),
        "hip_l": round(ang(pts[IDX["left_shoulder"]], pts[IDX["left_hip"]], pts[IDX["left_knee"]]), 1),
        "hip_r": round(ang(pts[IDX["right_shoulder"]], pts[IDX["right_hip"]], pts[IDX["right_knee"]]), 1),
        "elbow_l": round(ang(pts[IDX["left_shoulder"]], pts[IDX["left_elbow"]], pts[IDX["left_wrist"]]), 1),
        "elbow_r": round(ang(pts[IDX["right_shoulder"]], pts[IDX["right_elbow"]], pts[IDX["right_wrist"]]), 1),
        "trunk": round(trunk_deg, 1),
        "depth": round(hip_c[1] - pts[IDX["left_ankle"]][1], 3),   # длина ноги в торсах: 1.87 стойка -> 1.42 дно
    }
    return {
        "t": t_ms,
        "seq": seq,
        "ok": 1,
        "org": [ORG_PX[0], ORG_PX[1]],
        "s": SCALE_PX,
        "roll": 0.0,
        "kp": [[round(x, 4), round(y, 4), conf[i]] for i, (x, y) in enumerate(pts)],
        "ang": angles,
        "dir": "L",
        "flags": 0,
    }


def build_frames():
    """Один полный повтор: стойка -> вниз -> дно -> вверх, 22 кадра @15 fps."""
    out, seq = [], 0
    for i in range(22):
        if i < 3:
            u = 0.0
        elif i < 9:
            u = ease((i - 3) / 6)
        elif i < 11:
            u = 1.0
        else:
            u = 1.0 - ease((i - 11) / 10)
        out.append(frame(seq, round(i * 1000 / RECORD_FPS), pose(u)))
        seq += 1
    return out


def main() -> None:
    frames = build_frames()
    frames_path = HERE / f"{SESSION_ID}.frames.jsonl"
    body = "".join(json.dumps(f, ensure_ascii=False, separators=(",", ":")) + "\n" for f in frames)
    frames_path.write_text(body, encoding="utf-8")
    digest = hashlib.sha256(body.encode()).hexdigest()

    knee_min = min(f["ang"]["knee_l"] for f in frames)
    header = f"""# Синтетическая сессия fitaura.skeleton/v1 — сгенерирована generate_example.py.
# Не данные реального человека; пригодна только для отладки парсеров и алгоритмов.
schema: fitaura.skeleton/v1
session_id: {SESSION_ID}
created_at: 2026-12-02T18:40:12Z
app: {{ name: fitaura, version: 0.1.0 }}
encoding: jsonl

capture:
  device: synthetic
  resolution: [640, 640]
  capture_fps: 30
  infer_fps: 30
  record_fps: {RECORD_FPS}
  mirrored: false
  view: lateral
  distance_m: 2.8
  lighting: {{ lux_est: 300, backlight: false }}

pose:
  model: synthetic_ik
  model_version: "1"
  keypoints: mp33
  min_confidence: 0.5
  smoothing: none
  smoothing_params: {{}}

normalization:
  version: 1
  basis: image
  origin: hip_center
  scale_mode: calibrated
  scale_value: {SCALE_PX}
  rotate: none
  units: torso
  ratio_check: {{ torso_over_femur: 1.0, torso_over_shin: 1.18, tolerance: 0.2 }}
  store_raw: false

person:
  profile_id: prf_synthetic
  height_cm: 178
  calibration: {{ t_pose_ok: true, a_pose_ok: true, mean_kp_conf: 0.91 }}

workout:
  plan_id: beginner-full-body-1
  exercise: {{ spec_id: squat_bodyweight, spec_version: 3 }}
  target: {{ kind: reps, value: 12, sets: 3 }}

result:
  # кэш; обязан пересчитываться из frames
  reps: 1
  valid_reps: 1
  partials: 0
  rom_ratio: {((180.0 - knee_min) / 180.0):.3f}
  min_knee_deg: {knee_min}
  mean_tempo_ms: {len(frames) * 1000 // RECORD_FPS}
  violations: []

frames: {frames_path.name}
frames_count: {len(frames)}
frames_sha256: {digest}
"""
    (HERE / f"{SESSION_ID}.session.yaml").write_text(header, encoding="utf-8")
    print(f"ok: {len(frames)} кадров -> {frames_path.name}, {frames_path.stat().st_size} Б")


if __name__ == "__main__":
    main()
