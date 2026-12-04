/* Рамка по краям видео: цвет стороны = состояние части тела.

   Стороны повторяют позу: верх — голова и плечи, низ — таз и ноги, левая и правая —
   одноимённые конечности. Полосы углов не закрашивают: боковые укорочены на толщину
   горизонтальных (`top-4 bottom-4`), иначе рамка выглядит обрезанной. */
import { defineComponent } from 'vue';

const FRAME_COLORS = {
  high: 'bg-emerald-400',
  mid: 'bg-yellow-400',
  low: 'bg-orange-400',
  bad: 'bg-red-500',
  off: 'bg-slate-600/50',
};

export default defineComponent({
  name: 'StageFrame',
  props: {
    /** Уровни сторон: top, bottom, left, right. */
    levels: { type: Object, default: () => ({}) },
  },
  setup(props) {
    return { colour: (side) => FRAME_COLORS[props.levels[side]] || FRAME_COLORS.off };
  },
  template: `
  <div class="stage-frame absolute inset-0 pointer-events-none">
    <div class="stage-frame__side stage-frame__side--top absolute left-0 right-0 top-0 h-4 transition-colors duration-300"
         :class="colour('top')"></div>
    <div class="stage-frame__side stage-frame__side--bottom absolute left-0 right-0 bottom-0 h-4 transition-colors duration-300"
         :class="colour('bottom')"></div>
    <div class="stage-frame__side stage-frame__side--left absolute top-4 bottom-4 left-0 w-4 transition-colors duration-300"
         :class="colour('left')"></div>
    <div class="stage-frame__side stage-frame__side--right absolute top-4 bottom-4 right-0 w-4 transition-colors duration-300"
         :class="colour('right')"></div>
  </div>`,
});
