# Orderbook-main — Codebase Map

> Reference for AI agents: what every significant file does, what is safe to modify, and what must never be touched without explicit user approval.

---

## Safety Legend

| Tag                           | Meaning                                                                                                       |
| :---------------------------- | :------------------------------------------------------------------------------------------------------------ |
| 🔴 CORE — NEVER ALTER         | Core math / engine logic. Touch only to verify SHA256; never modify thresholds, formulas, or ranking weights. |
| 🟡 ADAPTER — MODIFY WITH CARE | Data-input or output adapters. Math untouched; only I/O wiring changes are allowed.                           |
| 🟢 EXTEND FREELY              | UI, routes, config, test files. Safe to add, modify, or extend.                                               |
| ⚫ RUNTIME / GITIGNORED       | Generated at runtime or contains secrets. Never commit.                                                       |

---

## 1. Entry Point & Server

| File           | Tag | What It Does                                                                                                                                                                                                                          |
| :------------- | :-: | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `server.mjs`   | 🟢  | App entry point. Imports all server modules, initializes `UpstoxAuth` / `UpstoxProvider` / `UpstoxLiveFeed`, creates `MarketService`, `auth`, `utilityApi`, starts HTTP server on port 5173. **Provider detection logic lives here.** |
| `start.cmd`    | 🟢  | Windows launcher — runs `npm start`.                                                                                                                                                                                                  |
| `.env`         | ⚫  | Local env overrides (e.g. `PORT`, `ORDERBOOK_PUBLIC_ORIGIN`). Gitignored.                                                                                                                                                             |
| `package.json` | 🟢  | `start`, `dev`, `test`, `check` scripts. Node `>=22.13`. ESM (`"type": "module"`).                                                                                                                                                    |

---

## 2. Server — Upstox Data Layer

| File                            | Tag | What It Does                                                                                                                                                       |
| :------------------------------ | :-: | :----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `server/upstox-auth.mjs`        | 🟡  | `UpstoxAuth`: loads credentials from `.cache/credentials/upstox.json`. `isConnected()` returns true when `access_token` is present.                                |
| `server/upstox.mjs`             | 🟡  | `UpstoxProvider`: fetches historical candles (REST `/v3/historical-candle`) and intraday snapshots. Called by `MarketService` to build the initial stock universe. |
| `server/upstox-ws.mjs`          | 🟡  | `UpstoxLiveFeed`: Upstox WebSocket V3 live stream. Receives `marketFF` / `indexFF` protobuf messages. Sends real-time tick updates to `MarketService`.             |
| `server/upstox-instruments.mjs` | 🟡  | `UpstoxInstrumentMapper`: maps NSE F&O stock symbols to Upstox instrument keys. Used by both `UpstoxProvider` and `UpstoxLiveFeed`.                                |
| `server/MarketDataFeedV3.proto` | 🔴  | Upstox protobuf schema. Never modify — it is the binary wire format spec from Upstox.                                                                              |

---

## 3. Server — Market & Board Logic

| File                           | Tag | What It Does                                                                                                                                                                              |
| :----------------------------- | :-: | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `server/market-hub.mjs`        | 🟡  | `MarketHub`: single server-side `EventEmitter` data hub. Owns live-feed callback routing, snapshot deduplication, and provider switching for all services and routes.                     |
| `server/market-service.mjs`    | 🟡  | `MarketService`: top-level orchestrator. Holds the live stock universe, routes incoming ticks from `UpstoxLiveFeed` into stock records, triggers board recalculations, manages the cache. |
| `server/board-service.mjs`     | 🟡  | `BoardService`: coordinates order-block ranking across all stocks. Calls `board-worker.mjs` per stock. Produces the ranked board snapshot exposed via API.                                |
| `server/board-worker.mjs`      | 🔴  | Worker thread: runs order-block calculations for a single stock. Calls the same logic as `public/assets/engine.js` but server-side. **Core ranking math — do not alter.**                 |
| `server/market-scheduler.mjs`  | 🟡  | Schedules market data refreshes (IST market hours awareness). Calls provider at configured intervals.                                                                                     |
| `server/benchmark-service.mjs` | 🟡  | Tracks NIFTY 50 / BANKNIFTY benchmark values for relative strength calculations.                                                                                                          |
| `server/fno-universe.mjs`      | 🟡  | Loads the NSE F&O stock universe list (~218 stocks). Source of truth for which symbols to fetch.                                                                                          |

---

## 4. Server — Yahoo Finance (Fallback)

| File                           | Tag | What It Does                                                                                                                                                          |
| :----------------------------- | :-: | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `server/yahoo.mjs`             | 🟡  | `fetchYahooChart`, `normalizeYahooStock`: fetches candles from Yahoo Finance API and normalizes to the app's internal format. Used only when Upstox is not connected. |
| `server/provider-contract.mjs` | 🟡  | `YahooProvider` class + provider interface definition. Defines the contract all data providers must implement.                                                        |
| `server/provider-registry.mjs` | 🟡  | Maps provider names (`upstox`, `yahoo`, `csv`, `sample`) to their constructors. Used by `utility-api.mjs` for runtime provider switching via the UI.                  |

---

## 5. Server — Auth, Session & Storage

| File                          | Tag | What It Does                                                            |
| :---------------------------- | :-: | :---------------------------------------------------------------------- |
| `server/auth.mjs`             | 🟡  | Google OAuth + local auth. Creates and validates JWTs (`jose`).         |
| `server/accounts.mjs`         | 🟡  | User account management (create, read, update stored account profiles). |
| `server/session-store.mjs`    | 🟡  | Persists and loads recorded market sessions to `.cache/sessions/`.      |
| `server/historical-store.mjs` | 🟡  | Caches historical candle data to `.cache/historical/`.                  |
| `server/insight-store.mjs`    | 🟡  | Stores per-stock insight annotations.                                   |
| `server/artifact-store.mjs`   | 🟡  | Stores chart annotation artifacts.                                      |
| `server/credential-store.mjs` | 🟡  | Reads/writes `.cache/credentials/`. Used by `UpstoxAuth`.               |
| `server/exchange-archive.mjs` | 🟡  | NSE exchange calendar and historical date utilities.                    |
| `server/fetch-policy.mjs`     | 🟡  | Rate-limiting and retry policy for outbound HTTP fetches.               |

---

## 6. Server — Supporting Services

| File                            | Tag | What It Does                                                            |
| :------------------------------ | :-: | :---------------------------------------------------------------------- |
| `server/utility-api.mjs`        | 🟢  | Mounts all HTTP API routes onto the server. Add new API endpoints here. |
| `server/http-response.mjs`      | 🟢  | Helpers: `sendJson`, `sendBytes`, `acceptsGzip`.                        |
| `server/market-content.mjs`     | 🟡  | Formats market data for API responses.                                  |
| `server/coverage.mjs`           | 🟡  | Tracks which stocks have full candle coverage.                          |
| `server/derivative-store.mjs`   | 🟡  | Loads and caches futures & options derivative data.                     |
| `server/corporate-actions.mjs`  | 🟡  | Applies splits, bonuses, dividends to historical price series.          |
| `server/logo-store.mjs`         | 🟡  | Serves company logo images.                                             |
| `server/user-alerts.mjs`        | 🟡  | Per-user price alert storage and evaluation.                            |
| `server/kotak-verification.mjs` | 🟡  | Kotak Neo API verification flow (legacy, used for data quality checks). |
| `server/kotak-diagnostics.mjs`  | 🟡  | Diagnostic utilities for Kotak data comparison.                         |
| `server/provider-access.mjs`    | 🟡  | Controls which providers a user can access based on account state.      |

---

## 7. Server — Replay & Recording

| File                                        | Tag | What It Does                                                                                                                                                                                                               |
| :------------------------------------------ | :-: | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `server/replay/tick-recorder-plain-csv.mjs` | 🟡  | **Plain CSV tick recorder** (crash-safe). Records live ticks to `.csv` files (no gzip compression). Includes RecordingTracker integration, 12 PM recording limit, gap detection. Writes to `data/replay-tapes/<date>.csv`. |
| `server/replay/tick-recorder.mjs`           | 🟡  | **Gzip tick recorder** (legacy). Records to `.csv.gz` files. Still functional but deprecated in favor of plain CSV for crash recovery.                                                                                     |
| `server/replay/recording-tracker.mjs`       | 🟡  | Tracks recording sessions, gaps from crashes/restarts. Writes logs to `data/recording-logs/<date>.json`.                                                                                                                   |
| `server/replay/baseline-recorder.mjs`       | 🟡  | Records daily baseline snapshots to `data/baselines/<date>.json.gz`. Contains opening state for replay.                                                                                                                    |
| `server/replay/tape-simulator.mjs`          | 🟡  | Loads and replays tape files (both `.csv` and `.csv.gz`). Checkpoint-based playback for analysis.                                                                                                                          |
| `server/replay/gap-aware-simulator.mjs`     | 🟡  | Wrapper around TapeSimulator that shows "data not available" for missing periods.                                                                                                                                          |
| `server/replay/tape-validator.mjs`          | 🟡  | Validates tape files. Auto-detects and validates both plain CSV and gzip formats.                                                                                                                                          |
| `server/replay/checkpoint-audit.mjs`        | 🔴  | Builds 5-min checkpoints and audits ranking performance. Core replay math.                                                                                                                                                 |
| `server/replay/replay-api.mjs`              | 🟢  | HTTP API for replay (`/api/replay/*`). Load tapes, step through playback, export data.                                                                                                                                     |
| `server/replay/clock.mjs`                   | 🟡  | IST time utilities for replay (market hours, trading day detection).                                                                                                                                                       |

---

## 8. Frontend — Core Engine (THE RANKING MATH)

| File                                  | Tag | What It Does                                                                                                                                                                                                                      |
| :------------------------------------ | :-: | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `public/assets/engine.js`             | 🔴  | **THE CLIENT-SIDE CORE.** Implements order-block detection, structural analysis (HH/HL/LH/LL), session anchoring, scoring, and ranking. This is the primary calculation engine. **Never alter weights, thresholds, or formulas.** |
| `public/assets/board-presentation.js` | 🟡  | Renders the ranked stock board in both Classic and Modern views. Reads engine output and formats it for display.                                                                                                                  |
| `public/assets/market-wire.js`        | 🔴  | Binary wire protocol encoder/decoder for transferring market snapshots between server and client. Format must stay in sync with server-side usage.                                                                                |

---

## 8. Frontend — Market Data & State

| File                               | Tag | What It Does                                                                                                                                                        |
| :--------------------------------- | :-: | :------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `public/assets/app.js`             | 🟢  | Main app bootstrap. Provider status display (`renderYahooStatus`, `renderOverview`). Loading indicators (🔄/✅/🟢).                                                 |
| `public/assets/data-hub.js`        | 🟡  | Client-side `DataHub` singleton (`EventTarget`). Owns `/api/market/status` polling, revision-gated board fetches, and `BroadcastChannel` cross-tab leader election. |
| `public/assets/market-analyzer.js` | 🟡  | Client-side market analysis helpers (sector aggregation, breadth).                                                                                                  |
| `public/assets/market-events.js`   | 🟡  | Handles market data events from the server (SSE / polling).                                                                                                         |
| `public/assets/market-tools.js`    | 🟡  | Utility functions used by the market data layer.                                                                                                                    |
| `public/assets/observed-flow.js`   | 🟡  | Tracks and visualises order flow observations per stock.                                                                                                            |
| `public/assets/flow-projection.js` | 🟡  | Projects order flow signals forward in time.                                                                                                                        |
| `public/assets/flow-routing.js`    | 🟡  | Routes flow data to the correct display components.                                                                                                                 |
| `public/assets/session-flow.js`    | 🟡  | Manages session-level flow accumulation.                                                                                                                            |
| `public/assets/stock-order.js`     | 🟡  | Handles stock sort order on the board.                                                                                                                              |
| `public/assets/stock-freshness.js` | 🟡  | Tracks data freshness / staleness per stock.                                                                                                                        |
| `public/assets/universe.js`        | 🟡  | Client-side F&O universe list (mirrors `server/fno-universe.mjs`).                                                                                                  |
| `public/assets/sample-data.js`     | 🟢  | Static sample/demo data for offline testing.                                                                                                                        |

---

## 9. Frontend — Charts

| File                                 | Tag | What It Does                                                                                     |
| :----------------------------------- | :-: | :----------------------------------------------------------------------------------------------- |
| `public/assets/charts.js`            | 🔴  | Main chart renderer. Order-block zones, candle rendering, annotations. Do not alter chart logic. |
| `public/assets/chart-data.js`        | 🟡  | Fetches and prepares OHLCV data for charts.                                                      |
| `public/assets/chart-controls.js`    | 🟢  | Chart control bar (timeframe selector, zoom, indicators toggle).                                 |
| `public/assets/chart-inspection.js`  | 🟡  | Hover/crosshair inspection overlay on charts.                                                    |
| `public/assets/chart-inspection.css` | 🟢  | Styles for chart inspection overlay.                                                             |
| `public/assets/chart-labels.js`      | 🟡  | Renders price labels and axis annotations on charts.                                             |
| `public/assets/chart-loader.js`      | 🟡  | Shows loading state while chart data fetches.                                                    |
| `public/assets/chart-notes.js`       | 🟢  | User-editable text notes anchored to chart positions.                                            |
| `public/assets/chart-indicators.js`  | 🟡  | Additional chart indicators (VWAP, EMA, etc.).                                                   |
| `public/assets/tv-chart.js`          | 🟡  | TradingView Lightweight Charts integration for the stock detail modal.                           |

---

## 10. Frontend — Workspace & Layout

| File                                    | Tag | What It Does                                                              |
| :-------------------------------------- | :-: | :------------------------------------------------------------------------ |
| `public/assets/workspace.js`            | 🟡  | Workspace state management (open stocks, layout mode).                    |
| `public/assets/workspace-layout.js`     | 🟡  | Controls header/panel layout and compact mode.                            |
| `public/assets/workspace.css`           | 🟢  | Workspace panel styles.                                                   |
| `public/assets/workspace-ui.css`        | 🟢  | Workspace toolbar and sidebar styles.                                     |
| `public/assets/responsive-terminal.js`  | 🟡  | Responsive layout manager — switches between compact/full at breakpoints. |
| `public/assets/responsive-terminal.css` | 🟢  | Responsive breakpoint overrides.                                          |
| `public/assets/terminal-focus.js`       | 🟡  | Focus mode: hides outer chrome, Escape to exit.                           |
| `public/assets/terminal-boot.js`        | 🟡  | Terminal boot sequence (loads order book, initiates data flow).           |
| `public/assets/experience.js`           | 🟡  | Manages the overall UI "experience" state machine.                        |
| `public/assets/experience-state.js`     | 🟡  | State definitions and transitions for `experience.js`.                    |
| `public/assets/experience-dom.js`       | 🟡  | DOM helpers used by `experience.js`.                                      |
| `public/assets/experience.css`          | 🟢  | Experience transition animations.                                         |
| `public/assets/viewport-layout.js`      | 🟡  | Tracks viewport dimensions, fires layout-change events.                   |
| `public/assets/landscape.css`           | 🟢  | Short-landscape (mobile rotated) layout overrides.                        |
| `public/assets/focus-layout.css`        | 🟢  | Focus-mode layout overrides.                                              |
| `public/assets/mobile.css`              | 🟢  | Mobile-specific styles.                                                   |
| `public/assets/mobile-ui.js`            | 🟡  | Mobile-specific UI behaviors (swipe, bottom tabs).                        |

---

## 11. Frontend — Auth, Account & Settings

| File                                  | Tag | What It Does                                                     |
| :------------------------------------ | :-: | :--------------------------------------------------------------- |
| `public/assets/login.js`              | 🟡  | Login page logic (Google OAuth flow, error handling).            |
| `public/assets/login-theme.js`        | 🟡  | Login page theme (light/dark).                                   |
| `public/assets/auth.css`              | 🟢  | Login / auth page styles.                                        |
| `public/assets/account-context.js`    | 🟡  | Holds the authenticated user account context app-wide.           |
| `public/assets/account-shell.js`      | 🟡  | Account UI shell (avatar, dropdown).                             |
| `public/assets/account-storage.js`    | 🟡  | Persists account preferences to `localStorage`.                  |
| `public/assets/account-ui.js`         | 🟡  | Account detail panel and settings UI.                            |
| `public/assets/provider-access-ui.js` | 🟡  | UI for switching data providers (Upstox / Yahoo / CSV / Sample). |
| `public/assets/admin-ui.js`           | 🟡  | Admin diagnostics panel (account management).                    |

---

## 12. Frontend — Stock Detail & Analysis

| File                                   | Tag | What It Does                                                   |
| :------------------------------------- | :-: | :------------------------------------------------------------- |
| `public/assets/order-block-display.js` | 🟡  | Renders per-stock order-block zone overlays and score details. |
| `public/assets/order-block-method.js`  | 🟡  | Displays order-block method / signal explanations.             |
| `public/assets/rank-position.js`       | 🟡  | Tracks and animates rank position changes on the board.        |
| `public/assets/rank-movement.js`       | 🟡  | Renders rank movement delta (▲/▼) badges.                      |
| `public/assets/setup-signal.js`        | 🟡  | Renders setup/signal labels per stock.                         |
| `public/assets/conviction.js`          | 🟡  | Displays conviction level per stock.                           |
| `public/assets/detail-navigation.js`   | 🟡  | Stock detail view navigation (prev/next stock).                |
| `public/assets/derivative-panel.js`    | 🟡  | Displays futures & options data in the stock detail panel.     |
| `public/assets/derivatives.js`         | 🟡  | Loads and formats derivative data for display.                 |
| `public/assets/indicator-primitive.js` | 🟡  | Base rendering primitives for custom indicators.               |
| `public/assets/inspection-state.js`    | 🟡  | Manages per-stock inspection / hover state.                    |
| `public/assets/compare-workspace.js`   | 🟡  | Side-by-side stock comparison workspace.                       |
| `public/assets/saved-views.js`         | 🟡  | Save/load named workspace views.                               |
| `public/assets/scanner-options.js`     | 🟡  | Scanner filter options UI.                                     |
| `public/assets/analysis-options.js`    | 🟡  | Analysis configuration options UI.                             |
| `public/assets/analysis-worker.js`     | 🟡  | Web Worker for running off-thread stock analysis.              |

---

## 13. Frontend — Sector, Session & Activity

| File                                     | Tag | What It Does                                       |
| :--------------------------------------- | :-: | :------------------------------------------------- |
| `public/assets/sector-summary.js`        | 🟡  | Renders sector breadth summary bar.                |
| `public/assets/session-calendar.js`      | 🟡  | Session calendar UI (view past recorded sessions). |
| `public/assets/recorded-replay.js`       | 🟡  | Replays a saved session recording in the terminal. |
| `public/assets/activity-inbox.js`        | 🟡  | Activity/notification inbox panel.                 |
| `public/assets/alert-manager.js`         | 🟡  | Manages price alert creation, editing, triggering. |
| `public/assets/journal-analytics.js`     | 🟡  | Trade journal analytics and P&L summary.           |
| `public/assets/home-market.js`           | 🟡  | Home/landing page market preview ticker.           |
| `public/assets/kotak-verification-ui.js` | 🟡  | Kotak data verification UI panel.                  |
| `public/assets/command-palette.js`       | 🟢  | Keyboard command palette (Ctrl+K).                 |

---

## 14. Frontend — Replay Lab

| File                             | Tag | What It Does                                                                                                                                                                                                                                                                                                                                                                                                           |
| :------------------------------- | :-: | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `public/assets/replay-lab.js`    | 🟢  | **Replay Lab UI Controller** (AJAX_QUANT pattern). Bullish/Bearish split 2-column layout. Engine selector (currently OrderBlock only - others to be added). Top 5/10/20 limit selector. Customizable 5 metrics picker (choose from 9 OrderBlock params: Chg%, Dir Str, Eff, Rel Vol, OB Zone, LTP, VWAP, ATR, R:R). Rank delta animation (▲/▼/NEW/=). 5-min scrubber with play/pause. Inspect buttons. Full-day audit. |
| `public/assets/replay-lab.css`   | 🟢  | Replay Lab theme-aware styles. 2-column grid, card-based layout, metrics panel, scrubber controls, audit display.                                                                                                                                                                                                                                                                                                      |
| `public/index.html` (Replay tab) | 🟢  | Replay Lab nav tab (not hidden). Links to `#replay` view.                                                                                                                                                                                                                                                                                                                                                              |

---

## 15. Frontend — Style & Fonts

| File                            | Tag | What It Does                                                                |
| :------------------------------ | :-: | :-------------------------------------------------------------------------- |
| `public/assets/style.css`       | 🟢  | Global design tokens (colors, typography, spacing) for light + dark themes. |
| `public/assets/controls.css`    | 🟢  | Shared form control styles.                                                 |
| `public/assets/utility.css`     | 🟢  | Utility / helper classes.                                                   |
| `public/assets/interaction.css` | 🟢  | Interaction feedback styles (hover, focus, active).                         |
| `public/assets/loading.css`     | 🟢  | Loading skeleton / spinner styles.                                          |
| `public/assets/fonts.css`       | 🟢  | Locally served font faces (Inter Tight, JetBrains Mono, Barlow Condensed).  |
| `public/assets/fonts/`          | ⚫  | Font binary files. Never modify.                                            |

---

## 16. Tests

| Location                      | Tag | What They Cover                                                                                                                                                                                                                         |
| :---------------------------- | :-: | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tests/*.test.mjs` (33 files) | 🟢  | Node built-in test runner. Run with `npm test`. Covers engine logic, board, Upstox provider, Yahoo, session, derivatives, auth, IST scheduling, rendering contracts, performance contracts, and more. Must all pass after every change. |

---

## 17. Runtime Cache & Data (Gitignored)

| Path                             | What It Stores                                                                            |
| :------------------------------- | :---------------------------------------------------------------------------------------- |
| `.cache/credentials/upstox.json` | Upstox API key, secret, access token. **Never commit.**                                   |
| `.cache/sessions/`               | Recorded market session files.                                                            |
| `.cache/historical/`             | Cached historical OHLCV candles.                                                          |
| `.cache/providers/`              | Provider-specific cache (Upstox instrument keys, etc.).                                   |
| `.cache/insights/`               | Per-stock insight annotations.                                                            |
| `.cache/fno-universe.json`       | Cached F&O universe list.                                                                 |
| `.cache/upstox-market.json`      | Last Upstox market snapshot.                                                              |
| `.cache/yahoo-market.json`       | Last Yahoo market snapshot.                                                               |
| `data/replay-tapes/`             | Recorded tick data (`.csv` = plain CSV current format, `.csv.gz` = legacy gzip).          |
| `data/baselines/`                | Daily baseline snapshots (`.json.gz`).                                                    |
| `data/recording-logs/`           | Gap tracking logs (`<date>.json`). Shows recording ranges and gaps from crashes/restarts. |
| `data/configs/replay.json`       | Replay configuration (autoRecord, retentionDays).                                         |

---

## 18. Reference Project

| Path                                                         | Purpose                                                                                                                                                                                                                                |
| :----------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `y:\Project\Open Sorce Dashboard\AJAX_QUANT\`                | Fully working reference dashboard with 5 engines integrated (Order Blocks, Market Lab, Tredye, BlockRadar, OB Scan), unified Master Score, Replay Lab, and 30-day eval architecture. Study patterns here — do not copy files verbatim. |
| `AJAX_QUANT/ai-workspace/ONBOARDING_NEW_PROJECT_PLAYBOOK.md` | 6-step SOP for integrating a new F&O ranking engine. Follow this process for Phase 2+.                                                                                                                                                 |
| `AJAX_QUANT/ai-workspace/DATA_AND_REPLAY_SPEC.md`            | Zero-redundancy Upstox hub + single-file replay schema. Reference for Phase 4.                                                                                                                                                         |
