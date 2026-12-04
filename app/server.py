#!/usr/bin/env python3
"""
fitaura demo — сервер.

Задачи сервера: принять кадр от браузера, найти скелет (MediaPipe Pose Landmarker),
нормализовать его и посчитать повторы алгоритмами. Никаких веб-фреймворков —
только стандартная библиотека Python + mediapipe.

    python3 server.py               # http://127.0.0.1:8765
    python3 server.py --port 9000

API:
    GET  /api/health           состояние модели и статистика
    GET  /api/exercises        каталог упражнений (app/data/exercises.json)
    POST /api/frame            {session_id, exercise_id, image} -> скелет + счётчики
    POST /api/reset            {session_id, exercise_id}        -> обнулить счёт
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import json
import math
import os
import sys
import threading
import time
import traceback
import uuid
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import storage as shots_db
import voice_guidance as voice

APP_DIR = Path(__file__).resolve().parent
MODEL_PATH = APP_DIR / "models" / "pose_landmarker_full.task"
STATIC_DIR = APP_DIR / "static"
EXERCISES_PATH = APP_DIR / "data" / "exercises.json"
MAX_BODY = 8 * 1024 * 1024
MAX_REPLAY_FRAMES = 200      # кадров в одной записи повтора
DB_PATH = APP_DIR / "data" / "fitaura.db"

# mediapipe тянет matplotlib и строит кэш шрифтов; без своего каталога это ~50 с при
# каждом старте и падение, если $HOME недоступен. Задаём до импорта mediapipe.
_CACHE = APP_DIR / ".cache"
for sub in ("matplotlib", "mediapipe"):
    ( _CACHE / sub ).mkdir(parents=True, exist_ok=True)
os.environ.setdefault("MPLCONFIGDIR", str(_CACHE / "matplotlib"))
os.environ.setdefault("GLOG_minloglevel", "2")
os.environ.setdefault("TF_CPP_MIN_LOG_LEVEL", "2")

# --- индексы точек MediaPipe Pose (33) -------------------------------------
NOSE = 0
L_SHO, R_SHO = 11, 12
L_ELB, R_ELB = 13, 14
L_WRI, R_WRI = 15, 16
L_HIP, R_HIP = 23, 24
L_KNE, R_KNE = 25, 26
L_ANK, R_ANK = 27, 28
L_PNK, R_PNK = 17, 18       # мизинец — задаёт ширину ладони
L_IND, R_IND = 19, 20       # указательный — задаёт направление пальцев
L_THM, R_THM = 21, 22       # большой палец
L_HEE, R_HEE = 29, 30       # пятка
L_TOE, R_TOE = 31, 32       # носок стопы

KEY_POINTS = (L_SHO, R_SHO, L_HIP, R_HIP, L_KNE, R_KNE, L_ANK, R_ANK)
HEAD_POINTS = (NOSE, 1, 2, 3, 4, 5, 6, 7, 8)   # нос, глаза, уши
MIN_VIS = 0.5
# Частота отправки кадров клиентом (поле infer_fps в упражнении). 0 — «как можно
# чаще»: следующий кадр уходит сразу после ответа, темп задаёт инференс и сеть.
# Для асан 5 к/с достаточно (удержание), для берпи и прыжков нужен максимум.
DEFAULT_INFER_FPS = 12
MAX_INFER_FPS = 30
# Кисти и стопы — мелкие точки: при плохой видимости их направление — шум,
# поэтому по ним молчим, а не подсказываем «наугад».
HAND_MIN_VIS = 0.45
TOE_MIN_VIS = 0.40
# hip_width/torso: фронтально ~0.6, под 45° ~0.35, сбоку ~0.1
HIP_LINE_MIN_RATIO = 0.30


# --- геометрия --------------------------------------------------------------
def dist(a, b):
    return math.hypot(a[0] - b[0], a[1] - b[1])


def angle_deg(a, b, c):
    """Угол в вершине b."""
    v1 = (a[0] - b[0], a[1] - b[1])
    v2 = (c[0] - b[0], c[1] - b[1])
    n1, n2 = math.hypot(*v1), math.hypot(*v2)
    if n1 < 1e-6 or n2 < 1e-6:
        return 0.0
    cos = max(-1.0, min(1.0, (v1[0] * v2[0] + v1[1] * v2[1]) / (n1 * n2)))
    return math.degrees(math.acos(cos))


def mid(a, b):
    return ((a[0] + b[0]) / 2.0, (a[1] + b[1]) / 2.0)


def unit_vec(a, b):
    """Единичный вектор из a в b (None, если точки слиплись)."""
    dx, dy = b[0] - a[0], b[1] - a[1]
    n = math.hypot(dx, dy)
    if n < 1e-6:
        return None
    return (dx / n, dy / n)


def clamp(v, lo, hi):
    return lo if v < lo else hi if v > hi else v


# --- метрики по скелету -----------------------------------------------------
def compute_metrics(lms, width, height, view_override="auto"):
    """lms: 33 точки (x,y,z,vis) в долях кадра.

    view_override: "auto" | "front" | "side" — ручной выбор ракурса: авто определяет
    базис по ширине таза, ручной принудительно ставит hip_line (фронтально) или image (сбоку).
    """
    pts = [(p[0] * width, p[1] * height) for p in lms]
    vis = {i: lms[i][3] for i in range(len(lms))}

    hip_c = mid(pts[L_HIP], pts[R_HIP])
    sho_c = mid(pts[L_SHO], pts[R_SHO])
    torso_px = max(dist(sho_c, hip_c), 1e-3)
    hip_width = abs(pts[R_HIP][0] - pts[L_HIP][0])
    hip_ratio = hip_width / torso_px

    # по контракту: сбоку линия таза схлопывается -> базис "image"
    basis = "hip_line" if hip_ratio >= HIP_LINE_MIN_RATIO else "image"
    if view_override == "front":
        basis = "hip_line"
    elif view_override == "side":
        basis = "image"

    # базис тела: начало в центре таза, X по линии таза, Y вверх
    if basis == "hip_line" and hip_ratio > 0.12:
        ux, uy = (pts[R_HIP][0] - pts[L_HIP][0]), (pts[R_HIP][1] - pts[L_HIP][1])
    else:
        ux, uy = (pts[R_SHO][0] - pts[L_SHO][0]), (pts[R_SHO][1] - pts[L_SHO][1])
    un = math.hypot(ux, uy) or 1.0
    ux, uy = ux / un, uy / un
    vx, vy = -uy, ux
    if (sho_c[0] - hip_c[0]) * vx + (sho_c[1] - hip_c[1]) * vy < 0:
        vx, vy = -vx, -vy

    def body_xy(i):
        dx, dy = pts[i][0] - hip_c[0], pts[i][1] - hip_c[1]
        return (round((dx * ux + dy * uy) / torso_px, 4),
                round((dx * vx + dy * vy) / torso_px, 4))

    norm = [list(body_xy(i)) for i in range(len(pts))]

    trunk_vec = (sho_c[0] - hip_c[0], sho_c[1] - hip_c[1])  # y вниз: плечи выше таза
    trunk_deg = math.degrees(math.atan2(abs(trunk_vec[0]), -trunk_vec[1])) if trunk_vec[1] else 90.0
    trunk_deg = clamp(trunk_deg, 0.0, 90.0)

    knee_l = angle_deg(pts[L_HIP], pts[L_KNE], pts[L_ANK])
    knee_r = angle_deg(pts[R_HIP], pts[R_KNE], pts[R_ANK])

    # опорная/поднятая нога (для позы дерева): опорная — стопа ниже в кадре
    if pts[L_ANK][1] >= pts[R_ANK][1]:
        stand, lifted = L_ANK, R_ANK
        stand_kne, lifted_kne = L_KNE, R_KNE
        stand_hip = L_HIP
    else:
        stand, lifted = R_ANK, L_ANK
        stand_kne, lifted_kne = R_KNE, L_KNE
        stand_hip = R_HIP

    foot_lift = (pts[stand][1] - pts[lifted][1]) / torso_px
    foot_reach = abs(pts[lifted][0] - pts[stand_hip][0]) / torso_px
    knee_of_lifted = angle_deg(pts[lifted_kne - 2], pts[lifted_kne], pts[lifted])

    wrists_above_head = (pts[NOSE][1] - max(pts[L_WRI][1], pts[R_WRI][1])) / torso_px
    wrist_span = abs(pts[L_WRI][0] - pts[R_WRI][0]) / torso_px
    ankle_span = abs(pts[L_ANK][0] - pts[R_ANK][0]) / torso_px

    # --- кисти и стопы: куда смотрят пальцы и носки -------------------------
    # Поза дерева, намасте, ладони на полу в наклоне — всё это про ориентацию
    # кисти, а не про положение запястья. Из 33 точек кисть задаётся тремя:
    # запястье, мизинец и указательный — их разность и есть «куда смотрит ладонь».
    def hand_dir(wri, ind, pnk):
        c = mid(norm[ind], norm[pnk])
        return unit_vec(norm[wri], c)

    def out_sign(index):
        # «кнаружи» — это влево для левой конечности и вправо для правой
        return -1.0 if index in (L_WRI, L_IND, L_ANK, L_TOE) else 1.0

    vis_hand_l = min(vis[L_IND], vis[L_PNK])
    vis_hand_r = min(vis[R_IND], vis[R_PNK])
    vis_foot_l = min(vis[L_TOE], vis[L_ANK])
    vis_foot_r = min(vis[R_TOE], vis[R_ANK])

    palm_l = hand_dir(L_WRI, L_IND, L_PNK)
    palm_r = hand_dir(R_WRI, R_IND, R_PNK)
    toe_l = unit_vec(norm[L_ANK], norm[L_TOE])
    toe_r = unit_vec(norm[R_ANK], norm[R_TOE])

    def axis_metrics(vec, sign, visible):
        """(вверх, кнаружи) единичного вектора; None, если точку не видно."""
        if vec is None or not visible:
            return None, None
        return round(vec[1], 3), round(vec[0] * sign, 3)

    palm_l_up, palm_l_out = axis_metrics(palm_l, out_sign(L_WRI), vis_hand_l >= HAND_MIN_VIS)
    palm_r_up, palm_r_out = axis_metrics(palm_r, out_sign(R_WRI), vis_hand_r >= HAND_MIN_VIS)
    toe_l_up, toe_l_out = axis_metrics(toe_l, out_sign(L_ANK), vis_foot_l >= TOE_MIN_VIS)
    toe_r_up, toe_r_out = axis_metrics(toe_r, out_sign(R_ANK), vis_foot_r >= TOE_MIN_VIS)

    # ладони вместе (намасте): расстояние между центрами кистей
    hand_span = None
    if vis_hand_l >= HAND_MIN_VIS and vis_hand_r >= HAND_MIN_VIS:
        hand_span = round(dist(mid(norm[L_IND], norm[L_PNK]), mid(norm[R_IND], norm[R_PNK])), 3)

    # поднятая стопа (поза дерева): носок поднятой ноги — отдельная метрика
    lift_toe = R_TOE if lifted == L_ANK else L_TOE
    lift_ank = lifted
    lift_vis = min(vis[lift_toe], vis[lift_ank])
    lift_up, lift_out = axis_metrics(unit_vec(norm[lift_ank], norm[lift_toe]),
                                     out_sign(lift_ank), lift_vis >= TOE_MIN_VIS)

    # «обе» — для условий вида palm_up_min: обе ладони должны смотреть вверх
    palm_up = None if palm_l_up is None or palm_r_up is None else min(palm_l_up, palm_r_up)
    toe_up = None if toe_l_up is None or toe_r_up is None else min(toe_l_up, toe_r_up)

    return {
        "basis": basis,
        "hip_ratio": round(hip_width / torso_px, 3),
        "torso_px": round(torso_px, 1),
        "trunk": round(trunk_deg, 1),
        "knee_l": round(knee_l, 1),
        "knee_r": round(knee_r, 1),
        "knee": round(min(knee_l, knee_r), 1),
        "elbow_l": round(angle_deg(pts[L_SHO], pts[L_ELB], pts[L_WRI]), 1),
        "elbow_r": round(angle_deg(pts[R_SHO], pts[R_ELB], pts[R_WRI]), 1),
        "elbow": round(min(angle_deg(pts[L_SHO], pts[L_ELB], pts[L_WRI]),
                          angle_deg(pts[R_SHO], pts[R_ELB], pts[R_WRI])), 1),
        "hip_l": round(angle_deg(pts[L_SHO], pts[L_HIP], pts[L_KNE]), 1),
        "hip_r": round(angle_deg(pts[R_SHO], pts[R_HIP], pts[R_KNE]), 1),
        "hip_height": round((mid(pts[L_ANK], pts[R_ANK])[1] - hip_c[1]) / torso_px, 3),
        "foot_lift": round(foot_lift, 3),
        "foot_reach": round(foot_reach, 3),
        "knee_of_lifted": round(knee_of_lifted, 1),
        "hands_overhead": round(wrists_above_head, 3),
        "wrist_span": round(wrist_span, 3),
        "ankle_span": round(ankle_span, 3),
        # кисти: +1 — пальцы вверх, -1 — вниз; out — +1 кнаружи от тела
        "palm_l_up": palm_l_up, "palm_r_up": palm_r_up, "palm_up": palm_up,
        "palm_l_out": palm_l_out, "palm_r_out": palm_r_out,
        "hand_span": hand_span,
        # стопы: +1 — носок вверх, -1 — вниз; out — +1 кнаружи от тела
        "toe_l_up": toe_l_up, "toe_r_up": toe_r_up, "toe_up": toe_up,
        "toe_l_out": toe_l_out, "toe_r_out": toe_r_out,
        "toe_lift_up": lift_up, "toe_lift_out": lift_out,
        "vis_hand_l": round(vis_hand_l, 3), "vis_hand_r": round(vis_hand_r, 3),
        "vis_hands": round(min(vis_hand_l, vis_hand_r), 3),
        "vis_foot_l": round(vis_foot_l, 3), "vis_foot_r": round(vis_foot_r, 3),
        "vis_feet": round(min(vis_foot_l, vis_foot_r), 3),
        "vis_min": round(min(vis[i] for i in KEY_POINTS), 3),
        "origin_px": [round(hip_c[0], 1), round(hip_c[1], 1)],
        "scale_px": round(torso_px, 1),
        "vis_head": round(max(vis[i] for i in HEAD_POINTS), 3),
        "vis_knees": round(min(vis[L_KNE], vis[R_KNE]), 3),   # видны оба колена
        "vis_knee": round(max(vis[L_KNE], vis[R_KNE]), 3),    # достаточно одного (вид сбоку)
        "vis_arm_l": round(min(vis[L_SHO], vis[L_ELB], vis[L_WRI]), 3),
        "vis_arm_r": round(min(vis[R_SHO], vis[R_ELB], vis[R_WRI]), 3),
        "vis_arm": round(max(min(vis[L_SHO], vis[L_ELB], vis[L_WRI]),
                             min(vis[R_SHO], vis[R_ELB], vis[R_WRI])), 3),
        "vis_arms": round(min(min(vis[L_SHO], vis[L_ELB], vis[L_WRI]),
                              min(vis[R_SHO], vis[R_ELB], vis[R_WRI])), 3),
        "vis_hips": round(min(vis[L_HIP], vis[R_HIP]), 3),
        "vis_ankles": round(min(vis[L_ANK], vis[R_ANK]), 3),
        "stand_leg": "left" if stand == L_ANK else "right",
        "norm": norm,
    }


# --- сглаживание метрик: One-Euro ------------------------------------------
class _LowPass:
    """Однополюсный ФНЧ с переменным коэффициентом."""

    def __init__(self):
        self.y = None

    def __call__(self, x, alpha):
        self.y = x if self.y is None else alpha * x + (1.0 - alpha) * self.y
        return self.y


def _alpha(cutoff_hz, dt):
    tau = 1.0 / (2.0 * math.pi * cutoff_hz)
    return 1.0 / (1.0 + tau / max(dt, 1e-4))


class OneEuro:
    """Адаптивный фильтр: сильно сглаживает в покое, слабо — на быстром движении.

    Именно он спасает от «дребезга» угла у порога, из-за которого автомат повторов
    дёргается туда-сюда. min_cutoff — агрессивность в покое, beta — насколько
    отпускать фильтр при росте скорости.
    """

    def __init__(self, min_cutoff=0.8, beta=0.02, d_cutoff=1.0):
        self.min_cutoff = min_cutoff
        self.beta = beta
        self.d_cutoff = d_cutoff
        self.x_prev = None
        self.xf = _LowPass()
        self.dxf = _LowPass()

    def __call__(self, x, dt):
        if self.x_prev is None:
            self.x_prev = x
        dx = (x - self.x_prev) / max(dt, 1e-4)
        self.x_prev = x
        dx_hat = self.dxf(dx, _alpha(self.d_cutoff, dt))
        cutoff = self.min_cutoff + self.beta * abs(dx_hat)
        return self.xf(x, _alpha(cutoff, dt))


SMOOTHED_KEYS = (
    "knee_l", "knee_r", "knee", "trunk", "hip_l", "hip_r", "elbow_l", "elbow_r",
    "foot_lift", "foot_reach", "hands_overhead", "wrist_span", "ankle_span", "hip_height",
)


class MetricSmoother:
    """Набор One-Euro фильтров: свой на каждую метрику и на каждую сторону."""

    def __init__(self, keys=SMOOTHED_KEYS):
        self.filters = {k: OneEuro() for k in keys}
        self.last_t = None

    def apply(self, metrics, t_ms):
        dt = 1.0 / 15.0 if self.last_t is None else max(1e-3, min((t_ms - self.last_t) / 1000.0, 0.5))
        self.last_t = t_ms
        out = dict(metrics)
        for k, f in self.filters.items():
            if k in out and isinstance(out[k], (int, float)):
                out[k] = round(f(float(out[k]), dt), 3)
        return out


# Какие группы точек умеем проверять. По умолчанию требуем голову и колени,
# но упражнение может переопределить набор (в позе ребёнка колени закрыты корпусом).
RECOGNITION_PARTS = {
    "head": "vis_head",
    "knees": "vis_knees",    # нужны оба колена (фронтальные позы)
    "knee": "vis_knee",      # достаточно одного (вид сбоку: дальнее колено закрыто)
    "arm": "vis_arm",        # хотя бы одна рука целиком (плечо-локоть-запястье)
    "arms": "vis_arms",      # обе руки
    "hips": "vis_hips",
    "ankles": "vis_ankles",
    "hands": "vis_hands",    # обе кисти целиком (для панели; не обязательны)
    "feet": "vis_feet",      # обе стопы целиком (для панели; не обязательны)
}
DEFAULT_RECOGNITION = ("head", "knees")

# Метрики, для которых нужны руки: если поза на них опирается, руки должны быть видны.
ARM_METRICS = {"wrist_span", "hands_overhead", "elbow", "elbow_l", "elbow_r"}
# Ориентация ладоней и стоп: считаются по мелким точкам (пальцы, носки), поэтому
# без видимости этих точек честнее сказать «не видно кистей», чем гадать.
HAND_METRICS = {"palm_up", "palm_l_up", "palm_r_up", "palm_l_out", "palm_r_out", "hand_span"}
TOE_METRICS = {"toe_up", "toe_l_up", "toe_r_up", "toe_l_out", "toe_r_out",
               "toe_lift_up", "toe_lift_out"}
# Эти метрики могут быть None (кисть или стопа не видны). В условиях позы они
# проверяются только когда есть число: иначе человек с руками за краем кадра
# никогда не смог бы засчитать асану.
OPTIONAL_METRICS = HAND_METRICS | TOE_METRICS


def required_parts(spec):
    """Какие группы точек обязаны быть видны для этого упражнения.

    К набору из спецификации добавляем руки, если поза опирается на кисти или локти:
    иначе человек уносит руки за край кадра, и счётчик продолжает считать по мусору.
    """
    parts = list(spec.get("recognition") or DEFAULT_RECOGNITION)
    metrics_used = {
        key.rsplit("_", 1)[0]
        for pose in (spec.get("poses") or [])
        for key in (pose.get("when") or {})
    }
    if metrics_used & ARM_METRICS or metrics_used & HAND_METRICS:
        # сбоку дальняя рука закрыта корпусом — хватает одной
        part = "arm" if spec.get("requires_basis") == "image" else "arms"
        if part not in parts:
            parts.append(part)
    return tuple(parts)
PART_LABELS = {"head": "головы", "knees": "коленей", "knee": "колена",
               "arm": "руки", "arms": "рук", "hips": "таза", "ankles": "стоп",
               "hands": "кистей", "feet": "носков стоп"}


def recognition_state(metrics, required=DEFAULT_RECOGNITION):
    """-> (parts, recognized). Видимость каждой группы и итог по требуемым."""
    parts = {name: float(metrics.get(key) or 0.0) >= MIN_VIS
             for name, key in RECOGNITION_PARTS.items()}
    recognized = all(parts.get(name, False) for name in required)
    return parts, recognized


def body_visibility(metrics):
    """Видимость частей тела для рамки по краям видео, 0…1.

    Верх — голова, низ — ноги, бока — руки. Берём «лучшую» из парных точек:
    при съёмке сбоку дальняя нога закрыта, и это нормально.
    """
    if not metrics:
        return None

    def get(name):
        return float(metrics.get(name) or 0.0)

    legs = min(max(get("vis_knees"), get("vis_knee")), get("vis_ankles"))
    return {
        "head": round(get("vis_head"), 3),
        "legs": round(legs, 3),
        "arm_l": round(get("vis_arm_l"), 3),
        "arm_r": round(get("vis_arm_r"), 3),
    }


def missing_parts_message(parts, required):
    missing = [name for name in required if not parts.get(name)]
    if not missing:
        return ""
    what = " и ".join(PART_LABELS.get(name, name) for name in missing)
    return f"Не видно {what} — поправьте кадр или отойдите"


def compute_3d_angles(world):
    """Углы по world-landmarks: 3D в метрах, без проецирования.

    Нужны там, где 2D-проекция «съедает» движение: сгибание колена видно фронтально
    только в 3D. Вход — список (x, y, z) в метрах (или None).
    """
    if not world or len(world) < 29:
        return None
    p = [(w[0], w[1], w[2]) for w in world]

    def ang3(a, b, c):
        v1 = (a[0] - b[0], a[1] - b[1], a[2] - b[2])
        v2 = (c[0] - b[0], c[1] - b[1], c[2] - b[2])
        n1 = math.sqrt(sum(v * v for v in v1))
        n2 = math.sqrt(sum(v * v for v in v2))
        if n1 < 1e-6 or n2 < 1e-6:
            return 0.0
        cos = max(-1.0, min(1.0, sum(v1[i] * v2[i] for i in range(3)) / (n1 * n2)))
        return math.degrees(math.acos(cos))

    try:
        sho_c = tuple((p[L_SHO][i] + p[R_SHO][i]) / 2 for i in range(3))
        hip_c = tuple((p[L_HIP][i] + p[R_HIP][i]) / 2 for i in range(3))
        trunk3d = math.degrees(math.atan2(
            math.hypot(sho_c[0] - hip_c[0], sho_c[2] - hip_c[2]), abs(sho_c[1] - hip_c[1])))
        return {
            "knee3d_l": round(ang3(p[L_HIP], p[L_KNE], p[L_ANK]), 1),
            "knee3d_r": round(ang3(p[R_HIP], p[R_KNE], p[R_ANK]), 1),
            "elbow3d_l": round(ang3(p[L_SHO], p[L_ELB], p[L_WRI]), 1),
            "elbow3d_r": round(ang3(p[R_SHO], p[R_ELB], p[R_WRI]), 1),
            "hip3d_l": round(ang3(p[L_SHO], p[L_HIP], p[L_KNE]), 1),
            "hip3d_r": round(ang3(p[R_SHO], p[R_HIP], p[R_KNE]), 1),
            "trunk3d": round(clamp(trunk3d, 0.0, 90.0), 1),
        }
    except (IndexError, ZeroDivisionError):
        return None


# Насколько «широко» каждая метрика: используется только для оценки alignment —
# насколько уверенно человек находится внутри условий позы (а не на самой границе).
METRIC_SPANS = {
    "knee": 25.0, "knee_l": 25.0, "knee_r": 25.0,
    "hip_l": 25.0, "hip_r": 25.0,
    "elbow": 25.0, "elbow_l": 25.0, "elbow_r": 25.0,
    "trunk": 15.0,
    "hip_height": 0.40, "foot_lift": 0.30, "foot_reach": 0.30,
    "hands_overhead": 0.40, "wrist_span": 0.50, "ankle_span": 0.50,
    "palm_up": 0.60, "palm_l_up": 0.60, "palm_r_up": 0.60,
    "palm_l_out": 0.60, "palm_r_out": 0.60,
    "hand_span": 0.40,
    "toe_up": 0.60, "toe_l_up": 0.60, "toe_r_up": 0.60,
    "toe_l_out": 0.60, "toe_r_out": 0.60,
    "toe_lift_up": 0.60, "toe_lift_out": 0.60,
}
DEFAULT_SPAN = 0.25


# --- эталонный скелет позы ---------------------------------------------------
# Порядок точек задаётся модулем голосовых подсказок, чтобы индексы совпадали
# и при сравнении с эталоном, и при формулировке команды.
TARGET_JOINTS = voice.JOINTS

FIGURES_PATH = APP_DIR / "static" / "figures.json"
_FIGURES_CACHE: dict = {}
_TARGET_CACHE: dict = {}


def load_figures() -> dict:
    """Скелеты человечков из figures.json (те же, что рисуются в плитках)."""
    global _FIGURES_CACHE
    if not _FIGURES_CACHE:
        try:
            _FIGURES_CACHE = json.loads(FIGURES_PATH.read_text(encoding="utf-8")).get("figures", {})
        except Exception:  # noqa: BLE001
            _FIGURES_CACHE = {}
    return _FIGURES_CACHE


def figure_target(figure_name: str):
    """Эталонный скелет позы в единицах торса: начало в центре таза, +y вверх.

    Координаты иллюстрации (100x100, y вниз) переводятся в систему тела, которую
    использует нормализация: x — «вправо по человеку», y — вверх, масштаб — торс.
    """
    if figure_name in _TARGET_CACHE:
        return _TARGET_CACHE[figure_name]
    fig = load_figures().get(figure_name)
    if not fig:
        return None
    hip = fig["hip"]
    sho_mid = [(fig["shoulders"][0][0] + fig["shoulders"][1][0]) / 2,
               (fig["shoulders"][0][1] + fig["shoulders"][1][1]) / 2]
    torso = math.hypot(sho_mid[0] - hip[0], sho_mid[1] - hip[1]) or 1.0
    # полуширина таза: у иллюстраций таз — одна точка, разводим символически
    hip_half = 0.22 * torso
    # «голова» в скелете — это точка носа (индекс 0 MediaPipe), а в иллюстрации
    # нарисован центр головы. Ставим её анатомически: над линией плеч.
    head_pt = [sho_mid[0], sho_mid[1] - 0.32 * torso]
    raw = [
        head_pt,
        fig["shoulders"][0], fig["shoulders"][1],
        fig["elbows"][0], fig["elbows"][1],
        fig["wrists"][0], fig["wrists"][1],
        [hip[0] - hip_half, hip[1]], [hip[0] + hip_half, hip[1]],
        fig["knees"][0], fig["knees"][1],
        fig["ankles"][0], fig["ankles"][1],
    ]
    # x инвертируем: иллюстрация нарисована «как видит наблюдатель», а в системе тела
    # +x — вправо по человеку (зеркально для фронтальной камеры)
    joints = [[round(-(pt[0] - hip[0]) / torso, 3), round(-(pt[1] - hip[1]) / torso, 3)]
              for pt in raw]
    _TARGET_CACHE[figure_name] = joints
    return joints


def user_joints(metrics):
    """Точки пользователя в том же порядке и той же системе (единицы торса)."""
    norm = (metrics or {}).get("norm")
    if not norm or len(norm) < 33:
        return None
    return [[norm[i][0], norm[i][1]] for i in voice.MP_INDEX]


def compare_with_target(metrics, figure_name):
    """Сравнение скелета с эталоном. Возвращает (эталон, ошибки по точкам).

    Пробуем оба варианта — как есть и зеркально по x: иллюстрация нарисована для
    наблюдателя, а человек может стоять и спиной. Берём тот, где расхождение меньше.
    """
    target = figure_target(figure_name)
    user = user_joints(metrics)
    if not target or not user:
        return None, None
    mirrored = [[-pt[0], pt[1]] for pt in target]

    def errors_for(cand):
        out = []
        for i, (t, u) in enumerate(zip(cand, user)):
            dx, dy = u[0] - t[0], u[1] - t[1]
            out.append((i, dx, dy, math.hypot(dx, dy)))
        return out

    err_a = errors_for(target)
    err_b = errors_for(mirrored)
    mean_a = sum(e[3] for e in err_a) / len(err_a)
    mean_b = sum(e[3] for e in err_b) / len(err_b)
    if mean_b < mean_a:
        return mirrored, err_b
    return target, err_a


# --- счётчики повторов: последовательность поз ------------------------------
class PoseSequenceCounter:
    """Повтор = поймать все позы упражнения по порядку.

    Упражнение описано списком поз (`poses`). Каждая поза — набор условий на метрики
    вида ``{"knee_min": 160, "trunk_max": 25}``: все условия должны выполняться
    одновременно и держаться `hold_ms`, чтобы поза считалась «поймана». Позы ловятся
    строго по порядку; когда поймана последняя — повтор засчитан, последовательность
    начинается заново.

    Два режима (`sequence_mode`):
      * ``repeat`` — циклические упражнения (присед, берпи): после повтора сразу ждём
        первую позу снова (для них это естественно — человек уже вернулся в стойку);
      * ``hold`` — статика (поза дерева): после поимки всех поз асана считается принятой
        и счётчик ждёт, пока позу не разберут (первая поза перестала выполняться), иначе
        одно удержание накрутило бы десяток «повторов».
    """

    def __init__(self, spec):
        self.spec = spec
        self.poses = spec.get("poses") or []
        self.mode = spec.get("sequence_mode", "repeat")
        self.step_hold_ms = spec.get("step_hold_ms", 130)
        self.max_step_ms = spec.get("max_step_ms", 6000)
        self.release_ms = spec.get("release_ms", 400)
        # допуск на дребезг метрик: короткий сбой (моргнула точка, шум угла)
        # не должен обнулять уже накопленное удержание
        self.match_grace_ms = spec.get("match_grace_ms", 300)
        # если поза не закрашивается — подсказываем голосом, что поправить
        # после засчитанного повтора плитки остаются закрашенными: столько миллисекунд
        # или пока не поймана первая поза нового круга (что наступит раньше)
        self.done_hold_ms = spec.get("done_hold_ms", 1000)
        self.hint_after_ms = spec.get("hint_after_ms", 3000)
        self.hint_every_ms = spec.get("hint_every_ms", 4000)
        self.t_hint = None
        self.reps = 0
        self.partials = 0
        self.step = 0
        self.t_ok = None            # с какого момента условие текущей позы выполняется
        self.t_step = None          # с какого момента мы ждём текущую позу
        self.t_rep = None           # начало текущего повтора
        self.left_start = False     # уходили ли из стартовой позы в этом повторе
        self.status = "running"     # running | done (только hold-режим)
        self.t_done = None
        self.last_rep_ms = None
        self.progress = [0.0] * len(self.poses)   # 0..1 — насколько поза «закрашена»
        self.t_last_ok = None                     # последний кадр, где поза совпала
        self.t_hint = None                        # когда последний раз подсказывали
        self.hint_count = 0                       # сколько подсказок выдали по текущей позе
        self.t_rep_done = None                    # когда закончился последний повтор

    # --- условия ---
    @staticmethod
    def pose_matches(pose, metrics):
        for key, limit in (pose.get("when") or {}).items():
            if key.endswith("_min"):
                metric, cmp = key[:-4], "min"
            elif key.endswith("_max"):
                metric, cmp = key[:-4], "max"
            else:
                continue
            value = metrics.get(metric)
            if value is None:
                if metric in OPTIONAL_METRICS:
                    continue          # точку не видно — судить не берёмся
                return False
            if cmp == "min" and value < limit:
                return False
            if cmp == "max" and value > limit:
                return False
        return True

    @staticmethod
    def failed_conditions(pose, metrics):
        """Какие условия позы не выполняются — по убыванию промаха.

        Поза задана порогами («колено ≤ 100»), поэтому по ней можно сказать не только
        «не совпало», но и *что именно* поправить. Метрику, которой сейчас не видно
        (None), пропускаем: советовать про невидимую ладонь — гадание.
        """
        out = []
        for key, limit in (pose.get("when") or {}).items():
            if key.endswith("_min"):
                metric, op = key[:-4], "min"
            elif key.endswith("_max"):
                metric, op = key[:-4], "max"
            else:
                continue
            value = (metrics or {}).get(metric)
            if not isinstance(value, (int, float)):
                continue
            miss = (limit - value) if op == "min" else (value - limit)
            if miss <= 0:
                continue
            span = METRIC_SPANS.get(metric, DEFAULT_SPAN) or DEFAULT_SPAN
            out.append({
                "metric": metric, "op": op, "value": round(float(value), 3),
                "limit": limit, "miss": round(miss / span, 3),
            })
        out.sort(key=lambda c: -c["miss"])
        return out

    def _advance(self, t):
        """Текущая поза поймана: перейти к следующей или засчитать повтор."""
        events = []
        pose = self.poses[self.step]
        events.append({
            "type": "pose", "index": self.step, "name": pose.get("name", f"поза {self.step + 1}"),
            "of": len(self.poses), "rep": self.reps + 1,
        })
        self.progress[self.step] = 1.0
        self.step += 1
        self.t_ok = None
        self.t_last_ok = None
        self.t_step = t
        self.t_hint = None
        self.hint_count = 0
        if self.step >= len(self.poses):
            self.reps += 1
            cycle = t - self.t_rep if self.t_rep is not None else 0
            self.last_rep_ms = int(cycle)
            events.append({"type": "rep", "n": self.reps, "tempo_ms": int(cycle)})
            self.step = 0
            self.t_rep = t
            self.left_start = False
            self.t_rep_done = t          # открываем окно «все позы закрашены»
            if self.mode == "hold":
                self.status = "done"
                self.t_done = t
        return events

    def update(self, t, m):
        events, warn = [], None
        if not self.poses:
            return events, self.state(m, warn)
        if self.t_rep is None:
            self.t_rep = t
        if self.t_step is None:
            self.t_step = t

        # hold-режим: асана принята, ждём, пока её разберут
        if self.status == "done":
            if self.pose_matches(self.poses[0], m):
                self.t_done = t
            elif self.t_done is not None and (t - self.t_done) >= self.release_ms:
                self.status, self.step, self.t_ok = "running", 0, None
                self.t_step, self.t_rep = t, t
                self.left_start = False
                self.progress = [0.0] * len(self.poses)
                self.t_rep_done = None
            return events, self.state(m, warn)

        # окно после повтора: показываем все позы закрашенными, потом чистим прогресс.
        # Если человек уже поймал первую позу нового круга (step ушёл вперёд) — окно
        # больше не нужно, дальше показываем обычный прогресс.
        if self.t_rep_done is not None:
            if self.step > 0:
                # первая поза нового круга уже поймана — чистим хвосты прошлого круга
                # и оставляем закрашенными только реально пойманные позы
                self.progress = [1.0 if i < self.step else 0.0 for i in range(len(self.poses))]
                self.t_rep_done = None
            elif (t - self.t_rep_done) >= self.done_hold_ms:
                self.progress = [0.0] * len(self.poses)
                self.t_rep_done = None

        pose = self.poses[self.step]
        hold_ms = pose.get("hold_ms", self.step_hold_ms)
        pose0_ok = self.pose_matches(self.poses[0], m)
        # ушли из стартовой позы — значит повтор начался (важно для «недоделанных»)
        if self.step > 0 and not pose0_ok:
            self.left_start = True

        if self.pose_matches(pose, m):
            if self.t_ok is None:
                self.t_ok = t
            self.t_last_ok = t
            self.progress[self.step] = round(min(1.0, (t - self.t_ok) / max(hold_ms, 1)), 3)
            if t - self.t_ok >= hold_ms:
                events += self._advance(t)
                # после последней позы счётчик мог уйти в done — это не ошибка

        else:
            # короткий сбой метрик не обнуляет удержание: иначе шум угла в 1–2°
            # у самой границы порога не даёт докопиться до конца
            in_grace = (self.t_last_ok is not None
                        and (t - self.t_last_ok) <= self.match_grace_ms)
            if not in_grace:
                self.t_ok = None
                if self.step < len(self.progress):
                    self.progress[self.step] = 0.0
            # вернулись в стартовую позу, не докончив повтор -> недоделанный
            if not in_grace and self.step > 0 and self.left_start and pose0_ok:
                self.partials += 1
                missed = self.poses[self.step].get("name", "поза")
                warn = {"code": "partial", "msg": f"Пропущено: {missed}"}
                events.append({"type": "warn", **warn})
                self.step = 1
                self.t_ok = None
                self.t_step = t
                self.left_start = False

        # поза не закрашивается — подсказываем голосом, какую точку и куда подвинуть
        pose_now = self.poses[self.step] if self.step < len(self.poses) else None
        if (pose_now is not None
                and (t - self.t_step) >= self.hint_after_ms
                and (self.t_hint is None or (t - self.t_hint) >= self.hint_every_ms)
                and (self.alignment(m, pose_now) or 0) < 85):
            pose = pose_now
            target, errors = compare_with_target(m, pose.get("figure"))
            # Порядок в voice_guidance: невыполненное условие позы (это откалиброванные
            # пороги — ладони, стопы, колени) → расхождение с эталоном → фраза позы.
            hint = voice.describe(
                errors, self.hint_count,
                failed=self.failed_conditions(pose, m),
                pose_hint=pose.get("hint"),
            )
            if hint:
                self.t_hint = t
                self.hint_count += 1
                # клиенту нужен текст в поле msg, остальное — для отладки
                events.append({
                    "type": "hint",
                    "msg": hint["phrase"],
                    "phrase": hint["phrase"],
                    "pattern": hint.get("pattern"),
                    "joint": hint.get("joint"),
                    "metric": hint.get("metric"),
                    "value": hint.get("value"),
                    "limit": hint.get("limit"),
                    "dx": hint.get("dx"),
                    "dy": hint.get("dy"),
                })

        # защита от «зависания» в промежуточной позе
        if self.step > 0 and (t - self.t_step) > self.max_step_ms:
            warn = {"code": "timeout", "msg": "Слишком долго — начните повтор заново"}
            events.append({"type": "warn", **warn})
            self.step, self.t_ok, self.t_step = 0, None, t
            self.t_rep = t
            self.left_start = False

        return events, self.state(m, warn)

    @staticmethod
    def alignment(m, pose):
        """Точность соответствия эталонной позе, 0…100.

        Условия позы — это пороги («колено ≤ 100»), а не точка. Поэтому считаем
        «насколько уверенно внутри порога»: на самой границе 50, вдали от границы 100,
        снаружи 0. Итог — среднее геометрическое: одно проваленное условие тянет
        оценку вниз сильнее, чем подтягивает идеальное, — иначе «руки вниз» при
        требовании «руки над головой» давало бы бодрые 60–70%.
        """
        conditions = (pose or {}).get("when") or {}
        if not m or not conditions:
            return None
        scores = []
        for key, limit in conditions.items():
            if key.endswith("_min"):
                metric, kind = key[:-4], "min"
            elif key.endswith("_max"):
                metric, kind = key[:-4], "max"
            else:
                continue
            actual = m.get(metric)
            if not isinstance(actual, (int, float)):
                if metric in OPTIONAL_METRICS:
                    continue          # ладонь или носок не видно — не учитываем
                return None
            span = METRIC_SPANS.get(metric, DEFAULT_SPAN)
            # +0.5 при точном попадании в порог
            offset = (actual - limit) if kind == "min" else (limit - actual)
            scores.append(clamp(offset / span + 0.5, 0.0, 1.0))
        if not scores:
            return None
        # геометрическое среднее: 100 только если все условия выполнены с запасом
        product = 1.0
        for s in scores:
            product *= max(s, 1e-6)
        return round(100.0 * product ** (1.0 / len(scores)))

    def _target_for_state(self, m):
        """Эталонная поза для наложения на видео (в единицах торса)."""
        if not self.poses:
            return None
        idx = len(self.poses) - 1 if self.status == "done" else min(self.step, len(self.poses) - 1)
        pose = self.poses[idx]
        target, _ = compare_with_target(m, pose.get("figure"))
        if target is None:
            target = figure_target(pose.get("figure"))
        if target is None:
            return None
        return {"figure": pose.get("figure"), "joints": target}

    def state(self, m, warn):
        total = len(self.poses)
        # окно после повтора: показываем, что круг пройден целиком
        window = self.t_rep_done is not None and self.status != "done"
        if self.status == "done" or window:
            caught = [True] * total
            phase = "done" if self.status == "done" else f"done:{self.step}"
        else:
            caught = [i < self.step for i in range(total)]
            phase = f"pose:{self.step}"
        if self.status == "done":
            alignment = 100
        else:
            alignment = self.alignment(m, self.poses[self.step] if self.poses else None)
        return {
            "reps": self.reps,
            "partials": self.partials,
            "phase": phase,
            "tempo_ms": self.last_rep_ms,
            "warn": warn,
            "alignment": alignment,
            "target": self._target_for_state(m),
            "sequence": {
                "step": total if (self.status == "done" or window) else self.step,
                "total": total,
                "caught": caught,
                "progress": [1.0] * total if (self.status == "done" or window) else list(self.progress),
                "names": [p.get("name", f"поза {i + 1}") for i, p in enumerate(self.poses)],
                "hints": [p.get("hint", "") for p in self.poses],
                "holds": [p.get("hold_ms", self.step_hold_ms) for p in self.poses],
                "status": self.status,
            },
        }

    def reset(self):
        self.reps = self.partials = 0
        self.step, self.t_ok, self.t_step, self.t_rep = 0, None, None, None
        self.left_start, self.status, self.t_done = False, "running", None
        self.last_rep_ms = None
        self.progress = [0.0] * len(self.poses)
        self.t_last_ok = None
        self.t_hint = None
        self.hint_count = 0
        self.t_rep_done = None


COUNTERS = {"poses": PoseSequenceCounter}


# --- сессии ----------------------------------------------------------------
class Session:
    """Состояние клиента: счётчик упражнения, свой pose-трекер и фильтры.

    VIDEO-режим MediaPipe держит трек между кадрами, поэтому трекер привязан к сессии
    и требует монотонного таймстемпа. Это и быстрее (в кадре ищется только ROI), и
    стабильнее (точки не «прыгают» от кадра к кадру).
    """

    def __init__(self):
        self.lock = threading.Lock()
        self.exercise_id = None
        self.counter = None
        self.created = time.time()
        self.frames = 0
        self.t0 = None
        self.landmarker = None
        self.landmarker_mode = None
        self.last_ts = 0
        self.smoother = MetricSmoother()
        self.training_id = None      # uuid тренировки: одна сессия = одна тренировка
        self.exercise_uuid = None    # uuid текущего упражнения (для журнала кадров)
        self.last_db_ms = None       # когда последний раз писали кадр в SQLite


SESSIONS: dict[str, Session] = {}
SESSIONS_LOCK = threading.Lock()


MAX_SESSIONS = 8


def get_session(session_id):
    with SESSIONS_LOCK:
        s = SESSIONS.get(session_id)
        if s is None:
            if len(SESSIONS) >= MAX_SESSIONS:      # не держим трекеры бесконечно
                oldest = min(SESSIONS, key=lambda k: SESSIONS[k].created)
                SESSIONS.pop(oldest, None)
            s = SESSIONS[session_id] = Session()
        return s


# --- pose engine -----------------------------------------------------------
class PoseEngine:
    def __init__(self, model_path: Path, prefer_video: bool = True):
        self.model_path = model_path
        self.prefer_video = prefer_video
        self.lock = threading.Lock()
        self.ready = False
        self.error = None
        self.sha256 = ""
        self.mp_version = ""
        self.durations: list[float] = []
        self.landmarker = None
        try:
            self._load()
            self.ready = True
        except Exception as exc:  # noqa: BLE001
            self.error = f"{type(exc).__name__}: {exc}"
            traceback.print_exc()

    def _load(self):
        import mediapipe as mp
        from mediapipe.tasks import python as mp_python
        from mediapipe.tasks.python import vision

        self.mp = mp
        self._mp_python = mp_python
        self._vision = vision
        self.mp_version = getattr(mp, "__version__", "?")
        if not self.model_path.exists():
            raise FileNotFoundError(
                f"нет файла модели: {self.model_path}\n"
                "  скачайте: curl -L -o models/pose_landmarker_full.task "
                "https://storage.googleapis.com/mediapipe-models/pose_landmarker/"
                "pose_landmarker_full/float16/1/pose_landmarker_full.task"
            )
        self.sha256 = hashlib.sha256(self.model_path.read_bytes()).hexdigest()

        # VIDEO — рабочий режим (трекинг): быстрее и стабильнее.
        # IMAGE — запасной: без трека, зато без требований к таймстемпу.
        mode = "video" if self.prefer_video else "image"
        try:
            self.landmarker = self.new_landmarker(mode)
        except Exception:  # noqa: BLE001
            self.landmarker = self.new_landmarker("image")
            mode = "image"
        self.default_mode = mode
        self.landmarker_mode = mode

    def new_landmarker(self, mode: str):
        vision = self._vision
        base = self._mp_python.BaseOptions(model_asset_path=str(self.model_path))
        running = vision.RunningMode.VIDEO if mode == "video" else vision.RunningMode.IMAGE
        # Пороги намеренно мягкие: когда человек поднимает руки, габарит фигуры резко
        # вытягивается вверх, ROI обрезается краем кадра и уверенность детектора падает.
        # С 0.5 скелет терялся именно в этот момент, поэтому 0.35/0.4.
        candidates = [
            dict(running_mode=running, num_poses=1,
                 min_pose_detection_confidence=0.35, min_pose_presence_confidence=0.35,
                 min_tracking_confidence=0.4, output_segmentation_masks=False),
            dict(running_mode=running, num_poses=1, min_pose_detection_confidence=0.35),
        ]
        last = None
        for extra in candidates:
            try:
                return vision.PoseLandmarker.create_from_options(
                    vision.PoseLandmarkerOptions(base_options=base, **extra)
                )
            except TypeError as exc:  # разные версии mediapipe знают разные поля
                last = exc
        raise RuntimeError(f"не удалось создать PoseLandmarker: {last}")

    def landmarker_for(self, session):
        """Трекер на сессию: в VIDEO-режиме у каждой сессии свой трек."""
        if self.default_mode == "image":
            return self.landmarker, "image"
        if session.landmarker is None:
            session.landmarker = self.new_landmarker("video")
            session.landmarker_mode = "video"
            session.last_ts = 0
        return session.landmarker, session.landmarker_mode or "video"

    def avg_ms(self):
        d = self.durations[-30:]
        return round(sum(d) / len(d), 1) if d else None

    def detect(self, jpeg_bytes: bytes, session=None):
        """-> (landmarks|None, world|None, width, height, ms, mode)"""
        import numpy as np

        img = decode_image(jpeg_bytes)
        h, w = img.shape[:2]
        rgb = np.ascontiguousarray(img[:, :, ::-1])  # BGR -> RGB
        mp_image = self.mp.Image(image_format=self.mp.ImageFormat.SRGB, data=rgb)

        landmarker, mode = self.landmarker_for(session) if session is not None else \
            (self.landmarker, self.landmarker_mode)
        t0 = time.perf_counter()
        with self.lock:
            if mode == "video":
                # таймстемп обязан строго возрастать — берём максимум из своего и монотонного
                if session is not None:
                    ts = max(session.last_ts + 1, int(time.monotonic() * 1000))
                    session.last_ts = ts
                else:
                    # вызов без сессии (скрипты, замеры): свой сквозной счётчик
                    self._anon_ts = getattr(self, "_anon_ts", 0) + 1
                    ts = self._anon_ts
                result = landmarker.detect_for_video(mp_image, ts)
            else:
                result = landmarker.detect(mp_image)
        ms = (time.perf_counter() - t0) * 1000
        self.durations.append(ms)
        if self.durations and len(self.durations) > 600:
            del self.durations[:300]
        if not result.pose_landmarks:
            return None, None, w, h, ms, mode
        lms = [[p.x, p.y, p.z, getattr(p, "visibility", 1.0)] for p in result.pose_landmarks[0]]
        world = None
        if getattr(result, "pose_world_landmarks", None):
            world = [[p.x, p.y, p.z] for p in result.pose_world_landmarks[0]]
        return lms, world, w, h, ms, mode


def decode_image(data: bytes):
    """JPEG/PNG -> BGR ndarray. cv2 приходит вместе с mediapipe."""
    import numpy as np

    try:
        import cv2

        arr = np.frombuffer(data, dtype=np.uint8)
        img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
        if img is None:
            raise ValueError("не удалось декодировать изображение")
        return img
    except ImportError:
        from PIL import Image
        import io

        pil = Image.open(io.BytesIO(data)).convert("RGB")
        return np.array(pil)[:, :, ::-1]


ENGINE: PoseEngine | None = None
EXERCISES: dict[str, dict] = {}
DB: "shots_db.Storage | None" = None


def load_exercises():
    """Спецификации упражнений. Частоту отправки кадров приводим к разумной."""
    data = json.loads(EXERCISES_PATH.read_text(encoding="utf-8"))
    for spec in data["exercises"]:
        fps = spec.get("infer_fps", DEFAULT_INFER_FPS)
        if not isinstance(fps, (int, float)) or fps < 0:
            fps = DEFAULT_INFER_FPS
        spec["infer_fps"] = min(MAX_INFER_FPS, int(fps))
    return {e["id"]: e for e in data["exercises"]}


def shot_dots(metrics, lms):
    """Набор точек для записи в базу: нормализованные координаты + видимость.

    Нормализованные точки (центр таза в нуле, единица — длина торса) плюс origin и
    масштаб, поэтому из записи восстанавливаются исходные пиксельные координаты.
    """
    if not metrics:
        return None
    points = []
    for i, p in enumerate(metrics.get("norm") or []):
        vis = lms[i][3] if lms and i < len(lms) else None
        points.append([p[0], p[1], round(float(vis), 2) if vis is not None else None])
    return {
        "keypoints": "mp33",
        "basis": metrics.get("basis"),
        "origin_px": metrics.get("origin_px"),
        "scale_px": metrics.get("scale_px"),
        "points": points,
    }


# --- HTTP ------------------------------------------------------------------
DB_MAX_FPS = 10


def _db_should_write(session, t_ms):
    """Пора ли писать кадр в журнал SQLite (прореживание до DB_MAX_FPS)."""
    step_ms = 1000.0 / DB_MAX_FPS
    if session.last_db_ms is None or (t_ms - session.last_db_ms) >= step_ms:
        session.last_db_ms = t_ms
        return True
    return False


class Handler(SimpleHTTPRequestHandler):
    server_version = "fitaura-demo/0.1"

    def __init__(self, *a, **kw):
        super().__init__(*a, directory=str(STATIC_DIR), **kw)

    def log_message(self, fmt, *args):  # тише в консоли
        if "/api/" in (self.path or ""):
            return
        sys.stderr.write("%s %s\n" % (self.log_date_time_string(), fmt % args))

    # --- helpers
    def _json(self, obj, status=200):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _body(self):
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0:
            return {}
        if length > MAX_BODY:
            raise ValueError("слишком большое тело запроса")
        return json.loads(self.rfile.read(length).decode("utf-8"))

    def end_headers(self):
        if self.path.endswith((".html", ".js", ".css")) or self.path == "/":
            self.send_header("Cache-Control", "no-store")
        super().end_headers()

    # --- routes
    def do_GET(self):
        if self.path.startswith("/api/health"):
            eng = ENGINE
            return self._json({
                "ready": bool(eng and eng.ready),
                "error": eng.error if eng else "engine not initialized",
                "model": {
                    "path": str(MODEL_PATH.relative_to(APP_DIR)),
                    "bytes": MODEL_PATH.stat().st_size if MODEL_PATH.exists() else 0,
                    "sha256": (eng.sha256 if eng else "")[:16],
                },
                "mediapipe": eng.mp_version if eng else "",
                "tracking": eng.default_mode if eng else "",
                "smoothing": "one_euro",
                "db": DB.stats() if DB is not None else {"enabled": False},
                "python": sys.version.split()[0],
                "avg_infer_ms": eng.avg_ms() if eng else None,
                "exercises": list(EXERCISES.keys()),
            })
        if self.path.startswith("/api/exercises"):
            return self._json({"exercises": list(EXERCISES.values())})
        if self.path.startswith("/api/replay"):
            from urllib.parse import parse_qs, urlparse

            q = parse_qs(urlparse(self.path).query)
            exercise_id = (q.get("exercise_id") or [""])[0]
            training_id = (q.get("training_id") or [""])[0]
            try:
                rep = int((q.get("rep") or ["0"])[0])
            except ValueError:
                rep = 0
            if DB is None or not DB.enabled:
                return self._json({"error": "база выключена"}, 503)
            source = (q.get("source") or [""])[0]
            if not exercise_id or rep < 1:
                rows = DB.reps(limit=50, training_id=training_id or None)
                return self._json({"count": len(rows), "replays": rows})
            # сначала стабильный контекст из адреса: он переживает перезагрузку,
            # когда uuid сессии уже другой; потом — прямая пара «сессия + повтор»
            item = DB.get_rep_by_source(exercise_id, source, rep) if source else None
            if not item and training_id:
                item = DB.get_rep(exercise_id, training_id, rep)
            if not item:
                return self._json({"error": "запись не найдена"}, 404)
            return self._json(item)
        if self.path.startswith("/api/shots"):
            from urllib.parse import parse_qs, urlparse

            q = parse_qs(urlparse(self.path).query)
            try:
                limit = max(1, min(int(q.get("limit", ["10"])[0]), 200))
            except ValueError:
                limit = 10
            training = q.get("training_id", [None])[0]
            rows = DB.recent(limit, training) if DB is not None else []
            return self._json({"count": len(rows), "shots": rows})
        if self.path.split("?", 1)[0].rstrip("/") == "":
            # клиент один — Vue; старый «ванильный» удалён
            self.send_response(301)
            self.send_header("Location", "/vue/")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return True
        if self._vue_index():
            return
        return super().do_GET()

    def _vue_index(self):
        """Vue-клиент живёт на /vue/ с обычными адресами (history-режим роутера).

        Файл отдаёт статический обработчик, а всё остальное — например
        /vue/trainings/morning, открытый по ссылке — должно вернуть точку входа,
        иначе браузер получит 404 вместо приложения.
        """
        path = self.path.split("?", 1)[0].split("#", 1)[0]
        if path.rstrip("/") != "/vue" and not path.startswith("/vue/"):
            return False
        if path == "/vue":
            # без слэша на конце относительные пути в index.html уедут на корень
            self.send_response(301)
            self.send_header("Location", "/vue/")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return True
        rel = path[len("/vue"):].lstrip("/")
        candidate = (STATIC_DIR / "vue" / rel) if rel else None
        if candidate is not None and candidate.is_file():
            return False                      # обычный файл: отдаст super().do_GET()
        body = (STATIC_DIR / "vue" / "index.html").read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)
        return True

    def do_POST(self):
        path = self.path.split("?")[0]
        if path not in ("/api/frame", "/api/reset", "/api/replay"):
            return self._json({"error": "not found"}, 404)
        try:
            payload = self._body()
        except ValueError as exc:
            return self._json({"error": str(exc)}, 413)
        except json.JSONDecodeError:
            return self._json({"error": "bad json"}, 400)

        if path == "/api/replay":
            return self._save_replay(payload)

        if path == "/api/reset":
            session = get_session(payload.get("session_id", "default"))
            with session.lock:
                if session.counter:
                    session.counter.reset()
            return self._json({"ok": True})

        return self._handle_frame(payload)

    def _save_replay(self, payload):
        """Сохранить запись повтора (клиент присылает её, если включена галочка)."""
        if DB is None or not DB.enabled:
            return self._json({"error": "база выключена — повторы не сохраняются"}, 503)
        exercise_id = str(payload.get("exercise_id") or "")
        training_id = str(payload.get("training_id") or "")
        frames = payload.get("frames")
        if not exercise_id or not training_id:
            return self._json({"error": "нужны exercise_id и training_id"}, 400)
        if not isinstance(frames, list) or not (1 <= len(frames) <= MAX_REPLAY_FRAMES):
            return self._json({"error": f"frames: ожидался список 1…{MAX_REPLAY_FRAMES}"}, 400)
        try:
            rep = int(payload.get("rep") or 0)
        except (TypeError, ValueError):
            rep = 0
        if rep < 1:
            return self._json({"error": "rep должен быть ≥ 1"}, 400)
        try:
            duration_ms = max(0, int(payload.get("duration_ms") or 0))
            aspect = float(payload.get("aspect") or 4 / 3)
        except (TypeError, ValueError):
            return self._json({"error": "duration_ms/aspect должны быть числами"}, 400)

        source = str(payload.get("source") or "")[:120]
        row_id = DB.add_rep(exercise_id=exercise_id, training_id=training_id, rep=rep,
                            frames=frames, source=source,
                            duration_ms=duration_ms, aspect=aspect)
        if row_id is None:
            return self._json({"error": f"не удалось сохранить: {DB.last_error}"}, 500)
        return self._json({"ok": True, "id": row_id, "rep": rep,
                           "frames": len(frames), "source": source})

    def _handle_frame(self, payload):
        eng = ENGINE
        if not eng or not eng.ready:
            return self._json({"error": "модель не загружена: " + (eng.error if eng else "?")}, 503)

        exercise_id = payload.get("exercise_id")
        spec = EXERCISES.get(exercise_id)
        if not spec:
            return self._json({"error": f"неизвестное упражнение: {exercise_id}"}, 400)

        image = payload.get("image") or ""
        if "," in image:
            image = image.split(",", 1)[1]
        try:
            raw = base64.b64decode(image, validate=False)
        except Exception:  # noqa: BLE001
            return self._json({"error": "bad image"}, 400)
        if not raw:
            return self._json({"error": "empty image"}, 400)

        session = get_session(payload.get("session_id", "default"))
        client_t = payload.get("t")

        try:
            lms, world, w, h, ms, mode = eng.detect(raw, session)
        except Exception as exc:  # noqa: BLE001
            traceback.print_exc()
            return self._json({"error": f"inference failed: {exc}"}, 500)

        with session.lock:
            if session.counter is None or session.exercise_id != exercise_id:
                session.exercise_id = exercise_id
                session.counter = PoseSequenceCounter(spec)
                session.t0 = time.perf_counter()
            if session.frames == 0:
                session.t0 = time.perf_counter()
            session.frames += 1
            t = client_t if isinstance(client_t, (int, float)) else int(time.perf_counter() * 1000)

            # идентификаторы для журнала: тренировка — одна на сессию, упражнение — из спеки
            if session.training_id is None:
                session.training_id = str(uuid.uuid4())
            session.exercise_uuid = spec.get("uuid") or shots_db.exercise_uuid(exercise_id)

            view_override = payload.get("view_override") or "auto"
            if view_override not in ("auto", "front", "side"):
                view_override = "auto"

            if not lms:
                if DB is not None:
                    DB.add_shot(exercise_id=session.exercise_uuid,
                                training_id=session.training_id,
                                has_fullbody=False, orientation="unknown", dots=None)
                return self._json({
                    "t": t, "detected": False, "recognized": False, "infer_ms": round(ms, 1),
                    "landmarks": None, "metrics": None,
                    "parts": {name: False for name in RECOGNITION_PARTS},
                    "body": None,
                    "required": list(spec.get("recognition") or DEFAULT_RECOGNITION),
                    "state": dict(
                        session.counter.state(None, {"code": "no_person",
                                                     "msg": "Не вижу человека в кадре"}),
                        phase="no_person",
                    ),
                    "events": [],
                })

            metrics = compute_metrics(lms, w, h, view_override)

            # 3D-углы из world-landmarks: фронтально 2D «съедает» сгибание колена,
            # в 3D оно видно. Включается спецификацией упражнения (angles_3d).
            angles3d = compute_3d_angles(world)
            used3d = False
            if angles3d:
                metrics.update(angles3d)
                mode3d = spec.get("angles_3d", "off")
                if mode3d == "on" or (mode3d == "auto" and metrics["basis"] == "hip_line"):
                    metrics["knee_l"] = angles3d["knee3d_l"]
                    metrics["knee_r"] = angles3d["knee3d_r"]
                    metrics["knee"] = min(angles3d["knee3d_l"], angles3d["knee3d_r"])
                    used3d = True

            metrics = session.smoother.apply(metrics, t)

            required = required_parts(spec)
            parts, recognized = recognition_state(metrics, required)

            # журнал кадров: пишем не чаще DB_MAX_FPS. На быстрых упражнениях клиент
            # шлёт 30+ кадров в секунду, и «строка на кадр» раздувает базу втрое —
            # для калибровки порогов 10 к/с достаточно.
            if DB is not None and _db_should_write(session, t):
                DB.add_shot(
                    exercise_id=session.exercise_uuid,
                    training_id=session.training_id,
                    has_fullbody=recognized,
                    orientation=shots_db.orientation_from_ratio(metrics.get("hip_ratio")),
                    dots=shot_dots(metrics, lms),
                )

            need = spec.get("requires_basis", "any")
            view_ok = need == "any" or (metrics["basis"] == "hip_line") == (need == "hip_line")

            if not recognized:
                warn = {"code": "not_recognized", "msg": missing_parts_message(parts, required)}
                events = [{"type": "warn", **warn}]
                state = dict(session.counter.state(None, warn), phase="not_recognized")
            elif not view_ok:
                # не тот ракурс: метрика физически ненаблюдаема -> не считаем вовсе,
                # вместо этого просим встать иначе (лучше пусто, чем правдоподобный мусор)
                warn = {"code": "view", "msg": spec["view_hint"]}
                events = [{"type": "warn", **warn}]
                state = dict(session.counter.state(None, warn), phase="wrong_view")
            else:
                events, state = session.counter.update(t, metrics)

            state["view"] = spec["view"]
            state["view_ok"] = view_ok
            state["recognized"] = recognized
            state["view_override"] = view_override
        state["angles_3d"] = used3d

        return self._json({
            "t": t, "detected": True, "recognized": recognized, "infer_ms": round(ms, 1),
            "mode": mode,
            "frame": {"w": w, "h": h},
            "parts": parts, "required": list(required),
            "body": body_visibility(metrics),
            "landmarks": [[round(v, 5) for v in p] for p in lms],
            "metrics": metrics,
            "state": state,
            "events": events,
        })


def main(argv=None):
    global ENGINE, EXERCISES, DB
    ap = argparse.ArgumentParser(description="fitaura demo server")
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--model", default=str(MODEL_PATH))
    ap.add_argument("--pose-mode", choices=("video", "image"), default="video",
                    help="video = с трекингом (быстрее и стабильнее), image = без трека")
    ap.add_argument("--db", default=str(DB_PATH), help="файл SQLite для журнала кадров")
    ap.add_argument("--no-db", action="store_true", help="не писать кадры в базу")
    args = ap.parse_args(argv)

    EXERCISES = load_exercises()
    DB = shots_db.Storage(args.db, enabled=not args.no_db)
    ENGINE = PoseEngine(Path(args.model), prefer_video=args.pose_mode == "video")

    httpd = ThreadingHTTPServer((args.host, args.port), Handler)
    httpd.daemon_threads = True
    url = f"http://{args.host}:{args.port}/"
    print(f"fitaura demo: {url}")
    print(f"  модель: {args.model} ({'ok' if ENGINE.ready else 'ОШИБКА: ' + str(ENGINE.error)})")
    print(f"  упражнения: {', '.join(EXERCISES)}")
    if DB.enabled:
        st = DB.stats()
        print(f"  база: {st['path']} (кадров {st['shots']}, тренировок {st['trainings']})")
    else:
        print(f"  база: выключена ({DB.last_error or '--no-db'})")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nостановлено")
    finally:
        httpd.server_close()
        if DB is not None:
            DB.close()


if __name__ == "__main__":
    main()
