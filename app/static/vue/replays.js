/* Записи повторов: есть ли кадры, какая у повтора оценка и каким цветом красить
   сегмент полоски прогресса.

   Запись — источник правды: оценка считается по кадрам удержания (`repScoreFromFrames`),
   поэтому цвет сегмента в списке совпадает с числом в кольце окна повтора. Раньше
   эти заглядывания в `replays` были размазаны по компоненту: четыре похожие функции,
   каждая чуть иначе решала, что значит «повтор без оценки». */
import { accuracyStyle, repScoreFromFrames } from './accuracy.js';

/** Сегмент, которого ещё нет: повтор не сделан. */
export const REP_IDLE = 'bg-slate-800';

/** Повтор был, но кадров для оценки нет — светлый, «сделано и всё». */
export const REP_UNSCORED = 'bg-emerald-400/50';

/**
 * Стабильный ключ записи на сервере: план и номер пункта, иначе `free|<id>`.
 *
 * По нему запись находится после перезагрузки, когда uuid сессии уже другой.
 * Пишет его `exercise` store, читает окно повтора — поэтому ключ строится здесь,
 * а не в двух местах по-разному.
 */
export function replaySource(run, exerciseId) {
  return run ? `${run.id}|${run.index ?? 0}` : `free|${exerciseId}`;
}

/** Запись повтора из хранилища: `{ frames, aspect, … }` или null. */
export function recordedRep(replays, exerciseId, index) {
  const record = replays ? replays[exerciseId] : null;
  const rep = record && record.reps ? record.reps[index] : null;
  return rep && rep.frames ? rep : null;
}

/** Оценка повтора по его же кадрам удержания; null — если кадров нет. */
export function recordedScore(replays, exerciseId, index) {
  const rep = recordedRep(replays, exerciseId, index);
  return rep ? repScoreFromFrames(rep.frames) : null;
}

/** Есть ли запись, которую можно открыть в окне повтора. */
export function hasRecording(replays, exerciseId, index) {
  return Boolean(recordedRep(replays, exerciseId, index));
}

/**
 * Всё, что нужно одному сегменту полоски: открывается ли запись (`has`), каким
 * цветом рисовать (`class`) и какая оценка придёт в окно повтора (`score`).
 *
 * `made` — повтор уже сделан по данным тренировки: в свободном режиме это счётчик
 * повторов, в плане — сколько повторов пункта закрыто.
 */
export function repSegment(replays, exerciseId, index, made, fallbackScore = null) {
  if (!made) return { made: false, has: false, score: null, class: REP_IDLE };
  const fromFrames = recordedScore(replays, exerciseId, index);
  const score = fromFrames != null
    ? fromFrames
    : (typeof fallbackScore === 'number' ? fallbackScore : null);
  return {
    made: true,
    has: hasRecording(replays, exerciseId, index),
    score,
    class: typeof score === 'number' ? accuracyStyle(score, 'bar') : REP_UNSCORED,
  };
}
