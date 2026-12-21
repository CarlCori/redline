import * as THREE from 'three';
import { World } from './world.js';
import { Player } from './player.js';
import { Input } from './input.js';
import { createAudio } from './audio.js';
import { setSeed } from './world.js';

// ---------------- рендер ----------------

const app = document.getElementById('app');
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
app.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x8fb4d9);
scene.fog = new THREE.Fog(0x8fb4d9, 260, 1500);

const camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 2400);
camera.rotation.order = 'YXZ';

const hemi = new THREE.HemisphereLight(0xbfd6ff, 0x5c5f52, 0.95);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff2df, 1.15);
sun.position.set(400, 700, 250);
scene.add(sun);
// тени в ограниченном радиусе вокруг игрока — дешёво и видно только рядом
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
sun.shadow.camera.near = 1;
sun.shadow.camera.far = 420;
const SHADOW_R = 70; // радиус зоны теней, м
sun.shadow.camera.left = -SHADOW_R;
sun.shadow.camera.right = SHADOW_R;
sun.shadow.camera.top = SHADOW_R;
sun.shadow.camera.bottom = -SHADOW_R;
sun.shadow.bias = -0.0008;
scene.add(sun.target);

// ---------------- мир и игрок ----------------

// ?seed=123 — воспроизводимая карта (для рекордов и обучения)
const seedParam = new URLSearchParams(location.search).get('seed');
if (seedParam !== null && seedParam !== '') setSeed(parseInt(seedParam, 10) || 1);
const world = new World().build();
world.group.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
if (new URLSearchParams(location.search).get('route') === 'roofs') world.setRoute('roofs');
scene.add(world.group);

const player = new Player(world);
// старт на обучающем курсе (случайный город — клавиша T)
player.pos.copy(world.courseSpawn);
player.yaw = world.courseSpawnYaw ?? 0;
const audio = createAudio();
let muted = false;
player.sfx = (name, vol, surf) => audio.play(name, muted ? 0 : vol, surf);
const input = new Input(renderer.domElement);

// блох (карabin) на зиплайне
const pulley = new THREE.Mesh(
  new THREE.SphereGeometry(0.14, 10, 8),
  new THREE.MeshLambertMaterial({ color: 0x22262c })
);
pulley.visible = false;
scene.add(pulley);

// ---------------- HUD ----------------

const overlay = document.getElementById('overlay');
const stateEl = document.getElementById('state');
const speedEl = document.getElementById('speed');
const energyFill = document.getElementById('energyFill');
const hintEl = document.getElementById('hint');
const cpHintEl = document.getElementById('cpHint');
const muteEl = document.getElementById('mute');

const STATE_NAMES = {
  ground: 'Земля',
  air: 'Воздух',
  wall: 'Бег по стене',
  hang: 'Уступ — W подтянуть, Space прыжок',
  mantle: 'Подтягивание',
  vault: 'Прыжок через препятствие',
  climb: 'Труба / лестница — W вверх, S вниз, Space спрыгнуть',
  zip: 'Зиплайн — Space прыжок, E слезть',
};

overlay.addEventListener('click', () => {
  audio.unlock();
  const r = input.requestLock(renderer.domElement);
  if (r && r.catch) r.catch(() => {}); // Chrome может отклонить повторный запрос
});
document.addEventListener('pointerlockchange', () => {
  overlay.classList.toggle('hidden', input.locked);
});

window.addEventListener('keydown', (e) => {
  if (e.code === 'KeyM') {
    muted = !muted;
    audio.mute(muted);
    muteEl.classList.toggle('hidden', !muted);
  }
});

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// ---------------- цикл ----------------

let prev = performance.now();
let tilt = 0;

// ---- навигация курса: кольца-чекпоинты, стрелка и подсказка ----
const ringGeo = new THREE.TorusGeometry(1.5, 0.08, 8, 28);
let cpRings = [];
function buildRings() {
  for (const r of cpRings) scene.remove(r);
  cpRings = world.checkpoints.map((cp) => {
    const m = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0x3ddc84 }));
    m.position.set(cp.x, cp.y + 1.2, cp.z);
    scene.add(m);
    return m;
  });
}
buildRings();
const navEl = document.getElementById('nav');
const arrowEl = document.getElementById('arrow');
const navText = document.getElementById('navText');

function updateNav() {
  const cpIndex = world.cpIndex;
  const cp = world.checkpoints[cpIndex];
  if (!cp) { navEl.classList.add('hidden'); return; }
  navEl.classList.remove('hidden');
  const dx = cp.x - player.pos.x, dz = cp.z - player.pos.z;
  const dist = Math.hypot(dx, dz);
  const fwd = new THREE.Vector3(-Math.sin(player.yaw), 0, -Math.cos(player.yaw));
  const right = new THREE.Vector3(Math.cos(player.yaw), 0, -Math.sin(player.yaw));
  const to = new THREE.Vector3(dx, 0, dz);
  const ang = Math.atan2(to.dot(right), to.dot(fwd));
  arrowEl.style.transform = `rotate(${ang}rad)`;
  let txt = `Чекпоинт ${cpIndex + 1}/${world.checkpoints.length} · ${dist.toFixed(0)} м`;
  // если чекпоинт далеко, а рядом зиплайн — подсказываем его
  if (dist > 60) {
    const hand = player.pos.clone(); hand.y += 1.6;
    const zip = world.nearestZip(hand);
    if (zip && zip.dist < 30) txt += ` · зиплайн ${zip.dist.toFixed(0)} м (E)`;
  }
  navText.textContent = txt;
  cpHintEl.textContent = cp.hint;
  cpHintEl.classList.remove('hidden');
}

let splitT = 0;
const splitEl = document.getElementById('split');
const fpsEl = document.getElementById('fps');
let fpsAcc = 0, fpsN = 0;
let zipHintT = 0;
function passCheckpoints() {
  if (!world.passCheckpoint(player.pos)) return;
  cpRings[world.cpIndex - 1].material.color.set(0x8affc1);
  splits.push(runT);
  splitT = 3; // показать время сплита на 3 с
  const prev = splits.length > 1 ? runT - splits[splits.length - 2] : runT;
  splitEl.textContent = `Сплит ${prev.toFixed(1)} с · всего ${runT.toFixed(1)} с`;
  splitEl.classList.remove('hidden');
  if (world.cpIndex === world.checkpoints.length) {
    cpHintEl.textContent = 'Финиш!';
    stopRun();
  }
}




// ---- тайм-атака ----
const timerEl = document.getElementById('timer');
const finishEl = document.getElementById('finish');
const finishTitle = document.getElementById('finishTitle');
const finishBody = document.getElementById('finishBody');
let runT = 0, runOn = false, splits = [], finished = false;
let best = {};
try { best = JSON.parse(localStorage.getItem('redline.best') || '{}'); } catch (e) { best = {}; }
const fmt = (t) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;

function startRun() { runOn = true; runT = 0; splits = []; finished = false; splitT = 0; splitEl.classList.add('hidden'); finishEl.classList.add('hidden'); timerEl.classList.remove('hidden'); }
function stopRun() {
  if (!runOn || finished) return;
  finished = true; runOn = false;
  const key = world.route;
  const prev = best[key];
  const rec = prev === undefined || runT < prev;
  if (rec) { best[key] = runT; try { localStorage.setItem('redline.best', JSON.stringify(best)); } catch (e) {} }
  finishTitle.textContent = rec ? 'Новый рекорд!' : 'Финиш';
  finishBody.textContent =
    `Время: ${fmt(runT)}\nЛучшее: ${fmt(best[key])}\n` +
    splits.map((s, i) => `  ${i + 1}. ${fmt(s)}`).join('\n');
  finishEl.classList.remove('hidden');
}

let seenRespawns = player.respawnCount; // конструктор уже сделал респавн
let zipSqueal = 0;
let fov = 75;

function loop(now) {
  requestAnimationFrame(loop);
  const dt = Math.min((now - prev) / 1000, 0.05);
  prev = now;

  // обзор мышью
  if (input.locked) {
    const m = input.takeMouse();
    player.yaw -= m.x * 0.0022;
    player.pitch = THREE.MathUtils.clamp(player.pitch - m.y * 0.0022, -1.55, 1.55);
  }

  // пауза: если захват мыши потерян (Esc,Alt-Tab), игра не двигается
  const paused = !input.locked;
  if (paused) input.clearKeys();
  if (!paused) player.update(dt, input);
  input.endFrame();

  // маршрут: 1 — курс, 2 — крыши (клавиша съедается один раз)
  const roofs = input.consume('Digit2');
  if (input.consume('Digit1') || roofs) {
    world.setRoute(roofs ? 'roofs' : 'course');
    buildRings();
    const first = world.checkpoints[0];
    player.pos.set(first.x, first.y + 0.1, first.z);
    player.vel.set(0, 0, 0);
    player.state = 'ground'; player.grounded = true;
    startRun();
  }
  if (!paused) {
    if (!runOn && !finished &&
        Math.hypot(player.pos.x - world.courseSpawn.x, player.pos.z - world.courseSpawn.z) > 4) startRun();
    if (runOn) runT += dt; // на паузе время замирает
  }
  timerEl.textContent = fmt(runT);
  timerEl.classList.toggle('hidden', finished || (!runOn && runT === 0));

  // курс: респавн сбрасывает прогресс чекпоинтов
  if (player.respawnCount !== seenRespawns) {
    seenRespawns = player.respawnCount; world.resetCourse(); buildRings(); startRun();
  }
  updateNav();
  passCheckpoints();

  // ветер по высоте и скорости; скрип зиплайна
  const alt = Math.min(1, player.pos.y / 120) * 0.7 + Math.min(1, player._horizLen() / 18) * 0.3;
  audio.setWind(muted ? 0 : alt);
  if (player.state === 'zip' && !muted) {
    zipSqueal -= dt;
    if (zipSqueal <= 0) { zipSqueal = 1.6; audio.play('zip', 0.25); }
  } else zipSqueal = 0;

  // камера
  // кувырок: камера переворачивается вокруг оси взгляда
  const ROLL_TIME = 0.62;
  const spin = player.rollT > 0 ? (1 - player.rollT / ROLL_TIME) * Math.PI * 2 : 0;
  const dip = player.rollT > 0 ? Math.sin(Math.min(1, 1 - player.rollT / ROLL_TIME) * Math.PI) * 0.5 : 0;
  const slideDip = player.sliding ? 0.18 : 0;
  camera.position.set(
    player.pos.x, player.pos.y + player.eyeHeight - dip - slideDip, player.pos.z
  );
  camera.rotation.y = player.yaw;
  camera.rotation.x = player.pitch
    + (player.rollT > 0 ? -spin - dip * 0.4 : 0)
    - (player.sliding ? 0.1 : 0);

  const targetTilt = player.state === 'wall' ? 0.13 : 0;
  tilt += (targetTilt - tilt) * Math.min(1, 8 * dt);
  camera.rotation.z = tilt + (player.sliding ? 0.05 : 0);   // кувырок вперёд, не вбок

  const speed = player.vel.length();
  const targetFov = 75 + Math.min(14, speed * 1.1) + (player.sprinting ? 3 : 0);
  fov += (targetFov - fov) * Math.min(1, 6 * dt);
  if (Math.abs(camera.fov - fov) > 0.05) {
    camera.fov = fov;
    camera.updateProjectionMatrix();
  }

  // зиплайн-блох
  if (player.state === 'zip' && player.zip) {
    const p = player.zip.zip.a.clone().addScaledVector(
      player.zip.zip.dir, player.zip.t * player.zip.zip.len
    );
    pulley.position.copy(p);
    pulley.visible = true;
  } else {
    pulley.visible = false;
  }

  // HUD
  stateEl.textContent = paused ? 'Пауза — кликни, чтобы продолжить'
    : (player.sliding ? 'ПОДКАТ' : (STATE_NAMES[player.state] || player.state));
  const spd = Math.max(player.vel.length(), player.state === 'wall' && player.wall ? player.wall.s : 0);
  speedEl.textContent = `${Math.round(spd * 3.6)} км/ч`;
  energyFill.style.width = `${Math.round((player.energy / 3.5) * 100)}%`;

  if (splitT > 0) {
    splitT -= dt;
    if (splitT <= 0) splitEl.classList.add('hidden');
  }

  // подсказка про зиплайн держится 3 с после подхода
  let hint = '';
  if (player.state === 'air' || player.state === 'ground') {
    const hand = player.pos.clone(); hand.y += 1.6;
    const near = world.nearestZip(hand);
    if (near && near.dist < 3.2) zipHintT = 3;
  }
  if (zipHintT > 0) { zipHintT -= dt; hint = 'E — схватить зиплайн'; }
  hintEl.textContent = hint;
  hintEl.classList.toggle('hidden', !hint);

  // солнце и зона теней следуют за игроком
  sun.position.set(player.pos.x + 120, player.pos.y + 200, player.pos.z + 80);
  sun.target.position.set(player.pos.x, player.pos.y, player.pos.z);
  sun.target.updateMatrixWorld();

  // счётчик кадров (для замера FPS на реальной видеокарте)
  fpsAcc += dt; fpsN++;
  if (fpsAcc >= 0.5) {
    fpsEl.textContent = `${Math.round(fpsN / fpsAcc)} FPS · ${renderer.info.render.calls} draw`;
    fpsAcc = 0; fpsN = 0;
  }

  renderer.render(scene, camera);
}
requestAnimationFrame(loop);
