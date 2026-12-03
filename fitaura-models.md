# fitaura — подбор моделей на Hugging Face

Проверено запросами к HF API **2026-12-02**: существование репозитория, лицензия, тег
pipeline. Ссылки ведут на карточки моделей.

Главный принцип подбора: **в ядро продукта — только Apache-2.0 / MIT**. AGPL (Ultralytics
YOLO) и non-commercial (CC-BY-NC) допустимы лишь для прототипа или research-ветки,
иначе продукт нельзя будет монетизировать без перелицензирования.

**Область применения (уточнено):** архитектура fitaura — скелет + алгоритмы (см.
[`fitaura-concept.md`](./fitaura-concept.md) и контракт данных
[`fitaura-skeleton-format.md`](./fitaura-skeleton-format.md)). Значит из этого документа
**обязателен только §1 — оценка позы.** Всё остальное (видеоклассификаторы, VLM, TTS) —
опциональные слои поверх скелета и в ядре не нужны. Раздел §1 стоит прочитать целиком,
разделы §3–§6 — как «если однажды понадобится».

---

## 0. Сводка: что реально нужно

### Ядро (обязательно, 0 обучения, одна модель)

| Слой | Модель | Лицензия | Где |
|---|---|---|---|
| Скелет 30 fps, 33 точки | MediaPipe Pose Landmarker (вне HF) | Apache-2.0 | on-device |
| Точный скелет на спорных кадрах (опционально) | [`usyd-community/vitpose-plus-small`](https://huggingface.co/usyd-community/vitpose-plus-small) | Apache-2.0 | on-device ONNX |
| Нормализация, счёт повторов, техника, асаны, темп | **алгоритмы, не модели** | — | on-device |
| Запись сессии | `fitaura.skeleton/v1` → YAML + JSONL | — | on-device |
| Голос | фразовый банк от диктора (WAV/Opus) | — | on-device |

### Опционально поверх (не фундамент, можно никогда не делать)

| Слой | Модель | Лицензия | Когда имеет смысл |
|---|---|---|---|
| Определение упражнения по потоку скелета | своя TCN/ST-GCN на landmarks (обучение на открытых данных, §7) | своя | когда каталог большой и выбор вручную мешает |
| Классификация асаны | [`pegasama/YogaPoseClassify`](https://huggingface.co/pegasama/YogaPoseClassify) | Apache-2.0 | можно заменить матчингом коридоров углов — см. §2 |
| Распознавание действия по видео | [`google/vivit-b-16x2-kinetics400`](https://huggingface.co/google/vivit-b-16x2-kinetics400) | **MIT** ✅ | только офлайн-валидация разметки |
| Формулировка фраз по готовым метрикам | [`Qwen/Qwen3-VL-4B-Instruct`](https://huggingface.co/Qwen/Qwen3-VL-4B-Instruct) | Apache-2.0 | когда отчёты нужно «оживить» |
| Голосовые команды | [`Systran/faster-whisper-tiny`](https://huggingface.co/Systran/faster-whisper-tiny) | **MIT** ✅ | если голосовое управление нужно раньше TTS |

---

## 1. Оценка позы / скелет (фундамент всего)

| Модель | Размер | Лицензия | Комментарий |
|---|---|---|---|
| [`usyd-community/vitpose-plus-small`](https://huggingface.co/usyd-community/vitpose-plus-small) | ≈25M | Apache-2.0 | **Главный кандидат.** ViTPose++ в HF `transformers`, есть `VitPoseForPoseEstimation`. Отличное соотношение точность/скорость, легко экспортируется в ONNX |
| [`usyd-community/vitpose-plus-base`](https://huggingface.co/usyd-community/vitpose-plus-base) / [`vitpose-base-simple`](https://huggingface.co/usyd-community/vitpose-base-simple) | ≈100M | Apache-2.0 | Когда S не хватает точности на мелких суставах (кисти, стопы) |
| [`usyd-community/vitpose-plus-large`](https://huggingface.co/usyd-community/vitpose-plus-large) | ≈300M | Apache-2.0 | Только для HQ-режима на ноутбуке/M-чипе, не для мобайла |
| [`onnx-community/vitpose-base-simple`](https://huggingface.co/onnx-community/vitpose-base-simple) | ≈100M | наследует от `nielsr/vitpose-base-simple` (в карточке поле license пустое; оригинальный ViTPose — Apache-2.0, стоит подтвердить письменно) | Готовые ONNX-варианты (`int8`, `q4`, `fp16`) — прямая дорога в `transformers.js` / `onnxruntime-web` |
| RTMPose-m/s (rtmlib / mmpose) | ≈13M | Apache-2.0 | Лучший realtime-скелет для CPU/мобайла; на HF есть LiteRT-сборки: [`litert-community/RTMPose-s-LiteRT`](https://huggingface.co/litert-community/RTMPose-s-LiteRT) |
| [`Xenova/yolov8n-pose`](https://huggingface.co/Xenova/yolov8n-pose) / [`Xenova/yolov8s-pose`](https://huggingface.co/Xenova/yolov8s-pose) | ≈3–12M | ⚠ **AGPL-3.0** | Быстро и удобно в вебе, но AGPL — юридический блокер для закрытого продукта. Только прототип |
| MediaPipe Pose Landmarker (вне HF) | ≈3–7M (lite/full/heavy) | Apache-2.0 | Дефолт для MVP: 33 точки, 30+ fps на среднем телефоне, есть на всех платформах. Не на Hugging Face — брать из Google AI Edge |

Практика: **MediaPipe на `infer_fps` (дефолт 30) — единственная модель в конвейере.**
Второй, точный бэкенд (ViTPose+ ONNX) — не отдельный поток, а альтернативная реализация
того же интерфейса `PoseEstimator`: его включают на записях с плохим качеством трекинга,
сравнивают с MediaPipe на одних и тех же файлах и берут тот, что точнее. Требование —
одинаковый выходной формат `fitaura.skeleton/v1`, тогда замена модели не ломает алгоритмы.

> Замечание по HF-порту: `VitPoseForPoseEstimation` отдаёт 17 COCO-точек. Wholebody-варианты
> (133 точки, кисти/ступни/лицо) — это оригинальные чекпоинты из репозитория
> ViTAE-Transformer/ViTPose, их нужно экспортировать в ONNX самостоятельно. Для фитнеса
> 17 точек достаточно, кроме тонкой диагностики стоп.

---

## 2. Классификация йога-позы и упражнений по скелету (опционально)

Базовое распознавание асаны **не требует модели вообще**: асана — это коридор углов и
удержание, проверяется прямым сравнением с целевым вектором из спецификации
(см. `fitaura-skeleton-format.md`, метрики и `static_hold`). Модель нужна только когда
классов много и они похожи.

| Модель | Что даёт | Лицензия | Комментарий |
|---|---|---|---|
| [`pegasama/YogaPoseClassify`](https://huggingface.co/pegasama/YogaPoseClassify) | MLP / RandomForest поверх MediaPipe-33 точек, ONNX + pkl, `labels.json`, готовые скрипты реалтайм-демо | **Apache-2.0** ✅ | Работает без изображения — только вектор landmarks. Идеально вписывается в приватностную модель fitaura. Мало загрузок → качество надо перепроверить на своих асанах, но как источник архитектуры и лейблов очень удобен |
| [`Arko007/yoga-posture-models`](https://huggingface.co/Arko007/yoga-posture-models) | ST-GCN + 3-головый MLP-гейт, скоринг коррекции позы, энкодеры | ⚠ CC-BY-NC-SA-4.0 | Научная работа по «posture correction» — ближе всего к нашей задаче (не «какая это асана», а «насколько она правильная»). Лицензия запрещает коммерческое использование → **берём идеи и метрики, не веса** |
| [`dima806/yoga_pose_image_classification`](https://huggingface.co/dima806/yoga_pose_image_classification) | ViT-base, классификация по изображению | Apache-2.0 | Полезно как второй сигнал при статичной асане; но требует картинку → менее приватно |

Стратегия: классификатор **не обязателен** на старте — упражнение выбирает пользователь,
а асана проверяется коридором углов. Модель подключается для (а) подтверждения «это
действительно то упражнение», (б) автоперехода между упражнениями в комплексе, (в)
различения похожих асан. Вход — вектор landmarks из записи, то есть всё остаётся офлайн
и без изображений.

---

## 3. Распознавание действия по видео (опционально, офлайн-валидация)

| Модель | Размер | Лицензия | Комментарий |
|---|---|---|---|
| [`google/vivit-b-16x2-kinetics400`](https://huggingface.co/google/vivit-b-16x2-kinetics400) | ≈89M | **MIT** ✅ | Единственный «клипартный» видеоклассификатор с permissive-лицензией из проверенных. Kinetics-400 содержит классы `squat`, `push up`, `pull ups`, `jumping jacks`, `deadlifting`, `bench pressing`, `clean and jerk`, `snatch` — готовый бейзлайн для «какое это упражнение» |
| [`MCG-NJU/videomae-base-finetuned-kinetics`](https://huggingface.co/MCG-NJU/videomae-base-finetuned-kinetics) | ≈87M | ⚠ CC-BY-NC-4.0 | Академический стандарт, качество выше, но non-commercial → research-ветка |
| [`OpenGVLab/VideoMAEv2-Base`](https://huggingface.co/OpenGVLab/VideoMAEv2-Base) | ≈87M | ⚠ CC-BY-NC-4.0 | То же ограничение, сильнее на длинных клипах |
| [`MCG-NJU/videomae-base`](https://huggingface.co/MCG-NJU/videomae-base) | ≈87M | ⚠ CC-BY-NC-4.0 | Как бэкбон для дообучения, лицензия та же |

**Рекомендация:** видео-CNN/ViT на 224p×16 кадров — это дорого на устройстве и избыточно
для нашей задачи. Распознавание типа упражнения экономичнее решать на **скелетах**
(TCN/ST-GCN на landmark-последовательностях): в 50–100 раз дешевле, не зависит от
цвета кожи/одежды/фона, и такие же данные приходят из трекера. ViViT оставляем как
оффлайн-валидатор и как источник псевдо-разметки на записях тренировок.

---

## 4. Счёт повторов

Отдельной зрелой Apache-2.0 модели «repeat counter» на HF **нет** — это ожидаемо,
задача решается либо геометрией, либо своей temporal-моделью.

| Подход | Источник | Лицензия | Что делаем |
|---|---|---|---|
| Геометрический FSM по ведущему углу | не модель | — | **MVP.** Ноль зависимостей, объяснимо, ±1 повтор, отлаживается на одном человеке за час |
| RepNet (академический) | arXiv 2006.15418, TF Hub | Apache-2.0 (код) | Идея «считаем по матрице самоподобия» для незнакомых движений. На HF есть лишь пустые зеркала ([`materight/repnet`](https://huggingface.co/materight/repnet), [`krishwin/repnet`](https://huggingface.co/krishwin/repnet), 0 загрузок) → в прод не тащим, только R&D |
| Своя TCN / ST-GCN на скелете | обучение на открытых данных (§7) | своя | v2: фазы повтора + тип упражнения + темп, устойчивость к окклюзии |
| «Повторы по видео» через VLM | Qwen3-VL | Apache-2.0 | Только оффлайн-валидация разметки, не realtime |

---

## 5. VLM-тренер по технике — только формулировка фраз (опционально)

| Модель | Размер | Лицензия | Роль |
|---|---|---|---|
| [`Qwen/Qwen3-VL-4B-Instruct`](https://huggingface.co/Qwen/Qwen3-VL-4B-Instruct) | 4B | **Apache-2.0** ✅ | **Основной кандидат.** Хорошо следует JSON-инструкциям, сильный мультиязычный (русский), умеет смотреть на изображение с оверлеем скелета. Запускается локально на Apple Silicon и на одной L4/A10 в облаке |
| [`Qwen/Qwen3-VL-4B-Instruct-GGUF`](https://huggingface.co/Qwen/Qwen3-VL-4B-Instruct-GGUF) | 4B (Q4) | Apache-2.0 | Локальный режим на ноутбуке (llama.cpp / MLX). ~3–4 ГБ RAM в Q4 — приемлемо для desktop |
| [`Qwen/Qwen3-VL-2B-Instruct`](https://huggingface.co/Qwen/Qwen3-VL-2B-Instruct) | 2B | Apache-2.0 | Мобильный/дешёвый серверный вариант; качество рассуждений ниже, но для «сформулируй фразу по метрикам» хватает |
| [`HuggingFaceTB/SmolVLM2-500M-Video-Instruct`](https://huggingface.co/HuggingFaceTB/SmolVLM2-500M-Video-Instruct) | 500M | Apache-2.0 | Работает на телефоне, понимает видео-вход; но русский заметно слабее → только для коротких шаблонных фраз или как эксперимент |
| [`HuggingFaceTB/SmolVLM2-2.2B-Instruct`](https://huggingface.co/HuggingFaceTB/SmolVLM2-2.2B-Instruct) | 2.2B | Apache-2.0 | Компромисс «видео + железо + permissive-лицензия» |
| Qwen3-VL в MLX-сборке | — | Apache-2.0 | Для десктопного mac-клиента: `mlx-community/*Qwen3-VL*` даёт лучшую скорость на M-чипах |

Почему VLM, а не «просто if-else»: правила дают точность («колено ушло внутрь на 8°»),
VLM даёт **связную тренерскую речь** и приоритизацию («сначала убери завал колена, глубина
уже почти нормальная»). Правила остаются источником истины, VLM никогда не считает сам.

Промпт-контракт: `system` (роль тренера, не медицинские советы, ≤ 3 предложения, русский) +
`user` (метрики JSON по подходу + инструкция «ссылайся только на эти числа»). Контроль
качества — юнит-тесты на «VLM не выдумал метрику, которой нет в JSON».

---

## 6. Голос и слух (фразовый банк обязателен, TTS — опционально)

### TTS (команды и подсказки)

| Модель | Лицензия | Комментарий |
|---|---|---|
| [`hexgrad/Kokoro-82M`](https://huggingface.co/hexgrad/Kokoro-82M) / [`onnx-community/Kokoro-82M-v1.0-ONNX`](https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX) | Apache-2.0 | Лучшее качество на 82M, 54 голоса, быстрая. ⚠ Русского языка в штатной сборке нет |
| [`Misha24-10/F5-TTS_RUSSIAN`](https://huggingface.co/Misha24-10/F5-TTS_RUSSIAN) | ⚠ CC-BY-NC-4.0 | Русский, качественно, но non-commercial и тяжелее |
| [`facebook/mms-tts-rus`](https://huggingface.co/facebook/mms-tts-rus) | ⚠ CC-BY-NC-4.0 | Русский, лёгкий, но голос роботоподобный |

**Рекомендация:** для MVP — **фразовый банк, записанный живым диктором** (30–60 коротких
фраз: «подход», «отдых», «последний повтор», «колени внутрь»...). Это ~200 КБ, мгновенно,
офлайн, звучит по-человечески, и полностью лицензионно чисто. TTS — только для
динамических фраз VLM-слоя (и тогда — F5-TTS-RUSSIAN как эксперимент, Kokoro после
появления русского голоса).

### ASR (голосовое управление: «стоп», «ещё подход»)

| Модель | Лицензия | Комментарий |
|---|---|---|
| [`Systran/faster-whisper-tiny`](https://huggingface.co/Systran/faster-whisper-tiny) | **MIT** ✅ | Быстрый локальный ASR, 39M; хватает для 10–20 команд |
| [`openai/whisper-tiny`](https://huggingface.co/openai/whisper-tiny) / [`Xenova/whisper-tiny`](https://huggingface.co/Xenova/whisper-tiny) | Apache-2.0 / MIT | Вариант для веба через `transformers.js` |
| Keyword spotter (openWakeWord / Porcupine) | Apache-2.0 / коммерческая | Для «срабатывания» без постоянного ASR — экономит батарею; связка: KWS → короткий ASR-подтверждатор |

---

## 7. Данные и датасеты для дообучения (всё на HF)

| Датасет | Зачем |
|---|---|
| [`Arko007/yoga-dataset-raw`](https://huggingface.co/datasets/Arko007/yoga-dataset-raw) | крупный корпус йога-поз (сопутствует `yoga-posture-models`) |
| [`Arko007/yoga-skeleton-rebuilt`](https://huggingface.co/datasets/Arko007/yoga-skeleton-rebuilt) | уже готовые скелеты — прямо под классификатор по landmark-векторам |
| [`rotemvahava/yoga-poses-107`](https://huggingface.co/datasets/rotemvahava/yoga-poses-107), [`omergoshen/yoga_poses`](https://huggingface.co/datasets/omergoshen/yoga_poses) | дополнительные асаны / разнообразие ракурсов |
| [`youdahua/fit3d`](https://huggingface.co/datasets/youdahua/fit3d) | фитнес-видео с 3D-разметкой тела — лучший источник для temporal-модели на скелетах |
| [`lmms-lab-eval/repcount`](https://huggingface.co/datasets/lmms-lab-eval/repcount) | разметка повторов по видео (Countix-подобная) — для TCN-счётчика и оценки FSM |
| FLEX (arXiv 2506.03198) | fitness action quality assessment, мультивидовые записи с оценкой техники — эталонная постановка задачи для T2-слоя |

Разметка «своих» порогов техники (что считать завалом колена, глубиной) собирается
на 10–20 собственных записях с ручной проверкой — этого достаточно для калибровки правил.

Осторожно с лицензиями датасетов: у `youdahua/fit3d` и у датасетов `Arko007/*` в карточках
нет явного поля license (Fit3D — CC BY-NC 4.0 в оригинале, Arko007 — CC-BY-NC-SA). Для
коммерческого обучения использовать только те датасеты, чья лицензия это прямо разрешает;
`rotemvahava/yoga-poses-107` и `omergoshen/yoga_poses` — проверить отдельно перед
дообучением.

---

## 8. Чего избегать и почему

| Модель / семейство | Проблема |
|---|---|
| Ultralytics YOLOv8/v11-pose (включая ONNX-зеркала на HF) | **AGPL-3.0** — требует открытия исходников приложения или платной лицензии |
| VideoMAE / VideoMAEv2 (Kinetics) | **CC-BY-NC** — только research |
| `Arko007/yoga-posture-models`, `F5-TTS_RUSSIAN`, `mms-tts-rus` | **CC-BY-NC** — только прототип/исследование |
| VLM-«фитнес-чатботы» на Llama/TinyLlama (`Llama-3.2-1B-FitnessAssistant` и подобные) | крошечные дообучения без оценки качества, лицензии баз наследуются, галлюцинируют. Роль тренера отдаём Qwen3-VL с жёстким JSON-контрактом |
| Готовые «.pkl»-веса из мелких репо для йоги | нет оценки точности, часто обучены на 5–10 асанах и переобучены под датасет |
| Face-recognition / re-ID по лицу | не нужно и юридически рискованно; идентификацию в кадре делаем по пропорциям тела |

---

## 9. Итоговая рекомендация по слоям

```
Камера 720p@30
   │
   ▼
MediaPipe Pose Landmarker (33 kp, infer_fps, Apache-2.0)      ← единственная модель в ядре
   │
   ▼
нормализация (origin = таз, масштаб = торс, basis hip_line|image)
   │
   ├──► запись fitaura.skeleton/v1  →  *.session.yaml + *.frames.jsonl
   │
   ▼
алгоритмы над потоком кадров (без нейросетей)
   ├── FSM повторов / ритм / подходы / отдых      ──► UI + фразовый банк
   ├── метрики техники с порогами из ExerciseSpec ──► подсказки
   └── коридор углов + таймер удержания            ──► асаны

(опционально, никогда не обязательное)
   ├── ViTPose+ Small/Base ONNX — альтернативный PoseEstimator на тех же файлах
   ├── TCN/ST-GCN на записанных скелетах — определение упражнения по потоку
   ├── Qwen3-VL-4B — только формулировка фразы по готовым числам
   └── google/vivit-b-16x2-kinetics400 (MIT) — офлайн-валидация разметки
```

Ключевое: **всё, что ниже нормализации, проверяется на одних и тех же записанных файлах**,
поэтому замена pose-модели или добавление обучаемого классификатора — это замена одного
компонента, а не переделка продукта. Именно поэтому §1 (оценка позы) — единственный
обязательный раздел этого документа.
