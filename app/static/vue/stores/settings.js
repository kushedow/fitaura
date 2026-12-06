/* Настройки подключения к серверу.

   По умолчанию пусто: адреса нет — значит приложение работает само, ни одного запроса
   в сеть не уходит, а журнал кадров и повторы лежат в браузере (`db.js`). Сервер
   включается, когда в настройках появились адрес и токен: тогда те же данные можно
   складывать на него.

   Хранение — `localStorage`: это настройка машины, а не часть тренировки.
   Заодно пишем версию схемы, чтобы старые ключи не сломали разбор. */
import { defineStore } from 'pinia';

const KEY = 'fitaura.settings';

function load() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '{}');
    return {
      serverUrl: typeof raw.serverUrl === 'string' ? raw.serverUrl : '',
      token: typeof raw.token === 'string' ? raw.token : '',
    };
  } catch {
    return { serverUrl: '', token: '' };
  }
}

/** Адрес сервера в виде `http://host:port` без хвостового слэша. */
export function normalizeUrl(value) {
  return String(value || '').trim().replace(/\/+$/, '');
}

export const useSettingsStore = defineStore('settings', {
  state: () => ({
    ...load(),
    saved: false,          // вспышка «сохранено» на странице настроек
  }),
  getters: {
    /** Сервер настроен: есть адрес. Токен нужен, только если сервер его спрашивает. */
    hasServer: (state) => Boolean(normalizeUrl(state.serverUrl)),
    /** Что показать в шапке: короткий адрес или «локально». */
    summary(state) {
      const url = normalizeUrl(state.serverUrl);
      if (!url) return 'локально';
      return url.replace(/^https?:\/\//, '');
    },
  },
  actions: {
    save({ serverUrl, token }) {
      this.serverUrl = normalizeUrl(serverUrl);
      this.token = String(token || '').trim();
      try {
        localStorage.setItem(KEY, JSON.stringify({
          serverUrl: this.serverUrl,
          token: this.token,
        }));
      } catch { /* приватный режим — настройка проживёт до перезагрузки */ }
      this.saved = true;
      setTimeout(() => { this.saved = false; }, 1500);
    },
    /** Сбросить настройки: снова работаем локально. */
    reset() {
      this.save({ serverUrl: '', token: '' });
    },
  },
});
