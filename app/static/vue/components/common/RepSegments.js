/* Полоска прогресса по повторам: сегмент — один повтор.

   Одна и та же полоска живёт в трёх местах: карточка программы, план в правой
   колонке и список каталога в свободном режиме. Разметка и цвета у них общие,
   различаются они только поведением: в карточке программы сегменты — просто
   индикатор (`<span>`, потому что карточка сама кнопка), а в списках — кнопки,
   по клику открывающие запись повтора.

   Сегменты умеют сжиматься (`min-w-0`): без этого у flex-элемента минимальная ширина
   равна своему содержимому, и полоска на сорок повторов раздувала правую колонку —
   панель вылезала за окно, а страница получала горизонтальную прокрутку. */
import { defineComponent } from 'vue';

export default defineComponent({
  name: 'RepSegments',
  props: {
    /** Сколько сегментов рисовать (по числу повторов цели). */
    count: { type: Number, default: 1 },
    /** Сколько уже закрашено, если цвет не задан функцией `classFor`. */
    filled: { type: Number, default: 0 },
    /** Цвет сегмента по индексу — когда важнее качество повтора, а не факт закраски. */
    classFor: { type: Function, default: null },
    /** Сегменты-кнопки: клик открывает запись повтора. */
    interactive: { type: Boolean, default: false },
    disabledFor: { type: Function, default: null },
    titleFor: { type: Function, default: null },
    /** data-атрибуты сегментов: по ним повтор находится в записях и в тестах. */
    uuid: { type: String, default: '' },
    repOffset: { type: Number, default: 0 },
    label: { type: String, default: '' },
  },
  emits: ['pick'],
  setup(props) {
    const segmentClass = (index) => {
      if (props.classFor) return props.classFor(index);
      return index < props.filled ? 'bg-emerald-400' : 'bg-slate-700/70';
    };
    return { segmentClass };
  },
  template: `
  <div class="rep-segments min-w-0 flex gap-[2px]" role="group" :aria-label="label || null">
    <template v-for="k in count" :key="k">
      <button v-if="interactive"
              type="button"
              class="rep-segments__segment min-w-0 flex-1 rounded-[1px] transition-colors duration-300
 cursor-pointer disabled:cursor-default"
              :data-uuid="uuid || null"
              :data-rep="repOffset + k"
              :disabled="disabledFor ? disabledFor(k - 1) : false"
              :title="titleFor ? titleFor(k - 1) : null"
              :class="segmentClass(k - 1)"
              @click.stop="$emit('pick', k - 1)"></button>
      <span v-else
            class="rep-segments__segment min-w-0 flex-1 rounded-[1px] transition-colors duration-300"
            :class="segmentClass(k - 1)"></span>
    </template>
  </div>`,
});
