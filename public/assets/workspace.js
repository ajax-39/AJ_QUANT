import { inspectionAttributes } from "./chart-inspection.js";
import { rankPositions, rankPositionNote } from "./rank-position.js";
import { istDate, istGreeting, latestTradingSession, activeCalendarSessionDate } from "./exchange-calendar.js";
import { formatDisplayDate } from "./format.js";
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
import { renderDateCalendarHtml, bindDateCalendar } from "./date-calendar.js";
import { BOOKMARK_TAGS, listBookmarks, removeBookmark, openBookmarkDialog } from "./bookmarks.js";
import {
  createSectorFlowStore,
  renderSectorControlsHtml,
  renderReplayBarHtml,
  buildSectorFlowBarSvg,
} from "./sector-replay.js";
import {
  createFilterState,
  computeSectorRankings,
  ensureUniversalStockSignals,
  enrichRowsWithUniversalSignals,
  applyUniversalFilterRows,
  applySectorDirectionSort,
  toggleColumnSort,
  sortNumericRows,
  renderSortableThHtml,
  renderUniversalFilterMenuHtml,
  renderExclusiveSectorBucketsHtml,
  renderObQualityTagsHtml,
  ensureRangeSymbols,
  hasRangeSignal,
  bindUniversalTableInteractions,
  formatSignedPctText,
} from "./universal-table-filter.js";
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
      formatDisplayDate(d.date) +
        " · equity " +
        cash(d.equity) +
        " · drawdown " +
        cash(d.drawdown) +
        " · net " +
        cash(d.pnl),
    ]),
    "Cumulative net P&L and drawdown",
  )}><line x1="35" y1="${y(0)}" x2="780" y2="${y(0)}" class="chart-grid"/><path d="${points("drawdown")}" class="drawdown-line"/><path d="${points("equity")}" class="equity-line"/>${rows.map((d, i) => `<circle class="equity-point" cx="${x(i)}" cy="${y(d.equity)}" r="4"><title>${esc(formatDisplayDate(d.date))} · ${cash(d.equity)} cumulative · ${cash(d.pnl)} net</title></circle>`).join("")}<text x="8" y="20">${esc(cash(hi))}</text><text x="8" y="186">${esc(cash(lo))}</text><text x="35" y="198">${esc(formatDisplayDate(rows[0].date))}</text><text x="660" y="198">${esc(formatDisplayDate(rows.at(-1).date))}</text></svg><div class="chart-key"><span class="positive">━ Cumulative net P&L</span><span class="negative">━ Drawdown</span></div>`;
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
    homeSectorFlowRev = null,
    homeSelectedFlowSector = null,
    alertsData = null,
    alertsDate = "",
    alertsFetching = false;
  const homeRankState = new Map();
  const conf4BucketOpen = new Map([
    ["bullish:all4", true],
    ["bullish:orb", true],
    ["bullish:pdhl", false],
    ["bullish:all", false],
    ["bearish:all4", true],
    ["bearish:orb", true],
    ["bearish:pdhl", false],
    ["bearish:all", false],
  ]);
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
  let homeSummaryLatest = null;
  let homeFlowDisplayed = null;
  function displayedHomeFlowSnapshot() {
    const fs = homeFlowStore.getState();
    if (fs.replayIdx >= 0) return homeFlowStore.activeSnapshot();
    return homeFlowDisplayed || homeFlowStore.activeSnapshot();
  }
  function captureHomePositions() {
    const map = new Map();
    const alertsRoot = $("alerts-view");
    for (const container of [homeRoot, alertsRoot].filter(Boolean)) {
      for (const el of container.querySelectorAll(".home-rank-card[data-open-stock]")) {
        const panel = el.closest("[data-engine-card]");
        const col = el.classList.contains("bullish") ? "bull" : "bear";
        const key = `eng|${panel?.dataset.engineCard || ""}|${col}|${el.dataset.openStock}`;
        const r = el.getBoundingClientRect();
        map.set(key, { top: r.top, left: r.left, rank: Number(el.dataset.rank || 0) });
      }
      for (const el of container.querySelectorAll("[data-home-flow-sector]")) {
        const key = `sec|${el.dataset.homeFlowSector}`;
        const r = el.getBoundingClientRect();
        map.set(key, { top: r.top, left: r.left, rank: Number(el.dataset.rank || 0) });
      }
    }
    return map;
  }
  function playHomeFlipAnimations(prevMap) {
    const alertsRoot = $("alerts-view");
    const containers = [homeRoot, alertsRoot].filter(Boolean);
    if (!containers.length || !prevMap?.size) return;
    const animateEl = (el, prev, rankDelta) => {
      if (prev) {
        const r = el.getBoundingClientRect();
        const dx = prev.left - r.left;
        const dy = prev.top - r.top;
        if (Math.abs(dx) > 1 || Math.abs(dy) > 1) {
          el.style.transition = "none";
          el.style.transform = `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)`;
          el.getBoundingClientRect();
          el.style.transition = "";
          el.style.transform = "";
        }
      }
      const cls = rankDelta > 0 ? "is-just-moved-up" : rankDelta < 0 ? "is-just-moved-down" : !prev ? "is-just-updated" : "";
      if (cls) {
        el.classList.remove("is-just-moved-up", "is-just-moved-down", "is-just-updated");
        void el.offsetWidth;
        el.classList.add(cls);
        setTimeout(() => el.classList.remove(cls), 2700);
      }
    };
    for (const container of containers) {
      for (const el of container.querySelectorAll(".home-rank-card[data-open-stock]")) {
        const panel = el.closest("[data-engine-card]");
        const col = el.classList.contains("bullish") ? "bull" : "bear";
        const key = `eng|${panel?.dataset.engineCard || ""}|${col}|${el.dataset.openStock}`;
        const prev = prevMap.get(key);
        const curRank = Number(el.dataset.rank || 0);
        const rankDelta = prev && curRank && prev.rank !== curRank ? prev.rank - curRank : 0;
        animateEl(el, prev, rankDelta);
      }
      for (const el of container.querySelectorAll("[data-home-flow-sector]")) {
        const key = `sec|${el.dataset.homeFlowSector}`;
        const prev = prevMap.get(key);
        const curRank = Number(el.dataset.rank || 0);
        const rankDelta = prev && curRank && prev.rank !== curRank ? prev.rank - curRank : 0;
        animateEl(el, prev, rankDelta);
      }
    }
  }
  let knownLiveCalDate = activeCalendarSessionDate(Date.now());
  let alertsDatePinned = false;
  function syncRolloverCalendarDate() {
    const curCalDate = activeCalendarSessionDate(Date.now());
    if (curCalDate !== knownLiveCalDate) {
      knownLiveCalDate = curCalDate;
      alertsDatePinned = false;
      alertsDate = curCalDate;
      alertsData = null;
      const fs = homeFlowStore.getState();
      if (fs.selectedDate) {
        homeFlowStore.setDate("");
      }
      return true;
    }
    return false;
  }
  function commitHomeMinuteUpdate(forceFetch = false) {
    const rolled = syncRolloverCalendarDate();
    const prevPositions = (active === "home" || active === "alerts") ? captureHomePositions() : null;
    if (homeSummaryLatest) {
      homeSummaryData = homeSummaryLatest;
      updateHomeRankTracker(homeSummaryData);
    }
    const latestFlow = homeFlowStore.activeSnapshot();
    if (latestFlow) homeFlowDisplayed = latestFlow;
    if (active === "home") {
      if (forceFetch || rolled) {
        homeFlowStore.fetchFlow();
        loadAlerts(alertsDate || activeCalendarSessionDate(Date.now()), false);
      }
      renderHome();
      if (prevPositions?.size) requestAnimationFrame(() => playHomeFlipAnimations(prevPositions));
    } else if (active === "alerts") {
      if (forceFetch) {
        loadHomeSummary(true).then(() => {
          if (prevPositions?.size) requestAnimationFrame(() => playHomeFlipAnimations(prevPositions));
        });
      } else {
        renderAlerts();
        if (prevPositions?.size) requestAnimationFrame(() => playHomeFlipAnimations(prevPositions));
      }
    }
  }
  async function loadHomeSummary(force = false) {
    if (homeSummaryFetching || !A.getHomeSummary) return;
    homeSummaryFetching = true;
    try {
      const data = await A.getHomeSummary({ force });
      if (data) {
        homeSummaryLatest = data;
        if (force || !homeSummaryData) {
          homeSummaryData = data;
          updateHomeRankTracker(data);
          if (active === "alerts") renderAlerts();
        }
      }
    } catch {
      // Fallback gracefully if summary unavailable
    } finally {
      homeSummaryFetching = false;
    }
  }

  const homeFlowStore = createSectorFlowStore({
    isActive: () => active === "home",
    onDateChanged: () => {
      homeBarRankState.clear();
      homeLastBarSnapKey = "";
      homeFlowDisplayed = null;
    },
    onUpdate: (reason) => {
      if (active !== "home") return;
      const immediate = reason === "select" || reason === "date" || reason === "scrub" || reason === "replay" || reason === "manual";
      const latest = homeFlowStore.activeSnapshot();
      if (!homeFlowDisplayed && latest) {
        homeFlowDisplayed = latest;
      } else if (immediate && latest) {
        homeFlowDisplayed = latest;
      } else {
        return;
      }
      const cardEl = homeRoot.querySelector("#home-sector-flow-card");
      const flowBodyEl = homeRoot.querySelector("#hsf-flow-body");
      if (cardEl && flowBodyEl && displayedHomeFlowSnapshot()) {
        updateHomeFlowSectionInPlace({ trackDelta: reason !== "select" });
      } else {
        renderHome();
      }
    },
  });

  const homeBarRankState = new Map();
  let homeLastBarSnapKey = "";
  let homeBarStepParity = 0;
  const homeStockFilter = createFilterState();
  let homeShowAllFlowStocks = false;
  const journalColSort = { sortKey: null, sortDir: "desc" };

  function updateHomeBarRankDeltas(snap, sectors, { trackDelta = true } = {}) {
    if (!snap || !sectors?.length) return;
    const fs = homeFlowStore.getState();
    const dateKey = fs.selectedDate || snap.sessionDate || "";
    const prevDateKey = homeLastBarSnapKey ? homeLastBarSnapKey.split("|")[0] : "";
    if (prevDateKey && dateKey !== prevDateKey) {
      homeBarRankState.clear();
    }
    const snapKey = `${dateKey}|${snap.mode || ""}|${snap.replayTime || snap.asOfAt || ""}`;
    const isNewStep = trackDelta && snapKey !== homeLastBarSnapKey;
    if (!isNewStep && homeBarRankState.size > 0) return;

    if (isNewStep) homeBarStepParity = (homeBarStepParity + 1) % 2;
    const rankMap = computeSectorRankings(sectors);
    for (const [secName, info] of rankMap.entries()) {
      const prev = homeBarRankState.get(secName);
      if (!prev || prev.polarity !== info.polarity) {
        homeBarRankState.set(secName, { rank: info.rank, polarity: info.polarity, delta: 0 });
      } else if (isNewStep) {
        const diff = prev.rank - info.rank;
        homeBarRankState.set(secName, {
          rank: info.rank,
          polarity: info.polarity,
          delta: diff !== 0 ? diff : prev.delta,
        });
      }
    }
    if (isNewStep || !homeLastBarSnapKey) {
      homeLastBarSnapKey = snapKey;
    }
  }

  function getHomeSortedSectors(snap) {
    return [...(snap?.sectors || [])].sort(
      (a, b) => (Number(b.netFlowCr) || 0) - (Number(a.netFlowCr) || 0),
    );
  }

  function resolveHomeActiveSector(sectors) {
    const picked =
      sectors.find((s) => s.sector === homeSelectedFlowSector) || sectors[0] || null;
    if (picked) homeSelectedFlowSector = picked.sector;
    return picked;
  }

  function selectHomeFlowSector(sectorName, netFlowOverride = null) {
    if (!sectorName) return;
    homeShowAllFlowStocks = false;
    homeSelectedFlowSector = sectorName;
    homeStockFilter.sector = sectorName;
    const snap = homeFlowStore.activeSnapshot?.();
    const secObj = snap?.sectors?.find((s) => s.sector === sectorName);
    const net = secObj ? secObj.netFlowCr : netFlowOverride;
    applySectorDirectionSort(homeStockFilter, net);
    updateHomeFlowSectionInPlace({ trackDelta: false });
  }

  function buildHomeSummaryChipsHtml(snap) {
    const sum = snap?.summary || {};
    const netCr = Number(sum.netFlowCr || 0);
    return `
      <h3>Sector Cash Flow</h3>
      <span class="hsf-summary-chip positive">Inflow ${esc(fmtFlowCr(sum.inflowCr, true))}</span>
      <span class="hsf-summary-chip negative">Outflow ${esc(fmtFlowCr(-Math.abs(sum.outflowCr || 0), false))}</span>
      <span class="hsf-summary-chip ${netCr >= 0 ? "positive" : "negative"}">Net ${esc(fmtFlowCr(netCr, true))}</span>
      <span class="hsf-summary-chip muted">${sum.advancers ?? 0} : ${sum.decliners ?? 0}</span>`;
  }

  function buildHomeFlowBodyHtml(snap, sectors, activeSecObj, { trackDelta = true } = {}) {
    const fs = homeFlowStore.getState();
    const activeSessionDate = fs.selectedDate || snap?.sessionDate || "";
    const activeFrame = fs.replayIdx >= 0 ? fs.timeline?.[fs.replayIdx] : null;
    const cutoffMs = activeFrame?.ts ?? null;
    updateHomeBarRankDeltas(snap, sectors, { trackDelta });
    return `
      ${buildHomeSectorFlowSvg(sectors, activeSecObj?.sector)}
      ${buildHomeSectorFlowStocksHtml(snap, sectors, activeSecObj, activeSessionDate, cutoffMs)}`;
  }

  function updateHomeFlowSectionInPlace({ trackDelta = true } = {}) {
    const cardEl = homeRoot.querySelector("#home-sector-flow-card");
    const snap = homeFlowStore.activeSnapshot();
    if (!cardEl || !snap) return;

    const sectors = getHomeSortedSectors(snap);
    const activeSecObj = resolveHomeActiveSector(sectors);

    const chipsEl = cardEl.querySelector("#hsf-summary-chips");
    if (chipsEl) chipsEl.innerHTML = buildHomeSummaryChipsHtml(snap);

    const secSelectEl = cardEl.querySelector("[data-home-flow-select]");
    if (secSelectEl) {
      const nextHtml = buildHomeSectorOptionsHtml(sectors);
      if (secSelectEl.dataset.sectorOptsKey !== nextHtml) {
        secSelectEl.dataset.sectorOptsKey = nextHtml;
        secSelectEl.innerHTML = nextHtml;
      }
      if (activeSecObj) secSelectEl.value = activeSecObj.sector;
    }

    const flowBodyEl = cardEl.querySelector("#hsf-flow-body");
    if (flowBodyEl) {
      patchMarkup(flowBodyEl, buildHomeFlowBodyHtml(snap, sectors, activeSecObj, { trackDelta }));
      bindHomeStockInteractions(flowBodyEl);
    }

    homeFlowStore.bindDom(cardEl);
    homeFlowStore.syncDom(cardEl);
  }

  function bindHomeStockInteractions(containerEl) {
    if (!containerEl) return;
    bindUniversalTableInteractions(
      containerEl,
      () => homeStockFilter,
      {
        onUpdate: (kind) => {
          if (kind === "filter") {
            const prevKey = homeShowAllFlowStocks ? "all" : homeSelectedFlowSector;
            if (homeStockFilter.sector === "all") {
              homeShowAllFlowStocks = true;
            } else if (homeStockFilter.sector) {
              homeShowAllFlowStocks = false;
              homeSelectedFlowSector = homeStockFilter.sector;
              if (homeStockFilter.sector !== prevKey) {
                const snap = homeFlowStore.activeSnapshot?.();
                const secObj = snap?.sectors?.find((s) => s.sector === homeSelectedFlowSector);
                if (secObj) applySectorDirectionSort(homeStockFilter, secObj.netFlowCr);
              }
            }
          }
          updateHomeFlowSectionInPlace({ trackDelta: false });
        },
        onSortColumn: (key) => {
          toggleColumnSort(homeStockFilter, key);
          updateHomeFlowSectionInPlace({ trackDelta: false });
        },
        onSortSelect: (val) => {
          homeStockFilter.sortKey = val || null;
          homeStockFilter.sortDir = "desc";
          homeStockFilter.menuOpen = true;
          updateHomeFlowSectionInPlace({ trackDelta: false });
        },
      },
    );
  }

  function buildHomeSectorOptionsHtml(sectors) {
    return sectors
      .map(
        (s) =>
          `<option value="${esc(s.sector)}">${esc(s.sector)} (${esc(fmtFlowCr(s.netFlowCr, true))})</option>`,
      )
      .join("");
  }

  function fmtFlowCr(v, signed = false) {
    const n = Number(v || 0);
    const abs = Math.abs(n);
    const body = abs > 0 && abs < 10 ? abs.toFixed(1) : Math.round(abs).toLocaleString("en-IN");
    const sign = n < 0 ? "-" : signed && n > 0 ? "+" : "";
    return `${sign}\u20B9${body} cr`;
  }

  function fmtFlowTick(v) {
    const n = Number(v || 0);
    if (Math.abs(n) < 0.5) return "0";
    const sign = n > 0 ? "+" : "-";
    const abs = Math.abs(n);
    const label = abs >= 1000 ? `${(abs / 1000).toFixed(1)}k` : `${Math.round(abs)}`;
    return `${sign}${label}`;
  }

  function buildHomeSectorFlowSvg(sectors, activeSectorKey) {
    return buildSectorFlowBarSvg(sectors, activeSectorKey, {
      rankState: homeBarRankState,
      stepParity: homeBarStepParity,
      compact: false,
    });
  }

  function buildHomeSectorFlowStocksHtml(
    snap,
    sectors,
    sectorObj,
    activeSessionDate = "",
    cutoffMs = null,
  ) {
    if (!sectorObj) return "";
    if (!homeShowAllFlowStocks) {
      homeStockFilter.sector = sectorObj.sector;
    }
    const allSectorNames = sectors.map((s) => s.sector).sort();
    const baseStocks = homeShowAllFlowStocks
      ? sectors.flatMap((sec) =>
          (sec.stocks || []).map((st) => ({ ...st, sector: st.sector || sec.sector })),
        )
      : (sectorObj.stocks || []).map((st) => ({
          ...st,
          sector: st.sector || sectorObj.sector,
        }));

    const sigMap = ensureUniversalStockSignals(activeSessionDate, {
      smcObTf: homeStockFilter.smcObTf || 10,
      onReady: () => {
        if (active === "home") updateHomeFlowSectionInPlace({ trackDelta: false });
      },
    });
    const enriched = enrichRowsWithUniversalSignals(baseStocks, sigMap, { cutoffMs });
    const filteredStocks = applyUniversalFilterRows(enriched, homeStockFilter, {
      getSector: (r) => r.sector || sectorObj.sector,
    });
    const sortedStocks = sortNumericRows(filteredStocks, {
      sortKey: homeStockFilter.sortKey,
      sortDir: homeStockFilter.sortDir,
      accessors: {
        price: (r) => r.price,
        changePct: (r) => r.changePct,
        maxMovePct: (r) => r.maxMovePct,
        netFlowCr: (r) => r.netFlowCr,
        volumeIntensity: (r) => r.volumeIntensity,
        surge: (r) => (r.surge ? 1 : 0),
      },
      defaultComparator: (a, b) =>
        Math.abs(Number(b.netFlowCr) || 0) - Math.abs(Number(a.netFlowCr) || 0) ||
        a.symbol.localeCompare(b.symbol),
    });

    const secNet = Number(sectorObj.netFlowCr || 0);
    const bucketsHtml = renderExclusiveSectorBucketsHtml({
      rows: sortedStocks,
      filterState: homeStockFilter,
      activeDate: activeSessionDate,
      tableClass: "hsf-table",
      rowAttr: (st) => `class="hsf-row" data-hsf-row="${esc(st.symbol)}"`,
      formatNet: (v) => fmtFlowCr(v, true),
    });

    const filterHtml = renderUniversalFilterMenuHtml({
      f: homeStockFilter,
      sectors: allSectorNames,
      showSector: true,
      alignRight: true,
      sortMode: homeStockFilter.sortKey || "netFlowCr",
      sortOptions: [
        ["netFlowCr", "Net Flow"],
        ["changePct", "Chg %"],
        ["price", "LTP"],
      ],
    });

    return `
      <div class="hsf-stocks-panel">
        <div class="hsf-stocks-head">
          <div class="hsf-stocks-title">
            ${
              homeShowAllFlowStocks
                ? `<strong>ALL SECTORS</strong><span class="muted">${sortedStocks.length} matching stocks</span>`
                : `<button type="button" class="sf-drill-sector-btn" data-open-sector="${esc(sectorObj.sector)}" data-sector-date="${esc(activeSessionDate)}" title="Open ${esc(sectorObj.sector)} index chart">
                    <span class="sf-drill-sector-code">${esc(sectorObj.sector)}</span>
                    <span class="sf-drill-sector-sub">${esc(sectorObj.name || "")} \u00B7 ${sortedStocks.length}/${baseStocks.length} stocks</span>
                    <span class="sf-drill-chart-icon" aria-hidden="true">\u{1F4C8}</span>
                  </button>
                  <span class="hsf-pill ${secNet >= 0 ? "positive" : "negative"}">Net ${esc(fmtFlowCr(secNet, true))}</span>
                  <span class="hsf-pill muted">${sectorObj.advancers || 0} Adv : ${sectorObj.decliners || 0} Dec</span>`
            }
          </div>
          <div class="utf-filter-slot">
            ${filterHtml}
            ${
              homeShowAllFlowStocks
                ? ""
                : `<button type="button" class="home-copy-btn" data-open-sector="${esc(sectorObj.sector)}" data-sector-date="${esc(activeSessionDate)}" title="Open ${esc(sectorObj.sector)} index chart">Index Chart \u{1F4C8}</button>`
            }
          </div>
        </div>
        ${bucketsHtml}
      </div>`;
  }

  function buildHomeSectorFlowSection() {
    const fs = homeFlowStore.getState();
    const snap = displayedHomeFlowSnapshot();
    if (!snap || !Array.isArray(snap.sectors)) {
      return `
        <section class="workspace-card home-sector-flow-card" id="home-sector-flow-card" aria-label="Sector Cash Flow">
          <div class="section-head">
            <div><h3>Sector Cash Flow</h3><p class="muted">${fs.error ? esc(fs.error) : "Loading NSE F&amp;O sector cash flow..."}</p></div>
          </div>
        </section>`;
    }
    const sectors = getHomeSortedSectors(snap);
    const activeSecObj = resolveHomeActiveSector(sectors);
    const selectOpts = buildHomeSectorOptionsHtml(sectors);
    const pickerHtml = `
      <label class="hsf-sector-picker">
        <span class="muted">Sector</span>
        <select data-home-flow-select data-sector-opts-key="${esc(selectOpts)}" aria-label="Select sector stock list">${selectOpts}</select>
      </label>`;

    return `
      <section class="workspace-card home-sector-flow-card" id="home-sector-flow-card" aria-label="Sector Cash Flow">
        <div class="hsf-header">
          <div class="hsf-title-group" id="hsf-summary-chips">
            ${buildHomeSummaryChipsHtml(snap)}
          </div>
          ${renderSectorControlsHtml({ idPrefix: "hsf", extraHtml: pickerHtml, store: homeFlowStore })}
        </div>
        ${renderReplayBarHtml({ idPrefix: "hsf", store: homeFlowStore })}
        <div id="hsf-flow-body">
          ${buildHomeFlowBodyHtml(snap, sectors, activeSecObj)}
        </div>
      </section>`;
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
        if (e.target.closest(".preview-chart")) return;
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
    const base = [...filteredJournal()];
    const rows = journalColSort.sortKey
      ? sortNumericRows(base, {
          sortKey: journalColSort.sortKey,
          sortDir: journalColSort.sortDir,
          accessors: {
            entry: (t) => t.entry,
            exit: (t) => (t.exit == null || t.exit === "" ? null : t.exit),
            quantity: (t) => t.quantity,
            pnl: (t) => netTradePnL(t),
          },
          tieBreak: (a, b) => (b.to || b.from).localeCompare(a.to || a.from),
        })
      : base.sort((a, b) =>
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
    const sectorsBase = rankSectors(summarizeSectors(snapshot), sectorMetric === "pdhl_bull" || sectorMetric === "pdhl_bear" ? "change" : sectorMetric);
    const rev = getState().status?.revision ?? snapshot[0]?.lastCandleAt ?? 0;
    if (
      A.getHomeSummary &&
      (!homeSummaryData || homeSummaryData.revision !== rev)
    ) {
      loadHomeSummary(false);
    }
    const fsState = homeFlowStore.getState();
    if (!fsState.data || (fsState.replayIdx < 0 && !fsState.selectedDate && homeSectorFlowRev !== rev)) {
      homeSectorFlowRev = rev;
      homeFlowStore.fetchFlow();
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
    const renderConf4Rows = (list, side, timeField, emptyMsg) =>
      list.length
        ? list
            .map(
              (r) =>
                `<button type="button" class="home-conf4-row ${side}" data-open-stock="${esc(r.symbol)}" data-all4-ts="${r.allFourTs ?? ""}" data-side="${side === "bullish" ? "BULL" : "BEAR"}"><span class="hr-time">${esc(r[timeField] || "—")}</span><b class="hr-sym">${esc(r.symbol)}</b><span class="home-sec-col" data-open-sector="${esc(r.sector || "")}" title="Open ${esc(r.sector || "")} index chart">${esc(r.sector || "—")}</span><strong class="hr-chg ${cls(r.change)}">${pct(r.change)}</strong></button>`,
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
        .map((b) => {
          const bucketId = `${side}:${b.key}`;
          const isOpen = conf4BucketOpen.get(bucketId) ?? (b.key === "all4" || b.key === "orb");
          return `
            <details class="home-conf4-sub" data-conf4-bucket="${esc(bucketId)}"${isOpen ? " open" : ""}>
              <summary class="home-conf4-subhead">
                <span class="home-conf4-title"><span class="home-conf4-caret" aria-hidden="true">\u25B8</span>${b.title}</span>
                <span class="home-conf4-submeta">
                  <span>${b.rows.length}</span>
                  <button type="button" class="home-copy-btn" data-home-copy="conf4:${side}:${b.key}" title="Copy ${esc(b.title)} symbols for TradingView">📋</button>
                </span>
              </summary>
              <div class="home-rank-list home-scroll-5">${renderConf4Rows(b.rows, side, b.timeField, b.empty)}</div>
            </details>`;
        })
        .join("");
    };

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

    const sectorFlowSection = buildHomeSectorFlowSection();
    const markup = `<div class="home-heading"></div><div class="home home-v2"><div id="home-aplus-ob-host"></div>${sectorFlowSection}</div>`;
    const heading = homeRoot.querySelector(":scope > .home-heading"),
      current = homeRoot.querySelector(":scope > .home");
    if (heading && current) {
      const fragment = document.createElement("template");
      fragment.innerHTML = markup;
      const nextHeading = fragment.content.querySelector(".home-heading");
      if (heading.innerHTML !== nextHeading.innerHTML)
        heading.innerHTML = nextHeading.innerHTML;
      const nextHome = fragment.content.querySelector(".home");
      const curFlow = current.querySelector("#home-sector-flow-card");
      const nextFlow = nextHome.querySelector("#home-sector-flow-card");
      if (curFlow && nextFlow) {
        patchMarkup(curFlow, nextFlow.innerHTML);
      } else {
        patchMarkup(current, nextHome.innerHTML);
      }
    } else homeRoot.innerHTML = markup;
    renderAPlusObSection(homeRoot.querySelector("#home-aplus-ob-host"));
    for (const detail of homeRoot.querySelectorAll("details.home-sector"))
      detail.open = expanded.has(detail.dataset.sectorName);
    const flowCardEl = homeRoot.querySelector("#home-sector-flow-card");
    if (flowCardEl) {
      const secSel = flowCardEl.querySelector("[data-home-flow-select]");
      if (secSel && homeSelectedFlowSector && secSel.value !== homeSelectedFlowSector) {
        secSel.value = homeSelectedFlowSector;
      }
      homeFlowStore.bindDom(flowCardEl);
      homeFlowStore.syncDom(flowCardEl);
      bindHomeStockInteractions(flowCardEl.querySelector("#hsf-flow-body"));
    }
    if (!homeRoot.dataset.hsfBound) {
      homeRoot.dataset.hsfBound = "1";
      window.addEventListener("orderbook-minute-tick", () => {
        commitHomeMinuteUpdate(true);
      });
      window.addEventListener("orderbook-force-refresh", () => {
        homeFlowDisplayed = null;
        commitHomeMinuteUpdate(true);
      });
      homeRoot.addEventListener("click", (e) => {
        if (e.target.closest("details.home-conf4-sub > summary [data-home-copy]")) {
          e.preventDefault();
          return;
        }
        const barCol = e.target.closest("[data-home-flow-sector]");
        if (barCol) {
          selectHomeFlowSector(barCol.dataset.homeFlowSector, Number(barCol.dataset.net || 0));
          return;
        }
        const row = e.target.closest(".hsf-table tbody tr[data-hsf-row]");
        if (row && !e.target.closest("[data-open-stock]")) {
          row.querySelector("[data-open-stock]")?.click();
        }
      });
      homeRoot.addEventListener("keydown", (e) => {
        if (e.key !== "Enter" && e.key !== " ") return;
        const barCol = e.target.closest("[data-home-flow-sector]");
        if (barCol) {
          e.preventDefault();
          selectHomeFlowSector(barCol.dataset.homeFlowSector, Number(barCol.dataset.net || 0));
        }
      });
      homeRoot.addEventListener("change", (e) => {
        const sel = e.target.closest("[data-home-flow-select]");
        if (sel) {
          selectHomeFlowSector(sel.value);
        }
      });
      homeRoot.addEventListener("mousemove", (e) => {
        const wrap = e.target.closest("[data-hsf-chart]");
        const tip = wrap?.querySelector(".hsf-tooltip");
        const col = e.target.closest("[data-home-flow-sector]");
        if (!wrap || !tip) return;
        if (!col) {
          tip.hidden = true;
          return;
        }
        const net = Number(col.dataset.net || 0);
        const infl = Number(col.dataset.inflow || 0);
        const outf = Number(col.dataset.outflow || 0);
        const rank = Number(col.dataset.rank || 0);
        const delta = Number(col.dataset.delta || 0);
        const deltaTxt =
          delta > 0
            ? ` <span class="positive">(\u25B2${delta})</span>`
            : delta < 0
              ? ` <span class="negative">(\u25BC${Math.abs(delta)})</span>`
              : "";
        tip.innerHTML = `
          <div class="hsf-tip-title">${rank ? `#${rank} ` : ""}${esc(col.dataset.homeFlowSector)}${deltaTxt}</div>
          <div class="hsf-tip-row"><span>Net Flow</span><strong class="${net >= 0 ? "positive" : "negative"}">${esc(fmtFlowCr(net, true))}</strong></div>
          <div class="hsf-tip-row"><span>Inflow</span><span class="positive">${esc(fmtFlowCr(infl, true))}</span></div>
          <div class="hsf-tip-row"><span>Outflow</span><span class="negative">${esc(fmtFlowCr(-Math.abs(outf), false))}</span></div>
          <div class="hsf-tip-row"><span>Breadth</span><span>${esc(col.dataset.adv)} : ${esc(col.dataset.dec)} (${esc(col.dataset.count)})</span></div>`;
        const rect = wrap.getBoundingClientRect();
        const x = Math.min(Math.max(e.clientX - rect.left + 12, 8), Math.max(8, rect.width - 196));
        const y = Math.max(e.clientY - rect.top - 104, 8);
        tip.style.left = `${x}px`;
        tip.style.top = `${y}px`;
        tip.hidden = false;
      });
      homeRoot.addEventListener("mouseleave", (e) => {
        if (e.target.closest("[data-hsf-chart]")) {
          const tip = homeRoot.querySelector("[data-hsf-chart] .hsf-tooltip");
          if (tip) tip.hidden = true;
        }
      }, true);
    }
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
      )}</div><div class="journal-analysis-grid"><section class="workspace-card"><h3>Equity & drawdown</h3>${svgCurve(stats.curve)}<div class="side-summary"><span>Long <b class="${cls(stats.long)}">${cash(stats.long)}</b></span><span>Short <b class="${cls(stats.short)}">${cash(stats.short)}</b></span></div></section><section class="workspace-card">${calendar(stats)}</section><section class="workspace-card"><h3>By setup</h3>${stats.setups.length ? stats.setups.map((s) => `<div class="breakdown-row"><span>${esc(s.name)} <small>${s.count} trades</small></span><strong class="${cls(s.pnl)}">${cash(s.pnl)}</strong></div>`).join("") : '<p class="muted">Closed trades build this breakdown.</p>'}</section><section class="workspace-card"><h3>Best & worst day</h3><div class="breakdown-row"><span>Best day <small>${stats.best?.date ? formatDisplayDate(stats.best.date) : "—"}</small></span><strong class="positive">${stats.best ? cash(stats.best.pnl) : "—"}</strong></div><div class="breakdown-row"><span>Worst day <small>${stats.worst?.date ? formatDisplayDate(stats.worst.date) : "—"}</small></span><strong class="negative">${stats.worst ? cash(stats.worst.pnl) : "—"}</strong></div><p class="muted">Net results after recorded fees. No broker synchronization.</p></section></div>`;
  }
  function renderSettings() {
    const p = preferences();
    const headerActions = document.querySelector(".header-actions");
    const accountTrigger = document.querySelector(".account-trigger");
    const workspaceSync = document.getElementById("workspace-sync");
    $("settings-view").innerHTML =
      `<div class="section-head"><div><h2>Settings</h2><p>Preferences sync privately with your account.</p></div></div><section class="workspace-card settings-tools-card"><header class="settings-section-heading"><h3>Workspace tools &amp; account</h3><p>Search, activity feed, help, theme, data source, and account sync.</p></header><div id="settings-tools-slot" class="settings-tools-slot"></div></section><form id="preferences-form" class="workspace-card settings-form"><header class="settings-section-heading"><h3>Workspace preferences</h3><p>Choose how your workspace and risk defaults behave.</p></header><div class="form-grid"><label>Display name<input name="name" value="${esc(p.name || "Trader")}" maxlength="60"></label><label>Chart timeframe<select name="timeframe">${[1, 5, 15, 30].map((t) => `<option value="${t}" ${Number(p.timeframe) === t ? "selected" : ""}>${t} minutes</option>`).join("")}</select></label><label>Default capital ₹<input name="capital" type="number" min="1" value="${Number(p.capital) || 100000}" required></label><label>Risk per trade %<input name="risk" type="number" min=".01" max="100" step="any" value="${Number(p.risk) || 1}" required></label><label>Colour theme<select name="theme"><option value="dark" ${document.documentElement.dataset.theme === "dark" ? "selected" : ""}>Dark</option><option value="light" ${document.documentElement.dataset.theme === "light" ? "selected" : ""}>Light</option></select></label></div><button class="button primary" type="submit">Save preferences</button></form>`;
    const slot = document.getElementById("settings-tools-slot");
    if (slot) {
      if (headerActions) slot.append(headerActions);
      if (accountTrigger) slot.append(accountTrigger);
      if (workspaceSync) slot.append(workspaceSync);
    }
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

  const OB_VISITED_KEY = "ob_created_visited_v1";
  const OB_ALERT_PREFS_KEY = "ob_alert_prefs_v1";
  const alertsFilterState = { ...createFilterState(), multiLevel: true };
  const alertsColSort = {
    bull: { sortKey: null, sortDir: "desc" },
    bear: { sortKey: null, sortDir: "desc" },
  };
  let alertsProgress = null;
  let alertsPollTimer = null;
  let alertsRequestSeq = 0;
  let alertsAbortController = null;
  let obBatchBaseline = { date: "", batchTs: 0, sig: "" };
  let obLatestBatchPreview = null;
  let obAlertPopupState = null;
  let obNotiAudio = null;

  function loadObAlertPrefs() {
    try {
      const raw = JSON.parse(localStorage.getItem(OB_ALERT_PREFS_KEY) || "{}");
      return {
        sound: raw.sound !== false,
        popup: raw.popup !== false,
      };
    } catch {
      return { sound: true, popup: true };
    }
  }

  function saveObAlertPrefs(next) {
    try {
      localStorage.setItem(OB_ALERT_PREFS_KEY, JSON.stringify(next));
    } catch {}
  }

  function playObAlertChime() {
    try {
      if (!obNotiAudio) {
        obNotiAudio = new Audio("/assets/noti.mp3");
        obNotiAudio.preload = "auto";
      }
      obNotiAudio.currentTime = 0;
      const playRes = obNotiAudio.play();
      if (playRes && typeof playRes.catch === "function") {
        playRes.catch(() => {});
      }
    } catch {}
  }

  function bindObAlertMenu() {
    const menu = document.getElementById("ob-alert-menu");
    if (!menu || menu.dataset.bound === "1") return;
    menu.dataset.bound = "1";
    const soundEl = document.getElementById("ob-alert-sound");
    const popupEl = document.getElementById("ob-alert-popup-toggle");
    const badgeEl = document.getElementById("ob-alert-badge");
    const syncUi = () => {
      const p = loadObAlertPrefs();
      if (soundEl) soundEl.checked = p.sound;
      if (popupEl) popupEl.checked = p.popup;
      if (badgeEl) {
        const anyOn = p.sound || p.popup;
        badgeEl.textContent = anyOn ? "ON" : "OFF";
        badgeEl.classList.toggle("is-off", !anyOn);
      }
    };
    syncUi();
    const onToggle = (ev) => {
      const prev = loadObAlertPrefs();
      const next = {
        sound: Boolean(soundEl?.checked),
        popup: Boolean(popupEl?.checked),
      };
      saveObAlertPrefs(next);
      syncUi();
      if (ev?.target === soundEl && next.sound && !prev.sound) {
        playObAlertChime();
      }
      if (ev?.target === popupEl && next.popup && !prev.popup) {
        if (obLatestBatchPreview && (obLatestBatchPreview.bull.length || obLatestBatchPreview.bear.length)) {
          obAlertPopupState = { ...obLatestBatchPreview };
        } else {
          obAlertPopupState = {
            date: alertsDate || activeCalendarSessionDate(Date.now()),
            batchTs: Date.now(),
            timeLabel: "Test Preview",
            bull: [{ symbol: "NIFTY 50", side: "BULL", isNew: true }],
            bear: [{ symbol: "TEST-OLD", side: "BEAR", isNew: false }],
          };
        }
        renderObAlertPopup();
      } else if (!next.popup) {
        obAlertPopupState = null;
        renderObAlertPopup();
      }
    };
    soundEl?.addEventListener("change", onToggle);
    popupEl?.addEventListener("change", onToggle);
    document.addEventListener("click", (ev) => {
      if (menu.open && !ev.target.closest("#ob-alert-menu")) {
        menu.open = false;
      }
    });
  }

  function renderObAlertPopup() {
    let host = document.getElementById("ob-alert-popup");
    const prefs = loadObAlertPrefs();
    if (!obAlertPopupState || !prefs.popup) {
      host?.remove();
      return;
    }
    const { date, timeLabel, bull, bear } = obAlertPopupState;
    if (!bull.length && !bear.length) {
      host?.remove();
      return;
    }
    if (!host) {
      host = document.createElement("aside");
      host.id = "ob-alert-popup";
      host.className = "ob-alert-popup";
      host.setAttribute("aria-live", "polite");
      document.body.appendChild(host);
      host.addEventListener("click", (ev) => {
        if (ev.target.closest("[data-ob-popup-close]")) {
          obAlertPopupState = null;
          renderObAlertPopup();
          return;
        }
        const copyBtn = ev.target.closest("[data-ob-popup-copy]");
        if (copyBtn && obAlertPopupState) {
          const mode = copyBtn.dataset.obPopupCopy;
          const pool =
            mode === "bull"
              ? obAlertPopupState.bull
              : mode === "bear"
                ? obAlertPopupState.bear
                : [...obAlertPopupState.bull, ...obAlertPopupState.bear];
          const syms = [...new Set(pool.map((r) => r.symbol).filter(Boolean))];
          if (!syms.length) {
            A.toast?.("No symbols to copy");
            return;
          }
          navigator.clipboard?.writeText(syms.join(",")).catch(() => {});
          A.toast?.(`Copied ${syms.length} symbols`);
          return;
        }
        const chip = ev.target.closest("[data-ob-popup-open]");
        if (chip && obAlertPopupState) {
          const sym = chip.dataset.obPopupOpen;
          const side = chip.dataset.side || "";
          const pool = side === "BEAR" ? obAlertPopupState.bear : obAlertPopupState.bull;
          const queue = pool.map((r) => ({ sym: r.symbol, side: r.side }));
          const idx = Math.max(0, queue.findIndex((q) => q.sym === sym));
          openStockChartModal({ date: obAlertPopupState.date, queue: queue.length ? queue : [{ sym, side }], index: idx });
        }
      });
    }
    const renderChips = (list, side) =>
      list.length
        ? list
            .map(
              (r) =>
                `<button type="button" class="ob-alert-chip" data-ob-popup-open="${esc(r.symbol)}" data-side="${esc(side)}" title="Open ${esc(r.symbol)} chart">${esc(r.symbol)}</button>`,
            )
            .join("")
        : `<span class="ob-alert-none">None</span>`;
    const renderSideGroups = (list, side) => {
      const newRows = list.filter((r) => r.isNew !== false);
      const oldRows = list.filter((r) => r.isNew === false);
      const parts = [];
      if (newRows.length) {
        parts.push(`
          <div class="ob-alert-group">
            <div class="ob-alert-group-lbl is-new">New (${newRows.length})</div>
            <div class="ob-alert-chips">${renderChips(newRows, side)}</div>
          </div>
        `);
      }
      if (oldRows.length) {
        parts.push(`
          <div class="ob-alert-group">
            <div class="ob-alert-group-lbl is-old">Old (${oldRows.length})</div>
            <div class="ob-alert-chips">${renderChips(oldRows, side)}</div>
          </div>
        `);
      }
      return parts.join("");
    };
    const sideCards = [];
    if (bull.length) {
      sideCards.push(`
        <div class="ob-alert-side bull">
          <div class="ob-alert-side-head">
            <span>▲ Bullish (${bull.length})</span>
            <button type="button" class="ob-alert-popup-btn" data-ob-popup-copy="bull" title="Copy Bullish symbols">📋</button>
          </div>
          ${renderSideGroups(bull, "BULL")}
        </div>
      `);
    }
    if (bear.length) {
      sideCards.push(`
        <div class="ob-alert-side bear">
          <div class="ob-alert-side-head">
            <span>▼ Bearish (${bear.length})</span>
            <button type="button" class="ob-alert-popup-btn" data-ob-popup-copy="bear" title="Copy Bearish symbols">📋</button>
          </div>
          ${renderSideGroups(bear, "BEAR")}
        </div>
      `);
    }
    host.innerHTML = `
      <div class="ob-alert-popup-head">
        <span class="ob-alert-popup-title">🔔 A+ OB Batch · ${esc(timeLabel)}</span>
        <div class="ob-alert-popup-actions">
          <button type="button" class="ob-alert-popup-btn" data-ob-popup-copy="all" title="Copy all symbols in this batch">📋 All</button>
          <button type="button" class="ob-alert-popup-btn" data-ob-popup-close title="Close popup">✕</button>
        </div>
      </div>
      <div class="ob-alert-popup-body${sideCards.length === 1 ? " is-single" : ""}">
        ${sideCards.join("")}
      </div>
    `;
  }
  bindObAlertMenu();

  function loadObVisitedMap() {
    try {
      const raw = localStorage.getItem(OB_VISITED_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  }

  function isObVisited(date, key) {
    if (!date || !key) return false;
    const all = loadObVisitedMap();
    return Boolean(all[date]?.[key]);
  }

  function toggleObVisited(date, key) {
    if (!date || !key) return false;
    const all = loadObVisitedMap();
    if (!all[date]) all[date] = {};
    const next = !all[date][key];
    if (next) all[date][key] = true;
    else delete all[date][key];
    try {
      localStorage.setItem(OB_VISITED_KEY, JSON.stringify(all));
    } catch {}
    return next;
  }

  function updateAlertsProgressDom() {
    const slot = document.getElementById("alerts-progress-slot");
    if (!slot) return;
    const prog = alertsProgress;
    if (!alertsFetching || !prog || prog.status !== "fetching") {
      slot.innerHTML = "";
      return;
    }
    const pct = prog.total > 0 ? Math.min(100, Math.round((prog.completed / prog.total) * 100)) : 0;
    const activeDate = alertsDate || activeCalendarSessionDate(Date.now());
    slot.innerHTML = `<div class="rl-progress-card" style="margin-top:10px"><div class="rl-progress-text">Fetching ${prog.completed} / ${prog.total} stocks for ${esc(formatDisplayDate(activeDate))} (${pct}%)...</div><div class="rl-progress-track"><div class="rl-progress-fill" style="width:${pct}%"></div></div></div>`;
  }

  async function loadAlerts(date = alertsDate, _forceScan = false) {
    const reqSeq = ++alertsRequestSeq;
    if (alertsAbortController) {
      try { alertsAbortController.abort(); } catch {}
    }
    alertsAbortController = new AbortController();
    alertsFetching = true;
    alertsProgress = null;
    if (alertsPollTimer) {
      clearInterval(alertsPollTimer);
      alertsPollTimer = null;
    }
    const targetDate = date || activeCalendarSessionDate(Date.now());
    alertsDate = targetDate;
    if (active === "home") renderHome();

    alertsPollTimer = setInterval(async () => {
      if (reqSeq !== alertsRequestSeq) return;
      try {
        const stRes = await fetch(`/api/replay/gainers-losers/status?date=${encodeURIComponent(targetDate)}`, {
          headers: { Accept: "application/json" },
          cache: "no-store",
        });
        if (!stRes.ok || reqSeq !== alertsRequestSeq) return;
        const st = await stRes.json();
        if (!st.cached && st.status === "fetching") {
          alertsProgress = st;
          if (active === "home") updateAlertsProgressDom();
        }
      } catch {}
    }, 450);

    try {
      const res = await fetch(`/api/alerts/ob-created?date=${encodeURIComponent(targetDate)}`, {
        cache: "no-store",
        signal: alertsAbortController.signal,
      });
      if (reqSeq === alertsRequestSeq) {
        if (res.ok) {
          alertsData = await res.json();
          alertsDate = alertsData.date || targetDate;
        } else {
          alertsData = {
            date: targetDate,
            cachedHistoricalDates: alertsData?.cachedHistoricalDates || [],
            bullish: [],
            bearish: [],
            error: `HTTP ${res.status}`,
          };
        }
      }
    } catch (err) {
      if (err?.name !== "AbortError" && reqSeq === alertsRequestSeq && !alertsData) {
        alertsData = { date: targetDate, cachedHistoricalDates: [], bullish: [], bearish: [], error: err?.message || "Failed to load" };
      }
    } finally {
      if (reqSeq === alertsRequestSeq) {
        if (alertsPollTimer) {
          clearInterval(alertsPollTimer);
          alertsPollTimer = null;
        }
        alertsProgress = null;
        alertsFetching = false;
        if (active === "home") renderHome();
      }
    }
  }

  function renderAPlusObSection(viewEl) {
    if (!viewEl) return;
    syncRolloverCalendarDate();
    if (!alertsData && !alertsFetching) {
      loadAlerts(alertsDate || activeCalendarSessionDate(Date.now()));
    }
    const sess = latestTradingSession(Date.now());
    const defaultDate = activeCalendarSessionDate(Date.now());
    const d = alertsData || {
      date: alertsDate || defaultDate,
      cachedHistoricalDates: [],
      bullish: [],
      bearish: [],
    };
    const activeDate = d.date || alertsDate || defaultDate;
    const isLiveMarket = Boolean(sess.live && activeDate === sess.date);
    const nowMs = Date.now();
    const updStr = d.updatedAt ? formatRankTime(d.updatedAt) : "—";
    const visitedMap = loadObVisitedMap()[activeDate] || {};
    const af = alertsFilterState;
    const needSignals = af.pdhl || af.orb || af.ema;
    const signalsRes = needSignals
      ? ensureUniversalStockSignals(activeDate, {
          smcObTf: 10,
          onReady: () => {
            if (active === "home") renderAPlusObSection(viewEl);
          },
        })
      : null;

    const filterObList = (rawList, sideKey) => {
      let list = Array.isArray(rawList) ? [...rawList] : [];
      if (isLiveMarket) {
        list = list.filter((r) => {
          if (r.confirmStatus !== "failed") return true;
          const failTs = Number(r.confirmTime ?? r.closeTime ?? 0);
          return !failTs || nowMs - failTs < 15 * 60 * 1000;
        });
      }
      if (signalsRes) {
        list = enrichRowsWithUniversalSignals(list, signalsRes);
      }
      if (af.ob) list = list.filter((r) => (r.confirmStatus || "confirmed") === "confirmed");
      if (af.obClearance) list = list.filter((r) => r.cleared1Pct);
      if (af.obMax1Pct) list = list.filter((r) => r.within1PctCandle);
      if (af.obEmaTouch) list = list.filter((r) => r.emaTouch);
      if (af.multiLevel) list = list.filter((r) => r.isAPlus === true && (r.confirmStatus || "confirmed") === "confirmed");
      if (af.range) {
        ensureRangeSymbols(activeDate, {
          onReady: () => {
            if (active === "home") renderAPlusObSection(viewEl);
          },
        });
        list = list.filter((r) => hasRangeSignal(r.symbol, activeDate) === true);
      }
      if (af.turnover) list = list.filter((r) => r.turnoverPass === true);
      if (af.pdhl && signalsRes) list = list.filter((r) => r.pdhlBreakoutTs != null);
      if (af.orb && signalsRes) list = list.filter((r) => r.orbBreakoutTs != null);
      if (af.ema && signalsRes) list = list.filter((r) => r.dailyEmaAligned === true);
      if (af.sector && af.sector !== "all") {
        list = list.filter((r) => (r.sector || "") === af.sector);
      }
      const sortObj = alertsColSort[sideKey] || { sortKey: null, sortDir: "desc" };
      if (!sortObj.sortKey) return list;
      return sortNumericRows(list, sortObj, {
        alertCloseTime: (r) => r.alertCloseTime,
        confirmTime: (r) => r.confirmTime ?? r.closeTime,
        closeTime: (r) => r.closeTime,
        symbol: (r) => r.symbol,
        sectorRank: (r) => r.sectorRank,
        qualityCount: (r) => (r.isAPlus ? 1 : 0) + (r.cleared1Pct ? 1 : 0) + (r.within1PctCandle ? 1 : 0) + (r.emaTouch ? 1 : 0),
        score: (r) => r.score,
        changePct: (r) => r.changePct,
      });
    };

    const rawBull = filterObList(d.bullish || [], "bull");
    const rawBear = filterObList(d.bearish || [], "bear");
    const rowBatchTs = (r) => Number(r.closeTime ?? r.confirmTime ?? r.alertCloseTime ?? 0);
    const dedupeFirstObBySymbol = (list) => {
      const earliestBySym = new Map();
      for (const r of list) {
        const prev = earliestBySym.get(r.symbol);
        if (!prev || rowBatchTs(r) < rowBatchTs(prev)) {
          earliestBySym.set(r.symbol, r);
        }
      }
      const kept = new Set(earliestBySym.values());
      return list.filter((r) => kept.has(r));
    };
    const bullRows = dedupeFirstObBySymbol(rawBull);
    const bearRows = dedupeFirstObBySymbol(rawBear);

    const allFiltered = [...rawBull, ...rawBear];
    const latestBatchTs = allFiltered.reduce((mx, r) => Math.max(mx, rowBatchTs(r)), 0);
    const tagNewVsOld = (allList) => {
      if (latestBatchTs <= 0) return [];
      const earlierSyms = new Set(
        allList.filter((r) => rowBatchTs(r) < latestBatchTs).map((r) => r.symbol),
      );
      return allList
        .filter((r) => rowBatchTs(r) === latestBatchTs)
        .map((r) => ({ ...r, isNew: !earlierSyms.has(r.symbol) }));
    };
    const latestBull = tagNewVsOld(rawBull);
    const latestBear = tagNewVsOld(rawBear);
    const latestBatchSig = [...latestBull, ...latestBear]
      .map((r) => `${r.side}|${r.symbol}|${rowBatchTs(r)}`)
      .sort()
      .join(",");

    if (latestBull.length || latestBear.length) {
      obLatestBatchPreview = {
        date: activeDate,
        batchTs: latestBatchTs,
        timeLabel: formatRankTime(latestBatchTs),
        bull: latestBull,
        bear: latestBear,
      };
    }

    if (alertsData && d.date === activeDate) {
      if (obBatchBaseline.date !== activeDate) {
        obBatchBaseline = { date: activeDate, batchTs: latestBatchTs, sig: latestBatchSig };
      } else if (
        latestBatchTs > 0 &&
        (latestBatchTs > obBatchBaseline.batchTs ||
          (latestBatchTs === obBatchBaseline.batchTs && latestBatchSig && latestBatchSig !== obBatchBaseline.sig))
      ) {
        obBatchBaseline = { date: activeDate, batchTs: latestBatchTs, sig: latestBatchSig };
        const alertPrefs = loadObAlertPrefs();
        if (alertPrefs.sound) playObAlertChime();
        if (alertPrefs.popup && (latestBull.length || latestBear.length)) {
          obAlertPopupState = {
            date: activeDate,
            batchTs: latestBatchTs,
            timeLabel: formatRankTime(latestBatchTs),
            bull: latestBull,
            bear: latestBear,
          };
          renderObAlertPopup();
        }
      }
    }

    const allSectors = [...new Set([...(d.bullish || []), ...(d.bearish || [])].map((r) => r.sector).filter(Boolean))].sort();

    const renderObTable = (rows, sideKey) => {
      const sortObj = alertsColSort[sideKey] || { sortKey: null, sortDir: "desc" };
      const thBtn = (label, key, title = "") =>
        renderSortableThHtml({
          label,
          key,
          activeKey: sortObj.sortKey,
          sortDir: sortObj.sortDir,
          title,
        }).replace('data-utf-sort="', `data-ob-sort-side="${sideKey}" data-utf-sort="`);
      return `
        <div class="sf-table-wrap ob-created-scroll">
          <table class="sf-table ob-created-table">
            <thead>
              <tr>
                <th style="width:28px" title="Visited">&#10003;</th>
                ${thBtn("Alert", "alertCloseTime", "Pre-close alert time (1m before 10M candle close)")}
                ${thBtn("Confirm", "confirmTime", "OB confirmation time (10M candle close)")}
                ${thBtn("Symbol", "symbol", "Sort alphabetically by Symbol")}
                ${thBtn("Sector", "sectorRank", "Sector rank at OB formation time")}
                ${thBtn("Quality", "qualityCount", "Matching OB quality tags (A+, >1%, <1%, EMA)")}
                ${thBtn("Score", "score", "OB Quality Score (0/3 to 3/3)")}
                ${thBtn("% Chg", "changePct", "Session % Change")}
              </tr>
            </thead>
            <tbody>
              ${
                rows.length
                  ? rows
                      .map((r) => {
                        const entryKey = `${r.side}|${r.symbol}|${r.closeTime}`;
                        const visited = Boolean(visitedMap[entryKey]);
                        const scoreCls = r.score >= 3 ? "is-score-3" : r.score === 2 ? "is-score-2" : "is-score-low";
                        const secCls = r.sectorPolarity === "bullish" ? "positive" : r.sectorPolarity === "bearish" ? "negative" : "rl-muted";
                        const secText = r.sectorRank != null ? `#${r.sectorRank}` : "—";
                        const secTitle = r.sector && r.sectorRank != null
                          ? `${r.sector} · ${r.sectorPolarity === "bullish" ? "Bullish" : "Bearish"} #${r.sectorRank}/${r.sectorTotal} at ${r.confirmTimeIst || r.timeIst}`
                          : (r.sector || "");
                        const chgCls = r.changePct >= 0 ? "positive" : "negative";
                        const chgTxt = `${r.changePct >= 0 ? "+" : ""}${Number(r.changePct || 0).toFixed(2)}%`;
                        const alertTxt = r.alertTimeIst || "—";
                        const confirmCellHtml = r.confirmStatus === "failed"
                          ? `<span class="negative" style="font-weight:600" title="Alert OB did not hold at 10M close">Failed</span>`
                          : r.confirmStatus === "pending"
                            ? `<span class="rl-muted" title="10M candle still forming">Pending</span>`
                            : esc(r.confirmTimeIst || r.timeIst || "—");
                        const qualHtml = renderObQualityTagsHtml(r);
                        const isNewBatch = latestBatchTs > 0 && rowBatchTs(r) === latestBatchTs;
                        return `<tr class="ob-created-row ${r.side === "BULL" ? "bullish" : "bearish"}${visited ? " is-visited" : ""}${isNewBatch ? " ob-row-new-batch" : ""}">
                          <td><button type="button" class="ob-tick-btn${visited ? " is-on" : ""}" data-ob-visit-date="${esc(activeDate)}" data-ob-visit-key="${esc(entryKey)}" title="${visited ? "Mark as unvisited" : "Mark as visited"}">${visited ? "✓" : ""}</button></td>
                          <td class="hr-time">${esc(alertTxt)}</td>
                          <td class="hr-time">${confirmCellHtml}</td>
                          <td><button type="button" class="ob-created-open" data-open-stock="${esc(r.symbol)}" data-stock-date="${esc(activeDate)}" data-side="${esc(r.side)}"><b class="hr-sym">${esc(r.symbol)}</b></button></td>
                          <td><span class="ob-sec-cell ${secCls}" title="${esc(secTitle)}">${esc(secText)}</span></td>
                          <td>${qualHtml}</td>
                          <td><span class="ob-score-pill ${scoreCls}" title=">=1%: ${r.cleared1Pct ? "Yes" : "No"} · <=1%: ${r.within1PctCandle ? "Yes" : "No"} · EMA: ${r.emaTouch ? "Yes" : "No"}">${r.score}/${r.maxScore}</span></td>
                          <td class="${chgCls}" style="font-weight:700">${esc(chgTxt)}</td>
                        </tr>`;
                      })
                      .join("")
                  : `<tr><td colspan="8" class="muted pick-none">No 10M OB matching filters (≤ 1:00 PM IST)…</td></tr>`
              }
            </tbody>
          </table>
        </div>
      `;
    };

    const prog = alertsProgress;
    const progPct = prog && prog.total > 0 ? Math.min(100, Math.round((prog.completed / prog.total) * 100)) : 0;

    viewEl.innerHTML = `
      <section class="workspace-card" style="margin-bottom:14px">
        <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px">
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
            <span class="muted" style="font-size:13px">Session Date:</span>
            ${renderDateCalendarHtml({
              id: "alerts-ob-date",
              date: activeDate,
              cachedDates: d.cachedHistoricalDates || [],
              maxDays: 45,
              compact: false,
              showNiftyBtn: true,
              showStatusPill: true,
            })}
            <button type="button" id="alerts-scan-btn" class="rl-btn alerts-refresh-btn ${alertsFetching ? "is-refreshing" : ""}" ${alertsFetching ? "disabled" : ""} title="${alertsFetching ? "Refreshing..." : "Refresh"}" aria-label="${alertsFetching ? "Refreshing" : "Refresh"}"><svg class="alerts-refresh-icon" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><polyline points="21 3 21 9 15 9"/></svg></button>
            ${renderUniversalFilterMenuHtml({ f: af, sectors: allSectors })}
          </div>
          <div class="muted" style="font-size:12px">
            10M Unfiltered OB (≤ 1:00 PM IST) · Newest first · Last update: <b>${esc(updStr)}</b>
          </div>
        </div>
        <div id="alerts-progress-slot">${
          alertsFetching && prog && prog.status === "fetching"
            ? `<div class="rl-progress-card" style="margin-top:10px">
                 <div class="rl-progress-text">Fetching ${prog.completed} / ${prog.total} stocks for ${esc(formatDisplayDate(activeDate))} (${progPct}%)...</div>
                 <div class="rl-progress-track"><div class="rl-progress-fill" style="width:${progPct}%"></div></div>
               </div>`
            : ""
        }</div>
      </section>

      <section class="workspace-card home-tracker-panel" aria-label="A+ OB">
        <header class="home-engine-head">
          <h3>A+ OB <small class="muted">(All 10M OBs · Sector &amp; Score)</small></h3>
        </header>
        <div class="home-engine-cols">
          <div class="home-engine-col bull">
            <div class="home-col-head">
              <h4>▲ Bullish OB (${bullRows.length})</h4>
              <button type="button" class="home-copy-btn" data-alerts-copy="bullish" title="Copy Bullish OB symbols for TradingView">📋</button>
            </div>
            <div class="home-rank-list">${renderObTable(bullRows, "bull")}</div>
          </div>
          <div class="home-engine-col bear">
            <div class="home-col-head">
              <h4>▼ Bearish OB (${bearRows.length})</h4>
              <button type="button" class="home-copy-btn" data-alerts-copy="bearish" title="Copy Bearish OB symbols for TradingView">📋</button>
            </div>
            <div class="home-rank-list">${renderObTable(bearRows, "bear")}</div>
          </div>
        </div>
      </section>
    `;

    bindDateCalendar(viewEl, {
      id: "alerts-ob-date",
      date: activeDate,
      onRefresh: () => renderAPlusObSection(viewEl),
      onSelectDate: (picked) => {
        alertsDate = picked;
        alertsDatePinned = picked !== activeCalendarSessionDate(Date.now());
        alertsData = null;
        loadAlerts(picked, false);
      },
    });
    bindUniversalTableInteractions(viewEl, () => alertsFilterState, {
      onUpdate: () => renderAPlusObSection(viewEl),
      onSortColumn: (key, btn) => {
        const sideKey = btn?.dataset?.obSortSide;
        if (alertsColSort[sideKey] && key) {
          toggleColumnSort(alertsColSort[sideKey], key);
          renderAPlusObSection(viewEl);
        }
      },
    });
  }

  function renderAlerts() {
    const viewEl = $("alerts-view");
    if (!viewEl) return;
    const { snapshot, status } = getState();
    const rev = status?.revision ?? snapshot[0]?.lastCandleAt ?? 0;
    if (A.getHomeSummary && (!homeSummaryData || homeSummaryData.revision !== rev)) {
      loadHomeSummary(false);
    }
    const engineOrder = ["orderblock", "tredye", "blockradar", "market-lab"];
    const fallbackOb = {
      id: "orderblock",
      name: "OrderBlock",
      view: "terminal",
      scoreLabel: "Conviction",
      bullish: snapshot.filter((s) => s.direction === "bullish" && s.rank > 0).sort((a, b) => a.rank - b.rank).slice(0, 5),
      bearish: snapshot.filter((s) => s.direction === "bearish" && s.rank > 0).sort((a, b) => a.rank - b.rank).slice(0, 5),
    };
    const renderEngineCard = (engId) => {
      const eng =
        homeSummaryData?.engines?.[engId] ||
        (engId === "orderblock"
          ? fallbackOb
          : {
              id: engId,
              name: engId === "tredye" ? "Tredye" : engId === "blockradar" ? "BlockRadar" : "Market Lab",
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
                const moveDir = delta == null || delta === 0 ? "flat" : delta > 0 ? "up" : "down";
                const moveBadge =
                  moveDir === "flat"
                    ? '<span class="hr-move flat">—</span>'
                    : moveDir === "up"
                      ? `<span class="hr-move up">▲${delta}</span>`
                      : `<span class="hr-move down">▼${Math.abs(delta)}</span>`;
                const timeStr = formatRankTime(tr?.updatedAt || r.lastCandleAt || homeSummaryData?.asOf);
                return `<button type="button" class="home-rank-card ${side}" data-open-stock="${esc(r.symbol)}" data-rank-move="${moveDir}" data-rank="${r.rank}"><span class="hr-rank">#${r.rank}</span>${moveBadge}<b class="hr-sym">${esc(r.symbol)}</b><strong class="hr-chg ${cls(r.change)}">${pct(r.change)}</strong><span class="hr-time">${esc(timeStr)}</span></button>`;
              })
              .join("")
          : '<p class="muted pick-none">Waiting…</p>';
      return `<article class="workspace-card home-engine-panel" data-engine-card="${esc(engId)}"><header class="home-engine-head"><h3>${esc(eng.name)}</h3><button type="button" class="text-button hr-open-btn" data-navigate="${esc(eng.view)}">Open ↗</button></header><div class="home-engine-cols"><div class="home-engine-col bull"><div class="home-col-head"><h4>Bullish (${(eng.bullish || []).length})</h4><button type="button" class="home-copy-btn" data-home-copy="engine:${esc(engId)}:bullish" title="Copy Bullish Top 5 symbols for TradingView">📋</button></div><div class="home-rank-list">${renderRows(eng.bullish || [], "bullish")}</div></div><div class="home-engine-col bear"><div class="home-col-head"><h4>Bearish (${(eng.bearish || []).length})</h4><button type="button" class="home-copy-btn" data-home-copy="engine:${esc(engId)}:bearish" title="Copy Bearish Top 5 symbols for TradingView">📋</button></div><div class="home-rank-list">${renderRows(eng.bearish || [], "bearish")}</div></div></div></article>`;
    };
    const conf4 = homeSummaryData?.confluence4 || { bullish: [], bearish: [] };
    const renderConf4Rows = (list, side, timeField, emptyMsg) =>
      list.length
        ? list
            .map(
              (r) =>
                `<button type="button" class="home-conf4-row ${side}" data-open-stock="${esc(r.symbol)}" data-all4-ts="${r.allFourTs ?? ""}" data-side="${side === "bullish" ? "BULL" : "BEAR"}"><span class="hr-time">${esc(r[timeField] || "—")}</span><b class="hr-sym">${esc(r.symbol)}</b><span class="home-sec-col" data-open-sector="${esc(r.sector || "")}" title="Open ${esc(r.sector || "")} index chart">${esc(r.sector || "—")}</span><strong class="hr-chg ${cls(r.change)}">${pct(r.change)}</strong></button>`,
            )
            .join("")
        : `<p class="muted pick-none">${emptyMsg}</p>`;
    const renderConf4Buckets = (list, side) => {
      const ob10mRows = list
        .filter((r) => (r.smcObTs ?? r.firstObTs) != null)
        .map((r) => ({ ...r, obDisplayTimeIst: r.smcObTimeIst || r.firstObTimeIst || "—", obDisplayTs: r.smcObTs ?? r.firstObTs }))
        .sort((a, b) => b.obDisplayTs - a.obDisplayTs || a.symbol.localeCompare(b.symbol));
      const orbRows = list.filter((r) => r.orbBreakoutTs != null).sort((a, b) => b.orbBreakoutTs - a.orbBreakoutTs || a.symbol.localeCompare(b.symbol));
      const pdhlRows = list.filter((r) => r.pdhlBreakoutTs != null).sort((a, b) => b.pdhlBreakoutTs - a.pdhlBreakoutTs || a.symbol.localeCompare(b.symbol));
      const buckets = [
        { key: "ob10m", title: "OB (10M)", rows: ob10mRows, timeField: "obDisplayTimeIst", empty: "No 10M OB detected yet…" },
        { key: "orb", title: "30M / 1H ORB Breakout (≤ 1PM)", rows: orbRows, timeField: "orbBreakoutTimeIst", empty: "No ORB breakouts yet…" },
        { key: "pdhl", title: "PDHL Breakout (≤ 1PM)", rows: pdhlRows, timeField: "pdhlBreakoutTimeIst", empty: "No PDHL breakouts yet…" },
        { key: "all", title: "All 4/4 Stocks", rows: list, timeField: "firstTimeIst", empty: "No 4/4 Confluence yet…" },
      ];
      return buckets
        .map((b) => {
          const bucketId = `${side}:${b.key}`;
          const isOpen = conf4BucketOpen.get(bucketId) ?? (b.key === "ob10m" || b.key === "orb");
          return `<details class="home-conf4-sub" data-conf4-bucket="${esc(bucketId)}"${isOpen ? " open" : ""}><summary class="home-conf4-subhead"><span class="home-conf4-title"><span class="home-conf4-caret" aria-hidden="true">\u25B8</span>${b.title}</span><span class="home-conf4-submeta"><span>${b.rows.length}</span><button type="button" class="home-copy-btn" data-home-copy="conf4:${side}:${b.key}" title="Copy ${esc(b.title)} symbols for TradingView">📋</button></span></summary><div class="home-rank-list home-scroll-5">${renderConf4Rows(b.rows, side, b.timeField, b.empty)}</div></details>`;
        })
        .join("");
    };
    const conf4Section = `
      <section class="workspace-card home-tracker-panel" aria-label="4/4 Confluence Leaders">
        <header class="home-engine-head">
          <h3>4/4 Confluence Leaders <small class="muted">(Top 10 in All 4 Engines · 1m)</small></h3>
        </header>
        <div class="home-engine-cols">
          <div class="home-engine-col bull"><div class="home-col-head"><h4>Bullish Leaders (${conf4.bullish.length})</h4></div>${renderConf4Buckets(conf4.bullish, "bullish")}</div>
          <div class="home-engine-col bear"><div class="home-col-head"><h4>Bearish Leaders (${conf4.bearish.length})</h4></div>${renderConf4Buckets(conf4.bearish, "bearish")}</div>
        </div>
      </section>`;
    viewEl.innerHTML = `<div class="home home-v2">${conf4Section}<section class="home-engines-grid" id="home-engines-grid" aria-label="4-Engine Live Top 5 Summary">${engineOrder.map(renderEngineCard).join("")}</section></div>`;
    for (const detail of viewEl.querySelectorAll("details.home-conf4-sub")) {
      const id = detail.dataset.conf4Bucket;
      if (id && conf4BucketOpen.has(id)) detail.open = conf4BucketOpen.get(id);
      if (!detail.dataset.toggleBound) {
        detail.dataset.toggleBound = "1";
        detail.addEventListener("toggle", () => {
          if (detail.dataset.conf4Bucket) conf4BucketOpen.set(detail.dataset.conf4Bucket, detail.open);
        });
      }
    }
    if (!viewEl.dataset.intradayBound) {
      viewEl.dataset.intradayBound = "1";
      viewEl.addEventListener("click", (e) => {
        if (e.target.closest("details.home-conf4-sub > summary [data-home-copy]")) {
          e.preventDefault();
        }
      });
    }
  }

  let bmFilterTag = "all";
  let bmFilterDate = "all";
  const bmColSort = { sortKey: "savedAt", sortDir: "desc" };

  function renderBookmarkedSetups() {
    const host = document.getElementById("journal-bookmarks-panel");
    if (!host) return;
    const all = listBookmarks();
    const dates = [...new Set(all.map((b) => b.date).filter(Boolean))].sort().reverse();
    let list = all.filter((b) => {
      if (bmFilterTag !== "all" && !(b.tags || []).includes(bmFilterTag)) return false;
      if (bmFilterDate !== "all" && b.date !== bmFilterDate) return false;
      return true;
    });
    if (bmColSort.sortKey) {
      list = sortNumericRows(list, bmColSort, {
        savedAt: (b) => b.savedAt || 0,
        date: (b) => Date.parse(b.date + "T09:15:00+05:30") || 0,
      });
    }
    host.innerHTML = `
      <section class="workspace-card">
        <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;margin-bottom:10px">
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
            <h3 style="margin:0">★ Bookmarked Setups (${list.length})</h3>
            <select id="bm-filter-tag" class="select" style="min-width:120px" aria-label="Filter bookmarks by tag">
              <option value="all" ${bmFilterTag === "all" ? "selected" : ""}>All Tags</option>
              ${BOOKMARK_TAGS.map((t) => `<option value="${esc(t)}" ${bmFilterTag === t ? "selected" : ""}>${esc(t)}</option>`).join("")}
            </select>
            <select id="bm-filter-date" class="select" style="min-width:130px" aria-label="Filter bookmarks by date">
              <option value="all" ${bmFilterDate === "all" ? "selected" : ""}>All Dates</option>
              ${dates.map((dt) => `<option value="${esc(dt)}" ${bmFilterDate === dt ? "selected" : ""}>${esc(formatDisplayDate(dt))}</option>`).join("")}
            </select>
          </div>
          <button type="button" id="bm-copy-syms" class="button small subtle" title="Copy bookmarked symbols for TradingView">📋 Copy (${list.length})</button>
        </div>
        <div class="sf-table-wrap">
          <table class="sf-table ob-created-table">
            <thead>
              <tr>
                ${renderSortableThHtml("Date", "date", bmColSort, "Sort by session date")}
                <th>Symbol</th>
                <th>Sector</th>
                <th>Tags</th>
                <th>Remark</th>
                <th style="width:90px">Actions</th>
              </tr>
            </thead>
            <tbody>
              ${
                list.length
                  ? list
                      .map((b) => `<tr>
                        <td><b>${esc(formatDisplayDate(b.date))}</b></td>
                        <td><button type="button" class="ob-created-open" data-bm-open-sym="${esc(b.symbol)}" data-bm-open-date="${esc(b.date)}"><b class="hr-sym">${esc(b.symbol)}</b></button></td>
                        <td><span class="rl-muted">${esc(b.sector || "—")}</span></td>
                        <td>${(b.tags || []).length ? b.tags.map((t) => `<span class="bm-tag-badge">${esc(t)}</span>`).join("") : '<span class="rl-muted">—</span>'}</td>
                        <td>${b.remark ? esc(b.remark) : '<span class="rl-muted">—</span>'}</td>
                        <td>
                          <button type="button" class="rl-btn" data-bm-edit-sym="${esc(b.symbol)}" data-bm-edit-date="${esc(b.date)}" style="padding:2px 6px;font-size:11px" title="Edit tags & remark">✎</button>
                          <button type="button" class="rl-btn" data-bm-del-sym="${esc(b.symbol)}" data-bm-del-date="${esc(b.date)}" style="padding:2px 6px;font-size:11px;color:#ff4d6d" title="Remove bookmark">🗑</button>
                        </td>
                      </tr>`)
                      .join("")
                  : `<tr><td colspan="6" class="muted pick-none">No bookmarked charts yet. Click ☆ on any stock chart to save with tags &amp; remark.</td></tr>`
              }
            </tbody>
          </table>
        </div>
      </section>
    `;
    host.querySelector("#bm-filter-tag")?.addEventListener("change", (e) => {
      bmFilterTag = e.target.value || "all";
      renderBookmarkedSetups();
    });
    host.querySelector("#bm-filter-date")?.addEventListener("change", (e) => {
      bmFilterDate = e.target.value || "all";
      renderBookmarkedSetups();
    });
    host.querySelector("#bm-copy-syms")?.addEventListener("click", () => {
      const syms = [...new Set(list.map((b) => b.symbol))];
      if (!syms.length) {
        A.toast?.("No bookmarked symbols to copy");
        return;
      }
      navigator.clipboard?.writeText(syms.join(",")).catch(() => {});
      A.toast?.(`Copied ${syms.length} bookmarked symbols`);
    });
    host.querySelectorAll("[data-utf-sort]").forEach((th) => {
      th.addEventListener("click", () => {
        toggleColumnSort(bmColSort, th.dataset.utfSort);
        renderBookmarkedSetups();
      });
    });
    host.querySelectorAll("[data-bm-open-sym]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const sym = btn.dataset.bmOpenSym;
        const dt = btn.dataset.bmOpenDate;
        const sameDateQueue = list.filter((x) => x.date === dt).map((x) => ({ sym: x.symbol }));
        const idx = Math.max(0, sameDateQueue.findIndex((x) => x.sym === sym));
        openStockChartModal({ date: dt, queue: sameDateQueue.length ? sameDateQueue : [{ sym }], index: idx });
      });
    });
    host.querySelectorAll("[data-bm-edit-sym]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const sym = btn.dataset.bmEditSym;
        const dt = btn.dataset.bmEditDate;
        const item = list.find((x) => x.symbol === sym && x.date === dt);
        openBookmarkDialog({ symbol: sym, date: dt, sector: item?.sector || "", onSaved: renderBookmarkedSetups });
      });
    });
    host.querySelectorAll("[data-bm-del-sym]").forEach((btn) => {
      btn.addEventListener("click", () => {
        removeBookmark(btn.dataset.bmDelSym, btn.dataset.bmDelDate);
        renderBookmarkedSetups();
      });
    });
  }
  window.addEventListener("orderbook-bookmarks-changed", () => {
    if (active === "journal") renderBookmarkedSetups();
  });

  function render(view) {
    const changed = active !== view;
    active = view;
    if (changed) hidePreview();
    if (changed && view !== "home") homeFlowStore.stopPlayback({ notify: false });
    if (view === "home") renderHome();
    if (view === "journal") renderBookmarkedSetups();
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
    const jSortBtn = e.target.closest("[data-journal-sort]");
    if (jSortBtn) {
      toggleColumnSort(journalColSort, jSortBtn.dataset.journalSort);
      for (const btn of document.querySelectorAll("[data-journal-sort]")) {
        const activeBtn = btn.dataset.journalSort === journalColSort.sortKey;
        btn.classList.toggle("is-active", activeBtn);
        const arrow = btn.querySelector(".utf-sort-arrow");
        if (arrow) arrow.textContent = activeBtn ? (journalColSort.sortDir === "asc" ? "▲" : "▼") : "⇅";
      }
      journalPage = 1;
      A.render();
      return;
    }
    const obVisitBtn = e.target.closest("[data-ob-visit-key]");
    if (obVisitBtn) {
      e.preventDefault();
      e.stopPropagation();
      const dStr = obVisitBtn.dataset.obVisitDate || alertsDate || "";
      const key = obVisitBtn.dataset.obVisitKey || "";
      const next = toggleObVisited(dStr, key);
      obVisitBtn.classList.toggle("is-on", next);
      obVisitBtn.textContent = next ? "✓" : "";
      obVisitBtn.title = next ? "Mark as unvisited" : "Mark as visited";
      obVisitBtn.closest(".ob-created-row")?.classList.toggle("is-visited", next);
      return;
    }
    const alertsCopy = e.target.closest("[data-alerts-copy]");
    if (alertsCopy) {
      const side = alertsCopy.dataset.alertsCopy;
      const scope = alertsCopy.closest(".home-engine-col") || homeRoot;
      const list = [
        ...new Set(
          [...scope.querySelectorAll("[data-open-stock]")]
            .map((el) => el.dataset.openStock)
            .filter(Boolean),
        ),
      ];
      if (!list.length) {
        A.toast?.("No symbols to copy yet");
        return;
      }
      navigator.clipboard?.writeText(list.join(",")).catch(() => {});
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
    const secEl = e.target.closest("[data-open-sector]");
    if (secEl) {
      const sec = secEl.dataset.openSector;
      if (sec && sec !== "—") {
        e.preventDefault();
        e.stopPropagation();
        hidePreview();
        const sessionDate = secEl.dataset.sectorDate || homeSummaryData?.sessionDate || getState().sessionDate || new Date(Date.now() + 19800000).toISOString().slice(0, 10);
        openStockChartModal({
          date: sessionDate,
          queue: [{ sym: sec, sector: sec, kind: "sector" }],
          index: 0,
        });
        return;
      }
    }
    const stock = e.target.closest("[data-open-stock]");
    if (stock) {
      hidePreview();
      const scope = stock.closest(".home-conf4-sub, .home-rank-list, .sector-members, .home-engine-col, .hsf-stocks-panel") || homeRoot;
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
      const sessionDate = stock.dataset.stockDate || homeSummaryData?.sessionDate || getState().sessionDate || new Date(Date.now() + 19800000).toISOString().slice(0, 10);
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
      journalColSort.sortKey = null;
      for (const btn of document.querySelectorAll("[data-journal-sort]")) {
        btn.classList.remove("is-active");
        const arrow = btn.querySelector(".utf-sort-arrow");
        if (arrow) arrow.textContent = "⇅";
      }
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
