"""Меню «...» у тренировки в браузере: открыть, закрыть, забыть, начать заново, скачать JSON.

Разметку меню проверяет `test_logic.py`, но только браузер показывает, что меню
действительно открывается кликом, закрывается кликом мимо и что пункты честно
меняют состояние: «Забыть» убирает прогон, «Начать заново» открывает первый пункт,
«Скачать JSON» отдаёт файл.

    python3 tests/test_menu.py --url http://127.0.0.1:8791
    python3 tests/test_menu.py --url http://127.0.0.1:8791 --chrome "/Applications/…"
"""

from __future__ import annotations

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
    parser.add_argument("--url", default="http://127.0.0.1:8791",
                        help="адрес запущенного сервера fitaura")
    parser.add_argument("--chrome", default="", help="путь к Chrome")
    args = parser.parse_args()

    chrome = args.chrome or find_chrome()
    if not chrome:
        print("Chrome не найден — тест меню пропущен")
        return 0

    report = {"fails": []}
    page = f"{args.url.rstrip('/')}/vue/trainings/{TRAINING}"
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

    try:
        print("проверяю меню тренировки:")
        browser.open(page)
        browser.wait_js("document.querySelector('.menu__button') ? 1 : 0", 20.0)

        check(report, "на странице тренировки есть кнопка «...»",
              (js("document.querySelectorAll('.menu__button').length") or 0) == 1,
              "кнопок " + str(js("document.querySelectorAll('.menu__button').length")))

        open_menu()
        items = visible_items()
        check(report, "меню открывается и показывает три пункта",
              items == ["Забыть", "Начать заново", "Скачать JSON"], " / ".join(items))

        # клик мимо закрывает
        js("document.querySelector('.training__back').click()")
        time.sleep(0.5)
        js("history.back()")
        time.sleep(1.5)
        browser.wait_js("document.querySelector('.menu__button') ? 1 : 0", 10.0)
        open_menu()
        js("document.querySelector('.training__title').click()")
        time.sleep(0.3)
        check(report, "клик мимо закрывает меню", visible_items() == [], " / ".join(visible_items()))

        # прогон идёт: начинаем тренировку и возвращаемся на её страницу
        js("document.querySelector('.training__start').click()")
        time.sleep(2.5)
        check(report, "«Начать тренировку» открывает первый пункт",
              "item=0" in (js("location.search") or ""), js("location.search") or "")
        js("document.querySelector('.exercise__back').click()")
        time.sleep(1.5)
        browser.wait_js("document.querySelector('.training__status') ? 1 : 0", 10.0)
        check(report, "после старта видно, что прогон идёт",
              "идёт" in (js("(document.querySelector('.training__status') || {}).textContent")
                         or ""), js("(document.querySelector('.training__status') || {}).textContent") or "")

        # «Забыть»: прогон исчезает
        open_menu()
        js("""[...document.querySelectorAll('.menu__item')]
              .find((el) => el.textContent.trim() === 'Забыть').click()""")
        time.sleep(1.0)
        check(report, "«Забыть» убирает прогон",
              not js("document.querySelector('.training__status--live')"),
              js("(document.querySelector('.training__status') || {}).textContent") or "нет статуса")

        # «Начать заново»: открывается первый пункт с чистым прогоном
        js("document.querySelector('.training__start').click()")   # снова начинаем
        time.sleep(2.0)
        js("document.querySelector('.exercise__back').click()")
        time.sleep(1.5)
        browser.wait_js("document.querySelector('.menu__button') ? 1 : 0", 10.0)
        open_menu()
        js("""[...document.querySelectorAll('.menu__item')]
              .find((el) => el.textContent.trim() === 'Начать заново').click()""")
        time.sleep(2.5)
        check(report, "«Начать заново» открывает первый пункт",
              "item=0" in (js("location.search") or ""), js("location.search") or "")

        # «Скачать JSON»: файл появляется на диске и в нём наш план
        js("document.querySelector('.exercise__back').click()")
        time.sleep(1.5)
        browser.wait_js("document.querySelector('.menu__button') ? 1 : 0", 10.0)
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
