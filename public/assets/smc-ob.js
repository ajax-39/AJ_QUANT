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

/**
 * Detects SMC OB breakout candles on any timeframe matching AJAX_Engine_Filter.pine.
 */
export function detectSmcObHits({
  bars1m,
  tfBars = null,
  tfMinutes = 10,
  pdh = null,
  pdl = null,
  pdc = null,
  side = "both",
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
  const pivotLevels = computeTraditionalPivotLevels(pdh, pdl, pdc, "both");
  const pivots = pivotLevels.slice(0, 7).map((l) => l.price);
  const last1mEnd = (bars1m[bars1m.length - 1]?.time ?? 0) + 60000;
  const tfMs = resolvedTfMinutes * 60000;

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
      if (barCloseTs > last1mEnd) break;

      const startMod = minuteOfDayIst(b.time);
      const closeMod = minuteOfDayIst(barCloseTs);
      if (startMod < 555 || closeMod > 780) {
        prevHit = false;
        continue;
      }

      const prev1 = i >= 1 ? bars[i - 1] : null;
      const prev2 = i >= 2 ? bars[i - 2] : null;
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

      const obMatch = ob2 || ob3;
      const outsideOrb =
        startMod >= 585 &&
        (isBull
          ? pdh != null && h30 != null && b.close > pdh && b.close > h30
          : pdl != null && l30 != null && b.close < pdl && b.close < l30);

      let hit = false;
      if (obMatch && outsideOrb) {
        const patLo = ob2 ? Math.min(b.low, prev1.low) : Math.min(b.low, prev1.low, prev2.low);
        const patHi = ob2 ? Math.max(b.high, prev1.high) : Math.max(b.high, prev1.high, prev2.high);
        const activeLevels = [pdh, pdl, ...pivots];
        if (startMod >= 585) activeLevels.push(h30, l30);
        if (startMod >= 615) activeLevels.push(h60, l60);
        if (touchesAnyLevel(patLo, patHi, activeLevels)) {
          hit = true;
          // Evaluate next active level strictly ahead of candle close (PDHL, Pivots, 30M ORB, and 1H ORB once >= 10:15)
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
          hits.push({
            time: b.time,
            closeTime: barCloseTs,
            side: dir,
            close: b.close,
            nextLevelDistPct: nextLevel ? nextLevel.distPct : null,
            nextLevelLabel: nextLevel ? nextLevel.label : null,
            nextLevelPrice: nextLevel ? nextLevel.price : null,
            cleared1Pct: !nextLevel || nextLevel.distPct >= 1.0,
          });
        }
      }
      prevHit = hit;
    }
  }

  return hits.sort((a, b) => a.time - b.time);
}
