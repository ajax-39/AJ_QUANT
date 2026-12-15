# Single Data Provider Architecture - Implementation Plan

## Problem Statement

**Current Issue:** Multiple parts of the application independently fetch market data:
- Server-side REST scans (`market-service.mjs`)
- WebSocket live feed (`upstox-ws.mjs`)
- Client-side polling (`app.js` → `/api/yahoo/status`, `/api/market/board`)
- Each browser tab/component can trigger separate API calls
- No centralized cache or data-sharing mechanism across the entire application

**Result:** Unnecessary API calls, potential rate limit violations, inconsistent data state across tabs/views.

---

## Reference Architecture: AJAX_QUANT

The `AJAX_QUANT` project solved this with a **MarketBus** architecture:

```
Provider (Upstox/Zerodha/Dhan)
      ↓
MarketBus (EventEmitter)
      ↓
  ┌───┴───┬────────┬──────────┬───────────┐
  │       │        │          │           │
Tredye  Market  BlockRadar  Replay  All UI Tabs
        Lab                  Lab
```

### Key Components (from AJAX_QUANT)

#### 1. **MarketDataProvider** (Base Interface)
```js
// data-hub/providers/base-provider.js
class MarketDataProvider {
  getStatus()                    // Connection status
  isConnected()                  // Boolean check
  updateConfig(cfg)              // Runtime config update
  async verifyAccessToken(token) // Token validation
  getAuthUrl(state)              // OAuth URL
  async exchangeCode(code)       // Code → token exchange
  async ensureInstruments()      // Load instrument master
  getInstrumentKey(symbol)       // Symbol → broker key
  async buildBaseline(options)   // 50-day daily data
  async startStream(bus)         // Start WebSocket → MarketBus
  stopStream()                   // Cleanup
  getStreamStatus()              // Stream health
}
```

**All broker APIs implement this interface** → zero code changes to swap providers.

#### 2. **MarketBus** (Central Event Hub)
```js
// data-hub/bus/market-bus.js
class MarketBus extends EventEmitter {
  publishBaseline(baselineEvents)  // Daily 50-day data once at session start
  backfillCandles(candles)         // Historical intraday backfill
  publishLiveTicks(ticks)          // Real-time tick stream (LIVE mode)
  publishReplayTicks(ticks)        // Replay mode ticks
  
  // Events emitted:
  // - 'raw_tick': immediate tick for recording
  // - 'tick': batched ticks for ranking engines (every 900ms)
  // - 'candle': closed 1m/3m/5m bars
  // - 'baseline': 50-day daily data
  // - 'mode': LIVE / REPLAY switch
}
```

**All consumers listen to MarketBus events** → one source of truth.

#### 3. **Data Flow**
```
Session Start (9:15 AM):
  Provider.buildBaseline()
    → MarketBus.publishBaseline([...50-day data])
    → engines receive 'baseline' event

  Provider.startStream(bus)
    → WebSocket connects
    → ticks → MarketBus.publishLiveTicks([...])
    → MarketBus aggregates 1m/3m/5m candles
    → MarketBus.emit('tick', batchedTicks)
    → MarketBus.emit('candle', closedBar)

Engines & UI:
  bus.on('baseline', data => { /* cache 50-day baseline */ })
  bus.on('tick', batch => { /* update rankings */ })
  bus.on('candle', bar => { /* update charts */ })
```

**NO REST POLLING DURING MARKET HOURS.** WebSocket is the only live data source.

---

## Proposed Architecture for Orderbook-main

### Phase 1: Centralize Server-Side Data Flow

Create a `MarketHub` (similar to `MarketBus`) that owns all data flow:

```
UpstoxProvider / YahooProvider
       ↓
   MarketHub
       ↓
  ┌────┴─────┬──────────┬──────────┐
  │          │          │          │
BoardService  Terminal  Liquidity  Settings
(rankings)   (charts)   (depth)    (config)
```

#### Implementation Steps

**Step 1.1:** Create `server/market-hub.mjs`
```js
import { EventEmitter } from 'node:events';

class MarketHub extends EventEmitter {
  constructor({ market, benchmark } = {}) {
    super();
    this.market = market;      // MarketService instance
    this.benchmark = benchmark; // BenchmarkService instance
    this.mode = 'LIVE';        // 'LIVE' | 'REPLAY'
    this.cachedBaseline = new Map();  // symbol → 50-day daily
    this.latestSnapshot = null;        // Last market snapshot
    this.lastEmitAt = 0;
  }

  async init() {
    // Wire WebSocket updates
    if (this.market.liveFeed) {
      this.market.liveFeed.onUpdates = (updates) => {
        this.market.applyLiveUpdates(updates);
        this.emit('live_ticks', updates);
        this.emitSnapshotIfChanged();
      };
    }
  }

  async loadBaseline() {
    // Fetch 50-day daily for all universe stocks (once per session)
    // Cache in this.cachedBaseline
    // Emit 'baseline' event
  }

  emitSnapshotIfChanged() {
    const snap = this.market.snapshot();
    if (snap.revision !== this.latestSnapshot?.revision) {
      this.latestSnapshot = snap;
      this.emit('snapshot', snap);
    }
  }

  getLatestSnapshot() {
    return this.latestSnapshot || this.market.snapshot();
  }
}
```

**Step 1.2:** Modify `server.mjs` and `utility-api.mjs`
- Instantiate `MarketHub` with `market` and `benchmark` dependencies
- Wire all endpoints to read from `hub.getLatestSnapshot()` instead of calling `market.snapshot()` directly
- Replace direct `market.refresh()` calls with `hub.requestRefresh()` (which checks if WS is active first)

**Step 1.3:** Update `board-service.mjs`, `benchmark-service.mjs`
- Subscribe to `hub.on('snapshot', ...)` instead of polling
- Cache rankings and only recalculate when snapshot revision changes

---

### Phase 2: Client-Side Single Data Source

Create a **client-side `DataHub`** that all UI components subscribe to:

```
Server /api/yahoo/status (status only, no data)
       ↓
Client DataHub (singleton)
       ↓
  ┌────┴─────┬──────────┬──────────┐
  │          │          │          │
Terminal   Order     Liquidity  Settings
  View    Blocks       View       Panel
```

#### Implementation Steps

**Step 2.1:** Create `public/assets/data-hub.js`
```js
class DataHub extends EventTarget {
  constructor() {
    super();
    this.snapshot = null;
    this.status = null;
    this.revision = -1;
    this.pollTimer = null;
  }

  async init() {
    await this.pollStatus();
    this.startPolling();
  }

  async pollStatus() {
    const res = await fetch('/api/yahoo/status');
    this.status = await res.json();
    
    // Only fetch market data if revision changed
    if (this.status.revision !== this.revision) {
      await this.fetchMarketData();
    }
    
    this.dispatchEvent(new CustomEvent('status', { detail: this.status }));
  }

  async fetchMarketData() {
    const res = await fetch('/api/market/board?window=day');
    const data = await readMarketResponse(res);
    
    this.snapshot = data.stocks;
    this.revision = data.revision;
    
    this.dispatchEvent(new CustomEvent('snapshot', { detail: this.snapshot }));
  }

  startPolling() {
    const delay = marketPollDelay(this.status, Date.now(), document.hidden);
    this.pollTimer = setTimeout(() => this.pollStatus(), delay);
  }

  getSnapshot() {
    return this.snapshot;
  }

  getStatus() {
    return this.status;
  }
}

// Singleton export
export const dataHub = new DataHub();
```

**Step 2.2:** Modify `public/assets/app.js`
```js
import { dataHub } from './data-hub.js';

// Remove pollYahoo() logic
// Replace with DataHub subscriptions:

dataHub.addEventListener('status', (e) => {
  yahooStatus = e.detail;
  renderYahooStatus();
});

dataHub.addEventListener('snapshot', (e) => {
  market = e.detail;
  recalculate();
  render();
});

// On page load:
await dataHub.init();
```

**Step 2.3:** Update all views (`terminal-view`, `orderblocks-view`, etc.)
- Remove individual data fetching
- Subscribe to `dataHub` events
- Read from `dataHub.getSnapshot()` for rendering

---

### Phase 3: Cross-Tab Communication

Use **BroadcastChannel** so only ONE tab polls, all others listen:

```js
// In data-hub.js
class DataHub extends EventTarget {
  constructor() {
    super();
    this.channel = new BroadcastChannel('orderbook-data');
    this.isLeader = false;
    
    this.channel.onmessage = (e) => {
      if (e.data.type === 'snapshot') {
        this.snapshot = e.data.payload;
        this.revision = e.data.revision;
        this.dispatchEvent(new CustomEvent('snapshot', { detail: this.snapshot }));
      }
      if (e.data.type === 'status') {
        this.status = e.data.payload;
        this.dispatchEvent(new CustomEvent('status', { detail: this.status }));
      }
    };
  }

  async init() {
    // Leader election: first tab to load becomes leader
    await this.electLeader();
    
    if (this.isLeader) {
      await this.pollStatus();
      this.startPolling();
    } else {
      // Follower: request snapshot from leader
      this.channel.postMessage({ type: 'request-snapshot' });
    }
  }

  async electLeader() {
    // Simple: use localStorage flag + timestamp
    const leaderTs = parseInt(localStorage.getItem('orderbook-leader-ts') || '0');
    const now = Date.now();
    
    if (now - leaderTs > 10000) {
      // Leader inactive or doesn't exist
      localStorage.setItem('orderbook-leader-ts', now);
      this.isLeader = true;
      
      // Keep renewing leader status
      this.leaderInterval = setInterval(() => {
        localStorage.setItem('orderbook-leader-ts', Date.now());
      }, 5000);
    }
  }

  async pollStatus() {
    const res = await fetch('/api/yahoo/status');
    this.status = await res.json();
    
    if (this.status.revision !== this.revision) {
      await this.fetchMarketData();
    }
    
    // Broadcast to all tabs
    this.channel.postMessage({
      type: 'status',
      payload: this.status,
    });
    
    this.dispatchEvent(new CustomEvent('status', { detail: this.status }));
  }

  async fetchMarketData() {
    const res = await fetch('/api/market/board?window=day');
    const data = await readMarketResponse(res);
    
    this.snapshot = data.stocks;
    this.revision = data.revision;
    
    // Broadcast to all tabs
    this.channel.postMessage({
      type: 'snapshot',
      payload: this.snapshot,
      revision: this.revision,
    });
    
    this.dispatchEvent(new CustomEvent('snapshot', { detail: this.snapshot }));
  }
}
```

**Result:** Only the leader tab polls API. All other tabs receive updates via BroadcastChannel.

---

## Implementation Checklist

### Server-Side (Phase 1)
- [ ] Create `server/market-hub.mjs` with EventEmitter architecture
- [ ] Wire `UpstoxLiveFeed.onUpdates` → `MarketHub.emit('live_ticks')`
- [ ] Add `loadBaseline()` method (fetch 50-day daily once per session)
- [ ] Update `server.mjs` to instantiate `MarketHub`
- [ ] Modify `utility-api.mjs` endpoints to use `hub.getLatestSnapshot()`
- [ ] Update `board-service.mjs` to subscribe to `hub.on('snapshot')`
- [ ] Add tests for `MarketHub` event flow
- [ ] Verify all 185 tests still passing

### Client-Side (Phase 2)
- [ ] Create `public/assets/data-hub.js` as singleton
- [ ] Replace `pollYahoo()` in `app.js` with `dataHub.addEventListener()`
- [ ] Update all views to subscribe to DataHub events
- [ ] Remove redundant fetch calls from individual components
- [ ] Test: open one tab, verify data loads and updates
- [ ] Test: change views within one tab, verify no extra API calls

### Cross-Tab (Phase 3)
- [ ] Add BroadcastChannel leader election to `data-hub.js`
- [ ] Implement cross-tab snapshot broadcasting
- [ ] Add leader heartbeat + failover mechanism
- [ ] Test: open 3 tabs, verify only leader polls API
- [ ] Test: close leader tab, verify new leader elected
- [ ] Test: follower tabs receive real-time updates

### Cache Optimization
- [ ] Add localStorage cache for last snapshot (persist across page reloads)
- [ ] Implement cache invalidation on session date change
- [ ] Add cache TTL (expire after market close)
- [ ] Show "Loading from cache..." indicator on initial load

---

## Expected Benefits

| Metric | Before | After |
|---|---|---|
| REST API calls during market hours | ~12,208 / 30 min | 0 (WebSocket only) |
| Client polling frequency per tab | Every 5s × N tabs | Once per 5s total (leader only) |
| Duplicate data fetches on tab switch | Yes (re-fetch on every view change) | No (read from cache) |
| Cross-tab data consistency | Each tab has own state | All tabs share one state |
| Rate limit risk | High (429 errors) | Minimal (WS + minimal REST) |

---

## Open Questions for User

1. **Scope Confirmation:**
   - Should we implement all 3 phases, or start with Phase 1 (server-side only)?
   - Any specific views/features that need data first?

2. **Cache Strategy:**
   - Should baseline (50-day daily) be cached to disk or just in-memory?
   - Max cache age before forced refresh?

3. **Error Handling:**
   - What should happen if WebSocket disconnects mid-session?
   - Should REST fallback kick in automatically or require manual refresh?

4. **UI Feedback:**
   - Show "Live" / "Cached" indicator in status bar?
   - Display last-update timestamp for each data source?

5. **Testing:**
   - Should we add E2E tests for multi-tab scenarios (using Playwright/Puppeteer)?
   - Any specific edge cases to cover?

---

## Next Steps

**Immediate:**
1. ✅ Update `PROGRESS.md` with Dec 15 changes
2. ✅ Create this implementation plan document
3. ⏳ **Wait for user confirmation on scope and approach**

**After Confirmation:**
4. Start Phase 1: Create `server/market-hub.mjs`
5. Wire WebSocket → MarketHub → all endpoints
6. Add tests and verify no regressions
7. Update `PROGRESS.md` after each phase completion

---

## References

- **AJAX_QUANT MarketBus:** `Y:\Project\Open Sorce Dashboard\AJAX_QUANT\data-hub\bus\market-bus.js`
- **Base Provider Interface:** `Y:\Project\Open Sorce Dashboard\AJAX_QUANT\data-hub\providers\base-provider.js`
- **Current Orderbook MarketService:** `server/market-service.mjs`
- **Current Upstox WebSocket:** `server/upstox-ws.mjs`
- **Current Client Polling:** `public/assets/app.js` (line 553+)

---

**Document Status:** 📋 **PENDING USER REVIEW**

Waiting for user confirmation on:
- Implementation scope (which phases to do now)
- Cache strategy preferences
- Error handling approach
- UI feedback requirements
