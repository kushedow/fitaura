/* Камера: видео с оверлеем и скелето-рамкой, кнопки камеры и три показателя.

   Сам компонент отвечает за поток и раскладку: `<video>` и `<canvas>` живут здесь,
   оверлей рисует `useSkeletonOverlay`. Всё, что поверх, — отдельные компоненты:
   рамка по краям (`StageFrame`), кольцо точности (`AccuracyRing`), счётчик повторов
   (`RepCounter`) и подсказка (`StageHint`).

   Точность, счётчик и подсказка показываются только когда скелет распознан
   (`exercise.recognized` — видно требуемые упражнением части тела). Без человека
   в кадре им нечего измерять, а подсказка «сведите ладони» поверх пустого кадра
   только сбивает с толку. */
import { computed, defineComponent, ref } from 'vue';
import { useExerciseStore } from '../../stores/exercise.js';
import { useUiStore } from '../../stores/ui.js';
import { useSkeletonOverlay } from '../../composables/useSkeletonOverlay.js';
import AccuracyRing from './AccuracyRing.js';
import RepCounter from './RepCounter.js';
import StageFrame from './StageFrame.js';
import StageHint from './StageHint.js';

export default defineComponent({
  name: 'CameraStage',
  components: { AccuracyRing, RepCounter, StageFrame, StageHint },
  setup() {
    const exercise = useExerciseStore();
    const ui = useUiStore();

    const video = ref(null);
    const canvas = ref(null);

    useSkeletonOverlay(video, canvas, exercise);

    /** Подсказка: своя на несколько секунд важнее постоянной подсказки позы. */
    const hintText = computed(() => (ui.hintActive() ? ui.hintText : exercise.currentHint));
    const counterUnit = computed(() => (exercise.isHold ? 'удержаний' : 'повторов'));

    return { exercise, ui, video, canvas, hintText, counterUnit };
  },

  template: `
  <div class="stage relative rounded-2xl overflow-hidden border border-slate-700/70 bg-black aspect-[4/3]">

    <!-- видео и оверлей: зеркалятся вместе -->
    <!-- зеркало включено всегда: человек видит себя как в отражении -->
    <div class="stage__media absolute inset-0 mirrored">
      <video ref="video" playsinline muted autoplay
             class="stage__video absolute inset-0 w-full h-full object-cover"></video>
      <canvas ref="canvas" class="stage__overlay absolute inset-0 w-full h-full"></canvas>
    </div>

    <!-- рамка по краям: цвет стороны = состояние части тела -->
    <stage-frame v-if="exercise.running" class="stage__frame" :levels="exercise.frameLevels" />

    <!-- кнопка «Включить камеру» -->
    <div v-if="!exercise.running" class="stage__start absolute inset-0 grid place-content-center justify-items-center gap-3
              bg-slate-950/85 backdrop-blur-sm text-center px-6">
      <span class="text-slate-400 text-sm max-w-xs">
        {{ exercise.error || 'камера выключена — включите, чтобы начать' }}
      </span>
      <button class="stage__start-button px-7 py-3.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-emerald-950
                     font-bold text-base shadow-lg shadow-emerald-500/25 transition cursor-pointer "
              @click="exercise.startCamera()">
        Включить камеру
      </button>
      <span class="text-[11px] text-slate-500">браузер спросит разрешение на доступ к камере</span>
    </div>

    <!-- стоп -->
    <button v-if="exercise.running"
            class="stage__stop absolute top-6 right-6 flex items-center gap-2 px-4 py-2 rounded-full
                   border border-red-400/60 bg-slate-950/80 text-red-200 text-sm font-semibold
                   backdrop-blur hover:bg-red-950/80 transition cursor-pointer "
            @click="exercise.stopCamera()">
      <i class="w-2.5 h-2.5 rounded-sm bg-red-500"></i>Стоп
    </button>

    <!-- кольцо точности: без распознанного скелета точность показывать не от чего -->
    <accuracy-ring v-if="exercise.recognized" class="stage__ring absolute left-6 bottom-5 w-24 h-24"
                   :value="exercise.liveAccuracy" />

    <!-- счётчик повторов: только при распознанном теле -->
    <rep-counter v-if="exercise.running && exercise.recognized"
                 class="stage__counter absolute right-6 bottom-4"
                 :value="exercise.reps" :unit="counterUnit" />

    <!-- инструкция/подсказка поверх видео: молчим, пока не видно скелета -->
    <stage-hint v-if="exercise.recognized && hintText"
                class="stage__hint absolute left-6 right-6 bottom-28" :text="hintText" />
  </div>`,
});
