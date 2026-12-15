import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { rankStocks } from "../../public/assets/engine.js";
import { TapeSimulator } from "./tape-simulator.mjs";
import { DEFAULT_BASELINES_DIR } from "./baseline-recorder.mjs";
import { DEFAULT_TAPES_DIR } from "./tick-recorder-plain-csv.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_RANK_LOGS_DIR = path.resolve(
  __dirname,
  "../../data/rank-logs",
);

const IST_OFFSET_MS = 19800000;
const ENGINES = ["orderblock", "tredye", "blockradar", "market-lab"];

function formatIstAmPm(ms) {
  const d = new Date(ms + IST_OFFSET_MS);
  let h = d.getUTCHours();
  const m = String(d.getUTCMinutes()).padStart(2, "0");
  const ap = h >= 12 ? "PM" : "AM";
  h = h % 12 || 12;
  return `${String(h).padStart(2, "0")}:${m} ${ap}`;
}

function istMinuteOfDay(ms) {
  const d = new Date(ms + IST_OFFSET_MS);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

function istDateStr(ms) {
  return new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10);
}

function engineBasis(engineId) {
  if (engineId === "orderblock") return "Conviction (0-99)";
  if (engineId === "tredye") return "Setup Score";
  if (engineId === "blockradar") return "BlockRadar Score (0-100)";
  return "Displacement (xADR)";
}

function buildContext(engineId, s) {
  if (engineId === "orderblock") {
    return {
      zone: s.zone ? `${Number(s.zone.low).toFixed(1)}-${Number(s.zone.high).toFixed(1)}` : "None",
      signal: s.zone ? "OB Active" : s.choppy ? "Choppy" : "Awaiting OB",
      rvol: s.relativeVolume != null ? Number(Number(s.relativeVolume).toFixed(2)) : null,
    };
  }
  if (engineId === "tredye") {
    return {
      rupeeFlowCr: s.rupeeFlowCr != null ? Number(Number(s.rupeeFlowCr).toFixed(2)) : null,
      confluence: `${s.agree ?? 0}/${s.totalChecks ?? 5}`,
      buyPct: s.buyPct != null ? Math.round(s.buyPct) : null,
    };
  }
  if (engineId === "blockradar") {
    return {
      rvol: s.rvol != null ? Number(Number(s.rvol).toFixed(2)) : null,
      er: s.efficiency != null ? Number(Number(s.efficiency).toFixed(2)) : null,
      htf: Array.isArray(s.htfConfluence) && s.htfConfluence.length ? s.htfConfluence.join("+") : "None",
      status: s.trap ? s.trap.label : s.inZone ? "In Zone" : s.zoneStatus || "—",
    };
  }
  return {
    disp: s.disp != null ? Number(Number(s.disp).toFixed(2)) : null,
    structure: s.structure?.last ? `${s.structure.last.type} ${s.structure.last.dir}` : "—",
    regime: s.regime?.trend || "—",
    fvgCount: s.fvgCount || 0,
  };
}

function toLogRow(engineId, s, ts, prevEntry) {
  const side = s.direction === "bullish" ? "BULL" : "BEAR";
  const rank = s.rank > 0 ? s.rank : null;
  let rankDelta = null;
  if (rank != null) {
    if (!prevEntry || prevEntry.rank == null || prevEntry.side !== side) {
      rankDelta = "NEW";
    } else {
      rankDelta = prevEntry.rank - rank; // positive = moved up (e.g. #5 -> #2 = +3)
    }
  }
  return {
    intervalTime: formatIstAmPm(ts),
    timestamp: ts,
    symbol: s.symbol,
    side,
    rank,
    rankDelta,
    changePct: Number((s.change ?? 0).toFixed(2)),
    score: Number((s.score ?? 0).toFixed(2)),
    basis: engineBasis(engineId),
    price: Number((s.price ?? 0).toFixed(2)),
    vwap: s.vwap != null ? Number(Number(s.vwap).toFixed(2)) : null,
    context: buildContext(engineId, s),
  };
}

function sliceSnapshotAt(snapshot, cutoffMs) {
  const sliced = [];
  for (const s of snapshot) {
    const bars = (s.bars || []).filter((b) => b.time <= cutoffMs);
    if (!bars.length) continue;
    const last = bars[bars.length - 1];
    const prev = Number(s.previousClose) || bars[0].open;
    const chg = prev > 0 ? ((last.close - prev) / prev) * 100 : 0;
    sliced.push({
      ...s,
      bars,
      price: last.close,
      change: chg,
      changeValue: last.close - prev,
      lastCandleAt: last.time,
    });
  }
  return sliced;
}

export class RankLogRecorder {
  constructor({
    dir = DEFAULT_RANK_LOGS_DIR,
    tapesDir = DEFAULT_TAPES_DIR,
    baselinesDir = DEFAULT_BASELINES_DIR,
    engines = null,
    market = null,
  } = {}) {
    this.dir = dir;
    this.tapesDir = tapesDir;
    this.baselinesDir = baselinesDir;
    this.engines = engines;
    this.market = market;
    this.recordedIntervals = new Set(); // `${date}|${engine}|${hhmm}`
    this.prevRanks = new Map(); // `${date}|${engine}|${symbol}` -> { side, rank }
  }

  _filePath(date, engine, symbol) {
    const safeSym = String(symbol).replace(/[^A-Z0-9&._-]/gi, "");
    const safeEng = ENGINES.includes(engine) ? engine : "orderblock";
    return path.join(this.dir, date, safeEng, `${safeSym}.json`);
  }

  _readLogFile(filePath) {
    if (!fs.existsSync(filePath)) return null;
    try {
      return JSON.parse(fs.readFileSync(filePath, "utf8"));
    } catch {
      return null;
    }
  }

  _writeLogFile(filePath, payload) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(payload, null, 2));
  }

  async _scoreSnapshotForEngine(engineId, snapshot) {
    if (engineId === "orderblock") {
      return rankStocks(snapshot);
    }
    if (this.engines && this.engines.get(engineId)) {
      const board = await this.engines.board(
        engineId,
        engineId === "tredye" ? { sort: "SETUP_SCORE" } : { filter: "ALL" },
        snapshot,
      );
      return board?.stocks || [];
    }
    return [];
  }

  /**
   * Called when live market reaches a 5-minute IST boundary (09:20..15:30).
   */
  async recordInterval(snapshot, timestampMs) {
    if (!Array.isArray(snapshot) || !snapshot.length) return;
    const minOfDay = istMinuteOfDay(timestampMs);
    if (minOfDay < 560 || minOfDay > 930 || minOfDay % 5 !== 0) return;
    const date = istDateStr(timestampMs);
    const intervalKeyBase = `${date}|${minOfDay}`;

    for (const engineId of ENGINES) {
      const key = `${intervalKeyBase}|${engineId}`;
      if (this.recordedIntervals.has(key)) continue;
      this.recordedIntervals.add(key);

      let stocks;
      try {
        stocks = await this._scoreSnapshotForEngine(engineId, snapshot);
      } catch {
        continue;
      }
      for (const s of stocks) {
        const prevKey = `${date}|${engineId}|${s.symbol}`;
        const prevEntry = this.prevRanks.get(prevKey) || null;
        const row = toLogRow(engineId, s, timestampMs, prevEntry);
        this.prevRanks.set(prevKey, { side: row.side, rank: row.rank });

        const fp = this._filePath(date, engineId, s.symbol);
        const existing = this._readLogFile(fp) || {
          date,
          engine: engineId,
          symbol: s.symbol,
          rows: [],
        };
        const idx = existing.rows.findIndex((r) => r.timestamp === timestampMs);
        if (idx >= 0) existing.rows[idx] = row;
        else {
          existing.rows.push(row);
          existing.rows.sort((a, b) => a.timestamp - b.timestamp);
        }
        this._writeLogFile(fp, existing);
      }
    }
  }

  /**
   * Auto-compute 5-minute interval logs from a Replay tape + baseline or live market snapshot.
   */
  async _computeForDate(date, engineId) {
    const tapeCsv = path.join(this.tapesDir, `${date}.csv`);
    const tapeGz = path.join(this.tapesDir, `${date}.csv.gz`);
    const hasTape = fs.existsSync(tapeCsv) || fs.existsSync(tapeGz);

    if (hasTape) {
      const tapePath = fs.existsSync(tapeCsv) ? tapeCsv : tapeGz;
      const baselinePath = path.join(this.baselinesDir, `${date}.json.gz`);
      const sim = new TapeSimulator(tapePath, baselinePath);
      await sim.load();

      // 09:20 IST to 15:30 IST every 5 minutes
      const dayUtc = Date.parse(`${date}T00:00:00.000Z`) - IST_OFFSET_MS;
      const checkpoints = [];
      for (let m = 560; m <= 930; m += 5) {
        checkpoints.push(dayUtc + m * 60000);
      }

      const bySymbol = new Map();
      const prevMap = new Map();

      for (const ts of checkpoints) {
        const snap = sim.getSnapshotAt(ts);
        if (!snap || !snap.length) continue;
        const scored = await this._scoreSnapshotForEngine(engineId, snap);
        for (const s of scored) {
          const prev = prevMap.get(s.symbol) || null;
          const row = toLogRow(engineId, s, ts, prev);
          prevMap.set(s.symbol, { side: row.side, rank: row.rank });
          if (!bySymbol.has(s.symbol)) bySymbol.set(s.symbol, []);
          bySymbol.get(s.symbol).push(row);
        }
      }

      for (const [sym, rows] of bySymbol.entries()) {
        const fp = this._filePath(date, engineId, sym);
        this._writeLogFile(fp, { date, engine: engineId, symbol: sym, rows });
      }
      return bySymbol;
    }

    // Fallback: if market.snapshot() has bars for this date, compute 5m slices from it
    const liveSnap = this.market?.snapshot?.() || [];
    if (liveSnap.length && liveSnap[0]?.sessionDate === date) {
      const maxTime = Math.max(
        ...liveSnap.map((s) => s.lastCandleAt || s.bars?.at(-1)?.time || 0),
      );
      const dayUtc = Date.parse(`${date}T00:00:00.000Z`) - IST_OFFSET_MS;
      const bySymbol = new Map();
      const prevMap = new Map();
      for (let m = 560; m <= 930; m += 5) {
        const ts = dayUtc + m * 60000;
        if (ts > maxTime) break;
        const snap = sliceSnapshotAt(liveSnap, ts);
        if (!snap.length) continue;
        const scored = await this._scoreSnapshotForEngine(engineId, snap);
        for (const s of scored) {
          const prev = prevMap.get(s.symbol) || null;
          const row = toLogRow(engineId, s, ts, prev);
          prevMap.set(s.symbol, { side: row.side, rank: row.rank });
          if (!bySymbol.has(s.symbol)) bySymbol.set(s.symbol, []);
          bySymbol.get(s.symbol).push(row);
        }
      }
      for (const [sym, rows] of bySymbol.entries()) {
        const fp = this._filePath(date, engineId, sym);
        this._writeLogFile(fp, { date, engine: engineId, symbol: sym, rows });
      }
      return bySymbol;
    }

    return null;
  }

  async getRankLog({ date, engine, symbol }) {
    const eng = ENGINES.includes(engine) ? engine : "orderblock";
    const sym = String(symbol || "").trim().toUpperCase();
    if (!date || !sym) {
      throw Object.assign(new Error("date and symbol are required"), {
        status: 400,
      });
    }
    const fp = this._filePath(date, eng, sym);
    const existing = this._readLogFile(fp);
    if (existing && existing.rows?.length) {
      return { ...existing, source: "recorded" };
    }
    const computed = await this._computeForDate(date, eng);
    if (computed && computed.has(sym)) {
      return {
        date,
        engine: eng,
        symbol: sym,
        rows: computed.get(sym),
        source: "computed",
      };
    }
    return { date, engine: eng, symbol: sym, rows: [], source: "none" };
  }

  listSymbols(date) {
    const out = new Set();
    if (date) {
      for (const eng of ENGINES) {
        const d = path.join(this.dir, date, eng);
        if (!fs.existsSync(d)) continue;
        for (const f of fs.readdirSync(d)) {
          if (f.endsWith(".json")) out.add(f.slice(0, -5));
        }
      }
    }
    if (!out.size && this.market?.universe) {
      for (const def of this.market.universe) out.add(def[0]);
    }
    return [...out].sort();
  }
}
