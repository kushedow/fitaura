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
   по нажатию), поэтому вперёд человек идёт, просто делая то, что написано. Ссылка
   «без проверки» и заголовок — здесь, потому что они общие для всех шагов. */
import { computed, defineComponent } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { usePointerStore } from '../stores/pointer.js';
import CameraView from '../components/common/CameraView.js';
import HandPointer from '../components/common/HandPointer.js';

/** Шаги по порядку: имя маршрута и подпись для счётчика прогресса. */
const STEPS = [
  { name: 'init-loading', label: 'загрузка' },
  { name: 'init-point', label: 'рука' },
  { name: 'init-circle', label: 'обводка' },
  { name: 'init-select', label: 'кнопка' },
];

export default defineComponent({
  name: 'InitView',
  components: { CameraView, HandPointer },
  setup() {
    const route = useRoute();
    const router = useRouter();
    const pointer = usePointerStore();

    const index = computed(() => Math.max(0, STEPS.findIndex((step) => step.name === route.name)));
    const steps = STEPS;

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

    const skip = () => router.push({ name: 'workouts' });

    return { steps, index, status, skip };
  },
  template: `
  <div class="init fixed inset-0 overflow-hidden bg-slate-950">
    <camera-view />
    <div class="init__scrim absolute inset-0 pointer-events-none
                bg-gradient-to-b from-slate-950/70 via-slate-950/35 to-slate-950/80"></div>

    <div class="init__overlay absolute inset-0 grid grid-rows-[auto_1fr_auto] items-center gap-3 px-4 py-3">

      <header class="init__bar mx-auto flex flex-wrap items-center justify-center gap-x-4 gap-y-1
                     rounded-xl bg-slate-950/70 px-4 py-2 backdrop-blur-sm">
        <h1 class="init__title text-[13px] tracking-tight text-slate-200">Проверим камеру</h1>

        <ol class="init__steps flex items-center gap-1.5 list-none m-0 p-0 text-[11px]">
          <li v-for="(step, i) in steps" :key="step.name" class="init__step flex items-center gap-1"
              :class="i < index ? 'text-emerald-300' : (i === index ? 'text-slate-100' : 'text-slate-500')"
              :data-step="step.name">
            <span class="init__step-num grid place-items-center w-4 h-4 rounded-full text-[10px] font-bold"
                  :class="i < index ? 'bg-emerald-500/25' : (i === index ? 'bg-slate-100/20' : 'bg-slate-700/50')">
              {{ i < index ? '✓' : i + 1 }}
            </span>
            <span class="init__step-label">{{ step.label }}</span>
          </li>
        </ol>

        <a class="init__skip cursor-pointer text-[11px] text-slate-400 underline-offset-2
                  hover:text-slate-200 hover:underline transition"
           href="#" @click.prevent="skip">без проверки</a>
      </header>

      <div class="init__stage grid place-items-center">
        <router-view />
      </div>

      <p v-if="status" class="init__status mx-auto rounded-lg bg-slate-950/70 px-3 py-1 text-center
                              text-[12px] leading-snug text-amber-300/90 backdrop-blur-sm">
        {{ status }}
      </p>
      <div v-else></div>
    </div>

    <!-- указатель: камера поднимается сразу, скелет считается в браузере -->
    <hand-pointer source="browser" />
  </div>`,
});
