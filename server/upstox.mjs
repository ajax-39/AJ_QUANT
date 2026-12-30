import { candleInSession, exchangeSession, istDate } from '../public/assets/exchange-calendar.js';
import { UpstoxError } from './upstox-auth.mjs';

export const sessionDate = istDate;
const finite = n => typeof n === 'number' && Number.isFinite(n);

export const upstoxCapabilities = Object.freeze({
  id: 'upstox',
  name: 'Upstox API',
  instrument: 'NSE cash-equity underlyings & NIFTY 50 index',
  capabilities: {
    stockCandles: true,
    historicalCandles: true,
    benchmarkCandles: true,
    futures: true,
    openInterest: true,
    optionChains: false,
    exchangeDepth: true,
  },
  units: { time: 'unix-ms', price: 'INR', volume: 'shares', openInterest: 'contracts' },
  cadence: 'Real-time WebSocket ticks aggregated to 1-minute candles + REST historical backfill',
  provenance: 'Upstox V3 market data API & WebSocket feed; coverage and candle timestamps are reported directly',
});

function formatIstOffsetDate(nowMs, daysOffset = 0) {
  return istDate(nowMs + daysOffset * 86400000);
}

export function parseUpstoxCandles(raw) {
  if (!Array.isArray(raw)) return [];
  const rows = new Map();
  for (const c of raw) {
    if (!Array.isArray(c) || c.length < 5) continue;
    const ts = typeof c[0] === 'number' ? c[0] : Date.parse(String(c[0]));
    const open = Number(c[1]);
    const high = Number(c[2]);
    const low = Number(c[3]);
    const close = Number(c[4]);
    const volume = Number(c[5] ?? 0);
    if (![ts, open, high, low, close].every(finite)) continue;
    if (low <= 0 || high < low || open < low || open > high || close < low || close > high) continue;
    const time = Math.floor(ts / 60000) * 60000;
    rows.set(time, { time, open, high, low, close, volume: finite(volume) && volume >= 0 ? volume : 0 });
  }
  return [...rows.values()].sort((a, b) => a.time - b.time);
}

export function mergeUpstoxCandleLists(...lists) {
  const merged = new Map();
  for (const list of lists) {
    for (const bar of list || []) {
      if (bar && Number.isFinite(bar.time)) merged.set(bar.time, bar);
    }
  }
  return [...merged.values()].sort((a, b) => a.time - b.time);
}

export function normalizeUpstoxStock(definition, intradayCandles, dailyCandles = [], now = Date.now(), targetDate = null, { instrumentKey = null } = {}) {
  const [symbol, name, sector] = definition;
  const all = (intradayCandles || []).filter(b => candleInSession(b.time));
  if (!all.length) throw new UpstoxError(`No regular-session Upstox candles available for ${symbol}.`, 404);

  const latestDate = sessionDate(all.at(-1).time);
  const date = targetDate || latestDate;
  const bars = all.filter(b => sessionDate(b.time) === date);
  if (!bars.length) throw new UpstoxError(`No Upstox candles for ${symbol} on ${date}.`, 404);

  const dailyBars = Array.isArray(dailyCandles) ? dailyCandles : [];
  const history = dailyBars.filter(b => sessionDate(b.time) < date);
  const minutePrevious = all.filter(b => sessionDate(b.time) < date).at(-1);

  const previousClose = minutePrevious?.close ?? history.at(-1)?.close ?? bars[0].open;
  const previousCloseSource = minutePrevious
    ? 'previous completed minute session'
    : history.at(-1)
      ? 'Upstox daily close'
      : 'session-open fallback';

  const cutoff = Date.parse(date + 'T00:00:00+05:30') - 50 * 86400000;
  const completed = history.filter(b => b.time >= cutoff && b.high > b.low);
  const averageDailyMove = completed.length
    ? completed.reduce((total, b) => total + (b.high - b.low), 0) / completed.length
    : null;

  return {
    symbol,
    name,
    sector,
    previousClose,
    averageDailyMove,
    baselineSessions: completed.length,
    baselineMethod: averageDailyMove ? 'mean completed daily high-low over preceding 50 calendar days' : null,
    dailyScaleFactor: 1,
    qualityWarnings: [],
    normalizationVersion: 1,
    calendarSession: exchangeSession(date),
    dailyAdjustment: 'Upstox unadjusted exchange OHLC',
    eventRisk: null,
    bars,
    source: 'upstox',
    upstoxKey: instrumentKey || symbol,
    currency: 'INR',
    sessionDate: date,
    providerTimestamp: bars.at(-1).time,
    fetchedAt: now,
    previousCloseSource,
    provenance: {
      provider: 'upstox',
      instrument: 'cash-equity',
      symbol: instrumentKey || symbol,
      price: 'INR',
      volume: 'shares',
      time: 'unix-ms',
      openInterest: null,
      receivedAt: now,
    },
  };
}

export class UpstoxProvider {
  constructor({ auth, mapper } = {}) {
    if (!auth) throw Error('UpstoxAuth is required');
    if (!mapper) throw Error('UpstoxInstrumentMapper is required');
    this.auth = auth;
    this.mapper = mapper;
    this.descriptor = upstoxCapabilities;
    this.cacheVersion = 1;
    this._ensureInstrumentsPromise = null;
  }

  async ensureReady(universeSymbols = null) {
    if (!this._ensureInstrumentsPromise) {
      this._ensureInstrumentsPromise = this.mapper.ensureLoaded(universeSymbols).finally(() => {
        this._ensureInstrumentsPromise = null;
      });
    }
    return this._ensureInstrumentsPromise;
  }

  mapSymbol(symbol) {
    const key = this.mapper.getKey(symbol);
    if (!key) throw new UpstoxError(`No Upstox instrument key mapped for ${symbol}.`, 404);
    return key;
  }

  async _fetchHistorical(instrumentKey, unit, interval, toDate, fromDate) {
    const path = `/v3/historical-candle/${encodeURIComponent(instrumentKey)}/${unit}/${interval}/${toDate}/${fromDate}`;
    const json = await this.auth.apiRequest(path);
    return parseUpstoxCandles(json?.data?.candles);
  }

  async _fetchIntraday(instrumentKey, unit = 'minutes', interval = 1) {
    const path = `/v3/historical-candle/intraday/${encodeURIComponent(instrumentKey)}/${unit}/${interval}`;
    const json = await this.auth.apiRequest(path);
    return parseUpstoxCandles(json?.data?.candles);
  }

  async stock(definition, { daily, cached = null, now = Date.now() } = {}) {
    await this.ensureReady([definition[0]]);
    const symbol = definition[0];
    const instrumentKey = this.mapSymbol(symbol);
    const toDate = formatIstOffsetDate(now, 0);
    const fromDailyDate = formatIstOffsetDate(now, -90);
    const fromIntradayDate = formatIstOffsetDate(now, -7);

    const ist = new Date(now + 19800000);
    const istDay = ist.getUTCDay();
    const istMin = ist.getUTCHours() * 60 + ist.getUTCMinutes();
    const isPreopenBeforeMarket = istDay >= 1 && istDay <= 5 && istMin >= 540 && istMin < 555;

    let warning = null;
    if (!daily || !daily.bars?.length || now - daily.fetchedAt > 24 * 3600000) {
      try {
        const bars = await this._fetchHistorical(instrumentKey, 'days', 1, toDate, fromDailyDate);
        daily = { bars, fetchedAt: now };
      } catch (error) {
        if (error.status === 429 || error.status === 401) throw error;
        warning = 'Daily baseline unavailable: ' + error.message;
      }
    }

    let intradayToday = [];
    if (!isPreopenBeforeMarket) {
      try {
        intradayToday = await this._fetchIntraday(instrumentKey, 'minutes', 1);
      } catch (error) {
        if (error.status === 429 || error.status === 401) throw error;
      }
    }

    const hasCachedSession =
      cached &&
      cached.sessionDate === toDate &&
      Array.isArray(cached.bars) &&
      cached.bars.length > 0 &&
      !cached.liveSeeded;

    let historicalIntraday = [];
    if (!hasCachedSession) {
      try {
        historicalIntraday = await this._fetchHistorical(instrumentKey, 'minutes', 1, toDate, fromIntradayDate);
      } catch (error) {
        if (error.status === 429 || error.status === 401) throw error;
        if (!intradayToday.length) throw error;
      }
    }

    const allIntraday = mergeUpstoxCandleLists(historicalIntraday, intradayToday);
    const stock = normalizeUpstoxStock(definition, allIntraday, daily?.bars || [], now, null, { instrumentKey });

    const historyDates = [...new Set(allIntraday.filter(b => candleInSession(b.time)).map(b => sessionDate(b.time)))]
      .filter(date => date !== stock.sessionDate);
    const history = historyDates.map(date =>
      normalizeUpstoxStock(definition, allIntraday, daily?.bars || [], now, date, { instrumentKey })
    );

    return { stock, history, daily, warning };
  }

  async fetchBenchmark(date, { now = Date.now() } = {}) {
    await this.ensureReady(['NIFTY']);
    const instrumentKey = this.mapper.getKey('NIFTY') || 'NSE_INDEX|Nifty 50';
    const toDate = formatIstOffsetDate(now, 0);
    const fromDate = formatIstOffsetDate(now, -7);

    let intradayToday = [];
    try {
      intradayToday = await this._fetchIntraday(instrumentKey, 'minutes', 1);
    } catch (error) {
      if (error.status === 401 || error.status === 429) throw error;
    }

    let historical = [];
    try {
      historical = await this._fetchHistorical(instrumentKey, 'minutes', 1, toDate, fromDate);
    } catch (error) {
      if (!intradayToday.length) throw error;
    }

    const all = mergeUpstoxCandleLists(historical, intradayToday);
    const bars = all.filter(b => candleInSession(b.time) && sessionDate(b.time) === date);
    if (!bars.length) throw new UpstoxError('Requested Nifty 50 session is not available from Upstox.', 404);
    return { date, bars, fetchedAt: now, source: 'Upstox API', symbol: instrumentKey };
  }

  async fetchIndexSession(instrumentKey, date, { now = Date.now() } = {}) {
    await this.ensureReady();
    const targetMs = Date.parse(`${date}T12:00:00+05:30`);
    const refNow = Number.isFinite(targetMs) ? targetMs : now;
    const toDate = date;
    const fromDate = formatIstOffsetDate(refNow, -7);
    const fromDailyDate = formatIstOffsetDate(refNow, -14);

    let intradayToday = [];
    if (sessionDate(now) === date) {
      try {
        intradayToday = await this._fetchIntraday(instrumentKey, 'minutes', 1);
      } catch (error) {
        if (error.status === 401 || error.status === 429) throw error;
      }
    }

    let historical = [];
    try {
      historical = await this._fetchHistorical(instrumentKey, 'minutes', 1, toDate, fromDate);
    } catch (error) {
      if (error.status === 401 || error.status === 429) throw error;
      if (!intradayToday.length) throw error;
    }

    let pdh = null;
    let pdl = null;
    let previousClose = null;
    try {
      const dailyBars = await this._fetchHistorical(instrumentKey, 'days', 1, toDate, fromDailyDate);
      const priorDaily = dailyBars.filter((b) => sessionDate(b.time) < date);
      const prev = priorDaily.at(-1) || null;
      if (prev) {
        pdh = prev.high ?? null;
        pdl = prev.low ?? null;
        previousClose = prev.close ?? null;
      }
    } catch {
      // Daily levels optional
    }

    const all = mergeUpstoxCandleLists(historical, intradayToday);
    const bars = all.filter((b) => candleInSession(b.time) && sessionDate(b.time) === date);
    if (previousClose == null && bars.length) previousClose = bars[0].open;
    return { date, instrumentKey, bars, pdh, pdl, previousClose, fetchedAt: now };
  }

  async fetchStockSession(definition, date, { daily = null, now = Date.now() } = {}) {
    const symbol = definition[0];
    await this.ensureReady([symbol]);
    const instrumentKey = this.mapSymbol(symbol);
    const targetMs = Date.parse(`${date}T12:00:00+05:30`);
    const refNow = Number.isFinite(targetMs) ? targetMs : now;
    const toDate = date;
    const fromDate = formatIstOffsetDate(refNow, -7);
    const fromDailyDate = formatIstOffsetDate(refNow, -90);

    let dailyBars = Array.isArray(daily?.bars) ? daily.bars : [];
    if (!dailyBars.length) {
      try {
        dailyBars = await this._fetchHistorical(instrumentKey, 'days', 1, toDate, fromDailyDate);
      } catch (error) {
        if (error.status === 429 || error.status === 401) throw error;
      }
    }

    let intradayToday = [];
    if (sessionDate(now) === date) {
      try {
        intradayToday = await this._fetchIntraday(instrumentKey, 'minutes', 1);
      } catch (error) {
        if (error.status === 401 || error.status === 429) throw error;
      }
    }

    let historical = [];
    try {
      historical = await this._fetchHistorical(instrumentKey, 'minutes', 1, toDate, fromDate);
    } catch (error) {
      if (error.status === 401 || error.status === 429) throw error;
      if (!intradayToday.length) throw error;
    }

    const allIntraday = mergeUpstoxCandleLists(historical, intradayToday);
    const stock = normalizeUpstoxStock(definition, allIntraday, dailyBars, refNow, date, { instrumentKey });
    const priorDaily = dailyBars.filter((b) => sessionDate(b.time) < date);
    const prev = priorDaily.at(-1) || null;
    return {
      stock,
      pdh: prev?.high ?? null,
      pdl: prev?.low ?? null,
      previousClose: prev?.close ?? stock?.previousClose ?? null,
      dailyCloses: priorDaily.map((b) => b.close).filter((v) => Number.isFinite(v) && v > 0),
    };
  }
}
