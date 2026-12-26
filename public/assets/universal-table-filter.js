import { istDate } from "./exchange-calendar.js";
import { setChartPrefs } from "./chart-prefs.js";

const LIVE_TTL_MS = 30_000;
const signalsCache = new Map();
const signalsInflight = new Map();
const flowMapCache = new Map();
const flowMapInflight = new Map();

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
    orb: false,
    ema: false,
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
        flowMapCache.set(key, entry);
        if (entry.sessionDate) flowMapCache.set(entry.sessionDate, entry);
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
    return `<span class="utf-sector-badge is-neutral" title="${esc(resolvedSector)}">${esc(resolvedSector)}</span>`;
  }
  const isBull = meta.netFlowCr >= 0;
  const cls = isBull ? "is-bull" : "is-bear";
  const absCr = Math.abs(meta.netFlowCr);
  const netText = `${isBull ? "+" : "\u2212"}\u20B9${absCr > 0 && absCr < 10 ? absCr.toFixed(1) : Math.round(absCr).toLocaleString("en-IN")} cr`;
  const tip = `${meta.sector} \u00B7 Live Rank #${meta.rank}/${meta.total} (${isBull ? "Bullish Inflow" : "Bearish Outflow"} ${netText})`;
  return `<span class="utf-sector-badge ${cls}" title="${esc(tip)}">${esc(meta.sector)} #${meta.rank}</span>`;
}

export function pickMatchingSmcObHit(row, f) {
  const wantClear = Boolean(f?.obClearance);
  const wantMax1 = Boolean(f?.obMax1Pct);
  const wantEma = Boolean(f?.obEmaTouch);
  const hits = Array.isArray(row?.smcObHits) ? row.smcObHits : null;
  if (hits && hits.length) {
    return (
      hits.find(
        (h) =>
          (!wantClear || h.cleared1Pct) &&
          (!wantMax1 || h.within1PctCandle) &&
          (!wantEma || h.emaTouch),
      ) || null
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
      (Array.isArray(sig.smcObHits) ? sig.smcObHits.filter((h) => atOrBefore(h.ts)) : undefined);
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
  if (stateObj.sortKey === key) {
    stateObj.sortDir = stateObj.sortDir === "desc" ? "asc" : "desc";
  } else {
    stateObj.sortKey = key;
    stateObj.sortDir = "desc";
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
    (f.sector && f.sector !== "all" ? 1 : 0) +
    (String(f.search || "").trim() ? 1 : 0)
  );
}

/**
 * Render the universal Filters dropdown matching the app's design system.
 */
export function renderUniversalFilterMenuHtml({
  f,
  sectors = [],
  showSector = true,
  sortOptions = [],
  sortMode = "",
  sortSelectAttr = "data-utf-sort-select",
  alignRight = false,
} = {}) {
  const activeCount = countActiveUniversalFilters(f);
  const sortVal = sortMode || f?.sortKey || "";
  return `
    <details class="rl-ind-menu utf-filter-menu"${f?.menuOpen ? " open" : ""}>
      <summary class="rl-btn ${activeCount ? "active" : ""}">Filters${activeCount ? ` (${activeCount})` : ""} ▾</summary>
      <div class="rl-ind-panel utf-filter-panel${alignRight ? " is-right" : ""}" style="min-width:270px">
        <div class="rl-ind-group" style="flex-direction:row;justify-content:space-between;padding-bottom:6px">
          <button type="button" class="rl-btn" data-utf-preset="all4" style="padding:3px 8px;font-size:11px">All 4 Ready</button>
          <button type="button" class="rl-btn" data-utf-preset="clear" style="padding:3px 8px;font-size:11px">Clear All</button>
        </div>
        <div class="rl-ind-group">
          <label class="rl-ind-row">
            <input type="checkbox" data-utf-key="pdhl" ${f?.pdhl ? "checked" : ""} />
            <span>PDHL Breakout (≤ 1PM)</span>
          </label>
          <div class="rl-ind-sub ${f?.pdhl ? "" : "disabled"}">
            <label class="rl-ind-subrow">
              <input type="checkbox" data-utf-key="pdhlPending" ${f?.pdhlPending ? "checked" : ""} ${f?.pdhl ? "" : "disabled"} />
              <span>Include Pending</span>
            </label>
          </div>
        </div>
        <div class="rl-ind-group">
          <label class="rl-ind-row">
            <input type="checkbox" data-utf-key="ob" ${f?.ob ? "checked" : ""} />
            <span>OB Confirmed (≤ 1PM)</span>
          </label>
          <div class="rl-ind-sub">
            <label class="rl-ind-subrow">
              <span>Type</span>
              <select class="rl-select rl-ind-sel" data-utf-key="obMode">
                <option value="smc" ${(f?.obMode || "smc") === "smc" ? "selected" : ""}>SMC OB</option>
                <option value="engine" ${f?.obMode === "engine" ? "selected" : ""}>Engine OB</option>
              </select>
            </label>
            <label class="rl-ind-subrow">
              <span>TF</span>
              <select class="rl-select rl-ind-sel" data-utf-key="smcObTf" ${(f?.obMode || "smc") === "smc" ? "" : "disabled"}>
                ${[1, 5, 10, 15, 30].map((tf) => `<option value="${tf}" ${Number(f?.smcObTf || 10) === tf ? "selected" : ""}>${tf}M</option>`).join("")}
              </select>
            </label>
            <label class="rl-ind-subrow" title="Keep stocks where after an OB candle closes, the next level (PDHL, 30M/1H ORB, Pivot) ahead is at least 1% away">
              <input type="checkbox" data-utf-key="obClearance" ${f?.obClearance ? "checked" : ""} ${(f?.obMode || "smc") === "smc" ? "" : "disabled"} />
              <span>Next Level ≥ 1%</span>
            </label>
            <label class="rl-ind-subrow" title="Keep only OB candles whose candle % change is ≤ 1% (avoids oversized >1% OB candles)">
              <input type="checkbox" data-utf-key="obMax1Pct" ${f?.obMax1Pct ? "checked" : ""} ${(f?.obMode || "smc") === "smc" ? "" : "disabled"} />
              <span>OB Candle ≤ 1%</span>
            </label>
            <label class="rl-ind-subrow" title="Require any candle in the OB pattern to touch 9 EMA or 20 EMA (body or wick)">
              <input type="checkbox" data-utf-key="obEmaTouch" ${f?.obEmaTouch ? "checked" : ""} ${(f?.obMode || "smc") === "smc" ? "" : "disabled"} />
              <span>EMA (9/20) Touch</span>
            </label>
          </div>
        </div>
        <label class="rl-ind-row">
          <input type="checkbox" data-utf-key="orb" ${f?.orb ? "checked" : ""} />
          <span>30M / 1H ORB (≤ 1PM)</span>
        </label>
        <div class="rl-ind-group">
          <label class="rl-ind-row">
            <input type="checkbox" data-utf-key="ema" ${f?.ema ? "checked" : ""} />
            <span>Daily EMA (9 vs 20)</span>
          </label>
          <div class="rl-ind-sub ${f?.ema ? "" : "disabled"}">
            <label class="rl-ind-subrow">
              <span>Bias</span>
              <select class="rl-select rl-ind-sel" data-utf-key="emaAlign" ${f?.ema ? "" : "disabled"}>
                <option value="yes" ${(f?.emaAlign || "yes") === "yes" ? "selected" : ""}>Yes (Aligned)</option>
                <option value="no" ${f?.emaAlign === "no" ? "selected" : ""}>No (Against)</option>
              </select>
            </label>
          </div>
        </div>
        <div class="rl-ind-group">
          ${
            showSector
              ? `<label class="rl-ind-subrow">
                  <span>Sector</span>
                  <select class="rl-select rl-ind-sel" data-utf-key="sector" style="max-width:155px">
                    <option value="all" ${(f?.sector || "all") === "all" ? "selected" : ""}>All Sectors</option>
                    ${sectors.map((s) => `<option value="${esc(s)}" ${f?.sector === s ? "selected" : ""}>${esc(s)}</option>`).join("")}
                  </select>
                </label>`
              : ""
          }
          <label class="rl-ind-subrow">
            <span>Search</span>
            <input type="text" class="rl-input" data-utf-search value="${esc(f?.search || "")}" placeholder="Symbol..." style="padding:3px 6px;font-size:11px;width:130px" />
          </label>
        </div>
        ${
          sortOptions.length
            ? `<label class="rl-ind-subrow">
                <span>Sort By</span>
                <select class="rl-select rl-ind-sel" ${sortSelectAttr}>
                  ${sortOptions.map(([val, lbl]) => `<option value="${esc(val)}" ${sortVal === val ? "selected" : ""}>${esc(lbl)}</option>`).join("")}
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
        onSortColumn(key);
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
        f.ob = true;
        f.orb = true;
        f.ema = true;
        f.emaAlign = "yes";
      } else if (preset === "clear") {
        f.pdhl = false;
        f.pdhlPending = false;
        f.ob = false;
        f.smcObTf = 10;
        f.obClearance = false;
        f.obMax1Pct = false;
        f.obEmaTouch = false;
        f.orb = false;
        f.ema = false;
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
