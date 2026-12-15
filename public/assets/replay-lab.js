/* Replay Lab UI Controller — AJAX_QUANT pattern with Bullish/Bearish split columns */

const METRICS = [
  { id: "change", label: "Chg%", def: true, val: (s) => fmtPct(s.change) },
  {
    id: "dirStr",
    label: "Dir Str",
    def: true,
    val: (s) =>
      s.directionalStrength != null ? num(s.directionalStrength, 2) + "x" : "—",
  },
  { id: "eff", label: "Eff (ER)", def: true, val: (s) => num(s.efficiency, 2) },
  {
    id: "rvol",
    label: "Rel Vol",
    def: true,
    val: (s) => num(s.relativeVolume, 2) + "x",
  },
  {
    id: "zone",
    label: "OB Zone",
    def: true,
    val: (s) =>
      s.zone ? `${num(s.zone.low, 1)}–${num(s.zone.high, 1)}` : "No OB",
  },
  { id: "price", label: "LTP", def: false, val: (s) => "₹" + num(s.price, 2) },
  { id: "vwap", label: "VWAP", def: false, val: (s) => "₹" + num(s.vwap, 2) },
  { id: "atr", label: "ATR", def: false, val: (s) => num(s.atr, 2) },
  {
    id: "rr",
    label: "R:R",
    def: false,
    val: (s) => (s.rr ? num(s.rr, 1) + "x" : "—"),
  },
];

const state = {
  mounted: false,
  dates: [],
  baselines: [],
  config: { autoRecord: true, retentionDays: 60 },
  storage: { mb: 0, tapeFiles: 0, baselineFiles: 0 },
  recorder: null,
  loaded: false,
  date: "",
  checkpoints: [],
  currentIndex: 0,
  playing: false,
  playTimer: null,
  speed: 10,
  limit: 5,
  engine: "orderblock",
  search: "",
  lastResult: null,
  prevRanks: { bull: {}, bear: {} },
  selectedMetrics: METRICS.filter((m) => m.def)
    .slice(0, 5)
    .map((m) => m.id),
  audit: null,
};

function $(id) {
  return document.getElementById(id);
}

function esc(s) {
  return String(s == null ? "" : s).replace(
    /[&<>"']/g,
    (c) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[c],
  );
}

function num(v, d = 2) {
  const n = Number(v);
  return Number.isFinite(n) ? n.toFixed(d) : "—";
}

function fmtPct(v) {
  if (v === null || v === undefined || Number.isNaN(Number(v))) return "—";
  const n = Number(v);
  const cls = n >= 0 ? "replay-bull-txt" : "replay-bear-txt";
  return `<span class="${cls}">${n >= 0 ? "+" : ""}${n.toFixed(2)}%</span>`;
}

async function apiJson(url, opts = {}) {
  const res = await fetch(url, {
    credentials: "same-origin",
    headers: opts.body ? { "Content-Type": "application/json" } : undefined,
    ...opts,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

function renderShell() {
  const root = $("replay-view");
  if (!root || state.mounted) return;
  state.mounted = true;

  root.innerHTML = `
    <div class="replay-lab-shell">
      <div class="replay-toolbar">
        <div class="replay-toolbar-group">
          <span class="replay-label">Tape Date</span>
          <select id="rl-date-select" class="replay-select"></select>
          <button id="rl-load-btn" class="replay-btn primary" type="button">Load Tape</button>
          <button id="rl-refresh-dates" class="replay-btn" type="button" title="Refresh available tapes">↻</button>
        </div>
        <div class="replay-toolbar-group">
          <label class="replay-metric-chip" title="Automatically record live market ticks (09:15–15:30 IST)">
            <input id="rl-autorecord" type="checkbox" checked />
            <span>Auto-Record Live</span>
          </label>
          <span id="rl-rec-badge" class="replay-pill">Recorder: Idle</span>
          <span id="rl-storage-badge" class="replay-pill">0 MB · 0 tapes</span>
        </div>
        <div class="replay-toolbar-spacer"></div>
        <div class="replay-toolbar-group">
          <span class="replay-label">Engine</span>
          <select id="rl-engine" class="replay-select">
            <option value="orderblock">OrderBlock</option>
            <option value="tredye">Tredye</option>
            <option value="blockradar">BlockRadar</option>
            <option value="market-lab">Market Lab</option>
          </select>
          <span class="replay-label">Show</span>
          <select id="rl-limit" class="replay-select">
            <option value="5" selected>Top 5</option>
            <option value="10">Top 10</option>
            <option value="20">Top 20</option>
          </select>
          <button id="rl-metrics-btn" class="replay-btn" type="button">Customize 5 Params</button>
        </div>
      </div>

      <div id="rl-metrics-panel" class="replay-metrics-panel" hidden>
        <strong style="font-size:11px;color:var(--muted);margin-right:8px;">OrderBlock Params (pick 5):</strong>
        <div id="rl-metrics-chips" class="replay-metrics-chips"></div>
      </div>

      <div class="replay-scrubber-bar">
        <div class="replay-toolbar-group">
          <button id="rl-reset-btn" class="replay-btn" type="button" disabled title="Reset to 09:20">⏮ 09:20</button>
          <button id="rl-prev-btn" class="replay-btn" type="button" disabled title="Step back 5m">◀ -5m</button>
          <button id="rl-play-btn" class="replay-btn primary" type="button" disabled>▶ Play</button>
          <button id="rl-next-btn" class="replay-btn" type="button" disabled title="Step forward 5m">+5m ▶</button>
          <button id="rl-end-btn" class="replay-btn" type="button" disabled title="Jump to 15:30">15:30 ⏭</button>
        </div>
        <div class="replay-scrubber-track">
          <input id="rl-slider" class="replay-slider" type="range" min="0" max="74" value="0" disabled />
          <span id="rl-time-badge" class="replay-time-badge">--:--</span>
        </div>
        <div class="replay-toolbar-group">
          <span class="replay-label">Speed</span>
          <select id="rl-speed" class="replay-select">
            <option value="1">1x</option>
            <option value="5">5x</option>
            <option value="10" selected>10x</option>
            <option value="25">25x</option>
            <option value="50">50x</option>
          </select>
          <span id="rl-tick-counter" class="replay-pill">0 / 0 ticks</span>
        </div>
      </div>

      <div class="replay-filter-bar">
        <div class="replay-toolbar-group">
          <input id="rl-search" class="replay-input" type="search" placeholder="Filter symbol..." />
        </div>
        <div class="replay-toolbar-spacer"></div>
        <div class="replay-toolbar-group">
          <button id="rl-preview-board" class="replay-btn" type="button" disabled title="Inspect this checkpoint in Order Blocks view">Inspect in Order Blocks</button>
          <button id="rl-preview-terminal" class="replay-btn" type="button" disabled title="Inspect this checkpoint in Terminal view">Inspect in Terminal</button>
          <button id="rl-audit-btn" class="replay-btn" type="button" disabled>Run 5-Min Full-Day Audit</button>
        </div>
      </div>

      <div id="rl-boards-area" class="replay-boards-grid">
        <div class="replay-board-card" style="grid-column: 1 / -1;">
          <div class="replay-empty">
            Select a recorded tape date above and click <strong>Load Tape</strong> to replay intraday rankings with strict zero look-ahead.
          </div>
        </div>
      </div>

      <div id="rl-audit-area" class="replay-audit-card" hidden></div>

      <section class="replay-board-card" id="rl-ranklog-section" style="margin-top:16px;">
        <div class="replay-toolbar" style="margin-bottom:10px;">
          <div class="replay-toolbar-group">
            <strong style="font-size:14px;">Past Ranking &amp; Scoring Log (5m)</strong>
            <span class="replay-pill" id="rl-log-source">Select stock &amp; engine</span>
          </div>
          <div class="replay-toolbar-spacer"></div>
          <div class="replay-toolbar-group">
            <span class="replay-label">Date</span>
            <select id="rl-log-date" class="replay-select"></select>
            <span class="replay-label">Stock</span>
            <select id="rl-log-symbol" class="replay-select"></select>
            <span class="replay-label">Engine</span>
            <select id="rl-log-engine" class="replay-select">
              <option value="orderblock">OrderBlock</option>
              <option value="tredye">Tredye</option>
              <option value="blockradar">BlockRadar</option>
              <option value="market-lab">Market Lab</option>
            </select>
            <button id="rl-log-load" class="replay-btn primary" type="button">View Log</button>
            <button id="rl-log-csv" class="replay-btn" type="button" disabled>Export CSV</button>
            <button id="rl-log-json" class="replay-btn" type="button" disabled>Export JSON</button>
          </div>
        </div>
        <div id="rl-ranklog-body" class="replay-empty">
          Choose a date, stock (e.g. SWIGGY), and engine to inspect its 5-minute interval ranking &amp; scoring history.
        </div>
      </section>
    </div>
  `;

  renderMetricToggles();
  bindEvents();
}

function renderMetricToggles() {
  const chips = $("rl-metrics-chips");
  if (!chips) return;

  const activeIds = state.selectedMetrics;
  chips.innerHTML = METRICS.map((m) => {
    const on = activeIds.includes(m.id);
    return `<label class="replay-metric-chip ${on ? "active" : ""}">
      <input type="checkbox" data-metric="${m.id}" ${on ? "checked" : ""} />
      <span>${esc(m.label)}</span>
    </label>`;
  }).join("");

  chips.querySelectorAll("input[data-metric]").forEach((cb) => {
    cb.addEventListener("change", () => {
      const id = cb.dataset.metric;
      let newList = state.selectedMetrics.slice();
      const idx = newList.indexOf(id);

      if (idx !== -1) {
        // Deselect: but keep at least 1 metric
        if (newList.length <= 1) return;
        newList.splice(idx, 1);
      } else {
        // Select: max 5 metrics
        if (newList.length >= 5) newList.shift();
        newList.push(id);
      }

      state.selectedMetrics = newList;
      renderMetricToggles();
      if (state.lastResult) renderBoards();
    });
  });
}

function bindEvents() {
  $("rl-refresh-dates")?.addEventListener("click", refreshMetadata);
  $("rl-load-btn")?.addEventListener("click", loadSelectedTape);
  $("rl-autorecord")?.addEventListener("change", async (e) => {
    try {
      const res = await apiJson("/api/replay/config", {
        method: "POST",
        body: JSON.stringify({ autoRecord: e.target.checked }),
      });
      state.config = res.config;
      await refreshMetadata();
    } catch (err) {
      alert(err.message);
    }
  });

  $("rl-reset-btn")?.addEventListener("click", () => stepTo(0));
  $("rl-prev-btn")?.addEventListener("click", () =>
    stepTo(Math.max(0, state.currentIndex - 1)),
  );
  $("rl-next-btn")?.addEventListener("click", () =>
    stepTo(Math.min(state.checkpoints.length - 1, state.currentIndex + 1)),
  );
  $("rl-end-btn")?.addEventListener("click", () =>
    stepTo(state.checkpoints.length - 1),
  );
  $("rl-play-btn")?.addEventListener("click", togglePlay);
  $("rl-slider")?.addEventListener("change", (e) =>
    stepTo(Number(e.target.value)),
  );
  $("rl-speed")?.addEventListener("change", (e) => {
    state.speed = Number(e.target.value || 10);
    if (state.playing) {
      pausePlay();
      startPlay();
    }
  });

  $("rl-engine")?.addEventListener("change", (e) => {
    state.engine = e.target.value || "orderblock";
    state.prevRanks = { bull: {}, bear: {} };
    if (state.loaded) stepTo(state.currentIndex);
  });

  $("rl-limit")?.addEventListener("change", (e) => {
    state.limit = Number(e.target.value || 5);
    if (state.lastResult) renderBoards();
  });

  $("rl-search")?.addEventListener("input", (e) => {
    state.search = e.target.value.trim().toUpperCase();
    if (state.lastResult) renderBoards();
  });

  $("rl-metrics-btn")?.addEventListener("click", () => {
    const panel = $("rl-metrics-panel");
    if (panel) panel.hidden = !panel.hidden;
  });

  $("rl-audit-btn")?.addEventListener("click", runFullDayAudit);
  $("rl-preview-board")?.addEventListener("click", () =>
    previewInWorkspace("orderblocks"),
  );
  $("rl-preview-terminal")?.addEventListener("click", () =>
    previewInWorkspace("terminal"),
  );
  $("rl-log-load")?.addEventListener("click", loadRankLog);
  $("rl-log-csv")?.addEventListener("click", () => exportRankLog("csv"));
  $("rl-log-json")?.addEventListener("click", () => exportRankLog("json"));
}

let lastRankLogResult = null;
async function populateRankLogControls() {
  const dateSel = $("rl-log-date");
  const symSel = $("rl-log-symbol");
  if (!dateSel || !symSel) return;
  const allDates = [...new Set([...state.dates.map((d) => d.date || d), ...state.baselines.map((b) => b.date || b)])].filter(Boolean).sort().reverse();
  if (!allDates.length) {
    const istToday = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
    allDates.push(istToday);
  }
  const prevDate = dateSel.value;
  dateSel.innerHTML = allDates.map((d) => `<option value="${esc(d)}">${esc(d)}</option>`).join("");
  if (prevDate && allDates.includes(prevDate)) dateSel.value = prevDate;
  if (!symSel.options.length) {
    try {
      const res = await apiJson(`/api/replay/rank-log/symbols?date=${encodeURIComponent(dateSel.value)}`);
      symSel.innerHTML = (res.symbols || []).map((s) => `<option value="${esc(s)}">${esc(s)}</option>`).join("");
    } catch {}
  }
}

function formatContextSummary(row) {
  const c = row.context || {};
  return Object.entries(c)
    .filter(([, v]) => v != null && v !== "")
    .map(([k, v]) => `${k}: ${v}`)
    .join(" · ") || "—";
}

async function loadRankLog() {
  const date = $("rl-log-date")?.value;
  const symbol = $("rl-log-symbol")?.value;
  const engine = $("rl-log-engine")?.value || "orderblock";
  const body = $("rl-ranklog-body");
  const badge = $("rl-log-source");
  if (!date || !symbol || !body) return;
  body.innerHTML = "Loading 5-minute ranking log…";
  try {
    const res = await apiJson(
      `/api/replay/rank-log?date=${encodeURIComponent(date)}&engine=${encodeURIComponent(engine)}&symbol=${encodeURIComponent(symbol)}`,
    );
    lastRankLogResult = res;
    const rows = res.rows || [];
    if (badge) badge.textContent = `${rows.length} intervals (${res.source || "none"})`;
    if ($("rl-log-csv")) $("rl-log-csv").disabled = !rows.length;
    if ($("rl-log-json")) $("rl-log-json").disabled = !rows.length;
    if (!rows.length) {
      body.innerHTML = `<div class="replay-empty">No 5-minute intervals recorded or computable for ${esc(symbol)} on ${esc(date)}.</div>`;
      return;
    }
    body.innerHTML = `<div class="replay-table-wrap" style="max-height:360px;"><table class="replay-table"><thead><tr><th>5m Time (IST)</th><th>Side</th><th># Rank</th><th>Rank Δ</th><th>% Chg</th><th>Score</th><th>Basis</th><th>LTP</th><th>VWAP</th><th>Context</th></tr></thead><tbody>${rows
      .map((r) => {
        const dStr =
          r.rankDelta === "NEW"
            ? '<span class="replay-pill">NEW</span>'
            : r.rankDelta > 0
              ? `<span class="replay-bull-txt">▲ +${r.rankDelta}</span>`
              : r.rankDelta < 0
                ? `<span class="replay-bear-txt">▼ ${r.rankDelta}</span>`
                : "—";
        return `<tr><td>${esc(r.intervalTime)}</td><td class="${r.side === "BULL" ? "replay-bull-txt" : "replay-bear-txt"}">${esc(r.side)}</td><td>${r.rank != null ? "#" + r.rank : "Unranked"}</td><td>${dStr}</td><td>${fmtPct(r.changePct)}</td><td><strong>${num(r.score, 2)}</strong></td><td>${esc(r.basis)}</td><td>₹${num(r.price, 2)}</td><td>${r.vwap != null ? "₹" + num(r.vwap, 2) : "—"}</td><td>${esc(formatContextSummary(r))}</td></tr>`;
      })
      .join("")}</tbody></table></div>`;
  } catch (err) {
    body.innerHTML = `<div class="replay-empty">${esc(err.message)}</div>`;
  }
}

function exportRankLog(format) {
  if (!lastRankLogResult?.rows?.length) return;
  const { date, engine, symbol, rows } = lastRankLogResult;
  let blob, ext;
  if (format === "json") {
    blob = new Blob([JSON.stringify(lastRankLogResult, null, 2)], { type: "application/json" });
    ext = "json";
  } else {
    const header = ["Time(IST)", "Symbol", "Engine", "Side", "Rank", "RankDelta", "ChangePct", "Score", "Basis", "LTP", "VWAP", "Context"];
    const lines = [header.join(",")].concat(
      rows.map((r) =>
        [
          r.intervalTime,
          r.symbol,
          engine,
          r.side,
          r.rank ?? "",
          r.rankDelta ?? "",
          r.changePct,
          r.score,
          `"${String(r.basis || "").replace(/"/g, '""')}"`,
          r.price,
          r.vwap ?? "",
          `"${formatContextSummary(r).replace(/"/g, '""')}"`,
        ].join(","),
      ),
    );
    blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8" });
    ext = "csv";
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `rank-log-${symbol}-${engine}-${date}.${ext}`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function refreshMetadata() {
  try {
    const [datesRes, statusRes] = await Promise.all([
      apiJson("/api/replay/dates"),
      apiJson("/api/replay/status"),
    ]);
    state.dates = datesRes.tapes || [];
    state.baselines = datesRes.baselines || [];
    state.config = datesRes.config || { autoRecord: true };
    state.storage = datesRes.storage || {
      mb: 0,
      tapeFiles: 0,
      baselineFiles: 0,
    };
    state.recorder = statusRes.recorder || null;
    populateRankLogControls();

    const sel = $("rl-date-select");
    if (sel) {
      const prev = sel.value;
      if (state.dates.length === 0) {
        sel.innerHTML = '<option value="">No recorded tapes yet</option>';
      } else {
        sel.innerHTML = state.dates
          .map((d) => `<option value="${esc(d)}">${esc(d)}</option>`)
          .join("");
        if (prev && state.dates.includes(prev)) sel.value = prev;
      }
    }

    const autoCb = $("rl-autorecord");
    if (autoCb) autoCb.checked = state.config.autoRecord !== false;

    const recBadge = $("rl-rec-badge");
    if (recBadge && state.recorder) {
      const count = state.recorder.recordedCount || 0;
      const on = state.recorder.autoRecord !== false;
      recBadge.className = `replay-pill ${on ? "ok" : "warn"}`;
      recBadge.textContent = on
        ? `Recording ON (${count.toLocaleString()} ticks)`
        : "Recording OFF";
    }

    const storeBadge = $("rl-storage-badge");
    if (storeBadge) {
      storeBadge.textContent = `${state.storage.mb} MB · ${state.storage.tapeFiles} tapes`;
    }
  } catch (err) {
    console.warn("Replay metadata refresh failed:", err);
  }
}

function setControlsEnabled(enabled) {
  [
    "rl-reset-btn",
    "rl-prev-btn",
    "rl-play-btn",
    "rl-next-btn",
    "rl-end-btn",
    "rl-slider",
    "rl-audit-btn",
    "rl-preview-board",
    "rl-preview-terminal",
  ].forEach((id) => {
    const el = $(id);
    if (el) el.disabled = !enabled;
  });
}

async function loadSelectedTape() {
  const date = $("rl-date-select")?.value;
  if (!date) return;
  pausePlay();
  const btn = $("rl-load-btn");
  if (btn) btn.disabled = true;
  try {
    const res = await apiJson("/api/replay/load", {
      method: "POST",
      body: JSON.stringify({ date }),
    });
    state.loaded = true;
    state.date = res.date;
    state.checkpoints = res.checkpoints || [];
    state.currentIndex = 0;
    state.prevRanks = { bull: {}, bear: {} };
    state.audit = null;
    if ($("rl-audit-area")) $("rl-audit-area").hidden = true;

    const slider = $("rl-slider");
    if (slider) {
      slider.min = 0;
      slider.max = Math.max(0, state.checkpoints.length - 1);
      slider.value = 0;
    }
    setControlsEnabled(true);
    await stepTo(0);
  } catch (err) {
    alert(err.message);
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function stepTo(index) {
  if (!state.loaded) return;
  const targetIdx = Math.max(
    0,
    Math.min(state.checkpoints.length - 1, Number(index)),
  );
  try {
    const res = await apiJson("/api/replay/step", {
      method: "POST",
      body: JSON.stringify({
        checkpoint: targetIdx,
        window: "day",
        engine: state.engine,
        sort: "SETUP_SCORE",
      }),
    });
    state.currentIndex = res.checkpointIdx;
    state.lastResult = res;

    if ($("rl-slider")) $("rl-slider").value = state.currentIndex;
    if ($("rl-time-badge"))
      $("rl-time-badge").textContent = `${res.checkpoint.hhmm} IST`;
    if ($("rl-tick-counter")) {
      $("rl-tick-counter").textContent =
        `${(res.ticksProcessed || 0).toLocaleString()} / ${(res.totalTicks || 0).toLocaleString()} ticks`;
    }

    renderBoards();
  } catch (err) {
    pausePlay();
    alert(err.message);
  }
}

function togglePlay() {
  if (state.playing) pausePlay();
  else startPlay();
}

function startPlay() {
  if (!state.loaded || state.playing) return;
  state.playing = true;
  if ($("rl-play-btn")) $("rl-play-btn").textContent = "⏸ Pause";

  const intervalMs = Math.max(80, Math.round(3000 / Math.max(1, state.speed)));
  const tick = async () => {
    if (!state.playing) return;
    const next = state.currentIndex + 1;
    if (next >= state.checkpoints.length) {
      pausePlay();
      return;
    }
    await stepTo(next);
    if (state.playing) {
      state.playTimer = setTimeout(tick, intervalMs);
    }
  };
  state.playTimer = setTimeout(tick, 50);
}

function pausePlay() {
  state.playing = false;
  clearTimeout(state.playTimer);
  state.playTimer = null;
  if ($("rl-play-btn")) $("rl-play-btn").textContent = "▶ Play";
}

function renderBoards() {
  const area = $("rl-boards-area");
  if (!area || !state.lastResult?.board) return;

  const stocks = (state.lastResult.board.stocks || []).filter(
    (s) => s.analysis?.available,
  );
  const filtered = state.search
    ? stocks.filter((s) => s.symbol.includes(state.search))
    : stocks;

  const bull = filtered
    .filter((s) => s.direction === "bullish")
    .sort(
      (a, b) =>
        (a.rank || 999) - (b.rank || 999) || (b.score || 0) - (a.score || 0),
    )
    .slice(0, state.limit);

  const bear = filtered
    .filter((s) => s.direction === "bearish")
    .sort(
      (a, b) =>
        (a.rank || 999) - (b.rank || 999) || (b.score || 0) - (a.score || 0),
    )
    .slice(0, state.limit);

  const cols = METRICS.filter((m) => state.selectedMetrics.includes(m.id));

  const buildCard = (list, side) => {
    const prevMap = state.prevRanks[side] || {};
    const nextMap = {};
    list.forEach((s, idx) => {
      nextMap[s.symbol] = idx + 1;
    });

    const rowsHtml =
      list.length === 0
        ? `<tr><td colspan="${cols.length + 3}" class="replay-empty">No ${side === "bull" ? "bullish" : "bearish"} signals at this checkpoint.</td></tr>`
        : list
            .map((s, idx) => {
              const rank = idx + 1;
              const prev = prevMap[s.symbol];
              let delta = "";

              if (Object.keys(prevMap).length === 0) {
                // First checkpoint - show equals
                delta = `<span class="replay-rank-delta" style="color:var(--muted)">=</span>`;
              } else if (prev == null) {
                // New entry
                delta = `<span class="replay-rank-delta" style="color:#06b6d4;background:rgba(6,182,212,0.15);padding:2px 6px;border-radius:4px;font-size:10px;">NEW</span>`;
              } else if (prev > rank) {
                // Moved up
                delta = `<span class="replay-rank-delta replay-bull-txt">▲${prev - rank}</span>`;
              } else if (prev < rank) {
                // Moved down
                delta = `<span class="replay-rank-delta replay-bear-txt">▼${rank - prev}</span>`;
              } else {
                // Same position
                delta = `<span class="replay-rank-delta" style="color:var(--muted)">=</span>`;
              }

              return `
            <tr data-replay-sym="${esc(s.symbol)}">
              <td><strong>${rank}</strong> ${delta}</td>
              <td><strong>${esc(s.symbol)}</strong></td>
              <td>${num(s.score, 1)}</td>
              ${cols.map((m) => `<td>${m.val(s)}</td>`).join("")}
            </tr>
          `;
            })
            .join("");

    state.prevRanks[side] = nextMap;

    const sideLabel = side === "bull" ? "Bullish Leaders" : "Bearish Leaders";
    const totalCount = filtered.filter(
      (s) => s.direction === (side === "bull" ? "bullish" : "bearish"),
    ).length;

    return `
      <div class="replay-board-card">
        <div class="replay-board-header ${side}">
          <span>${side === "bull" ? "▲" : "▼"} ${sideLabel}</span>
          <span class="replay-pill">Showing ${list.length} of ${totalCount}</span>
        </div>
        <div class="replay-table-wrap">
          <table class="replay-table">
            <thead>
              <tr>
                <th>#</th>
                <th>Symbol</th>
                <th>Score</th>
                ${cols.map((m) => `<th>${esc(m.label)}</th>`).join("")}
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        </div>
      </div>
    `;
  };

  area.innerHTML = buildCard(bull, "bull") + buildCard(bear, "bear");

  area.querySelectorAll("tr[data-replay-sym]").forEach((tr) => {
    tr.addEventListener("click", () =>
      inspectReplaySymbol(tr.dataset.replaySym),
    );
  });
}

async function inspectReplaySymbol(symbol) {
  if (!state.lastResult?.board) return;
  try {
    const detail = await apiJson(
      `/api/replay/detail?symbol=${encodeURIComponent(symbol)}&window=day`,
    );
    window.dispatchEvent(
      new CustomEvent("orderbook-replay-inspect", {
        detail: {
          mode: "stock",
          symbol,
          stockDetail: detail,
          board: state.lastResult.board,
          date: state.date,
          hhmm: state.lastResult.checkpoint.hhmm,
        },
      }),
    );
  } catch (err) {
    alert(err.message);
  }
}

function previewInWorkspace(targetView) {
  if (!state.lastResult?.board) return;
  window.dispatchEvent(
    new CustomEvent("orderbook-replay-inspect", {
      detail: {
        mode: "board",
        targetView,
        board: state.lastResult.board,
        date: state.date,
        hhmm: state.lastResult.checkpoint.hhmm,
      },
    }),
  );
}

async function runFullDayAudit() {
  if (!state.loaded) return;
  const btn = $("rl-audit-btn");
  const card = $("rl-audit-area");
  if (btn) {
    btn.disabled = true;
    btn.textContent = "Running Audit...";
  }
  try {
    const res = await apiJson("/api/replay/audit", {
      method: "POST",
      body: JSON.stringify({ window: "day" }),
    });
    state.audit = res;
    renderAudit(res);
    if (card) card.hidden = false;
  } catch (err) {
    alert(err.message);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = "Run 5-Min Full-Day Audit";
    }
  }
}

function renderAudit(audit) {
  const card = $("rl-audit-area");
  if (!card || !audit) return;
  const sum = audit.summary?.orderblock || {};
  const records = audit.records || [];

  card.innerHTML = `
    <div class="replay-board-header" style="padding:0 0 8px;border-bottom:1px solid var(--border, rgba(255,255,255,0.08));">
      <span>5-Minute Forward Audit — ${esc(audit.date)}</span>
      <span class="replay-pill">${records.length} Top-3 picks evaluated</span>
    </div>
    <div class="replay-kpi-row">
      <div class="replay-kpi-box"><div class="k-label">Close Win Rate</div><div class="k-val">${sum.winRateClose != null ? sum.winRateClose + "%" : "—"}</div></div>
      <div class="replay-kpi-box"><div class="k-label">Avg +15m</div><div class="k-val">${fmtPct(sum.avgRet15m)}</div></div>
      <div class="replay-kpi-box"><div class="k-label">Avg +30m</div><div class="k-val">${fmtPct(sum.avgRet30m)}</div></div>
      <div class="replay-kpi-box"><div class="k-label">Avg +60m</div><div class="k-val">${fmtPct(sum.avgRet60m)}</div></div>
      <div class="replay-kpi-box"><div class="k-label">Avg Close</div><div class="k-val">${fmtPct(sum.avgRetClose)}</div></div>
      <div class="replay-kpi-box"><div class="k-label">Avg MFE / MAE</div><div class="k-val">${fmtPct(sum.avgMfe)} / ${fmtPct(sum.avgMae)}</div></div>
    </div>
    <div class="replay-table-wrap" style="max-height:320px;">
      <table class="replay-table">
        <thead>
          <tr>
            <th>Time</th><th>Side</th><th>#</th><th>Symbol</th><th>Score</th><th>Entry LTP</th>
            <th>+15m</th><th>+30m</th><th>+60m</th><th>Close</th><th>MFE</th><th>MAE</th>
          </tr>
        </thead>
        <tbody>
          ${records
            .map(
              (r) => `
            <tr>
              <td>${esc(r.checkpoint)}</td>
              <td class="${r.side === "BULL" ? "replay-bull-txt" : "replay-bear-txt"}">${esc(r.side)}</td>
              <td>${r.rank}</td>
              <td><strong>${esc(r.symbol)}</strong></td>
              <td>${num(r.score, 1)}</td>
              <td>₹${num(r.entryLtp, 2)}</td>
              <td>${fmtPct(r.ret15m)}</td>
              <td>${fmtPct(r.ret30m)}</td>
              <td>${fmtPct(r.ret60m)}</td>
              <td>${fmtPct(r.retClose)}</td>
              <td>${fmtPct(r.mfe)}</td>
              <td>${fmtPct(r.mae)}</td>
            </tr>
          `,
            )
            .join("")}
        </tbody>
      </table>
    </div>
  `;
}

// Initialize when Replay Lab view becomes visible
function checkAndInit() {
  if (document.body.dataset.view === "replay") {
    renderShell();
    refreshMetadata();
  }
}

window.addEventListener("hashchange", checkAndInit);
const observer = new MutationObserver(() => checkAndInit());
observer.observe(document.body, {
  attributes: true,
  attributeFilter: ["data-view"],
});
checkAndInit();
