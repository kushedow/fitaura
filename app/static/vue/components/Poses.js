/* Плитки поз: схема человечка из figures.json, имя и полоса прогресса удержания. */
import { computed, defineComponent, onMounted, ref } from 'vue';
import { api } from '../api.js';
import { figureToSvg } from '../draw.js';
import { useExerciseStore } from '../stores/exercise.js';

export default defineComponent({
  name: 'PoseSteps',
  setup() {
    const exercise = useExerciseStore();
    const figures = ref(null);

    onMounted(async () => {
      try {
        figures.value = (await api.figures()).figures;
      } catch {
        figures.value = null;
      }
    });

    const poses = computed(() => {
      const spec = exercise.exercise;
      return (exercise.poses || []).map((pose, i) => {
        const figure = spec?.poses?.[i]?.figure;
        return {
          ...pose,
          svg: figureToSvg(figures.value?.[figure]),
          fill: Math.min(1, pose.done ? 1 : pose.progress || 0) * 100,
        };
      });
    });

    return { poses };
  },
  template: `
  <div v-if="poses.length" class="poses flex gap-2">
    <div v-for="pose in poses" :key="pose.index"
         class="poses__item relative flex-1 min-w-[70px] overflow-hidden rounded-xl border px-1.5 pt-1.5 pb-1
                grid justify-items-center gap-0.5 transition-colors duration-200"
         :class="pose.done
           ? 'border-emerald-500 bg-emerald-50'
           : pose.active
             ? 'border-sky-400 bg-white ring-2 ring-sky-400/40'
             : 'border-amber-200 bg-amber-50'">
      <div class="poses__fill absolute inset-y-0 left-0 bg-emerald-700/30 transition-all duration-150"
           :style="{ width: pose.fill + '%' }"></div>

      <svg viewBox="0 0 100 100" class="poses__figure relative w-12 h-12" v-html="pose.svg"></svg>

      <div class="poses__name relative text-[11px] leading-tight text-center font-medium"
           :class="pose.done ? 'text-emerald-800' : pose.active ? 'text-sky-800' : 'text-amber-900/70'">
        {{ pose.name }}
      </div>

      <span v-if="pose.done"
            class="poses__check absolute top-0.5 right-1.5 text-emerald-600 text-xs font-black">✓</span>
    </div>
  </div>`,
});
