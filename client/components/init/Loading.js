/* Шаг 1 знакомства: пока грузятся модели, показываем схему мышц в кольце прогресса.

   Здесь же загружается голос: сервер спрашивает онлайн-модель tiny-voca и греет первую
   фразу, а под строкой состояния видно, каким голосом приложение говорит.

   Как только указатель поднялся (камера и модель готовы), шаг сам уступает место
   следующему — `router.replace`, чтобы кнопка «назад» не возвращала в загрузку:
   модель уже в памяти, ждать нечего. */
import { computed, defineComponent, onBeforeUnmount, onMounted, watch } from 'vue';
import { useRouter } from 'vue-router';
import { usePointerStore } from '../../stores/pointer.js';
import MuscularAnatomy from '../common/MuscularAnatomy.js';
import { saySequence, stopSpeaking, voiceLabel, warmVoice } from '../../sound.js';
import { MUSCLE_IDS } from '../../muscles.js';

const ANATOMY_PX = 190;            // схема мышц внутри кольца
const RING_PX = 250;               // кольцо вокруг неё

export default defineComponent({
  name: 'InitLoading',
  components: { MuscularAnatomy },
  setup() {
    const router = useRouter();
    const pointer = usePointerStore();

    /** Пока проценты неизвестны (WASM, сборка графа) — кольцо просто крутится. */
    const percent = computed(() => Math.round((pointer.loading.progress || 0) * 100));
    const text = computed(() => {
      switch (pointer.loading.stage) {
        case 'camera': return 'включаю камеру…';
        case 'model': return 'загружаю модель распознавания';
        case 'init': return 'готовлю распознавание…';
        default: return pointer.blocked || 'готово';
      }
    });
    /* Все зоны светятся: пульсация по очереди, как на экране итогов. Значение ниже единицы,
       чтобы свечение было тёплым, а не «пожаром». */
    const load = Object.fromEntries(MUSCLE_IDS.map((id) => [id, 0.55]));

    const stop = watch(
      () => pointer.active && !pointer.loading.stage,
      (ready) => { if (ready) router.replace({ name: 'init-point' }); },
      { immediate: true },
    );
    /* Стартовая страница — место, где голос «загружается»: сервер спрашивает онлайн-модель
       (voice.lmchat.ru) и греет первую фразу, чтобы знакомство заговорило без паузы. */
    onMounted(() => {
      warmVoice();
      saySequence(['Запускаем распознавание.']);
    });
    onBeforeUnmount(() => {
      stop();
      stopSpeaking();
    });

    return { percent, text, load, voiceLabel, anatomyPx: ANATOMY_PX, ringPx: RING_PX };
  },
  template: `
  <div class="init-loading grid justify-items-center gap-3 text-center">
    <div class="init-loading__ring relative grid place-items-center"
         :style="{ width: ringPx + 'px', height: ringPx + 'px' }">
      <svg class="init-loading__scale absolute inset-0" viewBox="0 0 100 100" width="100%" height="100%"
           role="img" :aria-label="text">
        <circle cx="50" cy="50" r="46" fill="none"
                stroke="rgba(100, 116, 139, 0.28)" stroke-width="3"></circle>
        <circle class="init-loading__arc" cx="50" cy="50" r="46" fill="none"
                :class="percent > 0 ? '' : 'animate-spin'"
                stroke="rgba(52, 211, 153, 0.95)" stroke-width="4" stroke-linecap="round"
                pathLength="1" :stroke-dasharray="percent > 0 ? 1 : 0.22"
                :stroke-dashoffset="percent > 0 ? 1 - percent / 100 : 0"
                transform="rotate(-90 50 50)"></circle>
      </svg>

      <muscular-anatomy :intensity="load" :height="anatomyPx" animated />
    </div>

    <p class="init-loading__title tracking-tight text-slate-100">Запускаем распознавание</p>
    <p class="init-loading__text leading-snug text-slate-400">
      {{ text }}<template v-if="percent > 0"> · {{ percent }} %</template>
    </p>
    <!-- каким голосом говорит приложение: модель с сервера, системный синтез или браузер -->
    <p class="init-loading__voice t-caption text-slate-500">{{ voiceLabel }}</p>
  </div>`,
});
