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
    stopped = false,
    dailyFetchDone = false,
    lastFetchDate = "";

  // Check if we need to do daily 9 AM fetch
  function checkDailyFetch() {
    const nowDate = new Date(now());
    const istDate = new Date(
      nowDate.toLocaleString("en-US", { timeZone: "Asia/Kolkata" }),
    );
    const dateStr = istDate.toISOString().split("T")[0]; // YYYY-MM-DD
    const hour = istDate.getHours();

    // Reset daily fetch flag on new day
    if (dateStr !== lastFetchDate) {
      dailyFetchDone = false;
      lastFetchDate = dateStr;
    }

    // If it's 9 AM or later and we haven't fetched today, trigger fetch
    if (hour >= 9 && !dailyFetchDone) {
      console.log(
        `Daily data fetch scheduled for ${dateStr} at ${istDate.toLocaleTimeString("en-US", { hour12: true })}`,
      );
      dailyFetchDone = true;
      return true;
    }

    return false;
  }

  async function tick() {
    try {
      await market.ready;
      if (stopped) return;

      // Check if daily fetch is needed (only for production markets with refresh method)
      const shouldFetch = market.status?.()?.fetchPolicy?.shouldFetch !== false;
      const needsDailyFetch =
        typeof market.refresh === "function" && shouldFetch && checkDailyFetch();
      if (needsDailyFetch) {
        console.log("Triggering daily 9 AM data fetch...");
        await market.refresh();
      } else {
        if (!shouldFetch) dailyFetchDone = true;
        await market.ensureFresh();
      }
    } catch (error) {
      onError(error);
    } finally {
      if (!stopped) {
        const next = market.status().fetchPolicy.nextCheckAt;
        timer = setTimer(
          tick,
          Math.max(1000, Math.min(2147483647, next - now())),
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
