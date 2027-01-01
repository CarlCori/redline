# AGENTS.md — redline (Three.js parkour game)

Local model: Neutrino-2 (`fermion serve`, context 131 072; freehand compacts at 100 000 tokens; tool output above 10 000 chars is cut in the middle). Keep context small.

## Rules

- Do not print file contents, diffs of whole files, or long build logs; use `tail -5` / `head -5`.
- Make edits with small commands (under ~4 KB per bash call). For big files, patch with `python3 - <<'EOF'` in several short calls or append in pieces; never rewrite a whole file in one heredoc.
- One tool call per message when possible; put the reasoning summary in `content`, not in the command.
- After edits: `npx vite build 2>&1 | tail -5` and `node test/smoke.mjs 2>&1 | tail -20`.
- `test/smoke.mjs` ends with its summary line and `process.exit(failures === 0 ? 0 : 1)` — literally the LAST
  lines of the file, after ALL test blocks. An early exit silently skips everything below it (S10/S11 blocks
  sat after the old exit and never ran). `node test/smoke.mjs` must exit non-zero on failures.
- Do not re-read files you already know; trust `src/` layout: main.js, input.js, player.js, world.js, test/smoke.mjs.

## Не буксовать (важно, 29.12)

- **ТЗ (`dogfood-output/tz/*.md`) и уже прочитанные файлы НЕ перечитывать.** Всё нужное лежит в сводке
  компакции (Done / Key Decisions / Critical Context). Открывай файл, только когда прямо сейчас его правишь.
- Каждый спринт веди файлом `dogfood-output/tz/PROGRESS-<sprint>.md`: 8–12 шагов с именами файлов и функций,
  отмечай `[x]` после проверенного шага. Это единственная память, которая переживает компакцию.
- Если с начала спринта не было ни одной правки кода — следующее действие ОБЯЗАНО быть правкой
  (не grep/sed/cat). Сначала правка, потом чтение нужного куска.
- Одну и ту же команду/чтение не повторять дважды: на второй попытке меняй подход, на третьей — пиши,
  что застрял, и пробуй другое.
- **Ответ без вызова инструмента = конец хода, сессия встаёт на промпт.** Решил «сейчас сделаю» —
  вызывай инструмент в ЭТОМ ЖЕ ответе. Частый сбой (01.01, дважды): модель пишет разбор на 2–3 тыс.
  токенов и фразу «I'll do that now», но без tool-call → freehand считает ход завершённым, владельцу
  приходится писать «Продолжай». Длинный текстовый отчёт/объяснение — только в конце спринта (или когда
  владелец прямо спрашивает, а не просит делать).
- Числа/списки из ТЗ — брать из одного места: реестр ачивок — `CARD.md` и `DECISIONS.md`
  (30 id: 26 из `s6-achievements.md` + 4 дуэльных из `s7-duels.md`), цифра «28» в `tz/README.md` — устаревшая ошибка.

## Память и контекст (31.12)

- **После компакции первым делом** — `dogfood-output/tz/PROGRESS-*.md` (свой спринт) и `DECISIONS.md`:
  это точный снимок состояния; сводка компакции его лишь дополняет.
- Веди `PROGRESS-<sprint>.md` (переписывай, ≤ 50 строк: Сделано / Сломано / Следующие 3 шага с файлами:строками).
  Обновляй каждые 10–15 вызовов, перед концом спринта — обязательно. Решения — одной строкой в
  `DECISIONS.md` (`- **дата** · что · почему · где`), не удалять. Карта репо и инварианты — `CARD.md`
  (читать, только когда не помнишь, где что лежит).
- Чтение — кусками ≤ 80 строк (`sed -n 'A,Bp'`, `grep -n … | head`), без `cat` больших файлов:
  вывод инструмента длиннее 10 000 символов режется посередине и хвост теряется.
- Память о прошлых сессиях: `mem '<запрос>'` (ищет по tz, заметкам и сводкам прошлых сессий).
  **Зови `mem` обязательно**, если не уверен, «как это уже решали» или «где это описано»: один вызов `mem`
  дешевле, чем перечитывать ТЗ или гадать (в S10–S12 модель не позвала `mem` ни разу — так не надо).
- Спринт заканчивается коммитом + обновлением PROGRESS/DECISIONS; **следующий спринт начинается в новой
  сессии** (см. `dogfood-output/tz/HANDOFF.md`). В конце спринта напиши одной строкой: «спринт S<N> закрыт;
  следующий — в новой сессии».

## Пуш и деплой (важно, 01.01)

- После коммита спринта **обязательно `git push origin main`**: CI (`npm test` + `npm run build`) и прод
  берут только из `origin/main`. S10–S12 пролежали локально 6 коммитов — CI молчал, прод отставал.
  Проверка: `git status -sb` → не должно быть `ahead`.
- Пуш не прошёл — написать об этом в отчёте; не оставлять коммиты «на потом».
- Деплой прода (фронт `dist/` → `/var/www/redline/`, релей `server/relay.mjs` + `src/protocol.js` →
  `~/redline-server/`, `sudo systemctl restart redline-relay`) — см. `README.md §Деплой` и `tz/HANDOFF.md`.

## Проверка в браузере (важно)
Headless-проверка «0 JS-исключений» не доказывает, что игра жива: замороженный цикл
кидает исключений ноль. После любых правок `src/main.js` сверять счётчик кадров —
`?debug=1` даёт `window.__dbg.frames` (он обязан расти) и `window.__dbg.input`,
`player`. Быстрый способ: CDP (`--remote-debugging-port=9222`, глобальный `WebSocket`
в Node): навигация → `__dbg.input.locked = true` → `dispatchEvent(new KeyboardEvent('keydown',{code:'KeyW'}))`
→ через секунду `player.pos` должен измениться. Регрессия зафиксирована тестом 35
в `test/smoke.mjs` (тело `function loop(...)` должно содержать `requestAnimationFrame(loop)`).

## Онлайн (релей)
`server/relay.mjs` запускается и как сервис (`redline-relay`, порт 8790), и прямо в тестах:
блок 38 в `test/smoke.mjs` поднимает его на случайном порту и гоняет два `Net`-клиента —
подключение, видимость друг друга, старт забега, запись рекорда, уход игрока. Правки
протокола (`src/protocol.js`) обязаны проходить через оба: клиент и сервер читают один файл.
Правки `src/main.js` — по-прежнему сверять `__dbg.frames`; онлайн-счётчик виден в HUD
и в `window.__dbg.net`.

## Профили и рекорды
Релей держит один http-сервер: WebSocket по `/redline/ws` и API по `/redline/api/`
(`records`, `health`). Профиль — строка `players` плюс сессия `sessions` (токен 30 дней),
забег пишется в `runs` с `pid`. В `openDb` сначала CREATE TABLE, потом миграция `ALTER TABLE runs
ADD COLUMN pid`, и только потом индексы — иначе `CREATE INDEX … ON runs(pid)` падает на старой базе.
Проверка: `node /tmp/dbq.mjs` на сервере считает строки, `curl /redline/api/health` — жив ли релей.

## PWA и API
- PWA: `public/manifest.webmanifest` + `public/sw.js` + `public/icon.svg`; SW регистрируется только в проде.
- API: `/redline/api/stats` — статистика по `runs` (runs/players/last24/routes); `/redline/api/records`, `/redline/api/health`.
- ТЗ в `dogfood-output/tz/*.md`, выполненные — в `dogfood-output/tz/completed/`.
