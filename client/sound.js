/* Звук: колокольчик и голос через Web Audio.

   Говорит **голосовая модель tiny-voca-ru прямо в браузере** (`voice/index.js`): 4.5 млн
   параметров, 24 кГц, считается в Worker'е через ONNX Runtime Web, ассеты — из открытой
   демонстрации на Hugging Face. Сервер и браузерный `speechSynthesis` в озвучке не
   участвуют: текст никуда не уходит, а голос одинаковый на любой машине.

   Модель грузится со стартовой страницы; пока её нет, приложение **молчит** — подсказки и
   без голоса видны на экране, а `voiceLabel` честно говорит, на каком этапе загрузка.
   Запасного синтезатора нет намеренно: он звучал по-разному на разных системах и молчал
   там, где Web Audio работает исправно.

   Браузер не даёт звук до первого действия пользователя: `AudioContext` висит в
   `suspended`. Камера поднимается сама, поэтому первое настоящее действие ловит
   `watchFirstGesture()`. Отдельной кнопки «включить звук» в интерфейсе нет: звук
   открывает любой настоящий клик или клавиша, в том числе «Продолжить» на знакомстве. */
import { computed, ref, watch } from 'vue';
import { reportError } from './diagnostics.js';
import { DEFAULT_VOICE, loadVoice, speakSentences, voiceState } from './voice/index.js';
import { useSettingsStore } from './stores/settings.js';

let ctx = null;
let enabled = true;

/** Звук разблокирован: контекст запущен, жест был. */
export const soundUnlocked = ref(false);
/* Настоящий жест уже случился (`pointerdown`/`keydown`/`touchstart` где угодно в
   приложении) — значит браузер звук больше не блокирует. Человеку, который управляет
   только рукой, звук не откроется никогда: указатель живёт на синтетических событиях, а
   они активации не дают. */
export const gestureSeen = ref(false);
/* Речь действительно зазвучала: фраза сыграла при запущенном `AudioContext`. Жест — не
   гарантия: без него браузер держит контекст в `suspended`, буферы ставятся в очередь и
   молчат. Пока это false, экраны объясняют, почему речи нет. */
export const speechWorked = ref(false);
/** Речь пытались включить, но браузер молчит — экран покажет причину. */
export const speechBlocked = ref(false);
/** Почему молчит: '' — не знаем, 'no-gesture' — нажали рукой, 'model' — модель не ответила. */
export const speechProblem = ref('');

/* Модель речи перешла в ошибку — это тоже пойманный сбой, его видно в диагностике. */
watch(voiceState, (state) => {
  if (state && state.stage === 'error') reportError('голос', state.text || 'модель речи не загрузилась');
}, { deep: true });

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
 * Звук у нас весь через Web Audio (голос модели и колокольчик), а `AudioContext` до
 * настоящего действия пользователя висит в `suspended` — поэтому `resume()` зовём
 * только по жесту. Браузерный синтезатор речи не используется вовсе, прогревать нечего.
 */
export function unlockAudio({ gesture = false } = {}) {
  const ac = audioCtx();
  if (!ac) return ac;
  if (gesture && ac.state !== 'running') {
    try { ac.resume(); } catch { /* нет устройства — молчим */ }
  }
  if (ac.state === 'running') soundUnlocked.value = true;
  return ac;
}

/**
 * Поймать первый настоящий жест и разблокировать звук.
 *
 * Слушаем то, что считается активацией пользователя (`pointerdown`, `keydown`,
 * `touchstart`), один раз: дальше контекст остаётся запущенным на всю сессию.
 * Синтетические клики указателя рукой сюда не относятся — они не дают активации.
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
    // (нет звукового устройства, тихий режим), подсказки уже разблокированы жестом.
    soundUnlocked.value = true;
    gestureSeen.value = true;
    for (const name of events) window.removeEventListener(name, handler, true);
  };
  for (const name of events) window.addEventListener(name, handler, true);
}

/** Разблокировать по явному действию (`unlockByButton` сохранён для экранов и тестов).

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

/* ---------- голос модели tiny-voca-ru прямо в браузере ----------

   Модель (4.5 млн параметров, 24 кГц) и её фонетический фронтенд приезжают из открытой
   демонстрации на Hugging Face и считаются в Worker'е — сервер в озвучке не участвует,
   текст никуда не уходит (см. `voice/index.js`). Загрузка начинается на стартовой
   странице; пока модель едет, приложение молчит, а как только движок готов — говорит
   без перезагрузки. Запасного синтезатора нет: голос один и тот же на любой машине.
*/
let speechPath = 'browser';     // 'local' — модель загружена, 'browser' — ещё молчим
let voiceSource = null;         // что играет сейчас (AudioBufferSourceNode)
let voiceToken = 0;             // отмена: побеждает последняя фраза
let voiceQueueEnd = 0;          // до какого времени занята очередь предложений

/** Состояние голоса для интерфейса: грузится, готов, ошибка. */
export const voiceStatus = voiceState;

/** Что за голос звучит: одна строка для человека (стартовая страница). */
export const voiceLabel = computed(() => {
  const st = voiceStatus.value;
  if (st.stage === 'ready') {
    let name = DEFAULT_VOICE;
    try { name = useSettingsStore().voiceLabel; } catch { /* настроек ещё нет */ }
    return `голос: tiny-voca-ru · ${name}`;
  }
  if (st.stage === 'error') return 'голос: не загрузился';
  if (st.stage === 'loading') {
    const percent = typeof st.progress === 'number' ? ` · ${Math.round(st.progress * 100)} %` : '';
    return `${(st.text || 'загрузка голоса').toLowerCase()}${percent}`;
  }
  return 'голос загружается…';
});

let warmPromise = null;

/**
 * Загрузить голос: модель, фонетизатор и модели ударений. Зовётся со стартовой страницы
 * и из первого `say()`, повторные вызовы ждут тот же промис.
 */
export function warmVoice() {
  if (warmPromise) return warmPromise;
  warmVoiceState.value = true;
  warmPromise = loadVoice()
    .then(() => { speechPath = 'local'; return 'local'; })
    .catch(() => { speechPath = 'browser'; return 'browser'; });
  return warmPromise;
}

/* Флаг «голос уже просили загрузить»: по нему `say()` не запускает загрузку дважды. */
const warmVoiceState = ref(false);

/* Что звучит прямо сейчас: подсказка к позе или другая фраза. Нужен, чтобы поза,
   которую человек всё-таки взял, обрывала именно подсказку, а не счёт повторов. */
let hintSpeaking = false;

/** Снять текущую фразу: и звук, и её место в очереди (токен обрывает поздние куски). */
function cancelVoicePhrase() {
  voiceToken += 1;
  stopVoiceAudio();
}

/** Остановить звучащую фразу: своя отмена, а не поломка. */
function stopVoiceAudio() {
  if (!voiceSource) return;
  try { voiceSource.onended = null; voiceSource.stop(); } catch { /* уже остановилась */ }
  voiceSource = null;
}

/**
 * Проиграть фразу локальной моделью.
 *
 * Возвращает 'ok' — звук пошёл, 'closed' — контекст закрыт без жеста (буферы поставлены,
 * но человек их не услышит), 'fail' — синтез не удался.
 *
 * Предложения модели приходят по одному; каждое ставим в очередь сразу за предыдущим,
 * чтобы между ними не было щели (тот же приём, что в демонстрации модели).
 * `onEnd` зовётся, когда договорено последнее.
 */
async function playLocalAudio(text, { onEnd = null } = {}) {
  const ac = audioCtx();
  if (!ac) return 'fail';
  if (ac.state === 'suspended') {
    try { ac.resume(); } catch { /* нет устройства — молчим */ }
  }
  stopVoiceAudio();
  const token = voiceToken;
  let played = 0;
  let scheduleAt = 0;
  const total = { count: 0 };
  try {
    await speakSentences(text, {
      voice: currentVoice(),
      onSentence: (chunk) => {
        if (token !== voiceToken) return;               // фразу перебили — новые куски молчат
        total.count = chunk.total || 1;
        const buffer = ac.createBuffer(1, chunk.audio.length, chunk.sampleRate || 24000);
        buffer.getChannelData(0).set(chunk.audio);
        const src = ac.createBufferSource();
        src.buffer = buffer;
        src.connect(ac.destination);
        const lead = Math.max(scheduleAt, ac.currentTime + 0.05);
        src.start(lead);
        scheduleAt = lead + buffer.duration;
        played += 1;
        voiceSource = src;
        src.onended = () => {
          if (token !== voiceToken) return;
          if (played >= total.count && onEnd) onEnd();
        };
      },
    });
  } catch {
    return 'fail';
  }
  if (!played) return 'fail';
  voiceQueueEnd = scheduleAt;
  /* Контекст всё ещё закрыт — значит фразу никто не услышал: звук открывается только
     настоящим жестом. Врать «звук работает» нельзя, иначе экран уберёт кнопку
     «включить звук», а человек останется в тишине без выхода. */
  if (ac.state !== 'running') {
    speechWorked.value = false;
    speechBlocked.value = true;
    speechProblem.value = 'no-gesture';
    return 'closed';
  }
  speechWorked.value = true;
  speechBlocked.value = false;
  speechProblem.value = '';
  return 'ok';
}

/**
 * Сказать фразу моделью.
 *
 * Пока модель грузится, молчим: загрузку подталкиваем, а фразу не отправляем — иначе она
 * прозвучит неизвестно когда. Не удалось синтезировать — поднимаем флаг для интерфейса.
 */
function say(text) {
  hintSpeaking = false;              // новая фраза — уже не подсказка к позе
  if (!enabled || !text) return;
  if (speechPath !== 'local') {
    // модель ещё грузится: молчим, но загрузку подталкиваем — фраза прозвучит следующая
    if (!warmVoiceState.value) warmVoice();
    return;
  }
  const token = ++voiceToken;
  stopVoiceAudio();
  // фраза договорена — обрывать больше нечего
  playLocalAudio(text, { onEnd: () => { hintSpeaking = false; } }).then((status) => {
    if (status === 'ok' || token !== voiceToken) return;
    speechBlocked.value = true;
    // 'closed' разобрался внутри: причина «нет жеста», а не «модель не ответила»
    if (status !== 'closed') {
      speechProblem.value = 'model';
      reportError('голос', `фраза не прозвучала: ${text.slice(0, 60)}`);
    }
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
  cancelVoicePhrase();

  const next = (i) => {
    if (token !== sequenceToken) return;
    setTimeout(() => sayNext(i + 1), gap);
  };

  const sayNext = (i) => {
    if (i >= list.length || token !== sequenceToken) return;
    const text = list[i];
    if (speechPath !== 'local') {
      // модель ещё грузится: последовательность прерываем — иначе она «догонит» позже
      if (!warmVoiceState.value) warmVoice();
      return;
    }
    voiceToken += 1;
    playLocalAudio(text, { onEnd: () => { if (token === sequenceToken) next(i); } });
  };

  sayNext(0);
}

/** Проверить звук по кнопке: звон, затем фраза выбранным голосом.

    Звон идёт через Web Audio без всякого синтеза: услышали звон, а голоса нет — дело в
    модели (ещё грузится или не поднялась); не услышали ничего — звук выключен у сайта или
    в системе. */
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
  warmVoice().then((path) => {
    if (path !== 'local') {
      speechBlocked.value = true;
      speechProblem.value = 'model';
      reportError('голос', 'модель речи не загрузилась');
      return;
    }
    setTimeout(() => say('Проверка звука. Один, два, три.'), 620);
  });
}

/** Голос модели: выбранный в настройках (мужской или женский). */
function currentVoice() {
  try {
    return useSettingsStore().voice || DEFAULT_VOICE;
  } catch {
    return DEFAULT_VOICE;
  }
}

/** Что с голосом: для страницы настроек и диагностики. */
export function voiceReport() {
  const st = voiceStatus.value;
  const settings = useSettingsStore();
  return {
    stage: st.stage,                       // 'idle' | 'loading' | 'ready' | 'error'
    text: st.text || '',
    progress: st.progress,
    voices: st.voices || [],
    voice: settings.voice,                 // 'M' | 'F'
    voiceLabel: settings.voiceLabel,
    path: speechPath,                      // 'local' — модель готова, иначе 'browser'
    worked: speechWorked.value,
    problem: speechProblem.value,
  };
}

/** Замолчать: ушли с экрана — инструкция не должна договаривать в пустоту.

    Это наша отмена, а не поломка звука: снятые фразы помечаются, чтобы ни повторы,
    ни диагноз «нет голоса» из них не выросли. */
export function stopSpeaking() {
  sequenceToken += 1;                   // хвост последовательности больше не пойдёт
  cancelVoicePhrase();
}

export const soundPose = (step = 0) => {
  const f = poseFreq(step);
  // та же нота, что держал тон удержания: поза поймана — она и звенит
  chime([[f, 1], [f * 1.5, 0.45], [f * 2, 0.2]], 0.45, 0.1);
};
export const soundRep = () => chime([[880, 1], [1320, 0.4]], 0.18, 0.06);
export const soundWarn = () => chime([[196, 1]], 0.14, 0.05);
export const sayNumber = (n) => say(ruNumber(n), 'ru-RU');
export const sayHint = (text) => {
  say(text);
  // флаг ставим после `say`: он снимает его на входе, как и любая другая фраза
  hintSpeaking = Boolean(enabled && text && speechPath === 'local');
};

/**
 * Поза взята — подсказку к ней обрываем сразу.
 *
 * Договаривать «поднимите руки вверх» человеку, который уже поднял, бессмысленно: он
 * слышит команду к тому, что сделал, и начинает сомневаться, засчитали ли движение.
 * Чужие фразы (счёт повторов, ведение тренировки) не трогаем — у них свой смысл и темп.
 */
export function stopHint() {
  if (!hintSpeaking) return;
  hintSpeaking = false;
  cancelVoicePhrase();
}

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

