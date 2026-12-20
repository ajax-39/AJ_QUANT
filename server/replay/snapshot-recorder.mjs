import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { exchangeSession, istDate } from "../../public/assets/exchange-calendar.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "../..");

export const DEFAULT_SNAPSHOTS_DIR = path.join(ROOT_DIR, "data", "snapshots");
export const DEFAULT_REPLAY_CONFIG = path.join(
  ROOT_DIR,
  "data",
  "configs",
  "replay.json",
);
export const ENGINES = ["orderblock", "tredye", "blockradar", "market-lab"];

const IST_OFFSET_MS = 19800000;

export const DEFAULT_CONFIG = {
  autoRecord: true,
  intervalMinutes: 1,
  startHour: 9,
  startMinute: 15,
  endHour: 12,
  endMinute: 0,
  retentionDays: 365,
};

/**
 * Per-engine metric definitions (max 10 data points per engine).
 * Used by both SnapshotRecorder (extraction) and Replay Lab UI (Simplified/Detailed + Cross-Engine).
 */
export const ENGINE_METRICS = {
  orderblock: [
    { key: "dirStr", label: "Dir Str", simplified: true, format: "num1" },
    { key: "eff", label: "Eff (ER)", simplified: true, format: "num2" },
    { key: "rvol", label: "Rel Vol", simplified: true, format: "x2" },
    { key: "vwap", label: "VWAP", simplified: false, format: "price" },
    { key: "obLow", label: "OB Low", simplified: false, format: "price" },
    { key: "obHigh", label: "OB High", simplified: false, format: "price" },
    { key: "atr", label: "ATR", simplified: false, format: "num2" },
    { key: "rr", label: "R:R", simplified: false, format: "num1" },
    { key: "choppy", label: "Choppy", simplified: false, format: "bool" },
    { key: "zoneStatus", label: "OB Status", simplified: false, format: "str" },
  ],
  tredye: [
    { key: "flowScore", label: "Flow Score", simplified: true, format: "num1" },
    {
      key: "rupeeFlowCr",
      label: "Rupee Flow Cr",
      simplified: true,
      format: "num2",
    },
    { key: "buyPct", label: "Buy %", simplified: true, format: "pct0" },
    {
      key: "setupScore",
      label: "Setup Score",
      simplified: false,
      format: "num1",
    },
    {
      key: "bookBuyPct",
      label: "Book Buy %",
      simplified: false,
      format: "pct0",
    },
    { key: "agree", label: "Confluence", simplified: false, format: "int" },
    { key: "cvd", label: "CVD", simplified: false, format: "num0" },
    { key: "vwap", label: "VWAP", simplified: false, format: "price" },
    { key: "rvol", label: "Rel Vol", simplified: false, format: "x2" },
    { key: "buildup", label: "Buildup", simplified: false, format: "str" },
  ],
  blockradar: [
    { key: "rvol", label: "Rel Vol", simplified: true, format: "x2" },
    { key: "er", label: "Eff (ER)", simplified: true, format: "num2" },
    {
      key: "zoneStatus",
      label: "Zone Status",
      simplified: true,
      format: "str",
    },
    { key: "vwap", label: "VWAP", simplified: false, format: "price" },
    { key: "htf", label: "HTF", simplified: false, format: "str" },
    { key: "inZone", label: "In Zone", simplified: false, format: "bool" },
    { key: "trap", label: "Trap", simplified: false, format: "str" },
    { key: "oiBuildup", label: "OI Buildup", simplified: false, format: "str" },
    { key: "obCount", label: "OB Count", simplified: false, format: "int" },
    { key: "liqCount", label: "Liq Pools", simplified: false, format: "int" },
  ],
  "market-lab": [
    { key: "disp", label: "Disp (xADR)", simplified: true, format: "num2" },
    { key: "buyersPct", label: "Buyers %", simplified: true, format: "pct0" },
    { key: "structure", label: "Structure", simplified: true, format: "str" },
    {
      key: "fromOpen",
      label: "From Open %",
      simplified: false,
      format: "pct2",
    },
    { key: "vwap", label: "VWAP", simplified: false, format: "price" },
    { key: "regime", label: "Regime", simplified: false, format: "str" },
    { key: "fvgCount", label: "FVG Count", simplified: false, format: "int" },
    { key: "obCount", label: "OB Count", simplified: false, format: "int" },
    { key: "swept", label: "Swept", simplified: false, format: "bool" },
    { key: "atr", label: "ATR", simplified: false, format: "num2" },
  ],
};

function round(val, digits = 2) {
  if (val == null || !Number.isFinite(Number(val))) return null;
  const f = 10 ** digits;
  return Math.round(Number(val) * f) / f;
}

export function formatIstAmPm(ms) {
  const d = new Date(ms + IST_OFFSET_MS);
  let h = d.getUTCHours();
  const m = String(d.getUTCMinutes()).padStart(2, "0");
  const ap = h >= 12 ? "PM" : "AM";
  h = h % 12 || 12;
  return `${String(h).padStart(2, "0")}:${m} ${ap}`;
}

export function formatIstHHMM(ms) {
  const d = new Date(ms + IST_OFFSET_MS);
  const h = String(d.getUTCHours()).padStart(2, "0");
  const m = String(d.getUTCMinutes()).padStart(2, "0");
  return `${h}:${m}`;
}

export function istDateStr(ms) {
  return new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10);
}

export function istMinuteOfDay(ms) {
  const d = new Date(ms + IST_OFFSET_MS);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

export function loadReplayConfig(configPath = DEFAULT_REPLAY_CONFIG) {
  try {
    if (!fs.existsSync(configPath)) return { ...DEFAULT_CONFIG };
    const raw = JSON.parse(fs.readFileSync(configPath, "utf8"));
    return {
      ...DEFAULT_CONFIG,
      ...raw,
      intervalMinutes: 1, // uniform 1m
    };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

export function saveReplayConfig(
  patch = {},
  configPath = DEFAULT_REPLAY_CONFIG,
) {
  const current = loadReplayConfig(configPath);
  const next = {
    ...current,
    ...(patch.autoRecord !== undefined
      ? { autoRecord: Boolean(patch.autoRecord) }
      : {}),
    ...(patch.startHour !== undefined
      ? { startHour: Number(patch.startHour) }
      : {}),
    ...(patch.startMinute !== undefined
      ? { startMinute: Number(patch.startMinute) }
      : {}),
    ...(patch.endHour !== undefined ? { endHour: Number(patch.endHour) } : {}),
    ...(patch.endMinute !== undefined
      ? { endMinute: Number(patch.endMinute) }
      : {}),
    ...(patch.retentionDays !== undefined
      ? { retentionDays: Math.max(1, Number(patch.retentionDays)) }
      : {}),
    intervalMinutes: 1,
  };
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  fs.writeFileSync(configPath, JSON.stringify(next, null, 2), "utf8");
  return next;
}

/**
 * Extracts up to 10 engine-specific calculation data points from a board row.
 */
export function extractEngineMetrics(engineId, row) {
  if (engineId === "orderblock") {
    return {
      dirStr: round(row.directionStrength ?? row.dirStrength, 1),
      eff: round(row.efficiency ?? row.eff, 2),
      rvol: round(row.relativeVolume ?? row.rvol, 2),
      vwap: round(row.vwap, 2),
      obLow: round(row.zone?.low ?? row.obLow, 2),
      obHigh: round(row.zone?.high ?? row.obHigh, 2),
      atr: round(row.atr, 2),
      rr: round(row.rr ?? row.rewardRisk, 1),
      choppy: Boolean(row.choppy),
      zoneStatus: row.zone
        ? "OB Active"
        : row.choppy
          ? "Choppy"
          : "Awaiting OB",
    };
  }
  if (engineId === "tredye") {
    return {
      flowScore: round(row.strengthScore ?? row.flowScore, 1),
      rupeeFlowCr: round(row.rupeeFlowCr, 2),
      buyPct: row.buyPct != null ? Math.round(Number(row.buyPct)) : null,
      setupScore: round(row.setupScore ?? row.score, 1),
      bookBuyPct:
        row.bookBuyPct != null ? Math.round(Number(row.bookBuyPct)) : null,
      agree: row.agree != null ? Number(row.agree) : null,
      cvd: round(row.cvd, 0),
      vwap: round(row.vwap, 2),
      rvol: round(row.relativeVolume ?? row.rvol, 2),
      buildup: row.buildup || "—",
    };
  }
  if (engineId === "blockradar") {
    return {
      rvol: round(row.rvol ?? row.relativeVolume, 2),
      er: round(row.efficiency ?? row.er, 2),
      zoneStatus: row.trap
        ? row.trap.label
        : row.inZone
          ? "In Zone"
          : row.zoneStatus || "—",
      vwap: round(row.vwap, 2),
      htf:
        Array.isArray(row.htfConfluence) && row.htfConfluence.length
          ? row.htfConfluence.join("+")
          : typeof row.htf === "string"
            ? row.htf
            : "None",
      inZone: Boolean(row.inZone),
      trap:
        row.trap?.label || (typeof row.trap === "string" ? row.trap : "None"),
      oiBuildup: row.oiBuildup || row.oiRead || "—",
      obCount: Array.isArray(row.orderBlocks)
        ? row.orderBlocks.length
        : (row.obCount ?? 0),
      liqCount: Array.isArray(row.liquidityPools)
        ? row.liquidityPools.length
        : (row.liqCount ?? 0),
    };
  }
  // market-lab
  return {
    disp: round(row.disp, 2),
    buyersPct: row.buyersPct != null ? Math.round(Number(row.buyersPct)) : null,
    structure: row.structure?.last
      ? `${row.structure.last.type} ${row.structure.last.dir}`
      : typeof row.structure === "string"
        ? row.structure
        : "—",
    fromOpen: round(row.fromOpen, 2),
    vwap: round(row.vwap, 2),
    regime:
      row.regime?.trend || (typeof row.regime === "string" ? row.regime : "—"),
    fvgCount: row.fvgCount ?? (Array.isArray(row.fvgs) ? row.fvgs.length : 0),
    obCount: row.obCount ?? (Array.isArray(row.obs) ? row.obs.length : 0),
    swept: Boolean(row.swept || (row.sweepCount ?? 0) > 0),
    atr: round(row.atr, 2),
  };
}

/**
 * Crash-safe 1-minute snapshot recorder:
 * Stores 4 separate NDJSON (.jsonl) files per trading date under data/snapshots/<YYYY-MM-DD>/<engine>.jsonl.
 */
export class SnapshotRecorder {
  constructor({
    dir = DEFAULT_SNAPSHOTS_DIR,
    configPath = DEFAULT_REPLAY_CONFIG,
    engines = null,
    market = null,
  } = {}) {
    this.dir = dir;
    this.configPath = configPath;
    this.engines = engines;
    this.market = market;
    this.recordedKeys = new Set(); // `${date}|${engine}|${hhmm}`
    this.prevRanks = new Map(); // `${date}|${engine}|${symbol}` -> { side, rank }
    this.lastCaptureAt = null;
    this.lastCaptureError = null;
    this.timer = null;
  }

  getConfig() {
    return loadReplayConfig(this.configPath);
  }

  _engineFilePath(date, engineId) {
    const safeDate = String(date).replace(/[^0-9-]/g, "");
    const safeEngine = ENGINES.includes(engineId) ? engineId : "orderblock";
    return path.join(this.dir, safeDate, `${safeEngine}.jsonl`);
  }

  _hydrateExisting(date, engineId) {
    const filePath = this._engineFilePath(date, engineId);
    if (!fs.existsSync(filePath)) return;
    try {
      const lines = fs
        .readFileSync(filePath, "utf8")
        .split(/\r?\n/)
        .filter(Boolean);
      for (const line of lines) {
        try {
          const parsed = JSON.parse(line);
          if (parsed?.hhmm) {
            this.recordedKeys.add(`${date}|${engineId}|${parsed.hhmm}`);
          }
          if (Array.isArray(parsed?.stocks)) {
            for (const st of parsed.stocks) {
              this.prevRanks.set(`${date}|${engineId}|${st.symbol}`, {
                side: st.side,
                rank: st.rank,
              });
            }
          }
        } catch {
          // Skip partial/corrupted trailing line on crash recovery
        }
      }
    } catch {
      // Ignore read errors
    }
  }

  isWithinWindow(ts, cfg = this.getConfig()) {
    if (!exchangeSession(istDate(ts)).trading) return false;
    const mins = istMinuteOfDay(ts);
    const startMins = (cfg.startHour ?? 9) * 60 + (cfg.startMinute ?? 15);
    const endMins = (cfg.endHour ?? 12) * 60 + (cfg.endMinute ?? 0);
    return mins >= startMins && mins <= endMins;
  }

  /**
   * Starts an exact wall-clock IST 1-minute scheduler that fires at :00 seconds of every minute.
   */
  startScheduler() {
    this.stopScheduler();
    const scheduleNext = () => {
      const now = Date.now();
      const nextMinuteMs = (Math.floor(now / 60000) + 1) * 60000;
      const delay = Math.max(250, nextMinuteMs - now + 150); // +150ms buffer past minute boundary
      this.timer = setTimeout(async () => {
        try {
          const cfg = this.getConfig();
          const tickTs = Math.floor(Date.now() / 60000) * 60000;
          if (cfg.autoRecord && this.isWithinWindow(tickTs, cfg)) {
            await this.captureAll({ ts: tickTs, force: false });
          }
        } catch (err) {
          this.lastCaptureError = err?.message || "Snapshot scheduler error";
        } finally {
          if (this.timer) scheduleNext();
        }
      }, delay);
      this.timer.unref?.();
    };
    scheduleNext();
    return this;
  }

  stopScheduler() {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  /**
   * Captures all 4 engines at the given minute timestamp (or current minute if omitted).
   * When `force` is true (manual capture), overwrites/appends even outside 09:15-12:00 window.
   */
  async captureAll({ ts = Date.now(), snapshot = null, force = false } = {}) {
    if (!this.engines)
      return { ok: false, captured: 0, reason: "No engines registered" };

    const minuteTs = Math.floor(ts / 60000) * 60000;
    const cfg = this.getConfig();
    if (!force && (!cfg.autoRecord || !this.isWithinWindow(minuteTs, cfg))) {
      return { ok: false, captured: 0, reason: "Outside recording window" };
    }

    const rawSnap =
      snapshot || (this.market?.snapshot ? this.market.snapshot() : null);
    const snapObj = Array.isArray(rawSnap) ? { stocks: rawSnap } : rawSnap;
    if (!snapObj || !Array.isArray(snapObj.stocks) || !snapObj.stocks.length) {
      return { ok: false, captured: 0, reason: "Empty market snapshot" };
    }

    const date = istDateStr(minuteTs);
    const hhmm = formatIstHHMM(minuteTs);
    const timeIst = formatIstAmPm(minuteTs);
    let captured = 0;

    for (const engineId of ENGINES) {
      const dedupeKey = `${date}|${engineId}|${hhmm}`;
      if (!this.recordedKeys.has(dedupeKey)) {
        this._hydrateExisting(date, engineId);
      }
      if (!force && this.recordedKeys.has(dedupeKey)) continue;

      const engine = this.engines.get(engineId);
      if (!engine) continue;

      try {
        const board = await engine.board({}, snapObj);
        const rows = board?.rows || board?.stocks || [];
        if (!rows.length) continue;

        const stocks = this._normalizeBoardRows(date, engineId, rows);
        const lineObj = {
          ts: minuteTs,
          hhmm,
          timeIst,
          engine: engineId,
          count: stocks.length,
          stocks,
        };

        const filePath = this._engineFilePath(date, engineId);
        fs.mkdirSync(path.dirname(filePath), { recursive: true });
        fs.appendFileSync(filePath, JSON.stringify(lineObj) + "\n", "utf8");
        this.recordedKeys.add(dedupeKey);
        captured++;
      } catch (err) {
        this.lastCaptureError = `${engineId}: ${err?.message || "capture failed"}`;
      }
    }

    if (captured > 0) {
      this.lastCaptureAt = minuteTs;
      this.lastCaptureError = null;
    }
    return { ok: true, date, hhmm, timeIst, captured };
  }

  _normalizeBoardRows(date, engineId, rows) {
    // Ensure deterministic BULL/BEAR rank ordering
    const bulls = [];
    const bears = [];
    for (const r of rows) {
      const side =
        r.direction === "bearish" || r.side === "BEAR" ? "BEAR" : "BULL";
      if (side === "BULL") bulls.push(r);
      else bears.push(r);
    }

    const sortSide = (list) =>
      list.sort(
        (a, b) =>
          (a.rank > 0 ? a.rank : 9999) - (b.rank > 0 ? b.rank : 9999) ||
          Math.abs(b.score ?? 0) - Math.abs(a.score ?? 0),
      );
    sortSide(bulls);
    sortSide(bears);

    const out = [];
    const processList = (list, side) => {
      list.forEach((r, idx) => {
        const rank = r.rank > 0 ? r.rank : idx + 1;
        const prevKey = `${date}|${engineId}|${r.symbol}`;
        const prev = this.prevRanks.get(prevKey);
        let rankDelta = "NEW";
        if (prev && prev.side === side && prev.rank != null) {
          rankDelta = prev.rank - rank; // positive = moved up
        }
        this.prevRanks.set(prevKey, { side, rank });

        out.push({
          symbol: r.symbol,
          side,
          rank,
          rankDelta,
          score: round(r.score, 2) ?? 0,
          price: round(r.price, 2) ?? 0,
          changePct: round(r.change, 2) ?? 0,
          m: extractEngineMetrics(engineId, r),
        });
      });
    };

    processList(bulls, "BULL");
    processList(bears, "BEAR");
    return out;
  }

  listDates() {
    if (!fs.existsSync(this.dir)) return [];
    return fs
      .readdirSync(this.dir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && /^\d{4}-\d{2}-\d{2}$/.test(d.name))
      .map((d) => d.name)
      .sort()
      .reverse();
  }

  loadEngineSnapshots(date, engineId) {
    const filePath = this._engineFilePath(date, engineId);
    if (!fs.existsSync(filePath)) return [];
    const lines = fs
      .readFileSync(filePath, "utf8")
      .split(/\r?\n/)
      .filter(Boolean);
    const byHhmm = new Map();
    for (const line of lines) {
      try {
        const parsed = JSON.parse(line);
        if (parsed?.hhmm && Array.isArray(parsed.stocks)) {
          byHhmm.set(parsed.hhmm, parsed);
        }
      } catch {
        // Ignore corrupted line
      }
    }
    return [...byHhmm.values()].sort((a, b) => a.ts - b.ts);
  }

  loadDate(date) {
    const data = {};
    for (const engineId of ENGINES) {
      data[engineId] = this.loadEngineSnapshots(date, engineId);
    }
    return data;
  }

  getStorageStats() {
    let bytes = 0;
    let files = 0;
    const dates = this.listDates();
    for (const date of dates) {
      const dirPath = path.join(this.dir, date);
      for (const name of fs.readdirSync(dirPath)) {
        if (!name.endsWith(".jsonl")) continue;
        try {
          bytes += fs.statSync(path.join(dirPath, name)).size;
          files++;
        } catch {
          // ignore
        }
      }
    }
    return {
      bytes,
      mb: Number((bytes / (1024 * 1024)).toFixed(2)),
      files,
      datesCount: dates.length,
    };
  }

  getStatus() {
    const cfg = this.getConfig();
    const dates = this.listDates();
    const latestDate = dates[0] || null;
    const engineCounts = {};
    let latestSnapTs = this.lastCaptureAt;
    if (latestDate) {
      for (const e of ENGINES) {
        const snaps = this.loadEngineSnapshots(latestDate, e);
        engineCounts[e] = snaps.length;
        const last = snaps.at(-1);
        if (last?.ts && (!latestSnapTs || last.ts > latestSnapTs)) {
          latestSnapTs = last.ts;
        }
      }
    }
    return {
      config: cfg,
      isRecordingWindow: this.isWithinWindow(Date.now(), cfg),
      isRecordingActive: Boolean(
        cfg.autoRecord && this.isWithinWindow(Date.now(), cfg),
      ),
      latestDate,
      engineCounts,
      lastCaptureAt: latestSnapTs,
      lastCaptureIst: latestSnapTs ? formatIstAmPm(latestSnapTs) : null,
      lastCaptureError: this.lastCaptureError,
      storage: this.getStorageStats(),
    };
  }
}
