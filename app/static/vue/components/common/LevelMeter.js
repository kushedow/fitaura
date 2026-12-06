/* Уровень программы — гирьками: 1, 2 или 3. Залитые означают уровень, пустые —
   что шкала до трёх. Сами гирьки — отдельный компонент `Kettlebell.js`: один и тот же
   значок стоит и в карточке программы, и в подписи уровня.

   Под уровнем карточка пишет слово («легко», «норм», «сложно»): три значка без подписи
   люди читают по-разному, а `LEVEL_WORDS` даёт короткое однозначное слово. Полное
   название («лёгкий», «средний», «сложный») остаётся в подсказке и для скринридера. */
import { computed, defineComponent } from 'vue';
import KettlebellIcon from './Kettlebell.js';

/** Сколько гирек заливать: спокойные и лёгкие — одна, средние — две, сложные — три. */
const SCALE = {
  'лёгкий': 1,
  'спокойный': 1,
  'средний': 2,
  'сложный': 3,
};

/** Короткое слово под гирьками — так уровень читается сразу. */
const LEVEL_WORDS = {
  'лёгкий': 'легко',
  'спокойный': 'легко',
  'средний': 'норм',
  'сложный': 'сложно',
};

export default defineComponent({
  name: 'LevelMeter',
  components: { KettlebellIcon },
  props: {
    /** уровень из файла тренировки: «лёгкий» / «средний» / «сложный» / «спокойный» */
    level: { type: String, default: '' },
    /** размер гирьки: классы tailwind, по умолчанию мелкий (14 px) */
    size: { type: String, default: 'w-3.5 h-3.5' },
    /** показать слово под гирьками («легко» / «норм» / «сложно») */
    words: { type: Boolean, default: false },
  },
  setup(props) {
    const filled = computed(() => SCALE[props.level] ?? 0);
    /** Три гирьки: залитые — уровень, остальные еле видны. */
    const marks = computed(() => [1, 2, 3].map((n) => ({ n, on: n <= filled.value })));
    const word = computed(() => LEVEL_WORDS[props.level] || '');
    return { marks, word, label: computed(() => props.level || 'уровень не указан') };
  },
  template: `
  <span class="level-meter inline-grid gap-1 justify-items-start shrink-0"
        :title="label" :data-level="label" :aria-label="'уровень: ' + label" role="img">
    <span class="level-meter__marks inline-flex items-center gap-1">
      <kettlebell-icon v-for="mark in marks" :key="mark.n" :on="mark.on" :class="size" />
    </span>
    <span v-if="words && word" class="level-meter__word t-caption text-slate-400">{{ word }}</span>
  </span>`,
});
