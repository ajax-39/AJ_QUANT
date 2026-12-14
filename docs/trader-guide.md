# Trader guide

Orderblock helps organize a market scan and review price structure. It is an analysis workspace, not a broker terminal or a way to identify who placed an order.

## Start with coverage

Before reading a setup, check:

1. **Source:** Yahoo, imported candles or the explicitly selected synthetic sample.
2. **Session:** the date/time belongs to the data, including when the market is closed.
3. **Coverage:** loaded stocks versus all eligible F&O stock underlyings. A partial scan is labelled.

Full F&O coverage means all stocks in that universe were considered. It does not mean every cash-market security or every futures/options contract has been captured.

## Home: participation before individual stocks

The distribution shows bullish/bearish participation and the qualifying picks. Sector rows combine two distinct measures:

| Measure | Meaning |
| --- | --- |
| **UP / DOWN / NEUTRAL** | Whether more constituents advanced or declined versus the previous close. Flat shares do not vote; equal counts are neutral. |
| **Average percentage change** | Equal-weight mean of the loaded constituents' percentage changes. |

The direction and average can disagree: one large move can outweigh several smaller moves. Both are shown so that a sector's headline return does not hide weak participation.

Sectors default to strongest-to-weakest average return. Choose **Normalized strength** to compare moves relative to each stock’s daily range; UP/DOWN remains majority-based. The compact report shows the strongest three and weakest three; expand it for all sectors and their stocks. Missing sector metadata stays in **UNCLASSIFIED**, rather than removing that stock from the scan.

## Terminal: from universe to shortlist

Rank arrows show places gained/lost since the previous observed minute, and a new top-ten entrant receives a brief highlight. No marker is invented for the first snapshot.

The terminal brings together the market pulse, directional paths, ranked profile cards and qualifying setup cards. It supports up to 20 contenders and three qualifying picks per side, with a limit of two picks per sector. Fewer cards can appear when fewer setups qualify.

- Connections/cards are arranged high-to-low by quoted percentage change within each directional section.
- **Conviction** is our independent score, not a probability of profit.
- **LONG SETUP / SHORT SETUP** is intentional: the Yahoo adapter has no derivatives OI change to establish buildup or covering.
- **Opening detail** expands early time on the flow axis. Switch to **Uniform time** for equal minute spacing.
- The overview clips contrary historical excursions at the neutral axis to keep each line in its assigned directional section. Open the candle chart to inspect the unmodified price history.
- Sector headers use compact bold text without underlines or nested scrollbars. Short desktop windows use extra columns to keep all labels readable.

Hover a stock to trace its connection. Click the popup to open full details. Focus view gives the terminal the whole window; Escape exits it.

## Reading an order-block chart

![Bullish order-block chart and setup metadata](screenshots/order-block-bullish.png)

| Element | How to read it |
| --- | --- |
| Filled, outlined band | Detected order-block low/high range. It comes from the origin candle's full wick range. |
| Origin outline | The opposite candle that defined the band. |
| Current OB range label | Explicit low/high values for the selected block. |
| Historical bands | Earlier detected blocks over their applicable part of the session. |
| Dashed blue line | VWAP calculated from loaded OHLCV candles. |
| Z / OB Z | Estimated entry/reference boundary of the selected zone. |
| S1 / R1 | The independent invalidation/target level, named for the setup direction. |
| Additional S/R levels | Estimated targets and pivot-derived context; they are not observed resting exchange orders. |
| Last-price marker | The latest close in the displayed dataset. |

The detector uses **completed five-minute candles**, even if you view the chart at 1m, 15m or 30m. A higher/lower display interval changes presentation, not which five-minute setup was detected.

In plain language, the rule looks for a close through recent structure with increased volume, then takes the last opposite candle as the zone. A later completed close through the far side invalidates it. The [calculation guide](data-and-calculations.md#order-block-detection) documents every threshold.

These zones are candle-based interpretations. They do not establish that an institution traded there, and the source reference product's private detector has not been reproduced exactly.

## Sizing a position

Open stock details and enter capital, risk percentage, entry, stop and target. Quantity is limited by both the risk budget and available cash.

This calculator is for **cash-equity estimates**. It does not account for derivatives lot sizes, leverage, slippage, brokerage or taxes. A displayed R:R is a geometric ratio from the estimated levels, not a prediction.

## Journal: record your own decisions

Add long/short trades and record fees. Closed-trade P&L deducts those fees. Open trades remain separate; the app does not invent their unrealized results.

Use period, side and text filters to review the equity/drawdown curve, calendar, expectancy and setup breakdown. CSV import/export helps move records between tools. The demonstration screenshot and [example CSV](../examples/journal-demo.csv) contain fictional entries only.

Your journal and watchlist sync privately to your signed-in account. Export backups regularly and wait for the account status to show Saved before switching devices. Unsynced changes remain cached on their original device.

## What this workspace cannot see

The current adapter has no genuine derivatives OI, bid/ask depth, aggressor-side trade classification or institutional identity. Its volume profiles distribute candle volume over candle ranges; green/red allocation is an estimate, not actual buy/sell aggression. Yahoo is a polled provider, not a direct exchange tick stream.

[Back to the product overview](../README.md) · [Setup and troubleshooting](../setup.md)

## Windows, evidence and session review

Use Scan to choose Day, Last hour or Last 15 minutes. The scan window changes the return/ranking baseline; your detailed chart interval stays independent. Missing aligned minute history produces unavailable evidence. Display options controls sector mean/median, emphasis, distribution, optional FLAT and locally cached logos. FLAT and CHOPPY measure different things.

Enable Nifty 50 for a benchmark on the same return baseline. Sessions reviews actual captured boards and stops automatic live polling until you return to the latest provider board. The detail evidence section includes recorded Day ranks, futures buildup and option positioning when genuine imported evidence is available. These signals do not prove institutional activity. Settings supplies the imports, archive review and future Kotak token option. [Read the evidence rules](providers-and-recordings.md).

## Using a phone

The menu icon exposes all eight pages without a sideways navigation strip. Modern separates Market, Rankings and Setups into three panels. Sector context opens above its button without pushing the plot down the page. Stock previews lead to the full chart; the chosen candle interval survives theme changes. Classic remains available by default, including its Market/Flow/Bullish/Bearish stations.
