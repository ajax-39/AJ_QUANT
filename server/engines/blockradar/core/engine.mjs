/**
 * Exact ESM port of BlockRadar-main/app/engine.py.
 * Price-action analytics: swings, order blocks, liquidity pools, liquidity sweeps
 * ("traps"), 15m/1h HTF confluence, efficiency ratio, RVol, OI buildup, and 0–100 score.
 */

export const SWING_LEFT = 3;
export const SWING_RIGHT = 3;
export const MIN_DISPLACEMENT_ATR = 1.2;
export const OB_SEARCH_BACK = 6;
export const EQUAL_LEVEL_ATR = 0.15;
export const TRAP_LOOKBACK = 6;
export const WORK_SESSIONS = 6;
export const HTF_SETTINGS = Object.freeze({
  "15m": [15, 3],
  "1h": [60, 2],
});

const IST_OFFSET_MS = 5.5 * 3600 * 1000;

export function clamp(x, lo, hi) {
  return Math.max(lo, Math.min(hi, x));
}

function istDayKey(tsSec) {
  return new Date(Number(tsSec) * 1000 + IST_OFFSET_MS).toISOString().slice(0, 10);
}

function sessionOpenTsSec(dayKey, anchor = [9, 15]) {
  const [y, m, d] = dayKey.split("-").map(Number);
  const utcMs = Date.UTC(y, m - 1, d, anchor[0], anchor[1], 0) - IST_OFFSET_MS;
  return Math.floor(utcMs / 1000);
}

export function aggregate(candles = [], minutes = 5, anchor = [9, 15]) {
  if (minutes <= 5) return candles;
  const out = [];
  let currentKey = null;
  for (const c of candles) {
    const day = c.day || istDayKey(c.t);
    const t0 = sessionOpenTsSec(day, anchor);
    const bucket = Math.floor((c.t - t0) / (minutes * 60));
    const key = `${day}|${bucket}`;
    if (key !== currentKey) {
      out.push({
        t: t0 + bucket * minutes * 60,
        day,
        o: c.o,
        h: c.h,
        l: c.l,
        c: c.c,
        v: c.v || 0,
        oi: c.oi || 0,
      });
      currentKey = key;
    } else {
      const b = out[out.length - 1];
      b.h = Math.max(b.h, c.h);
      b.l = Math.min(b.l, c.l);
      b.c = c.c;
      b.v += c.v || 0;
      b.oi = c.oi || b.oi;
    }
  }
  return out;
}

export function splitDays(candles = []) {
  const days = new Map();
  for (const c of candles) {
    const day = c.day || istDayKey(c.t);
    if (!days.has(day)) days.set(day, []);
    days.get(day).push(c.day ? c : { ...c, day });
  }
  return days;
}

export function atr(candles = [], n = 14) {
  if (candles.length < 2) {
    return Math.max(candles[0] ? candles[0].h - candles[0].l : 0, 1e-9);
  }
  const trs = [];
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i];
    const p = candles[i - 1];
    trs.push(Math.max(c.h - c.l, Math.abs(c.h - p.c), Math.abs(c.l - p.c)));
  }
  const window = trs.slice(-n);
  return Math.max(window.reduce((a, b) => a + b, 0) / window.length, 1e-9);
}

export function findSwings(candles = [], left = SWING_LEFT, right = SWING_RIGHT) {
  const highs = [];
  const lows = [];
  const n = candles.length;
  for (let i = left; i < n - right; i++) {
    const h = candles[i].h;
    const l = candles[i].l;
    let geAll = true;
    let gtAny = false;
    let leAll = true;
    let ltAny = false;
    for (let j = i - left; j <= i + right; j++) {
      if (j === i) continue;
      if (h < candles[j].h) geAll = false;
      if (h > candles[j].h) gtAny = true;
      if (l > candles[j].l) leAll = false;
      if (l < candles[j].l) ltAny = true;
    }
    if (geAll && gtAny) highs.push([i, h]);
    if (leAll && ltAny) lows.push([i, l]);
  }
  return [highs, lows];
}

function buildOb(candles, swingIdx, breakIdx, atrVal, bullish) {
  let legStart = swingIdx;
  if (bullish) {
    let bestLow = candles[swingIdx].l;
    for (let j = swingIdx + 1; j <= breakIdx; j++) {
      if (candles[j].l < bestLow) {
        bestLow = candles[j].l;
        legStart = j;
      }
    }
  } else {
    let bestHigh = candles[swingIdx].h;
    for (let j = swingIdx + 1; j <= breakIdx; j++) {
      if (candles[j].h > bestHigh) {
        bestHigh = candles[j].h;
        legStart = j;
      }
    }
  }

  let obIdx = null;
  const minLook = Math.max(legStart - OB_SEARCH_BACK, 0);
  for (let j = legStart; j >= minLook; j--) {
    const cc = candles[j];
    if (bullish ? cc.c < cc.o : cc.c > cc.o) {
      obIdx = j;
      break;
    }
  }
  if (obIdx === null) obIdx = legStart;

  const oc = candles[obIdx];
  let top = oc.h;
  let bottom = oc.l;
  if (top - bottom > 1.5 * atrVal) {
    if (bullish) top = Math.max(oc.o, oc.c);
    else bottom = Math.min(oc.o, oc.c);
  }

  const leg = candles.slice(obIdx, breakIdx + 1);
  const displacement = bullish
    ? (Math.max(...leg.map((x) => x.h)) - top) / atrVal
    : (bottom - Math.min(...leg.map((x) => x.l))) / atrVal;

  if (displacement < MIN_DISPLACEMENT_ATR) return null;

  let fvg = false;
  for (let m = obIdx + 1; m <= breakIdx; m++) {
    if (m + 1 >= candles.length) break;
    if (bullish && candles[m + 1].l > candles[m - 1].h) {
      fvg = true;
      break;
    }
    if (!bullish && candles[m + 1].h < candles[m - 1].l) {
      fvg = true;
      break;
    }
  }

  const volSlice = candles.slice(Math.max(0, breakIdx - 20), breakIdx).map((x) => x.v || 0);
  const vols = volSlice.length ? volSlice : [1];
  const avgV = vols.reduce((a, b) => a + b, 0) / vols.length || 1;
  const legVol = leg.reduce((a, x) => a + (x.v || 0), 0) / leg.length;
  const volRatio = legVol / avgV;

  const strength =
    clamp(displacement / 4, 0, 1) * 60 +
    (fvg ? 20 : 0) +
    clamp(volRatio - 1, 0, 1) * 20;

  return {
    kind: bullish ? "bull" : "bear",
    top: Number(top.toFixed(2)),
    bottom: Number(bottom.toFixed(2)),
    t: oc.t,
    idx: obIdx,
    break_idx: breakIdx,
    break_t: candles[breakIdx].t,
    displacement_atr: Number(displacement.toFixed(2)),
    fvg,
    strength: Math.round(strength),
  };
}

export function findOrderBlocks(candles = [], atrVal, swing = SWING_RIGHT) {
  const [highs, lows] = findSwings(candles, swing, swing);
  const obs = [];
  let structure = 0;
  let lastBreakIdx = -1;
  const usedHighs = new Set();
  const usedLows = new Set();

  let hiPtr = 0;
  let loPtr = 0;
  const activeHighs = [];
  const activeLows = [];

  for (let i = 0; i < candles.length; i++) {
    while (hiPtr < highs.length && highs[hiPtr][0] + swing <= i) {
      activeHighs.push(highs[hiPtr]);
      hiPtr++;
    }
    while (loPtr < lows.length && lows[loPtr][0] + swing <= i) {
      activeLows.push(lows[loPtr]);
      loPtr++;
    }

    const c = candles[i];
    if (activeHighs.length) {
      const [k, level] = activeHighs[activeHighs.length - 1];
      if (!usedHighs.has(k) && c.c > level) {
        usedHighs.add(k);
        const ob = buildOb(candles, k, i, atrVal, true);
        if (ob) obs.push(ob);
        structure = 1;
        lastBreakIdx = i;
      }
    }
    if (activeLows.length) {
      const [k, level] = activeLows[activeLows.length - 1];
      if (!usedLows.has(k) && c.c < level) {
        usedLows.add(k);
        const ob = buildOb(candles, k, i, atrVal, false);
        if (ob) obs.push(ob);
        structure = -1;
        lastBreakIdx = i;
      }
    }
  }

  for (const ob of obs) {
    let touches = 0;
    let broken = false;
    let inside = false;
    for (let j = ob.break_idx + 1; j < candles.length; j++) {
      const cj = candles[j];
      let nowInside = false;
      if (ob.kind === "bull") {
        if (cj.c < ob.bottom) {
          broken = true;
          ob.broken_t = cj.t;
          break;
        }
        nowInside = cj.l <= ob.top;
      } else {
        if (cj.c > ob.top) {
          broken = true;
          ob.broken_t = cj.t;
          break;
        }
        nowInside = cj.h >= ob.bottom;
      }
      if (nowInside && !inside) touches++;
      inside = nowInside;
    }
    ob.touches = touches;
    ob.status = broken ? "broken" : touches ? "tested" : "fresh";
  }

  return { obs, structure, lastBreakIdx, highs, lows };
}

export function liquidityLevels(candles, highs, lows, atrVal, prevDay = null) {
  const tol = EQUAL_LEVEL_ATR * atrVal;
  const levels = [];

  const sweptAfter = (idx, price, side) => {
    for (let j = idx + 1; j < candles.length; j++) {
      if (side === "BSL" && candles[j].h > price) return j;
      if (side === "SSL" && candles[j].l < price) return j;
    }
    return null;
  };

  const addSide = (points, side, eqLabel, singleLabel) => {
    const pts = points.slice(-25);
    const used = new Set();
    for (let a = 0; a < pts.length; a++) {
      if (used.has(a)) continue;
      const group = [pts[a]];
      for (let b = a + 1; b < pts.length; b++) {
        if (!used.has(b) && Math.abs(pts[b][1] - pts[a][1]) <= tol) {
          group.push(pts[b]);
          used.add(b);
        }
      }
      used.add(a);
      const price =
        side === "BSL"
          ? Math.max(...group.map((p) => p[1]))
          : Math.min(...group.map((p) => p[1]));
      const lastIdx = Math.max(...group.map((p) => p[0]));
      const sw = sweptAfter(lastIdx, price, side);
      levels.push({
        price: Number(price.toFixed(2)),
        side,
        label: group.length > 1 ? eqLabel : singleLabel,
        weight: group.length,
        idx: lastIdx,
        t: candles[lastIdx].t,
        swept_idx: sw,
      });
    }
  };

  addSide(highs, "BSL", "Equal highs", "Swing high");
  addSide(lows, "SSL", "Equal lows", "Swing low");

  if (prevDay) {
    const [pdh, pdl, firstIdx] = prevDay;
    for (const [price, side, label] of [
      [pdh, "BSL", "Prev day high"],
      [pdl, "SSL", "Prev day low"],
    ]) {
      const sw = sweptAfter(firstIdx - 1, price, side);
      levels.push({
        price: Number(price.toFixed(2)),
        side,
        label,
        weight: 2,
        idx: firstIdx,
        t: firstIdx < candles.length ? candles[firstIdx].t : 0,
        swept_idx: sw,
      });
    }
  }
  return levels;
}

export function detectTrap(candles, levels, lookback = TRAP_LOOKBACK) {
  const n = candles.length;
  let best = null;
  let bestSw = -1;
  for (const lv of levels) {
    const sw = lv.swept_idx;
    if (sw === null || sw === undefined || sw < n - lookback) continue;
    const c = candles[sw];
    if (lv.side === "SSL" && c.c > lv.price) {
      const laterOk = candles.slice(sw).every((x) => x.c > lv.price);
      if (laterOk && sw > bestSw) {
        bestSw = sw;
        best = {
          dir: 1,
          level: lv.price,
          label: lv.label,
          t: c.t,
          text: `Sell-side liquidity swept at ${lv.price} and reclaimed`,
        };
      }
    }
    if (lv.side === "BSL" && c.c < lv.price) {
      const laterOk = candles.slice(sw).every((x) => x.c < lv.price);
      if (laterOk && sw > bestSw) {
        bestSw = sw;
        best = {
          dir: -1,
          level: lv.price,
          label: lv.label,
          t: c.t,
          text: `Buy-side liquidity swept at ${lv.price} and rejected`,
        };
      }
    }
  }
  return best;
}

export function efficiencyRatio(closes = []) {
  if (closes.length < 3) return 0;
  const net = Math.abs(closes[closes.length - 1] - closes[0]);
  let path = 0;
  for (let i = 1; i < closes.length; i++) {
    path += Math.abs(closes[i] - closes[i - 1]);
  }
  return path ? net / path : 0;
}

export function vwap(dayCandles = []) {
  let pv = 0;
  let v = 0;
  for (const c of dayCandles) {
    const vol = c.v || 0;
    pv += ((c.h + c.l + c.c) / 3) * vol;
    v += vol;
  }
  return v ? pv / v : dayCandles.length ? dayCandles[dayCandles.length - 1].c : 0;
}

export function oiRead(priceChg, oi, oiBase) {
  if (!oi || !oiBase) return [null, 0];
  const oiChg = ((oi - oiBase) / oiBase) * 100;
  if (Math.abs(oiChg) < 0.5) return [{ label: "OI flat", oi_chg: Number(oiChg.toFixed(2)) }, 0];
  if (priceChg >= 0 && oiChg > 0) return [{ label: "Long buildup", oi_chg: Number(oiChg.toFixed(2)) }, 1];
  if (priceChg >= 0 && oiChg < 0) return [{ label: "Short covering", oi_chg: Number(oiChg.toFixed(2)) }, 0.5];
  if (priceChg < 0 && oiChg > 0) return [{ label: "Short buildup", oi_chg: Number(oiChg.toFixed(2)) }, -1];
  return [{ label: "Long unwinding", oi_chg: Number(oiChg.toFixed(2)) }, -0.5];
}

export function htfView(candles, ltp, minutes, swing, anchor = [9, 15]) {
  const bars = aggregate(candles, minutes, anchor);
  if (bars.length < 4 * swing + 6) return null;
  const a = atr(bars, 14);
  const { obs, structure } = findOrderBlocks(bars, a, swing);
  const active = obs.filter((o) => o.status !== "broken");
  const bullBelow = active.filter((o) => o.kind === "bull" && o.bottom <= ltp);
  const bearAbove = active.filter((o) => o.kind === "bear" && o.top >= ltp);
  const nearBull = bullBelow.length
    ? bullBelow.reduce((best, o) => (o.top > best.top ? o : best), bullBelow[0])
    : null;
  const nearBear = bearAbove.length
    ? bearAbove.reduce((best, o) => (o.bottom < best.bottom ? o : best), bearAbove[0])
    : null;
  return {
    structure,
    atr: Number(a.toFixed(2)),
    in_bull_ob: Boolean(nearBull && nearBull.top >= ltp),
    in_bear_ob: Boolean(nearBear && nearBear.bottom <= ltp),
    near_bull: nearBull,
    near_bear: nearBear,
    obs: obs.slice(-10),
  };
}

function alignment(bias, view) {
  if (!view || bias === "choppy") return 0;
  const want = bias === "bullish" ? 1 : -1;
  const supportZone = want === 1 ? view.in_bull_ob : view.in_bear_ob;
  const againstZone = want === 1 ? view.in_bear_ob : view.in_bull_ob;
  if (view.structure === want || supportZone) {
    return againstZone && view.structure !== want ? -1 : 1;
  }
  if (view.structure === -want || againstZone) return -1;
  return 0;
}

export function analyze(sd) {
  const allCandles = sd?.candles || [];
  if (allCandles.length < 30) return null;

  const days = splitDays(allCandles);
  const dayKeys = [...days.keys()];
  const todayKey = dayKeys[dayKeys.length - 1];
  const today = days.get(todayKey);
  const prior = dayKeys.slice(0, -1).map((k) => days.get(k));
  const keep = new Set(dayKeys.slice(-WORK_SESSIONS));
  const candles = allCandles
    .map((c) => (c.day ? c : { ...c, day: istDayKey(c.t) }))
    .filter((c) => keep.has(c.day));

  const ltp = sd.ltp || candles[candles.length - 1].c;
  const prevClose = sd.prev_close || (prior.length ? prior[prior.length - 1].at(-1).c : today[0].o);
  const a = atr(candles, 14);
  const hasVolume = today.reduce((s, c) => s + (c.v || 0), 0) > 0;

  const ranges = prior
    .slice(-10)
    .filter((d) => d.length)
    .map((d) => ((Math.max(...d.map((c) => c.h)) - Math.min(...d.map((c) => c.l))) / d[d.length - 1].c) * 100);
  let adrPct = ranges.length
    ? ranges.reduce((acc, v) => acc + v, 0) / ranges.length
    : Math.max(((Math.max(...today.map((c) => c.h)) - Math.min(...today.map((c) => c.l))) / ltp) * 100, 0.5);
  adrPct = Math.max(adrPct, 0.3);

  const movePct = prevClose ? ((ltp - prevClose) / prevClose) * 100 : 0;
  const normMove = movePct / adrPct;

  const { obs, structure, highs, lows } = findOrderBlocks(candles, a);

  let prevDay = null;
  if (prior.length) {
    const pd = prior[prior.length - 1];
    prevDay = [Math.max(...pd.map((c) => c.h)), Math.min(...pd.map((c) => c.l)), candles.length - today.length];
  }
  const levels = liquidityLevels(candles, highs, lows, a, prevDay);
  const trap = detectTrap(candles, levels);

  const er = efficiencyRatio([today[0].o, ...today.map((c) => c.c)]);
  const vw = vwap(today);

  const nBars = today.length;
  const cumToday = today.reduce((s, c) => s + (c.v || 0), 0);
  const past = prior
    .slice(-5)
    .filter((d) => d.length >= nBars)
    .map((d) => d.slice(0, nBars).reduce((s, c) => s + (c.v || 0), 0));
  const pastAvg = past.length ? past.reduce((a, b) => a + b, 0) / past.length : 0;
  const rvol = pastAvg ? cumToday / pastAvg : 1;

  const [oiInfo, oiComp] = oiRead(movePct, sd.oi, sd.oi_base);

  const active = obs.filter((o) => o.status !== "broken");
  const bullObs = active
    .filter((o) => o.kind === "bull" && o.bottom <= ltp)
    .sort((x, y) => ltp - x.top - (ltp - y.top));
  const bearObs = active
    .filter((o) => o.kind === "bear" && o.top >= ltp)
    .sort((x, y) => x.bottom - ltp - (y.bottom - ltp));
  const nearBull = bullObs[0] || null;
  const nearBear = bearObs[0] || null;

  let obComp = 0;
  if (nearBull && ltp - nearBull.top <= 2 * a) {
    obComp += nearBull.status === "fresh" ? 1 : 0.6;
  }
  if (nearBear && nearBear.bottom - ltp <= 2 * a) {
    obComp -= nearBear.status === "fresh" ? 1 : 0.6;
  }

  const comps = [
    [clamp(normMove / 1, -1, 1), 30],
    [structure, 15],
    [obComp, 10],
    [trap ? trap.dir : 0, 10],
  ];
  if (hasVolume) {
    const vwapComp = ltp > vw * 1.001 ? 1 : ltp < vw * 0.999 ? -1 : 0;
    comps.push([vwapComp, 10]);
  }
  if (oiInfo !== null) {
    comps.push([oiComp, 15]);
  }

  const weightSum = comps.reduce((s, [, w]) => s + w, 0);
  const raw = comps.reduce((s, [v, w]) => s + v * w, 0) / weightSum;

  let bias = "choppy";
  if (raw > 0.15) bias = "bullish";
  else if (raw < -0.15) bias = "bearish";
  if (er < 0.18 && Math.abs(normMove) < 0.6) bias = "choppy";

  const anchor = sd.kind === "commodity" ? [9, 0] : [9, 15];
  const mtf = {};
  const align = {};
  for (const [label, [mins, swing]] of Object.entries(HTF_SETTINGS)) {
    mtf[label] = htfView(candles, ltp, mins, swing, anchor);
    align[label] = alignment(bias, mtf[label]);
  }
  const mtfSum = Object.values(align).reduce((s, x) => s + (x > 0 ? 0.08 : x < 0 ? -0.14 : 0), 0);
  const mtfMult = clamp(1 + mtfSum, 0.7, 1.16);

  const quality = clamp((er - 0.12) / 0.38, 0, 1);
  const rvolMult = hasVolume ? clamp(0.75 + 0.25 * rvol, 0.75, 1.3) : 1;
  let score = Math.abs(raw) * 100 * (0.45 + 0.55 * quality) * rvolMult * mtfMult;
  score = Math.round(clamp(score, 0, 100));
  if (bias === "choppy") score = 0;

  const liveLevels = levels.filter((lv) => lv.swept_idx === null);
  const gap = 0.3 * a;
  const resCands = highs.filter(([, p]) => p > ltp + gap).map(([, p]) => p);
  const supCands = lows.filter(([, p]) => p < ltp - gap).map(([, p]) => p);
  const resistance = resCands.length ? Math.min(...resCands) : Math.max(...today.map((c) => c.h));
  const support = supCands.length ? Math.max(...supCands) : Math.min(...today.map((c) => c.l));

  const pick = (kind) => {
    const cands = active.filter(
      (o) =>
        o.kind === kind &&
        (kind === "bull" ? o.bottom <= ltp : o.top >= ltp) &&
        (Math.abs(ltp - (kind === "bull" ? o.top : o.bottom)) / ltp) * 100 <= adrPct,
    );
    return cands.length
      ? cands.reduce((best, o) => (o.break_idx > best.break_idx ? o : best), cands[0])
      : null;
  };

  let zone = bias === "bullish" ? pick("bull") : bias === "bearish" ? pick("bear") : null;
  const htfConfluence = [];
  if (zone) {
    const edge = zone.kind === "bull" ? zone.top : zone.bottom;
    zone = { ...zone, distance_pct: Number(((Math.abs(ltp - edge) / ltp) * 100).toFixed(2)) };
    for (const [label, view] of Object.entries(mtf)) {
      if (!view) continue;
      if (
        view.obs.some(
          (o) =>
            o.kind === zone.kind &&
            o.status !== "broken" &&
            o.bottom <= zone.top &&
            o.top >= zone.bottom,
        )
      ) {
        htfConfluence.push(label);
      }
    }
    if (htfConfluence.length && score) {
      score = Math.min(100, score + 4 * htfConfluence.length);
    }
  }

  let stopLiquidity = null;
  let targetLiquidity = null;
  if (bias === "bearish") {
    const stops = liveLevels.filter((lv) => lv.side === "BSL" && lv.price > ltp).map((lv) => lv.price);
    const targets = liveLevels.filter((lv) => lv.side === "SSL" && lv.price < ltp).map((lv) => lv.price);
    stopLiquidity = stops.length ? Math.min(...stops) : null;
    targetLiquidity = targets.length ? Math.max(...targets) : null;
  } else {
    const stops = liveLevels.filter((lv) => lv.side === "SSL" && lv.price < ltp).map((lv) => lv.price);
    const targets = liveLevels.filter((lv) => lv.side === "BSL" && lv.price > ltp).map((lv) => lv.price);
    stopLiquidity = stops.length ? Math.max(...stops) : null;
    targetLiquidity = targets.length ? Math.min(...targets) : null;
  }

  const inZone = Boolean(zone && zone.bottom <= ltp && ltp <= zone.top);

  return {
    symbol: sd.symbol,
    name: sd.name,
    sector: sd.sector,
    kind: sd.kind,
    ltp: Number(ltp.toFixed(2)),
    prev_close: Number(prevClose.toFixed(2)),
    change_pct: Number(movePct.toFixed(2)),
    norm_move: Number(normMove.toFixed(2)),
    adr_pct: Number(adrPct.toFixed(2)),
    bias,
    score,
    raw: Number(raw.toFixed(3)),
    efficiency: Number(er.toFixed(2)),
    rvol: Number(rvol.toFixed(2)),
    has_volume: hasVolume,
    vwap: Number(vw.toFixed(2)),
    atr: Number(a.toFixed(2)),
    structure,
    oi: oiInfo,
    trap,
    zone,
    in_zone: inZone,
    htf_confluence: htfConfluence,
    mtf: Object.fromEntries(
      Object.entries(mtf).map(([k, v]) => [
        k,
        v
          ? {
              structure: v.structure,
              in_bull_ob: v.in_bull_ob,
              in_bear_ob: v.in_bear_ob,
              align: align[k],
            }
          : null,
      ]),
    ),
    order_blocks: obs.slice(-12),
    liquidity: levels,
    support: Number(support.toFixed(2)),
    resistance: Number(resistance.toFixed(2)),
    stop_liquidity: stopLiquidity,
    target_liquidity: targetLiquidity,
  };
}
