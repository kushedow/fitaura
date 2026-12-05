#!/bin/sh
# Импорт схемы мышц из master-файла person.svg в клиент.
#
#   ./tools/import_anatomy.sh
#
# person.svg лежит в корне репозитория — это мастер для правки в векторном редакторе.
# Скрипт пересобирает static/vue/anatomy-figure.js (готовые пути в viewBox 100×200),
# который читает компонент MuscularAnatomy.js. Правки мастера попадают в приложение
# только после этого прогона — так файл и приложение не расходятся.
#
# Если Figma выгрузила файл без имён фигур — инструмент разложит их по месту на силуэте
# и напечатает таблицу: что куда попало. Имена лучше проставить (`zone-ГРУППА-l|r`),
# тогда повторный импорт возьмёт их из файла.

set -e
APP_DIR=$(cd "$(dirname "$0")/.." && pwd)
ROOT=$(cd "$APP_DIR/.." && pwd)
JSC=/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc
[ -x "$JSC" ] || { echo "нет jsc — инструмент работает только на macOS"; exit 1; }
[ -f "$ROOT/person.svg" ] || { echo "нет $ROOT/person.svg — это мастер-файл схемы"; exit 1; }

cd "$APP_DIR" && "$JSC" -m tools/import_anatomy.mjs
