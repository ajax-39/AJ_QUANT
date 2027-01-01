import { createStockChart } from "./chart-loader.js";
import { getChartPrefs, setChartPrefs, renderIndicatorMenuHtml, bindIndicatorMenu, formatHoverOhlc } from "./chart-prefs.js";
import { exchangeSession, istDate, latestTradingSession, activeCalendarSessionDate } from "./exchange-calendar.js";
import { renderDateCalendarHtml, bindDateCalendar } from "./date-calendar.js";
import { fetchIndexSummary, mountSideIndexChart, openStockChartModal, normalizeChartTitleSymbol } from "./stock-chart-modal.js";
import { renderBookmarkBtnHtml, openBookmarkDialog } from "./bookmarks.js";
import {
  toggleColumnSort,
  sortNumericRows,
  applyUniversalFilterRows,
  formatSignedPctText,
  renderSectorRankBadgeHtml,
  pickMatchingSmcObHit,
  invalidateSectorCaches,
} from "./universal-table-filter.js";

const esc = (v) =>
  String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const ENGINE_LABELS = {
  orderblock: "OrderBlock",
  tredye: "Tredye",
  blockradar: "BlockRadar",
  "market-lab": "Market Lab",
};

const ENGINES = ["orderblock", "tredye", "blockradar", "market-lab"];

const state = {
  initialized: false,
  dates: [],
  cachedHistoricalDates: [],
  config: null,
  status: null,
  metricsCatalog: {},
  sectorBySymbol: {},
  selectedDate: "",
  activeTab: "gainers", // "gainers" | "daytop" | "timeline" | "board"
  engine: "orderblock",
  mode: "simplified", // "simplified" | "detailed"
  stepMinutes: 5, // 1 | 5
  topN: 10,
  search: "",
  checkpoints: [],
  checkpointIdx: 0,
  playing: false,
  playSpeed: 5,
  playTimer: null,
  boardData: null,
  crossData: null,
  symbols: [],
  timelineSymbol: "",
  timelineEngines: [...ENGINES],
  timelineParams: {}, // engineId -> Set(paramKey)
  timelineData: null,
  summaryData: null,
  summaryTopN: 5,
  indMenuOpen: false,
  popupSummary: null,
  popupSideTarget: null,
  popupSideTf: null,
  popupNiftyTf: 5,
  popupSideSummary: null,
  popupSideLoading: false,
  popupQueue: [],
  popupIndex: -1,
  confluenceMinEngines: 4,
  confluenceFilterPdhl: false,
  confluenceFilterOrb: false,
  confluenceFilterPending: false,
  confluence4Data: null,
  dayTopN: 5,
  dayTopEngine: "all",
  dayTopSort: "all4",
  dayTopSortBull: "all4",
  dayTopSortBear: "all4",
  dayTopData: null,
  gainersData: null,
  gainersDate: "",
  gainersCalendarOpen: false,
  gainersCalendarMonth: "",
  gainersLoading: false,
  gainersProgress: null,
  boardSort: "rank",
  gainersSort: "change",
  gainersSortBull: "change",
  gainersSortBear: "change",
  filterMenuOpen: false,
  colSorts: {},
  boardFilters: {
    pdhl: false,
    pdhlPending: false,
    ob: false,
    obMode: "smc",
    smcObTf: 10,
    obClearance: false,
    obMax1Pct: false,
    obEmaTouch: false,
    orb: false,
    ema: false,
    emaAlign: "yes",
    sector: "all",
    search: "",
  },
  dayTopFilters: {
    pdhl: true,
    pdhlPending: false,
    ob: true,
    obMode: "smc",
    smcObTf: 10,
    obClearance: false,
    obMax1Pct: false,
    obEmaTouch: false,
    orb: true,
    ema: true,
    emaAlign: "yes",
    sector: "all",
    search: "",
  },
  gainersFilters: {
    pdhl: false,
    pdhlPending: false,
    ob: false,
    obMode: "smc",
    smcObTf: 10,
    obClearance: false,
    obMax1Pct: false,
    obEmaTouch: false,
    orb: false,
    ema: false,
    emaAlign: "yes",
    sector: "all",
    search: "",
  },
  notice: "",
};

async function apiJson(url, opts = undefined) {
  const res = await fetch(url, opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

function fmtVal(val, format) {
  if (val == null || val === "") return "—";
  if (format === "bool") return val ? "Yes" : "No";
  if (format === "price") return Number(val).toFixed(2);
  if (format === "num0") return Math.round(Number(val)).toString();
  if (format === "num1") return Number(val).toFixed(1);
  if (format === "num2") return Number(val).toFixed(2);
  if (format === "x2") return `${Number(val).toFixed(2)}x`;
  if (format === "pct0") return `${Math.round(Number(val))}%`;
  if (format === "pct2") return `${Number(val) >= 0 ? "+" : ""}${Number(val).toFixed(2)}%`;
  return String(val);
}

function fmtDelta(d) {
  if (d === "NEW") return `<span class="rl-delta-new">NEW</span>`;
  if (typeof d === "number") {
    if (d > 0) return `<span class="rl-delta-up">▲+${d}</span>`;
    if (d < 0) return `<span class="rl-delta-dn">▼${d}</span>`;
    return `<span class="rl-muted">=</span>`;
  }
  return `<span class="rl-muted">—</span>`;
}

function fmtPct(v) {
  if (v == null || !Number.isFinite(Number(v))) return "—";
  const n = Number(v);
  const cls = n > 0 ? "rl-pos" : n < 0 ? "rl-neg" : "rl-muted";
  return `<span class="${cls}">${n > 0 ? "+" : ""}${n.toFixed(2)}%</span>`;
}

function fmtRank(rank, side, showArrow = true) {
  const r = Number(rank);
  if (!r || r <= 0) return `<span class="rl-muted">—</span>`;
  const isBull = side === "BULL" || side === "bullish";
  const arrow = showArrow ? (isBull ? "▲" : "▼") : "";
  if (r <= 10) {
    const top3Cls = r <= 3 ? "top3" : "";
    return `<span class="rl-rank-pill top10 ${isBull ? "bull" : "bear"} ${top3Cls}">${arrow}#${r}</span>`;
  }
  return `<span class="rl-rank-dim">${arrow}#${r}</span>`;
}

function rankCellClass(rank, side) {
  const r = Number(rank);
  if (!r || r > 10) return "";
  return side === "BULL" || side === "bullish" ? "rl-cell-top10-bull" : "rl-cell-top10-bear";
}

function stopPlayback() {
  state.playing = false;
  if (state.playTimer) {
    clearInterval(state.playTimer);
    state.playTimer = null;
  }
}

function startPlayback() {
  stopPlayback();
  if (!state.checkpoints.length) return;
  state.playing = true;
  const intervalMs = Math.max(150, Math.round(1000 / state.playSpeed));
  state.playTimer = setInterval(async () => {
    if (!state.playing) return;
    let nextIdx = state.checkpointIdx + 1;
    let skipped = 0;
    while (
      nextIdx < state.checkpoints.length &&
      state.checkpoints[nextIdx]?.available === false
    ) {
      nextIdx++;
      skipped++;
    }
    if (nextIdx >= state.checkpoints.length) {
      stopPlayback();
      render();
      return;
    }
    state.checkpointIdx = nextIdx;
    if (skipped > 0) {
      state.notice = `Skipped ${skipped} missing interval${skipped > 1 ? "s" : ""} → ${state.checkpoints[nextIdx].timeIst}`;
    }
    await loadCurrentViewData();
    render();
  }, intervalMs);
}

async function refreshMetadata() {
  const [datesRes, statusRes] = await Promise.all([
    apiJson("/api/replay/dates"),
    apiJson("/api/replay/status"),
  ]);
  state.dates = datesRes.dates || [];
  state.cachedHistoricalDates = datesRes.cachedHistoricalDates || [];
  state.config = datesRes.config || {};
  state.metricsCatalog = datesRes.metricsCatalog || {};
  state.sectorBySymbol = datesRes.sectorBySymbol || {};
  state.status = statusRes;

  // Initialize default timeline params (simplified metrics per engine)
  for (const e of ENGINES) {
    if (!state.timelineParams[e]) {
      const defs = state.metricsCatalog[e] || [];
      state.timelineParams[e] = new Set(defs.filter((d) => d.simplified).map((d) => d.key));
    }
  }

  let knownLiveCalDate = activeCalendarSessionDate(Date.now());
  const liveSessionDate = knownLiveCalDate;
  if (!state.selectedDate) {
    state.selectedDate = liveSessionDate;
  }
  if (!state.gainersDate) {
    state.gainersDate = liveSessionDate;
  }
  if (!window.__rlCalRolloverBound) {
    window.__rlCalRolloverBound = true;
    window.addEventListener("orderbook-minute-tick", () => {
      const curCalDate = activeCalendarSessionDate(Date.now());
      if (curCalDate !== knownLiveCalDate) {
        knownLiveCalDate = curCalDate;
        state.gainersDate = curCalDate;
        state.selectedDate = curCalDate;
        state.gainersData = null;
        if (root && !root.hidden) {
          loadCurrentViewData();
        }
      }
    });
  }
}

async function loadSession(date) {
  if (!date) return;
  stopPlayback();
  state.selectedDate = date;
  state.summaryData = null;
  state.confluence4Data = null;
  state.popupSummary = null;
  state.gainersData = null;
  const meta = await apiJson(`/api/replay/session?date=${encodeURIComponent(date)}`);
  state.symbols = meta.symbols || [];
  if (!state.timelineSymbol && state.symbols.length) {
    state.timelineSymbol = state.symbols[0];
  }
  state.checkpointIdx = 0;
  await Promise.all([
    loadCurrentViewData(),
    apiJson(
      `/api/replay/cross-engine-confluence?date=${encodeURIComponent(date)}&topN=10&step=1&minEngines=${state.confluenceMinEngines}&onlyHits=1`,
    )
      .then((res) => {
        state.confluence4Data = res;
      })
      .catch(() => {}),
  ]);
}

async function loadCurrentViewData() {
  if (!state.selectedDate) return;
  const smcObTf = Math.max(1, Math.min(60, Number(activeFilters()?.smcObTf || 10)));
  if (state.activeTab === "board") {
    const res = await apiJson(
      `/api/replay/checkpoint?date=${encodeURIComponent(state.selectedDate)}&engine=${encodeURIComponent(state.engine)}&index=${state.checkpointIdx}&step=${state.stepMinutes}&topN=${state.topN}&search=${encodeURIComponent(state.search)}&smcObTf=${smcObTf}`,
    );
    state.boardData = res;
    state.checkpoints = res.checkpoints || [];
    state.checkpointIdx = res.index || 0;
  } else if (state.activeTab === "timeline" && state.timelineSymbol) {
    const res = await apiJson(
      `/api/replay/timeline?date=${encodeURIComponent(state.selectedDate)}&symbol=${encodeURIComponent(state.timelineSymbol)}&engines=${encodeURIComponent(state.timelineEngines.join(","))}&step=${state.stepMinutes}`,
    );
    state.timelineData = res;
  } else if (state.activeTab === "daytop") {
    const res = await apiJson(
      `/api/replay/day-top-entries?date=${encodeURIComponent(state.selectedDate)}&engine=${encodeURIComponent(state.dayTopEngine)}&topN=${state.dayTopN}&smcObTf=${smcObTf}`,
    );
    state.dayTopData = res;
  } else if (state.activeTab === "gainers") {
    const gDate = state.gainersDate || state.selectedDate || istDate(Date.now());
    state.gainersDate = gDate;
    await loadGainersLosersWithProgress(gDate, smcObTf);
  }
}

let gainersPollTimer = null;
async function loadGainersLosersWithProgress(targetDate, smcObTf = 10) {
  if (!targetDate) return;
  if (gainersPollTimer) {
    clearInterval(gainersPollTimer);
    gainersPollTimer = null;
  }
  state.gainersDate = targetDate;
  state.gainersLoading = true;
  state.gainersData = null;

  try {
    const st = await apiJson(`/api/replay/gainers-losers/status?date=${encodeURIComponent(targetDate)}`).catch(() => null);
    if (st && !st.cached) {
      state.gainersProgress = {
        date: targetDate,
        status: "fetching",
        completed: st.completed || 0,
        total: st.total || 200,
        source: st.source || "Historical Provider",
      };
      render();
      gainersPollTimer = setInterval(async () => {
        try {
          const cur = await apiJson(`/api/replay/gainers-losers/status?date=${encodeURIComponent(targetDate)}`);
          state.gainersProgress = cur;
          const fill = document.getElementById("rl-gl-progress-fill");
          const txt = document.getElementById("rl-gl-progress-text");
          if (fill && txt && cur.total > 0) {
            const pct = Math.min(100, Math.round((cur.completed / cur.total) * 100));
            fill.style.width = `${pct}%`;
            txt.textContent = `Fetching ${cur.completed} / ${cur.total} stocks for ${fmtDisplayDate(targetDate)} (${pct}%)${cur.source ? ` · ${cur.source}` : ""}...`;
          }
        } catch {}
      }, 400);
    }

    const res = await apiJson(
      `/api/replay/gainers-losers?date=${encodeURIComponent(targetDate)}&smcObTf=${smcObTf}`,
    );
    state.gainersData = res;
    invalidateSectorCaches(targetDate);
    if (!state.cachedHistoricalDates.includes(targetDate)) {
      state.cachedHistoricalDates = [targetDate, ...state.cachedHistoricalDates];
    }
  } finally {
    if (gainersPollTimer) {
      clearInterval(gainersPollTimer);
      gainersPollTimer = null;
    }
    state.gainersLoading = false;
    state.gainersProgress = null;
  }
}

async function runBacktest() {
  if (!state.selectedDate) return;
  state.notice = "Running backtest...";
  render();
  const res = await apiJson("/api/replay/backtest", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      date: state.selectedDate,
      engine: state.engine,
      topN: state.topN === 999 ? 10 : state.topN,
      side: state.backtestSide,
      stepMinutes: state.stepMinutes,
      minConfluence: state.backtestConfluence,
      minJump: state.backtestMinJump,
      surgeMaxRank: state.backtestSurgeMaxRank,
    }),
  });
  state.backtestData = res;
  state.notice = "";
  render();
}

function sectorCell(sym) {
  const sec = state.sectorBySymbol?.[sym] || "—";
  if (sec === "—") {
    return `<td class="rl-muted" style="font-size:11px;white-space:nowrap">—</td>`;
  }
  return `<td style="font-size:11px;white-space:nowrap"><button type="button" class="rl-sym-link" data-open-sector="${sec}" style="color:#fff;font-weight:500" title="Open ${sec} index chart">${sec}</button></td>`;
}

function rlTh(tblId, label, colKey, title = "") {
  const cs = state.colSorts[tblId];
  const isActive = cs?.sortKey === colKey;
  const arrow = isActive ? (cs.sortDir === "asc" ? "▲" : "▼") : "⇅";
  return `<th><button type="button" class="utf-th-sort${isActive ? " is-active" : ""}" data-rl-col-sort="${tblId}|${colKey}" title="${title || `Sort by ${label}`}"><span>${label}</span><span class="utf-sort-arrow" aria-hidden="true">${arrow}</span></button></th>`;
}

function applyRlTableSort(tblId, rows, accessors) {
  const cs = state.colSorts[tblId];
  if (!cs?.sortKey) return rows;
  return sortNumericRows(rows, {
    sortKey: cs.sortKey,
    sortDir: cs.sortDir,
    accessors,
  });
}

function renderBoardColumn(rawRows, side, total) {
  const isBull = side === "BULL";
  const isSimp = state.mode === "simplified";
  const allDefs = state.metricsCatalog[state.engine] || [];
  const visibleDefs = isSimp ? [] : allDefs;
  const tblId = `board-${side}`;

  const bf = state.boardFilters;
  const filteredRows = applyUniversalFilterRows(rawRows || [], bf, {
    getSector: (r) => r.sector || state.sectorBySymbol?.[r.symbol] || "",
  });
  let sorted = filteredRows;
  if (state.boardSort && !state.colSorts[tblId]?.sortKey) {
    sorted = applyUniversalFilters(filteredRows, state.boardSort, isBull ? 1 : -1, bf);
  }
  const metricAccessors = Object.fromEntries(
    visibleDefs.map((d) => [`m:${d.key}`, (r) => r.m?.[d.key]]),
  );
  const rows = applyRlTableSort(tblId, sorted, {
    rank: (r) => r.rank,
    rankDelta: (r) => (typeof r.rankDelta === "number" ? r.rankDelta : null),
    score: (r) => r.score,
    price: (r) => r.price,
    changePct: (r) => r.changePct,
    maxMovePct: (r) => r.maxMovePct,
    ...metricAccessors,
  });

  return `
    <div class="rl-card">
      <div class="rl-card-head ${isBull ? "bull" : "bear"}">
        <span>${isBull ? "▲ Bullish Leaders" : "▼ Bearish Leaders"}</span>
        <div class="rl-group">
          <span class="rl-badge">Showing ${rows.length} of ${total}</span>
          <button type="button" class="rl-btn" data-copy-table="board-${side}" style="padding:2px 7px;font-size:11px" title="Copy ${side} symbols for TradingView">📋</button>
        </div>
      </div>
      <div class="rl-table-wrap">
        <table class="rl-table">
          <thead>
            <tr>
              ${rlTh(tblId, "#", "rank")}
              ${rlTh(tblId, "Δ", "rankDelta")}
              ${rlTh(tblId, "Symbol", "symbol")}
              <th>Sector</th>
              ${isSimp ? "" : rlTh(tblId, "Score", "score")}
              ${rlTh(tblId, "Price", "price")}
              ${rlTh(tblId, "Chg%", "changePct")}
              ${rlTh(tblId, "Max Move", "maxMovePct", "Intraday peak excursion % vs prev close")}
              ${visibleDefs.map((d) => rlTh(tblId, d.label, `m:${d.key}`)).join("")}
            </tr>
          </thead>
          <tbody>
            ${
              rows.length
                ? rows
                    .map(
                      (r) => `
                  <tr class="${r.rank > 10 ? "rl-row-dim" : ""}">
                    <td>${fmtRank(r.rank, r.side, false)}</td>
                    <td>${r.rank <= 10 ? fmtDelta(r.rankDelta) : ""}</td>
                    <td><button class="rl-sym-link" data-sym="${r.symbol}">${r.symbol}</button></td>
                    ${sectorCell(r.symbol)}
                    ${isSimp ? "" : `<td><b>${r.score}</b></td>`}
                    <td>${Number(r.price).toFixed(2)}</td>
                    <td>${fmtPct(r.changePct)}</td>
                    <td>${r.maxMovePct != null ? fmtPct(r.maxMovePct) : `<span class="rl-muted">${formatSignedPctText(null)}</span>`}</td>
                    ${visibleDefs
                      .map((d) => `<td>${fmtVal(r.m?.[d.key], d.format)}</td>`)
                      .join("")}
                  </tr>`,
                    )
                    .join("")
                : `<tr><td colspan="${(isSimp ? 7 : 8) + visibleDefs.length}" class="rl-empty">No matching stocks at this timestamp.</td></tr>`
            }
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function renderCrossEngineView() {
  const data = state.crossData;
  if (!data) return `<div class="rl-empty">Select a date to view Cross-Engine Matrix.</div>`;
  const tblId = "cross-engine";
  const conf = applyRlTableSort(tblId, data.confluence || [], {
    symbol: (c) => c.symbol,
  });
  const isSimp = state.mode === "simplified";
  return `
    <div class="rl-card">
      <div class="rl-card-head">
        <span>Multi-Engine Confluence (Top ${data.topN} Agreement @ ${data.hhmm || "—"})</span>
        <div class="rl-group">
          <span class="rl-badge good">${conf.length} Confluence Stocks</span>
          <button type="button" class="rl-btn" data-copy-table="cross" style="padding:2px 7px;font-size:11px" title="Copy symbols for TradingView">📋</button>
        </div>
      </div>
      <div class="rl-table-wrap">
        <table class="rl-table">
          <thead>
            <tr>
              ${rlTh(tblId, "Symbol", "symbol")}
              <th>Sector</th>
              <th>Side</th>
              <th>Engines</th>
              <th>Avg Rank</th>
              <th>Chg%</th>
              ${ENGINES.map((e) => `<th>${ENGINE_LABELS[e]}</th>`).join("")}
            </tr>
          </thead>
          <tbody>
            ${
              conf.length
                ? conf
                    .map(
                      (c) => `
                  <tr>
                    <td><button class="rl-sym-link" data-sym="${c.symbol}">${c.symbol}</button></td>
                    ${sectorCell(c.symbol)}
                    <td><span class="${c.side === "BULL" ? "rl-pos" : "rl-neg"}">${c.side}</span></td>
                    <td><b>${c.count}/4</b></td>
                    <td>#${c.avgRank}</td>
                    <td>${fmtPct(c.changePct)}</td>
                    ${ENGINES.map((e) => {
                      const info = c.engines[e];
                      if (!info) return `<td class="rl-muted">—</td>`;
                      const deltaHtml = info.rank <= 10 ? ` ${fmtDelta(info.rankDelta)}` : "";
                      return isSimp
                        ? `<td class="${rankCellClass(info.rank, c.side)}">${fmtRank(info.rank, c.side, false)}${deltaHtml}</td>`
                        : `<td class="${rankCellClass(info.rank, c.side)}">${fmtRank(info.rank, c.side, false)}${deltaHtml} <span class="rl-muted">(${info.score})</span></td>`;
                    }).join("")}
                  </tr>`,
                    )
                    .join("")
                : `<tr><td colspan="9" class="rl-empty">No stocks ranked in Top ${data.topN} across ≥2 engines at this timestamp.</td></tr>`
            }
          </tbody>
        </table>
      </div>
    </div>
    <div class="rl-grid-4">
      ${ENGINES.map((e) => {
        const eng = data.engines[e] || { bullish: [], bearish: [] };
        return `
          <div class="rl-card">
            <div class="rl-card-head">
              <span>${ENGINE_LABELS[e]}</span>
              <span class="rl-badge">${eng.timeIst || "—"}</span>
            </div>
            <div class="rl-table-wrap">
              <table class="rl-table">
                <thead><tr><th>Side</th><th>#</th><th>Δ</th><th>Symbol</th><th>Sector</th>${isSimp ? "" : "<th>Score</th>"}<th>Chg%</th></tr></thead>
                <tbody>
                  ${(eng.bullish || [])
                    .map(
                      (s) =>
                        `<tr class="${s.rank > 10 ? "rl-row-dim" : ""}"><td class="rl-pos">▲</td><td>${fmtRank(s.rank, "BULL", false)}</td><td>${s.rank <= 10 ? fmtDelta(s.rankDelta) : ""}</td><td><button class="rl-sym-link" data-sym="${s.symbol}">${s.symbol}</button></td>${sectorCell(s.symbol)}${isSimp ? "" : `<td>${s.score}</td>`}<td>${fmtPct(s.changePct)}</td></tr>`,
                    )
                    .join("")}
                  ${(eng.bearish || [])
                    .map(
                      (s) =>
                        `<tr class="${s.rank > 10 ? "rl-row-dim" : ""}"><td class="rl-neg">▼</td><td>${fmtRank(s.rank, "BEAR", false)}</td><td>${s.rank <= 10 ? fmtDelta(s.rankDelta) : ""}</td><td><button class="rl-sym-link" data-sym="${s.symbol}">${s.symbol}</button></td>${sectorCell(s.symbol)}${isSimp ? "" : `<td>${s.score}</td>`}<td>${fmtPct(s.changePct)}</td></tr>`,
                    )
                    .join("")}
                </tbody>
              </table>
            </div>
          </div>
        `;
      }).join("")}
    </div>
  `;
}

function renderStockSummaryCard() {
  const sum = state.summaryData;
  if (!sum) return "";
  if (!sum.available) {
    return `<div class="rl-card"><div class="rl-empty">No snapshot data available for ${sum.symbol} on ${sum.date}.</div></div>`;
  }
  const ov = sum.overview || {};
  const entries = sum.entries || [];
  const verdictCls =
    ov.verdict === "Sustained Trend"
      ? "rl-pos"
      : ov.verdict === "SL Hit / Failed" || ov.verdict === "Moved & Reversed"
        ? "rl-neg"
        : "rl-muted";

  const prog = ov.confluenceProgression || {};
  const calcEntryMaxMove = (e) => {
    const bars = sum.bars || [];
    const isBull = e.side === "BULL";
    if (bars.length) {
      const signalBar = bars.find((b) => b.time >= e.firstTs) || bars[bars.length - 1];
      const basePrice = signalBar?.close > 0 ? signalBar.close : e.entryPrice;
      const afterBars = signalBar ? bars.filter((b) => b.time > signalBar.time) : [];
      if (afterBars.length && basePrice > 0) {
        let peakBar = afterBars[0];
        for (const b of afterBars) {
          if (isBull ? b.high > peakBar.high : b.low < peakBar.low) peakBar = b;
        }
        const extreme = isBull ? peakBar.high : peakBar.low;
        const movePct = ((extreme - basePrice) / basePrice) * 100;
        if ((isBull && movePct > 0) || (!isBull && movePct < 0)) return movePct;
        return 0;
      }
    }
    return (e.mfe || 0) * (isBull ? 1 : -1);
  };

  return `
    <div class="rl-card" style="border-color:rgba(76,139,245,0.45)">
      <div class="rl-card-head">
        <span>${sum.symbol} — Quick Session Summary</span>
      </div>
      <div style="padding:12px 14px;display:flex;flex-direction:column;gap:12px">
        <div class="rl-kpi-grid">
          <div class="rl-kpi">
            <div class="rl-kpi-label">Session Snapshot</div>
            <div style="font-size:11.5px;line-height:1.5;margin-top:4px">
              <div><span class="rl-muted">First (${ov.firstTimeIst}):</span> <b>${ov.firstPrice}</b></div>
              <div><span class="rl-muted">High (${ov.highTimeIst}):</span> <b class="rl-pos">${ov.highPrice} (${ov.highPctFromFirst >= 0 ? "+" : ""}${ov.highPctFromFirst ?? "—"}%)</b></div>
              <div><span class="rl-muted">Low (${ov.lowTimeIst}):</span> <b class="rl-neg">${ov.lowPrice} (${ov.lowPctFromFirst >= 0 ? "+" : ""}${ov.lowPctFromFirst ?? "—"}%)</b></div>
              <div><span class="rl-muted">EOD (${ov.eodTimeIst}):</span> <b>${ov.eodPrice}</b> ${fmtPct(ov.eodPctFromFirst)}</div>
            </div>
          </div>
          <div class="rl-kpi">
            <div class="rl-kpi-label">Earliest Top-10 Spotter</div>
            <div class="rl-kpi-val" style="font-size:14px">${
              ov.earliestTop10
                ? `${ENGINE_LABELS[ov.earliestTop10.engine]} (${ov.earliestTop10.side} #${ov.earliestTop10.rank} @ ${ov.earliestTop10.timeIst})`
                : "Never Top 10"
            }</div>
          </div>
          <div class="rl-kpi">
            <div class="rl-kpi-label">Peak Top-10 Confluence</div>
            <div class="rl-kpi-val" style="font-size:14px">${
              ov.peakConfluence
                ? `${ov.peakConfluence.count}/4 ${ov.peakConfluence.side} @ ${ov.peakConfluence.timeIst}`
                : "None"
            }</div>
          </div>
          <div class="rl-kpi" style="grid-column:span 2">
            <div class="rl-kpi-label">Confluence Progression</div>
            <table class="rl-table" style="margin-top:6px;font-size:12px">
              <thead>
                <tr>
                  <th>Level</th>
                  <th class="rl-pos">Bullish</th>
                  <th class="rl-neg">Bearish</th>
                </tr>
              </thead>
              <tbody>
                ${[1, 2, 3, 4]
                  .map(
                    (n) => `
                  <tr>
                    <td><b>${n}/4</b></td>
                    <td>${prog.BULL?.[n] || "—"}</td>
                    <td>${prog.BEAR?.[n] || "—"}</td>
                  </tr>`,
                  )
                  .join("")}
              </tbody>
            </table>
          </div>
        </div>

        <div class="rl-table-wrap">
          <div style="display:flex;align-items:center;justify-content:space-between;padding:4px 2px 6px">
            <div class="rl-group">
              <span class="rl-label">Top-${state.summaryTopN} Engine Entries (${entries.length})</span>
              ${[3, 5, 10]
                .map(
                  (k) =>
                    `<button type="button" class="rl-btn ${state.summaryTopN === k ? "active" : ""}" data-summary-topn="${k}" style="padding:2px 7px;font-size:11px">Top ${k}</button>`,
                )
                .join("")}
            </div>
            <button type="button" class="rl-btn" data-copy-table="summary-entries" style="padding:2px 7px;font-size:11px" title="Copy symbol">📋</button>
          </div>
          <table class="rl-table">
            <thead>
              <tr>
                <th>Engine</th>
                <th>Side</th>
                <th>1st Top-${state.summaryTopN} Time</th>
                <th>1st Exit Time</th>
                <th>Entry Rank</th>
                <th>Entry Price</th>
              </tr>
            </thead>
            <tbody>
              ${
                entries.length
                  ? entries
                      .map((e) => {
                        const mv = calcEntryMaxMove(e);
                        const mvCls = mv > 0 ? "rl-pos" : mv < 0 ? "rl-neg" : "rl-muted";
                        return `
                <tr>
                  <td><b>${ENGINE_LABELS[e.engine]}</b></td>
                  <td class="${e.side === "BULL" ? "rl-pos" : "rl-neg"}">${e.side}</td>
                  <td><b>${e.firstTimeIst}</b></td>
                  <td>${e.firstExitTimeIst ? `<b>${e.firstExitTimeIst}</b>` : '<span class="rl-muted">EOD</span>'}</td>
                  <td>${fmtRank(e.entryRank, e.side, false)}</td>
                  <td>${e.entryPrice} <span class="${mvCls}">(${mv > 0 ? "+" : ""}${mv.toFixed(2)}%)</span></td>
                </tr>`;
                      })
                      .join("")
                  : `<tr><td colspan="6" class="rl-empty">${sum.symbol} never entered Top ${state.summaryTopN} (Bullish or Bearish) in any engine on ${sum.date}.</td></tr>`
              }
            </tbody>
          </table>
        </div>

        <div style="border-top:1px solid var(--border,#232c3b);padding-top:10px">
          <div class="rl-group" style="justify-content:space-between;margin-bottom:6px">
            <div class="rl-group">
              <span class="rl-label">${sum.symbol} Chart</span>
              <span id="rl-summary-sector-badge">${renderSectorRankBadgeHtml({
                symbol: sum.symbol,
                sector: state.sectorBySymbol?.[sum.symbol] || sum.sector || "",
                date: sum.date || state.selectedDate || "",
                onReady: () => {
                  const el = document.getElementById("rl-summary-sector-badge");
                  if (el && state.summaryData?.symbol === sum.symbol) {
                    el.innerHTML = renderSectorRankBadgeHtml({
                      symbol: sum.symbol,
                      sector: state.sectorBySymbol?.[sum.symbol] || state.summaryData?.sector || "",
                      date: state.summaryData?.date || state.selectedDate || "",
                    });
                  }
                },
              })}</span>
              ${(() => {
                const prefs = getChartPrefs();
                return `${[1, 5, 10, 15, 30]
                  .map(
                    (tf) =>
                      `<button class="rl-btn ${prefs.tf === tf ? "active" : ""}" data-sum-tf="${tf}">${tf}M</button>`,
                  )
                  .join("")}${renderIndicatorMenuHtml(prefs, { open: state.indMenuOpen })}`;
              })()}
            </div>
            <span id="rl-summary-tooltip" class="rl-muted" style="font-size:12px">Hover chart for OHLC</span>
          </div>
          <div id="rl-summary-chart" class="tradingview-chart" style="width:100%;height:420px"></div>
        </div>
      </div>
    </div>
  `;
}

function filterConfluenceList(list) {
  const usePdhl = Boolean(state.confluenceFilterPdhl);
  const useOrb = Boolean(state.confluenceFilterOrb);
  if ((!usePdhl && !useOrb) || state.confluenceFilterPending) {
    return list || [];
  }
  return (list || []).filter(
    (st) =>
      (!usePdhl || st.pdhlBreakoutTimeIst != null) &&
      (!useOrb || st.orbBreakoutTimeIst != null),
  );
}

function renderConfluence4Card() {
  const cData = state.confluence4Data;
  if (!cData) return "";
  const rawIntervals = cData.intervals || [];
  const usePdhl = Boolean(state.confluenceFilterPdhl);
  const useOrb = Boolean(state.confluenceFilterOrb);
  const hasStrictFilter = (usePdhl || useOrb) && !state.confluenceFilterPending;
  const intervals = hasStrictFilter
    ? rawIntervals
        .map((row) => ({
          ...row,
          bullish: filterConfluenceList(row.bullish),
          bearish: filterConfluenceList(row.bearish),
        }))
        .filter((row) => row.bullish.length || row.bearish.length)
    : rawIntervals;
  const lvl = cData.minEngines || state.confluenceMinEngines || 4;
  const bullCount = new Set(intervals.flatMap((iv) => (iv.bullish || []).map((s) => s.symbol))).size;
  const bearCount = new Set(intervals.flatMap((iv) => (iv.bearish || []).map((s) => s.symbol))).size;
  const renderSidePills = (list, side, arrivalTimeIst) => {
    if (!list.length) return `<span class="rl-muted">—</span>`;
    return `<div class="rl-chip-row">${list
      .map((st) => {
        const ranksStr = ENGINES.filter((e) => st.ranks?.[e] != null).map((e) => `${ENGINE_LABELS[e]} #${st.ranks[e]}`).join(" | ");
        const cls = side === "BULL" ? "rl-pos" : "rl-neg";
        let extra = "";
        if (usePdhl || useOrb) {
          const parts = [];
          if (usePdhl) {
            const pTag = side === "BULL" ? "PDH" : "PDL";
            parts.push(
              st.pdhlBreakoutTimeIst
                ? `<span class="${cls}">${pTag} ${st.pdhlBreakoutTimeIst}</span>`
                : `<span class="rl-muted">${pTag} ⏳</span>`,
            );
          }
          if (useOrb) {
            const oTag = st.orbBreakoutTag || "ORB";
            parts.push(
              st.orbBreakoutTimeIst
                ? `<span class="${cls}">${oTag} ${st.orbBreakoutTimeIst}</span>`
                : `<span class="rl-muted">${oTag} ⏳</span>`,
            );
          }
          extra = ` <span class="rl-muted" style="font-size:11px">(${arrivalTimeIst} → ${parts.join(" · ")})</span>`;
        }
        return `<button type="button" class="rl-chip" data-conf-sym="${st.symbol}" title="${ranksStr ? ranksStr + " | " : ""}Entry: ${st.price} — Click for Chart">
          <b class="${cls}">${st.symbol}</b>${extra}
        </button>`;
      })
      .join("")}</div>`;
  };
  return `
    <div class="rl-card" style="border-color:rgba(34,197,94,0.4)">
      <div class="rl-card-head">
        <span>${lvl}/4 Engine Confluence — Top 10 in ${lvl === 4 ? "All 4" : `${lvl}+`} Engines (Every 1m)</span>
        <div class="rl-group">
          <select id="rl-conf-level-card" class="rl-select" style="padding:2px 6px;font-size:12px">
            ${[4, 3, 2, 1].map((n) => `<option value="${n}" ${lvl === n ? "selected" : ""}>${n}/4</option>`).join("")}
          </select>
          <label class="rl-chip ${usePdhl ? "active" : ""}" style="padding:2px 8px;font-size:12px" title="PDH/PDL 5m close breakout (≤ 1:00 PM IST)">
            <input type="checkbox" id="rl-conf-f-pdhl" ${usePdhl ? "checked" : ""} /> PDHL
          </label>
          <label class="rl-chip ${useOrb ? "active" : ""}" style="padding:2px 8px;font-size:12px" title="1st 30m High/Low (09:15–09:45) 5m close breakout (≤ 1:00 PM IST)">
            <input type="checkbox" id="rl-conf-f-orb" ${useOrb ? "checked" : ""} /> 1st 30m ORB
          </label>
          ${
            usePdhl || useOrb
              ? `<label class="rl-chip ${state.confluenceFilterPending ? "active" : ""}" style="padding:2px 8px;font-size:12px" title="Also show stocks still pending breakout">
                  <input type="checkbox" id="rl-conf-f-pending" ${state.confluenceFilterPending ? "checked" : ""} /> + Pending
                </label>`
              : ""
          }
          <span class="rl-badge good">${intervals.length} intervals</span>
          <button id="rl-tl-conf4-close" class="rl-btn">Close</button>
        </div>
      </div>
      <div class="rl-table-wrap">
        <table class="rl-table">
          <thead>
            <tr>
              <th>Time (IST)</th>
              <th class="rl-pos">
                <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
                  <span>▲ Bullish ${lvl}/4 (${bullCount})</span>
                  <button type="button" class="rl-btn" data-conf4-copy="bullish" style="padding:2px 7px;font-size:11px" title="Copy Bullish ${lvl}/4 symbols for TradingView">📋</button>
                </div>
              </th>
              <th class="rl-neg">
                <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
                  <span>▼ Bearish ${lvl}/4 (${bearCount})</span>
                  <button type="button" class="rl-btn" data-conf4-copy="bearish" style="padding:2px 7px;font-size:11px" title="Copy Bearish ${lvl}/4 symbols for TradingView">📋</button>
                </div>
              </th>
            </tr>
          </thead>
          <tbody>
            ${
              intervals.length
                ? intervals
                    .map(
                      (row) => `
                <tr>
                  <td><b>${row.timeIst}</b></td>
                  <td style="white-space:normal">${renderSidePills(row.bullish, "BULL", row.timeIst)}</td>
                  <td style="white-space:normal">${renderSidePills(row.bearish, "BEAR", row.timeIst)}</td>
                </tr>`,
                    )
                    .join("")
                : `<tr><td colspan="3" class="rl-empty">No matching confluence intervals found for ${cData.date}.</td></tr>`
            }
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function renderTimelineView() {
  const tl = state.timelineData;
  const rows = tl?.timeline || [];
  const activeEngines = state.timelineEngines;
  const isSimp = state.mode === "simplified";

  return `
    <div class="rl-bar">
      <div class="rl-group">
        <span class="rl-label">Stock:</span>
        <div class="rl-autocomplete">
          <input id="rl-tl-symbol" class="rl-input" type="text" placeholder="Type symbol..." value="${state.timelineSymbol}" autocomplete="off" style="width:165px" />
          <div id="rl-tl-suggest" class="rl-suggest" hidden></div>
        </div>
        <button id="rl-tl-summary-btn" class="rl-btn primary">Generate Summary</button>
        <select id="rl-conf-level" class="rl-select">
          ${[4, 3, 2, 1].map((n) => `<option value="${n}" ${state.confluenceMinEngines === n ? "selected" : ""}>${n}/4 Confluence</option>`).join("")}
        </select>
        <button id="rl-tl-conf4-btn" class="rl-btn">Run ${state.confluenceMinEngines}/4 Confluence</button>
        <span class="rl-label">Engines:</span>
        <div class="rl-chip-row">
          ${ENGINES.map(
            (e) =>
              `<button class="rl-chip ${activeEngines.includes(e) ? "active" : ""}" data-tl-engine="${e}">${ENGINE_LABELS[e]}</button>`,
          ).join("")}
        </div>
      </div>
      <div class="rl-group">
        <button id="rl-tl-export" class="rl-btn">Export CSV</button>
      </div>
    </div>

    ${
      !isSimp
        ? `<div class="rl-bar">
            <div class="rl-group" style="flex-direction:column;align-items:flex-start;gap:8px;width:100%">
              <span class="rl-label">Select Parameters to Compare Across Intervals:</span>
              ${activeEngines
                .map((e) => {
                  const defs = state.metricsCatalog[e] || [];
                  const selectedSet = state.timelineParams[e] || new Set();
                  return `
                    <div class="rl-group">
                      <span class="rl-badge">${ENGINE_LABELS[e]}</span>
                      <div class="rl-chip-row">
                        ${defs
                          .map(
                            (d) =>
                              `<button class="rl-chip ${selectedSet.has(d.key) ? "active" : ""}" data-tl-param="${e}:${d.key}">${d.label}</button>`,
                          )
                          .join("")}
                      </div>
                    </div>
                  `;
                })
                .join("")}
            </div>
          </div>`
        : ""
    }

    ${renderConfluence4Card()}
    ${renderStockSummaryCard()}

    <div class="rl-card">
      <div class="rl-card-head">
        <span>${state.timelineSymbol || "—"} — Cross-Engine Timeline (${state.stepMinutes}m · ${isSimp ? "Simplified" : "Detailed"})</span>
        <div class="rl-group">
          <span class="rl-badge">${rows.length} intervals</span>
          <button type="button" class="rl-btn" data-copy-table="timeline" style="padding:2px 7px;font-size:11px" title="Copy symbol">📋</button>
        </div>
      </div>
      <div class="rl-table-wrap">
        <table class="rl-table">
          <thead>
            <tr>
              <th>Time</th>
              <th>Price</th>
              <th>Chg%</th>
              ${activeEngines
                .map((e) => {
                  if (isSimp) return `<th>${ENGINE_LABELS[e]} Rank</th>`;
                  const defs = (state.metricsCatalog[e] || []).filter((d) =>
                    state.timelineParams[e]?.has(d.key),
                  );
                  return `<th>${ENGINE_LABELS[e]} Rank</th><th>Score</th>${defs.map((d) => `<th>${d.label}</th>`).join("")}`;
                })
                .join("")}
            </tr>
          </thead>
          <tbody>
            ${
              rows.length
                ? (() => {
                    const out = [];
                    let gapStart = null;
                    let gapEnd = null;
                    let gapCount = 0;
                    const flushGap = () => {
                      if (!gapStart) return;
                      const label =
                        gapCount === 1
                          ? `${gapStart} — Data Not Available (1 interval missing)`
                          : `${gapStart} to ${gapEnd} — Data Not Available (${gapCount} intervals missing)`;
                      out.push(
                        `<tr class="rl-gap-row"><td colspan="${3 + activeEngines.length * 12}">⏸ ${label}</td></tr>`,
                      );
                      gapStart = null;
                      gapEnd = null;
                      gapCount = 0;
                    };
                    for (const r of rows) {
                      if (r.available === false) {
                        if (!gapStart) gapStart = r.timeIst;
                        gapEnd = r.timeIst;
                        gapCount++;
                        continue;
                      }
                      flushGap();
                      out.push(`
                        <tr>
                          <td><b>${r.timeIst}</b></td>
                          <td>${r.price != null ? Number(r.price).toFixed(2) : "—"}</td>
                          <td>${fmtPct(r.changePct)}</td>
                          ${activeEngines
                            .map((e) => {
                              const info = r.engines?.[e];
                              const defs = (state.metricsCatalog[e] || []).filter((d) =>
                                state.timelineParams[e]?.has(d.key),
                              );
                              if (!info) {
                                if (isSimp) return `<td class="rl-muted">—</td>`;
                                return `<td class="rl-muted">—</td><td class="rl-muted">—</td>${defs.map(() => `<td class="rl-muted">—</td>`).join("")}`;
                              }
                              const sideCls = info.side === "BULL" ? "rl-pos" : "rl-neg";
                              const deltaHtml = info.rank <= 10 ? ` ${fmtDelta(info.rankDelta)}` : "";
                              if (isSimp) {
                                return `<td class="${rankCellClass(info.rank, info.side)}">${fmtRank(info.rank, info.side, true)}${deltaHtml}</td>`;
                              }
                              return `
                                <td class="${rankCellClass(info.rank, info.side)}">${fmtRank(info.rank, info.side, true)}${deltaHtml}</td>
                                <td><b>${info.score}</b></td>
                                ${defs.map((d) => `<td>${fmtVal(info.m?.[d.key], d.format)}</td>`).join("")}
                              `;
                            })
                            .join("")}
                        </tr>`);
                    }
                    flushGap();
                    return out.join("");
                  })()
                : `<tr><td colspan="12" class="rl-empty">No timeline data for ${state.timelineSymbol}.</td></tr>`
            }
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function activeFilters() {
  if (state.activeTab === "board") return state.boardFilters;
  return state.activeTab === "gainers" ? state.gainersFilters : state.dayTopFilters;
}

function getDayTopOb(r, fOrMode = activeFilters()) {
  const isObj = typeof fOrMode === "object" && fOrMode !== null;
  const fObj = isObj ? fOrMode : { ...(activeFilters() || {}), obMode: fOrMode || "smc" };
  const obMode = fObj.obMode || "smc";
  if (obMode === "smc") {
    const match = pickMatchingSmcObHit(r, fObj);
    const score = match
      ? (match.cleared1Pct ? 1 : 0) + (match.within1PctCandle ? 1 : 0) + (match.emaTouch ? 1 : 0)
      : null;
    return {
      ts: match?.confirmTs ?? match?.ts ?? null,
      timeIst: match?.confirmTimeIst ?? match?.timeIst ?? null,
      alertTs: match?.alertTs ?? null,
      alertTimeIst: match?.alertTimeIst ?? null,
      confirmStatus: match?.confirmStatus ?? (match?.ts != null ? "confirmed" : null),
      nextPct: match?.nextLevelDistPct ?? null,
      nextLabel: match?.nextLevelLabel ?? null,
      score,
      cleared1Pct: Boolean(match?.cleared1Pct),
      within1PctCandle: Boolean(match?.within1PctCandle),
      emaTouch: Boolean(match?.emaTouch),
    };
  }
  return { ts: r.firstObTs ?? null, timeIst: r.firstObTimeIst ?? null, score: null };
}

function getDayTopAll4(r, fOrMode = activeFilters()) {
  const isObj = typeof fOrMode === "object" && fOrMode !== null;
  const fObj = isObj ? fOrMode : { ...(activeFilters() || {}), obMode: fOrMode || "smc" };
  const obMode = fObj.obMode || "smc";
  if (obMode === "smc") {
    if (!fObj.obClearance && !fObj.obMax1Pct && !fObj.obEmaTouch) {
      return { ts: r.allFourSmcTs ?? null, timeIst: r.allFourSmcTimeIst ?? null };
    }
    const obTs = pickMatchingSmcObHit(r, fObj)?.ts ?? null;
    const hasArrival = r.firstTs !== undefined ? r.firstTs != null : true;
    const ts =
      hasArrival && r.pdhlBreakoutTs != null && obTs != null && r.orbBreakoutTs != null
        ? Math.max(...[r.firstTs, r.pdhlBreakoutTs, obTs, r.orbBreakoutTs].filter((v) => v != null))
        : null;
    return { ts, timeIst: ts != null ? fmtIstAmPmMs(ts) : null };
  }
  return { ts: r.allFourTs ?? null, timeIst: r.allFourTimeIst ?? null };
}

function applyUniversalFilters(rows, sortMode, defaultSideOrder = 1, f = activeFilters()) {
  let list = Array.isArray(rows) ? [...rows] : [];
  if (f.pdhl && !f.pdhlPending) {
    list = list.filter((r) => r.pdhlBreakoutTs != null);
  }
  if (f.ob || ((f.obMode || "smc") === "smc" && (f.obClearance || f.obMax1Pct || f.obEmaTouch))) {
    list = list.filter((r) => getDayTopOb(r, f).ts != null);
  }
  if (f.orb) {
    list = list.filter((r) => r.orbBreakoutTs != null);
  }
  if (f.ema) {
    const want = f.emaAlign === "yes";
    list = list.filter((r) => r.dailyEmaAligned === want);
  }
  if (f.multiLevel) {
    list = list.filter((r) => Array.isArray(r.smcObHits) && r.smcObHits.some((h) => h.isAPlus));
  }
  if (f.turnover) {
    list = list.filter((r) => r.turnoverPass === true);
  }
  if (f.sector && f.sector !== "all") {
    list = list.filter((r) => (r.sector || sectorOf(r.symbol) || "") === f.sector);
  }
  const q = String(f.search || "").trim().toUpperCase();
  if (q) {
    list = list.filter((r) => r.symbol.includes(q));
  }

  if (sortMode === "change") {
    list.sort((a, b) =>
      defaultSideOrder >= 0
        ? (b.changePct ?? 0) - (a.changePct ?? 0) || a.symbol.localeCompare(b.symbol)
        : (a.changePct ?? 0) - (b.changePct ?? 0) || a.symbol.localeCompare(b.symbol),
    );
  } else if (sortMode === "maxMovePct") {
    list.sort((a, b) =>
      defaultSideOrder >= 0
        ? (b.maxMovePct ?? -Infinity) - (a.maxMovePct ?? -Infinity) || a.symbol.localeCompare(b.symbol)
        : (a.maxMovePct ?? Infinity) - (b.maxMovePct ?? Infinity) || a.symbol.localeCompare(b.symbol),
    );
  } else if (sortMode === "rank") {
    list.sort((a, b) => (a.rank ?? 9999) - (b.rank ?? 9999) || a.symbol.localeCompare(b.symbol));
  } else if (sortMode === "pdhl") {
    list.sort(
      (a, b) =>
        (a.pdhlBreakoutTs ?? Number.POSITIVE_INFINITY) - (b.pdhlBreakoutTs ?? Number.POSITIVE_INFINITY) ||
        (a.firstTs ?? 0) - (b.firstTs ?? 0) ||
        a.symbol.localeCompare(b.symbol),
    );
  } else if (sortMode === "ob") {
    list.sort(
      (a, b) =>
        (getDayTopOb(a, f).ts ?? Number.POSITIVE_INFINITY) -
          (getDayTopOb(b, f).ts ?? Number.POSITIVE_INFINITY) ||
        (a.firstTs ?? 0) - (b.firstTs ?? 0) ||
        a.symbol.localeCompare(b.symbol),
    );
  } else if (sortMode === "obScore") {
    list.sort(
      (a, b) =>
        (getDayTopOb(b, f).score ?? -1) - (getDayTopOb(a, f).score ?? -1) ||
        (getDayTopOb(a, f).ts ?? Number.POSITIVE_INFINITY) -
          (getDayTopOb(b, f).ts ?? Number.POSITIVE_INFINITY) ||
        a.symbol.localeCompare(b.symbol),
    );
  } else if (sortMode === "orb") {
    list.sort(
      (a, b) =>
        (a.orbBreakoutTs ?? Number.POSITIVE_INFINITY) - (b.orbBreakoutTs ?? Number.POSITIVE_INFINITY) ||
        (a.firstTs ?? 0) - (b.firstTs ?? 0) ||
        a.symbol.localeCompare(b.symbol),
    );
  } else if (sortMode === "all4") {
    list.sort(
      (a, b) =>
        (getDayTopAll4(a, f).ts ?? Number.POSITIVE_INFINITY) -
          (getDayTopAll4(b, f).ts ?? Number.POSITIVE_INFINITY) ||
        (a.firstTs ?? 0) - (b.firstTs ?? 0) ||
        a.symbol.localeCompare(b.symbol),
    );
  } else if (sortMode === "symbol") {
    list.sort((a, b) => a.symbol.localeCompare(b.symbol));
  } else {
    list.sort(
      (a, b) =>
        (a.firstTs ?? 0) - (b.firstTs ?? 0) ||
        (a.entryRank ?? 0) - (b.entryRank ?? 0) ||
        a.symbol.localeCompare(b.symbol),
    );
  }
  return list;
}

function renderUniversalFilterMenuHtml({ sectors = [], f = activeFilters() }) {
  const isSmc = (f.obMode || "smc") === "smc";
  const activeCount =
    (f.pdhl ? 1 : 0) +
    (f.ob ? 1 : 0) +
    (isSmc && f.obClearance ? 1 : 0) +
    (isSmc && f.obMax1Pct ? 1 : 0) +
    (isSmc && f.obEmaTouch ? 1 : 0) +
    (f.orb ? 1 : 0) +
    (f.ema ? 1 : 0) +
    (f.multiLevel ? 1 : 0) +
    (f.turnover ? 1 : 0) +
    (f.sector !== "all" ? 1 : 0);
  return `
    <details class="rl-ind-menu rl-filter-menu" ${state.filterMenuOpen ? "open" : ""}>
      <summary class="rl-btn ${activeCount ? "active" : ""}">Filters${activeCount ? ` (${activeCount})` : ""} ▾</summary>
      <div class="rl-ind-panel" style="min-width:215px">
        <div class="rl-ind-group" style="flex-direction:row;justify-content:space-between;padding-bottom:6px">
          <button type="button" class="rl-btn" data-filter-preset="all4" style="padding:3px 8px;font-size:11px">All 4 Ready</button>
          <button type="button" class="rl-btn" data-filter-preset="clear" style="padding:3px 8px;font-size:11px">Clear All</button>
        </div>
        <label class="rl-ind-row" title="PDHL Breakout (≤ 1:00 PM IST)">
          <input type="checkbox" data-uf-key="pdhl" ${f.pdhl ? "checked" : ""} />
          <span>PDHL</span>
        </label>
        <label class="rl-ind-row" title="Multi-Level Breakout: OB yellow candle touched PDHL + formed 30M/1H levels (A+)">
          <input type="checkbox" data-uf-key="multiLevel" ${f.multiLevel ? "checked" : ""} />
          <span>Multi-Level Breakout (A+)</span>
        </label>
        <label class="rl-ind-row" title="Bullish: 1st 15M or 30M Turnover > ₹15 Cr · Bearish: Always True">
          <input type="checkbox" data-uf-key="turnover" ${f.turnover ? "checked" : ""} />
          <span>Turnover (&gt; ₹15 Cr)</span>
        </label>
        <div class="rl-ind-group">
          <label class="rl-ind-row" title="Order Block Confirmed (≤ 1:00 PM IST)">
            <input type="checkbox" data-uf-key="ob" ${f.ob ? "checked" : ""} />
            <span>OB</span>
          </label>
          <div class="rl-ind-sub">
            <label class="rl-ind-subrow" title="Order Block detection mode">
              <span>Type</span>
              <select class="rl-select rl-ind-sel" data-uf-key="obMode">
                <option value="smc" ${isSmc ? "selected" : ""}>SMC OB</option>
                <option value="engine" ${f.obMode === "engine" ? "selected" : ""}>Engine OB</option>
              </select>
            </label>
            <label class="rl-ind-subrow" title="Timeframe for SMC Order Block evaluation">
              <span>TF</span>
              <select class="rl-select rl-ind-sel" data-uf-key="smcObTf" ${isSmc ? "" : "disabled"}>
                ${[1, 5, 10, 15, 30].map((tf) => `<option value="${tf}" ${Number(f.smcObTf || 10) === tf ? "selected" : ""}>${tf}M</option>`).join("")}
              </select>
            </label>
            <label class="rl-ind-subrow" title="Keep stocks where after an OB candle closes, the next level (PDHL, 30M/1H ORB, Pivot) ahead is at least 1% away">
              <input type="checkbox" data-uf-key="obClearance" ${f.obClearance ? "checked" : ""} ${isSmc ? "" : "disabled"} />
              <span>Next Level ≥ 1%</span>
            </label>
            <label class="rl-ind-subrow" title="Keep only OB candles whose candle % change is ≤ 1% (avoids oversized >1% OB candles)">
              <input type="checkbox" data-uf-key="obMax1Pct" ${f.obMax1Pct ? "checked" : ""} ${isSmc ? "" : "disabled"} />
              <span>OB Candle ≤ 1%</span>
            </label>
            <label class="rl-ind-subrow" title="Require any candle in the OB pattern to touch 9 EMA or 20 EMA (body or wick)">
              <input type="checkbox" data-uf-key="obEmaTouch" ${f.obEmaTouch ? "checked" : ""} ${isSmc ? "" : "disabled"} />
              <span>EMA (9/20) Touch</span>
            </label>
          </div>
        </div>
        <label class="rl-ind-row" title="30M / 1H ORB Breakout (≤ 1:00 PM IST)">
          <input type="checkbox" data-uf-key="orb" ${f.orb ? "checked" : ""} />
          <span>ORB</span>
        </label>
        <label class="rl-ind-row" title="Daily EMA (9 vs 20) aligned with trade direction">
          <input type="checkbox" data-uf-key="ema" ${f.ema ? "checked" : ""} />
          <span>EMA</span>
        </label>
        <label class="rl-ind-subrow" style="padding-top:4px;border-top:1px solid rgba(255,255,255,0.06)">
          <span>Sector</span>
          <select class="rl-select rl-ind-sel" data-uf-key="sector" style="max-width:135px">
            <option value="all" ${f.sector === "all" ? "selected" : ""}>All Sectors</option>
            ${sectors.map((s) => `<option value="${s}" ${f.sector === s ? "selected" : ""}>${s}</option>`).join("")}
          </select>
        </label>
      </div>
    </details>
  `;
}

function fmtDisplayDate(iso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(iso || ""))) return iso || "";
  const [y, m, d] = iso.split("-");
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${d}-${months[Number(m) - 1] || m}-${y}`;
}

function fmtIstAmPmMs(ms) {
  const d = new Date(ms + 19800000);
  let h = d.getUTCHours();
  const m = String(d.getUTCMinutes()).padStart(2, "0");
  const ap = h >= 12 ? "PM" : "AM";
  h = h % 12 || 12;
  return `${String(h).padStart(2, "0")}:${m} ${ap}`;
}

function mergeDayTopRows(byEngine, enginesList, sideKey) {
  const bySym = new Map();
  for (const engId of enginesList) {
    for (const r of byEngine?.[engId]?.[sideKey] || []) {
      const prev = bySym.get(r.symbol);
      if (!prev) {
        bySym.set(r.symbol, {
          ...r,
          firstExitTs: r.allEnginesExitTs ?? null,
          firstExitTimeIst: r.allEnginesExitTimeIst ?? null,
        });
      } else if (r.firstTs < prev.firstTs) {
        const allFourTs =
          r.firstTs != null &&
          prev.pdhlBreakoutTs != null &&
          prev.firstObTs != null &&
          prev.orbBreakoutTs != null
            ? Math.max(r.firstTs, prev.pdhlBreakoutTs, prev.firstObTs, prev.orbBreakoutTs)
            : null;
        const allFourSmcTs =
          r.firstTs != null &&
          prev.pdhlBreakoutTs != null &&
          prev.smcObTs != null &&
          prev.orbBreakoutTs != null
            ? Math.max(r.firstTs, prev.pdhlBreakoutTs, prev.smcObTs, prev.orbBreakoutTs)
            : null;
        const allFourSmcClearedTs =
          r.firstTs != null &&
          prev.pdhlBreakoutTs != null &&
          prev.smcObClearedTs != null &&
          prev.orbBreakoutTs != null
            ? Math.max(r.firstTs, prev.pdhlBreakoutTs, prev.smcObClearedTs, prev.orbBreakoutTs)
            : null;
        bySym.set(r.symbol, {
          ...prev,
          firstTs: r.firstTs,
          firstTimeIst: r.firstTimeIst,
          firstExitTs: r.allEnginesExitTs ?? null,
          firstExitTimeIst: r.allEnginesExitTimeIst ?? null,
          allFourTs,
          allFourTimeIst: allFourTs != null ? fmtIstAmPmMs(allFourTs) : null,
          allFourSmcTs,
          allFourSmcTimeIst: allFourSmcTs != null ? fmtIstAmPmMs(allFourSmcTs) : null,
          allFourSmcClearedTs,
          allFourSmcClearedTimeIst: allFourSmcClearedTs != null ? fmtIstAmPmMs(allFourSmcClearedTs) : null,
        });
      }
    }
  }
  return [...bySym.values()];
}

function renderDayTopView() {
  const d = state.dayTopData;
  const n = state.dayTopN || 5;
  const eng = state.dayTopEngine || "all";
  const f = state.dayTopFilters;
  const obMode = f.obMode || "smc";
  const sortMode = state.dayTopSort || "all4";

  const isSimp = state.mode === "simplified";
  const all3 = f.pdhl && f.ob && f.orb;
  const showArrival = !isSimp || (!f.pdhl && !f.ob && !f.orb && sortMode === "arrival");
  const showExit = !isSimp;
  const showPdhl = !isSimp || (f.pdhl && !all3) || f.pdhlPending || sortMode === "pdhl";
  const showOb = !isSimp || (f.ob && !all3) || sortMode === "ob";
  const showOrb = !isSimp || (f.orb && !all3) || sortMode === "orb";
  const showAll4 = !isSimp || all3 || sortMode === "all4";
  const visibleTimeCols = [showArrival, showExit, showPdhl, showOb, showOb, showOrb, showAll4].filter(Boolean).length;

  const allSectors = [...new Set(Object.values(state.sectorBySymbol || {}).filter(Boolean))].sort();

  const renderCol = (engId, rawRows, side) => {
    const isBull = side === "BULL";
    const engLabel = engId === "all" ? "All 4 Engines" : ENGINE_LABELS[engId] || engId;
    const sideSortKey = isBull ? "dayTopSortBull" : "dayTopSortBear";
    const sideSort = state[sideSortKey] || sortMode;
    const tblId = `daytop-${engId}-${side}`;
    const filteredRows = applyUniversalFilters(rawRows, sideSort, isBull ? 1 : -1);
    const rows = applyRlTableSort(tblId, filteredRows, {
      firstTs: (r) => r.firstTs,
      firstExitTs: (r) => r.firstExitTs,
      pdhlBreakoutTs: (r) => r.pdhlBreakoutTs,
      alertObTs: (r) => getDayTopOb(r, f).alertTs,
      obTs: (r) => getDayTopOb(r, f).ts,
      obScore: (r) => getDayTopOb(r, f).score,
      orbBreakoutTs: (r) => r.orbBreakoutTs,
      all4Ts: (r) => getDayTopAll4(r, f).ts,
      engineCount: (r) => r.engineCount || 1,
    });
    return `
      <div class="rl-card">
        <div class="rl-card-head ${isBull ? "bull" : "bear"}">
          <span>${isBull ? `▲ ${engLabel} — Bullish Top-${n}` : `▼ ${engLabel} — Bearish Top-${n}`} (${rows.length})</span>
          <div class="rl-group">
            <span class="rl-badge">${rows.length} stocks</span>
            <button type="button" class="rl-btn" data-copy-table="daytop-${engId}-${side}" style="padding:2px 7px;font-size:11px" title="Copy ${engLabel} ${side} Top-${n} symbols for TradingView">📋</button>
          </div>
        </div>
        <div class="rl-table-wrap">
          <table class="rl-table">
            <thead>
              <tr>
                ${showArrival ? rlTh(tblId, "1st Arrival", "firstTs") : ""}
                ${showExit ? rlTh(tblId, "1st Exit", "firstExitTs") : ""}
                ${showPdhl ? rlTh(tblId, "PDHL Breakout", "pdhlBreakoutTs") : ""}
                ${showOb ? rlTh(tblId, "Alert", "alertObTs") : ""}
                ${showOb ? rlTh(tblId, "Confirm", "obTs") : ""}
                ${showOrb ? rlTh(tblId, "30M/1H ORB", "orbBreakoutTs") : ""}
                ${showAll4 ? rlTh(tblId, "All 4 Time", "all4Ts") : ""}
                ${rlTh(tblId, "Symbol", "symbol")}
                <th>Sector</th>
                ${rlTh(tblId, "OB Score", "obScore", "Score of 1st matching OB (0/3 to 3/3)")}
                ${rlTh(tblId, "Engines", "engineCount")}
              </tr>
            </thead>
            <tbody>
              ${
                rows.length
                  ? rows
                      .map((r) => {
                        const engNames = (r.enginesInTopN || [engId])
                          .map((e) => ENGINE_LABELS[e] || e)
                          .join(", ");
                        const lvlLabel = isBull ? "PDH" : "PDL";
                        const lvlVal = isBull ? r.pdh : r.pdl;
                        const lvlTitle = lvlVal != null ? `${lvlLabel}: ${Number(lvlVal).toFixed(2)}` : `${lvlLabel} unavailable`;
                        const pdhlCell = r.pdhlBreakoutTimeIst
                          ? `<span title="${lvlTitle} · 5m close ≤ 1:00 PM"><b>${r.pdhlBreakoutTimeIst}</b></span>`
                          : f.pdhlPending
                            ? `<span class="rl-muted" title="${lvlTitle}">⏳ Pending</span>`
                            : `<span class="rl-muted" title="${lvlTitle}">—</span>`;
                        const obTfLabel = Number(f.smcObTf || 10);
                        const obInfo = getDayTopOb(r, f);
                        const clearanceNote =
                          obMode === "smc" && f.obClearance
                            ? obInfo.nextLabel != null && obInfo.nextPct != null
                              ? ` · Next ${obInfo.nextLabel} ${obInfo.nextPct}% away`
                              : " · Open sky (≥1%)"
                            : "";
                        const alertObCell = obMode === "smc" && obInfo.alertTimeIst
                          ? `<span title="Pre-close Alert OB (1m before ${obTfLabel}M close)"><b>${obInfo.alertTimeIst}</b></span>`
                          : `<span class="rl-muted">—</span>`;
                        const obCell = obInfo.confirmStatus === "failed"
                          ? `<span class="rl-neg" title="Alert OB failed at ${obTfLabel}M close">Failed</span>`
                          : obInfo.confirmStatus === "pending"
                            ? `<span class="rl-muted" title="${obTfLabel}M candle still forming">Pending</span>`
                            : obInfo.timeIst
                              ? `<span title="${obMode === "smc" ? `First ${obTfLabel}M ${isBull ? "bullish" : "bearish"} SMC OB${f.obClearance ? " (≥1% room)" : ""} confirmed${clearanceNote}` : `First ${isBull ? "bullish" : "bearish"} Engine OB confirmed`}"><b>${obInfo.timeIst}</b></span>`
                              : `<span class="rl-muted" title="No ${isBull ? "bullish" : "bearish"} ${obMode === "smc" ? `${obTfLabel}M SMC OB${f.obClearance ? " with ≥1% room" : ""}` : "Engine OB"} confirmed">—</span>`;
                        const orbCell = r.orbBreakoutTimeIst
                          ? `<span title="5m close beyond 1st 30M or 1H ORB ≤ 1:00 PM"><b>${r.orbBreakoutTimeIst}</b></span>`
                          : `<span class="rl-muted">—</span>`;
                        const all4Info = getDayTopAll4(r, f);
                        const all4Cell = all4Info.timeIst
                          ? `<span class="${isBull ? "rl-pos" : "rl-neg"}" title="All 4 conditions satisfied (Arrival + PDHL + ${obMode === "smc" ? "SMC OB" : "Engine OB"} + ORB)"><b>${all4Info.timeIst}</b></span>`
                          : `<span class="rl-muted">—</span>`;
                        const obScoreCell =
                          obInfo.score != null
                            ? `<span class="ob-score-pill ${obInfo.score >= 3 ? "is-score-3" : obInfo.score === 2 ? "is-score-2" : "is-score-low"}" title=">=1%: ${obInfo.cleared1Pct ? "Yes" : "No"} · <=1%: ${obInfo.within1PctCandle ? "Yes" : "No"} · EMA: ${obInfo.emaTouch ? "Yes" : "No"}">${obInfo.score}/3</span>`
                            : `<span class="rl-muted" title="No matching OB">—</span>`;
                        return `
                  <tr>
                    ${showArrival ? `<td><b>${r.firstTimeIst}</b></td>` : ""}
                    ${showExit ? `<td>${r.firstExitTimeIst ? `<b>${r.firstExitTimeIst}</b>` : '<span class="rl-muted">EOD</span>'}</td>` : ""}
                    ${showPdhl ? `<td>${pdhlCell}</td>` : ""}
                    ${showOb ? `<td>${alertObCell}</td><td>${obCell}</td>` : ""}
                    ${showOrb ? `<td>${orbCell}</td>` : ""}
                    ${showAll4 ? `<td>${all4Cell}</td>` : ""}
                    <td><button class="rl-sym-link" data-sym="${r.symbol}" data-all4-ts="${all4Info.ts ?? ""}" data-side="${r.side}">${r.symbol}</button></td>
                    ${sectorCell(r.symbol)}
                    <td>${obScoreCell}</td>
                    <td title="In Top ${n} across: ${engNames}"><span class="rl-badge">${r.engineCount || 1}/4</span></td>
                  </tr>`;
                      })
                      .join("")
                  : `<tr><td colspan="${visibleTimeCols + 4}" class="rl-empty">No ${isBull ? "bullish" : "bearish"} stocks matching filters entered Top ${n} in ${engLabel} on ${d?.date || state.selectedDate || "—"}.</td></tr>`
              }
            </tbody>
          </table>
        </div>
      </div>
    `;
  };

  return `
    <div class="rl-bar">
      <div class="rl-group">
        <span class="rl-label">Top N Cutoff:</span>
        ${[3, 5, 10]
          .map(
            (k) =>
              `<button type="button" class="rl-btn ${n === k ? "active" : ""}" data-daytop-n="${k}">Top ${k}</button>`,
          )
          .join("")}
        <span class="rl-label">Engines:</span>
        <select id="rl-daytop-engine" class="rl-select">
          <option value="all" ${eng === "all" ? "selected" : ""}>All 4 Engines</option>
          ${ENGINES.map((e) => `<option value="${e}" ${eng === e ? "selected" : ""}>${ENGINE_LABELS[e]}</option>`).join("")}
        </select>
        ${renderUniversalFilterMenuHtml({
          sectors: allSectors,
          sortMode,
          sortKey: "dayTopSort",
          sortOptions: [
            ["all4", "All 4 Ready Time"],
            ["arrival", "1st Arrival Time"],
            ["pdhl", "PDHL Breakout Time"],
            ["ob", "1st OB Time"],
            ["orb", "30M/1H ORB Time"],
          ],
        })}
        ${d ? `<span class="rl-muted" style="font-size:12px">Scanned ${d.totalMinutes} 1m snapshots on ${fmtDisplayDate(d.date)}</span>` : ""}
      </div>
    </div>
    ${
      d
        ? (() => {
            const label = eng === "all" ? "All 4 Engines" : ENGINE_LABELS[eng] || eng;
            const bullRaw = eng === "all" ? mergeDayTopRows(d.byEngine, ENGINES, "bullish") : d.byEngine?.[eng]?.bullish || [];
            const bearRaw = eng === "all" ? mergeDayTopRows(d.byEngine, ENGINES, "bearish") : d.byEngine?.[eng]?.bearish || [];
            const snapCount = eng === "all" ? d.totalMinutes || 0 : d.byEngine?.[eng]?.totalMinutes || 0;
            const bullShown = applyUniversalFilters(bullRaw, sortMode, 1);
            const bearShown = applyUniversalFilters(bearRaw, sortMode, -1);
            return `
              <div style="margin-bottom:14px">
                <div class="rl-bar" style="margin-bottom:6px;padding:6px 10px">
                  <div class="rl-group">
                    <b style="font-size:13px">${label}</b>
                    <span class="rl-badge good">${bullShown.length} Bull</span>
                    <span class="rl-badge bad">${bearShown.length} Bear</span>
                    <span class="rl-muted" style="font-size:12px">${snapCount} 1m snapshots</span>
                  </div>
                </div>
                <div class="rl-grid-2">
                  ${renderCol(eng, bullRaw, "BULL")}
                  ${renderCol(eng, bearRaw, "BEAR")}
                </div>
              </div>
            `;
          })()
        : `<div class="rl-empty">Loading Day Top-${n} arrivals…</div>`
    }
  `;
}

function renderGainersLosersView() {
  const d = state.gainersData;
  const f = state.gainersFilters;
  const obMode = f.obMode || "smc";
  const sortMode = state.gainersSort || "change";
  const isDet = state.mode === "detailed";
  const allSectors = [...new Set(Object.values(state.sectorBySymbol || {}).filter(Boolean))].sort();

  const renderSide = (rawRows, side) => {
    const isBull = side === "BULL";
    const sideSortKey = isBull ? "gainersSortBull" : "gainersSortBear";
    const sideSort = state[sideSortKey] || sortMode;
    const tblId = `gainers-${side}`;
    const filteredRows = applyUniversalFilters(rawRows, sideSort, isBull ? 1 : -1);
    const rows = applyRlTableSort(tblId, filteredRows, {
      changePct: (r) => r.changePct,
      maxMovePct: (r) => r.maxMovePct,
      pdhlBreakoutTs: (r) => r.pdhlBreakoutTs,
      alertObTs: (r) => getDayTopOb(r, f).alertTs,
      obTs: (r) => getDayTopOb(r, f).ts,
      obScore: (r) => getDayTopOb(r, f).score,
      orbBreakoutTs: (r) => r.orbBreakoutTs,
      all4Ts: (r) => getDayTopAll4(r, f).ts,
    });
    return `
      <div class="rl-card">
        <div class="rl-card-head ${isBull ? "bull" : "bear"}">
          <span>${isBull ? "▲ Bullish Gainers" : "▼ Bearish Losers"} (${rows.length})</span>
          <div class="rl-group">
            <span class="rl-badge">${rows.length} stocks</span>
            <button type="button" class="rl-btn" data-copy-table="gainers-${side}" style="padding:2px 7px;font-size:11px" title="Copy ${isBull ? "Gainers" : "Losers"} symbols for TradingView">📋</button>
          </div>
        </div>
        <div class="rl-table-wrap">
          <table class="rl-table">
            <thead>
              <tr>
                <th>#</th>
                ${rlTh(tblId, "Symbol", "symbol")}
                <th>Sector</th>
                ${rlTh(tblId, "% Chg", "changePct")}
                ${rlTh(tblId, "Max Move", "maxMovePct", "Intraday peak excursion % vs prev close")}
                ${isDet ? `${rlTh(tblId, "Alert OB", "alertObTs")}${rlTh(tblId, "Confirm OB", "obTs")}${rlTh(tblId, "All 4", "all4Ts")}` : ""}
              </tr>
            </thead>
            <tbody>
              ${
                rows.length
                  ? rows
                      .map((r, i) => {
                        const obInfo = getDayTopOb(r, f);
                        const all4Info = getDayTopAll4(r, f);
                        const chgCls = r.changePct >= 0 ? "rl-pos" : "rl-neg";
                        const maxMvCls = r.maxMovePct == null ? "rl-muted" : r.maxMovePct > 0 ? "rl-pos" : r.maxMovePct < 0 ? "rl-neg" : "rl-muted";
                        const alertObCell = obMode === "smc" && obInfo.alertTimeIst
                          ? `<b>${obInfo.alertTimeIst}</b>`
                          : '<span class="rl-muted">—</span>';
                        const confirmObCell = obInfo.confirmStatus === "failed"
                          ? '<span class="rl-neg">Failed</span>'
                          : obInfo.confirmStatus === "pending"
                            ? '<span class="rl-muted">Pending</span>'
                            : obInfo.timeIst
                              ? `<b>${obInfo.timeIst}</b>`
                              : '<span class="rl-muted">—</span>';
                        return `
                  <tr>
                    <td class="rl-muted">${i + 1}</td>
                    <td><button class="rl-sym-link" data-sym="${r.symbol}" data-all4-ts="${all4Info.ts ?? ""}" data-side="${r.side}">${r.symbol}</button></td>
                    ${sectorCell(r.symbol)}
                    <td class="${chgCls}"><b>${r.changePct >= 0 ? "+" : ""}${r.changePct.toFixed(2)}%</b></td>
                    <td class="${maxMvCls}">${r.maxMovePct != null ? `<b>${formatSignedPctText(r.maxMovePct)}</b>` : "—"}</td>
                    ${
                      isDet
                        ? `<td>${alertObCell}</td>
                           <td>${confirmObCell}</td>
                           <td>${all4Info.timeIst ? `<span class="${chgCls}"><b>${all4Info.timeIst}</b></span>` : '<span class="rl-muted">—</span>'}</td>`
                        : ""
                    }
                  </tr>`;
                      })
                      .join("")
                  : `<tr><td colspan="${isDet ? 8 : 5}" class="rl-empty">No ${isBull ? "gainers" : "losers"} matching filters on ${d?.date ? fmtDisplayDate(d.date) : "—"}.</td></tr>`
              }
            </tbody>
          </table>
        </div>
      </div>
    `;
  };

  const gFiltered = d ? applyUniversalFilters(d.gainers || [], sortMode, 1) : [];
  const lFiltered = d ? applyUniversalFilters(d.losers || [], sortMode, -1) : [];
  const gDate = state.gainersDate || state.selectedDate || istDate(Date.now());
  const prog = state.gainersProgress;
  const progPct = prog && prog.total > 0 ? Math.min(100, Math.round((prog.completed / prog.total) * 100)) : 0;

  return `
    ${
      state.gainersLoading && prog
        ? `<div class="rl-progress-card">
             <div id="rl-gl-progress-text" class="rl-progress-text">Fetching ${prog.completed} / ${prog.total} stocks for ${fmtDisplayDate(gDate)} (${progPct}%)${prog.source ? ` · ${prog.source}` : ""}...</div>
             <div class="rl-progress-track"><div id="rl-gl-progress-fill" class="rl-progress-fill" style="width:${progPct}%"></div></div>
           </div>`
        : ""
    }
    ${
      d
        ? `<div class="rl-grid-2">
             ${renderSide(d.gainers || [], "BULL")}
             ${renderSide(d.losers || [], "BEAR")}
           </div>`
        : state.gainersLoading && prog
          ? ""
          : `<div class="rl-empty">Loading F&amp;O Gainers &amp; Losers…</div>`
    }
  `;
}

function renderBacktestView() {
  const bt = state.backtestData;
  const s = bt?.summary || {};
  return `
    <div class="rl-bar">
      <div class="rl-group">
        <span class="rl-label">Side:</span>
        <select id="rl-bt-side" class="rl-select">
          <option value="BOTH" ${state.backtestSide === "BOTH" ? "selected" : ""}>Bull + Bear</option>
          <option value="BULL" ${state.backtestSide === "BULL" ? "selected" : ""}>Bullish Only</option>
          <option value="BEAR" ${state.backtestSide === "BEAR" ? "selected" : ""}>Bearish Only</option>
        </select>
        <span class="rl-label">Min Confluence:</span>
        <select id="rl-bt-conf" class="rl-select">
          <option value="1" ${state.backtestConfluence === 1 ? "selected" : ""}>1+ Engine (All)</option>
          <option value="2" ${state.backtestConfluence === 2 ? "selected" : ""}>2+ Engines</option>
          <option value="3" ${state.backtestConfluence === 3 ? "selected" : ""}>3+ Engines</option>
          <option value="4" ${state.backtestConfluence === 4 ? "selected" : ""}>4/4 Engines</option>
        </select>
        <span class="rl-label">Min Jump:</span>
        <select id="rl-bt-jump" class="rl-select">
          <option value="5" ${state.backtestMinJump === 5 ? "selected" : ""}>▲+5 Ranks</option>
          <option value="10" ${state.backtestMinJump === 10 ? "selected" : ""}>▲+10 Ranks</option>
          <option value="15" ${state.backtestMinJump === 15 ? "selected" : ""}>▲+15 Ranks</option>
        </select>
        <span class="rl-label">Entered Top:</span>
        <select id="rl-bt-surgerank" class="rl-select">
          <option value="10" ${state.backtestSurgeMaxRank === 10 ? "selected" : ""}>Top 10</option>
          <option value="20" ${state.backtestSurgeMaxRank === 20 ? "selected" : ""}>Top 20</option>
          <option value="999" ${state.backtestSurgeMaxRank === 999 ? "selected" : ""}>Any</option>
        </select>
        <button id="rl-bt-run" class="rl-btn primary">Run Backtest</button>
      </div>
      <div class="rl-group">
        <button class="rl-btn ${state.backtestSubTab === "signals" ? "active" : ""}" data-bt-sub="signals">Forward Returns</button>
        <button class="rl-btn ${state.backtestSubTab === "persistence" ? "active" : ""}" data-bt-sub="persistence">Rank Persistence</button>
        <button class="rl-btn ${state.backtestSubTab === "movers" ? "active" : ""}" data-bt-sub="movers">Rapid Movers (Surges)</button>
      </div>
    </div>

    ${
      bt
        ? `
      <div class="rl-kpi-grid">
        <div class="rl-kpi"><div class="rl-kpi-label">Total Signals</div><div class="rl-kpi-val">${s.totalSignals ?? 0}</div></div>
        <div class="rl-kpi"><div class="rl-kpi-label">Win Rate (15m / 30m / End)</div><div class="rl-kpi-val">${s.winRate15m ?? "—"}% / ${s.winRate30m ?? "—"}% / ${s.winRateEnd ?? "—"}%</div></div>
        <div class="rl-kpi"><div class="rl-kpi-label">Avg +5m / +15m</div><div class="rl-kpi-val">${fmtPct(s.avg5m)} / ${fmtPct(s.avg15m)}</div></div>
        <div class="rl-kpi"><div class="rl-kpi-label">Avg +30m / +60m / End</div><div class="rl-kpi-val">${fmtPct(s.avg30m)} / ${fmtPct(s.avg60m)} / ${fmtPct(s.avgEnd)}</div></div>
        <div class="rl-kpi"><div class="rl-kpi-label">Avg MFE / MAE (1m)</div><div class="rl-kpi-val">${fmtPct(s.avgMfe)} / ${fmtPct(s.avgMae)}</div></div>
      </div>

      <div class="rl-card">
        <div class="rl-card-head">
          <span>${
            state.backtestSubTab === "signals"
              ? `Signals (${(bt.signals || []).length})`
              : state.backtestSubTab === "persistence"
                ? `Persistence (${(bt.persistence || []).length})`
                : `Rapid Movers (${(bt.rapidMovers || []).length})`
          }</span>
          <button type="button" class="rl-btn" data-copy-table="bt-${state.backtestSubTab}" style="padding:2px 7px;font-size:11px" title="Copy symbols for TradingView">📋</button>
        </div>
        <div class="rl-table-wrap">
          ${
            state.backtestSubTab === "signals"
              ? `
            <table class="rl-table">
              <thead><tr><th>Time</th>${rlTh("bt-signals", "Symbol", "symbol")}<th>Sector</th><th>Side</th><th>#</th><th>Score</th><th>Entry</th><th>+5m</th><th>+15m</th><th>+30m</th><th>+60m</th><th>End</th><th>MFE</th><th>MAE</th></tr></thead>
              <tbody>
                ${applyRlTableSort("bt-signals", bt.signals || [], { symbol: (x) => x.symbol })
                  .map(
                    (x) => `
                  <tr>
                    <td>${x.timeIst}</td>
                    <td><button class="rl-sym-link" data-sym="${x.symbol}">${x.symbol}</button></td>
                    ${sectorCell(x.symbol)}
                    <td class="${x.side === "BULL" ? "rl-pos" : "rl-neg"}">${x.side}</td>
                    <td>${fmtRank(x.rank, x.side, false)}</td>
                    <td>${x.score}</td>
                    <td>${x.entryPrice}</td>
                    <td>${fmtPct(x.ret5m)}</td>
                    <td>${fmtPct(x.ret15m)}</td>
                    <td>${fmtPct(x.ret30m)}</td>
                    <td>${fmtPct(x.ret60m)}</td>
                    <td>${fmtPct(x.retEnd)}</td>
                    <td>${fmtPct(x.mfe)}</td>
                    <td>${fmtPct(x.mae)}</td>
                  </tr>`,
                  )
                  .join("")}
              </tbody>
            </table>`
              : state.backtestSubTab === "persistence"
                ? `
            <table class="rl-table">
              <thead><tr>${rlTh("bt-persistence", "Symbol", "symbol")}<th>Sector</th><th>Side</th><th>Minutes in Top ${bt.topN}</th><th>Best Rank</th><th>First Seen</th><th>Last Seen</th></tr></thead>
              <tbody>
                ${applyRlTableSort("bt-persistence", bt.persistence || [], { symbol: (p) => p.symbol })
                  .map(
                    (p) => `
                  <tr>
                    <td><button class="rl-sym-link" data-sym="${p.symbol}">${p.symbol}</button></td>
                    ${sectorCell(p.symbol)}
                    <td class="${p.side === "BULL" ? "rl-pos" : "rl-neg"}">${p.side}</td>
                    <td><b>${p.minutesInTopN}m</b></td>
                    <td>#${p.bestRank}</td>
                    <td>${p.firstTime}</td>
                    <td>${p.lastTime}</td>
                  </tr>`,
                  )
                  .join("")}
              </tbody>
            </table>`
                : `
            <table class="rl-table">
              <thead><tr><th>Time</th><th>Symbol</th><th>Sector</th><th>Side</th><th>Prev → New</th><th>Jump</th><th>Entry</th><th>Chg%</th><th>+5m</th><th>+15m</th><th>+30m</th><th>End</th></tr></thead>
              <tbody>
                ${
                  (bt.rapidMovers || []).length
                    ? (bt.rapidMovers || [])
                        .map(
                          (m) => `
                  <tr>
                    <td><b>${m.timeIst}</b></td>
                    <td><button class="rl-sym-link" data-sym="${m.symbol}">${m.symbol}</button></td>
                    ${sectorCell(m.symbol)}
                    <td class="${m.side === "BULL" ? "rl-pos" : "rl-neg"}">${m.side}</td>
                    <td><span class="rl-rank-dim">#${m.prevRank ?? "—"}</span> → ${fmtRank(m.rank, m.side, false)}</td>
                    <td class="rl-delta-up">▲+${m.jump}</td>
                    <td>${m.entryPrice != null ? Number(m.entryPrice).toFixed(2) : "—"}</td>
                    <td>${fmtPct(m.changePct)}</td>
                    <td>${fmtPct(m.ret5m)}</td>
                    <td>${fmtPct(m.ret15m)}</td>
                    <td>${fmtPct(m.ret30m)}</td>
                    <td>${fmtPct(m.retEnd)}</td>
                  </tr>`,
                        )
                        .join("")
                    : `<tr><td colspan="11" class="rl-empty">No rank jumps ≥ +${bt.minJump ?? state.backtestMinJump} into Top ${bt.surgeMaxRank === 999 ? "All" : bt.surgeMaxRank ?? state.backtestSurgeMaxRank}.</td></tr>`
                }
              </tbody>
            </table>`
          }
        </div>
      </div>`
        : `<div class="rl-empty">Click <b>Run Backtest</b> to evaluate forward returns, 1m MFE/MAE, persistence, and rapid movers.</div>`
    }
  `;
}

function formatRecTitle(statusData, cfg) {
  const isRecLive = Boolean(statusData?.isRecordingActive);
  const lastIst = statusData?.lastCaptureIst || null;
  if (isRecLive) {
    return lastIst ? `REC LIVE · Last: ${lastIst}` : "REC LIVE · Waiting…";
  }
  if (cfg?.autoRecord) {
    return lastIst ? `IDLE · Last: ${lastIst}` : "IDLE (09:15–12:00 IST)";
  }
  return lastIst ? `PAUSED · Last: ${lastIst}` : "PAUSED";
}

function render() {
  const root = document.getElementById("replay-view");
  if (!root) return;

  const cfg = state.config || { autoRecord: true };
  const currentCp = state.checkpoints[state.checkpointIdx];
  const isRecLive = Boolean(state.status?.isRecordingActive);
  const recTitle = formatRecTitle(state.status, cfg);
  const activeDate =
    (state.activeTab === "gainers" ? state.gainersDate : null) ||
    state.selectedDate ||
    state.dates[0] ||
    istDate(Date.now());
  const glData = state.gainersData;
  const glSort = state.gainersSort || "change";
  const glAllSectors = glData
    ? [...new Set([...(glData.gainers || []), ...(glData.losers || [])].map((s) => s.sector).filter(Boolean))].sort()
    : [];
  const glGCount = glData ? applyUniversalFilters(glData.gainers || [], glSort, 1).length : 0;
  const glLCount = glData ? applyUniversalFilters(glData.losers || [], glSort, -1).length : 0;

  root.innerHTML = `
    <div class="rl-shell">
      <div class="rl-bar rl-bar-compact">
        <div class="rl-tabs">
          <button class="rl-btn ${state.activeTab === "gainers" ? "active" : ""}" data-tab="gainers">Gainers / Losers</button>
          <button class="rl-btn ${state.activeTab === "daytop" ? "active" : ""}" data-tab="daytop">Day Top-N</button>
          <button class="rl-btn ${state.activeTab === "timeline" ? "active" : ""}" data-tab="timeline">Stock Timeline</button>
          <button class="rl-btn ${state.activeTab === "board" ? "active" : ""}" data-tab="board">Replay Board</button>
        </div>
        <div class="rl-group">
          <label class="rl-chip rl-chip-compact ${cfg.autoRecord ? "active" : ""}" title="Auto-Record (1m, 09:15–12:00)">
            <input type="checkbox" id="rl-autorecord" ${cfg.autoRecord ? "checked" : ""} />
            Rec
          </label>
          <span id="rl-rec-pill" class="rl-rec-pill ${isRecLive ? "live" : ""}" title="${esc(recTitle)}">
            <span class="rl-rec-dot"></span>
            <span id="rl-rec-text">${recTitle}</span>
          </span>
          <button id="rl-capture-now" class="rl-btn" title="Capture Snapshot Now">📷 Capture</button>
          <span class="rl-sep" aria-hidden="true"></span>
          <button id="rl-mode-simp" class="rl-btn ${state.mode === "simplified" ? "active" : ""}">Simplified</button>
          <button id="rl-mode-det" class="rl-btn ${state.mode === "detailed" ? "active" : ""}">Detailed</button>
          ${state.notice ? `<span class="rl-badge good">${state.notice}</span>` : ""}
        </div>
      </div>

      <div class="rl-bar rl-bar-compact">
        <div class="rl-group">
          ${renderDateCalendarHtml({
            id: "rl-top-date",
            date: activeDate,
            cachedDates: state.cachedHistoricalDates,
            availableDates: state.dates,
            maxDays: 45,
            compact: false,
            showNiftyBtn: true,
            showStatusPill: true,
          })}
          <button id="rl-refresh" class="rl-btn" title="Refresh session data">↻</button>
          ${
            state.activeTab === "gainers"
              ? `<div class="sr-stock-search-wrap" id="rl-gl-search-wrap">
                   <input type="search" class="sr-stock-search" id="rl-gl-stock-search" placeholder="Jump stock on date…" autocomplete="off" aria-label="Search stock on selected date" />
                   <div class="sr-stock-results" id="rl-gl-stock-results" hidden></div>
                 </div>
                 ${renderUniversalFilterMenuHtml({
                   sectors: glAllSectors,
                   sortMode: glSort,
                   sortKey: "gainersSort",
                   sortOptions: [
                     ["change", "% Change"],
                     ["maxMovePct", "Max Move"],
                     ["all4", "All 4 Time"],
                     ["pdhl", "PDHL Breakout Time"],
                     ["ob", "OB Time"],
                     ["orb", "30M/1H ORB Time"],
                     ["symbol", "Symbol (A-Z)"],
                   ],
                 })}
                 ${
                   glData
                     ? `<span class="rl-badge good">${glGCount}G</span>
                        <span class="rl-badge bad">${glLCount}L</span>
                        <span class="rl-muted" style="font-size:11.5px">${glData.total || 0} F&amp;O</span>`
                     : ""
                 }`
              : state.activeTab === "board"
                ? `<input id="rl-search" class="rl-input" placeholder="Filter symbol..." value="${state.search}" />`
                : ""
          }
        </div>

        <div class="rl-group">
          <span class="rl-label">Engine:</span>
          <select id="rl-engine" class="rl-select">
            ${ENGINES.map((e) => `<option value="${e}" ${e === state.engine ? "selected" : ""}>${ENGINE_LABELS[e]}</option>`).join("")}
          </select>
          <span class="rl-label">Top:</span>
          <select id="rl-topn" class="rl-select">
            ${[5, 10, 20, 999].map((n) => `<option value="${n}" ${n === state.topN ? "selected" : ""}>${n === 999 ? "All" : `Top ${n}`}</option>`).join("")}
          </select>
          <span class="rl-label">Step:</span>
          <button id="rl-step-1m" class="rl-btn ${state.stepMinutes === 1 ? "active" : ""}">1m</button>
          <button id="rl-step-5m" class="rl-btn ${state.stepMinutes === 5 ? "active" : ""}">5m</button>
        </div>
      </div>

      ${
        state.activeTab === "board" && state.checkpoints.length
          ? `
        <div class="rl-scrubber">
          ${renderUniversalFilterMenuHtml({
            sectors: [...new Set(Object.values(state.sectorBySymbol || {}).filter(Boolean))].sort(),
            sortMode: state.boardSort || "rank",
            sortKey: "boardSort",
            sortOptions: [
              ["rank", "Engine Rank"],
              ["change", "% Change"],
              ["maxMovePct", "Max Move"],
              ["all4", "All 4 Time"],
              ["pdhl", "PDHL Breakout Time"],
              ["ob", "OB Time"],
              ["orb", "30M/1H ORB Time"],
              ["symbol", "Symbol (A-Z)"],
            ],
            f: state.boardFilters,
          })}
          <button id="rl-first" class="rl-btn">⏮</button>
          <button id="rl-prev" class="rl-btn">◀</button>
          <button id="rl-play" class="rl-btn primary">${state.playing ? "⏸ Pause" : "▶ Play"}</button>
          <button id="rl-next" class="rl-btn">▶</button>
          <button id="rl-last" class="rl-btn">⏭</button>
          <input id="rl-slider" class="rl-slider" type="range" min="0" max="${Math.max(0, state.checkpoints.length - 1)}" value="${state.checkpointIdx}" />
          <span class="rl-time">${currentCp?.timeIst || "—"}${currentCp?.available === false ? " (GAP)" : ""}</span>
          <span class="rl-badge">${state.checkpointIdx + 1} / ${state.checkpoints.length}</span>
          ${state.boardData?.gapCount ? `<span class="rl-badge" style="color:#fbbf24;border-color:rgba(251,191,36,0.35)">${state.boardData.gapCount} gap${state.boardData.gapCount > 1 ? "s" : ""}</span>` : ""}
          <button id="rl-copy-bull10" class="rl-btn" title="Copy unique Top 10 Bullish symbols across all 4 engines (comma-separated for TradingView)">Copy Top 10 ▲ Bull</button>
          <button id="rl-copy-bear10" class="rl-btn" title="Copy unique Top 10 Bearish symbols across all 4 engines (comma-separated for TradingView)">Copy Top 10 ▼ Bear</button>
          <select id="rl-speed" class="rl-select">
            ${[1, 2, 5, 10].map((sp) => `<option value="${sp}" ${sp === state.playSpeed ? "selected" : ""}>${sp}x</option>`).join("")}
          </select>
        </div>`
          : ""
      }

      ${
        state.activeTab === "board"
          ? state.boardData && state.checkpoints.length
            ? state.boardData.available === false
              ? `<div class="rl-card rl-gap-banner">
                  <div style="font-size:15px;font-weight:700;color:#fbbf24;margin-bottom:6px">Data Not Available @ ${state.boardData.checkpoint?.timeIst || "—"}</div>
                  <div class="rl-muted" style="margin-bottom:14px">${state.boardData.reason || "No snapshot was recorded during this interval."}</div>
                  <div class="rl-group" style="justify-content:center">
                    ${state.boardData.prevAvailableIdx != null ? `<button id="rl-jump-prev" class="rl-btn" data-jump-idx="${state.boardData.prevAvailableIdx}">← Prev Available (${state.checkpoints[state.boardData.prevAvailableIdx]?.timeIst || ""})</button>` : ""}
                    ${state.boardData.nextAvailableIdx != null ? `<button id="rl-jump-next" class="rl-btn primary" data-jump-idx="${state.boardData.nextAvailableIdx}">Skip to Next Available (${state.checkpoints[state.boardData.nextAvailableIdx]?.timeIst || ""}) →</button>` : ""}
                  </div>
                </div>`
              : `<div class="rl-grid-2">
                  ${renderBoardColumn(state.boardData.bullish || [], "BULL", state.boardData.totalBullish || 0)}
                  ${renderBoardColumn(state.boardData.bearish || [], "BEAR", state.boardData.totalBearish || 0)}
                </div>`
            : `<div class="rl-empty">No snapshots loaded. Click <b>Capture Snapshot Now</b> during or after market load, or select a recorded date.</div>`
          : state.activeTab === "timeline"
            ? renderTimelineView()
            : state.activeTab === "daytop"
              ? renderDayTopView()
              : renderGainersLosersView()
      }
      ${
        state.popupSummary
          ? `<div id="rl-chart-modal-backdrop" class="rl-modal-backdrop">
              <div class="rl-modal${state.popupSideTarget && state.popupSummary.symbol !== "NIFTY 50" ? " is-split" : ""}">
                <div class="rl-card-head">
                  <div class="rl-group">
                    ${
                      state.popupQueue.length > 1
                        ? `<button type="button" id="rl-popup-prev" class="rl-btn" ${state.popupIndex <= 0 ? "disabled" : ""} title="Previous stock">‹</button>
                           <span class="rl-muted" style="font-size:11px">${state.popupIndex + 1}/${state.popupQueue.length}</span>
                           <button type="button" id="rl-popup-next" class="rl-btn" ${state.popupIndex >= state.popupQueue.length - 1 ? "disabled" : ""} title="Next stock">›</button>`
                        : ""
                    }
                    <span><b>${normalizeChartTitleSymbol(state.popupSummary.symbol)}</b></span>
                    ${(() => {
                      const popItem = state.popupQueue[state.popupIndex] || {};
                      const isSecPop = popItem.kind === "sector";
                      const popSym = normalizeChartTitleSymbol(state.popupSummary.symbol);
                      if (popSym === "NIFTY 50") return "";
                      const popSec = isSecPop
                        ? (popItem.sector || popSym)
                        : (state.sectorBySymbol?.[popSym] || state.popupSummary.sector || "");
                      const popDate = state.popupSummary.date || state.selectedDate || "";
                      return `<span id="rl-popup-sector-badge" class="${state.popupSideTarget && state.popupSideTarget !== "NIFTY 50" ? "is-side-active" : ""}">${renderSectorRankBadgeHtml({
                        symbol: isSecPop ? "" : popSym,
                        sector: popSec,
                        date: popDate,
                        onReady: () => {
                          const el = document.getElementById("rl-popup-sector-badge");
                          if (el && normalizeChartTitleSymbol(state.popupSummary?.symbol) === popSym) {
                            el.innerHTML = renderSectorRankBadgeHtml({
                              symbol: isSecPop ? "" : popSym,
                              sector: popSec,
                              date: popDate,
                            });
                          }
                        },
                      })}</span>`;
                    })()}
                    ${(() => {
                      const prefs = getChartPrefs();
                      const isNiftyPop = normalizeChartTitleSymbol(state.popupSummary.symbol) === "NIFTY 50";
                      const activePopTf = isNiftyPop ? (state.popupNiftyTf || 5) : prefs.tf;
                      return `${[1, 5, 10, 15, 30]
                        .map(
                          (tf) =>
                            `<button class="rl-btn ${activePopTf === tf ? "active" : ""}" data-sum-tf="${tf}">${tf}M</button>`,
                        )
                        .join("")}${renderIndicatorMenuHtml(prefs, { open: state.indMenuOpen, isNifty: isNiftyPop })}`;
                    })()}
                  </div>
                  <div class="rl-group">
                    <span id="rl-popup-tooltip" class="rl-muted" style="font-size:12px">Hover chart for OHLC</span>
                    ${renderBookmarkBtnHtml({ id: "rl-popup-bookmark", symbol: state.popupSummary.symbol, date: state.popupSummary.date || state.selectedDate || "" })}
                    <button type="button" id="rl-popup-detail" class="rl-btn primary" style="padding:4px 9px;font-weight:800" title="Open Full Detailed Chart">F</button>
                    ${state.popupSummary.symbol !== "NIFTY 50" ? `<button type="button" id="rl-popup-nifty" class="rl-btn rl-nifty-btn ${state.popupSideTarget === "NIFTY 50" ? "active" : ""}" title="${state.popupSideTarget === "NIFTY 50" ? "Hide NIFTY 50 side chart" : "Show NIFTY 50 side chart (70/30 split)"}">N</button>` : ""}
                    <button id="rl-popup-close" class="rl-btn">✕ Close</button>
                  </div>
                </div>
                ${
                  state.popupSideTarget && state.popupSummary.symbol !== "NIFTY 50"
                    ? `<div class="rl-chart-split">
                         <div id="rl-popup-chart" class="tradingview-chart rl-chart-main"></div>
                         <div class="rl-chart-nifty">
                           <div class="rl-chart-nifty-head"><b>${state.popupSideTarget}</b><select id="rl-popup-side-tf" class="rl-side-tf-select" title="Side chart timeframe">${[1, 5, 10, 15, 30].map((tf) => `<option value="${tf}" ${(state.popupSideTf ?? (state.popupSideTarget === "NIFTY 50" ? 5 : getChartPrefs().tf)) === tf ? "selected" : ""}>${tf}M</option>`).join("")}</select><span id="rl-popup-nifty-tip" class="rl-muted">Hover ${state.popupSideTarget}</span></div>
                           <div id="rl-popup-nifty-chart" class="tradingview-chart rl-chart-nifty-canvas">${
                             state.popupSideLoading
                               ? `<div class="rl-empty">Loading ${state.popupSideTarget}…</div>`
                               : state.popupSideSummary && (!state.popupSideSummary.available || !state.popupSideSummary.bars?.length)
                                 ? `<div class="rl-empty">${state.popupSideSummary.error || `${state.popupSideTarget} unavailable`}</div>`
                                 : ""
                           }</div>
                         </div>
                       </div>`
                    : `<div id="rl-popup-chart" class="tradingview-chart" style="width:100%;height:500px"></div>`
                }
              </div>
            </div>`
          : ""
      }
    </div>
  `;

  bindEvents(root);
}

function bindEvents(root) {
  const topDate =
    (state.activeTab === "gainers" ? state.gainersDate : null) ||
    state.selectedDate ||
    state.dates[0] ||
    istDate(Date.now());
  bindDateCalendar(root, {
    id: "rl-top-date",
    date: topDate,
    onRefresh: () => render(),
    onSelectDate: async (picked) => {
      state.selectedDate = picked;
      state.gainersDate = picked;
      state.notice = `Loading ${fmtDisplayDate(picked)}…`;
      render();
      try {
        if (state.activeTab === "gainers") {
          const smcObTf = Math.max(1, Math.min(60, Number(activeFilters()?.smcObTf || 10)));
          await Promise.all([
            loadSession(picked),
            loadGainersLosersWithProgress(picked, smcObTf),
          ]);
        } else {
          await loadSession(picked);
        }
        state.notice = `Loaded ${fmtDisplayDate(picked)}`;
        window.OrderbookApp?.toast?.(`Loaded ${fmtDisplayDate(picked)} successfully`);
      } catch (err) {
        state.notice = err.message || "Failed to load session";
      }
      render();
    },
  });

  root.querySelector("#rl-refresh")?.addEventListener("click", async () => {
    await refreshMetadata();
    if (state.selectedDate) await loadSession(state.selectedDate);
    render();
  });

  root.querySelector("#rl-autorecord")?.addEventListener("change", async (e) => {
    const res = await apiJson("/api/replay/config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ autoRecord: e.target.checked }),
    });
    state.config = res.config;
    render();
  });

  root.querySelector("#rl-capture-now")?.addEventListener("click", async () => {
    try {
      state.notice = "Capturing...";
      render();
      const res = await apiJson("/api/replay/snapshot-now", { method: "POST" });
      state.notice = res.captured > 0 ? `Captured ${res.captured} engines @ ${res.timeIst}` : res.reason || "Nothing captured";
      await refreshMetadata();
      if (res.date) state.selectedDate = res.date;
      if (state.selectedDate) await loadSession(state.selectedDate);
    } catch (err) {
      state.notice = err.message;
    }
    render();
  });

  root.querySelector("#rl-engine")?.addEventListener("change", async (e) => {
    state.engine = e.target.value;
    await loadCurrentViewData();
    render();
  });

  root.querySelector("#rl-topn")?.addEventListener("change", async (e) => {
    state.topN = Number(e.target.value);
    await loadCurrentViewData();
    render();
  });

  root.querySelector("#rl-step-1m")?.addEventListener("click", async () => {
    state.stepMinutes = 1;
    state.checkpointIdx = 0;
    await loadCurrentViewData();
    render();
  });

  root.querySelector("#rl-step-5m")?.addEventListener("click", async () => {
    state.stepMinutes = 5;
    state.checkpointIdx = 0;
    await loadCurrentViewData();
    render();
  });

  root.querySelector("#rl-mode-simp")?.addEventListener("click", () => {
    state.mode = "simplified";
    render();
  });

  root.querySelector("#rl-mode-det")?.addEventListener("click", () => {
    state.mode = "detailed";
    render();
  });

  root.querySelector("#rl-search")?.addEventListener("input", async (e) => {
    state.search = e.target.value;
    await loadCurrentViewData();
    render();
  });

  root.querySelectorAll("[data-tab]").forEach((btn) =>
    btn.addEventListener("click", async () => {
      stopPlayback();
      state.activeTab = btn.dataset.tab;
      await loadCurrentViewData();
      render();
    }),
  );

  root.querySelector("#rl-first")?.addEventListener("click", async () => {
    stopPlayback();
    state.checkpointIdx = 0;
    await loadCurrentViewData();
    render();
  });
  root.querySelector("#rl-prev")?.addEventListener("click", async () => {
    stopPlayback();
    state.checkpointIdx = Math.max(0, state.checkpointIdx - 1);
    await loadCurrentViewData();
    render();
  });
  root.querySelector("#rl-next")?.addEventListener("click", async () => {
    stopPlayback();
    state.checkpointIdx = Math.min(state.checkpoints.length - 1, state.checkpointIdx + 1);
    await loadCurrentViewData();
    render();
  });
  root.querySelector("#rl-last")?.addEventListener("click", async () => {
    stopPlayback();
    state.checkpointIdx = Math.max(0, state.checkpoints.length - 1);
    await loadCurrentViewData();
    render();
  });
  root.querySelector("#rl-play")?.addEventListener("click", () => {
    if (state.playing) stopPlayback();
    else startPlayback();
    render();
  });
  root.querySelector("#rl-slider")?.addEventListener("input", async (e) => {
    stopPlayback();
    state.checkpointIdx = Number(e.target.value);
    await loadCurrentViewData();
    render();
  });
  root.querySelector("#rl-speed")?.addEventListener("change", (e) => {
    state.playSpeed = Number(e.target.value);
    if (state.playing) startPlayback();
  });

  const copyTop10AcrossEngines = async (sideKey) => {
    const cp = state.checkpoints[state.checkpointIdx];
    if (!state.selectedDate || !cp?.hhmm) return;
    try {
      const data = await apiJson(
        `/api/replay/cross-engine?date=${encodeURIComponent(state.selectedDate)}&hhmm=${encodeURIComponent(cp.hhmm)}&topN=10`,
      );
      const unique = new Set();
      for (const engId of ENGINES) {
        const list = data.engines?.[engId]?.[sideKey] || [];
        for (const item of list) {
          if (item?.symbol) unique.add(item.symbol);
        }
      }
      const csvText = [...unique].join(",");
      if (!csvText) {
        state.notice = `No Top 10 ${sideKey} symbols found @ ${cp.timeIst}`;
        render();
        return;
      }
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(csvText);
      } else {
        const ta = document.createElement("textarea");
        ta.value = csvText;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        ta.remove();
      }
      state.notice = `Copied ${unique.size} unique ${sideKey === "bullish" ? "Bullish" : "Bearish"} symbols @ ${cp.timeIst}`;
    } catch (err) {
      state.notice = err.message;
    }
    render();
  };

  root.querySelector("#rl-copy-bull10")?.addEventListener("click", () => copyTop10AcrossEngines("bullish"));
  root.querySelector("#rl-copy-bear10")?.addEventListener("click", () => copyTop10AcrossEngines("bearish"));

  root.querySelectorAll("[data-jump-idx]").forEach((btn) =>
    btn.addEventListener("click", async () => {
      stopPlayback();
      state.checkpointIdx = Number(btn.dataset.jumpIdx);
      await loadCurrentViewData();
      render();
    }),
  );

  const openStockPopup = async (sym, meta = null) => {
    const activeDate = state.activeTab === "gainers" ? (state.gainersDate || state.selectedDate) : state.selectedDate;
    if (!activeDate || !sym) return;
    try {
      state.notice = `Loading ${sym} chart...`;
      render();
      const summary = await apiJson(
        `/api/replay/summary?date=${encodeURIComponent(activeDate)}&symbol=${encodeURIComponent(sym)}`,
      );
      if (meta?.side) {
        summary.tableSide = meta.side === "BULL" ? "bullish" : meta.side === "BEAR" ? "bearish" : null;
      }
      if (meta?.allFourTs) {
        summary.allFourMarker = { time: meta.allFourTs, side: meta.side || summary.direction };
      }
      state.popupSummary = summary;
      state.notice = "";
    } catch (err) {
      state.notice = err.message;
    }
    render();
  };

  const buildPopupQueue = (btn, attr) => {
    const scope = btn.closest(".rl-card, .rl-table, section") || root;
    const buttons = [...scope.querySelectorAll(`[${attr}]`)];
    const queue = buttons.map((b) => {
      const raw = b.dataset.all4Ts;
      const allFourTs = raw ? Number(raw) : null;
      return {
        sym: attr === "data-conf-sym" ? b.dataset.confSym : b.dataset.sym,
        allFourTs: Number.isFinite(allFourTs) ? allFourTs : null,
        side: b.dataset.side || null,
      };
    });
    const idx = buttons.indexOf(btn);
    return { queue, idx };
  };

  const openSectorPopup = async (sector) => {
    if (!state.selectedDate || !sector) return;
    try {
      state.notice = `Loading ${sector} index chart...`;
      render();
      const summary = await apiJson(
        `/api/replay/sector-chart?date=${encodeURIComponent(state.selectedDate)}&sector=${encodeURIComponent(sector)}`,
      );
      state.popupSummary = summary;
      state.popupQueue = [{ sym: sector, sector, kind: "sector" }];
      state.popupIndex = 0;
      state.notice = "";
    } catch (err) {
      state.notice = err.message;
    }
    render();
  };

  root.querySelectorAll("[data-open-sector]").forEach((btn) =>
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const sec = btn.dataset.openSector;
      if (sec) openSectorPopup(sec);
    }),
  );

  // Open stock chart popup modal when clicking any symbol across all replay tabs
  root.querySelectorAll("[data-sym]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const { queue, idx } = buildPopupQueue(btn, "data-sym");
      state.popupQueue = queue;
      state.popupIndex = idx;
      const item = queue[idx] || { sym: btn.dataset.sym };
      openStockPopup(item.sym, item);
    }),
  );

  // Timeline controls
  const runConfluence = async (minEngines = state.confluenceMinEngines) => {
    if (!state.selectedDate) return;
    state.confluenceMinEngines = Number(minEngines) || 4;
    try {
      state.notice = `Scanning ${state.confluenceMinEngines}/4 Confluence (1m)...`;
      render();
      state.confluence4Data = await apiJson(
        `/api/replay/cross-engine-confluence?date=${encodeURIComponent(state.selectedDate)}&topN=10&step=1&minEngines=${state.confluenceMinEngines}&onlyHits=1`,
      );
      state.notice = "";
    } catch (err) {
      state.notice = err.message;
    }
    render();
  };
  root.querySelector("#rl-conf-level")?.addEventListener("change", (e) => {
    runConfluence(e.target.value);
  });
  root.querySelector("#rl-conf-level-card")?.addEventListener("change", (e) => {
    runConfluence(e.target.value);
  });
  root.querySelector("#rl-tl-conf4-btn")?.addEventListener("click", () => runConfluence());
  root.querySelector("#rl-daytop-engine")?.addEventListener("change", async (e) => {
    state.dayTopEngine = e.target.value || "all";
    await loadCurrentViewData();
    render();
  });
  const glSearchInput = root.querySelector("#rl-gl-stock-search");
  const glSearchResults = root.querySelector("#rl-gl-stock-results");
  if (glSearchInput && glSearchResults) {
    const activeGlDate = state.gainersDate || state.selectedDate || istDate(Date.now());
    const allGlStocks = () => {
      const d = state.gainersData;
      const bySym = new Map();
      for (const s of [...(d?.gainers || []), ...(d?.losers || [])]) {
        if (s?.symbol && !bySym.has(s.symbol)) bySym.set(s.symbol, s);
      }
      return [...bySym.values()];
    };
    glSearchInput.addEventListener("input", () => {
      const q = glSearchInput.value.trim().toLowerCase();
      if (!q) {
        glSearchResults.hidden = true;
        glSearchResults.innerHTML = "";
        return;
      }
      const matches = allGlStocks()
        .filter((s) => s.symbol.toLowerCase().includes(q) || (s.sector || "").toLowerCase().includes(q))
        .sort((a, b) => {
          const as = a.symbol.toLowerCase(), bs = b.symbol.toLowerCase();
          const ae = as === q ? 2 : as.startsWith(q) ? 1 : 0;
          const be = bs === q ? 2 : bs.startsWith(q) ? 1 : 0;
          return be - ae || as.localeCompare(bs);
        })
        .slice(0, 10);
      glSearchResults.innerHTML = matches.length
        ? matches
            .map((m, i) => {
              const chg = Number(m.change ?? 0);
              const cls = chg >= 0 ? "is-pos" : "is-neg";
              return `<button type="button" class="sr-stock-item${i === 0 ? " is-active" : ""}" data-rl-pick="${esc(m.symbol)}" data-rl-pick-sec="${esc(m.sector || "")}"><b>${esc(m.symbol)}</b><span>${esc(m.sector || "")}</span><em class="${cls}">${chg >= 0 ? "+" : ""}${chg.toFixed(2)}%</em></button>`;
            })
            .join("")
        : '<div class="sr-stock-empty">No stocks found</div>';
      glSearchResults.hidden = false;
    });
    glSearchInput.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        glSearchResults.hidden = true;
      } else if (e.key === "Enter" && !glSearchResults.hidden) {
        e.preventDefault();
        glSearchResults.querySelector("[data-rl-pick]")?.click();
      }
    });
    glSearchResults.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-rl-pick]");
      if (!btn) return;
      const sym = btn.dataset.rlPick;
      const sec = btn.dataset.rlPickSec || "";
      glSearchResults.hidden = true;
      glSearchInput.value = "";
      if (sym) {
        openStockChartModal({
          date: activeGlDate,
          queue: [{ sym, sector: sec }],
          index: 0,
        });
      }
    });
  }
  const filterMenu = root.querySelector(".rl-filter-menu");
  filterMenu?.addEventListener("toggle", () => {
    state.filterMenuOpen = filterMenu.open;
  });
  filterMenu?.querySelectorAll("[data-filter-preset]").forEach((btn) =>
    btn.addEventListener("click", async () => {
      const targetKey =
        state.activeTab === "board"
          ? "boardFilters"
          : state.activeTab === "gainers"
            ? "gainersFilters"
            : "dayTopFilters";
      const preset = btn.dataset.filterPreset;
      const prevTf = Number(state[targetKey]?.smcObTf || 10);
      if (preset === "all4") {
        state[targetKey] = { ...state[targetKey], pdhl: true, pdhlPending: false, ob: true, orb: true, ema: true, emaAlign: "yes" };
      } else {
        state[targetKey] = { ...state[targetKey], pdhl: false, pdhlPending: false, ob: false, smcObTf: 10, obClearance: false, obMax1Pct: false, obEmaTouch: false, multiLevel: false, turnover: false, orb: false, ema: false, sector: "all", search: "" };
        setChartPrefs({ obClearance: false, obMax1Pct: false, obEmaTouch: false });
      }
      state.filterMenuOpen = true;
      if (preset !== "all4" && prevTf !== 10) {
        await loadCurrentViewData();
      }
      render();
    }),
  );
  filterMenu?.querySelectorAll("[data-uf-key]").forEach((el) =>
    el.addEventListener("change", async () => {
      const target = activeFilters();
      const key = el.dataset.ufKey;
      target[key] =
        el.type === "checkbox"
          ? Boolean(el.checked)
          : key === "smcObTf"
            ? Math.max(1, Math.min(60, Number(el.value) || 10))
            : el.value;
      if (key === "obClearance" || key === "obMax1Pct" || key === "obEmaTouch") {
        setChartPrefs({
          obClearance: Boolean(target.obClearance),
          obMax1Pct: Boolean(target.obMax1Pct),
          obEmaTouch: Boolean(target.obEmaTouch),
        });
      }
      state.filterMenuOpen = true;
      if (key === "smcObTf") {
        await loadCurrentViewData();
      }
      render();
    }),
  );
  filterMenu?.querySelector("[data-uf-search]")?.addEventListener("input", (e) => {
    activeFilters().search = e.target.value || "";
    state.filterMenuOpen = true;
    render();
    const nextInput = root.querySelector("[data-uf-search]");
    if (nextInput) {
      nextInput.focus();
      nextInput.setSelectionRange(nextInput.value.length, nextInput.value.length);
    }
  });
  filterMenu?.querySelectorAll("[data-uf-sort]").forEach((sel) =>
    sel.addEventListener("change", () => {
      const k = sel.dataset.ufSort;
      state[k] = sel.value;
      state.colSorts = {};
      if (k === "dayTopSort") {
        state.dayTopSortBull = sel.value;
        state.dayTopSortBear = sel.value;
      } else if (k === "gainersSort") {
        state.gainersSortBull = sel.value;
        state.gainersSortBear = sel.value;
      }
      state.filterMenuOpen = true;
      render();
    }),
  );
  root.querySelectorAll("[data-rl-col-sort]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const [tblId, colKey] = btn.dataset.rlColSort.split("|");
      if (!state.colSorts[tblId]) {
        state.colSorts[tblId] = { sortKey: null, sortDir: "desc" };
      }
      toggleColumnSort(state.colSorts[tblId], colKey);
      render();
    }),
  );
  root.querySelectorAll("[data-col-sort]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const [sortKey, targetMode, fallbackMode] = btn.dataset.colSort.split(":");
      state[sortKey] =
        targetMode === fallbackMode
          ? targetMode
          : state[sortKey] === targetMode
            ? fallbackMode
            : targetMode;
      render();
    }),
  );
  root.querySelectorAll("[data-daytop-n]").forEach((btn) =>
    btn.addEventListener("click", async () => {
      state.dayTopN = Number(btn.dataset.daytopN) || 5;
      await loadCurrentViewData();
      render();
    }),
  );
  root.querySelectorAll("[data-copy-table]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const kind = btn.dataset.copyTable;
      let syms = [];
      if (kind === "board-BULL") {
        syms = applyUniversalFilterRows(state.boardData?.bullish || [], state.boardFilters, {
          getSector: (r) => r.sector || state.sectorBySymbol?.[r.symbol] || "",
        }).map((r) => r.symbol);
      } else if (kind === "board-BEAR") {
        syms = applyUniversalFilterRows(state.boardData?.bearish || [], state.boardFilters, {
          getSector: (r) => r.sector || state.sectorBySymbol?.[r.symbol] || "",
        }).map((r) => r.symbol);
      }
      else if (kind.startsWith("daytop-")) {
        const m = kind.match(/^daytop-(.+)-(BULL|BEAR)$/);
        if (m) {
          const [, engId, side] = m;
          const sideKey = side === "BULL" ? "bullish" : "bearish";
          const raw =
            engId === "all"
              ? mergeDayTopRows(state.dayTopData?.byEngine, ENGINES, sideKey)
              : state.dayTopData?.byEngine?.[engId]?.[sideKey] || [];
          const sideSort = side === "BULL" ? state.dayTopSortBull : state.dayTopSortBear;
          syms = applyUniversalFilters(raw, sideSort || state.dayTopSort || "all4", side === "BULL" ? 1 : -1).map((r) => r.symbol);
        }
      } else if (kind === "gainers-BULL") {
        syms = applyUniversalFilters(state.gainersData?.gainers || [], state.gainersSortBull || state.gainersSort || "change", 1).map((r) => r.symbol);
      } else if (kind === "gainers-BEAR") {
        syms = applyUniversalFilters(state.gainersData?.losers || [], state.gainersSortBear || state.gainersSort || "change", -1).map((r) => r.symbol);
      } else if (kind === "summary-entries") syms = state.summaryData?.symbol ? [state.summaryData.symbol] : [];
      else if (kind === "timeline") syms = state.timelineSymbol ? [state.timelineSymbol] : [];
      else if (kind === "bt-surge") syms = (state.backtestData?.rapidMovers || []).map((m) => m.symbol);
      const unique = [...new Set(syms.filter(Boolean))];
      if (!unique.length) {
        state.notice = "No symbols to copy.";
        render();
        return;
      }
      navigator.clipboard?.writeText(unique.join(",")).catch(() => {});
      state.notice = `Copied ${unique.length} symbols: ${unique.join(",")}`;
      render();
    }),
  );
  root.querySelector("#rl-conf-f-pdhl")?.addEventListener("change", (e) => {
    state.confluenceFilterPdhl = Boolean(e.target.checked);
    render();
  });
  root.querySelector("#rl-conf-f-orb")?.addEventListener("change", (e) => {
    state.confluenceFilterOrb = Boolean(e.target.checked);
    render();
  });
  root.querySelector("#rl-conf-f-pending")?.addEventListener("change", (e) => {
    state.confluenceFilterPending = Boolean(e.target.checked);
    render();
  });
  root.querySelector("#rl-tl-conf4-close")?.addEventListener("click", () => {
    state.confluence4Data = null;
    render();
  });
  root.querySelectorAll("[data-conf4-copy]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const side = btn.dataset.conf4Copy;
      const intervals = state.confluence4Data?.intervals || [];
      const syms = [
        ...new Set(
          intervals.flatMap((iv) => filterConfluenceList(iv[side] || []).map((st) => st.symbol)),
        ),
      ];
      if (!syms.length) {
        state.notice = `No ${side} 4/4 symbols to copy.`;
        render();
        return;
      }
      navigator.clipboard?.writeText(syms.join(",")).catch(() => {});
      state.notice = `Copied ${syms.length} ${side} 4/4 symbols: ${syms.join(",")}`;
      render();
    }),
  );

  // Timeline controls (typeahead stock search)
  const tlInput = root.querySelector("#rl-tl-symbol");
  const tlSuggest = root.querySelector("#rl-tl-suggest");
  if (tlInput && tlSuggest) {
    const selectSymbol = async (sym) => {
      state.timelineSymbol = sym;
      state.summaryData = null;
      tlInput.value = sym;
      tlSuggest.hidden = true;
      await loadCurrentViewData();
      render();
    };
    const showSuggestions = (query) => {
      const q = String(query || "").trim().toUpperCase();
      const matches = (q
        ? state.symbols.filter((s) => s.includes(q))
        : state.symbols
      ).slice(0, 25);
      if (!matches.length) {
        tlSuggest.hidden = true;
        return;
      }
      tlSuggest.innerHTML = matches
        .map(
          (s) =>
            `<button type="button" class="rl-suggest-item ${s === state.timelineSymbol ? "active" : ""}" data-pick-sym="${s}">${s}</button>`,
        )
        .join("");
      tlSuggest.hidden = false;
      tlSuggest.querySelectorAll("[data-pick-sym]").forEach((btn) =>
        btn.addEventListener("mousedown", (ev) => {
          ev.preventDefault();
          selectSymbol(btn.dataset.pickSym);
        }),
      );
    };
    tlInput.addEventListener("focus", () => {
      tlInput.select();
      showSuggestions(tlInput.value);
    });
    tlInput.addEventListener("input", (e) => {
      showSuggestions(e.target.value);
    });
    tlInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        const q = tlInput.value.trim().toUpperCase();
        const exact = state.symbols.find((s) => s === q) || state.symbols.find((s) => s.startsWith(q));
        if (exact) selectSymbol(exact);
      } else if (e.key === "Escape") {
        tlSuggest.hidden = true;
      }
    });
    tlInput.addEventListener("blur", () => {
      setTimeout(() => {
        tlSuggest.hidden = true;
      }, 120);
    });
  }
  async function loadSummaryData() {
    if (!state.selectedDate || !state.timelineSymbol) return;
    try {
      state.notice = `Generating summary for ${state.timelineSymbol}...`;
      render();
      state.summaryData = await apiJson(
        `/api/replay/summary?date=${encodeURIComponent(state.selectedDate)}&symbol=${encodeURIComponent(state.timelineSymbol)}&topN=${state.summaryTopN}`,
      );
      state.notice = "";
    } catch (err) {
      state.notice = err.message;
    }
    render();
  }
  root.querySelector("#rl-tl-summary-btn")?.addEventListener("click", loadSummaryData);
  root.querySelectorAll("[data-summary-topn]").forEach((btn) =>
    btn.addEventListener("click", () => {
      state.summaryTopN = Number(btn.dataset.summaryTopn) || 5;
      loadSummaryData();
    }),
  );

  // Render stock chart inside summary card if present (exact OrderBlock chart behavior)
  const sumChartEl = root.querySelector("#rl-summary-chart");
  if (sumChartEl && state.summaryData?.available && state.summaryData.bars?.length) {
    const sum = state.summaryData;
    const tipEl = root.querySelector("#rl-summary-tooltip");
    const chart = createStockChart(sumChartEl, {
      onHover: (b) => {
        if (!tipEl) return;
        tipEl.textContent = formatHoverOhlc(b);
      },
    });
    const chartStock = {
      ...(sum.orderblockStock || {
        symbol: sum.symbol,
        sessionDate: sum.date,
        bars: sum.bars,
        zones: [],
        ladder: [],
        previousClose: sum.previousClose || sum.overview?.firstPrice || sum.bars[0].open,
        direction: sum.direction || (sum.overview?.eodPctFromFirst >= 0 ? "bullish" : "bearish"),
        historyState: "full",
      }),
      direction: sum.tableSide || sum.direction || (sum.overview?.eodPctFromFirst >= 0 ? "bullish" : "bearish"),
      pdh: sum.pdh ?? null,
      pdl: sum.pdl ?? null,
      dailyEma: sum.dailyEma ?? null,
      confluenceMarkers: sum.confluence4Events || [],
      allFourMarker: sum.allFourMarker || null,
    };
    const prefs = getChartPrefs();
    const af = activeFilters();
    const isNiftyPop = normalizeChartTitleSymbol(sum.symbol) === "NIFTY 50";
    chart.update(chartStock, {
      timeframe: isNiftyPop ? (state.popupNiftyTf || 5) : prefs.tf,
      showVWAP: true,
      showZones: prefs.showOB,
      obMode: prefs.obMode,
      filterObBySide: prefs.filterObBySide,
      obClearance: af?.obClearance ?? prefs.obClearance,
      obMax1Pct: af?.obMax1Pct ?? prefs.obMax1Pct,
      obEmaTouch: af?.obEmaTouch ?? prefs.obEmaTouch,
      showLevels: prefs.showSR,
      showOrb: prefs.showORB,
      showPivots: prefs.showPivots,
      showEma: prefs.showEma,
      showObScore: prefs.showObScore,
      showRulesTable: true,
      showVolume: prefs.showVolume && chartStock.bars.some((b) => b.volume > 0),
      volMode: prefs.volMode,
    });
    if (state.popupSideTarget && state.popupSideSummary?.available && state.popupSideSummary.bars?.length) {
      mountSideIndexChart(
        root.querySelector("#rl-popup-nifty-chart"),
        state.popupSideSummary,
        root.querySelector("#rl-popup-nifty-tip"),
        prefs,
        state.popupSideTarget,
      );
    }
  }

  // Render popup chart modal if open
  const popChartEl = root.querySelector("#rl-popup-chart");
  if (popChartEl && state.popupSummary?.available && state.popupSummary.bars?.length) {
    const sum = state.popupSummary;
    const isSecPop = state.popupQueue?.[state.popupIndex]?.kind === "sector" || sum.symbol === "NIFTY 50";
    const tipEl = root.querySelector("#rl-popup-tooltip");
    const chart = createStockChart(popChartEl, {
      onHover: (b) => {
        if (!tipEl) return;
        tipEl.textContent = formatHoverOhlc(b);
      },
    });
    const chartStock = {
      ...(sum.orderblockStock || {
        symbol: sum.symbol,
        sessionDate: sum.date,
        bars: sum.bars,
        zones: [],
        ladder: [],
        previousClose: sum.previousClose || sum.overview?.firstPrice || sum.bars[0].open,
        direction: sum.direction || (sum.overview?.eodPctFromFirst >= 0 ? "bullish" : "bearish"),
        historyState: "full",
      }),
      direction: sum.tableSide || sum.direction || (sum.overview?.eodPctFromFirst >= 0 ? "bullish" : "bearish"),
      pdh: sum.pdh ?? null,
      pdl: sum.pdl ?? null,
      dailyEma: sum.dailyEma ?? null,
      confluenceMarkers: sum.confluence4Events || [],
      allFourMarker: sum.allFourMarker || null,
    };
    const prefs = getChartPrefs();
    const af = activeFilters();
    const isNiftyPop = normalizeChartTitleSymbol(sum.symbol) === "NIFTY 50";
    chart.update(chartStock, {
      timeframe: isNiftyPop ? (state.popupNiftyTf || 5) : prefs.tf,
      showVWAP: true,
      showZones: prefs.showOB,
      obMode: prefs.obMode,
      filterObBySide: prefs.filterObBySide,
      obClearance: af?.obClearance ?? prefs.obClearance,
      obMax1Pct: af?.obMax1Pct ?? prefs.obMax1Pct,
      obEmaTouch: af?.obEmaTouch ?? prefs.obEmaTouch,
      showLevels: prefs.showSR,
      showOrb: prefs.showORB,
      showPivots: prefs.showPivots,
      showEma: prefs.showEma,
      showObScore: prefs.showObScore,
      showRulesTable: !isSecPop,
      showVolume: prefs.showVolume && chartStock.bars.some((b) => b.volume > 0),
      volMode: prefs.volMode,
    });
    if (state.popupSideTarget && state.popupSideSummary?.available && state.popupSideSummary.bars?.length) {
      mountSideIndexChart(
        root.querySelector("#rl-popup-nifty-chart"),
        state.popupSideSummary,
        root.querySelector("#rl-popup-nifty-tip"),
        prefs,
        state.popupSideTarget,
        { tfOverride: state.popupSideTf ?? (state.popupSideTarget === "NIFTY 50" ? 5 : prefs.tf) },
      );
    }
  }

  root.querySelectorAll("[data-sum-tf]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const nextTf = Number(btn.dataset.sumTf) || 10;
      if (state.popupSummary && normalizeChartTitleSymbol(state.popupSummary.symbol) === "NIFTY 50") {
        state.popupNiftyTf = nextTf;
      } else {
        setChartPrefs({ tf: nextTf });
      }
      render();
    }),
  );
  root.querySelector("#rl-popup-side-tf")?.addEventListener("change", (e) => {
    state.popupSideTf = Number(e.target.value) || 5;
    render();
  });
  root.querySelectorAll(".rl-ind-menu").forEach((menu) => {
    menu.addEventListener("toggle", () => {
      state.indMenuOpen = menu.open;
    });
    bindIndicatorMenu(menu, () => {
      state.indMenuOpen = true;
      render();
    });
  });
  const togglePopupSide = async (targetName) => {
    if (!targetName) return;
    state.popupSideTarget = state.popupSideTarget === targetName ? null : targetName;
    const d = state.popupSummary?.date || state.gainersDate || state.selectedDate;
    if (
      state.popupSideTarget &&
      d &&
      (state.popupSideSummary?.date !== d || state.popupSideSummary?.requestedSector !== state.popupSideTarget)
    ) {
      state.popupSideLoading = true;
      render();
      try {
        const fetched = await fetchIndexSummary(d, state.popupSideTarget);
        state.popupSideSummary = fetched ? { ...fetched, requestedSector: state.popupSideTarget } : null;
      } catch (err) {
        state.popupSideSummary = { available: false, requestedSector: state.popupSideTarget, error: err.message || `${state.popupSideTarget} unavailable` };
      } finally {
        state.popupSideLoading = false;
      }
    }
    render();
  };
  root.querySelector("#rl-popup-bookmark")?.addEventListener("click", () => {
    const sym = state.popupSummary?.symbol;
    const d = state.popupSummary?.date || state.gainersDate || state.selectedDate || "";
    const sec = state.sectorBySymbol?.[sym] || state.popupSummary?.sector || "";
    if (sym && d) {
      openBookmarkDialog({ symbol: sym, date: d, sector: sec, onSaved: () => render() });
    }
  });
  root.querySelector("#rl-popup-detail")?.addEventListener("click", () => {
    const sym = state.popupSummary?.symbol;
    state.popupSummary = null;
    state.popupSideTarget = null;
    state.popupSideSummary = null;
    state.popupQueue = [];
    state.popupIndex = -1;
    render();
    if (sym) window.OrderbookApp?.actions?.openStock?.(sym, { detailed: true });
  });
  root.querySelector("#rl-popup-nifty")?.addEventListener("click", () => togglePopupSide("NIFTY 50"));
  root.querySelector("#rl-popup-sector-badge")?.addEventListener("click", (e) => {
    const popItem = state.popupQueue[state.popupIndex] || {};
    if (popItem.kind === "sector") return;
    const secName =
      e.target?.closest?.("[data-sector-name]")?.dataset?.sectorName ||
      state.sectorBySymbol?.[state.popupSummary?.symbol] ||
      state.popupSummary?.sector ||
      "";
    if (secName) togglePopupSide(secName);
  });
  root.querySelector("#rl-popup-close")?.addEventListener("click", () => {
    state.popupSummary = null;
    state.popupSideTarget = null;
    state.popupSideSummary = null;
    state.popupQueue = [];
    state.popupIndex = -1;
    render();
  });
  root.querySelector("#rl-popup-prev")?.addEventListener("click", () => {
    if (state.popupIndex <= 0) return;
    state.popupIndex -= 1;
    const item = state.popupQueue[state.popupIndex];
    if (item) openStockPopup(item.sym, item);
  });
  root.querySelector("#rl-popup-next")?.addEventListener("click", () => {
    if (state.popupIndex >= state.popupQueue.length - 1) return;
    state.popupIndex += 1;
    const item = state.popupQueue[state.popupIndex];
    if (item) openStockPopup(item.sym, item);
  });
  if (!window.__rlPopupKeyBound) {
    window.__rlPopupKeyBound = true;
    window.addEventListener("keydown", (e) => {
      if (!state.popupSummary) return;
      const tag = e.target?.tagName;
      if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        document.getElementById("rl-popup-prev")?.click();
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        document.getElementById("rl-popup-next")?.click();
      } else if (e.key === "Escape") {
        e.preventDefault();
        document.getElementById("rl-popup-close")?.click();
      }
    });
  }
  root.querySelector("#rl-chart-modal-backdrop")?.addEventListener("click", (e) => {
    if (e.target.id === "rl-chart-modal-backdrop") {
      state.popupSummary = null;
      state.popupQueue = [];
      state.popupIndex = -1;
      render();
    }
  });
  root.querySelectorAll("[data-conf-sym]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const { queue, idx } = buildPopupQueue(btn, "data-conf-sym");
      state.popupQueue = queue;
      state.popupIndex = idx;
      const item = queue[idx] || { sym: btn.dataset.confSym };
      openStockPopup(item.sym, item);
    }),
  );
  root.querySelectorAll("[data-tl-engine]").forEach((btn) =>
    btn.addEventListener("click", async () => {
      const eng = btn.dataset.tlEngine;
      if (state.timelineEngines.includes(eng)) {
        if (state.timelineEngines.length > 1) {
          state.timelineEngines = state.timelineEngines.filter((x) => x !== eng);
        }
      } else {
        state.timelineEngines = [...state.timelineEngines, eng];
      }
      await loadCurrentViewData();
      render();
    }),
  );
  root.querySelectorAll("[data-tl-param]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const [eng, key] = btn.dataset.tlParam.split(":");
      const set = state.timelineParams[eng] || new Set();
      if (set.has(key)) set.delete(key);
      else set.add(key);
      state.timelineParams[eng] = set;
      render();
    }),
  );
  root.querySelector("#rl-tl-export")?.addEventListener("click", () => {
    const rows = state.timelineData?.timeline || [];
    if (!rows.length) return;
    const headers = ["Time", "Price", "ChangePct"];
    for (const e of state.timelineEngines) {
      headers.push(`${e}_rank`, `${e}_score`);
      for (const d of state.metricsCatalog[e] || []) {
        if (state.timelineParams[e]?.has(d.key)) headers.push(`${e}_${d.key}`);
      }
    }
    const lines = [headers.join(",")];
    for (const r of rows) {
      const vals = [r.timeIst, r.price ?? "", r.changePct ?? ""];
      for (const e of state.timelineEngines) {
        const info = r.engines?.[e];
        vals.push(info?.rank ?? "", info?.score ?? "");
        for (const d of state.metricsCatalog[e] || []) {
          if (state.timelineParams[e]?.has(d.key)) vals.push(info?.m?.[d.key] ?? "");
        }
      }
      lines.push(vals.join(","));
    }
    const blob = new Blob([lines.join("\n")], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${state.timelineSymbol}-${state.selectedDate}.csv`;
    a.click();
  });

  // Backtest controls
  root.querySelector("#rl-bt-side")?.addEventListener("change", (e) => {
    state.backtestSide = e.target.value;
  });
  root.querySelector("#rl-bt-conf")?.addEventListener("change", (e) => {
    state.backtestConfluence = Number(e.target.value);
  });
  root.querySelector("#rl-bt-jump")?.addEventListener("change", (e) => {
    state.backtestMinJump = Number(e.target.value);
  });
  root.querySelector("#rl-bt-surgerank")?.addEventListener("change", (e) => {
    state.backtestSurgeMaxRank = Number(e.target.value);
  });
  root.querySelector("#rl-bt-run")?.addEventListener("click", runBacktest);
  root.querySelectorAll("[data-bt-sub]").forEach((btn) =>
    btn.addEventListener("click", () => {
      state.backtestSubTab = btn.dataset.btSub;
      render();
    }),
  );
}

let statusTimer = null;

function updateRecPill(statusData) {
  if (!statusData) return;
  state.status = statusData;
  const pill = document.getElementById("rl-rec-pill");
  const textEl = document.getElementById("rl-rec-text");
  const storageEl = document.getElementById("rl-storage-badge");
  if (!pill || !textEl) return;

  const cfg = statusData.config || state.config || { autoRecord: true };
  const isRecLive = Boolean(statusData.isRecordingActive);
  const recTitle = formatRecTitle(statusData, cfg);

  pill.classList.toggle("live", isRecLive);
  textEl.textContent = recTitle;
  if (storageEl && statusData.storage?.mb != null) {
    storageEl.textContent = `${statusData.storage.mb} MB`;
  }
}

function startStatusPolling() {
  if (statusTimer) return;
  statusTimer = setInterval(async () => {
    if (document.hidden || location.hash !== "#replay") return;
    try {
      const statusRes = await apiJson("/api/replay/status");
      updateRecPill(statusRes);
    } catch {
      // Ignore transient poll errors
    }
  }, 15000);
}

export async function initReplayLab() {
  startStatusPolling();
  if (state.initialized) {
    render();
    return;
  }
  state.initialized = true;
  try {
    await refreshMetadata();
    if (state.selectedDate) {
      await loadSession(state.selectedDate);
    }
  } catch (err) {
    state.notice = err.message;
  }
  render();
}

window.addEventListener("hashchange", () => {
  if (location.hash === "#replay") initReplayLab();
});

document.addEventListener("DOMContentLoaded", () => {
  document.querySelector('[data-view="replay"]')?.addEventListener("click", () => {
    setTimeout(initReplayLab, 20);
  });
  if (location.hash === "#replay") initReplayLab();
});
