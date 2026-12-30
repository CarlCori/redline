// Дневной цикл: чистые функции для блока «Забег дня» (без DOM).
import { daySeed, DAY_TZ } from './protocol.js';

// время следующего 00:00 МСК (мс)
export function nextDayStart(t) {
  return (Math.floor((t + DAY_TZ * 3600e3) / 86400000) + 1) * 86400000 - DAY_TZ * 3600e3;
}

// сколько осталось до смены дня (мс)
export function msToNextDay(t) { return Math.max(0, nextDayStart(t) - t); }

// «5 ч 12 м»
export function fmtLeft(ms) {
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  return `${h} ч ${m} м`;
}

// «1:23.4»
export function fmtMs(ms) {
  const s = Math.max(0, ms) / 1000;
  const m = Math.floor(s / 60);
  const sec = s - m * 60;
  return `${m}:${sec.toFixed(1).padStart(4, '0')}`;
}

// дельта «ты +1.6 с» (с)
export function deltaToLeader(myMs, leaderMs) {
  return myMs === leaderMs ? 'ты лидер' : `ты ${myMs > leaderMs ? '+' : '−'}${Math.abs((myMs - leaderMs) / 1000).toFixed(1)} с`;
}

// лидер дня: первый в списке рекордов (по ms)
export function leaderOf(records) {
  return records && records.length ? records[0] : null;
}

// строки блока «Забег дня»
export function dayBlockLines({ seed, msToNext, myBest, leader, meId, meMs }) {
  const city = `Забег дня: город ${seed} · до смены ${fmtLeft(msToNext)}`;
  if (!leader) {
    return [city, 'Твой лучший сегодня: — · лидер: —'];
  }
  const lName = leader.name || '—';
  const lMs = leader.ms;
  const l = fmtMs(lMs);
  if (meMs != null && meId && leader.id === meId) {
    return [city, 'Ты лидер дня 🏆'];
  }
  if (meMs == null) {
    return [city, `Твой лучший сегодня: — · лидер: ${lName} ${l} · пробеги, чтобы встать в таблицу`];
  }
  return [city, `Твой лучший сегодня: ${fmtMs(meMs)} · лидер: ${lName} ${l} (${deltaToLeader(meMs, lMs)})`];
}
