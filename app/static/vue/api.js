/* Тонкая обёртка над REST-API сервера fitaura. Никаких зависимостей. */

async function call(path, options = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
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
  shots: (limit = 10) => call(`/api/shots?limit=${limit}`),

  frame: (payload) => call('/api/frame', { method: 'POST', body: JSON.stringify(payload) }),

  /** Только скелет: указатель рукой на экране тренировок (без упражнения и счётчиков). */
  pose: (payload) => call('/api/pose', { method: 'POST', body: JSON.stringify(payload) }),

  /** Сохранить запись повтора на сервере (если включена галочка). */
  saveReplay: (payload) => call('/api/replay', { method: 'POST', body: JSON.stringify(payload) }),

  /** Прочитать сохранённый повтор: та же пара «упражнение + тренировка» и номер. */
  loadReplay: ({ exerciseId, trainingId, source, rep }) => call(
    `/api/replay?exercise_id=${encodeURIComponent(exerciseId)}`
    + `&training_id=${encodeURIComponent(trainingId)}`
    + `&source=${encodeURIComponent(source || '')}&rep=${rep}`,
  ),

  /** Спрайт-лист поз: скелеты человечков для плиток и эталона. */
  figures: () => call('/figures.json'),
};
