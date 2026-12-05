/* Уровень программы — гирьками: 1, 2 или 3. Залитые означают уровень, пустые —
   что шкала до трёх. Слова «лёгкий / средний / сложный» в карточке не пишем: их
   заменяют иконки, а название уровня остаётся в подсказке и для скринридера. */
import { computed, defineComponent } from 'vue';

/** Сколько гирек заливать: спокойные и лёгкие — одна, средние — две, сложные — три. */
const SCALE = {
  'лёгкий': 1,
  'спокойный': 1,
  'средний': 2,
  'сложный': 3,
};

export default defineComponent({
  name: 'LevelMeter',
  props: {
    /** уровень из файла тренировки: «лёгкий» / «средний» / «сложный» / «спокойный» */
    level: { type: String, default: '' },
  },
  setup(props) {
    const filled = computed(() => SCALE[props.level] ?? 0);
    /** Три гирьки: залитые — уровень, остальные еле видны. */
    const marks = computed(() => [1, 2, 3].map((n) => ({ n, on: n <= filled.value })));
    return { marks, label: computed(() => props.level || 'уровень не указан') };
  },
  template: `
  <span class="level-meter inline-flex items-center gap-1 shrink-0" :title="label"
        :aria-label="'уровень: ' + label" role="img">
    <!-- гирька: ручка с просветом и залитое тело -->
    <svg v-for="mark in marks" :key="mark.n" class="level-meter__mark w-3.5 h-3.5"
         :class="mark.on ? 'level-meter__mark--on text-slate-100' : 'level-meter__mark--off text-slate-700'"
         viewBox="0 0 24 24" fill="currentColor" fill-rule="evenodd" aria-hidden="true">
      <path d="M12 2.6c-2.4 0-4.3 1.9-4.3 4.3v1.2C4.9 9.9 3.1 12.7 3.1 15.9a8.9 8.9 0 0 0 17.8 0c0-3.2-1.8-6-4.6-7.8V6.9c0-2.4-1.9-4.3-4.3-4.3Zm0 2.5c1 0 1.8.8 1.8 1.8v1.6a9.6 9.6 0 0 0-3.6 0V6.9c0-1 .8-1.8 1.8-1.8Z"/>
    </svg>
  </span>`,
});
