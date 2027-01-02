import test from "node:test";
import assert from "node:assert/strict";
import { computeAjaxRange1D, evaluateRangeRule, mergeLiveDailyBar } from "../public/assets/ajax-range.js";

function makeDailyBars(rows) {
  const base = Date.UTC(2026, 0, 1, 3, 45);
  return rows.map(([open, high, low, close], i) => ({
    time: base + i * 86400000,
    open,
    high,
    low,
    close,
    volume: 100000,
  }));
}

test("computeAjaxRange1D detects consolidation box and breakout", () => {
  // 15 wide bars to establish ATR, followed by 4 tight bars, then a breakout bar
  const wide = Array.from({ length: 15 }, (_, i) => [100, 110, 90, i % 2 ? 105 : 95]);
  const tight = [
    [100, 102, 99, 101],
    [101, 102.5, 99.5, 100.5],
    [100.5, 102, 100, 101],
    [101, 101.8, 100.2, 101.2],
  ];
  const bars = makeDailyBars([...wide, ...tight]);
  const res = computeAjaxRange1D(bars);
  assert.ok(res.boxes.length >= 1, "should detect at least one box");
  assert.ok(res.activeBox, "last box should still be active");
  assert.ok(res.markers.some((m) => m.kind === "start"), "should emit start marker");

  // Add a breakout bar above rTop
  const broken = makeDailyBars([...wide, ...tight, [101.5, 115, 101, 114]]);
  const resBroken = computeAjaxRange1D(broken);
  assert.equal(resBroken.activeBox, null, "breakout should close active box");
  assert.ok(resBroken.markers.some((m) => m.kind === "end"), "should emit end marker");
});

test("computeAjaxRange1D locks activeBox top/bottom to prior closed days when sessionDate is set", () => {
  const wide = Array.from({ length: 15 }, (_, i) => [
    100 + i * 15,
    110 + i * 15,
    95 + i * 15,
    108 + i * 15,
  ]);
  const lastClose = wide.at(-1)[3];
  const tight = [
    [lastClose, lastClose + 2, lastClose - 1, lastClose + 1],
    [lastClose + 1, lastClose + 2.5, lastClose - 0.5, lastClose + 0.5],
    [lastClose + 0.5, lastClose + 2, lastClose, lastClose + 1],
  ];
  const runningToday = [lastClose + 1, lastClose + 10, lastClose - 20, lastClose + 8];
  const priorOnly = makeDailyBars([...wide, ...tight]);
  const bars = makeDailyBars([...wide, ...tight, runningToday]);
  const resPrior = computeAjaxRange1D(priorOnly);
  const res = computeAjaxRange1D(bars, { sessionDate: "2026-01-19" });
  assert.ok(res.activeBox && resPrior.activeBox, "box from prior closed days stays active");
  assert.equal(res.activeBox.top, resPrior.activeBox.top, "running candle high must not change box top");
  assert.equal(res.activeBox.bottom, resPrior.activeBox.bottom, "running candle low must not change box bottom");
  assert.equal(res.activeBox.endTime, bars.at(-1).time, "box extends horizontally across running candle");
});

test("computeAjaxRange1D detects 1D symmetrical triangle", () => {
  const bars = makeDailyBars([
    [100, 110, 95, 102],
    [102, 112, 92, 104], // b3: low 92
    [104, 115, 90, 105], // b2: low 90 < 92
    [105, 112, 93, 106], // b1: high 112 < 115, low 93 > 90, close 106 in [90, 115]
    [106, 110, 96, 104], // b0: high 110 < 112, low 96 > 93, close 104 in [93, 112]
  ]);
  const res = computeAjaxRange1D(bars);
  assert.equal(res.triangles.length, 1);
  assert.equal(res.triangles[0].active, true);
});

test("evaluateRangeRule reports Inside Range, Range Broken with 10m time, and No Range Detected", () => {
  // Trending bars so 3-bar range (~45) > 1.5 * ATR (~15), no premature box
  const wide = Array.from({ length: 15 }, (_, i) => [
    100 + i * 15,
    110 + i * 15,
    95 + i * 15,
    108 + i * 15,
  ]);
  const lastClose = wide.at(-1)[3]; // 318
  const tight = [
    [lastClose, lastClose + 2, lastClose - 1, lastClose + 1],
    [lastClose + 1, lastClose + 2.5, lastClose - 0.5, lastClose + 0.5],
    [lastClose + 0.5, lastClose + 2, lastClose, lastClose + 1],
  ];
  const dailyBars = makeDailyBars([...wide, ...tight]);
  const lastDayMs = dailyBars.at(-1).time;
  const sessionStart = lastDayMs + 86400000; // next day 09:15 IST (03:45 UTC)

  const inside = evaluateRangeRule({
    dailyBars,
    bars1m: [{ time: sessionStart, open: lastClose + 1, high: lastClose + 1.5, low: lastClose + 0.5, close: lastClose + 1 }],
    sessionDate: "2026-01-20",
    asOfMs: sessionStart + 600000,
  });
  assert.equal(inside.status, "inside");
  assert.equal(inside.text, "Inside Range");

  // 10m candle closes above box top (lastClose + 2.5)
  const bars1mBreak = Array.from({ length: 10 }, (_, m) => ({
    time: sessionStart + m * 60000,
    open: lastClose + 1,
    high: lastClose + 6,
    low: lastClose + 0.5,
    close: m === 9 ? lastClose + 5 : lastClose + 1,
  }));
  const broken = evaluateRangeRule({
    dailyBars,
    bars1m: bars1mBreak,
    sessionDate: "2026-01-20",
    asOfMs: sessionStart + 600000,
  });
  assert.equal(broken.status, "broken");
  assert.equal(broken.text, "Range Broken");
  assert.equal(broken.timeIst, "09:25");

  const none = evaluateRangeRule({ dailyBars: [], bars1m: [], sessionDate: "2026-01-20" });
  assert.equal(none.status, "none");
  assert.equal(none.text, "No Range Detected");
});

test("mergeLiveDailyBar updates or appends today's daily candle", () => {
  const dailyBars = makeDailyBars([[100, 105, 98, 102]]);
  const t = dailyBars[0].time + 86400000;
  const merged = mergeLiveDailyBar(dailyBars, {
    sessionDate: "2026-01-02",
    bars: [
      { time: t, open: 102, high: 104, low: 101, close: 103, volume: 500 },
      { time: t + 60000, open: 103, high: 107, low: 102, close: 106, volume: 700 },
    ],
  });
  assert.equal(merged.length, 2);
  assert.equal(merged[1].open, 102);
  assert.equal(merged[1].high, 107);
  assert.equal(merged[1].low, 101);
  assert.equal(merged[1].close, 106);
  assert.equal(merged[1].volume, 1200);
});
