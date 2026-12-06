/* Training store — вся информация о тренировке: каталог тренировок, текущий прогон,
   план, подходы, повторы, история. Каталог берётся из папки trainings/. */
import { defineStore } from 'pinia';
import { TRAININGS, exerciseNumber, getTraining, itemsOf, trainingStats } from '../trainings/index.js';
import { meanAccuracy, meanScores } from '../accuracy.js';

const STORAGE_KEY = 'fitaura.training';

const uid = () => (crypto.randomUUID ? crypto.randomUUID() : `t_${Date.now().toString(36)}`);
const nowIso = () => new Date().toISOString();

/** Миллисекунды → «м:сс» (для времени выполнения). */
export function timeLabel(ms) {
  const total = Math.max(0, Math.round((Number(ms) || 0) / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/**
 * Пустая запись трекинга упражнения.
 *
 * Точность копится **по позам** и только по тем кадрам, где человек эту позу
 * держал. Раньше копили все кадры подряд — и подход к позе, и возврат, и переход
 * между позами попадали в среднее, а их точность всегда 0. Из-за этого правильно
 * сделанное упражнение выходило на ~30%: 2/3 кадров — это «дорога», а не поза.
 */
function emptyTracked() {
  return {
    timeMs: 0,           // сколько времени человек был в упражнении под камерой
    poses: {},           // номер позы → {sum, count}: точность её удержания за всю тренировку
    repPoses: {},        // то же для текущего (ещё не засчитанного) повтора
    repScores: [],       // качество каждого повтора: среднее по его позам
    repTimes: [],        // длительность каждого повтора, мс — темп и разброс на итогах
  };
}

/** Записи из localStorage могли остаться от старой версии — дозаполняем поля. */
function normalizeTracked(tracked) {
  const base = tracked || {};
  if (!base.poses || typeof base.poses !== 'object') base.poses = {};
  if (!base.repPoses || typeof base.repPoses !== 'object') base.repPoses = {};
  if (!Array.isArray(base.repScores)) base.repScores = [];
  if (!Array.isArray(base.repTimes)) base.repTimes = [];
  if (typeof base.timeMs !== 'number') base.timeMs = 0;
  return base;
}

/** Средняя точность по позам: каждая поза весит одинаково. */
function poseAccuracy(poses) {
  return meanScores(Object.keys(poses || {})
    .sort((a, b) => Number(a) - Number(b))
    .map((key) => meanAccuracy(poses[key].sum, poses[key].count)));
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
    currentEntry: (s) => s.entries.find((e) => e.active) || null,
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
        const tracked = normalizeTracked(entry.tracked);
        const reps = entry.sets.reduce((sum, set) => sum + (set.reps || 0), 0)
          + (entry.active ? s.currentReps : 0);
        const poses = poseAccuracy(tracked.poses);
        const times = (tracked.repTimes || []).filter((v) => v > 0);
        return {
          exerciseId: entry.exerciseId,
          name: entry.name,
          unit: entry.unit,
          active: Boolean(entry.active),
          timeMs: tracked.timeMs,
          timeLabel: timeLabel(tracked.timeMs),
          // точность упражнения — среднее по его позам (не по кадрам: иначе
          // дольше удерживаемая лёгкая поза перевешивает короткую трудную)
          accuracy: poses,
          held: Object.keys(tracked.poses || {}).length,
          reps,
          repScores: tracked.repScores || [],
          // темп: среднее, самое быстрое и самое долгое время повтора
          tempoMs: times.length ? Math.round(times.reduce((a, v) => a + v, 0) / times.length) : 0,
          // он же в привычных «повторах в минуту»: 2.5 с на повтор — это 24 повтора/мин
          tempoPerMin: times.length
            ? Math.round((60 * 1000) / (times.reduce((a, v) => a + v, 0) / times.length))
            : 0,
          fastestMs: times.length ? Math.min(...times) : 0,
          slowestMs: times.length ? Math.max(...times) : 0,
          repTimes: times,
          sets: entry.sets.length,
        };
      })
      .filter((row) => row.timeMs > 0 || row.sets > 0)
      .sort((a, b) => (Number(b.active) - Number(a.active)) || (b.timeMs - a.timeMs)),

    /** Итог по всем отслеженным: общее время и средняя точность. */
    trackedTotal: (s) => {
      const rows = s.trackedExercises;
      const timeMs = rows.reduce((sum, row) => sum + row.timeMs, 0);
      return {
        rows: rows.length,
        timeMs,
        timeLabel: timeLabel(timeMs),
        // упражнения весят одинаково: иначе минутная стойка перевесила бы весь план
        accuracy: meanScores(rows.map((row) => row.accuracy)),
      };
    },

    /**
     * Точность по позам текущего упражнения: `[92, null, 88]`.
     *
     * Нужна плиткам поз — чтобы рядом с зелёной плиткой («поза поймана») было
     * видно, с какой техникой она взята. Плитка и оценка отвечают на разные
     * вопросы: первая — «поймал ли», вторая — «насколько точно».
     */
    poseAccuracy: (s) => {
      const entry = s.currentEntry;
      const tracked = normalizeTracked(entry && entry.tracked);
      const keys = Object.keys(tracked.poses).map(Number).filter((n) => Number.isFinite(n));
      if (!keys.length) return [];
      const size = Math.max(...keys) + 1;
      return Array.from({ length: size }, (_, i) => {
        const acc = tracked.poses[String(i)];
        return acc ? meanAccuracy(acc.sum, acc.count) : null;
      });
    },

    /** Сколько упражнений уже отмечено сделанными. */
    runDone: (s) => Object.keys(s.run?.done || {}).length,
    /** Счёт в этом прогоне уже запускали: кнопка на плашке зовёт «Продолжить». */
    runPlaying: (s) => Boolean(s.run && s.run.playing),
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

    /**
     * Отметить, что счёт пошёл: на плашке упражнения кнопка становится «Продолжить».
     * Флаг живёт в прогоне и переживает перезагрузку — вернулись к тренировке, а она
     * уже начата, значит и звать надо продолжать.
     */
    markPlaying() {
      if (!this.run) return;
      if (this.run.playing) return;
      this.run.playing = true;
      this.persist();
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

    /**
     * Кадр обработан: копим время под телом и точность удержания позы.
     *
     * `dtMs` — сколько прошло с предыдущего кадра, поэтому в «время выполнения»
     * попадает только то время, когда приложение действительно видело человека
     * (камера выключена или тело потеряно — счётчик стоит).
     *
     * `poseStep` — номер позы, которую человек держит в этом кадре, либо null,
     * если он между позами (идёт к следующей, возвращается, стоит). Кадры без
     * позы время копят, а точность — нет: это не техника, а «дорога».
     * Сервер в таких кадрах честно отдаёт 0 (человек не в этой позе), и если
     * такие нули усреднять, правильно сделанное упражнение выходит на ~30%.
     */
    track(alignment, dtMs, poseStep = null) {
      const entry = this.currentEntry;
      if (!entry) return;
      if (!entry.tracked) entry.tracked = emptyTracked();
      const tracked = normalizeTracked(entry.tracked);
      const dt = Math.max(0, Math.min(Number(dtMs) || 0, 1000));
      tracked.timeMs += dt;
      if (poseStep == null) return;
      if (typeof alignment !== 'number' || !Number.isFinite(alignment)) return;
      for (const store of [tracked.poses, tracked.repPoses]) {
        const key = String(poseStep);
        if (!store[key]) store[key] = { sum: 0, count: 0 };
        store[key].sum += alignment;
        store[key].count += 1;
      }
    },

    recordRep(n, tempoMs = 0) {
      if (this.currentReps >= n) return false;
      this.currentReps = n;
      // повтор засчитан: его оценка — среднее по позам этого повтора.
      // Поз нет (человек ни разу не вошёл в позу) — оценки нет, а не ложный ноль.
      const entry = this.currentEntry;
      if (entry) {
        if (!entry.tracked) entry.tracked = emptyTracked();
        const tracked = normalizeTracked(entry.tracked);
        tracked.repScores.push(poseAccuracy(tracked.repPoses));
        if (tracked.repScores.length > MAX_REP_SCORES) {
          tracked.repScores.splice(0, tracked.repScores.length - MAX_REP_SCORES);
        }
        tracked.repPoses = {};
        /* Время повтора: движок считает его от первой позы до последней (`tempo_ms`
           в событии `rep`). По нему на итогах видно темп и разброс: где человек
           разогнался, а где провис. Ноль и мусор не пишем — незачем портить минимум. */
        const ms = Math.round(Number(tempoMs) || 0);
        if (ms > 0) {
          tracked.repTimes.push(ms);
          if (tracked.repTimes.length > MAX_REP_SCORES) {
            tracked.repTimes.splice(0, tracked.repTimes.length - MAX_REP_SCORES);
          }
        }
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

    /**
     * Забыть тренировку: стереть её прогон и накопленное по её упражнениям.
     *
     * `exerciseIds` — id упражнений плана: стор не знает каталога, поэтому uuid
     * пунктов в id превращает экран (`byUuid` в exercise store). Время, точность и
     * повторы этих упражнений уходят из правой колонки, отметки ✓ из карточек.
     */
    forgetTraining(trainingId, exerciseIds = []) {
      const ids = new Set(exerciseIds);
      if (ids.size) this.entries = this.entries.filter((entry) => !ids.has(entry.exerciseId));
      this.currentReps = 0;
      this.currentHoldMs = 0;
      if (this.run && this.run.id === trainingId) this.run = null;
      this.persist();
      this.log(`тренировка забыта: ${trainingId}`);
    },

    /**
     * Начать тренировку заново: свежий прогон с первого пункта.
     *
     * Статистика упражнений (время, точность) остаётся — это история сессии, а не
     * отметки плана; стереть её целиком можно кнопкой «Забыть» или сбросом.
     */
    restartRun(training) {
      if (!training) return null;
      const first = itemsOf(training).findIndex((item) => item.kind === 'exercise');
      this.run = {
        id: training.id,
        uuid: training.uuid,
        title: training.title,
        index: first >= 0 ? first : 0,
        reps: null,
        startedAt: nowIso(),
        finishedAt: null,
        done: {},
      };
      this.persist();
      this.log(`тренировка заново: ${training.title}`);
      return this.run;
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
