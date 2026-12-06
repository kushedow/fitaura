/* Перерыв в плане программы: пунктирная строка «⏸ перерыв · 90 с».
   Сам живой перерыв показывают плашка сверху и подсказка внизу кадра — отдельной
   карточки на экране нет; здесь ничего не считается, это просто строка списка. */
import { defineComponent } from 'vue';

export default defineComponent({
  name: 'PlanRest',
  props: {
    seconds: { type: Number, default: 0 },
  },
  template: `
  <div class="plan-rest flex items-center gap-3 px-3 py-2 rounded-xl border border-dashed border-slate-700 text-slate-400">
    <span class="plan-rest__mark text-slate-600">⏸</span>
    <span class="plan-rest__label">перерыв</span>
    <span class="plan-rest__seconds text-slate-200 font-semibold">{{ seconds }} с</span>
  </div>`,
});
