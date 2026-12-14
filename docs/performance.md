# Loading and responsiveness

Orderblock prioritizes useful market context and responsive controls. Faster animation never substitutes for missing candles or incomplete scan coverage.

## What loads first

1. The navigation and session status appear immediately. The terminal reserves its space with a graph-shaped skeleton: flow, ranking columns and hero cards, with no fabricated stock figures.
2. Home shows real breadth and sectors from available candles while the worker ranks setups. Pending picks show three row-shaped placeholders per side until the full ranking is ready.
3. Opening the terminal loads its frame. On desktop the market pulse and flow paint before the ranked profiles and hero cards. On phones, the real Market overview paints first; lower chart sections build on visibility or station/pick navigation. The initial reveal is short; the longer introduction remains available through replay.
4. Native popup/detail chart code warms on pointer interaction intent, or loads when opened. A chart placeholder holds its space while it loads. Data-saving preferences disable speculative chart warming.
5. Liquidity profiles draw near the viewport. Scrolling brings the next profiles into view without calculating every offscreen canvas at once.

The terminal frame is not loaded merely because Home is open. Hovering or focusing its navigation link can fetch its resources in advance.

## Main-thread work

Ranking and order-block calculations run in a module worker. The worker returns computed metadata; the application reuses the original candle arrays rather than copying them back. Rapid updates coalesce, and a superseded calculation cannot replace a newer source or replay position. Browsers without workers use short cooperative chunks.

The terminal consumes analyzed candles directly. It no longer constructs synthetic paths, volume and OI before replacing those values with the actual adapter data. Theme changes retain fitted geometry, chart ranges, the effect canvas and particle positions. They use live surface transitions rather than a frozen page snapshot. Static flow layers are cached for the two palettes on the current data/layout; a new market revision or resize discards that cache. The first uncached palette still requires preparation; one local check measured 247 ms, followed by 38–58 ms for cached switches. Hidden tabs and inactive terminal views suspend the desktop animation loop until visible again.

## Transfer and caching

- True WOFF2 subsets replace the large TrueType files previously served under `.woff2` filenames. Latin text, rupee, punctuation and common chart symbols are retained; other scripts use browser fallback fonts.
- Critical fonts preload and use `font-display: swap`.
- Large JSON and text responses negotiate gzip. Market responses retain `no-store`; static resources use validators so unchanged files can return HTTP 304.
- Indian-number formatters are reused rather than repeatedly constructed during rendering.

## Earlier measurements (1.7)

Measured on Windows/headless Edge at 1366×768 with 218 stocks from the same cached 27 November session, two interleaved cold browser runs per view. Provider refreshes were held constant; market responses went through the real local HTTP servers. These are local observations, not production service-level guarantees.

| View | Before: longest task | After: longest task | Before: settled content | After: settled content |
| --- | ---: | ---: | ---: | ---: |
| Home picks | 429 ms | 57 ms | 640 ms | 818 ms |
| Terminal, introduction settled | 543 ms | 101 ms | 5,990 ms | 1,287 ms |
| Rankings | 548 ms | 72 ms | 610 ms | 770 ms |
| Liquidity | 429 ms | 100 ms | 616 ms | 802 ms |

Worker handoff can add some time before a complete list appears while removing much larger main-thread stalls. After those runs, Home gained an earlier real-market-context stage: a final check showed context at 694 ms and completed picks at 828 ms. The final terminal check showed flow at 852 ms and cards at 1,043 ms.

A separate final cold-load check counted resources across the main document and frame: Home transferred 14.24 MB before and 1.90 MB after; the terminal transferred 14.85 MB before and 2.16 MB after. The nine converted font files fell from 1,957,248 to 186,240 bytes (90.5%). The fixed market response compressed from 9,739,967 to 1,516,062 bytes (84.4%). Normal browser caching can change transfer totals further. Process-family CPU time and peak memory were not benchmarked; worker handoff changes responsiveness rather than proving a lower total CPU cost.

## Verification and limits

Checks cover desktop and phone navigation, theme changes, all 218 ranking rows, all 26 sector labels, six hero cards/connectors, stock popups, timeframe persistence, delayed responses, imports, replay updates and the worker fallback. The initial liquidity view drew eight profiles instead of all 218; scrolling drew the remaining visible profiles.

Reduced-motion preferences remove the graph skeleton shimmer and initial reveal. Loading feedback uses real pending state and reserves space to reduce layout shifts.

A fresh full-universe Yahoo scan is still bounded by provider response time, paced requests and rate limits. This work reduces frontend blocking and transport size; it does not turn Yahoo snapshots into guaranteed exchange-live ticks.

## Guidance used

Breaking work into cooperative tasks follows [web.dev’s long-task guidance](https://web.dev/articles/optimize-long-tasks). Deferring chart modules and offscreen content follows [web.dev’s loading guidance](https://web.dev/articles/efficiently-load-third-party-javascript). Motion controls follow [W3C’s reduced-motion technique](https://www.w3.org/WAI/WCAG22/Techniques/css/C39).

## Lighthouse optimization (1.8.1)

Four supplied Home/Terminal desktop/mobile reports identified large layout shifts, delayed terminal rendering, long main-thread tasks, light-theme contrast failures and accessible button-name mismatches. Some JavaScript entries belonged to injected browser extensions; those are excluded from the application changes.

Changes reserve Home/status/chart space, apply saved theme and route before first paint, use a viewport flex layout for the desktop frame, and preserve the Home heading across overview/full-data updates. An early overview provides real sector context. Native chart modules wait for intent. Initial plume/card builds and worker handoff yield in short chunks; palette lookup avoids repeated DOM walks. Closed markets reuse complete closing caches.

The complete 218-stock market response compressed from 1,515,261 JSON bytes to 776,179 compact bytes (48.8% smaller) for the same cached session; every candle and metadata field matched the JSON response exactly. No stocks were removed to improve the score.

### Measurement method

Clean headless Edge 155, Lighthouse 13.4.1, cold HTTP cache, the same 218-stock 27 November session, simulated report throttling, explicit desktop 1350x940 and mobile 412x823 viewports. The supplied reports disabled screen emulation; fresh measurements explicitly enable it. Browser extensions are disabled in both baseline and optimized runs. The clean baseline uses the default Lighthouse settling window. Optimized runs additionally wait at least five seconds after load so that the audit includes the real chart, and final screenshots are checked; these are indicative comparisons rather than identical trace-duration experiments. Scores are local single-run observations and vary with machine load, providers and network conditions.

| View | Clean baseline score | Optimized score | LCP before to after | CLS before to after |
| --- | ---: | ---: | --- | --- |
| Home, desktop | 63 | 96 | 0.70 s to 1.34 s | 0.7279 to 0.0160 |
| Terminal, desktop | 49 | 95 | 2.34 s to 0.91 s | 0.1870 to 0.0009 |
| Home, mobile | 43 | 81 | 2.90 s to 1.51 s | 0.9113 to 0.0002 |
| Terminal, mobile | 26 | 46 | 11.75 s to 9.17 s | 0.2441 to 0.0012 |

Accessibility, best practices and SEO scored 100 in all optimized runs. Phone-terminal total blocking time fell from 5,731 ms to 2,075 ms, but its 46 performance score and approximately 9.2-second simulated LCP remain below target. These were the remaining mobile renderer/data-delivery limits measured at 1.8.1; the next section records the 1.8.2 improvement.

### Remaining limits

A first uncached full-universe scan still depends on Yahoo response times and rate limits. The browser still receives full candle histories; a compact board with per-stock history on demand remains a separate follow-up. The phone terminal creates many canvases and DOM cards; cooperative rendering improves responsiveness but does not remove all work. The first popup can incur its deferred module load. These changes do not provide exchange-live tick guarantees.

Layout work follows [web.dev layout-shift guidance](https://web.dev/articles/optimize-cls/); script deferral and task work follow the [Lighthouse unused-JavaScript](https://developer.chrome.com/docs/lighthouse/performance/unused-javascript) and [total blocking time](https://developer.chrome.com/docs/lighthouse/performance/lighthouse-total-blocking-time) guidance.

## Deferred phone charts and page skeletons (1.8.2)

The phone terminal initially creates one visible market canvas, rather than constructing all 63 canvases before they are needed. The real full-universe model and all 218 rankings still finish before that view appears. A graph-shaped placeholder reserves the next section; natural scrolling, station navigation, pick navigation and detail jumps start the rest of the build. Generation cancellation covers theme/data changes and desktop/phone resizing. Once the rest is built, later updates keep the established full-page behavior and scroll anchor. Cards yield between work items. The source/data note is in normal phone flow instead of covering sector labels.

All eight pages now have initial loading feedback: Home/Terminal use their market/graph shapes; order blocks use rows; Liquidity and Watchlist use cards; Journal uses summary/chart placeholders; Settings and Feedback use form shapes. The same chart skeleton appears in previews and stock detail. Local pages do not incur a fake minimum loading delay. Real content stays available during background refresh. Failure and empty states clear their skeletons; chart modules expose a retry action. Reduced-motion users get static placeholders.

Using the same clean Edge/Lighthouse setup and simulated mobile throttling as the 1.8.1 follow-up (both with a five-second post-load wait), phone-terminal performance rose from 46 to 67. Simulated LCP fell from 9.17 s to 4.38 s and total blocking time from 2,075 ms to 588 ms. CLS stayed low at 0.0013. Repeated local optimized runs ranged from 65 to 69; these are observations, not a production guarantee. The final screenshot contains the real Market overview, with lower charts deliberately deferred, rather than an initial loading screen. Accessibility, best practices and SEO scored 100.

The wider check scored Home 95 desktop / 87 mobile and Terminal 95 desktop. Home differences from the previous single-run audit are within local-run variation and are not attributed to the skeleton styling. Process-family CPU time, peak memory and interaction-stage Lighthouse scores were not measured; fewer initial canvases do not prove a reduction in every later interaction cost.

Verification includes pending-provider navigation, first-paint skeletons on all six additional routes, local forms independent of Yahoo, 218 final ranking rows, natural phone scrolling, station navigation, six complete hero cards, theme changes while sections wait, desktop resizing during an unfinished phone build, navigation after cancellation, reduced-motion styling, unavailable data and failed/retried chart modules. Unit tests cover the loading-state boundaries. Mobile rendering and full-history delivery remain opportunities for further optimization; this release does not claim a green mobile performance score.

## Summary-first board and responsive renderer (2.0.0)

The default renderer now uses viewport-derived CSS grid and SVG geometry. Classic remains selectable and its renderer is no longer preloaded for Responsive. Unused legacy canvas effects are hidden before first paint. Draw requests coalesce into animation frames; dense flow paths sample real closes for display without reducing backend scan coverage. Charts and hero minis outside the viewport wait for visibility. Theme changes retain existing SVG paths. Popup hover has a short intent delay to avoid requesting a history for every stock crossed by the pointer.

Server workers calculate every available eligible stock. Home consumes analyzed summaries and a small set of actual pick candles; Terminal fetches flow separately. Popup/detail/liquidity fetch original one-minute history on intent with a bounded token/symbol cache. On the documented 218-stock cached session, gzip sizes were about 190 KB for board JSON and 253 KB for flow, versus 1.38 MB for the full JSON market response. The legacy lossless compact route remains available. These sizes describe this snapshot, not guaranteed future payloads.

Final local Lighthouse runs used clean Edge, the original simulated throttling, a five-second post-load wait and actual cached Yahoo data. These are single-run observations:

| Page | Performance | LCP | Total blocking time | CLS |
| --- | --- | --- | --- | --- |
| Home desktop | 99 | 0.87 s | 0 ms | 0.0051 |
| Terminal desktop | 97 | 1.27 s | 40 ms | 0.0047 |
| Home mobile | 78 | 3.93 s | 314 ms | 0.0424 |
| Terminal mobile | 64 | 5.72 s | 475 ms | 0.0088 |

Accessibility, best practices and SEO were 100 in all four runs. Mobile performance is not green and is not an improvement over every previous release/run: the earlier deferred Classic phone view measured 67, while it displayed different initial chart content. Remaining costs include initial application work, responsive chart construction and dense SVG painting. No production latency, live-market throughput or real-device frame-rate guarantee is implied.

Browser verification covers the 218-stock chart, six desktop connections, theme node identity, 390/412/1350/1920 widths without horizontal overflow, Classic/Responsive switching, compact status details, token save/remove, recorded capture review and matched-window unavailability. A browser-only derivatives fixture verified PCR/profile/option overlays without being stored as market data. Original one-minute histories and score calculations remain intact.

## Navigation and desktop fit (2.0.1)

Classic is now the default; explicitly saved Modern preferences persist. Modern retains completed flow data across route changes instead of letting a duplicate summary erase it. The desktop grid uses compact card rows and shorter footer labels, with a denser layout for shorter viewports. Browser checks covered returning from Home/Order Blocks/Settings without refresh, 218 paths, no text collisions, and no chart-container scrolling at desktop widths 1100/1350/1817 with 900px height and at 1350px width with 800/850/1000px heights. Narrow phone layouts remain stacked for readability. These checks do not replace the measured 2.0.0 Lighthouse results above.

## Mobile workspace follow-up (2.0.2)

Modern phone layouts now expose one Market/Rankings/Setups panel at a time. Its Market graph fits the remaining viewport at 320×640, 360×740, 390×844 and 412×915 without horizontal or outer vertical overflow. Longer setup lists scroll within their panel. A full navigation disclosure replaces clipped page links, controls have larger touch areas, and Options uses a bottom sheet. Classic station navigation, all eight page widths, stock drilldown, timeframe preservation and themes were checked in a touch-enabled browser profile; desktop fit/navigation checks still pass.

A fresh audit of the default Classic phone terminal measured performance 63, LCP 4.98 s, TBT 648 ms and CLS 0.0183; accessibility, best practices and SEO were 100. This is a single local simulated run and a different initial renderer from the 2.0.0 Modern measurements. The work improves phone layout and interaction, but does not establish a green mobile performance score or real-device smoothness.

## Data refresh continuity (2.0.5)

Classic prepares the next model, flow layers and cards cooperatively while the current frame keeps animating, then swaps the completed frame. A newer refresh cancels obsolete preparation. Particle progress and the animation canvas survive data updates. This also removes the redundant final redraw of every prepared tile.

Modern patches existing stock paths, cards and connection elements instead of replacing their animated DOM nodes. Repeated requests to paint are combined within a browser frame. Home preserves existing content nodes, and detail charts update the last candle/appended candles without resetting the entire series. Historical corrections still trigger a full series reset, preserving the selected timeframe and viewed range.

Board and per-stock content keys ignore transport timestamps. Identical data no longer triggers a terminal rebuild or repeats a detail-history request; genuine candle, baseline, window and derivatives changes still invalidate the affected data.

Controlled local Edge tests used a 1600×1000 viewport, 218 genuine cached stock records and a browser-only one-cent candle correction, with API polling blocked after loading to isolate the refresh. The installed 2.0.4 baseline showed a maximum animation-frame gap of about 483 ms in Classic and 117 ms in Modern. Follow-up runs measured roughly 133–167 ms in Classic and 33–83 ms in Modern; Modern recorded no JavaScript long tasks in those runs. Classic still has occasional paint/layout costs and is not guaranteed to maintain 60 fps. These are local observations, not live-market or real-device guarantees, and do not replace the Lighthouse results above.

Browser checks cover animation node identity, completed six-card refreshes, cancellation of rapid successive updates, resizing/themes during refresh, route return, mobile layout switching, and incremental 15-minute candles with the viewed range preserved. The automated suite contains 123 passing tests.
