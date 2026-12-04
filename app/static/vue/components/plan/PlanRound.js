/* Заголовок раунда в плане: «Раунд 2» и линия до края.

   Раунды есть только у программ, где пункты размечены полем `round`
   (круговые тренировки Freeletics); у остальных компонент просто не рисуется. */
import { defineComponent } from 'vue';

export default defineComponent({
  name: 'PlanRound',
  props: {
    number: { type: Number, default: 1 },
  },
  template: `
  <div class="plan-round flex items-center gap-2 pt-1">
    <span class="plan-round__label text-[11px] uppercase tracking-widest text-emerald-400 font-bold">
      Раунд {{ number }}
    </span>
    <span class="plan-round__line flex-1 h-px bg-slate-700/70"></span>
  </div>`,
});
