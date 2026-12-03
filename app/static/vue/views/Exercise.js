/* Экран упражнения: камера, шаги, панель. Открывается либо свободно
   (?exercise=<uuid>), либо из тренировки (?training=<id>&item=<номер пункта>) —
   во втором случае сверху виден шаг тренировки и перерывы идут по порядку. */
import { computed, defineComponent, onBeforeUnmount, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import CameraStage from '../components/Stage.js';
import PoseSteps from '../components/Poses.js';
import ControlPanel from '../components/Controls.js';
import SidePanel from '../components/Panel.js';
import { useExerciseStore } from '../stores/exercise.js';
import { useTrainingStore } from '../stores/training.js';
import { useUiStore } from '../stores/ui.js';
import { itemTarget } from '../trainings/index.js';

export default defineComponent({
  name: 'ExerciseView',
  components: { CameraStage, PoseSteps, ControlPanel, SidePanel },
  setup() {
    const route = useRoute();
    const router = useRouter();
    const exercise = useExerciseStore();
    const training = useTrainingStore();
    const ui = useUiStore();

    // --- контекст тренировки ---
    const run = computed(() => training.run);
    const items = computed(() => training.runItems);
    const item = computed(() => training.runItem);
    const isRest = computed(() => item.value?.kind === 'rest');
    const inTraining = computed(() => Boolean(run.value && item.value));

    const nextItem = computed(() => {
      const idx = run.value?.index;
      if (idx == null) return null;
      return items.value[idx + 1] || null;
    });
    const nextLabel = computed(() => {
      const n = nextItem.value;
      if (!n) return 'конец тренировки';
      if (n.kind === 'rest') return `перерыв ${n.seconds || 0} с`;
      const ex = exercise.byUuid(n.uuid);
      return ex ? `${ex.name} · ${itemTarget(n)}` : 'упражнение';
    });

    // цель текущего пункта: у упражнения из тренировки — его повторы
    const target = computed(() => (item.value?.kind === 'exercise' ? itemTarget(item.value) : ''));
    const reached = computed(() => {
      const reps = item.value?.reps || 0;
      if (!reps || item.value?.kind !== 'exercise') return false;
      return training.currentReps >= reps;
    });

    // --- перерыв ---
    const restLeft = ref(0);
    let restTimer = 0;

    function stopRest(clear = true) {
      if (restTimer) {
        clearInterval(restTimer);
        restTimer = 0;
      }
      if (clear) restLeft.value = 0;
      exercise.resume();
    }

    function startRest(current) {
      stopRest();
      if (current?.kind !== 'rest') return;
      exercise.pause();
      restLeft.value = current.seconds || 30;
      restTimer = setInterval(() => {
        restLeft.value = Math.max(0, restLeft.value - 1);
        if (restLeft.value === 0) {
          stopRest();
          next();
        }
      }, 1000);
    }

    // --- навигация по пунктам ---
    function goItem(index) {
      router.push({ name: 'exercise', query: { training: run.value.id, item: String(index) } });
    }

    function next() {
      const idx = run.value?.index;
      if (idx == null) return;
      if (item.value?.kind === 'exercise') {
        const reps = training.currentReps;
        if (reps > 0 || training.currentHoldMs > 0) training.finishSet();
        training.completeItem(idx, reps);
      }
      if (idx + 1 < items.value.length) {
        stopRest(false);
        goItem(idx + 1);
        return;
      }
      stopRest();
      training.finishRun();
      ui.toast('тренировка пройдена — так держать', 'ok');
      router.push({ name: 'training', params: { trainingId: run.value.id } });
    }

    function prev() {
      const idx = run.value?.index;
      if (idx == null || idx <= 0) return;
      stopRest(false);
      goItem(idx - 1);
    }

    function leaveToTraining() {
      if (run.value) router.push({ name: 'training', params: { trainingId: run.value.id } });
      else router.push({ name: 'trainings' });
    }

    // --- что показать по адресу ---
    async function applyRoute(query) {
      await exercise.ensureCatalog();
      const tid = query.training ? String(query.training) : null;
      const rawIndex = query.item;
      const idx = rawIndex != null && rawIndex !== '' ? Number(rawIndex) : null;

      if (tid && idx != null && Number.isFinite(idx)) {
        const current = training.enterItem(tid, idx);
        // force: одно и то же упражнение может встретиться в тренировке дважды,
        // каждый раз это новый подход — счёт повторов начинается с нуля
        if (current?.kind === 'exercise') exercise.selectByUuid(current.uuid, true);
        else if (!exercise.exerciseId && exercise.exercises.length) exercise.select(exercise.exercises[0].id);
        startRest(current);
        return;
      }

      // свободный режим
      stopRest();
      if (training.run) training.leaveRun();
      if (query.exercise) exercise.selectByUuid(String(query.exercise));
      else if (!exercise.exerciseId && exercise.exercises.length) exercise.select(exercise.exercises[0].id);
    }

    watch(() => route.fullPath, () => applyRoute(route.query), { immediate: true });
    onBeforeUnmount(() => stopRest());

    return {
      exercise, training, ui, run, items, item, isRest, inTraining,
      target, reached, restLeft, nextLabel, next, prev, leaveToTraining,
    };
  },
  template: `
  <div class="min-h-screen">

    <!-- шапка: откуда пришли и где мы внутри тренировки -->
    <div class="max-w-[1400px] mx-auto px-4 pt-4">
      <div class="flex flex-wrap items-center gap-3">
        <button @click="leaveToTraining"
                class="text-[13px] text-slate-400 hover:text-slate-200 transition">
          ← {{ run ? run.title : 'тренировки' }}
        </button>

        <template v-if="inTraining">
          <span class="text-[13px] text-slate-300">
            упражнение <b class="text-slate-100">{{ training.runNumber }}</b> из {{ training.runTotal }}
          </span>
          <span v-if="target" class="text-[12px] text-slate-500">цель {{ target }}</span>
          <span v-if="reached" class="text-[12px] text-emerald-300 font-semibold">цель выполнена</span>
          <div class="ml-auto flex items-center gap-2">
            <button @click="prev" :disabled="(run.index ?? 0) === 0"
                    class="px-3 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-[13px]
                           text-slate-300 hover:border-slate-600 disabled:opacity-40 transition">назад</button>
            <button @click="next"
                    class="px-3 py-1.5 rounded-lg border text-[13px] font-semibold transition"
                    :class="reached
                      ? 'bg-emerald-500 text-emerald-950 border-emerald-400 hover:bg-emerald-400'
                      : 'bg-slate-800 border-slate-700 text-slate-200 hover:border-emerald-500/60'">дальше</button>
          </div>
        </template>
        <span v-else class="text-[13px] text-slate-500">свободный режим</span>
      </div>
    </div>

    <div class="max-w-[1400px] mx-auto px-4 py-4 grid gap-4 lg:grid-cols-[minmax(360px,1fr)_360px]">

      <section class="grid gap-3 content-start">
        <!-- перерыв между упражнениями -->
        <div v-if="isRest" class="rounded-2xl border border-sky-400/40 bg-sky-500/10 p-4 grid gap-3">
          <div class="text-[11px] uppercase tracking-widest text-sky-300 font-bold">перерыв</div>
          <div class="flex items-end gap-3">
            <span class="text-5xl font-extrabold tabular-nums text-sky-100 leading-none">{{ restLeft }}</span>
            <span class="text-slate-400 text-sm pb-1">секунд</span>
            <button @click="next"
                    class="ml-auto px-3 py-1.5 rounded-lg bg-sky-500/20 border border-sky-400/50
                           text-sky-100 text-[13px] font-semibold hover:bg-sky-500/30 transition">
              пропустить
            </button>
          </div>
          <div class="text-[12px] text-slate-400">дальше: {{ nextLabel }}</div>
        </div>

        <camera-stage />
        <pose-steps />
        <control-panel />
      </section>

      <aside class="rounded-2xl border border-slate-700/70 bg-slate-900/40 p-4 grid gap-3 content-start">
        <div class="flex items-baseline justify-between">
          <h1 class="text-sm font-bold tracking-wide">fitaura</h1>
          <span class="text-[11px] text-slate-500">vue 3 · pinia 3 · tailwind 4</span>
        </div>
        <side-panel />
      </aside>
    </div>
  </div>`,
});
