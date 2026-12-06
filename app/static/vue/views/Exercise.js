/* Экран упражнения: шапка (назад + название + «Начать/Пауза»), камера, шаги, панель.

   Ширина не ограничена: это рабочий экран, а не текст для чтения — камера и план должны
   занимать всё окно, иначе на большом мониторе половина экрана пустует.
   Открывается либо свободно (?exercise=<uuid>), либо из тренировки
   (?training=<id>&item=<номер пункта>) — во втором случае перерывы идут по порядку,
   а справа виден весь план с иконками упражнений и перерывами.

   Отдельной страницы программы нет: выбор тренировки ведёт сюда, к её первому пункту.
   Счёт по умолчанию стоит на паузе («Начать» в правом верхнем углу), чтобы человек
   успел встать перед камерой; «Пауза» останавливает счёт, не гася камеру.

   Два режима экрана:
     · **упражнение идёт** — указатель рукой выключен: круг поверх кадра только мешал бы;
     · **счёт стоит** — пауза, перерыв или руки скрещены — включается указатель, и до
       кнопок («Начать», «пропустить перерыв», план справа) можно добраться рукой.
   Жест «руки скрещены» держим 2 с: это и есть способ остановить упражнение без мыши. */
import { computed, defineComponent, onBeforeUnmount, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import StageArea from '../components/camera/StageArea.js';
import PoseSteps from '../components/camera/Poses.js';
import RestCard from '../components/common/RestCard.js';
import DropdownMenu from '../components/common/DropdownMenu.js';
import HandPointer from '../components/common/HandPointer.js';
import SidePanel from '../components/panel/Panel.js';
import { useExerciseStore } from '../stores/exercise.js';
import { useTrainingStore } from '../stores/training.js';
import { useUiStore } from '../stores/ui.js';
import { downloadJson } from '../download.js';
import {
  firstExerciseIndex, isItemComplete, itemTarget, trainingJson,
} from '../trainings/index.js';
import { sayContinue, sayExercise, sayRest } from '../sound.js';

export default defineComponent({
  name: 'ExerciseView',
  components: { StageArea, PoseSteps, RestCard, SidePanel, DropdownMenu, HandPointer },
  setup() {
    const route = useRoute();
    const router = useRouter();
    const exercise = useExerciseStore();
    const training = useTrainingStore();
    const ui = useUiStore();

    // --- контекст тренировки ---
    const run = computed(() => training.run);
    /** Название программы, шаг которой сейчас идёт (в свободном режиме его нет). */
    const runTitle = computed(() => (run.value ? training.runTraining?.title || '' : ''));
    const items = computed(() => training.runItems);
    const item = computed(() => training.runItem);
    const isRest = computed(() => item.value?.kind === 'rest');

    const nextItem = computed(() => {
      const idx = run.value?.index;
      if (idx == null) return null;
      return items.value[idx + 1] || null;
    });
    const nextLabel = computed(() => {
      const n = nextItem.value;
      if (!n) return 'конец тренировки';
      if (n.kind === 'rest') return `перерыв ${n.seconds || 0} с`;
      const ex = exercise.byUuid(n.uuid);
      return ex ? `${ex.name} · ${itemTarget(n)}` : 'упражнение';
    });

    /**
     * Открытый повтор — из адреса: ?replay=<uuid>&rep=<номер с единицы>.
     * Внутри тренировки рядом живут ?training=<id>&item=<номер пункта>.
     */
    const replayTarget = computed(() => {
      const uuid = route.query.replay;
      if (!uuid) return null;
      const repNumber = Number(route.query.rep);
      return {
        uuid: String(uuid),
        index: Number.isFinite(repNumber) && repNumber > 0 ? Math.floor(repNumber) : 1,
      };
    });

    // --- автопереход: набрали нужное — идём дальше без кнопок ---
    const itemComplete = computed(() => isItemComplete(item.value, {
      currentReps: training.currentReps,
      sequenceStatus: exercise.sequence?.status || '',
    }));
    let advanceTimer = 0;

    function clearAdvance() {
      if (advanceTimer) {
        clearTimeout(advanceTimer);
        advanceTimer = 0;
      }
    }

    /** Небольшая пауза, чтобы человек увидел счётчик и услышал звук. */
    function scheduleAdvance() {
      const idx = run.value?.index;
      if (idx == null || advanceTimer) return;
      advanceTimer = setTimeout(() => {
        advanceTimer = 0;
        if (run.value?.index !== idx) return;          // уже ушли на другой пункт
        next();
      }, 800);
    }

    watch(itemComplete, (done) => {
      if (done) scheduleAdvance();
      else clearAdvance();
    });

    // --- перерыв ---
    const restLeft = ref(0);
    let restTimer = 0;

    // Пришли с отдыха — к названию упражнения добавим «Продолжаем». Флаг ставит
    // stopRest, а фразу говорит объявление начала упражнения: так «Продолжаем»
    // и название звучат одним предложением, а не двумя подряд.
    let pendingContinue = false;

    function stopRest(clear = true, announce = false) {
      const wasResting = Boolean(restTimer);
      if (restTimer) {
        clearInterval(restTimer);
        restTimer = 0;
      }
      if (clear) restLeft.value = 0;
      exercise.resume();
      // «Продолжаем» — только если отдых действительно закончился и мы не уходим
      // в свободный режим: при смене экрана это было бы лишним словом
      if (announce && wasResting) pendingContinue = true;
    }

    function startRest(current) {
      stopRest();
      if (current?.kind !== 'rest') return;
      exercise.pause();
      restLeft.value = current.seconds || 30;
      if (current.seconds) sayRest();
      restTimer = setInterval(() => {
        restLeft.value = Math.max(0, restLeft.value - 1);
        if (restLeft.value === 0) {
          stopRest(false, true);          // отдых кончился — «Продолжаем»
          next();
        }
      }, 1000);
    }

    // --- начало упражнения звучит названием ---
    /** Ключ «сейчас началось упражнение»: пункт плана или выбранное упражнение.
        Перерыв и окно повтора начала не объявляют, поэтому ключ у них пустой. */
    const announceKey = computed(() => {
      if (replayTarget.value) return '';
      if (run.value) {
        const it = item.value;
        return it?.kind === 'exercise' ? `${run.value.id}:${run.value.index}:${it.uuid}` : '';
      }
      return exercise.exercise ? `free:${exercise.exercise.uuid}` : '';
    });

    watch(announceKey, (key) => {
      if (!key) return;
      // имя берём по uuid пункта: в тренировке одно и то же упражнение может стоять
      // несколько раз, и хранилище уже переключено на него
      const it = item.value;
      const ex = run.value && it?.kind === 'exercise' ? exercise.byUuid(it.uuid) : exercise.exercise;
      const name = ex?.name || '';
      if (!name) return;
      if (pendingContinue) {
        pendingContinue = false;
        sayContinue(name);                 // «Продолжаем. Отжимания»
      } else {
        sayExercise(name);                 // «Отжимания»
      }
    }, { immediate: true });

    // --- навигация по пунктам ---
    function goItem(index) {
      router.push({ name: 'exercise', query: { training: run.value.id, item: String(index) } });
    }

    function next() {
      const idx = run.value?.index;
      if (idx == null) return;
      if (item.value?.kind === 'exercise') {
        const reps = training.currentReps;
        if (reps > 0 || training.currentHoldMs > 0) training.finishSet();
        training.completeItem(idx, reps);
      }
      if (idx + 1 < items.value.length) {
        stopRest(false, true);           // отдых пропустили кнопкой — тоже «Продолжаем»
        goItem(idx + 1);
        return;
      }
      stopRest();
      training.finishRun();
      ui.toast('тренировка пройдена — так держать', 'ok');
      // последний пункт — на экран итогов: схема с подсветкой и статистика
      router.push({ name: 'finish', params: { trainingId: run.value.id } });
    }

    /* Назад из тренировки — в её категорию (страницы программы больше нет), из
       свободного режима — к плиткам тренировок. */
    function leaveToTraining() {
      const tag = (training.runTraining?.tags || [])[0];
      if (run.value && tag) router.push({ name: `category-${tag}` });
      else router.push({ name: 'workouts' });
    }

    /* Меню «...» переехало сюда со страницы программы: страницы больше нет, а действия
       нужны — забыть прогресс, начать заново, скачать план в JSON. */
    const menuItems = [
      { id: 'forget', label: 'Забыть', danger: true },
      { id: 'restart', label: 'Начать заново' },
      { id: 'download', label: 'Скачать JSON' },
    ];

    /** Упражнения этого плана: стору каталог неизвестен, id считаем здесь. */
    function planExerciseIds() {
      const data = training.runTraining;
      if (!data) return [];
      const ids = (training.runItems || [])
        .map((it) => exercise.byUuid(it.uuid))
        .filter(Boolean)
        .map((spec) => spec.id);
      return [...new Set(ids)];
    }

    function forget() {
      const data = training.runTraining;
      if (!data) return;
      training.forgetTraining(data.id, planExerciseIds());
      exercise.resetCounter();
      ui.toast('прогресс тренировки забыт', 'ok');
    }

    /** Начать заново: свежий прогон и первый пункт — с паузой, как после выбора. */
    function restart() {
      const data = training.runTraining;
      if (!data) return;
      const index = firstExerciseIndex(data);
      if (index < 0) return;
      training.restartRun(data);
      training.enterItem(data.id, index);
      exercise.pause();
      goItem(index);
    }

    function saveJson() {
      const data = training.runTraining;
      if (!data) return;
      downloadJson(`fitaura-${data.id}.json`, trainingJson(data, exercise.byUuid));
      ui.toast('программа сохранена в JSON', 'ok');
    }

    function onMenu(action) {
      if (action === 'forget') forget();
      else if (action === 'restart') restart();
      else if (action === 'download') saveJson();
    }

    /* «Начать» и «Пауза»: камера работает всегда, а счёт — по кнопке. Пришли из
       тренировки — стоим на паузе, пока человек не нажмёт «Начать». */
    /* Кнопка показывает намерение, а не то, поднялась ли камера: если её нет, «Пауза»
       всё равно остаётся «Паузой», иначе кнопка молча не переключалась бы. */
    const counting = computed(() => !exercise.paused);
    function toggleCounting() {
      if (counting.value) exercise.pause();
      else exercise.resume();
    }

    /* Указатель рукой нужен там, где счёт стоит: в свободном режиме, на паузе и в
       перерыве. Пока упражнение идёт, он выключен — иначе круг висел бы поверх кадра. */
    const uiMode = computed(() => !run.value || exercise.paused);

    /* Жест «руки скрещены»: стор уже остановил счёт, здесь включаем управление и
       объясняем, что произошло. */
    watch(() => exercise.gesture, (gesture) => {
      if (gesture !== 'crossed-arms') return;
      exercise.clearGesture();
      ui.toast('упражнение остановлено: управляйте рукой', 'info');
    });

    // --- что показать по адресу ---
    async function applyRoute(query) {
      await exercise.ensureCatalog();
      const tid = query.training ? String(query.training) : null;
      const rawIndex = query.item;
      const idx = rawIndex != null && rawIndex !== '' ? Number(rawIndex) : null;

      if (tid && idx != null && Number.isFinite(idx)) {
        const current = training.enterItem(tid, idx);
        // force: одно и то же упражнение может встретиться в тренировке дважды,
        // каждый раз это новый подход — счёт повторов начинается с нуля
        if (current?.kind === 'exercise') exercise.selectByUuid(current.uuid, true);
        else if (!exercise.exerciseId && exercise.exercises.length) exercise.select(exercise.exercises[0].id);
        startRest(current);
        // пришли из списка тренировок — ждём кнопки «Начать», кадры не считаем
        if (current?.kind === 'exercise') exercise.pause();
        return;
      }

      // свободный режим: упражнение — из адреса, из повтора или первое в каталоге
      stopRest();
      if (training.run) training.leaveRun();
      if (query.exercise) exercise.selectByUuid(String(query.exercise));
      else if (query.replay) exercise.selectByUuid(String(query.replay));
      else if (!exercise.exerciseId && exercise.exercises.length) exercise.select(exercise.exercises[0].id);
    }

    // Смена только повтора (?replay&rep) не должна перезапускать пункт тренировки:
    // иначе счётчик обнулялся бы при каждом открытии окна повтора.
    let appliedKey = null;
    watch(() => route.fullPath, () => {
      const q = route.query;
      const key = [q.training || '', q.item || '', q.exercise || ''].join('|');
      const samePlace = key === appliedKey;
      appliedKey = key;
      if (!samePlace) {
        applyRoute(q);
        return;
      }
      // сменился только повтор: пункт тренировки не трогаем, но в свободном режиме
      // подтягиваем упражнение того повтора, который открыли
      if (!q.training && q.replay) exercise.selectByUuid(String(q.replay));
    }, { immediate: true });
    onBeforeUnmount(() => {
      stopRest();
      clearAdvance();
    });

    return {
      exercise, training, run, runTitle, isRest, restLeft, nextLabel, next, leaveToTraining,
      replayTarget, counting, toggleCounting, uiMode,
      menuItems, onMenu,
    };
  },
  template: `
  <div class="exercise min-h-screen">

    <!-- шапка: назад, название программы (если идёт тренировка) и упражнение -->
    <header class="exercise__header w-full px-4 pt-4 flex items-center gap-3"
            :data-uuid="exercise.exercise?.uuid">
      <button @click="leaveToTraining"
              class="exercise__back cursor-pointer shrink-0 px-3 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-slate-300 hover:border-slate-600 hover:text-slate-100 transition cursor-pointer">
        ← Назад
      </button>
      <div class="exercise__titles min-w-0 grid leading-tight">
        <span v-if="runTitle" class="exercise__program uppercase tracking-widest text-slate-500 font-bold truncate">
          {{ runTitle }}
        </span>
        <h1 class="exercise__title truncate">{{ exercise.exercise?.name || '—' }}</h1>
      </div>

      <!-- Счёт по кнопке: «Начать» — пошли кадры, «Пауза» — камера жива, счёт стоит.
           В свободном режиме кнопки нет: там упражнение смотрят, а не ведут тренировку. -->
      <button v-if="run && !isRest"
              @click="toggleCounting"
              :data-running="counting ? 'yes' : 'no'"
              class="exercise__start shrink-0 ml-auto px-5 py-2 rounded-xl font-bold transition cursor-pointer"
              :class="counting
                ? 'bg-slate-800 text-slate-200 border border-slate-600 hover:border-amber-400/70 hover:text-amber-200'
                : 'bg-emerald-500 text-emerald-950 hover:bg-emerald-400'"
              data-pointer-click>
        {{ counting ? 'Пауза' : 'Начать' }}
      </button>

      <!-- режим управления: пока упражнение идёт, указателя нет — говорим, как вернуть -->
      <span v-if="run && !uiMode"
            class="exercise__gesture-hint shrink-0 text-slate-500 t-caption">
        руки скрещены 2 с — пауза и управление рукой
      </span>

      <!-- меню тренировки: забыть, начать заново, скачать JSON -->
      <dropdown-menu v-if="run" class="exercise__menu shrink-0" :items="menuItems"
                     label="ещё: забыть, начать заново, скачать JSON" @pick="onMenu" />
    </header>

    <div class="exercise__body w-full px-4 py-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_380px]">

      <section class="exercise__main grid gap-3 content-start">
        <!-- перерыв между упражнениями -->
        <rest-card v-if="isRest" :left="restLeft" :next="nextLabel" @skip="next" />

        <!-- видео или повтор на его месте; во время перерыва камера остаётся
             смонтированной, просто на паузе -->
        <div class="exercise__stage relative">
          <stage-area :replay="replayTarget" />

          <!-- эталонные позы — поверх кадра слева, сверху вниз: глаз и так на камере,
               а отдельной полосой под ней они отнимали высоту у видео -->
          <pose-steps v-if="!replayTarget" class="exercise__poses absolute left-3 top-3" />
        </div>
      </section>

      <!-- min-w-0: длинное название упражнения в плане иначе растягивает колонку
           и вылезает за окно — сетка уважает min-content детей -->
      <aside class="exercise__aside min-w-0 overflow-hidden rounded-2xl border border-slate-700/70 bg-slate-900/40 p-4 grid gap-3 content-start">
        <side-panel />
      </aside>
    </div>

    <!-- указатель рукой: только когда счёт стоит — кнопки и план нажимаются им же -->
    <hand-pointer v-if="uiMode" />
  </div>`,
});
