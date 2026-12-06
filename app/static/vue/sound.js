/* Звук: колокольчик через Web Audio и голос — двумя путями.

   Основной путь — свой сервер (`/api/speech`): он синтезирует фразу системным голосом
   macOS (`say -v Milena`) и отдаёт WAV, а мы проигрываем его через Web Audio. Так речь
   не зависит от браузерного синтезатора, который на некоторых сборках Chrome молчит,
   хотя Web Audio в том же окне работает исправно (слышно звон, но не голос).
   Если сервер синтезировать не умеет (не macOS, нет голоса, чужой сервер) — откатываемся
   на Web Speech API: у него свои причуды, см. ниже.

   Браузер не даёт ни того, ни другого до первого действия пользователя: `AudioContext`
   висит в `suspended`, а `speechSynthesis.speak` молчит. Раньше разблокировка шла по клику
   «Включить камеру», теперь камера поднимается сама — значит жест нужно поймать где-то
   ещё: `watchFirstGesture()` слушает первое настоящее нажатие в приложении, а экран
   упражнения, если звук ещё закрыт, показывает крупную кнопку «включить звук». */
import { ref } from 'vue';

let ctx = null;
let enabled = true;

/** Звук разблокирован: контекст запущен, жест был. */
export const soundUnlocked = ref(false);
/* Настоящий жест уже случился (`pointerdown`/`keydown`/`touchstart` где угодно в
   приложении) — значит браузер звук больше не блокирует. Кнопка «включить звук» нужна
   только тому, кто совсем не касается мыши и клавиатуры: указатель рукой живёт на
   синтетических событиях, а они активации не дают. */
export const gestureSeen = ref(false);
/* Речь действительно зазвучала: `onstart` хотя бы одной фразы. Жест — не гарантия:
   в системе может не быть русского голоса, или браузер молча проглотит первую фразу.
   Пока это false, экраны показывают кнопку «включить звук». */
export const speechWorked = ref(false);
/** Речь пытались включить, но браузер молчит — покажем причину рядом с кнопкой. */
export const speechBlocked = ref(false);
/** Почему молчит: '' — не знаем, 'no-voice' — нет русского голоса, 'silent' — молчит. */
export const speechProblem = ref('');

export function setSoundEnabled(on) {
  enabled = on;
  if (!on) stopHoldTone(0.02);
}

function audioCtx() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
  }
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

/**
 * Разбудить звук.
 *
 * `gesture` — вызов пришёл из настоящего действия пользователя. Только тогда можно
 * трогать синтезатор: `speak()` без активации Chrome ставит фразу в очередь и не
 * произносит её никогда — очередь «залипает» в `pending`, и дальше молчит всё, включая
 * подсказки. Ровно это и случилось, когда камера начала подниматься сама: прогрев
 * вызывался без жеста и глушил речь до конца сессии.
 */
export function unlockAudio({ gesture = false } = {}) {
  const ac = audioCtx();
  if (ac && ac.state === 'running') soundUnlocked.value = true;
  if (!gesture) return ac;                      // без жеста синтезатор не трогаем
  const synth = window.speechSynthesis;
  if (synth && typeof window.SpeechSynthesisUtterance === 'function') {
    try {
      const warm = new window.SpeechSynthesisUtterance(' ');
      warm.volume = 0;
      synth.speak(warm);
      soundUnlocked.value = true;
    } catch { /* нет синтезатора — молчим */ }
  }
  return ac;
}

/**
 * Поймать первый настоящий жест и разблокировать звук.
 *
 * Слушаем то, что считается активацией пользователя (`pointerdown`, `keydown`,
 * `touchstart`), один раз: дальше контекст остаётся запущенным на всю сессию.
 * Синтетические клики указателя рукой сюда не относятся — они не дают активации,
 * поэтому на экране упражнения есть ещё и кнопка.
 */
/** Был ли настоящий жест: мышь, клавиатура, палец.

    Указатель рукой сюда не входит и войти не может: клик делает наш JS по координатам
    MediaPipe, событие синтетическое (`isTrusted: false`), а браузер открывает звук только
    по настоящему. Проверяем не только свой флаг, но и `navigator.userActivation` — он
    говорит правду, даже если жест случился на другом экране.
*/
export function hasRealGesture() {
  if (gestureSeen.value) return true;
  try {
    const activation = navigator && navigator.userActivation;
    if (activation && activation.hasBeenActive) return true;
  } catch { /* нет такого API — верим своему флагу */ }
  return false;
}

export function watchFirstGesture() {
  const events = ['pointerdown', 'keydown', 'touchstart'];
  const handler = () => {
    unlockAudio({ gesture: true });
    // Жест был — дальше браузер звук не блокирует. Даже если контекст ещё не в running
    // (нет звукового устройства, тихий режим), подсказки уже разблокированы жестом:
    // второй раз кнопку не показываем.
    soundUnlocked.value = true;
    gestureSeen.value = true;
    for (const name of events) window.removeEventListener(name, handler, true);
  };
  for (const name of events) window.addEventListener(name, handler, true);
}

/** Разблокировать по нажатию кнопки: то же самое, но по явному действию.

    Возвращает `false`, если нажатие было ненастоящим (указатель рукой): тогда звук не
    откроется, и экран должен сказать, что нажать надо мышью или клавишей, а не молчать.
*/
export function unlockByButton() {
  if (!hasRealGesture()) {
    speechProblem.value = 'no-gesture';
    return false;
  }
  unlockAudio({ gesture: true });
  soundUnlocked.value = true;
  speechProblem.value = '';
  // Короткая проверка вслух: если браузер и тут молчит — значит нет голоса в системе.
  say('Звук включён', 'ru-RU');
  return soundUnlocked.value;
}

/** Мягкий колокольчик: основной тон + обертоны с затуханием. */
export function chime(partials = [[880, 1], [1320, 0.5]], dur = 0.45, gain = 0.1) {
  if (!enabled) return;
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

/* Числа словами по-русски: считаем «один, два, три», а не «one, two, three» —
   тем же голосом, что и подсказки. */
const RU_UNITS = ['', 'один', 'два', 'три', 'четыре', 'пять', 'шесть', 'семь', 'восемь', 'девять'];
const RU_TEENS = ['десять', 'одиннадцать', 'двенадцать', 'тринадцать', 'четырнадцать',
  'пятнадцать', 'шестнадцать', 'семнадцать', 'восемнадцать', 'девятнадцать'];
const RU_TENS = ['', '', 'двадцать', 'тридцать', 'сорок', 'пятьдесят', 'шестьдесят',
  'семьдесят', 'восемьдесят', 'девяносто'];
const RU_HUNDREDS = ['', 'сто', 'двести', 'триста', 'четыреста', 'пятьсот', 'шестьсот',
  'семьсот', 'восемьсот', 'девятьсот'];

/** Число словами по-русски: 1 → «один», 21 → «двадцать один», 105 → «сто пять». */
export function ruNumber(value) {
  const n = Math.abs(Math.round(Number(value) || 0));
  if (n === 0) return 'ноль';
  if (n >= 1000) return String(value);          // такие числа голосом не считаем
  const parts = [];
  const hundreds = Math.floor(n / 100);
  const rest = n % 100;
  if (hundreds) parts.push(RU_HUNDREDS[hundreds]);
  if (rest >= 10 && rest < 20) {
    parts.push(RU_TEENS[rest - 10]);
  } else {
    const tens = Math.floor(rest / 10);
    const units = rest % 10;
    if (tens) parts.push(RU_TENS[tens]);
    if (units) parts.push(RU_UNITS[units]);
  }
  return parts.join(' ');
}

/* Один и тот же голос для подсказок и счёта: берём русский голос из списка браузера
   и подставляем его в каждую фразу. Список может быть ещё пустым (голоса грузятся
   асинхронно), поэтому неудачный поиск не запоминаем.

   Локальный голос (Милена и подобные) важнее сетевого («Google русский»): сетевой без
   интернета или за корпоративным прокси молчит без всякой ошибки — фраза просто не
   звучит, и это выглядит как «звука нет». Поэтому `localService: false` — последний
   выбор, а не первый. */
let russianVoice = null;

function pickVoice(lang) {
  const synth = window.speechSynthesis;
  if (!synth || typeof synth.getVoices !== 'function') return null;
  if (!lang.startsWith('ru')) return null;
  if (russianVoice) return russianVoice;
  const voices = (synth.getVoices() || []).filter((v) => /^ru([-_]|$)/i.test((v && v.lang) || ''));
  if (!voices.length) return null;
  const found = voices.find((v) => v.localService !== false) || voices[0];
  if (found) russianVoice = found;
  return found || null;
}

/* ---------- путь 1: свой сервер синтезирует WAV ----------

   Адрес берём из настроек: если сервер задан — его, иначе свой же (страницу отдал
   локальный сервер, значит `/api/speech` рядом). Настройки читаем прямо из
   localStorage, а не через стор: `sound.js` подключается из сторов, и обратный импорт
   замкнул бы круг.
*/
let speechPath = 'browser';     // 'browser' — по умолчанию, 'server' — если сервер умеет
let voiceSource = null;         // что играет сейчас (AudioBufferSourceNode)
let voiceToken = 0;             // отмена: побеждает последняя фраза

function speechEndpoint(text) {
  let base = '';
  let token = '';
  try {
    const raw = localStorage.getItem('fitaura.settings');
    const cfg = raw ? JSON.parse(raw) : null;
    base = (cfg && cfg.serverUrl) ? String(cfg.serverUrl).replace(/\/+$/, '') : '';
    token = (cfg && cfg.token) ? String(cfg.token).trim() : '';
  } catch { /* настроек нет — значит свой сервер */ }
  return {
    url: `${base}/api/speech?text=${encodeURIComponent(text)}`,
    token,
  };
}

/** Снять и серверную, и браузерную фразу: общая отмена. */
function cancelVoicePhrase() {
  voiceToken += 1;
  stopVoiceAudio();
}

let probeStarted = false;
let probePromise = null;

/**
 * Узнать, умеет ли сервер синтезировать речь.
 *
 * Спрашиваем до первой фразы и без жеста: звук не нужен, нужен только ответ «есть WAV
 * или нет». Пока ответа нет, говорим браузером — это синхронно и ничего не ломает;
 * как только сервер подтвердил, дальше все фразы идут через него.
 */
export function probeServerSpeech() {
  if (probePromise) return probePromise;
  if (probeStarted && speechPath === 'server') return Promise.resolve('server');
  probeStarted = true;
  probePromise = (async () => {
    const { url, token } = speechEndpoint('проверка');
    try {
      const res = await fetch(url, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      const type = res.headers.get('Content-Type') || '';
      speechPath = res.ok && /audio|octet-stream/i.test(type) ? 'server' : 'browser';
    } catch {
      speechPath = 'browser';
    }
    return speechPath;
  })();
  return probePromise;
}

/** Остановить звучащую фразу: своя отмена, а не поломка. */
function stopVoiceAudio() {
  if (!voiceSource) return;
  try { voiceSource.onended = null; voiceSource.stop(); } catch { /* уже остановилась */ }
  voiceSource = null;
}

/**
 * Проиграть фразу, синтезированную сервером. `true` — звук пошёл.
 * `onEnd` зовётся, когда фраза договорена (нужно `saySequence`).
 */
async function playServerAudio(text, { onEnd = null } = {}) {
  const ac = audioCtx();
  if (!ac) return false;
  const { url, token } = speechEndpoint(text);
  let res;
  try {
    res = await fetch(url, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
  } catch {
    return false;
  }
  if (!res.ok) return false;
  // SPA-фолбэк отдаёт index.html с кодом 200: проверяем, что это правда звук
  const type = res.headers.get('Content-Type') || '';
  if (!/audio|octet-stream/i.test(type)) return false;
  let audio;
  try {
    audio = await ac.decodeAudioData(await res.arrayBuffer());
  } catch {
    return false;
  }
  if (ac.state === 'suspended') {
    try { ac.resume(); } catch { /* нет устройства — молчим */ }
  }
  stopVoiceAudio();
  const src = ac.createBufferSource();
  src.buffer = audio;
  src.connect(ac.destination);
  if (onEnd) src.onended = () => onEnd();
  try { src.start(); } catch { return false; }
  voiceSource = src;
  speechWorked.value = true;
  speechBlocked.value = false;
  speechProblem.value = '';
  return true;
}

/* ---------- произнесение фразы: попытки, отмена, честный диагноз ----------

   Chrome умеет молча проглотить фразу — особенно сразу после `cancel()` и особенно пока
   список голосов не подгрузился (первый `getVoices()` на свежей странице пуст, голоса
   приходят событиями `voiceschanged` спустя секунду). Поэтому одной попытки мало:

   - ждём `onstart` SPEECH_WATCHDOG_MS; не дождались и синтезатор не занят — пробуем ещё
     раз (до SPEECH_ATTEMPTS попыток с паузой RETRY_GAP_MS): к второй попытке голоса уже
     загружены, и фраза обычно звучит;
   - `canceled` и `interrupted` в `onerror` — это наша же отмена (`stopSpeaking()` при
     переходе между шагами), а не поломка: такие фразы не повторяем и проблемой не считаем;
   - проблему объявляем только когда все попытки выдохлись, и различаем две причины:
     `no-voice` — голоса в системе есть, но русского среди них нет; `silent` — браузер
     молчит, хотя голос есть (или списка голосов нет вовсе).
*/
const SPEECH_WATCHDOG_MS = 1000;
const SPEECH_ATTEMPTS = 3;
const RETRY_GAP_MS = 450;
const SPEAK_AFTER_CANCEL_MS = 80;   // пауза между cancel() и speak(): иначе фраза теряется

/** Фразы, которые сейчас в синтезаторе: по ним отмена отличается от поломки. */
const inflight = new Set();

function allVoices() {
  const synth = window.speechSynthesis;
  if (!synth || typeof synth.getVoices !== 'function') return [];
  try { return synth.getVoices() || []; } catch { return []; }
}

function ruVoices() {
  return allVoices().filter((v) => /^ru([-_]|$)/i.test((v && v.lang) || ''));
}

/** Пометить всё, что сейчас в очереди, как снятое нами: повторов и диагнозов не будет. */
function cancelInflight() {
  for (const utter of inflight) utter.__cancelled = true;
  inflight.clear();
}

/** Разбудить синтезатор: после `cancel()` Chrome умеет остаться в `paused`.
    В этом состоянии `speak()` принимает фразу и никогда её не произносит — ровно то,
    что выглядит как «кнопка не работает». Поэтому перед каждой фразой снимаем паузу. */
function wakeSynth() {
  const synth = window.speechSynthesis;
  if (!synth) return;
  try {
    if (synth.paused && typeof synth.resume === 'function') synth.resume();
  } catch { /* ignore */ }
}

/** Собрать фразу: голос выбирается заново на каждой попытке — к второй он уже есть. */
function makeUtterance(text, lang = 'ru-RU') {
  const utter = new window.SpeechSynthesisUtterance(text);
  utter.lang = lang;
  const voice = pickVoice(lang);
  if (voice) utter.voice = voice;                // тот же голос, что у подсказок
  utter.rate = lang.startsWith('ru') ? 1.0 : 1.05;
  utter.pitch = 1.02;
  utter.volume = 0.92;
  return utter;
}

/**
 * Почему речь не пошла: '' — пока не знаем, 'no-voice' — нет русского голоса,
 * 'silent' — голос есть (или список пуст), но браузер молчит.
 */
function diagnoseSilence() {
  if (!hasRealGesture()) return 'no-gesture';
  const all = allVoices();
  if (all.length && !ruVoices().length) return 'no-voice';
  return 'silent';
}

/**
 * Произнести фразу с повторами. `onEnd` зовётся, только когда фраза действительно
 * прозвучала: цепочка `saySequence` на неудаче останавливается, а не глотает паузы.
 */
function speakPhrase(build, { onEnd = null } = {}) {
  const synth = window.speechSynthesis;
  if (!synth) return;
  let attempt = 0;
  let done = false;

  const finish = (ok) => {
    if (done) return;
    done = true;
    if (ok && onEnd) onEnd();
  };

  const giveUp = () => {
    if (done) return;
    /* Звука нет, а настоящего жеста не было — значит его и не будет: рукой браузер звук
       не открывает. Это не поломка голоса, но и не повод молчать: экран скажет нажать
       мышью или клавишей. */
    if (!hasRealGesture()) { speechProblem.value = 'no-gesture'; finish(false); return; }
    speechBlocked.value = true;
    speechProblem.value = diagnoseSilence();
    finish(false);
  };

  const retry = () => {
    if (done) return;
    /* `synth.speaking` бывает залипшим: фразу сняли, а флаг остался. Верить ему нельзя —
       иначе мы решаем «всё звучит» и не пробуем снова, а человек слышит тишину. Поэтому
       перед повтором снимаем очередь целиком (наши фразы уже помечены как отменённые) и
       ставим паузу, чтобы движок успел освободиться. */
    if (synth.speaking || synth.pending) {
      cancelInflight();
      try { synth.cancel(); } catch { /* ignore */ }
    }
    if (attempt < SPEECH_ATTEMPTS) {
      setTimeout(() => { if (!done) attemptOnce(); }, RETRY_GAP_MS);
      return;
    }
    giveUp();
  };

  const attemptOnce = () => {
    if (done || (typeof window === 'undefined') || !window.speechSynthesis) return;
    attempt += 1;
    let utter = null;
    try { utter = build(); } catch { utter = null; }
    if (!utter) { giveUp(); return; }
    inflight.add(utter);

    let started = false;
    const watchdog = setTimeout(() => {
      if (started || done || utter.__cancelled) return;
      inflight.delete(utter);
      retry();
    }, SPEECH_WATCHDOG_MS);

    utter.onstart = () => {
      started = true;
      clearTimeout(watchdog);
      speechWorked.value = true;
      speechBlocked.value = false;
      speechProblem.value = '';
    };
    utter.onend = () => {
      clearTimeout(watchdog);
      inflight.delete(utter);
      finish(true);
    };
    utter.onerror = (ev) => {
      clearTimeout(watchdog);
      inflight.delete(utter);
      const name = String((ev && ev.error) || '');
      // наша же отмена: фраза не зазвучала не из-за голоса
      if (utter.__cancelled || name === 'canceled' || name === 'interrupted') { finish(false); return; }
      retry();
    };

    wakeSynth();
    try {
      synth.speak(utter);
    } catch {
      retry();
    }
  };

  attemptOnce();
}

function sayBrowser(text, lang = 'ru-RU') {
  const synth = window.speechSynthesis;
  if (!synth || typeof window.SpeechSynthesisUtterance !== 'function') return;
  const speakIt = () => speakPhrase(() => makeUtterance(text, lang));
  // Очередь занята застрявшей фразой: снимаем её (и помечаем своей), иначе новая не зазвучит.
  if (synth.speaking || synth.pending) {
    cancelInflight();
    try { synth.cancel(); } catch { /* ignore */ }
    // `cancel()` и `speak()` в одном такте Chrome иногда глотает: даём движку вдохнуть
    setTimeout(speakIt, SPEAK_AFTER_CANCEL_MS);
    return;
  }
  wakeSynth();
  speakIt();
}

/**
 * Сказать фразу: сначала сервер (системный голос macOS), потом браузер.
 *
 * Если сервер умеет синтезировать — остаёмся на нём: звук одинаковый и не зависит от
 * капризов Web Speech API. Не умеет — запоминаем это и дальше говорим браузером.
 */
function say(text, lang = 'ru-RU') {
  if (!enabled || !text) return;
  if (speechPath !== 'server') { sayBrowser(text, lang); return; }
  const token = ++voiceToken;
  stopVoiceAudio();
  playServerAudio(text).then((ok) => {
    if (ok) return;
    if (token !== voiceToken) return;          // фразу уже перебили другой
    speechPath = 'browser';                    // сервер передумал — дальше браузером
    sayBrowser(text, lang);
  });
}

/**
 * Несколько фраз подряд: каждая начинается, когда договорена предыдущая.
 *
 * Обычный `say()` обрывает текущую речь, поэтому для инструкции из нескольких
 * предложений нужен свой порядок. Пауза между фразами даёт человеку вдохнуть и
 * не превращает инструкцию в скороговорку. Если синтезатора нет — молча выходим:
 * подсказки и без голоса видны на экране. Новая последовательность отменяет прежнюю.
 */
let sequenceToken = 0;

export function saySequence(phrases, gap = 320) {
  const list = (phrases || []).filter(Boolean).map(String);
  if (!enabled || !list.length) return;
  sequenceToken += 1;
  const token = sequenceToken;
  cancelInflight();
  cancelVoicePhrase();
  const synth = window.speechSynthesis;
  if (synth) {
    try { synth.cancel(); } catch { /* ignore */ }
  }

  const next = (i) => {
    if (token !== sequenceToken) return;
    setTimeout(() => sayNext(i + 1), gap);
  };

  const sayNext = (i) => {
    if (i >= list.length || token !== sequenceToken) return;
    const text = list[i];
    if (speechPath !== 'server') {
      speakPhrase(() => makeUtterance(text, 'ru-RU'), { onEnd: () => next(i) });
      return;
    }
    voiceToken += 1;
    const mine = voiceToken;
    playServerAudio(text, { onEnd: () => { if (token === sequenceToken) next(i); } })
      .then((ok) => {
        if (ok) { speechPath = 'server'; return; }
        if (token !== sequenceToken || mine !== voiceToken) return;
        speechPath = 'browser';
        speakPhrase(() => makeUtterance(text, 'ru-RU'), { onEnd: () => next(i) });
      });
  };

  sayNext(0);
}

/** Проверить голос по кнопке: показать, что слышно, и освежить диагноз.

    Сначала колокольчик: он идёт через Web Audio, без всякого синтеза. Услышали звон, а
    голоса нет — значит дело в синтезаторе; не услышали ничего — звук выключен у сайта
    или в системе. Без такого разделения «не работает» ничего не говорит о причине. */
export function testSpeech() {
  speechWorked.value = false;
  speechBlocked.value = false;
  speechProblem.value = '';
  if (!hasRealGesture()) {
    // нажали рукой: браузер такую активацию не считает, звук не откроется
    speechProblem.value = 'no-gesture';
    return;
  }
  unlockAudio({ gesture: true });
  chime([[880, 1], [1320, 0.5]], 0.5, 0.14);
  // если сервер ещё не проверяли — проверяем и говорим после ответа
  probeServerSpeech().then(() => {
    setTimeout(() => say('Проверка звука. Один, два, три.', 'ru-RU'), 620);
  });
}

/** Что видит браузер: для страницы настроек и диагностики. */
export function voiceReport() {
  const synth = window.speechSynthesis;
  const all = allVoices();
  const ru = all.filter((v) => /^ru([-_]|$)/i.test((v && v.lang) || ''));
  const local = ru.find((v) => v.localService !== false) || null;
  const chosen = local || ru[0] || null;
  return {
    total: all.length,
    russian: ru.length,
    name: (chosen && chosen.name) || '',
    lang: (chosen && chosen.lang) || '',
    local: Boolean(local),
    paused: Boolean(synth && synth.paused),
    speaking: Boolean(synth && synth.speaking),
    pending: Boolean(synth && synth.pending),
    worked: speechWorked.value,
    problem: speechProblem.value,
    path: speechPath,                       // 'server' | 'browser' | ''
  };
}

/** Замолчать: ушли с экрана — инструкция не должна договаривать в пустоту.

    Это наша отмена, а не поломка звука: снятые фразы помечаются, чтобы ни повторы,
    ни диагноз «нет голоса» из них не выросли. */
export function stopSpeaking() {
  sequenceToken += 1;                   // хвост последовательности больше не пойдёт
  cancelVoicePhrase();
  cancelInflight();
  const synth = window.speechSynthesis;
  if (!synth) return;
  try { synth.cancel(); } catch { /* ignore */ }
}

export const soundPose = (step = 0) => {
  const f = poseFreq(step);
  // та же нота, что держал тон удержания: поза поймана — она и звенит
  chime([[f, 1], [f * 1.5, 0.45], [f * 2, 0.2]], 0.45, 0.1);
};
export const soundRep = () => chime([[880, 1], [1320, 0.4]], 0.18, 0.06);
export const soundWarn = () => chime([[196, 1]], 0.14, 0.05);
export const sayNumber = (n) => say(ruNumber(n), 'ru-RU');
export const sayHint = (text) => say(text, 'ru-RU');

/* Фразы ведения тренировки: «Перерыв» на отдыхе, название упражнения в его начале
   и «Продолжаем. Отжимания» — когда вернулись с отдыха. Имя упражнения передаётся
   сюда аргументом, чтобы экран не склеивал фразы сам: «Продолжаем.» и название
   звучат одним предложением, а не двумя обрывками. Это не техника, а ведение —
   короткие команды говорятся всегда, когда включён звук. */
export function leadPhrase(name, fromRest = false) {
  const title = name ? String(name) : '';
  if (!fromRest) return title;
  return title ? `Продолжаем. ${title}` : 'Продолжаем';
}

export const sayRest = () => say('Перерыв', 'ru-RU');
export const sayExercise = (name) => say(leadPhrase(name), 'ru-RU');
export const sayContinue = (name) => say(leadPhrase(name, true), 'ru-RU');

/* ---------- тон удержания позы ----------
   Пока поза закрашивается, звучит ровный тон; у каждой следующей позы он выше.
   Пентатоника C-мажор: без полутонов, поэтому подъём звучит спокойно, а не
   «сиреной». Тон начинается, когда условия позы выполнены (плитка начала
   закрашиваться), и гаснет, когда поза поймана или сорвалась. */

const POSE_SCALE = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5]; // C5 D5 E5 G5 A5 C6
const HOLD_GAIN = 0.05;

let holdBase = null;      // основной тон
let holdOver = null;      // октава выше — чуть-чуть, для тепла
let holdGain = null;      // общая громкость: плавно поднимаем и опускаем
let holdOn = false;

/** Частота тона для позы: 1-я — нижняя, каждая следующая выше. */
export function poseFreq(step) {
  const index = Math.min(Math.max(Number(step) || 0, 0), POSE_SCALE.length - 1);
  return POSE_SCALE[index];
}

function ensureHold() {
  if (holdBase) return true;
  const ac = audioCtx();
  if (!ac) return false;
  holdGain = ac.createGain();
  holdGain.gain.value = 0;
  holdGain.connect(ac.destination);
  const make = (freq, weight) => {
    const osc = ac.createOscillator();
    const g = ac.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    g.gain.value = weight;
    osc.connect(g).connect(holdGain);
    osc.start();
    return osc;
  };
  holdBase = make(POSE_SCALE[0], 0.8);
  holdOver = make(POSE_SCALE[0] * 2, 0.16);
  return true;
}

/** Держим тон для позы `step` (можно звать каждый кадр — лишнего не делает). */
export function holdTone(step = 0) {
  if (!enabled) {
    stopHoldTone(0.02);
    return;
  }
  if (!ensureHold()) return;
  const ac = audioCtx();
  if (!ac) return;
  const freq = poseFreq(step);
  const t = ac.currentTime;
  holdBase.frequency.setTargetAtTime(freq, t, 0.03);
  holdOver.frequency.setTargetAtTime(freq * 2, t, 0.03);
  holdGain.gain.setTargetAtTime(HOLD_GAIN, t, 0.05);
  holdOn = true;
}

/** Погасить тон: поза поймана, сорвалась или камера выключилась. */
export function stopHoldTone(fade = 0.09) {
  if (!holdGain || !holdOn) return;
  const ac = audioCtx();
  if (ac) holdGain.gain.setTargetAtTime(0, ac.currentTime, Math.max(0.01, fade));
  holdOn = false;
}

