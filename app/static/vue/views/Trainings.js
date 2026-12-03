/* Экран «Тренировки»: список готовых тренировок и вход в свободный режим. */
import { computed, defineComponent } from 'vue';
import { useRouter } from 'vue-router';
import { useExerciseStore } from '../stores/exercise.js';
import { useTrainingStore } from '../stores/training.js';
import { validateTrainings } from '../trainings/index.js';

const LEVEL_STYLE = {
  'лёгкий': 'bg-sky-500/15 text-sky-300 border-sky-400/40',
  'средний': 'bg-emerald-500/15 text-emerald-300 border-emerald-400/40',
  'спокойный': 'bg-violet-500/15 text-violet-300 border-violet-400/40',
};

export default defineComponent({
  name: 'TrainingsView',
  setup() {
    const router = useRouter();
    const exercise = useExerciseStore();
    const training = useTrainingStore();

    const cards = computed(() => training.trainings.map((t) => ({
      ...t,
      stats: training.statsOf(t),
      active: training.run?.id === t.id && !training.run.finishedAt,
      done: training.run?.id === t.id ? Object.keys(training.run.done || {}).length : 0,
    })));

    // опечатки в uuid из trainings/*.js видно сразу, а не «упражнение пропало»
    const problems = computed(() => validateTrainings(exercise.exercises));

    const openTraining = (id) => router.push({ name: 'training', params: { trainingId: id } });
    const openFree = () => router.push({ name: 'exercise' });

    return { cards, problems, openTraining, openFree, training, exercise, levelStyle: (level) => LEVEL_STYLE[level] || 'bg-slate-700/40 text-slate-300 border-slate-600' };
  },
  template: `
  <div class="max-w-[1100px] mx-auto px-4 py-6 grid gap-5">

    <header class="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 class="text-2xl font-extrabold tracking-tight">Тренировки</h1>
        <p class="text-sm text-slate-400 mt-1">
          Выберите тренировку — внутри список упражнений и перерывов.
          Камеру включаете на экране упражнения.
        </p>
      </div>
      <button @click="openFree"
              class="px-4 py-2.5 rounded-xl bg-slate-800 border border-slate-700 text-sm
                     font-semibold text-slate-200 hover:border-emerald-500/60 hover:text-emerald-200 transition">
        Свободный режим
      </button>
    </header>

    <div v-if="exercise.loading" class="text-sm text-slate-500">загружаю каталог упражнений…</div>
    <div v-else-if="exercise.error" class="text-sm text-red-300">{{ exercise.error }}</div>

    <div v-if="problems.length"
         class="rounded-xl border border-amber-400/40 bg-amber-500/10 px-3.5 py-2.5 text-[12px] text-amber-200 grid gap-1">
      <b class="text-amber-100">Проверьте файлы тренировок:</b>
      <div v-for="p in problems" :key="p">· {{ p }}</div>
    </div>

    <div class="grid gap-3 md:grid-cols-2">
      <article v-for="card in cards" :key="card.id"
               class="rounded-2xl border bg-slate-900/50 p-4 grid gap-3 content-start cursor-pointer transition"
               :class="card.active ? 'border-emerald-400/60' : 'border-slate-700/70 hover:border-slate-500'"
               @click="openTraining(card.id)">

        <div class="flex items-start justify-between gap-3">
          <div>
            <h2 class="text-lg font-bold leading-tight">{{ card.title }}</h2>
            <p class="text-[13px] text-slate-400 mt-0.5">{{ card.subtitle }}</p>
          </div>
          <span class="shrink-0 px-2 py-0.5 rounded-lg border text-[11px] font-bold"
                :class="levelStyle(card.level)">{{ card.level }}</span>
        </div>

        <div class="flex flex-wrap gap-x-3 gap-y-1 text-[12px] text-slate-400">
          <span>упражнений: <b class="text-slate-200">{{ card.stats.exercises }}</b></span>
          <span>перерывов: <b class="text-slate-200">{{ card.stats.rests }}</b></span>
          <span v-if="card.stats.reps">повторов: <b class="text-slate-200">{{ card.stats.reps }}</b></span>
          <span v-if="card.stats.holdSec">удержаний: <b class="text-slate-200">{{ card.stats.holdSec }} с</b></span>
          <span>≈ <b class="text-slate-200">{{ card.stats.minutes }}</b> мин</span>
        </div>

        <div v-if="card.active" class="flex items-center gap-2 text-[12px] text-emerald-300">
          <span class="w-1.5 h-1.5 rounded-full bg-emerald-400"></span>
          идёт сейчас · сделано {{ card.done }} из {{ card.stats.exercises }}
        </div>

        <div class="flex items-center gap-2 pt-1">
          <span class="px-3 py-1.5 rounded-lg bg-emerald-500/15 border border-emerald-400/40
                       text-emerald-200 text-[13px] font-semibold">
            {{ card.active ? 'Продолжить' : 'Открыть' }}
          </span>
          <span class="text-[11px] text-slate-500 font-mono truncate">{{ card.uuid }}</span>
        </div>
      </article>
    </div>

    <footer class="text-[11px] text-slate-500">
      Тренировки лежат в app/static/vue/trainings/ — один js-файл на тренировку.
    </footer>
  </div>`,
});
