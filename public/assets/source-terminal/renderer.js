
(function(){
"use strict";
/* ================= util ================= */
function fnv1a(str) { let h = 0x811c9dc5; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); } return h >>> 0; }
function mulberry32(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function rng(sym, salt) { return mulberry32(fnv1a(sym + ':' + salt)); }
function gauss(r) { let u = 0; while (u === 0) u = r(); const v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }
const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
const lerp = (a, b, t) => a + (b - a) * t;
function smoothstep(a, b, x) { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }
const tick = x => Math.round(x / 0.05) * 0.05;
const MINUS = '−';
function sgnStr(v) { return v > 0 ? '+' : v < 0 ? MINUS : ''; }
/* Indian digit grouping */
function inr(v, dp = 2) {
  const neg = v < 0; v = Math.abs(v);
  let [ip, fp] = v.toFixed(dp).split('.');
  let out = '';
  if (ip.length > 3) {
    const last3 = ip.slice(-3); let rest = ip.slice(0, -3);
    rest = rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',');
    out = rest + ',' + last3;
  } else out = ip;
  return (neg ? MINUS : '') + out + (fp ? '.' + fp : '');
}
function pctStr(v, dp = 2) { return sgnStr(v) + Math.abs(v).toFixed(dp) + '%'; }
function ptsStr(v, dp = 2) { return sgnStr(v) + inr(Math.abs(v), dp); }
function lakh(v) {
  const a = Math.abs(v), s = sgnStr(v);
  if (a >= 1e5) return s + (a / 1e5).toFixed(2) + 'L';
  if (a >= 1e3) return s + (a / 1e3).toFixed(1) + 'K';
  return s + a.toFixed(0);
}
function valueNoise1D(seed, n, octaves = 2) {
  const r = mulberry32(seed); const out = new Float32Array(n);
  let amp = 1, norm = 0;
  for (let o = 0; o < octaves; o++) {
    const k = 4 * Math.pow(2, o) + 1; const pts = []; for (let i = 0; i <= k; i++) pts.push(r() * 2 - 1);
    for (let i = 0; i < n; i++) { const x = i / (n - 1) * k; const i0 = Math.floor(x), f = x - i0; const a = pts[Math.min(i0, k)], b = pts[Math.min(i0 + 1, k)]; const s = f * f * (3 - 2 * f); out[i] += amp * (a + (b - a) * s); }
    norm += amp; amp *= 0.5;
  }
  for (let i = 0; i < n; i++) out[i] /= norm;
  return out;
}
/* Brownian bridge 0..n (0 at both ends); sigmaTotal=1 -> std .5 at the middle */
function bridge(r, n, sigmaTotal, smooth = 0) {
  const w = new Float64Array(n + 1); let s = 0; const st = sigmaTotal / Math.sqrt(n);
  for (let i = 1; i <= n; i++) { s += gauss(r) * st; w[i] = s; }
  for (let i = 0; i <= n; i++) w[i] -= w[n] * i / n;
  if (smooth > 0) {
    const o = new Float64Array(n + 1);
    for (let i = 0; i <= n; i++) { let a = 0, c = 0; for (let j = -smooth; j <= smooth; j++) { const k = i + j; if (k >= 0 && k <= n) { a += w[k]; c++; } } o[i] = a / c; }
    for (let i = 0; i <= n; i++) o[i] -= (o[0] * (1 - i / n) + o[n] * i / n);
    return o;
  }
  return w;
}
/* monotone cubic (Fritsch-Carlson) */
function monotoneCubic(xs, ys) {
  const n = xs.length, d = [], m = new Array(n);
  for (let i = 0; i < n - 1; i++) d.push((ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]));
  m[0] = d[0]; m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = (d[i - 1] * d[i] <= 0) ? 0 : (d[i - 1] + d[i]) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) { m[i] = 0; m[i + 1] = 0; continue; }
    const a = m[i] / d[i], b = m[i + 1] / d[i], h = a * a + b * b;
    if (h > 9) { const t = 3 / Math.sqrt(h); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i]; }
  }
  return x => {
    if (x <= xs[0]) return ys[0]; if (x >= xs[n - 1]) return ys[n - 1];
    let i = 0; while (x > xs[i + 1]) i++;
    const h = xs[i + 1] - xs[i], t = (x - xs[i]) / h, t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * h * m[i + 1];
  };
}
function hexRgb(h) { h = h.replace('#', ''); return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]; }
function rgba(h, a) { const [r, g, b] = hexRgb(h); return `rgba(${r},${g},${b},${a})`; }
function ramp(stops) { // stops: [[t, '#hex'], ...]
  const S = stops.map(([t, h]) => [t, hexRgb(h)]);
  return t => {
    t = clamp(t, 0, 1); let i = 0; while (i < S.length - 2 && t > S[i + 1][0]) i++;
    const [t0, a] = S[i], [t1, b] = S[i + 1]; const f = (t - t0) / (t1 - t0 || 1);
    return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
  };
}
function mixRgb(a, b, f) { return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f]; }
function rgbStr(c, a = 1) { return `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`; }
function monogram(st) {
  const h = ((window.OBF_LOGOS || {}).m || {})[st.s];
  return monoText(st) + (h && /^[0-9a-f]{16}$/.test(h) ? `<img class="lg" src="/media/logos/${h}.png" alt="" draggable="false">` : '');
}
function monoText(st) {
  const words = st.n.replace(/\(.*?\)/g, '').split(/[\s&-]+/).filter(w => /[A-Za-z]/.test(w));
  if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
  return st.s.slice(0, 2).toUpperCase();
}
function fmtMin(m) { m = Math.round(m); return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); }
function obMeta() { return (M && M.D && M.D.meta) || {}; }
function obOpenMin() { const o = obMeta().open || '09:15'; return +o.slice(0, 2) * 60 + +o.slice(3, 5); }
function obEl() { const e = obMeta().el; return e > 0 ? Math.min(e, NT) : NT; }
function obClock() { return obMeta().clock || '15:30:00'; }
function obState() { return obMeta().status === 'live' ? 'LIVE' : 'CLOSE'; }
function obEndLabel() { return fmtMin(obOpenMin() + obEl()); }
function obAxisLabels() {
  const o = obOpenMin(), e = obEl(), out = [[0, fmtMin(o)]];
  for (let h = Math.ceil((o + 1) / 60) * 60; h < o + e - 25; h += 60) { const t = (h - o) / e * NT; if (t > 20) out.push([t, fmtMin(h)]); }
  return out;
}
function hhmm(t) { return fmtMin(obOpenMin() + t * obEl() / NT); }
/* SEBI wording: levels are named as chart analysis (zone / support / resistance), never as a
   trade plan (entry / stop-loss / target). Keys stay E, SL, T1, T2; only the shown words change.
   Bullish card: support S1 below, resistances R1/R2 above. Bearish card: the mirror. */
function obLv(k, side, long) {
  const up = side > 0, W = {
    E: ['ZONE', 'Z'],
    SL: up ? ['SUPPORT 1', 'S1'] : ['RESISTANCE 1', 'R1'],
    T1: up ? ['RESISTANCE 1', 'R1'] : ['SUPPORT 1', 'S1'],
    T2: up ? ['RESISTANCE 2', 'R2'] : ['SUPPORT 2', 'S2'],
  };
  return W[k][long ? 0 : 1];
}
/* real order-block setups: detected on the server from the live 5-minute candles (x = levels for every
   contender, x.k = the candle tape for the six picks). Without x a stock keeps the page's own model. */
function obLevels(x) {
  const op = x.op || [x.t[1], x.t[1]];
  const L = { obLo: x.z[0], obHi: x.z[1], eLo: x.e[0], eHi: x.e[1], E: x.e[2], SL: x.sl, T1: x.t[0], T2: x.t[1], oppLo: op[0], oppHi: op[1] };
  L.R = Math.abs(L.E - L.SL); L.risk = L.R / L.E * 100; L.rr = Math.abs(L.T2 - L.E) / (L.R || 1);
  return L;
}
// the tape arrives packed in paise: open = previous close + q0, wicks q1 / q2, close = open + q3; VWAP = close + w.
// k.h is the level history, 10 values per change (each a delta from the previous change): the candle it applies
// from, the block's base candle (-1: before the tape), zone low / high, band low / high, zone mid, then the
// levels behind the S1 / R1 / R2 (or R1 / S1 / S2) chips
function obTape(k) {
  if (k.o) return k;
  const n = k.v.length, o = [], h = [], l = [], c = [], w = []; let prev = k.p;
  for (let i = 0; i < n; i++) {
    const q = 4 * i, O = prev + k.q[q], C = O + k.q[q + 3];
    o.push(O / 100); c.push(C / 100); h.push((Math.max(O, C) + k.q[q + 1]) / 100); l.push((Math.min(O, C) - k.q[q + 2]) / 100); w.push((C + k.w[i]) / 100); prev = C;
  }
  const hist = [], v = [0, 0].concat(new Array(8).fill(k.p)), H = k.h || [];
  for (let i = 0; i + 10 <= H.length; i += 10) {
    for (let j = 0; j < 10; j++) v[j] += H[i + j];
    hist.push({ s: v[0], b: v[1], zl: v[2] / 100, zh: v[3] / 100, el: v[4] / 100, eh: v[5] / 100, E: v[6] / 100, SL: v[7] / 100, T1: v[8] / 100, T2: v[9] / 100 });
  }
  return Object.assign({}, k, { o, h, l, c, w, hist });
}
// the real tape sits right-aligned in the chart's C5N slots: slot = candle + off
function obCandles(s) {
  const k = s.x.k, n = Math.min(k.c.length, C5N), off = C5N - n, pad = a => new Array(off).fill(NaN).concat(a.slice(-n));
  const at = i => i >= 0 ? i + off : -99, f = k.f && k.f.length === 4 ? k.f : null;
  const hist = k.hist && k.hist.length ? k.hist.map(e => Object.assign({}, e, { s: e.s + off, b: at(e.b) })) : null;
  return { o: pad(k.o), h: pad(k.h), l: pad(k.l), c: pad(k.c), vol: pad(k.v), real: true, n, off, iv: k.iv || 5, hist,
    kB: at(k.b), kO: at(k.g), kub: at(k.u), fvg: f ? [f[0], f[1]] : [0, 0], kF: f ? at(f[2]) : -99, kd: f && f[3] >= 0 ? at(f[3]) : C5N - 1 };
}
/* levels through the session (user request: never all marked, or crowded, at the end of the chart). Each setup the
   live market marked (a block becoming the active one) keeps its levels where it stood in the session: its block box,
   zone band and S / R lines from the moment it was marked until the next setup replaced it, at the values it was last
   updated to. Only the current setup is labelled (user request: text on the earlier setups read as noise, their
   lines stay); it runs on through NOW into the projection. Styles match the old chip column: R2/S2 solid, R1/S1
   dotted, the level behind the block amber dashed, the zone white. */
function obRuns(C) {
  const R = [];
  C.hist.forEach(e => { const r = R[R.length - 1]; if (r && r.b === e.b) r.v = e; else R.push({ b: e.b, s0: e.s, v: e }); });
  R.forEach((r, i) => { r.s1 = i < R.length - 1 ? R[i + 1].s0 : C5N; r.cur = i === R.length - 1; });
  return R;
}
// under the candles: each setup's block, zone and level lines over its own stretch of the session
function obHistory(ctx, s, g, K) {
  const R = g.runs || (g.runs = obRuns(g.C)), side = s.side, rgb = SC[side], y = g.y, sn = v => Math.round(v * K) / K, px = 1 / K;
  const X = k => clamp(g.xl(k), g.x0, g.nowX), cb = R[R.length - 1].b;
  ctx.save(); ctx.beginPath(); ctx.rect(g.x0, g.yT - 2, g.nowX - g.x0, g.yB - g.yT + 4); ctx.clip();
  R.forEach(r => {
    const xa = sn(X(r.s0)), xb = r.cur ? g.nowX : sn(X(r.s1)), v = r.v, a = r.cur ? 1 : .75;
    if (xb - xa < 1) return;
    // the block while it was the active one (the current block is the page's own OB box, the origin block its dashed box)
    if (!r.cur && r.b !== cb && r.b !== g.C.kO) {
      const bx = sn(r.b >= g.k0 ? Math.min(g.xl(r.b), xa) : xa), ya = sn(y(v.zh)), yb = Math.max(ya + 2 * px, sn(y(v.zl)));
      ctx.fillStyle = `rgba(${rgb},.13)`; ctx.fillRect(bx, ya, xb - bx, yb - ya);
      ctx.strokeStyle = `rgba(${rgb},.5)`; ctx.lineWidth = px; ctx.strokeRect(bx + px / 2, ya + px / 2, xb - bx - px, yb - ya - px);
      ctx.fillStyle = `rgba(${rgb},.85)`; ctx.fillRect(bx, ya, 2 * px, yb - ya);
    }
    { const ya = sn(y(v.eh)), yb = sn(y(v.el)); ctx.fillStyle = `rgba(255,255,255,${.09 * a})`; ctx.fillRect(xa, ya, xb - xa, Math.max(px, yb - ya)); }
    const line = (p, col, dash) => { const Y = sn(y(p)) + px / 2; ctx.strokeStyle = col; ctx.setLineDash(dash); ctx.lineWidth = px; ctx.beginPath(); ctx.moveTo(xa, Y); ctx.lineTo(xb, Y); ctx.stroke(); ctx.setLineDash([]); };
    line(v.T2, `rgba(${rgb},${.9 * a})`, []);
    line(v.T1, `rgba(${SCHI[side]},${.9 * a})`, [1, 2]);
    line(v.E, `rgba(255,255,255,${.65 * a})`, []);
    line(v.SL, `rgba(255,176,32,${.95 * a})`, [4, 3]);
  });
  // the levels in between: from where each formed through NOW, in the colour of the setup's own level on that side
  (g.mids || []).forEach(m => {
    const Y = sn(y(m.p)) + px / 2; ctx.strokeStyle = 'rgba(255,176,32,.62)'; ctx.setLineDash([2, 3]); ctx.lineWidth = px;
    ctx.beginPath(); ctx.moveTo(sn(X(m.k)), Y); ctx.lineTo(g.nowX, Y); ctx.stroke(); ctx.setLineDash([]);
  });
  ctx.restore();
}
function obMeasure(font, t) { const c = obMeasure.c || (obMeasure.c = document.createElement('canvas').getContext('2d')); c.font = font; return c.measureText(t).width; }
/* where the current setup's labels go: at the moment it was marked, on the free side of each line (above a resistance,
   below a support and the zone of a bullish setup, the mirror for a bearish one, so they sit off the candles), nudged
   apart where lines are close; when it was marked at the very end they sit just before NOW. A label that would cover
   the current block's OB tag or the last-price dot moves beside the tag (right, else left) or just before NOW. */
function obPlaceLabels(s, g, opt) {
  const R = g.runs || (g.runs = obRuns(g.C)), r = R[R.length - 1], side = s.side, T = opt.T || 1, inv = opt.stack ? 1 : 1 / (S.s || 1);
  const fs = (opt.stack || S.stacked) ? 10 : Math.max(8 * T, 9 * inv), kfs = (opt.stack || S.stacked) ? 10 : fs * .86, h = Math.ceil(fs * 1.25), SP = h;   // phone: 10 px floor
  const wOf = (k, p) => Math.ceil(obMeasure(`800 ${kfs}px ${FONT_UI}`, k) + 3 + obMeasure(`700 ${fs}px ${FONT_NUM}`, inr(p)) + 2);
  const ov = (a, b) => a.x < b.x + b.w + 2 && a.x + a.w + 2 > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  // the current block's OB tag (placed as buildChart places it) and the last-price dot at NOW
  const L0 = s.L, t7 = 7.5 * T, obT = g.y(L0.obHi), obH = Math.max(3, g.y(L0.obLo) - obT), tfs = Math.min(t7, obH - 2.5), tin = tfs >= Math.max(6.5, t7 * .9);
  const tag = { x: g.xl(g.C.kB + 2) + 1, y: tin ? obT : side > 0 ? obT + obH + 1 : obT - t7 - 3, w: obMeasure(`700 ${tin ? tfs : t7}px ${FONT_NUM}`, 'OB') + 4, h: tin ? obH : t7 + 2 };
  const dot = { x: g.nowX - 6, y: g.y(s.l) - 6, w: 12, h: 12 };
  const lx = Math.round(clamp(g.xl(r.s0), g.x0, g.nowX)), minC = 1 + h / 2, maxC = g.yB + 2 - h / 2;
  const it = [['T2', r.v.T2], ['T1', r.v.T1], ['E', r.v.E], ['SL', r.v.SL]]
    .map(([k, p]) => ({ k, p, key: obLv(k, side), ly: g.y(p), up: (k[0] === 'T') === (side > 0) }))
    .filter(o => o.ly > g.yT - 3 && o.ly < g.yB + 3);
  if (!it.length) return [];
  it.forEach(o => { o.d = o.up ? o.ly - 1 - h / 2 : o.ly + 1 + h / 2; o.cy = o.d; o.w = wOf(o.key, o.p); });
  it.sort((a, b) => a.d - b.d);
  for (let n = 0; n < 40; n++) for (let i = 1; i < it.length; i++) { const d = it[i].cy - it[i - 1].cy; if (d < SP) { const q = (SP - d) / 2; it[i - 1].cy -= q; it[i].cy += q; } }
  const L = it.length - 1;
  it[L].cy = Math.min(it[L].cy, maxC); for (let i = L - 1; i >= 0; i--) it[i].cy = Math.min(it[i].cy, it[i + 1].cy - SP);
  it[0].cy = Math.max(it[0].cy, minC); for (let i = 1; i <= L; i++) it[i].cy = Math.max(it[i].cy, it[i - 1].cy + SP);
  const mw = Math.max(...it.map(o => o.w)), x = lx + 2 + mw > g.cw - 2 ? Math.floor(g.nowX - 7 - mw) : lx + 2;
  return it.map(o => {
    const rc = { x, y: Math.round(o.cy - h / 2), w: o.w, h }, ok = () => rc.x >= g.x0 && rc.x + rc.w <= g.cw - 2 && !ov(rc, tag) && !ov(rc, dot);
    for (const cx of [x, Math.ceil(tag.x + tag.w + 3), Math.floor(tag.x - 3 - o.w), Math.floor(g.nowX - 7 - o.w)]) { rc.x = cx; if (ok()) break; }
    return Object.assign(rc, { k: o.k, key: o.key, p: o.p, ly: o.ly, d: o.d, lx, fs, kfs });
  });
}
// the labels: the level's key and value in its line's colour, haloed in the panel colour so they read over candles
function obLabels(box, g) {
  g.labs.forEach(o => {
    const c = el('div', `ov lvl mlab k-${o.k}`, box, `<b style="font-size:${o.kfs}px">${o.key}</b>${inr(o.p)}`);
    css(c, { left: o.x, top: o.y, right: 'auto', width:o.w, height: o.h, fontSize: o.fs + 'px', lineHeight: o.h + 'px' });   // .lvl: revealed with the levels
  });
}
// a leader from the line's start to a label that is not beside it: pulled in before the line (a setup marked at the
// very end) or nudged off its line by a close neighbour
function obLeaders(g, side) {
  const st = { SL: 'rgba(255,176,32,.8)', E: 'rgba(255,255,255,.7)' };
  return g.labs.map(o => {
    const cy = o.y + o.h / 2, ly = Math.round(o.ly) + .5, re = o.x + o.w;
    let d = '';
    if (re < o.lx - 1) d = `M${o.lx} ${ly}L${re + 1} ${cy}`;
    else if (Math.abs(cy - o.d) > 2) d = o.x >= o.lx - 1 ? `M${o.lx} ${ly}L${o.x} ${cy}` : `M${o.lx + .5} ${ly}V${cy < ly ? o.y + o.h : o.y}`;
    return d ? `<path d="${d}" stroke="${st[o.k] || `rgba(${SCHI[side]},.75)`}" stroke-width="1" fill="none"/>` : '';
  }).join('');
}
/* levels in between (user request: the popup chart's empty stretch between the current setup and the far end of the
   day's range gets levels too). On the side the price came from (above a bearish setup's R1, below a bullish setup's
   S1) the day left structure the price has not closed back through: swing highs (lows) it turned at, the day's open,
   and fair-value gaps its move left unfilled (from the edge of the part still open). The nearest three, at least a
   label and a half apart, are drawn from where they formed through NOW and named on from the setup's own level
   (R2, R3, R4 on a bearish chart; S2, S3, S4 on a bullish one). */
function obMids(s, g, h) {
  const C = g.C, L = s.L, d = -s.side, n0 = Math.max(C.off, g.k0), n1 = C5N;
  // side-normalised prices: u grows away from the market on the side it came from (up on a bearish chart)
  const hu = k => d > 0 ? C.h[k] : -C.l[k], lu = k => d > 0 ? C.l[k] : -C.h[k], cu = k => d * C.c[k];
  const sep = 1.6 * h * (g.pmax - g.pmin) / (g.yB - g.yT), base = Math.max(d * L.SL, d * L.obLo, d * L.obHi, d * s.l);
  let top = -Infinity; for (let k = n0; k < n1; k++) if (hu(k) === hu(k)) top = Math.max(top, hu(k));
  const cand = [], add = (u, k, sw) => { if (u - base >= sep && top - u >= sep) cand.push({ u, k, sw }); };
  for (let k = n0 + 2; k < n1 - 2; k++) {
    const p = hu(k);
    if (!(hu(k - 1) < p && hu(k - 2) < p && hu(k + 1) <= p && hu(k + 2) <= p)) continue;
    let ok = true; for (let t = k + 1; t < n1 && ok; t++) ok = cu(t) <= p;
    if (ok) add(p, k, 1);
  }
  if (C.off >= n0 && C.o[C.off] === C.o[C.off]) add(d * C.o[C.off], C.off, 1);
  for (let k = n0 + 1; k < n1 - 1; k++) {
    const far = lu(k - 1); let near = hu(k + 1);
    if (!(far > near)) continue;
    for (let t = k + 2; t < n1; t++) near = Math.max(near, hu(t));
    if (far - near >= .15 * (s.ATR || 0)) add(near, k, 0);
  }
  // one per cluster: a swing or the open before a gap, then the farther one
  cand.sort((a, b) => a.u - b.u);
  const cl = [];
  cand.forEach(c => { const q = cl[cl.length - 1]; if (q && c.u - q.u < sep) { if (c.sw > q.sw || (c.sw === q.sw && c.u > q.u)) cl[cl.length - 1] = c; } else cl.push(c); });
  const out = []; let last = base;
  for (const c of cl) { if (out.length === 3) break; if (c.u - last >= sep) { out.push(c); last = c.u; } }
  return out.map((c, i) => ({ p: d * c.u, k: c.k, key: (d > 0 ? 'R' : 'S') + (i + 2) }));
}
// their labels: on the line, on its free side (above a resistance, below a support), slid right from where the level
// formed until clear of the candles and the other labels; else just before NOW
function obPlaceMids(s, g, opt) {
  const T = opt.T || 1, inv = opt.stack ? 1 : 1 / (S.s || 1), fs = (opt.stack || S.stacked) ? 10 : Math.max(8 * T, 9 * inv), kfs = (opt.stack || S.stacked) ? 10 : fs * .86, h = Math.ceil(fs * 1.25);
  const M = g.mids = obMids(s, g, h), labs = g.labs || (g.labs = []), C = g.C, up = s.side < 0;
  if (!M.length) return;
  const ov = (a, b) => a.x < b.x + b.w + 2 && a.x + a.w + 2 > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  const dot = { x: g.nowX - 6, y: g.y(s.l) - 6, w: 12, h: 12 };
  const onCandle = r => {
    for (let k = Math.max(g.k0, C.off); k < C5N; k++) {
      const xa = g.xl(k); if (xa > r.x + r.w) break;
      if (xa + g.pitch < r.x || !(C.h[k] === C.h[k])) continue;
      if (r.y < g.y(C.l[k]) + 1 && r.y + r.h > g.y(C.h[k]) - 1) return true;
    }
    return false;
  };
  M.forEach(m => {
    const w = Math.ceil(obMeasure(`800 ${kfs}px ${FONT_UI}`, m.key) + 3 + obMeasure(`700 ${fs}px ${FONT_NUM}`, inr(m.p)) + 2);
    const ly = g.y(m.p), x0 = Math.round(clamp(g.xl(m.k), g.x0, g.nowX)) + 2, xe = Math.floor(g.nowX - 7 - w), st = Math.max(2, g.pitch);
    const free = ok => labs.every(o => !ov(ok, o)) && !ov(ok, dot) && ok.x >= g.x0 && ok.x + ok.w <= g.cw - 2 && ok.y >= 0 && ok.y + ok.h <= g.ch;
    let rc = null;
    for (const top of [up, !up]) {
      for (let x = x0; x <= xe && !rc; x += st) { const r = { x: Math.round(x), y: Math.round(top ? ly - 1 - h : ly + 1), w, h }; if (free(r) && !onCandle(r)) rc = r; }
      if (rc) break;
    }
    rc = rc || { x: xe, y: Math.round(up ? ly - 1 - h : ly + 1), w, h };
    labs.push(Object.assign(rc, { k: 'M', key: m.key, p: m.p, ly, d: rc.y + h / 2, lx: rc.x, fs, kfs }));
  });
}
// real day range + VWAP; for a pick the VWAP (known at each candle close) is laid onto the chart's slot scale
function obRealTape(s) {
  const x = s.x; s.dayH = x.hl[0]; s.dayL = x.hl[1]; s.vwapEnd = x.vw;
  if (x.k) x.k = obTape(x.k);
  if (!x.k || !x.k.w.length) return;
  const w = x.k.w, n = Math.min(w.length, C5N), off = C5N - n, v = new Float64Array(NT + 1);
  for (let t = 0; t <= NT; t++) { const p = t / 5 - off; if (p <= 1) v[t] = w[0]; else if (p >= n) v[t] = w[n - 1]; else { const i = Math.ceil(p) - 1; v[t] = w[i - 1] + (w[i] - w[i - 1]) * (p - i); } }
  v[NT] = x.vw; s.vwap = v;
}
// a pick's sparkline from its real candles (open → each close, over the session so far)
function obRealPath(s) {
  const k = s.x.k, c = k.c, n = c.length, sc = obEl() / NT / (k.iv || 5), P = new Float64Array(NT + 1);
  for (let t = 0; t <= NT; t++) { const p = Math.min(t * sc, n), i = Math.min(Math.floor(p), n - 1), a = i ? c[i - 1] : k.o[0]; P[t] = a + (c[i] - a) * (p - i); }
  s.P = P;
}
// popup chart for a contender: the same ticket chart, drawn from the pick's tape or fetched on open.
// The box keeps its height while loading so the popup never jumps.
function obInspectorChart(parent,s,w,h,T,kk,stack){
  if(!s.local)return;
  const box=parent.querySelector('.ichart')||el('div','ichart',parent);css(box,{width:'100%',maxWidth:w,height:h,minWidth:0});
  window.OrderbookTV.render(box,s.local);
}
/* peek mode (user request: hovering a stock on the Home page opens this same popup). Home loads the page hidden with
   ?peek=1: the snapshot is modelled as usual, but there is no stage, no build show and no animation. The parent asks
   for a stock's popup ({t:'ob-peek', sym, face}: face = the side the popup's accent edge faces), it is drawn exactly
   as a tile's popup is, and its size goes back ({t:'ob-peek-size'}) so the parent sizes and places the frame. */
const OB_PEEK = !!window.OB_PEEK, PEEK_PAD = 24;   // room around the popup for its shadow
let PEEK = null;
function obPeekBoot() {
  const R = document.documentElement, st = $('#stage'), i = $('#inspector');
  R.classList.add('peek'); st.classList.remove('pre');
  try { if(!window.OrderbookNative?.active)M = buildModel(OBF_FEED.data);
    C5N=Math.max(1,Math.ceil(((M.D.meta.closeMinute??930)-obOpenMin())/5)); } catch (e) { console.warn('model failed', e); return; }
  S.s = 1; S.tx = 1; S.stacked = false; S.dpr = Math.min(2, window.devicePixelRatio || 1); S.k = S.dpr;
  R.style.setProperty('--tx', 1); st.style.setProperty('--tx', 1);
  css(i, { left: PEEK_PAD, top: PEEK_PAD });
  if (window.ResizeObserver) new ResizeObserver(obPeekSize).observe(i);   // late fonts can change its height
  window.addEventListener('message', e => { if (e.origin === location.origin && e.data && e.data.t === 'ob-peek') obPeek(e.data); });
  try { parent.postMessage({ t: 'ob-peek-ready' }, location.origin); } catch (e) { }
}
function obPeekSize() {
  const i = $('#inspector'), on = !!PEEK && i.classList.contains('on');
  try { parent.postMessage({ t: 'ob-peek-size', sym: PEEK && PEEK.sym, on, pad: PEEK_PAD, w: on ? i.offsetWidth + 2 * PEEK_PAD : 0, h: on ? i.offsetHeight + 2 * PEEK_PAD : 0 }, location.origin); } catch (e) { }
}
function obPeek(q) {
  const s = q && q.sym && M && M.bySym[q.sym];
  PEEK = s ? { t: 'ob-peek', sym: q.sym, face: q.face } : null;
  if (!s) { hideInspector(); obPeekSize(); return; }
  if (OBF_FEED.load && Date.now() - (OBF_FEED.at || 0) > 60000) OBF_FEED.load();   // stale: refetch, the popup redraws when it lands
  showInspector(s);
  $('#inspector').dataset.face = q.face === 'r' ? 'r' : 'l';
  obPeekSize();
}

/* ================= data model (deterministic synthetic) ================= */
const NT = 375; // 1-min steps 09:15 -> 15:30

function applyYahooModel(M) {
  for(const s of M.stocks)applyYahooStock(M,s);return M;
}
function applyYahooStock(M,s){
    const a=s.local,bars=a.bars,first=bars[0],last=bars.at(-1),origin=first.time;
    const arrays=['O','H','Lo','C','V','P','pct','vwap'];arrays.forEach(k=>s[k]=new Float64Array(NT+1));
    let i=0,pv=0,vol=0,seen=-1,vw=first.open;
    for(let t=0;t<=NT;t++){
      const time=origin+Math.min(t,Math.round((last.time-origin)/60000))*60000;
      while(i+1<bars.length&&bars[i+1].time<=time)i++;
      if(i!==seen){const b=bars[i];pv+=(b.high+b.low+b.close)/3*b.volume;vol+=b.volume;vw=vol?pv/vol:b.close;seen=i;}
      const b=bars[i];s.O[t]=b.open;s.H[t]=b.high;s.Lo[t]=b.low;s.C[t]=s.P[t]=b.close;s.V[t]=b.volume;s.pct[t]=(b.close/a.previousClose-1)*100;s.vwap[t]=vw;
    }
    s.pct=window.OrderbookUI.flowPath(bars,NT,a.flow);s.flowChange=s.pct[NT];s.pctRaw=Float64Array.from(s.pct);s.pctPlume=Float64Array.from(s.pct);s.base=a.previousClose;s.pts=a.changeValue;
    s.dayH=a.high;s.dayL=a.low;s.vwapEnd=a.vwap;s.volTot=a.volume;s.conv=a.score;s.rank=a.rank;s.ATR=a.atr;s.L=a.zone?obLevels(s.x):null;
    const span=Math.max(60000,last.time-origin+60000);s.ub=s.ubPlume=a.zone?clamp((a.zone.time-origin)/span,0,1):0;s.ubPlumeEnd=a.zone?clamp(((a.zone.confirmedTime??a.zone.time)-origin)/span,0,1):0;s.secChg=M.secMap[s.sec]?.chg||0;s.vwapHold=a.direction==='bullish'?a.price>=a.vwap:a.price<=a.vwap;
    s.oi=0;s.delta=0;s.signal=window.OrderbookUI.setupSignal(a);s.bu=s.signal.label;s.pips=[!!a.zone,!a.choppy,a.direction==='bullish'?a.price>a.vwap:a.price<a.vwap,a.relativeVolume>1,a.efficiency>.45];
    const vap=n=>{const bins=new Float64Array(n),range=a.high-a.low||1;for(const b of bars){const lo=Math.max(0,Math.floor((b.low-a.low)/range*n)),hi=Math.min(n-1,Math.floor((b.high-a.low)/range*n));for(let j=lo;j<=hi;j++)bins[j]+=b.volume/(hi-lo+1);}const max=Math.max(...bins)||1,poc=bins.indexOf(Math.max(...bins));return {bins:Float64Array.from(bins,v=>v/max),poc,lo:a.low,hi:a.high};};for(const [key,count]of [['vap18',18],['vap24',24]])Object.defineProperty(s,key,{configurable:true,get(){const value=vap(count);Object.defineProperty(s,key,{value,configurable:true});return value;}});
}

function modelSkeleton(D){
 const stocks=D.stocks.map(stock=>({...stock}));
 if(stocks.some(stock=>!stock.local))throw Error('Terminal requires analyzed OHLCV stocks');
 const lanes=window.OrderbookUI.rankPositions.order('classic-lanes',window.OrderbookUI.orderFlowLanes(stocks)),bulls=lanes.filter(s=>s.g==='bull'),bears=lanes.filter(s=>s.g!=='bull').reverse();
 lanes.forEach((s,i)=>{s.lane=i;s.side=s.g==='bull'?1:-1;s.sel=!!s.top;s.event=false;s.pick=0;});
 const M={D,stocks,lanes,bulls,bears,bySym:Object.fromEntries(stocks.map(s=>[s.s,s])),secMap:Object.fromEntries(D.sectors.map(s=>[s.sec,s])),nBull:bulls.length,nBear:bears.length,nBullAll:bulls.length,nBearAll:bears.length,eventSym:''};
 return M;
}
function finishModel(M){
 const {bulls,bears,stocks}=M;
 const picks=(list,side)=>window.OrderbookUI.rankPositions.order('classic-picks-'+side,list.filter(s=>s.local.leader).sort((a,b)=>a.local.leaderRank-b.local.leaderRank).slice(0,3),{candidates:list,limit:3,rank:s=>s.local.leaderRank||0});
 M.buyPicks=picks(bulls,1);M.sellPicks=picks(bears,-1);for(const list of [M.buyPicks,M.sellPicks])list.forEach((s,i)=>s.pick=i+1);
 const columns=(list,picks)=>{const rest=window.OrderbookUI.rankPositions.order('classic-board-'+list[0]?.side,list.filter(s=>s.sel&&!picks.includes(s)),{candidates:list.filter(s=>!picks.includes(s)),limit:Math.max(0,20-picks.length)});return {c1:picks.slice(),c2:rest.slice(0,4),c3:rest.slice(4,9),c4:rest.slice(9)};};
 M.mos={bull:columns(bulls,M.buyPicks),bear:columns(bears,M.sellPicks)};M.selected=stocks.filter(s=>s.sel);return M;
}

function buildModel(D){return finishModel(applyYahooModel(modelSkeleton(D)));}
async function buildModelCooperatively(D,current){
 const model=modelSkeleton(D);let start=performance.now();
 for(const stock of model.stocks){if(!current())return null;applyYahooStock(model,stock);if(performance.now()-start>4){await refreshYield();start=performance.now();}}
 return finishModel(model);
}
/* ================= layout(Hd): every rect & y ================= */
const CREST2_DY = 46;
function layout(Hd, M) {
  const G = { Hd, W: 1920 };
  // text-lifted screens (S.crest2) give the index grid its own crest row, so the plume starts lower
  G.crest2 = !!S.crest2; G.T0 = 104; G.T1 = Hd - 48; G.P = (G.T1 - G.T0) / Math.max(1, M.lanes.length); G.yT = G.T0 + M.nBullAll * G.P;
  G.bandTop = 20; G.bandBot = Hd - 28;
  G.anomRow = M.mos.bear.c1.some(s => s.event);
  G.bullH = Math.round((G.bandBot - G.bandTop - 28) * (G.anomRow ? 0.4761 : 0.5));
  G.yS = G.bandTop + G.bullH + 14; G.bearTop = G.bandTop + G.bullH + 28; G.bearH = G.bandBot - G.bearTop;
  G.A = { x0: 66, x1: 590 }; G.nowX = 590; G.gateX = 690; G.lensX1 = 810; G.C = { x0: 810, x1: 1340 }; G.D = { x0: 1368, x1: 1896 };
  G.reactor = { x: 1354, y: G.yS };
  G.cols = { c4: { x: 810, w: 94 }, c3: { x: 910, w: 114 }, c2: { x: 1030, w: 132 }, c1: { x: 1168, w: 172 } };
  // text-lifted screens: #1 keeps ~1.4x the #2/#3 height (not ~1.6x) so the lifted #2/#3 text keeps a full chip column
  const k1 = G.crest2 ? 0.41 : 0.4435, k1b = G.crest2 ? 0.37 : 0.403;
  const h1 = Math.round(G.bullH * k1); let rem = G.bullH - h1 - 12; const h2 = Math.round(rem * 0.512), h3 = rem - h2;
  const hA = 44, region = G.bearH - (G.anomRow ? hA + 6 : 0); const h1b = Math.round(G.bearH * (G.anomRow ? k1b : k1)); rem = region - h1b - 12; const h2b = Math.round(rem * 0.508), h3b = rem - h2b;
  G.tk = { h1, h2, h3, h1b, h2b, h3b, hA };
  G.laneY = k => G.T0 + (k + 0.5) * G.P;
  // tiles
  G.tiles = [];
  const fillCol = (list, key, y0, H, fromTop) => {
    const col = G.cols[key]; const n = list.length; if (!n) return;
    const mx = Math.max(...list.map(s => Math.abs(s.c)));
    const wts = list.map(s => 0.6 + 0.4 * Math.abs(s.c) / mx); const sum = wts.reduce((a, b) => a + b, 0);
    const avail = H - (n - 1) * 6; let hs = wts.map(w => Math.round(avail * w / sum)); hs[hs.length - 1] += avail - hs.reduce((a, b) => a + b, 0);
    // order: bull top=strongest (list is strongest first); bear: from spine down weakest first
    const ordered = fromTop ? list.map((s, i) => [s, hs[i]]) : list.map((s, i) => [s, hs[i]]).reverse();
    let y = y0; ordered.forEach(([s, h]) => { G.tiles.push({ s, key, x: col.x, y, w: col.w, h, side: s.side }); y += h + 6; });
  };
  const mb = M.mos.bull, me = M.mos.bear;
  ['c4', 'c3', 'c2'].forEach(k => { fillCol(mb[k], k, G.bandTop, G.bullH, true); fillCol(me[k], k, G.bearTop, G.bearH, false); });
  // c1 bull
  { let y = G.bandTop; const hs = [h1, h2, h3]; mb.c1.forEach((s, i) => { G.tiles.push({ s, key: 'c1', x: 1168, y, w: 172, h: hs[i], side: 1, pick: i + 1 }); y += hs[i] + 6; }); }
  // c1 bear: from spine down #3, #2, #1, anomaly
  { const picks = me.c1.filter(s => !s.event), ev = me.c1.filter(s => s.event); const order = [[picks[2], h3b, 3], [picks[1], h2b, 2], [picks[0], h1b, 1]];
    let y = G.bearTop; order.forEach(([s, h, n]) => { if (!s) return; G.tiles.push({ s, key: 'c1', x: 1168, y, w: 172, h, side: -1, pick: n }); y += h + 6; });
    ev.forEach(s => { G.tiles.push({ s, key: 'c1', x: 1168, y, w: 172, h: hA, side: -1, event: true }); y += hA + 6; }); }
  G.tileBy = {}; G.tiles.forEach(t => { G.tileBy[t.s.s] = t; t.cy = t.y + t.h / 2; });
  // tickets row-aligned with c1 tiles
  G.tickets = G.tiles.filter(t => t.key === 'c1').map(t => ({ s: t.s, x: 1368, y: t.y, w: 528, h: t.h, side: t.side, pick: t.pick, event: t.event, cy: t.cy }));
  G.ticketBy = {}; G.tickets.forEach(t => G.ticketBy[t.s.s] = t);
  // warped axis Q
  const kn = [];
  { const cv=M.lanes.map(s=>s.flowChange??s.c), pos = cv.filter(v => v > 0).sort((a, b) => b - a), neg = cv.filter(v => v <= 0).sort((a, b) => b - a);
    pos.forEach((v, i) => kn.push([v, G.T0 + (i + 0.5) * (G.yT - G.T0) / pos.length]));
    neg.forEach((v, i) => { if (i === neg.length - 1) v = Math.max(v, -4.0); kn.push([v, G.yT + (i + 0.5) * (G.T1 - G.yT) / neg.length]); }); }
  kn.push([0, G.yT]);
  // average ties
  const byV = new Map(); kn.forEach(([v, y]) => { const key = v.toFixed(4); if (!byV.has(key)) byV.set(key, [v, 0, 0]); const e = byV.get(key); e[1] += y; e[2]++; });
  let K = [...byV.values()].map(([v, ys, n]) => [v, ys / n]).sort((a, b) => b[0] - a[0]);
  // ensure monotone y
  for (let i = 1; i < K.length; i++) if (K[i][1] < K[i - 1][1]) K[i][1] = K[i - 1][1];
  G.knots = K;
  const vMax = K[0][0], vMin = K[K.length - 1][0];
  G.Q = v => {
    if (v >= vMax) return Math.max(G.T0, K[0][1] - (v - vMax) * 2);
    if (v <= vMin) return G.T1;
    let lo = 0, hi = K.length - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (K[mid][0] >= v) lo = mid; else hi = mid; }
    const [v0, y0] = K[lo], [v1, y1] = K[hi]; return y0 + (y1 - y0) * (v - v0) / (v1 - v0);
  };
  return G;
}

/* ================= stage core ================= */
const COL = {
  bull: '#19E58C', bullHi: '#7CFFC4', bullHot: '#C9FFE9', bullDeep: '#0E7A49', bullMute: '#1E9E6E',
  bear: '#FF3B5C', bearHi: '#FF9AA8', bearHot: '#FFD3DC', bearDeep: '#A3172E', bearMute: '#C23A52',
  spine: '#E8F1FF', nifty: '#F4F7FB', wall: '#2F6BFF', vwap: '#6FA3FF', neutral: '#3A4658', amber: '#FFB020', crash: '#FF6A4D', slate: '#4A5468',
  ink: '#EEF3FA', ink2: '#9AA8BD', ink3: '#5E6C82', ink4: '#3F4B5E', hair: '#1A2433'
};
const SC = { 1: '25,229,140', '-1': '255,59,92' };
const SCHI = { 1: '124,255,196', '-1': '255,154,168' };
const SCHOT = { 1: '201,255,233', '-1': '255,211,220' };
const sideCol = (side, k = '') => COL[(side > 0 ? 'bull' : 'bear') + k];
const RAMP_A = {
  1: ramp([[0, '#05100C'], [.30, '#0A2B1F'], [.55, '#0F5E40'], [.80, '#1E9E6E'], [1, '#6FE0B4']]),
  '-1': ramp([[0, '#12060A'], [.30, '#3A0D17'], [.55, '#7E1A2C'], [.80, '#C23A52'], [1, '#F08A9C']])
};
const RAMP_C = {
  1: ramp([[0, '#0B3A2D'], [.5, '#19E58C'], [1, '#C9FFE9']]),
  '-1': ramp([[0, '#3E0C17'], [.5, '#FF3B5C'], [1, '#FFD3DC']])
};
const FONT_UI = "'Inter Tight',-apple-system,'SF Pro Display','Segoe UI',Roboto,sans-serif";
const FONT_NUM = "'JetBrains Mono','SF Mono',Menlo,Consolas,monospace";
const FONT_TK = "'Barlow Condensed','Arial Narrow','Roboto Condensed',sans-serif";

let ATOMIC_THEME=false;
const S = { s: 1, dpr: 1, k: 1, Hd: 1080, tx: 1, stacked: false, reduced: false, tier3: true };
const $ = (sel, root = document) => root.querySelector(sel);
function el(tag, cls, parent, html) { const e = document.createElement(tag); if(tag==='canvas')e.__obMappedPalette=true; if (cls) e.className = cls; if (html != null) e.innerHTML = html; if (parent) parent.appendChild(e); return e; }
function css(e, o) { for (const k in o) e.style[k] = typeof o[k] === 'number' && !/opacity|zIndex/.test(k) ? o[k] + 'px' : o[k]; return e; }

/* canvas placed in stage coords; ctx draws in stage coords */
function stageCanvas(parent, x, y, w, h, cls) {
  const cv = el('canvas', 'cv' + (cls ? ' ' + cls : ''), parent);
  css(cv, { left: x, top: y, width: w, height: h });
  const k = S.k; cv.width = Math.max(1, Math.round(w * k)); cv.height = Math.max(1, Math.round(h * k));
  const ctx = cv.getContext('2d'); ctx.setTransform(k, 0, 0, k, -x * k, -y * k);
  cv._x = x; cv._y = y; cv._w = w; cv._h = h;
  return { cv, ctx };
}
/* local canvas (0,0 origin) sized in css px with a scale factor */
function localCanvas(parent, w, h, scale, cls) {
  const cv = el('canvas', cls || '', parent);
  css(cv, { width: w, height: h });
  cv.width = Math.max(1, Math.round(w * scale)); cv.height = Math.max(1, Math.round(h * scale));
  const ctx = cv.getContext('2d'); ctx.setTransform(scale, 0, 0, scale, 0, 0);
  cv._w = w; cv._h = h; cv._k = scale;
  return { cv, ctx };
}
let FILTER_OK = null;
function filterOk() {
  if (FILTER_OK !== null) return FILTER_OK;
  try { const c = document.createElement('canvas').getContext('2d'); c.filter = 'blur(2px)'; FILTER_OK = c.filter === 'blur(2px)'; } catch (e) { FILTER_OK = false; }
  return FILTER_OK;
}
/* returns a blurred copy (same pixel size) of a canvas */
function blurCopy(src, px) {
  const out = document.createElement('canvas'); out.width = src.width; out.height = src.height;
  const o = out.getContext('2d');
  if (filterOk()) { o.filter = `blur(${px}px)`; o.drawImage(src, 0, 0); o.filter = 'none'; return out; }
  const f = Math.max(1, px / 1.2); const sm = document.createElement('canvas');
  sm.width = Math.max(1, Math.round(src.width / f)); sm.height = Math.max(1, Math.round(src.height / f));
  const sc = sm.getContext('2d'); sc.imageSmoothingEnabled = true; sc.imageSmoothingQuality = 'high'; sc.drawImage(src, 0, 0, sm.width, sm.height);
  o.imageSmoothingEnabled = true; o.imageSmoothingQuality = 'high'; o.drawImage(sm, 0, 0, out.width, out.height);
  return out;
}
function fitFont(ctx, text, weight, family, size, minSize, maxW) {
  let fs = size; ctx.font = `${weight} ${fs}px ${family}`;
  while (fs > minSize && ctx.measureText(text).width > maxW) { fs -= 0.5; ctx.font = `${weight} ${fs}px ${family}`; }
  if (ctx.measureText(text).width <= maxW) return { fs, text };
  let t = text; while (t.length > 1 && ctx.measureText(t + '…').width > maxW) t = t.slice(0, -1);
  return { fs, text: t + '…' };
}
/* shrink DOM text until it fits its width */
function fitDom(e, maxW, minPx) {
  let fs = parseFloat(getComputedStyle(e).fontSize);
  let guard = 40;
  while (e.scrollWidth > maxW + 0.5 && fs > minPx && guard--) { fs -= 0.5; e.style.fontSize = fs + 'px'; }
}
function roundRect(ctx, x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2); ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function glowSprite(rgb, r) {
  const c = document.createElement('canvas'); const d = Math.ceil(r * 2 * 2); c.width = c.height = d; const x = c.getContext('2d');
  const g = x.createRadialGradient(d / 2, d / 2, 0, d / 2, d / 2, d / 2);
  g.addColorStop(0, `rgba(255,255,255,1)`); g.addColorStop(.18, `rgba(${rgb},.95)`); g.addColorStop(.45, `rgba(${rgb},.35)`); g.addColorStop(1, `rgba(${rgb},0)`);
  x.fillStyle = g; x.fillRect(0, 0, d, d); return c;
}

/* ================= warp axis: rank-quantile Q + asinh horn near zero =================
   layout() builds Q as a pure rank-quantile map; the real data has no names between −0.31 and +0.21,
   so the whole opening hour collapses onto the spine. We keep Q(knot) for every |v| beyond the horn and
   soft-max it with k·asinh(v/0.15) near zero, so ±0.1–0.3% moves fan out as a visible horn.
   Idempotent: every zone-A entry point calls it, whoever builds G. */
// The flow is a directional overview: clip a contrary excursion at zero, never mirror actual prices.
function flowY(G,s,value){return window.OrderbookUI.constrainFlowY(G.Q(value),G.yT,s.side);}
function flowX(fraction){return 66+524*window.OrderbookUI.timeProject(fraction);}
function warpQ(G) {
  if (!G || G._horn) return G;
  const Qr=G.Q; G.Qrank=Qr; G.hornK=6*G.P;
  G.Q=v=>Math.abs(v)<1e-9?G.yT:Qr(v);
  G._horn = true;
  return G;
}

/* ================= market pulse: the crest is one picture of the whole market =================
   In place of the brand, NIFTY, the index grid and the clock (user request: visual, logical, the whole strip).
   Every stock is a dot at its % move on one scale (0 at the glowing axis): bullish dots stack up from the
   line, bearish dots hang below it, and the line sits at the breadth split (more bullish names, more room above).
   Big movers streak away from zero; contenders glow; the six picks are ringed; event names are amber. The
   only words: the scale's ends, the labelled counts, and two market callouts (the leading and the lagging
   sector) whose leaders drop to that sector's average on the scale. Hover a dot to light that stock across the
   page, a callout to light its whole sector. */
let PULSE = null;
const OB_TREND = {
  dn: '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M1 3.5l3.5 3.5 2.2-2.2L11 9"/><path d="M11 5.6V9H7.6"/></svg>',
  up: '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M1 8.5l3.5-3.5 2.2 2.2L11 3"/><path d="M7.6 3H11v3.4"/></svg>'
};
const OB_TRI = {
  up: '<svg viewBox="0 0 8 8" aria-hidden="true"><path d="M4 1.2l3.2 5.4H.8z"/></svg>',
  dn: '<svg viewBox="0 0 8 8" aria-hidden="true"><path d="M4 6.8L.8 1.4h6.4z"/></svg>'
};
function obPulseModel(M, w, h, cw, top) {
  top = top || 0;                                            // phone: the caption band the dots keep clear of
  const PW = w - cw, pad = 22, nb = M.nBullAll, nr = M.nBearAll;
  const a = M.stocks.map(s => Math.abs(s.c)).sort((x, y) => x - y);
  const R = [2, 3, 4, 5, 6, 8].find(r => r >= (a[Math.floor(a.length * 0.97)] || 0)) || 8;   // 97% of names on the scale
  const ys = Math.round(top + 2 + (h - top - 4) * clamp(nb / Math.max(1, nb + nr), 0.3, 0.7));
  const x0 = pad, x1 = PW - pad, xOf = v => x0 + (clamp(v, -R, R) + R) / (2 * R) * (x1 - x0);
  // beeswarm: each dot sits as close to the line as it can on its own side; dots shrink until all of them fit
  const dots = M.stocks.map(s => ({ s, x: xOf(s.c) })).sort((p, q) => p.x - q.x);
  let rs = 1;
  const rad = s => (s.pick ? 3.3 : s.sel ? 2.9 : 1.7 + 0.75 * Math.sqrt(s.w || 1)) * rs;
  const swarm = () => {
    const L = { 1: [], '-1': [] };
    dots.forEach(d => {
      const s = d.s, r = rad(s), Ls = L[s.side]; let off = r + 1.4;
      for (let g = 0; g < 600; g++) {
        const y = ys - s.side * off; let hit = false;
        for (let i = Ls.length - 1; i >= 0; i--) { const o = Ls[i], dx = d.x - o.x; if (dx > 8) break; const dy = o.y - y, rr = o.r + r + 0.5 * rs; if (dx * dx + dy * dy < rr * rr) { hit = true; break; } }
        if (!hit) break; off += 0.4;
      }
      d.r = r; d.y = ys - s.side * off; Ls.push(d);
    });
  };
  swarm(); for (let i = 0; i < 16 && !dots.every(d => d.y - d.r >= top + 0.5 && d.y + d.r <= h - 0.5); i++) { rs *= 0.94; swarm(); }
  return { R, ys, x0, x1, xOf, dots, PW, nb, nr };
}
/* the picture at build progress f (0 → 1): dots burst out of the zero axis to their % move, counts count up */
function obPulsePaint(Z, f) {
  const { P, w, h, k } = Z, x = Z.sctx, xz = P.xOf(0), ease = t => 1 - Math.pow(1 - clamp(t, 0, 1), 3);
  x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, Z.st.width, Z.st.height); x.setTransform(k, 0, 0, k, 0, 0);
  const mean = side => { const l = P.dots.filter(d => d.s.side === side); return l.length ? l.reduce((a, d) => a + d.x, 0) / l.length : xz; };
  const glow = (cx, cy, rx, ry, rgb) => { x.save(); x.translate(cx, cy); x.scale(rx / 40, ry / 40); const g = x.createRadialGradient(0, 0, 0, 0, 0, 40); g.addColorStop(0, `rgba(${rgb},.10)`); g.addColorStop(1, `rgba(${rgb},0)`); x.fillStyle = g; x.fillRect(-40, -40, 80, 80); x.restore(); };
  glow(mean(1), P.ys * 0.55, 190, P.ys * 0.9, SC[1]); glow(mean(-1), P.ys + (h - P.ys) * 0.45, 190, (h - P.ys) * 0.9, SC[-1]);
  // the line (breadth split) with a tick per step of the scale, and the zero axis
  x.fillStyle = 'rgba(232,241,255,.34)'; x.fillRect(P.x0, P.ys - 0.5, P.x1 - P.x0, 1);
  const stp = P.R > 4 ? 2 : 1;
  for (let v = -P.R; v <= P.R; v += stp) if (v) { x.fillStyle = 'rgba(154,168,189,.5)'; x.fillRect(Math.round(P.xOf(v)), P.ys - 2.5, 1, 5); }
  const zg = x.createLinearGradient(0, 0, 0, h); zg.addColorStop(0, 'rgba(232,241,255,0)'); zg.addColorStop(.5, 'rgba(232,241,255,.85)'); zg.addColorStop(1, 'rgba(232,241,255,0)');
  x.fillStyle = zg; x.fillRect(xz - 0.6, 0, 1.2, h);
  const la = clamp((f - 0.3) / 0.5, 0, 1);
  x.globalAlpha = la; x.font = `500 ${8.5 * Z.tx}px ${FONT_NUM}`; x.fillStyle = COL.ink3; x.textBaseline = 'middle';
  x.textAlign = 'right'; x.fillText(MINUS + P.R + '%', P.x0 - 3, P.ys); x.textAlign = 'left'; x.fillText('+' + P.R + '%', P.x1 + 3, P.ys);
  x.globalAlpha = 1;
  // callout leaders (behind the dots): from each callout's icon down to its sector's average on the scale
  if (la > 0) (Z.anchors || []).forEach(a => {
    x.save(); x.globalAlpha = la * 0.9; x.setLineDash([1.5, 2.5]); x.strokeStyle = `rgba(${SC[a.side]},.6)`; x.lineWidth = 1;
    const ix = Math.round(a.ix) + 0.5, ax = Math.round(a.ax) + 0.5, y0 = a.y0 != null ? a.y0 : 15, yj = a.yj != null ? a.yj : 18;
    x.beginPath(); x.moveTo(ix, y0); if (Math.abs(ix - ax) > 1) { x.lineTo(ix, yj); x.lineTo(ax, yj); } x.lineTo(ax, P.ys - 3); x.stroke(); x.restore();
  });
  // dots (and the big movers' streaks), herd first, contenders over them, picks on top
  const at = d => xz + (d.x - xz) * ease(f * 1.25 - 0.25 * Math.min(1, Math.abs(d.s.c) / P.R));
  P.dots.forEach(d => {
    const s = d.s; if (Math.abs(s.c) < 1 || s.event) return;
    const cx = at(d), L = Math.min(46, 0.4 * Math.abs(cx - xz)); if (L < 1) return;
    const dir = Math.sign(s.c), xa = cx - dir * L, rgb = s.sel ? SCHI[s.side] : SC[s.side], g = x.createLinearGradient(xa, 0, cx, 0);
    g.addColorStop(0, `rgba(${rgb},0)`); g.addColorStop(1, `rgba(${rgb},${s.sel ? .55 : .3})`); x.fillStyle = g; x.fillRect(Math.min(xa, cx), d.y - d.r * 0.55, L, d.r * 1.1);
  });
  const dot = d => {
    const s = d.s, sd = s.side, cx = at(d);
    if (s.event) { x.fillStyle = 'rgba(255,176,32,.95)'; x.beginPath(); x.arc(cx, d.y, d.r, 0, 7); x.fill(); return; }
    x.save();
    if (s.pick) { x.shadowColor = `rgba(${SC[sd]},1)`; x.shadowBlur = 8 * k; x.fillStyle = '#fff'; }
    else if (s.sel) { x.shadowColor = `rgba(${SC[sd]},.9)`; x.shadowBlur = 5 * k; x.fillStyle = `rgb(${SCHI[sd]})`; }
    else { x.shadowColor = `rgba(${SC[sd]},.5)`; x.shadowBlur = 3 * k; x.fillStyle = `rgba(${SC[sd]},${0.42 + 0.3 * Math.min(1, Math.abs(s.c) / P.R)})`; }
    x.beginPath(); x.arc(cx, d.y, d.r, 0, 7); x.fill(); x.restore();
    if (s.pick) { x.strokeStyle = `rgba(${SCHI[sd]},.9)`; x.lineWidth = 1; x.beginPath(); x.arc(cx, d.y, d.r + 2.2, 0, 7); x.stroke(); }
  };
  P.dots.forEach(d => { if (!d.s.sel) dot(d); }); P.dots.forEach(d => { if (d.s.sel && !d.s.pick) dot(d); }); P.dots.forEach(d => { if (d.s.pick) dot(d); });
  // each callout's sector average: a small diamond on the line
  if (la > 0) (Z.anchors || []).forEach(a => {
    x.save(); x.globalAlpha = la; x.fillStyle = `rgb(${SCHI[a.side]})`; x.strokeStyle = 'rgba(255,255,255,.9)'; x.lineWidth = 1;
    x.beginPath(); x.moveTo(a.ax, P.ys - 3.4); x.lineTo(a.ax + 3.4, P.ys); x.lineTo(a.ax, P.ys + 3.4); x.lineTo(a.ax - 3.4, P.ys); x.closePath(); x.fill(); x.stroke(); x.restore();
  });
  (Z.tags || []).forEach(t => { t.style.opacity = clamp((f - 0.65) / 0.35, 0, 1).toFixed(3); });
  // the counts count up with the build
  const n = v => String(Math.round(v * clamp(f * 1.6, 0, 1)));
  if (Z.cb) { Z.cb.textContent = n(P.nb); Z.cr.textContent = n(P.nr); }
  Z.f = f;
}
function obPulse(box, M, w, h, k, stacked, tx) {
  box.innerHTML = '';
  if (stacked) return obPulseStack(box, M, w, h, k, tx);
  const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  // the counts, labelled and top-aligned with the callouts; their width sets where the plot ends
  const cnt = el('div', 'pcount', box, `<div class="pc b"><span class="k">${OB_TRI.up}BULLISH</span><b>${M.nBullAll}</b></div><div class="pc r"><span class="k">${OB_TRI.dn}BEARISH</span><b>${M.nBearAll}</b></div>`);
  const P = obPulseModel(M, w, h, Math.ceil(cnt.offsetWidth) + 12), { cv, ctx } = localCanvas(box, w, h, k, 'pcv');
  box.insertBefore(cv, box.firstChild);                                                // the picture under the words
  const st = document.createElement('canvas'); st.width = cv.width; st.height = cv.height;
  const Z = PULSE = { box, cv, ctx, st, sctx: st.getContext('2d'), P, w, h, k, stacked, tx: tx || 1, mark: null, t0: 0, cb: cnt.querySelector('.b b'), cr: cnt.querySelector('.r b') };
  css(el('i', 'pz', box), { left: P.xOf(0), top: P.ys });                              // zero: where every stock started the day
  // market callouts: the lagging sector over the falling side, the leading sector over the rising side; each icon
  // faces the zero axis and its leader drops to that sector's average on the scale
  const secs = (M.D.sectors || []).filter(x => x.n > 0).slice().sort((a, b) => b.chg - a.chg);
  const tag = (x, lead) => {
    const up = x.chg >= 0, ic = up ? OB_TREND.up : OB_TREND.dn, words = `<span class="k">${lead ? 'LEADING' : 'LAGGING'} SECTOR</span><b>${esc(x.sec)}</b><span class="v">${pctStr(x.chg)}</span>`;
    const t = el('div', 'ptag ' + (up ? 'up' : 'dn'), box, lead ? ic + words : words + ic); t.dataset.sec = x.sec;
    return { t, x, ax: P.xOf(x.chg), side: up ? 1 : -1 };
  };
  let H = secs.length ? tag(secs[0], true) : null, L = secs.length > 1 ? tag(secs[secs.length - 1], false) : null;
  const xz = P.xOf(0);
  const place = () => {
    let bad = false;
    if (L) { const wd = L.t.offsetWidth; let left = Math.min(L.ax + 6 - wd, xz - 10 - wd); if (left < 0) { left = 0; bad = true; } css(L.t, { left, top: 1 }); L.ix = left + wd - 6; }
    if (H) { const wd = H.t.offsetWidth; let left = Math.max(H.ax - 6, xz + 10); if (left + wd > P.PW) { left = Math.max(0, P.PW - wd); bad = true; } css(H.t, { left, top: 1 }); H.ix = left + 6; }
    return bad || !!(L && H && L.t.offsetLeft + L.t.offsetWidth + 8 > H.t.offsetLeft);
  };
  if (place()) { box.classList.add('tight'); if (place() && L) { L.t.remove(); L = null; place(); } }
  Z.tags = [H, L].filter(Boolean).map(o => o.t); Z.anchors = [H, L].filter(Boolean).map(o => ({ ix: o.ix, ax: o.ax, side: o.side }));
  box.setAttribute('role', 'img');
  box.setAttribute('aria-label', `${M.stocks.length} stocks by % move: ${P.nb} bullish above the line, ${P.nr} bearish below` +
    (H ? `; leading sector ${H.x.sec} ${pctStr(H.x.chg)}` : '') + (L ? `; lagging sector ${L.x.sec} ${pctStr(L.x.chg)}` : ''));
  obPulsePaint(Z, 1);
  requestAnimationFrame(t => obPulseFrame(Z, t));
}
/* phone: the same picture in the stacked page. Both sector callouts always stay (user request: never dropped): on one
   caption row, pushed apart inside the plot when they meet; else each on its own row and the crest grows by a row.
   The dots keep below the caption band, so a callout never covers a stock. */
function obPulseStack(box, M, w, h, k, tx) {
  const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const cnt = el('div', 'pcount', box, `<div class="pc b"><span class="k">${OB_TRI.up}BULLISH</span><b>${M.nBullAll}</b></div><div class="pc r"><span class="k">${OB_TRI.dn}BEARISH</span><b>${M.nBearAll}</b></div>`);
  const cw = Math.ceil(cnt.offsetWidth) + 12;
  let P = obPulseModel(M, w, h, cw);
  const secs = (M.D.sectors || []).filter(x => x.n > 0).slice().sort((a, b) => b.chg - a.chg);
  const tag = (x, lead) => {
    const up = x.chg >= 0, ic = up ? OB_TREND.up : OB_TREND.dn, words = `<span class="k">${lead ? 'LEADING' : 'LAGGING'} SECTOR</span><b>${esc(x.sec)}</b><span class="v">${pctStr(x.chg)}</span>`;
    const t = el('div', 'ptag ' + (up ? 'up' : 'dn'), box, lead ? ic + words : words + ic); t.dataset.sec = x.sec;
    return { t, x, ax: P.xOf(x.chg), side: up ? 1 : -1, lead };
  };
  const H = secs.length ? tag(secs[0], true) : null, L = secs.length > 1 ? tag(secs[secs.length - 1], false) : null;
  const tags = [H, L].filter(Boolean), xz = P.xOf(0), PW = P.PW, RH = 17;
  const put = (o, left, row) => { o.w = o.t.offsetWidth; o.left = clamp(left, 0, Math.max(0, PW - o.w)); o.row = row; css(o.t, { left: o.left, top: 1 + row * RH }); o.ix = o.lead ? o.left + 6 : o.left + o.w - 6; };
  const nat = o => o.lead ? Math.max(o.ax - 6, xz + 10) : Math.min(o.ax + 6 - o.t.offsetWidth, xz - 10 - o.t.offsetWidth);
  const oneRow = () => {
    tags.forEach(o => put(o, nat(o), 0));
    if (!(H && L) || L.left + L.w + 8 <= H.left) return true;
    if (L.w + 8 + H.w > PW) return false;
    const hl = Math.min(PW - H.w, Math.max(H.left, L.left + L.w + 8)); put(H, hl, 0); put(L, Math.min(L.left, H.left - 8 - L.w), 0);
    return L.left + L.w + 8 <= H.left + 0.5;
  };
  const twoRows = () => {
    // the upper callout's leader runs down through the lower row: keep it clear of the lower callout
    const clear = (up, dn) => !(up.ix > dn.left - 4 && up.ix < dn.left + dn.w + 4);
    for (const [up, dn] of [[H, L], [L, H]]) { put(up, nat(up), 0); put(dn, nat(dn), 1); if (clear(up, dn)) return; }
    put(H, nat(H), 0); put(L, nat(L), 1);
    const a = H.ix - 8 - L.w, b = H.ix + 8; put(L, a >= 0 ? a : b, 1);
  };
  // one caption row (full words, then the compact form the desktop uses), else two rows (full words, then compact)
  let rows = 1;
  if (!oneRow()) { box.classList.add('tight'); if (!oneRow()) { box.classList.remove('tight'); rows = 2; twoRows(); if (tags.some(o => o.w > PW)) { box.classList.add('tight'); twoRows(); } } }
  const capH = rows * RH + 2;
  if (rows === 2) h += RH;
  box.style.height = h + 'px';
  P = obPulseModel(M, w, h, cw, capH + 3);
  const { cv, ctx } = localCanvas(box, w, h, k, 'pcv');
  box.insertBefore(cv, box.firstChild);
  const st = document.createElement('canvas'); st.width = cv.width; st.height = cv.height;
  const Z = PULSE = { box, cv, ctx, st, sctx: st.getContext('2d'), P, w, h, k, stacked: true, tx: tx || 1, mark: null, t0: 0, rows, cb: cnt.querySelector('.b b'), cr: cnt.querySelector('.r b') };
  css(el('i', 'pz', box), { left: P.xOf(0), top: P.ys });
  Z.tags = tags.map(o => o.t); Z.anchors = tags.map(o => ({ ix: o.ix, ax: o.ax, side: o.side, y0: o.row * RH + 15, yj: capH }));
  box.setAttribute('role', 'img');
  box.setAttribute('aria-label', `${M.stocks.length} stocks by % move: ${P.nb} bullish above the line, ${P.nr} bearish below` +
    (H ? `; leading sector ${H.x.sec} ${pctStr(H.x.chg)}` : '') + (L ? `; lagging sector ${L.x.sec} ${pctStr(L.x.chg)}` : ''));
  obPulsePaint(Z, 1);
  requestAnimationFrame(t => obPulseFrame(Z, t));
  return Z;
}
/* the live layer: the picks' rings breathe, a light runs the line, the brushed stock is ringed */
function obPulseFrame(Z, now) {
  if (PULSE !== Z || !Z.cv.isConnected) return;
  if (Z.off) { Z.halt = true; return; }                                            // phone: off screen, paused (obPulseWake)
  requestAnimationFrame(t => obPulseFrame(Z, t));
  if (Z.stacked && Z.last && now - Z.last < 30) return; Z.last = now;               // phones: ~30 fps is plenty
  const { ctx, P, k } = Z, T = now / 1000, xz = P.xOf(0);
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, Z.cv.width, Z.cv.height); ctx.drawImage(Z.st, 0, 0);
  ctx.setTransform(k, 0, 0, k, 0, 0);
  if (Z.f >= 1) {
    P.dots.forEach((d, i) => {
      if (!d.s.pick) return; const q = (T / 2.6 + i * 0.37) % 1;
      ctx.strokeStyle = `rgba(${SCHI[d.s.side]},${(0.7 * (1 - q)).toFixed(3)})`; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(d.x, d.y, d.r + 2 + 9 * q, 0, 7); ctx.stroke();
    });
    const q = (T / 6.5) % 1;
    if (q < 0.7) { const px = P.x0 + (P.x1 - P.x0) * q / 0.7, g = ctx.createLinearGradient(px - 50, 0, px, 0); g.addColorStop(0, 'rgba(232,241,255,0)'); g.addColorStop(1, `rgba(232,241,255,${(0.9 * Math.sin(Math.PI * q / 0.7)).toFixed(3)})`); ctx.fillStyle = g; ctx.fillRect(px - 50, P.ys - 1, 50, 2); }
  }
  if (Z.mark) P.dots.forEach(d => {
    if (!Z.mark.has(d.s.s)) return;
    ctx.save(); ctx.shadowColor = `rgba(${SC[d.s.side]},1)`; ctx.shadowBlur = 8 * k; ctx.strokeStyle = 'rgba(255,255,255,.95)'; ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.arc(d.x, d.y, d.r + 2.4, 0, 7); ctx.stroke(); ctx.restore();
  });
}
function obPulseWake(Z) { if (Z && Z.halt && !Z.off && PULSE === Z) { Z.halt = false; requestAnimationFrame(t => obPulseFrame(Z, t)); } }
/* build show: f = 0 → 1 with the plume replay (the phone's section intro too) */
function obPulseDraw(f) {
  const Z = PULSE; if (!Z) return;
  obPulsePaint(Z, f);
}
/* hover: the dot nearest the pointer is the stock to brush */
function obPulseHit(box, e) {
  const Z = PULSE; if (!Z || Z.box !== box) return null;
  const tg = e.target && e.target.closest && e.target.closest('.ptag'); if (tg && tg.dataset.sec) return { kind: 'sector', sec: tg.dataset.sec };
  const r = box.getBoundingClientRect(), sc = r.width / Z.w, mx = (e.clientX - r.left) / sc, my = (e.clientY - r.top) / sc;
  let best = null, bd = Z.stacked ? 18 : 9;                                         // a finger needs a wider reach
  Z.P.dots.forEach(d => { const dd = Math.hypot(d.x - mx, d.y - my) - d.r; if (dd < bd) { bd = dd; best = d.s; } });
  return best ? { kind: 'stock', sym: best.s } : null;
}
/* whatever the page is brushing is ringed here: a stock's dot, or every dot of a sector */
function obPulseMark(h) {
  const Z = PULSE; if (!Z) return;
  Z.mark = !h ? null : h.kind === 'stock' ? new Set([h.sym]) : h.kind === 'sector' ? new Set(M.stocks.filter(s => s.sec === h.sec).map(s => s.s)) : null;
}

/* ================= crest ================= */
function buildCrest(M, G, root) {
  warpQ(G);
  root.innerHTML = '';
  // the whole crest is one picture of the market: every stock at its % move (no brand, no clock)
  const pz = el('div', 'blk pulse fade0', root);
  css(pz, { left: 24, top: 12, width: 672, height: 82 });
  obPulse(pz, M, 672, 82, S.k, false, S.crest2 ? Math.min(S.tx, 1.3) : Math.min(S.tx, 1.08));
}
/* shrink the grid / clock (via --gs / --cs) until each sits inside its slot; robust to any --tx/--txc */
function fitCrest(g, c) {
  if (!g || !c) return;
  const GX0 = g.offsetLeft, CX = c.offsetLeft, CR = 630, GR = S.crest2 ? 570 : CX - 8;
  let gs = 1; g.style.setProperty('--gs', gs);
  for (let i = 0; i < 30 && GX0 + g.offsetWidth > GR && gs > 0.74; i++) { gs -= 0.02; g.style.setProperty('--gs', gs.toFixed(2)); }
  let cs = 1; c.style.setProperty('--cs', cs);
  for (let i = 0; i < 30 && CX + c.offsetWidth > CR && cs > 0.74; i++) { cs -= 0.02; c.style.setProperty('--cs', cs.toFixed(2)); }
}

/* ================= axis + thermometer ================= */
function drawAxis(M, G, wrap) {
  warpQ(G);
  const { cv, ctx } = stageCanvas(wrap, 0, G.T0 - 12, 66, G.T1 - G.T0 + 24, 'dimmable');
  cv.id = 'cvAxis';
  // thermometer
  const x = 24, w = 6;
  ctx.save(); roundRect(ctx, x, G.T0, w, G.T1 - G.T0, 3); ctx.clip();
  ctx.fillStyle = 'rgba(25,229,140,.55)'; ctx.fillRect(x, G.T0, w, G.yT - G.T0);
  ctx.fillStyle = 'rgba(255,59,92,.55)'; ctx.fillRect(x, G.yT, w, G.T1 - G.yT);
  ctx.fillStyle = 'rgba(124,255,196,.8)'; ctx.fillRect(x + w - 1, G.T0, 1, G.yT - G.T0);
  ctx.fillStyle = 'rgba(255,154,168,.8)'; ctx.fillRect(x + w - 1, G.yT, 1, G.T1 - G.yT);
  ctx.restore();
  ctx.fillStyle = '#fff'; ctx.fillRect(x - 2, G.yT - 1.5, w + 4, 3);
  if (S.noText) return cv;
  // labels — honest: each sits at Q(value) (the horn included), collision-dodged, leader back to its true y
  const vals = [5, 3, 2, 1, 0.5, 0.2, 0, -0.2, -0.5, -0.75, -1, -1.25, -1.5, -2, -3];
  const items = vals.map(v => ({ v, y: G.Q(v), t: v === 0 ? '0' : (v > 0 ? '+' : MINUS) + String(Math.abs(v)) }));
  let fs = 9 * S.tx; ctx.font = `500 ${fs}px ${FONT_NUM}`;
  while (fs > 8 && ctx.measureText(MINUS + '1.25').width > 27) { fs -= 0.25; ctx.font = `500 ${fs}px ${FONT_NUM}`; }
  const gap = Math.max(11, fs + 1.5);
  for (let it = 0; it < 40; it++) { for (let i = 1; i < items.length; i++) { const d = items[i].y - items[i - 1].y; if (d < gap) { const p = (gap - d) / 2; items[i - 1].y -= p; items[i].y += p; } } }
  items.forEach(i => { i.y = clamp(i.y, G.T0 - 4, G.T1 + 4); });
  ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
  items.forEach(i => {
    const minor = Math.abs(i.v) === 0.2;
    ctx.fillStyle = i.v === 0 ? '#C9D4E5' : minor ? 'rgba(94,108,130,.8)' : COL.ink3; ctx.fillText(i.t, 58, i.y);
    ctx.strokeStyle = 'rgba(94,108,130,.6)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(60, i.y); ctx.lineTo(62, i.y); ctx.lineTo(66, G.Q(i.v)); ctx.stroke();
  });
  return cv;
}

/* ================= plume ================= */
function drawPlume(M,G,wrap){const phases=plumePhases(M,G,wrap);let step;do{step=phases.next();}while(!step.done);return step.value;}
async function drawPlumeProgressive(M,G,wrap,isCurrent=()=>true){
 const phases=plumePhases(M,G,wrap);let start=performance.now(),step;
 do{if(!isCurrent()){phases.return();return null;}step=phases.next();if(!step.done&&performance.now()-start>6){await new Promise(resolve=>setTimeout(resolve,0));start=performance.now();}}while(!step.done);
 return step.value;
}
function* plumePhases(M, G, wrap) {
  const pixelScale=S.k;
  warpQ(G);
  const X0 = 60, Y0 = G.T0 - 10, W = 540, H = G.T1 - G.T0 + 40;
  const { cv, ctx } = stageCanvas(wrap, X0, Y0, W, H, 'dimmable clip');
  cv.id = 'cvPlume';
  const NC = 125, NR = M.lanes.length, cw = 524 / NC, P = G.P, T0 = G.T0, yT = G.yT;
  const xOfT=t=>flowX(t/NT);
  const xOfC=c=>flowX((c+1)/NC);
  // accumulate
  const I = []; for (let c = 0; c < NC; c++) I.push(new Float32Array(NR));
  const crowd = new Float32Array(NC);               // how many names still sit inside the horn
  const hornR = G.hornK * Math.asinh(0.45 / 0.15);  // horn half-height in px
  const prevRow = new Float32Array(M.lanes.length).fill(-1);
  for (const [si,s] of M.lanes.entries()) {
    for (let c = 0; c < NC; c++) {
      const pct = s.pctPlume[3 * c + 3]; const yy = G.Q(pct); const r = (yy - T0) / P - 0.5;
      if (Math.abs(yy - yT) < hornR) crowd[c]++;
      const w = 0.3 + 0.7 * Math.min(1, Math.abs(pct) / 1.6);
      const r0 = Math.floor(r), f = r - r0;
      if (r0 >= 0 && r0 < NR) I[c][r0] += w * (1 - f);
      if (r0 + 1 >= 0 && r0 + 1 < NR) I[c][r0 + 1] += w * f;
      const pr = prevRow[si];
      if (pr >= 0) { const a = Math.min(pr, r), b = Math.max(pr, r); for (let k = Math.ceil(a) + 1; k < Math.floor(b); k++) if (k >= 0 && k < NR) I[c][k] += 0.12; }
      prevRow[si] = r;
    }
    yield;
  }
  for (let c = 1; c < NC; c++) {for (let k = 0; k < NR; k++) I[c][k] = Math.max(I[c][k], 0.88 * I[c - 1][k]);if(c%16===0)yield;}
  // heat to offscreen
  const heat = document.createElement('canvas'); heat.__obMappedPalette=true; heat.width = cv.width; heat.height = cv.height;
  const h = heat.getContext('2d'); h.setTransform(pixelScale, 0, 0, pixelScale, -X0 * pixelScale, -Y0 * pixelScale);
  // horn envelope (volumetric under-glow): per-column 6th/94th percentile of Q(pct), smoothed.
  {
    const up = [], dn = [];
    for (let c = 0; c < NC; c++) {
      const ys = M.lanes.map(s => flowY(G,s,s.pctPlume[3 * c + 3])).sort((a, b) => a - b);
      up.push(Math.min(yT - 1, ys[Math.floor(ys.length * 0.08)])); dn.push(Math.max(yT + 1, ys[Math.floor(ys.length * 0.90)]));
    }
    const sm = a => a.map((v, i) => { let t = 0, n = 0; for (let j = -4; j <= 4; j++) { const k = i + j; if (k >= 0 && k < a.length) { t += a[k]; n++; } } return t / n; });
    const U = sm(up), Dn = sm(dn);
    // lobes fade out as the horn dissolves into the day's plume (~11:45)
    const lobe = (arr, side) => {
      const rgb = side > 0 ? '38,190,128' : '214,64,92';
      const g = h.createLinearGradient(66, 0, 66 + 524, 0);
      g.addColorStop(0, `rgba(${rgb},.30)`); g.addColorStop(0.14, `rgba(${rgb},.18)`); g.addColorStop(0.34, `rgba(${rgb},.06)`); g.addColorStop(0.55, `rgba(${rgb},0)`);
      h.fillStyle = g; h.beginPath(); h.moveTo(66, yT);
      for (let c = 0; c < NC; c++) h.lineTo(xOfC(c), arr[c]);
      h.lineTo(66 + 524, yT); h.closePath(); h.fill();
      // luminous rim: the horn's silhouette, brightest at the mouth
      const ge = h.createLinearGradient(66, 0, 66 + 524, 0);
      ge.addColorStop(0, `rgba(${rgb},.55)`); ge.addColorStop(0.18, `rgba(${rgb},.32)`); ge.addColorStop(0.4, `rgba(${rgb},0)`);
      h.strokeStyle = ge; h.lineWidth = 1; h.beginPath(); h.moveTo(66, yT);
      for (let c = 0; c < NC; c++) h.lineTo(xOfC(c), arr[c]);
      h.stroke();
    };
    h.save(); h.globalCompositeOperation = 'lighter'; lobe(U, 1); lobe(Dn, -1);
    // white-hot core that narrows from the beacon
    const gc = h.createLinearGradient(66, 0, 300, 0); gc.addColorStop(0, 'rgba(232,241,255,.30)'); gc.addColorStop(1, 'rgba(232,241,255,0)');
    h.fillStyle = gc; h.beginPath(); h.moveTo(66, yT - 2); h.quadraticCurveTo(160, yT - 1.2, 300, yT - .4); h.lineTo(300, yT + .4); h.quadraticCurveTo(160, yT + 1.2, 66, yT + 2); h.closePath(); h.fill();
    h.restore();
    M.hornEnv = { up: U, dn: Dn };
  }
  const neutral = hexRgb(COL.neutral);
  const cellH = Math.max(1.2, P - 1.4);
  for (let c = 0; c < NC; c++) {
    const u = c / (NC - 1);
    const ta = 0.30 + 0.70 * Math.pow(u, 1.3);
    // crowd-aware tone map: when most of the market is packed into the horn the cells stay faint heat, not a blob
    const tau = 0.9 * Math.max(1, Math.pow(crowd[c] / 26, 0.85));
    for (let k = 0; k < NR; k++) {
      const v = 1 - Math.exp(-I[c][k] / tau); if (v < 0.03) continue;
      const side = k < M.nBullAll ? 1 : -1; let col = RAMP_A[side](v);
      if (Math.abs(k + 0.5 - M.nBullAll) <= 1.5) col = mixRgb(col, neutral, 0.6);
      h.fillStyle = rgbStr(col, ta * (0.12 + 0.88 * v * v) * 0.84);
      h.fillRect(flowX(c/NC),T0+k*P+(P-cellH)/2,Math.max(.6,flowX((c+1)/NC)-flowX(c/NC)-1),cellH);
    }
    yield;
  }
  h.save();h.globalCompositeOperation='destination-in';h.fillStyle='#fff';h.beginPath();h.moveTo(66,yT);
  for(let c=0;c<NC;c++){const ys=M.lanes.map(s=>flowY(G,s,s.pctPlume[3*c+3]));h.lineTo(xOfC(c),Math.min(...ys)-P*.5);}
  for(let c=NC-1;c>=0;c--){const ys=M.lanes.map(s=>flowY(G,s,s.pctPlume[3*c+3]));h.lineTo(xOfC(c),Math.max(...ys)+P*.5);}
  h.lineTo(66,yT);h.closePath();h.fill();h.restore();
  ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(heat, 0, 0);
  yield;
  const glow = blurCopy(heat, 6 * pixelScale);
  ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = 0.35; ctx.drawImage(glow, 0, 0);
  ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
  // rack focus (blur left part)
  yield;
  const rf = blurCopy(heat, 2 * pixelScale); const rc = rf.getContext('2d');
  rc.globalCompositeOperation = 'destination-in';
  const gx0 = (66 - X0) * pixelScale, gx1 = (260 - X0) * pixelScale; const gr = rc.createLinearGradient(gx0, 0, gx1, 0); gr.addColorStop(0, 'rgba(0,0,0,1)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
  rc.fillStyle = gr; rc.fillRect(0, 0, rf.width, rf.height);
  ctx.globalAlpha = 0.9; ctx.drawImage(rf, 0, 0); ctx.globalAlpha = 1;
  ctx.restore();

  // SMC origin boxes (+ extension bands to NOW)
  yield;
  M.selected.forEach(s => {
    if (s.event) return; const side = s.side; const pk = !!s.pick;
    const cb = Math.floor((s.ubPlume || s.ub) * NC);
    let lo = 1e9, hi = -1e9; for (let t = 3 * (cb - 2); t <= 3 * cb; t++) { const y = flowY(G,s,s.pctPlume[Math.max(0, t)]); lo = Math.min(lo, y); hi = Math.max(hi, y); }
    if (hi - lo < 5) { const m = (hi + lo) / 2; lo = m - 2.5; hi = m + 2.5; }
    if (hi - lo > 12) { const m = side > 0 ? hi - 6 : lo + 6; lo = m - 6; hi = m + 6; } // a zone, never a pillar
    const x0=flowX((cb-2)/NC),x1=flowX(cb/NC); const rgb = SC[side];
    ctx.fillStyle = `rgba(${rgb},${pk ? .08 : .04})`; ctx.fillRect(x1, lo, 590 - x1, hi - lo);
    ctx.setLineDash([3, 3]); ctx.strokeStyle = `rgba(${rgb},${pk ? .45 : .25})`; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x1, Math.round(lo) + .5); ctx.lineTo(590, Math.round(lo) + .5); ctx.moveTo(x1, Math.round(hi) - .5); ctx.lineTo(590, Math.round(hi) - .5); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = `rgba(${rgb},.14)`; ctx.fillRect(x0, lo, x1 - x0, hi - lo);
    ctx.strokeStyle = `rgba(${rgb},.45)`; ctx.strokeRect(Math.round(x0) + .5, Math.round(lo) + .5, Math.round(x1 - x0) - 1, Math.max(1, Math.round(hi - lo) - 1));
  });
  // selected threads
  ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.lineWidth = 1; ctx.lineJoin = 'round';
  M.selected.forEach(s => {
    if (s.event) return; const rgb = SC[s.side]; const cb = Math.floor((s.ubPlume || s.ub) * NC);
    const pts = threadPts(s, 0, G);
    // alpha rises through the breakout leg (dim while it falls/rises through the crowd, bright once it has left it),
    // drawn as runs of quantised alpha so joints never double up under 'lighter'
    const aPre = .13, aPost = s.pick ? .62 : .36, ce = Math.max(cb + 2, Math.floor((s.ubPlumeEnd || s.ub + .02) * NC));
    const aAt = i => i <= cb + 1 ? aPre : aPre + (aPost - aPre) * Math.pow(smoothstep(cb + 1, ce + 1, i), 1.6);
    let i0 = 0;
    while (i0 < pts.length - 1) {
      const q = Math.round(aAt(i0 + 1) / 0.02) * 0.02; let i1 = i0 + 1;
      while (i1 < pts.length - 1 && Math.round(aAt(i1 + 1) / 0.02) * 0.02 === q) i1++;
      ctx.strokeStyle = `rgba(${rgb},${q.toFixed(2)})`; ctx.beginPath(); ctx.moveTo(...pts[i0]); for (let i = i0 + 1; i <= i1; i++) ctx.lineTo(...pts[i]); ctx.stroke();
      i0 = i1;
    }
  });
  ctx.restore();
  // POLICYBZR crash
  const pb = M.lanes[M.lanes.length - 1];
  if (pb && pb.event) {
    const xs = xOfT(126), y0 = G.Q(-1.1), y1 = G.T1 + 8;
    ctx.save(); const gg = ctx.createLinearGradient(0, y0, 0, y1); gg.addColorStop(0, COL.amber); gg.addColorStop(.5, COL.crash); gg.addColorStop(1, COL.bear);
    ctx.shadowColor = 'rgba(255,106,77,.9)'; ctx.shadowBlur = 10 * pixelScale; ctx.fillStyle = gg; ctx.fillRect(xs - 1, y0, 2, y1 - y0);
    ctx.fillRect(xs - 1, G.T1 + 3, 590 - xs, 2);
    ctx.restore();
    ctx.fillStyle = 'rgba(255,176,32,.9)'; ctx.font = `700 ${8.5 * S.tx}px ${FONT_NUM}`; ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
    if (S.tier3 && !S.noText) ctx.fillText('⊘ ' + MINUS + Math.abs(pb.c).toFixed(2), xs + 5, G.T1 + 1);
  }
  if (!S.noText) {
  // time axis
  ctx.font = `500 ${9 * S.tx}px ${FONT_NUM}`; ctx.textBaseline = 'alphabetic';
  const labs = obAxisLabels();
  labs.forEach(([t, s], i) => {
    if (!S.tier3 && i % 2 === 1) return;
    const x = xOfT(t); ctx.textAlign = i === 0 ? 'left' : 'center'; ctx.fillStyle = COL.ink3; ctx.fillText(s, x, G.T1 + 22);
    ctx.fillStyle = 'rgba(94,108,130,.5)'; ctx.fillRect(x, G.T1 + 10, 1, 3);
  });
  ctx.textAlign = 'right'; ctx.fillStyle = '#fff'; ctx.fillText(obEndLabel(), 588, G.T1 + 22);
  }
  return cv;
}

/* ================= liquidity walls ================= */
function drawWalls(M, G, wrap) {
  warpQ(G);
  const X0 = 60, Y0 = G.T0 - 10, W = 540, H = G.T1 - G.T0 + 40;
  const { cv, ctx } = stageCanvas(wrap, X0, Y0, W, H, 'dimmable');
  cv.id = 'cvWalls';
  const lv = [2, 1, 0.5, -0.5, -0.75, -1, -1.25, -1.5, -2];
  const cnt = lv.map(v => M.stocks.filter(s => Math.abs((s.flowChange??s.c)-v)<=0.1).length); const cmax = Math.max(...cnt, 1), cmin = Math.min(...cnt);
  const herd = M.stocks.filter(s => !s.sel);
  const med = []; for (let c = 0; c < 125; c++) { const a = herd.map(s => s.pctPlume[3 * c + 3]).sort((x, y) => x - y); med.push(a[a.length >> 1]); }
  const cw = 524 / 125; M.walls = [];
  lv.forEach((v, i) => {
    const r = rng('wall', String(v)); const c0 = 5 + Math.floor(r() * 30);
    const f = (cnt[i] - cmin) / Math.max(1, cmax - cmin);
    const th = 2 + 3 * f, al = 0.16 + 0.22 * f; const y = G.Q(v);
    let cEnd = 124, consumed = false;
    for (let c = c0 + 1; c < 125; c++) { if ((med[c - 1] - v) * (med[c] - v) <= 0 && Math.abs(med[c] - med[c - 1]) > 0) { cEnd = c; consumed = true; break; } }
    const x0=flowX(c0/125),x1=consumed?flowX((cEnd+.5)/125):590;
    ctx.save(); ctx.shadowColor = 'rgba(47,107,255,.7)'; ctx.shadowBlur = 8 * S.k;
    const g = ctx.createLinearGradient(x0, 0, x1, 0); g.addColorStop(0, `rgba(47,107,255,0)`); g.addColorStop(.08, `rgba(47,107,255,${al})`); g.addColorStop(1, `rgba(47,107,255,${al})`);
    ctx.fillStyle = g; ctx.fillRect(x0, y - th / 2, x1 - x0, th); ctx.restore();
    if (consumed) { ctx.save(); ctx.shadowColor = '#fff'; ctx.shadowBlur = 8 * S.k; ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(x1, y, 1.5, 0, 7); ctx.fill(); ctx.restore(); }
    M.walls.push({ v, y, x0, x1, th, al, consumed });
  });
  return cv;
}

/* ================= sector chips ================= */
function buildChips(M,G,root){
 warpQ(G);root.innerHTML='';const scale=S.s||1,secs=M.D.sectors.slice().sort((a,b)=>b.chg-a.chg);
 for(const side of [1,-1]){const list=secs.filter(x=>side>0?x.chg>0:x.chg<=0);if(!list.length)continue;
  const top=side>0?G.T0+6:G.yT+12,bottom=side>0?G.yT-8:G.T1-3,available=Math.max(1,(bottom-top)*scale);
  // Compact rows first; add columns on short windows instead of tiny text or scrolling.
  const columns=Math.max(1,Math.ceil(list.length*14/available)),rows=Math.ceil(list.length/columns),pitch=Math.min(17,available/rows),font=Math.min(10,Math.max(9.5,pitch-4));
  const measure=obMeasure,required=Math.max(...list.map(x=>measure('750 '+font+'px '+FONT_UI,x.sec)+measure('700 '+font+'px '+FONT_NUM,pctStr(x.chg))+15));
  const columnWidth=Math.max(145,Math.ceil(required)),gap=5;
  const group=el('div','sector-label-group',root);group.dataset.side=side>0?'bull':'bear';group.setAttribute('aria-label',(side>0?'Bullish':'Bearish')+' sectors');
  css(group,{left:72,top,width:(columnWidth*columns+gap*(columns-1))/scale,height:Math.max(pitch,rows*pitch)/scale,gap:0});
  group.style.gridTemplateRows='repeat('+rows+', '+pitch/scale+'px)';group.style.gridTemplateColumns='repeat('+columns+', '+columnWidth/scale+'px)';group.style.columnGap=gap/scale+'px';group.style.setProperty('--sector-font',font/scale+'px');group.style.setProperty('--sector-pad',4/scale+'px');
  for(const x of list){const c=el('div','chip fade0 '+(side>0?'up':'dn'),group);c.dataset.sec=x.sec;c.title=x.sec+' '+pctStr(x.chg);c.innerHTML='<div class="r1"><span class="cap">'+x.sec+'</span><span class="v">'+pctStr(x.chg)+'</span></div>';}
 }
}

/* ================= ladder (B) + gate ================= */
/* how many contenders a side has: the gate window on that side holds exactly them (the server picks the top 20 a
   side; a short side has fewer, and the bearish window ends at the last lane whatever the universe size) */
function obWinN(side) { const L = M && M.selected; return L ? L.filter(s => s.side === side).length : 20; }
function ladderLen(M, s) {
  if (s.sel) return 98;
  const L20 = s.side > 0 ? M.bulls : M.bears, c20 = (L20[Math.min(19, L20.length - 1)] || { c: 1 }).c || 1;
  return Math.min(97.3, 98 * Math.min(1, Math.pow(Math.abs(s.c) / Math.abs(c20), 0.9)));
}
function drawLadder(M, G, wrap) {
  const X0 = 584, Y0 = G.T0 - 12, W = 118, H = G.T1 - G.T0 + 24;
  const { cv, ctx } = stageCanvas(wrap, X0, Y0, W, H, 'dimmable');
  cv.id = 'cvLadder';
  const P = G.P, bh = P >= 4.4 ? 3 : Math.max(1.2, P - 1.4);
  // the chosen 20: always a visible dark gap between bars (≥1.5px), crisp, no fill-bleeding glow
  const sbh = Math.max(1.4, Math.min(3, P - 1.6));
  const winB = [G.T0, G.T0 + obWinN(1) * P], winR = [G.T1 - obWinN(-1) * P, G.T1];
  // ghosts + impact strip
  M.lanes.forEach((s, k) => {
    if (s.sel) return; const len = ladderLen(M, s); const y = G.laneY(k);
    ctx.strokeStyle = 'rgba(255,255,255,.08)'; ctx.setLineDash([1, 3]); ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(592 + len + 1, Math.round(y) + .5); ctx.lineTo(684, Math.round(y) + .5); ctx.stroke(); ctx.setLineDash([]);
    const b = 0.15 + 0.5 * Math.pow(len / 98, 2);
    ctx.fillStyle = s.side > 0 ? `rgba(30,158,110,${b})` : `rgba(194,58,82,${b})`;
    ctx.fillRect(684, G.T0 + k * P + (P - bh) / 2, 5, bh);
  });
  // window light wells: a faint side-coloured wash behind the chosen bars, brighter toward the gate
  [[winB, 1], [winR, -1]].forEach(([w, side]) => {
    const rgb = SC[side]; const g = ctx.createLinearGradient(592, 0, 690, 0);
    g.addColorStop(0, `rgba(${rgb},.02)`); g.addColorStop(.6, `rgba(${rgb},.05)`); g.addColorStop(1, `rgba(${rgb},.13)`);
    ctx.fillStyle = g; ctx.fillRect(592, w[0], 98, w[1] - w[0]);
  });
  // bars
  const desat = (hex, f) => { const c = hexRgb(hex); const g = (c[0] + c[1] + c[2]) / 3; return c.map(v => v + (g - v) * f); };
  const herdB = desat(COL.bullMute, .3), herdR = desat(COL.bearMute, .3);
  M.lanes.forEach((s, k) => {
    const len = ladderLen(M, s);
    if (s.sel) {
      const y = G.T0 + k * P + (P - sbh) / 2;
      const g = ctx.createLinearGradient(592, 0, 690, 0);
      if (s.event) { g.addColorStop(0, 'rgba(163,23,46,.16)'); g.addColorStop(.6, 'rgba(255,106,77,.40)'); g.addColorStop(1, 'rgba(255,176,32,.55)'); }
      else { const d = hexRgb(sideCol(s.side, 'Deep')); g.addColorStop(0, rgbStr(d, .22)); g.addColorStop(.45, rgba(sideCol(s.side), .40)); g.addColorStop(1, rgba(sideCol(s.side, 'Hi'), .55)); }
      ctx.fillStyle = g; ctx.fillRect(592, y, len, sbh);
      // hairline top edge catches the light (reads as a machined bar, not a smear)
      ctx.fillStyle = s.event ? 'rgba(255,196,120,.3)' : `rgba(${SCHOT[s.side]},.30)`; ctx.fillRect(604, y, len - 12, Math.min(0.7, sbh / 3));
      // hot tip cap
      ctx.save(); ctx.shadowColor = s.event ? 'rgba(255,176,32,.9)' : rgba(sideCol(s.side), .9); ctx.shadowBlur = 5 * S.k;
      ctx.fillStyle = s.event ? '#FFE3B0' : sideCol(s.side, 'Hot'); ctx.fillRect(592 + len - 2, y, 2, sbh); ctx.restore();
    } else {
      const y = G.T0 + k * P + (P - bh) / 2;
      const a = 0.27 + 0.19 * len / 98; ctx.fillStyle = rgbStr(s.side > 0 ? herdB : herdR, a); ctx.fillRect(592, y, len, bh);
    }
  });
  // gate dashed line (outside windows)
  ctx.strokeStyle = 'rgba(255,255,255,.18)'; ctx.lineWidth = 1; ctx.setLineDash([2, 4]);
  ctx.beginPath(); ctx.moveTo(690.5, winB[1] + 2); ctx.lineTo(690.5, winR[0] - 2); ctx.stroke(); ctx.setLineDash([]);
  // windows: lit slit in the gate + hairline frame round the chosen block + 8px crop brackets
  [[winB, 1], [winR, -1]].forEach(([w, side]) => {
    const rgb = SC[side], hot = SCHOT[side];
    const y0 = w[0] - 1.5, y1 = w[1] + 1.5;
    ctx.save(); ctx.shadowColor = `rgba(${rgb},.9)`; ctx.shadowBlur = 9 * S.k;
    ctx.fillStyle = `rgba(${rgb},.85)`; ctx.fillRect(689.5, y0, 2, y1 - y0); ctx.restore();
    ctx.fillStyle = `rgba(${hot},.9)`; ctx.fillRect(690, y0 + 2, 1, y1 - y0 - 4);
    ctx.strokeStyle = `rgba(${rgb},.34)`; ctx.lineWidth = 1; ctx.strokeRect(591.5, y0 - 1, 100, y1 - y0 + 2);
    const x0 = 588, x1 = 696, by0 = y0 - 4, by1 = y1 + 4, a = 8;
    ctx.save(); ctx.shadowColor = `rgba(${rgb},.8)`; ctx.shadowBlur = 6 * S.k;
    ctx.strokeStyle = `rgba(${hot},1)`; ctx.lineWidth = 2; ctx.lineCap = 'square'; ctx.beginPath();
    ctx.moveTo(x0, by0 + a); ctx.lineTo(x0, by0); ctx.lineTo(x0 + a, by0);
    ctx.moveTo(x1 - a, by0); ctx.lineTo(x1, by0); ctx.lineTo(x1, by0 + a);
    ctx.moveTo(x0, by1 - a); ctx.lineTo(x0, by1); ctx.lineTo(x0 + a, by1);
    ctx.moveTo(x1 - a, by1); ctx.lineTo(x1, by1); ctx.lineTo(x1, by1 - a); ctx.stroke(); ctx.restore();
  });
  G.gateWin = { bull: winB, bear: winR };
  return cv;
}

/* ================= lens: cones, wedge, fibres ================= */
function coneEdge(x0, y0, x1, y1) { return [[x0, y0], [x0 + 50, y0], [x1 - 50, y1], [x1, y1]]; }
function bez(p, t) { const u = 1 - t; return [u * u * u * p[0][0] + 3 * u * u * t * p[1][0] + 3 * u * t * t * p[2][0] + t * t * t * p[3][0], u * u * u * p[0][1] + 3 * u * u * t * p[1][1] + 3 * u * t * t * p[2][1] + t * t * t * p[3][1]]; }
function fibrePath(G, s) {
  const t = G.tileBy[s.s]; const y0 = G.laneY(s.lane);
  return [[690, y0], [750, y0], [t.x - 60, t.cy], [t.x + 4, t.cy]];
}
function drawLens(M, G, wrap, hi) {
  const X0 = 686, Y0 = 0, W = 690, H = G.Hd;
  let o = wrap._lens; if (!o) { o = stageCanvas(wrap, X0, Y0, W, H, 'dimmable clip'); o.cv.id = 'cvLens'; wrap._lens = o; }
  const { ctx } = o; ctx.clearRect(X0, Y0, W, H);
  const P = G.P;
  const bullTop = coneEdge(690, G.T0, 810, G.bandTop), bullBot = coneEdge(690, G.T0 + obWinN(1) * P, 810, G.bandTop + G.bullH);
  const bearTop = coneEdge(690, G.T1 - obWinN(-1) * P, 810, G.bearTop), bearBot = coneEdge(690, G.T1, 810, G.bandBot);
  const conePath = (a, b) => { ctx.beginPath(); ctx.moveTo(...a[0]); ctx.bezierCurveTo(...a[1], ...a[2], ...a[3]); ctx.lineTo(...b[3]); ctx.bezierCurveTo(...b[2], ...b[1], ...b[0]); ctx.closePath(); };
  // wedge
  conePath(bullBot, bearTop); ctx.fillStyle = 'rgba(2,3,5,.85)'; ctx.fill();
  ctx.save(); conePath(bullBot, bearTop); ctx.clip(); ctx.strokeStyle = 'rgba(255,255,255,.035)'; ctx.lineWidth = 1;
  ctx.beginPath(); for (let x = 690 - 800; x < 820; x += 6) { ctx.moveTo(x, G.bandBot + 10); ctx.lineTo(x + G.bandBot + 10, 0); } ctx.stroke(); ctx.restore();
  // cones
  [[bullTop, bullBot, 1], [bearTop, bearBot, -1]].forEach(([a, b, side]) => {
    const rgb = SC[side];
    ctx.save(); conePath(a, b); ctx.clip();
    const g = ctx.createLinearGradient(690, 0, 810, 0); g.addColorStop(0, `rgba(${rgb},.20)`); g.addColorStop(1, `rgba(${rgb},.07)`);
    ctx.fillStyle = g; const yA = Math.min(a[0][1], a[3][1]) - 2, yB = Math.max(b[0][1], b[3][1]) + 2;
    for (let y = Math.floor(yA); y < yB; y += 3) ctx.fillRect(690, y, 120, 1);
    const g2 = ctx.createLinearGradient(690, 0, 810, 0); g2.addColorStop(0, `rgba(${rgb},.06)`); g2.addColorStop(1, `rgba(${rgb},.0)`);
    ctx.fillStyle = g2; ctx.fillRect(690, yA, 120, yB - yA);
    ctx.restore();
    ctx.strokeStyle = `rgba(${rgb},.5)`; ctx.lineWidth = 1;
    [a, b].forEach(e => { ctx.beginPath(); ctx.moveTo(...e[0]); ctx.bezierCurveTo(...e[1], ...e[2], ...e[3]); ctx.stroke(); });
  });
  // fibres
  const cross = { 1: [], '-1': [] };
  M.selected.forEach(s => {
    const p = fibrePath(G, s); const pk = !!s.pick; const isHi = hi && hi === s.s;
    const rgb = s.event ? '255,176,32' : SC[s.side];
    ctx.strokeStyle = isHi ? 'rgba(255,255,255,.95)' : `rgba(${rgb},${pk ? .7 : .35})`; ctx.lineWidth = isHi ? 2 : pk ? 1.2 : .75;
    ctx.beginPath(); ctx.moveTo(...p[0]); ctx.bezierCurveTo(...p[1], ...p[2], ...p[3]); ctx.stroke();
    // crossing at x=810
    let lo = 0, hiT = 1; for (let i = 0; i < 24; i++) { const m = (lo + hiT) / 2; if (bez(p, m)[0] < 810) lo = m; else hiT = m; }
    cross[s.side].push(bez(p, lo)[1]);
  });
  // rim landing glow
  [[G.bandTop, G.bandTop + G.bullH, 1], [G.bearTop, G.bandBot, -1]].forEach(([y0, y1, side]) => {
    const rgb = SC[side];
    for (let y = y0; y < y1; y += 1) {
      let a = 0.08; cross[side].forEach(cy => { a += 0.8 * Math.exp(-((y - cy) ** 2) / (2 * 3.5 * 3.5)); });
      ctx.fillStyle = `rgba(${rgb},${Math.min(.9, a)})`; ctx.fillRect(806, y, 2, 1);
    }
  });
  // echo brackets (16px)
  [[G.bandTop, G.bandTop + G.bullH, 1], [G.bearTop, G.bandBot, -1]].forEach(([y0, y1, side]) => {
    const rgb = SC[side]; const x0 = 810 - 4, x1 = 1340 + 4, a = 16; y0 -= 4; y1 += 4;
    ctx.strokeStyle = `rgba(${rgb},.8)`; ctx.lineWidth = 2; ctx.beginPath();
    ctx.moveTo(x0, y0 + a); ctx.lineTo(x0, y0); ctx.lineTo(x0 + a, y0);
    ctx.moveTo(x1 - a, y0); ctx.lineTo(x1, y0); ctx.lineTo(x1, y0 + a);
    ctx.moveTo(x0, y1 - a); ctx.lineTo(x0, y1); ctx.lineTo(x0 + a, y1);
    ctx.moveTo(x1 - a, y1); ctx.lineTo(x1, y1); ctx.lineTo(x1, y1 - a); ctx.stroke();
  });
  return o.cv;
}

/* ================= spine ================= */
function spinePts(G) {
  // polyline samples along the spine with thickness
  const pts = [];
  for (let x = 66; x <= 690; x += 4) pts.push([x, G.yT]);
  const b = [[690, G.yT], [750, G.yT], [750, G.yS], [810, G.yS]];
  for (let i = 1; i <= 40; i++) pts.push(bez(b, i / 40));
  for (let x = 814; x <= 1354; x += 4) pts.push([x, G.yS]);
  // cumulative length
  let L = 0; pts[0].push(0); for (let i = 1; i < pts.length; i++) { L += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); pts[i].push(L); }
  return { pts, L };
}
function drawSpine(M, G, wrap) {
  const sy0 = Math.min(G.yT, G.yS) - 40, sy1 = Math.max(G.yT, G.yS) + 40;
  const { cv, ctx } = stageCanvas(wrap, 40, sy0, 1880, sy1 - sy0, 'clip');
  cv.id = 'cvSpine';
  const path = () => { ctx.beginPath(); ctx.moveTo(66, G.yT); ctx.lineTo(690, G.yT); ctx.bezierCurveTo(750, G.yT, 750, G.yS, 810, G.yS); ctx.lineTo(1354, G.yS); };
  ctx.lineCap = 'round';
  ctx.save(); ctx.shadowColor = 'rgba(91,108,255,1)'; ctx.shadowBlur = 18 * S.k; ctx.strokeStyle = 'rgba(91,108,255,.12)'; ctx.lineWidth = 6; path(); ctx.stroke(); ctx.restore();
  ctx.save(); ctx.shadowColor = 'rgba(169,184,255,1)'; ctx.shadowBlur = 6 * S.k; ctx.strokeStyle = 'rgba(169,184,255,.35)'; ctx.lineWidth = 3; path(); ctx.stroke(); ctx.restore();
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(66, G.yT); ctx.lineTo(590, G.yT); ctx.stroke();
  ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(590, G.yT); ctx.lineTo(690, G.yT); ctx.bezierCurveTo(750, G.yT, 750, G.yS, 810, G.yS); ctx.stroke();
  ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(810, G.yS); ctx.lineTo(1354, G.yS); ctx.stroke();
  // tail through D gutter
  const g = ctx.createLinearGradient(1354, 0, 1896, 0); g.addColorStop(0, 'rgba(255,255,255,.9)'); g.addColorStop(1, 'rgba(255,255,255,.25)');
  ctx.save(); ctx.shadowColor = 'rgba(169,184,255,.8)'; ctx.shadowBlur = 6 * S.k; ctx.strokeStyle = g; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(1354, G.yS); ctx.lineTo(1896, G.yS); ctx.stroke(); ctx.restore();
  return cv;
}

/* ================= nodes, NOW, reactor, bridges ================= */
function buildNodes(M, G, root) {
  root.innerHTML = '';
  const glow = el('div', 'nowglow fade0', root); css(glow, { left: 590.5, top: G.T0 - 8, height: G.T1 - G.T0 + 8 });
  glow.id = 'nowGlow';
  const now = el('div', 'nowline fade0', root); css(now, { left: 590, top: G.T0 - 8, height: G.T1 - G.T0 + 8 }); now.id = 'nowLine';
  const mk = (x, y, d, cls, id) => { const n = el('div', 'node ' + cls, root); css(n, { left: x, top: y, width: d, height: d }); if (id) n.id = id; return n; };
  const bc = mk(66, G.yT, 6, 'beacon fade0', 'nBeacon'); el('div', 'ring', bc);
  mk(590, G.yT, 8 / Math.SQRT2 * 1.1, 'dia st fade0', 'nNow');
  mk(690, G.yT, 10, 'st fade0', 'nGate');
  mk(810, G.yS, 12, 'st fade0', 'nLens');
  const r = el('div', 'reactor fade0', root); css(r, { left: 1354, top: G.yS }); r.id = 'nReactor';
  r.innerHTML = `<div class="halo"></div><svg width="40" height="40" viewBox="0 0 40 40"><g class="r1"><circle cx="20" cy="20" r="11" fill="none" stroke="rgba(232,241,255,.75)" stroke-width="1.2" stroke-dasharray="3 3"/></g><g class="r2"><circle cx="20" cy="20" r="17" fill="none" stroke="rgba(169,184,255,.55)" stroke-width="1" stroke-dasharray="6 4"/></g></svg><div class="core"></div>`;
  buildStationCounts(M, G, root);
  buildGateMotes(M, G, root);
}
/* station counts: how many names are still in play at each node (209 → 40 → 6). Mono numerals + hairline
   leaders, no words. Class `cnt` (S4's choreography may pop them); they also pop with their node by CSS. */
function buildStationCounts(M, G, root) {
  const nAll = M.lanes.length, nSel = M.selected.length, nPick = (M.buyPicks || []).length + (M.sellPicks || []).length;
  const mk = (cls, n, ax, ay, nx, ny, anchor) => {
    const c = el('div', 'cnt ' + cls, root); css(c, { left: ax, top: ay });
    const dx = nx - ax, dy = ny - ay, L = Math.hypot(dx, dy), th = Math.atan2(dy, dx) * 180 / Math.PI;
    c.innerHTML = `<i class="ld" style="left:0;top:0;width:${L.toFixed(1)}px;transform:rotate(${th.toFixed(1)}deg)"></i><b class="${anchor}">${n}</b>`;
    c.dataset.n = n; return c;
  };
  // 209: up-left of the NOW diamond, in the dark river the horn leaves at the close
  mk('c209', nAll, 583, G.yT - 8, 587, G.yT - 3, 'bl-r');
  // 40: up-right of the gate node, over the hatched wedge
  mk('c40', nSel, 698, G.yT - 8, 694, G.yT - 3.5, 'bl');
  // 6: on the spine tail, just out of the reactor's rings
  mk('c6', nPick, 1374, G.yS, 1363, G.yS, 'ml');
}
/* slow floating motes inside the two gate windows (live; static in reduced motion) */
function buildGateMotes(M, G, root) {
  const P = G.P, wins = [[G.T0, G.T0 + obWinN(1) * P, 1], [G.T1 - obWinN(-1) * P, G.T1, -1]];
  wins.forEach(([y0, y1, side]) => {
    const w = el('div', 'gwin', root); css(w, { left: 593, top: y0, width: 96, height: y1 - y0 });
    const r = rng('gate', String(side)); const n = 9;
    for (let i = 0; i < n; i++) {
      const m = el('i', 'gmote', w);
      const x = 6 + r() * 66, y = 3 + r() * (y1 - y0 - 6), d = 8 + r() * 7;
      css(m, { left: x, top: y });
      m.style.setProperty('--mc', SCHOT[side]);
      m.style.setProperty('--dx', (16 + r() * 22).toFixed(1) + 'px');
      m.style.setProperty('--dy', ((r() - .5) * 8).toFixed(1) + 'px');
      m.style.setProperty('--md', d.toFixed(1) + 's');
      m.style.setProperty('--mdl', (-r() * d).toFixed(2) + 's');
      m.style.setProperty('--mo', (0.45 + r() * 0.45).toFixed(2));
    }
  });
}
function buildBridges(M, G, root) {
  root.innerHTML = '';
  G.tickets.forEach(t => {
    if (t.event) return;
    const b = el('div', 'bridge', root); css(b, { left: 1340, top: t.cy - 10, width: 28 }); b.style.setProperty('--sc', SC[t.side]); b.dataset.k = t.s.s; t.bridge = b;
  });
}

/* ================= C: order-block tiles ================= */
const COLDIM = { c4: .74, c3: .82, c2: .90, c1: 1 };
/* per-column look: out-of-OB bar alpha, depth-bed strength, extras */
const TILE_LOOK = {
  c4: { aOut: .60, bed: .050, t0: .15, notch: 1, vwap: 0 },
  c3: { aOut: .62, bed: .055, t0: .15, notch: 1, vwap: 0 },
  c2: { aOut: .66, bed: .060, t0: .17, notch: 1, vwap: 1 },
  c1: { aOut: .78, bed: .085, t0: .21, notch: 1, vwap: 1 }
};
let TILE_MCTX = null;
function tileMeasure(txt, font) { if (!TILE_MCTX) TILE_MCTX = document.createElement('canvas').getContext('2d'); TILE_MCTX.font = font; return TILE_MCTX.measureText(txt).width; }

/* price window: the OB band + LTP are pulled to the vertical middle of the free area (below the label plate);
   untraded levels above/below are filled by resting liquidity (pools + noise). Event tiles keep the day range. */
function tileWindow(s, rows, pitch, headPx) {
  const dayRg = (s.dayH - s.dayL) || s.l * 0.01;
  if (!s.L || s.event) return { hi: s.dayH, lo: s.dayL, ppr: dayRg / rows };
  const bLo = Math.min(s.L.obLo, s.l), bHi = Math.max(s.L.obHi, s.l), bRg = Math.max(bHi - bLo, s.l * 1e-4);
  const topR = clamp(headPx / pitch + 0.6, 0, rows * 0.6);
  const botR = rows - 0.8;
  const free = Math.max(3, botR - topR);
  const nat = bRg / (dayRg / rows);
  const nb = clamp(nat, Math.max(3, free * 0.36), Math.max(3.4, free * 0.52));
  const ppr = bRg / nb;
  const cRow = topR + free * 0.5;
  const hi = (bLo + bHi) / 2 + cRow * ppr;
  return { hi, lo: hi - rows * ppr, ppr };
}
function tileRows(s,w,h,headPx=0,key='c3'){
  const pitch=h>=30?5:3,bar=h>=30?3:2,rows=Math.max(3,Math.floor((h-2)/pitch)),off=Math.floor((h-rows*pitch)/2)+(pitch-bar)/2;
  const win=tileWindow(s,rows,pitch,headPx),hi=win.hi,lo=win.lo,range=hi-lo||1,rowOf=p=>clamp(Math.floor((hi-p)/range*rows),0,rows-1);
  const up=new Float64Array(rows),down=new Float64Array(rows);
  for(const b of s.local.bars){const a=rowOf(b.high),z=rowOf(b.low),target=b.close>=b.open?up:down;for(let k=a;k<=z;k++)target[k]+=b.volume/(z-a+1);}
  const max=Math.max(...up.map((v,i)=>v+down[i]))||1,obR0=s.L?rowOf(s.L.obHi):-1,obR1=s.L?rowOf(s.L.obLo):-1;
  const R=Array.from({length:rows},(_,k)=>{const value=(up[k]+down[k])/max;return {bid:up[k]/max*(w-4)*.9,ask:down[k]/max*(w-4)*.9,Ln:value,t:.16+.84*value,hot:value>=.8,inOB:obR0>=0&&k>=obR0&&k<=obR1,y:off+k*pitch,nb:[],na:[]};});
  return {rows,pitch,bar,ltpRow:rowOf(s.l),R,obR0,obR1,bias:.5,rowOf,hi,lo,vwRow:s.vwapEnd<=hi&&s.vwapEnd>=lo?rowOf(s.vwapEnd):-1};
}
// Desktop inspection belongs inside the existing full-chart card.
function presentCompactReadout(stock,sample){if(S.stacked)return false;const card=$('#inspector');if(!card.classList.contains('on')||card._sym!==stock.s)return true;let readout=card.querySelector('.compact-chart-readout');if(!readout){readout=el('output','compact-chart-readout');readout.setAttribute('aria-live','off');const graph=card.querySelector('.ichart');if(graph)graph.before(readout);else card.appendChild(readout);}const prefix=stock.s+' · ';readout.textContent=sample[2].startsWith(prefix)?sample[2].slice(prefix.length):sample[2];return true;}
function drawTileCanvas(T, ms) {
  const { ctx } = T; const s = T.s, w = T.w, h = T.h, side = s.side; const D = T.rd;
  if (!ctx || !D) return;
  if(T.inspectionRows!==D&&window.OrderbookChartInspection){T.inspectionRows=D;window.OrderbookChartInspection.register(ctx.canvas.parentElement,D.R.map((row,i)=>[w/2,row.y,s.s+' · ₹'+(D.hi-(i+.5)*(D.hi-D.lo)/D.rows).toFixed(2)+' · estimated profile '+Math.round(row.Ln*100)+'% of peak']),'y',{present:sample=>presentCompactReadout(s,sample)});ctx.canvas.parentElement.setAttribute('aria-label',s.s+' estimated volume profile; slide to inspect');ctx.canvas.parentElement.style.pointerEvents='auto';}
  ctx.clearRect(0, 0, w, h);
  const ev = !!s.event, look = TILE_LOOK[T.key] || TILE_LOOK.c3, pick = !!T.pick;
  const rgb = SC[side], hot = side > 0 ? COL.bullHot : COL.bearHot;
  const grow = k => ms >= 1e8 ? 1 : 1 - Math.pow(1 - clamp((ms - 6 * k) / 220, 0, 1), 3);
  // depth bed: faint Bookmap heat behind every row, so no level reads as dead black
  if (!ev) {
    for (let k = 0; k < D.rows; k++) {
      const r = D.R[k]; const f = grow(k); if (f <= 0) continue;
      const a = (look.bed * (0.35 + 0.65 * r.Ln) + (r.inOB ? 0.035 : 0)) * f;
      ctx.fillStyle = `rgba(${rgb},${a.toFixed(3)})`; ctx.fillRect(1, r.y - 1, w - 2, D.bar + 2);
    }
  }
  // bars: bid anchored left (bull ramp), ask anchored right (bear ramp)
  for (let k = 0; k < D.rows; k++) {
    const r = D.R[k]; const f = grow(k);
    if (f <= 0) continue;
    const mul = T.mul ? T.mul[k] : 1;
    const a = ev ? .5 : r.inOB ? 1 : look.aOut;
    let cb = RAMP_C[1](r.t), ca = RAMP_C[-1](r.t);
    if (ev) { const g1 = (cb[0] + cb[1] + cb[2]) / 3, g2 = (ca[0] + ca[1] + ca[2]) / 3; cb = mixRgb(cb, [g1, g1, g1], .75); ca = mixRgb(ca, [g2, g2, g2], .75); }
    const bl = Math.max(0, r.bid * f * mul), al = Math.max(0, r.ask * f * mul);
    const glow = r.hot && !ev && (pick || T.key === 'c2');
    if (glow) { ctx.save(); ctx.shadowBlur = pick ? 7 : 4; ctx.shadowColor = `rgba(${rgb},.85)`; }
    // the minority side of the book is drawn a touch quieter so the dominant flow reads first
    ctx.fillStyle = rgbStr(cb, a * (side > 0 || ev ? 1 : .74)); ctx.fillRect(1, r.y, bl, D.bar);
    ctx.fillStyle = rgbStr(ca, a * (side < 0 || ev ? 1 : .74)); ctx.fillRect(w - 1 - al, r.y, al, D.bar);
    if (glow) ctx.restore();
    if (ev || D.bar < 3) continue;
    // order seams
    if (look.notch) {
      ctx.fillStyle = r.hot ? 'rgba(4,6,10,.38)' : 'rgba(4,6,10,.58)';
      for (let i = 0; i < r.nb.length; i++) { const x = r.nb[i]; if (x > bl - 4) break; ctx.fillRect(1 + x, r.y, 1, D.bar); }
      for (let i = 0; i < r.na.length; i++) { const x = r.na[i]; if (x > al - 4) break; ctx.fillRect(w - 2 - x, r.y, 1, D.bar); }
    }
    // hot tip on the dominant side's leading edge
    if (r.Ln > .5) {
      const dom = side > 0 ? bl : al; if (dom > 6) {
        const tc = side > 0 ? RAMP_C[1](Math.min(1, r.t + .35)) : RAMP_C[-1](Math.min(1, r.t + .35));
        ctx.fillStyle = rgbStr(tc, (r.inOB ? .95 : .7) * (a < 1 ? .9 : 1));
        if (side > 0) ctx.fillRect(1 + dom - 1.5, r.y, 1.5, D.bar); else ctx.fillRect(w - 1 - dom, r.y, 1.5, D.bar);
      }
    }
  }
  if (ev) return;
  // OB zone (SMC box extends right)
  if (D.obR0 >= 0 && ms > 120) {
    const y0 = D.R[D.obR0].y - 1, y1 = D.R[D.obR1].y + D.bar + 1; const x0 = Math.round(0.16 * w);
    if (!T.pick) { ctx.fillStyle = `rgba(${rgb},.13)`; ctx.fillRect(x0, y0, w - x0, y1 - y0); }
    if (T.pick) { ctx.save(); ctx.shadowBlur = 6; ctx.shadowColor = `rgba(${rgb},.9)`; }
    ctx.fillStyle = `rgba(${rgb},.9)`; ctx.fillRect(x0, side > 0 ? y0 : y1 - 1, w - x0, 1);
    if (T.pick) ctx.restore();
    ctx.fillStyle = `rgba(${rgb},.35)`; ctx.fillRect(x0, side > 0 ? y1 - 1 : y0, w - x0, 1);
    ctx.fillStyle = rgba(hot, .85); ctx.fillRect(x0, y0, 3, y1 - y0);
    // FVG
    if (h >= 80 && S.tier3) {
      const fk = side > 0 ? D.obR0 - 2 : D.obR1 + 1;
      if (fk >= 0 && fk + 1 < D.rows && (side > 0 ? fk > D.ltpRow : fk + 1 < D.ltpRow)) {
        const fy0 = D.R[fk].y - 1, fy1 = D.R[fk + 1].y + D.bar + 1;
        ctx.save(); ctx.beginPath(); ctx.rect(x0 + 4, fy0, w - x0 - 6, fy1 - fy0); ctx.clip();
        ctx.strokeStyle = 'rgba(255,255,255,.22)'; ctx.lineWidth = 1; ctx.beginPath();
        for (let x = x0 - 20; x < w + 20; x += 4) { ctx.moveTo(x, fy1); ctx.lineTo(x + (fy1 - fy0), fy0); } ctx.stroke(); ctx.restore();
      }
    }
  }
  // VWAP (structure = blue), wide tiles only
  if (look.vwap && D.vwRow >= 0 && Math.abs(D.vwRow - D.ltpRow) > 1 && ms > 140) {
    const vy = Math.round(D.R[D.vwRow].y + D.bar / 2) + .5;
    ctx.strokeStyle = 'rgba(111,163,255,.55)'; ctx.setLineDash([1, 2]); ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(Math.round(0.16 * w), vy); ctx.lineTo(w - 8, vy); ctx.stroke(); ctx.setLineDash([]);
  }
  // LTP marker: dashed line, notch, boxed price chip
  if (ms > 160) {
    const ly = Math.round(D.R[D.ltpRow].y + D.bar / 2) + .5;
    ctx.strokeStyle = 'rgba(244,247,255,.75)'; ctx.setLineDash([3, 2]); ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(0, ly); ctx.lineTo(w - 5, ly); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = '#F4F7FF'; ctx.beginPath(); ctx.moveTo(w, ly - 3.5); ctx.lineTo(w - 5, ly); ctx.lineTo(w, ly + 3.5); ctx.closePath(); ctx.fill();
    if (w >= 130) {
      const txt = inr(s.l); const fs = S.stacked ? 10 : Math.max(9 * S.tx, 9 / (S.s || 1)); ctx.font = `600 ${fs}px ${FONT_NUM}`;
      const cw = Math.ceil(ctx.measureText(txt).width) + 8, ch = Math.round(fs + 4);
      const bx = w - 7 - cw;
      let cy = ly;
      const pb = T.plateBox; // keep the chip clear of the label plate
      if (pb && bx < pb.r + 2 && cy - ch / 2 < pb.b + 2) cy = pb.b + 3 + ch / 2;
      const rb = T.rkBox; // and clear of the rank badge on the right edge
      if (rb && bx + cw > rb.l - 2 && cy - ch / 2 < rb.b + 2 && cy + ch / 2 > rb.t - 2) cy = rb.b + 3 + ch / 2;
      cy = clamp(cy, ch / 2 + 2, h - ch / 2 - 5);
      if (Math.abs(cy - ly) > 3) { ctx.fillStyle = 'rgba(244,247,255,.5)'; ctx.fillRect(w - 6, Math.min(ly, cy), 1, Math.abs(cy - ly)); }
      ctx.save(); ctx.shadowBlur = 6; ctx.shadowColor = 'rgba(0,0,0,.6)';
      ctx.fillStyle = 'rgba(236,242,250,.94)'; roundRect(ctx, bx, Math.round(cy - ch / 2), cw, ch, 2); ctx.fill(); ctx.restore();
      ctx.fillStyle = '#05070B'; ctx.textBaseline = 'middle'; ctx.textAlign = 'left'; ctx.fillText(txt, bx + 4, Math.round(cy - ch / 2) + ch / 2 + .5);
      T.ltpBox = { x0: bx, x1: bx + cw, y0: cy - ch / 2, y1: cy + ch / 2 };  // lets the hover chain step around the chip
    }
  }
  // No bid/ask delta meter: Yahoo supplies aggregate OHLCV only.
}

/* ---- label plate ---- */
function tilePlateSpec(T) {
  const w = T.w, pick = !!T.pick, tx = S.tx || 1;
  const tk0 = (pick ? 20 : clamp(w / 7, 11, 18)) * tx;
  const inv = 1 / (S.s || 1);
  const pc0 = Math.max((pick ? 15 : clamp(w / 11, 10, 14)) * tx, 9.5 * inv);
  const micro = Math.max(7.5 * tx, 8.5 * inv);   // build-up / SEC CAP chips: never below ~8.5px real
  const small = T.key === 'c3' || T.key === 'c4';
  const rkFs = small ? Math.max(9 * tx, 8.5 * inv) : Math.max(9.5 * tx, 9 * inv);
  const floor = Math.max(10, 9 / (S.s || 1));
  const mgW = pick ? Math.round(26 * Math.min(tx, 1.2)) : 0;
  const tkAvail = w - 3 - 9 - 3 - (pick ? mgW + 6 : 0);
  return { tk0, pc0, floor, mgW, tkAvail, micro, rkFs };
}
function tickerFit(sym, fs0, avail, floor) {
  const n = sym.length; const w100 = tileMeasure(sym, `600 100px ${FONT_TK}`);
  const W = (fs, ls) => w100 * fs / 100 + ls * fs * n;
  let fs = fs0, ls = 0.01;
  if (W(fs, ls) > avail) ls = -0.01;
  if (W(fs, ls) > avail) fs = Math.max(floor, Math.floor(avail / (w100 / 100 + ls * n) * 4) / 4);
  const sx = W(fs, ls) > avail ? avail / W(fs, ls) : 1;
  return { fs, ls, sx, width: W(fs, ls) * sx };
}
function applyTicker(tk, f) {
  tk.style.fontSize = f.fs + 'px'; tk.style.letterSpacing = f.ls + 'em';
  if (f.sx < 1) { tk.style.transform = `scaleX(${f.sx.toFixed(3)})`; tk.style.transformOrigin = '0 50%'; tk.style.marginRight = (-(1 - f.sx) * f.width / f.sx).toFixed(1) + 'px'; }
  else { tk.style.transform = ''; tk.style.marginRight = ''; }
}
function buildTile(M, T, parent, mode, defer) {
  const s = T.s, side = s.side; const pick = !!T.pick; const ev = !!s.event;
  const d = el('div', `tile ${T.key}${pick ? ' pk' : ''}${ev ? ' ev' : ''} ${side > 0 ? 'bu' : 'be'}`, parent);
  d.dataset.k = s.s; d.style.setProperty('--sc', ev ? '255,176,32' : SC[side]); d.style.setProperty('--hi', ev ? '255,176,32' : SCHI[side]);
  if (mode !== 'stack') css(d, { left: T.x, top: T.y, width: T.w, height: T.h });
  else css(d, { position: 'relative', width: '100%', height: T.h });
  const strength = Math.abs(2 * s.p - 1);
  d.style.setProperty('--ba', ev ? .5 : (0.25 + 0.35 * clamp((strength - .8) / .2, 0, 1)).toFixed(2));
  T.el = d; T.pick = pick; T.mode = mode;
  const w = T.w, h = T.h;
  const { cv, ctx } = localCanvas(d, w, h, (mode === 'stack' ? 1 : S.s) * S.dpr, '');
  T.cv = cv; T.ctx = ctx;
  if (!ev) cv.style.opacity = mode === 'stack' ? 1 : (COLDIM[T.key] || 1);
  T.dmax = Math.max(...M.selected.filter(x => !x.event).map(x => Math.abs(x.delta)));
  if (ev) {
    el('div', 'haz', d);
    const tx = el('div', 'evtxt', d); tx.innerHTML = `<b>${s.s}</b><span>${pctStr(s.c)}</span>`;
    el('div', 'rk', d, '⊘');
    el('div', 'bd', d);
    fitEventTile(T);
    T.rd = tileRows(s, w, h, 0, T.key); tileArrays(T);
    drawTileCanvas(T, 1e9);
    return d;
  }
  el('div', 'bd', d);
  // plate
  const pl = el('div', 'plate', d); T.plate = pl;
  const sp = tilePlateSpec(T); T.sp = sp;
  const tkr = `<div class="tkr">${s.s}</div>`;
  const pc = `<div class="pc" style="font-size:${sp.pc0.toFixed(2)}px">${pctStr(s.c)}</div>`;
  if (pick) pl.innerHTML = `<div class="row1"><div class="mg" style="width:${sp.mgW}px;height:${sp.mgW}px;font-size:${(sp.mgW / 2).toFixed(1)}px;background:linear-gradient(135deg,rgba(${SC[side]},.34),rgba(10,15,23,.92) 85%);border:1px solid rgba(${SC[side]},.5)">${monogram(s)}</div><div class="tw">${tkr}${pc}</div></div>`;
  else pl.innerHTML = tkr + pc;
  if (T.key === 'c1' || T.key === 'c2') {
    const sub = el('div', 'sub', pl);
    const bu = el('span', 'buc', sub, s.bu);bu.title=s.signal?.description||'';bu.dataset.oiConfirmed=String(!!s.signal?.supported);
    // chip must sit inside the plate: condense, then shrink to ~8px real, else hide it (never the ticker)
    let ls = 0.08; const avail = T.w - 3 - 9 - 3, cw = fs => tileMeasure(s.bu, `700 ${fs}px ${FONT_UI}`) + ls * fs * s.bu.length + 8;
    let bfs = sp.micro; if (cw(bfs) > avail) ls = 0.03;
    if (cw(bfs) > avail) bfs = Math.max(8 / (S.s || 1), Math.floor((avail - 8) / (tileMeasure(s.bu, `700 100px ${FONT_UI}`) / 100 + ls * s.bu.length) * 4) / 4);
    bu.style.fontSize = bfs.toFixed(2) + 'px'; bu.style.letterSpacing = ls + 'em'; if (cw(bfs) > avail + .5) bu.style.display = 'none';
    if (pick) { const pp = el('span', 'pips', sub); pp.innerHTML = s.pips.map(x => `<i class="${x ? 'on' : ''}"></i>`).join(''); }
  }
  if (s.secCap) { const sub2 = pl.querySelector('.sub') || el('div', 'sub', pl); el('span', 'seccap', sub2, 'SEC CAP').style.fontSize = sp.micro.toFixed(2) + 'px'; }
  T.tkEl = pl.querySelector('.tkr'); T.pcEl = pl.querySelector('.pc');
  T.tkFit = tickerFit(s.s, sp.tk0, sp.tkAvail, sp.floor); applyTicker(T.tkEl, T.tkFit);
  const rk = el('div', 'rk', d, String(s.rank).padStart(2, '0')); T.rkEl = rk;
  rk.style.fontSize = sp.rkFs.toFixed(2) + 'px';
  const movement=window.OrderbookUI.rankMovementText(s.local||{});if(movement){rk.dataset.movement=movement;rk.title='Movement since previous minute: '+movement;d.classList.toggle('rank-entered',!!s.local.enteredTopTen&&Date.now()-(s.local.rankEntryAt||0)<1500);}
  ['tl', 'tr', 'bl', 'brr'].forEach(c => el('div', 'br ' + c, d));
  if (pick) {
    el('div', 'latch', d);
    if (mode !== 'stack') { const ret = el('div', 'ret', parent, '<i></i><i></i><i></i><i></i>'); css(ret, { left: T.x - 5, top: T.y - 5, width: T.w + 10, height: T.h + 10 }); T.ret = ret; }
  }
  if (!defer) { readTilePlate(T); finishTile(T); }
  return d;
}
function tileArrays(T) {
  const n = T.rd.rows;
  T.mul = new Float32Array(n).fill(1); T.mulT = new Float32Array(n).fill(1); T.mul0 = new Float32Array(n).fill(1); T.tw = new Float32Array(n).fill(-1);
}
/* read the plate geometry (tile-local px). Batched by buildTiles so the stage lays out once. */
function tileOffset(e, root) { let x = 0, y = 0; while (e && e !== root) { x += e.offsetLeft; y += e.offsetTop; e = e.offsetParent; } return { x, y }; }
function readTilePlate(T) {
  const pl = T.plate; if (!pl) return;
  // hide the sub-line (build-up / pips) before the plate may crowd the ladder
  const sub = pl.querySelector('.sub');
  if (sub) {
    const tall = () => pl.offsetTop + pl.offsetHeight > T.h * 0.62;
    const hide = sel => { const e = sub.querySelector(sel); if (e && e.style.display !== 'none' && tall()) e.style.display = 'none'; };
    hide('.pips'); hide('.buc');
    if (!sub.querySelector('.seccap') && tall()) sub.style.display = 'none';
  }
  let b = pl.offsetTop + pl.offsetHeight, r = pl.offsetLeft + pl.offsetWidth;
  if (!pl.offsetHeight) { b = 6 + (T.tkFit ? T.tkFit.fs : 14) + T.sp.pc0 * 1.1 + (T.key === 'c1' || T.key === 'c2' ? 16 : 0); r = T.w * .7; }
  T.plateBox = { b, r };
  const pc = T.pcEl;
  if (pc && pc.offsetHeight) { const o = tileOffset(pc, T.el); T.pcMid = o.y + pc.offsetHeight / 2; T.pcLeft = o.x; T.pcW = pc.offsetWidth; }
  else { T.pcMid = null; }
  T.rkW = T.rkEl && T.rkEl.offsetWidth || 20; T.rkH = T.rkEl && T.rkEl.offsetHeight || 13;
}
function finishTile(T) {
  const s = T.s, w = T.w, h = T.h, d = T.el;
  // rank badge: right edge, vertically centred on the % line (keeps the ticker row full width)
  if (T.rkEl && T.pcMid != null) {
    const rt = Math.round(T.pcMid - T.rkH / 2); T.rkEl.style.top = rt + 'px';
    T.rkBox = { l: w - 4 - T.rkW, t: rt, b: rt + T.rkH };
    // % must never run under the badge
    const room = w - 4 - T.rkW - 6 - T.pcLeft;
    if (T.pcW > room && T.pcEl) {
      const fs0 = parseFloat(T.pcEl.style.fontSize), fl = T.mode === 'stack' ? 10 : 9.5 / (S.s || 1);
      const fs = Math.max(Math.min(fs0, fl), fs0 * room / T.pcW); T.pcEl.style.fontSize = fs.toFixed(2) + 'px';
      // still no room at the floor: lift the badge to the ticker row's right end
      const tko = T.tkFit ? tileOffset(T.tkEl, d) : null;
      if (fs0 * room / T.pcW < fl && tko && tko.x + T.tkFit.width < w - 4 - T.rkW - 4) { const tkTop = tko.y; T.rkEl.style.top = Math.round(tkTop + (T.tkFit.fs - T.rkH) / 2) + 'px'; T.rkBox = { l: w - 4 - T.rkW, t: parseFloat(T.rkEl.style.top), b: parseFloat(T.rkEl.style.top) + T.rkH }; }
    }
  }
  T.rd = tileRows(s, w, h, T.plateBox ? T.plateBox.b + 2 : 0, T.key); tileArrays(T);
  // OB pulse overlay for picks
  const old = d.querySelector('.obpulse'); if (old) old.remove();
  if (T.pick && T.rd.obR0 >= 0) {
    const y0 = T.rd.R[T.rd.obR0].y - 1, y1 = T.rd.R[T.rd.obR1].y + T.rd.bar + 1, x0 = Math.round(0.16 * w);
    const ob = el('div', 'obpulse'); d.insertBefore(ob, T.plate); css(ob, { left: x0, top: y0, height: y1 - y0 }); ob.style.right = '0';
  }
  drawTileCanvas(T, 1e9);
}
function fitEventTile(T) {
  const d = T.el; const b = d.querySelector('.evtxt b'), sp = d.querySelector('.evtxt span'); if (!b || !sp) return;
  const tx = S.tx || 1, floor = S.stacked ? 10 : Math.max(9.5, 9 / (S.s || 1));
  let f1 = 15 * tx, f2 = 12 * tx;
  const avail = T.w - 8 - 26 - 8 - 10 - 10; // left pad, ⊘ badge, gap, two chip paddings
  const w1 = tileMeasure(T.s.s, `700 100px ${FONT_TK}`) / 100 * 1.03, w2 = tileMeasure(pctStr(T.s.c), `700 100px ${FONT_NUM}`) / 100;
  const need = f1 * w1 + f2 * w2; if (need > avail) { const k = avail / need; f1 = Math.max(floor, f1 * k); f2 = Math.max(floor, f2 * k); }
  b.style.fontSize = f1.toFixed(2) + 'px'; sp.style.fontSize = f2.toFixed(2) + 'px';
}
function fitTilePlate(T) {
  const d = T.el; if (!d) return;
  if (T.s.event) { fitEventTile(T); return; }
  if (!T.tkEl) return;
  // re-fit (fonts may have arrived / container may have resized) and re-lay the ladder under the plate
  const sp = tilePlateSpec(T); T.sp = sp; T.tkFit = tickerFit(T.s.s, sp.tk0, sp.tkAvail, sp.floor); applyTicker(T.tkEl, T.tkFit);
  readTilePlate(T); finishTile(T);
}
function buildTiles(M, G, root) {
  root.innerHTML = '';
  G.tiles.forEach(T => buildTile(M, T, root, 'stage', true));
  // one ticker size per column (the longest symbol sets it) so every column reads as one typeset table
  const byCol = {}; G.tiles.forEach(T => { if (T.tkFit) (byCol[T.key] = byCol[T.key] || []).push(T); });
  Object.values(byCol).forEach(list => {
    const fs = Math.min(...list.map(T => T.tkFit.fs));
    list.forEach(T => { T.tkFit = tickerFit(T.s.s, fs, T.sp.tkAvail, T.sp.floor); applyTicker(T.tkEl, T.tkFit); });
  });
  G.tiles.forEach(T => { if (T.plate) readTilePlate(T); });
  G.tiles.forEach(T => { if (T.plate) finishTile(T); });
}

/* ================= D: trade tickets (the prize) =================
   Every level and price printed here comes from the analyzed adapter data. The 5-minute candles are derived in this module
   from the model's 1-minute path plus a deterministic, per-symbol micro-structure: consolidation, the order-block
   base candle (range == the OB zone exactly), a displacement that leaves a fair-value gap, and a pullback that wicks
   into the block and is rejected, closing exactly on the LTP. */
let C5N = 75;                               // 09:15 -> 15:30 in 5-minute candles
const TK_PITCH = 3.7;                         // design px per candle (3px body + gap)
const TKF = { val: 11, lab: 8, hard: 9.4 };   // real-px floors: decision values, labels, last resort

function candles5(s) {
  if (s._c5) return s._c5;
  if (s.x && s.x.k) return (s._c5 = obCandles(s));
  const L = s.L, side = s.side, A = s.ATR, N = C5N, r = rng(s.s, 'c5');
  const zl = L.obLo, zh = L.obHi, zr = zh - zl;
  // side units: 0 = far edge of the block, 1 = near edge, larger = further in the trade direction
  const V = p => side > 0 ? (p - zl) / zr : (zh - p) / zr;
  const U = v => side > 0 ? zl + v * zr : zh - v * zr;
  const kB = 3 * s.kOB + 2;                                   // OB base: last opposite candle before the displacement
  const kub = clamp(Math.floor(s.ub * NT / 5), 4, kB - 14);   // morning breakout candle
  const vL = V(s.l);
  const c = new Float64Array(N), o = new Float64Array(N), hv = new Float64Array(N), lv = new Float64Array(N);
  for (let k = 0; k < N; k++) c[k] = V(s.C[5 * k + 5]);
  // micro-structure: a momentum random walk (swings, runs, pullbacks), bridged back onto the model path at the
  // segment ends so the day's structure and every anchor stay exact; plus a little candle-to-candle chop
  const sg = 0.078 * A / zr, e = new Float64Array(N); let m = 0;
  for (let k = 0; k < N; k++) { m = 0.28 * m + gauss(r) * sg; e[k] = m; }
  const bridgeSeg = (a, b, amp) => { if (b - a < 3) return; let w = 0; const W = []; for (let k = a; k <= b; k++) { w += e[k]; W.push(w); } for (let k = a; k <= b; k++) { const f = (k - a) / (b - a); c[k] += amp(k) * (W[k - a] - (f * W[b - a])); } };
  const soft = k => (k === kub || k === kub + 1) ? .45 : 1;
  bridgeSeg(0, kB - 3, soft); bridgeSeg(kB + 3, N - 1, k => k <= kB + 5 ? .5 : 1);
  for (let k = 1; k < N - 1; k++) if (k < kB - 3 || k > kB + 3) c[k] += gauss(r) * 0.03 * A / zr;
  // base: tight consolidation inside the zone, then the OB candle spanning it exactly
  c[kB - 3] = clamp(c[kB - 3], 0.62, 1.3);
  c[kB - 2] = 0.58 + 0.14 * r(); c[kB - 1] = 0.76 + 0.08 * r(); c[kB] = 0.22 + 0.08 * r();
  // displacement away from the block (leaves a fair-value gap above it)
  c[kB + 1] = 1.30 + 0.08 * r(); c[kB + 2] = 1.70 + 0.08 * r();
  c[kB + 3] = Math.max(c[kB + 3], 1.92 + 0.06 * r()); c[kB + 4] = Math.max(c[kB + 4], 2.02 + 0.08 * r());
  // retest: the pullback wicks into the top of the block and is rejected; close == LTP
  const kd = N - 1 - (2 + Math.floor(r() * 3));
  const ka = Math.max(kB + 5, kd - 4), vd = 1.38 + 0.1 * r();
  for (let k = kB + 3; k < ka; k++) c[k] = Math.max(c[k], 1.55 + 0.1 * r());
  for (let k = ka + 1; k <= kd; k++) c[k] = lerp(c[ka], vd, (k - ka) / (kd - ka)) + (k < kd ? (r() - .5) * .1 : 0);
  for (let k = kd + 1; k < N; k++) c[k] = Math.max(1.32, lerp(vd, vL, (k - kd) / (N - 1 - kd)) + (k < N - 1 ? (r() - .5) * .08 : 0));
  c[N - 1] = vL;
  o[0] = V(s.O[1]); for (let k = 1; k < N; k++) o[k] = c[k - 1];
  const sw = 0.06 * A / zr;
  for (let k = 0; k < N; k++) {
    const b = Math.abs(c[k] - o[k]);
    let up = Math.abs(gauss(r)) * sw * (0.45 + r()) + b * 0.18 * r(), dn = Math.abs(gauss(r)) * sw * (0.45 + r()) + b * 0.18 * r();
    if (r() < .08) up *= 2.4; if (r() < .08) dn *= 2.4;
    hv[k] = Math.max(o[k], c[k]) + up; lv[k] = Math.min(o[k], c[k]) - dn;
  }
  for (let k = Math.max(0, kB - 6); k < kB; k++) lv[k] = Math.max(lv[k], 0.05 + 0.05 * r());   // the block low is the sweep
  hv[kB - 2] = Math.min(hv[kB - 2], 0.96); hv[kB - 1] = Math.min(hv[kB - 1], 0.99);
  hv[kB] = 1; lv[kB] = 0;
  lv[kB + 1] = clamp(lv[kB + 1], 0.08, o[kB + 1]);
  lv[kB + 2] = clamp(lv[kB + 2], 1.13 + 0.05 * r(), Math.min(o[kB + 2], c[kB + 2]));      // fair-value gap = [1, lv(kB+2)]
  for (let k = kB + 3; k < N; k++) if (k !== kd) lv[k] = Math.max(lv[k], k < kd ? 1.24 : 1.2);
  lv[kd] = 0.9 + 0.07 * r();                                                                // tags the block
  const out = { o: [], h: [], l: [], c: [], vol: [], kB, kub, kd, kO: -1 };
  for (let k = 0; k < N; k++) {
    out.o.push(U(o[k])); out.c.push(U(c[k]));
    if (side > 0) { out.h.push(U(hv[k])); out.l.push(U(lv[k])); } else { out.h.push(U(lv[k])); out.l.push(U(hv[k])); }
    let v = 0; for (let t = 5 * k + 1; t <= 5 * k + 5; t++) v += s.V[t];
    out.vol.push(v * (1 + 2.2 * Math.abs(c[k] - o[k]) * zr / A));
  }
  out.c[N - 1] = s.l; out.h[kB] = zh; out.l[kB] = zl;
  out.fvg = [U(1), U(lv[kB + 2])].sort((a, b) => a - b);
  for (let k = kub; k >= Math.max(0, kub - 8); k--) if (c[k] < o[k]) { out.kO = k; break; }
  s._c5 = out;
  return out;
}
/* chip column spec: all four chips share one width so the column reads as a price axis.
   Decision values: >= 12px design and >= 11.2px real; keys >= 9px design and >= 9px real, full opacity.
   The four chips (plus 1px gaps) must always fit inside the chart: if the chart is short, the chips shrink
   to fit rather than spill below it. */
function chipSpec(s, T, compact, chartH) {
  const L = s.L, inv = 1 / (S.s || 1);
  let fs = Math.max(compact ? 11.5 : 12, 11.2 * inv), pfs = Math.max(9, 9 * inv);
  let h = Math.ceil(fs + 4);
  const hMax = chartH ? Math.floor((chartH - 5) / 4) : h;
  if (h > hMax) { h = hMax; fs = Math.min(fs, h - 3); }
  pfs = Math.min(pfs, fs * 0.8);
  const mx = L?Math.max(...[L.T2, L.T1, L.E, L.SL].map(p => inr(p).length)):0;
  const pw = Math.ceil(pfs * 1.5);
  return { fs, pfs, pw, w: Math.ceil(10 + pw + 3 + mx * 0.6 * fs * 0.98), h };
}
function chartGeom(s, cw, ch, opt) {
  const L = s.L, C = candles5(s);
  const vpW = opt.vp ? (opt.vpW || 20) : 0, x0 = vpW ? vpW + 4 : 3;
  const gutX = cw - opt.gutW, nowX = Math.round(gutX - opt.projW), area = nowX - 3 - x0;
  const nFit = clamp(Math.floor(area / TK_PITCH), Math.min(36,C5N), C5N);
  let k0 = C5N - nFit;
  // never open the chart on the breakout candle: show a proper consolidation first, or start after it
  if (C.kub + 2 >= k0 && C.kub - k0 < 6) { const alt = Math.max(0, C.kub - 6); k0 = area / (C5N - alt) >= 3.4 ? alt : Math.min(C.kub + 3, Math.max(0,C5N - 36)); }
  if (C.real) k0 = C.off;
  const n = C5N - k0, pitch = area / (C.real ? Math.max(n, 24) : n), xs = C.real ? x0 + area - n * pitch : x0;
  let lo = Math.min(L.SL, L.T2), hi = Math.max(L.SL, L.T2);
  for (let k = k0; k < C5N; k++) { lo = Math.min(lo, C.l[k]); hi = Math.max(hi, C.h[k]); }
  const rg = hi - lo, pmin = lo - rg * 0.02, pmax = hi + rg * 0.02;
  const cp = opt.chip ? opt.chip.h / 2 + 1 : 3;
  const yT = Math.max(opt.padT || 3, cp), yB = ch - Math.max(opt.padB || 3, cp);
  const y = p => yT + (pmax - p) / (pmax - pmin) * (yB - yT);
  const xl = k => xs + (k - k0) * pitch;
  return { cw, ch, vpW, x0, gutX, nowX, projW: opt.projW, k0, n, pitch, pmin, pmax, yT, yB, y, xl, xc: k => xl(k) + pitch / 2, xt: t => xs + (t / 5 - k0) * pitch, C };
}
function drawChartCanvas(ctx, s, g, opt) {
  const L = s.L, side = s.side, rgb = SC[side], hot = SCHOT[side], C = g.C, K = opt.k || 1, T = opt.T || 1;
  const { cw, ch, y, x0, nowX, gutX, k0, pitch } = g;
  const sn = v => Math.round(v * K) / K, px = 1 / K, hair = Math.max(1, Math.round(K)) / K;
  ctx.clearRect(0, 0, cw, ch);
  // grid
  ctx.fillStyle = 'rgba(255,255,255,.035)';
  for (let i = 1; i < 5; i++) ctx.fillRect(x0, sn(g.yT + (g.yB - g.yT) * i / 5), gutX - x0, hair);
  for (let m = 45; m < 375; m += 60) {
    const k = C.real ? C.off + m / C.iv : m / 5; if (k <= k0) continue; const X = sn(g.xl(k)); if (X > nowX - 6) continue;
    ctx.fillStyle = 'rgba(255,255,255,.04)'; ctx.fillRect(X, 0, hair, ch);
    if (opt.timeAxis && X - x0 > 14 && nowX - X > 16 && (!C.real || ((m - 45) / 60) % Math.max(1, Math.ceil((opt.stack ? 38 : 28) / (60 / C.iv * pitch))) === 0)) { ctx.font = `500 ${opt.stack ? 10 : 7.5 * T}px ${FONT_NUM}`; ctx.fillStyle = 'rgba(122,138,160,.75)'; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom'; ctx.fillText(C.real ? fmtMin(obOpenMin() + m) : hhmm(m), X, ch - 1); }
  }
  // projection tint
  const pg = ctx.createLinearGradient(nowX, 0, gutX, 0); pg.addColorStop(0, `rgba(${rgb},.07)`); pg.addColorStop(1, `rgba(${rgb},.015)`);
  ctx.fillStyle = pg; ctx.fillRect(nowX, 0, cw - nowX, ch);
  // visible-range volume profile (hero)
  if (g.vpW) {
    const nb = clamp(Math.round((g.yB - g.yT) / 5.4), 16, 32), bins = new Float64Array(nb);
    const bi = p => (g.pmax - p) / (g.pmax - g.pmin) * nb;
    for (let k = k0; k < C5N; k++) {
      const a = bi(C.h[k]), b = bi(C.l[k]), span = Math.max(b - a, 1e-6);
      for (let j = Math.max(0, Math.floor(a)); j <= Math.min(nb - 1, Math.floor(b)); j++) { const ov = Math.min(b, j + 1) - Math.max(a, j); if (ov > 0) bins[j] += C.vol[k] * ov / span; }
    }
    let mx = 0, poc = 0, tot = 0; for (let j = 0; j < nb; j++) { tot += bins[j]; if (bins[j] > mx) { mx = bins[j]; poc = j; } }
    const va = new Set([poc]); let acc = bins[poc], lo = poc, hi = poc;
    while (acc < 0.7 * tot && (lo > 0 || hi < nb - 1)) { const a = lo > 0 ? bins[lo - 1] : -1, b = hi < nb - 1 ? bins[hi + 1] : -1; if (a >= b) { lo--; va.add(lo); acc += a; } else { hi++; va.add(hi); acc += b; } }
    const bh = (g.yB - g.yT) / nb;
    for (let j = 0; j < nb; j++) {
      if (!bins[j]) continue; const yy = sn(g.yT + j * bh + .5), hh = Math.max(px, sn(bh - 1.2)), len = Math.max(1, bins[j] / mx * (g.vpW - 1));
      if (j === poc) {
        ctx.save(); ctx.shadowColor = `rgba(${rgb},.9)`; ctx.shadowBlur = 5 * K; ctx.fillStyle = `rgba(${hot},.92)`; ctx.fillRect(0, yy, len, hh); ctx.restore();
        ctx.fillStyle = `rgba(${hot},.16)`; ctx.fillRect(x0, sn(yy + hh / 2), nowX - x0, hair);          // naked POC line
      }
      else { ctx.fillStyle = `rgba(${rgb},${va.has(j) ? .5 : .2})`; ctx.fillRect(0, yy, len, hh); }
    }
    ctx.fillStyle = 'rgba(255,255,255,.07)'; ctx.fillRect(sn(g.vpW + 1.5), g.yT, hair, g.yB - g.yT);
  }
  // origin OB (older, dim): the base of the morning breakout
  if (C.kO >= k0) {
    const xa = sn(g.xl(C.kO)), ya = sn(y(C.h[C.kO])), yb = sn(y(C.l[C.kO]));
    ctx.fillStyle = `rgba(${rgb},.06)`; ctx.fillRect(xa, ya, nowX - xa, Math.max(2, yb - ya));
    ctx.setLineDash([3, 3]); ctx.strokeStyle = `rgba(${rgb},.32)`; ctx.lineWidth = px; ctx.strokeRect(xa + px / 2, ya + px / 2, nowX - xa - px, Math.max(2, yb - ya) - px); ctx.setLineDash([]);
  }
  // opposing zone (explains T2), faint, in the projection
  { const ya = y(Math.max(L.oppLo, L.oppHi)), yb = y(Math.min(L.oppLo, L.oppHi)); ctx.fillStyle = `rgba(${SC[-side]},.06)`; ctx.fillRect(nowX, ya, gutX - nowX, yb - ya); }
  // fair-value gap left by the displacement, open until the retest fills it
  { const xa = sn(g.xl(C.kF >= 0 ? C.kF : C.kB + 1)), xb = sn(g.xl(C.kd) + pitch / 2), ya = sn(y(C.fvg[1])), yb = sn(y(C.fvg[0]));
    if (yb - ya >= 1) { ctx.fillStyle = 'rgba(111,163,255,.11)'; ctx.fillRect(xa, ya, xb - xa, yb - ya); ctx.setLineDash([1, 2]); ctx.strokeStyle = 'rgba(111,163,255,.6)'; ctx.lineWidth = px; ctx.strokeRect(xa + px / 2, ya + px / 2, xb - xa - px, yb - ya - px); ctx.setLineDash([]); } }
  // faint level guides across the candle area
  const guide = (p, col, dash) => { const Y = sn(y(p)) + px / 2; ctx.strokeStyle = col; ctx.setLineDash(dash); ctx.lineWidth = px; ctx.beginPath(); ctx.moveTo(x0, Y); ctx.lineTo(nowX, Y); ctx.stroke(); ctx.setLineDash([]); };
  if (C.hist) obHistory(ctx, s, g, K);
  else { guide(L.T2, `rgba(${rgb},.16)`, [2, 4]); guide(L.T1, `rgba(${rgb},.11)`, [1, 4]); guide(L.SL, 'rgba(255,176,32,.16)', [4, 3]); }
  // VWAP (clipped to the price area so it never runs through the time axis)
  ctx.save(); ctx.beginPath(); ctx.rect(x0, g.yT, nowX - x0, g.yB - g.yT); ctx.clip();
  ctx.strokeStyle = 'rgba(111,163,255,.72)'; ctx.setLineDash([3, 2]); ctx.lineWidth = Math.max(px, 1); ctx.beginPath();
  let first = true; for (let t = 5 * k0 + 1; t <= NT; t += 2) { const X = g.xt(t), Y = y(s.vwap[t]); first ? ctx.moveTo(X, Y) : ctx.lineTo(X, Y); first = false; }
  ctx.lineTo(nowX - 2, y(s.vwap[NT])); ctx.stroke(); ctx.setLineDash([]); ctx.restore();
  if (opt.vwapTag) {
    // label the VWAP line where it is clear of candles, the block, the legend and the time axis
    const vfs = opt.stack ? 10 : 7.5 * T; ctx.font = `600 ${vfs}px ${FONT_NUM}`; const txt = 'VWAP ' + inr(s.vwap[NT]), tw = ctx.measureText(txt).width, th = vfs;
    const obA = y(L.obHi), obB = y(L.obLo), xOB = g.xl(C.kB), lgW = opt.legendW || 0, lgH = 27 * T;
    const hit = (xa, xb, ya, yb) => {
      if (ya < 1 || yb > g.yB - 1) return true;
      if (xb > xOB - 2 && ya < obB + 2 && yb > obA - 2) return true;
      if (lgW && xa < x0 + 3 + lgW + 4 && (side > 0 ? ya < 3 + lgH + 3 : yb > g.yB - lgH - 3)) return true;
      if (g.labs && g.labs.some(r => xa < r.x + r.w + 2 && xb > r.x - 2 && ya < r.y + r.h + 1 && yb > r.y - 1)) return true;
      for (let k = Math.max(k0, Math.floor(k0 + (xa - g.xl(k0)) / pitch) - 1); k < C5N && g.xl(k) < xb + 1; k++) if (y(C.h[k]) < yb + 2 && y(C.l[k]) > ya - 2) return true;
      return false;
    };
    let spot = null;
    for (let xr = nowX - 4; xr > x0 + tw + 6 && !spot; xr -= 5) {
      const t = clamp(Math.round((xr - tw / 2 - g.xl(k0)) / pitch * 5 + 5 * k0), 1, NT), Y = y(s.vwap[t]);
      for (const up of side > 0 ? [false, true] : [true, false]) { const ya = up ? Y - 3 - th : Y + 3; if (!hit(xr - tw, xr, ya, ya + th)) { spot = [xr, ya]; break; } }
    }
    if (spot) { ctx.textAlign = 'right'; ctx.textBaseline = 'top'; ctx.fillStyle = 'rgba(4,7,11,.55)'; ctx.fillRect(spot[0] - tw - 2, spot[1] - 1, tw + 4, th + 2); ctx.fillStyle = 'rgba(111,163,255,.95)'; ctx.fillText(txt, spot[0], spot[1]); }
  }
  // depth under the tape: soft side-tinted area below (BUY) / above (SELL) the closes
  { ctx.save(); ctx.beginPath(); const base = side > 0 ? g.yB : g.yT;
    for (let k = k0; k < C5N; k++) { const X = g.xc(k), Y = y(C.c[k]); k === k0 ? ctx.moveTo(X, Y) : ctx.lineTo(X, Y); }
    ctx.lineTo(nowX, y(s.l)); ctx.lineTo(nowX, base); ctx.lineTo(g.xc(k0), base); ctx.closePath();
    const ga = ctx.createLinearGradient(0, side > 0 ? g.yT : g.yB, 0, base); ga.addColorStop(0, `rgba(${rgb},.20)`); ga.addColorStop(1, `rgba(${rgb},.02)`);
    ctx.fillStyle = ga; ctx.fill(); ctx.restore(); }
  // candles: monochrome (trend = side colour, counter-trend = slate)
  const bw = Math.min(pitch - 0.5, Math.max(3, pitch * 0.78));
  for (let k = k0; k < C5N; k++) {
    const o = C.o[k], c = C.c[k], up = c >= o, trend = side > 0 ? up : !up;
    const xL = g.xl(k) + (pitch - bw) / 2;
    const bx0 = sn(xL), bx1 = Math.max(bx0 + px, sn(xL + bw)), wx = sn(xL + bw / 2 - hair / 2);
    ctx.fillStyle = trend ? `rgba(${rgb},.8)` : 'rgba(118,130,154,.85)';
    const yh = y(C.h[k]), yl = y(C.l[k]); ctx.fillRect(wx, yh, hair, Math.max(px, yl - yh));
    const yt = sn(y(Math.max(o, c))), yb = Math.max(yt + px, sn(y(Math.min(o, c))));
    ctx.fillStyle = trend ? `rgb(${rgb})` : '#56627A'; ctx.fillRect(bx0, yt, bx1 - bx0, yb - yt);
    if (k === C.kB) { ctx.strokeStyle = 'rgba(255,255,255,.75)'; ctx.lineWidth = px; ctx.strokeRect(bx0 - 1.5 + px / 2, sn(yh) - 1.5 + px / 2, bx1 - bx0 + 3 - px, sn(yl) - sn(yh) + 3 - px); }
  }
  // price-axis hairline at the chip column
  ctx.fillStyle = 'rgba(255,255,255,.06)'; ctx.fillRect(sn(gutX - 1), 2, hair, ch - 4);
  // NOW
  ctx.strokeStyle = 'rgba(255,255,255,.42)'; ctx.lineWidth = px; ctx.setLineDash([1, 2]); ctx.beginPath(); ctx.moveTo(nowX + px / 2, 0); ctx.lineTo(nowX + px / 2, ch); ctx.stroke(); ctx.setLineDash([]);
}
function buildChart(parent, s, cw, ch, opt) {
  if(!s.L){const box=el('div','chart awaiting-chart',parent);css(box,{left:opt.x,top:opt.y,width:cw,height:ch});const plot=window.OrderbookUI.priceCandles(s.local,{width:cw,height:ch,fontSize:opt.stack?10:Math.max(9.5,9/(S.s||1))});box.innerHTML=plot.markup;return {box,g:plot};}
  const L = s.L, side = s.side, rgb = SC[side], T = opt.T || 1, cs = opt.chip;
  const box = el('div', 'chart', parent); css(box, { left: opt.x, top: opt.y, width: cw, height: ch });
  if (candles5(s).hist) opt = Object.assign({}, opt, { gutW: 2 });   // levels are labelled where they were marked, not stacked at the end
  const g = chartGeom(s, cw, ch, opt), C = g.C, y = g.y;
  opt.legendW = Math.min(g.nowX - 8 - g.x0, (8 + `OI +00.0% · Δ ${lakh(s.delta)}`.length * 0.6 * 9.5 * T));
  if(C.hist){g.labs=obPlaceLabels(s,g,opt);if(opt.mids)obPlaceMids(s,g,opt);const tagY=y(L.obHi),tagH=Math.max(12,y(L.obLo)-tagY),tagX=g.xl(C.kB+2);g.labs=window.OrderbookUI.layoutLabels(g.labs.map(l=>({...l,priority:l.k==='E'?0:l.k==='SL'?1:l.k==='M'?4:2})),{width:cw,height:g.yB,padding:3,gap:3,obstacles:[{x:g.nowX-8,y:y(s.l)-8,w:16,h:16},{x:tagX,y:tagY,w:24,h:Math.min(18,tagH)}]});}   // popups: the levels in between too
  const { cv, ctx } = localCanvas(box, cw, ch, opt.k, ''); drawChartCanvas(ctx, s, g, opt);
  cv.className = 'cc';cv._themeDraw=()=>drawChartCanvas(ctx,s,g,opt);if(window.OrderbookChartInspection){window.OrderbookChartInspection.register(box,Array.from({length:g.n},(_,i)=>{const k=g.k0+i;return [g.xc(k),g.y(C.c[k]),s.s+' · '+(C.real?'Five-minute':'Sample')+' candle '+(i+1)+' · O '+inr(C.o[k])+' H '+inr(C.h[k])+' L '+inr(C.l[k])+' C '+inr(C.c[k])];}), 'x',{present:sample=>presentCompactReadout(s,sample)});box.setAttribute('aria-label',s.s+' candle chart; slide or use arrow keys to inspect');box.style.pointerEvents='auto';}
  // active OB: sits on the base candle, extends right through NOW to the chart edge
  const xa = Math.round(g.xl(C.kB) + (g.pitch - Math.min(g.pitch - 0.5, Math.max(3, g.pitch * 0.78))) / 2) - 2;
  const obT = y(L.obHi), obH = Math.max(3, y(L.obLo) - obT);
  const ob = el('div', 'ov ob', box); css(ob, { left: xa, top: obT, width: cw - xa, height: obH });
  const tg = el('div', 't', ob, 'OB'); const tgX = Math.round(g.xl(C.kB + 2) - xa + 2), tfs = Math.min((opt.stack || S.stacked) ? 10 : 7.5 * T, obH - 2.5);
  if (tfs >= ((opt.stack || S.stacked) ? 10 : Math.max(6.5, 7.5 * T * 0.9))) css(tg, { left: tgX, top: Math.max(0.5, (obH - tfs) / 2 - 0.5), fontSize: tfs + 'px' });
  else css(tg, side > 0 ? { left: tgX, top: obH + 2 } : { left: tgX, top: -7.5 * T - 2 });
  // resting liquidity (Bookmap) inside the block, anchored at the chip column
  // resting liquidity still sitting in the block (Bookmap lines), ending at NOW
  const rr = rng(s.s, 'rest'), nRest = clamp(Math.floor(obH / 3.4), 2, 5), span = g.nowX - g.xl(C.kB + 2);
  for (let i = 0; i < nRest; i++) {
    const b = el('div', 'ov rl', box); const yy = obT + obH * (i + 0.5) / nRest;
    css(b, { top: Math.round(yy - 1), right: cw - g.nowX + 1, width: Math.round((0.3 + 0.6 * rr()) * span) });
    b.style.animationDuration = (700 + rr() * 700) + 'ms'; b.style.setProperty('--hot', SCHOT[side]);
  }
  // position tool (hero): reward box E -> T2, risk box E -> SL (amber)
  const pX = g.nowX + 3, pW = g.gutX - 3 - pX;
  if (opt.pos && pW >= 12) {
    const rw = el('div', 'ov pos', box); const ya = y(Math.max(L.E, L.T2)), yb = y(Math.min(L.E, L.T2));
    css(rw, { left: pX, top: ya, width: pW, height: yb - ya, background: `rgba(${rgb},.15)`, borderColor: `rgba(${rgb},.6)` });
    const lfs = (opt.stack || S.stacked) ? 10 : Math.max(9, 9 / S.s), rtxt = L.rr.toFixed(1) + 'R';
    if (rtxt.length * 0.6 * lfs <= pW - 2 && yb - ya >= lfs + 6) { const lab = el('div', 'rtag', rw, rtxt); css(lab, { fontSize: lfs + 'px', top: side > 0 ? 3 : 'auto', bottom: side > 0 ? 'auto' : 3 }); }
    const rk = el('div', 'ov pos', box); const ra = y(Math.max(L.E, L.SL)), rb = y(Math.min(L.E, L.SL));
    css(rk, { left: pX, top: ra, width: pW, height: rb - ra, background: 'rgba(255,176,32,.13)', borderColor: 'rgba(255,176,32,.55)' });
  }
  // chips: dodged >= 14px apart in a fixed right column; leaders where displaced
  const CH = cs.h, SP = CH + (4 * CH + 7 <= ch ? 2 : 1);
  const items = [['T2', L.T2], ['T1', L.T1], ['E', L.E], ['SL', L.SL]].map(([k, p]) => ({ k, p, ty: y(p), y: y(p) })).sort((a, b) => a.ty - b.ty);
  for (let it = 0; it < 60; it++) for (let i = 1; i < items.length; i++) { const d = items[i].y - items[i - 1].y; if (d < SP) { const p = (SP - d) / 2; items[i - 1].y -= p; items[i].y += p; } }
  const minY = CH / 2 + 1, maxY = ch - CH / 2 - 1;
  items.forEach(o => o.y = clamp(o.y, minY, maxY));
  for (let i = 1; i < items.length; i++) items[i].y = Math.max(items[i].y, items[i - 1].y + SP);
  items[3].y = Math.min(items[3].y, maxY); for (let i = 2; i >= 0; i--) items[i].y = Math.min(items[i].y, items[i + 1].y - SP);
  items[0].y = Math.max(items[0].y, minY); for (let i = 1; i < items.length; i++) items[i].y = Math.max(items[i].y, items[i - 1].y + SP);
  // never spill: if the stack still runs past the chart bottom, lift the whole stack
  const over = items[3].y - maxY; if (over > 0) items.forEach(o => o.y -= over);
  items.forEach(o => o.y = C.hist ? o.ty : Math.round(o.y));
  // level lines + entry band + leaders (one svg, revealed with the levels)
  const X0 = g.nowX, X1 = g.gutX - 2, cL = g.gutX + 1, st = { T2: `stroke="rgb(${rgb})"`, T1: `stroke="rgba(${SCHI[side]},.9)" stroke-dasharray="1 2"`, SL: 'stroke="rgba(255,176,32,.95)" stroke-dasharray="4 3"', E: 'stroke="rgba(255,255,255,.7)"' };
  const yA = Math.round(y(L.eHi)), yB = Math.round(y(L.eLo));
  let sv = `<svg width="${cw}" height="${ch}" viewBox="0 0 ${cw} ${ch}"><rect x="${X0}" y="${yA}" width="${X1 - X0}" height="${Math.max(1, yB - yA)}" fill="rgba(255,255,255,.10)"/>` +
    `<path d="M${X0} ${yA + .5}H${X1}M${X0} ${yB - .5}H${X1}" stroke="rgba(255,255,255,.55)" stroke-width="1" fill="none"/>`;
  items.forEach(o => {
    const Y = Math.round(o.ty) + .5, moved = Math.abs(o.y - o.ty) > 1.5, xe = moved ? X1 - 5 : cL;
    if (o.k !== 'E') sv += `<path d="M${X0} ${Y}H${xe}" ${st[o.k]} stroke-width="1" fill="none"/>`;
    if (moved) sv += `<path d="M${o.k === 'E' ? X1 - 9 : xe} ${Y}${o.k === 'E' ? 'H' + (X1 - 5) : ''}L${cL} ${o.y + .5}" stroke="${o.k === 'SL' ? 'rgba(255,176,32,.8)' : o.k === 'E' ? 'rgba(255,255,255,.7)' : `rgba(${SCHI[side]},.75)`}" stroke-width="1" fill="none"/>`;
  });
  if (g.labs) sv += obLeaders(g, side);
  const lv = el('div', 'ov lvl lvs', box, sv + '</svg>'); css(lv, { left: 0, top: 0, width: cw, height: ch });
  const chipEls = [];
  if (g.labs) obLabels(box, g);
  (C.hist ? [] : items).forEach(o => {
    const c = el('div', `chip2 ov k-${o.k}`, box, `<b style="font-size:${cs.pfs}px;width:${cs.pw}px">${obLv(o.k, side)}</b><span>${inr(o.p)}</span>`);
    css(c, { top: o.y - CH / 2, height: CH, width: cs.w, right: 1, fontSize: cs.fs + 'px', lineHeight: (CH - 2) + 'px' });
    chipEls.push(c);
  });
  // last price
  const lp = el('div', 'ov lp', box); css(lp, { left: g.nowX, top: y(s.l) }); lp.style.setProperty('--hot', SCHOT[side]);
  // legend: build-up chip over OI / delta, in the empty left corner (top for BUY, bottom for SELL)
  if (opt.legend) {
    const lg = el('div', 'ovl lg2', box, opt.legend); const lx = g.x0 + 3;
    css(lg, { left: lx, maxWidth: g.nowX - 5 - lx, top: side > 0 ? 3 : 'auto', bottom: side > 0 ? 'auto' : (opt.padB || 3) });
    const lOver = () => lg.scrollWidth > lg.clientWidth + 0.5; let gd = 30;
    while (lOver() && gd--) { let ch = false; lg.querySelectorAll('.buc,.oi').forEach(e => { const f = parseFloat(e.style.fontSize); const mn = 9 / (opt.stack ? 1 : S.s); if (f > mn) { e.style.fontSize = Math.max(mn, f - 0.25) + 'px'; ch = true; } }); if (!ch) break; }
    if (lOver()) { const dl = lg.querySelector('.dl'); if (dl) dl.style.display = 'none'; }   // never clip: drop the Δ part first
  }
  return { box, cv, ob, g, chipEls };
}
function ringSVG(size, stroke, val, rgb) {
  const r = (size - stroke) / 2, C = 2 * Math.PI * r;
  return `<svg width="${size}" height="${size}"><circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="rgba(255,255,255,.09)" stroke-width="${stroke}"/><circle class="fg" cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="rgb(${rgb})" stroke-width="${stroke}" stroke-linecap="round" stroke-dasharray="${C.toFixed(2)}" stroke-dashoffset="${(C * (1 - val / 100)).toFixed(2)}" data-c="${C.toFixed(2)}" data-v="${val}" style="filter:drop-shadow(0 0 3px rgba(${rgb},.8))"/></svg>`;
}
function drawRail(ctx, s, w, h, g, ch0, ch1) {
  const rgb = SC[s.side]; const r = rng(s.s, 'rail');
  const bias = 0.5 + 0.45 * Math.tanh(s.c / 2); const n = clamp(Math.round((h - 12) / 12), 8, 20); const pitch = (h - 12) / n;
  const pOf = yy => g.pmax - (yy - ch0 - g.yT) / (g.yB - g.yT) * (g.pmax - g.pmin);
  for (let k = 0; k < n; k++) {
    const yy = 6 + k * pitch + pitch / 2; const p = pOf(yy), pr = (g.pmax - g.pmin) / (g.yB - g.yT) * pitch * .5;
    const inOB = !!s.L && p >= s.L.obLo - pr && p <= s.L.obHi + pr;
    const a = inOB ? 1 : .38; const L = 0.35 + 0.65 * r();
    const bid = (w - 2) * L * bias, ask = (w - 2) * L * (1 - bias);
    ctx.fillStyle = `rgba(25,229,140,${a})`; ctx.fillRect(0, yy - 1.5, bid, 3);
    ctx.fillStyle = `rgba(255,59,92,${a})`; ctx.fillRect(w - ask, yy - 1.5, ask, 3);
    if (inOB) { ctx.fillStyle = `rgba(${rgb},.18)`; ctx.fillRect(0, yy - pitch / 2, w, pitch); }
  }
}
/* entry range: always both full prices (a price never loses its leading digits) */
function tkRange(a, b) { return inr(a) + '–' + inr(b); }
const tkNP = t => t.replace(/([,.])/g, '<i class="np">$1</i>');
function stripHTML(s, o) {
  const L = s.L, V = t => o.np ? tkNP(t) : t;
  const g = (cls, k, v) => `<span class="g ${cls}">${k ? `<span class="k">${k}</span>` : ''}<span class="v">${V(v)}</span></span>`;
  const parts = [g('en', o.ek || 'ZONE', L?tkRange(L.eLo, L.eHi):'—'), g('sl', obLv('SL', s.side), L?inr(L.SL):'—'), g('t1', obLv('T1', s.side), L?inr(L.T1):'—'), g('t2', obLv('T2', s.side), L?inr(L.T2):'—'), g('rr', 'R:R', L?'1:'+L.rr.toFixed(1):'—')];
  if (o.two) return `<div class="lr">${parts[0]}${parts[1]}</div><div class="lr">${parts[2]}${parts[3]}${parts[4]}</div>`;
  return parts.join(o.sep ? '<span class="sp">·</span>' : '');
}
function planHTML(s, o) {
  const L = s.L, V = t => o.np ? tkNP(t) : t;
  const cell = (cls, k, v) => `<div class="pcell ${cls}"><div class="k">${k}</div><div class="v">${V(v)}</div></div>`;
  const K = [obLv('SL', s.side, !o.sk), 'ZONE', obLv('T1', s.side, !o.sk), obLv('T2', s.side, !o.sk)];
  return cell('sl', K[0], L?inr(L.SL):'—') + cell('en', K[1], L?tkRange(L.eLo, L.eHi):'—') + cell('t1', K[2], L?inr(L.T1):'—') + cell('t2', K[3], L?inr(L.T2):'—') +
    cell('rr' + (o.sk ? ' kabs' : ''), L?'RISK '+L.risk.toFixed(2)+'%':'RISK —', L?'1:'+L.rr.toFixed(1):'—');
}
/* one-line level strip (#2/#3): values shrink to the real-px floor, then the ENTRY key shortens to E, the
   separators go, punctuation tightens; if it still does not fit it becomes two rows (ENTRY + SL / T1 + T2 + R:R).
   A price is never elided and the R:R key is never dropped. Returns the chosen mode. */
function fitStrip(TK, ls) {
  const s = TK.s, stack = !!TK.stack, sc = stack ? 1 : S.s;
  const over = e => e.scrollWidth > e.clientWidth + 0.5;
  const shrink = (e, prop, min) => { let v = parseFloat(e.style.getPropertyValue(prop)); let g = 80; while (over(e) && v > min + 1e-3 && g--) { v = Math.max(min, v - 0.25); e.style.setProperty(prop, v + 'px'); } };
  const v0 = +ls.dataset.vfs, l0 = +ls.dataset.lfs, fl = Math.min(v0, Math.max(TK.pick && ls.closest('.compact') ? 11.5 : 12, TKF.val / sc));
  const o = { sep: true, np: false, two: false, ek: 'ZONE' };
  ls.classList.remove('two', 'nosep'); ls.style.setProperty('--vfs', v0 + 'px'); ls.style.setProperty('--lfs', l0 + 'px');
  const render = () => { ls.innerHTML = stripHTML(s, o); ls.classList.toggle('nosep', !o.sep); ls.classList.toggle('two', o.two); };
  render(); shrink(ls, '--vfs', fl);
  for (const [k, v] of [['ek', 'Z'], ['sep', false], ['np', true]]) { if (!over(ls)) break; o[k] = v; render(); shrink(ls, '--vfs', fl); }
  if (over(ls)) {
    Object.assign(o, { two: true, sep: false, np: false, ek: 'ZONE' }); ls.style.setProperty('--vfs', v0 + 'px'); render(); shrink(ls, '--vfs', fl);
    if (over(ls)) { o.ek = 'E'; render(); shrink(ls, '--vfs', fl); }
    if (over(ls)) { o.np = true; render(); shrink(ls, '--vfs', fl); }
  }
  if (over(ls)) { shrink(ls, '--lfs', Math.min(l0, 9 / sc)); shrink(ls, '--vfs', Math.min(v0, TKF.hard / sc)); }
  ls.classList.toggle('tight', over(ls));
  ls.dataset.fit = o.two ? 'two' : 'one';
  return o;
}
function fitLevels(TK) {
  const d = TK.el, s = TK.s, stack = !!TK.stack, sc = stack ? 1 : S.s;
  const over = e => e.scrollWidth > e.clientWidth + 0.5;
  const shrink = (e, prop, min) => { let v = parseFloat(e.style.getPropertyValue(prop)); let g = 80; while (over(e) && v > min + 1e-3 && g--) { v = Math.max(min, v - 0.25); e.style.setProperty(prop, v + 'px'); } };
  const ls = d.querySelector('.lvlstrip');
  if (ls && !ls.dataset.fit) fitStrip(TK, ls);
  const pl = d.querySelector('.plan .cells');
  if (pl) {
    const o = { np: false };
    const v0 = +pl.parentNode.dataset.vfs, fl = Math.min(v0, Math.max(12, TKF.val / sc));
    pl.style.setProperty('--vfs', v0 + 'px');
    const render = () => { pl.innerHTML = planHTML(s, o); };
    render(); shrink(pl, '--vfs', fl);
    if (over(pl)) { o.sk = true; render(); shrink(pl, '--vfs', fl); }   // short keys (SL / ENTRY / T1 / T2) before any value shrinks
    if (over(pl)) { o.np = true; render(); shrink(pl, '--vfs', fl); }
    if (over(pl)) shrink(pl, '--vfs', Math.min(v0, TKF.hard / sc));
  }
}
function buildTicket(M, TK, parent, mode) {
  const s = TK.s, side = s.side, rgb = SC[side], L = s.L;
  const stack = mode === 'stack'; TK.stack = stack;
  // Font floors are in screen pixels, so choose the tall quote layout by displayed height too.
  const big=TK.pick===1&&(stack||TK.h*(S.s||1)>=176);const w=TK.w;let h=TK.h;
  const compact=!stack&&!big&&h<145;
  const T = stack ? 1 : S.tx;
  const kk = (stack ? 1 : S.s) * S.dpr;
  const d = el('div', `ticket ${side > 0 ? 'buy' : 'sell'} p${TK.pick}${big ? ' hero' : compact ? ' compact' : ' std'}`, parent);
  d.dataset.k = s.s;d.dataset.setupStatus=L?'confirmed':'awaiting';d.title=L?'Confirmed structural setup':'Current leader · awaiting order block'; if (!stack && s.s === M.buyPicks[0]?.s) d.setAttribute('data-hover-demo', '1');
  d.style.setProperty('--sc', rgb); d.style.setProperty('--hi', SCHI[side]); d.style.setProperty('--hot', SCHOT[side]);
  TK.el = d;
  el('div', 'gb', d);
  if (big) { el('div', 'sheen', d); el('div', 'spec', d); }
  const acc = el('div', 'acc', d); TK.acc = acc;
  const pad = big ? 12 : compact ? 8 : 10;
  const inv = stack ? 1 : 1 / (S.s || 1);
  const labFs = (stack || S.stacked) ? Math.max(10, (big ? 9.5 : 9) * T) : Math.max((big ? 9.5 : 9) * T, 9 * inv), valFs = Math.max((big ? 13.5 : compact ? 11.5 : 12) * T, (compact ? 10.8 : 11.2) * inv);
  const botIn = big ? 11 : compact ? 7 : 8;
  // #2/#3: the level strip is laid out (and fitted: one row or two) first; the chart takes what is left
  let ls = null, stripH;
  if (!big) {
    ls = el('div', 'lvlstrip', d); css(ls, { left: stack ? 30 : 32, width: stack ? w - 42 : w - 44 });
    ls.dataset.vfs = valFs; ls.dataset.lfs = labFs;
    fitStrip(TK, ls); stripH = Math.ceil(ls.offsetHeight) || Math.ceil(valFs * 1.3);
  } else stripH = Math.ceil(labFs + 5 + valFs + 8 + 6);
  let infoX, infoY, infoW, infoH, chartX, chartY, chartW, chartH, stripTop;
  if (!stack) {
    infoX = 32; infoW = Math.max(big ? 164 : 166,112/(S.s||1)); chartX = infoX + infoW + (big ? 6 : 8); chartW = w - 10 - chartX;
    stripTop = h - botIn - stripH;
    chartY = big ? pad : pad - 1; chartH = stripTop - (big ? 9 : 5) - chartY;
    infoY = pad - 1; infoH = chartH + 1;
    css(d, { left: TK.x, top: TK.y, width: w, height: h });
  } else {
    infoX = 30; infoW = w - 42; infoY = pad; infoH = big ? 140 : 90;
    chartX = 30; chartW = w - 42; chartY = infoY + infoH + 8; chartH = big ? 156 : 100;
    stripTop = chartY + chartH + 10;
    css(d, { position: 'relative', width: '100%', height: stripTop + 40 });
  }
  if (ls) css(ls, { top: stripTop });
  const mgS = big ? 32 : compact ? 22 : 26;
  const info = el('div', 'ab info', d); css(info, { left: infoX, top: infoY, width: infoW, height: infoH });
  const mg = `<div class="mg" style="width:${mgS}px;height:${mgS}px;font-size:${big ? 14 : compact ? 11 : 12}px;background:linear-gradient(135deg,${sideCol(side, 'Deep')},#0A0F17)">${monogram(s)}</div>`;
  // the verb is the loudest control on the card: 14px (hero) / 13px, never under 12px real
  const pillFs = Math.max(big ? 14 : 13, 12 * inv), pillH = Math.round(Math.max(pillFs * 1.62, big ? 30 : 26));
  const pill = `<div class="pill" style="height:${pillH}px;font-size:${pillFs.toFixed(2)}px">${side > 0 ? 'BULLISH' : 'BEARISH'}</div>`;
  const ringS = big ? 36 : compact ? 24 : 28;
  // conviction ring + confluence pips are one group (pips stacked beside the ring), identical in every mode
  const ring = `<div class="cgrp"><div class="cring" style="width:${ringS}px;height:${ringS}px">${ringSVG(ringS, big ? 3 : 2.5, s.conv, rgb)}<div class="rv" style="font-size:${Math.min(ringS * 0.5, Math.max((big ? 12 : compact ? 9.5 : 10.5) * Math.min(T, 1.25), 9 * inv)).toFixed(2)}px">${s.conv}</div></div><div class="pips v">${s.pips.map(x => `<i class="${x ? 'on' : ''}"></i>`).join('')}</div></div>`;
  const pips = '';
  const legend = `<span class="buc" style="font-size:${Math.max(8.5 * T, 9 * inv).toFixed(2)}px">${s.bu}</span><span class="oi" style="font-size:${Math.max(9.5 * T, 9.5 * inv).toFixed(2)}px">OI ${sgnStr(s.oi)}${Math.abs(s.oi).toFixed(1)}%<span class="dl"> · Δ ${lakh(s.delta)}</span></span>`;
  let html = '';
  if (big) {
    html += `<div class="rowa">${mg}<div class="idc"><div class="tkr" style="font-size:26px">${s.s}</div><div class="nm" style="font-size:${Math.max(10 * T, 9.5 * inv).toFixed(2)}px"><span class="nmn">${s.n}</span><span class="nms"> · ${s.sec}</span></div></div></div>`;
    html += `<div class="rowb">${pill}${ring}${pips}</div>`;
    html += `<div class="rowc"><div class="pc hero-pc" data-v="${s.c}" style="font-size:${stack ? 44 : 48}px">${pctStr(s.c)}</div></div>`;
    html += `<div class="rowd"><span class="ltp" style="font-size:${13 * T}px">₹${inr(s.l)}</span><span class="pts" style="font-size:${12 * T}px">${ptsStr(s.pts)}</span><span class="pctl" style="font-size:${((stack || S.stacked) ? 10 : Math.max(8.5 * T, 9 * inv)).toFixed(2)}px">P${(s.p * 100).toFixed(1)}</span></div>`;
  }else{
    html+=`<div class="rowa">${mg}<div class="tkr" style="font-size:20px" title="${s.s}">${s.s}</div>${ring}</div>`;
    html+=`<div class="rowb">${pill}<div class="pc" data-v="${s.c}" style="font-size:22px">${pctStr(s.c)}</div></div>`;
    html+=`<div class="rowc quote-row"><span class="ltp" style="font-size:${11.5*T}px">₹${inr(s.l)}</span><span class="pts" style="font-size:${10.5*T}px">${ptsStr(s.pts)}</span></div>`;
  }
  info.innerHTML = html;
  // chart
  const chip = chipSpec(s, T, compact, chartH);
  const chart = buildChart(d, s, chartW, chartH, {
    x: chartX, y: chartY, vp: big, vpW: 20, pos: big, gutW: chip.w + 2, projW: big ? 30 : 24, chip, compact, k: kk, T,
    padT: 3, padB: big ? 3 + (stack ? 11 : Math.max(9 * T, 9 * inv)) : 3, timeAxis: big && (stack || S.s >= 0.8), vwapTag: big, legend, stack
  });
  TK.chart = chart;
  // level plan (hero) / level strip (#2, #3, already fitted)
  if (big) {
    const pl = el('div', 'plan' + (stack ? ' wrap' : ''), d); css(pl, { left: 32, top: stripTop, width: w - 44 });
    if (stack) css(pl, { left: 30, width: w - 42 });
    pl.dataset.vfs = valFs; pl.style.setProperty('--vfs', valFs + 'px'); pl.style.setProperty('--lfs', labFs + 'px');
    pl.innerHTML = `<div class="cells">${planHTML(s, {})}</div><div class="rrbar"></div>`;
    const bar = pl.querySelector('.rrbar');
    if(L){const a = L.SL, b = L.T2; const pos = p => (p - a) / (b - a) * 100;
    const seg = (p0, p1, bg, cls) => { const l = Math.min(pos(p0), pos(p1)), r = Math.max(pos(p0), pos(p1)); return `<i class="${cls || ''}" style="left:${l}%;width:${r - l}%;background:${bg}"></i>`; };
    const eNear = side > 0 ? L.eLo : L.eHi, eFar = side > 0 ? L.eHi : L.eLo;
    bar.innerHTML = seg(L.SL, eNear, 'linear-gradient(90deg,rgba(255,176,32,.85),rgba(255,176,32,.55))', 'r0') + seg(L.eLo, L.eHi, 'rgba(255,255,255,.55)') + seg(eFar, L.T2, `linear-gradient(90deg,rgba(${rgb},.35),rgb(${rgb}))`, 'r1') +
      `<i class="tk" style="left:calc(${pos(L.E)}% - 1px);width:2px;top:-3px;bottom:-3px;background:#fff;box-shadow:0 0 6px #fff"></i><i class="tk" style="left:${pos(L.T1)}%;width:1px;top:-2px;bottom:-2px;background:rgba(255,255,255,.85)"></i>`;}
  }
  fitLevels(TK);
  if (stack) { const bl = d.querySelector('.plan, .lvlstrip'); h = stripTop + bl.offsetHeight + 14; TK.h = h; d.style.height = h + 'px'; }
  // depth rail
  const { cv: rc, ctx: rx } = localCanvas(d, 20, h, kk, 'rail'); css(rc, { position: 'absolute', left: 3, top: 0 });
  drawRail(rx, s, 20, h, chart.g, chartY, chartY + chartH);rc._themeDraw=()=>{rx.clearRect(0,0,20,h);drawRail(rx,s,20,h,chart.g,chartY,chartY+chartH);};
  el('div', 'railsep', d);
  return d;
}
function fitTicket(TK){
 const d=TK.el,info=d?.querySelector('.info');if(!info)return;const scale=TK.stack?1:S.s,hero=d.classList.contains('hero');
 info.style.justifyContent='flex-start';info.style.gap='4px';
 const font=e=>parseFloat(getComputedStyle(e).fontSize),textBox=e=>{const r=document.createRange();r.selectNodeContents(e);return r.getBoundingClientRect();};
 const rows=()=>[...info.children].filter(e=>getComputedStyle(e).display!=='none');
 const contentHeight=()=>rows().reduce((n,e)=>n+e.getBoundingClientRect().height/scale,0)+Math.max(0,rows().length-1)*parseFloat(info.style.gap);
 const overflowX=row=>{const r=row.getBoundingClientRect();return [...row.querySelectorAll('.ltp,.pts,.pc,.pill,.cgrp')].filter(e=>getComputedStyle(e).display!=='none').some(e=>textBox(e).right>r.right+.5);};
 const fitWidths=()=>{for(const row of rows()){let guard=60;while(overflowX(row)&&guard--){let changed=false;for(const e of row.querySelectorAll('.tkr,.ltp,.pts,.pc,.pill')){const min=(e.matches('.tkr')?12:e.matches('.pc')?12:e.matches('.pill')?10:9.5)/scale;if(font(e)>min){e.style.fontSize=Math.max(min,font(e)-.5)+'px';changed=true;}}if(!changed)break;}if(overflowX(row))row.querySelectorAll('.pctl,.pts').forEach(e=>e.style.display='none');}};
 const fitHeight=()=>{let guard=60;while(contentHeight()>info.clientHeight+.5&&guard--){info.style.gap='2px';let changed=false;for(const e of info.querySelectorAll('.pc,.tkr,.nm,.pill,.ltp,.pts')){const min=(e.matches('.pc')?(hero?25:12):e.matches('.tkr')?12:e.matches('.pill')?10:9.5)/scale;if(font(e)>min){e.style.fontSize=Math.max(min,font(e)-.5)+'px';changed=true;}}for(const e of info.querySelectorAll('.mg,.cring,.pill')){const h=parseFloat(e.style.height)||e.offsetHeight,min=(e.matches('.pill')?(hero?18:16):(hero?20:16))/scale;if(h>min){e.style.height=Math.max(min,h-.5)+'px';if(!e.matches('.pill'))e.style.width=Math.max(min,h-.5)+'px';changed=true;}}if(!changed)break;}};
 fitWidths();fitHeight();
 if(contentHeight()>info.clientHeight+.5){info.querySelectorAll('.nm,.pctl,.pts').forEach(e=>e.style.display='none');fitHeight();}
 // Very short cards use two rows: identity + last price, then direction + percentage.
 // Secondary conviction remains available in the adjacent tile and stock details.
 if(!hero&&contentHeight()>info.clientHeight+.5){const quote=info.querySelector('.quote-row'),price=quote?.querySelector('.ltp'),head=info.querySelector('.rowa');if(price&&head){d.classList.add('tight-quote');head.insertBefore(price,head.querySelector('.cgrp'));quote.style.display='none';const group=head.querySelector('.cgrp');if(group)group.style.display='none';fitWidths();fitHeight();}}
 fitLevels(TK);
}

function buildAnomaly(M, TK, parent, mode) {
  const s = TK.s; const stack = mode === 'stack'; const a = el('div', 'anom', parent); a.dataset.k = s.s;
  if (!stack) css(a, { left: TK.x, top: TK.y, width: TK.w, height: TK.h }); else css(a, { position: 'relative', width: '100%', height: 54 });
  a.innerHTML = `<div class="hz"><span>⊘</span></div><div class="anin"><div class="aid"><span class="tk">${s.s}</span><span class="sub">${s.n.toUpperCase()} · ${s.sec}</span></div>` +
    `<div class="apx"><span class="pc">${pctStr(s.c)}</span><span class="lt">₹${inr(s.l)}</span></div><span class="spk"></span>` +
    `<span class="tags"><span class="ch er">EVENT RISK</span><span class="ch nt">⊘ NO TRADE</span></span></div>`;
  const sp = a.querySelector('.spk'); const sw = stack ? 64 : 112, sh = 26;
  const { cv, ctx } = localCanvas(sp, sw, sh, (stack ? 1 : S.s) * S.dpr, '');
  cv.style.display = 'block';
  let mn = 1e9, mx = -1e9; for (let t = 0; t <= NT; t++) { mn = Math.min(mn, s.pct[t]); mx = Math.max(mx, s.pct[t]); }
  const X = t => t / NT * (sw - 4) + 1, Y = v => 2 + (mx - v) / (mx - mn) * (sh - 4);
  ctx.fillStyle = 'rgba(255,255,255,.08)'; ctx.fillRect(0, Math.round(Y(0)), sw, 1);
  const xc = X(126); ctx.fillStyle = 'rgba(255,176,32,.22)'; ctx.fillRect(xc - 1.5, 0, 3, sh);
  const gr = ctx.createLinearGradient(0, 0, sw, 0); gr.addColorStop(0, COL.amber); gr.addColorStop(.33, COL.amber); gr.addColorStop(.37, COL.crash); gr.addColorStop(1, COL.crash);
  ctx.strokeStyle = gr; ctx.lineWidth = 1.4; ctx.lineJoin = 'round'; ctx.beginPath();
  for (let t = 0; t <= NT; t += 2) { t ? ctx.lineTo(X(t), Y(s.pct[t])) : ctx.moveTo(X(t), Y(s.pct[t])); } ctx.lineTo(X(NT), Y(s.pct[NT])); ctx.stroke();
  ctx.fillStyle = COL.crash; ctx.beginPath(); ctx.arc(X(NT), Y(s.pct[NT]), 2, 0, Math.PI * 2); ctx.fill();
  TK.el = a;
  if (stack) fitAnom(a);
  return a;
}
function fitAnom(a) {
  const an = a.querySelector('.anin'); if (!an) return;
  const over = () => an.scrollWidth > an.clientWidth + .5;
  for (const h of ['.spk', '.sub']) { if (!over()) break; const e = an.querySelector(h); if (e) e.style.display = 'none'; }
  if (over()) { const e = an.querySelector('.lt'); if (e) e.style.display = 'none'; }
}
function buildTickets(M, G, root) {
  root.innerHTML = '';
  G.tickets.forEach(TK => { if (TK.event) buildAnomaly(M, TK, root, 'stage'); else buildTicket(M, TK, root, 'stage'); });
  G.tickets.forEach(TK => TK.event ? fitAnom(TK.el) : fitTicket(TK));
}

/* ================= FX: particles, comet, sweep, shimmer, brushing ================= */
const FX = { cv: null, ctx: null, paths: [], parts: [], flashes: [], sprites: {}, running: false, last: 0, frameAvg: 16, ambient: false, hover: null, pinned: null, showT0: 0, show: false };
function polyPath(pts) { const cum = [0]; for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])); return { pts, cum, L: cum[cum.length - 1] }; }
function pathAt(p, d) {
  if (d <= 0) return p.pts[0]; if (d >= p.L) return p.pts[p.pts.length - 1];
  let lo = 0, hi = p.cum.length - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (p.cum[m] < d) lo = m; else hi = m; }
  const f = (d - p.cum[lo]) / (p.cum[hi] - p.cum[lo] || 1); const a = p.pts[lo], b = p.pts[hi]; return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
}
function bezPts(b, n) { const o = []; for (let i = 0; i <= n; i++) o.push(bez(b, i / n)); return o; }
function threadPts(s, fromC, geometry=G) {
  const cw = 524 / 125; const pts = []; if (fromC <= 0) pts.push([66, geometry.yT]);
  const raw = []; for (let c = 0; c < 125; c++) raw.push(flowY(geometry,s,s.pctPlume[3 * c + 3]));
  // Price-derived positions and ranked lanes differ: glide into the lane near NOW.
  const yL = geometry.laneY(s.lane), dy = yL - flowY(geometry,s,s.flowChange??s.c), K = 14;
  for (let c = Math.max(0, fromC); c < 125; c++) {
    const a = raw[Math.max(0, c - 1)], b = raw[Math.min(124, c + 1)];
    let y = c === 124 ? flowY(geometry,s,s.flowChange??s.c) : (a + 2 * raw[c] + b) / 4;
    if (dy) y += dy * smoothstep(124 - K, 124, c);
    pts.push([flowX((c+1)/125),window.OrderbookUI.constrainFlowY(y,geometry.yT,s.side)]);
  }
  pts.push([590, yL]);
  return pts;
}
function chainFor(s) {
  // full lineage chain for a stock in stage coords (thread -> bar -> fibre -> tile -> bridge -> ticket)
  const segs = [];
  segs.push(threadPts(s, 0));
  const y = G.laneY(s.lane);
  if (!s.sel) { segs.push([[590, y], [592 + ladderLen(M, s), y]]); return { segs, herd: true, y }; }
  segs.push([[590, y], [690, y]]);
  const t = G.tileBy[s.s]; segs.push(bezPts(fibrePath(G, s), 30));
  const lb = t.ltpBox;  // the lineage crosses the tile at its centre: break around the boxed LTP chip so it stays legible
  if (lb && t.cy - t.y > lb.y0 - 4 && t.cy - t.y < lb.y1 + 4) { segs.push([[t.x + 4, t.cy], [t.x + lb.x0 - 4, t.cy]]); segs.push([[t.x + lb.x1 + 4, t.cy], [t.x + t.w, t.cy]]); }
  else segs.push([[t.x + 4, t.cy], [t.x + t.w, t.cy]]);
  const tk = G.ticketBy[s.s]; if (tk && !tk.event) segs.push([[1340, tk.cy], [1368, tk.cy], [1388, tk.cy]]);
  return { segs, herd: false, y, tile: t, ticket: tk };
}
function buildFx() {
  const progress=new Map();for(const particle of FX.parts||[]){const path=FX.paths[particle.pi];if(path)progress.set(path.kind+'|'+path.s.s+'|'+particle.ordinal,particle.d/(path.p.L||1));}
  const wrap=$('#fxWrap');if(!FX.cv||FX.cv.width!==Math.round(1920*S.k)||FX.cv.height!==Math.round(G.Hd*S.k)){wrap.replaceChildren();const o=stageCanvas(wrap,0,0,1920,G.Hd,'');o.cv.id='cvFx';FX.cv=o.cv;FX.ctx=o.ctx;}
  FX.sprites = { 1: glowSprite(SC[1], 5), '-1': glowSprite(SC[-1], 5), w: glowSprite('232,241,255', 6), a: glowSprite('255,176,32', 5) };
  // particle paths
  FX.paths = []; const cw = 524 / 125;
  M.selected.forEach(s => {
    if (s.event) return; const side = s.side;
    const cb = Math.floor((s.ubPlume || s.ub) * 125) + 1; FX.paths.push({ kind: 'thread', side, s, p: polyPath(threadPts(s, cb)), v: 40, n: 2 });
    const y = G.laneY(s.lane); FX.paths.push({ kind: 'bar', side, s, p: polyPath([[592, y], [690, y]]), v: 80, n: 1 });
    FX.paths.push({ kind: 'fibre', side, s, p: polyPath(bezPts(fibrePath(G, s), 40)), v: 120, n: 2 });
  });
  G.tickets.forEach(tk => { if (tk.event) return; FX.paths.push({ kind: 'bridge', side: tk.side, s: tk.s, p: polyPath([[1340, tk.cy], [1368, tk.cy]]), v: 170, n: 3, tk }); });
  FX.spine = polyPath(spinePts(G).pts.map(p => [p[0], p[1]]));
  const cap = S.stacked ? 80 : 280;
  FX.parts = []; const r = mulberry32(7);
  FX.paths.forEach((pa, i) => { for (let k = 0; k < pa.n; k++) FX.parts.push({ pi: i, ordinal:k, d: (progress.get(pa.kind+'|'+pa.s.s+'|'+k)??r()) * pa.p.L, a: 0.5 + 0.5 * r(), k0: k === 0 }); });
  if (FX.parts.length > cap) FX.parts.length = cap;
  // Keep the animation clock running across refreshes.
  FX.nodeD = { nNow: 524, nGate: 624, nLens: FX.spine.cum[FX.spine.pts.findIndex(p => p[0] >= 810 && Math.abs(p[1] - G.yS) < .5)] || 760, nReactor: FX.spine.L };
}
function flash(x, y, r, rgb, dur, a = 1) { FX.flashes.push({ x, y, r, rgb, t0: performance.now(), dur, a }); }
function nodeFlare(id) { const n = document.getElementById(id); if (!n) return; n.classList.remove('flare'); void n.offsetWidth; n.classList.add('flare'); }

/* ---- tile shimmer ---- */
function shimmerStep(now) {
  const tiles = G.tiles.filter(t => !t.s.event && t.rd);
  const weighted = []; tiles.forEach(t => { weighted.push(t); if (t.pick) { weighted.push(t); weighted.push(t); } });
  if(!weighted.length)return;
  for (let i = 0; i < 8; i++) {
    const t = weighted[Math.floor(Math.random() * weighted.length)]; const k = Math.floor(Math.random() * t.rd.rows);
    t.mul0[k] = t.mul[k]; t.mulT[k] = 0.9 + Math.random() * 0.2; t.tw[k] = now;
  }
}
function shimmerUpdate(now) {
  G.tiles.forEach(t => {
    if (!t.tw || t.s.event || !t.built) return; let dirty = false;
    for (let k = 0; k < t.tw.length; k++) { if (t.tw[k] < 0) continue; const f = clamp((now - t.tw[k]) / 500, 0, 1); const e = f * f * (3 - 2 * f); t.mul[k] = t.mul0[k] + (t.mulT[k] - t.mul0[k]) * e; if (f >= 1) t.tw[k] = -1; dirty = true; }
    if (dirty && (!t.lastDraw || now - t.lastDraw > 95)) { t.lastDraw = now; drawTileCanvas(t, 1e9); }
  });
}

/* ---- main loop ---- */
let SHIM_LAST = 0, COMET_T0 = 0, SWEEP_T0 = 0;
function fxLoop(now) {
  if(document.hidden||window.OB_TERMINAL_ACTIVE===false){FX.running=false;return;}
  if (!FX.running || now === FX.last) return;   // every loop in one frame gets the same time: the extra one ends here
  requestAnimationFrame(fxLoop);
  const dt = Math.min(64, now - (FX.last || now)); FX.last = now;
  FX.frameAvg = FX.frameAvg * 0.95 + dt * 0.05;
  if (FX.show) showUpdate(now);
  const ctx = FX.ctx; if (!ctx) return;
  ctx.clearRect(0, 0, 1920, G.Hd);
  if (FX.ambient && !S.reduced) {
    // parallax handled by mouse; shimmer
    if (obState() === 'LIVE') { if (now - SHIM_LAST > 100) { SHIM_LAST = now; shimmerStep(now); } shimmerUpdate(now); }
    drawParticles(ctx, dt, now);
    drawComet(ctx, now);
    drawSweep(ctx, now);
  }
  drawFlashes(ctx, now);
  drawBrush(ctx, now);
}
function drawParticles(ctx, dt, now) {
  if (!FX.pT0) { FX.pT0 = now; FX.pAvg = 16; }
  else if (now - FX.pT0 > 1000) { FX.pAvg = FX.pAvg * 0.95 + dt * 0.05; if (FX.pAvg > 22) FX.lean = true; else if (FX.pAvg < 18) FX.lean = false; }
  ctx.save(); ctx.globalCompositeOperation = 'lighter';
  FX.parts.forEach(pt => {
    if (FX.lean && !pt.k0) return;
    const pa = FX.paths[pt.pi]; pt.d += pa.v * dt / 1000;
    if (pt.d >= pa.p.L) {
      pt.d -= pa.p.L;
      const e = pa.p.pts[pa.p.pts.length - 1];
      if (pa.kind === 'fibre' || pa.kind === 'bridge') flash(e[0], e[1], pa.kind === 'bridge' ? 9 : 6, SC[pa.side], 250, .5);
      if (pa.kind === 'bridge' && pa.tk && pa.tk.el) { const acc = pa.tk.el.querySelector('.acc'); }
    }
    const [x, y] = pathAt(pa.p, pt.d); const sp = FX.sprites[pa.side];
    const sz = pa.kind === 'bridge' ? 12 : pa.kind === 'fibre' ? 9 : 8;
    const fade = Math.min(1, pt.d / 12, (pa.p.L - pt.d) / 12);
    ctx.globalAlpha = pt.a * fade * (pa.kind === 'thread' ? .55 : .85);
    ctx.drawImage(sp, x - sz / 2, y - sz / 2, sz, sz);
  });
  ctx.restore();
}
function drawComet(ctx, now) {
  const per = 7000, dur = 5000; const t = (now - COMET_T0) % per; if (t > dur) { FX.cometHit = {}; return; }
  const f = t / dur; const e = f < .5 ? 2 * f * f : 1 - Math.pow(-2 * f + 2, 2) / 2; const head = e * FX.spine.L;
  FX.cometHit = FX.cometHit || {};
  Object.entries(FX.nodeD).forEach(([id, d]) => { if (head >= d && !FX.cometHit[id]) { FX.cometHit[id] = 1; nodeFlare(id); if (id === 'nReactor') G.tickets.forEach(tk => { if (!tk.event) FX.packets.push({ tk, t0: now }); }); } });
  ctx.save(); ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 24; i++) {
    const d = head - i * 2.5; if (d < 0) break; const [x, y] = pathAt(FX.spine, d);
    ctx.globalAlpha = (1 - i / 24) * .9; const sz = 14 - i * .35; ctx.drawImage(FX.sprites.w, x - sz / 2, y - sz / 2, sz, sz);
  }
  ctx.restore();
}
FX.packets = [];
function drawPackets(ctx, now) {
  ctx.save(); ctx.globalCompositeOperation = 'lighter';
  FX.packets = FX.packets.filter(pk => {
    const f = (now - pk.t0) / 200; if (f > 1) { if (pk.tk.el) { const a = pk.tk.el.querySelector('.acc'); if (a) { a.classList.remove('pulse'); void a.offsetWidth; a.classList.add('pulse'); } } if (pk.onLand) pk.onLand(); return false; }
    const x = 1340 + 28 * f, y = pk.tk.cy; ctx.globalAlpha = 1; ctx.drawImage(FX.sprites.w, x - 8, y - 8, 16, 16); ctx.drawImage(FX.sprites[pk.tk.side], x - 10, y - 10, 20, 20); return true;
  });
  ctx.restore();
}
function drawSweep(ctx, now) {
  const per = 12000, dur = 2400; const t = (now - SWEEP_T0) % per;
  if (t > dur) { FX.sweepHit = {}; return; }
  const f = t / dur; const e = -(Math.cos(Math.PI * f) - 1) / 2; const x = 24 + e * (1896 - 24);
  const g = ctx.createLinearGradient(x - 60, 0, x + 60, 0); g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(.5, 'rgba(255,255,255,.06)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.fillStyle = g; ctx.fillRect(x - 60, 0, 120, G.Hd); ctx.restore();
  FX.sweepHit = FX.sweepHit || {};
  G.tiles.forEach(T => {
    if (!T.pick || FX.sweepHit[T.s.s] || x < T.x + T.w / 2) return; FX.sweepHit[T.s.s] = 1;
    if (T.ret) { T.ret.style.transform = 'scale(.88)'; setTimeout(() => { T.ret.style.transform = ''; }, 220); }
    const tk = G.ticketBy[T.s.s]; if (tk) FX.packets.push({ tk, t0: now });
  });
}
function drawFlashes(ctx, now) {
  drawPackets(ctx, now);
  if (!FX.flashes.length) return;
  ctx.save(); ctx.globalCompositeOperation = 'lighter';
  FX.flashes = FX.flashes.filter(f => {
    const k = (now - f.t0) / f.dur; if (k > 1) return false; if (k < 0) return true;
    if (f.rect) { ctx.globalAlpha = f.a * (1 - k); ctx.fillStyle = `rgba(${f.rgb},1)`; ctx.fillRect(f.rect[0], f.rect[1], f.rect[2], f.rect[3]); return true; }
    const r = f.r * (0.6 + 0.8 * k); const g = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, r);
    g.addColorStop(0, `rgba(255,255,255,${f.a * (1 - k)})`); g.addColorStop(.3, `rgba(${f.rgb},${f.a * (1 - k) * .8})`); g.addColorStop(1, `rgba(${f.rgb},0)`);
    ctx.globalAlpha = 1; ctx.fillStyle = g; ctx.fillRect(f.x - r, f.y - r, 2 * r, 2 * r); return true;
  });
  ctx.restore();
}

/* ---- brushing ---- */
function strokePts(ctx, pts) { ctx.beginPath(); pts.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.stroke(); }
function drawBrush(ctx, now) {
  const h = FX.pinned || FX.hover; if (!h) return;
  if (h.kind === 'stock') {
    const s = M.bySym[h.sym]; if (!s) return; const ch = h.chain || (h.chain = chainFor(s));
    const rgb = s.event ? '255,176,32' : SC[s.side];
    const y = ch.y;
    // crosshair A+B
    ctx.save(); ctx.strokeStyle = 'rgba(232,241,255,.28)'; ctx.lineWidth = 1; ctx.setLineDash([2, 3]); ctx.beginPath(); ctx.moveTo(66, Math.round(y) + .5); ctx.lineTo(690, Math.round(y) + .5); ctx.stroke(); ctx.setLineDash([]);
    // glow + white core on every segment
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    ch.segs.forEach(sg => { ctx.strokeStyle = `rgba(${rgb},.55)`; ctx.lineWidth = 5; ctx.shadowColor = `rgba(${rgb},1)`; ctx.shadowBlur = 10 * S.k; strokePts(ctx, sg); });
    ctx.shadowBlur = 0; ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.6; ch.segs.forEach(sg => strokePts(ctx, sg));
    // marching dashes
    ctx.setLineDash([6, 8]); ctx.lineDashOffset = -(now / 1000 * 40) % 14; ctx.strokeStyle = `rgba(${SCHOT[s.side > 0 ? 1 : -1]},.95)`; ctx.lineWidth = 1.5;
    ch.segs.forEach(sg => strokePts(ctx, sg.map(p => [p[0], p[0]<=690?window.OrderbookUI.constrainFlowY(p[1]-3.5,G.yT,s.side):p[1]-3.5]))); ctx.setLineDash([]);
    // bar highlight
    ctx.fillStyle = 'rgba(255,255,255,.9)'; const len = ladderLen(M, s); ctx.fillRect(592, y - 1.5, len, 3);
    if (ch.herd) {
      const k = (now % 900) / 900; ctx.strokeStyle = `rgba(255,255,255,${1 - k})`; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(690, y, 4 + 12 * k, 0, 7); ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,.9)'; ctx.beginPath(); ctx.arc(690, y, 2.5, 0, 7); ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.setLineDash([1, 3]); ctx.beginPath(); ctx.moveTo(592 + len, y); ctx.lineTo(690, y); ctx.stroke(); ctx.setLineDash([]);
    }
    // reverse pulse
    if (h.rev && now - h.rev < 500) {
      const all = []; ch.segs.forEach(sg => sg.forEach(p => all.push(p))); all.push([66, G.yT]);
      const pp = polyPath(all.slice().reverse()); const [x2, y2] = pathAt(pp, pp.L * (now - h.rev) / 500);
      ctx.globalCompositeOperation = 'lighter'; ctx.drawImage(FX.sprites.w, x2 - 12, y2 - 12, 24, 24); ctx.drawImage(FX.sprites[s.side > 0 ? 1 : -1], x2 - 14, y2 - 14, 28, 28);
    }
    ctx.restore();
  } else if (h.kind === 'sector') {
    ctx.save(); ctx.lineJoin = 'round';
    M.stocks.filter(s => s.sec === h.sec).forEach(s => {
      const pts = threadPts(s, 0); ctx.strokeStyle = `rgba(${SC[s.side]},.9)`; ctx.lineWidth = 1.6; ctx.shadowColor = `rgba(${SC[s.side]},1)`; ctx.shadowBlur = 6 * S.k; strokePts(ctx, pts);
      ctx.shadowBlur = 0; ctx.fillStyle = '#fff'; ctx.fillRect(592, G.laneY(s.lane) - 1.5, ladderLen(M, s), 3);
      if (s.sel) { ctx.strokeStyle = 'rgba(255,255,255,.8)'; ctx.lineWidth = 1.2; strokePts(ctx, bezPts(fibrePath(G, s), 30)); }
    });
    ctx.restore();
  } else if (h.kind === 'anomaly') {
    const k = ((now - h.t0) % 700) / 700; const xs = flowX(126/NT);
    ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.shadowColor = 'rgba(255,176,32,1)'; ctx.shadowBlur = 16 * S.k; ctx.fillStyle = `rgba(255,176,32,${.9 - .6 * k})`;
    ctx.fillRect(xs - 1.5, G.Q(-1.1), 3, G.T1 + 8 - G.Q(-1.1)); ctx.fillRect(xs, G.T1 + 2.5, 590 - xs, 3); ctx.restore();
  }
}

/* ================= load choreography ================= */
/* Reading order taught in ~4.4s: plume (replay head sweeps 09:15 -> NOW) -> NOW flash + ladder -> gate + cones
   -> fibres sweep over the mosaic and each column builds as the fibre front reaches it -> lock-on reticles
   -> bridges fire -> tickets lift. Station count badges (.cnt, if present) pop as the build reaches their node. */
const SHOW = { events: [], t0: 0, fired: 0, tweens: [] };
function easeOutExpo(x) { return x >= 1 ? 1 : 1 - Math.pow(2, -10 * x); }
function easeInOutCubic(x) { return x < .5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; }
function setClip(cv, x1) { if (!cv) return; const w = cv._w, x0 = cv._x; const r = clamp(w - (x1 - x0), 0, w); cv.style.clipPath = `inset(0 ${r}px 0 0)`; }
/* inverse of an ease (monotone on 0..1), by bisection */
function easeInv(ease, y) { let lo = 0, hi = 1; for (let i = 0; i < 24; i++) { const m = (lo + hi) / 2; if (ease(m) < y) lo = m; else hi = m; } return (lo + hi) / 2; }
/* plume-side canvases revealed by the replay clip (everything in #plumeWrap except the axis/thermometer) */
function plumeCanvases() { return [...document.querySelectorAll('#plumeWrap canvas.cv')].filter(c => c.id !== 'cvAxis'); }
/* stage-x of a DOM element's centre */
function stageX(e) { const st = $('#stage'); const r = e.getBoundingClientRect(), q = st.getBoundingClientRect(); return (r.left + r.width / 2 - q.left) / (S.s || 1); }
/* which spine station a count badge belongs to: explicit data-node, else nearest station by x */
const CNT_T = { now: 1960, gate: 2580, lens: 2940, reactor: 3540 };
function cntStation(e) {
  const d = (e.dataset && (e.dataset.node || e.dataset.station) || '').toLowerCase();
  if (CNT_T[d]) return d;
  const x = stageX(e); const st = [['now', 590], ['gate', 690], ['lens', 810], ['reactor', 1354]];
  let best = 'now', bd = 1e9; st.forEach(([k, sx]) => { const dd = Math.abs(sx - x); if (dd < bd) { bd = dd; best = k; } }); return best;
}
function popCnt(station) {
  document.querySelectorAll('#stage .cnt').forEach(e => { if (e._stn !== station) return; e.classList.remove('cntpop'); void e.offsetWidth; e.classList.add('in', 'cntpop'); });
}
function scanHead() {
  let h = $('#scanHead');
  if (!h) { h = el('div', '', $('#stage')); h.id = 'scanHead'; const nx = $('#chips') || $('#fxWrap'); if (nx) $('#stage').insertBefore(h, nx); }  // under the chip scrims, over the plume
  css(h, { left: 66, top: G.T0 - 8, height: G.T1 - G.T0 + 16 });
  return h;
}
function afterRender() {
  buildFx(); bindInteractions();
  // the canonical linked-brushing demo is the #1 BUY ticket
  const hero = G.tickets.find(t => !t.event && t.side > 0 && t.pick === 1); if (hero && hero.el) hero.el.setAttribute('data-hover-demo', '');
  G.tiles.forEach(t => t.built = true);
  if (!FX.running) { FX.running = true; requestAnimationFrame(fxLoop); }
}
function finalState() {
  (SHOW.tweens || []).forEach(w => { if (!w.done) { try { w.fn(w.ease(1)); } catch (e) { } w.done = true; } });
  const st = $('#stage'); st.classList.add('noanim');
  st.querySelectorAll('.in').forEach(e => e.classList.remove('in'));
  st.classList.remove('pre');
  st.querySelectorAll('canvas.cv').forEach(c => { c.style.clipPath = ''; c.style.opacity = ''; });
  const sh = $('#scanHead'); if (sh) sh.style.opacity = 0;
  G.tiles.forEach(t => { t.built = true; if (t.ctx) drawTileCanvas(t, 1e9); });
  G.tickets.forEach(tk => { if (!tk.el) return; tk.el.querySelectorAll('circle.fg').forEach(c => { const C = +c.dataset.c, v = +c.dataset.v; c.style.strokeDashoffset = (C * (1 - v / 100)).toFixed(2); }); tk.el.querySelectorAll('.pc[data-v]').forEach(p => p.textContent = pctStr(+p.dataset.v)); });
  obPulseDraw(1);
  const b1 = $('#brB'), b2 = $('#brS'); if (b1) { b1.textContent = M.nBullAll; b2.textContent = M.nBearAll; }
  const ck = $('#clockT'); if (ck) ck.textContent = obClock();
  void st.offsetWidth; st.classList.remove('noanim');
  FX.show = false; FX.ambient = true; st.classList.add('amb');
}
/* the build show plays untouched (user request): while it runs the hover is held, because brush mode outranks the
   build's hidden states (every tile and card the build has not reached showed through, and the stock's chain and popup
   drew ahead of the replay). When the show ends, the stock under the resting pointer lights up. */
function obHoverAfterShow() {
  const p = FX.ptr; if (!p || S.stacked) return;
  const t = document.elementFromPoint(p[0], p[1]); if (!t || !$('#stage').contains(t)) return;
  t.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: p[0], clientY: p[1] }));
}
function settleShow() { if (FX.show) { FX.show = false; } finalState(); }
function startShow() {
  if (S.stacked) return;
  if (S.reduced) { finalState(); return; }
  const st = $('#stage');
  FX.pinned = null; FX.hover = null; applyBrush(null);
  st.classList.add('noanim'); st.classList.add('pre');
  st.querySelectorAll('.in').forEach(e => e.classList.remove('in'));
  st.querySelectorAll('.cntpop').forEach(e => e.classList.remove('cntpop'));
  FX.ambient = false; FX.flashes = []; FX.packets = []; st.classList.remove('amb');
  G.tiles.forEach(t => { t.built = false; if (t.ctx) t.ctx.clearRect(0, 0, t.w, t.h); t.startAt = null; });
  const lens = $('#cvLens'), spine = $('#cvSpine'), ladder = $('#cvLadder'), axis = $('#cvAxis'), walls = $('#cvWalls');
  const pcs = plumeCanvases();
  pcs.forEach(c => setClip(c, 66));
  setClip(spine, 60); setClip(lens, 686); setClip(ladder, 584);
  if (axis) axis.style.clipPath = `inset(${G.yT - (G.T0 - 12)}px 0 ${(G.T1 + 12) - G.yT}px 0)`;
  if (walls) walls.style.opacity = 0;
  const head = scanHead(); head.style.opacity = 0; head.style.transform = 'translateX(0)';
  G.tickets.forEach(tk => { if (!tk.el) return; tk.el.querySelectorAll('circle.fg').forEach(c => { c.style.strokeDashoffset = c.dataset.c; }); tk.el.querySelectorAll('.pc[data-v]').forEach(p => p.textContent = pctStr(0)); });
  obPulseDraw(0);
  const b1 = $('#brB'), b2 = $('#brS'); if (b1) { b1.textContent = '0'; b2.textContent = '0'; }
  const ck = $('#clockT'); if (ck) ck.textContent = '';
  void st.offsetWidth; st.classList.remove('noanim');
  SHOW.events = []; SHOW.tweens = [];
  const at = (t, fn) => SHOW.events.push({ t, fn });
  const tw = (t0, dur, fn, ease = x => x) => SHOW.tweens.push({ t0, dur, fn, ease });
  const addIn = sel => st.querySelectorAll(sel).forEach(e => e.classList.add('in'));
  // 0-300 background + brand
  at(0, () => { addIn('#brand'); addIn('#topRail'); });
  at(150, () => addIn('.pulse'));
  // beacon
  at(200, () => { addIn('#nBeacon'); const b = $('#nBeacon'); if (b) { b.style.transition = 'transform .5s cubic-bezier(.2,1.5,.35,1)'; b.style.transform = 'translate(-50%,-50%) scale(1.6)'; setTimeout(() => { b.style.transform = ''; }, 260); } flash(66, G.yT, 40, '232,241,255', 600, 1); });
  // plume replay: clip reveal + a travelling replay head (09:15 -> 15:30) that hands over to the NOW flash
  tw(400, 1600, f => { const x = 66 + 524 * f; pcs.forEach(c => setClip(c, x)); setClip(spine, x); head.style.transform = `translateX(${(524 * f).toFixed(1)}px)`; }, easeInOutCubic);
  tw(400, 160, f => { head.style.opacity = f; });
  tw(1880, 260, f => { head.style.opacity = 1 - f; });
  tw(400, 1600, f => { if (axis) { const top = (G.yT - (G.T0 - 12)) * (1 - f), bot = ((G.T1 + 12) - G.yT) * (1 - f); axis.style.clipPath = `inset(${top}px 0 ${bot}px 0)`; } }, easeOutExpo);
  tw(400, 700, f => { if (walls) walls.style.opacity = f; });
  tw(400, 1600, f => obPulseDraw(f), easeInOutCubic);
  tw(400, 1600, f => { if (b1) { b1.textContent = Math.round(M.nBullAll * f); b2.textContent = Math.round(M.nBearAll * f); } }, easeOutExpo);
  // sector chips light up as the thermometer fill (from the spine outward) passes them
  {
    const upS = G.yT - (G.T0 - 12), dnS = (G.T1 + 12) - G.yT;
    st.querySelectorAll('#chips .chip').forEach(c => {
      const cy = (parseFloat(c.style.top) || G.yT) + 12; const d = clamp(cy < G.yT ? (G.yT - cy) / upS : (cy - G.yT) / dnS, 0, .999);
      at(400 + 1600 * easeInv(easeOutExpo, d) + 60, () => c.classList.add('in'));
    });
  }
  // POLICYBZR streak flash at 11:21
  const xs = flowX(126/NT); const tStreak = 400 + 1600 * easeInv(easeInOutCubic, (xs - 66) / 524);
  at(tStreak, () => { FX.flashes.push({ rect: [xs - 2, G.Q(-1.1), 4, G.T1 + 8 - G.Q(-1.1)], rgb: '255,176,32', t0: performance.now(), dur: 180, a: .9 }); });
  at(tStreak + 260, () => { FX.flashes.push({ rect: [xs - 2, G.Q(-1.1), 4, G.T1 + 8 - G.Q(-1.1)], rgb: '255,176,32', t0: performance.now(), dur: 180, a: .9 }); });
  // NOW flash + clock
  at(1900, () => { addIn('#nowLine, #nowGlow, #nNow, .clock + .fade0'); nodeFlare('nNow'); FX.flashes.push({ rect: [586, G.T0 - 8, 9, G.T1 - G.T0 + 8], rgb: '232,241,255', t0: performance.now(), dur: 420, a: .5 }); });
  tw(1900, 300, f => { if (ck) ck.textContent = obClock().slice(0, Math.round(8 * f)); });
  // ladder
  tw(2000, 600, f => { setClip(ladder, 584 + 118 * f); setClip(spine, 590 + 100 * f); }, x => 1 - Math.pow(1 - x, 3));
  // herd ghost impacts settle into the gate strip
  at(2320, () => { const r = mulberry32(11); M.lanes.forEach((s, k) => { if (s.sel || r() > .35) return; FX.flashes.push({ x: 686, y: G.laneY(k), r: 5, rgb: s.side > 0 ? '30,158,110' : '194,58,82', t0: performance.now() + r() * 260, dur: 220, a: .55 }); }); });
  at(2550, () => { M.selected.forEach((s, i) => { const y = G.laneY(s.lane); FX.flashes.push({ x: 690, y, r: 7, rgb: s.event ? '255,176,32' : SC[s.side], t0: performance.now() + i * 4, dur: 160, a: 1 }); }); addIn('#nGate'); nodeFlare('nGate'); });
  // cones unroll from the gate, then the fibre front sweeps across the mosaic
  tw(2500, 420, f => { setClip(lens, 690 + 120 * f); setClip(spine, 690 + 120 * f); }, x => 1 - Math.pow(1 - x, 3));
  at(2920, () => { addIn('#nLens'); nodeFlare('nLens'); });
  const FIB0 = 2920, FIBD = 520, FIBX0 = 810, FIBW = 566;
  tw(FIB0, FIBD, f => { setClip(lens, FIBX0 + FIBW * f); setClip(spine, FIBX0 + (1354 - FIBX0) * f); });
  // tiles: each column builds as the fibre front reaches it; within a column, outer edge -> spine, both halves together
  ['c4', 'c3', 'c2', 'c1'].forEach(k => {
    const col = G.cols[k]; const t0 = FIB0 + (col.x - FIBX0) / FIBW * FIBD + 10;
    [1, -1].forEach(side => {
      const list = G.tiles.filter(t => t.key === k && t.side === side).sort((a, b) => Math.abs(b.cy - G.yS) - Math.abs(a.cy - G.yS));
      list.forEach((t, i) => at(t0 + i * 25, () => { if (t.el) t.el.classList.add('in'); t.startAt = performance.now(); }));
    });
  });
  SHOW.tileAnim = true;
  // lock-on, once the pick column has landed
  at(3380, () => { G.tiles.forEach(t => { if (t.ret) { t.ret.classList.add('in'); FX.flashes.push({ rect: [t.x, t.y, t.w, t.h], rgb: '255,255,255', t0: performance.now() + 120, dur: 260, a: .12 }); } }); });
  // bridges + tickets
  const TB = 3520;
  at(TB, () => { addIn('#nReactor'); nodeFlare('nReactor'); addIn('.bridge'); });
  tw(TB, 650, f => setClip(spine, 1354 + (1920 - 1354) * f));
  const order = [[1, 1], [-1, 1], [1, 2], [-1, 2], [1, 3], [-1, 3]];
  order.forEach(([side, n], i) => {
    const tk = G.tickets.find(x => !x.event && x.side === side && x.pick === n); if (!tk || !tk.el) return;
    const t = TB + 20 + i * 80;
    at(t, () => {
      tk.el.classList.add('in');
      tk.el.querySelectorAll('circle.fg').forEach(c => { const C = +c.dataset.c, v = +c.dataset.v; c.style.strokeDashoffset = (C * (1 - v / 100)).toFixed(2); });
      FX.packets.push({ tk, t0: performance.now() + 60, onLand: () => { const p = tk.el.querySelector('.pill'); if (p) { p.classList.remove('punch'); void p.offsetWidth; p.classList.add('punch'); } } });
    });
    tw(t + 100, 500, f => { tk.el.querySelectorAll('.pc[data-v]').forEach(p => p.textContent = pctStr(+p.dataset.v * f)); }, x => 1 - Math.pow(1 - x, 3));
  });
  at(TB + 520, () => { const a = st.querySelector('.anom'); if (a) { a.classList.add('in'); setTimeout(() => a.classList.add('flick'), 200); } });
  // station count badges (optional, owned by the terrain module): hidden now, popped as the build reaches each node
  st.querySelectorAll('.cnt').forEach(e => { e._stn = cntStation(e); });
  Object.keys(CNT_T).forEach(k => at(CNT_T[k], () => popCnt(k)));
  at(4600, () => { finalState(); COMET_T0 = performance.now() - 0; SWEEP_T0 = performance.now() + 1500; obHoverAfterShow(); });
  SHOW.events.sort((a, b) => a.t - b.t); SHOW.fired = 0; SHOW.t0 = performance.now(); FX.show = true;
  if (!FX.running) { FX.running = true; requestAnimationFrame(fxLoop); }
}
function showUpdate(now) {
  const t = now - SHOW.t0;
  while (SHOW.fired < SHOW.events.length && SHOW.events[SHOW.fired].t <= t) { const ev = SHOW.events[SHOW.fired++]; try { ev.fn(); } catch (e) { console.warn(e); } }
  SHOW.tweens.forEach(w => { if (t < w.t0 || w.done) return; const f = clamp((t - w.t0) / w.dur, 0, 1); try { w.fn(w.ease(f)); } catch (e) { } if (f >= 1) w.done = true; });
  if (SHOW.tileAnim) G.tiles.forEach(T => { if (T.startAt && !T.built) { const ms = now - T.startAt; drawTileCanvas(T, ms); if (ms > 6 * (T.rd ? T.rd.rows : 20) + 400) { T.built = true; drawTileCanvas(T, 1e9); } } });
}

/* ================= interaction: linked brushing, inspector, keys ================= */
function toStage(e) { const st = $('#stage'); const r = st.getBoundingClientRect(); return [(e.clientX - r.left) / S.s, (e.clientY - r.top) / S.s]; }
function clearLit() { const st = $('#stage'); st.classList.remove('brush'); st.querySelectorAll('.lit,.hot').forEach(e => e.classList.remove('lit', 'hot')); }
let inspectorHideTimer=null;
function setBrush(h,e){
 clearTimeout(inspectorHideTimer);
 if(!h&&!FX.pinned&&$('#inspector')?.classList.contains('on')){inspectorHideTimer=setTimeout(()=>{if(!$('#inspector')?.matches(':hover')){FX.hover=null;applyBrush(null);}},260);return;}

  const st = $('#stage');
  const same = FX.hover && h && FX.hover.kind === h.kind && FX.hover.sym === h.sym && FX.hover.sec === h.sec && FX.hover.idx === h.idx;
  if (same) { if (e) placeInspector(e); return; }
  FX.hover = h; if (FX.pinned) return;
  applyBrush(h, e);
}
function applyBrush(h, e) {
  if(!M||window.OrderbookNative?.active)return;
  window.OrderbookInspect?.('classic-brush',h?.kind==='stock'?h.sym:null);
  const st = $('#stage'); clearLit(); hideInspector(); obPulseMark(h);
  if (!h) { drawLens(M, G, $('#ladderWrap'), null); return; }
  st.classList.add('brush');
  if (h.kind === 'stock') {
    const s = M.bySym[h.sym];
    st.querySelectorAll(`[data-k="${CSS.escape(h.sym)}"]`).forEach(x => x.classList.add('lit'));
    const sec = st.querySelector(`#chips .chip[data-sec="${CSS.escape(s.sec)}"]`); if (sec) sec.classList.add('hot');
    drawLens(M, G, $('#ladderWrap'), h.sym);
    if (e) showInspector(s, e);
  } else if (h.kind === 'sector') {
    M.stocks.filter(s => s.sec === h.sec).forEach(s => st.querySelectorAll(`[data-k="${CSS.escape(s.s)}"]`).forEach(x => x.classList.add('lit')));
    const c = st.querySelector(`#chips .chip[data-sec="${CSS.escape(h.sec)}"]`); if (c) c.classList.add('hot');
  } else if (h.kind === 'anomaly') {
    st.querySelectorAll('[data-k="' + (M.eventSym || '~') + '"]').forEach(x => x.classList.add('lit'));
  }
}
function hideInspector() { const i = $('#inspector'); if (i) i.classList.remove('on'); }
function inspectorHTML(s) {
  const L = s.L; const rank = s.event ? '⊘ event' : `#${s.rank}/${s.side > 0 ? M.nBull : M.nBear}${s.side < 0 ? ' ex-⊘' : ''}`;
  const hi = s.event ? '255,106,77' : SCHI[s.side];
  const two = !!(L && s.x && !s.event);   // the wide chart popup: VWAP price and the ratio get cells of their own so every cell fits its half
  const vwRel = (s.l >= s.vwapEnd ? '▲ above' : '▼ below') + ' VWAP' + (two ? '' : ' ' + inr(s.vwapEnd));
  let rows = `<div class="row px"><span class="lp">₹${inr(s.l)}</span><span style="color:rgb(${hi})">${pctStr(s.c)} · ${ptsStr(s.pts)}</span></div>`;
  rows += `<div class="g2"><div class="row"><span class="k">rank</span><span>p${(s.p * 100).toFixed(1)} · ${rank}</span></div>`;
  if (L) rows += `<div class="row"><span class="k">conv</span><span>${s.conv} <span class="pp">${s.pips.map(x => x ? '●' : '○').join('')}</span></span></div>`;
  /* Derivatives row omitted: not supplied by Yahoo. */
  /* Derivatives row omitted: not supplied by Yahoo. */
  if (two) rows += `<div class="row"><span class="k">VWAP</span><span>${inr(s.vwapEnd)}</span></div>`;
  if (L) {
    rows += `<div class="row"><span class="k">OB</span><span>${inr(L.obLo)}–${inr(L.obHi)}</span></div>`;
    rows += `<div class="row"><span class="k">Z/${obLv('SL', s.side)}</span><span>${inr(L.E)} · <span style="color:var(--amber)">${inr(L.SL)}</span></span></div>`;
    rows += `<div class="row"><span class="k">${obLv('T1', s.side)}/${obLv('T2', s.side)}</span><span><span style="color:rgb(${SCHI[s.side]})">${inr(L.T1)} · ${inr(L.T2)}</span>${two ? '' : ' · 1:' + L.rr.toFixed(1)}</span></div>`;
    if (two) rows += `<div class="row"><span class="k">R:R</span><span>1:${L.rr.toFixed(1)}</span></div>`;
    // the pick rule, spelled out: top 3 per side, no event names, at most 2 per sector
    const picks = s.side > 0 ? M.buyPicks : M.sellPicks;
    let st;
    if (s.pick) st = `<span style="color:rgb(${SCHI[s.side]});font-weight:700">LEADER · ${s.side > 0 ? 'BULLISH' : 'BEARISH'} #${s.pick}</span>`;
    else if (s.secCap) { const mates = picks.filter(x => x.sec === s.sec).map(x => x.s); st = `NOT PICKED · sector cap: ${s.sec} ×${mates.length} (${mates.join(', ')})`; }
    else st = `NOT PICKED · outside top 3 ${s.side > 0 ? 'bulls' : 'bears'}`;
    rows += `<div class="row note${!s.pick && s.secCap ? ' full' : ''}"><span class="k">rule</span><span>${st}</span></div>`;
  } else if (!s.event) {
    rows += `<div class="row"><span class="k">gate</span><span style="color:var(--ink-3)">below cut · no signal</span></div>`;
  } else rows += `<div class="row"><span class="k">status</span><span style="color:var(--amber)">EVENT RISK · NO TRADE</span></div>`;
  rows += '</div>';
  return `<div class="h"><div class="mg" style="background:linear-gradient(135deg,${s.event ? '#6b4a10' : sideCol(s.side, 'Deep')},#0A0F17)">${monogram(s)}</div><div><div class="t">${s.s}</div><div class="n">${s.n} · ${s.sec}</div></div></div>${rows}`;
}
function inspectorSpark(parent, s, w, scale, h = 24, cls = '') {
  const rgb = s.event ? '255,176,32' : SC[s.side];
  const { ctx } = localCanvas(parent, w, h, scale, cls);
  let mn = 1e9, mx = -1e9; for (let t = 0; t <= NT; t += 3) { mn = Math.min(mn, s.P[t]); mx = Math.max(mx, s.P[t]); }
  const yOf = v => 2 + (mx - v) / (mx - mn || 1) * (h - 4);
  ctx.strokeStyle = `rgba(${rgb},.95)`; ctx.lineWidth = 1.2; ctx.lineJoin = 'round'; ctx.beginPath(); for (let t = 0; t <= NT; t += 3) { const x = t / NT * (w - 4) + 1, y = yOf(s.P[t]); t ? ctx.lineTo(x, y) : ctx.moveTo(x, y); } ctx.stroke();
  ctx.fillStyle = `rgba(${rgb},.12)`; ctx.lineTo(w - 3, h); ctx.lineTo(1, h); ctx.closePath(); ctx.fill();
  const ly = yOf(s.P[NT - (NT % 3)]); ctx.fillStyle = `rgb(${SCHOT[s.side > 0 ? 1 : -1]})`; ctx.beginPath(); ctx.arc(w - 3, ly, 1.8, 0, 7); ctx.fill();
}
function showInspector(s, e) {
  const i = $('#inspector'); if (!i) return;
  i.style.setProperty('--sc', s.event ? '255,176,32' : SC[s.side]);
  window.OrderbookUI.patchMarkup(i,inspectorHTML(s)+'<div class="rank-position-note"'+(window.OrderbookUI.rankPositionNote(s.s)?'':' hidden')+'>'+window.OrderbookUI.rankPositionNote(s.s)+'</div><div class="ichart" data-render-key="inspector-chart"></div>');
  inspectorSpark(i, s, Math.round(92 * S.tx), S.s * S.dpr, Math.round(18 * S.tx), 'spk');
  i.classList.toggle('wide', !!(s.L && s.x && !s.event));   // a popup with a full-day chart gets the room for it
  obInspectorChart(i, s, Math.round(376 * S.tx), Math.round(238 * S.tx), S.tx, S.s * S.dpr, false);   // 238: 150 + the room the two-to-a-line stats freed, then +30% (user request)
  obLockNote(i);   // a locked preview: Access Locked on the chart, the Unlock line under it (terminal_locked.js)
  window.OrderbookUI.detailButton(i,s.local);if(i._sym!==s.s){i._cand=null;i._fixed=null;}i._sym=s.s;
  i.classList.add('on'); placeInspector(e);
}
/* ---- inspector placement: never on another ticket, never over the lit chain, always fully on-stage ----
   Candidates are scored against sampled points of the hovered stock's lineage (thread, crosshair, bar, fibre,
   tile, bridge) plus the ticket column; the cheapest wins, with a little hysteresis so it does not flip-flop. */
function rectHits(r, pts, pad) { let n = 0; for (const p of pts) if (p[0] > r.x - pad && p[0] < r.x + r.w + pad && p[1] > r.y - pad && p[1] < r.y + r.h + pad) n++; return n; }
function rectOverlap(a, b) { const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y); return w > 0 && h > 0 ? w * h : 0; }
const CHAIN_PTS = { sym: null, G: null, pts: [] };
function chainSamples(sym, withCross, cy) {
  const s = M.bySym[sym]; if (!s) return [];
  if (CHAIN_PTS.sym !== sym || CHAIN_PTS.G !== G) {
    const ch = chainFor(s); const pts = [];
    ch.segs.forEach(sg => { for (let i = 1; i < sg.length; i++) { const [x0, y0] = sg[i - 1], [x1, y1] = sg[i]; const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 6)); for (let k = 0; k <= n; k++) pts.push([x0 + (x1 - x0) * k / n, y0 + (y1 - y0) * k / n]); } });
    CHAIN_PTS.sym = sym; CHAIN_PTS.G = G; CHAIN_PTS.pts = pts;
  }
  if (!withCross) return CHAIN_PTS.pts;
  const pts = CHAIN_PTS.pts.slice(); for (let x = 66; x <= 690; x += 8) pts.push([x, cy]);
  return pts;
}
const SPINE_PTS = { G: null, pts: [] };
function spineSamples() {
  if (SPINE_PTS.G === G) return SPINE_PTS.pts;
  const pts = []; let src = [];
  try { src = (FX.spine && FX.spine.pts) || spinePts(G).pts; } catch (e) { src = [[66, G.yT], [690, G.yT], [810, G.yS], [1354, G.yS]]; }
  for (let i = 1; i < src.length; i++) { const [x0, y0] = src[i - 1], [x1, y1] = src[i]; const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 8)); for (let k = 0; k < n; k++) pts.push([x0 + (x1 - x0) * k / n, y0 + (y1 - y0) * k / n]); }
  SPINE_PTS.G = G; SPINE_PTS.pts = pts; return pts;
}
function placeInspector(e) {
  const i = $('#inspector'); if (!i || !e || !i.classList.contains('on')) return;
  const [x, y] = toStage(e); const W = i.offsetWidth || 260 * S.tx, H = i.offsetHeight || 170 * S.tx;
  const M8 = 8, Hd = G.Hd, sym = i._sym;
  const fit = r => { r.x = clamp(r.x, M8, 1920 - W - M8); r.y = clamp(r.y, M8, Hd - H - M8); r.w = W; r.h = H; return r; };
  const tkEl = e.target && e.target.closest && e.target.closest('.ticket, .bridge');
  const tileEl = !tkEl && e.target && e.target.closest && e.target.closest('.tile');
  const tk = tkEl ? G.ticketBy[tkEl.dataset.k] : null;
  const T = G.tileBy[sym];
  const fixedKey = tk ? 'k:' + sym : tileEl && T ? 't:' + sym : null;
  if (fixedKey && i._fixed === fixedKey + W + 'x' + H) return;         // anchored placements do not follow the cursor
  const D = { x: 1368 - 6, y: 0, w: 1920, h: Hd };                  // ticket column (+ a hair of air)
  const cands = [];
  let pts, anchor, spW = 3;
  if (tk && !T) {
    // left of the ticket column, over the dimmed mosaic beside the lit tile; slide vertically off the fibre
    pts = chainSamples(sym, false);
    const xr = T ? T.x - 10 - W : 1368 - 10 - W; const ideal = tk.side > 0 ? tk.y : tk.y + tk.h - H;
    for (let yy = M8; yy <= Hd - H - M8; yy += 6) cands.push({ r: fit({ x: xr, y: yy }), key: 'L' + yy, pref: Math.abs(yy - ideal) });
    anchor = [tk.x, tk.cy]; spW = 6;
  } else if ((tk || tileEl) && T) {
    // around the tile, on the side facing away from its fibre (bull fibres arrive from above-left, bear from below-left)
    pts = chainSamples(sym, false);
    const s = M.bySym[sym]; const fy = s ? G.laneY(s.lane) : T.cy; const away = fy < T.cy ? 1 : -1;   // +1: place below
    // the popup always touches its tile: beside it (level with it) or directly above / below it
    const g = 10, spots = [];
    for (const xx of [T.x - g - W, T.x + T.w + g]) for (let yy = T.cy - H + 28; yy <= T.cy - 28; yy += 8) spots.push([xx, yy]);
    for (const xx of [T.x + T.w - W, T.x, T.x + (T.w - W) / 2]) spots.push([xx, T.y - g - H], [xx, T.y + T.h + g]);
    for (const [xx, yy] of spots) {
      const r = fit({ x: xx, y: yy }); const cy = r.y + H / 2;
      const wrong = away > 0 ? (cy < T.cy ? 40 : 0) : (cy > T.cy ? 40 : 0);
      const half = (cy - G.yS) * (T.cy - G.yS) < 0 ? 300 : 0;       // stay in the tile's own half (BUY above / SELL below)
      cands.push({ r, key: 'T' + Math.round(xx) + ':' + Math.round(yy), pref: Math.hypot(r.x + W / 2 - (T.x + T.w / 2), cy - T.cy) * .08 + wrong + half });
    }
    anchor = [T.x + T.w / 2, T.cy]; spW = 8;
  } else {
    // plume lane / ladder bar: follow the cursor, choose the quadrant that keeps the thread and crosshair clear
    pts = chainSamples(sym, true, y);
    const g = 22; [[x + g, y + g], [x + g, y - g - H], [x - g - W, y + g], [x - g - W, y - g - H], [x + g, y - H / 2], [x - g - W, y - H / 2]].forEach((p, k) => cands.push({ r: fit({ x: p[0], y: p[1] }), key: 'Q' + k, pref: k * 2 }));
    anchor = [x, y];
  }
  const sp = spineSamples();
  const litTile = T ? { x: T.x - 3, y: T.y - 3, w: T.w + 6, h: T.h + 6 } : null;
  let best = null;
  cands.forEach(c => {
    const r = c.r; let sc = c.pref;
    sc += rectHits(r, pts, 6) * 60;                                   // covering the lit lineage
    sc += rectHits(r, sp, 2) * spW;                                    // covering the spine (the reading line)
    sc += rectOverlap(r, D) * 4;                                       // covering any ticket
    if (litTile) sc += rectOverlap(r, litTile) * 2;                    // covering the lit tile itself
    if (!tk && !tileEl) { const cx = clamp(anchor[0], r.x, r.x + W), cy = clamp(anchor[1], r.y, r.y + H); if (cx === anchor[0] && cy === anchor[1]) sc += 1e6; } // never under the cursor
    if (i._cand && c.key === i._cand) sc -= 40;                        // hysteresis
    c.sc = sc; if (!best || sc < best.sc) best = c;
  });
  if (!best) return;
  i._cand = best.key; i._fixed = fixedKey ? fixedKey + W + 'x' + H : null;
  i._at = anchor; i._atG = G;   // the point it answers, on this layout: a pin put back after a re-render answers it again (terminal_find.js)
  // accent edge faces the thing it describes
  const cx = best.r.x + W / 2, cy = best.r.y + H / 2;
  i.dataset.face = Math.abs(anchor[0] - cx) / W > Math.abs(anchor[1] - cy) / H ? (anchor[0] > cx ? 'r' : 'l') : (anchor[1] > cy ? 'b' : 't');
  css(i, { left: Math.round(best.r.x), top: Math.round(best.r.y) });
}
function bindInteractions() {
  const st = $('#stage'); if (st._bound) return; st._bound = true;
  st.addEventListener('mousemove', e => {
    if (S.stacked) return;
    FX.ptr = [e.clientX,e.clientY];if(e.target.closest('#inspector')){clearTimeout(inspectorHideTimer);return;}if(FX.show)return;   // the build show plays untouched: the hover waits for its end
    const tEl = e.target.closest('[data-k]');
    if (tEl && (tEl.classList.contains('tile') || tEl.classList.contains('ticket') || tEl.classList.contains('bridge'))) { setBrush({ kind: 'stock', sym: tEl.dataset.k, rev: FX.hover && FX.hover.sym === tEl.dataset.k ? FX.hover.rev : performance.now() }, e); return; }
    if (tEl && tEl.classList.contains('anom')) { setBrush({ kind: 'anomaly', sym: M.eventSym, t0: performance.now() }, e); return; }
    const pz = e.target.closest('#crest .pulse'); if (pz) { setBrush(obPulseHit(pz, e), e); return; }
    const chip = e.target.closest('#chips .chip'); if (chip) { setBrush({ kind: 'sector', sec: chip.dataset.sec }, e); return; }
    const [x, y] = toStage(e);
    if (x >= 66 && x <= 696 && y >= G.T0 && y < G.T1) {const paths=G.hitPaths??=M.lanes.map(stock=>({stock,points:threadPts(stock,0,G)})),stock=threadHit(paths,x,y);if(stock)setBrush({kind:'stock',sym:stock.s},e);return;}
    setBrush(null);
  });
  st.addEventListener('mouseleave', () => { FX.ptr = null; setBrush(null); });
  st.addEventListener('click',e=>{if(e.target.closest('#inspector'))return;const compact=e.target.closest('[data-inspect-chart]'),card=compact?.closest('[data-k]');if(card&&M.bySym[card.dataset.k]){setBrush({kind:'stock',sym:card.dataset.k},e);FX.pinned=Object.assign({},FX.hover);return;}
    if (FX.pinned) { FX.pinned = null; applyBrush(FX.hover, e); return; }
    if (FX.hover) FX.pinned = Object.assign({}, FX.hover);
  });
  window.addEventListener('keydown', e => {
    if (e.key === 'Escape') { FX.pinned = null; FX.hover = null; applyBrush(null); }
    if ((e.key === 'r' || e.key === 'R') && !e.metaKey && !e.ctrlKey && !S.stacked) startShow();
  });
  const br=$('#brand');st.addEventListener('dblclick',e=>{const tile=e.target.closest('[data-k]');if(tile){window.OrderbookUI.openDetail(tile.dataset.k);return;} if (e.target.closest('#brand, #crest .pulse')) startShow(); });
  window.addEventListener('mousemove', e => {
    if (S.stacked || S.reduced) return; const ly = $('#lyLight'); if (!ly) return;
    const dx = (e.clientX / window.innerWidth - .5) * 24, dy = (e.clientY / window.innerHeight - .5) * 24; ly.style.transform = `translate(${dx.toFixed(1)}px,${dy.toFixed(1)}px)`;
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden) FX.running = false; else if (!FX.running && !S.stacked) { FX.running = true; FX.last = 0; requestAnimationFrame(fxLoop); } });
}

/* ================= stacked (phone / portrait) layout: the vertical pipeline =================
   The desktop's left → right funnel (market → flow → gate → contenders in tiers → six setups) read top → bottom
   (user request: the phone must carry everything the desktop has, as premium). Injected by tools/patch_terminal.py
   inside the page's main script, in place of the old stacked region; renderStack() stays the entry point that
   boot / go / rerender / onUpdate / lateFonts call.

   Page: #stack = #phNav (sticky station nav) + .phpage > #phBody (swapped whole on every rebuild) + #sheet + #phScrim
   + #phLoupe. A rebuild (new minute, width or theme change, late fonts) is built section by section into a hidden
   holder of the same width, then swapped in one task with the reader's place restored (role-keyed [data-anchor]).
   A height-only resize (URL bar, keyboard, status strip) never rebuilds (phKeep).

   HOOKS FOR THE MOTION LAYER (tools/terminal_phone_fx.js; everything below is static and complete without it):
   - PH.secs: the section registry, in page order. Each entry {key, station, el, kind, side, pick, vis, risen}:
     keys 'market', 'flow', 'branch:bull', 'bay:bull:1..3', 'branch:bear', 'bay:bear:1..3', 'event'.
     PH.intro[kind](sec) runs the first time a section comes into view (never again: S.risen keeps the key through
     rebuilds); the motion layer owns the trigger (its own observer, set up on every swap) and the intros.
     sec.vis is kept current (IntersectionObserver) for "animate only what is on screen".
   - PH.overUnder(ctx, now, F): drawn on the flow overlay after it is cleared, under the brush chain (particles,
     flashes); PH.hurry(): a tap during an intro asks it to finish quickly and sets PH.holdUntil (the tap waits).
   - PH.flow: the flow composite {el, fx, AX, padT, yO, Gp, cv:{walls, axis, plume, ladder, spine, over}, octx,
     X(x), Y(y) design → css px, lane(k) → css y, node:{beacon, now, gate}, cnt:{all, gate}, motes, nowline, nowglow}.
     PH.drawOverlay(now) redraws the brush chain on cv.over (the static chain; call it per frame for marching dashes).
   - PH.lens[1|-1]: the lens bands {el, cv, ctx, w, h, slitY, rimY, notch:{sym→x}, land:{sym→x}, draw(hiSet)}.
   - PH.tiers: [{side, key, el, rows:[{el, h}], tiles:[T]}]; PH.tiles: every phone tile T (tile objects of buildTile,
     with T.el / T.cv / T.rd), PH.tileBy[sym].
   - PH.bays: [{side, pick, s, el, tile:T, bridge, ret, TK}] (TK.el = the card); PH.eventBay the same for the event.
   - PH.spine: {el, top, bottom, nodes:[{key, el, y, cnt}]} (y in #phBody px); nodes flare with class 'flare'.
   - PH.rail: {el, chips:[el]}; PH.crest: the PULSE object of the crest; PH.nav: the nav element.
   - PH.onSwap / PH.onSelect: arrays of callbacks; PH.holdUntil (performance.now ms): taps wait for an intro;
     PH.introBusy(): return true while an intro plays (a pending minute swap waits for it).
   - phFrame(fn) adds a per-frame callback to the one phone rAF loop (fn(now) → false to remove it).
   - Diagnostics: PH.buildMs (ms per build task, in order), PH.swapMs, PH.lastAnchor (the place kept by the last swap). */
const PH = {
  inited: false, gen: 0, cw: 0, theme: '', wide: false, side: false, navH: 44,
  root: null, page: null, nav: null, body: null, sheet: null, scrim: null, loupe: null,
  secs: [], flow: null, lens: {}, tiers: [], tiles: [], tileBy: {}, bays: [], eventBay: null, spine: null, rail: null, crest: null,
  sel: null, sh: { open: false, kind: '', sym: '', sec: '', detent: 'half', list: null, i: -1, filter: 'all', fside: 0, q: '' },
  obs: [], finger: false, lastScroll: 0, holdUntil: 0, frames: new Set(), looping: false,
  intro: { market() { }, flow() { }, branch() { }, bay() { }, event() { } },
  introBusy: () => false, hurry: null, overUnder: null, onSwap: [], onSelect: []
};
const PH_TRI = { 1: '<svg class="tri" viewBox="0 0 8 8" aria-hidden="true"><path d="M4 1.2l3.2 5.4H.8z"/></svg>', '-1': '<svg class="tri" viewBox="0 0 8 8" aria-hidden="true"><path d="M4 6.8L.8 1.4h6.4z"/></svg>' };
const PH_REACTOR = `<div class="halo"></div><svg width="40" height="40" viewBox="0 0 40 40"><g class="r1"><circle cx="20" cy="20" r="11" fill="none" stroke="rgba(232,241,255,.75)" stroke-width="1.2" stroke-dasharray="3 3"/></g><g class="r2"><circle cx="20" cy="20" r="17" fill="none" stroke="rgba(169,184,255,.55)" stroke-width="1" stroke-dasharray="6 4"/></g></svg><div class="core"></div>`;
const phEsc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const phSd = side => side > 0 ? 'bull' : 'bear';
const phYield = () => new Promise(r => setTimeout(r, 0));
function phStatus(s) {
  if (s.event) return { t: 'EVENT RISK', c: 'ev' };
  if (s.pick) return { t: (s.side > 0 ? 'BULLISH' : 'BEARISH') + ' #' + s.pick, c: s.side > 0 ? 'up' : 'dn', pk: 1 };
  if (s.sel) return { t: 'CONTENDER #' + s.rank, c: s.side > 0 ? 'up' : 'dn' };
  return { t: 'HERD', c: 'hd' };
}
function phSideVars(e, side, ev) {
  e.style.setProperty('--sc', ev ? '255,176,32' : SC[side]); e.style.setProperty('--hi', ev ? '255,176,32' : SCHI[side]); e.style.setProperty('--hot', ev ? '255,176,32' : SCHOT[side]);
  return e;
}

/* ---------------- geometry for a content width W ---------------- */
// a short frame (landscape phone): the row variant from 600 wide and a plume capped so the flow and its header fit one
// screen under the nav (the composite is the plume + ~63 px, the header 34)
function phShort(W) { return window.innerHeight <= 500 && W >= 600; }
function phGeo(W) {
  const short = phShort(W), wide = W >= 700 || short, AX = 48, fx = (W - AX) / 636;   // design x 66..702 → css AX..W (the axis column is AX wide)
  const focused=document.documentElement.classList.contains('terminal-focus-active');const plumeH = focused?Math.max(100,window.innerHeight-54-50-12*fx-14):short ? Math.max(150, Math.min(0.6 * W, window.innerHeight - (PH.navH || 40) - 106)) : wide ? 0.6 * W : 1.05 * W;   // the plume area, css px
  return {
    W, wide, short, focused, AX, fx, HdP: Math.round(plumeH / fx) + 152, crestH: wide ? 120 : 100, secCols: wide ? 5 : W < 360 ? 2 : 3,
    tier: { c4: { n: wide ? 8 : 4, base: 64 }, c3: { n: wide ? 5 : 3, base: 84 }, c2: { n: wide ? 4 : 2, base: 100 } },
    gap: 6, lensH: wide ? 84 : 72, stripH: 72
  };
}
function phContentW() { return Math.max(240, (PH.page ? PH.page.clientWidth : window.innerWidth) - (document.documentElement.classList.contains('terminal-focus-active')?16:38)); }

/* ---------------- persistent shell: nav, page, sheet, scrim, loupe; one set of listeners ---------------- */
function phInit() {
  if (PH.inited) return;
  PH.inited = true;
  const root = PH.root = $('#stack'); root.innerHTML = '';
  root.setAttribute('aria-label', 'Order Block terminal');
  const nav = PH.nav = el('nav', 'phnav', root); nav.id = 'phNav'; nav.setAttribute('aria-label', 'Stations');
  nav.innerHTML = `<div class="phnavin">
    <button class="phn" data-act="nav" data-to="market" aria-label="Market"><span class="c">MARKET</span><span class="bd"><i class="b"></i><i class="r"></i></span></button>
    <button class="phn" data-act="nav" data-to="flow" aria-label="Flow"><span class="c">FLOW</span><b class="n" data-n="all">·</b></button>
    <button class="phn up" data-act="nav" data-to="bull" aria-label="Bullish contenders"><span class="c">${PH_TRI[1]}TOP</span><b class="n" data-n="bull">·</b></button>
    <button class="phn dn" data-act="nav" data-to="bear" aria-label="Bearish contenders"><span class="c">${PH_TRI[-1]}TOP</span><b class="n" data-n="bear">·</b></button>
    <button class="phn find" data-act="find" aria-label="Find a stock"><svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="8.6" cy="8.6" r="5.6"/><path d="M12.8 12.8L17 17"/></svg></button>
  </div><div class="phprog"><i></i></div>`;
  PH.page = el('div', 'phpage', root);
  const sheet = PH.sheet = el('div', 'sheet phsheet', root); sheet.id = 'sheet';
  sheet.setAttribute('role', 'dialog'); sheet.setAttribute('aria-hidden', 'true'); sheet.setAttribute('aria-label', 'Details');
  PH.scrim = el('div', 'phscrim', root); PH.scrim.id = 'phScrim';
  PH.loupe = el('div', 'phloupe', root); PH.loupe.id = 'phLoupe';
  phRouterBind(root);
  phSheetBind(sheet);
  window.addEventListener('scroll', phOnScrollEv, { passive: true });
  window.addEventListener('resize', phOnResize);
  window.addEventListener('keydown', phOnKey);
  document.addEventListener('visibilitychange', () => { if (!document.hidden&&window.OB_TERMINAL_ACTIVE!==false) phLoopKick(); });
}

/* ---------------- entry point: build (hidden, chunked, generation-guarded) then swap ---------------- */
function renderStack() {
  phInit();
  // a desktop build show cut short by a stage → phone switch is settled, or FX.show would hold every minute update
  if (FX.show) { try { if (typeof settleShow === 'function') settleShow(); } catch (e) { } FX.show = false; }
  FX.ptr = null;
  FX.running = false;                                   // the desktop FX loop never runs under the phone
  S.s = 1; S.dpr = Math.min(2, window.devicePixelRatio || 1); S.k = S.dpr; S.tx = 1; S.tier3 = true;
  document.documentElement.style.setProperty('--tx', 1);
  PH.risen = S.risen || (S.risen = new Set());
  phSideMode();
  PH.deferred?.cancel();PH.deferred=null;
  const gen = ++PH.gen;
  phBuild(gen,ATOMIC_THEME).catch(e => {if(gen!==PH.gen)return;PH.deferred?.cancel();PH.deferred=null;const placeholder=PH.body?.querySelector('.phremaining-loading');if(placeholder){placeholder.classList.add('failed');placeholder.innerHTML='<p>Chart section could not load.</p><button type="button" data-act="retry">Retry chart</button>';}console.warn('phone build failed',e);});
}
async function phBuild(gen,atomic=false) {
  const W = phContentW(), geo = phGeo(W), m = M;
  const B = { gen, atomic, firstReveal:!PH.initialReady, M: m, W, geo, wide: geo.wide, secs: [], tiers: [], tiles: [], tileBy: {}, bays: [], lens: {}, eventBay: null };
  const holder = el('div', 'phnext'); PH.page.appendChild(holder);
  const body = B.body = el('div', 'phbody' + (geo.wide ? ' wide' : '') + (geo.wide && W < 700 ? ' r3' : ''), holder);   // each body carries its own variant
  const steps = [phBuildMarket, b => phBuildFlow(b, 0), b => phBuildFlow(b, 1), b => phBuildFlow(b, 2), b => phBuildBranch(b, 1), b => phBuildBays(b, 1), b => phBuildBranch(b, -1), async b => { await phBuildBays(b, -1); phBuildEvent(b); }, phBuildFoot];
  B.ms = [];
  const lazy=!document.documentElement.classList.contains('terminal-focus-active')&&!PH.restRequested&&typeof IntersectionObserver!=='undefined';
  for (const step of steps) {
    if (gen !== PH.gen || m !== M || !S.stacked) { phZero(holder); holder.remove(); return; }   // !S.stacked: the frame went to the desktop stage
    const t0 = performance.now(); await step(B); B.ms.push(Math.round(performance.now() - t0));   // PH.buildMs: one task per section
    if(B.ms.length===1&&(lazy||B.firstReveal&&!B.atomic)){
      let resume,finish,observer;
      if(lazy){
        B.restRoot=el('div','phremaining',B.body);B.restRoot.style.minHeight=Math.ceil(W*1.4)+'px';
        B.placeholder=el('div','phremaining-loading',B.restRoot);B.placeholder.setAttribute('role','status');B.placeholder.setAttribute('aria-label','Loading flow and ranked stocks');
        B.placeholder.innerHTML='<div class="phloading-axis"></div><div class="phloading-cards"><i></i><i></i><i></i></div>';
        const gate=new Promise(resolve=>{resume=resolve;});const finished=new Promise(resolve=>{finish=resolve;});
        const deferred={gen,start(){if(gen!==PH.gen)return Promise.resolve(false);PH.restRequested=true;observer?.disconnect();resume(true);return finished;},cancel(){observer?.disconnect();resume(false);finish(false);},finish};PH.deferred=deferred;B.deferred=deferred;
        B.resume=gate;
        observer=new IntersectionObserver(entries=>{if(entries.some(entry=>entry.isIntersecting))deferred.start();},{rootMargin:'0px',threshold:0});observer.observe(B.restRoot);
      }
      B.cw=W;B.theme=document.documentElement.dataset.theme||'dark';B.body.dataset.renderTheme=B.theme;B.primaryReady=true;phSwap(B,holder);
      if(lazy){if(!await B.resume)return;if(gen!==PH.gen||m!==M||!S.stacked)return;performance.mark('orderbook-phone-sections-start');}
    }
    if(!atomic)await phYield();
  }
  if (gen !== PH.gen || m !== M || !S.stacked) { phZero(holder); holder.remove(); return; }
  B.cw = W; B.theme = document.documentElement.getAttribute('data-theme') || 'dark';
  B.body.dataset.renderTheme=B.theme;
  B.placeholder?.remove();if(B.restRoot)B.restRoot.style.minHeight='';B.complete=true;phSwap(B, holder);
}
/* the swap waits while a finger is down, while the page scrolls (idle ≥150 ms) and while an intro plays */
function phSwap(B, holder) {
  if (B.gen !== PH.gen || !S.stacked) { phZero(holder); holder.remove(); return; }   // never takes G / PULSE from the desktop stage
  if (PH.body) {
    const busy = PH.introBusy && PH.introBusy();
    if (!B.atomic&&(PH.finger || performance.now() - PH.lastScroll < 150 || busy)) { setTimeout(() => phSwap(B, holder), busy ? 300 : 160); return; }
  }
  const first = !PH.body, tSwap = performance.now();
  const a = first ? phAnchorStored() : B.cw !== PH.cw && PH.idleA && PH.idleA.cw === PH.cw ? PH.idleA.a : phAnchorCapture();
  const shTop = PH.sh.open ? phSheetScrollTop() : 0;
  const old = PH.body;
  if (old&&old!==B.body) { old.replaceWith(B.body); phZero(old); } else if(!old) PH.page.insertBefore(B.body, holder);
  holder.remove();
  PH.obs.forEach(o => o.disconnect()); PH.obs = [];
  PH.body = B.body; PH.cw = B.cw; PH.theme = B.theme; PH.wide = B.wide; PH.short = B.geo.short;PH.focused=B.geo.focused;PH.focusHeight=innerHeight;
  PH.secs = B.secs; PH.flow = B.flow; PH.lens = B.lens; PH.tiers = B.tiers; PH.tiles = B.tiles; PH.tileBy = B.tileBy;
  PH.bays = B.bays; PH.eventBay = B.eventBay; PH.rail = B.rail; PH.buildMs = B.ms;
  G = PH.flow ? PH.flow.Gp : G;                          // threadPts / shimmer helpers read G: the phone's own layout
  phCrest(B);                                            // PULSE is one global: the crest is built in its visible box, last
  phSpineLayout();
  phAnchorRestore(a); PH.lastAnchor = a;
  phObserve();
  phNavCounts();
  if (PH.sel && !phSelValid(PH.sel)) PH.sel = null;
  phApplySel();
  if (PH.sh.open) phSheetRender(true, shTop);
  phOnScroll();
  if(B.firstReveal){PH.secs.forEach(sec=>{PH.risen.add(sec.key);sec.risen=true;});PH.tiers.forEach(t=>PH.risen.add(phTierKey(t)));PH.body.classList.add('phquick-reveal');}
  PH.onSwap.forEach(f => { try { f(B); } catch (e) { console.warn(e); } });
  if(B.primaryReady||B.complete)PH.initialReady=true;if(B.complete){if(PH.deferred===B.deferred)PH.deferred=null;B.deferred?.finish(true);performance.mark('orderbook-phone-sections-ready');}
  parent.postMessage({type:'orderbook-terminal-painted'},location.origin);
  PH.swapMs = Math.round(performance.now() - tSwap);
}
function phZero(root) { root.querySelectorAll('canvas').forEach(c => { c.width = 0; c.height = 0; }); }
/* resize filter: a height-only resize (URL bar, keyboard, status strip) or the same theme again keeps the page */
function phKeep() {
  if (!PH.body || !PH.page) return false;
  const th = document.documentElement.getAttribute('data-theme') || 'dark';
  const W = phContentW();
  return W === PH.cw && th === PH.theme && phShort(W) === !!PH.short&&document.documentElement.classList.contains('terminal-focus-active')===!!PH.focused&&(!PH.focused||PH.focusHeight===innerHeight);   // a rotation into / out of a short frame rebuilds
}
function phOnResize() {
  if (!S.stacked || !PH.body) return;
  phSideMode();
  if (PH.sh.open) phDetent(PH.sh.detent, false);
  phObserveNav();
  phOnScroll();
}
function phSideMode() {
  const side = !!(window.matchMedia && window.matchMedia('(max-height: 500px)').matches) || phContentW() >= 700;
  PH.side = side; if (PH.root) PH.root.classList.toggle('phside', side);
  PH.navH = PH.nav ? PH.nav.offsetHeight || 44 : 44;
}

/* ---------------- anchors: role keys, never symbols ---------------- */
function phNavBottom() { return PH.nav ? PH.nav.getBoundingClientRect().bottom : 0; }
function phAnchorCapture() {
  if (!PH.body) return null;
  if (window.scrollY < 2) return { top: true };
  const nb = phNavBottom(), list = [...PH.body.querySelectorAll('[data-anchor]')];
  const rec = (e, r) => { const st = e.closest('[data-station]'); return { key: e.dataset.anchor, off: r.top - nb, frac: r.top < nb ? (nb - r.top) / Math.max(1, r.height) : 0, st: st && st.dataset.station }; };
  for (let i = 0; i < list.length; i++) {
    const r = list[i].getBoundingClientRect(); if (r.bottom <= nb + 1) continue;
    // only a sliver of this one is left under the nav: the reader is on the next one (when it starts in the upper half)
    if (r.top < nb && r.bottom - nb < Math.min(90, r.height * 0.25) && list[i + 1]) {
      const r2 = list[i + 1].getBoundingClientRect(); if (r2.top - nb < window.innerHeight * 0.5) return rec(list[i + 1], r2);
    }
    return rec(list[i], r);
  }
  return null;
}
function phAnchorRestore(a) {
  if (!a) return;
  if (a.top) { if (window.scrollY) window.scrollTo({ top: 0, behavior: 'instant' }); return; }
  const e = PH.body.querySelector(`[data-anchor="${a.key}"]`) || (a.st && PH.body.querySelector(`[data-station="${a.st}"]`));
  if (!e) return;
  // the same element at the same place: by the fraction scrolled past when it started above the nav (its height may
  // differ in the new layout, e.g. after a rotation), else by its offset under the nav
  const r = e.getBoundingClientRect(), same = e.dataset.anchor === a.key;
  const want = !same ? 0 : a.frac > 0 ? -a.frac * r.height : a.off;
  const dy = r.top - phNavBottom() - want;
  if (Math.abs(dy) > 0.5) window.scrollTo({ top: Math.max(0, window.scrollY + dy), behavior: 'instant' });
}
const PH_AKEY = 'ob.ph.anchor';
function phDay() { return (obMeta().generated_at_ist || '').slice(0, 10); }
/* the idle anchor: the place captured when scrolling settles under the current layout. A width / orientation rebuild
   restores it (the old body at the new width, and the browser's scroll clamp, would place the reader wrong) */
function phAnchorSave() {
  if (!PH.body || phContentW() !== PH.cw) return;       // the layout on screen is stale (mid rotation): keep the last good place
  const a = phAnchorCapture(); if (!a) return;
  PH.idleA = { a, cw: PH.cw };
  try { sessionStorage.setItem(PH_AKEY, JSON.stringify(Object.assign({ day: phDay() }, a))); } catch (e) { }
}
function phAnchorStored() {
  try { const a = JSON.parse(sessionStorage.getItem(PH_AKEY) || 'null'); if (a && a.day === phDay()) return a; } catch (e) { }
  return null;
}

/* ---------------- section scaffolding ---------------- */
function phSection(B, station, kind, key, extra) {
  const sec = el('section', 'phsec', B.restRoot||B.body); sec.dataset.station = station;
  const rec = Object.assign({ key, station, el: sec, kind, vis: false, risen: false }, extra || {});
  B.secs.push(rec);
  return rec;
}
function phHead(parent, anchor, html, cls) {
  const h = el('header', 'phhd' + (cls ? ' ' + cls : ''), parent, html); h.dataset.anchor = anchor; return h;
}
function phCntBtn(parent, n, act, extra, cls) {
  const b = el('button', 'cnt phcnt' + (cls ? ' ' + cls : ''), parent, `<b>${n}</b>`);
  b.dataset.act = act; b.type = 'button'; if (extra) Object.assign(b.dataset, extra);
  return b;
}

/* ---------------- MARKET: crest (built after the swap), the six setups at a glance, sectors ---------------- */
function phBuildMarket(B) {
  const m = B.M, rec = phSection(B, 'market', 'market', 'market');
  phHead(rec.el, 'hd:market', `<b>MARKET</b><span>${m.lanes.length} STOCKS · AS OF ${obEndLabel()}</span>`);
  const crest = el('div', 'phcrest pulse', rec.el); crest.dataset.anchor = 'market';
  css(crest, { height: B.geo.crestH }); B.crestBox = crest;
  // the six setups at a glance (the desktop shows the six tickets on its first screen)
  const picks = [[1, m.buyPicks || []], [-1, m.sellPicks || []]], nPick = picks[0][1].length + picks[1][1].length;
  const rail = el('div', 'phrail', rec.el); rail.dataset.anchor = 'rail';
  const hd = el('div', 'phrailhd', rail);
  el('div', 'reactor phreact', hd, PH_REACTOR);
  phCntBtn(hd, nPick, 'list', { filter: 'setups' }, 'c6');
  el('span', 'k', hd, 'SETUPS');
  if (B.W >= 340) el('span', 'sub', hd, 'TAP TO JUMP · HOLD FOR DETAILS');
  const grid = el('div', 'phrailg', rail), chips = [];
  picks.forEach(([side, list]) => list.forEach(s => {
    const c = phSideVars(el('button', 'phpick ' + (side > 0 ? 'up' : 'dn'), grid), side);
    c.type = 'button'; c.dataset.k = s.s; c.dataset.act = 'pick'; c.dataset.bay = `bay:${phSd(side)}:${s.pick}`;
    c.setAttribute('aria-label', `${side > 0 ? 'Bullish' : 'Bearish'} setup ${s.pick}: ${s.s} ${pctStr(s.c)}`);
    c.innerHTML = `<span class="mg">${monogram(s)}</span><span class="tw"><b class="tk">${s.s}</b><span class="ln"><span class="pc">${pctStr(s.c)}</span><span class="rk">#${s.pick}</span></span></span>`;
    chips.push(c);
  }));
  B.rail = { el: rail, chips };
  // sectors, sorted by change
  const secs = (m.D.sectors || []).filter(x => x.n > 0).slice().sort((a, b) => b.chg - a.chg);
  const sw = el('div', 'phsecs', rec.el); sw.dataset.anchor = 'sectors';
  el('div', 'phsub', sw, `<b>SECTORS</b><span>${secs.length}</span>`);
  const g = el('div', 'schips', sw); g.style.gridTemplateColumns = `repeat(${B.geo.secCols},minmax(0,1fr))`;
  secs.forEach(x => {

    const c = el('button', 'chip ' + (x.chg > 0 ? 'up' : 'dn'), g, `<div class="r1"><span class="cap">${x.sec}</span><span class="v" style="color:${x.chg > 0 ? 'rgba(124,255,196,.8)' : 'rgba(255,154,168,.8)'}">${pctStr(x.chg)}</span></div>`);
    c.type = 'button'; c.dataset.sec = x.sec; c.setAttribute('aria-label', `${c.querySelector('.cap').textContent} ${pctStr(x.chg)}, ${x.adv} of ${x.n} up`);
  });
  B.secChips = g;
}
/* one type size for every chip label (buildChips' rule): tracking first, then size; the value never shrinks */
function phFitChips(g){for(const cap of g.querySelectorAll('.chip .cap')){cap.style.fontSize='10px';cap.style.fontWeight='750';cap.style.letterSpacing='0';cap.title=cap.textContent;}}

function phCrest(B) {
  const box = B.crestBox; if (!box) return;
  // the crest's scale-end labels are drawn at 8.5·tx: tx lifts them to 10 px on the phone
  PH.crest = obPulse(box, B.M, B.W, B.geo.crestH, S.dpr, true, 10 / 8.5);
  phFitChips(B.secChips);
  phFitRail(B.rail);
}
/* the six setup chips: one ticker size for all six (the longest sets it), never under 11 px */
function phFitRail(R) {
  if (!R || !R.chips.length) return;
  const tks = R.chips.map(c => c.querySelector('.tk')), over = () => tks.some(t => t.scrollWidth > t.clientWidth + 0.5);
  let fs = 15, n = 12; tks.forEach(t => { t.style.fontSize = ''; t.style.letterSpacing = ''; });
  while (over() && fs > 10 && n--) { fs -= 0.5; tks.forEach(t => t.style.fontSize = fs + 'px'); }
  if (over()) tks.forEach(t => t.style.letterSpacing = '-.02em');
}

/* ---------------- FLOW: the desktop's left third, drawn by the desktop functions at a phone layout ----------------
   Three tasks (the plume is the heaviest draw on the page): 0 = section, walls and thermometer, 1 = plume, 2 = ladder,
   the zero split, NOW, nodes, labels, gate windows and the overlay */
function phBuildFlow(B, phase) {
  const m = B.M, geo = B.geo, fx = geo.fx, AX = geo.AX, W = B.W;
  const draw = f => { const kSave = S.k; S.k = fx * S.dpr; S.noText = true; try { return f(); } finally { S.k = kSave; S.noText = false; } };
  if (phase === 0) {
    const rec = phSection(B, 'flow', 'flow', 'flow');
    const hd = phHead(rec.el, 'hd:flow', `<b>FLOW</b><span>${fmtMin(obOpenMin())} → ${obEndLabel()}</span>`);
    // replay the build show (the desktop's R / double-click): every section plays its intro again
    const rp = el('button', 'phreplay', hd, '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M13.2 8.4a5.2 5.2 0 1 1-1.6-4.1"/><path d="M11.9 1.6v3h-3"/></svg>');
    rp.type = 'button'; rp.dataset.act = 'replay'; rp.setAttribute('aria-label', 'Replay the build'); rp.title = 'Replay';
    const Gp = warpQ(layout(geo.HdP, m)), padT = 20, yO = Gp.T0 - 12;
    const box = el('div', 'phflow', rec.el); box.dataset.anchor = 'flow';
    const wrap = el('div', 'phfw', box);
    B.fl = { rec, hd, Gp, padT, yO, box, wrap };
    B.fl.cvW = draw(() => drawWalls(m, Gp, wrap));     // the walls breathe on their own canvas, under the plume
    B.fl.cvA = draw(() => drawAxis(m, Gp, wrap));
    return;
  }
  if (phase === 1) { const f=B.fl;if(B.atomic){f.cvP=draw(()=>drawPlume(m,f.Gp,f.wrap));return;}return draw(()=>drawPlumeProgressive(m,f.Gp,f.wrap,()=>B.gen===PH.gen&&m===M&&S.stacked)).then(canvas=>{f.cvP=canvas;}); }
  const { rec, hd, Gp, padT, yO, box, wrap } = B.fl;
  const X = x => AX + (x - 66) * fx, Y = y => padT + (y - yO) * fx;
  // the bearish window's caption shares the hour row unless it would touch the bold end label
  const nR0 = obWinN(-1), capRow2 = X(696) - (obMeasure(`700 10px ${FONT_UI}`, 'TOP ' + nR0) + 14) < X(588) + 6;
  const H = Math.ceil(Y(Gp.T1) + 30 + (capRow2 ? 14 : 0));
  css(box, { height: H });
  const cvW = B.fl.cvW, cvA = B.fl.cvA, cvP = B.fl.cvP, cvL = draw(() => drawLadder(m, Gp, wrap));
  [cvW, cvA, cvP, cvL].forEach(cv => { cv.removeAttribute('id'); css(cv, { left: X(cv._x), top: Y(cv._y), width: cv._w * fx, height: cv._h * fx }); });
  cvW.classList.add('phwalls'); cvP.classList.add('phplume'); cvL.classList.add('phladder'); cvA.classList.add('phthermo');
  css(cvA, { left: 10 - 32 * fx });          // the thermometer hugs the left edge; the labels get the column
  // the desktop spine's own stretch: along the zero split from the origin beacon through NOW to the gate
  const yT = Y(Gp.yT), sp = localCanvas(box, W, 24, S.dpr, 'phzs dimmable'); css(sp.cv, { position: 'absolute', left: 0, top: yT - 12 });
  { const x = sp.ctx, a = X(66), b = X(590), c = X(690), y = 12;
    x.lineCap = 'round';
    x.save(); x.shadowColor = 'rgba(169,184,255,1)'; x.shadowBlur = 5 * S.dpr; x.strokeStyle = 'rgba(169,184,255,.35)'; x.lineWidth = 2; x.beginPath(); x.moveTo(a, y); x.lineTo(c, y); x.stroke(); x.restore();
    x.strokeStyle = '#fff'; x.lineWidth = 1; x.beginPath(); x.moveTo(a, y); x.lineTo(b, y); x.stroke();
    x.lineWidth = 1.5; x.beginPath(); x.moveTo(b, y); x.lineTo(c, y); x.stroke(); }
  const ov = localCanvas(box, W + 10, H, S.dpr, 'phov'); css(ov.cv, { position: 'absolute', left: 0, top: 0 });   // +10: the gate ring and glows near the right edge are never cut
  // NOW line + glow at the plume's right edge; origin beacon; NOW and gate nodes on the zero split
  const nowX = X(590);
  const glow = el('div', 'nowglow phnowglow', box); css(glow, { left: nowX + 0.5, top: Y(Gp.T0 - 8), height: (Gp.T1 - Gp.T0 + 8) * fx });
  const now = el('div', 'nowline phnow', box); css(now, { left: nowX, top: Y(Gp.T0 - 8), height: (Gp.T1 - Gp.T0 + 8) * fx });
  const node = (x, d, cls) => { const n = el('div', 'node ' + cls, box); css(n, { left: x, top: yT, width: d, height: d }); return n; };
  const beacon = node(X(66), 6, 'beacon'); el('div', 'ring', beacon);
  const nNow = node(nowX, 8 / Math.SQRT2 * 1.1, 'dia st'), nGate = node(X(690), 8, 'st');
  // the station counts as the desktop prints them: all stocks at NOW, the contenders at the gate (captions: their
  // buttons are the spine's own badges, so a finger on the lanes around them always opens the lane)
  const nAll = m.lanes.length, nSel = m.selected.length;
  const cAll = el('div', 'cnt phcap c209', box, `<b>${nAll}</b>`); css(cAll, { right: W - (nowX - 3), bottom: H - (yT - 3) });
  const cGate = el('div', 'cnt phcap c40', box, `<b>${nSel}</b>`); css(cGate, { right: W - (X(690) - 5), bottom: H - (yT - 3) });
  // % axis: the desktop's values at their true (warped) y, collision-dodged, leaders back to the true y
  const K = Gp.knots, vMax = K[0][0], vMin = K[K.length - 1][0];
  const items = [5, 3, 2, 1, 0.5, 0.2, 0, -0.2, -0.5, -0.75, -1, -1.25, -1.5, -2, -3]
    .filter(v => v === 0 || (v <= vMax + 1e-9 && v >= vMin - 1e-9))
    .map(v => ({ v, ty: Y(Gp.Q(v)), y: Y(Gp.Q(v)), t: v === 0 ? '0' : (v > 0 ? '+' : MINUS) + String(Math.abs(v)) }));
  const gap = 12.5;
  for (let it = 0; it < 60; it++) for (let i = 1; i < items.length; i++) { const d = items[i].y - items[i - 1].y; if (d < gap) { const p = (gap - d) / 2; items[i - 1].y -= p; items[i].y += p; } }
  items.forEach(o => o.y = clamp(o.y, Y(Gp.T0) - 2, Y(Gp.T1) + 2));
  const ax = el('div', 'phaxis', box); css(ax, { width: AX, height: H });
  let lp = '';
  items.forEach(o => {
    const l = el('span', 'lb' + (o.v === 0 ? ' z' : Math.abs(o.v) === 0.2 ? ' mi' : ''), ax, o.t); css(l, { top: o.y - 6, right: 6 });
    lp += `M${AX - 5} ${o.y.toFixed(1)}H${AX - 3.5}L${AX} ${o.ty.toFixed(1)}`;
  });
  ax.insertAdjacentHTML('beforeend', `<svg width="${AX}" height="${H}" aria-hidden="true"><path d="${lp}"/></svg>`);
  // hour axis under the plume: every hour that fits, the first label and the bold end label always
  const labs = obAxisLabels().map(([t, s], i) => ({ x: X(flowX(t/NT)), s, al: i ? 'c' : 'l', pr: i ? 2 : 1 }));
  labs.push({ x: X(588), s: obEndLabel(), al: 'r', pr: 0, now: true });
  const cwid = 6.05, placed = [], ha = el('div', 'phhours', box); css(ha, { top: Y(Gp.T1) + 9 });
  labs.slice().sort((a, b) => a.pr - b.pr).forEach(o => {
    const w = o.s.length * cwid, x0 = o.al === 'l' ? o.x : o.al === 'r' ? o.x - w : o.x - w / 2;
    if (placed.some(p => x0 < p[1] + 6 && x0 + w > p[0] - 6)) return;
    placed.push([x0, x0 + w]);
    const l = el('span', o.now ? 'now' : '', ha, o.s); css(l, { left: x0, width: w });
    const tk = el('i', '', ha); css(tk, { left: Math.round(o.al === 'r' ? o.x - 1 : o.x) });
  });
  // the event's crash streak is labelled at its foot
  const pb = m.lanes[m.lanes.length - 1];
  if (pb && pb.event) { const c = el('span', 'phcrash', box, '⊘ ' + MINUS + Math.abs(pb.c).toFixed(2)); css(c, { left: X(flowX(126/NT)) + 3, bottom: H - Y(Gp.T1 + 1) }); }
  // the two gate windows: captions and floating motes
  const nB = obWinN(1), nR = obWinN(-1);
  const capU = el('span', 'phwin up', box, `${PH_TRI[1]}TOP ${nB}`); css(capU, { right: W - X(696), bottom: H - (Y(Gp.T0) - 9) });
  const capD = el('span', 'phwin dn', box, `${PH_TRI[-1]}TOP ${nR}`); css(capD, { right: W - X(696), top: Y(Gp.T1) + 9 });
  if (capRow2) css(capD, { top: Y(Gp.T1) + 25 });          // narrow: its own row under the hours
  const motes = [[Gp.T0, Gp.T0 + nB * Gp.P, 1], [Gp.T1 - nR * Gp.P, Gp.T1, -1]].map(([y0, y1, side]) => {
    const w = el('div', 'gwin', box), hh = (y1 - y0) * fx, ww = 96 * fx; css(w, { left: X(593), top: Y(y0), width: ww, height: hh });
    const r = rng('gate', String(side));
    for (let i = 0; i < 9; i++) {
      const mo = el('i', 'gmote', w), x = (6 + r() * 66) * fx, y = 3 + r() * Math.max(0, hh - 6), d = 8 + r() * 7;
      css(mo, { left: x, top: y });
      mo.style.setProperty('--mc', SCHOT[side]); mo.style.setProperty('--dx', ((16 + r() * 22) * fx).toFixed(1) + 'px');
      mo.style.setProperty('--dy', ((r() - .5) * 8 * fx).toFixed(1) + 'px'); mo.style.setProperty('--md', d.toFixed(1) + 's');
      mo.style.setProperty('--mdl', (-r() * d).toFixed(2) + 's'); mo.style.setProperty('--mo', (0.45 + r() * 0.45).toFixed(2));
    }
    return w;
  });
  B.flow = {
    el: box, head: hd, fx, AX, padT, yO, Gp, W, H, X, Y, hitPaths: m.lanes.map(stock=>({stock,points:threadPts(stock,0,Gp)})), lane: k => Y(Gp.laneY(k)),
    cv: { walls: cvW, axis: cvA, plume: cvP, ladder: cvL, spine: sp.cv, over: ov.cv }, octx: ov.ctx,
    node: { beacon, now: nNow, gate: nGate }, cnt: { all: cAll, gate: cGate }, motes, nowline: now, nowglow: glow
  };
  rec.flow = B.flow;
}

/* ---------------- a branch: lens band + tiers c4 → c3 → c2 inside echo brackets ---------------- */
async function phBuildBranch(B, side) {
  const m = B.M, geo = B.geo, W = B.W, sd = phSd(side), mos = m.mos[sd];
  const rec = phSection(B, sd, 'branch', 'branch:' + sd, { side });
  phSideVars(rec.el, side);
  const nCont = m.selected.filter(s => s.side === side).length;
  phHead(rec.el, 'hd:' + sd, `<b>${PH_TRI[side]}${side > 0 ? 'BULLISH' : 'BEARISH'}</b><span>${nCont} CONTENDERS</span>`, side > 0 ? 'up' : 'dn');
  const lensBox = el('div', 'phlens', rec.el); lensBox.dataset.anchor = 'lens:' + sd; css(lensBox, { height: geo.lensH });
  const tiersEl = el('div', 'phtiers', rec.el);
  const land = {};
  const all = m.selected.filter(s => s.side === side && !s.event);
  const cMax = Math.max(0.01, ...all.map(s => Math.abs(s.c)));
  for(const key of ['c4','c3','c2']){
    const list = mos[key]; if (!list.length) continue;
    const t = geo.tier[key], n = t.n, gap = geo.gap, Wc = Math.floor((W - (n - 1) * gap) / n);
    const ranks = list.map(s => s.rank);
    const tier = el('div', 'phtier', tiersEl); tier.dataset.anchor = `tier:${sd}:${key}`;
    el('div', 'phthd', tier, `<span class="k">RANK ${String(Math.min(...ranks)).padStart(2, '0')}–${String(Math.max(...ranks)).padStart(2, '0')}</span><span class="n">${list.length}</span>`);
    const tb = el('div', 'phtb', tier);
    ['tl', 'tr', 'bl', 'br'].forEach(c => el('i', 'phecho ' + c, tb));
    const Ts = [], rows = [];
    for (let i = 0; i < list.length; i += n) {
      const row = list.slice(i, i + n), mean = row.reduce((a, s) => a + Math.abs(s.c), 0) / row.length;
      const h = Math.round(t.base * (0.8 + 0.4 * mean / cMax));
      const rw = el('div', 'phrow', tb); rw.style.gridTemplateColumns = `repeat(${row.length},${Wc}px)`;
      const off = (W - (row.length * Wc + (row.length - 1) * gap)) / 2;
      for(const [j,s] of row.entries()){
        if(B.gen!==PH.gen)return;
        const cell = el('div', 'phcell', rw);
        const T = { s, key, w: Wc, h, side, pick: 0, row: rows.length, col: j, cx: off + j * (Wc + gap) + Wc / 2 };
        buildTile(m, T, cell, 'stack', true);
        Ts.push(T); land[s.s] = T.cx;
        if(!B.atomic)await phYield();
      }
      rows.push({ el: rw, h });
    }
    // one ticker size per tier (the longest symbol sets it), then one layout read and one paint per tile
    const fs = Math.min(...Ts.filter(T => T.tkFit).map(T => T.tkFit.fs));
    if (isFinite(fs)) Ts.forEach(T => { if (!T.tkFit) return; T.tkFit = tickerFit(T.s.s, fs, T.sp.tkAvail, T.sp.floor); applyTicker(T.tkEl, T.tkFit); });
    Ts.forEach(T => { if (T.plate) readTilePlate(T); });
    for(const T of Ts){if(B.gen!==PH.gen)return;if(T.plate)finishTile(T);if(T.cv)T.cv.style.opacity=COLDIM[key];T.built=true;B.tiles.push(T);B.tileBy[T.s.s]=T;if(!B.atomic)await phYield();}
    B.tiers.push({ side, key, el: tier, rows, tiles: Ts });
  }
  // picks land mid-rim (their tiles are in the setup bays below); the event lands at the right end
  (side > 0 ? m.buyPicks : m.sellPicks).forEach(s => { land[s.s] = W / 2 + (s.pick - 2) * 18; });
  m.selected.filter(s => s.side === side && s.event).forEach(s => { land[s.s] = W - 14; });
  B.lens[side] = phLens(lensBox, side, W, geo.lensH, land, m);
  rec.lens = B.lens[side];
}
/* the lens band: a slit fed by the gate window (one notch per contender, rank order), a cone widening to the tiers,
   one fibre per contender to its own tile's x on the rim, the rim's landing glow */
function phLens(box, side, W, H, land, m) {
  const { cv, ctx } = localCanvas(box, W, H, S.dpr, 'phlenscv');
  const list = m.selected.filter(s => s.side === side).sort((a, b) => (a.event - b.event) || (a.rank - b.rank));
  const n = Math.max(1, list.length), slitW = Math.min(W * 0.62, n * 12), sx0 = (W - slitW) / 2;
  const slitY = 9, rimY = H - 2, notch = {};
  list.forEach((s, i) => { notch[s.s] = sx0 + (i + 0.5) * slitW / n; });
  const L = { el: box, cv, ctx, w: W, h: H, side, slitY, rimY, sx0, sx1: sx0 + slitW, notch, land, list };
  L.draw = hi => phLensDraw(L, hi);
  L.draw(null);
  return L;
}
function phLensDraw(L, hi) {
  const { ctx, w, h, side, slitY, rimY, sx0, sx1 } = L, rgb = SC[side], hot = SCHOT[side], k = S.dpr;
  const dim = hi && hi.size ? 0.35 : 1;                  // a selection: everything but its own fibre steps back
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, L.cv.width, L.cv.height); ctx.setTransform(k, 0, 0, k, 0, 0);
  ctx.globalAlpha = dim;
  const edge = (a, b) => [[a, slitY], [a, slitY + (rimY - slitY) * .55], [b, rimY - (rimY - slitY) * .5], [b, rimY]];
  const le = edge(sx0, 0), re = edge(sx1, w);
  const cone = () => { ctx.beginPath(); ctx.moveTo(...le[0]); ctx.bezierCurveTo(...le[1], ...le[2], ...le[3]); ctx.lineTo(...re[3]); ctx.bezierCurveTo(...re[2], ...re[1], ...re[0]); ctx.closePath(); };
  // cone: scanline fill brightest at the slit
  ctx.save(); cone(); ctx.clip();
  const g = ctx.createLinearGradient(0, slitY, 0, rimY); g.addColorStop(0, `rgba(${rgb},.20)`); g.addColorStop(1, `rgba(${rgb},.07)`);
  ctx.fillStyle = g; for (let y = slitY; y < rimY; y += 3) ctx.fillRect(0, y, w, 1);
  const g2 = ctx.createLinearGradient(0, slitY, 0, rimY); g2.addColorStop(0, `rgba(${rgb},.06)`); g2.addColorStop(1, `rgba(${rgb},0)`);
  ctx.fillStyle = g2; ctx.fillRect(0, slitY, w, rimY - slitY); ctx.restore();
  ctx.strokeStyle = `rgba(${rgb},.5)`; ctx.lineWidth = 1;
  [le, re].forEach(e => { ctx.beginPath(); ctx.moveTo(...e[0]); ctx.bezierCurveTo(...e[1], ...e[2], ...e[3]); ctx.stroke(); });
  // fibres, from each notch to its own tile's x on the rim (picks thicker, the brushed ones white)
  const lit = [];
  L.list.forEach(s => {
    const x0 = L.notch[s.s], x1 = L.land[s.s]; if (x0 == null || x1 == null) return;
    const on = hi && hi.has(s.s); if (on) { lit.push(s); return; }
    const c = s.event ? '255,176,32' : rgb, pk = !!s.pick;
    ctx.strokeStyle = `rgba(${c},${pk ? .7 : .35})`; ctx.lineWidth = pk ? 1.2 : .75;
    ctx.beginPath(); ctx.moveTo(x0, slitY + 2); ctx.bezierCurveTo(x0, slitY + (rimY - slitY) * .5, x1, rimY - (rimY - slitY) * .45, x1, rimY); ctx.stroke();
  });
  lit.forEach(s => {
    const x0 = L.notch[s.s], x1 = L.land[s.s];
    ctx.save(); ctx.globalAlpha = 1; ctx.shadowColor = `rgba(${s.event ? '255,176,32' : rgb},1)`; ctx.shadowBlur = 6 * k; ctx.strokeStyle = 'rgba(255,255,255,.95)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(x0, slitY + 2); ctx.bezierCurveTo(x0, slitY + (rimY - slitY) * .5, x1, rimY - (rimY - slitY) * .45, x1, rimY); ctx.stroke(); ctx.restore();
  });
  // the slit: lit, with one notch per contender
  ctx.save(); ctx.shadowColor = `rgba(${rgb},.9)`; ctx.shadowBlur = 8 * k; ctx.fillStyle = `rgba(${rgb},.85)`; ctx.fillRect(sx0 - 3, slitY - 1, sx1 - sx0 + 6, 2); ctx.restore();
  ctx.fillStyle = `rgba(${hot},.9)`; ctx.fillRect(sx0 - 1, slitY - .5, sx1 - sx0 + 2, 1);
  L.list.forEach(s => {
    const x = L.notch[s.s], on = hi && hi.has(s.s);
    ctx.fillStyle = on ? '#fff' : s.event ? 'rgba(255,176,32,.95)' : s.pick ? `rgba(${hot},1)` : `rgba(${rgb},.8)`;
    ctx.fillRect(Math.round(x * k) / k - .5, slitY - 4, 1, 8);
  });
  // the slit's crop brackets (the gate window's)
  ctx.strokeStyle = `rgba(${hot},1)`; ctx.lineWidth = 1.5; ctx.beginPath();
  [[sx0 - 7, 1], [sx1 + 7, -1]].forEach(([x, d]) => { ctx.moveTo(x + d * 5, slitY - 6); ctx.lineTo(x, slitY - 6); ctx.lineTo(x, slitY + 6); ctx.lineTo(x + d * 5, slitY + 6); });
  ctx.stroke();
  // rim landing glow
  const xs = L.list.map(s => L.land[s.s]).filter(x => x != null);
  for (let x = 0; x < w; x += 1) {
    let a = 0.08; xs.forEach(c => { a += 0.8 * Math.exp(-((x - c) ** 2) / (2 * 3.5 * 3.5)); });
    ctx.fillStyle = `rgba(${rgb},${Math.min(.9, a).toFixed(3)})`; ctx.fillRect(x, rimY, 1, 2);
  }
  ctx.globalAlpha = 1;
}

/* ---------------- setup bays: the pick's tile + bridge + reticle + its card ---------------- */
async function phBuildBays(B, side) {
  const m = B.M, W = B.W, sd = phSd(side), picks = side > 0 ? m.buyPicks : m.sellPicks;
  const rec = B.secs.find(r => r.key === 'branch:' + sd), parent = rec ? rec.el : B.body;
  const hd = phHead(parent, `hd:${sd}:setups`, `<b>${PH_TRI[side]}${side > 0 ? 'BULLISH' : 'BEARISH'} SETUPS</b><span>${picks.length}</span>`, 'set ' + (side > 0 ? 'up' : 'dn'));
  if (rec) rec.setHead = hd;
  const tk = B.wide ? layout(1080, m).tk : null;
  for(const s of picks){
    if(B.gen!==PH.gen)return;
    const bay = phBay(B, parent, s, side, s.pick, tk);
    B.secs.push({ key: `bay:${sd}:${s.pick}`, station: sd, el: bay.el, kind: 'bay', side, pick: s.pick, bay, vis: false, risen: false });
    if(!B.atomic)await phYield();
  }
}
function phBay(B, parent, s, side, pick, tk) {
  const m = B.M, W = B.W, sd = phSd(side);
  const bay = el('div', 'phbay' + (B.wide ? ' row' : ''), parent); bay.dataset.k = s.s; bay.dataset.anchor = `bay:${sd}:${pick}`;
  phSideVars(bay, side);
  let T, TK, ret, br;
  if (!B.wide) {
    const dock = el('div', 'phdock', bay);
    T = { s, key: 'c1', w: W, h: B.geo.stripH, side, pick };
    buildTile(m, T, dock, 'stack');
    ret = el('div', 'ret', dock, '<i></i><i></i><i></i><i></i>'); css(ret, { left: -5, top: -5, width: W + 10, height: T.h + 10 });
    br = phSideVars(el('div', 'bridge phbridge', bay), side); br.dataset.k = s.s;
    TK = { s, w: W, h: 0, side, pick };
    buildTicket(m, TK, bay, 'stack'); fitTicket(TK);
  } else {
    // the literal desktop row: tile 166 | bridge 28 | the card in stage mode, desktop heights
    const h = side > 0 ? [tk.h1, tk.h2, tk.h3][pick - 1] : [tk.h1b, tk.h2b, tk.h3b][pick - 1];
    const dock = el('div', 'phdock', bay); css(dock, { width: 166, height: h });
    T = { s, key: 'c1', w: 166, h, side, pick };
    buildTile(m, T, dock, 'stack');
    ret = el('div', 'ret', dock, '<i></i><i></i><i></i><i></i>'); css(ret, { left: -5, top: -5, width: 176, height: h + 10 });
    const bc = el('div', 'phbrc', bay); br = phSideVars(el('div', 'bridge phbridge h', bc), side); br.dataset.k = s.s;
    const cc = el('div', 'phcard', bay);
    TK = { s, x: 0, y: 0, w: W - 194, h, side, pick };
    buildTicket(m, TK, cc, 'stage'); fitTicket(TK);
  }
  T.built = true; T.ret = ret;
  B.tiles.push(T); B.tileBy[s.s] = T;
  const o = { side, pick, s, el: bay, tile: T, bridge: br, ret, TK };
  B.bays.push(o);
  return o;
}
function phBuildEvent(B) {
  const m = B.M, W = B.W, s = m.mos.bear.c1.find(x => x.event);
  if (!s) return;
  const rec = phSection(B, 'bear', 'event', 'event', { side: -1 });
  phHead(rec.el, 'hd:event', '<b class="ev">⊘ EVENT</b><span>EVENT RISK · NO TRADE</span>', 'ev');
  const bay = el('div', 'phbay ev' + (B.wide ? ' row' : ''), rec.el); bay.dataset.k = s.s; bay.dataset.anchor = 'event';
  phSideVars(bay, -1, true);
  const dock = el('div', 'phdock', bay);
  const T = { s, key: 'c1', w: B.wide ? 166 : W, h: 44, side: -1, pick: 0, event: true };
  if (B.wide) css(dock, { width: 166, height: 44 });
  buildTile(m, T, dock, 'stack');
  const bc = B.wide ? el('div', 'phbrc', bay) : bay;
  const br = phSideVars(el('div', 'bridge phbridge' + (B.wide ? ' h' : ''), bc), -1, true); br.dataset.k = s.s;
  const cc = B.wide ? el('div', 'phcard', bay) : bay;
  const TK = { s, w: B.wide ? W - 194 : W, h: 54 };
  buildAnomaly(m, TK, cc, 'stack');
  T.built = true; B.tiles.push(T); B.tileBy[s.s] = T;
  B.eventBay = { side: -1, s, el: bay, tile: T, bridge: br, TK };
  rec.bay = B.eventBay;
}
function phBuildFoot(B) {
  const f = el('div', 'sfoot phfoot', B.body); f.dataset.anchor = 'end'; f.textContent = FOOT_TXT;
  B.spine = el('div', 'sspine phspine', B.body);
}

/* ---------------- spine, station nodes, count badges (placed once the page is laid out) ---------------- */
function phSpineLayout() {
  const body = PH.body; if (!body) return;
  body.querySelectorAll('.phnode,.phncnt').forEach(e => e.remove());
  const sp = body.querySelector('.phspine'); if (!sp) return;
  const yOf = e => { let y = 0; while (e && e !== body) { y += e.offsetTop; e = e.offsetParent; } return y; };
  const mid = e => yOf(e) + e.offsetHeight / 2;
  const nodes = [];
  const add = (key, y, cls, cnt, extra) => {
    const n = el('div', 'node phnode ' + cls, body); css(n, { top: y }); n.dataset.node = key;
    if (cls.includes('beacon')) el('div', 'ring', n);
    let c = null;
    if (cnt != null) { c = phCntBtn(body, cnt, 'list', extra, 'phncnt' + (key.endsWith('setups') ? ' c6' : '')); css(c, { top: y + 9 }); c.setAttribute('aria-label', `${cnt}: open the list`); }
    nodes.push({ key, el: n, y, cnt: c });
  };
  const hdM = body.querySelector('[data-anchor="hd:market"]'), F = PH.flow;
  if (hdM) add('market', mid(hdM), 'beacon');
  // flow: every stock leaves the origin on the zero split; the gate (its contenders) closes the flow station
  if (F) { add('flow', yOf(F.el) + F.Y(F.Gp.yT), 'dia st', M.lanes.length, { filter: 'all' }); add('gate', yOf(F.el) + F.H - 6, 'st gate', M.selected.length, { filter: 'contenders' }); }
  [1, -1].forEach(side => {
    const sd = phSd(side), L = PH.lens[side], hs = body.querySelector(`[data-anchor="hd:${sd}:setups"]`);
    const nC = M.selected.filter(s => s.side === side).length, nP = (side > 0 ? M.buyPicks : M.sellPicks).length;
    if (L) add('lens:' + sd, yOf(L.el) + L.slitY, 'st lens ' + (side > 0 ? 'up' : 'dn'), nC, { filter: 'contenders', side: String(side) });
    if (hs) add(sd + ':setups', mid(hs), 'st set ' + (side > 0 ? 'up' : 'dn'), nP, { filter: 'setups', side: String(side) });
  });
  const ev = body.querySelector('[data-anchor="hd:event"]'); if (ev) add('event', mid(ev), 'st ev');
  const top = nodes.length ? nodes[0].y : 0, last = PH.bays.length ? PH.bays[PH.bays.length - 1].el : null;
  const endEl = PH.eventBay ? PH.eventBay.el : last;
  const bottom = endEl ? yOf(endEl) + endEl.offsetHeight : body.offsetHeight;
  const H = Math.max(1, bottom - top);
  css(sp, { top, height: H });
  // brighter at the setups: gradient stops at the two setup runs
  const at = key => { const n = nodes.find(o => o.key === key); return n ? clamp((n.y - top) / H * 100, 0, 100) : 50; };
  sp.style.setProperty('--s1', at('bull:setups').toFixed(1) + '%'); sp.style.setProperty('--s2', at('lens:bear').toFixed(1) + '%');
  sp.style.setProperty('--s3', at('bear:setups').toFixed(1) + '%');
  PH.spine = { el: sp, top, bottom, nodes };
}

/* ---------------- station nav ---------------- */
function phNavCounts() {
  const n = PH.nav; if (!n || !M) return;
  const set = (k, v) => { const e = n.querySelector(`[data-n="${k}"]`); if (e) e.textContent = v; };
  set('all', M.lanes.length);
  const nb = M.selected.filter(s => s.side > 0).length, nr = M.selected.filter(s => s.side < 0).length;
  set('bull', nb); set('bear', nr);
  const lb = (to, t) => { const e = n.querySelector(`.phn[data-to="${to}"]`); if (e) e.setAttribute('aria-label', t); };
  lb('bull', `Bullish: top ${nb} contenders`); lb('bear', `Bearish: top ${nr} contenders`);
  const b = n.querySelector('.bd .b'), r = n.querySelector('.bd .r');
  if (b) { const f = M.nBullAll / Math.max(1, M.nBullAll + M.nBearAll); b.style.flex = String(f); r.style.flex = String(1 - f); }
}
function phStationEl(k) { return PH.body && PH.body.querySelector(`[data-station="${k}"]`); }
function phScrollToEl(e, off, smooth) {
  if (!e) return;
  const y = window.scrollY + e.getBoundingClientRect().top - phNavBottom() - (off == null ? 6 : off);
  window.scrollTo({ top: Math.max(0, y), behavior: smooth === false ? 'instant' : 'smooth' });
}
/* the lit station: the last one whose top has passed a line ~35% down the view (right after a jump and while
   scrolling); a tapped chip lights at once and holds until the jump's scroll settles */
function phNavLight(to) { if (PH.nav) PH.nav.querySelectorAll('.phn[data-to]').forEach(b => b.classList.toggle('on', b.dataset.to === to)); }
function phNavActive() {
  if (!PH.body || !PH.nav) return;
  if (PH.navHold) { if (performance.now() - PH.lastScroll < 160 && performance.now() - PH.navHold.t < 2500) { phNavLight(PH.navHold.to); return; } PH.navHold = null; }
  const line = phNavBottom() + window.innerHeight * 0.35;
  let act = 'market';
  if (window.scrollY >= 4) PH.body.querySelectorAll('[data-station]').forEach(e => { if (e.getBoundingClientRect().top <= line) act = e.dataset.station; });
  phNavLight(act);
}
function phObserveNav() { phNavActive(); }
let PH_SCROLL_RAF = 0, PH_SAVE_T = 0;
function phOnScrollEv() { PH.lastScroll = performance.now(); phOnScroll(); }   // real scrolls only (a tap right after one is a stop)
function phOnScroll() {
  if (PH_SCROLL_RAF) return;
  PH_SCROLL_RAF = requestAnimationFrame(() => {
    PH_SCROLL_RAF = 0;
    if (!PH.nav || !S.stacked) return;
    const max = Math.max(1, document.documentElement.scrollHeight - window.innerHeight), f = clamp(window.scrollY / max, 0, 1);
    const i = PH.nav.querySelector('.phprog i'); if (i) i.style.transform = `translateX(${(f * (PH.nav.clientWidth - 8)).toFixed(1)}px)`;
    phNavActive();
  });
  clearTimeout(PH_SAVE_T); PH_SAVE_T = setTimeout(() => { phAnchorSave(); phNavActive(); }, 400);
}

/* ---------------- section visibility: on-screen flags (the intros' own trigger is the motion layer's) ---------------- */
function phObserve() {
  phObserveNav();
  if (!window.IntersectionObserver) { PH.secs.forEach(r => { r.vis = true; if (PH.crest) PH.crest.off = false; }); return; }
  const io = new IntersectionObserver(ents => ents.forEach(en => {
    const r = en.target._ph; if (!r) return;
    r.vis = en.isIntersecting;
    if (r.key === 'market' && PH.crest) { PH.crest.off = !r.vis; if (r.vis && typeof obPulseWake === 'function') obPulseWake(PH.crest); }
    if (r.vis) phLoopKick();
  }), { threshold: [0, 0.15] });
  PH.secs.forEach(r => { r.el._ph = r; io.observe(r.el); });
  PH.obs.push(io);
}

/* ---------------- one phone rAF loop (the motion layer adds frames with phFrame) ---------------- */
function phFrame(fn) { PH.frames.add(fn); phLoopKick(); return fn; }
function phLoopKick() { if (PH.looping || !PH.frames.size || document.hidden) return; PH.looping = true; requestAnimationFrame(phLoop); }
function phLoop(now) {
  if (!S.stacked || document.hidden || window.OB_TERMINAL_ACTIVE===false || !PH.frames.size) { PH.looping = false; return; }
  PH.frames.forEach(fn => { let keep = true; try { keep = fn(now) !== false; } catch (e) { console.warn(e); keep = false; } if (!keep) PH.frames.delete(fn); });
  requestAnimationFrame(phLoop);
}

/* ---------------- selection = the desktop brush, touch version ---------------- */
function phSelValid(h) { return h.kind === 'stock' || h.kind === 'anomaly' ? !!M.bySym[h.sym] : h.kind === 'sector' ? M.stocks.some(s => s.sec === h.sec) : false; }
function phSelect(h) { PH.sel = h; phApplySel(); PH.onSelect.forEach(f => { try { f(h); } catch (e) { } }); }
function phApplySel() {
  const root = PH.root, h = PH.sel; if (!root) return;
  root.querySelectorAll('.lit,.hot').forEach(e => e.classList.remove('lit', 'hot'));
  root.classList.toggle('brush', !!h);
  obPulseMark(h ? (h.kind === 'anomaly' ? { kind: 'stock', sym: h.sym } : h) : null);
  let syms = null;
  if (h) {
    syms = h.kind === 'sector' ? new Set(M.stocks.filter(s => s.sec === h.sec).map(s => s.s)) : new Set([h.sym]);
    syms.forEach(sym => root.querySelectorAll(`[data-k="${CSS.escape(sym)}"]`).forEach(e => e.classList.add('lit')));
    const sec = h.kind === 'sector' ? h.sec : (M.bySym[h.sym] || {}).sec;
    if (sec) root.querySelectorAll(`.schips .chip[data-sec="${CSS.escape(sec)}"]`).forEach(e => e.classList.add('hot'));
  }
  [1, -1].forEach(side => { const L = PH.lens[side]; if (L) L.draw(syms); });
  PH.drawOverlay(performance.now());
}
/* the flow overlay: the brushed stock's chain (thread → NOW → its ladder bar → the gate), a sector's threads, or the
   event's crash streak. Drawn in design coords of the phone layout; line widths in css px */
PH.drawOverlay = function (now) {
  const F = PH.flow; if (!F) return;
  const ctx = F.octx, k = S.dpr, fx = F.fx, Gp = F.Gp, u = 1 / fx;
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, F.cv.over.width, F.cv.over.height);
  if (PH.overUnder) { ctx.save(); try { PH.overUnder(ctx, now || performance.now(), F); } finally { ctx.restore(); } }   // particles, flashes (motion layer)
  const h = PH.sel; if (!h) return;
  const g0 = G; G = Gp;
  try {
    ctx.setTransform(k * fx, 0, 0, k * fx, k * (F.AX - 66 * fx), k * (F.padT - F.yO * fx));
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    if (h.kind === 'stock') {
      const s = M.bySym[h.sym]; if (!s) return;
      const rgb = s.event ? '255,176,32' : SC[s.side], y = Gp.laneY(s.lane), len = ladderLen(M, s);
      const segs = [threadPts(s, 0), s.sel ? [[590, y], [690, y]] : [[590, y], [592 + len, y]]];
      ctx.save(); ctx.strokeStyle = 'rgba(232,241,255,.28)'; ctx.lineWidth = u; ctx.setLineDash([2 * u, 3 * u]);
      ctx.beginPath(); ctx.moveTo(66, y); ctx.lineTo(690, y); ctx.stroke(); ctx.restore();
      ctx.save();
      segs.forEach(sg => { ctx.strokeStyle = `rgba(${rgb},.55)`; ctx.lineWidth = 4 * u; ctx.shadowColor = `rgba(${rgb},1)`; ctx.shadowBlur = 8 * k; strokePts(ctx, sg); });
      ctx.shadowBlur = 0; ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.4 * u; segs.forEach(sg => strokePts(ctx, sg));
      ctx.setLineDash([5 * u, 7 * u]); ctx.lineDashOffset = -((now || 0) / 1000 * 30 * u) % (12 * u); ctx.strokeStyle = `rgba(${SCHOT[s.side > 0 ? 1 : -1]},.95)`; ctx.lineWidth = 1.2 * u;
      segs.forEach(sg => strokePts(ctx, sg.map(p => [p[0], window.OrderbookUI.constrainFlowY(p[1]-2.6*u,Gp.yT,s.side)]))); ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(255,255,255,.9)'; ctx.fillRect(592, y - 1.3 * u, len, 2.6 * u);
      if (!s.sel) {
        // a herd stock stops short of the gate: the desktop's expanding ring at the gate (900 ms)
        const q = ((now || 0) % 900) / 900;
        ctx.strokeStyle = `rgba(255,255,255,${(0.95 * (1 - q)).toFixed(3)})`; ctx.lineWidth = 1.3 * u; ctx.beginPath(); ctx.arc(690, y, (3 + 11 * q) * u, 0, 7); ctx.stroke();
        ctx.fillStyle = 'rgba(255,255,255,.9)'; ctx.beginPath(); ctx.arc(690, y, 2.2 * u, 0, 7); ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.setLineDash([u, 3 * u]); ctx.beginPath(); ctx.moveTo(592 + len, y); ctx.lineTo(690, y); ctx.stroke(); ctx.setLineDash([]);
      }
      ctx.restore();
    } else if (h.kind === 'sector') {
      ctx.save();
      M.stocks.filter(s => s.sec === h.sec).forEach(s => {
        ctx.strokeStyle = `rgba(${SC[s.side]},.9)`; ctx.lineWidth = 1.3 * u; ctx.shadowColor = `rgba(${SC[s.side]},1)`; ctx.shadowBlur = 5 * k; strokePts(ctx, threadPts(s, 0));
        ctx.shadowBlur = 0; ctx.fillStyle = '#fff'; ctx.fillRect(592, Gp.laneY(s.lane) - 1.2 * u, ladderLen(M, s), 2.4 * u);
      });
      ctx.restore();
    } else if (h.kind === 'anomaly') {
      const xs = flowX(126/NT), y0 = Gp.Q(-1.1), q = ((now || 0) % 700) / 700;   // pulses like the desktop's (700 ms)
      ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.shadowColor = 'rgba(255,176,32,1)'; ctx.shadowBlur = 12 * k; ctx.fillStyle = `rgba(255,176,32,${(0.9 - 0.6 * q).toFixed(3)})`;
      ctx.fillRect(xs - 1.4 * u, y0, 2.8 * u, Gp.T1 + 8 - y0); ctx.fillRect(xs, Gp.T1 + 2.5, 590 - xs, 2.6 * u); ctx.restore();
    }
  } finally { G = g0; }
};

/* ---------------- the pointer router: every surface opens the right thing ---------------- */
function phRouterBind(root) {
  let st = null;
  const clearHold = () => { if (st && st.hold) { clearTimeout(st.hold); st.hold = 0; } };
  root.addEventListener('pointerdown', e => {
    if (e.button > 0) return;
    if(!e.isPrimary){clearHold();if(st?.scrub)phScrubEnd(st,false);st=null;PH.finger=false;return;}
    PH.finger = true;
    // a touch that stops a momentum scroll is not a tap (nor a hold)
    st = { x: e.clientX, y: e.clientY, t: performance.now(), id: e.pointerId, target: e.target, lock: null, moved: 0, wasScrolling: performance.now() - PH.lastScroll < 120 };
    if (!e.target.closest('.phnav')) PH.navHold = null;
    if(PH.flow?.el.contains(e.target))st.flow=PH.flow;
    const crest = e.target.closest('.phcrest');
    if (crest && !e.target.closest('.ptag')) st.crest = crest;
    const pick = e.target.closest('.phpick');
    if (pick && !st.wasScrolling) st.hold = setTimeout(() => { if (!st || st.moved > 10) return; st.held = true; phOpenStock(pick.dataset.k, phCtxSetups(), { from: 'rail' }); }, 480);
  }, { passive: true });
  root.addEventListener('pointermove', e => {
    if (!st || e.pointerId !== st.id) return;
    const dx = e.clientX - st.x, dy = e.clientY - st.y; st.moved = Math.max(st.moved, Math.hypot(dx, dy));
    if (st.moved > 10) clearHold();
    if (!st.lock && st.moved >= 8) st.lock = Math.abs(dx) > Math.abs(dy) ? 'h' : 'v';
    if(st.lock==='h'&&(st.flow||st.crest)){if(!root.hasPointerCapture(e.pointerId))root.setPointerCapture(e.pointerId);}
    if(st.lock==='h'&&st.flow){const stock=phFlowHit(st.flow,e);if(stock){st.scrub=stock.s;if(PH.sel?.sym!==stock.s)phSelect({kind:'stock',sym:stock.s});const lp=PH.loupe;lp.textContent=stock.s+' · '+pctStr(stock.c)+' · release to open';lp.classList.add('on');css(lp,{left:clamp(e.clientX-lp.offsetWidth/2,6,innerWidth-lp.offsetWidth-6),top:Math.max(phNavBottom()+4,e.clientY-60)});}}
    if (st.lock === 'h' && st.crest) { if (!st.scrub && PH.hurry && PH.introBusy()) PH.hurry(); phScrub(st, e); }
  }, { passive: true });
  const end = e => {
    if (!st || e.pointerId !== st.id) return;
    const s0 = st; clearHold();st = null; PH.finger = false;if(root.hasPointerCapture(e.pointerId))root.releasePointerCapture(e.pointerId);
    if (e.type === 'pointercancel') { if (s0.scrub) phScrubEnd(s0, false); return; }
    if (s0.scrub) { phScrubEnd(s0, true); return; }
    if (s0.held) return;
    if (s0.wasScrolling && !s0.target.closest('[data-act]')) { PH.lastTap = performance.now(); return; }   // Controls stay responsive; a content tap still stops momentum first.
    if (s0.moved < 10 && performance.now() - s0.t < 350) { PH.lastTap = performance.now(); phTap(e, s0.target); }
  };
  root.addEventListener('pointerup', end, { passive: true });
  root.addEventListener('pointercancel', end, { passive: true });
  // keyboard (Enter / Space on a focused control): clicks that no pointer tap produced
  root.addEventListener('click', e => { if (e.detail === 0 && performance.now() - (PH.lastTap || 0) > 400) phTap(e, e.target); });
}
function phTap(e, target) {
  const act = target.closest('[data-act]');
  if (act && PH.root.contains(act)) { phAct(act, e); return; }   // controls (nav, counts, sheet buttons) never wait
  if (target.closest('#sheet')) return;                 // inside the sheet: never closes it
  // a tap that opens something on the page while a section's intro plays waits for it (the build is never disturbed);
  // the intro is asked to finish quickly, so the wait stays short (≤ ~0.8 s)
  if (PH.hurry && PH.introBusy()) PH.hurry();
  if (performance.now() < PH.holdUntil) { const t = target, cx = e.clientX, cy = e.clientY; setTimeout(() => phTap({ clientX: cx, clientY: cy, target: t }, t), PH.holdUntil - performance.now() + 10); return; }
  const k = target.closest('[data-k]');
  if (k && PH.body && PH.body.contains(k) && M.bySym[k.dataset.k]) {
    const s = M.bySym[k.dataset.k];
    if (s.event && (k.classList.contains('anom') || k.closest('.phbay.ev'))) { phOpenStock(s.s, [s.s], { kind: 'anomaly', el: k }); return; }
    const inBay = k.closest('.phbay');
    phOpenStock(s.s, inBay ? phCtxSetups() : phCtxBranch(s.side), { el: k });
    return;
  }
  const sec = target.closest('[data-sec]');
  if (sec) { phOpenSector(sec.dataset.sec); return; }
  const crest = target.closest('.phcrest');
  if (crest) { const h = obPulseHit(crest, e); if (h) { if (h.kind === 'sector') phOpenSector(h.sec); else phOpenLane(M.bySym[h.sym], crest); return; } }
  const F = PH.flow;
  if (F && F.el.contains(target)) {
    const r = F.el.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    const xd = 66 + (x - F.AX) / F.fx, yd = F.yO + (y - F.padT) / F.fx, Gp = F.Gp;
    if (xd >= 56 && xd <= 704 && yd >= Gp.T0 - 2 && yd < Gp.T1 + 2) {
      phOpenLane(phFlowHit(F,e), target); return;
    }
  }
  // empty space: clears the selection and closes the sheet
  if (PH.sel || PH.sh.open) { phSheetClose(); }
}
async function phAct(b, e) {
  const a = b.dataset.act;
  if(a==='retry'){PH.restRequested=true;renderStack();return;}
  if((a==='nav'&&b.dataset.to!=='market'||a==='pick'||a==='replay')&&PH.deferred){const gen=PH.gen;if(!await PH.deferred.start()||gen!==PH.gen)return;}
  if (a === 'nav') { const to = b.dataset.to, t = to === 'market' ? PH.body && PH.body.firstElementChild : phStationEl(to); PH.navHold = { to, t: performance.now() }; PH.lastScroll = performance.now(); phNavLight(to); if (to === 'market') window.scrollTo({ top: 0, behavior: 'smooth' }); else phScrollToEl(t); return; }
  if (a === 'find') { phOpenList('all', 0); return; }
  if (a === 'list') { phOpenList(b.dataset.filter || 'all', +(b.dataset.side || 0)); return; }
  if (a === 'pick') { const bay = PH.body && PH.body.querySelector(`[data-anchor="${b.dataset.bay}"]`); if (bay) { phScrollToEl(bay, 10); phPulseBay(bay); } return; }
  if (a === 'close') { phSheetClose(); return; }
  if (a === 'step') { phStep(+b.dataset.d); return; }
  if (a === 'jump') { phJump(b.dataset.to); return; }
  if (a === 'sector') { phOpenSector(b.dataset.sec); return; }
  if (a === 'open') { const L = PH.sh.list || [b.dataset.k]; phOpenStock(b.dataset.k, L, { from: 'list' }); return; }
  if (a === 'filter') { PH.sh.filter = b.dataset.f; if (b.dataset.f === 'all' || b.dataset.f === 'event') PH.sh.fside = 0; phSheetRender(false); return; }
  if (a === 'unside') { PH.sh.fside = 0; phSheetRender(false); return; }
  if (a === 'replay') { if (typeof phReplay === 'function') phReplay(b); return; }
}
function phPulseBay(bay) {
  const acc = bay.querySelector('.ticket .acc'); if (acc) { acc.classList.remove('pulse'); void acc.offsetWidth; acc.classList.add('pulse'); }
  bay.classList.remove('phping'); void bay.offsetWidth; bay.classList.add('phping');
}
/* context lists behind ‹ ›: page order for the branch, the six setups, the sector members, lanes for coordinate taps */
function phCtxBranch(side) {
  const mos = M.mos[phSd(side)], out = [];
  ['c4', 'c3', 'c2'].forEach(k => mos[k].forEach(s => out.push(s.s)));
  (side > 0 ? M.buyPicks : M.sellPicks).forEach(s => out.push(s.s));
  return out;
}
function phCtxSetups() { const o = []; M.buyPicks.forEach(s => o.push(s.s)); M.sellPicks.forEach(s => o.push(s.s)); M.mos.bear.c1.filter(s => s.event).forEach(s => o.push(s.s)); return o; }
/* a lane (flow) or a dot (crest): a small rect at its own y, brought above the sheet like any tapped element */
function phLaneRect(s, from) {
  const crest = from && from.closest && from.closest('.phcrest');
  return () => {
    let y = null, r;
    if (crest) {
      r = crest.getBoundingClientRect(); const Z = PH.crest, d = Z && Z.P && Z.P.dots.find(o => o.s === s || (o.s && o.s.s === s.s));
      y = d ? r.top + d.y * r.height / (Z.h || r.height) : r.top + r.height / 2;
    } else if (PH.flow) { r = PH.flow.el.getBoundingClientRect(); y = r.top + PH.flow.lane(s.lane); return { top: y - 10, bottom: y + 10, height: 20, left: r.left + PH.flow.X(560), right: r.right }; }   // NOW, ladder, gate
    else return { top: 0, bottom: 0, height: 0 };
    return { top: y - 10, bottom: y + 10, height: 20 };
  };
}
// Use the same thread projection as the painted phone flow, not its final rank row.
function phFlowHit(F,event){const r=F.el.getBoundingClientRect(),x=66+(event.clientX-r.left-F.AX)/F.fx,y=F.yO+(event.clientY-r.top-F.padT)/F.fx;return threadHit(F.hitPaths,x,y);}
function threadHit(paths,x,y){let best=null,distance=Infinity;for(const path of paths){const p=path.points;if(x>=590&&x<=704){const d=Math.abs(p.at(-1)[1]-y);if(d<distance){distance=d;best=path.stock;}continue;}if(x<p[0][0]||x>p.at(-1)[0])continue;let lo=0,hi=p.length-1;while(hi-lo>1){const mid=(lo+hi)>>1;if(p[mid][0]<x)lo=mid;else hi=mid;}const a=p[lo],b=p[hi],at=a[1]+(b[1]-a[1])*clamp((x-a[0])/(b[0]-a[0]||1),0,1),d=Math.abs(at-y);if(d<distance){distance=d;best=path.stock;}}return best;}
function phOpenLane(s, from) { if (!s) return; phOpenStock(s.s, M.lanes.map(x => x.s), { el: null, lane: true, rect: phLaneRect(s, from) }); }

/* crest scrub: a horizontal drag moves a loupe over the dots; release opens the stock */
function phScrub(st, e) {
  const Z = PH.crest; if (!Z || !Z.P) return;
  const r = st.crest.getBoundingClientRect(), mx = (e.clientX - r.left) * Z.w / r.width, my = (e.clientY - r.top) * Z.h / r.height;
  let best = null, bd = 1e9;
  Z.P.dots.forEach(d => { const dd = Math.abs(d.x - mx) * 3 + Math.abs(d.y - my) * 0.35; if (dd < bd) { bd = dd; best = d.s; } });
  if (!best) return;
  st.scrub = best.s;
  obPulseMark({ kind: 'stock', sym: best.s });
  const lp = PH.loupe, stt = phStatus(best);
  lp.innerHTML = `<b>${best.s}</b><span class="pc ${best.side > 0 ? 'up' : 'dn'}">${pctStr(best.c)}</span><span class="st ${stt.c}">${stt.t}</span>`;
  lp.classList.add('on');
  const w = lp.offsetWidth, x = clamp(e.clientX - w / 2, 6, window.innerWidth - w - 6);
  css(lp, { left: x, top: Math.max(phNavBottom() + 4, r.top - 40) });
}
function phScrubEnd(st, open) {
  PH.loupe.classList.remove('on');
  if (open && st.scrub) phOpenStock(st.scrub, M.lanes.map(x => x.s), { lane: true, rect: M.bySym[st.scrub] ? phLaneRect(M.bySym[st.scrub], st.crest) : null });
  else phApplySel();
}

/* ---------------- the sheet (the phone's popup = the desktop inspector) ---------------- */
function phSheetBind(sheet) {
  let d = null;
  sheet.addEventListener('pointerdown', e => {
    if (PH.side || !e.target.closest('.shd') || e.target.closest('button,input,a')) return;
    d = { y: e.clientY, t: performance.now(), base: PH.shOff || 0, id: e.pointerId, pts: [[e.clientY, performance.now()]] };
    sheet.classList.add('drag'); try { sheet.setPointerCapture(e.pointerId); } catch (x) { }
  });
  sheet.addEventListener('pointermove', e => {
    if (!d || e.pointerId !== d.id) return;
    const off = Math.max(0, d.base + e.clientY - d.y); PH.shOff = off;
    sheet.style.transform = `translateY(${off}px)`;
    d.pts.push([e.clientY, performance.now()]); if (d.pts.length > 6) d.pts.shift();
  });
  const up = e => {
    if (!d || e.pointerId !== d.id) return;
    const p = d.pts, a = p[0], b = p[p.length - 1], v = (b[0] - a[0]) / Math.max(1, b[1] - a[1]);   // px/ms, + = down
    const moved = Math.abs(e.clientY - d.y); d = null; sheet.classList.remove('drag');
    if (moved < 6) { if (PH.sh.detent === 'peek') phDetent('half'); else phDetent(PH.sh.detent); return; }
    const order = ['peek', 'half', 'full'], H = PH.shH, off = PH.shOff, vis = H - off;
    const vs = order.map(o => phDetentVis(o)), cur = order.indexOf(PH.sh.detent);
    let i = vs.reduce((bi, x, j) => Math.abs(x - vis) < Math.abs(vs[bi] - vis) ? j : bi, 0);   // nearest by position
    if (v > 0.5) i = Math.min(cur - 1, i); else if (v < -0.5) i = Math.max(cur + 1, i);        // a fling: at least one detent
    if (vis < vs[0] - 40) i = -1;
    if (i < 0) { phSheetClose(); return; }
    phDetent(order[Math.min(2, i)]);
  };
  sheet.addEventListener('pointerup', up); sheet.addEventListener('pointercancel', up);
  // (a scrim tap is "empty space" for the router; no click listener here: the click a tap synthesises would land on
  //  the scrim the same tap just raised and close the sheet again)
}
function phDetentVis(d) {
  const vh = window.innerHeight, H = PH.shH || vh;
  if (d === 'peek') { const hd = PH.sheet.querySelector('.shd'); return Math.min(H, (hd ? hd.offsetHeight : 120) + 8); }
  if (d === 'half') {
    const hd = PH.sheet.querySelector('.shd'), bd = PH.sheet.querySelector('.sbody'), last = bd && bd.lastElementChild;
    const need = hd && last ? hd.offsetHeight + last.offsetTop + last.offsetHeight + 22 : H;
    return Math.min(H, Math.round(vh * 0.62), Math.max(need, phDetentVis('peek') + 60));
  }
  return H;
}
function phDetent(d, anim) {
  const sh = PH.sheet; PH.sh.detent = d;
  const vh = window.innerHeight; PH.navH = PH.nav.offsetHeight || 44;
  if (PH.side) {
    sh.style.transform = ''; sh.style.height = ''; PH.shH = vh; PH.shOff = 0;
    PH.scrim.className = 'phscrim';
  } else {
    const H = PH.shH = vh - PH.navH; sh.style.height = H + 'px';
    const vis = phDetentVis(d), off = PH.shOff = Math.max(0, H - vis);
    if (anim === false) sh.classList.add('noanim');
    sh.style.transform = `translateY(${off}px)`;
    if (anim === false) { void sh.offsetWidth; sh.classList.remove('noanim'); }
    const b = sh.querySelector('.sbody'); if (b) b.style.paddingBottom = (off + 18) + 'px';   // the hidden part never hides the end of the list
    PH.scrim.className = 'phscrim on ' + d;
  }
  // the page gets room under its end for the sheet, so the last bays and the event can scroll up above it
  if (PH.page) PH.page.style.paddingBottom = PH.side || !PH.sh.open ? '' : Math.round(PH.shH - PH.shOff) + 'px';
  sh.setAttribute('aria-modal', d === 'full' && !PH.side ? 'true' : 'false');
}
function phSheetShow(detent) {
  const sh = PH.sheet;
  sh.removeAttribute('aria-hidden');
  if (!PH.sh.open) {
    // start from closed (below the frame, or off the right edge as a side panel) so the opening animates
    PH.navH = PH.nav.offsetHeight || 44; PH.shH = PH.side ? window.innerHeight : window.innerHeight - PH.navH;
    sh.classList.add('noanim');
    if (!PH.side) { sh.style.height = PH.shH + 'px'; sh.style.transform = `translateY(${PH.shH + 30}px)`; } else sh.style.transform = '';
    void sh.offsetWidth; sh.classList.remove('noanim');
  }
  PH.sh.open = true; sh.classList.add('on');
  phDetent(detent || 'half');
}
function phSheetClose() {
  window.OrderbookInspect?.('classic-phone-sheet', null);
  const sh = PH.sheet; if (!sh) return;
  const was = PH.sh.open;
  PH.sh.open = false; PH.sh.kind = ''; sh.classList.remove('on'); sh.setAttribute('aria-hidden', 'true');
  if (!PH.side) sh.style.transform = `translateY(${(PH.shH || window.innerHeight) + 30}px)`;
  PH.scrim.className = 'phscrim';
  if (PH.page) PH.page.style.paddingBottom = '';
  PH.loupe.classList.remove('on');
  if (PH.sel) phSelect(null);
  if (was && document.activeElement && sh.contains(document.activeElement)) document.activeElement.blur();
}
function phSheetScrollTop() { const b = PH.sheet && PH.sheet.querySelector('.sbody'); return b ? b.scrollTop : 0; }
function phSheetW() { return Math.max(160, Math.min(728, (PH.sheet.clientWidth || window.innerWidth) - 32)); }

/* the side panel docks on the side away from its target (the desktop inspector's rule): the side it covers less of,
   else the half the target's centre is not in; an open panel that changes side slides in from the new edge */
function phDockFor(r) {
  if (!PH.side || !r || !PH.sheet || !(r.right > r.left)) return;   // no horizontal extent (a crest dot): the panel stays put
  const sh = PH.sheet, iw = window.innerWidth, pw = Math.min(400, iw);
  const oR = Math.max(0, Math.min(r.right, iw) - Math.max(r.left, iw - pw)), oL = Math.max(0, Math.min(r.right, pw) - Math.max(r.left, 0));
  const left = Math.abs(oR - oL) > 1 ? oR > oL : (r.left + r.right) / 2 > iw / 2;
  if (sh.classList.contains('dockl') === left) return;
  if (!PH.sh.open) { sh.classList.toggle('dockl', left); return; }
  sh.classList.add('noanim'); sh.style.transform = `translateX(${left ? -105 : 105}%)`; sh.classList.toggle('dockl', left);
  void sh.offsetWidth; sh.classList.remove('noanim'); sh.style.transform = '';
}
/* open a stock: brush it, fill the sheet, bring the tapped element above the sheet */
function phOpenStock(sym, list, o) {
  const s = M.bySym[sym]; if (!s) return;
  window.OrderbookInspect?.('classic-phone-sheet', sym);
  o = o || {};
  PH.sh.kind = 'stock'; PH.sh.sym = sym; PH.sh.list = list && list.length ? list : [sym]; PH.sh.i = PH.sh.list.indexOf(sym);
  const first = !PH.sh.open;
  phSelect({ kind: o.kind === 'anomaly' ? 'anomaly' : 'stock', sym });
  phSheetRender(false);
  if (PH.side && (o.el || o.rect)) phDockFor(o.el ? o.el.getBoundingClientRect() : o.rect());
  phSheetShow(first || PH.sh.detent === 'peek' ? 'half' : PH.sh.detent);
  if ((o.el || o.rect) && !PH.side) {
    const r = o.el ? o.el.getBoundingClientRect() : o.rect(), vis = phDetentVis(PH.sh.detent), bottom = window.innerHeight - vis - 8;
    if (r.top < phNavBottom() || r.bottom > bottom) {
      const tgt = r.height < bottom - phNavBottom() ? r.bottom - bottom : r.top - phNavBottom() - 8;
      window.scrollTo({ top: Math.max(0, window.scrollY + tgt), behavior: 'smooth' });
    }
  }
}
function phOpenSector(sec) {
  if (!M.stocks.some(s => s.sec === sec)) return;
  PH.sh.kind = 'sector'; PH.sh.sec = sec; PH.sh.list = null;
  phSelect({ kind: 'sector', sec });
  phSheetRender(false); phSheetShow('half');
}
function phOpenList(filter, side) {
  PH.sh.kind = 'list'; PH.sh.filter = filter || 'all'; PH.sh.fside = side || 0; PH.sh.q = '';
  if (PH.sel) phSelect(null);
  phSheetRender(false); phSheetShow('full');
}
function phStep(d) {
  const L = PH.sh.list; if (PH.sh.kind !== 'stock' || !L || L.length < 2) return;
  const i = PH.sh.i + d; if (i < 0 || i >= L.length) return;
  const sym = L[i]; PH.sh.i = i; PH.sh.sym = sym;
  const s = M.bySym[sym]; phSelect({ kind: s && s.event ? 'anomaly' : 'stock', sym }); phSheetRender(false);
}
async function phJump(to) {
  if(PH.deferred){const gen=PH.gen;if(!await PH.deferred.start()||gen!==PH.gen)return;}
  const s = M.bySym[PH.sh.sym]; if (!s) return;
  let e = null, y = null;
  if (to === 'flow' && PH.flow) { e = PH.flow.el; y = PH.flow.lane(s.lane); }
  else if (to === 'tile') { const T = PH.tileBy[s.s]; e = T && T.el; }
  else if (to === 'setup') { const b = PH.bays.find(o => o.s.s === s.s) || (PH.eventBay && PH.eventBay.s.s === s.s ? PH.eventBay : null); e = b && (b.TK && b.TK.el || b.el); }
  if (!e) return;
  phDetent('peek');
  const top = phNavBottom(), bottom = window.innerHeight - (PH.side ? 0 : phDetentVis('peek')) - 8, mid = (top + bottom) / 2;
  const r = e.getBoundingClientRect();
  // the flow's stock sits on NOW, its ladder bar and the gate (the right end): the panel docks away from that
  if (PH.side) phDockFor(to === 'flow' ? { left: r.left + PH.flow.X(560), right: r.right } : r);
  const cy = y != null ? r.top + y : r.top + Math.min(r.height, bottom - top) / 2;
  window.scrollTo({ top: Math.max(0, window.scrollY + cy - mid), behavior: 'smooth' });
}

/* sheet contents; refresh = the same selection again after a minute update (detent and scroll kept, the old chart
   stays until the new one has drawn) */
function phSheetRender(refresh, keepTop) {
  const sh = PH.sheet, k = PH.sh.kind; if (!sh || !k) return;
  if (k === 'stock' && !M.bySym[PH.sh.sym]) { phSheetClose(); return; }
  if (k === 'sector' && !M.stocks.some(s => s.sec === PH.sh.sec)) { phSheetClose(); return; }
  // the body on show (a refresh still drawing sits hidden beside it); a newer render retires any older one in flight
  const shown = () => [...sh.querySelectorAll('.sbody')].find(x => x.style.visibility !== 'hidden');
  const previousChart=refresh&&k==='stock'?shown()?.querySelector('.ichart'):null;
  const tok = PH.sh.tok = (PH.sh.tok || 0) + 1;
  // the stock list keeps its search field (and the keyboard) through a minute update: only the rows redraw
  if (refresh && k === 'list' && PH.sh.redraw && sh.querySelector('.phsearch input')) { const ob = shown(), top = ob ? ob.scrollTop : 0; PH.sh.redraw(); if (ob) ob.scrollTop = top; return; }
  const hd = document.createElement('div'); hd.className = 'shd';
  const bd = document.createElement('div'); bd.className = 'sbody';
  if (k === 'stock') phSheetStock(hd, bd); else if (k === 'sector') phSheetSector(hd, bd); else phSheetList(hd, bd);
  const done = () => {
    if (tok !== PH.sh.tok) { if (bd.parentNode) { phZero(bd); bd.remove(); } return; }   // a newer render owns the sheet
    const ob = shown(), oh = sh.querySelector('.shd');
    const top = refresh ? (ob && ob !== bd ? ob.scrollTop : keepTop || 0) : 0;   // read now: the reader may have scrolled while the chart drew
    if (oh) oh.replaceWith(hd); else sh.insertBefore(hd, sh.firstChild);
    sh.querySelectorAll('.sbody').forEach(x => { if (x !== bd && x !== ob) { phZero(x); x.remove(); } });
    if (ob && ob !== bd) { phZero(ob); ob.replaceWith(bd); } else if (bd.parentNode !== sh) sh.appendChild(bd);
    bd.style.visibility = ''; bd.style.position = '';
    phFitQuote(hd); phFitStats(bd);
    if (PH.sh.open) phDetent(PH.sh.detent, false);
    bd.scrollTop = top;
    const nm = hd.querySelector('.l2 .nm'); if (nm && nm.scrollWidth > nm.clientWidth + 0.5) nm.remove();   // the sector stays whole
    const inp = hd.querySelector('input'); if (inp && !refresh && !('ontouchstart' in window)) inp.focus({ preventScroll: true });
  };
  if (k !== 'stock') { done(); return; }
  // stock: the body is laid out hidden inside the sheet so its chart can draw, then swapped in
  bd.style.visibility = 'hidden'; bd.style.position = 'absolute';
  sh.appendChild(bd);
  const s = M.bySym[PH.sh.sym], w = phSheetW();
  if(previousChart?._stock?.symbol===s.s)bd.appendChild(previousChart);
  inspectorSpark(bd, s, w, S.dpr, 26, 'phspark');
  obInspectorChart(bd, s, w, 222, 1, S.dpr, true);   // 222: the phone sheet chart (185, the room the two-to-a-line stats freed, then +20%: owner request)
  obLockNote(bd);   // a locked preview: Access Locked on the chart, the Unlock line under it (terminal_locked.js)
  const g2 = bd.querySelector('.g2'); if (g2) bd.appendChild(g2);   // the chart right under the price, the stats below it (owner request)
  const box = bd.querySelector('.ichart');
  if (!refresh || !box || box.firstChild) { done(); return; }
  const t0 = performance.now(), wait = () => { if (tok !== PH.sh.tok || box.firstChild || performance.now() - t0 > 4000 || PH.sh.kind !== 'stock') done(); else setTimeout(wait, 60); };
  wait();
}
function phSheetCtl(hd, steps) {
  const L = PH.sh.list, i = PH.sh.i, n = L ? L.length : 0;
  const c = el('div', 'phctl', hd);
  if (steps && n > 1) {
    c.innerHTML = `<button class="phib" data-act="step" data-d="-1" aria-label="Previous"${i <= 0 ? ' disabled' : ''}><svg viewBox="0 0 20 20"><path d="M12.5 4.5L7 10l5.5 5.5"/></svg></button>` +
      `<button class="phib" data-act="step" data-d="1" aria-label="Next"${i >= n - 1 ? ' disabled' : ''}><svg viewBox="0 0 20 20"><path d="M7.5 4.5L13 10l-5.5 5.5"/></svg></button>`;
  }
  c.insertAdjacentHTML('beforeend', '<button class="phib x" data-act="close" aria-label="Close"><svg viewBox="0 0 20 20"><path d="M5 5l10 10M15 5L5 15"/></svg></button>');
}
function phSheetStock(hd, bd) {
  const s=M.bySym[PH.sh.sym],sh=PH.sheet,stt=phStatus(s);window.OrderbookUI.detailButton(bd,s.local);
  phSideVars(sh, s.side, s.event);
  const tmp = document.createElement('div'); tmp.innerHTML = inspectorHTML(s);
  const px = tmp.querySelector('.row.px'), g2 = tmp.querySelector('.g2'), mgEl = tmp.querySelector('.h .mg');
  el('div', 'grab', hd);
  const h = el('div', 'h phh', hd);
  h.innerHTML = `${mgEl ? mgEl.outerHTML : ''}<div class="tt"><div class="l1"><span class="t">${s.s}</span></div>` +
    `<div class="l2"><span class="phst ${stt.c}">${stt.pk ? PH_TRI[s.side] : ''}${stt.t}</span><button class="n phsecb" data-act="sector" data-sec="${phEsc(s.sec)}" aria-label="Sector ${phEsc(s.sec)}">${phNameOnly(s) ? `<span class="nm">${phEsc(s.n)} ·</span>` : ''}<u>${phEsc(s.sec)}</u></button></div></div>`;
  phSheetCtl(hd, true);
  // one line under the name (owner request): the price and its move, the jump chips, the ‹ › position (phFitQuote)
  const q = el('div', 'phq', hd);
  if (px) { px.className = 'qv'; q.appendChild(px); }
  // jump chips: walk the stock's chain on the page (only the stations it has)
  const T = PH.tileBy[s.s], bay = PH.bays.find(o => o.s.s === s.s) || (PH.eventBay && PH.eventBay.s.s === s.s);
  const j = el('div', 'phjump', q);
  j.innerHTML = `<button data-act="jump" data-to="flow">Flow</button>` + (T && !bay ? `<button data-act="jump" data-to="tile">Tile</button>` : '') +
    (bay ? `<button data-act="jump" data-to="tile">Tile</button><button data-act="jump" data-to="setup">${s.event ? 'Event' : 'Setup'}</button>` : '');
  if (PH.sh.list && PH.sh.list.length > 1) el('span', 'pos', q, `${PH.sh.i + 1}<i>/</i>${PH.sh.list.length}`);
  const positionNote=window.OrderbookUI.rankPositionNote(s.s);if(positionNote)el('p','rank-position-note',bd,positionNote);
  if (g2) { if ((sh.clientWidth || window.innerWidth) < 430) g2.classList.add('ph2'); bd.appendChild(g2); }
}
/* the quote line fits one row: a line wider than the sheet stacks the move under the price (the row keeps a chip's
   height), then tightens the chips, and only on the narrowest sheets lets the chips take a second line */
function phFitQuote(hd) {
  const q = hd.querySelector('.phq'); if (!q) return;
  // the parts' own boxes, not scrollWidth: the chips' wider tap areas hang past the edge
  const over = () => { const R = q.getBoundingClientRect().right + 0.5; return [...q.children].some(e => e.getBoundingClientRect().right > R); };
  q.classList.remove('stk', 'tight', 'wrap');
  for (const c of ['stk', 'tight', 'wrap']) { if (!over()) break; q.classList.add(c); }
}
/* narrow sheet stats: one value per half, 11px down to 10px when a value is wider than its half; still too wide
   (a stock without a chart keeps the VWAP price beside its Δ): the cell takes the whole line */
function phFitStats(bd) {
  const g = bd.querySelector('.g2.ph2'); if (!g) return;
  g.querySelectorAll('.row:not(.note)>span:last-child').forEach(v => {
    v.style.fontSize = ''; let fs = 11, n = 8;
    while (v.scrollWidth > v.clientWidth + 0.5 && fs > 10 && n--) { fs -= 0.5; v.style.fontSize = fs + 'px'; }
    if (v.scrollWidth > v.clientWidth + 0.5) { v.style.fontSize = ''; v.parentElement.classList.add('full'); }
  });
}
function phSheetSector(hd, bd) {
  const sec = PH.sh.sec, x = (M.D.sectors || []).find(o => o.sec === sec) || { sec, chg: 0 }, mem = M.stocks.filter(s => s.sec === sec).sort((a, b) => b.c - a.c);
  const up = mem.filter(s => s.c > 0).length, dn = mem.length - up;
  phSideVars(PH.sheet, x.chg >= 0 ? 1 : -1);
  el('div', 'grab', hd);
  el('div', 'h phh sec', hd, `<div class="tt"><div class="l1"><span class="t">${phEsc(sec)}</span><span class="phpc ${x.chg >= 0 ? 'up' : 'dn'}">${pctStr(x.chg)}</span></div><div class="n"><span>${mem.length} STOCKS</span><span class="u">${PH_TRI[1]}${up}</span><span class="d">${PH_TRI[-1]}${dn}</span></div></div>`);
  phSheetCtl(hd, false);
  let strip = ''; mem.forEach(s => { strip += `<i class="${s.c > 0 ? 'u' : 'd'}"></i>`; });
  el('div', 'phad', hd, strip);
  PH.sh.list = mem.map(s => s.s);
  phRows(el('div', 'phlist', bd), mem);
}
const phNameOnly = s => s.n.replace(/[^a-z0-9]/gi, '').toUpperCase() === s.s.replace(/[^A-Z0-9]/g, '') ? '' : s.n;   // a name that only repeats the ticker is left out
function phRows(box, list) {
  let html = '';
  list.forEach(s => {
    const stt = phStatus(s), cls = s.c > 0 ? 'up' : s.c < 0 ? 'dn' : '';
    html += `<button class="phli" data-act="open" data-k="${phEsc(s.s)}"><span class="tk">${s.s}</span><span class="nm">${phEsc(phNameOnly(s))}</span><span class="pc ${s.event ? 'ev' : cls}">${pctStr(s.c)}</span><span class="st ${stt.c}">${stt.pk ? PH_TRI[s.side] : ''}${stt.t}</span></button>`;
  });
  box.innerHTML = html || '<div class="phnone">No stocks match</div>';
}
function phListItems() {
  const f = PH.sh.filter, sd = PH.sh.fside, q = PH.sh.q.trim().toUpperCase();
  let list;
  if (f === 'contenders') list = M.bulls.filter(s => s.sel).sort((a, b) => a.rank - b.rank).concat(M.bears.filter(s => s.sel).sort((a, b) => (a.event - b.event) || (a.rank - b.rank)));
  else if (f === 'setups') list = M.buyPicks.concat(M.sellPicks);
  else if (f === 'event') list = M.stocks.filter(s => s.event);
  else list = M.lanes.slice();
  if (sd) list = list.filter(s => s.side === sd);
  if (q) list = list.filter(s => s.s.includes(q) || s.n.toUpperCase().includes(q) || s.sec.toUpperCase().includes(q));
  return list;
}
function phSheetList(hd, bd) {
  ['--sc', '--hi', '--hot'].forEach(p => PH.sheet.style.removeProperty(p));
  el('div', 'grab', hd);
  const sr = el('div', 'phsearch', hd);
  sr.innerHTML = `<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="8.6" cy="8.6" r="5.6"/><path d="M12.8 12.8L17 17"/></svg><input type="search" inputmode="search" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="Search ${OB_LOCK ? '' : M.lanes.length + ' '}stocks" aria-label="Search stocks">`;
  phSheetCtl(hd, false);
  const nEv = M.stocks.filter(s => s.event).length, nC = M.selected.length, nP = M.buyPicks.length + M.sellPicks.length;
  const f = el('div', 'phfilt', hd), cur = PH.sh.filter;
  if (PH.sh.fside) { const b = el('button', 'phf side ' + (PH.sh.fside > 0 ? 'up' : 'dn'), f, `${PH_TRI[PH.sh.fside]}${PH.sh.fside > 0 ? 'BULLISH' : 'BEARISH'} ONLY <i>×</i>`); b.dataset.act = 'unside'; b.setAttribute('aria-label', 'Show both sides'); }
  [['all', 'ALL', M.lanes.length], ['contenders', 'CONTENDERS', nC], ['setups', 'SETUPS', nP], ['event', 'EVENT', nEv]].forEach(([k, t, n]) => {
    const b = el('button', 'phf' + (cur === k ? ' on' : ''), f, `${t} <b>${n}</b>`); b.dataset.act = 'filter'; b.dataset.f = k; if (!n) b.disabled = true;
  });
  const lb = el('div', 'phlist', bd);
  const draw = PH.sh.redraw = () => { const L = phListItems(); PH.sh.list = L.map(s => s.s); phRows(lb, L); };
  draw();
  const inp = sr.querySelector('input'); inp.value = PH.sh.q;
  let t = 0; inp.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { PH.sh.q = inp.value; draw(); bd.scrollTop = 0; }, 80); });
  inp.addEventListener('keydown', e => { if (e.key === 'Enter') { const L = PH.sh.list; if (L && L.length) phOpenStock(L[0], L, { from: 'list' }); } });
}
function phOnKey(e) {
  if (!S.stacked || !PH.sh.open) return;
  if (e.key === 'Escape') { phSheetClose(); return; }
  if (e.target && e.target.tagName === 'INPUT') return;
  if (e.key === 'ArrowLeft') phStep(-1); else if (e.key === 'ArrowRight') phStep(1);
}

/* ================= phone motion: the build show and the ambient flow (SPEC §7) =================
   Injected by tools/patch_terminal.py right after tools/terminal_phone.js, in the same scope (the page's main script),
   so it shares PH, M, G, S and the desktop's FX helpers (glowSprite, polyPath, pathAt, threadPts, drawTileCanvas,
   shimmerStep / shimmerUpdate, obPulseDraw, easeInOutCubic / easeOutExpo / easeInv).
   Owner rules kept here: motion is always on (Reduce motion is never consulted); the tile order-book shimmer runs only
   while obState() === 'LIVE' (after the close the real order blocks hold still, decorative flow keeps running); the
   build is never disturbed by the pointer (a tap during an intro waits for it to end on its own, a crest scrub starts
   once the market has played; nothing ever speeds an intro up); a jump (rail chip, sheet Setup / Tile) to a section
   that has not played settles what is above it on that side and plays its own intro at once; nothing competes with
   reading: faint, under the nav and the sheet.

   - Build show: every section plays its intro the first time it comes into view (S.risen keeps the key, so a minute
     update, a resize or a theme change never replays it); ↻ in the FLOW header (or the R key) replays every intro.
     A section that has not played sits in its pre state (class phpre on the intro's element, set on every swap).
     Beats mirror the desktop show: crest burst + counts, rail chips pop, sectors light in order; beacon pop, plume
     clip reveal with the scan head, thermometer opens, walls fade in, the crash column's double flash, NOW flash,
     ladder grows, herd impacts and contender flashes at the gate, 210 / 40 pop; slit lights and the fibre front sweeps
     to the rim; tiers build c4 → c3 → c2 tile by tile (book rows growing); each setup bay: reticle locks on, bridge,
     card entrance, ring fills, % counts up, a packet punches the pill.
   - Ambient, in the phone's one rAF loop (phFrame): DOM motion is transform / opacity only (spine comet, node flares,
     packets, sweep band, reticle bounce); canvas FX (flow particles and flashes, lens fibre particles, tile growth,
     crest burst, shimmer) are drawn at ≤30 fps and only for what is on screen; frame average > 24 ms halves the
     particles; the loop stops while the tab is hidden and sleeps while nothing on screen moves (woken by scroll,
     visibility, selection and intro events, and by a timer for the next comet / sweep); CSS loops pause in
     off-screen sections and spine nodes (class phoff). */
const PX = {
  on: false, runs: new Set(), sprites: null, theme: '', io: null,
  paths: [], parts: [], flowOn: true, lens: {}, lensOn: { 1: true, '-1': true }, flashes: [], zc: null, rev: null,
  last: 0, lastCv: 0, fa: 16, cut: 0, visAt: 0, shimAt: 0, selKey: null, selSet: null,
  comet: { el: null, run: null, next: 0 }, sweep: { el: null, run: null, next: 0 },
  tq: [], tnext: { 1: 0, '-1': 0 }, bq: [], bnext: { 1: 0, '-1': 0 }, tapGo: 0, qw: 0, scrubPend: null,
  awake: false, wakeAt: 0, wt: 0
};
/* the loop sleeps (phFxFrame returns false) while nothing moves; anything that may need frames wakes it */
function phFxWake() {
  if (!PX.on) return;
  PX.wakeAt = performance.now();
  if (PX.awake) { phLoopKick(); return; }
  PX.awake = true; PX.last = 0; phFrame(phFxFrame);
}
const PX_O3 = x => 1 - Math.pow(1 - x, 3);
const phTierKey = t => `tier:${phSd(t.side)}:${t.key}`;

/* ---------------- every swap: sprites, particle paths, layers, pre states, intro triggers ---------------- */
function phFxSwap() {
  const now = performance.now();
  if (!PX.on) {
    PX.on = true; PX.comet.next = now + 2600; PX.sweep.next = now + 6500;
    phFxWake();
    window.addEventListener('keydown', e => {       // R replays the build (the desktop's key)
      if (!S.stacked || e.metaKey || e.ctrlKey || e.altKey || (e.key !== 'r' && e.key !== 'R')) return;
      const t = e.target; if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
      phReplay();
    });
    window.addEventListener('scroll', phFxWake, { passive: true });
    window.addEventListener('resize', phFxWake, { passive: true });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) phFxWake(); });
    const up = () => { PX.scrubPend = null; };                      // a finger lifted before the market played: no scrub
    document.addEventListener('pointerup', up, true); document.addEventListener('pointercancel', up, true);
    phFxHooks();
  }
  phFxSplitReactor();
  if (!PX.sprites || PX.theme !== PH.theme) {         // glow sprites carry the theme's colours (the light layer remaps them as drawn)
    PX.sprites = { 1: glowSprite(SC[1], 5), '-1': glowSprite(SC[-1], 5), w: glowSprite('232,241,255', 6), a: glowSprite('255,176,32', 5) };
    PX.theme = PH.theme;
  }
  PX.flashes = []; PX.zc = null; PX.rev = null; PX.tq = []; PX.tnext = { 1: 0, '-1': 0 }; PX.bq = []; PX.bnext = { 1: 0, '-1': 0 }; PX.selKey = null;
  PX.comet.run = null; PX.sweep.run = null; PX.visAt = now + 300;
  phFxPaths(); phFxLayers(); phFxPrepAll(); phFxObserve();
  if (PH.flow) PH.drawOverlay(now);
  phFxWake();
}
PH.onSwap.push(phFxSwap);
/* the reactor's two dashed rings turn on the compositor: each ring gets its own <svg> (a CSS box), which rotates */
function phFxSplitReactor() {
  if (!PH.body) return;
  PH.body.querySelectorAll('.reactor svg:not(.phr1):not(.phr2)').forEach(s => {
    const g1 = s.querySelector('g.r1'), g2 = s.querySelector('g.r2'); if (!g1 || !g2) return;
    const s2 = s.cloneNode(false); s2.appendChild(g2); s.after(s2);
    s.classList.add('phr1'); s2.classList.add('phr2');
  });
}
/* hooks into the page layer's pointer paths (same script scope): the crest scrub waits for the market's intro, and a
   jump to a section that has not played plays it at once */
function phFxHooks() {
  if (typeof phScrub === 'function') {
    const scrub0 = phScrub;
    phScrub = function (st, e) {
      if (phMarketBusy()) { PX.scrubPend = { st, x: e.clientX, y: e.clientY, go: scrub0 }; return; }   // the finger is kept
      PX.scrubPend = null; return scrub0(st, e);
    };
  }
  const pulse0 = typeof phPulseBay === 'function' ? phPulseBay : null;
  if (pulse0) {                                         // rail chip: the bay plays now; its accent pulses once it has
    phPulseBay = function (bay) { const run = phFxJumpTo(bay); if (run) phRunAfter(run, () => pulse0(bay)); else pulse0(bay); };
  }
  if (typeof phJump === 'function') {                   // sheet Setup / Tile
    const jump0 = phJump;
    phJump = function (to) {
      try {
        const s = M.bySym[PH.sh.sym];
        if (s && (to === 'tile' || to === 'setup')) {
          let e = null;
          if (to === 'tile') { const T = PH.tileBy[s.s]; e = T && T.el; }
          else { const b = PH.bays.find(o => o.s.s === s.s) || (PH.eventBay && PH.eventBay.s.s === s.s ? PH.eventBay : null); e = b && b.el; }
          const run = phFxJumpTo(e);
          if (run && to === 'setup' && pulse0) phRunAfter(run, () => pulse0(e));
        }
      } catch (x) { console.warn(x); }
      return jump0(to);
    };
  }
}
function phMarketBusy() { return [...PX.runs].some(r => r.key === 'market') || (PH.secs.some(s => s.key === 'market') && !PH.risen.has('market')); }
function phRunAfter(run, fn) { const f0 = run.fin; run.fin = () => { if (f0) f0(); try { fn(); } catch (x) { console.warn(x); } }; }

/* particle paths: the contenders' threads (breakout → NOW) and bars in the flow (≤40 particles), one per fibre in
   each lens band (≤20) */
function phFxPaths() {
  PX.paths = []; PX.parts = []; PX.lens = {};
  const F = PH.flow, r = mulberry32(7);
  if (F) {
    const g0 = G; G = F.Gp;
    try {
      const add = (s, kind, n) => {
        let p;
        if (kind === 'thread') p = polyPath(threadPts(s, Math.min(100, Math.floor((s.ubPlume || s.ub || 0) * 125) + 1)));
        else { const y = G.laneY(s.lane); p = polyPath([[592, y], [690, y]]); }
        if (p.L > 8) PX.paths.push({ kind, s, side: s.side > 0 ? 1 : -1, p, v: kind === 'thread' ? 44 : 80, n });
      };
      const picks = M.selected.filter(s => s.pick && !s.event), rest = M.selected.filter(s => !s.pick && !s.event).sort((a, b) => a.rank - b.rank);
      picks.forEach(s => { add(s, 'thread', 2); add(s, 'bar', 1); });
      let room = 40 - PX.paths.reduce((a, p) => a + p.n, 0);
      rest.forEach(s => { if (room-- > 0) add(s, 'thread', 1); });
    } finally { G = g0; }
    PX.paths.forEach((pa, i) => { for (let k = 0; k < pa.n; k++) PX.parts.push({ pi: i, d: r() * pa.p.L, a: 0.55 + 0.45 * r() }); });
    if (PX.parts.length > 40) PX.parts.length = 40;
  }
  [1, -1].forEach(side => {
    const L = PH.lens[side]; if (!L) return;
    const paths = [], h = L.rimY - L.slitY;
    L.list.forEach(s => {
      const x0 = L.notch[s.s], x1 = L.land[s.s]; if (x0 == null || x1 == null) return;
      paths.push({ s, p: polyPath(bezPts([[x0, L.slitY + 2], [x0, L.slitY + h * 0.5], [x1, L.rimY - h * 0.45], [x1, L.rimY]], 20)) });
    });
    PX.lens[side] = { L, paths, parts: paths.slice(0, 20).map((pa, i) => ({ pi: i, d: r() * pa.p.L, a: 0.55 + 0.45 * r() })), fl: [] };
  });
}
/* the motion layer's own elements: the spine comet, the sweep band (persistent, fixed), lens overlays, the scan head */
function phFxLayers() {
  PX.comet.el = el('div', 'phcomet', PH.body, '<i></i><b></b>');
  if (!PX.sweep.el || !PX.sweep.el.isConnected) PX.sweep.el = el('div', 'phsweep', PH.root);
  PX.sweep.el.style.opacity = '0';
  [1, -1].forEach(side => { const L = PH.lens[side]; if (L) L.fx = localCanvas(L.el, L.w, L.h, S.dpr, 'phlensfx'); });
  const F = PH.flow;
  if (F) { F.scan = el('div', 'phscan', F.el); css(F.scan, { left: F.X(66), top: F.Y(F.Gp.T0 - 8), height: (F.Gp.T1 - F.Gp.T0 + 16) * F.fx }); }
}

/* ---------------- pre states (sections that have not played yet) ---------------- */
function phSpNode(key) { return PH.spine ? PH.spine.nodes.find(n => n.key === key) : null; }
function phWait(key) { const n = phSpNode(key); if (!n) return; n.el.classList.add('phwait'); if (n.cnt) { n.cnt.classList.remove('cntpop'); n.cnt.classList.add('phwait'); } }
function phPopNode(key) { const n = phSpNode(key); if (!n) return; phPop(n.el); if (n.cnt) { n.cnt.classList.remove('phwait'); n.cnt.classList.add('cntpop'); } }
function phPop(n) {
  if (!n) return; n.classList.remove('phwait'); n.classList.add('in');
  const d = n.classList.contains('dia') ? ' rotate(45deg)' : '', b = `translate(-50%,-50%)${d}`;
  if (n.animate) n.animate([{ opacity: 0, transform: b + ' scale(.2)' }, { opacity: 1, transform: b + ' scale(1.7)', offset: 0.5 }, { opacity: 1, transform: b + ' scale(1)' }], { duration: 480, easing: 'ease-out' });
}
function phFlare(n) {
  if (!n || !n.animate) return;
  const d = n.classList.contains('dia') ? ' rotate(45deg)' : '', b = `translate(-50%,-50%)${d}`;
  n.animate([{ transform: b + ' scale(1)' }, { transform: b + ' scale(1.7)', offset: 0.45 }, { transform: b + ' scale(1)' }], { duration: 300, easing: 'ease-out' });
}
function phClipX(F, c, x) { if (c) c.style.clipPath = `inset(0 ${(clamp(c._w - (x - c._x), 0, c._w) * F.fx).toFixed(1)}px 0 0)`; }
function phClipZ(F, x) { const c = F.cv.spine; if (c) c.style.clipPath = `inset(0 ${Math.max(0, F.W - F.X(x)).toFixed(1)}px 0 0)`; }
function phClipAxis(F, f) {
  const a = F.cv.axis; if (!a) return;
  const up = (F.Gp.yT - a._y) * F.fx, dn = (a._y + a._h - F.Gp.yT) * F.fx;
  a.style.clipPath = `inset(${(up * (1 - f)).toFixed(1)}px 0 ${(dn * (1 - f)).toFixed(1)}px 0)`;
}
function phPrepBay(b) {
  if (!b) return;
  b.el.classList.add('phpre');
  const T = b.tile; if (T) { T.built = false; T._st = null; if (T.ctx) T.ctx.clearRect(0, 0, T.w, T.h); }
  const d = b.TK && b.TK.el; if (!d) return;
  d.querySelectorAll('circle.fg').forEach(c => { c.style.strokeDashoffset = c.dataset.c; });
  d.querySelectorAll('.pc[data-v]').forEach(p => { p.textContent = pctStr(0); });
}
function phPrepTier(t) {
  t.el.classList.add('phpre');
  t.tiles.forEach(T => { T.built = false; T._st = null; if (T.ctx) T.ctx.clearRect(0, 0, T.w, T.h); });
}
const PX_PREP = {
  market(sec) {
    sec.el.classList.add('phpre');
    if (PH.crest && PULSE === PH.crest) obPulseDraw(0);           // every dot back at zero, the counts at 0
    phWait('market');
  },
  flow() {
    const F = PH.flow; if (!F) return;
    F.el.classList.add('phpre'); PX.flowOn = false;
    phClipX(F, F.cv.plume, 66); phClipX(F, F.cv.walls, 66); F.cv.walls.style.opacity = '0';
    phClipZ(F, 66); phClipX(F, F.cv.ladder, 584); phClipAxis(F, 0);
    if (F.scan) { F.scan.style.opacity = '0'; F.scan.style.transform = ''; }
    phWait('flow'); phWait('gate');
  },
  branch(sec) {
    const L = sec.lens; if (!L) return;
    L.el.classList.add('phpre'); L.cv.style.clipPath = 'inset(0 0 100% 0)'; PX.lensOn[sec.side] = false;
    phWait('lens:' + phSd(sec.side));
  },
  bay(sec) { phPrepBay(sec.bay); if (sec.pick === 1) phWait(phSd(sec.side) + ':setups'); },
  event(sec) { phPrepBay(sec.bay); phWait('event'); }
};
function phFxPrepAll() {
  const body = PH.body; if (!body) return;
  PX.flowOn = true; PX.lensOn = { 1: true, '-1': true };
  if (!window.IntersectionObserver) { PH.secs.forEach(s => PH.risen.add(s.key)); PH.tiers.forEach(t => PH.risen.add(phTierKey(t))); return; }
  body.classList.add('phnoanim');                                   // the pre states land at once (no transition)
  PH.secs.forEach(sec => { if (PH.risen.has(sec.key)) return; try { const f = PX_PREP[sec.kind]; if (f) f(sec); } catch (e) { console.warn(e); } });
  PH.tiers.forEach(t => { if (!PH.risen.has(phTierKey(t))) phPrepTier(t); });
  void body.offsetWidth; body.classList.remove('phnoanim');
}
/* a finished intro: its element back to the page's own styles (no pre state, no entrance classes) */
function phSettle(root) {
  if (!root) return;
  root.classList.remove('phpre', 'go');
  root.querySelectorAll('.in').forEach(e => e.classList.remove('in'));
  root.querySelectorAll('.cntpop').forEach(e => e.classList.remove('cntpop'));
}

/* ---------------- triggers: the first time an intro's element is well in view ---------------- */
function phIntroTarget(sec) {
  if (sec.kind === 'flow') return PH.flow && PH.flow.el;
  if (sec.kind === 'branch') return sec.lens && sec.lens.el;
  if (sec.kind === 'event') return sec.bay && sec.bay.el;
  return sec.el;
}
function phFxObserve() {
  if (!window.IntersectionObserver || !PH.body) return;
  // on-screen flags for what animates on canvas (flow overlay, lens bands, tiles for the shimmer)
  const vo = new IntersectionObserver(ents => ents.forEach(en => { en.target._fxv = en.isIntersecting; phFxWake(); }), { rootMargin: '40px 0px' });
  if (PH.flow) vo.observe(PH.flow.el);
  [1, -1].forEach(s => { if (PH.lens[s]) vo.observe(PH.lens[s].el); });
  PH.tiles.forEach(T => { if (T.el) vo.observe(T.el); });
  PH.obs.push(vo);
  phIntroWatch();
}
function phIntroWatch() {
  if (PX.io) { PX.io.disconnect(); PX.io = null; }
  if (!window.IntersectionObserver || !PH.body) return;
  const tgs = [];
  PH.secs.forEach(sec => { if (PH.risen.has(sec.key)) return; const tg = phIntroTarget(sec); if (tg) { tg._ix = { sec, key: sec.key }; tgs.push(tg); } });
  PH.tiers.forEach(t => { const key = phTierKey(t); if (!PH.risen.has(key)) { t.el._ix = { tier: t, key }; tgs.push(t.el); } });
  if (!tgs.length) return;
  const th = []; for (let i = 0; i <= 20; i++) th.push(i / 20);
  const io = PX.io = new IntersectionObserver(ents => ents.forEach(en => {
    const tg = en.target, rb = en.rootBounds, rh = rb ? rb.height : window.innerHeight, rt = rb ? rb.top : 0;
    // due: most of a short element, or a fifth of the screen of a tall one, is in view; or the reader is already past
    // its start (a restored place, scrolling back up)
    tg._due = en.isIntersecting && (en.intersectionRect.height >= Math.min(en.boundingClientRect.height * 0.85, rh * 0.2) || en.boundingClientRect.top < rt + PH.navH + 8);
    if (tg._due && !tg._dt) tg._dt = setTimeout(() => { tg._dt = 0; if (tg._due) phIntroGo(tg); }, 90);   // not for a fly-past
  }), { threshold: th });
  tgs.forEach(t => io.observe(t));
  PH.obs.push(io);
}
function phIntroGo(tg) {
  const ix = tg._ix; if (!ix || !PH.body || !PH.body.contains(tg) || PH.risen.has(ix.key)) return;
  tg._ix = null; if (PX.io) PX.io.unobserve(tg);
  PH.risen.add(ix.key);
  if (ix.tier) { PX.tq.push(ix.tier); phFxWake(); return; }
  const sec = ix.sec; sec.risen = true;
  if (sec.kind === 'bay' || sec.kind === 'event') { PX.bq.push(sec); phFxWake(); return; }   // after the tiers above them
  const f = PH.intro[sec.kind];
  try { if (f) f(sec); } catch (e) { console.warn(e); phUnPre(sec); }
}
/* an intro that could not run: the section is shown final */
function phUnPre(sec) {
  if (sec.kind === 'flow') { phSettleFlow(); return; }
  if (sec.kind === 'branch' && sec.lens) { sec.lens.cv.style.clipPath = ''; phSettle(sec.lens.el); PX.lensOn[sec.side] = true; return; }
  if (sec.bay) { if (sec.bay.tile) phGrowDone([sec.bay.tile]); phSettle(sec.bay.el); return; }
  phSettle(sec.el);
}
/* a jump to a tier or a setup bay that has not played: everything above it on that side settles at once (final state,
   off the queue) and its own intro starts now, so the jump never lands on a section still waiting its turn. Returns
   the target's run (null when it has already played) */
function phFxJumpTo(elm) {
  if (!elm || !PH.body || !PH.body.contains(elm)) return null;
  let tg = null;
  const t0 = PH.tiers.find(t => t.el.contains(elm));
  if (t0) tg = { key: phTierKey(t0), side: t0.side > 0 ? 1 : -1, el: t0.el, tier: t0 };
  else {
    const sec = PH.secs.find(s => (s.kind === 'bay' || s.kind === 'event') && s.bay && s.bay.el.contains(elm));
    if (sec) tg = { key: sec.key, side: (sec.side || -1) > 0 ? 1 : -1, el: sec.bay.el, sec };
  }
  if (!tg) return null;
  const runOf = key => [...PX.runs].find(r => r.key === key);
  const queued = tg.tier ? PX.tq.includes(tg.tier) : PX.bq.includes(tg.sec);
  const own = runOf(tg.key); if (own) return own;
  if (PH.risen.has(tg.key) && !queued) return null;
  const above = n => !!(n.compareDocumentPosition(tg.el) & Node.DOCUMENT_POSITION_FOLLOWING);
  const drop = n => { n._ix = null; clearTimeout(n._dt); n._dt = 0; if (PX.io) PX.io.unobserve(n); };
  const unwait = key => { const n = phSpNode(key); if (!n) return; n.el.classList.remove('phwait'); if (n.cnt) n.cnt.classList.remove('phwait'); };
  const settle = (key, n, fin) => {
    const r = runOf(key); if (r) { phRunEnd(r); return; }
    PH.risen.add(key); drop(n); fin();
  };
  PH.secs.forEach(sec => {
    const side = (sec.side || -1) > 0 ? 1 : -1;
    if (side !== tg.side || !(sec.kind === 'branch' || sec.kind === 'bay' || sec.kind === 'event') || sec.key === tg.key) return;
    const n = phIntroTarget(sec); if (!n || !above(n)) return;
    const q = PX.bq.indexOf(sec); if (q >= 0) PX.bq.splice(q, 1);
    if (PH.risen.has(sec.key) && q < 0 && !runOf(sec.key)) return;
    sec.risen = true;
    settle(sec.key, n, () => {
      phUnPre(sec);
      unwait(sec.kind === 'branch' ? 'lens:' + phSd(side) : sec.kind === 'event' ? 'event' : sec.pick === 1 ? phSd(side) + ':setups' : '');
    });
  });
  PH.tiers.forEach(t => {
    if ((t.side > 0 ? 1 : -1) !== tg.side || t === tg.tier || !above(t.el)) return;
    const key = phTierKey(t), q = PX.tq.indexOf(t); if (q >= 0) PX.tq.splice(q, 1);
    if (PH.risen.has(key) && q < 0 && !runOf(key)) return;
    settle(key, t.el, () => { phGrowDone(t.tiles); phSettle(t.el); });
  });
  // the target itself: off the queue, its intro now
  const now = performance.now();
  PH.risen.add(tg.key);
  if (tg.tier) { const q = PX.tq.indexOf(tg.tier); if (q >= 0) PX.tq.splice(q, 1); drop(tg.el); phTierIntro(tg.tier, now); }
  else {
    const sec = tg.sec, q = PX.bq.indexOf(sec); if (q >= 0) PX.bq.splice(q, 1);
    drop(phIntroTarget(sec)); sec.risen = true; PX.bnext[tg.side] = now + 90;
    try { PH.intro[sec.kind](sec); } catch (e) { console.warn(e); phUnPre(sec); }
  }
  phFxWake();
  return runOf(tg.key) || null;
}

/* ---------------- the intro runner: timed beats + tweens (always at their own pace) ---------------- */
function phRun(key, dur, build, fin) {
  const run = { key, dur, t0: performance.now(), base: 0, rate: 1, t: 0, ev: [], tw: [], fired: 0, frame: null, fin };
  build((t, fn) => run.ev.push({ t, fn }), (t0, d, fn, ease, cv) => run.tw.push({ t0, d, fn, ease: ease || (x => x), cv: !!cv, done: false }), run);
  run.ev.sort((a, b) => a.t - b.t);
  PX.runs.add(run); phFxWake();
  phRunStep(run, run.t0, true);                                    // the first beat lands at once
  return run;
}
function phRunStep(run, now, cv) {
  const t = run.t = run.base + (now - run.t0) * run.rate;
  while (run.fired < run.ev.length && run.ev[run.fired].t <= t) { const e = run.ev[run.fired++]; try { e.fn(e.t); } catch (x) { console.warn(x); } }
  run.tw.forEach(w => {
    if (w.done || t < w.t0) return;
    const f = clamp((t - w.t0) / w.d, 0, 1); if (f < 1 && w.cv && !cv) return;   // canvas tweens: ≤30 fps
    try { w.fn(w.ease(f)); } catch (x) { console.warn(x); } if (f >= 1) w.done = true;
  });
  if (run.frame) { try { run.frame(t, cv); } catch (x) { console.warn(x); } }
  if (t >= run.dur) phRunEnd(run);
}
function phRunEnd(run) {
  if (!PX.runs.has(run)) return;
  PX.runs.delete(run);
  while (run.fired < run.ev.length) { const e = run.ev[run.fired++]; try { e.fn(e.t); } catch (x) { console.warn(x); } }
  run.tw.forEach(w => { if (!w.done) { try { w.fn(w.ease(1)); } catch (x) { } w.done = true; } });
  if (run.fin) { try { run.fin(); } catch (x) { console.warn(x); } }
}
PH.introBusy = () => { const b = PX.runs.size > 0 || PX.tq.length > 0 || PX.bq.length > 0; if (b) phFxWake(); return b; };
/* a tap during an intro waits (PH.holdUntil) for the intros playing now to end on their own: nothing is sped up. It
   waits once: when it comes back it goes, even if the cascade has started the next intro. Only queued intros (about
   to start): it looks again shortly, for ≤ ~0.9 s */
PH.hurry = () => {
  const now = performance.now();
  if (now < PX.tapGo) return;                                        // this tap has had its wait
  let end = 0;
  PX.runs.forEach(run => { end = Math.max(end, run.t0 + (run.dur - run.base) / run.rate); });
  if (end > now) { PX.qw = 0; PH.holdUntil = Math.max(PH.holdUntil, end + 40); PX.tapGo = PH.holdUntil + 300; return; }
  if (!PX.tq.length && !PX.bq.length) return;
  if (!PX.qw || now - PX.qw > 2500) PX.qw = now;
  if (now - PX.qw < 900) PH.holdUntil = Math.max(PH.holdUntil, now + 120); else { PX.qw = 0; PX.tapGo = now + 300; }
};

/* tile book rows grow like the desktop column build (6 ms a row + a 220 ms ease), drawn at ≤30 fps */
function phGrow(Ts, t) {
  Ts.forEach(T => {
    if (T.built || T._st == null || !T.ctx) return;
    const ms = t - T._st;
    if (ms > 6 * (T.rd ? T.rd.rows : 20) + 400) { T.built = true; drawTileCanvas(T, 1e9); } else drawTileCanvas(T, Math.max(0, ms));
  });
}
function phGrowDone(Ts) { Ts.forEach(T => { if (T.built) return; T.built = true; T._st = null; if (T.ctx) drawTileCanvas(T, 1e9); }); }

/* ---------------- the intros ---------------- */
PH.intro.market = sec => {
  const root = sec.el, Z = PH.crest, chips = [...root.querySelectorAll('.phpick')], sch = [...root.querySelectorAll('.schips .chip')];
  const react = root.querySelector('.phreact'), badge = root.querySelector('.phrailhd .phcnt');
  phRun('market', Math.max(1500, 560 + sch.length * 28 + 380), (at, tw) => {
    at(0, () => phPopNode('market'));
    if (Z) tw(0, 1250, f => { if (PULSE === Z) obPulseDraw(f); }, easeInOutCubic, true);   // dots burst out of zero, counts count up, callouts fade in
    at(180, () => { if (react) react.classList.add('in'); if (badge) badge.classList.add('cntpop'); });
    chips.forEach((c, i) => at(280 + i * 55, () => c.classList.add('in')));
    sch.forEach((c, i) => at(560 + i * 28, () => c.classList.add('in')));
  }, () => {
    if (Z && PULSE === Z) obPulseDraw(1); phSettle(root);
    const p = PX.scrubPend; PX.scrubPend = null;                    // a finger that came during the show scrubs now
    if (p && PH.finger && p.st.crest && p.st.crest.isConnected) { try { p.go(p.st, { clientX: p.x, clientY: p.y }); } catch (e) { console.warn(e); } }
  });
};
PH.intro.flow = sec => {
  const F = PH.flow; if (!F) return;
  const Gp = F.Gp, cv = F.cv, box = F.el, X = F.X, Y = F.Y, T0 = 150, TD = 1600, xOf = f => 66 + 524 * f;
  const fl = (x, y, r, rgb, dur, a, dl) => PX.flashes.push({ x, y, r, rgb, t0: performance.now() + (dl || 0), dur, a });
  const rect = (rc, rgb, dur, a) => PX.flashes.push({ rect: rc, rgb, t0: performance.now(), dur, a });
  const ax = cv.axis, yz = Y(Gp.yT), up = (Gp.yT - ax._y) * F.fx, dn = (ax._y + ax._h - Gp.yT) * F.fx;
  const pb = M.lanes[M.lanes.length - 1], xs = flowX(126/NT);
  phRun('flow', 2950, (at, tw) => {
    at(0, () => { phPop(F.node.beacon); fl(66, Gp.yT, 40, '232,241,255', 600, 1); });
    // the replay: plume, walls and the zero split open left → right behind the scan head (09:15 → NOW)
    tw(T0, TD, f => { const x = xOf(f); phClipX(F, cv.plume, x); phClipX(F, cv.walls, x); phClipZ(F, x); if (F.scan) F.scan.style.transform = `translate3d(${(X(x) - X(66)).toFixed(1)}px,0,0)`; }, easeInOutCubic);
    tw(T0, 160, f => { if (F.scan) F.scan.style.opacity = f.toFixed(3); });
    tw(T0 + TD - 120, 260, f => { if (F.scan) F.scan.style.opacity = (1 - f).toFixed(3); });
    tw(T0, TD, f => phClipAxis(F, f), easeOutExpo);                  // the thermometer opens outward from zero
    tw(T0, 700, f => { cv.walls.style.opacity = f.toFixed(3); });
    box.querySelectorAll('.phaxis .lb').forEach(l => {
      const ly = parseFloat(l.style.top) + 6, d = clamp(ly < yz ? (yz - ly) / Math.max(1, up) : (ly - yz) / Math.max(1, dn), 0, 0.999);
      at(T0 + TD * easeInv(easeOutExpo, d), () => l.classList.add('in'));
    });
    at(T0 + 700, () => { const s = box.querySelector('.phaxis svg'); if (s) s.classList.add('in'); });
    // hour labels appear as the scan head passes them
    const x0 = X(66), x1 = X(590);
    box.querySelectorAll('.phhours i').forEach(tk => {
      const x = parseFloat(tk.style.left), lb = tk.previousElementSibling;
      at(T0 + TD * easeInv(easeInOutCubic, clamp((x - x0) / (x1 - x0), 0, 0.999)), () => { tk.classList.add('in'); if (lb) lb.classList.add('in'); });
    });
    if (pb && pb.event) {                                           // the event's crash column: amber double flash
      const t = T0 + TD * easeInv(easeInOutCubic, (xs - 66) / 524), rc = [xs - 2, Gp.Q(-1.1), 4, Gp.T1 + 8 - Gp.Q(-1.1)];
      at(t, () => rect(rc, '255,176,32', 180, 0.9)); at(t + 260, () => rect(rc, '255,176,32', 180, 0.9));
      at(t + 300, () => { const c = box.querySelector('.phcrash'); if (c) c.classList.add('in'); });
    }
    at(1650, () => {                                                // NOW
      F.nowline.classList.add('in'); F.nowglow.classList.add('in'); phPop(F.node.now);
      rect([586, Gp.T0 - 8, 9, Gp.T1 - Gp.T0 + 8], '232,241,255', 420, PH.theme === 'light' ? 0.26 : 0.5);   // light: the additive white lands as indigo, so softer
      F.cnt.all.classList.add('cntpop'); phPopNode('flow');
    });
    tw(1750, 600, f => { phClipX(F, cv.ladder, 584 + 118 * f); phClipZ(F, 590 + 100 * f); }, PX_O3);   // the ladder grows
    at(2070, () => {                                                // herd ghost impacts settle into the gate strip
      const r = mulberry32(11);
      M.lanes.forEach((s, k) => { if (s.sel || r() > 0.35) return; fl(686, Gp.laneY(k), 6, s.side > 0 ? '30,158,110' : '194,58,82', 220, 0.55, r() * 260); });
    });
    at(2300, () => {                                                // the contenders flash at their windows: the gate
      M.selected.forEach((s, i) => fl(690, Gp.laneY(s.lane), 8, s.event ? '255,176,32' : SC[s.side], 160, 1, i * 4));
      phPop(F.node.gate); F.cnt.gate.classList.add('cntpop'); phPopNode('gate');
      box.querySelectorAll('.gwin, .phwin').forEach(w => w.classList.add('in'));
    });
  }, phSettleFlow);
};
function phSettleFlow() {
  const F = PH.flow; if (!F) return;
  [F.cv.plume, F.cv.walls, F.cv.ladder, F.cv.axis, F.cv.spine].forEach(c => { if (c) { c.style.clipPath = ''; c.style.opacity = ''; } });
  if (F.scan) F.scan.style.opacity = '0';
  phSettle(F.el); PX.flowOn = true;
}
PH.intro.branch = sec => {
  const L = sec.lens, side = sec.side; if (!L) return;
  const P = PX.lens[side], slitB = L.h - (L.slitY + 7);
  phRun(sec.key, 820, (at, tw) => {
    at(0, () => {                                                   // the slit lights
      L.cv.style.clipPath = `inset(0 0 ${slitB.toFixed(1)}px 0)`; phPopNode('lens:' + phSd(side));
      if (P) P.fl.push({ slit: true, t0: performance.now(), dur: 460, a: 1 });
    });
    tw(90, 520, f => { L.cv.style.clipPath = `inset(0 0 ${(slitB * (1 - f)).toFixed(1)}px 0)`; }, PX_O3);   // the fibre front sweeps to the rim
    at(560, () => {                                                 // and lands
      if (P) P.paths.forEach((pa, i) => { const e = pa.p.pts[pa.p.pts.length - 1]; P.fl.push({ x: e[0], y: e[1], r: pa.s.pick ? 9 : 6, rgb: pa.s.event ? '255,176,32' : SC[side], t0: performance.now() + i * 8, dur: 280, a: 0.8 }); });
    });
  }, () => { L.cv.style.clipPath = ''; phSettle(L.el); PX.lensOn[side] = true; });
};
/* each branch builds in funnel order, like the desktop show: the fibre front reaches the rim, then the tiers
   c4 → c3 → c2, then the setup bays (#1 → #3, 90 ms apart) and the event; whatever is on screen together cascades */
function phLensBusy(side) {
  const L = PH.lens[side], lk = 'branch:' + phSd(side);
  return [...PX.runs].some(r => r.key === lk) || !!(L && L.el._due && !PH.risen.has(lk));
}
function phPump(now) {
  for (let i = 0; i < PX.tq.length; i++) {
    const t = PX.tq[i];
    if (phLensBusy(t.side) || now < PX.tnext[t.side]) continue;      // the fibres still sweep / the tier above still builds
    PX.tq.splice(i--, 1);
    phTierIntro(t, now);
  }
  const held = new Set();                                            // one side's bays start in page order
  for (let i = 0; i < PX.bq.length; i++) {
    const sec = PX.bq[i], side = sec.side || -1;
    if (held.has(side)) continue;
    const tiersDue = PX.tq.some(t => t.side === side) || PH.tiers.some(t => t.side === side && t.el._due && !PH.risen.has(phTierKey(t)));
    if (phLensBusy(side) || tiersDue || now < PX.tnext[side] || now < PX.bnext[side]) { held.add(side); continue; }
    PX.bq.splice(i--, 1); held.add(side);
    PX.bnext[side] = now + 90;
    try { PH.intro[sec.kind](sec); } catch (e) { console.warn(e); phUnPre(sec); }
  }
}
function phTierIntro(t, now) {
  const Ts = t.tiles, n = Ts.length, rows = Math.max(20, ...Ts.map(T => T.rd ? T.rd.rows : 20));
  PX.tnext[t.side] = now + 60 + (n - 1) * 25 + 170;
  phRun(phTierKey(t), 60 + (n - 1) * 25 + 6 * rows + 520, (at, tw, run) => {
    at(0, () => t.el.classList.add('go'));                           // the tier's header and echo brackets
    Ts.forEach((T, i) => at(60 + i * 25, ts => { T.el.classList.add('in'); T._st = ts; }));   // rank order, 25 ms apart
    run.frame = (tt, cv) => { if (cv) phGrow(Ts, tt); };
  }, () => { phGrowDone(Ts); phSettle(t.el); });
}
PH.intro.bay = sec => {
  const b = sec.bay; if (!b) return;
  const T = b.tile, card = b.TK && b.TK.el, pcs = card ? [...card.querySelectorAll('.pc[data-v]')] : [];
  phRun(sec.key, 1560, (at, tw, run) => {
    if (b.pick === 1) at(0, () => phPopNode(phSd(b.side) + ':setups'));
    at(0, ts => { if (T) { T.el.classList.add('in'); T._st = ts; } });
    run.frame = (t, cv) => { if (cv && T) phGrow([T], t); };
    at(260, () => { if (b.ret) b.ret.classList.add('in'); phLock(T); });          // the reticle locks on
    at(380, () => { if (b.bridge) b.bridge.classList.add('in'); });                // the bridge
    at(470, () => {                                                                // the card, its ring, a packet punches the pill
      if (!card) return;
      card.classList.add('in');
      card.querySelectorAll('circle.fg').forEach(c => { const C = +c.dataset.c, v = +c.dataset.v; c.style.strokeDashoffset = (C * (1 - v / 100)).toFixed(2); });
      phPacket(b, 60, () => { const p = card.querySelector('.pill'); if (p && p.animate) p.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.08)', offset: 0.5 }, { transform: 'scale(1)' }], { duration: 240, easing: 'ease-out' }); });
    });
    tw(570, 500, f => pcs.forEach(p => { p.textContent = pctStr(+p.dataset.v * f); }), PX_O3);   // % counts up
  }, () => { if (T) phGrowDone([T]); phSettle(b.el); });
};
PH.intro.event = sec => {
  const b = sec.bay; if (!b) return;
  const T = b.tile, an = b.el.querySelector('.anom');
  phRun('event', 1250, (at, tw, run) => {
    at(0, ts => { phPopNode('event'); if (T) { T.el.classList.add('in'); T._st = ts; } });
    run.frame = (t, cv) => { if (cv && T) phGrow([T], t); };
    at(220, () => { if (b.bridge) b.bridge.classList.add('in'); });
    at(320, () => { if (an) an.classList.add('in'); });
    at(560, () => { if (an) { an.classList.remove('flick'); void an.offsetWidth; an.classList.add('flick'); } });   // blinks twice
  }, () => { if (T) phGrowDone([T]); phSettle(b.el); });
};
function phLock(T) {
  if (!T || !T.el) return;
  const f = el('i', 'phlock', T.el);
  if (!f.animate) { f.remove(); return; }
  f.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 340, easing: 'ease-out' }).onfinish = () => f.remove();
}
/* a packet runs down a bay's bridge into its card; the card's accent pulses when it lands */
function phPacket(b, delay, onLand) {
  const br = b.bridge, card = b.TK && b.TK.el; if (!br || !br.isConnected || !br.animate) return;
  const r = br.getBoundingClientRect(); if (r.bottom < -40 || r.top > window.innerHeight + 40) return;
  const hz = br.classList.contains('h'), len = hz ? r.width : r.height, pk = el('i', 'phpk', br);
  const a = pk.animate([{ transform: 'translate3d(0,0,0)', opacity: 0 }, { opacity: 1, offset: 0.25 }, { transform: hz ? `translate3d(${len}px,0,0)` : `translate3d(0,${len}px,0)`, opacity: 1 }],
    { duration: 220, delay: delay || 0, easing: 'ease-in', fill: 'backwards' });
  a.onfinish = () => {
    pk.remove();
    const acc = card && card.querySelector('.acc'); if (acc && acc.animate) acc.animate([{ opacity: 0.5 }, { opacity: 1, offset: 0.5 }, { opacity: 0.75 }], { duration: 900, easing: 'ease-in-out' });
    if (onLand) onLand();
  };
}

/* ---------------- replay: every section plays its intro again (those in view now, the rest on the way down) ---------------- */
function phReplay(btn) {
  if (!PH.body || !S.stacked) return;
  if (btn && btn.animate) { const s = btn.querySelector('svg'); if (s) s.animate([{ transform: 'rotate(0)' }, { transform: 'rotate(-360deg)' }], { duration: 700, easing: 'cubic-bezier(.3,.7,.2,1)' }); }
  [...PX.runs].forEach(phRunEnd);
  if (PH.sh.open) phSheetClose(); else if (PH.sel) phSelect(null);
  PH.risen.clear(); PH.secs.forEach(s => { s.risen = false; });
  PX.tq = []; PX.tnext = { 1: 0, '-1': 0 }; PX.bq = []; PX.bnext = { 1: 0, '-1': 0 }; PX.flashes = []; PX.zc = null; PX.comet.run = null;
  if (PX.comet.el) PX.comet.el.style.opacity = '0';
  phFxPrepAll(); phIntroWatch();
  if (PH.flow) PH.drawOverlay(performance.now());
}

/* ---------------- the frame: intros, then the ambient flow of what is on screen ---------------- */
function phFxFrame(now) {
  let need = true;
  try {
    if (!PH.body || !S.stacked) { PX.awake = false; return false; }
    const dt = Math.min(64, now - (PX.last || now)); PX.last = now;
    PX.fa = PX.fa * 0.95 + dt * 0.05;
    const cv = now - PX.lastCv >= 30, cdt = cv ? Math.min(100, now - (PX.lastCv || now)) : 0;
    if (cv) PX.lastCv = now;
    PX.runs.forEach(run => phRunStep(run, now, cv));
    if (PX.tq.length || PX.bq.length) phPump(now);
    if (now > PX.visAt) { PX.visAt = now + 250; phFxVisSync(); }
    phComet(now); phSweep(now);
    // what still moves: intros (running or queued), the comet / sweep, a scroll's tail (visibility settles), the flow
    // and lens layers in view with particles, flashes, a brush or a reverse pulse, the LIVE shimmer on tiles in view
    const F = PH.flow, fv = !!(F && F.el._fxv);
    const flowNeed = fv && ((PX.flowOn && PX.parts.length > 0) || PX.flashes.length > 0 || !!PX.zc || !!PX.rev || !!PH.sel);
    const lensNeed = {};
    [1, -1].forEach(side => { const P = PX.lens[side]; lensNeed[side] = !!(P && P.L.el._fxv && ((PX.lensOn[side] && P.parts.length > 0) || P.fl.length > 0 || (PX.rev && PX.rev.side === side))); });
    const live = obState() === 'LIVE';
    need = PX.runs.size > 0 || PX.tq.length > 0 || PX.bq.length > 0 || !!PX.comet.run || !!PX.sweep.run || now - PX.wakeAt < 400 ||
      flowNeed || lensNeed[1] || lensNeed[-1] || (live && PX.shimOn);
    if (cv) {
      phGuard(now);
      if (fv && (flowNeed || PX.flowDirty)) {                          // one more draw after the last moving frame clears it
        if (PX.flowOn) PX.parts.forEach(pt => { const pa = PX.paths[pt.pi]; if (!pa) return; pt.d += pa.v * cdt / 1000; if (pt.d >= pa.p.L) pt.d -= pa.p.L; });
        PH.drawOverlay(now); PX.flowDirty = flowNeed;
      }
      [1, -1].forEach(side => { const P = PX.lens[side]; if (P && P.L.el._fxv && (lensNeed[side] || P.dirty)) { phLensStep(P, side, cdt, now); P.dirty = lensNeed[side]; } });
      PX.shimOn = live && phShimmer(now);                                // the real order blocks hold still after the close
      if (PX.shimOn) need = true;
    }
  } catch (e) { console.warn(e); }
  const F = PH.flow;
  if (need || (F && F.el._fxv && PX.flowDirty) || [1, -1].some(side => { const P = PX.lens[side]; return P && P.dirty && P.L.el._fxv; })) return true;
  // asleep until something moves again: scroll, visibility, selection, an intro, or the next comet / sweep
  PX.awake = false; PX.last = 0;
  clearTimeout(PX.wt);
  PX.wt = setTimeout(phFxWake, Math.max(50, Math.min(PX.comet.next, PX.sweep.next) - now + 5));
  return false;
}
/* CSS loops (NOW glow, motes, reactor, sheen, chart ripples, the market beacon's ring) pause in sections and spine
   nodes that are off screen */
function phFxVisSync() {
  PH.secs.forEach(sec => { const off = !sec.vis; if (sec._off !== off) { sec._off = off; sec.el.classList.toggle('phoff', off); } });
  const sp = PH.spine; if (!sp || !PH.body) return;
  const top = PH.body.getBoundingClientRect().top, vh = window.innerHeight;
  sp.nodes.forEach(n => { const y = top + n.y, off = y < -60 || y > vh + 60; if (n._off !== off) { n._off = off; n.el.classList.toggle('phoff', off); } });
}
function phGuard(now) {
  if (PX.fa <= 24 || now - PX.cut < 2500) return;                  // a slow phone: half the particles
  PX.cut = now;
  if (PX.parts.length > 8) PX.parts.length = Math.ceil(PX.parts.length / 2);
  [1, -1].forEach(s => { const P = PX.lens[s]; if (P && P.parts.length > 5) P.parts.length = Math.ceil(P.parts.length / 2); });
}
function phHot() {
  const h = PH.sel; if (!h) return null;
  if (PX.selKey !== h) { PX.selKey = h; PX.selSet = h.kind === 'sector' ? new Set(M.stocks.filter(s => s.sec === h.sec).map(s => s.s)) : new Set([h.sym]); }
  return PX.selSet;
}
/* the flow overlay, under the brush chain: particles along the contenders' threads and bars, the comet's run along
   the zero split, flashes, the reverse pulse of a newly selected stock (design coords of the phone layout) */
PH.overUnder = (ctx, now, F) => {
  const sp = PX.sprites; if (!sp) return;
  const k = S.dpr, fx = F.fx;
  ctx.setTransform(k * fx, 0, 0, k * fx, k * (F.AX - 66 * fx), k * (F.padT - F.yO * fx));
  ctx.globalCompositeOperation = 'lighter';                          // set before any style: the light layer maps additive light
  const hot = phHot();
  if (PX.flowOn) PX.parts.forEach(pt => {
    const pa = PX.paths[pt.pi]; if (!pa) return;
    const q = pathAt(pa.p, pt.d), sz = pa.kind === 'bar' ? 11 : 13, fade = Math.min(1, pt.d / 14, (pa.p.L - pt.d) / 14);
    ctx.globalAlpha = Math.max(0, pt.a * fade * (pa.kind === 'thread' ? 0.62 : 0.85) * (hot && !hot.has(pa.s.s) ? 0.28 : 1));
    ctx.drawImage(sp[pa.side], q[0] - sz / 2, q[1] - sz / 2, sz, sz);
  });
  if (PX.zc) {
    const q = (now - PX.zc.t0) / 1100;
    if (q > 1) PX.zc = null;
    else {
      const e = q < 0.5 ? 2 * q * q : 1 - Math.pow(-2 * q + 2, 2) / 2, hx = 66 + 624 * e, y = F.Gp.yT;
      if (!PX.zc.n && hx >= 590) { PX.zc.n = 1; phFlare(F.node.now); }
      if (!PX.zc.g && hx >= 688) { PX.zc.g = 1; phFlare(F.node.gate); }
      for (let i = 0; i < 18; i++) { const x = hx - i * 5; if (x < 66) break; ctx.globalAlpha = (1 - i / 18) * 0.9 * (hot ? 0.45 : 1); const s = 17 - i * 0.55; ctx.drawImage(sp.w, x - s / 2, y - s / 2, s, s); }
    }
  }
  PX.flashes = PX.flashes.filter(f => {
    const q = (now - f.t0) / f.dur; if (q > 1) return false; if (q < 0) return true;
    ctx.globalAlpha = f.a * (1 - q);
    if (f.rect) { ctx.fillStyle = `rgba(${f.rgb},1)`; ctx.fillRect(f.rect[0], f.rect[1], f.rect[2], f.rect[3]); return true; }
    const r = f.r * (0.6 + 0.8 * q), g = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, r);
    g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.3, `rgba(${f.rgb},.8)`); g.addColorStop(1, `rgba(${f.rgb},0)`);
    ctx.fillStyle = g; ctx.fillRect(f.x - r, f.y - r, 2 * r, 2 * r); return true;
  });
  const rv = PX.rev;
  if (rv) {
    const q = (now - rv.t0) / 500;
    if (q > 1) { if (q > 2) PX.rev = null; }
    else { const p = pathAt(rv.p, rv.p.L * q); ctx.globalAlpha = 1; ctx.drawImage(sp.w, p[0] - 12, p[1] - 12, 24, 24); ctx.drawImage(sp[rv.side], p[0] - 14, p[1] - 14, 28, 28); }
  }
  ctx.globalAlpha = 1;
};
/* a newly selected stock: a bright pulse runs its chain backwards (the desktop's reverse pulse): NOW → 09:15 in the
   flow, and its fibre from the rim back up to the slit */
PH.onSelect.push(h => {
  PX.rev = null; const F = PH.flow; phFxWake();
  if (!h || h.kind !== 'stock' || !F) return;
  const s = M.bySym[h.sym]; if (!s) return;
  const g0 = G; G = F.Gp;
  try {
    const y = G.laneY(s.lane), pts = threadPts(s, 0).concat([[590, y], [s.sel ? 690 : 592 + ladderLen(M, s), y]]);
    PX.rev = { sym: s.s, side: s.side > 0 ? 1 : -1, t0: performance.now(), p: polyPath(pts.slice().reverse()) };
  } finally { G = g0; }
  phFxWake();
});
/* a lens band's own layer: one particle per fibre (slit → rim, a small landing flash), the slit's flashes */
function phLensStep(P, side, dt, now) {
  const L = P.L, o = L.fx, sp = PX.sprites; if (!o || !sp || !o.cv.isConnected) return;
  const ctx = o.ctx, k = S.dpr, hot = phHot(), rgb = SC[side];
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, o.cv.width, o.cv.height); ctx.setTransform(k, 0, 0, k, 0, 0);
  ctx.globalCompositeOperation = 'lighter';
  if (PX.lensOn[side]) P.parts.forEach(pt => {
    const pa = P.paths[pt.pi]; if (!pa) return;
    pt.d += 44 * dt / 1000;
    if (pt.d >= pa.p.L) {
      pt.d -= pa.p.L;
      if (!hot || hot.has(pa.s.s)) { const e = pa.p.pts[pa.p.pts.length - 1]; P.fl.push({ x: e[0], y: e[1], r: 5, rgb: pa.s.event ? '255,176,32' : rgb, t0: now, dur: 240, a: 0.45 }); }
    }
    const q = pathAt(pa.p, pt.d), fade = Math.min(1, pt.d / 8, (pa.p.L - pt.d) / 8), sz = pa.s.pick ? 8.5 : 7;
    ctx.globalAlpha = Math.max(0, pt.a * fade * 0.85 * (hot && !hot.has(pa.s.s) ? 0.25 : 1));
    ctx.drawImage(pa.s.event ? sp.a : sp[side], q[0] - sz / 2, q[1] - sz / 2, sz, sz);
  });
  P.fl = P.fl.filter(f => {
    const q = (now - f.t0) / f.dur; if (q > 1) return false; if (q < 0) return true;
    ctx.globalAlpha = f.a * (1 - q);
    if (f.slit) {
      const g = ctx.createLinearGradient(L.sx0 - 8, 0, L.sx1 + 8, 0);
      g.addColorStop(0, `rgba(${rgb},0)`); g.addColorStop(0.5, 'rgba(255,255,255,.9)'); g.addColorStop(1, `rgba(${rgb},0)`);
      ctx.fillStyle = g; ctx.fillRect(L.sx0 - 8, L.slitY - 3, L.sx1 - L.sx0 + 16, 6); return true;
    }
    const r = f.r * (0.6 + 0.8 * q), g = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, r);
    g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.3, `rgba(${f.rgb},.8)`); g.addColorStop(1, `rgba(${f.rgb},0)`);
    ctx.fillStyle = g; ctx.fillRect(f.x - r, f.y - r, 2 * r, 2 * r); return true;
  });
  const rv = PX.rev;
  if (rv && rv.side === side) {
    const q = (now - rv.t0) / 420, pa = q <= 1 && P.paths.find(x => x.s.s === rv.sym);
    if (pa) { const p = pathAt(pa.p, pa.p.L * (1 - q)); ctx.globalAlpha = 1; ctx.drawImage(sp.w, p[0] - 7, p[1] - 7, 14, 14); ctx.drawImage(sp[side], p[0] - 9, p[1] - 9, 18, 18); }
  }
  ctx.globalAlpha = 1;
}
/* the order-book shimmer (the desktop's, on the phone's own tiles): only while LIVE, only the tiles in view */
function phShimmer(now) {
  if (!G) return false;
  const list = PH.tiles.filter(T => T.built && T.rd && T.mul && !T.s.event && T.el && T.el._fxv);
  if (!list.length) return false;
  const g0 = G.tiles; G.tiles = list;
  try { if (now - PX.shimAt > 100) { PX.shimAt = now; shimmerStep(now); } shimmerUpdate(now); } finally { G.tiles = g0; }
  return true;
}
/* a comet runs down the visible stretch of the spine every ~7 s; each node flares as it passes (the flow node sends a
   light along the zero split to the gate, a lens node lights its slit, a setups node sends packets into its cards) */
function phComet(now) {
  const C = PX.comet, sp = PH.spine; if (!C.el || !sp) return;
  if (!C.run) {
    if (now < C.next) return;
    C.next = now + 7000;
    if (PX.runs.size) { C.next = now + 1500; return; }              // never during an intro
    const br = PH.body.getBoundingClientRect(), top = phNavBottom() - br.top, bot = window.innerHeight - br.top;
    const y0 = Math.max(sp.top, top + 10), y1 = Math.min(sp.bottom, bot - 16);
    if (y1 - y0 < 140) return;
    C.run = { t0: now, y0, y1, dur: clamp((y1 - y0) * 2.4, 1300, 2600), hit: new Set() };
  }
  const R = C.run, f = clamp((now - R.t0) / R.dur, 0, 1), e = f < 0.5 ? 2 * f * f : 1 - Math.pow(-2 * f + 2, 2) / 2, y = R.y0 + (R.y1 - R.y0) * e;
  C.el.style.transform = `translate3d(0,${y.toFixed(1)}px,0)`;
  C.el.style.opacity = Math.min(1, f * 10, (1 - f) * 10).toFixed(3);
  sp.nodes.forEach(n => {
    if (R.hit.has(n.key) || n.y < R.y0 - 2 || y < n.y) return;
    R.hit.add(n.key); phFlare(n.el); phCometAt(n.key, now);
  });
  if (f >= 1) { C.run = null; C.el.style.opacity = '0'; }
}
function phCometAt(key, now) {
  const F = PH.flow;
  if (key === 'flow' && F && PX.flowOn && F.el._fxv) PX.zc = { t0: now };
  if (key.startsWith('lens:')) { const side = key.endsWith('bull') ? 1 : -1, P = PX.lens[side]; if (P && PX.lensOn[side]) P.fl.push({ slit: true, t0: now, dur: 420, a: 0.8 }); }
  if (key.endsWith(':setups')) { const side = key.startsWith('bull') ? 1 : -1; PH.bays.filter(b => b.side === side && !b.el.classList.contains('phpre')).forEach((b, i) => phPacket(b, i * 90)); }
}
/* a faint band sweeps down the screen every ~12 s; each setup's reticle bounces as it passes and a packet goes into
   its card (never while the sheet is open, never during an intro) */
function phSweep(now) {
  const W = PX.sweep; if (!W.el) return;
  if (!W.run) {
    if (now < W.next) return;
    W.next = now + 12000;
    if (PX.runs.size || PH.sh.open) { W.next = now + 3000; return; }
    W.run = { t0: now, top: phNavBottom(), bot: window.innerHeight, dur: 2400, hit: new Set() };
  }
  const R = W.run, f = clamp((now - R.t0) / R.dur, 0, 1), e = -(Math.cos(Math.PI * f) - 1) / 2, y = R.top + (R.bot - R.top) * e;
  W.el.style.transform = `translate3d(0,${y.toFixed(1)}px,0)`;
  W.el.style.opacity = (PH.sh.open ? 0 : Math.min(1, f * 6, (1 - f) * 6)).toFixed(3);
  PH.bays.forEach(b => {
    if (!b.ret || R.hit.has(b.s.s) || b.el.classList.contains('phpre')) return;
    const r = b.ret.getBoundingClientRect(); if (r.bottom < R.top || r.top > R.bot) return;
    if (y < r.top + r.height / 2) return;
    R.hit.add(b.s.s);
    if (b.ret.animate) b.ret.animate([{ transform: 'scale(1)' }, { transform: 'scale(.88)', offset: 0.4 }, { transform: 'scale(1)' }], { duration: 380, easing: 'ease-out' });
    phPacket(b, 0);
  });
  if (f >= 1) { W.run = null; W.el.style.opacity = '0'; }
}

/* ================= locked preview: names and numbers blurred (owner request 2026-10-10) =================
   A visitor without a plan gets the terminal members get, on the sample market (internal/market/sample.go), with
   every stock name, sector name and number blurred: the build show, the hovers, the pins, the scrolling and the
   popups run exactly as they do for members, only nothing on the page can be read. Nothing real is there to read
   either: the sample market is made up (its charts are one textbook session per side), so a blur taken off in
   DevTools shows only made-up names and numbers. A popup's chart says Access Locked in its middle, with the way to
   unlock on a small line under it. The server turns this on for the sample frame only (sample.go swaps the feed loader's OB:LOCK slot).

   Names are blurred by class (OBL_NAMES, tools/terminal_locked.css). Numbers are blurred wherever they are: every
   number in the page's text is wrapped in <ob-n> as it lands (a MutationObserver, so a rebuild or a counter can
   never show one), and every number drawn on a canvas is drawn blurred. A level's own name stays readable (the S1
   of "S1 824.80"), and so does every word. Injected by tools/patch_terminal.py inside the main script. */
const OB_LOCK = !!window.OB_LOCKED;
// what is blurred whole (and never searched for numbers): names, the inspector's and the sheet's values
const OBL_NAMES = '.tkr,.tk,.mg,.nm,.nmn,.nms,.ptag b,.chip .cap,.evtxt b,.aid .sub,.phsecb,#inspector .h .t,#inspector .h .n,' +
  '#sheet .phh .t,#inspector .row>span:not(.k),#sheet .row>span:not(.k),#sheet .qv';
const OBL_SKIP = 'ob-n,.obl-note,script,style,' + OBL_NAMES;
// a number: an optional sign, rupee or # and digits with their separators; a letter right before the digits makes a
// level's name (S1, R2), not a number, unless it is a percentile (p98.3, P99.8)
const OBL_NUM = /([A-Za-z]?)([+\-−]?[₹#]?\d[\d,.:]*%?)/g;

function oblWrap(t) {
  const s = t.nodeValue, p = t.parentNode;
  if (!s || !/\d/.test(s) || !p || p.nodeType !== 1 || p.closest(OBL_SKIP)) return;
  const at = [];
  let m;
  OBL_NUM.lastIndex = 0;
  while ((m = OBL_NUM.exec(s))) {
    if (m[1] && !(/[pP]/.test(m[1]) && m[2].indexOf('.') > 0)) continue;
    at.push([m.index, OBL_NUM.lastIndex]);
  }
  if (!at.length) return;
  // a node that is one number is moved into the wrapper whole, so a counter that rewrites it stays blurred
  if (at.length === 1 && !s.slice(0, at[0][0]).trim() && !s.slice(at[0][1]).trim()) { const w = document.createElement('ob-n'); p.insertBefore(w, t); w.appendChild(t); return; }
  for (let i = at.length - 1; i >= 0; i--) {
    const [a, b] = at[i];
    const num = t.splitText(a);
    num.splitText(b - a);
    const w = document.createElement('ob-n'); p.insertBefore(w, num); w.appendChild(num);
  }
}
function oblScan(n) {
  if (n.nodeType === 3) { oblWrap(n); return; }
  if (n.nodeType !== 1 || n.closest('ob-n,.obl-note,script,style')) return;
  const w = document.createTreeWalker(n, NodeFilter.SHOW_TEXT), list = [];
  while (w.nextNode()) list.push(w.currentNode);
  list.forEach(oblWrap);
}
/* the price a day the Unlock line quotes: the page around the frame carries it (body[data-locked]) */
function oblPerDay() { try { return parent.document.body.dataset.locked || ''; } catch (e) { return ''; } }
/* a popup's lock (the inspector, the phone sheet): Access Locked in the middle of its chart (owner request
   2026-10-17), the Unlock link on a small line under it. A popup without a chart keeps both on the line. */
function obLockNote(parent) {
  if (!OB_LOCK) return;
  const per = oblPerDay();
  const n = el('div', 'obl-note', parent);
  n.innerHTML = '<a href="/checkout" target="_top">' + (per ? 'Unlock for ' + per + ' a day' : 'Unlock full access') + '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg></a>';
  const lock = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg><span>Access Locked</span>';
  const box = parent.querySelector('.ichart');
  if (!box) { n.insertAdjacentHTML('afterbegin', lock); return; }
  // the chart draws only into an empty box (obInspectorChart), so the label goes in once the chart is there
  const put = () => el('div', 'obl-lock', box, lock);
  if (box.firstChild) put();
  else new MutationObserver((ms, o) => { if (box.firstChild) { o.disconnect(); put(); } }).observe(box, { childList: true });
}
if (OB_LOCK) {
  document.documentElement.classList.add('obl');
  // numbers in the page's text: wrapped now and whenever text arrives or changes
  oblScan(document.body);
  new MutationObserver(ms => {
    for (const r of ms) {
      if (r.type === 'characterData') oblWrap(r.target);
      else r.addedNodes.forEach(oblScan);
    }
  }).observe(document.body, { childList: true, subtree: true, characterData: true });
  // numbers on the canvases (axes, the tile price chip, the VWAP tag): drawn blurred, words as they are
  const C2 = CanvasRenderingContext2D.prototype, fill = C2.fillText;
  C2.fillText = function (txt, x, y, mw) {
    if (!/\d/.test(String(txt))) return fill.apply(this, arguments);
    const fs = parseFloat((/(\d+(?:\.\d+)?)px/.exec(this.font) || [0, '10'])[1]), k = Math.abs(this.getTransform().a) || 1;
    const sd = Math.max(3, 0.35 * fs);   // the CSS blur's spread (tools/terminal_locked.css), in px
    this.save();
    if (filterOk()) {
      this.filter = `blur(${(sd * k).toFixed(2)}px)`;   // a canvas filter's blur is in bitmap pixels
      for (let i = 0; i < 3; i++) fill.call(this, txt, x, y, mw);
    } else {
      // no canvas filters: the glyphs go far off the canvas and their shadow lands where they were
      this.shadowColor = typeof this.fillStyle === 'string' ? this.fillStyle : 'rgba(150,160,180,.8)';
      this.shadowBlur = 2 * sd * k; this.shadowOffsetX = 5000 * k; this.shadowOffsetY = 0;
      for (let i = 0; i < 3; i++) fill.call(this, txt, x - 5000, y, mw);
    }
    this.restore();
  };
}

/* ================= desktop stock search (owner request 2026-10-11) =================
   A member wrote in: the phone page lets them search for a stock, the computer page had no search. Now it does: a
   field just above the terminal's top-left corner, lined up with the market picture, in a row the stage keeps clear
   for it (computeScale holds OB_FIND_BAND above the stage), so it covers nothing on the page. Opening it lists every
   stock strongest first, as the phone's list does; typing narrows it (ticker, then company name, then sector). The
   arrow keys or the pointer light each stock's path through the funnel as they move, as hovering it does, and so
   does the best match once typing pauses; Enter or a click pins the stock and opens its usual popup, as a click on
   its tile does. The pin survives the minute update, and so does a pin made with a click on the page itself (a tile,
   a setup card, a lane of the flow, a dot of the market picture, a sector), its popup where it stood. "/", Ctrl K
   (⌘K) and Ctrl F open it from anywhere in the frame (the page around the frame passes them on); on the phone layout
   they open the phone's stock list.
   Rows use the phone page's helpers (phStatus, phNameOnly, phEsc, PH_TRI): tools/patch_terminal.py injects this
   after the phone code. Styles: tools/terminal_find.css; light colours: tools/terminal_light.html. */
const OB_FIND_BAND = 38;                   // the row above the stage that holds the field (computeScale keeps it clear)
const FIND = { root: null, inp: null, box: null, open: false, q: '', items: [], at: -1, pv: null, prev: null, wait: 0, pt: 0 };
const OB_MAC = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || '');

function obFindMount() {
  if (FIND.root || OB_PEEK) return;
  const r = FIND.root = el('div', '', document.body); r.id = 'obFind';
  r.innerHTML = '<div class="obf-f"><svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="8.6" cy="8.6" r="5.6"/><path d="M12.8 12.8L17 17"/></svg>' +
    '<input type="search" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="obFindList" aria-label="Search stocks" autocomplete="off" autocapitalize="characters" spellcheck="false">' +
    `<kbd aria-hidden="true">${OB_MAC ? '⌘K' : 'Ctrl K'}</kbd></div><div class="obf-l" id="obFindList" role="listbox" aria-label="Stocks" hidden></div>`;
  const inp = FIND.inp = r.querySelector('input'), box = FIND.box = r.querySelector('.obf-l');
  // a click into the field selects its text, so typing replaces the last search (the click's own mouseup would undo it)
  let fresh = false;
  inp.addEventListener('pointerdown', () => { fresh = document.activeElement !== inp; });
  inp.addEventListener('mouseup', e => { if (fresh) { fresh = false; e.preventDefault(); } });
  inp.addEventListener('focus', () => { obFindShow(); inp.select(); });
  inp.addEventListener('input', () => { FIND.q = inp.value; obFindRender(); box.scrollTop = 0; });
  inp.addEventListener('keydown', e => {
    e.stopPropagation();                   // the page's own keys stay out of the field (R replays the build, Esc unpins)
    const k = e.key, n = FIND.items.length;
    if ((e.metaKey || e.ctrlKey) && /^[kf]$/i.test(k)) { e.preventDefault(); inp.select(); return; }
    if (k === 'ArrowDown' || k === 'ArrowUp' || k === 'PageDown' || k === 'PageUp') {
      e.preventDefault(); if (!FIND.open) obFindShow(); if (!n) return;
      const d = k === 'ArrowDown' ? 1 : k === 'ArrowUp' ? -1 : k === 'PageDown' ? 8 : -8;
      obFindMove(FIND.at < 0 ? (d > 0 ? 0 : n - 1) : clamp(FIND.at + d, 0, n - 1), true);
    } else if (k === 'Enter') { e.preventDefault(); if (FIND.at >= 0) obFindPick(FIND.at); }
    else if (k === 'Escape') { e.preventDefault(); obFindClose(); inp.blur(); }
    else if (k === 'Tab') obFindClose();
  });
  // the list: the mouse chooses (and lights) a row, a click or tap opens it; pressing a row keeps the keyboard in the field
  box.addEventListener('pointerdown', e => { if (e.target.closest('.obf-r')) e.preventDefault(); });
  box.addEventListener('pointermove', e => { const row = e.pointerType === 'mouse' && e.target.closest('.obf-r'); if (row && +row.dataset.i !== FIND.at) obFindMove(+row.dataset.i, false); });
  box.addEventListener('click', e => { const row = e.target.closest('.obf-r'); if (row) obFindPick(+row.dataset.i); });
  // it closes like every floating layer: a press outside it, a resize, the frame losing focus. A tablet's on-screen
  // keyboard only changes the height: the list stays open (the re-render keeps it)
  let lw = window.innerWidth;
  document.addEventListener('pointerdown', e => { if (FIND.open && !r.contains(e.target)) obFindClose(); }, true);
  window.addEventListener('resize', () => { if (window.innerWidth !== lw) { lw = window.innerWidth; obFindClose(); } });
  window.addEventListener('blur', () => { if (FIND.open) { obFindClose(); inp.blur(); } });
}
// where it sits: above the stage's top-left corner, its left edge on the market picture's
function obFindPlace() {
  const r = FIND.root; if (!r) return;
  if (S.stacked) { obFindClose(); return; }   // the phone layout has its own search (body.stacked hides this one)
  const top = Math.round(S.top - OB_FIND_BAND + 4);
  css(r, { left: Math.round(S.left + 24 * S.s), top });
  FIND.box.style.maxHeight = Math.max(160, Math.min(388, window.innerHeight - top - 52)) + 'px';
  FIND.inp.placeholder = OB_LOCK ? 'Search stocks' : `Search ${M.lanes.length} stocks`;   // the locked preview shows no figures
  if (!r.classList.contains('in')) { void r.offsetWidth; r.classList.add('in'); }
}
/* the matches, best first: the ticker itself, a ticker starting with it, a word of the company name starting with
   it, a ticker containing it, the sector, then a name containing it; each group strongest first (the page's lane
   order, as the phone's list). Matches inside a word need 3 letters ("SB" is SBIN, not AXISBANK), a sector 2 ("IT") */
function obFindItems(q) {
  q = q.trim().toUpperCase().replace(/\s+/g, ' ');
  if (!q) return M.lanes.slice();
  const key = q.replace(/[^A-Z0-9]/g, ''), mid = key.length >= 3, out = [];
  M.lanes.forEach((s, i) => {
    const tk = s.s.toUpperCase().replace(/[^A-Z0-9]/g, ''), nm = ' ' + s.n.toUpperCase(), sec = ' ' + (s.sec || '').toUpperCase();
    const r = key && tk === key ? 0 : key && tk.startsWith(key) ? 1 : nm.includes(' ' + q) ? 2 : mid && tk.includes(key) ? 3
      : q.length >= 2 && sec.includes(' ' + q) ? 4 : mid && nm.includes(q) ? 5 : -1;
    if (r >= 0) out.push([r, i, s]);
  });
  out.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  return out.map(o => o[2]);
}
function obFindRows() {
  if (!FIND.items.length) return '<div class="obf-none">No stocks match</div>';
  let h = '';
  FIND.items.forEach((s, i) => {
    const st = phStatus(s), nm = phNameOnly(s), on = i === FIND.at;
    h += `<div class="obf-r ${s.event ? 'ev' : s.side > 0 ? 'up' : 'dn'}${on ? ' on' : ''}" id="obf${i}" role="option" aria-selected="${on}" data-i="${i}">` +
      `<span class="tk">${phEsc(s.s)}</span><span class="nm">${nm ? phEsc(nm) + ' · ' : ''}<em>${phEsc(s.sec || '')}</em></span>` +
      `<span class="pc ${s.event ? 'ev' : s.c > 0 ? 'up' : s.c < 0 ? 'dn' : ''}">${pctStr(s.c)}</span>` +
      `<span class="st ${st.c}">${st.pk ? PH_TRI[s.side] : ''}${st.t}</span></div>`;
  });
  return h;
}
// the rows for the field's text: typing marks the best match (Enter opens it) and lights it once typing pauses; an
// empty field marks nothing and puts back what was lit before
function obFindRender() {
  FIND.items = obFindItems(FIND.q);
  FIND.at = FIND.q.trim() && FIND.items.length ? 0 : -1;
  FIND.box.innerHTML = obFindRows();
  obFindAria();
  clearTimeout(FIND.pt);
  if (FIND.at < 0) obFindUnpreview(); else FIND.pt = setTimeout(() => obFindPreview(FIND.at), 260);
}
function obFindAria() { const r = FIND.at >= 0 && FIND.box.children[FIND.at]; if (r) FIND.inp.setAttribute('aria-activedescendant', r.id); else FIND.inp.removeAttribute('aria-activedescendant'); }
function obFindMove(i, scroll) {
  const rows = FIND.box.children, was = FIND.at >= 0 && rows[FIND.at];
  if (was) { was.classList.remove('on'); was.setAttribute('aria-selected', 'false'); }
  FIND.at = i;
  const r = rows[i]; if (!r || !r.classList.contains('obf-r')) return;
  r.classList.add('on'); r.setAttribute('aria-selected', 'true'); obFindAria();
  if (scroll) r.scrollIntoView({ block: 'nearest' });
  obFindPreview(i);
}
function obFindShow() {
  if (FIND.open || S.stacked || !M) return;
  FIND.open = true; FIND.root.classList.add('open'); FIND.inp.setAttribute('aria-expanded', 'true');
  FIND.q = FIND.inp.value; obFindRender(); FIND.box.hidden = false; FIND.box.scrollTop = 0;
}
function obFindClose() {
  if (!FIND.open) return;
  FIND.open = false; FIND.root.classList.remove('open'); FIND.box.hidden = true;
  FIND.inp.setAttribute('aria-expanded', 'false'); FIND.inp.removeAttribute('aria-activedescendant');
  obFindUnpreview();
}
// opened by a key or by the page around the frame; the phone layout opens its own stock list with the field ready
function obFindOpen() {
  if(window.OrderbookNative?.active)return;
  if (OB_PEEK || !M) return;
  if (S.stacked) {
    if (typeof phOpenList !== 'function' || !PH.root) return;
    phOpenList('all', 0);
    const i = document.querySelector('#sheet .phsearch input'); if (i) i.focus({ preventScroll: true });
    return;
  }
  if (FIND.inp) FIND.inp.focus();
}
/* the lit stock while choosing: lit as a hover lights it (no popup), held as a pin so the page's own hover can't
   take it; what was pinned before comes back when the list closes without a pick, its popup where it stood */
function obFindPreview(i) {
  clearTimeout(FIND.pt);
  const s = FIND.open && i >= 0 ? FIND.items[i] : null;
  if (!s || FX.show || !G) { obFindUnpreview(); return; }   // the build show plays untouched
  if (FIND.pv && FIND.pv.sym === s.s) return;
  if (!FIND.pv) FIND.prev = obFindCopy(FX.pinned);
  const h = FIND.pv = { kind: 'stock', sym: s.s, find: 2 };
  FX.pinned = h; applyBrush(h);
}
function obFindUnpreview() {
  clearTimeout(FIND.pt);
  if (!FIND.pv) return;
  const p = FIND.prev; FIND.pv = null; FIND.prev = null;
  if (FX.show) return;                     // a replay of the build cleared the page itself
  obFindApply(p);
}
// a pin put (back) on the page: a stock gets its popup where it stood, else where a click on it would open it. A
// stock or sector the new minute no longer has is let go
function obFindApply(h) {
  const s = h && h.kind === 'stock' ? M.bySym[h.sym] : null;
  if (h && (h.kind === 'stock' ? !s : h.kind === 'sector' && !M.stocks.some(x => x.sec === h.sec))) h = null;
  FX.pinned = h || null; applyBrush(h || null, s ? obFindAt(s, h.at) : undefined);
}
/* the point a click on the stock would come from: where its popup stood (beside its setup card, or the same point of
   the flow, now on the stock's lane, or of the market picture), else its tile's centre, else its lane at NOW */
function obFindAt(s, at) {
  const st = $('#stage'), r = st.getBoundingClientRect(), k = r.width / 1920, T = G.tileBy[s.s], K = G.ticketBy[s.s];
  const pt = (x, y, target) => ({ clientX: r.left + x * k, clientY: r.top + y * k, target });
  if (at && at.how === 'k' && K && K.el && !K.event) return pt(K.x + K.w / 2, K.cy, K.el);
  if (at && at.how === 'p') return pt(at.x, at.dy != null ? G.laneY(s.lane) + at.dy : at.y, st);
  if (T && T.el) return pt(T.x + T.w / 2, T.cy, T.el);
  return pt(G.nowX, G.laneY(s.lane), st);
}
function obFindPick(i) {
  const s = FIND.items[i]; if (!s) return;
  FIND.pv = null; FIND.prev = null;        // the pick replaces whatever was lit
  obFindClose(); FIND.inp.blur();
  obFindPin(s.s, true);
}
function obFindPin(sym, pulse) {
  clearTimeout(FIND.wait);
  if (FX.show) { FIND.wait = setTimeout(() => obFindPin(sym, pulse), 150); return; }   // the build show plays untouched: the pick waits for its end
  if (!M || !G || !M.bySym[sym]) return;
  const h = { kind: 'stock', sym, find: 1 };
  if (pulse) h.rev = performance.now();    // a light runs the stock's path back to the market picture
  FX.hover = null; obFindApply(h);
}
/* a re-render (the minute update, a resize) rebuilds the page and drops what was lit. The pins come back: the
   search's own, and a stock or sector pinned with a click on the page, its popup where it stood. An open list keeps
   its text, its place and its lit stock with the new minute's figures. */
/* a pin in a fresh object (a lit path caches the layout it was drawn on). A stock whose popup is open notes where it
   stands, as placeInspector placed it: beside its setup card ('k'), around its tile ('t') or at a point of the stage
   ('p'; on a lane of the flow, its offset in the lane, so it rides along when the stock changes lanes). The lane is
   read on the layout the popup was placed on (the page may since have been the phone's, which has its own G) */
function obFindCopy(p) {
  if (!p) return null;
  const i = $('#inspector'), c = { kind: p.kind, sym: p.sym, sec: p.sec, find: p.find, t0: p.t0, at: p.at };
  if (p.kind === 'stock' && i && i.classList.contains('on') && i._sym === p.sym && i._at && i._atG) {
    const [x, y] = i._at, g = i._atG, lane = !i._fixed && x >= 66 && x <= 696 && y >= g.T0 && y < g.T1;
    c.at = { how: i._fixed ? i._fixed[0] : 'p', x, y, dy: lane ? y - g.T0 - (Math.floor((y - g.T0) / g.P) + 0.5) * g.P : null };
  }
  return c;
}
function obFindKeep() {
  const p = FX.pinned;
  return {
    pin: p && p.find === 1 ? p.sym : '', pv: FIND.pv ? FIND.pv.sym : '', prev: obFindCopy(FIND.prev),
    held: p && !p.find && (p.kind === 'stock' || p.kind === 'sector') ? obFindCopy(p) : null,   // pinned with a click
  };
}
function obFindRestore(k) {
  if (OB_PEEK) return;
  obFindMount(); obFindPlace();
  if (!k || S.stacked) return;
  FIND.pv = null; FIND.prev = null;
  if (FIND.open) {
    const sym = FIND.items[FIND.at] ? FIND.items[FIND.at].s : '', top = FIND.box.scrollTop;
    FIND.items = obFindItems(FIND.q); FIND.at = sym ? FIND.items.findIndex(s => s.s === sym) : -1;
    FIND.box.innerHTML = obFindRows(); FIND.box.scrollTop = top; obFindAria();
  }
  if (k.pv && FIND.open && FIND.at >= 0) { FX.pinned = k.prev; obFindPreview(FIND.at); }
  else if (k.pv && k.prev) obFindApply(k.prev);
  else if (k.pin) obFindPin(k.pin, false);
  else if (k.held && !FX.show) obFindApply(k.held);   // the build show plays untouched
}
if (!OB_PEEK) {
  window.addEventListener('keydown', e => {
    if (!M || e.defaultPrevented || e.isComposing) return;
    if (FIND.open && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); obFindClose(); FIND.inp.blur(); return; }
    const t = e.target; if (t && t.closest && t.closest('input,textarea,select,[contenteditable]')) return;
    const k = (e.key || '').toLowerCase(), mod = (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey;
    if ((mod && (k === 'k' || k === 'f')) || (k === '/' && !e.metaKey && !e.ctrlKey && !e.altKey)) { e.preventDefault(); e.stopPropagation(); obFindOpen(); }
  }, true);
  window.addEventListener('message', e => { if (e.origin === location.origin && e.data && e.data.t === 'ob-find') obFindOpen(); });
}

/* ================= main ================= */
let M = null, G = null;
const TX_REAL = 11.6, TX_MAX = 1.39;
const FOOT_TXT = '';
function computeScale(){
  const band=document.documentElement.classList.contains('terminal-focus-active')?54:OB_FIND_BAND,W=window.innerWidth,H=Math.max(1,window.innerHeight-band);
  S.stacked=W<1050;S.crest2=false;S.dpr=Math.min(2,window.devicePixelRatio||1);S.reduced=window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if(!S.stacked){S.s=W/1920;S.Hd=H/S.s;S.tx=clamp(TX_REAL/(12*S.s),1,TX_MAX);S.k=S.s*S.dpr;S.tier3=true;S.crest2=S.tx>=1.15;S.left=0;S.top=band;}
}
let stageBuildGeneration=0,stageBuilding=false;
const yieldPaint=()=>new Promise(resolve=>requestAnimationFrame(()=>setTimeout(resolve,0)));
async function buildTilesProgressive(model,geometry,root,current=()=>M===model&&G===geometry,run=fn=>fn()){let start=performance.now();const pause=async()=>{if(performance.now()-start>6){await new Promise(resolve=>setTimeout(resolve,0));start=performance.now();}};
 root.innerHTML='';for(const tile of geometry.tiles){if(!current())return;run(()=>buildTile(model,tile,root,'stage',true));await pause();}
 const columns={};for(const tile of geometry.tiles)if(tile.tkFit)(columns[tile.key]??=[]).push(tile);
 for(const list of Object.values(columns)){const size=Math.min(...list.map(tile=>tile.tkFit.fs));for(const tile of list){tile.tkFit=tickerFit(tile.s.s,size,tile.sp.tkAvail,tile.sp.floor);applyTicker(tile.tkEl,tile.tkFit);}}
 for(const tile of geometry.tiles){if(!current())return;if(tile.plate)run(()=>readTilePlate(tile));await pause();}
 for(const tile of geometry.tiles){if(!current())return;if(tile.plate)run(()=>finishTile(tile));await pause();}
}
async function buildTicketsProgressive(model,geometry,root,current=()=>M===model&&G===geometry,run=fn=>fn()){
 root.innerHTML='';for(const ticket of geometry.tickets){if(!current())return;run(()=>{if(ticket.event)buildAnomaly(model,ticket,root,'stage');else buildTicket(model,ticket,root,'stage');});await new Promise(resolve=>setTimeout(resolve,0));}
 for(const ticket of geometry.tickets){if(!current())return;run(()=>ticket.event?fitAnom(ticket.el):fitTicket(ticket));await new Promise(resolve=>setTimeout(resolve,0));}
}
function stagePhases(progressive=false){
 const st=$('#stage'),keep=obFindKeep();FX.hover=null;FX.pinned=null;PH.deferred?.cancel();PH.deferred=null;PH.gen++;
 st.classList.remove('brush');$('#inspector')?.classList.remove('on');
 G=layout(S.Hd,M);G.paletteName=document.documentElement.dataset.theme;css(st,{width:1920,height:S.Hd,left:S.left,top:S.top});st.style.transform='scale('+S.s+')';
 st.classList.toggle('t3off',!S.tier3);st.style.setProperty('--tx',S.tx);st.style.setProperty('--txc',S.crest2?Math.min(S.tx,1.3):Math.min(S.tx,1.08));st.classList.toggle('crest2',!!S.crest2);document.documentElement.style.setProperty('--tx',S.tx);
 return [
  ()=>buildCrest(M,G,$('#crest')),
  progressive?async()=>{const model=M,geometry=G;const pw=$('#plumeWrap');pw.innerHTML='';pw._lens=null;drawAxis(model,geometry,pw);await drawPlumeProgressive(model,geometry,pw,()=>M===model&&G===geometry);if(M!==model||G!==geometry)return;drawWalls(M,G,pw);buildChips(M,G,$('#chips'));const lw=$('#ladderWrap');lw.innerHTML='';lw._lens=null;drawLadder(M,G,lw);drawLens(M,G,lw,null);drawSpine(M,G,lw);buildNodes(M,G,$('#nodes'));performance.mark('orderbook-flow-ready');parent.postMessage({type:'orderbook-terminal-flow-ready'},location.origin);}:()=>{const pw=$('#plumeWrap');pw.innerHTML='';pw._lens=null;drawAxis(M,G,pw);drawPlume(M,G,pw);drawWalls(M,G,pw);buildChips(M,G,$('#chips'));const lw=$('#ladderWrap');lw.innerHTML='';lw._lens=null;drawLadder(M,G,lw);drawLens(M,G,lw,null);drawSpine(M,G,lw);buildNodes(M,G,$('#nodes'));performance.mark('orderbook-flow-ready');parent.postMessage({type:'orderbook-terminal-flow-ready'},location.origin);},
  progressive?()=>buildTilesProgressive(M,G,$('#tiles')):()=>buildTiles(M,G,$('#tiles')),
  progressive?async()=>{const model=M,geometry=G;buildBridges(model,geometry,$('#bridges'));await buildTicketsProgressive(model,geometry,$('#tickets'));}:()=>{buildBridges(M,G,$('#bridges'));buildTickets(M,G,$('#tickets'));},
  ()=>{css($('#footer'),{top:S.Hd-21});$('#footer').textContent=FOOT_TXT;afterRender();obFindRestore(keep);parent.postMessage({type:'orderbook-terminal-painted'},location.origin);performance.mark('orderbook-cards-ready');},
 ];
}
function renderStage(){stageBuildGeneration++;stageBuilding=false;$('#stage').classList.remove('progressive-build');for(const phase of stagePhases())phase();}
async function renderStageProgressive(){
 const generation=++stageBuildGeneration;stageBuilding=true;const phases=stagePhases(true),st=$('#stage');st.classList.add('progressive-build');
 try{for(let i=0;i<phases.length;i++){if(generation!==stageBuildGeneration)return;await phases[i]();st.dataset.renderPhase=String(i);if(i<phases.length-1)await yieldPaint();}if(generation===stageBuildGeneration)finalState();}
 finally{if(generation===stageBuildGeneration){stageBuilding=false;st.classList.remove('progressive-build');}}
}
// Palette changes preserve geometry and fitted text. Rebuilding every card ran
// hundreds of layout measurements even though no dimensions had changed.
function repaintStageTheme(){
  const theme=document.documentElement.dataset.theme,pw=$('#plumeWrap'),lw=$('#ladderWrap');
  const layers=G.paletteLayers??=new Map();
  if(G.paletteName)layers.set(G.paletteName,{plume:[...pw.childNodes],ladder:[...lw.childNodes],lens:lw._lens});
  const cached=layers.get(theme);buildCrest(M,G,$('#crest'));
  if(cached){pw.replaceChildren(...cached.plume);lw.replaceChildren(...cached.ladder);lw._lens=cached.lens;drawLens(M,G,lw,null);}
  else{pw.replaceChildren();pw._lens=null;drawAxis(M,G,pw);drawPlume(M,G,pw);drawWalls(M,G,pw);lw.replaceChildren();lw._lens=null;drawLadder(M,G,lw);drawLens(M,G,lw,null);drawSpine(M,G,lw);}
  G.paletteName=theme;
  for(const tile of G.tiles)if(tile.ctx)drawTileCanvas(tile,1e9);
  for(const canvas of $('#tickets').querySelectorAll('canvas'))canvas._themeDraw?.();
  FX.sprites={1:glowSprite(SC[1],5),'-1':glowSprite(SC[-1],5),w:glowSprite('232,241,255',6),a:glowSprite('255,176,32',5)};obPulseDraw(1);
  const brush=FX.pinned||FX.hover;if(brush)applyBrush(brush);
}
function nativeView(){if(!window.OrderbookNative?.active){window.OrderbookNative?.dispose();return false;}PH.deferred?.cancel();PH.deferred=null;PH.gen++;stageBuildGeneration++;stageBuilding=false;FX.running=false;FX.show=false;S.stacked=false;if(PULSE)PULSE.off=true;M=null;window.OrderbookNative.render(OBF_FEED.raw,OBF_FEED.data.meta);return true;}
function boot() {
  if (OB_PEEK) { obPeekBoot(); return; }
  try {
    M = buildModel(OBF_FEED.data);
  } catch (e) { console.warn('model failed', e); return; }
  computeScale();
  document.body.classList.toggle('stacked', S.stacked); document.documentElement.classList.toggle('stacked', S.stacked);
  let started = false;
  const go = () => {
    if (started) return;
    if (!window.innerWidth || !window.innerHeight) return;   // no size yet: the resize handler starts it
    started = true; computeScale(); document.body.classList.toggle('stacked', S.stacked); document.documentElement.classList.toggle('stacked', S.stacked);
    try {
      if(nativeView())return;
      if (S.stacked) { if (typeof renderStack === 'function') renderStack(); }
      else renderStageProgressive().catch(e=>{stageBuilding=false;console.warn('render failed',e);rerender();});
    } catch (e) { console.warn('render failed', e); }
  };
  requestAnimationFrame(go);
  if(document.fonts&&document.fonts.status!=='loaded')document.fonts.ready.then(lateFonts);
  window.addEventListener('orderbook-theme-change', () => {if(window.OrderbookNative?.active)return; ATOMIC_THEME=true;try{if(started&&!S.stacked&&G&&!FX.show&&!stageBuilding)repaintStageTheme();else if(started)rerender(true);else go();}finally{ATOMIC_THEME=false;} });
  let to = null; window.addEventListener('resize', () => { clearTimeout(to); to = setTimeout(() => { if (started) rerender(true); else go(); }, 120); });
}
let LATE_FONTS = false;
function lateFonts() {
  if (LATE_FONTS) return; LATE_FONTS = true;
  const doIt = () => { if (FX.show||stageBuilding) { setTimeout(doIt, 300); return; } rerender(); };
  doIt();
}
window.addEventListener('orderbook-layout-change',()=>rerender(true));
function rerender(resize) {
  refreshGeneration++;
  if(!OBF_FEED.data)return;
  if(nativeView())return;
  if(!M)M=buildModel(OBF_FEED.data);
  if (!window.innerWidth || !window.innerHeight) return;   // hidden / unsized frame: the next resize renders
  const was = S.stacked; computeScale();
  if (resize && was && S.stacked && typeof phKeep === 'function' && phKeep()) return;   // phone: same width and theme, nothing to rebuild
  document.body.classList.toggle('stacked', S.stacked); document.documentElement.classList.toggle('stacked', S.stacked);
  try {
    if (S.stacked) { if (typeof renderStack === 'function') renderStack(); }
    else { renderStage(); if (typeof settleShow === 'function') settleShow(); }
  } catch (e) { console.warn('rerender failed', e); }
  if(M?.D!==OBF_FEED.data)setTimeout(()=>OBF_FEED.onUpdate(OBF_FEED.data),0);
}
// Refresh preparation never exposes a partially built model to the animation loop.
let refreshGeneration=0;
const refreshYield=()=>globalThis.scheduler?.yield?globalThis.scheduler.yield():new Promise(resolve=>setTimeout(resolve,0));
async function refreshTerminal(d){
 const generation=++refreshGeneration,scale=S.k,height=S.Hd,theme=document.documentElement.dataset.theme;
 const current=()=>generation===refreshGeneration&&OBF_FEED.data===d&&scale===S.k&&height===S.Hd&&theme===document.documentElement.dataset.theme&&!window.OrderbookNative?.active;
 const model=await buildModelCooperatively(d,current);if(!model||!current()){if(generation===refreshGeneration&&OBF_FEED.data===d&&!window.OrderbookNative?.active)setTimeout(()=>OBF_FEED.onUpdate(d),0);return;}
 if(S.stacked||OB_PEEK){M=model;C5N=Math.max(1,Math.ceil(((M.D.meta.closeMinute??930)-obOpenMin())/5));if(OB_PEEK){if(PEEK)obPeek(PEEK);}else renderStack();return;}
 const geometry=layout(S.Hd,model);geometry.paletteName=theme;
 const run=fn=>{const oldM=M,oldG=G;M=model;G=geometry;try{return fn();}finally{M=oldM;G=oldG;}};
 let nextPulse;
 const roots={};for(const id of ['plumeWrap','ladderWrap','chips','nodes','bridges','tiles','tickets','crest']){roots[id]=document.createElement('div');if(id==='tiles'||id==='tickets'||id==='crest'){Object.assign(roots[id].style,{position:'absolute',inset:'0',visibility:'hidden',pointerEvents:'none',contain:'layout style'});$('#'+id).append(roots[id]);}}
 try{
  run(()=>drawAxis(model,geometry,roots.plumeWrap));await refreshYield();
  const phases=plumePhases(model,geometry,roots.plumeWrap);let step,start=performance.now();
  do{if(!current())return;step=run(()=>phases.next());if(performance.now()-start>4){await refreshYield();start=performance.now();}}while(!step.done);
  for(const task of [()=>drawWalls(model,geometry,roots.plumeWrap),()=>buildChips(model,geometry,roots.chips),()=>drawLadder(model,geometry,roots.ladderWrap),()=>drawLens(model,geometry,roots.ladderWrap,null),()=>drawSpine(model,geometry,roots.ladderWrap),()=>buildNodes(model,geometry,roots.nodes),()=>buildBridges(model,geometry,roots.bridges)]){if(!current())return;run(task);await refreshYield();}
  await buildTilesProgressive(model,geometry,roots.tiles,current,run);if(!current())return;
  await buildTicketsProgressive(model,geometry,roots.tickets,current,run);if(!current())return;
  const oldPulse=PULSE;try{run(()=>buildCrest(model,geometry,roots.crest));nextPulse=PULSE;}finally{PULSE=oldPulse;}
  // Complete the card counters before the prepared cards become visible.
  for(const ticket of geometry.tickets){ticket.el?.querySelectorAll('circle.fg').forEach(c=>{c.style.strokeDashoffset=(+c.dataset.c*(1-+c.dataset.v/100)).toFixed(2);});ticket.el?.querySelectorAll('.pc[data-v]').forEach(p=>p.textContent=pctStr(+p.dataset.v));}
  await refreshYield();if(!current())return;
  const keep=obFindKeep(),brush=FX.hover,pinned=FX.pinned,inspected=$('#inspector')?.classList.contains('on')?$('#inspector')._sym:null;FX.hover=null;FX.pinned=null;$('#stage').classList.remove('brush');$('#inspector')?.classList.remove('on');
  M=model;G=geometry;C5N=Math.max(1,Math.ceil(((M.D.meta.closeMinute??930)-obOpenMin())/5));
  for(const [id,root]of Object.entries(roots)){$('#'+id).replaceChildren(...root.childNodes);if(id==='ladderWrap')$('#'+id)._lens=root._lens;}
  PULSE=nextPulse;if(PULSE)requestAnimationFrame(t=>obPulseFrame(PULSE,t));afterRender();obFindRestore(keep);if(brush?.kind==='stock'&&M.bySym[brush.sym]){FX.hover=brush;FX.pinned=pinned;applyBrush(brush);if(inspected&&M.bySym[inspected])showInspector(M.bySym[inspected],null);}
  performance.mark('orderbook-refresh-painted');parent.postMessage({type:'orderbook-terminal-painted'},location.origin);
 }finally{roots.tiles.remove();roots.tickets.remove();roots.crest.remove();if(generation===refreshGeneration&&OBF_FEED.data===d&&!current())setTimeout(()=>OBF_FEED.onUpdate(d),0);}
}
window.addEventListener('orderbook-rank-layout',()=>{if(!window.OrderbookNative?.active&&OBF_FEED.data)refreshTerminal(OBF_FEED.data).catch(error=>console.warn('rank layout refresh failed',error));});
window.addEventListener('orderbook-clear-preview',()=>{FX.hover=null;FX.pinned=null;applyBrush(null);if(PH?.sh?.open)phSheetClose();});
OBF_FEED.onUpdate=function(d){if(window.OrderbookNative?.active)return;if(FX.show||stageBuilding){setTimeout(()=>{if(OBF_FEED.data===d)OBF_FEED.onUpdate(d);},300);return;}refreshTerminal(d).catch(error=>console.warn('refresh failed',error));};

document.addEventListener('visibilitychange',()=>{if(document.hidden||window.OB_TERMINAL_ACTIVE===false){FX.running=false;if(PULSE)PULSE.off=true;}else if(!window.OrderbookNative?.active&&G&&!S.stacked){if(PULSE)obPulseWake(PULSE);if(!FX.running){FX.running=true;FX.last=0;requestAnimationFrame(fxLoop);}}});
OBF_FEED.ready.then(function () { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot(); });

window.addEventListener('orderbook-focus-change',()=>{if(!OBF_FEED.data||window.OrderbookNative?.active)return;PH.restRequested=true;const previousAtomic=ATOMIC_THEME;ATOMIC_THEME=true;try{rerender(true);}finally{ATOMIC_THEME=previousAtomic;}if(document.documentElement.classList.contains('terminal-focus-active'))window.scrollTo({top:0,behavior:'instant'});});
})();
