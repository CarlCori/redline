// Релей REDLINE: комнаты по «маршрут:сид», рассылка состояний, таймер забега, рекорды в SQLite.
// Запуск: node server/relay.mjs   (порт 8790, за nginx /redline/ws)
import { WebSocketServer } from 'ws';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { VERSION, MAX_PLAYERS, BROADCAST_HZ, MAX_SPEED, MAX_JUMP, MIN_RUN_MS, cleanName, roomKey, saneState, sortRecords } from '../src/protocol.js';

const ROOM_TTL_MS = 120_000;

function openDb(path) {
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      player TEXT NOT NULL,
      route TEXT NOT NULL,
      seed INTEGER NOT NULL,
      ms INTEGER NOT NULL,
      cps INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS runs_room ON runs(route, seed, ms);
  `);
  return db;
}

export function startRelay({ port = 8790, dbPath = ':memory:', host = '127.0.0.1', server = null, broadcastHz = BROADCAST_HZ, minRunMs = MIN_RUN_MS } = {}) {
  const db = dbPath === ':memory:' ? openDb(':memory:') : openDb(dbPath);
  const insRun = db.prepare('INSERT INTO runs (player, route, seed, ms, cps, created_at) VALUES (?,?,?,?,?,?)');
  const topRuns = db.prepare('SELECT player, ms, cps FROM runs WHERE route = ? AND seed = ? ORDER BY ms ASC, cps ASC LIMIT 10');
  const rooms = new Map();
  let nextId = 1;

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
  const sendRecords = (r) => {
    const [route, seed] = r.key.split(':');
    const list = sortRecords(topRuns.all(route, Number(seed)).map((x) => ({ name: x.player, ms: x.ms, cps: x.cps })));
    broadcast(r, { t: 'records', list });
  };

  // если отдали свой http-сервер — работаем поверх него (удобно для тестов и за nginx)
  const wss = server ? new WebSocketServer({ server, maxPayload: 4096 })
                     : new WebSocketServer({ port, host, maxPayload: 4096 });

  wss.on('connection', (ws) => {
    let me = null, r = null;
    let budget = 40; // сообщений в секунду — защита от флуда
    const refill = setInterval(() => { budget = 40; }, 1000);

    ws.on('message', (raw) => {
      if (budget-- <= 0) return;
      let m; try { m = JSON.parse(raw); } catch { return; }
      if (!m || typeof m.t !== 'string') return;

      if (m.t === 'join') {
        if (me) return;
        const route = String(m.route || 'city').slice(0, 24);
        const seed = Number.isFinite(+m.seed) ? +m.seed : 0;
        r = room(roomKey(route, seed));
        if (r.players.size >= MAX_PLAYERS) { ws.send(JSON.stringify({ t: 'full' })); ws.close(); return; }
        me = { id: `p${nextId++}`, name: cleanName(m.name), state: { x: 0, y: 0, z: 0, yaw: 0, spd: 0, air: 0, st: 'ground' }, last: null, ws };
        r.players.set(me.id, me);
        ws.send(JSON.stringify({ t: 'joined', id: me.id, room: r.key, players: roster(r), ver: VERSION, t0: r.t0 || 0 }));
        broadcast(r, { t: 'join', id: me.id, name: me.name, state: me.state });
        sendRecords(r);
        return;
      }
      if (!me || !r) return;

      if (m.t === 'state') {
        if (!saneState(m)) return;
        const spd = Number.isFinite(+m.spd) ? Math.min(+m.spd, MAX_SPEED) : 0;
        if (me.last) {
          const d = Math.hypot(m.x - me.last.x, m.y - me.last.y, m.z - me.last.z);
          if (d > MAX_JUMP + spd * 0.2) return; // телепорт — не принимаем
        }
        me.last = { x: m.x, y: m.y, z: m.z };
        me.state = { x: m.x, y: m.y, z: m.z, yaw: m.yaw, spd, air: m.air ? 1 : 0, st: m.st || 'ground' };
        r.dirty = true;
        return;
      }
      if (m.t === 'start') { r.t0 = Date.now(); broadcast(r, { t: 'run', t0: r.t0 }); return; }
      if (m.t === 'finish') {
        if (!r.t0) return;
        const ms = Date.now() - r.t0;
        if (ms < minRunMs || ms > 3600000) return;
        const cps = Number.isFinite(+m.cps) ? +m.cps : 0;
        const [route, seed] = r.key.split(':');
        r.t0 = 0;
        insRun.run(me.name, route, Number(seed), Math.round(ms), cps, Date.now());
        broadcast(r, { t: 'finished', id: me.id, name: me.name, ms, cps });
        sendRecords(r);
        return;
      }
      if (m.t === 'ping') { ws.send(JSON.stringify({ t: 'pong', c: m.c, now: Date.now() })); return; }
    });

    ws.on('close', () => {
      clearInterval(refill);
      if (!me || !r) return;
      r.players.delete(me.id);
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
  }, 30_000);

  return {
    wss, rooms, db,
    async close() {
      clearInterval(push); clearInterval(sweep);
      for (const c of wss.clients) c.terminate();
      await new Promise((r) => wss.close(r));
      if (server) await new Promise((r) => server.close(r));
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
