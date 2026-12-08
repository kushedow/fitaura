/* Панель справа: список упражнений с прогрессом (он же переключатель), строка сводки,
   меню тренировки и кнопка сброса.

   Диагностика распознавания и метрики убраны — они были нужны для отладки, а на экране
   упражнения важнее видеть, что уже сделано. Галочка «сохранять повторы на сервере»
   живёт в настройках: это настройка приложения, а не тренировки.

   Меню «…» (забыть, начать заново, скачать JSON) переехало сюда из шапки: шапка стала
   узкой плашкой сверху, где для него нет места. Действия выполняются здесь же — панели
   доступны и каталог, и маршруты. */
import { defineComponent } from 'vue';
import { useRouter } from 'vue-router';
import { useTrainingStore } from '../../stores/training.js';
import { useExerciseStore } from '../../stores/exercise.js';
import { useUiStore } from '../../stores/ui.js';
import { downloadJson } from '../../download.js';
import { firstExerciseIndex, trainingJson } from '../../trainings/index.js';
import DropdownMenu from '../common/DropdownMenu.js';
import TrackedExercises from './TrackedExercises.js';

export default defineComponent({
  name: 'SidePanel',
  components: { DropdownMenu, TrackedExercises },
  setup() {
    const router = useRouter();
    const training = useTrainingStore();
    const exercise = useExerciseStore();
    const ui = useUiStore();

    const menuItems = [
      { id: 'forget', label: 'Забыть', danger: true },
      { id: 'restart', label: 'Начать заново' },
      { id: 'download', label: 'Скачать JSON' },
    ];

    /** Какие упражнения входят в план: стору каталог неизвестен, id считаем здесь. */
    function planExerciseIds() {
      const ids = (training.runItems || [])
        .map((it) => exercise.byUuid(it.uuid))
        .filter(Boolean)
        .map((spec) => spec.id);
      return [...new Set(ids)];
    }

    function forget() {
      const data = training.runTraining;
      if (!data) return;
      training.forgetTraining(data.id, planExerciseIds());
      exercise.resetCounter();
      ui.toast('прогресс тренировки забыт', 'ok');
    }

    /** Начать заново: свежий прогон и первый пункт — с паузой, как после выбора. */
    function restart() {
      const data = training.runTraining;
      if (!data) return;
      const index = firstExerciseIndex(data);
      if (index < 0) return;
      training.restartRun(data);
      training.enterItem(data.id, index);
      exercise.pause();
      router.push({ name: 'exercise', query: { training: data.id, item: String(index) } });
    }

    function saveJson() {
      const data = training.runTraining;
      if (!data) return;
      downloadJson(`fitaura-${data.id}.json`, trainingJson(data, exercise.byUuid));
      ui.toast('программа сохранена в JSON', 'ok');
    }

    function onMenu(action) {
      if (action === 'forget') forget();
      else if (action === 'restart') restart();
      else if (action === 'download') saveJson();
    }

    return { training, ui, menuItems, onMenu };
  },
  template: `
  <div class="panel min-w-0 grid grid-cols-1 gap-3">
    <tracked-exercises />

    <!-- Сброса тренировки кнопкой в панели больше нет: «Забыть» и «Начать заново»
         живут в меню «…» рядом с названием. -->
    <div class="panel__footer flex items-center justify-end gap-2 pt-2">
      <!-- меню тренировки: забыть, начать заново, скачать JSON -->
      <dropdown-menu v-if="training.run" :items="menuItems"
                     label="ещё: забыть, начать заново, скачать JSON" @pick="onMenu" />
    </div>
  </div>`,
});
