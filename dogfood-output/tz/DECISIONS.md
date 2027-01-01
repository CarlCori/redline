# DECISIONS — журнал решений REDLINE (append-only, одна строка на решение)

Формат: `- **дата** · что решили · почему · где`. Ничего не удалять; устаревшее помечать `(устарело: …)`.

- **29.12** · Порог компакции freehand 60 000 → 90 000 токенов (reserve 16 384, keep_recent 12 000, окно 131 072) · меньше сводок · `~/.freehand/config.json`
- **29.12** · `reasoning_effort` freehand low → medium · дефолт авторов Neutrino-2, замер +0,5 с · `~/.freehand/config.json`
- **29.12** · S6 (ae64926) — ачивки: реестр id в `protocol.js` (`isAchId`), метаданные в `achievements.js`; списки обязаны совпадать (26 → потом 30 с S7) · общая валидация сеть/UI · `src/protocol.js`, `src/achievements.js`
- **30.12** · S7 (025fc66) — дуэли 1×1: id `duel_first/duel_win/duel_win5/duel_streak3`, таблицы `duels` и `duel_stats` в relay; комната — `roomKey(route, seed)`
- **30.12** · S8 (0ce375e) — «забег дня»: `daySeed` по UTC+3 (смена в 00:00 МСК), призрак лидера в таблице `ghosts`; размер траектории ограничен `maxPayload` 4096 — проверять длину
- **30.12** · S9 (545cc64) — медали: абсолютные пороги времени (`MEDALS`, `MEDAL_NAMES` в `session.js`), а не место в таблице
- **30.12** · pre_bash-хук freehand: к `loop_guard` (3 подряд / 8 за 10 мин) добавлен `test_guard` — запрет `test.skip/todo/only`, удаления и затирания тест-файлов, подмены `npm test` на заглушку · тесты нельзя «озеленять» ослаблением · `~/.freehand/hooks/loop_guard.py`
- **30.12** · fermion `_stuck.py`: user-сообщения, начинающиеся с `[harness]`, не сдвигают границу хода — иначе детектор залипаний слеп (freehand шлёт такое перед каждым шагом) · 219 повторов → Trip · `~/fermion-patches.py`
- **30.12** · freehand `tool_output_max_chars` 40 000 → 10 000 · длинные `cat`/`sed` больше не съедают контекст · `~/.freehand/config.json`
- **30.12** · freehand `compaction.threshold_tokens` 90 000 → 100 000 (100k + 12 288 + 16 384 < 131 072) · компакций на ~10 % меньше · `~/.freehand/config.json`
- **30.12** · Промпт сводки: ≤ ~1100 слов / 4000 симв., списки, точные идентификаторы, ≤ 5 Next Steps · была вода на 3,5–5k токенов · `freehand/runtime/compaction.py` (патч в `~/freehand-patches.py`)
- **30.12** · Память модели — файлами: `PROGRESS-Sx.md` (переписывать), `DECISIONS.md` (этот файл, append-only), `CARD.md` (карта/инварианты), `mem '<запрос>'` (поиск по tz/заметкам/сводкам прошлых сессий); после компакции первым делом читать PROGRESS. Новый спринт = НОВАЯ сессия (`HANDOFF.md`) · вектора не нужны, grep/FTS точнее для кода
- **30.12** · OpenCode v2.7.0 поставлен отдельно (`opencode2` → `~/.opencode/bin/opencode`), в его конфиге провайдер `neutrino/neutrino-2`; старый `opencode` 1.18.35 и Orca не тронуты · для сравнения харнессов
- **30.12** · Rattle (Anthropic) не используем (x86-64 Linux, ~32 ГБ RAM, pre-alpha, язык модели не известен); из open-rattle взята только идея анти-чита → `test_guard`
- **31.12** · S10 (ночь) — `tod` в `opts.js`, `todPalette`/`applyTod` в `scene.js`, `world.facadeMats`; `night_run` в `protocol.js`/`achievements.js`; `#optTod` в `index.html`/`ui.js` · `src/scene.js`, `src/opts.js`, `src/world.js`, `src/ui.js`, `src/main.js`, `src/achievements.js`, `src/protocol.js`, `index.html`, `test/smoke.mjs`

## S11 — стиль-рейтинг
- Style — чистая логика, без DOM/three.
- Счёт за сессию (с загрузки), best в redline.style.
- Комбо: ×1.25 за каждые 2 трюка, макс ×4, сброс при gap > 4 с.
- Death сбрасывает combo, не сбрасывает score.
- HUD стиль скрыт в забеге/при pause.
- Achievements: style_1000, style_combo5.
- **01.01** · S12 (70b2e26) — туториал: чистая машина состояний (`src/tutorial.js`), localStorage `redline.tutorial`, 4 шага (Space/C/W/E); `src/aim.js` — `aimAt`/`lerpYaw`; `KeyF` — лейт-aim на чекпоинт; `tutorial_done` ачивка · `src/tutorial.js`, `src/aim.js`, `src/main.js`, `src/ui.js`, `src/player.js`, `src/input.js`, `index.html`, `src/achievements.js`, `test/smoke.mjs`
- **01.01** · S10–S12 (8e82979, 923a852, 70b2e26) были закоммичены, но **не запушены** (`origin/main` отставал на 6 коммитов) → CI молчал, прод отдавал старую сборку. Правило: после коммита спринта `git push origin main` (AGENTS.md, HANDOFF.md); пуш 01.01 → CI на 933497e зелёный за 32 с
- **01.01** · Прод обновлён: `dist/` → `/var/www/redline/` (assets с `--delete`), `relay.mjs` + `protocol.js` → `~/redline-server/`, `sudo systemctl restart redline-relay`; живой бандл `index-Cm6f3zRJ.js` содержит `redline.tutorial`, `duel_win`, `day_top`, `style_combo`, `medal_gold`
- **01.01** · Полный тест после S12: `vite build` ok, `smoke.mjs` 327 PASS / 0 FAIL (7,8 с), `challenges.mjs` ok, `fuzz.mjs 5` — 0 нарушений; hooks self-test 22/22
- **01.01** · S13 (577dbf8) — косметика за ачивками: `src/cosmetics.js` (чистые данные + helpers), limbs/ghost/trail палитры, `owned`/`valid`/`toastFor`; `src/limbs.js`/`src/ghost.js`/`src/main.js`/`src/ui.js` применяют; `test/smoke.mjs` — S13 тесты (fake store для achievements). Pushed to origin/main.
- **01.01** · S14 (142c5af) — PWA: manifest/sw/icons, og-мета, __ver, SW registration в PROD, resetRecords (ключевые localStorage + session + ach), stats API (runs/players/last24/routes); smoke 336 PASS / 0 FAIL. Pushed.
- **01.01** · S14 (e50372a) — resetRecords полный: redline.opts добавлен, style.death() + tutorial.reset() вынесены в main.js (style/tut не в createUI scope). smoke 336 PASS / 0 FAIL.
