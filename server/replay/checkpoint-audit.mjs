import { istWallToMs } from './clock.mjs';

export function buildCheckpoints(dateStr) {
  const [year, month, day] = String(dateStr).split('-').map(Number);
  if (!year || !month || !day) throw new Error(`Invalid dateStr: ${dateStr}`);

  const checkpoints = [];
  // 09:20 IST through 15:30 IST (75 five-minute checkpoints)
  let minuteOfDay = 9 * 60 + 20;
  const endMinute = 15 * 60 + 30;
  let index = 0;

  while (minuteOfDay <= endMinute) {
    const h = Math.floor(minuteOfDay / 60);
    const m = minuteOfDay % 60;
    const hhmm = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    checkpoints.push({
      index,
      hhmm,
      ts_ms: istWallToMs(year, month, day, h, m, 0),
    });
    index++;
    minuteOfDay += 5;
  }
  return checkpoints;
}

export function buildSymbolTimeline(rows = []) {
  const bySymbol = new Map();
  for (const r of rows) {
    if (!r || !r.symbol || !Number.isFinite(Number(r.ltp))) continue;
    const sym = String(r.symbol).toUpperCase();
    let arr = bySymbol.get(sym);
    if (!arr) {
      arr = [];
      bySymbol.set(sym, arr);
    }
    arr.push({ ts_ms: Number(r.ts_ms), ltp: Number(r.ltp) });
  }
  for (const arr of bySymbol.values()) {
    arr.sort((a, b) => a.ts_ms - b.ts_ms);
  }
  return bySymbol;
}

function findPriceAtOrAfter(arr, targetTsMs) {
  if (!arr || arr.length === 0) return null;
  let lo = 0;
  let hi = arr.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid].ts_ms >= targetTsMs) {
      ans = mid;
      hi = mid - 1;
    } else {
      lo = mid + 1;
    }
  }
  return ans >= 0 ? arr[ans] : null;
}

function findLastPriceUpTo(arr, targetTsMs) {
  if (!arr || arr.length === 0) return null;
  let lo = 0;
  let hi = arr.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid].ts_ms <= targetTsMs) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans >= 0 ? arr[ans] : null;
}

function directionalPct(entryLtp, exitLtp, side) {
  if (!entryLtp || !exitLtp) return null;
  const raw = ((exitLtp - entryLtp) / entryLtp) * 100;
  const signed = String(side).toUpperCase() === 'BEAR' ? -raw : raw;
  return Number(signed.toFixed(2));
}

export function computeForwardMetrics({ symbol, side, entryLtp, entryTsMs, timelineBySymbol, closeTsMs }) {
  const arr = timelineBySymbol.get(String(symbol || '').toUpperCase());
  if (!arr || !arr.length || !entryLtp) {
    return { ret15m: null, ret30m: null, ret60m: null, retClose: null, mfe: null, mae: null };
  }

  const p15 = findPriceAtOrAfter(arr, entryTsMs + 15 * 60 * 1000);
  const p30 = findPriceAtOrAfter(arr, entryTsMs + 30 * 60 * 1000);
  const p60 = findPriceAtOrAfter(arr, entryTsMs + 60 * 60 * 1000);
  const pClose = findLastPriceUpTo(arr, closeTsMs);

  let mfe = null;
  let mae = null;
  for (const pt of arr) {
    if (pt.ts_ms <= entryTsMs || pt.ts_ms > closeTsMs) continue;
    const pct = directionalPct(entryLtp, pt.ltp, side);
    if (pct === null) continue;
    if (mfe === null || pct > mfe) mfe = pct;
    if (mae === null || pct < mae) mae = pct;
  }

  return {
    ret15m: p15 ? directionalPct(entryLtp, p15.ltp, side) : null,
    ret30m: p30 ? directionalPct(entryLtp, p30.ltp, side) : null,
    ret60m: p60 ? directionalPct(entryLtp, p60.ltp, side) : null,
    retClose: pClose ? directionalPct(entryLtp, pClose.ltp, side) : null,
    mfe,
    mae,
  };
}

function summarizeAuditRows(rows) {
  const withClose = rows.filter((r) => r.retClose !== null);
  const wins = withClose.filter((r) => r.retClose > 0).length;
  const avg = (fn) => {
    const vals = rows.map(fn).filter((v) => v !== null && Number.isFinite(v));
    if (!vals.length) return null;
    return Number((vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(2));
  };
  return {
    totalPicks: rows.length,
    evaluatedClose: withClose.length,
    winRateClose: withClose.length ? Number(((wins / withClose.length) * 100).toFixed(1)) : null,
    avgRet15m: avg((r) => r.ret15m),
    avgRet30m: avg((r) => r.ret30m),
    avgRet60m: avg((r) => r.ret60m),
    avgRetClose: avg((r) => r.retClose),
    avgMfe: avg((r) => r.mfe),
    avgMae: avg((r) => r.mae),
  };
}

export function buildAuditTable(checkpointCaptures, tickRows, dateStr) {
  const [year, month, day] = String(dateStr).split('-').map(Number);
  const closeTsMs = istWallToMs(year, month, day, 15, 30, 0);
  const timelineBySymbol = buildSymbolTimeline(tickRows);

  const records = [];
  for (const cap of checkpointCaptures) {
    for (const pick of cap.orderBlockTop3 || []) {
      const fwd = computeForwardMetrics({
        symbol: pick.symbol,
        side: pick.side,
        entryLtp: pick.ltp,
        entryTsMs: cap.ts_ms,
        timelineBySymbol,
        closeTsMs,
      });
      records.push({
        checkpoint: cap.hhmm,
        ts_ms: cap.ts_ms,
        engine: 'orderblock',
        symbol: pick.symbol,
        side: pick.side,
        rank: pick.rank,
        score: pick.score,
        entryLtp: pick.ltp,
        ...fwd,
      });
    }
  }

  return {
    date: dateStr,
    records,
    summary: {
      orderblock: summarizeAuditRows(records),
    },
  };
}
