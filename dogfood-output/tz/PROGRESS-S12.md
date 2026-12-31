# S12 — onboarding: туториал и навигация

## Что сделано
- `src/tutorial.js` — чистая машина состояний: 4 шага (jump → slide → wall → zip), localStorage `redline.tutorial` ('done'/'skip'), `note()`, `skip()`, `finish()`, `reset()`.
- `src/aim.js` — `aimAt(pos, target)` (yaw/pitch), `shortestDelta`, `lerpYaw`.
- `src/input.js` — `KeyF` в GAME_KEYS.
- `src/player.js` — флаги `_jumped/_slid/_walled/_zipped` (set в `_jump()`, `_startSlide()`, `_enterWall()`, `_tryZip()`).
- `src/main.js` — tutorial block (free-mode only), skip-button listener, KeyF aim-at-next-checkpoint (lerpYaw 0.35, pitch clamp ±1.55).
- `src/ui.js` — `showTutorial/hideTutorial/updateTutorial`, `updateHud({dt, paused, style, tutorial})`.
- `index.html` — `#tut` + CSS, `.routes` line, `F` line in keysBox.
- `src/achievements.js` — `tutorial_done` ('Первые шаги'), case 'tutorial'.
- `test/smoke.mjs` — S12 тесты (state machine, aimAt, finish→done).

## Результаты
- `node test/smoke.mjs` — все тесты проходят.
- git commit 70b2e26.

## Ограничения
- Туториал только в свободной игре (не в забеге/при pause).
- F — только свободная игра (aim на следующий чекпоинт).
