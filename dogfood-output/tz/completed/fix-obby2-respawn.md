# Fix (до S4.3): мир-обби — падение не убивает, респавна на CP нет

**Симптом (Виктор, 28.12):** в мире-обби (портал «→ мир-обби», маршрут `obby2`) после падения с плиты
игрок не возвращается на последний CP: он «встаёт в воздухе» на уровне лавы (по невидимому полу можно
ходить), смерти не считаются. Помогает только `R` — но `R` сбрасывает забег с самого начала
(`cpIndex` 0, таймер 0, смерти 0).

**Причина (подтверждено симуляцией в Node):** `src/player.js:1077-1078` (приземление, ветка `dy <= 0`):

```js
const inCity = Math.abs(this.pos.x) < 1040 && Math.abs(this.pos.z) < 1040;
if (inCity && this.pos.y < 0 && prevY >= -0.001) best = Math.max(best, 0);
```

Это «невидимый пол города на y=0» (чтобы в городе нельзя было провалиться). Мир-обби — 2000×2000
с центром в (0,0), целиком лежит внутри ±1040 → кламп срабатывает и там. А `OBBY2.killY = -1.0`
ниже 0 → условие смерти `p.y < killY` (в `session.update`) никогда не наступает: игрок ловится на
`y = 0`, `grounded = true`.

Воспроизведение: мир-обби, `cpIndex = 11`, игрока в `(cp[10].x, cp[10].y + 20, cp[10].z + 3)` →
падение до `y = 0.00` ровно, `grounded = true`, `deaths = 0` за 600 кадров.
Для контраста, в квартале (route `obby`, killY 1.2) всё работает: падение с (300, 12, 200) →
`deaths = 1` на 58-м кадре, респавн на CP#5 (296.5, 4.6, 172.5) ✓.

Почему тесты не поймали: smoke проверяет только `ow.killY === OBBY2.killY` и «под каждым CP плита» —
падения в мире-обби в тестах нет (и в `challenges.mjs` тоже).

## Что сделать

1. Ограничить кламп города в `src/player.js`:

```js
const inCity = !this.world.obbyWorld && Math.abs(this.pos.x) < 1040 && Math.abs(this.pos.z) < 1040;
```

   (или завести `world.floorY = 0` в городе и `null` в обби-мире — главное: в `obbyWorld` невидимого
   пола y=0 быть не должно). `OBBY2.killY = -1.0` менять не нужно: лава на -2.5, смерть засчитается
   чуть ниже нуля — как раз при входе в лаву.

2. Тесты (в `test/smoke.mjs`, блок S2b):
   - **падение в мире-обби → смерть + респавн на последний CP:**
     `ow = new World({ obbyWorld: true }).build(); p = new Player(ow); s = new Session({ world: ow, player: p, clock: () => 0, save() {} });`
     `s.setRoute('obby2'); ow.cpIndex = 11; cp = ow.checkpoints[10];`
     `p.pos.set(cp.x, cp.y + 20, cp.z + 3); p.vel.set(0,0,0); p.grounded = false; p.state = 'air';`
     затем 600 кадров `ow.tickDyn(dt, i*dt); p.update(dt, inp); s.update(dt, { paused: false, now });`
     → `s.deaths === 1`, `|p.pos.x - cp.x| < 1 && |p.pos.z - cp.z| < 1`, `ow.cpIndex === 11` (не сброшен).
   - **не встаёт на воздухе:** в том же прогоне до смерти `!(p.grounded && Math.abs(p.pos.y) < 0.01)`.
   - **город не сломан:** `new World().build()`, `p.pos.set(0, 10, 0)` → падение → стоит на `y = 0` (кламп жив).
   - **мутант** в `test/mutate.mjs`:
     `{ name: 'obby_city_floor', file: 'src/player.js', find: 'const inCity = !this.world.obbyWorld && ', replace: 'const inCity = ', note: 'мир-обби снова ловит невидимый пол города' }`
     — должен быть KILLED новым тестом.

3. Проверки как обычно: `npx vite build | tail -5`, `node test/smoke.mjs | tail -20` (PASS ≥ 263),
   `node test/challenges.mjs` (0 FAIL), `node test/fuzz.mjs 5 | tail -30` (0 нарушений),
   `node test/mutate.mjs --jobs=3 | tail -12`.

**Приёмка руками:** зайти в портал (E) → прыгнуть мимо плиты в лаву → тост «Упал! CP N · смертей 1»,
стоишь на последнем CP (не на старте), таймер и CP-счётчик не сбросились; `R` по-прежнему возвращает на старт.

**Коммит:** `fix S2b: смерть в мире-обби (кламп города не действует в obbyWorld)`
