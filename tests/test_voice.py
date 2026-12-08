"""Голос ведёт тренировку: название упражнения в начале и «Продолжаем. …» после отдыха.

Проверка идёт в настоящем браузере, но модель tiny-voca-ru в тесте не грузится (это ~35 МБ
с Hugging Face): вместо воркера подставляется заглушка с тем же протоколом. Она запоминает
тексты, которые у неё просят сказать, и отдаёт один «сэмпл» — приложение проходит весь
свой путь целиком (очередь фраз, Web Audio, отмена), а тест видит, что человек услышит:
«Отжимания» на старте пункта, «Перерыв» на отдыхе и «Продолжаем. Отжимания» после пропуска.

Отдельно проверяется, что браузерный `speechSynthesis` не используется вовсе: озвучка
целиком наша, иначе голос звучал бы по-разному на разных системах.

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

# Заглушка воркера голоса: тот же протокол, что у tiny-voca-worker.js, но без модели.
# `load` → «готово», `speak` → фраза в window.__said и один кусок звука.
# Ею же пользуется `tests/test_init.py` — протокол должен совпадать.
VOICE_WORKER_STUB = """
window.__said = [];
class VoiceWorkerStub {
  constructor(url) {
    this.url = String(url);
    this.onmessage = null;
    this.listeners = [];
  }
  addEventListener(type, fn) { if (type === 'message') this.listeners.push(fn); }
  removeEventListener(type, fn) {
    if (type !== 'message') return;
    this.listeners = this.listeners.filter((f) => f !== fn);
  }
  emit(data) {
    const event = { data };
    if (this.onmessage) this.onmessage(event);
    for (const fn of [...this.listeners]) fn(event);
  }
  postMessage(message) {
    if (!message) return;
    if (message.type === 'load') {
      setTimeout(() => this.emit({ type: 'status', text: 'Загрузка голоса', progress: 0.5 }), 10);
      setTimeout(() => this.emit({ type: 'ready', voices: ['F', 'M'] }), 20);
      return;
    }
    if (message.type === 'speak') {
      window.__said.push(String(message.text));
      setTimeout(() => {
        this.emit({ type: 'sentence', id: message.id, index: 0, total: 1,
                    sampleRate: 24000, audio: new Float32Array(2400) });
        this.emit({ type: 'done', id: message.id });
      }, 20);
    }
  }
  terminate() {}
}
window.Worker = VoiceWorkerStub;
"""

# Счётчик вызовов браузерного синтезатора: приложение не должно им пользоваться вовсе.
SYNTH_RECORDER = """
window.__synth = [];
const synthStub = {
  speaking: false,
  pending: false,
  getVoices: () => [],
  cancel() {},
  speak(utterance) { window.__synth.push(String(utterance && utterance.text)); },
  addEventListener() {},
  removeEventListener() {},
};
Object.defineProperty(window, 'speechSynthesis', { configurable: true, get: () => synthStub });
"""

STUB = VOICE_WORKER_STUB + SYNTH_RECORDER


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

    base = args.url.rstrip("/") + "/#/exercise"
    music = "?training=pushup-ladder&item=0"          # ступень 1: отжимания
    rest = "?training=pushup-ladder&item=1"           # перерыв 20 с после неё

    report = {"fails": []}
    browser = Browser(chrome, STUB)

    def said() -> list[str]:
        value = browser.js("JSON.stringify(window.__said || [])")
        lines = json.loads(value) if isinstance(value, str) else []
        return [line for line in lines if line.strip()]

    def spoken(phrase: str, timeout: float = 15.0) -> bool:
        return bool(wait_for(lambda: phrase in said(), timeout))

    def title() -> str:
        text = browser.js("(document.querySelector('.exercise-tab__title') || {}).textContent || ''")
        return (text or "").strip()

    def mode() -> str:
        value = browser.js("(document.querySelector('.exercise-tab') || {}).dataset?.mode")
        return value or ""

    def goto(path: str) -> None:
        """Перейти внутри приложения (без перезагрузки): модель голоса уже загружена.

        Идём через сам роутер: адреса живут под решёткой (`/#/exercise?…`), и
        `history.pushState` с голым путём в хеш-режиме ничего бы не сменил.
        """
        browser.js(f"""(() => {{
          const router = document.querySelector('#app').__vue_app__
            .config.globalProperties.$router;
          router.push({json.dumps(path)});
          return location.hash;
        }})()""")
        time.sleep(0.6)

    try:
        print("проверяю голос:")

        # 1. холодный вход: модель ещё грузится — приложение молчит, а не говорит
        #    «неизвестно чем». Подсказки при этом видны на экране.
        browser.open(base + music)
        browser.wait_js("document.querySelector('.exercise-tab') ? 1 : 0", 20.0)
        time.sleep(1.5)
        check(report, "пока модель грузится, приложение молчит", said() == [], str(said()))

        # 2. дальше в приложении модель уже готова: название пункта звучит
        goto("/exercise?training=morning&item=0")
        if mode() == "start":
            browser.js("document.querySelector('.exercise-tab__start').click()")
        name = wait_for(lambda: title() if title() not in ("", "—") else "", 20.0) or ""
        said_now = wait_for(lambda: said() or None, 20.0) or []
        check(report, "в начале упражнения звучит его название",
              bool(name) and said_now[:1] == [name], f"{said_now} / заголовок «{name}»")

        # 3. перерыв — «Перерыв», а столбика поз слева нет: выполнять нечего
        goto("/exercise?training=pushup-ladder&item=1")
        check(report, "на перерыве звучит «Перерыв»", spoken("Перерыв"), str(said()))
        rest_tiles = browser.js(
            "document.querySelectorAll('.exercise__poses .poses__item').length")
        check(report, "на перерыве позы слева скрыты", not rest_tiles, f"плиток: {rest_tiles}")

        # 4. пропуск перерыва кнопкой в плашке — «Продолжаем. <упражнение>»
        before = len(said())
        clicked = browser.js(
            "(() => { const b = document.querySelector('.exercise-tab__skip');"
            " if (!b) return 'нет кнопки'; b.click(); return 'ok'; })()")
        check(report, "перерыв пропускается кнопкой в плашке", clicked == "ok", str(clicked))
        name = wait_for(lambda: title() if title() not in ("", "—") else "", 10.0) or name
        phrase = f"Продолжаем. {name}"
        after = wait_for(lambda: [p for p in said()[before:] if p], 15.0) or []
        check(report, "после отдыха звучит «Продолжаем. Отжимания»", phrase in after, str(after))
        # перерыв кончился — позы вернулись на место
        back_tiles = wait_for(
            lambda: (browser.js("document.querySelectorAll('.exercise__poses .poses__item').length")
                     or 0) or None, 10.0) or 0
        check(report, "после перерыва позы снова видны", bool(back_tiles), f"плиток: {back_tiles}")
        check(report, "название не звучит вторым отдельным словом", after == [phrase], str(after))

        # 5. окно повтора молчит: это не начало упражнения
        browser.open(base + "?training=pushup-ladder&item=0&replay="
                     "e26dc99e-1a50-593b-9233-eae252661938&rep=1")
        time.sleep(3.0)
        check(report, "окно повтора ничего не объявляет", said() == [], str(said()))

        # 6. браузерный синтезатор не используется нигде
        synth = browser.js("JSON.stringify(window.__synth || [])") or "[]"
        check(report, "браузерный speechSynthesis не вызывается", json.loads(synth) == [], synth)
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
