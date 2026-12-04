/* Каталог упражнений в правой колонке — свободный режим: весь список, по нему же
   переключаемся между упражнениями.

   В тренировке этот список не показывается: там колонка — план по пунктам
   (`PlanList`), иначе ступени лесенки сливались бы в одно «Отжимания».

   Строка: номер, название, время в упражнении, полоска по повторам (сегмент =
   повтор, клик открывает запись) и счётчик «12/12» или просто число повторов. */
import { defineComponent } from 'vue';
import { repSegment } from '../../replays.js';
import { countLabel, segmentCount } from '../../tracked.js';
import RepSegments from '../common/RepSegments.js';

export default defineComponent({
  name: 'CatalogList',
  components: { RepSegments },
  props: {
    /** Строки `trackedRows` свободного режима. */
    rows: { type: Array, default: () => [] },
    /** Записи повторов из хранилища: `{ exerciseId: { reps } }`. */
    replays: { type: Object, default: () => ({}) },
  },
  emits: ['open', 'pick'],
  setup(props) {
    const segmentOf = (row, index) => repSegment(
      props.replays, row.exerciseId, index, index < row.reps, (row.repScores || [])[index],
    );

    return {
      segmentCount,
      countLabel,
      segmentClass: (row, index) => segmentOf(row, index).class,
      canOpen: (row, index) => segmentOf(row, index).has,
      segmentTitle: (row, index) => (
        index < row.reps ? `посмотреть повтор ${index + 1}` : 'повтор ещё не сделан'
      ),
    };
  },
  template: `
  <div class="catalog-list grid gap-1">
    <div v-for="(row, index) in rows" :key="row.exerciseId"
         role="button"
         tabindex="0"
         @click="$emit('open', row)"
         @keydown.enter="$emit('open', row)"
         :title="row.name"
         :data-uuid="row.uuid"
         :data-exercise-id="row.exerciseId"
         class="catalog-list__row cursor-pointer text-left rounded-lg px-2 py-1.5 grid gap-1 border transition
                hover:border-emerald-500/50 focus:outline-none focus:border-emerald-500"
         :class="row.active
           ? 'catalog-list__row--active bg-emerald-500/10 border-emerald-400/60'
           : 'bg-slate-900/60 border-transparent hover:bg-slate-900'">

      <div class="flex items-baseline gap-2">
        <span class="catalog-list__index shrink-0 w-4 text-right text-[11px] tabular-nums font-semibold"
              :class="row.active ? 'text-emerald-300' : 'text-slate-600'">{{ index + 1 }}</span>
        <span class="catalog-list__name truncate text-[13px] font-semibold"
              :class="row.active ? 'text-emerald-200'
                      : row.started ? 'text-slate-300' : 'text-slate-500'">{{ row.name }}</span>
        <span class="catalog-list__time ml-auto shrink-0 text-[13px] font-bold tabular-nums"
              :class="row.started ? 'text-slate-200' : 'text-slate-600'">
          {{ row.timeLabel }}
        </span>
      </div>

      <div class="catalog-list__line flex items-center gap-2 pl-6">
        <!-- полоска по числу повторов: сегмент = повтор, клик открывает его повтор -->
        <rep-segments class="catalog-list__bar h-2 flex-1"
                      interactive
                      :count="segmentCount(row)"
                      :uuid="row.uuid"
                      :label="row.name"
                      :class-for="(k) => segmentClass(row, k)"
                      :disabled-for="(k) => !canOpen(row, k)"
                      :title-for="(k) => segmentTitle(row, k)"
                      @pick="(k) => $emit('pick', row, k)" />
        <span class="catalog-list__counter shrink-0 text-[11px] text-slate-400 tabular-nums font-semibold">
          {{ countLabel(row) }}
        </span>
      </div>
    </div>
  </div>`,
});
