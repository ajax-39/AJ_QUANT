# Market time and fetching

Orderblock uses **Asia/Kolkata (IST)** for market sessions, trading dates, journal defaults, greetings, calendars and displayed account timestamps. The server and browser may run in any timezone. UTC epoch milliseconds remain the storage/transport format; converting stored timestamps into shifted “IST epochs” would corrupt their identity. The chart adapter alone projects time for a UTC-labelled chart axis, and its labels remain IST.

`exchange-calendar.js` owns IST dates, session instants, the last trading session and the next opening. Calendar-only month calculations use UTC getters/constructors, independent of host DST. Candle imports require Unix timestamps or ISO timestamps with an explicit `Z`/offset; ambiguous local date strings are rejected. Signup reporting uses the explicit +330-minute IST offset in SQLite.

## Shared provider work

One backend scheduler fetches Yahoo candles for the eligible F&O universe. Requests are paced across two workers. Every signed-in user reads this shared cache; opening another tab does not create a separate scan. The scheduler keeps recording during market hours even if no users are connected, so a later visitor can review the session.

| Situation | Provider behavior |
| --- | --- |
| Regular trading session | Target one shared sweep per minute, beginning 3 seconds after the IST opening. Later sweeps target the minute boundary plus 3 seconds. |
| Special exchange session | Uses its configured IST opening and closing times. |
| Market closes | A closing catch-up becomes eligible 90 seconds after the configured close. A sweep that began before the close cannot substitute for this catch-up merely because one stock finished later. |
| Closing cache complete | No automatic provider requests until the next exchange opening. Weekends and configured holidays use the last cached session. |
| Missing, stale or failed data outside market hours | At most three automatic attempts for that target session, 15 minutes apart. Retry only stocks requiring recovery; retain successful stocks. |
| Server restarts | Reload candles and the off-hours retry budget from the persistent market cache. |
| Yahoo rate limit | Respect the existing cooldown as well as the off-hours retry spacing. |
| Explicit administrator refresh | A deliberate authenticated, CSRF-protected POST may refresh outside the automatic policy, subject to the shared in-flight/minute/cooldown guards. |

Daily history is cached for 12 hours instead of fetched on each sweep. Yahoo responses also supply recent historical sessions; these remain separate from observed recorded rankings. Each stock request currently retrieves five days of one-minute candles. This supports previous-session review but still consumes provider bandwidth; the new scheduling policy does not turn Yahoo into a guaranteed exchange-live feed.

The scheduler uses a single timed wake-up for the next relevant event. It does not run a permanent three-second polling loop overnight. A minute is a scheduling target: a paced full-universe sweep can take longer, and provider delivery may lag. Coverage, actual candle timestamps and errors remain visible.

## Browser polling

Browsers read lightweight cached status approximately every 5 seconds during market hours, 2.5 seconds while a sweep is progressing, and 60 seconds while closed or hidden. Near a scheduled event the delay can shorten. Returning to a visible tab requests fresh status immediately. Polling is coalesced per data generation and does not itself initiate recurring provider scans.

`GET /api/yahoo/refresh` asks the backend to apply its shared policy. `POST /api/yahoo/refresh` is the explicit administrator operation. The status response includes `serverTime`, `timeZone` and `fetchPolicy` with its reason, target date and next check time. Browser timezone and browser clock differences do not decide backend market hours.

## Calendar and clock limits

The bundled verified holiday/special-session calendar currently covers 2026. Other years remain explicitly labelled unverified and require maintained exchange-calendar updates. Host-region independence does not replace maintaining that calendar. The host clock must also remain synchronized; changing its display timezone cannot repair clock drift.

## Verification

Tests compare session open/close, midnight, holiday and special-session behavior under UTC, Europe/Berlin, America/Los_Angeles, Asia/Tokyo and Asia/Kolkata. Real browser checks compare journal defaults, calendar months, greetings and administrator timestamps across Frankfurt, Los Angeles and Kolkata. A deterministic service test sends twelve concurrent callers: only one shared initial sweep runs, later off-hours attempts request only the missing stock, and the retry budget survives restart. No wall-clock latency or CPU benchmark is claimed by these request-count checks.
