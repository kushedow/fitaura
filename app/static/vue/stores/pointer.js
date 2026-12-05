/* Стор указателя рукой: где сейчас круг на экране.

   `HandPointer` пишет сюда (не чаще ~20 раз в секунду), экраны читают. Нужен там, где
   мало «нажми на меня»: стартовый экран обводит фигуру и должен видеть траекторию руки,
   а не только попадание по кнопке. Состояние живёт отдельно от компонента: указатель
   может быть выключен, а экран всё равно знает, что камеры нет. */
import { defineStore } from 'pinia';

export const usePointerStore = defineStore('pointer', {
  state: () => ({
    active: false,     // камера поднята и указатель работает
    seen: false,       // рука видна прямо сейчас
    x: 0,              // круг на экране, px от левого края
    y: 0,
    at: 0,             // когда координаты обновились (performance.now)
    note: '',          // почему руки не видно («выпрямите руку в локте», …)
    blocked: '',       // почему камера не поднялась
    // загрузка: stage — '' | 'camera' | 'model' | 'init', progress — 0…1 (у модели)
    loading: { stage: '', progress: 0 },
  }),
  actions: {
    /** Куда сейчас показывает рука. */
    move(x, y) {
      this.x = x;
      this.y = y;
      this.seen = true;
      this.at = performance.now();
    },
    /** Рука ушла из кадра. */
    lost() {
      this.seen = false;
    },
    /** Что сейчас грузится: экран показывает круговой индикатор с процентами. */
    setLoading(stage = '', progress = 0) {
      this.loading = { stage, progress };
    },

    /** Почему руки нет в кадре (пусто — рука годится). */
    setNote(text) {
      if (this.note !== text) this.note = text;
    },

    /** Почему камера не поднялась. */
    setBlocked(text) {
      if (this.blocked !== text) this.blocked = text;
    },

    /** Указатель включён или выключен: экраны показывают, работает ли камера. */
    setActive(on) {
      this.active = on;
      if (!on) {
        this.seen = false;
        this.x = 0;
        this.y = 0;
      }
    },
  },
});
