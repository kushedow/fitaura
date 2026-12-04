"""Основные классы fitaura: движок позы, счётчик повторов, метрики, эталоны, сессии.

`server.py` остаётся тонким слоем HTTP: он собирает эти классы в обработчик запросов.
Модули пакета не зависят от `server`, поэтому их можно гонять в тестах и замерах
(`tests/test_logic.py`, `bench_pose.py`) без поднятия сервера.
"""

from __future__ import annotations

import sys
from pathlib import Path

# `voice_guidance` и `storage` живут в корне app/ — кладём его в путь, чтобы пакет
# работал независимо от того, из какого каталога его импортировали.
_APP_DIR = Path(__file__).resolve().parent.parent
if str(_APP_DIR) not in sys.path:
    sys.path.insert(0, str(_APP_DIR))
