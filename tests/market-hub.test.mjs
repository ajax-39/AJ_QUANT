import assert from "node:assert/strict";
import test from "node:test";
import { MarketHub } from "../server/market-hub.mjs";
import { MarketService } from "../server/market-service.mjs";

test("MarketHub routes live updates to MarketService, BenchmarkService, and subscribers without duplicate snapshot events", async () => {
  const market = new MarketService({ universe: [["ALPHA", "Alpha", "IT"]] });
  await market.ready;

  const benchmarkBars = [];
  const benchmark = {
    applyLiveBar(bar) {
      benchmarkBars.push(bar);
    },
    setProvider() {},
  };

  const liveFeed = {
    onUpdates: null,
    startedWith: null,
    status() {
      return { connected: true };
    },
    async start(symbols) {
      this.startedWith = symbols;
    },
    stop() {},
  };

  const hub = new MarketHub({ market, benchmark, liveFeed }).bind();

  const tickBatches = [];
  const snapshots = [];
  hub.on("live_ticks", (u) => tickBatches.push(u));
  hub.on("snapshot", (s) => snapshots.push(s));

  await hub.startLiveFeed();
  assert.deepEqual(liveFeed.startedWith, ["ALPHA"]);

  // Simulate NIFTY index bar + stock update via liveFeed.onUpdates
  const niftyBar = { time: 1700000000000, open: 100, high: 101, low: 99, close: 100.5, volume: 0 };
  liveFeed.onUpdates([
    { isIndex: true, symbol: "NIFTY", bar: niftyBar },
  ]);

  assert.equal(benchmarkBars.length, 1);
  assert.equal(tickBatches.length, 1);
  // Snapshot revision 0 emitted once
  assert.equal(snapshots.length, 1);

  // Calling _emitSnapshotIfChanged again without revision change should NOT emit
  hub._emitSnapshotIfChanged();
  assert.equal(snapshots.length, 1);
});

test("MarketHub chains onSnapshotPersist handlers and emits snapshot_persisted", async () => {
  const market = new MarketService({ universe: [["ALPHA", "Alpha", "IT"]] });
  await market.ready;

  const calls = [];
  const hub = new MarketHub({ market }).bind();
  hub.onSnapshotPersist(async (snap) => {
    calls.push(`persist:${snap.revision}`);
  });
  hub.on("snapshot_persisted", (snap) => {
    calls.push(`event:${snap.revision}`);
  });

  await market.persistSnapshot();
  assert.deepEqual(calls, ["persist:0", "event:0"]);
});
