// S13: косметика за ачивки — палитры рук/ног, цвет призрака, след зипа.
// Чистые данные + helpers; применение — в main.js/limbs.js.

const COSMETICS = {
  limbs: [
    { id: 'classic', name: 'Классика', price: null, colors: { skin: 0xd9b48f, sleeve: 0x3a4a5c, pants: 0x2c2f36, shoe: 0x1a1c22 } },
    { id: 'crimson', name: 'Красные рукава', price: 'zip_10', colors: { skin: 0xd9b48f, sleeve: 0x7a2230, pants: 0x1e1f2a, shoe: 0x1a1c22 } },
    { id: 'golden', name: 'Золотые кисти', price: 'beacon_all', colors: { skin: 0xd9b48f, sleeve: 0x3a4a5c, pants: 0x2c2f36, shoe: 0xd9b04a } },
    { id: 'neon', name: 'Неон', price: 'medal_gold', colors: { skin: 0xd9b48f, sleeve: 0x28e0c8, pants: 0x2c2f36, shoe: 0x1a1c22 } },
  ],
  ghost: [
    { id: 'cyan', name: 'Голубой', price: null, color: 0x4fd6ff },
    { id: 'amber', name: 'Янтарь', price: 'day_top', color: 0xffb000 },
    { id: 'violet', name: 'Фиолет', price: 'duel_win', color: 0x9a5cff },
  ],
  trail: [
    { id: 'off', name: 'Без следа', price: null, color: null },
    { id: 'spark', name: 'Искры', price: 'style_1000', color: 0xffd27f },
  ],
};

const DEFAULT = { limbs: 'classic', ghost: 'cyan', trail: 'off' };
const KEY = 'redline.cos';

function load() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '{}');
    return { limbs: raw.limbs || DEFAULT.limbs, ghost: raw.ghost || DEFAULT.ghost, trail: raw.trail || DEFAULT.trail };
  } catch { return { ...DEFAULT }; }
}

function save(sel) {
  try { localStorage.setItem(KEY, JSON.stringify(sel)); } catch { /* нет хранилища */ }
}

function find(group, id) {
  return COSMETICS[group].find((x) => x.id === id) || null;
}

function paletteFor(id) {
  const p = find('limbs', id);
  return p ? p.colors : null;
}

function owned(price, ach) {
  if (!price) return true;
  return ach && ach.has(price);
}

function valid(sel, ach) {
  // откат недоступного к дефолту
  const out = { ...DEFAULT };
  if (sel && sel.limbs) { const p = find('limbs', sel.limbs); if (p && owned(p.price, ach)) out.limbs = sel.limbs; }
  if (sel && sel.ghost) { const g = find('ghost', sel.ghost); if (g && owned(g.price, ach)) out.ghost = sel.ghost; }
  if (sel && sel.trail) { const t = find('trail', sel.trail); if (t && owned(t.price, ach)) out.trail = sel.trail; }
  return out;
}

function toastFor(name) {
  return `🎁 Открыта косметика: ${name}`;
}

export { COSMETICS, DEFAULT, KEY, load, save, find, paletteFor, owned, valid, toastFor };
