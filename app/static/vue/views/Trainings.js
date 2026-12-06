/* Экран «Тренировки»: плитки категорий, крупно — под управление рукой.

   Раньше здесь был список тренировок с фильтром по тегам; фильтр мелкий, а курсором
   в воздухе в мелкое не попасть. Теперь первый шаг — выбор категории: пять больших
   плиток 3×2 (шестая — вход на проверку камеры), из каждой ведёт своя страница
   `/workouts/<категория>` с плитками тренировок.

   Голос на входе подсказывает, что тут делать: человек приходит сюда после знакомства
   с камерой и без подсказки видит только заголовок и плитки. */
import { computed, defineComponent, onBeforeUnmount, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { useExerciseStore } from '../stores/exercise.js';
import { useTrainingStore } from '../stores/training.js';
import { useSettingsStore } from '../stores/settings.js';
import { categoryTiles, validateTrainings } from '../trainings/index.js';
import { saySequence, stopSpeaking } from '../sound.js';
import HandPointer from '../components/common/HandPointer.js';

export default defineComponent({
  name: 'TrainingsView',
  components: { HandPointer },
  setup() {
    const router = useRouter();
    const exercise = useExerciseStore();
    const training = useTrainingStore();
    const settings = useSettingsStore();

    const tiles = computed(() => categoryTiles(training.trainings));
    // опечатки в uuid из trainings/*.js видно сразу, а не «упражнение пропало»
    const problems = computed(() => validateTrainings(exercise.exercises));

    // маршрут каждой категории свой: имя `category-<id>` (адрес может быть slug'ом)
    const open = (tag) => router.push({ name: `category-${tag}` });
    const openIntro = () => router.push({ name: 'init-loading' });
    const openSettings = () => router.push({ name: 'settings' });

    /* Подсказка голосом: экран — это выбор, а не список. Фраза одна и короткая, поэтому
       `saySequence` (он же глушит предыдущую инструкцию знакомства, если та ещё звучала).

       Говорим не сразу, а через мгновение: при переходе со знакомства предыдущий экран
       на размонтировании зовёт `stopSpeaking()`, и без паузы он снимал бы уже нашу фразу
       (проверено: при прямом заходе на /workouts фраза звучала, а после кнопки на
       последнем шаге — нет). Таймер снимается при уходе с экрана. */
    let announce = 0;
    onMounted(() => {
      announce = setTimeout(() => saySequence(['Выберите цель тренировки.']), 120);
    });
    onBeforeUnmount(() => {
      clearTimeout(announce);
      stopSpeaking();
    });

    return { tiles, problems, open, openIntro, openSettings, settings };
  },
  template: `
  <div class="workouts max-w-[1100px] mx-auto px-6 py-10 grid gap-8">

    <header class="workouts__head flex items-start justify-between gap-4">
      <div class="grid gap-2">
        <h1 class="workouts__title text-5xl tracking-tight">Тренировки</h1>
        <p class="workouts__lead text-slate-400">Выберите, что тренировать</p>
      </div>

      <!-- Настройки: адрес сервера и токен. По умолчанию пусто — работаем локально,
           поэтому в кнопке сразу видно режим: «локально» или адрес сервера. -->
      <button class="workouts__settings cursor-pointer rounded-2xl bg-slate-800/80 px-6 py-3
                     font-semibold tracking-tight text-slate-100 transition
                     hover:bg-emerald-500/20 ring-1 ring-slate-700 hover:ring-emerald-400/60"
              data-pointer-click
              @click="openSettings">⚙ {{ settings.summary }}</button>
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
        <span class="workouts__tile-icon" aria-hidden="true">{{ tile.icon }}</span>
        <span class="workouts__tile-label font-semibold tracking-tight text-slate-100">{{ tile.label }}</span>
        <span class="workouts__tile-meta text-slate-400">
          {{ tile.note }} · {{ tile.count }} {{ tile.count === 1 ? 'программа' : 'программ' }}
        </span>
      </button>

      <button class="workouts__tile workouts__tile--intro grid content-between justify-items-start gap-2
 rounded-3xl bg-slate-900/60 px-6 py-5 text-left transition min-h-[150px] cursor-pointer
 ring-1 ring-slate-800 hover:ring-slate-500"
              data-pointer-click
              @click="openIntro">
        <span class="workouts__tile-icon" aria-hidden="true">📷</span>
        <span class="workouts__tile-label font-semibold tracking-tight text-slate-300">Проверка камеры</span>
        <span class="workouts__tile-meta text-slate-500">настроить руку</span>
      </button>
    </div>

    <p v-if="problems.length" class="workouts__problems text-amber-300/80">
      {{ problems.join(' · ') }}
    </p>

    <hand-pointer />
  </div>`,
});
