/* UI store — всё про интерфейс: зеркало, звук, ракурс, уведомления, панели. */
import { defineStore } from 'pinia';
import { setSoundEnabled } from '../sound.js';

const STORAGE_KEY = 'fitaura.ui';

function load() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
  } catch {
    return {};
  }
}

export const useUiStore = defineStore('ui', {
  state: () => {
    const saved = load();
    return {
      mirror: saved.mirror ?? true,          // зеркало включено по умолчанию
      sound: saved.sound ?? true,
      viewOverride: saved.viewOverride ?? 'auto',   // auto | side | front
      panel: 'check',                        // какая вкладка открыта справа
      toasts: [],                            // {id, text, kind}
      hintText: '',                          // что сейчас написано поверх видео
      hintUntil: 0,
    };
  },

  getters: {
    viewLabel: (s) => ({ auto: 'авто', side: 'сбоку', front: 'фронтально' }[s.viewOverride] || 'авто'),
  },

  actions: {
    persist() {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        mirror: this.mirror, sound: this.sound, viewOverride: this.viewOverride,
      }));
    },
    toggleMirror() {
      this.mirror = !this.mirror;
      this.persist();
    },
    toggleSound() {
      this.sound = !this.sound;
      setSoundEnabled(this.sound);
      this.persist();
    },
    setView(view) {
      this.viewOverride = view;
      this.persist();
    },
    setPanel(panel) {
      this.panel = panel;
    },

    /** Короткое сообщение справа сверху. */
    toast(text, kind = 'info', ms = 2600) {
      const id = Math.random().toString(36).slice(2);
      this.toasts.push({ id, text, kind });
      setTimeout(() => this.dismiss(id), ms);
    },
    dismiss(id) {
      this.toasts = this.toasts.filter((t) => t.id !== id);
    },

    /** Подсказка поверх видео на несколько секунд. */
    showHint(text, ms = 3200) {
      this.hintText = text;
      this.hintUntil = performance.now() + ms;
    },
    clearHint() {
      this.hintText = '';
      this.hintUntil = 0;
    },
    hintActive() {
      return performance.now() < this.hintUntil;
    },
  },
});
