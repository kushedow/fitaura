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
import { firstExerciseIndex, planRows, pluralForm, trainingStats } from '../trainings/index.js';
import { muscleLoad } from '../muscles.js';
import MuscularAnatomy from '../components/common/MuscularAnatomy.js';

/** Миллисекунды → «3,4»: число секунд с десятыми, без единицы измерения. */
function seconds(ms) {
  const value = Number(ms) || 0;
  if (!value) return '';
  return (value / 1000).toFixed(1).replace('.', ',');
}

/** Секунды → «1 час 20 мин 15 сек»: до секунды, без нулевых частей. */
function clock(sec) {
  const total = Math.max(0, Math.round(Number(sec) || 0));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secondsLeft = total % 60;
  const parts = [];
  if (hours) parts.push(`${hours} ${pluralForm(hours, { one: 'час', few: 'часа', many: 'часов' })}`);
  if (minutes) parts.push(`${minutes} мин`);
  if (secondsLeft || !parts.length) parts.push(`${secondsLeft} сек`);
  return parts.join(' ');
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
        const unitWord = acc.hold
          ? pluralForm(done, { one: 'удержание', few: 'удержания', many: 'удержаний' }, 'удержаний')
          : pluralForm(done, { one: 'повтор', few: 'повтора', many: 'повторов' }, 'повторов');
        return {
          ...acc,
          done,
          target,
          unitLabel: unitWord,          // «100 повторов»: число и слово идут рядом
          complete: done >= target && target > 0,
          time: t ? t.timeLabel : '—',
          accuracy: t ? t.accuracy : null,
          /* качество, темп и время повтора подписаны по-русски: «85% точность»,
             «24 повтора / мин», «1,6–3,4 сек / повтор». У статики повторов нет —
             темп и время показывают прочерк. */
          quality: t && typeof t.accuracy === 'number' ? `${t.accuracy}% точность` : '—',
          tempo: t && t.tempoPerMin
            ? `${t.tempoPerMin} ${pluralForm(t.tempoPerMin,
              { one: 'повтор', few: 'повтора', many: 'повторов' }, 'повторов')} / мин`
            : '—',
          repTime: t && t.fastestMs
            ? `${seconds(t.fastestMs)}${t.slowestMs && t.slowestMs !== t.fastestMs
              ? `–${seconds(t.slowestMs)}` : ''} сек / повтор`
            : '—',
        };
      });
    });

    const accuracy = computed(() => {
      const values = rows.value.map((r) => r.accuracy).filter((v) => typeof v === 'number');
      if (!values.length) return null;
      return Math.round(values.reduce((a, v) => a + v, 0) / values.length);
    });

    const toTrainings = () => router.push({ name: 'workouts' });

    return {
      data, stats, elapsed, load, rows, accuracy, toTrainings,
    };
  },
  template: `
  <div class="finish max-w-[900px] mx-auto px-4 py-8 grid gap-6">

    <!-- шапка по центру: бейдж, название. Подзаголовок («Разбудить тело и разогнать
         кровь») убран: на итогах он повторяет то, что человек только что сделал -->
    <header class="finish__hero grid justify-items-center gap-1.5 text-center">
      <p class="finish__eyebrow rounded-full bg-emerald-500 px-4 py-1.5 tracking-wide text-white">
        тренировка пройдена
      </p>
      <h1 class="finish__title text-center font-normal tracking-tight">{{ data.title }}</h1>
    </header>

    <!-- карточка результатов: схема — 30 % ширины, итоги и список — 70 % -->
    <div class="finish__body grid gap-8 md:grid-cols-[minmax(0,3fr)_minmax(0,7fr)] items-start
                rounded-3xl bg-slate-900/40 p-9">

      <!-- схема: нагруженные зоны пульсируют по очереди -->
      <div class="finish__figure grid justify-items-center gap-2">
        <muscular-anatomy :intensity="load.intensity" :height="495" animated class="max-w-full" />
      </div>

      <div class="finish__details grid gap-5">

        <!-- сводка одной строкой: время словами и средняя точность -->
        <p class="finish__summary flex flex-wrap items-baseline gap-x-6 gap-y-1">
          <span class="finish__stat-value tabular-nums">{{ elapsed }}</span>
          <span class="finish__stat-accuracy tabular-nums">
            {{ accuracy === null ? '—' : accuracy + '% точность' }}
          </span>
        </p>

        <ul class="finish__list grid gap-2">
          <!-- строка упражнения: название подзаголовком, под ним четыре показателя.
               Цвета текста в карточке не задаём: всё наследует цвет экрана -->
          <li v-for="row in rows" :key="row.key"
              class="finish__row grid gap-1.5 py-2">
            <h3 class="finish__row-name t-subhead truncate font-normal">{{ row.name }}</h3>
            <ul class="finish__row-stats grid grid-cols-1 gap-0.5">
              <li class="finish__row-stat flex items-baseline gap-2">
                <span class="finish__row-count tabular-nums">{{ row.done }}</span>
                <span class="finish__row-unit">{{ row.unitLabel }}</span>
              </li>
              <li class="finish__row-stat">
                <span class="finish__row-accuracy tabular-nums">{{ row.quality }}</span>
              </li>
              <li class="finish__row-stat">
                <span class="finish__row-tempo tabular-nums">{{ row.tempo }}</span>
              </li>
              <li class="finish__row-stat">
                <span class="finish__row-times tabular-nums">{{ row.repTime }}</span>
              </li>
            </ul>
          </li>
        </ul>

      </div>

      <!-- кнопка внутри карточки, последней строкой на всю её ширину -->
      <div class="finish__actions col-span-full">
        <button class="finish__to-list w-full cursor-pointer px-9 py-4 rounded-2xl bg-emerald-500
 hover:bg-emerald-400 text-emerald-950 tracking-tight transition"
                @click="toTrainings">К тренировкам</button>
      </div>
    </div>

  </div>`,
});
