/**
 * Exact ESM port of Tredye's order-flow confluence scoring and 0–100 Strength Score
 * from tredye-noti-main/src/engine/flow.js.
 */

export function estimateRupeeFlowCr(stock) {
  return ((stock.cvd || 0) * (stock.ltp || 0)) / 1e7;
}

export function getDepthImbalance(stock) {
  if (stock.imb !== undefined && stock.imb !== null) {
    return Number(stock.imb);
  }
  if (stock.depth && stock.depth.tbq + stock.depth.tsq > 0) {
    if (stock.depth.imb !== undefined && stock.depth.imb !== null) {
      return Number(stock.depth.imb);
    }
    return ((stock.depth.tbq - stock.depth.tsq) / (stock.depth.tbq + stock.depth.tsq)) * 100;
  }
  if (stock.depth && Array.isArray(stock.depth.buy) && Array.isArray(stock.depth.sell)) {
    const tbq = stock.depth.buy.reduce((sum, lvl) => sum + Number(lvl?.quantity || 0), 0);
    const tsq = stock.depth.sell.reduce((sum, lvl) => sum + Number(lvl?.quantity || 0), 0);
    if (tbq + tsq > 0) {
      return ((tbq - tsq) / (tbq + tsq)) * 100;
    }
  }
  return null;
}

export const NEUTRAL_BANDS = Object.freeze({
  pricePct: 0.03,
  buyPct: 1,
  imbPct: 2,
  cvdVolFrac: 0.001,
});

function isNum(v) {
  return typeof v === "number" && Number.isFinite(v);
}

function classifySigned(value, band = 0) {
  if (!isNum(value)) return null;
  if (Math.abs(value) <= band) return 0;
  return value > 0 ? 1 : -1;
}

export function normalizeImbPct(imb) {
  if (!isNum(imb)) return null;
  return Math.abs(imb) <= 1 ? imb * 100 : imb;
}

function makeCheck(key, label, dir) {
  const state = dir > 0 ? "BULL" : dir < 0 ? "BEAR" : "NEUTRAL";
  return { key, label, state, dir, bull: dir > 0, bear: dir < 0 };
}

export function evaluateConfluence(stock, bands = NEUTRAL_BANDS) {
  const b = { ...NEUTRAL_BANDS, ...(bands || {}) };
  const checks = [];
  const ltp = Number(stock.ltp);
  const pctFrom = (level) =>
    isNum(ltp) && ltp > 0 && isNum(level) && level > 0 ? ((ltp - level) / level) * 100 : null;

  const vwapDir = classifySigned(pctFrom(stock.vwap), b.pricePct);
  if (vwapDir !== null) checks.push(makeCheck("vwap", "LTP > VWAP", vwapDir));

  const pocDir = classifySigned(pctFrom(stock.poc), b.pricePct);
  if (pocDir !== null) checks.push(makeCheck("poc", "LTP > POC", pocDir));

  const buyDir = classifySigned(isNum(stock.buy_pct) ? stock.buy_pct - 50 : null, b.buyPct);
  if (buyDir !== null) checks.push(makeCheck("buy_pct", "Buy% > 50", buyDir));

  const vol = Number(stock.volume);
  const cvdBand = isNum(vol) && vol > 0 ? vol * b.cvdVolFrac : 0;
  const cvdDir = classifySigned(stock.cvd, cvdBand);
  if (cvdDir !== null) checks.push(makeCheck("cvd", "CVD > 0", cvdDir));

  const imb = getDepthImbalance(stock);
  const imbDir = classifySigned(normalizeImbPct(imb), b.imbPct);
  if (imbDir !== null) {
    checks.push(makeCheck("imb", "Book Imb > 0", imbDir));
  } else if (stock.flowScore !== undefined || stock.chg_pct !== undefined) {
    const netFlow = Number(stock.flowScore !== undefined ? stock.flowScore : stock.chg_pct);
    const flowDir = classifySigned(netFlow, 0);
    if (flowDir !== null) checks.push(makeCheck("flow", "Net Flow > 0", flowDir));
  }

  const bull = checks.filter((c) => c.dir > 0).length;
  const bear = checks.filter((c) => c.dir < 0).length;
  const neutral = checks.length - bull - bear;
  const n = checks.length;
  const score = bull - bear;
  const side = score > 0 ? "BULL" : score < 0 ? "BEAR" : "FLAT";
  const agree = side === "BULL" ? bull : side === "BEAR" ? bear : Math.max(bull, bear);

  return {
    bull,
    bear,
    neutral,
    n,
    agree,
    score,
    side,
    imb,
    checks,
    rupeeFlowCr: estimateRupeeFlowCr(stock),
  };
}

function p90Abs(values, floor) {
  const abs = values
    .filter(isNum)
    .map(Math.abs)
    .filter((v) => v > 0)
    .sort((a, b) => a - b);
  if (!abs.length) return floor;
  const v = abs[Math.min(abs.length - 1, Math.floor(abs.length * 0.9))];
  return Math.max(floor, v);
}

export function trailingRangePct(candles = [], lookback = 14) {
  if (!Array.isArray(candles) || candles.length === 0) return null;
  const tail = candles.slice(-lookback);
  const vals = tail
    .map((c) => (Number(c[4]) > 0 ? ((Number(c[2]) - Number(c[3])) / Number(c[4])) * 100 : null))
    .filter((v) => isNum(v) && v >= 0);
  if (!vals.length) return null;
  const avg = vals.reduce((a, v) => a + v, 0) / vals.length;
  return avg > 0 ? avg : null;
}

export const SCALE_FLOORS = Object.freeze({
  buyEdge: 5,
  imbPct: 10,
  vwapAtr: 0.5,
  vwapPct: 0.25,
});

export function scoreAndRankUniverse(stocks = [], options = {}) {
  if (!Array.isArray(stocks) || stocks.length === 0) {
    return {
      bySymbol: {},
      rankedStocks: [],
      topBull: [],
      topBear: [],
      sectors: [],
    };
  }

  const topN = options.topN ?? 5;
  const minPrice = options.minPrice ?? 0;
  const sectorFilter =
    Array.isArray(options.sectors) && options.sectors.length > 0
      ? new Set(options.sectors.map((s) => s.toLowerCase()))
      : null;
  const watchlist =
    Array.isArray(options.watchlist) && options.watchlist.length > 0
      ? new Set(options.watchlist.map((s) => s.toUpperCase()))
      : null;
  const ignoreSymbols =
    Array.isArray(options.ignoreSymbols) && options.ignoreSymbols.length > 0
      ? new Set(options.ignoreSymbols.map((s) => s.toUpperCase()))
      : null;

  const volPctBySymbol = options.volPctBySymbol || {};
  const bands = options.neutralBands || NEUTRAL_BANDS;

  const confBySymbol = new Map(stocks.map((s) => [s.symbol, evaluateConfluence(s, bands)]));

  const p90FlowCr = p90Abs(stocks.map(estimateRupeeFlowCr), 1e-9);
  const p90BuyEdge = p90Abs(
    stocks.map((s) => (isNum(s.buy_pct) ? s.buy_pct - 50 : null)),
    SCALE_FLOORS.buyEdge,
  );
  const p90Imb = p90Abs(
    [...confBySymbol.values()].map((c) => normalizeImbPct(c.imb)),
    SCALE_FLOORS.imbPct,
  );

  const vwapDistPct = (s) =>
    isNum(s.vwap) && s.vwap > 0 && isNum(s.ltp) ? ((s.ltp - s.vwap) / s.vwap) * 100 : null;
  const vwapAtrUnits = (s) => {
    const d = vwapDistPct(s);
    const vol = Number(volPctBySymbol[s.symbol]);
    return d !== null && vol > 0 ? d / vol : null;
  };
  const p90VwapAtr = p90Abs(stocks.map(vwapAtrUnits), SCALE_FLOORS.vwapAtr);
  const p90VwapPct = p90Abs(
    stocks.filter((s) => vwapAtrUnits(s) === null).map(vwapDistPct),
    SCALE_FLOORS.vwapPct,
  );
  const clamp01 = (v) => Math.max(0, Math.min(1, v));

  const chgSortedSymbols = [...stocks]
    .sort((a, b) => (b.chg_pct ?? 0) - (a.chg_pct ?? 0))
    .map((s) => s.symbol);

  const items = stocks.map((s) => {
    const conf = confBySymbol.get(s.symbol) || evaluateConfluence(s, bands);
    const dir = conf.side === "BULL" ? 1 : conf.side === "BEAR" ? -1 : 0;

    const confluencePts = conf.n > 0 ? (conf.agree / conf.n) * 40 : 0;

    const signedBuyEdge = ((isNum(s.buy_pct) ? s.buy_pct : 50) - 50) * dir;
    const buyDominancePts = clamp01(signedBuyEdge / p90BuyEdge) * 20;

    const signedFlowCr = conf.rupeeFlowCr * dir;
    const cvdPts = clamp01(signedFlowCr / p90FlowCr) * 15;

    const normImb = normalizeImbPct(conf.imb);
    const imbRatio = normImb !== null ? clamp01((normImb * dir) / p90Imb) : 0.5;
    const depthPts = imbRatio * 10;

    const atrUnits = vwapAtrUnits(s);
    const vwapRatio =
      atrUnits !== null
        ? clamp01((atrUnits * dir) / p90VwapAtr)
        : clamp01(((vwapDistPct(s) ?? 0) * dir) / p90VwapPct);
    const vwapPts = vwapRatio * 15;

    const strengthScore =
      dir === 0
        ? Math.round(confluencePts)
        : Math.round((confluencePts + buyDominancePts + cvdPts + depthPts + vwapPts) * 10) / 10;

    return {
      stock: s,
      ...conf,
      strengthScore,
      chgRank: chgSortedSymbols.indexOf(s.symbol) + 1,
    };
  });

  const bySymbol = {};

  for (const side of ["BULL", "BEAR"]) {
    items
      .filter((it) => it.side === side)
      .sort(
        (a, b) =>
          Math.abs(b.score) - Math.abs(a.score) ||
          b.strengthScore - a.strengthScore ||
          Math.abs(b.stock.chg_pct ?? 0) - Math.abs(a.stock.chg_pct ?? 0),
      )
      .forEach((it, idx) => {
        const rank = idx + 1;
        bySymbol[it.stock.symbol] = {
          symbol: it.stock.symbol,
          side,
          bull: it.bull,
          bear: it.bear,
          n: it.n,
          neutral: it.neutral,
          agree: it.agree,
          score: it.score,
          strengthScore: it.strengthScore,
          rupeeFlowCr: it.rupeeFlowCr,
          imb: it.imb,
          checks: it.checks,
          rank,
          chgRank: it.chgRank,
          tag: `${side === "BULL" ? "BULLISH" : "BEARISH"} #${rank}`,
        };
      });
  }

  for (const it of items) {
    if (!bySymbol[it.stock.symbol]) {
      bySymbol[it.stock.symbol] = {
        symbol: it.stock.symbol,
        side: "FLAT",
        bull: it.bull,
        bear: it.bear,
        n: it.n,
        neutral: it.neutral,
        agree: it.agree,
        score: 0,
        strengthScore: it.strengthScore,
        rupeeFlowCr: it.rupeeFlowCr,
        imb: it.imb,
        checks: it.checks,
        rank: null,
        chgRank: it.chgRank,
        tag: "MIXED FLOW",
      };
    }
  }

  const isEligible = (s) => {
    if (minPrice > 0 && (s.ltp || 0) < minPrice) return false;
    if (ignoreSymbols && ignoreSymbols.has(s.symbol.toUpperCase())) return false;
    if (watchlist && !watchlist.has(s.symbol.toUpperCase())) return false;
    if (sectorFilter && !sectorFilter.has((s.sector || "Other").toLowerCase())) return false;
    return true;
  };

  const eligibleStocks = stocks.filter(isEligible);

  const topBull = eligibleStocks
    .filter((s) => bySymbol[s.symbol]?.side === "BULL")
    .sort((a, b) => {
      const fa = bySymbol[a.symbol];
      const fb = bySymbol[b.symbol];
      return fb.agree - fa.agree || fb.strengthScore - fa.strengthScore || (b.chg_pct ?? 0) - (a.chg_pct ?? 0);
    })
    .slice(0, topN)
    .map((s) => ({ stock: s, flow: bySymbol[s.symbol] }));

  const topBear = eligibleStocks
    .filter((s) => bySymbol[s.symbol]?.side === "BEAR")
    .sort((a, b) => {
      const fa = bySymbol[a.symbol];
      const fb = bySymbol[b.symbol];
      return fb.agree - fa.agree || fb.strengthScore - fa.strengthScore || (a.chg_pct ?? 0) - (b.chg_pct ?? 0);
    })
    .slice(0, topN)
    .map((s) => ({ stock: s, flow: bySymbol[s.symbol] }));

  const sectorMap = new Map();
  for (const s of stocks) {
    const sec = s.sector || "Other";
    const cur = sectorMap.get(sec) || {
      sector: sec,
      flowCr: 0,
      tv: 0,
      pw: 0,
      count: 0,
      bullCount: 0,
      bearCount: 0,
    };
    const f = bySymbol[s.symbol];
    cur.flowCr += estimateRupeeFlowCr(s);
    cur.tv += s.tv || 0;
    cur.pw += (s.chg_pct ?? 0) * (s.tv || 1);
    cur.count += 1;
    if (f?.side === "BULL") cur.bullCount += 1;
    if (f?.side === "BEAR") cur.bearCount += 1;
    sectorMap.set(sec, cur);
  }
  const sectors = [...sectorMap.values()]
    .map((sec) => ({
      sector: sec.sector,
      flowCr: Math.round(sec.flowCr * 100) / 100,
      avgChgPct: sec.tv ? Math.round((sec.pw / sec.tv) * 100) / 100 : 0,
      count: sec.count,
      bullCount: sec.bullCount,
      bearCount: sec.bearCount,
    }))
    .sort((a, b) => b.flowCr - a.flowCr);

  const rankedStocks = stocks
    .map((s) => ({ stock: s, flow: bySymbol[s.symbol] }))
    .sort(
      (a, b) =>
        b.flow.score - a.flow.score ||
        b.flow.strengthScore - a.flow.strengthScore ||
        (b.stock.chg_pct ?? 0) - (a.stock.chg_pct ?? 0),
    );

  return {
    bySymbol,
    rankedStocks,
    topBull,
    topBear,
    sectors,
  };
}
