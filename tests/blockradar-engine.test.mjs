import test from "node:test";
import assert from "node:assert/strict";
import { analyze, efficiencyRatio, oiRead } from "../server/engines/blockradar/core/engine.mjs";
import { EngineRegistry } from "../server/engines/engine-registry.mjs";
import { BlockRadarService } from "../server/engines/blockradar/blockradar-service.mjs";
import { MarketHub } from "../server/market-hub.mjs";

function makeCandles(count = 60, startPrice = 100, step = 0.4) {
  const baseSec = Math.floor(Date.UTC(2026, 11, 14, 3, 45, 0) / 1000);
  const out = [];
  for (let i = 0; i < count; i++) {
    const dayOffset = i >= 30 ? 86400 - 30 * 300 : 0;
    const t = baseSec + i * 300 + dayOffset;
    const wave = i % 7 === 0 ? -0.8 : step;
    const o = startPrice + i * step;
    const c = o + wave;
    const h = Math.max(o, c) + 0.6;
    const l = Math.min(o, c) - 0.5;
    out.push({ t, o, h, l, c, v: 10000 + i * 200, oi: 500000 });
  }
  return out;
}

test("BlockRadar efficiencyRatio and oiRead compute exact metrics", () => {
  assert.equal(efficiencyRatio([100, 102, 104, 106]), 1);
  const [oiInfo, comp] = oiRead(2.5, 110000, 100000);
  assert.equal(oiInfo.label, "Long buildup");
  assert.equal(comp, 1);
});

test("BlockRadar analyze() computes bullish bias, 0-100 score, order blocks and liquidity", () => {
  const candles = makeCandles(65, 100, 0.5);
  const res = analyze({
    symbol: "RELIANCE",
    name: "Reliance",
    sector: "ENERGY",
    kind: "stock",
    candles,
    ltp: candles[candles.length - 1].c + 1.5,
    prev_close: candles[29].c,
    oi: 550000,
    oi_base: 500000,
  });

  assert.ok(res);
  assert.equal(res.symbol, "RELIANCE");
  assert.equal(res.bias, "bullish");
  assert.ok(res.score > 0 && res.score <= 100);
  assert.ok(Array.isArray(res.order_blocks));
  assert.ok(Array.isArray(res.liquidity));
});

test("BlockRadarService + EngineRegistry + MarketHub share single stream and stitch history", async () => {
  const baseMs = Date.UTC(2026, 11, 15, 3, 45, 0);
  const priorMs = Date.UTC(2026, 11, 14, 3, 45, 0);
  const priorBars = Array.from({ length: 150 }, (_, i) => ({
    time: priorMs + i * 60000,
    open: 100 + i * 0.05,
    high: 100.6 + i * 0.05,
    low: 99.6 + i * 0.05,
    close: 100.2 + i * 0.05,
    volume: 2000,
  }));
  const todayBars = Array.from({ length: 160 }, (_, i) => ({
    time: baseMs + i * 60000,
    open: 108 + i * 0.1,
    high: 108.8 + i * 0.1,
    low: 107.7 + i * 0.1,
    close: 108.4 + i * 0.1,
    volume: 3000,
  }));

  const fakeMarket = {
    provider: { descriptor: { id: "upstox", name: "Upstox" } },
    historical: {
      list: async () => ["2026-12-14"],
      get: async () => ({ stocks: [{ symbol: "TCS", bars: priorBars }] }),
    },
    snapshot: () => ({
      source: "upstox",
      revision: 3,
      sessionDate: "2026-12-15",
      status: { marketHours: true },
      stocks: [
        {
          symbol: "TCS",
          name: "TCS",
          sector: "IT",
          previousClose: 108,
          price: 125,
          bars: todayBars,
        },
      ],
    }),
  };

  const hub = new MarketHub({ market: fakeMarket }).bind();
  const blockradar = new BlockRadarService({ market: fakeMarket });
  const registry = new EngineRegistry().register(blockradar).bindHub(hub);

  hub.emit("live_ticks", [{ symbol: "TCS", oi: 250000 }]);
  hub.emit("live_ticks", [{ symbol: "TCS", oi: 275000 }]);

  const board = await registry.board("blockradar", { filter: "ALL" });
  assert.equal(board.engine, "blockradar");
  assert.equal(board.stocks.length, 1);
  assert.equal(board.stocks[0].symbol, "TCS");
  assert.equal(board.stocks[0].bias, "bullish");
  assert.equal(board.stocks[0].oiInfo?.label, "Long buildup");
  assert.ok(board.stocks[0].score > 0);
});
