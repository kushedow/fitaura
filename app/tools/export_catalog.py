"""Собрать каталог упражнений в клиент: `exercises/*.json` → `static/vue/exercises-catalog.js`.

Сервер больше не единственный источник: приложение работает и без него, поэтому спеки
упражнений (пороги, позы, веса мышц, подсказки) лежат в клиенте готовым модулем. Файл
генерируется — правят `exercises/*.json`, а не его.

    cd app && .venv/bin/python tools/export_catalog.py
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

APP_DIR = Path(__file__).resolve().parent.parent
OUT = APP_DIR / "static" / "vue" / "exercises-catalog.js"

HEADER = """/* Каталог упражнений для клиента: спеки `exercises/*.json` одним модулем.

   ФАЙЛ СГЕНЕРИРОВАН — не править руками: меняйте `exercises/*.json` и запускайте
   `cd app && .venv/bin/python tools/export_catalog.py`. Актуальность проверяет
   `tests/test_logic.py` («каталог для клиента не отстал»).

   Зачем: приложение работает и без сервера, а пороги, позы и веса мышц нужны ему
   всегда. Раньше их присылал `/api/exercises`. */

export const EXERCISES = ["""


def main() -> int:
    specs = []
    for path in sorted((APP_DIR / "exercises").glob("*.json")):
        spec = json.loads(path.read_text("utf-8"))
        specs.append(spec)
    specs.sort(key=lambda s: (s.get("order", 999), s.get("id", "")))

    body = ",\n".join("  " + json.dumps(spec, ensure_ascii=False, sort_keys=False)
                      for spec in specs)
    text = f"{HEADER}\n{body},\n];\n"
    OUT.write_text(text, "utf-8")
    print(f"{OUT.relative_to(APP_DIR)}: {len(specs)} упражнений, {len(text)} байт")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
