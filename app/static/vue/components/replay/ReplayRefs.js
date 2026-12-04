/* Эталонные позы упражнения в окне повтора — те же человечки, что в плитках поз.
   Текущая поза (та, что сейчас на экране) подсвечена: видно, какому эталону
   соответствует кадр. */
import { defineComponent } from 'vue';

export default defineComponent({
  name: 'ReplayRefs',
  props: {
    /** `[{ name, svg }]` — позы упражнения. */
    poses: { type: Array, default: () => [] },
    /** Индекс позы текущего кадра или null, если кадр вне позы. */
    active: { type: Number, default: null },
  },
  template: `
  <div class="replay-refs flex gap-1.5 flex-1 min-w-0 overflow-x-auto">
    <div v-for="(pose, i) in poses" :key="pose.name"
         class="replay-refs__ref flex items-center gap-1.5 shrink-0 rounded-lg border px-1.5 py-1 transition-colors"
         :class="active === i
           ? 'replay-refs__ref--active border-sky-400 bg-sky-100 ring-2 ring-sky-400/40'
           : 'border-slate-700 bg-amber-50'">
      <svg viewBox="0 0 100 100" class="replay-refs__figure w-8 h-8" v-html="pose.svg"></svg>
      <span class="replay-refs__name text-[10px] leading-tight text-amber-900/80 max-w-[86px]">{{ pose.name }}</span>
    </div>
  </div>`,
});
