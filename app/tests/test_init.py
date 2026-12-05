"""Знакомство с камерой: четыре шага своими адресами и переход к тренировкам.

Камеру и распознавание подменяем так же, как в `test_pointer.py` (берём оттуда заглушку
и класс `Pointer`), поэтому проверяется настоящий путь: главная → загрузка → рука в
центре экрана → обводка точек → кнопка → `/workouts`. Рядом — настоящий MediaPipe в
отдельном браузере: модель с CDN, человеку перед камерой он не нужен, важно, что связка
живая и что индикатор загрузки показывает схему мышц в кольце. Сервер должен быть запущен.
"""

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

LIVE = """
window.__liveCalls = 0;
window.__livePose = {
  detect(el) {
    window.__liveCalls++;
    const p = window.__pose;
    return { detected: !!p.on, landmarks: p.on ? window.__skeleton() : null,
             width: 320, height: 240 };
  },
  close() {},
};
"""

SPEECH = """
window.__said = [];
const said = window.__said;
const voiceStub = {
  speaking: false,
  pending: false,
  getVoices: () => [],
  cancel() {},
  speak(u) {
    said.push(String(u.text));
    setTimeout(() => { if (u.onend) u.onend(); }, 0);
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
    p.b.open(BASE + "/vue/")
    ok = p.b.wait_js(PATH + " === '/vue/init/loading'", 20)
    cdp.check(rep, 'главная открывает шаг загрузки', bool(ok), p.b.js(PATH))
    cdp.check(rep, 'на загрузке схема мышц в кольце и подпись',
              p.b.js("!!document.querySelector('.init-loading__ring')")
              and caption(p, '.init-loading__title') == 'Запускаем распознавание',
              caption(p, '.init-loading__title'))
    steps = p.b.js("document.querySelectorAll('.init__step').length")
    cdp.check(rep, 'шаги отмечены счётчиком', steps == 4, f'шагов: {steps}')

    # 2. модели готовы — шаг уступает место руке
    ok = cdp.wait_for(lambda: p.b.js(PATH) == '/vue/init/point', 25)
    cdp.check(rep, 'после загрузки моделей открывается шаг с рукой', bool(ok), p.b.js(PATH))
    cdp.check(rep, 'шаг просит вытянуть руку в центр',
              caption(p, '.init-point__title') == 'Вытяните руку в центр экрана',
              caption(p, '.init-point__title'))
    cdp.check(rep, 'голос зовёт руку в центр',
              'вытяните руку в центр' in ' '.join(said(p)).lower(), str(said(p)[:3]))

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
    cdp.check(rep, 'на сервер за инференсом не ходит',
              p.b.js("window.__poseCalls") == 0,
              f"/api/pose вызывался {p.b.js('window.__poseCalls')} раз")

    # рука в центре удерживается полсекунды — шаг переключается сам
    p.aim(0.50, 0.50, 0.8)
    ok = cdp.wait_for(lambda: p.b.js(PATH) == '/vue/init/circle', 8)
    cdp.check(rep, 'рука в центре переключает на обводку', bool(ok), p.b.js(PATH))

    # 3. обводка точек
    cdp.check(rep, 'шаг просит обвести точки',
              caption(p, '.init-circle__title') == 'Обведите точки', caption(p, '.init-circle__title'))
    fig = p.b.js("""(() => { const el = document.querySelector('.trace-figure__svg');
        if (!el) return null; const r = el.getBoundingClientRect(); return { w: r.width, h: r.height }; })()""")
    cdp.check(rep, 'фигура — две трети высоты экрана',
              bool(fig) and abs(fig['h'] - H * 2 / 3) <= 6, f"{fig['h']:.0f} при 2/3 от {H}")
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
    ok = cdp.wait_for(lambda: p.b.js(PATH) == '/vue/init/select', 8)
    cdp.check(rep, 'обводка переключает на кнопку', bool(ok), p.b.js(PATH))

    # 4. кнопка: её нажимает указатель, заливка идёт слева направо
    cdp.check(rep, 'шаг просит нажать кнопку',
              caption(p, '.init-select__title') == 'Нажмите кнопку', caption(p, '.init-select__title'))
    cdp.check(rep, 'голос просит нажать кнопку',
              'пару секунд' in ' '.join(said(p)).lower(), str(said(p)[-2:]))
    btn = p.b.js("""(() => { const el = document.querySelector('.init-select__button');
        if (!el) return null; el.scrollIntoView({ block: 'center' });
        const r = el.getBoundingClientRect();
        return { cx: r.left + r.width / 2, cy: r.top + r.height / 2, w: r.width, h: r.height,
                 onScreen: r.top >= 0 && r.bottom <= innerHeight }; })()""")
    cdp.check(rep, 'кнопка крупная и видна целиком',
              bool(btn) and btn['onScreen'] and btn['w'] >= 300 and btn['h'] >= 80,
              f"{btn['w']:.0f}×{btn['h']:.0f}" if btn else 'нет кнопки')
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
        ok = cdp.wait_for(lambda: p.b.js(PATH) == '/vue/workouts', 8)
        cdp.check(rep, 'удержание на кнопке открывает тренировки', bool(ok), p.b.js(PATH))

    # 5. перезагрузка главной снова ведёт на знакомство
    p.b.open(BASE + "/vue/")
    ok = p.b.wait_js(PATH + " === '/vue/init/loading'", 20)
    cdp.check(rep, 'перезагрузка главной снова открывает знакомство', bool(ok), p.b.js(PATH))
    cdp.check(rep, 'после перезагрузки шаг загрузки на месте',
              bool(p.b.wait_js("!!document.querySelector('.init-loading__title')", 10)))
    cdp.check(rep, 'загрузка не запоминается',
              p.b.js("localStorage.getItem('fitaura.intro')") is None)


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
        browser.open(BASE + "/vue/init/loading")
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
    p = tp.Pointer(report, extra=LIVE + SPEECH + PARK + SLOW_CAMERA)
    try:
        test_flow(p)
    finally:
        p.close()

    print("проверяю настоящий MediaPipe в браузере (модель и WASM):")
    live_mediapipe(report)

    if report["fails"]:
        print(f"\nпровалено: {len(report['fails'])}")
        return 1
    print("\nзнакомство с камерой: все проверки пройдены")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
