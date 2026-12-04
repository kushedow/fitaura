/* Картинка повтора: кадр записи на холсте, кольцо оценки и надписи поверх.

   Скелет раскрашен по близости к эталону: зелёный — совпадает, жёлтый и красный —
   расходятся, синий — точки, которых в эталоне нет (лицо, кисти, носки стоп).
   Белый силуэт эталона рисуется той же функцией, что и на живом видео (`draw.js`).

   Компонент только рисует тот кадр, который ему дали: время и выбор кадра — в
   `useReplayPlayback`, поэтому здесь нет ни таймера, ни адреса. */
import { defineComponent, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { BIG_JOINTS, POSE_CONNECTIONS, drawReferenceSilhouette, pointsToLandmarks } from '../../draw.js';
import { accuracyFill, accuracyStyle } from '../../accuracy.js';
import { levelColour, poseLevels } from '../../levels.js';

export default defineComponent({
  name: 'ReplayStage',
  props: {
    /** Кадр записи: `points` (33 × x,y), `target`, `holding`, `alignment`. */
    frame: { type: Object, default: null },
    /** Пропорции записи — кадр вписывается в холст с полями. */
    aspect: { type: Number, default: 4 / 3 },
    /** Оценка повтора для кольца; null — кольцо пустое. */
    score: { type: Number, default: null },
    playing: { type: Boolean, default: true },
    /** Записи нет вовсе: вместо картинки — объяснение, почему пусто. */
    empty: { type: Boolean, default: false },
    emptyState: { type: String, default: 'idle' },   // loading | error | empty
    emptyError: { type: String, default: '' },
  },
  setup(props) {
    const canvas = ref(null);

    function draw() {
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

      const current = props.frame;
      if (!current) return;
      const points = current.points || [];

      // кадр писался в пропорциях камеры — вписываем его в холст с полями
      let dw = w;
      let dh = w / props.aspect;
      if (dh > h) {
        dh = h;
        dw = h * props.aspect;
      }
      const ox = (w - dw) / 2;
      const oy = (h - dh) / 2;
      const P = (i) => [ox + points[i * 2] * dw, oy + points[i * 2 + 1] * dh];

      // цвет скелета — по близости к эталону: зелёный близко, жёлтый средне,
      // красный далеко, синий — то, что в эталоне не участвует
      const landmarks = pointsToLandmarks(points);
      const levels = poseLevels(current, landmarks, dw, dh);

      // линии
      ctx.lineCap = 'round';
      for (const [a, b] of POSE_CONNECTIONS) {
        const level = levels.links.get(`${a}-${b}`);
        const [ax, ay] = P(a);
        const [bx, by] = P(b);
        ctx.strokeStyle = levelColour(level);
        ctx.lineWidth = level ? Math.max(2, w / 190) : Math.max(1.5, w / 260);
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
        ctx.stroke();
      }

      // белый силуэт эталона — та же отрисовка, что и на живом видео
      if (current.target && current.holding !== false) {
        ctx.save();
        ctx.translate(ox, oy);
        drawReferenceSilhouette(ctx, current.target, landmarks, dw, dh);
        ctx.restore();
      }

      for (let i = 0; i < 33; i += 1) {
        const [x, y] = P(i);
        const level = levels.joints.get(i);
        // точки эталона крупнее, «неучаствующие» — мельче и приглушённее
        const r = level
          ? (BIG_JOINTS.has(i) ? Math.max(4, w / 100) : Math.max(2.5, w / 200))
          : Math.max(1.6, w / 280);
        ctx.beginPath();
        ctx.fillStyle = levelColour(level);
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    onMounted(() => {
      draw();
      window.addEventListener('resize', draw);   // холст тянется за контейнером
    });
    onBeforeUnmount(() => window.removeEventListener('resize', draw));
    watch(() => props.frame, draw);

    const scoreClass = (value) => accuracyStyle(value, 'text');
    const scoreStroke = (value) => accuracyStyle(value, 'stroke');
    return { canvas, scoreClass, scoreStroke, accuracyFill };
  },
  template: `
  <div class="replay-stage absolute inset-0">
    <canvas ref="canvas" class="replay-stage__canvas absolute inset-0 w-full h-full"></canvas>

    <!-- пауза: значок по центру -->
    <div v-if="!playing && !empty" class="replay-stage__paused absolute inset-0 grid place-items-center pointer-events-none">
      <span class="grid place-items-center w-16 h-16 rounded-full bg-slate-950/70
                   border border-slate-600 text-slate-100 text-2xl">▶</span>
    </div>

    <div class="replay-stage__score absolute top-3 right-3 w-16 h-16 grid place-items-center">
      <svg viewBox="0 0 100 100" class="absolute inset-0 w-full h-full -rotate-90">
        <circle cx="50" cy="50" r="42" fill="none" stroke="rgba(255,255,255,.12)" stroke-width="9"/>
        <circle cx="50" cy="50" r="42" fill="none" :stroke="scoreStroke(score)" stroke-width="9"
                stroke-linecap="round"
                :stroke-dasharray="264"
                :stroke-dashoffset="264 - 264 * (accuracyFill(score) / 100)"
                class="transition-all duration-300"/>
      </svg>
      <b class="replay-stage__score-value relative text-lg font-extrabold tabular-nums" :class="scoreClass(score)">
        {{ score == null ? '—' : score }}
      </b>
    </div>

    <div v-if="empty" class="replay-stage__empty absolute inset-0 grid place-items-center text-center px-6">
      <p v-if="emptyState === 'loading'" class="text-[13px] text-slate-400">запрашиваю запись с сервера…</p>
      <p v-else-if="emptyState === 'error'" class="text-[13px] text-amber-300">
        сервер не отдал запись: {{ emptyError }}
      </p>
      <p v-else class="text-[13px] text-slate-400">
        записи нет ни в памяти сессии, ни на сервере —<br>
        значит повтор не сохранялся (галочка «сохранять повторы на сервере»)
      </p>
    </div>
  </div>`,
});
