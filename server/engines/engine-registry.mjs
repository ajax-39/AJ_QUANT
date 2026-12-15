/**
 * EngineRegistry coordinates multiple independent ranking engines
 * fed by a single MarketHub stream without duplicating API calls.
 */
export class EngineRegistry {
  constructor() {
    this.engines = new Map();
  }

  register(engine) {
    if (!engine || !engine.id) {
      throw new Error("Engine must provide a unique id");
    }
    this.engines.set(engine.id, engine);
    return this;
  }

  get(id) {
    return this.engines.get(id) || null;
  }

  list() {
    return [...this.engines.values()].map((engine) => ({
      id: engine.id,
      name: engine.name || engine.id,
      description: engine.description || "",
      sortModes: engine.sortModes || [],
      defaultSort: engine.defaultSort || null,
    }));
  }

  bindHub(hub) {
    if (!hub) return this;
    hub.on("live_ticks", (updates) => {
      for (const engine of this.engines.values()) {
        engine.onLiveTicks?.(updates);
      }
    });
    hub.on("snapshot", (snapshot) => {
      for (const engine of this.engines.values()) {
        engine.onSnapshot?.(snapshot);
      }
    });
    return this;
  }

  async board(id, options = {}, snapshot = null) {
    const engine = this.get(id);
    if (!engine) {
      throw Object.assign(new Error(`Unknown engine: ${id}`), { status: 404 });
    }
    return engine.board(options, snapshot);
  }
}
