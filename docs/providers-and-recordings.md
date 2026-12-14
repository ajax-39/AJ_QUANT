# Providers, OI imports and recorded sessions

Version 2.0.0 keeps Yahoo as the active stock-candle provider. It adds file-based derivatives evidence, genuine session recording and an explicit provider contract. Saving a Kotak token does not switch the active feed.

## Kotak Neo in Settings

Open **Administration → Kotak Neo → token and per-user sharing** (also linked from Settings). Configure or change the consumer key, then choose **Save token**. **Remove token** asks for an inline confirmation before deleting the server's saved file. The password field clears after the request. Public status responses return configuration flags, never the token; the browser does not retain it in local storage or exports.

The local server stores it in `.cache/credentials/kotak-neo.json`. This is a private local file, not an encrypted credential vault. Restrict access to the application folder. It is ignored by Git. An optional `KOTAK_NEO_CONSUMER_KEY` environment variable or private `.env` file takes precedence; removing the saved file does not remove an environment variable. `.env.example` contains names only.

The preferred-provider selector records a future preference. **The Kotak live adapter is not activated in this version.** No orders, login challenges or broker requests are sent. A future adapter must validate symbol mapping, available expiries, OI units and rate capacity before advertising those capabilities. See the [official SDK](https://github.com/Kotak-Neo/kotak-neo-python) and its [quote documentation](https://github.com/Kotak-Neo/kotak-neo-python/blob/main/docs/functions/market_data/quotes.md).

## Import genuine futures and option captures

Settings accepts a JSON object or an array of snapshots. Download the schema template there and replace every placeholder with actual captured data. The whole batch is validated before storage. The template is intentionally incomplete and cannot produce a signal by itself.

| Field | Required value |
| --- | --- |
| `version` | `1` |
| `kind` | `futures` or `options` |
| `source`, `reference` | Actual provider/export source and capture reference |
| `at` | Integer Unix milliseconds, representing the actual capture time |
| `complete`, `expectedContracts` | Explicit completeness declaration and expected number of rows |
| `contracts[].symbol` | Underlying symbol, e.g. `SBIN` |
| `contracts[].expiry` | Valid `YYYY-MM-DD`, not before the capture date |
| `contracts[].price` | Positive actual contract price |
| `contracts[].oi` | Non-negative whole count in the declared unit |
| `contracts[].lotSize` | Positive whole lot size, including when OI is already underlying quantity |
| `contracts[].oiUnit` | `contracts` or `underlying`; never guessed |
| Options only: `side`, `strike` | `call` / `put` and positive strike |

Contracts have unique underlying/expiry/side/strike keys. Unknown units, invalid OHLC-independent prices, duplicate contracts and unsafe integer conversions are rejected. A capture qualifies as declared complete only when its row count matches `expectedContracts`. This validates the schema and declaration, **not the authenticity of the source or whether omitted exchange contracts were truthfully declared**. Imports are always labelled unverified origin.

For futures, provide matching contract sets at both ends of the selected scan window. Captures can precede each boundary by at most 60 seconds; the evidence panel states actual from/to times and offsets. The matching pairs must have the same source, contract keys and lot sizes. The engine sums OI in underlying units across supplied months and uses the nearest expiry's price change. Changed contract sets at rollover require a fresh matching baseline.

| Near-month price | Aggregate OI | Classification |
| --- | --- | --- |
| Up | Up | LONG BUILD-UP |
| Down | Up | SHORT BUILD-UP |
| Up | Down | SHORT COVERING |
| Down | Down | LONG UNWINDING |

Zero changes produce UNCHANGED. Missing/incomplete inputs produce unavailable evidence and leave candle-based LONG SETUP / SHORT SETUP labels in place. OI does not silently change the existing conviction weights.

Option chains use a complete, matching-expiry capture within two minutes of the selected analysis end. The detail evidence panel shows strike/side OI profiles, aggregate put/call OI, PCR and highest-OI put/call strikes. Tied peak strikes are retained. Zero call OI makes PCR unavailable. Enable **Option OI** in the detail chart and select the expiry to display these positioning levels separately from structural order blocks.

The **OI accumulation range** is the range between the near-month endpoint prices when aggregate OI increased during a directional move. It is not an observed volume-at-price accumulation zone and does not replace the completed-candle order-block detector.

## Free exchange end-of-day files

Download the official [NSE reports](https://www.nseindia.com/all-reports-derivatives), then use Settings to import CSV or a ZIP containing one CSV. There is no automatic exchange downloader. The parser handles supported UDiFF and legacy column names. Futures/options rows require documented OI units and lot size columns; archives lacking necessary fields must be normalized from documented exchange metadata before import. The app does not guess lot sizes. Cash EQ records do not require OI.

Archives remain labelled EOD and never become intraday OI snapshots. Review/filter stored records, export the normalized JSON, or reconcile matching cash-equity closing prices with the same provider session. Exchange closing conventions can differ from the last observed minute close; differences are reported, not automatically corrected. Futures/options closes are not compared with cash-equity prices.

## Genuine session recording

Recording is enabled by default (`ORDERBOOK_RECORDING=0` disables it). Each completed scan records observed candles, corrections, membership, coverage, source timestamps and Day ranks, even with no browser open. A cached closing board first observed today is recorded as captured today, not rewritten as historical minute snapshots.

Use **Sessions** above a market page to choose an actual capture. Recorded mode stops live polling. Return with **Latest provider board**. Detail evidence includes **Recorded Day rank history**. Day rankings from older captures without stored derived ranks remain unavailable. The export API returns a genuine capture for debugging or review.

Private files live in `.cache/sessions/`, `.cache/derivatives/`, `.cache/exchange-eod/`, `.cache/benchmarks/` and `.cache/logos/`. Session changes are stored as compressed deltas with integrity hashes. There is no automatic retention deletion: monitor disk use and archive sessions deliberately. Back up `.cache/` if you need these local records; never commit credentials or personal captures.

## API and provider contract

`provider-contract.mjs` defines a canonical stock interface with capability and unit metadata. `MarketService({provider})` accepts a provider returning validated candles; caches are isolated by provider ID and adapter version. Yahoo's capabilities explicitly exclude futures OI, option chains and depth. Imported evidence and future-adapter readiness are visible in Settings.

| Route | Purpose |
| --- | --- |
| `GET /api/market/board?window=day|hour|15m` | Backend-ranked summaries for every available eligible stock |
| `GET /api/market/flow?token=…&window=…` | Separate full-universe flow arrays and selected chart candles |
| `GET /api/market/stock?symbol=…&token=…&window=…` | Exact one-minute detail history on intent |
| `GET /api/market/benchmark?date=…&window=…&asOf=…` | Timestamp-aligned Nifty 50 comparison or explicit unavailable reason |
| `GET /api/providers` | Active provider, capabilities and sanitized configuration |
| `GET /api/providers/kotak-neo/credentials` | Sanitized credential status |
| `POST /api/providers/kotak-neo/credentials` | JSON `{token:…}` to save or `{clear:true}` to remove |
| `GET /api/derivatives/status`, `POST /api/derivatives/import` | Capture diagnostics and validated JSON import |
| `GET /api/sessions`, `/captures?date=…`, `/ranks?date=…&symbol=…` | Observed session history and recorded Day ranks |
| `GET /api/sessions/board?date=…&index=…&window=…`, `/export?date=…&index=…` | Review or export a capture |
| `POST /api/archives/import?reference=…&oiUnit=…` | CSV/ZIP EOD import |
| `GET /api/archives/list`, `/view?hash=…`, `/reconcile?hash=…` | Stored EOD review and cash reconciliation |
| `POST /api/logos/import?symbol=…`, `GET /api/logos/list`, `GET /api/logos/SYMBOL` | Optional local raster logo cache |

Board tokens pin a small number of exact snapshots. An expired token returns 409; reload the board. Detailed histories are cached by token/symbol, bounded and fetched only when needed. Legacy Yahoo overview/full-market routes remain compatible. Version 3 requires a signed-in account for market routes. Provider/import writes require an administrator, same-origin request and CSRF token. Historical candle dates appear separately from observed captures in the calendar; request /api/sessions/board?date=YYYY-MM-DD&kind=historical to review retained candles. See accounts-and-deployment.md for roles and deployment.
