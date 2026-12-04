/* Экран программы: карточки упражнений по порядку и перерывы между ними.

   Карточка повторяет наш обычный язык: иконка упражнения, название, короткое
   описание, чипы «что тренируется» и цель. Иконка — белый SVG человечка во
   **второй позе** упражнения (той, которую нужно поймать), а части тела из поля
   `trains` покрашены зелёным: видно, что именно работает. */
import { computed, defineComponent, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { api } from '../api.js';
import { figureToSvg, figureViewBox } from '../draw.js';
import { useExerciseStore } from '../stores/exercise.js';
import { useTrainingStore } from '../stores/training.js';
import {
  bodyPartLabels, firstExerciseIndex, itemTarget, itemsOf, trainingStats,
} from '../trainings/index.js';

const VIEW_LABEL = { side: 'сбоку', front: 'фронтально' };
// вторая поза — та, которую нужно поймать; если поза одна, берём её
const ICON_POSE = 1;

export default defineComponent({
  name: 'TrainingView',
  props: { trainingId: { type: String, required: true } },
  setup(props) {
    const router = useRouter();
    const exercise = useExerciseStore();
    const training = useTrainingStore();
    const figures = ref(null);

    onMounted(async () => {
      try {
        figures.value = (await api.figures()).figures;
      } catch {
        figures.value = null;
      }
    });

    const data = computed(() => training.trainingById(props.trainingId));
    const stats = computed(() => (data.value ? trainingStats(data.value) : null));
    const run = computed(() => (training.run?.id === props.trainingId ? training.run : null));
    const live = computed(() => Boolean(run.value && !run.value.finishedAt));

    /** Пункты списка: упражнение подтягиваем из каталога по uuid. */
    const rows = computed(() => {
      if (!data.value) return [];
      let number = 0;
      return itemsOf(data.value).map((item, index) => {
        if (item.kind === 'rest') {
          return { key: `r${index}`, index, kind: 'rest', seconds: item.seconds || 0 };
        }
        number += 1;
        const spec = exercise.byUuid(item.uuid);
        const poses = spec?.poses || [];
        const pose = poses[ICON_POSE] || poses[0] || null;
        return {
          key: `e${index}`,
          index,
          kind: 'exercise',
          number,
          uuid: item.uuid,
          reps: item.reps || 0,
          seconds: item.seconds || 0,
          target: itemTarget(item),
          name: spec?.name || 'упражнение не найдено',
          about: spec?.about || '',
          parts: bodyPartLabels(spec),
          icon: figureToSvg(figures.value?.[pose?.figure], {
            monochrome: '#ffffff',
            highlight: spec?.trains || [],
            accent: '#34d399',
          }),
          // рамка по человечку: горизонтальные позы иначе выглядят точкой
          iconBox: figureViewBox(figures.value?.[pose?.figure]),
          view: spec ? (VIEW_LABEL[spec.view] || spec.view) : '',
          hold: spec?.kind === 'static_hold',
          hints: spec?.view_hint || '',
          missing: !spec,
          done: Boolean(run.value && run.value.done?.[index] !== undefined),
          current: Boolean(run.value && run.value.index === index),
        };
      });
    });

    const openItem = (index) => router.push({
      name: 'exercise',
      query: { training: props.trainingId, item: String(index) },
    });

    const start = () => {
      const index = firstExerciseIndex(data.value);
      if (index < 0) return;
      training.enterItem(props.trainingId, index);
      openItem(index);
    };

    const back = () => router.push({ name: 'trainings' });

    return { data, stats, run, live, rows, openItem, start, back, training, exercise };
  },
  template: `
  <div class="training max-w-[900px] mx-auto px-4 py-6 grid gap-5">

    <button @click="back" class="training__back cursor-pointer justify-self-start text-[13px] text-slate-400 hover:text-slate-200 transition">
      ← все тренировки
    </button>

    <div v-if="!data" class="training__missing rounded-xl border border-red-400/40 bg-red-500/10 px-4 py-3 text-sm text-red-200">
      Тренировка «{{ trainingId }}» не найдена — проверьте файлы в trainings/.
    </div>

    <template v-else>
      <header class="training__header grid gap-2">
        <h1 class="training__title text-2xl font-extrabold tracking-tight">{{ data.title }}</h1>
        <p class="training__subtitle text-sm text-slate-400">{{ data.subtitle }}</p>
        <div class="training__meta flex flex-wrap gap-x-3 gap-y-1 text-[12px] text-slate-400">
          <span class="training__level px-2 py-0.5 rounded-lg border border-emerald-500/40 text-emerald-300">{{ data.level }}</span>
          <span>упражнений: <b class="text-slate-200">{{ stats.exercises }}</b></span>
          <span>перерывов: <b class="text-slate-200">{{ stats.rests }}</b></span>
          <span v-if="stats.reps">повторов: <b class="text-slate-200">{{ stats.reps }}</b></span>
          <span v-if="stats.holdSec">удержаний: <b class="text-slate-200">{{ stats.holdSec }} с</b></span>
          <span>≈ <b class="text-slate-200">{{ stats.minutes }}</b> мин</span>
        </div>
        <div class="training__actions flex flex-wrap items-center gap-2 pt-1">
          <button @click="start"
                  class="training__start px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-emerald-950
                         text-sm font-bold transition cursor-pointer ">Начать тренировку</button>
          <span v-if="live" class="training__status training__status--live text-[12px] text-emerald-300">
            идёт · шаг {{ (run.index ?? 0) + 1 }} из {{ rows.length }}
          </span>
          <span v-else-if="run" class="training__status text-[12px] text-slate-500">
            пройдена {{ Object.keys(run.done || {}).length }} из {{ stats.exercises }}
          </span>
        </div>
      </header>

      <section class="training__plan grid gap-3">
        <h2 class="training__plan-title text-[11px] uppercase tracking-widest text-slate-500 font-bold">Программа</h2>

        <template v-for="row in rows" :key="row.key">
          <!-- перерыв -->
          <div v-if="row.kind === 'rest'"
               class="training__rest flex items-center gap-3 px-3 py-2 rounded-xl border border-dashed border-slate-700
                      text-[13px] text-slate-400">
            <span class="text-slate-600">⏸</span>
            <span>перерыв</span>
            <span class="text-slate-200 font-semibold">{{ row.seconds }} с</span>
          </div>

          <!-- карточка упражнения -->
          <button v-else @click="openItem(row.index)"
                  :data-uuid="row.uuid"
                  class="training__card cursor-pointer text-left grid grid-cols-[auto_1fr_auto] items-start gap-3
                         px-4 py-3.5 rounded-2xl border bg-slate-900/60 transition"
                  :class="row.missing ? 'border-red-400/50'
                          : row.current ? 'border-emerald-400/70 bg-emerald-500/5'
                          : 'border-slate-700/70 hover:border-emerald-500/60 hover:bg-slate-900'">

            <span class="training__icon w-14 h-14 shrink-0 grid place-items-center rounded-full
                         border border-slate-700 bg-slate-950/70"
                  :class="row.done ? 'border-emerald-500/60' : ''">
              <svg :viewBox="row.iconBox" preserveAspectRatio="xMidYMid meet"
                   class="training__icon-figure w-9 h-9" v-html="row.icon"></svg>
            </span>

            <span class="training__body min-w-0 grid gap-1">
              <span class="training__name block text-[17px] leading-tight font-bold text-slate-100 truncate">
                {{ row.name }}
              </span>
              <span v-if="row.about" class="training__about block text-[13px] text-slate-400 leading-snug">
                {{ row.about }}
              </span>
              <span class="training__chips flex flex-wrap items-center gap-1.5 pt-1">
                <span v-for="part in row.parts" :key="part"
                      class="training__chip px-2.5 py-0.5 rounded-lg text-[12px] font-semibold
                             bg-emerald-500/10 text-emerald-300 border border-emerald-500/30">{{ part }}</span>
                <span class="training__hint text-[11px] text-slate-500">
                  {{ row.view }}<template v-if="row.hold"> · статика</template>
                </span>
              </span>
            </span>

            <span class="training__side shrink-0 grid justify-items-end gap-1.5">
              <svg viewBox="0 0 24 24" class="training__chevron w-4 h-4 text-slate-500"
                   fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round">
                <path d="M6 9l6 6 6-6"/>
              </svg>
              <span class="training__target text-[13px] font-bold text-emerald-300 tabular-nums whitespace-nowrap">
                {{ row.target }}
              </span>
              <span v-if="row.done" class="training__done text-[11px] text-emerald-400 font-semibold">✓ сделано</span>
            </span>
          </button>
        </template>
      </section>

      <footer class="training__uuid text-[11px] text-slate-500 font-mono">{{ data.uuid }}</footer>
    </template>
  </div>`,
});
