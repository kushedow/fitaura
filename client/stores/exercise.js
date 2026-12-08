/* Exercise store — камера, распознавание, шаги (позы) и подсказки.
   Это «живая» часть приложения: снимает кадры, отправляет на сервер,
   складывает ответ в состояние и раздаёт события звуку и тренировке. */
import { defineStore } from 'pinia';
import {
  holdTone, sayHint, sayNumber, soundPose, soundRep, soundWarn, stopHint, stopHoldTone,
  unlockAudio,
} from '../sound.js';
import { useTrainingStore } from './training.js';
import * as localDb from '../db.js';
import { EXERCISES } from '../exercises-catalog.js';
import { FigureBook } from '../engine/figures.js';
import { FrameProcessor } from '../engine/pipeline.js';
import { armsCrossed, CROSSED_HOLD_MS } from '../engine/gestures.js';
import { ensureFigures, figures } from '../figures.js';
import { createLivePose, delegate } from '../pose-live.js';
import { reportError } from '../diagnostics.js';
import { useCameraStore } from './camera.js';
import { useUiStore } from './ui.js';
import { useSettingsStore } from './settings.js';

/* Как часто повторять голосом «встаньте боком / лицом / чтобы вас было видно»: этого
   хватает, чтобы человек услышал подсказку, но она не превращается в заевшую пластинку. */
const WARN_REPEAT_MS = 6000;

// Частота отправки кадров берётся из упражнения (infer_fps): асанам хватает 5 к/с,
// берпи и прыжкам нужен максимум — тогда 0 и следующий кадр уходит сразу после ответа.
/* Один детектор на страницу: создаётся при первом запуске камеры и живёт дальше
   (модель общая с указателем рукой — см. pose-live.js). */
let livePose = null;
let livePosePromise = null;

/* Локальный счёт: порт серверного обработчика кадров (`engine/pipeline.js`) — метрики,
   сглаживание, ракурс, счётчик повторов и подсказки считаются в браузере. Нужен, когда
   сервер не настроен в настройках: тогда приложение работает само. */
let localEngine = null;

/** Каталог упражнений в виде словаря: движку нужен доступ по id. */
function catalogById() {
  return Object.fromEntries(EXERCISES.map((spec) => [spec.id, spec]));
}

/** Собрать локальный движок (один раз на страницу). */
async function ensureLocalEngine() {
  if (localEngine) return localEngine;
  await ensureFigures();                       // эталонные позы нужны счётчику
  localEngine = new FrameProcessor({
    exercises: catalogById(),
    book: new FigureBook({ figures: figures.value || {} }),
    // журнал кадров пишем в базу браузера: сервера может не быть вовсе
    db: { addShot: (shot) => localDb.addShot(shot).catch(() => {}) },
  });
  return localEngine;
}

/** Переключить локальный движок на упражнение: счётчик и сглаживание начинаются заново. */
/**
 * Переключить локальный счётчик на упражнение.
 *
 * `force` — тот же пункт начинается заново: в лесенках одно и то же движение идёт
 * ступенями через перерывы («Отжимания лесенкой», «Бёрпи лесенкой»). Движок по имени
 * упражнения сам себя не перезапускает (`setExercise` сравнивает id), поэтому без
 * `reset()` счётчик прошлой ступени переезжал в следующую: на плашке сразу стояли её
 * повторы, а первая поза была уже закрашена.
 */
function syncLocalEngine(exerciseId, force = false) {
  if (!localEngine || !exerciseId) return;
  const spec = EXERCISES.find((e) => e.id === exerciseId);
  localEngine.setExercise(exerciseId, { exerciseUuid: spec ? spec.uuid : null });
  if (force) localEngine.reset();
}

const FPS_DEFAULT = 12;     // если в спеке частоты нет
const FPS_IDLE = 1;
const FPS_PAUSED = 20;      // пауза: скелет нужен указателю рукой, поэтому чаще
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
    loading: true,
    error: '',

    // камера
    running: false,
    paused: false,          // на перерыве кадры не отправляем, поток не рвём
    stream: null,
    video: null,
    t0: 0,
    frames: 0,
    preparing: false,      // модель распознавания поднимается
    local: false,          // счёт идёт в браузере: сервер не настроен
    detectError: '',       // что говорит браузерное распознавание (пусто — всё хорошо)
    sentAt: [],             // когда ушли кадры: по ним считается фактическая частота
    /* Сколько миллисекунд занимает кадр по частям: распознавание модели и наш движок
       (метрики, позы, счёт, запись). Скользящее среднее — по нему видно, где потолок. */
    timing: { detect: 0, engine: 0, apply: 0 },
    delegate: '',           // 'GPU' или 'CPU' — на чём считает модель
    // записи повторов для окна replay: { [exerciseId]: { aspect, reps: [frames…] } }
    // В localStorage не сохраняем — это память сессии, чтобы не раздувать хранилище.
    replays: {},
    replayBuffer: [],       // кадры текущего, ещё не засчитанного повтора
    lastFrameAt: 0,         // когда обработали предыдущий кадр — для времени выполнения
    inferMs: 0,
    mode: '',
    missStreak: 0,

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
    /* Жест рукой: 'crossed-arms' — руки скрещены дольше CROSSED_HOLD_MS, упражнение
       остановлено. Экран видит флаг и включает режим управления указателем. */
    gesture: '',
    crossedSince: 0,
    crossedFired: false,
    /* Когда последний раз голосом сказали, что не так с кадром: предупреждение
       приходит на каждом кадре, а говорить его 20 раз в секунду нельзя. */
    warnSaidCode: '',
    warnSaidAt: 0,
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
    /* Потолок частоты для текущего режима: это второе число в плашке «X/Y».
       Считаем именно потолок режима, а не «желаемую» частоту из файла: в паузе это 20,
       пока человека не видно — 1, а при `infer_fps: 0` («как можно чаще») потолок задаёт
       сама камера, потому что лишних кадров взять негде. */
    fpsLimit() {
      if (this.paused) return FPS_PAUSED;
      if (this.missStreak >= IDLE_AFTER_MISSES) return FPS_IDLE;
      const target = this.inferFps;
      if (target > 0) return target;
      const camera = useCameraStore();
      return camera.fps || 30;
    },
    /** Фактическая частота за последнюю секунду — видно, догоняем ли цель. */
    fpsNow: (s) => {
      const now = performance.now();
      return (s.sentAt || []).filter((t) => now - t < 1000).length;
    },
    /* Плитки поз: имя, закрашена ли, прогресс, текущая ли.

       Пока не пришёл ни один кадр (стоим на паузе «Начать»), позы берём из спеки
       упражнения: плитки с человечками нужны сразу, а не после первой секунды счёта.
       Как только движок прислал последовательность, имена и прогресс идут от неё. */
    poses() {
      const seq = this.sequence || {};
      const spec = this.exercise?.poses || [];
      const names = (seq.names && seq.names.length)
        ? seq.names
        : spec.map((pose, i) => pose.name || `поза ${i + 1}`);
      return names.map((name, i) => ({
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
    /* Что поправить в кадре прямо сейчас: «встаньте боком», «встаньте лицом»,
       «встаньте, чтобы вас было видно». Важнее подсказки по технике: пока ракурс или
       видимость не в порядке, упражнение не считается вовсе. На экране — подробный
       текст (`msg`: чего именно не видно), голосом — короткая фраза (`say`). */
    frameHint() {
      const w = this.warn;
      if (!w || !this.running) return '';
      return w.msg || w.say || '';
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
      /* Съёмка сбоку: дальняя рука закрыта корпусом, и её «не видно» — это норма, а не
         ошибка. Поэтому обе боковые стороны красим по одной, передней руке (`arm` —
         лучшая из пары). Иначе весь бок красен всегда, и рамка врёт про технику.
         У фронтальных упражнений наоборот: каждая сторона за свою руку, и красный бок
         означает «повернитесь к камере лицом». */
      const sideView = this.exercise?.view === 'side';
      const front = typeof b.arm === 'number' ? b.arm : Math.max(b.arm_l || 0, b.arm_r || 0);
      // зеркало включено всегда: левая рука человека слева на экране
      return {
        top: level(b.head),
        bottom: level(b.legs),
        left: level(sideView ? front : b.arm_l),
        right: level(sideView ? front : b.arm_r),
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
    /** Точки видны не дольше HOLD_LAST_MS после последнего кадра. */
    freshLandmarks() {
      if (!this.landmarks) return null;
      return performance.now() - this.lastSeenAt <= HOLD_LAST_MS ? this.landmarks : null;
    },
  },

  actions: {
    /**
     * Каталог упражнений — из клиента, без сети.
     *
     * Спеки лежат в `exercises-catalog.js` (генерируется из `exercises/*.json`):
     * пороги, позы и веса мышц нужны всегда. Сервера в счёте нет вовсе: ни один кадр
     * никуда не уходит, всё считается в браузере (`engine/`).
     */
    ensureCatalog() {
      if (!catalogPromise) {
        catalogPromise = (async () => {
          this.exercises = EXERCISES;
          this.loading = false;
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
      syncLocalEngine(id, force);   // force — тот же пункт после перерыва: счёт с нуля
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
    },

    // ---------- камера ----------
    /**
     * Камеру не просим, а берём: она поднимается при старте приложения (общий стор
     * `camera`) и работает на всех экранах. Здесь только цепляем её поток к своему
     * `<video>` и запускаем цикл кадров. Если камеры нет — показываем почему, без кнопки.
     */
    async startCamera() {
      if (this.running) return;
      const ui = useUiStore();
      // разблокировка звука: без жеста Safari держит AudioContext в suspended,
      // то есть ни тон, ни голос не звучат
      unlockAudio();
      const stream = await useCameraStore().ensure();
      if (!stream) {
        this.error = useCameraStore().error;
        return;
      }
      this.stream = stream;
      if (this.video) {
        this.video.srcObject = stream;
        await this.video.play().catch(() => {});
      }
      // Скелет считает браузер: модель поднимаем здесь же, до первого кадра.
      this.preparing = true;
      this.local = true;               // счёт всегда в браузере: кадры никуда не уходят
      try {
        if (!livePose) {
          livePosePromise = livePosePromise || createLivePose().then((pose) => {
            livePose = pose;
            return pose;
          });
          livePose = await livePosePromise;
        }
      } catch (err) {
        this.preparing = false;
        this.error = `модель распознавания не поднялась: ${err.message || err}`;
        reportError('распознавание', this.error);
        livePosePromise = null;
        return;
      }
      if (this.local) {
        try {
          await ensureLocalEngine();
        } catch (err) {
          this.preparing = false;
          this.error = `локальный счёт не поднялся: ${err.message || err}`;
          reportError('движок', this.error);
          return;
        }
      }
      this.preparing = false;
      if (this.local) syncLocalEngine(this.exerciseId);
      this.error = '';
      this.running = true;
      this.frames = 0;
      this.lastFrameAt = 0;
      this.replayBuffer = [];
      this.missStreak = 0;
      this.t0 = performance.now();
      this._loop();
    },

    /** Какую частоту держим сейчас: в экономном режиме — 1 к/с. */
    currentFps() {
      if (this.missStreak >= IDLE_AFTER_MISSES) return FPS_IDLE;
      return this.inferFps;
    },

    /**
     * Сказать, что не так с кадром: ракурс, видимость.
     *
     * Предупреждение приходит на каждом кадре, поэтому говорить его каждый раз нельзя —
     * за две секунды человек услышал бы одно и то же сорок раз. Правило простое: новое
     * состояние (код сменился) проговариваем сразу, а то же самое — не чаще раза в
     * WARN_REPEAT_MS. Пока кадр в порядке, код сбрасывается, поэтому следующий сбой
     * снова звучит сразу.
     */
    _warnSpoken(ev) {
      const code = ev.code || 'warn';
      const now = performance.now();
      if (code === this.warnSaidCode && now - this.warnSaidAt < WARN_REPEAT_MS) return;
      this.warnSaidCode = code;
      this.warnSaidAt = now;
      // колокольчик — только когда человек в кадре целиком: «вас не видно» и так тишина
      if (this.recognized) soundWarn();
      const phrase = ev.say || ev.msg;
      if (!phrase) return;
      sayHint(phrase);
      useUiStore().showHint(phrase);            // и на экране: голос мог не зазвучать
    },

    /**
     * Жест «руки скрещены»: держим CROSSED_HOLD_MS — сообщаем экрану.
     *
     * Счёт стор не трогает: экран по флагу делает ровно то же, что нажатие «⏸» на плашке
     * (`toggleCounting`), и заодно включает управление указателем. Так жест и кнопка не
     * расходятся ни в поведении, ни в подписи.
     */
    _trackArmsCrossed() {
      // жест — часть управления рукой: выключили его в настройках, значит пауза только кнопкой
      if (!useSettingsStore().gestures) {
        this.crossedSince = 0;
        this.crossedFired = false;
        return;
      }
      const on = armsCrossed(this.landmarks);
      const now = performance.now();
      if (!on) {
        this.crossedSince = 0;
        this.crossedFired = false;
        return;
      }
      if (!this.crossedSince) this.crossedSince = now;
      if (this.crossedFired || now - this.crossedSince < CROSSED_HOLD_MS) return;
      this.crossedFired = true;
      this.gesture = 'crossed-arms';    // паузу поставит экран — тем же действием, что кнопка
    },

    /** Экран обработал жест — забираем флаг, чтобы он не сработал дважды. */
    clearGesture() {
      this.gesture = '';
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
    /**
     * Сохранить запись повтора в базу браузера (IndexedDB).
     *
     * Сеть не участвует: повтор остаётся на этой машине и открывается из окна повтора.
     * Галочка «сохранять повторы» в настройках выключает запись целиком.
     */
    _sendReplay(exerciseId, repNumber, saved) {
      const ui = useUiStore();
      if (!ui.saveReplays || !saved) return;
      const training = useTrainingStore();
      localDb.addRep({
        exerciseId: exerciseId,
        trainingId: training.trainingId,
        rep: repNumber,
        durationMs: saved.durationMs || 0,
        aspect: this.replays[exerciseId]?.aspect || 4 / 3,
        frames: saved.frames,
      }).catch(() => { /* база могла не открыться — не критично */ });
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
      // пауза — счёт стоит, и подсказка «сделайте вот так» уже ни к чему
      stopHint();
      useUiStore().clearHint();
      this.hint = '';
      this.hintPattern = '';
      stopHoldTone(0.03);
    },

    resume() {
      this.paused = false;
    },

    stopCamera() {
      this.running = false;
      this.paused = false;
      this._closePoseRun();
      stopHint();
      useUiStore().clearHint();
      this.hint = '';
      this.hintPattern = '';
      stopHoldTone(0.03);
      this.lastFrameAt = 0;
      clearTimeout(this._timer);
      // камера общая: её не гасим, только отпускаем свой поток
      this.stream = null;
      if (this.video) this.video.srcObject = null;
      this.landmarks = null;
      this.body = null;
      this.detected = false;
      this.recognized = false;
    },

    async _loop() {
      if (!this.running) return;
      /* Пауза (перерыв, или ещё не нажали «Начать»): счёт стоит, но скелет всё равно
         нужен — по нему рисуется оверлей и ходит указатель рукой. Поэтому кадр считаем,
         а в движок его не отдаём: узнаём точки и публикуем их. */
      if (this.paused) {
        if (livePose) {
          const pose = livePose.detect(this.video, performance.now());
          this.detectError = pose.error || '';
          this.landmarks = pose.landmarks || null;
          this.detected = Boolean(pose.detected);
          // В паузе кадры тоже считаются: плашка «X/Y» показывает частоту распознавания,
          // а не только счёт. Иначе на паузе было бы «0/20» при живом скелете.
          this.sentAt.push(performance.now());
          if (this.sentAt.length > 60) this.sentAt.splice(0, this.sentAt.length - 60);
        }
        this._timer = setTimeout(() => this._loop(), 1000 / FPS_PAUSED);
        return;
      }
      const started = performance.now();
      const ui = useUiStore();
      try {
        // Распознавание — в браузере: на сервер уходят только точки скелета,
        // он считает метрики, счётчики и ведёт журнал.
        if (!livePose) {                    // модель ещё не поднялась — такт пропускаем
          this._timer = setTimeout(() => this._loop(), 250);
          return;
        }
        const pose = livePose.detect(this.video, started);
        const afterDetect = performance.now();
        // Ошибку распознавания не глотаем: иначе «не вижу человека» и «модель упала»
        // выглядят одинаково — человек просто стоит и ничего не происходит.
        this.detectError = pose.error || '';
        if (localEngine) {
          // всё считаем здесь: на сервер не уходит ни один кадр
          const data = await localEngine.processFrame({
            lms: pose.landmarks,
            world: pose.world || null,
            w: pose.width || 640,
            h: pose.height || 480,
            t: Math.round(started - this.t0),
            viewOverride: 'auto',
          });
          const afterEngine = performance.now();
          this.frames += 1;
          this.delegate = delegate;
          this.sentAt.push(performance.now());
          if (this.sentAt.length > 60) this.sentAt.splice(0, this.sentAt.length - 60);
          this._apply(data);
          this._measure(afterDetect - started, afterEngine - afterDetect,
            performance.now() - afterEngine);
          this._timer = setTimeout(() => this._loop(), 1000 / this.currentFps());
          return;
        }
        this._apply(data);
      } catch (err) {
        this.error = `ошибка обработки: ${err.message}`;
        reportError('обработка кадра', this.error);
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

    /** Скользящее среднее по частям кадра: детект модели, движок, применение к экрану. */
    _measure(detect, engine, apply) {
      const k = 0.2;
      const t = this.timing;
      t.detect += (detect - t.detect) * k;
      t.engine += (engine - t.engine) * k;
      t.apply += (apply - t.apply) * k;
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
      if (!st.warn) {                        // кадр в порядке — следующий сбой скажем сразу
        this.warnSaidCode = '';
      }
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
      if (data.landmarks) {
        this._trackArmsCrossed();        // руки скрещены 3 с — как нажатие паузы
        this._recordFrame(data.landmarks, data.frame);
      }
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
          if (training.recordRep(ev.n, ev.tempo_ms)) this.saveReplay();
          training.log(`повтор №${ev.n}`, 'rep');
        } else if (ev.type === 'pose') {
          /* Поза взята — подсказка к ней больше не нужна: голос обрывается на полуслове,
             плашка гаснет. Договаривать «поднимите руки вверх» человеку, который уже
             поднял, — худшее, что может сделать тренер: он слышит команду к тому, что
             сделал, и начинает сомневаться, засчитали ли движение. Дальше плашка сама
             показывает инструкцию к следующей позе. */
          stopHint();
          ui.clearHint();
          this.hint = '';
          this.hintPattern = '';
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
          this._warnSpoken(ev);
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
