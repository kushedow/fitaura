/* Список упражнений с прогрессом: сколько времени человек провёл в каждом, какая
   доля точности и сколько сделано из плана. Данные копит training store на каждом
   кадре, поэтому строки растут прямо на глазах.

   Если открыта тренировка, в списке видны все её упражнения — включая те, к которым
   ещё не приступали (цель из файла тренировки). В свободном режиме список состоит
   из того, что успели поделать. */
import { computed, defineComponent } from 'vue';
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
    const training = useTrainingStore();
    const exercise = useExerciseStore();

    /** План текущей тренировки (в свободном режиме — пустой). */
    const plan = computed(() => training.runItems);

    const all = computed(() => {
      const tracked = training.trackedExercises;
      if (!plan.value.length) return tracked;      // свободный режим

      // сначала упражнения из плана с их целями, потом всё, что делали сверх плана
      const rows = new Map();
      for (const item of plan.value) {
        if (item.kind !== 'exercise') continue;
        const spec = exercise.byUuid(item.uuid);
        if (!spec) continue;
        const row = rows.get(spec.id) || {
          exerciseId: spec.id,
          name: spec.name,
          unit: spec.kind === 'static_hold' ? 'hold' : 'reps',
          times: 0,
          targetReps: 0,
          targetHold: 0,
          timeMs: 0,
          timeLabel: timeLabel(0),
          accuracy: null,
          reps: 0,
          sets: 0,
          active: false,
          started: false,
        };
        row.times += 1;
        row.targetReps += item.reps || 0;
        row.targetHold += item.seconds || 0;
        rows.set(spec.id, row);
      }
      for (const done of tracked) {
        const row = rows.get(done.exerciseId);
        if (!row) {
          rows.set(done.exerciseId, done);
          continue;
        }
        Object.assign(row, {
          timeMs: done.timeMs,
          timeLabel: done.timeLabel,
          accuracy: done.accuracy,
          reps: done.reps,
          sets: done.sets,
          active: done.active,
          started: done.timeMs > 0 || done.sets > 0,
        });
      }
      // активное — наверх, остальные остаются в порядке плана
      return [...rows.values()].sort((a, b) => Number(b.active) - Number(a.active));
    });

    const rows = computed(() => (props.limit > 0 ? all.value.slice(0, props.limit) : all.value));
    const total = computed(() => training.trackedTotal);
    const restCount = computed(() => Math.max(0, all.value.length - rows.value.length));
    const startedCount = computed(() => all.value.filter((row) => row.started).length);

    const unitLabel = (row) => (row.unit === 'hold' ? 'удержаний' : 'повторов');

    /** Цель пункта: «12 повторов» или «20 с» (у статики). */
    const targetLabel = (row) => {
      if (row.targetHold) return `${row.targetHold} с`;
      if (row.targetReps) return `${row.targetReps} ${row.unit === 'hold' ? 'удерж.' : 'повторов'}`;
      return '';
    };

    return {
      rows, all, total, restCount, startedCount, plan,
      accuracyClass, barClass, unitLabel, targetLabel,
    };
  },
  template: `
  <section class="grid gap-2">
    <div class="flex items-baseline justify-between">
      <h3 class="text-[11px] uppercase tracking-widest text-slate-500 font-bold">Упражнения</h3>
      <span class="text-[11px] text-slate-500 tabular-nums">
        <template v-if="plan.length">{{ startedCount }} / {{ all.length }}</template>
        <template v-else>{{ rows.length }}</template>
      </span>
    </div>

    <p v-if="!rows.length" class="text-[12px] text-slate-500 leading-snug">
      пока пусто — включите камеру и начните упражнение, время и точность
      будут копиться сами
    </p>

    <div v-else class="grid gap-1">
      <div v-for="row in rows" :key="row.exerciseId"
           class="rounded-lg px-2 py-1.5 grid gap-1"
           :class="row.active ? 'bg-emerald-500/10' : 'bg-slate-900/60'">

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
      </div>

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
