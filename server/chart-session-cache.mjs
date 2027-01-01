import { findBarGaps, expectedSessionBounds, mergeCandleBars } from "./candle-gaps.mjs";
import { marketSession } from "../public/assets/exchange-calendar.js";

const stockRepairCooldown = new Map();
const inflightByStock = new Map();
const fullSessionJobs = new Map();

export function getFullSessionBackfillProgress(date) {
  const job = fullSessionJobs.get(date);
  if (!job) return { date, status: "idle", completed: 0, total: 0, source: null };
  return { ...job.progress };
}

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
    ? findBarGaps(existingBars, bounds.startMs, bounds.endMs, { minRun: 1 })
    : { hasGaps: false };

  const repairKey = `${date}|${sym}`;
  const lastRepair = stockRepairCooldown.get(repairKey) || 0;
  const canFetchExact = typeof market?.provider?.fetchStockSession === "function";
  const canFetchFallback = typeof market?.provider?.stock === "function";

  let dailyLevels = null;
  if ((!existingBars.length || barGaps.hasGaps) && now - lastRepair > 15_000 && (canFetchExact || canFetchFallback)) {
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

/**
 * Cache-first full-universe session loader for historical backtesting (e.g. Gainers/Losers).
 * 1) Checks live/historical/recorded cache first.
 * 2) If missing, backfills via active provider (Upstox 1m) or fallbackProvider (Yahoo 5m up to 60d),
 *    tracks live progress, and persists into market.historical so future reads are instant.
 */
export async function ensureFullSessionCached({
  date,
  market,
  fallbackProvider = null,
  now = Date.now(),
  concurrency = 6,
  paceMs = 60,
} = {}) {
  const universe = Array.isArray(market?.universe) ? market.universe : [];
  const minThreshold = Math.min(50, Math.max(1, Math.floor(universe.length * 0.5)));
  const existingSnap = await loadCachedSessionSnapshot(market, date);
  if (existingSnap && Array.isArray(existingSnap.stocks) && existingSnap.stocks.length >= minThreshold) {
    return {
      snapshot: existingSnap,
      cached: true,
      progress: {
        date,
        status: "done",
        completed: existingSnap.stocks.length,
        total: existingSnap.stocks.length,
        source: existingSnap.source || "cache",
      },
    };
  }

  if (fullSessionJobs.has(date)) {
    return fullSessionJobs.get(date).promise;
  }

  const existingBySym = new Map(
    (existingSnap?.stocks || []).filter((s) => s?.symbol && s.bars?.length).map((s) => [s.symbol, s]),
  );
  const missingDefs = universe.filter((d) => d?.[0] && !existingBySym.has(d[0]));
  const total = universe.length || missingDefs.length;
  const progress = {
    date,
    status: "fetching",
    completed: existingBySym.size,
    total,
    source: market?.provider?.descriptor?.name || "Historical Provider",
    error: null,
  };

  const promise = (async () => {
    const primary = typeof market?.provider?.fetchStockSession === "function" ? market.provider : null;
    const secondary = typeof fallbackProvider?.fetchStockSession === "function" ? fallbackProvider : null;
    let useSecondaryOnly = !primary;
    const collected = [...existingBySym.values()];

    for (let i = 0; i < missingDefs.length; i += concurrency) {
      const batch = missingDefs.slice(i, i + concurrency);
      const results = await Promise.all(
        batch.map(async (def) => {
          const sym = def[0];
          const daily = market?.daily?.get?.(sym) || null;
          if (!useSecondaryOnly && primary) {
            try {
              const res = await primary.fetchStockSession(def, date, { daily, now });
              if (res?.stock?.bars?.length) {
                return {
                  ...res.stock,
                  pdh: res.pdh ?? res.stock.pdh ?? null,
                  pdl: res.pdl ?? res.stock.pdl ?? null,
                  fetchedAt: now,
                };
              }
            } catch (err) {
              if (err?.status === 401 || err?.name === "UpstoxError") {
                useSecondaryOnly = true;
              }
            }
          }
          if (secondary) {
            try {
              progress.source = secondary.descriptor?.name || "Yahoo Finance (5m)";
              const res = await secondary.fetchStockSession(def, date, { daily, now });
              if (res?.stock?.bars?.length) {
                return {
                  ...res.stock,
                  pdh: res.pdh ?? res.stock.pdh ?? null,
                  pdl: res.pdl ?? res.stock.pdl ?? null,
                  fetchedAt: now,
                };
              }
            } catch {
              // Skip unavailable symbol on this date
            }
          }
          return null;
        }),
      );

      for (const st of results) {
        if (st) collected.push(st);
      }
      progress.completed = Math.min(total, existingBySym.size + Math.min(missingDefs.length, i + batch.length));
      if (paceMs > 0 && i + concurrency < missingDefs.length) {
        await new Promise((r) => setTimeout(r, paceMs));
      }
    }

    if (collected.length && market?.historical?.save) {
      await market.historical.save(new Map([[date, collected]]), universe);
    }
    progress.status = "done";
    progress.completed = total;
    const savedSnap = (await loadCachedSessionSnapshot(market, date)) || {
      sessionDate: date,
      source: progress.source,
      stocks: collected,
    };
    return { snapshot: savedSnap, cached: false, progress: { ...progress } };
  })()
    .catch((err) => {
      progress.status = "error";
      progress.error = err?.message || "Historical backfill failed";
      throw err;
    })
    .finally(() => {
      setTimeout(() => fullSessionJobs.delete(date), 5000);
    });

  fullSessionJobs.set(date, { promise, progress });
  return promise;
}
