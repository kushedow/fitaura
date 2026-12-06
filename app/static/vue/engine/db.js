/* Мелочи журнала, которых ждёт конвейер кадров.

   Полноценная база кадров у клиента своя — `../db.js` (IndexedDB: кадры и повторы).
   Здесь только чистые функции без хранилища, чтобы `pipeline.js` (порт серверного
   обработчика) не тянул за собой второй IndexedDB-слой. */

/** Ориентация тела к камере по отношению ширины таза к длине торса. */
export function orientationFromRatio(hipRatio) {
  if (hipRatio == null) return 'unknown';
  if (hipRatio >= 0.45) return 'frontal';
  if (hipRatio >= 0.30) return 'angled';
  if (hipRatio > 0.0) return 'side';
  return 'unknown';
}
