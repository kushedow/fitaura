# fitaura

AI-тренер по камере: скелет с камеры → нормализация → счёт повторов и подсказки по технике
алгоритмами, без обучения на пользователе.

**Архитектурный принцип:** ядро — нормализованный скелет, снятый с заданной частотой и
записанный в YAML/JSON. Одна нейросеть (оценка позы), дальше — арифметика.

## Демо (Python + Vue из CDN)

```bash
cd app
python3 -m venv .venv                        # уже создан
.venv/bin/pip install -r requirements.txt    # mediapipe (+ numpy/opencv)
curl -L -o models/pose_landmarker_full.task \
  https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task
.venv/bin/python server.py                   # → http://127.0.0.1:8765
```

Сервер сам уводит на `/vue/`: список тренировок → тренировка → упражнение → **«Включить
камеру»**. `localhost` — безопасный контекст, поэтому `getUserMedia` работает без HTTPS.
Модель (`9.4 МБ`, sha256 `5134a3aa…011b1`) в git не лежит; `lite` и `heavy` нужны только для
замеров (`--model models/pose_landmarker_heavy.task`).

Тесты (из папки `app`):

```bash
.venv/bin/python tests/test_logic.py   # логика счёта и разметки, без камеры
./tests/test_vue.sh                    # логика сторов в jsc, без браузера
./tests/test_web.sh                    # смоук экранов в настоящем Chrome
```

## Демо без бэкенда (`web/`, ветка `fork/browser-only`)

```bash
cd web && python3 -m http.server 8799    # → http://127.0.0.1:8799
```

Тот же тренер, но сервера нет: оценка позы в браузере (MediaPipe Tasks Vision, WASM),
алгоритмика — порт `server.py` на JS (сверен тестом паритета), журнал кадров — в IndexedDB.
Раздаётся любой статикой. Подробности — [`web/README.md`](./web/README.md).

## Что где

```
app/                 демо: сервер на Python + клиент на Vue
  server.py            HTTP-слой, приём кадров, выдача клиента
  storage.py           SQLite: журнал кадров и записи повторов
  core/                основные классы: метрики, сглаживание, эталоны, счётчик, движок, голос
  tools/               замеры (bench_pose.py), превью поз (preview_figures.sh → docs/figures.svg)
  tests/               тесты
  data/exercises/      по файлу на упражнение; fitaura.db рядом (в git не попадает)
  static/              клиент (vue/), figures.json
docs/                продуктовая документация (ниже)
web/                 демо без бэкенда
examples/            синтетическая сессия приседа: фикстура для парсера и алгоритмов
```

## Документация

- [docs/concept.md](./docs/concept.md) — зачем продукт и как он устроен концептуально:
  сценарий, калибровка T/A, контент как данные, три уровня подсказок, риски, фазы MVP.
- [docs/architecture.md](./docs/architecture.md) — как работает демо: поток кадра, модули, API,
  база, точность и её формула, клиент, повторы, замеры «почему такие настройки».
- [docs/data-format.md](./docs/data-format.md) — контракт `fitaura.skeleton/v1`: нормализация,
  формат кадра, метрики, частота, флаги; там же формат каталога упражнений.
- [docs/models.md](./docs/models.md) — какие модели брать (и какие нельзя из-за лицензий).
- [docs/figures.svg](./docs/figures.svg) — все позы упражнений одной картинкой
  (генерируется: `cd app && ./tools/preview_figures.sh`).
- [todo.md](./todo.md) — баги, известные ограничения и что уже исправлено.
