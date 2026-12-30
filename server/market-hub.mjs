import { EventEmitter } from "node:events";

/**
 * MarketHub is the single server-side coordinator for market data flow.
 * It owns the active live-feed callback, routes incoming ticks and snapshots
 * to subscribers via events, and provides a unified interface for HTTP routes,
 * ranking boards, recorders, and future engines.
 */
export class MarketHub extends EventEmitter {
  constructor({ market, benchmark = null, liveFeed = null } = {}) {
    super();
    this.market = market;
    this.benchmark = benchmark;
    this.liveFeed = liveFeed || market?.liveFeed || null;
    this._lastRevision = -1;
    this._bound = false;
    this._snapshotHandlers = [];
  }

  /**
   * Register an async handler to run when MarketService persists a snapshot.
   */
  onSnapshotPersist(handler) {
    if (typeof handler === "function") {
      this._snapshotHandlers.push(handler);
    }
    return this;
  }

  /**
   * Attach or update the benchmark service used for live index updates.
   */
  setBenchmark(benchmark) {
    this.benchmark = benchmark;
    return this;
  }

  /**
   * Bind liveFeed and market snapshot hooks once so downstream consumers
   * subscribe to MarketHub events instead of wiring ad-hoc callbacks.
   */
  bind() {
    if (this._bound) return this;
    this._bound = true;

    if (this.liveFeed) {
      this.liveFeed.onUpdates = (updates) => this.handleLiveUpdates(updates);
    }

    if (this.market && typeof this.market === "object") {
      const prevOnSnapshot = this.market.onSnapshot;
      if (typeof prevOnSnapshot === "function") {
        this._snapshotHandlers.unshift(prevOnSnapshot);
      }
      this.market.onSnapshot = async (snapshot) => {
        for (const handler of this._snapshotHandlers) {
          await handler(snapshot);
        }
        this.emit("snapshot_persisted", snapshot);
        this._emitSnapshotIfChanged(snapshot);
      };
    }

    return this;
  }

  /**
   * Apply incoming live feed updates to market + benchmark and notify listeners.
   */
  handleLiveUpdates(updates) {
    if (!updates?.length) return;
    this.market?.applyLiveUpdates?.(updates);
    if (this.benchmark) {
      for (const u of updates) {
        if (u.isIndex && u.symbol === "NIFTY") {
          this.benchmark.applyLiveBar(u.bar);
        }
      }
    }
    this.emit("live_ticks", updates);
    this._emitSnapshotIfChanged();
  }

  _emitSnapshotIfChanged(snapshot = null) {
    if (!this.market?.snapshot) return;
    const snap = snapshot || this.market.snapshot();
    if (snap && snap.revision !== this._lastRevision) {
      this._lastRevision = snap.revision;
      this.emit("snapshot", snap);
    }
  }

  getSnapshot() {
    return this.market.snapshot();
  }

  getOverview() {
    return this.market.overview();
  }

  getStatus() {
    return this.market.status();
  }

  getLiveFeedStatus() {
    return this.liveFeed ? this.liveFeed.status() : null;
  }

  async startLiveFeed() {
    if (!this.liveFeed || !this.market?.universe) return;
    await this.liveFeed.start(this.market.universe.map((d) => d[0]));
  }

  stopLiveFeed() {
    this.liveFeed?.stop?.();
  }

  async requestRefresh({ force = false } = {}) {
    if (force) {
      const st = this.market.status?.();
      if (
        this.market.providerId === "upstox" &&
        st?.liveFeed?.connected &&
        st?.marketHours &&
        st?.available > 0 &&
        st?.sessionDate &&
        st.sessionDate === st.fetchPolicy?.targetDate
      ) {
        const now = this.market.now?.() || Date.now();
        const expectedMin = Math.floor(now / 60000) * 60000;
        const gapSet = new Set(st.candleGaps?.symbols || []);
        const missingOrStale = new Set();
        for (const [symbol] of this.market.universe || []) {
          const cached = this.market.stocks?.get(symbol);
          const lastTime = cached?.bars?.at(-1)?.time || 0;
          if (
            !cached ||
            cached.sessionDate !== st.sessionDate ||
            cached.liveSeeded ||
            gapSet.has(symbol) ||
            (lastTime > 0 && expectedMin - lastTime >= 120000)
          ) {
            missingOrStale.add(symbol);
          }
        }
        if (missingOrStale.size > 0 && missingOrStale.size < (this.market.universe?.length || 0)) {
          return this.market.refresh({ symbols: missingOrStale });
        }
      }
      return this.market.refresh();
    }
    return this.market.ensureFresh();
  }

  /**
   * Switch the active market data provider and re-bind live feed if provided.
   */
  async switchProvider(
    provider,
    {
      liveFeed = null,
      benchmarkProvider = null,
      refresh = false,
      ensureFresh = false,
    } = {},
  ) {
    this.liveFeed = liveFeed;
    if (liveFeed) {
      liveFeed.onUpdates = (updates) => this.handleLiveUpdates(updates);
    }
    await this.market.setProvider(provider, { liveFeed });
    this.benchmark?.setProvider?.(benchmarkProvider);
    if (refresh) this.market.refresh().catch(() => {});
    if (ensureFresh) this.market.ensureFresh().catch(() => {});
    if (liveFeed) {
      this.startLiveFeed().catch(() => {});
    }
    this.emit("provider_changed", {
      providerId: this.market.providerId,
      status: this.market.status(),
    });
    return this.market.status();
  }
}
