import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { getISTParts } from './clock.mjs';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const DEFAULT_BASELINES_DIR = path.join(ROOT_DIR, 'data', 'baselines');
export const DEFAULT_REPLAY_CONFIG = path.join(ROOT_DIR, 'data', 'configs', 'replay.json');

export function loadReplayConfig(configPath = DEFAULT_REPLAY_CONFIG) {
  try {
    return JSON.parse(fs.readFileSync(configPath, 'utf8'));
  } catch {
    return { autoRecord: true, retentionDays: 60, compress: true };
  }
}

export function saveReplayConfig(nextConfig, configPath = DEFAULT_REPLAY_CONFIG) {
  const current = loadReplayConfig(configPath);
  const merged = {
    autoRecord: nextConfig.autoRecord !== undefined ? Boolean(nextConfig.autoRecord) : current.autoRecord !== false,
    retentionDays: Math.max(1, Number(nextConfig.retentionDays ?? current.retentionDays ?? 60)),
    compress: nextConfig.compress !== undefined ? Boolean(nextConfig.compress) : current.compress !== false,
  };
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  fs.writeFileSync(configPath, JSON.stringify(merged, null, 2) + '\n', 'utf8');
  return merged;
}

export function cleanupOldFiles(dir, retentionDays = 60, ext = '.json.gz', nowMs = Date.now()) {
  if (!fs.existsSync(dir)) return 0;
  const days = Math.max(1, Number(retentionDays || 60));
  const cutoffMs = nowMs - days * 86400 * 1000;
  let removed = 0;

  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith(ext)) continue;
    const datePart = name.slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(datePart)) continue;
    const fileTs = Date.parse(`${datePart}T00:00:00Z`);
    if (Number.isFinite(fileTs) && fileTs < cutoffMs) {
      try {
        fs.unlinkSync(path.join(dir, name));
        removed++;
      } catch {
        // Ignore unlink errors
      }
    }
  }
  return removed;
}

/**
 * Records daily baseline metadata (AJAX_QUANT compatible + Orderbook-main fields)
 * into data/baselines/YYYY-MM-DD.json.gz.
 */
export class BaselineRecorder {
  constructor({
    baselinesDir = DEFAULT_BASELINES_DIR,
    configPath = DEFAULT_REPLAY_CONFIG,
  } = {}) {
    this.baselinesDir = baselinesDir;
    this.configPath = configPath;
    this.lastError = null;
    this._savedDates = new Set();
  }

  getFilePath(dateStr = getISTParts().dateStr) {
    return path.join(this.baselinesDir, `${dateStr}.json.gz`);
  }

  saveBaseline(events, dateStr = getISTParts().dateStr, { benchmark = null, overwrite = false } = {}) {
    if (!Array.isArray(events) || events.length === 0) return null;
    const filePath = this.getFilePath(dateStr);
    if (!overwrite && fs.existsSync(filePath)) {
      this._savedDates.add(dateStr);
      return filePath;
    }
    try {
      fs.mkdirSync(this.baselinesDir, { recursive: true });
      const payload = JSON.stringify({
        version: 1,
        date: dateStr,
        savedAt: Date.now(),
        count: events.length,
        benchmark,
        events,
      });
      const tmpPath = `${filePath}.tmp`;
      fs.writeFileSync(tmpPath, zlib.gzipSync(Buffer.from(payload, 'utf8')));
      fs.renameSync(tmpPath, filePath);
      this._savedDates.add(dateStr);
      this.lastError = null;
      const cfg = loadReplayConfig(this.configPath);
      this.cleanup(cfg.retentionDays);
      return filePath;
    } catch (error) {
      this.lastError = error.message;
      return null;
    }
  }

  /**
   * Builds AJAX_QUANT-compatible baseline events from Orderbook-main's MarketService
   * and saves once per sessionDate when autoRecord is enabled.
   */
  observeMarket(market, mapper = null, benchmark = null) {
    try {
      const cfg = loadReplayConfig(this.configPath);
      if (cfg.autoRecord === false) return null;
      const snapshot = market?.snapshot?.();
      if (!snapshot || !snapshot.sessionDate || !Array.isArray(snapshot.stocks) || !snapshot.stocks.length) {
        return null;
      }
      const dateStr = snapshot.sessionDate;
      if (this._savedDates.has(dateStr) && fs.existsSync(this.getFilePath(dateStr))) {
        return null;
      }
      const events = snapshot.stocks.map((s) => {
        const entry = mapper?.getEntry?.(s.symbol);
        const dailyData = market.daily?.get?.(s.symbol);
        const dailyBars = Array.isArray(dailyData?.bars) ? dailyData.bars : [];
        const priorDaily = dailyBars.filter((b) => b && b.time < Date.parse(`${dateStr}T00:00:00+05:30`));
        const lastDaily = priorDaily.at(-1) || null;
        return {
          symbol: s.symbol,
          name: s.name || entry?.name || s.symbol,
          sector: s.sector || 'NSE F&O',
          instrument_key: s.upstoxKey || entry?.key || null,
          fut_key: entry?.fut_key || null,
          lot_size: entry?.lotSize || 1,
          is_index: Boolean(entry?.isIndex),
          pdh: lastDaily?.high ?? null,
          pdl: lastDaily?.low ?? null,
          pdc: s.previousClose ?? lastDaily?.close ?? null,
          previousClose: s.previousClose ?? lastDaily?.close ?? null,
          averageDailyMove: s.averageDailyMove ?? null,
          baselineSessions: s.baselineSessions ?? 0,
          daily_bars: priorDaily.slice(-50),
          oi_base: 0,
          oi: 0,
          prior_3m_candles: [],
          prior_5m_candles: [],
        };
      });
      const benchSnap = benchmark?.status?.() || null;
      return this.saveBaseline(events, dateStr, { benchmark: benchSnap });
    } catch (error) {
      this.lastError = error.message;
      return null;
    }
  }

  loadBaseline(dateStr) {
    const filePath = this.getFilePath(dateStr);
    if (!fs.existsSync(filePath)) return null;
    const raw = zlib.gunzipSync(fs.readFileSync(filePath)).toString('utf8');
    return JSON.parse(raw);
  }

  listDates() {
    if (!fs.existsSync(this.baselinesDir)) return [];
    return fs
      .readdirSync(this.baselinesDir)
      .filter((f) => /^\d{4}-\d{2}-\d{2}\.json\.gz$/.test(f))
      .map((f) => f.slice(0, 10))
      .sort()
      .reverse();
  }

  cleanup(retentionDays, nowMs = Date.now()) {
    const days = retentionDays ?? loadReplayConfig(this.configPath).retentionDays ?? 60;
    return cleanupOldFiles(this.baselinesDir, days, '.json.gz', nowMs);
  }
}
