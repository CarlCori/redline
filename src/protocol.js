// Онлайн-протокол REDLINE. Общий для клиента, сервера и тестов: ничего не импортирует.
// Сообщения — короткие JSON с округлёнными числами, чтобы трафик был мелкий.

export const VERSION = 1;
export const MAX_PLAYERS = 30;      // максимум бегунов в одной комнате
export const SEND_HZ = 15;          // как часто клиент отдаёт своё состояние
export const BROADCAST_HZ = 10;     // как часто сервер рассылает чужие состояния
export const MAX_SPEED = 16;        // м/с — обычная беглая скорость
export const MAX_ZIP_SPEED = 80;    // м/с — на зипах летим до 67, дальше не верим
export const MIN_RUN_MS = 8000;     // забег короче — не засчитываем
// сколько чекпоинтов пройдено у маршрута: финиш с меньшим числом не записываем
export const CPS_NEED = { course: 9, roofs: 8, obby: 25, obby2: 60 };

// S6: реестр ачивок — единственный источник правды для валидации
export const ACH_IDS = [
  'first_run', 'course_finish', 'roofs_finish', 'obby_finish', 'obby2_finish',
  'clean_run', 'medal_bronze', 'medal_silver', 'medal_gold', 'pb',
  'ghost_beat', 'zip_first', 'zip_streak3', 'zip_10', 'wallrun',
  'roof_top', 'speed18', 'beacon_5', 'beacon_all', 'challenge_5',
  'streak_3', 'streak_7', 'room_2', 'history_10', 'day_top', 'marathon_day',
  'duel_first', 'duel_win', 'duel_win5', 'duel_streak3',
  'night_run',
  'style_1000', 'style_combo5',
];

// S6: id ачивки валидируется по реестру
export function isAchId(id) { return ACH_IDS.includes(id); }

// «забег дня»: общий сид на календарный день по МСК — свои бегут один город в сутки
export const DAY_TZ = 3; // UTC+3
export function daySeed(t = Date.now()) {
  return 100000 + (Math.floor((t + DAY_TZ * 3600e3) / 86400000) % 900000); // 6 цифр, меняется в 00:00 МСК
}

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

// проверка состояния от клиента. Скорость и телепорт не повод отбрасывать пакет:
// респавн, клавиши 1/2 и зиплайн — легальные прыжки положения. Координаты — да.
export function saneState(s) {
  if (!s || !Number.isFinite(s.x) || !Number.isFinite(s.y) || !Number.isFinite(s.z)) return false;
  if (Math.abs(s.x) > 5000 || Math.abs(s.z) > 5000 || s.y < -5 || s.y > 400) return false;
  return true;
}

// скорость для отображения: зипы разгоняются, бег — нет
export function clampSpeed(spd) {
  return Number.isFinite(+spd) ? Math.min(Math.max(+spd, 0), MAX_ZIP_SPEED) : 0;
}

export function saneRun(ms) { return Number.isFinite(ms) && ms >= MIN_RUN_MS && ms < 3600000; }

// рекорды сортируем по времени, лучший сверху
export function sortRecords(list) {
  return list.slice().sort((a, b) => a.ms - b.ms || a.cps - b.cps).slice(0, 10);
}
