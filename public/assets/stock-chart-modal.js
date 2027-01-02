import { createStockChart } from "./chart-loader.js";
import { getChartPrefs, setChartPrefs, renderIndicatorMenuHtml, bindIndicatorMenu, formatHoverOhlcHtml } from "./chart-prefs.js";
import { renderSectorRankBadgeHtml } from "./universal-table-filter.js";
import { renderBookmarkBtnHtml, openBookmarkDialog } from "./bookmarks.js";

const indexSummaryCache = new Map();

export async function fetchIndexSummary(date, sector = "NIFTY 50") {
  const sec = String(sector || "NIFTY 50").trim();
  if (!date || !sec) return null;
  const cacheKey = `${date}|${sec}`;
  if (indexSummaryCache.has(cacheKey)) {
    return indexSummaryCache.get(cacheKey);
  }
  const res = await fetch(
    `/api/replay/sector-chart?date=${encodeURIComponent(date)}&sector=${encodeURIComponent(sec)}`,
  );
  const sum = await res.json();
  if (!res.ok) throw new Error(sum.error || `HTTP ${res.status}`);
  if (sum?.available && sum.bars?.length && date !== new Date(Date.now() + 19800000).toISOString().slice(0, 10)) {
    indexSummaryCache.set(cacheKey, sum);
  }
  return sum;
}

export { fetchIndexSummary as fetchNiftySummary };

export function normalizeChartTitleSymbol(sym) {
  const s = String(sym || "").trim();
  return /^(NIFTY(\s*50)?|\^NSEI)$/i.test(s) ? "NIFTY 50" : s;
}

export function mergeLiveBarIntoBars(bars, bar) {
  if (!bar || !Number.isFinite(bar.time) || !Number.isFinite(bar.close)) {
    return { bars: bars || [], changed: false, hasGap: false };
  }
  const list = Array.isArray(bars) ? bars : [];
  if (!list.length) {
    return { bars: [{ ...bar }], changed: true, hasGap: false };
  }
  const last = list[list.length - 1];
  if (last.time === bar.time) {
    const nextBar = {
      ...last,
      time: bar.time,
      open: last.open,
      high: Math.max(last.high, bar.high ?? bar.close),
      low: Math.min(last.low, bar.low ?? bar.close),
      close: bar.close,
      volume: Math.max(last.volume || 0, bar.volume || 0),
    };
    const next = list.slice();
    next[next.length - 1] = nextBar;
    return { bars: next, changed: true, hasGap: false };
  }
  if (bar.time > last.time) {
    const hasGap = bar.time - last.time > 60000;
    return { bars: [...list, { ...bar }], changed: true, hasGap };
  }
  return { bars: list, changed: false, hasGap: false };
}

export function isTickForChartSymbol(update, targetSym) {
  if (!update || !targetSym) return false;
  const uSym = normalizeChartTitleSymbol(update.symbol).toUpperCase();
  const tSym = normalizeChartTitleSymbol(targetSym).toUpperCase();
  return uSym === tSym;
}

export function mountSideIndexChart(containerEl, sum, tipEl, prefs = getChartPrefs(), label = "NIFTY 50", { tfOverride = null } = {}) {
  if (!containerEl || !sum?.available || !sum.bars?.length) return null;
  const chart = createStockChart(containerEl, {
    onHover: (b) => {
      if (!tipEl) return;
      tipEl.innerHTML = b ? formatHoverOhlcHtml(b) : `Hover ${label}`;
    },
  });
  const chartStock = {
    symbol: sum.symbol || label,
    sessionDate: sum.date,
    bars: sum.bars,
    zones: [],
    ladder: [],
    previousClose: sum.previousClose || sum.overview?.firstPrice || sum.bars[0].open,
    direction: sum.direction || (sum.overview?.eodPctFromFirst >= 0 ? "bullish" : "bearish"),
    historyState: "full",
    pdh: sum.pdh ?? null,
    pdl: sum.pdl ?? null,
    dailyEma: sum.dailyEma ?? null,
  };
  const isNifty = /^(NIFTY(\s*50)?|\^NSEI)$/i.test(String(chartStock.symbol || label));
  const chartOpts = {
    timeframe: tfOverride ?? (isNifty ? 5 : prefs.tf),
    showVWAP: prefs.showVWAP !== false,
    niftyShowVWAP: !!prefs.niftyShowVWAP,
    showZones: false,
    showLevels: prefs.showSR,
    showOrb: prefs.showORB,
    showPivots: prefs.showPivots,
    showCisd: prefs.showCisd,
    showEma: prefs.showEma,
    showRange: prefs.showRange !== false,
    niftyShowEma: !!prefs.niftyShowEma,
    showObScore: false,
    showRulesTable: false,
    showVolume: prefs.showVolume && chartStock.bars.some((b) => b.volume > 0),
    volMode: prefs.volMode,
    isSideChart: true,
  };
  chart.update(chartStock, chartOpts);
  chart.__liveOpts = chartOpts;
  chart.__liveStockBase = chartStock;
  return chart;
}

export { mountSideIndexChart as mountNiftySideChart };

const modalState = {
  date: "",
  queue: [],
  index: -1,
  summary: null,
  sideTarget: null,
  sideSummary: null,
  sideLoading: false,
  sideTf: null,
  niftyTf: 5,
  indMenuOpen: false,
  chart: null,
  sideChart: null,
  chartStock: null,
  chartOpts: null,
  backdrop: null,
  keyBound: false,
  gapHealCooldown: new Map(),
};

function ensureReplayCss() {
  if (document.querySelector('link[href*="/assets/replay-lab.css"]')) return;
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = "/assets/replay-lab.css";
  document.head.appendChild(link);
}

function closeModal() {
  modalState.chart?.remove();
  modalState.chart = null;
  modalState.sideChart?.remove();
  modalState.sideChart = null;
  modalState.backdrop?.remove();
  modalState.backdrop = null;
  modalState.summary = null;
  modalState.sideTarget = null;
  modalState.sideSummary = null;
  modalState.queue = [];
  modalState.index = -1;
}

function bindGlobalKeys() {
  if (modalState.keyBound) return;
  modalState.keyBound = true;
  window.addEventListener("keydown", (e) => {
    if (!modalState.backdrop) return;
    const tag = e.target?.tagName;
    if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      stepQueue(-1);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      stepQueue(1);
    } else if (e.key === "Escape") {
      e.preventDefault();
      closeModal();
    }
  });
  window.addEventListener("orderbook-live-tick", (e) => {
    if (!modalState.backdrop || !modalState.summary?.available) return;
    const updates = e.detail?.updates;
    if (!Array.isArray(updates) || !updates.length) return;
    const todayIst = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
    if (modalState.date && modalState.date !== todayIst) return;

    const mainSym = modalState.summary.symbol;
    for (const u of updates) {
      if (u.bar?.sessionDate && u.bar.sessionDate !== todayIst) continue;
      if (modalState.chart && modalState.chartStock && modalState.chartOpts && isTickForChartSymbol(u, mainSym)) {
        const res = mergeLiveBarIntoBars(modalState.summary.bars, u.bar);
        if (res.changed) {
          modalState.summary.bars = res.bars;
          if (modalState.summary.orderblockStock) modalState.summary.orderblockStock.bars = res.bars;
          modalState.chartStock = { ...modalState.chartStock, bars: res.bars, lastCandleAt: res.bars.at(-1)?.time };
          modalState.chart.update(modalState.chartStock, modalState.chartOpts);
          if (res.hasGap) {
            const lastHeal = modalState.gapHealCooldown.get(mainSym) || 0;
            if (Date.now() - lastHeal > 15000) {
              modalState.gapHealCooldown.set(mainSym, Date.now());
              const item = modalState.queue[modalState.index];
              const healUrl = item?.kind === "sector"
                ? `/api/replay/sector-chart?date=${encodeURIComponent(modalState.date)}&sector=${encodeURIComponent(item.sector || item.sym)}`
                : `/api/replay/summary?date=${encodeURIComponent(modalState.date)}&symbol=${encodeURIComponent(mainSym)}`;
              fetch(healUrl).then((r) => r.json()).then((fresh) => {
                if (fresh?.available && fresh.bars?.length && modalState.backdrop && modalState.summary?.symbol === mainSym) {
                  modalState.summary.bars = fresh.bars;
                  if (modalState.summary.orderblockStock) modalState.summary.orderblockStock.bars = fresh.bars;
                  modalState.chartStock = { ...modalState.chartStock, bars: fresh.bars, lastCandleAt: fresh.bars.at(-1)?.time };
                  modalState.chart?.update(modalState.chartStock, modalState.chartOpts);
                }
              }).catch(() => {});
            }
          }
        }
      }
      if (modalState.sideChart && modalState.sideSummary?.available && isTickForChartSymbol(u, modalState.sideTarget)) {
        const res = mergeLiveBarIntoBars(modalState.sideSummary.bars, u.bar);
        if (res.changed && modalState.sideChart.__liveStockBase && modalState.sideChart.__liveOpts) {
          modalState.sideSummary.bars = res.bars;
          modalState.sideChart.__liveStockBase = { ...modalState.sideChart.__liveStockBase, bars: res.bars, lastCandleAt: res.bars.at(-1)?.time };
          modalState.sideChart.update(modalState.sideChart.__liveStockBase, modalState.sideChart.__liveOpts);
        }
      }
    }
  });
}

function stepQueue(delta) {
  const next = modalState.index + delta;
  if (next < 0 || next >= modalState.queue.length) return;
  modalState.index = next;
  const item = modalState.queue[next];
  if (item) loadAndRender(item);
}

function renderModal() {
  ensureReplayCss();
  bindGlobalKeys();

  if (!modalState.backdrop) {
    modalState.backdrop = document.createElement("div");
    modalState.backdrop.id = "rl-home-chart-modal-backdrop";
    modalState.backdrop.className = "rl-modal-backdrop";
    document.body.appendChild(modalState.backdrop);
  }

  const sum = modalState.summary;
  const item = modalState.queue[modalState.index] || {};
  const prefs = getChartPrefs();
  const rawSym = sum?.symbol || item.sym || "—";
  const titleSym = normalizeChartTitleSymbol(rawSym);
  const isNiftyMain = titleSym === "NIFTY 50";
  const activeTf = isNiftyMain ? (modalState.niftyTf || 5) : prefs.tf;
  const isSectorItem = item.kind === "sector";
  const badgeDate = sum?.date || modalState.date || "";
  const badgeSector = isSectorItem ? (item.sector || titleSym) : (sum?.sector || "");
  const badgeSym = isSectorItem ? "" : titleSym;
  const sectorBadgeHtml = isNiftyMain
    ? ""
    : renderSectorRankBadgeHtml({
        symbol: badgeSym,
        sector: badgeSector,
        date: badgeDate,
        onReady: () => {
          const el = document.getElementById("rl-home-sector-badge");
          if (el && modalState.backdrop) {
            const curItem = modalState.queue[modalState.index] || {};
            const curSum = modalState.summary;
            const curIsSector = curItem.kind === "sector";
            const curSym = normalizeChartTitleSymbol(curSum?.symbol || curItem.sym || "");
            if (curSym === "NIFTY 50") {
              el.innerHTML = "";
              return;
            }
            el.innerHTML = renderSectorRankBadgeHtml({
              symbol: curIsSector ? "" : curSym,
              sector: curIsSector ? (curItem.sector || curSym) : (curSum?.sector || ""),
              date: curSum?.date || modalState.date || "",
            });
          }
        },
      });

  modalState.chart?.remove();
  modalState.chart = null;
  modalState.sideChart?.remove();
  modalState.sideChart = null;

  const sideTarget = titleSym === "NIFTY 50" ? null : modalState.sideTarget;
  const isSplit = Boolean(sideTarget);
  const isNiftySide = sideTarget === "NIFTY 50";
  const sSum = modalState.sideSummary;
  const mainEmptyHtml =
    sum && (!sum.available || !sum.bars?.length)
      ? `<div class="rl-empty">${sum.error || "Chart data unavailable for this date."}</div>`
      : sum?.bars?.length
        ? ""
        : '<div class="rl-empty">Loading chart…</div>';

  modalState.backdrop.innerHTML = `
    <div class="rl-modal${isSplit ? " is-split" : ""}">
      <div class="rl-card-head">
        <div class="rl-group">
          ${
            modalState.queue.length > 1
              ? `<button type="button" id="rl-home-prev" class="rl-btn" ${modalState.index <= 0 ? "disabled" : ""} title="Previous stock">‹</button>
                 <span class="rl-muted" style="font-size:11px">${modalState.index + 1}/${modalState.queue.length}</span>
                 <button type="button" id="rl-home-next" class="rl-btn" ${modalState.index >= modalState.queue.length - 1 ? "disabled" : ""} title="Next stock">›</button>`
              : ""
          }
          <span><b>${titleSym}</b></span>
          ${sectorBadgeHtml ? `<span id="rl-home-sector-badge" class="${!isSectorItem && sideTarget && !isNiftySide ? "is-side-active" : ""}">${sectorBadgeHtml}</span>` : ""}
          ${[1, 5, 10, 15, 30, "1D"]
            .map(
              (tf) =>
                `<button type="button" class="rl-btn ${activeTf === tf ? "active" : ""}" data-hm-tf="${tf}">${tf === "1D" ? "1D" : `${tf}M`}</button>`,
            )
            .join("")}
          ${renderIndicatorMenuHtml(prefs, { open: modalState.indMenuOpen, isNifty: isNiftyMain })}
        </div>
        <div class="rl-group">
          <span id="rl-home-tooltip" class="rl-muted" style="font-size:10.5px;font-family:monospace;white-space:nowrap">Hover chart for OHLC</span>
          ${renderBookmarkBtnHtml({ id: "rl-home-bookmark", symbol: titleSym, date: badgeDate })}
          ${titleSym !== "NIFTY 50" ? `<button type="button" id="rl-home-nifty" class="rl-btn rl-nifty-btn ${isNiftySide ? "active" : ""}" title="${isNiftySide ? "Hide NIFTY 50 side chart" : "Show NIFTY 50 side chart (70/30 split)"}">N</button>` : ""}
          <button type="button" id="rl-home-close" class="rl-btn">✕ Close</button>
        </div>
      </div>
      ${
        isSplit
          ? `<div class="rl-chart-split">
               <div id="rl-home-chart" class="tradingview-chart rl-chart-main">${mainEmptyHtml}</div>
               <div class="rl-chart-nifty">
                 <div class="rl-chart-nifty-head"><b>${sideTarget}</b><select id="rl-home-side-tf" class="rl-side-tf-select" title="Side chart timeframe">${[1, 5, 10, 15, 30].map((tf) => `<option value="${tf}" ${(modalState.sideTf ?? (isNiftySide ? 5 : prefs.tf)) === tf ? "selected" : ""}>${tf}M</option>`).join("")}</select><span id="rl-home-nifty-tip" class="rl-muted">Hover ${sideTarget}</span></div>
                 <div id="rl-home-nifty-chart" class="tradingview-chart rl-chart-nifty-canvas">${
                   modalState.sideLoading
                     ? `<div class="rl-empty">Loading ${sideTarget}…</div>`
                     : sSum && (!sSum.available || !sSum.bars?.length)
                       ? `<div class="rl-empty">${sSum.error || `${sideTarget} unavailable`}</div>`
                       : ""
                 }</div>
               </div>
             </div>`
          : `<div id="rl-home-chart" class="tradingview-chart" style="width:100%;height:500px">${mainEmptyHtml}</div>`
      }
    </div>
  `;

  const el = modalState.backdrop;
  const toggleSideChart = async (targetName) => {
    if (!targetName) return;
    modalState.sideTarget = modalState.sideTarget === targetName ? null : targetName;
    if (modalState.sideTarget) {
      modalState.sideTf = modalState.sideTarget === "NIFTY 50" ? 5 : null;
    }
    if (
      modalState.sideTarget &&
      modalState.date &&
      (modalState.sideSummary?.date !== modalState.date || modalState.sideSummary?.requestedSector !== modalState.sideTarget)
    ) {
      modalState.sideLoading = true;
      renderModal();
      try {
        const fetched = await fetchIndexSummary(modalState.date, modalState.sideTarget);
        modalState.sideSummary = fetched ? { ...fetched, requestedSector: modalState.sideTarget } : null;
      } catch (err) {
        modalState.sideSummary = { available: false, requestedSector: modalState.sideTarget, error: err.message || `${modalState.sideTarget} unavailable` };
      } finally {
        modalState.sideLoading = false;
      }
    }
    renderModal();
  };
  el.querySelector("#rl-home-close")?.addEventListener("click", closeModal);
  el.querySelector("#rl-home-bookmark")?.addEventListener("click", () => {
    openBookmarkDialog({
      symbol: titleSym,
      date: badgeDate,
      sector: badgeSector,
      onSaved: () => renderModal(),
    });
  });
  el.querySelector("#rl-home-nifty")?.addEventListener("click", () => toggleSideChart("NIFTY 50"));
  el.querySelector("#rl-home-sector-badge")?.addEventListener("click", (e) => {
    if (isSectorItem) return;
    const secName = e.target?.closest?.("[data-sector-name]")?.dataset?.sectorName || badgeSector;
    if (secName) toggleSideChart(secName);
  });
  el.querySelector("#rl-home-prev")?.addEventListener("click", () => stepQueue(-1));
  el.querySelector("#rl-home-next")?.addEventListener("click", () => stepQueue(1));
  el.querySelectorAll("[data-hm-tf]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const rawTf = btn.dataset.hmTf;
      const nextTf = rawTf === "1D" ? "1D" : Number(rawTf) || 10;
      if (isNiftyMain) {
        modalState.niftyTf = nextTf;
      } else {
        setChartPrefs({ tf: nextTf });
      }
      renderModal();
    }),
  );
  el.querySelector("#rl-home-side-tf")?.addEventListener("change", (e) => {
    modalState.sideTf = Number(e.target.value) || 5;
    renderModal();
  });
  const indMenu = el.querySelector(".rl-ind-menu");
  indMenu?.addEventListener("toggle", () => {
    modalState.indMenuOpen = indMenu.open;
  });
  bindIndicatorMenu(indMenu, () => {
    modalState.indMenuOpen = true;
    renderModal();
  });

  const chartEl = el.querySelector("#rl-home-chart");
  if (chartEl && sum?.available && sum.bars?.length) {
    const tipEl = el.querySelector("#rl-home-tooltip");
    const chart = createStockChart(chartEl, {
      onHover: (b) => {
        if (!tipEl) return;
        tipEl.innerHTML = formatHoverOhlcHtml(b);
      },
    });
    modalState.chart = chart;
    const chartStock = {
      ...(sum.orderblockStock || {
        symbol: sum.symbol,
        sessionDate: sum.date,
        bars: sum.bars,
        zones: [],
        ladder: [],
        previousClose: sum.previousClose || sum.overview?.firstPrice || sum.bars[0].open,
        historyState: "full",
      }),
      direction: sum.tableSide || sum.direction || (sum.overview?.eodPctFromFirst >= 0 ? "bullish" : "bearish"),
      pdh: sum.pdh ?? null,
      pdl: sum.pdl ?? null,
      dailyEma: sum.dailyEma ?? null,
      confluenceMarkers: sum.confluence4Events || [],
      allFourMarker: sum.allFourMarker || null,
    };
    const chartOpts = {
      timeframe: activeTf,
      showVWAP: prefs.showVWAP !== false,
      niftyShowVWAP: !!prefs.niftyShowVWAP,
      showZones: prefs.showOB,
      obMode: prefs.obMode,
      filterObBySide: prefs.filterObBySide,
      obClearance: prefs.obClearance,
      obMax1Pct: prefs.obMax1Pct,
      obEmaTouch: prefs.obEmaTouch,
      showLevels: prefs.showSR,
      showOrb: prefs.showORB,
      showPivots: prefs.showPivots,
      showCisd: prefs.showCisd,
      showEma: prefs.showEma,
      showRange: prefs.showRange !== false,
      niftyShowEma: !!prefs.niftyShowEma,
      showObScore: prefs.showObScore,
      showRulesTable: !isSectorItem,
      showVolume: prefs.showVolume && chartStock.bars.some((b) => b.volume > 0),
      volMode: prefs.volMode,
    };
    modalState.chartStock = chartStock;
    modalState.chartOpts = chartOpts;
    chart.update(chartStock, chartOpts);
  }
  if (isSplit && sSum?.available && sSum.bars?.length) {
    modalState.sideChart = mountSideIndexChart(
      el.querySelector("#rl-home-nifty-chart"),
      sSum,
      el.querySelector("#rl-home-nifty-tip"),
      prefs,
      sideTarget,
      { tfOverride: modalState.sideTf ?? (isNiftySide ? 5 : prefs.tf) },
    );
  }
}

async function loadAndRender(item) {
  modalState.summary = null;
  renderModal();
  try {
    const url =
      item.kind === "sector"
        ? `/api/replay/sector-chart?date=${encodeURIComponent(modalState.date)}&sector=${encodeURIComponent(item.sector || item.sym)}`
        : `/api/replay/summary?date=${encodeURIComponent(modalState.date)}&symbol=${encodeURIComponent(item.sym)}`;
    const res = await fetch(url);
    const sum = await res.json();
    if (!res.ok) throw new Error(sum.error || `HTTP ${res.status}`);
    if (item.side) {
      sum.tableSide = item.side === "BULL" || item.side === "bullish" ? "bullish" : item.side === "BEAR" || item.side === "bearish" ? "bearish" : null;
    }
    if (item.allFourTs) {
      sum.allFourMarker = { time: item.allFourTs, side: item.side || sum.direction };
    }
    modalState.summary = sum;
    renderModal();
  } catch (err) {
    const box = modalState.backdrop?.querySelector("#rl-home-chart");
    if (box) box.innerHTML = `<div class="rl-empty">${err.message || "Chart unavailable"}</div>`;
  }
}

export function openStockChartModal({ date, queue = [], index = 0 } = {}) {
  if (!date || !queue.length) return;
  modalState.date = date;
  modalState.queue = queue;
  modalState.index = Math.max(0, Math.min(queue.length - 1, index));
  modalState.niftyTf = 5;
  loadAndRender(modalState.queue[modalState.index]);
}
