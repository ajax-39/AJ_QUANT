import {inspectionAttributes} from './chart-inspection.js';
import {formatNumber} from './format.js';
const OB={esc:v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),fmt:{num:(v,d=0)=>formatNumber(v||0,d),time:v=>String(v)}};
/* Member home market card, drawn in the Order Block look. Loaded before home.js, which calls
   OB.homeMarket.* on every render.

   Header: a market-depth chart. Bullish steps out to the left of a centre line and bearish to the
   right (bids left, asks right). x is a stock's move in its own side's direction, in 0.1% steps,
   and a move against the side counts as 0. y is how many of that side's stocks moved at least that
   far, so the height at the centre is the side's count (summary.depth: stocks per 0.1% bin).

   Rows: the terminal's tickets in miniature. Logo with the rank badge, the ticker with a Bullish /
   Bearish pill, an order-block meter carrying the size of the move on one absolute scale shared by
   all six rows (one cell = 0.5% on a normal day), and the session chart: 5-minute candles, VWAP and
   the order-block zone (summary pick.chart). Price and % are not drawn; the row's aria-label has them. */
export const homeMarket=(function () {
  'use strict';
  const { fmt, esc } = OB;
  const q = v => Math.round(v * 100) / 100;

  function statusPill(st) {
    if (!st) return '';
    const o = st.state === 'open', p = st.state === 'pre';
    // the real market's status: a locked preview's blur leaves it readable (data-figs)
    return `<span class="mkt ${o ? 'open' : p ? 'pre' : ''}" data-figs><span class="dot ${o ? 'green live' : p ? 'amber' : ''}"></span><span class="mkt-t">${esc(st.label || '')}</span></span>`;
  }

  /* ---------------- depth header ---------------- */
  const LIFT = 3; // viewBox units added to every non-empty step, so a one-stock tail stays visible

  /* 0.1% bins -> cum[k] = stocks that moved at least k/10 % (trailing empty bins dropped) */
  function depthCum(h, n) {
    const a = h && h.length ? h.slice() : [n || 0];
    while (a.length > 1 && !a[a.length - 1]) a.pop();
    const c = []; let s = 0;
    for (let k = a.length - 1; k >= 0; k--) c[k] = s += a[k] || 0;
    return c;
  }
  const yOf = (n, max) => n > 0 ? q(100 - LIFT - (100 - LIFT) * n / max) : 100;

  /* one side in a 100x100 viewBox: dir -1 grows left, +1 right; u = units per 0.1%; seams every `unit` stocks */
  function sideMarks(c, dir, u, max, unit, key, live) {
    if (!c[0]) return '';
    const X = k => q(50 + dir * k * u), K = c.length, y = n => yOf(n, max);
    let steps = '', seams = '';
    for (let k = 1; k < K; k++) if (c[k] !== c[k - 1]) steps += `H${X(k)}V${y(c[k])}`;
    steps += `H${X(K)}V100`;
    for (let n = unit; n < c[0]; n += unit) { let e = 0; while (e < K && c[e] > n) e++; seams += `M50 ${y(n)}H${X(e)}`; }
    const edge = `M50 ${y(c[0])}${steps}`, area = `M50 100V${y(c[0])}${steps}Z`;
    // heat: a column per 0.1% bin, stronger where more stocks sit, clipped to the depth area (the terminal's Bookmap look)
    let hm = 1;
    for (let k = 0; k < K; k++) hm = Math.max(hm, c[k] - (c[k + 1] || 0));
    const heat = ['', '', '', ''];
    for (let k = 0; k < K; k++) {
      const n = c[k] - (c[k + 1] || 0);
      if (!n) continue;
      const a = X(k) + dir * .12 * u, b = X(k + 1) - dir * .12 * u;
      heat[Math.min(3, Math.floor(Math.pow(n / hm, .6) * 4))] += `M${q(Math.min(a, b))} 0H${q(Math.max(a, b))}V100H${q(Math.min(a, b))}Z`;
    }
    // the fill fades from the edge down to the baseline (gradients are defined once in top())
    return `<g class="dp-side ${key}"><clipPath id="dpc-${key}"><path d="${area}"/></clipPath><path class="dp-fill" fill="url(#dpg-${key})" d="${area}"/>` +
      `<g class="dp-heat" clip-path="url(#dpc-${key})">${heat.map((d, i) => d ? `<path class="h${i}" d="${d}"/>` : '').join('')}</g>` +
      (seams ? `<path class="dp-seam" d="${seams}"/>` : '') + `<path class="dp-glow" d="${edge}"/><path class="dp-edge" d="${edge}"/>` +
      (K > 1 ? `<path class="dp-tip" d="M${X(K)} 100V${q(y(c[K - 1]) - 10)}"/>` : '') +
      (live ? `<path class="dp-flow" d="${edge}"/>` : '') + '</g>';
  }

  /* HTML marks on each whole % gridline: a dot where the curve crosses it and how many of the side's stocks
     moved at least that far (HTML, so dots stay round on the stretched SVG) */
  function levels(c, dir, u, max, R, key) {
    let s = '';
    for (let i = 1; i < R; i++) {
      const n = c[i * 10] || 0;
      if (!n) break;
      s += `<span class="dp-lv ${key}" style="left:${q(50 + dir * i * 10 * u)}%;bottom:${q(100 - yOf(n, max))}%"><b class="num">${n}</b></span>`;
    }
    return s;
  }

  /* the .mh-top inner HTML. ctx: { first: first paint only (entrance), live: status.state === 'open' } */
  function top(s, st, ctx) {
    const bull = s.bullish || 0, bear = s.bearish || 0;
    const head = `<div class="mh-status">${statusPill(st)}<span class="dp-asof">${bull + bear ? '<b class="dp-ttl">Market breadth</b>' : ''}` +
      `${s.as_of ? `<span class="faint small">as of ${fmt.time(s.as_of)}</span>` : ''}</span></div>`;
    if (!(bull + bear)) return head;
    const has = !!s.depth, dp = s.depth || {}, cb = depthCum(dp.bull, bull), cr = depthCum(dp.bear, bear);
    // 5% each side on a normal day, widening up to 10% when a stock moves further
    const max = Math.max(cb[0], cr[0]), R = Math.min(10, Math.max(5, Math.ceil(Math.max(cb.length, cr.length) / 10)));
    const u = 5 / R, unit = max > 160 ? 20 : 10;
    let grid = '', ax = '<span style="left:50%">0</span>';
    if (has) for (let i = 1; i < R; i++) for (const d of [-1, 1]) {
      const x = q(50 + d * i * 10 * u);
      grid += `M${x} 0V100`;
      ax += `<span${i % 2 ? ' class="o"' : ''} style="left:${x}%">${d < 0 ? '+' : '−'}${i}%</span>`;
    }
    const share = n => Math.round(n / (bull + bear) * 100) + '%';
    const lab = (n, key, dir, name) => `<span class="dp-n ${key} ${dir < 0 ? 'l' : 'r'}">` +
      `<b class="num">${fmt.num(n)}</b><span class="dp-nt"><i>${name}</i><em class="num">${share(n)}</em></span></span>`;
    // bins floor to 0.1%, and the last bin (9.9%) is open-ended
    const far = (c, w) => c.length > 1 ? [`${w} at least ${((c.length - 1) / 10).toFixed(1)}%${c.length >= 100 ? ' or more' : ''}`] : [];
    const moves = far(cb, 'up').concat(far(cr, 'down'));
    const aria = `Market depth: ${bull} bullish and ${bear} bearish stocks.` + (has ? ` ${cb[10] || 0} bullish up 1% or more, ` +
      `${cr[10] || 0} bearish down 1% or more.${moves.length ? ` Strongest moves: ${moves.join(', ')}.` : ''}` : '');
    const ph = ctx.live ? ` style="--ph:${-(Date.now() % 4000)}ms"` : ''; // keeps the live pulse in phase across refreshes
    return head + `<div class="dp${ctx.first ? ' enter' : ''}${ctx.live ? ' live' : ''}" role="group" aria-label="${esc(aria)}"${ph}>
      <div class="dp-plot" tabindex="0" role="img" aria-label="Stock return breadth; slide or use left and right arrow keys to inspect" data-u="${u}" data-max="${max}"${has ? ` data-l="${cb.join(',')}" data-r="${cr.join(',')}"` : ''}>
        <svg class="dp-svg" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <defs><linearGradient id="dpg-bull" x1="0" y1="0" x2="0" y2="1"><stop class="g0" offset="0"/><stop class="g1" offset="1"/></linearGradient>
            <linearGradient id="dpg-bear" x1="0" y1="0" x2="0" y2="1"><stop class="g0" offset="0"/><stop class="g1" offset="1"/></linearGradient></defs>
          <path class="dp-grid" d="${grid}"/>${sideMarks(cb, -1, u, max, unit, 'bull', ctx.live)}${sideMarks(cr, 1, u, max, unit, 'bear', ctx.live)}
          <path class="dp-base" d="M0 100H100"/>
        </svg><i class="dp-spine"></i>${has ? levels(cb, -1, u, max, R, 'bull') + levels(cr, 1, u, max, R, 'bear') : ''}
        ${lab(bull, 'bull', -1, 'Bullish')}${lab(bear, 'bear', 1, 'Bearish')}
        <i class="dp-hair" hidden></i><span class="dp-read" hidden></span>
      </div>
      <div class="dp-ax" aria-hidden="true">${ax}</div>
    </div>`;
  }

  /* crosshair readout on the depth chart ("46 bullish up ≥ 1.0%"). Bound once on the card, so it
     survives the minute re-render. Pointer only, no motion. */
  function bind(root) {
    let on = null;
    const hide = () => {
      if (!on) return;
      on.querySelector('.dp-hair').hidden = on.querySelector('.dp-read').hidden = true;
      on.querySelectorAll('.dp-n').forEach(l => l.classList.remove('dim'));
      on = null;
    };
    const move = e => {
      const p = e.target.closest && e.target.closest('.dp-plot');
      if (!p || !p.dataset.l) return hide(); // no depth data: only the counts are drawn
      const b = p.getBoundingClientRect(), fx = (e.clientX - b.left) / b.width * 100, isBull = fx < 50, u = +p.dataset.u;
      const k = Math.floor(Math.abs(fx - 50) / u), n = +p.dataset[isBull ? 'l' : 'r'].split(',')[k] || 0;
      const hair = p.querySelector('.dp-hair'), rd = p.querySelector('.dp-read'), x = 50 + (isBull ? -1 : 1) * (k + .5) * u;
      hair.className = 'dp-hair ' + (isBull ? 'bull' : 'bear'); rd.className = 'dp-read ' + (isBull ? 'bull' : 'bear');
      hair.style.left = q(x) + '%'; hair.style.top = yOf(n, +p.dataset.max) + '%';
      rd.innerHTML = k ? `<b>${n}</b> ${isBull ? 'bullish up' : 'bearish down'} ≥ ${(k / 10).toFixed(1)}%` : `All <b>${n}</b> ${isBull ? 'bullish' : 'bearish'}`;
      hair.hidden = rd.hidden = false; on = p;
      const w = rd.offsetWidth, px = Math.min(Math.max(x / 100 * b.width, w / 2), b.width - w / 2);
      rd.style.left = q(px) + 'px'; rd.style.bottom = `calc(${q(100 - yOf(n, +p.dataset.max))}% + 12px)`;
      const r = rd.getBoundingClientRect(); // the readout wins over a count label it would cover
      p.querySelectorAll('.dp-n').forEach(l => {
        const c = l.getBoundingClientRect();
        l.classList.toggle('dim', r.left < c.right && c.left < r.right && r.top < c.bottom && c.top < r.bottom);
      });
    };
    root.addEventListener('pointermove',e=>{if(e.pointerType==='mouse'||drag?.id===e.pointerId)move(e);});
    let drag=null;
    root.addEventListener('pointerdown',e=>{if(!e.isPrimary){drag=null;hide();return;}const p=e.target.closest('.dp-plot');if(p){drag={p,id:e.pointerId,x:e.clientX,y:e.clientY};move(e);}});
    root.addEventListener('pointermove',e=>{if(!drag||drag.id!==e.pointerId)return;const dx=Math.abs(e.clientX-drag.x),dy=Math.abs(e.clientY-drag.y);if(dy>12&&dy>dx*1.3){drag=null;hide();return;}if(dx>8&&!drag.p.hasPointerCapture(e.pointerId))drag.p.setPointerCapture(e.pointerId);});
    root.addEventListener('pointerup',e=>{if(drag?.id===e.pointerId){const p=drag.p;drag=null;if(p.hasPointerCapture(e.pointerId))p.releasePointerCapture(e.pointerId);}});
    root.addEventListener('keydown',e=>{const p=e.target.closest('.dp-plot');if(!p)return;if(e.key==='Escape'){hide();return;}if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;e.preventDefault();const x=p._inspectX??50;p._inspectX=e.key==='Home'?0:e.key==='End'?100:Math.max(0,Math.min(100,x+(e.key==='ArrowRight'?1:-1)*+p.dataset.u));const r=p.getBoundingClientRect();move({target:p,clientX:r.left+r.width*p._inspectX/100});p.setAttribute('aria-description',p.querySelector('.dp-read').textContent);});
    root.addEventListener('pointerleave', hide);
    root.addEventListener('pointercancel',()=>{drag=null;hide();});
    // a logo that fails to load is removed, so the initials underneath show (no inline onerror under the CSP)
    root.addEventListener('error', e => {
      const t = e.target;
      if (t && t.tagName === 'IMG' && t.parentNode && t.parentNode.classList.contains('lg')) t.remove();
    }, true);
  }

  /* ---------------- pick rows ---------------- */
  const N = 10;                                // cells per meter
  const STEPS = [0.5, 0.75, 1, 1.5, 2, 3, 5];  // % per cell: the full meter is 5, 7.5, 10 … 50%

  /* one scale for all six rows: the smallest step whose ten cells hold the largest move on the board,
     so any day whose picks stay within ±5% reads one cell = 0.5% and a quiet day looks quiet */
  const along = (p, side) => Math.max(0, (side === 'sell' ? -1 : 1) * (+p.chg || 0)); // a move against the side is 0, as in the header
  function pickScale(buy, sell) {
    let m = 0;
    for (const p of buy) m = Math.max(m, along(p, 'buy'));
    for (const p of sell) m = Math.max(m, along(p, 'sell'));
    for (const s of STEPS) if (s * N >= m - 1e-9) return s;
    return Math.ceil(m / N);
  }

  /* initials under the logo: first letters of the first two capitalised words of the name, else the symbol */
  function monogram(p) {
    const w = String(p.name || '').replace(/\(.*?\)/g, '').split(/[\s&.-]+/).filter(x => /^[A-Z0-9]/.test(x));
    return (w.length > 1 ? w[0][0] + w[1][0] : String(p.symbol || '?').replace(/[^A-Za-z0-9]/g, '').slice(0, 2)).toUpperCase();
  }

  /* a small seeded generator, so a stock's book texture is the same on every render */
  function rng(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
    return () => { h = Math.imul(h ^ (h >>> 15), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); return ((h ^= h >>> 16) >>> 0) / 4294967296; };
  }

  /* The meter: the size of the move on the shared scale, drawn as the terminal's order-block bars in a 132x18 SVG,
     origin on the left (CSS mirrors it). v = filled cells (0..N). Three stacked order bars run from the origin to the
     move, the longest exactly at it, with 1px order seams and a heat gradient toward the tip. The last cell is the
     order block: a boxed zone with a lit edge and a glowing cap, projected faintly to the end of the scale. */
  const MW = 132, CW = MW / N, BY = [4, 7, 10];
  function meter(v, seed, id) {
    const r = rng(seed), x = Math.max(0, v * CW);
    let s = `<defs><linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="0" x2="${q(Math.max(x, 1))}" y1="0" y2="0">` +
      '<stop class="g0" offset="0"/><stop class="g1" offset="1"/></linearGradient></defs>' +
      `<rect class="tr" x="0" y="3" width="${MW}" height="11" rx="2"/>`;
    for (let j = 2; j < N; j += 2) s += `<rect class="tk" x="${q(j * CW - .5)}" y="15" width="1" height="${j % 4 ? 2 : 3}"/>`;
    if (x > 0) {
      // bar lengths: one reaches the move exactly, the others fall a little short (a book profile, seeded per stock)
      const full = Math.floor(r() * 3);
      let bars = '', seams = '';
      BY.forEach((y, i) => {
        const w = i === full ? x : x * (0.8 + 0.17 * r());
        bars += `<rect x="0" y="${y}" width="${q(w)}" height="2"/>`;
        for (let p = 4 + r() * 8; p < w - 5; p += 4 + r() * r() * 13) seams += `<rect x="${q(p)}" y="${y}" width="1" height="2"/>`;
      });
      const z0 = Math.max(0, x - CW);
      s += `<g class="bd"><g class="br" fill="url(#${id})">${bars}</g><g class="sm">${seams}</g></g>` +
        (x < MW - 1 ? `<rect class="zx" x="${q(x)}" y="3.5" width="${q(MW - x)}" height="10"/>` : '') +
        `<g class="ob"><rect class="zb" x="${q(z0)}" y="3.5" width="${q(x - z0)}" height="10"/>` +
        `<rect class="ze" x="${q(z0)}" y="3" width="${q(x - z0)}" height="1"/><rect class="cap" x="${q(Math.max(0, x - 2))}" y="1.5" width="2" height="14"/></g>`;
    }
    return s;
  }

  /* The session chart, as on the terminal's tickets: the pick's 5-minute candles (a slot for every candle of the
     session, so it fills through the day), the session VWAP, the previous close, and the order-block zone drawn from
     its base candle to the right edge with a lit edge and a cap. Autoscaled to the stock; the meter carries the size
     of the move. ch: summary chart (bp from the previous close). Returns the SVG plus HTML marks (round dots and the
     tag stay undistorted on the stretched SVG). */
  const CHW = 240, CHH = 56, SLOTS = 75;
  function chart(ch, side) {
    const Q = ch.q || [], n = Math.floor(Q.length / 4), up = side !== 'sell', vwp = ch.vw || [];
    if (!n) return '';
    let lo = Math.min(0, ch.z[0]), hi = Math.max(0, ch.z[1]);
    for (let i = 0; i < n; i++) { lo = Math.min(lo, Q[4 * i + 2]); hi = Math.max(hi, Q[4 * i + 1]); }
    for (const v of vwp) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    const pad = Math.max(3, (hi - lo) * .1); lo -= pad; hi += pad;
    const sw = (CHW - 8) / Math.max(SLOTS, n + 1), bw = Math.max(.7, sw * .62);
    const X = i => q((i + .5) * sw), Y = v => q(CHH - (v - lo) / (hi - lo) * CHH);
    const d = { wu: '', wd: '', bu: '', bd: '' };
    let vw = '';
    for (let i = 0; i < n; i++) {
      const o = Q[4 * i], h = Q[4 * i + 1], l = Q[4 * i + 2], c = Q[4 * i + 3], x = X(i), g = c >= o ? 'u' : 'd';
      const y0 = Y(Math.max(o, c)), y1 = Math.max(y0 + .9, Y(Math.min(o, c)));
      d['w' + g] += `M${x} ${Y(h)}V${Y(l)}`;
      d['b' + g] += `M${q(x - bw / 2)} ${y0}h${q(bw)}V${q(y1)}h${q(-bw)}Z`;
      if (vwp[i] != null) vw += `${vw ? 'L' : 'M'}${x} ${Y(vwp[i])}`;
    }
    const zx = q(Math.max(0, X(Math.min(n - 1, Math.max(0, ch.b || 0))) - sw / 2)), zt = Y(ch.z[1]), zbt = Math.max(zt + 1, Y(ch.z[0]));
    const lx = X(n - 1), ly = Y(Q[4 * (n - 1) + 3]), pc = Y(0);
    const pos = (x, y) => `--x:${q(x / CHW)};--y:${q(y / CHH)}`;
    return `<svg viewBox="0 0 ${CHW} ${CHH}" preserveAspectRatio="none" ${inspectionAttributes(Array.from({length:n},(_,i)=>[X(i),Y(Q[4*i+3]),'Candle '+(i+1)+' · return vs previous close: O '+(Q[4*i]/100).toFixed(2)+'% H '+(Q[4*i+1]/100).toFixed(2)+'% L '+(Q[4*i+2]/100).toFixed(2)+'% C '+(Q[4*i+3]/100).toFixed(2)+'%']),'Five-minute setup candles')}>
        <path class="gr" d="M0 ${CHH / 4}H${CHW}M0 ${CHH / 2}H${CHW}M0 ${CHH * 3 / 4}H${CHW}"/>
        ${pc > 0 && pc < CHH ? `<path class="pc" d="M0 ${pc}H${CHW}"/>` : ''}
        <g class="zn"><rect class="zb" x="${zx}" y="${zt}" width="${q(CHW - zx)}" height="${q(zbt - zt)}"/>
          <path class="ze" d="M${zx} ${up ? zt : zbt}H${CHW}"/><rect class="zc" x="${zx}" y="${zt}" width="2" height="${q(zbt - zt)}"/></g>
        ${vw ? `<path class="vw" d="${vw}"/>` : ''}
        <path class="wk u" d="${d.wu}"/><path class="wk d" d="${d.wd}"/><path class="bd u" d="${d.bu}"/><path class="bd d" d="${d.bd}"/>
        <path class="lt" d="M${lx} ${ly}H${CHW}"/>
      </svg><i class="ch-ob" style="${pos(zx, up ? zt : zbt)}">OB</i><i class="ch-dot" style="${pos(lx, ly)}"></i><i class="ch-nt" style="${pos(CHW, ly)}"></i>`;
  }

  /* p: a summary pick; side: 'buy' | 'sell'.
     ctx: { scale: pickScale(buy, sell), live, first: first paint only, prev: {} kept across renders, locked: a locked
     preview's sample pick (its label names no stock and no figure) } */
  function priceOnlyChart(values){if(!values?.length)return '';const lo=Math.min(...values),span=Math.max(...values)-lo||1;return '<svg viewBox="0 0 132 40" preserveAspectRatio="none" '+inspectionAttributes(values.map((v,i)=>[2+i/Math.max(1,values.length-1)*128,36-(v-lo)/span*32,'Observed price ₹'+fmt.num(v,2)]),'Observed prices')+'><path d="'+values.map((v,i)=>(i?'L':'M')+(2+i/Math.max(1,values.length-1)*128).toFixed(1)+','+(36-(v-lo)/span*32).toFixed(1)).join(' ')+'" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>';}
  function pickRow(p, side, ctx) {
    const chg = +p.chg || 0, dn = chg < 0, key = side + ':' + p.symbol, bear = side === 'sell';
    const moved = ctx.live && ctx.prev[key] != null && ctx.prev[key] !== chg; // the order block's cap flashes once
    ctx.prev[key] = chg;
    const zone = p.chart ? ` Order-block zone ${p.chart.z.map(v => (v >= 0 ? '+' : '−') + Math.abs(v / 100).toFixed(2) + '%').join(' to ')} from the previous close.` : '';
    const label = ctx.locked ? `${bear ? 'Bearish' : 'Bullish'} pick ${p.rank}. Locked: unlock to see the stock and its levels.`
      : `${[p.symbol, p.name, p.sector].filter(Boolean).join(', ')}. ${bear ? 'Bearish' : 'Bullish'}, rank ${p.rank}. ` +
        `${dn ? 'Down' : 'Up'} ${Math.abs(chg).toFixed(2)}% today at ${fmt.num(p.ltp, 2)}.${zone}${p.confirmed?' Order block confirmed.':' Awaiting a confirmed order block.'}`;
    const logo = /^[0-9a-f]{16}$/.test(p.logo || '') ? `<img src="/media/logos/${p.logo}.png" alt="" decoding="async">` : '';
    // colour follows the side; a pick that moved against its side draws an empty meter (the header counts it as 0)
    const cls = ['pick', bear ? 'is-bear' : 'is-bull', ctx.first && 'in', ctx.live && 'live', moved && 'tk'].filter(Boolean).join(' ');
    const ph = ctx.live ? ` style="--ph:${-(Date.now() % 3200)}ms"` : ''; // keeps the live motion in phase across refreshes
    const id = `obg-${side}-${String(p.symbol).replace(/[^A-Za-z0-9]/g, '')}`;
    return `<a class="${cls}" href="/app/orderblock" data-track="home:pick-${side}" data-sym="${esc(p.symbol)}" title="${esc(label)}"${ph}>
      <span class="lg" aria-hidden="true">${esc(monogram(p))}${logo}<span class="rk num">${String(p.rank).padStart(2, '0')}</span></span>
      <span class="nm"><span class="t1"><b class="tkr">${esc(p.symbol)}</b>${p.sector ? `<span class="pl" style="opacity:.75">${esc(p.sector)}</span>` : ''}<span class="pl"><span class="pl-l">${bear ? 'Bearish' : 'Bullish'}</span><span class="pl-s">${bear ? 'Bear' : 'Bull'}</span></span></span>
        <em>${esc([p.name, p.sector].filter(Boolean).join(' · '))} · ${p.confirmed?'OB confirmed':'Awaiting OB'}</em>
        <span class="obm" aria-hidden="true"><svg viewBox="0 0 ${MW} 18" preserveAspectRatio="none">${meter(Math.min(N, along(p, side) / (ctx.scale || 0.5)), p.symbol, id)}</svg></span></span>
      <span class="pk-ch${p.chart||p.spark?.length ? '' : ' none'}" >${p.chart ? chart(p.chart, side) : priceOnlyChart(p.spark)}</span>
    </a>`;
  }

  return {statusPill,top,bind,pickScale,pickRow};
})();
