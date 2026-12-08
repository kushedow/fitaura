/* Камера на всё приложение: один поток, один `getUserMedia`.

   Раньше каждый экран поднимал камеру сам: указатель на знакомстве и на плитках,
   экран упражнения — своей кнопкой «Включить камеру». Так и получалось, что посреди
   тренировки приложение просило включить то, что уже работает. Теперь поток живёт здесь:
   кто первый попросил — тот и поднял, остальные привязывают его к своему `<video>`.
   Разрешение браузер спросит один раз, при первом `ensure()`.

   Ошибку храним строкой: экраны показывают её вместо кадра, но не заваливают тостами. */
import { defineStore } from 'pinia';
import { markRaw } from 'vue';
import { reportError } from '../diagnostics.js';

const CONSTRAINTS = {
  video: { width: { ideal: 960 }, height: { ideal: 720 }, facingMode: 'user' },
  audio: false,
};

export const useCameraStore = defineStore('camera', {
  state: () => ({
    stream: null,      // MediaStream (markRaw — без прокси Vue)
    active: false,     // поток поднят и треки живые
    error: '',         // почему не поднялась: «доступ запрещён», «камеры нет»
    fps: 0,            // сколько кадров в секунду отдаёт камера (0 — неизвестно)
    pending: null,     // незавершённый запрос: второй вызов ждёт первый, а не просит снова
  }),
  actions: {
    /** Поднять камеру (один раз на приложение) и вернуть поток или null. */
    async ensure() {
      if (this.stream && this.active) return this.stream;
      if (this.pending) return this.pending;
      this.error = '';
      this.pending = (async () => {
        try {
          const stream = await navigator.mediaDevices.getUserMedia(CONSTRAINTS);
          this.stream = markRaw(stream);
          this.active = true;
          // Частота камеры: у режима «как можно чаще» это и есть потолок — больше
          // кадров, чем отдаёт камера, взять негде.
          try {
            const track = stream.getVideoTracks()[0];
            const settings = (track && track.getSettings && track.getSettings()) || {};
            this.fps = Math.round(Number(settings.frameRate) || 0);
          } catch { this.fps = 0; }
          return this.stream;
        } catch (err) {
          this.stream = null;
          this.active = false;
          this.fps = 0;
          this.error = err && err.name === 'NotAllowedError'
            ? 'доступ к камере запрещён — разрешите его в браузере'
            : `камера недоступна: ${(err && err.message) || err}`;
          reportError('камера', this.error);
          return null;
        } finally {
          this.pending = null;
        }
      })();
      return this.pending;
    },

    /** Привязать поток к элементу видео. */
    attach(el) {
      if (!el) return;
      if (!this.stream) return;
      el.srcObject = this.stream;
      el.play().catch(() => { /* браузер сам начнёт, когда можно */ });
    },

    /** Отвязать элемент и погасить поток (если приложение закрывают). */
    detach(el) {
      if (el) el.srcObject = null;
    },

    stop() {
      if (this.stream) {
        for (const track of this.stream.getTracks()) track.stop();
      }
      this.stream = null;
      this.active = false;
    },
  },
});
