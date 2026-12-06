"""Пути приложения в одном месте.

Здесь же — то, что раньше было разбросано по верху `server.py`: где лежат модели,
статика, каталог упражнений и база кадров. Модули `core/*` берут пути отсюда, поэтому
перенос файлов не приходится искать по всему коду.

Модель распознавания серверу не нужна: скелет считает браузер (MediaPipe в WebAssembly)
и берёт `.task` с CDN, а `MODELS_DIR` — запасная копия на случай, когда CDN недоступен.
"""

from __future__ import annotations

from pathlib import Path

APP_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = APP_DIR / "data"
STATIC_DIR = APP_DIR / "static"
MODELS_DIR = APP_DIR / "models"          # запасные копии моделей для браузера
EXERCISES_DIR = APP_DIR / "exercises"       # по файлу на упражнение (это исходники, не данные)
FIGURES_PATH = STATIC_DIR / "figures.json"
DB_PATH = DATA_DIR / "fitaura.db"
