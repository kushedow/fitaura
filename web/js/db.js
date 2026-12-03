'use strict';

/* fitaura web — журнал кадров в IndexedDB.
   Замена `app/storage.py` (SQLite): та же таблица shots, только в браузере, поэтому
   данные никуда не уходят с устройства и сервер не нужен.

   Схема store "shots":
     id           — автоинкремент (порядок вставки)
     exercise_id  — uuid упражнения (стабильный uuid5, см. exercises.json)
     training_id  — uuid тренировки (одна сессия = одна тренировка)
     has_fullbody — 0/1: видны и голова, и колени (тот же гейт, что на плашке)
     orientation  — frontal | angled | side | unknown
     dots         — {keypoints:"mp33", basis, origin_px, scale_px, points:[[x,y,vis]]}
     created_at   — ISO-8601 с часовым поясом
*/

const DB_NAME = 'fitaura';
const DB_VERSION = 1;
const STORE = 'shots';

/** Ориентация тела к камере по отношению ширины таза к длине торса. */
export function orientationFromRatio(hipRatio) {
  if (hipRatio == null) return 'unknown';
  if (hipRatio >= 0.45) return 'frontal';
  if (hipRatio >= 0.30) return 'angled';
  if (hipRatio > 0.0) return 'side';
  return 'unknown';
}

/** Текущее время в ISO-8601 с часовым поясом. */
export function nowIso() {
  const d = new Date();
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  const hh = String(Math.floor(Math.abs(off) / 60)).padStart(2, '0');
  const mm = String(Math.abs(off) % 60).padStart(2, '0');
  const pad = (n, w = 2) => String(n).padStart(w, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
    + `T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
    + `.${pad(d.getMilliseconds(), 3)}${sign}${hh}:${mm}`;
}

// --- uuid5 (как uuid.uuid5 в Python) ---------------------------------------
const NAMESPACE_URL_HEX = '6ba7b8119dad11d180b400c04fd430c8';

function hexToBytes(hex) {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function bytesToHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function formatUuid(bytes) {
  const h = bytesToHex(bytes);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** uuid5(namespace, name) — SHA-1, как в RFC 4122. */
export async function uuid5(namespaceBytes, name) {
  const nameBytes = new TextEncoder().encode(name);
  const data = new Uint8Array(namespaceBytes.length + nameBytes.length);
  data.set(namespaceBytes, 0);
  data.set(nameBytes, namespaceBytes.length);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-1', data));
  const out = digest.slice(0, 16);
  out[6] = (out[6] & 0x0f) | 0x50;   // версия 5
  out[8] = (out[8] & 0x3f) | 0x80;   // вариант RFC 4122
  return formatUuid(out);
}

/** Стабильный uuid упражнения по его строковому id (uuid5 поверх uuid5). */
export async function exerciseUuid(slug) {
  const ns = await uuid5(hexToBytes(NAMESPACE_URL_HEX), 'fitaura.exercise');
  return uuid5(hexToBytes(ns.replace(/-/g, '')), slug);
}

// --- хранилище -------------------------------------------------------------
export class ShotDB {
  constructor(db, { cap = 20000 } = {}) {
    this.db = db;
    this.cap = cap;
    this.enabled = true;
    this.lastError = null;
    this.inserts = 0;
  }

  static async open({ name = DB_NAME, version = DB_VERSION, cap = 20000 } = {}) {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open(name, version);
      req.onupgradeneeded = () => {
        const d = req.result;
        if (!d.objectStoreNames.contains(STORE)) {
          const store = d.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true });
          store.createIndex('training_id', 'training_id');
          store.createIndex('exercise_id', 'exercise_id');
          store.createIndex('created_at', 'created_at');
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return new ShotDB(db, { cap });
  }

  _store(mode = 'readonly') {
    return this.db.transaction(STORE, mode).objectStore(STORE);
  }

  /** Один кадр в журнал. Возвращает id строки или null, если запись не удалась. */
  async addShot({ exerciseId, trainingId, hasFullbody, orientation, dots, createdAt }) {
    if (!this.enabled) return null;
    try {
      const rec = {
        exercise_id: exerciseId,
        training_id: trainingId,
        has_fullbody: hasFullbody ? 1 : 0,
        orientation: orientation || 'unknown',
        dots: dots || null,
        created_at: createdAt || nowIso(),
      };
      const id = await new Promise((resolve, reject) => {
        const req = this._store('readwrite').add(rec);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      this.inserts += 1;
      if (this.cap > 0 && this.inserts % 500 === 0) await this._trim();
      return id;
    } catch (e) {
      this.lastError = `${e.name || 'Error'}: ${e.message || e}`;
      return null;
    }
  }

  /** Держим журнал в разумных размерах: старые кадры удаляем пачками. */
  async _trim() {
    try {
      const total = await this.count();
      if (total <= this.cap) return;
      const drop = total - this.cap;
      await new Promise((resolve, reject) => {
        const range = IDBKeyRange.upperBound(drop, false);
        const cur = this._store('readwrite').openCursor(range);
        let done = 0;
        cur.onsuccess = () => {
          const c = cur.result;
          if (!c || done >= drop) return resolve();
          c.delete();
          done += 1;
          c.continue();
        };
        cur.onerror = () => reject(cur.error);
      });
    } catch (e) {
      this.lastError = `${e.name || 'Error'}: ${e.message || e}`;
    }
  }

  async count() {
    return new Promise((resolve, reject) => {
      const req = this._store().count();
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  /** Число различных значений ключа индекса (курсор nextunique — без чтения строк). */
  async _distinct(indexName) {
    return new Promise((resolve, reject) => {
      let n = 0;
      const req = this._store().index(indexName).openKeyCursor(null, 'nextunique');
      req.onsuccess = () => {
        const c = req.result;
        if (!c) return resolve(n);
        n += 1;
        c.continue();
      };
      req.onerror = () => reject(req.error);
    });
  }

  async stats() {
    if (!this.enabled) return { enabled: false, error: this.lastError || 'выключено' };
    try {
      const shots = await this.count();
      const trainings = shots ? await this._distinct('training_id') : 0;
      const exercises = shots ? await this._distinct('exercise_id') : 0;
      const last = await new Promise((resolve) => {
        const req = this._store().index('created_at').openCursor(null, 'prev');
        req.onsuccess = () => resolve(req.result ? req.result.value.created_at : null);
        req.onerror = () => resolve(null);
      });
      let size = 0;
      if (navigator.storage && navigator.storage.estimate) {
        try {
          const est = await navigator.storage.estimate();
          size = est.usage || 0;
        } catch (e) { /* не критично */ }
      }
      return {
        enabled: true, backend: 'indexeddb', path: `${DB_NAME}/${STORE}`,
        shots, trainings, exercises, last_shot_at: last, size_bytes: size, cap: this.cap,
      };
    } catch (e) {
      return { enabled: false, error: `${e.name || 'Error'}: ${e.message || e}` };
    }
  }

  /** Последние кадры (свежие первыми) — тот же ответ, что у серверного `/api/shots`. */
  async recent(limit = 10, trainingId = null) {
    const out = [];
    await new Promise((resolve, reject) => {
      const req = this._store().index('created_at').openCursor(null, 'prev');
      req.onsuccess = () => {
        const c = req.result;
        if (!c || out.length >= limit) return resolve();
        if (!trainingId || c.value.training_id === trainingId) out.push(c.value);
        c.continue();
      };
      req.onerror = () => reject(req.error);
    });
    return out;
  }

  async clear() {
    try {
      const n = await this.count();
      await new Promise((resolve, reject) => {
        const req = this._store('readwrite').clear();
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error);
      });
      return n;
    } catch (e) {
      this.lastError = `${e.name || 'Error'}: ${e.message || e}`;
      return 0;
    }
  }

  close() {
    try { this.db.close(); } catch (e) { /* ignore */ }
  }
}
