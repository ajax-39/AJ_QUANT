import {
  marketSession,
  latestTradingSession,
  nextTradingOpen,
  MARKET_TIME_ZONE,
} from "../public/assets/exchange-calendar.js";
import { refreshOnConnect } from "../public/assets/refresh-policy.js";
export const CLOSE_SETTLE_MS = 90000,
  OFF_HOURS_RETRY_MS = 15 * 60000,
  OFF_HOURS_MAX_ATTEMPTS = 3;
export function marketFetchPlan(status, now, state = {}) {
  const session = marketSession(now),
    target = latestTradingSession(now),
    open = nextTradingOpen(now) + 3000,
    earliest = Math.max(status.nextRefreshAt || 0, status.cooldownUntil || 0),
    common = {
      timeZone: MARKET_TIME_ZONE,
      targetDate: target.date,
      closeReadyAt: target.closeAt + CLOSE_SETTLE_MS,
      offHoursRetryLimit: OFF_HOURS_MAX_ATTEMPTS,
    };
  if (status.refreshing)
    return {
      ...common,
      mode: "running",
      shouldFetch: false,
      nextCheckAt: now + 5000,
      reason: "One shared provider sweep is already running.",
    };
  if (session.marketHours) {
    // When the WebSocket live feed is connected and today's session is already backfilled,
    // REST scans are redundant — the feed streams every 1-min candle in real time.
    // Sleep until close+settle so we do one final REST fetch for confirmed closing data.
    const openRetryCount =
      state.openRetryDate === target.date ? state.openRetryAttempts || 0 : 0;
    const needsOpenBackfill =
      (status.missingOpen ?? 0) > 0 &&
      openRetryCount < 3 &&
      now >= (state.openRetryAt ? state.openRetryAt + 120000 : 0);
    const hasCandleGaps = Boolean(status.candleGaps?.hasGaps);
    const gapRetryCount =
      state.gapRetryDate === target.date ? state.gapRetryAttempts || 0 : 0;
    const needsGapBackfill =
      hasCandleGaps &&
      gapRetryCount < 5 &&
      now >= (state.gapRetryAt ? state.gapRetryAt + 120000 : 0);
    const liveAndBackfilled =
      status.liveFeed?.connected &&
      status.available > 0 &&
      status.coverage?.complete &&
      !status.liveSeeded &&
      !needsOpenBackfill &&
      !needsGapBackfill &&
      status.sessionDate === target.date &&
      (status.latestFetchedAt ?? 0) >= target.openAt;
    if (liveAndBackfilled)
      return {
        ...common,
        mode: "live-feed",
        shouldFetch: false,
        nextCheckAt: target.closeAt + CLOSE_SETTLE_MS,
        reason:
          "WebSocket live feed is streaming candles; REST scan resumes at market close for confirmed closing data.",
      };
    const due = Math.max(earliest, target.openAt + 3000);
    return {
      ...common,
      mode: "market",
      shouldFetch: now >= due,
      nextCheckAt: due,
      reason: "Shared minute snapshots during the IST exchange session.",
    };
  }
  const hasCandleGaps = Boolean(status.candleGaps?.hasGaps);
  const complete =
    status.sessionDate === target.date &&
    status.available > 0 &&
    status.coverage?.complete &&
    !hasCandleGaps &&
    !status.failed;
  const closingFresh =
    complete &&
    (status.oldestFetchedAt ?? status.latestFetchedAt ?? 0) >=
      common.closeReadyAt;
  if (closingFresh && !refreshOnConnect(status, now))
    return {
      ...common,
      mode: "idle",
      shouldFetch: false,
      nextCheckAt: open,
      reason:
        "The closing session is cached; provider requests sleep until the next IST open.",
    };
  const matching = state.date === target.date,
    attempts = matching ? state.attempts || 0 : 0;
  if (attempts >= OFF_HOURS_MAX_ATTEMPTS)
    return {
      ...common,
      mode: "recovery-paused",
      shouldFetch: false,
      nextCheckAt: open,
      attempts,
      reason:
        "Off-hours retry limit reached; use an explicit administrator refresh or wait for the next market session.",
    };
  const due = Math.max(
    earliest,
    common.closeReadyAt,
    matching && state.lastAttemptAt
      ? state.lastAttemptAt + OFF_HOURS_RETRY_MS
      : 0,
  );
  return {
    ...common,
    mode: "closing",
    shouldFetch: now >= due,
    nextCheckAt: Math.min(open, due),
    attempts,
    reason:
      "Closing catch-up or missing-cache recovery; at most three attempts, fifteen minutes apart.",
  };
}
