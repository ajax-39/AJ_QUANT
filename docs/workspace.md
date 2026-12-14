# Your market workspace

The shared backend still scans the full eligible universe. Workspace tools change how you inspect that evidence; they do not silently restrict market breadth to your watchlist.

## Find, save and compare

Use the search icon or **Ctrl/Cmd K** to find stocks, companies, sectors, pages and actions. Arrow keys select a result; Enter opens it and Escape closes search. Recent stocks belong to your account. Choosing a sector opens Modern with that sector emphasized.

**Saved views** keep your layout, scanner window, sector emphasis, table filters and sorting. Name the current view, then apply it later from the same account. Delete offers a short Undo action.

**Compare** opens up to four stocks from the selected board. Choose one candle interval for all charts. Moving a crosshair or changing the visible time range synchronizes the other charts where corresponding candles exist. Missing stocks and candles are not replaced with fabricated data.

In Modern, **Display options → Chart emphasis → Selected stock → Stock** pins a stock's path. Unrelated paths become faint and softly blurred. **Follow hover / touch** instead follows your pointer or finger. Sector focus and the 10th–90th percentile distribution band are separate modes. These modes preserve the full scan and rankings.

## Inspect without losing your place

Prices, candles, levels and rank labels keep updating for every stock, including the one you inspect. Settings can keep an inspected card in its current slot when its rank changes. Only then does the preview show **Position held while rank changes · data stays live**. Leaving the card/preview, closing its phone sheet or moving away from the app automatically restores the latest order; no Apply action is needed. Session and scanner-window changes clear older layout reservations.

The explicit **Freeze** button is a separate manual whole-board control. Scans and alerts continue in the background; switch Freeze off to apply the latest board automatically, or use **Apply latest** to advance a manually frozen board.

Stock freshness uses actual candle timestamps and IST session expectations. **Last session** is different from **Delayed**. Sample and imported candles have explicit provenance labels. **Data quality** lists stocks needing attention and explains their status.

The Activity button has two tabs: **What changed?** records observed new zones, invalidations, top-ten entries and rank changes of at least three places; **Your alerts** contains private rule matches. The first observed scan establishes a baseline. Gaps and unobserved history are not reconstructed.

## Alerts and notes

Create rules for entering a structural zone, zone invalidation, reaching a top-N rank, or crossing a price. New or changed rules arm on the next fresh Day scan; they do not fire retroactively. The server evaluates rules during market hours independently of open browser tabs. Duplicate observations do not create repeated alerts.

Quiet hours use IST and suppress desktop notifications, while matches remain in the inbox. Browser notifications require permission and an open authenticated page; background push delivery is not implemented. No additional provider polling is created per user or rule.

Detailed charts include private setup notes and price levels scoped to a symbol and session date. Up to three recent levels appear on the chart; all notes remain listed. Editing, removing and Undo affect only your account.

## Optional chart context

Open **Indicators** in a detailed chart to enable:

| Overlay | Interpretation |
| --- | --- |
| Swing structure | BOS/CHoCH from confirmed two-left/two-right pivots; pivots become known only after the confirming candles close. |
| Displacement | Candle body at least 1.5 times the previous 20-body mean and at least 60% of its own range. |
| Relative volume | V marks volume at least 1.5 times the previous 20-bar mean; missing/zero baselines remain unavailable. |
| Fair-value gaps | Three-candle price gaps, shaded until their far edge is filled; up to three active gaps are drawn. |

These overlays consume completed candles at the selected interval. They do not alter conviction or the existing five-minute order-block detector. Open **How order blocks are detected** for that detector's rules; moving over charts does not repeat the long method tooltip.

Option-chain OI is separate from these candle indicators. The OI switch and expiry picker appear only when a valid aligned option-chain capture exists. Otherwise the chart explains why OI is unavailable.

## Genuine session replay

The replay panel stays beside the chart and can collapse. Select a recorded date, step between genuine captures or play them at the chosen speed. Recording gaps are labelled. A single capture can be inspected but cannot produce a multi-frame replay. **Return to latest board** leaves recorded review.

Historical candle sessions are available through Sessions, but are not presented as recorded intraday ranking histories.

## Accounts, storage and Kotak access

Views, rules, notes, comparison symbols and preferences sync through the existing private account workspace in SQLite and are included in workspace backups. Alert events and rule baselines are account-owned SQLite records. Shared observed changes persist under `.cache/insights/<provider-id>/`. The change feed retains 500 events; each user's alert history retains 500 events, with 200 returned per request.

Administrators manage **Kotak Neo → token and per-user sharing** in Administration. Settings links to these same controls. Token state offers Configure when absent, and Change/Remove when saved. The value is never returned in status responses or workspace exports.

**Readiness checklist** describes scanner activation requirements. **Verify broker access** runs real read-only requests: quotes, futures contracts/OI, option chains and history use the consumer key alone. Optional TOTP + MPIN authentication enables the server-IP check. Verified samples do not activate the shared scanner or prove full-universe coverage. See [the verification guide](kotak-verification.md).

User sharing defaults to blocked. Set a global default and individual **Use default / Allow / Block** overrides. Administrators retain access. Enforcement belongs to the backend, including session review routes. Non-Yahoo providers use separate historical/recording namespaces; the existing Yahoo directories remain compatible. Revoking Kotak access also hides Kotak-derived private alert events from that account.

The optional quick tour is dismissible and can be reopened from Settings or Find anything.
