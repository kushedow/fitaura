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
import { firstExerciseIndex, itemAmount, itemsOf, trainingStats } from '../trainings/index.js';

/* Сколько сегментов рисовать под пункт плана: по одному на повтор (не больше 40,
   как в правой колонке), у статики — один сегмент. */
function segmentPlan(item) {
  const reps = Number(item?.reps) || 0;
  if (reps) return Math.max(1, Math.min(reps, 40));
  return 1;
}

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
    // каталог приходит после первой отрисовки: пока его нет, не помечаем пункты
    // «не найдено» (иначе карточка мигает красной рамкой)
    const catalogReady = computed(() => exercise.exercises.length > 0);

    const rows = computed(() => {
      if (!data.value) return [];
      const out = [];
      let number = 0;
      let roundNow = null;
      for (const [index, item] of itemsOf(data.value).entries()) {
        // у программ с раундами рисуем заголовок «Раунд N» перед первым пунктом раунда
        if (item.round != null && item.round !== roundNow) {
          roundNow = item.round;
          out.push({ key: `h${index}`, kind: 'round', number: item.round });
        }
        if (item.kind === 'rest') {
          out.push({ key: `r${index}`, index, kind: 'rest', seconds: item.seconds || 0 });
          continue;
        }
        number += 1;
        const spec = exercise.byUuid(item.uuid);
        const poses = spec?.poses || [];
        const pose = poses[ICON_POSE] || poses[0] || null;
        // пройдено повторов в этом пункте: закрытый подход берём из run.done,
        // незакрытый — из счётчика текущего подхода
        const doneReps = run.value
          ? (run.value.done?.[index] ?? (run.value.index === index ? training.currentReps : 0))
          : 0;
        const segments = segmentPlan(item);
        const filled = Math.max(0, Math.min(segments, Number(doneReps) || 0));
        out.push({
          key: `e${index}`,
          index,
          kind: 'exercise',
          number,
          uuid: item.uuid,
          reps: item.reps || 0,
          seconds: item.seconds || 0,
          amount: itemAmount(item),
          name: spec?.name || 'упражнение не найдено',
          about: spec?.about || '',
          icon: figureToSvg(figures.value?.[pose?.figure], {
            monochrome: '#ffffff',
            highlight: spec?.trains || [],
            accent: '#34d399',
          }),
          // рамка по человечку: горизонтальные позы иначе выглядят точкой
          iconBox: figureViewBox(figures.value?.[pose?.figure]),
          hold: spec?.kind === 'static_hold',
          missing: catalogReady.value && !spec,
          done: Boolean(run.value && run.value.done?.[index] !== undefined),
          current: Boolean(run.value && run.value.index === index),
          segments: Array.from({ length: segments }, (_, i) => ({ i, filled: i < filled })),
          filled,
          progressLabel: `сделано ${filled} из ${segments}`,
        });
      }
      return out;
    });

    const openItem = (index) => router.push({
      name: 'exercise',
      query: { training: props.trainingId, item: String(index) },
    });

    const start = () => {
      // прогон идёт — продолжаем с текущего пункта; иначе начинаем с первого упражнения
      const resume = live.value && run.value.index != null ? run.value.index : -1;
      const index = resume >= 0 ? resume : firstExerciseIndex(data.value);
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
      <header class="training__header grid gap-3">
        <!-- кнопка справа от названия: пока прогон идёт, она продолжает с текущего пункта -->
        <div class="training__head flex items-start justify-between gap-4">
          <div class="training__titles min-w-0 grid gap-1.5">
            <h1 class="training__title text-2xl font-extrabold tracking-tight">{{ data.title }}</h1>
            <p class="training__subtitle text-sm text-slate-400">{{ data.subtitle }}</p>
          </div>
          <button @click="start"
                  class="training__start shrink-0 px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400
                         text-emerald-950 text-sm font-bold transition cursor-pointer whitespace-nowrap ">
            {{ live ? 'Продолжить' : 'Начать тренировку' }}
          </button>
        </div>
        <div class="training__meta flex flex-wrap gap-x-3 gap-y-1 text-[12px] text-slate-400">
          <span class="training__level px-2 py-0.5 rounded-lg border border-emerald-500/40 text-emerald-300">{{ data.level }}</span>
          <span>упражнений: <b class="text-slate-200">{{ stats.exercises }}</b></span>
          <span>перерывов: <b class="text-slate-200">{{ stats.rests }}</b></span>
          <span v-if="stats.reps">повторов: <b class="text-slate-200">{{ stats.reps }}</b></span>
          <span v-if="stats.holdSec">удержаний: <b class="text-slate-200">{{ stats.holdSec }} с</b></span>
          <span>≈ <b class="text-slate-200">{{ stats.minutes }}</b> мин</span>
          <span v-if="live" class="training__status training__status--live text-emerald-300">
            идёт · шаг {{ (run.index ?? 0) + 1 }} из {{ rows.length }}
          </span>
          <span v-else-if="run" class="training__status text-slate-500">
            пройдена {{ Object.keys(run.done || {}).length }} из {{ stats.exercises }}
          </span>
        </div>
      </header>

      <section class="training__plan grid gap-3">
        <h2 class="training__plan-title text-[11px] uppercase tracking-widest text-slate-500 font-bold">Программа</h2>

        <template v-for="row in rows" :key="row.key">
          <!-- заголовок раунда: только у программ, где пункты размечены по раундам -->
          <div v-if="row.kind === 'round'" class="training__round flex items-center gap-2 pt-1">
            <span class="training__round-label text-[11px] uppercase tracking-widest text-emerald-400 font-bold">
              Раунд {{ row.number }}
            </span>
            <span class="training__round-line flex-1 h-px bg-slate-700/70"></span>
          </div>

          <!-- перерыв -->
          <div v-if="row.kind === 'rest'"
               class="training__rest flex items-center gap-3 px-3 py-2 rounded-xl border border-dashed border-slate-700
                      text-[13px] text-slate-400">
            <span class="text-slate-600">⏸</span>
            <span>перерыв</span>
            <span class="text-slate-200 font-semibold">{{ row.seconds }} с</span>
          </div>

          <!-- карточка упражнения: доза стоит прямо в названии — «Приседания × 12» -->
          <button v-else-if="row.kind === 'exercise'" @click="openItem(row.index)"
                  :data-uuid="row.uuid"
                  class="training__card cursor-pointer text-left grid grid-cols-[auto_1fr] items-start gap-3
                         px-4 py-3.5 rounded-2xl border bg-slate-900/60 transition"
                  :class="row.missing ? 'border-red-400/50'
                          : row.current ? 'border-emerald-400/70 bg-emerald-500/5'
                          : 'border-slate-700/70 hover:border-emerald-500/60 hover:bg-slate-900'">

            <span class="training__icon w-14 h-14 shrink-0 grid place-items-center">
              <svg :viewBox="row.iconBox" preserveAspectRatio="xMidYMid meet"
                   class="training__icon-figure w-10 h-10" v-html="row.icon"></svg>
            </span>

            <span class="training__body min-w-0 grid gap-1">
              <span class="training__line flex items-baseline gap-2 min-w-0">
                <span class="training__name text-[17px] leading-tight font-bold text-slate-100 truncate">
                  {{ row.name }}
                </span>
                <span v-if="row.amount"
                      class="training__amount shrink-0 text-[17px] leading-tight font-bold text-emerald-300 tabular-nums">
                  × {{ row.amount }}
                </span>
                <span v-if="row.done" class="training__done shrink-0 text-[12px] text-emerald-400 font-semibold">✓</span>
              </span>
              <span v-if="row.about" class="training__about block text-[13px] text-slate-400 leading-snug">
                {{ row.about }}
              </span>
              <!-- сегментный прогресс: закрашивается по ходу тренировки -->
              <span class="training__progress flex gap-[2px] h-1.5 mt-1.5" :aria-label="row.progressLabel">
                <span v-for="segment in row.segments" :key="segment.i"
                      class="training__progress-segment flex-1 rounded-[1px] transition-colors duration-300"
                      :class="segment.filled ? 'bg-emerald-400' : 'bg-slate-700/70'"></span>
              </span>
            </span>
          </button>
        </template>
      </section>

      <footer class="training__uuid text-[11px] text-slate-500 font-mono">{{ data.uuid }}</footer>
    </template>
  </div>`,
});
