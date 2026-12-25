import { createStockChart } from "./chart-loader.js";

const modalState = {
  date: "",
  queue: [],
  index: -1,
  summary: null,
  tf: 10,
  showOB: true,
  obMode: "smc",
  filterObBySide: true,
  showSR: false,
  showORB: true,
  showPivots: true,
  chart: null,
  backdrop: null,
  keyBound: false,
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
  modalState.backdrop?.remove();
  modalState.backdrop = null;
  modalState.summary = null;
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
    modalState.backdrop.addEventListener("click", (e) => {
      if (e.target === modalState.backdrop) closeModal();
    });
    document.body.appendChild(modalState.backdrop);
  }

  const sum = modalState.summary;
  const item = modalState.queue[modalState.index] || {};
  const titleSym = sum?.symbol || item.sym || "—";
  const titleDate = sum?.date || modalState.date || "—";

  modalState.chart?.remove();
  modalState.chart = null;

  modalState.backdrop.innerHTML = `
    <div class="rl-modal">
      <div class="rl-card-head">
        <div class="rl-group">
          ${
            modalState.queue.length > 1
              ? `<button type="button" id="rl-home-prev" class="rl-btn" ${modalState.index <= 0 ? "disabled" : ""} title="Previous stock">‹</button>
                 <span class="rl-muted" style="font-size:11px">${modalState.index + 1}/${modalState.queue.length}</span>
                 <button type="button" id="rl-home-next" class="rl-btn" ${modalState.index >= modalState.queue.length - 1 ? "disabled" : ""} title="Next stock">›</button>`
              : ""
          }
          <span><b>${titleSym}</b> (${titleDate})</span>
          ${[1, 5, 10, 15, 30]
            .map(
              (tf) =>
                `<button type="button" class="rl-btn ${modalState.tf === tf ? "active" : ""}" data-hm-tf="${tf}">${tf}M</button>`,
            )
            .join("")}
          <label class="rl-chip ${modalState.showOB ? "active" : ""}">
            <input type="checkbox" id="rl-home-ob" ${modalState.showOB ? "checked" : ""} /> OB
          </label>
          <select id="rl-home-ob-mode" class="rl-select" style="padding:2px 6px;font-size:11px" title="OB Detection Mode (SMC OB works on 10M/15M)">
            <option value="smc" ${modalState.obMode === "smc" ? "selected" : ""}>SMC OB</option>
            <option value="engine" ${modalState.obMode === "engine" ? "selected" : ""}>Engine OB</option>
          </select>
          ${modalState.showOB && modalState.obMode === "smc" && modalState.tf !== 10 && modalState.tf !== 15 ? '<span class="rl-muted" style="font-size:11px">(10M/15M only)</span>' : ""}
          <label class="rl-chip ${modalState.filterObBySide ? "active" : ""}" title="Show only OBs matching chart direction">
            <input type="checkbox" id="rl-home-ob-side" ${modalState.filterObBySide ? "checked" : ""} /> Side OB
          </label>
          <label class="rl-chip ${modalState.showSR ? "active" : ""}">
            <input type="checkbox" id="rl-home-sr" ${modalState.showSR ? "checked" : ""} /> S/R
          </label>
          <label class="rl-chip ${modalState.showORB ? "active" : ""}">
            <input type="checkbox" id="rl-home-orb" ${modalState.showORB ? "checked" : ""} /> ORB
          </label>
          <label class="rl-chip ${modalState.showPivots ? "active" : ""}" title="Show Traditional Pivot Points (Bias-filtered)">
            <input type="checkbox" id="rl-home-pivots" ${modalState.showPivots ? "checked" : ""} /> Pivots
          </label>
        </div>
        <div class="rl-group">
          <span id="rl-home-tooltip" class="rl-muted" style="font-size:11px;font-family:monospace">Hover chart for OHLC</span>
          <button type="button" id="rl-home-close" class="rl-btn">✕ Close</button>
        </div>
      </div>
      <div id="rl-home-chart" class="tradingview-chart" style="width:100%;height:460px">
        ${sum?.bars?.length ? "" : '<div class="rl-empty">Loading chart…</div>'}
      </div>
    </div>
  `;

  const el = modalState.backdrop;
  el.querySelector("#rl-home-close")?.addEventListener("click", closeModal);
  el.querySelector("#rl-home-prev")?.addEventListener("click", () => stepQueue(-1));
  el.querySelector("#rl-home-next")?.addEventListener("click", () => stepQueue(1));
  el.querySelectorAll("[data-hm-tf]").forEach((btn) =>
    btn.addEventListener("click", () => {
      modalState.tf = Number(btn.dataset.hmTf) || 5;
      renderModal();
    }),
  );
  el.querySelector("#rl-home-ob")?.addEventListener("change", (e) => {
    modalState.showOB = e.target.checked;
    renderModal();
  });
  el.querySelector("#rl-home-ob-mode")?.addEventListener("change", (e) => {
    modalState.obMode = e.target.value || "smc";
    renderModal();
  });
  el.querySelector("#rl-home-ob-side")?.addEventListener("change", (e) => {
    modalState.filterObBySide = e.target.checked;
    renderModal();
  });
  el.querySelector("#rl-home-sr")?.addEventListener("change", (e) => {
    modalState.showSR = e.target.checked;
    renderModal();
  });
  el.querySelector("#rl-home-orb")?.addEventListener("change", (e) => {
    modalState.showORB = e.target.checked;
    renderModal();
  });
  el.querySelector("#rl-home-pivots")?.addEventListener("change", (e) => {
    modalState.showPivots = e.target.checked;
    renderModal();
  });

  const chartEl = el.querySelector("#rl-home-chart");
  if (chartEl && sum?.available && sum.bars?.length) {
    const tipEl = el.querySelector("#rl-home-tooltip");
    const chart = createStockChart(chartEl, {
      onHover: (b) => {
        if (!tipEl) return;
        if (!b) {
          tipEl.textContent = "Hover chart for OHLC";
          return;
        }
        tipEl.textContent = `${b.displayTime} IST  O ${Number(b.open).toFixed(2)}  H ${Number(b.high).toFixed(2)}  L ${Number(b.low).toFixed(2)}  C ${Number(b.close).toFixed(2)}`;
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
      confluenceMarkers: sum.confluence4Events || [],
      allFourMarker: sum.allFourMarker || null,
    };
    chart.update(chartStock, {
      timeframe: modalState.tf,
      showVWAP: true,
      showZones: modalState.showOB,
      obMode: modalState.obMode,
      filterObBySide: modalState.filterObBySide,
      showLevels: modalState.showSR,
      showOrb: modalState.showORB,
      showPivots: modalState.showPivots,
      showVolume: chartStock.bars.some((b) => b.volume > 0),
    });
  }
}

async function loadAndRender(item) {
  modalState.summary = null;
  renderModal();
  try {
    const url = `/api/replay/summary?date=${encodeURIComponent(modalState.date)}&symbol=${encodeURIComponent(item.sym)}`;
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
  loadAndRender(modalState.queue[modalState.index]);
}
