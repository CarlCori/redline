import * as THREE from 'three';
import { World, setSeed, mapSeed } from './world.js';
import { Player } from './player.js';
import { Input } from './input.js';
import { createAudio } from './audio.js';
import { Net, wsUrl } from './net.js';
import { Session } from './session.js';
import { daySeed } from './protocol.js';
import { loadOpts, optsFromUrl } from './opts.js';
import { loadGhosts, saveGhosts, Ghost, ghostFor } from './ghost.js';
import { roomKey } from './protocol.js';
import { msToNextDay, leaderOf } from './day.js';
import { buildAvatar } from './avatar.js';
import { createNav } from './nav.js';
import { createMinimap } from './minimap.js';
import { Challenges } from './challenges.js';
import { Achievements, ACH_IDS } from './achievements.js';
import { createUI } from './ui.js';
import { createSceneRig, applyTod } from './scene.js';
import { createLimbs } from './limbs.js';
import { COSMETICS, DEFAULT, load, save, find, paletteFor, owned, valid, toastFor } from './cosmetics.js';
import { Style } from './style.js';
import { Tutorial } from './tutorial.js';
import { aimAt, lerpYaw } from './aim.js';

// ---------------- рендер ----------------

const app = document.getElementById('app');
let lastWall = false;
let wasSlide = false, wasClimb = false, wasAir = false, wasGround = false;

// настройки игрока: localStorage + ?sens/&fov/&shadows
const opts = { ...loadOpts(), ...optsFromUrl(location.search) };
const rig = createSceneRig(app, opts);
const { renderer, scene, camera, sun } = rig;

// S5: руки/ноги от первого лица — крепятся к камере, ?limbs=0 выключает
const limbs = createLimbs(camera);
scene.add(camera); // риг viewmodel должен быть в сцене
limbs.setVisible(opts.limbs !== false);

// S13: косметика — палитры, цвет призрака, след зипа
const cos = valid(load(), ach);
const applyCos = () => {
  const pal = paletteFor(cos.limbs);
  if (pal) limbs.applyPalette(pal);
  const g = find('ghost', cos.ghost);
  if (g) {
    ghostAv.group.traverse((o) => {
      if (o.material) o.material.color.setHex(g.color);
    });
  }
  if (cos.trail !== 'off') {
    // trail создан ниже (в loop)
  }
};
applyCos();

// ---------------- мир и игрок ----------------

// «забег дня»: по умолчанию сид = день по МСК, все свои бегут один город в сутки.
// ?seed=123 — конкретная комната, ?seed=random — случайная.
const params = new URLSearchParams(location.search);
const seedParam = params.get('seed');
if (seedParam === 'random') setSeed((Date.now() % 1000000) | 1);
else if (seedParam !== null && seedParam !== '') setSeed(parseInt(seedParam, 10) || daySeed());
else setSeed(daySeed());
let world = new World().build();
const cityWorld = world;    // город кэшируем: при возврате из мира-обби не пересобираем
let obbyWorld = null;       // мир-обби строится лениво, один раз (2 мс без города)
world.group.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
const urlRoute = params.get('route') === 'roofs' ? 'roofs' : null;
if (urlRoute) world.setRoute(urlRoute);
scene.add(world.group);
  applyTod(rig, world, opts.tod);

const player = new Player(world);
// старт на обучающем курсе (случайный город — клавиша T)
player.pos.copy(world.courseSpawn);
player.yaw = world.courseSpawnYaw ?? 0;
const audio = createAudio();
player.sfx = (name, vol, surf) => audio.play(name, ui.isMuted() ? 0 : vol, surf);
const input = new Input(renderer.domElement);

// блох (карabin) на зиплайне
const pulley = new THREE.Mesh(
  new THREE.SphereGeometry(0.14, 10, 8),
  new THREE.MeshLambertMaterial({ color: 0x22262c })
);
pulley.visible = false;
scene.add(pulley);

// ---------------- HUD, навигация, настройки ----------------

const el = (id) => document.getElementById(id);
const nav = createNav({
  scene, world, player,
  navEl: el('nav'), arrowEl: el('arrow'), navText: el('navText'), cpHintEl: el('cpHint'),
});

const ach = new Achievements();
const style = new Style();
const tutorial = new Tutorial({
  getItem: (k) => {
    if (k === 'redline.tutorial') {
      const raw = localStorage.getItem(k);
      const tutorialParam = params.get('tutorial');
      if (tutorialParam === '0') return 'skip';
      if (tutorialParam === '1') return null;
      return raw;
    }
    return null;
  },
  setItem: (k, v) => {
    if (k === 'redline.tutorial') {
      const tutorialParam = params.get('tutorial');
      if (tutorialParam === '0') return;
      localStorage.setItem(k, v);
      return;
    }
    return null;
  },
});
let tutElBound = false;
const session = new Session({
  world, player,
  best: readJSON('redline.best'), top: readJSON('redline.top'),
  save: (b) => writeJSON('redline.best', b),
  saveTop: (t) => writeJSON('redline.top', t),
  ghosts: readJSON('redline.ghost'),
  saveGhost: (g) => writeJSON('redline.ghost', g),
});

function readJSON(key) {
  try { return JSON.parse(localStorage.getItem(key) || '{}') || {}; } catch (e) { return {}; }
}
function writeJSON(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) {}
}

// ---- онлайн: чужие бегуны, старт забега от сервера, онлайн-топ ----
// ?mp=1 — включить онлайн, ?mp=0 — выключить; без релея игра молча остаётся одиночной
// ник: из ?name=..., иначе свой из localStorage, иначе «бегун-NNNN» — чтобы в комнате были различимы
const myName = (() => {
  try {
    const q = params.get('name');
    const stored = localStorage.getItem('rl:name') || '';
    if (q) { localStorage.setItem('rl:name', q.slice(0, 16)); return { name: q.slice(0, 16), persist: true }; }
    // явный ник — постоянный; случайный — только на эту вкладку, чтобы таб-тесты были различимы
    let n = sessionStorage.getItem('rl:name') || stored;
    if (!n) { n = `бегун-${Math.floor(1000 + Math.random() * 9000)}`; sessionStorage.setItem('rl:name', n); }
    return { name: n, persist: !!stored };
  } catch { return { name: '', persist: false }; }
})();
const mpParam = params.get('mp');
const net = new Net({
  scene, route: urlRoute || 'course', seed: mapSeed(), name: myName.name, persist: myName.persist,
  url: mpParam === '0' ? null : (typeof location !== 'undefined' ? wsUrl(location) : null),
});
net.connect();
let wasRunOn = false;
let leaderGhost = null;
net.requestGhost(session.world.route, session.seed());

const ui = createUI({ world, player, session, net, input, audio, opts, renderer, sun, nav, ach, cos, applyCos });

// миникарта: радар с центром на игроке, обновляется 10 раз в секунду
const minimap = createMinimap(world, document.getElementById('minimap'));
let mmT = 0;

// призрак лучшего забега: полупрозрачный аватар, едет по записанной траектории (E2)
const ghostAv = buildAvatar(0, 'призрак');
// S8: призрак лидера дня — другой оттенок (янтарный), отдельный аватар
const leaderGhostAv = buildAvatar(0, 'лидер');
leaderGhostAv.group.traverse((o) => {
  if (o.material) { o.material.transparent = true; o.material.opacity = 0.55; o.material.depthWrite = false; o.material.color.setHex(0xffb000); }
});
leaderGhostAv.group.visible = false;
scene.add(leaderGhostAv.group);
ghostAv.group.traverse((o) => {
  if (o.material) { o.material.transparent = true; o.material.opacity = 0.4; o.material.depthWrite = false; }
});
ghostAv.group.visible = false;
scene.add(ghostAv.group);

ui.updateRoom();
ui.updateRecLink();
ui.beaconLine(session.beacons.size); // S4.1: счётчик маяков
// S4.1: уже собранные маяки прячем при старте (иначе после перезагрузки они снова видны)
for (const b of world.beacons || []) if (session.beacons.has(b.id)) world.setBeaconTaken(b.id);
ui.bindNick(myName);
ui.bindCopyLink();
ui.bindFinActions();
ui.bindOverlay();
ui.initOpts();

let duel = null;
let duelStats = { wins: 0, losses: 0 };
let duelStreak = 0;

function duelPoint() {
  const cp = world.checkpoints[world.cpIndex];
  if (!cp) return null;
  return { x: cp.x, y: cp.y, z: cp.z };
}

function inviteDuel() {
  if (net.status !== 'online') { ui.toast('Онлайн не подключён', 1800); return; }
  if (session.runOn || session.finished) { ui.toast('Не сейчас — идёт забег', 1800); return; }
  const others = [...net.others.values()].filter((o) => o.id !== net.id);
  if (!others.length) { ui.toast('В комнате никого нет', 1800); return; }
  const o = others[0];
  const p = duelPoint();
  if (!p) { ui.toast('Нет чекпоинта', 1800); return; }
  net.duel(o.id, p.x, p.y, p.z);
}

window.addEventListener('keydown', (e) => {
  if (e.target && e.target.tagName === 'INPUT') return;
  if (e.code === 'Enter' && session.finished) { ui.restart(); return; }
  if (e.code === 'KeyM') ui.toggleMute();
  if (e.code === 'Digit3' && !session.finished) session.setRoute('obby');
  if (e.code === 'KeyG') {
    if (duel && duel.state === 'active') return;
    inviteDuel();
  }
  if (e.code === 'KeyJ' && duel && duel.state === 'pending') {
    duel.state = 'accepting';
    net.duelAccept(duel.id);
    ui.hideDuelInvite();
  }
  if (e.code === 'KeyK' && duel && duel.state === 'pending') {
    duel.state = 'declined';
    net.duelDecline(duel.id);
    ui.hideDuelInvite();
  }
});

window.addEventListener('resize', () => rig.resize());

// ---- ачивки (S6) ----
// при подключении: сливаем серверный список с локальным и шлём локальные, которых нет на сервере
net.onAchievements = (list) => {
  const before = [...ach.got];
  ach.merge(list);
  // локальные, которых нет на сервере, шлём (прогресс не теряется при первом онлайне)
  const server = new Set(list || []);
  for (const id of before) if (!server.has(id)) net.sendAchievement(id);
};
net.onDuelAsk = (m) => {
  duel = { id: m.id, opponent: m.from, point: m.point, t0: m.t0, deadline: m.deadline, state: 'pending', from: m.name };
  ui.showDuelInvite(m);
};
net.onDuelSent = (m) => {
  if (duel && duel.state === 'pending') duel.state = 'sent';
  ui.toast('Вызов отправлен', 1600);
};
net.onDuelStart = (m) => {
  duel = { id: m.id, opponent: m.from === net.id ? m.to : m.from, point: m.point, t0: m.t0, deadline: m.deadline, state: 'active' };
  ui.showDuelHud(duel);
};
net.onDuelEnd = (m) => {
  duel = null;
  ui.hideDuelHud();
  ui.hideDuelInvite();
  const winner = m.winner;
  if (winner === net.id) {
    duelStreak++;
    ach.note('duel', { outcome: 'win', streak: duelStreak });
    ui.toast('Победа в дуэли!', 2500);
  } else if (winner === null) {
    ui.toast('Дуэль завершилась', 2000);
  } else {
    duelStreak = 0;
    ui.toast('Поражение в дуэли', 2000);
  }
  if (m.winner === net.id) ach.note('duel', { outcome: 'participate' });
};
net.onDuelStats = (m) => {
  ui.setDuelStats(m.wins, m.losses);
};
net.onDuelErr = (m) => {
  if (duel) duel = null;
  ui.toast('Дуэль прервана: ' + (m.reason || 'отклонена'), 2000);
};

net.onRecords = (records) => {
  const selfId = net.id;
  if (!selfId) return;
  const idx = records.findIndex((e) => e.id === selfId || e.name === net.name);
  if (idx === 0) ach.note('dayTop', { isTop: true });
};

// S8: призрак лидера дня — запрашиваем при подключении и после финиша
net.onGhost = (g) => {
  if (!g || !Array.isArray(g.pts) || g.pts.length < 2) { leaderGhost = null; return; }
  if (g.room !== roomKey(session.world.route, session.seed())) { leaderGhost = null; return; }
  leaderGhost = new Ghost({ t: g.ms, seed: session.seed(), s: g.pts });
};

// ---- DOM-реакция на события забега (вся логика — в Session) ----
session.onSplit = (s) => { ui.showSplit(s); };
ach.onReport = (id) => { if (net.status === 'online') net.sendAchievement(id); };
ach.onUnlock = ({ id, title }) => {
  if (!ui.isMuted()) audio.play('cp', 0.5);
  const cos = valid(load(), ach);
  const newItems = [];
  for (const g of ['limbs','ghost','trail']) {
    for (const item of COSMETICS[g]) {
      if (item.price === id) newItems.push(item.name);
    }
  }
  const toast = newItems.length ? `🏆 Ачивка: ${title} · 🎁 ${newItems.join(', ')}` : `🏆 Ачивка: ${title}`;
  ui.toast(toast, 2500);
  // применить косметику сразу после ачивки
  const c = valid(load(), ach);
  cos.limbs = c.limbs; cos.ghost = c.ghost; cos.trail = c.trail;
  applyCos();
  save(cos);
};

session.onFinish = ({ time, best, record, splits, top, placement, medal }) => {
  ui.showFinish({ time, best, record, splits, top, placement, medal });
  if (net.status === 'online') net.finishRun(world.cpIndex);
  if (net.status === 'online' && record && session.rec.length >= 2) {
    net.sendGhost(session.world.route, session.seed(), time, session.rec);
  }
  // финиш: снимаем захват мыши — карточку с временем и таблицей видно,
  // клик продолжает забег, R начинает заново
  if (document.exitPointerLock) document.exitPointerLock();
  if (!ui.isMuted()) audio.play('finish', 0.6);
  ach._newNames = [];
  ach.note('finish', {
    route: session.world.route, time: time, medal, record, best,
    prevBest: session.best[session.world.route],
    deaths: session.deaths,
    respawns: session.player.respawnCount - session.seenRespawns,
    ghost: session.ghost,
    night: opts.tod === 'night',
  });
  ui.achLine(ach.count().got, ACH_IDS.length);
  if (ach._newNames && ach._newNames.length) ui.showNewAchievements(ach._newNames);
  ach._newNames = [];
  // панель открывается пользователем через summary
};
// падение в лаву: короткое сообщение и звук, таймер забега не прерывается
session.onDeath = ({ deaths, cp }) => {
  style.death();
  ui.toast(`Упал! CP ${cp} · смертей ${deaths}`, 2000);
  if (!ui.isMuted()) audio.play('hardland', 0.5);
};

// S4.1: подбор маяка — прячем меш, шлём на сервер, при 16/16 позолоченный аватар
session.onBeacon = ({ id, n, all }) => {
  world.setBeaconTaken(id);
  ui.beaconLine(n);
  if (all) ui.toast('Все маяки собраны!', 3200);
  else ui.toast(`Маяк ${n}/16`, 1600);
  if (ui.isMuted()) { /* звук выключен */ } else audio.play('beacon', 0.4);
  net.beacon(id);
  ach.note('beacon', { n });
  if (all) {
    for (const g of [net.avatars, ghostAv.group]) {
      g.traverse((o) => { const m = o.material;
        if (o.isMesh && m && m.color) m.color.setHex(0xffd15c);
      });
    }
  }
};

// S4.2: вызовы города — свободный режим, HUD-цель под миникартой
const chal = new Challenges(world, localStorage);
chal.loadStreak();
chal.onStart = (ch) => {
  ui.toast("Вызов: " + ch.title, 2000);
};
chal.onWin = (ch, streak) => {
  ui.chalLine(null);
  ui.toast("Вызов выполнен: " + ch.title + " · стрик " + streak, 2000);
  if (!ui.isMuted()) audio.play("cp", 0.5);
  ach.note('challengeWin', { streak });
};
chal.onFail = () => {
  ui.chalLine(null);
  ui.toast("Вызов провален", 2000);
};

session.onRoute = () => {
  nav.buildRings(); ui.hideRunUI(); ui.updateRoom(); ui.updateRecLink();
};
session.onCourseReset = () => {
  nav.buildRings();
  ui.hideRunUI();
  // R после финиша: захвата мыши нет — возвращаем оверлей управления
  ui.overlay.classList.toggle('hidden', input.locked);
};

// ---- портал в другой мир (S2b) -------------------------------------------
// Переключение — смена ссылки на group: город не пересобирается, мир-обби
// строится один раз при первом входе. Кадр перехода маскирует затемнение.
const fadeEl = el('fade');
const minimapEl = el('minimap');
let fade = 0;                  // 0..1, убывает за 0.4 с

function switchWorld(to) {
  if (to === 'obby2') {
    if (!obbyWorld) {
      obbyWorld = new World({ obbyWorld: true }).build();
      obbyWorld.group.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    }
  }
  const next = to === 'obby2' ? obbyWorld : cityWorld;
  if (next === world) return;
  fade = 1;
  scene.remove(world.group);
  world.group.visible = false;    // выключенный мир не рендерим, но держим в памяти
  world = next;
  world.group.visible = true;
  scene.add(world.group);
  applyTod(rig, world, opts.tod);
  player.world = world;
  session.world = world;
  nav.setWorld(world);
  session.setRoute(world.route);  // старт на чекпоинте нового мира, таймер сброшен
  if (!world.obbyWorld && world.portals.length) {
    // обратно — выходим из портала на площади, а не с начала курса
    const q = world.portals[0];
    player.pos.set(q.x + 3, q.y + 0.1, q.z);
    player.yaw = Math.PI / 2;
  }
  minimapEl.style.display = world.obbyWorld ? 'none' : '';   // карты города в мире-обби нет
  ui.toast(world.obbyWorld ? 'Мир-обби: 60 чекпоинтов, три высоты' : 'Город', 2200);
  if (!ui.isMuted()) audio.play('cp', 0.5);
}

// «E» в радиусе арки — переход; физика и чекпоинты этого кадра не нужны
function checkPortal() {
  const ps = world.portals;
  if (!ps || !ps.length) return false;
  for (const q of ps) {
    if (Math.abs(player.pos.y - q.y) > 3.5) continue;
    const d = Math.hypot(player.pos.x - q.x, player.pos.z - q.z);
    if (d > q.r) continue;
    if (!input.consume('KeyE')) continue;
    switchWorld(q.to);
    return true;
  }
  return false;
}

if (params.get('route') === 'obby2') switchWorld('obby2');

// ?route=roofs — сразу на старте маршрута, таймер ждёт ухода со старта
nav.buildRings();
if (urlRoute) session.teleportStart();

// кольцо пройденного чекпоинта меняет цвет
const _passWrap = session.passCheckpoints.bind(session);
session.passCheckpoints = () => {
  const before = world.cpIndex;
  const hit = _passWrap();
  if (hit) nav.markPassed(before - 1);
  if (hit) chal.onCp();
  return hit;
};

// ?debug=1 — отладочный хук приёмки (создаётся один раз, а не каждый кадр)
if (params.get('debug') === '1') {
  window.__dbg = {
    player, input, session, net, ui, nav, ghostAv, minimap,
    get world() { return world; },      // мир меняется через портал
    switchWorld,
    get runT() { return session.runT; },
    get runOn() { return session.runOn; },
    get finished() { return session.finished; },
    get frames() { return renderer.info.render.frame; },
    get route() { return world.route; },
    resetRecords: () => { ui.resetRecords(); style.death(); tutorial.reset(); },
    teleport(i) {
      const c = world.checkpoints[i];
      if (!c) return false;
      player.pos.set(c.x, c.y + 0.1, c.z); player.vel.set(0, 0, 0);
      return true;
    },
  };
}

// ---- версия + SW + ошибки ----
window.__ver = __VER__;
const devNoteEl = document.getElementById('devNote');
if (devNoteEl) devNoteEl.textContent = `REDLINE v${__VER__} · клавиатура + мышь`;

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
  let toastShown = false;
  navigator.serviceWorker.updatefound?.addEventListener('updatefound', () => {
    if (toastShown) return;
    toastShown = true;
    const t = document.getElementById('toast');
    if (t) { t.textContent = 'Обновление игры — перезагрузите страницу (Ctrl+F5)'; t.classList.remove('hidden'); setTimeout(() => t.classList.add('hidden'), 4000); }
  });
}

window.addEventListener('error', (e) => {
  console.error('[redline] ' + (e.message || e.error?.message || String(e)));
});

// ---------------- цикл ----------------

let prev = performance.now();
let tilt = 0;
let fov = opts.fov;
let recSig = '';   // подпись онлайн-топа
let histSig = '';  // подпись «моих забегов»

function loop(now) {
  const dt = Math.min((now - prev) / 1000, 0.05);
  prev = now;

  // обзор мышью
  if (input.locked) {
    const m = input.takeMouse();
    player.yaw -= m.x * opts.sens;
    player.pitch = THREE.MathUtils.clamp(player.pitch - m.y * opts.sens, -1.55, 1.55);
  }

  // пауза: если захват мыши потерян (Esc, Alt-Tab), игра не двигается
  const paused = !input.locked;
  // портал: «E» у арки меняет мир; затемнение гасит кадр перехода
  if (!paused) checkPortal();
  if (fade > 0) {
    fade = Math.max(0, fade - dt / 0.4);
    fadeEl.style.opacity = fade.toFixed(3);
  }
  // динамические платформы обби: мигание и движение считаются до физики
  world.tickDyn(dt, now / 1000);
  world.tickBeacons(now / 1000); // S4.1: ромбы маяков крутятся
  if (paused) input.clearHeld(); // удержание сбрасываем, нажатия-кадра остаются для клавиш меню
  if (!paused) player.update(dt, input);
  if (!paused) limbs.update(dt, player); // S5: анимация рук/ноги от первого лица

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
  if (hsig !== histSig) { histSig = hsig; ui.updateMyRuns(); }

  // онлайн-топ на карточке финиша — свежий: перерисовываем, когда сервер прислал новые рекорды
  if (session.finished && !ui.finishEl.classList.contains('hidden')) {
    const sig = net.info().records.map((e) => `${e.id}:${e.ms}`).join(',');
    if (sig !== recSig) { recSig = sig; ui.renderFinish(); }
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
  // S8: призрак лидера дня — отдельный аватар, не показывать если это тот же забег
  if (leaderGhost && leaderGhost.active && (!gh || leaderGhost.data.seed !== gh.data.seed || leaderGhost.data.s.length !== gh.data.s.length || leaderGhost.data.s[0][0] !== gh.data.s[0][0])) {
    leaderGhostAv.group.visible = true;
    leaderGhostAv.group.position.set(leaderGhost.pos.x, leaderGhost.pos.y, leaderGhost.pos.z);
    leaderGhostAv.update(dt, 6, false);
  } else {
    leaderGhostAv.group.visible = false;
  }
  // S8: призрак лидера виден только если его время не хуже моего лучшего
  if (leaderGhost && leaderGhost.active && session.best[session.world.route] != null && leaderGhost.data.t > session.best[session.world.route]) {
    leaderGhostAv.group.visible = false;
  }
  // S8: блок «Забег дня» — обновляется не чаще 1 раза в секунду
  const daySeedValue = daySeed();
  const isDayRoom = session.seed() === daySeedValue;
  const msToNext = msToNextDay(Date.now());
  const records = net.info().records || [];
  const leader = leaderOf(records);
  const meId = net.id;
  const myBest = session.best[session.world.route];
  const meMs = myBest != null ? myBest * 1000 : null;
  ui.updateDay({ seed: session.seed(), msToNext, myBest: meMs, leader, meId, meMs, isDayRoom });
  ui.updateStyleBest(style);
  style.tick(performance.now());
  ui.updateHud({ dt, paused, style, tutorial });
  nav.updateNav();

  // S12: туториал — свободная игра, шаг по событию
  if (!session.runOn && !session.finished && !paused) {
    if (player._jumped) { player._jumped = false; const r = tutorial.note('jump'); if (r) ui.showTutorial(r.step, r.text); }
    if (player._slid) { player._slid = false; const r = tutorial.note('slide'); if (r) ui.showTutorial(r.step, r.text); }
    if (player._walled) { player._walled = false; const r = tutorial.note('wall'); if (r) ui.showTutorial(r.step, r.text); }
    if (player._zipped) { player._zipped = false; const r = tutorial.note('zip'); if (r) ui.showTutorial(r.step, r.text); }
    if (tutorial.done) { ui.hideTutorial(); tutorial.finish(); ach.note('tutorial', { done: true }); }
  }
  // кнопка «Пропустить» на #tut — пропускаем весь туториал
  if (!tutElBound) {
    tutElBound = true;
    const t = document.getElementById('tut');
    if (t) t.addEventListener('click', (e) => {
      if (e.target.classList.contains('skip')) { tutorial['skip'](); ui.hideTutorial(); }
    });
  }
  if (input.consume('KeyF')) {
    const cp = world.checkpoints[world.cpIndex];
    if (cp) {
      const a = aimAt(player.pos, { x: cp.x, y: cp.y + 1.2, z: cp.z });
      const d = lerpYaw(player.yaw, a.yaw, 0.35);
      player.yaw = d;
      player.pitch = Math.max(-1.55, Math.min(1.55, a.pitch));
    }
  }

  // ветер по высоте и скорости; скрип зиплайна
  const alt = Math.min(1, player.pos.y / 120) * 0.7 + Math.min(1, player._horizLen() / 18) * 0.3;
  const muted = ui.isMuted();
  audio.setWind(muted || paused ? 0 : alt);
  audio.zipLoop(player.state === 'zip' && !muted && !paused); // непрерывный шум вместо писка

  // камера
  // кувырок: камера переворачивается вокруг оси взгляда
  const ROLL_TIME = 0.62;
  const spin = player.rollT > 0 ? (1 - player.rollT / ROLL_TIME) * Math.PI * 2 : 0;
  const dip = player.rollT > 0 ? Math.sin(Math.min(1, 1 - player.rollT / ROLL_TIME) * Math.PI) * 0.5 : 0;
  const slideDip = player.sliding ? 0.18 : 0;
  camera.position.set(player.pos.x, player.pos.y + player.eyeHeight - dip - slideDip, player.pos.z);
  camera.rotation.y = player.yaw;
  camera.rotation.x = player.pitch
    + (player.rollT > 0 ? -spin - dip * 0.4 : 0)
    - (player.sliding ? 0.1 : 0);

  const targetTilt = player.state === 'wall' ? 0.13 : 0;
  tilt += (targetTilt - tilt) * Math.min(1, 8 * dt);
  camera.rotation.z = tilt + (player.sliding ? 0.05 : 0); // кувырок вперёд, не вбок

  const speed = player.vel.length();
  const targetFov = opts.fov + Math.min(14, speed * 1.1) + (player.sprinting ? 3 : 0);
  fov += (targetFov - fov) * Math.min(1, 6 * dt);
  if (Math.abs(camera.fov - fov) > 0.05) {
    camera.fov = fov;
    camera.updateProjectionMatrix();
  }

  // дуэль: касание точки после t0
  if (duel && duel.state === 'active' && performance.now() >= duel.t0) {
    const d = Math.hypot(player.pos.x - duel.point.x, player.pos.z - duel.point.z);
    if (Math.abs(player.pos.y - duel.point.y) <= 4 && d <= 3) {
      net.duelWin(duel.id);
      duel = null;
    }
  }

  // зиплайн-блох (S4.2: onZip — один раз на заход, не на каждый кадр)
  let wasZip = false;
  let zipSeen = false;
  const onZip = player.state === 'zip' && player.zip;
  if (onZip && !chal._zipSeen) { chal._zipSeen = true; chal.onZip(); }
  if (!onZip) chal._zipSeen = false;
  if (player.state === 'zip' && player.zip) {
    const p = player.zip.zip.a.clone().addScaledVector(player.zip.zip.dir, player.zip.t * player.zip.zip.len);
    pulley.position.copy(p);
    pulley.visible = true;
    if (onZip && !zipSeen) { ach.note('zip'); zipSeen = true; }
  } else {
    pulley.visible = false;
    if (wasZip && !onZip && player.state !== 'zip') ach.note('zipLand');
    if (wasZip && !onZip) zipSeen = false;
  }
  wasZip = onZip;

  // S11: стиль — зип (один раз на заход), приземление после зипа
  if (onZip && !zipSeen) {
    const r = style.zip(performance.now());
    if (r) ui.toast(`+${r.points} ЗИП ×${r.mult}`, 1800);
    ach.note('style', { score: style.score, combo: style.combo });
  }
  if (wasZip && !onZip && player.state !== 'zip') {
    const r = style.land(0, true);
    if (r) ui.toast(`+${r.points} ПРИЗЕМЛЕНИЕ ×${r.mult}`, 1800);
    ach.note('style', { score: style.score, combo: style.combo });
  }

  // S13: след зипа — THREE.Line из последних точек, гаснет через 0.3 с
  // S13: след зипа — THREE.Line из последних точек, гаснет через 0.3 с
  const trail = cos.trail === 'spark' ? (scene.getObjectByName('zipTrail') || null) : null;
  if (cos.trail === 'spark') {
    if (!trail) {
      trail = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0xffd27f }));
      trail.name = 'zipTrail';
      trail._pts = [];
      trail._t = 0;
      scene.add(trail);
    }
    if (player.state === 'zip' && player.zip) {
      const p = player.zip.zip.a.clone().addScaledVector(player.zip.zip.dir, player.zip.t * player.zip.zip.len);
      trail._pts.push(p);
      if (trail._pts.length > 20) trail._pts.shift();
      trail._t = 0;
    } else {
      trail._t += dt;
      if (trail._t > 0.3) trail._pts = [];
    }
    if (trail._pts.length > 0) {
      const arr = [];
      for (const p of trail._pts) { arr.push(p.x, p.y, p.z); }
      trail.geometry = new THREE.BufferGeometry();
      trail.geometry.setAttribute('position', new THREE.BufferAttribute(arr, 3));
      trail.visible = true;
    } else {
      trail.visible = false;
    }
  } else {
    const t = scene.getObjectByName('zipTrail');
    if (t) { scene.remove(t); }
  }

  // S6: бег по стене — накопление подъёма
  const wasWall = player.state === 'wall';
  if (wasWall) {
    const dy = player.vel.y * dt;
    if (dy > 0) ach.note('wallUp', { dy });
  } else {
    if (lastWall) ach.note('wallLand');
  }
  lastWall = wasWall;

  // S11: стиль — воллран, подкат, труба, полёт
  if (wasWall) { const r = style.wall(dt); if (r) { ui.toast(`+${r.points} ВОЛЛ ×${r.mult}`, 1800); ach.note('style', { score: style.score, combo: style.combo }); } }
  if (!wasWall && lastWall) style.wallEnd();
  if (player.sliding) { const r = style.slide(dt); if (r) { ui.toast(`+${r.points} ПОДКАТ ×${r.mult}`, 1800); ach.note('style', { score: style.score, combo: style.combo }); } }
  if (!player.sliding && wasSlide) style.slideEnd();
  if (player.state === 'climb') { const r = style.climb(dt); if (r) { ui.toast(`+${r.points} ТРУБА ×${r.mult}`, 1800); ach.note('style', { score: style.score, combo: style.combo }); } }
  if (player.state !== 'climb' && wasClimb) style.climbEnd();
  if (player.state === 'air' && !player.grounded) { const r = style.air(dt); if (r) { ui.toast(`+${r.points} ПОЛЁТ ×${r.mult}`, 1800); ach.note('style', { score: style.score, combo: style.combo }); } }
  if (player.grounded && !wasGround && wasAir) { const r = style.land(0, false); if (r) { ui.toast(`+${r.points} ПРИЗЕМЛЕНИЕ ×${r.mult}`, 1800); ach.note('style', { score: style.score, combo: style.combo }); } }
  wasSlide = player.sliding; wasClimb = player.state === 'climb'; wasAir = player.state === 'air' && !player.grounded; wasGround = player.grounded;

  // S6: скорость
  const spd = player._horizLen();
  if (spd >= 18 && player.state !== 'zip') ach.note('speed18', { speed: spd });

  // S6: крыша города — касание самой высокой
  const tall = world._tallBuildings.reduce((m, b) => (!m || b.top > m.top) ? b : m, null);
  if (tall) {
    const d = Math.hypot(player.pos.x - tall.x, player.pos.z - tall.z);
    if (Math.abs(player.pos.y - tall.top) <= 1.5 && d <= 3) ach.note('roofTop', { touched: true });
  }

  // S6: комната — 3 секунды
  if (net.status === 'online' && net.online >= 2) {
    ach._room2Count = (ach._room2Count || 0) + dt;
    if (ach._room2Count >= 3) { ach.note('room2', { sec: 3 }); ach._room2Count = 0; }
  } else {
    ach._room2Count = 0;
  }


  // S4.2: подкат и пожарка — условия вызовов
  {
    chal.noteSlide(player._horizLen(), player.sliding, performance.now());
  }

  // S4.2: тик вызовов города и HUD
  {
    const now = performance.now();
    chal.tick(now, session);
    chal.update(now, player, dt);
    const ch = chal.active;
    if (ch && ch.sec > 0) {
      const left = Math.max(0, Math.round((ch.t0 + ch.sec * 1000 - now) / 1000));
      ui.chalLine(ch.title + " · " + left + " с", chal.progressText());
    } else if (ch) {
      ui.chalLine(ch.title, chal.progressText());
    } else {
      ui.chalLine(null);
    }
  }

  // S4.2: касание разных кровель
  if (chal.active && chal.active.id === 'roofs' && player.grounded) {
    for (const c of world.colliders) {
      if (!c.roof) continue;
      if (Math.abs(player.pos.x - c.x) < c.hw + 0.5 && Math.abs(player.pos.z - c.z) < c.hd + 0.5) {
        chal.onRoof(c.x, c.z);
        break;
      }
    }
  }

  if (duel && duel.state === 'active') {
    const left = Math.max(0, Math.round((duel.deadline - performance.now()) / 1000));
    ui.updateDuelHud(duel, left);
  }
  ui.updateFps(dt);

  // миникарта: 10 Гц, иначе канвас едыст слишком дорого
  mmT -= dt;
  if (mmT <= 0) {
    mmT = 0.1;
    minimap.draw(player, session, net, `${session.world.route} · ${session.seed()}`, duel && duel.state === 'active' ? duel.point : null);
  }

  rig.followSun(player.pos);

  renderer.render(scene, camera);
  input.endFrame(); // конец кадра: нажатия читаются до очистки

  requestAnimationFrame(loop);
}

requestAnimationFrame(loop);
