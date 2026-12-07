/* Голос приложения: tiny-voca-ru целиком в браузере.

   Модель и её фронтенд живут на Hugging Face (демонстрация `egnch/tiny-voca-ru-demo`,
   Apache-2.0), синтез идёт в отдельном Worker'е (см. `tiny-voca-worker.js`) — главный
   поток остаётся камере и скелету. Сервер в озвучке не участвует вовсе: текст никуда
   не уходит.

   Загрузка тяжёлая (~35 МБ в первый раз: Pyodide, фонетизатор, модель и модель
   ударений), поэтому она начинается на стартовой странице, показывает прогресс и
   кэшируется браузером — со второго запуска модель берётся из Cache API.

   Наружу отсюда — три вещи: `loadVoice()` (загрузить один раз), `speakSentences()`
   (синтез фразы по предложениям, с потоковой отдачей) и `voiceState` (состояние для
   интерфейса: грузится, готов, ошибка). */
import { ref } from 'vue';

/** Состояние загрузки: { stage: 'idle'|'loading'|'ready'|'error', text, progress, voices }. */
export const voiceState = ref({ stage: 'idle', text: '', progress: null, voices: [] });

const WORKER_URL = new URL('./tiny-voca-worker.js', import.meta.url);
const VOICE_INDEX = { F: 0, M: 1 };       // порядок голосов в config.json
export const DEFAULT_VOICE = 'M';

let worker = null;
let loadPromise = null;
let counter = 0;
const pending = new Map();                 // id → { onSentence, resolve, reject }

function startWorker() {
  if (worker) return worker;
  // обычный (не модульный) воркер: Pyodide и ONNX Runtime подключаются через importScripts
  worker = new Worker(WORKER_URL);
  worker.onmessage = ({ data }) => {
    const type = data && data.type;
    if (type === 'status') {
      voiceState.value = {
        ...voiceState.value,
        stage: 'loading',
        text: data.text || '',
        progress: typeof data.progress === 'number' ? data.progress : null,
      };
      return;
    }
    if (type === 'ready') {
      voiceState.value = { stage: 'ready', text: '', progress: 1, voices: data.voices || [] };
      return;
    }
    const job = pending.get(data.id);
    if (!job) return;
    if (type === 'sentence') {
      if (job.onSentence) job.onSentence(data);
      return;
    }
    if (type === 'done') {
      pending.delete(data.id);
      job.resolve(true);
      return;
    }
    if (type === 'error') {
      pending.delete(data.id);
      job.reject(new Error(data.message || 'ошибка синтеза'));
    }
  };
  worker.onerror = (event) => {
    voiceState.value = { stage: 'error', text: String(event.message || 'воркер не поднялся'),
      progress: null, voices: [] };
  };
  return worker;
}

/** Загрузить голос один раз за сессию. Повторные вызовы ждут тот же промис. */
export function loadVoice() {
  if (loadPromise) return loadPromise;
  loadPromise = new Promise((resolve, reject) => {
    if (typeof Worker !== 'function') {
      voiceState.value = { stage: 'error', text: 'воркеры недоступны', progress: null, voices: [] };
      reject(new Error('нет Worker'));
      return;
    }
    const w = startWorker();
    voiceState.value = { stage: 'loading', text: 'Загрузка голоса', progress: null, voices: [] };
    const onMessage = ({ data }) => {
      if (data.type === 'ready') {
        w.removeEventListener('message', onMessage);
        resolve(voiceState.value);
      } else if (data.type === 'error') {
        w.removeEventListener('message', onMessage);
        voiceState.value = { stage: 'error', text: data.message || 'ошибка загрузки',
          progress: null, voices: [] };
        reject(new Error(data.message || 'ошибка загрузки'));
      }
    };
    w.addEventListener('message', onMessage);
    w.postMessage({ type: 'load' });
  });
  return loadPromise;
}

/**
 * Синтезировать фразу и отдать её по предложениям.
 * `onSentence({ audio, sampleRate, index, total })` зовётся, как только готов очередной
 * кусок, — звук начинается, не дожидаясь конца фразы.
 */
export function speakSentences(text, { voice = DEFAULT_VOICE, speed = 1, onSentence = null } = {}) {
  const w = startWorker();
  counter += 1;
  const id = counter;
  return new Promise((resolve, reject) => {
    pending.set(id, { onSentence, resolve, reject });
    w.postMessage({ type: 'speak', id, text, voice: VOICE_INDEX[voice] ?? VOICE_INDEX[DEFAULT_VOICE], speed });
  });
}

/** Сколько сейчас в очереди незавершённых синтезов (для отмены). */
export function busyVoice() {
  return pending.size > 0;
}
