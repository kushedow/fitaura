/* Панель управления: выбор упражнения, ракурс, зеркало, звук, подходы, профиль. */
import { defineComponent } from 'vue';
import { useExerciseStore } from '../stores/exercise.js';
import { useProfileStore } from '../stores/profile.js';
import { useTrainingStore } from '../stores/training.js';
import { useUiStore } from '../stores/ui.js';

export default defineComponent({
  name: 'ControlPanel',
  setup() {
    const exercise = useExerciseStore();
    const training = useTrainingStore();
    const ui = useUiStore();
    const profile = useProfileStore();

    const views = [
      { id: 'auto', label: 'авто' },
      { id: 'side', label: 'сбоку' },
      { id: 'front', label: 'фронтально' },
    ];

    return { exercise, training, ui, profile, views };
  },
  template: `
  <div class="grid gap-4">

    <!-- упражнение -->
    <section>
      <h2 class="text-[11px] uppercase tracking-widest text-slate-500 font-bold mb-2">Упражнение</h2>
      <select :value="exercise.exerciseId"
              @change="exercise.select($event.target.value)"
              class="w-full px-3 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-sm
                     hover:border-slate-600 focus:outline-none focus:border-emerald-500 transition">
        <option v-for="ex in exercise.exercises" :key="ex.id" :value="ex.id">
          {{ ex.name }} · {{ ex.view === 'side' ? 'сбоку' : 'фронтально' }}
        </option>
      </select>
    </section>

    <!-- камера и режимы -->
    <section class="flex flex-wrap items-center gap-2">
      <button v-if="!exercise.running" @click="exercise.startCamera()"
              class="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-emerald-950
                     text-sm font-bold transition">Включить камеру</button>
      <button v-else @click="exercise.stopCamera()"
              class="px-4 py-2 rounded-xl bg-slate-800 border border-red-400/40 text-red-200
                     text-sm font-semibold hover:bg-red-950/60 transition">Стоп</button>

      <button @click="exercise.resetCounter()"
              class="px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-slate-300
                     text-sm hover:border-slate-600 transition">Сброс счёта</button>

      <div class="inline-flex rounded-xl overflow-hidden border border-slate-700 bg-slate-900">
        <button v-for="v in views" :key="v.id" @click="ui.setView(v.id)"
                class="px-3 py-2 text-[13px] border-l border-slate-700 first:border-l-0 transition"
                :class="ui.viewOverride === v.id ? 'bg-emerald-500/15 text-emerald-300 font-semibold' : 'text-slate-400 hover:text-slate-200'">
          {{ v.label }}
        </button>
      </div>

      <label class="inline-flex items-center gap-1.5 text-[13px] text-slate-400 select-none cursor-pointer">
        <input type="checkbox" :checked="ui.mirror" @change="ui.toggleMirror()"
               class="accent-emerald-500"> зеркало
      </label>
      <label class="inline-flex items-center gap-1.5 text-[13px] text-slate-400 select-none cursor-pointer">
        <input type="checkbox" :checked="ui.sound" @change="ui.toggleSound()"
               class="accent-emerald-500"> звук
      </label>
    </section>

    <!-- подходы -->
    <section class="rounded-xl border border-slate-700/70 bg-slate-900/60 p-3 grid gap-2">
      <div class="flex items-baseline justify-between">
        <h2 class="text-[11px] uppercase tracking-widest text-slate-500 font-bold">Подход</h2>
        <span class="text-[11px] text-slate-500">цель {{ training.plan.reps }} повторов</span>
      </div>
      <div class="flex items-center gap-2">
        <span class="text-2xl font-extrabold tabular-nums">{{ training.currentReps }}</span>
        <span class="text-slate-500 text-sm">/ {{ training.plan.reps }}</span>
        <button @click="training.finishSet()"
                class="ml-auto px-3 py-1.5 rounded-lg bg-sky-500/15 border border-sky-400/40
                       text-sky-200 text-[13px] font-semibold hover:bg-sky-500/25 transition">
          Завершить подход
        </button>
      </div>
      <div class="flex gap-2 text-[12px] text-slate-400">
        <span>подходов: <b class="text-slate-200">{{ training.totalSets }}</b></span>
        <span>·</span>
        <span>всего повторов: <b class="text-slate-200">{{ training.totalReps }}</b></span>
        <span>·</span>
        <span>{{ training.durationLabel }}</span>
      </div>
      <div v-if="!training.run" class="flex gap-2 pt-1">
        <button v-if="!training.isActive" @click="training.start()"
                class="px-3 py-1.5 rounded-lg bg-emerald-500/15 border border-emerald-400/40
                       text-emerald-200 text-[13px] font-semibold hover:bg-emerald-500/25 transition">
          Начать тренировку
        </button>
        <button v-else @click="training.finish()"
                class="px-3 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-slate-300
                       text-[13px] hover:border-slate-600 transition">
          Завершить тренировку
        </button>
      </div>
    </section>

    <!-- профиль и калибровка -->
    <section class="rounded-xl border border-slate-700/70 bg-slate-900/60 p-3 grid gap-2">
      <div class="flex items-baseline justify-between">
        <h2 class="text-[11px] uppercase tracking-widest text-slate-500 font-bold">Профиль</h2>
        <span class="text-[11px]" :class="profile.isCalibrated ? 'text-emerald-400' : 'text-amber-400'">
          {{ profile.isCalibrated ? 'откалиброван' : 'не откалиброван' }}
        </span>
      </div>
      <div class="flex gap-2">
        <input :value="profile.name" @input="profile.setName($event.target.value)"
               placeholder="имя" class="flex-1 px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700
               text-[13px] focus:outline-none focus:border-emerald-500">
        <input :value="profile.heightCm ?? ''" @input="profile.setHeight($event.target.value)"
               placeholder="рост, см" class="w-24 px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700
               text-[13px] focus:outline-none focus:border-emerald-500">
      </div>
      <div class="flex gap-2">
        <button @click="profile.capture('t', exercise.metrics)"
                class="flex-1 px-2 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-[12px]
                       hover:border-slate-600 transition">Снять T-позу</button>
        <button @click="profile.capture('a', exercise.metrics)"
                class="flex-1 px-2 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-[12px]
                       hover:border-slate-600 transition">Снять A-позу</button>
      </div>
      <div v-if="profile.calibration.tPose" class="text-[11px] text-slate-500">
        T: размах {{ profile.calibration.tPose.wristSpan }}, таз {{ profile.calibration.tPose.hipRatio }}
      </div>
      <div v-if="profile.calibration.aPose" class="text-[11px] text-slate-500">
        A: размах {{ profile.calibration.aPose.wristSpan }}, таз {{ profile.calibration.aPose.hipRatio }}
      </div>
    </section>
  </div>`,
});
