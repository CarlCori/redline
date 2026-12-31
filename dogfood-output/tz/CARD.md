# CARD — карта REDLINE и инварианты (память модели; обновлять 1 раз в спринт)

Читай, только когда не помнишь, «где что лежит». Подробности — в коде; тут только ориентиры.

## Клиент (`src/`, three.js, сборка `npx vite build`)

| файл | что внутри / ключевые имена |
|---|---|
| `main.js` (654) | точка входа и цикл: `window.__dbg.frames/input/net` (`?debug=1`), связка session/achievements/net/UI |
| `world.js` (1490) | `World`, `setSeed/mapSeed/getSeed` — генерация города, зиплайны, чекпоинты |
| `player.js` (1109) | `Player`, `CFG` — физика/состояния бегуна |
| `obby.js` (412) | `OBBY`, `OBBY2`, `buildObby`, `makePortal`, `buildObbyWorld` |
| `session.js` (273) | `Session`, `MEDALS/MEDAL_NAMES`, `targetMedal`, `goalText/targetText`, `BEACON_TOTAL` |
| `protocol.js` (72) | **общий контракт сети**: `VERSION=1`, `MAX_PLAYERS=30`, `SEND_HZ=15`, `BROADCAST_HZ=10`, `MAX_SPEED=16`, `MAX_ZIP_SPEED=80`, `MIN_RUN_MS=8000`, `CPS_NEED`, `ACH_IDS`, `isAchId`, `daySeed` (UTC+3, 00:00 МСК), `roomKey`, `packState/encode/decode`, `saneState/clampSpeed/saneRun/sortRecords` |
| `net.js` (304) | `Net`, `wsUrl/wsUrlLocal`, клиент ws `/redline/ws` + API `/redline/api/*` |
| `achievements.js` (243) | `ACH_IDS`, `ACH_META`, `class Achievements` (localStorage, `onUnlock`) |
| `challenges.js` (187) | `CHALLENGES`, `CHALLENGE_TOTAL`, `GAP_MS`, `STREAK_KEY`, `ESCAPE_PLAT_Y` |
| `ghost.js` (67) | `GHOST_KEY/GHOST_HZ/GHOST_MAX`, `ghostFor`, `class Ghost` |
| `day.js` (53) | `nextDayStart/msToNextDay/fmtLeft/fmtMs/deltaToLeader/leaderOf/dayBlockLines` |
| `opts.js` (50) | `OPTS_KEY/OPTS_DEFAULT/loadOpts/saveOpts/optsFromUrl` (`?tod=night`, `?debug=1`…) |
| `ui.js` (448) | HUD и оверлеи: `STATE_NAMES`, `createUI`, `finishText/finishTitle/splitText/roomLabel/recHref/myRunsText` |
| прочие | `minimap.js`, `nav.js`, `limbs.js`, `avatar.js`, `audio.js`, `scene.js`, `mapdata.js` |
| `index.html` (17.8k) | вся вёрстка и стили; `records.html` — таблица рекордов |

## Сервер (`server/relay.mjs`, 405 стр.)

- Один http-сервер (`startRelay`, порт 8790): ws `/redline/ws` + API `/redline/api/{records,health,…}`. Запускается и как сервис `redline-relay`, и из тестов (блок 38 `test/smoke.mjs`).
- SQLite: `players`, `sessions`, `runs` (колонка `pid`), `beacons`, `achievements`, `duels`, `duel_stats`, `ghosts` (room, pid, name, ms, pts, at).
- Порядок миграций: `CREATE TABLE` → `ALTER TABLE runs ADD COLUMN pid` → только потом индексы.

## Тесты (`node test/*.mjs`, без внешних зависимостей)

- `smoke.mjs` (1852 стр.) — главный; `challenges.mjs`, `fuzz.mjs <N>` (ждём 0 FAIL), `mutate.mjs` (мутанты).

## Инварианты (не ломать)

- Один спринт = один коммит: `sprint S<k>: <тема>`.
- `protocol.js` — единственный источник сетевых констант и валидаторов и для клиента, и для сервера. `VERSION=1` не менять; старые поля не ломать, только добавлять.
- `ACH_IDS` сейчас в ДВУХ местах: `protocol.js` (валидация сети, `isAchId`) и `achievements.js` (UI, `ACH_META`) — списки совпадают (30 id). Новая ачивка = правка ОБОИХ + тест (потом свести к одному месту).
- Новые ключи `localStorage` добавлять в «Сброс» (`#optReset` в `ui.js`). Уже есть `redline.beacons`, `redline.streak` и др. — в тестах `localStorage` подменяемый объект.
- WS `maxPayload` = 4096 байт: большие сообщения (траектория призрака) не пройдут, пока лимит не поднят.
- HUD не перекрывать: `#nav #cpHint #stats #energyWrap #split #chal #minimap #beacon #toast #timer`. Свободно: под `#stats`, под `#timer`, модалки в `#overlay`.
- Сервер не знает геометрии мира: мир на клиенте по seed; клиент присылает точки/траектории, сервер проверяет диапазоны и длину.
- Внешние зависимости не добавлять (в `package.json`: three, vite, ws, playwright).
