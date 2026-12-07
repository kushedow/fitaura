/* Подсказка поверх видео: что поправить в технике прямо сейчас.

   Текст приходит готовым — из стора упражнения (`currentHint`, `frameHint`) или из ui
   store, когда подсказку показали на несколько секунд. Компонент только рисует плашку.
   `tone: 'warn'` — не про технику, а про кадр (ракурс, видимость): такая плашка
   янтарная, её видно даже когда распознавание молчит.

   Форма — как у плашки упражнения (`TabShape`), только основанием вниз: трапеция уже
   сверху, шире снизу, все углы скруглены. Ширина — по содержимому, поэтому плашка не
   растягивается на весь кадр и не спорит с плашками скорости и счётчика по краям. */
import { defineComponent } from 'vue';
import TabShape from '../common/TabShape.js';

export default defineComponent({
  name: 'StageHint',
  components: { TabShape },
  props: {
    text: { type: String, default: '' },
    /** 'hint' — подсказка по технике, 'warn' — про кадр: ракурс или видимость. */
    tone: { type: String, default: 'hint' },
  },
  template: `
  <!-- Цвет текста задан стилем, а не классами: утилита text-amber рядом с text-sky
       перебивается порядком правил в таблице стилей, а не в разметке. -->
  <div class="stage-hint relative isolate inline-grid justify-items-center px-7 pt-2.5 pb-3.5
              font-semibold text-sky-100"
       :class="tone === 'warn' ? 'stage-hint--warn' : ''"
       :style="tone === 'warn' ? { color: 'rgb(254 243 199)' } : null">
    <tab-shape class="stage-hint__shape" base="bottom" :slant="18" :radius="16" />
    <span class="stage-hint__text relative text-center">{{ text }}</span>
  </div>`,
});
