import test from "node:test";
import assert from "node:assert/strict";
import {
  computeStockMoneyFlow,
  computeSectorMoneyFlowSnapshot,
  computeSectorMoneyFlowTimeline,
  SectorFlowService,
} from "../server/sector-flow-service.mjs";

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
