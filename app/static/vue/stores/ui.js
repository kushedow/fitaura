/* UI store — панель, уведомления и подсказка поверх видео.
   Зеркало, звук и ракурс не настраиваются: зеркало всегда включено (человек видит
   себя как в отражении), звук всегда включён, ракурс всегда определяется
   автоматически по ширине таза. */
import { defineStore } from 'pinia';

export const useUiStore = defineStore('ui', {
  state: () => ({
    panel: 'check',          // какая вкладка открыта справа
    toasts: [],              // {id, text, kind}
    hintText: '',            // что сейчас написано поверх видео
    hintUntil: 0,
  }),

  actions: {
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
