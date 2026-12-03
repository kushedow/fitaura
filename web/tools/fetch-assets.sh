#!/usr/bin/env bash
# Скачивает всё, без чего браузерная версия не работает офлайн:
#   * модель MediaPipe Pose Landmarker  -> web/models/
#   * WASM-ассеты @mediapipe/tasks-vision -> web/vendor/tasks-vision/wasm/
#
# Без этих файлов приложение всё равно работает: pose.js берёт модель и wasm с CDN
# (storage.googleapis.com и jsdelivr). Скрипт нужен для офлайна и для тестов
# (tests/pose.html проверяет именно локальные ассеты).
#
#   bash web/tools/fetch-assets.sh              # pose_landmarker_full (дефолт)
#   bash web/tools/fetch-assets.sh lite         # облегчённая модель
#   bash web/tools/fetch-assets.sh heavy        # тяжёлая модель

set -euo pipefail

cd "$(dirname "$0")/.."
WEB="$(pwd)"
MODEL="${1:-full}"

case "$MODEL" in
  full)  MODEL_FILE="pose_landmarker_full.task"
         MODEL_URL="https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task"
         MODEL_SHA="5134a3aad27a58b93da0088d431f366da362b44e3ccfbe3462b3827a839011b1" ;;
  lite)  MODEL_FILE="pose_landmarker_lite.task"
         MODEL_URL="https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task"
         MODEL_SHA="59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a" ;;
  heavy) MODEL_FILE="pose_landmarker_heavy.task"
         MODEL_URL="https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_heavy/float16/1/pose_landmarker_heavy.task"
         MODEL_SHA="64437af838a65d18e5ba7a0d39b465540069bc8aae8308de3e318aad31fcbc7b" ;;
  *) echo "неизвестная модель: $MODEL (full | lite | heavy)" >&2; exit 2 ;;
esac

# версия @mediapipe/tasks-vision зафиксирована в vendor/package.json
TV_VERSION="$(python3 -c "import json;print(json.load(open('vendor/tasks-vision/package.json'))['version'])")"

mkdir -p models vendor/tasks-vision/wasm

# --- модель -----------------------------------------------------------------
if [ -f "models/$MODEL_FILE" ]; then
  echo "модель уже есть: models/$MODEL_FILE"
else
  echo "скачиваю модель: $MODEL_FILE"
  curl -fL --progress-bar -o "models/$MODEL_FILE" "$MODEL_URL"
fi
ACTUAL_SHA="$(shasum -a 256 "models/$MODEL_FILE" | cut -d' ' -f1)"
if [ "$ACTUAL_SHA" != "$MODEL_SHA" ]; then
  echo "ОШИБКА: sha256 не совпал: $ACTUAL_SHA (ожидался $MODEL_SHA)" >&2
  exit 1
fi
echo "  ok: $(du -h "models/$MODEL_FILE" | cut -f1), sha256 ${ACTUAL_SHA:0:8}…"

# --- wasm -------------------------------------------------------------------
if [ -f vendor/tasks-vision/wasm/vision_wasm_internal.wasm ]; then
  echo "wasm уже есть: vendor/tasks-vision/wasm/"
else
  TMP="$(mktemp -d)"
  trap 'rm -rf "$TMP"' EXIT
  echo "скачиваю @mediapipe/tasks-vision@$TV_VERSION (wasm)"
  curl -fL --progress-bar -o "$TMP/tv.tgz" \
    "https://registry.npmjs.org/@mediapipe/tasks-vision/-/tasks-vision-$TV_VERSION.tgz"
  tar xzf "$TMP/tv.tgz" -C "$TMP" \
    package/wasm/vision_wasm_internal.js \
    package/wasm/vision_wasm_internal.wasm
  cp "$TMP"/package/wasm/* vendor/tasks-vision/wasm/
  echo "  ok: $(du -sh vendor/tasks-vision/wasm | cut -f1)"
fi

echo
echo "готово. Локальные ассеты:"
echo "  модели:  web/models/"
echo "  wasm:    web/vendor/tasks-vision/wasm/"
echo "Проверить: node web/tools/browser-check.mjs"
