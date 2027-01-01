import { detectSmcObHits, evaluateTurnoverRule } from "../../public/assets/smc-ob.js";
import { getSectorForSymbol } from "../sector-indices.mjs";

function formatTimeIst(ms) {
  if (!Number.isFinite(ms)) return "—";
  const d = new Date(ms + 19800000);
  let h = d.getUTCHours();
  const m = String(d.getUTCMinutes()).padStart(2, "0");
  const ap = h >= 12 ? "PM" : "AM";
  h = h % 12 || 12;
  return `${String(h).padStart(2, "0")}:${m} ${ap}`;
}

function buildDirectionalRankMap(sectors) {
  const list = (Array.isArray(sectors) ? sectors : []).filter((s) => s && s.sector);
  const bulls = list
    .filter((s) => (Number(s.netFlowCr) || 0) >= 0)
    .sort((a, b) => (Number(b.netFlowCr) || 0) - (Number(a.netFlowCr) || 0) || String(a.sector).localeCompare(String(b.sector)));
  const bears = list
    .filter((s) => (Number(s.netFlowCr) || 0) < 0)
    .sort((a, b) => (Number(a.netFlowCr) || 0) - (Number(b.netFlowCr) || 0) || String(a.sector).localeCompare(String(b.sector)));
  const map = new Map();
  bulls.forEach((s, i) => {
    map.set(s.sector, { sector: s.sector, rank: i + 1, total: bulls.length, polarity: "bullish", netFlowCr: Number(s.netFlowCr) || 0 });
  });
  bears.forEach((s, i) => {
    map.set(s.sector, { sector: s.sector, rank: i + 1, total: bears.length, polarity: "bearish", netFlowCr: Number(s.netFlowCr) || 0 });
  });
  return map;
}

function lookupSectorAtTime(rankedFrames, sector, closeTime) {
  if (!sector || !rankedFrames.length || !Number.isFinite(closeTime)) return null;
  let matched = null;
  for (const f of rankedFrames) {
    if (f.ts <= closeTime) matched = f;
    else break;
  }
  return matched?.rankMap?.get(sector) || null;
}

/**
 * Compute all unfiltered 10M SMC OB formations (<= 1:00 PM IST) for a session snapshot.
 * Multiple OBs on the same stock are emitted as separate entries, sorted newest-first.
 */
export function computeObCreated({
  snap,
  dailyLevelsBySymbol = null,
  sectorTimeline = null,
  date = "",
} = {}) {
  const stocks = Array.isArray(snap?.stocks) ? snap.stocks : [];
  const rankedFrames = (Array.isArray(sectorTimeline?.frames) ? sectorTimeline.frames : [])
    .map((f) => ({ ts: Number(f.ts), rankMap: buildDirectionalRankMap(f.sectors) }))
    .filter((f) => Number.isFinite(f.ts))
    .sort((a, b) => a.ts - b.ts);

  const bullish = [];
  const bearish = [];

  for (const s of stocks) {
    if (!s?.symbol || !Array.isArray(s.bars) || !s.bars.length) continue;
    const sym = String(s.symbol).toUpperCase();
    const lvl = dailyLevelsBySymbol?.get?.(sym) || null;
    const pdh = Number.isFinite(s.pdh) ? s.pdh : (lvl?.pdh ?? null);
    const pdl = Number.isFinite(s.pdl) ? s.pdl : (lvl?.pdl ?? null);
    const pdc = Number.isFinite(s.previousClose) ? s.previousClose : (lvl?.pdc ?? s.bars[0]?.open ?? null);
    const lastPrice = s.price > 0 ? s.price : s.bars.at(-1)?.close ?? null;
    const changePct = pdc > 0 && lastPrice > 0 ? Number((((lastPrice - pdc) / pdc) * 100).toFixed(2)) : 0;
    const sector = s.sector || getSectorForSymbol(sym) || "";

    const hits = detectSmcObHits({
      bars1m: s.bars,
      tfMinutes: 10,
      pdh,
      pdl,
      pdc,
      side: "both",
      includeAlerts: true,
    });
    const bullTurnover = evaluateTurnoverRule({ bars1m: s.bars, direction: "BULL", previousClose: pdc });
    const bearTurnover = evaluateTurnoverRule({ bars1m: s.bars, direction: "BEAR", previousClose: pdc });

    for (const h of hits) {
      const score = (h.cleared1Pct ? 1 : 0) + (h.within1PctCandle ? 1 : 0) + (h.emaTouch ? 1 : 0);
      const eventTime = h.confirmTime ?? h.alertCloseTime ?? h.closeTime;
      const secMeta = lookupSectorAtTime(rankedFrames, sector, eventTime);
      const tr = h.side === "BULL" ? bullTurnover : bearTurnover;
      const entry = {
        symbol: sym,
        sector,
        side: h.side,
        time: h.time,
        closeTime: h.closeTime,
        timeIst: formatTimeIst(h.closeTime),
        alertCloseTime: h.alertCloseTime ?? null,
        alertTimeIst: h.alertCloseTime != null ? formatTimeIst(h.alertCloseTime) : "—",
        confirmTime: h.confirmTime ?? null,
        confirmTimeIst: h.confirmTime != null ? formatTimeIst(h.confirmTime) : "—",
        confirmStatus: h.confirmStatus || "confirmed",
        price: Number(h.close ?? lastPrice ?? 0),
        changePct,
        isAPlus: (h.confirmStatus || "confirmed") === "confirmed" && !!h.isAPlus,
        turnoverPass: tr.status === "pass",
        turnoverWindow: tr.window || null,
        cleared1Pct: !!h.cleared1Pct,
        within1PctCandle: !!h.within1PctCandle,
        emaTouch: !!h.emaTouch,
        candlePct: h.candlePct ?? null,
        nextLevelLabel: h.nextLevelLabel ?? null,
        nextLevelDistPct: h.nextLevelDistPct ?? null,
        score,
        maxScore: 3,
        sectorRank: secMeta?.rank ?? null,
        sectorTotal: secMeta?.total ?? null,
        sectorPolarity: secMeta?.polarity ?? null,
        sectorNetFlowCr: secMeta?.netFlowCr ?? null,
      };
      if (h.side === "BULL") bullish.push(entry);
      else bearish.push(entry);
    }
  }

  const sortNewest = (a, b) =>
    ((b.confirmTime ?? b.alertCloseTime ?? b.closeTime) - (a.confirmTime ?? a.alertCloseTime ?? a.closeTime)) ||
    (Math.abs(b.changePct) - Math.abs(a.changePct));
  bullish.sort(sortNewest);
  bearish.sort(sortNewest);

  return {
    date: date || snap?.sessionDate || "",
    updatedAt: Date.now(),
    bullish,
    bearish,
  };
}
