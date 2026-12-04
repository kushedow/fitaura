/* Список упражнений с прогрессом — он же переключатель: клик по строке открывает
   упражнение. Показывает, сколько времени человек провёл в каждом, какая доля точности
   и сколько сделано из плана; данные копит training store на каждом кадре.

   В тренировке список — это её план (включая пункты, к которым ещё не приступали,
   с целями из файла тренировки). В свободном режиме — весь каталог упражнений. */
import { computed, defineComponent } from 'vue';
import { useRouter } from 'vue-router';
import { timeLabel, useTrainingStore } from '../stores/training.js';
import { useExerciseStore } from '../stores/exercise.js';
import { accuracyFill, accuracyLabel, accuracyStyle, repScoreFromFrames } from '../accuracy.js';
import { planRows } from '../trainings/index.js';

/* Пороги и цвета — в accuracy.js, здесь только раскладка. */
const accuracyClass = (value) => accuracyStyle(value, 'text');
const barClass = (value) => accuracyStyle(value, 'bar');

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

    /**
     * Строки плана: по пункту на строку. В «Отжиманиях лесенкой» это девятнадцать
     * ступеней ×1…×10…×1, а не одно упражнение на сто повторов.
     */
    const planList = computed(() => (
      training.run && plan.value.length
        ? planRows(training.runTraining, training.run, exercise.byUuid, training.currentReps)
        : []
    ));
    const planCount = computed(() => planList.value.filter((row) => row.kind === 'exercise').length);
    /** Для шапки: сколько шагов плана сделано. */
    const totalSteps = computed(() => planList.value.filter((row) => row.kind === 'exercise' && row.done).length
      + ' / ' + planCount.value);

    const all = computed(() => {
      const done = new Map(training.trackedExercises.map((row) => [row.exerciseId, row]));

      const makeRow = (spec) => {
        const tracked = done.get(spec.id);
        return {
          exerciseId: spec.id,
          uuid: spec.uuid,
          name: spec.name,
          unit: spec.kind === 'static_hold' ? 'hold' : 'reps',
          targetReps: 0,
          targetHold: 0,
          timeMs: tracked ? tracked.timeMs : 0,
          timeLabel: tracked ? tracked.timeLabel : timeLabel(0),
          accuracy: tracked ? tracked.accuracy : null,
          reps: tracked ? tracked.reps : 0,
          repScores: tracked ? tracked.repScores : [],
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
          const spec = exercise.byUuid(tracked.exerciseId);
          rows.set(tracked.exerciseId, {
            ...tracked,
            uuid: spec ? spec.uuid : null,
            targetReps: 0,
            targetHold: 0,
            active: tracked.exerciseId === exercise.exerciseId,
          });
        }
      }
      // порядок плана: строки пронумерованы, поэтому список не перескакивает
      return [...rows.values()];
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

    /** Есть ли запись этого повтора (в шаблоне нельзя лезть в стор напрямую). */
    function hasReplay(row, index) {
      if (index >= row.reps) return false;                        // повтор ещё не сделан
      const record = exercise.replays[row.exerciseId];
      const rep = record && record.reps ? record.reps[index] : null;
      return Boolean(rep && rep.frames && rep.frames.length);
    }

    /** Есть ли запись повтора у пункта плана: его номер = смещение в плане + номер. */
    function hasPlanReplay(row, k) {
      if (k >= row.doneReps) return false;                        // этот повтор ещё не сделан
      return hasReplay({ exerciseId: row.exerciseId, reps: row.doneReps }, row.repOffset + k);
    }

    /** Клик по сегменту пункта плана: открывает запись повтора по адресу. */
    function openPlanRep(row, k) {
      if (!hasPlanReplay(row, k)) return;
      router.push({
        query: { ...router.currentRoute.value.query, replay: row.uuid, rep: String(row.repOffset + k + 1) },
      });
    }

    function openPlanItem(row) {
      router.push({ name: 'exercise', query: { training: training.run.id, item: String(row.index) } });
    }

    /**
     * Клик по сегменту: повтор открывается через адрес — uuid упражнения и номер
     * повтора уходят в query, поэтому ссылку можно скопировать и перезагрузить
     * страницу, а состояние не теряется.
     */
    function openRep(row, index) {
      if (!hasReplay(row, index)) return;
      router.push({
        query: { ...router.currentRoute.value.query, replay: row.uuid, rep: String(index + 1) },
      });
    }

    /** Сколько сегментов в полоске: по числу повторов цели (у статики — один). */
    const segmentCount = (row) => Math.max(1, Math.min(row.targetReps || row.reps || 1, 40));

    /**
     * Оценка повтора: сначала из самой записи (кадры удержания по позам), иначе
     * из стора. Запись — источник правды: по ней же считается кольцо в окне
     * повтора, поэтому цвет сегмента и число в окне не расходятся.
     */
    function repScore(row, index) {
      const record = exercise.replays[row.exerciseId];
      const rep = record && record.reps ? record.reps[index] : null;
      const fromFrames = rep ? repScoreFromFrames(rep.frames) : null;
      if (fromFrames != null) return fromFrames;
      const stored = (row.repScores || [])[index];
      return typeof stored === 'number' ? stored : null;
    }

    /** Цвет сегмента: качество конкретного повтора. Не сделано — тёмный. */
    function segmentClass(row, index) {
      if (index >= row.reps) return 'bg-slate-800';
      const score = repScore(row, index);
      if (typeof score !== 'number') return 'bg-emerald-400/45';   // повтор был, оценки нет
      return barClass(score);
    }

    /** Цвет сегмента пункта плана: качество уже сделанного повтора. */
    function planSegmentClass(row, k) {
      if (k >= row.filled) return 'bg-slate-800';
      const offset = row.repOffset + k;
      const record = exercise.replays[row.exerciseId];
      const rep = record && record.reps ? record.reps[offset] : null;
      const score = rep ? repScoreFromFrames(rep.frames) : null;
      if (typeof score !== 'number') return 'bg-emerald-400/50';
      return barClass(score);
    }

    /** Счётчик: «12/12» когда есть цель, иначе просто число повторов. */
    const countLabel = (row) => (
      row.targetReps ? `${row.reps}/${row.targetReps}` : `${row.reps}`
    );

    return {
      rows, all, total, restCount, startedCount, plan, open, openRep, hasReplay,
      planList, planCount, totalSteps, hasPlanReplay, openPlanRep, openPlanItem, planSegmentClass,
      accuracyClass, barClass, accuracyLabel, accuracyFill, segmentCount, segmentClass, countLabel,
      repScore,
    };
  },
  template: `
  <section class="tracked grid gap-2">
    <div class="tracked__header flex items-baseline justify-between">
      <h3 class="tracked__title text-[11px] uppercase tracking-widest text-slate-500 font-bold">Упражнения</h3>
      <span class="tracked__count text-[11px] text-slate-500 tabular-nums">
        {{ planList.length ? totalSteps + ' шагов' : startedCount + ' / ' + all.length }}
      </span>
    </div>

    <p v-if="!rows.length" class="tracked__empty text-[12px] text-slate-500 leading-snug">
      список пуст — каталог упражнений ещё не загрузился
    </p>

    <!-- в тренировке список — это её план по пунктам: ступени лесенки видны отдельно -->
    <div v-if="planList.length" class="tracked__plan grid gap-1">
      <template v-for="row in planList" :key="row.key">
        <div v-if="row.kind === 'round'" class="tracked__round flex items-center gap-2 pt-1">
          <span class="tracked__round-label text-[10px] uppercase tracking-widest text-emerald-400 font-bold">
            Раунд {{ row.number }}
          </span>
          <span class="tracked__round-line flex-1 h-px bg-slate-700/60"></span>
        </div>

        <div v-else
             role="button"
             tabindex="0"
             @click="openPlanItem(row)"
             @keydown.enter="openPlanItem(row)"
             :title="row.name + ' × ' + row.amount"
             :data-uuid="row.uuid"
             :data-item="row.index"
             class="tracked__step cursor-pointer text-left rounded-lg px-2 py-1.5 grid gap-1 border transition
                    hover:border-emerald-500/50 focus:outline-none focus:border-emerald-500"
             :class="row.current
               ? 'tracked__step--current bg-emerald-500/10 border-emerald-400/60'
               : row.done ? 'bg-slate-900/60 border-transparent hover:bg-slate-900'
                          : 'bg-slate-900/40 border-transparent hover:bg-slate-900'">
          <div class="flex items-baseline gap-2">
            <span class="tracked__step-name truncate text-[13px] font-semibold"
                  :class="row.current ? 'text-emerald-200' : row.done ? 'text-slate-300' : 'text-slate-500'">
              {{ row.name }}
            </span>
            <span class="tracked__step-amount shrink-0 text-[13px] font-bold tabular-nums"
                  :class="row.current ? 'text-emerald-300' : 'text-slate-400'">× {{ row.amount }}</span>
            <span v-if="row.done" class="tracked__step-done ml-auto shrink-0 text-[12px] text-emerald-400 font-semibold">✓</span>
          </div>

          <div class="tracked__progress flex gap-[2px] h-1.5" :aria-label="row.progressLabel">
            <button v-for="k in row.segments" :key="k"
                    type="button"
                    @click.stop="openPlanRep(row, k)"
                    :data-uuid="row.uuid"
                    :data-rep="row.repOffset + k + 1"
                    :disabled="!hasPlanReplay(row, k)"
                    :title="k < row.doneReps ? 'посмотреть повтор' : 'ещё не сделано'"
                    class="tracked__segment flex-1 rounded-[1px] transition-colors duration-300
                           disabled:cursor-default cursor-pointer"
                    :class="planSegmentClass(row, k)"></button>
          </div>
        </div>
      </template>
    </div>

    <div v-else class="tracked__list grid gap-1">
      <div v-for="(row, index) in rows" :key="row.exerciseId"
           role="button"
           tabindex="0"
           @click="open(row)"
           @keydown.enter="open(row)"
           :title="row.name"
           :data-uuid="row.uuid"
           :data-exercise-id="row.exerciseId"
           class="tracked__row cursor-pointer text-left rounded-lg px-2 py-1.5 grid gap-1 border transition
                  hover:border-emerald-500/50 focus:outline-none focus:border-emerald-500"
           :class="row.active
             ? 'tracked__row--active bg-emerald-500/10 border-emerald-400/60'
             : 'bg-slate-900/60 border-transparent hover:bg-slate-900'">

        <div class="flex items-baseline gap-2">
          <span class="tracked__index shrink-0 w-4 text-right text-[11px] tabular-nums font-semibold"
                :class="row.active ? 'text-emerald-300' : 'text-slate-600'">{{ index + 1 }}</span>
          <span class="tracked__name truncate text-[13px] font-semibold"
                :class="row.active ? 'text-emerald-200'
                        : row.started ? 'text-slate-300' : 'text-slate-500'">{{ row.name }}</span>
          <span class="tracked__time ml-auto shrink-0 text-[13px] font-bold tabular-nums"
                :class="row.started ? 'text-slate-200' : 'text-slate-600'">
            {{ row.timeLabel }}
          </span>
        </div>

        <div class="tracked__progress flex items-center gap-2 pl-6">
          <!-- полоска по числу повторов: сегмент = повтор, клик открывает его повтор -->
          <div class="tracked__bar flex-1 flex gap-[2px] h-2">
            <button v-for="s in segmentCount(row)" :key="s"
                    type="button"
                    @click.stop="openRep(row, s - 1)"
                    :data-uuid="row.uuid"
                    :data-rep="s"
                    :disabled="!hasReplay(row, s - 1)"
                    :title="s - 1 < row.reps ? 'посмотреть повтор ' + s : 'повтор ещё не сделан'"
                    class="tracked__segment flex-1 rounded-[1px] transition-colors duration-300
                           disabled:cursor-default cursor-pointer"
                    :class="segmentClass(row, s - 1)"></button>
          </div>
          <span class="tracked__counter shrink-0 text-[11px] text-slate-400 tabular-nums font-semibold">
            {{ countLabel(row) }}
          </span>
        </div>
      </div>

      <div v-if="restCount" class="text-[11px] text-slate-500 pl-2">и ещё {{ restCount }}…</div>

      <div class="tracked__total flex items-center gap-2 px-2 pt-1 mt-0.5 border-t border-slate-700/60
                  text-[11px] text-slate-400">
        <span>всего</span>
        <span class="tabular-nums font-semibold text-slate-200">{{ total.timeLabel }}</span>
        <span class="ml-auto tabular-nums">
          средняя точность
          <b class="tracked__total-accuracy" :class="accuracyClass(total.accuracy)">{{ accuracyLabel(total.accuracy) }}</b>
        </span>
      </div>
    </div>
  </section>`,
});
