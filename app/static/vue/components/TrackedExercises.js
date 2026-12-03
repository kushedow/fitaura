/* Список упражнений с прогрессом — он же переключатель: клик по строке открывает
   упражнение. Показывает, сколько времени человек провёл в каждом, какая доля точности
   и сколько сделано из плана; данные копит training store на каждом кадре.

   В тренировке список — это её план (включая пункты, к которым ещё не приступали,
   с целями из файла тренировки). В свободном режиме — весь каталог упражнений. */
import { computed, defineComponent } from 'vue';
import { useRouter } from 'vue-router';
import { timeLabel, useTrainingStore } from '../stores/training.js';
import { useExerciseStore } from '../stores/exercise.js';

/** Цвет доли точности: 80+ — уверенно, 50+ — терпимо, ниже — надо поправить. */
function accuracyClass(value) {
  if (value == null) return 'text-slate-500';
  if (value >= 80) return 'text-emerald-400';
  if (value >= 50) return 'text-amber-400';
  return 'text-red-400';
}

function barClass(value) {
  if (value == null) return 'bg-slate-600';
  if (value >= 80) return 'bg-emerald-400';
  if (value >= 50) return 'bg-amber-400';
  return 'bg-red-500';
}

export default defineComponent({
  name: 'TrackedExercises',
  props: {
    /** Сколько строк показывать без прокрутки (0 — все). */
    limit: { type: Number, default: 0 },
  },
  setup(props) {
    const router = useRouter();
    const training = useTrainingStore();
    const exercise = useExerciseStore();

    /** План текущей тренировки (в свободном режиме — пустой). */
    const plan = computed(() => training.runItems);

    const all = computed(() => {
      const done = new Map(training.trackedExercises.map((row) => [row.exerciseId, row]));

      const makeRow = (spec) => {
        const tracked = done.get(spec.id);
        return {
          exerciseId: spec.id,
          name: spec.name,
          unit: spec.kind === 'static_hold' ? 'hold' : 'reps',
          targetReps: 0,
          targetHold: 0,
          timeMs: tracked ? tracked.timeMs : 0,
          timeLabel: tracked ? tracked.timeLabel : timeLabel(0),
          accuracy: tracked ? tracked.accuracy : null,
          reps: tracked ? tracked.reps : 0,
          sets: tracked ? tracked.sets : 0,
          active: spec.id === exercise.exerciseId,
          started: Boolean(tracked && (tracked.timeMs > 0 || tracked.sets > 0)),
        };
      };

      // свободный режим: каталог целиком — по нему же и переключаемся
      if (!plan.value.length) return exercise.exercises.map(makeRow);

      const rows = new Map();
      for (const item of plan.value) {
        if (item.kind !== 'exercise') continue;
        const spec = exercise.byUuid(item.uuid);
        if (!spec) continue;
        const row = rows.get(spec.id) || makeRow(spec);
        row.targetReps += item.reps || 0;
        row.targetHold += item.seconds || 0;
        rows.set(spec.id, row);
      }
      // упражнения, сделанные сверх плана, тоже показываем
      for (const tracked of done.values()) {
        if (!rows.has(tracked.exerciseId)) {
          rows.set(tracked.exerciseId, {
            ...tracked,
            targetReps: 0,
            targetHold: 0,
            active: tracked.exerciseId === exercise.exerciseId,
          });
        }
      }
      // активное — наверх, остальные остаются в порядке плана
      return [...rows.values()].sort((a, b) => Number(b.active) - Number(a.active));
    });

    const rows = computed(() => (props.limit > 0 ? all.value.slice(0, props.limit) : all.value));
    const total = computed(() => training.trackedTotal);
    const restCount = computed(() => Math.max(0, all.value.length - rows.value.length));
    const startedCount = computed(() => all.value.filter((row) => row.started).length);

    /** Клик по строке: в тренировке — переход к пункту плана, свободно — выбор упражнения. */
    function open(row) {
      const items = training.runItems;
      if (training.run && items.length) {
        const index = items.findIndex((item) => item.kind === 'exercise'
          && exercise.byUuid(item.uuid)?.id === row.exerciseId);
        if (index >= 0) {
          router.push({ name: 'exercise', query: { training: training.run.id, item: String(index) } });
          return;
        }
      }
      exercise.select(row.exerciseId);
    }

    const unitLabel = (row) => (row.unit === 'hold' ? 'удержаний' : 'повторов');

    /** Цель пункта: «12 повторов» или «20 с» (у статики). */
    const targetLabel = (row) => {
      if (row.targetHold) return `${row.targetHold} с`;
      if (row.targetReps) return `${row.targetReps} ${row.unit === 'hold' ? 'удерж.' : 'повторов'}`;
      return '';
    };

    return {
      rows, all, total, restCount, startedCount, plan, open,
      accuracyClass, barClass, unitLabel, targetLabel,
    };
  },
  template: `
  <section class="grid gap-2">
    <div class="flex items-baseline justify-between">
      <h3 class="text-[11px] uppercase tracking-widest text-slate-500 font-bold">Упражнения</h3>
      <span class="text-[11px] text-slate-500 tabular-nums">
        {{ startedCount }} / {{ all.length }}
      </span>
    </div>

    <p v-if="!rows.length" class="text-[12px] text-slate-500 leading-snug">
      список пуст — каталог упражнений ещё не загрузился
    </p>

    <div v-else class="grid gap-1">
      <button v-for="row in rows" :key="row.exerciseId"
              type="button"
              @click="open(row)"
              :title="row.name"
              class="text-left rounded-lg px-2 py-1.5 grid gap-1 border transition
                     hover:border-emerald-500/50 focus:outline-none focus:border-emerald-500"
              :class="row.active
                ? 'bg-emerald-500/10 border-emerald-400/60'
                : 'bg-slate-900/60 border-transparent hover:bg-slate-900'">

        <div class="flex items-baseline gap-2">
          <span class="w-1.5 h-1.5 rounded-full shrink-0"
                :class="row.active ? 'bg-emerald-400' : row.started ? 'bg-slate-500' : 'bg-slate-700'"></span>
          <span class="truncate text-[13px] font-semibold"
                :class="row.active ? 'text-emerald-200'
                        : row.started ? 'text-slate-300' : 'text-slate-500'">{{ row.name }}</span>
          <span class="ml-auto shrink-0 text-[13px] font-bold tabular-nums"
                :class="row.started ? 'text-slate-200' : 'text-slate-600'">
            {{ row.timeLabel }}
          </span>
        </div>

        <div class="flex items-center gap-2 pl-3.5">
          <div class="h-1 flex-1 rounded-full bg-slate-800 overflow-hidden">
            <div class="h-full rounded-full transition-all duration-300"
                 :class="barClass(row.accuracy)"
                 :style="{ width: (row.accuracy ?? 0) + '%' }"></div>
          </div>
          <span class="shrink-0 text-[11px] tabular-nums font-semibold"
                :class="accuracyClass(row.accuracy)">
            {{ row.accuracy == null ? '—' : row.accuracy + '%' }}
          </span>
          <span class="shrink-0 text-[11px] text-slate-500 tabular-nums">
            <template v-if="targetLabel(row)">{{ row.reps }} / {{ targetLabel(row) }}</template>
            <template v-else>{{ row.reps }} {{ unitLabel(row) }}</template>
          </span>
        </div>
      </button>

      <div v-if="restCount" class="text-[11px] text-slate-500 pl-2">и ещё {{ restCount }}…</div>

      <div class="flex items-center gap-2 px-2 pt-1 mt-0.5 border-t border-slate-700/60
                  text-[11px] text-slate-400">
        <span>всего</span>
        <span class="tabular-nums font-semibold text-slate-200">{{ total.timeLabel }}</span>
        <span class="ml-auto tabular-nums">
          средняя точность
          <b :class="accuracyClass(total.accuracy)">
            {{ total.accuracy == null ? '—' : total.accuracy + '%' }}
          </b>
        </span>
      </div>
    </div>
  </section>`,
});
