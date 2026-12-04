/* Панель справа: список упражнений с прогрессом (он же переключатель), строка сводки
   и кнопка сброса тренировки. Диагностика распознавания и метрики убраны — они были
   нужны для отладки, а на экране упражнения важнее видеть, что уже сделано. */
import { defineComponent } from 'vue';
import { useRouter } from 'vue-router';
import { useTrainingStore } from '../../stores/training.js';
import { useExerciseStore } from '../../stores/exercise.js';
import { useUiStore } from '../../stores/ui.js';
import TrackedExercises from './TrackedExercises.js';

export default defineComponent({
  name: 'SidePanel',
  components: { TrackedExercises },
  setup() {
    const router = useRouter();
    const training = useTrainingStore();
    const exercise = useExerciseStore();
    const ui = useUiStore();

    /** Сброс: чистим тренировку, прогресс упражнений и счёт — и на экран тренировок. */
    function resetTraining() {
      training.reset();
      exercise.resetCounter();
      ui.toast('тренировка сброшена', 'ok');
      router.push({ name: 'trainings' });
    }

    return { training, ui, resetTraining };
  },
  template: `
  <div class="panel grid gap-3">
    <tracked-exercises />

    <div class="panel__summary flex items-baseline justify-between gap-2 pt-2 border-t border-slate-700/60
                text-[12px] text-slate-400">
      <span>подходов <b class="text-slate-200 tabular-nums">{{ training.totalSets }}</b></span>
      <span>повторов <b class="text-slate-200 tabular-nums">{{ training.totalReps }}</b></span>
      <span class="tabular-nums">{{ training.durationLabel }}</span>
    </div>

    <label class="panel__save flex items-center gap-2 px-1 text-[12px] text-slate-400 select-none cursor-pointer">
      <input type="checkbox" class="panel__save-checkbox accent-emerald-500 cursor-pointer"
             :checked="ui.saveReplays" @change="ui.toggleSaveReplays($event.target.checked)">
      сохранять повторы на сервере
    </label>

    <button @click="resetTraining"
            class="panel__reset cursor-pointer w-full px-3 py-2 rounded-xl bg-slate-800 border border-red-400/40
                   text-red-200 text-[13px] font-semibold hover:bg-red-950/60
                   hover:border-red-400/70 transition cursor-pointer ">
      Сбросить тренировку
    </button>
  </div>`,
});
