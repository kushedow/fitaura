#!/usr/bin/env python3
"""Пере-форк интерфейса: `app/static/*` -> `web/*` для версии без бэкенда.

Браузерная версия отличается от серверной только транспортом кадра и источником
состояния (WASM вместо python, IndexedDB вместо SQLite). Чтобы это не разъезжалось,
скрипт каждый раз берёт актуальные `app/static/app.js`, `index.html`, `style.css` и
переписывает в них ровно то, что относится к бэкенду:

  * импорт модулей `js/*` вместо `fetch('/api/*')`;
  * кадр уходит в детектор из canvas (без `toDataURL`), цикл считает локально;
  * состояние движка и журнала читается на месте (`loadHealth` без HTTP);
  * каталог упражнений читается статикой (`exercises.json`);
  * сброс счёта — вызов конвейера, а не `POST /api/reset`;
  * в панель добавлены галочка «журнал» и кнопка «очистить журнал».

Остальное (оверлей, сглаживание, звук, рамка по краям, экономный режим, вёрстка)
переносится как есть.

    python3 web/tools/sync-ui.py           # из корня репозитория

Если upstream-код изменился в местах патча, скрипт падает с сообщением, какой кусок
не найден: значит, `app/static/*` правили, и патч надо подправить руками.
"""

from __future__ import annotations

import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parents[2]
SRC = ROOT / "app" / "static"
DST = ROOT / "web"


def apply_patches(text: str, patches: list[tuple[str, str]], label: str) -> str:
    for i, (old, new) in enumerate(patches, 1):
        count = text.count(old)
        if count != 1:
            print(f"\n{label}: патч №{i} не применился "
                  f"(совпадений: {count}), искомый кусок:\n{old[:400]}\n", file=sys.stderr)
            raise SystemExit(1)
        text = text.replace(old, new)
    return text


# --- app.js -----------------------------------------------------------------
APP_PATCHES: list[tuple[str, str]] = [
    # 1. заголовок и импорты
    ("""'use strict';

/* fitaura demo — клиент. Чистый JS: камера, отправка кадров, оверлей, звук, лента фигур.
   Вся логика счёта живёт на сервере (server.py), здесь только показ и озвучка. */

const $ = (id) => document.getElementById(id);""",
     """'use strict';

/* fitaura web — клиент без сервера. Чистый JS: камера, инференс в браузере (WASM),
   счёт повторов, журнал кадров в IndexedDB, оверлей, звук, лента фигур.
   Логика счёта — порт app/server.py в js/ (метрики, сглаживание, автомат повторов),
   поэтому нет ни HTTP-раундтрипов, ни кадров, уходящих с устройства. */

import { PoseEngine } from './js/pose.js';
import { FrameProcessor } from './js/pipeline.js';
import { FigureBook } from './js/figures.js';
import { ShotDB } from './js/db.js';

const $ = (id) => document.getElementById(id);"""),

    # 2. figures.json грузится через FigureBook (он же нужен счётчику)
    ("""async function loadFigures() {
  try {
    const r = await fetch('figures.json', { cache: 'no-cache' });
    FIGURES = await r.json();
  } catch (e) {
    FIGURES = null;
    log(`иллюстрации поз не загрузились: ${e.message}`, 'warn');
  }
}""",
     """async function loadFigures() {
  try {
    state.book = await FigureBook.load('figures.json');
    FIGURES = state.book.data;
  } catch (e) {
    FIGURES = null;
    state.book = null;
    log(`иллюстрации поз не загрузились: ${e.message}`, 'warn');
  }
}"""),

    # 3. частота кадров: локальный инференс позволяет держать её выше серверных 15/с
    ("""// частота отправки кадров: обычная и экономная (когда тело не распознано)
const FPS_ACTIVE = 15;""",
     """// частота обработки кадров: обычная и экономная (когда тело не распознано).
// Инференс локальный, поэтому обычную частоту можно держать выше серверных 15/с:
// HTTP-раундтрипа больше нет, остаётся только время самого детектора.
const FPS_ACTIVE = 24;"""),

    # 4. состояние: сессии и ID больше не нужны, зато нужны движок и журнал
    ("""const state = {
  missStreak: 0,
  sessionId: (crypto.randomUUID ? crypto.randomUUID() : String(Date.now())),
  exerciseId: null,""",
     """const state = {
  missStreak: 0,
  exerciseId: null,"""),

    ("""  poseCount: 0,
  lastCaught: [],
};""",
     """  poseCount: 0,
  lastCaught: [],
  engine: null,             // PoseLandmarker в браузере (WASM)
  pipeline: null,           // кадровый конвейер: метрики -> счётчик
  book: null,               // эталонные скелеты из figures.json
  db: null,                 // журнал кадров в IndexedDB
  journalEnabled: true,
};"""),

    # 5. health: состояние движка и журнала известно локально
    ("""async function loadHealth() {
  try {
    const r = await fetch('/api/health');
    const h = await r.json();
    if (h.ready) {
      setCell('c-server', 'готов', 'ok');
      setCell('c-model', `${(h.model.bytes / 1048576).toFixed(1)} МБ · ${h.model.sha256}`, 'ok');
      if (h.db && h.db.enabled) {
        setCell('c-db', `${h.db.shots} кадров · ${h.db.trainings} трен.`, 'ok');
      } else {
        setCell('c-db', 'выключена', 'warn');
      }
    } else {
      setCell('c-server', 'ошибка', 'bad');
      setCell('c-model', h.error || '—', 'bad');
      setBadge('модель не загружена', 'warn');
    }
  } catch (e) {
    setCell('c-server', 'нет связи', 'bad');
    setBadge('сервер недоступен', 'warn');
  }
}""",
     """// Раньше это был GET /api/health; теперь состояние движка и журнала известно локально.
async function loadHealth() {
  const eng = state.engine;
  if (!eng) {
    setCell('c-server', 'загрузка…', 'warn');
    return;
  }
  if (eng.ready) {
    setCell('c-server', `готов · ${eng.delegate}`, 'ok');
    const size = eng.modelMb ? `${eng.modelMb.toFixed(1)} МБ` : 'размер н/д';
    setCell('c-model', `${eng.modelName || 'модель'} · ${size}`
      + ` · ${eng.assets.local.model ? 'локально' : 'CDN'}`, 'ok');
  } else {
    setCell('c-server', 'ошибка', 'bad');
    setCell('c-model', eng.error || '—', 'bad');
    setBadge('модель не загружена', 'warn');
  }

  if (!state.db) {
    setCell('c-db', 'недоступна', 'warn');
    return;
  }
  if (!state.journalEnabled) {
    setCell('c-db', 'выключен галочкой', 'warn');
    return;
  }
  try {
    const st = await state.db.stats();
    if (st.enabled) {
      setCell('c-db', `${st.shots} кадров · ${st.trainings} трен.`, 'ok');
    } else {
      setCell('c-db', st.error || 'ошибка', 'bad');
    }
  } catch (e) {
    setCell('c-db', 'ошибка', 'bad');
  }
}"""),

    # 6. каталог упражнений — статический файл
    ("""async function loadExercises() {
  const r = await fetch('/api/exercises');
  const data = await r.json();
  state.exercises = data.exercises;
  const select = $('exerciseSelect');""",
     """async function loadExercises() {
  // Каталог — обычный статический файл: серверный /api/exercises больше не нужен.
  const r = await fetch('exercises.json', { cache: 'no-cache' });
  if (!r.ok) throw new Error(`exercises.json: HTTP ${r.status}`);
  const data = await r.json();
  state.exercises = data.exercises;
  state.pipeline.setCatalog(Object.fromEntries(data.exercises.map((e) => [e.id, e])));
  const select = $('exerciseSelect');"""),

    ("""  select.onchange = () => selectExercise(select.value);
  selectExercise(data.exercises[0].id);
}

function selectExercise(id) {
  state.exerciseId = id;
  const ex = state.exercises.find((e) => e.id === id);""",
     """  select.onchange = () => selectExercise(select.value);
  await selectExercise(data.exercises[0].id);
}

async function selectExercise(id) {
  state.exerciseId = id;
  const ex = state.exercises.find((e) => e.id === id);
  if (state.pipeline) state.pipeline.setExercise(id, { exerciseUuid: ex && ex.uuid });"""),

    # 7. сброс счёта — локальный вызов
    ("""async function resetCounters() {
  state.reps = -1;
  $('counter').textContent = '0';
  if (!state.exerciseId) return;
  try {
    await fetch('/api/reset', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ session_id: state.sessionId, exercise_id: state.exerciseId }),
    });
  } catch (e) { /* сервер мог быть не запущен — не критично */ }
}""",
     """function resetCounters() {
  state.reps = -1;
  $('counter').textContent = '0';
  if (!state.exerciseId || !state.pipeline) return;
  state.pipeline.reset();     // раньше это был POST /api/reset
}"""),

    # 8. без модели и упражнения камера не нужна
    ("""async function startCamera() {
  if (state.running) return;""",
     """async function startCamera() {
  if (state.running) return;
  if (!state.engine || !state.engine.ready) {
    setBadge(state.engine && state.engine.error
      ? `модель не загрузилась: ${state.engine.error}`
      : 'модель ещё загружается — подождите пару секунд', 'warn');
    return;
  }
  if (!state.pipeline || !state.pipeline.counter) {
    setBadge('упражнение не выбрано', 'warn');
    return;
  }"""),

    # 9. кадр: canvas вместо JPEG, локальный конвейер вместо POST /api/frame
    ("""  captureCtx.drawImage(video, 0, 0, w, h);
  return captureCanvas.toDataURL('image/jpeg', 0.7);
}""",
     """  captureCtx.drawImage(video, 0, 0, w, h);
  // в отличие от серверной версии кадр не кодируется в JPEG и не уходит по сети:
  // canvas отдаётся детектору как есть
  return captureCanvas;
}"""),

    ("""    const image = captureFrame();
    const t = Math.round(started - state.t0);
    const res = await fetch('/api/frame', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        session_id: state.sessionId,
        exercise_id: state.exerciseId,
        image,
        t,
        view_override: state.viewOverride,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    state.frames += 1;""",
     """    const t = Math.round(started - state.t0);
    // 1) скелет: MediaPipe Tasks Vision на устройстве (VIDEO-режим, свой трек)
    const frame = captureFrame();
    const { lms, world, w, h, ms } = state.engine.detect(frame, started);
    // 2) метрики, счётчик, журнал — всё локально
    const data = await state.pipeline.processFrame({
      lms, world, w, h, t, inferMs: ms, viewOverride: state.viewOverride,
    });
    state.frames += 1;"""),

    # 10. инициализация: figures -> журнал -> конвейер -> каталог -> модель
    ("""(async function init() {
  warmUpVoices();
  // зеркало включено по умолчанию — состояние галочки и класс на видео должны совпадать
  $('media').classList.toggle('mirror', $('mirror').checked);
  await loadHealth();
  await loadFigures();
  try {
    await loadExercises();
  } catch (e) {
    setBadge('не удалось загрузить упражнения', 'warn');
  }
  log('готово: включите камеру');
  setInterval(loadHealth, 10000);
})();""",
     """(async function init() {
  warmUpVoices();
  // зеркало включено по умолчанию — состояние галочки и класс на видео должны совпадать
  $('media').classList.toggle('mirror', $('mirror').checked);

  await loadFigures();

  // журнал кадров: IndexedDB вместо SQLite на сервере
  try {
    state.db = await ShotDB.open({ cap: 20000 });
  } catch (e) {
    state.db = null;
    log(`IndexedDB недоступна: ${e.message}`, 'warn');
  }

  state.pipeline = new FrameProcessor({
    exercises: {},
    book: state.book,
    db: state.journalEnabled && state.db ? state.db : null,
  });

  try {
    await loadExercises();
  } catch (e) {
    setBadge('не удалось загрузить упражнения', 'warn');
  }

  // модель тянем сразу: 9.4 МБ, при первом запуске это несколько секунд
  setCell('c-server', 'загрузка модели…', 'warn');
  setBadge('загружаю модель…');
  state.engine = new PoseEngine({ delegate: 'GPU' });
  await state.engine.init({ onProgress: (msg) => log(msg) });
  state.engine.modelName = (state.engine.assets.modelPath.split('/').pop() || '').split('?')[0];
  try {
    const head = await fetch(state.engine.assets.modelPath, { method: 'HEAD' });
    const bytes = Number(head.headers.get('content-length') || 0);
    state.engine.modelMb = bytes ? bytes / 1048576 : 0;
  } catch (e) { /* размер не критичен */ }

  await loadHealth();
  log('готово: включите камеру');
  setInterval(loadHealth, 5000);

  // отладочная ручка: по ней смотрят браузерные тесты (web/tools/browser-check.mjs)
  window.__fitaura = { state, loadHealth, ShotDB };
})();"""),

    # 11. управление журналом кадров в панели
    ("""$('soundTestBtn').onclick = () => { state.soundOn = $('sound').checked; testSound(); };""",
     """$('soundTestBtn').onclick = () => { state.soundOn = $('sound').checked; testSound(); };

// журнал кадров в IndexedDB: на 24 кадрах в секунду это десятки мегабайт за час,
// поэтому его можно выключить или очистить прямо из интерфейса
$('journal').onchange = (e) => {
  state.journalEnabled = e.target.checked;
  if (state.pipeline) state.pipeline.db = state.journalEnabled ? state.db : null;
  loadHealth();
  log(`журнал кадров: ${state.journalEnabled ? 'включён' : 'выключен'}`);
};

$('clearDbBtn').onclick = async () => {
  if (!state.db) return;
  const n = await state.db.clear();
  loadHealth();
  log(`журнал очищен: удалено ${n} кадров`);
};"""),
]

# --- index.html -------------------------------------------------------------
HTML_PATCHES: list[tuple[str, str]] = [
    ("""<title>fitaura · демо</title>""",
     """<title>fitaura web · демо в браузере</title>"""),

    ("""      <button id="soundTestBtn" class="ghost">тест звука</button>""",
     """      <button id="soundTestBtn" class="ghost">тест звука</button>
      <label class="switch" title="писать кадры в IndexedDB"><input type="checkbox" id="journal" checked> журнал</label>
      <button id="clearDbBtn" class="ghost" title="удалить кадры из IndexedDB">очистить журнал</button>"""),

    ("""      <dt>сервер</dt><dd id="c-server">…</dd>""",
     """      <dt>движок</dt><dd id="c-server">…</dd>"""),

    ("""      <dt>база кадров</dt><dd id="c-db">—</dd>""",
     """      <dt>журнал кадров</dt><dd id="c-db">—</dd>"""),

    ("""      <dt>кадров / отправка</dt><dd id="c-frames">0 / — fps</dd>""",
     """      <dt>кадров / инференс</dt><dd id="c-frames">0 / — fps</dd>"""),

    ("""<script src="app.js"></script>""",
     """<script type="module" src="app.js"></script>"""),
]


def main() -> int:
    app_src = (SRC / "app.js").read_text(encoding="utf-8")
    html_src = (SRC / "index.html").read_text(encoding="utf-8")

    app_out = apply_patches(app_src, APP_PATCHES, "app.js")
    html_out = apply_patches(html_src, HTML_PATCHES, "index.html")

    (DST / "app.js").write_text(app_out, encoding="utf-8")
    (DST / "index.html").write_text(html_out, encoding="utf-8")
    (DST / "style.css").write_text((SRC / "style.css").read_text(encoding="utf-8"),
                                   encoding="utf-8")

    print(f"пере-форк готов: web/app.js ({app_out.count(chr(10)) + 1} строк), "
          f"web/index.html, web/style.css")
    print("проверить: node web/tools/test-parity.mjs && "
          "node web/tools/browser-check.mjs all")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
