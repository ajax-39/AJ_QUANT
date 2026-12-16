import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { SnapshotRecorder, ENGINES, ENGINE_METRICS } from "../server/replay/snapshot-recorder.mjs";
import { SnapshotAnalyzer } from "../server/replay/snapshot-analyzer.mjs";
import { createReplayApi } from "../server/replay/replay-api.mjs";
import { EngineRegistry } from "../server/engines/engine-registry.mjs";

function makeMockEngines() {
  const reg = new EngineRegistry();
  for (const id of ENGINES) {
    reg.register({
      id,
      name: id,
      board: (_opts, snap) => ({
        rows: snap.map((s, idx) => ({
          ...s,
          direction: s.change >= 0 ? "bullish" : "bearish",
          rank: idx + 1,
          score: 90 - idx * 10,
          directionStrength: 80,
          efficiency: 0.72,
          relativeVolume: 2.4,
          vwap: s.price - 1,
          strengthScore: 85,
          rupeeFlowCr: 15.2,
          buyPct: 67,
          rvol: 2.1,
          disp: 1.85,
          buyersPct: 64,
        })),
      }),
    });
  }
  return reg;
}

function makeSnap(prices) {
  return [
    { symbol: "RELIANCE", price: prices[0], change: 2.5 },
    { symbol: "TCS", price: prices[1], change: -1.8 },
  ];
}

test("SnapshotRecorder writes 4 separate NDJSON files per day with <=10 metrics and deduplicates minutes", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "snap-rec-"));
  const cfgPath = path.join(tmpDir, "replay.json");
  try {
    const engines = makeMockEngines();
    const rec = new SnapshotRecorder({ dir: tmpDir, configPath: cfgPath, engines });

    // 09:20 IST = 2026-12-16T03:50:00.000Z
    const ts1 = Date.parse("2026-12-16T03:50:00.000Z");
    const r1 = await rec.captureAll({ ts: ts1, snapshot: makeSnap([1300, 3900]) });
    assert.equal(r1.ok, true);
    assert.equal(r1.captured, 4);

    // Duplicate capture in same minute should be skipped when force=false
    const rDup = await rec.captureAll({ ts: ts1 + 15000, snapshot: makeSnap([1301, 3901]) });
    assert.equal(rDup.captured, 0);

    // 09:21 IST
    const ts2 = ts1 + 60000;
    const r2 = await rec.captureAll({ ts: ts2, snapshot: makeSnap([1305, 3890]) });
    assert.equal(r2.captured, 4);

    for (const e of ENGINES) {
      const file = path.join(tmpDir, "2026-12-16", `${e}.jsonl`);
      assert.equal(fs.existsSync(file), true);
      const snaps = rec.loadEngineSnapshots("2026-12-16", e);
      assert.equal(snaps.length, 2);
      assert.ok(Object.keys(snaps[0].stocks[0].m).length <= 10);
      assert.equal(ENGINE_METRICS[e].length, 10);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("createReplayApi serves dates, checkpoint, cross-engine, timeline, and backtest", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "snap-api-"));
  const cfgPath = path.join(tmpDir, "replay.json");
  try {
    const engines = makeMockEngines();
    const rec = new SnapshotRecorder({ dir: tmpDir, configPath: cfgPath, engines });
    const t0 = Date.parse("2026-12-16T03:50:00.000Z"); // 09:20 IST
    for (let i = 0; i < 6; i++) {
      await rec.captureAll({
        ts: t0 + i * 60000,
        snapshot: makeSnap([100 + i * 2, 200 - i * 2]),
      });
    }

    const api = createReplayApi({ engines, snapshotRecorder: rec });
    const callApi = async (method, urlPath, bodyObj = null) => {
      const req = Readable.from(bodyObj ? [Buffer.from(JSON.stringify(bodyObj))] : []);
      req.method = method;
      req.headers = {};
      let status = 200;
      let raw = "";
      const res = {
        writeHead: (s) => { status = s; },
        end: (d) => { raw = d || ""; },
      };
      const url = new URL(`http://localhost${urlPath}`);
      await api(req, res, url);
      return { status, body: raw ? JSON.parse(raw) : {} };
    };

    const datesRes = await callApi("GET", "/api/replay/dates");
    assert.equal(datesRes.status, 200);
    assert.deepEqual(datesRes.body.dates, ["2026-12-16"]);

    const cpRes = await callApi("GET", "/api/replay/checkpoint?date=2026-12-16&engine=orderblock&step=1&topN=5");
    assert.equal(cpRes.status, 200);
    assert.equal(cpRes.body.totalCheckpoints, 6);
    assert.equal(cpRes.body.bullish[0].symbol, "RELIANCE");

    const crossRes = await callApi("GET", "/api/replay/cross-engine?date=2026-12-16&hhmm=09:20&topN=5");
    assert.equal(crossRes.status, 200);
    assert.equal(crossRes.body.confluence.length, 2);
    assert.equal(crossRes.body.confluence[0].count, 4);

    const tlRes = await callApi("GET", "/api/replay/timeline?date=2026-12-16&symbol=RELIANCE&step=1");
    assert.equal(tlRes.status, 200);
    assert.equal(tlRes.body.timeline.length, 6);

    const btRes = await callApi("POST", "/api/replay/backtest", {
      date: "2026-12-16",
      engine: "orderblock",
      topN: 5,
      stepMinutes: 1,
      minConfluence: 2,
    });
    assert.equal(btRes.status, 200);
    assert.ok(btRes.body.summary.totalSignals > 0);
    assert.ok(btRes.body.summary.avg5m > 0);

    // Ensure SnapshotAnalyzer is also directly usable
    const analyzer = new SnapshotAnalyzer(rec);
    assert.equal(analyzer.getSessionMeta("2026-12-16").totalCheckpoints1m, 6);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
