# S2 — Обби-квартал (после приёмки S1)

Цель: в игре появляется **место, где можно зависнуть на 10–20 минут**: полоса препятствий в духе Roblox-обби, два режима (свободно / забег на время), смерть с респавном на чекпоинте, свой рекорд.

Согласовано: клетка города | фиксированная трасса | респавн на CP, таймер идёт, смерти считаем | клавиша `3` + кнопка в финиш-меню | рампы.

## 0. Поверхность (геометрия)

- Клетка **(i=10, j=9)** — сразу к востоку от площади: внутренность **x ∈ [257.5, 367.5], z ∈ [132.5, 242.5]** (110×110 м).
- В `world.js` найди все `if (i === 9 && j === 9) continue;` (дома, крыши, декор) и рядом пропусти клетку обби: заведи хелпер `const isPlaza = (i, j) => i === 9 && j === 9; const isObby = (i, j) => i === 10 && j === 9;` и `continue` для обеих.
- Пол арены: `addBox(257.5, 132.5, 367.5, 242.5, 3.0, 0, 'concrete')` — плита на y=3.
- «Лава»: плоскость 110×110 на **y = 0.8** (визуал: canvas-текстура, фиолетово-бирюзовая, без коллайдера). Не коллайдер: смерть — по `killY`.
- `killY = 1.2` (ниже плиты на 1.8 м).
- Вход: рампа с улицы на плиту (см. R1): от x=248 до x=256.5, ширина 6 (z 178..184), y0=0 → y1=3. Рядом доска «ОББИ» (как доски из S1).
- **Важно:** платформы обби — обычные `addBox(...)` **без `roof: true`** — `_roofReach()` и крыши маршрута их не должны видеть. `_clearLanding()` в цикле по платформам **не вызывать** (он O(N·T), 0.3 с на вызов).
- Зипы обби: те же поля, что у городских, плюс `obby: true` (фаззинг `test/fuzz.mjs` уже пропускает такие; правь его только если нужно).

## R1. Рампа `r` (сначала это, без неё обби не собрать)

`world.js`:
```js
  addRamp(minX, minZ, maxX, maxZ, y0, y1, axis = 'x', surf = 'concrete') {
    const c = { t: 'r', minX, minZ, maxX, maxZ, axis, y0, y1,
      bottom: Math.min(y0, y1), top: Math.max(y0, y1),
      x: (minX + maxX) / 2, z: (minZ + maxZ) / 2, surf };
    this.colliders.push(c);
    return c;
  }
  rampAt(c, x, z) {
    const t = c.axis === 'x' ? (x - c.minX) / (c.maxX - c.minX) : (z - c.minZ) / (c.maxZ - c.minZ);
    return c.y0 + (c.y1 - c.y0) * Math.min(1, Math.max(0, t));
  }
```
`player.js` — рампа ведёт себя как скат 'p', но поверхность линейная:
- заведи `_rampSurface(c)` → `this.world.rampAt(c, this.pos.x, this.pos.z)`;
- в `_resolveX`, `_resolveZ`, `_resolveY` (нисходящая ветка) добавь ветку `if (c.t === 'r') { … как для 'p', но surf = _rampSurface(c) … }`;
- в `_tryVault` — `if (c.t === 'r') continue;` (по рампе ходим);
- в `_wallNear` и `_tryLedgeGrab` — `if (c.t === 'r') continue;` (рампа не стена);
- уклон: `|y1 − y0| / длина ≤ 1.0` (45°), круче не делаем.

**Подкат на рампе** (`_ground`): если опора — рампа (`this._surf`/опорный коллайдер), добавь ускорение вниз по уклону:
```
g = CFG.gravity; k = (c.y1 - c.y0) / (ось); a = g * 0.35 * k / (1 + k*k)   // вдоль −градиента
vel.x += a * dt * (sliding ? 1.5 : 1) ...
```
Не обязано быть физически идеально — критерий: **подкат по рампе 20–25° длиной 15 м разгоняется до ≥ 16 м/с** (тест ниже).

Тесты (smoke):
- `рампа: подъём пешком с земли на верх рампы 3 м за 8 м` — игрок доходит до y≈3;
- `рампа: подкат разгоняется` — старт с 6 м/с + C на верху рампы 18 м / 22°, к низу `speed ≥ 16`;
- `рампа не стена` — воллран по рампе не стартует;
- `рампа: уклон ≤ 1.0` (проверка всех `t==='r'` в мире).

## R2. Динамические коллайдеры (исчезающие плиты, движимые платформы)

`world.js`:
```js
  this.dyn = [];                       // ≤ 60 шт., проверяются всегда (город не трогаем)
  addDyn(c, dyn) { c.dyn = dyn; this.dyn.push(c); return c; }
  tickDyn(dt, t) {                     // вызвать из loop() до player.update
    for (const c of this.dyn) {
      const d = c.dyn;
      if (d.kind === 'blink') { c.on = ((t + d.phase) % (d.onT + d.offT)) < d.onT; if (c.mesh) c.mesh.visible = c.on; }
      if (d.kind === 'move') {
        const k = Math.sin((t / d.period) * Math.PI * 2 + (d.phase || 0));
        const nx = d.x + (d.dx || 0) * k, nz = d.z + (d.dz || 0) * k;
        const sx = nx - c.x, sz = nz - c.z;   // сдвиг за кадр
        c.minX += sx; c.maxX += sx; c.minZ += sz; c.maxZ += sz; c.x = nx; c.z = nz;
        c.moveDx = sx; c.moveDz = sz;          // запомнить для переноса игрока
        if (c.mesh) c.mesh.position.set(nx, d.y, nz);
      }
    }
  }
```
- `query()`: после сетки добавить в `out` все `c ∈ this.dyn`, у которых `c.on !== false` и пересечение AABB.
- `player.js`: `_moveAndCollide`/`_ground` — если игрок стоит на коллайдере с `moveDx` (опора), сдвигать игрока на `(c.moveDx, c.moveDz)` (проверка: стоит на платформе 3 с — остаётся на ней).
- `main.js` `loop(now)`: `world.tickDyn(dt, now / 1000);` до `player.update`.
- Тесты: `blink: on — держит, off — проваливается`; `move: платформа переносит игрока`.

## R3. Смерть и респавн на чекпоинте

`session.js`:
```js
  // в конструктор: this.deaths = 0;
  // в update(), после проверки паузы:
  if (this.world.killY != null && this.player.pos.y < this.world.killY) this.respawnAtCp();
  respawnAtCp() {
    const cp = this.world.checkpoints[Math.max(0, this.world.cpIndex - 1)] || this.world.checkpoints[0];
    this.player.pos.set(cp.x, cp.y + 0.1, cp.z);
    this.player.vel.set(0, 0, 0); this.player.state = 'ground'; this.player.grounded = true;
    this.deaths++;
    if (this.onDeath) this.onDeath({ deaths: this.deaths, cp: this.world.cpIndex, time: this.runT });
  }
```
- `world.killY`: `null` для course/roofs; `1.2` для obby (ставить в `setRoute`).
- **Таймер не сбрасывать**, `cpIndex` не менять. `reset()` (R) → `deaths = 0` и на старт.
- Не использовать `player.respawnCount` (это полный сброс курса по R).
- В `main.js`: `session.onDeath` → тост 2 с: «Упал! CP 7 · смертей 3», звук `audio.play('land'/'hardland')`.

## R4. Трасса обби (фиксированная)

Новый файл `src/obby.js`:
```js
export const OBBY = { x0: 257.5, x1: 367.5, z0: 132.5, z1: 242.5, floorY: 3, killY: 1.2 };
export function buildObby(world) { /* … строит пол, лаву, препятствия, CP, зипы; возвращает массив CP */ }
```
Массив CP — как `courseRoute`: `[{x, z, y, r: 2.5, hint}, …]`, ровно **25**: `[0]` с `start: true` («Старт обби — E»), `[24]` — «Финиш обби».
Правила проходимости (тест ниже их проверяет):
- соседние платформы: горизонтальный разрыв ≤ **4.2 м** при подъёме Δy ≤ +1.0; спуск ≤ 6 м; либо рампа/балка/зип/пружина;
- CP ставить на широких платформах (≥ 2.5×2.5), в стороне от декора;
- между CP — 3–6 препятствий.

6 секций × ~4 CP:
1. «Разминка»: платформы 3×3, разрывы 3.0–3.8 м, без ловушек.
2. «Балки»: балки 0.6×8 м, повороты; одна рампа вниз.
3. «Исчезающие плиты»: 2–4 плиты 3×3, `blink` on 1.4 с / off 1.0 с, `phase` 0 / 0.5 / 1.0 (не на одном кадре).
4. «Платформы»: 2 движимые платформы 3×3 (амплитуда 4–6 м, период 5 с), 1 пружина (`pad`, vy=17).
5. «Пропасть»: зип через пропасть (2 зипа подряд), балка-мостик.
6. «Финиш»: узкие прыжки + пружина на финальную площадку, CP 24.

Дополнительно: 2 «покатайся» — горки-рампы 12–18 м, уклон 22–30° (подкат), 1–2 подъёма-рампы.

Пружина: коллайдер `t:'b'` с `pad: 17` — в `player.js` при касании опоры с `c.pad` (в `_resolveY`, ветка приземления/в `_ground` при `grounded`) → `this.vel.y = c.pad; this.grounded = false; this.state='air'`.

Зипы обби (`w.ziplines.push`): `{ a, b, dir, len, aIn, bIn, aTop, bTop, obby: true }` — `a.y = topA + 2.6`, `b.y = topB + 2.6` (стойки рисуй), `aIn` на старте (x/z, y = topA + 0.05), `bIn` на приёмной платформе (y = topB + 0.05).

`world.js` `setRoute(name)`:
```js
  setRoute(name) {
    this.route = name;
    this.checkpoints = name === 'roofs' ? this.roofRoute : (name === 'obby' ? this.obbyRoute : this.courseRoute);
    this.killY = name === 'obby' ? OBBY.killY : null;
    this.resetCourse();
  }
```
`World.build()` — вызвать `this.obbyRoute = buildObby(this);` после города (и до `_buildGrid()`/`_buildRoutes()`).

## R5. Режим: свободно и забег, рекорды

- `session.routeKeys`: `const obby = consume('Digit3'); ... setRoute(obby ? 'obby' : roofs ? 'roofs' : 'course')` (клавиши 1/2/3 в любом порядке).
- **Автостарт в обби отключить**: в `session.update` сейчас `if (!runOn && !finished) { if (d > 4) start() }` — для `world.route === 'obby'` это не делать. Запуск только по **E на стартовой плите** (CP0, dist < 2.5, |y − cp.y| < 2): в `main.js` до `endFrame`: `if (world.route === 'obby' && !session.runOn && !session.finished && onStartPad && input.consume('KeyE')) { world.resetCourse(); session.start(now); }`.
- В обби `passCheckpoint` в свободном режиме: cpIndex растёт (нужно для респавна), но сплитов/финиша нет. Сейчас `session.passCheckpoints()` зовёт `world.passCheckpoint()` всегда → сделай в `world.passCheckpoint`:
  ```js
  if (cp.start) return false;
  if (this.route === 'obby' && !этот.забег.идёт) return false;  // решай в session: если !runOn → только cpIndex
  ```
  Проще в `session.passCheckpoints()`: если `this.world.route === 'obby' && !this.runOn` → `this.world.passCheckpoint(this.player.pos); return false;` (без сплитов и finish).
- Финиш (CP24) при `runOn` → как курс: `finish()` → карточка, `route = 'obby'`.
- `protocol.js`: `export const CPS_NEED = { course: 9, roofs: 8, obby: 25 };`
- `session.js`: `MEDALS.obby = { bronze: 150 }` (порог для медали, время в секундах).
- `main.js`: название комнаты (`Комната: …`): обби → «обби»; финиш-меню кнопка `3 — Обби` (из S1) → `session.setRoute('obby')`; HUD вместо `Чекпоинт n/m`: в обби — `Обби 7/25 · 💀 2 · 0:42.1` (смерти и время).
- `records.html?route=obby` работает как есть.
- В обби `_buildRoutes` не участвует — крыши не трогаем.

## R6. Тесты и фаззинг

`test/smoke.mjs` (добавить):
- `обби: маршрут 25 CP, первый start, последний финиш, координаты в клетке (x∈[257.5,367.5], z∈[132.5,242.5])`;
- `обби: все CP на твёрдой поверхности` (`y − cp.y < 0.3` у какого-нибудь `b`-коллайдера, тот же x/z);
- `обби: шаги CP проходимы` — соседние CP: либо разрыв ≤ 4.2 м и Δy ≤ 1.0, либо рампа/зип/пружина (разреши «поблажку» на 1 переход из 24, если он на рампе);
- `обби: killY = 1.2 < min(CP.y) − 1`;
- `обби: падение → респавн на последнем CP, время не сброшено, deaths=1`;
- `обби: E на старте запускает забег; в свободном режиме таймер не идёт`;
- `обби: финиш при runOn → finished, route obby, cps≥24 к балансу`;
- `обби: динамика — blink: on держит / off проваливается; move переносит игрока`;
- `обби: зипы обби (obby:true) — |aIn−a| ≤ 2.8, |bIn−b| ≤ 2.8`;
- `рампа: …` (R1).

Новый `test/obby.mjs` (необязательно, но полезно): `node test/obby.mjs` — все те же проверки обби на `setRoute('obby')`.

`test/fuzz.mjs 5` — 0 FAIL (в городе ничего не должно измениться).

## Приёмка S2

1. `npx vite build 2>&1 | tail -5` — ок.
2. `node test/smoke.mjs` — все PASS (≥ было + ~12 новых).
3. `node test/fuzz.mjs 5` — 0 FAIL.
4. В браузере (`?debug=1`): `Digit3` → на стартовой плите; `E` → таймер; пройти 2 CP, упасть в лаву → респавн на CP, смерти 2; дойти до финиша → карточка, `records.html?route=obby&seed=…` показывает время; свободный режим: без E таймер стоит, но CP считаются.
5. Коммит: `sprint S2: обби-квартал — рампы, динамика, смерть/респавн, трасса 25 CP, рекорд obby`.
