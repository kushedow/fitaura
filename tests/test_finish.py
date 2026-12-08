"""Экран итогов завершённой тренировки: вечная ссылка, даты, «× 100», прошлые тренировки.

Что проверяется и почему именно в браузере:

* **ссылка вечная** — адрес `/finish/<uuid>` открывается и после того, как текущим
  прогоном стала другая тренировка. Раньше итоги собирались из живого стора и открывались
  только для последнего прогона;
* **камера выключена** — на итогах считать нечего, индикатор устройства не должен гореть;
* **даты** — день начала, дата и время начала и конца;
* **«× 100»** вместо «100 повторов» — в строке упражнения;
* **прошлые тренировки** — карточки под кнопкой «К тренировкам», переход по каждой;
* **подложка как на /init** — фон страницы и карточка-шейп.

Записи истории создаются теми же функциями, что и в приложении (`history.js`): экран
читает снимок из хранилища, поэтому проверять надо его отрисовку, а не сбор данных
(сбор проверяет `tests/test_vue.mjs`).

    python3 tests/test_finish.py --url http://127.0.0.1:8765
"""

from __future__ import annotations

import os

# Тесты отключены по умолчанию: см. README.md, раздел «Тесты отключены».
if __name__ == "__main__" and os.environ.get("FITAURA_TESTS") != "1":
    print("тесты отключены — запустите с FITAURA_TESTS=1 (см. README.md)")
    raise SystemExit(0)

import argparse
import json
import re
import sys
import time

from cdp import Browser, check, find_chrome, wait_for
import test_pointer as tp_stub      # заготовка камеры и скелета (как в test_pointer)

# Снимок итогов строится в странице: две тренировки с разными числами, чтобы строки
# и карточки прошлых тренировок было видно по тексту.
MAKE_RECORD = """
async ({ id, reps, mood, minutes }) => {
  const { buildRecord, saveRecord } = await import('/history.js');
  const { itemsOf } = await import('/trainings/index.js');
  const pinia = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia;
  const training = pinia._s.get('training');
  const exercise = pinia._s.get('exercise');
  const spec = training.trainingById(id);
  training.restartRun(spec);
  const run = training.run;
  run.startedAt = new Date(Date.now() - minutes * 60 * 1000).toISOString();
  itemsOf(spec).forEach((item, i) => {
    if (item.kind === 'exercise') training.completeItem(i, item.reps || 1);
  });
  training.entries = [{
    exerciseId: 'pushup', name: 'Отжимания', unit: 'reps', active: false,
    sets: [{ reps }],
    tracked: { timeMs: 614000, poses: { 0: { sum: mood, count: 1 } },
      repPoses: {}, repScores: [mood], repTimes: [1800, 2600] },
  }];
  training.finishRun();
  const record = buildRecord({ training: spec, run: training.run, store: training,
    resolve: exercise.byUuid });
  saveRecord(record);
  return { uuid: record.uuid, id: record.id, title: record.title };
}
"""

CAMERA = """
(() => {
  const pinia = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia;
  const camera = pinia._s.get('camera');
  const exercise = pinia._s.get('exercise');
  return { active: Boolean(camera.active), stream: Boolean(camera.stream),
           running: Boolean(exercise.running), error: camera.error || '' };
})()
"""

TEXT = """
(() => ({
  title: (document.querySelector('.finish__title') || {}).textContent?.trim() || '',
  date: (document.querySelector('.finish__date') || {}).textContent?.replace(/\\s+/g, ' ').trim() || '',
  rows: [...document.querySelectorAll('.finish__row-name')]
    .map((el) => el.textContent.replace(/\\s+/g, ' ').trim()),
  button: (document.querySelector('.finish__to-list') || {}).textContent?.trim() || '',
  others: [...document.querySelectorAll('.finish__more-card')]
    .map((el) => el.textContent.replace(/\\s+/g, ' ').trim()),
  backdrop: Boolean(document.querySelector('.finish.page-backdrop')),
  shape: Boolean(document.querySelector('.finish .card-shape__path')),
}))()
"""


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default="http://127.0.0.1:8765",
                        help="адрес запущенного сервера fitaura")
    parser.add_argument("--chrome", default="", help="путь к Chrome")
    args = parser.parse_args()

    chrome = args.chrome or find_chrome()
    if not chrome:
        print("Chrome не найден — тест итогов пропущен")
        return 0

    base = args.url.rstrip("/")
    report = {"fails": []}
    # камера подменена потоком с холста: проверяем, что итоги её гасят, а не то,
    # что в headless нет устройства
    browser = Browser(chrome, tp_stub.INIT + tp_stub.LOCAL_BODY)

    def js(expression: str):
        return browser.js(expression)

    def make(**kwargs):
        return js(f"({MAKE_RECORD})({json.dumps(kwargs)})")

    def open_finish(uuid: str) -> None:
        js(f"location.href = '/#/finish/' + {json.dumps(str(uuid))}")
        if not browser.wait_js("!!document.querySelector('.finish__title')", 25):
            raise SystemExit("экран итогов не открылся")

    try:
        print("готовлю записи итогов:")
        browser.open(base + "/#/workouts")
        if not browser.wait_js("!!document.querySelector('#app').__vue_app__", 25):
            print("приложение не смонтировалось")
            return 1
        time.sleep(0.6)
        # чистое хранилище: прошлые прогоны не должны влиять на список карточек
        js("localStorage.removeItem('fitaura.history')")
        first = make(id="pushup-ladder", reps=100, mood=91, minutes=23)
        second = make(id="morning", reps=12, mood=84, minutes=41)
        print(f"    записи: {first} и {second}")

        open_finish(first["uuid"])
        text = js(TEXT) or {}
        print("итоги первой тренировки:")
        check(report, "адрес итогов привязан к uuid тренировки",
              first["uuid"] in (js("location.hash.replace('#', '')") or ""), js("location.hash.replace('#', '')"))
        check(report, "название тренировки на месте", text.get("title") == first["title"],
              str(text.get("title")))
        # одна строка: «9 декабря 00:05 – 00:28» (день у начала, время у обоих концов)
        date_line = text.get("date") or ""
        check(report, "дата и время одной строкой «8 декабря 23:28 – 00:12»",
              bool(re.search(r"^\d{1,2} [а-я]+ \d{2}:\d{2} – \d{2}:\d{2}$", date_line)),
              repr(date_line))
        check(report, "строка упражнения — «× 100», а не «100 повторов»",
              any("× 100" in row for row in text.get("rows") or [])
              and not any("повторов" in row for row in text.get("rows") or []),
              str(text.get("rows")))
        check(report, "кнопка «К тренировкам» под итогами", text.get("button") == "К тренировкам",
              str(text.get("button")))
        check(report, "подложка страницы как на /init", bool(text.get("backdrop")))
        check(report, "карточка итогов — шейп со скосом", bool(text.get("shape")))
        check(report, "карточка другой прошедшей тренировки видна",
              len(text.get("others") or []) == 1 and "Утренняя зарядка" in (text["others"][0]),
              str(text.get("others")))
        camera = js(CAMERA) or {}
        check(report, "на итогах камера выключена",
              not camera.get("active") and not camera.get("stream"), str(camera))

        # вечность ссылки: проходим вторую тренировку и возвращаемся в закладку первой
        open_finish(second["uuid"])
        back = js(TEXT) or {}
        check(report, "вторая запись открывается по своей ссылке",
              back.get("title") == second["title"], str(back.get("title")))
        open_finish(first["uuid"])
        again = js(TEXT) or {}
        check(report, "ссылка на пройденную тренировку работает после другой тренировки",
              again.get("title") == first["title"] and "× 100" in " ".join(again.get("rows") or []),
              f"{again.get('title')} / {again.get('rows')}")

        # переход по карточке прошлой тренировки — внутри того же экрана
        js("document.querySelector('.finish__more-card').click()")
        moved = wait_for(lambda: (js("location.hash.replace('#', '')") or ""), 6, 0.1) or ""
        check(report, "карточка прошлой тренировки ведёт на её итоги",
              second["uuid"] in moved, moved)

        # прежний адрес: /workouts/<id>/finish перенаправляет на /finish/<id>
        # старый адрес без решётки: клиент переписывает его в хеш-вид
        js(f"location.href = '/workouts/{first['id']}/finish'")
        legacy = wait_for(lambda: (js("location.hash.replace('#', '')") or "").startswith("/finish/")
                          and js("location.hash.replace('#', '')"), 10, 0.1) or ""
        check(report, "старый адрес итогов уводит на новый",
              legacy == f"/finish/{first['id']}", legacy)
        browser.wait_js("!!document.querySelector('.finish__title')", 20)
        check(report, "старая ссылка показывает ту же тренировку",
              (js("(document.querySelector('.finish__title') || {}).textContent?.trim()") or '')
              == first["title"], js("location.hash.replace('#', '')"))

        # камера гасится и при прямом заходе на итоги: сначала включаем её на упражнении,
        # потом уходим по вечной ссылке — устройство должно освободиться
        browser.open(base + "/#/exercise?training=pushup-ladder&item=0")
        if browser.wait_js("!!document.querySelector('.exercise')", 25):
            live = wait_for(lambda: (js(CAMERA) or {}).get("active") or None, 15, 0.2)
            before = js(CAMERA) or {}
            if live:
                open_finish(first["uuid"])
                time.sleep(0.8)
                camera = js(CAMERA) or {}
                check(report, "переход на итоги прямо с упражнения гасит камеру",
                      not camera.get("active") and not camera.get("stream"), str(camera))
            else:
                check(report, "перед итогами камера была включена", False,
                      f"{before.get('error')} / {before}")
    finally:
        browser.close()

    if report["fails"]:
        print(f"\nпровалено: {len(report['fails'])}")
        return 1
    print("\nитоги тренировки: все проверки пройдены")
    return 0


if __name__ == "__main__":
    sys.exit(main())
