// Логика забега без DOM: таймер, маршруты, чекпоинты, рекорды.
// Вынесено из main.js, чтобы это покрылось Node-тестами (именно здесь был баг с клавишами 1/2).
import { mapSeed } from './world.js';

export const fmt = (t) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;
export const TOP_N = 5;
// медали: если своего рекорда ещё нет — стартовые пороги, иначе от личного лучшего времени
export const MEDALS = { course: { gold: 26, silver: 34, bronze: 48 }, roofs: { gold: 150, silver: 210, bronze: 330 } };
export const MEDAL_NAMES = { gold: '🥇 Золото', silver: '🥈 Серебро', bronze: '🥉 Бронза' };

export class Session {
  constructor({ world, player, best = {}, top = {}, save = null, saveTop = null, clock = null }) {
    this.world = world;
    this.player = player;
    this.best = best;
    this.top = top || {}; // { маршрут: [{ t, seed }] } — таблица лучших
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
    this.ghost = null; // запись лучшего забега маршрута (E2)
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
    const roofs = consume('Digit2');
    if (!roofs && !consume('Digit1')) return false;
    this.setRoute(roofs ? 'roofs' : 'course');
    return true;
  }

  setRoute(name) {
    this.world.setRoute(name);
    this.route = name;
    if (this.onRoute) this.onRoute(name);
    this.teleportStart();
    // точка старта маршрута становится «пятачком»: время пойдёт, когда отойдём
    const c = this.world.checkpoints[0];
    if (c) this.world.courseSpawn = { x: c.x, y: 0, z: c.z };
    if (this.onRoute) this.onRoute(name);
    this.reset();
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
  }

  // сброс без старта: время пойдёт, когда уйдём со стартовой точки
  reset() {
    this.runOn = false; this.runT = 0; this.runStart = 0; this.splits = []; this.finished = false;
    this.splitT = 0; this.lastSplit = 0; this.record = false;
  }

  // now — стенные часы (performance.now): таймер забега не отстаёт на слабом железе,
  // dt же клампится и годится только физике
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
    if (!this.runOn && !this.finished) {
      const s = this.world.courseSpawn;
      const d = Math.hypot(this.player.pos.x - s.x, this.player.pos.z - s.z);
      if (d > 4) this.start(this.nowMs); // старт забега — уход со стартовой точки
    }
    if (this.runOn) this.runT = (this.nowMs - this.runStart) / 1000;
    if (this.splitT > 0) this.splitT = Math.max(0, this.splitT - dt);
    this.passCheckpoints();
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

  // медаль по времени: от личного рекорда, иначе от стартовых порогов
  medal(time) {
    const b = this.best[this.world.route];
    const base = typeof b === 'number' && b > 0 ? b : (MEDALS[this.world.route] || {}).bronze;
    if (!base) return null;
    if (time <= base * 1.02) return 'gold';
    if (time <= base * 1.25) return 'silver';
    if (time <= base * 1.6) return 'bronze';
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
    }
    // таблица лучших по маршруту: сортировка по времени, храним seed для повторения
    const ref = this.refSplits(); // сплиты прежнего лучшего — до записи нового
    const list = (this.top[key] || []).slice();
    list.push({ t: this.runT, seed: this.world.mapSeed ?? mapSeed(), splits: this.splits.slice() });
    list.sort((a, b) => a.t - b.t);
    const cut = list.slice(0, TOP_N);
    const mine = this.world.mapSeed ?? mapSeed();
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
