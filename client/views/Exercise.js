/* Экран упражнения: шапка (назад + название + «Начать/Пауза»), камера, шаги, панель.

   Ширина не ограничена: это рабочий экран, а не текст для чтения — камера и план должны
   занимать всё окно, иначе на большом мониторе половина экрана пустует.

   Высота — ровно окно, без прокрутки страницы: экран собран как `h-screen` с двумя
   колонками. Камера тянется на всё доступное место (`flex-1 min-h-0`), а план справа
   прокручивается внутри себя (`overflow-y-auto`) — раньше длинный план растягивал
   страницу, и кадр уезжал за нижний край.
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
   Жест «руки скрещены» держим 3 с, и это ровно нажатие «⏸»: то же toggleCounting,
      та же пауза, только без мыши. */
import { computed, defineComponent, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import StageArea from '../components/camera/StageArea.js';
import ExerciseTab from '../components/camera/ExerciseTab.js';
import PoseSteps from '../components/camera/Poses.js';
import HandPointer from '../components/common/HandPointer.js';
import PanelToggle from '../components/camera/PanelToggle.js';
import SidePanel from '../components/panel/Panel.js';
import { useExerciseStore } from '../stores/exercise.js';
import { useSettingsStore } from '../stores/settings.js';
import { useTrainingStore } from '../stores/training.js';
import { useUiStore } from '../stores/ui.js';
import { isItemComplete, itemTarget, planRows } from '../trainings/index.js';
import { sayContinue, sayExercise, sayRest } from '../sound.js';
import { buildRecord, saveRecord } from '../history.js';
import { useCameraStore } from '../stores/camera.js';

export default defineComponent({
  name: 'ExerciseView',
  components: {
    StageArea, ExerciseTab, PoseSteps, SidePanel, HandPointer, PanelToggle,
  },
  setup() {
    const route = useRoute();
    const router = useRouter();
    const exercise = useExerciseStore();
    const settings = useSettingsStore();
    const training = useTrainingStore();
    const ui = useUiStore();
    const camera = useCameraStore();

    // --- контекст тренировки ---
    const run = computed(() => training.run);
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
    const restTotal = ref(0);       // сколько секунд было в начале: по нему считается прогресс
    let restTimer = 0;

    /* Перерыв показывается двумя местами: заполняющийся прогресс в плашке сверху (вместо
       сегментов по повторам) и текст в подсказке внизу кадра. Отдельной карточки больше
       нет — она отнимала у камеры высоту, а говорила то же самое. */
    const restProgress = computed(() => {
      const total = restTotal.value;
      if (!total) return 0;
      return Math.max(0, Math.min(1, (total - restLeft.value) / total));
    });
    const restHint = computed(() => (isRest.value
      ? `перерыв ${restLeft.value} с · дальше: ${nextLabel.value}`
      : ''));

    // Пришли с отдыха — к названию упражнения добавим «Продолжаем». Флаг ставит
    // stopRest, а фразу говорит объявление начала упражнения: так «Продолжаем»
    // и название звучат одним предложением, а не двумя подряд.
    let pendingContinue = false;

    /* Перерыв кончился или его пропустили — следующее упражнение должно **считаться
       сразу**. Иначе переход на новый пункт ставил бы паузу (обычный вход в тренировку
       ждёт «Начать»), и человек после каждого отдыха нажимал бы кнопку заново. */
    let autoContinue = false;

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
      restTotal.value = current.seconds || 30;
      restLeft.value = restTotal.value;
      if (current.seconds) sayRest();
      restTimer = setInterval(() => {
        restLeft.value = Math.max(0, restLeft.value - 1);
        if (restLeft.value === 0) {
          autoContinue = true;            // отдых кончился — считаем следующее сразу
          stopRest(false, true);          // и говорим «Продолжаем»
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

    /* «Пропустить перерыв»: тот же переход, но с продолжением счёта. */
    function skipRest() {
      autoContinue = true;
      next();
    }

    function next() {
      const idx = run.value?.index;
      if (idx == null) {              // свободный режим: переходить некуда
        autoContinue = false;
        return;
      }
      if (item.value?.kind === 'exercise') {
        const reps = training.currentReps;
        if (reps > 0 || training.currentHoldMs > 0) training.finishSet();
        training.completeItem(idx, reps);
      }
      if (idx + 1 < items.value.length) {
        stopRest(false, true);           // уходим с отдыха — объявление скажет «Продолжаем»
        goItem(idx + 1);
        return;
      }
      stopRest();
      autoContinue = false;           // страница уходит на итоги: флаг больше не нужен
      training.finishRun();
      /* Тренировка пройдена — камера больше не нужна: гасим цикл распознавания и
         отпускаем устройство. Иначе индикатор камеры горит на экране итогов и дальше,
         хотя считать уже нечего. */
      exercise.stopCamera();
      camera.stop();
      /* Итоги кладём в историю под uuid тренировки: ссылка /finish/<uuid> остаётся
         рабочей навсегда, даже когда начнётся следующая тренировка. */
      const record = buildRecord({
        training: training.trainingById(run.value.id),
        run: training.run,
        store: training,
        resolve: exercise.byUuid,
      });
      if (record) saveRecord(record);
      ui.toast('тренировка пройдена — так держать', 'ok');
      // последний пункт — на экран итогов: схема с подсветкой и статистика
      router.push({ name: 'finish', params: { uuid: record ? record.uuid : run.value.uuid } });
    }

    /* Назад — в ленту тренировок: страниц категорий и программы больше нет. */
    function leaveToTraining() {
      router.push({ name: 'workouts' });
    }

    /* Меню «...» переехало сюда со страницы программы: страницы больше нет, а действия
       нужны — забыть прогресс, начать заново, скачать план в JSON. */
    /* «Начать» и «Пауза»: камера работает всегда, а счёт — по кнопке. Пришли из
       тренировки — стоим на паузе, пока человек не нажмёт «Начать». */
    /* Кнопка показывает намерение, а не то, поднялась ли камера: если её нет, «Пауза»
       всё равно остаётся «Паузой», иначе кнопка молча не переключалась бы. */
    const counting = computed(() => !exercise.paused);

    /* Список упражнений справа можно свернуть ярлыком у правого края кадра: на большом
       мониторе камера получает всё место, а план возвращается одним нажатием. */
    const panelOpen = ref(true);
    const togglePanel = () => { panelOpen.value = !panelOpen.value; };

    /* Полоски на ярлыке — это ход тренировки: одна полоска на упражнение плана (перерывы
       не считаем), закрашены сделанные. Номер раунда берём из пункта: по нему ярлык
       разводит полоски на группы с увеличенным просветом. В свободном режиме плана нет —
       ярлык показывает нейтральные полоски. */
    const toggleBars = computed(() => (run.value
      ? planRows(training.runTraining, run.value, exercise.byUuid, {
        currentReps: training.currentReps,
      })
        .filter((row) => row.kind === 'exercise')
        .map((row) => ({
          key: row.key,
          done: Boolean(row.done),
          round: items.value[row.index]?.round ?? null,
        }))
      : []));

    /* Режим плашки одним словом — по нему компонент решает, что показать в середине и
       справа: «Начать» / сегменты повторов с паузой / прогресс отдыха с пропуском /
       просто название. */
    const tabMode = computed(() => {
      if (!run.value) return 'free';
      if (isRest.value) return 'rest';
      return counting.value ? 'running' : 'start';
    });

    /* Высота плашки и отступ плиток поз под ней. Высота у режимов разная (65…95 px),
       поэтому не константа, а замер: раньше в `Poses.js` стояло 112 px, и в паузе под
       плашкой зияло полсотни пикселей пустоты, а при настройке плашки отступ врал. */
    const tabEl = ref(null);
    const tabH = ref(0);
    let tabObserver = null;
    let tabFrame = 0;

    function measureTab() {
      const el = tabEl.value && tabEl.value.$el;
      const h = el ? el.getBoundingClientRect().height : 0;
      if (h) tabH.value = Math.round(h);
    }

    function scheduleTabMeasure() {
      if (tabFrame) return;
      tabFrame = requestAnimationFrame(() => {
        tabFrame = 0;
        measureTab();
      });
    }

    /* Плитки начинаются через 12 px после плашки: зазор, чтобы рамка плитки не липла
       к скосу трапеции. Пока высота не измерена — прежние 112 px, чтобы плитки не
       прыгали на первом кадре. */
    const posesTop = computed(() => (tabH.value ? tabH.value + 12 : 112));

    /* Плашка сверху: в тренировке это «Раунд X. Название», в свободном режиме —
       просто название упражнения. Номер раунда берём из пункта плана: он есть только
       у круговых программ. */
    const roundNumber = computed(() => {
      const it = item.value;
      const n = it && it.round;
      return n == null ? 0 : Number(n);
    });
    const headerTitle = computed(() => {
      const name = exercise.exercise?.name || '—';
      if (!run.value || !roundNumber.value) return name;
      return `Раунд ${roundNumber.value}. ${name}`;
    });

    /* Сегментированный прогресс — по повторам **текущего** упражнения, а не по пунктам
       прогона: делаешь приседания ×12 — на плашке двенадцать сегментов, и они
       закрашиваются по мере повторов.

       У статики повторов нет, поэтому там сегменты — по позам упражнения: поймал позу,
       сегмент закрасился. Пункт уже закрыт (вернулись назад по плану) — показываем итог
       целиком. */
    const SEGMENTS_MAX = 40;

    const segments = computed(() => {
      const it = item.value;
      if (!run.value || !it || it.kind !== 'exercise') return [];

      const closed = (run.value.done || {})[run.value.index];
      const targetReps = Number(it.reps) || 0;

      let total = 1;
      let filled = 0;
      if (targetReps) {
        total = Math.max(1, Math.min(targetReps, SEGMENTS_MAX));
        const done = closed !== undefined ? Number(closed) || 0 : Number(training.currentReps) || 0;
        filled = Math.round((Math.min(done, targetReps) / targetReps) * total);
      } else {
        // статика: позы упражнения — это и есть шаги, которые надо удержать
        const poses = exercise.poses || [];
        total = Math.max(1, Math.min(poses.length || 1, SEGMENTS_MAX));
        filled = closed !== undefined
          ? total
          : poses.filter((pose) => pose.done).length;
      }

      filled = Math.max(0, Math.min(total, filled));
      return Array.from({ length: total }, (_, i) => ({
        i,
        done: i < filled,
        current: i === filled && filled < total,
      }));
    });
    /* Запускали ли счёт хоть раз: пока нет — на плашке «Начать», после остановки —
       «Продолжить». Различаем по флагу и по числу закрытых пунктов: вернулись к начатой
       тренировке из «В процессе» — она уже начата, значит «Продолжить». */
    const startedOnce = ref(training.runPlaying);
    watch(() => training.runPlaying, (playing) => { if (playing) startedOnce.value = true; });

    const startLabel = computed(() => (startedOnce.value ? 'Продолжить' : 'Начать'));

    function toggleCounting() {
      if (counting.value) {
        exercise.pause();
      } else {
        exercise.resume();
        training.markPlaying();        // дальше кнопка зовёт продолжить, а не начать
        startedOnce.value = true;
      }
    }

    /* Указатель рукой нужен там, где счёт стоит: в свободном режиме, на паузе и в
       перерыве. Пока упражнение идёт, он выключен — иначе круг висел бы поверх кадра. */
    const uiMode = computed(() => !run.value || exercise.paused);

    /* Жест «руки скрещены» (3 с) — ровно нажатие «⏸»: ставим паузу тем же действием, что и
       кнопка (`toggleCounting`), и объясняем, что произошло. Счёт идёт только когда нет
       паузы, так что повторный жест на паузе ничего не меняет. */
    watch(() => exercise.gesture, (gesture) => {
      if (gesture !== 'crossed-arms') return;
      exercise.clearGesture();
      if (!counting.value) return;
      toggleCounting();
      ui.toast('пауза: управляйте рукой', 'info');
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
        /* Пришли из списка тренировок — ждём кнопки «Начать», кадры не считаем.
           Но если это продолжение после перерыва, счёт идёт сразу: пауза там была бы
           лишним нажатием, а распознавание — выключенным до него. */
        const carryOn = autoContinue;
        autoContinue = false;
        if (current?.kind === 'exercise' && !carryOn) exercise.pause();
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
    onMounted(() => {
      nextTick(scheduleTabMeasure);
      const el = tabEl.value && tabEl.value.$el;
      if (typeof ResizeObserver === 'function' && el) {
        tabObserver = new ResizeObserver(scheduleTabMeasure);
        tabObserver.observe(el);
      }
      window.addEventListener('resize', scheduleTabMeasure);
    });

    onBeforeUnmount(() => {
      stopRest();
      clearAdvance();
      if (tabObserver) tabObserver.disconnect();
      if (tabFrame) cancelAnimationFrame(tabFrame);
      window.removeEventListener('resize', scheduleTabMeasure);
    });

    return {
      exercise, training, run, isRest, restLeft, nextLabel, next, skipRest, leaveToTraining,
      replayTarget, counting, toggleCounting, uiMode, startLabel, panelOpen, togglePanel, settings,
      toggleBars, headerTitle, segments, restHint, restProgress,
      tabMode, tabEl, posesTop,
    };
  },
  template: `
  <div class="exercise h-screen overflow-hidden flex flex-col">

    <div class="exercise__body w-full flex-1 min-h-0 px-4 py-3 grid gap-4"
         :class="panelOpen ? 'lg:grid-cols-[minmax(0,1fr)_456px]' : 'lg:grid-cols-1'">

      <!-- Колонка кадра: плашка висит поверх её верха (absolute), камера занимает всё
           остальное. Ничего не перекрывается по вертикали: позы и ярлык панели стоят
           внутри кадра и отсчитываются от измеренной высоты плашки. -->
      <section class="exercise__main relative min-h-0 flex flex-col">

        <header class="exercise__header absolute left-1/2 top-0 z-20 -translate-x-1/2"
                :data-uuid="exercise.exercise?.uuid">
          <!-- Плашка-трапеция: одна разметка на четыре режима (пауза, счёт, перерыв,
               свободный режим) — см. components/camera/ExerciseTab.js -->
          <exercise-tab ref="tabEl"
                        :mode="tabMode" :title="headerTitle" :start-label="startLabel"
                        :segments="segments" :rest-progress="restProgress"
                        @back="leaveToTraining" @toggle="toggleCounting" @skip="skipRest" />
        </header>

        <div class="exercise__stage relative flex-1 min-h-0">
          <stage-area :replay="replayTarget" :hint="restHint" />

          <!-- ярлык-переключатель списка упражнений: полоски на нём — ход тренировки -->
          <panel-toggle :open="panelOpen" :items="toggleBars" @toggle="togglePanel" />

          <!-- эталонные позы — поверх кадра слева, сверху вниз: глаз и так на камере,
               а отдельной полосой под ней они отнимали высоту у видео. На перерыве
               столбик убирается: выполнять нечего, а на его месте висит карточка отдыха
               с планом и таймером — позы в этот момент только мешают. -->
          <pose-steps v-if="!replayTarget && !isRest" :top-inset="posesTop"
                      class="exercise__poses absolute left-3" />
        </div>
      </section>

      <!-- min-w-0: длинное название упражнения в плане иначе растягивает колонку
           и вылезает за окно — сетка уважает min-content детей. Ни рамки, ни фона нет:
           панель живёт на общем фоне экрана, и кадр с ней не спорят. -->
      <aside v-if="panelOpen"
             class="exercise__aside min-w-0 min-h-0 overflow-y-auto rounded-2xl p-4 grid gap-3 content-start">
        <side-panel />
      </aside>
    </div>

    <!-- указатель рукой: только когда счёт стоит — кнопки и план нажимаются им же -->
    <hand-pointer v-if="uiMode && settings.gestures" />
  </div>`,
});
