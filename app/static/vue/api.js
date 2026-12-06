/* Тонкая обёртка над REST-API сервера fitaura. Никаких зависимостей.

   Адрес и токен берутся из настроек (`stores/settings.js`). Пустой адрес — рабочий
   режим: сервера нет, все функции бросают понятную ошибку, а приложение считает само.
   Так ни один экран не уходит в сеть по умолчанию. */
import { useSettingsStore } from './stores/settings.js';

function endpoint(path) {
  const settings = useSettingsStore();
  const base = settings.hasServer ? settings.serverUrl : '';
  if (!base) throw new Error('сервер не настроен — работаем локально');
  return base + path;
}

function authHeaders() {
  const settings = useSettingsStore();
  return settings.token ? { Authorization: `Bearer ${settings.token}` } : {};
}

async function call(path, options = {}) {
  const res = await fetch(endpoint(path), {
    headers: { 'Content-Type': 'application/json', ...authHeaders() },
    cache: 'no-store',
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

export const api = {
  health: () => call('/api/health'),
  exercises: () => call('/api/exercises'),
  reset: (sessionId, exerciseId) =>
    call('/api/reset', { method: 'POST', body: JSON.stringify({ session_id: sessionId, exercise_id: exerciseId }) }),

  frame: (payload) => call('/api/frame', { method: 'POST', body: JSON.stringify(payload) }),

  /** Сохранить запись повтора на сервере (если включена галочка). */
  saveReplay: (payload) => call('/api/replay', { method: 'POST', body: JSON.stringify(payload) }),

  /** Прочитать сохранённый повтор: та же пара «упражнение + тренировка» и номер. */
  loadReplay: ({ exerciseId, trainingId, source, rep }) => call(
    `/api/replay?exercise_id=${encodeURIComponent(exerciseId)}`
    + `&training_id=${encodeURIComponent(trainingId)}`
    + `&source=${encodeURIComponent(source || '')}&rep=${rep}`,
  ),

  /**
   * Спрайт-лист поз: статика, а не API — работает и без настроенного сервера.
   *
   * Путь от корня сайта (`/figures.json`), а не относительный: в `index.html` стоит
   * `<base href="/vue/">`, поэтому «figures.json» уходил на `/vue/figures.json`, где
   * SPA-фолбэк отдаёт `index.html` с кодом 200 и типом `text/html` — разбор JSON падал,
   * и иконки упражнений пропадали. Проверяем тип ответа, чтобы не сломаться так снова,
   * и пробуем файл рядом с клиентом, если корень не подошёл.
   */
  figures: async () => {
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
  },
};
