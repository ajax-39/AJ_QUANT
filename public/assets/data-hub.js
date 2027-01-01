import { marketPollDelay } from "./refresh-policy.js";
import { readMarketResponse } from "./market-wire.js";

const CHANNEL_NAME = "orderbook-data";
const LEADER_KEY = "orderbook-datahub-leader";
const LEADER_TTL_MS = 10000;
const HEARTBEAT_MS = 4000;

/**
 * DataHub is the single client-side coordinator for market status and board data.
 * It manages revision-gated fetching and uses BroadcastChannel + leader election
 * so only one browser tab polls the server while all open tabs stay in sync.
 */
class DataHub extends EventTarget {
  constructor() {
    super();
    this.tabId =
      globalThis.crypto?.randomUUID?.() ||
      Math.random().toString(36).slice(2) + Date.now().toString(36);
    this.status = null;
    this.board = null;
    this.engineBoards = new Map();
    this.homeSummary = null;
    this.homeSummaryRevision = -1;
    this.eventSource = null;
    this.revision = -1;
    this.lastRead = 0;
    this.window = "day";
    this.active = false;
    this.generation = 0;
    this.pollGeneration = null;
    this.timer = null;
    this.isLeader = false;
    this.heartbeatTimer = null;
    this.watchdogTimer = null;

    this.channel =
      typeof BroadcastChannel !== "undefined"
        ? new BroadcastChannel(CHANNEL_NAME)
        : null;
    if (this.channel) {
      this.channel.onmessage = (event) => this._handleMessage(event.data);
    }
    if (typeof window !== "undefined") {
      window.addEventListener("beforeunload", () => this._releaseLeadership());
    }
  }

  _readLeader() {
    try {
      const raw = localStorage.getItem(LEADER_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  _writeLeader() {
    try {
      localStorage.setItem(
        LEADER_KEY,
        JSON.stringify({ tabId: this.tabId, ts: Date.now() }),
      );
    } catch {
      // Ignore storage quota / privacy mode errors
    }
  }

  _clearLeader() {
    try {
      const current = this._readLeader();
      if (current?.tabId === this.tabId) {
        localStorage.removeItem(LEADER_KEY);
      }
    } catch {
      // Ignore
    }
  }

  _electLeader() {
    const current = this._readLeader();
    const expired = !current || Date.now() - Number(current.ts || 0) > LEADER_TTL_MS;
    if (current?.tabId === this.tabId || expired) {
      this._becomeLeader();
      return true;
    }
    this.isLeader = false;
    this._startWatchdog();
    return false;
  }

  _becomeLeader() {
    this.isLeader = true;
    this._writeLeader();
    if (this.watchdogTimer) {
      clearInterval(this.watchdogTimer);
      this.watchdogTimer = null;
    }
    if (!this.heartbeatTimer) {
      this.heartbeatTimer = setInterval(() => {
        if (this.active && this.isLeader) {
          this._writeLeader();
        }
      }, HEARTBEAT_MS);
    }
  }

  _startWatchdog() {
    if (this.watchdogTimer) return;
    this.watchdogTimer = setInterval(() => {
      if (!this.active || this.isLeader) return;
      const current = this._readLeader();
      const expired =
        !current || Date.now() - Number(current.ts || 0) > LEADER_TTL_MS;
      if (expired) {
        this._becomeLeader();
        this.pollNow();
      }
    }, HEARTBEAT_MS);
  }

  _releaseLeadership() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.watchdogTimer) {
      clearInterval(this.watchdogTimer);
      this.watchdogTimer = null;
    }
    if (this.isLeader) {
      this.isLeader = false;
      this._clearLeader();
      this._broadcast({ type: "leader-stepdown", tabId: this.tabId });
    }
  }

  _broadcast(payload) {
    try {
      this.channel?.postMessage(payload);
    } catch {
      // Ignore closed channel
    }
  }

  _handleMessage(msg) {
    if (!msg || msg.tabId === this.tabId || !this.active) return;

    if (msg.type === "request-state" && this.isLeader) {
      if (this.status) {
        this._broadcast({
          type: "status",
          status: this.status,
          tabId: this.tabId,
        });
      }
      if (this.board) {
        this._broadcast({
          type: "board",
          data: this.board,
          window: this.window,
          tabId: this.tabId,
        });
      }
      return;
    }

    if (msg.type === "leader-stepdown") {
      if (this._electLeader()) {
        this.pollNow();
      }
      return;
    }

    if (msg.type === "status" && !this.isLeader) {
      this.status = msg.status;
      this.dispatchEvent(
        new CustomEvent("status", {
          detail: { status: this.status, generation: this.generation },
        }),
      );
      if (
        this.status?.revision !== this.revision &&
        this.board?.window &&
        this.board.window !== this.window
      ) {
        this.fetchBoard(this.generation).catch(() => {});
      }
      return;
    }

    if (msg.type === "engine-board" && !this.isLeader) {
      if (msg.key && msg.data) {
        this.engineBoards.set(msg.key, { revision: msg.data.revision, data: msg.data });
        this.dispatchEvent(
          new CustomEvent("engine-board", {
            detail: { engine: msg.engine, sort: msg.sort, data: msg.data },
          }),
        );
      }
      return;
    }

    if (msg.type === "live-tick" && !this.isLeader) {
      if (msg.payload) {
        window.dispatchEvent(new CustomEvent("orderbook-live-tick", { detail: msg.payload }));
      }
      return;
    }

    if (msg.type === "board" && !this.isLeader) {
      if (msg.window && msg.window !== this.window) return;
      this.board = msg.data;
      this.revision = msg.data.revision;
      this.lastRead = Date.now();
      this.dispatchEvent(
        new CustomEvent("board", {
          detail: { data: this.board, generation: this.generation },
        }),
      );
    }
  }

  setWindow(windowName) {
    this.window = windowName || "day";
  }

  stop() {
    clearTimeout(this.timer);
    this.timer = null;
    this._disconnectStream();
    this.active = false;
    this.generation++;
    this.pollGeneration = null;
  }

  _connectStream() {
    if (this.eventSource || typeof EventSource === "undefined") return;
    if (!this.isLeader && this.channel) return;
    try {
      const es = new EventSource("/api/market/stream");
      es.addEventListener("revision", (event) => {
        if (!this.active) return;
        try {
          const payload = JSON.parse(event.data);
          if (
            payload &&
            payload.revision != null &&
            payload.revision !== this.revision
          ) {
            this.homeSummaryRevision = -1;
            this.pollNow();
          }
        } catch {}
      });
      es.addEventListener("tick", (event) => {
        if (!this.active) return;
        try {
          const payload = JSON.parse(event.data);
          if (payload?.updates?.length) {
            window.dispatchEvent(new CustomEvent("orderbook-live-tick", { detail: payload }));
            this.channel?.postMessage({ type: "live-tick", payload });
          }
        } catch {}
      });
      es.onerror = () => {
        // Browser auto-reconnects EventSource; polling fallback stays active
      };
      this.eventSource = es;
    } catch {}
  }

  _disconnectStream() {
    if (this.eventSource) {
      try {
        this.eventSource.close();
      } catch {}
      this.eventSource = null;
    }
  }

  async start({ window: windowName = "day", pollImmediately = true } = {}) {
    this.stop();
    this.window = windowName;
    this.active = true;
    const generation = this.generation;
    const leader = this._electLeader();
    if (!leader) {
      this._broadcast({
        type: "request-state",
        window: this.window,
        tabId: this.tabId,
      });
    }
    if (pollImmediately && (leader || !this.channel)) {
      await this.poll(generation);
    }
    this._connectStream();
    return generation;
  }

  syncBoard(data, { window: windowName = this.window } = {}) {
    if (!data) return;
    this.board = { ...data, window: windowName };
    this.revision = data.revision;
    if (data.status) this.status = data.status;
    this.lastRead = Date.now();
    if (this.isLeader) {
      this._broadcast({
        type: "board",
        data: this.board,
        window: windowName,
        tabId: this.tabId,
      });
    }
  }

  async refresh({ administrator = false } = {}) {
    const response = await fetch(
      "/api/market/refresh",
      administrator ? { method: "POST" } : {},
    );
    if (!response.ok) throw Error("Refresh unavailable");
    this.status = await response.json();
    if (this.isLeader) {
      this._broadcast({
        type: "status",
        status: this.status,
        tabId: this.tabId,
      });
    }
    clearTimeout(this.timer);
    await this.pollNow({ forceLeader: true });
    return this.status;
  }

  async pollNow({ forceLeader = false } = {}) {
    if (!this.active) return;
    if (forceLeader && !this.isLeader) {
      this._becomeLeader();
    }
    clearTimeout(this.timer);
    await this.poll(this.generation);
  }

  async getHomeSummary({ force = false } = {}) {
    if (
      !force &&
      this.homeSummary &&
      this.revision !== -1 &&
      this.homeSummaryRevision === this.revision
    ) {
      return this.homeSummary;
    }
    const response = await fetch(
      `/api/engines/home-summary?window=${encodeURIComponent(this.window || "day")}`,
    );
    if (!response.ok) {
      throw new Error("Could not load home engine summary.");
    }
    const data = await response.json();
    this.homeSummary = data;
    this.homeSummaryRevision = data.revision ?? this.revision;
    if (this.isLeader) {
      this._broadcast({
        type: "home-summary",
        data,
        tabId: this.tabId,
      });
    }
    this.dispatchEvent(new CustomEvent("home-summary", { detail: data }));
    return data;
  }

  async getEngineBoard(engineId, { sort = "SETUP_SCORE", filter = "ALL", force = false } = {}) {
    const usesFilter = engineId === "blockradar" || engineId === "market-lab";
    const variant = usesFilter ? filter : sort;
    const key = `${engineId}|${variant}`;
    const cached = this.engineBoards.get(key);
    if (!force && cached && this.revision !== -1 && cached.revision === this.revision) {
      return cached.data;
    }
    const params = new URLSearchParams(
      usesFilter ? { filter } : { sort },
    );
    const response = await fetch(`/api/engines/${encodeURIComponent(engineId)}/board?${params}`);
    if (!response.ok) {
      throw new Error(`Could not load ${engineId} board.`);
    }
    const data = await response.json();
    this.engineBoards.set(key, { revision: data.revision ?? this.revision, data });
    if (this.isLeader) {
      this._broadcast({
        type: "engine-board",
        key,
        engine: engineId,
        sort,
        filter,
        data,
        tabId: this.tabId,
      });
    }
    this.dispatchEvent(
      new CustomEvent("engine-board", {
        detail: { engine: engineId, sort, filter, data },
      }),
    );
    return data;
  }

  async fetchBoard(generation = this.generation) {
    const response = await fetch("/api/market/board?window=" + this.window);
    if (!response.ok) {
      throw new Error("Could not load market candles from the local service.");
    }
    const data = await readMarketResponse(response);
    if (!this.active || generation !== this.generation) return null;
    this.board = { ...data, window: this.window };
    this.revision = data.revision;
    this.lastRead = Date.now();
    if (this.isLeader) {
      this._broadcast({
        type: "board",
        data: this.board,
        window: this.window,
        tabId: this.tabId,
      });
    }
    this.dispatchEvent(
      new CustomEvent("board", {
        detail: { data: this.board, generation },
      }),
    );
    return this.board;
  }

  async poll(generation = this.generation) {
    if (
      !this.active ||
      generation !== this.generation ||
      this.pollGeneration === generation
    ) {
      return;
    }
    if (!this.isLeader && this.channel) return;

    this.pollGeneration = generation;
    try {
      let response;
      try {
        response = await fetch("/api/market/status");
      } catch {
        throw new Error(
          "The local data service is not responding. Start Orderblock with start.cmd.",
        );
      }
      if (response.status === 401) {
        throw new Error(
          "Authentication required. Please sign in to load market data.",
        );
      }
      if (!response.ok) {
        throw new Error(
          `The local data service returned an error (${response.status}).`,
        );
      }
      const status = await response.json();
      if (!this.active || generation !== this.generation) return;
      this.status = status;
      this._broadcast({
        type: "status",
        status,
        tabId: this.tabId,
      });
      this.dispatchEvent(
        new CustomEvent("status", {
          detail: { status, generation },
        }),
      );

      if (
        status.revision !== this.revision &&
        (!this.board?.stocks?.length ||
          !status.refreshing ||
          Date.now() - this.lastRead > 1800)
      ) {
        await this.fetchBoard(generation);
      }
    } catch (error) {
      if (!this.active || generation !== this.generation) return;
      this.dispatchEvent(
        new CustomEvent("error", {
          detail: { error, generation },
        }),
      );
    } finally {
      if (this.pollGeneration === generation) this.pollGeneration = null;
    }

    if (this.active && generation === this.generation && this.isLeader) {
      this.timer = setTimeout(
        () => this.poll(generation),
        marketPollDelay(
          this.status,
          this.status?.serverTime ?? Date.now(),
          typeof document !== "undefined" ? document.hidden : false,
        ),
      );
    }
  }
}

export const dataHub = new DataHub();
