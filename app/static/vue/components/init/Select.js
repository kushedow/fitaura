/* Шаг 4: «Нажмите кнопку».

   Кнопка живая и нажимается указателем так же, как всё в приложении: прицел 0.7 с и
   закрашивание 2.5 с (прогресс приходит в переменную --hold на сам элемент). Других
   способов нажать рукой нет: жест по движению руки пробовали и убрали. Мышью тоже
   работает — проверка не должна запирать человека без камеры. */
import { defineComponent, onBeforeUnmount, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { usePointerStore } from '../../stores/pointer.js';
import { saySequence, stopSpeaking } from '../../sound.js';

export default defineComponent({
  name: 'InitSelect',
  setup() {
    const router = useRouter();
    const pointer = usePointerStore();
    let done = false;

    function onPress() {
      if (done) return;
      done = true;
      router.replace({ name: 'workouts' });
    }

    onMounted(() => {
      saySequence(['Нажмите на кнопку, указывая на неё пару секунд.']);
    });
    onBeforeUnmount(() => stopSpeaking());

    return { pointer, onPress };
  },
  template: `
  <div class="init-select grid justify-items-center gap-4 text-center">
    <p class="init-select__title text-[15px] tracking-tight text-slate-100">Нажмите кнопку</p>

    <!-- заливка слева направо: прогресс удержания указатель пишет в --hold на элемент -->
    <button type="button"
            class="init-select__button cursor-pointer min-w-[320px] rounded-2xl px-12 py-7
                   text-2xl font-semibold tracking-tight text-slate-900 transition relative isolate overflow-hidden
                   bg-slate-100/90 hover:bg-white
                   before:absolute before:inset-y-0 before:left-0 before:-z-10 before:content-['']
                   before:w-[calc(var(--hold,0)*100%)] before:bg-emerald-400/70"
            @click="onPress">Начать</button>

    <p class="init-select__text text-[12px] leading-snug text-slate-400">
      наведите круг и подержите 2–3 секунды — кнопка закрасится и нажмётся
    </p>
  </div>`,
});
