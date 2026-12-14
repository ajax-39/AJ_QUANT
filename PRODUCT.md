# Product: Orderblock

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

F&O traders who need to read the eligible stock universe, narrow their attention to directional candidates, inspect price structure and review their own decisions. The same account workspace is available on phone and desktop.

## Product Purpose

Bring full-universe participation, stock rankings, completed-candle structural zones and a private trading record into one workflow. A useful result helps a trader understand the session and its coverage, inspect a candidate and retain the reasoning behind a decision.

## Operating Context

Start with the latest available session and its loaded/eligible count. Read market breadth and sectors, shortlist from Classic or Modern, inspect the stock chart, then size and record a trade. Session dates and market scheduling follow Indian Standard Time. Closed markets retain the latest available session; snapshots are not a guarantee of exchange-time freshness.

## Capabilities and Constraints

- Scan the current NSE individual-stock F&O-eligible universe, with explicit coverage and missing-data states. This is stock-underlying analysis, not a scan of every derivatives contract.
- Yahoo Finance supplies the shared scanner's latest available candle snapshots. Structural order-block zones use completed candles; volume profiles are candle-derived estimates. Neither establishes exchange depth or verified institutional orders.
- Classic and Modern provide complementary market views, ranked stocks, setups and sector context. Terminal Focus removes outer app chrome; Modern retains its full graph, rankings, setups and context, while narrow Classic Focus gives the flow chart the viewport. Stock details keep their existing chart controls.
- Accounts own private synchronized journals, watchlists, saved views and preferences. Google creates user accounts; administrators can create ID/password accounts. Roles are admin and user.
- Journal examples and public sample figures are illustrative. Product screenshots show captured sessions, not a live feed or a performance claim.
- No subscriptions, premium tier, video/course or community section is part of this product. Orderblock does not place trades. Read-only broker verification does not activate a live scanner provider.

## Brand Commitments

Retain the Orderblock name, existing green/red market semantics, Inter Tight interface text and JetBrains Mono financial figures. Preserve the established terminal identity and data meaning while adapting the public overview and workspace to their different tasks. See [DESIGN.md](DESIGN.md).

## Evidence on Hand

The [data guide](docs/data-and-calculations.md) owns calculation details; the [provider guide](docs/providers-and-recordings.md) owns source/import boundaries; the [account guide](docs/accounts-and-deployment.md) owns authentication and roles. Public captures live in [public/assets/landing](public/assets/landing), with historical documentation captures in [docs/screenshots](docs/screenshots/README.md). The [frontend design record](docs/frontend-design.md) distinguishes reviewed behavior from unverified device and accessibility coverage.

## Product Principles

- Show coverage, source, session and freshness before inviting interpretation.
- Preserve missing inputs and uncertain conclusions instead of fabricating market levels.
- Keep analysis and the trader's own process connected without promising outcomes.
- Keep private workspace data tied to its account across devices.
