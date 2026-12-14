import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { UpstoxAuth } from '../server/upstox-auth.mjs';
import { UpstoxInstrumentMapper } from '../server/upstox-instruments.mjs';
import { UpstoxProvider, parseUpstoxCandles, normalizeUpstoxStock } from '../server/upstox.mjs';
import { MinuteCandleAggregator } from '../server/upstox-ws.mjs';
import { MarketService } from '../server/market-service.mjs';
import { validateProviderStock } from '../server/provider-contract.mjs';

test('UpstoxAuth saves credentials locally without exposing raw secrets in status', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'upstox-auth-'));
  try {
    const auth = new UpstoxAuth({ credentialsDir: dir, env: {} });
    assert.equal(auth.status().configured, false);
    const saved = await auth.save({ apiKey: 'key-123', apiSecret: 'secret-456', accessToken: 'Bearer tok-789' });
    assert.equal(saved.configured, true);
    assert.equal(saved.hasApiKey, true);
    assert.equal(saved.hasApiSecret, true);
    assert.equal(saved.hasAccessToken, true);
    assert.equal(JSON.stringify(saved).includes('secret-456'), false);
    assert.equal(JSON.stringify(saved).includes('tok-789'), false);

    const reloaded = new UpstoxAuth({ credentialsDir: dir, env: {} });
    assert.equal(reloaded.activeToken, 'tok-789');
    const cleared = await reloaded.clear();
    assert.equal(cleared.configured, false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('UpstoxProvider normalizes 1m intraday and 50d daily baseline into canonical stock shape', async () => {
  const mapper = new UpstoxInstrumentMapper();
  mapper._registerEntries([{ sym: 'SBIN', key: 'NSE_EQ|INE062A01020', name: 'State Bank of India' }], Date.now());
  const mockAuth = {
    async apiRequest(reqPath) {
      if (reqPath.includes('/days/1/')) {
        return {
          data: {
            candles: [
              ['2026-12-11T00:00:00+05:30', 810, 825, 805, 820, 1000000, 0],
              ['2026-12-10T00:00:00+05:30', 800, 815, 795, 810, 900000, 0],
            ],
          },
        };
      }
      if (reqPath.includes('/intraday/')) {
        return {
          data: {
            candles: [
              ['2026-12-14T09:16:00+05:30', 822, 825, 821, 824, 50000, 0],
              ['2026-12-14T09:15:00+05:30', 820, 823, 819, 822, 60000, 0],
            ],
          },
        };
      }
      return { data: { candles: [] } };
    },
  };

  const provider = new UpstoxProvider({ auth: mockAuth, mapper });
  const def = ['SBIN', 'State Bank of India', 'PSU BANK'];
  const result = await provider.stock(def, { now: Date.parse('2026-12-14T09:17:00+05:30') });
  const validated = validateProviderStock(result.stock, def);
  assert.equal(validated.source, 'upstox');
  assert.equal(validated.sessionDate, '2026-12-14');
  assert.equal(validated.previousClose, 820);
  assert.equal(validated.averageDailyMove, 20);
  assert.equal(validated.baselineSessions, 2);
  assert.equal(validated.bars.length, 2);
  assert.equal(validated.bars[0].open, 820);
  assert.equal(validated.bars[1].close, 824);
});

test('MinuteCandleAggregator forms live 1m bars with delta volume from cumulative vtt', () => {
  const agg = new MinuteCandleAggregator();
  const t1 = Date.parse('2026-12-14T09:15:10+05:30');
  const t2 = Date.parse('2026-12-14T09:15:45+05:30');
  const t3 = Date.parse('2026-12-14T09:16:05+05:30');

  const b1 = agg.ingest({ symbol: 'SBIN', ltp: 820, tsMs: t1, vtt: 1000 });
  assert.equal(b1.open, 820);
  assert.equal(b1.volume, 0);

  const b2 = agg.ingest({ symbol: 'SBIN', ltp: 823, tsMs: t2, vtt: 1500 });
  assert.equal(b2.open, 820);
  assert.equal(b2.high, 823);
  assert.equal(b2.close, 823);
  assert.equal(b2.volume, 500);

  const b3 = agg.ingest({ symbol: 'SBIN', ltp: 825, tsMs: t3, vtt: 1800 });
  assert.equal(b3.time, Date.parse('2026-12-14T09:16:00+05:30'));
  assert.equal(b3.open, 825);
  assert.equal(b3.volume, 300);
});

test('MarketService switches provider at runtime and applies real-time WebSocket bar updates', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'market-switch-'));
  try {
    const def = ['SBIN', 'State Bank of India', 'PSU BANK'];
    const now = Date.parse('2026-12-14T09:16:00+05:30');
    const yahooStub = {
      descriptor: { id: 'yahoo', name: 'Yahoo Finance' },
      cacheVersion: 3,
      async stock(d) {
        return {
          stock: {
            symbol: d[0],
            name: d[1],
            sector: d[2],
            previousClose: 810,
            averageDailyMove: 15,
            baselineSessions: 10,
            normalizationVersion: 3,
            sessionDate: '2026-12-14',
            bars: [{ time: Date.parse('2026-12-14T09:15:00+05:30'), open: 811, high: 812, low: 810, close: 811.5, volume: 1000 }],
          },
        };
      },
    };
    const upstoxStub = {
      descriptor: { id: 'upstox', name: 'Upstox API' },
      cacheVersion: 1,
      async stock(d) {
        return {
          stock: {
            symbol: d[0],
            name: d[1],
            sector: d[2],
            previousClose: 820,
            averageDailyMove: 20,
            baselineSessions: 12,
            normalizationVersion: 1,
            sessionDate: '2026-12-14',
            bars: [{ time: Date.parse('2026-12-14T09:15:00+05:30'), open: 820, high: 823, low: 819, close: 822, volume: 5000 }],
          },
        };
      },
    };

    const market = new MarketService({ cacheDir: dir, universe: [def], provider: yahooStub, now: () => now, paceMs: 0 });
    await market.refresh();
    assert.equal(market.providerId, 'yahoo');
    assert.equal(market.snapshot().stocks[0].previousClose, 810);

    await market.setProvider(upstoxStub);
    await market.refresh();
    assert.equal(market.providerId, 'upstox');
    assert.equal(market.snapshot().stocks[0].previousClose, 820);

    const revBefore = market.revision;
    const changed = market.applyLiveUpdates([
      {
        symbol: 'SBIN',
        isIndex: false,
        bar: { time: Date.parse('2026-12-14T09:16:00+05:30'), open: 822, high: 826, low: 822, close: 825, volume: 1200, sessionDate: '2026-12-14' },
        receivedAt: now + 5000,
      },
    ]);
    assert.equal(changed, true);
    assert.equal(market.revision, revBefore + 1);
    assert.equal(market.snapshot().stocks[0].bars.at(-1).close, 825);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
