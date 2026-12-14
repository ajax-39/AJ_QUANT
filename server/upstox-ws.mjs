import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import protobuf from 'protobufjs';
import { candleInSession, istDate } from '../public/assets/exchange-calendar.js';

const PROTO_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), 'MarketDataFeedV3.proto');
const PROTO_TYPE_NAME = 'com.upstox.marketdatafeederv3udapi.rpc.proto.FeedResponse';

let cachedFeedResponseType = null;

export async function loadFeedProto() {
  if (cachedFeedResponseType) return cachedFeedResponseType;
  const root = await protobuf.load(PROTO_PATH);
  cachedFeedResponseType = root.lookupType(PROTO_TYPE_NAME);
  return cachedFeedResponseType;
}

export class MinuteCandleAggregator {
  constructor() {
    this.bars = new Map();
    this.vttAtMinuteStart = new Map();
    this.lastVtt = new Map();
  }

  reset() {
    this.bars.clear();
    this.vttAtMinuteStart.clear();
    this.lastVtt.clear();
  }

  ingest({ symbol, ltp, tsMs, vtt = 0 }) {
    if (!symbol || !Number.isFinite(ltp) || ltp <= 0 || !Number.isFinite(tsMs)) return null;
    const minuteTime = Math.floor(tsMs / 60000) * 60000;
    if (!candleInSession(minuteTime)) return null;

    const currentVtt = Number.isFinite(vtt) && vtt >= 0 ? vtt : 0;
    const prevVtt = this.lastVtt.get(symbol);
    let bar = this.bars.get(symbol);

    if (!bar || bar.time !== minuteTime) {
      const startVtt = prevVtt !== undefined ? prevVtt : currentVtt;
      this.vttAtMinuteStart.set(symbol, startVtt);
      bar = {
        time: minuteTime,
        open: ltp,
        high: ltp,
        low: ltp,
        close: ltp,
        volume: Math.max(0, currentVtt - startVtt),
      };
      this.bars.set(symbol, bar);
    } else {
      bar.high = Math.max(bar.high, ltp);
      bar.low = Math.min(bar.low, ltp);
      bar.close = ltp;
      if (currentVtt > 0) {
        const startVtt = this.vttAtMinuteStart.get(symbol) ?? currentVtt;
        bar.volume = Math.max(0, currentVtt - startVtt);
      }
    }

    if (currentVtt > 0) this.lastVtt.set(symbol, currentVtt);
    return { ...bar, sessionDate: istDate(minuteTime) };
  }
}

export function decodeFeedObject(obj, mapper, aggregator) {
  const feeds = obj?.feeds || {};
  const updates = [];
  const nowMs = Number(obj?.currentTs) || Date.now();
  const segmentStatus = obj?.marketInfo?.segmentStatus || null;

  for (const [instrumentKey, feed] of Object.entries(feeds)) {
    const sym = mapper.getSymbol(instrumentKey);
    if (!sym || !feed) continue;

    const mff = feed.fullFeed?.marketFF || null;
    const iff = feed.fullFeed?.indexFF || null;
    const ff = mff || iff;
    const ltpc = ff?.ltpc || feed.ltpc || feed.firstLevelWithGreeks?.ltpc;
    if (!ltpc || !ltpc.ltp) continue;

    const ltp = Number(ltpc.ltp);
    const tsMs = Number(ltpc.ltt) || nowMs;
    const vtt = mff ? Number(mff.vtt || 0) : 0;
    const bar = aggregator.ingest({ symbol: sym, ltp, tsMs, vtt });
    if (!bar) continue;

    const dayOhlc = mff?.marketOHLC?.ohlc?.find((o) => o.interval === '1d') || null;
    const quotes = Array.isArray(mff?.marketLevel?.bidAskQuote) ? mff.marketLevel.bidAskQuote : [];
    const buyDepth = quotes.slice(0, 5).map((q) => ({ price: Number(q.bidP || 0), quantity: Number(q.bidQ || 0) }));
    const sellDepth = quotes.slice(0, 5).map((q) => ({ price: Number(q.askP || 0), quantity: Number(q.askQ || 0) }));

    updates.push({
      symbol: sym,
      instrumentKey,
      isIndex: Boolean(mapper.getEntry(sym)?.isIndex),
      ltp,
      prevClose: Number(ltpc.cp || 0) || null,
      open: dayOhlc ? Number(dayOhlc.open || 0) : bar.open,
      high: dayOhlc ? Number(dayOhlc.high || 0) : bar.high,
      low: dayOhlc ? Number(dayOhlc.low || 0) : bar.low,
      vtt,
      atp: mff ? Number(mff.atp || 0) : 0,
      oi: mff ? Number(mff.oi || 0) : 0,
      tbq: mff ? Number(mff.tbq || 0) : 0,
      tsq: mff ? Number(mff.tsq || 0) : 0,
      depth: { buy: buyDepth, sell: sellDepth },
      tsMs,
      bar,
      receivedAt: nowMs,
    });
  }

  return { updates, segmentStatus };
}

export class UpstoxLiveFeed {
  constructor({ auth, mapper, onUpdates = null, WebSocketClass = WebSocket } = {}) {
    if (!auth) throw Error('UpstoxAuth is required');
    if (!mapper) throw Error('UpstoxInstrumentMapper is required');
    this.auth = auth;
    this.mapper = mapper;
    this.onUpdates = onUpdates;
    this.WebSocketClass = WebSocketClass;

    this.aggregator = new MinuteCandleAggregator();
    this.ws = null;
    this.active = false;
    this.connected = false;
    this.reconnectTimer = null;
    this.attempts = 0;
    this.wantedKeys = [];
    this.lastTickAt = 0;
    this.lastError = null;
    this.marketStatus = null;
  }

  status() {
    return {
      active: this.active,
      connected: this.connected,
      subscribedKeys: this.wantedKeys.length,
      lastTickAt: this.lastTickAt,
      lastError: this.lastError,
      marketStatus: this.marketStatus,
    };
  }

  async start(symbols = []) {
    if (!this.auth.isConnected()) {
      this.lastError = 'Upstox token is not connected.';
      return false;
    }
    await this.mapper.ensureLoaded(symbols).catch(() => {});
    const keys = this.mapper.getSubscriptionKeys(symbols).slice(0, 2000);
    if (!keys.length) {
      this.lastError = 'No Upstox instrument keys available to subscribe.';
      return false;
    }
    this.stop(false);
    this.active = true;
    this.wantedKeys = keys;
    await this._connect();
    return true;
  }

  async _connect() {
    if (!this.active || !this.auth.isConnected() || !this.wantedKeys.length) return;
    try {
      const FeedResponse = await loadFeedProto();
      const authJson = await this.auth.apiRequest('/v3/feed/market-data-feed/authorize');
      const wsUrl = authJson?.data?.authorized_redirect_uri;
      if (!wsUrl) throw Error('Upstox WebSocket authorize returned no URL.');

      const ws = new this.WebSocketClass(wsUrl, {
        headers: { Authorization: `Bearer ${this.auth.activeToken}` },
        followRedirects: true,
      });
      this.ws = ws;

      ws.on('open', () => {
        this.connected = true;
        this.attempts = 0;
        this.lastError = null;
        for (let i = 0; i < this.wantedKeys.length; i += 100) {
          const batch = this.wantedKeys.slice(i, i + 100);
          ws.send(
            Buffer.from(
              JSON.stringify({
                guid: `orderbook-${Date.now()}-${i}`,
                method: 'sub',
                data: { mode: 'full', instrumentKeys: batch },
              })
            )
          );
        }
      });

      ws.on('message', data => {
        try {
          const decoded = FeedResponse.decode(Buffer.from(data));
          const obj = FeedResponse.toObject(decoded, { longs: Number, enums: String });
          const { updates, segmentStatus } = decodeFeedObject(obj, this.mapper, this.aggregator);
          if (segmentStatus?.NSE_EQ) this.marketStatus = segmentStatus.NSE_EQ;
          if (updates.length > 0) {
            this.lastTickAt = Date.now();
            if (typeof this.onUpdates === 'function') this.onUpdates(updates, segmentStatus);
          }
        } catch {
          // Ignore malformed protobuf frames
        }
      });

      ws.on('error', err => {
        this.lastError = err?.message || 'Upstox WebSocket error';
      });

      ws.on('close', () => {
        this.connected = false;
        if (this.active && this.ws === ws && this.auth.isConnected() && this.wantedKeys.length) {
          this.attempts++;
          const delayMs = Math.min(30000, 2000 * Math.pow(1.6, Math.min(5, this.attempts)));
          clearTimeout(this.reconnectTimer);
          this.reconnectTimer = setTimeout(() => {
            this._connect().catch(() => {});
          }, delayMs);
          this.reconnectTimer.unref?.();
        }
      });
    } catch (error) {
      this.connected = false;
      this.lastError = error.message;
    }
  }

  stop(clearState = true) {
    this.active = false;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    if (clearState) {
      this.wantedKeys = [];
      this.aggregator.reset();
    }
    this.connected = false;
    if (this.ws) {
      const old = this.ws;
      this.ws = null;
      try {
        old.close();
      } catch {
        // Ignore
      }
    }
  }
}
