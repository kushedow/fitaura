/* Настройки приложения: каким голосом говорит тренер.

   Сервера здесь больше нет: приложение считает и говорит само, кадры никуда не уходят,
   распознавание идёт в браузере. Из настроек остался выбор голоса модели tiny-voca-ru —
   мужской или женский.

   Хранение — `localStorage`: это настройка машины, а не часть тренировки. */
import { defineStore } from 'pinia';

const KEY = 'fitaura.settings';

/** Голоса модели: в config.json порядок `["F", "M"]`, здесь — с человеческими именами. */
export const VOICES = [
  { id: 'M', label: 'мужской' },
  { id: 'F', label: 'женский' },
];

const DEFAULT_VOICE = 'M';

function normalizeVoice(value) {
  return VOICES.some((v) => v.id === value) ? value : DEFAULT_VOICE;
}

function load() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '{}');
    return { voice: normalizeVoice(raw.voice) };
  } catch {
    return { voice: DEFAULT_VOICE };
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
  },
  actions: {
    /** Выбрать голос: меняется одним нажатием, отдельного «Сохранить» не нужно. */
    setVoice(value) {
      this.voice = normalizeVoice(value);
      this.persist();
      this.saved = true;
      setTimeout(() => { this.saved = false; }, 1500);
    },
    persist() {
      try {
        localStorage.setItem(KEY, JSON.stringify({ voice: this.voice }));
      } catch { /* приватный режим — настройка проживёт до перезагрузки */ }
    },
  },
});
