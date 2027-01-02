import { mountTerminalFocus } from "./terminal-focus.js";
import { rankPositions, setRankInspection } from "./rank-position.js";
import { createBoardPresentation } from "./board-presentation.js";
import { readScoped, saveScoped } from "./account-storage.js";
import { mountMobileNavigation } from "./mobile-ui.js";
import {
  readScannerOptions,
  normalizeScannerOptions,
} from "./scanner-options.js";
import { hydrateChartStock, peekChartStock } from "./chart-data.js";
import { formatDisplayDate } from "./format.js";
import {
  getChartPrefs,
  setChartPrefs,
  renderIndicatorMenuHtml,
  bindIndicatorMenu,
  formatHoverOhlc,
} from "./chart-prefs.js";
import { marketPageState, setPageState } from "./loading-ui.js";
import { refreshOnConnect } from "./refresh-policy.js";
import { MARKET_MEDIA_TYPE, readMarketResponse } from "./market-wire.js";
import { dataHub } from "./data-hub.js";
import {
  createDetailNavigation,
  detailNavigationState,
} from "./detail-navigation.js";
import { createMarketAnalyzer } from "./market-analyzer.js";
import { exchangeSession, istDate } from "./exchange-calendar.js";
import { createRankTracker, rankMovementText } from "./rank-movement.js";
import { sortStocks } from "./stock-order.js";
import { getBookmark, openBookmarkDialog } from "./bookmarks.js";
import {
  createFilterState,
  computeStockMaxMovePct,
  ensureUniversalStockSignals,
  ensureSectorFlowBySymbol,
  enrichRowsWithUniversalSignals,
  applyUniversalFilterRows,
  renderUniversalFilterMenuHtml,
  bindUniversalTableInteractions,
  formatSignedPctText,
  renderSectorRankBadgeHtml,
} from "./universal-table-filter.js";
import { netTradePnL } from "./journal-analytics.js";
import { createWorkspace } from "./workspace.js";
import {
  rankStocks,
  sizePosition,
  tradePnL,
  importMarketData,
} from "./engine.js";
import { createSampleMarket } from "./sample-data.js";
import {
  drawBreadth,
  drawProfile,
  sparkline,
  fmt,
  short,
  timeLabel,
} from "./charts.js";
import { createStockChart, preloadStockCharts } from "./chart-loader.js";

const $ = (id) => document.getElementById(id);
const escape = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const icons = {
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4.5 4.5"/>',
  star: '<path d="m12 3 2.8 5.7 6.3.9-4.5 4.4 1.1 6.2-5.7-3-5.7 3 1.1-6.2-4.5-4.4 6.3-.9Z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>',
  moon: '<path d="M20 15.2A8.8 8.8 0 0 1 8.8 4 8.8 8.8 0 1 0 20 15.2Z"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 4 2c-1 .6-1.5 1-1.5 2.5M12 17h.01"/>',
  upload: '<path d="M12 16V3m-5 5 5-5 5 5M4 15v5h16v-5"/>',
  x: '<path d="m6 6 12 12M6 18 18 6"/>',
  left: '<path d="m14 6-6 6 6 6"/>',
  right: '<path d="m10 6 6 6-6 6"/>',
  play: '<path d="m8 4 12 8-12 8Z"/>',
  pause: '<path d="M8 5v14M16 5v14"/>',
  expand: '<path d="M9 3H3v6m12-6h6v6M3 15v6h6m12-6v6h-6"/>',
  edit: '<path d="m14 5 5 5M4 20l5-1L21 7l-5-5L4 14Z"/>',
  trash: '<path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7"/>',
};
const icon = (name) =>
  `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${icons[name] || icons.x}</svg>`;
const percent = (n) => (n >= 0 ? "+" : "") + fmt(n) + "%";
const price = (n) => (n == null ? "—" : fmt(n));
const read = readScoped;
const storedWatch = read("watchlist", []),
  storedJournal = read("journal", []);
let watches = new Set(
  Array.isArray(storedWatch)
    ? storedWatch.filter((s) => typeof s === "string")
    : [],
);
let journal = Array.isArray(storedJournal)
  ? storedJournal.filter(
      (t) =>
        t &&
        typeof t.id === "string" &&
        typeof t.symbol === "string" &&
        Number(t.quantity) > 0 &&
        Number(t.entry) > 0,
    )
  : [];
let market = [],
  marketOverview = [],
  snapshot = [],
  source = "yahoo",
  sourceName = "Yahoo Finance",
  end = Infinity,
  view = "terminal",
  query = "",
  sector = "all",
  direction = "all",
  sort = "score",
  selected = null,
  timeframe = 5,
  replay = null,
  toastTimer = null,
  pendingDelete = null;
const obFilter = createFilterState();
let activeProviderName = "Yahoo Finance";
let scannerOptions = readScannerOptions(),
  boardToken = "",
  boardAnalysis = null,
  recordingSelection = null;
const flowCache = new Map();
let yahooInitialLoading = true;
let terminalRevision = 0,
  lastTerminalKey = null,
  detailNavigation = null;
let yahooPollGeneration = null;
let stockChart = null,
  resizeTimer = null,
  yahooStatus = null,
  yahooRevision = -1,
  yahooTimer = null,
  yahooGeneration = 0,
  yahooError = "",
  yahooLastRead = 0;
const marketAnalyzer = createMarketAnalyzer();
let analysisGeneration = 0;
const rankTracker = createRankTracker(),
  boardPresentation = createBoardPresentation({ throttleMs: 60000 });
let workspace,
  chartWarmup = false;
function warmCharts() {
  if (chartWarmup || navigator.connection?.saveData) return;
  chartWarmup = true;
  const warm = () => {
    preloadStockCharts().catch(() => {});
    $("source-terminal")?.contentWindow?.postMessage(
      { type: "orderbook-preload-charts" },
      location.origin,
    );
  };
  if ("requestIdleCallback" in window)
    requestIdleCallback(warm, { timeout: 2500 });
  else setTimeout(warm, 500);
}

const headings = {
  home: ["Home", "Your market, your process."],
  sector: [
    "Sector Money Flow",
    "Live NSE F&O sector rotation, inflow/outflow, breadth & surge.",
  ],
  feedback: ["Feedback", "Record an issue or idea."],
  settings: ["Settings", "Make this workspace yours."],
  terminal: [
    "OrderBlock",
    "Read the market. Find the strength. Wait for the zone.",
  ],
  tredye: [
    "Tredye Flow",
    "5-signal order-flow confluence, aggressor Buy%, rupee CVD & Setup Score.",
  ],
  blockradar: [
    "BlockRadar",
    "Swing order blocks, liquidity traps, 15m/1h HTF confluence & 0–100 score.",
  ],
  marketlab: [
    "Market Lab",
    "Displacement (xADR) from open, BOS/CHoCH, FVGs, PDH/PDL sweeps & regime.",
  ],
  orderblocks: ["Order blocks", "The strongest stocks, the clearest zones."],
  liquidity: ["Liquidity board", "See where volume is concentrated."],
  replay: [
    "Replay Lab",
    "Load recorded tick tapes and replay intraday rankings with zero look-ahead.",
  ],
  watchlist: [
    "Your watchlist",
    "Less noise. More focus. Your shortlist in one place.",
  ],
  journal: ["Trading journal", "Record the setup. Review the process."],
  alerts: [
    "INTRADAY",
    "4/4 Confluence Leaders & 4-Engine Top 5 live summary.",
  ],
};

function toast(message) {
  clearTimeout(toastTimer);
  $("toast").textContent = message;
  $("toast").hidden = false;
  toastTimer = setTimeout(() => ($("toast").hidden = true), 3500);
}
function save(key, value) {
  const saved = saveScoped(key, value);
  if (!saved)
    toast(
      "Account changes could not be cached. Keep this tab open until sync recovers.",
    );
  return saved;
}
let themeInitialized = false,
  themeTimer;
function setTheme(theme) {
  if (themeInitialized && document.documentElement.dataset.theme === theme)
    return;
  const animate =
    themeInitialized && !matchMedia("(prefers-reduced-motion: reduce)").matches;
  themeInitialized = true;
  clearTimeout(themeTimer);
  document.documentElement.classList.toggle("theme-changing", animate);
  applyTheme(theme);
  if (animate)
    themeTimer = setTimeout(
      () => document.documentElement.classList.remove("theme-changing"),
      220,
    );
}
function applyTheme(theme) {
  const frame = $("source-terminal")?.contentWindow;
  if (frame?.OrderbookTheme) frame.OrderbookTheme.set(theme);
  else frame?.postMessage({ t: "ob-theme", theme }, location.origin);
  document.documentElement.dataset.theme = theme;
  save("theme", theme);
  const label = theme === "dark" ? "Light mode" : "Dark mode";
  $("theme-button").innerHTML =
    icon(theme === "dark" ? "sun" : "moon") + `<span>${label}</span>`;
  $("theme-button").setAttribute("aria-label", label);
  $("theme-button").title = label;
  $("detail-theme").textContent = label;
  workspace?.themeChanged();
  $("theme-button").setAttribute("aria-pressed", String(theme === "light"));
  document.querySelector('meta[name="theme-color"]').content =
    theme === "light" ? "#f3f5f8" : "#080b10";
  drawVisibleCharts(true);
}
function starButton(symbol) {
  const yes = watches.has(symbol);
  return `<button class="icon-button ${yes ? "starred" : ""}" data-star="${escape(symbol)}" aria-label="${yes ? "Remove " + escape(symbol) + " from" : "Add " + escape(symbol) + " to"} watchlist" aria-pressed="${yes}">${icon("star")}</button>`;
}
function empty(title, description, action = "") {
  return `<div class="empty-state"><h3>${title}</h3><p>${description}</p>${action}</div>`;
}
async function recalculate() {
  const generation = ++analysisGeneration,
    analysisSource = source;
  document.body.dataset.analyzing = "true";
  if (!snapshot.length) render();
  if (view === "home" && !snapshot.length && market.length) {
    workspace?.render("home");
    renderOverview();
    performance.mark("orderbook-market-context-ready");
  }
  try {
    const result =
      market[0]?.historyState === "summary"
        ? market
        : market.length
          ? await marketAnalyzer.analyze(
              market,
              source === "sample" ? end : Infinity,
              scannerOptions.window,
            )
          : [];
    if (
      generation !== analysisGeneration ||
      source !== analysisSource ||
      result === null
    )
      return false;
    const ranked = rankTracker.update(result);
    for (const stock of ranked)
      stock.calendarSession ??= exchangeSession(
        stock.sessionDate || istDate(stock.bars[0].time),
      );
    rankPositions.context(
      [source, scannerOptions.window, ranked[0]?.sessionDate].join("|"),
    );
    const prevSnapshot = snapshot;
    snapshot = boardPresentation.update(
      ranked,
      [source, scannerOptions.window, ranked[0]?.sessionDate].join("|"),
      { boardToken, analysis: boardAnalysis },
    );
    document.body.dataset.analyzing = "false";
    if (snapshot !== prevSnapshot) {
      terminalRevision++;
      window.dispatchEvent(new CustomEvent("orderbook-board"));
    }
    performance.mark("orderbook-analysis-ready");
    return true;
  } finally {
    if (generation === analysisGeneration)
      document.body.dataset.analyzing = "false";
  }
}
function filtered() {
  return snapshot.filter(
    (s) =>
      (!query ||
        s.symbol.toLowerCase().includes(query) ||
        s.name.toLowerCase().includes(query)) &&
      (sector === "all" || s.sector === sector) &&
      (direction === "all" || s.direction === direction),
  );
}
function initSectors() {
  const current = sector;
  const sectors = [...new Set(market.map((s) => s.sector))].sort();
  $("sector-filter").innerHTML =
    '<option value="all">All sectors</option>' +
    sectors
      .map((s) => `<option value="${escape(s)}">${escape(s)}</option>`)
      .join("");
  sector = sectors.includes(current) ? current : "all";
  $("sector-filter").value = sector;
}
function haltYahoo() {
  dataHub.stop();
  yahooGeneration++;
  analysisGeneration++;
  document.body.dataset.analyzing = "false";
}
function renderYahooStatus() {
  window.dispatchEvent(new CustomEvent("orderbook-status"));
  const node = $("data-status");
  node.hidden = source !== "yahoo";
  if (source !== "yahoo") return;
  const status = yahooStatus,
    available = status?.available ?? market.length,
    providerLabel =
      status?.provider?.name || activeProviderName || "Data provider",
    isUpstox = status?.source === "upstox";
  let message =
    yahooError ||
    (status?.refreshing
      ? `🔄 Loading stocks from ${providerLabel}... ${available} stocks ready · ${status.completed}/${status.total} loading`
      : available
        ? `✅ ${available} stocks loaded from ${providerLabel}. ${isUpstox && status?.liveFeed?.connected ? "🟢 WebSocket live stream connected." : status?.marketHours ? "Refreshing automatically." : "Showing the latest available session."}`
        : `⏳ Loading market data from ${providerLabel}...`);
  if (status && !status.refreshing && !available)
    message =
      yahooError ||
      `${providerLabel} data is unavailable. Try refresh, import a file, or explicitly choose the sample session.`;
  if (status?.session) message += " · " + status.session.label;
  if (status?.marketHours && status?.freshness) {
    const f = status.freshness;
    message += ` · ${f.fresh}/${f.loaded} candles within 2 min${f.synchronized ? "" : " · mixed timestamps"}`;
  }
  if (status?.cooldownUntil > Date.now())
    message += ` ${providerLabel} rate limit reached; refresh is paused for two minutes.`;
  if (status?.coverage) {
    const c = status.coverage;
    message += ` · F&O coverage ${c.available}/${c.eligible} (${c.percent}%)${c.complete ? " · complete" : " · PARTIAL"}`;
    if (status.universe?.stale) message += " · F&O list needs revalidation";
  }
  const featureIssues = Object.entries(status?.featureErrors || {});
  if (featureIssues.length)
    message += " · " + featureIssues.length + " workspace service warning(s)";
  const cachedFailures = market.filter((s) => s.refreshError).length;
  if (cachedFailures)
    message += ` ${cachedFailures} stocks retain their last fetched candles after a refresh failure.`;
  const placeholder = document.querySelector(".terminal-placeholder");
  if (placeholder) {
    const unavailable =
      !!yahooError ||
      !!(status?.finishedAt && !status?.refreshing && !available);
    placeholder.classList.toggle("unavailable", unavailable);
    placeholder.querySelector(".terminal-load-error").hidden = !unavailable;
    placeholder.querySelector("strong").textContent = unavailable
      ? "Market data unavailable"
      : "";
    placeholder.querySelector("span").textContent = unavailable
      ? "Use Data source to import a session, choose the sample, or retry the provider."
      : "";
  }
  const panel = $("data-status-panel"),
    health = $("data-health-label"),
    wsDisconnected =
      !!(status?.marketHours && isUpstox && status?.liveFeed && !status.liveFeed.connected),
    rateLimited = !!(status?.cooldownUntil > Date.now()),
    interrupted = !!yahooError || !!status?.failed || wsDisconnected || rateLimited,
    isLive = !!(status?.marketHours && !interrupted && !status?.refreshing),
    isClosed = !!(status && !status.marketHours && !interrupted && !status?.refreshing && available > 0),
    warning =
      !interrupted &&
      (!!featureIssues.length ||
        !!(status?.coverage && !status.coverage.complete) ||
        !!status?.universe?.stale);
  if (health) {
    const shortProvider = (providerLabel || "API").replace(/\s+API$/i, "").toUpperCase();
    health.textContent = yahooError
      ? "API Error"
      : wsDisconnected
        ? "WS Interrupted"
        : rateLimited
          ? "Rate limited"
          : status?.refreshing
            ? status.total
              ? `Syncing ${status.completed ?? 0}/${status.total}`
              : "Syncing..."
            : isLive
              ? isUpstox && status?.liveFeed?.connected
                ? `${shortProvider} · LIVE WS (${available})`
                : `${shortProvider} · LIVE (${available})`
              : warning
                ? status?.coverage && !status.coverage.complete
                  ? "Coverage " +
                    status.coverage.available +
                    "/" +
                    status.coverage.eligible
                  : "Check data"
                : isClosed
                  ? "Snapshot OK"
                  : "Data ready";
  }
  const istNow = new Date((status?.serverTime || Date.now()) + 19800000);
  const istMin = istNow.getUTCHours() * 60 + istNow.getUTCMinutes();
  const istDay = istNow.getUTCDay();
  const isWeekday = istDay >= 1 && istDay <= 5;
  const isPreopenToday =
    status?.session?.state === "preopen" && istMin >= 540;
  if (panel) {
    panel.classList.toggle("is-live", isLive);
    panel.classList.toggle("is-closed", isClosed);
    panel.classList.toggle("has-loading", !!status?.refreshing);
    panel.classList.toggle("has-warning", warning);
    panel.classList.toggle("has-error", interrupted);
    panel.title =
      yahooError ||
      (wsDisconnected
        ? "WebSocket interrupted — attempting automatic reconnect."
        : isLive
          ? `Live ${providerLabel} stream active (${available} stocks).`
          : isPreopenToday
            ? "Pre-open — cleared for the new trading day. Market opens at 9:15 AM IST."
            : isClosed
              ? "Market closed — displaying saved snapshot. Next auto-refresh at 9:00 AM IST."
              : warning
                ? "Expand data status for coverage and provider details."
                : "Expand data status for source, coverage and freshness.");
  }
  node.classList.toggle("loading", !!status?.refreshing);
  node.classList.toggle(
    "data-warning",
    !!yahooError ||
      !!status?.failed ||
      !!(status?.coverage && !status.coverage.complete) ||
      !!status?.universe?.stale,
  );
  let details = `${
    status?.failed
      ? `<details class="provider-failures"><summary>${status.failed} unavailable</summary><ul>${status.failures
          .slice(0, 20)
          .map(
            (f) => `<li><b>${escape(f.symbol)}</b> ${escape(f.message)}</li>`,
          )
          .join("")}</ul></details>`
      : ""
  }`;
  if (featureIssues.length)
    details +=
      '<details class="provider-failures"><summary>Workspace services</summary><ul>' +
      featureIssues
        .map(
          ([name, reason]) =>
            "<li><b>" + escape(name) + "</b> " + escape(reason) + "</li>",
        )
        .join("") +
      "</ul></details>";
  if (status?.coverage?.missingSymbols.length) {
    details += `<details class="provider-failures coverage-missing"><summary>${status.coverage.missingSymbols.length} missing from F&O scan</summary><p>Reports reflect ${status.coverage.available} of ${status.coverage.eligible} eligible stocks. Missing: ${status.coverage.missingSymbols.map(escape).join(", ")}.</p></details>`;
  }
  if (status?.universe?.sourceUrl) {
    const u = status.universe;
    details += `<details class="provider-failures universe-info"><summary>NSE universe</summary><p>${u.total} individual F&O stocks. List verified ${escape(new Date(u.verifiedAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }))} IST.${u.stale ? " Using the last verified list; revalidation is due." : ""}${u.error ? " " + escape(u.error) : ""}${u.unclassified?.length ? " Sector classification unavailable for " + u.unclassified.map(escape).join(", ") + ". These stocks remain included under UNCLASSIFIED." : ""} <a href="${escape(u.sourceUrl)}" target="_blank" rel="noopener">Exchange source</a></p></details>`;
  }
  if (!node.querySelector(".data-status-message"))
    node.innerHTML =
      '<span class="data-status-mark" aria-hidden="true"></span><span class="data-status-message"></span><div class="data-status-details"></div>';
  const text = node.querySelector(".data-status-message");
  if (text.textContent !== message) text.textContent = message;
  const extra = node.querySelector(".data-status-details");
  if (extra._markup !== details) {
    extra.innerHTML = details;
    extra._markup = details;
  }
  $("refresh-yahoo").disabled =
    !!status?.refreshing || Date.now() < (status?.nextRefreshAt || 0);
  $("refresh-yahoo").title = status?.refreshing
    ? "Loading current candles"
    : Date.now() < (status?.nextRefreshAt || 0)
      ? `Refresh is paced to respect ${providerLabel} limits`
      : `Refresh ${providerLabel} data`;
  const fetched =
    status?.latestFetchedAt ||
    (market.length ? Math.max(...market.map((s) => s.fetchedAt || 0)) : null);
  const nextRefresh =
    (status?.session ? status.session.trading : isWeekday) && istMin < 540
      ? "9:00 AM IST today"
      : "9:00 AM IST next trading day";
  const updatedEl = $("yahoo-updated");
  if (updatedEl) {
    if (yahooError || wsDisconnected) {
      updatedEl.textContent =
        "Reconnecting " + providerLabel + "...";
    } else if (status?.marketHours) {
      updatedEl.textContent = fetched
        ? `Updated ${timeLabel(fetched)} IST`
        : "Connecting live feed...";
    } else if (isPreopenToday) {
      updatedEl.textContent = fetched
        ? `Updated ${timeLabel(fetched)} IST`
        : "Pre-open · 9:15 AM IST";
    } else {
      updatedEl.textContent = fetched
        ? `Updated ${timeLabel(fetched)} IST`
        : `Next auto-refresh ${nextRefresh}`;
    }
  }
}
async function switchProvider(providerId) {
  try {
    const response = await fetch("/api/providers/active", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ providerId }),
    });
    const data = await response.json();
    if (!response.ok)
      throw Error(data.error || "Could not switch data provider.");
    activeProviderName = data.activeCandlesName || activeProviderName;
    market = [];
    snapshot = [];
    yahooRevision = -1;
    await connectYahoo();
    toast(`Switched data provider to ${activeProviderName}`);
  } catch (error) {
    toast(error.message);
  }
}
async function initialResponse(kind, url, options) {
  const pending = window.orderbookPreload?.[kind];
  if (!pending) return fetch(url, options);
  delete window.orderbookPreload[kind];
  const result = await pending;
  if (result.url !== url) return fetch(url, options);
  if (result.error) throw result.error;
  return result.response;
}
async function connectYahoo() {
  recordingSelection = null;
  const keepMarket = source === "yahoo";
  haltYahoo();
  stopReplay();
  if (!keepMarket) rankTracker.reset();
  source = "yahoo";
  sourceName = "Yahoo Finance";
  if (!keepMarket) {
    market = [];
    snapshot = [];
  }
  selected = null;
  yahooRevision = -1;
  yahooError = "";
  yahooLastRead = 0;
  if ($("stock-dialog").open) $("stock-dialog").close();
  if ($("import-dialog").open) $("import-dialog").close();
  const generation = yahooGeneration;
  yahooInitialLoading = true;
  render();
  initialResponse("overview", "/api/market/overview")
    .then((response) => (response.ok ? response.json() : null))
    .then((data) => {
      if (
        !data?.stocks ||
        generation !== yahooGeneration ||
        source !== "yahoo" ||
        market.length ||
        snapshot.length
      )
        return;
      marketOverview = data.stocks;
      yahooStatus = data.status;
      if (view === "home") workspace?.render("home");
      renderYahooStatus();
    })
    .catch(() => {});
  // Paint the saved session before starting any network-dependent refresh.
  try {
    const response = await initialResponse(
      "market",
      "/api/market/board?window=" + scannerOptions.window,
    );
    if (!response.ok)
      throw new Error(
        response.status === 404
          ? "Restart Orderblock with start.cmd to enable the Yahoo data service."
          : "Could not load the saved Yahoo session.",
      );
    const data = await readMarketResponse(response);
    if (generation !== yahooGeneration) return;
    activeProviderName = data.provider?.name || activeProviderName;
    boardToken = data.token || "";
    boardAnalysis = data.analysis || null;
    market = data.stocks;
    yahooInitialLoading = !data.stocks.length && !data.status?.finishedAt;
    yahooRevision = data.revision;
    yahooStatus = data.status;
    yahooLastRead = Date.now();
    dataHub.syncBoard(data, { window: scannerOptions.window });
    if (!(await recalculate())) return;
    initSectors();
    render();
  } catch (error) {
    if (generation !== yahooGeneration) return;
    yahooInitialLoading = false;
    yahooError = error.message;
    render();
  }
  if (refreshOnConnect(yahooStatus))
    try {
      const response = await fetch("/api/market/refresh");
      if (!response.ok)
        throw new Error("The local data service is unavailable.");
      const status = await response.json();
      if (generation !== yahooGeneration) return;
      yahooStatus = status;
    } catch (error) {
      if (generation !== yahooGeneration) return;
      yahooError = error.message;
      render();
    }
  dataHub.setWindow(scannerOptions.window);
  await dataHub.start({ window: scannerOptions.window });
}
let hubGeneration = 0;
dataHub.addEventListener("status", (event) => {
  const { status } = event.detail || {};
  if (source !== "yahoo" || !status) return;
  yahooStatus = status;
  yahooError = "";
  $("session-market").textContent =
    status.session?.label ||
    (status.marketHours ? "Latest available candles" : "Last session");
  workspace?.sessionChanged();
  $("source-terminal")?.contentWindow?.postMessage(
    {
      type: "orderbook-status",
      status: { marketHours: status.marketHours, session: status.session },
    },
    location.origin,
  );
  if (
    ["orderblocks", "liquidity", "watchlist"].includes(view) &&
    !snapshot.length
  )
    render();
  else renderYahooStatus();
});
dataHub.addEventListener("board", async (event) => {
  const { data } = event.detail || {};
  if (source !== "yahoo" || !data) return;
  const unchanged =
    !!snapshot.length &&
    !!data.analysis?.contentKey &&
    boardAnalysis?.contentKey === data.analysis.contentKey;
  boardToken = data.token || "";
  boardAnalysis = data.analysis || null;
  if (!data.stocks?.length) rankTracker.reset();
  market = data.stocks;
  yahooRevision = data.revision;
  yahooLastRead = Date.now();
  if (unchanged) {
    for (const stock of snapshot) stock.boardToken = boardToken;
    renderYahooStatus();
  } else {
    if (!(await recalculate())) return;
    initSectors();
    render();
  }
});
dataHub.addEventListener("home-summary", () => {
  if (view === "home") workspace?.render("home");
});
dataHub.addEventListener("error", (event) => {
  const { error } = event.detail || {};
  if (source !== "yahoo" || !error) return;
  yahooError = error.message;
  render();
});
function renderOverview() {
  const bullish = snapshot.filter(
      (s) => s.direction === "bullish" && !s.choppy,
    ).length,
    bearish = snapshot.filter(
      (s) => s.direction === "bearish" && !s.choppy,
    ).length,
    choppy = snapshot.length - bullish - bearish;
  $("breadth-stats").innerHTML =
    `<div class="breadth-stat"><span><b class="positive">▲</b> Bullish</span><strong class="positive">${bullish}</strong><div class="sub">${snapshot.length ? fmt((bullish / snapshot.length) * 100, 0) : 0}% of the board</div></div><div class="breadth-stat"><span><b class="negative">▼</b> Bearish</span><strong class="negative">${bearish}</strong><div class="sub">${snapshot.length ? fmt((bearish / snapshot.length) * 100, 0) : 0}% of the board</div></div><div class="breadth-stat choppy"><span>— Choppy</span><strong>${choppy}</strong><div class="sub">${snapshot.length} stocks scanned</div></div>`;
  const last = snapshot.length
    ? Math.max(...snapshot.map((s) => s.lastCandleAt ?? s.bars.at(-1).time))
    : null;
  const isPreopenReady =
    source === "yahoo" &&
    yahooStatus?.session?.state === "preopen" &&
    !yahooStatus?.refreshing;
  const liveNowMs = source === "yahoo" ? (yahooStatus?.serverTime ? Date.now() + (yahooStatus.serverTime - (yahooLastRead || Date.now())) : Date.now()) : last;
  $("session-date").textContent =
    source === "yahoo"
      ? formatDisplayDate(liveNowMs)
      : last
        ? formatDisplayDate(last)
        : isPreopenReady
          ? formatDisplayDate(yahooStatus?.serverTime || Date.now())
          : yahooStatus?.refreshing
            ? "Loading stocks..."
            : "Connecting...";
  $("session-time").textContent =
    source === "yahoo"
      ? timeLabel(liveNowMs) + " IST"
      : last
        ? timeLabel(last) + " IST"
        : isPreopenReady
          ? "Pre-open"
          : yahooStatus?.refreshing
            ? "Please wait"
            : "—";
  const badgeEl = $("source-badge");
  if (badgeEl) {
    badgeEl.hidden = source === "yahoo";
    badgeEl.textContent =
      source === "sample"
        ? "SAMPLE DATA"
        : source === "yahoo"
          ? activeProviderName.toUpperCase() +
            (yahooStatus?.liveFeed?.connected ? " · LIVE WS" : "")
          : source === "recording"
            ? "RECORDED SESSION"
            : "IMPORTED DATA";
    badgeEl.classList.toggle("imported", source !== "sample");
  }
  $("session-market").textContent =
    source === "sample"
      ? "Synthetic session · not live"
      : source === "yahoo"
        ? yahooStatus?.session?.label ||
          (yahooStatus?.marketHours
            ? "Latest available candles"
            : "Last session · outside regular hours")
        : sourceName;
  const footnote = $("data-footnote");
  if (footnote) {
    footnote.textContent =
      source === "sample"
        ? "Synthetic OHLCV data."
        : source === "yahoo"
          ? activeProviderName + " · latest available OHLCV · estimated analytics"
          : "Imported OHLCV snapshot.";
  }
  $("replay-controls").hidden = source !== "sample";
  if (source === "sample") $("replay-slider").value = end;
  $("yahoo-controls").hidden = source !== "yahoo";
  $("result-count").textContent =
    `${filtered().length} stock${filtered().length === 1 ? "" : "s"}`;
  renderYahooStatus();
}
function setupCard(s) {
  return `<article class="setup-card ${s.direction}" data-symbol="${escape(s.symbol)}" role="button" tabindex="0" aria-label="Open ${escape(s.symbol)} chart"><div class="setup-card-top"><span class="stock-avatar">${escape(s.symbol.slice(0, 2))}</span><div class="setup-card-name"><h3>${escape(s.symbol)}</h3><p>${escape(s.sector)} · Rank #${s.rank || "—"}</p></div>${starButton(s.symbol)}</div><div class="setup-card-price"><strong>${percent(s.change)}</strong><span>₹${price(s.price)}</span>${sparkline(s)}</div><div class="setup-card-rank"><span class="direction-badge ${s.direction}">${s.direction.toUpperCase()}</span><span>${s.score} conviction</span>${s.pick ? "<span>· TOP PICK</span>" : ""}${s.choppy ? '<span class="muted">· CHOPPY</span>' : ""}</div><div class="setup-card-levels"><div><span>ORDER BLOCK</span><b>${s.zone ? price(s.zone.low) + "–" + price(s.zone.high) : "No active zone"}</b></div><div><span>${s.direction === "bullish" ? "SUPPORT" : "RESISTANCE"}</span><b>${price(s.stop)}</b></div><div><span>RISK / REWARD</span><b>${s.rr ? "1:" + fmt(s.rr, 1) : "—"}</b></div></div></article>`;
}
function updateObSortIndicators() {
  const asc = sort.endsWith("-asc") || sort === "symbol";
  const baseKey = sort.split("-")[0];
  for (const btn of document.querySelectorAll("[data-ob-sort]")) {
    const active = btn.dataset.obSort === baseKey;
    btn.classList.toggle("is-active", active);
    const arrow = btn.querySelector(".utf-sort-arrow");
    if (arrow) arrow.textContent = active ? (asc ? "▲" : "▼") : "⇅";
  }
  const sortEl = $("sort-filter");
  if (sortEl && [...sortEl.options].some((o) => o.value === sort)) {
    sortEl.value = sort;
  }
  const statusEl = $("sort-status");
  if (statusEl && sortEl?.selectedOptions?.[0]) {
    statusEl.textContent = "Sorted by " + sortEl.selectedOptions[0].textContent;
  }
}

function renderOrderblocks() {
  const baseList = filtered().map((s) => ({
    ...s,
    maxMovePct: computeStockMaxMovePct(s),
  }));
  const sessDate = snapshot[0]?.sessionDate || yahooStatus?.sessionDate || istDate();
  const sigMap = ensureUniversalStockSignals(sessDate, {
    smcObTf: obFilter.smcObTf || 10,
    onReady: () => {
      if (view === "orderblocks") renderOrderblocks();
    },
  });
  const enrichedList = enrichRowsWithUniversalSignals(baseList, sigMap);
  const filteredList = applyUniversalFilterRows(enrichedList, obFilter);
  const sorted = sortStocks(filteredList, sort),
    picks = sorted.filter((s) => s.pick);

  const filterSlot = $("ob-universal-filter-slot");
  if (filterSlot) {
    const allSectors = [...new Set(snapshot.map((s) => s.sector).filter(Boolean))].sort();
    filterSlot.innerHTML = renderUniversalFilterMenuHtml({
      f: obFilter,
      sectors: allSectors,
      alignRight: true,
      sortMode: sort,
      sortOptions: [
        ["score", "Conviction: high to low"],
        ["score-asc", "Conviction: low to high"],
        ["change", "Price change: high to low"],
        ["change-asc", "Price change: low to high"],
        ["maxMove", "Max move: high to low"],
        ["maxMove-asc", "Max move: low to high"],
        ["rank-asc", "Rank: top first"],
        ["rank", "Rank: lowest first"],
        ["price", "Last price: high to low"],
        ["price-asc", "Last price: low to high"],
        ["vwap", "VWAP: high to low"],
        ["vwap-asc", "VWAP: low to high"],
        ["rr", "Risk/reward: high to low"],
        ["rr-asc", "Risk/reward: low to high"],
        ["symbol", "Stock name: A–Z"],
      ],
    });
    bindUniversalTableInteractions(
      $("orderblocks-view"),
      () => obFilter,
      {
        onUpdate: () => {
          renderOrderblocks();
          drawVisibleCharts();
        },
        onSortSelect: (val) => {
          if (val) {
            sort = val;
            obFilter.menuOpen = true;
            renderOrderblocks();
            drawVisibleCharts();
          }
        },
      },
    );
  }
  updateObSortIndicators();

  $("pick-cards").innerHTML = picks.length
    ? picks.map(setupCard).join("")
    : empty(
        "No qualifying picks",
        "There are no active top-pick setups for the current filters.",
      );
  $("stock-table-body").innerHTML = sorted
    .map((s) => {
      const maxMv = s.maxMovePct;
      const maxMvCls = maxMv == null ? "muted" : maxMv > 0 ? "positive" : maxMv < 0 ? "negative" : "muted";
      return `<tr data-symbol="${escape(s.symbol)}" tabindex="0" aria-label="Open ${escape(s.symbol)} chart"><td class="muted">${s.rank ? String(s.rank).padStart(2, "0") : "—"} <small class="rank-movement ${s.enteredTopTen ? "rank-new" : ""}" title="Movement since the previous minute snapshot">${rankMovementText(s)}</small></td><td><div class="table-symbol"><span class="stock-avatar">${escape(s.symbol.slice(0, 2))}</span><div class="table-stock">${escape(s.symbol)}${s.eventRisk ? '<span class="event-flag">EVENT</span>' : ""}</div></div></td><td><span class="muted">${escape(s.sector || "—")}</span></td><td>₹${price(s.price)}</td><td class="${s.direction}">${percent(s.change)}</td><td class="${maxMvCls}">${escape(formatSignedPctText(maxMv))}</td><td class="${s.direction}"><div class="score-bar"><b>${s.score}</b><span><i style="width:${s.score}%"></i></span></div></td><td>${s.zone ? price(s.zone.low) + "–" + price(s.zone.high) : '<span class="muted">No active zone</span>'}</td><td>${price(s.vwap)}</td><td>${s.rr ? "1:" + fmt(s.rr, 1) : "—"}</td><td><div class="table-chart">${sparkline(s)}</div></td><td>${starButton(s.symbol)}</td></tr>`;
    })
    .join("");
  $("table-empty").hidden = !!sorted.length;
  $("table-empty").innerHTML =
    "<h3>No stocks match</h3><p>Try a different search, sector, or filter combination.</p>";
}
function renderLiquidity() {
  const list = filtered().sort((a, b) => b.volume - a.volume);
  $("liquidity-grid").innerHTML = list.length
    ? list
        .map(
          (s) =>
            `<article class="liquidity-card ${s.direction}" data-symbol="${escape(s.symbol)}" role="button" tabindex="0" aria-label="Open ${escape(s.symbol)} chart"><header><h3>${escape(s.symbol)}</h3><span>${percent(s.change)}</span></header><div class="liquidity-profile"><canvas data-profile="${escape(s.symbol)}" aria-label="Estimated volume profile for ${escape(s.symbol)}"></canvas><span class="last-price">₹${price(s.price)}</span></div><footer><span>VOL ${short(s.volume)}</span><span>${s.zone ? "ACTIVE ZONE" : "NO ACTIVE ZONE"}</span></footer></article>`,
        )
        .join("")
    : empty("No stocks match", "Change your filters to see volume profiles.");
}
function renderWatchlist() {
  const list = filtered().filter((s) => watches.has(s.symbol));
  $("watchlist-grid").innerHTML = list.length
    ? list.map(setupCard).join("")
    : empty(
        watches.size ? "No matching saved stocks" : "A little less noise.",
        watches.size
          ? "Your saved stocks are outside the current filters or imported universe."
          : "Star a stock on any board and it will appear here. Your watchlist is saved privately to your account.",
        '<button class="button subtle" data-navigate="orderblocks">Explore order blocks</button>',
      );
}
function getJournal() {
  return journal;
}
function renderJournal() {
  const journal = workspace?.filteredJournal() ?? getJournal();
  const closed = journal.filter((t) => tradePnL(t) != null),
    pnls = closed.map(netTradePnL),
    net = pnls.reduce((a, b) => a + b, 0),
    wins = pnls.filter((n) => n > 0).length;
  $("journal-stats").innerHTML =
    `<div class="journal-stat"><p>Realised P&L</p><strong class="${net >= 0 ? "positive" : "negative"}">${net < 0 ? "−" : ""}₹${fmt(Math.abs(net))}</strong><small>Net · after recorded charges</small></div><div class="journal-stat"><p>Win rate</p><strong>${closed.length ? fmt((wins / closed.length) * 100, 1) + "%" : "—"}</strong><small>${wins} wins / ${closed.length} closed trades</small></div><div class="journal-stat"><p>Total trades</p><strong>${journal.length}</strong><small>${journal.length - closed.length} positions open</small></div><div class="journal-stat"><p>Average closed trade</p><strong class="${net >= 0 ? "positive" : "negative"}">${closed.length ? "₹" + fmt(net / closed.length) : "—"}</strong><small>Cash-equity calculation</small></div>`;
  $("journal-table").innerHTML = (
    workspace?.journalRows() ??
    [...journal].sort((a, b) => b.from.localeCompare(a.from))
  )
    .map((t) => {
      const pnl = netTradePnL(t);
      return `<tr><td>${escape(formatDisplayDate(t.from))}<br><span class="muted">${escape(t.to ? formatDisplayDate(t.to) : "Open")}</span></td><td>${escape(t.symbol)}</td><td><span class="direction-badge ${t.side === "short" ? "bearish" : ""}">${escape(t.side.toUpperCase())}</span></td><td>${price(t.entry)}</td><td>${t.exit == null || t.exit === "" ? "—" : price(t.exit)}</td><td>${fmt(t.quantity, 0)}</td><td class="${pnl == null ? "muted" : pnl >= 0 ? "positive" : "negative"}">${pnl == null ? "Open" : (pnl >= 0 ? "+" : "−") + "₹" + fmt(Math.abs(pnl))}</td><td class="journal-note">${escape(t.setup)}<small title="${escape(t.notes)}">${escape(t.notes)}</small></td><td><div class="journal-actions"><button class="text-button" data-view-trade="${escape(t.id)}">View</button><button class="icon-button" data-edit="${escape(t.id)}" aria-label="Edit ${escape(t.symbol)} trade">${icon("edit")}</button><button class="icon-button" data-delete="${escape(t.id)}" aria-label="Delete ${escape(t.symbol)} trade">${icon("trash")}</button></div></td></tr>`;
    })
    .join("");
  $("journal-empty").hidden = !!journal.length;
  workspace?.renderJournalAnalytics();
  // v1: "Log your first trade" button hidden — journal entry still possible via New trade button in section header
  $("journal-empty").innerHTML =
    "<h3>Every trade tells a story.</h3><p>Log your first setup to start tracking your process and results.</p>";
}
let observedProfiles = [];
const profileObserver = new IntersectionObserver(
  (entries) => {
    if (entries.some((e) => e.isIntersecting)) drawVisibleCharts();
  },
  { rootMargin: "120px" },
);
function drawVisibleCharts(synchronous = false) {
  const draw = () => {
    if (!["home", "terminal", "settings", "feedback", "journal"].includes(view))
      drawBreadth($("breadth-chart"), snapshot);
    const profiles = [...document.querySelectorAll("canvas[data-profile]")];
    if (
      profiles.length !== observedProfiles.length ||
      profiles[0] !== observedProfiles[0]
    ) {
      profileObserver.disconnect();
      observedProfiles = profiles;
      profiles.forEach((c) => profileObserver.observe(c));
    }
    for (const c of profiles) {
      const rect = c.getBoundingClientRect();
      if (
        !rect.width ||
        !rect.height ||
        rect.bottom < -120 ||
        rect.top > innerHeight + 120
      )
        continue;
      const key =
        terminalRevision +
        "|" +
        document.documentElement.dataset.theme +
        "|" +
        rect.width +
        "|" +
        rect.height;
      if (c.dataset.drawKey === key) continue;
      c.dataset.drawKey = key;
      const s = snapshot.find((s) => s.symbol === c.dataset.profile);
      if (s) {
        const full = peekChartStock(s);
        if (full)
          drawProfile(c, full, { compact: c.dataset.compact === "true" });
        else {
          delete c.dataset.drawKey;
          const wrapper = c.closest(".liquidity-profile");
          wrapper?.classList.add("chart-loading");
          if (!c._profilePending) {
            c._profilePending = true;
            hydrateChartStock(s)
              .then(() => {
                if (c.isConnected) {
                  wrapper?.classList.remove("chart-loading");
                  drawVisibleCharts();
                }
              })
              .catch((error) => {
                wrapper?.classList.remove("chart-loading");
                c.setAttribute(
                  "aria-label",
                  "Profile unavailable: " + error.message,
                );
              })
              .finally(() => (c._profilePending = false));
          }
        }
      }
    }
    if ($("stock-dialog").open) {
      drawDetailChart();
      if (synchronous) stockChart?.flush();
    }
  };
  if (synchronous) draw();
  else requestAnimationFrame(draw);
}
let terminalSendGeneration = 0;
async function syncSourceTerminal(force = false) {
  const displayed = boardPresentation.metadata,
    frame = $("source-terminal"),
    key = source + "-" + (displayed.analysis?.contentKey || terminalRevision);
  if (
    !frame?.contentWindow ||
    frame.dataset.ready !== "true" ||
    view !== "terminal" ||
    (!force && lastTerminalKey === key)
  )
    return;
  const generation = ++terminalSendGeneration,
    token = displayed.boardToken || boardToken;
  let stocks = snapshot;
  try {
    if (stocks[0]?.historyState === "summary") {
      frame.contentWindow.postMessage(
        {
          type: "orderbook-board-summary",
          key,
          stocks: snapshot,
          status: yahooStatus,
        },
        location.origin,
      );
      if (!flowCache.has(token)) {
        const params = new URLSearchParams({
          token,
          window: displayed.analysis?.window || scannerOptions.window,
        });
        flowCache.set(
          token,
          fetch("/api/market/flow?" + params).then(async (response) => {
            const data = await response.json();
            if (!response.ok) throw Error(data.error || "Flow unavailable");
            return data;
          }),
        );
        while (flowCache.size > 3)
          flowCache.delete(flowCache.keys().next().value);
      }
      const data = await flowCache.get(token);
      if (
        generation !== terminalSendGeneration ||
        view !== "terminal" ||
        token !== (boardPresentation.metadata.boardToken || boardToken)
      )
        return;
      if (
        data.analysis?.contentKey &&
        displayed.analysis?.contentKey?.split("|oi:")[0] !==
          data.analysis.contentKey
      ) {
        flowCache.delete(token);
        if (boardPresentation.state.manual) {
          toast(
            "History for this held board changed. Apply latest to load the corrected chart.",
          );
          return;
        }
        await reloadBoard();
        return;
      }
      stocks = snapshot.map((stock) => ({
        ...stock,
        ...data.stocks[stock.symbol],
      }));
    }
  } catch (error) {
    flowCache.delete(token);
    if (generation === terminalSendGeneration) {
      yahooError = error.message;
      renderYahooStatus();
    }
    return;
  }
  lastTerminalKey = key;
  frame.contentWindow.postMessage(
    { type: "orderbook-visibility", visible: true },
    location.origin,
  );
  frame.contentWindow.postMessage(
    { type: "orderbook-options", options: scannerOptions },
    location.origin,
  );
  frame.contentWindow.postMessage(
    { type: "orderbook-market-start", key, status: yahooStatus },
    location.origin,
  );
  for (let i = 0; i < stocks.length; i += 16) {
    if (generation !== terminalSendGeneration || view !== "terminal") return;
    frame.contentWindow.postMessage(
      { type: "orderbook-market-append", key, stocks: stocks.slice(i, i + 16) },
      location.origin,
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  if (generation === terminalSendGeneration && view === "terminal")
    frame.contentWindow.postMessage(
      { type: "orderbook-market-finish", key },
      location.origin,
    );
}
let tredyeSort = "SETUP_SCORE",
  tredyeSendGeneration = 0,
  lastTredyeKey = null;

async function syncTredyeTerminal(force = false) {
  const frame = $("tredye-terminal");
  if (!frame?.contentWindow || frame.dataset.ready !== "true" || view !== "tredye")
    return;
  const generation = ++tredyeSendGeneration;
  let board;
  try {
    board = await dataHub.getEngineBoard("tredye", { sort: tredyeSort, force });
  } catch (error) {
    toast(error.message || "Tredye board unavailable");
    return;
  }
  if (generation !== tredyeSendGeneration || view !== "tredye") return;
  const key = `tredye-${tredyeSort}-${board.revision ?? terminalRevision}`;
  if (!force && lastTredyeKey === key) {
    frame.contentWindow.postMessage(
      { type: "orderbook-visibility", visible: true },
      location.origin,
    );
    return;
  }
  lastTredyeKey = key;
  const stocks = board.stocks || [];
  frame.contentWindow.postMessage(
    { type: "orderbook-engine", engine: "tredye", sort: tredyeSort },
    location.origin,
  );
  frame.contentWindow.postMessage(
    { type: "orderbook-visibility", visible: true },
    location.origin,
  );
  frame.contentWindow.postMessage(
    { type: "orderbook-options", options: scannerOptions },
    location.origin,
  );
  frame.contentWindow.postMessage(
    { type: "orderbook-market-start", key, status: yahooStatus },
    location.origin,
  );
  for (let i = 0; i < stocks.length; i += 16) {
    if (generation !== tredyeSendGeneration || view !== "tredye") return;
    frame.contentWindow.postMessage(
      { type: "orderbook-market-append", key, stocks: stocks.slice(i, i + 16) },
      location.origin,
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  if (generation === tredyeSendGeneration && view === "tredye")
    frame.contentWindow.postMessage(
      { type: "orderbook-market-finish", key },
      location.origin,
    );
}

let blockradarFilter = "ALL",
  blockradarSendGeneration = 0,
  lastBlockRadarKey = null;

async function syncBlockRadarTerminal(force = false) {
  const frame = $("blockradar-terminal");
  if (!frame?.contentWindow || frame.dataset.ready !== "true" || view !== "blockradar")
    return;
  const generation = ++blockradarSendGeneration;
  let board;
  try {
    board = await dataHub.getEngineBoard("blockradar", { filter: blockradarFilter, force });
  } catch (error) {
    toast(error.message || "BlockRadar board unavailable");
    return;
  }
  if (generation !== blockradarSendGeneration || view !== "blockradar") return;
  const key = `blockradar-${blockradarFilter}-${board.revision ?? terminalRevision}`;
  if (!force && lastBlockRadarKey === key) {
    frame.contentWindow.postMessage(
      { type: "orderbook-visibility", visible: true },
      location.origin,
    );
    return;
  }
  lastBlockRadarKey = key;
  const stocks = board.stocks || [];
  frame.contentWindow.postMessage(
    { type: "orderbook-engine", engine: "blockradar", filter: blockradarFilter },
    location.origin,
  );
  frame.contentWindow.postMessage(
    { type: "orderbook-visibility", visible: true },
    location.origin,
  );
  frame.contentWindow.postMessage(
    { type: "orderbook-options", options: scannerOptions },
    location.origin,
  );
  frame.contentWindow.postMessage(
    { type: "orderbook-market-start", key, status: yahooStatus },
    location.origin,
  );
  for (let i = 0; i < stocks.length; i += 16) {
    if (generation !== blockradarSendGeneration || view !== "blockradar") return;
    frame.contentWindow.postMessage(
      { type: "orderbook-market-append", key, stocks: stocks.slice(i, i + 16) },
      location.origin,
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  if (generation === blockradarSendGeneration && view === "blockradar")
    frame.contentWindow.postMessage(
      { type: "orderbook-market-finish", key },
      location.origin,
    );
}

let marketlabFilter = "ALL",
  marketlabSendGeneration = 0,
  lastMarketLabKey = null;

async function syncMarketLabTerminal(force = false) {
  const frame = $("marketlab-terminal");
  if (!frame?.contentWindow || frame.dataset.ready !== "true" || view !== "marketlab")
    return;
  const generation = ++marketlabSendGeneration;
  let board;
  try {
    board = await dataHub.getEngineBoard("market-lab", { filter: marketlabFilter, force });
  } catch (error) {
    toast(error.message || "Market Lab board unavailable");
    return;
  }
  if (generation !== marketlabSendGeneration || view !== "marketlab") return;
  const key = `marketlab-${marketlabFilter}-${board.revision ?? terminalRevision}`;
  if (!force && lastMarketLabKey === key) {
    frame.contentWindow.postMessage(
      { type: "orderbook-visibility", visible: true },
      location.origin,
    );
    return;
  }
  lastMarketLabKey = key;
  const stocks = board.stocks || [];
  frame.contentWindow.postMessage(
    { type: "orderbook-engine", engine: "market-lab", filter: marketlabFilter },
    location.origin,
  );
  frame.contentWindow.postMessage(
    { type: "orderbook-visibility", visible: true },
    location.origin,
  );
  frame.contentWindow.postMessage(
    { type: "orderbook-options", options: scannerOptions },
    location.origin,
  );
  frame.contentWindow.postMessage(
    { type: "orderbook-market-start", key, status: yahooStatus },
    location.origin,
  );
  for (let i = 0; i < stocks.length; i += 16) {
    if (generation !== marketlabSendGeneration || view !== "marketlab") return;
    frame.contentWindow.postMessage(
      { type: "orderbook-market-append", key, stocks: stocks.slice(i, i + 16) },
      location.origin,
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  if (generation === marketlabSendGeneration && view === "marketlab")
    frame.contentWindow.postMessage(
      { type: "orderbook-market-finish", key },
      location.origin,
    );
}

window.addEventListener("message", (event) => {
  const isSourceFrame = event.source === $("source-terminal")?.contentWindow;
  const isTredyeFrame = event.source === $("tredye-terminal")?.contentWindow;
  const isBlockRadarFrame = event.source === $("blockradar-terminal")?.contentWindow;
  const isMarketLabFrame = event.source === $("marketlab-terminal")?.contentWindow;
  if (event.origin !== location.origin || (!isSourceFrame && !isTredyeFrame && !isBlockRadarFrame && !isMarketLabFrame))
    return;
  if (isMarketLabFrame) {
    if (event.data?.type === "orderbook-terminal-ready") {
      $("marketlab-terminal").dataset.ready = "true";
      syncMarketLabTerminal(true);
    }
    if (
      event.data?.type === "orderbook-terminal-flow-ready" ||
      event.data?.type === "orderbook-terminal-painted"
    ) {
      $("marketlab-terminal").removeAttribute("aria-busy");
    }
    if (event.data?.type === "marketlab-filter-change" && event.data.filter) {
      marketlabFilter = event.data.filter;
      lastMarketLabKey = null;
      syncMarketLabTerminal(true);
    }
    if (
      event.data?.type === "orderbook-open-stock" &&
      typeof event.data.symbol === "string"
    )
      openStock(event.data.symbol, event.data.context || {});
    return;
  }
  if (isBlockRadarFrame) {
    if (event.data?.type === "orderbook-terminal-ready") {
      $("blockradar-terminal").dataset.ready = "true";
      syncBlockRadarTerminal(true);
    }
    if (
      event.data?.type === "orderbook-terminal-flow-ready" ||
      event.data?.type === "orderbook-terminal-painted"
    ) {
      $("blockradar-terminal").removeAttribute("aria-busy");
    }
    if (event.data?.type === "blockradar-filter-change" && event.data.filter) {
      blockradarFilter = event.data.filter;
      lastBlockRadarKey = null;
      syncBlockRadarTerminal(true);
    }
    if (
      event.data?.type === "orderbook-open-stock" &&
      typeof event.data.symbol === "string"
    )
      openStock(event.data.symbol, event.data.context || {});
    return;
  }
  if (isTredyeFrame) {
    if (event.data?.type === "orderbook-terminal-ready") {
      $("tredye-terminal").dataset.ready = "true";
      syncTredyeTerminal(true);
    }
    if (
      event.data?.type === "orderbook-terminal-flow-ready" ||
      event.data?.type === "orderbook-terminal-painted"
    ) {
      $("tredye-terminal").removeAttribute("aria-busy");
    }
    if (event.data?.type === "tredye-sort-change" && event.data.sort) {
      tredyeSort = event.data.sort;
      lastTredyeKey = null;
      syncTredyeTerminal(true);
    }
    if (
      event.data?.type === "orderbook-open-stock" &&
      typeof event.data.symbol === "string"
    )
      openStock(event.data.symbol, event.data.context || {});
    return;
  }
  if (event.data?.type === "orderbook-set-options") {
    const options = event.data.options;
    if (
      options?.emphasis === "sector" &&
      typeof options.sector === "string" &&
      snapshot.some((s) => s.sector === options.sector)
    )
      window.OrderbookApp?.setOptions({
        emphasis: "sector",
        sector: options.sector,
      });
  }
  if (event.data?.type === "orderbook-terminal-ready") {
    $("source-terminal").dataset.ready = "true";
    syncSourceTerminal(true);
  }
  if (event.data?.type === "orderbook-terminal-flow-ready") {
    $("source-terminal").removeAttribute("aria-busy");
    performance.mark("orderbook-terminal-flow-ready");
  }
  if (event.data?.type === "orderbook-terminal-painted") {
    $("source-terminal").removeAttribute("aria-busy");
    performance.mark("orderbook-terminal-ready");
  }
  if (
    event.data?.type === "orderbook-open-stock" &&
    typeof event.data.symbol === "string"
  )
    openStock(event.data.symbol, event.data.context || {});
});
window.addEventListener("orderbook-rank-layout", () => {
  if (window.OrderbookApp) render();
});
function render() {
  window.dispatchEvent(new CustomEvent("orderbook-render"));
  workspace?.render(view);
  syncSourceTerminal();
  syncTredyeTerminal();
  syncBlockRadarTerminal();
  syncMarketLabTerminal();
  requestAnimationFrame(resizeTerminal);
  renderOverview();
  window.OrderbookMarketTools?.update();
  const phase =
    source === "yahoo" || source === "recording"
      ? marketPageState({
          hasSnapshot: !!snapshot.length,
          initialLoading: yahooInitialLoading,
          status: yahooStatus,
          error: yahooError,
          analyzing: document.body.dataset.analyzing === "true",
        })
      : !snapshot.length && document.body.dataset.analyzing === "true"
        ? "loading"
        : "ready";
  if (["orderblocks", "liquidity", "watchlist"].includes(view)) {
    if (phase === "ready") {
      if (view === "orderblocks") renderOrderblocks();
      if (view === "liquidity") renderLiquidity();
      if (view === "watchlist") renderWatchlist();
    }
    setPageState($(view + "-view"), phase);
  }
  if (view === "journal") renderJournal();
  if (["journal", "settings", "feedback"].includes(view))
    setPageState($(view + "-view"), "ready");
  $("watch-count").textContent = watches.size;
  drawVisibleCharts();
  if ($("stock-dialog").open) renderStock(false);
}
document.addEventListener("click", (event) => {
  if (event.target.closest("[data-retry-market]")) connectYahoo();
});
function ensureTerminal() {
  const frame = $("source-terminal");
  if (frame.contentWindow?.OrderbookTerminalReady) frame.dataset.ready = "true";
  if (!frame.getAttribute("src")) {
    frame.setAttribute("aria-busy", "true");
    frame.src = frame.dataset.src;
  }
}
function ensureTredyeTerminal() {
  const frame = $("tredye-terminal");
  if (!frame) return;
  if (frame.contentWindow?.OrderbookTerminalReady) frame.dataset.ready = "true";
  if (!frame.getAttribute("src")) {
    frame.setAttribute("aria-busy", "true");
    frame.src = frame.dataset.src;
  }
}
function ensureBlockRadarTerminal() {
  const frame = $("blockradar-terminal");
  if (!frame) return;
  if (frame.contentWindow?.OrderbookTerminalReady) frame.dataset.ready = "true";
  if (!frame.getAttribute("src")) {
    frame.setAttribute("aria-busy", "true");
    frame.src = frame.dataset.src;
  }
}
function ensureMarketLabTerminal() {
  const frame = $("marketlab-terminal");
  if (!frame) return;
  if (frame.contentWindow?.OrderbookTerminalReady) frame.dataset.ready = "true";
  if (!frame.getAttribute("src")) {
    frame.setAttribute("aria-busy", "true");
    frame.src = frame.dataset.src;
  }
}
for (const link of document.querySelectorAll("[data-view=terminal]")) {
  link.addEventListener("pointerenter", ensureTerminal, { once: true });
  link.addEventListener("focus", ensureTerminal, { once: true });
}
for (const link of document.querySelectorAll("[data-view=tredye]")) {
  link.addEventListener("pointerenter", ensureTredyeTerminal, { once: true });
  link.addEventListener("focus", ensureTredyeTerminal, { once: true });
}
for (const link of document.querySelectorAll("[data-view=blockradar]")) {
  link.addEventListener("pointerenter", ensureBlockRadarTerminal, { once: true });
  link.addEventListener("focus", ensureBlockRadarTerminal, { once: true });
}
for (const link of document.querySelectorAll("[data-view=marketlab]")) {
  link.addEventListener("pointerenter", ensureMarketLabTerminal, { once: true });
  link.addEventListener("focus", ensureMarketLabTerminal, { once: true });
}
function navigate(next) {
  if ($("data-status-panel")) $("data-status-panel").open = false;
  view = headings[next] ? next : "terminal";
  if (view === "terminal") ensureTerminal();
  else
    $("source-terminal")?.contentWindow?.postMessage(
      { type: "orderbook-visibility", visible: false },
      location.origin,
    );
  if (view === "tredye") ensureTredyeTerminal();
  else
    $("tredye-terminal")?.contentWindow?.postMessage(
      { type: "orderbook-visibility", visible: false },
      location.origin,
    );
  if (view === "blockradar") ensureBlockRadarTerminal();
  else
    $("blockradar-terminal")?.contentWindow?.postMessage(
      { type: "orderbook-visibility", visible: false },
      location.origin,
    );
  if (view === "marketlab") ensureMarketLabTerminal();
  else
    $("marketlab-terminal")?.contentWindow?.postMessage(
      { type: "orderbook-visibility", visible: false },
      location.origin,
    );
  document.body.dataset.view = view;
  for (const node of document.querySelectorAll(".main-nav [data-view]")) {
    node.classList.toggle("active", node.dataset.view === view);
    if (node.dataset.view === view) node.setAttribute("aria-current", "page");
    else node.removeAttribute("aria-current");
  }
  for (const key of Object.keys(headings))
    $(key + "-view").hidden = key !== view;
  $("view-heading").textContent = headings[view][0];
  $("view-description").textContent = headings[view][1];
  $("direction-filter").hidden = view === "journal";
  $("stock-search").disabled = view === "journal";
  $("sector-filter").disabled = view === "journal";
  document.title = headings[view][0] + " · Orderblock";
  render();
  if (view === "terminal") syncSourceTerminal(true);
  if (view === "tredye") syncTredyeTerminal(false);
  if (view === "blockradar") syncBlockRadarTerminal(false);
  if (view === "marketlab") syncMarketLabTerminal(false);
}
function defaultDetailContext(symbol) {
  const stock = snapshot.find((s) => s.symbol === symbol);
  let list, label;
  if (view === "terminal" || view === "home") {
    list = snapshot.filter((s) => s.direction === stock.direction);
    if (view === "home")
      list = list
        .filter((s) => s.leader)
        .sort((a, b) => a.leaderRank - b.leaderRank);
    else
      list.sort(
        (a, b) => b.change - a.change || a.symbol.localeCompare(b.symbol),
      );
    label =
      (view === "home" ? "Home picks" : "Terminal") + " · " + stock.direction;
  } else if (view === "orderblocks") {
    list = sortStocks(filtered(), sort);
    label = "Order blocks";
  } else if (view === "watchlist") {
    list = filtered().filter((s) => watches.has(s.symbol));
    label = "Watchlist";
  } else if (view === "liquidity") {
    list = filtered().sort((a, b) => b.volume - a.volume);
    label = "Liquidity";
  } else {
    list = stock ? [stock] : [];
    label = "Stock details";
  }
  return { symbols: list.map((s) => s.symbol), label };
}
function updateDetailNavigation() {
  const state = detailNavigationState(detailNavigation, snapshot, selected);
  $("detail-navigation-position").textContent =
    state.index < 0
      ? "Stock unavailable"
      : state.label + " · " + (state.index + 1) + " / " + state.total;
  for (const [id, symbol, label] of [
    ["previous-stock", state.previous, "Previous"],
    ["next-stock", state.next, "Next"],
  ]) {
    const button = $(id);
    button.disabled = !symbol;
    button.title = symbol
      ? label + ": " + symbol
      : "No " + label.toLowerCase() + " stock";
    button.setAttribute("aria-label", button.title);
  }
}
function openStock(symbol, context = {}) {
  window.dispatchEvent(
    new CustomEvent("orderbook-stock-open", { detail: { symbol } }),
  );
  const stock =
    boardPresentation.latest.find((s) => s.symbol === symbol) ||
    snapshot.find((s) => s.symbol === symbol) ||
    null;
  if (!stock && !context.date) return;

  if (!context.preserveContext)
    detailNavigation = createDetailNavigation(
      snapshot,
      symbol,
      context.symbols ? context : defaultDetailContext(symbol),
    );

  // Universal Replay-style popup view first; clicking "Full Detailed Chart" passes context.detailed = true
  if (!context.detailed && window.OrderbookStockPopup) {
    const navQueue = detailNavigation?.symbols?.length
      ? detailNavigation.symbols
      : stock
        ? [symbol]
        : [symbol];
    const navIndex = Math.max(0, navQueue.indexOf(symbol));
    window.OrderbookStockPopup.open({
      symbol,
      stock,
      date: context.date || null,
      queue: navQueue,
      index: navIndex,
      onOpenDetail: (sym) =>
        openStock(sym, { ...context, detailed: true, preserveContext: true }),
    });
    return;
  }

  if (!stock) return;
  selected = symbol;
  const preferences = workspace?.preferences();
  if (preferences) {
    if (!$("stock-dialog").open) timeframe = getChartPrefs().tf || preferences.timeframe || 10;
    $("risk-form").elements.capital.value = preferences.capital || 100000;
    $("risk-form").elements.riskPercent.value = preferences.risk || 1;
    for (const b of $("timeframe-controls").querySelectorAll("button"))
      b.setAttribute(
        "aria-pressed",
        String(Number(b.dataset.timeframe) === timeframe),
      );
  }
  $("stock-dialog").classList.toggle(
    "detail-expanded",
    read("detailExpanded", true),
  );
  renderDetailPopupControls();
  renderStock(true);
  if (!$("stock-dialog").open) $("stock-dialog").showModal();
  $("stock-dialog").scrollTop = 0;
  requestAnimationFrame(drawDetailChart);
}
function renderStock(fillRisk) {
  const s =
    boardPresentation.latest.find((s) => s.symbol === selected) ||
    snapshot.find((s) => s.symbol === selected);
  if (!s) {
    if ($("stock-dialog").open) {
      $("stock-dialog").close();
      toast("This stock is unavailable in the current session.");
    }
    return;
  }
  updateDetailNavigation();
  $("stock-dialog").classList.toggle("bearish", s.direction === "bearish");
  $("detail-avatar").textContent = s.symbol.slice(0, 2);
  const detailBadgeHtml = renderSectorRankBadgeHtml({
    symbol: s.symbol,
    sector: s.sector || "",
    date: s.sessionDate || "",
    onReady: () => {
      const b = document.getElementById("detail-sector-badge");
      if (b && $("stock-dialog")?.open && selected === s.symbol) {
        b.innerHTML = renderSectorRankBadgeHtml({
          symbol: s.symbol,
          sector: s.sector || "",
          date: s.sessionDate || "",
        });
      }
    },
  });
  $("detail-symbol").innerHTML = `${escape(s.symbol)}<span id="detail-sector-badge" style="margin-left:8px;vertical-align:middle">${detailBadgeHtml}</span>`;
  $("detail-name").textContent = s.name + " · " + s.sector;
  $("detail-sparkline").innerHTML = sparkline(s, 160, 34);
  $("detail-price").textContent = "₹" + price(s.price);
  $("detail-change").textContent =
    percent(s.change) +
    " · " +
    (s.changeValue >= 0 ? "+" : "") +
    price(s.changeValue);
  $("detail-change").className = s.change >= 0 ? "bullish" : "bearish";
  $("detail-change").title =
    "Change versus previous close; setup direction is measured from the session open.";
  $("detail-rule").innerHTML =
    `<span class="direction-badge ${s.direction}">${s.leader ? "LEADER #" + s.leaderRank + " · " : s.pick ? "PICK · " : ""}${s.choppy ? "CHOPPY" : s.direction.toUpperCase() + " #" + s.rank}</span><button type="button" class="text-button explain-score-link" data-explain-score aria-controls="conviction-explanation">Why this rank? ↓</button>`;
  $("detail-watch").innerHTML = icon("star");
  $("detail-watch").classList.toggle("starred", watches.has(s.symbol));
  $("detail-watch").setAttribute(
    "aria-label",
    (watches.has(s.symbol) ? "Remove from" : "Add to") + " watchlist",
  );
  $("detail-watch").setAttribute("aria-pressed", String(watches.has(s.symbol)));
  const sideCount = snapshot.filter(
    (x) => x.direction === s.direction && !x.choppy,
  ).length;
  const rule = s.eventRisk
    ? "EVENT RISK"
    : s.pick
      ? "PICK · " + s.direction.toUpperCase() + " #" + s.rank
      : s.choppy
        ? "CHOPPY"
        : s.zone
          ? "NOT PICKED · outside top 3"
          : "NO ACTIVE ORDER BLOCK";
  const flowInfo = ensureSectorFlowBySymbol(s.sessionDate, {
    onReady: () => {
      if ($("stock-dialog")?.open && selected === s.symbol) drawDetailChart(s);
    },
  });
  const sfStock = flowInfo?.map?.get(s.symbol) || null;
  const fmtCrCompact = (v) => {
    const abs = Math.abs(Number(v || 0));
    return abs > 0 && abs < 10 ? abs.toFixed(1) : Math.round(abs).toLocaleString("en-IN");
  };
  const inflowMetric = sfStock
    ? sfStock.inflowCr > 0
      ? `<span class="positive">+₹${fmtCrCompact(sfStock.inflowCr)} cr</span>`
      : "—"
    : "…";
  const outflowMetric = sfStock
    ? sfStock.outflowCr > 0
      ? `<span class="negative">−₹${fmtCrCompact(sfStock.outflowCr)} cr</span>`
      : "—"
    : "…";
  const netFlowMetric = sfStock
    ? `<span class="${sfStock.netFlowCr >= 0 ? "positive" : "negative"}">${sfStock.netFlowCr >= 0 ? "+" : "−"}₹${fmtCrCompact(sfStock.netFlowCr)} cr</span>`
    : "…";

  const metrics = [
    ["RANK", `p${fmt(s.percentile, 1)} · #${s.rank || "—"}/${sideCount}`],
    [
      "CONV",
      `${s.score} <span class="conviction-dots ${s.direction}">${Array.from({ length: 5 }, (_, i) => `<i style="opacity:${i < Math.round(s.score / 20) ? 1 : 0.18}"></i>`).join("")}</span>`,
    ],
    ["INFLOW", inflowMetric],
    ["OUTFLOW", outflowMetric],
    ["NET FLOW", netFlowMetric],
    ["VWAP", price(s.vwap)],
    [
      "OB",
      s.zone ? price(s.zone.low) + "–" + price(s.zone.high) : "None active",
    ],
    [
      s.direction === "bullish" ? "Z / S1" : "Z / R1",
      price(s.zoneLevel) + " · <em>" + price(s.stop) + "</em>",
    ],
    [
      s.direction === "bullish" ? "R1 / R2" : "S1 / S2",
      `<span class="${s.direction}">${price(s.target1)} · ${price(s.target2)}</span>`,
    ],
    ["R:R", s.rr ? "1:" + fmt(s.rr, 1) : "—"],
    [
      "RULE",
      `<span class="source-rule ${s.pick ? s.direction : ""}">${rule}</span>`,
    ],
  ];
  $("detail-metrics").innerHTML = metrics
    .map(
      ([k, v]) =>
        `<div class="detail-metric"><span>${k}</span><b>${v}</b></div>`,
    )
    .join("");
  const oiChains =
      s.derivatives?.optionChains?.filter((c) => c.available) || [],
    oiSelect = $("option-oi-expiry"),
    previousExpiry = oiSelect.value;
  oiSelect.innerHTML = oiChains
    .map(
      (c) =>
        '<option value="' +
        escape(c.expiry) +
        '">' +
        escape(c.expiry) +
        "</option>",
    )
    .join("");
  if (oiChains.some((c) => c.expiry === previousExpiry))
    oiSelect.value = previousExpiry;
  oiSelect.disabled = !oiChains.length;
  $("show-option-oi").disabled = !oiChains.length;
  $("option-oi-status").textContent = oiChains.length
    ? "Imported option OI"
    : "OI unavailable";
  workspace?.renderStockAnalysis(s);
  $("detail-disclaimer").textContent =
    (source === "sample"
      ? "Synthetic sample session."
      : source === "yahoo"
        ? "Yahoo Finance · " +
          formatDisplayDate(s.sessionDate) +
          " · latest available minute candles; data freshness is not guaranteed."
        : "Imported session.") +
    " Zones use completed 5-minute candles. Levels and conviction are independent estimates." +
    (s.qualityWarnings?.length ? " " + s.qualityWarnings.join(" ") : "");
  if (fillRisk) {
    const f = $("risk-form");
    f.elements.entry.value = Number(s.zoneLevel ?? s.price).toFixed(2);
    f.elements.stop.value = Number(
      s.stop ?? s.price + (s.direction === "bullish" ? -1 : 1) * s.atr,
    ).toFixed(2);
    f.elements.target.value = Number(
      s.target2 ?? s.price + (s.direction === "bullish" ? 1 : -1) * s.atr * 2,
    ).toFixed(2);
    updateRisk();
  }
}
function updateRisk() {
  const f = $("risk-form");
  const input = Object.fromEntries(
    [...new FormData(f)].map(([k, v]) => [k, Number(v)]),
  );
  const r = sizePosition(input);
  $("risk-result").innerHTML = r.valid
    ? `<span>Quantity<b>${fmt(r.quantity, 0)}</b></span><span>Risk<b>₹${fmt(r.risk)}</b></span><span>Reward<b>₹${fmt(r.reward)}</b></span><span>R:R<b>1:${fmt(r.rr, 1)}</b></span>${r.quantity === 0 ? '<span class="risk-error">Capital or risk budget is too small for one share.</span>' : ""}`
    : `<span class="risk-error">${escape(r.error)}</span>`;
}
let detailIndMenuOpen = false;
const detailSummaryCache = new Map();

function renderDetailPopupControls() {
  const detailBmBtn = document.getElementById("detail-bookmark");
  if (detailBmBtn && selected) {
    const s = findStock(selected);
    const bmDate = s?.sessionDate || market?.sessionDate || istDate(Date.now());
    const bm = getBookmark(selected, bmDate);
    detailBmBtn.classList.toggle("is-saved", Boolean(bm));
    detailBmBtn.textContent = bm ? "★" : "☆";
    detailBmBtn.title = bm
      ? `Bookmarked (${(bm.tags || []).join(", ") || "No tag"})${bm.remark ? ` · ${bm.remark}` : ""} — Click to edit`
      : "Bookmark chart to Journal";
    detailBmBtn.onclick = () => {
      openBookmarkDialog({
        symbol: selected,
        date: bmDate,
        sector: s?.sector || "",
        onSaved: () => renderDetailPopupControls(),
      });
    };
  }
  const host = document.getElementById("detail-popup-controls");
  if (!host) return;
  const prefs = getChartPrefs();
  const prevReadout = document.getElementById("detail-ohlc-readout")?.textContent || "Hover chart for OHLC";
  host.innerHTML = `
    <div class="rl-group">
      ${[1, 5, 10, 15, 30, "1D"]
        .map(
          (tf) =>
            `<button type="button" class="rl-btn ${prefs.tf === tf ? "active" : ""}" data-detail-tf="${tf}">${tf === "1D" ? "1D" : `${tf}M`}</button>`,
        )
        .join("")}
      ${renderIndicatorMenuHtml(prefs, { open: detailIndMenuOpen })}
    </div>
    <div class="rl-group">
      <span id="detail-ohlc-readout" class="rl-muted" style="font-size:12px">${escape(prevReadout)}</span>
    </div>
  `;
  host.querySelectorAll("[data-detail-tf]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const rawTf = btn.dataset.detailTf;
      const nextTf = rawTf === "1D" ? "1D" : Number(rawTf) || 10;
      timeframe = nextTf;
      setChartPrefs({ tf: nextTf });
      renderDetailPopupControls();
      drawDetailChart();
    }),
  );
  host.querySelectorAll(".rl-ind-menu").forEach((menu) => {
    menu.addEventListener("toggle", () => {
      detailIndMenuOpen = menu.open;
    });
    bindIndicatorMenu(menu, () => {
      detailIndMenuOpen = true;
      renderDetailPopupControls();
      drawDetailChart();
    });
  });
}

function drawDetailChart() {
  const s =
    boardPresentation.latest.find((s) => s.symbol === selected) ||
    snapshot.find((s) => s.symbol === selected);
  if (!s) return;
  if (!stockChart)
    stockChart = createStockChart($("detail-chart"), {
      onHover: (b) => {
        const readout = document.getElementById("detail-ohlc-readout");
        if (readout) readout.textContent = formatHoverOhlc(b);
        $("candle-tooltip").hidden = !b;
        if (b)
          $("candle-tooltip").textContent =
            `${b.displayTime} IST  O ${price(b.open)}  H ${price(b.high)}  L ${price(b.low)}  C ${price(b.close)}`;
      },
    });
  const prefs = getChartPrefs();
  timeframe = prefs.tf;
  const cacheKey = `${s.sessionDate || ""}|${s.symbol}`;
  const cachedSum = detailSummaryCache.get(cacheKey);
  const sigEntry = ensureUniversalStockSignals(s.sessionDate || "", {
    onReady: () => {
      if ($("stock-dialog")?.open && selected === s.symbol) drawDetailChart();
    },
  })?.get(s.symbol);
  const sigDailyEma =
    sigEntry && sigEntry.dailyEma9 != null && sigEntry.dailyEma20 != null
      ? { ema9: sigEntry.dailyEma9, ema20: sigEntry.dailyEma20, bias: sigEntry.dailyEmaBias }
      : null;
  const chartStock = {
    ...s,
    pdh: cachedSum?.pdh ?? s.pdh ?? null,
    pdl: cachedSum?.pdl ?? s.pdl ?? null,
    previousClose: s.previousClose ?? cachedSum?.previousClose,
    dailyEma: s.dailyEma ?? cachedSum?.dailyEma ?? sigDailyEma ?? null,
  };

  stockChart.update(chartStock, {
    timeframe: prefs.tf,
    showVWAP: true,
    showZones: prefs.showOB,
    obMode: prefs.obMode,
    filterObBySide: prefs.filterObBySide,
    obClearance: prefs.obClearance,
    obMax1Pct: prefs.obMax1Pct,
    obEmaTouch: prefs.obEmaTouch,
    showLevels: prefs.showSR,
    showOrb: prefs.showORB,
    showPivots: prefs.showPivots,
    showEma: prefs.showEma,
    showRange: prefs.showRange !== false,
    showObScore: prefs.showObScore,
    showRulesTable: true,
    showVolume: prefs.showVolume && chartStock.bars.some((b) => b.volume > 0),
    volMode: prefs.volMode,
    annotations: window.OrderbookExperience?.annotationsFor(s) || [],
    indicators: window.OrderbookExperience?.indicators() || {},
    asOf: Math.min(
      yahooStatus?.serverTime ?? Date.now(),
      (s.lastCandleAt ?? s.bars.at(-1).time) + 60000,
    ),
    showOptionOI: $("show-option-oi").checked && !$("show-option-oi").disabled,
    oiExpiry: $("option-oi-expiry").value,
  });

  if (
    !cachedSum &&
    (chartStock.pdh == null || chartStock.pdl == null || chartStock.dailyEma == null) &&
    window.OrderbookStockPopup?.fetchSummary
  ) {
    window.OrderbookStockPopup
      .fetchSummary(s.symbol, s.sessionDate || null)
      .then((sum) => {
        if (sum?.available) {
          detailSummaryCache.set(cacheKey, sum);
          if (selected === s.symbol && $("stock-dialog").open) {
            drawDetailChart();
          }
        }
      })
      .catch(() => {});
  }
}
function toggleWatch(symbol) {
  if (watches.has(symbol)) {
    watches.delete(symbol);
    toast(symbol + " removed from watchlist");
  } else {
    watches.add(symbol);
    toast(symbol + " added to watchlist");
  }
  save("watchlist", [...watches]);
  render();
}
function nextStock(delta) {
  const state = detailNavigationState(detailNavigation, snapshot, selected),
    symbol = delta > 0 ? state.next : state.previous;
  if (symbol) openStock(symbol, { preserveContext: true });
}
function playPause() {
  if (source !== "sample") return;
  if (replay) {
    clearInterval(replay);
    replay = null;
  } else {
    if (end >= 375) end = 30;
    replay = setInterval(async () => {
      end = Math.min(375, end + 1);
      $("replay-slider").value = end;
      if (await recalculate()) render();
      if (end === 375) playPause();
    }, 1500);
  }
  $("replay-controls").classList.toggle("playing", !!replay);
  $("replay-button").innerHTML = icon(replay ? "pause" : "play");
  $("replay-button").setAttribute(
    "aria-label",
    (replay ? "Pause" : "Play") + " sample replay",
  );
}
function stopReplay() {
  if (replay) playPause();
}
function download(filename, text, type = "application/json") {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function csv(rows) {
  return rows
    .map((row) =>
      row
        .map((v) => {
          let value = String(v ?? "");
          if (typeof v === "string" && /^[=+@-]/.test(value))
            value = "'" + value;
          return /[",\r\n]/.test(value)
            ? '"' + value.replaceAll('"', '""') + '"'
            : value;
        })
        .join(","),
    )
    .join("\r\n");
}
function newTrade(trade = null, stock = null) {
  const f = $("trade-form");
  f.reset();
  $("trade-error").hidden = true;
  $("trade-dialog-title").textContent = trade ? "Edit trade" : "Log a trade";
  f.elements.from.value = istDate();
  f.elements.quantity.value = 1;
  if (stock) {
    f.elements.symbol.value = stock.symbol;
    f.elements.side.value = stock.direction === "bearish" ? "short" : "long";
    f.elements.from.value = istDate(stock.bars.at(-1).time);
    f.elements.entry.value = $("risk-form").elements.entry.value;
    const r = sizePosition(
      Object.fromEntries(
        [...new FormData($("risk-form"))].map(([k, v]) => [k, Number(v)]),
      ),
    );
    f.elements.quantity.value = r.valid ? Math.max(1, r.quantity) : 1;
    f.elements.notes.value =
      "Source: " +
      (source === "sample"
        ? "SYNTHETIC SAMPLE SESSION"
        : source === "yahoo"
          ? "Yahoo Finance OHLCV snapshot"
          : "Imported OHLCV snapshot") +
      "; " +
      stock.direction +
      "; conviction " +
      stock.score +
      ".";
  }
  if (trade)
    for (const key of [
      "id",
      "symbol",
      "side",
      "from",
      "to",
      "entry",
      "exit",
      "quantity",
      "setup",
      "notes",
      "fees",
    ])
      f.elements[key].value = trade[key] ?? "";
  $("trade-dialog").showModal();
}
function setFilters() {
  query = $("stock-search").value.trim().toLowerCase();
  sector = $("sector-filter").value;
  render();
}
function clearFilters() {
  query = "";
  sector = "all";
  direction = "all";
  $("stock-search").value = "";
  $("sector-filter").value = "all";
  for (const b of $("direction-filter").querySelectorAll("button"))
    b.setAttribute("aria-pressed", String(b.dataset.direction === "all"));
  render();
}

for (const [id, name] of Object.entries({
  "help-button": "help",
  "theme-button": "sun",
  "search-icon": "search",
  "replay-button": "play",
  "clear-filters": "x",
  "previous-stock": "left",
  "next-stock": "right",
  "upload-icon": "upload",
}))
  $(id).innerHTML = icon(name);
$("import-button").innerHTML = icon("upload") + "Data source";
for (const b of document.querySelectorAll("[data-close].icon-button"))
  b.innerHTML = icon("x");
document.addEventListener("click", (event) => {
  const star = event.target.closest("[data-star]");
  if (star) {
    event.preventDefault();
    event.stopPropagation();
    toggleWatch(star.dataset.star);
    return;
  }
  if (event.target.closest("[data-explain-score]")) {
    const panel = $("conviction-explanation");
    panel?.scrollIntoView({
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "instant"
        : "smooth",
      block: "start",
    });
    panel?.focus({ preventScroll: true });
    return;
  }
  const close = event.target.closest("[data-close]");
  if (close) {
    $(close.dataset.close).close();
    return;
  }
  const symbol = event.target.closest("[data-symbol]");
  if (symbol && !event.target.closest("#stock-dialog")) {
    openStock(symbol.dataset.symbol, {
      date: symbol.dataset.date || undefined,
    });
    return;
  }
  const sec = event.target.closest("[data-sector]");
  if (sec) {
    sector = sector === sec.dataset.sector ? "all" : sec.dataset.sector;
    $("sector-filter").value = sector;
    render();
    return;
  }
  const dir = event.target.closest("[data-direction]");
  if (dir) {
    direction = dir.dataset.direction;
    for (const b of $("direction-filter").querySelectorAll("button"))
      b.setAttribute("aria-pressed", String(b === dir));
    render();
    return;
  }
  const tf = event.target.closest("#timeframe-controls button[data-timeframe]");
  if (tf) {
    timeframe = Number(tf.dataset.timeframe);
    for (const b of $("timeframe-controls").querySelectorAll("button"))
      b.setAttribute("aria-pressed", String(b === tf));
    drawDetailChart();
    return;
  }
  const nav = event.target.closest("[data-navigate]");
  if (nav) {
    location.hash = nav.dataset.navigate;
    return;
  }
  const edit = event.target.closest("[data-edit]");
  if (edit) {
    const trade = journal.find((t) => t.id === edit.dataset.edit);
    if (trade) newTrade(trade);
    return;
  }
  const del = event.target.closest("[data-delete]");
  if (del) {
    pendingDelete = del.dataset.delete;
    $("confirm-dialog").showModal();
    return;
  }
  if (event.target.closest("[data-new-trade]")) newTrade();
});
document.addEventListener("keydown", (event) => {
  const input = !!event.target.closest(
    'input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="slider"],[role="spinbutton"]',
  );
  if (event.key === "/" && !input && !document.querySelector("dialog[open]")) {
    event.preventDefault();
    if (view === "terminal") {
      $("source-terminal").contentWindow.postMessage(
        { t: "ob-find" },
        location.origin,
      );
      $("source-terminal").focus();
    } else if (view === "tredye") {
      $("tredye-terminal").contentWindow.postMessage(
        { t: "ob-find" },
        location.origin,
      );
      $("tredye-terminal").focus();
    } else if (view === "blockradar") {
      $("blockradar-terminal").contentWindow.postMessage(
        { t: "ob-find" },
        location.origin,
      );
      $("blockradar-terminal").focus();
    } else if (view === "marketlab") {
      $("marketlab-terminal").contentWindow.postMessage(
        { t: "ob-find" },
        location.origin,
      );
      $("marketlab-terminal").focus();
    } else $("stock-search").focus();
  }
  if (
    (event.key === "Enter" || event.key === " ") &&
    event.target.matches("[data-symbol]")
  ) {
    event.preventDefault();
    openStock(event.target.dataset.symbol, {
      date: event.target.dataset.date || undefined,
    });
  }
  if (
    $("stock-dialog").open &&
    !$("trade-dialog").open &&
    !input &&
    !event.defaultPrevented &&
    !event.altKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.isComposing &&
    (event.key === "ArrowRight" || event.key === "ArrowLeft")
  ) {
    event.preventDefault();
    nextStock(event.key === "ArrowRight" ? 1 : -1);
  }
});
for (const dialog of document.querySelectorAll("dialog"))
  dialog.addEventListener("click", (event) => {
    if (dialog.id === "stock-dialog") return;
    if (event.target === dialog) {
      const r = dialog.getBoundingClientRect();
      if (
        event.clientX < r.left ||
        event.clientX > r.right ||
        event.clientY < r.top ||
        event.clientY > r.bottom
      )
        dialog.close();
    }
  });
$("stock-search").addEventListener("input", setFilters);
$("sector-filter").addEventListener("change", setFilters);
$("clear-filters").onclick = clearFilters;
$("sort-filter").onchange = () => {
  sort = $("sort-filter").value;
  renderOrderblocks();
  $("sort-status").textContent =
    "Sorted by " + $("sort-filter").selectedOptions[0].textContent;
  drawVisibleCharts();
};
$("orderblocks-table")?.addEventListener("click", (event) => {
  const sortBtn = event.target.closest("[data-ob-sort]");
  if (!sortBtn) return;
  event.preventDefault();
  const key = sortBtn.dataset.obSort;
  const curBase = sort.split("-")[0];
  const curAsc = sort.endsWith("-asc");
  if (curBase === key) {
    sort = curAsc ? key : `${key}-asc`;
  } else {
    sort = key === "rank" ? "rank-asc" : key;
  }
  renderOrderblocks();
  drawVisibleCharts();
});
$("theme-button").onclick = () =>
  setTheme(
    document.documentElement.dataset.theme === "dark" ? "light" : "dark",
  );
$("help-button").onclick = () => $("help-dialog").showModal();
if ($("methodology-button")) {
  $("methodology-button").onclick = () => $("help-dialog").showModal();
}
$("import-button").onclick = () => {
  $("import-error").hidden = true;
  $("import-dialog").showModal();
};
$("replay-button").onclick = playPause;
$("replay-slider").oninput = async () => {
  stopReplay();
  end = Number($("replay-slider").value);
  if (await recalculate()) render();
};
$("reset-data").onclick = async () => {
  stopReplay();
  end = 340;
  if (await recalculate()) render();
  toast("Sample replay reset");
};
$("restore-sample").onclick = async () => {
  haltYahoo();
  stopReplay();
  market = createSampleMarket();
  snapshot = [];
  boardToken = "";
  boardAnalysis = null;
  $("source-terminal").setAttribute("aria-busy", "true");
  source = "sample";
  sourceName = "";
  end = 340;
  query = "";
  sector = "all";
  direction = "all";
  $("stock-search").value = "";
  for (const b of $("direction-filter").querySelectorAll("button"))
    b.setAttribute("aria-pressed", String(b.dataset.direction === "all"));
  if (!(await recalculate())) return;
  initSectors();
  render();
  $("import-dialog").close();
  toast("Synthetic sample session selected");
};
document.addEventListener(
  "pointerover",
  (event) => {
    if (event.target.closest("a.pick,[data-symbol]")) warmCharts();
  },
  { passive: true },
);
$("connect-yahoo").onclick = () => switchProvider("yahoo");
$("connect-upstox").onclick = () => switchProvider("upstox");
$("refresh-yahoo").onclick = async () => {
  try {
    window.OrderbookRefreshClock?.resetAndFlush?.();
    const administrator =
      window.OrderbookAccountData?.account.user.role === "admin";
    yahooStatus = await dataHub.refresh({ administrator });
    yahooError = "";
  } catch {
    yahooError =
      "Could not refresh market data. Check the local server and internet connection.";
    renderYahooStatus();
  }
};
$("data-file").onchange = async () => {
  const file = $("data-file").files[0];
  if (!file) return;
  $("import-error").hidden = true;
  try {
    if (file.size > 15 * 1024 * 1024)
      throw new Error("File is too large. Maximum import size is 15 MB.");
    const next = importMarketData(await file.text(), file.name);
    haltYahoo();
    stopReplay();
    market = next;
    snapshot = [];
    boardToken = "";
    boardAnalysis = null;
    $("source-terminal").setAttribute("aria-busy", "true");
    source = "import";
    sourceName = file.name;
    end = Infinity;
    query = "";
    sector = "all";
    direction = "all";
    $("stock-search").value = "";
    for (const b of $("direction-filter").querySelectorAll("button"))
      b.setAttribute("aria-pressed", String(b.dataset.direction === "all"));
    if (!(await recalculate())) return;
    initSectors();
    render();
    $("import-dialog").close();
    toast(`Imported ${market.length} stocks. Analytics recalculated.`);
  } catch (e) {
    $("import-error").textContent = e.message;
    $("import-error").hidden = false;
  } finally {
    $("data-file").value = "";
  }
};
$("download-template").onclick = () => {
  const s = createSampleMarket()[0];
  download(
    "orderbook-ohlcv-template.csv",
    csv([
      [
        "symbol",
        "sector",
        "time",
        "open",
        "high",
        "low",
        "close",
        "volume",
        "previous_close",
      ],
      ...s.bars.map((b) => [
        s.symbol,
        s.sector,
        new Date(b.time).toISOString(),
        ...["open", "high", "low", "close"].map((k) => Number(b[k].toFixed(4))),
        b.volume,
        Number(s.previousClose.toFixed(4)),
      ]),
    ]),
    "text/csv;charset=utf-8",
  );
};
$("export-watchlist").onclick = () => {
  download(
    "orderbook-watchlist.csv",
    csv([
      [
        "symbol",
        "sector",
        "last_price",
        "change_percent",
        "conviction",
        "source",
      ],
      ...snapshot
        .filter((s) => watches.has(s.symbol))
        .map((s) => [
          s.symbol,
          s.sector,
          s.price,
          s.change,
          s.score,
          source === "sample"
            ? "synthetic sample"
            : source === "yahoo"
              ? "Yahoo Finance"
              : "imported data",
        ]),
    ]),
    "text/csv;charset=utf-8",
  );
  toast("Watchlist exported");
};
$("detail-watch").onclick = () => {
  if (selected) toggleWatch(selected);
};
$("previous-stock").onclick = () => nextStock(-1);
$("next-stock").onclick = () => nextStock(1);
for (const id of [
  "show-vwap",
  "show-zones",
  "show-volume",
  "show-option-oi",
  "option-oi-expiry",
])
  $(id).onchange = drawDetailChart;
$("chart-reset").onclick = () => stockChart?.fit();
$("risk-form").oninput = updateRisk;
$("risk-form").onsubmit = (e) => e.preventDefault();
$("log-detail-trade").onclick = () => {
  const s = snapshot.find((s) => s.symbol === selected);
  if (s) newTrade(null, s);
};
$("new-trade").onclick = () => newTrade();
$("trade-form").onsubmit = (event) => {
  event.preventDefault();
  const f = $("trade-form"),
    values = Object.fromEntries(new FormData(f));
  const trade = {
    ...values,
    symbol: values.symbol.trim().toUpperCase(),
    entry: Number(values.entry),
    exit: values.exit === "" ? null : Number(values.exit),
    quantity: Number(values.quantity),
    fees: Number(values.fees || 0),
  };
  let error = "";
  if (!Number.isFinite(trade.fees) || trade.fees < 0)
    error = "Fees must be zero or positive.";
  else if (!/^[A-Z0-9&._-]{1,30}$/.test(trade.symbol))
    error = "Enter a valid stock symbol.";
  else if (
    !Number.isFinite(trade.entry) ||
    trade.entry <= 0 ||
    (trade.exit != null && (!Number.isFinite(trade.exit) || trade.exit <= 0))
  )
    error = "Entry and exit must be positive prices.";
  else if (
    !Number.isInteger(trade.quantity) ||
    trade.quantity < 1 ||
    trade.quantity > 100000000
  )
    error = "Quantity must be a positive whole number.";
  else if (trade.to && trade.to < trade.from)
    error = "The exit date cannot be before the entry date.";
  else if (trade.exit != null && !trade.to)
    error = "Add an exit date for a closed trade.";
  else if (trade.to && trade.exit == null)
    error = "Add an exit price or clear the exit date to keep this trade open.";
  if (error) {
    $("trade-error").textContent = error;
    $("trade-error").hidden = false;
    return;
  }
  const index = journal.findIndex((t) => t.id === trade.id);
  if (index >= 0) journal[index] = trade;
  else {
    trade.id = crypto.randomUUID();
    journal.push(trade);
  }
  save("journal", journal);
  $("trade-dialog").close();
  renderJournal();
  toast(index >= 0 ? "Trade updated" : "Trade saved to journal");
};
$("confirm-delete").onclick = () => {
  journal = journal.filter((t) => t.id !== pendingDelete);
  save("journal", journal);
  pendingDelete = null;
  $("confirm-dialog").close();
  renderJournal();
  toast("Trade deleted");
};
$("export-journal").onclick = () => {
  const headers = [
    "symbol",
    "side",
    "from",
    "to",
    "entry",
    "exit",
    "quantity",
    "fees",
    "gross_pnl",
    "net_pnl",
    "setup",
    "notes",
  ];
  download(
    "orderbook-journal.csv",
    csv([
      headers,
      ...journal.map((t) =>
        headers.map((k) =>
          k === "gross_pnl"
            ? tradePnL(t)
            : k === "net_pnl"
              ? netTradePnL(t)
              : t[k],
        ),
      ),
    ]),
    "text/csv;charset=utf-8",
  );
  toast("Journal exported");
};
window.addEventListener("hashchange", () => navigate(location.hash.slice(1)));
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(drawVisibleCharts, 90);
});
window.addEventListener("beforeunload", () => {
  if (replay) clearInterval(replay);
  haltYahoo();
  stockChart?.remove();
});
function resizeTerminal() {
  if (view === "terminal") $("source-terminal").style.height = "100%";
  if (view === "tredye" && $("tredye-terminal"))
    $("tredye-terminal").style.height = "100%";
  if (view === "blockradar" && $("blockradar-terminal"))
    $("blockradar-terminal").style.height = "100%";
  if (view === "marketlab" && $("marketlab-terminal"))
    $("marketlab-terminal").style.height = "100%";
}
$("sidebar-toggle").onclick = () => {
  document.body.classList.toggle("sidebar-collapsed");
  save(
    "sidebarCollapsed",
    document.body.classList.contains("sidebar-collapsed"),
  );
  $("sidebar-toggle").setAttribute(
    "aria-expanded",
    String(!document.body.classList.contains("sidebar-collapsed")),
  );
  requestAnimationFrame(resizeTerminal);
};
document.body.classList.toggle(
  "sidebar-collapsed",
  read("sidebarCollapsed", true),
);

$("detail-theme").onclick = () => $("theme-button").click();
$("detail-expand").onclick = () => {
  $("stock-dialog").classList.toggle("detail-expanded");
  save(
    "detailExpanded",
    $("stock-dialog").classList.contains("detail-expanded"),
  );
  requestAnimationFrame(drawDetailChart);
};
new ResizeObserver(() => requestAnimationFrame(resizeTerminal)).observe(
  $("session-date").closest(".session-bar"),
);
new ResizeObserver(() => requestAnimationFrame(resizeTerminal)).observe(
  $("data-status"),
);
window.addEventListener("resize", resizeTerminal);
workspace = createWorkspace({
  getState: () => ({
    snapshot,
    market: market.length || source !== "yahoo" ? market : marketOverview,
    journal,
    watches,
    source,
    error: source === "yahoo" || source === "recording" ? yahooError : null,
    status: source === "yahoo" ? yahooStatus : null,
  }),
  actions: {
    render,
    openStock,
    toggleWatch,
    newTrade,
    editTrade: (trade) => newTrade(trade),
    navigate,
    getHomeSummary: (opts) => dataHub.getHomeSummary(opts),
    setTheme,
    toast,
    save,
    read,
    download,
    replaceJournal: (next) => {
      journal = next;
      save("journal", journal);
      render();
    },
  },
});
mountMobileNavigation();
initSectors();
navigate(location.hash.slice(1) || "home");
setTheme(read("theme", "dark") === "light" ? "light" : "dark");
connectYahoo();

async function reloadBoard(selection = recordingSelection) {
  boardPresentation.release();
  haltYahoo();
  const generation = yahooGeneration;
  recordingSelection = selection;
  if (selection) rankTracker.reset();
  const query = new URLSearchParams({ window: scannerOptions.window });
  let url = "/api/market/board?";
  if (selection) {
    query.set("date", selection.date);
    if (selection.kind === "historical") query.set("kind", "historical");
    else query.set("index", selection.index);
    url = "/api/sessions/board?";
  }
  try {
    const response = await fetch(url + query),
      data = await response.json();
    if (!response.ok) throw Error(data.error || "Board unavailable");
    if (generation !== yahooGeneration) return;
    source = selection ? "recording" : "yahoo";
    sourceName = selection
      ? (selection.kind === "historical"
          ? "Historical candles "
          : "Recorded ") + selection.date
      : "Yahoo Finance";
    activeProviderName = data.provider?.name || activeProviderName;
    boardToken = data.token;
    boardAnalysis = data.analysis;
    market = data.stocks;
    yahooStatus = data.status;
    yahooRevision = data.revision;
    yahooError = "";
    yahooInitialLoading = false;
    if (!(await recalculate())) return;
    initSectors();
    render();
    if (!selection) {
      dataHub.syncBoard(data, { window: scannerOptions.window });
      await dataHub.start({ window: scannerOptions.window });
    }
    return true;
  } catch (error) {
    if (generation === yahooGeneration) {
      yahooError = error.message;
      render();
      toast(error.message);
    }
    return false;
  }
}
window.OrderbookApp = {
  getState: () => ({
    snapshot,
    liveSnapshot: boardPresentation.latest,
    source,
    view,
    status:
      source === "sample" || source === "import"
        ? { ...yahooStatus, marketHours: false, session: { state: source } }
        : yahooStatus,
    analysis: boardPresentation.metadata.analysis ?? boardAnalysis,
    recording: recordingSelection,
    selected,
    timeframe,
    watches: [...watches],
    presentation: boardPresentation.state,
  }),
  getOptions: () => scannerOptions,
  async setOptions(next) {
    const previous = scannerOptions;
    if (next.layout && next.layout !== previous.layout)
      $("source-terminal").setAttribute("aria-busy", "true");
    if (
      (next.layout || previous.layout) === "classic" &&
      (next.window || previous.window) !== "day"
    ) {
      next = { ...next, window: "day" };
      toast(
        "Classic layout uses the Day window; Modern supports all scan windows.",
      );
    }
    if (next.window && next.window !== previous.window) rankTracker.reset();
    scannerOptions = normalizeScannerOptions({ ...scannerOptions, ...next });
    document.documentElement.dataset.terminalLayout = scannerOptions.layout;
    save("scannerOptions", scannerOptions);
    $("source-terminal")?.contentWindow?.postMessage(
      { type: "orderbook-options", options: scannerOptions },
      location.origin,
    );
    if (previous.window !== scannerOptions.window) {
      if (source === "yahoo" || source === "recording") await reloadBoard();
      else if (await recalculate()) render();
    } else render();
  },
  reloadBoard,
  live: connectYahoo,
  switchProvider,
  openStock,
  toast,
  navigate,
  toggleWatch,
  redrawDetail: drawDetailChart,
  getFilters: () => ({ query, sector, direction, sort }),
  async applyFilters(next) {
    query = String(next.query || "").toLowerCase();
    sector = next.sector || "all";
    direction = next.direction || "all";
    sort = next.sort || "score";
    $("stock-search").value = query;
    $("sector-filter").value = sector;
    for (const button of $("direction-filter").querySelectorAll("button"))
      button.setAttribute(
        "aria-pressed",
        String(button.dataset.direction === direction),
      );
    $("sort-filter").value = sort;
    render();
  },
  inspectStocks(symbols, enabled = true) {
    setRankInspection(symbols, enabled);
    $("source-terminal")?.contentWindow?.postMessage(
      { type: "orderbook-rank-hold-setting", enabled },
      location.origin,
    );
  },
  freezeBoard(value) {
    snapshot = boardPresentation.freeze(value);
    terminalRevision++;
    render();
    window.dispatchEvent(new CustomEvent("orderbook-presentation"));
  },
  applyBoard() {
    snapshot = boardPresentation.apply();
    terminalRevision++;
    render();
    window.dispatchEvent(new CustomEvent("orderbook-presentation"));
  },
};

mountTerminalFocus(window.OrderbookApp);
import("./experience.js")
  .then((module) => module.mountExperience(window.OrderbookApp))
  .catch((error) => console.error("Workspace enhancements unavailable", error));
import("./market-tools.js")
  .then((module) => {
    window.OrderbookMarketTools = module.mountMarketTools(window.OrderbookApp);
  })
  .catch((error) => console.error("Market controls unavailable", error));

document.addEventListener("pointerdown", (event) => {
  const panel = $("data-status-panel");
  if (panel?.open && !panel.contains(event.target)) panel.open = false;
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && $("data-status-panel"))
    $("data-status-panel").open = false;
});

document.addEventListener("visibilitychange", () => {
  if (!document.hidden && source === "yahoo") {
    dataHub.pollNow();
  }
});

let replayLiveBackup = null;
function exitReplayPreview() {
  if (!replayLiveBackup) return;
  snapshot = replayLiveBackup.snapshot;
  boardPresentation.latest = replayLiveBackup.latest;
  replayLiveBackup = null;
  if ($("replay-preview-banner")) $("replay-preview-banner").hidden = true;
  render();
  toast("Returned to live market data.");
}
$("replay-preview-exit")?.addEventListener("click", exitReplayPreview);
window.addEventListener("orderbook-replay-inspect", (event) => {
  const { mode, targetView, symbol, stockDetail, board, date, hhmm } = event.detail || {};
  if (!board || !Array.isArray(board.stocks)) return;
  if (!replayLiveBackup) {
    replayLiveBackup = {
      snapshot: snapshot.slice(),
      latest: Array.isArray(boardPresentation.latest) ? boardPresentation.latest.slice() : [],
    };
  }
  const stocks = board.stocks.map((s) => (stockDetail && s.symbol === symbol ? stockDetail : s));
  snapshot = stocks;
  boardPresentation.latest = stocks;
  if ($("replay-preview-label")) {
    $("replay-preview-label").textContent = `Replay Preview: ${date} @ ${hhmm} IST (Zero Look-Ahead)`;
  }
  if ($("replay-preview-banner")) $("replay-preview-banner").hidden = false;
  if (mode === "board" && targetView) {
    navigate(targetView);
  } else if (mode === "stock" && symbol) {
    openStock(symbol);
  }
});

// Global 1-minute UI clock & animated circular countdown ring (active 9:00 AM - 4:00 PM IST, Mon-Fri)
(function initGlobalRefreshClock() {
  const CIRC = 69.115;
  let remaining = 60;
  const isAutoRefreshWindow = () => {
    const nowMs = yahooStatus?.serverTime
      ? Date.now() + (yahooStatus.serverTime - (yahooLastRead || Date.now()))
      : Date.now();
    const ist = new Date(nowMs + 19800000);
    const day = ist.getUTCDay();
    const min = ist.getUTCHours() * 60 + ist.getUTCMinutes();
    return day >= 1 && day <= 5 && min >= 540 && min < 960;
  };
  const drawRing = () => {
    const activeWindow = isAutoRefreshWindow();
    const btn = $("refresh-yahoo");
    const prog = $("refresh-ring-progress");
    const txt = $("refresh-ring-text");
    if (btn) {
      btn.classList.toggle("is-paused", !activeWindow);
      btn.title = activeWindow
        ? "Next auto-refresh countdown — click to refresh immediately"
        : "Auto-refresh paused (active 9:00 AM – 4:00 PM IST, Mon–Fri) — click to refresh manually";
    }
    if (prog) {
      prog.style.strokeDashoffset = activeWindow
        ? (CIRC * (1 - remaining / 60)).toFixed(2)
        : "0";
    }
    if (txt) txt.textContent = activeWindow ? String(remaining) : "⏸";
  };
  const flushBoard = () => {
    if (
      source === "yahoo" &&
      boardPresentation.state.pending > 0 &&
      !boardPresentation.state.manual
    ) {
      snapshot = boardPresentation.apply();
      terminalRevision++;
      render();
      window.dispatchEvent(new CustomEvent("orderbook-board"));
      window.dispatchEvent(new CustomEvent("orderbook-presentation"));
    }
  };
  window.OrderbookRefreshClock = {
    resetAndFlush() {
      remaining = 60;
      drawRing();
      flushBoard();
      window.dispatchEvent(new CustomEvent("orderbook-force-refresh"));
    },
    getRemaining: () => remaining,
  };
  drawRing();
  setInterval(() => {
    if (!isAutoRefreshWindow()) {
      remaining = 60;
      drawRing();
      return;
    }
    remaining -= 1;
    if (remaining <= 0) {
      remaining = 60;
      flushBoard();
      window.dispatchEvent(new CustomEvent("orderbook-minute-tick"));
    }
    drawRing();
  }, 1000);
})();

// Live IST clock updater so date & time never lag behind Updated timestamp
setInterval(() => {
  if (source !== "yahoo") return;
  const nowMs = yahooStatus?.serverTime
    ? Date.now() + (yahooStatus.serverTime - (yahooLastRead || Date.now()))
    : Date.now();
  const dEl = $("session-date");
  const tEl = $("session-time");
  if (dEl) dEl.textContent = formatDisplayDate(nowMs);
  if (tEl) tEl.textContent = timeLabel(nowMs) + " IST";
}, 10000);

// Universal inline stock search in the top session bar
(function initGlobalStockSearch() {
  const input = $("global-stock-search");
  const results = $("global-search-results");
  if (!input || !results) return;
  let activeIdx = 0;
  let matches = [];

  const getPool = () =>
    boardPresentation.latest?.length ? boardPresentation.latest : snapshot;

  function closeResults() {
    results.hidden = true;
    input.setAttribute("aria-expanded", "false");
  }

  function renderResults() {
    const q = input.value.trim().toLowerCase();
    if (!q) {
      matches = [];
      closeResults();
      return;
    }
    const pool = getPool();
    matches = pool
      .filter(
        (s) =>
          s.symbol.toLowerCase().includes(q) ||
          (s.name && s.name.toLowerCase().includes(q)) ||
          (s.sector && s.sector.toLowerCase().includes(q)),
      )
      .sort((a, b) => {
        const as = a.symbol.toLowerCase();
        const bs = b.symbol.toLowerCase();
        const aExact = as === q ? 2 : as.startsWith(q) ? 1 : 0;
        const bExact = bs === q ? 2 : bs.startsWith(q) ? 1 : 0;
        return bExact - aExact || as.localeCompare(bs);
      })
      .slice(0, 10);
    activeIdx = 0;
    if (!matches.length) {
      results.innerHTML = '<div class="gs-empty">No matching F&amp;O stocks</div>';
    } else {
      results.innerHTML = matches
        .map((s, i) => {
          const chg = Number(s.change || 0);
          const sign = chg >= 0 ? "+" : "";
          const clsName = chg >= 0 ? "is-pos" : "is-neg";
          return `<button type="button" class="gs-item${i === 0 ? " is-active" : ""}" role="option" aria-selected="${i === 0}" data-gs-idx="${i}"><span class="gs-sym">${escape(s.symbol)}</span><span class="gs-name">${escape(s.name || s.sector || "")}</span><span class="gs-chg ${clsName}">${sign}${chg.toFixed(2)}%</span></button>`;
        })
        .join("");
    }
    results.hidden = false;
    input.setAttribute("aria-expanded", "true");
  }

  function selectIdx(idx) {
    const item = matches[idx];
    if (!item) return;
    closeResults();
    input.value = "";
    const pool = getPool();
    openStock(item.symbol, {
      symbols: pool.map((s) => s.symbol),
      label: "Global search",
    });
  }

  function updateHighlight() {
    const items = results.querySelectorAll(".gs-item");
    items.forEach((el, i) => {
      const sel = i === activeIdx;
      el.classList.toggle("is-active", sel);
      el.setAttribute("aria-selected", String(sel));
      if (sel) el.scrollIntoView({ block: "nearest" });
    });
  }

  input.addEventListener("input", renderResults);
  input.addEventListener("focus", () => {
    if (input.value.trim()) renderResults();
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" && matches.length) {
      e.preventDefault();
      activeIdx = Math.min(matches.length - 1, activeIdx + 1);
      updateHighlight();
    } else if (e.key === "ArrowUp" && matches.length) {
      e.preventDefault();
      activeIdx = Math.max(0, activeIdx - 1);
      updateHighlight();
    } else if (e.key === "Enter" && matches.length) {
      e.preventDefault();
      selectIdx(activeIdx);
    } else if (e.key === "Escape") {
      closeResults();
      input.blur();
    }
  });
  results.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-gs-idx]");
    if (btn) selectIdx(Number(btn.dataset.gsIdx));
  });
  document.addEventListener("pointerdown", (e) => {
    if (!e.target.closest("#global-search-wrap")) closeResults();
  });
})();
