/* Подсказка поверх видео: что поправить в технике прямо сейчас.

   Текст приходит готовым — из стора упражнения (`currentHint`, `frameHint`) или из ui
   store, когда подсказку показали на несколько секунд. Компонент только рисует плашку.
   `tone: 'warn'` — не про технику, а про кадр (ракурс, видимость): такая плашка
   янтарная, её видно даже когда распознавание молчит. */
import { defineComponent } from 'vue';

export default defineComponent({
  name: 'StageHint',
  props: {
    text: { type: String, default: '' },
    /** 'hint' — подсказка по технике, 'warn' — про кадр: ракурс или видимость. */
    tone: { type: String, default: 'hint' },
  },
  template: `
  <!-- Цвет янтарной плашки задан стилем, а не классами: утилита text-amber рядом с
       text-sky перебивается порядком правил в таблице стилей, а не в разметке. -->
  <div class="stage-hint px-3.5 py-2 rounded-xl font-semibold
 text-sky-100 bg-slate-950/85 border border-sky-400/40 backdrop-blur"
       :class="tone === 'warn' ? 'stage-hint--warn' : ''"
       :style="tone === 'warn' ? { color: 'rgb(254 243 199)', borderColor: 'rgba(251,191,36,.55)' } : null">
    <span class="stage-hint__text">{{ text }}</span>
  </div>`,
});
