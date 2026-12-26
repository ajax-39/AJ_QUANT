import { formatDisplayDate } from "./format.js";

/**
 * Render the shared session date selector and Live/Replay mode pill HTML.
 */
export function renderSectorControlsHtml({ idPrefix = "", extraHtml = "" } = {}) {
  const idAttr = (suffix) => (idPrefix ? ` id="${idPrefix}-${suffix}"` : "");
  return `
    <div class="sf-controls" data-sr-controls>
      ${extraHtml}
      <select class="sf-select"${idAttr("date-select")} data-sr-date aria-label="Session date"></select>
      <span class="sf-mode-pill"${idAttr("mode-pill")} data-sr-mode-pill>
        <span class="sf-mode-dot"${idAttr("mode-dot")} data-sr-mode-dot></span>
        <span${idAttr("mode-text")} data-sr-mode-text></span>
      </span>
    </div>`;
}

/**
 * Render the shared 5-minute replay bar HTML (Play/Pause, -5m, Slider, +5m, Time, Latest).
 * Note: <input type="range"> omits the `value` attribute intentionally so DOM patching never fights slider drag.
 */
export function renderReplayBarHtml({ idPrefix = "" } = {}) {
  const idAttr = (suffix) => (idPrefix ? ` id="${idPrefix}-${suffix}"` : "");
  return `
    <div class="sf-replay-bar"${idAttr("replay-bar")} data-sr-bar aria-label="5-minute replay bar">
      <button type="button" class="sf-rbtn"${idAttr("replay-play")} data-sr-play>▶ Play</button>
      <button type="button" class="sf-rbtn"${idAttr("replay-prev")} data-sr-prev>−5m</button>
      <input type="range" class="sf-replay-slider"${idAttr("replay-slider")} data-sr-slider min="0" max="0" step="1" aria-label="5-minute interval replay slider" />
      <button type="button" class="sf-rbtn"${idAttr("replay-next")} data-sr-next>+5m</button>
      <span class="sf-replay-time"${idAttr("replay-time")} data-sr-time>—</span>
      <button type="button" class="sf-rbtn is-active"${idAttr("replay-live")} data-sr-live>Latest</button>
    </div>`;
}

/**
 * Create an independent sector-flow + 5-minute replay state store.
 */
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

    const dateSelect = rootEl.querySelector("[data-sr-date]");
    if (dateSelect) {
      const nextKey = dateOpts.join(",");
      if (dateSelect.dataset.datesKey !== nextKey) {
        dateSelect.dataset.datesKey = nextKey;
        dateSelect.innerHTML = dateOpts
          .map((dt) => `<option value="${dt}">${formatDisplayDate(dt)}</option>`)
          .join("");
      }
      if (activeDate && dateSelect.value !== activeDate) {
        dateSelect.value = activeDate;
      }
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
      const slider = e.target.closest("[data-sr-slider]");
      if (slider) {
        stopPlayback({ notify: false });
        state.replayIdx = Number(slider.value);
        onUpdate("scrub");
      }
    });

    rootEl.addEventListener("pointerdown", (e) => {
      if (e.target.closest("[data-sr-slider]")) {
        state.draggingSlider = true;
      }
    });

    rootEl.addEventListener("click", (e) => {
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
