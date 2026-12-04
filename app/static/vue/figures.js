/* Фигуры эталонных поз: `figures.json` нужен плиткам поз, окну повтора и карточкам
   программы. Читаем его один раз на весь сеанс и делимся результатом — иначе каждый
   экран независимо спрашивает у сервера один и тот же файл и держит свою копию.

   Модуль отдаёт реактивную ссылку `figures` (экран подписывается на неё в
   `computed`) и `ensureFigures()` — загрузку, которую можно звать сколько угодно:
   второй и следующие вызовы вернут тот же промис. */
import { ref } from 'vue';
import { api } from './api.js';

/** { figureId: { … } } как в figures.json, или null, пока файл не пришёл. */
export const figures = ref(null);

let pending = null;

export function ensureFigures() {
  if (figures.value) return Promise.resolve(figures.value);
  if (pending) return pending;
  pending = api.figures().then(
    (data) => {
      figures.value = (data && data.figures) || null;
      pending = null;
      return figures.value;
    },
    () => {
      pending = null;                     // сервер не ответил — попробуем в следующий раз
      return null;
    },
  );
  return pending;
}

/** Фигура по имени — сразу, если файл уже загружен (иначе undefined). */
export function figure(name) {
  return figures.value ? figures.value[name] : undefined;
}
