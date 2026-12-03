/* Exercise store — камера, распознавание, шаги (позы) и подсказки.
   Это «живая» часть приложения: снимает кадры, отправляет на сервер,
   складывает ответ в состояние и раздаёт события звуку и тренировке. */
import { defineStore } from 'pinia';
import { api } from '../api.js';
import {
  holdTone, sayHint, sayNumber, soundPose, soundRep, soundWarn, stopHoldTone,
} from '../sound.js';
import { useTrainingStore } from './training.js';
import { useUiStore } from './ui.js';

// Частота отправки кадров берётся из упражнения (infer_fps): асанам хватает 5 к/с,
// берпи и прыжкам нужен максимум — тогда 0 и следующий кадр уходит сразу после ответа.
const FPS_DEFAULT = 12;     // если в спеке частоты нет
const FPS_IDLE = 1;
const IDLE_AFTER_MISSES = 3;
const HOLD_LAST_MS = 600;

const uid = () => (crypto.randomUUID ? crypto.randomUUID() : `s_${Date.now().toString(36)}`);

// каталог упражнений загружаем один раз на всё приложение
let catalogPromise = null;

export const useExerciseStore = defineStore('exercise', {
  state: () => ({
    // каталог и выбранное упражнение
    exercises: [],
    exerciseId: null,
    health: null,
    loading: true,
    error: '',

    // камера
    running: false,
    paused: false,          // на перерыве кадры не отправляем, поток не рвём
    stream: null,
    video: null,
    t0: 0,
    frames: 0,
    sentAt: [],             // когда ушли кадры: по ним считается фактическая частота
    lastFrameAt: 0,         // когда обработали предыдущий кадр — для времени выполнения
    inferMs: 0,
    mode: '',
    missStreak: 0,
    sessionId: uid(),

    // распознавание
    detected: false,
    recognized: false,
    parts: {},
    required: [],
    body: null,
    metrics: null,
    landmarks: null,
    lastSeenAt: 0,

    // шаги упражнения и подсказки
    sequence: { step: 0, total: 0, caught: [], progress: [], names: [], hints: [], holds: [], status: 'idle' },
    target: null,
    alignment: null,
    reps: 0,
    phase: '',
    warn: null,
    hint: '',
    hintPattern: '',
  }),

  getters: {
    exercise: (s) => s.exercises.find((e) => e.id === s.exerciseId) || null,
    /** Найти упражнение по uuid (так их адресуют файлы тренировок) или по id. */
    byUuid: (s) => (uuid) => s.exercises.find((e) => e.uuid === uuid)
      || s.exercises.find((e) => e.id === uuid) || null,
    isHold() { return this.exercise?.kind === 'static_hold'; },
    live: (s) => s.running,
    /** Целевая частота отправки кадров: 0 — «как можно чаще» (быстрые упражнения). */
    inferFps() {
      const spec = this.exercise?.infer_fps;
      return typeof spec === 'number' ? spec : FPS_DEFAULT;
    },
    /** Фактическая частота за последнюю секунду — видно, догоняем ли цель. */
    fpsNow: (s) => {
      const now = performance.now();
      return (s.sentAt || []).filter((t) => now - t < 1000).length;
    },
    // плитки поз: имя, закрашена ли, прогресс, текущая ли
    poses() {
      const seq = this.sequence || {};
      return (seq.names || []).map((name, i) => ({
        index: i,
        name,
        hint: (seq.hints || [])[i] || '',
        done: Boolean((seq.caught || [])[i]),
        progress: (seq.progress || [])[i] ?? 0,
        active: !(seq.caught || [])[i] && i === seq.step && seq.status !== 'done' && this.running,
      }));
    },
    currentPose() {
      const seq = this.sequence || {};
      if (seq.status === 'done') return 'асана принята';
      return (seq.names || [])[seq.step] || '—';
    },
    currentHint() {
      const seq = this.sequence || {};
      return (seq.hints || [])[seq.step] || '';
    },
    // состояние для рамки по краям: 0…1 по каждой стороне
    frameLevels() {
      const b = this.body;
      const level = (v) => {
        if (typeof v !== 'number' || !isFinite(v)) return 'off';
        if (v >= 0.7) return 'high';
        if (v >= 0.5) return 'mid';
        if (v >= 0.3) return 'low';
        return 'bad';
      };
      if (!this.running) return { top: 'off', bottom: 'off', left: 'off', right: 'off' };
      if (!b) return { top: 'bad', bottom: 'bad', left: 'bad', right: 'bad' };
      // зеркало включено всегда: левая рука человека слева на экране
      return {
        top: level(b.head),
        bottom: level(b.legs),
        left: level(b.arm_l),
        right: level(b.arm_r),
      };
    },
    requiredLabels() {
      const labels = {
        head: 'голова', knees: 'колени', knee: 'колено', arm: 'рука',
        arms: 'руки', hips: 'таз', ankles: 'стопы',
      };
      return (this.required || []).map((p) => labels[p] || p);
    },
    /**
     * Показывать ли силуэт эталонной позы.
     *
     * Только когда видно голову, колени и руки: без них сравнивать нечего, а
     * полупрозрачное тело поверх непонятного кадра только мешает.
     */
    silhouetteVisible() {
      const p = this.parts || {};
      const arms = p.arms || p.arm;
      return Boolean(this.running && p.head && p.knees && arms);
    },

    /**
     * Номер позы, для которой сейчас должен звучать тон удержания, или null.
     *
     * Поза «взята» — это когда условия выполнены и плитка начала закрашиваться:
     * фаза `pose:N`, прогресс текущей позы больше нуля. Поймана (прогресс 1,
     * шаг ушёл вперёд), сорвалась (0) или асану уже приняли (`done`) — тишина.
     */
    holdToneStep() {
      const seq = this.sequence || {};
      const step = seq.step ?? 0;
      const progress = (seq.progress || [])[step] ?? 0;
      const filling = this.running
        && this.recognized
        && String(this.phase || '').startsWith('pose:')
        && progress > 0;
      return filling ? step : null;
    },
    // точки видны не дольше HOLD_LAST_MS после последнего кадра
    freshLandmarks() {
      if (!this.landmarks) return null;
      return performance.now() - this.lastSeenAt <= HOLD_LAST_MS ? this.landmarks : null;
    },
  },

  actions: {
    /** Каталог упражнений и здоровье сервера — один запрос на всё приложение. */
    ensureCatalog() {
      if (!catalogPromise) {
        catalogPromise = (async () => {
          try {
            const [health, data] = await Promise.all([api.health(), api.exercises()]);
            this.health = health;
            this.exercises = data.exercises || [];
          } catch (err) {
            this.error = `сервер недоступен: ${err.message}`;
            catalogPromise = null;      // дадим шанс повторить позже
          } finally {
            this.loading = false;
          }
        })();
      }
      return catalogPromise;
    },

    async init() {
      await this.ensureCatalog();
    },

    /** force — пересобрать сессию, даже если упражнение не изменилось
        (в тренировке одно и то же упражнение встречается несколько раз). */
    select(id, force = false) {
      if (this.exerciseId === id && !force) return;
      this.exerciseId = id;
      const ex = this.exercises.find((e) => e.id === id);
      if (ex) useTrainingStore().selectExercise(ex);
      this.resetCounter();
    },

    /** Выбрать упражнение по uuid — так на него ссылаются файлы тренировок. */
    selectByUuid(uuid, force = false) {
      const ex = this.byUuid(uuid);
      if (!ex) {
        useUiStore().toast(`упражнение ${uuid} не найдено в каталоге`, 'error');
        return null;
      }
      this.select(ex.id, force);
      return ex;
    },

    attachVideo(el) {
      this.video = el;
    },

    async resetCounter() {
      this.reps = 0;
      this.sequence = { step: 0, total: 0, caught: [], progress: [], names: [], hints: [], holds: [], status: 'idle' };
      this.alignment = null;
      this.hint = '';
      if (!this.exerciseId) return;
      try {
        await api.reset(this.sessionId, this.exerciseId);
      } catch { /* сервер мог не ответить — не критично */ }
    },

    // ---------- камера ----------
    async startCamera() {
      if (this.running) return;
      const ui = useUiStore();
      try {
        this.stream = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 960 }, height: { ideal: 720 }, facingMode: 'user' },
          audio: false,
        });
      } catch (err) {
        this.error = err.name === 'NotAllowedError'
          ? 'доступ к камере запрещён — разрешите его в браузере'
          : `камера недоступна: ${err.message}`;
        ui.toast(this.error, 'error');
        return;
      }
      if (this.video) {
        this.video.srcObject = this.stream;
        await this.video.play().catch(() => {});
      }
      this.error = '';
      this.running = true;
      this.frames = 0;
      this.lastFrameAt = 0;
      this.missStreak = 0;
      this.t0 = performance.now();
      ui.toast('камера включена', 'ok');
      this._loop();
    },

    /** Какую частоту держим сейчас: в экономном режиме — 1 к/с. */
    currentFps() {
      if (this.missStreak >= IDLE_AFTER_MISSES) return FPS_IDLE;
      return this.inferFps;
    },

    /** Тон удержания: включаем, пока плитка текущей позы закрашивается. */
    _holdTone() {
      const step = this.holdToneStep;
      if (step == null) stopHoldTone();
      else holdTone(step);
    },

    pause() {
      this.paused = true;
      stopHoldTone(0.03);
    },

    resume() {
      this.paused = false;
    },

    stopCamera() {
      this.running = false;
      this.paused = false;
      stopHoldTone(0.03);
      this.lastFrameAt = 0;
      clearTimeout(this._timer);
      if (this.stream) {
        for (const track of this.stream.getTracks()) track.stop();
        this.stream = null;
      }
      if (this.video) this.video.srcObject = null;
      this.landmarks = null;
      this.body = null;
      this.detected = false;
      this.recognized = false;
    },

    _capture() {
      const maxDim = 640;
      const scale = Math.min(1, maxDim / Math.max(this.video.videoWidth, this.video.videoHeight));
      const w = Math.round(this.video.videoWidth * scale);
      const h = Math.round(this.video.videoHeight * scale);
      if (!this._canvas) {
        this._canvas = document.createElement('canvas');
        this._ctx = this._canvas.getContext('2d');
      }
      if (this._canvas.width !== w || this._canvas.height !== h) {
        this._canvas.width = w;
        this._canvas.height = h;
      }
      this._ctx.drawImage(this.video, 0, 0, w, h);
      return this._canvas.toDataURL('image/jpeg', 0.7);
    },

    async _loop() {
      if (!this.running) return;
      // пауза (перерыв в тренировке): поток камеры жив, кадры не уходят
      if (this.paused) {
        this._timer = setTimeout(() => this._loop(), 250);
        return;
      }
      const started = performance.now();
      const ui = useUiStore();
      try {
        const image = this._capture();
        const data = await api.frame({
          session_id: this.sessionId,
          exercise_id: this.exerciseId,
          image,
          t: Math.round(started - this.t0),
          view_override: 'auto',        // ракурс всегда определяется автоматически
        });
        this.frames += 1;
        this.sentAt.push(performance.now());
        if (this.sentAt.length > 60) this.sentAt.splice(0, this.sentAt.length - 60);
        this._apply(data);
      } catch (err) {
        this.error = `ошибка обработки: ${err.message}`;
        ui.toast(this.error, 'error');
        this.stopCamera();
        return;
      }
      if (!this.running) return;
      // экономим: пока человека нет — один кадр в секунду
      const fps = this.currentFps();
      const elapsed = performance.now() - started;
      // fps = 0 — без паузы: следующий кадр сразу после ответа сервера
      this._timer = setTimeout(() => this._loop(), fps > 0 ? Math.max(0, 1000 / fps - elapsed) : 0);
    },

    _apply(data) {
      const ui = useUiStore();
      const training = useTrainingStore();

      this.detected = Boolean(data.detected);
      this.recognized = Boolean(data.recognized);
      this.missStreak = this.recognized ? 0 : this.missStreak + 1;
      this.parts = data.parts || {};
      this.required = data.required || this.required;
      this.body = data.body || null;
      this.metrics = data.metrics || null;
      this.inferMs = data.infer_ms || this.inferMs;
      this.mode = data.mode || this.mode;

      if (data.landmarks) {
        this.landmarks = data.landmarks;
        this.lastSeenAt = performance.now();
      }

      const st = data.state || {};
      if (st.sequence) this.sequence = st.sequence;
      if ('alignment' in st) this.alignment = st.alignment;
      if (st.target) this.target = st.target;
      if (st.phase) this.phase = st.phase;
      this.warn = st.warn || null;
      if (typeof st.reps === 'number') this.reps = st.reps;

      // Время выполнения и доля точности: копим только пока тело распознано —
      // иначе пауза «в кадре никого» накручивала бы упражнению лишние минуты.
      // Поток кадров идёт подряд, поэтому разница времён и есть время под телом.
      const nowMs = performance.now();
      const dt = this.lastFrameAt ? nowMs - this.lastFrameAt : 0;
      this.lastFrameAt = nowMs;
      if (this.recognized) training.track(this.alignment, dt);

      // Тон удержания: звучит, пока поза закрашивается, и у каждой следующей позы
      // выше предыдущей. Поза взята = условия выполнены и плитка начала заполняться.
      this._holdTone();

      for (const ev of data.events || []) {
        if (ev.type === 'rep') {
          if (this.recognized) {
            soundRep();
            sayNumber(ev.n);
          }
          training.recordRep(ev.n);
          training.log(`повтор №${ev.n}`, 'rep');
        } else if (ev.type === 'pose') {
          if (this.recognized) soundPose(ev.index);
          training.log(`поза ${ev.index + 1}/${ev.of}: ${ev.name}`, 'pose');
        } else if (ev.type === 'hint') {
          this.hint = ev.msg;
          this.hintPattern = ev.pattern || '';
          if (this.recognized) {
            sayHint(ev.msg);
            ui.showHint(ev.msg);
          }
          training.log(`голос: ${ev.msg}`, 'hint');
        } else if (ev.type === 'warn') {
          if (this.recognized) soundWarn();
          training.log(`подсказка: ${ev.msg}`, 'warn');
        }
      }

      // удержание для статики: держим таймер в тренировке
      if (this.isHold) {
        const progress = (this.sequence.progress || [])[this.sequence.step] || 0;
        const target = (this.sequence.holds || [])[this.sequence.step] || 0;
        training.recordHold(Math.round(progress * target));
      }
    },
  },
});
