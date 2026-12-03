/* Экран упражнения: шапка (назад + название), камера, шаги, панель.
   Открывается либо свободно (?exercise=<uuid>), либо из тренировки
   (?training=<id>&item=<номер пункта>) — во втором случае перерывы идут по порядку,
   а список упражнений с прогрессом виден справа. */
import { computed, defineComponent, onBeforeUnmount, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import CameraStage from '../components/Stage.js';
import PoseSteps from '../components/Poses.js';
import SidePanel from '../components/Panel.js';
import ReplayPanel from '../components/Replay.js';
import { useExerciseStore } from '../stores/exercise.js';
import { useTrainingStore } from '../stores/training.js';
import { useUiStore } from '../stores/ui.js';
import { isItemComplete, itemTarget } from '../trainings/index.js';

export default defineComponent({
  name: 'ExerciseView',
  components: { CameraStage, PoseSteps, SidePanel, ReplayPanel },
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

    // --- автопереход: набрали нужное — идём дальше без кнопок ---
    const itemComplete = computed(() => isItemComplete(item.value, {
      currentReps: training.currentReps,
      sequenceStatus: exercise.sequence?.status || '',
    }));
    let advanceTimer = 0;

    function clearAdvance() {
      if (advanceTimer) {
        clearTimeout(advanceTimer);
        advanceTimer = 0;
      }
    }

    /** Небольшая пауза, чтобы человек увидел счётчик и услышал звук. */
    function scheduleAdvance() {
      const idx = run.value?.index;
      if (idx == null || advanceTimer) return;
      advanceTimer = setTimeout(() => {
        advanceTimer = 0;
        if (run.value?.index !== idx) return;          // уже ушли на другой пункт
        next();
      }, 800);
    }

    watch(itemComplete, (done) => {
      if (done) scheduleAdvance();
      else clearAdvance();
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
    onBeforeUnmount(() => {
      stopRest();
      clearAdvance();
    });

    return {
      exercise, training, ui, run, isRest, restLeft, nextLabel, next, leaveToTraining,
    };
  },
  template: `
  <div class="min-h-screen">

    <!-- шапка: только назад и название упражнения -->
    <header class="max-w-[1400px] mx-auto px-4 pt-4 flex items-center gap-3">
      <button @click="leaveToTraining"
              class="shrink-0 px-3 py-1.5 rounded-lg bg-slate-800 border border-slate-700
                     text-[13px] text-slate-300 hover:border-slate-600 hover:text-slate-100 transition">
        ← Назад
      </button>
      <h1 class="text-base font-bold truncate">{{ exercise.exercise?.name || '—' }}</h1>
    </header>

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

        <!-- повтор выбранного упражнения показываем вместо камеры.
             Камера при этом остаётся смонтированной (v-show), иначе Stage при
             размонтировании останавливает поток и после закрытия повтора его
             пришлось бы включать заново. -->
        <replay-panel v-if="ui.replay" />
        <div v-show="!ui.replay"><camera-stage /></div>
        <pose-steps v-if="!ui.replay" />
      </section>

      <aside class="rounded-2xl border border-slate-700/70 bg-slate-900/40 p-4 grid gap-3 content-start">
        <side-panel />
      </aside>
    </div>
  </div>`,
});
