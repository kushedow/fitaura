/* Шаг 2: «Вытяните руку в центр экрана».

   Проверяем не «рука видна», а «круг стоит в середине»: так человек сразу понимает, что
   курсор двигает именно его рука и куда её вести. Держать 0.5 с — чтобы случайное
   прохождение через центр не засчитывалось. */
import { defineComponent, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { usePointerStore } from '../../stores/pointer.js';
import { saySequence, stopSpeaking } from '../../sound.js';

const TARGET_PX = 120;      // радиус зоны в центре экрана
const KEEP_MS = 500;        // сколько держать круг в зоне

export default defineComponent({
  name: 'InitPoint',
  setup() {
    const router = useRouter();
    const pointer = usePointerStore();
    const arm = ref(0);        // 0…1, заполнение кольца прицела
    let raf = 0;
    let since = 0;
    let done = false;

    /** Круг внутри центральной зоны: считаем время удержания. */
    function tick(now) {
      raf = requestAnimationFrame(tick);
      if (done) return;
      const inZone = pointer.seen
        && Math.hypot(pointer.x - window.innerWidth / 2, pointer.y - window.innerHeight / 2) < TARGET_PX;
      if (!inZone) {
        since = 0;
        arm.value = 0;
        return;
      }
      if (!since) since = now;
      arm.value = Math.min(1, (now - since) / KEEP_MS);
      if (arm.value >= 1) {
        done = true;
        router.replace({ name: 'init-circle' });
      }
    }

    onMounted(() => {
      raf = requestAnimationFrame(tick);
      saySequence(['Вытяните руку в центр экрана.']);
    });
    onBeforeUnmount(() => {
      cancelAnimationFrame(raf);
      stopSpeaking();
    });

    return { arm, target: TARGET_PX };
  },
  template: `
  <div class="init-point grid justify-items-center gap-4 text-center">
    <div class="init-point__zone relative grid place-items-center"
         :style="{ width: target * 2 + 'px', height: target * 2 + 'px' }">
      <svg class="init-point__ring absolute inset-0" viewBox="0 0 100 100" width="100%" height="100%"
           role="img" aria-label="зона в центре экрана">
        <circle cx="50" cy="50" r="46" fill="rgba(15, 23, 42, 0.35)" stroke="rgba(226, 232, 240, 0.45)"
                stroke-width="2" stroke-dasharray="6 5"></circle>
        <circle class="init-point__arm" cx="50" cy="50" r="46" fill="none"
                stroke="rgba(52, 211, 153, 0.95)" stroke-width="5" stroke-linecap="round"
                pathLength="1" :stroke-dasharray="arm" stroke-dashoffset="0"
                transform="rotate(-90 50 50)"></circle>
      </svg>
      <span class="init-point__mark text-[11px] uppercase tracking-widest text-slate-400">центр</span>
    </div>

    <p class="init-point__title text-[15px] tracking-tight text-slate-100">Вытяните руку в центр экрана</p>
    <p class="init-point__text text-[12px] leading-snug text-slate-400">
      круг пойдёт за рукой; задержите его в зоне на полсекунды
    </p>
  </div>`,
});
