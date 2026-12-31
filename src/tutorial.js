// S12: туториал — чистая машина состояний (без DOM/three).
// Шаги: 1 прыжок, 2 подкат, 3 воллран, 4 зип.
// Хранилище: localStorage redline.tutorial ('done' | 'skip' | undefined).

export const STEPS = [
  { n: 1, text: 'Прыгни — Space', key: 'Space' },
  { n: 2, text: 'Сделай подкат — C на бегу', key: 'C' },
  { n: 3, text: 'Заберись по стене — держи W у стены', key: 'W' },
  { n: 4, text: 'Покатайся на зипе — E у троса', key: 'E' },
];

export class Tutorial {
  constructor(store = null) {
    this.store = store || (typeof localStorage !== 'undefined' ? localStorage : null);
    this.step = 1; // 1..4 — активный шаг; 5 — завершён/пропущен
    this.seen = {};
    try {
      const raw = this.store.getItem('redline.tutorial');
      if (raw === 'done' || raw === 'skip') { this.step = 5; this.seen = { 1: true, 2: true, 3: true, 4: true }; }
    } catch { this.step = 1; }
  }

  get active() { return this.step >= 1 && this.step <= 4; }
  get done() { return this.step >= 5; }

  note(event, payload = {}) {
    if (!this.active) return null;
    if (event === 'jump' && this.step === 1) {
      this.seen[1] = true; this.step = 2; return { step: 1, text: STEPS[0].text };
    }
    if (event === 'slide' && this.step === 2) {
      this.seen[2] = true; this.step = 3; return { step: 2, text: STEPS[1].text };
    }
    if (event === 'wall' && this.step === 3) {
      this.seen[3] = true; this.step = 4; return { step: 3, text: STEPS[2].text };
    }
    if (event === 'zip' && this.step === 4) {
      this.seen[4] = true; this.step = 5; return { step: 4, text: STEPS[3].text };
    }
    return null;
  }

  skip() {
    try { this.store.setItem('redline.tutorial', 'skip'); } catch { /* нет хранилища */ }
    this.step = 5; this.seen = { 1: true, 2: true, 3: true, 4: true };
    return null;
  }

  finish() {
    try { this.store.setItem('redline.tutorial', 'done'); } catch { /* нет хранилища */ }
    this.step = 5; this.seen = { 1: true, 2: true, 3: true, 4: true };
    return { step: 4, text: STEPS[3].text };
  }

  reset() { this.step = 1; this.seen = {}; }
}
