/* Список упражнений с прогрессом — он же переключатель: клик по строке открывает
   упражнение. Показывает, сколько времени человек провёл в каждом, какая доля точности
   и сколько сделано из плана; данные копит training store на каждом кадре.

   В тренировке список — это её план (`PlanList`: пункты, включая те, к которым ещё не
   приступали), в свободном режиме — весь каталог (`CatalogList`). Шапки с заголовком и
   счётчиком «0 / 16 шагов» здесь больше нет: она занимала место и повторяла то, что и
   так видно по строкам плана.

   В круговой программе показываем **только текущий раунд** с заголовком «Раунд X из Y»:
   весь план на пять раундов — это сорок строк, в которых нужная сейчас теряется. У
   программ без раундов список остаётся прежним. */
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
          withRests: true,          // перерывы — строки плана: страницы программы больше нет
        })
        : []
    ));

    /* Раунды: сколько их всего и в каком человек сейчас. Номера берём из пунктов
       (`round` в файле тренировки), а не из порядка — так «Раунд 3 из 3» совпадает
       с тем, что написано в программе. */
    const roundInfo = computed(() => {
      const items = plan.value || [];
      const numbers = items.map((it) => it.round).filter((n) => n != null);
      if (!numbers.length) return null;                 // программа без раундов
      const current = items[training.run?.index ?? 0]?.round ?? numbers[0];
      return { current, total: Math.max(...numbers) };
    });

    /* Строки для показа: только пункты текущего раунда; заголовки раундов рисуем свой. */
    const visibleRows = computed(() => {
      const info = roundInfo.value;
      if (!info) return planList.value;
      const items = plan.value || [];
      return planList.value.filter((row) => row.kind !== 'round'
        && items[row.index]?.round === info.current);
    });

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
      rows, all, total, restCount, plan, replays,
      planList, visibleRows, roundInfo,
      open, openRep, openPlanItem, openPlanRep,
      accuracyClass, accuracyLabel, accuracyFill,
    };
  },
  template: `
  <section class="tracked min-w-0 grid grid-cols-1 gap-2">
    <p v-if="!rows.length && !planList.length" class="tracked__empty text-slate-500 leading-snug">
      список пуст — каталог упражнений ещё не загрузился
    </p>

    <!-- в тренировке список — это её план по пунктам; в круговой — только текущий раунд -->
    <template v-if="planList.length">
      <div v-if="roundInfo" class="tracked__round flex items-baseline justify-between gap-2">
        <span class="uppercase tracking-widest text-emerald-400 font-bold">
          Раунд {{ roundInfo.current }} из {{ roundInfo.total }}
        </span>
      </div>
      <plan-list :rows="visibleRows" :replays="replays"
                 @open="openPlanItem" @pick="openPlanRep" />
    </template>

    <template v-else>
      <catalog-list :rows="rows" :replays="replays" @open="open" @pick="openRep" />

      <div v-if="restCount" class="text-slate-500 pl-2">и ещё {{ restCount }}…</div>

      <div class="tracked__total flex flex-wrap items-baseline gap-x-2 gap-y-1 px-2 pt-1 mt-0.5 border-t border-slate-700/60 text-slate-400">
        <span>всего</span>
        <span class="tabular-nums font-semibold text-slate-200">{{ total.timeLabel }}</span>
        <span class="ml-auto whitespace-nowrap tabular-nums">
          средняя точность
          <b class="tracked__total-accuracy" :class="accuracyClass(total.accuracy)">{{ accuracyLabel(total.accuracy) }}</b>
        </span>
      </div>
    </template>
  </section>`,
});
