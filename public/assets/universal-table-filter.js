import { istDate } from "./exchange-calendar.js";
import { setChartPrefs } from "./chart-prefs.js";
import { ensureRangeSymbols, hasRangeBox } from "./ajax-range.js";
export { ensureRangeSymbols, hasRangeBox, hasRangeBox as hasRangeSignal };

const LIVE_TTL_MS = 30_000;
const signalsCache = new Map();
const signalsInflight = new Map();
const flowMapCache = new Map();
const flowMapInflight = new Map();
const timelineCache = new Map();
const timelineInflight = new Map();

function esc(v) {
  return String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Create default state matching the universal Filters popover.
 */
export function createFilterState(overrides = {}) {
  return {
    pdhl: false,
    pdhlPending: false,
    ob: false,
    obMode: "smc",
    smcObTf: 10,
    obClearance: false,
    obMax1Pct: false,
    obEmaTouch: false,
    multiLevel: false,
    turnover: false,
    orb: false,
    ema: false,
    range: false,
    emaAlign: "yes",
    sector: "all",
    search: "",
    menuOpen: false,
    sortKey: null,
    sortDir: "desc",
    ...overrides,
  };
}

/**
 * Compute Option A Max Move % vs previousClose across bars up to cutoffMs.
 */
export function computeStockMaxMovePct(stock, cutoffMs = null) {
  if (cutoffMs == null && stock?.maxMovePct != null && Number.isFinite(Number(stock.maxMovePct))) {
    return Number(stock.maxMovePct);
  }
  const bars = Array.isArray(stock?.bars) ? stock.bars : [];
  const prevClose = Number(stock?.previousClose ?? stock?.prevClose ?? bars[0]?.open ?? 0);
  if (!(prevClose > 0) || !bars.length) return null;

  let dayHigh = -Infinity;
  let dayLow = Infinity;
  for (const b of bars) {
    const t = Number(b.time ?? b.ts);
    if (cutoffMs != null && Number.isFinite(t) && t > cutoffMs) continue;
    const c = Number(b.close ?? b.c);
    const h = Number(b.high ?? b.h ?? c);
    const l = Number(b.low ?? b.l ?? c);
    if (Number.isFinite(h) && h > dayHigh) dayHigh = h;
    if (Number.isFinite(l) && l < dayLow) dayLow = l;
  }
  const up = dayHigh > 0 && Number.isFinite(dayHigh) ? ((dayHigh - prevClose) / prevClose) * 100 : null;
  const down = dayLow > 0 && Number.isFinite(dayLow) ? ((dayLow - prevClose) / prevClose) * 100 : null;
  if (up == null && down == null) return null;
  if (up == null) return Number(down.toFixed(2));
  if (down == null) return Number(up.toFixed(2));
  return Number((Math.abs(up) >= Math.abs(down) ? up : down).toFixed(2));
}

export function formatSignedPctText(val) {
  const n = Number(val);
  if (val == null || !Number.isFinite(n)) return "—";
  return `${n > 0 ? "+" : ""}${n.toFixed(2)}%`;
}

/**
 * Synchronously return cached per-symbol universal signals map for a date, fetching in background if needed.
 */
export function ensureUniversalStockSignals(date = "", { smcObTf = 10, onReady, force = false } = {}) {
  const target = String(date || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(target)) return null;
  const resolvedTf = Math.max(1, Math.min(60, Number(smcObTf) || 10));
  const cacheKey = `${target}|${resolvedTf}`;

  const cached = signalsCache.get(cacheKey);
  const now = Date.now();
  const isToday = target === istDate(now);
  const stale = force || !cached || (isToday && now - cached.fetchedAt > LIVE_TTL_MS);

  if (stale && !signalsInflight.has(cacheKey)) {
    const req = fetch(
      `/api/replay/gainers-losers?date=${encodeURIComponent(target)}&smcObTf=${resolvedTf}`,
      {
        headers: { Accept: "application/json" },
        cache: "no-store",
      },
    )
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (!json) return null;
        const map = new Map();
        for (const r of [...(json.gainers || []), ...(json.losers || [])]) {
          if (r?.symbol) map.set(r.symbol, r);
        }
        const entry = { date: json.date || target, smcObTf: resolvedTf, fetchedAt: Date.now(), map };
        signalsCache.set(cacheKey, entry);
        if (onReady) onReady(entry.map, entry.date);
        return entry;
      })
      .catch(() => null)
      .finally(() => {
        signalsInflight.delete(cacheKey);
      });
    signalsInflight.set(cacheKey, req);
  } else if (stale && signalsInflight.has(cacheKey) && onReady) {
    signalsInflight.get(cacheKey).then((e) => {
      if (e) onReady(e.map, e.date);
    });
  }

  return cached?.map || null;
}

/**
 * Compute 1-based live bullish/bearish rankings sorted by netFlowCr descending.
 */
export function computeSectorRankings(sectors) {
  const list = (Array.isArray(sectors) ? sectors : []).filter((sec) => sec && sec.sector);
  const bulls = list
    .filter((s) => (Number(s.netFlowCr) || 0) >= 0)
    .sort(
      (a, b) =>
        (Number(b.netFlowCr) || 0) - (Number(a.netFlowCr) || 0) ||
        String(a.sector).localeCompare(String(b.sector)),
    );
  const bears = list
    .filter((s) => (Number(s.netFlowCr) || 0) < 0)
    .sort(
      (a, b) =>
        (Number(a.netFlowCr) || 0) - (Number(b.netFlowCr) || 0) ||
        String(a.sector).localeCompare(String(b.sector)),
    );
  const metaMap = new Map();
  bulls.forEach((sec, idx) => {
    metaMap.set(sec.sector, {
      sector: sec.sector,
      name: sec.name || sec.sector,
      rank: idx + 1,
      total: bulls.length,
      netFlowCr: Number(sec.netFlowCr) || 0,
      polarity: "bullish",
    });
  });
  bears.forEach((sec, idx) => {
    metaMap.set(sec.sector, {
      sector: sec.sector,
      name: sec.name || sec.sector,
      rank: idx + 1,
      total: bears.length,
      netFlowCr: Number(sec.netFlowCr) || 0,
      polarity: "bearish",
    });
  });
  return metaMap;
}

/**
 * Synchronously return cached per-symbol Inflow / Outflow / Net Flow map from /api/sector-flow.
 */
export function ensureSectorFlowBySymbol(date = "", { onReady, force = false } = {}) {
  const key = String(date || "").trim() || "__latest__";
  const cached = flowMapCache.get(key);
  const now = Date.now();
  const stale =
    force ||
    !cached ||
    ((cached.mode === "live" || key === "__latest__" || key === istDate(now)) &&
      now - cached.fetchedAt > LIVE_TTL_MS);

  if (stale && !flowMapInflight.has(key)) {
    const qs = /^\d{4}-\d{2}-\d{2}$/.test(key) ? `?date=${encodeURIComponent(key)}` : "";
    const req = fetch(`/api/sector-flow${qs}`, {
      headers: { Accept: "application/json" },
      cache: "no-store",
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (!json || !Array.isArray(json.sectors)) return null;
        const map = new Map();
        for (const sec of json.sectors) {
          for (const st of sec.stocks || []) {
            if (st?.symbol) {
              map.set(st.symbol, { ...st, sector: st.sector || sec.sector });
            }
          }
        }
        const entry = {
          sessionDate: json.sessionDate || "",
          mode: json.mode || "last_session",
          fetchedAt: Date.now(),
          map,
          sectorMetaMap: computeSectorRankings(json.sectors),
        };
        if (entry.map.size > 0) {
          flowMapCache.set(key, entry);
          if (entry.sessionDate) flowMapCache.set(entry.sessionDate, entry);
        }
        if (onReady) onReady(entry.map, entry.sessionDate, entry);
        return entry;
      })
      .catch(() => null)
      .finally(() => {
        flowMapInflight.delete(key);
      });
    flowMapInflight.set(key, req);
  } else if (stale && flowMapInflight.has(key) && onReady) {
    flowMapInflight.get(key).then((e) => {
      if (e) onReady(e.map, e.sessionDate, e);
    });
  }

  return cached || null;
}

/**
 * Fetch and cache 5-minute sector money-flow timeline frames for a session date.
 */
export function ensureSectorTimeline(date = "", { onReady, force = false } = {}) {
  const key = String(date || "").trim() || "__latest__";
  const cached = timelineCache.get(key);
  const now = Date.now();
  const stale =
    force ||
    !cached ||
    ((key === "__latest__" || key === istDate(now)) && now - cached.fetchedAt > LIVE_TTL_MS);

  if (stale && !timelineInflight.has(key)) {
    const qs = /^\d{4}-\d{2}-\d{2}$/.test(key) ? `?date=${encodeURIComponent(key)}` : "";
    const req = fetch(`/api/sector-flow/timeline${qs}`, {
      headers: { Accept: "application/json" },
      cache: "no-store",
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (!json || !Array.isArray(json.frames)) return null;
        const symbolSectorMap = new Map();
        const frames = json.frames
          .map((f) => {
            const sectors = Array.isArray(f?.sectors) ? f.sectors : [];
            for (const sec of sectors) {
              for (const st of sec.stocks || []) {
                if (st?.symbol && !symbolSectorMap.has(st.symbol)) {
                  symbolSectorMap.set(st.symbol, st.sector || sec.sector);
                }
              }
            }
            return {
              ts: Number(f.ts),
              time: f.time || "",
              rankMap: computeSectorRankings(sectors),
            };
          })
          .filter((f) => Number.isFinite(f.ts))
          .sort((a, b) => a.ts - b.ts);
        const entry = {
          sessionDate: json.sessionDate || "",
          fetchedAt: Date.now(),
          symbolSectorMap,
          frames,
        };
        if (entry.frames.length > 0) {
          timelineCache.set(key, entry);
          if (entry.sessionDate) timelineCache.set(entry.sessionDate, entry);
        }
        if (onReady) onReady(entry);
        return entry;
      })
      .catch(() => null)
      .finally(() => {
        timelineInflight.delete(key);
      });
    timelineInflight.set(key, req);
  } else if (stale && timelineInflight.has(key) && onReady) {
    timelineInflight.get(key).then((e) => {
      if (e) onReady(e);
    });
  }

  return cached || null;
}

/**
 * Clear cached sector flow and timeline entries for a date after a fresh backfill completes.
 */
export function invalidateSectorCaches(date = "") {
  const key = String(date || "").trim();
  if (key) {
    flowMapCache.delete(key);
    timelineCache.delete(key);
  }
  flowMapCache.delete("__latest__");
  timelineCache.delete("__latest__");
}

/**
 * Look up a stock's directional sector rank at the latest 5-minute snapshot <= closeTime.
 */
export function lookupSectorRankAtTime(timelineEntry, { symbol = "", sector = "", closeTime = null } = {}) {
  const frames = timelineEntry?.frames;
  if (!Array.isArray(frames) || !frames.length || !Number.isFinite(Number(closeTime))) return null;
  const sym = String(symbol || "").trim().toUpperCase();
  const resolvedSector = String(sector || (sym ? timelineEntry?.symbolSectorMap?.get(sym) : "") || "").trim();
  if (!resolvedSector) return null;
  const targetMs = Number(closeTime);
  let matched = null;
  for (const f of frames) {
    if (f.ts <= targetMs) matched = f;
    else break;
  }
  if (!matched) return null;
  return matched.rankMap?.get(resolvedSector) || null;
}

/**
 * Render sector name + live money-flow rank & bullish/bearish pill for chart headers.
 */
export function renderSectorRankBadgeHtml({ symbol = "", sector = "", date = "", onReady } = {}) {
  const sym = String(symbol || "").trim().toUpperCase();
  const flowInfo = ensureSectorFlowBySymbol(date, { onReady });
  const flowStock = sym ? flowInfo?.map?.get(sym) : null;
  const resolvedSector = String(sector || flowStock?.sector || "").trim();
  if (!resolvedSector) return "";
  const meta = flowInfo?.sectorMetaMap?.get(resolvedSector) || null;
  if (!meta) {
    return `<span class="utf-sector-badge is-neutral" data-sector-name="${esc(resolvedSector)}" title="${esc(resolvedSector)}">${esc(resolvedSector)}</span>`;
  }
  const isBull = meta.netFlowCr >= 0;
  const cls = isBull ? "is-bull" : "is-bear";
  const absCr = Math.abs(meta.netFlowCr);
  const netText = `${isBull ? "+" : "\u2212"}\u20B9${absCr > 0 && absCr < 10 ? absCr.toFixed(1) : Math.round(absCr).toLocaleString("en-IN")} cr`;
  const tip = `${meta.sector} \u00B7 Live Rank #${meta.rank}/${meta.total} (${isBull ? "Bullish Inflow" : "Bearish Outflow"} ${netText})`;
  return `<span class="utf-sector-badge ${cls}" data-sector-name="${esc(meta.sector)}" title="${esc(tip)}">${esc(meta.sector)} #${meta.rank}</span>`;
}

export function pickMatchingSmcObHit(row, f) {
  const wantClear = Boolean(f?.obClearance);
  const wantMax1 = Boolean(f?.obMax1Pct);
  const wantEma = Boolean(f?.obEmaTouch);
  const hits = Array.isArray(row?.smcObHits) ? row.smcObHits : null;
  if (hits && hits.length) {
    const matchesFilters = (h) =>
      (!wantClear || h.cleared1Pct) &&
      (!wantMax1 || h.within1PctCandle) &&
      (!wantEma || h.emaTouch);
    return (
      hits.find((h) => (h.confirmStatus || "confirmed") === "confirmed" && matchesFilters(h)) ||
      hits.find(matchesFilters) ||
      null
    );
  }
  if (wantMax1 || wantEma) return null;
  const ts = wantClear ? row?.smcObClearedTs : row?.smcObTs;
  if (ts == null) return null;
  return {
    ts,
    timeIst: wantClear ? row?.smcObClearedTimeIst : row?.smcObTimeIst,
    nextLevelDistPct: row?.smcObNextLevelPct ?? null,
    nextLevelLabel: row?.smcObNextLevelLabel ?? null,
  };
}

/**
 * Merge cached breakout / EMA signal timestamps onto stock rows, respecting optional replay cutoffMs.
 */
export function enrichRowsWithUniversalSignals(rows, signalsMap, { cutoffMs = null } = {}) {
  if (!Array.isArray(rows) || !rows.length) return [];
  const atOrBefore = (ts) => ts != null && (cutoffMs == null || ts <= cutoffMs);

  return rows.map((r) => {
    const sig = signalsMap?.get(r.symbol);
    const maxMovePct = computeStockMaxMovePct(r, cutoffMs) ?? sig?.maxMovePct ?? null;
    if (!sig) {
      return maxMovePct !== r.maxMovePct ? { ...r, maxMovePct } : r;
    }

    const pdhlBreakoutTs = r.pdhlBreakoutTs ?? (atOrBefore(sig.pdhlBreakoutTs) ? sig.pdhlBreakoutTs : null);
    const firstObTs = r.firstObTs ?? (atOrBefore(sig.firstObTs) ? sig.firstObTs : null);
    const smcObTs = r.smcObTs ?? (atOrBefore(sig.smcObTs) ? sig.smcObTs : null);
    const smcObClearedTs = r.smcObClearedTs ?? (atOrBefore(sig.smcObClearedTs) ? sig.smcObClearedTs : null);
    const smcObHits =
      r.smcObHits ??
      (Array.isArray(sig.smcObHits)
        ? sig.smcObHits
            .filter((h) => atOrBefore(h.ts ?? h.alertTs))
            .map((h) =>
              cutoffMs != null && h.alertTs != null && h.alertTs <= cutoffMs && (h.ts == null || h.ts > cutoffMs)
                ? { ...h, ts: null, timeIst: null, confirmTs: null, confirmTimeIst: null, confirmStatus: "pending" }
                : h,
            )
        : undefined);
    const orbBreakoutTs = r.orbBreakoutTs ?? (atOrBefore(sig.orbBreakoutTs) ? sig.orbBreakoutTs : null);

    return {
      ...r,
      maxMovePct,
      pdhlBreakoutTs,
      pdhlBreakoutTimeIst: r.pdhlBreakoutTimeIst ?? (pdhlBreakoutTs != null ? sig.pdhlBreakoutTimeIst : null),
      firstObTs,
      firstObTimeIst: r.firstObTimeIst ?? (firstObTs != null ? sig.firstObTimeIst : null),
      smcObTs,
      smcObTimeIst: r.smcObTimeIst ?? (smcObTs != null ? sig.smcObTimeIst : null),
      smcObClearedTs,
      smcObClearedTimeIst: r.smcObClearedTimeIst ?? (smcObClearedTs != null ? sig.smcObClearedTimeIst : null),
      smcObNextLevelPct: r.smcObNextLevelPct ?? (smcObClearedTs != null ? sig.smcObNextLevelPct ?? null : null),
      smcObNextLevelLabel: r.smcObNextLevelLabel ?? (smcObClearedTs != null ? sig.smcObNextLevelLabel ?? null : null),
      smcObHits,
      orbBreakoutTs,
      orbBreakoutTimeIst: r.orbBreakoutTimeIst ?? (orbBreakoutTs != null ? sig.orbBreakoutTimeIst : null),
      dailyEmaBias: r.dailyEmaBias ?? sig.dailyEmaBias ?? null,
      dailyEmaAligned: r.dailyEmaAligned ?? sig.dailyEmaAligned ?? null,
      turnoverPass: r.turnoverPass ?? sig.turnoverPass ?? null,
      turnoverWindow: r.turnoverWindow ?? sig.turnoverWindow ?? null,
    };
  });
}

/**
 * Filter rows according to the universal filter state.
 */
export function applyUniversalFilterRows(
  rows,
  f,
  { getSymbol = (r) => r.symbol, getSector = (r) => r.sector || "" } = {},
) {
  let list = Array.isArray(rows) ? [...rows] : [];
  if (!f) return list;

  if (f.pdhl && !f.pdhlPending) {
    list = list.filter((r) => r.pdhlBreakoutTs != null);
  }
  const hasSmcSub =
    (f.obMode || "smc") === "smc" && Boolean(f.obClearance || f.obMax1Pct || f.obEmaTouch);
  if (f.ob || hasSmcSub) {
    const mode = f.obMode || "smc";
    if (mode === "smc") {
      list = list.filter((r) => pickMatchingSmcObHit(r, f) != null);
    } else {
      list = list.filter((r) => r.firstObTs != null);
    }
  }
  if (f.orb) {
    list = list.filter((r) => r.orbBreakoutTs != null);
  }
  if (f.ema) {
    const want = f.emaAlign !== "no";
    list = list.filter((r) => r.dailyEmaAligned === want);
  }
  if (f.range) {
    const dateKey = f.rangeDate || "";
    ensureRangeSymbols(dateKey);
    list = list.filter((r) => hasRangeBox(getSymbol(r), dateKey) === true);
  }
  if (f.multiLevel) {
    list = list.filter((r) => Array.isArray(r.smcObHits) && r.smcObHits.some((h) => h.isAPlus));
  }
  if (f.turnover) {
    list = list.filter((r) => r.turnoverPass === true);
  }
  if (f.sector && f.sector !== "all") {
    list = list.filter((r) => String(getSector(r) || "") === f.sector);
  }
  const q = String(f.search || "").trim().toUpperCase();
  if (q) {
    list = list.filter((r) => String(getSymbol(r) || "").toUpperCase().includes(q));
  }
  return list;
}

/**
 * Toggle column sort direction (first click -> desc, repeated click -> flips asc <-> desc).
 */
export function toggleColumnSort(stateObj, key) {
  const defaultDir = /^(symbol|sym|stock)$/i.test(String(key || "")) ? "asc" : "desc";
  if (stateObj.sortKey === key) {
    stateObj.sortDir = stateObj.sortDir === "desc" ? "asc" : "desc";
  } else {
    stateObj.sortKey = key;
    stateObj.sortDir = defaultDir;
  }
}

/**
 * Auto-sort a sector's stocks by % Change descending (bullish) or ascending (bearish) on sector click.
 */
export function applySectorDirectionSort(filterState, netFlowCr) {
  if (!filterState) return filterState;
  const isBull = Number(netFlowCr || 0) >= 0;
  filterState.sortKey = "changePct";
  filterState.sortDir = isBull ? "desc" : "asc";
  return filterState;
}

/**
 * Numeric-aware sort keeping null/NaN values at the bottom regardless of asc/desc.
 */
export function sortNumericRows(
  rows,
  {
    sortKey = null,
    sortDir = "desc",
    accessors = {},
    defaultComparator = null,
    tieBreak = (a, b) => String(a.symbol || "").localeCompare(String(b.symbol || "")),
  } = {},
) {
  const list = Array.isArray(rows) ? [...rows] : [];
  if (!sortKey) {
    return defaultComparator ? list.sort(defaultComparator) : list;
  }

  const getVal = accessors[sortKey] || ((r) => r?.[sortKey]);
  const asc = sortDir === "asc";

  return list.sort((a, b) => {
    const rawA = getVal(a);
    const rawB = getVal(b);
    const numA = rawA === "" || rawA == null ? NaN : Number(rawA);
    const numB = rawB === "" || rawB == null ? NaN : Number(rawB);
    const finA = Number.isFinite(numA);
    const finB = Number.isFinite(numB);

    if (finA !== finB) return finA ? -1 : 1;
    if (finA && finB && numA !== numB) {
      return asc ? numA - numB : numB - numA;
    }
    if (typeof rawA === "string" && typeof rawB === "string" && !finA && !finB) {
      const cmp = rawA.localeCompare(rawB);
      if (cmp !== 0) return asc ? cmp : -cmp;
    }
    return tieBreak(a, b);
  });
}

/**
 * Render clickable sortable column header button with arrow indicator.
 */
export function renderSortableThHtml({
  label,
  key,
  activeKey = null,
  sortDir = "desc",
  align = "left",
  className = "",
  title = "",
} = {}) {
  const isActive = activeKey === key;
  const arrow = isActive ? (sortDir === "asc" ? "▲" : "▼") : "⇅";
  const alignCls = align === "right" ? "num" : align === "center" ? "center" : "";
  const thClass = [alignCls, className].filter(Boolean).join(" ");
  return `<th${thClass ? ` class="${thClass}"` : ""}><button type="button" class="utf-th-sort${isActive ? " is-active" : ""}" data-utf-sort="${esc(key)}" title="${esc(title || `Sort by ${label} (${isActive && sortDir === "desc" ? "Asc" : "Desc"})`)}"><span>${esc(label)}</span><span class="utf-sort-arrow" aria-hidden="true">${arrow}</span></button></th>`;
}

export function countActiveUniversalFilters(f) {
  if (!f) return 0;
  const isSmc = (f.obMode || "smc") === "smc";
  return (
    (f.pdhl ? 1 : 0) +
    (f.ob ? 1 : 0) +
    (isSmc && f.obClearance ? 1 : 0) +
    (isSmc && f.obMax1Pct ? 1 : 0) +
    (isSmc && f.obEmaTouch ? 1 : 0) +
    (f.orb ? 1 : 0) +
    (f.ema ? 1 : 0) +
    (f.range ? 1 : 0) +
    (f.multiLevel ? 1 : 0) +
    (f.turnover ? 1 : 0) +
    (f.sector && f.sector !== "all" ? 1 : 0)
  );
}

/**
 * Render the compact universal Filters dropdown matching the app's design system.
 */
export function renderUniversalFilterMenuHtml({
  f,
  sectors = [],
  showSector = true,
  alignRight = false,
} = {}) {
  const activeCount = countActiveUniversalFilters(f);
  const isSmc = (f?.obMode || "smc") === "smc";
  const obSubCount = (f?.obClearance ? 1 : 0) + (f?.obMax1Pct ? 1 : 0) + (f?.obEmaTouch ? 1 : 0);
  return `
    <details class="rl-ind-menu utf-filter-menu"${f?.menuOpen ? " open" : ""}>
      <summary class="rl-btn ${activeCount ? "active" : ""}">Filters${activeCount ? ` (${activeCount})` : ""} ▾</summary>
      <div class="rl-ind-panel utf-filter-panel${alignRight ? " is-right" : ""}" style="min-width:215px">
        <div class="rl-ind-group" style="flex-direction:row;justify-content:space-between;padding-bottom:6px">
          <button type="button" class="rl-btn" data-utf-preset="all4" style="padding:3px 8px;font-size:11px">All</button>
          <button type="button" class="rl-btn" data-utf-preset="clear" style="padding:3px 8px;font-size:11px">Clear</button>
        </div>
        <label class="rl-ind-row" title="PDHL Breakout (≤ 1:00 PM IST)">
          <input type="checkbox" data-utf-key="pdhl" ${f?.pdhl ? "checked" : ""} />
          <span>PDHL</span>
        </label>
        <label class="rl-ind-row" title="30M / 1H ORB Breakout (≤ 1:00 PM IST)">
          <input type="checkbox" data-utf-key="orb" ${f?.orb ? "checked" : ""} />
          <span>ORB</span>
        </label>
        <div class="rl-ind-group">
          <label class="rl-ind-row" title="Order Block Confirmed (≤ 1:00 PM IST)">
            <input type="checkbox" data-utf-key="ob" ${f?.ob ? "checked" : ""} />
            <span>OB</span>
          </label>
          <details class="rl-ind-sub-details utf-ob-sub-details"${f?.obSubOpen ? " open" : ""}>
            <summary class="rl-ind-sub-summary">OB Subfilter${obSubCount ? ` (${obSubCount})` : ""} ▾</summary>
            <div class="rl-ind-sub">
              <label class="rl-ind-subrow" title="Order Block detection mode">
                <span>Type</span>
                <select class="rl-select rl-ind-sel" data-utf-key="obMode">
                  <option value="smc" ${isSmc ? "selected" : ""}>SMC OB</option>
                  <option value="engine" ${f?.obMode === "engine" ? "selected" : ""}>Engine OB</option>
                </select>
              </label>
              <label class="rl-ind-subrow" title="Timeframe for SMC Order Block evaluation">
                <span>TF</span>
                <select class="rl-select rl-ind-sel" data-utf-key="smcObTf" ${isSmc ? "" : "disabled"}>
                  ${[1, 5, 10, 15, 30].map((tf) => `<option value="${tf}" ${Number(f?.smcObTf || 10) === tf ? "selected" : ""}>${tf}M</option>`).join("")}
                </select>
              </label>
              <label class="rl-ind-subrow" title="Keep stocks where after an OB candle closes, the next level (PDHL, 30M/1H ORB, Pivot) ahead is at least 1% away">
                <input type="checkbox" data-utf-key="obClearance" ${f?.obClearance ? "checked" : ""} ${isSmc ? "" : "disabled"} />
                <span>Next Level ≥ 1%</span>
              </label>
              <label class="rl-ind-subrow" title="Keep only OB candles whose candle % change is ≤ 1% (avoids oversized >1% OB candles)">
                <input type="checkbox" data-utf-key="obMax1Pct" ${f?.obMax1Pct ? "checked" : ""} ${isSmc ? "" : "disabled"} />
                <span>OB Candle ≤ 1%</span>
              </label>
              <label class="rl-ind-subrow" title="Require any candle in the OB pattern to touch 9 EMA or 20 EMA (body or wick)">
                <input type="checkbox" data-utf-key="obEmaTouch" ${f?.obEmaTouch ? "checked" : ""} ${isSmc ? "" : "disabled"} />
                <span>EMA (9/20) Touch</span>
              </label>
            </div>
          </details>
        </div>
        <label class="rl-ind-row" title="Multi-Level Breakout: OB yellow candle touched PDHL + formed 30M/1H levels (A+)">
          <input type="checkbox" data-utf-key="multiLevel" ${f?.multiLevel ? "checked" : ""} />
          <span>Multi-Level Breakout (A+)</span>
        </label>
        <label class="rl-ind-row" title="1D Consolidation Box Range Detected">
          <input type="checkbox" data-utf-key="range" ${f?.range ? "checked" : ""} />
          <span>Range</span>
        </label>
        <label class="rl-ind-row" title="Bullish: 1st 15M or 30M Turnover > ₹15 Cr · Bearish: Always True">
          <input type="checkbox" data-utf-key="turnover" ${f?.turnover ? "checked" : ""} />
          <span>Turnover (&gt; ₹15 Cr)</span>
        </label>
        <label class="rl-ind-row" title="Daily EMA (9 vs 20) aligned with trade direction">
          <input type="checkbox" data-utf-key="ema" ${f?.ema ? "checked" : ""} />
          <span>EMA</span>
        </label>
        ${
          showSector
            ? `<label class="rl-ind-subrow" style="padding-top:4px;border-top:1px solid rgba(255,255,255,0.06)">
                <span>Sector</span>
                <select class="rl-select rl-ind-sel" data-utf-key="sector" style="max-width:135px">
                  <option value="all" ${(f?.sector || "all") === "all" ? "selected" : ""}>All Sectors</option>
                  ${sectors.map((s) => `<option value="${esc(s)}" ${f?.sector === s ? "selected" : ""}>${esc(s)}</option>`).join("")}
                </select>
              </label>`
            : ""
        }
      </div>
    </details>
  `;
}

/**
 * Bind delegated events for universal filters and sortable numeric column headers inside `hostEl`.
 */
export function bindUniversalTableInteractions(
  hostEl,
  getFilterState,
  { onUpdate, onSortColumn, onSortSelect } = {},
) {
  if (!hostEl || hostEl.dataset.utfBound === "1") return;
  hostEl.dataset.utfBound = "1";

  hostEl.addEventListener(
    "toggle",
    (e) => {
      const sub = e.target.closest(".utf-ob-sub-details");
      if (sub) {
        const f = getFilterState();
        if (f) f.obSubOpen = sub.open;
        return;
      }
      const menu = e.target.closest(".utf-filter-menu");
      if (!menu) return;
      const f = getFilterState();
      if (f) f.menuOpen = menu.open;
    },
    true,
  );

  hostEl.addEventListener("click", (e) => {
    const sortBtn = e.target.closest("[data-utf-sort]");
    if (sortBtn) {
      e.preventDefault();
      e.stopPropagation();
      const key = sortBtn.dataset.utfSort;
      const f = getFilterState();
      if (onSortColumn) {
        onSortColumn(key, sortBtn);
      } else if (f) {
        toggleColumnSort(f, key);
        onUpdate?.("sort");
      }
      return;
    }

    const presetBtn = e.target.closest("[data-utf-preset]");
    if (presetBtn) {
      e.preventDefault();
      const f = getFilterState();
      if (!f) return;
      const preset = presetBtn.dataset.utfPreset;
      if (preset === "all4") {
        f.pdhl = true;
        f.pdhlPending = false;
        f.orb = true;
        f.ob = true;
        f.multiLevel = true;
        f.range = true;
        f.turnover = true;
        f.ema = true;
        f.emaAlign = "yes";
        ensureRangeSymbols(f.rangeDate || istDate());
      } else if (preset === "clear") {
        f.pdhl = false;
        f.pdhlPending = false;
        f.ob = false;
        f.smcObTf = 10;
        f.obClearance = false;
        f.obMax1Pct = false;
        f.obEmaTouch = false;
        f.multiLevel = false;
        f.turnover = false;
        f.orb = false;
        f.ema = false;
        f.range = false;
        f.sector = "all";
        f.search = "";
        setChartPrefs({ obClearance: false, obMax1Pct: false, obEmaTouch: false });
      }
      f.menuOpen = true;
      onUpdate?.("filter");
    }
  });

  hostEl.addEventListener("change", (e) => {
    const ctrl = e.target.closest("[data-utf-key]");
    if (ctrl) {
      const f = getFilterState();
      if (!f) return;
      const k = ctrl.dataset.utfKey;
      f[k] = ctrl.type === "checkbox" ? ctrl.checked : k === "smcObTf" ? Math.max(1, Number(ctrl.value) || 10) : ctrl.value;
      if (k === "range" && f.range) {
        ensureRangeSymbols(f.rangeDate || "", { onReady: () => onUpdate?.("filter") });
      }
      if (k === "obClearance" || k === "obMax1Pct" || k === "obEmaTouch") {
        setChartPrefs({
          obClearance: Boolean(f.obClearance),
          obMax1Pct: Boolean(f.obMax1Pct),
          obEmaTouch: Boolean(f.obEmaTouch),
        });
      }
      f.menuOpen = true;
      onUpdate?.("filter");
      return;
    }
    const sortSel = e.target.closest("[data-utf-sort-select]");
    if (sortSel) {
      const f = getFilterState();
      if (onSortSelect) {
        onSortSelect(sortSel.value);
      } else if (f) {
        f.sortKey = sortSel.value || null;
        f.sortDir = "desc";
        f.menuOpen = true;
        onUpdate?.("sort");
      }
    }
  });

  hostEl.addEventListener("input", (e) => {
    const inp = e.target.closest("[data-utf-search]");
    if (!inp) return;
    const f = getFilterState();
    if (!f) return;
    f.search = inp.value;
    f.menuOpen = true;
    const selStart = inp.selectionStart;
    onUpdate?.("search");
    requestAnimationFrame(() => {
      const refreshed = hostEl.querySelector("[data-utf-search]");
      if (refreshed) {
        refreshed.focus();
        if (selStart != null && refreshed.setSelectionRange) {
          refreshed.setSelectionRange(selStart, selStart);
        }
      }
    });
  });
}

/**
 * Render compact OB quality badge pills (A+, >1%, <1%, EMA) from either a direct
 * OB row or an enriched universal row carrying `smcObHits`.
 */
export function renderObQualityTagsHtml(row) {
  let src = row;
  if (
    row &&
    row.isAPlus == null &&
    row.cleared1Pct == null &&
    row.within1PctCandle == null &&
    row.emaTouch == null &&
    Array.isArray(row.smcObHits) &&
    row.smcObHits.length > 0
  ) {
    const confirmed = row.smcObHits.filter((h) => (h.confirmStatus || "confirmed") === "confirmed");
    const pool = confirmed.length ? confirmed : row.smcObHits;
    src = pool[pool.length - 1];
  }
  if (!src) return `<span class="rl-muted">—</span>`;

  const qualTags = [];
  if (src.isAPlus && (src.confirmStatus || "confirmed") === "confirmed") {
    qualTags.push(
      `<span class="ob-q-tag is-aplus" title="A+ Multi-Level Breakout: OB pattern touched 2+ key levels (PDHL + 30M/1H ORB)">A+</span>`
    );
  }
  if (src.cleared1Pct) {
    const roomTip =
      src.nextLevelLabel != null && src.nextLevelDistPct != null
        ? `Next Level >1%: Next level (${src.nextLevelLabel}) is ${src.nextLevelDistPct}% away`
        : "Next Level >1%: Open sky (>= 1% room ahead)";
    qualTags.push(`<span class="ob-q-tag is-room" title="${esc(roomTip)}">&gt;1%</span>`);
  }
  if (src.within1PctCandle) {
    const cTip =
      src.candlePct != null
        ? `OB Candle <1%: Candle body is ${src.candlePct}% (<= 1%)`
        : "OB Candle <1%: Compact candle body (<= 1%)";
    qualTags.push(`<span class="ob-q-tag is-tight" title="${esc(cTip)}">&lt;1%</span>`);
  }
  if (src.emaTouch) {
    qualTags.push(`<span class="ob-q-tag is-ema" title="EMA Touch: OB pattern touched 9 EMA or 20 EMA on 10M">EMA</span>`);
  }
  return qualTags.length ? `<div class="ob-qual-tags">${qualTags.join("")}</div>` : `<span class="rl-muted">—</span>`;
}

/**
 * Partition sector stocks into 4 mutually exclusive progressive buckets:
 * OB (10M) -> ORB (30M/1H) -> PDHL -> All, sorted newest-first by stage time,
 * and render clean 6-column tables (TIME | SYMBOL | QUALITY | LTP | % | NET FLOW).
 */
export function renderExclusiveSectorBucketsHtml({
  rows = [],
  filterState = null,
  activeDate = "",
  tableClass = "hsf-table",
  rowAttr = () => "",
  formatNet = (v) => String(Math.round(Number(v || 0))),
  emptyText = "No stocks match the selected filters.",
} = {}) {
  const obBucket = [];
  const orbBucket = [];
  const pdhlBucket = [];
  const allBucket = [];

  for (const r of rows) {
    const obTs = r.smcObTs ?? r.firstObTs ?? null;
    if (obTs != null) {
      obBucket.push({ ...r, _stageTime: r.smcObTimeIst || r.firstObTimeIst || "—", _stageTs: obTs });
    } else if (r.orbBreakoutTs != null) {
      orbBucket.push({ ...r, _stageTime: r.orbBreakoutTimeIst || "—", _stageTs: r.orbBreakoutTs });
    } else if (r.pdhlBreakoutTs != null) {
      pdhlBucket.push({ ...r, _stageTime: r.pdhlBreakoutTimeIst || "—", _stageTs: r.pdhlBreakoutTs });
    } else {
      allBucket.push({ ...r, _stageTime: "—", _stageTs: 0 });
    }
  }

  const sortKey = filterState?.sortKey || null;
  const sortDir = filterState?.sortDir || "desc";

  // Default order inside each stage bucket: most recently seen at top, earliest at bottom
  if (!sortKey) {
    const byRecent = (a, b) => (b._stageTs || 0) - (a._stageTs || 0);
    obBucket.sort(byRecent);
    orbBucket.sort(byRecent);
    pdhlBucket.sort(byRecent);
  }

  const buckets = [
    { key: "ob", title: "OB (10M)", list: obBucket },
    { key: "orb", title: "ORB (30M / 1H)", list: orbBucket },
    { key: "pdhl", title: "PDHL", list: pdhlBucket },
    { key: "all", title: "All", list: allBucket },
  ];

  if (!rows.length) {
    return `<div class="sf-table-wrap"><div class="sf-empty">${esc(emptyText)}</div></div>`;
  }

  return buckets
    .map((b) => {
      const openByDefault = b.list.length > 0 ? " open" : "";
      const bodyRows = b.list.length
        ? b.list
            .map((s) => {
              const chg = Number(s.changePct ?? s.change ?? 0);
              const chgCls = chg > 0 ? "sf-green" : chg < 0 ? "sf-red" : "sf-white";
              const net = Number(s.netFlowCr || 0);
              const netCls = net >= 0 ? "sf-green" : "sf-red";
              const attrs = rowAttr(s) || "";
              return `<tr${attrs ? " " + attrs : ""}>
                <td class="hr-time">${esc(s._stageTime)}</td>
                <td><button type="button" class="hsf-stock-btn" data-open-stock="${esc(s.symbol)}"${activeDate ? ` data-stock-date="${esc(activeDate)}"` : ""}>${esc(s.symbol)}</button></td>
                <td>${renderObQualityTagsHtml(s)}</td>
                <td class="num">₹${Number(s.price || 0).toFixed(2)}</td>
                <td class="num ${chgCls}">${chg > 0 ? "+" : ""}${chg.toFixed(2)}%</td>
                <td class="num ${netCls}">${esc(formatNet(net))}</td>
              </tr>`;
            })
            .join("")
        : `<tr><td colspan="6" class="sf-empty">No stocks in ${esc(b.title)}</td></tr>`;

      return `
        <details class="sf-bucket-details" data-sf-bucket="${esc(b.key)}"${openByDefault}>
          <summary class="sf-bucket-summary">
            <span class="sf-b-title"><span class="sf-b-caret" aria-hidden="true">\u25B8</span>${esc(b.title)}</span>
            <span class="sf-b-count">${b.list.length}</span>
          </summary>
          <div class="sf-table-wrap">
            <table class="${esc(tableClass)}">
              <thead>
                <tr>
                  <th>Time</th>
                  ${renderSortableThHtml({ label: "Symbol", key: "symbol", activeKey: sortKey, sortDir })}
                  <th>Quality</th>
                  ${renderSortableThHtml({ label: "LTP", key: "price", activeKey: sortKey, sortDir, align: "right" })}
                  ${renderSortableThHtml({ label: "%", key: "changePct", activeKey: sortKey, sortDir, align: "right" })}
                  ${renderSortableThHtml({ label: "Net Flow", key: "netFlowCr", activeKey: sortKey, sortDir, align: "right" })}
                </tr>
              </thead>
              <tbody>${bodyRows}</tbody>
            </table>
          </div>
        </details>`;
    })
    .join("");
}
