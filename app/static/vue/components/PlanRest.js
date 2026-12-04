/* Перерыв в плане программы: пунктирная строка «⏸ перерыв · 90 с».
   В отличие от карточки перерыва на живом экране (`RestCard`) здесь ничего
   не считается — это просто строка списка, поэтому и компонент отдельный. */
import { defineComponent } from 'vue';

export default defineComponent({
  name: 'PlanRest',
  props: {
    seconds: { type: Number, default: 0 },
  },
  template: `
  <div class="plan-rest flex items-center gap-3 px-3 py-2 rounded-xl border border-dashed border-slate-700
              text-[13px] text-slate-400">
    <span class="plan-rest__mark text-slate-600">⏸</span>
    <span class="plan-rest__label">перерыв</span>
    <span class="plan-rest__seconds text-slate-200 font-semibold">{{ seconds }} с</span>
  </div>`,
});
