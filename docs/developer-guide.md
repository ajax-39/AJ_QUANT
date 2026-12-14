# Developer guide

## Architecture

Orderblock is a buildless JavaScript application with native ES modules and a Node HTTP server. Browser libraries and fonts are vendored. No external npm package is required at runtime.

```mermaid
flowchart LR
    NSE[NSE F&O membership] --> Universe[Universe service]
    Yahoo[Yahoo minute and daily candles] --> Market[Market service]
    Universe --> Market
    Market <--> Cache[Local disk cache]
    Market --> API[Local HTTP API]
    API --> App[Browser analytics and workspace]
    App --> Terminal[Terminal iframe]
    App --> Charts[TradingView charts and overlays]
    App <--> Storage[Browser local storage]
```

The Node server fetches/caches market data. Ranking and order blocks run in a browser worker; sectors, journal statistics and risk sizing are calculated in the browser workspace. The terminal iframe receives already analyzed stocks from the parent and adapts them to its canvas/DOM renderer.

## Code map

| Path | Responsibility |
| --- | --- |
| `server.mjs` | Loopback HTTP server, static files, health and Yahoo routes. |
| `server/fno-universe.mjs` | Exchange membership parsing, validation, refresh and last-good manifest. |
| `server/data/fno-universe.json` | Verified membership snapshot; metadata, not cached stock prices. |
| `server/corporate-actions.mjs` | Provider adjustment factors, action-session exclusions and split-safe previous close. |
| `public/assets/exchange-calendar.js` | Shared NSE session/calendar rules and source references. |
| `public/assets/rank-movement.js` | Session-scoped minute rank comparison and entry timing. |
| `server/yahoo.mjs` | Provider calls, candle normalization, session/baseline validation. |
| `server/market-service.mjs` | Paced refreshes, cache persistence, session isolation and coverage. |
| `server/market-content.mjs` | Stable market-content identity; polling timestamps alone do not invalidate charts. |
| `public/assets/app.js` | Main application state, navigation, provider polling, dialogs and chart controls. |
| `public/assets/market-analyzer.js` / `analysis-worker.js` | Worker calculation, latest-request handling and cooperative fallback. |
| `public/assets/chart-loader.js` | Deferred native chart module and disposable loading controller. |
| `server/http-response.mjs` | Negotiated compressed JSON responses. |
| `public/assets/engine.js` | Candle aggregation, independent market analytics and import validation. |
| `public/assets/source-terminal/` | Terminal presentation, feed adapter and theme handling. |
| `public/assets/tv-chart.js` | Native chart controller and order-block/level primitives. |
| `public/assets/order-block-display.js` | Display periods and stable identity for current/historical blocks. |
| `public/assets/chart-labels.js` | Collision-aware label placement. |
| `public/assets/sector-summary.js` | Majority direction and sorted sector/member summaries. |
| `public/assets/journal-analytics.js` | Net P&L, daily equity/drawdown and journal validation. |
| `public/assets/workspace.js` | Home, journal, settings, local feedback and full-stock analysis. |
| `public/assets/sample-data.js` / `universe.js` | Explicit synthetic demonstration only; not production membership. |

## Local API

These routes are served by the local Node process. They are not routes on the visual reference website.

| Method | Route | Response / behavior |
| --- | --- | --- |
| GET | `/health` | Application health JSON. |
| GET | `/api/yahoo/market` | Latest single-session stock snapshot, revision and status. |
| GET | `/api/yahoo/overview` | Early full-universe context with first/latest actual candles; not an analyzed setup snapshot. |
| GET | `/api/yahoo/status` | Scan progress, provider failures, freshness, universe and coverage metadata. |
| GET | `/api/yahoo/refresh` | Applies the shared IST fetch policy and returns cached status. |
| POST | `/api/yahoo/refresh` | Explicit admin/CSRF-protected refresh, with in-flight/minute/cooldown guards. |

The HTTP server accepts GET/HEAD, serves frontend modules directly and binds to `127.0.0.1`. It has no login, journal-write, order-placement or billing API.

Important response concepts:

- `revision` changes for economically relevant candle/baseline/membership changes, rather than every provider poll.
- `session` exposes calendar classification, opening/closing windows and verification status.
- `freshness` exposes per-candle age, fresh counts and timestamp synchronization independently of membership coverage.
- `latestFetchedAt` exposes fresh polling activity independently of the data revision.
- `coverage` contains `eligible`, `available`, `missingSymbols`, `percent` and `complete`.
- `universe` identifies the exchange source, verification time, stale/error state and unclassified members.
- A latest-session snapshot excludes older-session members instead of silently mixing their dates.

## Storage and lifecycle

| Data | Owner |
| --- | --- |
| Membership and Yahoo cache | Node process, `.cache/` files. |
| Journal, watchlist, preferences | Server-owned per-user SQLite workspace; namespaced browser cache and conflict-aware synchronization. |
| Imported market dataset | Current browser tab. |
| Demo candles | Explicit browser-generated synthetic dataset. |

The browser polls provider status, fetches a new snapshot when its revision changes, analyzes that snapshot and updates visible views. Identical data keys are not repeatedly structured-cloned into the terminal iframe. The chart preserves its visible range on same-stock/same-interval data/theme updates; selecting a new interval still changes the displayed aggregation.

On shutdown the server closes its listener. Restart it after backend changes. Static assets use no-cache headers; reload the page after editing browser modules.

## Development commands

```bash
npm run dev
npm test
npm run check
```

Windows PowerShell can use `npm.cmd`. Tests use Node's built-in runner and fixtures; a live provider/account is not needed. CI runs syntax checks and tests on Node.js 22/24 across Ubuntu/Windows.

There is no bundler or generated build directory. Run npm ci to install the pinned server dependency; node_modules remains ignored.

See [performance.md](performance.md) for staged loading, fallback behavior and measured tradeoffs.

## Working on analytics

Read [data-and-calculations.md](data-and-calculations.md) before changing the engine. Keep the following distinctions explicit:

- Candle observations versus estimates, particularly depth, liquidity and OI.
- Previous-close quoted return versus session-open direction/flow.
- Completed five-minute structure versus the chart's selected display interval.
- An unavailable provider result versus a deliberately selected synthetic demo.
- Full eligible membership versus successfully loaded, current-session coverage.

Add deterministic tests for meaningful changes to these boundaries. A missing price/sector/zone should remain identifiable, rather than being invented to make a chart look complete.

## Frontend verification

For chart/layout changes, manually inspect desktop and mobile, light/dark, both directional cards and an expanded sidebar. Check complete percentage/price glyphs, chart containment, hover-to-detail, label collisions, interval persistence and a partial-coverage state.

The committed screenshots document the product, not an automated browser-test dependency. Local profiling reports, raw captures and generated test screenshots are intentionally excluded.

## Adding another provider

Kotak Neo is a candidate, not an implemented adapter. A future integration should preserve the normalized candle contract and explicit provenance while adding genuine field availability. Broker authentication belongs on the server; never ship access tokens in frontend modules or commit them to the repository.

Do not label OHLCV-derived estimates as actual depth, aggressor flow or OI. Cash-equity and futures-contract identity must remain distinct.

## Contributing and repository hygiene

1. Use a topic branch and keep changes scoped.
2. Run tests and syntax checks.
3. Verify affected product flows and update docs/screenshots when their behavior changes.
4. Keep `.cache/`, `.backups/`, raw research captures, personal exports, tokens and generated reports out of commits.

Version 3 provides server-owned authentication, admin/user roles and private persistent workspaces. See [accounts and deployment](accounts-and-deployment.md) for boundaries, proxy configuration and verification scope.

## Decision context modules

- `public/assets/conviction.js` owns weighted conviction arithmetic and setup-evidence explanations. Its score result is emitted by both worker and fallback analytics. Do not duplicate the formula in presentation code.
- `public/assets/detail-navigation.js` captures symbol order at opening and resolves it against the latest snapshot. It never wraps into a different context or re-sorts an open detail on a minute update.
- `sector-summary.js` owns mean/median, valid-value denominators, majority direction and descending metric ordering. UI colours follow the selected metric; breadth direction stays independent.

The additions table in the README tracks the available provider, layout and recording work. A new provider must expose supported fields and units before OI-derived UI is enabled.

## Loading protocol (1.8.1)

`boot.js` applies saved theme and route before first paint, begins the market/overview requests, and preloads terminal resources only for the terminal route. Frame navigation waits until parsing has completed; the parent also checks the frame readiness flag to recover an early ready message. Home leaves the frame unloaded.

The market API remains JSON by default. An `Accept: application/vnd.orderbook.market-v1` request negotiates the versioned OBM1 representation from `market-wire.js`; gzip and `Vary: Accept, Accept-Encoding` preserve negotiation. Every stock and candle is retained. Decode cooperatively yields between stocks. The worker receives start/append/finish messages in small batches, while retaining compatibility with its original single-message request. The parent-to-terminal handoff also uses start/append/finish batches; only a completed revision replaces the displayed market. Computation and ranking rules are unchanged.

`market-scheduler.mjs` owns a single backend timer; `fetch-policy.mjs` owns market/closing/idle decisions and bounded off-hours recovery. `exchange-calendar.js` owns explicit IST session/date semantics. Browser polling reads cached state and backs off while closed/hidden. See [market time and fetching](market-time-and-fetching.md). The overview never feeds order-block analysis.

## Page loading and deferred phone sections (1.8.2)

`loading-ui.js` owns market-page state: loading, ready or unavailable. An existing snapshot stays visible during refresh/failure. Empty first-load boards stay pending until scan/analysis completion; settled failures get a retry action. Local forms and journal data do not wait for market data. Static page-specific skeletons in `index.html` are visible even before the main module finishes loading; `loading.css` is shared with terminal popup charts and respects reduced motion. Home retains its initial skeleton template for retry and shows pick placeholders while full rankings are pending.

The phone renderer publishes its Market section first. Its deferred-section record owns an intersection observer, a start gate and a completion promise. Scrolling into the reserved remainder starts the full build; station, pick and jump actions await that same completion. The full stock model is already analyzed, so deferred DOM/canvas creation does not reduce scan coverage. Tier/card construction yields between tiles. Theme/data/layout changes cancel the previous record; desktop switches release it. The normal full-page path remains available without IntersectionObserver.

Native chart failures clear the skeleton and expose Retry chart. The module loader resets failed promises and uses a fresh entry-module URL on retry. A removed controller does not create a late chart.

## Board and evidence platform (2.0.0)

[Providers and recordings](providers-and-recordings.md) documents the public API, token handling, file formats and storage. BoardService uses a Node worker to analyze all available eligible stocks. Board tokens pin exact provider snapshots; flow and stock detail requests consume that token. SessionStore records compressed, integrity-checked deltas and capture-time Day ranks. DerivativeStore never manufactures OI from candle volume. The active provider's ID isolates caches and is preserved in status and snapshots.

Classic is the default and supports Day. The optional Modern terminal uses CSS grid and viewport SVG coordinates. The native layout hides unused legacy effects before first paint and coalesces drawing requests. Theme variables update existing SVG paths; popup/detail charts keep their own interval and viewport. Optional raster logos remain local.

Run npm run check to validate every browser/server/test/script module; npm test uses temporary directories and deterministic fixtures. No credentials or real OI imports belong in tests. All private caches and runtime ownership metadata remain ignored.

In 2.0.1, preview messages carry their revision key. A completed revision owns its full flow and is not replaced by a duplicate summary during navigation. Repeated completed revisions repaint the retained data. Classic rendering waits for feed readiness. `observed-flow.js` owns actual return points, missing-minute breaks, gap annotations, projected endpoints and extrema-preserving display sampling; Modern no longer clips stock paths at zero. Connector geometry uses those projected endpoints and the plot/overlay SVG transformation matrices, so responsive scaling cannot separate the connection from its source observation.

## Mobile workspace (2.0.2)

`mobile-ui.js` owns the page-navigation disclosure and closes it on route changes, Escape or wider layouts. It clones trusted navigation links without duplicate IDs and refreshes their accessible labels/counts on opening. `mobile.css` scopes touch controls, compact status/toolbar, the Options sheet and stock detail layout to phones. The Modern renderer owns its Market/Rankings/Setups state; CSS exposes one panel below 980px. Inactive panes retain data, chart drawing skips hidden geometry, and existing observers paint newly visible mini charts. Sector context is a temporary overlay rather than extra chart height. Desktop still displays all three regions together.

In 2.0.3, rankAnalyzedStocks owns two separate selections: leader/leaderRank for current top-stock cards, and pick for qualified structural setups. Reranking clears prior selection flags before assigning them. Board summaries include genuine five-minute candles for leaders even without zones. Classic uses a single card shell for every leader. Missing setup levels render as em dashes; price-candles.js supplies a price/VWAP plot when no structural block exists. Confirmed setups add their zone overlays within the same shell. The obsolete separate leader-card renderer has been removed. Home and Modern use the same leader selection; the qualified Order Blocks list retains its existing pick rules.

The board uses the latest minute shared by the recently updating stocks. During a sequential provider refresh this may hold the previous minute until the other stocks catch up. Genuinely older stocks remain unavailable rather than rewinding the whole market. The worker, flow and detail history use that same cutoff. Recorded rank history retains its actual rank timestamp separately from the raw capture timestamp.


## Workspace tools and provider access

See [the workspace guide](workspace.md) for saved views, comparisons, completed-candle indicators, chart notes, private alerts, genuine-capture replay and Kotak sharing. Configure Kotak tokens in Administration (linked from Settings). Token presence is separate from authenticated connection readiness; the live adapter remains pending. Existing Yahoo session paths and account databases are preserved.
