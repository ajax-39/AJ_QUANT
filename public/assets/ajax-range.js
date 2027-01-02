import { istDate } from "./exchange-calendar.js";

const dailyCache = new Map();
const inFlight = new Map();
const rangeSymbolsCache = new Map();
const rangeSymbolsInFlight = new Map();

export function ensureRangeSymbols(date = "", { onReady } = {}) {
  const key = String(date || "latest");
  const cached = rangeSymbolsCache.get(key);
  if (cached) return cached;

  if (!rangeSymbolsInFlight.has(key)) {
    const qs = date ? `?date=${encodeURIComponent(date)}` : "";
    const p = fetch(`/api/market/range-symbols${qs}`, { credentials: "same-origin" })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
      .then((data) => {
        const set = new Set((data?.symbols || []).map((s) => String(s).toUpperCase()));
        rangeSymbolsCache.set(key, set);
        return set;
      })
      .catch(() => null)
      .finally(() => {
        rangeSymbolsInFlight.delete(key);
        if (typeof onReady === "function") onReady();
      });
    rangeSymbolsInFlight.set(key, p);
  } else if (typeof onReady === "function") {
    rangeSymbolsInFlight.get(key).then(() => onReady());
  }
  return null;
}

export function hasRangeBox(symbol, date = "") {
  const sym = String(symbol || "").trim().toUpperCase();
  if (!sym) return false;
  const cachedDaily = dailyCache.get(sym);
  if (cachedDaily?.bars?.length >= 14) {
    return Boolean(computeAjaxRange1D(cachedDaily.bars, { sessionDate: date || null }).activeBox);
  }
  const set = rangeSymbolsCache.get(String(date || "latest")) || rangeSymbolsCache.get("latest");
  if (!set) return null;
  return set.has(sym);
}

function formatIstHm(ms) {
  if (!Number.isFinite(ms)) return "";
  const d = new Date(ms + 19800000);
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

/**
 * Merge live intraday 1m bars as today's forming 1D candle onto historical 1D bars.
 */
export function mergeLiveDailyBar(dailyBars, stock) {
  const base = Array.isArray(dailyBars) ? dailyBars : [];
  if (!stock?.sessionDate || !Array.isArray(stock.bars) || !stock.bars.length) {
    return base;
  }
  const byDate = new Map();
  for (const b of base) {
    if (b && Number.isFinite(b.time)) byDate.set(istDate(b.time), b);
  }
  let hi = -Infinity;
  let lo = Infinity;
  let vol = 0;
  for (const b of stock.bars) {
    if (b.high > hi) hi = b.high;
    if (b.low < lo) lo = b.low;
    vol += Number(b.volume) || 0;
  }
  const first = stock.bars[0];
  const last = stock.bars.at(-1);
  byDate.set(stock.sessionDate, {
    time: first.time,
    open: first.open,
    high: hi,
    low: lo,
    close: last.close,
    volume: vol,
  });
  return [...byDate.values()].sort((a, b) => a.time - b.time);
}

/**
 * Fetch 1D bars from /api/market/daily (cached in memory per symbol).
 */
export function ensureDailyBars(symbol, { onReady } = {}) {
  const sym = String(symbol || "").trim().toUpperCase();
  if (!sym) return null;
  const cached = dailyCache.get(sym);
  if (cached) return cached;

  if (!inFlight.has(sym)) {
    const p = fetch(`/api/market/daily?symbol=${encodeURIComponent(sym)}`, {
      credentials: "same-origin",
    })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
      .then((data) => {
        const entry = {
          symbol: sym,
          bars: Array.isArray(data?.bars) ? data.bars : [],
          fetchedAt: data?.fetchedAt || Date.now(),
        };
        dailyCache.set(sym, entry);
        return entry;
      })
      .catch(() => null)
      .finally(() => {
        inFlight.delete(sym);
        if (typeof onReady === "function") onReady();
      });
    inFlight.set(sym, p);
  } else if (typeof onReady === "function") {
    inFlight.get(sym).then(() => onReady());
  }
  return null;
}

/**
 * Wilder's RMA-based ATR(period), matching Pine Script ta.atr(period).
 */
export function computeAtr(bars, period = 14) {
  const n = bars.length;
  const atr = new Array(n).fill(NaN);
  if (n < period) return atr;
  const tr = new Array(n).fill(0);
  for (let i = 0; i < n; i++) {
    const b = bars[i];
    if (i === 0) {
      tr[i] = b.high - b.low;
    } else {
      const pc = bars[i - 1].close;
      tr[i] = Math.max(b.high - b.low, Math.abs(b.high - pc), Math.abs(b.low - pc));
    }
  }
  let sum = 0;
  for (let i = 0; i < period; i++) sum += tr[i];
  atr[period - 1] = sum / period;
  for (let i = period; i < n; i++) {
    atr[i] = (atr[i - 1] * (period - 1) + tr[i]) / period;
  }
  return atr;
}

/**
 * 1:1 port of AJAX_Range.pine on 1D bars (Box Consolidation + 1D Symmetrical Triangle).
 * When sessionDate is provided, Box detection runs only on bars prior to sessionDate
 * so the current day's box High/Low remains locked to the previous closed day,
 * while extending an active box horizontally onto the current session bar.
 */
export function computeAjaxRange1D(bars, { len = 3, maxWidth = 1.5, confirmBars = 2, sessionDate = null } = {}) {
  if (!Array.isArray(bars) || bars.length < 4) {
    return { boxes: [], markers: [], triangles: [], activeBox: null };
  }
  const boxBars = sessionDate ? bars.filter((b) => istDate(b.time) < sessionDate) : bars;
  const atr = computeAtr(bars, 14);
  const boxes = [];
  const markers = [];
  const triangles = [];

  // Box state (evaluated only on completed prior-day bars when sessionDate is set)
  let inRange = false;
  let rTop = NaN;
  let rBot = NaN;
  let activeBox = null;
  let pending = false;
  let pendBarIdx = -1;
  let pendDir = 0;
  let pendTop = NaN;
  let pendBot = NaN;

  // Symmetrical Triangle state
  let triActive = false;
  let triSlopeUp = 0;
  let triSlopeDn = 0;
  let activeTri = null;

  for (let i = 0; i < bars.length; i++) {
    const bar = bars[i];
    const a = atr[i];
    const isPriorClosed = i < boxBars.length;

    // ─── BOX CONSOLIDATION ENGINE (prior-day closed bars only) ───
    if (isPriorClosed && i >= len - 1 && Number.isFinite(a)) {
      let hiN = -Infinity;
      let loN = Infinity;
      for (let k = i - len + 1; k <= i; k++) {
        if (bars[k].high > hiN) hiN = bars[k].high;
        if (bars[k].low < loN) loN = bars[k].low;
      }
      const tight = (hiN - loN) <= a * maxWidth;

      if (!inRange && tight && !pending) {
        inRange = true;
        const startIdx = i - len + 1;
        rTop = hiN;
        rBot = loN;
        activeBox = {
          startIdx,
          startTime: bars[startIdx].time,
          endIdx: i,
          endTime: bar.time,
          top: rTop,
          bottom: rBot,
          active: true,
        };
        boxes.push(activeBox);
        markers.push({ idx: i, time: bar.time, kind: "start", price: bar.low });
      } else if (inRange) {
        const brokeUp = bar.close > rTop;
        const brokeDn = bar.close < rBot;
        if (brokeUp || brokeDn) {
          inRange = false;
          pending = true;
          pendBarIdx = i;
          pendTop = rTop;
          pendBot = rBot;
          pendDir = brokeUp ? 1 : -1;
          if (activeBox) {
            activeBox.endIdx = i;
            activeBox.endTime = bar.time;
            activeBox.active = false;
          }
          markers.push({ idx: i, time: bar.time, kind: "end", price: bar.high });
        } else {
          const nTop = Math.max(rTop, bar.high);
          const nBot = Math.min(rBot, bar.low);
          if ((nTop - nBot) <= a * maxWidth) {
            rTop = nTop;
            rBot = nBot;
            if (activeBox) {
              activeBox.top = rTop;
              activeBox.bottom = rBot;
              activeBox.endIdx = i;
              activeBox.endTime = bar.time;
            }
          }
        }
      }

      if (pending) {
        const backInside = pendDir === 1 ? bar.close < pendTop : bar.close > pendBot;
        const elapsed = i - pendBarIdx;
        if (backInside || elapsed >= confirmBars) {
          pending = false;
        }
      }
    } else if (!isPriorClosed && inRange && activeBox) {
      // Extend active box horizontally across current session candle without altering top/bottom
      activeBox.endIdx = i;
      activeBox.endTime = bar.time;
    }

    // ─── 1D SYMMETRICAL TRIANGLE ENGINE ───
    if (i >= 3) {
      const b0 = bars[i];
      const b1 = bars[i - 1];
      const b2 = bars[i - 2];
      const b3 = bars[i - 3];
      const triCond =
        b0.high < b1.high &&
        b1.high < b2.high &&
        b0.low > b1.low &&
        b1.low > b2.low &&
        b0.close >= b1.low &&
        b0.close <= b1.high &&
        b1.close >= b2.low &&
        b1.close <= b2.high &&
        b2.low < b3.low;

      if (triCond && !triActive) {
        const startIdx = i - 2;
        const y1Hi = b2.high;
        const y1Lo = b2.low;
        triSlopeUp = (b0.high - y1Hi) / 2;
        triSlopeDn = (b0.low - y1Lo) / 2;
        triActive = true;
        const padAtr = Number.isFinite(a) ? a * 0.8 : (b0.high - b0.low) * 0.8;
        activeTri = {
          startIdx,
          startTime: b2.time,
          endIdx: i,
          endTime: b0.time,
          y1Hi,
          y2Hi: b0.high,
          y1Lo,
          y2Lo: b0.low,
          labelIdx: i,
          labelTime: b0.time,
          labelPrice: b0.low - padAtr,
          active: true,
        };
        triangles.push(activeTri);
      } else if (triActive && activeTri) {
        const dx = i - activeTri.startIdx;
        const currUp = activeTri.y1Hi + triSlopeUp * dx;
        const currDn = activeTri.y1Lo + triSlopeDn * dx;
        activeTri.endIdx = i;
        activeTri.endTime = b0.time;
        activeTri.y2Hi = currUp;
        activeTri.y2Lo = currDn;
        if (b0.close > currUp || b0.close < currDn || currUp <= currDn) {
          triActive = false;
          activeTri.active = false;
        }
      }
    }
  }

  return {
    boxes,
    markers,
    triangles,
    activeBox: inRange ? activeBox : null,
  };
}

/**
 * Evaluate the Rules table "Range" row using 1D Box + today's 10m candles.
 */
export function evaluateRangeRule({ dailyBars, bars1m, sessionDate, asOfMs = Infinity }) {
  if (!Array.isArray(dailyBars) || dailyBars.length < 14) {
    return { status: "none", text: "No Range Detected", timeIst: "", title: "1D data loading or insufficient bars" };
  }
  // Evaluate 1D box on completed daily bars prior to current session (or all bars if no intraday session)
  const completedDaily = sessionDate
    ? dailyBars.filter((b) => istDate(b.time) < sessionDate)
    : dailyBars;
  const res = computeAjaxRange1D(completedDaily.length >= 14 ? completedDaily : dailyBars);
  const box = res.activeBox;
  if (!box) {
    return { status: "none", text: "No Range Detected", timeIst: "", title: "No active 1D consolidation box" };
  }

  // Check if any completed 10m candle in today's session broke outside [box.bottom, box.top]
  if (Array.isArray(bars1m) && bars1m.length) {
    const tfMs = 600000; // 10 minutes
    const anchor = bars1m[0].time;
    const buckets = new Map();
    for (const b of bars1m) {
      if (b.time + 60000 > asOfMs) continue;
      const idx = Math.floor((b.time - anchor) / tfMs);
      const key = anchor + idx * tfMs;
      let cur = buckets.get(key);
      if (!cur) {
        cur = { time: key, open: b.open, high: b.high, low: b.low, close: b.close, closeTime: key + tfMs };
        buckets.set(key, cur);
      } else {
        if (b.high > cur.high) cur.high = b.high;
        if (b.low < cur.low) cur.low = b.low;
        cur.close = b.close;
      }
    }
    const bars10m = [...buckets.values()].sort((a, b) => a.time - b.time);
    for (const c of bars10m) {
      if (c.closeTime > asOfMs) continue;
      if (c.close > box.top || c.close < box.bottom) {
        const dirTxt = c.close > box.top ? "above" : "below";
        return {
          status: "broken",
          text: "Range Broken",
          timeIst: formatIstHm(c.closeTime),
          title: `10M candle closed ${dirTxt} 1D box (${box.bottom.toFixed(2)}–${box.top.toFixed(2)}) at ${formatIstHm(c.closeTime)} IST`,
        };
      }
    }
  }

  return {
    status: "inside",
    text: "Inside Range",
    timeIst: "",
    title: `Price inside active 1D box (${box.bottom.toFixed(2)}–${box.top.toFixed(2)})`,
  };
}
