import fs from "node:fs";
import { BoardService } from "../board-service.mjs";
import { TredyeService } from "../engines/tredye/tredye-service.mjs";
import { BlockRadarService } from "../engines/blockradar/blockradar-service.mjs";
import { MarketLabService } from "../engines/market-lab/market-lab-service.mjs";
import { MinuteCandleAggregator } from "../upstox-ws.mjs";
import {
  BaselineRecorder,
  DEFAULT_BASELINES_DIR,
} from "./baseline-recorder.mjs";
import {
  TickRecorder,
  DEFAULT_TAPES_DIR,
  readTapeRows,
} from "./tick-recorder-plain-csv.mjs";
import { buildCheckpoints, buildAuditTable } from "./checkpoint-audit.mjs";

export function extractOrderBlockTop3(boardSnap) {
  if (!boardSnap || !Array.isArray(boardSnap.stocks)) return [];
  const available = boardSnap.stocks.filter((s) => s.analysis?.available);
  const bull = available
    .filter((s) => s.direction === "bullish")
    .sort(
      (a, b) =>
        (a.rank || 999) - (b.rank || 999) || (b.score || 0) - (a.score || 0),
    )
    .slice(0, 3)
    .map((s, i) => ({
      symbol: s.symbol,
      side: "BULL",
      rank: s.rank || i + 1,
      ltp: s.price,
      score: s.score,
    }));
  const bear = available
    .filter((s) => s.direction === "bearish")
    .sort(
      (a, b) =>
        (a.rank || 999) - (b.rank || 999) || (b.score || 0) - (a.score || 0),
    )
    .slice(0, 3)
    .map((s, i) => ({
      symbol: s.symbol,
      side: "BEAR",
      rank: s.rank || i + 1,
      ltp: s.price,
      score: s.score,
    }));
  return [...bull, ...bear];
}

/**
 * Isolated Replay Simulator.
 * Reconstructs 1m OHLCV bars from recorded ticks with strict No Look-Ahead (ts_ms <= T)
 * and executes Orderbook-main's untouched BoardService / engine.js math in an isolated state.
 */
export class TapeSimulator {
  constructor({
    dateStr,
    baselinesDir = DEFAULT_BASELINES_DIR,
    tapesDir = DEFAULT_TAPES_DIR,
    universe = [],
  } = {}) {
    if (!dateStr) throw new Error("dateStr (YYYY-MM-DD) is required");
    this.dateStr = dateStr;
    this.baselinesDir = baselinesDir;
    this.tapesDir = tapesDir;
    this.universeMap = new Map((universe || []).map((d) => [d[0], d]));

    this.baselineEvents = [];
    this.baselineBySymbol = new Map();
    this.rows = [];
    this.checkpoints = buildCheckpoints(dateStr);

    this.aggregator = new MinuteCandleAggregator();
    this.barsBySymbol = new Map();
    this.latestTickBySymbol = new Map();
    this.cursor = 0;
    this.currentCheckpointIdx = -1;
    this.lastBoard = null;
    this.lastSnapshot = null;
    this.tredye = new TredyeService({ market: { provider: { descriptor: { id: "replay", name: "Replay Lab" } }, snapshot: () => this.lastSnapshot } });
    this.blockradar = new BlockRadarService({ market: { provider: { descriptor: { id: "replay", name: "Replay Lab" } }, snapshot: () => this.lastSnapshot } });
    this.marketLab = new MarketLabService({ market: { provider: { descriptor: { id: "replay", name: "Replay Lab" } }, snapshot: () => this.lastSnapshot } });

    const replayMarketStub = {
      provider: { descriptor: { id: "replay", name: "Replay Lab" } },
      snapshot: () => this.lastSnapshot,
    };
    this.boards = new BoardService(replayMarketStub);
    this.tredye = new TredyeService({ market: replayMarketStub });
    this.blockradar = new BlockRadarService({ market: replayMarketStub });
    this.marketLab = new MarketLabService({ market: replayMarketStub });

    this._playTimer = null;
    this._playing = false;
  }

  load() {
    try {
      const baseRec = new BaselineRecorder({ baselinesDir: this.baselinesDir });
      const baseData = baseRec.loadBaseline(this.dateStr);
      this.baselineEvents = Array.isArray(baseData?.events)
        ? baseData.events
        : [];
      this.baselineBySymbol.clear();
      for (const ev of this.baselineEvents) {
        if (ev?.symbol) this.baselineBySymbol.set(ev.symbol.toUpperCase(), ev);
      }

      const tickRec = new TickRecorder({ tapesDir: this.tapesDir });
      const tapePath = tickRec.getFilePath(this.dateStr);

      if (!fs.existsSync(tapePath)) {
        throw new Error(`Tape file not found: ${tapePath}`);
      }

      let loadedRows;
      try {
        loadedRows = readTapeRows(tapePath);
      } catch (gzipError) {
        throw new Error(
          `Failed to decompress tape file: ${gzipError.message}. The file may be corrupted.`,
        );
      }

      if (!Array.isArray(loadedRows) || loadedRows.length === 0) {
        throw new Error(`Tape file contains no valid data rows`);
      }

      loadedRows.sort((a, b) => a.ts_ms - b.ts_ms);
      this.rows = loadedRows;

      this.reset();

      console.log(
        `✓ Loaded replay tape for ${this.dateStr}: ${this.rows.length} ticks, ${this.baselineEvents.length} baseline events`,
      );

      return {
        date: this.dateStr,
        baselineCount: this.baselineEvents.length,
        tickCount: this.rows.length,
        checkpointCount: this.checkpoints.length,
        checkpoints: this.checkpoints,
      };
    } catch (error) {
      console.error(
        `❌ Failed to load replay tape for ${this.dateStr}:`,
        error.message,
      );
      throw error;
    }
  }

  reset() {
    this.pause();
    this.cursor = 0;
    this.currentCheckpointIdx = -1;
    this.aggregator.reset();
    this.barsBySymbol.clear();
    this.latestTickBySymbol.clear();
    this.lastBoard = null;
    this.lastSnapshot = null;
    this.tredye = new TredyeService({ market: { provider: { descriptor: { id: "replay", name: "Replay Lab" } }, snapshot: () => this.lastSnapshot } });
    this.blockradar = new BlockRadarService({ market: { provider: { descriptor: { id: "replay", name: "Replay Lab" } }, snapshot: () => this.lastSnapshot } });
    this.marketLab = new MarketLabService({ market: { provider: { descriptor: { id: "replay", name: "Replay Lab" } }, snapshot: () => this.lastSnapshot } });
  }

  _resolveCheckpointIndex(target) {
    if (typeof target === "number") {
      return Math.max(0, Math.min(this.checkpoints.length - 1, target));
    }
    const str = String(target || "").trim();
    const idx = this.checkpoints.findIndex((c) => c.hhmm === str);
    if (idx === -1) throw new Error(`Unknown checkpoint: ${target}`);
    return idx;
  }

  _ingestTickIntoBars(row) {
    if (!row || !row.symbol || !Number.isFinite(row.ltp) || row.ltp <= 0)
      return;
    if (row.extras?.isIndex) return;
    const sym = String(row.symbol).toUpperCase();
    this.latestTickBySymbol.set(sym, row);
    this.tredye.ingestReplayTick(row);
    this.blockradar.ingestReplayTick(row);

    const bar = this.aggregator.ingest({
      symbol: sym,
      ltp: row.ltp,
      tsMs: row.ts_ms,
      vtt: row.vtt || 0,
    });
    if (!bar) return;

    let bars = this.barsBySymbol.get(sym);
    if (!bars) {
      bars = [];
      this.barsBySymbol.set(sym, bars);
    }
    const last = bars.at(-1);
    const cleanBar = {
      time: bar.time,
      open: bar.open,
      high: bar.high,
      low: bar.low,
      close: bar.close,
      volume: bar.volume,
    };
    if (last && last.time === cleanBar.time) {
      bars[bars.length - 1] = cleanBar;
    } else if (!last || cleanBar.time > last.time) {
      bars.push(cleanBar);
    }
  }

  _buildSnapshot(cp, targetIdx) {
    const stocks = [];
    for (const [sym, bars] of this.barsBySymbol.entries()) {
      if (!bars.length) continue;
      const base = this.baselineBySymbol.get(sym);
      const univ = this.universeMap.get(sym);
      const latestTick = this.latestTickBySymbol.get(sym);
      const previousClose =
        base?.previousClose ??
        base?.pdc ??
        (latestTick?.prev_close > 0 ? latestTick.prev_close : null) ??
        bars[0].open;

      stocks.push({
        symbol: sym,
        name: base?.name || univ?.[1] || sym,
        sector: base?.sector || univ?.[2] || "NSE F&O",
        previousClose,
        averageDailyMove: base?.averageDailyMove ?? null,
        sessionDate: this.dateStr,
        source: "replay",
        adapterVersion: 1,
        bars: bars.slice(),
        fetchedAt: cp.ts_ms,
        providerTimestamp: cp.ts_ms,
      });
    }

    return {
      source: "replay",
      revision: targetIdx + 1,
      sessionDate: this.dateStr,
      stocks,
      status: {
        source: "replay",
        sessionDate: this.dateStr,
        checkpoint: cp.hhmm,
        available: stocks.length,
      },
    };
  }

  async stepTo(target, { window = "day", engine = "orderblock", sort = "SETUP_SCORE", filter = "ALL" } = {}) {
    const targetIdx = this._resolveCheckpointIndex(target);
    const cp = this.checkpoints[targetIdx];

    // Strict No Look-Ahead: stepping backward resets and replays from 09:15
    if (targetIdx < this.currentCheckpointIdx) {
      this.reset();
    }

    let ticksInStep = 0;
    while (
      this.cursor < this.rows.length &&
      this.rows[this.cursor].ts_ms <= cp.ts_ms
    ) {
      this._ingestTickIntoBars(this.rows[this.cursor++]);
      ticksInStep++;
    }

    const snapshot = this._buildSnapshot(cp, targetIdx);
    this.lastSnapshot = snapshot;
    const board =
      engine === "tredye"
        ? await this.tredye.board({ sort, asOf: cp.ts_ms }, snapshot)
        : engine === "blockradar"
          ? await this.blockradar.board({ filter, asOf: cp.ts_ms }, snapshot)
          : engine === "market-lab"
            ? await this.marketLab.board({ filter, asOf: cp.ts_ms }, snapshot)
            : await this.boards.board({ window, asOf: cp.ts_ms }, snapshot);
    this.lastBoard = board;
    this.currentCheckpointIdx = targetIdx;

    return {
      date: this.dateStr,
      checkpoint: cp,
      checkpointIdx: targetIdx,
      totalCheckpoints: this.checkpoints.length,
      ticksProcessed: this.cursor,
      ticksInStep,
      totalTicks: this.rows.length,
      board,
    };
  }

  async detail(symbol, { window = "day" } = {}) {
    if (!this.lastSnapshot || this.currentCheckpointIdx < 0) {
      throw new Error("Step to a checkpoint first.");
    }
    const cp = this.checkpoints[this.currentCheckpointIdx];
    return this.boards.detail(
      symbol,
      { window, asOf: cp.ts_ms },
      this.lastSnapshot,
    );
  }

  async flow({ window = "day" } = {}) {
    if (!this.lastSnapshot || this.currentCheckpointIdx < 0) {
      throw new Error("Step to a checkpoint first.");
    }
    const cp = this.checkpoints[this.currentCheckpointIdx];
    return this.boards.flow({ window, asOf: cp.ts_ms }, this.lastSnapshot);
  }

  play({ speed = 10, onStep = null, onDone = null } = {}) {
    this.pause();
    this._playing = true;
    const clampedSpeed = Math.max(1, Math.min(100, Number(speed || 10)));
    const intervalMs = Math.max(40, Math.round(3000 / clampedSpeed));

    const tickNext = async () => {
      if (!this._playing) return;
      const nextIdx = this.currentCheckpointIdx + 1;
      if (nextIdx >= this.checkpoints.length) {
        this._playing = false;
        if (typeof onDone === "function") onDone();
        return;
      }
      const snap = await this.stepTo(nextIdx);
      if (typeof onStep === "function") onStep(snap);
      if (this._playing) {
        this._playTimer = setTimeout(tickNext, intervalMs);
      }
    };

    this._playTimer = setTimeout(tickNext, 10);
  }

  pause() {
    this._playing = false;
    clearTimeout(this._playTimer);
    this._playTimer = null;
  }

  async runFullDayAudit({ window = "day" } = {}) {
    this.reset();
    const captures = [];

    for (let i = 0; i < this.checkpoints.length; i++) {
      const snap = await this.stepTo(i, { window });
      captures.push({
        hhmm: snap.checkpoint.hhmm,
        ts_ms: snap.checkpoint.ts_ms,
        orderBlockTop3: extractOrderBlockTop3(snap.board),
      });
    }

    return buildAuditTable(captures, this.rows, this.dateStr);
  }
}
