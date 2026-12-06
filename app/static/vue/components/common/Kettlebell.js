/* Гирька: одна иконка уровня программы.

   Вынесена отдельным компонентом, потому что это не картинка-однодневка: гирьками
   размечен уровень тренировки, они стоят в карточке программы и пробрасываются в
   подсказку уровня. Размер задаётся классом снаружи (`class="w-7 h-7"`), цвет —
   тоже: залитая гирька светлая, пустая еле видна.

   Контур в pathLength-friendly виде: ручка с просветом и залитое тело, без обводки —
   так иконка читается и в 14 px, и в 28 px. */
import { defineComponent } from 'vue';

export default defineComponent({
  name: 'KettlebellIcon',
  props: {
    /** Залитая (уровень достигнут) или пустая — просто место в шкале. */
    on: { type: Boolean, default: false },
  },
  template: `
  <svg class="kettlebell kettlebell__shape" :aria-hidden="true"
       :class="on ? 'kettlebell__shape--on text-slate-100' : 'kettlebell__shape--off text-slate-600'"
       viewBox="0 0 24 24" fill="currentColor" fill-rule="evenodd">
    <path d="M12 2.6c-2.4 0-4.3 1.9-4.3 4.3v1.2C4.9 9.9 3.1 12.7 3.1 15.9a8.9 8.9 0 0 0 17.8 0c0-3.2-1.8-6-4.6-7.8V6.9c0-2.4-1.9-4.3-4.3-4.3Zm0 2.5c1 0 1.8.8 1.8 1.8v1.6a9.6 9.6 0 0 0-3.6 0V6.9c0-1 .8-1.8 1.8-1.8Z"/>
  </svg>`,
});
