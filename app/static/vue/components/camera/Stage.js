/* Камера: видео с оверлеем и скелето-рамкой, кнопки камеры и три показателя.

   Сам компонент отвечает за поток и раскладку: `<video>` и `<canvas>` живут здесь,
   оверлей рисует `useSkeletonOverlay`. Всё, что поверх, — отдельные компоненты:
   рамка по краям (`StageFrame`), счётчик повторов (`RepCounter`) и подсказка
   (`StageHint`). Кольца точности здесь нет: точность показывается в плитках поз и в
   панели справа.

   Отдельная подсказка приходит пропом `hint` — это перерыв: пока он идёт, внизу кадра
   висит «перерыв 12 с · дальше: Приседания», и она важнее любых подсказок по технике.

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
import RepCounter from './RepCounter.js';
import StageFrame from './StageFrame.js';
import StageHint from './StageHint.js';

export default defineComponent({
  name: 'CameraStage',
  components: { RepCounter, StageFrame, StageHint },
  props: {
    /** Готовая подсказка сверху (перерыв). Пусто — показываем обычные подсказки. */
    hint: { type: String, default: '' },
  },
  setup(props) {
    const exercise = useExerciseStore();
    const ui = useUiStore();

    const video = ref(null);
    const canvas = ref(null);

    useSkeletonOverlay(video, canvas, exercise);

    /* Подсказка. Первым делом — то, что мешает считать вовсе: ракурс и видимость
       («встаньте боком», «встаньте лицом», «встаньте, чтобы вас было видно»). Дальше
       свежая подсказка на несколько секунд, потом постоянная подсказка текущей позы. */
    const frameHint = computed(() => exercise.frameHint);
    const ownHint = computed(() => frameHint.value
      || (ui.hintActive() ? ui.hintText : exercise.currentHint));
    /* Идёт перерыв — говорим только про него: ракурс и техника в этот момент не нужны. */
    const hintText = computed(() => props.hint || ownHint.value);
    /* Янтарная — только про кадр: во время перерыва даже она уступает место отдыху. */
    const hintTone = computed(() => (frameHint.value && !props.hint ? 'warn' : 'hint'));
    const counterUnit = computed(() => (exercise.isHold ? 'удержаний' : 'повторов'));

    /* Кнопка нужна только тому, кто совсем не трогает мышь и клавиатуру: любой настоящий
       жест в приложении (`gestureSeen`) сам разблокирует звук. Указатель рукой живёт на
       синтетических событиях — активации они не дают, поэтому кнопка и остаётся запасным
       входом. Если после жеста речь так и не зазвучала, кнопка бесполезна: причина —
       нет русского голоса в системе, об этом и пишем. */
    const needSound = computed(() => !speechWorked.value && !gestureSeen.value);
    const problem = computed(() => (speechWorked.value ? '' : speechProblem.value));

    return {
      exercise, ui, video, canvas, hintText, hintTone, frameHint, counterUnit,
      needSound, problem,
      unlockSound: unlockByButton,
    };
  },

  template: `
  <div class="stage relative h-full w-full min-h-[320px] rounded-2xl overflow-hidden border border-slate-700/70 bg-black">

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

    <!-- Низ кадра одним блоком: сверху объявления про звук, под ними показатели
         (скорость распознавания слева, счётчик повторов справа), в самом низу — подсказка.
         Так подсказка может растягиваться по ширине (до 75 % кадра), не наезжая ни на
         показатели, ни на кнопку звука: всё стоит столбиком. Нижнего отступа у блока нет
         («pb-0»): плашка подсказки прижата к нижней границе кадра, как ярлык панели —
         к правой. -->
    <div class="stage__bottom absolute inset-x-0 bottom-0 z-10 px-4 pb-0
                flex flex-col items-center gap-2 pointer-events-none">

      <!-- объявления про звук: кнопки живые, поэтому события мыши им возвращаем -->
      <div class="stage__notice flex w-full justify-center pointer-events-auto">
        <!-- Звук закрыт до первого жеста: крупная кнопка вместо тишины -->
        <button v-if="needSound"
                class="stage__sound rounded-2xl bg-emerald-500/90 px-6 py-3 font-semibold
                       text-emerald-950 shadow-lg shadow-emerald-500/25 transition
                       hover:bg-emerald-400 cursor-pointer"
                data-pointer-click
                @click="unlockSound">🔊 включить звук и подсказки</button>

        <!-- нажали рукой: браузер такую активацию не считает -->
        <p v-else-if="problem === 'no-gesture'"
           class="stage__gesture-hint rounded-lg bg-slate-950/75 px-4 py-2 text-center
                  text-amber-200/95 backdrop-blur-sm">
          рукой звук не включить: нажмите мышью или клавишей
        </p>

        <!-- голос есть, но браузер молчит: ещё одна попытка вместо тупика -->
        <button v-else-if="problem === 'silent'"
                class="stage__retry rounded-2xl bg-amber-400/90 px-6 py-3 font-semibold
                       text-amber-950 shadow-lg shadow-amber-500/25 transition
                       hover:bg-amber-300 cursor-pointer"
                data-pointer-click
                @click="unlockSound">🔊 звук не зазвучал — попробовать ещё раз</button>

        <!-- русского голоса в системе правда нет -->
        <p v-else-if="problem === 'no-voice'"
           class="stage__silent rounded-lg bg-slate-950/75 px-4 py-2 text-center
                  text-amber-200/95 backdrop-blur-sm">
          нет русского голоса: Устная речь → Управление голосами
        </p>
      </div>

      <div class="stage__chips flex w-full items-end justify-between gap-3">
        <span v-if="exercise.running"
              class="stage__fps rounded-lg bg-slate-950/75 px-3 py-1
                     tabular-nums text-slate-200 backdrop-blur-sm">
          {{ exercise.fpsNow }} к/с
        </span>
        <span v-else></span>

        <rep-counter v-if="exercise.running && exercise.recognized"
                     class="stage__counter"
                     :value="exercise.reps" :unit="counterUnit" />
      </div>

      <!-- ракурс и видимость важнее техники: их подсказка показывается и без распознанного
           скелета, потому что именно из-за неё скелета и не хватает -->
      <div v-if="hint || frameHint || (exercise.recognized && hintText)"
           class="stage__hint flex w-full justify-center">
        <stage-hint class="max-w-[75%]" :text="hintText" :tone="hintTone" />
      </div>
    </div>
  </div>`,
});
