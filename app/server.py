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
    GET  /api/exercises        каталог упражнений (app/exercises/*.json)
    POST /api/frame            {session_id, exercise_id, image} -> скелет + счётчики
    POST /api/reset            {session_id, exercise_id}        -> обнулить счёт
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import shutil
import subprocess
import sys
import threading
import time
import uuid
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import storage as shots_db

# mediapipe тянет matplotlib и строит кэш шрифтов; без своего каталога это ~50 с при
# каждом старте и падение, если $HOME недоступен. Задаём до импорта mediapipe.
_CACHE = Path(__file__).resolve().parent / ".cache"
for sub in ("matplotlib", "mediapipe"):
    ( _CACHE / sub ).mkdir(parents=True, exist_ok=True)
os.environ.setdefault("MPLCONFIGDIR", str(_CACHE / "matplotlib"))
os.environ.setdefault("GLOG_minloglevel", "2")
os.environ.setdefault("TF_CPP_MIN_LOG_LEVEL", "2")

# Основные классы живут в пакете core/; здесь только сборка HTTP-слоя.
# Имена импортируются в модуль, поэтому `server.PoseSequenceCounter` и прочее
# по-прежнему работают — на них опираются тесты и tools/bench_pose.py.
from core.counter import COUNTERS, PoseSequenceCounter           # noqa: E402
from core.geometry import angle_deg, clamp, dist, mid, unit_vec  # noqa: E402
from core.metrics import (                                       # noqa: E402
    ARM_METRICS, DEFAULT_RECOGNITION, DEFAULT_SPAN, HAND_METRICS, HAND_MIN_VIS,
    HEAD_POINTS, HIP_LINE_MIN_RATIO, KEY_POINTS, METRIC_SPANS, MIN_VIS, NOSE,
    OPTIONAL_METRICS, PART_LABELS, RECOGNITION_PARTS, TOE_METRICS, TOE_MIN_VIS,
    body_visibility, compute_3d_angles, compute_metrics, missing_parts_message,
    recognition_state, required_parts,
)
from core.voice import visibility_line                            # noqa: E402
from core.paths import (                                         # noqa: E402
    APP_DIR, DATA_DIR, DB_PATH, EXERCISES_DIR, FIGURES_PATH, MODELS_DIR, STATIC_DIR,
)
from core.poses import (                                         # noqa: E402
    TARGET_JOINTS, compare_with_target, figure_target, load_figures, user_joints,
)
from core.session import MAX_SESSIONS, SESSIONS, Session, get_session  # noqa: E402
from core.smoothing import MetricSmoother, OneEuro, SMOOTHED_KEYS      # noqa: E402

MAX_BODY = 8 * 1024 * 1024
MAX_SPEECH_CHARS = 400       # длиннее фразы не бывает: подсказки короткие
MAX_REPLAY_FRAMES = 200      # кадров в одной записи повтора
DEFAULT_INFER_FPS = 12
MAX_INFER_FPS = 30

EXERCISES: dict[str, dict] = {}
DB: "shots_db.Storage | None" = None


def ru_voice():
    """Русский голос системы для `say` (macOS).

    Браузерный синтез речи живёт по своим правилам и на некоторых сборках Chrome
    молчит: колокольчик слышно, голоса нет. Поэтому фразы умеет озвучивать сервер —
    тем же системным голосом, что и `say` в терминале. Голос ищем один раз и
    запоминаем: `say -v '?'` отвечает мгновенно, но дёргать его на каждую фразу незачем.
    """
    global _RU_VOICE
    if _RU_VOICE is not None:
        return _RU_VOICE
    _RU_VOICE = ""
    if not shutil.which("say"):
        return _RU_VOICE
    try:
        out = subprocess.run(["say", "-v", "?"], capture_output=True, text=True, timeout=10)
    except (OSError, subprocess.SubprocessError):
        return _RU_VOICE
    for line in (out.stdout or "").splitlines():
        # строки вида «Milena              ru_RU    # Здравствуйте!…»: берём имя
        # целиком (оно бывает из двух слов) — всё, что стоит до кода локали
        idx = line.find("ru_")
        if idx > 0 and line[idx:idx + 3] == "ru_":
            _RU_VOICE = line[:idx].strip()
            break
    return _RU_VOICE


_RU_VOICE = None
_SPEECH_CACHE: dict[str, bytes] = {}
_SPEECH_LOCK = threading.Lock()
SPEECH_DIR = DATA_DIR / "speech"


def speech_wav(text: str) -> bytes | None:
    """Синтезировать фразу в WAV (`say` + `--data-format`), с кэшем на диске.

    Возвращает `None`, если синтезировать нечем (не macOS, нет голоса) — тогда клиент
    сам откатится на браузерный синтез речи.
    """
    voice = ru_voice()
    if not voice:
        return None
    key = hashlib.sha1(f"{voice}\x00{text}".encode("utf-8")).hexdigest()[:20]
    with _SPEECH_LOCK:
        cached = _SPEECH_CACHE.get(key)
    if cached:
        return cached
    SPEECH_DIR.mkdir(parents=True, exist_ok=True)
    target = SPEECH_DIR / f"{key}.wav"
    if target.is_file() and target.stat().st_size > 44:
        data = target.read_bytes()
        with _SPEECH_LOCK:
            _SPEECH_CACHE[key] = data
        return data
    try:
        tmp = SPEECH_DIR / f".tmp-{key}.wav"
        subprocess.run(
            ["say", "-v", voice, "--data-format=LEI16@22050", "-o", str(tmp), text],
            check=True, capture_output=True, timeout=30,
        )
        data = tmp.read_bytes()
        tmp.replace(target)
    except (OSError, subprocess.SubprocessError):
        return None
    if not data.startswith(b"RIFF"):
        return None
    with _SPEECH_LOCK:
        if len(_SPEECH_CACHE) > 400:          # кэш в памяти не растёт без предела
            _SPEECH_CACHE.clear()
        _SPEECH_CACHE[key] = data
    return data


def load_exercises(folder=None):
    """Каталог упражнений: по файлу на упражнение в `exercises/`.

    Каждый файл — одно упражнение целиком: `id`, `uuid`, позы с порогами, голос,
    частота инференса. Два служебных поля читает только загрузчик: `order` задаёт
    порядок в каталоге (он же порядок списка в клиенте), `schema` — версию формата.
    В сами спеки они не попадают, поэтому клиент получает ровно те же данные, что
    и раньше.

    Частоту отправки кадров приводим к разумной: 0 — «как можно чаще», выше
    `MAX_INFER_FPS` смысла нет. Дубли `id` и `uuid` — ошибка: uuid попадает в базу
    кадров и в ссылки на повторы, повтор его ломает.
    """
    root = Path(folder or EXERCISES_DIR)
    if not root.is_dir():
        raise FileNotFoundError(f"нет папки с упражнениями: {root}")

    found = []
    for path in sorted(root.glob("*.json")):
        try:
            spec = json.loads(path.read_text(encoding="utf-8"))
        except json.JSONDecodeError as exc:
            raise ValueError(f"{path.name}: не разобрать JSON ({exc})") from exc
        spec.pop("schema", None)
        order = spec.pop("order", None)
        for field in ("id", "uuid"):
            if not spec.get(field):
                raise ValueError(f"{path.name}: нет поля {field}")
        fps = spec.get("infer_fps", DEFAULT_INFER_FPS)
        if not isinstance(fps, (int, float)) or fps < 0:
            fps = DEFAULT_INFER_FPS
        spec["infer_fps"] = min(MAX_INFER_FPS, int(fps))
        # без `order` упражнение встаёт в конец каталога (по имени файла), а не в начало:
        # так забытое поле не переставляет весь список
        position = float(order) if isinstance(order, (int, float)) else float("inf")
        found.append((position, path.name, spec))

    found.sort(key=lambda item: (item[0], item[1]))
    catalog: dict[str, dict] = {}
    owners: dict[str, str] = {}
    for _, name, spec in found:
        if spec["id"] in catalog:
            raise ValueError(f"{name}: повторяется id {spec['id']}")
        if spec["uuid"] in owners:
            raise ValueError(f"{name}: uuid {spec['uuid']} уже занят ({owners[spec['uuid']]})")
        owners[spec["uuid"]] = spec["id"]
        catalog[spec["id"]] = spec
    return catalog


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

    def _model(self):
        """Отдать модель распознавания браузеру: `/models/<файл>.task`.

        Запасная копия для MediaPipe в браузере: основную модель клиент берёт с CDN, а сюда
        приходит, только если CDN недоступен (сеть закрыта, офлайн). Модели лежат вне статики,
        поэтому отдаём их отдельным маршрутом, а имя файла проверяем: только `.task` и без
        разделителей пути.
        """
        name = self.path.split("?", 1)[0][len("/models/"):]
        if "/" in name or "\\" in name or not name.endswith(".task") or name.startswith("."):
            return self._json({"error": "not found"}, 404)
        path = MODELS_DIR / name
        if not path.is_file():
            return self._json({"error": "not found"}, 404)
        body = path.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", "application/octet-stream")
        self.send_header("Content-Length", str(len(body)))
        # модель неизменна: пусть браузер держит её у себя
        self.send_header("Cache-Control", "public, max-age=604800, immutable")
        self.end_headers()
        self.wfile.write(body)
        return True

    # --- routes
    def do_GET(self):
        if self.path.startswith("/models/"):
            if self._model():
                return
        if self.path.startswith("/api/health"):
            # Модели на сервере нет: скелет считает браузер (MediaPipe + CDN),
            # сервер отвечает за метрики, счётчики и журнал.
            return self._json({
                "ready": True,
                "recognition": "browser",
                "smoothing": "one_euro",
                "db": DB.stats() if DB is not None else {"enabled": False},
                "python": sys.version.split()[0],
                "exercises": list(EXERCISES.keys()),
            })
        if self.path.split("?", 1)[0] == "/api/speech":
            from urllib.parse import parse_qs, urlparse

            q = parse_qs(urlparse(self.path).query)
            text = (q.get("text") or [""])[0].strip()[:MAX_SPEECH_CHARS]
            if not text:
                return self._json({"error": "нужен текст фразы"}, 400)
            data = speech_wav(text)
            if not data:
                # не macOS или нет русского голоса: клиент скажет браузером
                return self._json({"error": "синтез речи на сервере недоступен"}, 503)
            self.send_response(200)
            self.send_header("Content-Type", "audio/wav")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(data)
            return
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
        if self._old_vue_prefix():
            return
        if self._spa():
            return
        return super().do_GET()

    def _old_vue_prefix(self):
        """Старые адреса `/vue/…` ведут на корень: клиент переехал, ссылки — нет.

        Без этого закладка на `/vue/workouts` открыла бы пустую страницу: файлов там
        больше нет, а SPA-фолбэк отдал бы приложение с чужим путём в адресе.
        """
        path = self.path.split("?", 1)[0].split("#", 1)[0]
        if path.rstrip("/") != "/vue" and not path.startswith("/vue/"):
            return False
        target = path[len("/vue"):] or "/"
        query = self.path[len(path):]
        self.send_response(301)
        self.send_header("Location", target + query)
        self.send_header("Content-Length", "0")
        self.end_headers()
        return True

    def _spa(self):
        """Клиент живёт в корне: файлы из `static/vue`, всё остальное — точка входа.

        Адреса роутера (`/init/loading`, `/workouts/morning`) — обычные пути, файлов за
        ними нет. Поэтому: если файл нашёлся в `static/` или `static/vue/` — отдаём его,
        а если нет и это не похоже на файл (нет расширения) — отдаём `index.html`, и
        приложение само разберётся с адресом. Для путей с расширением — честный 404:
        иначе опечатка в имени модуля вернула бы HTML вместо скрипта.
        """
        path = self.path.split("?", 1)[0].split("#", 1)[0]
        rel = path.lstrip("/")
        if not rel:
            return self._index_page()
        direct = STATIC_DIR / rel
        if direct.is_file():
            return False                       # обычная статика: отдаст super().do_GET()
        client = STATIC_DIR / "vue" / rel
        if client.is_file():
            # файл клиента лежит в static/vue, а адрес у него корневой: подменяем путь
            # на время отдачи, чтобы статический обработчик взял нужный файл и тип
            query = self.path[len(path):]
            self.path = "/vue/" + rel + query
            return False
        if Path(rel).suffix:
            return False                       # файла нет — пусть будет 404
        return self._index_page()

    def _index_page(self):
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
        """Кадр от клиента: только точки скелета, распознавание уже сделано в браузере.

        Сервер считает по точкам метрики, ракурс, счётчики повторов и ведёт журнал —
        то, ради чего нужен Python. Сама модель (MediaPipe) живёт в браузере, поэтому
        сюда не приходит ни одно изображение: только `landmarks` (33×[x, y, z, vis]),
        `world` (33×[x, y, z] в метрах, для 3D-углов) и размер кадра.
        """
        exercise_id = payload.get("exercise_id")
        spec = EXERCISES.get(exercise_id)
        if not spec:
            return self._json({"error": f"неизвестное упражнение: {exercise_id}"}, 400)

        started = time.perf_counter()
        lms, world, w, h, problem = _read_landmarks(payload)
        if problem:
            return self._json({"error": problem}, 400)

        session = get_session(payload.get("session_id", "default"))
        client_t = payload.get("t")
        mode = "browser"
        ms = (time.perf_counter() - started) * 1000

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
                        session.counter.state(None, {
                            "code": "no_person",
                            "msg": "Не вижу человека в кадре",
                            "say": visibility_line(),
                        }),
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
                warn = {
                    "code": "not_recognized",
                    "msg": missing_parts_message(parts, required),
                    "say": visibility_line(),
                }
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


def _read_landmarks(payload):
    """Точки скелета из запроса → (landmarks, world, w, h, ошибка).

    Проверяем форму, а не доверяем: 33 точки по четыре числа, координаты числа.
    `landmarks = null` — штатный случай «человека не видно».
    """
    raw = payload.get("landmarks")
    if raw is None:
        landmarks = None
    elif not isinstance(raw, list) or len(raw) != 33:
        return None, None, 0, 0, "landmarks: ожидался список из 33 точек"
    else:
        landmarks = []
        for point in raw:
            if not isinstance(point, (list, tuple)) or not 3 <= len(point) <= 4:
                return None, None, 0, 0, "landmarks: точка — это [x, y, z, vis]"
            try:
                x, y, z = float(point[0]), float(point[1]), float(point[2])
                vis = float(point[3]) if len(point) > 3 else 1.0
            except (TypeError, ValueError):
                return None, None, 0, 0, "landmarks: координаты должны быть числами"
            landmarks.append([x, y, z, vis])

    raw_world = payload.get("world")
    world = None
    if isinstance(raw_world, list) and len(raw_world) == 33:
        try:
            world = [[float(p[0]), float(p[1]), float(p[2])] for p in raw_world]
        except (TypeError, ValueError, IndexError):
            world = None

    try:
        w = int(payload.get("width") or 0)
        h = int(payload.get("height") or 0)
    except (TypeError, ValueError):
        w = h = 0
    if w <= 0 or h <= 0:
        w, h = 640, 480          # метрики в пикселях: без размера кадра берём 4:3
    return landmarks, world, w, h, ""


def main(argv=None):
    global EXERCISES, DB
    ap = argparse.ArgumentParser(description="fitaura demo server")
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--db", default=str(DB_PATH), help="файл SQLite для журнала кадров")
    ap.add_argument("--no-db", action="store_true", help="не писать кадры в базу")
    args = ap.parse_args(argv)

    EXERCISES = load_exercises()
    DB = shots_db.Storage(args.db, enabled=not args.no_db)

    httpd = ThreadingHTTPServer((args.host, args.port), Handler)
    httpd.daemon_threads = True
    url = f"http://{args.host}:{args.port}/"
    print(f"fitaura demo: {url}")
    print("  распознавание: в браузере (MediaPipe), сюда приходят только точки скелета")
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
