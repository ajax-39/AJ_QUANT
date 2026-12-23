import { sendJson } from "../http-response.mjs";
import {
  SnapshotRecorder,
  ENGINE_METRICS,
  ENGINES,
  saveReplayConfig,
} from "./snapshot-recorder.mjs";
import { SnapshotAnalyzer } from "./snapshot-analyzer.mjs";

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

async function loadReplaySessionSnapshot(market, date) {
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
    // Fall back to snapshot analyzer bars
  }
  return null;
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
        await sendJson(req, res, {
          dates: snapshotRecorder.listDates(),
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

      if (req.method === "GET" && p === "/api/replay/checkpoint") {
        const date = assertValidDate(url.searchParams.get("date"));
        const engine = url.searchParams.get("engine") || "all";
        const hhmm = url.searchParams.get("hhmm") || null;
        const index = url.searchParams.get("index");
        const stepMinutes = Number(url.searchParams.get("step") || 1);
        const topN = Number(url.searchParams.get("topN") || 10);
        const search = url.searchParams.get("search") || "";
        await sendJson(
          req,
          res,
          analyzer.getCheckpoint({ date, engine, hhmm, index, stepMinutes, topN, search }),
        );
        return true;
      }

      if (req.method === "GET" && p === "/api/replay/cross-engine") {
        const date = assertValidDate(url.searchParams.get("date"));
        const hhmm = url.searchParams.get("hhmm") || null;
        const topN = Number(url.searchParams.get("topN") || 5);
        await sendJson(req, res, analyzer.getCrossEngineMatrix({ date, hhmm, topN }));
        return true;
      }

      const loadDatePdhlContext = async (date) => {
        let marketBarsBySymbol = null;
        const snap = await loadReplaySessionSnapshot(market, date);
        if (snap && snap.sessionDate === date && Array.isArray(snap.stocks)) {
          marketBarsBySymbol = new Map();
          for (const s of snap.stocks) {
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
            const prevDates = (await market.historical.list()).filter((d) => d < date);
            if (prevDates.length) {
              const prevSnap = await market.historical.get(prevDates[0]);
              dailyLevelsBySymbol = new Map();
              for (const s of prevSnap?.stocks || []) {
                if (!s?.symbol || !Array.isArray(s.bars) || !s.bars.length) continue;
                const hi = Math.max(...s.bars.map((b) => b.high));
                const lo = Math.min(...s.bars.map((b) => b.low));
                dailyLevelsBySymbol.set(s.symbol.toUpperCase(), { pdh: hi, pdl: lo });
              }
            }
          }
        } catch {
          // Historical PDH/PDL optional
        }
        return { marketBarsBySymbol, dailyLevelsBySymbol, obTimesBySymbol };
      };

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
        let eodPrice = null;
        let eodTimeIst = null;
        let marketMatch = null;
        const targetSnap = await loadReplaySessionSnapshot(market, date);
        if (targetSnap && Array.isArray(targetSnap.stocks)) {
          marketMatch = targetSnap.stocks.find((s) => s.symbol === symbol) || null;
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
        const summary = analyzer.getStockSummary({ date, symbol, slPct, eodPrice, eodTimeIst });
        if (marketMatch?.bars?.length) {
          summary.bars = marketMatch.bars;
          if (marketMatch.previousClose != null) summary.previousClose = marketMatch.previousClose;
          if (marketMatch.direction) summary.direction = marketMatch.direction;
          try {
            const obEngine = engines?.get?.("orderblock");
            if (obEngine) {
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
          const mlEngine = engines?.get?.("market-lab");
          if (mlEngine) {
            const dailyMap = mlEngine.dailyCache?.get(date) || (await mlEngine._getDailyContext?.(date));
            const lvl = dailyMap?.get(symbol);
            if (lvl) {
              summary.pdh = lvl.pdh ?? null;
              summary.pdl = lvl.pdl ?? null;
            }
          }
        } catch {
          // Historical PDH/PDL optional
        }
        await sendJson(req, res, summary);
        return true;
      }

      if (req.method === "GET" && p === "/api/replay/day-top-entries") {
        const date = assertValidDate(url.searchParams.get("date"));
        const engine = url.searchParams.get("engine") || "all";
        const topN = Number(url.searchParams.get("topN") || 5);
        const { marketBarsBySymbol, dailyLevelsBySymbol, obTimesBySymbol } = await loadDatePdhlContext(date);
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
          }),
        );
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
