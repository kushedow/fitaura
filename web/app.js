'use strict';

/* fitaura web — клиент без сервера. Чистый JS: камера, инференс в браузере (WASM),
   счёт повторов, журнал кадров в IndexedDB, оверлей, звук, лента фигур.
   Логика счёта — порт app/server.py в js/ (метрики, сглаживание, автомат повторов),
   поэтому нет ни HTTP-раундтрипов, ни кадров, уходящих с устройства. */

import { PoseEngine } from './js/pose.js';
import { FrameProcessor } from './js/pipeline.js';
import { FigureBook } from './js/figures.js';
import { ShotDB } from './js/db.js';

const $ = (id) => document.getElementById(id);

const POSE_CONNECTIONS = [
  [11, 12], [11, 13], [13, 15], [12, 14], [14, 16],
  [11, 23], [12, 24], [23, 24],
  [23, 25], [25, 27], [24, 26], [26, 28],
  [27, 29], [29, 31], [28, 30], [30, 32], [27, 31], [28, 32],
  [0, 11], [0, 12],
];


// Иллюстрации поз: скелет человечка из figures.json -> SVG в стиле плоского вектора
let FIGURES = null;

async function loadFigures() {
  try {
    state.book = await FigureBook.load('figures.json');
    FIGURES = state.book.data;
  } catch (e) {
    FIGURES = null;
    state.book = null;
    log(`иллюстрации поз не загрузились: ${e.message}`, 'warn');
  }
}

function figureSvg(kind) {
  const F = FIGURES && FIGURES.figures && FIGURES.figures[kind];
  if (!F) return '';
  const pal = FIGURES.palette;
  const n = (v) => Math.round(v * 100) / 100;
  const pt = (p) => `${n(p[0])} ${n(p[1])}`;
  const line = (a, b, color, w) =>
    `<path d="M${pt(a)}L${pt(b)}" stroke="${color}" stroke-width="${w}" stroke-linecap="round" fill="none"/>`;
  const pie = (cx, cy, r, a0, a1, fill) => {
    const rad = (a) => (a * Math.PI) / 180;
    const p0 = [cx + r * Math.cos(rad(a0)), cy + r * Math.sin(rad(a0))];
    const p1 = [cx + r * Math.cos(rad(a1)), cy + r * Math.sin(rad(a1))];
    const large = (a1 - a0) > 180 ? 1 : 0;
    return `<path d="M${n(cx)} ${n(cy)}L${n(p0[0])} ${n(p0[1])}` +
           `A${n(r)} ${n(r)} 0 ${large} 1 ${n(p1[0])} ${n(p1[1])}Z" fill="${fill}"/>`;
  };

  const sho = F.shoulders;
  const hip = F.hip;
  const head = F.head;
  const hr = F.headR;
  const shoC = [(sho[0][0] + sho[1][0]) / 2, (sho[0][1] + sho[1][1]) / 2];
  const dx = hip[0] - shoC[0];
  const dy = hip[1] - shoC[1];
  const len = Math.hypot(dx, dy) || 1;
  const px = -dy / len;
  const py = dx / len;
  const hipL = [hip[0] + px * 7.6, hip[1] + py * 7.6];
  const hipR = [hip[0] - px * 7.6, hip[1] - py * 7.6];

  const out = [];
  out.push('<ellipse cx="50" cy="96" rx="22" ry="3" fill="#2c2721" opacity=".10"/>');

  for (let i = 0; i < 2; i++) {
    out.push(line(hip, F.knees[i], pal.pants, 12.5));
    out.push(line(F.knees[i], F.ankles[i], pal.pants, 11));
    const a = F.ankles[i];
    const side = (F.feet || 'front') === 'side';
    out.push(side
      ? `<ellipse cx="${n(a[0] + 3)}" cy="${n(a[1])}" rx="6.3" ry="3.2" fill="${pal.skinDark}"/>`
      : `<ellipse cx="${n(a[0] + 0.4)}" cy="${n(a[1])}" rx="5" ry="3.2" fill="${pal.skinDark}"/>`);
  }

  const torsoW = F.torsoWidth || 19;
  if (F.chest) {
    // изогнутая спина: торс двумя сегментами через точку chest
    out.push(line(hip, F.chest, pal.shirt, torsoW - 1));
    out.push(line(F.chest, shoC, pal.shirt, torsoW));
  } else {
    out.push(`<path d="M${pt(sho[0])}L${pt(sho[1])}L${pt(hipR)}L${pt(hipL)}Z" fill="${pal.shirt}" ` +
             `stroke="${pal.shirt}" stroke-width="7" stroke-linejoin="round"/>`);
  }

  for (let i = 0; i < 2; i++) {
    out.push(line(sho[i], F.elbows[i], pal.shirt, 8.4));
    out.push(line(F.elbows[i], F.wrists[i], pal.skin, 7.2));
    const w = F.wrists[i];
    out.push(`<circle cx="${n(w[0])}" cy="${n(w[1])}" r="3.6" fill="${pal.skin}"/>`);
  }

  out.push(line(shoC, [(shoC[0] + head[0]) / 2, (shoC[1] + head[1]) / 2], pal.skin, 7.5));
  out.push(`<circle cx="${n(head[0])}" cy="${n(head[1])}" r="${n(hr)}" fill="${pal.skin}"/>`);
  out.push(pie(head[0], head[1] + hr * 0.34, hr * 0.86, 52, 128, pal.hair));
  out.push(pie(head[0], head[1] - hr * 0.04, hr * 1.02, 180, 360, pal.hair));
  for (const d of [-0.38, 0.38]) {
    out.push(`<circle cx="${n(head[0] + d * hr)}" cy="${n(head[1] + hr * 0.10)}" ` +
             `r="${n(Math.max(1.1, hr * 0.12))}" fill="${pal.eye}"/>`);
  }

  return `<svg viewBox="0 0 100 100" aria-hidden="true">${out.join('')}</svg>`;
}

const PHASE_RU = {
  top: 'верх', bottom: 'низ', stand: 'стойка', crouch: 'присед',
  plank: 'планка', rise: 'вставание', hold: 'удержание',
  prepare: 'подготовка', no_person: 'нет человека', wrong_view: 'не тот ракурс',
  not_recognized: 'тело не распознано', done: 'асана принята',
};

let warnUntil = 0;         // до какого момента показываем предупреждение вместо инструкции
let stageHintUntil = 0;    // до какого момента держим голосовую подсказку на экране
let poseHintText = '';     // инструкция текущей позы

// частота обработки кадров: обычная и экономная (когда тело не распознано).
// Инференс локальный, поэтому обычную частоту можно держать выше серверных 15/с:
// HTTP-раундтрипа больше нет, остаётся только время самого детектора.
const FPS_ACTIVE = 24;
const FPS_IDLE = 1;
const IDLE_AFTER_MISSES = 3;

const state = {
  missStreak: 0,
  exerciseId: null,
  exercises: [],
  running: false,
  stream: null,
  t0: 0,
  frames: 0,
  sentTimes: [],
  reps: -1,
  audio: null,
  soundOn: true,
  viewOverride: 'auto',
  recognized: false,
  shown: null,              // сглаженные точки для отрисовки
  target: null,             // последние полученные точки пользователя
  targetSkeleton: null,     // эталонная поза из ответа сервера
  lastSeenAt: 0,            // когда последний раз приходил скелет        // звук играем только когда тело распознано
  required: ['head', 'knees'],
  poseCount: 0,
  lastCaught: [],
  engine: null,             // PoseLandmarker в браузере (WASM)
  pipeline: null,           // кадровый конвейер: метрики -> счётчик
  book: null,               // эталонные скелеты из figures.json
  db: null,                 // журнал кадров в IndexedDB
  journalEnabled: true,
};

const video = $('video');
const overlay = $('overlay');
const octx = overlay.getContext('2d');
let overlayRaf = null;
const captureCanvas = document.createElement('canvas');
const captureCtx = captureCanvas.getContext('2d');

/* ---------- звук ---------- */
function audioCtx() {
  if (!state.audio) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    state.audio = new AC();
  }
  if (state.audio.state === 'suspended') state.audio.resume();
  return state.audio;
}

function beep(freq, dur = 0.09, type = 'sine', gain = 0.12, delay = 0) {
  if (!state.soundOn) return;
  const ac = audioCtx();
  if (!ac) return;
  const t = ac.currentTime + delay;
  const osc = ac.createOscillator();
  const g = ac.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(g).connect(ac.destination);
  osc.start(t);
  osc.stop(t + dur + 0.03);
}

// мягкий колокольчик: основной тон + обертоны с плавным затуханием
function chime(partials, dur = 0.5, gain = 0.10) {
  if (!state.soundOn) return;
  const ac = audioCtx();
  if (!ac) return;
  const t = ac.currentTime;
  for (const [freq, weight] of partials) {
    const osc = ac.createOscillator();
    const g = ac.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain * weight, t + 0.025);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g).connect(ac.destination);
    osc.start(t);
    osc.stop(t + dur + 0.05);
  }
}

const soundPoseFilled = () => chime([[880, 1], [1320, 0.5], [1760, 0.22]], 0.45, 0.10);
const soundRepDone = () => chime([[880, 1], [1320, 0.4]], 0.18, 0.06);   // короткий «клик» перед голосом
const soundWarn = () => beep(196, 0.12, 'sine', 0.05);
const soundStart = () => { beep(520, 0.07, 'sine', 0.09); beep(780, 0.08, 'sine', 0.09, 0.08); };

// числа голосом: «one, two, three…»
const NUM_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight',
  'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen',
  'seventeen', 'eighteen', 'nineteen', 'twenty'];

function speak(text, lang) {
  if (!state.soundOn || !text) return;
  const synth = window.speechSynthesis;
  if (!synth || typeof window.SpeechSynthesisUtterance !== 'function') return;
  try {
    const utter = new window.SpeechSynthesisUtterance(text);
    utter.lang = lang;
    utter.rate = lang.startsWith('ru') ? 1.0 : 1.05;
    utter.pitch = 1.02;
    utter.volume = 0.92;
    // Chrome теряет фразу, если вызвать cancel() и speak() подряд:
    // сначала дожидаемся отмены, потом говорим
    if (synth.speaking || synth.pending) {
      synth.cancel();
      setTimeout(() => {
        try { synth.speak(utter); } catch (e) { /* ignore */ }
      }, 80);
    } else {
      synth.speak(utter);
    }
  } catch (e) {
    // нет синтезатора речи — просто молчим
  }
}

const sayNumber = (n) => speak(NUM_WORDS[n] || String(n), 'en-US');
const sayHint = (text) => speak(text, 'ru-RU');

// прогрев синтезатора: в Chrome список голосов подгружается асинхронно
function warmUpVoices() {
  const synth = window.speechSynthesis;
  if (!synth) return;
  try {
    synth.getVoices();
    synth.onvoiceschanged = () => { try { synth.getVoices(); } catch (e) { /* ignore */ } };
  } catch (e) { /* ignore */ }
}

// «тест звука»: проверяет оба канала — Web Audio и синтез речи
function testSound() {
  unlockSpeech();
  const ac = audioCtx();
  if (ac && ac.state === 'suspended') ac.resume();
  chime([[880, 1], [1320, 0.5], [1760, 0.25]], 0.5, 0.12);
  if (state.soundOn) {
    speak('Проверка звука', 'ru-RU');
  }
  setCell('c-sound', state.soundOn ? 'тест: тон и голос' : 'звук выключен', state.soundOn ? 'ok' : 'warn');
}

/* ---------- журнал (только в консоль браузера) ---------- */
function log(msg, kind = '') {
  console.debug(`[fitaura${kind ? ':' + kind : ''}] ${msg}`);
}

/* ---------- статус / проверка распознавания ---------- */
function setBadge(text, kind = '') {
  // отдельной плашки в интерфейсе больше нет: статус идёт в консоль,
  // а важные предупреждения — в подсказку поверх видео
  console.debug(`[fitaura:status] ${text}`);
  if (kind === 'warn' && state.running) showStageWarn(text);
}

function setCell(id, text, kind = '') {
  const el = $(id);
  el.textContent = text;
  el.className = kind;
}

// какие группы точек требуется видеть — задаётся упражнением (по умолчанию голова+колени)
const PART_LABELS = { head: 'голова', knees: 'колени', knee: 'колено', hips: 'таз', ankles: 'стопы' };

// ---------- рамка по краям видео ----------
// Цвет каждой стороны показывает состояние своей части тела: верх — голова,
// низ — ноги, бока — руки. Порог зелёного/жёлтого/оранжевого/красного — по видимости.
function frameLevel(value) {
  if (typeof value !== 'number' || !isFinite(value)) return 'off';
  if (value >= 0.7) return 'high';
  if (value >= 0.5) return 'mid';
  if (value >= 0.3) return 'low';
  return 'bad';
}

function setFrame(body) {
  const frame = $('frame');
  if (!state.running) {
    frame.hidden = true;
    return;
  }
  frame.hidden = false;
  // с зеркалом человек видит себя как в отражении: его левая рука слева на экране.
  // Без зеркала картинка «как у наблюдателя» — стороны меняются местами.
  const mirrored = $('mirror').checked;
  const leftArm = mirrored ? body && body.arm_l : body && body.arm_r;
  const rightArm = mirrored ? body && body.arm_r : body && body.arm_l;
  $('frameTop').dataset.level = body ? frameLevel(body.head) : 'bad';
  $('frameBottom').dataset.level = body ? frameLevel(body.legs) : 'bad';
  $('frameLeft').dataset.level = body ? frameLevel(leftArm) : 'bad';
  $('frameRight').dataset.level = body ? frameLevel(rightArm) : 'bad';
}

// Раньше это был GET /api/health; теперь состояние движка и журнала известно локально.
async function loadHealth() {
  const eng = state.engine;
  if (!eng) {
    setCell('c-server', 'загрузка…', 'warn');
    return;
  }
  if (eng.ready) {
    setCell('c-server', `готов · ${eng.delegate}`, 'ok');
    const size = eng.modelMb ? `${eng.modelMb.toFixed(1)} МБ` : 'размер н/д';
    setCell('c-model', `${eng.modelName || 'модель'} · ${size}`
      + ` · ${eng.assets.local.model ? 'локально' : 'CDN'}`, 'ok');
  } else {
    setCell('c-server', 'ошибка', 'bad');
    setCell('c-model', eng.error || '—', 'bad');
    setBadge('модель не загружена', 'warn');
  }

  if (!state.db) {
    setCell('c-db', 'недоступна', 'warn');
    return;
  }
  if (!state.journalEnabled) {
    setCell('c-db', 'выключен галочкой', 'warn');
    return;
  }
  try {
    const st = await state.db.stats();
    if (st.enabled) {
      setCell('c-db', `${st.shots} кадров · ${st.trainings} трен.`, 'ok');
    } else {
      setCell('c-db', st.error || 'ошибка', 'bad');
    }
  } catch (e) {
    setCell('c-db', 'ошибка', 'bad');
  }
}

async function loadExercises() {
  // Каталог — обычный статический файл: серверный /api/exercises больше не нужен.
  const r = await fetch('exercises.json', { cache: 'no-cache' });
  if (!r.ok) throw new Error(`exercises.json: HTTP ${r.status}`);
  const data = await r.json();
  state.exercises = data.exercises;
  state.pipeline.setCatalog(Object.fromEntries(data.exercises.map((e) => [e.id, e])));
  const select = $('exerciseSelect');
  select.innerHTML = '';
  for (const ex of data.exercises) {
    const opt = document.createElement('option');
    opt.value = ex.id;
    opt.textContent = `${ex.name} · ${ex.view === 'side' ? 'сбоку' : 'фронтально'}`;
    select.appendChild(opt);
  }
  select.onchange = () => selectExercise(select.value);
  await selectExercise(data.exercises[0].id);
}

async function selectExercise(id) {
  state.exerciseId = id;
  const ex = state.exercises.find((e) => e.id === id);
  if (state.pipeline) state.pipeline.setExercise(id, { exerciseUuid: ex && ex.uuid });
  if (ex && $('exerciseSelect').value !== id) $('exerciseSelect').value = id;
  $('unit').textContent = ex && ex.kind === 'static_hold' ? 'удержаний' : 'повторов';
  renderPoses(ex);
  poseHintText = (ex && ex.poses && ex.poses[0] && ex.poses[0].hint) || '';
  warnUntil = 0;
  refreshStageHint();
  resetCounters();
  log(`упражнение: ${ex ? ex.name : id}`);
}

function resetCounters() {
  state.reps = -1;
  $('counter').textContent = '0';
  if (!state.exerciseId || !state.pipeline) return;
  state.pipeline.reset();     // раньше это был POST /api/reset
}

/* ---------- камера ---------- */
async function startCamera() {
  if (state.running) return;
  if (!state.engine || !state.engine.ready) {
    setBadge(state.engine && state.engine.error
      ? `модель не загрузилась: ${state.engine.error}`
      : 'модель ещё загружается — подождите пару секунд', 'warn');
    return;
  }
  if (!state.pipeline || !state.pipeline.counter) {
    setBadge('упражнение не выбрано', 'warn');
    return;
  }
  setBadge('запрашиваю камеру…');
  try {
    state.stream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 960 }, height: { ideal: 720 }, facingMode: 'user' },
      audio: false,
    });
  } catch (err) {
    setBadge('камера недоступна', 'warn');
    setCell('c-camera', err.name || 'ошибка', 'bad');
    $('startCaption').textContent = err.name === 'NotAllowedError'
      ? 'доступ к камере запрещён — разрешите его в браузере'
      : 'камера недоступна';
    $('startOverlay').hidden = false;
    log(`камера: ${err.message}`, 'warn');
    return;
  }

  video.srcObject = state.stream;
  await video.play();
  $('startOverlay').hidden = true;
  overlay.width = video.videoWidth;
  overlay.height = video.videoHeight;
  setCell('c-camera', `${video.videoWidth}×${video.videoHeight}`, 'ok');
  setBadge('камера включена');
  log('камера включена');
  $('frame').hidden = false;

  state.running = true;
  state.t0 = performance.now();
  state.frames = 0;
  state.missStreak = 0;
  state.sentTimes = [];
  $('startBtn').disabled = true;
  $('stopBtn').disabled = false;
  $('stopOverlayBtn').hidden = false;
  $('stage').dataset.live = '1';       // показываем счётчик и кольцо точности
  $('resetBtn').disabled = false;
  const ac = audioCtx();
  if (ac && ac.state === 'suspended') {
    try { await ac.resume(); } catch (e) { /* ignore */ }
  }
  soundStart();
  updateSoundStatus();
  startOverlayLoop();
  loop();
}

function stopCamera() {
  state.running = false;
  if (state.stream) {
    for (const t of state.stream.getTracks()) t.stop();
    state.stream = null;
  }
  video.srcObject = null;
  stopOverlayLoop();
  $('startCaption').textContent = 'камера выключена';
  $('startOverlay').hidden = false;
  $('startBtn').disabled = false;
  $('stopBtn').disabled = true;
  $('stopOverlayBtn').hidden = true;
  delete $('stage').dataset.live;      // прячем счётчик и кольцо точности
  setBadge('камера выключена');
  $('frame').hidden = true;
  setAlignment(null);
  state.recognized = false;
  if (window.speechSynthesis) {
    try { window.speechSynthesis.cancel(); } catch (e) { /* ignore */ }
  }
  setCell('c-person', '—');
  setCell('c-head', '—');
  setCell('c-knees', '—');
  setCell('c-hips', '—');
  setCell('c-view', '—');
  poseHintText = '';
  setStageHint('');
  log('камера выключена');
}

/* ---------- кадр ---------- */
function captureFrame() {
  const maxDim = 640;          // больше пикселей на сустав: с поднятыми руками силуэт вытягивается
  const scale = Math.min(1, maxDim / Math.max(video.videoWidth, video.videoHeight));
  const w = Math.round(video.videoWidth * scale);
  const h = Math.round(video.videoHeight * scale);
  if (captureCanvas.width !== w || captureCanvas.height !== h) {
    captureCanvas.width = w;
    captureCanvas.height = h;
  }
  captureCtx.drawImage(video, 0, 0, w, h);
  // в отличие от серверной версии кадр не кодируется в JPEG и не уходит по сети:
  // canvas отдаётся детектору как есть
  return captureCanvas;
}

async function loop() {
  if (!state.running) return;
  const started = performance.now();
  let keepGoing = true;
  try {
    const t = Math.round(started - state.t0);
    // 1) скелет: MediaPipe Tasks Vision на устройстве (VIDEO-режим, свой трек)
    const frame = captureFrame();
    const { lms, world, w, h, ms } = state.engine.detect(frame, started);
    // 2) метрики, счётчик, журнал — всё локально
    const data = await state.pipeline.processFrame({
      lms, world, w, h, t, inferMs: ms, viewOverride: state.viewOverride,
    });
    state.frames += 1;
    state.sentTimes.push(performance.now());
    if (state.sentTimes.length > 30) state.sentTimes.shift();
    render(data);
  } catch (err) {
    keepGoing = false;
    setBadge('ошибка обработки', 'warn');
    log(`ошибка: ${err.message}`, 'warn');
    stopCamera();
  }
  if (keepGoing) {
    // Экономим, когда человека не видно: после нескольких промахов подряд шлём
    // 1 кадр в секунду вместо 15. Как только скелет вернулся — сразу обычная частота.
    const fps = state.missStreak >= IDLE_AFTER_MISSES ? FPS_IDLE : FPS_ACTIVE;
    const elapsed = performance.now() - started;
    setTimeout(loop, Math.max(0, 1000 / fps - elapsed));
  }
}

/* ---------- оверлей на видео ---------- */
// Ключевые суставы рисуем крупнее: голова, плечи, таз, колени, стопы
const BIG_JOINTS = new Set([0, 11, 12, 23, 24, 25, 26, 27, 28]);

// порядок точек эталона — тот же, что в server.py (TARGET_JOINTS)
const TARGET_LINKS = [
  [0, 1], [0, 2], [1, 2],
  [1, 3], [3, 5], [2, 4], [4, 6],
  [1, 7], [2, 8], [7, 8],
  [7, 9], [9, 11], [8, 10], [10, 12],
];

// Рисуем эталонную позу в системе тела пользователя: начало — центр таза,
// оси — по линии таза, масштаб — длина торса. Так эталон «прилипает» к человеку
// и не зависит от того, как далеко он стоит от камеры.
function drawTarget(target, shown, w, h) {
  if (!target || !target.joints || !shown) return;
  const P = (i) => [shown[i][0] * w, shown[i][1] * h];

  const lhip = P(23), rhip = P(24), lsho = P(11), rsho = P(12);
  const hip = [(lhip[0] + rhip[0]) / 2, (lhip[1] + rhip[1]) / 2];
  const sho = [(lsho[0] + rsho[0]) / 2, (lsho[1] + rsho[1]) / 2];
  const scale = Math.hypot(sho[0] - hip[0], sho[1] - hip[1]);
  if (!(scale > 4)) return;

  let ux = rhip[0] - lhip[0];
  let uy = rhip[1] - lhip[1];
  const un = Math.hypot(ux, uy) || 1;
  ux /= un; uy /= un;
  let vx = -uy, vy = ux;
  if ((sho[0] - hip[0]) * vx + (sho[1] - hip[1]) * vy < 0) { vx = -vx; vy = -vy; }

  const px = (pt) => [
    hip[0] + scale * (pt[0] * ux + pt[1] * vx),
    hip[1] + scale * (pt[0] * uy + pt[1] * vy),
  ];
  const pts = target.joints.map(px);

  octx.save();
  octx.lineCap = 'round';
  octx.setLineDash([Math.max(4, w / 90), Math.max(4, w / 90)]);
  octx.lineWidth = Math.max(2, w / 260);
  octx.strokeStyle = 'rgba(120, 190, 255, 0.55)';
  for (const [a, b] of TARGET_LINKS) {
    octx.beginPath();
    octx.moveTo(pts[a][0], pts[a][1]);
    octx.lineTo(pts[b][0], pts[b][1]);
    octx.stroke();
  }
  octx.setLineDash([]);
  octx.lineWidth = Math.max(1.6, w / 340);
  octx.strokeStyle = 'rgba(150, 205, 255, 0.85)';
  const r = Math.max(3, w / 190);
  for (const [x, y] of pts) {
    octx.beginPath();
    octx.arc(x, y, r, 0, Math.PI * 2);
    octx.stroke();
  }
  octx.restore();
}

function drawSkeleton(landmarks, w, h) {
  // холст чистится один раз в pumpOverlay: иначе этот clearRect стирал бы эталон
  if (!landmarks) return;

  const px = (i) => [landmarks[i][0] * w, landmarks[i][1] * h];
  const vis = (i) => landmarks[i][3];
  const rBig = Math.max(4.5, w / 105);
  const rSmall = Math.max(2.2, w / 280);

  octx.lineCap = 'round';
  for (const [a, b] of POSE_CONNECTIONS) {
    if (vis(a) < 0.35 || vis(b) < 0.35) continue;
    const [ax, ay] = px(a);
    const [bx, by] = px(b);
    octx.strokeStyle = 'rgba(86, 217, 160, 0.85)';
    octx.lineWidth = Math.max(2, w / 220);
    octx.beginPath();
    octx.moveTo(ax, ay);
    octx.lineTo(bx, by);
    octx.stroke();
  }

  for (let i = 0; i < landmarks.length; i++) {
    const [x, y] = px(i);
    const v = vis(i);
    if (v < 0.3) continue;
    const big = BIG_JOINTS.has(i);
    const r = big ? rBig : rSmall;
    octx.beginPath();
    octx.fillStyle = v > 0.6 ? '#eafff6' : 'rgba(234, 255, 246, 0.45)';
    octx.arc(x, y, r, 0, Math.PI * 2);
    octx.fill();
    if (big && v > 0.5) {
      octx.lineWidth = Math.max(1.5, w / 420);
      octx.strokeStyle = 'rgba(26, 60, 46, 0.55)';
      octx.stroke();
    }
  }
}

/* ---------- плавная отрисовка: промежуточные кадры между посылками ---------- */
// Сервер присылает ~15 кадров в секунду, а экран рисует 60. Между посылками точки
// догоняют цель, поэтому линии двигаются плавно, а не рывками.
const OVERLAY_EASE = 0.28;      // доля пути к цели за один кадр отрисовки

const HOLD_LAST_MS = 600;      // сколько держим последний скелет, если кадр потерян
const FADE_MS = 350;           // и сколько из этого времени плавно гасим

function pumpOverlay() {
  const target = state.target;
  const age = state.lastSeenAt ? performance.now() - state.lastSeenAt : Infinity;

  if (!target || age > HOLD_LAST_MS) {
    if (state.shown) {
      state.shown = null;
      state.target = null;
      octx.clearRect(0, 0, overlay.width, overlay.height);
    }
    return;
  }
  // кадр потерян, но недавно — дорисовываем последний скелет и гасим его
  const fade = age <= (HOLD_LAST_MS - FADE_MS)
    ? 1
    : Math.max(0, 1 - (age - (HOLD_LAST_MS - FADE_MS)) / FADE_MS);
  if (fade < 1) octx.globalAlpha = fade;
  if (!state.shown || state.shown.length !== target.length) {
    state.shown = target.map((p) => [p[0], p[1], p[2], p[3]]);
  } else {
    for (let i = 0; i < target.length; i++) {
      const a = state.shown[i];
      const b = target[i];
      // видимость точки тоже сглаживаем, чтобы скелет не «мигал» линиями
      a[0] += (b[0] - a[0]) * OVERLAY_EASE;
      a[1] += (b[1] - a[1]) * OVERLAY_EASE;
      a[2] += (b[2] - a[2]) * OVERLAY_EASE;
      a[3] += (b[3] - a[3]) * OVERLAY_EASE;
    }
  }
  octx.clearRect(0, 0, overlay.width, overlay.height);
  drawTarget(state.targetSkeleton, state.shown, overlay.width, overlay.height);
  drawSkeleton(state.shown, overlay.width, overlay.height);
  if (fade < 1) octx.globalAlpha = 1;
}

function startOverlayLoop() {
  if (overlayRaf !== null) return;
  const tick = () => {
    overlayRaf = requestAnimationFrame(tick);
    pumpOverlay();
  };
  overlayRaf = requestAnimationFrame(tick);
}

function stopOverlayLoop() {
  if (overlayRaf !== null) {
    cancelAnimationFrame(overlayRaf);
    overlayRaf = null;
  }
  state.target = null;
  state.shown = null;
  state.lastSeenAt = 0;
  octx.clearRect(0, 0, overlay.width, overlay.height);
}

/* ---------- позы упражнения («фреймы») ---------- */
function renderPoses(spec) {
  const box = $('poses');
  box.innerHTML = '';
  const poses = (spec && spec.poses) || [];
  state.poseCount = poses.length;
  // подписей над плитками нет: имя позы написано на самой плитке,
  // инструкция выводится поверх видео
  state.lastCaught = [];
  poses.forEach((pose, i) => {
    const el = document.createElement('div');
    el.className = 'pose';
    el.dataset.index = String(i);
    el.innerHTML = `<div class="pose-fill"></div>` +
                   `<div class="pose-fig">${figureSvg(pose.figure)}</div>` +
                   `<div class="pose-name">${pose.name}</div>`;
    box.appendChild(el);
  });
}

function syncPoses(sequence) {
  const chips = $('poses').children;
  if (!sequence) return;
  const step = sequence.step || 0;
  const status = sequence.status || 'running';
  const progress = sequence.progress || [];
  (sequence.caught || []).forEach((done, i) => {
    const el = chips[i];
    if (!el) return;
    el.classList.toggle('done', !!done);
    el.classList.toggle('active', !done && i === step && status === 'running');
    if (done && !state.lastCaught[i]) {
      el.classList.add('just');
      setTimeout(() => el.classList.remove('just'), 400);
    }
    const fill = el.firstElementChild;
    if (fill) {
      const p = done ? 1 : (progress[i] || 0);
      fill.style.width = `${(Math.max(0, Math.min(1, p)) * 100).toFixed(1)}%`;
    }
  });
  state.lastCaught = (sequence.caught || []).slice();

  const hints = sequence.hints || [];
  poseHintText = status === 'done'
    ? 'Асана принята — можно держать'
    : (hints[step] || sequence.names?.[step] || '');
  refreshStageHint();
}

/* ---------- круговой индикатор точности позы ---------- */
const RING_LEN = 2 * Math.PI * 42;   // длина окружности r=42 из viewBox

function setAlignment(value) {
  const ring = $('align');
  const arc = $('alignArc');
  const val = $('alignVal');
  const known = typeof value === 'number' && isFinite(value);

  if (!known) {
    ring.dataset.level = 'off';
    arc.style.strokeDashoffset = String(RING_LEN);
    val.textContent = '—';
    return;
  }
  const p = Math.max(0, Math.min(100, value));
  ring.dataset.level = p >= 80 ? 'high' : p >= 50 ? 'mid' : 'low';
  arc.style.strokeDashoffset = String(RING_LEN * (1 - p / 100));
  val.textContent = String(Math.round(p));
}

/* ---------- отрисовка кадра ---------- */
function render(data) {
  // точки уходят в плавный цикл отрисовки, а не рисуются рывком.
  // Если кадр пришёл без скелета — не стираем сразу: цикл дорисует последний
  // и погасит его, иначе фигура «пропадает» на одно моргание детектора.
  if (data.landmarks) {
    state.target = data.landmarks;
    state.lastSeenAt = performance.now();
  }
  state.targetSkeleton = (data.state && data.state.target) || null;

  const st = data.state || {};
  const m = data.metrics;
  const events = data.events || [];

  // счётчик
  const reps = st.reps ?? 0;
  if (reps !== state.reps) {
    state.reps = reps;
    const el = $('counter');
    el.textContent = String(reps);
    if (reps > 0) {
      el.classList.add('pop');
      setTimeout(() => el.classList.remove('pop'), 160);
    }
  }

  // позы упражнения: закрашиваем пойманные, подсвечиваем текущую
  syncPoses(st.sequence);
  // точность соответствия эталонной позе
  setAlignment(st.alignment);

  // тело не распознано — молчим: не пугаем звуками, когда приложение не видит человека
  state.recognized = !!data.recognized;
  state.missStreak = state.recognized ? 0 : state.missStreak + 1;

  updateSoundStatus();

  // события -> звук и журнал
  for (const ev of events) {
    if (ev.type === 'rep') {
      if (state.recognized) {
        soundRepDone();
        sayNumber(ev.n);
      }
      const extra = ev.hold_ms ? ` (${(ev.hold_ms / 1000).toFixed(1)} с)` : '';
      log(`повтор №${ev.n}${extra}`, 'rep');
    } else if (ev.type === 'pose') {
      if (state.recognized) soundPoseFilled();
      log(`поза ${ev.index + 1}/${ev.of}: ${ev.name}`, 'pose');
    } else if (ev.type === 'hint') {
      // поза не закрасилась 3 секунды — голосом подсказываем, что поправить
      if (state.recognized) {
        sayHint(ev.msg);
        stageHintUntil = performance.now() + 3200;
        setStageHint(ev.msg, 'warn');
      }
      log(`голос: ${ev.msg}`, 'warn');
    } else if (ev.type === 'warn') {
      if (state.recognized) soundWarn();
      log(`подсказка: ${ev.msg}`, 'warn');
    }
  }

  // подсказка поверх видео: предупреждение важнее, потом — инструкция текущей позы
  const warn = st.warn;
  if (warn && warn.msg) showStageWarn(warn.msg);
  else refreshStageHint();

  // рамка по краям: видно ли голову, ноги, левую и правую руку
  const parts = data.parts || {};
  if (data.required) state.required = data.required;
  state.lastBody = data.body || null;
  setFrame(state.lastBody);

  // проверка распознавания
  if (data.detected && m) {
    setBadge('скелет найден', 'ok');
    setCell('c-person', data.recognized ? 'да' : 'частично', data.recognized ? 'ok' : 'warn');
    setCell('c-head', m.vis_head.toFixed(2), m.vis_head > 0.5 ? 'ok' : 'warn');
    const kneeVis = (state.required || []).includes('knee')
      ? (m.vis_knee ?? m.vis_knees)
      : m.vis_knees;
    setCell('c-knees', kneeVis.toFixed(2), kneeVis > 0.5 ? 'ok' : 'warn');
    setCell('c-hips', (m.vis_hips ?? 0).toFixed(2), (m.vis_hips ?? 0) > 0.5 ? 'ok' : 'warn');
    const viewName = m.basis === 'hip_line' ? 'фронтально' : 'сбоку';
    const mode = state.viewOverride === 'auto' ? '' : ' (вручную)';
    setCell('c-view', `${viewName}${mode}${st.view_ok ? '' : ' · не тот'}`, st.view_ok ? 'ok' : 'warn');
    setCell('m-knee', `${m.knee.toFixed(0)}° (л ${m.knee_l.toFixed(0)} / п ${m.knee_r.toFixed(0)})`);
    setCell('m-trunk', `${m.trunk.toFixed(0)}°`);
  } else {
    setBadge('человек не найден', 'warn');
    setCell('c-person', 'нет', 'warn');
    setCell('c-head', '—');
    setCell('c-knees', '—');
    setCell('c-view', '—');
  }

  setCell('c-infer', `${data.infer_ms.toFixed(0)} мс`);
  const now = performance.now();
  const recent = state.sentTimes.filter((t) => now - t < 1000).length;
  const idle = state.missStreak >= IDLE_AFTER_MISSES;
  setCell('c-frames', `${state.frames} / ${recent} fps${idle ? ' · экономный режим' : ''}`,
    idle ? 'warn' : '');
  const total = st.sequence ? st.sequence.total : 0;
  const phaseText = typeof st.phase === 'string' && st.phase.startsWith('pose:')
    ? `поза ${Number(st.phase.slice(5)) + 1}/${total}`
    : (PHASE_RU[st.phase] || st.phase || '—');
  setCell('m-phase', phaseText);
  setCell('m-tempo', st.tempo_ms ? `${(st.tempo_ms / 1000).toFixed(2)} с` : '—');
}

// --- подсказка поверх видео ---
function setStageHint(text, kind = 'info') {
  const el = $('stageHint');
  if (!text) {
    el.textContent = '';
    el.classList.remove('show', 'warn');
    return;
  }
  el.textContent = text;
  el.classList.toggle('warn', kind === 'warn');
  el.classList.add('show');
}

function showStageWarn(msg) {
  warnUntil = performance.now() + 2200;
  setStageHint(msg, 'warn');
}

function refreshStageHint() {
  if (!state.running) return;                 // камера выключена — подсказка не нужна
  const now = performance.now();
  if (now < warnUntil || now < stageHintUntil) return;   // предупреждение важнее
  setStageHint(poseHintText, 'info');
}

/* ---------- инициализация ---------- */
function unlockSpeech() {
  const synth = window.speechSynthesis;
  if (!synth || typeof window.SpeechSynthesisUtterance !== 'function') return;
  try {
    const warm = new window.SpeechSynthesisUtterance(' ');
    warm.volume = 0;
    synth.speak(warm);          // Safari требует жест пользователя перед озвучкой
  } catch (e) { /* ignore */ }
}

$('startBtn').onclick = () => { audioCtx(); unlockSpeech(); startCamera(); };
$('stopBtn').onclick = stopCamera;
$('stopOverlayBtn').onclick = stopCamera;
$('resetBtn').onclick = async () => { await resetCounters(); log('счёт сброшен'); };

for (const btn of $('viewSeg').querySelectorAll('button')) {
  btn.onclick = () => {
    state.viewOverride = btn.dataset.view;
    for (const b of $('viewSeg').querySelectorAll('button')) b.classList.toggle('on', b === btn);
    log(`ракурс: ${btn.textContent}`);
  };
}

$('mirror').onchange = (e) => {
  $('media').classList.toggle('mirror', e.target.checked);
  setFrame(state.lastBody || null);      // стороны рамки зависят от зеркала
};
$('sound').onchange = (e) => {
  state.soundOn = e.target.checked;
  if (state.soundOn) testSound();
  updateSoundStatus();
};

$('soundTestBtn').onclick = () => { state.soundOn = $('sound').checked; testSound(); };

// журнал кадров в IndexedDB: на 24 кадрах в секунду это десятки мегабайт за час,
// поэтому его можно выключить или очистить прямо из интерфейса
$('journal').onchange = (e) => {
  state.journalEnabled = e.target.checked;
  if (state.pipeline) state.pipeline.db = state.journalEnabled ? state.db : null;
  loadHealth();
  log(`журнал кадров: ${state.journalEnabled ? 'включён' : 'выключен'}`);
};

$('clearDbBtn').onclick = async () => {
  if (!state.db) return;
  const n = await state.db.clear();
  loadHealth();
  log(`журнал очищен: удалено ${n} кадров`);
};

function updateSoundStatus() {
  if (!state.soundOn) return setCell('c-sound', 'выключен галочкой', 'warn');
  if (!state.running) return setCell('c-sound', 'камера выключена', 'warn');
  if (!state.recognized) return setCell('c-sound', 'молчит: тело не распознано', 'warn');
  return setCell('c-sound', 'готов', 'ok');
}

window.addEventListener('beforeunload', () => stopCamera());

(async function init() {
  warmUpVoices();
  // зеркало включено по умолчанию — состояние галочки и класс на видео должны совпадать
  $('media').classList.toggle('mirror', $('mirror').checked);

  await loadFigures();

  // журнал кадров: IndexedDB вместо SQLite на сервере
  try {
    state.db = await ShotDB.open({ cap: 20000 });
  } catch (e) {
    state.db = null;
    log(`IndexedDB недоступна: ${e.message}`, 'warn');
  }

  state.pipeline = new FrameProcessor({
    exercises: {},
    book: state.book,
    db: state.journalEnabled && state.db ? state.db : null,
  });

  try {
    await loadExercises();
  } catch (e) {
    setBadge('не удалось загрузить упражнения', 'warn');
  }

  // модель тянем сразу: 9.4 МБ, при первом запуске это несколько секунд
  setCell('c-server', 'загрузка модели…', 'warn');
  setBadge('загружаю модель…');
  state.engine = new PoseEngine({ delegate: 'GPU' });
  await state.engine.init({ onProgress: (msg) => log(msg) });
  state.engine.modelName = (state.engine.assets.modelPath.split('/').pop() || '').split('?')[0];
  try {
    const head = await fetch(state.engine.assets.modelPath, { method: 'HEAD' });
    const bytes = Number(head.headers.get('content-length') || 0);
    state.engine.modelMb = bytes ? bytes / 1048576 : 0;
  } catch (e) { /* размер не критичен */ }

  await loadHealth();
  log('готово: включите камеру');
  setInterval(loadHealth, 5000);

  // отладочная ручка: по ней смотрят браузерные тесты (web/tools/browser-check.mjs)
  window.__fitaura = { state, loadHealth, ShotDB };
})();
