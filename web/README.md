# fitaura web · версия без бэкенда

Форк `app/` без сервера: камера, оценка позы и вся логика счёта работают **в браузере**.
Питон нужен только для генерации тестовых фикстур. Журнал кадров переехал из SQLite
в IndexedDB, поэтому видео и точки скелета не покидают устройство.

```
браузер, одно окно и один поток JS
  getUserMedia ─▶ <video>
        │
        ▼  canvas 640 px (без JPEG!)
  MediaPipe Tasks Vision: PoseLandmarker (WASM + GPU/CPU)
        │  lms[33] + world[33]
        ▼
  js/pipeline.js: метрики → One-Euro → ракурс → автомат повторов → события
        │                                   └─▶ js/db.js: IndexedDB (журнал кадров)
        ▼
  app.js: оверлей, счётчик, звук, подсказки
```

Серверного кода нет вообще: `index.html`, `app.js`, `js/*`, `style.css`, `*.json` —
статика. Любой статический хостинг подойдёт (GitHub Pages, Netlify, Vercel, S3,
Cloudflare Pages, `python3 -m http.server`).

## Запуск

```bash
cd web
python3 -m http.server 8799        # любой статический сервер, это просто раздача файлов
# открыть http://127.0.0.1:8799/
```

`localhost` — безопасный контекст, поэтому камера работает без HTTPS. Для хостинга
нужен HTTPS (иначе `getUserMedia` не даст доступ), он есть у всех перечисленных выше.

Модель и WASM можно скачать локально (тогда приложение работает офлайн), иначе они
подтянутся с CDN при первом запуске:

```bash
bash web/tools/fetch-assets.sh          # модель 9.4 МБ + wasm 14 МБ в web/models и web/vendor
```

## Что внутри

| файл | что делает | откуда |
|---|---|---|
| `app.js` | камера, цикл кадров, оверлей, звук, панель | был `app/static/app.js`: HTTP-цикл заменён на локальный, остальная обвязка (рамка по краям, «Стоп» поверх видео, экономный режим без человека, зеркало) взята из актуальной версии |
| `js/pose.js` | оценка позы: `PoseLandmarker` (VIDEO-режим, трекинг) | вместо python-mediapipe |
| `js/metrics.js` | нормализация скелета, метрики (включая `ankle_span`), 3D-углы | `compute_metrics`, `compute_3d_angles` |
| `js/smoothing.js` | One-Euro фильтр метрик | `OneEuro`, `MetricSmoother` |
| `js/recognition.js` | «тело распознано: да/нет» и видимость частей тела | `recognition_state`, `body_visibility` |
| `js/counter.js` | автомат повторов по последовательности поз | `PoseSequenceCounter` |
| `js/figures.js` | эталонный скелет и подсказки «поднимите/опустите» | `figure_target`, `build_hint` |
| `js/pipeline.js` | конвейер кадра: собирает всё вместе | был `_handle_frame` в `server.py` |
| `js/db.js` | журнал кадров в IndexedDB + `uuid5` упражнений | был `storage.py` (SQLite) |
| `vendor/tasks-vision/` | `@mediapipe/tasks-vision@1.2.3`, ESM-бандл зафиксирован | npm |
| `tools/` | фикстуры, тесты паритета, headless-проверки | новое |
| `tests/` | браузерные самопроверки | новое |

Что осталось прежним намеренно: `exercises.json` (9 упражнений, 27 поз) и
`figures.json` (иллюстрации) — копии файлов серверной версии, поэтому поведение счётчика
не менялось. Ответ конвейера — тот же JSON, что присылал `/api/frame` (включая поля
`body`, `state.sequence` и окно `done_hold_ms` после повтора), так что отрисовка
(`render` в `app.js`) не переписана. При обновлении `app/server.py` копии каталога и
фикстуры надо пересобрать — см. «Проверки».

## Что изменилось по сравнению с `app/`

- **Нет `/api/frame`**: кадр не кодируется в JPEG (раньше `toDataURL('image/jpeg', 0.7)`)
  и не ходит по сети. Canvas отдаётся детектору напрямую — минус кодирование, минус
  сериализация, минус раундтрип.
- **Нет `/api/health`, `/api/exercises`, `/api/reset`, `/api/shots`**: состояние движка
  известно локально, каталог читается из `exercises.json`, сброс — вызов метода,
  последние кадры — из IndexedDB.
- **SQLite → IndexedDB**: та же таблица `shots` (ключи и поля совпадают), но в браузере.
  Есть ограничение размера (20 000 последних кадров) и галочка «журнал» + «очистить журнал»
  в панели — 15 кадров в секунду это ~1 МБ в минуту, держать это вечно в браузере нельзя.
- **Трекинг MediaPipe**: в Python-версии на каждую сессию создавался отдельный
  `PoseLandmarker`; в браузере сессия одна (вкладка), поэтому один детектор.
- **Панель**: «сервер» → «движок» (показывает delegate: GPU/CPU), «база кадров» →
  «журнал кадров»; в строку управления добавлены галочка «журнал» и кнопка
  «очистить журнал».
- **Экономный режим** остался как был: когда человека не видно, считается 1 кадр в
  секунду вместо 24. В браузере это важнее, чем на сервере — иначе WASM-инференс
  впустую жжёт батарею.

Всё, что относится к работе с камерой (оверлей, сглаживание скелета между кадрами,
рамка по краям видео, голосовые подсказки), взято из `app/static/app.js` без изменений.

## Проверки

Логика порта сверяется с питоном числом в число: фикстуры генерирует `gen_fixtures.py`
прогоном синтетических кадров через `app/server.py`, а `test-parity` прогоняет те же
кадры через `web/js/*` и сравнивает каждое поле ответа (метрики, состояние счётчика,
события, подсказки, предупреждения), а также округление (`pyRound` против `round()`)
и uuid упражнений.

Сценарии: присед (2 повтора, подсказки), берпи (позовая последовательность), подъём рук
фронтально, поза дерева (hold-режим), прыжки (`ankle_span`, новая метрика), «колени
закрыты» (тело не распознано), «не тот ракурс». 484 кадра, 7 сценариев.

Когда `app/server.py` меняется (новая метрика, новые упражнения), после копирования
`exercises.json`/`figures.json` нужен один прогон:

```bash
cp app/exercises.json app/static/figures.json web/ 2>/dev/null
cp app/exercises.json web/ && cp app/static/figures.json web/
python3 web/tools/gen_fixtures.py && node web/tools/test-parity.mjs
```

```bash
node web/tools/test-parity.mjs                     # паритет в Node, ~1 с
python3 web/tools/gen_fixtures.py                  # пересобрать эталон (нужен app/.venv)
node web/tools/browser-check.mjs                   # всё в headless Chrome
node web/tools/browser-check.mjs parity            # только паритет
node web/tools/browser-check.mjs pose              # модель + IndexedDB на реальном кадре
node web/tools/browser-check.mjs app               # приложение целиком с камерой-заглушкой
```

`browser-check` сам поднимает статический сервер и headless Chrome с CDP, поэтому в
CI нужен только браузер: `CHROME=/путь/к/chrome node web/tools/browser-check.mjs`.

Что проверяет `tests/pose.html` на настоящей модели и настоящей фотографии
(`tests/assets/person-tree-pose.jpg`, public domain): модель грузится, скелет находится
(33 точки + world), «поза дерева» при верном ракурсе набирает позы, при неверном —
честно отказывается считать (`wrong_view`), а журнал в IndexedDB пишется, читается и
очищается.

## Синхронизация с серверной версией

Интерфейс и логика оригинала живут в `app/`, форк — производная. Чтобы они не
разъезжались, обновление делается двумя командами:

```bash
python3 web/tools/sync-ui.py        # app/static/{app.js,index.html,style.css} -> web/
cp app/exercises.json web/ && cp app/static/figures.json web/
python3 web/tools/gen_fixtures.py && node web/tools/test-parity.mjs
```

`sync-ui.py` не копирует файлы целиком, а переписывает в них ровно то, что относится
к транспорту и состоянию (импорт модулей, canvas вместо JPEG, IndexedDB вместо HTTP,
локальный сброс счёта, галочка журнала). Всё остальное — оверлей, рамка по краям,
экономный режим, вёрстка — переезжает как есть. Если в `app/static` изменили код в
местах патча, скрипт падает и печатает, какой кусок не нашёлся: патч надо поправить
руками, а не «починить» копированием.

## Ограничения

- **Инференс в основном потоке.** MediaPipe блокирует JS на время кадра: 15–30 мс на
  GPU и заметно больше на CPU-фолбэке. Оверлей сглаживает это (рисуется на 60 fps), но
  на слабых машинах счёт может идти медленнее 24 кадров в секунду. Вынос в Web Worker
  с `OffscreenCanvas` — следующий шаг, если понадобится.
- **Первый запуск тянет модель** (9.4 МБ) и WASM (14 МБ) — либо с CDN, либо из
  `tools/fetch-assets.sh`. Мобильным можно взять `pose_landmarker_lite` (5.8 МБ).
- **Журнал кадров в IndexedDB ограничен** 20 000 последних кадров, а браузер может
  вытеснить базу при нехватке места (persistent storage не запрашивается).
- **Камера требует HTTPS** или `localhost`.
- Всё остальное из [`todo.md`](../todo.md) в силе: пороги не откалиброваны на живых
  людях, 3D-углы выключены, re-identification нет, запись сессий в `fitaura.skeleton/v1`
  не включена (в браузерной версии её проще сделать через File System Access API).

## Лицензии

- `vendor/tasks-vision/` — `@mediapipe/tasks-vision` 1.2.3, Apache-2.0 (см.
  `vendor/tasks-vision/package.json`).
- `models/pose_landmarker_full.task` — MediaPipe Pose Landmarker, Apache-2.0, в
  репозиторий не кладётся.
- `tests/assets/person-tree-pose.jpg` — National Park Service, public domain,
  [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Park_Ranger_in_Joshua_Tree_Yoga_Pose_(50695377468).jpg).
