#!/bin/sh
# Экспорт схемы мышц в SVG — из того же компонента, что рисует карточку тренировки.
#
#   ./tools/export_anatomy.sh          # → ../docs/anatomy.svg и ../docs/anatomy-edit.svg
#
# Зачем: правки рисунка удобно смотреть и обсуждать в векторном редакторе. Файлы
# собираются из того же компонента и тех же путей фигуры, что рисует приложение, поэтому
# не расходятся с ним. В jsc нет `vue` и нет `muscles.js`-окружения — подкладываем
# заглушки тем же способом, что и `tests/test_vue.sh`.

set -e
APP_DIR=$(cd "$(dirname "$0")/.." && pwd)
JSC=/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc
[ -x "$JSC" ] || { echo "нет jsc — инструмент работает только на macOS"; exit 1; }

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

# компонент + данные фигуры + заглушки окружения
sed -e "s|from 'vue'|from './vue-stub.mjs'|" \
    -e "s|from '../../muscles.js'|from './muscles-stub.mjs'|" \
    -e "s|from '../../anatomy-figure.js'|from './anatomy-figure.mjs'|" \
    "$APP_DIR/static/vue/components/common/MuscularAnatomy.js" > "$TMP/anatomy-component.mjs"
cp "$APP_DIR/static/vue/anatomy-figure.js" "$TMP/anatomy-figure.mjs"

cat > "$TMP/vue-stub.mjs" <<'JS'
/* Ровно то, что компонент берёт из vue: без шаблонов и реактивности. */
export const defineComponent = (options) => options;
export const computed = (fn) => ({ get value() { return fn(); } });
JS

cat > "$TMP/muscles-stub.mjs" <<'JS'
/* Цвет нагрузки — как в static/vue/muscles.js (slate-600 → orange-500). */
const IDLE = [71, 85, 105];
const ORANGE = [249, 115, 22];
export function muscleColor(intensity) {
  const t = Math.max(0, Math.min(1, Number(intensity) || 0));
  return `rgb(${IDLE.map((c, i) => Math.round(c + (ORANGE[i] - c) * t)).join(', ')})`;
}
JS

cp "$APP_DIR/tools/export_anatomy.mjs" "$TMP/export_anatomy.mjs"
cd "$TMP" && "$JSC" -m export_anatomy.mjs
mkdir -p "$APP_DIR/../docs"
mv "$TMP/anatomy.svg" "$TMP/anatomy-edit.svg" "$APP_DIR/../docs/"
echo "сохранено: docs/anatomy.svg и docs/anatomy-edit.svg" 
