/* UI store — уведомления и подсказка поверх видео.
   Зеркало, звук и ракурс не настраиваются: зеркало всегда включено (человек видит
   себя как в отражении), звук всегда включён, ракурс всегда определяется
   автоматически по ширине таза. */
import { defineStore } from 'pinia';

export const useUiStore = defineStore('ui', {
  state: () => ({
    replay: null,            // {exerciseId, index} — какой повтор сейчас смотрим
    toasts: [],              // {id, text, kind}
    hintText: '',            // что сейчас написано поверх видео
    hintUntil: 0,
  }),

  actions: {
    /** Открыть / закрыть окно повтора (вместо камеры). */
    openReplay(exerciseId, index) {
      this.replay = { exerciseId, index };
    },
    closeReplay() {
      this.replay = null;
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
