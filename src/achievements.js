// S6: ачивки — чисто мета-слой. Реестр id, хранилище, счётчики, диспетчер событий.
// Без DOM и сети: всё «когда разблокировать» делается снаружи через note(event, payload).

// id → { title, desc } — 26 ачивок S6
export const ACH_IDS = [
  'first_run', 'course_finish', 'roofs_finish', 'obby_finish', 'obby2_finish',
  'clean_run', 'medal_bronze', 'medal_silver', 'medal_gold', 'pb',
  'ghost_beat', 'zip_first', 'zip_streak3', 'zip_10', 'wallrun',
  'roof_top', 'speed18', 'beacon_5', 'beacon_all', 'challenge_5',
  'streak_3', 'streak_7', 'room_2', 'history_10', 'day_top', 'marathon_day',
  'duel_first', 'duel_win', 'duel_win5', 'duel_streak3',
  'night_run',
  'style_1000', 'style_combo5',
  'tutorial_done',
];

// название и описание (дружественный тон, без технических деталей)
export const ACH_META = {
  first_run: { title: 'Первый забег', desc: 'Финиш любого маршрута' },
  course_finish: { title: 'Курс пройден', desc: 'Финиш на курсе' },
  roofs_finish: { title: 'По крышам', desc: 'Финиш на маршруте «крыши»' },
  obby_finish: { title: 'Квартал обби', desc: 'Финиш на обби' },
  obby2_finish: { title: 'Мир-обби', desc: 'Финиш на мире-обби' },
  clean_run: { title: 'Чистый забег', desc: 'Финиш курса или крыш без падений и респавнов' },
  medal_bronze: { title: 'Бронза', desc: 'Медаль бронза на любом маршруте' },
  medal_silver: { title: 'Серебро', desc: 'Медаль серебро на любом маршруте' },
  medal_gold: { title: 'Золото', desc: 'Медаль золото на любом маршруте' },
  pb: { title: 'Личный рекорд', desc: 'Новый рекорд маршрута, когда рекорд уже был' },
  ghost_beat: { title: 'Быстрее призрака', desc: 'Финиш быстрее своего призрака' },
  zip_first: { title: 'Первый зип', desc: 'Проехать на зиплайне' },
  zip_streak3: { title: '3 зипа подряд', desc: 'Три зипа подряд без приземления' },
  zip_10: { title: '10 зипов', desc: 'Суммарно проехать 10 зипов' },
  wallrun: { title: 'Стена держит', desc: 'Подняться по стене на 8 м в одном заходе' },
  roof_top: { title: 'Крыша города', desc: 'Касание самой высокой крыши города' },
  speed18: { title: '18 м/с', desc: 'Скорость 18 м/с на ровном месте (не на зипе)' },
  beacon_5: { title: '5 маяков', desc: 'Собрать 5 маяков' },
  beacon_all: { title: 'Все 16 маяков', desc: 'Собрать все 16 маяков' },
  challenge_5: { title: '5 вызовов', desc: 'Выполнить 5 вызовов города' },
  streak_3: { title: 'Стрик 3', desc: 'Три вызова подряд подряд' },
  streak_7: { title: 'Стрик 7', desc: 'Семь вызовов подряд' },
  room_2: { title: 'Вдвоём в комнате', desc: 'В комнате хотя бы двое 3 секунды' },
  history_10: { title: '10 забегов', desc: 'Сделать 10 финишей' },
  day_top: { title: 'Победитель дня', desc: 'Первое место в таблице комнаты за день' },
  marathon_day: { title: 'Марафон дня', desc: '5 финишей за один день' },
  duel_first: { title: 'Первая дуэль', desc: 'Участвовать в завершённой дуэли (любой исход)' },
  duel_win: { title: 'Победа в дуэли', desc: 'Победить в дуэли' },
  duel_win5: { title: '5 побед в дуэлях', desc: 'Пять побед в дуэлях' },
  duel_streak3: { title: '3 победы подряд', desc: 'Три победы подряд в дуэлях' },
  night_run: { title: 'Ночной бегун', desc: 'Финиш любого забега в ночном режиме' },
  style_1000: { title: 'Стиль 1000', desc: 'Набрать 1000 очков стиля за забег' },
  style_combo5: { title: 'Комбо x5', desc: 'Комбо стиля до множителя x5' },
  tutorial_done: { title: 'Первые шаги', desc: 'Пройти туториал' },
};

const KEY = 'redline.ach';
const COUNTERS_KEY = 'redline.ach.counters';

export class Achievements {
  constructor(store = null) {
    this.store = store || (typeof localStorage !== 'undefined' ? localStorage : null);
    this.got = new Set();
    try {
      const raw = JSON.parse(this.store.getItem(KEY) || '[]');
      if (Array.isArray(raw)) this.got = new Set(raw.filter((id) => ACH_IDS.includes(id)));
    } catch { this.got = new Set(); }
    this.onUnlock = null;
    this.onReport = null;
    this._zipStreak = 0;
    this._zipSeen = false;
    this._wallUp = 0;
    this._wallActive = false;
    this._room2T = 0;
    this._room2Count = 0;
  }

  _readCounters() {
    try {
      const raw = JSON.parse(this.store.getItem(COUNTERS_KEY) || '{}');
      return raw && typeof raw === 'object' ? raw : {};
    } catch { return {}; }
  }

  _writeCounters(c) {
    try { this.store.setItem(COUNTERS_KEY, JSON.stringify(c)); } catch { /* нет хранилища */ }
  }

  _readDay() {
    try {
      const raw = JSON.parse(this.store.getItem(COUNTERS_KEY) || '{}');
      return raw && typeof raw === 'object' && raw.runsDay ? raw.runsDay : null;
    } catch { return null; }
  }

  _writeDay(d, n) {
    const c = this._readCounters();
    c.runsDay = { d, n };
    this._writeCounters(c);
  }

  _dayKey() {
    const d = new Date();
    const y = d.getFullYear(), m = d.getMonth() + 1, day = d.getDate();
    return `${y}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }

  _dayOf(t = Date.now()) {
    const d = new Date(t);
    const y = d.getFullYear(), m = d.getMonth() + 1, day = d.getDate();
    return `${y}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }

  inc(key, n = 1) {
    const c = this._readCounters();
    c[key] = (Number.isFinite(c[key]) ? c[key] : 0) + n;
    this._writeCounters(c);
    return c[key];
  }

  bumpDay() {
    const d = this._dayKey();
    const c = this._readCounters();
    if (!c.runsDay || c.runsDay.d !== d) c.runsDay = { d, n: 0 };
    c.runsDay.n += 1;
    this._writeCounters(c);
    return c.runsDay.n;
  }

  unlock(id) {
    if (!ACH_IDS.includes(id)) return false;
    if (this.got.has(id)) return false;
    this._newNames = (this._newNames || []).concat(ACH_META[id]?.title || id);
    this.got.add(id);
    try { this.store.setItem(KEY, JSON.stringify([...this.got])); } catch { /* нет хранилища */ }
    if (this.onUnlock) this.onUnlock({ id, title: ACH_META[id]?.title || id });
    if (this.onReport) this.onReport(id);
    return true;
  }

  has(id) { return this.got.has(id); }

  count() { return { got: this.got.size, total: ACH_IDS.length }; }

  all() { return ACH_IDS.map((id) => ({ id, title: ACH_META[id]?.title || id, desc: ACH_META[id]?.desc || '', got: this.got.has(id) })); }

  merge(list) {
    if (!Array.isArray(list)) return;
    for (const id of list) {
      if (!ACH_IDS.includes(id)) continue;
      if (this.got.has(id)) continue;
      this.got.add(id);
    }
    try { this.store.setItem(KEY, JSON.stringify([...this.got])); } catch { /* нет хранилища */ }
  }

  note(event, payload = {}) {
    switch (event) {
      case 'finish': {
        const f = payload || {};
        const route = f.route || 'course';
        const medal = f.medal;
        const record = f.record;
        const best = f.best;
        const deaths = f.deaths || 0;
        const clean = (route === 'course' || route === 'roofs') && deaths === 0 && !f.respawns;
        this.inc('runs');
        this.bumpDay();
        if (f.time != null && f.time > 0) {
          if (route === 'course') this.unlock('course_finish');
          if (route === 'roofs') this.unlock('roofs_finish');
          if (route === 'obby') this.unlock('obby_finish');
          if (route === 'obby2') this.unlock('obby2_finish');
          if (clean) this.unlock('clean_run');
          if (medal === 'bronze') this.unlock('medal_bronze');
          if (medal === 'silver') this.unlock('medal_silver');
          if (medal === 'gold') this.unlock('medal_gold');
          if (record && f.prevBest != null && f.prevBest > 0) this.unlock('pb');
          if (f.ghost && f.ghost.t != null && f.time < f.ghost.t) this.unlock('ghost_beat');
          if (this._readCounters().runs >= 10) this.unlock('history_10');
          if (this._readCounters().runsDay && this._readCounters().runsDay.n >= 5) this.unlock('marathon_day');
        if (f.night) this.unlock('night_run');
        }
        this.unlock('first_run');
        return;
      }
      case 'beacon': {
        const n = payload.n || 0;
        if (n >= 5) this.unlock('beacon_5');
        if (n >= 16) this.unlock('beacon_all');
        return;
      }
      case 'challengeWin': {
        const streak = payload.streak || 0;
        this.inc('challengeWins');
        if (streak >= 3) this.unlock('streak_3');
        if (streak >= 7) this.unlock('streak_7');
        const c = this._readCounters();
        if (c.challengeWins >= 5) this.unlock('challenge_5');
        return;
      }
      case 'zip': {
        this.inc('zips');
        if (!this._zipSeen) this._zipSeen = true;
        this._zipStreak += 1;
        if (this._zipStreak >= 3) this.unlock('zip_streak3');
        if (this._readCounters().zips >= 10) this.unlock('zip_10');
        this.unlock('zip_first');
        return;
      }
      case 'zipLand': {
        this._zipStreak = 0;
        return;
      }
      case 'wallUp': {
        this._wallUp += (payload.dy || 0);
        if (this._wallUp >= 8) this.unlock('wallrun');
        return;
      }
      case 'wallLand': {
        this._wallUp = 0;
        return;
      }
      case 'speed18': {
        if (payload.speed >= 18) this.unlock('speed18');
        return;
      }
      case 'roofTop': {
        if (payload.touched) this.unlock('roof_top');
        return;
      }
      case 'room2': {
        if (payload.sec >= 3) this.unlock('room_2');
        return;
      }
      case 'style': {
        const f = payload || {};
        if (f.score >= 1000) this.unlock('style_1000');
        if (f.combo >= 5) this.unlock('style_combo5');
        return;
      }
      case 'tutorial': {
        if (payload && payload.done) this.unlock('tutorial_done');
        return;
      }
      case 'dayTop': {
        if (payload.isTop) this.unlock('day_top');
        return;
      }
      case 'duel': {
        const f = payload || {};
        if (f.outcome === 'participate') return this.unlock('duel_first');
        if (f.outcome === 'win') {
          this.inc('duelWins');
          if (this._readCounters().duelWins >= 5) return this.unlock('duel_win5');
          return true;
        }
        if (f.outcome === 'streak' && (f.streak || 0) >= 3) return this.unlock('duel_streak3');
        return true;
      }
    }
  }
}
