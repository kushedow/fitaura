/* Панель справа: проверка распознавания, метрики и сводка тренировки. */
import { computed, defineComponent } from 'vue';
import { useExerciseStore } from '../stores/exercise.js';
import { useProfileStore } from '../stores/profile.js';
import { useTrainingStore } from '../stores/training.js';
import { useUiStore } from '../stores/ui.js';
import TrackedExercises from './TrackedExercises.js';

const okClass = (value, limit = 0.5) => (
  value == null ? 'text-slate-500'
    : value >= limit ? 'text-emerald-400' : 'text-amber-400'
);

export default defineComponent({
  name: 'SidePanel',
  components: { TrackedExercises },
  setup() {
    const exercise = useExerciseStore();
    const training = useTrainingStore();
    const ui = useUiStore();
    const profile = useProfileStore();

    const tabs = [
      { id: 'check', label: 'распознавание' },
      { id: 'metrics', label: 'метрики' },
      { id: 'training', label: 'тренировка' },
    ];

    const vis = computed(() => exercise.metrics || {});

    const rows = computed(() => {
      const m = vis.value;
      const need = exercise.required || [];
      const kneeVis = need.includes('knee') && !need.includes('knees') ? (m.vis_knee ?? m.vis_knees) : m.vis_knees;
      const armVis = need.includes('arm') && !need.includes('arms') ? (m.vis_arm ?? m.vis_arms) : m.vis_arms;
      return [
        { label: 'сервер', value: exercise.health?.ready ? 'готов' : 'нет', cls: exercise.health?.ready ? 'text-emerald-400' : 'text-red-400' },
        { label: 'модель', value: exercise.health ? `${(exercise.health.model.bytes / 1048576).toFixed(1)} МБ` : '—', cls: 'text-slate-300' },
        { label: 'кадров', value: `${exercise.frames} · ${exercise.mode || '—'}`, cls: 'text-slate-300' },
        { label: 'частота кадров', value: fpsLabel(), cls: fpsClass() },
        { label: 'инференс', value: exercise.inferMs ? `${Math.round(exercise.inferMs)} мс` : '—', cls: 'text-slate-300' },
        { label: 'скелет', value: exercise.detected ? 'найден' : 'нет', cls: exercise.detected ? 'text-emerald-400' : 'text-red-400' },
        { label: 'голова', value: fmt(m.vis_head), cls: okClass(m.vis_head) },
        { label: 'колени', value: fmt(kneeVis), cls: okClass(kneeVis) },
        { label: 'руки', value: fmt(armVis), cls: okClass(armVis) },
        { label: 'таз', value: fmt(m.vis_hips), cls: okClass(m.vis_hips) },
        { label: 'требуется', value: exercise.requiredLabels.join(' + ') || '—', cls: 'text-slate-400' },
        { label: 'звук', value: soundLabel(), cls: soundClass() },
      ];
    });

    function fmt(v) {
      return typeof v === 'number' ? v.toFixed(2) : '—';
    }

    /** Частота отправки: фактическая за секунду и цель из упражнения. */
    function fpsLabel() {
      if (!exercise.running) return '—';
      const target = exercise.inferFps;
      return `${exercise.fpsNow} к/с · цель ${target > 0 ? target : 'максимум'}`;
    }
    function fpsClass() {
      const target = exercise.inferFps;
      if (!exercise.running || !target) return 'text-slate-300';
      return exercise.fpsNow >= target - 1 ? 'text-emerald-400' : 'text-amber-400';
    }

    /** Ориентация ладони/носка: +1 — вверх, −1 — вниз. */
    function dirLabel(v) {
      if (typeof v !== 'number') return '—';
      const where = Math.abs(v) < 0.35 ? 'вбок' : v > 0 ? 'вверх' : 'вниз';
      return `${v > 0 ? '+' : ''}${v.toFixed(2)} · ${where}`;
    }
    function togetherLabel(v) {
      if (typeof v !== 'number') return '—';
      return v <= 0.5 ? `${v.toFixed(2)} · вместе` : v.toFixed(2);
    }
    function soundLabel() {
      if (!ui.sound) return 'выключен';
      if (!exercise.running) return 'камера выключена';
      if (!exercise.recognized) return 'молчит: тело не распознано';
      return 'готов';
    }
    function soundClass() {
      if (!ui.sound) return 'text-amber-400';
      if (!exercise.running || !exercise.recognized) return 'text-amber-400';
      return 'text-emerald-400';
    }

    return { exercise, training, ui, profile, tabs, rows, vis, dirLabel, togetherLabel, fmt };
  },
  template: `
  <div class="grid gap-3">
    <div class="inline-flex rounded-xl overflow-hidden border border-slate-700 bg-slate-900">
      <button v-for="t in tabs" :key="t.id" @click="ui.setPanel(t.id)"
              class="flex-1 px-2 py-2 text-[11px] uppercase tracking-wider transition
                     border-l border-slate-700 first:border-l-0"
              :class="ui.panel === t.id ? 'bg-emerald-500/15 text-emerald-300 font-bold' : 'text-slate-500 hover:text-slate-300'">
        {{ t.label }}
      </button>
    </div>

    <!-- проверка распознавания -->
    <dl v-if="ui.panel === 'check'" class="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1.5 text-[13px]">
      <template v-for="row in rows" :key="row.label">
        <dt class="text-slate-500">{{ row.label }}</dt>
        <dd class="text-right font-semibold tabular-nums" :class="row.cls">{{ row.value }}</dd>
      </template>
    </dl>

    <!-- метрики -->
    <dl v-else-if="ui.panel === 'metrics'" class="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1.5 text-[13px]">
      <dt class="text-slate-500">угол колена</dt>
      <dd class="text-right font-semibold tabular-nums">
        {{ vis.knee != null ? vis.knee.toFixed(0) + '°' : '—' }}
        <span class="text-slate-600 text-[11px]">(л {{ vis.knee_l?.toFixed(0) ?? '—' }} / п {{ vis.knee_r?.toFixed(0) ?? '—' }})</span>
      </dd>
      <dt class="text-slate-500">наклон корпуса</dt>
      <dd class="text-right font-semibold tabular-nums">{{ vis.trunk != null ? vis.trunk.toFixed(0) + '°' : '—' }}</dd>
      <dt class="text-slate-500">локоть</dt>
      <dd class="text-right font-semibold tabular-nums">{{ vis.elbow != null ? vis.elbow.toFixed(0) + '°' : '—' }}</dd>
      <dt class="text-slate-500">кисти над головой</dt>
      <dd class="text-right font-semibold tabular-nums">{{ vis.hands_overhead?.toFixed(2) ?? '—' }}</dd>
      <dt class="text-slate-500">размах рук</dt>
      <dd class="text-right font-semibold tabular-nums">{{ vis.wrist_span?.toFixed(2) ?? '—' }}</dd>
      <dt class="text-slate-500">размах стоп</dt>
      <dd class="text-right font-semibold tabular-nums">{{ vis.ankle_span?.toFixed(2) ?? '—' }}</dd>
      <dt class="text-slate-500">ладони</dt>
      <dd class="text-right font-semibold tabular-nums">{{ dirLabel(vis.palm_up) }}</dd>
      <dt class="text-slate-500">ладони вместе</dt>
      <dd class="text-right font-semibold tabular-nums">{{ togetherLabel(vis.hand_span) }}</dd>
      <dt class="text-slate-500">носок поднятой стопы</dt>
      <dd class="text-right font-semibold tabular-nums">{{ dirLabel(vis.toe_lift_up) }}</dd>
      <dt class="text-slate-500">видно кисти / носки</dt>
      <dd class="text-right font-semibold tabular-nums">{{ fmt(vis.vis_hands) }} / {{ fmt(vis.vis_feet) }}</dd>
      <dt class="text-slate-500">высота таза</dt>
      <dd class="text-right font-semibold tabular-nums">{{ vis.hip_height?.toFixed(2) ?? '—' }}</dd>
      <dt class="text-slate-500">точность позы</dt>
      <dd class="text-right font-semibold tabular-nums">{{ exercise.alignment ?? '—' }}</dd>
      <dt class="text-slate-500">фаза</dt>
      <dd class="text-right font-semibold">{{ exercise.phase || '—' }}</dd>
    </dl>

    <!-- тренировка -->
    <div v-else class="grid gap-2 text-[13px]">
      <div class="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1.5">
        <span class="text-slate-500">id тренировки</span>
        <span class="text-right font-mono text-[11px] text-slate-300">{{ training.trainingId.slice(0, 8) }}</span>
        <span class="text-slate-500">длительность</span>
        <span class="text-right font-semibold tabular-nums">{{ training.durationLabel }}</span>
        <span class="text-slate-500">подходов</span>
        <span class="text-right font-semibold tabular-nums">{{ training.totalSets }}</span>
        <span class="text-slate-500">повторов</span>
        <span class="text-right font-semibold tabular-nums">{{ training.totalReps }}</span>
        <span class="text-slate-500">упражнений</span>
        <span class="text-right font-semibold tabular-nums">{{ training.exercisesDone }}</span>
      </div>

      <div v-if="training.entries.length" class="mt-1 grid gap-1">
        <div v-for="entry in training.entries" :key="entry.exerciseId"
             class="flex justify-between gap-2 px-2 py-1 rounded-lg"
             :class="entry.active ? 'bg-emerald-500/10 text-emerald-200' : 'bg-slate-900/60 text-slate-400'">
          <span class="truncate">{{ entry.name }}</span>
          <span class="tabular-nums shrink-0">
            {{ entry.sets.reduce((a, s) => a + s.reps, 0) }} / {{ entry.sets.length }} подх.
          </span>
        </div>
      </div>

      <!-- отслеженные упражнения: время выполнения и доля точности -->
      <tracked-exercises class="mt-2 pt-2 border-t border-slate-700/60" />

      <div class="mt-1 max-h-40 overflow-y-auto grid gap-0.5 text-[11px] font-mono text-slate-500">
        <div v-for="(ev, i) in training.events.slice(-30).reverse()" :key="i"
             class="truncate"
             :class="ev.kind === 'rep' ? 'text-emerald-400' : ev.kind === 'hint' ? 'text-sky-400' : ev.kind === 'warn' ? 'text-amber-400' : ''">
          {{ ev.text }}
        </div>
      </div>
    </div>
  </div>`,
});
