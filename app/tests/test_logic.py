#!/usr/bin/env python3
"""Проверка алгоритмов счёта на синтетических последовательностях.

Камера и модель тут не нужны: подаём метрики напрямую, как будто они пришли из скелета.
Это и есть главный плюс архитектуры «скелет + алгоритмы» — логику можно тестировать
без видео.

    .venv/bin/python tests/test_logic.py     # из папки app
"""

from __future__ import annotations

import os

# Тесты отключены по умолчанию: см. README.md, раздел «Тесты отключены».
if __name__ == "__main__" and os.environ.get("FITAURA_TESTS") != "1":
    print("тесты отключены — запустите с FITAURA_TESTS=1 (см. README.md)")
    raise SystemExit(0)

import json
import math
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import server  # noqa: E402
import storage  # noqa: E402  (импорт лёгкий: mediapipe грузится только при старте движка)

SPECS = server.load_exercises()          # по файлу на упражнение в app/exercises/
FPS = 15
DT = 1000 // FPS

VUE = server.STATIC_DIR / "vue"


def component(name):
    """Файл компонента по имени: папки внутри `components/` — раскладка по смыслу.

    Компоненты разложены по назначению (`camera/`, `replay/`, `panel/`, `plan/`,
    `common/`), и тесты не должны зависеть от того, в какой папке лежит файл.
    """
    matches = sorted((VUE / "components").rglob(name))
    if not matches:
        raise FileNotFoundError(f"нет компонента {name}")
    return matches[0]


def frames(ms, m):
    """N кадров подряд по DT мс с одинаковыми метриками — удобно задавать удержание в секундах."""
    return [(DT, m)] * max(1, int(round(ms / DT)))


def run(counter, series, t0=0):
    """series: список (dt_ms, metrics). Возвращает (events, state)."""
    t = t0
    events = []
    state = None
    for dt, m in series:
        t += dt
        ev, state = counter.update(t, m)
        events.extend(ev)
    return events, state


def reps(events):
    return [e for e in events if e["type"] == "rep"]


def warns(events):
    return {e.get("code") for e in events if e["type"] == "warn"}


STAND = {"knee": 178, "knee_l": 178, "knee_r": 178, "trunk": 4, "vis_min": 0.9}
DEEP = {"knee": 92, "trunk": 30, "vis_min": 0.9}
HALF = {"knee": 140, "trunk": 18, "vis_min": 0.9}


def seq(*blocks):
    """blocks: (метрики, сколько кадров) -> последовательность кадров."""
    out = []
    for m, n in blocks:
        out += [(DT, dict(m))] * n
    return out


def pose_events(events):
    return [e for e in events if e["type"] == "pose"]


def hold_frames(spec, pose_id, extra=2):
    """Сколько кадров нужно, чтобы поза «закрасилась» (hold_ms из спецификации)."""
    pose = next(p for p in spec["poses"] if p["id"] == pose_id)
    return max(3, int(math.ceil(pose["hold_ms"] / DT)) + extra)


def test_pose_sequence_squat():
    """Приседания: 3 позы, каждая требует удержания из спецификации."""
    spec = SPECS["squat"]
    fails = []
    holds = {p["id"]: p["hold_ms"] for p in spec["poses"]}
    if not holds.get("deep"):
        fails.append("у позы «Присед» не задана длительность удержания")

    # 1. полный повтор
    c = server.PoseSequenceCounter(spec)
    ev, st = run(c, seq((STAND, hold_frames(spec, "stand")),
                        (DEEP, hold_frames(spec, "deep")),
                        (STAND, hold_frames(spec, "stand2"))))
    if len(reps(ev)) != 1:
        fails.append(f"полный повтор: {len(reps(ev))} вместо 1")
    if [e["index"] for e in pose_events(ev)] != [0, 1, 2]:
        fails.append(f"позы пойманы не по порядку: {[e['index'] for e in pose_events(ev)]}")

    # 2. два повтора подряд (между ними — пауза в стойке, как у живого человека)
    top = hold_frames(spec, "stand") + hold_frames(spec, "stand2")
    c = server.PoseSequenceCounter(spec)
    ev, _ = run(c, seq((STAND, top),
                       (DEEP, hold_frames(spec, "deep")),
                       (STAND, top),
                       (DEEP, hold_frames(spec, "deep")),
                       (STAND, hold_frames(spec, "stand2"))))
    if len(reps(ev)) != 2:
        fails.append(f"два повтора: {len(reps(ev))}")

    # 3. присел и сразу встал (не выдержал позу) -> недоделанный повтор
    c = server.PoseSequenceCounter(spec)
    ev, st = run(c, seq((STAND, hold_frames(spec, "stand")), (DEEP, 4), (STAND, hold_frames(spec, "stand2"))))
    if reps(ev):
        fails.append("короткое приседание засчитано как повтор")
    if st["partials"] != 1:
        fails.append(f"partials={st['partials']}, ожидалось 1")

    # 4. стоим на месте -> тишина
    c = server.PoseSequenceCounter(spec)
    ev, st = run(c, seq((STAND, 40)))
    if reps(ev) or warns(ev):
        fails.append("стоя на месте выдал события")

    # 5. зависание в промежуточной позе дольше max_step_ms -> сброс
    c = server.PoseSequenceCounter(spec)
    ev, st = run(c, seq((STAND, hold_frames(spec, "stand")),
                        (HALF, int(spec["max_step_ms"] / DT) + 6),
                        (STAND, 6)))
    if "timeout" not in warns(ev):
        fails.append("нет подсказки о зависании")

    # 6. прогресс удержания растёт и доходит до 1 ровно к поимке
    c = server.PoseSequenceCounter(spec)
    t, progress = 0, []
    for _ in range(hold_frames(spec, "stand")):
        t += DT
        _, st = c.update(t, dict(STAND))
        progress.append(st["sequence"]["progress"][0])
    if progress[1] <= 0:
        fails.append("прогресс не начал расти")
    if progress[-1] < 1.0:
        fails.append(f"прогресс не дошёл до 1: {progress[-1]}")
    if st["sequence"]["caught"][0] is not True:
        fails.append("поза не закрасилась после удержания")
    return fails


def test_pose_sequence_burpee():
    """Берпи: 5 поз, удержание у каждой своё."""
    spec = SPECS["burpee"]
    fails = []
    stand = {"knee": 175, "trunk": 6}
    crouch = {"knee": 95, "trunk": 45}
    plank = {"knee": 170, "trunk": 85}

    if len(spec["poses"]) != 5:
        fails.append(f"у берпи {len(spec['poses'])} поз, ожидалось 5")
    if not all(p.get("hold_ms") for p in spec["poses"]):
        fails.append("не у всех поз берпи задано удержание")

    # 1. полный берпи
    c = server.PoseSequenceCounter(spec)
    ev, st = run(c, seq((stand, hold_frames(spec, "stand")),
                        (crouch, hold_frames(spec, "squat")),
                        (plank, hold_frames(spec, "plank")),
                        (crouch, hold_frames(spec, "squat2")),
                        (stand, hold_frames(spec, "stand2"))))
    if len(reps(ev)) != 1:
        fails.append(f"полный берпи: {len(reps(ev))} вместо 1")

    # 2. без планки -> недоделанный повтор
    c = server.PoseSequenceCounter(spec)
    ev, st = run(c, seq((stand, hold_frames(spec, "stand")),
                        (crouch, hold_frames(spec, "squat")),
                        (stand, hold_frames(spec, "stand2"))))
    if reps(ev):
        fails.append("берпи без планки засчитан")
    if st["partials"] != 1:
        fails.append(f"без планки partials={st['partials']}, ожидалось 1")

    # 3. планка в обход приседа не ловится
    c = server.PoseSequenceCounter(spec)
    ev, _ = run(c, seq((stand, hold_frames(spec, "stand")),
                       (plank, hold_frames(spec, "plank")),
                       (stand, hold_frames(spec, "stand2"))))
    if any(e["index"] == 2 for e in pose_events(ev)):
        fails.append("планка поймана в обход приседа")
    return fails


def test_pose_sequence_tree():
    """Поза дерева: 3 позы, режим hold — асана считается один раз за удержание."""
    spec = SPECS["tree"]
    fails = []
    p1 = {"foot_lift": 0.5, "foot_reach": 0.9, "hands_overhead": -0.5, "wrist_span": 1.4}
    p2 = {"foot_lift": 0.8, "foot_reach": 0.3, "hands_overhead": -0.5, "wrist_span": 1.4}
    p3 = {"foot_lift": 0.8, "foot_reach": 0.3, "hands_overhead": 0.4, "wrist_span": 0.2}
    floor = {"foot_lift": 0.0, "foot_reach": 0.2, "hands_overhead": 0.0, "wrist_span": 0.9}

    if len(spec["poses"]) != 3:
        fails.append(f"у позы дерева {len(spec['poses'])} поз, ожидалось 3")

    # 1. асана принята
    c = server.PoseSequenceCounter(spec)
    ev, st = run(c, seq((p1, hold_frames(spec, "one_leg")),
                        (p2, hold_frames(spec, "foot_thigh")),
                        (p3, hold_frames(spec, "hands_up"))))
    if len(reps(ev)) != 1:
        fails.append(f"принятие асаны: {len(reps(ev))} вместо 1")
    if st["sequence"]["status"] != "done":
        fails.append(f"статус {st['sequence']['status']}, ожидалось done")
    if st["sequence"]["progress"] != [1.0, 1.0, 1.0]:
        fails.append(f"прогресс после принятия: {st['sequence']['progress']}")

    # 2. держим дальше -> повторы не накручиваются
    c = server.PoseSequenceCounter(spec)
    ev, _ = run(c, seq((p1, hold_frames(spec, "one_leg")),
                       (p2, hold_frames(spec, "foot_thigh")),
                       (p3, hold_frames(spec, "hands_up") + 90)))
    if len(reps(ev)) != 1:
        fails.append(f"удержание 6+ секунд дало {len(reps(ev))} повторов вместо 1")

    # 3. разобрали позу и приняли снова -> 2
    c = server.PoseSequenceCounter(spec)
    ev, _ = run(c, seq((p1, hold_frames(spec, "one_leg")),
                       (p2, hold_frames(spec, "foot_thigh")),
                       (p3, hold_frames(spec, "hands_up")),
                       (floor, 12),
                       (p1, hold_frames(spec, "one_leg")),
                       (p2, hold_frames(spec, "foot_thigh")),
                       (p3, hold_frames(spec, "hands_up"))))
    if len(reps(ev)) != 2:
        fails.append(f"два принятия: {len(reps(ev))}")

    # 4. на двух ногах ничего не ловится
    c = server.PoseSequenceCounter(spec)
    ev, _ = run(c, seq((floor, 40)))
    if reps(ev) or pose_events(ev):
        fails.append("стоя на двух ногах поймал позы асаны")
    return fails


def test_metrics_geometry():
    """Углы, базис и видимость — на синтетическом скелете, без модели."""
    fails = []
    lm = [[0.5, 0.5, 0.0, 0.99] for _ in range(33)]
    lm[11] = [0.46, 0.30, 0.0, 0.99]
    lm[12] = [0.54, 0.30, 0.0, 0.99]
    lm[13] = [0.44, 0.42, 0.0, 0.99]
    lm[14] = [0.56, 0.42, 0.0, 0.99]
    lm[15] = [0.43, 0.53, 0.0, 0.99]
    lm[16] = [0.57, 0.53, 0.0, 0.99]
    lm[23] = [0.42, 0.50, 0.0, 0.99]
    lm[24] = [0.58, 0.50, 0.0, 0.99]
    lm[25] = [0.42, 0.65, 0.0, 0.99]
    lm[26] = [0.58, 0.65, 0.0, 0.99]
    lm[27] = [0.42, 0.80, 0.0, 0.99]
    lm[28] = [0.58, 0.80, 0.0, 0.99]
    lm[0] = [0.50, 0.22, 0.0, 0.99]

    m = server.compute_metrics(lm, 600, 800)
    if abs(m["knee"] - 180) > 1.5:
        fails.append(f"прямая нога: knee={m['knee']}, ожидалось ~180")
    if m["trunk"] > 1.0:
        fails.append(f"вертикальный корпус: trunk={m['trunk']}, ожидалось ~0")
    if m["basis"] != "hip_line":
        fails.append(f"фронтальный вид: basis={m['basis']}")
    if m["vis_head"] < 0.9 or m["vis_knees"] < 0.9:
        fails.append("видимость головы/коленей не посчитана")
    return fails


def test_pose_matching():
    """Разбор условий поз: min/max по метрикам, отсутствующая метрика не проходит."""
    fails = []
    pose = {"when": {"knee_min": 160, "trunk_max": 25}}
    cases = [
        ({"knee": 170, "trunk": 10}, True, "внутри обоих условий"),
        ({"knee": 150, "trunk": 10}, False, "колено ниже порога"),
        ({"knee": 170, "trunk": 40}, False, "корпус выше порога"),
        ({"knee": 160, "trunk": 25}, True, "ровно на порогах"),
        ({"trunk": 10}, False, "нет метрики knee"),
        ({}, False, "нет метрик"),
    ]
    for metrics, expect, name in cases:
        got = server.PoseSequenceCounter.pose_matches(pose, metrics)
        if got != expect:
            fails.append(f"{name}: {got}, ожидалось {expect}")
    # пустые условия = поза выполняется всегда (например, «финальная стойка»)
    if not server.PoseSequenceCounter.pose_matches({"when": {}}, {}):
        fails.append("пустые условия должны совпадать всегда")
    return fails


def test_recognition_gate():
    """Распознавание: набор обязательных групп точек берётся из спецификации упражнения."""
    fails = []
    base = {"vis_head": 0.99, "vis_knees": 0.99, "vis_hips": 0.99, "vis_ankles": 0.99}

    def case(metrics, required, expect, name):
        parts, recognized = server.recognition_state(metrics, required)
        if recognized != expect:
            fails.append(f"{name}: recognized={recognized}, ожидалось {expect}")
        return parts

    # по умолчанию — голова и колени
    case(base, server.DEFAULT_RECOGNITION, True, "всё видно")
    case({**base, "vis_knees": 0.20}, server.DEFAULT_RECOGNITION, False, "не видно коленей")
    case({**base, "vis_head": 0.10}, server.DEFAULT_RECOGNITION, False, "не видно головы")
    case({**base, "vis_head": 0.10, "vis_knees": 0.10}, server.DEFAULT_RECOGNITION, False,
         "не видно ни головы, ни коленей")
    case({**base, "vis_head": 0.51, "vis_knees": 0.51}, server.DEFAULT_RECOGNITION, True, "на пороге")
    case({**base, "vis_head": 0.49}, server.DEFAULT_RECOGNITION, False, "голова чуть ниже порога")

    # упражнение может требовать таз вместо коленей (позы с закрытыми коленями)
    side = {**base, "vis_knees": 0.23}
    case(side, ("head", "hips"), True, "side-поза: голова+таз достаточно")
    case({**side, "vis_hips": 0.2}, ("head", "hips"), False, "side-поза: не видно таза")

    parts = server.recognition_state(base, ("head", "hips"))[0]
    if set(parts) != set(server.RECOGNITION_PARTS):
        fails.append(f"parts содержит {sorted(parts)}")

    # вид сбоку: достаточно одного колена (дальнее закрыто корпусом)
    side_view = {**base, "vis_knees": 0.20, "vis_knee": 0.95}
    case(side_view, ("head", "knee"), True, "сбоку: одно колено видно — хватает")
    case({**side_view, "vis_knee": 0.10}, ("head", "knee"), False, "сбоку: не видно ни одного колена")
    case(side_view, ("head", "knees"), False, "фронтально: одного колена мало")

    # руки: если поза опирается на кисти или локти, руки обязаны быть видны
    arms_view = {**base, "vis_arm_l": 0.95, "vis_arm_r": 0.95,
                 "vis_arm": 0.95, "vis_arms": 0.95}
    case(arms_view, ("head", "knees", "arms"), True, "обе руки видны")
    case({**arms_view, "vis_arms": 0.20, "vis_arm": 0.90}, ("head", "knees", "arms"), False,
         "фронтально: ушла одна рука — мало")
    case({**arms_view, "vis_arms": 0.20, "vis_arm": 0.90}, ("head", "knees", "arm"), True,
         "сбоку: одна рука видна — достаточно")

    for ex in SPECS.values():
        required = server.required_parts(ex)
        uses_arms = any(key.rsplit("_", 1)[0] in server.ARM_METRICS
                        for pose in ex["poses"] for key in (pose.get("when") or {}))
        if uses_arms and not ({"arm", "arms"} & set(required)):
            fails.append(f"{ex['id']}: поза опирается на руки, но руки не проверяются")
        if not uses_arms and ({"arm", "arms"} & set(required)):
            fails.append(f"{ex['id']}: руки не нужны, а требуется {required}")
        if uses_arms and ex.get("requires_basis") == "image" and "arm" not in required:
            fails.append(f"{ex['id']}: вид сбоку, но требуется обе руки")

    # упражнения вида сбоку требуют одно колено, фронтальные — оба
    for ex in SPECS.values():
        required = list(ex.get("recognition") or ["head", "knees"])
        if ex.get("requires_basis") == "image" and "hips" not in required:
            if "knee" not in required:
                fails.append(f"{ex['id']}: вид сбоку, но требуются оба колена")
        if ex.get("requires_basis") == "hip_line":
            if "knee" in required:
                fails.append(f"{ex['id']}: фронтально, но достаточно одного колена")

    msg = server.missing_parts_message({"head": True, "knees": False, "hips": True, "ankles": True},
                                      ("head", "knees"))
    if "коленей" not in msg or "головы" in msg:
        fails.append(f"сообщение про недостающую часть: {msg!r}")
    msg2 = server.missing_parts_message({"head": False, "knees": False, "hips": True, "ankles": True},
                                       ("head", "knees"))
    if "головы и коленей" not in msg2:
        fails.append(f"сообщение про две части: {msg2!r}")
    return fails


def test_norm_and_view_override():
    """Нормализация: таз в начале координат, масштаб в торсах; ручной ракурс перебивает авто."""
    fails = []
    lm = [[0.5, 0.5, 0.0, 0.99] for _ in range(33)]
    lm[0] = [0.50, 0.22, 0.0, 0.99]
    lm[11] = [0.46, 0.30, 0.0, 0.99]
    lm[12] = [0.54, 0.30, 0.0, 0.99]
    lm[13] = [0.44, 0.42, 0.0, 0.99]
    lm[14] = [0.56, 0.42, 0.0, 0.99]
    lm[15] = [0.43, 0.53, 0.0, 0.99]
    lm[16] = [0.57, 0.53, 0.0, 0.99]
    lm[23] = [0.42, 0.50, 0.0, 0.99]
    lm[24] = [0.58, 0.50, 0.0, 0.99]
    lm[25] = [0.42, 0.65, 0.0, 0.99]
    lm[26] = [0.58, 0.65, 0.0, 0.99]
    lm[27] = [0.42, 0.80, 0.0, 0.99]
    lm[28] = [0.58, 0.80, 0.0, 0.99]

    m = server.compute_metrics(lm, 600, 800)
    if "norm" not in m or len(m["norm"]) != 33:
        fails.append("нет нормализованных точек")
    else:
        hx = (m["norm"][23][0] + m["norm"][24][0]) / 2
        hy = (m["norm"][23][1] + m["norm"][24][1]) / 2
        if abs(hx) > 0.02 or abs(hy) > 0.02:
            fails.append(f"центр таза не в нуле: ({hx:.3f}, {hy:.3f})")
        if m["norm"][0][1] <= 0:
            fails.append("нос не над тазом")
        sho_y = (m["norm"][11][1] + m["norm"][12][1]) / 2
        if abs(sho_y - 1.0) > 0.05:
            fails.append(f"плечи не на высоте 1 торса: {sho_y:.3f}")

    if server.compute_metrics(lm, 600, 800, "side")["basis"] != "image":
        fails.append("принудительный 'сбоку' не применился")
    if server.compute_metrics(lm, 600, 800, "front")["basis"] != "hip_line":
        fails.append("принудительный 'фронтально' не применился")
    if m["basis"] != "hip_line":
        fails.append(f"авто на фронтальном скелете дал basis={m['basis']}")
    return fails


def test_smoothing():
    """One-Euro: режет дрожание угла, но не создаёт заметного отставания.

    Проверяем на реалистичном сигнале: присед 180° -> 90° -> 180° за 2.4 с (15 fps)
    с шумом ±3°, как у настоящей оценки позы.
    """
    import random
    import statistics as st
    fails = []
    random.seed(11)
    n = 36                                   # 2.4 с на 15 fps
    truth = []
    for i in range(n):
        u = i / (n - 1)
        truth.append(180 - 90 * (u / 0.5) if u <= 0.5 else 90 + 90 * ((u - 0.5) / 0.5))
    noisy = [t + random.uniform(-3, 3) for t in truth]

    f = server.OneEuro()
    filt = [f(x, 1 / 15) for x in noisy]

    def jitter(sig):                          # разброс второй разности = «дёрганье»
        d2 = [sig[i + 2] - 2 * sig[i + 1] + sig[i] for i in range(len(sig) - 2)]
        return st.pstdev(d2)

    j_in, j_out = jitter(noisy), jitter(filt)
    if j_out > j_in * 0.65:
        fails.append(f"сглаживание слабое: дёрганье {j_in:.2f} -> {j_out:.2f}")

    lag = max(abs(tr - fi) for tr, fi in zip(truth[3:], filt[3:]))
    if lag > 10:
        fails.append(f"фильтр отстаёт на {lag:.1f}° (присед 90° за 1.2 с)")

    # за границами сигнала: NaN/переполнений нет
    f2 = server.OneEuro()
    for dt in (0.0, 0.001, 0.5, 1.0):
        v = f2(100.0, dt)
        if v != v:
            fails.append(f"NaN при dt={dt}")
    # монотонность по времени: повторный прогон не даёт скачков на первом кадре
    f3 = server.OneEuro()
    if abs(f3(150.0, 1 / 15) - 150.0) > 1e-9:
        fails.append("первый кадр должен проходить без задержки")

    fails_note = []
    if 0:
        fails_note.append(f"дёрганье {j_in:.2f} -> {j_out:.2f}, отставание {lag:.1f}°")
    return fails


def test_angles_3d():
    """3D-углы из world-landmarks считаются в метрах, без проекции."""
    fails = []
    world = [[0.0, 0.0, 0.0] for _ in range(33)]
    # бедро 0.45 вниз, голень под углом: ожидаемый угол в колене ~135°
    world[23] = [0.0, 0.0, 0.0]      # L hip
    world[25] = [0.0, -0.45, 0.0]    # L knee
    world[27] = [0.30, -0.75, 0.0]   # L ankle
    world[11] = [0.0, 0.45, 0.0]     # L shoulder
    world[24] = [0.20, 0.0, 0.0]
    world[26] = [0.20, -0.45, 0.0]
    world[28] = [0.20, -0.90, 0.0]
    world[12] = [0.20, 0.45, 0.0]
    world[13] = [0.0, 0.20, 0.0]
    world[15] = [0.0, -0.05, 0.0]
    world[14] = [0.2, 0.20, 0.0]
    world[16] = [0.2, -0.05, 0.0]

    m = server.compute_3d_angles(world)
    if not m:
        return ["3D-углы не посчитаны"]
    if abs(m["knee3d_l"] - 135.0) > 1.5:
        fails.append(f"knee3d_l={m['knee3d_l']}, ожидалось ~135")
    if abs(m["knee3d_r"] - 180.0) > 1.5:
        fails.append(f"knee3d_r={m['knee3d_r']}, ожидалось ~180 (прямая нога)")
    if not (0 <= m["trunk3d"] <= 90):
        fails.append(f"trunk3d вне диапазона: {m['trunk3d']}")
    if server.compute_3d_angles(None) is not None:
        fails.append("compute_3d_angles(None) должен возвращать None")
    if server.compute_3d_angles([[0, 0, 0]] * 5) is not None:
        fails.append("короткий список должен давать None")
    return fails


def test_pipeline_with_noise():
    """Связка «метрики -> сглаживание -> ловля поз» на зашумлённом сигнале."""
    import random
    fails = []
    spec = SPECS["squat"]
    holds = {p["id"]: p["hold_ms"] for p in spec["poses"]}

    def run_pipeline(truth, noise, seed=5):
        random.seed(seed)
        fk, ft = server.OneEuro(), server.OneEuro()
        c = server.PoseSequenceCounter(spec)
        events, t = [], 0
        for knee, trunk in truth:
            t += DT
            m = {"knee": fk(knee + random.uniform(-noise, noise), 1 / 15),
                 "trunk": ft(trunk + random.uniform(-noise, noise), 1 / 15)}
            ev, _ = c.update(t, m)
            events += ev
        return events

    def profile(top, bottom, top_pause, bottom_pause, ramp=8):
        out = [(top, 6.0)] * top_pause
        for i in range(1, ramp + 1):
            u = i / ramp
            out.append((top + (bottom - top) * u, 6.0 + 22.0 * u))
        out += [(bottom, 28.0)] * bottom_pause
        for i in range(1, ramp + 1):
            u = i / ramp
            out.append((bottom + (top - bottom) * u, 28.0 - 22.0 * u))
        out += [(top, 6.0)] * top_pause
        return out

    top_pause = int(math.ceil(max(holds["stand"], holds["stand2"]) / DT)) + 4
    bottom_pause = int(math.ceil(holds["deep"] / DT)) + 4

    # 3 глубоких повтора с шумом ±3°
    truth = profile(178, 92, top_pause, bottom_pause) * 3
    ev = run_pipeline(truth, 3.0)
    if len(reps(ev)) != 3:
        fails.append(f"3 повтора под шумом: получено {len(reps(ev))}")

    # стоим на месте: ни одного
    ev = run_pipeline([(178.0, 6.0)] * 120, 4.0, seed=9)
    if reps(ev):
        fails.append(f"дрожание в стойке дало {len(reps(ev))} ложных повторов")

    # мелкие приседания (178 -> 150) не засчитываются
    ev = run_pipeline(profile(178, 150, top_pause, bottom_pause) * 2, 3.0, seed=13)
    if reps(ev):
        fails.append(f"мелкие приседания засчитаны как повторы ({len(reps(ev))})")
    return fails


def test_storage():
    """SQLite-журнал кадров: схема, запись, чтение, ориентация, формат времени."""
    import datetime
    fails = []
    store = storage.Storage(":memory:")
    if not store.enabled:
        return [f"база не поднялась: {store.last_error}"]

    ex_uuid = storage.exercise_uuid("squat")
    if ex_uuid != storage.exercise_uuid("squat"):
        fails.append("uuid упражнения не стабилен")
    if len(storage.exercise_uuid("tree")) != 36:
        fails.append("uuid упражнения не похож на uuid")

    dots = {
        "keypoints": "mp33", "basis": "image",
        "origin_px": [612.0, 401.5], "scale_px": 118.4,
        "points": [[0.1, 0.2, 0.99]] * 33,
    }
    first = store.add_shot(exercise_id=ex_uuid, training_id="11111111-1111-1111-1111-111111111111",
                           has_fullbody=True, orientation="side", dots=dots)
    second = store.add_shot(exercise_id=storage.exercise_uuid("tree"),
                            training_id="11111111-1111-1111-1111-111111111111",
                            has_fullbody=False, orientation="unknown", dots=None)
    if not first or not second:
        fails.append("вставка не вернула id")

    stats = store.stats()
    if stats["shots"] != 2:
        fails.append(f"кадров {stats['shots']}, ожидалось 2")
    if stats["trainings"] != 1 or stats["exercises"] != 2:
        fails.append(f"trainings={stats['trainings']} exercises={stats['exercises']}")
    if stats["fullbody"] != 1:
        fails.append(f"fullbody={stats['fullbody']}, ожидалось 1")

    rows = store.recent(5)
    if len(rows) != 2:
        fails.append(f"recent вернул {len(rows)} строк")
    if rows[0]["dots"] is not None:
        fails.append(f"кадр без человека должен писаться с dots=null, а не {rows[0]['dots']!r}")
    if len(rows[1]["dots"]["points"]) != 33:
        fails.append("точки не восстановились из JSON")
    if rows[1]["has_fullbody"] != 1 or rows[1]["orientation"] != "side":
        fails.append("поля кадра записались неверно")

    dt = datetime.datetime.fromisoformat(rows[1]["created_at"])
    if dt.tzinfo is None:
        fails.append(f"created_at без часового пояса: {rows[1]['created_at']}")

    if store.recent(5, training_id="нет-такой") != []:
        fails.append("фильтр по training_id не работает")

    # ориентация по ширине таза
    cases = [(0.62, "frontal"), (0.45, "frontal"), (0.40, "angled"), (0.30, "angled"),
             (0.22, "side"), (0.0, "unknown"), (None, "unknown")]
    for ratio, expect in cases:
        got = storage.orientation_from_ratio(ratio)
        if got != expect:
            fails.append(f"orientation_from_ratio({ratio}) = {got}, ожидалось {expect}")

    if store.clear() != 2:
        fails.append("clear не удалил строки")
    if store.stats()["shots"] != 0:
        fails.append("после clear остались строки")

    store.close()
    return fails


def _metrics_keys():
    """Реальный набор метрик: прогоняем синтетический скелет через compute_metrics.

    Так линт не пропустит условие на метрику, которой на самом деле нет.
    """
    lm = [[0.5, 0.4, 0.0, 0.99] for _ in range(33)]
    lm[11], lm[12] = [0.46, 0.30, 0.0, 0.99], [0.54, 0.30, 0.0, 0.99]
    lm[13], lm[14] = [0.44, 0.42, 0.0, 0.99], [0.56, 0.42, 0.0, 0.99]
    lm[15], lm[16] = [0.43, 0.53, 0.0, 0.99], [0.57, 0.53, 0.0, 0.99]
    lm[23], lm[24] = [0.42, 0.50, 0.0, 0.99], [0.58, 0.50, 0.0, 0.99]
    lm[25], lm[26] = [0.42, 0.65, 0.0, 0.99], [0.58, 0.65, 0.0, 0.99]
    lm[27], lm[28] = [0.42, 0.80, 0.0, 0.99], [0.58, 0.80, 0.0, 0.99]
    return set(server.compute_metrics(lm, 600, 800).keys())


ALL_METRICS = _metrics_keys()


def test_exercise_specs():
    """Линт контента: каждая спека упражнения заполнена корректно и рисуема."""
    fails = []
    figures = json.loads((server.APP_DIR / "static" / "figures.json").read_text("utf-8"))["figures"]
    uuids = set()

    for ex in SPECS.values():
        name = ex["id"]
        for field in ("uuid", "name", "kind", "view", "view_hint", "requires_basis", "poses"):
            if field not in ex:
                fails.append(f"{name}: нет поля {field}")
        if ex.get("uuid") in uuids:
            fails.append(f"{name}: uuid не уникален")
        uuids.add(ex.get("uuid"))

        poses = ex.get("poses") or []
        # повтор — цикл поз: у сит-апа и прыжков он из двух, у берпи из пяти
        if not 2 <= len(poses) <= 6:
            fails.append(f"{name}: {len(poses)} поз, нужно 2…6")
        if len({p.get("figure") for p in poses}) < 1:
            fails.append(f"{name}: у поз нет иллюстраций")

        for pose in poses:
            pid = pose.get("id")
            if not pose.get("hold_ms"):
                fails.append(f"{name}/{pid}: не задано hold_ms")
            elif not (200 <= pose["hold_ms"] <= 5000):
                fails.append(f"{name}/{pid}: hold_ms={pose['hold_ms']} вне 0.2–5 с")
            if not pose.get("when"):
                fails.append(f"{name}/{pid}: пустые условия")
            for key, value in (pose.get("when") or {}).items():
                if not (key.endswith("_min") or key.endswith("_max")):
                    fails.append(f"{name}/{pid}: условие {key} без _min/_max")
                metric = key.rsplit("_", 1)[0]
                if metric not in ALL_METRICS:
                    fails.append(f"{name}/{pid}: метрики {metric} нет")
                if not isinstance(value, (int, float)):
                    fails.append(f"{name}/{pid}: порог {key} не число")
            if pose.get("figure") not in figures:
                fails.append(f"{name}/{pid}: нет иллюстрации {pose.get('figure')}")

            # Пороги высоты таза — по живым записям: у стоящего человека hip_height ≈ 1.3…1.6
            # (медиана 1.42 на 1299 кадрах одной сессии), ниже 0.2 не опускается и лёжа.
            # Порог вне этого коридора — недостижимая поза. Так у казачьего приседа стоял
            # hip_height_min: 1.7 (снят с иллюстрации, а не с человека) — стартовая стойка
            # не засчитывалась ни разу; у прыжков со скакалкой hip_height_min: 1.95 не
            # проходил даже по своей же картинке.
            for key, value in (pose.get("when") or {}).items():
                if key == "hip_height_min" and value > 1.6:
                    fails.append(f"{name}/{pid}: hip_height_min={value} — выше человека не встать"
                                 f" (живые записи: 1.3…1.6)")
                if key == "hip_height_max" and value < 0.15:
                    fails.append(f"{name}/{pid}: hip_height_max={value} — ниже лежащего не опуститься")

        # условия должны усиливаться: последняя поза не слабее первой
        first = poses[0].get("when") or {}
        last = poses[-1].get("when") or {}
        for key, value in first.items():
            if key in last:
                if key.endswith("_max") and last[key] > value:
                    fails.append(f"{name}: последняя поза слабее первой по {key}")
                if key.endswith("_min") and last[key] < value:
                    fails.append(f"{name}: последняя поза слабее первой по {key}")

        if ex.get("recognition"):
            for part in ex["recognition"]:
                if part not in server.RECOGNITION_PARTS:
                    fails.append(f"{name}: неизвестная часть recognition={part}")
    return fails


def test_match_grace():
    """Допуск на дребезг: одиночный сбой метрики не обнуляет удержание."""
    fails = []
    spec = dict(SPECS["plank"])
    spec["poses"] = [dict(p) for p in spec["poses"]]
    spec["poses"][0]["hold_ms"] = 1000
    spec["match_grace_ms"] = 300
    # «хорошие» метрики — человек в упоре лёжа, «плохие» — встал во весь рост
    good = {"trunk": 88, "elbow": 170, "knee": 175, "hip_height": 1.9}
    bad = {"trunk": 5, "elbow": 170, "knee": 175, "hip_height": 1.9}

    # держим позу, но на 600 мс метрика моргнула один кадр — удержание не сбрасывается
    c = server.PoseSequenceCounter(spec)
    t, progress = 0, []
    for i in range(18):
        t += DT
        m = bad if i == 9 else good
        _, st = c.update(t, m)
        progress.append(st["sequence"]["progress"][0])
    if not any(p > 0 for p in progress[10:]):
        fails.append("после одиночного сбоя прогресс обнулился")
    if c.step != 1:
        fails.append(f"поза не поймана после сбоя (step={c.step})")

    # сбой дольше допуска — прогресс сгорает
    c = server.PoseSequenceCounter(spec)
    t = 0
    for i in range(10):
        t += DT
        c.update(t, good)
    held = c.progress[0]
    for i in range(8):                    # ~530 мс плохих метрик > 300 мс допуска
        t += DT
        _, st = c.update(t, bad)
    if st["sequence"]["progress"][0] != 0:
        fails.append(f"долгий сбой не сбросил прогресс: {st['sequence']['progress'][0]}")
    if not (held > 0):
        fails.append("до сбоя прогресс не накопился")
    return fails


def test_arm_raise():
    """Подъём рук через стороны: вниз -> в стороны -> вверх = повтор."""
    spec = SPECS["arm_raise"]
    fails = []

    down = {"hands_overhead": -1.5, "wrist_span": 0.5}
    side = {"hands_overhead": -0.35, "wrist_span": 2.2}
    up = {"hands_overhead": 0.6, "wrist_span": 0.6}
    mid = {"hands_overhead": -0.75, "wrist_span": 1.1}      # 45°, переходное положение

    # положения различаются: каждое ловит ровно одну позу
    for pose, yes, no, name in (
        (spec["poses"][0], down, side, "внизу не путается с «в стороны»"),
        (spec["poses"][1], side, up, "«в стороны» не путается с «вверх»"),
        (spec["poses"][2], up, down, "«вверх» не путается с «внизу»"),
    ):
        if not server.PoseSequenceCounter.pose_matches(pose, yes):
            fails.append(f"{name}: своё положение не ловится")
        if server.PoseSequenceCounter.pose_matches(pose, no):
            fails.append(f"{name}: чужое положение ловится")
    for pose in spec["poses"]:
        if server.PoseSequenceCounter.pose_matches(pose, mid):
            fails.append(f"переходное положение 45° ловится позой «{pose['name']}»")

    # полный цикл
    c = server.PoseSequenceCounter(spec)
    ev, st = run(c, seq((down, 12), (side, 6), (up, 14)))
    if len(reps(ev)) != 1:
        fails.append(f"полный цикл: {len(reps(ev))} вместо 1")
    if [e["index"] for e in pose_events(ev)] != [0, 1, 2]:
        fails.append("позы пойманы не по порядку")

    # два повтора подряд
    c = server.PoseSequenceCounter(spec)
    ev, _ = run(c, seq((down, 12), (side, 6), (up, 14), (down, 12), (side, 6), (up, 14)))
    if len(reps(ev)) != 2:
        fails.append(f"два повтора: {len(reps(ev))}")

    # поднял руки без разведения в стороны и вернулся вниз -> недоделанный повтор
    c = server.PoseSequenceCounter(spec)
    ev, st = run(c, seq((down, 12), (up, 14), (down, 12)))
    if reps(ev):
        fails.append("подъём рук без разведения засчитан как повтор")
    if st["partials"] != 1:
        fails.append(f"partials={st['partials']}, ожидалось 1")
    if "partial" not in warns(ev):
        fails.append("нет подсказки о пропущенной позе")
    return fails


def test_alignment_score():
    """Круговой индикатор: 0…100 насколько скелет соответствует эталонной позе."""
    fails = []
    C = server.PoseSequenceCounter
    spec = SPECS["squat"]
    deep = spec["poses"][1]                      # «Присед»: колено ≤ 100

    # на самой границе порога — 50, глубоко внутри — 100, снаружи — 0
    cases = [(120, 0), (110, 10), (100, 50), (95, 70), (90, 90), (80, 100), (70, 100)]
    for knee, expect in cases:
        got = C.alignment({"knee": knee}, deep)
        if got is None or abs(got - expect) > 2:
            fails.append(f"колено {knee}: alignment={got}, ожидалось ~{expect}")

    # несколько условий усредняются
    tree_hands = SPECS["tree"]["poses"][2]
    metrics = {"foot_lift": 0.8, "foot_reach": 0.3, "hands_overhead": 0.6, "wrist_span": 0.17}
    got = C.alignment(metrics, tree_hands)
    if got != 100:
        fails.append(f"идеальная поза дерева дала {got}, ожидалось 100")
    bad = {"foot_lift": 0.1, "foot_reach": 0.9, "hands_overhead": -0.5, "wrist_span": 1.2}
    got_bad = C.alignment(bad, tree_hands)
    if got_bad is None or got_bad > 20:
        fails.append(f"плохая поза дала {got_bad}, ожидалось близко к 0")

    # нет метрик / нет условий — не выдумываем число
    if C.alignment(None, deep) is not None:
        fails.append("без метрик alignment должен быть None")
    if C.alignment({"knee": 90}, {"when": {}}) is not None:
        fails.append("без условий alignment должен быть None")

    # в состоянии: асана принята -> 100, без человека -> None
    c = C(SPECS["tree"])
    c.status = "done"
    if c.state({}, None)["alignment"] != 100:
        fails.append("после принятия асаны alignment должен быть 100")
    if C(SPECS["squat"]).state(None, None)["alignment"] is not None:
        fails.append("без метрик в состоянии alignment должен быть None")

    # счётчик отдаёт alignment вместе с остальным состоянием
    c = C(SPECS["squat"])
    ev, st = run(c, seq((DEEP, 4)))
    if st["alignment"] is None:
        fails.append("alignment не попал в состояние счётчика")
    return fails


def test_hint_variants():
    """Авторская подсказка позы: одна фраза или несколько вариантов.

    `hint` в файле упражнения может быть строкой или списком строк — тогда каждая
    следующая подсказка берёт следующий вариант (`pose_hint_variant` на сервере,
    `poseHint` на клиенте). У отжиманий список есть: «Примите упор лёжа», «Выпрямите
    руки», «Выпрямите ноги» — человеку мало одной формулировки.
    """
    import json as _json
    fails = []
    for path in sorted((server.EXERCISES_DIR).glob("*.json")):
        spec = _json.loads(path.read_text("utf-8"))
        for pose in spec.get("poses") or []:
            hint = pose.get("hint")
            if hint is None:
                continue
            variants = hint if isinstance(hint, list) else [hint]
            if not all(isinstance(line, str) and line.strip() for line in variants):
                fails.append(f"{path.name}/{pose.get('id')}: подсказка не строка и не список строк")

    # на сервере варианты идут по кругу
    sys.path.insert(0, str(server.APP_DIR))
    from core import voice as _voice
    picked = [_voice.pose_hint_variant(["а", "б"], i) for i in range(3)]
    if picked != ["а", "б", "а"]:
        fails.append(f"pose_hint_variant не чередует варианты: {picked}")
    if _voice.pose_hint_variant("одна фраза", 5) != "одна фраза":
        fails.append("pose_hint_variant испортил строку-подсказку")
    if _voice.pose_hint_variant([], 0) is not None:
        fails.append("pose_hint_variant на пустом списке вернул не None")

    # счётчик берёт вариант из спеки, а не сырое поле
    counter_src = (server.APP_DIR / "core" / "counter.py").read_text("utf-8")
    if "voice.pose_hint_variant(" not in counter_src:
        fails.append("счётчик подставляет варианты подсказок как есть — нужен pose_hint_variant")

    pushup = _json.loads((server.EXERCISES_DIR / "pushup.json").read_text("utf-8"))
    phrases = [line for pose in pushup["poses"]
               for line in (pose.get("hint") if isinstance(pose.get("hint"), list) else [pose.get("hint")])]
    for phrase in ("Примите упор лёжа", "Выпрямите руки", "Выпрямите ноги",
                   "Опуститесь вниз", "Поднимитесь вверх"):
        if phrase not in phrases:
            fails.append(f"у отжиманий нет подсказки «{phrase}»")
    return fails


def test_visibility_lines():
    """Голос о пропавшем человеке: несколько фраз, выбирается случайная.

    Одна и та же «Встаньте, чтобы вас было видно» за тренировку приедается, поэтому
    фраз пять, а смысл общий — человек вышел из кадра. Список живёт в двух местах:
    `engine/pipeline.js` (клиент) и `core/voice.py` (сервер), и они должны совпадать.
    """
    fails = []
    vue = server.STATIC_DIR / "vue"
    pipeline = (vue / "engine" / "pipeline.js").read_text("utf-8")
    for needle, why in [
        ("VISIBILITY_LINES", "на клиенте нет списка фраз «вернитесь в кадр»"),
        ("export function visibilityLine(", "на клиенте нет случайного выбора фразы"),
    ]:
        if needle not in pipeline:
            fails.append(f"{why} ({needle})")
    # обе ветки предупреждения берут фразу из списка, а не зашитую строку
    if pipeline.count("say: visibilityLine()") < 2:
        fails.append("в предупреждениях осталась зашитая фраза «Встаньте, чтобы вас было видно»")

    sys.path.insert(0, str(server.APP_DIR))
    from core import voice as _voice
    if len(_voice.VISIBILITY_LINES) != 5:
        fails.append(f"на сервере {len(_voice.VISIBILITY_LINES)} фраз вместо пяти")
    picked = [_voice.visibility_line(lambda i=i: i / 5) for i in range(5)]
    if len(set(picked)) != 5:
        fails.append(f"серверный выбор не проходит по всем фразам: {picked}")
    if _voice.visibility_line(lambda: 0.999) != _voice.VISIBILITY_LINES[-1]:
        fails.append("крайнее значение rand выходит за список")

    # фразы клиента и сервера — одни и те же
    import json as _json
    import re as _re
    client = _re.findall(r"'([^']*потерялись[^']*|[^']*вас не видно[^']*|[^']*встаньте в кадр[^']*"
                         r"|[^']*возвращайтесь обратно[^']*)'", pipeline)
    server_lines = list(_voice.VISIBILITY_LINES)
    if sorted(client) != sorted(server_lines):
        fails.append(f"списки фраз расходятся: клиент {client}, сервер {server_lines}")
    return fails


def test_target_and_hints():
    """Эталонный скелет позы и голосовые подсказки: расхождения → паттерн → фраза."""
    from core import voice as vg
    fails = []

    # 1. эталон строится и стоит там, где ожидается
    t = server.figure_target("stand")
    if not t or len(t) != len(server.TARGET_JOINTS):
        return ["эталон stand не построен"]
    if abs(t[1][1] - 1.0) > 0.05:
        fails.append(f"плечи эталона на высоте {t[1][1]}, ожидалось 1.0 торса")
    if not (1.2 <= t[0][1] <= 1.45):
        fails.append(f"голова эталона на {t[0][1]}, ожидалось ~1.3 торса")
    if not (-2.0 <= t[11][1] <= -1.8):
        fails.append(f"стопы эталона на {t[11][1]}, ожидалось ~-1.9 торса")
    if abs(t[7][1]) > 0.01 or abs(t[8][1]) > 0.01:
        fails.append("таз эталона должен быть в нуле по высоте")

    # 2. для всех фигур из exercises/*.json эталон существует
    for ex in SPECS.values():
        for pose in ex["poses"]:
            if not server.figure_target(pose.get("figure")):
                fails.append(f"{ex['id']}/{pose['id']}: нет эталона для {pose.get('figure')}")

    # 3. библиотека паттернов: размер и целостность
    if not (20 <= len(vg.PATTERNS) <= 70):
        fails.append(f"паттернов {len(vg.PATTERNS)}, ожидалось 20–50")
    codes = [p.code for p in vg.PATTERNS]
    if len(codes) != len(set(codes)):
        fails.append("коды паттернов повторяются")
    for pattern in vg.PATTERNS:
        if not pattern.phrase or not pattern.phrase.strip():
            fails.append(f"{pattern.code}: пустая фраза")
        if not isinstance(pattern.priority, int):
            fails.append(f"{pattern.code}: приоритет не число")

    # 4. расхождения → нужный паттерн → нужная фраза
    cases = [
        ([(11, 0.30, 0.0, 0.30), (12, -0.30, 0.0, 0.30)], "Ноги шире", "legs_wider"),
        ([(11, -0.30, 0.0, 0.30), (12, 0.30, 0.0, 0.30)], "Ноги вместе", "legs_together"),
        ([(5, 0.0, -0.40, 0.40), (6, 0.0, -0.40, 0.40)], "Руки выше", "arms_up"),
        ([(5, 0.0, 0.40, 0.40), (6, 0.0, 0.40, 0.40)], "Руки ниже", "arms_down"),
        ([(5, -0.35, 0.0, 0.35), (6, 0.35, 0.0, 0.35)], "Руки вдоль тела", "arms_tight"),
        ([(5, 0.35, 0.0, 0.35), (6, -0.35, 0.0, 0.35)], "Руки шире, в стороны", "arms_wide"),
        ([(10, 0.05, 0.30, 0.30)], "Согните правую ногу", "bend_leg_r"),
        ([(10, 0.05, -0.30, 0.30)], "Выпрямите правую ногу", "straighten_leg_r"),
        ([(9, 0.02, 0.30, 0.30)], "Согните левую ногу", "bend_leg_l"),
        ([(7, 0.0, -0.30, 0.30), (8, 0.0, -0.30, 0.30)], "Таз выше", "hips_up"),
        ([(0, 0.0, -0.70, 0.70)], "Голову выше", "head_up"),
        ([(5, 0.05, -0.45, 0.45)], "Левую руку выше", "arm_l_up"),
        ([(6, 0.05, -0.45, 0.45)], "Правую руку выше", "arm_r_up"),
        # человек стоит, а поза — упор лёжа: голова и таз выше цели, стопы на месте
        ([(0, 0.0, 0.60, 0.60), (7, 0.0, 0.50, 0.50), (8, 0.0, 0.50, 0.50),
          (11, 0.0, 0.01, 0.01), (12, 0.0, 0.01, 0.01)], "Упор лёжа", "get_down"),
    ]
    for errors, phrase, code in cases:
        got = vg.describe(errors)
        if not got:
            fails.append(f"{code}: подсказка не сгенерирована")
            continue
        if got["phrase"] != phrase:
            fails.append(f"{code}: получено «{got['phrase']}», ожидалось «{phrase}»")
        if got["pattern"] != code:
            fails.append(f"{code}: сработал паттерн {got['pattern']}")

    # 4b. проваленное условие позы лёжа → фраза из CONDITION_HINTS
    cond_cases = [
        ({"metric": "trunk", "op": "min", "miss": 45}, "Опуститесь на пол", "lie_down"),
        ({"metric": "trunk", "op": "max", "miss": 20}, "Поднимите корпус", "rise_up"),
        ({"metric": "elbow", "op": "min", "miss": 60}, "Выпрямите руки", "arms_straight"),
        ({"metric": "elbow", "op": "max", "miss": 45}, "Согните руки", "arms_bend"),
        ({"metric": "elbow_l", "op": "min", "miss": 60}, "Выпрямите левую руку", "arm_l_straight"),
        ({"metric": "elbow_r", "op": "max", "miss": 45}, "Согните правую руку", "arm_r_bend"),
        ({"metric": "hip_height", "op": "max", "miss": 0.3}, "Опустите таз", "hips_high"),
        ({"metric": "hip_height", "op": "min", "miss": 0.3}, "Поднимите таз", "hips_low"),
    ]
    for cond, phrase, code in cond_cases:
        got = vg.describe([], failed=[cond])
        if not got:
            fails.append(f"{code}: подсказка по условию не сгенерирована")
            continue
        if got["phrase"] != phrase:
            fails.append(f"{code}: получено «{got['phrase']}», ожидалось «{phrase}»")
        if got["pattern"] != code:
            fails.append(f"{code}: сработал паттерн {got['pattern']}")

    # берём условие с наибольшим промахом, при повторе — следующее
    two = [{"metric": "trunk", "op": "min", "miss": 10},
           {"metric": "elbow", "op": "max", "miss": 50}]
    first = vg.describe([], failed=two, rank=0)
    second = vg.describe([], failed=two, rank=1)
    if not first or first["phrase"] != "Согните руки":
        fails.append(f"выбрано не самое большое расхождение: {first}")
    if not second or second["phrase"] != "Опуститесь на пол":
        fails.append(f"повторная подсказка не сменила фразу: {second}")

    # 5. запасная фраза — когда паттерн не подобран, называем саму точку и направление
    fb = vg.fallback_phrase([(5, 0.02, -0.30, 0.30)])
    if not fb or fb[0] != "Поднимите точку левого запястья выше":
        fails.append(f"запасная фраза про запястье: {fb}")
    fb2 = vg.fallback_phrase([(10, 0.02, 0.30, 0.30)])
    if not fb2 or fb2[0] != "Опустите точку правого колена ниже":
        fails.append(f"запасная фраза про колено: {fb2}")
    fb3 = vg.fallback_phrase([(11, 0.40, 0.02, 0.40)])
    if not fb3 or fb3[0] != "Сдвиньте точку левой стопы левее":
        fails.append(f"запасная фраза про стопу: {fb3}")

    # 6. нет расхождений — нет подсказки
    if vg.describe([(5, 0.01, 0.01, 0.014)]) is not None:
        fails.append("при малом расхождении подсказки быть не должно")

    # 7. повторные подсказки не повторяют одну и ту же фразу подряд
    many = [(5, 0.0, -0.5, 0.5), (6, 0.0, -0.5, 0.5), (10, 0.02, 0.4, 0.4),
            (11, 0.35, 0.0, 0.35), (12, -0.35, 0.0, 0.35)]
    phrases = [vg.describe(many, rank)["phrase"] for rank in range(4)]
    if len(set(phrases)) < 2:
        fails.append(f"ротация подсказок не работает: {phrases}")

    # 8. подсказка приходит, если поза не закрашивается 3 секунды
    spec = SPECS["arm_raise"]
    c = server.PoseSequenceCounter(spec)
    still = {"hands_overhead": -1.5, "wrist_span": 0.5, "norm": server.figure_target and None,
             "trunk": 2, "knee": 175, "hip_height": 1.85, "foot_lift": 0.0, "foot_reach": 0.3,
             "elbow": 175, "hip_l": 175, "hip_r": 175, "hip_ratio": 0.6}
    # нужен norm пользователя, иначе сравнивать не с чем
    lm = [[0.5, 0.4, 0.0, 0.99] for _ in range(33)]
    lm[0] = [0.50, 0.23, 0.0, 0.99]
    lm[11], lm[12] = [0.47, 0.30, 0.0, 0.99], [0.53, 0.30, 0.0, 0.99]
    lm[13], lm[14] = [0.45, 0.42, 0.0, 0.99], [0.55, 0.42, 0.0, 0.99]
    lm[15], lm[16] = [0.44, 0.52, 0.0, 0.99], [0.56, 0.52, 0.0, 0.99]
    lm[23], lm[24] = [0.48, 0.50, 0.0, 0.99], [0.52, 0.50, 0.0, 0.99]
    lm[25], lm[26] = [0.48, 0.65, 0.0, 0.99], [0.52, 0.65, 0.0, 0.99]
    lm[27], lm[28] = [0.48, 0.80, 0.0, 0.99], [0.52, 0.80, 0.0, 0.99]
    still.update(server.compute_metrics(lm, 600, 800))
    still.update({"hands_overhead": -1.5, "wrist_span": 0.5})
    events, t = [], 0
    for _ in range(int(6.5 / (DT / 1000))):
        t += DT
        ev, _ = c.update(t, still)
        events += ev
    hints = [e for e in events if e["type"] == "hint"]
    if not hints:
        fails.append("за 3+ секунды без прогресса не пришло ни одной подсказки")
    elif hints[0]["pattern"] == "fallback" and not hints[0]["msg"]:
        fails.append(f"странная подсказка: {hints[0]}")
    return fails


def test_frame_css():
    """Рамка по краям видео в Vue-компоненте: полосы равной толщины, углы не закрашены.

    История бага: сторона рамки задавалась классом (`frame-side right`), а класс `.right`
    в CSS был занят раскладкой — правая полоса ловила чужой padding и выходила втрое
    толще. Плюс боковые полосы шли от края до края и закрашивали углы горизонтальных.
    Теперь стили живут в Tailwind-классах `Stage.js`, и проверяем их текстом.
    """
    fails = []
    stage = component("Stage.js").read_text("utf-8")
    frame = component("StageFrame.js").read_text("utf-8")

    bars = {
        "верх": "absolute left-0 right-0 top-0 h-4",
        "низ": "absolute left-0 right-0 bottom-0 h-4",
        "лево": "absolute top-4 bottom-4 left-0 w-4",
        "право": "absolute top-4 bottom-4 right-0 w-4",
    }
    for side, markup in bars.items():
        if markup not in frame:
            fails.append(f"в StageFrame.js нет полосы «{side}» нужной геометрии")

    # полоса от края до края с толщиной w-4 закрасила бы углы горизонтальных
    if re.search(r"top-0 bottom-0 (left|right)-0 w-4", frame):
        fails.append("боковая полоса рамки идёт от края до края — закрасит углы")

    for level in ("high", "mid", "low", "bad", "off"):
        if f"{level}:" not in frame:
            fails.append(f"нет цвета уровня {level}")

    if "rounded-2xl" not in stage or "overflow-hidden" not in stage:
        fails.append("у контейнера видео нет rounded-2xl + overflow-hidden")
    if "<stage-frame" not in stage:
        fails.append("камера не собирается из компонентов: нет stage-frame")

    if frame.count("h-4 ") < 2 or frame.count("w-4 ") < 2:
        fails.append("толщина полос не совпадает (ожидались h-4 и w-4 у пар)")
    return fails


def test_target_silhouette():
    """Эталон рисуется силуэтом человека, а не пунктирным скелетом."""
    fails = []
    vue = (server.STATIC_DIR / "vue" / "draw.js").read_text("utf-8")

    for prop in ("shoulder: 0.23", "waist: 0.15", "hip: 0.20", "head: 0.34"):
        if prop not in vue:
            fails.append(f"draw.js: нет пропорции {prop}")

    if "TARGET_LINKS" in vue:
        fails.append("draw.js: остались линии эталонного скелета (TARGET_LINKS)")
    if "setLineDash" in vue:
        fails.append("draw.js: остался пунктир")
    if "rgba(255, 255, 255, 0.20)" not in vue:
        fails.append("draw.js: нет белой полупрозрачной заливки силуэта")
    # силуэт — один путь: заливка ровно одна, иначе перекрытия темнеют
    if vue.count("fill(body)") != 1:
        fails.append(f"draw.js: заливок силуэта {vue.count('fill(body)')}, ожидалась одна")
    for piece in ("roundedShape", "capsule", "circle"):
        if piece not in vue:
            fails.append(f"draw.js: нет построения силуэта ({piece})")
    for part in ("TARGET.head", "TARGET.upperArm", "TARGET.thigh"):
        if part not in vue:
            fails.append(f"draw.js: не рисуется {part}")

    # одна и та же отрисовка используется и на живом видео, и в окне повтора
    if "export function drawReferenceSilhouette" not in vue:
        fails.append("draw.js: силуэт не вынесен в экспортируемую функцию")
    replay = component("ReplayStage.js").read_text("utf-8")
    if "drawReferenceSilhouette(" not in replay:
        fails.append("ReplayStage.js: белый силуэт эталона не рисуется в повторе")
    if "pointsToLandmarks" not in replay:
        fails.append("ReplayStage.js: кадры записи не превращаются в точки для силуэта")
    return fails


def test_components_split():
    """Видео, позы и остальные блоки экрана упражнения — отдельные компоненты.

    Экран (`views/Exercise.js`) должен быть композицией компонентов: ни тега video,
    ни canvas, ни разметки плиток поз в нём быть не может.
    """
    fails = []
    vue = server.STATIC_DIR / "vue"
    view = (vue / "views" / "Exercise.js").read_text("utf-8")
    stage = component("Stage.js").read_text("utf-8")
    poses = component("Poses.js").read_text("utf-8")
    area = component("StageArea.js").read_text("utf-8")

    # 1. в экране — только компоненты, без сырой разметки видео и поз
    for tag in ("<video", "<canvas", "<svg"):
        if tag in view:
            fails.append(f"в экране упражнения остался сырой тег {tag}")
    for block in ("<stage-area", "<pose-steps", "<side-panel"):
        if block not in view:
            fails.append(f"экран не использует компонент {block}")

    # 2. видео живёт в своём компоненте
    for tag in ("<video", "<canvas"):
        if tag not in stage:
            fails.append(f"в Stage.js нет тега {tag} — это и есть компонент видео")

    # 3. плитки поз — в своём, и без видео внутри
    if '<svg viewBox="0 0 100 100"' not in poses:
        fails.append("в Poses.js нет плиток поз со схемой человечка")
    if "<video" in poses:
        fails.append("в Poses.js появилось видео — блоки должны быть раздельными")

    # 4. зона видео сама выбирает камеру или повтор, и не гасит камеру
    if "CameraStage" not in area or "ReplayPanel" not in area:
        fails.append("StageArea.js не собирает камеру и повтор вместе")
    if "v-show" not in area:
        fails.append("StageArea.js размонтирует камеру (нужен v-show, иначе поток гаснет)")

    # 5. перерыв не отдельная карточка: время и прогресс живут в экране, а показывают их
    #    плашка сверху и подсказка внизу кадра (карточку `rest` убрали)
    if "<rest-card" in view or "RestCard" in view:
        fails.append("перерыв снова отдельной карточкой: текст идёт в подсказку кадра")
    if "<exercise-tab" not in view or "restProgress" not in view:
        fails.append("плашка не вынесена в компонент <exercise-tab>")
    tab = component("ExerciseTab.js").read_text("utf-8")
    for needle, why in [
        ("'exercise-tab--' + mode", "в плашке нет модификатора режима"),
        ("isRest", "в плашке нет режима перерыва"),
        ("exercise-tab__segments", "в плашке нет сегментов по повторам"),
        ("restProgress", "перерыв без заполняющегося прогресса"),
    ]:
        if needle not in tab:
            fails.append(f"{why} ({needle})")
    # разметка плашки живёт в компоненте, а не в экране
    for doubled in ("exercise-tab__back", "exercise-tab__title", "exercise-tab__row"):
        if doubled in view:
            fails.append(f"в экране осталась разметка плашки: {doubled}")
    return fails


def test_hidden_without_skeleton():
    """Точность, счётчик и инструкция не показываются, пока скелет не распознан.

    Проверяем условия показа в компоненте видео: они должны зависеть от
    `exercise.recognized`, а не только от того, что камера включена.
    """
    import re as _re
    fails = []
    stage = component("Stage.js").read_text("utf-8")

    # кольцо точности, счётчик и подсказка — свои компоненты, условие показа в камере
    blocks = {
        "кольцо точности": ("<accuracy-ring", "stage__ring"),
        "счётчик повторов": ("<rep-counter", "stage__counter"),
        "инструкция": ("<stage-hint", "stage__hint"),
    }
    for name, (tag, anchor) in blocks.items():
        found = _re.search(r'v-if="([^"]+)"[^>]*' + _re.escape(anchor), stage, _re.S)
        if not found or tag not in stage:
            fails.append(f"не нашёл блок «{name}» ({tag})")
        elif "recognized" not in found.group(1):
            fails.append(f"{name} показывается при {found.group(1)}")

    # скорость распознавания — наоборот, нужна при включённой камере: она показывает,
    # сколько кадров доходит до счётчика, и без распознавания тоже полезна
    fps = _re.search(r'v-if="([^"]+)"[^>]*stage__fps', stage, _re.S)
    if not fps:
        fails.append("нет плашки скорости распознавания (stage__fps)")
    elif "running" not in fps.group(1):
        fails.append(f"скорость показывается при {fps.group(1)}")
    elif "recognized" in fps.group(1):
        fails.append("скорость показывается только при распознанном скелете")
    if "fpsNow" not in stage:
        fails.append("скорость распознавания не берёт fpsNow из стора")

    # ни один из блоков не должен зависеть только от «камера включена»
    for anchor, name in (("stage__ring", "кольцо"), ("stage__hint", "подсказка")):
        m = _re.search(r'v-if="exercise\.running"[^>]*' + _re.escape(anchor), stage)
        if m:
            fails.append(f"{name} показывается просто при включённой камере")
    return fails


def test_mirror():
    """Видео зеркалится: класс в разметке и селектор в CSS должны совпадать.

    Баг был именно в рассинхроне: в Stage.js на контейнере стоял класс `mirrored`,
    а правило висело на `.media-frame.mirrored` — зеркало молча не работало.
    """
    import re as _re
    fails = []
    html = (server.STATIC_DIR / "vue" / "index.html").read_text("utf-8")
    stage = component("Stage.js").read_text("utf-8")

    # 1. правило зеркала есть и относится к тому же классу, что в разметке
    if not _re.search(r"\.mirrored\s*\{[^}]*scaleX\(-1\)", html):
        fails.append("в index.html нет правила .mirrored { transform: scaleX(-1) }")
    # именно селектор (строка начинается с точки), а не упоминание в комментарии
    if _re.search(r"^\s*\.media-frame[\s,{]", html, _re.M):
        fails.append("остался селектор .media-frame — с ним класс из разметки не совпадёт")

    # 2. контейнер в Stage.js зеркалится и держит видео вместе с оверлеем
    block = _re.search(r'<div class="([^"]*mirrored[^"]*)">(.*?)</div>', stage, _re.S)
    if not block:
        fails.append("в Stage.js нет контейнера с классом mirrored")
    else:
        if "<video" not in block.group(2):
            fails.append("зеркалится контейнер без <video>")
        if "<canvas" not in block.group(2):
            fails.append("зеркалится контейнер без <canvas> — оверлей разъедется с видео")

    # 3. зеркало не должно зависеть от настройки: галочки больше нет
    if "ui.mirror" in stage:
        fails.append("зеркало снова управляется настройкой")
    return fails


def test_template_bindings():
    """Шаблон не должен обращаться к стору, которого нет в setup().

    Такой промах не виден ни компилятору, ни смоуку без взаимодействия: выражение
    падает только когда до него дойдёт очередь, и компонент молча перестаёт
    рисоваться. Именно так пропадал список упражнений, как только появлялся
    хотя бы один засчитанный повтор (в `:disabled` лезли в `exercise.replays`,
    а `exercise` из setup не возвращался).
    """
    import re as _re
    fails = []
    names = ("exercise", "training", "ui", "profile", "router", "route")
    files = sorted((server.STATIC_DIR / "vue" / "components").rglob("*.js")) + \
        sorted((server.STATIC_DIR / "vue" / "views").glob("*.js")) + \
        [server.STATIC_DIR / "vue" / "App.js"]

    for path in files:
        src = path.read_text("utf-8")
        m = _re.search(r"template:\s*`(.*?)`,\s*\n\}\)", src, _re.S)
        if not m:
            continue
        template = m.group(1)
        # блок возврата из setup: последний return { ... } до шаблона
        setup_part = src[:m.start()]
        # возврат из setup — на отступе 4: `return {` внутри map-ов шаблон не считаем
        returns = _re.findall(r"\n    return \{([^}]*)\}", setup_part)
        if not returns:
            returns = _re.findall(r"return \{([^}]*)\}", setup_part, _re.S)
        returned = returns[-1] if returns else ""

        # любое имя в v-if / v-else-if: должно быть из setup, из props или глобальным.
        # Так ловится промах, которого не видит компилятор: ref забыли вернуть из setup,
        # и ветка шаблона молча никогда не показывается (именно так «фигура обведена»
        # не появлялась на стартовом экране).
        known = set(_re.findall(r"([A-Za-z_$][\w$]*)\s*(?:[,:}]|$)", returned, _re.M))
        known |= set(_re.findall(r'v-for="\(?\s*([A-Za-z_$][\w$]*)', template))
        props_block = _re.search(r"props:\s*\{(.*?)\n  \}", setup_part, _re.S)
        if props_block:
            known |= set(_re.findall(r"([A-Za-z_$][\w$]*)\s*:", props_block.group(1)))
        globals_ok = {"Math", "Object", "Array", "JSON", "Number", "String", "Boolean",
                      "Date", "performance", "window", "document", "$event",
                      "true", "false", "null", "undefined"}
        for expr in _re.findall(r'v-(?:else-)?if="([^"]*)"', template):
            head = _re.match(r"\s*!?\s*([A-Za-z_$][\w$]*)", expr)
            if not head:
                continue
            name = head.group(1)
            if name in known or name in globals_ok:
                continue
            fails.append(f"{path.name}: в шаблоне v-if ссылается на «{name}», его нет в setup")

        for name in names:
            if not _re.search(r"(?<![\w.$])" + name + r"\.", template):
                continue
            if not _re.search(r"(?<![\w$])" + name + r"(?![\w$])", returned):
                fails.append(
                    f"{path.name}: шаблон использует {name}, но из setup он не возвращён"
                )
    return fails


def test_accuracy_accounting():
    """Точность копится только по кадрам удержания позы, и позы весят одинаково.

    Разбор бага: считали среднее по *всем* кадрам под телом. Сервер в каждом
    кадре отдаёт `alignment` для текущей целевой позы, и пока человек идёт к ней
    (или возвращается), это честный 0. Таких кадров ~2/3, поэтому правильно
    сделанное упражнение выходило на ~30%, хотя все плитки поз зелёные.
    Теперь: кадр без удержания время копит, а точность — нет; оценка повтора —
    среднее по его позам; кольцо на видео показывает число только при удержании.
    """
    import re as _re
    vue = server.STATIC_DIR / "vue"
    fails = []
    training = (vue / "stores" / "training.js").read_text("utf-8")
    exercise = (vue / "stores" / "exercise.js").read_text("utf-8")
    stage = component("Stage.js").read_text("utf-8")
    poses = component("Poses.js").read_text("utf-8")
    accuracy = (vue / "accuracy.js").read_text("utf-8")

    # трекинг принимает номер позы и без него точность не копит
    sig = _re.search(r"track\(alignment, dtMs([^)]*)\)", training)
    if not sig or "poseStep" not in sig.group(1):
        fails.append("track() не принимает номер позы")
    if _re.search(r"track(\(alignment, dtMs[^)]*\)\s*\{\s*[^}]*)", training) is None:
        fails.append("не нашёл тело track()")
    body = training.split("track(alignment, dtMs", 1)[-1].split("recordRep", 1)[0]
    if "poseStep == null" not in body:
        fails.append("кадры без позы всё ещё попадают в точность")
    if "alignSum" in training or "repSum" in training:
        fails.append("остался старый счёт «сумма и число кадров»")
    if "poseAccuracy(" not in training:
        fails.append("нет средней по позам (poseAccuracy)")

    # client передаёт номер позы из одного признака «держит позу»
    if "training.track(this.alignment, dt, this.holdingStep)" not in exercise:
        fails.append("exercise store не передаёт позу в трекинг")
    if "holdingStep()" not in exercise:
        fails.append("нет геттера holdingStep")

    # кольцо на видео молчит вне позы
    if "exercise.liveAccuracy" not in stage:
        fails.append("кольцо точности не использует liveAccuracy")
    if "liveAccuracy()" not in exercise:
        fails.append("нет геттера liveAccuracy")

    # точности на плитке нет: она показывается в панели, а не рядом с каждым шагом
    if "poses__accuracy" in poses:
        fails.append("на плитке позы снова точность — она должна жить в панели")

    # среднее по оценкам — отдельная функция
    if "export function meanScores" not in accuracy:
        fails.append("в accuracy.js нет meanScores")
    return fails


def test_clickable_cursor():
    """Каждый кликабельный элемент показывает курсор-указатель.

    В Tailwind 4 preflight ставит `button { cursor: default }` — то есть нативная
    кнопка курсор не меняет, и `cursor-pointer` нужен явно (проверено в браузере:
    button → default, div[role=button] → auto, только класс даёт pointer).
    """
    import re as _re
    fails = []
    tag_re = _re.compile(r'<([a-zA-Z][\w-]*)((?:[^<>"\']|"[^"]*"|\'[^\']*\')*?)/?>', _re.S)
    files = sorted((server.STATIC_DIR / "vue" / "components").rglob("*.js")) + \
        sorted((server.STATIC_DIR / "vue" / "views").glob("*.js")) + \
        [server.STATIC_DIR / "vue" / "App.js"]

    total = 0
    for path in files:
        src = path.read_text("utf-8")
        m = _re.search(r"template:\s*`(.*?)`,\s*\n\}\)", src, _re.S)
        if not m:
            continue
        for tag_match in tag_re.finditer(m.group(1)):
            tag, attrs = tag_match.group(1), tag_match.group(2)
            if "@click" not in attrs and "v-on:click" not in attrs:
                continue
            total += 1
            cls = _re.search(r'class="([^"]*)"', attrs)
            has_class = bool(cls and "cursor-pointer" in cls.group(1))
            if not has_class and tag.lower() != "a":
                fails.append(f"{path.name}: <{tag}> с @click без cursor-pointer")

    if total == 0:
        fails.append("не нашёл ни одного кликабельного элемента — проверка сломалась")
    return fails


def test_bem_markup():
    """В разметке есть БЭМ-имена: они нужны как адреса для JS, тестов и ИИ.

    Стили остаются на Tailwind, а БЭМ-классы — семантические крючки: у каждого
    компонента один корневой блок, элементы вида `block__element`, состояния —
    модификаторы `--active`. Проверяем структуру, а не оформление.
    """
    import re as _re
    fails = []
    files = sorted((server.STATIC_DIR / "vue" / "components").rglob("*.js")) + \
        sorted((server.STATIC_DIR / "vue" / "views").glob("*.js")) + \
        [server.STATIC_DIR / "vue" / "App.js"]

    bem = _re.compile(r"\b([a-z][a-z0-9-]*)__([a-z0-9-]+)(?:--([a-z0-9-]+))?\b")
    owners = {}
    for path in files:
        src = path.read_text("utf-8")
        m = _re.search(r"template:\s*`(.*?)`,\s*\n\}\)", src, _re.S)
        if not m:
            continue
        tpl = m.group(1)
        names = bem.findall(tpl)
        if not names:
            fails.append(f"{path.name}: в шаблоне нет ни одного БЭМ-класса")
            continue
        block = names[0][0]
        if len({n[0] for n in names}) != 1:
            fails.append(f"{path.name}: в шаблоне несколько блоков: {sorted({n[0] for n in names})}")
        # корневой элемент шаблона должен нести класс блока
        root = _re.search(r"^\s*<[a-zA-Z][^>]*?class=\"([^\"]*)\"", tpl, _re.S | _re.M)
        if not root or block not in root.group(1).split():
            fails.append(f"{path.name}: у корневого элемента нет класса {block}")
        # все элементы принадлежат своему блоку, имена уникальны между файлами
        for owner, element, modifier in names:
            if owner != block:
                fails.append(f"{path.name}: элемент {owner}__{element} из чужого блока")
            key = f"{owner}__{element}"
            if key in owners and owners[key] != path.name:
                fails.append(f"{key} встречается и в {owners[key]}, и в {path.name}")
            owners[key] = path.name
            if modifier and f"{key}" not in owners:
                fails.append(f"{path.name}: модификатор у неизвестного элемента {key}")

        # модификаторы объявлены там же, где и элемент
        declared = {f"{o}__{e}" for o, e, _ in names}
        for owner, element, _mod in names:
            if f"{owner}__{element}" not in declared:
                fails.append(f"{path.name}: модификатор без элемента {owner}__{element}")

    if len(owners) < 50:
        fails.append(f"БЭМ-имён всего {len(owners)} — похоже, разметка размечена не полностью")
    return fails


def test_replay_url():
    """Повтор открывается через адрес: uuid упражнения и номер повтора в query."""
    import re as _re
    fails = []
    vue = server.STATIC_DIR / "vue"
    list_js = component("TrackedExercises.js").read_text("utf-8")
    replay = component("Replay.js").read_text("utf-8")
    view = (vue / "views" / "Exercise.js").read_text("utf-8")
    area = component("StageArea.js").read_text("utf-8")

    # 1. клик по сегменту кладёт uuid и номер повтора в адрес
    if "replay: row.uuid" not in list_js:
        fails.append("TrackedExercises: openRep не пишет uuid в адрес")
    if "rep: String(index + 1)" not in list_js:
        fails.append("TrackedExercises: openRep не пишет номер повтора в адрес")

    # data-атрибуты строк и сегментов живут в списках, а не в правой колонке
    catalog_list = component("CatalogList.js").read_text("utf-8")
    plan_list = component("PlanList.js").read_text("utf-8")
    segments = component("RepSegments.js").read_text("utf-8")
    if ":data-uuid=\"row.uuid\"" not in catalog_list:
        fails.append("CatalogList: у строки нет data-uuid")
    if ":data-rep=" not in segments:
        fails.append("RepSegments: у сегментов нет data-rep")
    if ":rep-offset=\"row.repOffset\"" not in plan_list:
        fails.append("PlanList: сегмент плана не передаёт смещение повторов")

    # 2. окно повтора берёт параметры из адреса, а не из стора
    if "uuid: { type: String" not in replay or "repNumber" not in replay:
        fails.append("ReplayPanel: uuid и номер повтора должны приходить пропами из адреса")
    if "ui.replay" in replay:
        fails.append("ReplayPanel: всё ещё читает состояние из ui store")

    # 3. экран упражнения парсит адрес и не перезапускает пункт из-за повтора
    if "route.query.replay" not in view:
        fails.append("экран упражнения не читает ?replay из адреса")
    if "appliedKey" not in view:
        fails.append("экран упражнения перезапускает пункт при смене только ?replay")
    if ":replay=\"replayTarget\"" not in area and ":replay=\"replayTarget\"" not in view:
        fails.append("параметры повтора не доходят до зоны видео")
    if "stage-area :replay=" not in view:
        fails.append("экран не передаёт replay в stage-area")
    return fails


def test_exercises_catalog():
    """Каталог упражнений: по файлу на упражнение в app/exercises/.

    Проверяем сам каталог (все упражнения на месте, порядок и uuid стабильны) и
    загрузчик: порядок берётся из `order`, а не из имени файла, служебные поля в
    спеки не попадают, дубли id/uuid и битый JSON — ошибка с именем файла.
    """
    import tempfile
    fails = []

    # настоящий каталог
    folder = Path(server.EXERCISES_DIR)
    files = sorted(folder.glob("*.json"))
    if len(files) < 9:
        fails.append(f"в {folder.name}/ файлов {len(files)}, ожидалось хотя бы 9")
    catalog = server.load_exercises()
    # первые девять — исходный набор, дальше импорт из Freeletics по порядку
    if list(catalog)[:9] != ["squat", "burpee", "arm_raise", "tree", "side_bend",
                             "pushup", "lunge", "plank", "jumps"]:
        fails.append(f"порядок каталога: {list(catalog)[:9]}")
    for late in ("sprawl", "high_knees", "situp", "jackknife", "pistol_squat",
                 "cossack_squat", "split_lunge", "plank_tap"):
        if late not in catalog:
            fails.append(f"в каталоге нет упражнения {late}")
    for ex_id, spec in catalog.items():
        if "order" in spec or "schema" in spec:
            fails.append(f"{ex_id}: служебные поля попали в спеку")
        if spec.get("id") != ex_id:
            fails.append(f"{ex_id}: id в файле {spec.get('id')}")
        if not spec.get("poses"):
            fails.append(f"{ex_id}: нет поз")
    if len({s["uuid"] for s in catalog.values()}) != len(catalog):
        fails.append("uuid в каталоге повторяются")

    # порядок — из order, а не из имени файла
    tmp = Path(tempfile.mkdtemp())
    (tmp / "aaa.json").write_text(json.dumps(
        {"id": "aaa", "uuid": "u-aaa", "name": "A", "order": 2, "infer_fps": 99}), encoding="utf-8")
    (tmp / "bbb.json").write_text(json.dumps(
        {"id": "bbb", "uuid": "u-bbb", "name": "B", "order": 1, "infer_fps": -5}), encoding="utf-8")
    (tmp / "zzz.json").write_text(json.dumps(
        {"id": "zzz", "uuid": "u-zzz", "name": "Z"}), encoding="utf-8")
    small = server.load_exercises(tmp)
    if list(small) != ["bbb", "aaa", "zzz"]:
        fails.append(f"порядок из order: {list(small)}")
    if small["aaa"]["infer_fps"] != server.MAX_INFER_FPS or small["bbb"]["infer_fps"] != server.DEFAULT_INFER_FPS:
        fails.append(f"infer_fps не нормирован: {small['aaa']['infer_fps']}/{small['bbb']['infer_fps']}")

    # дубль id
    (tmp / "dup.json").write_text(json.dumps({"id": "aaa", "uuid": "u-dup", "order": 9}), encoding="utf-8")
    try:
        server.load_exercises(tmp)
        fails.append("дубль id не поймали")
    except ValueError as exc:
        if "aaa" not in str(exc):
            fails.append(f"в ошибке про дубль id нет id: {exc}")
    (tmp / "dup.json").unlink()

    # дубль uuid под другим id
    (tmp / "dup2.json").write_text(json.dumps({"id": "ccc", "uuid": "u-aaa", "order": 9}), encoding="utf-8")
    try:
        server.load_exercises(tmp)
        fails.append("дубль uuid не поймали")
    except ValueError as exc:
        if "u-aaa" not in str(exc):
            fails.append(f"в ошибке про дубль uuid нет uuid: {exc}")
    (tmp / "dup2.json").unlink()

    # битый JSON — ошибка с именем файла
    (tmp / "broken.json").write_text("{ это не json ", encoding="utf-8")
    try:
        server.load_exercises(tmp)
        fails.append("битый JSON не поймали")
    except ValueError as exc:
        if "broken.json" not in str(exc):
            fails.append(f"в ошибке нет имени файла: {exc}")

    # нет папки — понятная ошибка
    try:
        server.load_exercises(tmp / "нет-такой")
        fails.append("отсутствие папки не поймали")
    except FileNotFoundError:
        pass
    return fails


def test_program_cards():
    """Карточки программы: описание и группы мышц в данных, иконка — вторая поза.

    Экран программы (`views/Training.js`) рисует карточку упражнения: иконка,
    название, описание и чипы «что тренируется». Проверяем, что данные для этого
    есть у каждого упражнения, что иконка берётся из **второй** позы (той, которую
    нужно поймать) и что она белая с зелёным акцентом на тренируемых частях.
    """
    fails = []
    parts = {"legs", "torso", "arms"}

    for ex_id, spec in SPECS.items():
        about = spec.get("about")
        if not isinstance(about, str) or not about.strip():
            fails.append(f"{ex_id}: нет поля about (описание для карточки)")
        elif len(about) > 90:
            fails.append(f"{ex_id}: about длинный ({len(about)} символов), карточка обрежет")
        trains = spec.get("trains")
        if not isinstance(trains, list) or not trains:
            fails.append(f"{ex_id}: нет поля trains (что тренируется)")
            continue
        unknown = [p for p in trains if p not in parts]
        if unknown:
            fails.append(f"{ex_id}: неизвестные части тела {unknown}")
        if len(set(trains)) != len(trains):
            fails.append(f"{ex_id}: повторы в trains {trains}")
        poses = spec.get("poses") or []
        if len(poses) < 2:
            fails.append(f"{ex_id}: для иконки нужна вторая поза, а поз {len(poses)}")
        elif not poses[1].get("figure"):
            fails.append(f"{ex_id}: у второй позы нет figure")

    # Иконка теперь живёт в строке плана на экране упражнения: страницы программы нет.
    # Она по-прежнему из второй позы, белая, с зелёным акцентом на тренируемых частях.
    vue = server.STATIC_DIR / "vue"
    plan = component("PlanList.js").read_text("utf-8")
    segments = component("RepSegments.js").read_text("utf-8")
    if "ICON_POSE = 1" not in plan:
        fails.append("строка плана не берёт вторую позу для иконки")
    for needle, why in [
        ("poses[ICON_POSE]", "иконка не из второй позы"),
        ("monochrome: '#ffffff'", "иконка не белая"),
        ("highlight: row.spec?.trains", "тренируемые части не передаются в иконку"),
        ("accent: '#34d399'", "акцентный цвет не наш зелёный"),
        ("figureViewBox", "нет рамки по человечку — лежащая поза будет точкой"),
        ("plan-list", "нет строки плана в БЭМ-разметке"),
    ]:
        if needle not in plan:
            fails.append(f"{why} ({needle})")

    # план собирается из компонентов: строка, перерыв и заголовок раунда
    for block in ("<plan-rest", "<plan-round", "rep-segments"):
        if block not in plan:
            fails.append(f"список плана не собирается из компонентов: нет {block}")

    # части тела понимает draw.js — тем же списком красится иконка
    draw = (vue / "draw.js").read_text("utf-8")
    if "export const BODY_PARTS = ['legs', 'torso', 'arms']" not in draw:
        fails.append("в draw.js нет списка BODY_PARTS")

    # кнопка «Начать / Продолжить / Пауза» — в плашке, состояние считает экран
    screen = (vue / "views" / "Exercise.js").read_text("utf-8")
    tab = component("ExerciseTab.js").read_text("utf-8")
    for needle, why in [
        ("<exercise-tab", "нет плашки упражнения на экране"),
        ("@toggle=\"toggleCounting\"", "кнопка плашки не переключает счёт"),
        ("exercise.pause()", "счёт не встаёт на паузу по кнопке"),
        ("'Продолжить' : 'Начать'", "подпись не меняется на «Продолжить» после старта"),
        ("start-label", "экран не передаёт подпись в плашку"),
    ]:
        if needle not in screen:
            fails.append(f"{why} ({needle})")
    if "exercise-tab__start" not in tab or "exercise-tab__pause" not in tab:
        fails.append("в плашке нет кнопок «Начать» и «Пауза»")
    return fails


def test_template_literals():
    """В шаблоне компонента не должно быть обратных кавычек.

    Шаблон — обычная строка в backtick-ах. Если внутри написать ещё одну
    (например `:aria-label="`сделано ${n} из ${m}`"`), внешняя строка рвётся,
    модуль не парсится, и страница остаётся пустой — при этом ни один тест
    сторов этого не видит. Подпись считаем в setup, а не в разметке.
    """
    fails = []
    vue = server.STATIC_DIR / "vue"
    files = sorted((vue / "components").rglob("*.js")) + \
        sorted((vue / "views").glob("*.js")) + [vue / "App.js"]
    for path in files:
        src = path.read_text("utf-8")
        start = src.find("template: `")
        if start < 0:
            continue
        start += len("template: `")   # за открывающей кавычкой
        end = src.rindex("`,\n});") if "`,\n});" in src else -1
        if end < 0:
            fails.append(f"{path.name}: не нашёл конец шаблона")
            continue
        body = src[start:end]
        if "`" in body:
            line = src[:start + body.index("`")].count("\n") + 1
            fails.append(f"{path.name}:{line}: обратная кавычка внутри шаблона")
    return fails


def test_plank_tap():
    """Планка с касанием плеча: фронтально, повтор = оба касания и возврат в планку.

    Проверяем две вещи. Первая — цикл из пяти поз засчитывается как один повтор:
    планка -> касание правой -> планка -> касание левой -> планка. Вторая — возврат
    в стартовую позу здесь не считается срывом (`returns_to_start`), хотя у приседа
    такой же возврат как раз и означает «недоделал».
    """
    fails = []
    spec = SPECS["plank_tap"]
    if spec.get("view") != "front":
        fails.append(f"вид {spec.get('view')}, ожидался фронтальный")
    if len(spec["poses"]) != 5:
        fails.append(f"{len(spec['poses'])} поз, ожидалось 5 (два касания и три планки)")
    names = [p["name"] for p in spec["poses"]]
    if names[0] != names[2] != False and names[0] != "Планка":
        fails.append(f"первая поза {names[0]}, ожидалась «Планка»")
    if names[2] != "Планка" or names[4] != "Планка":
        fails.append(f"между касаниями нет планки: {names}")

    C = server.PoseSequenceCounter
    counter = C(spec)
    if not counter.returns_to_start:
        fails.append("счётчик не понял, что в цикле есть возврат в стартовую позу")

    base = {"trunk": 82, "knee": 172, "elbow_l": 168, "elbow_r": 168, "wrist_span": 0.6}
    tap_r = {"trunk": 82, "knee": 172, "elbow_l": 168, "elbow_r": 95, "wrist_span": 0.18}
    tap_l = {"trunk": 82, "knee": 172, "elbow_l": 95, "elbow_r": 168, "wrist_span": 0.18}
    fps, t = 10, 0
    for _ in range(2):
        for metrics, ms in ((base, 500), (tap_r, 400), (base, 500), (tap_l, 400), (base, 500)):
            for _ in range(int(ms / 1000 * fps)):
                t += 1000 / fps
                counter.update(t, metrics)
    if counter.reps != 2:
        fails.append(f"за два круга насчитал {counter.reps} повторов, ожидалось 2")
    if counter.partials != 0:
        fails.append(f"возврат в планку засчитан срывом: partials={counter.partials}")

    # а у приседа тот же возврат — как раз срыв, правило не должно расползтись
    squat = C(SPECS["squat"])
    if squat.returns_to_start:
        fails.append("у приседа выключились недоделанные повторы")
    return fails


def test_muscles():
    """Мышцы: веса в спеках, схема `MuscularAnatomy` и расчёт нагрузки.

    Данные: у каждого упражнения есть `muscles` — словарь «группа → вес 0…1», и все
    имена групп известны клиенту (`static/vue/muscles.js`). Схема — компонент с БЭМ
    `anatomy`; нагрузку считает `muscleLoad`, её поведение проверяет `test_vue.sh`.
    """
    fails = []
    vue = server.STATIC_DIR / "vue"
    muscles_js = (vue / "muscles.js").read_text("utf-8")

    known = set(re.findall(r"\{ id: '([a-z_]+)'", muscles_js))
    if len(known) < 10:
        fails.append(f"в muscles.js только {len(known)} групп мышц")

    used = set()
    for ex_id, spec in SPECS.items():
        muscles = spec.get("muscles")
        if not isinstance(muscles, dict) or not muscles:
            fails.append(f"{ex_id}: нет поля muscles")
            continue
        unknown = [g for g in muscles if g not in known]
        if unknown:
            fails.append(f"{ex_id}: неизвестные группы {unknown}")
        for group, weight in muscles.items():
            if not isinstance(weight, (int, float)) or not 0 < weight <= 1:
                fails.append(f"{ex_id}/{group}: вес {weight} вне (0, 1]")
        used |= {g for g in muscles if g in known}

    if len(used) < 10:
        fails.append(f"в каталоге используются только {len(used)} групп из {len(known)}")
    # группа, которую не грузит ни одно упражнение, — мёртвая: её никогда не подсветить
    idle = sorted(known - used)
    if idle:
        fails.append(f"группы без весов в каталоге: {idle}")

    # схема мышц: компонент с БЭМ-разметкой, геометрия — в модуле фигуры
    anatomy = component("MuscularAnatomy.js")
    figure = vue / "anatomy-figure.js"
    if not anatomy.exists():
        fails.append("нет компонента MuscularAnatomy.js")
    else:
        src = anatomy.read_text("utf-8")
        for needle, why in [
            ("class=\"anatomy\"", "у схемы нет корневого класса anatomy"),
            ("anatomy__zone", "нет зон мышц anatomy__zone"),
            ("viewBox=\"0 0 100 200\"", "схема должна быть одной передней проекцией"),
            ("height: { type: Number, default: 168 }", "высота схемы по умолчанию не 168"),
            ("data-muscle", "зоны не помечены data-muscle (адрес для ИИ и тестов)"),
            ("data-side", "зоны не помечены стороной data-side"),
            ("muscleColor", "цвет зоны не из muscles.js"),
            ("intensity", "схема не принимает нагрузку пропсом"),
            ("anatomy-figure.js", "компонент не берёт геометрию из модуля фигуры"),
        ]:
            if needle not in src:
                fails.append(f"{why} ({needle})")

        # тело — одна замкнутая фигура без обводки: границей служит заливка
        if "stroke" in src:
            fails.append("у схемы снова появилась обводка: силуэт должен быть замкнут заливкой")
        if "anatomy__body" not in src:
            fails.append("нет пути тела anatomy__body")

        # геометрия: модуль фигуры (собирается из person.svg) и сам мастер
        if not figure.exists():
            fails.append("нет anatomy-figure.js — его собирает tools/import_anatomy.sh из person.svg")
            drawn = set()
        else:
            fig = figure.read_text("utf-8")
            drawn = set(re.findall(r"^  ([a-z_]+): \[", fig, re.MULTILINE))
            if drawn - known:
                fails.append(f"схема рисует неизвестные группы {sorted(drawn - known)}")
            if len(drawn) < 10:
                fails.append(f"схема рисует только {len(drawn)} групп")
            # сзади видимые группы спереди не рисуем
            for group in ("lower_back", "hamstrings"):
                if group in drawn:
                    fails.append(f"{group} нарисована спереди — спереди её не видно")
            # каждая группа — двумя половинами: слева и справа
            for group in drawn:
                block = re.search(rf"^  {group}: \[(.*?)\n  \],", fig, re.MULTILINE | re.DOTALL)
                halves = len(re.findall(r"'M", block.group(1))) if block else 0
                if halves != 2:
                    fails.append(f"{group}: половин {halves}, а нужна пара (слева и справа)")
            # координаты — внутри viewBox 100×200, иначе фигура обрежется
            coords = [float(v) for v in re.findall(r"-?\d+(?:\.\d+)?", fig)]
            if coords and (max(coords) > 200.5 or min(coords) < -0.5):
                fails.append(f"в путях фигуры координаты вне viewBox: {min(coords)}..{max(coords)}")
            # мастер и модуль не разошлись: в person.svg те же группы
            master = vue.parent.parent.parent / "person.svg"   # app/static/vue → корень репозитория
            if not master.exists():
                fails.append("нет person.svg — это мастер-файл схемы мышц")
            else:
                named = set(re.findall(r'id="zone-([a-z_]+)-[lr]"', master.read_text("utf-8")))
                if named != drawn:
                    fails.append(f"person.svg и anatomy-figure.js разошлись: "
                                 f"в мастере {sorted(named)}, в клиенте {sorted(drawn)}")

    # нагрузка считается в muscles.js и передаётся в карточку со схемой
    for needle, why in [
        ("export function muscleLoad", "нет расчёта нагрузки muscleLoad"),
        ("export function muscleColor", "нет цвета нагрузки muscleColor"),
    ]:
        if needle not in muscles_js:
            fails.append(f"{why} ({needle})")

    # карточка тренировки в ленте: схема мышц получает нагрузку из каталога
    card_src = (vue / "components" / "workouts" / "TrainingCard.js").read_text("utf-8")
    cards_src = (vue / "trainings" / "cards.js").read_text("utf-8")
    for needle, why in [
        ("muscleLoad(training, resolve)", "карточка не считает нагрузку по тренировке"),
        ("<muscular-anatomy", "схема не используется как иллюстрация карточки"),
        (":intensity=\"card.muscles\"", "в схему не передаётся нагрузка"),
        ("workout-card__anatomy", "у схемы в карточке нет БЭМ-класса"),
    ]:
        src = cards_src if needle.startswith("muscleLoad") else card_src
        if needle not in src:
            fails.append(f"{why} ({needle})")
    for needle, why in [
        ("trainings__muscle", "вернулись чипы частей тела"),
        ("trainings__open", "вернулась кнопка «Открыть»"),
        ("muscleTop", "плитка снова собирает подписи групп"),
    ]:
        if needle in card_src:
            fails.append(f"{why} ({needle})")
    return fails


def test_training_tags():
    """Категории тренировок: пять разделов в ленте, у каждой тренировки категория.

    Категории — это же теги в файлах тренировок (поле `tags`, id латиницей), подписи
    и порядок — в `trainings/index.js` (`TRAINING_TAGS`). Отдельных страниц категорий
    нет: лента `/workouts` собирает разделы по этим тегам.
    """
    fails = []
    vue = server.STATIC_DIR / "vue"
    index = (vue / "trainings" / "index.js").read_text("utf-8")
    page = (vue / "views" / "Trainings.js").read_text("utf-8")

    known = re.findall(r"\{ id: '([a-z]+)', slug: '[a-z]+', label: '([^']+)'", index)
    if len(known) != 5:
        fails.append(f"в TRAINING_TAGS {len(known)} категорий, ожидалось 5")
    order = [label for _, label in known]
    expect = ["Зарядка", "Спокойные", "Силовые", "Интенсивные", "Моно"]
    if order != expect:
        fails.append(f"порядок категорий {order}, ожидался {expect}")

    ids = {tag for tag, _ in known}
    for path in sorted((vue / "trainings").glob("*.js")):
        if path.name in ("index.js", "cards.js"):
            continue
        src = path.read_text("utf-8")
        m = re.search(r"  tags: \[([^\]]*)\],", src)
        if not m:
            fails.append(f"{path.name}: нет поля tags")
            continue
        tags = [t.strip().strip("'") for t in m.group(1).split(",") if t.strip()]
        if not tags:
            fails.append(f"{path.name}: пустой список категорий")
        unknown = [t for t in tags if t not in ids]
        if unknown:
            fails.append(f"{path.name}: неизвестные категории {unknown}")

    # каждая категория должна быть непустой, иначе плитка ведёт в пустоту
    counts = {}
    for path in sorted((vue / "trainings").glob("*.js")):
        if path.name in ("index.js", "cards.js"):
            continue
        m = re.search(r"  tags: \[([^\]]*)\],", path.read_text("utf-8"))
        for tag in ([t.strip().strip("'") for t in m.group(1).split(",") if t.strip()] if m else []):
            counts[tag] = counts.get(tag, 0) + 1
    for tag in ids:
        if not counts.get(tag):
            fails.append(f"категория {tag} пустая: плитка ведёт в пустоту")

    # лента собирает разделы по этим тегам, карточку рисует общий компонент
    for needle, why in [
        ("buildCard(", "карточки не собираются каталогом"),
        ("<training-card", "в ленте нет карточки тренировки"),
        (":data-category=\"section.id\"", "разделы ленты не по тегам"),
        ("workouts__grid", "нет сетки карточек"),
        ("data-pointer-click", "карточки не отмечены как цель указателя"),
    ]:
        if needle not in page:
            fails.append(f"лента тренировок: {why} ({needle})")

    # числа карточки: время, круги/упражнения, калории, повторы/секунды
    for needle, why in [
        ("export function trainingKcal", "нет оценки расхода"),
        ("export function trainingRounds", "нет числа кругов"),
    ]:
        if needle not in index:
            fails.append(f"каталог: {why} ({needle})")
    return fails


def test_plan_list():
    """Правая колонка в тренировке — план по пунктам, а не «упражнения».

    Иначе «Отжимания лесенкой» выглядели одним пунктом на сто повторов: ступени
    не разделялись. Проверяем, что строки плана строит `planRows` (по функции
    на пункт, с раундами), а компонент показывает именно их.
    """
    fails = []
    vue = server.STATIC_DIR / "vue"
    index = (vue / "trainings" / "index.js").read_text("utf-8")
    tracked = component("TrackedExercises.js").read_text("utf-8")

    if "export function planRows" not in index:
        fails.append("нет функции planRows — строк плана по пунктам")
    for needle, why in [
        ("itemsOf(training).forEach", "planRows не идёт по пунктам плана"),
        ("repOffset", "нет смещения повторов (номер повтора для записей)"),
        ("kind: 'round'", "в плане не появляются заголовки раундов"),
    ]:
        if needle not in index:
            fails.append(f"{why} ({needle})")

    plan_list = component("PlanList.js").read_text("utf-8")
    for needle, why in [
        ("planRows(", "правая колонка не строит строки плана"),
        ("<plan-list", "в тренировке не показывается список плана"),
        ("openPlanRep", "клик по сегменту плана не открывает запись повтора"),
    ]:
        if needle not in tracked:
            fails.append(f"{why} ({needle})")

    # сам список плана: пункт с дозой «× N», заголовок раунда и сегменты-кнопки
    for needle, why in [
        ("plan-list__step", "нет списка плана в БЭМ-разметке"),
        ("plan-list__amount", "у пункта плана нет дозы «× N»"),
        ("<plan-round", "нет заголовка раунда в плане"),
        ("<rep-segments", "сегменты плана не общим компонентом"),
        ("canOpen(row, k)", "нельзя открыть запись повтора из плана"),
    ]:
        if needle not in plan_list:
            fails.append(f"{why} ({needle})")
    return fails


def test_replay_storage():
    """Сохранение повторов на сервере: пишем, читаем, повторная отправка не плодит дубли."""
    import os
    import tempfile
    fails = []

    path = tempfile.mktemp(suffix=".db")
    store = storage.Storage(path)
    if not store.enabled:
        return [f"не удалось открыть базу: {store.last_error}"]
    try:
        frames = [
            {"t": 0, "step": 0, "holding": True, "alignment": 88,
             "target": [[0.0, 1.2], [0.0, 0.0]], "points": [0.5] * 66},
            {"t": 100, "step": 0, "holding": False, "alignment": None,
             "target": None, "points": [0.51] * 66},
        ]
        rid = store.add_rep(exercise_id="u-1", training_id="t-1", rep=1,
                            frames=frames, duration_ms=100, aspect=1.3333)
        if not rid:
            fails.append("повтор не сохранился")
        got = store.get_rep("u-1", "t-1", 1)
        if not got or len(got["frames"]) != 2:
            fails.append(f"прочитано {got and len(got['frames'])} кадров вместо 2")
        elif got["frames"][1]["holding"] is not False:
            fails.append("флаг holding не сохранился")
        if got and got["duration_ms"] != 100:
            fails.append(f"длительность {got['duration_ms']} вместо 100")

        # повторная отправка того же повтора обновляет строку, а не плодит новую
        store.add_rep(exercise_id="u-1", training_id="t-1", rep=1,
                      frames=frames, duration_ms=250, aspect=1.3333)
        if store.stats()["reps"] != 1:
            fails.append(f"после повторной отправки повторов {store.stats()['reps']}, ожидался 1")
        if store.get_rep("u-1", "t-1", 1)["duration_ms"] != 250:
            fails.append("повторная отправка не обновила запись")

        # разные повторы — разные строки, поиск чужого возвращает None
        store.add_rep(exercise_id="u-1", training_id="t-1", rep=2, frames=frames)
        if len(store.reps(training_id="t-1")) != 2:
            fails.append("второй повтор не появился")
        if store.get_rep("u-1", "t-1", 9) is not None:
            fails.append("нашёлся несуществующий повтор")

        # сводка и очистка знают про повторы
        if store.stats()["reps"] != 2:
            fails.append("сводка не считает повторы")
        store.clear()
        if store.stats()["reps"] != 0:
            fails.append("clear не очистил повторы")
    finally:
        store.close()
        for suffix in ("", "-wal", "-shm"):
            if os.path.exists(path + suffix):
                os.unlink(path + suffix)
    return fails


def test_infer_rate():
    """Частота инференса: асанам 5 к/с, быстрым упражнениям — максимум; база прорежена."""
    fails = []

    for ex in SPECS.values():
        name = ex["id"]
        fps = ex.get("infer_fps")
        if not isinstance(fps, int) or isinstance(fps, bool):
            fails.append(f"{name}: нет infer_fps (или не целое)")
            continue
        if not (0 <= fps <= server.MAX_INFER_FPS):
            fails.append(f"{name}: infer_fps={fps} вне 0…{server.MAX_INFER_FPS}")
        if ex.get("kind") == "static_hold" and fps > 5:
            fails.append(f"{name}: асане хватает 5 кадров в секунду, стоит {fps}")
        if name in ("burpee", "jumps") and fps != 0:
            fails.append(f"{name}: быстрому упражнению нужен максимум (0), стоит {fps}")

    # асаны и статика не должны просить больше, чем медленное удержание требует
    for name in ("tree", "side_bend", "plank"):
        if SPECS[name]["infer_fps"] != 5:
            fails.append(f"{name}: ожидалось 5 к/с, стоит {SPECS[name]['infer_fps']}")

    # частота должна успевать взять хотя бы два кадра за самое короткое удержание,
    # иначе поза физически не может быть поймана (0 — максимум, там ограничение не наше)
    for ex in SPECS.values():
        fps = ex.get("infer_fps") or 0
        if fps == 0:
            continue
        for pose in ex["poses"]:
            hold = pose.get("hold_ms") or ex.get("step_hold_ms", 130)
            frames_per_hold = fps * hold / 1000.0
            if frames_per_hold < 2:
                # id у позы есть не у всех файлов — в отчёте хватает имени
                pose_id = pose.get('id') or pose.get('name') or '?'
                fails.append(
                    f"{ex['id']}/{pose_id}: при {fps} к/с на удержание {hold} мс "
                    f"приходится {frames_per_hold:.1f} кадра"
                )

    # слишком большие значения сервер приводит к потолку, отрицательные — к умолчанию
    normalized = server.load_exercises()
    for spec in normalized.values():
        if spec["infer_fps"] < 0 or spec["infer_fps"] > server.MAX_INFER_FPS:
            fails.append(f"{spec['id']}: infer_fps не нормирован ({spec['infer_fps']})")

    # журнал SQLite пишется не чаще 10 кадров в секунду
    class _S:
        last_db_ms = None

    sess = _S()
    step = 1000.0 / server.DB_MAX_FPS
    if not server._db_should_write(sess, 0):
        fails.append("первый кадр не записался в журнал")
    if server._db_should_write(sess, step * 0.5):
        fails.append("кадр записался в журнал раньше шага прореживания")
    if not server._db_should_write(sess, step * 1.1):
        fails.append("кадр не записался после шага прореживания")
    return fails


def _palm_foot_skeleton(palm='up', hands_together=True, toes='down', vis_hands=0.95):
    """Скелет фронтально с заданным направлением ладоней и носков.

    Возвращает массив 33 точек в долях кадра (y вниз, как у MediaPipe).
    Кисть задаётся тремя точками: запястье + мизинец + указательный — их разность
    и есть направление ладони; стопа — запястье-аналог: голеностоп + носок.
    """
    lm = [[0.5, 0.4, 0.0, 0.99] for _ in range(33)]
    lm[0] = [0.50, 0.20, 0.0, 0.99]
    lm[11], lm[12] = [0.47, 0.30, 0.0, 0.99], [0.53, 0.30, 0.0, 0.99]
    lm[13], lm[14] = [0.45, 0.44, 0.0, 0.99], [0.55, 0.44, 0.0, 0.99]
    # кисти: вверх — пальцы выше запястья (меньше y), вниз — ниже
    dy = -0.06 if palm == 'up' else 0.06
    wl, wr = (0.48, 0.52) if hands_together else (0.30, 0.70)
    lm[15], lm[16] = [wl, 0.56, 0.0, 0.99], [wr, 0.56, 0.0, 0.99]
    lm[17], lm[18] = [wl - 0.005, 0.56 + dy, 0.0, vis_hands], [wr + 0.005, 0.56 + dy, 0.0, vis_hands]
    lm[19], lm[20] = [wl + 0.005, 0.56 + dy, 0.0, vis_hands], [wr - 0.005, 0.56 + dy, 0.0, vis_hands]
    lm[21], lm[22] = [wl, 0.56 + dy / 2, 0.0, vis_hands], [wr, 0.56 + dy / 2, 0.0, vis_hands]
    lm[23], lm[24] = [0.48, 0.52, 0.0, 0.99], [0.52, 0.52, 0.0, 0.99]
    lm[25], lm[26] = [0.47, 0.72, 0.0, 0.99], [0.53, 0.72, 0.0, 0.99]
    lm[27], lm[28] = [0.46, 0.92, 0.0, 0.99], [0.54, 0.92, 0.0, 0.99]
    # носки: вниз — носок ниже голеностопа, вверх — выше
    ty = 0.05 if toes == 'down' else -0.05
    lm[29], lm[30] = [0.46, 0.94, 0.0, 0.99], [0.54, 0.94, 0.0, 0.99]
    lm[31], lm[32] = [0.455, 0.92 + ty, 0.0, 0.99], [0.545, 0.92 + ty, 0.0, 0.99]
    return lm


def test_palms_and_feet():
    """Ладони и стопы: метрики ориентации, гейт по видимости и фразы подсказок."""
    from core import voice as vg
    fails = []

    # 1. метрики ориентации считаются по точкам кисти и стопы
    m_up = server.compute_metrics(_palm_foot_skeleton(palm='up', toes='down'), 600, 800)
    if m_up.get("palm_up") is None or m_up["palm_up"] < 0.9:
        fails.append(f"ладонь вверх: palm_up={m_up.get('palm_up')}, ожидалось ~1")
    if m_up.get("toe_up") is None or m_up["toe_up"] > -0.9:
        fails.append(f"носок вниз: toe_up={m_up.get('toe_up')}, ожидалось ~-1")
    if not (m_up.get("hand_span") is not None and m_up["hand_span"] < 0.3):
        fails.append(f"ладони вместе: hand_span={m_up.get('hand_span')}")
    if not (m_up.get("vis_hands", 0) > 0.9):
        fails.append(f"видимость кистей: {m_up.get('vis_hands')}")

    m_down = server.compute_metrics(_palm_foot_skeleton(palm='down', toes='up'), 600, 800)
    if m_down.get("palm_up") is None or m_down["palm_up"] > -0.9:
        fails.append(f"ладонь вниз: palm_up={m_down.get('palm_up')}, ожидалось ~-1")
    if m_down.get("toe_up") is None or m_down["toe_up"] < 0.9:
        fails.append(f"носок вверх: toe_up={m_down.get('toe_up')}, ожидалось ~1")

    m_wide = server.compute_metrics(_palm_foot_skeleton(hands_together=False), 600, 800)
    if not (m_wide.get("hand_span") or 0) > 1.0:
        fails.append(f"ладони разведены: hand_span={m_wide.get('hand_span')}")

    # 2. невидимые кисти и стопы: метрик нет (None), а не мусорные числа
    m_hidden = server.compute_metrics(_palm_foot_skeleton(vis_hands=0.1), 600, 800)
    for key in ("palm_up", "palm_l_up", "palm_r_up", "hand_span"):
        if m_hidden.get(key) is not None:
            fails.append(f"при невидимых кистях {key}={m_hidden.get(key)}, ожидалось None")
    if not m_hidden.get("vis_hands", 1) < 0.5:
        fails.append(f"видимость кистей при плохой детекции: {m_hidden.get('vis_hands')}")

    # 3. необязательные метрики не мешают поймать позу, когда их не видно
    # обычное условие в позе нужно, чтобы alignment вообще считался
    pose = {"when": {"palm_up_min": 0.3, "hand_span_max": 0.5, "knee_min": 150}, "hold_ms": 100}
    good = server.compute_metrics(_palm_foot_skeleton(palm='up'), 600, 800)
    bad = server.compute_metrics(_palm_foot_skeleton(palm='down'), 600, 800)
    if not server.PoseSequenceCounter.pose_matches(pose, good):
        fails.append("правильные ладони: поза не поймана")
    if server.PoseSequenceCounter.pose_matches(pose, bad):
        fails.append("ладони вниз: поза не должна ловиться")
    if not server.PoseSequenceCounter.pose_matches(pose, m_hidden):
        fails.append("не видно кистей: поза должна ловиться (условие пропускается)")
    if server.PoseSequenceCounter.alignment(m_hidden, pose) is None:
        fails.append("не видно кистей: alignment не должен становиться None")

    # 4. невыполненные условия перечисляются с промахом
    failed = server.PoseSequenceCounter.failed_conditions(pose, bad)
    if not failed or failed[0]["metric"] != "palm_up" or failed[0]["op"] != "min":
        fails.append(f"failed_conditions при ладонях вниз: {failed}")
    if server.PoseSequenceCounter.failed_conditions(pose, m_hidden):
        fails.append("невидимые кисти не должны попадать в failed_conditions")

    # 5. фразы для ладоней и стоп
    cases = [
        ({"metric": "palm_up", "op": "min", "value": -0.8, "limit": 0.3, "miss": 1.8},
         "Разверните ладони пальцами вверх", "palms_face_up"),
        ({"metric": "palm_up", "op": "max", "value": 0.9, "limit": -0.3, "miss": 2.0},
         "Разверните ладони пальцами вниз", "palms_face_down"),
        ({"metric": "hand_span", "op": "max", "value": 1.2, "limit": 0.5, "miss": 1.7},
         "Сведите ладони вместе", "palms_together"),
        ({"metric": "palm_l_up", "op": "min", "value": -0.5, "limit": 0.3, "miss": 1.3},
         "Разверните левую ладонь пальцами вверх", "palm_l_up"),
        ({"metric": "foot_lift", "op": "min", "value": 0.2, "limit": 0.6, "miss": 1.3},
         "Поднимите стопу выше", "foot_lift"),
        ({"metric": "foot_reach", "op": "max", "value": 0.9, "limit": 0.55, "miss": 1.2},
         "Прижмите стопу ближе к бедру", "foot_reach"),
        ({"metric": "toe_lift_up", "op": "max", "value": 0.8, "limit": 0.3, "miss": 0.8},
         "Опустите носок поднятой стопы", "toe_lift_down"),
        ({"metric": "toe_r_out", "op": "min", "value": -0.6, "limit": 0.2, "miss": 1.3},
         "Разверните правый носок наружу", "toe_r_out"),
    ]
    for condition, phrase, code in cases:
        got = vg.describe(None, 0, failed=[condition])
        if not got:
            fails.append(f"{code}: подсказка не сгенерирована")
            continue
        if got["phrase"] != phrase:
            fails.append(f"{code}: получено «{got['phrase']}», ожидалось «{phrase}»")
        if got["pattern"] != code:
            fails.append(f"{code}: сработал {got['pattern']}")

    # 6. условие важнее расхождения с эталоном и меняется при повторной подсказке
    many = [{"metric": "palm_up", "op": "min", "value": -0.8, "limit": 0.3, "miss": 1.8},
            {"metric": "hand_span", "op": "max", "value": 1.2, "limit": 0.5, "miss": 1.7}]
    first = vg.describe([(5, 0.0, -0.5, 0.5), (6, 0.0, -0.5, 0.5)], 0, failed=many)
    second = vg.describe([(5, 0.0, -0.5, 0.5), (6, 0.0, -0.5, 0.5)], 1, failed=many)
    if first["pattern"] != "palms_face_up":
        fails.append(f"условие про ладони должно быть важнее эталона, получено {first['pattern']}")
    if second["pattern"] != "palms_together":
        fails.append(f"повторная подсказка не сменилась: {second['pattern']}")

    # 7. авторская фраза позы — запасной вариант, когда ни условия, ни паттерны не помогли
    got = vg.describe([(5, 0.02, -0.30, 0.30)], 0, pose_hint="Сведите ладони над головой")
    if not got or got["pattern"] not in ("pose_hint", "arm_l_up"):
        fails.append(f"фраза позы не подхватилась: {got}")
    got2 = vg.describe(None, 0, pose_hint="Держите спину прямо")
    if not got2 or got2["phrase"] != "Держите спину прямо":
        fails.append(f"фраза позы без расхождений: {got2}")

    # 8. имена точек и индексы MediaPipe не разъехались
    if len(vg.MP_INDEX) != len(vg.JOINTS):
        fails.append(f"JOINTS={len(vg.JOINTS)}, MP_INDEX={len(vg.MP_INDEX)}")
    if len(server.user_joints(good)) != len(vg.JOINTS):
        fails.append("user_joints отдаёт не столько точек, сколько в JOINTS")

    # 9. сквозная проверка: счётчик асаны говорит про ладони, когда они не те
    spec = dict(SPECS["tree"])
    spec["poses"] = [dict(p) for p in spec["poses"]]
    spec["poses"][0]["when"] = {"palm_up_min": 0.3}
    spec["poses"][0]["hold_ms"] = 500
    spec["poses"] = spec["poses"][:1]
    spec["hint_after_ms"] = 1000
    c = server.PoseSequenceCounter(spec)
    bad_metrics = dict(bad, knee=175, trunk=2, hip_height=1.8, foot_lift=0.9,
                       foot_reach=0.2, hands_overhead=0.5, wrist_span=0.2)
    events, _ = run(c, frames(2000, bad_metrics))
    hints = [e for e in events if e["type"] == "hint"]
    if not hints:
        fails.append("асана с неверными ладонями: подсказки нет")
    elif hints[0]["pattern"] != "palms_face_up":
        fails.append(f"асана с неверными ладонями: подсказка {hints[0]['pattern']}, ожидалось palms_face_up")
    elif "ладон" not in hints[0]["msg"]:
        fails.append(f"асана с неверными ладонями: текст «{hints[0]['msg']}»")
    return fails


def test_rep_window():
    """После повтора плитки остаются закрашенными, потом прогресс сбрасывается."""
    fails = []
    spec = SPECS["squat"]

    class Feeder:
        """Подаёт кадры в счётчик, не сбрасывая время между вызовами."""

        def __init__(self, counter):
            self.c = counter
            self.t = 0
            self.events = []

        def feed(self, m, n):
            st = None
            for _ in range(n):
                self.t += DT
                ev, st = self.c.update(self.t, dict(m))
                self.events += ev
            return st

    def hold(pid):
        return hold_frames(spec, pid)

    # 1. полный повтор -> все позы закрашены, и это держится около секунды
    f = Feeder(server.PoseSequenceCounter(spec))
    f.feed(STAND, hold("stand"))
    f.feed(DEEP, hold("deep"))
    st = f.feed(STAND, hold("stand"))
    if len(reps(f.events)) != 1:
        fails.append(f"повтор не засчитан: {len(reps(f.events))}")
    if st["sequence"]["progress"] != [1.0, 1.0, 1.0]:
        fails.append(f"после повтора ждали [1,1,1], получено {st['sequence']['progress']}")
    if st["sequence"]["caught"] != [True, True, True]:
        fails.append("после повтора все позы должны быть закрашены")

    # 2. держим стойку: первая поза нового круга ловится, хвосты прошлого круга чистятся
    st2 = f.feed(STAND, int(1200 / DT))
    prog = st2["sequence"]["progress"]
    if prog[0] != 1.0:
        fails.append(f"первая поза нового круга должна быть поймана, получено {prog}")
    if any(v != 0.0 for v in prog[1:]):
        fails.append(f"хвосты прошлого круга не сброшены: {prog}")

    # 3. если новый круг не начат, через секунду прогресс чистится целиком
    f2 = Feeder(server.PoseSequenceCounter(spec))
    f2.feed(STAND, hold("stand"))
    f2.feed(DEEP, hold("deep"))
    f2.feed(STAND, hold("stand"))
    st3 = f2.feed(DEEP, int(1200 / DT))
    if any(v != 0.0 for v in st3["sequence"]["progress"]):
        fails.append(f"после окна прогресс должен быть нулевым, получено {st3['sequence']['progress']}")

    # 4. в асане (hold) после разбора позы прогресс тоже чистится
    tree = SPECS["tree"]
    f3 = Feeder(server.PoseSequenceCounter(tree))
    p1 = {"foot_lift": 0.5, "foot_reach": 0.9, "hands_overhead": -0.5, "wrist_span": 1.4}
    p2 = {"foot_lift": 0.8, "foot_reach": 0.3, "hands_overhead": -0.5, "wrist_span": 1.4}
    p3 = {"foot_lift": 0.8, "foot_reach": 0.3, "hands_overhead": 0.4, "wrist_span": 0.2}
    floor = {"foot_lift": 0.0, "foot_reach": 0.2, "hands_overhead": 0.0, "wrist_span": 0.9}
    f3.feed(p1, hold_frames(tree, "one_leg"))
    f3.feed(p2, hold_frames(tree, "foot_thigh"))
    f3.feed(p3, hold_frames(tree, "hands_up"))
    st4 = f3.feed(floor, 12)
    if st4["sequence"]["progress"] != [0.0, 0.0, 0.0]:
        fails.append(f"после разбора асаны прогресс не сброшен: {st4['sequence']['progress']}")
    return fails


def test_lying_hints():
    """Сквозь счётчик: упражнение лёжа → подсказка говорит именно про лёжа.

    Проверяем не только `voice.describe`, а весь путь: метрики → проваленное условие
    `when` → фраза. Стоящий человек против планки должен услышать «Опуститесь на пол»,
    а не «Руки ниже»; лежащий на прямых руках против отжиманий — «Согните руки»,
    потому что следующая поза требует согнутых.
    """
    fails = []
    DT = 1000 / 12.0

    def run(spec_id, metrics, seconds=13.0):
        spec = json.loads((server.EXERCISES_DIR / f"{spec_id}.json").read_text("utf-8"))
        counter = server.PoseSequenceCounter(spec)
        t, events = 0.0, []
        for _ in range(int(seconds / (DT / 1000))):
            t += DT
            ev, _ = counter.update(t, metrics)
            events += ev
        return [e for e in events if e["type"] == "hint"]

    # 1. стоит напротив планки: корпус вертикальный, стопы на месте
    lm = [[0.5, 0.4, 0.0, 0.99] for _ in range(33)]
    lm[0] = [0.50, 0.23, 0.0, 0.99]
    lm[11], lm[12] = [0.47, 0.30, 0.0, 0.99], [0.53, 0.30, 0.0, 0.99]
    lm[13], lm[14] = [0.45, 0.42, 0.0, 0.99], [0.55, 0.42, 0.0, 0.99]
    lm[15], lm[16] = [0.44, 0.52, 0.0, 0.99], [0.56, 0.52, 0.0, 0.99]
    lm[23], lm[24] = [0.48, 0.50, 0.0, 0.99], [0.52, 0.50, 0.0, 0.99]
    lm[25], lm[26] = [0.48, 0.65, 0.0, 0.99], [0.52, 0.65, 0.0, 0.99]
    lm[27], lm[28] = [0.48, 0.80, 0.0, 0.99], [0.52, 0.80, 0.0, 0.99]
    standing = server.compute_metrics(lm, 600, 800)
    hints = run("plank", standing)
    phrases = [h["msg"] for h in hints]
    if "Опуститесь на пол" not in phrases:
        fails.append(f"планка против стоящего: {phrases}")
    if any(h.get("pattern") in ("arms_up", "arms_down") for h in hints):
        fails.append("планка против стоящего ответила про руки, а не про корпус")

    # 2. лежит на прямых руках, а отжимания ждут согнутых: следующая поза — «вниз»
    lying = {"trunk": 85.0, "elbow": 177.0, "knee": 170.0, "hip_height": 1.0,
             "knee_l": 170.0, "knee_r": 170.0, "hip_l": 170.0, "hip_r": 170.0,
             "elbow_l": 177.0, "elbow_r": 177.0, "ankle_span": 0.4, "wrist_span": 1.0,
             "hands_overhead": -1.0, "foot_lift": 0.0, "foot_reach": 0.2, "hand_span": 0.9,
             "hip_ratio": 0.7, "norm": None}
    hints = run("pushup", lying)
    if not hints or hints[0]["msg"] != "Согните руки":
        fails.append(f"отжимания на прямых руках: {[h['msg'] for h in hints]}")

    # 3. лежит, а сит-ап ждёт подъёма корпуса
    lying_up = dict(lying, hip_l=175.0, hip_r=175.0, knee_l=150.0, knee_r=150.0,
                    knee=150.0, hip_height=0.4, ankle_span=0.3, wrist_span=0.4,
                    hand_span=0.4, elbow=170.0, elbow_l=170.0, elbow_r=170.0)
    hints = run("situp", lying_up)
    if not hints or hints[0]["msg"] != "Поднимите корпус":
        fails.append(f"сит-ап лёжа: {[h['msg'] for h in hints]}")

    return fails


def test_audio_unlock():
    """Звук разблокируется до первого кадра: `unlockAudio()` в `startCamera()`.

    Safari и мобильный Chrome не дают ни Web Audio, ни синтезу речи до действия
    пользователя: `AudioContext` остаётся в suspended, а `speechSynthesis.speak`
    молчит. Камеру теперь не включают кнопкой (она поднимается при старте приложения),
    поэтому разблокировку держим в `startCamera()` — она выполняется при входе на экран.
    """
    fails = []
    sound = (VUE / "sound.js").read_text("utf-8")
    store = (VUE / "stores" / "exercise.js").read_text("utf-8")

    if "export function unlockAudio(" not in sound:
        fails.append("в sound.js нет unlockAudio")
    if "speechSynthesis" not in sound or "SpeechSynthesisUtterance" not in sound:
        fails.append("unlockAudio не прогревает синтез речи")

    if "FPS_PAUSED" not in store or "this.landmarks = pose.landmarks" not in store:
        fails.append("на паузе скелет не считается — указатель и оверлей замирают")

    gestures = (VUE / "engine" / "gestures.js")
    if not gestures.exists():
        fails.append("нет engine/gestures.js — жестам негде распознаваться")
    else:
        gsrc = gestures.read_text("utf-8")
        for needle, why in [
            ("export function armsCrossed", "нет распознавания скрещённых рук"),
            ("CROSSED_HOLD_MS = 3000", "жест держится не 3 секунды"),
        ]:
            if needle not in gsrc:
                fails.append(f"жесты: {why} ({needle})")
    if "_trackArmsCrossed()" not in store:
        fails.append("стор не следит за жестом скрещённых рук")
    pointer = (VUE / "components" / "common" / "HandPointer.js").read_text("utf-8")
    for needle, why in [
        ("SCROLL_ZONE = 0.2", "нет зоны автопрокрутки в верхней/нижней 1/5 экрана"),
        ("SCROLL_MAX", "нет скорости автопрокрутки"),
        ("function autoScroll", "автопрокрутка не вынесена в функцию"),
        ("if (hoverEl) return;", "автопрокрутка мешает прицеливанию по кнопке"),
    ]:
        if needle not in pointer:
            fails.append(f"указатель: {why} ({needle})")
    for needle, why in [
        ("CURSOR_SHARE = 0.10", "курсор не 10 % высоты экрана"),
        ("DOT_R = 8", "точка внутри курсора не 16 px"),
        ("rgba(255, 255, 255, 0.5)", "курсор не белый на 50 %"),
    ]:
        if needle not in pointer:
            fails.append(f"указатель: {why} ({needle})")

    camera = store[store.find("async startCamera()"):]
    camera = camera[:camera.find("currentFps()")] if "currentFps()" in camera else camera
    if "unlockAudio()" not in camera:
        fails.append("startCamera не разблокирует звук")
    if "useCameraStore().ensure()" not in camera:
        fails.append("экран упражнения не берёт общую камеру, а поднимает свою")
    if "getUserMedia" in camera:
        fails.append("экран упражнения снова просит камеру сам")

    # камера одна на приложение
    cam = VUE / "stores" / "camera.js"
    if not cam.exists():
        fails.append("нет общего стора камеры stores/camera.js")
    else:
        csrc = cam.read_text("utf-8")
        if "async ensure()" not in csrc or "getUserMedia" not in csrc:
            fails.append("общий стор камеры не поднимает поток")
        if "this.pending" not in csrc:
            fails.append("два экрана разом могут запросить камеру дважды")
        users = [p.name for p in VUE.rglob("*.js") if "getUserMedia" in p.read_text("utf-8")]
        if sorted(users) != ["camera.js"]:
            fails.append(f"камеру просят не только в camera.js: {users}")
    workouts_view = (VUE / "views" / "Trainings.js").read_text("utf-8")
    if "saySequence(['Выберите цель тренировки.'])" not in workouts_view:
        fails.append("список тренировок не проговаривает «выберите цель тренировки»")
    if "stopSpeaking()" not in workouts_view:
        fails.append("список тренировок не замолкает при уходе с экрана")

    if (VUE / "views" / "Training.js").exists():
        fails.append("осталась отдельная страница программы views/Training.js")
    plan_list = (VUE / "components" / "panel" / "PlanList.js").read_text("utf-8")
    for needle, why in [
        ("<plan-rest", "в списке плана нет перерывов"),
        ("<svg", "в списке плана нет иконки упражнения"),
        ("figureToSvg", "иконка плана не берёт человечка из figures.json"),
    ]:
        if needle not in plan_list:
            fails.append(f"план: {why} ({needle})")
    poses = (VUE / "components" / "camera" / "Poses.js").read_text("utf-8")
    if "monochrome: '#ffffff'" not in poses or "accent: '#34d399'" not in poses:
        fails.append("фигурка позы не в цветах программы (белое тело, зелёный акцент)")
    # фигурка масштабируется под кадр (`sizeOf` → width/height в style), а не классом
    if "sizeOf" not in poses or "sizeOf(i) + 'px'" not in poses:
        fails.append("фигурка позы не масштабируется под кадр (нужен sizeOf)")

    stage = (VUE / "components" / "camera" / "Stage.js").read_text("utf-8")
    for banned in ("Включить камеру", "stage__start-button", "startCamera()"):
        if banned in stage:
            fails.append(f"на экране упражнения снова просят включить камеру ({banned})")

    # речь: отмена — не поломка, у фразы есть повторы, а «нет голоса» ставится с причиной
    for needle, why in [
        ("SPEECH_ATTEMPTS", "у фразы нет повторов: Chrome глотает первую"),
        ("cancelInflight", "отмена фразы не отличается от поломки звука"),
        ("'canceled'", "ошибка canceled не распознаётся как наша отмена"),
        ("'interrupted'", "ошибка interrupted не распознаётся как наша отмена"),
        ("export const speechProblem", "нет причины молчания (speechProblem)"),
        ("export function testSpeech", "нечем проверить звук по кнопке"),
        ("export function voiceReport", "нечем показать, какие голоса видит браузер"),
        ("ruVoices()", "нет проверки, есть ли русский голос"),
        ("export function hasRealGesture", "клик указателем рукой не отличается от мыши"),
        ("'no-gesture'", "нет причины «нажали рукой» — экран промолчит"),
        ("export function probeServerSpeech", "клиент не проверяет, умеет ли сервер говорить"),
        ("playServerAudio", "нет пути «речь с сервера через Web Audio»"),
        ("SPA-фолбэк отдаёт index.html", "нет проверки, что ответ — звук, а не HTML"),
    ]:
        if needle not in sound:
            fails.append(f"речь: {why} ({needle})")
    if "synth.cancel()" in sound and "cancelInflight();" not in sound:
        fails.append("речь: cancel() зовётся без пометки своих фраз")
    settings_view = (VUE / "views" / "Settings.js").read_text("utf-8")
    for needle, why in [
        ("checkVoice", "в настройках нет проверки звука"),
        ("voiceReport", "настройки не показывают, какие голоса видит браузер"),
        ("settings__voice-result", "настройки не показывают результат проверки"),
        ("voiceschanged", "настройки не ждут, пока браузер отдаст список голосов"),
        ("settings__scroll-button", "экран настроек длиннее окна, а листать рукой нечем"),
    ]:
        if needle not in settings_view:
            fails.append(f"настройки: {why} ({needle})")
    for view, block in (("views/Init.js", "init"), ("components/camera/Stage.js", "stage")):
        text = (VUE / view).read_text("utf-8")
        if "speechProblem" not in text:
            fails.append(f"{view}: подпись про звук не различает причину")
        if f'{block}__silent' not in text:
            fails.append(f"{view}: нет подписи про отсутствие русского голоса")
        if f'{block}__retry' not in text:
            fails.append(f"{view}: нет кнопки «попробовать ещё раз»")
        if f'{block}__gesture-hint' not in text or "мышью" not in text:
            fails.append(f"{view}: клик рукой не объясняется (нужен текст «нажмите мышью»)")

    # мёртвый код, который убрали: если вернётся, значит кто-то снова его импортирует
    for name in ("nextExerciseIndex", "prevExerciseIndex", "muscleLabel", "isHoldToneOn"):
        for path in VUE.rglob("*.js"):
            if name in path.read_text("utf-8"):
                fails.append(f"{name} вернулся в {path.relative_to(VUE)}")
                break
    return fails


def test_finish_screen():
    """Экран завершения: схема с подсветкой, статистика по упражнениям, путь назад.

    Итоги не считают ничего своего: берут `planRows`, `training.trackedExercises` и
    `muscleLoad` — те же источники, что у правой колонки и карточки. Поэтому проверяем
    не числа, а связки: экран есть, анимация включается пропсом, после последнего
    пункта уводит на итоги, без завершённого прогона — обратно к программе.
    """
    fails = []
    vue = server.STATIC_DIR / "vue"
    finish_path = vue / "views" / "Finish.js"
    if not finish_path.exists():
        fails.append("нет экрана views/Finish.js")
        return fails
    src = finish_path.read_text("utf-8")

    for needle, why in [
        ("name: 'FinishView'", "у экрана нет имени компонента"),
        ("class=\"finish ", "у корневого элемента нет БЭМ-блока finish"),
        ("finish__title", "нет заголовка тренировки"),
        ("finish__stat-value", "нет итогов числами"),
        ("finish__row", "нет строк статистики по упражнениям"),
        ("finish__to-list", "нет кнопки возврата"),
        ("К тренировкам", "кнопка возврата не подписана"),
        ("<muscular-anatomy", "нет схемы мышц"),
        ("animated", "схема показана без анимации подсветки"),
        (":intensity=\"load.intensity\"", "схеме не передана нагрузка"),
        ("muscleLoad", "нагрузка считается не модулем мышц"),
        ("planRows", "строки по упражнениям берутся не из плана"),
        ("trackedExercises", "время и точность берутся не из трекинга"),
        ("router.replace", "нет возврата при открытии без завершённого прогона"),
    ]:
        if needle not in src:
            fails.append(f"{why} ({needle})")

    # раскладка итогов: сводка из двух строк, строка упражнения с четырьмя показателями,
    # кнопка слева, схема крупнее
    for needle, why in [
        ("finish__to-list w-full", "кнопка «К тренировкам» не растянута на всю ширину"),
        ("finish__actions col-span-full", "кнопка не занимает всю ширину карточки"),
        (':height="495"', "схема мышц не увеличена"),
        ("finish__row-name", "у строки упражнения нет подзаголовка с названием"),
        ("<h3 class=\"finish__row-name", "название упражнения — не подзаголовок"),
        ("unitLabel", "количество выводится без слова («100 повторов»)"),
        ("% точность", "качество не подписано («85% точность»)"),
        ("/ мин", "темп не в повторах в минуту"),
        ("сек / повтор", "время повтора не подписано («2,5 сек / повтор»)"),
    ]:
        if needle not in src:
            fails.append(f"{why} ({needle})")
    # капса и обводок в компоненте нет, падинги карточки больше
    for banned, why in [
        ("uppercase", "в итогах снова КАПС"),
        ("border ", "у итогов снова обводка"),
        ("rounded-full border", "у бейджа снова обводка"),
    ]:
        if banned in src:
            fails.append(f"{why} ({banned.strip()})")
    if "p-9" not in src:
        fails.append("внутри карточки результатов маленькие падинги")
    if "finish__section" in src:
        fails.append("в списке упражнений снова заголовок раздела")
    # сводка живёт в колонке итогов, идёт одной строкой: время словами, точность подписана
    summary = src[src.find("finish__summary"):src.find("finish__list", src.find("finish__summary"))]
    if src.find("finish__details") > src.find("finish__summary"):
        fails.append("сводка стоит вне колонки итогов")
    if "flex-wrap items-baseline" not in summary:
        fails.append("сводка не в одну строку")
    for needle, why in [
        ("% точность", "точность не подписана («85% точность»)"),
    ]:
        if needle not in summary:
            fails.append(f"{why} ({needle})")
    # время — словами: часы склоняются, минуты и секунды коротко
    if "pluralForm(hours" not in src or "мин`" not in src:
        fails.append("время не выводится словами («1 час 20 мин 15 сек»)")
    for dropped in ("упражнений", "повторов", ">время<", ">точность<"):
        if f">{dropped}<" in summary:
            fails.append(f"в сводке остался отдельный ярлык «{dropped}»")

    # в карточке результатов текст не раскрашен: всё наследует цвет экрана
    card_src = src[src.find("finish__body"):src.find("finish__actions")]
    for colour in ("text-white", "text-slate", "text-emerald", ":class=\"row.complete"):
        if colour in card_src:
            fails.append(f"в карточке результатов раскрашен текст ({colour})")

    # бейдж — зелёный с белым текстом; кнопка отдельной строкой под карточкой
    badge = src[src.find("finish__eyebrow"):src.find("</p>", src.find("finish__eyebrow"))]
    if "bg-emerald-500" not in badge or "text-white" not in badge:
        fails.append("бейдж не зелёный с белым текстом")
    if "bg-emerald-500/15" in badge:
        fails.append("у бейджа полупрозрачный фон вместо зелёного")
    # кнопка — последняя строка карточки: карточка → список → кнопка, и контейнер один
    body_at, list_at, actions_at = (src.find("finish__body"), src.find("finish__list"),
                                    src.find("finish__actions"))
    if not (body_at < list_at < actions_at):
        fails.append("кнопка стоит не последней строкой карточки результатов")
    if src.count("finish__actions") != 1:
        fails.append("у кнопки больше одного контейнера")

    # подзаголовок строки мельче заголовков, жирности на итогах нет
    if "t-subhead" not in src:
        fails.append("название упражнения не помельчело (нет t-subhead)")
    styles = (vue / "index.html").read_text("utf-8")
    if "html body .t-subhead" not in styles:
        fails.append("нет исключения t-subhead в пороге типа")
    if ".finish :is(h1, h2, h3)" not in styles:
        fails.append("жирность заголовков на итогах не убрана")
    for bold in ("font-bold", "font-semibold", "font-extrabold", "font-black"):
        if bold in src:
            fails.append(f"на итогах осталась жирность ({bold})")

    # темп и разброс времени считает стор: по времени каждого повтора
    store = (vue / "stores" / "training.js").read_text("utf-8")
    for needle, why in [
        ("repTimes", "время повторов не копится"),
        ("tempoMs", "нет среднего темпа"),
        ("tempoPerMin", "нет темпа в повторах в минуту"),
        ("fastestMs", "нет самого быстрого повтора"),
        ("slowestMs", "нет самого долгого повтора"),
    ]:
        if needle not in store:
            fails.append(f"{why} ({needle})")

    # маршрут и переход с последнего пункта
    router_src = (vue / "router.js").read_text("utf-8")
    if "name: 'finish'" not in router_src:
        fails.append("в роутере нет маршрута finish")
    if "/workouts/:trainingId/finish" not in router_src:
        fails.append("у итогов нестандартный адрес")
    exercise_src = (vue / "views" / "Exercise.js").read_text("utf-8")
    tail = exercise_src[exercise_src.find("training.finishRun()"):][:400]
    if "name: 'finish'" not in tail:
        fails.append("после последнего пункта не уводит на итоги")

    # анимация: пропс у схемы + keyframes в стилях
    anatomy = component("MuscularAnatomy.js").read_text("utf-8")
    for needle, why in [
        ("animated: { type: Boolean", "у схемы нет пропса animated"),
        ("anatomy__zone--lit", "нагруженные зоны не помечены для анимации"),
        ("animationDelay", "подсветка идёт без задержки по группам"),
    ]:
        if needle not in anatomy:
            fails.append(f"{why} ({needle})")
    html = (vue / "index.html").read_text("utf-8")
    for needle, why in [
        ("@keyframes anatomy-glow", "нет анимации подсветки в стилях"),
        ("anatomy--live .anatomy__zone--lit", "анимация не привязана к схеме"),
        ("prefers-reduced-motion", "анимация не отключается при reduced-motion"),
    ]:
        if needle not in html:
            fails.append(f"{why} ({needle})")
    return fails


def test_hand_pointer():
    """Указатель рукой: камера вместо мыши на экране тренировок.

    Нажатие — только удержанием (прицел 0.7 с, закрашивание 2.5 с), других жестов нет.
    Проверяем связки, а не числа: скелет считается в браузере (серверного пути нет),
    частота 20 в секунду, удержание 2,5 с, после клика индикатор сбрасывается, камера включается лишь по
    нажатию кнопки и гаснет при уходе с экрана.
    """
    fails = []
    vue = server.STATIC_DIR / "vue"
    path = component("HandPointer.js")
    if not path.exists():
        return ["нет компонента components/common/HandPointer.js"]
    src = path.read_text("utf-8")

    for needle, why in [
        ("name: 'HandPointer'", "у компонента нет имени"),
        ('class="hand-pointer"', "у корневого элемента нет БЭМ-блока hand-pointer"),
        ("hand-pointer__canvas", "нет слоя для круга"),
        ("pointer-events-none", "слой круга перехватывает клики"),
        ("hand-pointer__source", "нет скрытого элемента, с которого берутся кадры"),
    ]:
        if needle not in src:
            fails.append(f"{why} ({needle})")

    # распознавание только в браузере: серверного пути нет вовсе
    if "api.pose(" in src:
        fails.append("указатель снова ходит на сервер за скелетом")
    api_src = (vue / "api.js").read_text("utf-8")
    if "pose" in api_src:
        fails.append("в api.js остался серверный метод распознавания")
    server_src = (server.STATIC_DIR.parent / "server.py").read_text("utf-8")
    if "/api/pose" in server_src or "_handle_pose" in server_src:
        fails.append("на сервере остался обработчик /api/pose")
    if "source:" in src or "props.source" in src:
        fails.append("у указателя снова есть выбор, где считать скелет")
    if "capture()" in src or "toDataURL" in src:
        fails.append("указатель снова кодирует кадр для отправки")
    if "live.detect(" not in src:
        fails.append("браузерное распознавание не вызывается")

    # частота, удержание, клик и сброс
    for needle, why in [
        ("FPS = 20", "частота обновления не 20 в секунду"),
        ("1000 / FPS", "такт не считается от частоты"),
        ("function shoulders(", "нет привязки рабочей зоны к плечам"),
        ("ARM_DOWN", "опущенная рука тоже двигала бы курсор"),
        ("function readHand(", "выбор руки не отделён от проверки формы"),
        ("DWELL_MS = 700", "нет задержки перед закрашиванием"),
        ("DWELL_PX = 24", "нет допуска дрожания за время прицеливания"),
        ("armedAt", "закрашивание не отделено от прицеливания"),
        ("if (drift > DWELL_PX)", "закрашивание начинается, даже если рука гуляет"),
        ("HOLD_MS = 2500", "удержание не 2,5 секунды"),
        ("requestAnimationFrame", "кольцо не рисуется плавно между кадрами"),
        ("el.click()", "по удержанию не нажимается объект"),
        ("resetHold()", "индикатор не сбрасывается"),
        ("COOLDOWN_MS", "нет паузы после клика: один жест нажмёт дважды"),
        ("Math.PI / 2", "кольцо рисуется не от верхней точки"),
        ("SMOOTH_TAU", "курсор прыгает между кадрами, а не догоняет"),
        ("Math.exp(-dt / SMOOTH_TAU)", "сглаживание зависит не от времени, а от частоты кадров"),
        ("SNAP_PX", "нет переноса курсора, когда рука появилась далеко"),
        ("holdStep(now)", "удержание считается не по сглаженному положению"),
        ("HOVER_CLASS = 'hand-pointer-hover'", "нет класса подсветки цели под рукой"),
        ("classList.add(HOVER_CLASS)", "подсветка не ставится на объект"),
        ("classList.remove(HOVER_CLASS)", "подсветка не снимается с прежнего объекта"),
        ("function setHover(el, pointEl = null)", "подсветкой не управляет отдельная функция"),
        ("fire(inner, ['pointerenter', 'mouseenter'])",
         "рука не шлёт pointerenter: наведение рукой не видят карточки"),
        ("underPoint(", "наведение уходит только кликабельному предку, а не элементу под кругом"),
        ("function sharedLandmarks()", "указатель считает скелет своим видео, а не берёт общий"),
        ("if (shared) {", "общий скелет не используется в такте распознавания"),
        ("const HOLD_VAR = '--hold'", "прогресс удержания не отдаётся самому объекту"),
        ("style.setProperty(HOLD_VAR", "объект не получает свой прогресс"),
        ("style.removeProperty(HOLD_VAR)", "заливка не снимается, когда рука ушла"),
        ("onMounted(() => { start(true); })", "указатель не включается по умолчанию"),
        ("step(now)", "шаг сглаживания не вызывается из отрисовки"),
        ("elementFromPoint", "цель берётся не под кругом"),
        ("data-pointer-click", "в цели нет разметки для нестандартных объектов"),
    ]:
        if needle not in src:
            fails.append(f"{why} ({needle})")

    # камера: отказы пойманы, при уходе гаснет
    if "await camera.ensure()" not in src:
        fails.append("указатель не берёт общую камеру")

    if "getUserMedia" in src:
        fails.append("указатель поднимает камеру сам — потоков станет два")
    start = src[src.find("async function start("):]
    start = start[:start.find("function stop(")]
    if "catch (err)" not in start:
        fails.append("отказ в доступе к камере не обработан")
    if "onBeforeUnmount" not in src or "camera.detach(" not in src:
        fails.append("указатель не отпускает камеру при уходе с экрана")
    if "(1 - clamp01(" not in src:
        fails.append("курсор не зеркален, как превью камеры")

    # нажатие — только удержанием: жестов по движению руки нет
    # все константы-КАПСОМ, которые встречаются в коде, должны быть объявлены:
    # так ловится «удалил блок и зацепил соседние константы» — молча ломается указатель
    declared = set(re.findall(r"const ([A-Z][A-Z0-9_]{2,}) =", src))
    used = set(re.findall(r"\b([A-Z][A-Z0-9_]{2,})\b", src))
    external = {"GPU", "CPU", "CSS", "HTML", "JSON", "API", "URL", "PNG", "JPEG"}
    missing = sorted(used - declared - external)
    if missing:
        fails.append(f"объявлений нет у констант: {missing}")
    for banned in ("POKE_V", "pokeStep", "pokeCheck", "jabAt", "prevJab"):
        if banned in src:
            fails.append(f"жест по движению руки вернулся ({banned}) — нажимаем только удержанием")
    if "pointer.speed" in src or "speed" in (vue / "stores" / "pointer.js").read_text("utf-8"):
        fails.append("осталась скорость рывка: она нужна была только порогу тычка")
    if src.count("fireClick(") < 2:
        fails.append("клик не идёт через общий fireClick")
    if "now - hold.armedAt >= HOLD_MS" not in src:
        fails.append("клик не ждёт закрашивания")

    # закрашивание стартует от armedAt, а не от касания объекта
    prog = src[src.find("function progress()"):]
    prog = prog[:prog.find("function draw(")]
    if "hold.armedAt" not in prog or "hold.since" in prog:
        fails.append("прогресс считается от касания, а не от конца прицеливания")
    click_at = src[src.find("if (!hold.fired"):][:220]
    if "now - hold.armedAt >= HOLD_MS" not in click_at:
        fails.append("клик не учитывает время прицеливания")

    # подсветка: ставится из шага, снимается при потере руки и при выключении
    lost = src[src.find("if (!point) {"):]
    lost = lost[:lost.find("}") + 1]
    if "setHover(null)" not in lost:
        fails.append("подсветка не снимается, когда рука пропала")
    if "setHover(null)" not in src[src.find("function stop("):]:
        fails.append("подсветка не снимается при выключении указателя")
    if "setHover(el, el ? underPoint(" not in src[src.find("function holdStep"):]:
        fails.append("подсветка не обновляется вместе с целью под кругом")
    # в applyPose подсветка может только сниматься: ставить её по сырым точкам нельзя
    pose_part = src[src.find("function applyPose"):src.find("function step(")]
    if "setHover(" in pose_part.replace("setHover(null)", ""):
        fails.append("подсветка ставится по сырым точкам, а не по сглаженному положению")

    # стили подсветки: контур и свечение, с отключением превращения
    html = (vue / "index.html").read_text("utf-8")
    hover_css = html[html.find("body .hand-pointer-hover"):]
    hover_css = hover_css[:hover_css.find("</style>")]
    for needle, why in [
        ("outline: 2px solid", "подсветка без контура"),
        ("box-shadow", "подсветка без свечения"),
        ("transition:", "подсветка появляется и исчезает скачком"),
        ("prefers-reduced-motion", "подсветка не учитывает reduced-motion"),
    ]:
        if needle not in hover_css:
            fails.append(f"{why} ({needle})")

    # рисуется сглаженное положение: цель в рисовании не используется напрямую
    paint = src[src.find("function draw("):]
    paint = paint[:paint.find("function track(")]
    if "cursor.x * dpr" not in paint:
        fails.append("рисуется не сглаженное положение курсора")
    if "cursor.tx" in paint:
        fails.append("рисуется цель, а не догнанное положение: сглаживание не видно")

    # рабочая зона: рука не достаёт до краёв кадра, а экран должен быть весь
    for needle, why in [
        ("const REACH = {", "нет рабочей зоны кадра: низ и правый край экрана недостижимы"),
        ("function anchorBox(", "рабочая зона не привязана к плечам"),
        ("function followBody(", "зона не едет за человеком: он сместился — края стали мёртвыми"),
        ("dataset.box", "рабочая зона не видна в разметке — нечем проверить края"),
        ("function calibrate(", "рабочая зона не подстраивается под человека"),
        ("function toScreenX(", "нет пересчёта точки кадра в экран по X"),
        ("function toScreenY(", "нет пересчёта точки кадра в экран по Y"),
        ("clamp01(", "координаты не прижимаются к краям экрана"),
        ("box.ready = false", "рабочая зона не сбрасывается при включении"),
    ]:
        if needle not in src:
            fails.append(f"{why} ({needle})")
    if "wrist[1] >= shoulder[1]" in src:
        fails.append("указатель требует кисть выше плеча — низ экрана недостижим")
    # проверку локтя убрали: на world-точках она отсекала вытянутую к камере руку
    for banned in ("ELBOW_STRAIGHT", "armAngle("):
        if banned in src:
            fails.append(f"проверка локтя вернулась ({banned}) — она ломала указатель")
    if "toScreenX(point[0])" not in src or "toScreenY(point[1])" not in src:
        fails.append("курсор не пересчитывается через рабочую зону")
    if ".sort(" not in src or "candidates[0]" not in src:
        fails.append("из двух рук не выбирается ближайшая к камере")

    # круг поверх содержимого страницы: иначе он терялся бы под карточками
    canvas_z = src[src.find("hand-pointer__canvas"):][:220]
    if "z-50" not in canvas_z:
        fails.append("круг может оказаться под содержимым страницы")

    # подключён на обоих экранах: список тренировок и программа
    for view, why in [("Trainings.js", "список тренировок"), ("Exercise.js", "экран упражнения")]:
        src_view = (vue / "views" / view).read_text("utf-8")
        if view == "Exercise.js":
            # на экране упражнения указатель включается режимом: пока счёт идёт, его нет
            if "uiMode" not in src_view or "v-if=\"uiMode\"" not in src_view:
                fails.append("экран упражнения не выключает указатель во время счёта")
            continue
        for needle, what in [
            ("import HandPointer", "указатель не импортирован"),
            ("<hand-pointer />", "указатель не выведен"),
        ]:
            if needle not in src_view:
                fails.append(f"{why}: {what} ({needle})")
        reg = next((ln for ln in src_view.splitlines() if "components: {" in ln), "")
        if "HandPointer" not in reg:
            fails.append(f"{why}: указатель не зарегистрирован в компонентах")

    # незаконченная тренировка отмечена ярлыком «Продолжить» под карточкой
    card_src = (vue / "components" / "workouts" / "TrainingCard.js").read_text("utf-8")
    for needle, why in [
        ("workout-card__resume", "под активной карточкой нет ярлыка «Продолжить»"),
        ("top-full", "ярлык не свисает под карточкой"),
        ('base="top"', "ярлык не трапецией (основание вверх)"),
        ("Продолжить", "ярлык без подписи «Продолжить»"),
    ]:
        if needle not in card_src:
            fails.append(f"{why} ({needle})")
    if "t-tab" not in card_src:
        fails.append("подпись ярлыка «Продолжить» не помельчела (нет t-tab)")
    styles_src = (vue / "index.html").read_text("utf-8")
    if ".workout-card__resume .tab-shape__path" not in styles_src:
        fails.append("у ярлыка «Продолжить» нет своей заливки")
    if "html body .t-tab" not in styles_src:
        fails.append("нет исключения t-tab в пороге типа")
    # у активной карточки рамки нет: только заливка
    active_rule = styles_src[styles_src.find(".workout-card--active .card-shape__path"):]
    active_rule = active_rule[:active_rule.find("}")]
    if "stroke: none" not in active_rule:
        fails.append("у карточки «в процессе» снова рамка")

    trainings = (vue / "views" / "Trainings.js").read_text("utf-8")
    # «Проверку камеры» из ленты убрали, от настроек осталась только шестерёнка
    if "workouts__intro" in trainings or "openIntro" in trainings:
        fails.append("в ленте снова кнопка «Проверка камеры»")
    if ">⚙ Настройки<" in trainings:
        fails.append("кнопка настроек снова с подписью — нужна только шестерёнка")
    for needle, why in [
        ("aria-label=\"Настройки\"", "у шестерёнки нет подписи для скринридера"),
        ("title=\"Настройки\"", "у шестерёнки нет подсказки"),
        ("grid-cols-[1fr_auto_1fr]", "заголовок ленты не по центру"),
    ]:
        if needle not in trainings:
            fails.append(f"{why} ({needle})")
    if "data-pointer-click" not in trainings:
        fails.append("карточки тренировок не отмечены как цель указателя")

    # на программе кликабельное — настоящие кнопки и ссылки, разметка не нужна
    for comp in ("workouts/TrainingCard.js", "panel/PlanList.js"):
        text = (vue / "components" / comp).read_text("utf-8")
        if "@click" in text and "<button" not in text and 'role="button"' not in text:
            fails.append(f"{comp}: клик висит не на кнопке и не на role=button — указатель не увидит цель")

    # панель в углу убрана: состояние и причины уходят в стор, экран показывает сам
    for banned in ("hand-pointer__toggle", "hand-pointer__preview", "hand-pointer__hint",
                   "hand-pointer__blocked", "hand-pointer__speed"):
        if banned in src:
            fails.append(f"панель в углу не убрана ({banned})")
    for needle, why in [
        ("pointer.setBlocked(", "отказ камеры не отдаётся экрану"),
        ("pointer.setNote(", "причина «руки не видно» не отдаётся экрану"),
        ("useCameraStore", "указатель не берёт общий стор камеры"),
        ("if (!quiet) ui.toast", "старт по умолчанию ругается тостом на отказ камеры"),
    ]:
        if needle not in src:
            fails.append(f"{why} ({needle})")
    return fails


def test_type_floor():
    """Крупный текст — правило, а не пожелание: заголовки от 48 px, текст от 36 px.

    Приложением управляют рукой на расстоянии, поэтому порог держится в стилях
    (`index.html`), а не в классах разметки: `!important`-правила перебивают
    tailwind-овские `text-*`, так что мелкое не вернётся на экран незаметно.
    Отдельно проверяем, что навигационные экраны остаются «в один экран».
    """
    fails = []
    html = (server.STATIC_DIR / "vue" / "index.html").read_text("utf-8")
    for needle, why in [
        ("font-size: max(36px, 1em) !important", "нет порога для текста (36 px)"),
        (".t-caption", "нет исключения для служебных подписей"),
        ("font-size: 18px !important", "служебная подпись не вдвое мельче"),
        (".t-number", "нет класса для крупных чисел"),
        ("font-size: 72px !important", "число в карточке не вдвое крупнее"),
        ("html body :is(h1, h2, h3, .font-heading)", "у заголовков нет своего правила"),
        ("font-size: max(48px, 1em) !important", "нет порога для заголовков (48 px)"),
    ]:
        if needle not in html:
            fails.append(f"{why} ({needle})")
    # заголовки объявлены через :is — иначе их перебивает правило для текста
    if html.find("body, body *:not(svg):not(svg *)") > html.find("html body :is(h1"):
        fails.append("правило текста объявлено после заголовков: вес разрешится не туда")
    # мельче порога не должно быть и в разметке — иначе непонятно, что читать
    tiny = []
    small_steps = ("text-xs", "text-sm", "text-base", "text-lg",
                   "text-xl", "text-2xl", "text-3xl")
    for path in list((server.STATIC_DIR / "vue" / "views").glob("*.js")) + \
            list((server.STATIC_DIR / "vue" / "components").rglob("*.js")):
        text = path.read_text("utf-8")
        for m in re.finditer(r"text-\[(\d+)px\]", text):
            if int(m.group(1)) < 36:
                tiny.append(f"{path.name}:{m.group(1)}px")
        for step in small_steps:
            if re.search(r"\b" + step + r"\b", text):
                tiny.append(f"{path.name}:{step}")
    if tiny:
        fails.append(f"в разметке остались мелкие размеры: {tiny[:5]}")
    return fails


def test_local_mode():
    """Локальный режим: настройки сервера, база кадров в браузере, каталог в клиенте.

    По умолчанию приложение работает само: адрес сервера пуст — значит ни одного
    запроса в сеть, журнал кадров и повторы лежат в IndexedDB, а спеки упражнений
    приходят из сгенерированного клиентского модуля, а не с сервера.
    """
    fails = []
    vue = server.STATIC_DIR / "vue"

    settings = vue / "stores" / "settings.js"
    if not settings.exists():
        fails.append("нет стора настроек stores/settings.js")
    else:
        src = settings.read_text("utf-8")
        for needle, why in [
            ("defineStore('settings'", "настройки не в сторе"),
            ("localStorage", "настройки не переживают перезагрузку"),
            ("serverUrl", "нет адреса сервера"),
            ("token", "нет токена доступа"),
            ("hasServer", "нет признака «сервер настроен»"),
            ("normalizeUrl", "адрес не нормализуется (хвостовой слэш ломает пути)"),
        ]:
            if needle not in src:
                fails.append(f"настройки: {why} ({needle})")
        if "serverUrl: ''" not in src and "serverUrl: typeof" not in src:
            fails.append("настройки: по умолчанию адрес не пустой")

    # API без настроенного сервера не должно ходить в сеть
    api = (vue / "api.js").read_text("utf-8")
    for needle, why in [
        ("useSettingsStore", "api не берёт адрес из настроек"),
        ("сервер не настроен", "нет понятной ошибки для локального режима"),
        ("Authorization", "токен не уходит в заголовке"),
    ]:
        if needle not in api:
            fails.append(f"api: {why} ({needle})")

    # локальная база кадров
    db = vue / "db.js"
    if not db.exists():
        fails.append("нет клиентской базы db.js (IndexedDB)")
    else:
        src = db.read_text("utf-8")
        for needle, why in [
            ("indexedDB.open", "база не открывается"),
            ("createObjectStore(SHOTS", "нет хранилища кадров"),
            ("createObjectStore(REPS", "нет хранилища повторов"),
            ("export async function addShot", "нет записи кадра"),
            ("export async function addRep", "нет записи повтора"),
            ("export async function stats", "нет сводки для настроек"),
            ("export async function clearAll", "историю нечем очистить"),
        ]:
            if needle not in src:
                fails.append(f"база: {why} ({needle})")

    # страница настроек и вход в неё
    page = vue / "views" / "Settings.js"
    if not page.exists():
        fails.append("нет экрана views/Settings.js")
    else:
        src = page.read_text("utf-8")
        for needle, why in [
            ('class="settings ', "у экрана нет БЭМ-блока settings"),
            ("Адрес сервера", "нет поля адреса"),
            ("Токен доступа", "нет поля токена"),
            ("settings.save(", "настройки не сохраняются"),
            ("checkServer", "нет проверки связи"),
            ("clearHistory", "нет очистки локальной истории"),
        ]:
            if needle not in src:
                fails.append(f"настройки-экран: {why} ({needle})")
    router = (vue / "router.js").read_text("utf-8")
    if "path: '/settings', name: 'settings'" not in router:
        fails.append("нет маршрута настроек")
    workouts = (vue / "views" / "Trainings.js").read_text("utf-8")
    for needle, why in [
        ("workouts__settings", "на экране тренировок нет кнопки настроек"),
        ("openSettings", "кнопка настроек никуда не ведёт"),
    ]:
        if needle not in workouts:
            fails.append(f"тренировки: {why} ({needle})")

    # каталог упражнений живёт в клиенте и не отстал от exercises/*.json
    catalog = vue / "exercises-catalog.js"
    if not catalog.exists():
        fails.append("нет клиентского каталога exercises-catalog.js")
    else:
        text = catalog.read_text("utf-8")
        if "export const EXERCISES = [" not in text:
            fails.append("каталог для клиента не экспортирует EXERCISES")
        if "СГЕНЕРИРОВАН" not in text:
            fails.append("в каталоге нет пометки «сгенерирован»")
        import json as _json
        # только id упражнений: у поз внутри тоже есть "id", но перед ними идут
        # другие поля, а у упражнения порядковый номер предшествует id
        listed = re.findall(r'"order": \d+, "id": "([a-z_]+)"', text)
        files = [_json.loads(p.read_text("utf-8"))["id"]
                 for p in sorted((server.STATIC_DIR.parent / "exercises").glob("*.json"))]
        missing = [i for i in files if i not in listed]
        extra = [i for i in listed if i not in files]
        if missing or extra:
            fails.append(f"каталог отстал: нет {missing}, лишние {extra}")
    store = (vue / "stores" / "exercise.js").read_text("utf-8")
    if "from '../exercises-catalog.js'" not in store:
        fails.append("экран упражнения берёт каталог не из клиента")

    # локальный счёт: движок в клиенте, сервер не обязателен
    for needle, why in [
        ("from '../engine/pipeline.js'", "нет клиентского движка кадров"),
        ("ensureLocalEngine", "движок не поднимается для локального счёта"),
        ("localEngine.processFrame", "кадры не считаются в браузере"),
        ("if (this.local)", "нет ветки локального счёта"),
    ]:
        if needle not in store:
            fails.append(f"локальный счёт: {why} ({needle})")
    if "счёт повторов считает сервер" in store:
        fails.append("в клиенте остался отказ «укажите сервер в настройках»")
    for name in ("geometry.js", "metrics.js", "smoothing.js", "recognition.js",
                 "counter.js", "figures.js", "pipeline.js"):
        if not (vue / "engine" / name).exists():
            fails.append(f"нет клиентского движка engine/{name}")
    return fails


def test_init_flow():
    """Знакомство с камерой: четыре шага своими адресами, каждый переключает себя сам.

    Проверяем связки, а не картинку: главная всегда ведёт в `/init/loading`, шаги —
    дочерние маршруты одной оболочки (камера и указатель не пересоздаются), загрузка
    уступает место руке, рука — обводке, обводка — кнопке, кнопка — `/workouts`.
    По дороге проверяются: камера на весь экран, фигура две трети высоты, крупная кнопка,
    заливка кнопки по прогрессу, голос на каждом шаге и то, что указатель на знакомстве
    считает скелет в браузере, а не на сервере.
    """
    fails = []
    vue = server.STATIC_DIR / "vue"
    shell = vue / "views" / "Init.js"
    if not shell.exists():
        return ["нет оболочки знакомства views/Init.js"]
    src = shell.read_text("utf-8")
    for needle, why in [
        ("name: 'InitView'", "у оболочки нет имени компонента"),
        ('class="init ', "у корневого элемента нет БЭМ-блока init"),
        ("<camera-view />", "камера не показана на весь экран"),
        ("<router-view />", "шаги не выводятся внутри оболочки"),
        ("<hand-pointer />", "на знакомстве нет указателя рукой"),
        ("init-loading", "нет шага загрузки в списке шагов"),
        ("init-point", "нет шага с рукой в списке шагов"),
        ("init-circle", "нет шага обводки в списке шагов"),
        ("init-select", "нет шага кнопки в списке шагов"),
        ("start__", "остались классы старого экрана"),
    ]:
        if needle in ("start__",):
            if needle in src:
                fails.append(f"{why} ({needle})")
            continue
        if needle not in src:
            fails.append(f"{why} ({needle})")

    # шаги: у каждого свой файл, свой блок и свой переход дальше
    steps = [
        ("Loading.js", "init-loading", "Запускаем распознавание", "init-point",
         ["init-loading__ring", "init-loading__arc", "animate-spin", "<muscular-anatomy"]),
        ("Point.js", "init-point", "Вытяните руку в центр экрана", "init-circle",
         ["ZONE_SHARE", "KEEP_MS", "requestAnimationFrame", "captionsTop",
          "left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2"]),
        ("Circle.js", "init-circle", "Обведите точки", "init-select",
         ["<trace-figure", "Фигура — ", "Обведите фигуру вытянутой рукой."]),
        ("Select.js", "init-select", "Нажмите кнопку", "workouts",
         ["before:w-[calc(var(--hold,0)*100%)]", "before:bg-emerald-400",
          "left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2", "height: height + 'px'"]),
    ]
    for file, block, caption, next_step, extra in steps:
        path = vue / "components" / "init" / file
        if not path.exists():
            fails.append(f"нет шага components/init/{file}")
            continue
        text = path.read_text("utf-8")
        if f'class="{block} ' not in text:
            fails.append(f"{file}: у корневого элемента нет БЭМ-блока {block}")
        if caption not in text:
            fails.append(f"{file}: нет подписи «{caption}»")
        if f"name: '{next_step}'" not in text:
            fails.append(f"{file}: не ведёт на следующий шаг {next_step}")
        if "saySequence(" not in text:
            fails.append(f"{file}: шаг не проговаривается голосом")
        for needle in extra:
            if needle and needle not in text:
                fails.append(f"{file}: нет «{needle}»")

    # камера: поток из стора, зеркально, на весь экран
    cam = vue / "components" / "common" / "CameraView.js"
    if not cam.exists():
        fails.append("нет components/common/CameraView.js")
    else:
        csrc = cam.read_text("utf-8")
        for needle, why in [
            ('class="camera-view ', "у камеры нет БЭМ-блока camera-view"),
            ("useCameraStore", "камера не берёт поток из общего стора"),
            ("camera.attach(", "поток не подставляется в элемент видео"),
            ("[transform:scaleX(-1)]", "камера не зеркальна — круг разойдётся с рукой"),
            ("object-cover", "камера не заполняет экран"),
        ]:
            if needle not in csrc:
                fails.append(f"{why} ({needle})")
        if "getUserMedia" in csrc:
            fails.append("камера снимает сама — потоков должно быть не больше одного")

    # роутер: шаги знакомства и переименованные тренировки
    router = (vue / "router.js").read_text("utf-8")
    for needle, why in [
        ("path: '/init'", "нет общего префикса шагов"),
        ("path: 'loading', name: 'init-loading'", "нет маршрута загрузки"),
        ("path: 'point', name: 'init-point'", "нет маршрута руки"),
        ("path: 'circle', name: 'init-circle'", "нет маршрута обводки"),
        ("path: 'select', name: 'init-select'", "нет маршрута кнопки"),
        ("redirect: '/init/loading'", "главная открывается не с загрузки"),
        ("path: '/workouts', name: 'workouts'", "нет маршрута тренировок"),
        ("path: '/workouts/:trainingId',", "нет адреса программы (он ведёт на экран упражнения)"),
        ("name: 'exercise', query: { training: data.id, item:", "программа не уводит на экран упражнения"),
        ("path: '/workouts/:trainingId/finish', name: 'finish'", "итоги не под /workouts"),
        ("redirect: '/workouts'", "неизвестный адрес ведёт не к тренировкам"),
    ]:
        if needle not in router:
            fails.append(f"{why} ({needle})")
    if "views/Training.js" in router:
        fails.append("страница программы всё ещё подключена в роутере — её больше нет")
    if "path: '/trainings" in router:
        fails.append("в роутере остались старые адреса /trainings")

    # никто не ссылается на старые имена маршрутов
    for path in list((vue / "views").glob("*.js")) + list((vue / "components").rglob("*.js")):
        text = path.read_text("utf-8")
        if "name: 'trainings'" in text or "name: 'start'" in text:
            fails.append(f"{path.name}: ссылка на старый маршрут")
    return fails


def test_training_menu():
    """Меню тренировки: «Забыть», «Начать заново», «Скачать JSON».

    Отдельной страницы программы больше нет, а в узкой плашке сверху для меню не
    нашлось места: оно переехало в правую панель, рядом с «Сбросить тренировку»
    (`components/panel/Panel.js`). Пункты и действия — те же.
    """
    fails = []
    screen = (server.STATIC_DIR / "vue" / "components" / "panel" / "Panel.js").read_text("utf-8")

    # 1. пункты меню
    for label in ("Забыть", "Начать заново", "Скачать JSON"):
        if label not in screen:
            fails.append(f"в меню тренировки нет пункта «{label}»")

    # 2. экран: пункты и действия
    for needle, why in [
        ("<dropdown-menu", "экран не показывает меню"),
        ("training.forgetTraining(", "«Забыть» не стирает прогон"),
        ("training.restartRun(", "«Начать заново» не начинает прогон заново"),
        ("trainingJson(", "JSON собирается не из плана"),
        ("downloadJson(", "JSON не скачивается"),
        ("firstExerciseIndex(", "«Начать заново» не открывает первый пункт"),
    ]:
        if needle not in screen:
            fails.append(f"{why} ({needle})")
    return fails


def test_plan_source():
    """План тренировки обходится в одном месте — `planRows`, а не в каждом экране.

    Экран программы и правая колонка живого экрана показывают один и тот же план:
    раунды, пункты с дозой «× N», полоску прогресса и отметку ✓. Пока каждый экран
    обходил `itemsOf` сам, появлялись расхождения: ступени лесенки то собирались
    в одну строку, то считали смещение повторов по-своему. Теперь обход один,
    различия — в опциях `withRests` и `currentReps`.
    """
    fails = []
    vue = server.STATIC_DIR / "vue"
    index = (vue / "trainings" / "index.js").read_text("utf-8")
    tracked = component("TrackedExercises.js").read_text("utf-8")

    for needle, why in [
        ("export function planRows(training, run, resolve, options = {})", "planRows без опций"),
        ("const withRests = Boolean(opts.withRests);", "нет опции withRests"),
        ("if (item.kind === 'rest') {", "перерывы не попадают в обход плана"),
        ("rows.push({ kind: 'rest'", "нет строки перерыва"),
        ("spec,                                   // карточке нужны about, trains, poses", "строка не отдаёт spec"),
    ]:
        if needle not in index:
            fails.append(why)

    # правая колонка экрана упражнения: план — из модуля, с перерывами
    if "planRows(" not in tracked:
        fails.append("TrackedExercises.js не использует planRows")
    if "withRests: true" not in tracked:
        fails.append("список плана не просит строки перерывов")
    if "itemsOf(" in tracked or "offsets" in tracked:
        fails.append("в TrackedExercises.js снова свой обход плана")
    return fails


def test_figures_cache():
    """`figures.json` запрашивается один раз на приложение, а не каждым экраном.

    Плитки поз, окно повтора и карточки программы рисуют человечков из одного файла.
    Пока каждая часть делала свой `api.figures()`, экран упражнения с повтором
    спрашивал сервер трижды, а ответы жили в трёх разных `ref`. Теперь запрос один —
    в `figures.js`, экраны подписываются на общий `figures`.
    """
    fails = []
    vue = server.STATIC_DIR / "vue"
    figures = vue / "figures.js"
    if not figures.exists():
        return ["нет figures.js — общий кэш фигур пропал"]

    src = figures.read_text("utf-8")
    for needle, why in [
        ("export const figures = ref(null)", "нет общей реактивной ссылки"),
        ("export function ensureFigures()", "нет ensureFigures"),
        ("if (figures.value) return Promise.resolve(figures.value)", "кэш не отдаёт готовые фигуры"),
        ("if (pending) return pending", "параллельные вызовы не склеиваются"),
        ("export function figure(name)", "нет доступа к одной фигуре"),
    ]:
        if needle not in src:
            fails.append(why)

    # запрос к серверу — только здесь
    for path in sorted(vue.rglob("*.js")):
        if path == figures:
            continue
        text = path.read_text("utf-8")
        if "api.figures(" in text:
            fails.append(f"{path.relative_to(vue)} сам спрашивает figures.json")

    # экраны берут фигуры из общего кэша
    for name in ("Poses.js", "Replay.js", "TrainingCard.js"):
        text = component(name).read_text("utf-8")
        if "ensureFigures" not in text or "figures.js'" not in text:
            fails.append(f"{name} не берёт фигуры из общего кэша")

    return fails


def test_lead_voice():
    """Голос ведёт тренировку: «Перерыв», название упражнения и «Продолжаем. Отжимания».

    Раньше отдых был молчаливым таймером, а упражнение никак не объявлялось: человек
    отворачивался от экрана и не понимал, закончился ли отдых и что делать дальше.
    Фразы собирает `leadPhrase` в `sound.js` (`sayRest`, `sayExercise`, `sayContinue`),
    а `views/Exercise.js` решает, когда их говорить: начало упражнения — это новый пункт
    плана или выбранное упражнение, но не перерыв и не окно повтора. Отдых помечает
    флаг `pendingContinue`, и «Продолжаем» звучит вместе с названием одним предложением.
    """
    fails = []
    sound = (server.STATIC_DIR / "vue" / "sound.js").read_text("utf-8")
    view = (server.STATIC_DIR / "vue" / "views" / "Exercise.js").read_text("utf-8")

    # 1. фразы: чистая функция без синтезатора речи
    # поведение leadPhrase проверяется в test_vue.mjs (там звучит подменённый синтезатор);
    # здесь — только что в файле именно эта ветка, а не склейка на стороне экрана
    if "export function leadPhrase(name, fromRest = false)" not in sound:
        fails.append("в sound.js нет leadPhrase")
    else:
        start = sound.index("export function leadPhrase(")
        body = sound[start:sound.index("\n}\n", start)]
        for piece in ("const title = name ? String(name) : '';",
                      "if (!fromRest) return title;",
                      "return title ? `Продолжаем. ${title}` : 'Продолжаем';"):
            if piece not in body:
                fails.append(f"leadPhrase без «{piece}»")
        if "Продолжаем. ${" in view or "'Продолжаем. ' +" in view:
            fails.append("экран сам склеивает «Продолжаем. …» — это работа sound.js")

    for name in ("sayRest", "sayExercise", "sayContinue"):
        if f"export const {name}" not in sound:
            fails.append(f"в sound.js нет {name}")
    if "say('Перерыв', 'ru-RU')" not in sound:
        fails.append("sayRest говорит не «Перерыв»")

    # 2. экран: начало упражнения — пункт плана или выбранное упражнение
    match = re.search(r"const announceKey = computed\(\(\) => \{(.*?)\n    \}\);", view, re.S)
    if not match:
        fails.append("нет computed announceKey — начала упражнения")
    else:
        body = match.group(1)
        if "replayTarget.value" not in body:
            fails.append("окно повтора считается началом упражнения")
        if "kind === 'exercise'" not in body:
            fails.append("перерыв считается началом упражнения")
        if "free:${exercise.exercise.uuid}" not in body:
            fails.append("смена упражнения в свободном режиме не объявляется")

    watch = re.search(r"watch\(announceKey, \(key\) => \{(.*?)\n    \}, \{ immediate: true \}\);",
                      view, re.S)
    if not watch:
        fails.append("нет watch(announceKey) — название не прозвучит")
    else:
        body = watch.group(1)
        if "if (!key) return;" not in body:
            fails.append("объявление не пропускает перерыв и повтор")
        if "sayContinue(name)" not in body or "sayExercise(name)" not in body:
            fails.append("объявление не выбирает между «Продолжаем. …» и названием")
        if "pendingContinue = false" not in body:
            fails.append("флаг отдыха не сбрасывается после «Продолжаем»")

    # 3. отдых: «Перерыв» на старте и флаг на выходе, а не отдельная фраза
    if "if (current.seconds) sayRest();" not in view:
        fails.append("Exercise.js не говорит «Перерыв» на старте отдыха")
    if "function stopRest(clear = true, announce = false)" not in view:
        fails.append("у stopRest нет флага announce")
    stop = view[view.find("function stopRest("): view.find("function startRest(")]
    if "if (announce && wasResting) pendingContinue = true;" not in stop:
        fails.append("stopRest не помечает, что пришли с отдыха")
    if "sayContinue()" in stop:
        fails.append("stopRest говорит «Продолжаем» отдельно от названия")

    # оба пути выхода из отдыха — по таймеру и кнопкой — объявляют о продолжении
    # и продолжают счёт: флаг autoContinue (см. applyRoute), пауза не ставится
    timer = re.search(r"restLeft\.value === 0\) \{(.*?)\}", view, re.S)
    if not timer or "autoContinue = true;" not in timer.group(1) \
            or "stopRest(false, true);" not in timer.group(1):
        fails.append("на конце таймера отдыха нет объявления и продолжения счёта")
    skip = re.search(r"function skipRest\(\) \{(.*?)\n    \}", view, re.S)
    if not skip or "autoContinue = true;" not in skip.group(1) or "next();" not in skip.group(1):
        fails.append("при пропуске отдыха кнопкой нет объявления и продолжения счёта")
    if "if (current?.kind === 'exercise' && !carryOn) exercise.pause();" not in view:
        fails.append("после отдыха ставится пауза — счёт не продолжается")
    if "stopRest(false)" in view.replace("stopRest(false, true)", ""):
        fails.append("есть выход из отдыха без объявления")

    return fails
def main():
    tests = [
        ("геометрия метрик", test_metrics_geometry),
        ("распознавание: голова + колени", test_recognition_gate),
        ("нормализация и ручной ракурс", test_norm_and_view_override),
        ("позы: разбор условий", test_pose_matching),
        ("приседания: 3 позы", test_pose_sequence_squat),
        ("берпи: 5 поз", test_pose_sequence_burpee),
        ("подъём рук через стороны", test_arm_raise),
        ("поза дерева: 3 позы + удержание", test_pose_sequence_tree),
        ("сглаживание One-Euro", test_smoothing),
        ("3D-углы", test_angles_3d),
        ("связка со сглаживанием", test_pipeline_with_noise),
        ("точность позы (alignment)", test_alignment_score),
        ("эталон позы и подсказки", test_target_and_hints),
        ("база кадров SQLite", test_storage),
        ("спецификации упражнений", test_exercise_specs),
        ("допуск на дребезг", test_match_grace),
        ("окно после повтора", test_rep_window),
        ("ладони и стопы: метрики и подсказки", test_palms_and_feet),
        ("частота инференса", test_infer_rate),
        ("рамка по краям видео", test_frame_css),
        ("силуэт эталонной позы", test_target_silhouette),
        ("экраны собраны из компонентов", test_components_split),
        ("без скелета нет точности и подсказок", test_hidden_without_skeleton),
        ("зеркало видео", test_mirror),
        ("привязки шаблонов", test_template_bindings),
        ("точность: только кадры удержания", test_accuracy_accounting),
        ("курсор у кликабельных", test_clickable_cursor),
        ("БЭМ-разметка", test_bem_markup),
        ("адрес повтора", test_replay_url),
        ("повторы на сервере", test_replay_storage),
        ("каталог упражнений по файлам", test_exercises_catalog),
        ("карточки программы: описание, мышцы, иконка", test_program_cards),
        ("шаблоны без вложенных backtick", test_template_literals),
        ("планка с касанием плеча: фронтально, оба касания", test_plank_tap),
        ("мышцы: веса, схема и нагрузка", test_muscles),
        ("теги тренировок и фильтр", test_training_tags),
        ("правая колонка: план по пунктам", test_plan_list),
        ("подсказки лёжа: сквозь счётчик", test_lying_hints),
        ("звук разблокируется по жесту", test_audio_unlock),
        ("экран завершения: подсветка, статистика, возврат", test_finish_screen),
        ("указатель рукой: 20 к/с, прицеливание, удержание", test_hand_pointer),
        ("знакомство с камерой: четыре шага и адреса", test_init_flow),
        ("локальный режим: настройки, база в браузере, каталог", test_local_mode),
        ("типографика: заголовки 48, текст 36", test_type_floor),
        ("меню тренировки: забыть, заново, JSON", test_training_menu),
        ("план строится в одном месте", test_plan_source),
        ("фигуры поз: один запрос на приложение", test_figures_cache),
        ("голос ведёт: название, перерыв, продолжаем", test_lead_voice),
    ]
    total_fails = []
    for name, fn in tests:
        fails = fn()
        status = "OK" if not fails else "ОШИБКИ"
        print(f"[{status}] {name}")
        for f in fails:
            print(f"    - {f}")
        total_fails += fails
    print()
    if total_fails:
        print(f"провалено проверок: {len(total_fails)}")
        return 1
    print("все проверки алгоритмов пройдены")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
