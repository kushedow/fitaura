"""Указатель рукой: живая проверка в настоящем браузере.

Камеру подменяем потоком с холста, ответ `/api/pose` — скелетом, который строим сами:
так проверяются отрисовка, рабочая зона, сглаживание, подсветка, удержание и клик без
человека перед камерой. Сервер должен быть запущен (как для `test_web.sh`);
адрес — `FITAURA_URL`, по умолчанию `http://127.0.0.1:8765`.

Геометрию берём из самого компонента: `BOX` (рабочая зона кадра) вычитывается из
`HandPointer.js`, поэтому тест не разойдётся с ним, если зону подкрутят.
"""

import os
import re
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import cdp  # noqa: E402

BASE = os.environ.get("FITAURA_URL", "http://127.0.0.1:8765").rstrip("/")
VUE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "static", "vue")

# Камера — поток с холста (на нём стоит неподвижная картинка, содержимое не важно).
# Скелет: левая рука — указатель, её запястье мы и двигаем; плечи на y = 0.60,
# правая рука висит ниже и дальше (z = 0), поэтому не должна перебивать указатель.
INIT = r"""
(() => {
  const c = document.createElement('canvas');
  c.width = 320; c.height = 240;
  const g = c.getContext('2d');
  g.fillStyle = '#16324a'; g.fillRect(0, 0, 320, 240);
  const stream = c.captureStream(15);
  const fake = { getUserMedia: async () => stream, enumerateDevices: async () => [] };
  try { Object.defineProperty(navigator, 'mediaDevices', { value: fake, configurable: true }); }
  catch (e) { navigator.mediaDevices.getUserMedia = fake.getUserMedia; }

  window.__poseCalls = 0;
  window.__pose = { on: true, x: 0.5, y: 0.5, z: -0.4 };

  // Скелет по текущей позе руки: отсюда его берут и заглушка сервера,
  // и браузерный детектор (`window.__livePose` в test_init.py).
  window.__skeleton = () => {
    const p = window.__pose;
    const lm = [];
    for (let i = 0; i < 33; i++) lm.push([0.5, 0.5, 0, 0.2]);
    const set = (i, x, y, z, v) => { lm[i] = [x, y, z, v]; };
    // Левая рука — указатель: плечо и локоть видны, кисть там, куда её навели.
    set(11, 0.40, 0.60, 0, 0.95); set(13, 0.44, 0.58, 0, 0.95);
    set(15, p.x, p.y, p.z, p.on ? 0.95 : 0.1);
    set(19, p.x, p.y, p.z, p.on ? 0.95 : 0.1);
    // Правая рука — опущенная помеха: висит ниже плеча и дальше от камеры.
    set(12, 0.60, 0.60, 0, 0.95); set(14, 0.62, 0.78, 0, 0.95);
    set(16, 0.62, 0.95, 0, 0.95); set(20, 0.62, 0.97, 0, 0.95);
    return lm;
  };

  const orig = window.fetch;
  window.fetch = async (url, opts) => {
    if (String(url).indexOf('/api/pose') >= 0) {
      window.__poseCalls++;
      const p = window.__pose;
      return new Response(JSON.stringify({ detected: !!p.on, landmarks: p.on ? window.__skeleton() : null,
                                           width: 320, height: 240, infer_ms: 12,
                                           mode: 'stream' }),
                          { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return orig(url, opts);
  };
})();
"""

# Границы нарисованного круга в координатах экрана.
RING = """(() => {
  const c = document.querySelector('.hand-pointer__canvas');
  if (!c) return null;
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  const dpr = window.devicePixelRatio || 1;
  let minX = 1e9, maxX = -1, minY = 1e9, maxY = -1, sx = 0, sy = 0, n = 0;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] < 20) continue;
    const p = i / 4, x = p % c.width, y = (p / c.width) | 0;
    minX = Math.min(minX, x); maxX = Math.max(maxX, x);
    minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    sx += x; sy += y; n++;
  }
  if (!n) return null;
  return { minX: minX / dpr, maxX: maxX / dpr, minY: minY / dpr, maxY: maxY / dpr,
           cx: sx / n / dpr, cy: sy / n / dpr, n,
           W: window.innerWidth, H: window.innerHeight };
})()"""

GREEN = """(() => {
  const c = document.querySelector('.hand-pointer__canvas');
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let n = 0;
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i], g = d[i + 1], b = d[i + 2], a = d[i + 3];
    if (a > 60 && g > 120 && g > r + 40 && g > b + 20) n++;
  }
  return n;
})()"""


BOX_JS = """(() => {
  const el = document.querySelector('.hand-pointer__canvas');
  const raw = el ? el.dataset.box : '';
  return raw ? raw.split(',').map(Number) : null;
})()"""

# Точка без кликабельного под ней, и такая же в 180 px правее: на ней проверяем
# сглаживание и снятие подсветки, не рискуя нажать кнопку или фильтр.
FREE_JS = """(() => {
  const C = 'a, button, [role="button"], input, select, textarea, [data-pointer-click]';
  const free = (x, y) => { const el = document.elementFromPoint(x, y);
    return el && !el.closest(C); };
  for (let y = 40; y < innerHeight - 40; y += 16) {
    for (let x = 40; x < innerWidth - 220; x += 16) {
      if (free(x, y) && free(x + 180, y)) return { x, y };
    }
  }
  return null;
})()"""


class Pointer:
    """Браузер с открытым указателем: наведение, чтение круга, включение и выключение."""

    def __init__(self, report, extra=''):
        self.report = report
        self.b = cdp.Browser(cdp.find_chrome(), INIT + (extra or ''))

    def open(self):
        self.b.open(BASE + "/vue/workouts")
        if not self.b.wait_js("!!document.querySelector('.hand-pointer__canvas')", 20):
            raise SystemExit("указатель не отрисовался")
        self.park()
        return self.b.js("window.innerWidth"), self.b.js("window.innerHeight")

    def park(self):
        """Убрать руку из кадра: пока тест думает, курсор ничего не нажмёт.

        Именно убрать, а не увести в угол: кадр за краем зоны расширял бы рабочую зону
        и сдвигал отображение, на котором держатся проверки краёв.
        """
        self.b.js("window.__pose = { on: false, x: 0.5, y: 0.5, z: -0.4 }")

    def restart(self):
        """Перезагрузить экран: рабочая зона и счётчики начинаются заново."""
        url = self.b.js("location.href")
        self.b.open(url)
        if not self.b.wait_js("!!document.querySelector('.hand-pointer__canvas')", 20):
            raise SystemExit("экран не открылся заново")
        if not self.b.wait_js("window.__poseCalls > 2 || window.__liveCalls > 2", 15):
            raise SystemExit("указатель не включился заново")
        self.park()
        return self

    def calibrate(self):
        """Замерить отображение кадра в экран: рабочая зона могла расшириться.

        Отображение линейно по каждой оси, поэтому двух замеров хватает: берём точки
        кадра и смотрим, где нарисовался круг. Дальше в тесте наводимся по экрану через
        найденные коэффициенты, а не через константы компонента.
        """
        a = self.aim(0.30, 0.45, 0.8)
        bx = self.aim(0.50, 0.45, 0.8)
        by = self.aim(0.30, 0.65, 0.8)
        if not (a and bx and by):
            raise SystemExit("круг не рисуется: нечего калибровать")
        self.sx = (bx['cx'] - a['cx']) / 0.20          # px экрана на единицу кадра
        self.sy = (by['cy'] - a['cy']) / 0.20
        self.ax, self.ay = a['cx'] - self.sx * 0.30, a['cy'] - self.sy * 0.45
        return self

    def aim(self, x, y, settle=0.55):
        """Навести руку в точку кадра (x, y в 0…1) и дать курсору доехать."""
        self.b.js(f"window.__pose = {{ on: true, x: {x:.4f}, y: {y:.4f}, z: -0.4 }}")
        time.sleep(settle)
        return self.b.js(RING)

    def aim_screen(self, cx, cy, settle=0.55):
        """Навести на точку экрана через замеренное отображение (см. calibrate)."""
        raw_x = (cx - self.ax) / self.sx
        raw_y = (cy - self.ay) / self.sy
        return self.aim(min(0.995, max(0.005, raw_x)), min(0.995, max(0.005, raw_y)), settle)

    def free_point(self):
        """Точка экрана без кликабельного под ней (и в 180 px правее)."""
        return self.b.js(FREE_JS)

    def box_now(self):
        """Рабочая зона, как её посчитал компонент: привязана к плечам."""
        return self.b.js(BOX_JS)

    def close(self):
        self.b.close()


def test_activation(p, W, H):
    """Указатель поднимается сам при открытии экрана и держит 20 кадров в секунду."""
    rep = p.report
    cdp.check(rep, 'указатель включается сам, без нажатия кнопки',
              bool(p.b.wait_js("window.__poseCalls > 2", 12)),
              f"вызовов: {p.b.js('window.__poseCalls')}")
    cdp.check(rep, 'в разметке только холст и скрытый источник кадров',
              p.b.js("!!document.querySelector('.hand-pointer__canvas')")
              and p.b.js("!!document.querySelector('.hand-pointer__source')"))
    n0 = p.b.js("window.__poseCalls")
    time.sleep(1.0)
    n1 = p.b.js("window.__poseCalls")
    cdp.check(rep, 'частота ≈ 20 кадров в секунду', 15 <= n1 - n0 <= 26, f'{n1 - n0} к/с')


def test_no_panel(p):
    """Панели в углу нет: ни превью камеры, ни подсказки, ни кнопки «выключить»."""
    rep = p.report
    left = p.b.js("""(() => ['hand-pointer__toggle', 'hand-pointer__preview',
        'hand-pointer__hint', 'hand-pointer__blocked', 'hand-pointer__speed']
        .filter((c) => document.querySelector('.' + c)))()""")
    cdp.check(rep, 'в правом нижнем углу ничего не осталось', left == [], str(left))


def test_reach(p, W, H):
    """Края экрана достижимы: рука не достаёт до краёв кадра, а экран должен быть весь."""
    rep = p.report
    # зона привязывается к плечам на первом кадре с рукой, а рука после park() убрана
    p.aim(0.5, 0.5, 0.6)
    box = p.box_now()
    cdp.check(rep, 'рабочая зона привязана к плечам и видна в разметке', bool(box), str(box))
    if not box:
        return
    x0, x1, y0, y1 = box
    # низ зоны — ровно настолько ниже плеч, насколько руке разрешено опускаться
    cdp.check(rep, 'низ зоны совпадает с допуском опускания кисти',
              abs(y1 - 0.82) < 0.03, f'y1={y1:.2f} при плечах 0.60')
    low = p.aim(0.50, y1)                      # кисть ниже плеча (плечо на 0.60)
    cdp.check(rep, 'низ экрана достижим кистью ниже плеча', bool(low),
              f"низ круга {low['maxY']:.0f} при экране {H}" if low else 'круга нет')
    cdp.check(rep, 'круг доходит до нижнего края', bool(low) and low['maxY'] >= H - 30,
              f"низ {low['maxY']:.0f} из {H}")
    right = p.aim(x0, 0.30)
    cdp.check(rep, 'правый край достижим', bool(right) and right['maxX'] >= W - 30,
              f"право {right['maxX']:.0f} из {W}" if right else 'круга нет')
    left = p.aim(x1, 0.30)
    cdp.check(rep, 'левый край достижим', bool(left) and left['minX'] <= 30,
              f"лево {left['minX']:.0f}" if left else 'круга нет')
    top = p.aim(0.50, y0)
    cdp.check(rep, 'верхний край достижим', bool(top) and top['minY'] <= 30,
              f"верх {top['minY']:.0f}" if top else 'круга нет')

    # за краем кадра по горизонтали — прижимается к краю, а не уезжает за экран
    far = p.aim(0.02, 0.72)
    cdp.check(rep, 'за краем кадра курсор прижат к экрану',
              bool(far) and far['maxY'] <= H + 1 and far['maxX'] <= W + 1,
              f"x≤{far['maxX']:.0f}, y≤{far['maxY']:.0f}" if far else 'круга нет')
    z = p.b.js("""(() => { const c = document.querySelector('.hand-pointer__canvas');
        const st = getComputedStyle(c);
        return { z: +st.zIndex, events: st.pointerEvents }; })()""")
    cdp.check(rep, 'круг поверх страницы и не перехватывает клики',
              bool(z) and z['z'] >= 40 and z['events'] == 'none',
              f"z {z['z']}, pointer-events {z['events']}" if z else 'нет холста')


def test_arm_shape(p):
    """Курсор двигает рука не ниже плеча: опущенная — нет. Согнутая в локте — двигает."""
    rep = p.report
    c = p.aim(0.45, 0.55, 0.6)
    cdp.check(rep, 'рука в кадре ведёт курсор', bool(c),
              f"пикселей: {c['n']}" if c else 'круга нет')

    low = p.aim(0.50, 0.95, 0.6)               # кисть на 0.35 ниже плеча: рука опущена
    cdp.check(rep, 'опущенная рука: курсора нет', low is None or low['n'] == 0,
              f"пикселей: {low['n']}" if low else 'пусто')

    cdp.check(rep, 'подняли руку — курсор вернулся', bool(p.aim(0.45, 0.55, 0.6)))


def test_smoothing(p):
    """Между кадрами распознавания курсор догоняет цель плавно, без прыжков и перелёта."""
    rep = p.report
    W, H = p.b.js("window.innerWidth"), p.b.js("window.innerHeight")
    hop = 180
    spot = p.free_point()
    cdp.check(rep, 'на экране есть пустое место для проверки', bool(spot), str(spot))
    if not spot:
        return
    a = p.aim_screen(spot['x'], spot['y'], 0.7)
    cdp.check(rep, 'курсор ставится по руке сразу', bool(a),
              f"({a['cx']:.0f},{a['cy']:.0f})" if a else 'нет круга')
    p.aim_screen(spot['x'] + hop, spot['y'], 0.0)
    track, t0 = [], time.time()
    while time.time() - t0 < 0.6:
        c = p.b.js(RING)
        if c:
            track.append(c['cx'] - a['cx'])
        time.sleep(0.025)
    leaps = [round(y - x) for x, y in zip(track, track[1:])]
    cdp.check(rep, 'кадры распознавания склеены в движение',
              len(track) > 8 and sum(1 for v in leaps if v > 1) >= 5,
              f'{sum(1 for v in leaps if v > 1)} шагов движения за 0.6 с')
    cdp.check(rep, 'ни один кадр не проскакивает больше половины пути',
              max(leaps) < 0.55 * hop, f'макс шаг {max(leaps)} из {hop} px')
    cdp.check(rep, 'курсор доезжает до цели без перелёта', abs(track[-1] - hop) < 4,
              f'{track[-1]:.0f} px из {hop}')


def test_hover_and_click(p):
    """Подсветка цели под кругом, снятие подсветки и клик после удержания."""
    rep = p.report
    box = p.b.js("""(() => { const el = document.querySelector('[data-pointer-click]');
        if (!el) return null; const r = el.getBoundingClientRect();
        return { cx: r.left + r.width / 2, cy: r.top + Math.min(r.height / 2, 60) }; })()""")
    cdp.check(rep, 'карточка отмечена как цель указателя', bool(box))
    if not box:
        return
    p.aim_screen(box['cx'], box['cy'], 0.45)
    hovered = p.b.js("""(() => { const el = document.querySelector('.hand-pointer-hover');
        if (!el) return null; const st = getComputedStyle(el);
        return { tag: el.tagName, card: el.hasAttribute('data-pointer-click'),
                 outline: st.outlineStyle + ' ' + st.outlineWidth,
                 shadow: st.boxShadow.slice(0, 22), transform: st.transform }; })()""")
    cdp.check(rep, 'под рукой объект подсвечивается', bool(hovered) and hovered['card'],
              f"{hovered['tag']}, контур {hovered['outline']}" if hovered else 'нет подсветки')
    cdp.check(rep, 'подсветка видна: контур, свечение, увеличение',
              bool(hovered) and hovered['outline'].startswith('solid') and hovered['shadow'] != 'none',
              f"тень {hovered['shadow']}, {hovered['transform']}" if hovered else '')

    # уводим руку в пустое место — подсветка снимается, прогресс начинается заново
    spot = p.free_point()
    p.aim_screen(spot['x'], spot['y'], 0.5)
    gone = p.b.js("""(() => { const el = document.querySelector('[data-pointer-click]');
        const st = getComputedStyle(el);
        return { cls: (' ' + el.className + ' ').indexOf(' hand-pointer-hover ') >= 0,
                 any: !!document.querySelector('.hand-pointer-hover'),
                 outline: st.outlineStyle }; })()""")
    cdp.check(rep, 'ушла рука — подсветка снята', not gone['cls'] and not gone['any'],
              f"класс {gone['cls']}, осталось {gone['any']}")
    cdp.check(rep, 'стили карточки вернулись', gone['outline'] == 'none', f"контур {gone['outline']}")

    # возвращаемся на карточку: сначала прицеливание, закрашивание — только после него
    url = p.b.js("location.pathname")
    p.aim_screen(box['cx'], box['cy'], 0.0)
    time.sleep(0.35)
    cdp.check(rep, 'круг нарисован в точке, куда показывает рука',
              (p.b.js(RING) or {}).get('n', 0) > 300, f"пикселей: {(p.b.js(RING) or {}).get('n')}")
    t0 = time.time()
    green = p.b.js(GREEN)
    cdp.check(rep, 'закрашивание не начинается сразу: 0,35 с на цели — кольца нет',
              green < 30, f'зелёных пикселей: {green}')

    # рука дёрнулась на 70 px — прицел начинается заново
    p.aim_screen(box['cx'] + 70, box['cy'], 0.0)
    time.sleep(0.45)
    green = p.b.js(GREEN)
    cdp.check(rep, 'дрожание сбрасывает прицел: после рывка кольца ещё нет',
              green < 30, f'зелёных пикселей: {green}')
    jig = time.time()

    time.sleep(1.15)                       # 0.7 с прицела + запас на закрашивание
    green = p.b.js(GREEN)
    cdp.check(rep, 'после прицеливания кольцо растёт', green and green > 100,
              f'зелёных пикселей: {green}')

    time.sleep(max(0.0, 2.05 - (time.time() - jig)))
    cdp.check(rep, 'до 3,2 с клика ещё нет', p.b.js("location.pathname") == url,
              p.b.js("location.pathname"))
    ok = cdp.wait_for(lambda: p.b.js("location.pathname") != url, 6)
    cdp.check(rep, 'прицеливание 0,7 с + закрашивание 2,5 с нажали карточку', bool(ok),
              f"{time.time() - jig:.1f} с после рывка, {p.b.js('location.pathname')}")
    # клик открыл программу — там указатель должен подняться сам
    p.b.wait_js("!!document.querySelector('.hand-pointer__canvas')", 10)
    calls = p.b.js("window.__poseCalls")
    time.sleep(0.8)
    cdp.check(rep, 'на странице программы указатель тоже работает',
              p.b.js("window.__poseCalls") - calls >= 5,
              f"+{p.b.js('window.__poseCalls') - calls} кадров на {p.b.js('location.pathname')}")


def test_hold_only(p):
    """Нажатие — только удержанием: быстрый рывок руки к камере ничего не нажимает."""
    rep = p.report
    p.b.open(BASE + "/vue/workouts")
    if not p.b.wait_js("!!document.querySelector('.hand-pointer__canvas')", 20):
        cdp.check(rep, 'экран тренировок открылся', False)
        return
    p.restart().calibrate()
    box = p.b.js("""(() => { const el = document.querySelector('[data-pointer-click]');
        if (!el) return null; const r = el.getBoundingClientRect();
        return { cx: r.left + r.width / 2, cy: r.top + Math.min(r.height / 2, 60) }; })()""")
    if not box:
        cdp.check(rep, 'карточка на месте для проверки удержания', False)
        return
    url = p.b.js("location.pathname")

    # резкий рывок глубины: раньше это было «двойным тычком» и нажимало за 0.2 с
    p.aim_screen(box['cx'], box['cy'], 0.4)
    for _ in range(3):
        p.b.js("window.__pose.z = -0.95")
        time.sleep(0.08)
        p.b.js("window.__pose.z = -0.4")
        time.sleep(0.12)
    cdp.check(rep, 'рывок руки к камере ничего не нажимает',
              p.b.js("location.pathname") == url, p.b.js("location.pathname"))

    # а обычное удержание нажимает
    ok = cdp.wait_for(lambda: p.b.js("location.pathname") != url, 8)
    cdp.check(rep, 'удержание на карточке нажимает', bool(ok), p.b.js("location.pathname"))


# Камера без заглушки распознавания: серверный режим ходит на настоящий /api/pose.
CAMERA_ONLY = """
(() => {
  const c = document.createElement('canvas');
  c.width = 320; c.height = 240;
  c.getContext('2d').fillRect(0, 0, 320, 240);
  const stream = c.captureStream(15);
  Object.defineProperty(navigator, 'mediaDevices',
    { value: { getUserMedia: async () => stream }, configurable: true });
  window.__codes = [];
  const of = window.fetch;
  window.fetch = async (url, opts) => {
    const res = await of(url, opts);
    if (String(url).indexOf('/api/pose') >= 0) window.__codes.push(res.status);
    return res;
  };
})();
"""


def server_mode(report):
    """Серверный режим против настоящего сервера: указатель обязан остаться включённым.

    Так проверяется то, что ломалось на плитках и в категориях: только что прицепленное
    видео отдаёт `videoWidth = 0` несколько тактов, пустой кадр уходил на `/api/pose`,
    сервер отвечал 400 «empty image» — и указатель выключал себя на первом же такте,
    то есть жесты переставали работать именно на этих экранах.
    """
    browser = cdp.Browser(cdp.find_chrome(), CAMERA_ONLY)
    try:
        for route in ("/vue/workouts", "/vue/workouts/chill"):
            browser.open(BASE + route)
            if not browser.wait_js("!!document.querySelector('.hand-pointer__canvas')", 20):
                cdp.check(report, f'страница открылась: {route}', False)
                continue
            browser.js("window.__codes = []")
            ok = cdp.wait_for(lambda: browser.js("""(() => {
                const app = document.querySelector('#app');
                const p = app && app.__vue_app__ && app.__vue_app__.config.globalProperties.$pinia;
                return !!p && p.state.value.pointer.active && (window.__codes || []).length >= 3; })()"""), 20)
            state = browser.js("""(() => { const app = document.querySelector('#app');
                const p = app && app.__vue_app__ && app.__vue_app__.config.globalProperties.$pinia;
                const c = window.__codes || [];
                return JSON.stringify({ active: !!p && p.state.value.pointer.active,
                                        codes: c.slice(0, 3), bad: c.filter((x) => x !== 200).length }); })()""")
            cdp.check(report, f'указатель работает на {route}', bool(ok), str(state))
            cdp.check(report, f'ни одного пустого кадра на сервер ({route})',
                      browser.js("(window.__codes || []).every((c) => c === 200)"), str(state))
    finally:
        browser.close()


def main():
    report = {"fails": []}
    p = Pointer(report)
    try:
        W, H = p.open()
        print(f"    экран {W}×{H}")
        test_activation(p, W, H)
        test_no_panel(p)
        test_reach(p, W, H)
        test_arm_shape(p)
        p.restart().calibrate()       # рабочая зона расширилась — мерим отображение заново
        test_smoothing(p)
        test_hover_and_click(p)
        test_hold_only(p)
    finally:
        p.close()

    print("проверяю серверный режим против настоящего сервера:")
    server_mode(report)

    if report["fails"]:
        print(f"\nпровалено: {len(report['fails'])}")
        return 1
    print("\nуказатель рукой: все проверки пройдены")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
