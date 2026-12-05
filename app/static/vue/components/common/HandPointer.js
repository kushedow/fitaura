/* Указатель рукой: камера вместо мыши на экране списка тренировок.

   Библиотека та же, что у тренировки: кадр уходит на сервер (`/api/pose`), оттуда
   приходит скелет MediaPipe. Считаем указателем **руку, вытянутую к камере** (меньший z
   у запястья, кисть не ниже плеча): человек вытягивает руку и водит ею по экрану. Круг
   рисуется там, куда показывает рука.

   Координаты кадра не равны координатам экрана: рука не достаёт до краёв кадра (поднятая
   кисть живёт в середине, а низ кадра — ниже плеча), поэтому 0…1 кадра отображается не в
   весь экран, а рабочая зона (`REACH`, от плеч; расширяется, если человек достаёт дальше).
   Без этого низ и правый край экрана оставались мёртвыми.

   Если под кругом есть кликабельный объект и рука на нём задержалась, вокруг круга
   растёт кольцо прогресса; дошло до конца — отправляем `click()` этому элементу и
   сбрасываем индикатор (плюс короткая пауза, чтобы один жест не нажал дважды).

   Частота обновления — 15 кадров в секунду (`FPS`): столько кадров в секунду уходит
   на распознавание. Рисуется канвас плавнее (по requestAnimationFrame), иначе кольцо
   шло бы рывками по 66 мс.

   Между кадрами распознавания курсор не прыгает, а **догоняет** новую точку
   экспоненциально (`SMOOTH_TAU`): доля догона `1 − e^(−dt/τ)` зависит только от времени,
   так что траектория одна и та же на 60 и на 120 Гц и не зависит от просевших кадров.
   Слишком далёкую цель (рука пропала и вернулась) переносим сразу — иначе курсор красиво,
   но бессмысленно ехал бы через пол-экрана. Удержание и клик считаются по уже сглаженному
   положению: нажимается то, что человек видит под кругом. */
import { defineComponent, onBeforeUnmount, onMounted, ref } from 'vue';
import { api } from '../../api.js';
import { createLivePose } from '../../pose-live.js';
import { useCameraStore } from '../../stores/camera.js';
import { usePointerStore } from '../../stores/pointer.js';
import { useUiStore } from '../../stores/ui.js';

const FPS = 20;              // кадров в секунду уходит на сервер (28 мс инференса это держит)
const MAX_FAILS = 5;         // столько сбоев распознавания подряд — и выключаемся с объяснением
const DWELL_MS = 700;        // прицеливание: сколько держать до начала закрашивания
const DWELL_PX = 24;         // допуск дрожания за прицеливание (≈35 px/с)
const HOLD_MS = 2500;        // сколько длится само закрашивание до клика
const STICK_PX = 44;         // допуск дрожания за всё закрашивание
const COOLDOWN_MS = 800;     // пауза после клика: один жест — одно нажатие
const MAX_DIM = 480;         // кадр ужимаем: для кисти хватает
const CLICKABLE = 'a, button, [role="button"], input, select, textarea, [data-pointer-click]';
const HOVER_CLASS = 'hand-pointer-hover';   // подсветка цели, стили — в index.html
/* Прогресс удержания отдаём самому объекту: `--hold` 0…1, и элемент рисует свою заливку
   (кнопка знакомства закрашивается слева направо). Тот же прогресс, что у кольца вокруг
   курсора, поэтому две индикации не расходятся. */
const HOLD_VAR = '--hold';
const SMOOTH_TAU = 0.10;     // постоянная сглаживания движения, с
const SNAP_PX = 240;         // скачок больше — переносим курсор, а не ведём
const MIN_STEP = 0.2;        // ближе не двигаем: дрожание субпикселя не видно
const RING_R = 26;           // радиус круга-курсора
const RING_W = 3;            // толщина обводки
const MIN_VIS = 0.5;         // точка считается видимой
/* Рабочая зона — то, куда реально достаёт вытянутая рука. Она привязана к плечам:
   кисть вытянутой вперёд руки ходит вокруг плеча, а не по всему кадру, и если отображать
   0…1 кадра в экран целиком, края остаются мёртвыми. Верх — рука поднята, низ — кисть
   ровно настолько ниже плеча, насколько ей разрешено (ARM_DOWN), поэтому нижний край
   экрана достижим, а «рука висит» — нет. */
const REACH = { side: 0.34, up: 0.42, down: 0.22 };
const BOX_GROW = 0.3;        // насколько подтянуть край зоны к новой крайней точке
/* Курсор двигает рука не ниже плеча: кисть ниже больше чем на ARM_DOWN — это уже
   опущенная рука, а не указатель.
   Проверку «локоть прямой» пробовали и убрали: угол считался по `world`-точкам (3D в
   метрах), а они на живой руке врут — вытянутая к камере рука выходила «согнутой», и
   курсор не появлялся совсем. Ограничение оказалось строже пользы. */
const ARM_DOWN = 0.22;       // кисть ниже плеча больше этого — рука опущена

/* Точки MediaPipe: плечо — запястье — указательный палец, слева и справа. */
const ARMS = [
  { shoulder: 11, elbow: 13, wrist: 15, finger: 19 },
  { shoulder: 12, elbow: 14, wrist: 16, finger: 20 },
];

export default defineComponent({
  name: 'HandPointer',
  props: {
    // где считать скелет: 'server' — через /api/pose, 'browser' — MediaPipe в браузере
    source: { type: String, default: 'server' },
  },
  setup(props) {
    const ui = useUiStore();
    const camera = useCameraStore();
    const pointer = usePointerStore();   // куда показывает рука: читают экраны
    const active = ref(false);
    const canvas = ref(null);
    const video = ref(null);

    let stream = null;
    let trackTimer = 0;
    let drawFrame = 0;
    let running = false;
    let painter = null;
    let context = null;
    let live = null;             // распознавание в браузере (source = 'browser')
    let failures = 0;            // сбоев распознавания подряд

    // курсор: где рука сейчас (цель), где нарисован (x, y) и видели ли её
    const cursor = { x: 0, y: 0, tx: 0, ty: 0, seen: false, placed: false };
    let shownAt = 0;
    let hoverEl = null;          // объект, который сейчас подсвечен
    let hoverSince = 0;          // с какого момента цель под кругом (не сбивается дрожанием)
    let holdShown = 0;           // что сейчас записано в `--hold` у цели

    // рабочая зона: привязана к плечам, подстраивается только расширяясь
    const box = { x0: 0.16, x1: 0.84, y0: 0.10, y1: 0.80, sx: 0, sy: 0, ready: false };
    // подсказки живут в сторе: панель в углу убрана, экран сам решает, что показать
    // удержание: цель, начало прицеливания, начало закрашивания, когда кликнули
    const hold = { el: null, since: 0, armedAt: 0, fired: false, until: 0, x: 0, y: 0 };

    const resetHold = () => {
      hold.el = null; hold.since = 0; hold.armedAt = 0; hold.fired = false;
    };

    /** Какой элемент лежит под точкой: ближайший кликабельный предок. */
    function targetAt(x, y) {
      const el = document.elementFromPoint(x, y);
      if (!el || !el.closest) return null;
      return el.closest(CLICKABLE);
    }

    /**
     * Подсветить цель под кругом и снять подсветку с прежней.
     *
     * Своё CSS-состояние, а не `:hover`: синтетические события мыши не включают `:hover`,
     * поэтому класс `hand-pointer-hover` держим сами. Стили — в `index.html`
     * (контур, свечение, лёгкое увеличение); на `prefers-reduced-motion` превращение
     * выключено, остаётся контур.
     */
    function setHover(el) {
      if (el === hoverEl) return;
      if (hoverEl) {
        hoverEl.classList.remove(HOVER_CLASS);
        hoverEl.style.removeProperty(HOLD_VAR);        // ушли — заливка у объекта убрана
      }
      hoverEl = el;
      hoverSince = el ? performance.now() : 0;
      if (hoverEl) hoverEl.classList.add(HOVER_CLASS);
    }

    /** Кадр с камеры → jpeg-dataURL: тот же путь, что у экрана упражнения. */
    function capture() {
      const el = video.value;
      if (!el || !el.videoWidth) return '';
      const scale = Math.min(1, MAX_DIM / Math.max(el.videoWidth, el.videoHeight));
      const w = Math.round(el.videoWidth * scale);
      const h = Math.round(el.videoHeight * scale);
      if (!painter) {
        painter = document.createElement('canvas');
        context = painter.getContext('2d');
      }
      if (painter.width !== w || painter.height !== h) {
        painter.width = w; painter.height = h;
      }
      context.drawImage(el, 0, 0, w, h);
      return painter.toDataURL('image/jpeg', 0.6);
    }

    /** Зона видна в разметке (`data-box`): по ней тест наводится на края экрана. */
    function noteBox() {
      const el = canvas.value;
      if (el) el.dataset.box = [box.x0, box.x1, box.y0, box.y1].map((v) => v.toFixed(3)).join(',');
    }

    /** Рабочая зона = то, куда достаёт вытянутая рука: отсчитываем от плеч. */
    function anchorBox(sh) {
      box.x0 = sh.x - REACH.side;
      box.x1 = sh.x + REACH.side;
      box.y0 = Math.max(0.01, sh.y - REACH.up);
      box.y1 = Math.min(0.99, sh.y + REACH.down);       // кисть ниже плеча не опускается
      box.sx = sh.x;
      box.sy = sh.y;
      box.ready = true;
      noteBox();
    }

    /**
     * Зона едет за корпусом: человек сдвинулся — сдвинулась и зона (размер тот же).
     * На удержании не двигаем: цель уехала бы из-под руки и прогресс сбросился бы.
     */
    function followBody(sh) {
      if (!box.ready) { anchorBox(sh); return; }
      if (hoverEl) return;
      const dx = sh.x - box.sx;
      const dy = sh.y - box.sy;
      if (Math.abs(dx) < 0.06 && Math.abs(dy) < 0.06) return;
      box.x0 += dx; box.x1 += dx; box.y0 += dy; box.y1 += dy;
      box.sx = sh.x;
      box.sy = sh.y;
      noteBox();
    }

    /**
     * Расширение зоны: рука дошла дальше прежнего края — край подтягивается к ней,
     * край подтягивается к ней. Расширяем плавно и только наружу — на удержании зона
     * стоит на месте, иначе цель «уезжала» бы из-под руки и прогресс сбрасывался.
     */
    function calibrate(x, y) {
      if (x < box.x0) box.x0 += (x - box.x0) * BOX_GROW;
      if (x > box.x1) box.x1 += (x - box.x1) * BOX_GROW;
      if (y < box.y0) box.y0 += (y - box.y0) * BOX_GROW;
      if (y > box.y1) box.y1 += (y - box.y1) * BOX_GROW;
    }

    const clamp01 = (v) => Math.min(1, Math.max(0, v));

    /** Точка кадра → экран. Внутри рабочей зоны растягиваем до краёв, вне — прижимаем. */
    function toScreenX(x) {
      return (1 - clamp01((x - box.x0) / (box.x1 - box.x0))) * window.innerWidth;
    }
    function toScreenY(y) {
      return clamp01((y - box.y0) / (box.y1 - box.y0)) * window.innerHeight;
    }

    /** Плечи: центр и ширина — по ним привязывается рабочая зона. */
    function shoulders(landmarks) {
      const l = landmarks[11];
      const r = landmarks[12];
      if (!l || !r) return null;
      if (!(l[3] >= MIN_VIS) || !(r[3] >= MIN_VIS)) return null;
      return { x: (l[0] + r[0]) / 2, y: (l[1] + r[1]) / 2, span: Math.abs(l[0] - r[0]) };
    }

    /**
     * Куда показывает рука: из видимых берём ближайшую к камере (меньший z). Опущенная
     * рука (кисть ниже плеча больше ARM_DOWN) указателем не считается — иначе курсор полз
     * от всего, что попало в кадр. Согнутая в локте — считается: направленная в камеру
     * рука по проекции всё равно выглядит согнутой, отличать её нельзя.
     * Если рука видна, но не годится, возвращаем причину: экран объясняет, что делать.
     */
    function readHand(landmarks) {
      const candidates = [];
      const rejected = [];                             // почему рука не годится (ближайшая рука)
      for (const arm of ARMS) {
        const wrist = landmarks[arm.wrist];
        const shoulder = landmarks[arm.shoulder];
        if (!wrist || !shoulder) continue;
        if (!(wrist[3] >= MIN_VIS) || !(shoulder[3] >= MIN_VIS)) continue;
        if (wrist[1] > shoulder[1] + ARM_DOWN) {
          rejected.push({ z: wrist[2], why: 'поднимите руку: кисть не должна быть ниже плеча' });
          continue;
        }
        const finger = landmarks[arm.finger];
        const fine = finger && finger[3] >= MIN_VIS * 0.9 ? finger : wrist;
        candidates.push({ z: wrist[2], point: fine });
      }
      if (candidates.length) {
        candidates.sort((a, b) => a.z - b.z);           // меньший z — ближе к камере
        return { point: candidates[0].point, why: '' };
      }
      // подсказываем про ту руку, что ближе к камере: её и пытались использовать
      if (rejected.length) {
        rejected.sort((a, b) => a.z - b.z);
        return { point: null, why: rejected[0].why };
      }
      return { point: null, why: '' };
    }

    /** Пришёл кадр: обновили цель курсора. Догоняем её плавно, но не бесконечно. */
    function applyPose(res) {
      const landmarks = res && res.detected ? res.landmarks : null;
      const hand = landmarks ? readHand(landmarks) : { point: null, why: '' };
      const point = hand.point;
      pointer.setNote(point ? '' : hand.why);
      if (!point) {
        cursor.seen = false;
        resetHold();
        setHover(null);
        pointer.lost();
        return;
      }
      const sh = shoulders(landmarks);
      if (sh) followBody(sh);
      calibrate(point[0], point[1]);
      // зеркально, как в селфи: рука справа — курсор справа
      cursor.tx = toScreenX(point[0]);
      cursor.ty = toScreenY(point[1]);
      // рука появилась или «перепрыгнула» через пол-экрана: ставим сразу, иначе
      // курсор красиво, но бессмысленно проедет через всю страницу
      if (!cursor.seen || !cursor.placed
          || Math.hypot(cursor.tx - cursor.x, cursor.ty - cursor.y) > SNAP_PX) {
        cursor.x = cursor.tx;
        cursor.y = cursor.ty;
        cursor.placed = true;
      }
      cursor.seen = true;
    }

    /**
     * Шаг анимации: догоняем цель экспоненциально и проверяем удержание.
     *
     * Доля догона `1 − e^(−dt/τ)` зависит только от времени, а не от частоты кадров:
     * 60 Гц, 120 Гц и просевший кадр дают одинаковую траекторию. τ = 0.1 с — заметно
     * мягче, чем 15 кадров распознавания (66 мс), но без «ватности» на глаз.
     */
    function step(now) {
      const dt = shownAt ? Math.min(0.05, Math.max(0, (now - shownAt) / 1000)) : 0;
      shownAt = now;
      if (!cursor.seen) return;
      const dx = cursor.tx - cursor.x;
      const dy = cursor.ty - cursor.y;
      if (Math.abs(dx) < MIN_STEP && Math.abs(dy) < MIN_STEP) {
        cursor.x = cursor.tx;                        // доехали
        cursor.y = cursor.ty;
      } else {
        const k = 1 - Math.exp(-dt / SMOOTH_TAU);
        cursor.x += dx * k;
        cursor.y += dy * k;
      }
      holdStep(now);
      if (now - pointer.at > 50) pointer.move(cursor.x, cursor.y);
    }

    /**
     * Удержание в два такта: сначала **прицеливание**, потом закрашивание.
     *
     * Закрашивание не начинается от простого касания объекта: рука в воздухе дрожит,
     * и прогресс трогался сам собой. Поэтому DWELL_MS (0.7 с) держим цель и следим,
     * чтобы курсор не ушёл дальше DWELL_PX (24 px ≈ 35 px/с — обычное дрожание руки
     * с учётом сглаживания). Ушёл — прицел начинается заново. Только после этого
     * растёт кольцо HOLD_MS (2.5 с) с более щедрым допуском STICK_PX (44 px).
     */
    function startHold(el, now) {
      hold.el = el;
      hold.since = now;
      hold.armedAt = 0;
      hold.fired = false;
      hold.x = cursor.x;
      hold.y = cursor.y;
    }

    /** Нажать объект: единственный путь к клику — додержать круг на цели. */
    function fireClick(el, now) {
      hold.until = now + COOLDOWN_MS;
      try {
        el.click();
        ui.toast('нажато рукой', 'ok');
      } catch { /* элемент мог исчезнуть — не страшно */ }
      resetHold();
    }

    function holdStep(now) {
      const el = targetAt(cursor.x, cursor.y);
      setHover(el);                                     // подсветка идёт за кругом
      // заливка объекта: обновляем не на каждый кадр, а шагами по 2 % — экран не дёргается
      if (el && hoverEl === el) {
        const part = progress();
        if (Math.abs(part - holdShown) >= 0.02 || (part === 0 && holdShown !== 0)) {
          holdShown = part;
          el.style.setProperty(HOLD_VAR, part.toFixed(3));
        }
      } else if (holdShown !== 0) {
        holdShown = 0;
      }
      if (!el || now < hold.until) {
        resetHold();
        return;
      }
      if (el !== hold.el) {                             // новая цель — прицел сначала
        startHold(el, now);
        return;
      }
      const drift = Math.hypot(cursor.x - hold.x, cursor.y - hold.y);
      if (!hold.armedAt) {                              // прицеливание
        if (drift > DWELL_PX) {
          startHold(el, now);                           // рука гуляет — ждём снова
          return;
        }
        if (now - hold.since >= DWELL_MS) {
          hold.armedAt = hold.since + DWELL_MS;
          hold.x = cursor.x;                            // новый отсчёт для закрашивания
          hold.y = cursor.y;
        }
        return;
      }
      if (drift > STICK_PX) {                           // увели с цели — всё заново
        startHold(el, now);
        return;
      }
      if (!hold.fired && now - hold.armedAt >= HOLD_MS) {  // додержали — кликаем
        hold.fired = true;
        fireClick(el, now);
      }
    }

    /** Закрашивание 0…1: ноль, пока идёт прицеливание или пауза после клика. */
    function progress() {
      if (!hold.el || !hold.armedAt) return 0;
      const now = performance.now();
      if (now < hold.until) return 0;
      return Math.min(1, (now - hold.armedAt) / HOLD_MS);
    }

    /** Рисование: круг-курсор и кольцо прогресса. */
    function draw(now = performance.now()) {
      drawFrame = requestAnimationFrame(draw);
      step(now);
      const el = canvas.value;
      if (!el) return;
      const dpr = window.devicePixelRatio || 1;
      const w = Math.round(window.innerWidth * dpr);
      const h = Math.round(window.innerHeight * dpr);
      if (el.width !== w || el.height !== h) { el.width = w; el.height = h; }
      const ctx = el.getContext('2d');
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, el.width, el.height);
      if (!cursor.seen) return;

      const x = cursor.x * dpr;
      const y = cursor.y * dpr;
      // курсор: тонкая обводка и точка в центре
      ctx.beginPath();
      ctx.arc(x, y, RING_R * dpr, 0, Math.PI * 2);
      // цель взята (идёт прицеливание или закрашивание) — кольцо ярче: «держи ровно»
      ctx.strokeStyle = hold.el ? 'rgba(226, 232, 240, 0.95)' : 'rgba(148, 163, 184, 0.85)';
      ctx.lineWidth = (hold.el ? RING_W + 1 : RING_W) * dpr;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x, y, 3 * dpr, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(226, 232, 240, 0.9)';
      ctx.fill();

      // прогресс: кольцо вокруг круга, растёт по часовой стрелке
      const part = progress();
      if (part <= 0) return;
      ctx.beginPath();
      ctx.arc(x, y, (RING_R + 6) * dpr, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * part);
      ctx.strokeStyle = 'rgba(52, 211, 153, 0.95)';
      ctx.lineWidth = 5 * dpr;
      ctx.lineCap = 'round';
      ctx.stroke();
    }

    /** Один такт распознавания; следующий планируем от конца предыдущего. */
    async function track() {
      if (!running) return;
      const started = performance.now();
      if (live) {
        // браузерный режим: точки здесь же, кадр никуда не уходит
        applyPose(live.detect(video.value, started));
      } else {
        // Кадр готов не сразу: только что прицепленное видео отдаёт videoWidth = 0
        // несколько первых тактов. Пустой кадр не отправляем — сервер ответил бы 400
        // «empty image», и указатель выключался бы на первом же такте (так и было:
        // на плитках и в категориях работал серверный режим, а он падал сразу).
        const image = capture();
        if (!image) {
          trackTimer = setTimeout(track, Math.max(0, 1000 / FPS));
          return;
        }
        try {
          const res = await api.pose({ image });
          failures = 0;
          applyPose(res);
        } catch (err) {
          failures += 1;
          if (failures >= MAX_FAILS) {
            stop(err.message || 'распознавание недоступно');
            return;
          }
        }
      }
      const wait = Math.max(0, 1000 / FPS - (performance.now() - started));
      trackTimer = setTimeout(track, wait);
    }

    /**
     * Поднять камеру. `quiet` — старт по умолчанию: браузер спросит доступ, отказ не
     * повод для красного тоста на каждой странице, достаточно строки у кнопки.
     */
    async function start(quiet = false) {
      if (running) return;
      pointer.setLoading('camera', 0);              // экран покажет «включаю камеру…»
      // камера общая: поднимаем, если ещё не поднята, иначе берём работающую
      stream = await camera.ensure();
      if (!stream) {
        pointer.setBlocked(camera.error);
        pointer.setLoading('');
        if (!quiet) ui.toast(pointer.blocked, 'error');
        return;
      }
      pointer.setBlocked('');
      camera.attach(video.value);
      if (props.source === 'browser') {
        let shown = -1;
        try {
          live = await createLivePose({
            onProgress: (stage, progress) => {
              const percent = Math.floor(progress * 100);   // не дёргаем экран на каждый чанк
              if (percent === shown) return;
              shown = percent;
              pointer.setLoading(stage, progress);
            },
          });
        } catch (err) {
          live = null;
          pointer.setLoading('');
          pointer.setBlocked(`модель в браузере не поднялась: ${err.message || err}`);
          stream = null;                        // камеру не гасим: она общая
          camera.detach(video.value);
          return;
        }
      }
      running = true;
      failures = 0;
      active.value = true;
      pointer.setLoading('');
      pointer.setActive(true);
      box.ready = false;              // зона привяжется к плечам на первом кадре
      if (!quiet) ui.toast('указатель включён: вытяните руку к камере', 'ok');
      track();
      draw();
    }

    function stop(reason = '') {
      running = false;
      if (live) {
        live.close();
        live = null;
      }
      active.value = false;
      pointer.setActive(false);
      clearTimeout(trackTimer);
      cancelAnimationFrame(drawFrame);
      trackTimer = 0;
      drawFrame = 0;
      // треки не гасим: камера общая и работает дальше, уходим — только отвязываемся
      stream = null;
      camera.detach(video.value);
      cursor.seen = false;
      cursor.placed = false;
      setHover(null);
      shownAt = 0;
      box.ready = false;
      pointer.setNote('');
      pointer.setBlocked('');
      pointer.setLoading('');
      resetHold();
      const el = canvas.value;
      if (el) el.getContext('2d').clearRect(0, 0, el.width, el.height);
      if (reason) ui.toast(`указатель выключен: ${reason}`, 'error');
    }

    // указатель работает сразу: экран открыли — камера поднялась
    onMounted(() => { start(true); });
    onBeforeUnmount(() => stop());

    return { active, canvas, video };
  },
  template: `
  <div class="hand-pointer">
    <!-- Только круг с кольцом: панель с превью камеры, подсказками и кнопкой убрана —
         камеру показывает сам экран, а подсказки берёт из стора.
         Клики слой не перехватывает (pointer-events: none). -->
    <canvas ref="canvas" class="hand-pointer__canvas fixed inset-0 w-full h-full pointer-events-none z-50"
            aria-hidden="true"></canvas>

    <!-- Кадры для распознавания: элемент нужен, но глазами его видеть не надо. -->
    <video ref="video" muted playsinline
           class="hand-pointer__source fixed left-0 top-0 w-px h-px opacity-0 pointer-events-none"
           aria-hidden="true"></video>
  </div>
  `,
});
