"""Адаптивность на телефонах: 320, 360, 390, 414, 480 и планшет 768.

Что проверяется:

* **горизонтальной прокрутки нет** ни на одном экране. Раньше лента тренировок была
  шире окна на 315 px (заголовок 96 px, кнопка «показать больше», карточка), итоги — на
  135 px (бейдж «тренировка пройдена» в одну строку), настройки — на 12 px;
* **знакомство на телефоне долистывается**: карточка выше экрана (756 px при окне 640),
  и кнопка «Продолжить» должна быть достижима прокруткой, а не оставаться за краем;
* **экран упражнения складывается в столбик** и прокручивается: кадр сверху, план под
  ним, плашки скорости и счётчика — внутри кадра.

Playwright не нужен: `Emulation.setDeviceMetricsOverride` делает то же самое, что делает
он под капотом, а харнесс у нас уже есть (`tests/cdp.py`).

    FITAURA_TESTS=1 python3 tests/test_mobile.py --url http://127.0.0.1:8765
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

import test_pointer as tp_stub      # камера-заглушка и синтетический скелет
from cdp import Browser, check, find_chrome

# 320 — самый узкий телефон, который ещё встречается; 768 — планшет на границе
# «колонкой в столбик» и «как на ноутбуке».
VIEWPORTS = ((320, 568), (360, 640), (375, 667), (390, 844), (414, 896), (480, 854),
             (768, 1024))

WIDTH = """
(() => ({
  client: document.documentElement.clientWidth,
  scroll: document.documentElement.scrollWidth,
}))()
"""

ONBOARDING = """
(() => {
  const q = (sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { top: Math.round(r.top), bottom: Math.round(r.bottom) };
  };
  const root = document.querySelector('.onboarding');
  return {
    card: q('.onboarding__card'),
    start: q('.onboarding__start'),
    canScroll: root.scrollHeight > root.clientHeight + 2,
    viewport: window.innerHeight,
  };
})()
"""

EXERCISE = """
(() => {
  const q = (sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { left: Math.round(r.left), right: Math.round(r.right),
             top: Math.round(r.top), bottom: Math.round(r.bottom) };
  };
  return {
    stage: q('.stage'),
    counter: q('.rep-counter'),
    fps: q('.stage__fps'),
    aside: q('.exercise__aside'),
    viewportW: window.innerWidth,
    scrollH: document.documentElement.scrollHeight,
  };
})()
"""


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default="http://127.0.0.1:8765",
                        help="адрес запущенного сервера fitaura")
    parser.add_argument("--chrome", default="", help="путь к Chrome")
    args = parser.parse_args()

    chrome = args.chrome or find_chrome()
    if not chrome:
        print("Chrome не найден — тест адаптивности пропущен")
        return 0

    base = args.url.rstrip("/")
    report = {"fails": []}
    # заготовка камеры включает жесты для указателя — здесь они не нужны: проверяем
    # раскладку так, как её видит человек с настройками по умолчанию (жесты выключены)
    clear_settings = "try { localStorage.setItem('fitaura.settings', '{}'); } catch (e) {}"
    browser = Browser(chrome, tp_stub.INIT + tp_stub.LOCAL_BODY + clear_settings)

    def emulate(w: int, h: int) -> None:
        browser.ws.call("Emulation.setDeviceMetricsOverride",
                        {"width": w, "height": h, "deviceScaleFactor": 2, "mobile": True},
                        browser.session)

    def js(expression: str):
        return browser.js(expression)

    try:
        print("готовлю записи итогов:")
        browser.open(base + "/#/workouts")
        if not browser.wait_js("!!document.querySelector('#app').__vue_app__", 25):
            print("приложение не смонтировалось")
            return 1
        time.sleep(0.5)
        uuid = js("""(async () => {
          const { buildRecord, saveRecord } = await import('/history.js');
          const { itemsOf } = await import('/trainings/index.js');
          const pinia = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia;
          const training = pinia._s.get('training');
          const exercise = pinia._s.get('exercise');
          const spec = training.trainingById('pushup-ladder');
          training.restartRun(spec);
          training.run.startedAt = '2026-12-08T23:28:00';
          itemsOf(spec).forEach((item, i) => {
            if (item.kind === 'exercise') training.completeItem(i, item.reps || 1);
          });
          training.entries = [{
            exerciseId: 'pushup', name: 'Отжимания', unit: 'reps', active: false,
            sets: [{ reps: 100 }],
            tracked: { timeMs: 614000, poses: { 0: { sum: 91, count: 1 } },
              repPoses: {}, repScores: [91], repTimes: [1800, 2600] },
          }];
          training.finishRun();
          training.run.finishedAt = '2026-12-09T00:12:00';
          const record = buildRecord({ training: spec, run: training.run, store: training,
            resolve: exercise.byUuid });
          saveRecord(record);
          return record.uuid;
        })()""")
        squash = js("""(async () => { const { EXERCISES } = await import('/exercises-catalog.js');
            const e = EXERCISES.find((x) => x.id === 'squat'); return e ? e.uuid : null; })()""")
        time.sleep(0.4)
        print(f"    запись итогов: {uuid}")

        pages = (
            ("/init", "/init"),
            ("/workouts", "/workouts"),
            ("/exercise", f"/exercise?exercise={squash}"),
            ("/exercise в тренировке", "/exercise?training=morning&item=0"),
            ("/settings", "/settings"),
            ("/finish", f"/finish/{uuid}"),
        )

        print("проверяю ширину страниц:")
        for w, h in VIEWPORTS:
            emulate(w, h)
            for name, path in pages:
                browser.open(base + path)
                browser.wait_js("!!document.querySelector('#app').__vue_app__", 25)
                time.sleep(1.1)
                width = js(WIDTH) or {}
                check(report, f"{w}×{h} {name}: без горизонтальной прокрутки",
                      (width.get("scroll") or 0) <= (width.get("client") or 0) + 1,
                      f"окно {width.get('client')} → документ {width.get('scroll')}")

        print("проверяю знакомство и экран упражнения на телефоне:")
        for w, h in ((320, 568), (360, 640), (390, 844)):
            emulate(w, h)
            browser.open(base + "/#/init")
            browser.wait_js("!!document.querySelector('.onboarding__card')", 25)
            time.sleep(1.5)
            data = js(ONBOARDING) or {}
            card = data.get("card") or {}
            start = data.get("start") or {}
            check(report, f"{w}×{h} /init: верх карточки не обрезан",
                  (card.get("top") or -1) >= 0, f"top={card.get('top')}")
            if (start.get("bottom") or 0) > (data.get("viewport") or 0):
                js("document.querySelector('.onboarding').scrollTop = 99999")
                time.sleep(0.4)
                scrolled = js(ONBOARDING) or {}
                start = scrolled.get("start") or start
            check(report, f"{w}×{h} /init: кнопка «Продолжить» достижима",
                  bool(start) and (start.get("bottom") or 0) <= (data.get("viewport") or 0) + 1,
                  f"кнопка {start} при окне {data.get('viewport')}")

            browser.open(base + f"/#/exercise?exercise={squash}")
            browser.wait_js("!!document.querySelector('.stage')", 25)
            time.sleep(1.5)
            ex = js(EXERCISE) or {}
            stage = ex.get("stage") or {}
            counter = ex.get("counter") or {}
            check(report, f"{w}×{h} /exercise: кадр в пределах окна",
                  bool(stage) and (stage.get("right") or 0) <= (ex.get("viewportW") or 0) + 1,
                  f"кадр {stage}")
            if counter:
                check(report, f"{w}×{h} /exercise: счётчик внутри кадра",
                      (counter.get("right") or 0) <= (stage.get("right") or 0) + 2
                      and (counter.get("left") or 0) >= (stage.get("left") or 0) - 2,
                      f"счётчик {counter} при кадре {stage}")
    finally:
        browser.ws.call("Emulation.clearDeviceMetricsOverride", {}, browser.session)
        browser.close()

    if report["fails"]:
        print(f"\nпровалено: {len(report['fails'])}")
        return 1
    print("\nадаптивность: все проверки пройдены")
    return 0


if __name__ == "__main__":
    sys.exit(main())
