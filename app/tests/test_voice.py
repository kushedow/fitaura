"""Голос ведёт тренировку: название упражнения в начале и «Продолжаем. …» после отдыха.

Проверка идёт в настоящем браузере: синтезатор речи подменяется до загрузки приложения
(`Page.addScriptToEvaluateOnNewDocument`), а всё сказанное складывается в `window.__said`.
Так видно не текст исходников, а то, что человек реально услышит: «Отжимания» на старте
пункта, «Перерыв» в карточке отдыха и «Продолжаем. Отжимания» после пропуска отдыха.

    python3 tests/test_voice.py --url http://127.0.0.1:8765
    python3 tests/test_voice.py --url http://127.0.0.1:8765 --chrome "/Applications/…"

Chrome и сервер запускает сам тест или получает адрес готового (как `tests/test_web.sh`).
Общение с браузером — через `tests/cdp.py`.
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

from cdp import Browser, check, find_chrome, wait_for

# Подмена синтезатора: приложение говорит через window.speechSynthesis.speak.
STUB = """
window.__said = [];
const voiceStub = {
  speaking: false,
  pending: false,
  getVoices: () => [],
  cancel() {},
  speak(utterance) { window.__said.push(String(utterance.text)); },
  addEventListener() {},
  removeEventListener() {},
};
Object.defineProperty(window, 'speechSynthesis', { configurable: true, get: () => voiceStub });

/* Речь сервера в тесте выключаем: проверяем фразы через подменённый браузерный
   синтезатор. С живым /api/speech фразу озвучивал бы сервер (WAV через Web Audio),
   и `__said` остался бы пустым. */
(() => {
  const real = window.fetch;
  window.fetch = (url, opts) => (String(url).indexOf('/api/speech') >= 0
    ? Promise.resolve(new Response('{"error":"в тесте речь сервера выключена"}',
        { status: 503, headers: { 'Content-Type': 'application/json' } }))
    : real(url, opts));
})();
"""


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default="http://127.0.0.1:8765",
                        help="адрес запущенного сервера fitaura")
    parser.add_argument("--chrome", default="", help="путь к Chrome")
    args = parser.parse_args()

    chrome = args.chrome or find_chrome()
    if not chrome:
        print("Chrome не найден — тест голоса пропущен")
        return 0

    base = args.url.rstrip("/") + "/exercise"
    music = "?training=pushup-ladder&item=0"          # ступень 1: отжимания
    rest = "?training=pushup-ladder&item=1"           # перерыв 20 с после неё

    report = {"fails": []}
    browser = Browser(chrome, STUB)

    def said() -> list[str]:
        """Что прозвучало: пустую фразу прогревочного `unlockAudio()` не считаем.

        Камера поднимается сама при входе на экран, а вместе с ней греется синтезатор —
        он говорит пустую строку. Это не подсказка тренировки.
        """
        value = browser.js("JSON.stringify(window.__said || [])")
        lines = json.loads(value) if isinstance(value, str) else []
        return [line for line in lines if line.strip()]

    def spoken(phrase: str, timeout: float = 15.0) -> bool:
        return bool(wait_for(lambda: phrase in said(), timeout))

    def title() -> str:
        text = browser.js("(document.querySelector('.exercise-tab__title') || {}).textContent || ''")
        return (text or "").strip()

    try:
        print("проверяю голос:")

        # 1. начало упражнения — его название
        browser.open(base + music)
        name = wait_for(lambda: title() if title() not in ("", "—") else "", 15.0) or ""
        said_now = wait_for(lambda: said() or None, 15.0) or []
        check(report, "в начале упражнения звучит его название",
              bool(name) and said_now[:1] == [name], f"{said_now} / заголовок «{name}»")

        # 2. перерыв — «Перерыв»
        browser.open(base + rest)
        check(report, "на перерыве звучит «Перерыв»", spoken("Перерыв"), str(said()))

        # 3. пропуск перерыва кнопкой — «Продолжаем. <упражнение>»
        before = len(said())
        clicked = browser.js(
            "(() => { const b = document.querySelector('.rest__skip');"
            " if (!b) return 'нет кнопки'; b.click(); return 'ok'; })()")
        check(report, "карточка перерыва закрывается кнопкой", clicked == "ok", str(clicked))
        name = wait_for(lambda: title() if title() not in ("", "—") else "", 10.0) or name
        phrase = f"Продолжаем. {name}"
        after = wait_for(lambda: [p for p in said()[before:] if p], 15.0) or []
        check(report, "после отдыха звучит «Продолжаем. Отжимания»", phrase in after, str(after))
        check(report, "название не звучит вторым отдельным словом", after == [phrase], str(after))

        # 4. окно повтора молчит: это не начало упражнения
        browser.open(base + "?training=pushup-ladder&item=0&replay="
                     "e26dc99e-1a50-593b-9233-eae252661938&rep=1")
        time.sleep(3.0)
        check(report, "окно повтора ничего не объявляет", said() == [], str(said()))
    finally:
        browser.close()

    print()
    if report["fails"]:
        print(f"провалено проверок голоса: {len(report['fails'])}")
        return 1
    print("голос ведёт тренировку как задумано")
    return 0


if __name__ == "__main__":
    sys.exit(main())
