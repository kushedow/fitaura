/* Панель справа: список упражнений с прогрессом и сводка сессии.
   Проверка распознавания и метрики убраны — они были нужны для отладки, а на экране
   упражнения важнее видеть, что уже сделано и насколько точно. */
import { defineComponent } from 'vue';
import { useTrainingStore } from '../stores/training.js';
import TrackedExercises from './TrackedExercises.js';

export default defineComponent({
  name: 'SidePanel',
  components: { TrackedExercises },
  setup() {
    const training = useTrainingStore();
    return { training };
  },
  template: `
  <div class="grid gap-3">
    <tracked-exercises />

    <div class="flex items-baseline justify-between gap-2 pt-2 border-t border-slate-700/60
                text-[12px] text-slate-400">
      <span>подходов <b class="text-slate-200 tabular-nums">{{ training.totalSets }}</b></span>
      <span>повторов <b class="text-slate-200 tabular-nums">{{ training.totalReps }}</b></span>
      <span class="tabular-nums">{{ training.durationLabel }}</span>
    </div>
  </div>`,
});
