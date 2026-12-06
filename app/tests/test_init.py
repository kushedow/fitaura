"""Знакомство с камерой: четыре шага своими адресами и переход к тренировкам.

Камеру и распознавание подменяем так же, как в `test_pointer.py` (берём оттуда заглушку
и класс `Pointer`), поэтому проверяется настоящий путь: главная → загрузка → рука в
центре экрана → обводка точек → кнопка → `/workouts`. Рядом — настоящий MediaPipe в
отдельном браузере: модель с CDN, человеку перед камерой он не нужен, важно, что связка
живая и что индикатор загрузки показывает схему мышц в кольце. Сервер должен быть запущен.
"""

import os

# Тесты отключены по умолчанию: см. README.md, раздел «Тесты отключены».
if __name__ == "__main__" and os.environ.get("FITAURA_TESTS") != "1":
    print("тесты отключены — запустите с FITAURA_TESTS=1 (см. README.md)")
    raise SystemExit(0)

import json
import math
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import cdp  # noqa: E402
import test_pointer as tp  # noqa: E402

BASE = tp.BASE
PATH = "location.pathname"
FIG = "document.querySelector('.trace-figure__outline')"

NO_SERVER_SPEECH = """
/* Речь на сервере выключаем: тесты проверяют фразы через подменённый браузерный
   синтезатор. С живым /api/speech фразы озвучивал бы сервер (WAV через Web Audio),
   и `__said` остался бы пустым — проверки слушали бы не то. */
(() => {
  const real = window.fetch;
  window.fetch = (url, opts) => (String(url).indexOf('/api/speech') >= 0
    ? Promise.resolve(new Response('{"error":"в тесте речь сервера выключена"}',
        { status: 503, headers: { 'Content-Type': 'application/json' } }))
    : real(url, opts));
})();
"""

SPEECH = """
window.__said = [];
const said = window.__said;
window.__gesture = false;
// только настоящие события активации: синтетический .click() из JS браузер
  // активацией не считает — и заглушка обязана вести себя так же
  ['pointerdown', 'keydown', 'touchstart'].forEach((t) =>
  window.addEventListener(t, () => { window.__gesture = true; }, true));
const voiceStub = {
  speaking: false,
  pending: false,
  getVoices: () => [],
  cancel() {},
  speak(u) {
    said.push(String(u.text));
    // как живой браузер: до первого жеста синтезатор молчит и onstart не приходит,
    // поэтому UI должен показать кнопку включения звука
    const gesture = window.__gesture;
    setTimeout(() => {
      if (!gesture) return;
      if (u.onstart) u.onstart();
      if (u.onend) u.onend();
    }, 0);
  },
  addEventListener() {},
  removeEventListener() {},
};
Object.defineProperty(window, 'speechSynthesis', { configurable: true, get: () => voiceStub });
"""
FIG = "document.querySelector('.trace-figure__outline')"
MARKS = "document.querySelectorAll('.start__mark').length"
INTRO = "localStorage.getItem('fitaura.intro')"
PATH = "location.pathname"


# Руку убираем сразу на загрузке страницы: иначе круг по умолчанию стоит в центре,
# и шаг «вытяните руку в центр» проходит сам, раньше чем тест успеет посмотреть.
PARK = "window.__pose.on = false;"

# Камеру поднимаем с задержкой: шаг загрузки должен успеть появиться, иначе тест его
# просто не увидит (с подменённым распознаванием он живёт считанные миллисекунды).
SLOW_CAMERA = """
(() => {
  const md = navigator.mediaDevices;
  const gum = md.getUserMedia.bind(md);
  md.getUserMedia = (opts) => new Promise((resolve) => {
    setTimeout(() => { gum(opts).then(resolve); }, 1200);
  });
})();
"""


def said(p):
    """Что приложение произнесло: без пустой прогревочной фразы синтезатора."""
    lines = p.b.js("window.__said || []") or []
    return [line for line in lines if line.strip()]


def caption(p, selector):
    """Текст подписи шага."""
    return (p.b.js(f"""(() => {{ const el = document.querySelector('{selector}');
        return el ? el.textContent.trim() : ''; }})()""") or '').strip()


def figure_box(p):
    """Рамка фигуры на экране: центр и радиус кольца обводки."""
    return p.b.js("""(() => {
      const el = document.querySelector('.trace-figure__svg');
      const out = document.querySelector('.trace-figure__outline');
      if (!el || !out) return null;
      const r = el.getBoundingClientRect();
      const k = r.width / 240;                       // viewBox 240 → px
      const m = out.getAttribute('d').match(/M([\\d.]+) ([\\d.]+)/);
      if (!m) return null;
      const rad = Math.hypot(Number(m[1]) - 120, Number(m[2]) - 120);
      return { cx: r.left + r.width / 2, cy: r.top + r.height / 2, r: rad * k }; })()""")


def trace_round(p, box, steps=34, pause=0.09):
    """Обвести точки вокруг фигуры: водим круг через рабочую зону указателя."""
    radius = box['r'] * 1.15
    for i in range(steps + 1):
        a = -math.pi / 2 + (i / steps) * math.pi * 2
        p.aim_screen(box['cx'] + math.cos(a) * radius, box['cy'] + math.sin(a) * radius, 0.0)
        time.sleep(pause)


def test_flow(p):
    """Четыре шага знакомства: каждый переключает себя сам, когда задание выполнено."""
    rep = p.report

    # 1. главная всегда открывает загрузку
    p.b.open(BASE + "/")
    ok = p.b.wait_js(PATH + " === '/init/loading'", 20)
    cdp.check(rep, 'главная открывает шаг загрузки', bool(ok), p.b.js(PATH))
    cdp.check(rep, 'на загрузке схема мышц в кольце и подпись',
              p.b.js("!!document.querySelector('.init-loading__ring')")
              and caption(p, '.init-loading__title') == 'Запускаем распознавание',
              caption(p, '.init-loading__title'))
    # верхней строки с заголовком и счётчиком шагов быть не должно: только кнопка звука
    bar = p.b.js("""(() => { const el = document.querySelector('.init__bar');
        return el ? el.textContent.replace(/\\s+/g, ' ').trim() : ''; })()""")
    cdp.check(rep, 'на знакомстве нет заголовка и счётчика шагов',
              'Проверим камеру' not in bar and 'без проверки' not in bar
              and not p.b.js("!!document.querySelector('.init__step')"),
              f'в шапке: «{bar}»')

    # 2. модели готовы — шаг уступает место руке
    ok = cdp.wait_for(lambda: p.b.js(PATH) == '/init/point', 25)
    cdp.check(rep, 'после загрузки моделей открывается шаг с рукой', bool(ok), p.b.js(PATH))
    cdp.check(rep, 'шаг просит вытянуть руку в центр',
              caption(p, '.init-point__title') == 'Вытяните руку в центр экрана',
              caption(p, '.init-point__title'))
    cdp.check(rep, 'голос зовёт руку в центр',
              'вытяните руку в центр' in ' '.join(said(p)).lower(), str(said(p)[:3]))

    # зона-круг: ровно в центре экрана и 20 % его меньшей стороны (круг руки ловится ею)
    zone = p.b.js("""(() => { const el = document.querySelector('.init-point__zone');
        if (!el) return null; const r = el.getBoundingClientRect();
        const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
        return { w: r.width, h: r.height, dx: cx - innerWidth / 2, dy: cy - innerHeight / 2,
                 share: Math.min(r.width, r.height) / Math.min(innerWidth, innerHeight) }; })()""")
    cdp.check(rep, 'зона круга стоит ровно в центре экрана',
              bool(zone) and abs(zone['dx']) <= 2 and abs(zone['dy']) <= 2,
              f"сдвиг {zone['dx']:.0f}×{zone['dy']:.0f}" if zone else 'нет зоны')
    cdp.check(rep, 'зона занимает 20 % экрана',
              bool(zone) and abs(zone['share'] - 0.2) <= 0.01,
              f"{zone['share'] * 100:.0f} % при {zone['w']:.0f}×{zone['h']:.0f}" if zone else '')

    # Звук: без жеста браузер молчит, поэтому на знакомстве есть кнопка. Нажали —
    # задание повторяется голосом (просили озвучивать «вытяните руку» сразу).
    cdp.check(rep, 'на знакомстве есть кнопка включения звука',
              p.b.js("!!document.querySelector('.init__sound')"))
    # Сначала жмём как указатель рукой — синтетическим кликом. Браузер такую активацию
    # не считает, поэтому звук не откроется, но и молчать нельзя: экран обязан сказать,
    # что нажимать надо мышью или клавишей. Ровно на этом «кнопка не работает».
    p.b.js("document.querySelector('.init__sound').click()")
    time.sleep(0.8)
    hint = p.b.js("""(() => { const el = document.querySelector('.init__gesture-hint');
        return el ? el.textContent.trim() : ''; })()""")
    real = p.b.js("navigator.userActivation && navigator.userActivation.hasBeenActive")
    cdp.check(rep, 'клик рукой объясняется: нажмите мышью', 'мышью' in (hint or ''),
              f'{hint!r}, настоящий жест уже был: {real}')
    cdp.check(rep, 'после клика рукой звук так и не пошёл',
              not p.b.js("speechSynthesis.speaking"), str(p.b.js("speechSynthesis.speaking")))

    # Теперь клик настоящий: `element.click()` из JS активацией не считается, а
    # `Input.dispatchMouseEvent` считается — только после него браузер даёт звук.
    box = p.b.js("""(() => { const el = document.querySelector('.init__sound');
        if (!el) return null; const b = el.getBoundingClientRect();
        return [b.left + b.width / 2, b.top + b.height / 2]; })()""")
    if box:
        p.b.click(box[0], box[1])
    again = cdp.wait_for(lambda: sum('вытяните руку' in line.lower() for line in said(p)) >= 2, 6)
    cdp.check(rep, 'после настоящего клика задание проговаривается ещё раз', bool(again),
              str(said(p)[-2:]))

    cam = p.b.js("""(() => { const v = document.querySelector('.camera-view__video');
        if (!v) return null; const r = v.getBoundingClientRect(); const st = getComputedStyle(v);
        return { w: r.width, h: r.height, fit: st.objectFit, mirror: st.transform }; })()""")
    W, H = p.b.js("window.innerWidth"), p.b.js("window.innerHeight")
    cdp.check(rep, 'камера на весь экран и зеркальна',
              bool(cam) and cam['w'] >= W - 2 and cam['h'] >= H - 2
              and cam['fit'] == 'cover' and cam['mirror'].startswith('matrix(-1'),
              f"{cam['w']:.0f}×{cam['h']:.0f}, {cam['fit']}, {cam['mirror']}" if cam else 'нет видео')
    cdp.check(rep, 'скелет считается в браузере, без сервера',
              bool(p.b.wait_js("window.__liveCalls > 2", 15)),
              f"кадров в браузере: {p.b.js('window.__liveCalls')}")
    cdp.check(rep, 'на сервер за распознаванием не ходит',
              p.b.js("""(() => !(performance.getEntriesByType('resource') || [])
                  .some((e) => e.name.indexOf('/api/pose') >= 0))()"""))

    # рука в центре удерживается полсекунды — шаг переключается сам
    p.aim(0.50, 0.50, 0.8)
    ok = cdp.wait_for(lambda: p.b.js(PATH) == '/init/circle', 8)
    cdp.check(rep, 'рука в центре переключает на обводку', bool(ok), p.b.js(PATH))

    # 3. обводка точек
    cdp.check(rep, 'после жеста кнопка звука больше не нужна',
              not p.b.js("!!document.querySelector('.init__sound')"))
    cdp.check(rep, 'шаг просит обвести точки',
              caption(p, '.init-circle__title') == 'Обведите точки', caption(p, '.init-circle__title'))
    fig = p.b.js("""(() => { const el = document.querySelector('.trace-figure__svg');
        if (!el) return null; const r = el.getBoundingClientRect(); return { w: r.width, h: r.height }; })()""")
    cdp.check(rep, 'фигура — две трети высоты экрана',
              bool(fig) and abs(fig['h'] - H * 2 / 3) <= 6, f"{fig['h']:.0f} при 2/3 от {H}")

    dots = p.b.js("""(() => {
        const view = 240;
        const list = [...document.querySelectorAll('.trace-figure__dot')].map((d) => ({
          cx: Number(d.getAttribute('cx')), cy: Number(d.getAttribute('cy')),
          r: Number(d.getAttribute('r')) }));
        const outside = list.filter((d) => d.cx - d.r < 0 || d.cx + d.r > view
          || d.cy - d.r < 0 || d.cy + d.r > view);
        const ring = list.length
          ? Math.round(Math.max(...list.map((d) => Math.hypot(d.cx - view / 2, d.cy - view / 2))))
          : 0;
        return { count: list.length, outside: outside.length, ring }; })()""")
    cdp.check(rep, 'точки-секторы не выходят за рамку фигуры',
              bool(dots) and dots['count'] == 12 and dots['outside'] == 0,
              f"точек {dots['count'] if dots else 0}, снаружи {dots['outside'] if dots else '—'},"
              f" кольцо {dots['ring'] if dots else '—'} из 120")
    label = (p.b.js("""(() => { const s = document.querySelector('.trace-figure__svg');
        return s ? s.getAttribute('aria-label') : ''; })()""") or '').replace('фигура для обводки: ', '')
    spoken = ' '.join(said(p)).lower()
    cdp.check(rep, 'голос называет фигуру', bool(label) and label in spoken, f"«{label}»")
    ok = cdp.wait_for(lambda: 'обведите фигуру вытянутой рукой' in ' '.join(said(p)).lower(), 6)
    cdp.check(rep, 'голос просит обвести фигуру', bool(ok), str(said(p)[-2:]))

    p.calibrate()
    box = figure_box(p)
    cdp.check(rep, 'рамка фигуры видна', bool(box),
              f"центр ({box['cx']:.0f},{box['cy']:.0f}), радиус {box['r']:.0f}" if box else 'нет')
    if box:
        trace_round(p, box)
    ok = cdp.wait_for(lambda: p.b.js(PATH) == '/init/select', 8)
    cdp.check(rep, 'обводка переключает на кнопку', bool(ok), p.b.js(PATH))

    # 4. кнопка: её нажимает указатель, заливка идёт слева направо
    cdp.check(rep, 'шаг просит нажать кнопку',
              caption(p, '.init-select__title') == 'Нажмите кнопку', caption(p, '.init-select__title'))
    cdp.check(rep, 'голос просит нажать кнопку',
              'пару секунд' in ' '.join(said(p)).lower(), str(said(p)[-2:]))
    btn = p.b.js("""(() => { const el = document.querySelector('.init-select__button');
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { cx: r.left + r.width / 2, cy: r.top + r.height / 2, w: r.width, h: r.height,
                 dx: r.left + r.width / 2 - innerWidth / 2,
                 dy: r.top + r.height / 2 - innerHeight / 2,
                 onScreen: r.top >= 0 && r.bottom <= innerHeight
                   && r.left >= 0 && r.right <= innerWidth }; })()""")
    cdp.check(rep, 'кнопка стоит ровно в центре экрана',
              bool(btn) and abs(btn['dx']) <= 2 and abs(btn['dy']) <= 2,
              f"сдвиг {btn['dx']:.0f}×{btn['dy']:.0f}" if btn else 'нет кнопки')
    cdp.check(rep, 'кнопка крупная и видна целиком',
              bool(btn) and btn['onScreen'] and btn['w'] >= H * 0.5 and btn['h'] >= H * 0.15,
              f"{btn['w']:.0f}×{btn['h']:.0f} при окне {W}×{H}" if btn else 'нет кнопки')
    if btn:
        time.sleep(0.2)
        p.aim_screen(btn['cx'], btn['cy'], 0.0)
        time.sleep(1.5)
        fill = p.b.js("""(() => { const el = document.querySelector('.init-select__button');
            if (!el) return null;
            const hold = Number(getComputedStyle(el).getPropertyValue('--hold') || 0);
            const before = getComputedStyle(el, '::before');
            return { hold, width: parseFloat(before.width), left: before.left,
                     box: el.getBoundingClientRect().width }; })()""")
        cdp.check(rep, 'кнопка закрашивается слева направо по удержанию',
                  bool(fill) and 0.05 < fill['hold'] < 0.9
                  and abs(fill['width'] - fill['box'] * fill['hold']) <= 8 and fill['left'] == '0px',
                  f"прогресс {fill['hold']:.2f}, ширина {fill['width']:.0f} из {fill['box']:.0f}" if fill else '')
        ok = cdp.wait_for(lambda: p.b.js(PATH) == '/workouts', 8)
        cdp.check(rep, 'удержание на кнопке открывает тренировки', bool(ok), p.b.js(PATH))

    # на списке тренировок голос подсказывает, что тут выбирают
    ok = cdp.wait_for(lambda: 'цель тренировки' in ' '.join(said(p)).lower(), 10)
    cdp.check(rep, 'список тренировок проговаривает «выберите цель тренировки»',
              bool(ok), str(said(p)[-3:]))

    # 5. перезагрузка главной снова ведёт на знакомство
    p.b.open(BASE + "/")
    ok = p.b.wait_js(PATH + " === '/init/loading'", 20)
    cdp.check(rep, 'перезагрузка главной снова открывает знакомство', bool(ok), p.b.js(PATH))
    cdp.check(rep, 'после перезагрузки шаг загрузки на месте',
              bool(p.b.wait_js("!!document.querySelector('.init-loading__title')", 10)))
    cdp.check(rep, 'загрузка не запоминается',
              p.b.js("localStorage.getItem('fitaura.intro')") is None)


AUDIO_TRACE = """
/* Что реально зазвучало: Web Audio запускает буфер — значит звук пошёл.
   Так проверяется серверный путь: браузерный синтезатор при нём не участвует. */
(() => {
  window.__audio = [];
  const origStart = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function (...args) {
    window.__audio.push(this.buffer ? Math.round(this.buffer.duration * 100) / 100 : 0);
    return origStart.apply(this, args);
  };
})();
"""


def server_speech(report):
    """Речь с сервера: фраза синтезируется системным голосом и играется через Web Audio.

    Браузерный синтезатор у части сборок Chrome молчит (звон слышно, голоса нет), поэтому
    основной путь — `/api/speech`: сервер отдаёт WAV, клиент проигрывает его как звук.
    Проверяем именно это: просим фразу через клиентский `saySequence` и смотрим, что в Web
    Audio стартовал буфер длиной в целую фразу, а браузерный синтезатор её не получил.
    """
    # PARK держит руку вне центра: иначе шаг «вытяните руку» уйдёт дальше сам
    p = tp.Pointer(report, extra=SPEECH + AUDIO_TRACE + PARK)
    try:
        p.b.open(BASE + "/init/point")
        if not p.b.wait_js("!!document.querySelector('.init__sound')", 25):
            cdp.check(report, 'на знакомстве есть кнопка звука', False)
            return
        box = p.b.js("""(() => { const el = document.querySelector('.init__sound');
            const b = el.getBoundingClientRect();
            return [b.left + b.width / 2, b.top + b.height / 2]; })()""")
        p.b.click(box[0], box[1])                    # настоящий жест: звук открыт
        time.sleep(2.0)                              # клиент успевает проверить сервер
        p.b.js("window.__audio = []")
        p.b.js("""(() => import('/sound.js')
            .then((m) => m.saySequence(['Проверка серверной речи'])))()""")

        def longest_buffer():
            values = p.b.js("JSON.stringify(window.__audio || [])")
            try:
                return max(json.loads(values) or [0])
            except Exception:
                return 0

        longest = cdp.wait_for(lambda: longest_buffer() or None, 25) or 0
        durations = p.b.js("JSON.stringify(window.__audio || [])")
        path = p.b.js("""(() => import('/sound.js')
            .then((m) => m.voiceReport().path))()""")
        cdp.check(report, 'фраза звучит через Web Audio (путь сервера)', longest >= 0.5,
                  f'longest={longest}, буферы {durations}, путь {path}')
        browser_said = p.b.js("JSON.stringify((window.__said || []).filter(Boolean))")
        cdp.check(report, 'серверную фразу браузерный синтезатор не получал',
                  'Проверка серверной речи' not in (browser_said or ''),
                  str(browser_said))
    finally:
        p.b.close()


def live_mediapipe(report):
    """Настоящий MediaPipe в браузере: модуль с CDN, WASM, модель с CDN и один кадр.

    Человека перед камерой в headless нет, поэтому важно, что связка живая: модель
    поднялась, `detectForVideo` вернул результат (пустой список поз — норма), а на экране
    всё это время висел индикатор со схемой мышц, кольцом и подписью.
    MediaPipe нужен WebGL даже на CPU, поэтому браузер запускается с программным WebGL.
    """
    browser = cdp.Browser(cdp.find_chrome(), extra_args=[
        "--enable-unsafe-swiftshader", "--use-gl=angle", "--use-angle=swiftshader"])
    try:
        browser.open(BASE + "/init/loading")
        if not browser.wait_js("!!document.querySelector('.init-loading__ring')", 20):
            cdp.check(report, 'шаг загрузки открылся', False)
            return
        seen = cdp.wait_for(lambda: browser.js("""(() => { const box = document.querySelector('.init-loading');
            return box ? box.getBoundingClientRect().width > 0 : false; })()"""), 20)
        cdp.check(report, 'пока модели грузятся, виден индикатор', bool(seen))

        inside = browser.js("""(() => {
          const box = document.querySelector('.init-loading-box') || document.querySelector('.init-loading');
          if (!box) return null;
          const anatomy = box.querySelector('.anatomy');
          const scale = box.querySelector('.init-loading__scale');
          const ring = box.querySelector('.init-loading__arc');
          const figure = anatomy ? anatomy.getBoundingClientRect() : null;
          const circle = scale ? scale.getBoundingClientRect() : null;
          return { zones: box.querySelectorAll('.anatomy__zone').length,
                   lit: box.querySelectorAll('.anatomy__zone--lit').length,
                   live: !!box.querySelector('.anatomy--live'),
                   figure: figure ? { w: Math.round(figure.width), h: Math.round(figure.height) } : null,
                   ring: circle ? { w: Math.round(circle.width), h: Math.round(circle.height) } : null,
                   stroke: ring ? getComputedStyle(ring).stroke : '' }; })()""")
        cdp.check(report, 'в индикаторе схема мышц с пульсирующими зонами',
                  bool(inside) and inside['zones'] > 20 and inside['lit'] > 20 and inside['live'],
                  f"зон {inside['zones']}, светятся {inside['lit']}" if inside else 'нет схемы')
        cdp.check(report, 'кольцо идёт вокруг схемы и зелёное',
                  bool(inside) and inside['ring'] and inside['figure']
                  and inside['ring']['w'] > inside['figure']['w']
                  and '52, 211, 153' in inside['stroke'],
                  f"кольцо {inside['ring']} против схемы {inside['figure']}" if inside else '')

        # проценты: ставим состояние загрузки в стор и смотрим, что нарисовалось
        # (повторяем в опросе: пока приложение ещё поднимается, стора может не быть)
        setter = """(() => {
          const app = document.querySelector('#app');
          const pinia = app && app.__vue_app__ && app.__vue_app__.config.globalProperties.$pinia;
          if (pinia) pinia.state.value.pointer.loading = { stage: 'model', progress: 0.42 };
        })()"""

        def percent_shown():
            browser.js(setter)
            text = browser.js("""(() => { const el = document.querySelector('.init-loading__text');
                return el ? el.textContent.trim() : ''; })()""")
            return '42' in (text or '')

        cdp.check(report, 'индикатор показывает проценты загрузки',
                  bool(cdp.wait_for(percent_shown, 8)), '42 %')
        arc = browser.js("""(() => {
          const arc = document.querySelector('.init-loading__arc');
          const text = document.querySelector('.init-loading__text');
          if (!arc || !text) return null;
          const st = getComputedStyle(arc);
          return { text: text.textContent.trim(), dash: st.strokeDasharray,
                   offset: st.strokeDashoffset, spin: st.animationName }; })()""")
        cdp.check(report, 'кольцо заполняется по прогрессу, без вращения',
                  bool(arc) and arc['dash'] == '1px' and arc['offset'] != '0px' and arc['spin'] == 'none',
                  f"dash {arc['dash']}, offset {arc['offset']}, анимация {arc['spin']}" if arc else '')
        browser.js("""(() => {
          const app = document.querySelector('#app');
          const pinia = app && app.__vue_app__ && app.__vue_app__.config.globalProperties.$pinia;
          if (pinia) pinia.state.value.pointer.loading = { stage: '', progress: 0 };
        })()""")

        browser.js("""(() => {
          window.__mp = { stage: 'start' };
          (async () => {
            try {
              const { FilesetResolver, PoseLandmarker } = await import('@mediapipe/tasks-vision');
              const fileset = await FilesetResolver.forVisionTasks(
                'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21/wasm');
              window.__mp.stage = 'wasm';
              const model = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker'
                + '/pose_landmarker_lite/float16/1/pose_landmarker_lite.task';
              const opts = (d) => ({ baseOptions: { modelAssetPath: model, delegate: d },
                                     runningMode: 'VIDEO', numPoses: 1 });
              let lm = null;
              try { lm = await PoseLandmarker.createFromOptions(fileset, opts('GPU')); }
              catch { lm = await PoseLandmarker.createFromOptions(fileset, opts('CPU')); }
              window.__mp.stage = 'model';
              const c = document.createElement('canvas');
              c.width = 320; c.height = 240;
              c.getContext('2d').fillRect(0, 0, 320, 240);
              const res = lm.detectForVideo(c, performance.now());
              window.__mp.result = { poses: (res.landmarks || []).length };
              window.__mp.stage = 'done';
              lm.close();
            } catch (e) {
              window.__mp.stage = 'error';
              window.__mp.error = String(e).slice(0, 200);
            }
          })();
        })()""")
        done = cdp.wait_for(lambda: browser.js("window.__mp.stage") in ('done', 'error'), 120)
        cdp.check(report, 'MediaPipe в браузере поднимается и считает кадр (модель с CDN)',
                  browser.js("window.__mp.stage") == 'done',
                  browser.js("JSON.stringify(window.__mp)") or '')

        # запасная копия модели на своём сервере: нужна, когда CDN недоступен
        import urllib.request
        try:
            with urllib.request.urlopen(BASE + '/models/pose_landmarker_lite.task', timeout=20) as resp:
                head = resp.read(64)
                size = int(resp.headers.get('content-length') or 0)
            cdp.check(report, 'запасная копия модели лежит на своём сервере',
                      resp.status == 200 and size > 5_000_000 and len(head) == 64, f'{size} байт')
        except Exception as err:                      # noqa: BLE001
            cdp.check(report, 'запасная копия модели лежит на своём сервере', False, str(err))
    finally:
        browser.close()


def main():
    report = {"fails": []}
    p = tp.Pointer(report, extra=SPEECH + NO_SERVER_SPEECH + PARK + SLOW_CAMERA)
    try:
        test_flow(p)
    finally:
        p.close()

    print("проверяю настоящий MediaPipe в браузере (модель и WASM):")
    live_mediapipe(report)
    server_speech(report)

    if report["fails"]:
        print(f"\nпровалено: {len(report['fails'])}")
        return 1
    print("\nзнакомство с камерой: все проверки пройдены")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
