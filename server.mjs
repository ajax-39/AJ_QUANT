import { startMarketScheduler } from "./server/market-scheduler.mjs";
import { createAuthentication } from "./server/auth.mjs";
import { createUtilityApi } from "./server/utility-api.mjs";
import {
  encodeMarket,
  MARKET_MEDIA_TYPE,
} from "./public/assets/market-wire.js";
import { sendBytes } from "./server/http-response.mjs";
import { createGzip } from "node:zlib";
import { acceptsGzip } from "./server/http-response.mjs";
import { sendJson } from "./server/http-response.mjs";
import http from "node:http";
import { createReadStream } from "node:fs";
import { stat, readFile, writeFile, mkdir, rename } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MarketService } from "./server/market-service.mjs";
import { MarketHub } from "./server/market-hub.mjs";
import { UpstoxAuth } from "./server/upstox-auth.mjs";
import { UpstoxInstrumentMapper } from "./server/upstox-instruments.mjs";
import { UpstoxProvider } from "./server/upstox.mjs";
import { UpstoxLiveFeed } from "./server/upstox-ws.mjs";
import { YahooProvider } from "./server/provider-contract.mjs";
import { fetchYahooChart, normalizeYahooStock, parseCandles } from "./server/yahoo.mjs";
import { istDate } from "./public/assets/exchange-calendar.js";
import { computeAjaxRange1D } from "./public/assets/ajax-range.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "public");
try {
  process.loadEnvFile(path.join(root, "..", ".env"));
} catch (error) {
  if (error.code !== "ENOENT")
    console.warn("Local .env could not be loaded; check its format.");
}
const port = Number(process.env.PORT || 5173);
const cacheDir = path.join(root, "..", ".cache");

// Initialize Upstox components
const upstoxAuth = new UpstoxAuth({
  credentialsDir: path.join(cacheDir, "credentials"),
});
const upstoxMapper = new UpstoxInstrumentMapper({
  cacheDir: path.join(cacheDir, "providers", "upstox"),
});

const upstoxProvider = new UpstoxProvider({
  auth: upstoxAuth,
  mapper: upstoxMapper,
});
const upstoxLiveFeed = new UpstoxLiveFeed({
  auth: upstoxAuth,
  mapper: upstoxMapper,
});

// Check if Upstox is configured and use it as default, otherwise fall back to Yahoo
let defaultProvider;
let defaultLiveFeed = null;
if (upstoxAuth.isConnected()) {
  console.log("Upstox credentials detected. Using Upstox as default provider.");
  defaultProvider = upstoxProvider;
  defaultLiveFeed = upstoxLiveFeed;
} else {
  console.log(
    "No Upstox credentials found. Using Yahoo Finance as default provider.",
  );
  defaultProvider = new YahooProvider({
    fetchChart: fetchYahooChart,
    normalize: normalizeYahooStock,
  });
}

const market = new MarketService({
  cacheDir,
  recording: process.env.ORDERBOOK_RECORDING !== "0",
  provider: defaultProvider,
  liveFeed: defaultLiveFeed,
});
const hub = new MarketHub({
  market,
  liveFeed: defaultLiveFeed,
}).bind();
const auth = createAuthentication(path.join(root, "..", ".cache"), {
  origin: process.env.ORDERBOOK_PUBLIC_ORIGIN || "http://127.0.0.1:" + port,
});
await auth.ready;
const utilityApi = createUtilityApi(market, path.join(root, "..", ".cache"), {
  hub,
  upstoxAuth,
  upstoxMapper,
  upstoxProvider,
  upstoxLiveFeed,
  authorizeWrite: (req) => auth.authorize(req, { admin: true, write: true }),
  authorizeUserWrite: (req) => auth.authorize(req, { write: true }),
  onMarketAnalysis: (rows, status) => auth.accounts.observeMarket(rows, status),
});

await market.ready;
await market.persistSnapshot();
const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".json": "application/json; charset=utf-8",
  ".csv": "text/csv; charset=utf-8",
};
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://127.0.0.1:" + port);
  if (url.pathname === "/health") {
    await sendJson(req, res, {
      status: "ok",
      application: "orderbook",
      version: "4.5.0",
    });
    return;
  }
  if (await auth.handle(req, res, url)) return;
  const current = auth.session(req);
  if (url.pathname.startsWith("/api/") && !current) {
    res.writeHead(401, {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    });
    res.end(JSON.stringify({ error: "Please sign in to continue." }));
    return;
  }
  if (
    current &&
    (url.pathname.startsWith("/api/market/") ||
      url.pathname.startsWith("/api/yahoo/") ||
      url.pathname.startsWith("/api/sessions")) &&
    market.providerId === "kotak-neo" &&
    !auth.accounts.providerAccess(current.user).allowed
  ) {
    res.writeHead(403, {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    });
    res.end(
      JSON.stringify({
        error:
          "Your administrator has not enabled Kotak data for this account.",
      }),
    );
    return;
  }
  if (await utilityApi(req, res, url)) return;
  if (url.pathname === "/api/alerts/noti.mp3" && req.method === "GET") {
    try {
      const audioBytes = await readFile(path.join(root, "..", "data", "noti.mp3"));
      res.writeHead(200, {
        "Content-Type": "audio/mpeg",
        "Content-Length": audioBytes.length,
        "Cache-Control": "public, max-age=3600",
      });
      res.end(audioBytes);
    } catch {
      res.writeHead(404);
      res.end();
    }
    return;
  }
  if (url.pathname === "/api/bookmarks") {
    const bmFile = path.join(root, "..", "data", "bookmarks.json");
    const readBookmarks = async () => {
      try {
        const raw = await readFile(bmFile, "utf8");
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
      } catch {
        return {};
      }
    };
    const writeBookmarks = async (map) => {
      await mkdir(path.dirname(bmFile), { recursive: true });
      await writeFile(bmFile + ".tmp", JSON.stringify(map, null, 2));
      await rename(bmFile + ".tmp", bmFile);
    };
    try {
      if (req.method === "GET") {
        await sendJson(req, res, { bookmarks: await readBookmarks() });
        return;
      }
      if (req.method === "PUT") {
        const chunks = [];
        for await (const c of req) chunks.push(c);
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
        const map = await readBookmarks();
        if (body.merge && typeof body.merge === "object") {
          for (const [k, v] of Object.entries(body.merge)) {
            if (v && v.symbol && v.date && (!map[k] || (v.savedAt || 0) > (map[k].savedAt || 0))) {
              map[k] = v;
            }
          }
        } else if (body.entry && body.entry.key) {
          map[body.entry.key] = body.entry;
        }
        await writeBookmarks(map);
        await sendJson(req, res, { ok: true, bookmarks: map });
        return;
      }
      if (req.method === "DELETE") {
        const key = url.searchParams.get("key") || "";
        const map = await readBookmarks();
        if (key && map[key]) {
          delete map[key];
          await writeBookmarks(map);
        }
        await sendJson(req, res, { ok: true, bookmarks: map });
        return;
      }
      res.writeHead(405, { Allow: "GET, PUT, DELETE" });
      res.end();
    } catch (error) {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: error.message }));
    }
    return;
  }
  if (
    (url.pathname === "/api/yahoo/refresh" ||
      url.pathname === "/api/market/refresh") &&
    req.method === "POST"
  ) {
    try {
      auth.authorize(req, { write: true });
      hub.requestRefresh({ force: true }).catch(() => {});
      await sendJson(req, res, hub.getStatus());
    } catch (error) {
      res.writeHead(error.status || 500, {
        "Content-Type": "application/json",
      });
      res.end(JSON.stringify({ error: error.message }));
    }
    return;
  }
  if (!["GET", "HEAD"].includes(req.method)) {
    res.writeHead(405, { Allow: "GET, HEAD" });
    res.end();
    return;
  }
  try {
    const pathname = decodeURIComponent(
      new URL(req.url, "http://localhost").pathname,
    );
    if (pathname === "/api/market/range-symbols") {
      await market.ready;
      const date = String(url.searchParams.get("date") || "").trim() || market.snapshot().sessionDate || istDate(market.now());
      const symbols = [];
      for (const [sym, entry] of market.daily) {
        const rawBars = Array.isArray(entry?.bars)
          ? entry.bars
          : entry?.chart
            ? parseCandles(entry.chart)
            : [];
        if (rawBars.length < 14) continue;
        const res = computeAjaxRange1D(rawBars, { sessionDate: date });
        if (res.activeBox) symbols.push(sym);
      }
      await sendJson(req, res, { date, symbols });
      return;
    }
    if (pathname === "/api/market/daily" || pathname === "/api/yahoo/daily") {
      await market.ready;
      const symbol = String(url.searchParams.get("symbol") || "").trim().toUpperCase();
      if (!symbol) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Missing symbol parameter" }));
        return;
      }
      try {
        let entry = market.daily.get(symbol);
        const hasFullYear = entry && (entry.rangeDays || 0) >= 365;
        if (!hasFullYear || (!entry?.bars?.length && !entry?.chart)) {
          if (typeof market.provider.fetchDailyHistory === "function") {
            try {
              entry = await market.provider.fetchDailyHistory(symbol, { daily: entry, now: market.now() });
              market.daily.set(symbol, entry);
              market._saveCache();
            } catch (fetchErr) {
              if (!entry?.bars?.length && !entry?.chart) throw fetchErr;
            }
          }
        }
        const rawBars = Array.isArray(entry?.bars)
          ? entry.bars
          : entry?.chart
            ? parseCandles(entry.chart)
            : [];
        const byDate = new Map();
        for (const b of rawBars) {
          if (b && Number.isFinite(b.time)) byDate.set(istDate(b.time), b);
        }
        const liveStock = market.stocks.get(symbol);
        if (liveStock?.sessionDate && Array.isArray(liveStock.bars) && liveStock.bars.length) {
          const sDate = liveStock.sessionDate;
          let hi = -Infinity, lo = Infinity, vol = 0;
          for (const b of liveStock.bars) {
            if (b.high > hi) hi = b.high;
            if (b.low < lo) lo = b.low;
            vol += Number(b.volume) || 0;
          }
          const first = liveStock.bars[0], last = liveStock.bars.at(-1);
          byDate.set(sDate, {
            time: first.time,
            open: first.open,
            high: hi,
            low: lo,
            close: last.close,
            volume: vol,
          });
        }
        const bars = [...byDate.values()].sort((a, b) => a.time - b.time);
        await sendJson(req, res, { symbol, bars, fetchedAt: entry?.fetchedAt || market.now() });
      } catch (error) {
        res.writeHead(error.status || 500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: error.message || "Daily candles unavailable" }));
      }
      return;
    }
    const marketDataRoute = {
      "/api/market/refresh": "refresh",
      "/api/market/overview": "overview",
      "/api/market/status": "status",
      "/api/market/snapshot": "snapshot",
      "/api/yahoo/refresh": "refresh",
      "/api/yahoo/overview": "overview",
      "/api/yahoo/status": "status",
      "/api/yahoo/market": "snapshot",
    }[pathname];
    if (marketDataRoute || pathname.startsWith("/api/yahoo/")) {
      await market.ready;
      if (!marketDataRoute) {
        res.writeHead(404);
        res.end();
        return;
      }
      if (marketDataRoute === "refresh")
        hub.requestRefresh().catch(() => {});
      if (marketDataRoute === "overview") {
        await sendJson(req, res, hub.getOverview());
        return;
      }
      if (
        marketDataRoute === "snapshot" &&
        String(req.headers.accept || "").includes(MARKET_MEDIA_TYPE)
      ) {
        await sendBytes(
          req,
          res,
          encodeMarket(hub.getSnapshot()),
          MARKET_MEDIA_TYPE,
          "Accept, Accept-Encoding",
        );
        return;
      }
      await sendJson(
        req,
        res,
        marketDataRoute === "snapshot" ? hub.getSnapshot() : hub.getStatus(),
        marketDataRoute === "snapshot"
          ? "Accept, Accept-Encoding"
          : "Accept-Encoding",
      );
      return;
    }
    if ((pathname === "/login" || pathname === "/login.html") && current) {
      res.writeHead(302, { Location: "/", "Cache-Control": "no-store" });
      res.end();
      return;
    }
    const applicationPage =
      pathname === "/" ||
      pathname === "/index.html" ||
      pathname.startsWith("/app/") ||
      pathname === "/terminal.html";
    const relative =
      pathname === "/login" ||
      pathname === "/login.html" ||
      (applicationPage && !current)
        ? "login.html"
        : pathname === "/" || pathname.startsWith("/app/")
          ? "index.html"
          : pathname.replace(/^\/+/, "");
    const filename = path.resolve(root, relative);
    if (!filename.startsWith(root + path.sep)) {
      res.writeHead(403);
      res.end("Forbidden");
      return;
    }
    const info = await stat(filename);
    if (!info.isFile()) throw new Error("not-file");
    const pagePolicy =
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://*.googleusercontent.com; font-src 'self'; connect-src 'self'; object-src 'none'; frame-ancestors " +
      (relative === "terminal.html" ? "'self'" : "'none'");
    if (current && ["index.html", "terminal.html"].includes(relative)) {
      const html = (await readFile(filename, "utf8")).replace(
        "<html",
        '<html data-account-id="' + current.user.id + '"',
      );
      res.setHeader("Content-Security-Policy", pagePolicy);
      res.setHeader("Referrer-Policy", "no-referrer");
      await sendBytes(req, res, Buffer.from(html), "text/html; charset=utf-8");
      return;
    }
    const etag =
      'W/"' +
      info.size.toString(16) +
      "-" +
      Math.floor(info.mtimeMs).toString(16) +
      '"';
    if (req.headers["if-none-match"] === etag) {
      res.writeHead(304, { ETag: etag, "Cache-Control": "no-cache" });
      res.end();
      return;
    }
    const compressed =
      info.size > 1024 &&
      /\.(?:html|js|mjs|css|svg|json)$/.test(filename) &&
      acceptsGzip(req.headers["accept-encoding"]);
    res.writeHead(200, {
      Vary: "Accept-Encoding",
      ...(compressed
        ? { "Content-Encoding": "gzip" }
        : { "Content-Length": info.size }),
      ETag: etag,
      "Content-Type":
        types[path.extname(filename)] || "application/octet-stream",
      "Cache-Control": "no-cache",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy": pagePolicy,
    });
    if (req.method === "HEAD") {
      res.end();
      return;
    }
    const input = createReadStream(filename);
    input.on("error", () => res.destroy());
    if (compressed) {
      const output = createGzip({ level: 4 });
      output.on("error", () => res.destroy());
      res.on("close", () => {
        input.destroy();
        output.destroy();
      });
      input.pipe(output).pipe(res);
    } else {
      res.on("close", () => input.destroy());
      input.pipe(res);
    }
  } catch {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not found");
  }
});
server.listen(port, "127.0.0.1", () => {
  const providerName =
    market.providerId === "upstox" ? "Upstox API" : "Yahoo Finance";
  console.log(
    `Orderblock is ready at http://localhost:${port}\n${providerName} data loads when you open the terminal. Press Ctrl+C to stop.`,
  );
});
const stopMarketScheduler = startMarketScheduler(market, {
  onError: (error) => console.error("Market scheduler:", error.message),
});
server.on("close", () => {
  stopMarketScheduler();
  auth.close();
});
server.on("error", (e) => {
  console.error(
    e.code === "EADDRINUSE"
      ? `Port ${port} is in use. Set PORT to another port and restart.`
      : e.message,
  );
  process.exitCode = 1;
});
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => server.close(() => process.exit(0)));
