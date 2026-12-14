import { existsSync, readFileSync } from 'node:fs';
import { mkdir, writeFile, rename } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import path from 'node:path';

const NSE_INSTRUMENTS_URL = 'https://assets.upstox.com/market-quote/instruments/exchange/NSE.json.gz';
const CACHE_TTL_MS = 18 * 3600 * 1000;

export const CANONICAL_INDICES = {
  NIFTY: { sym: 'NIFTY', key: 'NSE_INDEX|Nifty 50', segment: 'NSE_INDEX', name: 'Nifty 50', isIndex: true },
  '^NSEI': { sym: 'NIFTY', key: 'NSE_INDEX|Nifty 50', segment: 'NSE_INDEX', name: 'Nifty 50', isIndex: true },
  BANKNIFTY: { sym: 'BANKNIFTY', key: 'NSE_INDEX|Nifty Bank', segment: 'NSE_INDEX', name: 'Nifty Bank', isIndex: true },
};

export class UpstoxInstrumentMapper {
  constructor({ cacheDir = null, fetchImpl = fetch, now = Date.now } = {}) {
    this.cacheDir = cacheDir ? path.resolve(cacheDir) : null;
    this.cacheFile = this.cacheDir ? path.join(this.cacheDir, 'instruments-universe.json') : null;
    this.fallbackFile = this.cacheDir ? path.join(this.cacheDir, 'upstox-instruments-map.json') : null;
    this.fetchImpl = fetchImpl;
    this.now = now;

    this.bySymbol = new Map();
    this.byKey = new Map();
    this.futKeyToSymbol = new Map();
    this.loadedAt = 0;

    this._loadFromDisk();
  }

  _registerEntries(entries, loadedAt = 0) {
    this.bySymbol.clear();
    this.byKey.clear();
    this.futKeyToSymbol.clear();

    for (const item of entries) {
      if (!item || !item.sym || !item.key) continue;
      const sym = String(item.sym).toUpperCase().trim();
      const entry = {
        sym,
        key: String(item.key).trim(),
        fut_key: item.fut_key ? String(item.fut_key).trim() : null,
        fut_expiry: item.fut_expiry ? Number(item.fut_expiry) : null,
        segment: item.segment || (item.isIndex ? 'NSE_INDEX' : 'NSE_EQ'),
        name: item.name || sym,
        lotSize: Number(item.lotSize || 1),
        isIndex: Boolean(item.isIndex),
      };
      if (!this.bySymbol.has(sym)) {
        this.bySymbol.set(sym, entry);
      }
      this.byKey.set(entry.key, sym);
      if (entry.fut_key) this.futKeyToSymbol.set(entry.fut_key, sym);
    }

    for (const [alias, canon] of Object.entries(CANONICAL_INDICES)) {
      if (!this.bySymbol.has(alias)) {
        this.bySymbol.set(alias, { ...canon });
      }
      this.byKey.set(canon.key, canon.sym);
    }
    this.loadedAt = Number(loadedAt || 0);
  }

  _loadFromDisk() {
    if (this.cacheFile && existsSync(this.cacheFile)) {
      try {
        const raw = JSON.parse(readFileSync(this.cacheFile, 'utf8'));
        if (Array.isArray(raw?.entries) && raw.entries.length > 0) {
          this._registerEntries(raw.entries, raw.loadedAt || 0);
          return true;
        }
      } catch {
        // Fall through to fallback map
      }
    }
    if (this.fallbackFile && existsSync(this.fallbackFile)) {
      try {
        const raw = JSON.parse(readFileSync(this.fallbackFile, 'utf8'));
        const entries = Object.entries(raw || {}).map(([sym, key]) => ({
          sym,
          key: typeof key === 'string' ? key : key?.key,
          isIndex: false,
        }));
        if (entries.length > 0) {
          this._registerEntries(entries, 0);
          return true;
        }
      } catch {
        // Ignore corrupt fallback
      }
    }
    this._registerEntries([], 0);
    return false;
  }

  async ensureLoaded(universeSymbols = null, force = false) {
    const stale = !this.loadedAt || (this.now() - this.loadedAt > CACHE_TTL_MS);
    const missingAny = Array.isArray(universeSymbols) && universeSymbols.some(s => !this.bySymbol.has(String(s).toUpperCase()));
    if (!force && !stale && !missingAny && this.bySymbol.size > 10) {
      return this.bySymbol.size;
    }

    try {
      const res = await this.fetchImpl(NSE_INSTRUMENTS_URL, { signal: AbortSignal.timeout(30000) });
      if (!res.ok) throw Error(`Upstox instruments download failed (HTTP ${res.status})`);
      const buf = Buffer.from(await res.arrayBuffer());
      const text = (buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b)
        ? gunzipSync(buf).toString('utf8')
        : buf.toString('utf8');
      const records = JSON.parse(text);
      if (!Array.isArray(records)) throw Error('Unexpected Upstox instruments format');

      const equities = new Map();
      const futures = new Map();
      const nowMs = this.now();

      for (const rec of records) {
        if (!rec || !rec.instrument_key) continue;
        const seg = String(rec.segment || '').toUpperCase();
        const sym = String(rec.trading_symbol || rec.underlying_symbol || '').toUpperCase().trim();
        if (!sym) continue;

        if (seg === 'NSE_EQ' && rec.instrument_type === 'EQ') {
          equities.set(sym, {
            sym,
            key: rec.instrument_key,
            segment: 'NSE_EQ',
            name: rec.name || sym,
            lotSize: 1,
            isIndex: false,
          });
        } else if (seg === 'NSE_FO' && rec.instrument_type === 'FUT') {
          const underlying = String(rec.underlying_symbol || '').toUpperCase().trim();
          const expiry = Number(rec.expiry || 0);
          if (!underlying || expiry < nowMs) continue;
          const prev = futures.get(underlying);
          if (!prev || expiry < prev.expiry) {
            futures.set(underlying, {
              fut_key: rec.instrument_key,
              fut_expiry: expiry,
              lotSize: Number(rec.lot_size || 1),
            });
          }
        }
      }

      const entries = [];
      for (const [sym, eq] of equities) {
        const fut = futures.get(sym);
        entries.push({
          ...eq,
          fut_key: fut?.fut_key || null,
          fut_expiry: fut?.fut_expiry || null,
          lotSize: fut?.lotSize || 1,
        });
      }

      const loadedAt = this.now();
      this._registerEntries(entries, loadedAt);

      if (this.cacheFile) {
        await mkdir(path.dirname(this.cacheFile), { recursive: true });
        await writeFile(this.cacheFile + '.tmp', JSON.stringify({ loadedAt, entries }));
        await rename(this.cacheFile + '.tmp', this.cacheFile);
      }
      return this.bySymbol.size;
    } catch {
      return this.bySymbol.size;
    }
  }

  getEntry(symbol) {
    return this.bySymbol.get(String(symbol || '').toUpperCase().trim()) || null;
  }

  getKey(symbol) {
    return this.getEntry(symbol)?.key || null;
  }

  getFuturesKey(symbol) {
    return this.getEntry(symbol)?.fut_key || null;
  }

  getSymbol(instrumentKey) {
    return this.byKey.get(String(instrumentKey || '').trim()) || null;
  }

  getSymbolFromFuturesKey(instrumentKey) {
    return this.futKeyToSymbol.get(String(instrumentKey || '').trim()) || null;
  }

  getSubscriptionKeys(symbols = []) {
    const keys = new Set(['NSE_INDEX|Nifty 50']);
    for (const sym of symbols) {
      const entry = this.getEntry(sym);
      if (entry?.key) keys.add(entry.key);
      if (entry?.fut_key) keys.add(entry.fut_key);
    }
    return [...keys];
  }
}
