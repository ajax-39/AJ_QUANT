import { KotakVerification } from "./kotak-verification.mjs";
import { checkKotakConnection } from "./kotak-diagnostics.mjs";
import { InsightStore } from "./insight-store.mjs";
import { CredentialStore } from "./credential-store.mjs";
import { validateDerivativeSnapshot } from "../public/assets/derivatives.js";
import { BoardService } from "./board-service.mjs";
import { DerivativeStore } from "./derivative-store.mjs";
import { BenchmarkService } from "./benchmark-service.mjs";
import { ArtifactStore } from "./artifact-store.mjs";
import { LogoStore } from "./logo-store.mjs";
import {
  parseExchangeEod,
  csvFromZip,
  reconcileEod,
} from "./exchange-archive.mjs";
import { providerRegistry } from "./provider-registry.mjs";
import { YahooProvider } from "./provider-contract.mjs";
import { fetchYahooChart, normalizeYahooStock } from "./yahoo.mjs";
import { UpstoxAuth } from "./upstox-auth.mjs";
import { UpstoxInstrumentMapper } from "./upstox-instruments.mjs";
import { UpstoxProvider } from "./upstox.mjs";
import { UpstoxLiveFeed } from "./upstox-ws.mjs";
import { MarketHub } from "./market-hub.mjs";
import { EngineRegistry } from "./engines/engine-registry.mjs";
import { OrderBlockEngine } from "./engines/orderblock/orderblock-engine.mjs";
import { TredyeService } from "./engines/tredye/tredye-service.mjs";
import { BlockRadarService } from "./engines/blockradar/blockradar-service.mjs";
import { MarketLabService } from "./engines/market-lab/market-lab-service.mjs";
import { createReplayApi } from "./replay/replay-api.mjs";
import { SnapshotRecorder } from "./replay/snapshot-recorder.mjs";
import { SnapshotAnalyzer, computeDailyEmaPair } from "./replay/snapshot-analyzer.mjs";
import { EngineFilterScanner } from "./alerts/engine-filter-scanner.mjs";
import { computeObCreated } from "./alerts/ob-created.mjs";
import { ensureFullSessionCached, loadCachedSessionSnapshot } from "./chart-session-cache.mjs";
import { exchangeSession, latestTradingSession, activeCalendarSessionDate, istDate, minuteOfDay } from "../public/assets/exchange-calendar.js";
import { HomeConfluenceTracker } from "./replay/home-confluence-tracker.mjs";
import { SectorFlowService } from "./sector-flow-service.mjs";
import { sendJson, sendBytes } from "./http-response.mjs";
import path from "node:path";
const fail = (message, status = 400) =>
  Object.assign(Error(message), { status });
async function body(req, limit = 15 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0,
      parts = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size <= limit) parts.push(chunk);
      else parts = [];
    });
    req.once("end", () =>
      size > limit
        ? reject(fail("Upload exceeds the permitted size.", 413))
        : resolve(Buffer.concat(parts)),
    );
    req.once("error", reject);
  });
}
export function createUtilityApi(
  market,
  cacheDir,
  {
    hub: providedHub = null,
    upstoxAuth: providedUpstoxAuth = null,
    upstoxMapper: providedUpstoxMapper = null,
    upstoxProvider: providedUpstoxProvider = null,
    upstoxLiveFeed: providedUpstoxLiveFeed = null,
    authorizeWrite,
    authorizeUserWrite = authorizeWrite,
    onMarketAnalysis,
  } = {},
) {
  const insights = new InsightStore(
    path.join(cacheDir, "insights", market.providerId || "yahoo"),
  );
  const credentials = new CredentialStore(path.join(cacheDir, "credentials")),
    boards = new BoardService(market),
    derivatives = new DerivativeStore(path.join(cacheDir, "derivatives")),
    benchmark = new BenchmarkService(cacheDir),
    archives = new ArtifactStore(path.join(cacheDir, "exchange-eod")),
    logos = new LogoStore(path.join(cacheDir, "logos"));
  const kotak = new KotakVerification(credentials);
  const yahooProvider =
    market.providerId === "yahoo"
      ? market.provider
      : new YahooProvider({
          fetchChart: fetchYahooChart,
          normalize: normalizeYahooStock,
        });
  const upstoxAuth =
    providedUpstoxAuth ||
    new UpstoxAuth({
      credentialsDir: path.join(cacheDir, "credentials"),
    });
  const upstoxMapper =
    providedUpstoxMapper ||
    new UpstoxInstrumentMapper({
      cacheDir: path.join(cacheDir, "providers", "upstox"),
    });
  const upstoxProvider =
    providedUpstoxProvider ||
    new UpstoxProvider({
      auth: upstoxAuth,
      mapper: upstoxMapper,
    });
  const upstoxLiveFeed =
    providedUpstoxLiveFeed ||
    new UpstoxLiveFeed({
      auth: upstoxAuth,
      mapper: upstoxMapper,
    });
  const hub = (
    providedHub ||
    new MarketHub({
      market,
      benchmark,
      liveFeed:
        market.providerId === "upstox" ? upstoxLiveFeed : market.liveFeed,
    })
  )
    .setBenchmark(benchmark)
    .bind();
  const engines = new EngineRegistry()
    .register(new OrderBlockEngine({ boardService: boards }))
    .register(new TredyeService({ market }))
    .register(new BlockRadarService({ market }))
    .register(new MarketLabService({ market }))
    .bindHub(hub);
  const snapshotRecorder = new SnapshotRecorder({ market, engines }).startScheduler();
  const alertScanner = new EngineFilterScanner({ market, engines }).startScheduler();
  const homeTracker = new HomeConfluenceTracker({ snapshotRecorder });
  const homeAnalyzer = new SnapshotAnalyzer(snapshotRecorder);
  const replayApi = createReplayApi({ market, engines, snapshotRecorder });
  const sectorFlow = new SectorFlowService({ market, snapshotRecorder });
  if (market.providerId === "upstox") {
    benchmark.setProvider(upstoxProvider);
    market.liveFeed = upstoxLiveFeed;
    hub.startLiveFeed().catch(() => {});
  }
  process.once("SIGINT", () => {
    snapshotRecorder.stopScheduler();
    alertScanner.stopScheduler();
  });
  process.once("SIGTERM", () => {
    snapshotRecorder.stopScheduler();
    alertScanner.stopScheduler();
  });
  hub.onSnapshotPersist(async (snapshot) => {
    const result = await boards.analyze(snapshot),
      rankings = result.rows.map((s) => [
        s.symbol,
        s.rank,
        s.score,
        s.direction === "bullish" ? 1 : -1,
        s.pick,
      ]);
    const work = await Promise.allSettled([
      insights.observe(result.rows, result.contentKey),
      Promise.resolve().then(() =>
        onMarketAnalysis?.(result.rows, snapshot.status),
      ),
      market.recorder?.record(snapshot, rankings, result.cutoff),
    ]);
    market.featureErrors = Object.fromEntries(
      work.flatMap((item, index) =>
        item.status === "rejected"
          ? [
              [
                ["changes", "alerts", "recording"][index],
                item.reason?.message || "Unavailable",
              ],
            ]
          : [],
      ),
    );
  });
  const options = (url) => {
    const q = url.searchParams,
      result = { window: q.get("window") || "day" };
    if (q.has("asOf")) result.asOf = Number(q.get("asOf"));
    return result;
  };
  const enrich = async (board) => {
    await derivatives.ready;
    return {
      ...board,
      analysis: {
        ...board.analysis,
        contentKey: board.analysis.contentKey + "|oi:" + derivatives.revision,
      },
      derivatives: derivatives.status(),
      stocks: board.stocks.map((stock) => ({
        ...stock,
        boardToken: board.token,
        derivatives: stock.analysis.available
          ? derivatives.view(stock.symbol, {
              start: stock.analysis.start,
              end: stock.analysis.end,
            })
          : {
              futures: { available: false, reason: stock.analysis.reason },
              accumulation: {
                available: false,
                reason: "Analysis window unavailable",
              },
              optionChains: [],
            },
      })),
    };
  };
  return async (req, res, url) => {
    const p = url.pathname,
      q = url.searchParams;
    if (
      p === "/api/market/status" ||
      p === "/api/market/overview" ||
      p === "/api/market/refresh" ||
      p === "/api/market/snapshot" ||
      p === "/api/market/daily" ||
      p === "/api/market/range-symbols"
    )
      return false;
    if (
      !p.startsWith("/api/market/") &&
      !p.startsWith("/api/engines") &&
      !p.startsWith("/api/sector-flow") &&
      !p.startsWith("/api/alerts/") &&
      !p.startsWith("/api/replay/") &&
      !p.startsWith("/api/sessions") &&
      !p.startsWith("/api/derivatives/") &&
      !p.startsWith("/api/archives/") &&
      !p.startsWith("/api/logos/") &&
      p !== "/api/providers" &&
      !p.startsWith("/api/providers/")
    )
      return false;
    try {
      if (!["GET", "HEAD", "POST"].includes(req.method))
        throw fail("Method not allowed", 405);
      if (await replayApi(req, res, url)) return true;
      const verification = p.startsWith("/api/providers/kotak-neo/verify/");
      let authorized;
      const userRoutes = [
        "/api/providers/active",
        "/api/providers/upstox/credentials",
        "/api/providers/upstox/check",
      ];
      const write =
        verification ||
        userRoutes.includes(p) ||
        [
          "/api/derivatives/import",
          "/api/archives/import",
          "/api/logos/import",
          "/api/providers/kotak-neo/credentials",
          "/api/providers/kotak-neo/check",
        ].includes(p);
      if (req.method === "POST") {
        if (!write) throw fail("Method not allowed", 405);
        const gate = userRoutes.includes(p)
          ? authorizeUserWrite
          : authorizeWrite;
        if (gate) authorized = await gate(req);
        else {
          const origin = req.headers.origin;
          if (
            origin &&
            ![
              "http://localhost:" + url.port,
              "http://127.0.0.1:" + url.port,
            ].includes(origin)
          )
            throw fail("Use this application origin to import data.", 403);
        }
      } else if (
        write &&
        ![
          "/api/providers/kotak-neo/credentials",
          "/api/providers/upstox/credentials",
        ].includes(p)
      )
        throw fail(
          verification ? "Use POST for verification" : "Use POST for imports",
          405,
        );
      if (verification) {
        if (!authorized?.user?.id)
          throw fail("Administrator access required", 403);
        const action = p.slice("/api/providers/kotak-neo/verify/".length);
        if (
          !["status", "login", "validate", "probe", "disconnect"].includes(
            action,
          )
        )
          throw fail("Unknown verification action", 404);
        if (!String(req.headers["content-type"]).startsWith("application/json"))
          throw fail("Use JSON for verification", 415);
        let input;
        try {
          input = JSON.parse((await body(req, 8192)).toString("utf8"));
        } catch {
          throw fail("Invalid JSON");
        }
        if (!input || typeof input !== "object" || Array.isArray(input))
          throw fail("Send a JSON object");
        await sendJson(
          req,
          res,
          await kotak.run(authorized.user.id, action, input),
        );
        return true;
      }
      await market.ready;
      if (p === "/api/providers/kotak-neo/check") {
        if (req.method !== "POST")
          throw fail("Use POST to check the connection", 405);
        await sendJson(
          req,
          res,
          await checkKotakConnection(credentials, {
            verification: authorized?.user?.id
              ? await kotak.run(authorized.user.id, "status")
              : undefined,
          }),
        );
        return true;
      }
      if (p === "/api/providers/kotak-neo/credentials") {
        if (req.method === "POST") {
          if (
            !String(req.headers["content-type"]).startsWith("application/json")
          )
            throw fail("Use JSON to save credentials", 415);
          const input = JSON.parse((await body(req, 8192)).toString("utf8"));
          const status =
            input.clear === true
              ? await credentials.clear()
              : await credentials.save(input.token);
          kotak.invalidate();
          await sendJson(req, res, status);
        } else await sendJson(req, res, await credentials.status());
        return true;
      }
      if (p === "/api/providers/upstox/credentials") {
        if (req.method === "POST") {
          if (
            !String(req.headers["content-type"]).startsWith("application/json")
          )
            throw fail("Use JSON to save credentials", 415);
          const input = JSON.parse((await body(req, 16384)).toString("utf8"));
          const status =
            input.clear === true
              ? await upstoxAuth.clear()
              : await upstoxAuth.save(input);
          if (market.providerId === "upstox" && upstoxAuth.isConnected()) {
            hub.startLiveFeed().catch(() => {});
          }
          await sendJson(req, res, status);
        } else await sendJson(req, res, upstoxAuth.status());
        return true;
      }
      if (p === "/api/providers/upstox/check") {
        if (req.method !== "POST")
          throw fail("Use POST to check the connection", 405);
        const check = await upstoxAuth.verifyConnection();
        await sendJson(req, res, {
          ...check,
          liveFeed: upstoxLiveFeed.status(),
        });
        return true;
      }
      if (p === "/api/providers/active") {
        if (req.method !== "POST")
          throw fail("Use POST to switch providers", 405);
        if (!String(req.headers["content-type"]).startsWith("application/json"))
          throw fail("Use JSON to switch providers", 415);
        const input = JSON.parse((await body(req, 4096)).toString("utf8"));
        const target = input?.providerId;
        if (!["yahoo", "upstox"].includes(target))
          throw fail("Choose yahoo or upstox.", 400);
        if (target === "upstox") {
          await hub.switchProvider(upstoxProvider, {
            liveFeed: upstoxLiveFeed,
            benchmarkProvider: upstoxProvider,
            refresh: true,
          });
        } else {
          await hub.switchProvider(yahooProvider, {
            liveFeed: null,
            benchmarkProvider: null,
            ensureFresh: true,
          });
        }
        await sendJson(req, res, {
          activeCandles: market.providerId,
          activeCandlesName: market.provider.descriptor.name,
          status: hub.getStatus(),
        });
        return true;
      }
      if (p === "/api/providers") {
        await derivatives.ready;
        await sendJson(req, res, {
          providers: providerRegistry(
            derivatives.status(),
            await credentials.status(),
            market.provider.descriptor,
            upstoxAuth.status(),
          ),
          activeCandles: market.providerId,
          activeCandlesName: market.provider.descriptor.name,
          liveFeed: upstoxLiveFeed.status(),
        });
        return true;
      }
      if (p === "/api/market/changes") {
        const after = Number(q.get("after") || 0),
          limit = Number(q.get("limit") || 100);
        if (
          !Number.isFinite(after) ||
          after < 0 ||
          !Number.isInteger(limit) ||
          limit < 1 ||
          limit > 500
        )
          throw fail("Invalid change-feed cursor or page size");
        await sendJson(req, res, await insights.list({ after, limit }));
        return true;
      }
      if (p === "/api/engines") {
        await sendJson(req, res, { engines: engines.list() });
        return true;
      }
      if (p === "/api/sector-flow") {
        const date = q.get("date") || null;
        const at = q.get("at") || null;
        const data = await sectorFlow.getFlow({ date, at });
        await sendJson(req, res, data);
        return true;
      }
      if (p === "/api/sector-flow/timeline") {
        const date = q.get("date") || null;
        const data = await sectorFlow.getTimeline({ date });
        await sendJson(req, res, data);
        return true;
      }
      if (p === "/api/alerts/ob-created") {
        const calDate = activeCalendarSessionDate(Date.now());
        const snapDate = market.snapshot?.()?.sessionDate;
        const liveDate = snapDate === calDate ? snapDate : calDate;
        const requested = q.get("date") || "";
        const date = requested && /^\d{4}-\d{2}-\d{2}$/.test(requested) ? requested : liveDate;
        let snap = await loadCachedSessionSnapshot(market, date);
        const minThreshold = Math.min(50, Math.max(1, Math.floor((market?.universe?.length || 200) * 0.5)));
        const sessionOpened = date !== istDate(Date.now()) || minuteOfDay(Date.now()) >= 555;
        if (sessionOpened && (!snap || !Array.isArray(snap.stocks) || snap.stocks.length < minThreshold) && exchangeSession(date).trading) {
          try {
            const backfill = await ensureFullSessionCached({ date, market, fallbackProvider: yahooProvider });
            snap = backfill?.snapshot || snap;
          } catch {}
        }
        let dailyLevelsBySymbol = null;
        try {
          const mlEngine = engines?.get?.("market-lab");
          if (mlEngine) {
            dailyLevelsBySymbol = mlEngine.dailyCache?.get(date) || (await mlEngine._getDailyContext?.(date)) || null;
          }
        } catch {}
        const sectorTimeline = await sectorFlow.getTimeline({ date }).catch(() => null);
        const result = computeObCreated({ snap, dailyLevelsBySymbol, sectorTimeline, date });
        const cachedHistoricalDates = (await market.historical?.list?.().catch(() => [])) || [];
        await sendJson(req, res, { ...result, cachedHistoricalDates });
        return true;
      }
      if (p === "/api/alerts/engine-filter") {
        const date = q.get("date") || market.status()?.sessionDate || istDate(Date.now());
        let summary = alertScanner.getSummary(date);
        if (!summary.updatedAt) {
          await alertScanner.scanDate(date);
          summary = alertScanner.getSummary(date);
        }
        const histDates = (await market.historical?.list?.().catch(() => [])) || [];
        const allDates = [...new Set([date, ...summary.availableDates, ...histDates])].filter(Boolean).sort().reverse();
        await sendJson(req, res, { ...summary, availableDates: allDates });
        return true;
      }
      if (req.method === "POST" && p === "/api/alerts/engine-filter/scan") {
        const body = await readJson(req);
        const date = body?.date || market.status()?.sessionDate || istDate(Date.now());
        await alertScanner.scanDate(date);
        const summary = alertScanner.getSummary(date);
        const histDates = (await market.historical?.list?.().catch(() => [])) || [];
        const allDates = [...new Set([date, ...summary.availableDates, ...histDates])].filter(Boolean).sort().reverse();
        await sendJson(req, res, { ...summary, availableDates: allDates });
        return true;
      }
      if (p === "/api/engines/home-summary") {
        const limit = Math.max(1, Math.min(10, Number(q.get("limit")) || 5));
        const [obBoard, tredyeBoard, brBoard, mlBoard] = await Promise.all([
          boards.board(options(url)),
          engines.board("tredye", { sort: "SETUP_SCORE" }),
          engines.board("blockradar", { filter: "ALL" }),
          engines.board("market-lab", { filter: "ALL" }),
        ]);
        const pickTop = (stocks = []) => {
          const toRow = (s) => ({
            symbol: s.symbol,
            name: s.name || s.symbol,
            sector: s.sector || "",
            direction: s.direction,
            rank: s.rank,
            score: s.score ?? 0,
            change: s.change ?? 0,
            price: s.price ?? 0,
            lastCandleAt: s.lastCandleAt ?? null,
          });
          const byRank = (a, b) => (a.rank || 9999) - (b.rank || 9999);
          const byLeader = (a, b) => (a.leaderRank || 9999) - (b.leaderRank || 9999);
          const pickSide = (dir) => {
            const ranked = stocks
              .filter((s) => s.direction === dir && s.rank > 0)
              .sort(byRank);
            if (ranked.length) return ranked.slice(0, limit).map(toRow);
            return stocks
              .filter((s) => s.direction === dir && s.leaderRank > 0)
              .sort(byLeader)
              .slice(0, limit)
              .map((s) => ({ ...toRow(s), rank: s.leaderRank }));
          };
          return {
            bullish: pickSide("bullish"),
            bearish: pickSide("bearish"),
          };
        };
        const status = hub.getStatus();
        const sessionDate =
          obBoard.stocks?.[0]?.sessionDate || status?.sessionDate || null;
        const asOf = obBoard.asOf ?? status?.asOf ?? Date.now();
        const tracked = homeTracker.observe(
          sessionDate,
          {
            orderblock: obBoard.stocks || [],
            tredye: tredyeBoard.stocks || [],
            blockradar: brBoard.stocks || [],
            "market-lab": mlBoard.stocks || [],
          },
          asOf,
        );
        const obSummary = pickTop(obBoard.stocks);
        const obDebug = obBoard.analysis?.debug
          ? {
              available: obBoard.analysis.available,
              total: obBoard.analysis.total,
              cutoff: obBoard.analysis.cutoff,
              ...obBoard.analysis.debug,
            }
          : null;
        if (
          obBoard.stocks?.length &&
          !obSummary.bullish.length &&
          !obSummary.bearish.length
        ) {
          console.warn(
            "[OrderBlock Debug] 0 ranked stocks:",
            JSON.stringify({
              total: obBoard.stocks.length,
              available: obBoard.analysis?.available ?? 0,
              cutoff: obBoard.analysis?.cutoff ?? null,
              reasons: obDebug?.reasons || [],
              minFirst: obDebug?.minFirst ?? null,
              maxLast: obDebug?.maxLast ?? null,
            }),
          );
        }
        const marketSnap = market.snapshot();
        const sectorBySymbol = new Map();
        const marketBarsBySymbol = new Map();
        const obTimesBySymbol = new Map();
        for (const st of marketSnap?.stocks || []) {
          if (st?.symbol && st?.sector) sectorBySymbol.set(st.symbol, st.sector);
          if (st?.symbol && Array.isArray(st.bars) && st.bars.length) {
            marketBarsBySymbol.set(st.symbol, st.bars);
          }
        }
        for (const st of obBoard?.stocks || []) {
          if (!st?.symbol) continue;
          if (st.sector && !sectorBySymbol.has(st.symbol)) sectorBySymbol.set(st.symbol, st.sector);
          if (Array.isArray(st.bars) && st.bars.length && !marketBarsBySymbol.has(st.symbol)) {
            marketBarsBySymbol.set(st.symbol, st.bars);
          }
          const allZones = [...(st.zones || []), ...(st.zone ? [st.zone] : [])];
          let bullObTs = null;
          let bearObTs = null;
          for (const z of allZones) {
            const confirmed = z.confirmedTime ?? (z.formedTime ?? z.time) + 300000;
            if (!Number.isFinite(confirmed)) continue;
            const d = new Date(confirmed + 19800000);
            if (d.getUTCHours() * 60 + d.getUTCMinutes() > 780) continue;
            if (z.direction === "bullish" && (bullObTs == null || confirmed < bullObTs)) {
              bullObTs = confirmed;
            } else if (z.direction === "bearish" && (bearObTs == null || confirmed < bearObTs)) {
              bearObTs = confirmed;
            }
          }
          obTimesBySymbol.set(st.symbol, { bullObTs, bearObTs });
        }
        let dailyLevelsBySymbol = null;
        try {
          const mlEngine = engines.get("market-lab");
          if (mlEngine && sessionDate) {
            dailyLevelsBySymbol =
              mlEngine.dailyCache?.get(sessionDate) || (await mlEngine._getDailyContext?.(sessionDate)) || null;
          }
        } catch {
          // Daily PDH/PDL optional
        }
        const pdhlBySymbol = homeAnalyzer._computePdhlBreakouts(dailyLevelsBySymbol, marketBarsBySymbol);
        const orbBySymbol = homeAnalyzer._computeOrbBreakouts(marketBarsBySymbol);
        const fmtIstAmPm = (ms) => {
          const d = new Date(ms + 19800000);
          let h = d.getUTCHours();
          const m = String(d.getUTCMinutes()).padStart(2, "0");
          const ap = h >= 12 ? "PM" : "AM";
          h = h % 12 || 12;
          return `${String(h).padStart(2, "0")}:${m} ${ap}`;
        };
        const isBefore1Pm = (ms) => {
          if (!Number.isFinite(ms)) return false;
          const d = new Date(ms + 19800000);
          return d.getUTCHours() * 60 + d.getUTCMinutes() <= 780;
        };
        const enrichConf4 = (rows, side) =>
          (rows || []).map((r) => {
            const pdhl = pdhlBySymbol.get(r.symbol);
            const orb = orbBySymbol.get(r.symbol);
            const ob = obTimesBySymbol.get(r.symbol);
            const pdhlBreakoutTs = side === "BULL" ? (pdhl?.pdhBreakoutTs ?? null) : (pdhl?.pdlBreakoutTs ?? null);
            const pdhlBreakoutTimeIst = side === "BULL" ? (pdhl?.pdhBreakoutTimeIst ?? null) : (pdhl?.pdlBreakoutTimeIst ?? null);
            const orbBreakoutTs = side === "BULL" ? (orb?.orbBullTs ?? null) : (orb?.orbBearTs ?? null);
            const orbBreakoutTimeIst = side === "BULL" ? (orb?.orbBullTimeIst ?? null) : (orb?.orbBearTimeIst ?? null);
            const firstObTs = side === "BULL" ? (ob?.bullObTs ?? null) : (ob?.bearObTs ?? null);
            const firstObTimeIst = firstObTs != null ? fmtIstAmPm(firstObTs) : null;
            const allFourTs =
              isBefore1Pm(r.firstTs) && pdhlBreakoutTs != null && firstObTs != null && orbBreakoutTs != null
                ? Math.max(r.firstTs, pdhlBreakoutTs, firstObTs, orbBreakoutTs)
                : null;
            return {
              ...r,
              sector: sectorBySymbol.get(r.symbol) || "—",
              pdhlBreakoutTs,
              pdhlBreakoutTimeIst,
              orbBreakoutTs,
              orbBreakoutTimeIst,
              firstObTs,
              firstObTimeIst,
              allFourTs,
              allFourTimeIst: allFourTs != null ? fmtIstAmPm(allFourTs) : null,
            };
          });
        const enrichFirst10 = (rows) =>
          (rows || []).map((r) => ({
            ...r,
            sector: sectorBySymbol.get(r.symbol) || "—",
          }));

        await sendJson(req, res, {
          revision: obBoard.revision ?? status?.revision ?? 0,
          asOf,
          sessionDate,
          marketHours: !!status?.marketHours,
          confluence4: {
            bullish: enrichConf4(tracked.confluence4?.bullish, "BULL"),
            bearish: enrichConf4(tracked.confluence4?.bearish, "BEAR"),
          },
          firstTop10: {
            bullish: enrichFirst10(tracked.firstTop10?.bullish),
            bearish: enrichFirst10(tracked.firstTop10?.bearish),
          },
          orderblockDebug: obDebug,
          engines: {
            orderblock: {
              id: "orderblock",
              name: "OrderBlock",
              view: "terminal",
              scoreLabel: "Conviction",
              ...obSummary,
            },
            tredye: {
              id: "tredye",
              name: "Tredye",
              view: "tredye",
              scoreLabel: "Setup",
              ...pickTop(tredyeBoard.stocks),
            },
            blockradar: {
              id: "blockradar",
              name: "BlockRadar",
              view: "blockradar",
              scoreLabel: "Score",
              ...pickTop(brBoard.stocks),
            },
            "market-lab": {
              id: "market-lab",
              name: "Market Lab",
              view: "marketlab",
              scoreLabel: "Disp",
              ...pickTop(mlBoard.stocks),
            },
          },
        });
        return true;
      }
      if (p === "/api/market/stream") {
        res.writeHead(200, {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
          "X-Accel-Buffering": "no",
        });
        const sendEvent = (event, payload) => {
          if (res.writableEnded) return;
          res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
        };
        const status = hub.getStatus();
        sendEvent("revision", {
          revision: status?.revision ?? 0,
          asOf: status?.asOf ?? Date.now(),
          marketHours: !!status?.marketHours,
        });
        let tickTimer = null;
        const onSnapshot = () => {
          const st = hub.getStatus();
          sendEvent("revision", {
            revision: st?.revision ?? 0,
            asOf: st?.asOf ?? Date.now(),
            marketHours: !!st?.marketHours,
          });
        };
        const onTicks = (updates) => {
          if (Array.isArray(updates) && updates.length) {
            sendEvent("tick", {
              updates: updates.map((u) => ({
                symbol: u.isIndex ? (u.symbol === "NIFTY" ? "NIFTY 50" : u.symbol) : u.symbol,
                isIndex: !!u.isIndex,
                bar: u.bar,
              })),
            });
          }
          if (tickTimer) return;
          tickTimer = setTimeout(() => {
            tickTimer = null;
            const st = hub.getStatus();
            sendEvent("revision", {
              revision: st?.revision ?? 0,
              asOf: st?.asOf ?? Date.now(),
              marketHours: !!st?.marketHours,
            });
          }, 1500);
        };
        const heartbeat = setInterval(() => {
          if (!res.writableEnded) res.write(": ping\n\n");
        }, 25000);
        hub.on("snapshot", onSnapshot);
        hub.on("live_ticks", onTicks);
        req.on("close", () => {
          clearInterval(heartbeat);
          if (tickTimer) clearTimeout(tickTimer);
          hub.off("snapshot", onSnapshot);
          hub.off("live_ticks", onTicks);
        });
        return true;
      }
      if (p === "/api/engines/tredye/board") {
        await sendJson(
          req,
          res,
          await engines.board("tredye", { sort: q.get("sort") || "SETUP_SCORE" }),
        );
        return true;
      }
      if (p === "/api/engines/blockradar/board") {
        await sendJson(
          req,
          res,
          await engines.board("blockradar", { filter: q.get("filter") || "ALL" }),
        );
        return true;
      }
      if (p === "/api/engines/market-lab/board") {
        await sendJson(
          req,
          res,
          await engines.board("market-lab", { filter: q.get("filter") || "ALL" }),
        );
        return true;
      }
      if (p === "/api/engines/orderblock/board") {
        await sendJson(
          req,
          res,
          await enrich(await boards.board(options(url))),
        );
        return true;
      }
      if (p === "/api/market/board") {
        await sendJson(
          req,
          res,
          await enrich(await boards.board(options(url))),
        );
        return true;
      }
      if (p === "/api/market/flow") {
        const resolved = q.has("token")
            ? await boards.resolve(q.get("token"), options(url))
            : null,
          snapshot = resolved?.snapshot ?? market.snapshot(),
          settings = resolved?.options ?? options(url),
          analysis =
            resolved &&
            resolved.context.window === settings.window &&
            resolved.result.cutoff === settings.asOf
              ? resolved.result
              : undefined;
        await sendJson(
          req,
          res,
          await boards.flow(settings, snapshot, analysis),
        );
        return true;
      }
      if (p === "/api/market/stock") {
        const resolved = q.has("token")
            ? await boards.resolve(q.get("token"), options(url))
            : null,
          snapshot = resolved?.snapshot ?? market.snapshot(),
          settings = resolved?.options ?? options(url),
          analysis =
            resolved &&
            resolved.context.window === settings.window &&
            resolved.result.cutoff === settings.asOf
              ? resolved.result
              : undefined,
          stock = await boards.detail(
            q.get("symbol"),
            settings,
            snapshot,
            analysis,
          );
        stock.boardToken = resolved?.token ?? null;
        stock.historyRecovered = resolved?.recovered ?? false;
        stock.derivatives = derivatives.view(stock.symbol, {
          start: stock.analysis.start ?? stock.bars[0].time,
          end: stock.analysis.end ?? stock.lastCandleAt + 60000,
        });
        try {
          const mlEngine = engines?.get?.("market-lab");
          const sessionDate = stock.sessionDate || snapshot?.sessionDate;
          if (mlEngine && sessionDate) {
            const dailyMap = mlEngine.dailyCache?.get(sessionDate) || (await mlEngine._getDailyContext?.(sessionDate));
            const lvl = dailyMap?.get(stock.symbol);
            if (lvl) {
              if (stock.pdh == null && lvl.pdh != null) stock.pdh = lvl.pdh;
              if (stock.pdl == null && lvl.pdl != null) stock.pdl = lvl.pdl;
              const todayClose = stock.price > 0 ? stock.price : stock.bars?.at?.(-1)?.close;
              const dailyEma = computeDailyEmaPair(lvl.dailyCloses, todayClose, stock.previousClose ?? lvl.pdc);
              if (dailyEma) stock.dailyEma = dailyEma;
            }
          }
        } catch {
          // Daily PDHL / EMA metadata optional
        }
        await sendJson(req, res, { stock });
        return true;
      }
      if (p === "/api/market/benchmark") {
        await sendJson(
          req,
          res,
          await benchmark.get({
            date: q.get("date") || market.snapshot().sessionDate,
            window: q.get("window") || "day",
            cutoff: q.has("asOf") ? Number(q.get("asOf")) : undefined,
          }),
        );
        return true;
      }
      if (p === "/api/sessions") {
        await market.recorder?.queue;
        const recordedDates = (await market.recorder?.list()) || [],
          historicalDates = (await market.historical?.list()) || [],
          dates = [...new Set([...recordedDates, ...historicalDates])]
            .sort()
            .reverse();
        await sendJson(req, res, {
          enabled: !!market.recorder,
          dates,
          recordedDates,
          historicalDates,
          error: market.recorder?.error,
        });
        return true;
      }
      if (p === "/api/sessions/captures") {
        if (!market.recorder) throw fail("Recording is disabled", 404);
        await market.recorder.queue;
        const manifest = await market.recorder.manifest(q.get("date"));
        await sendJson(req, res, {
          ...manifest,
          captures: manifest.captures.map(({ rankings, ...item }) => item),
        });
        return true;
      }
      if (p === "/api/sessions/ranks") {
        if (!market.recorder) throw fail("Recording is disabled", 404);
        const manifest = await market.recorder.manifest(q.get("date")),
          symbol = q.get("symbol");
        await sendJson(req, res, {
          symbol,
          date: manifest.date,
          points: manifest.captures.map((capture, index) => ({
            index,
            asOf: capture.asOf,
            rankAsOf: capture.rankAsOf ?? capture.asOf,
            capturedAt: capture.capturedAt,
            analysisVersion: capture.analysisVersion,
            values: capture.rankings?.find((r) => r[0] === symbol) ?? null,
          })),
          label:
            "Recorded Day rankings at actual capture times; missing derived data remains null",
        });
        return true;
      }
      if (p === "/api/sessions/export") {
        if (!market.recorder) throw fail("Recording is disabled", 404);
        const index = Number(q.get("index"));
        if (!Number.isSafeInteger(index) || index < 0)
          throw fail("Invalid capture index");
        await sendJson(
          req,
          res,
          await market.recorder.replay(q.get("date"), index),
        );
        return true;
      }
      if (p === "/api/sessions/board" && q.get("kind") === "historical") {
        if (!market.historical)
          throw fail("Historical candles are unavailable", 404);
        const snapshot = await market.historical.get(q.get("date"));
        await sendJson(req, res, {
          ...(await enrich(await boards.board(options(url), snapshot))),
          history: snapshot.history,
        });
        return true;
      }
      if (p === "/api/sessions/board") {
        if (!market.recorder) throw fail("Recording is disabled", 404);
        const index = q.has("index") ? Number(q.get("index")) : Infinity;
        if (index !== Infinity && (!Number.isSafeInteger(index) || index < 0))
          throw fail("Invalid capture index");
        const snapshot = await market.recorder.replay(q.get("date"), index);
        snapshot.status = {
          ...snapshot.status,
          marketHours: false,
          session: {
            state: "recorded",
            label: "Recorded session " + snapshot.sessionDate,
          },
        };
        await sendJson(
          req,
          res,
          await enrich(await boards.board(options(url), snapshot)),
        );
        return true;
      }
      if (p === "/api/derivatives/status") {
        await derivatives.ready;
        await sendJson(req, res, derivatives.status());
        return true;
      }
      if (p === "/api/derivatives/import") {
        if (!String(req.headers["content-type"]).startsWith("application/json"))
          throw fail("Upload JSON snapshots", 415);
        const input = JSON.parse((await body(req)).toString("utf8")),
          items = Array.isArray(input) ? input : [input];
        const validated = items.map(validateDerivativeSnapshot);
        for (const item of validated) await derivatives.import(item);
        await sendJson(req, res, derivatives.status());
        return true;
      }
      if (p === "/api/archives/import") {
        const bytes = await body(req),
          csv = String(req.headers["content-type"]).includes("zip")
            ? csvFromZip(bytes)
            : bytes.toString("utf8"),
          data = parseExchangeEod(csv, {
            oiUnit: q.get("oiUnit"),
            reference: q.get("reference"),
          }),
          hash = await archives.save(data);
        await sendJson(req, res, {
          hash,
          date: data.date,
          rows: data.rows.length,
          skipped: data.skipped.length,
          label: data.label,
        });
        return true;
      }
      if (p === "/api/archives/list") {
        await sendJson(req, res, { items: await archives.list() });
        return true;
      }
      if (p === "/api/archives/reconcile") {
        const archive = await archives.get(q.get("hash"));
        await sendJson(req, res, reconcileEod(archive, market.snapshot()));
        return true;
      }
      if (p === "/api/archives/view") {
        const data = await archives.get(q.get("hash")),
          symbol = q.get("symbol");
        await sendJson(req, res, {
          ...data,
          rows: symbol
            ? data.rows.filter((r) => r.symbol === symbol)
            : data.rows,
        });
        return true;
      }
      if (p === "/api/logos/list") {
        await sendJson(req, res, { symbols: await logos.list() });
        return true;
      }
      if (p === "/api/logos/import") {
        const symbol = q.get("symbol");
        if (!market.universe.some((d) => d[0] === symbol))
          throw fail("Choose a current F&O symbol");
        await sendJson(
          req,
          res,
          await logos.save(symbol, await body(req, 256 * 1024)),
        );
        return true;
      }
      if (p.startsWith("/api/logos/")) {
        const symbol = decodeURIComponent(p.slice("/api/logos/".length));
        try {
          const data = await logos.read(symbol);
          await sendBytes(req, res, data.bytes, data.type);
          return true;
        } catch (error) {
          if (error.code === "ENOENT")
            throw fail("No locally cached logo", 404);
          throw error;
        }
      }
      throw fail("Unknown API route", 404);
    } catch (error) {
      res.writeHead(error.status || 400, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.end(
        req.method === "HEAD"
          ? undefined
          : JSON.stringify({ error: error.message }),
      );
      return true;
    }
  };
}
