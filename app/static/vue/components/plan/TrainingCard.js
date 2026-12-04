/* Карточка пункта программы: иконка, «название × доза», описание и полоска прогресса.

   Иконка — белый SVG человечка во **второй позе** упражнения (той, которую нужно
   поймать), части тела из поля `trains` покрашены зелёным: видно, что именно
   работает. Пока каталог не пришёл, карточка не кричит «упражнение не найдено» —
   иначе рамка мигает красной на первой отрисовке.

   Карточка ничего не решает: строка плана приходит пропом (`planRows`), клик
   уходит наружу событием `open` — экран сам знает, куда вести. */
import { computed, defineComponent, onMounted } from 'vue';
import { figureToSvg, figureViewBox } from '../../draw.js';
import { ensureFigures, figures } from '../../figures.js';
import RepSegments from '../common/RepSegments.js';

// вторая поза — та, которую нужно поймать; если поза одна, берём её
const ICON_POSE = 1;

export default defineComponent({
  name: 'PlanCard',
  components: { RepSegments },
  props: {
    /** Строка плана из `planRows`: index, uuid, name, amount, spec, segments, filled… */
    row: { type: Object, required: true },
    /** Каталог уже загрузился: только тогда «не найдено» — правда. */
    catalogReady: { type: Boolean, default: false },
  },
  emits: ['open'],
  setup(props) {
    onMounted(ensureFigures);

    const poses = computed(() => props.row.spec?.poses || []);
    const pose = computed(() => poses.value[ICON_POSE] || poses.value[0] || null);
    const icon = computed(() => figureToSvg(figures.value?.[pose.value?.figure], {
      monochrome: '#ffffff',
      highlight: props.row.spec?.trains || [],
      accent: '#34d399',
    }));
    // рамка по человечку: горизонтальные позы иначе выглядят точкой
    const iconBox = computed(() => figureViewBox(figures.value?.[pose.value?.figure]));
    const missing = computed(() => props.row.missing && props.catalogReady);

    return { icon, iconBox, missing };
  },
  template: `
  <button @click="$emit('open', row.index)"
          :data-uuid="row.uuid"
          class="plan-card cursor-pointer text-left grid grid-cols-[auto_1fr] items-start gap-3
                 px-4 py-3.5 rounded-2xl border bg-slate-900/60 transition"
          :class="missing ? 'border-red-400/50'
                  : row.current ? 'border-emerald-400/70 bg-emerald-500/5'
                  : 'border-slate-700/70 hover:border-emerald-500/60 hover:bg-slate-900'">

    <span class="plan-card__icon w-14 h-14 shrink-0 grid place-items-center">
      <svg :viewBox="iconBox" preserveAspectRatio="xMidYMid meet"
           class="plan-card__icon-figure w-10 h-10" v-html="icon"></svg>
    </span>

    <span class="plan-card__body min-w-0 grid gap-1">
      <span class="plan-card__line flex items-baseline gap-2 min-w-0">
        <span class="plan-card__name text-[17px] leading-tight font-bold text-slate-100 truncate">
          {{ row.name }}
        </span>
        <span v-if="row.amount"
              class="plan-card__amount shrink-0 text-[17px] leading-tight font-bold text-emerald-300 tabular-nums">
          × {{ row.amount }}
        </span>
        <span v-if="row.done" class="plan-card__done shrink-0 text-[12px] text-emerald-400 font-semibold">✓</span>
      </span>
      <span v-if="row.spec?.about" class="plan-card__about block text-[13px] text-slate-400 leading-snug">
        {{ row.spec.about }}
      </span>
      <!-- сегментный прогресс: закрашивается по ходу тренировки -->
      <rep-segments class="plan-card__progress h-1.5 mt-1.5"
                    :count="row.segments.length" :filled="row.filled"
                    :label="row.progressLabel" />
    </span>
  </button>`,
});
