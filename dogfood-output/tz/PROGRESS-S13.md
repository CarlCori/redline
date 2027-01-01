# S13 — cosmetics: палитры за ачивки

## Что сделано
- `src/cosmetics.js` — чистая логика: COSMETICS (limbs/ghost/trail), DEFAULT, load/save/find/paletteFor/owned/valid/toastFor.
- `src/limbs.js` — limbs-палитры за ачивками (crimson=zip_10, golden=beacon_all, neon=medal_gold).
- `src/ghost.js` — ghost-палитры (amber=day_top, violet=duel_win).
- `src/main.js` — применение палитры к limbs/ghost.
- `src/ui.js` — `applyCosmetics`/`showCosmetics`.
- `test/smoke.mjs` — S13 тесты (палитры, цены, owned/valid, save/load).

## Результаты
- `node test/smoke.mjs` — 0 FAIL.
- `npx vite build` — ok.
- commit 577dbf8, push origin main.

## Ограничения
- Косметика — визуальная только, не влияет на механику.
