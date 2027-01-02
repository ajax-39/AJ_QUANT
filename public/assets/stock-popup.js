import { createStockChart } from "./chart-loader.js";
import { formatDisplayDate } from "./format.js";
import { renderSectorRankBadgeHtml, ensureUniversalStockSignals } from "./universal-table-filter.js";
import {
  fetchIndexSummary,
  mountSideIndexChart,
  normalizeChartTitleSymbol,
  mergeLiveBarIntoBars,
  isTickForChartSymbol,
} from "./stock-chart-modal.js";
import { renderBookmarkBtnHtml, openBookmarkDialog } from "./bookmarks.js";
import {
  getChartPrefs,
  setChartPrefs,
  renderIndicatorMenuHtml,
  bindIndicatorMenu,
  formatHoverOhlcHtml,
} from "./chart-prefs.js";

const BACKDROP_ID = "sp-chart-modal-backdrop";
const summaryCache = new Map();

const popupState = {
  symbol: null,
  stock: null,
  date: null,
  summary: null,
  sideTarget: null,
  sideSummary: null,
  sideLoading: false,
  chart: null,
  chartStock: null,
  chartOpts: null,
  sideChart: null,
  gapHealCooldown: new Map(),
  sideTf: null,
  niftyTf: 5,
  queue: [],
  index: 0,
  indMenuOpen: false,
  onOpenDetail: null,
  loading: false,
  error: null,
};

function esc(v) {
  return String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function getMount() {
  let el = document.getElementById(BACKDROP_ID);
  if (!el) {
    el = document.createElement("div");
    el.id = BACKDROP_ID;
    el.className = "rl-modal-backdrop";
    el.hidden = true;
    document.body.appendChild(el);
  }
  return el;
}

function closePopup() {
  const el = document.getElementById(BACKDROP_ID);
  if (el) {
    el.hidden = true;
    el.innerHTML = "";
  }
  popupState.symbol = null;
  popupState.summary = null;
  popupState.sideTarget = null;
  popupState.sideSummary = null;
  popupState.sideChart?.remove?.();
  popupState.sideChart = null;
  popupState.stock = null;
  popupState.indMenuOpen = false;
  popupState.error = null;
}

export async function fetchStockSummaryWithPdhl(symbol, date = null) {
  if (!symbol) return null;
  let targetDate = date;
  if (!targetDate) {
    try {
      const r = await fetch("/api/replay/dates");
      if (r.ok) {
        const d = await r.json();
        targetDate = d.dates?.[0] || null;
      }
    } catch {}
  }
  if (!targetDate) return null;
  const cacheKey = `${targetDate}|${symbol}`;
  if (summaryCache.has(cacheKey)) {
    return summaryCache.get(cacheKey);
  }
  const res = await fetch(
    `/api/replay/summary?date=${encodeURIComponent(targetDate)}&symbol=${encodeURIComponent(symbol)}`,
  );
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const summary = await res.json();
  if (summary?.available) {
    summaryCache.set(cacheKey, summary);
  }
  return summary;
}

async function fetchSummaryIfNeeded() {
  const sym = popupState.symbol;
  if (!sym) return;

  const liveDate = popupState.stock?.sessionDate || null;
  const targetDate = popupState.date || liveDate;
  const needHistorical =
    Boolean(popupState.date) && (!liveDate || popupState.date !== liveDate);
  const hasFullBars =
    Array.isArray(popupState.stock?.bars) && popupState.stock.bars.length > 2;
  const hasPdhl =
    popupState.stock?.pdh != null && popupState.stock?.pdl != null;

  const cacheKey = targetDate ? `${targetDate}|${sym}` : null;
  const cached = cacheKey ? summaryCache.get(cacheKey) : null;

  if (cached?.available && (needHistorical || !hasFullBars || cached.pdh != null)) {
    popupState.summary = cached;
    popupState.loading = false;
    popupState.error = null;
    renderPopup();
    return;
  }

  if (!needHistorical && hasFullBars) {
    popupState.summary = {
      available: true,
      symbol: sym,
      date: liveDate,
      bars: popupState.stock.bars,
      previousClose: popupState.stock.previousClose,
      direction: popupState.stock.direction,
      pdh: popupState.stock.pdh ?? null,
      pdl: popupState.stock.pdl ?? null,
      orderblockStock: popupState.stock,
    };
    popupState.loading = false;
    popupState.error = null;
    renderPopup();
    if (hasPdhl) return;
  } else {
    popupState.loading = true;
    popupState.error = null;
    renderPopup();
  }

  try {
    const summary = await fetchStockSummaryWithPdhl(sym, targetDate);
    if (popupState.symbol !== sym) return;
    if (summary?.available) {
      // Preserve fresher live bars if we already had them and summary is for the same date
      if (!needHistorical && hasFullBars && (!summary.bars || summary.bars.length < popupState.stock.bars.length)) {
        summary.bars = popupState.stock.bars;
      }
      popupState.summary = summary;
      popupState.error = null;
    } else if (!popupState.summary) {
      popupState.error = "No chart bars available.";
    }
    popupState.loading = false;
  } catch (err) {
    if (popupState.symbol !== sym) return;
    popupState.loading = false;
    if (!popupState.summary) {
      popupState.error = err.message || "Failed to load chart";
    }
  }
  renderPopup();
}

function renderPopup() {
  const backdrop = getMount();
  if (!popupState.symbol) {
    backdrop.hidden = true;
    return;
  }
  backdrop.hidden = false;

  const prefs = getChartPrefs();
  const rawSym = popupState.symbol;
  const sym = normalizeChartTitleSymbol(rawSym);
  const isNiftyMain = sym === "NIFTY 50";
  const activeTf = isNiftyMain ? (popupState.niftyTf || 5) : prefs.tf;
  const qLen = popupState.queue.length;
  const idx = popupState.index;
  const sum = popupState.summary;
  const badgeDate = sum?.date || popupState.date || "";
  const badgeSector = popupState.stock?.sector || sum?.sector || "";
  const sectorBadgeHtml = isNiftyMain
    ? ""
    : renderSectorRankBadgeHtml({
        symbol: sym,
        sector: badgeSector,
        date: badgeDate,
        onReady: () => {
          const el = document.getElementById("sp-sector-badge");
          if (el && normalizeChartTitleSymbol(popupState.symbol) === sym) {
            el.innerHTML = renderSectorRankBadgeHtml({
              symbol: sym,
              sector: popupState.stock?.sector || popupState.summary?.sector || "",
              date: popupState.summary?.date || popupState.date || "",
            });
          }
        },
      });

  const sideTarget = sym === "NIFTY 50" ? null : popupState.sideTarget;
  const isSplit = Boolean(sideTarget);
  const isNiftySide = sideTarget === "NIFTY 50";
  const sSum = popupState.sideSummary;
  const mainBodyHtml = popupState.loading
    ? `<div style="display:flex;align-items:center;justify-content:center;height:100%;color:#e2e8f0;font-size:13px">Loading ${esc(sym)} chart…</div>`
    : popupState.error
      ? `<div style="display:flex;align-items:center;justify-content:center;height:100%;color:#e2e8f0;font-size:13px">${esc(popupState.error)}</div>`
      : "";

  backdrop.innerHTML = `
    <div class="rl-modal${isSplit ? " is-split" : ""}" role="dialog" aria-modal="true" aria-label="${esc(sym)} chart popup">
      <div class="rl-card-head">
        <div class="rl-group">
          ${
            qLen > 1
              ? `<button type="button" id="sp-popup-prev" class="rl-btn" ${idx <= 0 ? "disabled" : ""} title="Previous stock">‹</button>
                 <span class="rl-muted" style="font-size:11px">${idx + 1}/${qLen}</span>
                 <button type="button" id="sp-popup-next" class="rl-btn" ${idx >= qLen - 1 ? "disabled" : ""} title="Next stock">›</button>`
              : ""
          }
          <span><b>${esc(sym)}</b></span>
          ${sectorBadgeHtml ? `<span id="sp-sector-badge" class="${sideTarget && !isNiftySide ? "is-side-active" : ""}">${sectorBadgeHtml}</span>` : ""}
          ${sum?.date ? `<span class="rl-muted" style="font-size:11px">${esc(formatDisplayDate(sum.date))}</span>` : ""}
          ${[1, 5, 10, 15, 30, "1D"]
            .map(
              (tf) =>
                `<button type="button" class="rl-btn ${activeTf === tf ? "active" : ""}" data-sp-tf="${tf}">${tf === "1D" ? "1D" : `${tf}M`}</button>`,
            )
            .join("")}
          ${renderIndicatorMenuHtml(prefs, { open: popupState.indMenuOpen, isNifty: isNiftyMain })}
        </div>
        <div class="rl-group">
          <span id="sp-popup-tooltip" class="rl-muted" style="font-size:10.5px;font-family:monospace;white-space:nowrap">Hover chart for OHLC</span>
          ${renderBookmarkBtnHtml({ id: "sp-popup-bookmark", symbol: sym, date: sum?.date || popupState.date || popupState.stock?.sessionDate || "" })}
          <button type="button" id="sp-open-detail" class="rl-btn primary" style="padding:4px 9px;font-weight:800" title="Open Full Detailed Chart">F</button>
          ${sym !== "NIFTY 50" ? `<button type="button" id="sp-popup-nifty" class="rl-btn rl-nifty-btn ${isNiftySide ? "active" : ""}" title="${isNiftySide ? "Hide NIFTY 50 side chart" : "Show NIFTY 50 side chart (70/30 split)"}">N</button>` : ""}
          <button type="button" id="sp-popup-close" class="rl-btn">✕ Close</button>
        </div>
      </div>
      ${
        isSplit
          ? `<div class="rl-chart-split">
               <div id="sp-popup-chart" class="tradingview-chart rl-chart-main">${mainBodyHtml}</div>
               <div class="rl-chart-nifty">
                 <div class="rl-chart-nifty-head"><b>${esc(sideTarget)}</b><select id="sp-popup-side-tf" class="rl-side-tf-select" title="Side chart timeframe">${[1, 5, 10, 15, 30].map((tf) => `<option value="${tf}" ${(popupState.sideTf ?? (isNiftySide ? 5 : prefs.tf)) === tf ? "selected" : ""}>${tf}M</option>`).join("")}</select><span id="sp-popup-nifty-tip" class="rl-muted">Hover ${esc(sideTarget)}</span></div>
                 <div id="sp-popup-nifty-chart" class="tradingview-chart rl-chart-nifty-canvas">${
                   popupState.sideLoading
                     ? `<div class="rl-empty">Loading ${esc(sideTarget)}…</div>`
                     : sSum && (!sSum.available || !sSum.bars?.length)
                       ? `<div class="rl-empty">${esc(sSum.error || `${sideTarget} unavailable`)}</div>`
                       : ""
                 }</div>
               </div>
             </div>`
          : `<div id="sp-popup-chart" class="tradingview-chart" style="width:100%;height:500px">${mainBodyHtml}</div>`
      }
    </div>
  `;

  const chartEl = backdrop.querySelector("#sp-popup-chart");
  if (chartEl && sum?.available && Array.isArray(sum.bars) && sum.bars.length) {
    const tipEl = backdrop.querySelector("#sp-popup-tooltip");
    const chart = createStockChart(chartEl, {
      onHover: (b) => {
        if (tipEl) tipEl.innerHTML = formatHoverOhlcHtml(b);
      },
    });
    const sigEntry = ensureUniversalStockSignals(badgeDate, {
      onReady: () => {
        if (popupState.symbol === sym) renderPopup();
      },
    })?.get(sym);
    const sigDailyEma =
      sigEntry && sigEntry.dailyEma9 != null && sigEntry.dailyEma20 != null
        ? { ema9: sigEntry.dailyEma9, ema20: sigEntry.dailyEma20, bias: sigEntry.dailyEmaBias }
        : null;
    const chartStock = {
      ...(sum.orderblockStock || {
        symbol: sum.symbol,
        sessionDate: sum.date,
        bars: sum.bars,
        zones: [],
        ladder: [],
        previousClose: sum.previousClose || sum.overview?.firstPrice || sum.bars[0].open,
        direction: sum.direction || "both",
        historyState: "full",
      }),
      bars: sum.bars,
      previousClose: sum.previousClose ?? sum.orderblockStock?.previousClose ?? sum.bars[0].open,
      pdh: sum.pdh ?? sum.orderblockStock?.pdh ?? null,
      pdl: sum.pdl ?? sum.orderblockStock?.pdl ?? null,
      dailyEma: sum.dailyEma ?? popupState.stock?.dailyEma ?? sigDailyEma ?? null,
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
      showRulesTable: sum.symbol !== "NIFTY 50",
      showVolume: prefs.showVolume && chartStock.bars.some((b) => b.volume > 0),
      volMode: prefs.volMode,
    };
    popupState.chart = chart;
    popupState.chartStock = chartStock;
    popupState.chartOpts = chartOpts;
    chart.update(chartStock, chartOpts);
  }
  popupState.sideChart?.remove?.();
  popupState.sideChart = null;
  if (isSplit && sSum?.available && sSum.bars?.length) {
    popupState.sideChart = mountSideIndexChart(
      backdrop.querySelector("#sp-popup-nifty-chart"),
      sSum,
      backdrop.querySelector("#sp-popup-nifty-tip"),
      prefs,
      sideTarget,
      { tfOverride: popupState.sideTf ?? (isNiftySide ? 5 : prefs.tf) },
    );
  }

  backdrop.querySelectorAll("[data-sp-tf]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const rawTf = btn.dataset.spTf;
      const nextTf = rawTf === "1D" ? "1D" : Number(rawTf) || 10;
      if (isNiftyMain) {
        popupState.niftyTf = nextTf;
      } else {
        setChartPrefs({ tf: nextTf });
      }
      renderPopup();
    }),
  );
  backdrop.querySelector("#sp-popup-side-tf")?.addEventListener("change", (e) => {
    popupState.sideTf = Number(e.target.value) || 5;
    renderPopup();
  });

  backdrop.querySelectorAll(".rl-ind-menu").forEach((menu) => {
    menu.addEventListener("toggle", () => {
      popupState.indMenuOpen = menu.open;
    });
    bindIndicatorMenu(menu, () => {
      popupState.indMenuOpen = true;
      renderPopup();
    });
  });

  backdrop.querySelector("#sp-popup-close")?.addEventListener("click", closePopup);

  backdrop.querySelector("#sp-popup-bookmark")?.addEventListener("click", () => {
    const d = popupState.summary?.date || popupState.date || popupState.stock?.sessionDate || new Date(Date.now() + 19800000).toISOString().slice(0, 10);
    const sec = popupState.stock?.sector || popupState.summary?.sector || "";
    if (popupState.symbol && d) {
      openBookmarkDialog({ symbol: popupState.symbol, date: d, sector: sec, onSaved: () => renderPopup() });
    }
  });

  backdrop.querySelector("#sp-open-detail")?.addEventListener("click", () => {
    const activeSym = popupState.symbol;
    const cb = popupState.onOpenDetail;
    closePopup();
    if (typeof cb === "function" && activeSym) {
      cb(activeSym);
    }
  });

  const toggleSideChart = async (targetName) => {
    if (!targetName) return;
    popupState.sideTarget = popupState.sideTarget === targetName ? null : targetName;
    if (popupState.sideTarget) {
      popupState.sideTf = popupState.sideTarget === "NIFTY 50" ? 5 : null;
    }
    const d = popupState.summary?.date || popupState.stock?.sessionDate || new Date(Date.now() + 19800000).toISOString().slice(0, 10);
    if (
      popupState.sideTarget &&
      d &&
      (popupState.sideSummary?.date !== d || popupState.sideSummary?.requestedSector !== popupState.sideTarget)
    ) {
      popupState.sideLoading = true;
      renderPopup();
      try {
        const fetched = await fetchIndexSummary(d, popupState.sideTarget);
        popupState.sideSummary = fetched ? { ...fetched, requestedSector: popupState.sideTarget } : null;
      } catch (err) {
        popupState.sideSummary = { available: false, requestedSector: popupState.sideTarget, error: err.message || `${popupState.sideTarget} unavailable` };
      } finally {
        popupState.sideLoading = false;
      }
    }
    renderPopup();
  };

  backdrop.querySelector("#sp-popup-nifty")?.addEventListener("click", () => toggleSideChart("NIFTY 50"));
  backdrop.querySelector("#sp-sector-badge")?.addEventListener("click", (e) => {
    const secName =
      e.target?.closest?.("[data-sector-name]")?.dataset?.sectorName ||
      popupState.stock?.sector ||
      popupState.summary?.sector ||
      "";
    if (secName) toggleSideChart(secName);
  });

  backdrop.querySelector("#sp-popup-prev")?.addEventListener("click", () => {
    if (popupState.index <= 0) return;
    popupState.index -= 1;
    const nextSym = popupState.queue[popupState.index];
    if (nextSym) switchSymbol(nextSym);
  });

  backdrop.querySelector("#sp-popup-next")?.addEventListener("click", () => {
    if (popupState.index >= popupState.queue.length - 1) return;
    popupState.index += 1;
    const nextSym = popupState.queue[popupState.index];
    if (nextSym) switchSymbol(nextSym);
  });
}

function switchSymbol(sym) {
  const state = window.OrderbookApp?.getState?.();
  const stock = state?.snapshot?.find((s) => s.symbol === sym) || null;
  popupState.symbol = sym;
  popupState.stock = stock;
  popupState.summary = null;
  fetchSummaryIfNeeded();
}

if (!window.__spPopupKeyBound) {
  window.__spPopupKeyBound = true;
  window.addEventListener("keydown", (e) => {
    if (!popupState.symbol) return;
    const tag = e.target?.tagName;
    if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
    if (e.key === "Escape") {
      e.preventDefault();
      closePopup();
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      document.getElementById("sp-popup-prev")?.click();
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      document.getElementById("sp-popup-next")?.click();
    }
  });
  window.addEventListener("orderbook-live-tick", (e) => {
    if (!popupState.symbol || !popupState.summary?.available) return;
    const updates = e.detail?.updates;
    if (!Array.isArray(updates) || !updates.length) return;
    const todayIst = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
    const activeDate = popupState.summary.date || popupState.date || todayIst;
    if (activeDate !== todayIst) return;

    const mainSym = popupState.summary.symbol || popupState.symbol;
    for (const u of updates) {
      if (u.bar?.sessionDate && u.bar.sessionDate !== todayIst) continue;
      if (popupState.chart && popupState.chartStock && popupState.chartOpts && isTickForChartSymbol(u, mainSym)) {
        const res = mergeLiveBarIntoBars(popupState.summary.bars, u.bar);
        if (res.changed) {
          popupState.summary.bars = res.bars;
          if (popupState.summary.orderblockStock) popupState.summary.orderblockStock.bars = res.bars;
          popupState.chartStock = { ...popupState.chartStock, bars: res.bars, lastCandleAt: res.bars.at(-1)?.time };
          popupState.chart.update(popupState.chartStock, popupState.chartOpts);
          if (res.hasGap) {
            const lastHeal = popupState.gapHealCooldown.get(mainSym) || 0;
            if (Date.now() - lastHeal > 15000) {
              popupState.gapHealCooldown.set(mainSym, Date.now());
              fetch(`/api/replay/summary?date=${encodeURIComponent(activeDate)}&symbol=${encodeURIComponent(mainSym)}`)
                .then((r) => r.json())
                .then((fresh) => {
                  if (fresh?.available && fresh.bars?.length && popupState.symbol && normalizeChartTitleSymbol(popupState.symbol) === normalizeChartTitleSymbol(mainSym)) {
                    popupState.summary.bars = fresh.bars;
                    if (popupState.summary.orderblockStock) popupState.summary.orderblockStock.bars = fresh.bars;
                    popupState.chartStock = { ...popupState.chartStock, bars: fresh.bars, lastCandleAt: fresh.bars.at(-1)?.time };
                    popupState.chart?.update(popupState.chartStock, popupState.chartOpts);
                  }
                })
                .catch(() => {});
            }
          }
        }
      }
      if (popupState.sideChart && popupState.sideSummary?.available && isTickForChartSymbol(u, popupState.sideTarget)) {
        const res = mergeLiveBarIntoBars(popupState.sideSummary.bars, u.bar);
        if (res.changed && popupState.sideChart.__liveStockBase && popupState.sideChart.__liveOpts) {
          popupState.sideSummary.bars = res.bars;
          popupState.sideChart.__liveStockBase = { ...popupState.sideChart.__liveStockBase, bars: res.bars, lastCandleAt: res.bars.at(-1)?.time };
          popupState.sideChart.update(popupState.sideChart.__liveStockBase, popupState.sideChart.__liveOpts);
        }
      }
    }
  });
}

window.OrderbookStockPopup = {
  open({ symbol, stock = null, date = null, queue = [], index = 0, onOpenDetail = null } = {}) {
    if (!symbol) return;
    popupState.symbol = symbol;
    popupState.stock = stock;
    popupState.date = date;
    popupState.queue = Array.isArray(queue) && queue.length ? queue : [symbol];
    popupState.index = Math.max(0, Math.min(popupState.queue.length - 1, index));
    popupState.onOpenDetail = onOpenDetail;
    popupState.summary = null;
    popupState.niftyTf = 5;
    fetchSummaryIfNeeded();
  },
  close: closePopup,
  isOpen: () => Boolean(popupState.symbol),
  fetchSummary: fetchStockSummaryWithPdhl,
};
