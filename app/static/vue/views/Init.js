/* Знакомство с камерой: четыре шага, у каждого свой адрес.

   Шаги — дочерние маршруты, а камера и указатель живут в этой оболочке и не пересоздаются
   при переходе: иначе на каждом шаге заново поднимался бы поток и грузилась модель.
   Порядок такой:

     /init/loading — модели грузятся (схема мышц в кольце прогресса);
     /init/point   — вытяните руку в центр экрана;
     /init/circle  — обведите точки вокруг фигуры;
     /init/select  — нажмите кнопку;
     /workouts     — выбор тренировки.

   Шаги переключают себя сами (по готовности модели, по попаданию в центр, по обводке,
   по нажатию), поэтому вперёд человек идёт, просто делая то, что написано.

   Верхней строки с заголовком и счётчиком шагов здесь нет намеренно: она занимала место
   и подсказывала «сколько ещё», хотя идти всё равно надо по заданию. Осталась только
   кнопка звука — она появляется, пока браузер не дал синтезатору говорить. */
import { computed, defineComponent, watch } from 'vue';
import { useRoute } from 'vue-router';
import { usePointerStore } from '../stores/pointer.js';
import { gestureSeen, saySequence, speechProblem, speechWorked, unlockByButton } from '../sound.js';

/* Фразы шагов — те же, что проговаривают сами шаги; здесь они нужны, чтобы повторить
   задание сразу после включения звука: человек нажал кнопку и должен услышать, что делать. */
const STEP_PHRASES = {
  'init-loading': 'Запускаем распознавание.',
  'init-point': 'Вытяните руку в центр экрана.',
  'init-circle': 'Обведите точки вокруг фигуры вытянутой рукой.',
  'init-select': 'Нажмите на кнопку, указывая на неё пару секунд.',
};
import CameraView from '../components/common/CameraView.js';
import HandPointer from '../components/common/HandPointer.js';

export default defineComponent({
  name: 'InitView',
  components: { CameraView, HandPointer },
  setup() {
    const route = useRoute();
    const pointer = usePointerStore();

    /** Общая строка состояния: почему ничего не происходит. */
    const status = computed(() => {
      if (pointer.loading.stage) return '';
      if (!pointer.active) {
        return pointer.blocked
          ? `${pointer.blocked} — перезагрузите страницу после разрешения`
          : 'камера не поднята: разрешите доступ в браузере';
      }
      return pointer.note || '';               // «поднимите руку: кисть не должна быть ниже плеча»
    });

    /* Звук: кнопка нужна только тому, кто ни разу не коснулся мыши и клавиатуры.
       Указатель рукой — синтетические события, браузер их активацией не считает, поэтому
       без кнопки такому человеку речь не зазвучит никогда. Любой настоящий жест
       (`gestureSeen`) снимает вопрос — и тогда задание надо повторить, ведь первая
       попытка проговорить его пришлась на заблокированный синтезатор. */
    const soundOff = computed(() => !speechWorked.value && !gestureSeen.value);
    /* Почему тихо: 'no-voice' — русского голоса в системе нет, нужен другой текст и другой
       выход; 'silent' — голос есть, но браузер молчит, значит надо просто попробовать ещё. */
    const problem = computed(() => (speechWorked.value ? '' : speechProblem.value));

    watch(gestureSeen, (seen) => {
      if (!seen) return;
      const phrase = STEP_PHRASES[route.name];
      if (phrase) saySequence([phrase]);
    });

    /** Кнопка звука: жест + повтор задания голосом, иначе непонятно, что включилось.

        Если нажали указателем рукой, браузер активации не даёт: `unlockByButton()`
        вернёт false, и вместо тишины появится подсказка нажать мышью или клавишей. */
    function unlockSound() {
      if (!unlockByButton()) return;
      const phrase = STEP_PHRASES[route.name];
      if (phrase) saySequence([phrase]);
    }

    return { status, soundOff, problem, unlockSound };
  },
  template: `
  <div class="init fixed inset-0 overflow-hidden bg-slate-950">
    <camera-view />
    <div class="init__scrim absolute inset-0 pointer-events-none
 bg-gradient-to-b from-slate-950/70 via-slate-950/35 to-slate-950/80"></div>

    <div class="init__overlay absolute inset-0 grid grid-rows-[auto_1fr_auto] items-center gap-3 px-4 py-3">

      <header v-if="soundOff || problem" class="init__bar flex flex-col items-center gap-2">
        <button v-if="soundOff"
                class="init__sound cursor-pointer rounded-xl bg-emerald-500/85 px-6 py-2
                       font-semibold text-emerald-950 transition hover:bg-emerald-400"
                data-pointer-click
                @click="unlockSound">🔊 включить звук и подсказки</button>

        <!-- голос есть, но браузер молчит: не тупик, а ещё одна попытка -->
        <button v-if="problem === 'silent'"
                class="init__retry cursor-pointer rounded-xl bg-amber-400/90 px-6 py-2
                       font-semibold text-amber-950 transition hover:bg-amber-300"
                data-pointer-click
                @click="unlockSound">🔊 звук не зазвучал — попробовать ещё раз</button>

        <!-- нажали рукой: браузер такую активацию не считает, нужен настоящий ввод -->
        <p v-if="problem === 'no-gesture'"
           class="init__gesture-hint rounded-lg bg-slate-950/75 px-4 py-2 text-center
                  text-amber-200/95 backdrop-blur-sm">
          Рукой звук не включить: нажмите мышью или клавишей.
        </p>

        <!-- русского голоса в системе правда нет: кнопка не поможет, нужен голос -->
        <p v-if="problem === 'no-voice'"
           class="init__silent rounded-lg bg-slate-950/75 px-4 py-2 text-center
                  text-amber-200/95 backdrop-blur-sm">
          В системе нет русского голоса. Добавьте его: Устная речь → Управление голосами.
        </p>
      </header>

      <div class="init__stage grid place-items-center">
        <router-view />
      </div>

      <p v-if="status" class="init__status mx-auto rounded-lg bg-slate-950/70 px-3 py-1 text-center leading-snug text-amber-300/90 backdrop-blur-sm">
        {{ status }}
      </p>
      <div v-else></div>
    </div>

    <!-- указатель: камера поднимается сразу, скелет считается здесь же, в браузере -->
    <hand-pointer />
  </div>`,
});
