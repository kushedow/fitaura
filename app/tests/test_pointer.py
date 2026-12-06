"""Указатель рукой: живая проверка в настоящем браузере.

Камеру подменяем потоком с холста, распознавание — заглушкой детектора (`window.__livePose`),
которая отдаёт скелет, построенный нами: так проверяются отрисовка, рабочая зона, сглаживание,
подсветка, удержание и клик без человека перед камерой. Серверного распознавания в
приложении нет, поэтому и заглушки `/api/pose` нет — есть проверка, что на сервер за
скелетом не ходят вовсе. Сервер должен быть запущен (как для `test_web.sh`);
адрес — `FITAURA_URL`, по умолчанию `http://127.0.0.1:8765`.

Геометрию берём из самого компонента: `BOX` (рабочая зона кадра) вычитывается из
`HandPointer.js`, поэтому тест не разойдётся с ним, если зону подкрутят.
"""

import os

# Тесты отключены по умолчанию: см. README.md, раздел «Тесты отключены».
if __name__ == "__main__" and os.environ.get("FITAURA_TESTS") != "1":
    print("тесты отключены — запустите с FITAURA_TESTS=1 (см. README.md)")
    raise SystemExit(0)

import json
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

  window.__pose = { on: true, x: 0.5, y: 0.5, z: -0.4 };

  // Скелет по текущей позе руки: отсюда его берёт подменённый детектор.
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

  // Подмена браузерного распознавания: серверного пути в приложении больше нет,
  // MediaPipe в headless человека не найдёт, а тест должен водить рукой.
  window.__liveCalls = 0;
  window.__livePose = {
    detect() {
      window.__liveCalls++;
      const p = window.__pose;
      return { detected: !!p.on, landmarks: p.on ? window.__skeleton() : null,
               width: 320, height: 240 };
    },
    close() {},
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
        self.b.open(BASE + "/workouts")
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
        if not self.b.wait_js("window.__liveCalls > 2", 15):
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


def test_auto_scroll(report):
    """Рука в верхней или нижней пятой части экрана листает страницу.

    Жеста скролла у указателя нет, а экран настроек длиннее окна. Проверяем оба края и
    одно исключение: если круг стоит на кликабельной цели, страница не едет — человек
    прицеливается, а не листает.
    """
    p = Pointer(report)
    try:
        p.b.open(BASE + "/settings")          # длинный экран: есть куда листать
        if not p.b.wait_js("!!document.querySelector('.settings__replays')", 25):
            cdp.check(report, 'экран настроек открылся', False)
            return
        p.calibrate()
        H = p.b.js("window.innerHeight")
        doc = p.b.js("document.documentElement.scrollHeight")
        cdp.check(report, 'экран настроек длиннее окна', doc > H + 200, f'документ {doc} при окне {H}')

        # низ экрана — листаем вниз
        p.aim_screen(1240, H - 20, 0.9)
        p.b.js("window.scrollTo(0, 0)")
        time.sleep(0.4)
        down = cdp.wait_for(lambda: (p.b.js("window.scrollY") or 0) > 120, 6)
        cdp.check(report, 'рука в нижней 1/5 — страница листается вниз', bool(down),
                  f"прокрутка: {p.b.js('window.scrollY')}")

        # верх экрана — листаем вверх до начала
        p.aim_screen(1240, 16, 0.9)
        up = cdp.wait_for(lambda: (p.b.js("window.scrollY") or 0) < 8, 6)
        cdp.check(report, 'рука в верхней 1/5 — страница листается вверх', bool(up),
                  f"прокрутка: {p.b.js('window.scrollY')}")

        # круг на кнопке в нижней зоне: прицеливание, а не скролл
        box = p.b.js("""(() => { const el = document.querySelector('.settings__save');
            const r = el.getBoundingClientRect();
            return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)]; })()""")
        p.b.js("window.scrollTo(0, 380)")     # кнопка «Сохранить» уедет в нижнюю зону
        time.sleep(0.5)
        box = p.b.js("""(() => { const el = document.querySelector('.settings__save');
            const r = el.getBoundingClientRect();
            return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2),
                    Math.round(r.top)]; })()""")
        if box and box[2] > H * 0.8:
            p.aim_screen(box[0], box[1], 0.9)
            y0 = p.b.js("window.scrollY")
            time.sleep(1.5)
            y1 = p.b.js("window.scrollY")
            cdp.check(report, 'на кнопке в нижней зоне страница не едет', abs((y1 or 0) - (y0 or 0)) < 6,
                      f'{y0} → {y1}')
        else:
            cdp.check(report, 'кнопка попала в нижнюю зону', False, f'её верх {box[2] if box else "—"}')
    finally:
        p.close()


CROSSED_ARMS = """
/* Скрещённые руки: переключаем кисти у того же синтетического скелета. */
window.__crossed = false;
const __baseBody = window.__skeletonBody;
window.__skeletonBody = () => {
  const lm = __baseBody();
  if (window.__crossed) {
    // кисти меняются местами: левая уходит к правому плечу, правая — к левому
    lm[15] = [0.56, 0.45, 0, 0.95]; lm[16] = [0.48, 0.45, 0, 0.95];
    lm[19] = [0.56, 0.45, 0, 0.95]; lm[20] = [0.48, 0.45, 0, 0.95];
  }
  return lm;
};
"""


def test_crossed_arms(report):
    """Жест «руки скрещены»: три секунды — то же, что нажатие «паузы».

    Проверяем то, ради чего жест и сделан: во время счёта указателя нет (круг мешал бы),
    а после скрещённых рук счёт останавливается и появляется круг, которым можно нажать
    «Начать». Заодно меряем сам курсор: 10 % высоты экрана, белый на 50 %, точка внутри.
    """
    browser = cdp.Browser(cdp.find_chrome(), INIT + LOCAL_BODY + CROSSED_ARMS)
    try:
        browser.open(BASE + "/exercise?training=morning&item=0")
        if not browser.wait_js("!!document.querySelector('.exercise')", 25):
            cdp.check(report, 'экран упражнения открылся', False)
            return

        def state():
            return browser.js("""(() => {
              const s = document.querySelector('#app').__vue_app__
                .config.globalProperties.$pinia.state.value.exercise;
              return JSON.stringify({ paused: s.paused, gesture: s.gesture,
                pointer: !!document.querySelector('.hand-pointer__canvas'),
                button: (document.querySelector('.exercise-tab__start') || {}).textContent?.trim() }); })()""")

        cdp.check(report, 'в паузе указатель рукой включён', '\"pointer\":true' in (state() or ''),
                  str(state()))
        browser.js("document.querySelector('.exercise-tab__start').click()")
        time.sleep(1.5)
        cdp.check(report, 'во время счёта указателя нет', '\"pointer\":false' in (state() or ''),
                  str(state()))

        # скрещиваем руки и держим: до трёх секунд счёт ещё идёт, потом встаёт
        browser.js("window.__crossed = true")
        early = cdp.wait_for(lambda: '"paused":true' in (state() or ''), 2.2)
        cdp.check(report, 'до трёх секунд жест не срабатывает', not early, str(state()))
        stopped = cdp.wait_for(lambda: '"paused":true' in (state() or ''), 8)
        after = state()
        cdp.check(report, 'скрещённые руки за 3 с останавливают упражнение', bool(stopped), str(after))
        cdp.check(report, 'после жеста включается управление указателем',
                  '"pointer":true' in (after or '') and '"button":"Начать"' in (after or ''),
                  str(after))

        # курсор: 10 % высоты экрана, белый на 50 %, точка 16 px внутри
        cursor = browser.js("""(() => {
          const c = document.querySelector('.hand-pointer__canvas');
          if (!c) return null;
          const dpr = window.devicePixelRatio || 1;
          const ctx = c.getContext('2d');
          const d = ctx.getImageData(0, 0, c.width, c.height).data;
          /* Круг ищем по его заливке: альфа 128 есть только у неё (точка внутри ярче,
             обводка плотнее, кольцо прогресса зелёное, стрелка автопрокрутки тоже ярче).
             Центр — середина самой широкой строки: сглаженные края соседних штрихов
             попадают в тот же диапазон альфы и растягивают обычный bounding box. */
          const rows = new Map();
          for (let i = 0; i < d.length; i += 4) {
            const a = d[i + 3];
            if (a < 110 || a > 150) continue;
            const p = i / 4, x = p % c.width, y = (p / c.width) | 0;
            const row = rows.get(y) || { min: 1e9, max: -1 };
            row.min = Math.min(row.min, x);
            row.max = Math.max(row.max, x);
            rows.set(y, row);
          }
          if (!rows.size) return null;
          let widest = 0, cy = 0, minX = 0, maxX = 0;
          for (const [y, row] of rows) {
            const width = row.max - row.min;
            if (width > widest) { widest = width; cy = y; minX = row.min; maxX = row.max; }
          }
          const cx = (minX + maxX) / 2;
          const at = (dx, dy = 0) => {
            const i = (Math.round(cy + dy * dpr) * c.width + Math.round(cx + dx * dpr)) * 4;
            return d[i + 3];
          };
          return { diameter: (maxX - minX) / dpr, share: (maxX - minX) / dpr / window.innerHeight,
                   dot: at(0), fill: at(11), edge: at(0, -30) };
        })()""")
        cdp.check(report, 'курсор размером 10 % высоты экрана',
                  bool(cursor) and abs(cursor['share'] - 0.10) <= 0.02,
                  f"{cursor['diameter']:.0f} px при окне {browser.js('window.innerHeight')}"
                  if cursor else 'курсора нет')
        cdp.check(report, 'круг белый на 50 %, точка внутри плотнее',
                  bool(cursor) and 110 <= (cursor['fill'] or 0) <= 145
                  and (cursor['dot'] or 0) >= 230,
                  f"заливка {cursor['fill']}, точка {cursor['dot']}" if cursor else '')
    finally:
        browser.close()


def test_icon_hover(report):
    """Наведение на иконку упражнения подсвечивает его мышцы на схеме карточки.

    Проверяем то, что видит человек: круг руки (и мышь тоже) над иконкой — на схеме
    пульсируют ровно те группы, которые упражнение тренирует; убрал круг — подсветка
    снялась. Наведение ловим `pointerenter`: указатель рукой шлёт его сам, поэтому
    подсветка работает и без мыши.
    """
    p = Pointer(report)
    try:
        p.b.open(BASE + "/workouts")
        if not p.b.wait_js("!!document.querySelector('.workout-card__icon')", 20):
            cdp.check(report, 'лента тренировок с иконками открылась', False)
            return
        p.calibrate()

        target = p.b.js("""(() => { const el = document.querySelectorAll('.workout-card__icon')[0];
            if (!el) return null;
            const r = el.getBoundingClientRect();
            return { cx: r.left + r.width / 2, cy: r.top + r.height / 2,
                     name: el.dataset.exercise }; })()""")
        if not target:
            cdp.check(report, 'иконка упражнения на карточке есть', False)
            return

        # руку сначала уводим на пустое место: по умолчанию она стоит в центре экрана
        # и может оказаться над иконкой
        p.aim(0.05, 0.95, 0.9)
        cdp.check(report, 'рука не над иконкой — подсветки нет',
                  p.b.wait_js("document.querySelectorAll('.anatomy__zone--pulse').length === 0", 8),
                  str(p.b.js("document.querySelectorAll('.anatomy__zone--pulse').length")))
        p.aim_screen(target['cx'], target['cy'], 0.9)
        cdp.check(report, 'круг руки над иконкой включает подсветку',
                  not p.b.wait_js("document.querySelectorAll('.anatomy__zone--pulse').length", 8) is None,
                  f"иконка «{target['name']}»")
        state = p.b.js("""(() => {
            const zones = [...document.querySelectorAll('.anatomy__zone--pulse')];
            const z = zones[0];
            return { count: zones.length,
                     groups: [...new Set(zones.map((el) => el.dataset.muscle))],
                     anim: z ? getComputedStyle(z).animationName : '' }; })()""")
        cdp.check(report, 'подсветились зоны именно этого упражнения',
                  bool(state) and state['count'] > 0
                  and set(state['groups']) <= {'quads', 'glutes', 'hamstrings', 'lower_back', 'abs',
                                              'chest', 'triceps', 'shoulders', 'biceps', 'forearms',
                                              'traps', 'calves', 'obliques'},
                  f"группы {state['groups'] if state else '—'}")
        cdp.check(report, 'зоны пульсируют', bool(state) and state['anim'] == 'anatomy-pulse',
                  f"анимация {state['anim'] if state else '—'}")

        # уводим круг на пустое место — подсветка снимается
        p.aim(0.05, 0.95, 0.9)
        cdp.check(report, 'круг ушёл — подсветка снялась',
                  p.b.wait_js("document.querySelectorAll('.anatomy__zone--pulse').length === 0", 8),
                  str(p.b.js("document.querySelectorAll('.anatomy__zone--pulse').length")))
    finally:
        p.close()


def test_activation(p, W, H):
    """Указатель поднимается сам при открытии экрана и держит 20 кадров в секунду."""
    rep = p.report
    cdp.check(rep, 'указатель включается сам, без нажатия кнопки',
              bool(p.b.wait_js("window.__liveCalls > 2", 15)),
              f"кадров распознано: {p.b.js('window.__liveCalls')}")
    cdp.check(rep, 'в разметке только холст и скрытый источник кадров',
              p.b.js("!!document.querySelector('.hand-pointer__canvas')")
              and p.b.js("!!document.querySelector('.hand-pointer__source')"))
    n0 = p.b.js("window.__liveCalls")
    time.sleep(1.0)
    n1 = p.b.js("window.__liveCalls")
    cdp.check(rep, 'частота ≈ 20 кадров в секунду', 15 <= n1 - n0 <= 26, f'{n1 - n0} к/с')
    cdp.check(rep, 'на сервер за распознаванием не ходит',
              p.b.js("""(() => !(performance.getEntriesByType('resource') || [])
                  .some((e) => e.name.indexOf('/api/pose') >= 0))()"""))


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
    calls = p.b.js("window.__liveCalls")
    time.sleep(0.8)
    cdp.check(rep, 'на открывшейся странице указатель тоже работает',
              p.b.js("window.__liveCalls") - calls >= 5,
              f"+{p.b.js('window.__liveCalls') - calls} кадров на {p.b.js('location.pathname')}")


def test_hold_only(p):
    """Нажатие — только удержанием: быстрый рывок руки к камере ничего не нажимает."""
    rep = p.report
    p.b.open(BASE + "/workouts")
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


# Считаем, что клиент отправил в /api/frame: нужны ключи запроса, а не ответ.
FRAME_PROBE = """
window.__frames = [];
const ofetch = window.fetch;
window.fetch = async (url, opts) => {
  const res = await ofetch(url, opts);
  if (String(url).indexOf('/api/frame') >= 0) {
    let body = {};
    try { body = JSON.parse(opts.body); } catch (err) { body = {}; }
    window.__frames.push({
      code: res.status,
      hasImage: Object.prototype.hasOwnProperty.call(body, 'image'),
      points: (body.landmarks || []).length,
      size: opts.body.length,
    });
  }
  return res;
};
"""


def exercise_client(report):
    """Экран упражнения: скелет считает браузер, на сервер уходят только точки.

    Проверяется то, что легко сломать: раньше на `/api/frame` уходил JPEG и сервер
    поднимал модель. Теперь распознавание в браузере (`pose-live.js`), а серверу
    достаются метрики, счётчики и журнал — значит в запросе должны быть `landmarks`
    и не должно быть `image`.
    """
    exercise_uuid = "31298eaf-3e52-53a4-af70-c695b2f87f87"

    # 1. по умолчанию сервера нет: считаем в браузере, на сервер не уходит ни кадр
    local = cdp.Browser(cdp.find_chrome(),
                        INIT + LOCAL_BODY + FRAME_PROBE + SPEECH_PROBE + NO_SERVER_SPEECH)
    try:
        local.open(BASE + "/exercise?exercise=38e233f3-b32c-5fc1-8ac0-87b2ef9165bb")
        if not local.wait_js("!!document.querySelector('.exercise')", 20):
            cdp.check(report, 'экран упражнения в локальном режиме открылся', False)
        else:
            time.sleep(2.0)
            started = local.js("""(() => { const p = document.querySelector('#app').__vue_app__
                .config.globalProperties.$pinia.state.value.exercise;
                return JSON.stringify({ local: p.local, running: p.running, frames: p.frames,
                  error: p.error || '' }); })()""")
            cdp.check(report, 'без сервера счёт идёт в браузере',
                      '"local":true' in (started or '') and '"running":true' in (started or ''),
                      str(started))
            # стойка -> присед 1.5 с -> стойка: фиксация в приседе теперь 1 с
            local.js("window.__body = 'squat'")
            time.sleep(1.5)
            local.js("window.__body = 'stand'")
            ok = cdp.wait_for(lambda: (local.js("""(() => { const p = document.querySelector('#app').__vue_app__
                .config.globalProperties.$pinia.state.value.exercise; return p.reps; })()""") or 0) >= 1, 6)
            reps = local.js("""(() => { const p = document.querySelector('#app').__vue_app__
                .config.globalProperties.$pinia.state.value.exercise; return p.reps; })()""")
            cdp.check(report, 'локальный счётчик засчитывает повтор', bool(ok), f'повторов: {reps}')

            # Один детектор на страницу: указатель берёт точки из стора, а не считает
            # своим `<video>` — два источника вперемешку ломают слежение MediaPipe.
            calls_before = local.js("window.__liveCalls")
            time.sleep(2.0)
            calls_after = local.js("window.__liveCalls")
            rate = ((calls_after or 0) - (calls_before or 0)) / 2.0
            cdp.check(report, 'скелет считает один детектор, а не два',
                      rate < 26, f'{rate:.0f} вызовов detect в секунду')

            # скорость распознавания: видно, сколько кадров в секунду реально доходит
            fps = local.js("""(() => {
                const el = document.querySelector('.stage__fps');
                const stage = document.querySelector('.stage');
                if (!el || !stage) return null;
                const r = el.getBoundingClientRect();
                const s = stage.getBoundingClientRect();
                return { text: el.textContent.trim(), value: parseInt(el.textContent, 10),
                         left: r.left - s.left, bottom: s.bottom - r.bottom,
                         halfWidth: r.left - s.left < s.width / 2,
                         lower: s.bottom - r.bottom < s.height / 2 }; })()""")
            cdp.check(report, 'в левом нижнем углу камеры видно кадры в секунду',
                      bool(fps) and (fps['value'] or 0) > 0 and 'к/с' in (fps['text'] or '')
                      and fps['halfWidth'] and fps['lower'],
                      f"{fps['text']} на {fps['left']:.0f} px слева, {fps['bottom']:.0f} px снизу"
                      if fps else 'нет плашки')
            cdp.check(report, 'в локальном режиме на сервер не уходит ни кадр',
                      local.js("(window.__frames || []).length") == 0,
                      f"кадров на сервер: {local.js('(window.__frames || []).length')}")

            # Звук: браузер не даёт его до жеста — значит должна быть кнопка,
            # а после нажатия подсказки обязаны зазвучать (проверяем подменой синтезатора).
            cdp.check(report, 'пока жеста не было, видна кнопка включения звука',
                      local.js("!!document.querySelector('.stage__sound')"))
            # клик настоящий (Input.dispatchMouseEvent): только такие события браузер
            # считает активацией и только после них даёт синтезатору говорить
            box = local.js("""(() => { const el = document.querySelector('.stage__sound');
                if (!el) return null; const b = el.getBoundingClientRect();
                return [b.left + b.width / 2, b.top + b.height / 2]; })()""")
            if box:
                local.click(box[0], box[1])
            time.sleep(0.6)
            cdp.check(report, 'после настоящего клика кнопка убрана',
                      not local.js("!!document.querySelector('.stage__sound')"))
            local.js("window.__body = 'squat'")
            spoke = cdp.wait_for(lambda: any('двн' in line or 'колен' in line or 'Сдвиньте' in line
                                             for line in (local.js("window.__said || []") or [])), 12)
            said = local.js("JSON.stringify((window.__said || []).filter((s) => s.trim()))")
            cdp.check(report, 'подсказки озвучиваются после разблокировки', bool(spoke), str(said))

            # Ракурс и видимость — голосом, а не только цифрами. Приседания требуют
            # вид сбоку: широкий таз = человек встал лицом, и метрики не те.
            def spoken(needle):
                return any(needle in line.lower() for line in (local.js("window.__said || []") or []))

            local.js("window.__body = 'stand'; window.__hips = 0.22")
            ok = cdp.wait_for(lambda: spoken('боком'), 12)
            local.js("window.__said = (window.__said || []).filter((s) => s.trim())")
            said = local.js("JSON.stringify(window.__said)")
            cdp.check(report, 'не тот ракурс: голос говорит «встаньте боком к камере»', bool(ok), str(said))
            hint = local.js("(document.querySelector('.stage-hint__text') || {}).textContent || ''")
            cdp.check(report, 'подсказка про ракурс видна и на экране', 'боком' in (hint or ''),
                      repr(hint))

            # То же состояние повторяется на каждом кадре — голос не должен заедать:
            # подсказка звучит один раз, повторы не чаще раза в 6 с.
            time.sleep(2.5)
            repeats = (local.js("JSON.stringify((window.__said || []).filter((s) => s.includes('боком')) )"))
            try:
                count = len(json.loads(repeats))
            except Exception:
                count = 99
            cdp.check(report, 'подсказка про ракурс не повторяется каждый кадр', count == 1,
                      f'раз: {count}')

            # Человека в кадре нет вовсе
            local.js("window.__noPerson = true")
            ok = cdp.wait_for(lambda: spoken('чтобы вас было видно'), 12)
            said = local.js("JSON.stringify(window.__said)")
            cdp.check(report, 'пустой кадр: голос говорит «встаньте, чтобы вас было видно»',
                      bool(ok), str(said))

            # Фронтальное упражнение и человек боком -> «встаньте лицом к камере»
            local.js("window.__noPerson = false")
            local.open(BASE + "/exercise?exercise=751b659e-9a9c-5c1d-9d1c-c383257268d0")
            if local.wait_js("!!document.querySelector('.exercise')", 20):
                time.sleep(1.5)
                local.click(240, 260)          # новый документ: звук снова заперт до жеста
                ok = cdp.wait_for(lambda: spoken('лицом к камере'), 15)
                said = local.js("JSON.stringify(window.__said)")
                cdp.check(report, 'фронтальное упражнение: голос говорит «встаньте лицом к камере»',
                          bool(ok), str(said))
            else:
                cdp.check(report, 'фронтальное упражнение открылось', False)
    finally:
        local.close()

    # 2. с адресом сервера кадры уходят: в запросе точки, а не картинка
    browser = cdp.Browser(cdp.find_chrome(), INIT + FRAME_PROBE + """
localStorage.setItem('fitaura.settings', JSON.stringify({ serverUrl: '%s', token: 'test' }));
""" % BASE)
    try:
        browser.open(BASE + f"/exercise?exercise={exercise_uuid}")
        if not browser.wait_js("!!document.querySelector('.exercise')", 20):
            cdp.check(report, 'экран упражнения открылся', False)
            return
        ok = cdp.wait_for(lambda: browser.js("(window.__frames || []).length >= 3"), 25)
        state = browser.js("""(() => {
          const app = document.querySelector('#app');
          const p = app && app.__vue_app__ && app.__vue_app__.config.globalProperties.$pinia;
          const ex = p ? p.state.value.exercise : {};
          const f = window.__frames || [];
          return JSON.stringify({
            requests: f.length, codes: [...new Set(f.map((x) => x.code))],
            hasImage: f.some((x) => x.hasImage), points: f.length ? f[f.length - 1].points : 0,
            size: f.length ? f[f.length - 1].size : 0,
            frames: ex.frames, running: ex.running, error: ex.error || '',
          }); })()""")
        data = json.loads(state or "{}")
        cdp.check(report, 'кадры упражнения идут на сервер', bool(ok), str(state))
        cdp.check(report, 'в запросе точки скелета, а не картинка',
                  data.get("points") == 33 and not data.get("hasImage"), str(state))
        cdp.check(report, 'сервер отвечает 200 и счётчик крутится',
                  data.get("codes") == [200] and (data.get("frames") or 0) > 0,
                  str(state))
    finally:
        browser.close()


# Синтетический скелет «сбоку»: стойка и присед. По нему локальный движок считает
# метрики, ловит позы и засчитывает повтор — без сервера и без человека в кадре.
LOCAL_BODY = """
window.__body = 'stand';
/* Ширина таза: по ней движок понимает ракурс. 0.03 — человек стоит боком (линия таза
   схлопнута), 0.22 — фронтально. Так проверяются подсказки «встаньте боком/лицом». */
window.__hips = 0.03;
/* Человека в кадре нет: detect возвращает пусто, как модель, не нашедшая тело. */
window.__noPerson = false;
window.__skeletonBody = () => {
  const squat = window.__body === 'squat';
  const lm = [];
  for (let i = 0; i < 33; i++) lm.push([0.5, 0.5, 0, 0.2]);
  const set = (i, x, y, v = 0.95) => { lm[i] = [x, y, 0, v]; };
  const shoY = squat ? 0.42 : 0.30;
  const hipY = squat ? 0.62 : 0.52;
  const kneeY = squat ? 0.74 : 0.70;
  set(0, 0.52, shoY - 0.14);
  set(11, 0.50, shoY); set(12, 0.54, shoY);
  set(13, 0.49, shoY + 0.14); set(14, 0.55, shoY + 0.14);
  set(15, 0.48, shoY + 0.28); set(16, 0.56, shoY + 0.28);
  set(17, 0.47, shoY + 0.30); set(18, 0.57, shoY + 0.30);
  set(19, 0.46, shoY + 0.31); set(20, 0.58, shoY + 0.31);
  set(21, 0.47, shoY + 0.26); set(22, 0.57, shoY + 0.26);
  const half = window.__hips / 2;
  set(23, 0.52 - half, hipY); set(24, 0.52 + half, hipY);
  // колено уходит вперёд: иначе в 2D угол в колене остаётся почти разогнутым
  set(25, squat ? 0.62 : 0.51, kneeY); set(26, squat ? 0.65 : 0.54, kneeY);
  set(27, 0.49, 0.90); set(28, 0.52, 0.90);
  set(29, 0.48, 0.92); set(30, 0.51, 0.92);
  set(31, 0.53, 0.93); set(32, 0.56, 0.93);
  return lm;
};
window.__livePose = {
  detect() {
    window.__liveCalls++;
    if (window.__noPerson) {
      return { detected: false, landmarks: null, world: null, width: 640, height: 480 };
    }
    return { detected: true, landmarks: window.__skeletonBody(), world: null,
             width: 640, height: 480 };
  },
  close() {},
};
"""


# Синтезатор речи подменяем, чтобы проверить, что подсказки действительно проговариваются.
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

SPEECH_PROBE = """
window.__said = [];
window.__gesture = false;
// только настоящие события активации: синтетический .click() из JS браузер
  // активацией не считает — и заглушка обязана вести себя так же
  ['pointerdown', 'keydown', 'touchstart'].forEach((t) =>
  window.addEventListener(t, () => { window.__gesture = true; }, true));
const voiceStub = {
  speaking: false, pending: false,
  getVoices: () => [],
  cancel() {},
  speak(u) {
    window.__said.push(String(u.text));
    // как живой браузер: до первого жеста синтезатор молчит и onstart не приходит — по
    // этому UI и показывает кнопку включения звука; после жеста приходит onstart, потом onend
    const gesture = window.__gesture;
    setTimeout(() => {
      if (!gesture) return;
      if (u.onstart) u.onstart();
      if (u.onend) u.onend();
    }, 0);
  },
  addEventListener() {}, removeEventListener() {},
};
Object.defineProperty(window, 'speechSynthesis', { configurable: true, get: () => voiceStub });
"""


def figures_icons(report):
    """Иконки упражнений на странице программы: спрайты поз обязаны быть заполнены.

    Ловушка, на которой это ломалось: в `index.html` стоит `<base href="/">`, поэтому
    относительный `figures.json` уходил на `/vue/figures.json`, SPA-фолбэк отдавал
    `index.html` с кодом 200 — разбор JSON падал, и иконки пропадали молча. Теперь путь
    от корня сайта и проверяется тип ответа.
    """
    probe = """
    window.__fig = [];
    const of = window.fetch;
    window.fetch = async (url, opts) => {
      const res = await of(url, opts);
      if (String(url).indexOf('figures') >= 0) {
        window.__fig.push({ url: String(url), code: res.status,
                            type: (res.headers.get('content-type') || '').split(';')[0] });
      }
      return res;
    };
    """
    browser = cdp.Browser(cdp.find_chrome(), INIT + probe)
    try:
        browser.open(BASE + "/exercise?training=morning&item=0")
        if not browser.wait_js("document.querySelectorAll('style').length > 1", 20):
            cdp.check(report, 'экран упражнения открылся', False)
            return
        ok = browser.wait_js("""(() => {
            const icons = Array.from(document.querySelectorAll('.plan-list__icon'));
            return icons.length > 0 && icons.every((el) => el.querySelectorAll('path').length > 0); })()""", 15)
        data = browser.js("""(() => {
            const icons = Array.from(document.querySelectorAll('.plan-list__icon'));
            return JSON.stringify({ icons: icons.length,
              filled: icons.filter((el) => el.querySelectorAll('path').length > 0).length,
              requests: window.__fig || [] }); })()""")
        cdp.check(report, 'иконки упражнений нарисованы', bool(ok), str(data))
        cdp.check(report, 'спрайты поз пришли JSON, а не HTML-фолбэком',
                  bool(browser.js("(window.__fig || []).some((r) => r.code === 200 && r.type === 'application/json')")),
                  str(browser.js("JSON.stringify(window.__fig)")))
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

    print("проверяю автопрокрутку у краёв экрана:")
    test_auto_scroll(report)

    print("проверяю жест «скрещённые руки»:")
    test_crossed_arms(report)

    print("проверяю наведение на иконки упражнений:")
    test_icon_hover(report)

    print("проверяю иконки упражнений в плане:")
    figures_icons(report)

    print("проверяю распознавание на экране упражнения:")
    exercise_client(report)

    if report["fails"]:
        print(f"\nпровалено: {len(report['fails'])}")
        return 1
    print("\nуказатель рукой: все проверки пройдены")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
