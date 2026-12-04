"""Сессии клиентов: счётчик упражнения, трекер позы и фильтры метрик.

Сессий не больше `MAX_SESSIONS`: каждая держит свой MediaPipe-трекер, а он живёт
только между соседними кадрами одного человека.
"""

from __future__ import annotations

import threading
import time

from .smoothing import MetricSmoother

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


