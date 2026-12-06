"""Метрики по скелету: из 33 точек MediaPipe — углы, наклоны, размахи, видимость.

Здесь же пороги видимости (какие точки считаются видимыми), наборы метрик для
распознавания и оценка 3D-углов по world-landmarks.
"""

from __future__ import annotations

import math

from .geometry import angle_deg, clamp, dist, mid, unit_vec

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
    при съёмке сбоку дальняя нога закрыта, и это нормально. `arm` — «лучшая» из рук,
    передняя: по ней красятся бока, когда упражнение снимают сбоку.
    """
    if not metrics:
        return None

    def get(name):
        return float(metrics.get(name) or 0.0)

    legs = min(max(get("vis_knees"), get("vis_knee")), get("vis_ankles"))
    arm_l = get("vis_arm_l")
    arm_r = get("vis_arm_r")
    return {
        "head": round(get("vis_head"), 3),
        "legs": round(legs, 3),
        "arm_l": round(arm_l, 3),
        "arm_r": round(arm_r, 3),
        # передняя рука: при съёмке сбоку дальняя закрыта корпусом, и краснеть ей не за что
        "arm": round(max(arm_l, arm_r), 3),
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


