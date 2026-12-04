/* Экран «Тренировки»: список готовых тренировок и вход в свободный режим. */
import { computed, defineComponent, ref } from 'vue';
import { useRouter } from 'vue-router';
import { useExerciseStore } from '../stores/exercise.js';
import { useTrainingStore } from '../stores/training.js';
import { TRAINING_TAGS, compositionLabel, trainingsByTag, validateTrainings } from '../trainings/index.js';
import { muscleLoad } from '../muscles.js';
import MuscularAnatomy from '../components/common/MuscularAnatomy.js';

const LEVEL_STYLE = {
  'лёгкий': 'bg-sky-500/15 text-sky-300 border-sky-400/40',
  'средний': 'bg-emerald-500/15 text-emerald-300 border-emerald-400/40',
  'спокойный': 'bg-violet-500/15 text-violet-300 border-violet-400/40',
  'сложный': 'bg-amber-500/15 text-amber-300 border-amber-400/40',
};

export default defineComponent({
  name: 'TrainingsView',
  components: { MuscularAnatomy },
  setup() {
    const router = useRouter();
    const exercise = useExerciseStore();
    const training = useTrainingStore();

    // фильтр по тегам: '' — все тренировки
    const activeTag = ref('');
    const tags = TRAINING_TAGS;
    const pickTag = (id) => {
      activeTag.value = activeTag.value === id ? '' : id;
    };

    const filtered = computed(() => trainingsByTag(training.trainings, activeTag.value));

    const cards = computed(() => filtered.value.map((t) => {
      // нагрузка на группы мышц: схема слева в карточке показывает, что грузится сильнее
      const load = muscleLoad(t, exercise.byUuid);
      return {
        ...t,
        stats: training.statsOf(t),
        // «12 приседаний, 8 берпи, 20 с планки» вместо счётчиков упражнений и перерывов
        composition: compositionLabel(t, exercise.byUuid),
        // для схемы: нормированная нагрузка по группам
        muscles: load.intensity,
        active: training.run?.id === t.id && !training.run.finishedAt,
        done: training.run?.id === t.id ? Object.keys(training.run.done || {}).length : 0,
      };
    }));

    // опечатки в uuid из trainings/*.js видно сразу, а не «упражнение пропало»
    const problems = computed(() => validateTrainings(exercise.exercises));

    const openTraining = (id) => router.push({ name: 'training', params: { trainingId: id } });
    const openFree = () => router.push({ name: 'exercise' });

    return {
      cards, problems, openTraining, openFree, training, exercise,
      activeTag, tags, pickTag,
      levelStyle: (level) => LEVEL_STYLE[level] || 'bg-slate-700/40 text-slate-300 border-slate-600',
    };
  },
  template: `
  <div class="trainings max-w-[1100px] mx-auto px-4 py-6 grid gap-5">

    <header class="trainings__header grid gap-3">
      <div class="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 class="trainings__title text-2xl font-extrabold tracking-tight">Тренировки</h1>
        </div>
        <button @click="openFree"
                class="trainings__free px-4 py-2.5 rounded-xl bg-slate-800 border border-slate-700 text-sm
                       font-semibold text-slate-200 hover:border-emerald-500/60 hover:text-emerald-200 transition cursor-pointer ">
          Свободный режим
        </button>
      </div>

      <!-- фильтр по тегам: клик выбирает, повторный — снимает -->
      <div class="trainings__filters flex flex-wrap items-center gap-1.5">
        <button class="trainings__filter cursor-pointer px-3 py-1 rounded-lg text-[12px] font-semibold border transition"
                :class="activeTag === '' ? 'trainings__filter--active bg-emerald-500/15 text-emerald-200 border-emerald-400/50'
                                        : 'bg-slate-900/60 text-slate-400 border-slate-700 hover:border-slate-500'"
                @click="activeTag = ''">Все</button>
        <button v-for="tag in tags" :key="tag.id"
                class="trainings__filter cursor-pointer px-3 py-1 rounded-lg text-[12px] font-semibold border transition"
                :class="activeTag === tag.id ? 'trainings__filter--active bg-emerald-500/15 text-emerald-200 border-emerald-400/50'
                                            : 'bg-slate-900/60 text-slate-400 border-slate-700 hover:border-slate-500'"
                :data-tag="tag.id"
                @click="pickTag(tag.id)">{{ tag.label }}</button>
      </div>
    </header>

    <div v-if="exercise.loading" class="trainings__loading text-sm text-slate-500">загружаю каталог упражнений…</div>
    <div v-else-if="exercise.error" class="trainings__error text-sm text-red-300">{{ exercise.error }}</div>

    <div v-if="problems.length"
         class="trainings__problems rounded-xl border border-amber-400/40 bg-amber-500/10 px-3.5 py-2.5 text-[12px] text-amber-200 grid gap-1">
      <b class="text-amber-100">Проверьте файлы тренировок:</b>
      <div v-for="p in problems" :key="p">· {{ p }}</div>
    </div>

    <p v-if="!cards.length" class="trainings__empty text-sm text-slate-500">
      В этой категории пока пусто — выберите другой тег.
    </p>

    <div class="trainings__list grid gap-3 md:grid-cols-2">
      <article v-for="card in cards" :key="card.id"
               class="trainings__card rounded-2xl border bg-slate-900/50 p-4 grid gap-3 content-start cursor-pointer transition"
               :class="card.active ? 'trainings__card--active border-emerald-400/60' : 'border-slate-700/70 hover:border-slate-500'"
               @click="openTraining(card.id)">

        <!-- слева схема мышц: бледные зоны — не работают, оранжевые — грузятся сильнее -->
        <div class="trainings__body flex items-start gap-3">
          <span class="trainings__anatomy shrink-0">
            <muscular-anatomy :intensity="card.muscles" :height="156" />
          </span>

          <div class="trainings__text min-w-0 grid gap-2">
            <div class="trainings__card-head flex items-start justify-between gap-3">
              <div class="min-w-0">
                <h2 class="trainings__card-title text-lg font-bold leading-tight">{{ card.title }}</h2>
                <p class="trainings__card-subtitle text-[13px] text-slate-400 mt-0.5">{{ card.subtitle }}</p>
              </div>
              <span class="trainings__level shrink-0 px-2 py-0.5 rounded-lg border text-[11px] font-bold"
                    :class="levelStyle(card.level)">{{ card.level }}</span>
            </div>

            <div class="trainings__composition flex items-baseline gap-x-3 gap-y-1 text-[12px] text-slate-400">
              <p class="trainings__composition-text leading-snug">{{ card.composition }}</p>
              <span class="trainings__minutes ml-auto shrink-0 text-slate-500">≈ {{ card.stats.minutes }} мин</span>
            </div>

            <div v-if="card.active" class="trainings__status flex items-center gap-2 text-[12px] text-emerald-300">
              <span class="w-1.5 h-1.5 rounded-full bg-emerald-400"></span>
              идёт сейчас · сделано {{ card.done }} из {{ card.stats.exercises }}
            </div>
          </div>
        </div>
      </article>
    </div>
  </div>`,
});
