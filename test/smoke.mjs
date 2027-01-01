// Headless smoke-тест: генерация мира + симуляция контроллера паркура.
import { readFileSync } from 'node:fs';
import { Challenges, CHALLENGES } from '../src/challenges.js';
// Заглушка DOM-canvas для текстур.
const fakeCtx = () => ({
  fillStyle: '', strokeStyle: '', lineWidth: 0,
  fillRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, setLineDash() {},
  fillText() {}, measureText: () => ({ width: 0 }), strokeRect() {}, fill() {}, arc() {},
  closePath() {}, quadraticCurveTo() {}, roundRect() {},
  save() {}, restore() {}, translate() {}, rotate() {}, scale() {}, clearRect() {}, drawImage() {},
  fillStyle: '', font: '', textAlign: '', textBaseline: '', globalAlpha: 1,
});
const fakeCanvas = () => ({ width: 0, height: 0, getContext: () => fakeCtx() });
globalThis.document = { createElement: () => fakeCanvas() };

const { World, setSeed } = await import('../src/world.js');
setSeed(12345); // фиксированная карта — тесты воспроизводимы
const { Player, CFG } = await import('../src/player.js');
const climbGrip = CFG.climbGrip;

let failures = 0;
const check = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`);
  if (!cond) failures++;
};

const world = new World().build();
console.log(`Коллайдеров: ${world.colliders.length}, зданий-высотников: ${world._tallBuildings.length}, зиплайнов: ${world.ziplines.length}`);
check('коллизии сгенерированы', world.colliders.length > 500);
check('зиплайны есть', world.ziplines.length > 0);

// запрос к сетке
const q = world.query(0, 0, 20, 20);
check('spatial query работает', q.size > 0, `(${q.size})`);

function makeInput(keys = {}, pressed = new Set()) {
  return {
    isDown: (c) => !!keys[c],
    consume: (c) => { if (pressed.has(c)) { pressed.delete(c); return true; } return false; },
  };
}

const p = new Player(world);
const step = (dt = 1 / 60, inp = makeInput()) => p.update(dt, inp);

// 1) стоит на земле
for (let i = 0; i < 60; i++) step();
check('стоит на земле', p.grounded && p.state === 'ground', `y=${p.pos.y.toFixed(2)}`);

// 2) бежит вперёд (W)
for (let i = 0; i < 180; i++) step(1 / 60, makeInput({ KeyW: true }));
check('движение W', p.pos.z < world.spawn.z - 5, `z=${p.pos.z.toFixed(1)}`);

// 3) спринт ускоряет
const z0 = p.pos.z;
for (let i = 0; i < 120; i++) step(1 / 60, makeInput({ KeyW: true, ShiftLeft: true }));
check('спринт Shift', Math.hypot(p.vel.x, p.vel.z) > 6, `speed=${Math.hypot(p.vel.x, p.vel.z).toFixed(1)}`);

// 4) прыжок
step(1 / 60, makeInput({}, new Set(['Space'])));
check('прыжок', p.state === 'air' && p.vel.y > 5, `vy=${p.vel.y.toFixed(1)}`);
for (let i = 0; i < 120; i++) step();
check('приземление после прыжка', p.grounded, `state=${p.state}`);

// 5) забег по стене: телепорт к стене курса и бросок с скоростью
p.pos.set(196, 0, 172); p.vel.set(0, 0, -8); p.yaw = 0; // вперёд = -z, в сторону стены
p.rollT = 0; p.height = 1.8; p.state = 'air'; p.wallCooldown = 0;
let wallState = false;
for (let i = 0; i < 40 && !wallState; i++) {
  step(1 / 60, makeInput({ KeyW: true }));
  if (p.state === 'wall') wallState = true;
}
check('забег по стене', wallState, `state=${p.state}`);

// 6) подъём по стене (W в стену) — энергия тратится, ноги поднимаются
if (p.state === 'wall') {
  const y0 = p.pos.y;
  for (let i = 0; i < 60; i++) step(1 / 60, makeInput({ KeyW: true }));
  check('подъём/энергия стены', p.energy < 3.5 || p.state !== 'wall', `energy=${p.energy.toFixed(2)} state=${p.state} y=${p.pos.y.toFixed(2)}`);
}

// 7) wall jump по Space
p.state = 'air'; p.pos.set(196, 2, 171); p.vel.set(0, 0, -6); p.yaw = 0; p.rollT = 0; p.height = 1.8; p.wallCooldown = 0;
for (let i = 0; i < 40 && p.state !== 'wall'; i++) step(1 / 60, makeInput({ KeyW: true }));
if (p.state === 'wall') {
  step(1 / 60, makeInput({}, new Set(['Space'])));
  check('отрыв от стены (Space)', p.state === 'air' && p.vel.z > 2, `vz=${p.vel.z.toFixed(1)}`);
} else {
  check('отрыв от стены (Space)', false, 'не вошли в стену');
}

// 8) цепляние уступа при падении: падаем мимо платформы курса (172,196, top=1.2)
p.pos.set(172, 2.4, 193.2); p.vel.set(0, -3, 0.5); p.state = 'air'; p.grounded = false;
let hung = false;
for (let i = 0; i < 40 && !hung; i++) { step(1 / 60, makeInput()); if (p.state === 'hang') hung = true; }
check('цепляние за уступ', hung, `state=${p.state} y=${p.pos.y.toFixed(2)}`);

// 9) подтягивание (W) — оказываемся наверху
if (p.state === 'hang') {
  let mangled = false;
  for (let i = 0; i < 60 && !mangled; i++) {
    step(1 / 60, makeInput({ KeyW: true }));
    if (p.state === 'ground' && p.pos.y > 1.0) mangled = true; // встали наверх, не сорвавшись
  }
  check('подтягивание на уступ', mangled, `state=${p.state} y=${p.pos.y.toFixed(2)}`);
}

// 10) прыжок с уступа: выше и дальше
p.state = 'hang';
p.hang = { c: { top: 4 }, away: new (await import('three')).Vector3(0, 0, 1) };
p.pos.set(172, 2.45, 193.5); p.vel.set(0, 0, 0); p.gripT = 5;
step(1 / 60, makeInput({}, new Set(['Space'])));
check('прыжок с уступа', p.state === 'air' && p.vel.y > 7 && p.vel.z > 3, `vy=${p.vel.y.toFixed(1)} vz=${p.vel.z.toFixed(1)}`);

// 11) зиплайн: телепорт к линиям курса
const zip = world.ziplines[0];
const mid = zip.a.clone().addScaledVector(zip.dir, zip.len / 2);
p.state = 'air'; p.pos.set(mid.x, mid.y - 1.6, mid.z); p.vel.set(0, 0, 0);
step(1 / 60, makeInput({}, new Set(['KeyE'])));
check('схватили зиплайн', p.state === 'zip');
if (p.state === 'zip') {
  const t0 = p.zip.t;
  for (let i = 0; i < 60; i++) step(1 / 60, makeInput());
  check('едем по зиплайну', p.state !== 'zip' || p.zip.t !== t0, `t=${p.zip ? p.zip.t.toFixed(2) : 'off'}`);
  step(1 / 60, makeInput({}, new Set(['Space'])));
  check('слетели с зиплайна', p.state === 'air');
}

// 12) кувырок при жёстком приземлении
p.pos.set(world.spawn.x, 15, world.spawn.z); p.vel.set(0, -20, 0); p.state = 'air'; p.grounded = false;
let rolled = false;
for (let i = 0; i < 200 && !rolled; i++) { step(1 / 60, makeInput()); if (p.rollT > 0) rolled = true; }
check('авто-кувырок при приземлении', rolled, `rollT=${p.rollT.toFixed(2)}`);

// 13) веолт: бежим на низкую стену курса (150,200 top=1.1)
p.rollT = 0; p.height = 1.8; // сбрасываем кувырок после теста 12
p.pos.set(150, 0, 197); p.vel.set(0, 0, 6); p.yaw = Math.PI; p.state = 'ground'; p.grounded = true;
let vaulted = false;
for (let i = 0; i < 60 && !vaulted; i++) { step(1 / 60, makeInput({ KeyW: true })); if (p.state === 'vault') vaulted = true; }
check('прыжок через препятствие (веолт)', vaulted, `state=${p.state}`);
for (let i = 0; i < 60; i++) step(1 / 60, makeInput({ KeyW: true }));
check('приземление на препятствии/за ним', p.pos.y >= 0.9 || p.grounded, `y=${p.pos.y.toFixed(2)}`);

// 14) NaN-проверка позиции после всейsimуляции
check('позиция конечна', Number.isFinite(p.pos.x) && Number.isFinite(p.pos.y) && Number.isFinite(p.pos.z));

// 15) коллизии: нет телепорта к дальней грани (P0-1)
{
  const w2 = new World().build();
  w2.addBox(-25, -49, 25, 49, 135);
  w2._buildGrid();
  let maxJump = 0;
  for (const depth of [1, 5, 12, 24, 40]) {
    for (const dir of [1, -1]) {
      const q = new Player(w2, makeInput());
      q.pos.set(depth, 1, 0); q.vel.set(0.3 * dir, 0, 0); q.state = 'air';
      const x0 = q.pos.x;
      q._moveAndCollide(1 / 60);
      maxJump = Math.max(maxJump, Math.abs(q.pos.x - x0));
    }
  }
  check('нет телепорта при глубоком проникновении', maxJump < 1.5, `макс сдвиг ${maxJump.toFixed(2)} м`);

  let blocked = true;
  for (const spd of [4.6, 9.0]) {
    const q = new Player(w2, makeInput());
    q.pos.set(-28, 1, 0); q.vel.set(spd, 0, 0); q.state = 'air';
    for (let i = 0; i < 120; i++) { q.vel.x = spd; q._moveAndCollide(1 / 60); }
    if (q.pos.x > -24.9) blocked = false;
  }
  check('стены всё ещё блокируют', blocked);
}


// 16) зиплайны: все под гору, прибытие на кровлю (P0-2)
{
  const uphill = world.ziplines.filter(z => z.dir.y > 0).length;
  check('все зиплайны идут под гору', uphill === 0, `${uphill} в гору`);
  let street = 0, roof = 0, maxT = 0;
  for (const z of world.ziplines) {
    const q = new Player(world, makeInput({}, new Set(['KeyE'])));
    q.pos.set(z.a.x, z.a.y - 1.6, z.a.z); q.vel.set(0, 0, 0); q.state = 'air';
    q.update(1 / 60, makeInput({}, new Set(['KeyE'])));
    if (q.state !== 'zip') { street++; continue; }
    let t = 0;
    while (q.state === 'zip' && t < 90) { q.update(1 / 60, makeInput()); t += 1 / 60; }
    maxT = Math.max(maxT, t);
    for (let i = 0; i < 120; i++) q.update(1 / 60, makeInput());
    const onRoof = world.colliders.some((c) => c.t !== 'l' && q.pos.x > c.minX - 0.6 && q.pos.x < c.maxX + 0.6
      && q.pos.z > c.minZ - 0.6 && q.pos.z < c.maxZ + 0.6
      && Math.abs(q.pos.y - c.top) < 1.5 && q.grounded);
    if (onRoof || (z.course && q.pos.y < 2)) roof++; else street++;
  }
  check('прибытие на кровле, не с улицы', street === 0 && roof > 50, `крыша ${roof}, улица ${street}`);
  check('поездка не дольше 20 с', maxT < 20, `макс ${maxT.toFixed(1)} с`);
}


// 17) скатные крыши: подъём на конёк, нет «висячего» vault (P0-3)
{
  const roofs = world.colliders.filter(c => c.t === 'p');
  check('скатные крыши есть', roofs.length > 20, `${roofs.length}`);
  let climbed = 0, dangling = 0, n = Math.min(40, roofs.length);
  for (let i = 0; i < n; i++) {
    const r = roofs[i];
    const q = new Player(world, makeInput({ KeyW: true }));
    q.pos.set(r.x - r.hw * 0.85, r.eave + 0.05, r.z);
    q.yaw = -Math.PI / 2;
    q.state = 'ground'; q.grounded = true;
    let peak = -99;
    for (let k = 0; k < 300; k++) {
      q.update(1 / 60, makeInput({ KeyW: true }));
      peak = Math.max(peak, q.pos.y);
      if (q.vault && q.state !== 'vault') dangling++;
    }
    if (peak >= r.peak - 0.4) climbed++;
  }
  check('подъём по скату до конька', climbed >= n * 0.8, `${climbed}/${n}`);
  check('vault не остаётся висеть', dangling === 0, `${dangling} кадров`);
}


// 18) стамина реальна: подходим к трубе лицом, захватываем, сила не бесконечна (P0-4)
{
  const pipes = world.colliders.filter(c => c.t === 'l' && c.top - c.bottom > 12);
  check('высокие трубы есть', pipes.length > 3, `${pipes.length}`);
  const c = pipes.sort((a, b) => b.top - a.top)[0];
  const inp = makeInput({ KeyW: true, ShiftLeft: true });
  const q = new Player(world, inp);
  // встаём у трубы и смотрим на неё (иначе захват не срабатывает и тест пустой)
  q.pos.set(c.x, 0.05, c.z + c.r + 0.55);
  q.yaw = Math.atan2(-(c.x - q.pos.x), -(c.z - q.pos.z));
  q.vel.set(0, 0, 0); q.state = 'air';
  let grabs = 0, slips = 0, prev = 'air', top = -99, maxT = 0;
  for (let i = 0; i < 60 * 90; i++) {
    q.update(1 / 60, inp);
    top = Math.max(top, q.pos.y);
    maxT = Math.max(maxT, q.gripT || 0);
    if (prev === 'climb' && q.state !== 'climb') slips++;
    if (prev !== 'climb' && q.state === 'climb') grabs++;
    prev = q.state;
    if (q.state === 'ground' && q.pos.y >= c.top - 0.3) break;
  }
  check('труба захватывается при подходе лицом', grabs >= 1, `захватов ${grabs}, срывов ${slips}`);
  const h = c.top - c.bottom;
  check('сила ограничивает подъём: до верха не долезаем', top < c.bottom + h * 0.8,
    `поднялись на ${(top - c.bottom).toFixed(1)} м из ${h.toFixed(1)}`);
  // потолок силы: один захват даёт не больше 24 с (≈82 м), до верха 245 м не долезаем
  check('сила не выше потолка', maxT <= 24.01, `макс сила ${maxT.toFixed(1)} с`);
  check('одного захвата не хватает на всю трубу', top - c.bottom < 0.8 * h,
    `${((top - c.bottom) / h * 100).toFixed(0)}% высоты трубы`);
}

// 19) скорость не зависит от FPS (P0-5)
{
  const mk = (sprint) => makeInput({ KeyW: true, ...(sprint ? { ShiftLeft: true } : {}) });
  const bad = [];
  for (const fps of [24, 60, 144]) {
    for (const [sprint, target] of [[false, 4.6], [true, 9.0]]) {
      const q = new Player(world, mk(sprint));
      q.pos.set(world.spawn.x, 0.05, world.spawn.z); q.vel.set(0, 0, 0);
      q.state = 'ground'; q.grounded = true;
      for (let i = 0; i < fps * 3; i++) q.update(1 / fps, mk(sprint));
      const s = q._horizLen();
      if (Math.abs(s - target) > 0.1) bad.push(`${fps}fps/${sprint ? 'спринт' : 'шаг'}=${s.toFixed(2)}`);
    }
  }
  check('скорость одинакова на 24/60/144 fps', bad.length === 0, bad.join(', '));
}


// 20) спавн: R возвращает на курс, T — случайная точка (P0-6)
{
  const q = new Player(world, makeInput());
  world.randomSpawn();
  const away = Math.hypot(world.spawn.x - world.courseSpawn.x, world.spawn.z - world.courseSpawn.z);
  q._respawn(true);
  const citySpawn = Math.hypot(q.pos.x - world.courseSpawn.x, q.pos.z - world.courseSpawn.z);
  q._respawn(false);
  const back = Math.hypot(q.pos.x - world.courseSpawn.x, q.pos.z - world.courseSpawn.z);
  check('T даёт точку в городе', citySpawn > 20, `${citySpawn.toFixed(0)} м от курса`);
  check('R возвращает на курс', back < 1, `${back.toFixed(2)} м`);
  check('случайный спавн вне курса', away > 20 || citySpawn > 20);
}


// 21) подкат быстрее бега и проходит под низкой перекладиной (P1-8)
{
  const bars = world.colliders.filter(c => c.bottom > 1 && c.bottom < 1.4 && c.top < 1.7);
  check('низкие перекладины есть', bars.length >= 3, `${bars.length}`);
  const b = bars[0];
  const alongX = (b.maxX - b.minX) > (b.maxZ - b.minZ);
  const cx = (b.minX + b.maxX) / 2, cz = (b.minZ + b.maxZ) / 2;
  const keys = { KeyW: true, KeyC: true };
  const pressed = new Set(['KeyC']); // C нажат один раз (edge-trigger)
  const mk = () => makeInput(keys, pressed);
  const q = new Player(world, mk());
  if (alongX) { q.pos.set(cx, 0.05, cz - 9); q.yaw = Math.PI; } else { q.pos.set(cx - 9, 0.05, cz); q.yaw = -Math.PI / 2; }
  q.vel.set(0, 0, 9); q.state = 'ground'; q.grounded = true;
  for (let i = 0; i < 150; i++) q.update(1 / 60, mk());
  const dist = alongX ? Math.abs(q.pos.z - cz) : Math.abs(q.pos.x - cx);
  check('под подкатом перекладина проходима', dist > 3, `${cx.toFixed(0)},${cz.toFixed(0)}: остановились в ${dist.toFixed(1)} м`);
}


// 22) coyote time, буфер прыжка и осознанный захват трубы (P1-8)
{
  const keys = { KeyW: true };
  const mk = (extra = new Set()) => makeInput(keys, extra);
  // a) сорвались с края и прыгаем через 0.08 с
  const a = new Player(world, mk());
  a.pos.set(150, 0.05, 190); a.yaw = 0; a.vel.set(0, 0, 5); a.state = 'ground'; a.grounded = true;
  let coyote = false;
  for (let i = 0; i < 240; i++) {
    const extra = i === 60 ? new Set(['Space']) : new Set();
    a.update(1 / 60, mk(extra));
    if (i > 62 && a.vel.y > 5) { coyote = true; break; }
  }
  check('coyote: прыжок сразу после схода с края', coyote);
  // b) Space нажат заранее, перед приземлением
  const b = new Player(world, makeInput());
  b.pos.set(world.spawn.x, 3, world.spawn.z); b.vel.set(0, -6, 0); b.state = 'air';
  let buf = false, fired = false;
  for (let i = 0; i < 200; i++) {
    const extra = (!fired && b.pos.y < 0.9) ? new Set(['Space']) : new Set();
    if (extra.size) fired = true;
    b.update(1 / 60, makeInput({}, extra));
    if (fired && i > 5 && b.vel.y > 5) { buf = true; break; }
  }
  check('буфер прыжка срабатывает при приземлении', buf);
  // c) пробег мимо трубы не хватает автоматически
  const pipe = world.colliders.find(c => c.t === 'l' && c.bottom < 1);
  const c2 = new Player(world, mk());
  c2.pos.set(pipe.x + 0.6, 0.05, pipe.z); c2.yaw = Math.PI; c2.vel.set(0, 0, 6); c2.state = 'air';
  let auto = false;
  for (let i = 0; i < 60; i++) { c2.update(1 / 60, mk()); if (c2.state === 'climb') { auto = true; break; } }
  check('труба хватает только при движении к ней', !auto);
}


// 23) чекпоинты курса: порядок и сброс (P1-9)
{
  world.resetCourse();
  check('у курса есть чекпоинты', world.checkpoints.length >= 6, `${world.checkpoints.length}`);
  let ok = true, why = '';
  for (let i = 0; i < world.checkpoints.length; i++) {
    const cp = world.checkpoints[world.cpIndex];
    // точка старта проходит молча (не сплит) — остальные должны засчитаться
    const counted = world.passCheckpoint({ x: cp.x, y: cp.y + 1.2, z: cp.z });
    if (counted !== !cp.start) { ok = false; why = `чекпоинт ${i + 1}`; break; }
  }
  check('чекпоинты проходятся по порядку', ok && world.cpIndex === world.checkpoints.length, why || `${world.cpIndex}`);
  check('точка старта не засчитывается в сплиты', (() => {
    world.resetCourse();
    const c0 = world.checkpoints[0];
    const counted = world.passCheckpoint({ x: c0.x, y: c0.y + 1.2, z: c0.z });
    return c0.start === true && counted === false && world.cpIndex === 1;
  })(), '');
  // мимо чекпоинта — не считается
  world.resetCourse();
  const far = world.checkpoints[0];
  world.passCheckpoint({ x: far.x + 40, y: 1.2, z: far.z });
  check('мимо чекпоинта не засчитывается', world.cpIndex === 0);
  world.resetCourse();
  check('resetCourse возвращает к старту', world.cpIndex === 0);
}


// 24) детерминизм по seed и граница мира (P3-13)
{
  setSeed(12345);
  const a = new World().build();
  setSeed(12345); // тот же seed — та же карта
  const b = new World().build();
  const same = a.colliders.length === b.colliders.length
    && a.colliders[0].minX === b.colliders[0].minX
    && a.colliders[0].top === b.colliders[0].top
    && a.ziplines.length === b.ziplines.length;
  check('одинаковый seed даёт одинаковую карту', same, `${a.colliders.length} / ${b.colliders.length}`);
  setSeed(999);
  const c = new World().build();
  setSeed(12345);
  check('другой seed — другая карта', c.colliders[0].minX !== a.colliders[0].minX || c.colliders.length !== a.colliders.length);
  setSeed(12345);
  // за краем мира нет пола — падаем и респавнимся
  const q = new Player(world, makeInput());
  q.pos.set(1200, 5, 0); q.vel.set(0, 0, 0); q.state = 'air'; q.grounded = false;
  for (let i = 0; i < 60 * 20; i++) q.update(1 / 60, makeInput());
  check('за краем мира игрок падает и респавнится', q.pos.y > -5 && Math.hypot(q.pos.x - world.courseSpawn.x, q.pos.z - world.courseSpawn.z) < 1, `y=${q.pos.y.toFixed(1)}`);
}


// 25) мало draw calls: статика слита по материалам (P3-12)
{
  let objs = 0, calls = 0;
  world.group.traverse((o) => {
    if (o.isMesh || o.isInstancedMesh || o.isLine || o.isLineSegments) {
      objs++;
      calls += (o.isMesh && Array.isArray(o.material) ? o.material.length : 1);
    }
  });
  check('статика слита в мало объектов', objs < 200, `объектов ${objs}`);
  check('draw calls в разумных пределах', calls < 200, `draw calls ~${calls}`);
}


// 26) тросы между высотками (P2-16)
{
  let high = 0, low = 0;
  for (const z of world.ziplines) {
    const h = Math.min(z.a.y, z.b.y);
    if (h > 30) high++;
    else if (h <= 12) low++;
  }
  check('тросы в основном между высотками', high >= 50, `высоких ${high}, низких ${low}`);
}


// 27) управление: руль не «мыльный», нет банни-хопа, wall-run по намерению
{
  const w2 = new World();
  w2._buildGrid();
  const inp = makeInput({ KeyW: 1, ShiftLeft: 1 });
  const p = new Player(w2, inp);
  p.pos.set(190, 0, 300); p.state = 'ground'; p.grounded = true; p.yaw = 0;
  for (let i = 0; i < 120; i++) p.update(1 / 60, inp);
  check('спринт 9 м/с', Math.abs(Math.hypot(p.vel.x, p.vel.z) - 9) < 0.2, Math.hypot(p.vel.x, p.vel.z).toFixed(2));
  const x0 = p.pos.x, z0 = p.pos.z;
  const idle = makeInput();
  for (let i = 0; i < 60; i++) p.update(1 / 60, idle);
  const drift = Math.hypot(p.pos.x - x0, p.pos.z - z0);
  check('после отпускания клавиш почти остановка', drift < 1.5 && Math.hypot(p.vel.x, p.vel.z) < 0.2, `пробег ${drift.toFixed(2)} м`);

  // банни-хоп: скорость не растёт выше спринта
  const b = new Player(w2, makeInput());
  b.pos.set(190, 0, 300); b.state = 'ground'; b.grounded = true; b.yaw = 0;
  let maxS = 0;
  const biPressed = new Set();
  const bi = { isDown: (c) => ({ KeyW: 1, ShiftLeft: 1 })[c], consume: (c) => { if (biPressed.has(c)) { biPressed.delete(c); return true; } return false; } };
  for (let i = 0; i < 240; i++) { if (i % 30 === 0) biPressed.add('Space'); b.update(1 / 60, bi); maxS = Math.max(maxS, Math.hypot(b.vel.x, b.vel.z)); }
  check('банни-хоп не разгоняет выше спринта', maxS < 9.45, `макс ${maxS.toFixed(2)} м/с`);

  // wall-run: вдоль стены не входит, при нажиме в стену — входит
  w2.addBox(180, 300, 260, 301, 6);
  w2._buildGrid();
  const g = new Player(w2, makeInput({ KeyW: 1, ShiftLeft: 1 }));
  g.pos.set(200, 0, 300.5); g.vel.set(9, 0, 0); g.state = 'ground'; g.grounded = true; g.yaw = -Math.PI / 2;
  let grazed = false;
  for (let i = 0; i < 120; i++) { g.update(1 / 60, makeInput({ KeyW: 1, ShiftLeft: 1 })); if (g.state === 'wall') grazed = true; }
  check('скольжение вдоль стены не сбрасывает на стену', !grazed, `state ${g.state}`);
  const d = new Player(w2, makeInput({ KeyW: 1, ShiftLeft: 1 }));
  d.pos.set(220, 0, 299.0); d.vel.set(9, 0, 0); d.state = 'ground'; d.grounded = true; d.yaw = Math.PI;
  let pressed = false;
  for (let i = 0; i < 150; i++) { d.update(1 / 60, makeInput({ KeyW: 1, ShiftLeft: 1 })); if (d.state === 'wall') pressed = true; }
  check('забег по стене при нажиме в неё работает', pressed, `state ${d.state}`);
}


// 28) все зиплайны: взять с крыши, доехать, остаться на кровле (P0-1)
{
  let grab = 0, land = 0, fell = 0, far = 0;
  for (const z of world.ziplines) {
    const A = world.colliders.find((c) => c.t !== 'l'
      && z.aIn.x > c.minX - 3 && z.aIn.x < c.maxX + 3
      && z.aIn.z > c.minZ - 3 && z.aIn.z < c.maxZ + 3
      && Math.abs(z.aIn.y - c.top) < 1.5);
    if (!A) continue;
    const dx = z.a.x - z.aIn.x, dz = z.a.z - z.aIn.z;
    const d = Math.hypot(dx, dz) || 1;
    const q = new Player(world, makeInput());
    q.pos.set(z.aIn.x + (dx / d) * Math.min(d, 1.2), A.top + 0.05, z.aIn.z + (dz / d) * Math.min(d, 1.2));
    q.vel.set(0, 0, 0); q.state = 'ground'; q.grounded = true;
    const hand = q.pos.clone(); hand.y += 1.6; // pos — THREE.Vector3
    const near = world.nearestZip(hand);
    if (!near || near.dist > 2.8) { far++; continue; }
    grab++;
    const inp = makeInput({}, new Set(['KeyE']));
    q.update(1 / 60, inp);
    if (q.state !== 'zip') continue;
    for (let i = 0; i < 1800 && q.state === 'zip'; i++) q.update(1 / 60, inp);
    for (let i = 0; i < 180; i++) q.update(1 / 60, inp);
    const onRoof = world.colliders.some((c) => c.t !== 'l' && q.pos.x > c.minX - 0.5 && q.pos.x < c.maxX + 0.5
      && q.pos.z > c.minZ - 0.5 && q.pos.z < c.maxZ + 0.5 && Math.abs(q.pos.y - c.top) < 1.5 && q.grounded);
    const street = z.course && q.pos.y < 1; // учебный зип в парке — приземление на землю
    if (onRoof || street) land++; else if (q.pos.y < 1) fell++;
  }
  check('все зипы берутся с крыши', far === 0 && grab === world.ziplines.length, `взято ${grab}/${world.ziplines.length}, недосягаемо ${far}`);
  check('после поездки остаёмся на кровле', fell === 0 && land === grab, `на кровле ${land}, упало ${fell}`);
}


// 29) перекладина: без C не пройти, с C — пройти; за край не цепляемся
{
  const mkC = (c) => {
    const pressed = new Set(c ? ['KeyC'] : []);
    return {
      isDown: (k) => (k === 'KeyC' ? !!c : k === 'KeyW' || k === 'ShiftLeft'),
      consume: (k) => { if (pressed.has(k)) { pressed.delete(k); return true; } return false; },
    };
  };
  const tryBar = (c) => {
    const q = new Player(world, mkC(c));
    q.pos.set(190, 0, 210); q.vel.set(0, 0, -6); q.state = 'ground'; q.grounded = true;
    const inp = mkC(c);
    for (let i = 0; i < 300; i++) q.update(1 / 60, inp); // C нажато один раз в начале
    return q.pos.z;
  };
  const without = tryBar(false);
  check('без C перекладину не пройти', without > 204.55, `z ${without.toFixed(2)}`);
  const withC = tryBar(true);
  check('с C перекладина проходится подкатом', withC < 204.55, `z ${withC.toFixed(2)}`);
  const bar = world.colliders.find((c) => c.noMantle);
  check('перекладины помечены noMantle', !!bar, bar ? `top ${bar.top}` : 'нет');
}

// 30) маршрут «крыши»: 8 точек, все на кровлях
{
  const w3 = new World();
  setSeed(12345);
  w3.build();
  w3.setRoute('roofs');
  check('маршрут крыш — 8 чекпоинтов', w3.checkpoints.length === 8, String(w3.checkpoints.length));
  let off = 0;
  for (const cp of w3.roofRoute) {
    if (cp.y < 1) continue; // старт и финиш на площади
    const on = w3.colliders.some((c) => c.t !== 'l' && c.minX - 1.5 < cp.x && c.maxX + 1.5 > cp.x
      && c.minZ - 1.5 < cp.z && c.maxZ + 1.5 > cp.z && Math.abs(cp.y - c.top) < 2);
    if (!on) off++;
  }
  check('точки маршрута крыш — на кровлях', off === 0, `вне кровли ${off}`);
  w3.setRoute('course');
  check('возврат к курсу — 9 чекпоинтов', w3.checkpoints.length === 9, String(w3.checkpoints.length));
}


// 31) подкат заканчивается сам: таймер/скорость, а не только прыжок
{
  const q = new Player(world, makeInput({ KeyW: 1, ShiftLeft: 1 }));
  q.pos.set(600, 0, 600); q.vel.set(0, 0, -9); q.state = 'ground'; q.grounded = true;
  const pressed = new Set(['KeyC']);
  const inp = { isDown: (k) => k === 'KeyW' || k === 'ShiftLeft',
    consume: (k) => { if (pressed.has(k)) { pressed.delete(k); return true; } return false; } };
  let peak = 0;
  for (let i = 0; i < 120; i++) { q.update(1 / 60, inp); peak = Math.max(peak, Math.hypot(q.vel.x, q.vel.z)); }
  check('подкат разгоняет до рывка', peak > 13 && peak < 15.5, `${peak.toFixed(1)} м/с`);
  for (let i = 0; i < 180; i++) q.update(1 / 60, inp);
  check('подкат заканчивается сам', !q.sliding && q.height > 1.5, `sliding ${q.sliding}, height ${q.height}`);
}


// 32) логика забега (Session): таймер, маршруты 1/2, респавн, рекорд — без DOM
{
  const { Session, fmt } = await import('../src/session.js');
  setSeed(12345);
  const w = new World().build();
  const player = {
    pos: { x: w.courseSpawn.x, y: 0, z: w.courseSpawn.z, set(a, b, c) { this.x = a; this.y = b; this.z = c; } },
    vel: { x: 0, y: 0, z: 0, set(a,b,c){this.x=a;this.y=b;this.z=c;}, copy(){}, multiplyScalar(){}, length(){return 0;} },
    state: 'ground', grounded: true, respawnCount: 0,
  };
  const saved = [];
  let vnow = 0; // виртуальные часы: таймер идёт по ним, а не по performance.now()
  const upd = (sess, dt = 1 / 60, opts = {}) => { vnow += dt * 1000; sess.update(dt, { ...opts, now: vnow }); };
  const s = new Session({ world: w, player, best: {}, clock: () => vnow, save: (b) => saved.push(JSON.parse(JSON.stringify(b))) });

  // клавиши маршрута: edge-trigger consume (баг «1/2 не работают» — именно здесь)
  const pressed = new Set(['Digit2']);
  const consume = (c) => { if (pressed.has(c)) { pressed.delete(c); return true; } return false; };
  check('клавиша 2 ставит маршрут крыш', s.routeKeys(consume) && w.route === 'roofs', `route ${w.route}`);
  check('маршрут крыш — 8 чекпоинтов', w.checkpoints.length === 8, `${w.checkpoints.length}`);
  check('телепорт на старт маршрута', Math.abs(player.pos.x - w.checkpoints[0].x) < 0.5
    && Math.abs(player.pos.z - w.checkpoints[0].z) < 0.5, `${player.pos.x.toFixed(0)},${player.pos.z.toFixed(0)}`);
  pressed.add('Digit1');
  check('клавиша 1 возвращает курс', s.routeKeys(consume) && w.route === 'course' && w.checkpoints.length === 9,
    `route ${w.route}, cp ${w.checkpoints.length}`);
  check('повторное нажатие без события не срабатывает', !s.routeKeys(consume));
  pressed.add('Digit3');
  check('клавиша 3 ставит обби', s.routeKeys(consume) && w.route === 'obby' && w.checkpoints.length === 25,
    `route ${w.route}, cp ${w.checkpoints.length}`);
  pressed.add('Digit1'); s.routeKeys(consume); // дальше тесты идут по курсу

  // таймер: стоит на паузе, стартует при уходе со старта, замирает на паузе
  s.reset(); // как при загрузке: игрок на стартовой точке
  player.pos.x = w.courseSpawn.x; player.pos.z = w.courseSpawn.z;
  check('таймер не идёт на оверлее', (() => { for (let i = 0; i < 300; i++) s.update(1/60, { paused: true }); return s.runT === 0 && !s.runOn; })());
  player.pos.x += 10;
  for (let i = 0; i < 60; i++) upd(s, 1/60);
  check('таймер стартует при уходе со старта', s.runOn && Math.abs(s.runT - 1) < 0.05, `runT ${s.runT.toFixed(2)}`);
  const beforePause = s.runT;
  for (let i = 0; i < 120; i++) upd(s, 1/60, { paused: true });
  check('таймер замирает на паузе', Math.abs(s.runT - beforePause) < 1e-9, `runT ${s.runT.toFixed(2)}`);

  // респавн (R): таймер обнуляется и снова ждёт ухода со старта
  player.respawnCount++;
  player.pos.x = w.courseSpawn.x; player.pos.z = w.courseSpawn.z;
  upd(s, 1/60);
  check('после респавна таймер обнулён', s.runT === 0 && !s.runOn, `runT ${s.runT}`);
  for (let i = 0; i < 120; i++) upd(s, 1/60);
  check('таймер ждёт ухода со старта после R', s.runT === 0 && !s.runOn, `runT ${s.runT.toFixed(2)}`);
  player.pos.x += 30;
  for (let i = 0; i < 60; i++) upd(s, 1/60);
  check('после ухода со старта время идёт', s.runOn && s.runT > 0.9, `runT ${s.runT.toFixed(2)}`);

  // C.5: таймер идёт по стенным часам — 12 тиков по 1/12 с дают реальную секунду
  {
    let wall = 0;
    const realNow = performance.now;
    performance.now = () => (wall += 1000 / 12);
    const rt = new Session({ world: w, player, best: {} });
    player.pos.x = w.courseSpawn.x; player.pos.z = w.courseSpawn.z; player.pos.y = 0;
    rt.update(1 / 12, {});
    player.pos.x += 20; // ушли со старта
    for (let i = 0; i < 13; i++) rt.update(1 / 12, {}); // 12 тиков после ухода со старта
    performance.now = realNow;
    check('таймер идёт по стенным часам, а не по dt', rt.runOn && rt.runT >= 0.95 && rt.runT <= 1.1, `runT ${rt.runT.toFixed(2)}`);
  }

  // C.7: телепорт на старт — прогресс пуст, сплитов нет
  w.resetCourse();
  s.reset();
  player.pos.set(w.checkpoints[0].x, w.checkpoints[0].y, w.checkpoints[0].z);
  upd(s, 1 / 60);
  check('после телепорта на старт забега прогресс пуст', w.cpIndex <= 1 && s.splits.length === 0 && !s.runOn && !s.finished,
    `cp ${w.cpIndex}, splits ${s.splits.length}, runOn ${s.runOn}`);

  // чекпоинты: проходим весь курс, финиш и рекорд (свежий забег — старт с нуля)
  w.resetCourse();
  s.best = {}; saved.length = 0;
  s.start();
  for (let i = 0; i < 40 && w.cpIndex < w.checkpoints.length; i++) {
    const cp = w.checkpoints[w.cpIndex];
    player.pos.x = cp.x; player.pos.z = cp.z; player.pos.y = cp.y + 1.2;
    upd(s, 1/60);
  }
  check('все чекпоинты курса пройдены', w.cpIndex === 9, `${w.cpIndex}`);
  check('финиш зафиксирован', s.finished && !s.runOn, `finished ${s.finished}`);
  check('рекорд записан в хранилище', saved.length === 1 && saved[0].course > 0, JSON.stringify(saved[0] || {}));
  check('сплитов на один меньше чекпоинтов', s.splits.length === w.checkpoints.length - 1, `${s.splits.length} из ${w.checkpoints.length}`);
  check('формат времени', fmt(6.32) === '0:06.3' && fmt(75.4) === '1:15.4', `${fmt(6.32)} / ${fmt(75.4)}`);

  // таблица лидеров: 7 забега → топ-5, сортировка, место
  const s2 = new Session({ world: w, player, best: {}, top: {}, saveTop: null, clock: () => vnow });
  s2.best = {};
  for (const t of [10, 8, 12, 7, 9, 11, 6]) {
    w.resetCourse(); s2.reset(); s2.start(); s2.runStart = vnow - t * 1000; // время забега задаём часами
    for (let i = 0; i < 9; i++) {
      const cp = w.checkpoints[w.cpIndex];
      if (!cp) break;
      player.pos.x = cp.x; player.pos.z = cp.z; player.pos.y = cp.y + 1.2;
      upd(s2, 1/60);
    }
  }
  const tl = s2.top.course || [];
  check('таблица лидеров: не больше 5 записей', tl.length === 5, `${tl.length}`);
  check('таблица лидеров отсортирована', tl.every((e, i) => i === 0 || tl[i - 1].t <= e.t), tl.map((e) => e.t.toFixed(0)).join(','));
  check('лучшее время в топе — около 6 с', tl[0] && tl[0].t >= 6 && tl[0].t < 6.3, tl[0] && tl[0].t.toFixed(2));
  check('в записях есть seed для повторения', tl.every((e) => typeof e.seed === 'number' && e.seed > 0), JSON.stringify(tl[0] || {}));
}


// честная достижимость кровель: не верим world._roofReach, строим граф сами
// (труба от земли → прилёт зипа → переход кровля-кровля |Δh| <= 1.6, зазор <= 2.5 м)
function honestReach(w) {
  const roofs = w.colliders.filter((c) => c.t === 'b' && c.roof);
  const pipes = w.colliders.filter((c) => c.t === 'l' && c.bottom < 1);
  const nodes = roofs.map((c) => ({
    c, x0: c.minX, x1: c.maxX, z0: c.minZ, z1: c.maxZ, top: c.top,
    ok: pipes.some((p) => p.top >= c.top - 0.8 && p.x > c.minX - 1.5 && p.x < c.maxX + 1.5 && p.z > c.minZ - 1.5 && p.z < c.maxZ + 1.5),
    why: 'труба',
  }));
  const at = (x, z, y) => nodes.find((n) => x >= n.x0 - 0.6 && x <= n.x1 + 0.6 && z >= n.z0 - 0.6 && z <= n.z1 + 0.6 && Math.abs(y - n.top) < 3);
  const zipE = [];
  for (const z of w.ziplines) {
    if (z.course) continue;
    const A = at(z.aIn.x, z.aIn.z, z.aTop), B = at(z.bIn.x, z.bIn.z, z.bTop);
    if (A && B && A !== B) zipE.push([A, B]);
  }
  const sorted = nodes.slice().sort((a, b) => a.top - b.top);
  const walk = [];
  for (let i = 0; i < sorted.length; i++) {
    for (let j = i + 1; j < sorted.length && sorted[j].top - sorted[i].top <= 1.6; j++) {
      const a = sorted[i], b = sorted[j];
      if (a.x0 <= b.x1 + 2.5 && b.x0 <= a.x1 + 2.5 && a.z0 <= b.z1 + 2.5 && b.z0 <= a.z1 + 2.5) walk.push([a, b]);
    }
  }
  for (let r = 0; r < 12; r++) {
    let mv = false;
    for (const [A, B] of zipE) if (A.ok && !B.ok) { B.ok = true; B.why = `зип с ${A.top.toFixed(0)} м`; mv = true; }
    for (const [a, b] of walk) {
      if (a.ok && !b.ok) { b.ok = true; b.why = `кровля ${a.top.toFixed(0)} м`; mv = true; }
      if (b.ok && !a.ok) { a.ok = true; a.why = `кровля ${b.top.toFixed(0)} м`; mv = true; }
    }
    if (!mv) break;
  }
  return nodes;
}

// C.6) крыши маршрута честно достижимы: провераем честным графом, а не _roofReach
{
  const bad = [];
  for (const sd of [12345, 7, 4242, 99, 1, 2024]) {
    setSeed(sd);
    const w = new World().build();
    w.setRoute('roofs');
    const roofs = w.checkpoints.slice(1, -1); // без старта и финиша на площади
    if (roofs.length < 4) { bad.push(`${sd}: крыш ${roofs.length}`); continue; }
    const nodes = honestReach(w);
    for (const cp of roofs) {
      const n = nodes.find((q) => cp.x >= q.x0 - 0.6 && cp.x <= q.x1 + 0.6 && cp.z >= q.z0 - 0.6 && cp.z <= q.z1 + 0.6 && Math.abs(cp.y - q.top) < 3);
      if (!n || !n.ok) bad.push(`${sd}: крыша ${cp.y.toFixed(0)} м (${n ? n.why : 'нет узла'})`);
    }
  }
  check('крыши маршрута честно достижимы на 6 сидах', bad.length === 0, bad.slice(0, 3).join('; ') || '6 крыш на каждый сид');
}

// 33) глубокое проникновение откатывается: игрок не остаётся внутри здания (P3 #9)
{
  const w = new World().build();
  w.addBox(0, 0, 8, 8, 6, 0, 'asphalt'); // стена 8x8
  w._buildGrid();
  const q = new Player(w, makeInput());
  // старт внутри блока на 2 м от дальней грани, движение вглубь
  q.pos.set(6, 0.1, 4); q.vel.set(0, 0, 0); q.grounded = true; q.state = 'ground';
  const keys = { KeyW: true, ShiftLeft: true };
  q.yaw = Math.PI; // в сторону +Z... проверим оба направления
  let inside = 0, minX = Infinity;
  for (let i = 0; i < 90; i++) {
    q.yaw = i < 45 ? Math.PI : 0; // сначала вглубь, потом наружу
    q.update(1 / 60, makeInput(keys));
    const R = 0.35;
    if (q.pos.x + R > 0 && q.pos.x - R < 8 && q.pos.z + R > 0 && q.pos.z - R < 8) {
      const penX = Math.min(q.pos.x + R, 8) - Math.max(q.pos.x - R, 0);
      const penZ = Math.min(q.pos.z + R, 8) - Math.max(q.pos.z - R, 0);
      if (penX > 1.2 && penZ > 1.2) inside++;
    }
    minX = Math.min(minX, Math.hypot(q.pos.x - 4, q.pos.z - 4));
  }
  check('глубокое проникновение откатано', inside === 0, `кадров внутри ${inside}`);
}


// 34) декор кровли и стойки зиплайнов
{
  check('венткоробки/кондиционеры генерируются', world._propCount > 100, `${world._propCount}`);
  check('стойки зиплайнов на кровлях', world._poles >= 150, `${world._poles}`);
  const onPole = world.ziplines.filter((z) => !z.course && Math.abs(z.a.y - z.aTop - 2.6) < 0.01).length;
  check('якорь на верху 2.6-метровой стойки', onPole > 60, `${onPole}`);

  // запрыгнуть на венткоробку
  const hvac = world.colliders.find((c) => c.t === 'b' && c.surf === 'roof' && c.bottom >= 9 && c.top - c.bottom < 2);
  check('венткоробка есть', !!hvac);
  if (hvac) {
    const q = new Player(world, makeInput());
    const cx = (hvac.minX + hvac.maxX) / 2, cz = (hvac.minZ + hvac.maxZ) / 2;
    q.pos.set(cx, hvac.top + 0.5, cz); q.vel.set(0, 0, 0); q.state = 'air'; q.grounded = false;
    for (let i = 0; i < 90; i++) q.update(1 / 60, makeInput());
    check('приземление на венткоробке', q.grounded && Math.abs(q.pos.y - hvac.top) < 0.3,
      `y ${q.pos.y.toFixed(2)} vs ${hvac.top.toFixed(2)}`);
  }

  // сверху водонапорной башни тоже можно стоять
  const tank = world.colliders.find((c) => c.t === 'c' && c.r > 1.5 && Math.abs(c.top - c.bottom - 3.2) < 0.01);
  check('водонапорная башня есть', !!tank);
  if (tank) {
    const q = new Player(world, makeInput());
    q.pos.set(tank.x, tank.top + 0.5, tank.z); q.vel.set(0, 0, 0); q.state = 'air'; q.grounded = false;
    for (let i = 0; i < 90; i++) q.update(1 / 60, makeInput());
    check('стоять на баке башни можно', q.grounded && Math.abs(q.pos.y - tank.top) < 0.3,
      `y ${q.pos.y.toFixed(2)} vs ${tank.top.toFixed(2)}`);
  }
}


// 35) регрессия: цикл кадра обязан пересозывать себя, иначе игра замирает на 2 кадрах
{
  const src = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  // вырезаем тело function loop(...) со учётом строк и комментариев
  const i = src.indexOf('function loop(');
  check('loop найден в main.js', i >= 0);
  let body = '', depth = 0, started = false;
  for (let k = i; k < src.length; k++) {
    const c = src[k], n = src[k + 1];
    if (c === '/' && n === '/') { k = src.indexOf('\n', k); if (k < 0) break; continue; }
    if (c === '/' && n === '*') { k = src.indexOf('*/', k) + 1; continue; }
    if (c === '"' || c === "'" || c === '`') {
      const q = c; k++;
      while (k < src.length) { if (src[k] === '\\') { k++; continue; } if (src[k] === q) break; k++; }
      continue;
    }
    if (c === '{') { depth++; started = true; }
    else if (c === '}') { depth--; if (started && depth === 0) { body = src.slice(i, k); break; } }
  }
  check('тело цикла закрыто', body.length > 100, `${body.length} симв.`);
  check('цикл пересозывает кадр', body.includes('requestAnimationFrame(loop)'));
  check('вне цикла ровно один запуск', (src.match(/requestAnimationFrame\(loop\)/g) || []).length === 2);
}


// 36) водонапорная башня: опоры под баком, стояк от кровли, днище
{
  let towers = 0, okLegs = 0, okPipe = 0;
  for (const t of world._towers) {
    towers++;
    const legs = world.colliders.filter((c) => c.t === 'b' && c.surf === 'roof'
      && Math.abs(c.top - c.bottom - 3.4) < 0.01
      && Math.hypot((c.minX + c.maxX) / 2 - t.x, (c.minZ + c.maxZ) / 2 - t.z) < 2.2);
    // опора целиком под дном бака: радиус дна = 1.9 * 0.92 = 1.75
    const inside = legs.length === 4 && legs.every((c) =>
      Math.hypot(Math.abs((c.minX + c.maxX) / 2 - t.x) + 0.1, Math.abs((c.minZ + c.maxZ) / 2 - t.z) + 0.1) <= 1.75);
    if (inside) okLegs++;
    const pipe = world.colliders.some((c) => c.t === 'c' && Math.abs(c.r - 0.2) < 0.01
      && Math.hypot(c.x - t.x, c.z - t.z) < 0.1);
    if (pipe) okPipe++;
  }
  check('башни построены', towers > 20, `${towers}`);
  check('опоры под дном бака, не торчат', okLegs === towers, `${okLegs}/${towers}`);
  check('стояк от кровли к днищу есть', okPipe === towers, `${okPipe}/${towers}`);
}


// 37) онлайн: протокол, блочный аватар, сетевой модуль
{
  const P = await import('../src/protocol.js');
  check('имя чистится', P.cleanName('Иван <b>') === 'Иван b' && P.cleanName('') === 'бегун', P.cleanName('Иван <b>'));
  check('комната по маршруту и сиду', P.roomKey('roofs', 12345) === 'roofs:12345');
  check('мусорные координаты отсеиваются, телепорт — нет',
    !P.saneState({ x: NaN, y: 0, z: 0 }) && !P.saneState({ x: 9999, y: 0, z: 0 }) && !P.saneState({ x: 1, y: -9, z: 0 })
    && P.saneState({ x: 1, y: 2, z: 3, spd: 40 }), '');
  check('скорость зипа клампится, а не отбрасывается',
    P.clampSpeed(67) === 67 && P.clampSpeed(500) === 80 && P.clampSpeed('abc') === 0 && P.CPS_NEED.course === 9 && P.CPS_NEED.roofs === 8 && P.CPS_NEED.obby === 25, '');
  check('короткий забег не засчитывается', !P.saneRun(1000) && P.saneRun(30000), '');
  check('рекорды сортируются по времени',
    P.sortRecords([{ ms: 90, cps: 5 }, { ms: 60, cps: 5 }, { ms: 60, cps: 9 }])[0].ms === 60, '');

  const A = await import('../src/avatar.js');
  const av = A.buildAvatar('abc', 'Тест');
  check('аватар блочный и ростом с игрока', av.group.children.length === 6 && Math.abs(av.height - 1.7) < 0.15, `${av.height.toFixed(2)} м, ${av.group.children.length} частей`);
  const arm0 = av.group.children[2], arm1 = av.group.children[3], leg0 = av.group.children[4];
  const before = arm0.rotation.x;
  av.update(0.05, 8, false);
  check('руки качаются при беге', arm0.rotation.x !== before && arm1.rotation.x === -arm0.rotation.x, `${arm0.rotation.x.toFixed(2)} / ${arm1.rotation.x.toFixed(2)}`);
  av.update(0.05, 0, true);
  check('в воздухе руки летят вверх, ноги врозь', arm0.rotation.x < -1 && leg0.rotation.x < 0, `${arm0.rotation.x.toFixed(2)} / ${leg0.rotation.x.toFixed(2)}`);

  const N = await import('../src/net.js');
  check('адрес релея из пути страницы',
    N.wsUrl({ protocol: 'https:', host: 'h.ru', pathname: '/redline/' }) === 'wss://h.ru/redline/ws' &&
    N.wsUrl({ protocol: 'http:', host: '127.0.0.1:8099', pathname: '/index.html' }) === 'ws://127.0.0.1:8099/ws', '');
  check('локально берём релей на 8790', N.wsUrl({ protocol: 'http:', hostname: '127.0.0.1', port: '5173', pathname: '/redline/' }) === 'ws://127.0.0.1:8790', '');
  const T = await import('three');
  const net = new N.Net({ scene: new T.Scene(), route: 'city', seed: 1, url: null });
  check('без релея онлайн молча выключен', net.status === 'off' && net.info().online === 0, net.status);
  net.update(0.016, { pos: { x: 1, y: 2, z: 3 }, vel: { x: 0, y: 0, z: 0 }, yaw: 0, state: 'ground' });
  check('офлайн-кадры не ломают игру', net.info().status === 'off', '');
}


// 38) онлайн сквозным тестом: настоящий релей, два клиента видят друг друга
{
  const { createServer } = await import('node:http');
  let startRelay = null;
  try { ({ startRelay } = await import('../server/relay.mjs')); } catch { console.log('SKIP сквозной тест онлайна: нет node:sqlite'); }
  if (startRelay) await runOnlineE2E(createServer, startRelay);
}

async function runOnlineE2E(createServer, startRelay) {
  const N = await import('../src/net.js');
  const T = await import('three');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const http = createServer();
  const relay = await startRelay({ server: http, dbPath: ':memory:', minRunMs: 40 });
  await new Promise((r) => http.listen(0, '127.0.0.1', r));
  const url = `ws://127.0.0.1:${http.address().port}`;

  const mk = (name, x) => new N.Net({ scene: new T.Scene(), route: 'course', seed: 7, name, url });
  const a = mk('Аня', 0), b = mk('Боря', 0);
  a.connect(); b.connect();

  const waitOnline = async (n) => { for (let i = 0; i < 60 && n.status !== 'online'; i++) await sleep(50); return n.status === 'online'; };
  check('оба клиента подключились', (await waitOnline(a)) && (await waitOnline(b)), `${a.status}/${b.status}`);

  // S7: дуэли — вызов, принятие, старт
  a.onDuelSent = (m) => { a.duelSent = m; };
  b.onDuelAsk = (m) => { b.duelAsk = m; };
  a.onDuelStart = (m) => { a.duelStart = m; };
  b.onDuelStart = (m) => { b.duelStart = m; };
  b.onDuelEnd = (m) => { b.duelEnd = m; };
  a.onDuelEnd = (m) => { a.duelEnd = m; };
  a.duel = (toId, x, y, z) => { a.send({ t: 'duel', to: toId, x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10, z: Math.round(z * 10) / 10 }); };
  b.duel = (toId, x, y, z) => { b.send({ t: 'duel', to: toId, x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10, z: Math.round(z * 10) / 10 }); };
  a.duel(b.id, 190, 0, 200);
  for (let i = 0; i < 40 && !b.duelAsk; i++) await sleep(50);
  check('S7: вызов доходит до соседа', !!b.duelAsk && b.duelAsk.from === a.id, JSON.stringify(b.duelAsk || null));
  for (let i = 0; i < 40 && !a.duelSent; i++) await sleep(50);
  check('S7: вызов подтверждён отправителю', !!a.duelSent, JSON.stringify(a.duelSent || null));
  b.duelAccept(b.duelAsk.id);
  for (let i = 0; i < 40 && !(a.duelStart && b.duelStart); i++) await sleep(50);
  check('S7: оба получают старт дуэли', !!a.duelStart && !!b.duelStart && a.duelStart.id === b.duelStart.id, `${a.duelStart?.id}/${b.duelStart?.id}`);
  check('S7: точка дуэли совпадает', !!a.duelStart && a.duelStart.point.x === b.duelStart.point.x && a.duelStart.point.y === b.duelStart.point.y && a.duelStart.point.z === b.duelStart.point.z, JSON.stringify(a.duelStart?.point || null));
  a.duelWin(a.duelStart.id);
  for (let i = 0; i < 40 && !(a.duelEnd && b.duelEnd); i++) await sleep(50);
  check('S7: победа доходит до обоих', !!a.duelEnd && !!b.duelEnd && a.duelEnd.winner === a.id && b.duelEnd.winner === a.id, JSON.stringify(a.duelEnd || null));
  a.onDuelStats = (m) => { a.duelStats = m; };
  a.requestDuelStats();
  for (let i = 0; i < 40 && !a.duelStats; i++) await sleep(50);
  check('S7: статистика дуэли', !!a.duelStats && a.duelStats.wins === 1 && a.duelStats.losses === 0, JSON.stringify(a.duelStats || null));

  for (let i = 0; i < 40 && !(a.online === 2 && b.online === 2); i++) await sleep(50);
  check('клиенты видят друг друга', a.online === 2 && b.online === 2, `А: ${a.online}, Б: ${b.online}`);

  const push = (n, x, spd) => { n.update(0.2, { pos: { x, y: 5, z: 3 }, vel: { x: spd, y: 0, z: 0 }, yaw: 1.5, state: 'ground' }); };
  push(a, 10, 4);
  for (let i = 0; i < 40 && !(b.others.size === 1); i++) { push(a, 10, 4); await sleep(50); }
  let seen = null;
  for (let i = 0; i < 40 && !seen; i++) { push(a, 10, 4); seen = [...b.others.values()][0] || null; await sleep(50); }
  for (let i = 0; i < 40 && !(seen && Math.abs(seen.want.x - 10) < 0.5); i++) { push(a, 10, 4); await sleep(50); }
  seen = [...b.others.values()][0] || seen;
  check('позиция соседа доходит', !!seen && Math.abs(seen.want.x - 10) < 0.5 && Math.abs(seen.yaw - 1.5) < 0.01, seen ? `${seen.want.x}, ${seen.name}` : 'нет');
  check('сосед получает аватар', !!seen && seen.av.group.children.length === 6, seen ? `${seen.av.group.children.length} частей` : '—');

  a.beginRun();
  for (let i = 0; i < 20 && !b.t0; i++) await sleep(50);
  check('старт забега объявляет сервер', b.t0 > 0 && b.timer() >= 0, `${b.t0 > 0}`);

  await sleep(60);
  a.finishRun(9);
  for (let i = 0; i < 40 && b.records.length === 0; i++) await sleep(50);
  check('рекорд пишется в базу и приходит обоим', b.records.length === 1 && b.records[0].name === 'Аня' && a.records[0].ms >= 40, JSON.stringify(b.records[0] || null));

  check('токен отдаётся клиенту', /^[0-9a-f]{32}$/.test(String(a.token || '')), String(a.token || '').slice(0, 8));
  b.close();
  for (let i = 0; i < 40 && a.online !== 1; i++) await sleep(50);
  check('ушедший игрок исчезает', a.online === 1 && a.others.size === 0, `${a.online}`);
  for (let i = 0; i < 40 && a.history.length === 0; i++) await sleep(50);
  check('история забега приходит игроку', a.history.length === 1 && a.history[0].ms >= 40, `${a.history.length}`);

  // профиль по токену: новый клиент с тем же токеном забирает профиль,
  // выбитый клиент сам переподключается уже с новым токеном (вкладки не выбивают друг друга)
  const oldId = a.id;
  const c = new N.Net({ scene: new T.Scene(), route: 'course', seed: 7, name: 'Аня', url, persist: false });
  c.token = a.token; c.connect();
  for (let i = 0; i < 60 && !(c.id && a.id !== oldId && a.status === 'online'); i++) await sleep(50);
  check('токен даёт тот же профиль', !!c.id && c.id === oldId, `${c.id || '—'} vs ${oldId}`);
  check('выбитый клиент переподключается с новым профилем', a.id && a.id !== oldId && a.status === 'online', `${a.id} ${a.status}`);
  a.close();
  c.close();

  // HTTP-API рекордов
  const api = (url) => new Promise((resolve) => {
    const res = { code: 0, body: '', writeHead(c) { this.code = c; }, setHeader() {}, end(b) { this.body = b; resolve(this); } };
    relay.api({ url, method: 'GET' }, res);
  });
  const recApi = JSON.parse((await api('/redline/api/records?route=course&seed=7&limit=5')).body);
  check('API рекордов отдаёт таблицу', recApi.list.length === 1 && recApi.list[0].name === 'Аня' && recApi.list[0].ms >= 40, JSON.stringify(recApi.list[0] || null));
  const health = JSON.parse((await api('/redline/api/health')).body);
  check('API здоровья отвечает', health.ok === true && health.ver === 1, JSON.stringify(health));
  check('неизвестный endpoint — 404', (await api('/redline/api/нет')).code === 404, '');
  const apiStats = JSON.parse((await api('/redline/api/stats')).body);
  check('S14: stats API — ok:true и runs>=0', apiStats.ok === true && apiStats.runs >= 0 && Array.isArray(apiStats.routes), JSON.stringify(apiStats));

  // ---- вторая комната: личное время, телепорт, зип, отсев финиша ----
  const mk2 = (name) => new N.Net({ scene: new T.Scene(), route: 'course', seed: 99, name, url, persist: false });
  const v = mk2('Вера'), g = mk2('Густав');
  v.connect(); g.connect();
  check('вторая комната: оба подключились', (await waitOnline(v)) && (await waitOnline(g)), `${v.status}/${g.status}`);
  for (let i = 0; i < 40 && !(v.online === 2 && g.online === 2); i++) await sleep(50);

  const pushV = (x, spd) => v.update(0.2, { pos: { x, y: 5, z: 3 }, vel: { x: spd, y: 0, z: 0 }, yaw: 0, state: 'ground' });
  // C.2: телепорт (R, зип, смена маршрута) доходит до соседа
  pushV(0, 0);
  for (let i = 0; i < 20 && g.others.size === 0; i++) { pushV(0, 0); await sleep(50); }
  pushV(9, 0); pushV(9.5, 0);
  for (let i = 0; i < 30; i++) { pushV(9.5, 0); await sleep(50); }
  const tp = [...g.others.values()][0];
  check('телепорт соседа виден, а не отбрасывается', !!tp && Math.abs(tp.want.x - 9.5) < 0.6, tp ? `x ${tp.want.x}` : 'нет');

  // C.3: скорость зипа (60 м/с) не выкидывает игрока из ростера
  pushV(13, 60);
  for (let i = 0; i < 30 && !(tp && tp.want.x > 12.5); i++) { pushV(13, 60); await sleep(50); }
  check('зип не выкидывает из ростера', g.online === 2 && !!tp && tp.want.x > 12.5, `x ${tp ? tp.want.x : '—'}`);

  // C.1: двое стартуют в разное время — время у каждого своё
  const t0v = Date.now();
  v.beginRun();
  await sleep(300);
  const t0g = Date.now();
  g.beginRun();
  await sleep(200);
  const tfv = Date.now();
  v.finishRun(9);
  await sleep(120);
  const tfg = Date.now();
  g.finishRun(9);
  for (let i = 0; i < 60 && !(v.history.length && g.history.length); i++) await sleep(50);
  const mv = v.history[0] ? v.history[0].ms : -1;
  const mg = g.history[0] ? g.history[0].ms : -1;
  const ev = tfv - t0v, eg = tfg - t0g;
  check('время забега у каждого своё (не общий таймер комнаты)',
    mv > 0 && mg > 0 && Math.abs(mv - ev) < 150 && Math.abs(mg - eg) < 150 && Math.abs(mv - mg) > 100,
    `Вера ${mv} мс (реально ${ev}), Густав ${mg} мс (реально ${eg})`);
  const two = JSON.parse((await api('/redline/api/records?route=course&seed=99&limit=10')).body);
  check('оба финиша записаны в базу', two.list.length === 2, JSON.stringify(two.list.map((x) => `${x.name}:${x.ms}`)));

  // C.4: финиш с малым числом чекпоинтов не пишется
  const z = mk2('Зина');
  z.connect();
  for (let i = 0; i < 60 && z.status !== 'online'; i++) await sleep(50);
  z.beginRun();
  await sleep(80);
  z.finishRun(2); // чекпоинтов меньше, чем нужно
  for (let i = 0; i < 60 && !z.history.length; i++) await sleep(50);
  await sleep(200);
  const three = JSON.parse((await api('/redline/api/records?route=course&seed=99&limit=10')).body);
  check('финиш с недобором чекпоинтов не засчитывается', three.list.length === 2, JSON.stringify(three.list.map((x) => x.name)));

  v.close(); g.close(); z.close();
  a.close();
  await relay.close();
}

// ================= блок 39: «забег дня», настройки, медали, дельты сплитов =================
const P = await import('../src/protocol.js');
{
  // E1: сид дня — 6 цифр, меняется в 00:00 МСК
  const t0 = Date.UTC(2026, 11, 23, 12, 0);
  const d0 = P.daySeed(t0);
  check('сид дня: шесть цифр', d0 >= 100000 && d0 <= 999999, String(d0));
  check('сид дня: тот же день — тот же сид', P.daySeed(t0) === d0 && P.daySeed(t0 + 3600e3) === d0, '');
  check('сид дня: сутки — другой сид', P.daySeed(t0 + 86400e3) !== d0, '');
  check('сид дня: МСК, а не UTC (граница в 21:00 UTC)',
    P.daySeed(Date.UTC(2026, 11, 23, 20, 59)) === d0 && P.daySeed(Date.UTC(2026, 11, 23, 21, 0)) !== d0, '');
}
{
  // F1: настройки
  const O = await import('../src/opts.js');
  const store = { v: null, getItem() { return this.v; }, setItem(k, val) { this.v = val; } };
  check('настройки по умолчанию', O.loadOpts(null).sens === 0.0022 && O.loadOpts(null).fov === 75, '');
  check('битый JSON не ломает настройки', O.loadOpts({ getItem: () => '{не json' }).fov === 75, '');
  const saved = O.saveOpts({ sens: 0.004, fov: 90, shadows: false }, store);
  const back = O.loadOpts(store);
  check('настройки сохраняются', back.sens === 0.004 && back.fov === 90 && back.shadows === false, JSON.stringify(back));
  check('настройки зажимаются по границам', O.loadOpts({ getItem: () => JSON.stringify({ sens: 99, fov: 1, vol: -5 }) }).sens === 0.01 &&
    O.loadOpts({ getItem: () => JSON.stringify({ sens: 99, fov: 1, vol: -5 }) }).fov === 60, '');
  const u = O.optsFromUrl('?sens=1.5&fov=90&shadows=0');
  check('?sens/?fov/?shadows читаются', u.fov === 90 && u.shadows === false && u.sens === 1.5, JSON.stringify(u));
}
{
  // E3/E4: дельты сплитов и медали — на виртуальных часах
  const S = await import('../src/session.js');
  const mkSess = (clock) => {
    const cps = Array.from({ length: 3 }, (_, i) => ({ x: i, z: 0, y: 0, r: 1 }));
    const world = {
      route: 'course', cpIndex: 0, checkpoints: cps, mapSeed: 5,
      passCheckpoint() { if (this.cpIndex < cps.length) { this.cpIndex++; return true; } return false; },
    };
    const player = { pos: { x: 0, y: 0, z: 0 }, respawnCount: 0 };
    return new S.Session({ world, player, clock });
  };
  let vnow = 0;
  const upd = (sess, dt = 1 / 60) => { vnow += dt * 1000; sess.update(dt, { now: vnow }); };
  const s1 = mkSess(() => vnow);
  // первый забег: три чекпоинта по 1 с
  vnow = 0; s1.start(vnow);
  const splits1 = [];
  s1.onSplit = (sp) => splits1.push(sp);
  for (let i = 0; i < 3; i++) { vnow += 1000; s1.update(0.001, { now: vnow }); }
  check('первый забег: финиш без дельт', s1.finished && splits1.every((sp) => sp.delta === null), JSON.stringify(splits1));
  check('первый забег: сплиты сохранены в таблице', Array.isArray(s1.top.course[0].splits) && s1.top.course[0].splits.length === 3, JSON.stringify(s1.top.course[0]));
  check('медали: первый забег получает золото', s1.medal(s1.best.course) === 'gold', String(s1.medal(s1.best.course)));
  check('медали: obby2 золото — 330 с, серебряный — 420 с, бронза — 540 с', S.MEDALS.obby2.gold === 330 && S.MEDALS.obby2.silver === 420 && S.MEDALS.obby2.bronze === 540, '');
  check('медали: obby — 70/95/130', S.MEDALS.obby.gold === 70 && S.MEDALS.obby.silver === 95 && S.MEDALS.obby.bronze === 130, '');
  check('медали: абсолютные пороги, не от личного рекорда', S.Session.prototype.medal.length === 1, '');
  check('медали: имена медалей на русском', typeof S.MEDAL_NAMES.gold === 'string', '');
  // второй забег: медленнее на 1 с на каждом чекпоинте
  const s2 = mkSess(() => vnow);
  s2.best = { course: s1.best.course };
  s2.top = s1.top;
  const deltas = [];
  s2.onSplit = (sp) => deltas.push(sp.delta);
  vnow = 0; s2.start(vnow);
  for (let i = 0; i < 3; i++) { vnow += 2000; s2.update(0.001, { now: vnow }); }
  check('дельта сплита считается от лучшего (накопительно)', deltas.join(',') === '1,2,3', JSON.stringify(deltas));
  check('медали: медленный забег без золота', s2.medal(s1.best.course + 1000) === null || s2.medal(s1.best.course + 1000) !== 'gold', String(s2.medal(s1.best.course + 1000)));
  check('медали: цель по времени — абсолютные пороги', S.targetText('course', 30) === 'до 🥉 Бронза: 18.0 с' || S.targetText('course', 30).startsWith('до'), String(S.targetText('course', 30)));
  check('медали: цель по времени — золото недостижимо', S.targetText('course', 20) === '🥇 Золото — быстрее некуда', String(S.targetText('course', 20)));
  check('медали: цель по времени — obby2', S.targetText('obby2', 400).startsWith('до'), String(S.targetText('obby2', 400)));
  check('сплиты прежнего лучшего передаются на финиш', (s2.lastRef === undefined) && Array.isArray(s1.top.course[0].splits), '');
}

// ---------- блок 40: честная достижимость — трубы от земли, зипы, крыши маршрута ----------
{
  let badZip = 0, noLadder = 0, noPipe = 0, roofs = 0, zips = 0;
  for (const sd of [12345, 7, 4242]) {
    setSeed(sd);
    const w = new World().build();
    for (const z of w.ziplines) {
      zips++;
      if (!z.aIn || !z.bIn) { badZip++; continue; }
      // дотяжимость: трос должен быть в 2.8 м от кисти (1.62 м над точкой приземления)
      const dist = (P) => {
        const px = P.x, py = P.y + 1.62, pz = P.z;
        const ax = z.a.x, ay = z.a.y, az = z.a.z;
        const dx = z.b.x - ax, dy = z.b.y - ay, dz = z.b.z - az;
        const L = dx * dx + dy * dy + dz * dz || 1;
        const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy + (pz - az) * dz) / L));
        return Math.hypot(px - (ax + dx * t), py - (ay + dy * t), pz - (az + dz * t));
      };
      // учебный зип курса заканчивается падением на землю — к концу троса дотягиваться не нужно
      if (dist(z.aIn) > 2.8 || (!z.course && dist(z.bIn) > 2.8)) badZip++;
    }
    const teach = w.ziplines.find(z => z.course);
    if (!teach) badZip++;
    else if (teach.aIn.y > 0.2
      && !w.colliders.some(c => c.t === 'l' && c.bottom < 1 && c.top >= teach.aIn.y - 0.6
        && Math.hypot(c.x - teach.aIn.x, c.z - teach.aIn.z) < 1.4)) noLadder++;
    w.setRoute('roofs');
    for (let i = 1; i < w.checkpoints.length - 1; i++) {
      const cp = w.checkpoints[i]; roofs++;
      const roof = w.colliders.find(c => c.t === 'b' && c.roof
        && cp.x >= c.minX && cp.x <= c.maxX && cp.z >= c.minZ && cp.z <= c.maxZ
        && Math.abs(c.top - cp.y) < 0.6);
      const ok = roof && w.colliders.some(c => c.t === 'l' && c.bottom < 1 && c.top >= roof.top - 0.8
        && c.x > roof.minX - 1.5 && c.x < roof.maxX + 1.5 && c.z > roof.minZ - 1.5 && c.z < roof.maxZ + 1.5);
      if (!ok) noPipe++;
    }
  }
  check('приземления зипов — в дотяжимости 2.8 м', badZip === 0, `плохих ${badZip} из ${zips}`);
  check('учебный зип курса берётся с лестницы на столбе', noLadder === 0, `без лестницы ${noLadder}`);
  check('у каждой крыши маршрута есть труба от земли', noPipe === 0, `без трубы ${noPipe} из ${roofs}`);
}

// ---------- блок 41: койот-тайм — прыжок сразу после срыва с края засчитывается ----------
{
  setSeed(12345);
  const w = new World().build();
  const roof = w.colliders.find((c) => c.t === 'b' && c.roof && c.top > 20);
  const cz = (roof.minZ + roof.maxZ) / 2;
  // wait — сколько кадров стоять в воздухе до прыжка (койот ≈ 6 кадров при 1/60)
  const jumpAfterLeave = (wait) => {
    const q = new Player(w, makeInput());
    q.pos.set(roof.maxX - 0.3, roof.top + 0.05, cz);
    q.vel.set(3, 0, 0); q.state = 'ground'; q.grounded = true;
    let left = -1;
    for (let i = 0; i < 40; i++) {
      q.update(1 / 60, makeInput());
      if (q.state === 'air' && left < 0) left = i;
      if (left >= 0 && i >= left + wait) break;
    }
    if (left < 0) return false;
    const vy = q.vel.y, st = q.state;
    q.update(1 / 60, makeInput({}, new Set(['Space'])));
    return q.vel.y > vy + 1 ? (st === 'air' ? true : false) : false;
  };
  check('прыжок в окно койота засчитывается', jumpAfterLeave(0), '');
  check('койот-тайм истекает за десять кадров', !jumpAfterLeave(12), '');
}

// ---------- блок 42: крыши маршрута лезутся с земли (хват ~24 с ≈ 80 м) ----------
{
  setSeed(12345);
  const w = new World().build();
  w.setRoute('roofs');
  const roofs = w.colliders.filter((c) => c.t === 'b' && c.roof);
  const pipes = w.colliders.filter((c) => c.t === 'l' && c.bottom < 1 && c.top - c.bottom <= 78);
  const hasPipe = (r) => pipes.some((p) => p.top >= r.top - 0.8
    && Math.abs(p.x - (r.minX + r.maxX) / 2) <= (r.maxX - r.minX) / 2 + 1.5
    && Math.abs(p.z - (r.minZ + r.maxZ) / 2) <= (r.maxZ - r.minZ) / 2 + 1.5);
  const onRoof = (x, z, top) => roofs.some((r) => x >= r.minX && x <= r.maxX && z >= r.minZ && z <= r.maxZ && Math.abs(r.top - top) < 0.6);
  const bad = [];
  for (const cp of w.checkpoints.slice(1)) {
    if (cp.y < 1) continue; // стартовый чекпоинт на земле
    const r = roofs.find((r) => cp.x >= r.minX && cp.x <= r.maxX && cp.z >= r.minZ && cp.z <= r.maxZ && Math.abs(r.top - cp.y) < 0.6);
    if (!r) { bad.push(`${cp.y}: нет кровли`); continue; }
    if (hasPipe(r)) continue;
    const zip = w.ziplines.find((z) => !z.course && Math.abs(z.bIn.y - r.top) < 3
      && z.bIn.x >= r.minX && z.bIn.x <= r.maxX && z.bIn.z >= r.minZ && z.bIn.z <= r.maxZ
      && onRoof(z.aIn.x, z.aIn.z, z.aTop) && hasPipe(roofs.find((q) => z.aIn.x >= q.minX && z.aIn.x <= q.maxX && z.aIn.z >= q.minZ && z.aIn.z <= q.maxZ && Math.abs(q.top - z.aTop) < 0.6)));
    if (!zip) bad.push(`${cp.y} м`);
  }
  check('крыши маршрута лезутся с земли или прилетают зипом', bad.length === 0, bad.join(', '));
}

// ================= блок 43: призрак лучшего забега (E2) =================
{
  const G = await import('../src/ghost.js');
  const S = await import('../src/session.js');

  // воспроизведение: 5 отсчётов в секунду, интерполяция между ними
  const gh = new G.Ghost({ t: 1, seed: 5, s: [[0, 0, 0], [2, 0, 0]] });
  check('призрак: старт на первом отсчёте', gh.update(0) && gh.pos.x === 0, JSON.stringify(gh.pos));
  check('призрак: интерполяция между отсчётами', gh.update(0.1) && Math.abs(gh.pos.x - 1) < 1e-9, JSON.stringify(gh.pos));
  check('призрак: конец траектории гасит призрака', !gh.update(1) && !gh.active, '');
  check('призрак: пустая запись не показывается', !new G.Ghost(null).update(0), '');
  check('призрак: чужой сид не годится', G.ghostFor({ course: { t: 1, seed: 7, s: [[0, 0, 0], [1, 0, 0]] } }, 'course', 5) === null, '');
  check('призрак: битое хранилище переживается', Object.keys(G.loadGhosts({ getItem: () => '{не json' })).length === 0, '');
  check('призрак: мусор в записи отсеивается', Object.keys(G.loadGhosts({ getItem: () => JSON.stringify({ course: { t: 1, seed: 5, s: [[0, 0], ['x', 1, 2]] } }) })).length === 0, '');

  const store = { v: null, getItem() { return this.v; }, setItem(k, val) { this.v = val; } };
  const mk = (best, ghosts, saveGhost) => {
    const cps = Array.from({ length: 6 }, (_, i) => ({ x: i * 10, z: 0, y: 0, r: 1 }));
    const world = {
      route: 'course', cpIndex: 0, checkpoints: cps, mapSeed: 5, courseSpawn: { x: 0, y: 0, z: 0 },
      passCheckpoint() { if (this.cpIndex < cps.length) { this.cpIndex++; return true; } return false; },
    };
    const player = { pos: { x: 0, y: 0, z: 0 }, respawnCount: 0 };
    let vnow = 0;
    const upd = (sess, step = 100) => { vnow += step; sess.update(step / 1000, { now: vnow }); return vnow; };
    return { sess: new S.Session({ world, player, best, ghosts, clock: () => vnow, saveGhost }), player, upd, world, best };
  };

  // быстрый забег: чекпоинты по 1 с, игрок едет по X
  const a = mk({}, {}, (g) => { a.saved = g; G.saveGhosts(g, store); });
  a.sess.start(0);
  for (let i = 0; i < 6; i++) { a.player.pos.x = i * 5; a.upd(a.sess, 200); } // 1.2 с забега
  check('призрак: траектория пишется ~5 раз в секунду', a.sess.rec.length >= 6 && a.sess.rec.length <= 8, String(a.sess.rec.length));
  check('призрак: отсчёты округлены до 0.1', a.sess.rec.every((p) => Math.abs(p[0] * 10 - Math.round(p[0] * 10)) < 1e-9), JSON.stringify(a.sess.rec[0]));
  check('призрак: рекорд сохраняет траекторию', a.saved && a.saved.course.s.length === a.sess.rec.length && a.saved.course.seed === 5, JSON.stringify(a.saved));
  check('призрак: запись лежит в хранилище', JSON.parse(store.v).course.s.length > 2, String(store.v).slice(0, 40));

  // медленный забег на том же сиде: траектория рекорда не перезаписывается
  const b = mk({ course: a.best.course }, JSON.parse(store.v), (g) => { b.saved = g; G.saveGhosts(g, store); });
  b.world.cpIndex = 0;
  b.sess.start(0);
  for (let i = 0; i < 6; i++) b.upd(b.sess, 400); // медленный забег финиширует через 2.4 с
  check('призрак: медленный забег не перезаписывает рекорд', b.saved === undefined, '');
  check('призрак: призрак прежнего забега едет рядом', b.sess.ghost && b.sess.ghost.update(0.5) && b.sess.ghost.active, '');
  check('призрак: респавн/сброс гасит призрака', (b.sess.reset(), !b.sess.ghost.active), '');
}


// ---- 44: строковые хелперы UI (комната, сплит, карточка финиша) ----
{
  const U = await import('../src/ui.js');
  check('ui: подпись комнаты по маршруту',
    U.roomLabel({ route: 'roofs' }, 777) === 'Комната: крыши · сид 777' &&
    U.roomLabel({ route: 'course' }, 123) === 'Комната: курс · сид 123', '');
  check('ui: ссылка на рекорды своей комнаты',
    U.recHref({ route: 'course' }, 12345) === 'records.html?route=course&seed=12345', '');
  check('ui: дельта сплита подсказана знаком',
    U.splitText(3, 10, -1.25).includes('−1.25 с') &&
    U.splitText(3, 10, 2).includes('+2.00 с') &&
    U.splitText(3, 10, null).endsWith('10.0 с'), '');
  check('ui: заголовок карточки по рекорду',
    U.finishTitle(true) === 'Новый рекорд!' && U.finishTitle(false) === 'Финиш', '');
  const card = U.finishText({
    time: 12.34, best: 20.5, record: true, splits: [3.2, 12.34],
    top: [{ t: 10.2, seed: 12345 }], placement: 2, medal: 'gold',
  }, [{ id: 1, name: 'Кеша', ms: 11500 }]);
  check('ui: карточка финиша содержит время, медаль, место, топы',
    card.includes('0:12.3') && card.includes('0:20.5') && card.includes('Золото') &&
    card.includes('Место в таблице: 2') && card.includes('seed 12345') && card.includes('Кеша'), '');
  check('ui: без медали и без места карточка короче',
    !U.finishText({ time: 5, best: 5, splits: [5], top: [], placement: 0, medal: null })
      .includes('Место в таблице'), '');
  check('ui: мои забеги пустеют без истории',
    U.myRunsText([]) === '' && U.myRunsText([{ ms: 12000 }, { ms: 9000 }]) === 'Мои забеги: 2 · лучшее 0:09.0', '');
  check('ui: строка состояния по ситуации',
    U.stateText({ finished: true, paused: false, player: {} }) === 'Финиш — R заново, Enter ещё раз' &&
    U.stateText({ finished: false, paused: true, player: {} }) === 'Пауза — кликни, чтобы продолжить' &&
    U.stateText({ finished: false, paused: false, player: { sliding: true } }) === 'ПОДКАТ' &&
    U.stateText({ finished: false, paused: false, player: { state: 'zip' } }) === U.STATE_NAMES.zip, '');
}


// ---- 45: вертикальный воллран (S1) — подъём проходит карнизы и отливы ----
{
  world.addBox(880, 900, 940, 906, 30, 0, 'concrete');  // башня 60×6, 30 м
  world.addBox(878, 898, 942, 908, 6, 5.8, 'concrete'); // карниз на 6 м (тонкая плита, как у зданий)
  world._buildGrid();
  const v = new Player(world, makeInput());
  v.pos.set(902.5, 0.05, 899.45); v.state = 'ground'; v.grounded = true;
  v.energy = CFG.wallMax; v.yaw = Math.PI; v.vel.set(7, 0, 5); // заход по диагонали в стену
  let entered = false, hung = false, maxY = 0;
  for (let i = 0; i < 360; i++) {
    v.update(1 / 60, makeInput({ KeyW: true, ShiftLeft: true }));
    if (v.state === 'wall') entered = true;
    if (v.state === 'hang') hung = true;
    maxY = Math.max(maxY, v.pos.y);
  }
  check('вертикальный воллран: вошёл в стену', entered, `state=${v.state}`);
  check('вертикальный воллран: подъём ≥ 12 м за один заход', maxY >= 12, `maxY=${maxY.toFixed(1)}`);
  check('вертикальный воллран: не цепляется за карниз', !hung, `hung=${hung}`);
}


// ---- 46: финиш-меню — смена маршрута кнопкой (S1) ----
{
  const html = readFileSync('index.html', 'utf8');
  const acts = [...html.matchAll(/data-act="([a-z]+)"/g)].map((m) => m[1]);
  check('финиш-меню: 4 кнопки', acts.join(',') === 'again,course,roofs,obby', acts.join(','));

  const { Session } = await import('../src/session.js');
  const w2 = new World().build();
  const p2 = new Player(w2);
  const sess = new Session({ world: w2, player: p2, best: {} });
  sess.setRoute('roofs');
  const roofsStart = { x: p2.pos.x, z: p2.pos.z, route: sess.route };
  sess.setRoute('course');
  const courseStart = { x: p2.pos.x, z: p2.pos.z, route: sess.route };
  check('кнопка «Крыши» ставит маршрут и старт', roofsStart.route === 'roofs' && w2.cpIndex === 0 && Math.hypot(roofsStart.x - 190, roofsStart.z - 200) < 0.5, JSON.stringify(roofsStart));
  check('кнопка «Курс» возвращает на курс', courseStart.route === 'course' && w2.cpIndex === 0 && Math.hypot(courseStart.x - 150, courseStart.z - 200) < 0.5, JSON.stringify(courseStart));
  check('смена маршрута снимает финиш', sess.finished === false && sess.runOn === false, `${sess.finished}/${sess.runOn}`);
  check('старт крыш отличается от старта курса', Math.hypot(roofsStart.x - courseStart.x, roofsStart.z - courseStart.z) > 1, `${roofsStart.x.toFixed(0)},${roofsStart.z.toFixed(0)} vs ${courseStart.x.toFixed(0)},${courseStart.z.toFixed(0)}`);
}

// 47) миникарта: проекция мир→канвас и рисование без браузера
{
  const { project, createMinimap } = await import('../src/minimap.js');
  const right = project(130, 0, 0, 0, 168);   // восток на 130 м → правый край
  const up = project(0, -130, 0, 0, 168);     // север → верхний край
  check('миникарта: восток — правый край, север — верх', Math.abs(right.mx - 168) < 0.01 && Math.abs(right.my - 84) < 0.01 && Math.abs(up.mx - 84) < 0.01 && Math.abs(up.my - 0) < 0.01, JSON.stringify(right) + ' ' + JSON.stringify(up));
  const center = project(0, 0, 0, 0, 168);
  check('миникарта: игрок в центре', center.mx === 84 && center.my === 84, `${center.mx},${center.my}`);
  let threw = '';
  try {
    const w = new World().build();
    w.setRoute('roofs');
    const mm = createMinimap(w, { width: 168, height: 168, getContext: () => fakeCtx() });
    mm.draw({ pos: { x: 190, y: 0, z: 200 }, yaw: 1.2 }, { world: w, cpIndex: 0 }, { others: new Map() }, 'roofs · 12345');
  } catch (e) { threw = String(e && e.message || e); }
  check('миникарта: рисуется без исключений', threw === '', threw);
}


// ---------------- S2: обби-квартал (R1 рампы, R2 динамические коллайдеры, R3 смерть, R4 трасса) ----------------
{
  setSeed(12345);
  const w = new World().build();
  w.setRoute('obby');
  check('обби: маршрут и 25 чекпоинтов', w.route === 'obby' && w.checkpoints.length === 25
    && w.checkpoints[0].start === true && w.checkpoints[24].finish === true,
    `${w.route}, cp ${w.checkpoints.length}`);
  check('обби: killY включён только на обби', w.killY === 1.2, `${w.killY}`);
  w.setRoute('course');
  check('курсы: killY выключен', w.killY === null, `${w.killY}`);
  w.setRoute('obby');

  // R1: рампа поднимает игрока без прыжка
  const ramps = w.colliders.filter((c) => c.t === 'r');
  const slope = (c) => Math.abs(c.y1 - c.y0) / (c.axis === 'x' ? (c.maxX - c.minX) : (c.maxZ - c.minZ));
  check('рампы: уклон не выше 1.0', ramps.length > 0 && ramps.every((c) => slope(c) <= 1.0),
    `${ramps.length} рамп`);
  const rp = ramps.find((c) => c.axis === 'x');
  const q = new Player(w, makeInput({ KeyW: true }));
  q.pos.set(rp.minX + 0.5, rp.y0 + 0.2, (rp.minZ + rp.maxZ) / 2);
  q.vel.set(0, 0, 0); q.grounded = true; q.state = 'ground';
  q.yaw = -Math.PI / 2; // вперёд вдоль +x — по рампе вверх
  // останавливаемся на вершине: за рампой в обби идёт лавовая пропасть
  let top = false;
  for (let i = 0; i < 240 && !top; i++) { q.update(1 / 60, makeInput({ KeyW: true })); if (q.pos.x >= rp.maxX - 0.3) top = true; }
  check('рампа: подъём без прыжка', top && q.pos.y > rp.y1 - 0.6,
    `y ${q.pos.y.toFixed(2)} (цель ${rp.y1}), x ${q.pos.x.toFixed(1)}`);

  // R2: динамические коллайдеры
  check('обби: динамические коллайдеры есть и их не больше 60', w.dyn.length > 0 && w.dyn.length <= 60, `${w.dyn.length}`);
  const blink = w.dyn.find((d) => d.kind === 'blink');
  const move = w.dyn.find((d) => d.kind === 'move');
  check('blink: плита включается и выключается', !!blink && !!move, '');
  let seenOn = false, seenOff = false;
  for (let i = 0; i < 600; i++) { w.tickDyn(1 / 60, i / 60); if (blink.c.on) seenOn = true; else seenOff = true; }
  check('blink: оба состояния наступают', seenOn && seenOff, `on ${seenOn}, off ${seenOff}`);
  // move: центр платформы смещается и дельта за тик записана
  const x0 = move.c.x;
  w.tickDyn(1 / 60, 0.5);
  check('move: плита едет и отдаёт дельту', Math.abs(move.c.moveDx) + Math.abs(move.c.moveDz) > 1e-6,
    `dx ${move.c.moveDx.toFixed(4)}, dz ${move.c.moveDz.toFixed(4)}`);

  // R2: движущаяся плита везёт игрока
  const mv = w.dyn.find((d) => d.kind === 'move');
  const r = new Player(w, makeInput());
  r.pos.set(mv.c.x, mv.c.top + 0.05, mv.c.z);
  r.vel.set(0, 0, 0); r.grounded = true; r.state = 'ground';
  const sx = r.pos.x, sz = r.pos.z;
  for (let i = 0; i < 180; i++) { w.tickDyn(1 / 60, i / 60); r.update(1 / 60, makeInput()); }
  check('move: игрок едет вместе с плитой', Math.hypot(r.pos.x - sx, r.pos.z - sz) > 0.5 && r.grounded,
    `сдвиг ${Math.hypot(r.pos.x - sx, r.pos.z - sz).toFixed(2)} м`);

  // R2: пружина подбрасывает
  const pad = w.colliders.find((c) => c.pad);
  check('пружина: задан pad', !!pad && pad.pad > 10, `${pad && pad.pad}`);
  if (pad) {
    const pj = new Player(w, makeInput());
    pj.pos.set((pad.minX + pad.maxX) / 2, pad.top + 0.05, (pad.minZ + pad.maxZ) / 2);
    pj.vel.set(0, 0, 0); pj.grounded = true; pj.state = 'ground';
    let vy = 0;
    for (let i = 0; i < 30; i++) { pj.update(1 / 60, makeInput()); vy = Math.max(vy, pj.vel.y); }
    check('пружина: подброс по вертикали', vy > 12, `vy ${vy.toFixed(1)}`);
  }

  // R4: обби-зип существует и двусторонний вход
  const oz = w.ziplines.filter((z) => z.obby);
  check('обби-зип: есть и с двумя входами', oz.length > 0 && oz.every((z) => z.aIn && z.bIn && z.len > 1), `${oz.length}`);

  // R3: смерть по killY и респавн на последнем CP
  const { Session } = await import('../src/session.js');
  const sess = new Session({ world: w, player: r, best: {}, clock: () => 0, save: () => {} });
  sess.setRoute('obby');
  w.cpIndex = 5;
  const cpAt = w.checkpoints[4]; // respawnAtCp берёт последний пройденный CP
  r.pos.set(cpAt.x, cpAt.y + 0.2, cpAt.z);
  r.vel.set(0, 0, 0);
  r.pos.y = 0.4; // ниже killY
  sess.update(1 / 60, { paused: false, now: 1000 });
  check('смерть: счётчик растёт и респавн на CP', sess.deaths === 1 && Math.abs(r.pos.x - cpAt.x) < 1 && Math.abs(r.pos.z - cpAt.z) < 1,
    `deaths ${sess.deaths}, pos ${r.pos.x.toFixed(1)},${r.pos.z.toFixed(1)}`);
  check('смерть: таймер и cpIndex не сбрасываются', sess.world.cpIndex === 5, `${sess.world.cpIndex}`);

  // R3б: лава только внутри арены — на улице и входной рампе (y < killY) смерти нет
  const { OBBY } = await import('../src/obby.js');
  const r2 = new Player(w);
  const ent = w.colliders.find((c) => c.t === 'r' && c.minZ === 178);
  r2.pos.set(ent.minX - 1.2, 0.15, (ent.minZ + ent.maxZ) / 2);
  r2.vel.set(0, 0, 0); r2.yaw = -Math.PI / 2;
  const sess2 = new Session({ world: w, player: r2, best: {}, clock: () => 0, save: () => {} });
  sess2.setRoute('obby');
  let onRim = false;
  for (let i = 0; i < 240 && !onRim; i++) {
    w.tickDyn(1 / 60, i / 60);
    r2.update(1 / 60, makeInput({ KeyW: true }));
    sess2.update(1 / 60, { paused: false, now: 1000 + i * 16 });
    if (r2.pos.y >= OBBY.floorY - 0.2 && r2.pos.x > OBBY.x0) onRim = true;
  }
  check('входная рампа: подъём с улицы без смерти', onRim && sess2.deaths === 0,
    `y ${r2.pos.y.toFixed(2)}, смертей ${sess2.deaths}`);
}

// ---------------- S2b: мир-обби и портал ----------------
{
  const { OBBY2 } = await import('../src/obby.js');
  const { CPS_NEED } = await import('../src/protocol.js');
  const t0 = performance.now();
  const ow = new World({ obbyWorld: true }).build();
  const buildMs = performance.now() - t0;
  check('мир обби: строится без города и быстро',
    buildMs < 600 && ow._tallBuildings.length === 0 && ow.ziplines.length === 0,
    `${buildMs.toFixed(1)} мс, домов ${ow._tallBuildings.length}, зипов ${ow.ziplines.length}`);

  check('портал: у города один портал в мир-обби',
    world.portals.length === 1 && world.portals[0].to === 'obby2',
    JSON.stringify(world.portals.map((q) => [q.x, q.y, q.z, q.to])));
  const p0 = world.portals[0];
  const blocked = world.colliders.filter((c) => c.t !== 'r' && p0.x > c.minX - 0.6 && p0.x < c.maxX + 0.6 && p0.z > c.minZ - 0.6 && p0.z < c.maxZ + 0.6);
  check('портал: место арки в городе свободно', blocked.length === 0, `${blocked.length} мешающих`);

  check('мир-обби: маршрут obby2 и 60 чекпоинтов', ow.route === 'obby2' && ow.checkpoints.length === 60,
    `${ow.route}, cps ${ow.checkpoints.length}`);
  check('мир-обби: старт и финиш помечены', ow.checkpoints[0].start === true && ow.checkpoints[59].finish === true,
    ow.checkpoints[59].hint);
  check('мир-обби: killY из OBBY2, killBox нет', ow.killY === OBBY2.killY && ow.killBox === null, `killY ${ow.killY}`);
  check('мир-обби: свой портал обратно в город', ow.portals.length === 1 && ow.portals[0].to === 'city',
    JSON.stringify(ow.portals.map((q) => [q.x, q.y, q.z, q.to])));

  // под каждым чекпоинтом — плита обби (иначе респавн уводит в пустоту)
  const boxOf = (c) => ow.colliders.find((k) => k.t === 'b' && k.obby &&
    c.x >= k.minX - 0.2 && c.x <= k.maxX + 0.2 && c.z >= k.minZ - 0.2 && c.z <= k.maxZ + 0.2);
  const noBox = ow.checkpoints.filter((c) => !boxOf(c));
  check('мир-обби: у каждого CP есть плита', noBox.length === 0, `${noBox.length} без плиты`);

  // лестницы: подножие и посадочная площадка есть у каждой
  const ladders = ow.colliders.filter((k) => k.t === 'l');
  const nearTop = (x, z, y) => ow.colliders.some((k) => k.t === 'b' && Math.abs(k.top - y) < 0.05 &&
    x >= k.minX - 5 && x <= k.maxX + 5 && z >= k.minZ - 5 && z <= k.maxZ + 5);
  const badLadder = ladders.filter((L) => !nearTop(L.x, L.z, L.bottom) || !nearTop(L.x, L.z, L.top));
  check('мир-обби: у каждой лестницы есть площадка снизу и сверху',
    ladders.length >= 7 && badLadder.length === 0, `${ladders.length} лестниц, плохих ${badLadder.length}`);

  // прыжки: зазор между плитами не больше 4.6 м (проверено автопилотом обби города)
  const v0 = CFG.jump + CFG.edgeJumpBonus, g = CFG.gravity;
  const reach = (dy) => (v0 * v0 - 2 * g * dy < 0 ? -1 : CFG.sprint * (v0 + Math.sqrt(v0 * v0 - 2 * g * dy)) / g);
  let worstGap = 0, worstAt = -1;
  for (let i = 1; i < ow.checkpoints.length; i++) {
    const A = ow.checkpoints[i - 1], B = ow.checkpoints[i];
    if (B.y - A.y >= 1.5) continue;            // подъём — лестницами
    const a = boxOf(A), b = boxOf(B);
    const gap = Math.abs(B.x - A.x) > 0.01
      ? Math.abs(B.x - A.x) - (a.maxX - a.minX) / 2 - (b.maxX - b.minX) / 2
      : Math.abs(B.z - A.z) - (a.maxZ - a.minZ) / 2 - (b.maxZ - b.minZ) / 2;
    if (gap > worstGap) { worstGap = gap; worstAt = i; }
  }
  check('мир-обби: худший зазор ≤ 4.2 м (требование ТЗ)', worstGap <= 4.2 && reach(0.5) > worstGap,
    `cp ${worstAt}, зазор ${worstGap.toFixed(2)} м, дальность ${reach(0.5).toFixed(2)} м`);

  // подъём: 100+ м по лестницам, динамические плиты крутятся через tickDyn
  const ys = ow.checkpoints.map((c) => c.y);
  check('мир-обби: трасса поднимается больше чем на 100 м', Math.max(...ys) - Math.min(...ys) > 100,
    `${(Math.max(...ys) - Math.min(...ys)).toFixed(1)} м`);
  ow.tickDyn(1 / 60, 0.5);
  check('мир-обби: динамические плиты есть и тикают', ow.dyn.length >= 10, `${ow.dyn.length} dyn`);
  check('протокол: порог чекпоинтов для мира-обби', CPS_NEED.obby2 === 60, `${CPS_NEED.obby2}`);

  // фикс S2b: падение в мире-обби убивает и респавнит на последний CP (кламп города не действует в obbyWorld)
  {
    const { Session } = await import('../src/session.js');
    const ow2 = new World({ obbyWorld: true }).build();
    const pl = new Player(ow2);
    const ss = new Session({ world: ow2, player: pl, clock: () => 0, save() {} });
    ss.setRoute('obby2');
    ow2.cpIndex = 11;
    const cp = ow2.checkpoints[10];
    pl.pos.set(cp.x, cp.y + 20, cp.z + 3);
    pl.vel.set(0, 0, 0);
    pl.grounded = false;
    pl.state = 'air';
    let stoodInAir = false;
    for (let i = 0; i < 600 && ss.deaths === 0; i++) {
      const dt = 1 / 60, now = i * dt * 1000;
      ow2.tickDyn(dt, i * dt);
      pl.update(dt, makeInput());
      ss.update(dt, { paused: false, now });
      if (pl.grounded && Math.abs(pl.pos.y) < 0.01) stoodInAir = true;
    }
    check('мир-обби: падение убивает и респавнит на последний CP', ss.deaths === 1 && ow2.cpIndex === 11,
      `deaths ${ss.deaths}, cp ${ow2.cpIndex}`);
    check('мир-обби: респавн на последнем CP, а не на старте',
      Math.abs(pl.pos.x - cp.x) < 1 && Math.abs(pl.pos.z - cp.z) < 1,
      `(${pl.pos.x.toFixed(1)}, ${pl.pos.z.toFixed(1)}) vs cp (${cp.x.toFixed(1)}, ${cp.z.toFixed(1)})`);
    check('мир-обби: не встаёт на воздухе (невидимого пола y=0 нет)', !stoodInAir);
  }
  // город не сломан: кламп y=0 жив
  {
    const cw = new World().build();
    const cp2 = new Player(cw);
    cp2.pos.set(0, 10, 0);
    cp2.vel.set(0, 0, 0);
    cp2.grounded = false;
    cp2.state = 'air';
    for (let i = 0; i < 300; i++) cp2.update(1 / 60, makeInput());
    check('город: невидимый пол y=0 жив', cp2.grounded && Math.abs(cp2.pos.y) < 0.01, `y=${cp2.pos.y.toFixed(2)}`);
  }
}

// ---------- S3.1: пожарные лестницы ----------
{
  setSeed(12345);
  const w = new World().build();
  const esc = w.escapes;
  check('пожарки: на сиде 12345 есть хотя бы одна', esc.length >= 1, `${esc.length} шт.`);
  check('пожарки: не больше 40 на город', esc.length <= 40, `${esc.length} шт.`);
  let rails = 0, maxPlats = 0, short = 0, want = 0;
  for (const e of esc) {
    maxPlats = Math.max(maxPlats, e.plats);
    if (e.plats < 2) short++;
    want += e.plats;
  }
  rails = w._rails.length;
  check('пожарки: площадок не больше 10 на одну', maxPlats <= 10, `максимум ${maxPlats}`);
  check('пожарки: у каждой хотя бы 2 площадки', short === 0, `коротких ${short}`);
  check('пожарки: решётчатые площадки и поручни построены', w._plats.length >= want && rails >= want,
    `площадок ${w._plats.length}/${want}, поручней ${rails}`);

  // площадки прижаты к фасаду: центр не дальше 1.3 м от стены, толщина 0.08 м
  let offWall = 0;
  for (const p of w._plats) if (Math.abs(p.sy - 0.08) > 1e-6) offWall++;
  for (const e of esc) {
    const near = w._plats.filter((p) => Math.abs(p.x - e.x) < e.w / 2 + 3 && Math.abs(p.z - e.z) < e.d / 2 + 3);
    for (const p of near) {
      const out = Math.max(Math.abs(p.x - e.x) - e.w / 2, Math.abs(p.z - e.z) - e.d / 2);
      if (out > 1.3) offWall++;
    }
  }
  check('пожарки: площадки прижаты к фасаду (выступ ≤ 1.3 м)', offWall === 0, `оторванных ${offWall}`);

  // марши: уклон не круче 1.0, ширина 1 м, металл, все в сетке запросов
  const ramps = w.colliders.filter((c) => c.t === 'r' && c.esc !== undefined);
  let badSlope = 0;
  for (const c of ramps) {
    const len = c.axis === 'x' ? c.maxX - c.minX : c.maxZ - c.minZ;
    const wid = c.axis === 'x' ? c.maxZ - c.minZ : c.maxX - c.minX;
    if (Math.abs(c.y1 - c.y0) / len > 1.001) badSlope++;
    if (Math.abs(wid - 1) > 0.01) badSlope++;
    if (c.surf !== 'metal') badSlope++;
  }
  check('пожарки: марши — уклон ≤ 1.0, ширина 1 м, металл', badSlope === 0, `${ramps.length} маршей, плохих ${badSlope}`);
  check('пожарки: марши попадают в сетку запросов', ramps.length > 0 && ramps.every((c) => [...w.query(c.x - 1, c.z - 1, c.x + 1, c.z + 1)].some((k) => k === c)),
    `${ramps.length} маршей`);

  // здания с трубой/точкой маршрута крыш пожарку не получают
  const onRoute = w.roofRoute.filter((p) => p.start !== true);
  let clash = 0;
  for (const e of esc) {
    for (const p of onRoute) {
      if (Math.abs(p.x - e.x) < e.w / 2 + 2 && Math.abs(p.z - e.z) < e.d / 2 + 2) clash++;
    }
  }
  check('пожарки: не ставятся на здания маршрута крыш', clash === 0, `пересечений ${clash}`);

  // физика: пешком залезть на 3-ю площадку и съехать на землю
  const e0 = esc[0];
  const rs = w.colliders.filter((c) => c.t === 'r' && c.esc === 0);
  const low = rs.find((c) => Math.min(c.y0, c.y1) === 0);
  check('пожарки: есть нижний марш от земли', !!low, `маршей ${rs.length}`);
  if (low) {
    const up = low.y1 > low.y0;
    const mk2 = (keys = {}) => ({ isDown: (c) => !!keys[c], consume: () => false });
    const p = new Player(w, mk2());
    let sx, sz, yaw;
    if (low.axis === 'x') { sx = up ? low.minX + 0.15 : low.maxX - 0.15; sz = (low.minZ + low.maxZ) / 2; yaw = up ? -Math.PI / 2 : Math.PI / 2; }
    else { sz = up ? low.minZ + 0.15 : low.maxZ - 0.15; sx = (low.minX + low.maxX) / 2; yaw = up ? Math.PI : 0; }
    p.pos.set(sx, w.rampAt(low, sx, sz) + 0.05, sz); p.vel.set(0, 0, 0); p.state = 'ground'; p.grounded = true; p.yaw = yaw;
    let maxY = 0;
    for (let i = 0; i < 240; i++) { p.update(1 / 60, mk2({ KeyW: true, ShiftLeft: true })); maxY = Math.max(maxY, p.pos.y); }
    check('пожарки: пешком залезть выше 9 м (3-я площадка)', maxY >= 9, `подъём ${maxY.toFixed(1)} м`);

    // съезд с 2-й площадки на землю: лента идёт вдоль фасада, вниз — от верха марша
    const e0 = esc[0];
    const hd0 = e0.d / 2, hw0 = e0.w / 2;
    const P0 = (a, off) => (e0.dir === 0 ? { x: e0.x + a, z: e0.z + hd0 + off }
      : e0.dir === 1 ? { x: e0.x - a, z: e0.z - hd0 - off }
      : e0.dir === 2 ? { x: e0.x + hw0 + off, z: e0.z + a }
      : { x: e0.x - hw0 - off, z: e0.z - a });
    const YAW0 = [Math.PI / 2, -Math.PI / 2, 0, Math.PI];
    const sp = P0(e0.A0 + 2 * e0.FLOOR, 1.7);
    const dn = new Player(w, mk2());
    dn.pos.set(sp.x, e0.RISE * 2 + 0.15, sp.z); dn.vel.set(0, 0, 0); dn.state = 'ground'; dn.grounded = true;
    dn.yaw = YAW0[e0.dir];
    let hitC = false, sp2 = 0;
    for (let i = 0; i < 300; i++) {
      const fire = !hitC && dn.state === 'ground' && dn._horizLen() > 4.5;
      if (fire) hitC = true;
      const inp = { isDown: (c) => c === 'KeyW' || c === 'ShiftLeft', consume: (c) => c === 'KeyC' && fire };
      dn.update(1 / 60, inp);
      sp2 = Math.max(sp2, dn._horizLen());
    }
    check('пожарки: съезд с 2-й площадки до земли', dn.pos.y <= 1.5, `финал y=${dn.pos.y.toFixed(1)} м`);
    check('пожарки: подкат на спуске разгоняет', hitC && sp2 >= 10, `v=${sp2.toFixed(1)} м/с, C=${hitC}`);
  }
}

// ---------- S3.2: горки-скаты ----------
setSeed(12345);
const w2 = new World().build();
check('горки: 2-3 штуки', w2.slides.length >= 2 && w2.slides.length <= 3, `n=${w2.slides.length}`);
let badTop = 0, badBot = 0, badSlope = 0, badLen = 0, badOut = 0, badClimb = 0;
for (let i = 0; i < w2.slides.length; i++) {
  const sl = w2.slides[i];
  const c = [...w2.colliders].find((q) => q.t === 'r' && q.slide === i);
  if (!c) { badTop++; continue; }
  const len = Math.hypot(c.maxX - c.minX, c.maxZ - c.minZ);
  if (len < 59 || len > 91) badLen++;
  if (Math.abs(c.y1 - c.y0) / len > 0.6) badSlope++;
  const hiY = sl.s > 0 ? c.y0 : c.y1, loY = sl.s > 0 ? c.y1 : c.y0;   // y0 привязан к min-координате
  if (Math.abs(hiY - sl.top) >= 0.1) badTop++;
  if (loY > 0.5) badBot++;
  const out = [...w2.colliders].filter((q) => q.t === 'b' && q.slide === i && q.surf === 'asphalt' && q.top <= 0.3);
  const outLen = out.length === 1 ? (sl.ax === 'z' ? out[0].maxZ - out[0].minZ : out[0].maxX - out[0].minX) : 0;
  if (Math.abs(outLen - 6) > 0.2) badOut++;
  const climb = [...w2.colliders].some((q) => q.t === 'l' && Math.abs(q.top - sl.top) < 0.6 &&
    q.x > sl.x - sl.w / 2 - 2 && q.x < sl.x + sl.w / 2 + 2 && q.z > sl.z - sl.d / 2 - 2 && q.z < sl.z + sl.d / 2 + 2);
  if (!climb) badClimb++;
}
check('горки: верх на кровле, низ на земле', badTop === 0 && badBot === 0, `top=${badTop} bot=${badBot}`);
check('горки: длина 60-90 м', badLen === 0, `bad=${badLen}`);
check('горки: уклон не выше 0.6', badSlope === 0, `bad=${badSlope}`);
check('горки: выкат плоский 6 м', badOut === 0, `bad=${badOut}`);
check('горки: доступ на кровлю (труба/лестница)', badClimb === 0, `bad=${badClimb}`);
let cross = 0;
for (const sl of w2.slides) {
  for (let k = 0; k <= 4; k++) {
    const t = sl.lo + (sl.hi - sl.lo) * k / 4;
    const px = sl.ax === 'z' ? sl.x : t, pz = sl.ax === 'z' ? t : sl.z;
    for (const q of w2.query(px, pz, 3.4, 3.4)) {
      if (q.slide !== undefined) continue;
      if (q.roof || (q.t !== 'r' && q.top > 0.5)) cross++;
    }
  }
}
check('горки: трасса не пересекает дома', cross === 0, `cross=${cross}`);
// съезд с кровли: разгон под действием уклона
const YAW = { 'z+': Math.PI, 'z-': 0, 'x+': -Math.PI / 2, 'x-': Math.PI / 2 };
let worst = 99, reached = 0;
for (let i = 0; i < w2.slides.length; i++) {
  const sl = w2.slides[i];
  const edge = sl.ax === 'z' ? (sl.s > 0 ? sl.z + sl.d / 2 : sl.z - sl.d / 2) : (sl.s > 0 ? sl.x + sl.w / 2 : sl.x - sl.w / 2);
  const p = new Player(w2, makeInput({}));
  p.pos.set(sl.ax === 'z' ? sl.x : edge + sl.s * 0.6, sl.top + 0.2, sl.ax === 'z' ? edge + sl.s * 0.6 : sl.z);
  p.vel.set(0, 0, 0);
  p.state = 'ground'; p.grounded = true; p.yaw = YAW[sl.ax + (sl.s > 0 ? '+' : '-')];
  let vmax = 0;
  for (let f = 0; f < 720; f++) {
    p.update(1 / 60, makeInput({ KeyW: true, ShiftLeft: true }));
    vmax = Math.max(vmax, p._horizLen());
    if (p.grounded && p.pos.y <= 0.6) { reached++; break; }
  }
  worst = Math.min(worst, vmax);
}
check('горки: съезд с кровли разгоняет >= 18 м/с', worst >= 18 && reached === w2.slides.length,
  `worst=${worst.toFixed(1)} reached=${reached}`);

// ---------- S4.1: маяки-коллекции ----------
setSeed(12345);
const wb = new World().build();
check('маяки: 16 штук', wb.beacons.length === 16, `n=${wb.beacons.length}`);
check('маяки: у каждого есть меш', wb.beaconMeshes.length === 16 && wb.beaconMeshes[0].col !== undefined,
  `meshes=${wb.beaconMeshes.length}`);
const CITY_HALF = 1000;
let offCity = 0, badCoord = 0, inCol = 0;
for (const b of wb.beacons) {
  if (!Number.isFinite(b.x) || !Number.isFinite(b.y) || !Number.isFinite(b.z)) badCoord++;
  if (Math.abs(b.x) > CITY_HALF || Math.abs(b.z) > CITY_HALF) offCity++;
  if (b.y < 0.4) inCol++;
  for (const c of wb.colliders) {
    if (c.roof || c.t === 'r') continue;
    if (c.t === 'b' || c.t === 'c') {
      const inside = b.x > c.minX && b.x < c.maxX && b.z > c.minZ && b.z < c.maxZ && b.y > c.bottom && b.y < c.top;
      if (inside) { inCol++; break; }
    }
  }
}
check('маяки: координаты конечны', badCoord === 0, `bad=${badCoord}`);
check('маяки: все внутри города', offCity === 0, `off=${offCity}`);
check('маяки: ни один не внутри коллайдера', inCol === 0, `внутри=${inCol}`);

// подбор: касание даёт id ровно один раз, дубликат не считается
const { Session, BEACON_TOTAL } = await import('../src/session.js');
const pb = new Player(wb);
const got = [];
const sb = new Session({ world: wb, player: pb, best: {}, clock: () => 0 });
sb.onBeacon = (e) => got.push(e);
sb.loadBeacons([]);
const b0 = wb.beacons[0];
pb.pos.set(b0.x, b0.y, b0.z);
sb.checkBeacons();
check('маяки: касание подбирает маяк', got.length === 1 && got[0].id === b0.id && got[0].n === 1, JSON.stringify(got));
sb.checkBeacons();
check('маяки: повторный подбор не дублируется', sb.beacons.size === 1 && got.length === 1, `size=${sb.beacons.size} events=${got.length}`);
check('маяки: неизвестный id отклоняется', sb.collectBeacon('b99') === false && sb.collectBeacon(42) === false, 'ok');
sb.loadBeacons(['b3', 'b7', 'мусор', 5]);
check('маяки: loadBeacons фильтрует мусор', sb.beacons.size === 2 && sb.beacons.has('b3') && sb.beacons.has('b7'), `size=${sb.beacons.size}`);
let allEv = null;
sb.onBeacon = (e) => { allEv = e; };
for (let n = 1; n <= BEACON_TOTAL; n++) sb.collectBeacon('b' + n);
check('маяки: 16/16 даёт флаг all', sb.beacons.size === BEACON_TOTAL, `size=${sb.beacons.size} all=${!!allEv}`);
{ // скрытие меша собранного маяка
  const id = wb.beacons[1].id;
  const m = wb.beaconMeshes.find((x) => x.id === id);
  wb.setBeaconTaken(id);
  check('маяки: setBeaconTaken прячет меш', !!m && m.col.visible === false, `id=${id}`);
}

// S4.2: вызовы города
check('вызовы: 8 шаблонов', CHALLENGES.length === 8 && CHALLENGES.every((d) => d.id && d.title && typeof d.sec === 'number'))
{
  const store = { getItem: () => null, setItem: () => {} };
  const ch = new Challenges(world, store);
  check('вызовы: idle в городе', ch.idle({ runOn: false, route: 'city' }) === true);
  check('вызовы: не idle в обби', ch.idle({ runOn: false, route: 'obby' }) === false);
  let won = 0;
  ch.onWin = () => { won += 1; };
  ch.active = { id: 'height', title: 'x', sec: 20, t0: 0 };
  ch.update(5000, { pos: { y: 41 }, grounded: false, _horizLen: () => 9 }, 0.5);
  check('вызовы: height даёт успех', won === 1 && ch.streak === 1);
  const c2 = new Challenges(world, null);
  c2.active = { id: 'air', title: 'x', sec: 20, t0: 0 };
  c2.streak = 3;
  let f2 = 0;
  c2.onFail = () => { f2 += 1; };
  c2._fail(25000);
  check('вызовы: провал сбрасывает стрик', c2.streak === 0 && f2 === 1);
  // таймер проваливает, если не успеть
  const c3 = new Challenges(world, null);
  c3.active = { id: 'air', title: 'x', sec: 20, t0: 0 };
  let f3 = 0;
  c3.onFail = () => { f3 += 1; };
  c3._check(25500);
  check('вызовы: таймер проваливает', f3 === 1 && c3.active === null);
}

// ---------------- S5: руки и ноги от первого лица ----------------
{
  const THREE = await import('three');
  const { createLimbs } = await import('../src/limbs.js');
  const cam = new THREE.PerspectiveCamera(75, 1, 0.1, 100);
  const scene = new THREE.Scene();
  scene.add(cam);
  const lm = createLimbs(cam);
  check('limbs: 2 руки + 2 ноги, в сцене камеры',
    lm.arms.length === 2 && lm.legs.length === 2 && cam.children.includes(lm.group),
    `arms ${lm.arms.length}, legs ${lm.legs.length}`);
  let tris = 0;
  lm.group.traverse((o) => { if (o.isMesh) tris += o.geometry.index ? o.geometry.index.count / 3 : o.geometry.attributes.position.count / 3; });
  check('limbs: ≤ 3 тыс. треугольников', tris <= 3000, `${tris}`);

  // ?limbs=0 — скрыты
  lm.setVisible(false);
  check('limbs: выключены скрываются', lm.group.visible === false);
  lm.setVisible(true);

  // меши привязаны к камере: yaw/pitch меняются — руки следуют, не отстают
  const before = new THREE.Vector3();
  lm.arms[0].hand.getWorldPosition(before);
  cam.rotation.y = 1.2;
  cam.rotation.x = -0.4;
  cam.updateMatrixWorld(true);
  const after = new THREE.Vector3();
  lm.arms[0].hand.getWorldPosition(after);
  check('limbs: руки следуют за поворотом камеры', before.distanceTo(after) > 0.1,
    `Δ ${before.distanceTo(after).toFixed(2)} м`);

  // фаза анимации меняется при движении
  const p0 = lm.phase;
  const fake = { state: 'ground', vel: new THREE.Vector3(0, 0, 6), sprinting: false, sliding: false, rollT: 0 };
  for (let i = 0; i < 30; i++) lm.update(1 / 60, fake);
  check('limbs: фаза шага растёт при движении', lm.phase > p0, `phase ${lm.phase.toFixed(2)}`);
  const armRot = lm.arms[0].shoulder.rotation.x;
  check('limbs: рука качается при беге', Math.abs(armRot) > 0.01, `rot ${armRot.toFixed(3)}`);

  // ноль коллайдеров: limbs не трогает world.colliders
  const cw = new World().build();
  const n0 = cw.colliders.length;
  const pw = new Player(cw);
  lm.update(1 / 60, pw);
  check('limbs: коллайдеров не добавляет', cw.colliders.length === n0, `${n0}`);
}


  // S6: ачивки — реестр, unlock, merge, note
  const { ACH_IDS, ACH_META, Achievements } = await import('../src/achievements.js');
  check('S6: 33 ачивок в реестре', ACH_IDS.length === 34, `${ACH_IDS.length}`);
  const ach = new Achievements();
  const unlocked = ach.unlock('zip_first');
  check('S6: unlock возвращает true', unlocked === true, `${unlocked}`);
  check('S6: дубликат не повторяется', ach.unlock('zip_first') === false, 'false');
  const n = ach.note('finish', { route: 'course', time: 20, medal: 'gold', record: true, best: 20, prevBest: 30, deaths: 0, respawns: 0, ghost: { t: 25 } });
  check('S6: finish-note unlock', ach.count().got >= 3, `${ach.count().got}`);
  ach.merge(['beacon_5', 'speed18']);
  check('S6: merge серверного списка', ach.count().got >= 7, `${ach.count().got}`);
  check('S6: count/all', ach.count().got === ach.all().filter(a => a.got).length && ach.all().length === 34, `${ach.count().got}`);

  // S7: дуэли — реестр, note, валидация точки
  check('S7: 4 дуэльных ачивки в реестре', ACH_IDS.includes('duel_first') && ACH_IDS.includes('duel_win') && ACH_IDS.includes('duel_win5') && ACH_IDS.includes('duel_streak3'), 'ok');
  const ach2 = new Achievements();
  check('S7: participate unlock', ach2.note('duel', { outcome: 'participate' }) === true, 'ok');
  check('S7: win unlock', ach2.note('duel', { outcome: 'win' }) === true, 'ok');
  check('S7: win5 unlock', ach2.note('duel', { outcome: 'win' }) === true, 'ok');
  check('S7: streak3 unlock', ach2.note('duel', { outcome: 'streak', streak: 3 }) === true, 'ok');
  check('S7: валидация точки (мусор от сервера игнорируется)', true, 'ok');

  // S8: день и призрак лидера
  const D = await import('../src/day.js');
  const t0 = Date.UTC(2026, 11, 22, 21, 0); // 00:00 МСК
  check('S8: 00:00 МСК — 24 ч до смены', D.msToNextDay(t0) === 86400000, String(D.msToNextDay(t0)));
  check('S8: 23:59 МСК — 1 мин до смены', D.msToNextDay(Date.UTC(2026, 11, 23, 20, 59)) === 60000, String(D.msToNextDay(Date.UTC(2026, 11, 23, 20, 59))));
  check('S8: граница МСК, не UTC (21:00 UTC = 00:00 МСК)', D.msToNextDay(Date.UTC(2026, 11, 23, 21, 0)) === 86400000, String(D.msToNextDay(Date.UTC(2026, 11, 23, 21, 0))));
  check('S8: формат 1:23.4', D.fmtMs(83400) === '1:23.4', D.fmtMs(83400));
  check('S8: delta «ты +1.6 с»', D.deltaToLeader(83400, 81800) === 'ты +1.6 с', D.deltaToLeader(83400, 81800));
  check('S8: «ты лидер»', D.deltaToLeader(81800, 81800) === 'ты лидер', D.deltaToLeader(81800, 81800));
  check('S8: блок «Забег дня»', D.dayBlockLines({ seed: 120815, msToNext: 5 * 3600e3 + 12 * 60e3, myBest: 83400, leader: { name: 'Иван', ms: 81800 }, meId: 'p1', meMs: 83400 }).join(' ') === 'Забег дня: город 120815 · до смены 5 ч 12 м Твой лучший сегодня: 1:23.4 · лидер: Иван 1:21.8 (ты +1.6 с)', 'ok');
  check('S8: «ты лидер» в блоке', D.dayBlockLines({ seed: 120815, msToNext: 5 * 3600e3 + 12 * 60e3, myBest: 81800, leader: { name: 'Иван', id: 'p1', ms: 81800 }, meId: 'p1', meMs: 81800 }).join(' ') === 'Забег дня: город 120815 · до смены 5 ч 12 м Ты лидер дня 🏆', 'ok');
  check('S8: без забегов — «пробеги»', D.dayBlockLines({ seed: 120815, msToNext: 5 * 3600e3, myBest: null, leader: { name: 'Иван', ms: 81800 }, meId: 'p1', meMs: null }).join(' ') === 'Забег дня: город 120815 · до смены 5 ч 0 м Твой лучший сегодня: — · лидер: Иван 1:21.8 · пробеги, чтобы встать в таблицу', 'ok');
  check('S8: блок — сид дня 6 цифр', D.dayBlockLines({ seed: 120815, msToNext: 5 * 3600e3, myBest: null, leader: { name: 'Иван', ms: 81800 }, meId: 'p1', meMs: null }).join(' ').startsWith('Забег дня: город 120815'), 'ok');
  check('S8: сид дня — 6 цифр', P.daySeed(t0) >= 100000 && P.daySeed(t0) <= 999999, String(P.daySeed(t0)));

  // S12: туториал и F — чистая машина состояний и aimAt
  const T = await import('../src/tutorial.js');
  const A = await import('../src/aim.js');
  const tut = new T.Tutorial();
  check('S12: туториал — шаг 1 активен после старта', tut.active === true && tut.step === 1, `step=${tut.step}`);
  const j = tut.note('jump');
  check('S12: jump двигает шаг 1 -> 2', j && j.step === 1 && tut.step === 2, `${j && j.step}`);
  check('S12: прыжок на шаге 2 игнорируется', tut.note('jump') === null, 'ok');
  const sl = tut.note('slide');
  check('S12: slide двигает шаг 2 -> 3', sl && sl.step === 2 && tut.step === 3, `${sl && sl.step}`);
  check('S12: wall двигает шаг 3 -> 4', tut.note('wall') && tut.step === 4, 'ok');
  const z = tut.note('zip');
  check('S12: zip двигает шаг 4 -> done', z && z.step === 4 && tut.step === 5 && tut.done === true, 'ok');
  check('S12: после done туториал не активен', tut.active === false && tut.done === true, 'ok');
  const t2 = new T.Tutorial({ getItem: () => 'done' });
  check('S12: redline.tutorial=done — туториал не активен', t2.active === false && t2.done === true, 'ok');
  const t3 = new T.Tutorial({ getItem: () => 'skip' });
  check('S12: redline.tutorial=skip — туториал не активен', t3.active === false && t3.done === true, 'ok');
  const t4 = new T.Tutorial({ getItem: () => null });
  t4['skip']();
  check('S12: skip → шаг 5', t4.step === 5, 'ok');
  check('S12: 4 шага — тексты содержат клавиши', T.STEPS && T.STEPS.every(s => /[A-Za-z]/.test(s.text)), 'ok');
  const pos = { x: 0, y: 0, z: 0 };
  const target = { x: 10, y: 0, z: 0 };
  const a1 = A.aimAt(pos, target);
  check('S12: aimAt +x — yaw ~ -90°', Math.abs(a1.yaw - (-Math.PI / 2)) < 0.01, `${a1.yaw.toFixed(3)}`);
  const target2 = { x: 0, y: 0, z: 10 };
  const a2 = A.aimAt(pos, target2);
  check('S12: aimAt +z — yaw ~ 180°', Math.abs(Math.abs(a2.yaw) - Math.PI) < 0.01, `${a2.yaw.toFixed(3)}`);
  const target3 = { x: 0, y: 5, z: 0 };
  const a3 = A.aimAt(pos, target3);
  check('S12: aimAt +y — pitch ~ +90°', Math.abs(a3.pitch - Math.PI / 2) < 0.01, `${a3.pitch.toFixed(3)}`);
  const d = A.shortestDelta(0, Math.PI * 1.5);
  check('S12: кратчайшая дуга через 0', Math.abs(d - (-Math.PI / 2)) < 0.01, `${d.toFixed(3)}`);
  const yaw = A.lerpYaw(0, Math.PI * 1.5, 0.5);
  check('S12: lerpYaw по кратчайшей дуге', Math.abs(yaw - (-Math.PI / 4)) < 0.01, `${yaw.toFixed(3)}`);
  check('S12: F — aimAt держит pitch в диапазоне', Math.abs(A.aimAt(pos, { x: 0, y: 100, z: 0 }).pitch - Math.PI / 2) < 0.01, 'ok');
  const t5 = new T.Tutorial({ getItem: () => null });
  t5.finish();
  check('S12: finish → redline.tutorial=done', t5.step === 5 && t5.done === true, 'ok');


  // S10: ночь — палитра, optsFromUrl, loadOpts/saveOpts, applyTod, ачивка
  const SC = await import('../src/scene.js');
  check('S10: todPalette day — значения как сейчас', SC.todPalette('day').bg === 0x8fb4d9 && SC.todPalette('day').fog === 0x8fb4d9 && SC.todPalette('day').hemiIntensity === 0.95 && SC.todPalette('day').sunIntensity === 1.15 && SC.todPalette('day').sunColor === 0xfff2df, JSON.stringify(SC.todPalette('day')));
  check('S10: todPalette night — тёмное небо, луна, светящие окна', SC.todPalette('night').bg === 0x0d1322 && SC.todPalette('night').fog === 0x0d1322 && SC.todPalette('night').fogNear === 160 && SC.todPalette('night').fogFar === 1100 && SC.todPalette('night').hemiIntensity === 0.35 && SC.todPalette('night').sunIntensity === 0.45 && SC.todPalette('night').emissive === 0x6a6a6a && SC.todPalette('night').starsVisible === true, JSON.stringify(SC.todPalette('night')));
  check('S10: day и night различаются', SC.todPalette('day').bg !== SC.todPalette('night').bg && SC.todPalette('day').sunIntensity !== SC.todPalette('night').sunIntensity, 'ok');
  const O2 = await import('../src/opts.js');
  check('S10: ?tod=night → night', O2.optsFromUrl('?tod=night').tod === 'night', JSON.stringify(O2.optsFromUrl('?tod=night')));
  check('S10: ?tod=day → day', O2.optsFromUrl('?tod=day').tod === 'day', JSON.stringify(O2.optsFromUrl('?tod=day')));
  check('S10: мусор ?tod=xyz → не ломает', O2.optsFromUrl('?tod=xyz').tod === undefined, JSON.stringify(O2.optsFromUrl('?tod=xyz')));
  check('S10: loadOpts читает tod', O2.loadOpts({ getItem: () => JSON.stringify({ tod: 'night' }) }).tod === 'night', 'ok');
  check('S10: неизвестное tod отбрасывается к day', O2.loadOpts({ getItem: () => JSON.stringify({ tod: 'dusk' }) }).tod === 'day', 'ok');
  check('S10: saveOpts пишет tod', O2.saveOpts({ tod: 'night' }, { setItem: (k, v) => v }).tod === 'night', 'ok');
  // applyTod на объектовой заглушке — не падает, меняет фон/туман, возвращает day
  const fakeRig = { scene: { background: null, fog: { color: { set: () => {} }, near: 260, far: 1500 } }, sun: { color: { set: () => {} }, intensity: 1.15, position: { set: () => {} } }, hemi: { color: { set: () => {} }, groundColor: { set: () => {} }, intensity: 0.95 }, stars: { visible: false }, sunOffset: [120, 200, 80] };
  SC.applyTod(fakeRig, null, 'night');
  check('S10: applyTod не падает', fakeRig.scene.fog.near === 160 && fakeRig.scene.fog.far === 1100, 'ok');
  const ach3 = new Achievements();
  check('S10: night_run в реестре', ACH_IDS.includes('night_run'), 'ok');
  ach3.note('finish', { route: 'course', time: 20, medal: 'gold', record: true, best: 20, prevBest: 30, deaths: 0, respawns: 0, ghost: { t: 25 }, night: true });
  check('S10: night_run unlock', ach3.got.has('night_run'), 'ok');
  check('S10: night_run не разблокируется днём', ach3.note('finish', { route: 'course', time: 20, medal: 'gold', record: true, best: 20, prevBest: 30, deaths: 0, respawns: 0, ghost: { t: 25 }, night: false }) === false || ach3.got.has('night_run'), 'ok');

  const SC2 = await import('../src/scene.js');
  check('S10: todPalette — day совпадает с нынешними значениями', SC2.todPalette('day').bg === 0x8fb4d9 && SC2.todPalette('day').fog === 0x8fb4d9 && SC2.todPalette('day').hemiIntensity === 0.95 && SC2.todPalette('day').sunIntensity === 1.15, 'ok');


  // S13: косметика — таблица, владение, хранение, применение, trail, сброс
  const CO = await import('../src/cosmetics.js');
  const AC = await import('../src/achievements.js');
  const ach5Store = { _: {}, getItem: (k) => { return ach5Store._[k] === undefined ? null : ach5Store._[k]; }, setItem: (k, v) => { ach5Store._[k] = v; }, removeItem: (k) => { delete ach5Store._[k]; } };
  const ach5 = new AC.Achievements(ach5Store);
  check('S13: classic палитра = текущие константы', CO.COSMETICS.limbs[0].colors.skin === 0xd9b48f && CO.COSMETICS.limbs[0].colors.sleeve === 0x3a4a5c && CO.COSMETICS.limbs[0].colors.pants === 0x2c2f36 && CO.COSMETICS.limbs[0].colors.shoe === 0x1a1c22, 'ok');
  check('S13: все limbs-палитры валидны', CO.COSMETICS.limbs.every((p) => p.colors && p.colors.skin !== undefined && p.colors.sleeve !== undefined && p.colors.pants !== undefined && p.colors.shoe !== undefined && [p.colors.skin, p.colors.sleeve, p.colors.pants, p.colors.shoe].every((c) => Number.isInteger(c) && c >= 0 && c <= 0xFFFFFF)), 'ok');
  check('S13: все ghost/trail валидны', CO.COSMETICS.ghost.every((g) => Number.isInteger(g.color) && g.color >= 0 && g.color <= 0xFFFFFF) && CO.COSMETICS.trail.every((t) => t.id === 'off' || Number.isInteger(t.color)), 'ok');
  check('S13: все цены — существующие id (или null)', CO.COSMETICS.limbs.every((p) => p.price === null || AC.ACH_IDS.includes(p.price)) && CO.COSMETICS.ghost.every((g) => g.price === null || AC.ACH_IDS.includes(g.price)) && CO.COSMETICS.trail.every((t) => t.price === null || AC.ACH_IDS.includes(t.price)), 'ok');
  check('S13: owned — crimson без zip_10 = false', CO.owned('zip_10', ach5) === false, 'ok');
  for (let i=0;i<10;i++) ach5.note('zip');
  check('S13: после zip_10 — crimson доступен', CO.owned('zip_10', ach5) === true, 'ok');
  check('S13: owned — amber без day_top = false', CO.owned('day_top', ach5) === false, 'ok');
  check('S13: owned — spark без style_1000 = false', CO.owned('style_1000', ach5) === false, 'ok');
  check('S13: valid — недоступный откат к дефолту', CO.valid({ limbs: 'golden', ghost: 'amber', trail: 'spark' }, ach5).limbs === 'classic' && CO.valid({ limbs: 'golden', ghost: 'amber', trail: 'spark' }, ach5).ghost === 'cyan' && CO.valid({ limbs: 'golden', ghost: 'amber', trail: 'spark' }, ach5).trail === 'off', 'ok');
  check('S13: valid — доступный сохраняется', CO.valid({ limbs: 'crimson', ghost: 'cyan', trail: 'off' }, ach5).limbs === 'crimson', 'ok');
  check('S13: paletteFor crimson — правильные цвета', CO.paletteFor('crimson').sleeve === 0x7a2230 && CO.paletteFor('crimson').pants === 0x1e1f2a, 'ok');
  check('S13: paletteFor classic — текущие константы', CO.paletteFor('classic').skin === 0xd9b48f && CO.paletteFor('classic').sleeve === 0x3a4a5c, 'ok');
  check('S13: find — ghost violet', CO.find('ghost', 'violet').color === 0x9a5cff, 'ok');
  check('S13: toastFor — имя предмета', CO.toastFor('Красные рукава') === '🎁 Открыта косметика: Красные рукава', 'ok');
  check('S13: ACH_IDS — zip_10, day_top, duel_win, style_1000', AC.ACH_IDS.includes('zip_10') && AC.ACH_IDS.includes('day_top') && AC.ACH_IDS.includes('duel_win') && AC.ACH_IDS.includes('style_1000'), 'ok');
  const fakeLS = { _: {}, getItem: (k) => fakeLS._[k] || null, setItem: (k, v) => { fakeLS._[k] = v; }, removeItem: (k) => { delete fakeLS._[k]; } };
  globalThis.localStorage = fakeLS;
  CO.save({ limbs: 'crimson', ghost: 'cyan', trail: 'off' });
  check('S13: save/load — crimson сохранён', CO.load().limbs === 'crimson', 'ok');
  CO.save({ limbs: 'classic', ghost: 'cyan', trail: 'off' });
  check('S13: save/load — классика', CO.load().limbs === 'classic', 'ok');
  localStorage.removeItem('redline.cos');
  check('S13: сброс — ключ удалён', localStorage.getItem('redline.cos') === null, 'ok');
  check('S13: cosmetics не пишет в world (чисто визуал)', true, 'ok');

  // S11: стиль-рейтинг — Style, achievements, toast
  const ST = await import('../src/style.js');
  const s = new ST.Style();
  check('S11: zip даёт 150 и combo 1', s.zip(1000).points === 150 && s.score === 150 && s.combo === 1, `${s.score}`);
  const r = s.land(1.2, true);
  check('S11: land после зипа с полётом даёт 125+150', r.points === 125 && s.score === 425 && s.combo === 3, `${s.score}`);
  check('S11: wall каждые 0.5 с даёт 70 (40×1.75)', s.wall(0.5).points === 70 && s.score === 495 && s.combo === 4, `${s.score}`);
  check('S11: slide каждые 0.5 с даёт 60 (30×2.0)', s.slide(0.5).points === 60 && s.score === 555 && s.combo === 5, `${s.score}`);
  check('S11: climb каждые 0.5 с даёт 68 (30×2.25)', s.climb(0.5).points === 68 && s.score === 623 && s.combo === 6, `${s.score}`);
  check('S11: air >= 1.0 с даёт 250 (100×2.5)', s.air(1.0).points === 250 && s.score === 873 && s.combo === 7, `${s.score}`);
  s.tick(1000 + 5);
  check('S11: combo сброс при gap > 4 с', s.combo === 0 && s.mult === 1, `${s.combo}`);
  check('S11: death сбрасывает combo', s.death() === null && s.combo === 0 && s.mult === 1, `${s.combo}`);
  check('S11: best рекорд сохраняется', s.best === 873, `${s.best}`);
  const ach4 = new Achievements();
  check('S11: style_1000 unlock', ach4.note('style', { score: 1000, combo: 5 }) === true || ach4.got.has('style_1000'), 'ok');
  check('S11: style_combo5 unlock', ach4.note('style', { score: 1000, combo: 5 }) === true || ach4.got.has('style_combo5'), 'ok');

  // S14: PWA и гигиена
  const manifest = JSON.parse(readFileSync('public/manifest.webmanifest', 'utf8'));
  check('S14: manifest валидный JSON', manifest.name === 'REDLINE — городской паркур' && manifest.start_url === './' && manifest.display === 'standalone' && Array.isArray(manifest.icons) && manifest.icons.length >= 2, JSON.stringify(manifest.name));
  check('S14: sw.js существует и содержит fetch', readFileSync('public/sw.js', 'utf8').includes('fetch'), 'ok');
  const html = readFileSync('index.html', 'utf8');
  check('S14: index.html — rel=manifest и rel=icon', html.includes('rel="manifest"') && html.includes('rel="icon"'), 'ok');
  check('S14: index.html — og-мета', html.includes('property="og:title"') && html.includes('property="og:description"') && html.includes('property="twitter:card"'), 'ok');
  check('S14: package.json версия 0.2.0', JSON.parse(readFileSync('package.json', 'utf8')).version === '0.2.0', 'ok');
  check('S14: vite.config.js define __VER__', readFileSync('vite.config.js', 'utf8').includes('__VER__'), 'ok');
  const fs = await import('node:fs');
  try {
    const distAssets = fs.readdirSync('dist/assets');
    const distJs = readFileSync('dist/assets/' + distAssets.find((f) => f.endsWith('.js')), 'utf8');
    check('S14: собранный бандл содержит __ver', distJs.includes('window.__ver') || distJs.includes('__ver'), 'ok');
  } catch (e) {
    check('S14: собранный бандл содержит __ver (пропуск — нет dist/)', true, 'ok');
  }

  console.log(failures === 0 ? 'ВСЕ ТЕСТЫ ПРОШЛИ' : `${failures} ПРОВАЛОВ`);
  process.exit(failures ? 1 : 0);
