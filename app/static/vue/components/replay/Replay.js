/* Окно повтора упражнения: вместо камеры — закольцованная анимация скелета
   (движение точек, не видео), оценка повтора и эталонные позы.

   Кадры пишет exercise store: пока повтор выполняется, скелет сохраняется ~10 раз
   в секунду вместе с временем от начала повтора, целевой позой и точностью кадра.
   Записи живут в памяти сессии — после перезагрузки страницы их нет, поэтому
   отсутствующую запись окно спрашивает у сервера.

   Экран сам ничего не рисует: картинка с кольцом оценки — `ReplayStage`, позы —
   `ReplayRefs`, таймлайн — `ReplayTimeline`, время и «какой кадр показан» —
   `useReplayPlayback`. Здесь остаются источник записи, оценка повтора, подписи
   и закрытие окна.

   Управление: клик по картинке — пауза/продолжить, клик по таймлайну — перемотка. */
import { computed, defineComponent, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api } from '../../api.js';
import * as localDb from '../../db.js';
import { useSettingsStore } from '../../stores/settings.js';
import { accuracyStyle, repScoreFromFrames } from '../../accuracy.js';
import { figureToSvg } from '../../draw.js';
import { ensureFigures, figures } from '../../figures.js';
import { buildSegments } from '../../levels.js';
import { replaySource } from '../../replays.js';
import { useExerciseStore } from '../../stores/exercise.js';
import { useTrainingStore } from '../../stores/training.js';
import { useReplayPlayback } from '../../composables/useReplayPlayback.js';
import ReplayRefs from './ReplayRefs.js';
import ReplayStage from './ReplayStage.js';
import ReplayTimeline from './ReplayTimeline.js';

export default defineComponent({
  name: 'ReplayPanel',
  components: { ReplayRefs, ReplayStage, ReplayTimeline },
  props: {
    /** uuid упражнения из адреса (?replay=<uuid>) */
    uuid: { type: String, default: '' },
    /** номер повтора из адреса (?rep=<n>), с единицы */
    repNumber: { type: Number, default: 1 },
  },
  setup(props) {
    const router = useRouter();
    const route = useRoute();
    const exercise = useExerciseStore();
    const training = useTrainingStore();

    onMounted(ensureFigures);

    /** Индекс повтора: в адресе он с единицы, в записях — с нуля. */
    const index = computed(() => Math.max(0, (props.repNumber || 1) - 1));
    const spec = computed(() => (props.uuid ? exercise.byUuid(props.uuid) : null));
    const record = computed(() => {
      const id = spec.value?.id;
      return id ? exercise.replays[id] || null : null;
    });
    const localRep = computed(() => record.value?.reps[index.value] || null);

    /** Запись с сервера — если локальной нет (страницу перезагрузили или другая сессия). */
    const remoteRep = ref(null);
    const remoteState = ref('idle');    // idle | loading | done | empty | error
    const remoteError = ref('');
    const rep = computed(() => localRep.value || remoteRep.value);
    const frames = computed(() => rep.value?.frames || []);
    const aspect = computed(() => record.value?.aspect || remoteRep.value?.aspect || 4 / 3);

    /** Локальной записи нет — спрашиваем сервер (если повторы туда сохранялись). */
    async function loadRemote() {
      if (localRep.value || !spec.value || remoteState.value === 'loading') return;
      remoteState.value = 'loading';
      try {
        // тот же ключ, что писал exercise store: план и пункт, иначе free|<id>
        const run = route.query.training
          ? { id: String(route.query.training), index: Number(route.query.item) || 0 }
          : null;
        // Сначала локальная база браузера: без настроенного сервера повторы живут там.
        let data = await localDb.getRep(spec.value.uuid, training.trainingId, index.value + 1);
        if (!data) data = await localDb.findRep(spec.value.uuid, index.value + 1);
        if (!data && useSettingsStore().hasServer) {
          data = await api.loadReplay({
            exerciseId: props.uuid,
            trainingId: training.trainingId,
            source: replaySource(run, spec.value.id),
            rep: index.value + 1,
          });
        }
        const hasFrames = Boolean(data && Array.isArray(data.frames) && data.frames.length);
        // у локальной записи нет created_at — показываем время сохранения
        remoteRep.value = hasFrames
          ? { at: data.createdAt || data.created_at, durationMs: data.durationMs || data.duration_ms,
              frames: data.frames, aspect: data.aspect }
          : null;
        remoteState.value = hasFrames ? 'done' : 'empty';
      } catch (err) {
        remoteError.value = err.message || 'ошибка';
        // 404 — записи на сервере нет, остальное — сервер не ответил
        remoteState.value = /404/.test(remoteError.value) ? 'empty' : 'error';
      }
    }

    // каталог и uuid могут появиться позже, чем смонтировалось окно (deep link + reload),
    // поэтому пробуем ещё раз, когда появляется упражнение или меняется номер повтора
    watch([() => props.uuid, () => props.repNumber, () => spec.value], () => { loadRemote(); },
      { immediate: true });

    const startT = computed(() => (frames.value.length ? frames.value[0].t : 0));
    const duration = computed(() => {
      const list = frames.value;
      if (list.length < 2) return 0;
      return Math.max(1, list[list.length - 1].t - startT.value);
    });

    const poseNames = computed(() => (spec.value?.poses || []).map((pose) => pose.name));

    /** Сегменты таймлайна: по одному на позу, цвет — качество выполнения. */
    const segments = computed(() => buildSegments(frames.value, poseNames.value));

    const playback = useReplayPlayback(frames, duration, startT);
    const frame = computed(() => frames.value[playback.frameIndex.value] || frames.value[0] || null);
    const framePose = computed(() => {
      const step = frame.value?.step;
      if (!frame.value?.holding || typeof step !== 'number') return null;
      return { index: step, name: poseNames.value[step] || `поза ${step + 1}` };
    });
    const frameAccuracy = computed(() => (
      typeof frame.value?.alignment === 'number' ? frame.value.alignment : null
    ));

    /**
     * Оценка повтора целиком — по самой записи: среднее по позам, и только по кадрам,
     * где человек позу держал (`repScoreFromFrames`).
     *
     * Так кольцо совпадает с тем, что видно на таймлайне: зелёные сегменты — удержание,
     * они и дают оценку, а серые (переходы, подходы, возврат) в неё не входят. Раньше
     * здесь усреднялись **все** кадры записи, и повтор, где все позы взяты, показывал
     * 21–28%: из 40 кадров 34 были переходами с точностью 0.
     *
     * Если кадров удержания в записи нет (старый формат или человек ни разу не вошёл
     * в позу) — берём оценку из стора, ту же, что красит сегмент в списке.
     */
    const score = computed(() => {
      const fromFrames = repScoreFromFrames(frames.value);
      if (fromFrames != null) return fromFrames;
      const id = spec.value?.id;
      if (!id) return null;
      const row = training.trackedExercises.find((r) => r.exerciseId === id);
      const value = row?.repScores?.[index.value];
      return typeof value === 'number' ? value : null;
    });

    const durationLabel = computed(() => (
      duration.value ? `${(duration.value / 1000).toFixed(1)} с` : ''
    ));

    /**
     * Сколько времени из записи человек реально держал позы, а сколько ушло на
     * подходы, возвраты и переходы. Оценка считается только по позам, поэтому
     * без этой подписи кольцо «100%» рядом с почти полностью серым таймлайном
     * выглядит странно: серое — это не техника, это время.
     */
    const poseTimeMs = computed(() => segments.value
      .filter((segment) => segment.step != null)
      .reduce((sum, segment) => sum + segment.durationMs, 0));

    const inPoseLabel = computed(() => {
      if (!duration.value || !poseTimeMs.value) return '';
      const share = Math.round((poseTimeMs.value / duration.value) * 100);
      return `${(poseTimeMs.value / 1000).toFixed(1)} с из ${durationLabel.value} (${share}%)`;
    });

    /** Эталонные позы упражнения — те же человечки, что в плитках. */
    const poses = computed(() => (spec.value?.poses || []).map((pose) => ({
      name: pose.name,
      svg: figureToSvg(figures.value?.[pose.figure]),
    })));

    const repLabel = computed(() => `повтор ${index.value + 1}`);
    const scoreClass = (value) => accuracyStyle(value, 'text');

    /** Закрыть: убираем параметры повтора из адреса, камера возвращается. */
    const close = () => {
      const query = { ...router.currentRoute.value.query };
      delete query.replay;
      delete query.rep;
      router.push({ query });
    };

    return {
      close, poses, score, repLabel, playing: playback.playing, frame,
      framePose, frameAccuracy, durationLabel, inPoseLabel,
      positionLabel: playback.positionLabel, playheadLeft: playback.playheadLeft,
      togglePlay: playback.toggle, seekTo: playback.seekTo,
      remoteState, remoteError,
      segments, aspect, frames, scoreClass,
    };
  },
  template: `
  <div class="replay relative rounded-2xl overflow-hidden border border-slate-700/70 bg-slate-950
 aspect-[4/3] grid grid-rows-[1fr_auto]">

    <!-- клик по картинке — пауза/продолжить -->
    <div class="replay__stage relative cursor-pointer" @click="togglePlay">
      <replay-stage :frame="frame" :aspect="aspect" :score="score" :playing="playing"
                    :empty="!frames.length"
                    :empty-state="remoteState" :empty-error="remoteError" />

      <div class="replay__header absolute top-3 left-3 grid gap-1">
        <div class="flex items-center gap-2">
          <span class="replay__badge px-2 py-0.5 rounded-lg bg-slate-900/80 border border-slate-700 uppercase tracking-widest font-bold text-sky-300">повтор</span>
          <span class="replay__rep text-slate-300">{{ repLabel }}</span>
          <span v-if="durationLabel" class="replay__duration text-slate-500">· {{ durationLabel }}</span>
          <span v-if="inPoseLabel" class="replay__in-pose text-slate-500"
                title="оценка считается по позам, серое на таймлайне — переходы и возвраты">
            · в позах {{ inPoseLabel }}
          </span>
        </div>
        <!-- v-if идёт первым, v-else — сразу за ним, иначе компилятор ругается -->
        <div v-if="framePose" class="replay__pose-line flex items-center gap-2 text-slate-400">
          <span class="replay__pose px-1.5 py-0.5 rounded bg-slate-900/80 border border-slate-700">
            поза {{ framePose.index + 1 }}: {{ framePose.name }}
          </span>
          <span v-if="frameAccuracy != null" class="replay__accuracy tabular-nums" :class="scoreClass(frameAccuracy)">
            точность {{ frameAccuracy }}
          </span>
        </div>
        <div v-else class="replay__pose-line replay__pose-line--idle text-slate-500">
          вне позы
        </div>
      </div>
    </div>

    <!-- низ окна: позы упражнения, таймлайн и кнопка закрыть -->
    <div class="replay__footer p-3 grid gap-2 bg-slate-900/80 border-t border-slate-700/70">
      <div class="flex items-center gap-2">
        <replay-refs :poses="poses" :active="framePose ? framePose.index : null" />
        <button @click="close"
                class="replay__close shrink-0 px-3 py-1.5 rounded-lg bg-slate-800 border border-slate-600
 text-slate-200 font-semibold hover:border-slate-400 transition cursor-pointer">
          Закрыть
        </button>
      </div>

      <replay-timeline :segments="segments"
                       :playhead-left="playheadLeft"
                       :position-label="positionLabel"
                       :duration-label="durationLabel"
                       :playing="playing"
                       @seek="seekTo" />
    </div>
  </div>`,
});
