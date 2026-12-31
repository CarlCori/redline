// S11: стиль-рейтинг — чистая логика, без DOM/three.
// Счёт за «сессию стиля» (с загрузки страницы), комбо с множителем,
// личный рекорд в redline.style.

const BASE = {
  zip: 150,          // взят трос
  landAfterZip: 100, // приземление сразу после зипа
  air: 100,          // полёт >= 1.0 с
  wall: 40,          // воллран, каждые 0.5 с
  slide: 30,         // подкат, каждые 0.5 с
  climb: 30,         // труба/лестница, каждые 0.5 с
};
const MAX_MULT = 4;
const COMBO_GAP = 4.0; // с — сброс комбо без трюка
const WALL_MAX = 6;    // макс срабатывания за заход
const SLIDE_MAX = 3;   // макс срабатывания за заход
const CLIMB_MAX = 4;   // макс срабатывания за заход

export class Style {
  constructor(store = null) {
    this.store = store || (typeof localStorage !== 'undefined' ? localStorage : null);
    this._score = 0;
    this._combo = 0;
    this._mult = 1;
    this._lastAt = -Infinity;
    this._now = 0;
    this._wallT = 0; this._wallCount = 0; this._wallActive = false;
    this._slideT = 0; this._slideCount = 0; this._slideActive = false;
    this._climbT = 0; this._climbCount = 0; this._climbActive = false;
    this._afterZip = false;
    this._airActive = false; this._airT = 0; this._airCount = 0;
    this._lastEvents = [];
    this._best = 0; this._bestCombo = 0;
    try {
      const raw = JSON.parse(this.store.getItem('redline.style') || '{}');
      if (raw && typeof raw === 'object') { this._best = raw.best || 0; this._bestCombo = raw.bestCombo || 0; }
    } catch { this._best = 0; this._bestCombo = 0; }
  }

  _multFactor() {
    return Math.min(MAX_MULT, 1 + 0.25 * (this._combo - 1));
  }

  _tick(now) {
    if (this._combo > 0 && now - this._lastAt > COMBO_GAP) {
      this._combo = 0; this._mult = 1;
    }
  }

  _add(name, base) {
    this._tick(this._now);
    this._combo += 1;
    this._mult = this._multFactor();
    const pts = Math.round(base * this._mult);
    this._score += pts;
    this._lastAt = this._now;
    this._lastEvents.push({ name, points: pts, mult: this._mult });
    if (this._combo > this._bestCombo) this._bestCombo = this._combo;
    if (this._score > this._best) {
      this._best = this._score;
      try { this.store.setItem('redline.style', JSON.stringify({ best: this._best, bestCombo: this._bestCombo })); } catch { /* нет хранилища */ }
    }
    return { name, points: pts, mult: this._mult };
  }

  zip(at) {
    this._now = at;
    this._afterZip = true;
    return this._add('zip', BASE.zip);
  }

  land(airS, afterZip) {
    this._now = this._now || 0;
    if (afterZip && this._afterZip) {
      this._afterZip = false;
      const r1 = this._add('land_after_zip', BASE.landAfterZip);
      if (airS >= 1.0) this._add('air', BASE.air);
      return r1;
    }
    if (airS >= 1.0) return this._add('air', BASE.air);
    return null;
  }

  air(dt) {
    if (!this._airActive) { this._airActive = true; this._airT = 0; this._airCount = 0; }
    this._airT += dt;
    if (this._airT >= 1.0) {
      this._airT = 0; this._airCount++;
      return this._add('air', BASE.air);
    }
    return null;
  }

  wall(dt) {
    if (!this._wallActive) { this._wallActive = true; this._wallT = 0; this._wallCount = 0; }
    this._wallT += dt;
    if (this._wallT >= 0.5 && this._wallCount < WALL_MAX) {
      this._wallT = 0; this._wallCount++;
      return this._add('wall', BASE.wall);
    }
    return null;
  }

  slide(dt) {
    if (!this._slideActive) { this._slideActive = true; this._slideT = 0; this._slideCount = 0; }
    this._slideT += dt;
    if (this._slideT >= 0.5 && this._slideCount < SLIDE_MAX) {
      this._slideT = 0; this._slideCount++;
      return this._add('slide', BASE.slide);
    }
    return null;
  }

  climb(dt) {
    if (!this._climbActive) { this._climbActive = true; this._climbT = 0; this._climbCount = 0; }
    this._climbT += dt;
    if (this._climbT >= 0.5 && this._climbCount < CLIMB_MAX) {
      this._climbT = 0; this._climbCount++;
      return this._add('climb', BASE.climb);
    }
    return null;
  }

  wallEnd() { this._wallActive = false; this._wallT = 0; this._wallCount = 0; }
  slideEnd() { this._slideActive = false; this._slideT = 0; this._slideCount = 0; }
  climbEnd() { this._climbActive = false; this._climbT = 0; this._climbCount = 0; }

  death() {
    this._combo = 0; this._mult = 1;
    this._airActive = false; this._airT = 0; this._airCount = 0;
    this._wallActive = false; this._slideActive = false; this._climbActive = false;
    this._afterZip = false;
    return null;
  }

  tick(now) {
    this._now = now;
    if (this._combo > 0 && now - this._lastAt > COMBO_GAP) {
      this._combo = 0; this._mult = 1;
    }
    return null;
  }

  get best() { return this._best; }
  get bestCombo() { return this._bestCombo; }
  get score() { return this._score; }
  get combo() { return this._combo; }
  get mult() { return this._mult; }
  get lastEvents() { return this._lastEvents; }
  get airActive() { return this._airActive; }
}
