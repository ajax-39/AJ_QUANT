import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { istWallToMs } from "../server/replay/clock.mjs";
import { BaselineRecorder } from "../server/replay/baseline-recorder.mjs";
import {
  TickRecorder,
  readTapeRows,
  CSV_COLUMNS,
} from "../server/replay/tick-recorder-plain-csv.mjs";
import { TapeSimulator } from "../server/replay/tape-simulator.mjs";

function mkTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "ob-replay-test-"));
}

test("BaselineRecorder saves, loads, and lists daily .json.gz baselines", () => {
  const dir = mkTempDir();
  const cfgPath = path.join(dir, "replay.json");
  fs.writeFileSync(
    cfgPath,
    JSON.stringify({ autoRecord: true, retentionDays: 60 }),
  );
  const rec = new BaselineRecorder({ baselinesDir: dir, configPath: cfgPath });

  const events = [
    {
      symbol: "RELIANCE",
      name: "Reliance Industries",
      sector: "Energy",
      previousClose: 1285,
      averageDailyMove: 22.5,
      pdc: 1285,
    },
    {
      symbol: "SBIN",
      name: "State Bank of India",
      sector: "Banking",
      previousClose: 810,
      averageDailyMove: 14.0,
      pdc: 810,
    },
  ];
  const filePath = rec.saveBaseline(events, "2026-12-14");
  assert.ok(filePath && fs.existsSync(filePath));
  assert.deepEqual(rec.listDates(), ["2026-12-14"]);

  const loaded = rec.loadBaseline("2026-12-14");
  assert.equal(loaded.date, "2026-12-14");
  assert.equal(loaded.count, 2);
  assert.equal(loaded.events[0].symbol, "RELIANCE");
  assert.equal(loaded.events[0].previousClose, 1285);
});

test("TickRecorder writes 34-column AJAX_QUANT schema and supports append-safe restarts", async () => {
  const dir = mkTempDir();
  const cfgPath = path.join(dir, "replay.json");
  fs.writeFileSync(
    cfgPath,
    JSON.stringify({ autoRecord: true, retentionDays: 60 }),
  );

  assert.equal(CSV_COLUMNS.length, 34);
  const t1 = istWallToMs(2026, 12, 14, 9, 16, 10);
  const t2 = istWallToMs(2026, 12, 14, 9, 17, 10);
  const afterHours = istWallToMs(2026, 12, 14, 16, 0, 0);

  const rec1 = new TickRecorder({
    tapesDir: dir,
    configPath: cfgPath,
    bufferSize: 10,
    enforceMarketHours: true,
  });
  assert.equal(
    rec1.recordTick({ ts_ms: afterHours, symbol: "RELIANCE", ltp: 1300 }),
    false,
  );
  assert.equal(
    rec1.recordTick({
      ts_ms: t1,
      symbol: "RELIANCE",
      ltp: 1290.5,
      prev_close: 1285,
      open: 1286,
      high: 1291,
      low: 1285,
      vtt: 150000,
      atp: 1288.2,
      oi: 45000000,
      tbq: 12000,
      tsq: 9500,
      oi_base: 44500000,
      depth: {
        buy: [{ price: 1290.4, quantity: 100 }],
        sell: [{ price: 1290.6, quantity: 150 }],
      },
      extras: { tag: "test" },
    }),
    true,
  );
  await rec1.close();

  // Simulate mid-day restart appending to same file
  const rec2 = new TickRecorder({
    tapesDir: dir,
    configPath: cfgPath,
    bufferSize: 10,
    enforceMarketHours: true,
  });
  rec2.recordTick({
    ts_ms: t2,
    symbol: "RELIANCE",
    ltp: 1295.0,
    prev_close: 1285,
    vtt: 220000,
  });
  await rec2.close();

  const rows = readTapeRows(rec2.getFilePath("2026-12-14"));
  assert.equal(rows.length, 2);
  assert.equal(rows[0].symbol, "RELIANCE");
  assert.equal(rows[0].atp, 1288.2);
  assert.equal(rows[0].depth.buy[0].price, 1290.4);
  assert.equal(rows[0].depth.sell[0].quantity, 150);
  assert.equal(rows[0].oi_base, 44500000);
  assert.deepEqual(rows[0].extras, { tag: "test" });
  assert.equal(rows[1].ltp, 1295.0);
});

test("TapeSimulator enforces strict No Look-Ahead and runs BoardService + Full-Day Audit", async () => {
  const dir = mkTempDir();
  const baseDir = path.join(dir, "baselines");
  const tapesDir = path.join(dir, "tapes");
  const cfgPath = path.join(dir, "replay.json");
  fs.writeFileSync(
    cfgPath,
    JSON.stringify({ autoRecord: true, retentionDays: 60 }),
  );

  const dateStr = "2026-12-14";
  const baseRec = new BaselineRecorder({
    baselinesDir: baseDir,
    configPath: cfgPath,
  });
  baseRec.saveBaseline(
    [
      {
        symbol: "RELIANCE",
        name: "Reliance",
        sector: "Energy",
        previousClose: 1280,
        averageDailyMove: 20,
        pdc: 1280,
      },
      {
        symbol: "SBIN",
        name: "SBI",
        sector: "Banking",
        previousClose: 800,
        averageDailyMove: 12,
        pdc: 800,
      },
    ],
    dateStr,
  );

  const tickRec = new TickRecorder({
    tapesDir,
    configPath: cfgPath,
    ignoreAutoRecord: true,
    enforceMarketHours: false,
  });
  // Feed 15 minutes of 1m ticks (09:16..09:30 IST)
  for (let m = 16; m <= 30; m++) {
    const ts = istWallToMs(2026, 12, 14, 9, m, 15);
    tickRec.recordTick({
      ts_ms: ts,
      symbol: "RELIANCE",
      ltp: 1280 + (m - 15) * 1.5,
      prev_close: 1280,
      vtt: (m - 15) * 10000,
    });
    tickRec.recordTick({
      ts_ms: ts,
      symbol: "SBIN",
      ltp: 800 - (m - 15) * 0.8,
      prev_close: 800,
      vtt: (m - 15) * 8000,
    });
  }
  await tickRec.close();

  const sim = new TapeSimulator({ dateStr, baselinesDir: baseDir, tapesDir });
  const meta = sim.load();
  assert.equal(meta.baselineCount, 2);
  assert.equal(meta.tickCount, 30);
  assert.equal(meta.checkpointCount, 75);

  // Step to 09:20:00 (index 0): 09:16..09:19 ticks (8 ticks) are <= 09:20:00; 09:20:15 is excluded (No Look-Ahead)
  const s0 = await sim.stepTo(0);
  assert.equal(s0.checkpoint.hhmm, "09:20");
  assert.equal(s0.ticksProcessed, 8);
  assert.equal(s0.board.stocks.length, 2);

  // Step forward to 09:30:15? At 09:30:00 (index 2), 09:16..09:29 (28 ticks) are visible
  const s2 = await sim.stepTo("09:30");
  assert.equal(s2.ticksProcessed, 28);

  // Step backward to 09:20:00 (index 0): must reset and only show 8 ticks (No Look-Ahead)
  const sBack = await sim.stepTo(0);
  assert.equal(sBack.ticksProcessed, 8);

  // Full-day audit
  const audit = await sim.runFullDayAudit();
  assert.equal(audit.date, dateStr);
  assert.ok(audit.summary.orderblock);
});
