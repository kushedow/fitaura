/* Повтор упражнения: вместо окна камеры — закольцованная анимация скелета
   (движение точек, не видео) вместе с оценкой повтора и эталонными позами упражнения.

   Кадры пишет exercise store: пока повтор выполняется, скелет сохраняется ~10 раз
   в секунду, а по событию «повтор засчитан» накопленное складывается в запись этого
   повтора. Записи живут в памяти сессии — после перезагрузки страницы их нет. */
import { computed, defineComponent, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { api } from '../api.js';
import { figureToSvg } from '../draw.js';
import { accuracyFill, accuracyStyle } from '../accuracy.js';
import { useExerciseStore } from '../stores/exercise.js';
import { useTrainingStore } from '../stores/training.js';
import { useUiStore } from '../stores/ui.js';

// связи скелета MediaPipe — чтобы точки читались как фигура, а не как облако
const LINKS = [
  [11, 12], [11, 13], [13, 15], [12, 14], [14, 16],
  [11, 23], [12, 24], [23, 24],
  [23, 25], [25, 27], [24, 26], [26, 28],
  [27, 31], [28, 32],
  [0, 11], [0, 12],
];
const BIG_JOINTS = new Set([0, 11, 12, 23, 24, 25, 26, 27, 28]);
const PLAY_FPS = 12;
const PAUSE_MS = 320;          // пауза перед следующим проходом

/* Цвета — из accuracy.js: те же пороги, что у списка и кольца на видео. */
const scoreClass = (value) => accuracyStyle(value, 'text');
const scoreStroke = (value) => accuracyStyle(value, 'stroke');

export default defineComponent({
  name: 'ReplayPanel',
  setup() {
    const ui = useUiStore();
    const exercise = useExerciseStore();
    const training = useTrainingStore();

    const canvas = ref(null);
    const figures = ref(null);
    const frameIndex = ref(0);

    onMounted(async () => {
      try {
        figures.value = (await api.figures()).figures;
      } catch {
        figures.value = null;
      }
    });

    const current = computed(() => ui.replay);
    const record = computed(() => {
      const id = current.value?.exerciseId;
      return id ? exercise.replays[id] || null : null;
    });
    const rep = computed(() => record.value?.reps[current.value?.index] || null);
    const frames = computed(() => rep.value?.frames || []);
    /** Кадр, который сейчас на экране: по нему показываем позу и точность. */
    const frame = computed(() => frames.value[frameIndex.value] || frames.value[0] || null);
    /** Какая поза была целевой в этом кадре (номер и имя из спеки). */
    const framePose = computed(() => {
      const step = frame.value?.step;
      if (typeof step !== 'number') return null;
      const poses = spec.value?.poses || [];
      return { index: step, name: poses[step]?.name || `поза ${step + 1}` };
    });
    const frameAccuracy = computed(() => (
      typeof frame.value?.alignment === 'number' ? frame.value.alignment : null
    ));
    const durationLabel = computed(() => {
      const ms = rep.value?.durationMs;
      if (typeof ms !== 'number' || ms < 0) return '';
      return `${(ms / 1000).toFixed(1)} с`;
    });

    /** Оценка этого повтора — из записей упражнения (там же, где красится полоска). */
    const score = computed(() => {
      const id = current.value?.exerciseId;
      if (!id) return null;
      const row = training.trackedExercises.find((r) => r.exerciseId === id);
      const value = row?.repScores?.[current.value.index];
      return typeof value === 'number' ? value : null;
    });

    const spec = computed(() => (current.value ? exercise.byUuid(current.value.exerciseId) : null));

    /** Эталонные позы упражнения — те же человечки, что в плитках. */
    const poses = computed(() => (spec.value?.poses || []).map((pose) => ({
      name: pose.name,
      hint: pose.hint || '',
      svg: figureToSvg(figures.value?.[pose.figure]),
    })));

    const repLabel = computed(() => (
      current.value ? `повтор ${current.value.index + 1}` : ''
    ));

    // --- анимация: кадры листаются по кругу, в конце короткая пауза ---
    let raf = 0;
    let started = 0;

    function draw() {
      raf = requestAnimationFrame(draw);
      const el = canvas.value;
      if (!el) return;
      if (el.width !== el.clientWidth || el.height !== el.clientHeight) {
        el.width = el.clientWidth;
        el.height = el.clientHeight;
      }
      const ctx = el.getContext('2d');
      const w = el.width;
      const h = el.height;
      ctx.clearRect(0, 0, w, h);

      const list = frames.value;
      if (!list.length) return;

      const total = list.length * (1000 / PLAY_FPS) + PAUSE_MS;
      const elapsed = performance.now() - started;
      const phase = elapsed % total;
      const index = Math.min(list.length - 1, Math.floor(phase / (1000 / PLAY_FPS)));
      // обновляем редко: смена индекса перерисовывает подписи позы и точности
      if (frameIndex.value !== index) frameIndex.value = index;

      // кадр писался в пропорциях камеры — вписываем его в холст с полями
      const aspect = record.value?.aspect || 4 / 3;
      let dw = w;
      let dh = w / aspect;
      if (dh > h) {
        dh = h;
        dw = h * aspect;
      }
      const ox = (w - dw) / 2;
      const oy = (h - dh) / 2;
      const points = list[index].points || list[index];
      const P = (i) => [ox + points[i * 2] * dw, oy + points[i * 2 + 1] * dh];

      // точки и лёгкие связи: движение читается, но не выглядит как видео
      ctx.lineCap = 'round';
      ctx.strokeStyle = 'rgba(125, 211, 252, 0.35)';
      ctx.lineWidth = Math.max(1.5, w / 260);
      for (const [a, b] of LINKS) {
        const [ax, ay] = P(a);
        const [bx, by] = P(b);
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
        ctx.stroke();
      }
      for (let i = 0; i < 33; i += 1) {
        const [x, y] = P(i);
        const r = BIG_JOINTS.has(i) ? Math.max(3.5, w / 110) : Math.max(2, w / 220);
        ctx.beginPath();
        ctx.fillStyle = BIG_JOINTS.has(i) ? 'rgba(224, 242, 254, 0.95)' : 'rgba(186, 230, 253, 0.75)';
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    function restart() {
      started = performance.now();
      frameIndex.value = 0;
    }

    watch(frames, restart, { immediate: true });
    onMounted(() => {
      started = performance.now();
      raf = requestAnimationFrame(draw);
    });
    onBeforeUnmount(() => cancelAnimationFrame(raf));

    const progress = computed(() => {
      const total = frames.value.length || 1;
      return ((frameIndex.value + 1) / total) * 100;
    });

    const close = () => ui.closeReplay();

    return {
      close, canvas, poses, score, repLabel, progress, frameIndex,
      frames, framePose, frameAccuracy, durationLabel,
      scoreClass, scoreStroke, accuracyFill,
    };
  },
  template: `
  <div class="relative rounded-2xl overflow-hidden border border-slate-700/70 bg-slate-950
              aspect-[4/3] grid grid-rows-[1fr_auto]">

    <div class="relative">
      <canvas ref="canvas" class="absolute inset-0 w-full h-full"></canvas>

      <!-- подпись и индикатор качества повтора -->
      <div class="absolute top-3 left-3 grid gap-1">
        <div class="flex items-center gap-2">
          <span class="px-2 py-0.5 rounded-lg bg-slate-900/80 border border-slate-700
                       text-[11px] uppercase tracking-widest font-bold text-sky-300">повтор</span>
          <span class="text-[12px] text-slate-300">{{ repLabel }}</span>
          <span v-if="durationLabel" class="text-[11px] text-slate-500">· {{ durationLabel }}</span>
        </div>
        <div v-if="framePose" class="flex items-center gap-2 text-[11px] text-slate-400">
          <span class="px-1.5 py-0.5 rounded bg-slate-900/80 border border-slate-700">
            поза {{ framePose.index + 1 }}: {{ framePose.name }}
          </span>
          <span v-if="frameAccuracy != null" class="tabular-nums" :class="scoreClass(frameAccuracy)">
            точность {{ frameAccuracy }}
          </span>
        </div>
      </div>

      <div class="absolute top-3 right-3 w-16 h-16 grid place-items-center">
        <svg viewBox="0 0 100 100" class="absolute inset-0 w-full h-full -rotate-90">
          <circle cx="50" cy="50" r="42" fill="none" stroke="rgba(255,255,255,.12)" stroke-width="9"/>
          <circle cx="50" cy="50" r="42" fill="none" :stroke="scoreStroke(score)" stroke-width="9"
                  stroke-linecap="round"
                  :stroke-dasharray="264"
                  :stroke-dashoffset="264 - 264 * (accuracyFill(score) / 100)"
                  class="transition-all duration-300"/>
        </svg>
        <b class="relative text-lg font-extrabold tabular-nums" :class="scoreClass(score)">
          {{ score == null ? '—' : score }}
        </b>
      </div>

      <div v-if="!frames.length"
           class="absolute inset-0 grid place-items-center text-center px-6">
        <p class="text-[13px] text-slate-400">
          для этого повтора запись не сохранилась —<br>она живёт только в текущей сессии
        </p>
      </div>
    </div>

    <!-- низ окна: эталонные позы и кнопка закрыть -->
    <div class="p-3 grid gap-2 bg-slate-900/80 border-t border-slate-700/70">
      <div class="flex items-center gap-2">
        <span class="text-[11px] uppercase tracking-widest text-slate-500 font-bold shrink-0">эталон</span>
        <div class="flex gap-1.5 flex-1 min-w-0 overflow-x-auto">
          <div v-for="(pose, i) in poses" :key="pose.name"
               class="flex items-center gap-1.5 shrink-0 rounded-lg border px-1.5 py-1 transition-colors"
               :class="framePose && framePose.index === i
                 ? 'border-sky-400 bg-sky-100 ring-2 ring-sky-400/40'
                 : 'border-slate-700 bg-amber-50'">
            <svg viewBox="0 0 100 100" class="w-8 h-8" v-html="pose.svg"></svg>
            <span class="text-[10px] leading-tight text-amber-900/80 max-w-[86px]">{{ pose.name }}</span>
          </div>
        </div>
        <button @click="close"
                class="shrink-0 px-3 py-1.5 rounded-lg bg-slate-800 border border-slate-600
                       text-slate-200 text-[13px] font-semibold hover:border-slate-400 transition">
          Закрыть
        </button>
      </div>

      <div class="h-1 rounded-full bg-slate-800 overflow-hidden">
        <div class="h-full bg-sky-400/70 transition-[width] duration-100"
             :style="{ width: progress + '%' }"></div>
      </div>
    </div>
  </div>`,
});
