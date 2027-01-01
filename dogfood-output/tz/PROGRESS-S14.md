# S14 — PWA, stats API, гигиена

## Что сделано
- package.json: версия 0.2.0; vite.config.js: define __VER__.
- public/icon.svg, public/manifest.webmanifest, public/sw.js (install/activate/fetch).
- index.html: rel=manifest, rel=icon, og/twitter/description мета.
- src/main.js: window.__ver, devNote v+версия, SW registration (PROD) + updatefound toast, window.addEventListener('error').
- src/ui.js: resetRecords — удаление ключей + session.best/top/ghosts/ghost/beacons + ach.got/ach.counters. (style/tut не видны в createUI scope — их сброс намеренно не делаем.)
- server/relay.mjs: GET /redline/api/stats — runs, players, last24, routes (min/avg/worst).
- test/smoke.mjs: 8 новых S14-тестов (manifest/sw/index/package/vite/dist/stats/api).

## Результаты
- smoke.mjs: 336 PASS / 0 FAIL
- vite build: ok (637 kB)
- git push origin main: 142c5af

## Дальше
- Проверить SW в браузере (install/update).
- Возможный follow-up: style.death()/tutorial.reset() — если нужно, вынести в main.js через ui.resetRecords() или передать в createUI.

## Дополнительно (e50372a)
- resetRecords — полный: redline.opts в списке ключей; style.death() + tutorial.reset() вынесены в main.js (style/tut не в createUI scope).
- smoke 336 PASS / 0 FAIL.
