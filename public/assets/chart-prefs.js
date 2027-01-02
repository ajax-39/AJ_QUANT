const STORAGE_KEY = "ajax_chart_prefs_v1";

const DEFAULT_PREFS = {
  tf: 10,
  showOB: true,
  showObScore: false,
  obMode: "smc", // "smc" | "engine"
  filterObBySide: true,
  showSR: false,
  showORB: true,
  showPivots: true,
  showCisd: true,
  showVWAP: true,
  showEma: false,
  showRange: true,
  niftyShowVWAP: false,
  niftyShowEma: false,
  showVolume: true,
  volMode: "delta", // "delta" | "normal"
};

// Active OB sub-filters from Filters menu stay in-memory only (always OFF by default on page load)
const activeObSubFilters = {
  obClearance: false,
  obMax1Pct: false,
  obEmaTouch: false,
};

let cachedPrefs = null;

export function getChartPrefs() {
  if (!cachedPrefs) {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      delete parsed.obClearance;
      delete parsed.obMax1Pct;
      delete parsed.obEmaTouch;
      cachedPrefs = { ...DEFAULT_PREFS, ...parsed };
    } catch {
      cachedPrefs = { ...DEFAULT_PREFS };
    }
  }
  return { ...cachedPrefs, ...activeObSubFilters };
}

export function setChartPrefs(patch) {
  const { obClearance, obMax1Pct, obEmaTouch, ...persistedPatch } = patch || {};
  if (obClearance !== undefined) activeObSubFilters.obClearance = Boolean(obClearance);
  if (obMax1Pct !== undefined) activeObSubFilters.obMax1Pct = Boolean(obMax1Pct);
  if (obEmaTouch !== undefined) activeObSubFilters.obEmaTouch = Boolean(obEmaTouch);

  const cur = getChartPrefs();
  const nextPersisted = { ...DEFAULT_PREFS };
  for (const k of Object.keys(DEFAULT_PREFS)) {
    nextPersisted[k] = k in persistedPatch ? persistedPatch[k] : cur[k];
  }
  cachedPrefs = nextPersisted;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(nextPersisted));
  } catch {
    // Ignore storage errors
  }
  return { ...nextPersisted, ...activeObSubFilters };
}

export function formatCompactVol(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return "0";
  if (n >= 1e7) return `${(n / 1e7).toFixed(2)}Cr`;
  if (n >= 1e5) return `${(n / 1e5).toFixed(2)}L`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
  return String(Math.round(n));
}

export function formatHoverOhlc(bar) {
  if (!bar) return "Hover chart for OHLC";
  const o = Number(bar.open);
  const h = Number(bar.high);
  const l = Number(bar.low);
  const c = Number(bar.close);
  const pct = o > 0 ? ((c - o) / o) * 100 : 0;
  const pctStr = `${pct >= 0 ? "+" : ""}${pct.toFixed(2)}%`;
  const volStr = bar.volume != null ? ` · Vol ${formatCompactVol(bar.volume)}` : "";
  return `${bar.isDaily ? bar.displayTime : `${bar.displayTime} IST`}  O ${o.toFixed(2)}  H ${h.toFixed(2)}  L ${l.toFixed(2)}  C ${c.toFixed(2)} (${pctStr})${volStr}`;
}

export function formatHoverOhlcHtml(bar) {
  if (!bar) return "Hover chart for OHLC";
  const o = Number(bar.open);
  const h = Number(bar.high);
  const l = Number(bar.low);
  const c = Number(bar.close);
  const pct = o > 0 ? ((c - o) / o) * 100 : 0;
  const pctStr = `${pct >= 0 ? "+" : ""}${pct.toFixed(2)}%`;
  const cls = pct >= 0 ? "positive" : "negative";
  const volStr = bar.volume != null ? ` · Vol ${formatCompactVol(bar.volume)}` : "";
  const dt = String(bar.isDaily ? bar.displayTime : `${bar.displayTime} IST`).replace(/&/g, "&amp;").replace(/</g, "&lt;");
  return `${dt}  O ${o.toFixed(2)}  H ${h.toFixed(2)}  L ${l.toFixed(2)}  C ${c.toFixed(2)} <span class="${cls}" style="font-weight:700">(${pctStr})</span>${volStr}`;
}

export function renderIndicatorMenuHtml(prefs = getChartPrefs(), { open = false, isNifty = false } = {}) {
  const p = { ...DEFAULT_PREFS, ...prefs };
  const smcDisabled = !(p.showOB && (p.obMode || "smc") === "smc");
  const vwapKey = isNifty ? "niftyShowVWAP" : "showVWAP";
  const vwapChecked = isNifty ? Boolean(p.niftyShowVWAP) : p.showVWAP !== false;
  const emaKey = isNifty ? "niftyShowEma" : "showEma";
  const emaChecked = isNifty ? Boolean(p.niftyShowEma) : Boolean(p.showEma);
  return `
    <details class="rl-ind-menu" ${open ? "open" : ""}>
      <summary class="rl-btn">Indicators ▾</summary>
      <div class="rl-ind-panel">
        <div class="rl-ind-group">
          <label class="rl-ind-row">
            <input type="checkbox" data-ind-key="showOB" ${p.showOB ? "checked" : ""} />
            <span>OB (Order Block)</span>
          </label>
          <details class="rl-ind-sub-details">
            <summary class="rl-ind-sub-summary">OB Subfilter ▾</summary>
            <div class="rl-ind-sub ${p.showOB ? "" : "disabled"}">
              <label class="rl-ind-subrow">
                <span>Type</span>
                <select class="rl-select rl-ind-sel" data-ind-key="obMode" ${p.showOB ? "" : "disabled"}>
                  <option value="smc" ${p.obMode === "smc" ? "selected" : ""}>SMC OB</option>
                  <option value="engine" ${p.obMode === "engine" ? "selected" : ""}>Engine OB</option>
                </select>
              </label>
              <label class="rl-ind-subrow">
                <input type="checkbox" data-ind-key="filterObBySide" ${p.filterObBySide ? "checked" : ""} ${p.showOB ? "" : "disabled"} />
                <span>Side OB only</span>
              </label>
              <label class="rl-ind-subrow" title="Highlight OB candles where next active level (PDHL, ORB, Pivot) is at least 1% away">
                <input type="checkbox" data-ind-key="obClearance" ${p.obClearance ? "checked" : ""} ${smcDisabled ? "disabled" : ""} />
                <span>Next Level ≥ 1%</span>
              </label>
              <label class="rl-ind-subrow" title="Highlight only OB candles with candle % change ≤ 1%">
                <input type="checkbox" data-ind-key="obMax1Pct" ${p.obMax1Pct ? "checked" : ""} ${smcDisabled ? "disabled" : ""} />
                <span>OB Candle ≤ 1%</span>
              </label>
              <label class="rl-ind-subrow" title="Highlight OB candles where any involved OB candle touches 9 EMA or 20 EMA">
                <input type="checkbox" data-ind-key="obEmaTouch" ${p.obEmaTouch ? "checked" : ""} ${smcDisabled ? "disabled" : ""} />
                <span>EMA (9/20) Touch</span>
              </label>
              <label class="rl-ind-subrow" title="Show bottom-right OB Score table rating every OB formed (0/3 to 3/3)">
                <input type="checkbox" data-ind-key="showObScore" ${p.showObScore ? "checked" : ""} ${smcDisabled ? "disabled" : ""} />
                <span>OB Score</span>
              </label>
            </div>
          </details>
        </div>
        <label class="rl-ind-row">
          <input type="checkbox" data-ind-key="showSR" ${p.showSR ? "checked" : ""} />
          <span>S/R Levels</span>
        </label>
        <label class="rl-ind-row">
          <input type="checkbox" data-ind-key="showORB" ${p.showORB ? "checked" : ""} />
          <span>ORB (30M / 1H)</span>
        </label>
        <label class="rl-ind-row">
          <input type="checkbox" data-ind-key="showPivots" ${p.showPivots ? "checked" : ""} />
          <span>Pivots (Traditional)</span>
        </label>
        <label class="rl-ind-row" title="Change in State of Delivery — active on 1M / 5M charts">
          <input type="checkbox" data-ind-key="showCisd" ${p.showCisd !== false ? "checked" : ""} />
          <span>CISD (≤5M)</span>
          <span class="rl-muted" style="font-size:10px;display:inline-flex;align-items:center;gap:4px;margin-left:auto">
            <span style="color:#00ffff">▲</span><span style="color:#f8bbd0">▼</span>
          </span>
        </label>
        <label class="rl-ind-row">
          <input type="checkbox" data-ind-key="${vwapKey}" ${vwapChecked ? "checked" : ""} />
          <span>VWAP</span>
          <span class="rl-muted" style="font-size:10px;margin-left:auto;color:#ec4899">―</span>
        </label>
        <label class="rl-ind-row">
          <input type="checkbox" data-ind-key="${emaKey}" ${emaChecked ? "checked" : ""} />
          <span>EMA (9 / 20)</span>
          <span class="rl-muted" style="font-size:10px;display:inline-flex;align-items:center;gap:4px;margin-left:auto">
            <span style="color:#00ffff">9</span><span>/</span><span style="color:#ffff00">20</span>
          </span>
        </label>
        <label class="rl-ind-row" title="1D Consolidation Box &amp; Symmetrical Triangle (AJAX_Range)">
          <input type="checkbox" data-ind-key="showRange" ${p.showRange !== false ? "checked" : ""} />
          <span>Range</span>
        </label>
        <div class="rl-ind-group">
          <label class="rl-ind-row">
            <input type="checkbox" data-ind-key="showVolume" ${p.showVolume ? "checked" : ""} />
            <span>Volume</span>
          </label>
          <div class="rl-ind-sub ${p.showVolume ? "" : "disabled"}">
            <label class="rl-ind-subrow">
              <span>Mode</span>
              <select class="rl-select rl-ind-sel" data-ind-key="volMode" ${p.showVolume ? "" : "disabled"}>
                <option value="delta" ${p.volMode === "delta" ? "selected" : ""}>Vol Delta</option>
                <option value="normal" ${p.volMode === "normal" ? "selected" : ""}>Normal Vol</option>
              </select>
            </label>
          </div>
        </div>
      </div>
    </details>
  `;
}

export function bindIndicatorMenu(container, onChange) {
  if (!container) return;
  container.querySelectorAll("[data-ind-key]").forEach((el) => {
    el.addEventListener("change", (e) => {
      const key = el.dataset.indKey;
      const val = el.type === "checkbox" ? Boolean(e.target.checked) : e.target.value;
      const next = setChartPrefs({ [key]: val });
      onChange?.(next);
    });
  });
}
