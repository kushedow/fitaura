#!/bin/sh
# fitaura — сервер клиента: обычный sh-скрипт, никакого Питона.
#
# Приложение целиком живёт в браузере: камеру и скелет считает MediaPipe (WebAssembly),
# метрики, счёт повторов, журнал и записи повторов — клиентские модули (`client/engine/`,
# `client/db.js`), подсказки озвучивает голосовая модель прямо на странице
# (`client/voice/`). Отдавать файлы и подсовывать точку входа для адресов роутера —
# вся работа сервера, поэтому он умещается в один скрипт без зависимостей: файлы отдаёт
# WEBrick из стандартной библиотеки Ruby, которую macOS ставит из коробки.
#
# Корень раздачи — папка `client/`: там index.html и все модули. Исходники каталога
# упражнений (`exercises/`), инструменты, тесты и документация по HTTP недоступны.
#
#   ./serve.sh                  # http://127.0.0.1:8765
#   ./serve.sh --port 9000
#   PORT=9000 ./serve.sh
#
# Маршрутов API нет вовсе: любой `/api/…` — честный 404 в JSON, чтобы клиент не принял
# страницу за ответ. Своих данных у сервера тоже нет: журнал кадров и записи повторов
# лежат в IndexedDB браузера.
set -e

ROOT=$(cd "$(dirname "$0")" && pwd)
PORT=${PORT:-8765}
HOST=${HOST:-127.0.0.1}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --port) PORT=$2; shift 2 ;;
    --host) HOST=$2; shift 2 ;;
    -h|--help)
      sed -n '2,20p' "$0" | sed 's/^# \{0,1\}//'
      exit 0 ;;
    *) echo "не понимаю «$1»; умею --port и --host" >&2; exit 2 ;;
  esac
done

RUBY=${RUBY:-$(command -v ruby 2>/dev/null || true)}
[ -n "$RUBY" ] || {
  echo "нет ruby — им отдаются файлы клиента. Поставьте ruby или раздайте папку" >&2
  echo "client/ любым статическим сервером: там index.html и все модули." >&2
  exit 1
}

exec "$RUBY" - "$ROOT" "$PORT" "$HOST" <<'RUBY'
# -*- coding: utf-8 -*-
# Статический сервер клиента на WEBrick (стандартная библиотека Ruby).
#
# Правила простые — ровно то, что нужно клиенту:
#   * `/api/…` — 404 в JSON: API у сервера нет;
#   * `/vue/…` — 301 на тот же адрес без префикса (старые закладки клиента);
#   * файл есть в client/ — отдаём его;
#   * адрес без расширения файла не нашёл — отдаём точку входа index.html,
#     и приложение само разбирается с путём (роутер живёт в history-режиме);
#   * адрес с расширением не нашёл — честный 404, иначе опечатка в имени модуля
#     вернула бы HTML вместо скрипта.
require 'webrick'

root, port, host = ARGV[0], Integer(ARGV[1]), ARGV[2]
site = File.join(root, 'client')
index = File.join(site, 'index.html')

MIME = WEBrick::HTTPUtils::DefaultMimeTypes.merge(
  'mjs' => 'text/javascript',
  'js' => 'text/javascript',
  'json' => 'application/json',
  'wasm' => 'application/wasm',
  'map' => 'application/json',
  'svg' => 'image/svg+xml',
  'woff2' => 'font/woff2'
)

def json(res, status, text)
  body = text.encode('UTF-8')
  res.status = status
  res['Content-Type'] = 'application/json; charset=utf-8'
  res['Cache-Control'] = 'no-store'
  res.body = body
end

def send_file(res, path, status = 200)
  ext = File.extname(path).delete('.').downcase
  res.status = status
  res['Content-Type'] = WEBrick::HTTPUtils.mime_type(path, MIME) || 'application/octet-stream'
  # клиент правится на ходу: без кэша, иначе браузер покажет старый модуль
  res['Cache-Control'] = 'no-store' if %w[html js mjs css].include?(ext)
  # те же защитные заголовки, что настроены в render.yaml: локальное поведение
  # не должно отличаться от задеплоенного
  res['X-Content-Type-Options'] = 'nosniff'
  res['Referrer-Policy'] = 'strict-origin-when-cross-origin'
  res['Permissions-Policy'] = 'camera=(self), microphone=()'
  res['Content-Length'] = File.size(path).to_s
  res.body = File.binread(path)
end

class QuietLog < WEBrick::Log
  def log(level, data); end
end

server = WEBrick::HTTPServer.new(
  BindAddress: host,
  Port: port,
  Logger: QuietLog.new($stderr, WEBrick::Log::WARN),
  AccessLog: [],
  DoNotReverseLookup: true
)

server.mount_proc('/') do |req, res|
  path = req.path
  if req.request_method != 'GET' && req.request_method != 'HEAD'
    json(res, 404, '{"error": "у сервера нет API"}')
    next
  end
  if path.start_with?('/api/')
    json(res, 404, '{"error": "у сервера нет API"}')
    next
  end

  # старые адреса /vue/… ведут на корень: клиент переехал, закладки — нет
  if path == '/vue' || path.start_with?('/vue/')
    target = path.sub(%r{\A/vue}, '')
    target = '/' if target.empty?
    query = req.query_string.to_s
    target += "?#{query}" unless query.empty?
    res.status = 301
    res['Location'] = target
    res['Content-Length'] = '0'
    res.body = ''
    next
  end

  rel = path.sub(%r{\A/}, '')
  if rel.empty?
    send_file(res, index)
    next
  end

  file = File.join(site, rel)
  if File.file?(file)
    send_file(res, file)
    next
  end

  # расширение есть — значит просили файл, и его правда нет
  if File.extname(rel) != ''
    res.status = 404
    res['Content-Type'] = 'text/plain; charset=utf-8'
    res.body = "нет такого файла: /#{rel}\n"
    next
  end

  send_file(res, index)
end

%w[INT TERM].each { |sig| trap(sig) { server.shutdown } }
warn "fitaura: http://#{host}:#{port}/"
begin
  server.start
rescue Errno::EADDRINUSE
  warn "порт #{port} занят: возьмите другой через --port"
  exit 1
end
RUBY
