/* Фон карточки программы: скруглённый прямоугольник со скошенным правым верхним углом.

   Почему SVG, а не `border-radius` + `clip-path`: нужен один угол другой формы, а
   `clip-path` режет все четыре и убивает скругление. Наложенный треугольник цвета
   страницы тоже не годится — он держится на совпадении цвета с фоном страницы и ломается
   на любом другом фоне (и на наведении). Здесь форма честная: путь строится по реальному
   размеру карточки (ResizeObserver), скос остаётся 46 px при любой ширине, а рамка — это
   `stroke` того же пути, поэтому она идёт по скосу.

   Цвета живут в `index.html` (`.card-shape__path`): заливка карточки, обводка рамки и
   состояния наведения — общие для всех карточек, а не зашиты в разметку. */
import { computed, defineComponent, onBeforeUnmount, onMounted, ref } from 'vue';

const RADIUS = 24;      // скругление трёх остальных углов, px
const BEVEL = 46;       // размер скоса правого верхнего угла, px

const round = (v) => Math.round(v * 10) / 10;

/** Путь карточки: слева сверху по часовой, со скосом справа сверху. */
export function cardPath(width, height, radius = RADIUS, bevel = BEVEL) {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const r = Math.min(radius, w / 2, h / 2);
  const b = Math.min(bevel, w / 3, h / 3);     // скос не съедает карточку целиком
  return [
    `M ${round(r)} 0`,
    `H ${round(w - b)}`,                        // верхняя кромка до скоса
    `L ${round(w)} ${round(b)}`,                // диагональ скоса
    `V ${round(h - r)}`,                        // правый край вниз
    `A ${round(r)} ${round(r)} 0 0 1 ${round(w - r)} ${round(h)}`,
    `H ${round(r)}`,
    `A ${round(r)} ${round(r)} 0 0 1 0 ${round(h - r)}`,
    `V ${round(r)}`,
    `A ${round(r)} ${round(r)} 0 0 1 ${round(r)} 0`,
    'Z',
  ].join(' ');
}

export default defineComponent({
  name: 'CardShape',
  props: {
    radius: { type: Number, default: RADIUS },
    bevel: { type: Number, default: BEVEL },
  },
  setup(props) {
    const box = ref({ w: 0, h: 0 });
    const root = ref(null);
    let observer = null;

    /** Размер берём у самого элемента: карточка режется по своей реальной ширине. */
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

    const d = computed(() => cardPath(box.value.w, box.value.h, props.radius, props.bevel));

    return { root, d, box };
  },
  template: `
  <span ref="root" class="card-shape absolute inset-0 -z-10 pointer-events-none" aria-hidden="true">
    <svg v-if="box.w" class="card-shape__svg w-full h-full block"
         :viewBox="'0 0 ' + box.w + ' ' + box.h" preserveAspectRatio="none">
      <path class="card-shape__path" :d="d" vector-effect="non-scaling-stroke"/>
    </svg>
  </span>`,
});
