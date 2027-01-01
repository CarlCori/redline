# S14 — PWA, статистика API, гигиена

Цель: сделать игру «устанавливаемой», убрать мелочи, которые бросаются в глаза (favicon 404, нет меты для
ссылки), и дать Виктору простой API со статистикой по `runs` (чтобы решать, что улучшать, по цифрам).

Спринт последний; ничего в геймплее не меняет.

## Часть 1. PWA (установка + офлайн)

1. `public/manifest.webmanifest` (Vite копирует `public/` в `dist/`), в `index.html` — `<link rel="manifest" href="./manifest.webmanifest">`:
   `name: "REDLINE — городской паркур"`, `short_name: "REDLINE"`, `start_url: "./"`, `scope: "./"`,
   `display: "standalone"`, `background_color: "#0d1322"`, `theme_color: "#0d1322"`, `icons` — 192 и 512
   (SVG-иконка `public/icon.svg` — простая: красно-белый бегун/полоса; допустимо `"type": "image/svg+xml"`),
   описание `description`.
2. Favicon: в `index.html` — `<link rel="icon" href="./icon.svg" type="image/svg+xml">` (сейчас браузер просит
   `/favicon.ico` из корня и получает 404 — см. access.log).
3. `public/sw.js` — service worker (scope — каталог игры; используй только относительные пути, т.к. `base: './'`):
   - `install`: `self.skipWaiting()` (без прекеша всего подряд);
   - `activate`: `clients.claim()`, удалить старые кэши (имя кэша с версией);
   - `fetch`: только GET и только свой origin и только «свои» пути (`./`, `./assets/*`, `./records.html`,
     `./manifest.webmanifest`, `./icon.svg`); **никогда** не кэшировать `./ws`, `./api/*` (API и вебсокет — всегда сеть);
     - `./assets/*` (хэшированные файлы) — cache-first (после первого скачивания);
     - навигационные запросы (`./`, `./index.html`) — network-first, при ошибке сети — из кэша; ответ сети
       кладём в кэш;
     - остальное — network-first c фолбэком из кэша.
   - Никаких `importScripts`, ничего лишнего — ~60–80 строк.
4. Регистрация: в `main.js` — `if ('serviceWorker' in navigator && import.meta.env.PROD) navigator.serviceWorker.register('./sw.js')`
   (в dev не регистрировать, иначе кэш будет мешать разработке; в тестах не вызывать).
5. Обновление: при появлении нового sw (событие `updatefound`/`statechange`) — не перезагружать автоматически,
   достаточно тоста `Обновление игры — перезагрузите страницу (Ctrl+F5)` 1 раз за сессию.
6. Офлайн-проверка: выключить сеть после первой загрузки — страница открывается из кэша; онлайн молча
   `off` (как сейчас при недоступном ws); **не** ломать `?mp=0`.

## Часть 2. OG-мета для ссылки

В `index.html` (`<head>`): `og:title`, `og:description` (1 строка по-русски), `og:type=website`, `og:url`
(домен/redline/), `twitter:card=summary`. `og:image` — если легко сделать `public/og.png` (можно нарисовать
1200×630 в canvas/node или пропустить — тогда без image). Никаких внешних CDN.

## Часть 3. API статистики (для Виктора)

В `server/relay.mjs`, рядом с `/redline/api/records`:
- `GET /redline/api/stats` → JSON:
  ```json
  { "ok": true, "runs": <всего>, "players": <сколько pid с забегами>,
    "last24": <сколько забегов за 24 ч>,
    "routes": [ { "route": "course", "n": 12, "best": 26100, "avg": 33210, "worst": 48000 }, … ] }
  ```
  (время — мс; только по валидным `runs`, сортировка по `route`). Опционально `?since=<ms>` — фильтр по
  `created_at >= since`.
- Реализовано обычными запросами к `DatabaseSync` (`COUNT`, `MIN`, `AVG`, `MAX` c `GROUP BY route`), без новых
  таблиц. Ответ — те же заголовки, что у других API (`Cache-Control: no-store`, CORS).
- В `records.html` (страница рекордов) — можно не показывать; достаточно API.

## Часть 4. Гигиена

- **Версия**: в `main.js` — `window.__ver = __VER__` (Vite `define: { __VER__: JSON.stringify(pkg.version) }` в
  `vite.config.js`), и маленькая строка `v0.x` внизу оверлея. `package.json` — поднять версию на это время
  (`0.2.0` или по своей схеме) — 1 строка, без фанатизма.
- **Ошибки клиента**: `window.addEventListener('error', …)` — `console.error` с сообщением (не тост, чтобы не
  пугать игрока); не отправлять на сервер (нет эндпоинта — и не надо).
- **`#optReset`**: убедиться, что сброс чистит все новые ключи из S6–S13 (`redline.ach`, `redline.ach.counters`,
  `redline.day`, `redline.style`, `redline.cos`, `redline.tutorial`, …) — составь список по `grep localStorage src/`.
- **Чек-лист браузеров** (в отчёт, проверка руками Виктора): Chrome (macOS/Windows), Firefox, Safari (macOS):
  pointer lock, WebGL, звук после первого клика, PWA-установка (Chrome). Найденные отличия — в отчёт, не
  чинить «вслепую».
- **README/AGENTS**: дописать 3–5 строк: как ставится PWA, что за API `/redline/api/stats`, что новые ТЗ
  лежат в `tz/`, а выполненные — в `tz/completed/`.

## Тесты (`test/smoke.mjs`, блок «S14: PWA и гигиена»)

1. `manifest.webmanifest` — валидный JSON (прочитать файл в тесте), поля name/start_url/display/icons есть.
2. `sw.js` — файл существует и содержит строку с `fetch`; в `index.html` есть `rel="manifest"` и `rel="icon"`.
3. `vite.config.js` define — опционально (проверить, что сборка проходит и `window.__ver` определяется в
   собранном бандле — grep по `dist/assets/index-*.js` строки версии).
4. Релей: `/redline/api/stats` возвращает `ok:true`, `runs` — число ≥ 0, `routes` — массив; после записи забега
   в смоуке счётчик `runs` увеличился и `routes` содержит `course`.
5. `#optReset`-список: существует функция/список ключей, все перечисленные `redline.*` ключи туда входят
   (достаточно проверить массив из `ui.js`/модуля).
6. Регресс: smoke (все прежние) + `fuzz 5` — 0 FAIL.

## Ручная проверка

1. `npm run build && npm run preview` (или прод): Chrome → DevTools → Application → Manifest ок; в адресной
   строке появилась «установить»; установить → открывается отдельным окном и запускает игру.
2. Выключить сеть → обновить вкладку → игра открылась (из кэша), рекорды/онлайн недоступны, но не падает.
3. Открыть `https://…/redline/` в Telegram/WhatsApp (или просто посмотреть `<meta property=og:…>` в исходнике) —
   превью-заголовок и описание.
4. `curl http://127.0.0.1:8790/redline/api/stats` на сервере (или через nginx) — JSON со статистикой; после
   своих забегов `runs` растёт.
5. Safari: запустить, поиграть 30 с — нет ошибок в консоли; PWA — не обязательно.

## Подводные камни

- SW нельзя регистрировать в dev-режиме и нельзя кэшировать API/ws (`/redline/api/*`, `/redline/ws`) — иначе
  «рекорды не обновляются» и «онлайн пропал» навсегда до ручной чистки кэша.
- При `base: './'` пути в манифесте/SW должны быть относительными (`./assets/...`), не `/redline/...` — иначе на
  подпапке сломается.
- Не кэшировать `index.html` по-другому принципу, чем network-first — иначе обновление игры не доедет.
- `__VER__` без define в dev сломает `main.js` — определи значение и в `vite.config.js` (и в тестах не импортировать
  `main.js`).
- Ничего не ломать в существующих тестах/фаззинге.

## Коммит

`sprint S14: PWA, статистика, гигиена` — один коммит.
