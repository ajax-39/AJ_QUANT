import { analyze, WORK_SESSIONS } from "./core/engine.mjs";
import { selectAnalysisWindow } from "../../../public/assets/analysis-options.js";

const VALID_FILTERS = new Set(["ALL", "IN_ZONE", "TRAPS", "HTF"]);

function normalizeFilter(filter) {
  const f = String(filter || "ALL").toUpperCase();
  return VALID_FILTERS.has(f) ? f : "ALL";
}

function aggregate5mForEngine(bars1m = [], oiValue = 0) {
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
    const oi = Number(b.oi ?? oiValue ?? 0);
    const existing = buckets.get(bucketMs);
    if (!existing) {
      buckets.set(bucketMs, {
        t: Math.floor(bucketMs / 1000),
        o,
        h,
        l,
        c,
        v,
        oi,
      });
    } else {
      existing.h = Math.max(existing.h, h);
      existing.l = Math.min(existing.l, l);
      existing.c = c;
      existing.v += v;
      if (oi > 0) existing.oi = oi;
    }
  }
  return [...buckets.values()].sort((a, b) => a.t - b.t);
}

/**
 * BlockRadar engine adapter wired to MarketHub (single data provider).
 * Stitches cached prior sessions from MarketService.historical (zero extra API calls)
 * so multi-day ADR%, PDH/PDL, RVol, and 15m/1h HTF OBs work from 09:15 AM onward.
 */
export class BlockRadarService {
  constructor({ market = null } = {}) {
    this.id = "blockradar";
    this.name = "BlockRadar";
    this.description =
      "Swing order blocks, liquidity pools/traps, 15m/1h HTF confluence, RVol & 0–100 score";
    this.filterModes = [
      { id: "ALL", label: "All Setups" },
      { id: "IN_ZONE", label: "In-Zone" },
      { id: "TRAPS", label: "Traps Only" },
      { id: "HTF", label: "HTF Aligned" },
    ];
    this.defaultFilter = "ALL";

    this.market = market;
    this.oiBySymbol = new Map(); // symbol -> { oi, oiBase }
    this.priorCache = new Map(); // sessionDate -> Map<symbol, 5mCandles[]>
    this.cache = new Map();
  }

  onLiveTicks(updates = []) {
    if (!Array.isArray(updates) || !updates.length) return;
    for (const u of updates) {
      if (!u?.symbol || u.isIndex) continue;
      const sym = u.symbol.toUpperCase();
      const oi = Number(u.oi || 0);
      if (oi > 0) {
        const cur = this.oiBySymbol.get(sym);
        if (!cur) {
          this.oiBySymbol.set(sym, { oi, oiBase: oi });
        } else {
          cur.oi = oi;
        }
      }
    }
  }

  onSnapshot() {
    this.cache.clear();
  }

  ingestReplayTick(tick) {
    if (!tick?.symbol) return;
    const sym = String(tick.symbol).toUpperCase();
    const oi = Number(tick.oi || 0);
    const oiBase = Number(tick.oi_base || 0);
    if (oi > 0 || oiBase > 0) {
      const cur = this.oiBySymbol.get(sym);
      this.oiBySymbol.set(sym, {
        oi: oi > 0 ? oi : cur?.oi || 0,
        oiBase: oiBase > 0 ? oiBase : cur?.oiBase || oi || 0,
      });
    }
  }

  async _getPriorCandles(sessionDate) {
    if (this.priorCache.has(sessionDate)) {
      return this.priorCache.get(sessionDate);
    }
    const bySymbol = new Map();
    const historical = this.market?.historical;
    if (historical && typeof historical.list === "function") {
      try {
        const dates = (await historical.list())
          .filter((d) => d < sessionDate)
          .slice(0, WORK_SESSIONS - 1)
          .reverse();
        for (const d of dates) {
          try {
            const snap = await historical.get(d);
            for (const s of snap?.stocks || []) {
              if (!s?.symbol || !Array.isArray(s.bars) || !s.bars.length) continue;
              const sym = s.symbol.toUpperCase();
              const bars5m = aggregate5mForEngine(s.bars);
              if (!bars5m.length) continue;
              const existing = bySymbol.get(sym) || [];
              bySymbol.set(sym, existing.concat(bars5m));
            }
          } catch {
            // Skip unreadable historical session
          }
        }
      } catch {
        // Historical store unavailable
      }
    }
    this.priorCache.set(sessionDate, bySymbol);
    while (this.priorCache.size > 3) {
      this.priorCache.delete(this.priorCache.keys().next().value);
    }
    return bySymbol;
  }

  async board(options = {}, snapshotArg = null) {
    const snapshot = snapshotArg || this.market?.snapshot?.();
    if (!snapshot || !Array.isArray(snapshot.stocks)) {
      return {
        kind: "board",
        engine: "blockradar",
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

    const priorBySymbol = await this._getPriorCandles(snapshot.sessionDate);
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
      const prev = Number(stock.previousClose ?? bars1m[0].open ?? ltp);
      const today5m = aggregate5mForEngine(bars1m, stock.oi || 0);
      const prior5m = priorBySymbol.get(sym) || [];
      const all5m = prior5m.length ? prior5m.concat(today5m) : today5m;

      const oiState = this.oiBySymbol.get(sym);
      const oi = oiState?.oi || Number(stock.oi || 0);
      const oiBase = oiState?.oiBase || Number(stock.oiBase || 0);

      const res = analyze({
        symbol: sym,
        name: stock.name || sym,
        sector: stock.sector || "Other",
        kind: "stock",
        candles: all5m,
        ltp,
        prev_close: prev,
        oi,
        oi_base: oiBase,
      });

      const lastCandleAt = bars1m.at(-1)?.time ?? nowMs;
      const selection = selectAnalysisWindow(
        { ...stock, bars: bars1m, previousClose: prev },
        "day",
        lastCandleAt,
      );

      if (!res) {
        const chg = prev > 0 ? Number((((ltp - prev) / prev) * 100).toFixed(2)) : 0;
        enriched.push({
          symbol: sym,
          name: stock.name || sym,
          sector: stock.sector || "Other",
          price: ltp,
          previousClose: prev,
          change: chg,
          changeValue: Number((ltp - prev).toFixed(2)),
          high: stock.high ?? Math.max(...bars1m.map((b) => b.high)),
          low: stock.low ?? Math.min(...bars1m.map((b) => b.low)),
          volume: bars1m.reduce((a, b) => a + (b.volume || 0), 0),
          relativeVolume: 1,
          vwap: ltp,
          atr: 0,
          direction: chg >= 0 ? "bullish" : "bearish",
          bias: "choppy",
          score: 0,
          efficiency: 0,
          rvol: 1,
          normMove: 0,
          adrPct: 0,
          trap: null,
          inZone: false,
          htfConfluence: [],
          zone: null,
          zoneLevel: null,
          stop: null,
          target1: null,
          target2: null,
          rr: null,
          zones: [],
          bars: bars1m,
          lastCandleAt,
          sessionDate: snapshot.sessionDate,
          flowReturn: chg,
          flow: selection.available
            ? {
                start: selection.start,
                baseline: selection.baseline,
                times: selection.bars.map((b) => b.time),
                closes: selection.bars.map((b) => b.close),
              }
            : null,
          analysis: {
            available: false,
            reason: "Needs at least 30 five-minute candles",
            window: "day",
            start: selection.start ?? bars1m[0]?.time,
            end: lastCandleAt + 60000,
          },
          rank: 0,
          leader: false,
          leaderRank: 0,
        });
        continue;
      }

      const z = res.zone;
      const zone = z
        ? {
            low: z.bottom,
            high: z.top,
            time: z.t * 1000,
            direction: z.kind === "bull" ? "bullish" : "bearish",
          }
        : null;
      const zoneLevel = z ? Number(((z.top + z.bottom) / 2).toFixed(2)) : null;
      const stop = res.stop_liquidity ?? (z ? (z.kind === "bull" ? Number((z.bottom - res.atr * 0.4).toFixed(2)) : Number((z.top + res.atr * 0.4).toFixed(2))) : null);
      const target1 = res.target_liquidity ?? (res.bias === "bullish" ? res.resistance : res.support);
      const rr =
        zoneLevel && stop && target1
          ? (() => {
              const risk = Math.abs(zoneLevel - stop);
              const reward = Math.abs(target1 - zoneLevel);
              return risk > 0 ? Number((reward / risk).toFixed(1)) : null;
            })()
          : null;

      const direction =
        res.bias === "bearish" ? "bearish" : res.bias === "bullish" ? "bullish" : res.change_pct >= 0 ? "bullish" : "bearish";

      enriched.push({
        symbol: sym,
        name: res.name,
        sector: res.sector,
        price: res.ltp,
        previousClose: res.prev_close,
        change: res.change_pct,
        changeValue: Number((res.ltp - res.prev_close).toFixed(2)),
        high: stock.high ?? Math.max(...bars1m.map((b) => b.high)),
        low: stock.low ?? Math.min(...bars1m.map((b) => b.low)),
        volume: bars1m.reduce((a, b) => a + (b.volume || 0), 0),
        relativeVolume: res.rvol,
        vwap: res.vwap,
        atr: res.atr,
        direction,
        bias: res.bias,
        choppy: res.bias === "choppy",
        score: res.score,
        raw: res.raw,
        normMove: res.norm_move,
        adrPct: res.adr_pct,
        efficiency: res.efficiency,
        rvol: res.rvol,
        structure: res.structure,
        oiInfo: res.oi,
        trap: res.trap,
        inZone: res.in_zone,
        htfConfluence: res.htf_confluence,
        mtf: res.mtf,
        support: res.support,
        resistance: res.resistance,
        stopLiquidity: res.stop_liquidity,
        targetLiquidity: res.target_liquidity,
        zoneStatus: z?.status || null,
        zoneDistPct: z?.distance_pct ?? null,
        zone,
        zoneLevel,
        stop,
        target1,
        target2: res.bias === "bullish" ? res.resistance : res.support,
        rr,
        zones: res.order_blocks.map((o) => ({
          low: o.bottom,
          high: o.top,
          time: o.t * 1000,
          direction: o.kind === "bull" ? "bullish" : "bearish",
        })),
        bars: bars1m,
        lastCandleAt,
        sessionDate: snapshot.sessionDate,
        flowReturn: res.change_pct,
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
      if (s.analysis?.available === false || s.bias === "choppy") return false;
      if (filter === "IN_ZONE") return Boolean(s.inZone);
      if (filter === "TRAPS") return Boolean(s.trap);
      if (filter === "HTF") return Array.isArray(s.htfConfluence) && s.htfConfluence.length > 0;
      return true;
    };

    const rankSide = (sideName) => {
      const list = enriched
        .filter((s) => s.bias === sideName && matchesFilter(s))
        .sort(
          (a, b) =>
            b.score - a.score ||
            Math.abs(b.normMove) - Math.abs(a.normMove) ||
            b.rvol - a.rvol ||
            Math.abs(b.change) - Math.abs(a.change),
        );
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

    rankSide("bullish");
    rankSide("bearish");

    const cutoff = asOf ?? Math.max(0, ...enriched.map((s) => s.lastCandleAt || 0));
    const result = {
      kind: "board",
      engine: "blockradar",
      filter,
      analyzed: true,
      provider: this.market?.provider?.descriptor || null,
      source: snapshot.source,
      revision: snapshot.revision,
      sessionDate: snapshot.sessionDate,
      status: snapshot.status,
      recording: snapshot.recording,
      analysis: {
        contentKey: `blockradar-${filter}-${snapshot.revision}-${cutoff}`,
        window: "day",
        cutoff,
        available: enriched.filter((s) => s.analysis?.available).length,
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
