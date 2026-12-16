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
  config: null,
  status: null,
  metricsCatalog: {},
  selectedDate: "",
  activeTab: "board", // "board" | "cross" | "timeline" | "backtest"
  engine: "orderblock",
  mode: "simplified", // "simplified" | "detailed"
  stepMinutes: 1, // 1 | 5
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
  backtestData: null,
  backtestSubTab: "signals",
  backtestConfluence: 1,
  backtestSide: "BOTH",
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
    if (state.checkpointIdx >= state.checkpoints.length - 1) {
      stopPlayback();
      render();
      return;
    }
    state.checkpointIdx++;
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
  state.config = datesRes.config || {};
  state.metricsCatalog = datesRes.metricsCatalog || {};
  state.status = statusRes;

  // Initialize default timeline params (simplified metrics per engine)
  for (const e of ENGINES) {
    if (!state.timelineParams[e]) {
      const defs = state.metricsCatalog[e] || [];
      state.timelineParams[e] = new Set(defs.filter((d) => d.simplified).map((d) => d.key));
    }
  }

  if (!state.selectedDate && state.dates.length) {
    state.selectedDate = state.dates[0];
  }
}

async function loadSession(date) {
  if (!date) return;
  stopPlayback();
  state.selectedDate = date;
  const meta = await apiJson(`/api/replay/session?date=${encodeURIComponent(date)}`);
  state.symbols = meta.symbols || [];
  if (!state.timelineSymbol && state.symbols.length) {
    state.timelineSymbol = state.symbols[0];
  }
  state.checkpointIdx = 0;
  await loadCurrentViewData();
}

async function loadCurrentViewData() {
  if (!state.selectedDate) return;
  if (state.activeTab === "board") {
    const res = await apiJson(
      `/api/replay/checkpoint?date=${encodeURIComponent(state.selectedDate)}&engine=${encodeURIComponent(state.engine)}&index=${state.checkpointIdx}&step=${state.stepMinutes}&topN=${state.topN}&search=${encodeURIComponent(state.search)}`,
    );
    state.boardData = res;
    state.checkpoints = res.checkpoints || [];
    state.checkpointIdx = res.index || 0;
  } else if (state.activeTab === "cross") {
    const hhmm = state.checkpoints[state.checkpointIdx]?.hhmm || "";
    const res = await apiJson(
      `/api/replay/cross-engine?date=${encodeURIComponent(state.selectedDate)}&hhmm=${encodeURIComponent(hhmm)}&topN=${state.topN}`,
    );
    state.crossData = res;
  } else if (state.activeTab === "timeline" && state.timelineSymbol) {
    const res = await apiJson(
      `/api/replay/timeline?date=${encodeURIComponent(state.selectedDate)}&symbol=${encodeURIComponent(state.timelineSymbol)}&engines=${encodeURIComponent(state.timelineEngines.join(","))}&step=${state.stepMinutes}`,
    );
    state.timelineData = res;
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
    }),
  });
  state.backtestData = res;
  state.notice = "";
  render();
}

function renderBoardColumn(rows, side, total) {
  const isBull = side === "BULL";
  const allDefs = state.metricsCatalog[state.engine] || [];
  const visibleDefs =
    state.mode === "simplified" ? allDefs.filter((d) => d.simplified) : allDefs;

  return `
    <div class="rl-card">
      <div class="rl-card-head ${isBull ? "bull" : "bear"}">
        <span>${isBull ? "▲ Bullish Leaders" : "▼ Bearish Leaders"}</span>
        <span class="rl-badge">Showing ${rows.length} of ${total}</span>
      </div>
      <div class="rl-table-wrap">
        <table class="rl-table">
          <thead>
            <tr>
              <th>#</th>
              <th>Δ</th>
              <th>Symbol</th>
              <th>Score</th>
              <th>Price</th>
              <th>Chg%</th>
              ${visibleDefs.map((d) => `<th>${d.label}</th>`).join("")}
            </tr>
          </thead>
          <tbody>
            ${
              rows.length
                ? rows
                    .map(
                      (r) => `
                  <tr>
                    <td><b>${r.rank}</b></td>
                    <td>${fmtDelta(r.rankDelta)}</td>
                    <td><button class="rl-sym-link" data-sym="${r.symbol}">${r.symbol}</button></td>
                    <td><b>${r.score}</b></td>
                    <td>${Number(r.price).toFixed(2)}</td>
                    <td>${fmtPct(r.changePct)}</td>
                    ${visibleDefs
                      .map((d) => `<td>${fmtVal(r.m?.[d.key], d.format)}</td>`)
                      .join("")}
                  </tr>`,
                    )
                    .join("")
                : `<tr><td colspan="${6 + visibleDefs.length}" class="rl-empty">No matching stocks at this timestamp.</td></tr>`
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
  const conf = data.confluence || [];
  return `
    <div class="rl-card">
      <div class="rl-card-head">
        <span>Multi-Engine Confluence (Top ${data.topN} Agreement @ ${data.hhmm || "—"})</span>
        <span class="rl-badge good">${conf.length} Confluence Stocks</span>
      </div>
      <div class="rl-table-wrap">
        <table class="rl-table">
          <thead>
            <tr>
              <th>Symbol</th>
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
                    <td><span class="${c.side === "BULL" ? "rl-pos" : "rl-neg"}">${c.side}</span></td>
                    <td><b>${c.count}/4</b></td>
                    <td>#${c.avgRank}</td>
                    <td>${fmtPct(c.changePct)}</td>
                    ${ENGINES.map((e) => {
                      const info = c.engines[e];
                      return info
                        ? `<td>#${info.rank} <span class="rl-muted">(${info.score})</span></td>`
                        : `<td class="rl-muted">—</td>`;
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
                <thead><tr><th>Side</th><th>#</th><th>Symbol</th><th>Score</th><th>Chg%</th></tr></thead>
                <tbody>
                  ${(eng.bullish || [])
                    .map(
                      (s) =>
                        `<tr><td class="rl-pos">▲</td><td>${s.rank}</td><td><button class="rl-sym-link" data-sym="${s.symbol}">${s.symbol}</button></td><td>${s.score}</td><td>${fmtPct(s.changePct)}</td></tr>`,
                    )
                    .join("")}
                  ${(eng.bearish || [])
                    .map(
                      (s) =>
                        `<tr><td class="rl-neg">▼</td><td>${s.rank}</td><td><button class="rl-sym-link" data-sym="${s.symbol}">${s.symbol}</button></td><td>${s.score}</td><td>${fmtPct(s.changePct)}</td></tr>`,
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

function renderTimelineView() {
  const tl = state.timelineData;
  const rows = tl?.timeline || [];
  const activeEngines = state.timelineEngines;

  return `
    <div class="rl-bar">
      <div class="rl-group">
        <span class="rl-label">Stock:</span>
        <select id="rl-tl-symbol" class="rl-select">
          ${state.symbols.map((s) => `<option value="${s}" ${s === state.timelineSymbol ? "selected" : ""}>${s}</option>`).join("")}
        </select>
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

    <div class="rl-bar">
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
    </div>

    <div class="rl-card">
      <div class="rl-card-head">
        <span>${state.timelineSymbol || "—"} — Cross-Engine Timeline (${state.stepMinutes}m)</span>
        <span class="rl-badge">${rows.length} intervals</span>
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
                ? rows
                    .map(
                      (r) => `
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
                          return `<td class="rl-muted">—</td><td class="rl-muted">—</td>${defs.map(() => `<td class="rl-muted">—</td>`).join("")}`;
                        }
                        const sideCls = info.side === "BULL" ? "rl-pos" : "rl-neg";
                        return `
                          <td><span class="${sideCls}">${info.side === "BULL" ? "▲" : "▼"}#${info.rank}</span> ${fmtDelta(info.rankDelta)}</td>
                          <td><b>${info.score}</b></td>
                          ${defs.map((d) => `<td>${fmtVal(info.m?.[d.key], d.format)}</td>`).join("")}
                        `;
                      })
                      .join("")}
                  </tr>`,
                    )
                    .join("")
                : `<tr><td colspan="12" class="rl-empty">No timeline data for ${state.timelineSymbol}.</td></tr>`
            }
          </tbody>
        </table>
      </div>
    </div>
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
        <button id="rl-bt-run" class="rl-btn primary">Run Backtest</button>
      </div>
      <div class="rl-group">
        <button class="rl-btn ${state.backtestSubTab === "signals" ? "active" : ""}" data-bt-sub="signals">Forward Returns</button>
        <button class="rl-btn ${state.backtestSubTab === "persistence" ? "active" : ""}" data-bt-sub="persistence">Rank Persistence</button>
        <button class="rl-btn ${state.backtestSubTab === "movers" ? "active" : ""}" data-bt-sub="movers">Rapid Movers (▲10+)</button>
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
        <div class="rl-table-wrap">
          ${
            state.backtestSubTab === "signals"
              ? `
            <table class="rl-table">
              <thead><tr><th>Time</th><th>Symbol</th><th>Side</th><th>#</th><th>Score</th><th>Entry</th><th>+5m</th><th>+15m</th><th>+30m</th><th>+60m</th><th>End</th><th>MFE</th><th>MAE</th></tr></thead>
              <tbody>
                ${(bt.signals || [])
                  .map(
                    (x) => `
                  <tr>
                    <td>${x.timeIst}</td>
                    <td><button class="rl-sym-link" data-sym="${x.symbol}">${x.symbol}</button></td>
                    <td class="${x.side === "BULL" ? "rl-pos" : "rl-neg"}">${x.side}</td>
                    <td>${x.rank}</td>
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
              <thead><tr><th>Symbol</th><th>Side</th><th>Minutes in Top ${bt.topN}</th><th>Best Rank</th><th>First Seen</th><th>Last Seen</th></tr></thead>
              <tbody>
                ${(bt.persistence || [])
                  .map(
                    (p) => `
                  <tr>
                    <td><button class="rl-sym-link" data-sym="${p.symbol}">${p.symbol}</button></td>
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
              <thead><tr><th>Time</th><th>Symbol</th><th>Side</th><th>New Rank</th><th>1m Jump</th><th>Score</th><th>Chg%</th></tr></thead>
              <tbody>
                ${(bt.rapidMovers || [])
                  .map(
                    (m) => `
                  <tr>
                    <td>${m.timeIst}</td>
                    <td><button class="rl-sym-link" data-sym="${m.symbol}">${m.symbol}</button></td>
                    <td class="${m.side === "BULL" ? "rl-pos" : "rl-neg"}">${m.side}</td>
                    <td>#${m.rank}</td>
                    <td class="rl-delta-up">▲+${m.jump}</td>
                    <td>${m.score}</td>
                    <td>${fmtPct(m.changePct)}</td>
                  </tr>`,
                  )
                  .join("")}
              </tbody>
            </table>`
          }
        </div>
      </div>`
        : `<div class="rl-empty">Click <b>Run Backtest</b> to evaluate forward returns, 1m MFE/MAE, persistence, and rapid movers.</div>`
    }
  `;
}

function render() {
  const root = document.getElementById("replay-view");
  if (!root) return;

  const cfg = state.config || { autoRecord: true };
  const storageMb = state.status?.storage?.mb ?? 0;
  const currentCp = state.checkpoints[state.checkpointIdx];

  root.innerHTML = `
    <div class="rl-shell">
      <div class="rl-bar">
        <div class="rl-group">
          <span class="rl-label">Date:</span>
          <select id="rl-date" class="rl-select">
            ${
              state.dates.length
                ? state.dates.map((d) => `<option value="${d}" ${d === state.selectedDate ? "selected" : ""}>${d}</option>`).join("")
                : `<option value="">No snapshots yet</option>`
            }
          </select>
          <button id="rl-load" class="rl-btn primary">Load</button>
          <button id="rl-refresh" class="rl-btn">↻</button>
          <label class="rl-chip ${cfg.autoRecord ? "active" : ""}">
            <input type="checkbox" id="rl-autorecord" ${cfg.autoRecord ? "checked" : ""} />
            Auto-Record (1m, 09:15–12:00)
          </label>
          <span class="rl-badge">${storageMb} MB</span>
          <button id="rl-capture-now" class="rl-btn">Capture Snapshot Now</button>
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

      <div class="rl-bar">
        <div class="rl-tabs">
          <button class="rl-btn ${state.activeTab === "board" ? "active" : ""}" data-tab="board">Replay Board</button>
          <button class="rl-btn ${state.activeTab === "cross" ? "active" : ""}" data-tab="cross">Cross-Engine Matrix</button>
          <button class="rl-btn ${state.activeTab === "timeline" ? "active" : ""}" data-tab="timeline">Stock Timeline</button>
          <button class="rl-btn ${state.activeTab === "backtest" ? "active" : ""}" data-tab="backtest">Backtest Audit</button>
        </div>
        <div class="rl-group">
          ${
            state.activeTab === "board"
              ? `
            <input id="rl-search" class="rl-input" placeholder="Filter symbol..." value="${state.search}" />
            <button id="rl-mode-simp" class="rl-btn ${state.mode === "simplified" ? "active" : ""}">Simplified</button>
            <button id="rl-mode-det" class="rl-btn ${state.mode === "detailed" ? "active" : ""}">Detailed (10 pts)</button>
          `
              : ""
          }
          ${state.notice ? `<span class="rl-badge good">${state.notice}</span>` : ""}
        </div>
      </div>

      ${
        (state.activeTab === "board" || state.activeTab === "cross") && state.checkpoints.length
          ? `
        <div class="rl-scrubber">
          <button id="rl-first" class="rl-btn">⏮</button>
          <button id="rl-prev" class="rl-btn">◀</button>
          <button id="rl-play" class="rl-btn primary">${state.playing ? "⏸ Pause" : "▶ Play"}</button>
          <button id="rl-next" class="rl-btn">▶</button>
          <button id="rl-last" class="rl-btn">⏭</button>
          <input id="rl-slider" class="rl-slider" type="range" min="0" max="${Math.max(0, state.checkpoints.length - 1)}" value="${state.checkpointIdx}" />
          <span class="rl-time">${currentCp?.timeIst || "—"}</span>
          <span class="rl-badge">${state.checkpointIdx + 1} / ${state.checkpoints.length}</span>
          <select id="rl-speed" class="rl-select">
            ${[1, 2, 5, 10].map((sp) => `<option value="${sp}" ${sp === state.playSpeed ? "selected" : ""}>${sp}x</option>`).join("")}
          </select>
        </div>`
          : ""
      }

      ${
        state.activeTab === "board"
          ? state.boardData && state.checkpoints.length
            ? `<div class="rl-grid-2">
                ${renderBoardColumn(state.boardData.bullish || [], "BULL", state.boardData.totalBullish || 0)}
                ${renderBoardColumn(state.boardData.bearish || [], "BEAR", state.boardData.totalBearish || 0)}
              </div>`
            : `<div class="rl-empty">No snapshots loaded. Click <b>Capture Snapshot Now</b> during or after market load, or select a recorded date.</div>`
          : state.activeTab === "cross"
            ? renderCrossEngineView()
            : state.activeTab === "timeline"
              ? renderTimelineView()
              : renderBacktestView()
      }
    </div>
  `;

  bindEvents(root);
}

function bindEvents(root) {
  root.querySelector("#rl-load")?.addEventListener("click", async () => {
    const date = root.querySelector("#rl-date")?.value;
    if (date) {
      await loadSession(date);
      render();
    }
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

  // Jump to Stock Timeline when clicking any symbol
  root.querySelectorAll("[data-sym]").forEach((btn) =>
    btn.addEventListener("click", async () => {
      stopPlayback();
      state.timelineSymbol = btn.dataset.sym;
      state.activeTab = "timeline";
      await loadCurrentViewData();
      render();
    }),
  );

  // Timeline controls
  root.querySelector("#rl-tl-symbol")?.addEventListener("change", async (e) => {
    state.timelineSymbol = e.target.value;
    await loadCurrentViewData();
    render();
  });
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
  root.querySelector("#rl-bt-run")?.addEventListener("click", runBacktest);
  root.querySelectorAll("[data-bt-sub]").forEach((btn) =>
    btn.addEventListener("click", () => {
      state.backtestSubTab = btn.dataset.btSub;
      render();
    }),
  );
}

export async function initReplayLab() {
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
