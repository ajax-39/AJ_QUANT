import { exchangeSession, istDate, latestTradingSession } from "./exchange-calendar.js";
import { formatDisplayDate } from "./format.js";
import { openStockChartModal } from "./stock-chart-modal.js";

const pickerStates = new Map();
let globalOutsideBound = false;
const activeRefreshers = new Map();

function getPickerState(id, fallbackDate) {
  let st = pickerStates.get(id);
  if (!st) {
    st = { open: false, month: String(fallbackDate || istDate(Date.now())).slice(0, 7) };
    pickerStates.set(id, st);
  }
  return st;
}

function ensureGlobalOutsideClick() {
  if (globalOutsideBound || typeof document === "undefined") return;
  globalOutsideBound = true;
  document.addEventListener("click", (e) => {
    if (e.target?.closest?.(".rl-cal-wrap")) return;
    let changed = false;
    for (const [id, st] of pickerStates.entries()) {
      if (st.open) {
        st.open = false;
        changed = true;
        const fn = activeRefreshers.get(id);
        if (fn) fn();
      }
    }
    return changed;
  });
}

function esc(v) {
  return String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Render a reusable NSE trading-day calendar picker with an adjacent "N" button
 * that opens the NIFTY 50 chart for the selected date.
 */
export function renderDateCalendarHtml({
  id,
  date,
  cachedDates = [],
  availableDates = [],
  maxDays = 45,
  compact = false,
  showNiftyBtn = true,
  showStatusPill = true,
} = {}) {
  const activeDate = String(date || latestTradingSession(Date.now()).date).trim();
  const st = getPickerState(id, activeDate);
  const todayIst = istDate(Date.now());
  const minDateIst = maxDays > 0 ? istDate(Date.now() - maxDays * 86400000) : "0000-00-00";
  const cachedSet = new Set([...(cachedDates || []), ...(availableDates || [])].filter(Boolean));
  const isDateCached = cachedSet.has(activeDate);

  let popoverHtml = "";
  if (st.open) {
    const activeYm = st.month || activeDate.slice(0, 7);
    const [yrStr, moStr] = activeYm.split("-");
    const yr = Number(yrStr);
    const mo = Number(moStr);
    const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const firstDow = new Date(Date.UTC(yr, mo - 1, 1)).getUTCDay();
    const daysInMonth = new Date(Date.UTC(yr, mo, 0)).getUTCDate();
    const prevDate = new Date(Date.UTC(yr, mo - 2, 1));
    const nextDate = new Date(Date.UTC(yr, mo, 1));
    const prevYm = `${prevDate.getUTCFullYear()}-${String(prevDate.getUTCMonth() + 1).padStart(2, "0")}`;
    const nextYm = `${nextDate.getUTCFullYear()}-${String(nextDate.getUTCMonth() + 1).padStart(2, "0")}`;
    const canNext = `${nextYm}-01` <= todayIst;

    const cells = [];
    for (let i = 0; i < firstDow; i++) {
      cells.push('<span class="rl-cal-pad"></span>');
    }
    for (let day = 1; day <= daysInMonth; day++) {
      const ds = `${yrStr}-${moStr}-${String(day).padStart(2, "0")}`;
      const isFuture = ds > todayIst;
      const isCached = cachedSet.has(ds);
      const sess = exchangeSession(ds);
      const selectable = !isFuture && (isCached || (maxDays > 0 && ds >= minDateIst && sess.trading));
      const isSelected = ds === activeDate;
      const tip = isFuture
        ? "Future date"
        : !sess.trading
          ? `${sess.name} (Closed)`
          : isCached
            ? `${formatDisplayDate(ds)} · Cached`
            : selectable
              ? `${formatDisplayDate(ds)} · Click to fetch & cache`
              : `Outside ${maxDays}-day backtest window`;
      cells.push(
        `<button type="button" class="rl-cal-day${isSelected ? " is-selected" : ""}${isCached ? " is-cached" : selectable ? " is-fetchable" : ""}" data-cal-id="${esc(id)}" data-cal-date="${ds}" ${selectable ? "" : "disabled"} title="${esc(tip)}">${day}</button>`,
      );
    }

    popoverHtml = `
      <div class="rl-cal-popover" data-cal-popover="${esc(id)}">
        <div class="rl-cal-head">
          <button type="button" class="rl-cal-nav" data-cal-id="${esc(id)}" data-cal-month="${prevYm}" title="Previous month">&#8249;</button>
          <span class="rl-cal-title">${monthNames[mo - 1] || ""} ${yr}</span>
          <button type="button" class="rl-cal-nav" data-cal-id="${esc(id)}" data-cal-month="${nextYm}" ${canNext ? "" : "disabled"} title="Next month">&#8250;</button>
        </div>
        <div class="rl-cal-dow"><span>Su</span><span>Mo</span><span>Tu</span><span>We</span><span>Th</span><span>Fr</span><span>Sa</span></div>
        <div class="rl-cal-grid">${cells.join("")}</div>
        <div class="rl-cal-legend">
          <span><i class="rl-cal-dot cached"></i>Cached</span>
          <span><i class="rl-cal-dot fetch"></i>Fetchable (${maxDays}d)</span>
        </div>
      </div>
    `;
  }

  const pillHtml = showStatusPill
    ? `<span class="rl-cal-pill ${isDateCached ? "is-cached" : "is-fetch"}">${isDateCached ? "Cached" : "Fetch"}</span>`
    : "";

  return `
    <div class="rl-cal-row" data-cal-row="${esc(id)}">
      <div class="rl-cal-wrap">
        <button type="button" class="rl-btn rl-cal-trigger${compact ? " is-compact" : ""}" data-cal-toggle="${esc(id)}" title="Select trading date">
          <span>&#128197; ${esc(formatDisplayDate(activeDate) || "Select Date")}</span>
          ${pillHtml}
        </button>
        ${popoverHtml}
      </div>
      ${
        showNiftyBtn
          ? `<button type="button" class="rl-btn rl-nifty-btn" data-cal-nifty="${esc(id)}" data-cal-nifty-date="${esc(activeDate)}" title="Open NIFTY 50 chart for ${esc(formatDisplayDate(activeDate))}">N</button>`
          : ""
      }
    </div>
  `;
}

/**
 * Bind interactive events for a rendered date calendar picker + "N" button.
 */
export function bindDateCalendar(container, { id, date, onSelectDate, onOpenNifty, onRefresh } = {}) {
  if (!container) return;
  ensureGlobalOutsideClick();
  const activeDate = String(date || latestTradingSession(Date.now()).date).trim();
  const st = getPickerState(id, activeDate);
  if (typeof onRefresh === "function") {
    activeRefreshers.set(id, onRefresh);
  }

  container.querySelector(`[data-cal-toggle="${id}"]`)?.addEventListener("click", (e) => {
    e.stopPropagation();
    st.open = !st.open;
    if (st.open && !st.month) {
      st.month = activeDate.slice(0, 7);
    }
    if (onRefresh) onRefresh();
  });

  container.querySelectorAll(`[data-cal-month][data-cal-id="${id}"]`).forEach((btn) =>
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      st.month = btn.dataset.calMonth || st.month;
      if (onRefresh) onRefresh();
    }),
  );

  container.querySelectorAll(`[data-cal-date][data-cal-id="${id}"]`).forEach((btn) =>
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const picked = btn.dataset.calDate;
      if (!picked || btn.disabled) return;
      st.open = false;
      st.month = picked.slice(0, 7);
      if (onSelectDate) onSelectDate(picked);
    }),
  );

  container.querySelector(`[data-cal-nifty="${id}"]`)?.addEventListener("click", (e) => {
    e.stopPropagation();
    const d = e.currentTarget.dataset.calNiftyDate || activeDate;
    if (onOpenNifty) {
      onOpenNifty(d);
    } else {
      openStockChartModal({
        date: d,
        queue: [{ kind: "sector", sector: "NIFTY 50", sym: "NIFTY 50" }],
        index: 0,
      });
    }
  });
}
