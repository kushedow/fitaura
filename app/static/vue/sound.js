/* Звук: колокольчик через Web Audio и голос через Web Speech API. */

let ctx = null;
let enabled = true;

export function setSoundEnabled(on) {
  enabled = on;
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

const NUM_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight',
  'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen',
  'seventeen', 'eighteen', 'nineteen', 'twenty'];

function say(text, lang) {
  if (!enabled || !text) return;
  const synth = window.speechSynthesis;
  if (!synth || typeof window.SpeechSynthesisUtterance !== 'function') return;
  try {
    const utter = new window.SpeechSynthesisUtterance(text);
    utter.lang = lang;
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

export const soundPose = () => chime([[880, 1], [1320, 0.5], [1760, 0.22]], 0.45, 0.1);
export const soundRep = () => chime([[880, 1], [1320, 0.4]], 0.18, 0.06);
export const soundWarn = () => chime([[196, 1]], 0.14, 0.05);
export const sayNumber = (n) => say(NUM_WORDS[n] || String(n), 'en-US');
export const sayHint = (text) => say(text, 'ru-RU');
