/* Экран завершения тренировки: что вышло и по каким группам били.

   Слева — схема мышц крупно, нагруженные зоны пульсируют (`animated` у
   `MuscularAnatomy`): видно, что именно забрало тренировку. Справа — итоги числами
   и построчно по упражнениям (сделано из цели, время, точность). Данные те же, что
   у правой колонки и карточки: `planRows`, `trackedExercises`, `muscleLoad` — экран
   ничего не пересчитывает по-своему.

   Сюда попадают последним шагом программы (`Exercise.js`), а по адресу экран
   открывается только для завершённого прогона — иначе возвращает к программе. */
import { computed, defineComponent } from 'vue';
import { useRouter } from 'vue-router';
import { useExerciseStore } from '../stores/exercise.js';
import { useTrainingStore } from '../stores/training.js';
import { firstExerciseIndex, planRows, trainingStats } from '../trainings/index.js';
import { muscleLoad } from '../muscles.js';
import MuscularAnatomy from '../components/common/MuscularAnatomy.js';

/** Секунды → «12:40»: тренировка длиннее часа не бывает, часы не нужны. */
function clock(sec) {
  const total = Math.max(0, Math.round(Number(sec) || 0));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

export default defineComponent({
  name: 'FinishView',
  components: { MuscularAnatomy },
  props: { trainingId: { type: String, required: true } },
  setup(props) {
    const router = useRouter();
    const exercise = useExerciseStore();
    const training = useTrainingStore();

    const data = computed(() => training.trainingById(props.trainingId));
    const run = computed(() => (training.run?.id === props.trainingId ? training.run : null));
    const finished = computed(() => Boolean(run.value && run.value.finishedAt));
    const stats = computed(() => (data.value ? trainingStats(data.value) : null));

    /* Открыли адрес без завершённого прогона — возвращаем к тренировке: страницы
       программы больше нет, поэтому ведём на её первый пункт. */
    if (!data.value || !finished.value) {
      const index = data.value ? firstExerciseIndex(data.value) : -1;
      router.replace(index >= 0
        ? { name: 'exercise', query: { training: props.trainingId, item: String(index) } }
        : { name: 'workouts' });
    }

    /** Сколько шла тренировка: от первого упражнения до последнего. */
    const elapsed = computed(() => {
      const r = run.value;
      if (!r?.startedAt) return '—';
      const end = r.finishedAt ? new Date(r.finishedAt) : new Date();
      return clock((end - new Date(r.startedAt)) / 1000);
    });

    /** Нагрузка по группам — та же, что на схеме в карточке. */
    const load = computed(() => (data.value
      ? muscleLoad(data.value, exercise.byUuid)
      : { intensity: {}, groups: [] }));

    /**
     * Построчно по упражнениям: строки плана (`planRows`) сворачиваем по упражнению —
     * в программах с раундами одно движение идёт несколькими пунктами.
     */
    const rows = computed(() => {
      if (!data.value) return [];
      const tracked = new Map((training.trackedExercises || []).map((r) => [r.exerciseId, r]));
      const byExercise = new Map();
      for (const row of planRows(data.value, run.value, exercise.byUuid)) {
        if (row.kind !== 'exercise') continue;
        const acc = byExercise.get(row.exerciseId) || {
          key: row.exerciseId,
          name: row.name,
          hold: row.spec?.kind === 'static_hold',
          targetReps: 0,
          targetHold: 0,
          doneReps: 0,
          items: 0,
          doneItems: 0,
        };
        acc.targetReps += row.targetReps || 0;
        acc.targetHold += row.targetHold || 0;
        acc.doneReps += row.doneReps || 0;
        acc.items += 1;
        if (row.done) acc.doneItems += 1;
        byExercise.set(row.exerciseId, acc);
      }
      return [...byExercise.values()].map((acc) => {
        const t = tracked.get(acc.key);
        const done = acc.hold ? acc.doneItems : acc.doneReps;
        const target = acc.hold ? acc.items : acc.targetReps;
        const unit = acc.hold
          ? (target === 1 ? 'удержание' : target < 5 ? 'удержания' : 'удержаний')
          : (target === 1 ? 'повтор' : target < 5 ? 'повтора' : 'повторов');
        return {
          ...acc,
          done,
          target,
          value: `${done} из ${target} ${unit}`,
          complete: done >= target && target > 0,
          time: t ? t.timeLabel : '—',
          accuracy: t ? t.accuracy : null,
        };
      });
    });

    const totalReps = computed(() => rows.value.reduce((sum, r) => sum + (r.hold ? 0 : r.done), 0));
    const doneExercises = computed(() => rows.value.filter((r) => r.complete).length);
    const accuracy = computed(() => {
      const values = rows.value.map((r) => r.accuracy).filter((v) => typeof v === 'number');
      if (!values.length) return null;
      return Math.round(values.reduce((a, v) => a + v, 0) / values.length);
    });

    const toTrainings = () => router.push({ name: 'workouts' });

    return {
      data, stats, elapsed, load, rows,
      totalReps, doneExercises, accuracy, toTrainings,
    };
  },
  template: `
  <div class="finish max-w-[900px] mx-auto px-4 py-8 grid gap-6">

    <!-- шапка по центру: бейдж, название. Подзаголовок («Разбудить тело и разогнать
         кровь») убран: на итогах он повторяет то, что человек только что сделал -->
    <header class="finish__hero grid justify-items-center gap-1.5 text-center">
      <p class="finish__eyebrow rounded-full border border-emerald-400/40
                bg-emerald-500/15 px-4 py-1.5 uppercase tracking-[0.2em] text-emerald-300">
        тренировка пройдена
      </p>
      <h1 class="finish__title text-center tracking-tight">{{ data.title }}</h1>
    </header>

    <!-- карточка результатов: схема — 30 % ширины, итоги и список — 70 % -->
    <div class="finish__body grid gap-6 md:grid-cols-[minmax(0,3fr)_minmax(0,7fr)] items-start
                rounded-3xl border border-slate-700/70 bg-slate-900/40 p-5">

      <!-- схема: нагруженные зоны пульсируют по очереди -->
      <div class="finish__figure grid justify-items-center gap-2">
        <muscular-anatomy :intensity="load.intensity" :height="330" animated />
      </div>

      <div class="finish__details grid gap-5">

        <!-- итоги столбиком: подпись слева, значение справа — четыре строки вместо сетки -->
        <dl class="finish__summary grid grid-cols-1 gap-2">
          <div class="finish__stat flex items-baseline justify-between gap-3 rounded-xl bg-slate-800/60 px-4 py-2.5">
            <dt class="uppercase tracking-wider text-slate-500">время</dt>
            <dd class="finish__stat-value text-white tabular-nums leading-tight">{{ elapsed }}</dd>
          </div>
          <div class="finish__stat flex items-baseline justify-between gap-3 rounded-xl bg-slate-800/60 px-4 py-2.5">
            <dt class="uppercase tracking-wider text-slate-500">упражнений</dt>
            <dd class="finish__stat-value text-white tabular-nums leading-tight">{{ doneExercises }} / {{ rows.length }}</dd>
          </div>
          <div class="finish__stat flex items-baseline justify-between gap-3 rounded-xl bg-slate-800/60 px-4 py-2.5">
            <dt class="uppercase tracking-wider text-slate-500">повторов</dt>
            <dd class="finish__stat-value text-white tabular-nums leading-tight">{{ totalReps }}</dd>
          </div>
          <div class="finish__stat flex items-baseline justify-between gap-3 rounded-xl bg-slate-800/60 px-4 py-2.5">
            <dt class="uppercase tracking-wider text-slate-500">точность</dt>
            <dd class="finish__stat-value text-white tabular-nums leading-tight">{{ accuracy === null ? '—' : accuracy + '%' }}</dd>
          </div>
        </dl>

        <section class="finish__exercises grid gap-1.5">
          <h2 class="finish__section uppercase tracking-[0.2em] text-slate-500">по упражнениям</h2>
          <ul class="finish__list grid gap-1">
            <li v-for="row in rows" :key="row.key"
                class="finish__row flex items-baseline gap-2 rounded-lg px-2 py-1.5"
                :class="row.complete ? 'bg-emerald-500/10' : 'bg-slate-800/40'">
              <span class="finish__row-name min-w-0 truncate text-slate-200">{{ row.name }}</span>
              <span class="finish__row-value ml-auto shrink-0 font-semibold tabular-nums"
                    :class="row.complete ? 'text-emerald-300' : 'text-white'">{{ row.value }}</span>
              <span class="finish__row-time shrink-0 w-11 text-right tabular-nums text-slate-500">{{ row.time }}</span>
              <span class="finish__row-accuracy shrink-0 w-10 text-right tabular-nums text-slate-400">
                {{ row.accuracy === null ? '—' : row.accuracy + '%' }}
              </span>
            </li>
          </ul>
        </section>

        <!-- кнопка живёт в колонке с итогами: под списком упражнений, а не отдельной
             полосой под всем экраном -->
        <div class="finish__actions flex justify-end">
          <button class="finish__to-list cursor-pointer px-9 py-4 rounded-2xl bg-emerald-500 hover:bg-emerald-400
 text-emerald-950 font-bold tracking-tight transition"
                  @click="toTrainings">К тренировкам</button>
        </div>

      </div>
    </div>

  </div>`,
});
