/* Экран «Тренировки»: плитки категорий, крупно — под управление рукой.

   Раньше здесь был список тренировок с фильтром по тегам; фильтр мелкий, а курсором
   в воздухе в мелкое не попасть. Теперь первый шаг — выбор категории: пять больших
   плиток 3×2 (шестая — вход на проверку камеры), из каждой ведёт своя страница
   `/workouts/<категория>` с плитками тренировок. */
import { computed, defineComponent } from 'vue';
import { useRouter } from 'vue-router';
import { useExerciseStore } from '../stores/exercise.js';
import { useTrainingStore } from '../stores/training.js';
import { categoryTiles, validateTrainings } from '../trainings/index.js';
import HandPointer from '../components/common/HandPointer.js';

export default defineComponent({
  name: 'TrainingsView',
  components: { HandPointer },
  setup() {
    const router = useRouter();
    const exercise = useExerciseStore();
    const training = useTrainingStore();

    const tiles = computed(() => categoryTiles(training.trainings));
    // опечатки в uuid из trainings/*.js видно сразу, а не «упражнение пропало»
    const problems = computed(() => validateTrainings(exercise.exercises));

    // маршрут каждой категории свой: имя `category-<id>` (адрес может быть slug'ом)
    const open = (tag) => router.push({ name: `category-${tag}` });
    const openIntro = () => router.push({ name: 'init-loading' });

    return { tiles, problems, open, openIntro };
  },
  template: `
  <div class="workouts max-w-[1100px] mx-auto px-6 py-10 grid gap-8">

    <header class="workouts__head grid gap-2">
      <h1 class="workouts__title text-5xl tracking-tight">Тренировки</h1>
      <p class="workouts__lead text-xl text-slate-400">Выберите, что тренировать</p>
    </header>

    <!-- пять категорий крупными плитками 3×2; шестая — возврат к проверке камеры -->
    <div class="workouts__grid grid grid-cols-3 grid-rows-2 gap-5">
      <button v-for="tile in tiles" :key="tile.id"
              class="workouts__tile grid content-between justify-items-start gap-2 rounded-3xl
                     bg-slate-800/70 px-6 py-5 text-left transition
                     hover:bg-emerald-500/15 ring-1 ring-slate-700/60 hover:ring-emerald-400/60
                     min-h-[150px] cursor-pointer"
              data-pointer-click
              @click="open(tile.id)">
        <span class="workouts__tile-icon text-3xl" aria-hidden="true">{{ tile.icon }}</span>
        <span class="workouts__tile-label text-3xl font-semibold tracking-tight text-slate-100">{{ tile.label }}</span>
        <span class="workouts__tile-meta text-base text-slate-400">
          {{ tile.note }} · {{ tile.count }} {{ tile.count === 1 ? 'программа' : 'программ' }}
        </span>
      </button>

      <button class="workouts__tile workouts__tile--intro grid content-between justify-items-start gap-2
                     rounded-3xl bg-slate-900/60 px-6 py-5 text-left transition min-h-[150px] cursor-pointer
                     ring-1 ring-slate-800 hover:ring-slate-500"
              data-pointer-click
              @click="openIntro">
        <span class="workouts__tile-icon text-3xl" aria-hidden="true">📷</span>
        <span class="workouts__tile-label text-2xl font-semibold tracking-tight text-slate-300">Проверка камеры</span>
        <span class="workouts__tile-meta text-base text-slate-500">настроить руку</span>
      </button>
    </div>

    <p v-if="problems.length" class="workouts__problems text-base text-amber-300/80">
      {{ problems.join(' · ') }}
    </p>

    <hand-pointer />
  </div>`,
});
