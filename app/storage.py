#!/usr/bin/env python3
"""SQLite-хранилище кадров («shots») для fitaura.

Таблица shots — плоский журнал того, что камера увидела в каждом кадре:

    id           INTEGER  первичный ключ (внутренний, порядок вставки)
    exercise_id  TEXT     uuid упражнения (стабильный uuid5, см. data/exercises/)
    training_id  TEXT     uuid тренировки (одна сессия = одна тренировка)
    has_fullbody INTEGER  0/1 — видны и голова, и колени (тот же гейт, что на плашке)
    orientation  TEXT     frontal | angled | side | unknown
    dots         TEXT     JSON: {"keypoints":"mp33","basis":...,"origin_px":[...],
                                "scale_px":...,"points":[[x,y,vis], ... 33]}
    created_at   TEXT     ISO-8601 с часовым поясом, например 2026-12-03T02:15:00.123+04:00

Точки лежат в нормализованной системе координат тела (центр таза в нуле, масштаб — длина
торса), поэтому по записи можно восстановить пиксельные координаты:
`p_px = origin_px + scale_px * (x * u + y * v)`, где u/v — оси по линии таза.

CLI:

    python3 storage.py stats            # что лежит в базе
    python3 storage.py tail -n 5        # последние кадры
    python3 storage.py clear            # удалить все кадры
    python3 storage.py vacuum           # сжать файл
"""

from __future__ import annotations

import argparse
import json
import sqlite3
import threading
import uuid
from datetime import datetime
from pathlib import Path

SCHEMA_VERSION = 1

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS shots (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    exercise_id  TEXT    NOT NULL,
    training_id  TEXT    NOT NULL,
    has_fullbody INTEGER NOT NULL DEFAULT 0,
    orientation  TEXT    NOT NULL DEFAULT 'unknown',
    dots         TEXT    NOT NULL DEFAULT 'null',
    created_at   TEXT    NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_shots_training  ON shots (training_id, created_at);
CREATE INDEX IF NOT EXISTS idx_shots_exercise  ON shots (exercise_id, created_at);
CREATE INDEX IF NOT EXISTS idx_shots_created   ON shots (created_at);

-- Записи повторов: то, что клиент присылает, если включена галочка «сохранять на сервере».
-- frames — JSON-массив кадров {t, step, holding, alignment, target, points}.
CREATE TABLE IF NOT EXISTS reps (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    exercise_id TEXT    NOT NULL,
    training_id TEXT    NOT NULL,
    -- source — стабильный контекст из адреса («morning|0» или «free|squat»):
    -- по нему запись находится после перезагрузки, когда uuid сессии уже другой
    source      TEXT    NOT NULL DEFAULT '',
    rep         INTEGER NOT NULL,
    duration_ms INTEGER NOT NULL DEFAULT 0,
    aspect      REAL    NOT NULL DEFAULT 1.3333,
    frames      TEXT    NOT NULL,
    created_at  TEXT    NOT NULL,
    UNIQUE (exercise_id, training_id, rep)
);

CREATE INDEX IF NOT EXISTS idx_reps_lookup    ON reps (exercise_id, training_id, rep);
CREATE INDEX IF NOT EXISTS idx_reps_training  ON reps (training_id, created_at);
"""

# Стабильные uuid упражнений: uuid5(NAMESPACE, slug). Пересчитываются один раз при старте,
# чтобы сверять с тем, что написано в data/exercises/.
_UUID_NS = uuid.uuid5(uuid.NAMESPACE_URL, "fitaura.exercise")


def exercise_uuid(slug: str) -> str:
    """Стабильный uuid упражнения по его строковому id."""
    return str(uuid.uuid5(_UUID_NS, slug))


def now_iso() -> str:
    """Текущее время в ISO-8601 с часовым поясом (локальное, с оффсетом)."""
    return datetime.now().astimezone().isoformat(timespec="milliseconds")


def orientation_from_ratio(hip_ratio: float | None) -> str:
    """Ориентация тела к камере по отношению ширины таза к длине торса.

    Фронтально ~0.55-0.7, под 45° ~0.3-0.45, сбоку ~0.05-0.25.
    """
    if hip_ratio is None:
        return "unknown"
    if hip_ratio >= 0.45:
        return "frontal"
    if hip_ratio >= 0.30:
        return "angled"
    if hip_ratio > 0.0:
        return "side"
    return "unknown"


class Storage:
    """Тонкая обёртка над sqlite3: одна таблица, один писатель, WAL.

    Insert идёт по одному на кадр (15 раз в секунду), поэтому соединение одно и
    защищено блокировкой — так проще, чем пул соединений, и достаточно по скорости.
    """

    def __init__(self, path: str | Path = "data/fitaura.db", enabled: bool = True):
        self.enabled = enabled
        self.path = str(path)
        self.lock = threading.Lock()
        self._conn: sqlite3.Connection | None = None
        self.last_error: str | None = None
        if self.enabled:
            self._open()

    # --- соединение ---
    def _open(self) -> None:
        try:
            if self.path != ":memory:":
                Path(self.path).parent.mkdir(parents=True, exist_ok=True)
            conn = sqlite3.connect(self.path, check_same_thread=False, timeout=5.0)
            conn.row_factory = sqlite3.Row
            if self.path != ":memory:":
                conn.execute("PRAGMA journal_mode=WAL")
            conn.execute("PRAGMA synchronous=NORMAL")
            conn.executescript(SCHEMA_SQL)
            conn.execute(f"PRAGMA user_version={SCHEMA_VERSION}")
            conn.commit()
            self._conn = conn
            self.migrate()      # догоняем колонки, которых не было в старых базах
        except Exception as exc:  # noqa: BLE001 — база не должна валить всё приложение
            self.enabled = False
            self.last_error = f"{type(exc).__name__}: {exc}"

    def close(self) -> None:
        with self.lock:
            if self._conn is not None:
                self._conn.commit()
                self._conn.close()
                self._conn = None

    def migrate(self) -> None:
        """Догоняющие правки схемы: колонка source появилась позже таблицы reps."""
        if not self.enabled or self._conn is None:
            return
        with self.lock:
            try:
                cols = {row[1] for row in self._conn.execute("PRAGMA table_info(reps)")}
                if "source" not in cols:
                    self._conn.execute("ALTER TABLE reps ADD COLUMN source TEXT NOT NULL DEFAULT ''")
                    self._conn.commit()
                # индекс по новой колонке — только после того, как она есть
                self._conn.execute(
                    "CREATE INDEX IF NOT EXISTS idx_reps_source ON reps (exercise_id, source, rep)")
                self._conn.commit()
            except Exception as exc:  # noqa: BLE001
                self.last_error = f"{type(exc).__name__}: {exc}"

    # --- запись ---
    def add_shot(
        self,
        *,
        exercise_id: str,
        training_id: str,
        has_fullbody: bool,
        orientation: str,
        dots: dict | None,
        created_at: str | None = None,
    ) -> int | None:
        """Пишет один кадр. Возвращает id строки или None, если запись выключена/упала."""
        if not self.enabled or self._conn is None:
            return None
        payload = json.dumps(dots, ensure_ascii=False, separators=(",", ":")) if dots else "null"
        with self.lock:
            try:
                cur = self._conn.execute(
                    "INSERT INTO shots (exercise_id, training_id, has_fullbody, orientation,"
                    " dots, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                    (exercise_id, training_id, int(bool(has_fullbody)), orientation,
                     payload, created_at or now_iso()),
                )
                self._conn.commit()
                return int(cur.lastrowid)
            except Exception as exc:  # noqa: BLE001
                self.last_error = f"{type(exc).__name__}: {exc}"
                return None

    def add_rep(
        self,
        *,
        exercise_id: str,
        training_id: str,
        rep: int,
        frames: list,
        source: str = "",
        duration_ms: int = 0,
        aspect: float = 4 / 3,
        created_at: str | None = None,
    ) -> int | None:
        """Сохраняет запись одного повтора.

        Повторная отправка того же повтора (exercise_id, training_id, rep) не плодит
        дубли: строка обновляется — клиент может переслать запись после сбоя сети.
        """
        if not self.enabled or self._conn is None:
            return None
        payload = json.dumps(frames, ensure_ascii=False, separators=(",", ":"))
        with self.lock:
            try:
                self._conn.execute(
                    "INSERT INTO reps (exercise_id, training_id, source, rep, duration_ms,"
                    " aspect, frames, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
                    " ON CONFLICT(exercise_id, training_id, rep) DO UPDATE SET"
                    " source=excluded.source, duration_ms=excluded.duration_ms,"
                    " aspect=excluded.aspect, frames=excluded.frames,"
                    " created_at=excluded.created_at",
                    (exercise_id, training_id, source or "", int(rep), int(duration_ms),
                     float(aspect), payload, created_at or now_iso()),
                )
                self._conn.commit()
                row = self._conn.execute(
                    "SELECT id FROM reps WHERE exercise_id=? AND training_id=? AND rep=?",
                    (exercise_id, training_id, int(rep)),
                ).fetchone()
                return int(row[0]) if row else None
            except Exception as exc:  # noqa: BLE001
                self.last_error = f"{type(exc).__name__}: {exc}"
                return None

    def get_rep(self, exercise_id: str, training_id: str, rep: int) -> dict | None:
        """Читает запись повтора (или None)."""
        if not self.enabled or self._conn is None:
            return None
        with self.lock:
            row = self._conn.execute(
                "SELECT exercise_id, training_id, rep, duration_ms, aspect, frames, created_at"
                " FROM reps WHERE exercise_id=? AND training_id=? AND rep=?",
                (exercise_id, training_id, int(rep)),
            ).fetchone()
        if not row:
            return None
        item = dict(row)
        try:
            item["frames"] = json.loads(item["frames"])
        except json.JSONDecodeError:
            return None
        return item

    def get_rep_by_source(self, exercise_id: str, source: str, rep: int) -> dict | None:
        """Самая свежая запись для стабильного контекста из адреса.

        Так ссылка на повтор работает и после перезагрузки, когда uuid сессии
        (training_id) уже другой.
        """
        if not self.enabled or self._conn is None or not source:
            return None
        with self.lock:
            row = self._conn.execute(
                "SELECT exercise_id, training_id, rep, duration_ms, aspect, frames, created_at"
                " FROM reps WHERE exercise_id=? AND source=? AND rep=?"
                " ORDER BY id DESC LIMIT 1",
                (exercise_id, source, int(rep)),
            ).fetchone()
        if not row:
            return None
        item = dict(row)
        try:
            item["frames"] = json.loads(item["frames"])
        except json.JSONDecodeError:
            return None
        return item

    def reps(self, limit: int = 20, training_id: str | None = None) -> list[dict]:
        """Список повторов без кадров — для сводок."""
        if not self.enabled or self._conn is None:
            return []
        sql = ("SELECT id, exercise_id, training_id, rep, duration_ms, created_at,"
               " LENGTH(frames) AS bytes FROM reps")
        params: tuple = ()
        if training_id:
            sql += " WHERE training_id = ?"
            params = (training_id,)
        sql += " ORDER BY id DESC LIMIT ?"
        params += (int(limit),)
        with self.lock:
            rows = self._conn.execute(sql, params).fetchall()
        return [dict(row) for row in rows]

    # --- чтение ---
    def stats(self) -> dict:
        if not self.enabled or self._conn is None:
            return {"enabled": False, "error": self.last_error or "выключено"}
        with self.lock:
            shots = self._conn.execute("SELECT COUNT(*) FROM shots").fetchone()[0]
            trainings = self._conn.execute("SELECT COUNT(DISTINCT training_id) FROM shots").fetchone()[0]
            exercises = self._conn.execute("SELECT COUNT(DISTINCT exercise_id) FROM shots").fetchone()[0]
            full = self._conn.execute("SELECT COUNT(*) FROM shots WHERE has_fullbody=1").fetchone()[0]
            last = self._conn.execute("SELECT MAX(created_at) FROM shots").fetchone()[0]
            reps = self._conn.execute("SELECT COUNT(*) FROM reps").fetchone()[0]
            rep_bytes = self._conn.execute(
                "SELECT COALESCE(SUM(LENGTH(frames)), 0) FROM reps").fetchone()[0]
        size = 0
        if self.path != ":memory:" and Path(self.path).exists():
            size = Path(self.path).stat().st_size
        return {
            "enabled": True,
            "path": self.path,
            "shots": shots,
            "trainings": trainings,
            "exercises": exercises,
            "fullbody": full,
            "reps": reps,
            "reps_bytes": rep_bytes,
            "last_shot_at": last,
            "size_bytes": size,
        }

    def recent(self, limit: int = 10, training_id: str | None = None) -> list[dict]:
        if not self.enabled or self._conn is None:
            return []
        sql = "SELECT id, exercise_id, training_id, has_fullbody, orientation, created_at, dots" \
              " FROM shots"
        params: tuple = ()
        if training_id:
            sql += " WHERE training_id = ?"
            params = (training_id,)
        sql += " ORDER BY id DESC LIMIT ?"
        params += (int(limit),)
        with self.lock:
            rows = self._conn.execute(sql, params).fetchall()
        out = []
        for row in rows:
            item = dict(row)
            try:
                item["dots"] = json.loads(item["dots"]) if item["dots"] else None
            except json.JSONDecodeError:
                pass
            out.append(item)
        return out

    def clear(self) -> int:
        if not self.enabled or self._conn is None:
            return 0
        with self.lock:
            cur = self._conn.execute("DELETE FROM shots")
            self._conn.execute("DELETE FROM reps")
            self._conn.commit()
            return int(cur.rowcount or 0)

    def vacuum(self) -> None:
        if not self.enabled or self._conn is None:
            return
        with self.lock:
            self._conn.execute("VACUUM")
            self._conn.commit()


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="fitaura: журнал кадров в SQLite")
    ap.add_argument("--db", default="data/fitaura.db")
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("stats", help="сводка по базе")
    p_tail = sub.add_parser("tail", help="последние кадры")
    p_tail.add_argument("-n", type=int, default=5)
    p_tail.add_argument("--training", default=None, help="фильтр по training_id")
    sub.add_parser("clear", help="удалить все кадры")
    sub.add_parser("vacuum", help="сжать файл")

    args = ap.parse_args(argv)
    store = Storage(args.db)
    try:
        if not store.enabled:
            print(f"база недоступна: {store.last_error}")
            return 1
        if args.cmd == "stats":
            st = store.stats()
            print(f"файл:      {st['path']} ({st['size_bytes']} Б)")
            print(f"кадров:    {st['shots']}  (с полным телом: {st['fullbody']})")
            print(f"тренировок:{st['trainings']}")
            print(f"упражнений:{st['exercises']}")
            print(f"последний: {st['last_shot_at']}")
        elif args.cmd == "tail":
            rows = store.recent(args.n, args.training)
            if not rows:
                print("пусто")
            for r in rows:
                dots = r["dots"] or {}
                n = len(dots.get("points") or [])
                print(f"#{r['id']:6d} {r['created_at']}  {r['orientation']:8s} "
                      f"fullbody={r['has_fullbody']} точек={n} "
                      f"training={r['training_id'][:8]} exercise={r['exercise_id'][:8]}")
        elif args.cmd == "clear":
            print(f"удалено строк: {store.clear()}")
        elif args.cmd == "vacuum":
            store.vacuum()
            print("сжато")
        return 0
    finally:
        store.close()


if __name__ == "__main__":
    raise SystemExit(main())
