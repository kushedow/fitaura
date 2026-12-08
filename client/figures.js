/* Фигуры эталонных поз: `figures.json` нужен плиткам поз, окну повтора и карточкам
   программы. Читаем его один раз на весь сеанс и делимся результатом — иначе каждый
   экран независимо спрашивает у сервера один и тот же файл и держит свою копию.

   Модуль отдаёт реактивную ссылку `figures` (экран подписывается на неё в
   `computed`) и `ensureFigures()` — загрузку, которую можно звать сколько угодно:
   второй и следующие вызовы вернут тот же промис. */
import { ref } from 'vue';
import { reportError } from './diagnostics.js';

/**
 * Спрайт-лист поз: статика, не API — работает без всякого сервера.
 *
 * Путь от корня сайта (`/figures.json`), а не относительный: в `index.html` стоит
 * `<base href="/vue/">`, поэтому «figures.json» уходил на `/vue/figures.json`, где
 * SPA-фолбэк отдаёт `index.html` с кодом 200 и типом `text/html` — разбор JSON падал,
 * и иконки упражнений пропадали. Проверяем тип ответа, чтобы не сломаться так снова,
 * и пробуем файл рядом с клиентом, если корень не подошёл.
 */
async function loadFigures() {
  let last = null;
  for (const path of ['/figures.json', 'figures.json']) {
    try {
      const res = await fetch(path, { cache: 'no-store' });
      const type = res.headers.get('content-type') || '';
      if (!res.ok || !type.includes('json')) throw new Error(`HTTP ${res.status}, ${type}`);
      return await res.json();
    } catch (err) {
      last = err;                     // корень не подошёл — пробуем рядом с клиентом
    }
  }
  throw last || new Error('figures.json не найден');
}

/** { figureId: { … } } как в figures.json, или null, пока файл не пришёл. */
export const figures = ref(null);

let pending = null;

export function ensureFigures() {
  if (figures.value) return Promise.resolve(figures.value);
  if (pending) return pending;
  pending = loadFigures().then(
    (data) => {
      figures.value = (data && data.figures) || null;
      pending = null;
      return figures.value;
    },
    (err) => {
      pending = null;                     // сервер не ответил — попробуем в следующий раз
      reportError('фигурки поз', err || 'figures.json не загрузился');
      return null;
    },
  );
  return pending;
}

/** Фигура по имени — сразу, если файл уже загружен (иначе undefined). */
export function figure(name) {
  return figures.value ? figures.value[name] : undefined;
}
