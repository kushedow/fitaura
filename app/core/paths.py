"""Пути приложения в одном месте.

Здесь же — то, что раньше было разбросано по верху `server.py`: где лежит модель,
статика, каталог упражнений и база кадров. Модули `core/*` берут пути отсюда, поэтому
перенос файлов не приходится искать по всему коду.
"""

from __future__ import annotations

from pathlib import Path

APP_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = APP_DIR / "data"
STATIC_DIR = APP_DIR / "static"
MODEL_PATH = APP_DIR / "models" / "pose_landmarker_full.task"
EXERCISES_DIR = APP_DIR / "exercises"       # по файлу на упражнение (это исходники, не данные)
FIGURES_PATH = STATIC_DIR / "figures.json"
DB_PATH = DATA_DIR / "fitaura.db"
