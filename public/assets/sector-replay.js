import { formatDisplayDate } from "./format.js";
import { invalidateSectorCaches } from "./universal-table-filter.js";
import { renderDateCalendarHtml, bindDateCalendar } from "./date-calendar.js";
import { openStockChartModal } from "./stock-chart-modal.js";

function esc(v) {
  return String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function deriveControlMeta(store) {
  if (!store) {
    return {
      dateOpts: [],
      datesKey: "",
      activeDate: "",
      isLive: false,
      modeLabel: "",
      maxIdx: 0,
      playing: false,
      replayIdx: -1,
      hasTimeline: false,
      timeText: "—",
    };
  }
  const st = store.getState();
  const d = store.activeSnapshot();
  const dates = Array.isArray(st.data?.availableDates) ? st.data.availableDates : [];
  const activeDate = st.selectedDate || d?.sessionDate || "";
  const dateOpts = dates.length ? dates : [activeDate].filter(Boolean);
  const isLive = d?.mode === "live";
  const modeLabel =
    d?.mode === "replay"
      ? `Replay · ${d.replayTime || ""}`
      : isLive
        ? "Live session"
        : d?.mode === "historical"
          ? `Session · ${formatDisplayDate(d.sessionDate)}`
          : d
            ? "Last session"
            : "";
  const maxIdx = Math.max(0, st.timeline.length - 1);
  const currentIdx = st.replayIdx >= 0 ? st.replayIdx : maxIdx;
  const activeFrame = st.timeline[currentIdx];
  return {
    dateOpts,
    datesKey: dateOpts.join(","),
    activeDate,
    isLive,
    modeLabel,
    maxIdx,
    playing: st.playing,
    replayIdx: st.replayIdx,
    hasTimeline: st.timeline.length > 0,
    timeText: activeFrame ? `${activeFrame.time} IST` : "—",
  };
}

/**
 * Render the shared session date selector and Live/Replay mode pill HTML.
 */
export function renderSectorControlsHtml({ idPrefix = "", extraHtml = "", store = null } = {}) {
  const idAttr = (suffix) => (idPrefix ? ` id="${idPrefix}-${suffix}"` : "");
  const m = deriveControlMeta(store);
  const calId = `${idPrefix || "sr"}-date`;
  const calHtml = renderDateCalendarHtml({
    id: calId,
    date: m.activeDate,
    availableDates: m.dateOpts,
    maxDays: 45,
    compact: true,
    showNiftyBtn: true,
    showStatusPill: false,
  });
  return `
    <div class="sf-controls" data-sr-controls>
      ${extraHtml}
      <div class="sr-stock-search-wrap" data-sr-search-wrap>
        <input type="search" class="sr-stock-search" data-sr-stock-search placeholder="Jump stock on date…" autocomplete="off" aria-label="Search stock on selected date" />
        <div class="sr-stock-results" data-sr-stock-results hidden></div>
      </div>
      <span class="sr-date-slot" data-sr-date-slot data-sr-cal-id="${esc(calId)}">${calHtml}</span>
      <span class="sf-mode-pill"${idAttr("mode-pill")} data-sr-mode-pill>
        <span class="sf-mode-dot${m.isLive ? " is-live" : ""}"${idAttr("mode-dot")} data-sr-mode-dot></span>
        <span${idAttr("mode-text")} data-sr-mode-text>${esc(m.modeLabel)}</span>
      </span>
    </div>`;
}

/**
 * Render the shared 5-minute replay bar HTML (Play/Pause, -5m, Slider, +5m, Time, Latest).
 * Note: <input type="range"> omits the `value` attribute intentionally so DOM patching never fights slider drag.
 */
export function renderReplayBarHtml({ idPrefix = "", store = null } = {}) {
  const idAttr = (suffix) => (idPrefix ? ` id="${idPrefix}-${suffix}"` : "");
  const m = deriveControlMeta(store);
  return `
    <div class="sf-replay-bar"${idAttr("replay-bar")} data-sr-bar aria-label="5-minute replay bar">
      <button type="button" class="sf-rbtn${m.playing ? " is-active" : ""}"${idAttr("replay-play")} data-sr-play>${m.playing ? "⏸ Pause" : "▶ Play"}</button>
      <button type="button" class="sf-rbtn"${idAttr("replay-prev")} data-sr-prev>−5m</button>
      <input type="range" class="sf-replay-slider"${idAttr("replay-slider")} data-sr-slider min="0" max="${m.maxIdx}" step="1"${m.hasTimeline ? "" : " disabled"} aria-label="5-minute interval replay slider" />
      <button type="button" class="sf-rbtn"${idAttr("replay-next")} data-sr-next>+5m</button>
      <span class="sf-replay-time"${idAttr("replay-time")} data-sr-time>${esc(m.timeText)}</span>
      <button type="button" class="sf-rbtn${m.replayIdx < 0 ? " is-active" : ""}"${idAttr("replay-live")} data-sr-live>Latest</button>
    </div>`;
}

/**
 * Create an independent sector-flow + 5-minute replay state store.
 */
export function fmtFlowTick(v) {
  const n = Number(v || 0);
  if (Math.abs(n) < 0.5) return "0";
  const sign = n > 0 ? "+" : "-";
  const abs = Math.abs(n);
  if (abs >= 1000) return `${sign}${(abs / 1000).toFixed(1)}k`;
  return `${sign}${Math.round(abs)}`;
}

/**
 * Render the diverging Sector Net Cash Flow SVG bar chart (shared by Home & Sector tab).
 */
export function buildSectorFlowBarSvg(sectors, activeSectorKey, { rankState = null, stepParity = 0, compact = false } = {}) {
  if (!Array.isArray(sectors) || !sectors.length) {
    return '<div class="hsf-empty muted">No sector cash flow bars available yet.</div>';
  }
  const W = 1080;
  const H = compact ? 246 : 326;
  const padL = 56;
  const padR = 16;
  const padT = compact ? 14 : 18;
  const padB = compact ? 104 : 124;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const maxPos = Math.max(0, ...sectors.map((s) => Number(s.netFlowCr) || 0));
  const minNeg = Math.min(0, ...sectors.map((s) => Number(s.netFlowCr) || 0));
  const maxAbs = Math.max(maxPos, Math.abs(minNeg), 10);
  const topVal = Math.max(maxPos, maxAbs * 0.14);
  const botVal = Math.min(minNeg, -maxAbs * 0.14);
  const span = topVal - botVal || 1;
  const zeroY = padT + (topVal / span) * plotH;
  const toY = (val) => padT + ((topVal - val) / span) * plotH;

  const tickVals = [topVal, topVal * 0.5, 0, botVal * 0.5, botVal];
  const gridLines = tickVals
    .map((tv) => {
      const y = toY(tv);
      const isZero = Math.abs(tv) < 1e-6;
      return `
        <line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" class="${isZero ? "hsf-zero-line" : "hsf-grid-line"}" />
        <text x="${padL - 8}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" class="hsf-y-tick">${esc(fmtFlowTick(tv))}</text>`;
    })
    .join("");

  const axisY = padT + plotH + 8;
  const colW = plotW / sectors.length;
  const barW = Math.min(26, Math.max(10, colW * 0.52));

  const bars = sectors
    .map((sec, idx) => {
      const net = Number(sec.netFlowCr) || 0;
      const cx = padL + idx * colW + colW / 2;
      const bx = cx - barW / 2;
      const valY = toY(net);
      let topY = Math.min(zeroY, valY);
      let barH = Math.abs(valY - zeroY);
      if (barH < 3) {
        barH = 3;
        topY = net >= 0 ? zeroY - barH : zeroY;
      }
      const isPos = net >= 0;
      const isSelected = sec.sector === activeSectorKey;
      const tr = rankState?.get?.(sec.sector);
      const rank = tr?.rank || idx + 1;
      const delta = tr?.delta || 0;
      const moveDir = delta > 0 ? "up" : delta < 0 ? "down" : "flat";
      const deltaY = axisY + 14;
      const labelY = axisY + 25;
      const deltaLabel = delta > 0 ? `\u25B2${delta}` : delta < 0 ? `\u25BC${Math.abs(delta)}` : "";
      return `
        <g class="hsf-bar-col${isSelected ? " is-selected" : ""}${delta !== 0 ? ` is-step-${stepParity}` : ""}"
           role="button"
           tabindex="0"
           data-render-key="hsf-bar-${esc(sec.sector)}"
           data-rank-move="${moveDir}"
           data-home-flow-sector="${esc(sec.sector)}"
           data-rank="${rank}"
           data-delta="${delta}"
           data-inflow="${Number(sec.inflowCr || 0).toFixed(1)}"
           data-outflow="${Number(sec.outflowCr || 0).toFixed(1)}"
           data-net="${net.toFixed(1)}"
           data-adv="${sec.advancers || 0}"
           data-dec="${sec.decliners || 0}"
           data-count="${sec.stockCount || (sec.stocks || []).length}">
          <rect x="${(padL + idx * colW).toFixed(1)}" y="${padT}" width="${colW.toFixed(1)}" height="${(plotH + padB - 6).toFixed(1)}" fill="transparent" />
          <rect x="${bx.toFixed(1)}" y="${topY.toFixed(1)}" width="${barW.toFixed(1)}" height="${barH.toFixed(1)}" rx="4" ry="4" class="hsf-bar ${isPos ? "pos" : "neg"}${isSelected ? " is-selected" : ""}" />
          <line x1="${cx.toFixed(1)}" y1="${axisY}" x2="${cx.toFixed(1)}" y2="${axisY + 4}" class="hsf-x-tick" />
          ${deltaLabel ? `<text x="${cx.toFixed(1)}" y="${deltaY.toFixed(1)}" text-anchor="middle" class="hsf-x-delta ${moveDir}">${esc(deltaLabel)}</text>` : ""}
          <text x="0" y="0" transform="translate(${(cx + 3).toFixed(1)}, ${labelY.toFixed(1)}) rotate(-90)" text-anchor="end" class="hsf-x-label${isSelected ? " is-selected" : ""}">${esc(sec.sector)}</text>
        </g>`;
    })
    .join("");

  return `
    <div class="hsf-chart-wrap" data-hsf-chart>
      <svg class="hsf-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Sector Net Cash Flow Bar Chart">
        ${gridLines}
        <line x1="${padL}" y1="${axisY}" x2="${W - padR}" y2="${axisY}" class="hsf-x-axis" />
        ${bars}
      </svg>
      <div class="hsf-tooltip" hidden></div>
    </div>`;
}

export function createSectorFlowStore({
  isActive = () => true,
  onUpdate = () => {},
  onDateChanged = null,
  intervalMs = 650,
} = {}) {
  const state = {
    data: null,
    timeline: [],
    timelineDate: "",
    replayIdx: -1, // -1 means live / latest end-of-session
    draggingSlider: false,
    playing: false,
    playTimer: null,
    selectedDate: "",
    loading: false,
    backfillProgress: null,
    error: null,
  };

  function getState() {
    return state;
  }

  function activeSnapshot() {
    if (state.replayIdx >= 0 && state.timeline[state.replayIdx]) {
      const frame = state.timeline[state.replayIdx];
      return {
        ...state.data,
        ...frame,
        mode: "replay",
        replayTime: frame.time,
      };
    }
    return state.data;
  }

  function stopPlayback({ notify = true } = {}) {
    const wasPlaying = state.playing;
    state.playing = false;
    if (state.playTimer) {
      clearInterval(state.playTimer);
      state.playTimer = null;
    }
    if (wasPlaying && notify) onUpdate("play-stop");
  }

  async function fetchTimeline(date) {
    try {
      const qs = date ? `?date=${encodeURIComponent(date)}` : "";
      const res = await fetch(`/api/sector-flow/timeline${qs}`, {
        headers: { Accept: "application/json" },
        cache: "no-store",
      });
      if (!res.ok) return;
      const json = await res.json();
      const expectedDate = state.selectedDate || state.data?.sessionDate || "";
      if (expectedDate && json.sessionDate && json.sessionDate !== expectedDate) return;
      if (Array.isArray(json.frames)) {
        state.timeline = json.frames;
        state.timelineDate = json.sessionDate || date || "";
        if (state.replayIdx >= state.timeline.length) {
          state.replayIdx = state.timeline.length - 1;
        }
        onUpdate("timeline");
      }
    } catch {
      // Ignore transient timeline fetch errors
    }
  }

  async function fetchFlow() {
    if (state.loading) return;
    state.loading = true;
    state.backfillProgress = null;
    let pollTimer = null;
    const reqDate = state.selectedDate;
    if (reqDate) {
      pollTimer = setInterval(async () => {
        try {
          const stRes = await fetch(`/api/replay/gainers-losers/status?date=${encodeURIComponent(reqDate)}`, {
            headers: { Accept: "application/json" },
            cache: "no-store",
          });
          if (!stRes.ok) return;
          const st = await stRes.json();
          if (!st.cached && st.status === "fetching" && state.selectedDate === reqDate) {
            state.backfillProgress = st;
            onUpdate("progress");
          }
        } catch {}
      }, 450);
    }
    try {
      const params = new URLSearchParams();
      if (state.selectedDate) params.set("date", state.selectedDate);
      const qs = params.toString();
      const res = await fetch(`/api/sector-flow${qs ? `?${qs}` : ""}`, {
        headers: { Accept: "application/json" },
        cache: "no-store",
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      state.data = json;
      state.error = null;
      if (reqDate) invalidateSectorCaches(reqDate);

      const targetDate = state.selectedDate || json.sessionDate;
      if (targetDate && state.timelineDate !== targetDate) {
        state.timeline = [];
        state.timelineDate = "";
        onUpdate("flow");
        await fetchTimeline(targetDate);
      } else {
        onUpdate("flow");
        if (targetDate && json.mode === "live") {
          fetchTimeline(targetDate);
        }
      }
    } catch (err) {
      state.error = err.message || "Failed to load sector flow";
      onUpdate("error");
    } finally {
      if (pollTimer) clearInterval(pollTimer);
      state.backfillProgress = null;
      state.loading = false;
    }
  }

  function setDate(nextDate) {
    state.selectedDate = String(nextDate || "");
    state.replayIdx = -1;
    state.timeline = [];
    state.timelineDate = "";
    stopPlayback({ notify: false });
    if (onDateChanged) onDateChanged(state.selectedDate);
    fetchFlow();
  }

  function togglePlayback() {
    if (!state.timeline.length) return;
    if (state.playing) {
      stopPlayback();
      return;
    }
    if (state.replayIdx < 0 || state.replayIdx >= state.timeline.length - 1) {
      state.replayIdx = 0;
    }
    state.playing = true;
    onUpdate("replay");
    state.playTimer = setInterval(() => {
      if (!isActive() || !state.playing) {
        stopPlayback();
        return;
      }
      if (state.replayIdx < state.timeline.length - 1) {
        state.replayIdx++;
        onUpdate("replay");
      } else {
        stopPlayback();
      }
    }, intervalMs);
  }

  function stepReplay(delta) {
    if (!state.timeline.length) return;
    stopPlayback({ notify: false });
    const base = state.replayIdx < 0 ? state.timeline.length - 1 : state.replayIdx;
    state.replayIdx = Math.max(0, Math.min(state.timeline.length - 1, base + delta));
    onUpdate("replay");
  }

  function resetToLive() {
    stopPlayback({ notify: false });
    state.replayIdx = -1;
    onUpdate("replay");
  }

  function syncDom(rootEl) {
    if (!rootEl) return;
    const d = activeSnapshot();
    const dates = Array.isArray(state.data?.availableDates) ? state.data.availableDates : [];
    const activeDate = state.selectedDate || d?.sessionDate || "";
    const dateOpts = dates.length ? dates : [activeDate].filter(Boolean);

    const dateSlot = rootEl.querySelector("[data-sr-date-slot]");
    if (dateSlot) {
      const calId = dateSlot.dataset.srCalId || "sr-date";
      const renderSlot = () => {
        dateSlot.innerHTML = renderDateCalendarHtml({
          id: calId,
          date: activeDate,
          availableDates: dateOpts,
          maxDays: 45,
          compact: true,
          showNiftyBtn: true,
          showStatusPill: false,
        });
        bindDateCalendar(dateSlot, {
          id: calId,
          date: activeDate,
          onSelectDate: (picked) => setDate(picked),
          onRefresh: renderSlot,
        });
      };
      renderSlot();
    }

    const isLive = d?.mode === "live";
    const modeLabel =
      d?.mode === "replay"
        ? `Replay · ${d.replayTime || ""}`
        : isLive
          ? "Live session"
          : d?.mode === "historical"
            ? `Session · ${formatDisplayDate(d.sessionDate)}`
            : "Last session";
    const modeDot = rootEl.querySelector("[data-sr-mode-dot]");
    const modeText = rootEl.querySelector("[data-sr-mode-text]");
    if (modeDot) modeDot.classList.toggle("is-live", isLive);
    if (modeText) modeText.textContent = modeLabel;

    const slider = rootEl.querySelector("[data-sr-slider]");
    const timeEl = rootEl.querySelector("[data-sr-time]");
    const playBtn = rootEl.querySelector("[data-sr-play]");
    const liveBtn = rootEl.querySelector("[data-sr-live]");
    if (!slider || !timeEl || !playBtn || !liveBtn) return;

    const maxIdx = Math.max(0, state.timeline.length - 1);
    slider.max = String(maxIdx);
    const currentIdx = state.replayIdx >= 0 ? state.replayIdx : maxIdx;
    if (!state.draggingSlider) {
      slider.value = String(currentIdx);
    }
    slider.disabled = state.timeline.length === 0;

    const activeFrame = state.timeline[currentIdx];
    timeEl.textContent = activeFrame ? `${activeFrame.time} IST` : "—";
    playBtn.textContent = state.playing ? "⏸ Pause" : "▶ Play";
    playBtn.classList.toggle("is-active", state.playing);
    liveBtn.classList.toggle("is-active", state.replayIdx < 0);
  }

  function bindDom(rootEl) {
    if (!rootEl || rootEl.dataset.srBound === "1") return;
    rootEl.dataset.srBound = "1";

    const clearDrag = () => {
      state.draggingSlider = false;
    };
    window.addEventListener("pointerup", clearDrag);
    window.addEventListener("pointercancel", clearDrag);

    rootEl.addEventListener("change", (e) => {
      if (e.target.closest("[data-sr-date]")) {
        setDate(e.target.value);
        return;
      }
      const slider = e.target.closest("[data-sr-slider]");
      if (slider) {
        state.draggingSlider = false;
        state.replayIdx = Number(slider.value);
        onUpdate("replay");
      }
    });

    rootEl.addEventListener("input", (e) => {
      const searchInput = e.target.closest("[data-sr-stock-search]");
      if (searchInput) {
        const wrap = searchInput.closest("[data-sr-search-wrap]");
        const resultsEl = wrap?.querySelector("[data-sr-stock-results]");
        if (!resultsEl) return;
        const q = searchInput.value.trim().toLowerCase();
        if (!q) {
          resultsEl.hidden = true;
          resultsEl.innerHTML = "";
          return;
        }
        const snap = activeSnapshot();
        const bySym = new Map();
        for (const sec of snap?.sectors || []) {
          for (const st of sec.stocks || []) {
            if (st?.symbol && !bySym.has(st.symbol)) {
              bySym.set(st.symbol, { symbol: st.symbol, sector: sec.sector || st.sector || "", changePct: st.changePct ?? st.change ?? 0 });
            }
          }
        }
        for (const st of [...(snap?.topInflowStocks || []), ...(snap?.topOutflowStocks || [])]) {
          if (st?.symbol && !bySym.has(st.symbol)) {
            bySym.set(st.symbol, { symbol: st.symbol, sector: st.sector || "", changePct: st.changePct ?? st.change ?? 0 });
          }
        }
        const matches = [...bySym.values()]
          .filter((s) => s.symbol.toLowerCase().includes(q) || s.sector.toLowerCase().includes(q))
          .sort((a, b) => {
            const as = a.symbol.toLowerCase(), bs = b.symbol.toLowerCase();
            const ae = as === q ? 2 : as.startsWith(q) ? 1 : 0;
            const be = bs === q ? 2 : bs.startsWith(q) ? 1 : 0;
            return be - ae || as.localeCompare(bs);
          })
          .slice(0, 10);
        if (!matches.length) {
          resultsEl.innerHTML = '<div class="sr-stock-empty">No stocks found</div>';
        } else {
          resultsEl.innerHTML = matches
            .map((m, i) => {
              const chg = Number(m.changePct || 0);
              const cls = chg >= 0 ? "is-pos" : "is-neg";
              return `<button type="button" class="sr-stock-item${i === 0 ? " is-active" : ""}" data-sr-pick="${esc(m.symbol)}" data-sr-pick-sec="${esc(m.sector)}"><b>${esc(m.symbol)}</b><span>${esc(m.sector)}</span><em class="${cls}">${chg >= 0 ? "+" : ""}${chg.toFixed(2)}%</em></button>`;
            })
            .join("");
        }
        resultsEl.hidden = false;
        return;
      }
      const slider = e.target.closest("[data-sr-slider]");
      if (slider) {
        stopPlayback({ notify: false });
        state.replayIdx = Number(slider.value);
        onUpdate("scrub");
      }
    });

    rootEl.addEventListener("keydown", (e) => {
      const searchInput = e.target.closest("[data-sr-stock-search]");
      if (!searchInput) return;
      const wrap = searchInput.closest("[data-sr-search-wrap]");
      const resultsEl = wrap?.querySelector("[data-sr-stock-results]");
      if (!resultsEl || resultsEl.hidden) return;
      if (e.key === "Escape") {
        resultsEl.hidden = true;
        return;
      }
      if (e.key === "Enter") {
        e.preventDefault();
        const first = resultsEl.querySelector("[data-sr-pick]");
        first?.click();
      }
    });

    rootEl.addEventListener("pointerdown", (e) => {
      if (e.target.closest("[data-sr-slider]")) {
        state.draggingSlider = true;
      }
    });

    rootEl.addEventListener("click", (e) => {
      const pick = e.target.closest("[data-sr-pick]");
      if (pick) {
        const sym = pick.dataset.srPick;
        const sec = pick.dataset.srPickSec || "";
        const wrap = pick.closest("[data-sr-search-wrap]");
        const input = wrap?.querySelector("[data-sr-stock-search]");
        const resultsEl = wrap?.querySelector("[data-sr-stock-results]");
        if (resultsEl) resultsEl.hidden = true;
        if (input) input.value = "";
        const d = activeSnapshot();
        const activeDate = state.selectedDate || d?.sessionDate || new Date(Date.now() + 19800000).toISOString().slice(0, 10);
        if (sym) {
          openStockChartModal({
            date: activeDate,
            queue: [{ sym, sector: sec }],
            index: 0,
          });
        }
        return;
      }
      if (e.target.closest("[data-sr-play]")) {
        togglePlayback();
      } else if (e.target.closest("[data-sr-prev]")) {
        stepReplay(-1);
      } else if (e.target.closest("[data-sr-next]")) {
        stepReplay(1);
      } else if (e.target.closest("[data-sr-live]")) {
        resetToLive();
      }
    });
  }

  return {
    getState,
    activeSnapshot,
    fetchFlow,
    fetchTimeline,
    setDate,
    stopPlayback,
    togglePlayback,
    stepReplay,
    resetToLive,
    syncDom,
    bindDom,
  };
}
