import * as THREE from 'three';
import { World } from './world.js';
import { Player } from './player.js';
import { Input } from './input.js';
import { createAudio } from './audio.js';
import { setSeed, mapSeed, getSeed } from './world.js';
import { Net, wsUrl } from './net.js';
import { Session, fmt, MEDAL_NAMES } from './session.js';
import { daySeed } from './protocol.js';
import { loadOpts, saveOpts, optsFromUrl, OPTS_DEFAULT } from './opts.js';
import { loadGhosts, saveGhosts } from './ghost.js';
import { buildAvatar } from './avatar.js';

// ---------------- рендер ----------------

const app = document.getElementById('app');

// настройки игрока: localStorage + ?sens/&fov/&shadows
const opts = { ...loadOpts(), ...optsFromUrl(location.search) };
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = opts.shadows !== false;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
app.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x8fb4d9);
scene.fog = new THREE.Fog(0x8fb4d9, 260, 1500);

const camera = new THREE.PerspectiveCamera(opts.fov, window.innerWidth / window.innerHeight, 0.1, 2400);
camera.rotation.order = 'YXZ';

const hemi = new THREE.HemisphereLight(0xbfd6ff, 0x5c5f52, 0.95);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff2df, 1.15);
sun.position.set(400, 700, 250);
scene.add(sun);
// тени в ограниченном радиусе вокруг игрока — дешёво и видно только рядом
sun.castShadow = opts.shadows !== false;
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

// «забег дня»: по умолчанию сид = день по МСК, все свои бегут один город в сутки.
// ?seed=123 — конкретная комната, ?seed=random — случайная.
const seedParam = new URLSearchParams(location.search).get('seed');
if (seedParam === 'random') setSeed((Date.now() % 1000000) | 1);
else if (seedParam !== null && seedParam !== '') setSeed(parseInt(seedParam, 10) || daySeed());
else setSeed(daySeed());
const world = new World().build();
world.group.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
const urlRoute = new URLSearchParams(location.search).get('route') === 'roofs' ? 'roofs' : null;
if (urlRoute) world.setRoute(urlRoute);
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

overlay.addEventListener('click', (e) => {
  // клик по нику и кнопкам не захватывает мышь
  if (e.target && e.target.closest && e.target.closest('input, button, details, summary, label, a')) return;
  audio.unlock();
  const r = input.requestLock(renderer.domElement);
  if (r && r.catch) r.catch(() => {}); // Chrome может отклонить повторный запрос
});
document.addEventListener('pointerlockchange', () => {
  // после финиша оверлей не показываем: легенда управления закрывает карточку рекорда
  overlay.classList.toggle('hidden', input.locked || session.finished);
  // продолжить после финиша: карточку убирает клик; R и Enter — начать заново
  if (input.locked && !session.finished) finishEl.classList.add('hidden');
});

window.addEventListener('keydown', (e) => {
  if (e.target && e.target.tagName === 'INPUT') return; // печатаем ник — не играем
  if (e.code === 'Enter' && session.finished) {
    // ещё раз: карточка убирается, курс и таймер сбрасываются
    finishEl.classList.add('hidden');
    world.resetCourse();
    buildRings();
    session.reset();
    overlay.classList.toggle('hidden', input.locked);
    return;
  }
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

// маяк у следующего чекпоинта: видно издалека, orientация на крышах без него мучительна
const beaconGeo = new THREE.CylinderGeometry(0.5, 0.5, 60, 10, 1, true);
const beaconMat = new THREE.MeshBasicMaterial({
  color: 0x3ddc84, transparent: true, opacity: 0.25, side: THREE.DoubleSide, depthWrite: false,
});
const beacon = new THREE.Mesh(beaconGeo, beaconMat);
beacon.visible = false;
scene.add(beacon);

const navEl = document.getElementById('nav');
const arrowEl = document.getElementById('arrow');
const navText = document.getElementById('navText');

function updateNav() {
  const cpIndex = world.cpIndex;
  const cp = world.checkpoints[cpIndex];
  if (!cp) { navEl.classList.add('hidden'); beacon.visible = false; return; }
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
  beacon.position.set(cp.x, cp.y + 30, cp.z);
  beacon.visible = true;
  cpHintEl.textContent = cp.hint;
  cpHintEl.classList.remove('hidden');
}

const splitEl = document.getElementById('split');
const fpsEl = document.getElementById('fps');
let fpsAcc = 0, fpsN = 0;
let zipHintT = 0;





// ---- тайм-атака ----
const timerEl = document.getElementById('timer');
const finishEl = document.getElementById('finish');
const finishTitle = document.getElementById('finishTitle');
const finishBody = document.getElementById('finishBody');
let best = {};
try { best = JSON.parse(localStorage.getItem('redline.best') || '{}') || {}; } catch (e) { best = {}; }
let top = {};
try { top = JSON.parse(localStorage.getItem('redline.top') || '{}') || {}; } catch (e) { top = {}; }
const session = new Session({
  world, player, best, top,
  save: (b) => { try { localStorage.setItem('redline.best', JSON.stringify(b)); } catch (e) {} },
  saveTop: (t) => { try { localStorage.setItem('redline.top', JSON.stringify(t)); } catch (e) {} },
  ghosts: (() => { try { return loadGhosts(); } catch (e) { return {}; } })(),
  saveGhost: (g) => saveGhosts(g),
});

// призрак лучшего забега: полупрозрачный аватар, едет по записанной траектории (E2)
const ghostAv = buildAvatar(0, 'призрак');
ghostAv.group.traverse((o) => {
  if (o.material) { o.material.transparent = true; o.material.opacity = 0.4; o.material.depthWrite = false; }
});
ghostAv.group.visible = false;
scene.add(ghostAv.group);

// ---- онлайн: чужие бегуны, старт забега от сервера, онлайн-топ ----
// ?mp=1 — включить онлайн, ?mp=0 — выключить; без релея игра молча остаётся одиночной
const mpParam = new URLSearchParams(location.search).get('mp');
// ник: из ?name=..., иначе свой из localStorage, иначе «бегун-NNNN» — чтобы в комнате были различимы
const myName = (() => {
  try {
    const q = new URLSearchParams(location.search).get('name');
    const stored = localStorage.getItem('rl:name') || '';
    if (q) { localStorage.setItem('rl:name', q.slice(0, 16)); return { name: q.slice(0, 16), persist: true }; }
    // явный ник — постоянный; случайный — только на эту вкладку, чтобы таб-тесты были различимы
    let n = sessionStorage.getItem('rl:name') || stored;
    if (!n) { n = `бегун-${Math.floor(1000 + Math.random() * 9000)}`; sessionStorage.setItem('rl:name', n); }
    return { name: n, persist: !!stored };
  } catch { return { name: '', persist: false }; }
})();
const net = new Net({
  scene, route: urlRoute || 'course', seed: mapSeed(), name: myName.name, persist: myName.persist,
  url: mpParam === '0' ? null : (typeof location !== 'undefined' ? wsUrl(location) : null),
});
net.connect();
let wasRunOn = false;

// ---- оверлей: ник, комната, ссылка «сыграем вместе» ----
const nickInput = document.getElementById('nickInput');
const roomInfo = document.getElementById('roomInfo');
const copyLink = document.getElementById('copyLink');
function roomLabel() {
  return `Комната: ${world.route === 'roofs' ? 'крыши' : 'курс'} · сид ${mapSeed()}`;
}
// мои забеги (история с сервера): сколько и лучшее время
const myRuns = document.getElementById('myRuns');
function updateMyRuns() {
  if (!myRuns) return;
  const h = net.info().history;
  if (!h.length) { myRuns.textContent = ''; return; }
  const best = h.reduce((m, r) => Math.min(m, r.ms), Infinity);
  myRuns.textContent = `Мои забеги: ${h.length} · лучшее ${fmt(best / 1000)}`;
}
// ---- настройки: слайдеры пишут в opts и сохраняются ----
const optSens = document.getElementById('optSens');
const optFov = document.getElementById('optFov');
const optVol = document.getElementById('optVol');
const optShadows = document.getElementById('optShadows');
const optReset = document.getElementById('optReset');
if (optSens) optSens.value = String(opts.sens);
if (optFov) optFov.value = String(Math.round(opts.fov));
if (optVol) optVol.value = String(opts.vol);
if (optShadows) optShadows.checked = opts.shadows !== false;
function applyOpts() {
  saveOpts(opts);
  renderer.shadowMap.enabled = opts.shadows !== false;
  sun.castShadow = opts.shadows !== false;
  world.group.traverse((o) => { if (o.isMesh) o.material.needsUpdate = true; });
  if (audio.setVolume) audio.setVolume(opts.vol);
  audio.mute(!opts.sound);
  muted = !opts.sound;
  muteEl.classList.toggle('hidden', !muted);
}
const bindOpt = (el, key, toNum) => el && el.addEventListener('input', () => {
  const v = el.type === 'checkbox' ? el.checked : toNum(el.value);
  opts[key] = v;
  applyOpts();
});
bindOpt(optSens, 'sens', parseFloat);
bindOpt(optFov, 'fov', (v) => parseFloat(v));
bindOpt(optVol, 'vol', parseFloat);
bindOpt(optShadows, 'shadows', Boolean);
if (optReset) optReset.addEventListener('click', () => {
  Object.assign(opts, OPTS_DEFAULT);
  if (optSens) optSens.value = String(opts.sens);
  if (optFov) optFov.value = String(opts.fov);
  if (optVol) optVol.value = String(opts.vol);
  if (optShadows) optShadows.checked = opts.shadows;
  applyOpts();
});
if (optVol && audio.setVolume) audio.setVolume(opts.vol);

// «Рекорды» открывают таблицу именно нашей комнаты
function updateRecLink() {
  const rl = document.getElementById('recLink');
  if (rl) rl.href = `records.html?route=${encodeURIComponent(world.route)}&seed=${mapSeed()}`;
}
updateRecLink();
if (roomInfo) roomInfo.textContent = roomLabel();
if (nickInput) {
  nickInput.value = myName.name; // видим ник, даже анонимный «бегун-NNNN»
  nickInput.addEventListener('change', () => net.setName(nickInput.value));
  nickInput.addEventListener('keydown', (e) => e.stopPropagation());
}
if (copyLink) {
  copyLink.addEventListener('click', async () => {
    const u = new URL(location.href);
    u.searchParams.set('seed', String(mapSeed()));
    u.searchParams.set('route', world.route);
    copyLink.textContent = 'Ссылка скопирована';
    try { await navigator.clipboard.writeText(u.toString()); } catch { window.prompt('Ссылка:', u.toString()); }
    setTimeout(() => { copyLink.textContent = 'Скопировать ссылку'; }, 2500);
  });
}

function renderFinish() {
  if (!lastFinish) return;
  const { time, b, record, sp, tl, placement, medal } = lastFinish;
  const place = placement > 0 ? `Место в таблице: ${placement}` : '';
  const med = MEDAL_NAMES[medal] || 'Медали нет — быстрее лучшего';
  finishTitle.textContent = record ? 'Новый рекорд!' : 'Финиш';
  const table = tl.map((e, i) => `  ${i + 1}. ${fmt(e.t)} · seed ${e.seed}`).join('\n');
  finishBody.textContent =
    `Время: ${fmt(time)}\nЛучшее: ${fmt(b)}\n${med}${place ? `\n${place}` : ''}\n` +
    sp.map((s, i) => `  ${i + 1}. ${fmt(s)}`).join('\n') +
    (table ? `\nТоп-${tl.length} по маршруту:\n${table}` : '');
  updateRecLink();
  const online = net.info().records; // онлайн-топ всегда свежий
  if (online.length) {
    finishBody.textContent += '\nОнлайн-топ:\n' + online.map((e, i) => `  ${i + 1}. ${e.name} ${fmt(e.ms / 1000)}`).join('\n');
  }
}

// DOM-реакция на события забега (вся логика — в Session)
session.onSplit = ({ prev, total, delta, index, last }) => {
  if (!muted) audio.play('cp', 0.5); // чекпоинт звенит
  // E3: дельта к лучшему забегу маршрута — зелёная, если быстрее
  const dl = delta == null ? '' : `  ${delta <= 0 ? '−' : '+'}${Math.abs(delta).toFixed(2)} с`;
  splitEl.textContent = `Сплит ${prev.toFixed(1)} с · всего ${total.toFixed(1)} с${dl}`;
  splitEl.style.color = delta == null ? '' : (delta <= 0 ? '#8affc1' : '#ff7b7b');
  splitEl.classList.remove('hidden');
  if (last) cpHintEl.textContent = 'Финиш!';
};
let recSig = ''; // подпись онлайн-топа
let histSig = '';
let lastFinish = null; // данные последнего забега — карточку перерисовываем и при новых рекордах
session.onFinish = ({ time, best: b, record, splits: sp, top: tl, placement, medal }) => {
  lastFinish = { time, b, record, sp, tl, placement, medal };
  renderFinish();
  if (net.status === 'online') net.finishRun(world.cpIndex);
  finishEl.classList.remove('hidden');
  timerEl.classList.add('hidden');
  overlay.classList.add('hidden'); // легенда управления не закрывает карточку финиша
  // финиш: снимаем захват мыши — карточку с временем и таблицей видно,
  // клик продолжает забег, R начинает заново
  if (document.exitPointerLock) document.exitPointerLock();
  if (!muted) audio.play('finish', 0.6);
};
function hideRunUI() {
  splitEl.classList.add('hidden');
  finishEl.classList.add('hidden');
  timerEl.classList.add('hidden');
}
session.onRoute = () => { buildRings(); hideRunUI(); if (roomInfo) roomInfo.textContent = roomLabel(); updateRecLink(); };
session.onCourseReset = () => {
  buildRings();
  hideRunUI();
  // R после финиша: захвата мыши нет — возвращаем оверлей управления
  overlay.classList.toggle('hidden', input.locked);
};

// ?route=roofs — сразу на старте маршрута, таймер ждёт ухода со старта
if (urlRoute) { session.teleportStart(); buildRings(); }

// кольцо пройденного чекпоинта меняет цвет
const _passWrap = session.passCheckpoints.bind(session);
session.passCheckpoints = () => {
  const before = world.cpIndex;
  const hit = _passWrap();
  if (hit && cpRings[before - 1]) cpRings[before - 1].material.color.set(0x8affc1);
  return hit;
};

let fov = 75;

// ?debug=1 — отладочный хук приёмки (создаётся один раз, а не каждый кадр)
if (new URLSearchParams(location.search).get('debug') === '1') {
  window.__dbg = {
    player, world, input, session, net, ghostAv,
    get runT() { return session.runT; },
    get runOn() { return session.runOn; },
    get finished() { return session.finished; },
    get frames() { return renderer.info.render.frame; },
    get route() { return world.route; },
    resetRecords() {
      localStorage.removeItem('redline.best'); localStorage.removeItem('redline.top'); localStorage.removeItem('redline.ghost');
      session.best = {}; session.top = {}; session.ghosts = {}; session.ghost = null;
    },
    teleport(i) { const c = world.checkpoints[i]; if (!c) return false;
      player.pos.set(c.x, c.y + 0.1, c.z); player.vel.set(0, 0, 0); return true; },
  };
}

function loop(now) {
  const dt = Math.min((now - prev) / 1000, 0.05);
  prev = now;

  // обзор мышью
  if (input.locked) {
    const m = input.takeMouse();
    player.yaw -= m.x * opts.sens;
    player.pitch = THREE.MathUtils.clamp(player.pitch - m.y * opts.sens, -1.55, 1.55);
  }

  // пауза: если захват мыши потерян (Esc,Alt-Tab), игра не двигается
  const paused = !input.locked;
  if (paused) input.clearHeld(); // удержание сбрасываем, нажатия-кадра остаются для клавиш меню
  if (!paused) player.update(dt, input);

  // маршрут: 1 — курс, 2 — крыши (клавиши читаются до endFrame)
  session.routeKeys((c) => input.consume(c));
  // комната следует за маршрутом: забеги по крышам уходят в свою таблицу
  if (session.route && session.route !== net.route) net.setRoute(session.route);
  // онлайн: старт забега объявляет сервер, чужие аватары двигаются
  if (net.status === 'online') {
    if (session.runOn && !wasRunOn) net.beginRun();
    wasRunOn = session.runOn;
  }
  net.update(dt, player);

  const hsig = net.info().history.map((r) => r.ms).join(',');
  if (hsig !== histSig) { histSig = hsig; updateMyRuns(); }

  // онлайн-топ на карточке финиша — свежий: перерисовываем, когда сервер прислал новые рекорды
  if (session.finished && !finishEl.classList.contains('hidden')) {
    const sig = net.info().records.map((e) => `${e.id}:${e.ms}`).join(',');
    if (sig !== recSig) { recSig = sig; renderFinish(); }
  }
  // таймер, чекпоинты, рекорды — в Session
  session.update(dt, { paused, now });
  // призрак: виден, пока траектория прошлого забега ещё идёт
  const gh = session.ghost;
  ghostAv.group.visible = !!(gh && gh.active);
  if (gh && gh.active) {
    ghostAv.group.position.set(gh.pos.x, gh.pos.y, gh.pos.z);
    ghostAv.update(dt, 6, false);
  }
  timerEl.textContent = fmt(session.runT);
  timerEl.classList.toggle('hidden', session.finished || (!session.runOn && session.runT === 0));
  if (session.splitT <= 0) splitEl.classList.add('hidden');
  updateNav();

  // ветер по высоте и скорости; скрип зиплайна
  const alt = Math.min(1, player.pos.y / 120) * 0.7 + Math.min(1, player._horizLen() / 18) * 0.3;
  audio.setWind(muted || paused ? 0 : alt);
  audio.zipLoop(player.state === 'zip' && !muted && !paused); // непрерывный шум вместо писка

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
  const targetFov = opts.fov + Math.min(14, speed * 1.1) + (player.sprinting ? 3 : 0);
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
  stateEl.textContent = session.finished ? 'Финиш — R заново, Enter ещё раз'
    : (paused ? 'Пауза — кликни, чтобы продолжить'
      : (player.sliding ? 'ПОДКАТ' : (STATE_NAMES[player.state] || player.state)));
  const spd = Math.max(player.vel.length(), player.state === 'wall' && player.wall ? player.wall.s : 0);
  speedEl.textContent = `${Math.round(spd * 3.6)} км/ч`;
  energyFill.style.width = `${Math.round((player.energy / 3.5) * 100)}%`;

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
    const on = net.status === 'online' ? ` · онлайн ${net.online}` : '';
    fpsEl.textContent = `${Math.round(fpsN / fpsAcc)} FPS · ${renderer.info.render.calls} draw${on}`;
    fpsAcc = 0; fpsN = 0;
  }

  renderer.render(scene, camera);
  input.endFrame(); // конец кадра: нажатия читаются до очистки

  requestAnimationFrame(loop); // следующий кадр — иначе цикл останавливается
}

requestAnimationFrame(loop);
