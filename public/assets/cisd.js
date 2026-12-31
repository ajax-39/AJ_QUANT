/**
 * CISD (Change in State of Delivery) indicator — ported from AJAX_IND.pine Section 6.
 * Operates on aggregated chart bars (with `time`, `open`, `high`, `low`, `close`).
 */

export function computeCisdSignals(bars, { keepLevels = false, showBroken = false, maxLevels = 50, expirePending4H = true } = {}) {
  const breakCandles = new Map();
  const cisdLevelsBu = [];
  const cisdLevelsBe = [];
  const brokenLevels = [];

  if (!Array.isArray(bars) || bars.length < 2) {
    return { breakCandles, activeLevels: [] };
  }

  const bodyHigh = (i) => Math.max(bars[i].open, bars[i].close);
  const bodyLow = (i) => Math.min(bars[i].open, bars[i].close);
  const bodySize = (i) => Math.abs(bars[i].close - bars[i].open);

  // Estimate mintick from price scale (NSE EQ typically 0.05)
  const samplePrice = bars[0]?.close || 100;
  const mintick = samplePrice >= 1000 ? 0.05 : 0.05;

  let isBullishPullback = false;
  let isBearishPullback = false;
  let potentialTopPrice = null;
  let potentialBottomPrice = null;
  let bullishBreakIndex = -1;
  let bearishBreakIndex = -1;

  const addLevel = (arr, startIdx, price, label, side) => {
    const startTime = bars[startIdx]?.time;
    if (startTime == null || !Number.isFinite(price)) return;
    const last = arr[arr.length - 1];
    if (last && last.startIdx === startIdx && last.price === price) return;
    arr.push({
      startIdx,
      startTime,
      endTime: bars[bars.length - 1].time,
      price,
      label,
      side,
      completed: false,
    });
  };

  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    const prev = i > 0 ? bars[i - 1] : null;

    const bearishPullbackDetected = prev ? prev.close > prev.open : false;
    const bullishPullbackDetected = prev ? prev.close < prev.open : false;

    if (bearishPullbackDetected && !isBearishPullback) {
      isBearishPullback = true;
      potentialTopPrice = prev.open;
      bullishBreakIndex = i - 1;
    }

    if (bullishPullbackDetected && !isBullishPullback) {
      isBullishPullback = true;
      potentialBottomPrice = prev.open;
      bearishBreakIndex = i - 1;
    }

    if (isBullishPullback && b.close < b.open) {
      potentialBottomPrice = b.open;
      bearishBreakIndex = i;
    }

    if (isBearishPullback && b.close > b.open) {
      potentialTopPrice = b.open;
      bullishBreakIndex = i;
    }

    // Bearish pullback resolved by opposite down-close candle -> creates +CISD above price
    if (isBearishPullback && b.close < b.open && i - bullishBreakIndex !== 0 && bullishBreakIndex >= 0) {
      isBearishPullback = false;
      const tol = Math.max(mintick * 5.0, bodySize(i - 1) * 0.15);
      const topMatched = Math.abs(bodyHigh(i) - bodyHigh(i - 1)) <= tol;
      const botMatched = Math.abs(bodyLow(i) - bodyLow(i - 1)) <= tol;
      const upperLvl = Math.max(potentialTopPrice, b.open);
      const lowerLvl = Math.min(bodyLow(i), bodyLow(i - 1));

      if (topMatched && botMatched) {
        if (upperLvl >= b.close) addLevel(cisdLevelsBe, bullishBreakIndex, upperLvl, "+CISD", "bull");
        if (lowerLvl <= b.close) addLevel(cisdLevelsBu, bullishBreakIndex, lowerLvl, "-CISD", "bear");
      } else if (topMatched) {
        if (upperLvl >= b.close) addLevel(cisdLevelsBe, bullishBreakIndex, upperLvl, "+CISD", "bull");
      } else if (botMatched) {
        if (lowerLvl <= b.close) addLevel(cisdLevelsBu, bullishBreakIndex, lowerLvl, "-CISD", "bear");
      } else if (potentialTopPrice >= b.close) {
        addLevel(cisdLevelsBe, bullishBreakIndex, potentialTopPrice, "+CISD", "bull");
      }
    }

    // Bullish pullback resolved by opposite up-close candle -> creates -CISD below price
    if (isBullishPullback && b.close > b.open && i - bearishBreakIndex !== 0 && bearishBreakIndex >= 0) {
      isBullishPullback = false;
      const tol = Math.max(mintick * 5.0, bodySize(i - 1) * 0.15);
      const topMatched = Math.abs(bodyHigh(i) - bodyHigh(i - 1)) <= tol;
      const botMatched = Math.abs(bodyLow(i) - bodyLow(i - 1)) <= tol;
      const upperLvl = Math.max(potentialBottomPrice, b.close);
      const lowerLvl = Math.min(bodyLow(i), bodyLow(i - 1));

      if (topMatched && botMatched) {
        if (upperLvl >= b.close) addLevel(cisdLevelsBe, bearishBreakIndex, upperLvl, "+CISD", "bull");
        if (lowerLvl <= b.close) addLevel(cisdLevelsBu, bearishBreakIndex, lowerLvl, "-CISD", "bear");
      } else if (topMatched) {
        if (upperLvl >= b.close) addLevel(cisdLevelsBe, bearishBreakIndex, upperLvl, "+CISD", "bull");
      } else if (botMatched) {
        if (lowerLvl <= b.close) addLevel(cisdLevelsBu, bearishBreakIndex, lowerLvl, "-CISD", "bear");
      } else if (potentialBottomPrice <= b.close) {
        addLevel(cisdLevelsBu, bearishBreakIndex, potentialBottomPrice, "-CISD", "bear");
      }
    }

    const maxKeep = keepLevels ? maxLevels : 1;
    while (cisdLevelsBu.length > maxKeep) cisdLevelsBu.shift();
    while (cisdLevelsBe.length > maxKeep) cisdLevelsBe.shift();

    if (expirePending4H) {
      // Match AJAX_IND.pine: expire untapped pending levels older than 4 hours (14400s)
      const cutoffSec = b.time - 14400;
      while (cisdLevelsBu.length > 0 && cisdLevelsBu[0].startTime < cutoffSec) {
        cisdLevelsBu.shift();
      }
      while (cisdLevelsBe.length > 0 && cisdLevelsBe[0].startTime < cutoffSec) {
        cisdLevelsBe.shift();
      }
    }

    // Manage bearish CISD (below price) -> Bearish break when close < level
    if (cisdLevelsBu.length >= 1) {
      const latestBu = cisdLevelsBu[cisdLevelsBu.length - 1];
      if (!latestBu.completed && b.close < latestBu.price) {
        latestBu.completed = true;
        latestBu.endTime = b.time;
        brokenLevels.push(latestBu);
        cisdLevelsBu.pop();
        if (b.close < b.open) {
          breakCandles.set(b.time, "bear");
        }
      } else if (!latestBu.completed) {
        latestBu.endTime = b.time;
      }
    }

    // Manage bullish CISD (above price) -> Bullish break when close > level
    if (cisdLevelsBe.length >= 1) {
      const latestBe = cisdLevelsBe[cisdLevelsBe.length - 1];
      if (!latestBe.completed && b.close > latestBe.price) {
        latestBe.completed = true;
        latestBe.endTime = b.time;
        brokenLevels.push(latestBe);
        cisdLevelsBe.pop();
        if (b.close > b.open) {
          breakCandles.set(b.time, "bull");
        }
      } else if (!latestBe.completed) {
        latestBe.endTime = b.time;
      }
    }
  }

  const activeLevels = [
    ...cisdLevelsBe,
    ...cisdLevelsBu,
    ...(showBroken ? brokenLevels.slice(-maxLevels) : []),
  ];

  return { breakCandles, activeLevels };
}
