/* Плашка-трапеция сверху экрана упражнения.

   Одна разметка на четыре состояния — различается только начинка:

     mode: 'start'   — зелёная плашка: «←» и крупное «Начать» (после остановки «Продолжить»);
     mode: 'running' — тёмная: сегменты по повторам, «←», «Раунд X. Упражнение», «⏸»;
     mode: 'rest'    — тёмная: заполняющийся прогресс отдыха, «←», слово «перерыв», «⏭»;
     mode: 'free'    — тёмная: «←» и название упражнения (вести нечего).

   Раньше это были четыре ветки прямо в экране, и кнопка «назад», строка-сетка и форма
   повторялись в каждой — сто строк разметки на одну плашку. Здесь строка одна, а боковые
   ячейки переключаются по режиму: слева всегда «назад», справа «пауза», «пропустить» или
   распорка той же ширины (чтобы название стояло ровно по центру).

   Форму рисует `TabShape` (SVG-трапеция по реальному размеру), цвета живут в `index.html`
   на блоке `exercise-tab`. Своей высоты плашка не знает — её меряет экран и передаёт
   дальше: по ней отсчитываются плитки поз (`topInset` в `Poses.js`). */
import { computed, defineComponent } from 'vue';
import TabShape from '../common/TabShape.js';

export default defineComponent({
  name: 'ExerciseTab',
  components: { TabShape },
  props: {
    /** 'start' | 'running' | 'rest' | 'free' */
    mode: { type: String, default: 'free' },
    /** Название с раундом («Раунд 2. Приседания»); в перерыве не используется. */
    title: { type: String, default: '' },
    /** Подпись центральной кнопки в режиме «start». */
    startLabel: { type: String, default: 'Начать' },
    /** Сегменты по повторам текущего упражнения: [{ i, done, current }]. */
    segments: { type: Array, default: () => [] },
    /** Прогресс перерыва, 0…1. */
    restProgress: { type: Number, default: 0 },
  },
  emits: ['back', 'toggle', 'skip'],
  setup(props) {
    const isStart = computed(() => props.mode === 'start');
    const isRunning = computed(() => props.mode === 'running');
    const isRest = computed(() => props.mode === 'rest');
    return { isStart, isRunning, isRest };
  },
  template: `
  <div class="exercise-tab" :class="'exercise-tab--' + mode" :data-mode="mode">
    <tab-shape class="exercise-tab__shape" />

    <!-- прогресс: сегменты по повторам или одна полоса отдыха -->
    <span v-if="isRunning" class="exercise-tab__segments flex items-center gap-1">
      <span v-for="segment in segments" :key="segment.i"
            class="exercise-tab__segment h-4 flex-1 rounded-sm transition-colors"
            :class="segment.done
              ? 'exercise-tab__segment--done bg-emerald-400'
              : segment.current ? 'exercise-tab__segment--current bg-slate-100' : 'bg-slate-600'"
            :data-done="segment.done ? '1' : '0'"
            :data-current="segment.current ? '1' : '0'"></span>
    </span>

    <span v-else-if="isRest"
          class="exercise-tab__progress h-2 rounded-sm bg-slate-600 overflow-hidden">
      <span class="exercise-tab__fill block h-full rounded-sm bg-sky-400 transition-[width] duration-500"
            :style="{ width: Math.round(restProgress * 100) + '%' }"></span>
    </span>

    <span class="exercise-tab__row grid grid-cols-[auto_1fr_auto] items-center gap-3">
      <button class="exercise-tab__back cursor-pointer grid place-items-center w-9 h-9 shrink-0
                     rounded-lg transition"
              :class="isStart ? 'text-emerald-950/80 hover:text-emerald-950' : 'text-slate-300 hover:text-slate-100'"
              data-pointer-click
              aria-label="назад"
              @click="$emit('back')">←</button>

      <!-- по центру: кнопка «Начать», слово «перерыв» или название с раундом -->
      <button v-if="isStart"
              class="exercise-tab__start cursor-pointer text-center font-bold text-emerald-950
                     transition hover:text-emerald-900"
              data-pointer-click
              :data-running="mode === 'running' ? 'yes' : 'no'"
              @click="$emit('toggle')">{{ startLabel }}</button>
      <span v-else-if="isRest"
            class="exercise-tab__title min-w-0 px-6 truncate text-center">перерыв</span>
      <span v-else class="exercise-tab__title min-w-0 px-6 truncate text-center">{{ title }}</span>

      <!-- справа: пауза, пропуск перерыва или распорка той же ширины -->
      <button v-if="isRunning"
              class="exercise-tab__pause cursor-pointer grid place-items-center w-9 h-9 shrink-0
                     rounded-lg text-slate-300 hover:text-amber-200 transition"
              data-pointer-click
              aria-label="пауза"
              @click="$emit('toggle')">⏸</button>
      <button v-else-if="isRest"
              class="exercise-tab__skip cursor-pointer grid place-items-center w-9 h-9 shrink-0
                     rounded-lg text-slate-300 hover:text-sky-200 transition"
              data-pointer-click
              aria-label="пропустить перерыв"
              @click="$emit('skip')">⏭</button>
      <span v-else class="exercise-tab__gap w-9" aria-hidden="true"></span>
    </span>
  </div>`,
});
