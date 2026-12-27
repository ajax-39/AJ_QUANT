import sectorIndicesData from "./data/sector-indices.json" with { type: "json" };

const sectorBySymbol = new Map();
const indexBySector = new Map();
const sectorByIndexKey = new Map();

for (const entry of sectorIndicesData.sectors || []) {
  indexBySector.set(entry.sector, entry);
  sectorByIndexKey.set(entry.instrumentKey, entry);
  for (const rawSym of entry.stocks || []) {
    const sym = String(rawSym).toUpperCase().trim();
    if (!sym) continue;
    if (sectorBySymbol.has(sym)) {
      throw new Error(`Duplicate 1-to-1 sector mapping for ${sym}`);
    }
    sectorBySymbol.set(sym, entry.sector);
  }
}

export const SECTOR_INDICES = sectorIndicesData.sectors || [];

export function getSectorForSymbol(symbol) {
  return sectorBySymbol.get(String(symbol || "").toUpperCase().trim()) || null;
}

const NIFTY_BENCHMARK = {
  sector: "NIFTY 50",
  name: "NIFTY 50",
  indexSymbol: "^NSEI",
  instrumentKey: "NSE_INDEX|Nifty 50",
  stocks: [],
};

export function getIndexForSector(sector) {
  const key = String(sector || "").trim();
  const upper = key.toUpperCase();
  if (upper === "NIFTY 50" || upper === "NIFTY50" || upper === "^NSEI") {
    return NIFTY_BENCHMARK;
  }
  return indexBySector.get(key) || null;
}

export function getSectorByIndexKey(instrumentKey) {
  return sectorByIndexKey.get(String(instrumentKey || "").trim()) || null;
}
