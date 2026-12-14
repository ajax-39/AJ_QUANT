/**
 * IST (Asia/Kolkata, UTC+05:30) market clock utilities for Replay Lab.
 * Isolated from live scheduler so replay never depends on live timers.
 */

const IST_OFFSET_MS = 5.5 * 3600 * 1000;

export function getISTParts(date = new Date()) {
  const ms = date instanceof Date ? date.getTime() : Number(date);
  const ist = new Date(ms + IST_OFFSET_MS);
  const year = ist.getUTCFullYear();
  const month = ist.getUTCMonth() + 1;
  const day = ist.getUTCDate();
  const hour = ist.getUTCHours();
  const minute = ist.getUTCMinutes();
  const second = ist.getUTCSeconds();
  const weekday = ist.getUTCDay(); // 0 = Sun, 6 = Sat
  const dateStr = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return { year, month, day, hour, minute, second, weekday, dateStr, minuteOfDay: hour * 60 + minute };
}

export function istWallToMs(year, month, day, hour = 0, minute = 0, second = 0) {
  return Date.UTC(year, month - 1, day, hour, minute, second) - IST_OFFSET_MS;
}

export function getMarketStatus(date = new Date()) {
  const parts = getISTParts(date);
  const isWeekend = parts.weekday === 0 || parts.weekday === 6;
  if (isWeekend) {
    return { phase: 'CLOSED', ...parts };
  }
  const m = parts.minuteOfDay;
  if (m >= 9 * 60 + 15 && m <= 15 * 60 + 30) {
    return { phase: 'LIVE', ...parts };
  }
  if (m >= 9 * 60 && m < 9 * 60 + 15) {
    return { phase: 'PRE_OPEN', ...parts };
  }
  return { phase: 'CLOSED', ...parts };
}
