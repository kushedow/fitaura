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
import { useRoute } from 'vue-router';
import { useExerciseStore } from '../../stores/exercise.js';
import { useSettingsStore } from '../../stores/settings.js';
import { useUiStore } from '../../stores/ui.js';
import { useSkeletonOverlay } from '../../composables/useSkeletonOverlay.js';
import { speechProblem, speechWorked, warmVoice } from '../../sound.js';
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
    const settings = useSettingsStore();
    /* Затемнение видео: значение из настроек (0…1), по умолчанию половина. */
    const dim = computed(() => {
      const value = Number(settings.overlay);
      return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0.5;
    });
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

    /* Разбивка кадра по частям — ответ на вопрос «почему кадров мало»: сколько занимает
       модель, сколько наш движок и сколько показ. Строка всегда в подсказке плашки,
       а на экране — только по ?diag=1. */
    /* `?diag=1` в хеш-режиме лежит внутри адреса (`/#/exercise?diag=1`), поэтому берём
       параметр из маршрута, а не из `location.search`. */
    const diag = computed(() => Boolean(useRoute().query.diag));
    const timingLine = computed(() => {
      const t = exercise.timing || {};
      const ms = (v) => Math.round(v || 0);
      const where = exercise.delegate ? ' · модель ' + exercise.delegate : '';
      return 'детект ' + ms(t.detect) + ' мс · движок ' + ms(t.engine)
        + ' мс · экран ' + ms(t.apply) + ' мс' + where;
    });

    /* Кнопки «включить звук» больше нет: звук открывает любой настоящий жест в
       приложении, а на экране остаются только сообщения о том, почему речи нет.
       Голос — локальная модель: «повторить» = загрузить её заново. */
    const loadVoiceAgain = () => { warmVoice(); };
    const problem = computed(() => (speechWorked.value ? '' : speechProblem.value));

    return {
      exercise, ui, video, canvas, hintText, hintTone, frameHint, counterUnit, settings, dim,
      diag, timingLine,
      problem, loadVoiceAgain,
    };
  },

  template: `
  <div class="stage relative h-full w-full min-h-[320px] rounded-2xl overflow-hidden bg-black">

    <!-- видео и оверлей: зеркалятся вместе -->
    <!-- зеркало включено всегда: человек видит себя как в отражении -->
    <div class="stage__media absolute inset-0 mirrored">
      <video ref="video" playsinline muted autoplay
             class="stage__video absolute inset-0 w-full h-full object-cover"></video>
      <!-- Затемнение кадра: видео приглушается, чтобы скелет, подсказки и счёт читались
           поверх него. Прозрачность настраивается в /settings (по умолчанию 50 %). -->
      <div class="stage__dim absolute inset-0 bg-black pointer-events-none"
           :style="{ opacity: dim }"></div>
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
        <!-- нажали рукой: браузер такую активацию не считает -->
        <p v-if="problem === 'no-gesture'"
           class="stage__gesture-hint rounded-lg bg-slate-950/75 px-4 py-2 text-center
                  text-amber-200/95 backdrop-blur-sm">
          рукой звук не включить: нажмите мышью или клавишей
        </p>

        <!-- голосовая модель не поднялась: ещё одна попытка вместо тупика -->
        <button v-else-if="problem === 'model'"
                class="stage__retry rounded-2xl bg-amber-400/90 px-6 py-3 font-semibold
                       text-amber-950 shadow-lg shadow-amber-500/25 transition
                       hover:bg-amber-300 cursor-pointer"
                data-pointer-click
                @click="loadVoiceAgain">🔊 голос не загрузился — попробовать ещё раз</button>
      </div>

      <div class="stage__chips flex w-full items-end justify-between gap-3">
        <!-- Частота распознавания как «фактическая/потолок режима»: сразу видно, догоняем
             ли мы предел (12/12) или упираемся в стоимость кадра (7/12). Размер задан
             в index.html — плашка осознанно крупная, её видно боковым зрением. -->
        <span v-if="exercise.running"
              class="stage__fps rounded-xl bg-slate-950/80
                     tabular-nums text-slate-200 backdrop-blur-sm"
              :title="timingLine">
          {{ exercise.fpsNow }}<span class="stage__fps-sep">/</span>{{ exercise.fpsLimit }}<span
            class="stage__fps-unit"> FPS</span>
        </span>
        <!-- ?diag=1 в адресе — та же разбивка на экране: видно, что именно тормозит -->
        <span v-if="exercise.running && diag" class="stage__diag t-caption">{{ timingLine }}</span>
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
