import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { getISTParts, getMarketStatus } from "./clock.mjs";
import {
  loadReplayConfig,
  cleanupOldFiles,
  DEFAULT_REPLAY_CONFIG,
} from "./baseline-recorder.mjs";

const ROOT_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
);
export const DEFAULT_TAPES_DIR = path.join(ROOT_DIR, "data", "replay-tapes");

/**
 * Exact 34-column AJAX_QUANT CSV schema for full forward compatibility across engines.
 */
export const CSV_COLUMNS = [
  "ts_ms",
  "symbol",
  "ltp",
  "prev_close",
  "open",
  "high",
  "low",
  "vtt",
  "atp",
  "oi",
  "tbq",
  "tsq",
  "b1p",
  "b1q",
  "b2p",
  "b2q",
  "b3p",
  "b3q",
  "b4p",
  "b4q",
  "b5p",
  "b5q",
  "a1p",
  "a1q",
  "a2p",
  "a2q",
  "a3p",
  "a3q",
  "a4p",
  "a4q",
  "a5p",
  "a5q",
  "oi_base",
  "extras_json",
];
export const CSV_HEADER = CSV_COLUMNS.join(",");

function numOrZero(val) {
  const n = Number(val);
  return Number.isFinite(n) ? n : 0;
}

function encodeExtras(extras) {
  if (!extras || typeof extras !== "object" || Object.keys(extras).length === 0)
    return "";
  return encodeURIComponent(JSON.stringify(extras));
}

function decodeExtras(raw) {
  if (!raw) return undefined;
  try {
    return JSON.parse(decodeURIComponent(raw));
  } catch {
    return undefined;
  }
}

export function formatTickCsvRow(tick) {
  const buy = Array.isArray(tick.depth?.buy) ? tick.depth.buy : [];
  const sell = Array.isArray(tick.depth?.sell) ? tick.depth.sell : [];
  const sym = String(tick.symbol || "")
    .toUpperCase()
    .replace(/,/g, "");

  const cols = [
    numOrZero(tick.ts_ms),
    sym,
    numOrZero(tick.ltp),
    numOrZero(tick.prev_close),
    numOrZero(tick.open),
    numOrZero(tick.high),
    numOrZero(tick.low),
    numOrZero(tick.vtt),
    numOrZero(tick.atp),
    numOrZero(tick.oi),
    numOrZero(tick.tbq),
    numOrZero(tick.tsq),
  ];

  for (let i = 0; i < 5; i++) {
    cols.push(numOrZero(buy[i]?.price), numOrZero(buy[i]?.quantity));
  }
  for (let i = 0; i < 5; i++) {
    cols.push(numOrZero(sell[i]?.price), numOrZero(sell[i]?.quantity));
  }
  cols.push(numOrZero(tick.oi_base), encodeExtras(tick.extras));
  return cols.join(",");
}

export function buildHeaderIndex(headerLine) {
  const cols = String(headerLine || "")
    .trim()
    .split(",");
  const map = new Map();
  cols.forEach((c, idx) => {
    if (c) map.set(c.trim(), idx);
  });
  return map;
}

export function parseTickCsvRow(line, headerMap = null) {
  const parts = String(line || "")
    .trim()
    .split(",");
  if (parts.length < 32 || parts[0] === "ts_ms") return null;

  const get = (name, fallbackIdx) => {
    const idx = headerMap ? headerMap.get(name) : fallbackIdx;
    return idx !== undefined && idx < parts.length ? parts[idx] : undefined;
  };

  const buy = [];
  const sell = [];
  for (let i = 0; i < 5; i++) {
    const n = i + 1;
    buy.push({
      price: Number(get(`b${n}p`, 12 + i * 2) || 0),
      quantity: Number(get(`b${n}q`, 13 + i * 2) || 0),
    });
    sell.push({
      price: Number(get(`a${n}p`, 22 + i * 2) || 0),
      quantity: Number(get(`a${n}q`, 23 + i * 2) || 0),
    });
  }

  const row = {
    ts_ms: Number(get("ts_ms", 0)),
    symbol: get("symbol", 1),
    ltp: Number(get("ltp", 2)),
    prev_close: Number(get("prev_close", 3)),
    open: Number(get("open", 4)),
    high: Number(get("high", 5)),
    low: Number(get("low", 6)),
    vtt: Number(get("vtt", 7)),
    atp: Number(get("atp", 8)),
    oi: Number(get("oi", 9)),
    tbq: Number(get("tbq", 10)),
    tsq: Number(get("tsq", 11)),
    oi_base: Number(get("oi_base", 32) || 0),
    depth: { buy, sell },
  };
  const extras = decodeExtras(get("extras_json", 33));
  if (extras) row.extras = extras;
  return row;
}

export function readTapeRows(filePath) {
  if (!fs.existsSync(filePath)) return [];
  const rawBuf = fs.readFileSync(filePath);
  if (!rawBuf.length) return [];
  const text =
    rawBuf[0] === 0x1f && rawBuf[1] === 0x8b
      ? zlib.gunzipSync(rawBuf).toString("utf8")
      : rawBuf.toString("utf8");

  const rows = [];
  let headerMap = null;
  for (const line of text.split(/\r?\n/)) {
    if (!line) continue;
    if (line.startsWith("ts_ms,")) {
      headerMap = buildHeaderIndex(line);
      continue;
    }
    const parsed = parseTickCsvRow(line, headerMap);
    if (parsed) rows.push(parsed);
  }
  return rows;
}

/**
 * Streams live Upstox ticks into daily gzipped CSV tapes (data/replay-tapes/YYYY-MM-DD.csv.gz).
 * All I/O errors are caught and stored in `lastError` so live trading/board never breaks.
 */
export class TickRecorder {
  constructor({
    tapesDir = DEFAULT_TAPES_DIR,
    configPath = DEFAULT_REPLAY_CONFIG,
    bufferSize = 200,
    flushIntervalMs = 2000,
    enforceMarketHours = true,
    ignoreAutoRecord = false,
    recordUntilHour = 12, // Record only until 12:00 PM IST
  } = {}) {
    this.tapesDir = tapesDir;
    this.configPath = configPath;
    this.bufferSize = Math.max(1, Number(bufferSize));
    this.flushIntervalMs = Math.max(100, Number(flushIntervalMs));
    this.enforceMarketHours = enforceMarketHours;
    this.ignoreAutoRecord = ignoreAutoRecord;
    this.recordUntilHour = recordUntilHour;

    this.currentDate = null;
    this.gzipStream = null;
    this.fileStream = null;
    this.buffer = [];
    this.flushTimer = null;
    this.recordedCount = 0;
    this.lastTickAt = null;
    this.lastError = null;
    this._closingPromise = null;

    // Recording tracker for gap detection and backfill
    this.tracker = new RecordingTracker();
    this.sessionActive = false;
  }

  getFilePath(dateStr = getISTParts().dateStr) {
    return path.join(this.tapesDir, `${dateStr}.csv.gz`);
  }

  _ensureStream(dateStr) {
    if (this.currentDate === dateStr && this.gzipStream && this.fileStream) {
      return;
    }
    if (this.gzipStream) {
      this._flushBufferToGzip();
      this.gzipStream.end();
      this.gzipStream = null;
      this.fileStream = null;
    }

    fs.mkdirSync(this.tapesDir, { recursive: true });
    const filePath = this.getFilePath(dateStr);
    const exists = fs.existsSync(filePath) && fs.statSync(filePath).size > 0;

    const fileStream = fs.createWriteStream(filePath, {
      flags: exists ? "a" : "w",
    });
    const gzipStream = zlib.createGzip();
    fileStream.on("error", (err) => {
      this.lastError = err.message;
    });
    gzipStream.on("error", (err) => {
      this.lastError = err.message;
    });
    gzipStream.pipe(fileStream);

    this.fileStream = fileStream;
    this.gzipStream = gzipStream;
    this.currentDate = dateStr;

    if (!exists) {
      this.buffer.push(CSV_HEADER);
    }
  }

  recordTick(tick) {
    try {
      if (!tick || !tick.symbol) return false;
      if (!this.ignoreAutoRecord) {
        const cfg = loadReplayConfig(this.configPath);
        if (cfg.autoRecord === false) return false;
      }

      const tsMs = Number(tick.ts_ms) || Date.now();
      if (this.enforceMarketHours) {
        const status = getMarketStatus(new Date(tsMs));
        if (status.phase !== "LIVE") return false;
      }

      const dateStr = getISTParts(new Date(tsMs)).dateStr;
      this._ensureStream(dateStr);
      this.buffer.push(formatTickCsvRow(tick));
      this.recordedCount++;
      this.lastTickAt = tsMs;

      if (this.buffer.length >= this.bufferSize) {
        this.flushBuffer();
      } else if (!this.flushTimer) {
        this.flushTimer = setTimeout(() => {
          this.flushTimer = null;
          this.flushBuffer();
        }, this.flushIntervalMs);
        this.flushTimer.unref?.();
      }
      return true;
    } catch (error) {
      this.lastError = error.message;
      return false;
    }
  }

  /**
   * Adapts UpstoxLiveFeed `updates` array into full 34-column ticks.
   */
  recordUpdates(updates) {
    if (!Array.isArray(updates) || !updates.length) return 0;
    let count = 0;
    for (const u of updates) {
      if (!u || !u.symbol || !Number.isFinite(u.ltp)) continue;
      const tick = {
        ts_ms: u.tsMs || u.receivedAt || Date.now(),
        symbol: u.symbol,
        ltp: u.ltp,
        prev_close: u.prevClose ?? 0,
        open: u.open ?? u.bar?.open ?? u.ltp,
        high: u.high ?? u.bar?.high ?? u.ltp,
        low: u.low ?? u.bar?.low ?? u.ltp,
        vtt: u.vtt ?? 0,
        atp: u.atp ?? 0,
        oi: u.oi ?? 0,
        tbq: u.tbq ?? 0,
        tsq: u.tsq ?? 0,
        oi_base: u.oiBase ?? 0,
        depth: u.depth || { buy: [], sell: [] },
        extras: u.isIndex ? { isIndex: true } : undefined,
      };
      if (this.recordTick(tick)) count++;
    }
    return count;
  }

  _flushBufferToGzip() {
    if (this.buffer.length === 0 || !this.gzipStream) return;
    const chunk = this.buffer.join("\n") + "\n";
    this.buffer.length = 0;
    this.gzipStream.write(chunk);
  }

  flushBuffer() {
    clearTimeout(this.flushTimer);
    this.flushTimer = null;
    try {
      this._flushBufferToGzip();
    } catch (error) {
      this.lastError = error.message;
    }
  }

  async close() {
    if (this._closingPromise) return this._closingPromise;
    this.flushBuffer();
    if (!this.gzipStream || !this.fileStream) return;

    const gz = this.gzipStream;
    const fsStream = this.fileStream;
    this.gzipStream = null;
    this.fileStream = null;
    this.currentDate = null;

    this._closingPromise = new Promise((resolve, reject) => {
      let streamError = null;
      const done = (err) => {
        if (err) streamError = err;
        // Wait for both streams to finish
        setTimeout(() => {
          if (streamError) {
            this.lastError = `Stream close error: ${streamError.message}`;
            reject(streamError);
          } else {
            resolve();
          }
        }, 100);
      };

      fsStream.once("finish", () => done());
      fsStream.once("error", (err) => done(err));
      gz.once("error", (err) => done(err));

      // Ensure gzip is properly finalized before closing
      gz.end(() => {
        console.log(
          `✓ Tape recording closed successfully for ${this.currentDate || "unknown date"}`,
        );
      });
    }).finally(() => {
      this._closingPromise = null;
    });

    return this._closingPromise;
  }

  listDates() {
    if (!fs.existsSync(this.tapesDir)) return [];
    return fs
      .readdirSync(this.tapesDir)
      .filter((f) => /^\d{4}-\d{2}-\d{2}\.csv\.gz$/.test(f))
      .map((f) => f.slice(0, 10))
      .sort()
      .reverse();
  }

  cleanup(retentionDays, nowMs = Date.now()) {
    const days =
      retentionDays ?? loadReplayConfig(this.configPath).retentionDays ?? 60;
    return cleanupOldFiles(this.tapesDir, days, ".csv.gz", nowMs);
  }

  status() {
    const cfg = loadReplayConfig(this.configPath);
    const currentStatus = this.currentDate
      ? this.tracker.getStatus(this.currentDate)
      : null;

    return {
      autoRecord: cfg.autoRecord !== false,
      retentionDays: cfg.retentionDays ?? 60,
      recordUntilHour: this.recordUntilHour,
      currentDate: this.currentDate,
      sessionActive: this.sessionActive,
      recordedCount: this.recordedCount,
      lastTickAt: this.lastTickAt,
      lastError: this.lastError,
      tapesCount: this.listDates().length,
      currentSession: currentStatus,
    };
  }

  /**
   * Get recording tracker for gap analysis
   */
  getTracker() {
    return this.tracker;
  }
}
