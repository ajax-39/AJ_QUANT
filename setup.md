# Setting up Orderblock

This guide covers local installation, daily use, verification and troubleshooting. For the trading workflow, start with the [trader guide](docs/trader-guide.md).

## Requirements

| Requirement | Why it is needed |
| --- | --- |
| Node.js 22.13+ | Runs the local HTTP server and tests. Node.js 24 is the locally tested runtime. |
| Git | Clones and updates the repository. |
| A modern browser | Runs the ES-module application and canvas charts. |
| Internet for provider refreshes | Retrieves NSE membership and Yahoo candles. Previously cached sessions can be reviewed offline. |

No Python, external database service, broker token or Yahoo login is needed. Authentication requires an initial administrator bootstrap and optional Google Web client configuration. JavaScript libraries and fonts used by the browser are included in `public/assets/`.

Check your tools:

```bash
node --version
git --version
```

If Node is missing, install a supported version from [nodejs.org](https://nodejs.org/en/download), reopen your terminal and check again.

## 1. Clone the project

```bash
git clone https://github.com/TanishkSonani/Orderbook.git
cd Orderbook
```

Run `npm ci` (or `npm.cmd ci` in PowerShell) to install the pinned dependency. Before starting for the first time, [generate your initial administrator credentials and configure authentication](docs/accounts-and-deployment.md).

## 2. Start the server

### Windows

Either double-click **start.cmd**, or run:

```powershell
npm.cmd start
```

Using `npm.cmd` avoids PowerShell execution-policy restrictions on `npm.ps1`. Do not change your system execution policy just to start this project.

### macOS / Linux

```bash
npm start
```

### Direct Node command, on any platform

```bash
node server.mjs
```

Open **http://localhost:5173** or **http://127.0.0.1:5173**. Keep the terminal process running while using the app. Press **Ctrl+C** in that terminal to stop it.

Do not open `public/index.html` directly: the app needs the local API and HTTP-served JavaScript modules.

## 3. Let the first scan finish

1. Sign in with your initial admin ID/password, or with Google after configuring its Web client. Yahoo Finance is the default market source.
2. The backend loads the verified NSE F&O stock universe and any existing local candle cache.
3. Opening the app requests a paced provider refresh. Prices appear as data becomes available.
4. Check the **session date**, **loaded/eligible coverage** and any unavailable-symbol messages.

A complete first scan can take several minutes. A fresh clone does not include cached prices. A documented reference run loaded 218/218 stocks; future counts depend on the current exchange universe and provider availability.

The scanner covers **individual stock underlyings**, not every derivatives contract. NSE membership and stock prices come from separate sources. A complete membership list does not guarantee that Yahoo can supply every symbol.

### Market closed

The terminal displays the latest available session, with its actual date and calendar status. The bundled NSE 2026 calendar includes holidays, the Budget Sunday session and Muhurat timings. Years outside the verified calendar are labelled unverified. It does not generate a fake live market clock or synthetic candles to hide a closed market.

### Partial coverage

If some eligible stocks are missing, the app keeps them in the denominator and labels the scan **PARTIAL**. Expand the missing-symbol message to see the list. Do not interpret a partial report as complete market coverage.

### Refresh behavior

The server schedules one shared scan per minute during the IST exchange session, with a closing catch-up 90 seconds after the close. Complete closing data is reused overnight and on holidays/weekends. Off-hours recovery is limited to three attempts, 15 minutes apart, and retries only stocks requiring recovery. Browser status polling slows to 60 seconds while closed or hidden. A full Yahoo sweep may exceed a minute; actual candle freshness stays visible. See [market time and fetching](docs/market-time-and-fetching.md) for the full policy and administrator refresh.

The **Refresh data** button can start a manual refresh when its cooldown permits it. Unchanged candles update fetch status without rebuilding the complete terminal.

## Data-source choices

Open **Data source** from the sidebar.

![Data source controls](docs/screenshots/data-source-dark.png)

| Mode | Use it for | Persistence |
| --- | --- | --- |
| Yahoo Finance | Latest available NSE price candles | Server cache persists between restarts. |
| CSV / JSON import | Your own one-session OHLCV dataset | Active browser tab only. |
| Synthetic sample | Offline exploration and UI demonstrations | Generated explicitly when selected; never used as an automatic Yahoo fallback. |

The [examples](examples/README.md) directory contains synthetic files for testing import formats. It contains no real trades or live market dataset.

### Import requirements

- Up to 15 MB per file; 1–1,000 symbols.
- Each stock needs 15–10,000 unique, valid candles.
- All candles must belong to one trading date in Asia/Kolkata.
- ISO timestamps need an explicit timezone, such as `+05:30` or `Z`. Unix seconds and milliseconds are also accepted.
- CSV fields: `symbol,sector,time,open,high,low,close,volume`. Optional: `name,previous_close`.
- High/low must contain open/close; prices must be positive and volume non-negative.

See [data and calculations](docs/data-and-calculations.md#imported-data) for details.

## Use another port

Only `PORT` is configurable through the environment in this release. The host remains `127.0.0.1`.

**PowerShell:**

```powershell
$env:PORT = "5174"
npm.cmd start
```

**macOS / Linux:**

```bash
PORT=5174 npm start
```

Open the corresponding address, for example **http://localhost:5174**. Browser storage is origin-specific: changing the port creates a separate journal/watchlist/preferences workspace.

## Back up your workspace

There are two separate storage locations:

| Location | What lives there |
| --- | --- |
| Project `.cache/` directory | F&O membership manifest, Yahoo candles and cached daily history. |
| Browser local storage | Journal, watchlist, theme, preferences and related workspace settings. |

Use **Settings → Export workspace** for a workspace backup, or the journal's CSV export for trade records. Keep your backups outside the Git repository. The app supports workspace restore/merge; use the same browser origin when returning to your saved workspace.

Account journals now live in `.cache/auth/` and sync to per-account browser caches. Deleting `.cache/` destroys server accounts and private workspaces unless restored from a proper backup. See [account backup instructions](docs/accounts-and-deployment.md#persistence-and-backup). Imported market files are not restored by restarting the server.

## Verify the installation

```bash
npm test
npm run check
```

In restricted PowerShell environments, use `npm.cmd` instead of `npm`. Tests use deterministic fixtures and do not require broker credentials or live market-provider calls.

Optional health check:

```text
http://127.0.0.1:5173/health
```

Expected JSON:

```json
{"status":"ok","application":"orderbook"}
```

For development with automatic server restarts:

```bash
npm run dev
```

Reload the browser after changing frontend modules. The app has no bundler or hot-module-replacement service. Worker and native chart modules load locally as needed; the terminal frame loads when opened. See [performance.md](docs/performance.md) for loading behavior and measurements.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| `node` is not recognized | Install Node, reopen the terminal and run `node --version`. |
| `npm.ps1 cannot be loaded` | Run `npm.cmd start` or `node server.mjs`. |
| `EADDRINUSE` | Another process uses the port. Stop your existing instance or choose another port. |
| Page opens but providers fail | Check internet access and the app's provider status. The browser calls the local server; the Node process needs outbound access to NSE/Yahoo. |
| Waiting for data on a fresh clone | Allow the first scan to finish. If providers are unavailable, explicitly import a file or choose the synthetic sample. |
| Old session date | Markets may be closed, or the provider may be stale/unavailable. The app preserves the real data timestamp. |
| Less than full coverage | Expand the missing-symbol and provider-failure messages. Yahoo may omit or rename an instrument. |
| NSE membership refresh fails | The last verified list remains active; its age/error is shown under **NSE universe**. |
| Yahoo rate limit | Wait for the displayed cooldown. Repeated refreshes do not bypass it. |
| Journal/watchlist appears empty | Check browser profile, private mode, hostname and port. Confirm the correct signed-in account and check the account sync status. Version 3 syncs private workspaces across devices; legacy unscoped records are not imported automatically. |
| No order block for a stock | The completed-candle structure/volume rule may not qualify. No zone is manufactured to fill the card. |
| Phone cannot connect over Wi-Fi | The server intentionally binds to loopback. Responsive screenshots demonstrate layout support, not an enabled LAN deployment. |

## Updating

Back up browser-local records before substantial changes, then update your checkout:

```bash
git pull --ff-only
```

Restart the server after backend changes and hard-refresh the page (Ctrl+F5 on Windows) after frontend changes. Version 3 requires npm ci, persistent account storage and initial-admin/Google configuration. Runtime caches, private exports and screenshots from your own testing should stay out of commits.

## Providers, tokens and recorded sessions

Open **Administration → Kotak Neo → token and per-user sharing** (also linked from Settings) to save or remove a local consumer key / API token. The field clears after saving; the token is retained by the local server, not the browser. Use **Verify broker access** to test quotes, futures OI, option chains and candles. These checks do not activate a Kotak scanning feed. See [the verification guide](docs/kotak-verification.md). You can also supply the optional environment names in [.env.example](.env.example). Keep a real .env private.

Settings also imports genuine futures/options JSON, exchange EOD CSV/ZIP files and optional local logos. [Read the formats, validation rules and private storage locations](docs/providers-and-recordings.md). OI-derived panels need those actual imports; Yahoo alone cannot populate them.

The market toolbar exposes Day/hour/15-minute windows and Sessions. **Display options** contains emphasis, mean/median sector metrics, FLAT, logos and Classic/Modern selection. Window baselines require actual aligned candles: missing minutes remain unavailable. The detailed chart's candle interval is independent of the scanner window.

Recording is enabled by default. Set ORDERBOOK_RECORDING=0 before starting to disable it. Sessions and imported evidence remain under .cache/; there is no automatic retention cleanup. Back up this directory privately if you need the records. The compact **Data status** control expands provider, coverage and freshness details; it is hidden on Settings, Journal and Feedback. Partial coverage stays visibly labelled.

Classic is the default for new/reset preferences. An explicitly saved Modern selection remains selected. Modern shows actual observed percentage returns on one linear scale; paths can cross zero and missing minutes break the line. Its desktop board adapts card density to the available height.

## Phone controls

Use the top-left menu for Settings, Journal, Liquidity, Watchlist and other pages; Home and Terminal remain quick links. Display options stays anchored to its button and scrolls within the available screen height. In Modern, select Market, Rankings or Setups above the chart. Market keeps its plot on screen; Sector context keeps its constituent labels inline and scrollable. Setups scrolls inside its own panel so cards keep readable text. Tap a stock to preview it, then tap its preview to open the detailed chart. Classic retains its station-based phone terminal and is still the default.

The top-stock cards remain visible before order blocks form. Awaiting order block means the stock is a current leader, but confirmed setup levels do not yet exist. This applies to Home, both terminal layouts and phone panels.


## Workspace tools and provider access

See [the workspace guide](docs/workspace.md) for saved views, comparisons, completed-candle indicators, chart notes, private alerts, genuine-capture replay and Kotak sharing. Configure Kotak tokens in Administration (linked from Settings). Consumer-key market-data verification and optional TOTP session verification are separate from shared-scanner activation; the scanning adapter remains pending. Existing Yahoo session paths and account databases are preserved.
