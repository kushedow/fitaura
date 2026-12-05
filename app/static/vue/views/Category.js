/* Категория тренировок: `/workouts/<категория>` — плитки тренировок по две в ряд.

   Наверх — крупная кнопка «назад» (курсор в воздухе не должен искать мелкую ссылку
   в углу), дальше сами плитки: название, время, уровень гирьками и что внутри.
   Всё крупное: это экран для управления рукой, а не мышью. */
import { computed, defineComponent } from 'vue';
import { useRouter } from 'vue-router';
import { useExerciseStore } from '../stores/exercise.js';
import { useTrainingStore } from '../stores/training.js';
import { TRAINING_TAGS, trainingsByTag } from '../trainings/index.js';
import { muscleLoad } from '../muscles.js';
import MuscularAnatomy from '../components/common/MuscularAnatomy.js';
import LevelMeter from '../components/common/LevelMeter.js';
import HandPointer from '../components/common/HandPointer.js';

export default defineComponent({
  name: 'CategoryView',
  components: { HandPointer, LevelMeter, MuscularAnatomy },
  props: { category: { type: String, required: true } },
  setup(props) {
    const router = useRouter();
    const exercise = useExerciseStore();
    const training = useTrainingStore();

    // у маршрута статические props (адрес может быть slug'ом), поэтому берём пропс
    const tag = computed(() => TRAINING_TAGS.find((t) => t.id === props.category) || null);
    const label = computed(() => (tag.value ? tag.value.label : 'Тренировки'));

    const cards = computed(() => trainingsByTag(training.trainings, props.category).map((t) => ({
      ...t,
      stats: training.statsOf(t),
      // схема мышц в плитке: видно, что тренировка грузит, ещё до открытия
      muscles: muscleLoad(t, exercise.byUuid).intensity,
      active: training.run?.id === t.id && !training.run.finishedAt,
    })));

    const open = (id) => router.push({ name: 'training', params: { trainingId: id } });
    const back = () => router.push({ name: 'workouts' });

    return { label, cards, open, back };
  },
  template: `
  <div class="category max-w-[1100px] mx-auto px-6 py-8 grid gap-6">

    <button class="category__back cursor-pointer justify-self-start rounded-2xl bg-slate-800/80 px-8 py-4
                   text-2xl font-semibold tracking-tight text-slate-100 transition
                   hover:bg-emerald-500/20 ring-1 ring-slate-700 hover:ring-emerald-400/60"
            data-pointer-click
            @click="back">← Назад</button>

    <header class="category__head grid gap-1">
      <h1 class="category__title text-5xl tracking-tight">{{ label }}</h1>
      <p class="category__lead text-lg text-slate-400">
        {{ cards.length }} {{ cards.length === 1 ? 'программа' : 'программ' }} · нажмите, чтобы открыть
      </p>
    </header>

    <div class="category__grid grid grid-cols-1 sm:grid-cols-2 gap-5">
      <button v-for="card in cards" :key="card.id"
              class="category__tile grid grid-cols-[auto_1fr] gap-x-5 gap-y-2 rounded-3xl bg-slate-800/70
                     px-6 py-6 text-left transition ring-1 ring-slate-700/60
                     hover:bg-emerald-500/15 hover:ring-emerald-400/60 cursor-pointer min-h-[170px]"
              :class="card.active ? 'ring-emerald-400/70 bg-emerald-500/10' : ''"
              data-pointer-click
              @click="open(card.id)">
        <muscular-anatomy class="category__tile-anatomy row-span-2 self-center"
                          :intensity="card.muscles" :height="132" />
        <span class="category__tile-name text-3xl font-semibold tracking-tight text-slate-100">{{ card.title }}</span>
        <span class="category__tile-meta text-lg text-slate-300">
          ≈ {{ card.stats.minutes }} мин · {{ card.stats.exercises }} упражнений
          <template v-if="card.active"> · продолжить</template>
        </span>
        <span class="category__tile-desc col-start-2 text-base leading-snug text-slate-400">{{ card.subtitle }}</span>
        <span class="category__tile-foot col-start-2 flex items-center justify-between gap-3">
          <level-meter :level="card.level" />
          <span v-if="card.active" class="category__tile-live text-base text-emerald-300">продолжить →</span>
          <span v-else class="category__tile-go text-base text-slate-500">открыть →</span>
        </span>
      </button>
    </div>

    <hand-pointer />
  </div>`,
});
