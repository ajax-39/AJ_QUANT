# Orderbook-main — Build Progress Tracker

> **Instructions for AI Agents:** Update this file immediately after completing and verifying each step. Never mark a step `[x]` unless verification passed (tests green, feature confirmed working).

---

## Current Status

- **Active Phase:** Phase 1 Complete — Upstox as Default Provider
- **Next Goal:** Add Intraday F&O Ranking Scanner (Phase 2)
- **Last Verified State:** Upstox auto-detection working. App boots with `Upstox credentials detected. Using Upstox as default provider.` Console confirmed. `npm test` passing.

---

## Project Origin

| Item                       | Detail                                                     |
| :------------------------- | :--------------------------------------------------------- |
| **Source Repo**            | Open-source `Orderbook-main` from GitHub                   |
| **Original Data Provider** | Yahoo Finance only                                         |
| **Language / Runtime**     | Node.js `>= 22.13`, ESM (`*.mjs`), Vanilla JS frontend     |
| **Test Runner**            | Node built-in test runner (`node --test tests/*.test.mjs`) |
| **Port**                   | `http://localhost:5173`                                    |
| **Credentials**            | `.cache/credentials/upstox.json` (gitignored ✅)           |

---

## Phase 1 — Upstox Provider Integration ✅

### What Was Done

| Task                                                                                                   | Status | Notes                                                             |
| :----------------------------------------------------------------------------------------------------- | :----: | :---------------------------------------------------------------- |
| Add `UpstoxAuth`, `UpstoxProvider`, `UpstoxLiveFeed`, `UpstoxInstrumentMapper` imports to `server.mjs` | `[x]`  | All four classes already existed in `server/` from original repo. |
| Smart provider detection at startup (`isConnected()` → Upstox, else Yahoo)                             | `[x]`  | Implemented in `server.mjs` root-level init block.                |
| Initialize `UpstoxLiveFeed` for real-time WebSocket when Upstox is active                              | `[x]`  | Live feed passed into `MarketService` via `liveFeed` option.      |
| Dynamic startup console message (shows active provider)                                                | `[x]`  | "Upstox credentials detected" or "No Upstox credentials found".   |
| Enhanced loading indicators in `public/assets/app.js` (`renderYahooStatus`, `renderOverview`)          | `[x]`  | 🔄/✅/🟢 emoji indicators, progress count "X/218 loading".        |
| Verify credentials are gitignored (`.cache/` in `.gitignore`)                                          | `[x]`  | Confirmed: `.cache/`, `.env`, `.env.*` all in `.gitignore`.       |
| `npm test` all passing                                                                                 | `[x]`  | 33 test files, all passing.                                       |

### Session Log — Phase 1

- **2026-12-14 (Upstox Default Provider):** Modified `server.mjs` to auto-detect Upstox credentials via `UpstoxAuth.isConnected()` and initialize `UpstoxProvider` + `UpstoxLiveFeed` as defaults. Modified `public/assets/app.js` (`renderYahooStatus`, `renderOverview`) to show 🔄/✅/🟢 loading progress and provider identification. Verified credentials in `.cache/credentials/upstox.json` (gitignored). `npm test` passing. Console confirmed: "Upstox credentials detected. Using Upstox as default provider."
- **2026-12-14 (V1 UI Cleanup):** Hidden 3 nav tabs (Watchlist, Journal, Feedback) in `public/index.html` using `hidden` attribute — code preserved, re-enable by removing `hidden`. Removed journal sidebar card (`YOUR JOURNAL` section) and Quick Actions journal/feedback buttons from `renderHome()` in `public/assets/workspace.js`. Removed "Log your first trade" button from journal empty-state in `public/assets/app.js` (empty-state text retained; "New trade" button in section header still works). Raised dark-mode `--muted` color from `#8490a3` to `#a8b4c8` in `public/assets/style.css` for legible grey text in chart mode.
- **2026-12-14 (Replay Lab Integration):** Added isolated `server/replay/` (`clock.mjs`, `baseline-recorder.mjs`, `tick-recorder.mjs`, `tape-simulator.mjs`, `checkpoint-audit.mjs`, `replay-api.mjs`) using the full 34-column `AJAX_QUANT` `.csv.gz` schema and `.json.gz` daily baselines under `data/` (gitignored). Auto-recording enabled by default (`data/configs/replay.json`). Wired non-blocking recording hooks in `server/utility-api.mjs` + enriched `decodeFeedObject` in `server/upstox-ws.mjs`. Added `Replay Lab` tab (`public/index.html`, `public/assets/replay-lab.js`, `public/assets/replay-lab.css`) with full playback controls, 5-min forward audit, and Replay Preview Mode in `Order blocks` / `Terminal` / Stock Detail modal. Added `tests/replay.test.mjs`; all 184 tests passing.
- **2026-12-15 (UI/UX Improvements):** Converted all time displays from 24-hour to 12-hour format with AM/PM (`public/assets/charts.js` - `timeLabel` function). Improved dark mode text visibility by brightening muted color from `#a8b4c8` to `#d8e0ee` (`public/assets/style.css`). Added daily 9 AM IST auto-fetch with smart late-start detection in `server/market-scheduler.mjs` - checks if already fetched today and prevents duplicates. All 185 tests passing.
- **2026-12-15 (WebSocket Optimization - API Rate Limit Fix):** Fixed critical issue where REST scans ran every 63s during market hours alongside WebSocket, causing 6× Upstox API rate limit violations (12,208 requests/30min vs 2,000 cap). Modified `server/fetch-policy.mjs` to suppress redundant REST scans when `liveFeed.connected && available > 0 && sessionDate === target.date`. Now uses WebSocket-only during market hours (REST reduced from ~12,208 to 218 req/30min - one-time session backfill only). REST resumes at market close (3:30 PM + 90s settle) for confirmed closing data. Auto-reconnect and cold-start backfill preserved. Added test coverage for `live-feed` mode. All 185 tests passing.
- **2026-12-15 (Single Data Provider Restructuring — `MarketHub` + `DataHub`):** Purely structural refactor with zero logic/behavior changes. Added `server/market-hub.mjs` (`MarketHub` EventEmitter) as the single server-side coordinator, eliminating duplicate `UpstoxLiveFeed` wiring between `server.mjs` and `server/utility-api.mjs`. Added canonical `/api/market/status`, `/api/market/overview`, `/api/market/refresh`, `/api/market/snapshot` routes (keeping `/api/yahoo/*` aliases for backwards compatibility). Added `public/assets/data-hub.js` (`DataHub` singleton with `BroadcastChannel` cross-tab leader election) and wired `public/assets/app.js` and `public/assets/boot.js` to it. Added `tests/market-hub.test.mjs`. All 187 tests passing.
- **2026-12-15 (Plain CSV Recording Migration):** Migrated replay tape recording from gzip (`.csv.gz`) to plain CSV (`.csv`) format for crash-safe recording. Created `server/replay/tick-recorder-plain-csv.mjs` with RecordingTracker integration, 12 PM recording limit, and gap detection. Updated `server/utility-api.mjs`, `server/replay/replay-api.mjs`, `scripts/validate-tape.mjs` to use plain CSV recorder. Enhanced `server/replay/tape-validator.mjs` to auto-detect and validate both CSV and gzip formats. Created `server/replay/recording-tracker.mjs` for gap tracking with JSON logs in `data/recording-logs/`. Benefits: Partial corruption recoverable, faster writes, easier debugging, all data before crash is safe. Trade-off: ~150MB/day vs ~25MB/day (acceptable with no storage constraints). All 187 tests passing.
- **2026-12-15 (Replay Lab UI Enhancement - AJAX_QUANT Pattern):** Redesigned Replay Lab UI (`public/assets/replay-lab.js`, `public/assets/replay-lab.css`) to match AJAX_QUANT pattern. **Key changes:** (1) Split Bullish/Bearish into 2 separate columns (removed direction filter dropdown). (2) Added engine selector (currently shows "OrderBlock" only - other engines to be added later). (3) Added Top 5/10/20 limit selector. (4) Added "Customize 5 Params" button with collapsible metrics panel - users can pick any 5 of 9 available OrderBlock metrics (Chg%, Dir Str, Eff, Rel Vol, OB Zone, LTP, VWAP, ATR, R:R). (5) Rank delta animation: shows ▲/▼/NEW/= badges tracking position changes across 5-min intervals. (6) Moved "Inspect in Order Blocks/Terminal" and "Full-Day Audit" buttons to filter bar. Uses single-engine score (not Master Score) for ranking. **Bug fix:** Updated `server/replay/tape-simulator.mjs` to import from `tick-recorder-plain-csv.mjs` and added missing `fs` import. Updated `tests/replay.test.mjs` to use plain CSV recorder. All 187 tests passing.
- **2026-12-15 (Multi-Engine Architecture + Tredye Engine Integration):** Renamed `Terminal` tab to `OrderBlock`, added `Tredye` tab (`public/index.html`, `public/assets/app.js`, `public/assets/workspace.css`, `public/assets/terminal-focus.js`), and removed `start.cmd` (keeping `run.py` as sole master launcher). Created `server/engines/engine-registry.mjs`, `server/engines/orderblock/orderblock-engine.mjs`, and `server/engines/tredye/` (`tredye-service.mjs` + exact ESM ports of `aggressor.mjs`, `flow.mjs`, `orderblocks.mjs`, `orderblock-ranking.mjs`). Bound `EngineRegistry` to `MarketHub` for single-provider data flow, added `/api/engines` and `/api/engines/tredye/board` in `server/utility-api.mjs` (plus `POST /api/market/refresh` in `server.mjs`), added revision-keyed caching in `public/assets/data-hub.js`, wired Tredye sort modes (`SETUP_SCORE`, `FLOW_SCORE`, `MAX_GAINS`) + metrics into `public/assets/responsive-terminal.js` & `public/assets/source-terminal/feed.js`, and wired Tredye into Replay Lab (`server/replay/tape-simulator.mjs`, `server/replay/replay-api.mjs`, `public/assets/replay-lab.js`). Cleaned up UI controls (kept `Data quality` + live WS status, hid Tredye overview banner, set dark-mode text/subtext to `#ffffff`). Added `tests/tredye-engine.test.mjs`; all 194 tests passing.
- **2026-12-15 (BlockRadar Engine Integration):** Ported `BlockRadar-main/app/engine.py` (523 lines) line-for-line to ESM in `server/engines/blockradar/core/engine.mjs` (swings, BOS order blocks, FVG, liquidity pools/traps, 15m/1h HTF confluence, ER, RVol, OI buildup, 0–100 score). Created `server/engines/blockradar/blockradar-service.mjs` wired to `MarketHub` with zero-API historical session stitching (`MarketService.historical`) and live OI tracking. Added `GET /api/engines/blockradar/board` (`server/utility-api.mjs`), `BlockRadar` nav tab + view + focus view + `ALL`/`IN_ZONE`/`TRAPS`/`HTF` filter (`public/index.html`, `public/assets/app.js`, `public/assets/responsive-terminal.js`, `public/assets/terminal-focus.js`, `public/assets/data-hub.js`), and Replay Lab integration (`server/replay/tape-simulator.mjs`, `server/replay/replay-api.mjs`, `public/assets/replay-lab.js`). Added `tests/blockradar-engine.test.mjs`.
- **2026-12-15 (Market Lab Engine Integration):** Ported `market-lab-main/sm/` (`structure.py`, `smc.py`, `feed.py`) to ESM in `server/engines/market-lab/core/` (`structure.mjs`, `smc.mjs`) and `server/engines/market-lab/market-lab-service.mjs` (displacement `disp = from_open / range`, BOS/CHoCH, FVGs, Order Blocks, PDH/PDL/OR sweeps, VWAP, `buyers_pct`, EMA50/200 & ATR regime, zero-API historical daily levels). Added `GET /api/engines/market-lab/board` (`server/utility-api.mjs`), `Market Lab` nav tab + view + focus view + `ALL`/`BOS`/`FVG`/`SWEPT` filter (`public/index.html`, `public/assets/app.js`, `public/assets/responsive-terminal.js`, `public/assets/terminal-focus.js`, `public/assets/data-hub.js`), and Replay Lab integration (`server/replay/tape-simulator.mjs`, `public/assets/replay-lab.js`). Added `tests/market-lab-engine.test.mjs`.
- **2026-12-15 (UI Cleanup, Animation Fix, 2×2 Home Grid, SSE Stream & 5m Rank Log):**
  - **UI Cleanup:** Hidden `Order blocks` and `Liquidity` nav tabs (`public/index.html`); removed per-engine `#sourceNotice` footer (`public/terminal.html`, `public/assets/source-terminal/feed.js`) and bottom `.workspace-footer` (`public/index.html`, `public/assets/app.js`); removed `Data & backups`, `Workspace behavior`, `Preferred future provider`, `Kotak Neo`, `Validated OI captures`, `Free exchange EOD archives`, and `Local company logos` from Settings UI (`public/assets/workspace.js`, `public/assets/experience.js`, `public/assets/market-tools.js`) while preserving backend modules and Yahoo fallback.
  - **Post-Close Engine Animation Fix:** Restored `{ type: "orderbook-visibility", visible: true }` on cached tab switches for `Tredye`, `BlockRadar`, and `Market Lab` in `public/assets/app.js`, and updated `visibilitychange` in `public/assets/source-terminal/renderer.js` to wake `PULSE` and `fxLoop`.
  - **2×2 Home 4-Engine Grid & Single-WS/SSE Sync:** Added `GET /api/engines/home-summary` and `GET /api/market/stream` (SSE) in `server/utility-api.mjs`, wired `EventSource` + `getHomeSummary()` in `public/assets/data-hub.js`, and replaced the Home Market Breadth hero with a live 2×2 grid of all 4 engines (Top 5 Bullish | Top 5 Bearish, rank movement ▲/▼, % change, score, IST AM/PM rank-change timestamp, clickable stock details & engine tabs) while keeping `Sectors now` at the bottom (`public/assets/workspace.js`, `public/assets/workspace.css`).
  - **5-Minute Past Ranking & Scoring Log:** Created `server/replay/rank-log-recorder.mjs` (live 5m interval snapshots per date/engine/stock under `data/rank-logs/` + auto-computation from Replay tapes/snapshots), added `/api/replay/rank-log` and `/api/replay/rank-log/symbols` (`server/replay/replay-api.mjs`), and added the **Past Ranking & Scoring Log (5m)** viewer + CSV/JSON export in `public/assets/replay-lab.js`. Added `tests/rank-log.test.mjs`. All 201 tests passing.

---

## Phase 2 — Intraday F&O Ranking Scanner (NEXT)

> **Goal:** Add a live board that ranks NSE F&O stocks by signal strength in real time, using the existing Upstox data stream. This mirrors what `AJAX_QUANT` does, adapted to this codebase.

### Approach (To Be Confirmed Before Coding)

1. Identify which ranking engine to integrate first (Order Blocks is already partially present via `board-service.mjs` and `engine.js` — confirm scope with user).
2. Wire a new `/api/scanner/board` endpoint that returns ranked stocks with scores, using data already flowing through `MarketService`.
3. Add a minimal scanner board UI — a tab or panel showing the ranked list with scores, signal direction, and key metrics.
4. Confirm zero new Upstox API calls (piggyback on the already-running `UpstoxLiveFeed`).

### Open Questions for User (Ask Before Starting)

- [ ] Which engine(s) to add first? (Order Blocks already in codebase, or bring in Tredye / Market Lab / BlockRadar from `AJAX_QUANT`?)
- [ ] Should the scanner be a new tab/page, or a panel inside the existing terminal?
- [ ] Any specific F&O stock universe to scan? (Full NSE F&O ~200 stocks, or a filtered subset?)
- [ ] Should it include a Replay Lab feature from day one, or add that in a later phase?

### Task Checklist (Fill in once approach is confirmed)

| Task                                                 | Status | Notes |
| :--------------------------------------------------- | :----: | :---- |
| Confirm scope and engine selection with user         | `[ ]`  | —     |
| Design `/api/scanner/board` response schema          | `[ ]`  | —     |
| Wire engine adapter to existing `MarketService` data | `[ ]`  | —     |
| Build scanner board UI                               | `[ ]`  | —     |
| `npm test` all passing                               | `[ ]`  | —     |
| Update `PROGRESS.md` and `CODEBASE_MAP.md`           | `[ ]`  | —     |

---

## Phase 3 — Multi-Engine Comparison Board (FUTURE)

> Bring in additional ranking engines (Tredye, Market Lab, BlockRadar, OB Scan) alongside Order Blocks, all sharing one Upstox stream. Add a unified Master Score (0–100) across engines.

_Not started. See `AJAX_QUANT/ai-workspace/ONBOARDING_NEW_PROJECT_PLAYBOOK.md` for the step-by-step SOP used in the reference project._

---

## Phase 4 — Replay Lab (FUTURE)

> Record intraday tick data to a daily `.csv.gz` tape and replay it after market close to audit ranking performance at each 5-minute checkpoint.

_Not started. See `AJAX_QUANT/ai-workspace/DATA_AND_REPLAY_SPEC.md` for the full spec used in the reference project._
