/* Повтор упражнения: вместо окна камеры — закольцованная анимация скелета
   (движение точек, не видео) вместе с оценкой повтора и эталонными позами.

   Скелет раскрашен по близости к эталону: зелёные точки и линии — совпадают
   с нужной позой, жёлтые — расходятся заметно, красные — сильно, синие — те
   точки, которых в эталоне нет (лицо, кисти, носки стоп) и которые поэтому
   не оцениваются.

   Кадры пишет exercise store: пока повтор выполняется, скелет сохраняется ~10 раз
   в секунду вместе с временем от начала повтора, целевой позой и точностью кадра.
   Записи живут в памяти сессии — после перезагрузки страницы их нет.

   Управление: клик по картинке — пауза/продолжить, клик по таймлайну — перемотка.
   Таймлайн разбит на позы: свой сегмент на каждую, цвет — качество выполнения,
   серым остаётся то, что позой не было. */
import { computed, defineComponent, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { api } from '../api.js';
import { bodyFrame, drawReferenceSilhouette, figureToSvg, pointsToLandmarks } from '../draw.js';
import { accuracyFill, accuracyStyle, meanAccuracy, repScoreFromFrames } from '../accuracy.js';
import { useExerciseStore } from '../stores/exercise.js';
import { useTrainingStore } from '../stores/training.js';
import { useRoute } from 'vue-router';

// связи скелета MediaPipe — чтобы точки читались как фигура, а не как облако
const LINKS = [
  [11, 12], [11, 13], [13, 15], [12, 14], [14, 16],
  [11, 23], [12, 24], [23, 24],
  [23, 25], [25, 27], [24, 26], [26, 28],
  [27, 31], [28, 32],
  [0, 11], [0, 12],
];
const BIG_JOINTS = new Set([0, 11, 12, 23, 24, 25, 26, 27, 28]);

/* Цвета — из accuracy.js: те же пороги, что у списка и кольца на видео. */
const scoreClass = (value) => accuracyStyle(value, 'text');
const scoreStroke = (value) => accuracyStyle(value, 'stroke');

/* ─── близость к эталону: цвет точек и линий скелета ─────────────────────────
   Эталон — тот же силуэт, что рисуется белым: 13 точек из figures.json. Порядок
   как в server.py (`voice.JOINTS`): голова, плечи, локти, запястья, таз, колени,
   стопы; вот их номера в MediaPipe. Остальные точки (лицо, кисти, носки) в
   сравнении не участвуют и остаются синими — их у эталона просто нет.

   Сравниваем **направления отрезков**, а не позиции: у иллюстраций из
   figures.json свои пропорции, поэтому запястья и стопы человека расходятся
   с эталоном на 0.5–0.7 торса даже в идеально взятой позе (замерено на
   записях повторов), а направления совпадают в пределах 10–20°. Позицией
   сравниваем только голову: в эталоне это точка над плечами, и она точная. */
export const TARGET_LANDMARKS = [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28];
/* Отрезки, у которых есть пара в эталоне: [точка A, точка B, A в эталоне, B в эталоне].
   Торс, руки и ноги целиком — включая бока торса (плечо→бедро); рёбра 27–31 и
   28–32 (стопа→носок) в эталоне не описаны, поэтому остаются синими. */
const SCORED_LINKS = [
  [11, 13, 1, 3], [13, 15, 3, 5], [12, 14, 2, 4], [14, 16, 4, 6],
  [23, 25, 7, 9], [25, 27, 9, 11], [24, 26, 8, 10], [26, 28, 10, 12],
  [11, 12, 1, 2], [23, 24, 7, 8],
  [11, 23, 1, 7], [12, 24, 2, 8],
];
const CLOSE_DEG = 20;      // «близко»: направление разошлось не больше 20°
const MID_DEG = 45;        // «средне»: до 45°, дальше — красный
const HEAD_CLOSE = 0.2;    // голова: промах в долях торса (порог озвучки — 0.18)
const HEAD_MID = 0.45;
const LEVEL = {
  close: { canvas: '#34d399', rank: 0 },
  mid: { canvas: '#fbbf24', rank: 1 },
  far: { canvas: '#f87171', rank: 2 },
  /* не учитывается: точки, которых нет в эталоне (лицо, кисти, носки стоп) */
  idle: { canvas: 'rgba(125, 211, 252, 0.55)', rank: -1 },
};

/** Угол между двумя направлениями в градусах (0…180, без учёта знака). */
export function angleDeg(a1, a2) {
  const d = Math.abs(a1 - a2) % (Math.PI * 2);
  return ((d > Math.PI ? Math.PI * 2 - d : d) * 180) / Math.PI;
}

/** Уровень по расхождению направления отрезка с эталоном. */
export function linkLevel(deg) {
  if (deg <= CLOSE_DEG) return 'close';
  return deg <= MID_DEG ? 'mid' : 'far';
}

/** Уровень по промаху головы (доли торса). */
export function headLevel(offset) {
  if (offset <= HEAD_CLOSE) return 'close';
  return offset <= HEAD_MID ? 'mid' : 'far';
}

/**
 * Уровни близости кадра к эталону: `Map` по точкам и по отрезкам.
 *
 * Точки и отрезки, которых нет в эталоне, в карты не попадают — при отрисовке
 * они берут уровень `idle` (синий). Голова оценивается позицией, остальное —
 * направлением отрезка; у точки берётся худший из её отрезков.
 */
export function poseLevels(frame, landmarks, w, h) {
  const joints = new Map();
  const links = new Map();
  const target = frame && frame.target;
  if (!target || target.length < 13 || !landmarks) return { joints, links };
  const bf = bodyFrame(landmarks, w, h);
  if (!bf || !(bf.scale > 1)) return { joints, links };

  const P = (i) => [landmarks[i][0] * w, landmarks[i][1] * h];
  const T = (j) => bf.toCanvas(target[j]);
  const worse = (a, b) => (LEVEL[a].rank >= LEVEL[b].rank ? a : b);
  const heading = (a, b) => Math.atan2(b[1] - a[1], b[0] - a[0]);

  for (const [la, lb, ta, tb] of SCORED_LINKS) {
    const level = linkLevel(angleDeg(heading(P(la), P(lb)), heading(T(ta), T(tb))));
    links.set(`${la}-${lb}`, level);
    joints.set(la, worse(joints.get(la) || 'close', level));
    joints.set(lb, worse(joints.get(lb) || 'close', level));
  }
  // голова: в эталоне это точка над плечами, поэтому сравниваем позицией
  const head = Math.hypot(P(0)[0] - T(0)[0], P(0)[1] - T(0)[1]) / bf.scale;
  joints.set(0, headLevel(head));
  links.set('0-11', joints.get(0));
  links.set('0-12', joints.get(0));
  return { joints, links };
}

/** Цвет для рисования на холсте: уровень → строка для ctx. */
const canvasColour = (level) => (LEVEL[level] || LEVEL.idle).canvas;

/**
 * Разбить кадры повтора на сегменты поз.
 *
 * Подряд идущие кадры с одинаковым `step` — один сегмент, его качество — средняя
 * точность кадров внутри. Кадры без позы (`step` нет) дают серый сегмент: это
 * и есть «остальное» на таймлайне.
 */
export function buildSegments(frames, poseNames = []) {
  const list = frames || [];
  if (!list.length) return [];
  const out = [];
  let current = null;
  for (const frame of list) {
    // сегмент — только время, когда человек реально держал позу; всё остальное
    // (стоит между позами, переходит, ещё не вошёл) остаётся серым
    const holding = frame.holding !== false;
    const step = holding && typeof frame.step === 'number' ? frame.step : null;
    if (!current || current.step !== step) {
      current = {
        key: out.length,
        step,
        name: step == null ? 'без позы' : poseNames[step] || `поза ${step + 1}`,
        from: frame.t,
        to: frame.t,
        sum: 0,
        count: 0,
      };
      out.push(current);
    }
    current.to = frame.t;
    if (typeof frame.alignment === 'number') {
      current.sum += frame.alignment;
      current.count += 1;
    }
  }
  return out.map((segment) => ({
    key: segment.key,
    step: segment.step,
    name: segment.name,
    from: segment.from,
    to: segment.to,
    durationMs: Math.max(1, segment.to - segment.from),
    quality: meanAccuracy(segment.sum, segment.count),
  }));
}

export default defineComponent({
  name: 'ReplayPanel',
  props: {
    /** uuid упражнения из адреса (?replay=<uuid>) */
    uuid: { type: String, default: '' },
    /** номер повтора из адреса (?rep=<n>), с единицы */
    repNumber: { type: Number, default: 1 },
  },
  setup(props) {
    const router = useRouter();
    const route = useRoute();
    const exercise = useExerciseStore();
    const training = useTrainingStore();

    const canvas = ref(null);
    const figures = ref(null);
    const frameIndex = ref(0);
    const position = ref(0);        // мс от первого кадра записи
    const playing = ref(true);

    onMounted(async () => {
      try {
        figures.value = (await api.figures()).figures;
      } catch {
        figures.value = null;
      }
    });

    /** Индекс повтора: в адресе он с единицы, в записях — с нуля. */
    const index = computed(() => Math.max(0, (props.repNumber || 1) - 1));
    const spec = computed(() => (props.uuid ? exercise.byUuid(props.uuid) : null));
    const record = computed(() => {
      const id = spec.value?.id;
      return id ? exercise.replays[id] || null : null;
    });
    const localRep = computed(() => record.value?.reps[index.value] || null);
    /** Запись с сервера — если локальной нет (страницу перезагрузили или другая сессия). */
    const remoteRep = ref(null);
    const remoteState = ref('idle');    // idle | loading | done | empty | error
    const remoteError = ref('');
    const rep = computed(() => localRep.value || remoteRep.value);
    const frames = computed(() => rep.value?.frames || []);

    /** Локальной записи нет — спрашиваем сервер (если повторы туда сохранялись). */
    async function loadRemote() {
      if (localRep.value || !spec.value || remoteState.value === 'loading') return;
      remoteState.value = 'loading';
      try {
        // тот же контекст, что писал exercise store: план + пункт, иначе free|<id>
        const q = route.query;
        const source = q.training
          ? `${q.training}|${Number(q.item) || 0}`
          : `free|${spec.value.id}`;
        const data = await api.loadReplay({
          exerciseId: props.uuid,
          trainingId: training.trainingId,
          source,
          rep: index.value + 1,
        });
        const hasFrames = Boolean(data && Array.isArray(data.frames) && data.frames.length);
        remoteRep.value = hasFrames
          ? { at: data.created_at, durationMs: data.duration_ms, frames: data.frames, aspect: data.aspect }
          : null;
        remoteState.value = hasFrames ? 'done' : 'empty';
      } catch (err) {
        remoteError.value = err.message || 'ошибка';
        // 404 — записи на сервере нет, остальное — сервер не ответил
        remoteState.value = /404/.test(remoteError.value) ? 'empty' : 'error';
      }
    }

    // каталог и uuid могут появиться позже, чем смонтировалось окно (deep link + reload),
    // поэтому пробуем ещё раз, когда появляется упражнение или меняется номер повтора
    watch([() => props.uuid, () => props.repNumber, () => spec.value], () => { loadRemote(); },
      { immediate: true });
    const startT = computed(() => (frames.value.length ? frames.value[0].t : 0));
    const duration = computed(() => {
      const list = frames.value;
      if (list.length < 2) return 0;
      return Math.max(1, list[list.length - 1].t - startT.value);
    });

    const poseNames = computed(() => (spec.value?.poses || []).map((pose) => pose.name));

    /** Сегменты таймлайна: по одному на позу, цвет — качество выполнения. */
    const segments = computed(() => buildSegments(frames.value, poseNames.value));

    const frame = computed(() => frames.value[frameIndex.value] || frames.value[0] || null);
    const framePose = computed(() => {
      const step = frame.value?.step;
      if (!frame.value?.holding || typeof step !== 'number') return null;
      return { index: step, name: poseNames.value[step] || `поза ${step + 1}` };
    });
    const frameAccuracy = computed(() => (
      typeof frame.value?.alignment === 'number' ? frame.value.alignment : null
    ));

    /**
     * Оценка повтора целиком — по самой записи: среднее по позам, и только по кадрам,
     * где человек позу держал (`repScoreFromFrames`).
     *
     * Так кольцо совпадает с тем, что видно на таймлайне: зелёные сегменты — удержание,
     * они и дают оценку, а серые (переходы, подходы, возврат) в неё не входят. Раньше
     * здесь усреднялись **все** кадры записи, и повтор, где все позы взяты, показывал
     * 21–28%: из 40 кадров 34 были переходами с точностью 0.
     *
     * Если кадров удержания в записи нет (старый формат или человек ни разу не вошёл
     * в позу) — берём оценку из стора, ту же, что красит сегмент в списке.
     */
    const score = computed(() => {
      const fromFrames = repScoreFromFrames(frames.value);
      if (fromFrames != null) return fromFrames;
      const id = spec.value?.id;
      if (!id) return null;
      const row = training.trackedExercises.find((r) => r.exerciseId === id);
      const value = row?.repScores?.[index.value];
      return typeof value === 'number' ? value : null;
    });

    const durationLabel = computed(() => (
      duration.value ? `${(duration.value / 1000).toFixed(1)} с` : ''
    ));

    /**
     * Сколько времени из записи человек реально держал позы, а сколько ушло на
     * подходы, возвраты и переходы. Оценка считается только по позам, поэтому
     * без этой подписи кольцо «100%» рядом с почти полностью серым таймлайном
     * выглядит странно: серое — это не техника, это время.
     */
    const poseTimeMs = computed(() => segments.value
      .filter((segment) => segment.step != null)
      .reduce((sum, segment) => sum + segment.durationMs, 0));

    const inPoseLabel = computed(() => {
      if (!duration.value || !poseTimeMs.value) return '';
      const share = Math.round((poseTimeMs.value / duration.value) * 100);
      return `${(poseTimeMs.value / 1000).toFixed(1)} с из ${durationLabel.value} (${share}%)`;
    });
    const positionLabel = computed(() => `${(position.value / 1000).toFixed(1)} с`);
    const playheadLeft = computed(() => {
      if (!duration.value) return '0%';
      return `${(position.value / duration.value) * 100}%`;
    });

    /** Эталонные позы упражнения — те же человечки, что в плитках. */
    const poses = computed(() => (spec.value?.poses || []).map((pose) => ({
      name: pose.name,
      svg: figureToSvg(figures.value?.[pose.figure]),
    })));

    const repLabel = computed(() => `повтор ${index.value + 1}`);

    /** Кадр по времени от начала записи. */
    function indexAt(ms) {
      const list = frames.value;
      if (!list.length) return 0;
      const target = startT.value + ms;
      let index = 0;
      for (let i = 0; i < list.length; i += 1) {
        if (list[i].t <= target) index = i;
        else break;
      }
      return index;
    }

    /** Перемотка кликом по таймлайну. */
    function seek(event) {
      if (!duration.value) return;
      const rect = event.currentTarget.getBoundingClientRect();
      const fraction = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
      position.value = fraction * duration.value;
      frameIndex.value = indexAt(position.value);
    }

    /** Пауза / продолжить — клик по картинке. */
    function togglePlay() {
      playing.value = !playing.value;
    }

    // --- отрисовка и ход времени ---
    let raf = 0;
    let last = 0;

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

      const list = frames.value;
      if (!list.length) return;

      const current = list[frameIndex.value] || list[0];
      const points = current.points || [];
      // кадр писался в пропорциях камеры — вписываем его в холст с полями
      const aspect = record.value?.aspect || remoteRep.value?.aspect || 4 / 3;
      let dw = w;
      let dh = w / aspect;
      if (dh > h) {
        dh = h;
        dw = h * aspect;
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
      for (const [a, b] of LINKS) {
        const level = levels.links.get(`${a}-${b}`);
        const [ax, ay] = P(a);
        const [bx, by] = P(b);
        ctx.strokeStyle = canvasColour(level);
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
        ctx.fillStyle = canvasColour(level);
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    function tick(now) {
      raf = requestAnimationFrame(tick);
      const dt = last ? Math.min(200, now - last) : 0;
      last = now;
      if (playing.value && duration.value) {
        position.value = (position.value + dt) % duration.value;
        const index = indexAt(position.value);
        if (index !== frameIndex.value) frameIndex.value = index;
      }
      draw();
    }

    onMounted(() => {
      last = 0;
      raf = requestAnimationFrame(tick);
    });
    onBeforeUnmount(() => cancelAnimationFrame(raf));

    /** Закрыть: убираем параметры повтора из адреса, камера возвращается. */
    const close = () => {
      const query = { ...router.currentRoute.value.query };
      delete query.replay;
      delete query.rep;
      router.push({ query });
    };

    return {
      close, canvas, poses, score, repLabel, frameIndex, frames, playing,
      framePose, frameAccuracy, durationLabel, inPoseLabel, positionLabel, playheadLeft,
      remoteState, remoteError,
      segments, togglePlay, seek, accuracyFill, accuracyStyle, scoreClass, scoreStroke,
    };
  },
  template: `
  <div class="replay relative rounded-2xl overflow-hidden border border-slate-700/70 bg-slate-950
              aspect-[4/3] grid grid-rows-[1fr_auto]">

    <!-- клик по картинке — пауза/продолжить -->
    <div class="replay__stage relative cursor-pointer" @click="togglePlay">
      <canvas ref="canvas" class="replay__canvas absolute inset-0 w-full h-full"></canvas>

      <div class="replay__header absolute top-3 left-3 grid gap-1">
        <div class="flex items-center gap-2">
          <span class="replay__badge px-2 py-0.5 rounded-lg bg-slate-900/80 border border-slate-700
                       text-[11px] uppercase tracking-widest font-bold text-sky-300">повтор</span>
          <span class="replay__rep text-[12px] text-slate-300">{{ repLabel }}</span>
          <span v-if="durationLabel" class="replay__duration text-[11px] text-slate-500">· {{ durationLabel }}</span>
          <span v-if="inPoseLabel" class="replay__in-pose text-[11px] text-slate-500"
                title="оценка считается по позам, серое на таймлайне — переходы и возвраты">
            · в позах {{ inPoseLabel }}
          </span>
        </div>
        <!-- v-if идёт первым, v-else — сразу за ним, иначе компилятор ругается -->
        <div v-if="framePose" class="replay__pose-line flex items-center gap-2 text-[11px] text-slate-400">
          <span class="replay__pose px-1.5 py-0.5 rounded bg-slate-900/80 border border-slate-700">
            поза {{ framePose.index + 1 }}: {{ framePose.name }}
          </span>
          <span v-if="frameAccuracy != null" class="replay__accuracy tabular-nums" :class="scoreClass(frameAccuracy)">
            точность {{ frameAccuracy }}
          </span>
        </div>
        <div v-else class="replay__pose-line replay__pose-line--idle text-[11px] text-slate-500">
          вне позы
        </div>
      </div>

      <!-- пауза: значок по центру -->
      <div v-if="!playing" class="replay__paused absolute inset-0 grid place-items-center pointer-events-none">
        <span class="grid place-items-center w-16 h-16 rounded-full bg-slate-950/70
                     border border-slate-600 text-slate-100 text-2xl">▶</span>
      </div>

      <div class="replay__score absolute top-3 right-3 w-16 h-16 grid place-items-center">
        <svg viewBox="0 0 100 100" class="absolute inset-0 w-full h-full -rotate-90">
          <circle cx="50" cy="50" r="42" fill="none" stroke="rgba(255,255,255,.12)" stroke-width="9"/>
          <circle cx="50" cy="50" r="42" fill="none" :stroke="scoreStroke(score)" stroke-width="9"
                  stroke-linecap="round"
                  :stroke-dasharray="264"
                  :stroke-dashoffset="264 - 264 * (accuracyFill(score) / 100)"
                  class="transition-all duration-300"/>
        </svg>
        <b class="replay__score-value relative text-lg font-extrabold tabular-nums" :class="scoreClass(score)">
          {{ score == null ? '—' : score }}
        </b>
      </div>

      <div v-if="!frames.length" class="replay__empty absolute inset-0 grid place-items-center text-center px-6">
        <p v-if="remoteState === 'loading'" class="text-[13px] text-slate-400">запрашиваю запись с сервера…</p>
        <p v-else-if="remoteState === 'error'" class="text-[13px] text-amber-300">
          сервер не отдал запись: {{ remoteError }}
        </p>
        <p v-else class="text-[13px] text-slate-400">
          записи нет ни в памяти сессии, ни на сервере —<br>
          значит повтор не сохранялся (галочка «сохранять повторы на сервере»)
        </p>
      </div>
    </div>

    <!-- низ окна: позы упражнения, таймлайн и кнопка закрыть -->
    <div class="replay__footer p-3 grid gap-2 bg-slate-900/80 border-t border-slate-700/70">
      <div class="flex items-center gap-2">
        <div class="replay__refs flex gap-1.5 flex-1 min-w-0 overflow-x-auto">
          <div v-for="(pose, i) in poses" :key="pose.name"
               class="replay__ref flex items-center gap-1.5 shrink-0 rounded-lg border px-1.5 py-1 transition-colors"
               :class="framePose && framePose.index === i
                 ? 'replay__ref--active border-sky-400 bg-sky-100 ring-2 ring-sky-400/40'
                 : 'border-slate-700 bg-amber-50'">
            <svg viewBox="0 0 100 100" class="replay__ref-figure w-8 h-8" v-html="pose.svg"></svg>
            <span class="replay__ref-name text-[10px] leading-tight text-amber-900/80 max-w-[86px]">{{ pose.name }}</span>
          </div>
        </div>
        <button @click="close"
                class="replay__close shrink-0 px-3 py-1.5 rounded-lg bg-slate-800 border border-slate-600
                       text-slate-200 text-[13px] font-semibold hover:border-slate-400 transition cursor-pointer ">
          Закрыть
        </button>
      </div>

      <!-- таймлайн: сегмент на каждую позу, цвет — качество, серое — не поза -->
      <div v-if="segments.length"
           class="replay__timeline relative h-3 rounded-full bg-slate-800 overflow-hidden cursor-pointer"
           title="клик — перемотка"
           @click="seek">
        <div class="replay__segments absolute inset-0 flex gap-[2px]">
          <div v-for="segment in segments" :key="segment.key"
               class="replay__segment h-full transition-colors"
               :class="segment.step == null ? 'bg-slate-700' : accuracyStyle(segment.quality, 'bar')"
               :style="{ flexGrow: segment.durationMs }"
               :title="segment.step == null
                 ? 'без позы'
                 : segment.name + (segment.quality == null ? '' : ', ' + segment.quality + '%')"></div>
        </div>
        <div class="replay__playhead absolute top-0 bottom-0 w-0.5 bg-white/90 shadow-[0_0_6px_rgba(255,255,255,.8)]"
             :style="{ left: playheadLeft }"></div>
      </div>

      <div v-if="segments.length"
           class="replay__controls flex items-center justify-between text-[11px] text-slate-500">
        <span class="replay__time replay__time--current tabular-nums">{{ positionLabel }}</span>
        <span class="truncate">
          {{ playing ? 'клик по картинке — пауза' : 'пауза · клик по картинке — продолжить' }}
        </span>
        <span class="replay__time replay__time--total tabular-nums">{{ durationLabel }}</span>
      </div>
    </div>
  </div>`,
});
