# Architecture Comparison: Current vs Proposed

## Current Architecture (Multi-Source, Redundant)

```
┌─────────────────────────────────────────────────────────────┐
│                      UPSTOX API                             │
│                 (Rate Limit: 2,000/30min)                   │
└──────────────┬──────────────┬───────────────────────────────┘
               │              │
               │              │ Every 63s during market hours
               │              │
        ┌──────▼─────┐  ┌────▼──────┐
        │ WebSocket  │  │   REST    │
        │ Live Feed  │  │  Scanner  │
        │ (upstox-ws)│  │ (market-  │
        │            │  │  service) │
        └──────┬─────┘  └────┬──────┘
               │              │
               │              │ 218 stocks × 2 calls
               │              │ = 436 calls per scan
               │              │
        ┌──────▼──────────────▼──────┐
        │    MarketService            │
        │  (stocks Map in memory)     │
        └──────┬──────────────────────┘
               │
        ┌──────▼──────────────────────┐
        │   Server Endpoints          │
        │  /api/yahoo/status          │
        │  /api/market/board          │
        └──────┬──────────────────────┘
               │
        ┌──────▼──────────────────────┐
        │   Client Polling            │
        │   (every 5s per tab)        │
        └──────┬──────────────────────┘
               │
      ┌────────┼────────┬──────────┐
      │        │        │          │
  ┌───▼───┐ ┌─▼────┐ ┌─▼────┐  ┌─▼────┐
  │ Tab 1 │ │ Tab 2│ │ Tab 3│  │ Tab N│
  │ app.js│ │app.js│ │app.js│  │app.js│
  └───┬───┘ └──┬───┘ └──┬───┘  └──┬───┘
      │        │        │          │
  ┌───▼───┐ ┌──▼───┐ ┌──▼───┐  ┌──▼───┐
  │Terminal││Order │ │Liquid│  │Settings│
  │  View  ││Blocks│ │ ity  │  │        │
  └────────┘└──────┘ └──────┘  └────────┘
```

**Problems:**
- ❌ WebSocket + REST both running (redundant)
- ❌ Each tab polls independently
- ❌ View changes trigger new fetches
- ❌ No cache sharing across tabs
- ❌ 12,208 REST calls/30min (6× rate limit)

---

## Proposed Architecture (Single Source, Cached)

```
┌─────────────────────────────────────────────────────────────┐
│                      UPSTOX API                             │
│                 (Rate Limit: 2,000/30min)                   │
└──────────────┬──────────────────────────────────────────────┘
               │
               │ ONE source active at a time:
               │ - WebSocket during market hours
               │ - REST for session backfill & close
               │
        ┌──────▼─────┐
        │  Provider  │  (Upstox / Yahoo)
        │  Adapter   │
        └──────┬─────┘
               │
        ┌──────▼──────────────────────┐
        │      MarketHub              │
        │   (EventEmitter)            │
        │                             │
        │  .on('baseline')  50-day    │
        │  .on('live_ticks') realtime │
        │  .on('snapshot')  board     │
        └──────┬──────────────────────┘
               │
      ┌────────┼────────┬──────────┐
      │        │        │          │
  ┌───▼───┐ ┌─▼────┐ ┌─▼────┐  ┌─▼────┐
  │Board  │ │Terminal││Liquid│ │Bench-│
  │Service│ │        ││ ity  │ │mark  │
  └───┬───┘ └──┬───┘  └──┬───┘ └──┬───┘
      │        │         │         │
      └────────┼─────────┴─────────┘
               │
        ┌──────▼──────────────────┐
        │   Server Endpoints      │
        │  /api/yahoo/status      │
        │  /api/market/board      │
        └──────┬──────────────────┘
               │
        ┌──────▼──────────────────┐
        │   Client DataHub        │
        │   (singleton)           │
        │                         │
        │  Leader Tab Polling     │
        │  (5s interval)          │
        └──────┬──────────────────┘
               │
        ┌──────▼──────────────────┐
        │   BroadcastChannel      │
        │   'orderbook-data'      │
        └──────┬──────────────────┘
               │
      ┌────────┼────────┬──────────┐
      │        │        │          │
  ┌───▼───┐ ┌─▼────┐ ┌─▼────┐  ┌─▼────┐
  │ Tab 1 │ │ Tab 2│ │ Tab 3│  │ Tab N│
  │LEADER │ │listen│ │listen│  │listen│
  └───┬───┘ └──┬───┘ └──┬───┘  └──┬───┘
      │        │        │          │
      └────────┴────────┴──────────┘
               │
      ┌────────┴────────┐
      │  Shared Cache   │
      │  (localStorage) │
      └─────────────────┘
```

**Benefits:**
- ✅ Single data source (WS or REST, never both)
- ✅ One tab polls, others listen
- ✅ View changes read from cache
- ✅ All tabs share same state
- ✅ ~436 REST calls/session (backfill only)

---

## Data Flow Comparison

### Current: Multi-Fetch on View Change

```
User clicks "Order Blocks" tab
  ↓
app.js checks view state
  ↓
Calls render()
  ↓
render() → recalculate()
  ↓
recalculate() → fetch('/api/market/board?window=day')
  ↓
Server: market.snapshot() → 218 stocks analyzed
  ↓
Response: 1.2 MB JSON
  ↓
Client: re-rank, re-filter, re-render
```

**Time:** 200-500ms per view change  
**Data:** 1.2 MB re-downloaded  
**Server:** Full board re-analysis

---

### Proposed: Instant Cache Read

```
User clicks "Order Blocks" tab
  ↓
app.js checks view state
  ↓
Calls render()
  ↓
render() → dataHub.getSnapshot()
  ↓
Read from memory (no fetch)
  ↓
Filter + render (cached data)
```

**Time:** <10ms  
**Data:** 0 bytes (cached)  
**Server:** No load

---

## API Call Reduction

### During Market Hours (6.5 hours = 390 minutes)

| Source | Before | After | Reduction |
|---|---|---|---|
| **REST Scanner** | 390min ÷ 1.05min = 371 scans<br/>371 × 218 × 2 = **161,756 calls** | 1 backfill × 218 × 2 = **436 calls** | **-99.7%** |
| **Client Polling (3 tabs)** | 390min × 60s × 3 tabs = **70,200 polls**<br/>(status only, not data) | 390min × 60s = **23,400 polls**<br/>(one leader only) | **-66.7%** |
| **WebSocket** | ∞ ticks (continuous) | ∞ ticks (same) | No change |

**Total REST reduction:** 161,756 → 436 calls = **99.7% fewer API calls**

---

## Cross-Tab Efficiency

### Current: N Tabs = N× Load

```
3 tabs open:
  Tab 1: polls /api/yahoo/status every 5s
  Tab 2: polls /api/yahoo/status every 5s  
  Tab 3: polls /api/yahoo/status every 5s
  
Result: 3 × 12 polls/min = 36 polls/min total
```

---

### Proposed: N Tabs = 1× Load

```
3 tabs open:
  Tab 1 (leader): polls /api/yahoo/status every 5s
  Tab 2 (follower): listens to BroadcastChannel
  Tab 3 (follower): listens to BroadcastChannel
  
Result: 1 × 12 polls/min = 12 polls/min total
```

**Savings:** 66.7% reduction in client polling

---

## Cache Strategy

### Server-Side (MarketHub)

```js
MarketHub {
  cachedBaseline: Map<symbol, dailyBars[]>
    ↓
  Fetch once at session open (9:15 AM)
    ↓
  Valid until: next session (tomorrow 9:15 AM)
    ↓
  Size: ~218 stocks × 50 days × 100 bytes = ~1 MB
}
```

---

### Client-Side (DataHub)

```js
DataHub {
  localStorage.set('orderbook-snapshot', {
    timestamp: 1734241500000,
    sessionDate: '2026-12-15',
    revision: 42,
    stocks: [...218 analyzed stocks]
  })
    ↓
  Valid until: sessionDate changes
    ↓
  Max age: 24 hours
    ↓
  Size: ~1.5 MB (compressed)
}
```

**On page reload:**
1. Read from localStorage
2. Check if `sessionDate === today` && `age < 24h`
3. If valid → render immediately
4. Then poll for updates in background

**Result:** Near-instant page load (no spinner)

---

## Leader Election Algorithm

```
On page load:

1. Read localStorage.get('orderbook-leader-ts')
2. If (now - leaderTs > 10 seconds):
     ↳ I'm the new leader
     ↳ Set localStorage.set('orderbook-leader-ts', now)
     ↳ Start polling API
3. Else:
     ↳ I'm a follower
     ↳ Listen to BroadcastChannel
     ↳ Request snapshot from leader

Leader heartbeat:
  Every 5 seconds:
    localStorage.set('orderbook-leader-ts', now)

Follower check:
  Every 10 seconds:
    If (now - leaderTs > 10 seconds):
      ↳ Leader is dead
      ↳ Promote myself to leader
```

**Failover time:** <10 seconds  
**Network cost:** Zero (localStorage only)

---

## Implementation Complexity

| Phase | Effort | Files Modified | Tests Added | Risk |
|---|---|---|---|---|
| **Phase 1: Server MarketHub** | 🟡 Medium | 3-4 files | 5-8 tests | Low |
| **Phase 2: Client DataHub** | 🟢 Low | 2-3 files | 3-5 tests | Low |
| **Phase 3: Cross-Tab** | 🟡 Medium | 1 file | 4-6 tests | Medium |

**Total estimated time:** 6-8 hours for all 3 phases

---

## Rollback Plan

Each phase is independently reversible:

**Phase 1 (Server MarketHub):**
- Keep old `market.snapshot()` calls as fallback
- Add feature flag: `USE_MARKET_HUB=true/false`
- If issues → flip flag, restart server

**Phase 2 (Client DataHub):**
- Keep old `pollYahoo()` as commented code
- Add feature flag: `USE_DATA_HUB=true/false`
- If issues → flip flag, reload page

**Phase 3 (Cross-Tab):**
- BroadcastChannel is opt-in
- If not supported → fallback to per-tab polling
- Zero breaking changes

---

## Success Metrics

| Metric | Target | How to Measure |
|---|---|---|
| REST calls/30min | <500 | Monitor server logs |
| Client poll frequency | 1 leader only | Check DevTools Network tab |
| Page load time | <100ms cached | Performance API |
| Cross-tab sync delay | <1s | Manual testing |
| Memory usage | <50 MB per tab | Chrome Task Manager |
| Rate limit errors | 0 (zero 429s) | Server error logs |

---

**Next Step:** User confirmation on which phases to implement first.
