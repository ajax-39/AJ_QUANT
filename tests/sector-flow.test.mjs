import test from "node:test";
import assert from "node:assert/strict";
import {
  computeMaxMovePct,
  computeStockMoneyFlow,
  computeSectorMoneyFlowSnapshot,
  computeSectorMoneyFlowTimeline,
  SectorFlowService,
} from "../server/sector-flow-service.mjs";
import { computeIntradayMaxMovePct, SnapshotAnalyzer } from "../server/replay/snapshot-analyzer.mjs";
import { detectSmcObHits } from "../public/assets/smc-ob.js";
import {
  createFilterState,
  computeStockMaxMovePct,
  computeSectorRankings,
  enrichRowsWithUniversalSignals,
  applyUniversalFilterRows,
  toggleColumnSort,
  sortNumericRows,
} from "../public/assets/universal-table-filter.js";

const BASE_DAY = "2026-12-24";
const t0 = Date.parse(`${BASE_DAY}T09:15:00+05:30`);

test("computeStockMoneyFlow uses 0.5*dayCLV + 0.5*tanh(chg%/1.5) and detects surge", () => {
  const stock = {
    symbol: "HDFCBANK",
    name: "HDFC Bank Ltd",
    previousClose: 1700,
    bars: [
      { time: t0, open: 1700, high: 1715, low: 1698, close: 1705, volume: 100000 },
      { time: t0 + 60_000, open: 1705, high: 1715, low: 1704, close: 1710, volume: 100000 },
      { time: t0 + 300_000, open: 1710, high: 1712, low: 1708, close: 1711, volume: 100000 },
      { time: t0 + 600_000, open: 1711, high: 1711, low: 1680, close: 1682, volume: 1200000 },
    ],
  };

  const res = computeStockMoneyFlow(stock, { sessionOpenMs: t0 });
  assert.equal(res.symbol, "HDFCBANK");
  assert.equal(res.sector, "PVT BANK");
  assert.ok(res.outflowCr > 0);
  assert.ok(res.netFlowCr < 0);
  assert.equal(res.direction, "bearish");
  assert.equal(res.surge, true);
  assert.equal(res.barsCount, 3);
});

test("computeSectorMoneyFlowSnapshot aggregates sectors, breadth, and supports replay cutoff", () => {
  const snapshot = {
    sessionDate: BASE_DAY,
    stocks: [
      {
        symbol: "SBIN",
        previousClose: 800,
        bars: [
          { time: t0, open: 800, high: 810, low: 798, close: 808, volume: 500_000 },
          { time: t0 + 300_000, open: 808, high: 825, low: 807, close: 822, volume: 1_500_000 },
        ],
      },
      {
        symbol: "INFY",
        previousClose: 1900,
        bars: [
          { time: t0, open: 1900, high: 1902, low: 1875, close: 1878, volume: 400_000 },
        ],
      },
    ],
  };

  const full = computeSectorMoneyFlowSnapshot(snapshot);
  assert.equal(full.totalStocks, 2);
  assert.equal(full.summary.advancers, 1);
  assert.equal(full.summary.decliners, 1);
  assert.equal(full.sectors.length, 2);
  assert.equal(full.sectors[0].sector, "PSU BANK");
  assert.equal(full.sectors[1].sector, "IT");
  assert.equal(full.topInflowStocks[0].symbol, "SBIN");
  assert.equal(full.topOutflowStocks[0].symbol, "INFY");

  // Replay cutoff at 09:16 excludes the 09:20 bar
  const replay = computeSectorMoneyFlowSnapshot(snapshot, { at: "09:16" });
  const sbinReplay = replay.sectors.find((s) => s.sector === "PSU BANK");
  const sbinFull = full.sectors.find((s) => s.sector === "PSU BANK");
  assert.ok(sbinReplay.inflowCr < sbinFull.inflowCr);

  // Timeline produces 5-minute interval frames in chronological order
  const timeline = computeSectorMoneyFlowTimeline(snapshot);
  assert.equal(timeline.frames[0].time, "09:15");
  assert.equal(timeline.frames[1].time, "09:20");
  assert.ok(timeline.frames[1].summary.inflowCr > timeline.frames[0].summary.inflowCr);
});

test("SectorFlowService loads historical sessions via historical.get()", async () => {
  const histDate = "2026-12-16";
  const ht0 = Date.parse(`${histDate}T09:15:00+05:30`);
  const mockMarket = {
    ready: Promise.resolve(),
    snapshot: () => ({ sessionDate: BASE_DAY, revision: 1, stocks: [] }),
    status: () => ({ marketOpen: false, sessionDate: BASE_DAY }),
    historical: {
      list: async () => [histDate],
      get: async (d) =>
        d === histDate
          ? {
              sessionDate: histDate,
              stocks: [
                {
                  symbol: "DATAPATTNS",
                  previousClose: 4645,
                  bars: [{ time: ht0, open: 4650, high: 4800, low: 4645, close: 4795, volume: 100000 }],
                },
              ],
            }
          : null,
    },
  };

  const svc = new SectorFlowService({ market: mockMarket });
  const flow = await svc.getFlow({ date: histDate });
  assert.equal(flow.hasData, true);
  assert.equal(flow.totalStocks, 1);
  assert.equal(flow.topInflowStocks[0].symbol, "DATAPATTNS");

  const tl = await svc.getTimeline({ date: histDate });
  assert.equal(tl.sessionDate, histDate);
  assert.equal(tl.frames.length, 1);
  assert.equal(tl.frames[0].topInflowStocks[0].symbol, "DATAPATTNS");
});

test("Option A maxMovePct captures peak reversal move and universal sort/filter handles asc/desc + nulls", () => {
  // Stock rallied +5.0% (100 -> 105) then reversed down -1.5% (low 98.5, close 99) -> Option A Max Move is +5.0%
  assert.equal(computeMaxMovePct(105, 98.5, 100), 5);
  assert.equal(computeIntradayMaxMovePct([{ time: t0, high: 105, low: 98.5, close: 99 }], 100), 5);
  // Stock fell -6.0% (100 -> 94) and only bounced +1.0% (high 101) -> Option A Max Move is -6.0%
  assert.equal(computeMaxMovePct(101, 94, 100), -6);

  const flowRes = computeStockMoneyFlow(
    {
      symbol: "RELIANCE",
      previousClose: 1000,
      bars: [
        { time: t0, open: 1000, high: 1050, low: 995, close: 1040, volume: 100000 },
        { time: t0 + 300_000, open: 1040, high: 1042, low: 988, close: 990, volume: 100000 },
      ],
    },
    { sessionOpenMs: t0 },
  );
  assert.equal(flowRes.changePct, -1);
  assert.equal(flowRes.maxMovePct, 5);
  assert.equal(
    computeStockMaxMovePct({ previousClose: 1000, bars: [{ time: t0, high: 1050, low: 990, close: 990 }] }),
    5,
  );

  // Universal signal enrichment with replay cutoff and filter checks
  const sigMap = new Map([
    [
      "RELIANCE",
      {
        symbol: "RELIANCE",
        pdhlBreakoutTs: t0 + 300_000,
        pdhlBreakoutTimeIst: "09:20 AM",
        smcObTs: t0,
        smcObTimeIst: "09:15 AM",
        orbBreakoutTs: t0 + 600_000,
        orbBreakoutTimeIst: "09:25 AM",
        dailyEmaAligned: true,
      },
    ],
    [
      "INFY",
      {
        symbol: "INFY",
        pdhlBreakoutTs: null,
        smcObTs: t0,
        orbBreakoutTs: null,
        dailyEmaAligned: false,
      },
    ],
  ]);

  const rawRows = [
    { symbol: "RELIANCE", sector: "OIL & GAS", changePct: -1, maxMovePct: 5, netFlowCr: -20 },
    { symbol: "INFY", sector: "IT", changePct: 2.5, maxMovePct: 2.8, netFlowCr: 45 },
    { symbol: "TCS", sector: "IT", changePct: null, maxMovePct: null, netFlowCr: 10 },
  ];

  // Cutoff at t0+300_000 excludes RELIANCE's ORB breakout at t0+600_000
  const enrichedAt300 = enrichRowsWithUniversalSignals(rawRows, sigMap, { cutoffMs: t0 + 300_000 });
  assert.equal(enrichedAt300[0].pdhlBreakoutTs, t0 + 300_000);
  assert.equal(enrichedAt300[0].orbBreakoutTs, null);

  const f = createFilterState({ pdhl: true, ob: true, obMode: "smc", ema: true, emaAlign: "yes" });
  const filtered = applyUniversalFilterRows(
    enrichRowsWithUniversalSignals(rawRows, sigMap),
    f,
  );
  assert.deepEqual(filtered.map((x) => x.symbol), ["RELIANCE"]);

  // Numeric sorting: desc puts highest positive first and keeps nulls last; asc reverses numbers while keeping nulls last
  const sortSt = { sortKey: null, sortDir: "desc" };
  toggleColumnSort(sortSt, "changePct");
  assert.equal(sortSt.sortDir, "desc");
  const desc = sortNumericRows(rawRows, sortSt);
  assert.deepEqual(desc.map((x) => x.symbol), ["INFY", "RELIANCE", "TCS"]);

  toggleColumnSort(sortSt, "changePct");
  assert.equal(sortSt.sortDir, "asc");
  const asc = sortNumericRows(rawRows, sortSt);
  assert.deepEqual(asc.map((x) => x.symbol), ["RELIANCE", "INFY", "TCS"]);
});

test("SMC OB works universally across 1M/5M/10M/15M/30M, default filter smcObTf=10, and sector rankings work", () => {
  // Verify default smcObTf=10 on createFilterState
  assert.equal(createFilterState().smcObTf, 10);

  // Verify live sector rankings sorted desc by netFlowCr with bullish/bearish polarity
  const rankMap = computeSectorRankings([
    { sector: "AUTO", name: "Nifty Auto", netFlowCr: -210 },
    { sector: "PHARMA", name: "Nifty Pharma", netFlowCr: 340 },
    { sector: "IT", name: "Nifty IT", netFlowCr: 120 },
  ]);
  assert.equal(rankMap.get("PHARMA").rank, 1);
  assert.equal(rankMap.get("PHARMA").polarity, "bullish");
  assert.equal(rankMap.get("IT").rank, 2);
  assert.equal(rankMap.get("AUTO").rank, 3);
  assert.equal(rankMap.get("AUTO").polarity, "bearish");

  // Build 1-minute bars from 09:15 to 11:00 that form an OB breakout on 5M and 30M
  const bars1m = [];
  for (let i = 0; i < 105; i++) {
    const t = t0 + i * 60_000;
    let open = 99;
    let high = 100.5;
    let low = 98;
    let close = 99.5;
    if (i < 30) {
      // 09:15..09:44 ORB sets h30 = 101
      open = 98;
      high = i === 10 ? 101 : 100;
      low = 97;
      close = 99.5;
    } else if (i >= 30 && i < 60) {
      // 09:45..10:14: first 5m (30..34) red touching pdh=100 & h30=101; second 5m (35..39) green > 101.2;
      // aggregate 30m (30..59) stays red overall (open 100.8, high 103, close 99.2)
      if (i < 35) {
        open = 100.8;
        high = 101.2;
        low = 99.5;
        close = 99.6;
      } else if (i < 40) {
        open = 99.8;
        high = 103.0;
        low = 99.6;
        close = 102.5;
      } else {
        open = 102.5;
        high = 102.6;
        low = 99.0;
        close = 99.2;
      }
    } else if (i >= 60 && i < 90) {
      // 10:15..10:44 (30M bar #2): opens 99.5, sweeps down to 100.5, closes strong green 104.5 (> prev 30M high 103.0)
      open = 99.5;
      high = 105.0;
      low = 99.4;
      close = 104.5;
    } else {
      open = 104.5;
      high = 105.0;
      low = 104.0;
      close = 104.5;
    }
    bars1m.push({ time: t, open, high, low, close, volume: 10000 });
  }

  for (const tf of [1, 5, 10, 15, 30]) {
    const hits = detectSmcObHits({ bars1m, tfMinutes: tf, pdh: 100, pdl: 90, pdc: 99, side: "BULL" });
    assert.ok(hits.length >= 1, `Expected SMC OB hit on ${tf}M timeframe`);
  }

  const dailyLvls = new Map([["TESTSYM", { pdh: 100, pdl: 90, pdc: 99 }]]);
  const marketBars = new Map([["TESTSYM", bars1m]]);
  const analyzer = new SnapshotAnalyzer({ recorder: { loadDate: () => ({}) } });
  const res5 = analyzer._computeSmcObBreakouts(dailyLvls, marketBars, 5).get("TESTSYM");
  const res30 = analyzer._computeSmcObBreakouts(dailyLvls, marketBars, 30).get("TESTSYM");
  assert.ok(res5?.bullTs > 0);
  assert.ok(res30?.bullTs > 0);
  assert.notEqual(res5.bullTs, res30.bullTs);
});

test("SMC OB Next Level >= 1% filter skips obstructed 1st OB, picks 2nd cleared OB, and ignores 1H ORB before 10:15", () => {
  // PDH=112, PDL=100, PDC=103 => P=105, S1=98.0, S2=93.0
  const bars1m = [];
  for (let i = 0; i < 80; i++) {
    const t = t0 + i * 60_000;
    let open = 101, high = 102, low = 100, close = 101;
    if (i < 30) {
      // 09:15..09:44 => 30M ORB: l30 = 99.5, h30 = 105
      open = 102;
      high = i === 5 ? 105 : 103;
      low = i === 15 ? 99.5 : 100.5;
      close = 101;
    } else if (i < 40) {
      // 09:45..09:54 (10M green bar): touches l30=99.5/pdl=100
      open = 99.4;
      high = 100.4;
      low = 99.2;
      close = 100.1;
    } else if (i < 50) {
      // 09:55..10:04 (closes 10:05): 1st Bearish SMC OB closing 98.6 -> S1=98.0 is only 0.61% below (< 1%)
      open = 100.1;
      high = 100.2;
      low = 98.4;
      close = 98.6;
    } else if (i < 60) {
      // 10:05..10:14 (closes 10:15): bounce candle reaching 97.9 (sets l60 = 97.9)
      open = 98.5;
      high = 99.0;
      low = 97.9;
      close = 98.8;
    } else if (i < 70) {
      // 10:15..10:24 (closes 10:25): 2nd Bearish SMC OB breaks S1 & 1H L down to 96.8 -> S2=93.0 is 3.93% away (>= 1%)
      open = 98.7;
      high = 98.8;
      low = 96.5;
      close = 96.8;
    } else {
      open = 96.8;
      high = 97.0;
      low = 95.0;
      close = 95.5;
    }
    bars1m.push({ time: t, open, high, low, close, volume: 15000 });
  }

  const hits = detectSmcObHits({ bars1m, tfMinutes: 10, pdh: 112, pdl: 100, pdc: 103, side: "BEAR" });
  assert.equal(hits.length, 2);
  assert.equal(hits[0].cleared1Pct, false);
  assert.equal(hits[0].nextLevelLabel, "S1");
  assert.equal(hits[0].nextLevelDistPct, 0.61);
  assert.equal(hits[1].cleared1Pct, true);
  assert.equal(hits[1].nextLevelLabel, "S2");
  assert.equal(hits[1].nextLevelDistPct, 3.93);

  // Verify pre-10:15 OB does NOT see l60 (1H ORB formed later at 10:15):
  // With PDH=120, PDL=100, PDC=104 => P=108, S1=96.0 (2.64% below 98.6), while l60=97.9 (only 0.71% below 98.6).
  const pre1015Hits = detectSmcObHits({ bars1m, tfMinutes: 10, pdh: 120, pdl: 100, pdc: 104, side: "BEAR" });
  assert.equal(pre1015Hits[0].cleared1Pct, true);
  assert.equal(pre1015Hits[0].nextLevelLabel, "S1");

  // Verify SnapshotAnalyzer & universal filter use the 2nd cleared OB timestamp when obClearance=true
  const analyzer = new SnapshotAnalyzer({ recorder: { loadDate: () => ({}) } });
  const smcRes = analyzer
    ._computeSmcObBreakouts(new Map([["BEAR_CLEAR", { pdh: 112, pdl: 100, pdc: 103 }]]), new Map([["BEAR_CLEAR", bars1m]]), 10)
    .get("BEAR_CLEAR");
  assert.equal(smcRes.bearTs, hits[0].closeTime);
  assert.equal(smcRes.bearClearedTs, hits[1].closeTime);

  const filterRows = [
    { symbol: "BEAR_CLEAR", smcObTs: smcRes.bearTs, smcObClearedTs: smcRes.bearClearedTs },
    { symbol: "BLOCKED_ONLY", smcObTs: hits[0].closeTime, smcObClearedTs: null },
  ];
  assert.deepEqual(
    applyUniversalFilterRows(filterRows, createFilterState({ ob: true, obClearance: true })).map((r) => r.symbol),
    ["BEAR_CLEAR"],
  );
});
