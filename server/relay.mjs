// Релей REDLINE: комнаты по «маршрут:сид», рассылка состояний, таймер забега,
// профили с токенами, история забегов и HTTP-API рекордов.
// Запуск: node server/relay.mjs  (порт 8790, за nginx /redline/ws и /redline/api)
import http from 'node:http';
import crypto from 'node:crypto';
import { WebSocketServer } from 'ws';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { VERSION, MAX_PLAYERS, BROADCAST_HZ, MIN_RUN_MS, cleanName, roomKey, saneState, clampSpeed, CPS_NEED, sortRecords, ACH_IDS, isAchId } from '../src/protocol.js';

const ROOM_TTL_MS = 120_000;
const PING_TIMEOUT_MS = 45_000; // молчим дольше — соединение мёртвое, вычищаем
const TOKEN_TTL_MS = 60 * 60 * 24 * 30 * 1000; // сессия на 30 дней

function openDb(path) {
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS players (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at INTEGER NOT NULL, last_seen INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY, player TEXT NOT NULL, expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      player TEXT NOT NULL, pid TEXT NOT NULL,
      route TEXT NOT NULL, seed INTEGER NOT NULL,
      ms INTEGER NOT NULL, cps INTEGER NOT NULL, created_at INTEGER NOT NULL
    );
  `);
  // миграция: в старой базе у runs не было pid (привязки к профилю) — до индексов
  const cols = db.prepare('PRAGMA table_info(runs)').all().map((c) => c.name);
  if (cols.length && !cols.includes('pid')) db.exec("ALTER TABLE runs ADD COLUMN pid TEXT NOT NULL DEFAULT ''");
  db.exec(`
    CREATE TABLE IF NOT EXISTS beacons (
      player TEXT NOT NULL, pid TEXT NOT NULL,
      beacon_id TEXT NOT NULL, at INTEGER NOT NULL,
      PRIMARY KEY (pid, beacon_id)
    );
    CREATE INDEX IF NOT EXISTS runs_room ON runs(route, seed, ms);
    CREATE INDEX IF NOT EXISTS runs_player ON runs(pid, created_at);
    CREATE INDEX IF NOT EXISTS beacons_player ON beacons(pid); -- S4.1: маяки-коллекции
    CREATE TABLE IF NOT EXISTS achievements (
      player TEXT NOT NULL, pid TEXT NOT NULL, ach_id TEXT NOT NULL, ts INTEGER NOT NULL,
      PRIMARY KEY(pid, ach_id)
    );
    CREATE INDEX IF NOT EXISTS achievements_pid ON achievements(pid); -- S6: ачивки
    CREATE TABLE IF NOT EXISTS duels (
      id TEXT PRIMARY KEY, room TEXT NOT NULL, a TEXT NOT NULL, b TEXT NOT NULL,
      winner TEXT, ms INTEGER, at INTEGER
    );
    CREATE TABLE IF NOT EXISTS duel_stats (
      pid TEXT PRIMARY KEY, wins INTEGER NOT NULL DEFAULT 0, losses INTEGER NOT NULL DEFAULT 0
    );
  `);
  return db;
}

export function startRelay({ port = 8790, dbPath = ':memory:', host = '127.0.0.1', server = null,
  broadcastHz = BROADCAST_HZ, minRunMs = MIN_RUN_MS, duelMs = 30000, duelAskMs = 15000, duelCooldownMs = 30000, duelCountdownMs = 3000 } = {}) {
  const db = dbPath === ':memory:' ? openDb(':memory:') : openDb(dbPath);
  const qPlayer = db.prepare('SELECT id, name FROM players WHERE id = ?');
  const insPlayer = db.prepare('INSERT INTO players (id, name, created_at, last_seen) VALUES (?,?,?,?)');
  const setName = db.prepare('UPDATE players SET name = ?, last_seen = ? WHERE id = ?');
  const qSession = db.prepare('SELECT player, expires FROM sessions WHERE token = ?');
  const insSession = db.prepare('INSERT INTO sessions (token, player, expires) VALUES (?,?,?)');
  const touchSession = db.prepare('UPDATE sessions SET expires = ? WHERE token = ?');
  const insRun = db.prepare('INSERT INTO runs (player, pid, route, seed, ms, cps, created_at) VALUES (?,?,?,?,?,?,?)');
  const topRuns = db.prepare('SELECT player, pid, ms, cps FROM runs WHERE route = ? AND seed = ? ORDER BY ms ASC, cps ASC LIMIT ?');
  const ghostsTable = db.prepare('CREATE TABLE IF NOT EXISTS ghosts (room TEXT PRIMARY KEY, pid TEXT, name TEXT, ms INTEGER, pts TEXT, at INTEGER)');
  ghostsTable.run();
  const insGhost = db.prepare('INSERT OR REPLACE INTO ghosts (room, pid, name, ms, pts, at) VALUES (?,?,?,?,?,?)');
  const qGhost = db.prepare('SELECT room, pid, name, ms, pts, at FROM ghosts WHERE room = ?');
  const histRuns = db.prepare('SELECT route, seed, ms, cps, created_at FROM runs WHERE pid = ? ORDER BY created_at DESC LIMIT ?');
  const insBeacon = db.prepare('INSERT OR IGNORE INTO beacons (player, pid, beacon_id, at) VALUES (?,?,?,?)'); // S4.1
  const listBeacons = db.prepare('SELECT beacon_id FROM beacons WHERE pid = ? ORDER BY beacon_id');
  const insAch = db.prepare('INSERT OR IGNORE INTO achievements (player, pid, ach_id, ts) VALUES (?,?,?,?)');
  const listAch = db.prepare('SELECT ach_id FROM achievements WHERE pid = ? ORDER BY ach_id');
  const insDuel = db.prepare('INSERT INTO duels (id, room, a, b, winner, ms, at) VALUES (?,?,?,?,?,?,?)');

  const incDuelWins = db.prepare('UPDATE duel_stats SET wins = wins + 1 WHERE pid = ?');
  const incDuelLosses = db.prepare('UPDATE duel_stats SET losses = losses + 1 WHERE pid = ?');
  const qDuelStats = db.prepare('SELECT wins, losses FROM duel_stats WHERE pid = ?');
  const ensureDuelStats = db.prepare('INSERT OR IGNORE INTO duel_stats (pid, wins, losses) VALUES (?, 0, 0)');

  const rooms = new Map();
  const ghostLast = new Map(); // pid -> время последнего ghost-сообщения
  const duels = new Map(); // id -> { a, b, point, t0, deadline, state }
  const pending = new Map(); // toId -> { id, from, point, t0, deadline }
  let seq = 1;
  const nowId = () => `p${(seq++).toString(36)}${crypto.randomBytes(2).toString('hex')}`;

  const room = (key) => {
    let r = rooms.get(key);
    if (!r) { r = { key, players: new Map(), t0: 0, lastEmpty: 0, dirty: false }; rooms.set(key, r); }
    return r;
  };
  const roster = (r) => [...r.players.values()].map((p) => ({ id: p.id, name: p.name, ...p.state }));
  const broadcast = (r, msg) => {
    const raw = JSON.stringify(msg);
    for (const p of r.players.values()) if (p.ws.readyState === 1) p.ws.send(raw);
  };
  const recordsOf = (key, limit = 10) => {
    const [route, seed] = key.split(':');
    return sortRecords(topRuns.all(route, Number(seed), limit).map((x) => ({ name: x.player, id: x.pid, ms: x.ms, cps: x.cps })));
  };
  const sendRecords = (r) => broadcast(r, { t: 'records', list: recordsOf(r.key) });

  // ---- HTTP-API: рекорды и здоровье ----
  const api = (req, res) => {
    const u = new URL(req.url, 'http://localhost');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'no-store');
    const send = (code, body) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(body)); };
    if (u.pathname === '/redline/api/health') {
      return send(200, { ok: true, rooms: rooms.size, players: [...rooms.values()].reduce((n, r) => n + r.players.size, 0), ver: VERSION });
    }
    if (u.pathname === '/redline/api/stats') {
      const since = Number(u.searchParams.get('since') || 0);
      const qRuns = db.prepare('SELECT route, count(*) AS n, min(ms) AS best, avg(ms) AS avg, max(ms) AS worst, count(*) AS total FROM runs WHERE (? = 0 OR created_at >= ?) GROUP BY route ORDER BY route');
      const qPlayers = db.prepare('SELECT pid, count(*) AS n FROM runs WHERE (? = 0 OR created_at >= ?) GROUP BY pid');
      const routes = qRuns.all(since, since).map((r) => ({ route: r.route, n: r.n, best: r.best, avg: Math.round(r.avg), worst: r.worst }));
      const players = qPlayers.all(since, since).length;
      const runs = qRuns.all(since, since).reduce((s, r) => s + r.n, 0);
      const last24 = db.prepare('SELECT count(*) AS n FROM runs WHERE created_at >= ?').get(Date.now() - 24 * 3600 * 1000)?.n || 0;
      return send(200, { ok: true, runs: runs, players: players, last24: last24, routes: routes });
    }
    if (u.pathname === '/redline/api/records') {
      const route = (u.searchParams.get('route') || 'city').slice(0, 24);
      const seed = Number(u.searchParams.get('seed') || 0) || 0;
      const limit = Math.min(Math.max(Number(u.searchParams.get('limit') || 10), 1), 50);
      return send(200, { route, seed, list: recordsOf(roomKey(route, seed), limit) });
    }
    if (u.pathname === '/redline/api/beacons') { // S4.1: прогресс маяков игрока
      const pid = String(u.searchParams.get('pid') || '').slice(0, 64);
      if (!pid) return send(400, { error: 'нужен pid' });
      return send(200, { pid, list: listBeacons.all(pid).map((r) => r.beacon_id) });
    }
    if (u.pathname === '/redline/api/achievements') { // S6: ачивки игрока
      const pid = String(u.searchParams.get('pid') || '').slice(0, 64);
      if (!pid) return send(400, { error: 'нужен pid' });
      return send(200, { pid, list: listAch.all(pid).map((r) => ({ id: r.ach_id, ts: Date.now() })) });
    }
    if (u.pathname === '/redline/api/ghost') { // S8: траектория лучшего забега комнаты
      const route = (u.searchParams.get('route') || 'course').slice(0, 24);
      const seed = Number(u.searchParams.get('seed') || 0) || 0;
      const g = qGhost.get(roomKey(route, seed));
      if (!g) return send(200, { route, seed, ms: 0 });
      let pts = null;
      try { pts = JSON.parse(g.pts); } catch { pts = null; }
      return send(200, { route, seed, ms: g.ms, name: g.name, pts });
    }
    return send(404, { error: 'нет такого endpoint' });
  };

  // ---- WebSocket ----
  // один http-сервер: API по /redline/api и WebSocket по /redline/ws
  const srv = server || http.createServer((req, res) => api(req, res));
  const wss = new WebSocketServer({ server: srv, maxPayload: 65536 });

  const issue = (name) => {
    const id = nowId(), token = crypto.randomBytes(16).toString('hex'), t = Date.now();
    insPlayer.run(id, name, t, t);
    insSession.run(token, id, t + TOKEN_TTL_MS);
    return { id, token };
  };

  wss.on('connection', (ws) => {
    let me = null, r = null;
    let budget = 40; // сообщений в секунду — защита от флуда
    let alive = Date.now(); // последнее живое сообщение: « half-open » соединения вычищаем
    const refill = setInterval(() => { budget = 40; }, 1000);
    const pingCheck = setInterval(() => {
      if (Date.now() - alive > PING_TIMEOUT_MS) { try { ws.terminate(); } catch {} }
    }, 15_000);

    ws.on('message', (raw) => {
      alive = Date.now();
      if (budget-- <= 0) return;
      let m; try { m = JSON.parse(raw); } catch { return; }
      if (!m || typeof m.t !== 'string') return;

      if (m.t === 'join' || m.t === 'hello') {
        if (me) return;
        const route = String(m.route || 'course').slice(0, 24);
        const seed = Number.isFinite(+m.seed) ? +m.seed : 0;
        r = room(roomKey(route, seed));
        if (r.players.size >= MAX_PLAYERS) { ws.send(JSON.stringify({ t: 'full' })); ws.close(); return; }

        // профиль: действующий токен — переиспользуем, иначе заводим новый
        const want = cleanName(m.name);
        const sess = m.token ? qSession.get(String(m.token).slice(0, 64)) : null;
        const old = sess && sess.expires > Date.now() ? qPlayer.get(sess.player) : null;
        let id, token, name;
        if (old) {
          id = old.id; token = String(m.token).slice(0, 64); name = want || old.name;
          touchSession.run(Date.now() + TOKEN_TTL_MS, token);
        } else {
          ({ id, token } = issue(want)); name = want;
        }
        setName.run(name, Date.now(), id);

        const dup = r.players.get(id);
        if (dup && dup.ws !== ws) { try { dup.ws.close(4001, 'replaced'); } catch {} }
        me = { id, token, name, state: { x: 0, y: 0, z: 0, yaw: 0, spd: 0, air: 0, st: 'ground' }, last: null, t0: 0, ws };
        r.players.set(id, me);
        ws.send(JSON.stringify({ t: 'joined', id, token, name, room: r.key, players: roster(r), ver: VERSION, t0: r.t0 || 0 }));
        broadcast(r, { t: 'join', id, name, state: me.state });
        sendRecords(r);
        ws.send(JSON.stringify({ t: 'beacons', list: listBeacons.all(id).map((x) => x.beacon_id) })); // S4.1: прогресс маяков
        ws.send(JSON.stringify({ t: 'achievements', list: listAch.all(id).map((x) => x.ach_id) })); // S6: прогресс ачивок
        return;
      }
      if (!me || !r) return;

      if (m.t === 'state') {
        if (!saneState(m)) return;
        const spd = clampSpeed(m.spd); // зипы разгоняются до 67 м/с
        // last обновляем всегда: иначе после респавна, клавиш 1/2 или зипа игрок
        // «пропадает» — все пакеты считаются телепортом от старой точки
        me.last = { x: m.x, y: m.y, z: m.z };
        me.state = { x: m.x, y: m.y, z: m.z, yaw: m.yaw, spd, air: m.air ? 1 : 0, st: m.st || 'ground' };
        r.dirty = true;
        return;
      }
      // время забега — персональное: старт и финиш одного игрока, r.t0 не трогаем
      if (m.t === 'start') { me.t0 = Date.now(); broadcast(r, { t: 'run', id: me.id, t0: me.t0 }); return; }
      if (m.t === 'finish') {
        if (!me.t0) return;
        const ms = Date.now() - me.t0;
        me.t0 = 0;
        if (ms < minRunMs || ms > 3600000) return;
        const cps = Number.isFinite(+m.cps) ? +m.cps : 0;
        const [route, seed] = r.key.split(':');
        const need = CPS_NEED[route];
        if (need && cps < need - 1) return; // финиш без чекпоинтов не засчитываем
        insRun.run(me.name, me.id, route, Number(seed), Math.round(ms), cps, Date.now());
        broadcast(r, { t: 'finished', id: me.id, name: me.name, ms, cps });
        sendRecords(r);
        return;
      }
      if (m.t === 'beacon') { // S4.1: подбор маяка, идемпотентно по (pid, beacon_id)
        const bid = String(m.id || '');
        if (!/^b([1-9]|1[0-6])$/.test(bid)) return;
        insBeacon.run(me.name, me.id, bid, Date.now());
        return;
      }
      if (m.t === 'ach') { // S6: ачивка, идемпотентно по (pid, ach_id)
        const aid = String(m.id || '');
        if (!isAchId(aid)) return;
        insAch.run(me.name, me.id, aid, Date.now());
        return;
      }
      if (m.t === 'duel') {
        const to = String(m.to || '').slice(0, 64);
        if (!to || to === me.id) return;
        const toMe = r.players.get(to);
        if (!toMe) return;
        const x = Number(m.x), y = Number(m.y), z = Number(m.z);
        if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z) || y < 0 || y > 400 || Math.abs(x) > 2000 || Math.abs(z) > 2000) return;
        const id = `d${(seq++).toString(36)}${crypto.randomBytes(2).toString('hex')}`;
        pending.set(to, { id, from: me.id, point: { x, y, z }, t0: Date.now(), deadline: Date.now() + duelAskMs });
        broadcast(r, { t: 'duelAsk', id, from: me.id, name: me.name, point: { x, y, z }, t0: Date.now(), deadline: Date.now() + duelAskMs });
        ws.send(JSON.stringify({ t: 'duelSent', id, to: to, point: { x, y, z }, t0: Date.now() }));
        return;
      }
      if (m.t === 'duelAccept') {
        const id = String(m.id || '').slice(0, 64);
        const p = pending.get(me.id);
        if (!p || p.id !== id) return;
        pending.delete(me.id);
        const toMe = r.players.get(p.from);
        if (!toMe) return;
        const t0 = Date.now();
        const deadline = t0 + duelMs;
        duels.set(id, { id, a: p.from, b: me.id, point: p.point, t0, deadline, state: 'active', room: r });
        broadcast(r, { t: 'duelStart', id, from: p.from, to: me.id, point: p.point, t0, deadline });
        ws.send(JSON.stringify({ t: 'duelStart', id, from: p.from, to: me.id, point: p.point, t0, deadline }));
        return;
      }
      if (m.t === 'duelDecline') {
        const id = String(m.id || '').slice(0, 64);
        const p = pending.get(me.id);
        if (!p || p.id !== id) return;
        pending.delete(me.id);
        broadcast(r, { t: 'duelErr', id, reason: 'declined' });
        ws.send(JSON.stringify({ t: 'duelErr', id, reason: 'declined' }));
        return;
      }
      if (m.t === 'duelWin') {
        const id = String(m.id || '').slice(0, 64);
        const d = duels.get(id);
        if (!d) return;
        if (d.state !== 'active') return;
        if (me.id !== d.a && me.id !== d.b) return;
        if (Date.now() > d.deadline) return;
        const winner = me.id;
        d.state = 'finished';
        insDuel.run(id, r.key, d.a, d.b, winner, Date.now() - d.t0, Date.now());
        ensureDuelStats.run(winner);
        ensureDuelStats.run(d.a === winner ? d.b : d.a);
        incDuelWins.run(winner);
        incDuelLosses.run(d.a === winner ? d.b : d.a);
        broadcast(r, { t: 'duelEnd', id, winner, ms: Date.now() - d.t0 });
        return;
      }
      if (m.t === 'duelStats') {
        const pid = me.id;
        const row = qDuelStats.get(pid);
        ws.send(JSON.stringify({ t: 'duelStats', wins: row ? row.wins : 0, losses: row ? row.losses : 0 }));
        return;
      }
      if (m.t === 'history') {
        const list = histRuns.all(me.id, 20).map((x) => ({ route: x.route, seed: x.seed, ms: x.ms, cps: x.cps, at: x.created_at }));
        ws.send(JSON.stringify({ t: 'history', list }));
        return;
      }
      if (m.t === 'ghost') { // S8: траектория лучшего забега комнаты
        const route = String(m.route || 'course').slice(0, 24);
        const seed = Number.isFinite(+m.seed) ? +m.seed : 0;
        const ms = Number(m.ms);
        const pts = Array.isArray(m.pts) ? m.pts : null;
        if (!route || !Number.isFinite(seed) || !Number.isFinite(ms) || ms < 0 || !pts || pts.length < 2 || pts.length > 600) return;
        const clean = [];
        for (const p of pts) {
          if (!Array.isArray(p) || p.length < 3) return;
          const x = Number(p[0]), y = Number(p[1]), z = Number(p[2]);
          if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z) || Math.abs(x) > 5000 || Math.abs(z) > 5000 || y < -5 || y > 400) return;
          clean.push([Math.round(x * 10) / 10, Math.round(y * 10) / 10, Math.round(z * 10) / 10]);
        }
        const key = roomKey(route, seed);
        const last = ghostLast.get(me.id) || 0;
        if (Date.now() - last < 5000) return; // не более одного ghost в 5 с
        ghostLast.set(me.id, Date.now());
        const cur = qGhost.get(key);
        if (!cur || ms < cur.ms) {
          insGhost.run(key, me.id, me.name, Math.round(ms), JSON.stringify(clean), Date.now());
        }
        return;
      }
      if (m.t === 'ghostReq') { // S8: запрос призрака комнаты
        const route = String(m.route || 'course').slice(0, 24);
        const seed = Number.isFinite(+m.seed) ? +m.seed : 0;
        const g = qGhost.get(roomKey(route, seed));
        if (!g) return ws.send(JSON.stringify({ t: 'ghost', room: roomKey(route, seed), ms: 0 }));
        let pts = null;
        try { pts = JSON.parse(g.pts); } catch { pts = null; }
        return ws.send(JSON.stringify({ t: 'ghost', room: roomKey(route, seed), ms: g.ms, name: g.name, pts }));
      }
      if (m.t === 'ping') { alive = Date.now(); ws.send(JSON.stringify({ t: 'pong', c: m.c, now: Date.now() })); return; }
    });

    ws.on('close', () => {
      clearInterval(refill); clearInterval(pingCheck);
      if (!me || !r) return;
      if (r.players.get(me.id) !== me) return; // профиль занят другой вкладкой
      r.players.delete(me.id);
      for (const [id, d] of duels) {
        if (d.state === 'active' && (d.a === me.id || d.b === me.id)) {
          d.state = 'finished';
          broadcast(r, { t: 'duelEnd', id, winner: null, ms: 0 });
          duels.delete(id);
        }
      }
      for (const [to, p] of pending) {
        if (p.from === me.id || to === me.id) pending.delete(to);
      }
      broadcast(r, { t: 'leave', id: me.id });
      if (!r.players.size) r.lastEmpty = Date.now();
    });
    ws.on('error', () => {});
  });

  const push = setInterval(() => {
    for (const r of rooms.values()) {
      if (r.dirty && r.players.size) { broadcast(r, { t: 'players', list: roster(r) }); r.dirty = false; }
    }
  }, Math.round(1000 / broadcastHz));

  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [key, r] of rooms) if (!r.players.size && now - (r.lastEmpty || now) > ROOM_TTL_MS) rooms.delete(key);
    for (const [id, d] of duels) {
      if (d.state === 'active' && now > d.deadline) {
        d.state = 'finished';
        broadcast(d.room, { t: 'duelEnd', id, winner: null, ms: 0 });
        duels.delete(id);
      }
    }
    for (const [to, p] of pending) {
      if (now > p.deadline) pending.delete(to);
    }
  }, 30_000);

  if (!server) srv.listen(port, host);

  return {
    wss, rooms, db, api,
    async close() {
      clearInterval(push); clearInterval(sweep);
      for (const c of wss.clients) c.terminate();
      await new Promise((r) => wss.close(r));
      await new Promise((r) => srv.close(r));
      db.close();
    },
  };
}

// запуск как отдельный процесс
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const port = Number(process.env.PORT || 8790);
  const dbPath = process.env.DB || new URL('./records.db', import.meta.url).pathname;
  startRelay({ port, dbPath });
  console.log(`REDLINE relay на порту ${port}, база ${dbPath}`);
}
