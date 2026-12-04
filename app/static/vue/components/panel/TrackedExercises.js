/* Список упражнений с прогрессом — он же переключатель: клик по строке открывает
   упражнение. Показывает, сколько времени человек провёл в каждом, какая доля точности
   и сколько сделано из плана; данные копит training store на каждом кадре.

   В тренировке список — это её план (`PlanList`: пункты, включая те, к которым ещё не
   приступали), в свободном режиме — весь каталог (`CatalogList`). Здесь остаётся
   только то, что общее для обоих: шапка со счётчиком, подпись «и ещё N…», итог и
   маршруты — события от списков превращаются в адреса. */
import { computed, defineComponent } from 'vue';
import { useRouter } from 'vue-router';
import { accuracyFill, accuracyLabel, accuracyStyle } from '../../accuracy.js';
import { useExerciseStore } from '../../stores/exercise.js';
import { useTrainingStore } from '../../stores/training.js';
import { trackedRows } from '../../tracked.js';
import { planRows } from '../../trainings/index.js';
import CatalogList from './CatalogList.js';
import PlanList from './PlanList.js';

/* Пороги и цвета — в accuracy.js, здесь только раскладка. */
const accuracyClass = (value) => accuracyStyle(value, 'text');

export default defineComponent({
  name: 'TrackedExercises',
  components: { CatalogList, PlanList },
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
        ? planRows(training.runTraining, training.run, exercise.byUuid, {
          currentReps: training.currentReps,
        })
        : []
    ));
    const planCount = computed(() => planList.value.filter((row) => row.kind === 'exercise').length);
    /** Для шапки: сколько шагов плана сделано. */
    const totalSteps = computed(() => planList.value.filter((row) => row.kind === 'exercise' && row.done).length
      + ' / ' + planCount.value);

    const all = computed(() => trackedRows({
      exercises: exercise.exercises,
      tracked: training.trackedExercises,
      planItems: plan.value,
      resolve: exercise.byUuid,
      activeId: exercise.exerciseId,
    }));

    const rows = computed(() => (props.limit > 0 ? all.value.slice(0, props.limit) : all.value));
    const total = computed(() => training.trackedTotal);
    const restCount = computed(() => Math.max(0, all.value.length - rows.value.length));
    const startedCount = computed(() => all.value.filter((row) => row.started).length);
    const replays = computed(() => exercise.replays);

    /** Клик по строке каталога: в свободном режиме это и есть переключение упражнения. */
    function open(row) {
      exercise.select(row.exerciseId);
    }

    /** Клик по пункту плана: переход к пункту тренировки. */
    function openPlanItem(row) {
      router.push({ name: 'exercise', query: { training: training.run.id, item: String(row.index) } });
    }

    /**
     * Клик по сегменту: повтор открывается через адрес — uuid упражнения и номер
     * повтора уходят в query, поэтому ссылку можно скопировать и перезагрузить
     * страницу, а состояние не теряется.
     */
    function openRep(row, index) {
      router.push({
        query: { ...router.currentRoute.value.query, replay: row.uuid, rep: String(index + 1) },
      });
    }

    /** То же для пункта плана: его номер повтора = смещение в плане + номер сегмента. */
    function openPlanRep(row, k) {
      router.push({
        query: { ...router.currentRoute.value.query, replay: row.uuid, rep: String(row.repOffset + k + 1) },
      });
    }

    return {
      rows, all, total, restCount, startedCount, plan, replays,
      planList, planCount, totalSteps,
      open, openRep, openPlanItem, openPlanRep,
      accuracyClass, accuracyLabel, accuracyFill,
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

    <p v-if="!rows.length && !planList.length" class="tracked__empty text-[12px] text-slate-500 leading-snug">
      список пуст — каталог упражнений ещё не загрузился
    </p>

    <!-- в тренировке список — это её план по пунктам: ступени лесенки видны отдельно -->
    <plan-list v-if="planList.length" :rows="planList" :replays="replays"
               @open="openPlanItem" @pick="openPlanRep" />

    <template v-else>
      <catalog-list :rows="rows" :replays="replays" @open="open" @pick="openRep" />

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
    </template>
  </section>`,
});
