// Логика забега без DOM: таймер, маршруты, чекпоинты, рекорды.
// Вынесено из main.js, чтобы это покрылось Node-тестами (именно здесь был баг с клавишами 1/2).
import { mapSeed } from './world.js';
import { Ghost, ghostFor, GHOST_HZ, GHOST_MAX } from './ghost.js';

export const fmt = (t) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;
export const TOP_N = 5;
// медали: абсолютные пороги по маршруту (S9)
export const MEDALS = {
  course: { gold: 26, silver: 34, bronze: 48 },
  roofs: { gold: 150, silver: 210, bronze: 330 },
  obby: { gold: 70, silver: 95, bronze: 130 },
  obby2: { gold: 330, silver: 420, bronze: 540 },
};
export const MEDAL_NAMES = { gold: '🥇 Золото', silver: '🥈 Серебро', bronze: '🥉 Бронза' };
// цель по времени: ближайший «не взятый» порог (S9)
export function targetMedal(route, t) {
  const m = MEDALS[route];
  if (!m) return null;
  if (t <= m.gold) return { medal: 'gold', ms: m.gold };
  if (t <= m.silver) return { medal: 'silver', ms: m.silver };
  if (t <= m.bronze) return { medal: 'bronze', ms: m.bronze };
  return null;
}

// текст цели: «до 🥈 серебра: X с» / «🥇 Золото — быстрее некуда» (S9)
export function goalText(route, t) {
  const m = MEDALS[route];
  if (!m) return null;
  if (t <= m.gold) return '🥇 Золото — быстрее некуда';
  const next = t <= m.silver ? { medal: 'silver', ms: m.silver } : { medal: 'bronze', ms: m.bronze };
  const name = MEDAL_NAMES[next.medal];
  const d = next.ms - t;
  return `до ${name}: ${d.toFixed(1)} с`;
}

// цель по времени: ближайший «не взятый» порог (S9)
export function targetText(route, t) {
  return goalText(route, t);
}

// S4.1: маяки — 16 штук, id b1..b16
export const BEACON_TOTAL = 16;
const BEACON_ID = (id) => typeof id === 'string' && /^b([1-9]|1[0-6])$/.test(id);

export class Session {
  constructor({ world, player, best = {}, top = {}, save = null, saveTop = null, clock = null, ghosts = null, saveGhost = null }) {
    this.world = world;
    this.player = player;
    this.best = best;
    this.top = top || {}; // { маршрут: [{ t, seed }] } — таблица лучших
    this.ghosts = ghosts || {}; // { маршрут: { t, seed, s } } — траектории лучших забегов (E2)
    this.saveGhost = saveGhost;
    this.save = save; // (best) => void — сохранение рекордов
    this.saveTop = saveTop;
    this.clock = clock || (() => performance.now()); // в тестах — виртуальные часы
    this.placement = 0; // место в таблице (1 = лучшее)
    this.runT = 0;
    this.runOn = false;
    this.finished = false;
    this.splits = [];
    this.seenRespawns = player.respawnCount;
    this.splitT = 0; // сколько ещё показывать сплит
    this.deaths = 0; // падений в лаву (обби): таймер при этом не прерывается
    this.beacons = new Set(); // S4.1: собранные маяки (id b1..b16)
    this.onBeacon = null; // колбэк DOM/сети
    this.loadBeacons();
    this.ghost = null; // призрак лучшего забега: воспроизводится поверх текущего (E2)
    this.rec = []; // траектория текущего забега
    this.recNext = 0;
    this.lastSplit = 0;
    this.record = false;
    // колбэки для DOM-слоя
    this.onRoute = null;
    this.onCourseReset = null;
    this.onSplit = null;
    this.onFinish = null;
  }

  // клавиши маршрута (1 — курс, 2 — крыши); вызывается до очистки нажатий кадра
  routeKeys(consume) {
    const obby = consume('Digit3');
    const roofs = consume('Digit2');
    if (!obby && !roofs && !consume('Digit1')) return false;
    this.setRoute(obby ? 'obby' : roofs ? 'roofs' : 'course');
    return true;
  }

  setRoute(name) {
    this.world.setRoute(name);
    this.route = name;
    if (this.onRoute) this.onRoute(name);
    this.teleportStart();
    // точка старта маршрута становится «пятачком»: время пойдёт, когда отойдём
    const c = this.world.checkpoints[0];
    if (c) this.world.courseSpawn = { x: c.x, y: c.y, z: c.z };
    if (this.onRoute) this.onRoute(name);
    this.reset();
  }

  // респавн после падения: на последний пройденный чекпоинт (или на старт)
  respawnAtCp() {
    const cps = this.world.checkpoints;
    const cp = cps[Math.max(0, this.world.cpIndex - 1)] || cps[0];
    if (!cp) return;
    this.player.pos.set(cp.x, cp.y + 0.1, cp.z);
    this.player.vel.set(0, 0, 0);
    this.player.state = 'ground';
    this.player.grounded = true;
    this.deaths++;
    if (this.onDeath) this.onDeath({ deaths: this.deaths, cp: this.world.cpIndex, time: this.runT });
  }

  teleportStart() {
    const c = this.world.checkpoints[0];
    if (!c) return false;
    this.player.pos.set(c.x, c.y + 0.1, c.z);
    this.player.vel.set(0, 0, 0);
    this.player.state = 'ground';
    this.player.grounded = true;
    return true;
  }

  start(now) {
    this.runOn = true; this.runT = 0; this.runStart = now == null ? this.clock() : now; this.splits = []; this.finished = false;
    this.splitT = 0; this.lastSplit = 0; this.record = false;
    this.rec = []; this.recNext = 0; // пишем траекторию забега
    this.ghost = new Ghost(ghostFor(this.ghosts, this.world.route, this.seed()));
  }

  // сид текущего города — призрак годится только к своему сиду
  seed() { return this.world.mapSeed ?? mapSeed(); }

  // сброс без старта: время пойдёт, когда уйдём со стартовой точки
  reset() {
    this.runOn = false; this.runT = 0; this.runStart = 0; this.splits = []; this.finished = false;
    this.splitT = 0; this.lastSplit = 0; this.record = false;
    this.deaths = 0;
    if (this.ghost) this.ghost.stop();
  }

  // now — стенные часы (performance.now): таймер забега не отстаёт на слабом железе,
  // dt же клампится и годится только физике
  // S4.1: маяки-коллекции — прогресс живёт в localStorage, дубликаты не считаются
  loadBeacons(list = null) {
    if (Array.isArray(list)) { this.beacons = new Set(list.filter(BEACON_ID)); return; }
    try {
      const raw = JSON.parse(localStorage.getItem('redline.beacons') || '[]');
      this.beacons = new Set(Array.isArray(raw) ? raw.filter(BEACON_ID) : []);
    } catch { this.beacons = new Set(); }
  }
  collectBeacon(id) {
    if (!BEACON_ID(id) || this.beacons.has(id)) return false;
    this.beacons.add(id);
    try { localStorage.setItem('redline.beacons', JSON.stringify([...this.beacons])); } catch { /* нет хранилища — не страшно */ }
    if (this.onBeacon) this.onBeacon({ id, n: this.beacons.size, all: this.beacons.size >= BEACON_TOTAL });
    return true;
  }
  checkBeacons() {
    const p = this.player.pos;
    for (const b of this.world.beacons || []) {
      if (this.beacons.has(b.id)) continue;
      if (Math.hypot(p.x - b.x, p.y - b.y, p.z - b.z) < 1.3) this.collectBeacon(b.id);
    }
  }

  update(dt, { paused = false, now = null } = {}) {
    // респавн: прогресс курса и таймер сбрасываются
    if (this.player.respawnCount !== this.seenRespawns) {
      this.seenRespawns = this.player.respawnCount;
      this.world.resetCourse();
      if (this.onCourseReset) this.onCourseReset();
      this.reset();
    }
    this.nowMs = now == null ? this.clock() : now;
    if (paused) return; // на паузе время замирает
    // обби: упал ниже лавы — респавн на последнем чекпоинте, таймер продолжает идти
    // обби: упал в лаву — респавн на последнем чекпоинте, таймер продолжает идти.
    // провераем план арены: на улице и входной рампе (y < killY) смерти нет
    const p = this.player.pos, kb = this.world.killBox;
    if (this.world.killY != null && p.y < this.world.killY &&
      (!kb || (p.x > kb.minX && p.x < kb.maxX && p.z > kb.minZ && p.z < kb.maxZ))) this.respawnAtCp();
    if (!this.runOn && !this.finished) {
      const s = this.world.courseSpawn;
      const d = Math.hypot(this.player.pos.x - s.x, this.player.pos.z - s.z);
      if (d > 4) this.start(this.nowMs); // старт забега — уход со стартовой точки
    }
    this.checkBeacons(); // S4.1: подбор маяков касанием, без клавиши
    if (this.runOn) {
      this.runT = (this.nowMs - this.runStart) / 1000;
      this.recordTraj();
    }
    if (this.ghost) this.ghost.update(this.runOn ? this.runT : (this.finished ? this.runT : 0));
    if (this.splitT > 0) this.splitT = Math.max(0, this.splitT - dt);
    this.passCheckpoints();
  }

  // отсчёт траектории 5 раз в секунду — призрак сглаживается интерполяцией
  recordTraj() {
    if (this.rec.length >= GHOST_MAX) return;
    while (this.runT >= this.recNext && this.rec.length < GHOST_MAX) {
      this.rec.push([Math.round(this.player.pos.x * 10) / 10, Math.round(this.player.pos.y * 10) / 10, Math.round(this.player.pos.z * 10) / 10]);
      this.recNext += 1 / GHOST_HZ;
    }
  }

  passCheckpoints() {
    if (!this.world.passCheckpoint(this.player.pos)) return false;
    const prev = this.splits.length > 1 ? this.runT - this.splits[this.splits.length - 2] : this.runT;
    this.splits.push(this.runT);
    this.splitT = 3;
    this.lastSplit = prev;
    // дельта к лучшему забегу маршрута (E3): сравнение кумулятивных времён сплита
    const ref = this.refSplits();
    const delta = ref && ref[this.splits.length - 1] != null ? this.runT - ref[this.splits.length - 1] : null;
    if (this.onSplit) this.onSplit({ index: this.world.cpIndex, prev, total: this.runT, delta, last: this.world.cpIndex === this.world.checkpoints.length });
    if (this.world.cpIndex >= this.world.checkpoints.length) this.finish();
    return true;
  }

  // сплиты лучшего забега текущего маршрута (первая строка таблицы)
  refSplits() {
    const list = this.top[this.world.route] || [];
    for (const e of list) if (Array.isArray(e.splits)) return e.splits;
    return null;
  }

  // медаль по времени: абсолютные пороги по маршруту (S9)
  medal(time) {
    const m = MEDALS[this.world.route];
    if (!m) return null;
    if (time <= m.gold) return 'gold';
    if (time <= m.silver) return 'silver';
    if (time <= m.bronze) return 'bronze';
    return null;
  }

  finish() {
    if (this.finished || !this.runOn) return false;
    this.finished = true;
    this.runOn = false;
    const key = this.world.route;
    const prevBest = this.best[key];
    this.record = prevBest === undefined || this.runT < prevBest;
    if (this.record) {
      this.best[key] = this.runT;
      if (this.save) this.save(this.best);
      // траектория лучшего забега становится призраком следующего (E2)
      if (this.rec.length >= 2) {
        this.ghosts[key] = { t: this.runT, seed: this.seed(), s: this.rec.slice() };
        if (this.saveGhost) this.saveGhost(this.ghosts);
      }
    }
    // таблица лучших по маршруту: сортировка по времени, храним seed для повторения
    const ref = this.refSplits(); // сплиты прежнего лучшего — до записи нового
    const list = (this.top[key] || []).slice();
    list.push({ t: this.runT, seed: this.world.mapSeed ?? mapSeed(), splits: this.splits.slice() });
    list.sort((a, b) => a.t - b.t);
    const cut = list.slice(0, TOP_N);
    const mine = this.seed();
    this.placement = cut.findIndex((e) => e.t === this.runT && e.seed === mine) + 1;
    this.top[key] = cut;
    if (this.saveTop) this.saveTop(this.top);
    if (this.onFinish) {
      this.onFinish({
        time: this.runT, best: this.best[key], record: this.record,
        splits: this.splits.slice(), route: key, top: cut.slice(), placement: this.placement,
        medal: this.medal(this.runT), refSplits: ref,
      });
    }
    return true;
  }
}
