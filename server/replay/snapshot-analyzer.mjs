import { ENGINES, ENGINE_METRICS } from "./snapshot-recorder.mjs";

function round(val, digits = 2) {
  if (val == null || !Number.isFinite(Number(val))) return null;
  const f = 10 ** digits;
  return Math.round(Number(val) * f) / f;
}

function filterByStep(snapshots, stepMinutes = 1) {
  if (!Array.isArray(snapshots) || !snapshots.length) return [];
  if (Number(stepMinutes) <= 1) return snapshots;
  const step = Number(stepMinutes);
  return snapshots.filter((s) => {
    const [, mm] = String(s.hhmm || "00:00").split(":");
    return Number(mm) % step === 0;
  });
}

function buildPriceSeries(dateData) {
  // Build symbol -> sorted array of { ts, hhmm, timeIst, price } from first available engine
  const map = new Map();
  for (const engineId of ENGINES) {
    const list = dateData[engineId] || [];
    if (!list.length) continue;
    for (const snap of list) {
      for (const st of snap.stocks || []) {
        if (!st.price || st.price <= 0) continue;
        let arr = map.get(st.symbol);
        if (!arr) {
          arr = [];
          map.set(st.symbol, arr);
        }
        // Only add if this ts isn't already recorded for this symbol
        if (!arr.length || arr[arr.length - 1].ts !== snap.ts) {
          arr.push({ ts: snap.ts, hhmm: snap.hhmm, timeIst: snap.timeIst, price: st.price });
        }
      }
    }
    if (map.size > 0) break;
  }
  return map;
}

export class SnapshotAnalyzer {
  constructor(recorder) {
    this.recorder = recorder;
  }

  getSessionMeta(date) {
    const dateData = this.recorder.loadDate(date);
    const tsMap = new Map(); // ts -> { ts, hhmm, timeIst }
    const symbols = new Set();
    const counts = {};

    for (const engineId of ENGINES) {
      const snaps = dateData[engineId] || [];
      counts[engineId] = snaps.length;
      for (const s of snaps) {
        if (!tsMap.has(s.ts)) {
          tsMap.set(s.ts, { ts: s.ts, hhmm: s.hhmm, timeIst: s.timeIst });
        }
        for (const st of s.stocks || []) {
          symbols.add(st.symbol);
        }
      }
    }

    const checkpoints1m = [...tsMap.values()].sort((a, b) => a.ts - b.ts);
    const checkpoints5m = checkpoints1m.filter((c) => Number(c.hhmm.split(":")[1]) % 5 === 0);

    return {
      date,
      counts,
      totalCheckpoints1m: checkpoints1m.length,
      totalCheckpoints5m: checkpoints5m.length,
      checkpoints: checkpoints1m,
      symbols: [...symbols].sort(),
      metricsCatalog: ENGINE_METRICS,
    };
  }

  getCheckpoint({ date, engine = "orderblock", hhmm = null, index = 0, stepMinutes = 1, topN = 10, search = "" }) {
    const snaps = filterByStep(this.recorder.loadEngineSnapshots(date, engine), stepMinutes);
    if (!snaps.length) {
      return {
        date,
        engine,
        checkpoints: [],
        checkpoint: null,
        bullish: [],
        bearish: [],
        totalBullish: 0,
        totalBearish: 0,
      };
    }

    let snap = null;
    let resolvedIdx = 0;
    if (hhmm) {
      resolvedIdx = snaps.findIndex((s) => s.hhmm === hhmm);
      if (resolvedIdx < 0) resolvedIdx = 0;
    } else {
      resolvedIdx = Math.max(0, Math.min(Number(index) || 0, snaps.length - 1));
    }
    snap = snaps[resolvedIdx];

    const q = String(search || "").trim().toUpperCase();
    const limit = Number(topN) > 0 ? Number(topN) : 999;

    const allBull = [];
    const allBear = [];
    for (const st of snap.stocks || []) {
      if (q && !st.symbol.includes(q)) continue;
      if (st.side === "BULL") allBull.push(st);
      else allBear.push(st);
    }

    allBull.sort((a, b) => a.rank - b.rank);
    allBear.sort((a, b) => a.rank - b.rank);

    return {
      date,
      engine,
      index: resolvedIdx,
      totalCheckpoints: snaps.length,
      checkpoints: snaps.map((s) => ({ ts: s.ts, hhmm: s.hhmm, timeIst: s.timeIst })),
      checkpoint: { ts: snap.ts, hhmm: snap.hhmm, timeIst: snap.timeIst },
      bullish: allBull.slice(0, limit),
      bearish: allBear.slice(0, limit),
      totalBullish: allBull.length,
      totalBearish: allBear.length,
    };
  }

  getCrossEngineMatrix({ date, hhmm = null, topN = 5 }) {
    const dateData = this.recorder.loadDate(date);
    const limit = Number(topN) > 0 ? Number(topN) : 5;

    // Resolve target hhmm (use first available if omitted)
    let targetHhmm = hhmm;
    if (!targetHhmm) {
      for (const e of ENGINES) {
        if (dateData[e]?.length) {
          targetHhmm = dateData[e][0].hhmm;
          break;
        }
      }
    }

    const enginesOut = {};
    // symbol|side -> { symbol, side, engines: { [engineId]: { rank, score, changePct, price } } }
    const confluenceMap = new Map();

    for (const engineId of ENGINES) {
      const snaps = dateData[engineId] || [];
      const snap = snaps.find((s) => s.hhmm === targetHhmm) || null;
      if (!snap) {
        enginesOut[engineId] = { available: false, bullish: [], bearish: [] };
        continue;
      }

      const bull = (snap.stocks || [])
        .filter((s) => s.side === "BULL")
        .sort((a, b) => a.rank - b.rank)
        .slice(0, limit);
      const bear = (snap.stocks || [])
        .filter((s) => s.side === "BEAR")
        .sort((a, b) => a.rank - b.rank)
        .slice(0, limit);

      enginesOut[engineId] = {
        available: true,
        timeIst: snap.timeIst,
        hhmm: snap.hhmm,
        bullish: bull,
        bearish: bear,
      };

      for (const st of [...bull, ...bear]) {
        const key = `${st.symbol}|${st.side}`;
        let entry = confluenceMap.get(key);
        if (!entry) {
          entry = {
            symbol: st.symbol,
            side: st.side,
            price: st.price,
            changePct: st.changePct,
            engines: {},
            count: 0,
            avgRank: 0,
          };
          confluenceMap.set(key, entry);
        }
        entry.engines[engineId] = {
          rank: st.rank,
          rankDelta: st.rankDelta,
          score: st.score,
        };
      }
    }

    const confluence = [];
    for (const entry of confluenceMap.values()) {
      const list = Object.values(entry.engines);
      if (list.length >= 2) {
        entry.count = list.length;
        entry.avgRank = round(list.reduce((s, e) => s + e.rank, 0) / list.length, 1);
        confluence.push(entry);
      }
    }
    confluence.sort((a, b) => b.count - a.count || a.avgRank - b.avgRank);

    return {
      date,
      hhmm: targetHhmm,
      topN: limit,
      engines: enginesOut,
      confluence,
    };
  }

  getStockTimeline({ date, symbol, engines = ENGINES, stepMinutes = 1 }) {
    const sym = String(symbol || "").trim().toUpperCase();
    const activeEngines = (Array.isArray(engines) ? engines : [engines]).filter((e) =>
      ENGINES.includes(e),
    );
    const dateData = this.recorder.loadDate(date);

    // Collect union of timestamps
    const rowByHhmm = new Map();
    for (const engineId of activeEngines) {
      const snaps = filterByStep(dateData[engineId] || [], stepMinutes);
      for (const snap of snaps) {
        const st = (snap.stocks || []).find((x) => x.symbol === sym);
        let row = rowByHhmm.get(snap.hhmm);
        if (!row) {
          row = {
            ts: snap.ts,
            hhmm: snap.hhmm,
            timeIst: snap.timeIst,
            price: st?.price ?? null,
            changePct: st?.changePct ?? null,
            engines: {},
          };
          rowByHhmm.set(snap.hhmm, row);
        }
        if (st) {
          if (row.price == null) row.price = st.price;
          if (row.changePct == null) row.changePct = st.changePct;
          row.engines[engineId] = {
            side: st.side,
            rank: st.rank,
            rankDelta: st.rankDelta,
            score: st.score,
            m: st.m || {},
          };
        }
      }
    }

    const timeline = [...rowByHhmm.values()].sort((a, b) => a.ts - b.ts);
    return {
      date,
      symbol: sym,
      engines: activeEngines,
      stepMinutes: Number(stepMinutes) || 1,
      timeline,
    };
  }

  runBacktest({
    date,
    engine = "orderblock",
    topN = 5,
    side = "BOTH",
    stepMinutes = 5,
    minConfluence = 1,
  }) {
    const dateData = this.recorder.loadDate(date);
    const snaps = filterByStep(dateData[engine] || [], stepMinutes);
    if (!snaps.length) {
      return {
        date,
        engine,
        signals: [],
        summary: { totalSignals: 0 },
        persistence: [],
        rapidMovers: [],
      };
    }

    const priceSeries = buildPriceSeries(dateData);
    const limit = Number(topN) > 0 ? Number(topN) : 5;
    const minConf = Math.max(1, Number(minConfluence) || 1);

    // Pre-index other engines' Top N by hhmm for confluence filter
    const topByEngineHhmm = new Map(); // `${hhmm}|${symbol}|${side}` -> count
    if (minConf > 1) {
      for (const eId of ENGINES) {
        for (const s of dateData[eId] || []) {
          const bulls = (s.stocks || []).filter((x) => x.side === "BULL").sort((a, b) => a.rank - b.rank).slice(0, limit);
          const bears = (s.stocks || []).filter((x) => x.side === "BEAR").sort((a, b) => a.rank - b.rank).slice(0, limit);
          for (const x of [...bulls, ...bears]) {
            const k = `${s.hhmm}|${x.symbol}|${x.side}`;
            topByEngineHhmm.set(k, (topByEngineHhmm.get(k) || 0) + 1);
          }
        }
      }
    }

    const signals = [];
    const persistenceMap = new Map(); // `${symbol}|${side}` -> { symbol, side, count, bestRank, firstTime, lastTime }
    const rapidMovers = [];

    // Use 1m snapshots for persistence & rapid movers even if audit steps at 5m
    for (const s1m of dateData[engine] || []) {
      for (const st of s1m.stocks || []) {
        if (st.rank <= limit) {
          const pk = `${st.symbol}|${st.side}`;
          let p = persistenceMap.get(pk);
          if (!p) {
            p = {
              symbol: st.symbol,
              side: st.side,
              minutesInTopN: 0,
              bestRank: st.rank,
              firstTime: s1m.timeIst,
              lastTime: s1m.timeIst,
            };
            persistenceMap.set(pk, p);
          }
          p.minutesInTopN++;
          if (st.rank < p.bestRank) p.bestRank = st.rank;
          p.lastTime = s1m.timeIst;
        }
        if (typeof st.rankDelta === "number" && st.rankDelta >= 10 && st.rank <= 20) {
          rapidMovers.push({
            timeIst: s1m.timeIst,
            hhmm: s1m.hhmm,
            symbol: st.symbol,
            side: st.side,
            rank: st.rank,
            jump: st.rankDelta,
            score: st.score,
            changePct: st.changePct,
          });
        }
      }
    }

    // Evaluate forward returns at each checkpoint (skip final snapshot since no forward bar exists)
    for (let i = 0; i < snaps.length - 1; i++) {
      const snap = snaps[i];
      const bullList = (snap.stocks || []).filter((x) => x.side === "BULL").sort((a, b) => a.rank - b.rank).slice(0, limit);
      const bearList = (snap.stocks || []).filter((x) => x.side === "BEAR").sort((a, b) => a.rank - b.rank).slice(0, limit);

      const picked =
        side === "BULL" ? bullList : side === "BEAR" ? bearList : [...bullList, ...bearList];

      for (const st of picked) {
        if (minConf > 1) {
          const confCount = topByEngineHhmm.get(`${snap.hhmm}|${st.symbol}|${st.side}`) || 0;
          if (confCount < minConf) continue;
        }
        const series = priceSeries.get(st.symbol);
        if (!series || !series.length || !st.price || st.price <= 0) continue;

        const dirMult = st.side === "BULL" ? 1 : -1;
        const entry = st.price;

        const calcForward = (mins) => {
          const targetTs = snap.ts + mins * 60000;
          const bar = series.find((b) => b.ts >= targetTs);
          if (!bar) return null;
          return round(((bar.price - entry) / entry) * 100 * dirMult, 2);
        };

        const endBar = series[series.length - 1];
        const retEnd = endBar && endBar.ts > snap.ts
          ? round(((endBar.price - entry) / entry) * 100 * dirMult, 2)
          : null;

        // 1-minute MFE / MAE from entry to session end
        let mfe = 0;
        let mae = 0;
        for (const b of series) {
          if (b.ts <= snap.ts) continue;
          const move = ((b.price - entry) / entry) * 100 * dirMult;
          if (move > mfe) mfe = move;
          if (move < mae) mae = move;
        }

        signals.push({
          timeIst: snap.timeIst,
          hhmm: snap.hhmm,
          symbol: st.symbol,
          side: st.side,
          rank: st.rank,
          score: st.score,
          entryPrice: entry,
          ret5m: calcForward(5),
          ret15m: calcForward(15),
          ret30m: calcForward(30),
          ret60m: calcForward(60),
          retEnd,
          mfe: round(mfe, 2),
          mae: round(mae, 2),
        });
      }
    }

    const avg = (arr) => {
      const valid = arr.filter((v) => v != null && Number.isFinite(v));
      if (!valid.length) return null;
      return round(valid.reduce((s, v) => s + v, 0) / valid.length, 2);
    };
    const winRate = (arr) => {
      const valid = arr.filter((v) => v != null && Number.isFinite(v));
      if (!valid.length) return null;
      return round((valid.filter((v) => v > 0).length / valid.length) * 100, 1);
    };

    const summary = {
      totalSignals: signals.length,
      winRate15m: winRate(signals.map((s) => s.ret15m)),
      winRate30m: winRate(signals.map((s) => s.ret30m)),
      winRateEnd: winRate(signals.map((s) => s.retEnd)),
      avg5m: avg(signals.map((s) => s.ret5m)),
      avg15m: avg(signals.map((s) => s.ret15m)),
      avg30m: avg(signals.map((s) => s.ret30m)),
      avg60m: avg(signals.map((s) => s.ret60m)),
      avgEnd: avg(signals.map((s) => s.retEnd)),
      avgMfe: avg(signals.map((s) => s.mfe)),
      avgMae: avg(signals.map((s) => s.mae)),
    };

    const persistence = [...persistenceMap.values()]
      .sort((a, b) => b.minutesInTopN - a.minutesInTopN || a.bestRank - b.bestRank)
      .slice(0, 25);

    rapidMovers.sort((a, b) => b.jump - a.jump);

    return {
      date,
      engine,
      topN: limit,
      side,
      stepMinutes: Number(stepMinutes) || 5,
      minConfluence: minConf,
      summary,
      signals: signals.slice(0, 250),
      persistence,
      rapidMovers: rapidMovers.slice(0, 40),
    };
  }
}
