const SLOT_LABELS = Array.from({ length: 24 }, (_, i) => {
  const fmt = (m) => {
    const h = String(Math.floor(m / 60)).padStart(2, "0");
    const min = String(m % 60).padStart(2, "0");
    return `${h}:${min}`;
  };
  const s = 555 + i * 15;
  return `${fmt(s)}–${fmt(s + 15)}`;
});

const STATUS_TEXT = {
  G: "Above PDH",
  R: "Below PDL",
  N: "Inside PDHL",
  _: "Pending",
};

const STATUS_CLASS = {
  G: "is-g",
  R: "is-r",
  N: "is-n",
  _: "is-e",
};

export function sectorStripScore(stripStr, side) {
  const target = side === "BEAR" || side === "bearish" ? "R" : "G";
  const str = typeof stripStr === "string" ? stripStr : "";
  let count = 0;
  let firstIdx = 999;
  for (let i = 0; i < str.length; i++) {
    if (str[i] === target) {
      count++;
      if (firstIdx === 999) firstIdx = i;
    }
  }
  return { count, firstIdx };
}

export function compareBySectorStrip(secA, secB, side, strips = {}) {
  const aName = String(secA || "");
  const bName = String(secB || "");
  const sa = sectorStripScore(strips[aName], side);
  const sb = sectorStripScore(strips[bName], side);
  if (sb.count !== sa.count) return sb.count - sa.count;
  if (sa.firstIdx !== sb.firstIdx) return sa.firstIdx - sb.firstIdx;
  return aName.localeCompare(bName);
}

export function renderSectorStripHtml(stripStr, sectorName = "") {
  const str = typeof stripStr === "string" && stripStr.length === 24 ? stripStr : "_".repeat(24);
  const boxes = [];
  for (let i = 0; i < 24; i++) {
    const ch = str[i] || "_";
    const cls = STATUS_CLASS[ch] || "is-e";
    const tip = `${sectorName ? sectorName + " · " : ""}${SLOT_LABELS[i]} · ${STATUS_TEXT[ch] || "Pending"}`;
    boxes.push(`<i class="sec-pdhl-box ${cls}" title="${tip}"></i>`);
  }
  return `<span class="sec-pdhl-strip" aria-label="${sectorName} 15m PDHL strip">${boxes.join("")}</span>`;
}
