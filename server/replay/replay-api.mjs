import { sendJson } from "../http-response.mjs";
import {
  SnapshotRecorder,
  ENGINE_METRICS,
  ENGINES,
  saveReplayConfig,
} from "./snapshot-recorder.mjs";
import { SnapshotAnalyzer, computeDailyEmaPair } from "./snapshot-analyzer.mjs";
import { getOrFetchSectorSession } from "../sector-chart-cache.mjs";
import {
  ensureStockSessionCached,
  ensureFullSessionCached,
  getFullSessionBackfillProgress,
  loadCachedSessionSnapshot,
} from "../chart-session-cache.mjs";
import { YahooProvider } from "../provider-contract.mjs";
import { fetchYahooChart, normalizeYahooStock } from "../yahoo.mjs";
import path from "node:path";

function readJsonBody(req, limit = 65536) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size > limit) {
        reject(Object.assign(new Error("Request body too large"), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      if (!chunks.length) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(Object.assign(new Error("Invalid JSON body"), { status: 400 }));
      }
    });
    req.on("error", reject);
  });
}

function assertValidDate(date) {
  const d = String(date || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) {
    throw Object.assign(new Error("Valid date (YYYY-MM-DD) is required."), { status: 400 });
  }
  return d;
}

/**
 * Isolated HTTP API handler for /api/replay/*
 * Powered by 1-minute 4-engine NDJSON snapshots (zero tick-by-tick overhead).
 */
export function createReplayApi({
  market,
  engines = null,
  snapshotRecorder = new SnapshotRecorder({ market, engines }),
} = {}) {
  const analyzer = new SnapshotAnalyzer(snapshotRecorder);
  const yahooFallbackProvider = new YahooProvider({
    fetchChart: fetchYahooChart,
    normalize: normalizeYahooStock,
  });

  return async (req, res, url) => {
    const p = url.pathname;
    if (!p.startsWith("/api/replay/")) return false;

    try {
      if (req.method === "GET" && p === "/api/replay/dates") {
        const sectorBySymbol = {};
        for (const def of market?.universe || []) {
          if (def?.[0] && def?.[2]) {
            sectorBySymbol[def[0]] = def[2];
          }
        }
        const cachedHistoricalDates = (await market?.historical?.list?.().catch(() => [])) || [];
        await sendJson(req, res, {
          dates: snapshotRecorder.listDates(),
          cachedHistoricalDates,
          config: snapshotRecorder.getConfig(),
          storage: snapshotRecorder.getStorageStats(),
          engines: ENGINES,
          metricsCatalog: ENGINE_METRICS,
          sectorBySymbol,
        });
        return true;
      }

      if (req.method === "GET" && p === "/api/replay/status") {
        await sendJson(req, res, snapshotRecorder.getStatus());
        return true;
      }

      if (req.method === "POST" && p === "/api/replay/config") {
        const body = await readJsonBody(req);
        const saved = saveReplayConfig(body, snapshotRecorder.configPath);
        await sendJson(req, res, { ok: true, config: saved });
        return true;
      }

      if (req.method === "POST" && p === "/api/replay/snapshot-now") {
        const result = await snapshotRecorder.captureAll({ ts: Date.now(), force: true });
        await sendJson(req, res, result);
        return true;
      }

      if (req.method === "GET" && p === "/api/replay/session") {
        const date = assertValidDate(url.searchParams.get("date"));
        await sendJson(req, res, analyzer.getSessionMeta(date));
        return true;
      }

      const resolveCacheBase = () =>
        market?.cacheDir || (snapshotRecorder?.dir ? path.dirname(snapshotRecorder.dir) : null);

      const dateContextCache = new Map();

      const loadDatePdhlContext = async (date) => {
        const liveSession = market?.snapshot?.()?.sessionDate;
        const cached = dateContextCache.get(date);
        const ttl = date === liveSession ? 15_000 : Infinity;
        if (cached && Date.now() - cached.fetchedAt < ttl) {
          return cached.value;
        }
        let marketBarsBySymbol = null;
        const prevCloseBySymbol = new Map();
        const snap = await loadCachedSessionSnapshot(market, date);
        if (snap && snap.sessionDate === date && Array.isArray(snap.stocks)) {
          marketBarsBySymbol = new Map();
          for (const s of snap.stocks) {
            if (s.previousClose > 0) prevCloseBySymbol.set(s.symbol, s.previousClose);
            if (Array.isArray(s.bars) && s.bars.length) {
              marketBarsBySymbol.set(s.symbol, s.bars);
            }
          }
        }
        let obTimesBySymbol = null;
        try {
          const obEngine = engines?.get?.("orderblock");
          if (obEngine && snap && Array.isArray(snap.stocks) && snap.stocks.length) {
            const obBoard = await obEngine.board({ window: "day" }, snap);
            obTimesBySymbol = new Map();
            for (const st of obBoard?.stocks || []) {
              if (!st?.symbol) continue;
              const allZones = [...(st.zones || []), ...(st.zone ? [st.zone] : [])];
              let bullObTs = null;
              let bearObTs = null;
              for (const z of allZones) {
                const confirmed = z.confirmedTime ?? (z.formedTime ?? z.time) + 300000;
                if (!Number.isFinite(confirmed)) continue;
                if (z.direction === "bullish" && (bullObTs == null || confirmed < bullObTs)) {
                  bullObTs = confirmed;
                } else if (z.direction === "bearish" && (bearObTs == null || confirmed < bearObTs)) {
                  bearObTs = confirmed;
                }
              }
              obTimesBySymbol.set(st.symbol, { bullObTs, bearObTs });
            }
          }
        } catch {
          // OrderBlock confirmation times optional
        }
        let dailyLevelsBySymbol = null;
        try {
          const mlEngine = engines?.get?.("market-lab");
          if (mlEngine) {
            dailyLevelsBySymbol =
              mlEngine.dailyCache?.get(date) || (await mlEngine._getDailyContext?.(date)) || null;
          }
          if ((!dailyLevelsBySymbol || !dailyLevelsBySymbol.size) && market?.historical) {
            const prevDates = (await market.historical.list())
              .filter((d) => d < date)
              .slice(0, 60)
              .reverse();
            if (prevDates.length) {
              dailyLevelsBySymbol = new Map();
              for (const d of prevDates) {
                const prevSnap = await market.historical.get(d);
                for (const s of prevSnap?.stocks || []) {
                  if (!s?.symbol || !Array.isArray(s.bars) || !s.bars.length) continue;
                  const sym = s.symbol.toUpperCase();
                  const hi = Math.max(...s.bars.map((b) => b.high));
                  const lo = Math.min(...s.bars.map((b) => b.low));
                  const cl = s.bars[s.bars.length - 1].close;
                  const cur = dailyLevelsBySymbol.get(sym) || { dailyCloses: [] };
                  if (cl > 0) cur.dailyCloses.push(cl);
                  cur.pdh = hi;
                  cur.pdl = lo;
                  if (cl > 0) cur.pdc = cl;
                  dailyLevelsBySymbol.set(sym, cur);
                }
              }
            }
          }
        } catch {
          // Historical PDH/PDL optional
        }
        const baseSignals = {
          pdhlBySymbol: analyzer._computePdhlBreakouts(dailyLevelsBySymbol, marketBarsBySymbol),
          orbBySymbol: analyzer._computeOrbBreakouts(marketBarsBySymbol),
          dailyEmaBySymbol: analyzer._computeDailyEmas(dailyLevelsBySymbol, marketBarsBySymbol),
        };
        const smcObByTfCache = new Map();
        const getSmcObBySymbol = (tf = 10) => {
          const tfMin = Math.max(1, Math.min(60, Number(tf) || 10));
          if (!smcObByTfCache.has(tfMin)) {
            smcObByTfCache.set(
              tfMin,
              analyzer._computeSmcObBreakouts(dailyLevelsBySymbol, marketBarsBySymbol, tfMin),
            );
          }
          return smcObByTfCache.get(tfMin);
        };
        const value = {
          marketBarsBySymbol,
          prevCloseBySymbol,
          dailyLevelsBySymbol,
          obTimesBySymbol,
          precomputedSignals: {
            ...baseSignals,
            smcObBySymbol: getSmcObBySymbol(10),
          },
          getSmcObBySymbol,
        };
        dateContextCache.set(date, { fetchedAt: Date.now(), value });
        return value;
      };

      if (req.method === "GET" && p === "/api/replay/checkpoint") {
        const date = assertValidDate(url.searchParams.get("date"));
        const engine = url.searchParams.get("engine") || "all";
        const hhmm = url.searchParams.get("hhmm") || null;
        const index = url.searchParams.get("index");
        const stepMinutes = Number(url.searchParams.get("step") || 1);
        const topN = Number(url.searchParams.get("topN") || 10);
        const search = url.searchParams.get("search") || "";
        const smcObTf = Math.max(1, Math.min(60, Number(url.searchParams.get("smcObTf") || 10) || 10));
        const [cpData, ctx] = await Promise.all([
          Promise.resolve(analyzer.getCheckpoint({ date, engine, hhmm, index, stepMinutes, topN, search })),
          loadDatePdhlContext(date),
        ]);
        if (cpData?.available) {
          const cutoffMs = cpData.checkpoint?.ts ?? null;
          const precomputedSignals = {
            ...ctx.precomputedSignals,
            smcObBySymbol: ctx.getSmcObBySymbol(smcObTf),
          };
          cpData.bullish = analyzer.enrichRowsWithSignals(cpData.bullish, { ...ctx, precomputedSignals, cutoffMs });
          cpData.bearish = analyzer.enrichRowsWithSignals(cpData.bearish, { ...ctx, precomputedSignals, cutoffMs });
        }
        await sendJson(req, res, cpData);
        return true;
      }

      if (req.method === "GET" && p === "/api/replay/cross-engine") {
        const date = assertValidDate(url.searchParams.get("date"));
        const hhmm = url.searchParams.get("hhmm") || null;
        const topN = Number(url.searchParams.get("topN") || 5);
        const smcObTf = Math.max(1, Math.min(60, Number(url.searchParams.get("smcObTf") || 10) || 10));
        const [crossData, ctx] = await Promise.all([
          Promise.resolve(analyzer.getCrossEngineMatrix({ date, hhmm, topN })),
          loadDatePdhlContext(date),
        ]);
        if (crossData?.confluence?.length) {
          const cutMs = crossData.hhmm ? Date.parse(`${date}T${crossData.hhmm}:00+05:30`) : null;
          const precomputedSignals = {
            ...ctx.precomputedSignals,
            smcObBySymbol: ctx.getSmcObBySymbol(smcObTf),
          };
          crossData.confluence = analyzer.enrichRowsWithSignals(crossData.confluence, {
            ...ctx,
            precomputedSignals,
            cutoffMs: Number.isFinite(cutMs) ? cutMs : null,
          });
        }
        await sendJson(req, res, crossData);
        return true;
      }

      if (req.method === "GET" && p === "/api/replay/cross-engine-confluence") {
        const date = assertValidDate(url.searchParams.get("date"));
        const topN = Number(url.searchParams.get("topN") || 10);
        const stepMinutes = Number(url.searchParams.get("step") || 1);
        const minEngines = Number(url.searchParams.get("minEngines") || 4);
        const onlyHits = url.searchParams.get("onlyHits") === "1";
        const { marketBarsBySymbol, dailyLevelsBySymbol } = await loadDatePdhlContext(date);
        await sendJson(
          req,
          res,
          analyzer.getConfluenceTimeline({
            date,
            topN,
            stepMinutes,
            minEngines,
            onlyHits,
            marketBarsBySymbol,
            dailyLevelsBySymbol,
          }),
        );
        return true;
      }

      if (req.method === "GET" && p === "/api/replay/timeline") {
        const date = assertValidDate(url.searchParams.get("date"));
        const symbol = url.searchParams.get("symbol") || "";
        if (!symbol) {
          throw Object.assign(new Error("Symbol is required."), { status: 400 });
        }
        const enginesParam = url.searchParams.get("engines");
        const selectedEngines = enginesParam
          ? enginesParam.split(",").map((s) => s.trim()).filter(Boolean)
          : ENGINES;
        const stepMinutes = Number(url.searchParams.get("step") || 1);
        await sendJson(
          req,
          res,
          analyzer.getStockTimeline({ date, symbol, engines: selectedEngines, stepMinutes }),
        );
        return true;
      }

      if (req.method === "GET" && p === "/api/replay/summary") {
        const date = assertValidDate(url.searchParams.get("date"));
        const symbol = String(url.searchParams.get("symbol") || "").trim().toUpperCase();
        if (!symbol) {
          throw Object.assign(new Error("Symbol is required."), { status: 400 });
        }
        const slPct = Number(url.searchParams.get("slPct") || 1.0);
        const topN = Number(url.searchParams.get("topN") || 5);
        let eodPrice = null;
        let eodTimeIst = null;
        const { stock: marketMatch, targetSnap, dailyLevels: fetchedDaily } =
          await ensureStockSessionCached({ date, symbol, market });
        if (marketMatch) {
          const lastBar = marketMatch?.bars?.at?.(-1);
          const matchPrice = marketMatch?.price > 0 ? marketMatch.price : lastBar?.close;
          if (matchPrice > 0) {
            eodPrice = matchPrice;
            const lastBarTs = marketMatch.lastCandleAt || lastBar?.time;
            if (lastBarTs) {
              const d = new Date(lastBarTs + 19800000);
              let h = d.getUTCHours();
              const m = String(d.getUTCMinutes()).padStart(2, "0");
              const ap = h >= 12 ? "PM" : "AM";
              h = h % 12 || 12;
              eodTimeIst = `${String(h).padStart(2, "0")}:${m} ${ap} (Close)`;
            }
          }
        }
        const summary = analyzer.getStockSummary({ date, symbol, slPct, topN, eodPrice, eodTimeIst });
        if (marketMatch?.bars?.length) {
          summary.available = true;
          summary.bars = marketMatch.bars;
          if (marketMatch.previousClose != null) summary.previousClose = marketMatch.previousClose;
          if (marketMatch.direction) summary.direction = marketMatch.direction;
          if (!summary.overview) {
            const mBars = marketMatch.bars;
            const firstPrice = mBars[0]?.open ?? mBars[0]?.close ?? null;
            const lastPrice = eodPrice ?? mBars.at(-1)?.close ?? firstPrice;
            const highPrice = Math.max(...mBars.map((b) => b.high ?? b.close));
            const lowPrice = Math.min(...mBars.map((b) => b.low ?? b.close));
            const eodPct =
              firstPrice > 0 && lastPrice > 0
                ? Number((((lastPrice - firstPrice) / firstPrice) * 100).toFixed(2))
                : 0;
            if (!summary.direction && firstPrice > 0 && lastPrice > 0) {
              const refPrev = summary.previousClose ?? firstPrice;
              summary.direction = lastPrice >= refPrev ? "bullish" : "bearish";
            }
            summary.overview = {
              firstPrice,
              lastPrice,
              highPrice,
              lowPrice,
              eodPrice: lastPrice,
              eodTimeIst: eodTimeIst || "03:30 PM (Close)",
              eodPctFromFirst: eodPct,
              eodSource: "market_close",
            };
          }
          try {
            const obEngine = engines?.get?.("orderblock");
            if (obEngine && targetSnap) {
              const obBoard = await obEngine.board({ window: "day" }, targetSnap);
              const obStock = (obBoard?.stocks || []).find((s) => s.symbol === symbol);
              if (obStock) {
                if (!summary.direction && obStock.direction) {
                  summary.direction = obStock.direction;
                }
                summary.orderblockStock = {
                  ...obStock,
                  bars: marketMatch.bars,
                  historyState: "full",
                };
              }
            }
          } catch {
            // Fall back to basic bars if OrderBlock analysis is unavailable
          }
        }
        try {
          let lvl = fetchedDaily || null;
          if (!lvl) {
            const mlEngine = engines?.get?.("market-lab");
            if (mlEngine) {
              const dailyMap = mlEngine.dailyCache?.get(date) || (await mlEngine._getDailyContext?.(date));
              lvl = dailyMap?.get(symbol) || null;
            }
          }
          if (!lvl) {
            const ctx = await loadDatePdhlContext(date);
            lvl = ctx?.dailyLevelsBySymbol?.get(symbol) || null;
          }
          if (lvl) {
            summary.pdh = lvl.pdh ?? marketMatch?.pdh ?? null;
            summary.pdl = lvl.pdl ?? marketMatch?.pdl ?? null;
            if (summary.previousClose == null && lvl.pdc != null) {
              summary.previousClose = lvl.pdc;
            }
          } else if (marketMatch) {
            summary.pdh = summary.pdh ?? marketMatch.pdh ?? null;
            summary.pdl = summary.pdl ?? marketMatch.pdl ?? null;
          }
          const todayClose = summary.bars?.at?.(-1)?.close ?? eodPrice ?? null;
          const dailyEma = computeDailyEmaPair(lvl?.dailyCloses, todayClose, summary.previousClose ?? lvl?.pdc);
          if (dailyEma) summary.dailyEma = dailyEma;
        } catch {
          // Historical PDH/PDL & Daily EMA optional
        }
        await sendJson(req, res, summary);
        return true;
      }

      if (req.method === "GET" && p === "/api/replay/day-top-entries") {
        const date = assertValidDate(url.searchParams.get("date"));
        const engine = url.searchParams.get("engine") || "all";
        const topN = Number(url.searchParams.get("topN") || 5);
        const smcObTf = Math.max(1, Math.min(60, Number(url.searchParams.get("smcObTf") || 10) || 10));
        const { marketBarsBySymbol, dailyLevelsBySymbol, obTimesBySymbol, getSmcObBySymbol } =
          await loadDatePdhlContext(date);
        await sendJson(
          req,
          res,
          analyzer.getDayTopEntries({
            date,
            engine,
            topN,
            dailyLevelsBySymbol,
            marketBarsBySymbol,
            obTimesBySymbol,
            smcObBySymbol: getSmcObBySymbol(smcObTf),
            smcObTf,
          }),
        );
        return true;
      }

      if (req.method === "GET" && p === "/api/replay/gainers-losers/status") {
        const date = assertValidDate(url.searchParams.get("date"));
        const snap = await loadCachedSessionSnapshot(market, date);
        const minThreshold = Math.min(50, Math.max(1, Math.floor((market?.universe?.length || 200) * 0.5)));
        const cached = Boolean(snap && Array.isArray(snap.stocks) && snap.stocks.length >= minThreshold);
        const progress = getFullSessionBackfillProgress(date);
        await sendJson(req, res, { date, cached, ...progress });
        return true;
      }

      if (req.method === "GET" && p === "/api/replay/gainers-losers") {
        const date = assertValidDate(url.searchParams.get("date"));
        const smcObTf = Math.max(1, Math.min(60, Number(url.searchParams.get("smcObTf") || 10) || 10));
        let targetSnap = await loadCachedSessionSnapshot(market, date);
        const minThreshold = Math.min(50, Math.max(1, Math.floor((market?.universe?.length || 200) * 0.5)));
        if (!targetSnap || !Array.isArray(targetSnap.stocks) || targetSnap.stocks.length < minThreshold) {
          const backfill = await ensureFullSessionCached({
            date,
            market,
            fallbackProvider: yahooFallbackProvider,
          });
          targetSnap = backfill.snapshot;
          dateContextCache.delete(date);
        }
        const { marketBarsBySymbol, dailyLevelsBySymbol, obTimesBySymbol, getSmcObBySymbol } =
          await loadDatePdhlContext(date);
        await sendJson(
          req,
          res,
          analyzer.getGainersLosers({
            date,
            targetSnap,
            dailyLevelsBySymbol,
            marketBarsBySymbol,
            obTimesBySymbol,
            smcObBySymbol: getSmcObBySymbol(smcObTf),
            smcObTf,
          }),
        );
        return true;
      }

      if (req.method === "GET" && p === "/api/replay/sector-chart") {
        const date = assertValidDate(url.searchParams.get("date"));
        const sector = String(url.searchParams.get("sector") || "").trim();
        const cacheBase = resolveCacheBase();
        const cached = await getOrFetchSectorSession({ date, sector, market, cacheBase });
        if (!cached) {
          throw Object.assign(new Error(`No Upstox sector index mapped for "${sector}".`), { status: 404 });
        }
        const bars = cached.bars || [];
        const firstPrice = bars[0]?.open ?? null;
        const lastPrice = bars.at(-1)?.close ?? null;
        const prevClose = cached.previousClose ?? firstPrice;
        const eodPct = firstPrice > 0 && lastPrice > 0 ? Number((((lastPrice - firstPrice) / firstPrice) * 100).toFixed(2)) : 0;
        const direction = prevClose > 0 && lastPrice > 0 ? (lastPrice >= prevClose ? "bullish" : "bearish") : "bullish";

        await sendJson(req, res, {
          date,
          symbol: cached.symbol,
          sector: cached.sector,
          name: cached.name,
          available: bars.length > 0,
          bars,
          pdh: cached.pdh ?? null,
          pdl: cached.pdl ?? null,
          previousClose: prevClose,
          direction,
          overview: { firstPrice, eodPctFromFirst: eodPct },
        });
        return true;
      }

      if (req.method === "POST" && p === "/api/replay/backtest") {
        const body = await readJsonBody(req);
        const date = assertValidDate(body.date);
        const result = analyzer.runBacktest({
          date,
          engine: body.engine || "orderblock",
          topN: body.topN ?? 5,
          side: body.side || "BOTH",
          stepMinutes: body.stepMinutes ?? 5,
          minConfluence: body.minConfluence ?? 1,
          minJump: body.minJump ?? 5,
          surgeMaxRank: body.surgeMaxRank ?? 20,
        });
        if (result?.rapidMovers?.length) {
          const ctx = await loadDatePdhlContext(date);
          result.rapidMovers = analyzer.enrichRowsWithSignals(result.rapidMovers, ctx);
        }
        await sendJson(req, res, result);
        return true;
      }

      throw Object.assign(new Error("Unknown replay API route"), { status: 404 });
    } catch (error) {
      res.writeHead(error.status || 400, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.end(req.method === "HEAD" ? undefined : JSON.stringify({ error: error.message }));
      return true;
    }
  };
}
