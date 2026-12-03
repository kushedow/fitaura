/* Камера: видео, оверлей со скелетом и эталоном, рамка по краям,
   кольцо точности и счётчик повторов.

   Точность, счётчик и инструкция показываются только когда скелет распознан
   (`exercise.recognized` — видно требуемые упражнением части тела). Без человека
   в кадре им нечего измерять, а подсказка «сведите ладони» поверх пустого кадра
   только сбивает с толку. */
import { defineComponent, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useExerciseStore } from '../stores/exercise.js';
import { useUiStore } from '../stores/ui.js';
import { createOverlayRenderer } from '../draw.js';
import { accuracyFill, accuracyStyle } from '../accuracy.js';

const FRAME_COLORS = {
  high: 'bg-emerald-400',
  mid: 'bg-yellow-400',
  low: 'bg-orange-400',
  bad: 'bg-red-500',
  off: 'bg-slate-600/50',
};

export default defineComponent({
  name: 'CameraStage',
  setup() {
    const exercise = useExerciseStore();
    const ui = useUiStore();

    const video = ref(null);
    const canvas = ref(null);
    const circle = ref(null);           // svg круга точности
    let renderer = null;
    let raf = 0;

    const RING = 2 * Math.PI * 42;

    function paint() {
      raf = requestAnimationFrame(paint);
      if (!renderer) return;
      const el = canvas.value;
      if (el && video.value && video.value.videoWidth) {
        if (el.width !== video.value.videoWidth) {
          el.width = video.value.videoWidth;
          el.height = video.value.videoHeight;
        }
      }
      // эталонный силуэт — только когда видно голову, колени и руки
      // эталон отдаём всегда: по нему красится скелет; силуэт — только когда видно тело
      renderer.frame(exercise.freshLandmarks, exercise.target, exercise.silhouetteVisible);
    }

    onMounted(() => {
      renderer = createOverlayRenderer(canvas.value);
      if (video.value) exercise.attachVideo(video.value);
      raf = requestAnimationFrame(paint);
    });

    onBeforeUnmount(() => {
      cancelAnimationFrame(raf);
      exercise.stopCamera();
    });

    // когда камера запускается — цепляем поток к видео
    watch(() => exercise.running, (on) => {
      if (on && video.value && exercise.stream) {
        video.value.srcObject = exercise.stream;
        video.value.play().catch(() => {});
      }
    });

    // кольцо точности: доля и цвет — из accuracy.js, здесь только геометрия дуги.
    // Значение берём из liveAccuracy: пока поза не взята, оценивать нечего
    // (вне позы сервер отдаёт 0, но это «дорога», а не плохая техника).
    const ringOffset = () => RING * (1 - accuracyFill(exercise.liveAccuracy) / 100);
    const ringColor = () => accuracyStyle(exercise.liveAccuracy, 'ring');

    return {
      exercise, ui, video, canvas, circle, ringOffset, ringColor, FRAME_COLORS, RING,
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

    <!-- рамка по краям: цвет стороны = состояние части тела.
         Боковые полосы укорочены на толщину рамки (top-4/bottom-4): иначе они
         закрашивают углы горизонтальных и рамка выглядит обрезанной. -->
    <template v-if="exercise.running">
      <div class="stage__frame-side stage__frame-side--top absolute left-0 right-0 top-0 h-4 transition-colors duration-300"
           :class="FRAME_COLORS[exercise.frameLevels.top]"></div>
      <div class="stage__frame-side stage__frame-side--bottom absolute left-0 right-0 bottom-0 h-4 transition-colors duration-300"
           :class="FRAME_COLORS[exercise.frameLevels.bottom]"></div>
      <div class="stage__frame-side stage__frame-side--left absolute top-4 bottom-4 left-0 w-4 transition-colors duration-300"
           :class="FRAME_COLORS[exercise.frameLevels.left]"></div>
      <div class="stage__frame-side stage__frame-side--right absolute top-4 bottom-4 right-0 w-4 transition-colors duration-300"
           :class="FRAME_COLORS[exercise.frameLevels.right]"></div>
    </template>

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
    <div v-if="exercise.recognized" class="stage__ring absolute left-6 bottom-5 w-24 h-24 drop-shadow-lg">
      <svg viewBox="0 0 100 100" class="w-full h-full -rotate-90">
        <circle cx="50" cy="50" r="42" fill="none" stroke="rgba(255,255,255,.15)" stroke-width="9"/>
        <circle cx="50" cy="50" r="42" fill="none" :stroke="ringColor()" stroke-width="9"
                stroke-linecap="round" :stroke-dasharray="RING" :stroke-dashoffset="ringOffset()"
                class="transition-all duration-150"/>
      </svg>
      <div class="absolute inset-0 grid place-content-center justify-items-center leading-none">
        <b class="stage__ring-value text-2xl font-extrabold" :style="{ color: ringColor() }">
          {{ exercise.liveAccuracy == null ? '—' : exercise.liveAccuracy }}
        </b>
        <span class="text-[9px] uppercase tracking-widest text-slate-400 mt-0.5">точность</span>
      </div>
    </div>

    <!-- счётчик повторов: только при распознанном теле -->
    <div v-if="exercise.running && exercise.recognized"
         class="stage__counter absolute right-6 bottom-4 text-right pointer-events-none">
      <div class="stage__counter-value text-6xl font-extrabold leading-none tabular-nums text-white drop-shadow-lg">
        {{ exercise.reps }}
      </div>
      <div class="text-[11px] uppercase tracking-widest text-slate-400 mt-1">
        {{ exercise.isHold ? 'удержаний' : 'повторов' }}
      </div>
    </div>

    <!-- инструкция/подсказка поверх видео: молчим, пока не видно скелета -->
    <div v-if="exercise.recognized && (ui.hintActive() ? ui.hintText : exercise.currentHint)"
         class="stage__hint absolute left-6 right-6 bottom-28 px-3.5 py-2 rounded-xl text-[15px] font-semibold
                text-sky-100 bg-slate-950/85 border border-sky-400/40 backdrop-blur">
      {{ ui.hintActive() ? ui.hintText : exercise.currentHint }}
    </div>
  </div>`,
});
