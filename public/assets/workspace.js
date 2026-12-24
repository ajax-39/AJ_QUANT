import { inspectionAttributes } from "./chart-inspection.js";
import { rankPositions, rankPositionNote } from "./rank-position.js";
import { istDate, istGreeting } from "./exchange-calendar.js";
import { patchMarkup } from "./render-utils.js";
import { derivativePanel } from "./derivative-panel.js";
import { explainRanking } from "./conviction.js";
import { sectorMetricValue } from "./sector-summary.js";
import { formatNumber } from "./format.js";
import { rankSectors } from "./sector-summary.js";
import { rankMovementText } from "./rank-movement.js";
import { summarizeSectors, visibleSectors } from "./sector-summary.js";
import { aggregateBars, vwapSeries, parseCSV } from "./engine.js";
import {
  journalStats,
  netTradePnL,
  normalizeJournalTrade,
} from "./journal-analytics.js";
import { homeMarket } from "./home-market.js";
import { createStockChart } from "./chart-loader.js";
import { openStockChartModal } from "./stock-chart-modal.js";
const $ = (id) => document.getElementById(id);
const esc = (v) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const num = (v, d = 2) => formatNumber(v || 0, d);
const cash = (v) => (v < 0 ? "−" : "") + "₹" + num(Math.abs(v));
const pct = (v) => (v >= 0 ? "+" : "") + num(v) + "%";
const cls = (v) => (v >= 0 ? "positive" : "negative");
const today = () => istDate();
const lessonData = [
  [
    "Read the terminal",
    "Start with market breadth and sector direction. Use the ranked board to shortlist stocks. A rank describes relative movement; it does not guarantee a profitable trade.",
  ],
  [
    "Order-block structure",
    "Our local detector works on completed five-minute candles. It selects the last opposite candle before a volume-confirmed break of recent structure. A later close through its far edge invalidates the zone.",
  ],
  [
    "VWAP and context",
    "VWAP weights each candle’s typical price by volume. Compare price and the setup’s direction with VWAP, nearby pivots and the session range.",
  ],
  [
    "Reading the levels",
    "Z is the estimated zone boundary. S and R labels identify support and resistance. Historical zones remain at their formation time. The local R:R uses the second target.",
  ],
  [
    "Position sizing",
    "Set capital, risk percentage, entry, invalidation and target in the stock detail view. Quantity is limited by both cash available and the risk budget.",
  ],
  [
    "Review the process",
    "Record entries, exits, fees and setup notes. Review net expectancy, drawdown and repeated mistakes over a useful sample of trades.",
  ],
  [
    "Data quality",
    "Yahoo provides latest available OHLCV snapshots here. Volume profiles are estimates from candles. Exchange depth, futures OI and bid/ask delta are unavailable.",
  ],
  [
    "A repeatable checklist",
    "Check the actual session date, market breadth, sector alignment, completed structure, invalidation and position size. Log the reason for taking or skipping the setup.",
  ],
];
function svgCurve(rows) {
  if (!rows.length)
    return '<div class="workspace-empty">Log a closed trade to build your equity curve.</div>';
  const all = [0, ...rows.flatMap((d) => [d.equity, d.drawdown])],
    lo = Math.min(...all),
    hi = Math.max(...all),
    span = hi - lo || 1,
    x = (i) => 35 + ((i + 1) / (rows.length + 1)) * 730,
    y = (v) => 170 - ((v - lo) / span) * 145;
  const points = (key) =>
    `M35 ${y(0)} ` + rows.map((d, i) => `L${x(i)} ${y(d[key])}`).join(" ");
  return `<svg class="equity-chart" viewBox="0 0 800 200" ${inspectionAttributes(
    rows.map((d, i) => [
      x(i),
      y(d.equity),
      d.date +
        " · equity " +
        cash(d.equity) +
        " · drawdown " +
        cash(d.drawdown) +
        " · net " +
        cash(d.pnl),
    ]),
    "Cumulative net P&L and drawdown",
  )}><line x1="35" y1="${y(0)}" x2="780" y2="${y(0)}" class="chart-grid"/><path d="${points("drawdown")}" class="drawdown-line"/><path d="${points("equity")}" class="equity-line"/>${rows.map((d, i) => `<circle class="equity-point" cx="${x(i)}" cy="${y(d.equity)}" r="4"><title>${esc(d.date)} · ${cash(d.equity)} cumulative · ${cash(d.pnl)} net</title></circle>`).join("")}<text x="8" y="20">${esc(cash(hi))}</text><text x="8" y="186">${esc(cash(lo))}</text><text x="35" y="198">${esc(rows[0].date)}</text><text x="660" y="198">${esc(rows.at(-1).date)}</text></svg><div class="chart-key"><span class="positive">━ Cumulative net P&L</span><span class="negative">━ Drawdown</span></div>`;
}
export function createWorkspace({ getState, actions: A }) {
  let active = "home",
    journalRange = "all",
    journalSide = "all",
    journalQuery = "",
    journalFrom = "",
    journalTo = "",
    month = today().slice(0, 7),
    sectorsExpanded = false,
    sectorMetric = "change",
    journalPage = 1,
    journalSort = "date",
    homeSummaryData = null,
    homeSummaryFetching = false,
    alertsData = null,
    alertsDate = "",
    alertsFetching = false;
  const homeRankState = new Map();
  const formatRankTime = (ms) =>
    ms
      ? new Date(ms).toLocaleTimeString("en-IN", {
          timeZone: "Asia/Kolkata",
          hour: "2-digit",
          minute: "2-digit",
          hour12: true,
        }).toUpperCase()
      : "—";
  function updateHomeRankTracker(summary) {
    if (!summary?.engines) return;
    const now = Date.now();
    for (const [engId, eng] of Object.entries(summary.engines)) {
      for (const side of ["bullish", "bearish"]) {
        for (const row of eng[side] || []) {
          const k = `${engId}|${side}|${row.symbol}`;
          const prev = homeRankState.get(k);
          if (!prev) {
            homeRankState.set(k, {
              rank: row.rank,
              delta: null,
              updatedAt: row.lastCandleAt || summary.asOf || now,
            });
          } else if (prev.rank !== row.rank) {
            homeRankState.set(k, {
              rank: row.rank,
              delta: prev.rank - row.rank,
              updatedAt: now,
            });
          }
        }
      }
    }
  }
  async function loadHomeSummary(force = false) {
    if (homeSummaryFetching || !A.getHomeSummary) return;
    homeSummaryFetching = true;
    try {
      const data = await A.getHomeSummary({ force });
      if (data) {
        homeSummaryData = data;
        updateHomeRankTracker(data);
        if (active === "home") renderHome();
      }
    } catch {
      // Fallback gracefully if summary unavailable
    } finally {
      homeSummaryFetching = false;
    }
  }

  const preferences = () =>
    A.read("preferences", {
      name: "Trader",
      timeframe: 5,
      capital: 100000,
      risk: 1,
    });
  $("journal-controls").innerHTML =
    `<div class="journal-filter-row"><label class="journal-field">Period<select id="journal-range" aria-label="Journal period"><option value="all">All time</option><option value="month">This month</option><option value="30">Last 30 days</option><option value="fy">This FY</option><option value="custom">Custom dates</option></select></label><label class="journal-field journal-date">From<input id="journal-from" aria-label="Journal from date" type="date"></label><label class="journal-field journal-date">To<input id="journal-to" aria-label="Journal to date" type="date"></label><label class="journal-field">Side<select id="journal-side" aria-label="Journal side"><option value="all">All sides</option><option value="long">Long</option><option value="short">Short</option></select></label><label class="journal-field journal-search">Search<input id="journal-search" aria-label="Search journal" type="search" placeholder="Stock or setup"></label><label class="button small subtle" for="journal-import">Import CSV<input id="journal-import" type="file" accept=".csv,text/csv" hidden></label></div>`;
  const homeRoot = $("home-view"),
    homeSkeleton = homeRoot.querySelector(".home-loading")?.outerHTML;
  homeMarket.bind(homeRoot);
  $("journal-controls").insertAdjacentHTML(
    "beforeend",
    '<div class="journal-page-controls"><label>Sort <select id="journal-sort" aria-label="Sort journal"><option value="date">Newest first</option><option value="pnl">Net P&L</option><option value="symbol">Stock name</option></select></label><span id="journal-page"></span><button class="button small subtle" id="journal-prev">Previous page</button><button class="button small subtle" id="journal-next">Next page</button></div>',
  );
  const tradeView = document.createElement("dialog");
  tradeView.id = "journal-trade-view";
  tradeView.className = "small-dialog";
  document.body.appendChild(tradeView);
  let preview = null,
    previewChart = null,
    previewSymbol = "",
    previewTimer = null,
    previewContext = null;
  function homePickContext(row) {
    const side = row.closest(".picks");
    return {
      symbols: [...side.querySelectorAll("a.pick[data-sym]")].map(
        (el) => el.dataset.sym,
      ),
      label: side.classList.contains("bull")
        ? "Home · Top bullish"
        : "Home · Top bearish",
    };
  }
  function hidePreview() {
    clearTimeout(previewTimer);
    if (preview) preview.hidden = true;
    window.dispatchEvent(
      new CustomEvent("orderbook-home-preview", { detail: { symbol: null } }),
    );
  }
  function showPreview(row, touch = false, refresh = false) {
    if (!touch && !matchMedia("(hover:hover)").matches) return;
    clearTimeout(previewTimer);
    const stock = getState().snapshot.find((s) => s.symbol === row.dataset.sym);
    if (!stock) return;
    previewContext = homePickContext(row);
    window.dispatchEvent(
      new CustomEvent("orderbook-home-preview", {
        detail: { symbol: stock.symbol },
      }),
    );
    if (!preview) {
      preview = document.createElement("aside");
      preview.hidden = true;
      preview.className = "home-stock-preview";
      preview.setAttribute("aria-label", "Stock preview");
      document.body.appendChild(preview);
      preview.tabIndex = 0;
      preview.setAttribute("role", "link");
      preview.addEventListener("click", (e) => {
        e.stopPropagation();
        if (e.target.closest("[data-preview-close]")) {
          hidePreview();
          return;
        }
        if (previewSymbol) {
          hidePreview();
          A.openStock(previewSymbol, previewContext);
        }
      });
      preview.addEventListener("keydown", (e) => {
        if (e.target.closest("[data-preview-close]")) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          hidePreview();
          A.openStock(previewSymbol, previewContext);
        }
      });
      preview.addEventListener("pointerenter", () =>
        clearTimeout(previewTimer),
      );
      preview.addEventListener("pointerleave", () => {
        previewTimer = setTimeout(hidePreview, 160);
      });
    }
    const markup = `<div class="preview-head"><div><b>${esc(stock.symbol)}</b><span>${esc(stock.name)}</span></div><strong class="${cls(stock.change)}">${pct(stock.change)}</strong><button type="button" class="icon-button" data-preview-close aria-label="Close preview">×</button></div><dl class="preview-stats"><div><dt>PRICE</dt><dd>${cash(stock.price)}</dd></div><div><dt>RANK</dt><dd>#${stock.rank || "—"} ${rankMovementText(stock)}</dd></div><div><dt>VWAP</dt><dd>${cash(stock.vwap)}</dd></div><div><dt>CONVICTION</dt><dd>${stock.score}</dd></div><div><dt>OB</dt><dd>${stock.zone ? num(stock.zone.low) + "–" + num(stock.zone.high) : "No active zone"}</dd></div><div><dt>R:R</dt><dd>${stock.rr ? "1:" + num(stock.rr, 1) : "—"}</dd></div><div><dt>STOP</dt><dd>${stock.stop == null ? "—" : cash(stock.stop)}</dd></div><div><dt>T1 / T2</dt><dd>${stock.target1 == null ? "—" : num(stock.target1) + " / " + num(stock.target2)}</dd></div></dl><p class="rank-position-note" ${rankPositionNote(stock.symbol) ? "" : "hidden"}>${esc(rankPositionNote(stock.symbol))}</p><div class="preview-chart"></div>`;
    if (previewSymbol !== stock.symbol) {
      previewChart?.remove();
      previewChart = null;
      preview.innerHTML = markup;
      previewSymbol = stock.symbol;
    } else {
      const fragment = document.createElement("template");
      fragment.innerHTML = markup;
      for (const selector of [
        ".preview-head",
        ".preview-stats",
        ".rank-position-note",
      ])
        preview
          .querySelector(selector)
          .replaceWith(fragment.content.querySelector(selector));
    }
    preview.dataset.symbol = stock.symbol;
    const rect = row.getBoundingClientRect(),
      width = Math.min(460, innerWidth - 24),
      height = Math.min(510, innerHeight - 24);
    preview.style.width = width + "px";
    if (!refresh)
      preview.style.left =
        Math.min(
          innerWidth - width - 12,
          Math.max(12, rect.left + rect.width / 2 - width / 2),
        ) + "px";
    if (!refresh)
      preview.style.top =
        Math.max(12, Math.min(rect.bottom + 8, innerHeight - height - 12)) +
        "px";
    preview.hidden = false;
    preview.style.top =
      Math.max(
        12,
        Math.min(
          parseFloat(preview.style.top),
          innerHeight - preview.offsetHeight - 12,
        ),
      ) + "px";
    if (!previewChart)
      previewChart = createStockChart(preview.querySelector(".preview-chart"));
    previewChart.update(stock, {
      timeframe: 5,
      showVWAP: true,
      showZones: true,
      showVolume: false,
    });
  }
  homeRoot.addEventListener("change", (e) => {
    if (e.target.matches("[data-sector-metric]")) {
      sectorMetric = e.target.value;
      renderHome();
    }
  });
  homeRoot.addEventListener("pointerover", (e) => {
    const row = e.target.closest("a.pick[data-sym]");
    if (row && !e.target.closest(".pk-ch")) {
      clearTimeout(previewTimer);
      previewTimer = setTimeout(() => showPreview(row), 90);
    }
  });
  homeRoot.addEventListener("pointerout", (e) => {
    const to = e.relatedTarget;
    if (to && (preview?.contains(to) || to.closest?.("#home-view a.pick")))
      return;
    previewTimer = setTimeout(hidePreview, 180);
  });
  document.addEventListener("pointerdown", (e) => {
    if (
      preview &&
      !preview.hidden &&
      !preview.contains(e.target) &&
      !e.target.closest("#home-view a.pick")
    )
      hidePreview();
  });
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape") hidePreview();
  });
  window.addEventListener("resize", hidePreview);
  function filteredJournal() {
    let from = journalRange === "custom" ? journalFrom : "",
      to = journalRange === "custom" ? journalTo : "",
      date = today();
    if (journalRange === "month") {
      from = date.slice(0, 7) + "-01";
      to = date;
    }
    if (journalRange === "30") {
      from = new Date(Date.parse(date + "T12:00:00Z") - 29 * 86400000)
        .toISOString()
        .slice(0, 10);
      to = date;
    }
    if (journalRange === "fy") {
      from =
        Number(date.slice(0, 4)) -
        (Number(date.slice(5, 7)) < 4 ? 1 : 0) +
        "-04-01";
      to = date;
    }
    return getState().journal.filter((t) => {
      const day = t.to || t.from;
      return (
        (!from || day >= from) &&
        (!to || day <= to) &&
        (journalSide === "all" || t.side === journalSide) &&
        (!journalQuery ||
          [t.symbol, t.setup, t.notes]
            .join(" ")
            .toLowerCase()
            .includes(journalQuery))
      );
    });
  }
  function journalRows() {
    const rows = [...filteredJournal()].sort((a, b) =>
      journalSort === "symbol"
        ? a.symbol.localeCompare(b.symbol)
        : journalSort === "pnl"
          ? (netTradePnL(b) ?? -Infinity) - (netTradePnL(a) ?? -Infinity)
          : (b.to || b.from).localeCompare(a.to || a.from),
    );
    journalPage = Math.max(
      1,
      Math.min(journalPage, Math.ceil(rows.length / 25) || 1),
    );
    return rows.slice((journalPage - 1) * 25, journalPage * 25);
  }
  function renderHome() {
    homeRoot.setAttribute(
      "aria-busy",
      String(!getState().snapshot.length && !getState().error),
    );
    if (!getState().snapshot.length && !getState().market?.length) {
      const state = getState(),
        unavailable =
          state.error ||
          (state.status?.finishedAt &&
            !state.status?.refreshing &&
            !state.status?.available),
        key = unavailable ? "unavailable" : "loading";
      if (!unavailable && homeRoot.querySelector(".home-loading")) {
        homeRoot.dataset.emptyState = key;
        return;
      }
      if (!unavailable && homeSkeleton) {
        homeRoot.dataset.emptyState = key;
        homeRoot.innerHTML = homeSkeleton;
        return;
      }
      if (homeRoot.dataset.emptyState !== key) {
        homeRoot.dataset.emptyState = key;
        homeRoot.innerHTML =
          '<div class="loading-workspace" role="status"><h2>' +
          (unavailable ? "Market data unavailable" : "Your market workspace") +
          "</h2><p>" +
          (unavailable
            ? "Use Data source to import a session, choose the sample, or retry Yahoo Finance."
            : "Waiting for the latest available session. Scan progress appears above.") +
          "</p>" +
          (unavailable ? "" : '<div class="loading-placeholder"></div>') +
          "</div>";
      }
      return;
    }
    delete homeRoot.dataset.emptyState;
    const expanded = new Set(
      [...homeRoot.querySelectorAll("details.home-sector[open]")].map(
        (e) => e.dataset.sectorName,
      ),
    );
    const state = getState(),
      { journal, source, status } = state,
      rankingPending = !state.snapshot.length,
      snapshot = rankingPending
        ? state.market.map((stock) => {
            const first = stock.bars[0],
              last = stock.bars.at(-1);
            return {
              ...stock,
              price: last.close,
              change: (last.close / stock.previousClose - 1) * 100,
              direction: last.close >= first.open ? "bullish" : "bearish",
              directionalStrength: stock.averageDailyMove
                ? (last.close - first.open) / stock.averageDailyMove
                : null,
            };
          })
        : state.snapshot,
      stats = journalStats(journal),
      up = snapshot.filter((s) => s.direction === "bullish"),
      down = snapshot.filter((s) => s.direction === "bearish"),
      depth = (side) => {
        const bins = Array(101).fill(0);
        for (const s of side)
          bins[
            Math.min(
              100,
              Math.floor(
                Math.max(0, s.direction === "bullish" ? s.change : -s.change) *
                  10,
              ),
            )
          ]++;
        return bins;
      };
    const summary = {
        bullish: up.length,
        bearish: down.length,
        depth: { bull: depth(up), bear: depth(down) },
      },
      st = {
        state: status?.marketHours ? "open" : "closed",
        label:
          status?.session?.label ||
          (status?.marketHours
            ? "Market session"
            : "Market closed · last available session"),
      },
      ctx = { first: false, live: false, prev: {}, locked: false };
    const asPick = (s) => {
      const bars = aggregateBars(s.bars, 5),
        bp = (p) => Math.round((p / s.previousClose - 1) * 10000);
      return {
        symbol: s.symbol,
        name: s.name,
        sector: s.sector,
        chg: s.change,
        rank: s.leaderRank || s.rank,
        confirmed: !!s.zone,
        spark: bars.map((b) => b.close),
        ltp: s.price,
        chart: s.zone
          ? {
              q: bars.flatMap((b) => [
                bp(b.open),
                bp(b.high),
                bp(b.low),
                bp(b.close),
              ]),
              vw: vwapSeries(bars).map(bp),
              z: [bp(s.zone.low), bp(s.zone.high)],
              b: Math.max(
                0,
                bars.findIndex((b) => b.time >= s.zone.time),
              ),
            }
          : null,
      };
    };
    const picks = (direction) => {
      const candidates = snapshot.filter((s) => s.direction === direction);
      return rankPositions
        .order(
          "home-" + direction,
          candidates
            .filter((s) => s.leader)
            .sort((a, b) => a.leaderRank - b.leaderRank),
          { candidates, limit: 3, rank: (s) => s.leaderRank || 0 },
        )
        .map(asPick);
    };
    const buy = picks("bullish"),
      sell = picks("bearish");
    ctx.scale = homeMarket.pickScale(buy, sell);
    const sectors = rankSectors(summarizeSectors(snapshot), sectorMetric),
      shown = visibleSectors(sectors, sectorsExpanded);
    const rev = getState().status?.revision ?? snapshot[0]?.lastCandleAt ?? 0;
    if (
      A.getHomeSummary &&
      (!homeSummaryData || homeSummaryData.revision !== rev)
    ) {
      loadHomeSummary(false);
    }
    const engineOrder = ["orderblock", "tredye", "blockradar", "market-lab"];
    const fallbackOb = {
      id: "orderblock",
      name: "OrderBlock",
      view: "terminal",
      scoreLabel: "Conviction",
      bullish: snapshot
        .filter((s) => s.direction === "bullish" && s.rank > 0)
        .sort((a, b) => a.rank - b.rank)
        .slice(0, 5),
      bearish: snapshot
        .filter((s) => s.direction === "bearish" && s.rank > 0)
        .sort((a, b) => a.rank - b.rank)
        .slice(0, 5),
    };
    const renderEngineCard = (engId) => {
      const eng =
        homeSummaryData?.engines?.[engId] ||
        (engId === "orderblock"
          ? fallbackOb
          : {
              id: engId,
              name:
                engId === "tredye"
                  ? "Tredye"
                  : engId === "blockradar"
                    ? "BlockRadar"
                    : "Market Lab",
              view: engId === "market-lab" ? "marketlab" : engId,
              scoreLabel: "Score",
              bullish: [],
              bearish: [],
            });
      const renderRows = (rows, side) =>
        rows.length
          ? rows
              .map((r) => {
                const tr = homeRankState.get(`${engId}|${side}|${r.symbol}`);
                const delta = tr?.delta;
                const moveDir =
                  delta == null || delta === 0
                    ? "flat"
                    : delta > 0
                      ? "up"
                      : "down";
                const moveBadge =
                  moveDir === "flat"
                    ? '<span class="hr-move flat">—</span>'
                    : moveDir === "up"
                      ? `<span class="hr-move up">▲${delta}</span>`
                      : `<span class="hr-move down">▼${Math.abs(delta)}</span>`;
                const timeStr = formatRankTime(
                  tr?.updatedAt || r.lastCandleAt || homeSummaryData?.asOf,
                );
                return `<button type="button" class="home-rank-card ${side}" data-open-stock="${esc(r.symbol)}" data-rank-move="${moveDir}" data-rank="${r.rank}"><span class="hr-rank">#${r.rank}</span>${moveBadge}<b class="hr-sym">${esc(r.symbol)}</b><strong class="hr-chg ${cls(r.change)}">${pct(r.change)}</strong><span class="hr-time">${esc(timeStr)}</span></button>`;
              })
              .join("")
          : engId === "orderblock" && homeSummaryData?.orderblockDebug
            ? `<p class="muted pick-none">Waiting… (${homeSummaryData.orderblockDebug.available}/${homeSummaryData.orderblockDebug.total} available${homeSummaryData.orderblockDebug.reasons?.[0]?.reason ? " · " + esc(homeSummaryData.orderblockDebug.reasons[0].reason) : ""})</p>`
            : '<p class="muted pick-none">Waiting…</p>';
      return `<article class="workspace-card home-engine-panel" data-engine-card="${esc(engId)}"><header class="home-engine-head"><h3>${esc(eng.name)}</h3><button type="button" class="text-button hr-open-btn" data-navigate="${esc(eng.view)}">Open ↗</button></header><div class="home-engine-cols"><div class="home-engine-col bull"><div class="home-col-head"><h4>Bullish (${(eng.bullish || []).length})</h4><button type="button" class="home-copy-btn" data-home-copy="engine:${esc(engId)}:bullish" title="Copy Bullish Top 5 symbols for TradingView">📋</button></div><div class="home-rank-list">${renderRows(eng.bullish || [], "bullish")}</div></div><div class="home-engine-col bear"><div class="home-col-head"><h4>Bearish (${(eng.bearish || []).length})</h4><button type="button" class="home-copy-btn" data-home-copy="engine:${esc(engId)}:bearish" title="Copy Bearish Top 5 symbols for TradingView">📋</button></div><div class="home-rank-list">${renderRows(eng.bearish || [], "bearish")}</div></div></div></article>`;
    };
    const conf4 = homeSummaryData?.confluence4 || { bullish: [], bearish: [] };
    const first10 = homeSummaryData?.firstTop10 || { bullish: [], bearish: [] };
    const renderConf4Rows = (list, side, timeField, emptyMsg) =>
      list.length
        ? list
            .map(
              (r) =>
                `<button type="button" class="home-conf4-row ${side}" data-open-stock="${esc(r.symbol)}" data-all4-ts="${r.allFourTs ?? ""}" data-side="${side === "bullish" ? "BULL" : "BEAR"}"><span class="hr-time">${esc(r[timeField] || "—")}</span><b class="hr-sym">${esc(r.symbol)}</b><span class="home-sec-col">${esc(r.sector || "—")}</span><strong class="hr-chg ${cls(r.change)}">${pct(r.change)}</strong></button>`,
            )
            .join("")
        : `<p class="muted pick-none">${emptyMsg}</p>`;
    const renderConf4Buckets = (list, side) => {
      const all4Rows = list
        .filter((r) => r.allFourTs != null)
        .sort((a, b) => b.allFourTs - a.allFourTs || a.symbol.localeCompare(b.symbol));
      const orbRows = list
        .filter((r) => r.orbBreakoutTs != null)
        .sort((a, b) => b.orbBreakoutTs - a.orbBreakoutTs || a.symbol.localeCompare(b.symbol));
      const pdhlRows = list
        .filter((r) => r.pdhlBreakoutTs != null)
        .sort((a, b) => b.pdhlBreakoutTs - a.pdhlBreakoutTs || a.symbol.localeCompare(b.symbol));
      const allRows = list;
      const buckets = [
        { key: "all4", title: "All 4 Ready (≤ 1PM)", rows: all4Rows, timeField: "allFourTimeIst", empty: "No All 4 Ready stocks yet…" },
        { key: "orb", title: "30M / 1H ORB Breakout (≤ 1PM)", rows: orbRows, timeField: "orbBreakoutTimeIst", empty: "No ORB breakouts yet…" },
        { key: "pdhl", title: "PDHL Breakout (≤ 1PM)", rows: pdhlRows, timeField: "pdhlBreakoutTimeIst", empty: "No PDHL breakouts yet…" },
        { key: "all", title: "All 4/4 Stocks", rows: allRows, timeField: "firstTimeIst", empty: "No 4/4 Confluence yet…" },
      ];
      return buckets
        .map(
          (b) => `
            <div class="home-conf4-sub">
              <div class="home-conf4-subhead">
                <span>${b.title}</span>
                <span class="home-conf4-submeta">
                  <span>${b.rows.length}</span>
                  <button type="button" class="home-copy-btn" data-home-copy="conf4:${side}:${b.key}" title="Copy ${esc(b.title)} symbols for TradingView">📋</button>
                </span>
              </div>
              <div class="home-rank-list home-scroll-5">${renderConf4Rows(b.rows, side, b.timeField, b.empty)}</div>
            </div>`,
        )
        .join("");
    };
    const renderFirst10Rows = (list, side) =>
      list.length
        ? list
            .map(
              (r) =>
                `<button type="button" class="home-first10-row with-sector ${side}" data-open-stock="${esc(r.symbol)}"><span class="hr-time">${esc(r.firstTimeIst)}</span><span class="hf-eng">${esc(r.spotterName)}</span><b class="hr-sym">${esc(r.symbol)}</b><span class="home-sec-col">${esc(r.sector || "—")}</span><strong class="hr-chg ${cls(r.change)}">${pct(r.change)}</strong></button>`,
            )
            .join("")
        : '<p class="muted pick-none">Waiting for Top 10 entries…</p>';

    const conf4Section = `
      <section class="workspace-card home-tracker-panel" aria-label="4/4 Confluence Leaders">
        <header class="home-engine-head">
          <h3>4/4 Confluence Leaders <small class="muted">(Top 10 in All 4 Engines · 1m)</small></h3>
        </header>
        <div class="home-engine-cols">
          <div class="home-engine-col bull">
            <div class="home-col-head">
              <h4>Bullish Leaders (${conf4.bullish.length})</h4>
            </div>
            ${renderConf4Buckets(conf4.bullish, "bullish")}
          </div>
          <div class="home-engine-col bear">
            <div class="home-col-head">
              <h4>Bearish Leaders (${conf4.bearish.length})</h4>
            </div>
            ${renderConf4Buckets(conf4.bearish, "bearish")}
          </div>
        </div>
      </section>`;

    const first10Section = `
      <section class="workspace-card home-tracker-panel" aria-label="Top 10 First Entry Log">
        <header class="home-engine-head">
          <h3>Top-10 First Entry Log <small class="muted">(First Engine Appearance)</small></h3>
        </header>
        <div class="home-engine-cols">
          <div class="home-engine-col bull">
            <div class="home-col-head">
              <h4>Bullish (${first10.bullish.length})</h4>
              <button type="button" class="home-copy-btn" data-home-copy="first10:bullish" title="Copy Bullish symbols for TradingView">📋</button>
            </div>
            <div class="home-rank-list home-scroll-5">${renderFirst10Rows(first10.bullish, "bullish")}</div>
          </div>
          <div class="home-engine-col bear">
            <div class="home-col-head">
              <h4>Bearish (${first10.bearish.length})</h4>
              <button type="button" class="home-copy-btn" data-home-copy="first10:bearish" title="Copy Bearish symbols for TradingView">📋</button>
            </div>
            <div class="home-rank-list home-scroll-5">${renderFirst10Rows(first10.bearish, "bearish")}</div>
          </div>
        </div>
      </section>`;

    const markup = `<div class="home-heading"></div><div class="home home-v2">${conf4Section}${first10Section}<section class="home-engines-grid" id="home-engines-grid" aria-label="4-Engine Live Top 5 Summary">${engineOrder.map(renderEngineCard).join("")}</section><section class="workspace-card home-sectors"><div class="section-head"><div><h3>Sectors now</h3><label class="sector-ranking-label">Rank by <select data-sector-metric aria-label="Sector ranking metric"><option value="change" ${sectorMetric === "change" ? "selected" : ""}>Mean return</option><option value="median" ${sectorMetric === "median" ? "selected" : ""}>Median return</option><option value="strength" ${sectorMetric === "strength" ? "selected" : ""}>Normalized strength</option></select></label><p>${sectors.length} sectors · F&O stock breadth${getState().status?.coverage ? ` · ${getState().status.coverage.available}/${getState().status.coverage.eligible} stocks${getState().status.coverage.complete ? " · complete" : " · PARTIAL COVERAGE"}` : ""}</p></div><button class="text-button" data-expand-sectors>${sectorsExpanded ? "Show strongest and weakest" : "View all sectors"}</button></div><p class="sector-method" data-sector-method>${sectorMetric === "strength" ? "Mean signed move from open ÷ average daily range; missing baselines excluded." : sectorMetric === "median" ? "Median member return vs previous close; less affected by an outlier." : "Equal-weight mean member return vs previous close."} Sorted highest first. UP/DOWN follows the majority of advancing/declining stocks; unchanged stocks do not vote.</p><div class="sector-summary"><span class="positive">${sectors.filter((s) => s.direction === "UP").length} UP</span><span class="negative">${sectors.filter((s) => s.direction === "DOWN").length} DOWN</span></div>${shown.map((s) => `<details class="home-sector" data-sector-name="${esc(s.name)}" data-change="${s.change}" data-metric-value="${sectorMetricValue(s, sectorMetric) ?? ""}" data-breadth-direction="${s.direction}"><summary><b class="sector-name">${esc(s.name)}<small>${s.count} stocks${s.unknown ? " · " + s.unknown + " unmeasured" : ""}</small></b><span class="sector-meter ${s.direction.toLowerCase()}"><i style="width:${(Math.max(s.up, s.down) / s.count) * 100}%"></i></span><strong class="sector-direction ${s.direction === "UP" ? "positive" : s.direction === "DOWN" ? "negative" : "muted"}" title="${s.up} UP · ${s.down} DOWN · ${s.flat} unchanged">${s.direction}</strong><span class="sector-breadth">${s.up} UP / ${s.down} DOWN</span><strong class="${sectorMetricValue(s, sectorMetric) == null ? "muted" : cls(sectorMetricValue(s, sectorMetric))}">${sectorMetricValue(s, sectorMetric) == null ? "—" : sectorMetric === "strength" ? num(s.strength, 2) + "×" : pct(sectorMetricValue(s, sectorMetric))}</strong></summary><div class="sector-members">${s.members.map((s) => `<button class="text-button" ${rankingPending ? 'disabled title="Full chart candles are loading"' : ""} data-open-stock="${esc(s.symbol)}">${esc(s.symbol)} <span class="${cls(s.change)}">${pct(s.change)}</span></button>`).join("")}</div></details>`).join("")}</section></div>`;
    const heading = homeRoot.querySelector(":scope > .home-heading"),
      current = homeRoot.querySelector(":scope > .home");
    if (heading && current) {
      const fragment = document.createElement("template");
      fragment.innerHTML = markup;
      const nextHeading = fragment.content.querySelector(".home-heading");
      if (heading.innerHTML !== nextHeading.innerHTML)
        heading.innerHTML = nextHeading.innerHTML;
      patchMarkup(current, fragment.content.querySelector(".home").innerHTML);
    } else homeRoot.innerHTML = markup;
    for (const detail of homeRoot.querySelectorAll("details.home-sector"))
      detail.open = expanded.has(detail.dataset.sectorName);
    if (preview && !preview.hidden) {
      const row = [...homeRoot.querySelectorAll("a.pick[data-sym]")].find(
        (r) => r.dataset.sym === previewSymbol,
      );
      if (row) showPreview(row, true, true);
      else hidePreview();
    }
  }
  function calendar(stats) {
    const [year, m] = month.split("-").map(Number),
      first = new Date(Date.UTC(year, m - 1, 1)),
      count = new Date(Date.UTC(year, m, 0)).getUTCDate(),
      days = new Map(stats.days.map((d) => [d.date, d]));
    return `<div class="calendar-heading"><h3>P&L calendar</h3><input type="month" id="journal-month" aria-label="Calendar month" value="${month}"></div><div class="pnl-calendar">${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => `<span class="calendar-weekday">${d}</span>`).join("")}${"<span></span>".repeat(first.getUTCDay())}${Array.from(
      { length: count },
      (_, i) => {
        const date = month + "-" + String(i + 1).padStart(2, "0"),
          d = days.get(date);
        return `<button class="calendar-day ${d ? (d.pnl >= 0 ? "won" : "lost") : ""}" data-journal-day="${date}" title="${date}: ${d ? cash(d.pnl) + " · " + d.count + " trades" : "No closed trades"}"><span>${i + 1}</span>${d ? `<b>${cash(d.pnl)}</b><small>${d.count} trade${d.count === 1 ? "" : "s"}</small>` : ""}</button>`;
      },
    ).join("")}</div>`;
  }
  function renderJournalAnalytics() {
    const total = filteredJournal().length,
      pages = Math.ceil(total / 25) || 1;
    $("journal-page").textContent =
      `${total} trades · page ${journalPage}/${pages}`;
    $("journal-prev").disabled = journalPage <= 1;
    $("journal-next").disabled = journalPage >= pages;
    const stats = journalStats(filteredJournal());
    $("journal-analytics").innerHTML = `<div class="analytics-metrics">${[
      [
        "Profit factor",
        stats.profitFactor === Infinity
          ? "∞"
          : stats.profitFactor == null
            ? "—"
            : num(stats.profitFactor),
      ],
      ["Expectancy", cash(stats.expectancy)],
      ["Avg win / loss", cash(stats.avgWin) + " / " + cash(stats.avgLoss)],
      ["Max drawdown", cash(stats.maxDrawdown)],
      [
        "Current streak",
        stats.streak > 0
          ? stats.streak + " wins"
          : stats.streak < 0
            ? -stats.streak + " losses"
            : "—",
      ],
      ["Fees & charges", cash(stats.fees)],
    ]
      .map(
        ([label, value]) =>
          `<div class="workspace-card"><span class="eyebrow">${label}</span><strong>${value}</strong></div>`,
      )
      .join(
        "",
      )}</div><div class="journal-analysis-grid"><section class="workspace-card"><h3>Equity & drawdown</h3>${svgCurve(stats.curve)}<div class="side-summary"><span>Long <b class="${cls(stats.long)}">${cash(stats.long)}</b></span><span>Short <b class="${cls(stats.short)}">${cash(stats.short)}</b></span></div></section><section class="workspace-card">${calendar(stats)}</section><section class="workspace-card"><h3>By setup</h3>${stats.setups.length ? stats.setups.map((s) => `<div class="breakdown-row"><span>${esc(s.name)} <small>${s.count} trades</small></span><strong class="${cls(s.pnl)}">${cash(s.pnl)}</strong></div>`).join("") : '<p class="muted">Closed trades build this breakdown.</p>'}</section><section class="workspace-card"><h3>Best & worst day</h3><div class="breakdown-row"><span>Best day <small>${stats.best?.date || "—"}</small></span><strong class="positive">${stats.best ? cash(stats.best.pnl) : "—"}</strong></div><div class="breakdown-row"><span>Worst day <small>${stats.worst?.date || "—"}</small></span><strong class="negative">${stats.worst ? cash(stats.worst.pnl) : "—"}</strong></div><p class="muted">Net results after recorded fees. No broker synchronization.</p></section></div>`;
  }
  function renderSettings() {
    const p = preferences();
    $("settings-view").innerHTML =
      `<div class="section-head"><div><h2>Settings</h2><p>Preferences sync privately with your account.</p></div></div><form id="preferences-form" class="workspace-card settings-form"><header class="settings-section-heading"><h3>Workspace preferences</h3><p>Choose how your workspace and risk defaults behave.</p></header><div class="form-grid"><label>Display name<input name="name" value="${esc(p.name || "Trader")}" maxlength="60"></label><label>Chart timeframe<select name="timeframe">${[1, 5, 15, 30].map((t) => `<option value="${t}" ${Number(p.timeframe) === t ? "selected" : ""}>${t} minutes</option>`).join("")}</select></label><label>Default capital ₹<input name="capital" type="number" min="1" value="${Number(p.capital) || 100000}" required></label><label>Risk per trade %<input name="risk" type="number" min=".01" max="100" step="any" value="${Number(p.risk) || 1}" required></label><label>Colour theme<select name="theme"><option value="dark" ${document.documentElement.dataset.theme === "dark" ? "selected" : ""}>Dark</option><option value="light" ${document.documentElement.dataset.theme === "light" ? "selected" : ""}>Light</option></select></label></div><button class="button primary" type="submit">Save preferences</button></form>`;
  }
  function renderFeedback() {
    $("feedback-view").innerHTML =
      `<div class="section-head"><div><h2>Feedback</h2><p>Capture a reproducible issue or an idea.</p></div></div><form id="feedback-form" class="workspace-card settings-form"><div class="form-grid"><label>Category<select name="category"><option>Bug</option><option>Feature idea</option><option>Data issue</option></select></label><label>Title<input name="title" maxlength="150" required></label><label class="full">Details<textarea name="body" rows="6" maxlength="8000" required></textarea></label></div><button class="button primary" type="submit">Download feedback report</button><p class="muted">This creates a local file. It does not send a message.</p></form>`;
  }
  function renderStockAnalysis(s) {
    const explanation = explainRanking(s, getState().snapshot),
      score = s.conviction;
    const checks = explanation.checks
      .map((check) => {
        const state =
          check.pass == null ? "unknown" : check.pass ? "pass" : "fail";
        return (
          '<li class="check-' +
          state +
          '" data-check="' +
          check.id +
          '"><span class="check-state">' +
          (state === "unknown"
            ? "Unconfirmed"
            : state === "pass"
              ? "Pass"
              : "Not met") +
          "</span><div><b>" +
          esc(check.label) +
          "</b><p>" +
          esc(check.note) +
          "</p></div></li>"
        );
      })
      .join("");
    const points = score
      ? score.components
          .map(
            (part) =>
              "<li><div><b>" +
              esc(part.label) +
              "</b><span>" +
              (part.available
                ? num(part.points, 1) + " / " + num(part.max, 1) + " pts"
                : "Unavailable") +
              '</span></div><div class="conviction-meter" aria-hidden="true"><i style="width:' +
              Math.max(0, Math.min(100, (part.points / part.max) * 100)) +
              '%"></i></div></li>',
          )
          .join("")
      : "";
    $("detail-analysis").innerHTML =
      `<section id="conviction-explanation" class="conviction-explanation" tabindex="-1" aria-label="Why this stock ranks here"><header><div><span class="eyebrow">WHY THIS STOCK RANKS HERE</span><h3>Conviction <strong>${s.score} / 99</strong></h3></div><span class="small-label">OHLCV SCORE</span></header><p>${esc(explanation.rankNote)}</p><p class="pick-explanation">${esc(explanation.selection)}</p><div class="conviction-grid"><div><h4>Score contributions</h4><ul class="conviction-points">${points}</ul><p class="conviction-note">${score?.choppy ? "Choppiness overrides the contributions and sets the score to zero." : "Contributions are summed, capped at 99 and rounded."} Session direction compares price with the open. Quoted return compares price with the previous close. Rank and conviction are separate measures; the score is not a probability of profit.</p></div><div><h4>Setup evidence</h4><ul class="conviction-checks">${checks}</ul><p class="conviction-note">These checks describe eligibility and context; they are not six equally weighted score inputs.</p></div></div></section><div class="analytics-metrics">${[
        ["Session open", s.bars[0].open],
        ["Day high", s.high],
        ["Day low", s.low],
        ["Relative volume", s.relativeVolume],
        ["Directional efficiency", s.efficiency],
        ["ATR", s.atr],
      ]
        .map(
          ([label, value]) =>
            `<div><span class="eyebrow">${label}</span><strong>${num(value)}</strong></div>`,
        )
        .join(
          "",
        )}</div>${s.qualityWarnings?.length ? `<p class="data-quality-note">${s.qualityWarnings.map(esc).join(" ")}</p>` : ""}<details><summary>Order-block history · ${s.zones.length} detected zones</summary><div class="zone-history">${
        [...s.zones]
          .reverse()
          .map(
            (z) =>
              `<div><span>${new Date(z.confirmedTime || z.formedTime || z.time).toLocaleTimeString("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" })} IST</span><b>${esc(z.direction)}</b><span>₹${num(z.low)}–${num(z.high)}</span><span>${z.active ? "Active" : "Invalidated"}</span><span>${z.volumeMultiple == null ? "Volume baseline unavailable" : num(z.volumeMultiple) + "× volume"}</span></div>`,
          )
          .join("") || "<p>No completed structural setups detected.</p>"
      }</div></details>`;
    $("detail-analysis").insertAdjacentHTML("beforeend", derivativePanel(s));
  }

  async function loadAlerts(date = alertsDate, forceScan = false) {
    if (alertsFetching) return;
    alertsFetching = true;
    try {
      let res;
      if (forceScan) {
        res = await fetch("/api/alerts/engine-filter/scan", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ date: date || undefined }),
        });
      } else {
        const qs = date ? `?date=${encodeURIComponent(date)}` : "";
        res = await fetch(`/api/alerts/engine-filter${qs}`);
      }
      if (res.ok) {
        alertsData = await res.json();
        alertsDate = alertsData.date || date || "";
        if (active === "alerts") renderAlerts();
      }
    } catch {
      // Ignore transient poll errors
    } finally {
      alertsFetching = false;
    }
  }

  function renderAlerts() {
    const viewEl = $("alerts-view");
    if (!viewEl) return;
    if (!alertsData && !alertsFetching) {
      loadAlerts();
    }
    const d = alertsData || {
      date: alertsDate || "—",
      availableDates: [],
      confirmed: { bullish: [], bearish: [] },
      unconfirmed: { bullish: [], bearish: [] },
    };
    const dates = d.availableDates?.length ? d.availableDates : [d.date].filter(Boolean);
    const updStr = d.updatedAt ? formatRankTime(d.updatedAt) : "—";

    const renderAlertRows = (list, isConfirmed) =>
      list.length
        ? list
            .map((r) => {
              const badgeCls =
                r.tag === "BUY"
                  ? "positive"
                  : r.tag === "SELL"
                    ? "negative"
                    : r.tag === "RVOL ❌"
                      ? "aqua"
                      : "pink";
              const bgStyle =
                r.tag === "BUY"
                  ? "background:#16a34a;color:#fff"
                  : r.tag === "SELL"
                    ? "background:#dc2626;color:#fff"
                    : r.tag === "RVOL ❌"
                      ? "background:#22d3ee;color:#0f172a"
                      : "background:#f472b6;color:#0f172a";
              return `<button type="button" class="home-first10-row ${r.side === "BULL" ? "bullish" : "bearish"}" data-open-stock="${esc(r.symbol)}">
                <span class="hr-time">${esc(r.timeIst)}</span>
                <span class="hf-eng" style="padding:1px 6px;border-radius:4px;font-size:11px;font-weight:700;${bgStyle}">${esc(r.tag)}</span>
                <b class="hr-sym">${esc(r.symbol)}</b>
                <span class="hf-rank">${Number(r.price).toFixed(2)}</span>
                <span class="rl-muted" style="font-size:11px">OB ${r.obScore ?? "—"} · BR ${r.brScore ?? "—"}</span>
              </button>`;
            })
            .join("")
        : `<p class="muted pick-none">${isConfirmed ? "No confirmed signals yet (≤ 1:00 PM IST)…" : "No pending pre-alerts…"}</p>`;

    viewEl.innerHTML = `
      <section class="workspace-card" style="margin-bottom:14px">
        <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px">
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
            <label for="alerts-date-select" class="muted" style="font-size:13px">Session Date:</label>
            <select id="alerts-date-select" class="select" style="min-width:140px">
              ${dates.map((dt) => `<option value="${esc(dt)}" ${dt === d.date ? "selected" : ""}>${esc(dt)}</option>`).join("")}
            </select>
            <button type="button" id="alerts-scan-btn" class="button primary" ${alertsFetching ? "disabled" : ""}>${alertsFetching ? "Scanning..." : "Scan / Refresh"}</button>
          </div>
          <div class="muted" style="font-size:12px">
            5m Completed Candles (≤ 1:00 PM IST) · Last scan: <b>${esc(updStr)}</b> · Log: <code>data/alerts/${esc(d.date)}.json</code>
          </div>
        </div>
      </section>

      <section class="workspace-card home-tracker-panel" style="margin-bottom:14px" aria-label="Confirmed Engine Signals">
        <header class="home-engine-head">
          <h3>Confirmed Signals <small class="muted">(All Rules + PDHL + RVol Passed · BUY / SELL)</small></h3>
        </header>
        <div class="home-engine-cols">
          <div class="home-engine-col bull">
            <div class="home-col-head">
              <h4>▲ Bullish Confirmed (${d.confirmed.bullish.length})</h4>
              <button type="button" class="home-copy-btn" data-alerts-copy="confirmed:bullish" title="Copy Bullish Confirmed symbols for TradingView">📋</button>
            </div>
            <div class="home-rank-list">${renderAlertRows(d.confirmed.bullish, true)}</div>
          </div>
          <div class="home-engine-col bear">
            <div class="home-col-head">
              <h4>▼ Bearish Confirmed (${d.confirmed.bearish.length})</h4>
              <button type="button" class="home-copy-btn" data-alerts-copy="confirmed:bearish" title="Copy Bearish Confirmed symbols for TradingView">📋</button>
            </div>
            <div class="home-rank-list">${renderAlertRows(d.confirmed.bearish, true)}</div>
          </div>
        </div>
      </section>

      <section class="workspace-card home-tracker-panel" aria-label="Unconfirmed Pre-Alerts">
        <header class="home-engine-head">
          <h3>Unconfirmed Pre-Alerts <small class="muted">(Waiting on PDHL ❌ or RVOL ❌ · Auto-Promotes on Confirmation)</small></h3>
        </header>
        <div class="home-engine-cols">
          <div class="home-engine-col bull">
            <div class="home-col-head">
              <h4>▲ Bullish Pre-Alerts (${d.unconfirmed.bullish.length})</h4>
              <button type="button" class="home-copy-btn" data-alerts-copy="unconfirmed:bullish" title="Copy Bullish Pre-Alert symbols for TradingView">📋</button>
            </div>
            <div class="home-rank-list">${renderAlertRows(d.unconfirmed.bullish, false)}</div>
          </div>
          <div class="home-engine-col bear">
            <div class="home-col-head">
              <h4>▼ Bearish Pre-Alerts (${d.unconfirmed.bearish.length})</h4>
              <button type="button" class="home-copy-btn" data-alerts-copy="unconfirmed:bearish" title="Copy Bearish Pre-Alert symbols for TradingView">📋</button>
            </div>
            <div class="home-rank-list">${renderAlertRows(d.unconfirmed.bearish, false)}</div>
          </div>
        </div>
      </section>
    `;
  }

  function render(view) {
    const changed = active !== view;
    active = view;
    if (changed) hidePreview();
    if (view === "home") renderHome();
    if (view === "alerts") {
      if (changed) loadAlerts();
      renderAlerts();
    }
    if (
      view === "settings" &&
      (changed || !$("settings-view").querySelector("#preferences-form"))
    )
      renderSettings();
    if (
      view === "feedback" &&
      (changed || !$("feedback-view").querySelector("#feedback-form"))
    )
      renderFeedback();
  }
  document.addEventListener("change", (e) => {
    const sel = e.target.closest("#alerts-date-select");
    if (sel) {
      alertsData = null;
      loadAlerts(sel.value, false);
    }
  });
  document.addEventListener("click", (e) => {
    const section = e.target.closest("[data-settings-section]");
    if (section) {
      const target = document.getElementById(section.dataset.settingsSection);
      if (target) {
        target.scrollIntoView({
          behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
            ? "instant"
            : "smooth",
          block: "start",
        });
        target.setAttribute("tabindex", "-1");
        target.focus({ preventScroll: true });
      }
      return;
    }
    if (e.target.closest("#journal-prev")) {
      journalPage--;
      A.render();
    }
    if (e.target.closest("#journal-next")) {
      journalPage++;
      A.render();
    }
    const tradeButton = e.target.closest("[data-view-trade]");
    if (tradeButton) {
      const t = getState().journal.find(
        (t) => t.id === tradeButton.dataset.viewTrade,
      );
      if (t) {
        const pnl = netTradePnL(t);
        tradeView.innerHTML = `<header class="dialog-header"><h2>${esc(t.symbol)} · ${esc(t.side)}</h2><button class="icon-button" data-close="journal-trade-view" aria-label="Close trade view">×</button></header><div class="trade-readonly"><strong class="home-net ${cls(pnl || 0)}">${pnl == null ? "Open position" : cash(pnl)}</strong><p>${esc(t.from)} → ${esc(t.to || "Open")}</p><dl><dt>Entry</dt><dd>${cash(t.entry)}</dd><dt>Exit</dt><dd>${t.exit == null ? "—" : cash(t.exit)}</dd><dt>Quantity</dt><dd>${num(t.quantity, 0)}</dd><dt>Fees</dt><dd>${cash(t.fees || 0)}</dd><dt>Setup</dt><dd>${esc(t.setup)}</dd></dl><p>${esc(t.notes || "No notes recorded.")}</p><div class="button-row">${getState().snapshot.some((s) => s.symbol === t.symbol) ? `<button class="button subtle" data-trade-stock="${esc(t.symbol)}">Open stock chart</button>` : ""}<button class="button primary" data-trade-edit="${esc(t.id)}">Edit trade</button></div></div>`;
        tradeView.showModal();
      }
      return;
    }
    const editTrade = e.target.closest("[data-trade-edit]");
    if (editTrade) {
      tradeView.close();
      A.editTrade(
        getState().journal.find((t) => t.id === editTrade.dataset.tradeEdit),
      );
      return;
    }
    const tradeStock = e.target.closest("[data-trade-stock]");
    if (tradeStock) {
      tradeView.close();
      A.openStock(tradeStock.dataset.tradeStock, {
        symbols: [tradeStock.dataset.tradeStock],
        label: "Journal setup",
      });
      return;
    }
    const pick = e.target.closest("#home-view a.pick[data-sym]");
    if (pick) {
      e.preventDefault();
      if (matchMedia("(hover:hover)").matches)
        A.openStock(pick.dataset.sym, homePickContext(pick));
      else showPreview(pick, true);
      return;
    }
    const alertsCopyBtn = e.target.closest("[data-alerts-copy]");
    if (alertsCopyBtn) {
      const [bucket, side] = alertsCopyBtn.dataset.alertsCopy.split(":");
      const list = alertsData?.[bucket]?.[side] || [];
      const text = [...new Set(list.map((r) => r.symbol))].join(",");
      if (!text) {
        A.toast?.(`No ${side} symbols to copy yet`);
        return;
      }
      navigator.clipboard?.writeText(text).catch(() => {});
      A.toast?.(`Copied ${list.length} ${side} symbols`);
      return;
    }
    if (e.target.closest("#alerts-scan-btn")) {
      loadAlerts(alertsDate, true);
      return;
    }
    const copyBtn = e.target.closest("[data-home-copy]");
    if (copyBtn) {
      const scope =
        copyBtn.closest(".home-conf4-sub, .home-engine-col") || homeRoot;
      const symbols = [
        ...new Set(
          [...scope.querySelectorAll("[data-open-stock]")]
            .map((el) => el.dataset.openStock)
            .filter(Boolean),
        ),
      ];
      if (!symbols.length) {
        A.toast?.("No symbols to copy yet");
        return;
      }
      navigator.clipboard?.writeText(symbols.join(",")).catch(() => {});
      A.toast?.(`Copied ${symbols.length} symbols`);
      return;
    }
    const stock = e.target.closest("[data-open-stock]");
    if (stock) {
      hidePreview();
      const scope = stock.closest(".home-conf4-sub, .home-rank-list, .sector-members, .home-engine-col") || homeRoot;
      const buttons = [...scope.querySelectorAll("[data-open-stock]")];
      const queue = buttons.map((b) => {
        const raw = b.dataset.all4Ts;
        const allFourTs = raw ? Number(raw) : null;
        return {
          sym: b.dataset.openStock,
          allFourTs: Number.isFinite(allFourTs) ? allFourTs : null,
          side: b.dataset.side || null,
        };
      });
      const idx = Math.max(0, buttons.indexOf(stock));
      const sessionDate = homeSummaryData?.sessionDate || getState().sessionDate || new Date(Date.now() + 19800000).toISOString().slice(0, 10);
      openStockChartModal({ date: sessionDate, queue, index: idx });
      return;
    }
    if (e.target.closest("[data-expand-sectors]")) {
      sectorsExpanded = !sectorsExpanded;
      renderHome();
    }
    if (e.target.closest("[data-export-notes]"))
      A.download("orderbook-research.json", JSON.stringify(notes, null, 2));
    if (e.target.closest("[data-export-workspace]"))
      A.download(
        "orderbook-backup.json",
        JSON.stringify(
          {
            version: 1,
            journal: getState().journal,
            watchlist: [...getState().watches],
            research: notes,
            lessons: [...learned],
            preferences: preferences(),
            ux: window.OrderbookExperience?.getState(),
          },
          null,
          2,
        ),
      );
    const day = e.target.closest("[data-journal-day]");
    if (day) {
      journalRange = "custom";
      journalFrom = journalTo = day.dataset.journalDay;
      $("journal-range").value = "custom";
      $("journal-from").value = journalFrom;
      $("journal-to").value = journalTo;
      A.render();
    }
  });
  document.addEventListener("input", (e) => {
    if (e.target.id === "journal-search") {
      journalQuery = e.target.value.toLowerCase();
      journalPage = 1;
      A.render();
    }
  });
  document.addEventListener("change", async (e) => {
    const id = e.target.id;
    if (id === "journal-sort") {
      journalSort = e.target.value;
      journalPage = 1;
      A.render();
    }
    if (
      ["journal-range", "journal-side", "journal-from", "journal-to"].includes(
        id,
      )
    ) {
      journalRange = $("journal-range").value;
      if (id === "journal-from" || id === "journal-to") {
        $("journal-range").value = journalRange = "custom";
      }
      journalSide = $("journal-side").value;
      journalFrom = $("journal-from").value;
      journalTo = $("journal-to").value;
      journalPage = 1;
      A.render();
    }
    if (id === "journal-month") {
      month = e.target.value || today().slice(0, 7);
      renderJournalAnalytics();
    }
    if (id === "journal-import")
      try {
        const file = e.target.files[0];
        if (!file) return;
        if (file.size > 15 * 1024 * 1024) throw Error("CSV exceeds 15 MB.");
        const rows = parseCSV(await file.text()),
          incoming = rows.map(normalizeJournalTrade);
        const signature = (t) =>
            [t.symbol, t.side, t.from, t.to, t.entry, t.exit, t.quantity].join(
              "|",
            ),
          existing = getState().journal,
          seen = new Set(existing.map(signature)),
          fresh = incoming.filter((t) => {
            const k = signature(t);
            if (seen.has(k)) return false;
            seen.add(k);
            return true;
          });
        A.replaceJournal([...existing, ...fresh]);
        A.toast(fresh.length + " trades imported.");
      } catch (error) {
        A.toast(error.message);
      } finally {
        e.target.value = "";
      }
    if (id === "workspace-backup")
      try {
        const file = e.target.files[0];
        if (!file) return;
        if (file.size > 15 * 1024 * 1024) throw Error("Backup exceeds 15 MB.");
        const data = JSON.parse(await file.text());
        if (
          data.version !== 1 ||
          !Array.isArray(data.journal) ||
          data.journal.some(
            (t) =>
              !t ||
              typeof t.symbol !== "string" ||
              !/^\d{4}-\d\d-\d\d$/.test(t.from) ||
              !["long", "short"].includes(t.side) ||
              !Number.isFinite(Number(t.entry)) ||
              Number(t.entry) <= 0 ||
              !Number.isInteger(Number(t.quantity)) ||
              Number(t.quantity) <= 0,
          )
        )
          throw Error("Invalid workspace backup.");
        if (data.ux !== undefined) {
          if (!window.OrderbookExperience)
            throw Error("Workspace tools are still loading. Try again.");
          window.OrderbookExperience.merge(data.ux);
        }
        const current = getState().journal,
          map = new Map(current.map((t) => [t.id, t]));
        const restored = data.journal.map(normalizeJournalTrade);
        for (const t of restored) if (!map.has(t.id)) map.set(t.id, t);
        if (Array.isArray(data.watchlist)) {
          const watches = getState().watches;
          for (const symbol of data.watchlist)
            if (
              typeof symbol === "string" &&
              /^[A-Z0-9&._-]{1,30}$/.test(symbol)
            )
              watches.add(symbol);
          A.save("watchlist", [...watches]);
        }
        if (Array.isArray(data.lessons)) {
          for (const n of data.lessons)
            if (Number.isInteger(n) && n >= 0 && n < lessonData.length)
              learned.add(n);
          A.save("lessons", [...learned]);
        }
        if (
          data.preferences &&
          typeof data.preferences.name === "string" &&
          [1, 5, 15, 30].includes(Number(data.preferences.timeframe)) &&
          Number(data.preferences.capital) > 0 &&
          Number(data.preferences.risk) > 0 &&
          Number(data.preferences.risk) <= 100
        )
          A.save("preferences", data.preferences);
        if (Array.isArray(data.research)) {
          notes = [
            ...notes,
            ...data.research.filter(
              (n) =>
                n &&
                typeof n.id === "string" &&
                typeof n.body === "string" &&
                !notes.some((x) => x.id === n.id),
            ),
          ];
          A.save("research", notes);
        }
        A.replaceJournal([...map.values()]);
        A.toast("Workspace merged; existing entries kept.");
      } catch (error) {
        A.toast(error.message);
      }
  });
  document.addEventListener("submit", (e) => {
    if (e.target.id === "preferences-form") {
      e.preventDefault();
      const f = new FormData(e.target),
        p = {
          name: String(f.get("name")).trim() || "Trader",
          timeframe: Number(f.get("timeframe")),
          capital: Number(f.get("capital")),
          risk: Number(f.get("risk")),
        };
      A.save("preferences", p);
      A.setTheme(f.get("theme"));
      A.toast("Preferences saved.");
    }
    if (e.target.id === "feedback-form" && !e.target.dataset.accountReady) {
      e.preventDefault();
      A.download(
        "orderbook-feedback.json",
        JSON.stringify(
          {
            date: new Date().toISOString(),
            ...Object.fromEntries(new FormData(e.target)),
            source: getState().source,
            session: getState().snapshot[0]?.sessionDate || null,
          },
          null,
          2,
        ),
      );
      A.toast("Feedback report downloaded.");
    }
  });
  return {
    sessionChanged() {
      if (
        active === "home" &&
        !getState().market?.length &&
        !getState().snapshot.length
      )
        renderHome();
      const status = getState().status,
        node = homeRoot.querySelector(".mh-status .mkt");
      if (status && node)
        node.outerHTML = homeMarket.statusPill({
          state: status.marketHours
            ? "open"
            : status.session?.state === "preopen"
              ? "pre"
              : "closed",
          label:
            status.session?.label ||
            (status.marketHours ? "Market session" : "Market closed"),
        });
    },
    themeChanged() {
      if (preview && !preview.hidden) {
        const stock = getState().snapshot.find(
          (s) => s.symbol === previewSymbol,
        );
        if (stock)
          previewChart.update(stock, {
            timeframe: 5,
            showVWAP: true,
            showZones: true,
            showVolume: false,
          });
        previewChart?.flush();
      }
    },
    render,
    filteredJournal,
    journalRows,
    renderJournalAnalytics,
    renderStockAnalysis,
    preferences,
  };
}
