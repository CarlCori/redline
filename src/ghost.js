// Призрак лучшего забега (E2): запись траектории и воспроизведение.
// Храним отдельно от рекордов: { маршрут: { t, seed, s: [[x,y,z], ...] } }.
export const GHOST_KEY = 'redline.ghost';
export const GHOST_HZ = 5; // отсчётов траектории в секунду
export const GHOST_MAX = 600; // максимум отсчётов — 2 минуты забега

const r1 = (v) => Math.round(v * 10) / 10;
const num = (v) => typeof v === 'number' && Number.isFinite(v);

// битый JSON и мусор в записи переживаем — призрак просто не покажется
export function loadGhosts(store) {
  let raw;
  try { raw = (store || globalThis.localStorage).getItem(GHOST_KEY); } catch (e) { return {}; }
  let g;
  try { g = JSON.parse(raw || '{}') || {}; } catch (e) { return {}; }
  const out = {};
  for (const k of Object.keys(g)) {
    const e = g[k];
    if (!e || !num(e.t) || !num(e.seed) || !Array.isArray(e.s) || e.s.length < 2) continue;
    const s = [];
    for (const p of e.s.slice(0, GHOST_MAX)) {
      if (!Array.isArray(p) || !num(p[0]) || !num(p[1]) || !num(p[2])) break;
      s.push([r1(p[0]), r1(p[1]), r1(p[2])]);
    }
    if (s.length >= 2) out[k] = { t: e.t, seed: e.seed, s };
  }
  return out;
}

export function saveGhosts(g, store) {
  try { (store || globalThis.localStorage).setItem(GHOST_KEY, JSON.stringify(g)); } catch (e) {}
}

// призрак годится только для того же маршрута и того же сида (город другой — трек другой)
export function ghostFor(g, route, seed) {
  const e = g && g[route];
  return e && e.seed === seed ? e : null;
}

export class Ghost {
  constructor(data = null) {
    this.data = data && Array.isArray(data.s) && data.s.length >= 2 ? data : null;
    this.pos = { x: 0, y: 0, z: 0 };
    this.active = false;
    this.t = 0;
  }

  // t — время текущего забега в секундах; возвращает, показывать ли призрака
  update(t) {
    this.t = t;
    if (!this.data) { this.active = false; return false; }
    const s = this.data.s;
    const step = 1 / GHOST_HZ;
    if (!num(t) || t < 0 || t > (s.length - 1) * step + 0.25) { this.active = false; return false; }
    const f = t / step;
    const i = Math.min(s.length - 2, Math.floor(f));
    const k = Math.min(1, f - i);
    const a = s[i], b = s[i + 1];
    this.pos.x = a[0] + (b[0] - a[0]) * k;
    this.pos.y = a[1] + (b[1] - a[1]) * k;
    this.pos.z = a[2] + (b[2] - a[2]) * k;
    this.active = true;
    return true;
  }

  stop() { this.active = false; }
}
