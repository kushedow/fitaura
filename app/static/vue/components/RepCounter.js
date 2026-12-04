/* Счётчик повторов поверх видео: большая цифра и подпись «повторов» / «удержаний».

   Показывается только при распознанном теле — без человека в кадре считать нечего. */
import { defineComponent } from 'vue';

export default defineComponent({
  name: 'RepCounter',
  props: {
    value: { type: Number, default: 0 },
    /** Что считаем: 'повторов' у динамики, 'удержаний' у статики. */
    unit: { type: String, default: 'повторов' },
  },
  template: `
  <div class="rep-counter text-right pointer-events-none">
    <div class="rep-counter__value text-6xl font-extrabold leading-none tabular-nums text-white drop-shadow-lg">
      {{ value }}
    </div>
    <div class="rep-counter__label text-[11px] uppercase tracking-widest text-slate-400 mt-1">
      {{ unit }}
    </div>
  </div>`,
});
