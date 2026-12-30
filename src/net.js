// Онлайн: подключаемся к релею, показываем чужих бегунов блочными аватарами,
// синхронизируем старт забега и держим таблицу рекордов.
// Без релея всё молча отключается — игра остаётся одиночной.
import * as THREE from 'three';
import { VERSION, SEND_HZ, cleanName, roomKey, packState, encode, decode, sortRecords } from './protocol.js';
import { buildAvatar } from './avatar.js';

export function wsUrl(loc) {
  if (!loc) return null;
  // локальная разработка: страница на localhost с порта vite → релей рядом, на 8790
  const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(loc.hostname);
  if (local && loc.port && loc.port !== '80' && loc.port !== '443') return wsUrlLocal();
  const proto = loc.protocol === 'https:' ? 'wss:' : 'ws:';
  // за nginx: /redline/ws проксируется на релей
  let dir = loc.pathname || '/';
  if (!dir.endsWith('/')) dir = dir.replace(/\/[^/]*$/, '') || '/';
  return `${proto}//${loc.host}${dir}ws`;
}

export function wsUrlLocal() { return 'ws://127.0.0.1:8790'; }

export class Net {
  constructor({ scene, route = 'course', seed = 0, name = null, url = null, persist = true }) {
    this.scene = scene;
    this.route = String(route);
    this.seed = seed | 0;
    this.persist = persist !== false;
    this.name = cleanName(name || this._storedName());
    this.token = this._storedToken();
    this.id = '';
    this.history = [];
    this.url = url;
    this.status = 'off';
    this.online = 0;
    this.records = [];
    this.others = new Map();
    this.avatars = new THREE.Group();
    this.avatars.name = 'others';
    this.scene.add(this.avatars);
    this.ws = null;
    this.t0 = 0;
    this.acc = 0;
    this.rt = 0;
    this._tries = 0;
    this._retry = null;
    this._connTimer = null;
  }

  _storedName() {
    try { return localStorage.getItem('rl:name') || ''; } catch { return ''; }
  }

  _rememberName(n) { try { localStorage.setItem('rl:name', n); } catch {} }

  // профиль: токен сессии живёт в sessionStorage — свой на вкладку, вкладки не выбивают друг друга
  _storedToken() {
    try {
      const t = sessionStorage.getItem('rl:token');
      if (t) return t;
      const old = localStorage.getItem('rl:token') || ''; // старый токен переезжает на вкладку
      if (old) sessionStorage.setItem('rl:token', old);
      return old;
    } catch { return ''; }
  }

  // токен храним всегда (даже без ?name=) — иначе анонимный бегун каждый раз новый профиль
  _rememberToken(t) {
    if (!t) return;
    this.token = t;
    try { sessionStorage.setItem('rl:token', t); localStorage.removeItem('rl:token'); } catch {}
  }

  // история моих забегов — приходит сервером по запросу
  requestHistory() { this.send({ t: 'history' }); }
  // S8: траектория лучшего забега комнаты
  sendGhost(route, seed, ms, pts) { this.send({ t: 'ghost', route, seed, ms: Math.round(ms), pts }); }
  requestGhost(route, seed) { this.send({ t: 'ghostReq', route, seed }); }
  onGhost = null;
  // S4.1: сервер узнаёт о подобранном маяке

  beacon(id) { this.send({ t: 'beacon', id }); }

  // S4.1: сервер узнаёт о подобранном маяке
  beacon(id) { this.send({ t: 'beacon', id }); }

  // S6: сервер узнаёт о полученной ачивке
  sendAchievement(id) { this.send({ t: 'ach', id }); }

  duel(toId, x, y, z) { this.send({ t: 'duel', to: toId, x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10, z: Math.round(z * 10) / 10 }); }
  duelAccept(id) { this.send({ t: 'duelAccept', id }); }
  duelDecline(id) { this.send({ t: 'duelDecline', id }); }
  duelWin(id) { this.send({ t: 'duelWin', id }); }
  requestDuelStats() { this.send({ t: 'duelStats' }); }

  onDuelAsk = null;
  onDuelSent = null;
  onDuelStart = null;
  onDuelEnd = null;
  onDuelStats = null;
  onDuelErr = null;

  // S4.1: 16/16 маяков — позолоченный аватар (перекрашиваем существующих)
  goldify() {
    this.gold = true;
    this.avatars.traverse((o) => {
      const m = o.material;
      if (o.isMesh && m && m.color) m.color.setHex(0xffd15c);
    });
  }

  connect() {
    if (this.ws || typeof WebSocket === 'undefined' || !this.url) { this.status = 'off'; return; }
    this.status = 'connecting';
    try { this.ws = new WebSocket(this.url); } catch { this.status = 'off'; this.ws = null; return; }
    // зависший «connecting» (фоновая вкладка, обрыв Wi-Fi) закрываем и пробуем снова
    clearTimeout(this._connTimer);
    this._connTimer = setTimeout(() => {
      this._connTimer = null;
      if (this.status === 'connecting' && this.ws) { const ws = this.ws; this.ws = null; try { ws.close(4003, 'timeout'); } catch {} }
    }, 12000);
    this.ws.onopen = () => {
      clearTimeout(this._connTimer); this._connTimer = null;
      this._tries = 0;
      this.status = 'online';
      this.send({ t: 'join', ver: VERSION, name: this.name, route: this.route, seed: this.seed, token: this.token });
    };
    this.ws.onmessage = (ev) => this._onMessage(ev.data);
    this.ws.onerror = () => { this.status = 'error'; };
    this.ws.onclose = (ev) => {
      this.status = 'off';
      clearTimeout(this._connTimer); this._connTimer = null;
      this.ws = null;
      this._clearOthers();
      this.online = 0;
      this.t0 = 0;
      if (this._closed) return;
      // нас подменила вторая вкладка с тем же профилем: берём новый токен и заходим сразу
      if (ev && ev.code === 4001) { this.token = ''; this.connect(); return; }
      this._scheduleReconnect();
    };
  }

  // ник меняется на лету: сохраняем локально и переподключаемся — сервер пришлёт профиль
  setName(name) {
    const n = cleanName(name);
    if (!n || n === this.name) return false;
    this.name = n;
    this.persist = true;
    this._rememberName(n);
    const ws = this.ws;
    this.ws = null;
    if (ws) { try { ws.close(4002, 'nick'); } catch {} }
    clearTimeout(this._retry); this._retry = null;
    this.connect();
    return true;
  }

  // смена маршрута = другая комната: переподключаемся, чужих стираем
  setRoute(route) {
    const r = String(route);
    if (!r || r === this.route) return;
    this.route = r;
    const ws = this.ws;
    this.ws = null;
    this._clearOthers();
    this.online = 0;
    this.records = [];
    if (ws) { try { ws.close(4000, 'route'); } catch {} }
    clearTimeout(this._retry); this._retry = null;
    this.connect();
  }

  // обрыв связи: переподключаемся с нарастающей задержкой 1 → 2 → 5 → 10 с
  _scheduleReconnect() {
    if (this._closed || this._retry || typeof setTimeout === 'undefined') return;
    const waits = [1000, 2000, 5000, 10000];
    const wait = waits[Math.min(this._tries, waits.length - 1)];
    this._tries++;
    this._retry = setTimeout(() => { this._retry = null; this.connect(); }, wait);
  }

  send(msg) { if (this.ws && this.ws.readyState === 1) { try { this.ws.send(encode(msg)); } catch {} } }

  _onMessage(raw) {
    const m = decode(raw);
    if (!m) return;
    if (m.t === 'joined') {
      this.selfId = m.id;
      this.id = m.id;
      this._rememberToken(m.token);
      if (m.name && m.name !== this.name) { this.name = m.name; if (this.persist) this._rememberName(m.name); }
      this.requestHistory();
      if (this.persist) this._rememberName(this.name); // случайный ник не запоминаем
      for (const p of (m.players || [])) if (p.id !== this.selfId) this._addOther(p);
      this.online = this.others.size + 1;
      this.t0 = m.t0 || 0;
    } else if (m.t === 'join') {
      this._addOther(m);
      this.online = this.others.size + 1;
    } else if (m.t === 'players') {
      const seen = new Set();
      for (const p of (m.list || [])) {
        if (p.id === this.selfId) continue;
        seen.add(p.id);
        this._updateOther(p);
      }
      for (const id of [...this.others.keys()]) if (!seen.has(id)) this._removeOther(id);
      this.online = this.others.size + 1;
    } else if (m.t === 'leave') { this._removeOther(m.id); this.online = this.others.size + 1; }
    else if (m.t === 'run') { this.t0 = m.t0 || Date.now(); }
    else if (m.t === 'finished') { this.lastFinish = m; this.requestHistory(); } // история забегов обновляется
    else if (m.t === 'history') { this.history = m.list || []; }
    else if (m.t === 'beacons') { this.beacons = m.list || []; this.onBeacons && this.onBeacons(this.beacons); } // S4.1: прогресс маяков с сервера
    else if (m.t === 'achievements') { this.achievements = m.list || []; this.onAchievements && this.onAchievements(this.achievements); } // S6: прогресс ачивок с сервера
    else if (m.t === 'records') { this.records = sortRecords(m.list || []); this.onRecords && this.onRecords(this.records); }
    else if (m.t === 'ghost') { this.ghost = m; this.onGhost && this.onGhost(m); }
    else if (m.t === 'duelAsk') { this.onDuelAsk && this.onDuelAsk(m); }
    else if (m.t === 'duelSent') { this.onDuelSent && this.onDuelSent(m); }
    else if (m.t === 'duelStart') { this.onDuelStart && this.onDuelStart(m); }
    else if (m.t === 'duelEnd') { this.onDuelEnd && this.onDuelEnd(m); }
    else if (m.t === 'duelStats') { this.onDuelStats && this.onDuelStats(m); }
    else if (m.t === 'duelErr') { this.onDuelErr && this.onDuelErr(m); }
    else if (m.t === 'pong') { this.rt = Math.max(0, Date.now() - (m.c || Date.now())); }
    else if (m.t === 'full') {
      // комната полна: пробуем снова через 5 с — вдруг кто-то выйдет
      this.status = 'full';
      clearTimeout(this._fullRetry);
      this._fullRetry = setTimeout(() => { this._fullRetry = null; this.connect(); }, 5000);
    }
  }

  _addOther(p) {
    if (!p || this.others.has(p.id) || p.id === this.selfId) return; // себя не рисуем
    const av = buildAvatar(p.id, p.name, true);
    const x = Number(p.state?.x ?? p.x) || 0, y = Number(p.state?.y ?? p.y) || 0, z = Number(p.state?.z ?? p.z) || 0;
    av.group.position.set(x, y, z);
    av.group.visible = true;
    this.avatars.add(av.group);
    this.others.set(p.id, { name: p.name, av, cur: new THREE.Vector3(x, y, z), want: new THREE.Vector3(x, y, z), yaw: 0, spd: 0, air: false });
  }

  _updateOther(p) {
    let o = this.others.get(p.id);
    if (!o) { this._addOther(p); o = this.others.get(p.id); if (!o) return; }
    const x = Number(p.x) || 0, y = Number(p.y) || 0, z = Number(p.z) || 0;
    o.want.set(x, y, z);
    if (Number.isFinite(p.yaw)) o.yaw = p.yaw;
    o.spd = Number(p.spd) || 0;
    o.air = !!p.air;
    // скачок больше 4 м — телепорт, ставим сразу
    if (o.cur.distanceTo(o.want) > 4) o.cur.copy(o.want);
  }

  _removeOther(id) {
    const o = this.others.get(id);
    if (!o) return;
    this.avatars.remove(o.av.group);
    this.others.delete(id);
  }

  _clearOthers() { for (const id of [...this.others.keys()]) this._removeOther(id); }

  beginRun() { this.t0 = Date.now(); this.send({ t: 'start' }); }

  finishRun(cps) {
    this.lastFinish = null;
    this.send({ t: 'finish', cps: cps | 0 });
    this.t0 = 0;
  }

  // сколько секунд идёт забег (0 — не начат)
  timer() { return this.t0 ? (Date.now() - this.t0) / 1000 : 0; }

  info() {
    return { status: this.status, online: this.online, id: this.id, rt: this.rt, records: this.records, history: this.history, timer: this.timer(), finish: this.lastFinish };
  }

  update(dt, player) {
    // плавное движение чужих аватаров между пакетами
    const k = Math.min(1, dt * 12);
    for (const o of this.others.values()) {
      o.cur.lerp(o.want, k);
      o.av.group.position.copy(o.cur);
      o.av.group.rotation.y = o.yaw;
      o.av.update(dt, o.spd, o.air);
    }
    if (this.status !== 'online' || !player) return;
    this.acc += dt;
    if (this.acc < 1 / SEND_HZ) return;
    this.acc = 0;
    const p = player.pos || player.position || { x: 0, y: 0, z: 0 };
    const v = player.vel || { x: 0, y: 0, z: 0 };
    this.send({ t: 'state', x: p.x, y: p.y, z: p.z, yaw: player.yaw ?? 0, spd: Math.hypot(v.x, v.z), air: player.airborne || player.state === 'air', st: player.state || 'ground' });
  }

  close() {
    this._closed = true;
    clearTimeout(this._fullRetry); this._fullRetry = null;
    clearTimeout(this._retry); this._retry = null;
    clearTimeout(this._connTimer); this._connTimer = null;
    if (this.ws) { try { this.ws.close(); } catch {} }
    this.ws = null; this._clearOthers(); this.status = 'off';
  }
}
