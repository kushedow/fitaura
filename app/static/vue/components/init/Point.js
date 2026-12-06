/* Шаг 2: «Вытяните руку в центр экрана».

   Проверяем не «рука видна», а «круг стоит в середине»: так человек сразу понимает, что
   курсор двигает именно его рука и куда её вести. Держать 0.5 с — чтобы случайное
   прохождение через центр не засчитывалось.

   Зона стоит ровно в центре экрана и занимает 20 % меньшей стороны окна: раньше она
   лежала в потоке вместе с подписями, поэтому круг уезжал выше центра (подписи снизу
   сдвигали его вверх). Теперь зона позиционируется абсолютно от оверлея на весь экран,
   а подписи висят под ней и на центр не влияют. */
import { defineComponent, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { usePointerStore } from '../../stores/pointer.js';
import { saySequence, stopSpeaking } from '../../sound.js';

const ZONE_SHARE = 0.2;     // диаметр зоны — 20 % меньшей стороны окна
const KEEP_MS = 500;        // сколько держать круг в зоне

export default defineComponent({
  name: 'InitPoint',
  setup() {
    const router = useRouter();
    const pointer = usePointerStore();
    const arm = ref(0);        // 0…1, заполнение кольца прицела
    const size = ref(0);       // диаметр зоны в пикселях
    let raf = 0;
    let since = 0;
    let done = false;

    /* Подписи стоят под зоной: смещение считаем числом, а не выражением в разметке —
       вложенные обратные кавычки внутри шаблона рвут строку и страница остаётся пустой. */
    const captionsTop = ref('50%');

    /** Диаметр зоны: 20 % меньшей стороны окна (круг остаётся кругом при любом окне). */
    function measure() {
      size.value = Math.round(Math.min(window.innerWidth, window.innerHeight) * ZONE_SHARE);
      captionsTop.value = `calc(50% + ${size.value / 2 + 28}px)`;
    }

    /** Круг внутри центральной зоны: считаем время удержания. */
    function tick(now) {
      raf = requestAnimationFrame(tick);
      if (done) return;
      // попадание считаем по тому же кругу, который нарисован: центр экрана и его радиус
      const inZone = pointer.seen && size.value > 0
        && Math.hypot(pointer.x - window.innerWidth / 2, pointer.y - window.innerHeight / 2)
           < size.value / 2;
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
      measure();
      window.addEventListener('resize', measure);
      raf = requestAnimationFrame(tick);
      saySequence(['Вытяните руку в центр экрана.']);
    });
    onBeforeUnmount(() => {
      window.removeEventListener('resize', measure);
      cancelAnimationFrame(raf);
      stopSpeaking();
    });

    return { arm, size, captionsTop };
  },
  template: `
  <div class="init-point w-full">   <!-- без position: relative — иначе зона центруется
       по своей коробке в потоке, а не по экрану -->
    <!-- зона ровно в центре экрана: абсолютно от оверлея, а не в потоке с подписями -->
    <div class="init-point__zone absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2
                grid place-items-center"
         :style="{ width: size + 'px', height: size + 'px' }">
      <svg class="init-point__ring absolute inset-0" viewBox="0 0 100 100" width="100%" height="100%"
           role="img" aria-label="зона в центре экрана">
        <circle cx="50" cy="50" r="46" fill="rgba(15, 23, 42, 0.35)" stroke="rgba(226, 232, 240, 0.45)"
                stroke-width="2" stroke-dasharray="6 5"></circle>
        <circle class="init-point__arm" cx="50" cy="50" r="46" fill="none"
                stroke="rgba(52, 211, 153, 0.95)" stroke-width="5" stroke-linecap="round"
                pathLength="1" :stroke-dasharray="arm" stroke-dashoffset="0"
                transform="rotate(-90 50 50)"></circle>
      </svg>
      <span class="init-point__mark uppercase tracking-widest text-slate-400">центр</span>
    </div>

    <!-- подписи под зоной: на центр круга не влияют -->
    <div class="init-point__captions absolute left-1/2 -translate-x-1/2 grid gap-2 text-center"
         :style="{ top: captionsTop, width: 'min(90vw, 900px)' }">
      <p class="init-point__title tracking-tight text-slate-100">Вытяните руку в центр экрана</p>
      <p class="init-point__text leading-snug text-slate-400">
        круг пойдёт за рукой; задержите его в зоне на полсекунды
      </p>
    </div>
  </div>`,
});
