/* Категория тренировок: `/workouts/<категория>` — программы по две в ряд.

   Карточка повторяет макет: наверху название и состав словами, в середине — аватар
   с подсвеченными мышцами, слева и справа числа (время, ккал, круги/упражнения, повторы),
   под калориями — гирьки уровня со словом «легко / норм / сложно», снизу — плитки
   упражнений этой программы. Правый верхний угол скошен: фон карточки — SVG-путь
   (`CardShape`) со скосом и рамкой по контуру, поэтому скос настоящий, а не наложение
   цвета страницы.

   Всё крупно: экран для управления рукой. Список программ не всегда влезает в окно,
   а прокрутить рукой нельзя, поэтому под сеткой — две большие кнопки «ниже» и «выше»:
   ими список листается тем же указателем.

   Иконки упражнений живые: навели круг (или мышь) на иконку — на схеме подсвечиваются
   и пульсируют именно те группы мышц, которые это упражнение тренирует. Так карточка
   отвечает на вопрос «а что даёт вот это упражнение», не открывая программу. Наведение
   ловим обычными `pointerenter`/`pointerleave`: указатель рукой шлёт их сам (см.
   `HandPointer.js`), иначе рука подсветку не включала бы. */
import { computed, defineComponent, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { useExerciseStore } from '../stores/exercise.js';
import { useTrainingStore } from '../stores/training.js';
import {
  TRAINING_TAGS, firstExerciseIndex, getTraining, itemsOf, trainingKcal, trainingRounds,
  trainingsByTag,
} from '../trainings/index.js';
import { muscleLoad } from '../muscles.js';
import { ensureFigures, figures } from '../figures.js';
import { figureToSvg, figureViewBox } from '../draw.js';
import CardShape from '../components/common/CardShape.js';
import MuscularAnatomy from '../components/common/MuscularAnatomy.js';
import LevelMeter from '../components/common/LevelMeter.js';
import HandPointer from '../components/common/HandPointer.js';

const ICON_POSE = 1;      // вторая поза упражнения — самая выразительная для иконки
const MAX_ICONS = 4;      // столько плиток упражнений в карточке
const SCROLL_STEP = 0.8;  // на сколько прокручивать окно кнопкой

export default defineComponent({
  name: 'CategoryView',
  components: { CardShape, HandPointer, LevelMeter, MuscularAnatomy },
  props: { category: { type: String, required: true } },
  setup(props) {
    const router = useRouter();
    const exercise = useExerciseStore();
    const training = useTrainingStore();

    // у маршрута статические props (адрес может быть slug'ом), поэтому берём пропс
    const tag = computed(() => TRAINING_TAGS.find((t) => t.id === props.category) || null);
    const label = computed(() => (tag.value ? tag.value.label : 'Тренировки'));

    const scrolled = ref(0);        // сколько уже прокрутили — решает, какие кнопки видны
    const canDown = ref(false);     // ниже есть что показать
    /* Что подсвечено: «id карточки → номер наведённой иконки». Храним номер, а не сам
       список мышц: карточки пересчитываются, массивы в них новые, и сравнение по ссылке
       молча перестало бы совпадать. Держим на карточку, а не одно значение на экран:
       карточек в ряду две, и подсветка не должна перескакивать между ними. */
    const hovered = ref({});

    function hoverExercise(cardId, index) {
      hovered.value = { ...hovered.value, [cardId]: index };
    }
    function clearHover(cardId) {
      if (hovered.value[cardId] == null) return;
      hovered.value = { ...hovered.value, [cardId]: null };
    }

    /** Группы мышц наведённого упражнения — для схемы. */
    function highlightOf(card) {
      const index = hovered.value[card.id];
      if (index == null) return [];
      const icon = card.icons[index];
      return icon ? icon.muscles : [];
    }

    /** Иконка упражнения: силуэт из спрайтов поз, «тренируемые» части — акцентом.

        Заодно запоминаем группы мышц упражнения (`muscles` из спеки): по ним карточка
        подсвечивает схему, когда на иконку навели круг. */
    function iconOf(spec) {
      const poses = spec?.poses || [];
      const pose = poses[ICON_POSE] || poses[0] || null;
      const muscles = Object.entries(spec?.muscles || {})
        .filter(([, weight]) => Number(weight) > 0.15)
        .map(([id]) => id);
      return {
        muscles,
        name: spec?.name || '',
        svg: figureToSvg(figures.value?.[pose?.figure], {
          monochrome: '#ffffff',
          highlight: spec?.trains || [],
          accent: '#34d399',
        }),
        box: figureViewBox(figures.value?.[pose?.figure]),
      };
    }

    const cards = computed(() => trainingsByTag(training.trainings, props.category).map((t) => {
      const stats = training.statsOf(t);
      const rounds = trainingRounds(t);
      // уникальные упражнения по порядку — их имена и иконки
      const seen = new Set();
      const specs = [];
      for (const item of itemsOf(t)) {
        if (item.kind !== 'exercise' || !item.uuid || seen.has(item.uuid)) continue;
        seen.add(item.uuid);
        const spec = exercise.byUuid(item.uuid);
        if (spec) specs.push(spec);
      }
      return {
        ...t,
        stats,
        muscles: muscleLoad(t, exercise.byUuid).intensity,
        active: training.run?.id === t.id && !training.run.finishedAt,
        names: specs.map((spec) => spec.name).join(', '),
        icons: specs.slice(0, MAX_ICONS).map(iconOf),
        numbers: [
          { value: stats.minutes, label: 'минут', side: 'left' },
          { value: rounds || stats.exercises, label: rounds ? 'круга' : 'упражнений', side: 'right' },
          { value: trainingKcal(t), label: 'ккал', side: 'left' },
          {
            value: stats.holdSec > stats.reps ? stats.holdSec : stats.reps,
            label: stats.holdSec > stats.reps ? 'секунд' : 'повторов',
            side: 'right',
          },
        ],
      };
    }));

    /* Выбор тренировки ведёт сразу на экран упражнения, к её первому пункту:
       отдельной страницы программы больше нет. */
    const open = (id) => {
      const data = getTraining(id);
      const index = data ? firstExerciseIndex(data) : -1;
      if (index < 0) {
        router.push({ name: 'workouts' });
        return;
      }
      router.push({ name: 'exercise', query: { training: id, item: String(index) } });
    };
    const back = () => router.push({ name: 'workouts' });

    /** Прокрутка списка: рукой жест скролла не сделать, поэтому кнопки. */
    function scrollPage(direction) {
      window.scrollBy({ top: direction * window.innerHeight * SCROLL_STEP, behavior: 'smooth' });
    }
    function trackScroll() {
      scrolled.value = window.scrollY || 0;
      canDown.value = window.scrollY + window.innerHeight < document.documentElement.scrollHeight - 8;
    }
    onMounted(() => {
      ensureFigures();
      trackScroll();
      window.addEventListener('scroll', trackScroll, { passive: true });
    });
    onBeforeUnmount(() => window.removeEventListener('scroll', trackScroll));

    return {
      label, cards, open, back, scrolled, canDown, scrollPage,
      hovered, hoverExercise, clearHover, highlightOf,
      numbersOf: (card) => card.numbers.filter((n) => n.side === 'left'),
      numbersRight: (card) => card.numbers.filter((n) => n.side === 'right'),
    };
  },
  template: `
  <div class="category w-full px-6 py-5 grid gap-4">

    <!-- Одна шапка: «назад» слева, название по центру экрана (третья колонка пустая,
         чтобы центр сетки совпадал с центром страницы). -->
    <header class="category__head grid grid-cols-3 items-center gap-4">
      <button class="category__back cursor-pointer justify-self-start rounded-2xl bg-slate-800/80 px-7 py-3
                     font-semibold tracking-tight text-slate-100 transition
                     hover:bg-emerald-500/20 ring-1 ring-slate-700 hover:ring-emerald-400/60"
              data-pointer-click
              @click="back">← Назад</button>

      <h1 class="category__title text-center tracking-tight">{{ label }}</h1>
    </header>

    <div class="category__grid grid grid-cols-1 lg:grid-cols-2 gap-5">
      <button v-for="card in cards" :key="card.id"
              class="category__card relative isolate grid gap-3 px-8 py-7 text-left transition
                     cursor-pointer"
              :class="card.active ? 'category__card--active' : ''"
              data-pointer-click
              @click="open(card.id)">

        <!-- фон карточки: скруглённый прямоугольник со скошенным правым верхним углом -->
        <card-shape class="category__card-shape" />

        <span class="category__card-head grid gap-4 text-center">
          <span class="category__card-title font-semibold tracking-tight text-slate-100">{{ card.title }}</span>
          <span class="category__card-subtitle t-caption leading-snug text-slate-400 line-clamp-2">{{ card.names }}</span>
        </span>

        <!-- числа слева и справа от аватара, как в макете -->
        <span class="category__card-body grid grid-cols-[1fr_auto_1fr] items-center gap-3">
          <span class="category__numbers category__numbers--left grid gap-2 justify-items-start">
            <span v-for="n in numbersOf(card)" :key="n.label" class="category__number grid">
              <span class="category__number-value t-number font-bold text-slate-100">{{ n.value }}</span>
              <span class="category__number-label t-caption text-slate-400">{{ n.label }}</span>
            </span>

            <!-- уровень: гирьки и короткое слово под ними -->
            <level-meter class="category__card-level" :level="card.level" size="w-7 h-7" words />
          </span>

          <muscular-anatomy class="category__card-anatomy" :intensity="card.muscles" :height="336"
                            :highlight="highlightOf(card)" />

          <span class="category__numbers category__numbers--right grid gap-2 justify-items-end text-right">
            <span v-for="n in numbersRight(card)" :key="n.label" class="category__number grid justify-items-end">
              <span class="category__number-value t-number font-bold text-slate-100">{{ n.value }}</span>
              <span class="category__number-label t-caption text-slate-400">{{ n.label }}</span>
            </span>
          </span>
        </span>

        <!-- упражнения программы — плитками, как на странице тренировки -->
        <span class="category__card-icons flex flex-wrap items-center justify-center gap-2">
          <span v-for="(icon, i) in card.icons" :key="i"
                class="category__icon grid place-items-center rounded-2xl bg-slate-950/70
                       w-[84px] h-[84px] transition ring-1 ring-transparent"
                :class="hovered[card.id] === i
                  ? 'ring-emerald-400/70 bg-emerald-500/10' : ''"
                :title="icon.name"
                :data-exercise="icon.name"
                @pointerenter="hoverExercise(card.id, i)"
                @pointerleave="clearHover(card.id)"
                @mouseenter="hoverExercise(card.id, i)"
                @mouseleave="clearHover(card.id)"
                @focusin="hoverExercise(card.id, i)"
                @focusout="clearHover(card.id)"
                tabindex="0">
            <svg :viewBox="icon.box" preserveAspectRatio="xMidYMid meet"
                 class="category__icon-figure w-[62px] h-[62px]" v-html="icon.svg"></svg>
          </span>
          <span v-if="card.active" class="category__card-live text-emerald-300">продолжить →</span>
        </span>
      </button>
    </div>

    <!-- листать список рукой: жест скролла указателю недоступен -->
    <div class="category__scroll flex items-center justify-center gap-4">
      <button v-if="scrolled > 8"
              class="category__scroll-button cursor-pointer rounded-2xl bg-slate-800/80 px-8 py-3
                     font-semibold text-slate-100 ring-1 ring-slate-700 transition hover:ring-emerald-400/60"
              data-pointer-click
              @click="scrollPage(-1)">↑ выше</button>
      <button v-if="canDown"
              class="category__scroll-button cursor-pointer rounded-2xl bg-slate-800/80 px-8 py-3
                     font-semibold text-slate-100 ring-1 ring-slate-700 transition hover:ring-emerald-400/60"
              data-pointer-click
              @click="scrollPage(1)">↓ ниже</button>
    </div>

    <hand-pointer />
  </div>`,
});
