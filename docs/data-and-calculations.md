# Data and calculations

This document explains what is observed, what is calculated and what is unavailable. All analytic rules below describe **this repository's implementation**, not a recovered private trading algorithm.

## Universe and coverage

The production universe comes from NSE's official [F&O market-lot CSV](https://nsearchives.nseindia.com/content/fo/fo_mktlots.csv). The parser excludes index derivatives and rows without listed contract lots, validates symbols/duplicates, and builds the individual-stock list.

The bundled verified manifest is in `server/data/fno-universe.json`. A list more than six hours old is revalidated during a provider scan. A malformed, unexpectedly short or unavailable response retains the last verified list, with its age/error exposed. Membership is not a fixed “top 200” cutoff.

Known sector labels are retained; additional members use the NSE [Nifty 500 industry reference](https://nsearchives.nseindia.com/content/indices/ind_nifty500list.csv) where available. Unclassified members remain included. These categories are not a claim to reproduce another product's sector taxonomy.

Coverage is the number of eligible stocks with valid candles from the selected latest session divided by the current eligible count. Missing/stale-session symbols are named. Cached stocks removed from membership are excluded before reports are built.

## Yahoo adapter

The backend requests one-minute chart data over five days and daily chart data over three months. It selects the latest exchange-calendar session, excludes malformed/null candles, and can display the first usable opening candle. Daily history is cached for 12 hours.

The previous-close baseline prefers the preceding minute session, aligned across reported split/bonus ratios without applying them twice to already adjusted minute prices; metadata/daily-history fallbacks remain explicit. When daily/minute price scales disagree, compatible history can be aligned; otherwise that daily baseline is disabled and a quality warning is retained. The app does not manufacture a large return from inconsistent scales.

This is a public Yahoo chart interface, not a broker-authenticated exchange feed or an availability/freshness guarantee. Requests are paced and coalesced. HTTP 429 causes a cooldown; a failed request retains the last fetched candles and their timestamp.

## Calendar, refreshes and adjustments

The shared [exchange calendar](../public/assets/exchange-calendar.js) carries NSE circular references for 2026 holidays, the Budget Sunday and Muhurat trading. Status, candle filtering and terminal timestamps use this same calendar. The cash-equity Muhurat window covers 14:20–15:30; it does not model the per-security closing-auction eligibility list. Other calendar years are visibly unverified until their exchange schedule is added. Announced amendments must be incorporated into this bundled calendar.

The server checks every three seconds and schedules paced scans just after minute boundaries. It does not promise synchronized delivery from Yahoo. Status exposes latest/oldest candle timestamps, fresh-stock counts and whether timestamps differ by more than one minute. Membership coverage and candle freshness are separate facts.

Rank movements compare observed minute snapshots within one session and direction. The first snapshot has no previous rank. Updates within the same minute share a baseline; a new session resets it. Top-ten entry flashes briefly once observed. Missing provider minutes cannot be reconstructed as actual historical rank observations.

Daily OHLC ranges use Yahoo adjusted-close/close factors where provided, retaining price-scale alignment with minute candles. This handles provider-reported split/bonus/dividend adjustments without multiplying a split twice. A reported action session without a usable adjustment factor is excluded from the range baseline and produces a quality warning. Unreported actions or incorrect provider adjustments remain provider limitations.

## Return, direction and breadth

```text
quoted change % = (latest close / previous close - 1) × 100
flow change %   = (price / session open - 1) × 100
session direction = bullish when latest close >= session open, bearish otherwise
```

Consequently, a stock's session direction can differ from the sign of its quoted daily change after an opening gap. The flow starts at a common zero point at the session open. Its directional overview clips contrary excursions at zero; it is not a substitute for the full candlestick history.

Opening-detail mode projects elapsed-time fraction as `fraction ** 0.6`; Uniform time uses linear spacing. Actual prices and timestamp labels are retained. The vertical overview is rank-mapped, rather than a conventional linear price chart.

Sector direction uses advancing/declining counts against previous close. Unchanged shares do not vote. Sector return is an equal-weight arithmetic mean of loaded members, not a market-cap-weighted index or money-flow amount. Rows default to descending return. The separate **Normalized strength** option ranks sectors by the mean signed `(last - open) / average daily move` of members with valid baselines. Missing baselines are excluded from that mean. UP/DOWN still follows constituent majority.

## Strength, choppiness and conviction

When a daily baseline exists:

```text
average daily move = mean(high - low) of completed daily sessions
                     in the preceding 50 calendar days
directional strength = (latest close - session open) / average daily move
```

The choppiness filter compares the largest upward and downward excursions from the open. A stock is choppy when the larger excursion is no more than twice the smaller one, with a small numerical floor. Without a valid daily baseline, the fallback uses recent directional efficiency and displacement relative to ATR.

Conviction combines recent directional efficiency, displacement, VWAP alignment and relative volume. Relative volume compares the last ten source candles with the current session's average candle volume; it is not a multi-day institutional-volume measure. Choppy stocks receive zero conviction and do not qualify as ranked picks.

The scanner can shortlist up to 20 candidates per side and select up to three eligible setups, with an active zone, explicit event-risk exclusion where supplied, and at most two picks per sector. Yahoo does not provide a verified event calendar here. Displayed directional connections are ordered by quoted percentage change; that order is distinct from the strength/conviction calculation.

See `public/assets/engine.js` for the exact weights and tie-breaking behavior.

## Order-block detection

The detector consumes **only completed five-minute bars**:

1. Compare a bar's close with the highest high / lowest low of the previous **8 bars**.
2. Require a directional close through that structure and volume at least **1.05×** the prior bars' mean. An absent/zero volume baseline does not qualify.
3. Search backward through the previous **7 bars** for the last opposite candle.
4. Use that candle's **full low–high wick range** as the order block. Do not create the same origin/direction block twice.
5. Confirmation time is the close of the breakout candle, not its opening timestamp.
6. A later completed close below a bullish block's low, or above a bearish block's high, invalidates it.
7. Select the latest active block matching the stock's session direction.

Each block retains the origin, structure level, confirmation close/volume, relative confirmation volume and invalidation time. Charts show every detected setup in the loaded session; there is no default history count cutoff. Each historical setup keeps its own stop/target lines until replacement or invalidation. Only the selected setup carries labels.

The reference product's captured renderer accepts low/high and setup-history values from its backend. That does **not** reveal its private detector. Preview-only synthetic ATR geometry is not treated as evidence of an actual institutional-zone algorithm.

## Entry, invalidation, targets and profiles

- Entry/reference is the selected block's upper boundary for bullish setups, lower boundary for bearish setups.
- Invalidation is beyond the opposite edge by **0.15× five-minute ATR**. ATR here is a mean of recent true ranges, not a claim to match a proprietary smoother.
- The first target uses source-candle extremes known at confirmation, with a minimum two-risk-unit distance. Stop/target levels are frozen from that confirmation-time data, so later candles do not rewrite an old setup. The second extends another 1.5 risk units beyond that target.
- Displayed R:R uses the second target relative to entry/invalidation.
- Additional levels use completed-bar pivots and session context. They are independent estimates.
- Volume-at-price profiles spread candle volume over each candle's low/high range. A candle-direction split is **not** exchange bid/ask delta, resting orders or trade aggression.

## OI-based signals

Yahoo supplies no derivatives OI. Only validated, complete, time-aligned imports can produce futures buildup and option-chain positioning. Their units, matching contract set, source and timestamps travel with the evidence. The existing OHLCV score weights are unchanged. See the [complete rules and import schema](providers-and-recordings.md).

## Journal and position sizing

```text
gross long P&L  = (exit - entry) × quantity
gross short P&L = (entry - exit) × quantity
net closed P&L = gross P&L - recorded fees
```

Open trades are excluded from closed-result statistics. Equity/drawdown uses the displayed daily closed-P&L sequence. The risk calculator floors quantity to fit both the cash budget and the configured risk budget. It does not model leverage, derivatives lots or execution costs.

## Imported data

CSV/JSON imports are explicit alternatives to Yahoo, not automatic replacements. They are validated for symbol uniqueness, candle count, OHLC consistency, timestamps, volume and a single IST session. Imports last for the active tab session. Files are not uploaded to the source website or a brokerage.

The [example datasets](../examples/README.md) are synthetic format demonstrations. They must not be described as exchange data or actual trading results.

## Decision explanations and sector metrics (1.8.0)

Conviction is calculated once in `conviction.js` and the same component points travel with the analyzed stock to the UI. Efficiency contributes up to 57.2 points, normalized displacement 22, VWAP agreement 8.8, and relative volume 12. The sum is capped at 99 and rounded; choppiness overrides it to zero. A session without positive volume earns no VWAP or volume points. Eligibility/context checks are separate from this weighted score. A missing event-risk flag stays unknown, including after import. No verified event calendar is implied by the absence of an exclusion flag, and the current score does not use derivatives OI.

Sector mean and median both use member returns versus previous close; the default remains mean, descending. Median uses the midpoint of the middle two values for even member counts. Missing/non-finite returns are excluded from the calculation and the UP/DOWN vote, with their count retained. Normalized strength excludes members without a valid daily-range baseline. The terminal's separate sector labels use mean return from the session open, now stated in its footer.

Stock detail captures the opened list order. Home uses same-side top picks, sector details use their member order, rankings respect the visible sort/filters, liquidity follows volume order, and watchlist follows its displayed order. Terminal details stay on the selected direction in descending quoted-return order. Refreshes skip removed stocks without reordering the remaining context; arrows stop at either boundary.

## Overview and transport

The early overview includes all available eligible stocks with their real first/latest candles and baseline metadata. It supplies provisional market context while full histories load; setups remain pending until the full analysis finishes. It does not fabricate intermediate candles or replace the full-universe scan.

The negotiated compact API is lossless: prices use Float32 only when every value round-trips exactly; otherwise they use Float64. Volumes retain Float64 precision, timestamps use exact deltas with a 64-bit fallback, and additional candle fields survive encoding. The default JSON endpoint remains compatible. Complete closing data can be reused while the market is closed; live polling and refresh rules still follow the exchange calendar.

## Analysis windows and visual comparisons (2.0.0)

Day flow starts at the actual exchange-session opening candle's open. Missing opening candles make that baseline unavailable. Hour and 15-minute windows use the close immediately before the window, every intervening minute, and a common latest timestamp across stocks. Rows lacking that history remain in the scanned universe but are excluded from the selected window's ranking. No missing prices are interpolated into analysis. Quoted daily percentages continue to use previous close.

Alternate windows change return, efficiency and ranking inputs while structural order-block detection retains the full session's completed five-minute candles. A displayed candle interval is a separate control. Nifty 50 uses the identical selected time window and baseline convention; no line is fabricated for missing/mismatched data. Genuine benchmark histories are cached per session.

FLAT means the absolute selected-window return is within a configurable threshold (default 0.1%). It is independent of CHOPPY, which describes directional efficiency. The distribution band shows the 10th–90th percentile of aligned constituent returns; it is not a confidence interval. Sector labels show constituent counts and mean/median selected-window return; Home UP/DOWN still follows constituent majority versus previous close. Full-universe calculations are retained when visual emphasis changes. Dense SVG paths sample actual closes for display; hover/detail charts fetch original candles.

The initial board is already analyzed by a server worker. Summary candle arrays are explicitly marked and cannot be treated as full OHLCV history. Flow is requested separately, and popup/detail/liquidity histories are fetched on intent. Browser-side sample/file imports retain the same analysis engine.

## Actual observed flow in Modern (2.0.1)

Modern uses a symmetric linear percentage-return scale around zero. Every point comes from an observed close at its actual minute-end timestamp. A path can cross zero regardless of its current setup classification; colour identifies that classification rather than modifying prices. Missing minute intervals break the solid price path. Dotted links join the known observations on either side and explicitly indicate unavailable candles; they do not supply missing prices. Display sampling retains first/last points, bucket extremes and gap boundaries. Modern endpoints and hero connections use each stock’s final plotted time and return, without redistributing endings into uniform rank rows. A dot keeps an isolated final observation visible. Classic keeps its existing grouped presentation.

## Current leaders versus confirmed setups (2.0.3)

Each side exposes up to three current leaders independently of zone confirmation, supplied event flags and the confirmed-pick sector allowance. Existing non-choppy directional ranks come first. If fewer than three exist, measured choppy stocks can fill the remaining places in directional-strength order while retaining their choppy/unranked state. An unavailable analysis window is excluded, and a side with fewer than three measured stocks is never padded.

The leader flag and leaderRank describe overview placement. The pick flag still requires an active matching order block, the existing event-risk check and at most two picks per sector. Thus a stock can be a leader without being a confirmed setup, or a confirmed setup outside the three leaders. Home, Classic and Modern use the same backend leader flags. No-zone leaders display actual price candles and Awaiting order block, with zone/stop/target/R:R unavailable.

The board uses the latest minute shared by the recently updating stocks. During a sequential provider refresh this may hold the previous minute until the other stocks catch up. Genuinely older stocks remain unavailable rather than rewinding the whole market. The worker, flow and detail history use that same cutoff. Recorded rank history retains its actual rank timestamp separately from the raw capture timestamp.

In 2.0.4, confirmation state does not choose a different Classic card layout. Identity, direction, conviction, quote and chart retain the same positions. Unavailable zone, stop, target, risk and R:R values are em dashes. The awaiting chart includes observed candles, VWAP and the latest price, without structural levels.
