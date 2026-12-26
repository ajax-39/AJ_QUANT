import { mkdir, readFile, writeFile, rename } from "node:fs/promises";
import path from "node:path";
import { gzipSync, gunzipSync } from "node:zlib";
import { getIndexForSector } from "./sector-indices.mjs";
import { findBarGaps, expectedSessionBounds, mergeCandleBars } from "./candle-gaps.mjs";
import { marketSession } from "../public/assets/exchange-calendar.js";

const repairCooldown = new Map();
const inflightBySector = new Map();

export async function getOrFetchSectorSession({ date, sector, market, cacheBase }) {
  const idx = getIndexForSector(sector);
  if (!idx) return null;
  const safeName = idx.sector.replace(/[^A-Z0-9_-]/gi, "_");
  const cacheFile = cacheBase
    ? path.join(cacheBase, "sector-indices", date, `${safeName}.json.gz`)
    : null;

  let cached = null;
  if (cacheFile) {
    try {
      cached = JSON.parse(gunzipSync(await readFile(cacheFile)));
    } catch {
      // Cache miss
    }
  }

  const nowMs = Date.now();
  const bounds = expectedSessionBounds(date, marketSession(nowMs), nowMs);
  const existingBars = cached?.bars || [];
  const barGaps = bounds
    ? findBarGaps(existingBars, bounds.startMs, bounds.endMs, { minRun: 3 })
    : { hasGaps: false };
  const repairKey = `SEC|${date}|${idx.sector}`;
  const lastRepair = repairCooldown.get(repairKey) || 0;

  if (
    (!existingBars.length || barGaps.hasGaps) &&
    nowMs - lastRepair > 60000 &&
    typeof market?.provider?.fetchIndexSession === "function"
  ) {
    if (!inflightBySector.has(repairKey)) {
      const job = (async () => {
        repairCooldown.set(repairKey, nowMs);
        try {
          const fetched = await market.provider.fetchIndexSession(idx.instrumentKey, date, { now: nowMs });
          const mergedBars = mergeCandleBars(existingBars, fetched.bars || []);
          if (mergedBars.length) {
            const next = {
              date,
              sector: idx.sector,
              symbol: idx.indexSymbol,
              name: idx.name,
              instrumentKey: idx.instrumentKey,
              bars: mergedBars,
              pdh: fetched.pdh ?? cached?.pdh ?? null,
              pdl: fetched.pdl ?? cached?.pdl ?? null,
              previousClose:
                fetched.previousClose ?? cached?.previousClose ?? mergedBars[0]?.open ?? null,
              fetchedAt: nowMs,
            };
            if (cacheFile) {
              await mkdir(path.dirname(cacheFile), { recursive: true });
              await writeFile(cacheFile + ".tmp", gzipSync(JSON.stringify(next)));
              await rename(cacheFile + ".tmp", cacheFile);
            }
            return next;
          }
        } catch {
          // Fall back to cached bars if provider fetch fails
        }
        return cached;
      })().finally(() => {
        inflightBySector.delete(repairKey);
      });
      inflightBySector.set(repairKey, job);
    }
    cached = await inflightBySector.get(repairKey);
  }

  return cached
    ? { ...cached, idx }
    : {
        date,
        sector: idx.sector,
        symbol: idx.indexSymbol,
        name: idx.name,
        instrumentKey: idx.instrumentKey,
        bars: [],
        pdh: null,
        pdl: null,
        previousClose: null,
        idx,
      };
}
