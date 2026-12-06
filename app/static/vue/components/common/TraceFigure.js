/* Фигура для обводки рукой: случайный многоугольник (или звезда, или круг) и 12 секторов
   вокруг него.

   Экран не считает геометрию сам: компонент знает свою рамку, поэтому и решает, какой
   сектор задет. Сектор засчитывается, когда круг руки попал в кольцо вокруг фигуры —
   от 0.45 до 1.9 радиуса: обводить точно по контуру не нужно, «примерно вокруг» хватает,
   а рука в воздухе всё равно гуляет. Все 12 секторов — фигура обведена, компонент
   говорит `done`, а экран ставит галочку в чеклисте.

   Фигура выбирается при открытии экрана, с случайным поворотом и радиусом: каждый раз
   новая, чтобы «обвёл и всё» не превращалось в заученное движение. */
import { computed, defineComponent, onMounted, ref, watch } from 'vue';

const BOX = 240;            // сторона viewBox
const CENTER = BOX / 2;
const SECTORS = 12;         // столько секторов надо обойти вокруг фигуры
const BAND_IN = 0.45;       // внутренний край кольца обводки, в радиусах фигуры
const BAND_OUT = 1.9;       // внешний край
const DOT_R = 4.5;          // радиус точки-сектора
const DOT_GAP = 6;          // сколько оставить до края viewBox
const DOT_RING = 1.45;      // кольцо точек — в радиусах фигуры, но не дальше края

/** Правильный n-угольник; `inner < 1` превращает его в звезду. */
function polygon(n, r, rot, inner = 1) {
  const out = [];
  const total = inner < 1 ? n * 2 : n;
  for (let i = 0; i < total; i++) {
    const rad = i % 2 === 0 || inner >= 1 ? r : r * inner;
    const a = rot - Math.PI / 2 + (i / total) * Math.PI * 2;
    out.push([CENTER + Math.cos(a) * rad, CENTER + Math.sin(a) * rad]);
  }
  return out;
}

/** Круг рисуем 48-угольником: геометрия одна, штрих и заливка считаются одинаково. */
function circle(r) {
  const out = [];
  for (let i = 0; i < 48; i++) {
    const a = (i / 48) * Math.PI * 2;
    out.push([CENTER + Math.cos(a) * r, CENTER + Math.sin(a) * r]);
  }
  return out;
}

const VARIANTS = [
  { id: 'triangle', label: 'треугольник', points: (r, rot) => polygon(3, r, rot) },
  { id: 'square', label: 'квадрат', points: (r, rot) => polygon(4, r, rot) },
  { id: 'pentagon', label: 'пятиугольник', points: (r, rot) => polygon(5, r, rot) },
  { id: 'hexagon', label: 'шестиугольник', points: (r, rot) => polygon(6, r, rot) },
  { id: 'star', label: 'звезда', points: (r, rot) => polygon(5, r, rot, 0.42) },
  { id: 'circle', label: 'круг', points: (r) => circle(r) },
];

const round = (v) => Math.round(v * 10) / 10;

export default defineComponent({
  name: 'TraceFigure',
  props: {
    cursorX: { type: Number, default: 0 },
    cursorY: { type: Number, default: 0 },
    live: { type: Boolean, default: false },   // рука видна: есть что засчитывать
    size: { type: Number, default: 200 },      // сторона квадрата на экране, px
  },
  emits: ['progress', 'done', 'ready'],
  setup(props, { emit }) {
    const svg = ref(null);
    const variant = ref(VARIANTS[1]);
    const radius = ref(78);
    const rotation = ref(0);
    const mask = ref(0);        // биты засчитанных секторов
    const done = ref(false);

    onMounted(() => {
      variant.value = VARIANTS[Math.floor(Math.random() * VARIANTS.length)];
      rotation.value = Math.random() * Math.PI * 2;
      radius.value = 66 + Math.random() * 22;
      // какая фигура выпала: экран называет её голосом
      emit('ready', { label: variant.value.label });
    });

    const points = computed(() => variant.value.points(radius.value, rotation.value));
    const path = computed(() => points.value
      .map(([x, y], i) => `${i ? 'L' : 'M'}${round(x)} ${round(y)}`)
      .join(' ') + 'Z');

    const count = computed(() => {
      let m = mask.value;
      let n = 0;
      while (m) { n += m & 1; m >>= 1; }
      return n;
    });
    const progress = computed(() => count.value / SECTORS);

    /* Точки-секторы вокруг фигуры: зажглись — сектор обойдён.

       Кольцо точек не выходит за viewBox: при большом радиусе фигуры 1.45 радиуса давали
       128 при половине стороны 120, и точки на «боках» обрезались краем svg. Поэтому
       кольцо — это минимум из «1.45 радиуса» и «до края с запасом на саму точку». */
    const dotRing = computed(() => Math.min(
      radius.value * DOT_RING,
      CENTER - DOT_R - DOT_GAP,
    ));

    const dots = computed(() => {
      const r = dotRing.value;
      return Array.from({ length: SECTORS }, (_, i) => {
        const a = -Math.PI + ((i + 0.5) / SECTORS) * Math.PI * 2;
        return {
          i,
          cx: round(CENTER + Math.cos(a) * r),
          cy: round(CENTER + Math.sin(a) * r),
          lit: Boolean(mask.value & (1 << i)),
        };
      });
    });

    /** Курсор руки в единицах viewBox: считаем от центра рамки компонента. */
    function sample() {
      if (!props.live || done.value) return;
      const el = svg.value;
      if (!el || !el.getBoundingClientRect) return;
      const rect = el.getBoundingClientRect();
      if (!rect.width) return;
      const k = rect.width / BOX;
      const x = (props.cursorX - (rect.left + rect.width / 2)) / k;
      const y = (props.cursorY - (rect.top + rect.height / 2)) / k;
      const dist = Math.hypot(x, y);
      const r = radius.value;
      if (dist < r * BAND_IN || dist > r * BAND_OUT) return;   // мимо кольца обводки
      const angle = Math.atan2(y, x) + Math.PI;                // 0…2π
      const sector = Math.min(SECTORS - 1, Math.floor((angle / (Math.PI * 2)) * SECTORS));
      const bit = 1 << sector;
      if (mask.value & bit) return;
      mask.value |= bit;
      emit('progress', progress.value);
      if (count.value === SECTORS && !done.value) {
        done.value = true;
        emit('done');
      }
    }

    watch(() => [props.cursorX, props.cursorY, props.live], sample);

    return { BOX, svg, path, dots, progress, done, DOT_R, dotRing,
      label: computed(() => variant.value.label) };
  },
  template: `
  <div class="trace-figure grid place-items-center">
    <svg ref="svg" class="trace-figure__svg" :viewBox="'0 0 ' + BOX + ' ' + BOX"
         :width="size" :height="size" role="img"
         :aria-label="'фигура для обводки: ' + label">
      <path class="trace-figure__outline" :d="path" pathLength="1" fill="none"
            stroke="rgba(148, 163, 184, 0.45)" stroke-width="3"
            stroke-linecap="round" stroke-linejoin="round"></path>
      <path class="trace-figure__fill" :d="path" pathLength="1" fill="none"
            stroke="rgba(52, 211, 153, 0.95)" stroke-width="5"
            stroke-linecap="round" stroke-linejoin="round"
            :stroke-dasharray="1" :stroke-dashoffset="1 - progress"></path>
      <circle v-for="dot in dots" :key="dot.i" class="trace-figure__dot"
              :class="{ 'trace-figure__dot--lit': dot.lit }"
              :cx="dot.cx" :cy="dot.cy" :r="DOT_R"
              :fill="dot.lit ? 'rgba(52, 211, 153, 0.95)' : 'rgba(100, 116, 139, 0.55)'"></circle>
    </svg>
  </div>`,
});
