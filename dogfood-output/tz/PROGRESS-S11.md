# S11 — стиль-рейтинг (трюки и комбо в свободном режиме)

## Что сделано
- `src/style.js` — чистая логика Style: zip (+150), land после зипа (+100), air >= 1.0 с (+100), wall/slide/climb (каждые 0.5 с, +40/+30/+30), комбо с множителем ×1.25…×4, сброс комбо при gap > 4 с, death сбрасывает combo, best в redline.style.
- `src/main.js` — hooks: zip/land/wall/slide/climb/air/land, toast и ach.note('style').
- `src/ui.js` — #style в HUD (только свободный режим), #styleBest в overlay (1 раз/с).
- `index.html` — #style, #styleBest.
- `src/achievements.js` — style_1000 (1000 очков), style_combo5 (комбо x5); case 'style'.
- `src/protocol.js` — ACH_IDS.
- `test/smoke.mjs` — S11 тесты; S6 count 31→33.

## Результаты
- `node test/smoke.mjs` — все тесты проходят.
- git commit 923a852.

## Ограничения
- В забеге стиль скрыт (session.runOn/finished).
- Счёт не сбрасывается при смерти (только combo).
