# Модели позы

В репозиторий не кладутся (это 9–30 МБ бинарников). Скачайте нужную:

```bash
cd app/models

# основная — её использует приложение по умолчанию
curl -L -O https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task

# для сравнения скорости и точности (необязательно)
curl -L -O https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task
curl -L -O https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_heavy/float16/1/pose_landmarker_heavy.task
```

| файл | размер | что это |
|---|---|---|
| `pose_landmarker_full.task` | 9.4 МБ | MediaPipe Pose Landmarker (float16/1) — дефолт приложения, sha256 `5134a3aa…011b1` |
| `pose_landmarker_lite.task` | 5.8 МБ | облегчённая, для замеров в `tools/bench_pose.py` |
| `pose_landmarker_heavy.task` | 30.7 МБ | тяжёлая, для замеров качества |

Другую модель можно указать флагом:

```bash
.venv/bin/python server.py --model models/pose_landmarker_heavy.task
```

Замеры скорости и согласия моделей — `app/OPTIMIZATION.md`, пересчитать: `.venv/bin/python bench_pose.py`.
