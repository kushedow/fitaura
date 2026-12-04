/* Exercise store — камера, распознавание, шаги (позы) и подсказки.
   Это «живая» часть приложения: снимает кадры, отправляет на сервер,
   складывает ответ в состояние и раздаёт события звуку и тренировке. */
import { defineStore } from 'pinia';
import { api } from '../api.js';
import {
  holdTone, sayHint, sayNumber, soundPose, soundRep, soundWarn, stopHoldTone, unlockAudio,
} from '../sound.js';
import { replaySource } from '../replays.js';
import { useTrainingStore } from './training.js';
import { useUiStore } from './ui.js';

// Частота отправки кадров берётся из упражнения (infer_fps): асанам хватает 5 к/с,
// берпи и прыжкам нужен максимум — тогда 0 и следующий кадр уходит сразу после ответа.
const FPS_DEFAULT = 12;     // если в спеке частоты нет
const FPS_IDLE = 1;
const IDLE_AFTER_MISSES = 3;
const HOLD_LAST_MS = 600;
const RECORD_INTERVAL_MS = 100;   // пишем скелет ~10 раз в секунду
const MAX_REP_FRAMES = 40;        // кадров на один повтор
const MAX_REP_REPLAYS = 40;       // сколько повторов храним для одного упражнения
const MIN_POSE_MS = 300;          // короче — считаем дребезгом и в журнал не пишем

// Служебные переменные записи: не в state, иначе каждое присваивание дёргало бы реактивность
let recordAt = 0;                 // когда записали предыдущий кадр
let recordAspect = 4 / 3;         // пропорции кадра, в которых писали скелет
let repStartedAt = 0;             // начало текущего повтора (для времени кадров)
let poseRun = null;               // текущий интервал удержания позы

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
    // записи повторов для окна replay: { [exerciseId]: { aspect, reps: [frames…] } }
    // В localStorage не сохраняем — это память сессии, чтобы не раздувать хранилище.
    replays: {},
    replayBuffer: [],       // кадры текущего, ещё не засчитанного повтора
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
     * Номер позы, которую человек держит прямо сейчас, или null.
     *
     * Поза «взята» — это когда условия выполнены и плитка начала закрашиваться:
     * фаза `pose:N`, прогресс текущей позы больше нуля. Поймана (прогресс 1,
     * шаг ушёл вперёд), сорвалась (0) или асану уже приняли (`done`) — не держит.
     *
     * Один признак нужен в трёх местах: тон удержания звучит, пока поза
     * закрашивается; точность копится только по таким кадрам; журнал поз пишет
     * интервалы удержания.
     */
    holdingStep() {
      const seq = this.sequence || {};
      const step = seq.step ?? 0;
      const progress = (seq.progress || [])[step] ?? 0;
      const filling = this.running
        && this.recognized
        && String(this.phase || '').startsWith('pose:')
        && progress > 0;
      return filling ? step : null;
    },

    /**
     * Точность для кольца на видео: пока поза не взята, показывать нечего.
     *
     * Сервер присылает `alignment` каждый кадр, и вне позы он честно 0 — но
     * человек в этот момент просто идёт к следующей позе, а не делает упражнение
     * плохо. Поэтому кольцо показывает число только при удержании, иначе «—».
     */
    liveAccuracy() {
      if (this.holdingStep == null) return null;
      return typeof this.alignment === 'number' ? this.alignment : null;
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
      this.replayBuffer = [];
      this._closePoseRun();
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
      // клик по «Включить камеру» — это и есть жест пользователя: без него Safari
      // молчит и держит AudioContext в suspended, то есть ни тон, ни голос не звучат
      unlockAudio();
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
      this.replayBuffer = [];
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
      const step = this.holdingStep;
      if (step == null) stopHoldTone();
      else holdTone(step);
    },

    /**
     * Запомнить кадр скелета для будущего replay.
     *
     * Пишем не чаще 10 раз в секунду и не больше 40 кадров на повтор: этого хватает,
     * чтобы движение читалось, а память остаётся в разумных пределах (точки
     * округлены до тысячных, только x и y).
     */
    _recordFrame(landmarks, frame) {
      if (!landmarks || landmarks.length < 33 || !this.exerciseId) return;
      const now = performance.now();
      if (now - recordAt < RECORD_INTERVAL_MS) return;
      recordAt = now;
      // повтор начинается с момента, когда человек появился в кадре: до этого
      // кадры не пишем, иначе таймлайн начинался бы «из пустоты»
      if (!this.recognized) {
        this.replayBuffer = [];
        return;
      }
      if (!this.replayBuffer.length) repStartedAt = now;   // начало текущего повтора

      const points = new Array(66);
      for (let i = 0; i < 33; i += 1) {
        points[i * 2] = Math.round(landmarks[i][0] * 1000) / 1000;
        points[i * 2 + 1] = Math.round(landmarks[i][1] * 1000) / 1000;
      }
      const step = this.sequence && typeof this.sequence.step === 'number' ? this.sequence.step : null;
      // эталон для текущей позы — чтобы в повторе рисовать такой же белый силуэт
      const target = this.target && Array.isArray(this.target.joints) ? this.target.joints : null;
      this.replayBuffer.push({
        t: Math.round(now - repStartedAt),              // мс от начала повтора
        step,                                            // какую позу целил счётчик
        holding: this._isHoldingPose(),                  // человек реально в позе, а не между
        alignment: typeof this.alignment === 'number' ? Math.round(this.alignment) : null,
        target,
        points,
      });
      if (this.replayBuffer.length > MAX_REP_FRAMES) this.replayBuffer.shift();
      if (frame && frame.w && frame.h) recordAspect = frame.w / frame.h;
    },

    /**
     * Повтор засчитан: складываем накопленные кадры в запись упражнения.
     * Запись хранит время повтора, его длительность и кадры с позой и точностью.
     */
    saveReplay() {
      if (!this.exerciseId || this.replayBuffer.length < 2) {
        this.replayBuffer = [];
        return;
      }
      const id = this.exerciseId;
      const record = this.replays[id] || { aspect: recordAspect, reps: [] };
      const frames = this.replayBuffer;
      record.reps.push({
        at: new Date().toISOString(),
        durationMs: frames[frames.length - 1].t - frames[0].t,
        frames,
      });
      record.aspect = recordAspect || record.aspect;
      if (record.reps.length > MAX_REP_REPLAYS) {
        record.reps.splice(0, record.reps.length - MAX_REP_REPLAYS);
      }
      const saved = record.reps[record.reps.length - 1];
      this.replays = { ...this.replays, [id]: record };
      this.replayBuffer = [];
      this._sendReplay(id, record.reps.length, saved);
    },

    /**
     * Отправить запись повтора на сервер — только если включена галочка
     * «сохранять на сервере». Не блокирует цикл кадров: ошибка сети не должна
     * останавливать тренировку, поэтому результат уходит в уведомление.
     */
    _sendReplay(exerciseId, repNumber, saved) {
      const ui = useUiStore();
      if (!ui.saveReplays || !saved) return;
      const training = useTrainingStore();
      const spec = this.exercises.find((e) => e.id === exerciseId);
      const payload = {
        exercise_id: spec ? spec.uuid : exerciseId,
        training_id: training.trainingId,
        // стабильный контекст из адреса: план тренировки и номер пункта (или free|<id>)
        source: replaySource(training.run, exerciseId),
        rep: repNumber,
        duration_ms: saved.durationMs || 0,
        aspect: this.replays[exerciseId]?.aspect || 4 / 3,
        frames: saved.frames,
      };
      api.saveReplay(payload).catch((err) => {
        const hint = /404/.test(err.message)
          ? 'сервер не знает /api/replay — он старой версии, перезапустите'
          : err.message;
        ui.toast(`повтор не сохранён на сервере: ${hint}`, 'error', 5000);
      });
    },

    /**
     * Журнал поз: пишем интервал, в котором человек держал позу — от момента,
     * когда плитка начала закрашиваться, до момента, когда сорвался или поза
     * засчиталась. Короткие дёрганья (меньше MIN_POSE_MS) в журнал не попадают.
     */
    /** Человек сейчас в целевой позе: условия выполнены и плитка закрашивается. */
    _isHoldingPose() {
      return this.holdingStep != null;
    },

    /**
     * Отметить засчитанную позу в записи повтора.
     *
     * Запись идёт ~10 раз в секунду, а короткую позу можно пройти между кадрами:
     * «руки в стороны» в подъёме рук держится 200 мс, и в реальных записях не было
     * **ни одного** кадра с `holding: true` для неё — поза пропадала и из таймлайна,
     * и из оценки, хотя счётчик её поймал. Сервер присылает событие «поза поймана»,
     * поэтому отмечаем кадры последнего окна удержания (`sequence.holds[index]`):
     * видно и отрезок на таймлайне, и с какой техникой поза взята.
     *
     * Больше двух кадров не помечаем: если поза держалась долго, они и так уже
     * помечены, а лишние подходы к позе в удержание записывать нельзя.
     */
    _markCaughtPose(index) {
      const buffer = this.replayBuffer;
      if (!buffer.length || typeof index !== 'number') return 0;
      const holds = (this.sequence && this.sequence.holds) || [];
      const holdMs = Number(holds[index]) || RECORD_INTERVAL_MS;
      const last = buffer[buffer.length - 1].t;
      let marked = 0;
      for (let i = buffer.length - 1; i >= 0 && marked < 2; i -= 1) {
        const frame = buffer[i];
        if (frame.step !== index) break;
        if (frame.t < last - holdMs) break;
        if (frame.holding === true) continue;
        frame.holding = true;
        marked += 1;
      }
      return marked;
    },

    _logPoseInterval() {
      const names = (this.sequence && this.sequence.names) || [];
      const step = this.sequence && typeof this.sequence.step === 'number' ? this.sequence.step : 0;
      const holding = this._isHoldingPose();
      const now = performance.now();

      if (holding && (!poseRun || poseRun.step !== step)) {
        this._closePoseRun(now);
        poseRun = { step, name: names[step] || `поза ${step + 1}`, from: new Date().toISOString(), started: now };
        return;
      }
      if (!holding) this._closePoseRun(now);
    },

    /** Закрыть текущий интервал позы: пишем в журнал, если он был не короче порога. */
    _closePoseRun(now = performance.now()) {
      if (!poseRun) return;
      const ms = Math.round(now - poseRun.started);
      const run = poseRun;
      poseRun = null;
      if (ms < MIN_POSE_MS) return;
      const total = ((this.sequence && this.sequence.total) || 0);
      const label = total ? `${run.step + 1}/${total}` : `${run.step + 1}`;
      useTrainingStore().log(
        `поза ${label} «${run.name}» — ${(ms / 1000).toFixed(1)} с`,
        'hold',
        { from: run.from, ms },
      );
    },

    pause() {
      this.paused = true;
      this._closePoseRun();
      stopHoldTone(0.03);
    },

    resume() {
      this.paused = false;
    },

    stopCamera() {
      this.running = false;
      this.paused = false;
      this._closePoseRun();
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

      const wasRecognized = this.recognized;
      this.detected = Boolean(data.detected);
      this.recognized = Boolean(data.recognized);
      // человек появился в кадре — начинаем запись повтора заново
      if (this.recognized && !wasRecognized) {
        this.replayBuffer = [];
        recordAt = 0;
      }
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
      // номер позы, которую человек держит: точность вне позы не считается —
      // это не техника, а переход (см. training.track)
      if (this.recognized) training.track(this.alignment, dt, this.holdingStep);
      if (data.landmarks) this._recordFrame(data.landmarks, data.frame);
      this._logPoseInterval();

      // Тон удержания: звучит, пока поза закрашивается, и у каждой следующей позы
      // выше предыдущей. Поза взята = условия выполнены и плитка начала заполняться.
      this._holdTone();

      for (const ev of data.events || []) {
        if (ev.type === 'rep') {
          if (this.recognized) {
            soundRep();
            sayNumber(ev.n);
          }
          if (training.recordRep(ev.n)) this.saveReplay();
          training.log(`повтор №${ev.n}`, 'rep');
        } else if (ev.type === 'pose') {
          if (this.recognized) soundPose(ev.index);
          // поза засчитана — отмечаем её в записи повтора, даже если ни один
          // записанный кадр не попал в момент совпадения (короткие позы)
          this._markCaughtPose(ev.index);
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
