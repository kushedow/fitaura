/* Кольцо точности поверх видео: доля и цвет — из `accuracy.js`, здесь только дуга.

   Значение берётся из `liveAccuracy`: пока поза не взята, оценивать нечего (вне позы
   сервер отдаёт 0, но это «дорога», а не плохая техника). */
import { computed, defineComponent } from 'vue';
import { accuracyFill, accuracyStyle } from '../../accuracy.js';

const RING = 2 * Math.PI * 42;      // длина окружности при r = 42 (viewBox 0 0 100 100)

export default defineComponent({
  name: 'AccuracyRing',
  props: {
    /** Точность 0…100 или null, когда оценивать нечего. */
    value: { type: Number, default: null },
  },
  setup(props) {
    const offset = computed(() => RING * (1 - accuracyFill(props.value) / 100));
    const colour = computed(() => accuracyStyle(props.value, 'ring'));
    return { RING, offset, colour };
  },
  template: `
  <div class="accuracy-ring drop-shadow-lg">
    <svg viewBox="0 0 100 100" class="accuracy-ring__svg w-full h-full -rotate-90">
      <circle cx="50" cy="50" r="42" fill="none" stroke="rgba(255,255,255,.15)" stroke-width="9"/>
      <circle cx="50" cy="50" r="42" fill="none" :stroke="colour" stroke-width="9"
              stroke-linecap="round" :stroke-dasharray="RING" :stroke-dashoffset="offset"
              class="transition-all duration-150"/>
    </svg>
    <div class="absolute inset-0 grid place-content-center justify-items-center leading-none">
      <b class="accuracy-ring__value text-2xl font-extrabold" :style="{ color: colour }">
        {{ value == null ? '—' : value }}
      </b>
      <span class="accuracy-ring__label text-[9px] uppercase tracking-widest text-slate-400 mt-0.5">точность</span>
    </div>
  </div>`,
});
