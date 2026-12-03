/* Training store — вся информация о тренировке: каталог тренировок, текущий прогон,
   план, подходы, повторы, история. Каталог берётся из папки trainings/. */
import { defineStore } from 'pinia';
import { TRAININGS, exerciseNumber, getTraining, itemsOf, trainingStats } from '../trainings/index.js';
import { meanAccuracy } from '../accuracy.js';

const STORAGE_KEY = 'fitaura.training';

const uid = () => (crypto.randomUUID ? crypto.randomUUID() : `t_${Date.now().toString(36)}`);
const nowIso = () => new Date().toISOString();

/** Миллисекунды → «м:сс» (для времени выполнения). */
export function timeLabel(ms) {
  const total = Math.max(0, Math.round((Number(ms) || 0) / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/** Пустая запись трекинга упражнения: время под телом и сумма точности по кадрам. */
function emptyTracked() {
  return {
    timeMs: 0,           // сколько времени человек был в упражнении под камерой
    alignSum: 0,         // сумма точности по кадрам
    alignCount: 0,       // сколько кадров с точностью
    repScores: [],       // качество каждого повтора: средняя точность за повтор
    repSum: 0,           // накопитель точности текущего (ещё не засчитанного) повтора
    repCount: 0,
  };
}

const MAX_REP_SCORES = 200;   // больше повторов в списке не показываем

function load() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
  } catch {
    return null;
  }
}

export const useTrainingStore = defineStore('training', {
  state: () => {
    const saved = load();
    return {
      // каталог из trainings/*.js
      trainings: TRAININGS,

      // одна сессия = одна тренировка; id уходит на сервер и в журнал кадров
      trainingId: saved?.trainingId || uid(),
      startedAt: saved?.startedAt || null,
      finishedAt: saved?.finishedAt || null,

      plan: saved?.plan || { sets: 3, reps: 12, restSec: 60 },
      setIndex: saved?.setIndex ?? 0,          // текущий подход, с нуля
      currentReps: 0,                          // повторов в текущем подходе
      currentHoldMs: 0,                        // удержание (статика)

      // прогон тренировки из каталога: {id, uuid, title, index, reps, startedAt, finishedAt, done}
      run: saved?.run || null,

      // по упражнению: {exerciseId, name, sets: [{reps, startedAt, finishedAt}]}
      entries: saved?.entries || [],
      events: saved?.events || [],             // журнал тренировки: повторы, подходы, отдых
    };
  },

  getters: {
    isActive: (s) => Boolean(s.startedAt && !s.finishedAt),
    totalReps: (s) => s.entries.reduce(
      (sum, e) => sum + e.sets.reduce((a, set) => a + set.reps, 0), 0,
    ),
    totalSets: (s) => s.entries.reduce((sum, e) => sum + e.sets.length, 0),
    exercisesDone: (s) => s.entries.filter((e) => e.sets.length > 0).length,
    currentEntry: (s) => s.entries.find((e) => e.active) || null,
    durationSec: (s) => {
      if (!s.startedAt) return 0;
      const end = s.finishedAt ? new Date(s.finishedAt) : new Date();
      return Math.max(0, Math.round((end - new Date(s.startedAt)) / 1000));
    },
    durationLabel() {
      const total = this.durationSec;
      const m = Math.floor(total / 60);
      const sec = total % 60;
      return `${m}:${String(sec).padStart(2, '0')}`;
    },
    summary: (s) => ({
      reps: s.entries.reduce((sum, e) => sum + e.sets.reduce((a, x) => a + x.reps, 0), 0),
      sets: s.entries.reduce((sum, e) => sum + e.sets.length, 0),
      exercises: s.entries.filter((e) => e.sets.length > 0).length,
      startedAt: s.startedAt,
      finishedAt: s.finishedAt,
    }),

    // --- каталог и прогон тренировки ---
    trainingById: () => (id) => getTraining(id),
    statsOf: () => (training) => trainingStats(training),

    /** Тренировка, которую проходим сейчас (или null в свободном режиме). */
    runTraining() {
      return this.run ? getTraining(this.run.id) : null;
    },
    runItems() {
      return itemsOf(this.runTraining);
    },
    /** Текущий пункт: упражнение или перерыв. */
    runItem() {
      if (!this.run || this.run.index == null) return null;
      return this.runItems[this.run.index] || null;
    },
    isResting() {
      return this.runItem?.kind === 'rest';
    },
    runNumber() {
      if (!this.run || this.run.index == null) return 0;
      return exerciseNumber(this.runTraining, this.run.index);
    },
    runTotal: (s) => itemsOf(getTraining(s.run?.id)).filter((i) => i.kind === 'exercise').length,
    /**
     * Список отслеженных упражнений: время выполнения и доля точности.
     * Сверху — то, что идёт сейчас, дальше по убыванию времени.
     */
    trackedExercises: (s) => s.entries
      .map((entry) => {
        const tracked = entry.tracked || emptyTracked();
        const reps = entry.sets.reduce((sum, set) => sum + (set.reps || 0), 0)
          + (entry.active ? s.currentReps : 0);
        return {
          exerciseId: entry.exerciseId,
          name: entry.name,
          unit: entry.unit,
          active: Boolean(entry.active),
          timeMs: tracked.timeMs,
          timeLabel: timeLabel(tracked.timeMs),
          accuracy: meanAccuracy(tracked.alignSum, tracked.alignCount),
          frames: tracked.alignCount,
          reps,
          repScores: tracked.repScores || [],
          sets: entry.sets.length,
        };
      })
      .filter((row) => row.timeMs > 0 || row.sets > 0)
      .sort((a, b) => (Number(b.active) - Number(a.active)) || (b.timeMs - a.timeMs)),

    /** Итог по всем отслеженным: общее время и средняя точность. */
    trackedTotal: (s) => {
      const rows = s.trackedExercises;
      const timeMs = rows.reduce((sum, row) => sum + row.timeMs, 0);
      const weighted = s.entries.reduce(
        (acc, entry) => {
          const tracked = entry.tracked || emptyTracked();
          return {
            sum: acc.sum + tracked.alignSum,
            count: acc.count + tracked.alignCount,
          };
        },
        { sum: 0, count: 0 },
      );
      return {
        rows: rows.length,
        timeMs,
        timeLabel: timeLabel(timeMs),
        accuracy: meanAccuracy(weighted.sum, weighted.count),
      };
    },

    /** Сколько упражнений уже отмечено сделанными. */
    runDone: (s) => Object.keys(s.run?.done || {}).length,
  },

  actions: {
    persist() {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        trainingId: this.trainingId,
        startedAt: this.startedAt,
        finishedAt: this.finishedAt,
        plan: this.plan,
        setIndex: this.setIndex,
        run: this.run,
        entries: this.entries,
        events: this.events.slice(-200),
      }));
    },

    /** Новая тренировка: сбрасываем прогресс, но оставляем план. */
    start() {
      this.trainingId = uid();
      this.startedAt = nowIso();
      this.finishedAt = null;
      this.setIndex = 0;
      this.currentReps = 0;
      this.currentHoldMs = 0;
      this.entries = [];
      this.events = [];
      this.persist();
      this.log('тренировка начата');
    },

    finish() {
      this.finishedAt = nowIso();
      this.closeActive();
      this.persist();
      this.log('тренировка завершена');
    },

    setPlan(patch) {
      this.plan = { ...this.plan, ...patch };
      this.persist();
    },

    /** Переключились на другое упражнение — прежнее закрываем, новое открываем. */
    selectExercise(exercise) {
      if (!exercise) return;
      this.closeActive();
      // записи из прошлых версий приходят без блока трекинга
      for (const item of this.entries) {
        if (!item.tracked) item.tracked = emptyTracked();
      }
      let entry = this.entries.find((e) => e.exerciseId === exercise.id);
      if (!entry) {
        entry = {
          exerciseId: exercise.id,
          name: exercise.name,
          unit: exercise.kind === 'static_hold' ? 'hold' : 'reps',
          sets: [],
          active: true,
          tracked: emptyTracked(),
        };
        this.entries.push(entry);
      }
      entry.active = true;
      this.currentReps = 0;
      this.currentHoldMs = 0;
      this.persist();
      this.log(`упражнение: ${exercise.name}`);
    },

    closeActive() {
      for (const entry of this.entries) entry.active = false;
    },

    /** Сервер засчитал повтор — пишем в текущий подход. */
    /**
     * Кадр обработан: копим время под телом и точность позы.
     *
     * `dtMs` — сколько прошло с предыдущего кадра, поэтому в «время выполнения»
     * попадает только то время, когда приложение действительно видело человека
     * (камера выключена или тело потеряно — счётчик стоит). Точность — средняя
     * по кадрам, в которых она вообще считалась.
     */
    track(alignment, dtMs) {
      const entry = this.currentEntry;
      if (!entry) return;
      if (!entry.tracked) entry.tracked = emptyTracked();
      const dt = Math.max(0, Math.min(Number(dtMs) || 0, 1000));
      entry.tracked.timeMs += dt;
      if (typeof alignment === 'number' && Number.isFinite(alignment)) {
        entry.tracked.alignSum += alignment;
        entry.tracked.alignCount += 1;
        // то же копим для текущего повтора: когда он засчитается, станет оценкой
        entry.tracked.repSum += alignment;
        entry.tracked.repCount += 1;
      }
    },

    recordRep(n) {
      if (this.currentReps >= n) return false;
      this.currentReps = n;
      // повтор засчитан: средняя точность за него становится оценкой этого повтора
      const entry = this.currentEntry;
      if (entry) {
        if (!entry.tracked) entry.tracked = emptyTracked();
        const tracked = entry.tracked;
        tracked.repScores.push(meanAccuracy(tracked.repSum, tracked.repCount));
        if (tracked.repScores.length > MAX_REP_SCORES) {
          tracked.repScores.splice(0, tracked.repScores.length - MAX_REP_SCORES);
        }
        tracked.repSum = 0;
        tracked.repCount = 0;
      }
      this.persist();
      return true;
    },

    recordHold(ms) {
      this.currentHoldMs = ms;
    },

    /** Закрыть подход: сохранить результат и перейти к следующему. */
    finishSet() {
      const entry = this.currentEntry;
      if (!entry) return null;
      const set = {
        reps: this.currentReps,
        holdMs: this.currentHoldMs,
        startedAt: entry.sets.at(-1)?.finishedAt || this.startedAt,
        finishedAt: nowIso(),
      };
      entry.sets.push(set);
      this.setIndex += 1;
      this.currentReps = 0;
      this.currentHoldMs = 0;
      this.persist();
      this.log(`подход ${entry.sets.length}: ${set.reps}`);
      return set;
    },

    log(text, kind = 'info', extra = null) {
      const entry = { at: nowIso(), text, kind };
      if (extra) Object.assign(entry, extra);      // например {from, ms} у интервала позы
      this.events.push(entry);
      if (this.events.length > 200) this.events.splice(0, this.events.length - 200);
    },

    // ---------- прогон тренировки из каталога ----------

    /** Начать тренировку из каталога: новая сессия и первый пункт. */
    startTraining(training) {
      if (!training) return null;
      this.start();
      this.run = {
        id: training.id,
        uuid: training.uuid,
        title: training.title,
        index: null,
        reps: null,
        startedAt: nowIso(),
        finishedAt: null,
        done: {},
      };
      const first = itemsOf(training).findIndex((i) => i.kind === 'exercise');
      this.run.index = first >= 0 ? first : 0;
      this.persist();
      this.log(`тренировка: ${training.title}`);
      return this.run;
    },

    /**
     * Открыли конкретный пункт тренировки (упражнение или перерыв).
     * Если это другая тренировка — начинаем её прогон заново.
     */
    enterItem(trainingId, index) {
      const training = getTraining(trainingId);
      if (!training) return null;
      if (!this.run || this.run.id !== trainingId || this.run.finishedAt) {
        this.startTraining(training);
      }
      const item = itemsOf(training)[index] || null;
      if (!item) return null;
      this.run.index = index;
      if (item.kind === 'exercise') {
        this.run.reps = item.reps || null;
        // цель в панели подходов равна цели из файла тренировки
        if (item.reps) this.plan = { ...this.plan, reps: item.reps };
      }
      this.persist();
      return item;
    },

    /** Пункт пройден: запоминаем, сколько повторов набралось. */
    completeItem(index, reps = 0) {
      if (!this.run) return;
      this.run.done = { ...this.run.done, [index]: reps };
      this.persist();
    },

    finishRun() {
      if (!this.run) return;
      this.run.finishedAt = nowIso();
      this.finish();
    },

    /** Вышли из тренировки в свободный режим. */
    leaveRun() {
      if (!this.run) return;
      this.run = null;
      this.persist();
    },

    reset() {
      localStorage.removeItem(STORAGE_KEY);
      this.trainingId = uid();
      this.startedAt = null;
      this.finishedAt = null;
      this.setIndex = 0;
      this.currentReps = 0;
      this.currentHoldMs = 0;
      this.run = null;
      this.entries = [];
      this.events = [];
    },
  },
});
