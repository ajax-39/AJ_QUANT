import test from "node:test";
import assert from "node:assert/strict";
import {
  computeMaxMovePct,
  computeStockMoneyFlow,
  computeSectorMoneyFlowSnapshot,
  computeSectorMoneyFlowTimeline,
  SectorFlowService,
} from "../server/sector-flow-service.mjs";
import { computeIntradayMaxMovePct, SnapshotAnalyzer, computeDailyEmaPair } from "../server/replay/snapshot-analyzer.mjs";
import { ensureStockSessionCached, ensureFullSessionCached, getFullSessionBackfillProgress } from "../server/chart-session-cache.mjs";
import { getIndexForSector } from "../server/sector-indices.mjs";
import { computeObCreated } from "../server/alerts/ob-created.mjs";
import { BOOKMARK_TAGS, saveBookmark, getBookmark, isBookmarked, listBookmarks, removeBookmark } from "../public/assets/bookmarks.js";
import { detectSmcObHits, evaluateChartRules, filterSmcObHits, scoreChartOrderBlocks } from "../public/assets/smc-ob.js";
import {
  createFilterState,
  computeStockMaxMovePct,
  computeSectorRankings,
  enrichRowsWithUniversalSignals,
  applyUniversalFilterRows,
  applySectorDirectionSort,
  pickMatchingSmcObHit,
  toggleColumnSort,
  sortNumericRows,
  lookupSectorRankAtTime,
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

  // Verify live sector rankings split Bullish (#1 from left) and Bearish (#1 from right)
  const rankMap = computeSectorRankings([
    { sector: "AUTO", name: "Nifty Auto", netFlowCr: -210 },
    { sector: "FMCG", name: "Nifty FMCG", netFlowCr: -80 },
    { sector: "PHARMA", name: "Nifty Pharma", netFlowCr: 340 },
    { sector: "IT", name: "Nifty IT", netFlowCr: 120 },
  ]);
  assert.equal(rankMap.get("PHARMA").rank, 1);
  assert.equal(rankMap.get("PHARMA").polarity, "bullish");
  assert.equal(rankMap.get("IT").rank, 2);
  assert.equal(rankMap.get("AUTO").rank, 1);
  assert.equal(rankMap.get("AUTO").polarity, "bearish");
  assert.equal(rankMap.get("FMCG").rank, 2);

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

test("evaluateChartRules evaluates closed candles per TF, locks <= 1PM passes, tracks Pending before 1PM, Fail after 1PM, and keeps separate OB >= 1% time", () => {
  // PDH=110, PDL=95, PDC=102 => P=102.33, R1=109.67, R2=117.33
  const bars1m = [];
  for (let i = 0; i < 85; i++) {
    const t = t0 + i * 60_000;
    let open = 104, high = 105, low = 103, close = 104;
    if (i < 30) {
      // 09:15..09:44 => h30 = 109.5, l30 = 103
      open = 105;
      high = i === 10 ? 109.5 : 107;
      low = 103;
      close = 106;
    } else if (i < 40) {
      // 09:45..09:54 (10M bar, closes 09:55): green breakout above h30=109.5 & PDH=110, closes 110.2!
      // On 5M TF: 09:45..09:49 closed below 110 (say 109.2), then 09:50..09:54 closed 110.2 => same 09:55 close;
      // let's make 09:45..09:49 close 110.1 (> PDH on 5M at 09:50 AM!), dip in 09:50..09:54 to 109.4 => so 5M locks 09:50 AM while 10M waits for 10:05 AM!
      if (i < 35) {
        open = 108.5;
        high = 110.4;
        low = 108.4;
        close = 110.1;
      } else {
        open = 110.1;
        high = 110.2;
        low = 108.8;
        close = 109.2;
      }
    } else if (i < 50) {
      // 09:55..10:04 (10M bar, closes 10:05): red candle resting at 109.9..110.2
      open = 110.2;
      high = 110.4;
      low = 109.6;
      close = 109.8;
    } else if (i < 60) {
      // 10:05..10:14 (closes 10:15): strong green candle breaking prev high 110.4 AND PDH=110 to 116.8 (just < R2=117.33 -> 0.45% away < 1%)
      open = 109.8;
      high = 117.0;
      low = 109.7;
      close = 116.8;
    } else if (i < 70) {
      // 10:15..10:24 (closes 10:25): red pullback candle touching R2=117.33
      open = 116.8;
      high = 117.4;
      low = 116.0;
      close = 116.4;
    } else if (i < 80) {
      // 10:25..10:34 (closes 10:35): green OB breaking R2=117.33 to 118.2 (R3=124.67 is 5.47% away -> OB >= 1% passes!)
      open = 116.4;
      high = 118.5;
      low = 116.3;
      close = 118.2;
    } else {
      // Pullback back below PDH after 10:35 -> earlier locks must remain intact!
      open = 108;
      high = 108.5;
      low = 107.5;
      close = 108;
    }
    bars1m.push({ time: t, open, high, low, close, volume: 10000 });
  }

  const dailyEma = computeDailyEmaPair([98, 99, 100, 101, 102, 103, 104, 105, 106, 107], 112);
  assert.equal(dailyEma.bias, "BULL");

  // 1) Pre-1PM live check while 09:45..09:49 5m closed (> PDH) at 09:50 AM, evaluated at 09:52 AM (< 1PM)
  const live5mPre = evaluateChartRules({
    bars1m: bars1m.slice(0, 37), // ends at 09:52 AM
    tfMinutes: 5,
    pdh: 110,
    pdl: 95,
    previousClose: 102,
    direction: "bullish",
    obMode: "smc",
    dailyEma,
    asOfMs: t0 + 37 * 60_000,
  });
  const byKey = (res) => Object.fromEntries(res.rows.map((r) => [r.key, r]));
  const rLive5m = byKey(live5mPre);
  assert.equal(live5mPre.allRulesStatus, "pending");
  assert.equal(live5mPre.allRulesTime, null);
  assert.equal(rLive5m.pdhl.status, "pass");
  assert.equal(rLive5m.pdhl.timeIst, "09:50 AM"); // locked 5M close time
  assert.equal(rLive5m.orb.status, "pass");
  assert.equal(rLive5m.orb.timeIst, "09:50 AM");
  assert.equal(rLive5m.ob.status, "pending"); // before 1 PM and not formed yet -> Pending!
  assert.equal(rLive5m.ema.status, "pass");

  // 2) Full session evaluated on 10M TF: PDHL locks at 10:15 AM (differs from 5M's 09:50 AM!),
  //    1st OB locks at 10:15 AM, and pullback doesn't unlock!
  const res10mFull = evaluateChartRules({
    bars1m,
    tfMinutes: 10,
    pdh: 110,
    pdl: 95,
    previousClose: 102,
    direction: "bullish",
    obMode: "smc",
    dailyEma,
    asOfMs: t0 + 300 * 60_000, // 14:15 PM (past 1:00 PM cutoff)
  });
  const r10m = byKey(res10mFull);
  // Main Rules table keeps only the 4 core rules (PDHL, ORB, OB, Daily EMA)
  assert.deepEqual(
    res10mFull.rows.map((r) => r.key),
    ["pdhl", "orb", "ob", "ema"],
  );
  // All 4 core rules (PDHL 10:15, ORB 10:05, OB 10:15, EMA 10:15) completed at 10:15 AM
  assert.equal(res10mFull.allRulesStatus, "pass");
  assert.equal(res10mFull.allRulesTimeIst, "10:15 AM");
  assert.equal(r10m.pdhl.status, "pass");
  assert.equal(r10m.pdhl.timeIst, "10:15 AM");
  assert.equal(r10m.orb.status, "pass");
  assert.equal(r10m.orb.timeIst, "10:05 AM");
  assert.equal(r10m.ob.status, "pass");
  assert.equal(r10m.ob.timeIst, "10:15 AM");
  assert.equal(r10m.ema.status, "pass");
  assert.equal(r10m.ema.timeIst, "10:15 AM"); // matches 1st OB time

  // OB Score sub-table rates every OB formed <= 1:00 PM on (Next Level >= 1%, Candle <= 1%, EMA Touch)
  const scored10m = scoreChartOrderBlocks({
    bars1m,
    tfMinutes: 10,
    pdh: 110,
    pdl: 95,
    previousClose: 102,
    direction: "bullish",
    asOfMs: t0 + 300 * 60_000,
  });
  assert.equal(scored10m.side, "BULL");
  assert.equal(scored10m.tfMinutes, 10);
  assert.ok(scored10m.items.length >= 2);
  assert.equal(scored10m.items[0].timeIst, "10:15 AM");
  assert.equal(scored10m.items[0].cleared1Pct, false);
  assert.equal(scored10m.items[1].timeIst, "10:35 AM");
  assert.equal(scored10m.items[1].cleared1Pct, true);
  for (const it of scored10m.items) {
    assert.equal(it.maxScore, 3);
    assert.equal(
      it.score,
      (it.cleared1Pct ? 1 : 0) + (it.within1PctCandle ? 1 : 0) + (it.emaTouch ? 1 : 0),
    );
  }

  // 3) Past 1:00 PM when direction is BEAR (EMA bearish alignment fails -> red cross) and breakout didn't occur -> Fail!
  const failRes = evaluateChartRules({
    bars1m,
    tfMinutes: 10,
    pdh: 110,
    pdl: 95,
    previousClose: 102,
    direction: "bearish",
    obMode: "smc",
    dailyEma,
    asOfMs: t0 + 300 * 60_000,
  });
  const rFail = byKey(failRes);
  assert.equal(failRes.allRulesStatus, "fail");
  assert.equal(rFail.pdhl.status, "fail");
  assert.equal(rFail.orb.status, "fail");
  assert.equal(rFail.ob.status, "fail");
  assert.equal(rFail.ema.status, "fail");
});

test("applySectorDirectionSort sorts bullish sectors by % Chg desc and bearish sectors by % Chg asc", () => {
  const sampleStocks = [
    { symbol: "A", changePct: 1.5 },
    { symbol: "B", changePct: 4.8 },
    { symbol: "C", changePct: -3.2 },
    { symbol: "D", changePct: -0.4 },
  ];

  const bullFilter = applySectorDirectionSort(createFilterState(), 250);
  assert.equal(bullFilter.sortKey, "changePct");
  assert.equal(bullFilter.sortDir, "desc");
  assert.deepEqual(
    sortNumericRows(sampleStocks, bullFilter).map((x) => x.symbol),
    ["B", "A", "D", "C"],
  );

  const bearFilter = applySectorDirectionSort(createFilterState(), -180);
  assert.equal(bearFilter.sortKey, "changePct");
  assert.equal(bearFilter.sortDir, "asc");
  assert.deepEqual(
    sortNumericRows(sampleStocks, bearFilter).map((x) => x.symbol),
    ["C", "D", "A", "B"],
  );
});

test("ensureStockSessionCached checks cache first, fetches exact historical date on miss, and stores for reuse", async () => {
  const histDate = "2026-12-07";
  const histT0 = Date.parse(`${histDate}T09:15:00+05:30`);
  const fullBars = Array.from({ length: 375 }, (_, i) => ({
    time: histT0 + i * 60_000,
    open: 1500,
    high: 1510,
    low: 1495,
    close: 1505,
    volume: 10000,
  }));

  const stored = new Map();
  let fetchCalls = 0;
  const mockMarket = {
    universe: [["INFY", "Infosys Ltd", "IT"]],
    snapshot: () => null,
    historical: {
      get: async (d) => stored.get(d) || null,
      save: async (byDate) => {
        for (const [d, stocks] of byDate.entries()) {
          stored.set(d, { sessionDate: d, stocks });
        }
      },
    },
    provider: {
      fetchStockSession: async (def, d) => {
        fetchCalls++;
        assert.equal(d, histDate);
        return {
          stock: {
            symbol: def[0],
            name: def[1],
            sector: def[2],
            sessionDate: d,
            bars: fullBars,
            previousClose: 1490,
            lastCandleAt: fullBars.at(-1).time,
          },
          pdh: 1520,
          pdl: 1480,
          previousClose: 1490,
          dailyCloses: [1480, 1490],
        };
      },
    },
  };

  // First request: cache miss -> fetches via provider and saves to historical store
  const first = await ensureStockSessionCached({ date: histDate, symbol: "INFY", market: mockMarket });
  assert.equal(fetchCalls, 1);
  assert.equal(first.stock.bars.length, 375);
  assert.equal(first.dailyLevels.pdh, 1520);
  assert.ok(stored.has(histDate));

  // Second request: cache hit -> zero provider calls
  const second = await ensureStockSessionCached({ date: histDate, symbol: "INFY", market: mockMarket });
  assert.equal(fetchCalls, 1);
  assert.equal(second.stock.bars.length, 375);
});

test("OB Candle <= 1% and EMA (9/20) Touch defaults are false, detect candlePct/emaTouch, and skip failing 1st OB", () => {
  const def = createFilterState();
  assert.equal(def.obClearance, false);
  assert.equal(def.obMax1Pct, false);
  assert.equal(def.obEmaTouch, false);

  // Build 10M bars where 1st OB is oversized (>1% close vs open) and 2nd OB touches EMA & has <=1% candle
  const bars1m = [];
  for (let i = 0; i < 80; i++) {
    const t = t0 + i * 60_000;
    let open = 100, high = 100.4, low = 99.6, close = 100;
    if (i < 30) {
      // 09:15..09:44 => ORB: h30 = 100.8
      open = 100;
      high = i === 10 ? 100.8 : 100.3;
      low = 99.7;
      close = 100.1;
    } else if (i < 40) {
      // 09:45..09:54 (10M red bar): touches PDH=101
      open = 101.2;
      high = 101.3;
      low = 100.4;
      close = 100.6;
    } else if (i < 50) {
      // 09:55..10:04 (1st OB): huge +2.5% candle (open 100.6 -> close 103.11) => within1PctCandle === false
      open = 100.6;
      high = 103.3;
      low = 100.5;
      close = 103.11;
    } else if (i < 60) {
      // 10:05..10:14 (red pullback candle touching R1/EMA area around 101.2..102.6)
      open = 102.6;
      high = 102.7;
      low = 101.0;
      close = 102.0;
    } else if (i < 70) {
      // 10:15..10:24 (2nd OB): small +0.69% candle (open 102.1 -> close 102.8 > prev high 102.7), low 101.0 touches EMA!
      open = 102.1;
      high = 102.9;
      low = 101.0;
      close = 102.8;
    } else {
      open = 102.8;
      high = 103.0;
      low = 102.5;
      close = 102.9;
    }
    bars1m.push({ time: t, open, high, low, close, volume: 10000 });
  }

  // PDH=101, PDL=99, PDC=100 => R1=101
  const hits = detectSmcObHits({ bars1m, tfMinutes: 10, pdh: 101, pdl: 99, pdc: 100, side: "BULL" });
  assert.equal(hits.length, 2);
  assert.equal(hits[0].within1PctCandle, false);
  assert.ok(hits[0].candlePct > 1.0);
  assert.equal(hits[1].within1PctCandle, true);
  assert.ok(hits[1].candlePct <= 1.0);
  assert.equal(hits[1].emaTouch, true);

  const filteredHits = filterSmcObHits(hits, { obMax1Pct: true, obEmaTouch: true });
  assert.equal(filteredHits.length, 1);
  assert.equal(filteredHits[0].closeTime, hits[1].closeTime);

  const analyzer = new SnapshotAnalyzer({ recorder: { loadDate: () => ({}) } });
  const smcRes = analyzer
    ._computeSmcObBreakouts(new Map([["SMCOK", { pdh: 101, pdl: 99, pdc: 100 }]]), new Map([["SMCOK", bars1m]]), 10)
    .get("SMCOK");
  assert.equal(smcRes.bullHits.length, 2);

  const row = { symbol: "SMCOK", smcObTs: smcRes.bullTs, smcObHits: smcRes.bullHits };
  const picked = pickMatchingSmcObHit(row, createFilterState({ obMax1Pct: true, obEmaTouch: true }));
  assert.equal(picked.ts, hits[1].closeTime);
  assert.deepEqual(
    applyUniversalFilterRows([row], createFilterState({ obMax1Pct: true, obEmaTouch: true })).map((r) => r.symbol),
    ["SMCOK"],
  );
});

test("lookupSectorRankAtTime snaps to latest 5m frame <= OB closeTime and returns directional rank", () => {
  const tBase = Date.UTC(2026, 11, 24, 4, 20, 0); // 09:50 IST
  const timelineEntry = {
    symbolSectorMap: new Map([["TCS", "IT"], ["LT", "INFRA"]]),
    frames: [
      {
        ts: tBase,
        rankMap: computeSectorRankings([
          { sector: "IT", netFlowCr: 300 },
          { sector: "AUTO", netFlowCr: 500 },
          { sector: "INFRA", netFlowCr: -200 },
        ]),
      },
      {
        ts: tBase + 5 * 60_000, // 09:55 IST
        rankMap: computeSectorRankings([
          { sector: "IT", netFlowCr: 750 },
          { sector: "AUTO", netFlowCr: 400 },
          { sector: "INFRA", netFlowCr: -450 },
        ]),
      },
    ],
  };

  // Before first frame -> null
  assert.equal(lookupSectorRankAtTime(timelineEntry, { symbol: "TCS", closeTime: tBase - 60_000 }), null);
  // Exact 09:50 IST frame -> IT is Bullish #2 (behind AUTO)
  const at950 = lookupSectorRankAtTime(timelineEntry, { symbol: "TCS", closeTime: tBase });
  assert.equal(at950.rank, 2);
  assert.equal(at950.polarity, "bullish");
  // At 09:58 IST -> snaps to 09:55 IST frame where IT flipped to Bullish #1
  const at958 = lookupSectorRankAtTime(timelineEntry, { symbol: "TCS", closeTime: tBase + 8 * 60_000 });
  assert.equal(at958.rank, 1);
  assert.equal(at958.polarity, "bullish");
  // Bearish sector rank at 09:55 IST
  const infra955 = lookupSectorRankAtTime(timelineEntry, { symbol: "LT", closeTime: tBase + 5 * 60_000 });
  assert.equal(infra955.rank, 1);
  assert.equal(infra955.polarity, "bearish");
});

test("ensureFullSessionCached checks cache first, backfills missing dates, persists to historical, and avoids refetching", async () => {
  const histDate = "2026-12-10";
  const stored = new Map();
  let fetchCalls = 0;
  const universe = [
    ["RELIANCE", "Reliance", "OIL & GAS"],
    ["TCS", "TCS", "IT"],
  ];
  const mockMarket = {
    universe,
    snapshot: () => null,
    daily: new Map(),
    provider: {
      descriptor: { id: "upstox", name: "Upstox" },
      async fetchStockSession(def) {
        fetchCalls += 1;
        const sym = def[0];
        return {
          stock: {
            symbol: sym,
            name: def[1],
            sector: def[2],
            sessionDate: histDate,
            previousClose: 1000,
            bars: [{ time: Date.parse(`${histDate}T09:15:00+05:30`), open: 1005, high: 1010, low: 1002, close: 1008, volume: 1000 }],
          },
          pdh: 1012,
          pdl: 995,
        };
      },
    },
    historical: {
      async get(date) {
        return stored.get(date) || null;
      },
      async save(groups) {
        for (const [d, rows] of groups) {
          stored.set(d, { sessionDate: d, source: "upstox", stocks: rows });
        }
      },
    },
  };

  assert.equal(getFullSessionBackfillProgress(histDate).status, "idle");

  // 1st call: cache miss -> fetches all symbols and saves to historical
  const first = await ensureFullSessionCached({ date: histDate, market: mockMarket, paceMs: 0 });
  assert.equal(first.cached, false);
  assert.equal(fetchCalls, 2);
  assert.equal(first.snapshot.stocks.length, 2);
  assert.ok(stored.has(histDate));

  // 2nd call: cache hit -> zero provider calls
  const second = await ensureFullSessionCached({ date: histDate, market: mockMarket, paceMs: 0 });
  assert.equal(second.cached, true);
  assert.equal(fetchCalls, 2);
  assert.equal(second.snapshot.stocks.length, 2);
});

test("SectorFlowService.getTimeline auto-backfills missing dates via universal cache without caching empty frames", async () => {
  const histDate = "2026-12-11";
  const stored = new Map();
  let fetchCalls = 0;
  const mockMarket = {
    ready: Promise.resolve(),
    universe: [["TITAN", "Titan", "CONSR DURBL"]],
    snapshot: () => null,
    daily: new Map(),
    provider: {
      descriptor: { id: "upstox", name: "Upstox" },
      async fetchStockSession(def) {
        fetchCalls += 1;
        return {
          stock: {
            symbol: def[0],
            name: def[1],
            sector: def[2],
            sessionDate: histDate,
            previousClose: 3000,
            bars: [
              { time: Date.parse(`${histDate}T09:15:00+05:30`), open: 3000, high: 3010, low: 2995, close: 3005, volume: 5000 },
              { time: Date.parse(`${histDate}T09:20:00+05:30`), open: 3005, high: 3020, low: 3002, close: 3018, volume: 6000 },
            ],
          },
        };
      },
    },
    historical: {
      async list() { return [...stored.keys()]; },
      async get(date) { return stored.get(date) || null; },
      async save(groups) {
        for (const [d, rows] of groups) stored.set(d, { sessionDate: d, source: "upstox", stocks: rows });
      },
    },
  };

  const svc = new SectorFlowService({ market: mockMarket });
  const tl = await svc.getTimeline({ date: histDate });
  assert.equal(fetchCalls, 1);
  assert.ok(tl.frames.length >= 2);
  assert.ok(stored.has(histDate));

  // Subsequent getFlow uses cached historical snapshot with 0 extra provider calls
  const flow = await svc.getFlow({ date: histDate });
  assert.equal(fetchCalls, 1);
  assert.equal(flow.hasData, true);
  assert.ok(flow.availableDates.length >= 1);
});

test("getIndexForSector resolves NIFTY 50 benchmark index for N button chart popups", () => {
  const nifty = getIndexForSector("NIFTY 50");
  assert.ok(nifty);
  assert.equal(nifty.indexSymbol, "^NSEI");
  assert.equal(nifty.instrumentKey, "NSE_INDEX|Nifty 50");
  assert.equal(getIndexForSector("^NSEI")?.sector, "NIFTY 50");
});

test("computeObCreated records multiple unfiltered 10M OBs per stock newest-first with sector rank and score", () => {
  const bars1m = [];
  for (let i = 0; i < 80; i++) {
    const t = t0 + i * 60_000;
    let open = 100, high = 100.4, low = 99.6, close = 100;
    if (i < 30) {
      open = 100; high = i === 10 ? 100.8 : 100.3; low = 99.7; close = 100.1;
    } else if (i < 40) {
      open = 101.2; high = 101.3; low = 100.4; close = 100.9;
    } else if (i < 50) {
      open = 100.9; high = 102.6; low = 100.8; close = 102.5; // 1st OB (oversized >1%)
    } else if (i < 60) {
      open = 102.5; high = 102.7; low = 102.0; close = 102.1;
    } else if (i < 70) {
      open = 102.1; high = 102.9; low = 101.0; close = 102.8; // 2nd OB (<=1% + EMA touch)
    } else {
      open = 102.8; high = 103.0; low = 102.5; close = 102.9;
    }
    bars1m.push({ time: t, open, high, low, close, volume: 10000 });
  }
  const snap = {
    sessionDate: BASE_DAY,
    stocks: [{ symbol: "SMCOK", sector: "IT", pdh: 101, pdl: 99, previousClose: 100, bars: bars1m }],
  };
  const sectorTimeline = {
    frames: [
      { ts: t0 + 45 * 60_000, sectors: [{ sector: "IT", netFlowCr: 500 }] },
      { ts: t0 + 65 * 60_000, sectors: [{ sector: "IT", netFlowCr: 800 }] },
    ],
  };

  const out = computeObCreated({ snap, sectorTimeline, date: BASE_DAY });
  assert.equal(out.bullish.length, 2);
  assert.ok(out.bullish[0].closeTime > out.bullish[1].closeTime); // newest first
  assert.equal(out.bullish[0].sectorRank, 1);
  assert.equal(out.bullish[0].sectorPolarity, "bullish");
  assert.equal(out.bullish[0].maxScore, 3);
});

test("bookmarks store multi-select EQ OB and FnO Scalp tags + remark per symbol+date", () => {
  const mem = new Map();
  const mockStorage = {
    getItem: (k) => mem.get(k) ?? null,
    setItem: (k, v) => mem.set(k, String(v)),
  };
  assert.deepEqual(BOOKMARK_TAGS, ["EQ OB", "FnO Scalp", "Mul lvl Brkout"]);
  assert.equal(isBookmarked("RELIANCE", "2026-12-24", mockStorage), false);

  saveBookmark(
    { symbol: "RELIANCE", date: "2026-12-24", sector: "OIL & GAS", tags: ["EQ OB", "FnO Scalp"], remark: "Clean 10M OB" },
    mockStorage,
  );
  assert.equal(isBookmarked("RELIANCE", "2026-12-24", mockStorage), true);
  assert.equal(isBookmarked("RELIANCE", "2026-12-11", mockStorage), false);

  const got = getBookmark("RELIANCE", "2026-12-24", mockStorage);
  assert.deepEqual(got.tags, ["EQ OB", "FnO Scalp"]);
  assert.equal(got.remark, "Clean 10M OB");
  assert.equal(listBookmarks(mockStorage).length, 1);

  assert.equal(removeBookmark("RELIANCE", "2026-12-24", mockStorage), true);
  assert.equal(isBookmarked("RELIANCE", "2026-12-24", mockStorage), false);
});

test("Alert OB triggers 1m before close on 10M/15M, transitions Pending -> Confirmed/Failed, and handles late Confirm OB", () => {
  const t0 = Date.parse("2026-12-18T03:45:00Z"); // 09:15 IST
  const mk1m = (mins, o, h, l, c) => ({
    time: t0 + mins * 60_000,
    open: o,
    high: h,
    low: l,
    close: c,
    volume: 1000,
  });

  // 09:15-09:45 (30m ORB): H30 = 102, L30 = 99; PDH = 101
  const baseBars = [];
  for (let m = 0; m < 30; m++) {
    baseBars.push(mk1m(m, 100, m === 10 ? 102 : 101, 99, 100));
  }
  // 09:45-09:55 (minutes 30..39): bearish/doji 10m candle? Wait: we need prev 10m candle (09:35-09:45) to be bearish (close<=open)!
  // Let's set minute 20..29 (09:35-09:45) open=101, close=100, high=102, low=99.
  baseBars[20].open = 101;
  baseBars[29].close = 100;

  // Case 1: 09:45-09:54 (minutes 30..38, 9th 1m closes at 09:54) breaks above 102 -> Pending Alert OB
  const formingBars = [...baseBars];
  for (let m = 30; m <= 38; m++) {
    formingBars.push(mk1m(m, m === 30 ? 101.5 : 102.2, 103, 101.5, m === 38 ? 102.8 : 102.2));
  }
  const pendingHits = detectSmcObHits({
    bars1m: formingBars,
    tfMinutes: 10,
    pdh: 101,
    pdl: 98,
    pdc: 100,
    side: "BULL",
    includeAlerts: true,
  });
  assert.equal(pendingHits.length, 1);
  assert.equal(pendingHits[0].confirmStatus, "pending");
  assert.equal(pendingHits[0].alertCloseTime, t0 + 39 * 60_000); // 09:54 IST
  assert.equal(pendingHits[0].confirmTime, null);

  // Case 2: Minute 39 (09:54-09:55) holds above 102 -> Confirmed OB with both Alert OB (09:54) and Confirm OB (09:55)
  const confirmedBars = [...formingBars, mk1m(39, 102.8, 103.2, 102.5, 103.0)];
  const confirmedHits = detectSmcObHits({
    bars1m: confirmedBars,
    tfMinutes: 10,
    pdh: 101,
    pdl: 98,
    pdc: 100,
    side: "BULL",
    includeAlerts: true,
  });
  assert.equal(confirmedHits.length, 1);
  assert.equal(confirmedHits[0].confirmStatus, "confirmed");
  assert.equal(confirmedHits[0].alertCloseTime, t0 + 39 * 60_000);
  assert.equal(confirmedHits[0].confirmTime, t0 + 40 * 60_000);

  // Case 3: Minute 39 drops below 102 -> Alert OB (09:54) + Confirm OB = Failed
  const failedBars = [...formingBars, mk1m(39, 102.8, 102.8, 101.0, 101.2)];
  const failedHits = detectSmcObHits({
    bars1m: failedBars,
    tfMinutes: 10,
    pdh: 101,
    pdl: 98,
    pdc: 100,
    side: "BULL",
    includeAlerts: true,
  });
  assert.equal(failedHits.length, 1);
  assert.equal(failedHits[0].confirmStatus, "failed");
  assert.equal(failedHits[0].alertCloseTime, t0 + 39 * 60_000);
  assert.equal(failedHits[0].confirmTime, null);

  // Case 4: No Alert OB at 09:54 (close=101.8 <= 102), but minute 39 pushes to 102.8 -> Alert OB = null, Confirm OB = 09:55
  const lateBars = [...baseBars];
  for (let m = 30; m <= 38; m++) {
    lateBars.push(mk1m(m, 101.5, 102.0, 101.4, 101.8));
  }
  lateBars.push(mk1m(39, 101.8, 103.0, 101.8, 102.8));
  const lateHits = detectSmcObHits({
    bars1m: lateBars,
    tfMinutes: 10,
    pdh: 101,
    pdl: 98,
    pdc: 100,
    side: "BULL",
    includeAlerts: true,
  });
  assert.equal(lateHits.length, 1);
  assert.equal(lateHits[0].confirmStatus, "confirmed");
  assert.equal(lateHits[0].alertCloseTime, null);
  assert.equal(lateHits[0].confirmTime, t0 + 40 * 60_000);

  // Case 5: 15M Alert OB fires 1m before 10:00 (09:59)
  const bars15Forming = [...baseBars];
  bars15Forming[15].open = 101.5; // 09:30-09:45 15m candle bearish
  bars15Forming[29].close = 100;
  for (let m = 30; m <= 43; m++) {
    bars15Forming.push(mk1m(m, m === 30 ? 101.5 : 102.2, 103, 101.5, m === 43 ? 102.6 : 102.1));
  }
  const hits15m = detectSmcObHits({
    bars1m: bars15Forming,
    tfMinutes: 15,
    pdh: 101,
    pdl: 98,
    pdc: 100,
    side: "BULL",
    includeAlerts: true,
  });
  assert.equal(hits15m.length, 1);
  assert.equal(hits15m[0].confirmStatus, "pending");
  assert.equal(hits15m[0].alertCloseTime, t0 + 44 * 60_000); // 09:59 IST
});
