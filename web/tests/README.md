# Тесты браузерной версии

Всё, что можно проверить без камеры и без сервера.

## `parity.html` — паритет с python-оригиналом

```bash
cd web && python3 -m http.server 8799
# затем открыть http://127.0.0.1:8799/tests/parity.html
```

Страница берёт `tests/fixtures/parity.json` (эталонные ответы, сгенерированные
`tools/gen_fixtures.py` из `app/server.py`) и прогоняет те же кадры через `js/*`.
Сравниваются метрики, состояние счётчика, события, подсказки, предупреждения,
округление (`pyRound` против `round()`) и uuid упражнений. Заголовок вкладки
становится `PASS` или `FAIL`.

Тот же тест из терминала (быстрее — без браузера):

```bash
node web/tools/test-parity.mjs
python3 web/tools/gen_fixtures.py && node web/tools/test-parity.mjs   # пересобрать эталон
```

## `pose.html` — модель, инференс и IndexedDB в реальном браузере

```bash
cd web && python3 -m http.server 8799
# затем открыть http://127.0.0.1:8799/tests/pose.html
```

Страница загружает `models/pose_landmarker_full.task` через MediaPipe Tasks Vision,
находит скелет на тестовой фотографии, прогоняет 90 кадров через кадровый конвейер
(упражнение «поза дерева») и проверяет журнал в IndexedDB — запись, чтение, очистку.
Заголовок вкладки `PASS` / `FAIL`, подробности — на странице.

## Тестовая фотография

`assets/person-tree-pose.jpg` — «Park Ranger in Joshua Tree Yoga Pose»
(National Park Service, public domain, Wikimedia Commons,
[файл](https://commons.wikimedia.org/wiki/File:Park_Ranger_in_Joshua_Tree_Yoga_Pose_(50695377468).jpg)).
Нужна только для проверки, что модель находит полный скелет: приложение работает с камеры.
