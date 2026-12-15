import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { RankLogRecorder } from "../server/replay/rank-log-recorder.mjs";
import { EngineRegistry } from "../server/engines/engine-registry.mjs";

function makeBars(symbol, basePrice, count = 15, startMs = Date.parse("2026-12-15T03:45:00.000Z")) {
  const bars = [];
  for (let i = 0; i < count; i++) {
    const t = startMs + i * 60000;
    const p = basePrice + i * (symbol === "BULLSTOCK" ? 1.2 : -1.0);
    bars.push({ time: t, open: p - 0.5, high: p + 0.8, low: p - 0.8, close: p, volume: 10000 + i * 500 });
  }
  return bars;
}

function makeSnapshot() {
  const startMs = Date.parse("2026-12-15T03:45:00.000Z"); // 09:15 IST
  return [
    {
      symbol: "BULLSTOCK",
      name: "Bullish Corp",
      sector: "IT",
      previousClose: 100,
      price: 116.8,
      change: 16.8,
      sessionDate: "2026-12-15",
      bars: makeBars("BULLSTOCK", 100, 15, startMs),
      lastCandleAt: startMs + 14 * 60000,
    },
    {
      symbol: "BEARSTOCK",
      name: "Bearish Corp",
      sector: "PHARMA",
      previousClose: 200,
      price: 186,
      change: -7.0,
      sessionDate: "2026-12-15",
      bars: makeBars("BEARSTOCK", 200, 15, startMs),
      lastCandleAt: startMs + 14 * 60000,
    },
  ];
}

test("RankLogRecorder records 5-minute intervals per stock and per engine and reads them back", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rank-log-test-"));
  try {
    const engines = new EngineRegistry();
    engines.register({
      id: "tredye",
      name: "Tredye",
      board: (_opts, snap) => ({
        stocks: snap.map((s, idx) => ({
          ...s,
          direction: s.change >= 0 ? "bullish" : "bearish",
          rank: idx + 1,
          score: 88 - idx * 5,
          rupeeFlowCr: 12.5,
          agree: 4,
          totalChecks: 5,
          buyPct: 68,
        })),
      }),
    });

    const recorder = new RankLogRecorder({
      dir: tmpDir,
      engines,
      market: { snapshot: () => makeSnapshot(), universe: [["BULLSTOCK"], ["BEARSTOCK"]] },
    });

    // 09:20 IST = 2026-12-15T03:50:00.000Z
    const ts920 = Date.parse("2026-12-15T03:50:00.000Z");
    await recorder.recordInterval(makeSnapshot(), ts920);

    const obLog = await recorder.getRankLog({ date: "2026-12-15", engine: "orderblock", symbol: "BULLSTOCK" });
    assert.equal(obLog.source, "recorded");
    assert.equal(obLog.rows.length, 1);
    assert.equal(obLog.rows[0].intervalTime, "09:20 AM");
    assert.equal(obLog.rows[0].symbol, "BULLSTOCK");
    assert.ok(["BULL", "BEAR"].includes(obLog.rows[0].side));
    assert.equal(typeof obLog.rows[0].score, "number");

    const tredyeLog = await recorder.getRankLog({ date: "2026-12-15", engine: "tredye", symbol: "BULLSTOCK" });
    assert.equal(tredyeLog.source, "recorded");
    assert.equal(tredyeLog.rows[0].rank, 1);
    assert.equal(tredyeLog.rows[0].rankDelta, "NEW");
    assert.equal(tredyeLog.rows[0].context.rupeeFlowCr, 12.5);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
