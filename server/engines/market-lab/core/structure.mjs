/**
 * Exact ESM port of market-lab-main/sm/structure.py.
 * Market structure: ATR (Wilder EWM), EMA, RSI, fractal swings (HH/HL/LH/LL),
 * BOS / CHoCH structure events, clustered S/R zones, and volatility/trend regime.
 */

export function atrSeries(bars = [], n = 14) {
  if (!bars.length) return [];
  const alpha = 1 / n;
  const out = new Array(bars.length);
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    const tr =
      i === 0
        ? b.h - b.l
        : Math.max(b.h - b.l, Math.abs(b.h - bars[i - 1].c), Math.abs(b.l - bars[i - 1].c));
    out[i] = i === 0 ? tr : alpha * tr + (1 - alpha) * out[i - 1];
  }
  return out;
}

export function emaSeries(values = [], n = 20) {
  if (!values.length) return [];
  const alpha = 2 / (n + 1);
  const out = new Array(values.length);
  out[0] = values[0];
  for (let i = 1; i < values.length; i++) {
    out[i] = alpha * values[i] + (1 - alpha) * out[i - 1];
  }
  return out;
}

export function rsiSeries(values = [], n = 14) {
  if (!values.length) return [];
  const alpha = 1 / n;
  const out = new Array(values.length).fill(50);
  let avgUp = 0;
  let avgDn = 0;
  for (let i = 1; i < values.length; i++) {
    const d = values[i] - values[i - 1];
    const up = d > 0 ? d : 0;
    const dn = d < 0 ? -d : 0;
    if (i === 1) {
      avgUp = up;
      avgDn = dn;
    } else {
      avgUp = alpha * up + (1 - alpha) * avgUp;
      avgDn = alpha * dn + (1 - alpha) * avgDn;
    }
    out[i] = avgDn === 0 ? 100 : 100 - 100 / (1 + avgUp / avgDn);
  }
  return out;
}

export function swings(bars = [], n = 3) {
  const out = [];
  for (let i = n; i < bars.length - n; i++) {
    let maxH = -Infinity;
    let minL = Infinity;
    for (let j = i - n; j <= i + n; j++) {
      if (bars[j].h > maxH) maxH = bars[j].h;
      if (bars[j].l < minL) minL = bars[j].l;
    }
    if (bars[i].h === maxH) {
      out.push({ idx: i, time: bars[i].t, kind: "H", price: bars[i].h, confirmedAt: bars[i + n].t });
    }
    if (bars[i].l === minL) {
      out.push({ idx: i, time: bars[i].t, kind: "L", price: bars[i].l, confirmedAt: bars[i + n].t });
    }
  }
  return out;
}

export function labelSwings(swList = []) {
  const last = { H: null, L: null };
  return swList.map((s) => {
    const prev = last[s.kind];
    let label = s.kind;
    if (prev !== null) {
      label = s.kind === "H" ? (s.price > prev ? "HH" : "LH") : s.price > prev ? "HL" : "LL";
    }
    last[s.kind] = s.price;
    return { ...s, label };
  });
}

export function structureEvents(bars = [], swList = []) {
  const events = [];
  let trend = 0;
  let hi = null;
  let lo = null;
  let usedHi = null;
  let usedLo = null;
  const sorted = [...swList].sort((a, b) => a.confirmedAt - b.confirmedAt);
  let j = 0;

  for (let i = 0; i < bars.length; i++) {
    const t = bars[i].t;
    while (j < sorted.length && sorted[j].confirmedAt <= t) {
      const r = sorted[j];
      if (r.kind === "H") hi = r;
      else lo = r;
      j++;
    }
    const c = bars[i].c;
    if (hi && c > hi.price && usedHi !== hi.time) {
      events.push({ time: t, idx: i, type: trend < 0 ? "CHoCH" : "BOS", dir: "bull", level: hi.price });
      trend = 1;
      usedHi = hi.time;
    } else if (lo && c < lo.price && usedLo !== lo.time) {
      events.push({ time: t, idx: i, type: trend > 0 ? "CHoCH" : "BOS", dir: "bear", level: lo.price });
      trend = -1;
      usedLo = lo.time;
    }
  }
  return { events, trend };
}

export function zones(bars = [], atrArr = [], swList = [], maxZones = 8) {
  if (!swList.length || !bars.length) return [];
  const a = atrArr[atrArr.length - 1] || 1e-6;
  const price = bars[bars.length - 1].c;
  const end = bars[bars.length - 1].t;
  const span = end - bars[0].t || 1;
  const pts = [...swList].sort((x, y) => x.price - y.price);
  const clusters = [];
  let cur = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const r = pts[i];
    if (r.price - cur[cur.length - 1].price <= a * 0.5 && r.price - cur[0].price <= a) {
      cur.push(r);
    } else {
      clusters.push(cur);
      cur = [r];
    }
  }
  clusters.push(cur);

  const out = [];
  for (const cl of clusters) {
    if (cl.length < 2) continue;
    const ps = cl.map((r) => r.price);
    const recency = Math.max(...cl.map((r) => 1 - (end - r.time) / span));
    const score = cl.length + 2 * recency;
    const mid = ps.reduce((s, p) => s + p, 0) / ps.length;
    out.push({
      low: Number(Math.min(...ps).toFixed(2)),
      high: Number(Math.max(...ps).toFixed(2)),
      mid: Number(mid.toFixed(2)),
      touches: cl.length,
      score: Number(score.toFixed(2)),
      type: mid > price ? "resistance" : "support",
      dist_atr: Number(((mid - price) / a).toFixed(2)),
    });
  }
  out.sort((x, y) => Number(Math.abs(x.dist_atr) > 6) - Number(Math.abs(y.dist_atr) > 6) || y.score - x.score);
  return out.slice(0, maxZones).sort((x, y) => y.mid - x.mid);
}

export function regime(bars = [], atrArr = [], ema50 = [], ema200 = []) {
  if (!bars.length) return { volatility: "normal", atr_pctile: 50, trend: "range", ema50_slope: 0 };
  const lastAtr = atrArr[atrArr.length - 1] || 0;
  const slice = atrArr.slice(-260);
  const pct = slice.length ? (slice.filter((x) => x < lastAtr).length / slice.length) * 100 : 50;
  const vol = pct < 30 ? "low" : pct > 75 ? "high" : "normal";
  const c = bars[bars.length - 1].c;
  const e50 = ema50[ema50.length - 1] ?? c;
  const e200 = ema200[ema200.length - 1] ?? c;
  const e50Prev = ema50[Math.max(0, ema50.length - 10)] ?? e50;
  const slope = e50Prev ? (e50 / e50Prev - 1) * 100 : 0;
  let trend = "range";
  if (c > e50 && e50 > e200 && slope > 0) trend = "uptrend";
  else if (c < e50 && e50 < e200 && slope < 0) trend = "downtrend";
  return {
    volatility: vol,
    atr_pctile: Math.round(pct),
    trend,
    ema50_slope: Number(slope.toFixed(2)),
  };
}

export function analyse(bars = [], swingN = 3) {
  const closes = bars.map((b) => b.c);
  const atrArr = atrSeries(bars, 14);
  const ema50 = emaSeries(closes, 50);
  const ema200 = emaSeries(closes, 200);
  const rsiArr = rsiSeries(closes, 14);
  const sw = labelSwings(swings(bars, swingN));
  const { events, trend } = structureEvents(bars, sw);
  const bias = trend === 1 ? "bullish" : trend === -1 ? "bearish" : "neutral";
  const last = bars[bars.length - 1];
  return {
    bars,
    atrArr,
    swings: sw,
    events,
    bias,
    lastEvent: events.length ? events[events.length - 1] : null,
    zones: zones(bars, atrArr, sw.slice(-120)),
    regime: regime(bars, atrArr, ema50, ema200),
    price: Number(last.c.toFixed(2)),
    atr: Number((atrArr[atrArr.length - 1] || 0).toFixed(2)),
    rsi: Number((rsiArr[rsiArr.length - 1] || 50).toFixed(1)),
  };
}
