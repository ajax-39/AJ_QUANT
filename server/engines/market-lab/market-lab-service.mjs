import { read as smcRead, computeVwap } from "./core/smc.mjs";
import { selectAnalysisWindow } from "../../../public/assets/analysis-options.js";

const VALID_FILTERS = new Set(["ALL", "BOS", "FVG", "SWEPT"]);

function normalizeFilter(filter) {
  const f = String(filter || "ALL").toUpperCase();
  return VALID_FILTERS.has(f) ? f : "ALL";
}

function aggregate5m(bars1m = []) {
  if (!Array.isArray(bars1m) || !bars1m.length) return [];
  const buckets = new Map();
  for (const b of bars1m) {
    const tMs = Number(b.time ?? b.ts);
    if (!Number.isFinite(tMs) || tMs <= 0) continue;
    const bucketMs = Math.floor(tMs / 300000) * 300000;
    const o = Number(b.open ?? b.o);
    const h = Number(b.high ?? b.h);
    const l = Number(b.low ?? b.l);
    const c = Number(b.close ?? b.c);
    const v = Number(b.volume ?? b.v ?? 0);
    const existing = buckets.get(bucketMs);
    if (!existing) {
      buckets.set(bucketMs, { t: Math.floor(bucketMs / 1000), o, h, l, c, v });
    } else {
      existing.h = Math.max(existing.h, h);
      existing.l = Math.min(existing.l, l);
      existing.c = c;
      existing.v += v;
    }
  }
  return [...buckets.values()].sort((a, b) => a.t - b.t);
}

/**
 * Market Lab engine adapter wired to MarketHub (single data provider).
 * Exact port of market-lab-main/sm/feed.py + smc.py + structure.py.
 */
export class MarketLabService {
  constructor({ market = null } = {}) {
    this.id = "market-lab";
    this.name = "Market Lab";
    this.description =
      "Displacement (xADR) from open, BOS/CHoCH, FVGs, Order Blocks, PDH/PDL sweeps & regime";
    this.filterModes = [
      { id: "ALL", label: "All Stocks" },
      { id: "BOS", label: "BOS / CHoCH" },
      { id: "FVG", label: "Active FVG" },
      { id: "SWEPT", label: "PDH / PDL Swept" },
    ];
    this.defaultFilter = "ALL";

    this.market = market;
    this.dailyCache = new Map(); // sessionDate -> Map<symbol, { pdh, pdl, pdc, range, prior5m }>
    this.cache = new Map();
  }

  onSnapshot() {
    this.cache.clear();
  }

  async _getDailyContext(sessionDate) {
    if (this.dailyCache.has(sessionDate)) {
      return this.dailyCache.get(sessionDate);
    }
    const bySymbol = new Map();
    const historical = this.market?.historical;
    if (historical && typeof historical.list === "function") {
      try {
        const dates = (await historical.list())
          .filter((d) => d < sessionDate)
          .slice(0, 60)
          .reverse();
        const rangesBySym = new Map();
        const closesBySym = new Map();
        const lastDayBySym = new Map();
        const prior5mBySym = new Map();

        for (const d of dates) {
          try {
            const snap = await historical.get(d);
            for (const s of snap?.stocks || []) {
              if (!s?.symbol || !Array.isArray(s.bars) || !s.bars.length) continue;
              const sym = s.symbol.toUpperCase();
              const hi = Math.max(...s.bars.map((b) => b.high));
              const lo = Math.min(...s.bars.map((b) => b.low));
              const cl = s.bars[s.bars.length - 1].close;
              if (cl > 0) {
                const closes = closesBySym.get(sym) || [];
                closes.push(cl);
                closesBySym.set(sym, closes);
                if (dates.indexOf(d) >= dates.length - 20) {
                  const list = rangesBySym.get(sym) || [];
                  list.push(((hi - lo) / cl) * 100);
                  rangesBySym.set(sym, list);
                }
                lastDayBySym.set(sym, { pdh: hi, pdl: lo, pdc: cl });
              }
              if (dates.indexOf(d) >= dates.length - 5) {
                const b5 = aggregate5m(s.bars);
                if (b5.length) {
                  prior5mBySym.set(sym, (prior5mBySym.get(sym) || []).concat(b5));
                }
              }
            }
          } catch {
            // Skip unreadable historical session
          }
        }

        for (const [sym, ranges] of rangesBySym.entries()) {
          const avgRange = ranges.length
            ? ranges.reduce((a, b) => a + b, 0) / ranges.length
            : 2.0;
          const lastDay = lastDayBySym.get(sym) || {};
          bySymbol.set(sym, {
            pdh: lastDay.pdh ?? null,
            pdl: lastDay.pdl ?? null,
            pdc: lastDay.pdc ?? null,
            dailyCloses: closesBySym.get(sym) || [],
            range: Math.max(0.3, Number(avgRange.toFixed(2))),
            prior5m: prior5mBySym.get(sym) || [],
          });
        }
      } catch {
        // Historical store unavailable
      }
    }
    this.dailyCache.set(sessionDate, bySymbol);
    while (this.dailyCache.size > 365) {
      this.dailyCache.delete(this.dailyCache.keys().next().value);
    }
    return bySymbol;
  }

  async board(options = {}, snapshotArg = null) {
    const snapshot = snapshotArg || this.market?.snapshot?.();
    if (!snapshot || !Array.isArray(snapshot.stocks)) {
      return {
        kind: "board",
        engine: "market-lab",
        filter: normalizeFilter(options.filter),
        analyzed: false,
        stocks: [],
      };
    }

    const filter = normalizeFilter(options.filter);
    const asOf = options.asOf ?? null;
    const cacheKey = `${snapshot.sessionDate}|${snapshot.revision}|${filter}|${asOf ?? "live"}`;
    if (this.cache.has(cacheKey)) {
      return this.cache.get(cacheKey);
    }

    const dailyMap = await this._getDailyContext(snapshot.sessionDate);
    const nowMs = asOf ?? Date.now();
    const enriched = [];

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
      const openPx = Number(stock.open ?? bars1m[0].open ?? ltp);
      const prev = Number(stock.previousClose ?? openPx);
      const chgPct = prev > 0 ? Number((((ltp - prev) / prev) * 100).toFixed(2)) : 0;
      const fromOpen = openPx > 0 ? Number((((ltp / openPx) - 1) * 100).toFixed(2)) : chgPct;

      const daily = dailyMap.get(sym);
      const rangePct = daily?.range || 2.0;
      const disp = Number((fromOpen / rangePct).toFixed(2));

      const today5m = aggregate5m(bars1m);
      const all5m = daily?.prior5m?.length ? daily.prior5m.concat(today5m) : today5m;
      const smc = smcRead(all5m, 2, daily);

      const vwSeries = !smc ? computeVwap(today5m) : null;
      const fallbackVwap = vwSeries?.length ? Number((vwSeries[vwSeries.length - 1] ?? ltp).toFixed(2)) : ltp;
      const totVol = today5m.reduce((s, b) => s + (b.v || 0), 0);
      const upVol = today5m.filter((b) => b.c >= b.o).reduce((s, b) => s + (b.v || 0), 0);
      const buyersPct = smc?.buyers_pct ?? (totVol > 0 ? Math.round((upVol / totVol) * 100) : null);

      const ob0 = smc?.order_blocks?.[0] || null;
      const fvg0 = smc?.fvgs?.[0] || null;
      const zone = ob0
        ? {
            low: ob0.lo,
            high: ob0.hi,
            time: ob0.time * 1000,
            direction: ob0.dir > 0 ? "bullish" : "bearish",
          }
        : null;
      const zoneLevel = ob0 ? Number(((ob0.lo + ob0.hi) / 2).toFixed(2)) : null;

      const lastCandleAt = bars1m.at(-1)?.time ?? nowMs;
      const selection = selectAnalysisWindow(
        { ...stock, bars: bars1m, previousClose: prev },
        "day",
        lastCandleAt,
      );

      const side = fromOpen > 0 ? "bull" : "bear";
      const direction = side === "bull" ? "bullish" : "bearish";

      enriched.push({
        symbol: sym,
        name: stock.name || sym,
        sector: stock.sector || "Other",
        price: ltp,
        previousClose: prev,
        change: chgPct,
        changeValue: Number((ltp - prev).toFixed(2)),
        high: stock.high ?? Math.max(...bars1m.map((b) => b.high)),
        low: stock.low ?? Math.min(...bars1m.map((b) => b.low)),
        volume: totVol,
        relativeVolume: stock.relativeVolume ?? 1,
        vwap: smc?.vwap ?? fallbackVwap,
        atr: smc?.atr ?? 0,
        direction,
        side,
        fromOpen,
        disp,
        rangePct,
        score: Number(Math.abs(disp).toFixed(2)),
        buyersPct,
        structure: smc?.structure || { last: null, breaks_today: 0 },
        regime: smc?.regime || null,
        fvgCount: smc?.fvgs?.length || 0,
        fvgTop: fvg0,
        obTop: ob0,
        liquidity: smc?.liquidity || {},
        swept: smc?.liquidity?.swept || [],
        zone,
        zoneLevel,
        stop: zone ? (ob0.dir > 0 ? ob0.lo : ob0.hi) : null,
        target1: smc?.liquidity?.pdh && side === "bull" ? smc.liquidity.pdh : smc?.liquidity?.pdl && side === "bear" ? smc.liquidity.pdl : null,
        target2: null,
        rr: null,
        zones: (smc?.order_blocks || []).map((o) => ({
          low: o.lo,
          high: o.hi,
          time: o.time * 1000,
          direction: o.dir > 0 ? "bullish" : "bearish",
        })),
        bars: bars1m,
        lastCandleAt,
        sessionDate: snapshot.sessionDate,
        flowReturn: fromOpen,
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
          start: selection.start ?? bars1m[0]?.time,
          end: lastCandleAt + 60000,
        },
        rank: 0,
        leader: false,
        leaderRank: 0,
      });
    }

    const matchesFilter = (s) => {
      if (filter === "BOS") return (s.structure?.breaks_today || 0) > 0 || Boolean(s.structure?.last?.today);
      if (filter === "FVG") return (s.fvgCount || 0) > 0;
      if (filter === "SWEPT") return Array.isArray(s.swept) && s.swept.length > 0;
      return true;
    };

    const bullList = enriched
      .filter((s) => s.side === "bull" && matchesFilter(s))
      .sort((a, b) => b.disp - a.disp || b.fromOpen - a.fromOpen);

    const bearList = enriched
      .filter((s) => s.side === "bear" && matchesFilter(s))
      .sort((a, b) => a.disp - b.disp || a.fromOpen - b.fromOpen);

    const assignRanks = (list) => {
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

    assignRanks(bullList);
    assignRanks(bearList);

    const cutoff = asOf ?? Math.max(0, ...enriched.map((s) => s.lastCandleAt || 0));
    const result = {
      kind: "board",
      engine: "market-lab",
      filter,
      analyzed: true,
      provider: this.market?.provider?.descriptor || null,
      source: snapshot.source,
      revision: snapshot.revision,
      sessionDate: snapshot.sessionDate,
      status: snapshot.status,
      recording: snapshot.recording,
      analysis: {
        contentKey: `market-lab-${filter}-${snapshot.revision}-${cutoff}`,
        window: "day",
        cutoff,
        available: enriched.length,
        total: snapshot.stocks.length,
      },
      stocks: enriched,
    };

    this.cache.set(cacheKey, result);
    while (this.cache.size > 6) {
      this.cache.delete(this.cache.keys().next().value);
    }
    return result;
  }
}
