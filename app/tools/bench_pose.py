#!/usr/bin/env python3
"""Замеры качества и скорости оценки позы — чтобы оптимизировать по числам, а не на глаз.

Что меряет:
  1. скорость трёх вариантов модели (lite / full / heavy);
  2. разрешение входа: как падает согласие точек, если уменьшать кадр;
  3. IMAGE против VIDEO режима на «дрожащей» последовательности (устойчивость точек);
  4. есть ли world-landmarks (3D в метрах) и насколько они отличаются;
  5. издержки JPEG-канала: сколько стоит увеличение разрешения и качества.

    .venv/bin/python tools/bench_pose.py [--image /tmp/fitaura-test/tree.jpg]
"""

from __future__ import annotations

import argparse
import statistics
import sys
import time
from pathlib import Path

APP_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(APP_DIR))
import server  # noqa: E402

import cv2  # noqa: E402  (идёт вместе с mediapipe)
import numpy as np  # noqa: E402

MODELS = {
    "lite": APP_DIR / "models" / "pose_landmarker_lite.task",
    "full": APP_DIR / "models" / "pose_landmarker_full.task",
    "heavy": APP_DIR / "models" / "pose_landmarker_heavy.task",
}


def make_landmarker(path: Path, mode: str = "image"):
    import mediapipe as mp
    from mediapipe.tasks import python as mp_python
    from mediapipe.tasks.python import vision

    base = mp_python.BaseOptions(model_asset_path=str(path))
    running = vision.RunningMode.IMAGE if mode == "image" else vision.RunningMode.VIDEO
    opts = vision.PoseLandmarkerOptions(
        base_options=base, running_mode=running, num_poses=1,
        min_pose_detection_confidence=0.5, min_pose_presence_confidence=0.5,
        min_tracking_confidence=0.5,
    )
    return mp, vision, vision.PoseLandmarker.create_from_options(opts)


def to_mp_image(mp, bgr):
    rgb = np.ascontiguousarray(bgr[:, :, ::-1])
    return mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb)


def detect_image(mp, lm, bgr):
    t0 = time.perf_counter()
    res = lm.detect(to_mp_image(mp, bgr))
    dt = (time.perf_counter() - t0) * 1000
    pts = res.pose_landmarks[0] if res.pose_landmarks else None
    world = res.pose_world_landmarks[0] if getattr(res, "pose_world_landmarks", None) else None
    return pts, world, dt


def body_units(pts, w, h):
    """Нормализация как в server.compute_metrics: центр таза, масштаб — торс."""
    lm = [[p.x, p.y, p.z, getattr(p, "visibility", 1.0)] for p in pts]
    m = server.compute_metrics(lm, w, h)
    return m["norm"], m


def agreement(a, b, indices=None):
    """Среднее и максимальное расхождение точек в единицах торса."""
    idx = indices or list(range(33))
    d = [float(np.hypot(a[i][0] - b[i][0], a[i][1] - b[i][1])) for i in idx]
    return float(np.mean(d)), float(np.max(d))


def resize_h(bgr, target_h):
    scale = target_h / bgr.shape[0]
    return cv2.resize(bgr, (max(2, int(bgr.shape[1] * scale)), target_h), interpolation=cv2.INTER_AREA)


def jpeg_bytes(bgr, quality):
    ok, buf = cv2.imencode(".jpg", bgr, [int(cv2.IMWRITE_JPEG_QUALITY), quality])
    return buf.tobytes() if ok else b""


def section(title):
    print(f"\n=== {title} ===")


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--image", default="/tmp/fitaura-test/tree.jpg")
    ap.add_argument("--runs", type=int, default=8)
    args = ap.parse_args(argv)

    img_path = Path(args.image)
    if not img_path.exists():
        print(f"нет картинки {img_path} — укажите --image")
        return 1
    base = cv2.imdecode(np.frombuffer(img_path.read_bytes(), np.uint8), cv2.IMREAD_COLOR)
    print(f"изображение: {img_path} {base.shape[1]}x{base.shape[0]}")

    # ---------- 1. скорость и согласие моделей ----------
    section("1. варианты модели: скорость и согласие точек")
    ref_norm = None
    results = {}
    for name, path in MODELS.items():
        if not path.exists():
            print(f"{name}: файла нет ({path.name})")
            continue
        mp, vision, lm = make_landmarker(path, "image")
        bgr = resize_h(base, 720)
        pts, world, _ = detect_image(mp, lm, bgr)   # прогрев
        times, norm = [], None
        for _ in range(args.runs):
            pts, world, dt = detect_image(mp, lm, bgr)
            times.append(dt)
            if pts and norm is None:
                norm, _ = body_units(pts, bgr.shape[1], bgr.shape[0])
        if norm is None:
            print(f"{name}: человек не найден")
            continue
        results[name] = {"ms": statistics.median(times),
                         "p95": sorted(times)[max(0, int(len(times) * 0.95) - 1)],
                         "norm": norm}
        if name == "heavy":
            ref_norm = norm
        print(f"{name:6s} медиана {statistics.median(times):6.1f} мс | p95 {sorted(times)[-1]:6.1f} мс")

    if ref_norm is not None:
        knees = [25, 26, 27, 28, 23, 24, 11, 12]
        for name, r in results.items():
            if name == "heavy":
                continue
            mean_all, max_all = agreement(r["norm"], ref_norm)
            mean_k, max_k = agreement(r["norm"], ref_norm, knees)
            print(f"  {name:6s} против heavy: всё тело {mean_all:.3f} / макс {max_all:.3f} торса"
                  f" | таз+колени+стопы {mean_k:.3f} / макс {max_k:.3f}")

    # ---------- 2. разрешение входа ----------
    section("2. разрешение кадра (модель full, IMAGE): цена и согласие")
    mp, vision, lm = make_landmarker(MODELS["full"], "image")
    det = {}
    for h in (240, 360, 480, 540, 720, 960, 1080):
        bgr = resize_h(base, h)
        times, pts = [], None
        for _ in range(max(4, args.runs // 2)):
            pts, _, dt = detect_image(mp, lm, bgr)
            times.append(dt)
        if pts:
            det[h] = (statistics.median(times), body_units(pts, bgr.shape[1], bgr.shape[0]),
                      len(jpeg_bytes(bgr, 65)) / 1024)
    ref_h = max(det)
    ref = det[ref_h][1][0]
    knees = [25, 26, 27, 28, 23, 24]
    for h in sorted(det):
        med, (norm, m), kb = det[h]
        mean_all, max_all = agreement(norm, ref)
        mean_k, _ = agreement(norm, ref, knees)
        tag = "  (эталон)" if h == ref_h else ""
        print(f"{h:5d}p: {med:6.1f} мс | jpeg q65 {kb:6.0f} КБ | vis_knees {m['vis_knees']:.2f}"
              f" | расхождение {mean_all:.3f}/{max_all:.3f} торса, ноги {mean_k:.3f}{tag}")

    section("2b. качество JPEG (480p), эталон q=95")
    bgr480 = resize_h(base, 480)
    ref95 = None
    for q in (95, 85, 65, 50, 35):
        raw = jpeg_bytes(bgr480, q)
        dec = cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_COLOR)
        pts, _, dt = detect_image(mp, lm, dec)
        if not pts:
            print(f"q{q}: человек не найден")
            continue
        norm, m = body_units(pts, dec.shape[1], dec.shape[0])
        if q == 95:
            ref95 = norm
            print(f"q{q:3d}: {len(raw)/1024:5.0f} КБ | эталон")
            continue
        mean_all, max_all = agreement(norm, ref95)
        print(f"q{q:3d}: {len(raw)/1024:5.0f} КБ | расхождение {mean_all:.3f}/{max_all:.3f} торса")

    section("2c. GPU-делегат")
    print("не проверяется автоматически: на этой машине (macOS x86) включение GPU-делегата")
    print("роняет процесс нативным abort, а не исключением — запускать только вручную")
    print("через BENCH_GPU=1, отдельным процессом.")

    # ---------- 3. IMAGE против VIDEO на «дрожащей» камере ----------
    section("3. IMAGE против VIDEO: устойчивость к тряске камеры")
    seq = []
    rng = np.random.default_rng(7)
    for i in range(30):
        ang = float(rng.uniform(-0.7, 0.7))
        tx, ty = float(rng.uniform(-0.012, 0.012)) * base.shape[1], float(rng.uniform(-0.012, 0.012)) * base.shape[0]
        sc = 1.0 + float(rng.uniform(-0.008, 0.008))
        M = cv2.getRotationMatrix2D((base.shape[1] / 2, base.shape[0] / 2), ang, sc)
        M[0, 2] += tx
        M[1, 2] += ty
        warped = cv2.warpAffine(base, M, (base.shape[1], base.shape[0]), borderMode=cv2.BORDER_REPLICATE)
        warped = resize_h(warped, 480)
        raw = jpeg_bytes(warped, 65)
        seq.append(cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_COLOR))

    def run_seq(mode):
        mp, vision, lm = make_landmarker(MODELS["full"], mode)
        norms, times = [], []
        for i, bgr in enumerate(seq):
            t0 = time.perf_counter()
            if mode == "image":
                res = lm.detect(to_mp_image(mp, bgr))
            else:
                res = lm.detect_for_video(to_mp_image(mp, bgr), i * 66)
            times.append((time.perf_counter() - t0) * 1000)
            if res.pose_landmarks:
                norms.append(body_units(res.pose_landmarks[0], bgr.shape[1], bgr.shape[0])[0])
            else:
                norms.append(None)
        # дрожание: среднее изменение точки между соседними кадрами (в торсах)
        diffs = []
        for a, b in zip(norms, norms[1:]):
            if a and b:
                diffs.append(agreement(a, b)[0])
        missed = sum(1 for n in norms if n is None)
        return statistics.median(times), (statistics.mean(diffs) if diffs else float("nan")), missed

    for mode in ("image", "video"):
        med, jit, missed = run_seq(mode)
        print(f"{mode:5s}: медиана {med:6.1f} мс | дрожание точек {jit:.4f} торса/кадр | пропусков {missed}/{len(seq)}")

    # ---------- 3b. дёрганье угла: 2D против 3D, с фильтром и без ----------
    section("3b. дёрганье угла колена на тряске: что даёт 3D и сглаживание")
    import statistics as st

    def knee_series(mode):
        mp2, vision2, lm2 = make_landmarker(MODELS["full"], mode)
        out_2d, out_3d, ts = [], [], []
        for i, bgr in enumerate(seq):
            if mode == "image":
                res = lm2.detect(to_mp_image(mp2, bgr))
            else:
                res = lm2.detect_for_video(to_mp_image(mp2, bgr), i * 66)
            if not res.pose_landmarks:
                out_2d.append(None); out_3d.append(None)
                continue
            lms = [[p.x, p.y, p.z, getattr(p, "visibility", 1.0)] for p in res.pose_landmarks[0]]
            m = server.compute_metrics(lms, bgr.shape[1], bgr.shape[0])
            out_2d.append(min(m["knee_l"], m["knee_r"]))
            world = [[p.x, p.y, p.z] for p in (res.pose_world_landmarks[0] if getattr(res, "pose_world_landmarks", None) else [])]
            a3 = server.compute_3d_angles(world) if world else None
            out_3d.append(min(a3["knee3d_l"], a3["knee3d_r"]) if a3 else None)
            ts.append(i * 66)
        return out_2d, out_3d, ts

    def d2_jitter(vals):
        v = [x for x in vals if x is not None]
        if len(v) < 3:
            return float("nan")
        return st.pstdev([v[i+2] - 2*v[i+1] + v[i] for i in range(len(v)-2)])

    def smooth(vals, ts):
        f = server.OneEuro()
        return [None if x is None else f(x, 1/15) for x in vals]

    rows = []
    for mode in ("image", "video"):
        a2, a3, tsv = knee_series(mode)
        rows.append((f"{mode} 2D", d2_jitter(a2), d2_jitter(smooth(a2, tsv))))
        rows.append((f"{mode} 3D", d2_jitter(a3), d2_jitter(smooth(a3, tsv))))
    print(f"{'вариант':<12}{'дёрганье':>12}{'+ One-Euro':>14}{'выигрыш':>10}")
    for name, raw, sm in rows:
        gain = (1 - sm / raw) * 100 if raw and raw == raw else float("nan")
        print(f"{name:<12}{raw:12.3f}{sm:14.3f}{gain:9.0f}%")

    # ---------- 4. world landmarks ----------
    section("4. world landmarks (3D в метрах)")
    mp, vision, lm = make_landmarker(MODELS["full"], "image")
    bgr = resize_h(base, 720)
    res = lm.detect(to_mp_image(mp, bgr))
    has_world = bool(getattr(res, "pose_world_landmarks", None))
    print(f"доступны: {has_world}")
    if has_world:
        w = res.pose_world_landmarks[0]
        pts = [(p.x, p.y, p.z) for p in w]
        knee = server.angle_deg(pts[23], pts[25], pts[27])
        knee2d = server.angle_deg(
            [(p.x, p.y) for p in res.pose_landmarks[0]][23],
            [(p.x, p.y) for p in res.pose_landmarks[0]][25],
            [(p.x, p.y) for p in res.pose_landmarks[0]][27])
        print(f"угол колена: 3D {knee:.1f}° | 2D {knee2d:.1f}° | разница {abs(knee-knee2d):.1f}°")

    # ---------- 5. GPU только вручную ----------
    import os as _os
    if _os.environ.get("BENCH_GPU"):
        section("5. GPU-делегат (вручную)")
        print("включение GPU-делегата на macOS x86 роняет процесс (abort trap 6) —")
        print("не используем; на Linux/Android делегат стоит проверить отдельно.")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
