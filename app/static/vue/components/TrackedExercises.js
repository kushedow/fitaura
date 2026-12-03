/* Отслеженные упражнения: сколько времени человек провёл в каждом и насколько
   точно держал позу. Данные копит training store на каждом кадре, поэтому список
   живёт своей жизнью: пока упражнение идёт, его строка растёт прямо на глазах. */
import { computed, defineComponent } from 'vue';
import { useTrainingStore } from '../stores/training.js';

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

    const all = computed(() => training.trackedExercises);
    const rows = computed(() => (props.limit > 0 ? all.value.slice(0, props.limit) : all.value));
    const total = computed(() => training.trackedTotal);
    const restCount = computed(() => Math.max(0, all.value.length - rows.value.length));

    const unitLabel = (row) => (row.unit === 'hold' ? 'удержаний' : 'повторов');

    return { rows, total, restCount, accuracyClass, barClass, unitLabel };
  },
  template: `
  <section class="grid gap-2">
    <div class="flex items-baseline justify-between">
      <h3 class="text-[11px] uppercase tracking-widest text-slate-500 font-bold">Отслежено</h3>
      <span class="text-[11px] text-slate-500">
        {{ rows.length }}<template v-if="total.rows > rows.length"> из {{ total.rows }}</template>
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
                :class="row.active ? 'bg-emerald-400' : 'bg-slate-600'"></span>
          <span class="truncate text-[13px] font-semibold"
                :class="row.active ? 'text-emerald-200' : 'text-slate-300'">{{ row.name }}</span>
          <span class="ml-auto shrink-0 text-[13px] font-bold tabular-nums text-slate-200">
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
            {{ row.accuracy == null ? 'точность —' : row.accuracy + '%' }}
          </span>
          <span class="shrink-0 text-[11px] text-slate-500 tabular-nums">
            {{ row.reps }} {{ unitLabel(row) }}<template v-if="row.sets"> · {{ row.sets }} подх.</template>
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
