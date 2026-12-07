# Деплой на Render.com

fitaura — статический сайт: сборки нет, серверных маршрутов нет, состояние живёт в браузере.
Поэтому Render копирует папку `client/` на свой CDN как есть и всё.

```
репозиторий → Static Site → publish: client/ → rewrite /* → /index.html
```

## Что нужно от Render

| поле | значение |
|---|---|
| тип сервиса | **Static Site** (`runtime: static`) |
| ветка | `main` |
| Build Command | **пусто** — собирать нечего |
| Publish Directory | `client` |
| Redirects/Rewrites | `/*` → `/index.html`, тип **Rewrite** (не Redirect) |
| Headers | `Cache-Control: no-cache, must-revalidate` (и пара защитных, см. `render.yaml`) |

Всё это уже описано в [`render.yaml`](../render.yaml) в корне репозитория, так что порядок
такой:

1. Запушить репозиторий на GitHub (сейчас `origin` = `github.com/kushedow/fitaura`).
2. Render Dashboard → **New → Blueprint** → выбрать репозиторий → **Apply**.
3. Render создаст сервис `fitaura` и будет пересобирать его на каждый коммит в `main`
   (`autoDeployTrigger: commit`).

Без Blueprint — то же руками: **New → Static Site** → подключить репозиторий → Build Command
оставить пустым → Publish Directory `client` → после создания зайти в
**Settings → Redirects/Rewrites** и добавить правило `/*` → `/index.html` (Rewrite), затем
**Settings → Headers** и добавить `Cache-Control: no-cache, must-revalidate` на `/*`.

## Зачем перезапись `/*` → `/index.html`

Роутер работает на обычных адресах (history-режим): `/workouts`, `/init/loading`,
`/exercise?training=morning&item=0`. Файлов за этими путями нет, поэтому на «чистом» CDN они
дали бы 404 — проверено локально: без правила `/workouts` отвечает 404, с правилом 200.
Rewrite отдаёт `index.html`, дальше vue-router сам разбирает путь.

Файлы, которые реально существуют (`/main.js`, `/figures.json`, `/voice/tiny-voca-worker.js`),
Render отдаёт напрямую — перезапись их не подменяет. Это важно проверить после деплоя:
если `/main.js` вдруг придёт с типом `text/html`, правило настроено как безусловное и
приложение покажет белый экран.

## Чем этот деплой отличается от локального `serve.sh`

| | локально (`serve.sh`) | Render |
|---|---|---|
| `/api/…` | 404 в JSON: «у сервера нет API» | 200 `index.html` — перезапись ловит всё, и это нормально: клиент к `/api` не обращается |
| `/vue/…` | 301 на путь без префикса (старые закладки) | 200 `index.html`; адрес в браузере останется `/vue/…`, роутер уведёт на `/workouts` |
| кэш | `no-store` для html/js | `no-cache, must-revalidate` — CDN спрашивает оригинал |

Если нужны те же 301, в Render их добавляют отдельными правилами `redirect` **выше**
перезаписи (правила выполняются сверху вниз).

## Что нужно знать про сам клиент

**HTTPS обязателен.** `getUserMedia` работает только в защищённом контексте. Render даёт
HTTPS и на `*.onrender.com`, и на своём домене — поэтому камера заведётся. Проверять
приложение по `http://` с чужого IP бессмысленно: камеры там не будет.

**Внешние зависимости.** Сайт не автономен, ему нужны CDN — это видно по `client/`:

| домен | что тянет |
|---|---|
| `unpkg.com` | Vue 3.5 |
| `esm.sh` | Pinia, vue-router |
| `cdn.jsdelivr.net` | Tailwind 4 (стили в браузере), `@mediapipe/tasks-vision` |
| `storage.googleapis.com` | модель `pose_landmarker_lite.task` |
| `huggingface.co` | голосовая модель tiny-voca-ru (~35 МБ, кэшируется в Cache API) |

Без них приложение поднимется частично: без CDN JS — пустая страница, без модели
распознавания — нет счёта, без голосовой модели — тишина (интерфейс честно скажет, что голос
не загрузился). Полностью автономная версия — отдельная задача (вендоринг + WASM локально).

**Состояние — в браузере.** Журнал кадров и записи повторов лежат в IndexedDB, ключ —
origin. Данные с `localhost:8765` на прод не переезжают, и у каждого браузера своя история.
Почистил историю — пропало.

**Кэш голоса.** Модель кэшируется в Cache API `fitaura-voice-ru-5`: первый заход качает
~35 МБ, дальше берётся из кэша. После деплоя новой версии клиента кэш можно не трогать —
имена ассетов модели не меняются.

## Проверка после деплоя

Готовый скрипт — [`tools/check_deploy.sh`](../tools/check_deploy.sh):

```bash
./tools/check_deploy.sh https://fitaura.onrender.com
```

Он проверяет код и тип ответа у корня, ассетов и глубоких адресов, а также что глубокий
адрес отдаёт именно HTML приложения, а не 404. Вручную то же самое:

```bash
curl -sI  https://fitaura.onrender.com/              # 200, text/html
curl -sI  https://fitaura.onrender.com/main.js       # application/javascript, не text/html
curl -sI  https://fitaura.onrender.com/figures.json  # application/json
curl -s -o /dev/null -w '%{http_code}\n' https://fitaura.onrender.com/workouts   # 200
```

Дальше — глазами в браузере: `/` ведёт на знакомство с камерой, камера спрашивает
разрешение (значит HTTPS на месте), на `/workouts` шесть карточек в трёх разделах,
иконки упражнений нарисованы (значит `figures.json` пришёл как JSON).

## Тариф, домен, откат

- **Free** статического сайта хватает: 100 ГБ трафика в месяц, CDN, HTTPS, автодеплой.
  Сайт не «засыпает» — это статика, в отличие от web-сервисов.
- **Свой домен**: Settings → Custom Domains → добавить, Render выдаст TLS-сертификат сам.
  После смены домена IndexedDB будет уже на новом origin — история начнётся заново.
- **PR-превью** включены (`pullRequestPreviewsEnabled: true`): каждый pull request
  получает свой адрес — удобно смотреть правки вёрстки до мержа.
- **Откат**: Deploys → у любого прошлого деплоя **Rollback**. Полезно, если новая версия
  клиента сломала экран: файлы без хэшей, кэш отдаст старые только после revalidate,
  поэтому откат виден сразу.
