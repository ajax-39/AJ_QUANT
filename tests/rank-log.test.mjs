import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { SnapshotRecorder } from "../server/replay/snapshot-recorder.mjs";
import { SnapshotAnalyzer } from "../server/replay/snapshot-analyzer.mjs";
import { EngineRegistry } from "../server/engines/engine-registry.mjs";

test("SnapshotAnalyzer filters 5m steps cleanly from 1m stored snapshots and tracks rank deltas", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "snap-analyzer-"));
  const cfgPath = path.join(tmpDir, "replay.json");
  try {
    const engines = new EngineRegistry();
    let flip = false;
    engines.register({
      id: "orderblock",
      name: "OrderBlock",
      board: (_opts, snap) => {
        const list = flip ? [...snap].reverse() : snap;
        return {
          rows: list.map((s, idx) => ({
            ...s,
            direction: "bullish",
            rank: idx + 1,
            score: 90 - idx * 10,
            relativeVolume: 2.0,
          })),
        };
      },
    });

    const rec = new SnapshotRecorder({ dir: tmpDir, configPath: cfgPath, engines });
    const t0 = Date.parse("2026-12-16T03:45:00.000Z"); // 09:15 IST
    for (let i = 0; i <= 10; i++) {
      flip = i >= 5;
      await rec.captureAll({
        ts: t0 + i * 60000,
        snapshot: [
          { symbol: "INFY", price: 1500 + i, change: 1.5 },
          { symbol: "TCS", price: 3900 + i * 2, change: 2.0 },
        ],
      });
    }

    const analyzer = new SnapshotAnalyzer(rec);
    const cp1m = analyzer.getCheckpoint({ date: "2026-12-16", engine: "orderblock", stepMinutes: 1 });
    assert.equal(cp1m.totalCheckpoints, 11);

    const cp5m = analyzer.getCheckpoint({ date: "2026-12-16", engine: "orderblock", stepMinutes: 5, index: 1 });
    assert.equal(cp5m.totalCheckpoints, 3); // 09:15, 09:20, 09:25
    assert.equal(cp5m.checkpoint.hhmm, "09:20");
    assert.equal(cp5m.bullish[0].symbol, "TCS");
    assert.equal(cp5m.bullish[0].rankDelta, 1); // jumped from #2 to #1
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
