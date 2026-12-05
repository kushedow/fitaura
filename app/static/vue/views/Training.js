/* Экран программы: карточки упражнений по порядку и перерывы между ними.

   Карточка повторяет наш обычный язык: иконка упражнения, название, короткое
   описание, чипы «что тренируется» и цель. Иконка — белый SVG человечка во
   **второй позе** упражнения (той, которую нужно поймать), а части тела из поля
   `trains` покрашены зелёным: видно, что именно работает. */
import { computed, defineComponent } from 'vue';
import { useRouter } from 'vue-router';
import DropdownMenu from '../components/common/DropdownMenu.js';
import LevelMeter from '../components/common/LevelMeter.js';
import HandPointer from '../components/common/HandPointer.js';
import PlanCard from '../components/plan/TrainingCard.js';
import PlanRest from '../components/plan/PlanRest.js';
import PlanRound from '../components/plan/PlanRound.js';
import { downloadJson } from '../download.js';
import { useExerciseStore } from '../stores/exercise.js';
import { useTrainingStore } from '../stores/training.js';
import { useUiStore } from '../stores/ui.js';
import { firstExerciseIndex, planRows, trainingJson, trainingStats } from '../trainings/index.js';

export default defineComponent({
  name: 'TrainingView',
  components: { DropdownMenu, HandPointer, LevelMeter, PlanCard, PlanRest, PlanRound },
  props: { trainingId: { type: String, required: true } },
  setup(props) {
    const router = useRouter();
    const exercise = useExerciseStore();
    const training = useTrainingStore();
    const ui = useUiStore();

    const data = computed(() => training.trainingById(props.trainingId));
    const stats = computed(() => (data.value ? trainingStats(data.value) : null));
    const run = computed(() => (training.run?.id === props.trainingId ? training.run : null));
    const live = computed(() => Boolean(run.value && !run.value.finishedAt));

    /** Пункты списка: упражнение подтягиваем из каталога по uuid. */
    // каталог приходит после первой отрисовки: пока его нет, не помечаем пункты
    // «не найдено» (иначе карточка мигает красной рамкой)
    const catalogReady = computed(() => exercise.exercises.length > 0);

    /**
     * Строки плана: `planRows` идёт по пунктам один раз на всё приложение —
     * тем же кодом живёт правая колонка живого экрана. Экран добавляет только то,
     * чего не знает модуль: загрузился ли каталог (для «не найдено»).
     */
    const rows = computed(() => {
      if (!data.value) return [];
      return planRows(data.value, run.value, exercise.byUuid, {
        currentReps: training.currentReps,
        withRests: true,
      });
    });

    const openItem = (index) => router.push({
      name: 'exercise',
      query: { training: props.trainingId, item: String(index) },
    });

    const start = () => {
      // прогон идёт — продолжаем с текущего пункта; иначе начинаем с первого упражнения
      const resume = live.value && run.value.index != null ? run.value.index : -1;
      const index = resume >= 0 ? resume : firstExerciseIndex(data.value);
      if (index < 0) return;
      training.enterItem(props.trainingId, index);
      openItem(index);
    };

    // назад — в категорию программы (первый её тег), иначе к плиткам категорий
    const back = () => {
      const tag = (data.value?.tags || [])[0];
      if (tag) router.push({ name: `category-${tag}` });
      else router.push({ name: 'workouts' });
    };

    // --- меню «...»: забыть, начать заново, скачать JSON ---
    const menuItems = [
      { id: 'forget', label: 'Забыть', danger: true },
      { id: 'restart', label: 'Начать заново' },
      { id: 'download', label: 'Скачать JSON' },
    ];

    /** Упражнения этого плана: стор не знает каталога, поэтому id считаем здесь. */
    function planExerciseIds() {
      if (!data.value) return [];
      const ids = rows.value
        .filter((row) => row.kind === 'exercise' && row.spec)
        .map((row) => row.spec.id);
      return [...new Set(ids)];
    }

    /** Забыть: стереть прогон и накопленное по упражнениям плана, остаться на экране. */
    function forget() {
      training.forgetTraining(props.trainingId, planExerciseIds());
      exercise.resetCounter();
      ui.toast('прогресс тренировки забыт', 'ok');
    }

    /** Начать заново: свежий прогон с первого упражнения. */
    function restart() {
      if (!data.value) return;
      const index = firstExerciseIndex(data.value);
      if (index < 0) return;
      training.restartRun(data.value);
      training.enterItem(props.trainingId, index);
      openItem(index);
    }

    /** Скачать JSON: тот же план, что в `trainings/*.js`, плюс имена упражнений. */
    function saveJson() {
      if (!data.value) return;
      downloadJson(`fitaura-${data.value.id}.json`, trainingJson(data.value, exercise.byUuid));
      ui.toast('программа сохранена в JSON', 'ok');
    }

    function onMenu(action) {
      if (action === 'forget') forget();
      else if (action === 'restart') restart();
      else if (action === 'download') saveJson();
    }

    return {
      data, stats, run, live, rows, openItem, start, back, training, exercise,
      menuItems, onMenu,
    };
  },
  template: `
  <div class="training max-w-[900px] mx-auto px-4 py-6 grid gap-5">

    <!-- крупная кнопка назад: это экран для управления рукой, мелкое в углу не годится -->
    <button @click="back"
            class="training__back cursor-pointer justify-self-start rounded-2xl bg-slate-800/80 px-7 py-3.5
                   text-xl font-semibold tracking-tight text-slate-100 transition
                   hover:bg-emerald-500/20 ring-1 ring-slate-700 hover:ring-emerald-400/60"
            data-pointer-click>← назад</button>

    <div v-if="!data" class="training__missing rounded-xl border border-red-400/40 bg-red-500/10 px-4 py-3 text-sm text-red-200">
      Тренировка «{{ trainingId }}» не найдена — проверьте файлы в trainings/.
    </div>

    <template v-else>
      <header class="training__header grid gap-3">
        <!-- кнопка справа от названия: пока прогон идёт, она продолжает с текущего пункта -->
        <div class="training__head flex items-start justify-between gap-4">
          <div class="training__titles min-w-0 grid gap-1.5">
            <h1 class="training__title text-4xl tracking-tight">{{ data.title }}</h1>
            <p class="training__subtitle text-lg text-slate-400">{{ data.subtitle }}</p>
          </div>
          <div class="training__actions flex items-center gap-2 shrink-0">
            <button @click="start"
                    class="training__start px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400
                           text-emerald-950 text-sm font-bold transition cursor-pointer whitespace-nowrap ">
              {{ live ? 'Продолжить' : 'Начать тренировку' }}
            </button>
            <dropdown-menu class="training__menu" :items="menuItems" label="ещё: забыть, начать заново, скачать JSON"
                           @pick="onMenu" />
          </div>
        </div>
        <div class="training__meta flex flex-wrap gap-x-3 gap-y-1 text-[12px] text-slate-400">
          <level-meter class="training__level" :level="data.level" />
          <span>упражнений: <b class="text-slate-200">{{ stats.exercises }}</b></span>
          <span>перерывов: <b class="text-slate-200">{{ stats.rests }}</b></span>
          <span v-if="stats.reps">повторов: <b class="text-slate-200">{{ stats.reps }}</b></span>
          <span v-if="stats.holdSec">удержаний: <b class="text-slate-200">{{ stats.holdSec }} с</b></span>
          <span>≈ <b class="text-slate-200">{{ stats.minutes }}</b> мин</span>
          <span v-if="live" class="training__status training__status--live text-emerald-300">
            идёт · шаг {{ (run.index ?? 0) + 1 }} из {{ rows.length }}
          </span>
          <span v-else-if="run" class="training__status text-slate-500">
            пройдена {{ Object.keys(run.done || {}).length }} из {{ stats.exercises }}
          </span>
          <router-link v-if="run && run.finishedAt"
                       class="training__results text-emerald-300 underline decoration-emerald-500/40 hover:text-emerald-200"
                       :to="{ name: 'finish', params: { trainingId: trainingId } }">итоги тренировки</router-link>
        </div>
      </header>

      <section class="training__plan grid gap-3">
        <h2 class="training__plan-title text-[11px] uppercase tracking-widest text-slate-500">Программа</h2>

        <template v-for="row in rows" :key="row.key">
          <!-- заголовок раунда: только у программ, где пункты размечены по раундам -->
          <plan-round v-if="row.kind === 'round'" :number="row.number" />

          <!-- перерыв -->
          <plan-rest v-else-if="row.kind === 'rest'" :seconds="row.seconds" />

          <!-- карточка упражнения: доза стоит прямо в названии — «Приседания × 12» -->
          <plan-card v-else :row="row" :catalog-ready="catalogReady" @open="openItem" />
        </template>
      </section>

      <footer class="training__uuid text-[11px] text-slate-500 font-mono">{{ data.uuid }}</footer>
    </template>

    <!-- указатель рукой: включён по умолчанию, кнопка в углу выключает -->
    <hand-pointer />
  </div>`,
});
