"""Движок позы: MediaPipe Pose Landmarker и декодирование кадра.

Держит одну модель на процесс (float16 `.task` из `models/`), умеет VIDEO-режим с
трекингом между кадрами и IMAGE-режим для замеров по отдельным фото.
"""

from __future__ import annotations

import hashlib
import threading
import time
import traceback
from pathlib import Path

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
