function minuteOfDayIst(ms) {
  const ist = new Date(ms + 19800000);
  return ist.getUTCHours() * 60 + ist.getUTCMinutes();
}

function aggregateSessionBars(bars, minutes) {
  if (!Array.isArray(bars) || !bars.length) return [];
  if (minutes === 1) return bars;
  const groups = new Map();
  const anchor = bars[0].time || 0;
  for (const bar of bars) {
    const key = Math.floor((bar.time - anchor) / (minutes * 60000));
    const group = groups.get(key);
    if (group) {
      group.high = Math.max(group.high, bar.high);
      group.low = Math.min(group.low, bar.low);
      group.close = bar.close;
      group.volume = (group.volume || 0) + (bar.volume || 0);
    } else {
      groups.set(key, { ...bar });
    }
  }
  return [...groups.values()];
}

export function computeTraditionalPivotLevels(pdh, pdl, pdc, direction = "both") {
  if (!Number.isFinite(pdh) || !Number.isFinite(pdl) || !Number.isFinite(pdc)) {
    return [];
  }
  const p = (pdh + pdl + pdc) / 3;
  const all = [
    { label: "P", price: p, kind: "P" },
    { label: "R1", price: 2 * p - pdl, kind: "R" },
    { label: "S1", price: 2 * p - pdh, kind: "S" },
    { label: "R2", price: p + (pdh - pdl), kind: "R" },
    { label: "S2", price: p - (pdh - pdl), kind: "S" },
    { label: "R3", price: 2 * p + (pdh - 2 * pdl), kind: "R" },
    { label: "S3", price: 2 * p - (2 * pdh - pdl), kind: "S" },
    { label: "R4", price: 3 * p + (pdh - 3 * pdl), kind: "R" },
    { label: "S4", price: 3 * p - (3 * pdh - pdl), kind: "S" },
    { label: "R5", price: 4 * p + (pdh - 4 * pdl), kind: "R" },
    { label: "S5", price: 4 * p - (4 * pdh - pdl), kind: "S" },
  ];
  if (direction === "bullish" || direction === "BULL") {
    return all.filter((l) => l.kind !== "S");
  }
  if (direction === "bearish" || direction === "BEAR") {
    return all.filter((l) => l.kind !== "R");
  }
  return all;
}

function computeTraditionalPivots(pdh, pdl, pdc) {
  return computeTraditionalPivotLevels(pdh, pdl, pdc, "both")
    .slice(0, 7)
    .map((l) => l.price);
}

function touchesAnyLevel(lo, hi, levels) {
  for (const lvl of levels) {
    if (lvl != null && Number.isFinite(lvl) && lo <= lvl && hi >= lvl) {
      return true;
    }
  }
  return false;
}

export function computeEmaValues(bars, period) {
  if (!Array.isArray(bars) || !bars.length) return [];
  const k = 2 / (period + 1);
  const out = [];
  let ema = Number(bars[0]?.close ?? 0);
  for (let i = 0; i < bars.length; i++) {
    const c = Number(bars[i]?.close ?? ema);
    if (i > 0) ema = c * k + ema * (1 - k);
    out.push(ema);
  }
  return out;
}

export function filterSmcObHits(hits, { obClearance = false, obMax1Pct = false, obEmaTouch = false } = {}) {
  if (!Array.isArray(hits)) return [];
  return hits.filter((h) => {
    if (obClearance && !h.cleared1Pct) return false;
    if (obMax1Pct && !h.within1PctCandle) return false;
    if (obEmaTouch && !h.emaTouch) return false;
    return true;
  });
}

/**
 * Detects SMC OB breakout candles on any timeframe matching AJAX_Engine_Filter.pine.
 * When includeAlerts=true (for tfMinutes >= 2), also evaluates the provisional candle
 * 1 minute before close (Alert OB) and emits pending/failed entries alongside confirmed hits.
 */
export function detectSmcObHits({
  bars1m,
  tfBars = null,
  tfMinutes = 10,
  pdh = null,
  pdl = null,
  pdc = null,
  side = "both",
  includeAlerts = false,
} = {}) {
  const resolvedTfMinutes = Math.max(1, Number(tfMinutes) || 10);
  if (!Array.isArray(bars1m) || !bars1m.length) return [];

  let h30 = null;
  let l30 = null;
  let h60 = null;
  let l60 = null;
  for (const b of bars1m) {
    const mod = minuteOfDayIst(b.time);
    if (mod >= 555 && mod < 585) {
      if (h30 == null || b.high > h30) h30 = b.high;
      if (l30 == null || b.low < l30) l30 = b.low;
    }
    if (mod >= 555 && mod < 615) {
      if (h60 == null || b.high > h60) h60 = b.high;
      if (l60 == null || b.low < l60) l60 = b.low;
    }
  }

  const bars = Array.isArray(tfBars) && tfBars.length ? tfBars : aggregateSessionBars(bars1m, resolvedTfMinutes);
  const ema9Vals = computeEmaValues(bars, 9);
  const ema20Vals = computeEmaValues(bars, 20);
  const pivotLevels = computeTraditionalPivotLevels(pdh, pdl, pdc, "both");
  const pivots = pivotLevels.slice(0, 7).map((l) => l.price);
  const last1mEnd = (bars1m[bars1m.length - 1]?.time ?? 0) + 60000;
  const tfMs = resolvedTfMinutes * 60000;
  const canAlertPreClose = resolvedTfMinutes >= 2;
  const k9 = 2 / 10;
  const k20 = 2 / 21;

  // Group 1m bars by bucket start time for fast 1m-before-close provisional candle lookup
  const bars1mByBucket = new Map();
  if (canAlertPreClose) {
    const anchor = bars1m[0].time || 0;
    for (const m of bars1m) {
      const bucketStart = anchor + Math.floor((m.time - anchor) / tfMs) * tfMs;
      let arr = bars1mByBucket.get(bucketStart);
      if (!arr) {
        arr = [];
        bars1mByBucket.set(bucketStart, arr);
      }
      arr.push(m);
    }
  }

  const evalCandle = (b, i, prevHit, ema9Override = null, ema20Override = null) => {
    const startMod = minuteOfDayIst(b.time);
    const barCloseTs = b.time + tfMs;
    const closeMod = minuteOfDayIst(barCloseTs);
    if (startMod < 555 || closeMod > 780) return null;

    const prev1 = i >= 1 ? bars[i - 1] : null;
    const prev2 = i >= 2 ? bars[i - 2] : null;
    const isBull = b._isBull;
    const ob2 =
      prev1 != null &&
      (isBull
        ? prev1.close <= prev1.open && b.close > b.open && b.close > prev1.high
        : prev1.close >= prev1.open && b.close < b.open && b.close < prev1.low);
    const ob3 =
      !prevHit &&
      prev2 != null &&
      (isBull
        ? prev2.close <= prev2.open && b.close > prev2.high
        : prev2.close >= prev2.open && b.close < prev2.low);

    if (!ob2 && !ob3) return null;
    const outsideOrb =
      startMod >= 585 &&
      (isBull
        ? pdh != null && h30 != null && b.close > pdh && b.close > h30
        : pdl != null && l30 != null && b.close < pdl && b.close < l30);
    if (!outsideOrb) return null;

    const patLo = ob2 ? Math.min(b.low, prev1.low) : Math.min(b.low, prev1.low, prev2.low);
    const patHi = ob2 ? Math.max(b.high, prev1.high) : Math.max(b.high, prev1.high, prev2.high);
    const activeLevels = [pdh, pdl, ...pivots];
    if (startMod >= 585) activeLevels.push(h30, l30);
    if (startMod >= 615) activeLevels.push(h60, l60);
    if (!touchesAnyLevel(patLo, patHi, activeLevels)) return null;

    const aheadLevels = [];
    if (Number.isFinite(pdh)) aheadLevels.push({ label: "PDH", price: pdh });
    if (Number.isFinite(pdl)) aheadLevels.push({ label: "PDL", price: pdl });
    if (Number.isFinite(h30)) aheadLevels.push({ label: "30M H", price: h30 });
    if (Number.isFinite(l30)) aheadLevels.push({ label: "30M L", price: l30 });
    if (closeMod >= 615) {
      if (Number.isFinite(h60)) aheadLevels.push({ label: "1H H", price: h60 });
      if (Number.isFinite(l60)) aheadLevels.push({ label: "1H L", price: l60 });
    }
    for (const piv of pivotLevels) {
      if (Number.isFinite(piv?.price)) {
        aheadLevels.push({ label: piv.label, price: piv.price });
      }
    }
    let nextLevel = null;
    for (const lvl of aheadLevels) {
      if (isBull ? lvl.price > b.close : lvl.price < b.close) {
        const distPct = b.close > 0
          ? (isBull ? ((lvl.price - b.close) / b.close) * 100 : ((b.close - lvl.price) / b.close) * 100)
          : 0;
        if (!nextLevel || distPct < nextLevel.distPct) {
          nextLevel = { label: lvl.label, price: lvl.price, distPct: Number(distPct.toFixed(2)) };
        }
      }
    }
    const candlePct = b.open > 0
      ? Number((Math.abs((b.close - b.open) / b.open) * 100).toFixed(2))
      : 0;
    const within1PctCandle = candlePct <= 1.0;
    const involvedIndices = ob2 ? [i - 1, i] : [i - 2, i - 1, i];
    const emaTouch = involvedIndices.some((idx) => {
      const cb = idx === i ? b : bars[idx];
      if (!cb) return false;
      const e9 = idx === i && ema9Override != null ? ema9Override : ema9Vals[idx];
      const e20 = idx === i && ema20Override != null ? ema20Override : ema20Vals[idx];
      return (
        (Number.isFinite(e9) && cb.low <= e9 && e9 <= cb.high) ||
        (Number.isFinite(e20) && cb.low <= e20 && e20 <= cb.high)
      );
    });
    const pdhlLvl = isBull ? pdh : pdl;
    const orb30Lvl = isBull ? h30 : l30;
    const orb60Lvl = isBull ? h60 : l60;
    const touchesPattern = (lvl) => Number.isFinite(lvl) && patLo <= lvl && lvl <= patHi;
    const aPlusTouchCount =
      (touchesPattern(pdhlLvl) ? 1 : 0) +
      (closeMod >= 585 && touchesPattern(orb30Lvl) ? 1 : 0) +
      (closeMod >= 615 && touchesPattern(orb60Lvl) ? 1 : 0);
    return {
      close: b.close,
      candlePct,
      within1PctCandle,
      emaTouch,
      isAPlus: aPlusTouchCount >= 2 && within1PctCandle,
      nextLevelDistPct: nextLevel ? nextLevel.distPct : null,
      nextLevelLabel: nextLevel ? nextLevel.label : null,
      nextLevelPrice: nextLevel ? nextLevel.price : null,
      cleared1Pct: !nextLevel || nextLevel.distPct >= 1.0,
    };
  };

  const wantBull = side === "both" || side === "BULL" || side === "bullish";
  const wantBear = side === "both" || side === "BEAR" || side === "bearish";
  const sidesToCheck = [];
  if (wantBull) sidesToCheck.push("BULL");
  if (wantBear) sidesToCheck.push("BEAR");

  const hits = [];
  for (const dir of sidesToCheck) {
    const isBull = dir === "BULL";
    let prevHit = false;

    for (let i = 0; i < bars.length; i++) {
      const b = bars[i];
      const barCloseTs = b.time + tfMs;
      const alertCloseTs = barCloseTs - 60000;
      const isClosed = barCloseTs <= last1mEnd;
      const isAlertWindowOpen = canAlertPreClose && last1mEnd >= alertCloseTs;

      if (!isClosed && !(includeAlerts && isAlertWindowOpen)) break;

      const startMod = minuteOfDayIst(b.time);
      const closeMod = minuteOfDayIst(barCloseTs);
      if (startMod < 555 || closeMod > 780) {
        prevHit = false;
        continue;
      }

      // Check 1 minute before close on 1m TF (provisional candle up to alertCloseTs)
      let alertEval = null;
      if (isAlertWindowOpen) {
        const mBars = (bars1mByBucket.get(b.time) || []).filter((m) => m.time + 60000 <= alertCloseTs);
        if (mBars.length) {
          let provHi = -Infinity;
          let provLo = Infinity;
          for (const m of mBars) {
            if (m.high > provHi) provHi = m.high;
            if (m.low < provLo) provLo = m.low;
          }
          const provBar = {
            time: b.time,
            open: mBars[0].open,
            high: provHi,
            low: provLo,
            close: mBars[mBars.length - 1].close,
            _isBull: isBull,
          };
          const provEma9 = i > 0 ? provBar.close * k9 + ema9Vals[i - 1] * (1 - k9) : provBar.close;
          const provEma20 = i > 0 ? provBar.close * k20 + ema20Vals[i - 1] * (1 - k20) : provBar.close;
          alertEval = evalCandle(provBar, i, prevHit, provEma9, provEma20);
        }
      }

      const confirmEval = isClosed ? evalCandle({ ...b, _isBull: isBull }, i, prevHit) : null;

      if (confirmEval) {
        hits.push({
          time: b.time,
          closeTime: barCloseTs,
          alertCloseTime: alertEval ? alertCloseTs : null,
          confirmTime: barCloseTs,
          confirmStatus: "confirmed",
          side: dir,
          ...confirmEval,
        });
      } else if (includeAlerts && alertEval) {
        hits.push({
          time: b.time,
          closeTime: barCloseTs,
          alertCloseTime: alertCloseTs,
          confirmTime: null,
          confirmStatus: isClosed ? "failed" : "pending",
          side: dir,
          ...alertEval,
        });
      }

      prevHit = Boolean(confirmEval);
    }
  }

  return hits.sort((a, b) => a.time - b.time);
}

function formatRuleTimeIst(ms) {
  if (!Number.isFinite(ms)) return "—";
  const d = new Date(ms + 19800000);
  let h = d.getUTCHours();
  const m = String(d.getUTCMinutes()).padStart(2, "0");
  const ap = h >= 12 ? "PM" : "AM";
  h = h % 12 || 12;
  return `${String(h).padStart(2, "0")}:${m} ${ap}`;
}

export const TURNOVER_THRESHOLD_RS = 150_000_000;

/**
 * Evaluate the Turnover (> ₹15 Cr) rule:
 * - Bearish: always passes with "15M".
 * - Bullish: checks 1st 15M (09:15-09:30) turnover sum(close * volume) > ₹15 Cr -> "15M";
 *   otherwise checks 1st 30M (09:15-09:45) cumulative turnover > ₹15 Cr -> "30M";
 *   otherwise pending before 09:45 AM or fail after 09:45 AM.
 */
export function evaluateTurnoverRule({
  bars1m = [],
  direction = "bullish",
  previousClose = null,
  asOfMs = null,
} = {}) {
  const raw1m = Array.isArray(bars1m) ? bars1m : [];
  let isBull;
  if (direction === "BULL" || direction === "bullish") isBull = true;
  else if (direction === "BEAR" || direction === "bearish") isBull = false;
  else {
    const refOpen = Number.isFinite(previousClose) ? previousClose : raw1m[0]?.open;
    const lastC = raw1m.at(-1)?.close;
    isBull = !(Number.isFinite(lastC) && Number.isFinite(refOpen) && lastC < refOpen);
  }

  if (!isBull) {
    return {
      key: "turnover",
      label: "Turnover",
      optional: true,
      status: "pass",
      window: "15M",
      time: null,
      timeIst: "15M",
      title: "Bearish: Turnover rule always passes (15M)",
    };
  }

  let sum15 = 0;
  let sum30 = 0;
  let maxBarMod = -1;
  for (const b of raw1m) {
    if (!b || !Number.isFinite(b.time)) continue;
    if (asOfMs != null && b.time >= asOfMs) continue;
    const mod = minuteOfDayIst(b.time);
    if (mod > maxBarMod) maxBarMod = mod;
    if (mod < 555 || mod >= 585) continue;
    const px = Number(b.close ?? b.c ?? 0);
    const vol = Number(b.volume ?? b.v ?? 0);
    if (px > 0 && vol > 0) {
      const val = px * vol;
      sum30 += val;
      if (mod < 570) sum15 += val;
    }
  }

  const cr15 = (sum15 / 1e7).toFixed(2);
  const cr30 = (sum30 / 1e7).toFixed(2);

  if (sum15 > TURNOVER_THRESHOLD_RS) {
    return {
      key: "turnover",
      label: "Turnover",
      optional: true,
      status: "pass",
      window: "15M",
      time: null,
      timeIst: "15M",
      title: `1st 15M Turnover: ₹${cr15} Cr (> ₹15 Cr)`,
    };
  }
  if (sum30 > TURNOVER_THRESHOLD_RS) {
    return {
      key: "turnover",
      label: "Turnover",
      optional: true,
      status: "pass",
      window: "30M",
      time: null,
      timeIst: "30M",
      title: `1st 30M Turnover: ₹${cr30} Cr (> ₹15 Cr; 15M was ₹${cr15} Cr)`,
    };
  }

  const asOfMod = asOfMs != null ? minuteOfDayIst(asOfMs) : -1;
  const closed30m = maxBarMod >= 584 || asOfMod >= 585;
  return {
    key: "turnover",
    label: "Turnover",
    optional: true,
    status: !raw1m.length ? "na" : closed30m ? "fail" : "pending",
    window: null,
    time: null,
    timeIst: "—",
    title: `15M: ₹${cr15} Cr · 30M: ₹${cr30} Cr (Target > ₹15 Cr)`,
  };
}

/**
 * Evaluate the 5 bottom-left chart rules (PDHL, ORB, OB, OB >= 1%, Daily EMA 9/20)
 * on closed bars up to asOfMs with permanent <= 1:00 PM IST locking per timeframe.
 */
export function evaluateChartRules({
  bars1m,
  tfBars = null,
  tfMinutes = 10,
  pdh = null,
  pdl = null,
  previousClose = null,
  direction = "bullish",
  obMode = "smc",
  zones = [],
  dailyEma = null,
  asOfMs = null,
} = {}) {
  const tfMins = Math.max(1, Number(tfMinutes) || 10);
  const tfMs = tfMins * 60000;
  const raw1m = Array.isArray(bars1m) ? bars1m : [];

  let isBull;
  if (direction === "BULL" || direction === "bullish") isBull = true;
  else if (direction === "BEAR" || direction === "bearish") isBull = false;
  else {
    const refOpen = Number.isFinite(previousClose) ? previousClose : raw1m[0]?.open;
    const lastC = raw1m.at(-1)?.close;
    isBull = !(Number.isFinite(lastC) && Number.isFinite(refOpen) && lastC < refOpen);
  }
  const side = isBull ? "BULL" : "BEAR";

  const last1mEnd = raw1m.length ? raw1m[raw1m.length - 1].time + 60000 : 0;
  const clockMs = Number.isFinite(asOfMs) ? asOfMs : last1mEnd;
  const evalEnd = Number.isFinite(asOfMs) && last1mEnd > 0
    ? Math.min(last1mEnd, asOfMs)
    : Number.isFinite(asOfMs)
      ? asOfMs
      : last1mEnd;
  const closed1m = evalEnd > 0 ? raw1m.filter((b) => b.time + 60000 <= evalEnd) : [];
  const allTfBars = Array.isArray(tfBars) && tfBars.length ? tfBars : aggregateSessionBars(closed1m, tfMins);
  const closedTfBars = evalEnd > 0 ? allTfBars.filter((b) => b.time + tfMs <= evalEnd) : [];
  const pastCutoff = clockMs > 0 ? minuteOfDayIst(clockMs) >= 780 : false;

  let h30 = null;
  let l30 = null;
  let h60 = null;
  let l60 = null;
  for (const b of closed1m) {
    const mod = minuteOfDayIst(b.time);
    if (mod >= 555 && mod < 585) {
      if (h30 == null || b.high > h30) h30 = b.high;
      if (l30 == null || b.low < l30) l30 = b.low;
    }
    if (mod >= 555 && mod < 615) {
      if (h60 == null || b.high > h60) h60 = b.high;
      if (l60 == null || b.low < l60) l60 = b.low;
    }
  }

  let pdhlTs = null;
  let orbTs = null;
  let orbKind = null;

  for (const b of closedTfBars) {
    const closeTs = b.time + tfMs;
    const startMod = minuteOfDayIst(b.time);
    const closeMod = minuteOfDayIst(closeTs);
    if (startMod < 555 || closeMod > 780) continue;

    if (pdhlTs == null) {
      if (isBull ? (Number.isFinite(pdh) && b.close > pdh) : (Number.isFinite(pdl) && b.close < pdl)) {
        pdhlTs = closeTs;
      }
    }
    if (orbTs == null) {
      const hit30 = startMod >= 585 && (isBull ? (h30 != null && b.close > h30) : (l30 != null && b.close < l30));
      const hit1h = startMod >= 615 && (isBull ? (h60 != null && b.close > h60) : (l60 != null && b.close < l60));
      if (hit30 || hit1h) {
        orbTs = closeTs;
        orbKind = hit30 ? "30M" : "1H";
      }
    }
    if (pdhlTs != null && orbTs != null) break;
  }

  const smcHits = detectSmcObHits({
    bars1m: closed1m,
    tfBars: closedTfBars,
    tfMinutes: tfMins,
    pdh,
    pdl,
    pdc: previousClose,
    side,
  });

  let obTs = null;
  if (obMode === "engine") {
    const matching = (Array.isArray(zones) ? zones : [])
      .filter((z) => {
        if (!z || !Number.isFinite(z.confirmedTime)) return false;
        if (z.confirmedTime > evalEnd || minuteOfDayIst(z.confirmedTime) > 780) return false;
        return !z.direction || (isBull ? z.direction === "bullish" : z.direction === "bearish");
      })
      .sort((a, b) => a.confirmedTime - b.confirmedTime);
    obTs = matching[0]?.confirmedTime ?? null;
  } else {
    obTs = smcHits[0]?.closeTime ?? null;
  }

  const clearedHit = smcHits.find((h) => h.cleared1Pct) || null;
  const obClearedTs = clearedHit?.closeTime ?? null;
  const obClearedNote = clearedHit
    ? clearedHit.nextLevelLabel != null && clearedHit.nextLevelDistPct != null
      ? `Next ${clearedHit.nextLevelLabel} ${clearedHit.nextLevelDistPct}% away`
      : "Open sky (≥1%)"
    : "";

  const hasPdhlLevel = Number.isFinite(isBull ? pdh : pdl);
  const pdhlRule = {
    key: "pdhl",
    label: `PDHL (${isBull ? "PDH" : "PDL"})`,
    status: pdhlTs != null ? "pass" : !hasPdhlLevel ? "na" : pastCutoff ? "fail" : "pending",
    time: pdhlTs,
    timeIst: formatRuleTimeIst(pdhlTs),
  };

  const orbRule = {
    key: "orb",
    label: orbKind ? `ORB (${orbKind})` : "ORB (30M/1H)",
    status: orbTs != null ? "pass" : pastCutoff ? "fail" : "pending",
    time: orbTs,
    timeIst: formatRuleTimeIst(orbTs),
  };

  const obRule = {
    key: "ob",
    label: obMode === "engine" ? "OB (Engine)" : `OB (${tfMins}M)`,
    status: obTs != null ? "pass" : pastCutoff ? "fail" : "pending",
    time: obTs,
    timeIst: formatRuleTimeIst(obTs),
  };

  const obClearedRule = {
    key: "obClearance",
    label: `OB ≥ 1% (${tfMins}M)`,
    optional: true,
    status: obClearedTs != null ? "pass" : pastCutoff ? "fail" : "pending",
    time: obClearedTs,
    timeIst: formatRuleTimeIst(obClearedTs),
    title: obClearedNote,
  };

  let emaRule;
  if (dailyEma && Number.isFinite(Number(dailyEma.ema9)) && Number.isFinite(Number(dailyEma.ema20))) {
    const e9 = Number(dailyEma.ema9);
    const e20 = Number(dailyEma.ema20);
    const aligned = isBull ? e9 > e20 : e9 < e20;
    const firstObRefTs = obTs ?? smcHits[0]?.closeTime ?? null;
    emaRule = {
      key: "ema",
      label: "Daily EMA (9/20)",
      status: aligned ? "pass" : "fail",
      time: aligned ? firstObRefTs : null,
      timeIst: aligned ? (firstObRefTs != null ? formatRuleTimeIst(firstObRefTs) : "Daily") : "—",
      title: `Daily 9 EMA: ${e9.toFixed(2)} vs 20 EMA: ${e20.toFixed(2)}`,
    };
  } else {
    emaRule = {
      key: "ema",
      label: "Daily EMA (9/20)",
      status: "na",
      time: null,
      timeIst: "—",
      title: "Daily EMA unavailable",
    };
  }

  const coreRules = [pdhlRule, orbRule, obRule, emaRule];
  let allRulesStatus;
  let allRulesTime = null;
  if (coreRules.every((r) => r.status === "pass")) {
    allRulesStatus = "pass";
    const times = coreRules.map((r) => r.time).filter(Number.isFinite);
    allRulesTime = times.length ? Math.max(...times) : null;
  } else if (coreRules.some((r) => r.status === "fail")) {
    allRulesStatus = "fail";
  } else if (coreRules.some((r) => r.status === "pending")) {
    allRulesStatus = "pending";
  } else {
    allRulesStatus = "na";
  }

  const aPlusHit = smcHits.find((h) => h.isAPlus) || null;
  const multiLevelRule = {
    key: "multiLevel",
    label: "Multi-Level Breakout",
    optional: true,
    status: aPlusHit ? "pass" : "na",
    time: aPlusHit?.closeTime ?? null,
    timeIst: formatRuleTimeIst(aPlusHit?.closeTime ?? null),
    title: aPlusHit
      ? `A+ OB candle at ${formatRuleTimeIst(aPlusHit.closeTime)} touched PDHL + formed 30M/1H levels`
      : "No OB yellow candle touched PDHL + formed 30M/1H levels",
  };

  const turnoverRule = evaluateTurnoverRule({
    bars1m: closed1m,
    direction,
    previousClose,
    asOfMs: evalEnd,
  });

  return {
    side,
    tfMinutes: tfMins,
    pastCutoff,
    allRulesStatus,
    allRulesTime,
    allRulesTimeIst: formatRuleTimeIst(allRulesTime),
    rows: [pdhlRule, orbRule, obRule, emaRule],
    multiLevelRule,
    turnoverRule,
  };
}

/**
 * Score every SMC OB formed on the active timeframe (<= 1:00 PM IST) out of 3:
 * 1) Next Level >= 1%, 2) OB Candle <= 1%, 3) EMA (9/20) Touch.
 */
export function scoreChartOrderBlocks({
  bars1m,
  tfBars = null,
  tfMinutes = 10,
  pdh = null,
  pdl = null,
  previousClose = null,
  direction = "bullish",
  asOfMs = null,
} = {}) {
  const tfMins = Math.max(1, Number(tfMinutes) || 10);
  const tfMs = tfMins * 60000;
  const raw1m = Array.isArray(bars1m) ? bars1m : [];

  let isBull;
  if (direction === "BULL" || direction === "bullish") isBull = true;
  else if (direction === "BEAR" || direction === "bearish") isBull = false;
  else {
    const refOpen = Number.isFinite(previousClose) ? previousClose : raw1m[0]?.open;
    const lastC = raw1m.at(-1)?.close;
    isBull = !(Number.isFinite(lastC) && Number.isFinite(refOpen) && lastC < refOpen);
  }
  const side = isBull ? "BULL" : "BEAR";

  const last1mEnd = raw1m.length ? raw1m[raw1m.length - 1].time + 60000 : 0;
  const evalEnd = Number.isFinite(asOfMs) && last1mEnd > 0
    ? Math.min(last1mEnd, asOfMs)
    : Number.isFinite(asOfMs)
      ? asOfMs
      : last1mEnd;
  const closed1m = evalEnd > 0 ? raw1m.filter((b) => b.time + 60000 <= evalEnd) : [];
  const allTfBars = Array.isArray(tfBars) && tfBars.length ? tfBars : aggregateSessionBars(closed1m, tfMins);

  const smcHits = detectSmcObHits({
    bars1m: closed1m,
    tfBars: allTfBars,
    tfMinutes: tfMins,
    pdh,
    pdl,
    pdc: previousClose,
    side,
    includeAlerts: true,
  });

  const items = smcHits.map((h) => {
    const cleared1Pct = !!h.cleared1Pct;
    const within1PctCandle = !!h.within1PctCandle;
    const emaTouch = !!h.emaTouch;
    const score = (cleared1Pct ? 1 : 0) + (within1PctCandle ? 1 : 0) + (emaTouch ? 1 : 0);
    return {
      time: h.time,
      closeTime: h.closeTime,
      timeIst: formatRuleTimeIst(h.closeTime),
      alertCloseTime: h.alertCloseTime ?? null,
      alertTimeIst: h.alertCloseTime != null ? formatRuleTimeIst(h.alertCloseTime) : "—",
      confirmTime: h.confirmTime ?? null,
      confirmTimeIst: h.confirmTime != null ? formatRuleTimeIst(h.confirmTime) : "—",
      confirmStatus: h.confirmStatus || "confirmed",
      cleared1Pct,
      within1PctCandle,
      emaTouch,
      candlePct: h.candlePct,
      nextLevelLabel: h.nextLevelLabel,
      nextLevelDistPct: h.nextLevelDistPct,
      score,
      maxScore: 3,
    };
  });

  return {
    side,
    tfMinutes: tfMins,
    items,
  };
}
