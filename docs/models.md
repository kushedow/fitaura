# Модели: что нужно и что можно не брать

Главный принцип подбора: **в ядро продукта — только Apache-2.0 / MIT.** AGPL (Ultralytics YOLO)
и non-commercial (CC-BY-NC) допустимы лишь для прототипа: иначе продукт нельзя монетизировать
без перелицензирования.

Второй принцип: архитектура fitaura — скелет + алгоритмы (см. [concept.md](./concept.md),
[data-format.md](./data-format.md)). Поэтому **обязателен только раздел про оценку позы**;
видеоклассификаторы, VLM и TTS — опциональные слои поверх скелета.

Проверено запросами к HF API 2026-12-02: существование репозитория, лицензия, тег pipeline.

## Что реально нужно

**Ядро (обязательно, 0 обучения):**

| Слой | Модель | Лицензия |
|---|---|---|
| Скелет 30 fps, 33 точки | MediaPipe Pose Landmarker (вне HF) | Apache-2.0 |
| Точный скелет на спорных кадрах (опционально) | [`usyd-community/vitpose-plus-small`](https://huggingface.co/usyd-community/vitpose-plus-small) | Apache-2.0 |
| Нормализация, счёт, техника, асаны, темп | **алгоритмы, не модели** | — |
| Запись сессии | `fitaura.skeleton/v1` → YAML + JSONL | — |
| Голос | фразовый банк от диктора (WAV/Opus) | — |

**Опционально поверх (можно никогда не делать):**

| Слой | Модель | Лицензия | Когда имеет смысл |
|---|---|---|---|
| Определение упражнения по скелету | своя TCN/ST-GCN на landmarks | своя | каталог большой, выбор вручную мешает |
| Классификация асаны | [`pegasama/YogaPoseClassify`](https://huggingface.co/pegasama/YogaPoseClassify) | Apache-2.0 | заменяется матчингом коридоров углов |
| Распознавание действия по видео | [`google/vivit-b-16x2-kinetics400`](https://huggingface.co/google/vivit-b-16x2-kinetics400) | MIT | только офлайн-валидация разметки |
| Формулировка фраз по метрикам | [`Qwen/Qwen3-VL-4B-Instruct`](https://huggingface.co/Qwen/Qwen3-VL-4B-Instruct) | Apache-2.0 | когда отчёты нужно «оживить» |
| Голосовые команды | [`Systran/faster-whisper-tiny`](https://huggingface.co/Systran/faster-whisper-tiny) | MIT | голосовое управление раньше TTS |

## 1. Оценка позы (фундамент)

| Модель | Размер | Лицензия | Комментарий |
|---|---|---|---|
| [`usyd-community/vitpose-plus-small`](https://huggingface.co/usyd-community/vitpose-plus-small) | ≈25M | Apache-2.0 | **главный кандидат**: ViTPose++ в `transformers`, экспортируется в ONNX |
| [`vitpose-plus-base`](https://huggingface.co/usyd-community/vitpose-plus-base), [`vitpose-base-simple`](https://huggingface.co/usyd-community/vitpose-base-simple) | ≈100M | Apache-2.0 | когда S не хватает на мелких суставах (кисти, стопы) |
| [`usyd-community/vitpose-plus-large`](https://huggingface.co/usyd-community/vitpose-plus-large) | ≈300M | Apache-2.0 | только HQ-режим на ноутбуке / M-чипе |
| [`onnx-community/vitpose-base-simple`](https://huggingface.co/onnx-community/vitpose-base-simple) | ≈100M | наследует от оригинала (поле license пустое — подтвердить письменно) | готовые ONNX `int8`/`q4`/`fp16` для `transformers.js` / `onnxruntime-web` |
| RTMPose-m/s (rtmlib / mmpose) | ≈13M | Apache-2.0 | лучший realtime-скелет для CPU/мобайла; есть [LiteRT-сборки](https://huggingface.co/litert-community/RTMPose-s-LiteRT) |
| [`Xenova/yolov8n-pose`](https://huggingface.co/Xenova/yolov8n-pose) | ≈3–12M | ⚠ AGPL-3.0 | удобно в вебе, но AGPL — блокер для закрытого продукта, только прототип |
| MediaPipe Pose Landmarker (вне HF) | ≈3–7M (lite/full/heavy) | Apache-2.0 | дефолт MVP: 33 точки, 30+ fps на среднем телефоне, есть на всех платформах |

Практика: **MediaPipe на `infer_fps` — единственная модель в конвейере.** Второй, точный бэкенд
(ViTPose+ ONNX) — не отдельный поток, а альтернативная реализация интерфейса `PoseEstimator`:
его включают на записях с плохим трекингом и сравнивают на одних и тех же файлах. Требование —
одинаковый выходной формат `fitaura.skeleton/v1`, тогда замена модели не ломает алгоритмы.

Замечание по HF-порту: `VitPoseForPoseEstimation` отдаёт 17 COCO-точек; wholebody-варианты
(133 точки) надо экспортировать в ONNX самостоятельно. Для фитнеса 17 точек достаточно, кроме
тонкой диагностики стоп.

Скачивание модели для демо — команда `curl` в [README](../README.md). Файлы `.task` в git не
кладутся (9–30 МБ): `full` — дефолт приложения, `lite` и `heavy` — только для замеров
(питон-скрипт замеров удалён вместе с серверной частью).

## 2. Классификация асаны и упражнения (опционально)

Базовое распознавание асаны **модели не требует**: асана — это коридор углов и удержание,
проверяется сравнением с целевым вектором из спецификации. Модель нужна, когда классов много
и они похожи.

| Модель | Что даёт | Лицензия |
|---|---|---|
| [`pegasama/YogaPoseClassify`](https://huggingface.co/pegasama/YogaPoseClassify) | MLP/RandomForest поверх 33 точек MediaPipe, ONNX + pkl, готовые реалтайм-скрипты; работает **без изображения** — только вектор landmarks | Apache-2.0 |
| [`Arko007/yoga-posture-models`](https://huggingface.co/Arko007/yoga-posture-models) | ST-GCN + гейт, скоринг коррекции позы — ближе всего к нашей задаче («насколько правильная», а не «какая это асана») | ⚠ CC-BY-NC-SA-4.0 → берём идеи и метрики, не веса |
| [`dima806/yoga_pose_image_classification`](https://huggingface.co/dima806/yoga_pose_image_classification) | ViT-base по изображению | Apache-2.0, но требует картинку → менее приватно |

Стратегия: классификатор не обязателен на старте (упражнение выбирает пользователь, асана
проверяется коридором углов). Он подключается для подтверждения «это то упражнение»,
автоперехода между упражнениями и различения похожих асан — вход всегда вектор landmarks,
то есть офлайн и без изображений.

## 3. Действие по видео (опционально, офлайн-валидация)

| Модель | Размер | Лицензия | Комментарий |
|---|---|---|---|
| [`google/vivit-b-16x2-kinetics400`](https://huggingface.co/google/vivit-b-16x2-kinetics400) | ≈89M | MIT | Kinetics-400 содержит `squat`, `push up`, `pull ups`, `jumping jacks`, `deadlifting`, `bench pressing` — готовый бейзлайн |
| [`MCG-NJU/videomae-base-finetuned-kinetics`](https://huggingface.co/MCG-NJU/videomae-base-finetuned-kinetics), [`OpenGVLab/VideoMAEv2-Base`](https://huggingface.co/OpenGVLab/VideoMAEv2-Base) | ≈87M | ⚠ CC-BY-NC-4.0 | качество выше, но non-commercial → research |

Видео-CNN/ViT на устройстве дорого и избыточно: тип упражнения экономичнее определять на
**скелетах** (TCN/ST-GCN) — в 50–100 раз дешевле, не зависит от одежды и фона, данные уже идут
из трекера. ViViT остаётся офлайн-валидатором и источником псевдо-разметки.

## 4. Счёт повторов

Отдельной зрелой Apache-2.0 модели «repeat counter» нет — задача решается геометрией или своей
temporal-моделью.

| Подход | Лицензия | Что делаем |
|---|---|---|
| Геометрический автомат по ведущему углу / ловля поз | — | **MVP**: ноль зависимостей, объяснимо, ±1 повтор, отлаживается за час |
| RepNet (arXiv 2006.15418, TF Hub) | Apache-2.0 (код) | идея «матрица самоподобия» для незнакомых движений; на HF только пустые зеркала → R&D |
| Своя TCN / ST-GCN на скелете | своя | v2: фазы повтора + тип упражнения + устойчивость к окклюзии |
| «Повторы по видео» через VLM | Apache-2.0 | только офлайн-валидация разметки |

## 5. VLM-тренер: только формулировка фраз (опционально)

| Модель | Размер | Лицензия | Роль |
|---|---|---|---|
| [`Qwen/Qwen3-VL-4B-Instruct`](https://huggingface.co/Qwen/Qwen3-VL-4B-Instruct) | 4B | **Apache-2.0** | основной кандидат: следует JSON-инструкциям, сильный русский, локально на Apple Silicon или одной L4/A10 |
| [`Qwen3-VL-4B-Instruct-GGUF`](https://huggingface.co/Qwen/Qwen3-VL-4B-Instruct-GGUF) | 4B (Q4) | Apache-2.0 | локально на ноутбуке (llama.cpp / MLX), ~3–4 ГБ RAM |
| [`Qwen/Qwen3-VL-2B-Instruct`](https://huggingface.co/Qwen/Qwen3-VL-2B-Instruct) | 2B | Apache-2.0 | мобильный/дешёвый вариант |
| [`SmolVLM2-500M-Video-Instruct`](https://huggingface.co/HuggingFaceTB/SmolVLM2-500M-Video-Instruct), [`SmolVLM2-2.2B-Instruct`](https://huggingface.co/HuggingFaceTB/SmolVLM2-2.2B-Instruct) | 500M / 2.2B | Apache-2.0 | работает на телефоне, но русский слабее |

Правила дают точность («колено ушло внутрь на 8°»), VLM даёт связную тренерскую речь и
приоритизацию — правила остаются источником истины, VLM никогда не считает сам. Промпт:
`system` (роль тренера, не медицинские советы, ≤ 3 предложения, русский) + `user` (JSON метрик
и «ссылайся только на эти числа»). Контроль — юнит-тесты «VLM не выдумал метрику».

## 6. Голос и слух

**TTS (опционально):** [`hexgrad/Kokoro-82M`](https://huggingface.co/hexgrad/Kokoro-82M) —
Apache-2.0, лучшее качество на 82M, но в штатной сборке нет русского;
[`Misha24-10/F5-TTS_RUSSIAN`](https://huggingface.co/Misha24-10/F5-TTS_RUSSIAN) и
[`facebook/mms-tts-rus`](https://huggingface.co/facebook/mms-tts-rus) — русский, но CC-BY-NC.
**Рекомендация для MVP — фразовый банк, записанный живым диктором** (30–60 коротких фраз,
~200 КБ): мгновенно, офлайн, по-человечески и лицензионно чисто. TTS — только для динамических
фраз слоя VLM.

**ASR (голосовое управление):** [`Systran/faster-whisper-tiny`](https://huggingface.co/Systran/faster-whisper-tiny)
(MIT, 39M, хватает для 10–20 команд), варианты [`openai/whisper-tiny`](https://huggingface.co/openai/whisper-tiny)
и [`Xenova/whisper-tiny`](https://huggingface.co/Xenova/whisper-tiny) для веба. Связка с
keyword-spotter (openWakeWord / Porcupine) экономит батарею: KWS срабатывает → короткий ASR
подтверждает.

## 7. Датасеты для дообучения

| Датасет | Зачем |
|---|---|
| [`Arko007/yoga-dataset-raw`](https://huggingface.co/datasets/Arko007/yoga-dataset-raw) | крупный корпус йога-поз |
| [`Arko007/yoga-skeleton-rebuilt`](https://huggingface.co/datasets/Arko007/yoga-skeleton-rebuilt) | готовые скелеты под классификатор по landmarks |
| [`rotemvahava/yoga-poses-107`](https://huggingface.co/datasets/rotemvahava/yoga-poses-107), [`omergoshen/yoga_poses`](https://huggingface.co/datasets/omergoshen/yoga_poses) | дополнительные асаны и ракурсы |
| [`youdahua/fit3d`](https://huggingface.co/datasets/youdahua/fit3d) | фитнес-видео с 3D-разметкой тела — источник для temporal-модели |
| [`lmms-lab-eval/repcount`](https://huggingface.co/datasets/lmms-lab-eval/repcount) | разметка повторов по видео — для TCN-счётчика и оценки автомата |
| FLEX (arXiv 2506.03198) | action quality assessment, мультивидовые записи — постановка задачи для T2 |

Свои пороги техники калибруются на 10–20 собственных записях с ручной проверкой — этого
достаточно для правил. С лицензиями датасетов осторожно: у `fit3d` и `Arko007/*` в карточках
нет явного поля license (в оригинале CC BY-NC), для коммерческого обучения берите только то,
что лицензия разрешает прямо.

## 8. Чего избегать

| Модель / семейство | Проблема |
|---|---|
| Ultralytics YOLOv8/v11-pose (и ONNX-зеркала) | **AGPL-3.0** — требует открыть исходники или купить лицензию |
| VideoMAE / VideoMAEv2 (Kinetics) | **CC-BY-NC** — только research |
| `Arko007/yoga-posture-models`, `F5-TTS_RUSSIAN`, `mms-tts-rus` | **CC-BY-NC** — только прототип |
| VLM-«фитнес-чатботы» на Llama/TinyLlama | крошечные дообучения без оценки качества, галлюцинируют; роль тренера отдаём Qwen3-VL с жёстким JSON-контрактом |
| Готовые `.pkl` из мелких репо для йоги | нет оценки точности, обучены на 5–10 асанах и переобучены |
| Face-recognition / re-ID по лицу | не нужно и юридически рискованно; идентификация — по пропорциям тела |

## 9. Итог по слоям

```
Камера 720p@30
   │
MediaPipe Pose Landmarker (33 kp, infer_fps, Apache-2.0)     ← единственная модель в ядре
   │
нормализация (origin = таз, масштаб = торс, basis hip_line|image)
   │
   ├──► запись fitaura.skeleton/v1 → *.session.yaml + *.frames.jsonl
   ▼
алгоритмы над потоком кадров (без нейросетей)
   ├── ловля поз / ритм / подходы / отдых     ──► UI + фразовый банк
   ├── метрики техники с порогами             ──► подсказки
   └── коридор углов + таймер удержания       ──► асаны

опционально, никогда не обязательное
   ├── ViTPose+ Small/Base ONNX — альтернативный PoseEstimator на тех же файлах
   ├── TCN/ST-GCN на записанных скелетах — определение упражнения
   ├── Qwen3-VL-4B — только формулировка фразы по готовым числам
   └── google/vivit-b-16x2-kinetics400 (MIT) — офлайн-валидация разметки
```

Всё, что ниже нормализации, проверяется на одних и тех же записанных файлах: замена pose-модели
или добавление классификатора — это замена одного компонента, а не переделка продукта.
