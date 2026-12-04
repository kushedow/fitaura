#!/bin/sh
# Превью поз упражнений в SVG: собирается JS-ом (jsc) из data/exercises/*.json
# и static/figures.json, тем же figureToSvg, что рисует плитки в клиенте.
#
#   ./tools/preview_figures.sh                    # → docs/figures.svg
#   ./tools/preview_figures.sh /tmp/preview.svg    # свой путь
#
# Растровой картинки (figures_preview.png) больше нет: SVG диффится в git,
# масштабируется без мыла и не требует PIL/numpy.

set -e
APP_DIR=$(cd "$(dirname "$0")/.." && pwd)
JSC=/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc
[ -x "$JSC" ] || { echo "нет jsc — инструмент работает только на macOS"; exit 1; }

OUT=${1:-$APP_DIR/../docs/figures.svg}
LIST=$APP_DIR/.cache/preview-list.json

# В jsc нет чтения каталога, поэтому список упражнений готовит оболочка.
mkdir -p "$APP_DIR/.cache"
{
  printf '{"out": "%s", "exercises": [' "$OUT"
  sep=""
  for file in "$APP_DIR"/data/exercises/*.json; do
    printf '%s"%s"' "$sep" "$(basename "$file")"
    sep=", "
  done
  printf ']}\n'
} > "$LIST"

cd "$APP_DIR" && "$JSC" -m tools/preview_figures.mjs
