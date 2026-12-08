/* Пойманные ошибки: то, что приложение перехватило через try/catch и пережило.

   Камера не поднялась, модель распознавания не скачалась, голос не загрузился, IndexedDB
   не открылась — всё это приложение ловит и показывает человеку словами. Но часть таких
   сбоев видна только на своём экране (или не видна вовсе: например, не сохранилась запись
   повтора), и разобраться, «почему не работает», без консоли нельзя.

   Здесь мы складываем короткие сообщения о пойманных сбоях, а знакомство (`/init`) выводит
   их мелким серым списком под карточкой. Это диагностика, а не часть интерфейса: она
   появляется только когда что-то действительно поймали, и не мешает основному экрану.

   Список живёт в памяти сессии: перезагрузил страницу — он начинается заново. Дубликаты
   отсекаем (одна и та же ошибка в цикле кадров не должна заливать экран), длина ограничена. */
import { ref } from 'vue';

const MAX_PROBLEMS = 8;
const MAX_MESSAGE = 160;

/** { id, scope, message } — свежие сверху. */
export const problems = ref([]);

/** Коротко и без многострочности: сообщение ошибки бывает огромным. */
function shorten(value) {
  const text = String(value == null ? '' : (value.message || value)).replace(/\s+/g, ' ').trim();
  return text.length > MAX_MESSAGE ? `${text.slice(0, MAX_MESSAGE - 1)}…` : text;
}

/**
 * Запомнить пойманную ошибку: `scope` — что именно не получилось («камера», «голос»),
 * `error` — сам объект ошибки или строка.
 */
export function reportError(scope, error) {
  const message = shorten(error);
  if (!message) return null;
  const key = `${scope}: ${message}`;
  if (problems.value.some((item) => item.key === key)) return null;   // та же ошибка уже есть
  const item = { key, id: Math.random().toString(36).slice(2), scope, message };
  problems.value = [item, ...problems.value].slice(0, MAX_PROBLEMS);
  return item;
}

/** Убрать всё: кнопка на экране знакомства и сброс сессии. */
export function clearProblems() {
  problems.value = [];
}
