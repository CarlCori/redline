import { fmt, MEDAL_NAMES, goalText } from './session.js';
import { dayBlockLines } from './day.js';
import { saveOpts, OPTS_DEFAULT } from './opts.js';
import { COSMETICS, DEFAULT, load, save, find, paletteFor, owned, valid, toastFor } from './cosmetics.js';
import { ACH_IDS, ACH_META } from './achievements.js';
import { applyTod } from './scene.js';
import { mapSeed } from './world.js';

// DOM-слой игры: HUD, карточка финиша, оверлей, настройки.
// Строковые хелперы (roomLabel, splitText, finishText, ...) — чистые экспорты, их можно проверить без браузера.

export const STATE_NAMES = {
  ground: 'Земля',
  air: 'Воздух',
  wall: 'Бег по стене',
  hang: 'Уступ — W подтянуть, Space прыжок',
  mantle: 'Подтягивание',
  vault: 'Прыжок через препятствие',
  climb: 'Труба / лестница — W вверх, S вниз, Space спрыгнуть',
  zip: 'Зиплайн — Space прыжок, E слезть',
};

// подпись комнаты: маршрут + сид, по ним совпадают рекорды и мультиплеер
export function roomLabel(world, seed = mapSeed()) {
  const names = { roofs: 'крыши', obby: 'обби', obby2: 'мир-обби' };
  return `Комната: ${names[world.route] || 'курс'} · сид ${seed}`;
}

// ссылка на таблицу рекордов именно нашей комнаты
export function recHref(world, seed = mapSeed()) {
  return `records.html?route=${encodeURIComponent(world.route)}&seed=${seed}`;
}

// строка сплита с дельтой к лучшему забегу (E3)
export function splitText(prev, total, delta) {
  const dl = delta == null ? '' : `  ${delta <= 0 ? '−' : '+'}${Math.abs(delta).toFixed(2)} с`;
  return `Сплит ${prev.toFixed(1)} с · всего ${total.toFixed(1)} с${dl}`;
}

export function finishTitle(record) {
  return record ? 'Новый рекорд!' : 'Финиш';
}

// текст карточки финиша: время, лучшее, медаль, место, сплиты, топы
export function finishText(f, online = []) {
  const place = f.placement > 0 ? `Место в таблице: ${f.placement}` : '';
  const med = MEDAL_NAMES[f.medal] || 'Медали нет — быстрее лучшего';
  const goal = goalText(f.route, f.time);
  const table = f.top.map((e, i) => `  ${i + 1}. ${fmt(e.t)} · seed ${e.seed}`).join('\n');
  let txt = `Время: ${fmt(f.time)}\nЛучшее: ${fmt(f.best)}\n${med}${place ? `\n${place}` : ''}${goal ? `\n${goal}` : ''}\n` +
    f.splits.map((s, i) => `  ${i + 1}. ${fmt(s)}`).join('\n') +
    (table ? `\nТоп-${f.top.length} по маршруту:\n${table}` : '');
  if (online.length) {
    txt += '\nОнлайн-топ:\n' + online.map((e, i) => `  ${i + 1}. ${e.name} ${fmt(e.ms / 1000)}`).join('\n');
  }
  return txt;
}

// «мои забеги» с сервера
export function myRunsText(history) {
  if (!history || !history.length) return '';
  const best = history.reduce((m, r) => Math.min(m, r.ms), Infinity);
  return `Мои забеги: ${history.length} · лучшее ${fmt(best / 1000)}`;
}

// строка состояния HUD
export function stateText({ finished, paused, player }) {
  if (finished) return 'Финиш — R заново, Enter ещё раз';
  if (paused) return 'Пауза — кликни, чтобы продолжить';
  if (player.sliding) return 'ПОДКАТ';
  return STATE_NAMES[player.state] || player.state;
}

export function createUI({ world, player, session, net, input, audio, opts, renderer, sun, nav, ach, cos, applyCos }) {
  const el = (id) => document.getElementById(id);
  const overlay = el('overlay');
  const stateEl = el('state');
  const speedEl = el('speed');
  const energyFill = el('energyFill');
  const hintEl = el('hint');
  const cpHintEl = el('cpHint');
  const toastEl = el('toast');
  const finActions = el('finActions');
  const muteEl = el('mute');
  const timerEl = el('timer');
  const finishEl = el('finish');
  const finishTitleEl = el('finishTitle');
  const finishBody = el('finishBody');
  const splitEl = el('split');
  const targetEl = el('target');
  const nickInput = el('nickInput');
  const roomInfo = el('roomInfo');
  const copyLink = el('copyLink');
  const myRuns = el('myRuns');
  const optSens = el('optSens');
  const optFov = el('optFov');
  const optVol = el('optVol');
  const optShadows = el('optShadows');
  const optTod = el('optTod');
  const optReset = el('optReset');
  const fpsEl = el('fps');
  const styleEl = el('style');
  const styleBestEl = el('styleBest');
  const tutEl = el('tut');
  let tutT = 0;
  let tutT0 = 0;

  let muted = false;
  let duelStats = { wins: 0, losses: 0 };
  let lastFinish = null;
  let zipHintT = 0;
  let fpsAcc = 0, fpsN = 0;

  // ---- оверлей: ник, комната, ссылка «сыграем вместе» ----
  function updateRoom() {
    if (roomInfo) roomInfo.textContent = roomLabel(world, mapSeed());
  }

  // S11: лучший стиль — под оверлеем, обновляется не чаще 1 раза в секунду
  let styleBestT = 0;
  function updateStyleBest(style) {
    if (!styleBestEl) return;
    if (Date.now() - styleBestT < 1000) return;
    styleBestT = Date.now();
    const best = style.best;
    styleBestEl.textContent = `Лучший стиль: ${best}`;
    styleBestEl.classList.toggle('hidden', best <= 0);
  }

  // S8: блок «Забег дня» — чистые строки из day.js, обновляется не чаще 1 раза в секунду
  let dayT = 0;
  function updateDay({ seed, msToNext, myBest, leader, meId, meMs, isDayRoom }) {
    const d = el('dayBlock');
    if (!d) return;
    if (!isDayRoom) {
      d.textContent = 'Свободный город — не в зачёте дня';
      d.classList.remove('hidden');
      return;
    }
    if (Date.now() - dayT < 1000) return;
    dayT = Date.now();
    const lines = dayBlockLines({ seed, msToNext, myBest, leader, meId, meMs });
    d.textContent = lines.join('\n');
    d.classList.remove('hidden');
  }

  function updateRecLink() {
    const rl = el('recLink');
    if (rl) rl.href = recHref(world, mapSeed());
  }

  // S4.1: счётчик маяков «Маяки N/16» под миникартой
  function beaconLine(n) {
    const b = el('beacon');
    if (!b) return;
    b.textContent = `Маяки ${n}/16`;
    b.classList.toggle('all', n >= 16);
  }

  // S6: строка ачивок «Ачивки: N/26»
  function achLine(n, total) {
    const a = el('achLine');
    if (!a) return;
    a.textContent = `Ачивки: ${n}/${total}`;
  }

  // S4.2: HUD вызова города — заголовок и строка прогресса/таймера
  function achPanel(list) {
    const p = el('achPanel');
    if (!p) return;
    const got = list.filter((x) => x.got).length;
    const t = p.querySelector('.t');
    const body = p.querySelector('.body');
    if (t) t.textContent = `Ачивки ${got}/${list.length}`;
    if (body) body.innerHTML = list.map((x) => `<div class="row ${x.got ? 'got' : 'miss'}">${x.got ? '✓' : '·'} <b>${x.title}</b> — ${x.desc}</div>`).join('');
    p.classList.remove('hidden');
  }
  function hideAchPanel() {
    const p = el('achPanel');
    if (p) p.classList.add('hidden');
  }

  function chalLine(title, sub) {
    const c = el('chal');
    if (!c) return;
    if (!title) {
      c.classList.add('hidden'); return;
    }
    const t = c.querySelector('.t'); const s = c.querySelector('.s');
    c.classList.remove('hidden');
    if (t) t.textContent = title;
    if (s) s.textContent = sub || '';
  }

  function updateMyRuns() {
    if (!myRuns) return;
    myRuns.textContent = myRunsText(net.info().history);
  }

  function bindNick(myName) {
    if (!nickInput) return;
    nickInput.value = myName.name; // видим ник, даже анонимный «бегун-NNNN»
    nickInput.addEventListener('change', () => net.setName(nickInput.value));
    nickInput.addEventListener('keydown', (e) => e.stopPropagation());
  }

  function bindCopyLink() {
    if (!copyLink) return;
    copyLink.addEventListener('click', async () => {
      const u = new URL(location.href);
      u.searchParams.set('seed', String(mapSeed()));
      u.searchParams.set('route', world.route);
      copyLink.textContent = 'Ссылка скопирована';
      try { await navigator.clipboard.writeText(u.toString()); } catch { window.prompt('Ссылка:', u.toString()); }
      setTimeout(() => { copyLink.textContent = 'Скопировать ссылку'; }, 2500);
    });
  }

  // тост на 2.5 с — короткие сообщения (например «обби скоро»)
  let toastT = 0;
  function toast(text, ms = 2500) {
    toastEl.textContent = text;
    toastEl.classList.remove('hidden');
    toastT = ms / 1000;
  }

  // кнопки финиш-меню: ещё раз / курс / крыши / обби (обби — в следующем спринте)
  function bindFinActions() {
    if (!finActions) return;
    finActions.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-act]');
      if (!btn) return;
      e.stopPropagation();
      const act = btn.dataset.act;
      if (act === 'again') restart();
      else if (act === 'course' || act === 'roofs') session.setRoute(act);
      else if (act === 'obby') session.setRoute('obby');
    });
  }

  // панель ачивок: клик по summary открывает, клик по «Закрыть» закрывает
  function bindAchPanel() {
    const p = el('achPanel');
    const box = el('achBox');
    if (!box || !p) return;
    p.querySelector('.close')?.addEventListener('click', () => p.classList.add('hidden'));
    box.addEventListener('toggle', () => {
      if (box.open) {
        const list = ACH_IDS.map((id) => ({ id, title: ACH_META[id]?.title || id, desc: ACH_META[id]?.desc || '', got: ach.got.has(id) }));
        achPanel(list);
      } else {
        hideAchPanel();
      }
    });
  }

  // S13: панель «Косметика»
  const cosPanel = el('cosPanel');
  const cosBox = el('cosBox');
  function renderCosPanel() {
    if (!cosPanel) return;
    const t = cosPanel.querySelector('.t');
    if (t) t.textContent = 'Косметика';
    const body = cosPanel.querySelector('.body');
    if (!body) return;
    const rows = [];
    const groups = ['limbs','ghost','trail'];
    for (const g of groups) {
      const items = COSMETICS[g];
      const title = g === 'limbs' ? 'Руки и ноги' : g === 'ghost' ? 'Призрак' : 'След зипа';
      rows.push(`<h3>${title}</h3>`);
      for (const item of items) {
        const isOwned = owned(item.price, ach);
        const selected = cos[g] === item.id;
        rows.push(`<button class="chip ${isOwned ? 'owned' : 'locked'} ${selected ? 'selected' : ''}" data-group="${g}" data-id="${item.id}" ${isOwned ? '' : ' disabled'}>${item.name}${isOwned ? '' : ` — ачивка: ${item.price ? (ACH_META[item.price]?.title || item.price) : ''}`}</button>`);
      }
    }
    body.innerHTML = rows.join('');
  }
  function bindCosPanel() {
    if (!cosBox || !cosPanel) return;
    cosPanel.querySelector('.close')?.addEventListener('click', () => cosPanel.classList.add('hidden'));
    cosBox.addEventListener('toggle', () => {
      if (cosBox.open) {
        cosPanel.classList.remove('hidden');
        renderCosPanel();
      } else {
        cosPanel.classList.add('hidden');
      }
    });
    cosPanel.addEventListener('click', (e) => {
      const chip = e.target.closest('button[data-group]');
      if (!chip) return;
      const g = chip.dataset.group;
      const id = chip.dataset.id;
      const item = find(g, id);
      if (!item) return;
      if (!owned(item.price, ach)) return;
      cos[g] = id;
      save(cos);
      applyCos();
      renderCosPanel();
    });
  }

  // клик по оверлею захватывает мышь, но не по полям и кнопкам
  function bindOverlay() {
    bindAchPanel();
    bindCosPanel();
    overlay.addEventListener('click', (e) => {
      if (e.target && e.target.closest && e.target.closest('input, button, details, summary, label, a')) return;
      audio.unlock();
      const r = input.requestLock(renderer.domElement);
      if (r && r.catch) r.catch(() => {}); // Chrome может отклонить повторный запрос
    });
    document.addEventListener('pointerlockchange', () => {
      // после финиша оверлей не показываем: легенда закрывает карточку рекорда
      overlay.classList.toggle('hidden', input.locked || session.finished);
      if (input.locked && !session.finished) finishEl.classList.add('hidden');
    });
  }

  // ---- настройки: слайдеры пишут в opts и сохраняются ----
  function applyOpts() {
    saveOpts(opts);
    applyTod(rig, world, opts.tod);
    renderer.shadowMap.enabled = opts.shadows !== false;
    sun.castShadow = opts.shadows !== false;
    world.group.traverse((o) => { if (o.isMesh) o.material.needsUpdate = true; });
    if (audio.setVolume) audio.setVolume(opts.vol);
    audio.mute(!opts.sound);
    setMuted(!opts.sound);
  }

  function initOpts() {
    if (optSens) optSens.value = String(opts.sens);
    if (optFov) optFov.value = String(Math.round(opts.fov));
    if (optVol) optVol.value = String(opts.vol);
    if (optShadows) optShadows.checked = opts.shadows !== false;
    const bindOpt = (elm, key, toNum) => elm && elm.addEventListener('input', () => {
      opts[key] = elm.type === 'checkbox' ? elm.checked : toNum(elm.value);
      applyOpts();
    });
    bindOpt(optSens, 'sens', parseFloat);
    bindOpt(optFov, 'fov', parseFloat);
    bindOpt(optVol, 'vol', parseFloat);
    bindOpt(optShadows, 'shadows', Boolean);
    bindOpt(optTod, 'tod', (v) => v === 'night' ? 'night' : 'day');
    if (optReset) optReset.addEventListener('click', () => {
      Object.assign(opts, OPTS_DEFAULT);
      if (optSens) optSens.value = String(opts.sens);
      if (optFov) optFov.value = String(opts.fov);
      if (optVol) optVol.value = String(opts.vol);
      if (optShadows) optShadows.checked = opts.shadows;
      if (optTod) optTod.checked = opts.tod === 'night';
      applyOpts();
    });
    if (optVol && audio.setVolume) audio.setVolume(opts.vol);
    if (optTod) optTod.checked = opts.tod === 'night';
  }

  function setMuted(v) {
    muted = !!v;
    if (muteEl) muteEl.classList.toggle('hidden', !muted);
  }

  function toggleMute() {
    setMuted(!muted);
    audio.mute(muted);
  }

  // ---- карточка финиша ----
  function renderFinish() {
    if (!lastFinish) return;
    finishTitleEl.textContent = finishTitle(lastFinish.record);
    finishBody.textContent = finishText(lastFinish, net.info().records);
    updateRecLink();
  }

  function showNewAchievements(names) {
    if (!names || !names.length) return;
    const el = document.getElementById('finishBody');
    if (el) el.textContent = el.textContent + '\n\n🏆 Новые ачивки: ' + names.join(', ');
  }

  function showFinish(data) {
    lastFinish = data;
    renderFinish();
    finishEl.classList.remove('hidden');
    timerEl.classList.add('hidden');
    overlay.classList.add('hidden'); // легенда управления не закрывает карточку финиша
  }

  function showSplit({ prev, total, delta, last }) {
    if (!muted) audio.play('cp', 0.5); // чекпоинт звенит
    splitEl.textContent = splitText(prev, total, delta);
    splitEl.style.color = delta == null ? '' : (delta <= 0 ? '#8affc1' : '#ff7b7b');
    splitEl.classList.remove('hidden');
    if (last) cpHintEl.textContent = 'Финиш!';
  }

  function hideRunUI() {
    splitEl.classList.add('hidden');
    finishEl.classList.add('hidden');
    timerEl.classList.add('hidden');
  }

  // R / Enter после финиша: курс и таймер сбрасываются, легенда возвращается
  function restart() {
    finishEl.classList.add('hidden');
    world.resetCourse();
    nav.buildRings();
    session.reset();
    overlay.classList.toggle('hidden', input.locked);
  }

  // S12: туториал — строка «Шаг N/4 · ...» + кнопка «Пропустить»
  function showTutorial(step, text) {
    if (!tutEl) return;
    tutEl.innerHTML = `Шаг ${step}/4 · ${text} <span class="skip">Пропустить</span>`;
    tutEl.classList.remove('hidden');
  }
  function hideTutorial() {
    if (tutEl) tutEl.classList.add('hidden');
  }
  function updateTutorial({ tutorial, paused, runOn, finished }) {
    if (!tutEl) return;
    if (!tutorial || !tutorial.active || paused || runOn || finished) {
      tutEl.classList.add('hidden');
      return;
    }
    tutEl.classList.remove('hidden');
  }

  // кадр: таймер, состояние, скорость, энергия, подсказка про зиплайн
  // цель по времени (S9): ближайший «не взятый» порог, не чаще 4–5 раз в секунду
  let targetT = 0;
  function updateHud({ dt, paused, style, tutorial }) {
    timerEl.textContent = fmt(session.runT);
    timerEl.classList.toggle('hidden', session.finished || (!session.runOn && session.runT === 0));
    if (session.splitT <= 0) splitEl.classList.add('hidden');
    if (toastT > 0) { toastT -= dt; if (toastT <= 0) toastEl.classList.add('hidden'); }

    // цель по времени: под таймером, не чаще 4 раз в секунду
    // цель по времени: под таймером, не чаще 4 раз в секунду
    if (session.runOn && !paused && Date.now() - targetT > 200) {
      targetT = Date.now();
      const goal = goalText(session.world.route, session.runT);
      if (goal) {
        targetEl.textContent = goal;
        targetEl.classList.remove('hidden');
        targetEl.style.color = '';
      } else {
        targetEl.classList.add('hidden');
      }
    } else if (!session.runOn || paused) {
      targetEl.classList.add('hidden');
    }

    stateEl.textContent = stateText({ finished: session.finished, paused, player });
    const spd = Math.max(player.vel.length(), player.state === 'wall' && player.wall ? player.wall.s : 0);
    speedEl.textContent = `${Math.round(spd * 3.6)} км/ч`;
    energyFill.style.width = `${Math.round((player.energy / 3.5) * 100)}%`;

    // S11: стиль-рейтинг — только в свободном режиме (не в забеге)
    if (!session.runOn && !session.finished && !paused && style) {
      styleEl.textContent = `Стиль: ${style.score} · ×${style.mult}`;
      styleEl.classList.remove('hidden');
    } else if (styleEl) styleEl.classList.add('hidden');

    // S12: туториал — только в свободном режиме
    updateTutorial({ tutorial: tutorial, paused, runOn: session.runOn, finished: session.finished });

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
  }

  // счётчик кадров (для замера FPS на реальной видеокарте)
  function updateFps(dt) {
    fpsAcc += dt; fpsN++;
    if (fpsAcc < 0.5 || !fpsEl) return;
    const on = net.status === 'online' ? ` · онлайн ${net.online}` : '';
    fpsEl.textContent = `${Math.round(fpsN / fpsAcc)} FPS · ${renderer.info.render.calls} draw${on}`;
    fpsAcc = 0; fpsN = 0;
  }

  function resetRecords() {
    const keys = ['redline.best', 'redline.top', 'redline.ghost', 'redline.cos', 'redline.style', 'redline.tutorial', 'redline.ach', 'redline.ach.counters', 'redline.streak', 'redline.beacons', 'redline.opts'];
    for (const k of keys) localStorage.removeItem(k);
    session.best = {}; session.top = {}; session.ghosts = {}; session.ghost = null;
    session.beacons = [];
  }

  function showDuelInvite(m) {
    const p = el('duelInvite');
    if (!p) return;
    const t = p.querySelector('.t');
    const body = p.querySelector('.body');
    if (t) t.textContent = 'Дуэль';
    if (body) body.innerHTML = `<div class="row"><b>${m.name || m.from}</b> зовёт тебя в дуэль.</div><div class="row">Клавиши: <b>J</b> — принять · <b>K</b> — отклонить</div>`;
    p.classList.remove('hidden');
  }
  function hideDuelInvite() {
    const p = el('duelInvite');
    if (p) p.classList.add('hidden');
  }
  function showDuelHud(duel) {
    const p = el('duelHud');
    if (!p) return;
    const t = p.querySelector('.t');
    const s = p.querySelector('.s');
    if (t) t.textContent = 'Дуэль';
    if (s) s.textContent = duel.opponent;
    p.classList.remove('hidden');
  }
  function updateDuelHud(duel, left) {
    const p = el('duelHud');
    if (!p) return;
    const s = p.querySelector('.s');
    if (s) s.textContent = `${duel.opponent} · ${left} с`;
  }
  function hideDuelHud() {
    const p = el('duelHud');
    if (p) p.classList.add('hidden');
  }
  function setDuelStats(w, l) {
    duelStats = { wins: w, losses: l };
    updateDuelStats();
  }
  function updateDuelStats() {
    const p = el('duelStats');
    if (!p) return;
    p.textContent = `Дуэли: ${duelStats.wins} победы / ${duelStats.losses} поражение`;
  }

  return {
    overlay, finishEl, splitEl, timerEl, stateEl, speedEl, energyFill, hintEl, cpHintEl, muteEl, nickInput, roomInfo,
    isMuted: () => muted, setMuted, toggleMute, updateRoom, updateRecLink, updateMyRuns, updateDay, beaconLine, chalLine,
    toast, bindFinActions, bindNick, bindCopyLink, bindOverlay, initOpts, applyOpts,
    showSplit, showFinish, renderFinish, hideRunUI, restart, updateHud, updateFps, resetRecords,
    achLine, achPanel, hideAchPanel, bindAchPanel, bindCosPanel, showNewAchievements,
    showDuelInvite, hideDuelInvite, showDuelHud, updateDuelHud, hideDuelHud, updateDuelStats, setDuelStats,
    get lastFinish() { return lastFinish; },
    updateStyleBest,
    showTutorial, hideTutorial, updateTutorial,
  };
}
