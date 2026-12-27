import { formatDisplayDate } from "./format.js";
import { openStockChartModal } from "./stock-chart-modal.js";
import {
  createSectorFlowStore,
  renderSectorControlsHtml,
  renderReplayBarHtml,
} from "./sector-replay.js";
import {
  createFilterState,
  ensureUniversalStockSignals,
  enrichRowsWithUniversalSignals,
  applyUniversalFilterRows,
  applySectorDirectionSort,
  toggleColumnSort,
  sortNumericRows,
  renderSortableThHtml,
  renderUniversalFilterMenuHtml,
  bindUniversalTableInteractions,
  formatSignedPctText,
} from "./universal-table-filter.js";

const viewEl = document.getElementById("sector-view");

const state = {
  selectedSector: null,
  hoveredTarget: null,
  pollTimer: null,
  rafId: null,
  particles: [],
  hitBoxes: [],
  lastFrameAt: 0,
  canvasWidth: 0,
  canvasHeight: 500,
  topRankState: new Map(),
  lastTopSnapshotKey: "",
  stockFilter: createFilterState(),
  showAllSectorsStocks: false,
};

function isSectorViewActive() {
  return document.body?.dataset?.view === "sector" && viewEl && !viewEl.hidden;
}

const flowStore = createSectorFlowStore({
  isActive: isSectorViewActive,
  onDateChanged: () => {
    state.topRankState.clear();
    state.lastTopSnapshotKey = "";
  },
  onUpdate: (reason) => {
    const fs = flowStore.getState();
    const d = flowStore.activeSnapshot();
    if (
      d?.sectors?.length &&
      (!state.selectedSector ||
        !d.sectors.some((s) => s.sector === state.selectedSector))
    ) {
      state.selectedSector = d.sectors[0]?.sector || null;
    }
    if (reason === "scrub") {
      updateKpisAndTime();
      flowStore.syncDom(viewEl);
      const selectedSec =
        d?.sectors?.find((s) => s.sector === state.selectedSector) || d?.sectors?.[0] || null;
      renderDrilldown(selectedSec);
      return;
    }
    if (reason === "progress") {
      renderSectorProgress();
      return;
    }
    if (fs.data || fs.error) {
      renderSectorProgress();
      renderSectorView();
    }
  },
});

function activeSnapshot() {
  return flowStore.activeSnapshot();
}

function fetchSectorFlow() {
  return flowStore.fetchFlow();
}

function fmtCr(val, signed = false) {
  const n = Number(val || 0);
  const abs = Math.abs(Math.round(n)).toLocaleString("en-IN");
  if (!signed) return `₹${abs} cr`;
  return n >= 0 ? `+₹${abs} cr` : `−₹${abs} cr`;
}

function fmtShortCr(val, signed = false) {
  const n = Number(val || 0);
  const abs = Math.abs(Math.round(n)).toLocaleString("en-IN");
  if (!signed) return `₹${abs}`;
  return n >= 0 ? `+₹${abs}` : `−₹${abs}`;
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderSectorProgress() {
  if (!viewEl) return;
  const fs = flowStore.getState();
  const prog = fs.backfillProgress;
  let banner = viewEl.querySelector("#sf-progress-banner");
  if (!fs.loading || !prog || prog.status !== "fetching") {
    banner?.remove();
    return;
  }
  const pct = prog.total > 0 ? Math.min(100, Math.round((prog.completed / prog.total) * 100)) : 0;
  if (!banner) {
    banner = document.createElement("div");
    banner.id = "sf-progress-banner";
    banner.className = "rl-progress-card";
    viewEl.prepend(banner);
  }
  banner.innerHTML = `<div class="rl-progress-text">Fetching ${prog.completed} / ${prog.total} stocks for ${escapeHtml(prog.date)} (${pct}%)${prog.source ? ` &middot; ${escapeHtml(prog.source)}` : ""}...</div><div class="rl-progress-track"><div class="rl-progress-fill" style="width:${pct}%"></div></div>`;
}

function renderSectorView() {
  if (!viewEl) return;
  const fs = flowStore.getState();
  const d = activeSnapshot();
  if (!d) {
    viewEl.innerHTML = `<div class="sf-card"><div class="sf-empty">${
      fs.error ? escapeHtml(fs.error) : "Loading NSE sector money flow…"
    }</div></div>`;
    return;
  }

  const existingCanvas = viewEl.querySelector(".sf-canvas");
  if (!existingCanvas) {
    viewEl.innerHTML = `
      <div class="sf-page-head">
        <h2>Sector Money Flow</h2>
      </div>

      <div class="sf-top-grid">
        <div class="sf-kpis">
          <div class="sf-card">
            <div class="sf-card-label">↗ INFLOW</div>
            <div class="sf-card-row">
              <div class="sf-card-value is-green" id="sf-inflow-val"></div>
              <div class="sf-card-sub" id="sf-inflow-sub"></div>
            </div>
          </div>
          <div class="sf-card">
            <div class="sf-card-label">↘ OUTFLOW</div>
            <div class="sf-card-row">
              <div class="sf-card-value is-red" id="sf-outflow-val"></div>
              <div class="sf-card-sub">Price × volume</div>
            </div>
          </div>
          <div class="sf-card">
            <div class="sf-card-label">⚖ NET FLOW</div>
            <div class="sf-card-row">
              <div class="sf-card-value" id="sf-net-val"></div>
              <div class="sf-card-sub" id="sf-net-badge"></div>
            </div>
            <div class="sf-ratio-bar">
              <div class="sf-ratio-green" id="sf-net-bar-g"></div>
              <div class="sf-ratio-red" id="sf-net-bar-r"></div>
            </div>
          </div>
          <div class="sf-card">
            <div class="sf-card-label">▮▮ BREADTH</div>
            <div class="sf-card-row">
              <div class="sf-card-value" id="sf-breadth-val"></div>
              <div class="sf-card-sub">Adv : Dec</div>
            </div>
            <div class="sf-ratio-bar">
              <div class="sf-ratio-green" id="sf-brd-bar-g"></div>
              <div class="sf-ratio-red" id="sf-brd-bar-r"></div>
            </div>
          </div>
        </div>

        <div class="sf-top-sectors-card">
          <div class="sf-top-sec-head">
            <span class="sf-top-sec-title">Top 5 Sectors</span>
            <span class="sf-top-sec-sub" id="sf-top-sec-sub"></span>
          </div>
          <div class="sf-top-sec-cols">
            <div class="sf-top-sec-col">
              <div class="sf-col-kicker sf-green">● TOP 5 INFLOW</div>
              <div id="sf-top-inflow-list" class="sf-top-sec-col"></div>
            </div>
            <div class="sf-top-sec-col">
              <div class="sf-col-kicker sf-red">● TOP 5 OUTFLOW</div>
              <div id="sf-top-outflow-list" class="sf-top-sec-col"></div>
            </div>
          </div>
        </div>
      </div>

      <div class="sf-stage-card">
        <div class="sf-stage-header">
          <div class="sf-stage-title-group">
            <div class="sf-stage-title">≋ Money flow</div>
            <div class="sf-legend">
              <span class="sf-legend-item">Thickness = ₹ flow</span>
              <span class="sf-legend-item">Speed = volume intensity</span>
              <span class="sf-legend-item"><span class="sf-dot-surge"></span> ⚡ Glow = surge</span>
            </div>
            <div style="display:flex;align-items:center;gap:6px;margin-left:8px">
              <button type="button" class="rl-btn" id="sf-copy-inflow" style="padding:2px 7px;font-size:11px;color:#00df98" title="Copy current Inflow stocks for TradingView">📋 Inflow</button>
              <button type="button" class="rl-btn" id="sf-copy-outflow" style="padding:2px 7px;font-size:11px;color:#ff456a" title="Copy current Outflow stocks for TradingView">📋 Outflow</button>
            </div>
          </div>
          ${renderSectorControlsHtml({ idPrefix: "sf" })}
        </div>

        ${renderReplayBarHtml({ idPrefix: "sf" })}

        <div class="sf-canvas-wrap" id="sf-canvas-wrap">
          <canvas class="sf-canvas" id="sf-canvas"></canvas>
          <div class="sf-tooltip" id="sf-tooltip" hidden></div>
        </div>
      </div>

      <div class="sf-drilldown" id="sf-drilldown"></div>
    `;

    flowStore.bindDom(viewEl);
    const copyFlowList = (listKey, label) => {
      const snap = activeSnapshot();
      const syms = [...new Set((snap?.[listKey] || []).map((s) => s?.symbol).filter(Boolean))];
      if (!syms.length) {
        window.OrderbookApp?.toast?.(`No ${label} stocks at this moment`);
        return;
      }
      navigator.clipboard?.writeText(syms.join(",")).catch(() => {});
      window.OrderbookApp?.toast?.(`Copied ${syms.length} ${label} stocks`);
    };
    viewEl.querySelector("#sf-copy-inflow")?.addEventListener("click", () => copyFlowList("topInflowStocks", "Inflow"));
    viewEl.querySelector("#sf-copy-outflow")?.addEventListener("click", () => copyFlowList("topOutflowStocks", "Outflow"));
    viewEl.querySelector("#sf-top-inflow-list").addEventListener("click", onTopSectorClick);
    viewEl.querySelector("#sf-top-outflow-list").addEventListener("click", onTopSectorClick);
    viewEl.querySelector("#sf-drilldown").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-sf-open-sector]");
      if (!btn) return;
      const secName = btn.dataset.sfOpenSector;
      const curState = flowStore.getState();
      const date =
        btn.dataset.sfOpenDate ||
        curState.selectedDate ||
        curState.data?.sessionDate ||
        new Date(Date.now() + 19800000).toISOString().slice(0, 10);
      if (secName) {
        openStockChartModal({
          date,
          queue: [{ sym: secName, sector: secName, kind: "sector" }],
          index: 0,
        });
      }
    });
    bindCanvasEvents();
  }

  updateKpisAndTime();
  flowStore.syncDom(viewEl);
  const d2 = activeSnapshot();
  const selectedSec2 =
    d2?.sectors?.find((s) => s.sector === state.selectedSector) || d2?.sectors?.[0] || null;
  renderDrilldown(selectedSec2);
  syncCanvasSize();
  ensureAnimationLoop();
}

function onTopSectorClick(e) {
  const btn = e.target.closest("[data-top-sector]");
  if (!btn) return;
  const secName = btn.dataset.topSector;
  const d = activeSnapshot();
  const sec = d?.sectors?.find((s) => s.sector === secName);
  if (!sec) return;
  state.selectedSector = sec.sector;
  state.showAllSectorsStocks = false;
  state.stockFilter.sector = sec.sector;
  applySectorDirectionSort(state.stockFilter, sec.netFlowCr);
  updateTopSectors(d, { trackDelta: false });
  renderDrilldown(sec);
  viewEl.querySelector("#sf-drilldown")?.scrollIntoView({
    behavior: "smooth",
    block: "start",
  });
}

function updateTopSectors(d, { trackDelta = true } = {}) {
  const inHost = viewEl?.querySelector("#sf-top-inflow-list");
  const outHost = viewEl?.querySelector("#sf-top-outflow-list");
  const subEl = viewEl?.querySelector("#sf-top-sec-sub");
  if (!inHost || !outHost) return;

  const sectors = Array.isArray(d?.sectors) ? d.sectors : [];
  const topIn = [...sectors]
    .filter((s) => (s.inflowCr || 0) > 0)
    .sort((a, b) => (b.inflowCr || 0) - (a.inflowCr || 0) || (b.netFlowCr || 0) - (a.netFlowCr || 0))
    .slice(0, 5);
  const topOut = [...sectors]
    .filter((s) => (s.outflowCr || 0) > 0)
    .sort((a, b) => (b.outflowCr || 0) - (a.outflowCr || 0) || (a.netFlowCr || 0) - (b.netFlowCr || 0))
    .slice(0, 5);

  const fs = flowStore.getState();
  const dateKey = fs.selectedDate || d?.sessionDate || "";
  const prevDateKey = state.lastTopSnapshotKey ? state.lastTopSnapshotKey.split("|")[0] : "";
  if (prevDateKey && dateKey !== prevDateKey) {
    state.topRankState.clear();
  }
  const snapKey = `${dateKey}|${d?.mode || ""}|${d?.replayTime || d?.asOfAt || ""}`;
  const isNewStep = trackDelta && snapKey !== state.lastTopSnapshotKey;

  const updateSideDeltas = (list, side) => {
    list.forEach((s, idx) => {
      const rank = idx + 1;
      const key = `${side}|${s.sector}`;
      const prev = state.topRankState.get(key);
      if (!prev) {
        state.topRankState.set(key, { rank, delta: 0 });
      } else if (isNewStep) {
        const diff = prev.rank - rank;
        state.topRankState.set(key, { rank, delta: diff !== 0 ? diff : prev.delta });
      }
    });
    // Prune sectors no longer in top 5 so re-entering gets fresh baseline
    const activeKeys = new Set(list.map((s) => `${side}|${s.sector}`));
    for (const k of state.topRankState.keys()) {
      if (k.startsWith(`${side}|`) && !activeKeys.has(k)) {
        state.topRankState.delete(k);
      }
    }
  };

  if (isNewStep) {
    updateSideDeltas(topIn, "inflow");
    updateSideDeltas(topOut, "outflow");
    state.lastTopSnapshotKey = snapKey;
  } else if (!state.topRankState.size) {
    updateSideDeltas(topIn, "inflow");
    updateSideDeltas(topOut, "outflow");
  }

  const renderRow = (s, idx, isIn) => {
    const rank = idx + 1;
    const side = isIn ? "inflow" : "outflow";
    const tr = state.topRankState.get(`${side}|${s.sector}`);
    const delta = tr?.delta || 0;
    const moveDir = delta > 0 ? "up" : delta < 0 ? "down" : "flat";
    const moveBadge =
      moveDir === "flat"
        ? '<span class="hr-move flat">—</span>'
        : moveDir === "up"
          ? `<span class="hr-move up">▲${delta}</span>`
          : `<span class="hr-move down">▼${Math.abs(delta)}</span>`;
    const active = s.sector === state.selectedSector ? " is-active" : "";
    const valStr = isIn ? fmtCr(s.inflowCr, true) : fmtCr(-s.outflowCr, true);
    const valCls = isIn ? "sf-green" : "sf-red";
    return `<button type="button" class="sf-top-sec-row${active}" data-top-sector="${escapeHtml(s.sector)}" data-rank-move="${moveDir}" data-rank="${rank}">
      <span class="sf-top-sec-rank">#${rank}</span>
      ${moveBadge}
      <span class="sf-top-sec-name">${escapeHtml(s.sector)}</span>
      <span class="sf-top-sec-meta">
        <span class="sf-top-sec-brd">${s.advancers}:${s.decliners}</span>
        <span class="${valCls}">${valStr}</span>
      </span>
    </button>`;
  };

  inHost.innerHTML = topIn.length
    ? topIn.map((s, idx) => renderRow(s, idx, true)).join("")
    : '<span class="sf-card-sub">No inflow sectors</span>';
  outHost.innerHTML = topOut.length
    ? topOut.map((s, idx) => renderRow(s, idx, false)).join("")
    : '<span class="sf-card-sub">No outflow sectors</span>';

  if (subEl) {
    const fs = flowStore.getState();
    const dateTxt = formatDisplayDate(fs.selectedDate || d?.sessionDate || "");
    const timeTxt = d?.mode === "replay" && d?.replayTime ? `${d.replayTime} IST` : d?.mode === "live" ? "Live" : "Session close";
    subEl.textContent = dateTxt ? `${dateTxt} · ${timeTxt}` : timeTxt;
  }
}

function updateKpisAndTime() {
  const fs = flowStore.getState();
  const d = activeSnapshot();
  if (!d) return;
  const sum = d.summary || {};
  const totalGross = Math.max(1, (sum.inflowCr || 0) + (sum.outflowCr || 0));
  const inflowPct = Math.round(((sum.inflowCr || 0) / totalGross) * 100);
  const outflowPct = 100 - inflowPct;

  const totalBreadth = Math.max(1, (sum.advancers || 0) + (sum.decliners || 0));
  const advPct = Math.round(((sum.advancers || 0) / totalBreadth) * 100);
  const decPct = 100 - advPct;

  const isBuying = (sum.netFlowCr || 0) >= 0;

  viewEl.querySelector("#sf-inflow-val").textContent = fmtCr(sum.inflowCr);
  viewEl.querySelector("#sf-inflow-sub").textContent = `${d.totalStocks || 0} F&O`;
  viewEl.querySelector("#sf-outflow-val").textContent = fmtCr(sum.outflowCr);

  const netEl = viewEl.querySelector("#sf-net-val");
  netEl.textContent = fmtCr(sum.netFlowCr, true);
  netEl.className = `sf-card-value ${isBuying ? "is-green" : "is-red"}`;

  viewEl.querySelector("#sf-net-badge").innerHTML =
    `<span class="sf-badge ${isBuying ? "is-green" : "is-red"}">${
      isBuying ? "↗ Net buying" : "↘ Net selling"
    }</span>`;
  viewEl.querySelector("#sf-net-bar-g").style.width = `${inflowPct}%`;
  viewEl.querySelector("#sf-net-bar-r").style.width = `${outflowPct}%`;

  viewEl.querySelector("#sf-breadth-val").textContent =
    `${sum.advancers ?? 0} : ${sum.decliners ?? 0}`;
  viewEl.querySelector("#sf-brd-bar-g").style.width = `${advPct}%`;
  viewEl.querySelector("#sf-brd-bar-r").style.width = `${decPct}%`;

  flowStore.syncDom(viewEl);
  updateTopSectors(d);
}

function renderDrilldown(sec) {
  const drillEl = viewEl.querySelector("#sf-drilldown");
  if (!drillEl) return;
  if (!sec) {
    drillEl.innerHTML = `<div class="sf-empty">No sector data available for this session.</div>`;
    return;
  }
  const fs = flowStore.getState();
  const snap = activeSnapshot();
  const activeSessionDate = fs.selectedDate || fs.data?.sessionDate || "";
  const activeFrame = fs.replayIdx >= 0 ? fs.timeline?.[fs.replayIdx] : null;
  const cutoffMs = activeFrame?.ts ?? null;
  const allSectors = Array.isArray(snap?.sectors) ? snap.sectors : [sec];
  const allSectorNames = allSectors.map((x) => x.sector).sort();

  if (!state.showAllSectorsStocks) {
    state.stockFilter.sector = sec.sector;
  }

  const baseStocks = state.showAllSectorsStocks
    ? allSectors.flatMap((sc) =>
        (sc.stocks || []).map((st) => ({ ...st, sector: st.sector || sc.sector })),
      )
    : (sec.stocks || []).map((st) => ({ ...st, sector: st.sector || sec.sector }));

  const sigMap = ensureUniversalStockSignals(activeSessionDate, {
    smcObTf: state.stockFilter?.smcObTf || 10,
    onReady: () => {
      if (isSectorViewActive()) {
        const cur = activeSnapshot();
        const curSec = cur?.sectors?.find((x) => x.sector === state.selectedSector) || cur?.sectors?.[0] || null;
        renderDrilldown(curSec);
      }
    },
  });
  const enriched = enrichRowsWithUniversalSignals(baseStocks, sigMap, { cutoffMs });
  const filteredStocks = applyUniversalFilterRows(enriched, state.stockFilter, {
    getSector: (r) => r.sector || sec.sector,
  });
  const sortedStocks = sortNumericRows(filteredStocks, {
    sortKey: state.stockFilter.sortKey,
    sortDir: state.stockFilter.sortDir,
    accessors: {
      price: (r) => r.price,
      changePct: (r) => r.changePct,
      maxMovePct: (r) => r.maxMovePct,
      netFlowCr: (r) => r.netFlowCr,
      volumeIntensity: (r) => r.volumeIntensity,
    },
    defaultComparator: (a, b) =>
      Math.abs(Number(b.netFlowCr) || 0) - Math.abs(Number(a.netFlowCr) || 0) ||
      a.symbol.localeCompare(b.symbol),
  });

  const netClass = sec.netFlowCr >= 0 ? "sf-green" : "sf-red";
  const rows = sortedStocks.length
    ? sortedStocks
        .map((s) => {
          const chgClass = s.changePct > 0 ? "sf-green" : s.changePct < 0 ? "sf-red" : "sf-white";
          const maxMv = s.maxMovePct;
          const maxMvCls = maxMv == null ? "sf-white" : maxMv > 0 ? "sf-green" : maxMv < 0 ? "sf-red" : "sf-white";
          const netCls = s.netFlowCr >= 0 ? "sf-green" : "sf-red";
          return `<tr data-symbol="${escapeHtml(s.symbol)}" data-date="${escapeHtml(activeSessionDate)}">
            <td>
              <div class="sf-sym-cell">
                <span>${escapeHtml(s.symbol)}</span>
                ${s.surge ? `<span class="sf-surge-tag">⚡ SURGE</span>` : ""}
              </div>
            </td>
            <td class="num">₹${Number(s.price || 0).toFixed(2)}</td>
            <td class="num ${chgClass}">${s.changePct > 0 ? "+" : ""}${Number(s.changePct || 0).toFixed(2)}%</td>
            <td class="num ${maxMvCls}">${escapeHtml(formatSignedPctText(maxMv))}</td>
            <td class="num ${netCls}">${fmtShortCr(s.netFlowCr, true)}</td>
            <td class="num sf-white">${Number(s.volumeIntensity || 1).toFixed(2)}x</td>
          </tr>`;
        })
        .join("")
    : `<tr><td colspan="6" class="sf-empty">No stocks match the selected filters.</td></tr>`;

  const filterHtml = renderUniversalFilterMenuHtml({
    f: state.stockFilter,
    sectors: allSectorNames,
    showSector: true,
    alignRight: true,
    sortMode: state.stockFilter.sortKey || "netFlowCr",
    sortOptions: [
      ["netFlowCr", "Net Flow"],
      ["changePct", "Chg %"],
      ["maxMovePct", "Max Move"],
      ["price", "LTP"],
      ["volumeIntensity", "Intensity"],
    ],
  });

  drillEl.innerHTML = `
    <div class="sf-drill-header">
      <div class="sf-drill-title">
        ${
          state.showAllSectorsStocks
            ? `<span class="sf-drill-sector-code">ALL SECTORS</span><span class="sf-drill-sector-sub">${sortedStocks.length} matching stocks</span>`
            : `<button type="button" class="sf-drill-sector-btn" data-sf-open-sector="${escapeHtml(sec.sector)}" data-sf-open-date="${escapeHtml(activeSessionDate)}" title="Open ${escapeHtml(sec.sector)} index chart">
                <span class="sf-drill-sector-code">${escapeHtml(sec.sector)}</span>
                <span class="sf-drill-sector-sub">${escapeHtml(sec.name)} · ${sortedStocks.length}/${baseStocks.length} stocks</span>
                <span class="sf-drill-chart-icon" aria-hidden="true">📈</span>
              </button>`
        }
      </div>
      <div class="sf-drill-stats">
        ${
          state.showAllSectorsStocks
            ? ""
            : `<span class="${netClass}">Net: ${fmtCr(sec.netFlowCr, true)}</span>
               <span class="sf-white">Breadth: ${sec.advancers} : ${sec.decliners}</span>`
        }
        ${filterHtml}
      </div>
    </div>
    <div class="sf-table-wrap">
      <table class="sf-table">
        <thead>
          <tr>
            <th>Stock</th>
            ${renderSortableThHtml({ label: "LTP", key: "price", activeKey: state.stockFilter.sortKey, sortDir: state.stockFilter.sortDir, align: "right" })}
            ${renderSortableThHtml({ label: "Chg %", key: "changePct", activeKey: state.stockFilter.sortKey, sortDir: state.stockFilter.sortDir, align: "right" })}
            ${renderSortableThHtml({ label: "Max Move", key: "maxMovePct", activeKey: state.stockFilter.sortKey, sortDir: state.stockFilter.sortDir, align: "right" })}
            ${renderSortableThHtml({ label: "Net Flow", key: "netFlowCr", activeKey: state.stockFilter.sortKey, sortDir: state.stockFilter.sortDir, align: "right" })}
            ${renderSortableThHtml({ label: "Intensity", key: "volumeIntensity", activeKey: state.stockFilter.sortKey, sortDir: state.stockFilter.sortDir, align: "right" })}
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
  `;

  bindUniversalTableInteractions(
    drillEl,
    () => state.stockFilter,
    {
      onUpdate: (kind) => {
        const cur = activeSnapshot();
        if (kind === "filter") {
          const prevKey = state.showAllSectorsStocks ? "all" : state.selectedSector;
          if (state.stockFilter.sector === "all") {
            state.showAllSectorsStocks = true;
          } else if (state.stockFilter.sector) {
            state.showAllSectorsStocks = false;
            state.selectedSector = state.stockFilter.sector;
            if (state.stockFilter.sector !== prevKey) {
              const picked = cur?.sectors?.find((x) => x.sector === state.selectedSector);
              if (picked) applySectorDirectionSort(state.stockFilter, picked.netFlowCr);
            }
          }
        }
        const curSec = cur?.sectors?.find((x) => x.sector === state.selectedSector) || cur?.sectors?.[0] || null;
        renderDrilldown(curSec);
      },
      onSortColumn: (key) => {
        toggleColumnSort(state.stockFilter, key);
        const cur = activeSnapshot();
        const curSec = cur?.sectors?.find((x) => x.sector === state.selectedSector) || cur?.sectors?.[0] || null;
        renderDrilldown(curSec);
      },
      onSortSelect: (val) => {
        state.stockFilter.sortKey = val || null;
        state.stockFilter.sortDir = "desc";
        state.stockFilter.menuOpen = true;
        const cur = activeSnapshot();
        const curSec = cur?.sectors?.find((x) => x.sector === state.selectedSector) || cur?.sectors?.[0] || null;
        renderDrilldown(curSec);
      },
    },
  );
}

function syncCanvasSize() {
  const wrap = viewEl?.querySelector("#sf-canvas-wrap");
  const canvas = viewEl?.querySelector("#sf-canvas");
  if (!wrap || !canvas) return;
  const rect = wrap.getBoundingClientRect();
  const w = Math.max(640, Math.floor(rect.width || 960));
  const h = Math.max(450, Math.floor(rect.height || 500));
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
    canvas.width = w * dpr;
    canvas.height = h * dpr;
  }
  state.canvasWidth = w;
  state.canvasHeight = h;
}

function buildLayout(w, h, data) {
  const sectors = data?.sectors || [];
  const topIn = data?.topInflowStocks || [];
  const topOut = data?.topOutflowStocks || [];

  const leftLabelX = 16;
  const leftBarX = 128;
  const leftMaxBarW = Math.min(110, w * 0.12);
  const centerX = Math.round(w * 0.56);
  const rightDotX = Math.round(w * 0.72);
  const rightValX = w - 20;

  const padTop = 18;
  const padBottom = 14;
  const availH = h - padTop - padBottom;

  const maxSecFlow = Math.max(
    1,
    ...sectors.map((s) => Math.max(s.inflowCr || 0, s.outflowCr || 0)),
  );
  const maxStockFlow = Math.max(
    1,
    ...topIn.map((s) => s.netFlowCr || 0),
    ...topOut.map((s) => Math.abs(s.netFlowCr || 0)),
  );

  const secStep = sectors.length > 0 ? availH / sectors.length : 24;
  const secNodes = sectors.map((sec, idx) => {
    const y = padTop + idx * secStep + secStep / 2;
    const inW = sec.inflowCr > 0 ? Math.max(4, (sec.inflowCr / maxSecFlow) * leftMaxBarW) : 0;
    const outW = sec.outflowCr > 0 ? Math.max(4, (sec.outflowCr / maxSecFlow) * leftMaxBarW) : 0;
    return {
      ...sec,
      y,
      inBarW: inW,
      outBarW: outW,
      inAnchorX: leftBarX + inW + 46,
      inAnchorY: y - 3.5,
      outAnchorX: leftBarX + outW + 46,
      outAnchorY: y + 3.5,
      leftBarX,
      leftLabelX,
    };
  });

  const totalIn = Math.max(1, data?.summary?.inflowCr || 1);
  const totalOut = Math.max(1, data?.summary?.outflowCr || 1);
  const spineGap = 22;
  const totalSpineH = availH - 24;
  const inShare = Math.max(0.22, Math.min(0.78, totalIn / (totalIn + totalOut)));
  const inSpineH = Math.round((totalSpineH - spineGap) * inShare);
  const outSpineH = totalSpineH - spineGap - inSpineH;
  const inSpineTop = padTop + 10;
  const outSpineTop = inSpineTop + inSpineH + spineGap;

  // Balance right-side stock rows cleanly by item count so uneven inflow/outflow ₹ doesn't overlap headers
  const inCount = Math.max(1, topIn.length);
  const outCount = Math.max(1, topOut.length);
  const rightTop = padTop + 6;
  const rightGroupGap = 18;
  const rightHeaderH = 34;
  const rightAvail = Math.max(180, availH - rightGroupGap - rightHeaderH * 2);
  const countRatio = inCount / (inCount + outCount);
  const inRowsH = Math.round(rightAvail * countRatio);
  const outRowsH = rightAvail - inRowsH;
  const rightInHeaderY = rightTop;
  const inStep = Math.min(26, Math.max(16, inRowsH / inCount));
  const inStockNodes = topIn.map((st, i) => ({
    ...st,
    x: rightDotX,
    y: rightInHeaderY + rightHeaderH + i * inStep,
    valX: rightValX,
    thickness: Math.max(1.2, (Math.max(0, st.netFlowCr) / maxStockFlow) * 4.2),
  }));

  const rightOutHeaderY = rightInHeaderY + rightHeaderH + inCount * inStep + rightGroupGap;
  const outStep = Math.min(26, Math.max(16, outRowsH / outCount));
  const outStockNodes = topOut.map((st, i) => ({
    ...st,
    x: rightDotX,
    y: rightOutHeaderY + rightHeaderH + i * outStep,
    valX: rightValX,
    thickness: Math.max(1.2, (Math.abs(st.netFlowCr) / maxStockFlow) * 4.2),
  }));

  const ribbons = [];
  let inCursor = inSpineTop + 3;
  let outCursor = outSpineTop + 3;
  const sumSecIn = Math.max(1, sectors.reduce((a, s) => a + (s.inflowCr || 0), 0));
  const sumSecOut = Math.max(1, sectors.reduce((a, s) => a + (s.outflowCr || 0), 0));

  for (const s of secNodes) {
    if (s.inflowCr > 0.5) {
      const hSlice = Math.max(1.2, ((s.inflowCr || 0) / sumSecIn) * (inSpineH - 6));
      const targetY = inCursor + hSlice / 2;
      inCursor += hSlice;
      ribbons.push({
        kind: "inflow",
        sector: s.sector,
        x0: s.inAnchorX,
        y0: s.inAnchorY,
        x1: centerX - 4,
        y1: targetY,
        thickness: Math.max(1.3, Math.min(16, hSlice * 0.85)),
        intensity: s.volumeIntensity || 1,
        surge: s.surge,
      });
    }
    if (s.outflowCr > 0.5) {
      const hSlice = Math.max(1.2, ((s.outflowCr || 0) / sumSecOut) * (outSpineH - 6));
      const targetY = outCursor + hSlice / 2;
      outCursor += hSlice;
      ribbons.push({
        kind: "outflow",
        sector: s.sector,
        x0: s.outAnchorX,
        y0: s.outAnchorY,
        x1: centerX - 4,
        y1: targetY,
        thickness: Math.max(1.3, Math.min(16, hSlice * 0.85)),
        intensity: s.volumeIntensity || 1,
        surge: s.surge,
      });
    }
  }

  for (let i = 0; i < inStockNodes.length; i++) {
    const st = inStockNodes[i];
    const sy = inSpineTop + ((i + 0.5) / Math.max(1, inStockNodes.length)) * inSpineH;
    ribbons.push({
      kind: "inflow",
      symbol: st.symbol,
      x0: centerX + 4,
      y0: sy,
      x1: st.x - 10,
      y1: st.y,
      thickness: st.thickness,
      intensity: st.volumeIntensity || 1,
      surge: st.surge,
    });
  }

  for (let i = 0; i < outStockNodes.length; i++) {
    const st = outStockNodes[i];
    const sy = outSpineTop + ((i + 0.5) / Math.max(1, outStockNodes.length)) * outSpineH;
    ribbons.push({
      kind: "outflow",
      symbol: st.symbol,
      x0: centerX + 4,
      y0: sy,
      x1: st.x - 10,
      y1: st.y,
      thickness: st.thickness,
      intensity: st.volumeIntensity || 1,
      surge: st.surge,
    });
  }

  return {
    secNodes,
    inSpine: { x: centerX, y: inSpineTop, h: inSpineH },
    outSpine: { x: centerX, y: outSpineTop, h: outSpineH },
    inStockNodes,
    outStockNodes,
    rightInHeaderY,
    rightOutHeaderY,
    ribbons,
    secStep,
  };
}

function cubicPoint(p0, p1, p2, p3, t) {
  const u = 1 - t;
  const tt = t * t;
  const uu = u * u;
  return {
    x: uu * u * p0.x + 3 * uu * t * p1.x + 3 * u * tt * p2.x + tt * t * p3.x,
    y: uu * u * p0.y + 3 * uu * t * p1.y + 3 * u * tt * p2.y + tt * t * p3.y,
  };
}

function syncParticles(ribbons) {
  const desired = [];
  for (let idx = 0; idx < ribbons.length; idx++) {
    const r = ribbons[idx];
    const count = Math.max(1, Math.min(5, Math.round(1 + r.thickness / 4)));
    for (let k = 0; k < count; k++) {
      desired.push({
        ribbonIdx: idx,
        t: (k / count + Math.random() * 0.15) % 1,
      });
    }
  }
  if (Math.abs(state.particles.length - desired.length) > 12 || !state.particles.length) {
    state.particles = desired;
  }
}

function drawFrame(now) {
  if (!isSectorViewActive()) {
    state.rafId = null;
    return;
  }
  const d = activeSnapshot();
  const canvas = viewEl?.querySelector("#sf-canvas");
  if (!canvas || !d) {
    state.rafId = requestAnimationFrame(drawFrame);
    return;
  }

  const dt = Math.min(0.05, state.lastFrameAt ? (now - state.lastFrameAt) / 1000 : 0.016);
  state.lastFrameAt = now;

  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = state.canvasWidth || canvas.width / dpr;
  const h = state.canvasHeight || canvas.height / dpr;
  const ctx = canvas.getContext("2d");
  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, w, h);

  const layout = buildLayout(w, h, d);
  syncParticles(layout.ribbons);
  state.hitBoxes = [];

  const activeSec = state.hoveredTarget?.sector || state.selectedSector;

  for (const r of layout.ribbons) {
    const isHighlighted =
      (r.sector && r.sector === activeSec) ||
      (r.symbol && state.hoveredTarget?.symbol === r.symbol);
    const dimmed = activeSec && r.sector && r.sector !== activeSec;

    const midX = (r.x0 + r.x1) / 2;
    ctx.beginPath();
    ctx.moveTo(r.x0, r.y0);
    ctx.bezierCurveTo(midX, r.y0, midX, r.y1, r.x1, r.y1);
    ctx.lineWidth = r.thickness;
    const baseAlpha = dimmed ? 0.08 : isHighlighted ? 0.44 : 0.22;
    ctx.strokeStyle =
      r.kind === "inflow"
        ? `rgba(0, 223, 152, ${baseAlpha})`
        : `rgba(255, 69, 106, ${baseAlpha})`;
    ctx.stroke();
  }

  for (const p of state.particles) {
    const r = layout.ribbons[p.ribbonIdx];
    if (!r) continue;
    p.t = (p.t + dt * (0.16 + (r.intensity || 1) * 0.14)) % 1;
    const midX = (r.x0 + r.x1) / 2;
    const pt = cubicPoint(
      { x: r.x0, y: r.y0 },
      { x: midX, y: r.y0 },
      { x: midX, y: r.y1 },
      { x: r.x1, y: r.y1 },
      p.t,
    );

    const dimmed = activeSec && r.sector && r.sector !== activeSec;
    const alpha = dimmed ? 0.22 : 0.94;
    const radius = r.surge ? 2.6 : 2.0;

    ctx.beginPath();
    ctx.arc(pt.x, pt.y, radius, 0, Math.PI * 2);
    if (r.surge && !dimmed) {
      ctx.shadowColor = r.kind === "inflow" ? "#00df98" : "#ff456a";
      ctx.shadowBlur = 10;
    } else {
      ctx.shadowBlur = 0;
    }
    ctx.fillStyle =
      r.kind === "inflow"
        ? `rgba(0, 223, 152, ${alpha})`
        : `rgba(255, 69, 106, ${alpha})`;
    ctx.fill();
    ctx.shadowBlur = 0;
  }

  ctx.fillStyle = "#00df98";
  ctx.beginPath();
  ctx.roundRect(layout.inSpine.x - 4, layout.inSpine.y, 8, layout.inSpine.h, 4);
  ctx.fill();

  ctx.fillStyle = "#ff456a";
  ctx.beginPath();
  ctx.roundRect(layout.outSpine.x - 4, layout.outSpine.y, 8, layout.outSpine.h, 4);
  ctx.fill();

  ctx.textBaseline = "middle";
  for (const s of layout.secNodes) {
    const isSelected = s.sector === state.selectedSector;
    if (isSelected) {
      ctx.fillStyle = "rgba(255, 255, 255, 0.06)";
      ctx.beginPath();
      ctx.roundRect(6, s.y - layout.secStep / 2 + 1, 268, layout.secStep - 2, 5);
      ctx.fill();
    }

    ctx.font = `${isSelected ? "700" : "600"} 11px "Inter Tight", sans-serif`;
    ctx.fillStyle = "#ffffff";
    ctx.textAlign = "left";
    ctx.fillText(s.sector, s.leftLabelX, s.y);

    if (s.inBarW > 0) {
      ctx.fillStyle = "#00df98";
      ctx.beginPath();
      ctx.roundRect(s.leftBarX, s.y - 6, s.inBarW, 4.5, 2);
      ctx.fill();
      ctx.font = '500 10px "JetBrains Mono", monospace';
      ctx.fillStyle = "#00df98";
      ctx.fillText(fmtShortCr(s.inflowCr, true), s.leftBarX + s.inBarW + 5, s.y - 3.5);
    }

    if (s.outBarW > 0) {
      ctx.fillStyle = "#ff456a";
      ctx.beginPath();
      ctx.roundRect(s.leftBarX, s.y + 1.5, s.outBarW, 4.5, 2);
      ctx.fill();
      ctx.font = '500 10px "JetBrains Mono", monospace';
      ctx.fillStyle = "#ff456a";
      ctx.fillText(fmtShortCr(-s.outflowCr, true), s.leftBarX + s.outBarW + 5, s.y + 4);
    }

    state.hitBoxes.push({
      type: "sector",
      item: s,
      x: 4,
      y: s.y - layout.secStep / 2,
      w: 272,
      h: layout.secStep,
    });
  }

  ctx.textAlign = "left";
  ctx.font = '700 10px "Inter Tight", sans-serif';
  ctx.fillStyle = "#00df98";
  ctx.fillText("● INFLOW", layout.inStockNodes[0]?.x || w * 0.72, layout.rightInHeaderY);
  ctx.font = '700 15px "JetBrains Mono", monospace';
  ctx.fillStyle = "#ffffff";
  ctx.fillText(
    fmtCr(d.summary?.inflowCr),
    layout.inStockNodes[0]?.x || w * 0.72,
    layout.rightInHeaderY + 15,
  );

  for (const st of layout.inStockNodes) {
    ctx.fillStyle = "#00df98";
    ctx.beginPath();
    ctx.arc(st.x, st.y, 3.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.textAlign = "left";
    ctx.font = '600 11px "Inter Tight", sans-serif';
    ctx.fillStyle = "#ffffff";
    ctx.fillText(st.symbol, st.x + 9, st.y);

    ctx.textAlign = "right";
    ctx.font = '500 11px "JetBrains Mono", monospace';
    ctx.fillStyle = "#00df98";
    ctx.fillText(fmtCr(st.netFlowCr, true), st.valX, st.y);

    state.hitBoxes.push({
      type: "stock",
      item: st,
      x: st.x - 8,
      y: st.y - 10,
      w: st.valX - st.x + 16,
      h: 20,
    });
  }

  ctx.textAlign = "left";
  ctx.font = '700 10px "Inter Tight", sans-serif';
  ctx.fillStyle = "#ff456a";
  ctx.fillText("● OUTFLOW", layout.outStockNodes[0]?.x || w * 0.72, layout.rightOutHeaderY);
  ctx.font = '700 15px "JetBrains Mono", monospace';
  ctx.fillStyle = "#ffffff";
  ctx.fillText(
    fmtCr(d.summary?.outflowCr),
    layout.outStockNodes[0]?.x || w * 0.72,
    layout.rightOutHeaderY + 15,
  );

  for (const st of layout.outStockNodes) {
    ctx.fillStyle = "#ff456a";
    ctx.beginPath();
    ctx.arc(st.x, st.y, 3.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.textAlign = "left";
    ctx.font = '600 11px "Inter Tight", sans-serif';
    ctx.fillStyle = "#ffffff";
    ctx.fillText(st.symbol, st.x + 9, st.y);

    ctx.textAlign = "right";
    ctx.font = '500 11px "JetBrains Mono", monospace';
    ctx.fillStyle = "#ff456a";
    ctx.fillText(fmtCr(st.netFlowCr, true), st.valX, st.y);

    state.hitBoxes.push({
      type: "stock",
      item: st,
      x: st.x - 8,
      y: st.y - 10,
      w: st.valX - st.x + 16,
      h: 20,
    });
  }

  ctx.restore();
  state.rafId = requestAnimationFrame(drawFrame);
}

function ensureAnimationLoop() {
  if (!state.rafId && isSectorViewActive()) {
    state.lastFrameAt = 0;
    state.rafId = requestAnimationFrame(drawFrame);
  }
}

function bindCanvasEvents() {
  const canvas = viewEl?.querySelector("#sf-canvas");
  const tooltip = viewEl?.querySelector("#sf-tooltip");
  if (!canvas || !tooltip) return;

  canvas.addEventListener("mousemove", (ev) => {
    const rect = canvas.getBoundingClientRect();
    const x = ev.clientX - rect.left;
    const y = ev.clientY - rect.top;
    const hit = state.hitBoxes.find(
      (b) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h,
    );
    if (!hit) {
      state.hoveredTarget = null;
      tooltip.hidden = true;
      return;
    }

    if (hit.type === "sector") {
      const s = hit.item;
      state.hoveredTarget = { sector: s.sector };
      tooltip.innerHTML = `
        <div class="sf-tooltip-title"><span>${escapeHtml(s.sector)}</span><span>${s.advancers}:${s.decliners}</span></div>
        <div class="sf-tooltip-row"><span>Inflow</span><span class="sf-green">${fmtCr(s.inflowCr, true)}</span></div>
        <div class="sf-tooltip-row"><span>Outflow</span><span class="sf-red">${fmtCr(-s.outflowCr, true)}</span></div>
        <div class="sf-tooltip-row"><span>Net Flow</span><span class="${s.netFlowCr >= 0 ? "sf-green" : "sf-red"}">${fmtCr(s.netFlowCr, true)}</span></div>
        <div class="sf-tooltip-row"><span>Intensity</span><span>${Number(s.volumeIntensity || 1).toFixed(2)}x</span></div>
      `;
    } else {
      const st = hit.item;
      state.hoveredTarget = { symbol: st.symbol };
      tooltip.innerHTML = `
        <div class="sf-tooltip-title"><span>${escapeHtml(st.symbol)}</span><span class="${st.changePct >= 0 ? "sf-green" : "sf-red"}">${st.changePct >= 0 ? "+" : ""}${Number(st.changePct || 0).toFixed(2)}%</span></div>
        <div class="sf-tooltip-row"><span>Sector</span><span>${escapeHtml(st.sector)}</span></div>
        <div class="sf-tooltip-row"><span>Net Flow</span><span class="${st.netFlowCr >= 0 ? "sf-green" : "sf-red"}">${fmtCr(st.netFlowCr, true)}</span></div>
        <div class="sf-tooltip-row"><span>LTP</span><span>₹${Number(st.price || 0).toFixed(2)}</span></div>
      `;
    }

    tooltip.hidden = false;
    tooltip.style.left = `${Math.min(rect.width - 205, Math.max(10, x + 14))}px`;
    tooltip.style.top = `${Math.min(rect.height - 110, Math.max(10, y + 10))}px`;
  });

  canvas.addEventListener("mouseleave", () => {
    state.hoveredTarget = null;
    tooltip.hidden = true;
  });

  canvas.addEventListener("click", (ev) => {
    const rect = canvas.getBoundingClientRect();
    const x = ev.clientX - rect.left;
    const y = ev.clientY - rect.top;
    const hit = state.hitBoxes.find(
      (b) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h,
    );
    if (!hit) return;
    if (hit.type === "sector") {
      state.selectedSector = hit.item.sector;
      state.showAllSectorsStocks = false;
      state.stockFilter.sector = hit.item.sector;
      applySectorDirectionSort(state.stockFilter, hit.item.netFlowCr);
      updateTopSectors(activeSnapshot(), { trackDelta: false });
      renderDrilldown(hit.item);
      viewEl.querySelector("#sf-drilldown")?.scrollIntoView({
        behavior: "smooth",
        block: "start",
      });
    } else if (hit.type === "stock") {
      const fs = flowStore.getState();
      const activeDate = fs.selectedDate || fs.data?.sessionDate || undefined;
      const snap = activeSnapshot();
      const stockQueue = [
        ...(snap?.topInflowStocks || []),
        ...(snap?.topOutflowStocks || []),
      ].map((x) => x.symbol);
      if (window.OrderbookApp?.actions?.openStock) {
        window.OrderbookApp.actions.openStock(hit.item.symbol, {
          date: activeDate,
          symbols: stockQueue.length ? stockQueue : [hit.item.symbol],
          label: "Money Flow",
        });
      } else {
        const proxy = document.createElement("span");
        proxy.dataset.symbol = hit.item.symbol;
        if (activeDate) proxy.dataset.date = activeDate;
        proxy.hidden = true;
        viewEl.appendChild(proxy);
        proxy.click();
        proxy.remove();
      }
    }
  });
}

function handleViewChange() {
  if (isSectorViewActive()) {
    fetchSectorFlow();
    ensureAnimationLoop();
    if (!state.pollTimer) {
      state.pollTimer = setInterval(() => {
        if (isSectorViewActive() && flowStore.getState().replayIdx < 0) {
          fetchSectorFlow();
        }
      }, 5000);
    }
  } else {
    flowStore.stopPlayback({ notify: false });
    if (state.pollTimer) {
      clearInterval(state.pollTimer);
      state.pollTimer = null;
    }
    if (state.rafId) {
      cancelAnimationFrame(state.rafId);
      state.rafId = null;
    }
  }
}

window.addEventListener("orderbook-render", handleViewChange);
window.addEventListener("resize", () => {
  if (isSectorViewActive()) syncCanvasSize();
});

if (isSectorViewActive()) {
  handleViewChange();
}
