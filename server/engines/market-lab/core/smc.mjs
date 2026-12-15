/**
 * Exact ESM port of market-lab-main/sm/smc.py.
 * Smart-money read: BOS/CHoCH, order blocks, FVGs, PDH/PDL/OR liquidity & sweeps, VWAP, buyers_pct.
 */
import { analyse } from "./structure.mjs";

const IST_OFFSET_MS = 5.5 * 3600 * 1000;

function istDay(tsSec) {
  return new Date(Number(tsSec) * 1000 + IST_OFFSET_MS).toISOString().slice(0, 10);
}

function istHm(tsSec) {
  const d = new Date(Number(tsSec) * 1000 + IST_OFFSET_MS);
  return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
}

function istMinutesSinceOpen(tsSec) {
  const d = new Date(Number(tsSec) * 1000 + IST_OFFSET_MS);
  return d.getUTCHours() * 60 + d.getUTCMinutes() - 555;
}

export function fvgs(bars = [], lookback = 300) {
  const d = bars.slice(-lookback);
  const out = [];
  for (let i = 2; i < d.length; i++) {
    if (d[i].l > d[i - 2].h) {
      out.push({ dir: 1, lo: d[i - 2].h, hi: d[i].l, i });
    } else if (d[i].h < d[i - 2].l) {
      out.push({ dir: -1, lo: d[i].h, hi: d[i - 2].l, i });
    }
  }
  for (const g of out) {
    let touched = false;
    let filled = false;
    for (let j = g.i + 1; j < d.length; j++) {
      if (g.dir > 0) {
        if (d[j].l <= g.hi) touched = true;
        if (d[j].l <= g.lo) filled = true;
      } else {
        if (d[j].h >= g.lo) touched = true;
        if (d[j].h >= g.hi) filled = true;
      }
    }
    g.touched = touched;
    g.filled = filled;
    g.time = d[g.i].t;
    g.status = filled ? "filled" : touched ? "touched, not filled" : "untouched";
  }
  return out;
}

export function orderBlocks(bars = [], events = [], lookback = 300) {
  const d = bars.slice(-lookback);
  const idxByTime = new Map(d.map((b, i) => [b.t, i]));
  const out = [];
  for (const e of events) {
    const k = idxByTime.get(e.time);
    if (k === undefined) continue;
    const s = e.dir === "bull" ? 1 : -1;
    let j = null;
    const minM = Math.max(k - 15, 0);
    for (let m = k - 1; m > minM; m--) {
      if (s > 0 ? d[m].c < d[m].o : d[m].c > d[m].o) {
        j = m;
        break;
      }
    }
    if (j === null) continue;
    const ob = {
      dir: s,
      lo: d[j].l,
      hi: d[j].h,
      time: d[j].t,
      formed: d[k].t,
      type: e.type,
      tested: false,
      broken: false,
    };
    for (let a = k + 1; a < d.length; a++) {
      if (s > 0) {
        if (d[a].l <= ob.hi) ob.tested = true;
        if (d[a].c < ob.lo) ob.broken = true;
      } else {
        if (d[a].h >= ob.lo) ob.tested = true;
        if (d[a].c > ob.hi) ob.broken = true;
      }
    }
    out.push(ob);
  }
  return out;
}

export function computeVwap(bars = []) {
  let totalVol = 0;
  for (const b of bars) totalVol += b.v || 0;
  if (totalVol === 0) return null;

  let curDay = null;
  let cumPV = 0;
  let cumV = 0;
  const series = new Array(bars.length).fill(null);
  for (let i = 0; i < bars.length; i++) {
    const day = istDay(bars[i].t);
    if (day !== curDay) {
      curDay = day;
      cumPV = 0;
      cumV = 0;
    }
    const v = bars[i].v || 0;
    const tp = (bars[i].h + bars[i].l + bars[i].c) / 3;
    cumPV += tp * v;
    cumV += v;
    series[i] = cumV > 0 ? cumPV / cumV : null;
  }
  return series;
}

export function read(bars = [], swing = 2, daily = null) {
  if (!Array.isArray(bars) || bars.length < 30) return null;
  const a = analyse(bars, swing);
  const d = a.bars;
  const ev = a.events;
  const days = d.map((b) => istDay(b.t));
  const uniqueDays = [...new Set(days)];
  const todayKey = uniqueDays[uniqueDays.length - 1];
  const prevKey = uniqueDays.length > 1 ? uniqueDays[uniqueDays.length - 2] : null;
  const today = d.filter((_, i) => days[i] === todayKey);
  const prev = prevKey ? d.filter((_, i) => days[i] === prevKey) : null;

  const last = d[d.length - 1].c;
  const out = {
    price: last,
    bias: a.bias,
    atr: a.atr,
    regime: a.regime,
  };

  const todayStart = today.length ? today[0].t : 0;
  const tev = ev.filter((e) => e.time >= todayStart);
  const le = ev.length ? ev[ev.length - 1] : null;
  out.structure = {
    last: le
      ? {
          type: le.type,
          dir: le.dir,
          level: Number(le.level.toFixed(2)),
          time: istHm(le.time),
          today: le.time >= todayStart,
        }
      : null,
    breaks_today: tev.length,
  };

  const obs = orderBlocks(d, ev).filter((x) => !x.broken);
  const fv = fvgs(d).filter((x) => !x.filled);
  const near = (zs) =>
    [...zs]
      .sort((x, y) => Math.abs((x.lo + x.hi) / 2 - last) - Math.abs((y.lo + y.hi) / 2 - last))
      .slice(0, 3);
  const fmt = (z) => ({
    dir: z.dir,
    lo: Number(z.lo.toFixed(2)),
    hi: Number(z.hi.toFixed(2)),
    time: z.time,
    dist_pct: Number(
      (((last > z.hi ? z.hi : last < z.lo ? z.lo : last) / last - 1) * 100).toFixed(2),
    ),
    ...(z.tested !== undefined ? { tested: z.tested } : { status: z.status }),
  });

  out.order_blocks = near(obs).map(fmt);
  out.fvgs = near(fv).map(fmt);

  const liq = {};
  if (daily && daily.pdh != null && daily.pdl != null) {
    liq.pdh = Number(daily.pdh);
    liq.pdl = Number(daily.pdl);
    if (daily.pdc != null) liq.pdc = Number(daily.pdc);
  } else if (prev && prev.length) {
    liq.pdh = Math.max(...prev.map((b) => b.h));
    liq.pdl = Math.min(...prev.map((b) => b.l));
    liq.pdc = prev[prev.length - 1].c;
  }

  const orng = today.filter((b) => istMinutesSinceOpen(b.t) < 15);
  if (orng.length) {
    liq.or_hi = Math.max(...orng.map((b) => b.h));
    liq.or_lo = Math.min(...orng.map((b) => b.l));
  }

  const swept = [];
  for (const [k, side] of [
    ["pdh", 1],
    ["pdl", -1],
  ]) {
    if (liq[k] !== undefined) {
      const hit = today.find((b) => (side > 0 ? b.h > liq[k] : b.l < liq[k]));
      if (hit) swept.push(`${k.toUpperCase()} ${istHm(hit.t)}`);
    }
  }
  liq.swept = swept;
  out.liquidity = Object.fromEntries(
    Object.entries(liq).map(([k, v]) => [k, typeof v === "number" ? Number(v.toFixed(2)) : v]),
  );

  const vw = computeVwap(d);
  if (vw) {
    const lastVw = vw[vw.length - 1];
    if (lastVw !== null) out.vwap = Number(lastVw.toFixed(2));
    const tot = today.reduce((s, b) => s + (b.v || 0), 0);
    const up = today.filter((b) => b.c >= b.o).reduce((s, b) => s + (b.v || 0), 0);
    out.buyers_pct = tot > 0 ? Math.round((up / tot) * 100) : null;
  }

  return out;
}
