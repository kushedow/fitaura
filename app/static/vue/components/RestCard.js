/* Перерыв между упражнениями: счётчик секунд, «пропустить» и что будет дальше.
   Считает время экран упражнения, компонент только показывает и сообщает о пропуске. */
import { defineComponent } from 'vue';

export default defineComponent({
  name: 'RestCard',
  props: {
    left: { type: Number, default: 0 },
    next: { type: String, default: '' },
  },
  emits: ['skip'],
  template: `
  <div class="rest rounded-2xl border border-sky-400/40 bg-sky-500/10 p-4 grid gap-3">
    <div class="rest__label text-[11px] uppercase tracking-widest text-sky-300 font-bold">перерыв</div>
    <div class="flex items-end gap-3">
      <span class="rest__seconds text-5xl font-extrabold tabular-nums text-sky-100 leading-none">{{ left }}</span>
      <span class="rest__unit text-slate-400 text-sm pb-1">секунд</span>
      <button @click="$emit('skip')"
              class="rest__skip cursor-pointer ml-auto px-3 py-1.5 rounded-lg bg-sky-500/20 border border-sky-400/50
                     text-sky-100 text-[13px] font-semibold hover:bg-sky-500/30 transition cursor-pointer ">
        пропустить
      </button>
    </div>
    <div class="rest__next text-[12px] text-slate-400">дальше: {{ next }}</div>
  </div>`,
});
