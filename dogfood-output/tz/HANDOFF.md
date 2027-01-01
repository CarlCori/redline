# HANDOFF — новый спринт в новой сессии (правило с 30.12)

Почему так: после 90–100k токенов контекста модель деградирует (петли повторов, перечитывание ТЗ),
а каждая автоматическая компакция стоит 3–7 минут и теряет детали. Спринт — естественная граница:
закрыли один — начинаем следующий с чистого листа и короткого «брифинга».

## Закрыть спринт (в старой сессии)

1. Коммит: `sprint S<N>: <тема>` (как обычно) и сразу **`git push origin main`** — CI и прод смотрят только
   на `origin/main`; `git status -sb` не должен показывать `ahead`.
2. `dogfood-output/tz/PROGRESS-S<N>.md` — финальная версия: `[x] Сделано` / `Блокировано` /
   **Следующие 3 шага** (если остались) с файлами и строками.
3. `dogfood-output/tz/DECISIONS.md` — по одной строке на принятое в спринте решение.
4. Отчёт-приёмка (≤ 12 строк, см. README) в чат.
5. Последняя строка ответа модели: «спринт S<N> закрыт; следующий — в новой сессии.»

## Начать спринт (новая сессия freehand в `~/redline`)

1. Запустить заново: `cd ~/redline && freehand` (новая сессия, НЕ `-c`).
2. Первое сообщение (шаблон):
   > Прочитай `dogfood-output/tz/README.md`, `CARD.md`, `DECISIONS.md`, `PROGRESS-S<пред>.md`
   > и `dogfood-output/tz/s<N>-<тема>.md` — и начинай спринт S<N>.
3. Модель первым делом: читает эти 4 файла (≤ 5 вызовов), пишет план в `PROGRESS-S<N>.md`
   (8–12 шагов), потом правит код. ТЗ целиком не перечитывать.
4. Если нужно вспомнить, «как уже решали»: `mem '<запрос>'` (ищет по tz, заметкам и сводкам прошлых сессий).

## Что помнить

- Конфиги, влияющие на новую сессию (берутся при старте): `~/.freehand/config.json`
  (`compaction.threshold_tokens=100000`, `tool_output_max_chars=10000`), `~/redline/AGENTS.md` (читается в первое сообщение),
  патчи `~/freehand-patches.py` + `~/fermion-patches.py` (переприменять после апгрейда freehand/fermion — нужен рестарт процесса).
- Фермион не перезапускать посреди хода (freehand ждёт его ~1 с и падает с «No answer from 127.0.0.1»).
- Замеры «до/после»: `python3 ~/freehand-metrics/ctx_metrics.py --json <файл>` (по последней сессии; `--since 'YYYY-MM-DD HH:MM'`).

## Деплой прода (фронт + релей, вручную с ноута)

Ключ: `~/Documents/cloud-ru/id_rsa` (права 600 нужны — копировать в scratch), хост `user1@176.108.248.33`.
Как сделано 01.01 (S12):
```
cd ~/redline && npm run build
KEY=~/.hermes/cache/scratch/cloudru_key; H=user1@176.108.248.33
rsync -avz --delete -e "ssh -i $KEY -o IdentitiesOnly=yes" dist/assets/ $H:/var/www/redline/assets/
rsync -avz -e "ssh -i $KEY -o IdentitiesOnly=yes" dist/index.html dist/records.html $H:/var/www/redline/
scp -i $KEY -o IdentitiesOnly=yes server/relay.mjs $H:~/redline-server/server/relay.mjs
scp -i $KEY -o IdentitiesOnly=yes src/protocol.js $H:~/redline-server/src/protocol.js
ssh -i $KEY -o IdentitiesOnly=yes $H 'sudo -n systemctl restart redline-relay'
```
Проверка: `curl -s https://wolrd-in-a-window.corwin-lab.ru/redline/ | grep -o 'assets/index-[^"]*\.js'` —
в новом бандле должны быть приметы нового спринта (напр. `redline.tutorial`), `…/redline/api/health` → `{"ok":true,…}`.
