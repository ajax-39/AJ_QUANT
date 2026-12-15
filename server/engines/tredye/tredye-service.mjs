import { AggressorTracker } from "./core/aggressor.mjs";
import { scoreAndRankUniverse, trailingRangePct } from "./core/flow.mjs";
import { locateActionableOB } from "./core/orderblocks.mjs";
import {
  buildOrderBlockRealData,
  computeSetupScore,
  compareOrderBlockCandidates,
} from "./core/orderblock-ranking.mjs";
import { selectAnalysisWindow } from "../../../public/assets/analysis-options.js";

const VALID_SORTS = new Set(["SETUP_SCORE", "FLOW_SCORE", "MAX_GAINS"]);

function normalizeSort(sort) {
  const s = String(sort || "SETUP_SCORE").toUpperCase();
  if (s === "SETUP" || s === "SETUP_SCORE") return "SETUP_SCORE";
  if (s === "FLOW" || s === "FLOW_SCORE") return "FLOW_SCORE";
  if (s === "GAINS" || s === "MAX_GAINS") return "MAX_GAINS";
  return VALID_SORTS.has(s) ? s : "SETUP_SCORE";
}

function aggregate5mBars(bars1m = []) {
  if (!Array.isArray(bars1m) || !bars1m.length) return [];
  const buckets = new Map();
  for (const b of bars1m) {
    const t = Number(b.time ?? b.ts);
    if (!Number.isFinite(t) || t <= 0) continue;
    const bucketTime = Math.floor(t / 300000) * 300000;
    const o = Number(b.open ?? b.o);
    const h = Number(b.high ?? b.h);
    const l = Number(b.low ?? b.l);
    const c = Number(b.close ?? b.c);
    const v = Number(b.volume ?? b.v ?? 0);
    const existing = buckets.get(bucketTime);
    if (!existing) {
      buckets.set(bucketTime, { time: bucketTime, open: o, high: h, low: l, close: c, volume: v });
    } else {
      existing.high = Math.max(existing.high, h);
      existing.low = Math.min(existing.low, l);
      existing.close = c;
      existing.volume += v;
    }
  }
  return [...buckets.values()].sort((a, b) => a.time - b.time);
}

/**
 * Computes 24-bin Volume-at-Price (VAP) profile, POC, VAH, and VAL (70% Value Area).
 * Exact port of computeVapFromCandles from tredye-noti / AJAX_QUANT flow-service.js.
 */
export function computeVapFromCandles(candles = [], binCount = 24) {
  if (!Array.isArray(candles) || candles.length === 0) {
    return { poc: null, vah: null, val: null, lo: null, hi: null, bins: [] };
  }

  let lo = Infinity;
  let hi = -Infinity;
  for (const c of candles) {
    const cLow = Number(c.low ?? c.l);
    const cHigh = Number(c.high ?? c.h);
    if (Number.isFinite(cLow) && cLow < lo) lo = cLow;
    if (Number.isFinite(cHigh) && cHigh > hi) hi = cHigh;
  }
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || lo <= 0) {
    return { poc: null, vah: null, val: null, lo: null, hi: null, bins: [] };
  }
  if (hi === lo) {
    const mid = Number(lo.toFixed(2));
    return { poc: mid, vah: mid, val: mid, lo: mid, hi: mid, bins: [{ price: mid, vol: 1 }] };
  }

  const step = (hi - lo) / binCount;
  const vols = new Array(binCount).fill(0);

  for (const c of candles) {
    const cLow = Number(c.low ?? c.l);
    const cHigh = Number(c.high ?? c.h);
    const cVol = Math.max(0, Number(c.volume ?? c.v ?? 0)) || 1;
    const b0 = Math.max(0, Math.min(binCount - 1, Math.floor((cLow - lo) / step)));
    const b1 = Math.max(0, Math.min(binCount - 1, Math.floor((cHigh - lo) / step)));
    const span = b1 - b0 + 1;
    const perBin = cVol / span;
    for (let b = b0; b <= b1; b++) {
      vols[b] += perBin;
    }
  }

  let pocIdx = 0;
  let maxVol = -1;
  let totalVol = 0;
  for (let i = 0; i < binCount; i++) {
    totalVol += vols[i];
    if (vols[i] > maxVol) {
      maxVol = vols[i];
      pocIdx = i;
    }
  }

  const targetVol = totalVol * 0.7;
  let accVol = vols[pocIdx];
  let left = pocIdx;
  let right = pocIdx;
  while (accVol < targetVol && (left > 0 || right < binCount - 1)) {
    const nextLeftVol = left > 0 ? vols[left - 1] : -1;
    const nextRightVol = right < binCount - 1 ? vols[right + 1] : -1;
    if (nextRightVol >= nextLeftVol && right < binCount - 1) {
      right++;
      accVol += vols[right];
    } else if (left > 0) {
      left--;
      accVol += vols[left];
    } else {
      break;
    }
  }

  const binMid = (idx) => Number((lo + (idx + 0.5) * step).toFixed(2));
  const bins = vols.map((v, i) => ({
    price: binMid(i),
    vol: Math.round(v),
    isPoc: i === pocIdx,
    inVa: i >= left && i <= right,
  }));

  return {
    poc: binMid(pocIdx),
    val: Number((lo + left * step).toFixed(2)),
    vah: Number((lo + (right + 1) * step).toFixed(2)),
    lo: Number(lo.toFixed(2)),
    hi: Number(hi.toFixed(2)),
    bins,
  };
}

function computeOrderBookStats(tbq, tsq) {
  const total = Number(tbq || 0) + Number(tsq || 0);
  if (total <= 0) return { bookBuyPct: null, imb: null };
  const bookBuyPct = tbq > 0 && tsq > 0 ? Number(((tbq / total) * 100).toFixed(2)) : null;
  const imb = Number((((tbq - tsq) / total) * 100).toFixed(2));
  return { bookBuyPct, imb };
}

function computeSessionVwap(bars = [], fallbackAtp = 0) {
  if (Number.isFinite(fallbackAtp) && fallbackAtp > 0) return Number(fallbackAtp.toFixed(2));
  let cumPV = 0;
  let cumV = 0;
  for (const b of bars) {
    const vol = Math.max(0, Number(b.volume ?? b.v ?? 0));
    const tp = (Number(b.high ?? b.h) + Number(b.low ?? b.l) + Number(b.close ?? b.c)) / 3;
    if (vol > 0 && Number.isFinite(tp)) {
      cumPV += tp * vol;
      cumV += vol;
    }
  }
  return cumV > 0 ? Number((cumPV / cumV).toFixed(2)) : null;
}

/**
 * Tredye engine adapter wired to MarketHub (single data provider).
 * Zero extra Upstox REST or WebSocket calls.
 */
export class TredyeService {
  constructor({ market = null, minAggressorSamples = 20 } = {}) {
    this.id = "tredye";
    this.name = "Tredye";
    this.description = "5-signal order-flow confluence, aggressor Buy%, rupee CVD, POC & Setup Score";
    this.sortModes = [
      { id: "SETUP_SCORE", label: "Setup Score" },
      { id: "FLOW_SCORE", label: "Strongest Flow" },
      { id: "MAX_GAINS", label: "Max Gains" },
    ];
    this.defaultSort = "SETUP_SCORE";

    this.market = market;
    this.aggressor = new AggressorTracker({ minSamples: minAggressorSamples });
    this.liveStateBySymbol = new Map();
    this.cache = new Map();
  }

  onLiveTicks(updates = []) {
    if (!Array.isArray(updates) || !updates.length) return;
    for (const u of updates) {
      if (!u?.symbol || u.isIndex) continue;
      const sym = u.symbol.toUpperCase();
      const bid = Number(u.depth?.buy?.[0]?.price || 0) || null;
      const ask = Number(u.depth?.sell?.[0]?.price || 0) || null;
      this.aggressor.update(sym, {
        ltp: u.ltp,
        vtt: u.vtt,
        bid,
        ask,
        ts: u.tsMs,
      });
      const { bookBuyPct, imb } = computeOrderBookStats(u.tbq, u.tsq);
      this.liveStateBySymbol.set(sym, {
        atp: Number(u.atp || 0) || null,
        vtt: Number(u.vtt || 0) || 0,
        tbq: Number(u.tbq || 0) || 0,
        tsq: Number(u.tsq || 0) || 0,
        imb,
        bookBuyPct,
        depth: u.depth || null,
      });
    }
  }

  onSnapshot() {
    this.cache.clear();
  }

  /**
   * Feed recorded ticks (for Replay Lab) into an isolated TredyeService instance.
   */
  ingestReplayTick(tick) {
    if (!tick?.symbol) return;
    const sym = String(tick.symbol).toUpperCase();
    const bid = Number(tick.depth?.buy?.[0]?.price || 0) || null;
    const ask = Number(tick.depth?.sell?.[0]?.price || 0) || null;
    this.aggressor.update(sym, {
      ltp: tick.ltp,
      vtt: tick.vtt,
      bid,
      ask,
      ts: tick.ts_ms,
    });
    const { bookBuyPct, imb } = computeOrderBookStats(tick.tbq, tick.tsq);
    this.liveStateBySymbol.set(sym, {
      atp: Number(tick.atp || 0) || null,
      vtt: Number(tick.vtt || 0) || 0,
      tbq: Number(tick.tbq || 0) || 0,
      tsq: Number(tick.tsq || 0) || 0,
      imb,
      bookBuyPct,
      depth: tick.depth || null,
    });
  }

  async board(options = {}, snapshotArg = null) {
    const snapshot = snapshotArg || this.market?.snapshot?.();
    if (!snapshot || !Array.isArray(snapshot.stocks)) {
      return {
        kind: "board",
        engine: "tredye",
        sort: normalizeSort(options.sort),
        analyzed: false,
        stocks: [],
      };
    }

    const sort = normalizeSort(options.sort);
    const asOf = options.asOf ?? null;
    const cacheKey = `${snapshot.sessionDate}|${snapshot.revision}|${sort}|${asOf ?? "live"}`;
    if (this.cache.has(cacheKey)) {
      return this.cache.get(cacheKey);
    }

    const volPctBySymbol = {};
    const bars5mBySymbol = new Map();
    const vapBySymbol = new Map();
    const rawBySymbol = new Map();
    const tredyeStocks = [];

    for (const stock of snapshot.stocks) {
      const sym = String(stock.symbol || "").toUpperCase();
      if (!sym) continue;
      const bars1m = Array.isArray(stock.bars)
        ? asOf != null
          ? stock.bars.filter((b) => b.time <= asOf)
          : stock.bars
        : [];
      if (!bars1m.length) continue;

      const lastBar = bars1m[bars1m.length - 1];
      const ltp = Number(stock.price ?? lastBar.close ?? 0);
      const prev = Number(stock.previousClose ?? bars1m[0].open ?? ltp);
      const chgPct = prev > 0 ? Number((((ltp - prev) / prev) * 100).toFixed(2)) : Number(stock.change ?? 0);

      const bars5m = aggregate5mBars(bars1m);
      const vap = computeVapFromCandles(bars5m.length ? bars5m : bars1m, 24);
      const live = this.liveStateBySymbol.get(sym);
      const vwap = computeSessionVwap(bars1m, live?.atp ?? stock.atp ?? stock.vwap);

      const agg = this.aggressor.get(sym);
      const buyPct = agg?.reliable ? agg.buyPct : null;
      const buyPctSource = agg?.reliable ? "UPSTOX_AGGRESSOR" : null;
      const cvd = agg ? agg.delta : 0;
      const totalVol =
        live?.vtt ||
        Number(stock.volume || 0) ||
        bars1m.reduce((acc, b) => acc + Math.max(0, Number(b.volume || 0)), 0);

      const fallbackBook = computeOrderBookStats(stock.tbq, stock.tsq);
      const imb = live?.imb ?? fallbackBook.imb ?? null;
      const bookBuyPct = live?.bookBuyPct ?? fallbackBook.bookBuyPct ?? null;

      const candleTuples = (bars5m.length ? bars5m : bars1m).map((b) => [
        Math.floor(Number(b.time) / 1000),
        b.open,
        b.high,
        b.low,
        b.close,
        b.volume,
      ]);
      const volPct = trailingRangePct(candleTuples, 14);
      if (volPct !== null) volPctBySymbol[sym] = volPct;

      bars5mBySymbol.set(sym, bars5m.length ? bars5m : bars1m);
      vapBySymbol.set(sym, vap);
      rawBySymbol.set(sym, { stock, bars1m, bars5m, ltp, prev, chgPct, vwap, totalVol, agg, buyPct, buyPctSource, bookBuyPct, imb });

      tredyeStocks.push({
        symbol: sym,
        name: stock.name || sym,
        sector: stock.sector || "Other",
        ltp,
        prev,
        chg_pct: chgPct,
        vwap,
        poc: vap.poc,
        val: vap.val,
        vah: vap.vah,
        buy_pct: buyPct,
        buy_pct_src: buyPctSource,
        book_buy_pct: bookBuyPct,
        cvd,
        volume: totalVol,
        tv: totalVol * ltp,
        imb,
        depth: live?.depth || stock.depth || null,
      });
    }

    const flowResult = scoreAndRankUniverse(tredyeStocks, {
      volPctBySymbol,
      topN: 20,
    });

    const nowMs = asOf ?? Date.now();
    const enriched = tredyeStocks.map((ts) => {
      const flow = flowResult.bySymbol[ts.symbol];
      const raw = rawBySymbol.get(ts.symbol);
      const bars5m = bars5mBySymbol.get(ts.symbol) || [];
      const vap = vapBySymbol.get(ts.symbol);
      const obInfo = locateActionableOB(
        ts,
        {
          candles: bars5m,
          candle_min: 5,
          vwap: ts.vwap,
          poc: vap?.poc,
          vah: vap?.vah,
          val: vap?.val,
        },
        flow,
        { nowMs },
      );

      const isBull = flow.side !== "BEAR";
      const setupScoreBull = computeSetupScore({ ...ts, ...flow, ...obInfo, chgPct: ts.chg_pct }, true);
      const setupScoreBear = computeSetupScore({ ...ts, ...flow, ...obInfo, chgPct: ts.chg_pct }, false);
      const setupScore = isBull ? setupScoreBull : setupScoreBear;

      const inferredBuildup =
        (ts.chg_pct ?? 0) >= 0 && (ts.cvd ?? 0) >= 0
          ? "LONG BUILD-UP"
          : (ts.chg_pct ?? 0) >= 0
            ? "SHORT COVERING"
            : (ts.cvd ?? 0) < 0
              ? "SHORT BUILD-UP"
              : "LONG UNWINDING";

      const primaryOB = obInfo.primaryOB;
      const plan = obInfo.referencePlan;
      const rr =
        plan?.invalidation != null && plan?.target1 != null && primaryOB
          ? (() => {
              const entry = primaryOB.mid;
              const risk = Math.abs(entry - plan.invalidation);
              const reward = Math.abs(plan.target1 - entry);
              return risk > 0 ? Number((reward / risk).toFixed(1)) : null;
            })()
          : null;

      const lastCandleAt = raw.bars1m.at(-1)?.time ?? nowMs;
      const selection = selectAnalysisWindow(
        { ...raw.stock, bars: raw.bars1m, previousClose: raw.prev },
        "day",
        lastCandleAt,
      );

      const realData = buildOrderBlockRealData(bars5m, {
        isBull,
        ltp: ts.ltp,
        prevClose: ts.prev,
        quoteDate: snapshot.sessionDate,
      });

      const zone = primaryOB
        ? {
            low: primaryOB.bot,
            high: primaryOB.top,
            time: primaryOB.t * 1000,
            direction: primaryOB.bull ? "bullish" : "bearish",
          }
        : null;

      return {
        symbol: ts.symbol,
        name: ts.name,
        sector: ts.sector,
        price: ts.ltp,
        previousClose: ts.prev,
        change: ts.chg_pct,
        changeValue: Number((ts.ltp - ts.prev).toFixed(2)),
        high: raw.stock.high ?? Math.max(...raw.bars1m.map((b) => b.high)),
        low: raw.stock.low ?? Math.min(...raw.bars1m.map((b) => b.low)),
        volume: ts.volume,
        relativeVolume: raw.stock.relativeVolume ?? 1,
        vwap: ts.vwap,
        poc: vap?.poc ?? null,
        vah: vap?.vah ?? null,
        val: vap?.val ?? null,
        buyPct: ts.buy_pct,
        buyPctSource: ts.buy_pct_src,
        bookBuyPct: ts.book_buy_pct,
        cvd: ts.cvd,
        rupeeFlowCr: Number((flow.rupeeFlowCr || 0).toFixed(2)),
        imb: flow.imb,
        buildup: inferredBuildup,
        direction: flow.side === "BEAR" ? "bearish" : flow.side === "BULL" ? "bullish" : ts.chg_pct >= 0 ? "bullish" : "bearish",
        side: flow.side,
        agree: flow.agree,
        totalChecks: flow.n,
        checks: flow.checks,
        strengthScore: flow.strengthScore,
        setupScore,
        score: sort === "SETUP_SCORE" ? setupScore : flow.strengthScore,
        tag: flow.tag,
        chgRank: flow.chgRank,
        primaryOB,
        bestBullOB: obInfo.bestBullOB,
        bestBearOB: obInfo.bestBearOB,
        referencePlan: plan,
        zone,
        zoneLevel: primaryOB ? primaryOB.mid : null,
        stop: plan?.invalidation ?? realData?.sl ?? null,
        target1: plan?.target1 ?? realData?.t?.[0] ?? null,
        target2: plan?.target2 ?? realData?.t?.[1] ?? null,
        rr,
        atr: realData?.a ?? 0,
        zones: obInfo.allOBs.map((ob) => ({
          low: ob.bot,
          high: ob.top,
          time: ob.t * 1000,
          direction: ob.bull ? "bullish" : "bearish",
        })),
        bars: raw.bars1m,
        lastCandleAt,
        sessionDate: snapshot.sessionDate,
        flowReturn: ts.chg_pct,
        flow: selection.available
          ? {
              start: selection.start,
              baseline: selection.baseline,
              times: selection.bars.map((b) => b.time),
              closes: selection.bars.map((b) => b.close),
            }
          : null,
        analysis: {
          available: true,
          window: "day",
          start: selection.start ?? raw.bars1m[0]?.time,
          end: lastCandleAt + 60000,
        },
        rank: 0,
        leader: false,
        leaderRank: 0,
      };
    });

    const bullCandidates = enriched
      .filter((s) => s.side === "BULL")
      .sort((a, b) => compareOrderBlockCandidates({ ...a, chgPct: a.change }, { ...b, chgPct: b.change }, true, sort));
    const bearCandidates = enriched
      .filter((s) => s.side === "BEAR")
      .sort((a, b) => compareOrderBlockCandidates({ ...a, chgPct: a.change }, { ...b, chgPct: b.change }, false, sort));

    // Apply Tredye rank & Top 3 Hero selection (max 2 per sector)
    const assignSideRanks = (list) => {
      const sectorCounts = new Map();
      let leaderRank = 0;
      list.forEach((item, idx) => {
        item.rank = idx + 1;
        if (leaderRank < 3) {
          const count = sectorCounts.get(item.sector) || 0;
          if (count < 2) {
            leaderRank++;
            item.leader = true;
            item.leaderRank = leaderRank;
            sectorCounts.set(item.sector, count + 1);
          }
        }
      });
    };

    assignSideRanks(bullCandidates);
    assignSideRanks(bearCandidates);

    const cutoff = asOf ?? Math.max(0, ...enriched.map((s) => s.lastCandleAt || 0));
    const result = {
      kind: "board",
      engine: "tredye",
      sort,
      analyzed: true,
      provider: this.market?.provider?.descriptor || null,
      source: snapshot.source,
      revision: snapshot.revision,
      sessionDate: snapshot.sessionDate,
      status: snapshot.status,
      recording: snapshot.recording,
      analysis: {
        contentKey: `tredye-${sort}-${snapshot.revision}-${cutoff}`,
        window: "day",
        cutoff,
        available: enriched.length,
        total: snapshot.stocks.length,
      },
      sectors: flowResult.sectors,
      stocks: enriched,
    };

    this.cache.set(cacheKey, result);
    while (this.cache.size > 6) {
      this.cache.delete(this.cache.keys().next().value);
    }
    return result;
  }
}
