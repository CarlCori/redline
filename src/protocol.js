// Онлайн-протокол REDLINE. Общий для клиента, сервера и тестов: ничего не импортирует.
// Сообщения — короткие JSON с округлёнными числами, чтобы трафик был мелкий.

export const VERSION = 1;
export const MAX_PLAYERS = 30;      // максимум бегунов в одной комнате
export const SEND_HZ = 15;          // как часто клиент отдаёт своё состояние
export const BROADCAST_HZ = 10;     // как часто сервер рассылает чужие состояния
export const MAX_SPEED = 16;        // м/с — дальше считаем читерством
export const MAX_JUMP = 4;          // м — прыжок положения между пакетами
export const MIN_RUN_MS = 8000;     // забег короче — не засчитываем

const r2 = (v) => Math.round(v * 100) / 100;

// имя: буквы/цифры/подчёркивание/пробел, 3..16 символов
export function cleanName(s) {
  const n = String(s ?? '').replace(/[^\p{L}\p{N} _-]/gu, '').trim().slice(0, 16);
  return n.length >= 2 ? n : 'бегун';
}

// комната одна на маршрут и сид — все видят один город
export function roomKey(route, seed) { return `${route}:${seed}`; }

// состояние игрока для рассылки
export function packState(p) {
  return { x: r2(p.x), y: r2(p.y), z: r2(p.z), yaw: r2(p.yaw), spd: r2(p.spd), air: p.air ? 1 : 0, st: p.state || 'ground' };
}

export function encode(msg) { return JSON.stringify(msg); }
export function decode(raw) {
  try { const m = JSON.parse(String(raw)); return (m && typeof m.t === 'string') ? m : null; } catch { return null; }
}

// проверка состояния от клиента: скорость, телепорт, координаты
export function saneState(s) {
  if (!s || !Number.isFinite(s.x) || !Number.isFinite(s.y) || !Number.isFinite(s.z)) return false;
  if (Math.abs(s.x) > 5000 || Math.abs(s.z) > 5000 || s.y < -5 || s.y > 400) return false;
  if (Number.isFinite(s.spd) && s.spd > MAX_SPEED) return false;
  return true;
}

export function saneRun(ms) { return Number.isFinite(ms) && ms >= MIN_RUN_MS && ms < 3600000; }

// рекорды сортируем по времени, лучший сверху
export function sortRecords(list) {
  return list.slice().sort((a, b) => a.ms - b.ms || a.cps - b.cps).slice(0, 10);
}
