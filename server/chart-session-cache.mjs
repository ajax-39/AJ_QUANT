import { findBarGaps, expectedSessionBounds, mergeCandleBars } from "./candle-gaps.mjs";
import { marketSession } from "../public/assets/exchange-calendar.js";

const stockRepairCooldown = new Map();
const inflightByStock = new Map();

/**
 * Load a date's session snapshot from live memory, historical store, or session recorder.
 */
export async function loadCachedSessionSnapshot(market, date) {
  const liveSnap = market?.snapshot?.();
  if (liveSnap && liveSnap.sessionDate === date && Array.isArray(liveSnap.stocks)) {
    return liveSnap;
  }
  try {
    const histSnap = await market?.historical?.get?.(date);
    if (histSnap && Array.isArray(histSnap.stocks) && histSnap.stocks.length) {
      return histSnap;
    }
  } catch {
    // Fall back to recorded session if historical cache is unavailable
  }
  try {
    const recSnap = await market?.recorder?.replay?.(date);
    if (recSnap && Array.isArray(recSnap.stocks) && recSnap.stocks.length) {
      return recSnap;
    }
  } catch {
    // No recorded snapshot available
  }
  return null;
}

/**
 * Cache-first stock chart loader:
 * 1) Checks live/historical/recorded cache for complete bars on `date`.
 * 2) If missing or gappy, fetches that exact `date` from the provider API (deduplicated per date|symbol).
 * 3) Persists the fetched bars into historical/live cache for future instant reads.
 */
export async function ensureStockSessionCached({ date, symbol, market, now = Date.now() } = {}) {
  const sym = String(symbol || "").trim().toUpperCase();
  const targetSnap = await loadCachedSessionSnapshot(market, date);
  let marketMatch =
    targetSnap && Array.isArray(targetSnap.stocks)
      ? targetSnap.stocks.find((s) => s.symbol === sym) || null
      : null;

  const bounds = expectedSessionBounds(date, marketSession(now), now);
  const existingBars = marketMatch?.bars || [];
  const barGaps = bounds
    ? findBarGaps(existingBars, bounds.startMs, bounds.endMs, { minRun: 3 })
    : { hasGaps: false };

  const repairKey = `${date}|${sym}`;
  const lastRepair = stockRepairCooldown.get(repairKey) || 0;
  const canFetchExact = typeof market?.provider?.fetchStockSession === "function";
  const canFetchFallback = typeof market?.provider?.stock === "function";

  let dailyLevels = null;
  if ((!existingBars.length || barGaps.hasGaps) && now - lastRepair > 60_000 && (canFetchExact || canFetchFallback)) {
    if (!inflightByStock.has(repairKey)) {
      const job = (async () => {
        stockRepairCooldown.set(repairKey, now);
        const def = (market.universe || []).find((d) => d[0] === sym) || [sym, sym, ""];
        try {
          let matchDay = null;
          let fetchedDaily = null;
          if (canFetchExact) {
            const res = await market.provider.fetchStockSession(def, date, {
              daily: market.daily?.get?.(sym) || null,
              now,
            });
            matchDay = res?.stock || null;
            if (res && (res.pdh != null || res.pdl != null || res.dailyCloses?.length)) {
              fetchedDaily = {
                pdh: res.pdh ?? null,
                pdl: res.pdl ?? null,
                pdc: res.previousClose ?? null,
                dailyCloses: res.dailyCloses || [],
              };
            }
          } else if (canFetchFallback) {
            const fetched = await market.provider.stock(def, { daily: market.daily?.get?.(sym), now });
            matchDay = [fetched.stock, ...(fetched.history || [])].find((s) => s && s.sessionDate === date) || null;
          }

          if (matchDay?.bars?.length) {
            const mergedBars = mergeCandleBars(existingBars, matchDay.bars);
            const mergedStock = {
              ...(marketMatch || matchDay),
              ...matchDay,
              bars: mergedBars,
              pdh: matchDay.pdh ?? fetchedDaily?.pdh ?? marketMatch?.pdh ?? null,
              pdl: matchDay.pdl ?? fetchedDaily?.pdl ?? marketMatch?.pdl ?? null,
              lastCandleAt: mergedBars.at(-1)?.time ?? matchDay.lastCandleAt,
              fetchedAt: now,
            };
            if (marketMatch && targetSnap?.sessionDate === market.snapshot?.()?.sessionDate && market.stocks?.has?.(sym)) {
              market.stocks.set(sym, { ...market.stocks.get(sym), ...mergedStock });
              market._saveCache?.();
            } else if (market.historical?.save) {
              await market.historical.save(new Map([[date, [mergedStock]]]), market.universe || [def]);
            }
            return { stock: mergedStock, dailyLevels: fetchedDaily };
          }
        } catch {
          // Fall back to cached bars if provider fetch fails
        }
        return { stock: marketMatch, dailyLevels: null };
      })().finally(() => {
        inflightByStock.delete(repairKey);
      });
      inflightByStock.set(repairKey, job);
    }
    const resolved = await inflightByStock.get(repairKey);
    if (resolved?.stock) marketMatch = resolved.stock;
    if (resolved?.dailyLevels) dailyLevels = resolved.dailyLevels;
  }

  return { stock: marketMatch, targetSnap, dailyLevels };
}
