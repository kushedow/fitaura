/* Фон плашки-трапеции: все четыре угла скруглены, широкая сторона — сверху или снизу.

   Почему SVG, а не `clip-path`: полигон режет углы острыми, а тут нужны скругления.
   Путь строится по реальному размеру плашки (ResizeObserver), поэтому скосы и радиусы
   остаются одинаковыми при любой ширине и на любом тексте внутри.

   Цвета живут в `index.html` (`.tab-shape__path`): заливка, обводка и состояния — общие,
   в разметке их нет. `base` задаёт, где широкая сторона: `top` — плашка сверху
   («Упражнение»), `bottom` — подсказка внизу кадра, `left` — ярлык у правого края
   (широкая сторона прижата к краю, узкая смотрит наружу), `right` — зеркально. */
import { computed, defineComponent, onBeforeUnmount, onMounted, ref } from 'vue';

const RADIUS = 18;      // скругление углов, px
const SLANT = 22;       // насколько сторона уходит внутрь к низу, px

const round = (v) => Math.round(v * 10) / 10;

/** Единичный вектор из точки `from` в точку `to`. */
function unit(from, to) {
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const len = Math.hypot(dx, dy) || 1;
  return [dx / len, dy / len];
}

/**
 * Скруглённый многоугольник: у каждого угла срезаем по `r` вдоль обеих сторон и
 * соединяем квадратичной кривой через сам угол. Так скругление работает и на косых
 * сторонах трапеции, где дуга окружности не подошла бы.
 */
export function roundedPolygon(points, radius) {
  const n = points.length;
  const parts = [];
  for (let i = 0; i < n; i += 1) {
    const prev = points[(i - 1 + n) % n];
    const cur = points[i];
    const next = points[(i + 1) % n];
    const toPrev = unit(cur, prev);
    const toNext = unit(cur, next);
    // срез не больше половины каждой стороны, иначе кривые налезут друг на друга
    const cut = Math.min(
      radius,
      Math.hypot(prev[0] - cur[0], prev[1] - cur[1]) / 2,
      Math.hypot(next[0] - cur[0], next[1] - cur[1]) / 2,
    );
    const a = [cur[0] + toPrev[0] * cut, cur[1] + toPrev[1] * cut];
    const b = [cur[0] + toNext[0] * cut, cur[1] + toNext[1] * cut];
    parts.push(`${i === 0 ? 'M' : 'L'} ${round(a[0])} ${round(a[1])}`);
    parts.push(`Q ${round(cur[0])} ${round(cur[1])} ${round(b[0])} ${round(b[1])}`);
  }
  return `${parts.join(' ')} Z`;
}

/**
 * Путь трапеции: одна сторона во всю ширину, вторая у́же на `slant` с каждой стороны.
 * `base: 'top'` — широкая сторона сверху (плашка упражнения), `'bottom'` — снизу
 * (подсказка, прижатая к низу кадра).
 */
export function tabPath(width, height, radius = RADIUS, slant = SLANT, base = 'top') {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const s = Math.min(slant, w / 4, h / 3);
  let points;
  if (base === 'bottom') points = [[s, 0], [w - s, 0], [w, h], [0, h]];
  else if (base === 'left') points = [[0, 0], [w, s], [w, h - s], [0, h]];
  else if (base === 'right') points = [[w, 0], [0, s], [0, h - s], [w, h]];
  else points = [[0, 0], [w, 0], [w - s, h], [s, h]];
  return roundedPolygon(points, radius);
}

export default defineComponent({
  name: 'TabShape',
  props: {
    radius: { type: Number, default: RADIUS },
    slant: { type: Number, default: SLANT },
    /** где широкая сторона: 'top' — плашка упражнения, 'bottom' — подсказка внизу */
    base: { type: String, default: 'top' },
  },
  setup(props) {
    const box = ref({ w: 0, h: 0 });
    const root = ref(null);
    let observer = null;

    function measure() {
      const el = root.value;
      if (!el || !el.getBoundingClientRect) return;
      const rect = el.getBoundingClientRect();
      if (rect.width && rect.height) box.value = { w: rect.width, h: rect.height };
    }

    onMounted(() => {
      measure();
      if (typeof ResizeObserver === 'function' && root.value) {
        observer = new ResizeObserver(measure);
        observer.observe(root.value);
      }
      window.addEventListener('resize', measure);
    });
    onBeforeUnmount(() => {
      if (observer) observer.disconnect();
      window.removeEventListener('resize', measure);
    });

    const d = computed(() => tabPath(box.value.w, box.value.h, props.radius, props.slant, props.base));

    return { root, d, box };
  },
  template: `
  <span ref="root" class="tab-shape absolute inset-0 -z-10 pointer-events-none" aria-hidden="true">
    <svg v-if="box.w" class="tab-shape__svg w-full h-full block"
         :viewBox="'0 0 ' + box.w + ' ' + box.h" preserveAspectRatio="none">
      <path class="tab-shape__path" :d="d" vector-effect="non-scaling-stroke"/>
    </svg>
  </span>`,
});
