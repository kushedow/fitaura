/* Строки списка «упражнения с прогрессом» для правой колонки.

   Два режима живут в одном месте:
   - свободный режим — весь каталог, по нему же и переключаемся между упражнениями;
   - тренировка — агрегат по плану: одно упражнение одной строкой с суммой цели
     («12 приседаний» из двух пунктов), плюс упражнения, сделанные сверх плана.

   Время, точность и повторы приходят из трекинга (`training.trackedExercises`),
   поэтому функция чистая: ей отдают каталог, план и уже посчитанный трекинг. */
import { timeLabel } from './stores/training.js';

/**
 * @param {object} options
 * @param {Array} options.exercises  каталог упражнений
 * @param {Array} options.tracked    `training.trackedExercises` — что уже сделано
 * @param {Array} options.planItems  пункты текущей тренировки (`[]` в свободном режиме)
 * @param {Function} options.resolve uuid пункта → упражнение каталога
 * @param {string|null} options.activeId  id открытого упражнения
 */
export function trackedRows({ exercises = [], tracked = [], planItems = [], resolve = null, activeId = null }) {
  const done = new Map(tracked.map((row) => [row.exerciseId, row]));

  const makeRow = (spec) => {
    const trackedRow = done.get(spec.id);
    return {
      exerciseId: spec.id,
      uuid: spec.uuid,
      name: spec.name,
      unit: spec.kind === 'static_hold' ? 'hold' : 'reps',
      targetReps: 0,
      targetHold: 0,
      timeMs: trackedRow ? trackedRow.timeMs : 0,
      timeLabel: trackedRow ? trackedRow.timeLabel : timeLabel(0),
      accuracy: trackedRow ? trackedRow.accuracy : null,
      reps: trackedRow ? trackedRow.reps : 0,
      repScores: trackedRow ? trackedRow.repScores : [],
      sets: trackedRow ? trackedRow.sets : 0,
      active: spec.id === activeId,
      started: Boolean(trackedRow && (trackedRow.timeMs > 0 || trackedRow.sets > 0)),
    };
  };

  // свободный режим: каталог целиком — по нему же и переключаемся
  if (!planItems.length) return exercises.map(makeRow);

  const rows = new Map();
  for (const item of planItems) {
    if (item.kind !== 'exercise') continue;
    const spec = resolve ? resolve(item.uuid) : null;
    if (!spec) continue;
    const row = rows.get(spec.id) || makeRow(spec);
    row.targetReps += item.reps || 0;
    row.targetHold += item.seconds || 0;
    rows.set(spec.id, row);
  }

  // упражнения, сделанные сверх плана, тоже показываем
  for (const trackedRow of done.values()) {
    if (rows.has(trackedRow.exerciseId)) continue;
    const spec = resolve ? resolve(trackedRow.exerciseId) : null;
    rows.set(trackedRow.exerciseId, {
      ...trackedRow,
      uuid: spec ? spec.uuid : null,
      targetReps: 0,
      targetHold: 0,
      active: trackedRow.exerciseId === activeId,
    });
  }

  // порядок плана: строки пронумерованы, поэтому список не перескакивает
  return [...rows.values()];
}

/** Сколько сегментов в полоске: по числу повторов цели (у статики — один). */
export function segmentCount(row) {
  return Math.max(1, Math.min(row.targetReps || row.reps || 1, 40));
}

/** Счётчик: «12/12» когда есть цель, иначе просто число повторов. */
export function countLabel(row) {
  return row.targetReps ? `${row.reps}/${row.targetReps}` : `${row.reps}`;
}
