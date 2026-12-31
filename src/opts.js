// Настройки игрока: чувствительность мыши, поле зрения, тени, звук.
// Живут в localStorage, чтобы игра «помнила» вкус между забегами.
export const OPTS_KEY = 'redline.opts';

export const OPTS_DEFAULT = {
  sens: 0.0022, // радианы на пиксель движения мыши
  fov: 75,      // базовое поле зрения (движение добавляет до +14)
  shadows: true,
  sound: true,
  vol: 0.55,
  limbs: true, // S5: руки/ноги от первого лица (вкл по умолчанию)
  tod: 'day',  // S10: 'day' | 'night' — палитра дня/ночи
};

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export function loadOpts(store = typeof localStorage === 'undefined' ? null : localStorage) {
  const o = { ...OPTS_DEFAULT };
  let raw = null;
  try { raw = store && store.getItem(OPTS_KEY); } catch (e) { raw = null; }
  if (!raw) return o;
  let d;
  try { d = JSON.parse(raw); } catch (e) { return o; }
  if (!d || typeof d !== 'object') return o;
  if (typeof d.sens === 'number' && isFinite(d.sens)) o.sens = clamp(d.sens, 0.0005, 0.01);
  if (typeof d.fov === 'number' && isFinite(d.fov)) o.fov = clamp(d.fov, 60, 100);
  if (typeof d.shadows === 'boolean') o.shadows = d.shadows;
  if (typeof d.sound === 'boolean') o.sound = d.sound;
  if (typeof d.vol === 'number' && isFinite(d.vol)) o.vol = clamp(d.vol, 0, 1);
  if (typeof d.limbs === 'boolean') o.limbs = d.limbs;
  if (typeof d.tod === 'string' && (d.tod === 'day' || d.tod === 'night')) o.tod = d.tod;
  return o;
}

export function saveOpts(o, store = typeof localStorage === 'undefined' ? null : localStorage) {
  try { store && store.setItem(OPTS_KEY, JSON.stringify(o)); } catch (e) { /* приватный режим — не страшно */ }
  return o;
}

// часть полей из URL: ?sens=1.5&fov=90&shadows=0 — быстрый способ сравнить
export function optsFromUrl(search = '') {
  const q = new URLSearchParams(search);
  const o = {};
  if (q.has('sens')) o.sens = parseFloat(q.get('sens'));
  if (q.has('fov')) o.fov = parseFloat(q.get('fov'));
  if (q.has('shadows')) o.shadows = q.get('shadows') !== '0' && q.get('shadows') !== 'false';
  if (q.has('limbs')) o.limbs = q.get('limbs') !== '0' && q.get('limbs') !== 'false';
  if (q.has('tod')) { const v = q.get('tod'); if (v === 'night' || v === 'day') o.tod = v; }
  return o;
}
