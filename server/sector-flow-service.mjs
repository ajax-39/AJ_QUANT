import { getSectorForSymbol, SECTOR_INDICES } from "./sector-indices.mjs";
import { istDate, exchangeSession } from "../public/assets/exchange-calendar.js";
import { ensureFullSessionCached, loadCachedSessionSnapshot } from "./chart-session-cache.mjs";
import { YahooProvider } from "./provider-contract.mjs";
import { fetchYahooChart, normalizeYahooStock } from "./yahoo.mjs";

const CRORE = 1e7;
const FIVE_MIN_MS = 300_000;
const SURGE_MULTIPLIER = 2.0;

/**
 * Compute Option A intraday max move % from previousClose:
 * peak absolute excursion between intraday high% and intraday low%.
 */
export function computeMaxMovePct(dayHigh, dayLow, prevClose) {
  if (!(prevClose > 0)) return null;
  const up = Number.isFinite(dayHigh) && dayHigh > 0 ? ((dayHigh - prevClose) / prevClose) * 100 : null;
  const down = Number.isFinite(dayLow) && dayLow > 0 ? ((dayLow - prevClose) / prevClose) * 100 : null;
  if (up == null && down == null) return null;
  if (up == null) return Number(down.toFixed(2));
  if (down == null) return Number(up.toFixed(2));
  const peak = Math.abs(up) >= Math.abs(down) ? up : down;
  return Number(peak.toFixed(2));
}

/**
 * Parses an IST time string ("HH:MM" or "HH:MM:SS") on a given YYYY-MM-DD date
 * into epoch milliseconds.
 */
function istTimeToMs(dateStr, timeStr) {
  if (!dateStr || !timeStr) return null;
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(String(timeStr).trim());
  if (!m) return null;
  const hh = String(Number(m[1])).padStart(2, "0");
  const mm = String(Number(m[2])).padStart(2, "0");
  const ss = String(Number(m[3] || 0)).padStart(2, "0");
  const ms = Date.parse(`${dateStr}T${hh}:${mm}:${ss}+05:30`);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Aggregates 1-minute bars into 5-minute bars from market open (09:15 IST)
 * up to `cutoffMs` (if provided).
 */
function aggregate5mBars(bars = [], sessionOpenMs = null, cutoffMs = null) {
  if (!Array.isArray(bars) || !bars.length) return [];
  const buckets = new Map();
  for (const b of bars) {
    const t = Number(b.time ?? b.ts);
    if (!Number.isFinite(t) || t <= 0) continue;
    if (sessionOpenMs != null && t < sessionOpenMs) continue;
    if (cutoffMs != null && t > cutoffMs) continue;

    const o = Number(b.open ?? b.o ?? b.close ?? b.c);
    const h = Number(b.high ?? b.h ?? o);
    const l = Number(b.low ?? b.l ?? o);
    const c = Number(b.close ?? b.c);
    const v = Math.max(0, Number(b.volume ?? b.v ?? 0));
    if (!Number.isFinite(c) || c <= 0) continue;

    const bucketTime = Math.floor(t / FIVE_MIN_MS) * FIVE_MIN_MS;
    const existing = buckets.get(bucketTime);
    if (!existing) {
      buckets.set(bucketTime, {
        time: bucketTime,
        open: Number.isFinite(o) && o > 0 ? o : c,
        high: Number.isFinite(h) && h > 0 ? h : c,
        low: Number.isFinite(l) && l > 0 ? l : c,
        close: c,
        volume: v,
      });
    } else {
      if (Number.isFinite(h) && h > 0) existing.high = Math.max(existing.high, h);
      if (Number.isFinite(l) && l > 0) existing.low = Math.min(existing.low, l);
      existing.close = c;
      existing.volume += v;
    }
  }
  return [...buckets.values()].sort((a, b) => a.time - b.time);
}

/**
 * Computes Tredye-style intraday money flow for a single stock:
 * - Cumulative traded turnover (Rs) = sum(typicalPrice * volume) from 09:15 IST up to cutoffMs
 * - Direction weight = 0.5 * dayCLV + 0.5 * tanh(chg% / 1.5)
 *   where dayCLV = ((close - dayLow) - (dayHigh - close)) / (dayHigh - dayLow)
 * - Volume intensity = latest 5m traded value / session average 5m traded value
 * - Surge = latest 5m traded value >= 2.0x session average 5m traded value
 */
export function computeStockMoneyFlow(stock, { sessionOpenMs = null, cutoffMs = null } = {}) {
  const symbol = String(stock?.symbol || "").toUpperCase().trim();
  if (!symbol) return null;

  const sector = getSectorForSymbol(symbol) || stock.sector || "UNCLASSIFIED";
  const rawBars = Array.isArray(stock.bars) ? stock.bars : [];
  const bars1m = [];
  let dayHigh = -Infinity;
  let dayLow = Infinity;
  let grossValRs = 0;
  let totalVolume = 0;
  let lastClose = 0;
  let lastTime = null;

  for (const b of rawBars) {
    const t = Number(b.time ?? b.ts);
    if (!Number.isFinite(t) || t <= 0) continue;
    if (sessionOpenMs != null && t < sessionOpenMs) continue;
    if (cutoffMs != null && t > cutoffMs) continue;

    const c = Number(b.close ?? b.c);
    if (!Number.isFinite(c) || c <= 0) continue;
    const h = Number(b.high ?? b.h ?? c);
    const l = Number(b.low ?? b.l ?? c);
    const v = Math.max(0, Number(b.volume ?? b.v ?? 0));

    if (Number.isFinite(h) && h > dayHigh) dayHigh = h;
    if (Number.isFinite(l) && l < dayLow) dayLow = l;
    const tp = ((Number.isFinite(h) ? h : c) + (Number.isFinite(l) ? l : c) + c) / 3;
    grossValRs += tp * v;
    totalVolume += v;
    lastClose = c;
    lastTime = t;
    bars1m.push(b);
  }

  const bars5m = aggregate5mBars(bars1m, sessionOpenMs, cutoffMs);
  let latestBarValRs = 0;
  let barCountWithVol = 0;
  let bars5mValSum = 0;
  for (let i = 0; i < bars5m.length; i++) {
    const bar = bars5m[i];
    const typical = (bar.high + bar.low + bar.close) / 3;
    const valRs = typical * bar.volume;
    bars5mValSum += valRs;
    if (valRs > 0) barCountWithVol++;
    if (i === bars5m.length - 1) latestBarValRs = valRs;
  }

  const avgBarValRs = barCountWithVol > 0 ? bars5mValSum / barCountWithVol : 0;
  const rawIntensity = avgBarValRs > 0 ? latestBarValRs / avgBarValRs : 1;
  const volumeIntensity = Number(Math.max(0.3, Math.min(4.0, rawIntensity)).toFixed(2));
  const surge = avgBarValRs > 0 && latestBarValRs >= avgBarValRs * SURGE_MULTIPLIER;

  const rawLast = lastClose || Number(stock.bars?.at(-1)?.close ?? stock.price ?? 0);
  const prevClose = Number(stock.previousClose ?? stock.prevClose ?? 0);
  const price = Number.isFinite(rawLast) ? rawLast : 0;
  const changePctRaw = prevClose > 0 && price > 0 ? ((price - prevClose) / prevClose) * 100 : 0;
  const changePct = Number(changePctRaw.toFixed(2));

  const dayClv =
    dayHigh > dayLow && price > 0
      ? ((price - dayLow) - (dayHigh - price)) / (dayHigh - dayLow)
      : 0;
  const dirWeight = 0.5 * dayClv + 0.5 * Math.tanh(changePctRaw / 1.5);
  const netFlowRs = dirWeight * grossValRs;
  const inflowRs = netFlowRs >= 0 ? netFlowRs : 0;
  const outflowRs = netFlowRs < 0 ? -netFlowRs : 0;

  let direction = "flat";
  if (prevClose > 0 && price > 0) {
    if (price > prevClose) direction = "bullish";
    else if (price < prevClose) direction = "bearish";
  } else if (netFlowRs !== 0) {
    direction = netFlowRs > 0 ? "bullish" : "bearish";
  }

  const inflowCr = inflowRs / CRORE;
  const outflowCr = outflowRs / CRORE;
  const netFlowCr = inflowCr - outflowCr;
  const totalFlowCr = grossValRs / CRORE;
  const maxMovePct = computeMaxMovePct(dayHigh, dayLow, prevClose);

  return {
    symbol,
    name: stock.name || symbol,
    sector,
    price: Number(price.toFixed(2)),
    previousClose: Number((prevClose || 0).toFixed(2)),
    changePct,
    maxMovePct,
    direction,
    inflowCr: Number(inflowCr.toFixed(2)),
    outflowCr: Number(outflowCr.toFixed(2)),
    netFlowCr: Number(netFlowCr.toFixed(2)),
    totalFlowCr: Number(totalFlowCr.toFixed(2)),
    volume: totalVolume,
    volumeIntensity,
    surge,
    barsCount: bars5m.length,
    lastBarAt: bars5m.at(-1)?.time || lastTime,
  };
}

/**
 * Aggregates stock money flows into sector-level and market-wide totals.
 */
export function computeSectorMoneyFlowSnapshot(snapshot, options = {}) {
  const stocks = Array.isArray(snapshot?.stocks) ? snapshot.stocks : [];
  const sessionDate = options.sessionDate || snapshot?.sessionDate || istDate(Date.now());
  const sessionOpenMs = istTimeToMs(sessionDate, "09:15:00");
  const cutoffMs =
    options.cutoffMs != null
      ? options.cutoffMs
      : options.at
        ? istTimeToMs(sessionDate, options.at)
        : null;

  const sectorMeta = new Map(SECTOR_INDICES.map((s) => [s.sector, s]));
  const sectorMap = new Map();
  const allStocks = [];

  let totalInflowCr = 0;
  let totalOutflowCr = 0;
  let advancers = 0;
  let decliners = 0;
  let unchanged = 0;

  for (const raw of stocks) {
    const item = computeStockMoneyFlow(raw, { sessionOpenMs, cutoffMs });
    if (!item) continue;
    allStocks.push(item);

    if (item.netFlowCr >= 0) totalInflowCr += item.netFlowCr;
    else totalOutflowCr += -item.netFlowCr;
    if (item.direction === "bullish") advancers++;
    else if (item.direction === "bearish") decliners++;
    else unchanged++;

    let sec = sectorMap.get(item.sector);
    if (!sec) {
      const meta = sectorMeta.get(item.sector);
      sec = {
        sector: item.sector,
        name: meta?.name || item.sector,
        indexSymbol: meta?.indexSymbol || item.sector,
        inflowCr: 0,
        outflowCr: 0,
        netFlowCr: 0,
        totalFlowCr: 0,
        advancers: 0,
        decliners: 0,
        unchanged: 0,
        stockCount: 0,
        surgeCount: 0,
        intensitySum: 0,
        stocks: [],
      };
      sectorMap.set(item.sector, sec);
    }

    if (item.netFlowCr >= 0) sec.inflowCr += item.netFlowCr;
    else sec.outflowCr += -item.netFlowCr;
    sec.netFlowCr += item.netFlowCr;
    sec.totalFlowCr += item.totalFlowCr;
    if (item.direction === "bullish") sec.advancers++;
    else if (item.direction === "bearish") sec.decliners++;
    else sec.unchanged++;
    sec.stockCount++;
    if (item.surge) sec.surgeCount++;
    sec.intensitySum += item.volumeIntensity;
    sec.stocks.push(item);
  }

  const sectors = [...sectorMap.values()]
    .map((sec) => {
      sec.stocks.sort((a, b) => Math.abs(b.netFlowCr) - Math.abs(a.netFlowCr));
      return {
        sector: sec.sector,
        name: sec.name,
        indexSymbol: sec.indexSymbol,
        inflowCr: Number(sec.inflowCr.toFixed(2)),
        outflowCr: Number(sec.outflowCr.toFixed(2)),
        netFlowCr: Number(sec.netFlowCr.toFixed(2)),
        totalFlowCr: Number(sec.totalFlowCr.toFixed(2)),
        advancers: sec.advancers,
        decliners: sec.decliners,
        unchanged: sec.unchanged,
        stockCount: sec.stockCount,
        surgeCount: sec.surgeCount,
        surge: sec.surgeCount > 0,
        volumeIntensity: Number(
          (sec.stockCount > 0 ? sec.intensitySum / sec.stockCount : 1).toFixed(2),
        ),
        stocks: sec.stocks,
      };
    })
    .sort((a, b) => b.netFlowCr - a.netFlowCr || b.totalFlowCr - a.totalFlowCr);

  const topInflowStocks = [...allStocks]
    .filter((s) => s.netFlowCr > 0 || s.inflowCr > 0)
    .sort((a, b) => b.netFlowCr - a.netFlowCr || b.inflowCr - a.inflowCr)
    .slice(0, 8);

  const topOutflowStocks = [...allStocks]
    .filter((s) => s.netFlowCr < 0 || s.outflowCr > 0)
    .sort((a, b) => a.netFlowCr - b.netFlowCr || b.outflowCr - a.outflowCr)
    .slice(0, 8);

  const netFlowCr = totalInflowCr - totalOutflowCr;

  return {
    sessionDate,
    asOfAt: cutoffMs || snapshot?.fetchedAt || Date.now(),
    totalStocks: allStocks.length,
    summary: {
      inflowCr: Number(totalInflowCr.toFixed(2)),
      outflowCr: Number(totalOutflowCr.toFixed(2)),
      netFlowCr: Number(netFlowCr.toFixed(2)),
      bias: netFlowCr >= 0 ? "net_buying" : "net_selling",
      advancers,
      decliners,
      unchanged,
    },
    sectors,
    topInflowStocks,
    topOutflowStocks,
  };
}

function msToIstTimeLabel(ms) {
  return new Date(ms).toLocaleTimeString("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

/**
 * Computes all 5-minute interval snapshots for a session so the UI can scrub
 * smoothly across the day with zero look-ahead.
 */
export function computeSectorMoneyFlowTimeline(snapshot, options = {}) {
  const stocks = Array.isArray(snapshot?.stocks) ? snapshot.stocks : [];
  const sessionDate = options.sessionDate || snapshot?.sessionDate || istDate(Date.now());
  const sessionOpenMs = istTimeToMs(sessionDate, "09:15:00");
  const sessionCloseMs = istTimeToMs(sessionDate, "15:30:00");

  const bucketSet = new Set();
  for (const s of stocks) {
    for (const b of s.bars || []) {
      const t = Number(b.time ?? b.ts);
      if (!Number.isFinite(t) || t < sessionOpenMs || t > sessionCloseMs) continue;
      bucketSet.add(Math.floor(t / FIVE_MIN_MS) * FIVE_MIN_MS);
    }
  }

  const buckets = [...bucketSet].sort((a, b) => a - b);
  const frameCutoffs = buckets.map((b) => ({ time: msToIstTimeLabel(b), cutoff: b }));
  const lastBucket = buckets.at(-1);
  if (lastBucket && lastBucket < sessionCloseMs && buckets.length > 1) {
    // Also add end-of-session 15:30 snapshot if the day ran through close
    const hasCloseBars = stocks.some((s) =>
      (s.bars || []).some((b) => Number(b.time ?? b.ts) >= lastBucket + 60_000),
    );
    if (hasCloseBars) {
      frameCutoffs.push({ time: "15:30", cutoff: sessionCloseMs });
    }
  }

  const frames = frameCutoffs.map(({ time, cutoff }) => {
    const snap = computeSectorMoneyFlowSnapshot(snapshot, {
      sessionDate,
      cutoffMs: cutoff,
    });
    return {
      time,
      ts: cutoff,
      totalStocks: snap.totalStocks,
      summary: snap.summary,
      sectors: snap.sectors,
      topInflowStocks: snap.topInflowStocks,
      topOutflowStocks: snap.topOutflowStocks,
    };
  });

  return { sessionDate, frames };
}

/**
 * Coordinates live, last-session, and historical/replay sector money flow queries.
 */
export class SectorFlowService {
  constructor({ market, snapshotRecorder = null } = {}) {
    this.market = market;
    this.snapshotRecorder = snapshotRecorder;
    this._cacheKey = null;
    this._cachedResult = null;
    this._timelineCacheKey = null;
    this._cachedTimeline = null;
    this._yahooFallback = new YahooProvider({
      fetchChart: fetchYahooChart,
      normalize: normalizeYahooStock,
    });
  }

  async listAvailableDates() {
    const dates = new Set();
    const today = istDate(Date.now());
    const currentDate = this.market?.snapshot?.()?.sessionDate || this.market?.status?.()?.sessionDate;
    if (currentDate) dates.add(currentDate);
    try {
      const hist = await this.market?.historical?.list?.();
      for (const d of hist || []) dates.add(d);
    } catch {}
    try {
      const rec = this.snapshotRecorder?.listDates?.();
      for (const d of rec || []) dates.add(d);
    } catch {}
    // Include valid NSE trading days from the last 45 calendar days so Sector Flow can backfill on demand
    if (this.market?.provider) {
      for (let i = 0; i <= 45; i++) {
        const d = istDate(Date.now() - i * 86400000);
        if (d <= today && exchangeSession(d).trading) {
          dates.add(d);
        }
      }
    }
    return [...dates].filter(Boolean).sort().reverse();
  }

  async getFlow({ date = null, at = null } = {}) {
    await this.market?.ready;
    const liveSnap = this.market?.snapshot?.();
    const targetDate = date || liveSnap?.sessionDate || istDate(Date.now());
    const isLiveSession = !date || (liveSnap && liveSnap.sessionDate === targetDate);

    if (isLiveSession && !at && liveSnap) {
      const key = `${liveSnap.sessionDate}:${liveSnap.revision}:${liveSnap.fetchedAt || 0}`;
      if (this._cacheKey === key && this._cachedResult) {
        return this._cachedResult;
      }
      const computed = computeSectorMoneyFlowSnapshot(liveSnap, { sessionDate: targetDate });
      const availableDates = await this.listAvailableDates();
      const result = {
        ...computed,
        mode: this.market?.status?.()?.marketOpen ? "live" : "last_session",
        availableDates,
      };
      this._cacheKey = key;
      this._cachedResult = result;
      return result;
    }

    let snap = await loadCachedSessionSnapshot(this.market, targetDate);
    if (!snap && this.market?.historical?.load) {
      snap = await this.market.historical.load(targetDate).catch(() => null);
    }
    if ((!snap || !snap.stocks?.length) && this.market?.provider && exchangeSession(targetDate).trading) {
      try {
        const backfill = await ensureFullSessionCached({
          date: targetDate,
          market: this.market,
          fallbackProvider: this._yahooFallback,
        });
        snap = backfill?.snapshot || snap;
      } catch {}
    }

    const computed = computeSectorMoneyFlowSnapshot(snap || { stocks: [], sessionDate: targetDate }, {
      sessionDate: targetDate,
      at,
    });
    const availableDates = await this.listAvailableDates();

    return {
      ...computed,
      mode: at ? "replay" : "historical",
      hasData: Boolean(snap?.stocks?.length),
      availableDates,
    };
  }

  async getTimeline({ date = null } = {}) {
    await this.market?.ready;
    const liveSnap = this.market?.snapshot?.();
    const targetDate = date || liveSnap?.sessionDate || istDate(Date.now());
    const isLiveSnap = liveSnap && liveSnap.sessionDate === targetDate;
    const key = isLiveSnap
      ? `${targetDate}:${liveSnap.revision}:${liveSnap.fetchedAt || 0}`
      : `hist:${targetDate}`;

    if (this._timelineCacheKey === key && this._cachedTimeline) {
      return this._cachedTimeline;
    }

    let snap = isLiveSnap ? liveSnap : await loadCachedSessionSnapshot(this.market, targetDate);
    if (!snap && this.market?.historical?.load) {
      snap = await this.market.historical.load(targetDate).catch(() => null);
    }
    if ((!snap || !snap.stocks?.length) && this.market?.provider && exchangeSession(targetDate).trading) {
      try {
        const backfill = await ensureFullSessionCached({
          date: targetDate,
          market: this.market,
          fallbackProvider: this._yahooFallback,
        });
        snap = backfill?.snapshot || snap;
      } catch {}
    }

    const timeline = computeSectorMoneyFlowTimeline(
      snap || { stocks: [], sessionDate: targetDate },
      { sessionDate: targetDate },
    );
    if (timeline.frames?.length) {
      this._timelineCacheKey = key;
      this._cachedTimeline = timeline;
    }
    return timeline;
  }
}
