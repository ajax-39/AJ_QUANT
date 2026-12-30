import { nextPreopenRefresh } from "../public/assets/exchange-calendar.js";

// A single server timer owns provider refreshes, independently of connected users.
export function startMarketScheduler(
  market,
  {
    now = Date.now,
    setTimer = setTimeout,
    clearTimer = clearTimeout,
    onError = () => {},
  } = {},
) {
  let timer = null,
    stopped = false;

  async function tick() {
    try {
      await market.ready;
      if (stopped) return;
      if (typeof market.rolloverIfDue === "function") {
        await market.rolloverIfDue();
      }
      await market.ensureFresh();
    } catch (error) {
      onError(error);
    } finally {
      if (!stopped) {
        const current = now();
        const status = market.status();
        const nextFetch = status.fetchPolicy.nextCheckAt;
        const marketCap = status.marketHours ? current + 15000 : nextFetch;
        const next =
          typeof market.rolloverIfDue === "function"
            ? Math.min(nextFetch, marketCap, nextPreopenRefresh(current))
            : Math.min(nextFetch, marketCap);
        timer = setTimer(
          tick,
          Math.max(1000, Math.min(2147483647, next - current)),
        );
        timer.unref?.();
      }
    }
  }

  tick();
  return () => {
    stopped = true;
    if (timer !== null) clearTimer(timer);
  };
}
