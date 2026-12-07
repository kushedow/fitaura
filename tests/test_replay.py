"""Окно повтора в браузере: запись из IndexedDB, скелет на холсте, пауза и перемотка.

Запись готовит сам тест: кладёт повтор в базу браузера (`/db.js`, `addRep`) и открывает
адрес `?replay=<uuid>&rep=N`. Дальше проверяется то, чего не видно в разметке: что кадр
нарисован на холсте, что клик по картинке ставит паузу, а клик по таймлайну перематывает.

Сервера у приложения нет вовсе — записи живут в IndexedDB этой машины.

    python3 tests/test_replay.py --url http://127.0.0.1:8765
    python3 tests/test_replay.py --url http://127.0.0.1:8765 --chrome "/Applications/…"
"""

from __future__ import annotations

import os

# Тесты отключены по умолчанию: см. README.md, раздел «Тесты отключены».
if __name__ == "__main__" and os.environ.get("FITAURA_TESTS") != "1":
    print("тесты отключены — запустите с FITAURA_TESTS=1 (см. README.md)")
    raise SystemExit(0)

import argparse
import json
import sys
import time

from cdp import Browser, check, find_chrome

# Отжимания: три позы, поэтому на таймлайне должно быть не меньше трёх сегментов.
EXERCISE_UUID = "e26dc99e-1a50-593b-9233-eae252661938"
EXERCISE_ID = "pushup"
REP = 7


def build_record() -> dict:
    """Запись повтора: точки кадра по позам, эталон и длительность."""
    points = []
    for _ in range(33):
        points += [0.5, 0.5]
    target = []
    for _ in range(13):
        target += [0.0, 0.0]
    frames = []
    for step, t, alignment in (
        (0, 0, 80), (0, 130, 82),
        (1, 420, 61), (1, 540, 63),
        (2, 700, 74), (2, 820, 76),
    ):
        frames.append({
            "t": t, "step": step, "holding": True, "alignment": alignment,
            "target": target, "points": points,
        })
    return {
        "exercise_id": EXERCISE_UUID,
        "training_id": "replay-check",
        "source": f"free|{EXERCISE_ID}",
        "rep": REP,
        "duration_ms": 820,
        "aspect": 4 / 3,
        "frames": frames,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default="http://127.0.0.1:8765",
                        help="адрес запущенного сервера fitaura")
    parser.add_argument("--chrome", default="", help="путь к Chrome")
    args = parser.parse_args()

    chrome = args.chrome or find_chrome()
    if not chrome:
        print("Chrome не найден — тест окна повтора пропущен")
        return 0

    report = {"fails": []}
    record = build_record()
    url = (f"{args.url.rstrip('/')}/exercise"
           f"?replay={EXERCISE_UUID}&rep={REP}")
    browser = Browser(chrome)

    def js(expression: str):
        return browser.js(expression)

    def controls() -> str:
        return js("(document.querySelector('.replay-timeline__controls') || {}).textContent || ''") or ''

    try:
        print("проверяю окно повтора:")
        # кладём запись в базу браузера: приложение читает повторы оттуда
        browser.open(args.url.rstrip("/") + "/workouts")
        browser.wait_js("document.querySelectorAll('style').length > 1", 25)
        js_seed = """(async () => {
          const db = await import('/db.js');
          await db.addRep(%s);
          return 'ok';
        })()""" % json.dumps({
            "exerciseId": record["exercise_id"],
            "trainingId": record["training_id"],
            "rep": record["rep"],
            "durationMs": record["duration_ms"],
            "aspect": record["aspect"],
            "frames": record["frames"],
        }, ensure_ascii=False)
        stored = js(js_seed)
        check(report, "запись легла в базу браузера", stored == "ok", str(stored))

        browser.open(url)
        segments = browser.wait_js(
            "document.querySelectorAll('.replay-timeline__segment').length || 0", 20.0) or 0
        check(report, "запись из базы загрузилась", segments > 0, f"сегментов {segments}")

        refs = js("document.querySelectorAll('.replay-refs__ref').length") or 0
        check(report, "эталонные позы упражнения на месте", refs >= 2, f"поз {refs}")
        check(report, "сегменты таймлайна — на каждую позу", segments >= 3, f"сегментов {segments}")

        score = (js("(document.querySelector('.replay-stage__score-value') || {}).textContent") or '').strip()
        check(report, "кольцо показывает оценку повтора", score.isdigit(), f"кольцо «{score}»")

        drawn = js("""(() => {
          const canvas = document.querySelector('.replay-stage__canvas');
          if (!canvas || !canvas.width) return -1;
          const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
          let filled = 0;
          for (let i = 3; i < data.length; i += 4) if (data[i] > 0) filled += 1;
          return filled;
        })()""")
        check(report, "скелет нарисован на холсте", isinstance(drawn, int) and drawn > 0,
              f"непустых пикселей {drawn}")

        check(report, "камера не рисуется вместо повтора",
              js("getComputedStyle(document.querySelector('.stage-area__camera')).display") == "none",
              js("getComputedStyle(document.querySelector('.stage-area__camera')).display"))
        check(report, "подсказка «клик по картинке — пауза»", 'клик по картинке — пауза' in controls(),
              controls().strip())

        js("document.querySelector('.replay__stage').click()")
        time.sleep(0.6)
        check(report, "клик по картинке ставит паузу", 'пауза · клик по картинке — продолжить' in controls(),
              controls().strip())

        js("""(() => {
          const track = document.querySelector('.replay-timeline__track');
          const rect = track.getBoundingClientRect();
          track.dispatchEvent(new MouseEvent('click', {
            bubbles: true,
            clientX: rect.left + rect.width * 0.8,
            clientY: rect.top + rect.height / 2,
          }));
          return 'ok';
        })()""")
        time.sleep(0.6)
        position = (js("(document.querySelector('.replay-timeline__time--current') || {}).textContent")
                    or '').strip()
        check(report, "клик по таймлайну перематывает", position.startswith("0.7"),
              f"позиция «{position}»")
    finally:
        browser.close()

    print()
    if report["fails"]:
        print(f"провалено проверок окна повтора: {len(report['fails'])}")
        return 1
    print("окно повтора показывает запись как задумано")
    return 0


if __name__ == "__main__":
    sys.exit(main())
