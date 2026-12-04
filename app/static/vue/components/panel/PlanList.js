/* План тренировки в правой колонке: строка на пункт, с дозой «× N», полоской
   прогресса и заголовками раундов. Клик по строке открывает пункт, клик по
   сегменту — запись повтора (номер повтора = смещение повторов в плане + номер).

   Компонент ничего не решает про переходы: он показывает строки `planRows`
   и сообщает наверх `open` (пункт) и `pick` (сегмент). Так правая колонка остаётся
   списком, а маршруты живут в одном месте — в `TrackedExercises`. */
import { defineComponent } from 'vue';
import { repSegment } from '../../replays.js';
import PlanRound from '../plan/PlanRound.js';
import RepSegments from '../common/RepSegments.js';

export default defineComponent({
  name: 'PlanList',
  components: { PlanRound, RepSegments },
  props: {
    /** Строки `planRows`: раунды и пункты. */
    rows: { type: Array, default: () => [] },
    /** Записи повторов из хранилища: `{ exerciseId: { reps } }`. */
    replays: { type: Object, default: () => ({}) },
  },
  emits: ['open', 'pick'],
  setup(props) {
    /** Сегмент пункта: сделан ли, есть ли запись, каким цветом рисовать. */
    const segmentOf = (row, k) => repSegment(
      props.replays, row.exerciseId, row.repOffset + k, k < row.filled,
    );

    return {
      segmentClass: (row, k) => segmentOf(row, k).class,
      canOpen: (row, k) => segmentOf(row, k).has,
      segmentTitle: (row, k) => (k < row.filled ? 'посмотреть повтор' : 'ещё не сделано'),
    };
  },
  template: `
  <div class="plan-list grid gap-1">
    <template v-for="row in rows" :key="row.key">
      <plan-round v-if="row.kind === 'round'" :number="row.number" />

      <div v-else
           role="button"
           tabindex="0"
           @click="$emit('open', row)"
           @keydown.enter="$emit('open', row)"
           :title="row.name + ' × ' + row.amount"
           :data-uuid="row.uuid"
           :data-item="row.index"
           class="plan-list__step cursor-pointer text-left rounded-lg px-2 py-1.5 grid gap-1 border transition
                  hover:border-emerald-500/50 focus:outline-none focus:border-emerald-500"
           :class="row.current
             ? 'plan-list__step--current bg-emerald-500/10 border-emerald-400/60'
             : row.done ? 'bg-slate-900/60 border-transparent hover:bg-slate-900'
                        : 'bg-slate-900/40 border-transparent hover:bg-slate-900'">
        <div class="flex items-baseline gap-2">
          <span class="plan-list__name truncate text-[13px] font-semibold"
                :class="row.current ? 'text-emerald-200' : row.done ? 'text-slate-300' : 'text-slate-500'">
            {{ row.name }}
          </span>
          <span class="plan-list__amount shrink-0 text-[13px] font-bold tabular-nums"
                :class="row.current ? 'text-emerald-300' : 'text-slate-400'">× {{ row.amount }}</span>
          <span v-if="row.done" class="plan-list__done ml-auto shrink-0 text-[12px] text-emerald-400 font-semibold">✓</span>
        </div>

        <rep-segments class="plan-list__progress h-1.5"
                      interactive
                      :count="row.segments.length"
                      :filled="row.filled"
                      :uuid="row.uuid"
                      :rep-offset="row.repOffset"
                      :label="row.progressLabel"
                      :class-for="(k) => segmentClass(row, k)"
                      :disabled-for="(k) => !canOpen(row, k)"
                      :title-for="(k) => segmentTitle(row, k)"
                      @pick="(k) => $emit('pick', row, k)" />
      </div>
    </template>
  </div>`,
});
