#!/bin/sh
# Смоук-тест веб-клиента в настоящем браузере.
#
# Проверяет то, чего не видят тесты логики: загрузку CDN и importmap, флаги сборки
# Vue, монтаж приложения и отрисовку экранов. Именно так ловится ошибка вида
#   Uncaught ReferenceError: __VUE_PROD_DEVTOOLS__ is not defined
# — она возникала на app.use(router) и оставляла пустую страницу.
#
#   ./tests/test_web.sh            # порт по умолчанию 8791 (свой сервер со своей базой)
#   FITAURA_TEST_PORT=9000 ./tests/test_web.sh
#
# Нужен Chrome (или Chromium). Если браузера нет — тест пропускается, а не падает.

# Тесты отключены по умолчанию: см. README.md, раздел «Тесты отключены».
if [ "${FITAURA_TESTS:-}" != "1" ]; then
  echo "тесты отключены — запустите с FITAURA_TESTS=1 (см. README.md)"
  exit 0
fi

set -e
APP_DIR=$(cd "$(dirname "$0")/.." && pwd)
PORT=${FITAURA_TEST_PORT:-8791}

CHROME=""
for candidate in \
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
  "$(command -v google-chrome 2>/dev/null || true)" \
  "$(command -v chromium 2>/dev/null || true)" \
  "$(command -v chromium-browser 2>/dev/null || true)"
do
  if [ -n "$candidate" ] && [ -x "$candidate" ]; then
    CHROME="$candidate"
    break
  fi
done

if [ -z "$CHROME" ]; then
  echo "Chrome не найден — смоук-тест веб-клиента пропущен"
  exit 0
fi

SERVER_PID=""
PROFILE=$(mktemp -d)
LOG=$(mktemp)
DOM=/tmp/fitaura-webtest-dom.html
SERVER_LOG=$(mktemp)
TEST_DB=$(mktemp -u).db

cleanup() {
  if [ -n "$SERVER_PID" ]; then
    # wait после kill гасит служебное «Terminated» в выводе
    kill "$SERVER_PID" 2>/dev/null || true
    wait "$SERVER_PID" 2>/dev/null || true
  fi
  rm -rf "$PROFILE" "$LOG" "$DOM" "$SERVER_LOG" "$TEST_DB" "$TEST_DB-wal" "$TEST_DB-shm"
}
trap cleanup EXIT

started=0
if ! curl -sf "http://127.0.0.1:$PORT/api/health" >/dev/null 2>&1; then
  echo "поднимаю сервер на порту $PORT (это ~5 секунд на загрузку модели)…"
  # со своей временной базой: проверяем и сохранение повторов через API
  ( cd "$APP_DIR" && exec ./.venv/bin/python server.py --port "$PORT" --db "$TEST_DB" ) \
    >"$SERVER_LOG" 2>&1 &
  SERVER_PID=$!
  started=1
  i=0
  while [ "$i" -lt 80 ]; do
    if curl -sf "http://127.0.0.1:$PORT/api/health" >/dev/null 2>&1; then
      break
    fi
    sleep 0.5
    i=$((i + 1))
  done
fi

if ! curl -sf "http://127.0.0.1:$PORT/api/health" >/dev/null 2>&1; then
  echo "сервер не поднялся:"
  sed -n '1,20p' "$SERVER_LOG" 2>/dev/null || true
  exit 1
fi
[ "$started" -eq 1 ] && echo "сервер готов"

FAILS=0

# check <адрес> <кусок текста> [ещё куски…]
check() {
  route=$1
  shift
  "$CHROME" --headless=new --no-sandbox --disable-gpu --hide-scrollbars \
    --user-data-dir="$PROFILE" --virtual-time-budget=15000 \
    --enable-logging=stderr --v=0 --dump-dom "http://127.0.0.1:$PORT$route" \
    >"$DOM" 2>"$LOG" || true

  failed=0
  for word in "$@"; do
    if ! grep -qF -- "$word" "$DOM"; then
      echo "  ФЕЙЛ  $route — в отрисованной странице нет «$word»"
      failed=1
    fi
  done
  if grep -qE ":CONSOLE.*(Uncaught|TypeError|ReferenceError|SyntaxError|Unhandled)" "$LOG"; then
    echo "  ФЕЙЛ  $route — ошибка в консоли браузера:"
    grep -E ":CONSOLE" "$LOG" | head -3 | sed 's/^/          /'
    failed=1
  fi

  if [ "$failed" -eq 0 ]; then
    echo "  ok    $route"
  else
    FAILS=$((FAILS + 1))
  fi
}

# check_absent <адрес> <чего быть не должно> […]
check_absent() {
  route=$1
  shift
  "$CHROME" --headless=new --no-sandbox --disable-gpu --hide-scrollbars \
    --user-data-dir="$PROFILE" --virtual-time-budget=15000 \
    --enable-logging=stderr --v=0 --dump-dom "http://127.0.0.1:$PORT$route" \
    >"$DOM" 2>"$LOG" || true

  failed=0
  for word in "$@"; do
    if grep -qF -- "$word" "$DOM"; then
      echo "  ФЕЙЛ  $route — на странице всё ещё есть «$word»"
      failed=1
    fi
  done
  if grep -qE ":CONSOLE.*(Uncaught|TypeError|ReferenceError|SyntaxError|Unhandled)" "$LOG"; then
    echo "  ФЕЙЛ  $route — ошибка в консоли браузера:"
    grep -E ":CONSOLE" "$LOG" | head -3 | sed 's/^/          /'
    failed=1
  fi

  if [ "$failed" -eq 0 ]; then
    echo "  ok    $route (без удалённых настроек)"
  else
    FAILS=$((FAILS + 1))
  fi
}

# Речь сервера: WAV с системным голосом и кэш на второй запрос (только macOS с say)
if command -v say >/dev/null 2>&1; then
  SPEECH_TMP=$(mktemp)
  CODE=$(curl -s -o "$SPEECH_TMP" -w "%{http_code}" \
    "http://127.0.0.1:$PORT/api/speech?text=%D0%9F%D1%80%D0%BE%D0%B2%D0%B5%D1%80%D0%BA%D0%B0")
  MAGIC=$(head -c 4 "$SPEECH_TMP" | tr -d '\0')
  SIZE=$(wc -c < "$SPEECH_TMP" | tr -d ' ')
  if [ "$CODE" = "200" ] && [ "$MAGIC" = "RIFF" ] && [ "$SIZE" -gt 1000 ]; then
    echo "  ok    /api/speech отдаёт WAV ($SIZE байт)"
  else
    echo "  ФЕЙЛ  /api/speech: код $CODE, начало «$MAGIC», байт $SIZE"
    FAILS=$((FAILS + 1))
  fi
  CACHED=$(curl -s -o /dev/null -w "%{time_total}" \
    "http://127.0.0.1:$PORT/api/speech?text=%D0%9F%D1%80%D0%BE%D0%B2%D0%B5%D1%80%D0%BA%D0%B0")
  rm -f "$SPEECH_TMP"
else
  CACHED=0
fi

echo "проверяю экраны:"
# знакомство с камерой: четыре шага своими адресами, потом список тренировок
check "/init/loading" "Запускаем распознавание"
check "/init/point" "Вытяните руку в центр экрана"
check "/init/circle" "Обведите точки"
check "/init/select" "Нажмите кнопку"
# тренировки: сначала плитки категорий, из каждой — её список
check "/workouts" "Тренировки" "Зарядка" "Спокойные" "Силовые" "Интенсивные" "Моно"
check "/workouts/chill" "Спокойные" "Назад" "Корпус и осанка" "мин"
check "/workouts/warmup" "Зарядка" "Назад" "Утренняя зарядка" "мин"
check "/workouts/strength" "Силовые" "Назад" "Ноги и ягодицы" "Отжимания лесенкой"
# настройки: адрес сервера и токен, по умолчанию пусто — локальный режим
check "/settings" "Настройки" "Адрес сервера" "Токен доступа" "сохранять повторы на сервере" "Проверить звук" "История в браузере" "Назад"
# страницы программы больше нет: выбор тренировки сразу открывает упражнение,
# а её план с иконками и перерывами стоит справа
check "/exercise?training=morning&item=0" "Приседания" "перерыв" "Начать" "× 12"
# программа с раундами и перерывами: заголовки «Раунд 1…3» и строки перерывов
check "/exercise?training=echo&item=0" "Раунд 1" "Раунд 2" "Раунд 3" "перерыв" "Начать"
check "/exercise" "камера запускается" "Приседания"
# экран упражнения внутри тренировки: справа список упражнений с прогрессом
check "/exercise?training=morning&item=0" "Приседания" "Планка" "Сбросить тренировку" "Начать"
# повтор открывается прямо по адресу: uuid упражнения и номер повтора в query
UUID=$(curl -s "http://127.0.0.1:$PORT/api/exercises" \
  | "$APP_DIR/.venv/bin/python" -c 'import json,sys; print(json.load(sys.stdin)["exercises"][0]["uuid"])')
check "/exercise?training=morning&item=0&replay=$UUID&rep=2" "повтор 2" "Закрыть"

# удалённых настроек на экранах быть не должно.
# «фронтально» и «звук» в проверку не берём: они законно остались как справка —
# ракурс упражнения в списке и строка состояния звука в панели.
check_absent "/exercise" "Сброс счёта" "зеркало" "распознавание" "метрики" "Подход" "Профиль" "vue 3 · pinia" ">fitaura</h1>"
check_absent "/" "упражнений:" "перерывов:" "Тренировки лежат в" "Выберите тренировку"

# сохранение повторов: POST кладёт запись, GET возвращает её же
REPLAY_CODE=$(curl -s -o "$DOM" -w "%{http_code}" -X POST "http://127.0.0.1:$PORT/api/replay" \
  -H 'Content-Type: application/json' \
  -d '{"exercise_id":"31298eaf-3e52-53a4-af70-c695b2f87f87","training_id":"smoke-1","rep":1,"duration_ms":200,"aspect":1.3333,"frames":[{"t":0,"step":0,"holding":true,"alignment":90,"target":null,"points":[0.5]}]}')
if [ "$REPLAY_CODE" = "200" ]; then
  BACK=$(curl -s "http://127.0.0.1:$PORT/api/replay?exercise_id=31298eaf-3e52-53a4-af70-c695b2f87f87&training_id=smoke-1&rep=1")
  case "$BACK" in
    *'"rep": 1'*|*'"rep":1'*) echo "  ok    /api/replay (сохранил и прочитал)" ;;
    *) echo "  ФЕЙЛ  /api/replay — запись не читается: $BACK"; FAILS=$((FAILS + 1)) ;;
  esac
else
  echo "  ФЕЙЛ  /api/replay — POST вернул $REPLAY_CODE"
  FAILS=$((FAILS + 1))
fi

# клиент живёт в корне: главная сразу отдаёт приложение, а старый /vue/ уводит на корень
root_code=$(curl -s -o /dev/null -w "%{http_code}" "http://127.0.0.1:$PORT/")
root_type=$(curl -s -o /dev/null -w "%{content_type}" "http://127.0.0.1:$PORT/")
deep_code=$(curl -s -o /dev/null -w "%{http_code}" "http://127.0.0.1:$PORT/workouts/chill")
old_code=$(curl -s -o /dev/null -w "%{http_code}" "http://127.0.0.1:$PORT/vue/workouts")
old_to=$(curl -s -o /dev/null -w "%{redirect_url}" "http://127.0.0.1:$PORT/vue/workouts")
if [ "$root_code" = "200" ] && [ "${root_type%%;*}" = "text/html" ] \
   && [ "$deep_code" = "200" ] \
   && [ "$old_code" = "301" ] && [ "$old_to" = "http://127.0.0.1:$PORT/workouts" ]; then
  echo "  ok    / и /workouts/chill отдают приложение, /vue/… уводит на корень"
else
  echo "  ФЕЙЛ  корень: / $root_code $root_type, /workouts/chill $deep_code,"
  echo "        /vue/workouts $old_code → $old_to"
  FAILS=$((FAILS + 1))
fi

# типографика: заголовки от 48 px, текст от 36 px, навигация влезает в окно
echo "проверяю типографику:"
if python3 "$APP_DIR/tests/test_type.py" --url "http://127.0.0.1:$PORT" --chrome "$CHROME"; then
  :
else
  FAILS=$((FAILS + 1))
fi

# меню «...» у тренировки: забыть, начать заново, скачать JSON
echo "проверяю меню тренировки:"
if python3 "$APP_DIR/tests/test_menu.py" --url "http://127.0.0.1:$PORT" --chrome "$CHROME"; then
  :
else
  FAILS=$((FAILS + 1))
fi

# окно повтора: запись с сервера, скелет на холсте, пауза и перемотка
echo "проверяю окно повтора:"
if python3 "$APP_DIR/tests/test_replay.py" --url "http://127.0.0.1:$PORT" --chrome "$CHROME"; then
  :
else
  FAILS=$((FAILS + 1))
fi

# голос: название упражнения в начале, «Перерыв» на отдыхе, «Продолжаем. …» после
echo "проверяю голос (название упражнения и фразы отдыха):"
if python3 "$APP_DIR/tests/test_voice.py" --url "http://127.0.0.1:$PORT" --chrome "$CHROME"; then
  :
else
  FAILS=$((FAILS + 1))
fi

echo
if [ "$FAILS" -eq 0 ]; then
  echo "все экраны отрисовались, ошибок в консоли нет"
  exit 0
fi
echo "провалено проверок: $FAILS"
exit 1
