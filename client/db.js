/* Локальная база кадров в браузере (IndexedDB).

   Журнал кадров раньше писал сервер в SQLite. Теперь кадры (точки скелета и метрики)
   и повторы лежат здесь, в IndexedDB: приложение работает без сети, а данные никуда
   не уходят. Схема из двух хранилищ:

     shots  — кадры журнала: время, упражнение, тренировка, точки, видимость;
     reps   — записи повторов: кадры одного повтора + оценка.

   Записи пишем пачками (одна транзакция на пачку), читаем с лимитом: держать в
   памяти 90 тысяч кадров, как в SQLite, браузеру незачем — для калибровки хватает
   последних. Версия схемы в `VERSION`: при изменении хранилища она поднимается
   и срабатывает `onupgradeneeded`. */
import { reportError } from './diagnostics.js';

const DB_NAME = 'fitaura';
const VERSION = 2;
const SHOTS = 'shots';
const REPS = 'reps';

let opening = null;

/** Открыть базу (один раз на страницу). */
export function openDb() {
  if (opening) return opening;
  opening = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB недоступен'));
      return;
    }
    const request = indexedDB.open(DB_NAME, VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(SHOTS)) {
        const store = db.createObjectStore(SHOTS, { keyPath: 'id', autoIncrement: true });
        store.createIndex('at', 'at');
        store.createIndex('training', 'trainingId');
      }
      if (!db.objectStoreNames.contains(REPS)) {
        const store = db.createObjectStore(REPS, { keyPath: 'id', autoIncrement: true });
        store.createIndex('at', 'at');
        store.createIndex('key', ['exerciseId', 'trainingId', 'rep']);
        store.createIndex('exercise', 'exerciseId');
      } else {
        // схема выросла: у базы версии 1 индекса по упражнению не было
        const store = request.transaction.objectStore(REPS);
        if (!store.indexNames.contains('exercise')) store.createIndex('exercise', 'exerciseId');
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => {
      const error = request.error || new Error('IndexedDB не открылся');
      reportError('хранилище', error);
      reject(error);
    };
  });
  return opening;
}

function tx(db, store, mode, run) {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(store, mode);
    const target = transaction.objectStore(store);
    let result;
    try {
      result = run(target);
    } catch (err) {
      reject(err);
      return;
    }
    // `store.count()`/`add()` возвращают IDBRequest: результат запроса лежит в .result
    const value = (x) => (x && typeof x === 'object' && 'result' in x ? x.result : x);
    transaction.oncomplete = () => resolve(value(result));
    transaction.onerror = () => reject(transaction.error || new Error('ошибка IndexedDB'));
    transaction.onabort = () => reject(transaction.error || new Error('транзакция отменена'));
  });
}

/** Записать кадр журнала. `dot` — то, что раньше уходило в SQLite сервера. */
export async function addShot(dot) {
  const db = await openDb();
  return tx(db, SHOTS, 'readwrite', (store) => store.add({ at: Date.now(), ...dot }));
}

/** Сохранить запись повтора: кадры одного повтора и его оценка. */
export async function addRep(rep) {
  const db = await openDb();
  const record = { at: Date.now(), ...rep };
  // повтор с тем же ключом перезаписываем: он мог быть досчитан после правки
  const key = [record.exerciseId, record.trainingId, record.rep];
  const existing = await tx(db, REPS, 'readonly', (store) => store.index('key').getAllKeys(key));
  if (existing && existing.length) {
    return tx(db, REPS, 'readwrite', (store) => store.delete(existing[0]));
  }
  return tx(db, REPS, 'readwrite', (store) => store.add(record));
}

/** Прочитать повтор по ключу «упражнение + тренировка + номер». */
export async function getRep(exerciseId, trainingId, rep) {
  const db = await openDb();
  const rows = await tx(db, REPS, 'readonly',
    (store) => store.index('key').getAll([exerciseId, trainingId, rep]));
  return rows && rows.length ? rows[0] : null;
}

/**
 * Найти повтор упражнения по номеру, не зная тренировки.
 *
 * Окно повтора в свободном режиме открывается без программы: `trainingId` пустой, а
 * запись всё равно лежит в базе. Тогда ищем среди повторов этого упражнения и берём
 * последний с нужным номером.
 */
export async function findRep(exerciseId, rep) {
  const db = await openDb();
  const rows = await tx(db, REPS, 'readonly',
    (store) => store.index('exercise').getAll(exerciseId));
  const found = (rows || []).filter((row) => row.rep === rep);
  return found.length ? found[found.length - 1] : null;
}

/** Сколько всего хранится: пригодится на странице настроек. */
export async function stats() {
  const db = await openDb();
  const [shots, reps] = await Promise.all([
    tx(db, SHOTS, 'readonly', (store) => store.count()),
    tx(db, REPS, 'readonly', (store) => store.count()),
  ]);
  return { shots, reps };
}

/** Очистить журнал и повторы (кнопка в настройках). */
export async function clearAll() {
  const db = await openDb();
  await tx(db, SHOTS, 'readwrite', (store) => store.clear());
  await tx(db, REPS, 'readwrite', (store) => store.clear());
}
