/* Настройки приложения: голос тренера и управление жестами руки.

   Сервера здесь больше нет: приложение считает и говорит само, кадры никуда не уходят,
   распознавание идёт в браузере. Настроек две:

     voice     — каким голосом говорит модель tiny-voca-ru (мужской или женский);
     gestures  — управлять ли интерфейсом жестами руки (курсор, наведение, нажатие
                 удержанием, автолистание, пауза «скрещённые руки»). По умолчанию
                 **выключено**: на ноутбуке мышью и тачпадом привычнее, а камера
                 всё равно работает — распознавание упражнений от этого не зависит;
    overlay   — насколько затемнять кадр камеры на экране упражнения (0…1, по умолчанию
                 0.5): поверх видео лежит чёрный слой, и скелет, подсказки и счёт читаются
                 лучше. На распознавание не влияет — это только показ.

   Хранение — `localStorage`: это настройка машины, а не часть тренировки. */
import { defineStore } from 'pinia';

const KEY = 'fitaura.settings';

/** Голоса модели: в config.json порядок `["F", "M"]`, здесь — с человеческими именами. */
export const VOICES = [
  { id: 'M', label: 'мужской' },
  { id: 'F', label: 'женский' },
];

const DEFAULT_VOICE = 'M';
const DEFAULT_OVERLAY = 0.5;      // половина: кадр видно, но текст поверх читается

function normalizeVoice(value) {
  return VOICES.some((v) => v.id === value) ? value : DEFAULT_VOICE;
}

/** Затемнение кадра: 0…1, по умолчанию половина. */
function normalizeOverlay(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return DEFAULT_OVERLAY;
  return Math.min(1, Math.max(0, number));
}

function load() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '{}');
    return {
      voice: normalizeVoice(raw.voice),
      gestures: raw.gestures === true,        // по умолчанию выключено
      overlay: normalizeOverlay(raw.overlay),
    };
  } catch {
    return { voice: DEFAULT_VOICE, gestures: false, overlay: DEFAULT_OVERLAY };
  }
}

export const useSettingsStore = defineStore('settings', {
  state: () => ({
    ...load(),
    saved: false,          // вспышка «сохранено» на странице настроек
  }),
  getters: {
    /** Подпись выбранного голоса: «мужской» / «женский». */
    voiceLabel: (state) => (VOICES.find((v) => v.id === state.voice) || VOICES[0]).label,
    /** Подпись настройки жестов: что происходит при текущем значении. */
    gesturesLabel: (state) => (state.gestures ? 'включены' : 'выключены'),
    /** Затемнение кадра в процентах — для подписи в настройках. */
    overlayPercent: (state) => Math.round((Number(state.overlay) || 0) * 100),
  },
  actions: {
    /** Выбрать голос: меняется одним нажатием, отдельного «Сохранить» не нужно. */
    setVoice(value) {
      this.voice = normalizeVoice(value);
      this.persist();
      this.saved = true;
      setTimeout(() => { this.saved = false; }, 1500);
    },
    /** Включить или выключить управление жестами руки. */
    toggleGestures(value = null) {
      this.gestures = value == null ? !this.gestures : Boolean(value);
      this.persist();
      this.saved = true;
      setTimeout(() => { this.saved = false; }, 1500);
    },
    /** Затемнение кадра: 0…1, ползунок в настройках. */
    setOverlay(value) {
      this.overlay = normalizeOverlay(value);
      this.persist();
      this.saved = true;
      setTimeout(() => { this.saved = false; }, 1500);
    },

    persist() {
      try {
        localStorage.setItem(KEY, JSON.stringify({
          voice: this.voice,
          gestures: this.gestures,
          overlay: this.overlay,
        }));
      } catch { /* приватный режим — настройка проживёт до перезагрузки */ }
    },
  },
});
