import { ENGINES, formatIstAmPm } from "./snapshot-recorder.mjs";

const ENGINE_NAMES = {
  orderblock: "OrderBlock",
  tredye: "Tredye",
  blockradar: "BlockRadar",
  "market-lab": "Market Lab",
};

/**
 * Tracks per-session 1-minute first appearances for:
 *  1) 4/4 Confluence Leaders (Top 10 in all 4 engines simultaneously)
 *  2) First-Entry Top-10 Log (first time any engine puts (symbol, side) into Top 10)
 * Seeds from recorded 1-minute snapshots on disk if available for that sessionDate.
 */
export class HomeConfluenceTracker {
  constructor({ snapshotRecorder = null } = {}) {
    this.snapshotRecorder = snapshotRecorder;
    this.sessionDate = null;
    this.seededDate = null;
    this.conf4 = { bullish: new Map(), bearish: new Map() };
    this.firstTop10 = { bullish: new Map(), bearish: new Map() };
  }

  _resetIfNewDate(date) {
    if (!date || this.sessionDate === date) return;
    this.sessionDate = date;
    this.seededDate = null;
    this.conf4 = { bullish: new Map(), bearish: new Map() };
    this.firstTop10 = { bullish: new Map(), bearish: new Map() };
  }

  _seedFromSnapshots(date) {
    if (!date || !this.snapshotRecorder || this.seededDate === date) return;
    this.seededDate = date;
    const dateData = this.snapshotRecorder.loadDate(date);
    const byTs = new Map(); // ts -> { ts, timeIst, engines: { [e]: stocks } }
    for (const engId of ENGINES) {
      for (const snap of dateData[engId] || []) {
        let slot = byTs.get(snap.ts);
        if (!slot) {
          slot = { ts: snap.ts, timeIst: snap.timeIst, engines: {} };
          byTs.set(snap.ts, slot);
        }
        slot.engines[engId] = snap.stocks || [];
      }
    }
    const slots = [...byTs.values()].sort((a, b) => a.ts - b.ts);
    for (const slot of slots) {
      const boardsMap = {};
      for (const engId of ENGINES) {
        const list = slot.engines[engId] || [];
        boardsMap[engId] = list.map((s) => ({
          symbol: s.symbol,
          direction: s.side === "BEAR" ? "bearish" : "bullish",
          rank: s.rank,
          change: s.changePct,
          price: s.price,
        }));
      }
      this.observe(date, boardsMap, slot.ts);
    }
  }

  observe(date, boardsByEngine, ts = Date.now()) {
    if (!date) {
      const hasRows = ENGINES.some((e) => (boardsByEngine?.[e]?.length || 0) > 0);
      if (!hasRows && this.sessionDate !== null) {
        this.sessionDate = null;
        this.seededDate = null;
        this.conf4 = { bullish: new Map(), bearish: new Map() };
        this.firstTop10 = { bullish: new Map(), bearish: new Map() };
      }
      return this.getSummary();
    }
    this._resetIfNewDate(date);
    this._seedFromSnapshots(date);

    const minuteTs = Math.floor(ts / 60000) * 60000;
    const timeIst = formatIstAmPm(minuteTs);

    // Index each engine's current rows by symbol|direction
    const allByEngSide = {}; // engId -> { bullish: Map<sym, row>, bearish: Map<sym, row> }
    const top10ByEngSide = {};
    for (const engId of ENGINES) {
      const rows = boardsByEngine[engId] || [];
      const bullMap = new Map();
      const bearMap = new Map();
      const bullTop10 = new Map();
      const bearTop10 = new Map();
      for (const r of rows) {
        if (!r?.symbol) continue;
        const dir = r.direction === "bearish" || r.side === "BEAR" ? "bearish" : "bullish";
        const target = dir === "bullish" ? bullMap : bearMap;
        target.set(r.symbol, r);
        if (r.rank > 0 && r.rank <= 10) {
          (dir === "bullish" ? bullTop10 : bearTop10).set(r.symbol, r);
        }
      }
      allByEngSide[engId] = { bullish: bullMap, bearish: bearMap };
      top10ByEngSide[engId] = { bullish: bullTop10, bearish: bearTop10 };
    }

    for (const side of ["bullish", "bearish"]) {
      // 1) 4/4 Confluence (must be in Top 10 of all 4 engines simultaneously)
      const obTop = top10ByEngSide.orderblock[side];
      for (const [sym, obRow] of obTop.entries()) {
        const ranks = {};
        let allFour = true;
        for (const engId of ENGINES) {
          const match = top10ByEngSide[engId][side].get(sym);
          if (!match) {
            allFour = false;
            break;
          }
          ranks[engId] = match.rank;
        }
        if (allFour) {
          const existing = this.conf4[side].get(sym);
          if (!existing) {
            this.conf4[side].set(sym, {
              symbol: sym,
              side,
              firstTs: minuteTs,
              firstTimeIst: timeIst,
              ranks,
              change: Number((obRow.change ?? 0).toFixed(2)),
              price: Number((obRow.price ?? 0).toFixed(2)),
            });
          } else {
            existing.ranks = ranks;
            existing.change = Number((obRow.change ?? existing.change).toFixed(2));
            existing.price = Number((obRow.price ?? existing.price).toFixed(2));
          }
        }
      }

      // Also refresh live price/change for existing 4/4 entries even if one engine later drops out
      for (const [sym, entry] of this.conf4[side].entries()) {
        const liveRow =
          allByEngSide.orderblock[side].get(sym) ||
          allByEngSide.tredye[side].get(sym) ||
          allByEngSide.blockradar[side].get(sym) ||
          allByEngSide["market-lab"][side].get(sym);
        if (liveRow) {
          entry.change = Number((liveRow.change ?? entry.change).toFixed(2));
          entry.price = Number((liveRow.price ?? entry.price).toFixed(2));
        }
      }

      // 2) First-Entry Top-10 Log (any engine)
      for (const engId of ENGINES) {
        for (const [sym, row] of top10ByEngSide[engId][side].entries()) {
          if (!this.firstTop10[side].has(sym)) {
            this.firstTop10[side].set(sym, {
              symbol: sym,
              side,
              firstTs: minuteTs,
              firstTimeIst: timeIst,
              spotterEngine: engId,
              spotterName: ENGINE_NAMES[engId] || engId,
              entryRank: row.rank,
              currentRank: row.rank,
              change: Number((row.change ?? 0).toFixed(2)),
              price: Number((row.price ?? 0).toFixed(2)),
            });
          }
        }
      }

      // Update currentRank & live change for every tracked First-Entry Top-10 stock
      for (const [sym, entry] of this.firstTop10[side].entries()) {
        const spotterRow = allByEngSide[entry.spotterEngine]?.[side].get(sym);
        const anyRow =
          spotterRow ||
          allByEngSide.orderblock[side].get(sym) ||
          allByEngSide.tredye[side].get(sym) ||
          allByEngSide.blockradar[side].get(sym) ||
          allByEngSide["market-lab"][side].get(sym);
        if (spotterRow) {
          entry.currentRank = spotterRow.rank > 0 ? spotterRow.rank : null;
        }
        if (anyRow) {
          entry.change = Number((anyRow.change ?? entry.change).toFixed(2));
          entry.price = Number((anyRow.price ?? entry.price).toFixed(2));
        }
      }
    }

    return this.getSummary();
  }

  getSummary() {
    const sortDesc = (map) =>
      [...map.values()].sort((a, b) => b.firstTs - a.firstTs || a.symbol.localeCompare(b.symbol));
    return {
      confluence4: {
        bullish: sortDesc(this.conf4.bullish),
        bearish: sortDesc(this.conf4.bearish),
      },
      firstTop10: {
        bullish: sortDesc(this.firstTop10.bullish),
        bearish: sortDesc(this.firstTop10.bearish),
      },
    };
  }
}
