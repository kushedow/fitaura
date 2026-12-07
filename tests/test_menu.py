"""Меню «...» у тренировки в браузере: открыть, закрыть, забыть, начать заново, скачать JSON.

Разметку меню раньше проверял `test_logic.py` (удалён вместе с core), но только браузер показывает, что меню
действительно открывается кликом, закрывается кликом мимо и что пункты честно
меняют состояние: «Забыть» убирает прогон, «Начать заново» открывает первый пункт,
«Скачать JSON» отдаёт файл.

Отдельной страницы программы больше нет: меню живёт в шапке экрана упражнения, рядом
с кнопкой «Начать / Пауза», поэтому весь сценарий проходит на одном экране.

    python3 tests/test_menu.py --url http://127.0.0.1:8765
    python3 tests/test_menu.py --url http://127.0.0.1:8765 --chrome "/Applications/…"
"""

from __future__ import annotations

import os

# Тесты отключены по умолчанию: см. README.md, раздел «Тесты отключены».
if __name__ == "__main__" and os.environ.get("FITAURA_TESTS") != "1":
    print("тесты отключены — запустите с FITAURA_TESTS=1 (см. README.md)")
    raise SystemExit(0)

import argparse
import os
import shutil
import sys
import tempfile
import time

from cdp import Browser, check, find_chrome

TRAINING = "morning"


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default="http://127.0.0.1:8765",
                        help="адрес запущенного сервера fitaura")
    parser.add_argument("--chrome", default="", help="путь к Chrome")
    args = parser.parse_args()

    chrome = args.chrome or find_chrome()
    if not chrome:
        print("Chrome не найден — тест меню пропущен")
        return 0

    report = {"fails": []}
    # страницы программы нет: сразу экран упражнения с первым пунктом тренировки
    page = f"{args.url.rstrip('/')}/exercise?training={TRAINING}&item=0"
    downloads = tempfile.mkdtemp(prefix="fitaura-downloads-")
    browser = Browser(chrome)

    # куда складывать скачанные файлы (headless их просто пишет на диск)
    browser.ws.call("Browser.setDownloadBehavior",
                    {"behavior": "allow", "downloadPath": downloads, "eventsEnabled": True})
    browser.ws.call("Page.enable", {}, browser.session)

    def js(expression: str):
        return browser.js(expression)

    def visible_items() -> list[str]:
        return js("""(() => {
          const box = document.querySelector('.menu__list');
          if (!box || getComputedStyle(box).display === 'none') return [];
          return [...box.querySelectorAll('.menu__item')].map((el) => el.textContent.trim());
        })()""") or []

    def open_menu() -> None:
        js("document.querySelector('.menu__button').click()")
        time.sleep(0.4)

    def run_present() -> bool:
        return bool(js("""(() => { const s = document.querySelector('#app').__vue_app__
            .config.globalProperties.$pinia.state.value.training;
            return s.run ? s.run.id : ''; })()"""))

    def start_label() -> str:
        return js("(document.querySelector('.exercise-tab__start') || {}).textContent?.trim()") or ''

    def tab_mode() -> str:
        return js("(document.querySelector('.exercise-tab') || {}).dataset?.mode") or ''

    try:
        print("проверяю меню тренировки:")
        browser.open(page)
        browser.wait_js("document.querySelector('.menu__button') ? 1 : 0", 20.0)

        check(report, "на экране упражнения есть кнопка «...»",
              (js("document.querySelectorAll('.menu__button').length") or 0) == 1,
              "кнопок " + str(js("document.querySelectorAll('.menu__button').length")))

        open_menu()
        items = visible_items()
        check(report, "меню открывается и показывает три пункта",
              items == ["Забыть", "Начать заново", "Скачать JSON"], " / ".join(items))

        # клик мимо закрывает меню (плашка в режиме «start» показывает кнопку, а не заголовок)
        js("document.body.click()")
        time.sleep(0.3)
        check(report, "клик мимо закрывает меню", visible_items() == [], " / ".join(visible_items()))

        # счёт по кнопке: пришли из тренировки — зелёная плашка «Начать»; после нажатия
        # плашка становится тёмной и показывает название с кнопкой «⏸»
        check(report, "после выбора тренировки счёт стоит на паузе",
              tab_mode() == "start" and start_label() == "Начать",
              f"{tab_mode()} / {start_label()}")
        js("document.querySelector('.exercise-tab__start').click()")
        time.sleep(1.5)
        check(report, "кнопка «Начать» включает счёт",
              tab_mode() == "running" and (js("document.querySelectorAll('.exercise-tab__pause').length") or 0) > 0,
              f"{tab_mode()} / {start_label()}")
        js("document.querySelector('.exercise-tab__pause').click()")
        time.sleep(1.0)
        check(report, "пауза возвращает зелёную плашку",
              tab_mode() == "start" and start_label() in ("Начать", "Продолжить"),
              f"{tab_mode()} / {start_label()}")

        # «Забыть»: прогон исчезает
        open_menu()
        js("""[...document.querySelectorAll('.menu__item')]
              .find((el) => el.textContent.trim() === 'Забыть').click()""")
        time.sleep(1.2)
        check(report, "«Забыть» убирает прогон", not run_present(), js("location.search") or "—")

        # «Начать заново»: свежий прогон, первый пункт, счёт на паузе
        browser.open(page)
        browser.wait_js("document.querySelector('.menu__button') ? 1 : 0", 20.0)
        js("document.querySelector('.exercise-tab__start').click()")      # прогон начат
        time.sleep(1.5)
        open_menu()
        js("""[...document.querySelectorAll('.menu__item')]
              .find((el) => el.textContent.trim() === 'Начать заново').click()""")
        time.sleep(2.5)
        check(report, "«Начать заново» открывает первый пункт",
              "item=0" in (js("location.search") or "") and run_present(),
              js("location.search") or "")
        check(report, "после «Начать заново» счёт снова на паузе",
              tab_mode() == "start" and start_label() in ("Начать", "Продолжить"),
              f"{tab_mode()} / {start_label()}")

        # «Скачать JSON»: файл появляется на диске и в нём наш план
        open_menu()
        js("""[...document.querySelectorAll('.menu__item')]
              .find((el) => el.textContent.trim() === 'Скачать JSON').click()""")
        time.sleep(1.5)
        files = [name for name in os.listdir(downloads) if name.endswith(".json")]
        body = ""
        if files:
            with open(os.path.join(downloads, files[0]), encoding="utf-8") as handle:
                body = handle.read()
        check(report, "«Скачать JSON» сохраняет файл", bool(files), ", ".join(files) or "файлов нет")
        check(report, "в файле наша программа", f'"id": "{TRAINING}"' in body and '"items"' in body,
              body[:60].replace("\n", " "))
    finally:
        browser.close()
        shutil.rmtree(downloads, ignore_errors=True)

    print()
    if report["fails"]:
        print(f"провалено проверок меню: {len(report['fails'])}")
        return 1
    print("меню тренировки работает как задумано")
    return 0


if __name__ == "__main__":
    sys.exit(main())
