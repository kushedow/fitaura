/* Прошедшие тренировки: снимок итогов, который живёт вечно.

   Раньше экран итогов собирался из живого стора и открывался только для текущего прогона:
   начинали следующую тренировку — и ссылка на прошедшую переставала работать («тренировка
   пройдена» → «к тренировкам»). Теперь при завершении мы кладём снимок в localStorage под
   **uuid тренировки** (он не меняется никогда), поэтому адрес `/finish/<uuid>` открывается
   всегда: из закладки, из истории браузера, через месяц и после сотни других тренировок.

   Снимок, а не ссылка на стор, по той же причине: стор хранит один текущий прогон, а итоги
   должны помнить все. В записи лежит всё, что видно на экране, — строки упражнений, время,
   точность и нагрузка по группам мышц (по ней рисуется схема).

   Ключ — uuid тренировки, поэтому повторный проход той же тренировки заменяет прошлый
   снимок: в ленте «прошлых тренировок» одна карточка на тренировку, а не десять. */
import { planRows, pluralForm } from './trainings/index.js';
import { muscleLoad } from './muscles.js';

const KEY = 'fitaura.history';
const MAX_RECORDS = 40;          // больше не храним: это итоги, а не журнал кадров

const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля',
  'августа', 'сентября', 'октября', 'ноября', 'декабря'];

/** Миллисекунды → «3,4»: секунды с десятыми, без единицы измерения. */
export function seconds(ms) {
  const value = Number(ms) || 0;
  if (!value) return '';
  return (value / 1000).toFixed(1).replace('.', ',');
}

/** Секунды → «1 час 20 мин 15 сек»: до секунды, без нулевых частей. */
export function clock(sec) {
  const total = Math.max(0, Math.round(Number(sec) || 0));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secondsLeft = total % 60;
  const parts = [];
  if (hours) parts.push(`${hours} ${pluralForm(hours, { one: 'час', few: 'часа', many: 'часов' })}`);
  if (minutes) parts.push(`${minutes} мин`);
  if (secondsLeft || !parts.length) parts.push(`${secondsLeft} сек`);
  return parts.join(' ');
}

/** ISO → «12 июня»: день и месяц без года — для шапки итогов, где год лишний. */
export function formatDayMonth(iso) {
  const date = iso ? new Date(iso) : null;
  if (!date || Number.isNaN(date.getTime())) return '—';
  return `${date.getDate()} ${MONTHS[date.getMonth()]}`;
}

/** ISO → «12 июня 2026». Пустая или битая дата — прочерк, а не «Invalid Date». */
export function formatDate(iso) {
  const date = iso ? new Date(iso) : null;
  if (!date || Number.isNaN(date.getTime())) return '—';
  return `${date.getDate()} ${MONTHS[date.getMonth()]} ${date.getFullYear()}`;
}

/** ISO → «18:40». */
export function formatTime(iso) {
  const date = iso ? new Date(iso) : null;
  if (!date || Number.isNaN(date.getTime())) return '—';
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

/** ISO → «12 июня 2026 в 18:40»: дата и время одной строкой. */
export function formatDateTime(iso) {
  return `${formatDate(iso)} в ${formatTime(iso)}`;
}

/** Длительность в мс → «18 мин 20 сек» (или «—», если считать не из чего). */
export function formatDuration(ms) {
  const value = Number(ms) || 0;
  if (value <= 0) return '—';
  return clock(value / 1000);
}

/** Сколько шла тренировка: от начала до конца (у незакрытой — до текущего момента). */
export function elapsedMsOf(record) {
  if (!record || !record.startedAt) return 0;
  const start = new Date(record.startedAt).getTime();
  const end = record.finishedAt ? new Date(record.finishedAt).getTime() : Date.now();
  if (Number.isNaN(start) || Number.isNaN(end)) return 0;
  return Math.max(0, end - start);
}

function readAll() {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) || '[]');
    return Array.isArray(list) ? list.filter((r) => r && typeof r === 'object') : [];
  } catch {
    return [];
  }
}

function writeAll(list) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list.slice(0, MAX_RECORDS)));
  } catch { /* переполнение хранилища: итоги не та история, ради которой стоит падать */ }
}

/** Все записи, свежие сверху. */
export function listRecords() {
  return readAll().sort((a, b) => String(b.finishedAt || '').localeCompare(String(a.finishedAt || '')));
}

/** Запись по uuid тренировки (а также по её id — старые ссылки и тесты). */
export function findRecord(key) {
  const wanted = String(key || '');
  if (!wanted) return null;
  return readAll().find((r) => r.uuid === wanted) || readAll().find((r) => r.id === wanted) || null;
}

/** Снимок итогов: свежий заменяет прошлый по тому же uuid. */
export function saveRecord(record) {
  if (!record || (!record.uuid && !record.id)) return null;
  const list = readAll().filter((r) => (record.uuid ? r.uuid !== record.uuid : r.id !== record.id));
  list.unshift(record);
  writeAll(list);
  return record;
}

/** Забыть итоги тренировки (по uuid или id). */
export function forgetRecord(key) {
  const wanted = String(key || '');
  writeAll(readAll().filter((r) => r.uuid !== wanted && r.id !== wanted));
}

/** Стереть историю целиком — кнопка «Забыть» на экране настроек. */
export function clearRecords() {
  writeAll([]);
}

/**
 * Строки итогов по упражнениям: план сворачивается по упражнению.
 *
 * В программах с раундами одно движение идёт несколькими пунктами — «Отжимания × 2»,
 * «Отжимания × 3» — и на итогах это должна быть одна строка с суммой.
 */
export function runRows(training, run, store, resolve) {
  if (!training) return [];
  const tracked = new Map(((store && store.trackedExercises) || []).map((r) => [r.exerciseId, r]));
  const byExercise = new Map();
  for (const row of planRows(training, run, resolve)) {
    if (row.kind !== 'exercise') continue;
    const acc = byExercise.get(row.exerciseId) || {
      key: row.exerciseId,
      name: row.name,
      hold: row.spec?.kind === 'static_hold',
      targetReps: 0,
      targetHold: 0,
      doneReps: 0,
      items: 0,
      doneItems: 0,
    };
    acc.targetReps += row.targetReps || 0;
    acc.targetHold += row.targetHold || 0;
    acc.doneReps += row.doneReps || 0;
    acc.items += 1;
    if (row.done) acc.doneItems += 1;
    byExercise.set(row.exerciseId, acc);
  }
  return [...byExercise.values()].map((acc) => {
    const t = tracked.get(acc.key);
    const done = acc.hold ? acc.doneItems : acc.doneReps;
    const target = acc.hold ? acc.items : acc.targetReps;
    return {
      key: acc.key,
      name: acc.name,
      hold: acc.hold,
      done,
      target,
      complete: target > 0 && done >= target,
      accuracy: t && typeof t.accuracy === 'number' ? t.accuracy : null,
      /* качество, темп и время повтора подписаны по-русски: «85% точность»,
         «24 повтора / мин», «1,6–3,4 сек / повтор». У статики повторов нет —
         темп и время показывают прочерк. */
      quality: t && typeof t.accuracy === 'number' ? `${t.accuracy}% точность` : '—',
      tempo: t && t.tempoPerMin
        ? `${t.tempoPerMin} ${pluralForm(t.tempoPerMin,
          { one: 'повтор', few: 'повтора', many: 'повторов' }, 'повторов')} / мин`
        : '—',
      repTime: t && t.fastestMs
        ? `${seconds(t.fastestMs)}${t.slowestMs && t.slowestMs !== t.fastestMs
          ? `–${seconds(t.slowestMs)}` : ''} сек / повтор`
        : '—',
    };
  });
}

/** Средняя точность по строкам: упражнения весят одинаково. */
export function rowsAccuracy(rows) {
  const values = (rows || []).map((r) => r.accuracy).filter((v) => typeof v === 'number');
  if (!values.length) return null;
  return Math.round(values.reduce((a, v) => a + v, 0) / values.length);
}

/**
 * Снимок завершённой тренировки.
 *
 * `store` — стор тренировки (время и точность по упражнениям), `resolve` — поиск
 * упражнения по uuid: без каталога не построить ни строк, ни схемы мышц.
 */
export function buildRecord({ training, run, store, resolve }) {
  if (!training) return null;
  const rows = runRows(training, run, store, resolve);
  const load = muscleLoad(training, resolve);
  const record = {
    v: 1,
    uuid: (run && run.uuid) || training.uuid || '',
    id: training.id,
    title: training.title,
    startedAt: (run && run.startedAt) || null,
    finishedAt: (run && run.finishedAt) || null,
    elapsedMs: 0,
    accuracy: rowsAccuracy(rows),
    load: load.intensity || {},
    rows,
  };
  record.elapsedMs = elapsedMsOf(record);
  return record;
}
