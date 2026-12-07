"""Онбординг: одна карточка — загрузка зрения и речи, распознавание ладони, переход в ленту.

Камеру и распознавание подменяем так же, как в `test_pointer.py` (заглушка скелета и
класс `Pointer`), поэтому проверяется настоящий путь: главная → карточка → чеклист
загрузки → ладонь в кадре → кольцо заполняется за ~2 с → `/workouts`. Заодно проверяются
мелочи, которые легко сломать: старые адреса шагов уводят на карточку, без руки перехода
нет, а если убрать руку на середине — кольцо гаснет и перехода тоже нет.

    python3 tests/test_init.py --url http://127.0.0.1:8765
    python3 tests/test_init.py --url http://127.0.0.1:8765 --chrome "/Applications/…"
"""

import os

# Тесты отключены по умолчанию: см. README.md, раздел «Тесты отключены».
if __name__ == "__main__" and os.environ.get("FITAURA_TESTS") != "1":
    print("тесты отключены — запустите с FITAURA_TESTS=1 (см. README.md)")
    raise SystemExit(0)

import argparse
import json
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import cdp  # noqa: E402
import test_pointer as tp  # noqa: E402
import test_voice as tp_voice  # noqa: E402

BASE = tp.BASE
PATH = "location.pathname"

# Голос: заглушка воркера модели (общая с test_voice.py) — фразы копятся в `window.__said`
SPEECH = tp_voice.VOICE_WORKER_STUB

# Руку убираем сразу: иначе указатель «наводится» сам и кольцо ладони начнёт заполняться
# раньше, чем тест успеет посмотреть состояние «руки нет».
PARK = "window.__pose = { on: false, x: 0.5, y: 0.5, z: -0.4 };"
HAND = "window.__pose = { on: true, x: 0.5, y: 0.45, z: -0.4 };"

PINIA = "document.querySelector('#app').__vue_app__.config.globalProperties.$pinia.state.value"

RING = """(() => { const el = document.querySelector('.palm-ring__fill');
    if (!el) return null;
    const dash = (el.getAttribute('stroke-dasharray') || '').split(' ')[0];
    return Math.round(parseFloat(dash) || 0); })()"""

ITEMS = """JSON.stringify([...document.querySelectorAll('.onboarding__item')].map((el) => ({
    step: el.dataset.step,
    name: el.querySelector('.onboarding__item-name').textContent.trim(),
    state: el.dataset.state,
    text: el.querySelector('.onboarding__item-state').textContent.trim() })))"""


def hint(p):
    text = p.b.js("(document.querySelector('.onboarding__hint') || {}).textContent || ''")
    return (text or "").strip()


def items(p):
    return json.loads(p.b.js(ITEMS) or "[]")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default="http://127.0.0.1:8765",
                        help="адрес запущенного сервера fitaura")
    parser.add_argument("--chrome", default="", help="путь к Chrome")
    args = parser.parse_args()

    chrome = args.chrome or cdp.find_chrome()
    if not chrome:
        print("Chrome не найден — тест онбординга пропущен")
        return 0

    report = {"fails": []}
    p = tp.Pointer(report, extra=SPEECH + PARK)
    try:
        print("проверяю онбординг:")
        p.b.open(BASE + "/")
        ok = p.b.wait_js("!!document.querySelector('.onboarding__card')", 25)
        cdp.check(report, 'главная открывает карточку онбординга', bool(ok), p.b.js(PATH))
        cdp.check(report, 'адрес карточки — /init', p.b.js(PATH) == '/init', p.b.js(PATH))

        card = json.loads(p.b.js("""(() => {
            const title = document.querySelector('.onboarding__title');
            const rect = document.querySelector('.onboarding__card').getBoundingClientRect();
            return JSON.stringify({
              title: title ? title.textContent.trim() : '',
              ring: !!document.querySelector('.palm-ring__svg'),
              w: Math.round(rect.width), h: Math.round(rect.height),
              y: Math.round(rect.top) }); })()""") or "{}")
        cdp.check(report, 'на карточке название Fitaura и кольцо ладони',
                  card.get('title') == 'Fitaura' and card.get('ring'), str(card))
        cdp.check(report, 'карточка влезает в окно целиком',
                  card.get('w', 0) <= p.b.js("innerWidth")
                  and card.get('y', 0) >= 0
                  and card.get('y', 0) + card.get('h', 0) <= p.b.js("innerHeight"),
                  f"{card.get('w')}×{card.get('h')} при окне "
                  f"{p.b.js('innerWidth')}×{p.b.js('innerHeight')}")

        # геометрия карточки: центр экрана, разделитель на всю высоту, колонки 2:1
        layout = json.loads(p.b.js("""(() => {
            const card = document.querySelector('.onboarding__card').getBoundingClientRect();
            const left = document.querySelector('.onboarding__about').getBoundingClientRect();
            const right = document.querySelector('.onboarding__palm').getBoundingClientRect();
            const divider = getComputedStyle(document.querySelector('.onboarding__about')).borderRightWidth;
            return JSON.stringify({
              dx: Math.round(card.left + card.width / 2 - innerWidth / 2),
              dy: Math.round(card.top + card.height / 2 - innerHeight / 2),
              ratio: +(left.width / right.width).toFixed(2),
              divider: Math.round(left.height), card: Math.round(card.height),
              dividerWidth: divider }); })()""") or "{}")
        cdp.check(report, 'карточка стоит по центру экрана',
                  abs(layout.get('dx', 99)) <= 2 and abs(layout.get('dy', 99)) <= 2, str(layout))
        cdp.check(report, 'разделитель идёт по всей высоте карточки',
                  abs(layout.get('divider', 0) - layout.get('card', 0)) <= 1
                  and layout.get('dividerWidth') not in ('0px', ''), str(layout))
        cdp.check(report, 'левая колонка вдвое шире правой',
                  1.95 <= layout.get('ratio', 0) <= 2.05, str(layout.get('ratio')))
        glyph = p.b.js("""(() => {
            const path = document.querySelector('.palm-ring__palm');
            if (!path) return null;
            const svg = document.querySelector('.palm-ring__svg').getBoundingClientRect();
            const box = path.getBoundingClientRect();
            const all = document.querySelectorAll('.palm-ring__svg path').length;
            return JSON.stringify({
              paths: all,
              dx: Math.round(box.left + box.width / 2 - svg.left - svg.width / 2),
              dy: Math.round(box.top + box.height / 2 - svg.top - svg.width / 2),
              fill: getComputedStyle(path).fill }); })()""")
        glyph = json.loads(glyph or "{}")
        cdp.check(report, 'иконка ладони — один заливной глиф',
                  glyph.get('paths') == 1 and glyph.get('fill') not in ('none', 'rgba(0, 0, 0, 0)'),
                  str(glyph))
        cdp.check(report, 'глиф стоит по центру кольца',
                  abs(glyph.get('dx', 99)) <= 2 and abs(glyph.get('dy', 99)) <= 2, str(glyph))

        names = [item['name'] for item in items(p)]
        cdp.check(report, 'в чеклисте четыре строки: камера, зрение, речь, звук',
                  names == ['Включение камеры', 'Компьютерное зрение', 'Синтез речи',
                            'Включение звука'], str(names))

        def models_ready():
            rows = [item for item in items(p) if item['step'] != 'sound']
            return bool(rows) and all(item['state'] == 'ready' for item in rows)

        cdp.check(report, 'камера, зрение и речь догружаются до «готово»',
                  bool(cdp.wait_for(models_ready, 30)), str(items(p)))

        sound_item = next((item for item in items(p) if item['step'] == 'sound'), {})
        cdp.check(report, 'звук ждёт жеста, а не процентов',
                  sound_item.get('state') == 'idle' and 'жест' in sound_item.get('text', ''),
                  str(sound_item))
        cdp.check(report, 'пока звук закрыт, справа есть кнопка включения',
                  bool(p.b.js("!!document.querySelector('.onboarding__sound')")))
        percents = [item['text'] for item in items(p) if item['step'] != 'sound']
        cdp.check(report, 'у готового пункта видно 100 %',
                  all(value.startswith('100') and value.endswith('%') for value in percents),
                  str(percents))

        # настоящий клик мышью: браузер считает его жестом и открывает звук
        place = p.b.js("""(() => { const el = document.querySelector('.onboarding__sound');
            if (!el) return null; const r = el.getBoundingClientRect();
            return JSON.stringify([r.left + r.width / 2, r.top + r.height / 2]); })()""")
        if place:
            x, y = json.loads(place)
            p.b.click(x, y)
            time.sleep(1.0)
        after = next((item for item in items(p) if item['step'] == 'sound'), {})
        cdp.check(report, 'настоящий клик открывает звук: пункт становится 100 %',
                  after.get('state') == 'ready' and after.get('text', '').startswith('100'),
                  str(after))
        cdp.check(report, 'кнопка включения звука после этого убрана',
                  not p.b.js("!!document.querySelector('.onboarding__sound')"))

        cdp.check(report, 'без руки перехода нет', p.b.js(PATH) == '/init', p.b.js(PATH))
        cdp.check(report, 'подсказка просит показать ладонь',
                  'ладонь' in hint(p).lower(), hint(p))
        cdp.check(report, 'кольцо пустое', (p.b.js(RING) or 0) < 12, str(p.b.js(RING)))

        # поднимаем руку: кольцо заполняется монотонно и приводит в ленту за ~2 с
        p.b.js(HAND)
        seen = cdp.wait_for(lambda: p.b.js(f"{PINIA}.pointer.seen"), 8)
        cdp.check(report, 'поднятая рука видна указателю', bool(seen))

        marks = []
        started = time.time()
        while time.time() - started < 3.5:
            if p.b.js(PATH) == '/workouts':
                break                    # кольца на новом экране уже нет
            value = p.b.js(RING)
            if value is not None:
                marks.append(value)
            time.sleep(0.15)
        elapsed = time.time() - started
        growing = all(b >= a for a, b in zip(marks, marks[1:]))
        cdp.check(report, 'кольцо заполняется без рывков назад', growing, str(marks[:8]))
        cdp.check(report, 'ладонь доводит до ленты тренировок',
                  p.b.js(PATH) == '/workouts', p.b.js(PATH))
        cdp.check(report, 'заполнение занимает около двух секунд', 1.2 <= elapsed <= 3.5,
                  f'{elapsed:.1f} с')

        # если убрать руку на середине — перехода нет, кольцо гаснет
        p.b.open(BASE + "/init")
        p.b.wait_js("!!document.querySelector('.onboarding__card')", 25)
        p.b.wait_js("document.querySelector('.onboarding__item').dataset.state === 'ready'", 30)
        p.b.js(HAND)
        cdp.wait_for(lambda: (p.b.js(RING) or 0) > 100, 8)
        p.b.js(PARK)
        faded = cdp.wait_for(lambda: (p.b.js(RING) or 0) < 40, 8)
        cdp.check(report, 'убрали руку — кольцо гаснет', bool(faded), str(p.b.js(RING)))
        time.sleep(2.2)
        cdp.check(report, 'с недодержанной ладонью перехода нет',
                  p.b.js(PATH) == '/init', p.b.js(PATH))

        # старые адреса шагов ведут на карточку, а не в 404
        for step in ('loading', 'point', 'circle', 'select'):
            p.b.open(f"{BASE}/init/{step}")
            p.b.wait_js("!!document.querySelector('.onboarding__card')", 20)
            cdp.check(report, f'старый адрес /init/{step} уводит на карточку',
                      p.b.js(PATH) == '/init', p.b.js(PATH))

        # перезагрузка главной снова даёт карточку
        p.b.open(BASE + "/")
        cdp.check(report, 'перезагрузка главной снова открывает карточку',
                  bool(p.b.wait_js("!!document.querySelector('.onboarding__card')", 20)),
                  p.b.js(PATH))
    finally:
        p.close()

    print()
    if report["fails"]:
        print(f"провалено: {len(report['fails'])}")
        return 1
    print("онбординг: карточка, чеклист и ладонь работают")
    return 0


if __name__ == "__main__":
    sys.exit(main())
