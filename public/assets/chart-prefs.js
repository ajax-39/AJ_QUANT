const STORAGE_KEY = "ajax_chart_prefs_v1";

const DEFAULT_PREFS = {
  tf: 10,
  showOB: true,
  obMode: "smc", // "smc" | "engine"
  filterObBySide: true,
  obClearance: false,
  obMax1Pct: false,
  obEmaTouch: false,
  showSR: false,
  showORB: true,
  showPivots: true,
  showEma: false,
  showVolume: true,
  volMode: "delta", // "delta" | "normal"
};

let cachedPrefs = null;

export function getChartPrefs() {
  if (cachedPrefs) return { ...cachedPrefs };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    cachedPrefs = raw ? { ...DEFAULT_PREFS, ...JSON.parse(raw) } : { ...DEFAULT_PREFS };
  } catch {
    cachedPrefs = { ...DEFAULT_PREFS };
  }
  return { ...cachedPrefs };
}

export function setChartPrefs(patch) {
  const next = { ...getChartPrefs(), ...patch };
  cachedPrefs = next;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage errors
  }
  return { ...next };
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
  return `${bar.displayTime} IST  O ${o.toFixed(2)}  H ${h.toFixed(2)}  L ${l.toFixed(2)}  C ${c.toFixed(2)} (${pctStr})${volStr}`;
}

export function renderIndicatorMenuHtml(prefs = getChartPrefs(), { open = false } = {}) {
  const p = { ...DEFAULT_PREFS, ...prefs };
  return `
    <details class="rl-ind-menu" ${open ? "open" : ""}>
      <summary class="rl-btn">Indicators ▾</summary>
      <div class="rl-ind-panel">
        <div class="rl-ind-group">
          <label class="rl-ind-row">
            <input type="checkbox" data-ind-key="showOB" ${p.showOB ? "checked" : ""} />
            <span>OB (Order Block)</span>
          </label>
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
          </div>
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
        <label class="rl-ind-row">
          <input type="checkbox" data-ind-key="showEma" ${p.showEma ? "checked" : ""} />
          <span>EMA (9 / 20)</span>
          <span class="rl-muted" style="font-size:10px;display:inline-flex;align-items:center;gap:4px;margin-left:auto">
            <span style="color:#00ffff">9</span><span>/</span><span style="color:#ffff00">20</span>
          </span>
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
