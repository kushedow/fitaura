#!/usr/bin/env node
/**
 * Прогон браузерных тестов в headless Chrome без зависимостей.
 *
 * Поднимает Chrome с --remote-debugging-port, открывает страницу из `web/tests/`
 * по HTTP, ждёт, пока она выставит document.title в PASS/FAIL, и печатает отчёт.
 * Одновременно поднимает статический сервер на Python (нужен только для раздачи
 * файлов: приложение — статика, бэкенда нет).
 *
 *   node web/tools/browser-check.mjs                  # оба теста
 *   node web/tools/browser-check.mjs parity           # только паритет (без модели)
 *   node web/tools/browser-check.mjs pose             # модель + IndexedDB
 *
 * Переменные окружения: CHROME (путь к браузеру), PORT (порт статики).
 */

import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, extname, join, normalize, resolve } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const WEB = resolve(HERE, '..');
const PORT = Number(process.env.PORT || 8799);
const DEBUG_PORT = PORT + 1;

const CHROME_CANDIDATES = [
  process.env.CHROME,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].filter(Boolean);

const CHROME = CHROME_CANDIDATES.find((p) => existsSync(p));
if (!CHROME) {
  console.error('не нашёл Chrome: задайте CHROME=/путь/к/браузеру');
  process.exit(2);
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.wasm': 'application/wasm',
  '.task': 'application/octet-stream',
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function serve() {
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
      let path = normalize(decodeURIComponent(url.pathname));
      if (path.endsWith('/')) path += 'index.html';
      const file = join(WEB, path);
      if (!file.startsWith(WEB)) throw new Error('путь вне каталога');
      const body = await readFile(file);
      res.writeHead(200, {
        'Content-Type': MIME[extname(file)] || 'application/octet-stream',
        'Content-Length': body.length,
        'Cache-Control': 'no-store',
      });
      res.end(req.method === 'HEAD' ? undefined : body);
    } catch (e) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('not found');
    }
  });
  return new Promise((r) => server.listen(PORT, '127.0.0.1', () => r(server)));
}

async function waitForJson(url, tries = 60) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url);
      if (r.ok) return await r.json();
    } catch (e) { /* браузер ещё поднимается */ }
    await sleep(250);
  }
  throw new Error(`не дождался ${url}`);
}

/** Минимальный клиент CDP поверх встроенного в Node WebSocket. */
async function connect(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => {
    ws.onopen = res;
    ws.onerror = () => rej(new Error('не удалось подключиться к CDP'));
  });
  let id = 0;
  const pending = new Map();
  const client = { onEvent: null };
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve: r, reject: j } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) j(new Error(msg.error.message));
      else r(msg.result);
    } else if (msg.method && client.onEvent) {
      client.onEvent(msg);
    }
  };
  const send = (method, params = {}) => new Promise((r, j) => {
    id += 1;
    pending.set(id, { resolve: r, reject: j });
    ws.send(JSON.stringify({ id, method, params }));
  });
  return { send, close: () => ws.close(), get onEvent() { return client.onEvent; },
    set onEvent(fn) { client.onEvent = fn; } };
}

async function newTarget(url) {
  // современный Chrome требует PUT на /json/new
  const r = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/new?${encodeURIComponent(url)}`,
    { method: 'PUT' });
  if (!r.ok) throw new Error(`/json/new: HTTP ${r.status}`);
  const target = await r.json();
  if (!target.webSocketDebuggerUrl) throw new Error('/json/new: нет webSocketDebuggerUrl');
  return target;
}

async function openPage(url) {
  const target = await newTarget(url);
  const cdp = await connect(target.webSocketDebuggerUrl);
  const exceptions = [];
  cdp.onEvent = (msg) => {
    if (msg.method === 'Runtime.exceptionThrown') {
      const d = msg.params.exceptionDetails;
      exceptions.push((d.exception && d.exception.description) || d.text || 'exception');
    }
  };
  await cdp.send('Runtime.enable');
  await cdp.send('Page.enable');
  const evaluate = async (expression) => {
    const res = await cdp.send('Runtime.evaluate', {
      expression, returnByValue: true, awaitPromise: true,
    });
    return res.result && res.result.value;
  };
  return { cdp, evaluate, exceptions };
}

async function runPage(url, { timeoutMs = 90000, label = url } = {}) {
  const { cdp, evaluate } = await openPage(url);
  const started = Date.now();
  let title = '';
  while (Date.now() - started < timeoutMs) {
    title = await evaluate('document.title');
    if (title === 'PASS' || title === 'FAIL') break;
    await sleep(500);
  }
  const text = await evaluate("(document.getElementById('out')||{}).textContent || ''");
  await cdp.send('Page.close').catch(() => {});
  cdp.close();

  return { ok: title === 'PASS', title: title || 'TIMEOUT', text, ms: Date.now() - started };
}

/**
 * Приложение целиком: index.html + модель + камера-заглушка Chrome.
 * Живого человека в фейковом потоке нет, поэтому счёт повторов не проверить,
 * но проверяется вся обвязка: каталог упражнений, загрузка модели, getUserMedia,
 * цикл кадров, инференс, запись в IndexedDB и отсутствие ошибок в консоли.
 */
async function runApp(url, { timeoutMs = 180000 } = {}) {
  const { cdp, evaluate, exceptions } = await openPage(url);
  const started = Date.now();
  const cell = async (id) => evaluate(`(document.getElementById(${JSON.stringify(id)})||{}).textContent || ''`);

  // 1) движок и каталог готовы
  let ready = false;
  while (Date.now() - started < timeoutMs) {
    const server = await cell('c-server');
    if (server.includes('готов') || server.includes('ошибка')) { ready = server.includes('готов'); break; }
    await sleep(400);
  }
  const exercises = await evaluate("document.getElementById('exerciseSelect').options.length");
  const poses = await evaluate("document.querySelectorAll('#poses .pose').length");

  // 2) включаем камеру (в headless это синтетический поток Chrome)
  await evaluate("document.getElementById('startBtn').click()");
  // первый кадр в headless-софтверном WebGL компилируется долго: ждём до 40 с
  const t0 = Date.now();
  let frames = '';
  while (Date.now() - t0 < 40000) {
    frames = await cell('c-frames');
    const n = Number((frames.match(/^\s*(\d+)/) || [])[1] || 0);
    if (n >= 3) break;
    await sleep(500);
  }
  // журнал кадров: спрашиваем базу напрямую, не дожидаясь обновления панели
  const dbShots = await evaluate(`(async () => {
    const st = window.__fitaura.state.db;
    if (!st) return 0;
    const s = await st.stats();
    return s.shots || 0;
  })()`).then((v) => Number(v || 0)).catch(() => 0);

  const raw = await evaluate(`JSON.stringify({
    running: !!window.__fitaura?.state.running,
    frames: window.__fitaura?.state.frames ?? null,
    sent: window.__fitaura?.state.sentTimes?.length ?? null,
    recognized: !!window.__fitaura?.state.recognized,
  })`);

  const snapshot = {
    'движок': await cell('c-server'),
    'модель': await cell('c-model'),
    'журнал': await cell('c-db'),
    'камера': await cell('c-camera'),
    'кадры': frames,
    'инференс': await cell('c-infer'),
    'скелет': await cell('c-person'),
    'рамка': await evaluate(`['frameTop','frameBottom','frameLeft','frameRight']
      .map((id) => (document.getElementById(id) || {}).dataset?.level || '-').join('/')`),
    'подсказка': await cell('stageHint'),
    'состояние': raw,
  };

  await cdp.send('Page.close').catch(() => {});
  cdp.close();

  const framesN = Number((frames.match(/^\s*(\d+)/) || [])[1] || 0);
  const checks = [
    [ready, `движок: ${snapshot['движок']}`],
    [exercises >= 9, `упражнений в списке: ${exercises}`],
    [poses >= 3, `плиток поз: ${poses}`],
    [framesN >= 3, `кадров обработано: ${framesN}`],
    [snapshot['камера'] !== '—', `камера: ${snapshot['камера']}`],
    [dbShots >= framesN, `журнал IndexedDB: ${dbShots} кадров при ${framesN} обработанных`],
    [!!snapshot['инференс'] && snapshot['инференс'] !== '—', `инференс: ${snapshot['инференс']}`],
    [exceptions.length === 0, `исключений на странице: ${exceptions.length}`],
  ];
  const ok = checks.every(([c]) => c);
  if (exceptions.length) checks.push([false, exceptions[0].split('\n')[0]]);
  const text = Object.entries(snapshot).map(([k, v]) => `  ${k}: ${v}`).join('\n')
    + '\n' + checks.map(([c, m]) => `  ${c ? '✓' : '✗'} ${m}`).join('\n');
  return { ok, title: ok ? 'PASS' : 'FAIL', text, ms: Date.now() - started };
}

// --- запуск -----------------------------------------------------------------
const which = (process.argv[2] || 'all').toLowerCase();
const pages = [];
if (which === 'all' || which === 'parity') {
  pages.push({ label: 'паритет с python', path: 'tests/parity.html' });
}
if (which === 'all' || which === 'pose') {
  pages.push({ label: 'модель + IndexedDB', path: 'tests/pose.html' });
}
if (which === 'all' || which === 'app') {
  pages.push({ label: 'приложение целиком (камера-заглушка)', path: '', app: true });
}
if (!pages.length) {
  console.error('неизвестный тест: ' + which + ' (parity | pose | app | all)');
  process.exit(2);
}

const server = await serve();
const userDataDir = join('/tmp', `fitaura-chrome-${Date.now()}`);
const chrome = spawn(CHROME, [
  '--headless=new',
  `--remote-debugging-port=${DEBUG_PORT}`,
  `--user-data-dir=${userDataDir}`,
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-extensions',
  '--mute-audio',
  // CDP-клиент подключается не из браузера: Chrome 111+ требует явного разрешения
  '--remote-allow-origins=*',
  // в CI и в песочницах sandbox браузера недоступен, renderer без этого падает
  '--no-sandbox',
  '--disable-dev-shm-usage',
  '--disable-crash-reporter',
  '--disable-breakpad',
  // камера-заглушка: приложение можно открыть и без живой камеры
  '--use-fake-ui-for-media-stream',
  '--use-fake-device-for-media-stream',
  '--use-angle=swiftshader',
  'about:blank',
], { stdio: 'ignore' });

let exitCode = 0;
try {
  await waitForJson(`http://127.0.0.1:${DEBUG_PORT}/json/version`);
  for (const page of pages) {
    const url = `http://127.0.0.1:${PORT}/${page.path}`;
    console.log(`\n=== ${page.label} (${page.path || 'index.html'})`);
    const res = page.app ? await runApp(url) : await runPage(url);
    console.log(res.text.trim());
    console.log(`${res.ok ? 'PASS' : res.title} · ${(res.ms / 1000).toFixed(1)} с`);
    if (!res.ok) exitCode = 1;
  }
} finally {
  chrome.kill('SIGTERM');
  server.close();
}
process.exit(exitCode);
