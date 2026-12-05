/* Звук: колокольчик через Web Audio и голос через Web Speech API. */

let ctx = null;
let enabled = true;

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

export function unlockAudio() {
  const ac = audioCtx();
  const synth = window.speechSynthesis;
  if (synth && typeof window.SpeechSynthesisUtterance === 'function') {
    try {
      const warm = new window.SpeechSynthesisUtterance(' ');
      warm.volume = 0;
      synth.speak(warm);
    } catch { /* нет синтезатора — молчим */ }
  }
  return ac;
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
   асинхронно), поэтому неудачный поиск не запоминаем. */
let russianVoice = null;

function pickVoice(lang) {
  const synth = window.speechSynthesis;
  if (!synth || typeof synth.getVoices !== 'function') return null;
  if (!lang.startsWith('ru')) return null;
  if (russianVoice) return russianVoice;
  const voices = synth.getVoices() || [];
  const found = voices.find((v) => /^ru([-_]|$)/i.test(v.lang));
  if (found) russianVoice = found;
  return found || null;
}

function say(text, lang) {
  if (!enabled || !text) return;
  const synth = window.speechSynthesis;
  if (!synth || typeof window.SpeechSynthesisUtterance !== 'function') return;
  try {
    const utter = new window.SpeechSynthesisUtterance(text);
    utter.lang = lang;
    const voice = pickVoice(lang);
    if (voice) utter.voice = voice;              // тот же голос, что у подсказок
    utter.rate = lang.startsWith('ru') ? 1.0 : 1.05;
    utter.pitch = 1.02;
    utter.volume = 0.92;
    if (synth.speaking || synth.pending) {
      synth.cancel();
      setTimeout(() => { try { synth.speak(utter); } catch { /* ignore */ } }, 80);
    } else {
      synth.speak(utter);
    }
  } catch { /* ignore */ }
}

/**
 * Несколько фраз подряд: каждая начинается, когда договорена предыдущая.
 *
 * Обычный `say()` обрывает текущую речь, поэтому для инструкции из нескольких
 * предложений нужен свой порядок. Пауза между фразами даёт человеку вдохнуть и
 * не превращает инструкцию в скороговорку. Если синтезатора нет — молча выходим:
 * подсказки и без голоса видны на экране.
 */
export function saySequence(phrases, gap = 320) {
  const list = (phrases || []).filter(Boolean).map(String);
  const synth = window.speechSynthesis;
  if (!enabled || !list.length || !synth || typeof window.SpeechSynthesisUtterance !== 'function') {
    return;
  }
  const run = (i) => {
    if (i >= list.length) return;
    let utter;
    try { utter = new window.SpeechSynthesisUtterance(list[i]); } catch { return; }
    utter.lang = 'ru-RU';
    const voice = pickVoice('ru-RU');
    if (voice) utter.voice = voice;
    utter.rate = 1.0;
    utter.pitch = 1.02;
    utter.volume = 0.92;
    utter.onend = () => setTimeout(() => run(i + 1), gap);
    utter.onerror = () => setTimeout(() => run(i + 1), gap);
    try { synth.speak(utter); } catch { /* ignore */ }
  };
  try { synth.cancel(); } catch { /* ignore */ }
  run(0);
}

/** Замолчать: ушли с экрана — инструкция не должна договаривать в пустоту. */
export function stopSpeaking() {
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

