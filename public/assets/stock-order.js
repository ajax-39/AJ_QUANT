export function sortStocks(stocks, mode = "score") {
  const ascending = mode.endsWith("-asc") || mode === "symbol" || mode === "rank-asc";
  const key = mode.split("-")[0];
  const field =
    {
      score: "score",
      change: "change",
      maxMove: "maxMovePct",
      rank: "rank",
      price: "price",
      vwap: "vwap",
      rr: "rr",
      symbol: "symbol",
    }[key] || "score";
  return [...stocks].sort((a, b) => {
    if (field === "symbol")
      return a.symbol.localeCompare(b.symbol) * (ascending ? 1 : -1);
    const av = Number(a[field]),
      bv = Number(b[field]);
    const aKnown =
      a[field] != null &&
      Number.isFinite(av) &&
      (field !== "rr" || av > 0) &&
      (field !== "rank" || av > 0);
    const bKnown =
      b[field] != null &&
      Number.isFinite(bv) &&
      (field !== "rr" || bv > 0) &&
      (field !== "rank" || bv > 0);
    if (aKnown !== bKnown) return aKnown ? -1 : 1;
    const order = aKnown ? (ascending ? av - bv : bv - av) : 0;
    return order || a.symbol.localeCompare(b.symbol);
  });
}
