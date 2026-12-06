/* Плитки поз: схема человечка из figures.json, имя, полоса прогресса удержания
   и точность, с которой поза взята.

   Плитка и точность отвечают на разные вопросы: зелёная плитка — «поза поймана»
   (условия выполнялись hold_ms), а число рядом — с какой техникой её держали
   (средняя точность кадров удержания). Без числа зелёные плитки и низкая
   точность упражнения выглядели противоречием.

   Фигурка нарисована теми же цветами, что человечек на плитках программ: белое тело,
   тренируемые части (`trains`) — зелёным акцентом. Поэтому плитки тёмные, как карточки
   программ: на светлом фоне белая фигурка была бы не видна.

   Плитки стоят **поверх кадра камеры**, столбиком у левого края (`views/Exercise.js`):
   смотреть надо на себя, а не на полосу под видео, которая отнимала высоту у кадра.
   Поза, которую надо взять сейчас, вдвое крупнее остальных — её и ищут глазами первой.
   Кликов по плиткам нет, поэтому ввод они не перехватывают (`pointer-events-none`). */
import { computed, defineComponent, onMounted } from 'vue';
import { accuracyLabel, accuracyStyle } from '../../accuracy.js';
import { figureToSvg } from '../../draw.js';
import { ensureFigures, figures } from '../../figures.js';
import { useExerciseStore } from '../../stores/exercise.js';
import { useTrainingStore } from '../../stores/training.js';

export default defineComponent({
  name: 'PoseSteps',
  setup() {
    const exercise = useExerciseStore();
    const training = useTrainingStore();

    // фигуры общие на всё приложение: свой запрос на каждую плитку не нужен
    onMounted(ensureFigures);

    const poses = computed(() => {
      const spec = exercise.exercise;
      const scores = training.poseAccuracy || [];
      const list = (exercise.poses || []).map((pose, i) => {
        const figure = spec?.poses?.[i]?.figure;
        const accuracy = typeof scores[i] === 'number' ? scores[i] : null;
        return {
          ...pose,
          svg: figureToSvg(figures.value?.[figure], {
            monochrome: '#ffffff',
            highlight: spec?.trains || [],
            accent: '#34d399',
          }),
          fill: Math.min(1, pose.done ? 1 : pose.progress || 0) * 100,
          accuracy,
          accuracyLabel: accuracy == null ? '' : accuracyLabel(accuracy),
          accuracyClass: accuracy == null ? '' : accuracyStyle(accuracy, 'text'),
        };
      });
      /* Текущая поза — первой: она вдвое крупнее и должна быть видна всегда, даже если
         поз у упражнения пять и весь столбик в кадр не влезает. Порядок остальных
         сохраняем — по нему читается, что идёт дальше. */
      return list.sort((a, b) => Number(b.active) - Number(a.active));
    });

    return { poses };
  },
  template: `
  <div v-if="poses.length"
       class="poses pointer-events-none flex flex-col items-start gap-2
              max-h-[calc(100%-5.5rem)] overflow-hidden">
    <div v-for="pose in poses" :key="pose.index"
         class="poses__item relative overflow-hidden rounded-xl border px-2 pt-2 pb-1.5
 grid justify-items-center gap-1 transition-all duration-200 bg-slate-900/80 backdrop-blur-sm"
         :class="pose.done
 ? 'border-emerald-400/80 bg-emerald-500/15'
 : pose.active
 ? 'poses__item--current border-sky-400 ring-2 ring-sky-400/50'
 : 'border-slate-700/80'">
      <div class="poses__fill absolute inset-y-0 left-0 bg-emerald-700/30 transition-all duration-150"
           :style="{ width: pose.fill + '%' }"></div>

      <!-- текущая поза — вдвое крупнее: к ней и возвращается взгляд -->
      <svg viewBox="0 0 100 100" class="poses__figure relative"
           :class="pose.active ? 'w-48 h-48' : 'w-24 h-24'" v-html="pose.svg"></svg>

      <div class="poses__name relative leading-tight text-center font-medium"
           :class="pose.done ? 'text-emerald-200' : pose.active ? 'text-sky-200' : 'text-slate-400'">
        {{ pose.name }}
      </div>

      <span v-if="pose.accuracyLabel"
            class="poses__accuracy relative leading-none tabular-nums font-bold"
            :class="pose.accuracyClass">{{ pose.accuracyLabel }}</span>

      <span v-if="pose.done"
            class="poses__check absolute top-0.5 right-1.5 text-emerald-400 font-black">✓</span>
    </div>
  </div>`,
});
