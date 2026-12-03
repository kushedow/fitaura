/* Экран одной тренировки: список упражнений и перерывов по порядку.
   Клик по упражнению открывает экран упражнения с уже выбранным упражнением. */
import { computed, defineComponent } from 'vue';
import { useRouter } from 'vue-router';
import { useExerciseStore } from '../stores/exercise.js';
import { useTrainingStore } from '../stores/training.js';
import { firstExerciseIndex, itemTarget, itemsOf, trainingStats } from '../trainings/index.js';

const VIEW_LABEL = { side: 'сбоку', front: 'фронтально' };

export default defineComponent({
  name: 'TrainingView',
  props: { trainingId: { type: String, required: true } },
  setup(props) {
    const router = useRouter();
    const exercise = useExerciseStore();
    const training = useTrainingStore();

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
        const ex = exercise.byUuid(item.uuid);
        return {
          key: `e${index}`,
          index,
          kind: 'exercise',
          number,
          uuid: item.uuid,
          reps: item.reps || 0,
          seconds: item.seconds || 0,
          target: itemTarget(item),
          name: ex?.name || 'упражнение не найдено',
          view: ex ? (VIEW_LABEL[ex.view] || ex.view) : '',
          hold: ex?.kind === 'static_hold',
          hints: ex?.view_hint || '',
          missing: !ex,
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
  <div class="max-w-[900px] mx-auto px-4 py-6 grid gap-5">

    <button @click="back" class="justify-self-start text-[13px] text-slate-400 hover:text-slate-200 transition cursor-pointer ">
      ← все тренировки
    </button>

    <div v-if="!data" class="rounded-xl border border-red-400/40 bg-red-500/10 px-4 py-3 text-sm text-red-200">
      Тренировка «{{ trainingId }}» не найдена — проверьте файлы в trainings/.
    </div>

    <template v-else>
      <header class="grid gap-2">
        <h1 class="text-2xl font-extrabold tracking-tight">{{ data.title }}</h1>
        <p class="text-sm text-slate-400">{{ data.subtitle }}</p>
        <div class="flex flex-wrap gap-x-3 gap-y-1 text-[12px] text-slate-400">
          <span class="px-2 py-0.5 rounded-lg border border-slate-600 text-slate-300">{{ data.level }}</span>
          <span>упражнений: <b class="text-slate-200">{{ stats.exercises }}</b></span>
          <span>перерывов: <b class="text-slate-200">{{ stats.rests }}</b></span>
          <span v-if="stats.reps">повторов: <b class="text-slate-200">{{ stats.reps }}</b></span>
          <span v-if="stats.holdSec">удержаний: <b class="text-slate-200">{{ stats.holdSec }} с</b></span>
          <span>≈ <b class="text-slate-200">{{ stats.minutes }}</b> мин</span>
        </div>
        <div class="flex flex-wrap items-center gap-2 pt-1">
          <button @click="start"
                  class="px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-emerald-950
                         text-sm font-bold transition cursor-pointer ">Начать тренировку</button>
          <span v-if="live" class="text-[12px] text-emerald-300">
            идёт · шаг {{ (run.index ?? 0) + 1 }} из {{ rows.length }}
          </span>
          <span v-else-if="run" class="text-[12px] text-slate-500">
            пройдена {{ Object.keys(run.done || {}).length }} из {{ stats.exercises }}
          </span>
        </div>
      </header>

      <section class="grid gap-2">
        <h2 class="text-[11px] uppercase tracking-widest text-slate-500 font-bold">Порядок</h2>

        <template v-for="row in rows" :key="row.key">
          <!-- перерыв -->
          <div v-if="row.kind === 'rest'"
               class="flex items-center gap-3 px-3 py-2 rounded-xl border border-dashed border-slate-700
                      text-[13px] text-slate-400">
            <span class="text-slate-600">⏸</span>
            <span>перерыв</span>
            <span class="text-slate-200 font-semibold">{{ row.seconds }} с</span>
          </div>

          <!-- упражнение -->
          <button v-else @click="openItem(row.index)"
                  class="text-left flex items-center gap-3 px-3 py-3 rounded-xl border bg-slate-900/50 transition cursor-pointer "
                  :class="row.missing ? 'border-red-400/50'
                          : row.current ? 'border-emerald-400/60'
                          : 'border-slate-700/70 hover:border-slate-500'">
            <span class="w-8 h-8 shrink-0 grid place-items-center rounded-lg bg-slate-800
                         text-[13px] font-bold tabular-nums"
                  :class="row.done ? 'text-emerald-300' : 'text-slate-300'">
              {{ row.done ? '✓' : row.number }}
            </span>
            <span class="min-w-0 flex-1">
              <span class="block text-sm font-semibold truncate">{{ row.name }}</span>
              <span class="block text-[11px] text-slate-500 truncate">
                {{ row.view }}<template v-if="row.hold"> · статика</template> · {{ row.hints }}
              </span>
            </span>
            <span class="shrink-0 text-[13px] font-bold text-slate-200 tabular-nums">{{ row.target }}</span>
          </button>
        </template>
      </section>

      <footer class="text-[11px] text-slate-500 font-mono">{{ data.uuid }}</footer>
    </template>
  </div>`,
});
