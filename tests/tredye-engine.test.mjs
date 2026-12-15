import test from "node:test";
import assert from "node:assert/strict";
import { AggressorTracker } from "../server/engines/tredye/core/aggressor.mjs";
import {
  evaluateConfluence,
  scoreAndRankUniverse,
} from "../server/engines/tredye/core/flow.mjs";
import { detectOrderBlocks } from "../server/engines/tredye/core/orderblocks.mjs";
import {
  computeSetupScore,
  compareOrderBlockCandidates,
} from "../server/engines/tredye/core/orderblock-ranking.mjs";
import { EngineRegistry } from "../server/engines/engine-registry.mjs";
import { TredyeService } from "../server/engines/tredye/tredye-service.mjs";
import { MarketHub } from "../server/market-hub.mjs";

test("AggressorTracker classifies quote-rule buys and sells", () => {
  const tracker = new AggressorTracker({ minSamples: 2 });
  const baseTs = Date.UTC(2026, 11, 15, 4, 0, 0);

  tracker.update("RELIANCE", { ltp: 1300, vtt: 1000, bid: 1299.5, ask: 1300.5, ts: baseTs });
  tracker.update("RELIANCE", { ltp: 1300.5, vtt: 1500, bid: 1300, ask: 1301, ts: baseTs + 1000 });
  const res = tracker.update("RELIANCE", { ltp: 1301.2, vtt: 2000, bid: 1301, ask: 1301.5, ts: baseTs + 2000 });

  assert.equal(res.buyVol, 1000);
  assert.equal(res.sellVol, 0);
  assert.equal(res.buyPct, 100);
  assert.equal(res.delta, 1000);
  assert.equal(res.reliable, true);
});

test("evaluateConfluence drops missing inputs gracefully without bear bias", () => {
  const res = evaluateConfluence({
    ltp: 105,
    vwap: 100,
    poc: 102,
    cvd: 5000,
    volume: 100000,
    // buy_pct and imb intentionally omitted
  });
  assert.equal(res.n, 3);
  assert.equal(res.bull, 3);
  assert.equal(res.bear, 0);
  assert.equal(res.agree, 3);
  assert.equal(res.side, "BULL");
});

test("scoreAndRankUniverse ranks bullish and bearish stocks and computes strengthScore", () => {
  const stocks = [
    {
      symbol: "INFY",
      sector: "IT",
      ltp: 1850,
      prev: 1800,
      chg_pct: 2.78,
      vwap: 1820,
      poc: 1810,
      buy_pct: 68,
      cvd: 250000,
      volume: 1000000,
      tv: 1850 * 1000000,
      imb: 25,
    },
    {
      symbol: "TCS",
      sector: "IT",
      ltp: 3900,
      prev: 4000,
      chg_pct: -2.5,
      vwap: 3950,
      poc: 3960,
      buy_pct: 32,
      cvd: -200000,
      volume: 800000,
      tv: 3900 * 800000,
      imb: -30,
    },
  ];
  const ranked = scoreAndRankUniverse(stocks);
  assert.equal(ranked.bySymbol.INFY.side, "BULL");
  assert.equal(ranked.bySymbol.INFY.tag, "BULLISH #1");
  assert.ok(ranked.bySymbol.INFY.strengthScore > 70);
  assert.equal(ranked.bySymbol.TCS.side, "BEAR");
  assert.equal(ranked.bySymbol.TCS.tag, "BEARISH #1");
  assert.ok(ranked.bySymbol.TCS.strengthScore > 70);
});

test("detectOrderBlocks finds bullish OB before impulse breakout", () => {
  const base = 1700000000;
  const candles = [
    [base + 0 * 300, 100, 102, 99, 101, 1000],
    [base + 1 * 300, 101, 102, 99.5, 100.5, 1000],
    [base + 2 * 300, 100.5, 101.5, 99, 100, 1000],
    [base + 3 * 300, 100, 101.5, 98.5, 99.5, 1000],
    [base + 4 * 300, 99.5, 101, 98.8, 100, 1000],
    [base + 5 * 300, 100, 101, 98, 98.5, 1500], // down candle (OB)
    [base + 6 * 300, 98.5, 106, 98.5, 105.5, 5000], // impulse breakout above 7-bar high (102)
    [base + 7 * 300, 105.5, 107, 104.5, 106.5, 3000],
  ];
  const obs = detectOrderBlocks(candles);
  assert.ok(obs.length >= 1);
  assert.equal(obs[0].bull, true);
  assert.equal(obs[0].bot, 98);
  assert.equal(obs[0].top, 101);
});

test("computeSetupScore and compareOrderBlockCandidates rank SETUP_SCORE properly", () => {
  const a = {
    side: "BULL",
    agree: 5,
    totalChecks: 5,
    strengthScore: 80,
    chgPct: 3.0,
    rupeeFlowCr: 20,
    bestBullOB: { bull: true, status: "IN_ZONE", distPct: 0, quality: 100, invalidated: false },
  };
  const b = {
    side: "BULL",
    agree: 4,
    totalChecks: 5,
    strengthScore: 70,
    chgPct: 1.0,
    rupeeFlowCr: 10,
    bestBullOB: null,
  };
  assert.ok(computeSetupScore(a, true) > computeSetupScore(b, true));
  assert.ok(compareOrderBlockCandidates(a, b, true, "SETUP_SCORE") < 0);
});

test("EngineRegistry + TredyeService receive MarketHub ticks and compute board", async () => {
  const baseTs = Date.UTC(2026, 11, 15, 4, 0, 0);
  const fakeSnapshot = {
    source: "upstox",
    revision: 7,
    sessionDate: "2026-12-15",
    status: { marketHours: true },
    stocks: [
      {
        symbol: "HDFCBANK",
        name: "HDFC Bank",
        sector: "FINANCIAL SERVICES",
        previousClose: 1700,
        price: 1734,
        high: 1736,
        low: 1698,
        bars: Array.from({ length: 12 }, (_, i) => ({
          time: baseTs + i * 60000,
          open: 1700 + i * 2,
          high: 1703 + i * 2,
          low: 1699 + i * 2,
          close: 1702 + i * 3,
          volume: 10000,
        })),
      },
    ],
  };
  const fakeMarket = {
    snapshot: () => fakeSnapshot,
    overview: () => ({}),
    status: () => ({}),
    provider: { descriptor: { id: "upstox", name: "Upstox" } },
  };

  const hub = new MarketHub({ market: fakeMarket }).bind();
  const tredye = new TredyeService({ market: fakeMarket, minAggressorSamples: 2 });
  const registry = new EngineRegistry().register(tredye).bindHub(hub);

  hub.emit("live_ticks", [
    { symbol: "HDFCBANK", ltp: 1730, vtt: 1000, tbq: 5000, tsq: 2000, depth: { buy: [{ price: 1729.5 }], sell: [{ price: 1730.5 }] }, tsMs: baseTs },
    { symbol: "HDFCBANK", ltp: 1731, vtt: 2000, tbq: 6000, tsq: 2000, depth: { buy: [{ price: 1730.5 }], sell: [{ price: 1731.5 }] }, tsMs: baseTs + 1000 },
    { symbol: "HDFCBANK", ltp: 1734, vtt: 3500, tbq: 7000, tsq: 2000, depth: { buy: [{ price: 1733.5 }], sell: [{ price: 1734.5 }] }, tsMs: baseTs + 2000 },
  ]);

  const board = await registry.board("tredye", { sort: "SETUP_SCORE" });
  assert.equal(board.engine, "tredye");
  assert.equal(board.sort, "SETUP_SCORE");
  assert.equal(board.stocks.length, 1);
  assert.equal(board.stocks[0].symbol, "HDFCBANK");
  assert.equal(board.stocks[0].side, "BULL");
  assert.equal(board.stocks[0].buyPct, 100);
  assert.ok(board.stocks[0].setupScore > 0);
});

test("utilityApi handles GET /api/engines and /api/engines/tredye/board without 404", async () => {
  const { createUtilityApi } = await import("../server/utility-api.mjs");
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const path = await import("node:path");
  const dir = mkdtempSync(path.join(tmpdir(), "ob-tredye-api-"));
  try {
    const baseTs = Date.UTC(2026, 11, 15, 4, 0, 0);
    const fakeMarket = {
      providerId: "upstox",
      provider: { descriptor: { id: "upstox", name: "Upstox" } },
      ready: Promise.resolve(),
      universe: [["RELIANCE", "Reliance Industries", "ENERGY"]],
      snapshot: () => ({
        source: "upstox",
        revision: 1,
        sessionDate: "2026-12-15",
        status: { marketHours: false },
        stocks: [
          {
            symbol: "RELIANCE",
            name: "Reliance Industries",
            sector: "ENERGY",
            previousClose: 1300,
            price: 1320,
            high: 1325,
            low: 1295,
            bars: Array.from({ length: 10 }, (_, i) => ({
              time: baseTs + i * 60000,
              open: 1300 + i,
              high: 1305 + i,
              low: 1298 + i,
              close: 1302 + i * 2,
              volume: 5000,
            })),
          },
        ],
      }),
      overview: () => ({}),
      status: () => ({}),
    };
    const api = createUtilityApi(fakeMarket, dir, {
      authorizeWrite: () => ({ user: { id: "admin", role: "admin" } }),
    });
    const runReq = (urlStr) =>
      new Promise((resolve) => {
        const chunks = [];
        const res = {
          statusCode: 200,
          headers: {},
          writeHead(code, h) {
            this.statusCode = code;
            Object.assign(this.headers, h || {});
          },
          setHeader(k, v) {
            this.headers[k] = v;
          },
          end(buf) {
            if (buf) chunks.push(Buffer.from(buf));
            resolve({
              status: this.statusCode,
              body: JSON.parse(Buffer.concat(chunks).toString("utf8")),
            });
          },
        };
        const req = { method: "GET", url: urlStr, headers: {} };
        api(req, res, new URL(urlStr, "http://localhost")).then((handled) => {
          if (!handled) resolve({ status: 404, body: null });
        });
      });

    const enginesRes = await runReq("/api/engines");
    assert.equal(enginesRes.status, 200);
    assert.ok(enginesRes.body.engines.some((e) => e.id === "tredye"));

    const tredyeRes = await runReq("/api/engines/tredye/board?sort=SETUP_SCORE");
    assert.equal(tredyeRes.status, 200);
    assert.equal(tredyeRes.body.engine, "tredye");
    assert.equal(tredyeRes.body.stocks.length, 1);
    assert.equal(tredyeRes.body.stocks[0].symbol, "RELIANCE");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
