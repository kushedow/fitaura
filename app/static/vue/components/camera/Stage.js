/* Камера: видео с оверлеем и скелето-рамкой, кнопки камеры и три показателя.

   Сам компонент отвечает за поток и раскладку: `<video>` и `<canvas>` живут здесь,
   оверлей рисует `useSkeletonOverlay`. Всё, что поверх, — отдельные компоненты:
   рамка по краям (`StageFrame`), кольцо точности (`AccuracyRing`), счётчик повторов
   (`RepCounter`) и подсказка (`StageHint`).

   Точность, счётчик и подсказка показываются только когда скелет распознан
   (`exercise.recognized` — видно требуемые упражнением части тела). Без человека
   в кадре им нечего измерять, а подсказка «сведите ладони» поверх пустого кадра
   только сбивает с толку.

   В левом нижнем углу — скорость распознавания: сколько кадров в секунду реально уходит
   в счётчик (`exercise.fpsNow`, за последнюю секунду). Это первое, что нужно видеть,
   когда «ничего не происходит»: 3 к/с вместо 12 сразу объясняют, почему повтор не
   засчитывается. */
import { computed, defineComponent, ref } from 'vue';
import { useExerciseStore } from '../../stores/exercise.js';
import { useUiStore } from '../../stores/ui.js';
import { useSkeletonOverlay } from '../../composables/useSkeletonOverlay.js';
import { gestureSeen, speechProblem, speechWorked, unlockByButton } from '../../sound.js';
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

    /* Подсказка. Первым делом — то, что мешает считать вовсе: ракурс и видимость
       («встаньте боком», «встаньте лицом», «встаньте, чтобы вас было видно»). Дальше
       свежая подсказка на несколько секунд, потом постоянная подсказка текущей позы. */
    const frameHint = computed(() => exercise.frameHint);
    const hintText = computed(() => frameHint.value
      || (ui.hintActive() ? ui.hintText : exercise.currentHint));
    const counterUnit = computed(() => (exercise.isHold ? 'удержаний' : 'повторов'));

    /* Кнопка нужна только тому, кто совсем не трогает мышь и клавиатуру: любой настоящий
       жест в приложении (`gestureSeen`) сам разблокирует звук. Указатель рукой живёт на
       синтетических событиях — активации они не дают, поэтому кнопка и остаётся запасным
       входом. Если после жеста речь так и не зазвучала, кнопка бесполезна: причина —
       нет русского голоса в системе, об этом и пишем. */
    const needSound = computed(() => !speechWorked.value && !gestureSeen.value);
    const problem = computed(() => (speechWorked.value ? '' : speechProblem.value));

    return {
      exercise, ui, video, canvas, hintText, frameHint, counterUnit, needSound, problem,
      unlockSound: unlockByButton,
    };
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

    <!-- Камеру не включают кнопкой: она поднимается при старте приложения и работает
         на всех экранах. Здесь только ждём первых кадров и объясняем, если её нет. -->
    <div v-if="!exercise.running" class="stage__waiting absolute inset-0 grid place-content-center
 justify-items-center gap-2 bg-slate-950/80 backdrop-blur-sm text-center px-6">
      <span class="stage__waiting-text text-slate-300">
        {{ exercise.error || (exercise.preparing ? 'готовлю распознавание…' : 'камера запускается…') }}
      </span>
    </div>

    <!-- Диагностика: видно, идут ли кадры и распознаётся ли тело -->
    <!-- диагностика: правый верхний угол под кольцом точности — левый занят позами -->
    <span v-if="exercise.running && exercise.diagnostic"
          class="stage__diagnostic t-caption absolute right-6 top-32 rounded-lg bg-slate-950/70
                 px-2 py-1 text-slate-400">
      {{ exercise.diagnostic }}
    </span>

    <!-- Звук закрыт до первого жеста: крупная кнопка вместо тишины -->
    <button v-if="needSound"
            class="stage__sound absolute left-1/2 -translate-x-1/2 bottom-4 rounded-2xl
                   bg-emerald-500/90 px-6 py-3 font-semibold text-emerald-950
                   shadow-lg shadow-emerald-500/25 transition hover:bg-emerald-400 cursor-pointer"
            data-pointer-click
            @click="unlockSound">🔊 включить звук и подсказки</button>

    <!-- нажали рукой: браузер такую активацию не считает -->
    <p v-if="problem === 'no-gesture'"
       class="stage__gesture-hint absolute left-1/2 -translate-x-1/2 bottom-4 rounded-lg
              bg-slate-950/75 px-4 py-2 text-center text-amber-200/95 backdrop-blur-sm">
      рукой звук не включить: нажмите мышью или клавишей
    </p>

    <!-- голос есть, но браузер молчит: ещё одна попытка вместо тупика -->
    <button v-if="problem === 'silent'"
            class="stage__retry absolute left-1/2 -translate-x-1/2 bottom-4 rounded-2xl
                   bg-amber-400/90 px-6 py-3 font-semibold text-amber-950
                   shadow-lg shadow-amber-500/25 transition hover:bg-amber-300 cursor-pointer"
            data-pointer-click
            @click="unlockSound">🔊 звук не зазвучал — попробовать ещё раз</button>

    <!-- русского голоса в системе правда нет -->
    <p v-if="problem === 'no-voice'"
       class="stage__silent absolute left-1/2 -translate-x-1/2 bottom-4 rounded-lg
              bg-slate-950/75 px-4 py-2 text-center text-amber-200/95 backdrop-blur-sm">
      нет русского голоса: Устная речь → Управление голосами
    </p>

    <!-- скорость распознавания: кадров в секунду за последнюю секунду.
         Кольцо точности сдвинуто правее, чтобы не спорить с этой плашкой за угол. -->
    <span v-if="exercise.running"
          class="stage__fps absolute left-4 bottom-4 rounded-lg bg-slate-950/75 px-3 py-1
                 tabular-nums text-slate-200 backdrop-blur-sm">
      {{ exercise.fpsNow }} к/с
    </span>

    <!-- кольцо точности: без распознанного скелета точность показывать не от чего -->
    <accuracy-ring v-if="exercise.recognized" class="stage__ring absolute right-6 top-4 w-24 h-24"
                   :value="exercise.liveAccuracy" />

    <!-- счётчик повторов: только при распознанном теле -->
    <rep-counter v-if="exercise.running && exercise.recognized"
                 class="stage__counter absolute right-6 bottom-4"
                 :value="exercise.reps" :unit="counterUnit" />

    <!-- инструкция/подсказка поверх видео: молчим, пока не видно скелета -->
    <!-- ракурс и видимость важнее техники: их подсказка показывается и без распознанного
         скелета, потому что именно из-за неё скелета и не хватает -->
    <!-- подсказка начинается правее столбца поз: слева теперь стоят плитки -->
    <stage-hint v-if="frameHint || (exercise.recognized && hintText)"
                class="stage__hint absolute left-56 right-6 bottom-28"
                :text="hintText" :tone="frameHint ? 'warn' : 'hint'" />
  </div>`,
});
