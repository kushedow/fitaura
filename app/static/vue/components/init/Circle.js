/* Шаг 3: «Обведите точки» — фигура для обводки рукой.

   `TraceFigure` считает 12 секторов вокруг случайной фигуры: обошёл все — шаг пройден.
   Фигуру называем голосом (какая выпала), иначе непонятно, что обводить. */
import { computed, defineComponent, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { usePointerStore } from '../../stores/pointer.js';
import TraceFigure from '../common/TraceFigure.js';
import { saySequence, stopSpeaking } from '../../sound.js';

export default defineComponent({
  name: 'InitCircle',
  components: { TraceFigure },
  setup() {
    const router = useRouter();
    const pointer = usePointerStore();
    const label = ref('');
    const size = ref(320);
    const progress = ref(0);
    let done = false;

    /** Фигура — две трети высоты экрана: обводить её рукой удобно. */
    function fit() {
      size.value = Math.max(200, Math.round(window.innerHeight * (2 / 3)));
    }

    /** Как только фигура выбрана — называем её голосом. */
    function onFigure(payload) {
      label.value = payload.label || '';
      saySequence([
        `Фигура — ${label.value}.`,
        'Обведите фигуру вытянутой рукой.',
      ]);
    }

    function onProgress(value) {
      progress.value = value;
    }

    function onDone() {
      if (done) return;
      done = true;
      router.replace({ name: 'init-select' });
    }

    const hint = computed(() => `обведите точки вокруг фигуры: ${Math.round(progress.value * 100)} %`);

    onMounted(() => {
      fit();
      window.addEventListener('resize', fit);
    });
    onBeforeUnmount(() => {
      window.removeEventListener('resize', fit);
      stopSpeaking();
    });

    return { pointer, size, progress, hint, onFigure, onProgress, onDone };
  },
  template: `
  <div class="init-circle grid justify-items-center gap-2 text-center">
    <trace-figure :cursor-x="pointer.x" :cursor-y="pointer.y"
                  :live="pointer.active && pointer.seen" :size="size"
                  @ready="onFigure" @progress="onProgress" @done="onDone" />
    <p class="init-circle__title text-[15px] tracking-tight text-slate-100">Обведите точки</p>
    <p class="init-circle__text text-[12px] leading-snug text-slate-400">{{ hint }}</p>
  </div>`,
});
