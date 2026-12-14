# Orderbook-main — AI Agent Context, Vision & Engineering Rules

> **MANDATORY FIRST READ IN EVERY NEW CHAT:**
> Read the files in `Orderbook-main/ai-workspace/` in this exact order before answering or writing code:
> 1. [`00_CONTEXT.md`](./00_CONTEXT.md) *(this file — Origin story, Vision, Architecture & Rules)*
> 2. [`PROGRESS.md`](./PROGRESS.md) *(Current state, completed work, next goals)*
> 3. [`CODEBASE_MAP.md`](./CODEBASE_MAP.md) *(What every key file does — engine, server, UI)*
> 4. [`SESSION_START_PROMPT.md`](./SESSION_START_PROMPT.md) *(Copy-paste prompt to start any new chat)*

---

## 1. Project Origin & Why It Exists

- **Project Name:** **`Orderbook-main`** (runs locally on `http://localhost:5173` via `npm start`).
- **Source:** Cloned from an open-source GitHub repository (`Orderbook-main`). Originally used Yahoo Finance as the data provider.
- **What Was Done:** Upstox API was added as the primary live data provider. The app now auto-detects Upstox credentials at startup and uses Upstox as default, falling back to Yahoo Finance only when credentials are absent or invalid.
- **Why This Project:** This is the **starting point** of a larger vision. The previous attempt at building a unified intraday F&O ranking dashboard (the `AJAX_QUANT` project at `y:\Project\Open Sorce Dashboard\AJAX_QUANT\`) is a fully working reference. This project (`Orderbook-main`) is the **new restart point** — taking a proven open-source terminal as a solid base and building on top of it incrementally.

---

## 2. Core Vision — Where This Is Going

The end goal mirrors `AJAX_QUANT`:

> **Build a unified NSE Intraday F&O Ranking Scanner** where multiple ranking engines (Order Blocks, Smart Money Concepts, Order Flow / Tredye, BlockRadar, OB Scan, etc.) all run side-by-side, fed by **one shared Upstox API data stream**, and evaluated in a shared **Replay Lab**.

The **immediate next goal** is to add an **intraday F&O ranking scanner** — a board that ranks NSE F&O stocks by signal strength in real time. The ranking logic and data are already proven in `AJAX_QUANT`; the task is to wire them into this cleaner codebase.

### Guiding Principles (Learned from AJAX_QUANT)
1. **Never rewrite core ranking math.** Copy engine files byte-for-byte from their source. Only adapt the data-input layer.
2. **One shared data hub.** A single Upstox stream feeds all engines. Tab-switching in the browser never triggers a new API call.
3. **Incremental integration.** Add one engine at a time. Verify each one fully before moving to the next.
4. **Keep the terminal intact.** The existing Orderbook terminal (Classic/Modern views, charts, journal, sector summary) is the primary UI. New ranking boards are added alongside it, not in place of it.

---

## 3. Current Architecture

### How the App Works Today

| Layer | Technology | Entry Point | Port |
| :--- | :--- | :--- | :--- |
| **Server** | Node.js ESM (`*.mjs`) | `server.mjs` | `http://localhost:5173` |
| **Data Provider (Primary)** | Upstox API (REST + WebSocket) | `server/upstox.mjs`, `server/upstox-ws.mjs` | — |
| **Data Provider (Fallback)** | Yahoo Finance (REST) | `server/yahoo.mjs` | — |
| **Market Engine** | In-process Node.js | `server/market-service.mjs` | — |
| **Board / Ranking Engine** | In-process Node.js | `server/board-service.mjs`, `server/board-worker.mjs` | — |
| **Frontend** | Vanilla JS (ES modules, no bundler) | `public/assets/app.js`, `public/assets/engine.js` | — |

### Key Directories

```
Orderbook-main/
├── server/             — All server-side logic (market data, auth, board, Yahoo, Upstox)
│   ├── upstox-auth.mjs         — Upstox credential loading & isConnected() check
│   ├── upstox.mjs              — UpstoxProvider: REST historical candles & snapshots
│   ├── upstox-ws.mjs           — UpstoxLiveFeed: WebSocket V3 live stream
│   ├── upstox-instruments.mjs  — UpstoxInstrumentMapper: F&O universe instrument keys
│   ├── market-service.mjs      — MarketService: orchestrates provider, board, scheduler
│   ├── board-service.mjs       — BoardService: order-block ranking logic coordinator
│   ├── board-worker.mjs        — Worker thread: runs order-block calculations per stock
│   ├── provider-contract.mjs   — YahooProvider + provider interface contract
│   ├── provider-registry.mjs   — Provider registry (Upstox, Yahoo, CSV, Sample)
│   └── utility-api.mjs         — HTTP API routes wired into server.mjs
├── public/assets/      — Frontend JS/CSS (vanilla, no framework, no bundler)
│   ├── engine.js               — CLIENT-SIDE order-block calculation engine (THE CORE MATH)
│   ├── board-presentation.js   — Renders ranked stock board (Classic/Modern terminal view)
│   ├── app.js                  — Main app bootstrap, provider status display
│   ├── market-wire.js          — Binary wire protocol for market data transfer
│   └── ...                     — Charts, workspace, session, flow, etc.
├── tests/              — Node test runner (*.test.mjs) — 33 test files
├── .cache/             — Runtime cache (gitignored)
│   └── credentials/upstox.json — UPSTOX CREDENTIALS (gitignored — NEVER commit)
├── server.mjs          — App entry point
├── .env                — Local environment overrides (gitignored)
└── start.cmd           — Windows launcher
```

### Upstox Credential Location
- File: `.cache/credentials/upstox.json`
- Contains: `api_key`, `api_secret`, `access_token`, `redirect_uri`
- Status: **Gitignored** (`.cache/` is in `.gitignore`) ✅

### Provider Detection Logic (server.mjs)
```javascript
if (upstoxAuth.isConnected()) {
  // Use Upstox as default — UpstoxProvider + UpstoxLiveFeed WebSocket
} else {
  // Fall back to Yahoo Finance — YahooProvider
}
```

---

## 4. Non-Negotiable AI Agent Rules

1. **Always Read `ai-workspace/` First.** Never guess state; read `PROGRESS.md` and `CODEBASE_MAP.md` before writing code.
2. **Never Alter Core Engine Math.** `public/assets/engine.js` contains the client-side order-block calculation. Treat it as untouched core math. Any adaptation goes in a wrapper or server-side adapter.
3. **Keep Credentials Gitignored.** `.cache/credentials/upstox.json` and `.env` must never be committed. `.cache/` and `.env` / `.env.*` are already in `.gitignore` — verify before any `git add`.
4. **Never Break Existing Terminal.** The Classic and Modern terminal views, session journal, sector summary, charts, and derivative panels are the primary product. New features are additions, not replacements.
5. **One Upstox Stream.** When adding new ranking engines, wire them to the already-running `UpstoxLiveFeed` and `MarketService` — never spawn a second Upstox WebSocket connection.
6. **Follow questions → approach → code.** For any non-trivial change, state design questions first, then confirm the approach, then write code.
7. **Run Tests After Every Change.** `npm test` runs all 33 test files via Node's built-in test runner. All tests must pass before marking any task complete.
8. **Use the AJAX_QUANT Project as a Reference — Not a Copy.** `y:\Project\Open Sorce Dashboard\AJAX_QUANT\` is a fully working reference implementation. Study its patterns (zero-redundancy data hub, engine adapter structure, replay spec) but adapt them to this codebase's `.mjs` / vanilla-JS architecture rather than copying files verbatim.
