import { minuteOfDay, sessionTimestamp } from "../public/assets/exchange-calendar.js";

/**
 * Merges two 1-minute bar arrays by timestamp, preferring fetched bars on overlap
 * while preserving any newer live bars.
 */
export function mergeCandleBars(existingBars = [], fetchedBars = []) {
  const byTime = new Map();
  for (const b of existingBars || []) {
    if (b && Number.isFinite(b.time) && Number.isFinite(b.close)) {
      byTime.set(b.time, b);
    }
  }
  for (const b of fetchedBars || []) {
    if (b && Number.isFinite(b.time) && Number.isFinite(b.close)) {
      byTime.set(b.time, b);
    }
  }
  return [...byTime.values()].sort((a, b) => a.time - b.time);
}

/**
 * Inspects a single stock's 1-minute bars for missing open, trailing tail, or mid-session gaps.
 */
export function findBarGaps(bars, expectedStartMs, expectedEndMs, { minRun = 3 } = {}) {
  if (!Array.isArray(bars) || !bars.length) {
    const total = expectedEndMs > expectedStartMs
      ? Math.max(1, Math.floor((expectedEndMs - expectedStartMs) / 60000) + 1)
      : 0;
    return { hasGaps: total > 0, missingOpen: true, missingTail: true, midGapMinutes: 0, maxRun: total };
  }

  const sorted = [...bars].sort((a, b) => a.time - b.time);
  const firstTime = Math.floor(sorted[0].time / 60000) * 60000;
  const lastTime = Math.floor(sorted[sorted.length - 1].time / 60000) * 60000;

  const missingOpen = firstTime > expectedStartMs + 60000;
  const missingTail = expectedEndMs > expectedStartMs && lastTime < expectedEndMs - minRun * 60000;

  const seen = new Set(sorted.map((b) => Math.floor(b.time / 60000) * 60000));
  let run = 0;
  let maxRun = 0;
  let midGapMinutes = 0;
  const scanEnd = Math.min(lastTime, expectedEndMs);
  for (let t = firstTime; t <= scanEnd; t += 60000) {
    if (!seen.has(t)) {
      run++;
    } else {
      if (run >= minRun) {
        midGapMinutes += run;
        if (run > maxRun) maxRun = run;
      }
      run = 0;
    }
  }
  if (run >= minRun) {
    midGapMinutes += run;
    if (run > maxRun) maxRun = run;
  }

  const hasGaps = missingOpen || missingTail || midGapMinutes > 0;
  return { hasGaps, missingOpen, missingTail, midGapMinutes, maxRun };
}

/**
 * Computes expected [startMs, endMs] window for a session date.
 */
export function expectedSessionBounds(date, session, now = Date.now()) {
  if (!date) return null;
  const openMs = sessionTimestamp(date, session?.open ?? 555);
  const closeMs = sessionTimestamp(date, (session?.close ?? 930) - 1);
  if (session?.marketHours && session.date === date) {
    const curMin = Math.floor((now - 60000) / 60000) * 60000;
    return { startMs: openMs, endMs: Math.min(closeMs, Math.max(openMs, curMin)) };
  }
  if (session?.date === date && minuteOfDay(now) < (session?.open ?? 555)) {
    return null;
  }
  return { startMs: openMs, endMs: closeMs };
}

/**
 * Scans all stocks in the active session for candle gaps (>= 3 consecutive missing minutes).
 */
export function scanSessionCandleGaps(stocks, session, now = Date.now()) {
  const list = Array.isArray(stocks) ? stocks : [];
  const date = list[0]?.sessionDate || null;
  const bounds = expectedSessionBounds(date, session, now);
  if (!bounds || !list.length) {
    return { hasGaps: false, affectedStocks: 0, symbols: [], maxGapMinutes: 0, checkedAt: now };
  }

  const gapSymbols = [];
  let maxGapMinutes = 0;
  for (const s of list) {
    if (!s?.symbol || !Array.isArray(s.bars) || s.bars.length < 2) continue;
    const g = findBarGaps(s.bars, bounds.startMs, bounds.endMs, { minRun: 3 });
    if (g.midGapMinutes > 0 || g.missingTail) {
      gapSymbols.push(s.symbol);
      if (g.maxRun > maxGapMinutes) maxGapMinutes = g.maxRun;
    }
  }

  return {
    hasGaps: gapSymbols.length > 0,
    affectedStocks: gapSymbols.length,
    symbols: gapSymbols,
    maxGapMinutes,
    checkedAt: now,
  };
}
