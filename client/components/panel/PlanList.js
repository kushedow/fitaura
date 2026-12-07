/* План тренировки в правой колонке: строка на пункт, с дозой «× N», иконкой
   упражнения, полоской прогресса, заголовками раундов и перерывами между пунктами.
   Клик по строке открывает пункт, клик по сегменту — запись повтора (номер повтора =
   смещение повторов в плане + номер).

   Отдельной страницы программы больше нет, поэтому план здесь несёт то, что раньше
   показывали карточки программы: иконку человечка (белый с зелёными тренируемыми
   частями — теми же цветами, что на плитках программ) и строки перерывов.

   Компонент ничего не решает про переходы: он показывает строки `planRows`
   и сообщает наверх `open` (пункт) и `pick` (сегмент). Так правая колонка остаётся
   списком, а маршруты живут в одном месте — в `TrackedExercises`. */
import { computed, defineComponent, onMounted } from 'vue';
import { figureToSvg, figureViewBox } from '../../draw.js';
import { ensureFigures, figures } from '../../figures.js';
import { repSegment } from '../../replays.js';
import PlanRest from '../plan/PlanRest.js';
import PlanRound from '../plan/PlanRound.js';
import RepSegments from '../common/RepSegments.js';

// иконка — вторая поза (та, которую надо поймать), как на плитках программы
const ICON_POSE = 1;

export default defineComponent({
  name: 'PlanList',
  components: { PlanRest, PlanRound, RepSegments },
  props: {
    /** Строки `planRows`: раунды и пункты. */
    rows: { type: Array, default: () => [] },
    /** Записи повторов из хранилища: `{ exerciseId: { reps } }`. */
    replays: { type: Object, default: () => ({}) },
  },
  emits: ['open', 'pick'],
  setup(props) {
    // фигуры поз общие на приложение: иконки не делают своих запросов
    onMounted(ensureFigures);

    /** Иконка пункта: белый человечек, тренируемые части — зелёным. */
    const iconOf = (row) => {
      const poses = row.spec?.poses || [];
      const pose = poses[ICON_POSE] || poses[0] || null;
      return figureToSvg(figures.value?.[pose?.figure], {
        monochrome: '#ffffff',
        highlight: row.spec?.trains || [],
        accent: '#34d399',
      });
    };
    const iconBoxOf = (row) => {
      const poses = row.spec?.poses || [];
      const pose = poses[ICON_POSE] || poses[0] || null;
      return figureViewBox(figures.value?.[pose?.figure]);
    };

    /** Сегмент пункта: сделан ли, есть ли запись, каким цветом рисовать. */
    const segmentOf = (row, k) => repSegment(
      props.replays, row.exerciseId, row.repOffset + k, k < row.filled,
    );

    return {
      iconOf, iconBoxOf,
      segmentClass: (row, k) => segmentOf(row, k).class,
      canOpen: (row, k) => segmentOf(row, k).has,
      segmentTitle: (row, k) => (k < row.filled ? 'посмотреть повтор' : 'ещё не сделано'),
    };
  },
  template: `
  <div class="plan-list min-w-0 grid grid-cols-1 gap-1">
    <template v-for="row in rows" :key="row.key">
      <plan-round v-if="row.kind === 'round'" :number="row.number" />

      <!-- перерыв между пунктами: строка плана, ничего не считает -->
      <plan-rest v-else-if="row.kind === 'rest'" :seconds="row.seconds" />

      <div v-else
           role="button"
           tabindex="0"
           @click="$emit('open', row)"
           @keydown.enter="$emit('open', row)"
           :title="row.name + ' × ' + row.amount"
           :data-uuid="row.uuid"
           :data-item="row.index"
           class="plan-list__step min-w-0 cursor-pointer text-left rounded-lg px-2 py-1.5 grid grid-cols-1 gap-1 border transition
 hover:border-emerald-500/50 focus:outline-none focus:border-emerald-500"
           :class="row.current
 ? 'plan-list__step--current bg-emerald-500/10 border-emerald-400/60'
 : row.done ? 'bg-slate-900/60 border-transparent hover:bg-slate-900'
 : 'bg-slate-900/40 border-transparent hover:bg-slate-900'">
        <div class="flex items-center gap-2 min-w-0">
          <!-- иконка упражнения: тот же человечек, что на плитках программ -->
          <svg v-if="iconOf(row)" :viewBox="iconBoxOf(row)" preserveAspectRatio="xMidYMid meet"
               class="plan-list__icon w-9 h-9 shrink-0" v-html="iconOf(row)"></svg>

          <span class="plan-list__name truncate font-semibold"
                :class="row.current ? 'text-emerald-200' : row.done ? 'text-slate-300' : 'text-slate-500'">
            {{ row.name }}
          </span>
          <span class="plan-list__amount shrink-0 font-bold tabular-nums"
                :class="row.current ? 'text-emerald-300' : 'text-white'">× {{ row.amount }}</span>
          <span v-if="row.done" class="plan-list__done ml-auto shrink-0 text-emerald-400 font-semibold">✓</span>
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
