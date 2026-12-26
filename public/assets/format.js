const formats = new Map();
const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function formatNumber(value, digits = 2) {
  let format = formats.get(digits);
  if (!format) {
    format = new Intl.NumberFormat("en-IN", {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    });
    formats.set(digits, format);
  }
  return format.format(Number(value));
}

/**
 * Formats any YYYY-MM-DD string, Date, or epoch timestamp as DD-MMM-YYYY (e.g. "26-Dec-2026") in IST.
 */
export function formatDisplayDate(value) {
  if (value == null || value === "") return "";
  const str = String(value).trim();
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str);
  if (isoMatch) {
    const [, y, m, d] = isoMatch;
    return `${d}-${SHORT_MONTHS[Number(m) - 1] || m}-${y}`;
  }
  const ms = value instanceof Date ? value.getTime() : typeof value === "number" ? value : Date.parse(str);
  if (!Number.isFinite(ms)) return str;
  const ist = new Date(ms + 19800000);
  const d = String(ist.getUTCDate()).padStart(2, "0");
  const m = SHORT_MONTHS[ist.getUTCMonth()];
  const y = ist.getUTCFullYear();
  return `${d}-${m}-${y}`;
}
