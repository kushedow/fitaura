/* Плитки поз: схема человечка из figures.json, имя, полоса прогресса удержания
   и точность, с которой поза взята.

   Плитка и точность отвечают на разные вопросы: зелёная плитка — «поза поймана»
   (условия выполнялись hold_ms), а число рядом — с какой техникой её держали
   (средняя точность кадров удержания). Без числа зелёные плитки и низкая
   точность упражнения выглядели противоречием.

   Фигурка нарисована теми же цветами, что человечек на плитках программ: белое тело,
   тренируемые части (`trains`) — зелёным акцентом. Поэтому плитки тёмные, как карточки
   программ: на светлом фоне белая фигурка была бы не видна.

   Плитки стоят **поверх кадра камеры**, столбиком у левого края (`views/Exercise.js`):
   смотреть надо на себя, а не на полосу под видео, которая отнимала высоту у кадра.
   Поза, которую надо взять сейчас, вдвое крупнее остальных — её и ищут глазами первой.
   Кликов по плиткам нет, поэтому ввод они не перехватывают (`pointer-events-none`).

   Столбик **всегда влезает в кадр целиком**: размер фигурок считается от доступной
   высоты (кадр минус плашка сверху и плашка скорости снизу), а если поз много — у
   неактивных плиток прячется подпись, остаются только фигурки. Раньше здесь стоял
   `max-h` с обрезкой, и у упражнений с четырьмя-пятью позами нижние просто срезались.

   Плитки стоят вплотную друг к другу (без зазоров) и без яркой обводки у активной позы:
   текущую видно по размеру — она вдвое крупнее. Подпись позы масштабируется вместе с
   кадром (`--pose-font`), иначе на большом окне она утопает, а на маленьком не влезает. */

const TOP_INSET = 112;      // плитки начинаются ниже плашки сверху
const BOTTOM_INSET = 92;    // и не доходят до плашки скорости распознавания
const GAP = 0;              // плитки стоят вплотную, зазоров нет
const NAME_H = 56;          // подпись с точностью под фигуркой
const NAME_H_COMPACT = 18;  // в тесном режиме у неактивных плиток подписи нет
const MIN_UNIT = 26;        // меньше фигурка уже не читается
const COMFORT = 56;         // если фигурки пришлось уменьшить мельче — лучше спрятать подписи
const MAX_UNIT = 96;        // обычный размер неактивной позы
import { computed, defineComponent, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { accuracyLabel, accuracyStyle } from '../../accuracy.js';
import { figureToSvg } from '../../draw.js';
import { ensureFigures, figures } from '../../figures.js';
import { useExerciseStore } from '../../stores/exercise.js';
import { useTrainingStore } from '../../stores/training.js';

export default defineComponent({
  name: 'PoseSteps',
  setup() {
    const exercise = useExerciseStore();
    const training = useTrainingStore();

    // фигуры общие на всё приложение: свой запрос на каждую плитку не нужен
    onMounted(ensureFigures);

    /* Доступная высота: кадр целиком минус верхняя плашка и плашка скорости. */
    const root = ref(null);
    const available = ref(0);
    let observer = null;

    /* Кадр — сосед, а не предок: плитки лежат в обёртке `.exercise__stage`, рядом с
       `.stage`. Обёртка и кадр одного размера, берём её высоту. */
    function measure() {
      const el = root.value;
      const frame = el && el.parentElement;
      const height = frame ? frame.getBoundingClientRect().height : 0;
      if (!height) return;
      /* Нижний блок кадра (показатели + подсказка) бывает разной высоты: подсказка
         тянется по тексту. Поэтому отступ снизу берём по факту, а не константой. */
      const bottom = document.querySelector('.stage__bottom');
      const reserve = bottom
        ? bottom.getBoundingClientRect().height + 12
        : BOTTOM_INSET;
      available.value = Math.max(0, height - TOP_INSET - reserve);
    }

    /* Следим и за кадром, и за самим столбиком: его высота меняется, когда появляется
       подпись точности, — без этого пересчёта столбик вырастал уже после подгонки.
       Наблюдателя ставим, когда элемент появился: на монтировании плиток ещё нет
       (`v-if`), и ссылка пустая. */
    /* Всё, что читает и меняет размеры, — только через кадр: в обработчике ResizeObserver
       нельзя ни менять размеры, ни дёргать реактивные значения, от которых они зависят,
       иначе браузер пишет «loop completed with undelivered notifications». */
    function onResize() {
      const run = () => { measure(); adjustLeft = 8; adjust(); };
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run);
      else run();
    }

    onMounted(() => {
      measure();
      window.addEventListener('resize', onResize);
    });
    onBeforeUnmount(() => {
      if (observer) observer.disconnect();
      window.removeEventListener('resize', onResize);
    });

    const poses = computed(() => {
      const spec = exercise.exercise;
      const scores = training.poseAccuracy || [];
      const list = (exercise.poses || []).map((pose, i) => {
        const figure = spec?.poses?.[i]?.figure;
        const accuracy = typeof scores[i] === 'number' ? scores[i] : null;
        return {
          ...pose,
          svg: figureToSvg(figures.value?.[figure], {
            monochrome: '#ffffff',
            highlight: spec?.trains || [],
            accent: '#34d399',
          }),
          fill: Math.min(1, pose.done ? 1 : pose.progress || 0) * 100,
          accuracy,
          accuracyLabel: accuracy == null ? '' : accuracyLabel(accuracy),
          accuracyClass: accuracy == null ? '' : accuracyStyle(accuracy, 'text'),
        };
      });
      /* Текущая поза — первой: она вдвое крупнее и должна быть видна всегда, даже если
         поз у упражнения пять и весь столбик в кадр не влезает. Порядок остальных
         сохраняем — по нему читается, что идёт дальше. */
      return list.sort((a, b) => Number(b.active) - Number(a.active));
    });

    /* Раскладка столбика: текущая поза вдвое крупнее, остальные одного размера.
       Размер подбираем **по факту**: после отрисовки меряем высоту столбика и, если она
       больше доступной, уменьшаем фигурки (и в конце прячем подписи у неактивных поз).
       Считать «на бумаге» бесполезно: высоту плитки задают ещё подпись, точность и
       отступы, и любая формула разъезжается с реальностью. */
    const unit = ref(MAX_UNIT);
    const compact = ref(false);
    let adjustLeft = 0;

    function restack() {
      unit.value = MAX_UNIT;
      compact.value = false;
      adjustLeft = 8;              // сколько раз можно уменьшать за один пересчёт
      measure();
      nextTick(adjust);
    }

    /** Подогнать высоту столбика под доступную: уменьшаем фигурки, потом прячем подписи. */
    function adjust() {
      const el = root.value;
      if (!el || !available.value) return;
      if (adjustLeft <= 0) return;
      const height = el.getBoundingClientRect().height;
      const budget = available.value;
      if (height <= budget + 1) return;
      const next = Math.max(MIN_UNIT, Math.floor(unit.value * ((budget - GAP) / height)));
      adjustLeft -= 1;
      // фигурки выходят мелкими — сначала прячем подписи у неактивных поз
      if (next < COMFORT && !compact.value) {
        compact.value = true;
        nextTick(adjust);
        return;
      }
      if (next < unit.value) {
        unit.value = next;
        nextTick(adjust);
        return;
      }
      if (!compact.value) {
        compact.value = true;      // фигурки уже мелкие — прячем подписи у неактивных
        nextTick(adjust);
      }
    }

    /* Ссылка на контейнер. Функциональная, потому что обычный `ref="root"` в `v-if`
       иногда не успевает привязаться к моменту `onMounted`. Только запоминаем элемент:
       пересчёт запускают монтирование, смена числа поз и ResizeObserver — иначе получается
       петля «пересчёт → перерисовка → ссылка → пересчёт». */
    function setRoot(el) {
      if (el === root.value) return;
      root.value = el || null;
      if (!el) return;
      if (typeof ResizeObserver === 'function') {
        if (!observer) observer = new ResizeObserver(onResize);
        observer.disconnect();
        observer.observe(el);
        if (el.parentElement) observer.observe(el.parentElement);
        /* Нижний блок (показатели + подсказка) меняет высоту вслед за текстом подсказки:
           без наблюдения за ним столбик поз не пересчитывался и наезжал на подсказку. */
        const bottom = document.querySelector('.stage__bottom');
        if (bottom) observer.observe(bottom);
      }
      nextTick(restack);
    }

    /** Размер фигурки: текущая — вдвое крупнее. */
    const sizeOf = (index) => (index === 0 ? unit.value * 2 : unit.value);

    /* Подпись масштабируется вместе с кадром: от 18 px в тесном режиме до 36 px на
       большом кадре. Через CSS-переменную, потому что типографский порог в index.html
       перебивает обычный font-size — `.t-pose` там же объявлено исключением. */
    const nameSize = computed(() => {
      const base = Math.round(unit.value * 0.42);
      return Math.max(18, Math.min(36, base));
    });

    /* Пересчёт запускаем ПОСЛЕ отрисовки: в момент срабатывания вотчера элемента ещё нет,
       и ссылка на контейнер пустая. */
    watch(() => poses.value.length, () => nextTick(restack));
    watch(available, () => { adjustLeft = 8; nextTick(adjust); });
    onMounted(() => nextTick(restack));

    return { setRoot, poses, sizeOf, compact, nameSize };
  },
  template: `
  <div v-if="poses.length" :ref="setRoot"
       class="poses pointer-events-none flex flex-col items-stretch"
       :style="{ gap: '0px', '--pose-font': nameSize + 'px' }">
    <div v-for="(pose, i) in poses" :key="pose.index"
         class="poses__item relative overflow-hidden rounded-xl border px-2 pt-2 pb-1.5
 grid justify-items-center gap-1 transition-all duration-200 bg-slate-900/80 backdrop-blur-sm"
         :class="pose.done
 ? 'border-emerald-400/70 bg-emerald-500/15'
 : pose.active
 ? 'poses__item--current border-slate-700/80 bg-slate-900/85'
 : 'border-slate-700/80'">
      <div class="poses__fill absolute inset-y-0 left-0 bg-emerald-700/30 transition-all duration-150"
           :style="{ width: pose.fill + '%' }"></div>

      <!-- текущая поза — вдвое крупнее: к ней и возвращается взгляд -->
      <svg viewBox="0 0 100 100" class="poses__figure relative"
           :style="{ width: sizeOf(i) + 'px', height: sizeOf(i) + 'px' }" v-html="pose.svg"></svg>

      <!-- в тесном режиме подписи остаются только у текущей позы: иначе столбик не влезает -->
      <div v-if="!compact || pose.active"
           class="poses__name t-pose relative text-center font-medium"
           :class="pose.done ? 'text-emerald-200' : pose.active ? 'text-sky-200' : 'text-slate-400'">
        {{ pose.name }}
      </div>

      <span v-if="pose.accuracyLabel && (!compact || pose.active)"
            class="poses__accuracy t-pose relative leading-none tabular-nums font-bold"
            :class="pose.accuracyClass">{{ pose.accuracyLabel }}</span>

      <span v-if="pose.done"
            class="poses__check absolute top-0.5 right-1.5 text-emerald-400 font-black">✓</span>
    </div>
  </div>`,
});
