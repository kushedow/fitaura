/* Шаг 4: «Нажмите кнопку».

   Кнопка живая и нажимается указателем так же, как всё в приложении: прицел 0.7 с и
   закрашивание 2.5 с (прогресс приходит в переменную --hold на сам элемент). Других
   способов нажать рукой нет: жест по движению руки пробовали и убрали. Мышью тоже
   работает — проверка не должна запирать человека без камеры.

   Кнопка стоит ровно в центре экрана и крупная: 60 % ширины окна и 20 % его меньшей
   стороны по высоте. Мелкую кнопку рукой не поймать, а в потоке с подписями она ещё и
   съезжала с центра. */
import { defineComponent, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { usePointerStore } from '../../stores/pointer.js';
import { saySequence, stopSpeaking } from '../../sound.js';

export default defineComponent({
  name: 'InitSelect',
  setup() {
    const router = useRouter();
    const pointer = usePointerStore();
    let done = false;

    /* Размеры кнопки в пикселях: 60 % ширины окна, но не шире 900 px; высота — 20 %
       меньшей стороны окна, но не ниже 140 px (иначе на низком окне кнопка сплющится). */
    const width = ref(0);
    const height = ref(0);
    const titleBottom = ref('50%');
    const textTop = ref('50%');

    function measure() {
      const small = Math.min(window.innerWidth, window.innerHeight);
      width.value = Math.round(Math.min(window.innerWidth * 0.6, 900));
      height.value = Math.round(Math.max(small * 0.2, 140));
      const edge = height.value / 2 + 28;
      titleBottom.value = `calc(50% + ${edge}px)`;
      textTop.value = `calc(50% + ${edge}px)`;
    }

    function onPress() {
      if (done) return;
      done = true;
      router.replace({ name: 'workouts' });
    }

    onMounted(() => {
      measure();
      window.addEventListener('resize', measure);
      saySequence(['Нажмите на кнопку, указывая на неё пару секунд.']);
    });
    onBeforeUnmount(() => {
      window.removeEventListener('resize', measure);
      stopSpeaking();
    });

    return { pointer, onPress, width, height, titleBottom, textTop };
  },
  template: `
  <div class="init-select w-full h-full">   <!-- без position: relative: кнопка
       центруется по экрану, а не по этой коробке -->
    <p class="init-select__title absolute left-1/2 -translate-x-1/2 tracking-tight text-slate-100"
       :style="{ bottom: titleBottom }">Нажмите кнопку</p>

    <!-- заливка слева направо: прогресс удержания указатель пишет в --hold на элемент -->
    <button type="button"
            class="init-select__button absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2
                   cursor-pointer rounded-3xl px-12 font-semibold tracking-tight text-slate-900
                   transition isolate overflow-hidden
 bg-slate-100/90 hover:bg-white
 before:absolute before:inset-y-0 before:left-0 before:-z-10 before:content-['']
 before:w-[calc(var(--hold,0)*100%)] before:bg-emerald-400/70"
            :style="{ width: width + 'px', height: height + 'px' }"
            @click="onPress">Начать</button>

    <p class="init-select__text absolute left-1/2 -translate-x-1/2 leading-snug text-slate-400 text-center"
       :style="{ top: textTop, width: 'min(90vw, 900px)' }">
      наведите круг и подержите 2–3 секунды — кнопка закрасится и нажмётся
    </p>
  </div>`,
});
