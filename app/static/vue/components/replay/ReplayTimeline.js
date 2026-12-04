/* Таймлайн повтора: сегмент на каждую позу, ползунок и подписи времени.

   Цвет сегмента — качество выполнения (`accuracyStyle`), серое — время вне поз
   (подход, возврат, переход). Ширина сегмента пропорциональна длительности.

   Клик по полоске перематывает: доля считается здесь, потому что событие уходит
   наверх после того, как `currentTarget` уже сброшен, — геометрию берём сразу. */
import { defineComponent } from 'vue';
import { accuracyStyle } from '../../accuracy.js';

export default defineComponent({
  name: 'ReplayTimeline',
  props: {
    /** Сегменты из `buildSegments`: step, name, durationMs, quality. */
    segments: { type: Array, default: () => [] },
    playheadLeft: { type: String, default: '0%' },
    positionLabel: { type: String, default: '' },
    durationLabel: { type: String, default: '' },
    playing: { type: Boolean, default: true },
  },
  emits: ['seek'],
  setup(props, { emit }) {
    /** Клик по полоске → доля длительности 0…1. */
    function seek(event) {
      const rect = event.currentTarget.getBoundingClientRect();
      emit('seek', Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)));
    }
    const segmentClass = (segment) => (
      segment.step == null ? 'bg-slate-700' : accuracyStyle(segment.quality, 'bar')
    );
    const segmentTitle = (segment) => (
      segment.step == null
        ? 'без позы'
        : segment.name + (segment.quality == null ? '' : ', ' + segment.quality + '%')
    );
    return { seek, segmentClass, segmentTitle };
  },
  template: `
  <div class="replay-timeline grid gap-2">
    <div v-if="segments.length"
         class="replay-timeline__track relative h-3 rounded-full bg-slate-800 overflow-hidden cursor-pointer"
         title="клик — перемотка"
         @click="seek">
      <div class="replay-timeline__segments absolute inset-0 flex gap-[2px]">
        <div v-for="segment in segments" :key="segment.key"
             class="replay-timeline__segment h-full transition-colors"
             :class="segmentClass(segment)"
             :style="{ flexGrow: segment.durationMs }"
             :title="segmentTitle(segment)"></div>
      </div>
      <div class="replay-timeline__playhead absolute top-0 bottom-0 w-0.5 bg-white/90 shadow-[0_0_6px_rgba(255,255,255,.8)]"
           :style="{ left: playheadLeft }"></div>
    </div>

    <div v-if="segments.length"
         class="replay-timeline__controls flex items-center justify-between text-[11px] text-slate-500">
      <span class="replay-timeline__time replay-timeline__time--current tabular-nums">{{ positionLabel }}</span>
      <span class="truncate">
        {{ playing ? 'клик по картинке — пауза' : 'пауза · клик по картинке — продолжить' }}
      </span>
      <span class="replay-timeline__time replay-timeline__time--total tabular-nums">{{ durationLabel }}</span>
    </div>
  </div>`,
});
