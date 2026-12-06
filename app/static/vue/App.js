/* Корневой компонент: только оболочка и уведомления.
   Экраны подставляет роутер, каждый берёт свои сторы сам. */
import { defineComponent, onMounted } from 'vue';
import { useExerciseStore } from './stores/exercise.js';
import { useUiStore } from './stores/ui.js';
import { probeServerSpeech, setSoundEnabled } from './sound.js';
import { ensureFigures } from './figures.js';

export default defineComponent({
  name: 'App',
  setup() {
    const ui = useUiStore();
    const exercise = useExerciseStore();

    onMounted(() => {
      setSoundEnabled(true);    // звук всегда включён
      /* Звук нужен и до первого жеста: узнаём, умеет ли сервер синтезировать речь
         (системный голос macOS). Если умеет — все фразы пойдут через него, а не через
         браузерный синтезатор, который на части сборок Chrome молчит. */
      probeServerSpeech();
      exercise.init();          // каталог упражнений нужен всем экранам
      ensureFigures();          // фигуры поз — один запрос на всё приложение
    });

    const toastClass = (kind) => ({
      ok: 'border-emerald-400/50 text-emerald-200',
      error: 'border-red-400/50 text-red-200',
      info: 'border-sky-400/40 text-sky-100',
    }[kind] || 'border-slate-600 text-slate-200');

    return { ui, toastClass };
  },
  template: `
  <div class="app min-h-screen">
    <router-view />

    <!-- уведомления -->
    <div class="app__toasts fixed top-4 right-4 grid gap-2 z-50">
      <div v-for="toast in ui.toasts" :key="toast.id"
           class="app__toast px-3.5 py-2 rounded-xl bg-slate-950/90 border backdrop-blur font-medium cursor-pointer"
           :class="toastClass(toast.kind)"
           @click="ui.dismiss(toast.id)">
        {{ toast.text }}
      </div>
    </div>
  </div>`,
});
