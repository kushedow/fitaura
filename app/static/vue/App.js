/* Корневой компонент: раскладка из четырёх сторов. */
import { defineComponent, onMounted } from 'vue';
import CameraStage from './components/Stage.js';
import PoseSteps from './components/Poses.js';
import ControlPanel from './components/Controls.js';
import SidePanel from './components/Panel.js';
import { useExerciseStore } from './stores/exercise.js';
import { useProfileStore } from './stores/profile.js';
import { useTrainingStore } from './stores/training.js';
import { useUiStore } from './stores/ui.js';
import { setSoundEnabled } from './sound.js';

export default defineComponent({
  name: 'App',
  components: { CameraStage, PoseSteps, ControlPanel, SidePanel },
  setup() {
    const exercise = useExerciseStore();
    const ui = useUiStore();
    const profile = useProfileStore();
    const training = useTrainingStore();

    onMounted(() => {
      setSoundEnabled(ui.sound);
      exercise.init();
    });

    const toastClass = (kind) => ({
      ok: 'border-emerald-400/50 text-emerald-200',
      error: 'border-red-400/50 text-red-200',
      info: 'border-sky-400/40 text-sky-100',
    }[kind] || 'border-slate-600 text-slate-200');

    return { exercise, ui, profile, training, toastClass };
  },
  template: `
  <div class="min-h-screen">
    <div class="max-w-[1400px] mx-auto px-4 py-5 grid gap-4 lg:grid-cols-[minmax(360px,1fr)_360px]">

      <section class="grid gap-3 content-start">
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

    <!-- уведомления -->
    <div class="fixed top-4 right-4 grid gap-2 z-50">
      <div v-for="toast in ui.toasts" :key="toast.id"
           class="px-3.5 py-2 rounded-xl bg-slate-950/90 border backdrop-blur text-[13px] font-medium"
           :class="toastClass(toast.kind)"
           @click="ui.dismiss(toast.id)">
        {{ toast.text }}
      </div>
    </div>
  </div>`,
});
