import { ENGINES, ENGINE_METRICS, formatIstAmPm } from "./snapshot-recorder.mjs";
import { aggregateBars } from "../../public/assets/engine.js";
import { minuteOfDay } from "../../public/assets/exchange-calendar.js";
import { detectSmcObHits, evaluateTurnoverRule } from "../../public/assets/smc-ob.js";
import { getSectorForSymbol } from "../sector-indices.mjs";

export const PDHL_CUTOFF_MINUTE = 780; // 1:00 PM IST (13:00)

function round(val, digits = 2) {
  if (val == null || !Number.isFinite(Number(val))) return null;
  const f = 10 ** digits;
  return Math.round(Number(val) * f) / f;
}

export function computeDailyEmaPair(dailyCloses, todayClose, fallbackPrevClose = null) {
  const closes = Array.isArray(dailyCloses) && dailyCloses.length
    ? dailyCloses.filter((v) => Number.isFinite(Number(v)) && Number(v) > 0).map(Number)
    : Number(fallbackPrevClose) > 0
      ? [Number(fallbackPrevClose)]
      : [];
  if (Number(todayClose) > 0) closes.push(Number(todayClose));
  if (!closes.length) return null;
  const calcEma = (arr, period) => {
    const k = 2 / (period + 1);
    let ema;
    if (arr.length >= period) {
      ema = arr.slice(0, period).reduce((a, b) => a + b, 0) / period;
      for (let i = period; i < arr.length; i++) {
        ema = arr[i] * k + ema * (1 - k);
      }
    } else {
      ema = arr[0];
      for (let i = 1; i < arr.length; i++) {
        ema = arr[i] * k + ema * (1 - k);
      }
    }
    return ema;
  };
  const ema9 = calcEma(closes, 9);
  const ema20 = calcEma(closes, 20);
  if (ema9 == null || ema20 == null) return null;
  const r9 = round(ema9, 2);
  const r20 = round(ema20, 2);
  const bias = ema9 > ema20 ? "BULL" : ema9 < ema20 ? "BEAR" : "FLAT";
  return { ema9: r9, ema20: r20, bias };
}

/**
 * Compute Option A intraday Max Move % vs prevClose across bars up to cutoffMs.
 */
export function computeIntradayMaxMovePct(bars, prevClose, cutoffMs = null) {
  if (!Array.isArray(bars) || !bars.length || !(prevClose > 0)) return null;
  let dayHigh = -Infinity;
  let dayLow = Infinity;
  for (const b of bars) {
    const t = Number(b.time ?? b.ts);
    if (cutoffMs != null && Number.isFinite(t) && t > cutoffMs) continue;
    const c = Number(b.close ?? b.c);
    const h = Number(b.high ?? b.h ?? c);
    const l = Number(b.low ?? b.l ?? c);
    if (Number.isFinite(h) && h > dayHigh) dayHigh = h;
    if (Number.isFinite(l) && l < dayLow) dayLow = l;
  }
  const up = dayHigh > 0 && Number.isFinite(dayHigh) ? ((dayHigh - prevClose) / prevClose) * 100 : null;
  const down = dayLow > 0 && Number.isFinite(dayLow) ? ((dayLow - prevClose) / prevClose) * 100 : null;
  if (up == null && down == null) return null;
  if (up == null) return round(down, 2);
  if (down == null) return round(up, 2);
  return round(Math.abs(up) >= Math.abs(down) ? up : down, 2);
}

function buildTimelineSlots(snaps, stepMinutes = 1) {
  if (!Array.isArray(snaps) || !snaps.length) return [];
  const stepMs = (Number(stepMinutes) > 1 ? Number(stepMinutes) : 1) * 60000;
  const byTs = new Map();
  for (const s of snaps) {
    byTs.set(s.ts, s);
  }
  const minTs = snaps[0].ts;
  const maxTs = snaps[snaps.length - 1].ts;
  const slots = [];
  for (let t = minTs; t <= maxTs; t += stepMs) {
    const existing = byTs.get(t);
    if (existing) {
      slots.push({
        ts: t,
        hhmm: existing.hhmm,
        timeIst: existing.timeIst,
        available: true,
        snap: existing,
      });
    } else {
      const d = new Date(t + 19800000);
      const h24 = d.getUTCHours();
      const mm = String(d.getUTCMinutes()).padStart(2, "0");
      const hhmm = `${String(h24).padStart(2, "0")}:${mm}`;
      const ap = h24 >= 12 ? "PM" : "AM";
      const h12 = String(h24 % 12 || 12).padStart(2, "0");
      slots.push({
        ts: t,
        hhmm,
        timeIst: `${h12}:${mm} ${ap}`,
        available: false,
        snap: null,
      });
    }
  }
  return slots;
}

function buildPriceSeries(dateData) {
  // Build symbol -> sorted array of { ts, hhmm, timeIst, price } from first available engine
  const map = new Map();
  for (const engineId of ENGINES) {
    const list = dateData[engineId] || [];
    if (!list.length) continue;
    for (const snap of list) {
      for (const st of snap.stocks || []) {
        if (!st.price || st.price <= 0) continue;
        let arr = map.get(st.symbol);
        if (!arr) {
          arr = [];
          map.set(st.symbol, arr);
        }
        // Only add if this ts isn't already recorded for this symbol
        if (!arr.length || arr[arr.length - 1].ts !== snap.ts) {
          arr.push({ ts: snap.ts, hhmm: snap.hhmm, timeIst: snap.timeIst, price: st.price });
        }
      }
    }
    if (map.size > 0) break;
  }
  return map;
}

export class SnapshotAnalyzer {
  constructor(recorder) {
    this.recorder = recorder;
  }

  getSessionMeta(date) {
    const dateData = this.recorder.loadDate(date);
    const tsMap = new Map(); // ts -> { ts, hhmm, timeIst }
    const symbols = new Set();
    const counts = {};

    for (const engineId of ENGINES) {
      const snaps = dateData[engineId] || [];
      counts[engineId] = snaps.length;
      for (const s of snaps) {
        if (!tsMap.has(s.ts)) {
          tsMap.set(s.ts, { ts: s.ts, hhmm: s.hhmm, timeIst: s.timeIst });
        }
        for (const st of s.stocks || []) {
          symbols.add(st.symbol);
        }
      }
    }

    const checkpoints1m = [...tsMap.values()].sort((a, b) => a.ts - b.ts);
    const checkpoints5m = checkpoints1m.filter((c) => Number(c.hhmm.split(":")[1]) % 5 === 0);

    return {
      date,
      counts,
      totalCheckpoints1m: checkpoints1m.length,
      totalCheckpoints5m: checkpoints5m.length,
      checkpoints: checkpoints1m,
      symbols: [...symbols].sort(),
      metricsCatalog: ENGINE_METRICS,
    };
  }

  getCheckpoint({ date, engine = "orderblock", hhmm = null, index = 0, stepMinutes = 1, topN = 10, search = "" }) {
    const rawSnaps = this.recorder.loadEngineSnapshots(date, engine);
    const filtered = Number(stepMinutes) > 1
      ? rawSnaps.filter((s) => Number(String(s.hhmm || "00:00").split(":")[1]) % Number(stepMinutes) === 0)
      : rawSnaps;
    const slots = buildTimelineSlots(filtered, stepMinutes);
    if (!slots.length) {
      return {
        date,
        engine,
        available: false,
        reason: "No snapshots recorded for this engine/date.",
        checkpoints: [],
        checkpoint: null,
        bullish: [],
        bearish: [],
        totalBullish: 0,
        totalBearish: 0,
        gapCount: 0,
      };
    }

    let resolvedIdx = 0;
    if (hhmm) {
      resolvedIdx = slots.findIndex((s) => s.hhmm === hhmm);
      if (resolvedIdx < 0) resolvedIdx = 0;
    } else {
      resolvedIdx = Math.max(0, Math.min(Number(index) || 0, slots.length - 1));
    }

    const slot = slots[resolvedIdx];
    const gapCount = slots.filter((s) => !s.available).length;
    const checkpoints = slots.map((s) => ({
      ts: s.ts,
      hhmm: s.hhmm,
      timeIst: s.timeIst,
      available: s.available,
    }));

    let nextAvailableIdx = null;
    for (let i = resolvedIdx + 1; i < slots.length; i++) {
      if (slots[i].available) {
        nextAvailableIdx = i;
        break;
      }
    }
    let prevAvailableIdx = null;
    for (let i = resolvedIdx - 1; i >= 0; i--) {
      if (slots[i].available) {
        prevAvailableIdx = i;
        break;
      }
    }

    if (!slot.available || !slot.snap) {
      return {
        date,
        engine,
        available: false,
        reason: `Data not available at ${slot.timeIst} (server was offline or restarted).`,
        index: resolvedIdx,
        totalCheckpoints: slots.length,
        gapCount,
        nextAvailableIdx,
        prevAvailableIdx,
        checkpoints,
        checkpoint: { ts: slot.ts, hhmm: slot.hhmm, timeIst: slot.timeIst, available: false },
        bullish: [],
        bearish: [],
        totalBullish: 0,
        totalBearish: 0,
      };
    }

    const snap = slot.snap;
    const q = String(search || "").trim().toUpperCase();
    const limit = Number(topN) > 0 ? Number(topN) : 999;

    const allBull = [];
    const allBear = [];
    for (const st of snap.stocks || []) {
      if (q && !st.symbol.includes(q)) continue;
      if (st.side === "BULL") allBull.push(st);
      else allBear.push(st);
    }

    allBull.sort((a, b) => a.rank - b.rank);
    allBear.sort((a, b) => a.rank - b.rank);

    return {
      date,
      engine,
      available: true,
      index: resolvedIdx,
      totalCheckpoints: slots.length,
      gapCount,
      nextAvailableIdx,
      prevAvailableIdx,
      checkpoints,
      checkpoint: { ts: snap.ts, hhmm: snap.hhmm, timeIst: snap.timeIst, available: true },
      bullish: allBull.slice(0, limit),
      bearish: allBear.slice(0, limit),
      totalBullish: allBull.length,
      totalBearish: allBear.length,
    };
  }

  getCrossEngineMatrix({ date, hhmm = null, topN = 5 }) {
    const dateData = this.recorder.loadDate(date);
    const limit = Number(topN) > 0 ? Number(topN) : 5;

    // Resolve target hhmm (use first available if omitted)
    let targetHhmm = hhmm;
    if (!targetHhmm) {
      for (const e of ENGINES) {
        if (dateData[e]?.length) {
          targetHhmm = dateData[e][0].hhmm;
          break;
        }
      }
    }

    const enginesOut = {};
    // symbol|side -> { symbol, side, engines: { [engineId]: { rank, score, changePct, price } } }
    const confluenceMap = new Map();

    for (const engineId of ENGINES) {
      const snaps = dateData[engineId] || [];
      const snap = snaps.find((s) => s.hhmm === targetHhmm) || null;
      if (!snap) {
        enginesOut[engineId] = { available: false, bullish: [], bearish: [] };
        continue;
      }

      const bull = (snap.stocks || [])
        .filter((s) => s.side === "BULL")
        .sort((a, b) => a.rank - b.rank)
        .slice(0, limit);
      const bear = (snap.stocks || [])
        .filter((s) => s.side === "BEAR")
        .sort((a, b) => a.rank - b.rank)
        .slice(0, limit);

      enginesOut[engineId] = {
        available: true,
        timeIst: snap.timeIst,
        hhmm: snap.hhmm,
        bullish: bull,
        bearish: bear,
      };

      for (const st of [...bull, ...bear]) {
        const key = `${st.symbol}|${st.side}`;
        let entry = confluenceMap.get(key);
        if (!entry) {
          entry = {
            symbol: st.symbol,
            side: st.side,
            price: st.price,
            changePct: st.changePct,
            engines: {},
            count: 0,
            avgRank: 0,
          };
          confluenceMap.set(key, entry);
        }
        entry.engines[engineId] = {
          rank: st.rank,
          rankDelta: st.rankDelta,
          score: st.score,
        };
      }
    }

    const confluence = [];
    for (const entry of confluenceMap.values()) {
      const list = Object.values(entry.engines);
      if (list.length >= 2) {
        entry.count = list.length;
        entry.avgRank = round(list.reduce((s, e) => s + e.rank, 0) / list.length, 1);
        confluence.push(entry);
      }
    }
    confluence.sort((a, b) => b.count - a.count || a.avgRank - b.avgRank);

    return {
      date,
      hhmm: targetHhmm,
      topN: limit,
      engines: enginesOut,
      confluence,
    };
  }

  _computePdhlBreakouts(dailyLevelsBySymbol, marketBarsBySymbol) {
    const pdhlBySymbol = new Map();
    if (!dailyLevelsBySymbol || !marketBarsBySymbol) return pdhlBySymbol;
    for (const [sym, mBars] of marketBarsBySymbol.entries()) {
      const lvl = dailyLevelsBySymbol.get?.(sym);
      if (!lvl || !Array.isArray(mBars) || !mBars.length) continue;
      const lastBar = mBars[mBars.length - 1];
      const lastMinuteEnd = lastBar.time + 60000;
      const completed5m = aggregateBars(mBars, 5).filter((b) => b.time + 5 * 60000 <= lastMinuteEnd);
      let pdhBreakoutTs = null;
      let pdlBreakoutTs = null;
      for (const b of completed5m) {
        const closeTs = b.time + 5 * 60000;
        if (minuteOfDay(closeTs) > PDHL_CUTOFF_MINUTE) break;
        if (pdhBreakoutTs == null && lvl.pdh != null && b.close > lvl.pdh) {
          pdhBreakoutTs = closeTs;
        }
        if (pdlBreakoutTs == null && lvl.pdl != null && b.close < lvl.pdl) {
          pdlBreakoutTs = closeTs;
        }
        if (pdhBreakoutTs != null && pdlBreakoutTs != null) break;
      }
      pdhlBySymbol.set(sym, {
        pdh: lvl.pdh ?? null,
        pdl: lvl.pdl ?? null,
        pdhBreakoutTs,
        pdhBreakoutTimeIst: pdhBreakoutTs != null ? formatIstAmPm(pdhBreakoutTs) : null,
        pdlBreakoutTs,
        pdlBreakoutTimeIst: pdlBreakoutTs != null ? formatIstAmPm(pdlBreakoutTs) : null,
      });
    }
    return pdhlBySymbol;
  }

  _computeOrbBreakouts(marketBarsBySymbol) {
    const orbBySymbol = new Map();
    if (!marketBarsBySymbol) return orbBySymbol;
    for (const [sym, mBars] of marketBarsBySymbol.entries()) {
      if (!Array.isArray(mBars) || !mBars.length) continue;
      let orb30High = null;
      let orb30Low = null;
      let orb1hHigh = null;
      let orb1hLow = null;
      for (const b of mBars) {
        const mod = minuteOfDay(b.time);
        if (mod >= 555 && mod < 585) {
          if (orb30High == null || b.high > orb30High) orb30High = b.high;
          if (orb30Low == null || b.low < orb30Low) orb30Low = b.low;
        }
        if (mod >= 555 && mod < 615) {
          if (orb1hHigh == null || b.high > orb1hHigh) orb1hHigh = b.high;
          if (orb1hLow == null || b.low < orb1hLow) orb1hLow = b.low;
        }
      }
      const lastBar = mBars[mBars.length - 1];
      const lastMinuteEnd = lastBar.time + 60000;
      const completed5m = aggregateBars(mBars, 5).filter((b) => b.time + 5 * 60000 <= lastMinuteEnd);

      let orbBullTs = null;
      let orbBullTag = null;
      let orbBearTs = null;
      let orbBearTag = null;

      // Check completed 5m candle closes beyond 1st 30m (>= 09:50 close) or 1st 1h (>= 10:20 close) up to 1:00 PM IST
      for (const b of completed5m) {
        const closeTs = b.time + 5 * 60000;
        const closeMod = minuteOfDay(closeTs);
        if (closeMod <= 585) continue;
        if (closeMod > PDHL_CUTOFF_MINUTE) break;
        if (orbBullTs == null) {
          if (orb30High != null && b.close >= orb30High) {
            orbBullTs = closeTs;
            orbBullTag = "30m";
          } else if (closeMod > 615 && orb1hHigh != null && b.close >= orb1hHigh) {
            orbBullTs = closeTs;
            orbBullTag = "1h";
          }
        }
        if (orbBearTs == null) {
          if (orb30Low != null && b.close <= orb30Low) {
            orbBearTs = closeTs;
            orbBearTag = "30m";
          } else if (closeMod > 615 && orb1hLow != null && b.close <= orb1hLow) {
            orbBearTs = closeTs;
            orbBearTag = "1h";
          }
        }
        if (orbBullTs != null && orbBearTs != null) break;
      }

      orbBySymbol.set(sym, {
        orb30High,
        orb30Low,
        orb1hHigh,
        orb1hLow,
        orbBullTs,
        orbBullTimeIst: orbBullTs != null ? formatIstAmPm(orbBullTs) : null,
        orbBullTag,
        orbBearTs,
        orbBearTimeIst: orbBearTs != null ? formatIstAmPm(orbBearTs) : null,
        orbBearTag,
      });
    }
    return orbBySymbol;
  }

  getConfluenceTimeline({ date, topN = 10, stepMinutes = 5, minEngines = 4, onlyHits = false, marketBarsBySymbol = null, dailyLevelsBySymbol = null }) {
    const dateData = this.recorder.loadDate(date);
    const limit = Number(topN) > 0 ? Number(topN) : 10;
    const step = Number(stepMinutes) >= 1 ? Number(stepMinutes) : 5;
    const reqEngines = Math.max(1, Math.min(4, Number(minEngines) || 4));
    const snapPriceSeries = buildPriceSeries(dateData);

    // Precompute completed 5m PDH/PDL and 30m/1h ORB breakout times per symbol
    const pdhlBySymbol = this._computePdhlBreakouts(dailyLevelsBySymbol, marketBarsBySymbol);
    const orbBySymbol = this._computeOrbBreakouts(marketBarsBySymbol);
    const dailyEmaBySymbol = this._computeDailyEmas(dailyLevelsBySymbol, marketBarsBySymbol);
    const smcObBySymbol = this._computeSmcObBreakouts(dailyLevelsBySymbol, marketBarsBySymbol);

    // Index each engine's snapshots by hhmm
    const tsSet = new Map(); // hhmm -> { ts, hhmm, timeIst }
    const engineByHhmm = {};
    for (const engineId of ENGINES) {
      engineByHhmm[engineId] = new Map();
      for (const s of dateData[engineId] || []) {
        const mm = Number(String(s.hhmm || "00:00").split(":")[1]);
        if (step > 1 && mm % step !== 0) continue;
        engineByHhmm[engineId].set(s.hhmm, s);
        if (!tsSet.has(s.hhmm)) {
          tsSet.set(s.hhmm, { ts: s.ts, hhmm: s.hhmm, timeIst: s.timeIst });
        }
      }
    }

    const sortedTimes = [...tsSet.values()].sort((a, b) => a.ts - b.ts);
    const intervals = [];
    const seenBySide = { BULL: new Set(), BEAR: new Set() };

    for (const slot of sortedTimes) {
      const findSide = (side) => {
        const seen = seenBySide[side];
        const bySym = new Map();
        for (const engineId of ENGINES) {
          const snap = engineByHhmm[engineId].get(slot.hhmm);
          if (!snap) continue;
          const topList = (snap.stocks || [])
            .filter((x) => x.side === side && x.rank > 0 && x.rank <= limit);
          for (const st of topList) {
            if (seen.has(st.symbol)) continue;
            let entry = bySym.get(st.symbol);
            if (!entry) {
              entry = {
                symbol: st.symbol,
                price: st.price,
                changePct: st.changePct,
                ranks: {},
                count: 0,
                avgRank: 0,
              };
              bySym.set(st.symbol, entry);
            }
            entry.ranks[engineId] = st.rank;
          }
        }
        const matched = [];
        for (const entry of bySym.values()) {
          const vals = Object.values(entry.ranks);
          if (vals.length >= reqEngines) {
            entry.count = vals.length;
            entry.avgRank = round(vals.reduce((a, b) => a + b, 0) / vals.length, 1);
            // Compute chart-aligned signed MAX Move from signal bar close to subsequent peak high/low
            const mBars = marketBarsBySymbol?.get(entry.symbol);
            let maxMovePct = 0;
            let eodReturnPct = null;
            const dirMult = side === "BULL" ? 1 : -1;
            const entryPrice = entry.price;
            if (Array.isArray(mBars) && mBars.length) {
              const signalBar = mBars.find((b) => b.time >= slot.ts) || mBars[mBars.length - 1];
              const basePrice = signalBar?.close > 0 ? signalBar.close : entryPrice;
              const afterBars = signalBar ? mBars.filter((b) => b.time > signalBar.time) : [];
              if (afterBars.length && basePrice > 0) {
                let peakBar = afterBars[0];
                for (const b of afterBars) {
                  if (side === "BULL" ? (b.high ?? b.close) > (peakBar.high ?? peakBar.close) : (b.low ?? b.close) < (peakBar.low ?? peakBar.close)) {
                    peakBar = b;
                  }
                }
                const extreme = side === "BULL" ? (peakBar.high ?? peakBar.close) : (peakBar.low ?? peakBar.close);
                const movePct = ((extreme - basePrice) / basePrice) * 100;
                if ((side === "BULL" && movePct > 0) || (side === "BEAR" && movePct < 0)) {
                  maxMovePct = movePct;
                }
              }
              const lastB = mBars[mBars.length - 1];
              if (lastB && signalBar && lastB.time > signalBar.time && basePrice > 0 && lastB.close > 0) {
                eodReturnPct = round(((lastB.close - basePrice) / basePrice) * 100 * dirMult, 2);
              }
            } else {
              const sBars = snapPriceSeries.get(entry.symbol);
              if (Array.isArray(sBars) && sBars.length && entryPrice > 0) {
                for (const b of sBars) {
                  if (b.ts <= slot.ts) continue;
                  const move = ((b.price - entryPrice) / entryPrice) * 100;
                  if (side === "BULL" ? move > maxMovePct : move < maxMovePct) maxMovePct = move;
                }
                const lastB = sBars[sBars.length - 1];
                if (lastB && lastB.ts > slot.ts && lastB.price > 0) {
                  eodReturnPct = round(((lastB.price - entryPrice) / entryPrice) * 100 * dirMult, 2);
                }
              }
            }
            entry.maxMovePct = round(maxMovePct, 2);
            entry.eodReturnPct = eodReturnPct;
            const pdhl = pdhlBySymbol.get(entry.symbol);
            if (pdhl) {
              entry.pdh = pdhl.pdh;
              entry.pdl = pdhl.pdl;
              entry.pdhlBreakoutTs = side === "BULL" ? pdhl.pdhBreakoutTs : pdhl.pdlBreakoutTs;
              entry.pdhlBreakoutTimeIst = side === "BULL" ? pdhl.pdhBreakoutTimeIst : pdhl.pdlBreakoutTimeIst;
            }
            const orb = orbBySymbol.get(entry.symbol);
            if (orb) {
              entry.orbBreakoutTs = side === "BULL" ? orb.orbBullTs : orb.orbBearTs;
              entry.orbBreakoutTimeIst = side === "BULL" ? orb.orbBullTimeIst : orb.orbBearTimeIst;
              entry.orbBreakoutTag = side === "BULL" ? orb.orbBullTag : orb.orbBearTag;
            }
            seen.add(entry.symbol);
            matched.push(entry);
          }
        }
        matched.sort((a, b) => a.avgRank - b.avgRank || a.symbol.localeCompare(b.symbol));
        return matched;
      };

      const bullish = findSide("BULL");
      const bearish = findSide("BEAR");
      if (onlyHits && !bullish.length && !bearish.length) continue;
      intervals.push({
        ts: slot.ts,
        hhmm: slot.hhmm,
        timeIst: slot.timeIst,
        bullish,
        bearish,
      });
    }

    return {
      date,
      topN: limit,
      stepMinutes: step,
      minEngines: reqEngines,
      intervals,
    };
  }

  getStockTimeline({ date, symbol, engines = ENGINES, stepMinutes = 1 }) {
    const sym = String(symbol || "").trim().toUpperCase();
    const activeEngines = (Array.isArray(engines) ? engines : [engines]).filter((e) =>
      ENGINES.includes(e),
    );
    const dateData = this.recorder.loadDate(date);
    const step = Number(stepMinutes) > 1 ? Number(stepMinutes) : 1;

    // Collect union of timestamps
    const rowByTs = new Map();
    let minTs = Infinity;
    let maxTs = -Infinity;
    for (const engineId of activeEngines) {
      const raw = dateData[engineId] || [];
      const snaps = step > 1
        ? raw.filter((s) => Number(String(s.hhmm || "00:00").split(":")[1]) % step === 0)
        : raw;
      for (const snap of snaps) {
        if (snap.ts < minTs) minTs = snap.ts;
        if (snap.ts > maxTs) maxTs = snap.ts;
        const st = (snap.stocks || []).find((x) => x.symbol === sym);
        let row = rowByTs.get(snap.ts);
        if (!row) {
          row = {
            ts: snap.ts,
            hhmm: snap.hhmm,
            timeIst: snap.timeIst,
            available: true,
            price: st?.price ?? null,
            changePct: st?.changePct ?? null,
            engines: {},
          };
          rowByTs.set(snap.ts, row);
        }
        if (st) {
          if (row.price == null) row.price = st.price;
          if (row.changePct == null) row.changePct = st.changePct;
          row.engines[engineId] = {
            side: st.side,
            rank: st.rank,
            rankDelta: st.rankDelta,
            score: st.score,
            m: st.m || {},
          };
        }
      }
    }

    const timeline = [];
    if (Number.isFinite(minTs) && Number.isFinite(maxTs)) {
      const stepMs = step * 60000;
      for (let t = minTs; t <= maxTs; t += stepMs) {
        const existing = rowByTs.get(t);
        if (existing) {
          timeline.push(existing);
        } else {
          const d = new Date(t + 19800000);
          const h24 = d.getUTCHours();
          const mm = String(d.getUTCMinutes()).padStart(2, "0");
          const hhmm = `${String(h24).padStart(2, "0")}:${mm}`;
          const ap = h24 >= 12 ? "PM" : "AM";
          const h12 = String(h24 % 12 || 12).padStart(2, "0");
          timeline.push({
            ts: t,
            hhmm,
            timeIst: `${h12}:${mm} ${ap}`,
            available: false,
            price: null,
            changePct: null,
            engines: {},
          });
        }
      }
    }

    return {
      date,
      symbol: sym,
      engines: activeEngines,
      stepMinutes: step,
      timeline,
    };
  }

  getStockSummary({ date, symbol, slPct = 1.0, topN = 5, eodPrice = null, eodTimeIst = null }) {
    const sym = String(symbol || "").trim().toUpperCase();
    const sl = Math.max(0.1, Number(slPct) || 1.0);
    const rankLimit = Math.max(1, Math.min(25, Number(topN) || 5));
    const dateData = this.recorder.loadDate(date);

    // Build unified 1m price series for this symbol across all engines
    const priceByTs = new Map();
    for (const engineId of ENGINES) {
      for (const snap of dateData[engineId] || []) {
        const st = (snap.stocks || []).find((x) => x.symbol === sym);
        if (st?.price > 0 && !priceByTs.has(snap.ts)) {
          priceByTs.set(snap.ts, {
            ts: snap.ts,
            hhmm: snap.hhmm,
            timeIst: snap.timeIst,
            price: st.price,
            changePct: st.changePct,
          });
        }
      }
    }
    const series = [...priceByTs.values()].sort((a, b) => a.ts - b.ts);
    if (!series.length) {
      return { date, symbol: sym, available: false, entries: [] };
    }

    const firstBar = series[0];
    const lastSnapBar = series[series.length - 1];
    let highBar = firstBar;
    let lowBar = firstBar;
    for (const b of series) {
      if (b.price > highBar.price) highBar = b;
      if (b.price < lowBar.price) lowBar = b;
    }

    const hasMarketClose = eodPrice != null && Number(eodPrice) > 0;
    const finalPrice = hasMarketClose ? Number(eodPrice) : lastSnapBar.price;
    const finalTimeIst = hasMarketClose ? (eodTimeIst || "03:30 PM (Close)") : lastSnapBar.timeIst;
    const eodSource = hasMarketClose ? "market_close" : "last_snapshot";
    const pctFromFirst = (p) => (firstBar.price > 0 ? round(((p - firstBar.price) / firstBar.price) * 100, 2) : null);

    // Fallback 1m bars from snapshot prices if market close bars are unavailable
    const snapshotBars = series.map((b, idx) => {
      const prev = idx > 0 ? series[idx - 1].price : b.price;
      return {
        time: b.ts,
        open: prev,
        high: Math.max(prev, b.price),
        low: Math.min(prev, b.price),
        close: b.price,
        volume: 0,
      };
    });

    // Peak confluence in Top 10 across 4 engines
    const top10ByTsSide = new Map(); // `${ts}|${side}` -> count
    const entries = [];

    for (const engineId of ENGINES) {
      const snaps = dateData[engineId] || [];
      for (const side of ["BULL", "BEAR"]) {
        let firstSnap = null;
        let firstRow = null;
        let firstExitSnap = null;
        let bestRank = Infinity;
        let minutesInTop10 = 0;

        for (const snap of snaps) {
          const st = (snap.stocks || []).find((x) => x.symbol === sym && x.side === side);
          if (st && st.rank > 0 && st.rank <= rankLimit) {
            minutesInTop10++;
            if (st.rank < bestRank) bestRank = st.rank;
            if (!firstSnap) {
              firstSnap = snap;
              firstRow = st;
            }
            const ck = `${snap.ts}|${side}`;
            top10ByTsSide.set(ck, (top10ByTsSide.get(ck) || 0) + 1);
          } else if (firstSnap && !firstExitSnap) {
            firstExitSnap = snap;
          }
        }

        if (!firstSnap || !firstRow || !firstRow.price) continue;

        const dirMult = side === "BULL" ? 1 : -1;
        const entryPrice = firstRow.price;
        let mfe = 0;
        let mfePrice = entryPrice;
        let mfeTimeIst = firstSnap.timeIst;
        let mae = 0;
        let maePrice = entryPrice;
        let maeTimeIst = firstSnap.timeIst;
        let hitSl = false;
        let slTimeIst = null;
        let madeFavorableMove = false;
        let returnedToEntryAfterMove = false;

        for (const b of series) {
          if (b.ts <= firstSnap.ts) continue;
          const move = ((b.price - entryPrice) / entryPrice) * 100 * dirMult;
          if (move > mfe) {
            mfe = move;
            mfePrice = b.price;
            mfeTimeIst = b.timeIst;
          }
          if (move < mae) {
            mae = move;
            maePrice = b.price;
            maeTimeIst = b.timeIst;
          }
          if (!hitSl && move <= -sl) {
            hitSl = true;
            slTimeIst = b.timeIst;
          }
          if (move >= 0.5) madeFavorableMove = true;
          if (madeFavorableMove && move <= 0) returnedToEntryAfterMove = true;
        }

        const eodReturn = round(((finalPrice - entryPrice) / entryPrice) * 100 * dirMult, 2);
        if (madeFavorableMove && eodReturn <= 0) {
          returnedToEntryAfterMove = true;
        }
        const mfeRounded = round(mfe, 2);
        const maeRounded = round(mae, 2);
        const retainedPct = mfeRounded > 0
          ? Math.max(0, Math.min(100, Math.round((eodReturn / mfeRounded) * 100)))
          : null;

        entries.push({
          engine: engineId,
          side,
          firstTs: firstSnap.ts,
          firstTimeIst: firstSnap.timeIst,
          firstExitTs: firstExitSnap ? firstExitSnap.ts : null,
          firstExitTimeIst: firstExitSnap ? firstExitSnap.timeIst : null,
          entryRank: firstRow.rank,
          entryPrice: round(entryPrice, 2),
          entryChangePct: firstRow.changePct,
          bestRank,
          minutesInTop10,
          mfe: mfeRounded,
          mfePrice: round(mfePrice, 2),
          mfeTimeIst,
          mae: maeRounded,
          maePrice: round(maePrice, 2),
          maeTimeIst,
          hitSl,
          slTimeIst,
          reversedToEntry: returnedToEntryAfterMove,
          eodReturn,
          retainedPct,
        });
      }
    }

    entries.sort((a, b) => a.firstTs - b.firstTs || a.entryRank - b.entryRank);

    let peakConfluence = null;
    const confluence4Events = [];
    const confluenceProgression = { BULL: {}, BEAR: {} };
    const seenConfSide = new Set();
    const sortedConfKeys = [...top10ByTsSide.entries()].sort((a, b) => {
      const tsA = Number(a[0].split("|")[0]);
      const tsB = Number(b[0].split("|")[0]);
      return tsA - tsB;
    });
    for (const [k, count] of sortedConfKeys) {
      const [tsStr, side] = k.split("|");
      const tsNum = Number(tsStr);
      const bar = priceByTs.get(tsNum);
      const timeIst = bar?.timeIst || "—";
      if (side === "BULL" || side === "BEAR") {
        for (let level = 1; level <= Math.min(4, count); level++) {
          if (!confluenceProgression[side][level]) {
            confluenceProgression[side][level] = timeIst;
          }
        }
      }
      if (!peakConfluence || count > peakConfluence.count) {
        peakConfluence = { count, side, timeIst };
      }
      if (count >= 4 && !seenConfSide.has(side)) {
        seenConfSide.add(side);
        confluence4Events.push({
          time: tsNum,
          side,
          timeIst,
        });
      }
    }

    const earliest = entries[0] || null;
    let verdict = "Never Top 10";
    if (earliest) {
      if (earliest.hitSl && earliest.eodReturn <= 0) verdict = "SL Hit / Failed";
      else if (earliest.reversedToEntry) verdict = "Moved & Reversed";
      else if (earliest.eodReturn > 0) verdict = "Sustained Trend";
      else verdict = "Flat / Choppy";
    }

    return {
      date,
      symbol: sym,
      available: true,
      slPct: sl,
      overview: {
        firstPrice: round(firstBar.price, 2),
        firstTimeIst: firstBar.timeIst,
        highPrice: round(highBar.price, 2),
        highTimeIst: highBar.timeIst,
        highPctFromFirst: pctFromFirst(highBar.price),
        lowPrice: round(lowBar.price, 2),
        lowTimeIst: lowBar.timeIst,
        lowPctFromFirst: pctFromFirst(lowBar.price),
        eodPrice: round(finalPrice, 2),
        eodTimeIst: finalTimeIst,
        eodPctFromFirst: pctFromFirst(finalPrice),
        eodSource,
        earliestTop10: earliest
          ? { engine: earliest.engine, side: earliest.side, rank: earliest.entryRank, timeIst: earliest.firstTimeIst }
          : null,
        peakConfluence,
        confluenceProgression,
        verdict,
      },
      bars: snapshotBars,
      confluence4Events,
      entries,
    };
  }

  runBacktest({
    date,
    engine = "orderblock",
    topN = 5,
    side = "BOTH",
    stepMinutes = 5,
    minConfluence = 1,
    minJump = 5,
    surgeMaxRank = 20,
  }) {
    const dateData = this.recorder.loadDate(date);
    const rawSnaps = dateData[engine] || [];
    const step = Number(stepMinutes) > 1 ? Number(stepMinutes) : 1;
    const snaps = step > 1
      ? rawSnaps.filter((s) => Number(String(s.hhmm || "00:00").split(":")[1]) % step === 0)
      : rawSnaps;
    if (!snaps.length) {
      return {
        date,
        engine,
        signals: [],
        summary: { totalSignals: 0 },
        persistence: [],
        rapidMovers: [],
      };
    }

    const priceSeries = buildPriceSeries(dateData);
    const limit = Number(topN) > 0 ? Number(topN) : 5;
    const minConf = Math.max(1, Number(minConfluence) || 1);

    // Pre-index other engines' Top N by hhmm for confluence filter
    const topByEngineHhmm = new Map(); // `${hhmm}|${symbol}|${side}` -> count
    if (minConf > 1) {
      for (const eId of ENGINES) {
        for (const s of dateData[eId] || []) {
          const bulls = (s.stocks || []).filter((x) => x.side === "BULL").sort((a, b) => a.rank - b.rank).slice(0, limit);
          const bears = (s.stocks || []).filter((x) => x.side === "BEAR").sort((a, b) => a.rank - b.rank).slice(0, limit);
          for (const x of [...bulls, ...bears]) {
            const k = `${s.hhmm}|${x.symbol}|${x.side}`;
            topByEngineHhmm.set(k, (topByEngineHhmm.get(k) || 0) + 1);
          }
        }
      }
    }

    const signals = [];
    const persistenceMap = new Map(); // `${symbol}|${side}` -> { symbol, side, count, bestRank, firstTime, lastTime }
    const rapidMovers = [];

    const jumpThreshold = Math.max(1, Number(minJump) || 5);
    const maxRankThreshold = Number(surgeMaxRank) > 0 ? Number(surgeMaxRank) : 999;

    const calcForwardFrom = (symbol, entryTs, entryPrice, dirSide, mins) => {
      const series = priceSeries.get(symbol);
      if (!series || !series.length || !entryPrice || entryPrice <= 0) return null;
      const dirMult = dirSide === "BULL" ? 1 : -1;
      const targetTs = entryTs + mins * 60000;
      const bar = series.find((b) => b.ts >= targetTs);
      if (!bar) return null;
      return round(((bar.price - entryPrice) / entryPrice) * 100 * dirMult, 2);
    };

    const calcEndFrom = (symbol, entryTs, entryPrice, dirSide) => {
      const series = priceSeries.get(symbol);
      if (!series || !series.length || !entryPrice || entryPrice <= 0) return null;
      const dirMult = dirSide === "BULL" ? 1 : -1;
      const endBar = series[series.length - 1];
      if (!endBar || endBar.ts <= entryTs) return null;
      return round(((endBar.price - entryPrice) / entryPrice) * 100 * dirMult, 2);
    };

    // Use 1m snapshots for persistence & interval-by-interval rapid movers
    for (const s1m of dateData[engine] || []) {
      for (const st of s1m.stocks || []) {
        if (st.rank <= limit) {
          const pk = `${st.symbol}|${st.side}`;
          let p = persistenceMap.get(pk);
          if (!p) {
            p = {
              symbol: st.symbol,
              side: st.side,
              minutesInTopN: 0,
              bestRank: st.rank,
              firstTime: s1m.timeIst,
              lastTime: s1m.timeIst,
            };
            persistenceMap.set(pk, p);
          }
          p.minutesInTopN++;
          if (st.rank < p.bestRank) p.bestRank = st.rank;
          p.lastTime = s1m.timeIst;
        }
        if (
          (side === "BOTH" || st.side === side) &&
          typeof st.rankDelta === "number" &&
          st.rankDelta >= jumpThreshold &&
          st.rank <= maxRankThreshold
        ) {
          rapidMovers.push({
            ts: s1m.ts,
            timeIst: s1m.timeIst,
            hhmm: s1m.hhmm,
            symbol: st.symbol,
            side: st.side,
            prevRank: st.rank + st.rankDelta,
            rank: st.rank,
            jump: st.rankDelta,
            score: st.score,
            entryPrice: st.price,
            changePct: st.changePct,
            ret5m: calcForwardFrom(st.symbol, s1m.ts, st.price, st.side, 5),
            ret15m: calcForwardFrom(st.symbol, s1m.ts, st.price, st.side, 15),
            ret30m: calcForwardFrom(st.symbol, s1m.ts, st.price, st.side, 30),
            retEnd: calcEndFrom(st.symbol, s1m.ts, st.price, st.side),
          });
        }
      }
    }

    // Evaluate forward returns at each checkpoint (skip final snapshot since no forward bar exists)
    for (let i = 0; i < snaps.length - 1; i++) {
      const snap = snaps[i];
      const bullList = (snap.stocks || []).filter((x) => x.side === "BULL").sort((a, b) => a.rank - b.rank).slice(0, limit);
      const bearList = (snap.stocks || []).filter((x) => x.side === "BEAR").sort((a, b) => a.rank - b.rank).slice(0, limit);

      const picked =
        side === "BULL" ? bullList : side === "BEAR" ? bearList : [...bullList, ...bearList];

      for (const st of picked) {
        if (minConf > 1) {
          const confCount = topByEngineHhmm.get(`${snap.hhmm}|${st.symbol}|${st.side}`) || 0;
          if (confCount < minConf) continue;
        }
        const series = priceSeries.get(st.symbol);
        if (!series || !series.length || !st.price || st.price <= 0) continue;

        const dirMult = st.side === "BULL" ? 1 : -1;
        const entry = st.price;

        const calcForward = (mins) => {
          const targetTs = snap.ts + mins * 60000;
          const bar = series.find((b) => b.ts >= targetTs);
          if (!bar) return null;
          return round(((bar.price - entry) / entry) * 100 * dirMult, 2);
        };

        const endBar = series[series.length - 1];
        const retEnd = endBar && endBar.ts > snap.ts
          ? round(((endBar.price - entry) / entry) * 100 * dirMult, 2)
          : null;

        // 1-minute MFE / MAE from entry to session end
        let mfe = 0;
        let mae = 0;
        for (const b of series) {
          if (b.ts <= snap.ts) continue;
          const move = ((b.price - entry) / entry) * 100 * dirMult;
          if (move > mfe) mfe = move;
          if (move < mae) mae = move;
        }

        signals.push({
          timeIst: snap.timeIst,
          hhmm: snap.hhmm,
          symbol: st.symbol,
          side: st.side,
          rank: st.rank,
          score: st.score,
          entryPrice: entry,
          ret5m: calcForward(5),
          ret15m: calcForward(15),
          ret30m: calcForward(30),
          ret60m: calcForward(60),
          retEnd,
          mfe: round(mfe, 2),
          mae: round(mae, 2),
        });
      }
    }

    const avg = (arr) => {
      const valid = arr.filter((v) => v != null && Number.isFinite(v));
      if (!valid.length) return null;
      return round(valid.reduce((s, v) => s + v, 0) / valid.length, 2);
    };
    const winRate = (arr) => {
      const valid = arr.filter((v) => v != null && Number.isFinite(v));
      if (!valid.length) return null;
      return round((valid.filter((v) => v > 0).length / valid.length) * 100, 1);
    };

    const summary = {
      totalSignals: signals.length,
      winRate15m: winRate(signals.map((s) => s.ret15m)),
      winRate30m: winRate(signals.map((s) => s.ret30m)),
      winRateEnd: winRate(signals.map((s) => s.retEnd)),
      avg5m: avg(signals.map((s) => s.ret5m)),
      avg15m: avg(signals.map((s) => s.ret15m)),
      avg30m: avg(signals.map((s) => s.ret30m)),
      avg60m: avg(signals.map((s) => s.ret60m)),
      avgEnd: avg(signals.map((s) => s.retEnd)),
      avgMfe: avg(signals.map((s) => s.mfe)),
      avgMae: avg(signals.map((s) => s.mae)),
    };

    const persistence = [...persistenceMap.values()]
      .sort((a, b) => b.minutesInTopN - a.minutesInTopN || a.bestRank - b.bestRank)
      .slice(0, 25);

    rapidMovers.sort((a, b) => a.ts - b.ts || b.jump - a.jump);

    return {
      date,
      engine,
      topN: limit,
      side,
      stepMinutes: Number(stepMinutes) || 5,
      minConfluence: minConf,
      minJump: jumpThreshold,
      surgeMaxRank: maxRankThreshold,
      summary,
      signals: signals.slice(0, 250),
      persistence,
      rapidMovers: rapidMovers.slice(0, 200),
    };
  }

  _computeDailyEmas(dailyLevelsBySymbol, marketBarsBySymbol) {
    const out = new Map();
    const syms = new Set([
      ...(dailyLevelsBySymbol ? dailyLevelsBySymbol.keys() : []),
      ...(marketBarsBySymbol ? marketBarsBySymbol.keys() : []),
    ]);
    for (const sym of syms) {
      const lvl = dailyLevelsBySymbol?.get?.(sym);
      const bars = marketBarsBySymbol?.get?.(sym);
      const todayClose = Array.isArray(bars) && bars.length ? bars[bars.length - 1]?.close : null;
      const res = computeDailyEmaPair(lvl?.dailyCloses, todayClose, lvl?.pdc);
      if (res) out.set(sym, res);
    }
    return out;
  }

  _computeSmcObBreakouts(dailyLevelsBySymbol, marketBarsBySymbol, smcObTf = 10) {
    const tfMinutes = Math.max(1, Math.min(60, Number(smcObTf) || 10));
    const out = new Map();
    if (!marketBarsBySymbol) return out;
    for (const [sym, mBars] of marketBarsBySymbol.entries()) {
      if (!Array.isArray(mBars) || !mBars.length) continue;
      const lvl = dailyLevelsBySymbol?.get?.(sym);
      const hits = detectSmcObHits({
        bars1m: mBars,
        tfMinutes,
        pdh: lvl?.pdh ?? null,
        pdl: lvl?.pdl ?? null,
        pdc: lvl?.pdc ?? null,
        side: "both",
        includeAlerts: true,
      });
      const bullHits = hits.filter((h) => h.side === "BULL");
      const bearHits = hits.filter((h) => h.side === "BEAR");
      const confirmedBullHits = bullHits.filter((h) => h.confirmStatus === "confirmed");
      const confirmedBearHits = bearHits.filter((h) => h.confirmStatus === "confirmed");
      const firstBull = confirmedBullHits[0] || null;
      const clearedBull = confirmedBullHits.find((h) => h.cleared1Pct) || null;
      const firstBear = confirmedBearHits[0] || null;
      const clearedBear = confirmedBearHits.find((h) => h.cleared1Pct) || null;
      const toSummaryHit = (h) => ({
        ts: h.confirmTime ?? null,
        timeIst: h.confirmTime != null ? formatIstAmPm(h.confirmTime) : null,
        alertTs: h.alertCloseTime ?? null,
        alertTimeIst: h.alertCloseTime != null ? formatIstAmPm(h.alertCloseTime) : null,
        confirmTs: h.confirmTime ?? null,
        confirmTimeIst: h.confirmTime != null ? formatIstAmPm(h.confirmTime) : null,
        confirmStatus: h.confirmStatus || "confirmed",
        cleared1Pct: !!h.cleared1Pct,
        within1PctCandle: !!h.within1PctCandle,
        emaTouch: !!h.emaTouch,
        isAPlus: !!h.isAPlus,
        candlePct: h.candlePct ?? null,
        nextLevelDistPct: h.nextLevelDistPct ?? null,
        nextLevelLabel: h.nextLevelLabel ?? null,
      });
      out.set(sym, {
        bullTs: firstBull ? firstBull.closeTime : null,
        bullClearedTs: clearedBull ? clearedBull.closeTime : null,
        bullNextLevelPct: clearedBull?.nextLevelDistPct ?? firstBull?.nextLevelDistPct ?? null,
        bullNextLevelLabel: clearedBull?.nextLevelLabel ?? firstBull?.nextLevelLabel ?? null,
        bullHits: bullHits.map(toSummaryHit),
        bearTs: firstBear ? firstBear.closeTime : null,
        bearClearedTs: clearedBear ? clearedBear.closeTime : null,
        bearNextLevelPct: clearedBear?.nextLevelDistPct ?? firstBear?.nextLevelDistPct ?? null,
        bearNextLevelLabel: clearedBear?.nextLevelLabel ?? firstBear?.nextLevelLabel ?? null,
        bearHits: bearHits.map(toSummaryHit),
      });
    }
    return out;
  }

  getDayTopEntries({
    date,
    engine = "all",
    topN = 5,
    dailyLevelsBySymbol = null,
    marketBarsBySymbol = null,
    obTimesBySymbol = null,
    smcObBySymbol: precomputedSmcObBySymbol = null,
    smcObTf = 10,
  } = {}) {
    const dateData = this.recorder.loadDate(date);
    const engineList = engine === "all" ? ENGINES : [engine];
    const limit = Math.max(1, Math.min(25, Number(topN) || 5));
    const pdhlBySymbol = this._computePdhlBreakouts(dailyLevelsBySymbol, marketBarsBySymbol);
    const orbBySymbol = this._computeOrbBreakouts(marketBarsBySymbol);
    const dailyEmaBySymbol = this._computeDailyEmas(dailyLevelsBySymbol, marketBarsBySymbol);
    const smcObBySymbol =
      precomputedSmcObBySymbol ||
      this._computeSmcObBreakouts(dailyLevelsBySymbol, marketBarsBySymbol, smcObTf);

    // Precompute which engines had each (side, symbol) in Top-N for cross-engine badge context,
    // plus the combined minute timeline to know when a symbol exits all 4 engines.
    const crossTopMap = new Map();
    const allSnapsByMin = new Map();
    const anyEngineMinByKey = new Map();
    const earliestTsByKey = new Map();
    for (const engId of ENGINES) {
      for (const snap of dateData[engId] || []) {
        const minKey = Math.floor(snap.ts / 60000);
        if (!allSnapsByMin.has(minKey) || snap.ts < allSnapsByMin.get(minKey).ts) {
          allSnapsByMin.set(minKey, { ts: snap.ts, timeIst: snap.timeIst });
        }
        for (const st of snap.stocks || []) {
          if (!st?.symbol || !(st.rank > 0 && st.rank <= limit)) continue;
          const side = st.side === "BEAR" ? "BEAR" : "BULL";
          const key = `${side}|${st.symbol}`;
          let set = crossTopMap.get(key);
          if (!set) {
            set = new Set();
            crossTopMap.set(key, set);
          }
          set.add(engId);
          let minSet = anyEngineMinByKey.get(key);
          if (!minSet) {
            minSet = new Set();
            anyEngineMinByKey.set(key, minSet);
          }
          minSet.add(minKey);
          const prevTs = earliestTsByKey.get(key);
          if (prevTs == null || snap.ts < prevTs) earliestTsByKey.set(key, snap.ts);
        }
      }
    }
    const allSnapsTimeline = [...allSnapsByMin.entries()].sort((a, b) => a[0] - b[0]);
    const allExitByKey = new Map();
    for (const [key, firstTs] of earliestTsByKey.entries()) {
      const minSet = anyEngineMinByKey.get(key);
      const exitSnap = allSnapsTimeline.find(([, s]) => s.ts > firstTs && !minSet?.has(Math.floor(s.ts / 60000)))?.[1] || null;
      allExitByKey.set(key, exitSnap);
    }

    const byEngine = {};
    let totalMinutes = 0;

    for (const engId of engineList) {
      const snaps = [...(dateData[engId] || [])].sort((a, b) => a.ts - b.ts);
      if (snaps.length > totalMinutes) totalMinutes = snaps.length;
      const byKey = new Map();

      for (const snap of snaps) {
        for (const st of snap.stocks || []) {
          if (!st?.symbol || !(st.rank > 0 && st.rank <= limit)) continue;
          const side = st.side === "BEAR" ? "BEAR" : "BULL";
          const key = `${side}|${st.symbol}`;
          let item = byKey.get(key);
          if (!item) {
            const crossEngines = [...(crossTopMap.get(key) || [engId])];
            const pdhl = pdhlBySymbol.get(st.symbol);
            const orb = orbBySymbol.get(st.symbol);
            const obTimes = obTimesBySymbol?.get(st.symbol);
            const smcOb = smcObBySymbol.get(st.symbol);
            const smcObTs = side === "BULL" ? (smcOb?.bullTs ?? null) : (smcOb?.bearTs ?? null);
            const smcObClearedTs = side === "BULL" ? (smcOb?.bullClearedTs ?? null) : (smcOb?.bearClearedTs ?? null);
            const smcObNextLevelPct = side === "BULL" ? (smcOb?.bullNextLevelPct ?? null) : (smcOb?.bearNextLevelPct ?? null);
            const smcObNextLevelLabel = side === "BULL" ? (smcOb?.bullNextLevelLabel ?? null) : (smcOb?.bearNextLevelLabel ?? null);
            const smcObHits = side === "BULL" ? (smcOb?.bullHits || []) : (smcOb?.bearHits || []);
            const dailyEma = dailyEmaBySymbol.get(st.symbol);
            const dailyEmaBias = dailyEma?.bias ?? null;
            const dailyEmaAligned = dailyEmaBias ? dailyEmaBias === side : null;
            const rawObTs = side === "BULL" ? (obTimes?.bullObTs ?? null) : (obTimes?.bearObTs ?? null);
            const firstObTs = rawObTs != null && minuteOfDay(rawObTs) <= PDHL_CUTOFF_MINUTE ? rawObTs : null;
            const orbBreakoutTs = side === "BULL" ? (orb?.orbBullTs ?? null) : (orb?.orbBearTs ?? null);
            const orbBreakoutTimeIst = side === "BULL" ? (orb?.orbBullTimeIst ?? null) : (orb?.orbBearTimeIst ?? null);
            item = {
              symbol: st.symbol,
              side,
              engine: engId,
              firstTs: snap.ts,
              firstTimeIst: snap.timeIst,
              minuteSet: new Set([snap.ts]),
              entryRank: st.rank,
              bestRank: st.rank,
              entryPrice: st.price ?? null,
              entryChangePct: st.changePct ?? null,
              engineCount: crossEngines.length,
              enginesInTopN: crossEngines,
              pdh: pdhl?.pdh ?? null,
              pdl: pdhl?.pdl ?? null,
              pdhlBreakoutTs: side === "BULL" ? (pdhl?.pdhBreakoutTs ?? null) : (pdhl?.pdlBreakoutTs ?? null),
              pdhlBreakoutTimeIst: side === "BULL" ? (pdhl?.pdhBreakoutTimeIst ?? null) : (pdhl?.pdlBreakoutTimeIst ?? null),
              firstObTs,
              firstObTimeIst: firstObTs != null ? formatIstAmPm(firstObTs) : null,
              smcObTs,
              smcObTimeIst: smcObTs != null ? formatIstAmPm(smcObTs) : null,
              smcObClearedTs,
              smcObClearedTimeIst: smcObClearedTs != null ? formatIstAmPm(smcObClearedTs) : null,
              smcObNextLevelPct,
              smcObNextLevelLabel,
              smcObHits,
              orbBreakoutTs,
              orbBreakoutTimeIst,
              dailyEma9: dailyEma?.ema9 ?? null,
              dailyEma20: dailyEma?.ema20 ?? null,
              dailyEmaBias,
              dailyEmaAligned,
            };
            byKey.set(key, item);
          } else {
            item.minuteSet.add(snap.ts);
            if (snap.ts < item.firstTs) {
              item.firstTs = snap.ts;
              item.firstTimeIst = snap.timeIst;
              item.entryRank = st.rank;
              item.entryPrice = st.price ?? item.entryPrice;
              item.entryChangePct = st.changePct ?? item.entryChangePct;
            }
            if (st.rank < item.bestRank) item.bestRank = st.rank;
          }
        }
      }

      const entries = [...byKey.values()]
        .filter((item) => minuteOfDay(item.firstTs) <= PDHL_CUTOFF_MINUTE)
        .map(({ minuteSet, ...rest }) => {
          const firstExitSnap = snaps.find(
            (s) => s.ts > rest.firstTs && !minuteSet.has(s.ts),
          );
          const allFourTs =
            rest.firstTs != null &&
            rest.pdhlBreakoutTs != null &&
            rest.firstObTs != null &&
            rest.orbBreakoutTs != null
              ? Math.max(rest.firstTs, rest.pdhlBreakoutTs, rest.firstObTs, rest.orbBreakoutTs)
              : null;
          const allFourSmcTs =
            rest.firstTs != null &&
            rest.pdhlBreakoutTs != null &&
            rest.smcObTs != null &&
            rest.orbBreakoutTs != null
              ? Math.max(rest.firstTs, rest.pdhlBreakoutTs, rest.smcObTs, rest.orbBreakoutTs)
              : null;
          const allFourSmcClearedTs =
            rest.firstTs != null &&
            rest.pdhlBreakoutTs != null &&
            rest.smcObClearedTs != null &&
            rest.orbBreakoutTs != null
              ? Math.max(rest.firstTs, rest.pdhlBreakoutTs, rest.smcObClearedTs, rest.orbBreakoutTs)
              : null;
          const allExitSnap = allExitByKey.get(`${rest.side}|${rest.symbol}`) || null;
          return {
            ...rest,
            firstExitTs: firstExitSnap ? firstExitSnap.ts : null,
            firstExitTimeIst: firstExitSnap ? firstExitSnap.timeIst : null,
            allEnginesExitTs: allExitSnap ? allExitSnap.ts : null,
            allEnginesExitTimeIst: allExitSnap ? allExitSnap.timeIst : null,
            minutesInTopN: minuteSet.size,
            allFourTs,
            allFourTimeIst: allFourTs != null ? formatIstAmPm(allFourTs) : null,
            allFourSmcTs,
            allFourSmcTimeIst: allFourSmcTs != null ? formatIstAmPm(allFourSmcTs) : null,
            allFourSmcClearedTs,
            allFourSmcClearedTimeIst: allFourSmcClearedTs != null ? formatIstAmPm(allFourSmcClearedTs) : null,
          };
        })
        .sort(
          (a, b) => a.firstTs - b.firstTs || a.entryRank - b.entryRank || a.symbol.localeCompare(b.symbol),
        );

      byEngine[engId] = {
        engine: engId,
        totalMinutes: snaps.length,
        bullish: entries.filter((x) => x.side === "BULL"),
        bearish: entries.filter((x) => x.side === "BEAR"),
      };
    }

    const single = engineList.length === 1 ? byEngine[engineList[0]] : null;
    return {
      date,
      engine,
      topN: limit,
      totalMinutes,
      byEngine,
      bullish: single ? single.bullish : [],
      bearish: single ? single.bearish : [],
    };
  }

  getGainersLosers({
    date,
    targetSnap = null,
    dailyLevelsBySymbol = null,
    marketBarsBySymbol = null,
    obTimesBySymbol = null,
    smcObBySymbol: precomputedSmcObBySymbol = null,
    smcObTf = 10,
  } = {}) {
    const stocks = Array.isArray(targetSnap?.stocks) ? targetSnap.stocks : [];
    const pdhlBySymbol = this._computePdhlBreakouts(dailyLevelsBySymbol, marketBarsBySymbol);
    const orbBySymbol = this._computeOrbBreakouts(marketBarsBySymbol);
    const dailyEmaBySymbol = this._computeDailyEmas(dailyLevelsBySymbol, marketBarsBySymbol);
    const smcObBySymbol =
      precomputedSmcObBySymbol ||
      this._computeSmcObBreakouts(dailyLevelsBySymbol, marketBarsBySymbol, smcObTf);

    const rows = [];
    for (const s of stocks) {
      if (!s?.symbol) continue;
      const sym = s.symbol.toUpperCase();
      const bars = Array.isArray(s.bars) ? s.bars : [];
      const close = s.price > 0 ? s.price : bars.at(-1)?.close ?? null;
      const prevClose = s.previousClose > 0 ? s.previousClose : bars[0]?.open ?? null;
      if (!(close > 0) || !(prevClose > 0)) continue;

      const changePct = round(((close - prevClose) / prevClose) * 100, 2);
      const maxMovePct = computeIntradayMaxMovePct(bars, prevClose);
      const side = changePct >= 0 ? "BULL" : "BEAR";
      const pdhl = pdhlBySymbol.get(sym);
      const orb = orbBySymbol.get(sym);
      const obTimes = obTimesBySymbol?.get(sym);
      const smcOb = smcObBySymbol.get(sym);
      const dailyEma = dailyEmaBySymbol.get(sym);

      const pdhlBreakoutTs = side === "BULL" ? (pdhl?.pdhBreakoutTs ?? null) : (pdhl?.pdlBreakoutTs ?? null);
      const pdhlBreakoutTimeIst = side === "BULL" ? (pdhl?.pdhBreakoutTimeIst ?? null) : (pdhl?.pdlBreakoutTimeIst ?? null);
      const rawObTs = side === "BULL" ? (obTimes?.bullObTs ?? null) : (obTimes?.bearObTs ?? null);
      const firstObTs = rawObTs != null && minuteOfDay(rawObTs) <= PDHL_CUTOFF_MINUTE ? rawObTs : null;
      const smcObTs = side === "BULL" ? (smcOb?.bullTs ?? null) : (smcOb?.bearTs ?? null);
      const smcObClearedTs = side === "BULL" ? (smcOb?.bullClearedTs ?? null) : (smcOb?.bearClearedTs ?? null);
      const smcObNextLevelPct = side === "BULL" ? (smcOb?.bullNextLevelPct ?? null) : (smcOb?.bearNextLevelPct ?? null);
      const smcObNextLevelLabel = side === "BULL" ? (smcOb?.bullNextLevelLabel ?? null) : (smcOb?.bearNextLevelLabel ?? null);
      const smcObHits = side === "BULL" ? (smcOb?.bullHits || []) : (smcOb?.bearHits || []);
      const orbBreakoutTs = side === "BULL" ? (orb?.orbBullTs ?? null) : (orb?.orbBearTs ?? null);
      const orbBreakoutTimeIst = side === "BULL" ? (orb?.orbBullTimeIst ?? null) : (orb?.orbBearTimeIst ?? null);

      const allFourTs =
        pdhlBreakoutTs != null && firstObTs != null && orbBreakoutTs != null
          ? Math.max(pdhlBreakoutTs, firstObTs, orbBreakoutTs)
          : null;
      const allFourSmcTs =
        pdhlBreakoutTs != null && smcObTs != null && orbBreakoutTs != null
          ? Math.max(pdhlBreakoutTs, smcObTs, orbBreakoutTs)
          : null;
      const allFourSmcClearedTs =
        pdhlBreakoutTs != null && smcObClearedTs != null && orbBreakoutTs != null
          ? Math.max(pdhlBreakoutTs, smcObClearedTs, orbBreakoutTs)
          : null;
      const dailyEmaBias = dailyEma?.bias ?? null;

      rows.push({
        symbol: sym,
        sector: getSectorForSymbol(sym) || s.sector || "",
        side,
        close: round(close, 2),
        previousClose: round(prevClose, 2),
        changePct,
        maxMovePct,
        pdh: pdhl?.pdh ?? null,
        pdl: pdhl?.pdl ?? null,
        pdhlBreakoutTs,
        pdhlBreakoutTimeIst,
        firstObTs,
        firstObTimeIst: firstObTs != null ? formatIstAmPm(firstObTs) : null,
        smcObTs,
        smcObTimeIst: smcObTs != null ? formatIstAmPm(smcObTs) : null,
        smcObClearedTs,
        smcObClearedTimeIst: smcObClearedTs != null ? formatIstAmPm(smcObClearedTs) : null,
        smcObNextLevelPct,
        smcObNextLevelLabel,
        smcObHits,
        orbBreakoutTs,
        orbBreakoutTimeIst,
        allFourTs,
        allFourTimeIst: allFourTs != null ? formatIstAmPm(allFourTs) : null,
        allFourSmcTs,
        allFourSmcTimeIst: allFourSmcTs != null ? formatIstAmPm(allFourSmcTs) : null,
        allFourSmcClearedTs,
        allFourSmcClearedTimeIst: allFourSmcClearedTs != null ? formatIstAmPm(allFourSmcClearedTs) : null,
        dailyEma9: dailyEma?.ema9 ?? null,
        dailyEma20: dailyEma?.ema20 ?? null,
        dailyEmaBias,
        dailyEmaAligned: dailyEmaBias ? dailyEmaBias === side : null,
      });
    }

    const gainers = rows
      .filter((r) => r.changePct >= 0)
      .sort((a, b) => b.changePct - a.changePct || a.symbol.localeCompare(b.symbol));
    const losers = rows
      .filter((r) => r.changePct < 0)
      .sort((a, b) => a.changePct - b.changePct || a.symbol.localeCompare(b.symbol));

    return { date, total: rows.length, gainers, losers };
  }

  /**
   * Enrich Replay Board / Cross-Engine / RapidMover rows with intraday maxMovePct and universal filter signals.
   */
  enrichRowsWithSignals(
    rows,
    {
      cutoffMs = null,
      prevCloseBySymbol = null,
      dailyLevelsBySymbol = null,
      marketBarsBySymbol = null,
      obTimesBySymbol = null,
      smcObTf = 10,
      precomputedSignals = null,
    } = {},
  ) {
    if (!Array.isArray(rows) || !rows.length) return rows || [];
    const sig = precomputedSignals || {
      pdhlBySymbol: this._computePdhlBreakouts(dailyLevelsBySymbol, marketBarsBySymbol),
      orbBySymbol: this._computeOrbBreakouts(marketBarsBySymbol),
      dailyEmaBySymbol: this._computeDailyEmas(dailyLevelsBySymbol, marketBarsBySymbol),
      smcObBySymbol: this._computeSmcObBreakouts(dailyLevelsBySymbol, marketBarsBySymbol, smcObTf),
    };

    const atOrBefore = (ts) => ts != null && (cutoffMs == null || ts <= cutoffMs);

    return rows.map((r) => {
      const sym = String(r.symbol || "").toUpperCase();
      const side = r.side || ((r.changePct ?? 0) >= 0 ? "BULL" : "BEAR");
      const mBars = marketBarsBySymbol?.get(sym);
      const prevClose = prevCloseBySymbol?.get(sym) ?? r.previousClose ?? mBars?.[0]?.open ?? null;
      const maxMovePct = r.maxMovePct ?? computeIntradayMaxMovePct(mBars, prevClose, cutoffMs);

      const pdhl = sig.pdhlBySymbol?.get(sym);
      const orb = sig.orbBySymbol?.get(sym);
      const obTimes = obTimesBySymbol?.get(sym);
      const smcOb = sig.smcObBySymbol?.get(sym);
      const dailyEma = sig.dailyEmaBySymbol?.get(sym);

      const rawPdhlTs = side === "BULL" ? (pdhl?.pdhBreakoutTs ?? null) : (pdhl?.pdlBreakoutTs ?? null);
      const pdhlBreakoutTs = atOrBefore(rawPdhlTs) ? rawPdhlTs : null;
      const pdhlBreakoutTimeIst = pdhlBreakoutTs != null
        ? (side === "BULL" ? pdhl?.pdhBreakoutTimeIst : pdhl?.pdlBreakoutTimeIst)
        : null;

      const rawObTs = side === "BULL" ? (obTimes?.bullObTs ?? null) : (obTimes?.bearObTs ?? null);
      const firstObTs = rawObTs != null && minuteOfDay(rawObTs) <= PDHL_CUTOFF_MINUTE && atOrBefore(rawObTs) ? rawObTs : null;
      const rawSmcTs = side === "BULL" ? (smcOb?.bullTs ?? null) : (smcOb?.bearTs ?? null);
      const smcObTs = atOrBefore(rawSmcTs) ? rawSmcTs : null;
      const rawSmcClearedTs = side === "BULL" ? (smcOb?.bullClearedTs ?? null) : (smcOb?.bearClearedTs ?? null);
      const smcObClearedTs = atOrBefore(rawSmcClearedTs) ? rawSmcClearedTs : null;
      const smcObNextLevelPct =
        smcObClearedTs != null
          ? (side === "BULL" ? (smcOb?.bullNextLevelPct ?? null) : (smcOb?.bearNextLevelPct ?? null))
          : null;
      const smcObNextLevelLabel =
        smcObClearedTs != null
          ? (side === "BULL" ? (smcOb?.bullNextLevelLabel ?? null) : (smcOb?.bearNextLevelLabel ?? null))
          : null;
      const rawSmcHits = side === "BULL" ? (smcOb?.bullHits || []) : (smcOb?.bearHits || []);
      const smcObHits = rawSmcHits
        .filter((h) => atOrBefore(h.ts ?? h.alertTs))
        .map((h) =>
          cutoffMs != null && h.alertTs != null && h.alertTs <= cutoffMs && (h.ts == null || h.ts > cutoffMs)
            ? { ...h, ts: null, timeIst: null, confirmTs: null, confirmTimeIst: null, confirmStatus: "pending" }
            : h,
        );
      const rawOrbTs = side === "BULL" ? (orb?.orbBullTs ?? null) : (orb?.orbBearTs ?? null);
      const orbBreakoutTs = atOrBefore(rawOrbTs) ? rawOrbTs : null;
      const orbBreakoutTimeIst = orbBreakoutTs != null
        ? (side === "BULL" ? orb?.orbBullTimeIst : orb?.orbBearTimeIst)
        : null;

      const dailyEmaBias = dailyEma?.bias ?? null;
      const tr = evaluateTurnoverRule({ bars1m: mBars, direction: side, previousClose: prevClose });
      return {
        ...r,
        sector: r.sector || getSectorForSymbol(sym) || "",
        maxMovePct,
        turnoverPass: tr.status === "pass",
        turnoverWindow: tr.window || null,
        pdhlBreakoutTs: r.pdhlBreakoutTs ?? pdhlBreakoutTs,
        pdhlBreakoutTimeIst: r.pdhlBreakoutTimeIst ?? pdhlBreakoutTimeIst,
        firstObTs: r.firstObTs ?? firstObTs,
        firstObTimeIst: r.firstObTimeIst ?? (firstObTs != null ? formatIstAmPm(firstObTs) : null),
        smcObTs: r.smcObTs ?? smcObTs,
        smcObTimeIst: r.smcObTimeIst ?? (smcObTs != null ? formatIstAmPm(smcObTs) : null),
        smcObClearedTs: r.smcObClearedTs ?? smcObClearedTs,
        smcObClearedTimeIst: r.smcObClearedTimeIst ?? (smcObClearedTs != null ? formatIstAmPm(smcObClearedTs) : null),
        smcObNextLevelPct: r.smcObNextLevelPct ?? smcObNextLevelPct,
        smcObNextLevelLabel: r.smcObNextLevelLabel ?? smcObNextLevelLabel,
        smcObHits: r.smcObHits ?? smcObHits,
        orbBreakoutTs: r.orbBreakoutTs ?? orbBreakoutTs,
        orbBreakoutTimeIst: r.orbBreakoutTimeIst ?? orbBreakoutTimeIst,
        dailyEmaBias: r.dailyEmaBias ?? dailyEmaBias,
        dailyEmaAligned: r.dailyEmaAligned ?? (dailyEmaBias ? dailyEmaBias === side : null),
      };
    });
  }
}
