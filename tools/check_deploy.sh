#!/bin/sh
# Проверка задеплоенного статического сайта: файлы отдаются файлами, адреса роутера —
# точкой входа. Ровно те две вещи, которые ломаются на CDN после деплоя.
#
#   ./tools/check_deploy.sh https://fitaura.onrender.com
#   ./tools/check_deploy.sh http://127.0.0.1:8765          # локальный serve.sh
#
# Коды: 0 — всё в порядке, 1 — есть провалы.
set -u

BASE=${1:-}
[ -n "$BASE" ] || {
  echo "укажите адрес: ./tools/check_deploy.sh https://fitaura.onrender.com" >&2
  exit 2
}
BASE=${BASE%/}
FAILS=0

# check <путь> <ожидаемый код> <ожидаемый тип> [пояснение]
check() {
  path=$1 want_code=$2 want_type=$3 note=${4:-}
  line=$(curl -s -o /dev/null -m 20 -w '%{http_code} %{content_type}' "$BASE$path" 2>/dev/null) \
    || line="000 "
  code=${line%% *}
  type=${line#* }
  case "$type" in *"$want_type"*) type_ok=1 ;; *) type_ok=0 ;; esac
  if [ "$code" = "$want_code" ] && [ "$type_ok" = 1 ]; then
    printf '  ok    %-34s %s %s\n' "$path" "$code" "$type"
  else
    printf '  ФЕЙЛ  %-34s %s %s (ждали %s %s)\n' "$path" "$code" "$type" "$want_code" "$want_type"
    [ -n "$note" ] && printf '        %s\n' "$note"
    FAILS=$((FAILS + 1))
  fi
}

# содержимое адреса должно быть точкой входа, а не 404-страницей CDN
check_body() {
  path=$1
  body=$(curl -s -m 20 "$BASE$path" 2>/dev/null)
  if printf '%s' "$body" | grep -q '<div id="app">'; then
    printf '  ok    %-34s отдаётся точка входа\n' "$path"
  else
    printf '  ФЕЙЛ  %-34s нет <div id="app"> — адрес не переписан на index.html\n' "$path"
    FAILS=$((FAILS + 1))
  fi
}

echo "проверяю $BASE:"
check "/" 200 "text/html"
check "/index.html" 200 "text/html"
check "/main.js" 200 "javascript" "если тут text/html — перезапись /* глушит файлы"
check "/router.js" 200 "javascript"
check "/figures.json" 200 "json" "если тут text/html — фигуры не загрузятся"
check "/exercises-catalog.js" 200 "javascript"
check "/voice/tiny-voca-worker.js" 200 "javascript"
check "/workouts" 200 "text/html" "нужно правило rewrite /* → /index.html"
check "/init/loading" 200 "text/html" "нужно правило rewrite /* → /index.html"
check "/exercise?training=morning&item=0" 200 "text/html"

echo "проверяю, что глубокие адреса отдают приложение:"
for path in /workouts /init/loading "/exercise?training=morning&item=0"; do
  check_body "$path"
done

echo "заголовки:"
for header in "cache-control" "x-content-type-options"; do
  value=$(curl -s -o /dev/null -m 20 -D - "$BASE/main.js" 2>/dev/null \
    | tr -d '\r' | awk -v h="$header" 'BEGIN{IGNORECASE=1} tolower($1) == h":" {sub(/^[^:]*: */, ""); print; exit}')
  if [ -n "$value" ]; then
    printf '  ok    %-34s %s\n' "$header" "$value"
  else
    printf '  ФЕЙЛ  %-34s заголовка нет (в Render: Settings → Headers)\n' "$header"
    FAILS=$((FAILS + 1))
  fi
done

echo
if [ "$FAILS" -eq 0 ]; then
  echo "деплой в порядке: файлы — файлами, адреса — приложением"
  exit 0
fi
echo "провалов: $FAILS"
exit 1
