import test from "node:test";
import assert from "node:assert/strict";
import { analyse } from "../server/engines/market-lab/core/structure.mjs";
import { fvgs, read as smcRead } from "../server/engines/market-lab/core/smc.mjs";
import { EngineRegistry } from "../server/engines/engine-registry.mjs";
import { MarketLabService } from "../server/engines/market-lab/market-lab-service.mjs";
import { MarketHub } from "../server/market-hub.mjs";

function make5mBars(count = 40, start = 100, step = 0.5) {
  const baseSec = Math.floor(Date.UTC(2026, 11, 15, 3, 45, 0) / 1000);
  const out = [];
  for (let i = 0; i < count; i++) {
    const wave = Math.sin(i * 0.8) * 1.6;
    const o = start + i * step + wave;
    const c = o + 0.4;
    const h = Math.max(o, c) + 0.3;
    const l = Math.min(o, c) - 0.25;
    out.push({ t: baseSec + i * 300, o, h, l, c, v: 5000 + i * 100 });
  }
  return out;
}

test("Market Lab structure.analyse and smc.fvgs detect BOS and FVGs", () => {
  const bars = make5mBars(40, 100, 0.6);
  const st = analyse(bars, 2);
  assert.equal(st.bias, "bullish");
  assert.ok(st.events.length > 0);
  assert.ok(st.atr > 0);

  const fvgList = fvgs([
    { t: 1000, o: 100, h: 101, l: 99, c: 100.5, v: 100 },
    { t: 1300, o: 100.5, h: 104, l: 100.5, c: 103.5, v: 200 },
    { t: 1600, o: 103.5, h: 106, l: 102.5, c: 105.5, v: 200 }, // low 102.5 > bar0 high 101
  ]);
  assert.equal(fvgList.length, 1);
  assert.equal(fvgList[0].dir, 1);
  assert.equal(fvgList[0].status, "untouched");
});

test("smc.read computes structure, liquidity, vwap and buyers_pct", () => {
  const bars = make5mBars(35, 100, 0.5);
  const res = smcRead(bars, 2, { pdh: 112, pdl: 98, pdc: 100 });
  assert.ok(res);
  assert.equal(res.bias, "bullish");
  assert.ok(res.vwap > 0);
  assert.ok(res.buyers_pct >= 0 && res.buyers_pct <= 100);
  assert.ok(res.liquidity.swept.some((s) => s.startsWith("PDH")));
});

test("MarketLabService + EngineRegistry + MarketHub rank by displacement", async () => {
  const baseMs = Date.UTC(2026, 11, 15, 3, 45, 0);
  const priorMs = Date.UTC(2026, 11, 14, 3, 45, 0);
  const make1m = (ms, open, step) =>
    Array.from({ length: 180 }, (_, i) => ({
      time: ms + i * 60000,
      open: open + i * step,
      high: open + i * step + 0.4,
      low: open + i * step - 0.3,
      close: open + i * step + 0.2,
      volume: 1000,
    }));

  const fakeMarket = {
    provider: { descriptor: { id: "upstox", name: "Upstox" } },
    historical: {
      list: async () => ["2026-12-14"],
      get: async () => ({
        stocks: [
          { symbol: "INFY", bars: make1m(priorMs, 100, 0.01) },
          { symbol: "SBIN", bars: make1m(priorMs, 100, -0.01) },
        ],
      }),
    },
    snapshot: () => ({
      source: "upstox",
      revision: 5,
      sessionDate: "2026-12-15",
      status: { marketHours: true },
      stocks: [
        {
          symbol: "INFY",
          name: "Infosys",
          sector: "IT",
          previousClose: 100,
          open: 100,
          price: 105,
          bars: make1m(baseMs, 100, 0.03),
        },
        {
          symbol: "SBIN",
          name: "SBI",
          sector: "BANK",
          previousClose: 100,
          open: 100,
          price: 96,
          bars: make1m(baseMs, 100, -0.02),
        },
      ],
    }),
  };

  const hub = new MarketHub({ market: fakeMarket }).bind();
  const marketLab = new MarketLabService({ market: fakeMarket });
  const registry = new EngineRegistry().register(marketLab).bindHub(hub);

  const board = await registry.board("market-lab", { filter: "ALL" });
  assert.equal(board.engine, "market-lab");
  assert.equal(board.stocks.length, 2);
  const infy = board.stocks.find((s) => s.symbol === "INFY");
  const sbin = board.stocks.find((s) => s.symbol === "SBIN");
  assert.equal(infy.side, "bull");
  assert.equal(infy.rank, 1);
  assert.ok(infy.disp > 0);
  assert.equal(sbin.side, "bear");
  assert.equal(sbin.rank, 1);
  assert.ok(sbin.disp < 0);
});
