/* Карточка тренировки для ленты: иконки упражнений, числа, схема мышц и уровень.

   Раньше карточка жила внутри страницы категории и была заодно кнопкой «открыть
   программу». Теперь лента одна на всё приложение, а карточка — самостоятельный
   компонент: она не знает ни про маршруты, ни про стор, ей приносят готовую строку
   `buildCard()` и просят сообщить `open`.

   Наведение на иконку упражнения подсвечивает на схеме ровно те группы мышц, которые
   это упражнение тренирует, и они пульсируют. Состояние держим номером наведённой
   иконки: строки пересчитываются, массивы в них новые, и сравнение по ссылке молча
   перестало бы совпадать.

   Фон — SVG-путь (`CardShape`) со скошенным правым верхним углом: он режется по
   реальному размеру карточки, поэтому скос и рамка сходятся на любой ширине. */
import { computed, defineComponent, onMounted, ref } from 'vue';
import { ensureFigures } from '../../figures.js';
import CardShape from '../common/CardShape.js';
import TabShape from '../common/TabShape.js';
import LevelMeter from '../common/LevelMeter.js';
import MuscularAnatomy from '../common/MuscularAnatomy.js';

export default defineComponent({
  name: 'TrainingCard',
  components: { CardShape, LevelMeter, MuscularAnatomy, TabShape },
  props: {
    /** строка из `buildCard()`: title, names, icons, numbers, muscles, level… */
    card: { type: Object, required: true },
  },
  emits: ['open'],
  setup(props) {
    // фигуры поз общие на приложение: иконки не делают своих запросов
    onMounted(ensureFigures);

    /** Номер наведённой иконки или null. */
    const hovered = ref(null);
    const highlight = computed(() => {
      const icon = hovered.value == null ? null : props.card.icons[hovered.value];
      return icon ? icon.muscles : [];
    });

    const numbersLeft = computed(() => props.card.numbers.filter((n) => n.side === 'left'));
    const numbersRight = computed(() => props.card.numbers.filter((n) => n.side === 'right'));

    return { hovered, highlight, numbersLeft, numbersRight };
  },
  template: `
  <button class="workout-card relative isolate grid gap-2 p-8 text-left transition cursor-pointer"
          :class="card.active ? 'workout-card--active' : ''"
          :data-training="card.id"
          data-pointer-click
          @click="$emit('open', card.id)">

    <!-- фон: скруглённый прямоугольник со скошенным правым верхним углом -->
    <card-shape class="workout-card__shape" />

    <span class="workout-card__head grid gap-2 text-center">
      <span class="workout-card__title font-semibold tracking-tight text-slate-100">{{ card.title }}</span>
      <span class="workout-card__subtitle t-caption leading-snug text-slate-400 line-clamp-2">{{ card.names }}</span>
    </span>

    <!-- числа слева и справа от схемы, уровень — под ккал.
         На узком экране (одна колонка в ленте) схема встаёт сверху во всю ширину, а
         числа идут под ней в две колонки: иначе карточка не сжимается уже ~660 px. -->
    <span class="workout-card__body grid grid-cols-2 md:grid-cols-[1fr_auto_1fr] items-center gap-2">
      <span class="workout-card__numbers grid gap-2 justify-items-start max-md:order-2">
        <span v-for="n in numbersLeft" :key="n.label" class="workout-card__number grid">
          <span class="workout-card__number-value t-number t-number--sm font-bold text-slate-100">{{ n.value }}</span>
          <span class="workout-card__number-label t-caption text-slate-400">{{ n.label }}</span>
        </span>
        <level-meter class="workout-card__level" :level="card.level" size="w-7 h-7" words />
      </span>

      <muscular-anatomy class="workout-card__anatomy max-md:order-1 max-md:col-span-2
                               max-md:justify-self-center"
                        :intensity="card.muscles" :height="252" :highlight="highlight" />

      <span class="workout-card__numbers workout-card__numbers--right grid gap-2 justify-items-end
                   text-right max-md:order-3">
        <span v-for="n in numbersRight" :key="n.label" class="workout-card__number grid justify-items-end">
          <span class="workout-card__number-value t-number t-number--sm font-bold text-slate-100">{{ n.value }}</span>
          <span class="workout-card__number-label t-caption text-slate-400">{{ n.label }}</span>
        </span>
      </span>
    </span>

    <!-- упражнения программы: навёл круг — на схеме подсветились его мышцы -->
    <span class="workout-card__icons flex flex-wrap items-center justify-center gap-2 pt-1">
      <span v-for="(icon, i) in card.icons" :key="i"
            class="workout-card__icon grid place-items-center rounded-2xl bg-slate-950/70
                   w-[84px] h-[84px] transition ring-1 ring-transparent"
            :class="hovered === i ? 'ring-emerald-400/70 bg-emerald-500/10' : ''"
            :title="icon.name" :data-exercise="icon.name" tabindex="0"
            @pointerenter="hovered = i" @pointerleave="hovered = null"
            @mouseenter="hovered = i" @mouseleave="hovered = null"
            @focusin="hovered = i" @focusout="hovered = null">
        <svg :viewBox="icon.box" preserveAspectRatio="xMidYMid meet"
             class="workout-card__icon-figure w-[62px] h-[62px]" v-html="icon.svg"></svg>
      </span>
    </span>

    <!-- незаконченная тренировка: зелёный ярлык-кнопка свисает под карточкой слева.
         Он внутри той же кнопки, поэтому нажатие и на нём открывает прогон. -->
    <span v-if="card.active" class="workout-card__resume absolute left-5 top-full z-10
                 inline-grid place-items-center px-8 pt-2 pb-2.5">
      <tab-shape class="workout-card__resume-shape" base="top" :slant="16" :radius="12" />
      <span class="workout-card__resume-text t-tab relative flex items-center gap-3">
        Продолжить <span aria-hidden="true">→</span>
      </span>
    </span>
  </button>`,
});
