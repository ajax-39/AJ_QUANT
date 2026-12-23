import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { aggregateBars } from "../../public/assets/engine.js";
import { exchangeSession, istDate, minuteOfDay } from "../../public/assets/exchange-calendar.js";
import { formatIstAmPm } from "../replay/snapshot-recorder.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "../..");
export const DEFAULT_ALERTS_DIR = path.join(ROOT_DIR, "data", "alerts");
export const ALERT_RETENTION_DAYS = 365;
export const ALERT_CUTOFF_MINUTE = 780; // 1:00 PM IST

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function computeAtrSeries(bars, period = 14) {
  const out = new Array(bars.length).fill(0);
  if (!bars.length) return out;
  let rma = 0;
  for (let i = 0; i < bars.length; i++) {
    const prevClose = i > 0 ? bars[i - 1].close : bars[i].open;
    const tr = Math.max(
      bars[i].high - bars[i].low,
      Math.abs(bars[i].high - prevClose),
      Math.abs(bars[i].low - prevClose),
    );
    if (i < period) {
      rma += tr;
      out[i] = rma / (i + 1);
    } else if (i === period) {
      rma = (rma + tr) / (period + 1);
      out[i] = rma;
    } else {
      rma = (rma * (period - 1) + tr) / period;
      out[i] = rma;
    }
  }
  return out;
}

function htfTrendAt(bars, swing = 3) {
  if (bars.length < swing * 2 + 2) return 0;
  let lastHi = null;
  let lastLo = null;
  let dir = 0;
  for (let i = swing; i < bars.length; i++) {
    const pIdx = i - swing;
    if (pIdx >= swing) {
      let isPH = true;
      let isPL = true;
      for (let j = pIdx - swing; j <= pIdx + swing; j++) {
        if (bars[j].high > bars[pIdx].high) isPH = false;
        if (bars[j].low < bars[pIdx].low) isPL = false;
      }
      if (isPH) lastHi = bars[pIdx].high;
      if (isPL) lastLo = bars[pIdx].low;
    }
    if (lastHi != null && bars[i].close > lastHi) dir = 1;
    else if (lastLo != null && bars[i].close < lastLo) dir = -1;
  }
  return dir;
}

/**
 * Evaluates a single stock's 1m session bars against the exact AJAX_Engine_Filter.pine rules
 * on completed 5-minute candles up to 1:00 PM IST.
 */
export function evaluateStockEngineFilter(
  stock,
  { pdh = null, pdl = null, pdc = null, adr10 = 2.0, adr20 = 2.0, prior5m = [] } = {},
  {
    obMinER = 0.18,
    obMinRVol = 1.0,
    obMinScore = 55,
    obStructLen = 8,
    obOriginLen = 7,
    obVolMult = 1.05,
    obReqZone = false,
    brSwing = 3,
    brMinScore = 40,
    brReqHTF = true,
    mlSwing = 3,
    mlMinDisp = 0.5,
    mlMinBuyers = 55,
    mlReqBOS = true,
    trMinScore = 50,
  } = {},
) {
  const bars1m = Array.isArray(stock?.bars) ? stock.bars : [];
  if (bars1m.length < 5) return null;

  const lastMinuteEnd = bars1m[bars1m.length - 1].time + 60000;
  const completed5m = aggregateBars(bars1m, 5).filter(
    (b) => b.time + 5 * 60000 <= lastMinuteEnd,
  );
  if (!completed5m.length) return null;

  const bars15m = aggregateBars(bars1m, 15).filter(
    (b) => b.time + 15 * 60000 <= lastMinuteEnd,
  );
  const bars60m = aggregateBars(bars1m, 60).filter(
    (b) => b.time + 60 * 60000 <= lastMinuteEnd,
  );
  const all15m = prior5m.length ? aggregateBars(prior5m, 15).concat(bars15m) : bars15m;
  const all60m = prior5m.length ? aggregateBars(prior5m, 60).concat(bars60m) : bars60m;

  const atrArr = computeAtrSeries(completed5m, 14);
  const dayOpen = completed5m[0].open;
  if (!(dayOpen > 0)) return null;
  const prevCl = pdc != null && pdc > 0 ? pdc : stock.previousClose > 0 ? stock.previousClose : dayOpen;

  let cumPV = 0;
  let cumTotVol = 0;
  let cumUpVol = 0;
  let brSwingHi = null;
  let brSwingLo = null;
  let brUsedHi = false;
  let brUsedLo = false;
  let brStructure = 0;
  let mlHi = null;
  let mlLo = null;
  let mlUsedHi = false;
  let mlUsedLo = false;
  let mlBullBreaks = 0;
  let mlBearBreaks = 0;
  let pdhPassed = false;
  let pdlPassed = false;

  const obZones = [];
  let lastOBBar = -1;

  let confirmed = null;
  let unconfirmed = null;

  for (let i = 0; i < completed5m.length; i++) {
    const b = completed5m[i];
    const closeTs = b.time + 5 * 60000;
    if (minuteOfDay(closeTs) > ALERT_CUTOFF_MINUTE) break;

    const vol = b.volume || 0;
    const tp = (b.high + b.low + b.close) / 3;
    cumPV += tp * vol;
    cumTotVol += vol;
    if (b.close >= b.open) cumUpVol += vol;
    const vwap = cumTotVol > 0 ? cumPV / cumTotVol : b.close;

    // 5m OB detection
    if (i >= obStructLen) {
      let priorHi = -Infinity;
      let priorLo = Infinity;
      let volSum = 0;
      for (let k = i - obStructLen; k < i; k++) {
        if (completed5m[k].high > priorHi) priorHi = completed5m[k].high;
        if (completed5m[k].low < priorLo) priorLo = completed5m[k].low;
        volSum += completed5m[k].volume || 0;
      }
      const volMean = volSum / obStructLen;
      if (volMean > 0 && vol >= volMean * obVolMult) {
        const dirNew =
          b.close > priorHi && b.close > b.open
            ? 1
            : b.close < priorLo && b.close < b.open
              ? -1
              : 0;
        if (dirNew !== 0) {
          for (let j = 1; j <= obOriginLen && i - j >= 0; j++) {
            const c = completed5m[i - j];
            if (dirNew === 1 ? c.close < c.open : c.close > c.open) {
              const obB = i - j;
              if (obB !== lastOBBar) {
                lastOBBar = obB;
                obZones.push({ dir: dirNew, top: c.high, bot: c.low, active: true });
              }
              break;
            }
          }
        }
      }
    }
    for (const z of obZones) {
      if (z.active && ((z.dir === 1 && b.close < z.bot) || (z.dir === -1 && b.close > z.top))) {
        z.active = false;
      }
    }

    // BlockRadar swing tracking
    if (i >= brSwing * 2) {
      const pIdx = i - brSwing;
      let isPH = true;
      let isPL = true;
      for (let j = pIdx - brSwing; j <= pIdx + brSwing; j++) {
        if (completed5m[j].high > completed5m[pIdx].high) isPH = false;
        if (completed5m[j].low < completed5m[pIdx].low) isPL = false;
      }
      if (isPH) {
        brSwingHi = completed5m[pIdx].high;
        brUsedHi = false;
      }
      if (isPL) {
        brSwingLo = completed5m[pIdx].low;
        brUsedLo = false;
      }
    }
    if (brSwingHi != null && !brUsedHi && b.close > brSwingHi) {
      brUsedHi = true;
      brStructure = 1;
    } else if (brSwingLo != null && !brUsedLo && b.close < brSwingLo) {
      brUsedLo = true;
      brStructure = -1;
    }

    // Market Lab BOS/CHoCH tracking
    if (i >= mlSwing * 2) {
      const pIdx = i - mlSwing;
      let isPH = true;
      let isPL = true;
      for (let j = pIdx - mlSwing; j <= pIdx + mlSwing; j++) {
        if (completed5m[j].high > completed5m[pIdx].high) isPH = false;
        if (completed5m[j].low < completed5m[pIdx].low) isPL = false;
      }
      if (isPH) {
        mlHi = completed5m[pIdx].high;
        mlUsedHi = false;
      }
      if (isPL) {
        mlLo = completed5m[pIdx].low;
        mlUsedLo = false;
      }
    }
    if (mlHi != null && !mlUsedHi && b.close > mlHi) {
      mlUsedHi = true;
      mlBullBreaks++;
    } else if (mlLo != null && !mlUsedLo && b.close < mlLo) {
      mlUsedLo = true;
      mlBearBreaks++;
    }

    // PDHL breakout tracking
    if (!pdhPassed && pdh != null && b.close > pdh) pdhPassed = true;
    if (!pdlPassed && pdl != null && b.close < pdl) pdlPassed = true;

    if (i === 0) continue;

    // Effective AUTO bias
    const netMove = b.close - dayOpen;
    const effBuy = netMove >= 0;
    const dirOk = effBuy ? netMove >= 0 : netMove < 0;

    // 1) OrderBlock
    const erWin = Math.max(1, Math.min(45, i));
    let distSum = 0;
    for (let k = i - erWin + 1; k <= i; k++) {
      distSum += Math.abs(completed5m[k].close - completed5m[k - 1].close);
    }
    const er = distSum > 0 ? Math.abs(b.close - completed5m[i - erWin].close) / distSum : 0;
    const sessMeanVol = cumTotVol / (i + 1);
    const v10Slice = completed5m.slice(Math.max(0, i - 9), i + 1);
    const smaVol10 = v10Slice.reduce((s, x) => s + (x.volume || 0), 0) / v10Slice.length;
    const rvol = sessMeanVol > 0 ? smaVol10 / sessMeanVol : 1.0;

    const atr14 = atrArr[i] || dayOpen * 0.005;
    const normMove = Math.abs(netMove) / Math.max(atr14, prevCl * 0.001);
    const choppy = er < obMinER || Math.abs(netMove) < atr14 * 0.7;
    const obChopOk = !choppy && dirOk;
    const obVwapOk = effBuy ? b.close >= vwap : b.close <= vwap;
    const obRvolOk = rvol >= obMinRVol;
    const obScore = choppy
      ? 0
      : Math.round(
          clamp(
            (clamp(er, 0, 1) * 0.65 + clamp(normMove / 9, 0, 1) * 0.25 + (obVwapOk ? 0.1 : 0)) *
              88 +
              clamp(rvol, 0, 2) * 6,
            0,
            99,
          ),
        );
    const obScOk = obScore >= obMinScore && dirOk;
    const wantD = effBuy ? 1 : -1;
    const obAct = obZones.some((z) => z.active && z.dir === wantD);
    const obZoneOk = !obReqZone || obAct;

    // 2) BlockRadar
    const movePct = ((b.close - prevCl) / prevCl) * 100;
    const brNorm = movePct / Math.max(adr10, 0.3);
    let trapDir = 0;
    if (pdh != null && b.high > pdh && b.close < pdh) trapDir = -1;
    else if (pdl != null && b.low < pdl && b.close > pdl) trapDir = 1;
    const vwComp = b.close > vwap * 1.001 ? 1 : b.close < vwap * 0.999 ? -1 : 0;
    const obComp = obAct ? (effBuy ? 1 : -1) : 0;
    const brRaw =
      (clamp(brNorm, -1, 1) * 30 +
        brStructure * 15 +
        obComp * 10 +
        trapDir * 10 +
        vwComp * 10) /
      75;
    const brNotChoppy = !(er < 0.18 && Math.abs(brNorm) < 0.6);
    const brBiasOk = brNotChoppy && (effBuy ? brRaw > 0.15 : brRaw < -0.15);

    const htf15Dir = htfTrendAt(all15m.filter((x) => x.time + 15 * 60000 <= closeTs), brSwing);
    const htf60Dir = htfTrendAt(all60m.filter((x) => x.time + 60 * 60000 <= closeTs), brSwing);
    const brHtfOk = !brReqHTF || htf15Dir === wantD || htf60Dir === wantD;
    const quality = clamp((er - 0.12) / 0.38, 0, 1);
    const rvolMult = clamp(0.75 + 0.25 * rvol, 0.75, 1.3);
    const mtfMult =
      (htf15Dir === wantD ? 0.08 : htf15Dir === -wantD ? -0.14 : 0) +
      (htf60Dir === wantD ? 0.08 : htf60Dir === -wantD ? -0.14 : 0);
    const brScore = brNotChoppy
      ? Math.round(
          clamp(
            Math.abs(brRaw) * 100 * (0.45 + 0.55 * quality) * rvolMult * clamp(1 + mtfMult, 0.7, 1.16),
            0,
            100,
          ),
        )
      : 0;
    const brScOk = brScore >= brMinScore;

    // 3) Market Lab
    const fromOpenPct = (b.close / dayOpen - 1) * 100;
    const mlDisp = fromOpenPct / Math.max(adr20, 0.3);
    const mlBuyers = cumTotVol > 0 ? (cumUpVol / cumTotVol) * 100 : 50;
    const mlBosOk = !mlReqBOS || (effBuy ? mlBullBreaks > 0 : mlBearBreaks > 0);
    const mlDispOk = effBuy ? mlDisp >= mlMinDisp : mlDisp <= -mlMinDisp;
    const mlBuyOk = effBuy ? mlBuyers >= mlMinBuyers : mlBuyers <= 100 - mlMinBuyers;

    // 4) Tredye (OHLCV Proxy — matches AJAX_Engine_Filter.pine)
    const flowProxy = (obVwapOk ? 35 : 0) + (dirOk ? 35 : 0) + (mlBuyOk ? 30 : 0);
    const momPts = Math.min(1, Math.abs(movePct) / 5) * 20;
    const obPts = obAct ? 20 : 0;
    const trScore = Math.round(clamp(flowProxy * 0.6 + momPts + obPts, 0, 100));
    const trScOk = trScore >= trMinScore;

    // 5) PDHL
    const pdhlOk = effBuy ? pdhPassed : pdlPassed;

    const passOB = obChopOk && obVwapOk && obRvolOk && obScOk && obZoneOk;
    const passOBNoRvol = obChopOk && obVwapOk && obScOk && obZoneOk;
    const passBR = brBiasOk && brScOk && brHtfOk;
    const passML = mlBosOk && mlDispOk && mlBuyOk;
    const passTR = trScOk;

    const side = effBuy ? "BULL" : "BEAR";
    const timeIst = formatIstAmPm(closeTs);

    if (passOB && passBR && passML && passTR && pdhlOk) {
      confirmed = {
        symbol: stock.symbol,
        side,
        tag: effBuy ? "BUY" : "SELL",
        ts: closeTs,
        timeIst,
        price: Number(b.close.toFixed(2)),
        er: Number(er.toFixed(2)),
        rvol: Number(rvol.toFixed(2)),
        obScore,
        brScore,
        trScore,
      };
      break; // 1st confirmed signal locks for the day
    }

    if (!unconfirmed && passOB && passBR && passML && passTR && !pdhlOk) {
      unconfirmed = {
        symbol: stock.symbol,
        side,
        tag: "PDHL ❌",
        ts: closeTs,
        timeIst,
        price: Number(b.close.toFixed(2)),
        er: Number(er.toFixed(2)),
        rvol: Number(rvol.toFixed(2)),
        obScore,
        brScore,
        trScore,
      };
    } else if (!unconfirmed && !obRvolOk && passOBNoRvol && passBR && passML && passTR && pdhlOk) {
      unconfirmed = {
        symbol: stock.symbol,
        side,
        tag: "RVOL ❌",
        ts: closeTs,
        timeIst,
        price: Number(b.close.toFixed(2)),
        er: Number(er.toFixed(2)),
        rvol: Number(rvol.toFixed(2)),
        obScore,
        brScore,
        trScore,
      };
    }
  }

  return { confirmed, unconfirmed };
}

export class EngineFilterScanner {
  constructor({ market, engines = null, alertsDir = DEFAULT_ALERTS_DIR, now = Date.now } = {}) {
    this.market = market;
    this.engines = engines;
    this.alertsDir = alertsDir;
    this.now = now;
    this.timer = null;
    this.lastScanError = null;
    this.pruneOldLogs();
  }

  _fileForDate(date) {
    return path.join(this.alertsDir, `${date}.json`);
  }

  listDates() {
    try {
      if (!fs.existsSync(this.alertsDir)) return [];
      return fs
        .readdirSync(this.alertsDir)
        .filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f))
        .map((f) => f.slice(0, 10))
        .sort()
        .reverse();
    } catch {
      return [];
    }
  }

  loadDate(date) {
    try {
      const file = this._fileForDate(date);
      if (!fs.existsSync(file)) return null;
      return JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {
      return null;
    }
  }

  _saveDate(date, payload) {
    fs.mkdirSync(this.alertsDir, { recursive: true });
    const file = this._fileForDate(date);
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(payload, null, 2));
    fs.renameSync(`${file}.tmp`, file);
  }

  pruneOldLogs() {
    try {
      if (!fs.existsSync(this.alertsDir)) return;
      const cutoffMs = this.now() - ALERT_RETENTION_DAYS * 86400000;
      const cutoffDate = istDate(cutoffMs);
      for (const d of this.listDates()) {
        if (d < cutoffDate) {
          fs.rmSync(this._fileForDate(d), { force: true });
        }
      }
    } catch {
      // Ignore cleanup errors
    }
  }

  async _loadDailyContext(date) {
    const mlEngine = this.engines?.get?.("market-lab");
    if (mlEngine) {
      const cached = mlEngine.dailyCache?.get(date) || (await mlEngine._getDailyContext?.(date));
      if (cached?.size) return cached;
    }
    const map = new Map();
    const historical = this.market?.historical;
    if (historical && typeof historical.list === "function") {
      try {
        const dates = (await historical.list()).filter((d) => d < date).slice(0, 20).reverse();
        const rangesBySym = new Map();
        const lastDayBySym = new Map();
        const prior5mBySym = new Map();
        for (const d of dates) {
          const snap = await historical.get(d).catch(() => null);
          for (const s of snap?.stocks || []) {
            if (!s?.symbol || !Array.isArray(s.bars) || !s.bars.length) continue;
            const sym = s.symbol.toUpperCase();
            const hi = Math.max(...s.bars.map((b) => b.high));
            const lo = Math.min(...s.bars.map((b) => b.low));
            const cl = s.bars[s.bars.length - 1].close;
            if (cl > 0) {
              const list = rangesBySym.get(sym) || [];
              list.push(((hi - lo) / cl) * 100);
              rangesBySym.set(sym, list);
              lastDayBySym.set(sym, { pdh: hi, pdl: lo, pdc: cl });
            }
            if (dates.indexOf(d) >= dates.length - 5) {
              const b5 = aggregateBars(s.bars, 5);
              if (b5.length) prior5mBySym.set(sym, (prior5mBySym.get(sym) || []).concat(b5));
            }
          }
        }
        for (const [sym, ranges] of rangesBySym.entries()) {
          const avg = (n) => {
            const sl = ranges.slice(-n);
            return sl.length ? Math.max(0.3, sl.reduce((a, b) => a + b, 0) / sl.length) : 2.0;
          };
          const ld = lastDayBySym.get(sym) || {};
          map.set(sym, {
            pdh: ld.pdh ?? null,
            pdl: ld.pdl ?? null,
            pdc: ld.pdc ?? null,
            adr10: avg(10),
            adr20: avg(20),
            range: avg(20),
            prior5m: prior5mBySym.get(sym) || [],
          });
        }
      } catch {
        // Optional historical context
      }
    }
    return map;
  }

  async scanDate(date = istDate(this.now())) {
    let snap = this.market?.snapshot?.();
    if (!snap || snap.sessionDate !== date) {
      snap = await this.market?.historical?.get?.(date).catch(() => null);
    }
    const existing = this.loadDate(date) || {
      date,
      updatedAt: this.now(),
      confirmed: [],
      unconfirmed: [],
      events: [],
    };
    if (!snap || snap.sessionDate !== date || !Array.isArray(snap.stocks) || !snap.stocks.length) {
      return existing;
    }

    const dailyMap = await this._loadDailyContext(date);
    const confMap = new Map((existing.confirmed || []).map((x) => [x.symbol, x]));
    const unconfMap = new Map((existing.unconfirmed || []).map((x) => [x.symbol, x]));
    const events = Array.isArray(existing.events) ? existing.events.slice() : [];
    const seenEventKeys = new Set(events.map((e) => `${e.symbol}|${e.tag}|${e.ts}`));

    for (const stock of snap.stocks) {
      const sym = String(stock?.symbol || "").toUpperCase();
      if (!sym) continue;
      if (confMap.has(sym)) continue; // already confirmed for the day

      const d = dailyMap.get(sym) || {};
      const res = evaluateStockEngineFilter(stock, {
        pdh: d.pdh ?? null,
        pdl: d.pdl ?? null,
        pdc: d.pdc ?? stock.previousClose ?? null,
        adr10: d.adr10 ?? d.range ?? 2.0,
        adr20: d.adr20 ?? d.range ?? 2.0,
        prior5m: d.prior5m || [],
      });
      if (!res) continue;

      if (res.confirmed) {
        unconfMap.delete(sym); // promote from unconfirmed -> confirmed
        confMap.set(sym, res.confirmed);
        const ek = `${sym}|${res.confirmed.tag}|${res.confirmed.ts}`;
        if (!seenEventKeys.has(ek)) {
          seenEventKeys.add(ek);
          events.push({ ...res.confirmed, kind: "confirmed" });
        }
      } else if (res.unconfirmed) {
        const prev = unconfMap.get(sym);
        if (!prev) {
          unconfMap.set(sym, res.unconfirmed);
          const ek = `${sym}|${res.unconfirmed.tag}|${res.unconfirmed.ts}`;
          if (!seenEventKeys.has(ek)) {
            seenEventKeys.add(ek);
            events.push({ ...res.unconfirmed, kind: "unconfirmed" });
          }
        }
      }
    }

    const sortDesc = (list) =>
      [...list].sort((a, b) => b.ts - a.ts || a.symbol.localeCompare(b.symbol));

    const payload = {
      date,
      updatedAt: this.now(),
      confirmed: sortDesc(confMap.values()),
      unconfirmed: sortDesc(unconfMap.values()),
      events: sortDesc(events),
    };
    this._saveDate(date, payload);
    return payload;
  }

  getSummary(date = istDate(this.now())) {
    const data = this.loadDate(date) || {
      date,
      updatedAt: null,
      confirmed: [],
      unconfirmed: [],
      events: [],
    };
    const splitSides = (list = []) => ({
      bullish: list.filter((x) => x.side === "BULL"),
      bearish: list.filter((x) => x.side === "BEAR"),
    });
    return {
      date: data.date,
      updatedAt: data.updatedAt,
      availableDates: this.listDates(),
      confirmed: splitSides(data.confirmed),
      unconfirmed: splitSides(data.unconfirmed),
      eventsCount: data.events?.length || 0,
    };
  }

  startScheduler() {
    this.stopScheduler();
    const scheduleNext = () => {
      const now = this.now();
      const next5m = (Math.floor(now / 300000) + 1) * 300000;
      const delay = Math.max(500, next5m - now + 500); // +500ms past 5m boundary
      this.timer = setTimeout(async () => {
        try {
          const t = this.now();
          const sess = exchangeSession(istDate(t));
          const mins = minuteOfDay(t);
          if (sess.trading && mins >= 560 && mins <= ALERT_CUTOFF_MINUTE + 2) {
            await this.scanDate(sess.date);
          }
        } catch (err) {
          this.lastScanError = err?.message || "Alert scanner error";
        } finally {
          if (this.timer) scheduleNext();
        }
      }, delay);
      this.timer.unref?.();
    };
    // Run initial catch-up scan on startup if during/after today's trading session
    const t = this.now();
    const sess = exchangeSession(istDate(t));
    if (sess.trading && minuteOfDay(t) >= 560) {
      this.scanDate(sess.date).catch(() => {});
    }
    scheduleNext();
    return this;
  }

  stopScheduler() {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }
}
