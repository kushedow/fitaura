/* Подсказка поверх видео: что поправить в технике прямо сейчас.

   Текст приходит готовым — от сервера (`currentHint`) или из ui store, когда
   подсказку показали на несколько секунд. Компонент только рисует плашку. */
import { defineComponent } from 'vue';

export default defineComponent({
  name: 'StageHint',
  props: {
    text: { type: String, default: '' },
  },
  template: `
  <div class="stage-hint px-3.5 py-2 rounded-xl text-[15px] font-semibold
              text-sky-100 bg-slate-950/85 border border-sky-400/40 backdrop-blur">
    <span class="stage-hint__text">{{ text }}</span>
  </div>`,
});
