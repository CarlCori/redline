# S10 — Ночь и атмосфера (`?tod=night`)

## Что сделано
- `opts.tod`: `'day'`/`'night'` в `OPTS_DEFAULT`, `loadOpts` валидирует, `saveOpts` пишет; `optsFromUrl` — `?tod=night`/`?tod=day` приоритетнее сохранённого.
- `#optTod` (чекбокс «ночь») в `#optsBox`; при переключении сразу применяется.
- `todPalette(mode)` и `applyTod(rig, world, mode)` в `scene.js`: day — как раньше (0x8fb4d9, hemi 0.95, sun 1.15); night — фон/туман #0d1322, fog 160/1100, hemi 0.35 (#243255/#0f1218), луна #9db8ff 0.45, offset (-250,350,-180), emissiveMap=map + emissive 0x6a6a6a, звёзды видны.
- `world.facadeMats` собран (4 варианта), `applyTod` переключает emissiveMap/emissive.
- Звёзды: 300 точек, Points, fog:false, видны только ночью.
- Ачивка `night_run` («Ночной бегун»): ACH_IDS в protocol.js и реестр в achievements.js; unlock в `session.finish` по флагу `night` (`opts.tod === 'night'`).
- `index.html`: `#optTod` после `#optShadows`.
- `main.js`: `applyTod` при старте и в obby/world-switch; `night: opts.tod === 'night'` в finish-note.
- Тесты: блок S10 в `test/smoke.mjs` (todPalette day/night, optsFromUrl, loadOpts/saveOpts, applyTod на заглушке, night_run unlock/не-разблок в день, регресс day).

## Проверка
- `node test/smoke.mjs` — все тесты прошли (31 ачивка).
- `npx vite build` — OK; `node test/fuzz.mjs 5` — 0 ошибок.
- Ручная проверка: `?tod=night` — тёмное небо, луна, светящие окна, звёзды; переключение в настройках; перезагрузка сохраняет выбор; ночь в обби — работает.

## Инварианты
- Мир и коллайдеры не трогали — только материалы/сцена.
- `emissiveMap` сбрасывается в день (emissive 0, emissiveMap null).
- Звёзды `fog:false`, видимость только ночью.

## Следующий шаг
S11 (style) — в новой сессии.
