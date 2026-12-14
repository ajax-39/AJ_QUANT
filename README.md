# Orderblock

**See the NSE F&O stock universe. Find directional strength. Inspect order-block zones. Review your process.**

[![Checks](https://github.com/TanishkSonani/Orderbook/actions/workflows/ci.yml/badge.svg)](https://github.com/TanishkSonani/Orderbook/actions/workflows/ci.yml)
![Node.js](https://img.shields.io/badge/Node.js-22%2B-339933?logo=nodedotjs&logoColor=white)
![Version](https://img.shields.io/badge/version-4.5.0-5B6EF5)
![Runtime dependencies](https://img.shields.io/badge/runtime_dependencies-1-009C6D)

Orderblock is a local-first market analysis terminal for traders who want one view of **all current NSE F&O-eligible stocks**, rather than a handpicked watchlist. It combines market breadth, sector participation, ranked setups, interactive price charts and a trading journal.

![Modern dark terminal showing the full F&O scan, directional flow, ranked stocks and six setup cards](docs/screenshots/terminal-dark.png)

[Get started](setup.md) · [Trader guide](docs/trader-guide.md) · [Data & calculations](docs/data-and-calculations.md) · [Developer guide](docs/developer-guide.md) · [All screenshots](docs/screenshots/README.md)

## Market time and data fetching

Market logic and displayed trading dates use **IST**, independently of hosting or browser region. One shared backend scan runs during exchange hours, with a closing catch-up and bounded recovery. Complete closing data sleeps until the next session. See [the fetching policy](docs/market-time-and-fetching.md).

## New in 4.5.0

The public overview now introduces the full-universe workflow, with a fully light/dark illustrated phone, clearly labelled sample figures and a private-journal example. Sign-in stays hidden until requested. Classic and Modern previews use complete phone, landscape or desktop captures in the selected theme and open at full size.

Terminal Focus removes outer workspace chrome and offers one Classic/Modern switch; Escape or browser Back returns to the workspace. Modern keeps its graph, rankings, setups, breadth/sectors and mobile tabs. Compact portrait and landscape controls keep secondary actions under **Tools**, and individual stock-detail controls remain available. Classic retains the full hover chart restored in 4.4.1. Data, ranking and authentication semantics are unchanged.

![Rebuilt public overview with the fully light-themed 3D phone](docs/screenshots/landing-rebuilt-light.png)

See [product boundaries](PRODUCT.md), [design guidance](DESIGN.md) and the [scoped frontend review](docs/frontend-design.md#public-arrival-and-terminal-focus-450).

## New in 4.4

Slide to inspect charts on touch screens or drag with a mouse: market breadth, price sparklines, setup candles, estimated profiles and journal equity curves now share readable crosshair feedback. Classic and Modern keep their chart layouts. Home breadth totals have their own label row, and chart backgrounds change together with canvas palettes during theme switches. The public overview adds a clearly labelled interactive sample; sign-in remains hidden until requested. No video or subscription section is included.

## New in 4.3

Refined Home, journal, settings, feedback and mobile sign-in, with secondary workspace tools tucked away on overview pages. Classic and Modern keep their chart layouts, with faster touch exploration: slide across a line to inspect a stock, then release for its preview. Vertical scrolling and pinch zoom remain available. See [frontend design principles and verification](docs/frontend-design.md).

## New in 4.2

Every stock—including the inspected stock—keeps receiving current prices, candles and setup data. An inspected card can retain its slot when its rank changes; moving away automatically restores the latest order. Classic and Modern previews retain their chart controller during live refreshes.

## New in 4.1

Short landscape screens keep the app header and scan controls in two compact rows. Workspace actions remain available under **Tools**. Inspecting a cold chart no longer resizes the terminal.

Administration adds **Verify broker access**: consumer-key checks for quotes, futures OI, option chains and historical candles; optional TOTP/MPIN authentication for server-IP verification; and a downloadable report without credentials. See [the Kotak verification guide](docs/kotak-verification.md).

![Modern light-mode terminal in landscape with compact controls](docs/screenshots/terminal-landscape-light.png)

## New in 4.0

A private workspace around the full-universe scan: saved views, synchronized stock comparisons, watchlist alerts, observed market changes, per-stock freshness and chart notes. Keep inspected cards steady through rank changes while all stock data stays live, replay genuine captures in a docked timeline and find stocks, sectors or actions with Ctrl/Cmd K.

Detailed charts add optional completed-candle indicators and a deliberate order-block-method disclosure. Administration now groups Kotak token state, readiness checks, default sharing and per-user overrides. A saved consumer key does not activate or validate a live broker feed.

[Read the workspace guide](docs/workspace.md).

![Two stocks with synchronized price charts](docs/screenshots/compare-stocks-dark.png)

## New in 3.0

Orderblock now includes Google and administrator-created password logins, private synced workspaces, user administration and a feedback inbox. Mobile charts support finger exploration, a larger daily-change plot, inline sector context and swipe navigation. Display options anchor to their trigger; multi-step Flat and sector controls stay open until their dependent choice is complete. The session calendar distinguishes recorded boards from retained historical candles.

![Orderblock sign-in](docs/screenshots/login-desktop.png)

<details>
<summary>Mobile Market, setups and session calendar</summary>

![Modern mobile chart with a touchable daily-change plot and inline sector context](docs/screenshots/modern-terminal-mobile.png)

![Mobile setup cards](docs/screenshots/setups-mobile.png)

![Calendar of available saved sessions](docs/screenshots/session-calendar-mobile.png)

</details>

## What you can do

| Feature | What it helps you see |
| --- | --- |
| Full F&O stock scan | Every eligible stock in NSE's current individual-stock derivatives list, with an explicit loaded/eligible count. |
| Market flow terminal | Bullish/bearish participation, sector context, directional connections and ranked stock profiles. |
| Order-block charts | Current and historical price bands, origin candles, confirmation times, VWAP, invalidation and projected targets. |
| Sector report | Majority-based UP/DOWN breadth, with descending average-return or normalized-strength ranking. |
| Ranked setups | Conviction sorting, minute-to-minute rank movement, top-ten entry highlights, filters and stock drill-down. |
| Watchlist | A private account shortlist, synced across devices. |
| Risk calculator | Cash-equity position sizing from capital, entry, stop and risk budget. |
| Trading journal | Long/short trades, fees, net P&L, equity, drawdown, a monthly calendar and CSV import/export. |
| Flexible workspace | Light/dark modes, a collapsible sidebar, focus view and responsive layouts. |
| Alternative data | Import one session of your own CSV/JSON candles, or explicitly select the synthetic demo. |

**Coverage is visible, not assumed.** The documented run loaded **218/218 F&O stocks** for **27 November 2026**. Membership and provider availability change over time. Missing stocks are named, partial coverage is labelled, and old sessions are not mixed into a newer session.

## A trading workflow

1. **Check the session and coverage.** Confirm the date, source and loaded/eligible count before interpreting the board.
2. **Read participation.** Start with the Home distribution and sector breadth to understand the selected universe.
3. **Shortlist.** Use the terminal and ranked setups to find directional candidates. The display supports up to 20 ranked contenders and three current leaders per side. Leaders remain visible while order blocks are awaiting confirmation.
4. **Inspect the zone.** Hover a setup card and click anywhere on the popup to open the detailed chart. Review the band, VWAP, invalidation and risk/reward.
5. **Size and record.** Use the risk calculator, then record your own decision and outcome in the journal.

Orderblock does **not** place orders. Administrators can verify read-only Kotak market-data access; the shared scanner continues using Yahoo.

## Product tour

### Classic terminal — the default view

Classic brings the full-universe flow chart, sector labels, ranked boards and three bullish/three bearish leader cards into one screen. These captures show the latest available **1 December 2026** candle session with **218/218 stocks**, with the light capture refreshed for **4.1.0**. Choose **Display options → Layout** to switch between Classic and Modern.

**Dark mode**

![Classic terminal in dark mode with the full-universe flow chart, ranked boards and six leader cards](docs/screenshots/classic-terminal-dark.png)

**Light mode**

![Classic terminal in light mode with the same recorded session and six leader cards](docs/screenshots/classic-terminal-light.png)

### Workspace tools

![Optional detailed-chart context](docs/screenshots/stock-indicators-dark.png)

### Start with the whole board

Home brings together market participation, qualifying picks, the journal summary and sector breadth.

![Home dashboard with market distribution, bullish and bearish picks, journal summary and sectors](docs/screenshots/home-dark.png)

Sector **UP/DOWN** follows the number of advancing versus declining constituents, rather than simply the sector's average percentage move. Equal counts are **NEUTRAL**. The compact report shows the strongest three and weakest three; the expanded report keeps descending order.

<details>
<summary>See the expanded sector report</summary>

![Full sector report sorted strongest to weakest, including constituent breadth and average change](docs/screenshots/sector-report-light.png)

</details>

### Inspect actual price bands

Both bullish and bearish popups show the detected order-block low/high range and historical bands. Clicking the popup opens the complete stock view.

| Bullish setup | Bearish setup |
| --- | --- |
| ![Bullish order-block popup with price band, VWAP and levels](docs/screenshots/order-block-bullish.png) | ![Bearish order-block popup with price band, VWAP and levels](docs/screenshots/order-block-bearish.png) |

The detailed chart uses locally vendored **TradingView Lightweight Charts 5.3.0**, with native pan, zoom, crosshair and timeframe controls. Changing the display interval does not change the five-minute zone detector.

![Expanded stock chart with order-block bands, VWAP, targets and cash-equity risk sizing](docs/screenshots/stock-details-light.png)

### Turn observations into a shortlist

![Ranked order-block setups with conviction controls and a searchable stock table](docs/screenshots/ranked-setups-dark.png)

The liquidity board adds estimated volume-at-price profiles. These are **candle-derived estimates**, not exchange order-book depth or observed buyer/seller aggression.

<details>
<summary>See the liquidity board and watchlist</summary>

![Liquidity board with candle-derived volume profiles](docs/screenshots/liquidity-profiles-dark.png)

![Watchlist of selected stocks saved in the browser](docs/screenshots/watchlist-dark.png)

</details>

### Review the process

Record fees as well as entry/exit prices. The journal calculates closed-trade net results, daily equity/drawdown, expectancy, profit factor and calendar summaries.

**The following screenshot contains fictional documentation trades. It is not a trading record or a performance claim.**

![Trading journal showing fictional demonstration trades, equity, drawdown, statistics and a monthly calendar](docs/screenshots/journal-demo-dark.png)

### Choose your theme and screen size

![Modern light-mode terminal with observed-return endpoints, charts and setup cards](docs/screenshots/terminal-light.png)

| Mobile Home | Mobile terminal | Mobile stock details |
| --- | --- | --- |
| ![Home on a narrow mobile viewport](docs/screenshots/mobile-home-light.png) | ![Responsive terminal stations on mobile](docs/screenshots/mobile-terminal-light.png) | ![Stock details on mobile](docs/screenshots/mobile-stock-details-light.png) |

The [screenshot gallery](docs/screenshots/README.md) also includes expanded navigation, settings and data-source controls.

## Faster loading in 1.7

Every page has a matching loading skeleton before its content is ready. Tables, cards, journal summaries, forms and popup charts keep their layout while loading; completed empty states and provider errors remain distinct. On phones the terminal paints the real market overview first, then builds lower chart sections when scrolled to or selected from navigation. Theme changes keep the moving effect canvas and particle state running. Market analysis runs off the main thread, Home shows breadth before picks finish ranking, and the terminal paints the flow before its setup cards. Native popup charts load on interaction intent; offscreen liquidity charts wait until needed. An early market overview, lossless compact candle transport and smaller fonts reduce loading delays. Stable placeholders reserve layout space; large chart builds yield between tasks. See [performance measurements and loading behavior](docs/performance.md).

## New in 1.6

- Immediate, consistent theme repaint across the terminal, charts and scrollbars.
- Full setup history with confirmation-time stop/target lines; current setup labels stay prominent.
- Home chart previews with two-column stats on desktop hover and phone tap.
- NSE 2026 holiday/special-session handling, minute-boundary refresh scheduling and visible candle freshness.
- Rank movement, brief top-ten entry highlights, corporate-action-aware daily baselines and an optional sector-strength view.

## Run it locally

You need Git and **Node.js 22.13 or newer**. Node.js 24 is the locally tested runtime; CI checks Node.js 22 and 24. Run **npm ci** to install the locked Google ID-token verification dependency. Account storage uses built-in SQLite; no separate database service is required.

```bash
git clone https://github.com/TanishkSonani/Orderbook.git
cd Orderbook
npm ci
# Configure your first administrator as described in setup.md
npm start
```

Open **http://localhost:5173**. On Windows, you can also double-click `start.cmd` or run `npm.cmd start` in PowerShell.

The first scan needs internet access and may take a few minutes. Later starts show the saved session before attempting a refresh. See [setup.md](setup.md) for alternative ports, offline use, backups and troubleshooting.

## Understand the data

- **Universe:** NSE's official individual-stock F&O market-lot file; index derivatives are excluded. The backend revalidates an aged list during a scan and retains the last verified list on failure.
- **Prices:** Yahoo Finance minute candles, with daily history for the ranking baseline. Requests are paced, cached and subject to provider throttling.
- **Analytics:** independently implemented calculations from the loaded candles. The exact private formulas of the visual reference product have not been recovered.
- **Order blocks:** completed five-minute structure breaks with a volume filter, using the last opposite candle's wick range. The [calculation guide](docs/data-and-calculations.md#order-block-detection) describes the complete rule.
- **Scope:** cash-equity candles for F&O-eligible stock underlyings. This is **not** every futures/options contract, the entire cash market, tick-by-tick exchange data, actual depth or verified institutional order flow.
- **OI signals:** Yahoo supplies no derivatives OI. Validated file imports can add matching-window futures buildup, rollover checks, option positioning/PCR and separate OI accumulation ranges. Missing inputs remain unavailable. [Provider and import guide](docs/providers-and-recordings.md).

## For developers

The application uses native ES modules, a small Node HTTP server and the built-in Node test runner. There is no framework build step. Built-in SQLite owns accounts and private workspaces; the pinned jose dependency verifies Google ID tokens.

```bash
npm test
npm run check
```

The source suite includes **177 tests** covering candle validation, session isolation, membership changes, coverage, order-block detection/display, ranking, journal calculations, sorting, stable data revisions and incremental chart updates.

```text
public/              Browser application, styles, fonts and vendored charts
server/              NSE universe, Yahoo adapter and cached market service
server.mjs           Local HTTP server and API routes
tests/               Deterministic Node tests
docs/                Trader/developer guides and product screenshots
examples/            Clearly labelled synthetic import examples
setup.md             Installation, operation and troubleshooting
```

Read the [developer guide](docs/developer-guide.md) for architecture, API contracts, storage and contribution checks.

## Current boundaries

Journal entries, watchlists and preferences sync privately to authenticated accounts and are cached per user on each device. Google provides self-registration; administrators create password accounts. Imported market data lasts for the current tab session. There is no billing or order execution. The server binds to `127.0.0.1` behind the hosted HTTPS proxy. See [accounts and deployment](docs/accounts-and-deployment.md) for bootstrap, roles, Google configuration and backups.

Kotak Neo is available as a future-provider preference with token entry in Settings. Its live adapter is not activated. Genuine OI features currently use validated file imports; live derivatives, exchange depth and broker execution remain outside this release.

## Utility additions in 2.0.0

| Addition | What is available |
| --- | --- |
| Responsive terminal | Actual viewport geometry, readable sector chips, six setup cards and side-separated connections. Classic is the default; choose Modern in Display options. |
| Explainable analysis | Conviction factors, exclusions, missing inputs and contextual stock navigation with persistent chart intervals. |
| Analysis windows | Day / Last hour / Last 15 minutes, with aligned baselines and explicit insufficient-history states. Structural zones retain full-session context. |
| Nifty comparison | Optional Nifty 50 return overlay using the same time window and return baseline. |
| Market context | Sector constituent counts, mean/median options, independent majority-based UP/DOWN, optional FLAT and distribution/sector emphasis. |
| Providers and derivatives | Capability contract, provider diagnostics, validated OI imports, matching-month aggregation, buildup, option OI levels/profiles/PCR and separate OI accumulation ranges. |
| Session review | Persistent real-capture recording, replay, Day rank history and export. |
| Exchange archives | Free report CSV/ZIP imports, EOD review/export and same-session cash-close reconciliation. |
| Smaller initial requests | Backend scans every available F&O stock; board summaries arrive before flow and detailed stock candles. |
| Optional company identity | Locally cached raster logos with immediate monogram fallback. |
| Settings and status | Local Kotak token save/remove, future-provider readiness and a compact data-status popover instead of a repeated banner. |

See [setup](setup.md), [provider/import formats](docs/providers-and-recordings.md) and [calculation rules](docs/data-and-calculations.md). No genuine OI captures are bundled; these panels stay unavailable until valid actual captures are imported. OI evidence remains separate from structural order blocks and candle-derived profiles. Source origin is not authenticated by schema validation.

On phones, the menu button opens every page. Classic remains the default. Modern provides **Market / Rankings / Setups** panels, a sector-context drawer and touch previews, keeping the market chart within the available viewport.

The Home and terminal hero cards show current leaders independently of order-block confirmation. Confirmed setups remain a separate selection; missing zones, stops and targets are never filled with fabricated levels.
