import { formatDisplayDate } from "./format.js";

export const BOOKMARK_TAGS = ["EQ OB", "FnO Scalp", "Mul lvl Brkout"];
export const BOOKMARK_STORAGE_KEY = "ob_chart_bookmarks_v1";

export function bookmarkKey(symbol, date) {
  const sym = String(symbol || "").trim().toUpperCase();
  const dt = String(date || "").trim();
  return `${dt}|${sym}`;
}

function readMap(storage = globalThis.localStorage) {
  try {
    const raw = storage?.getItem?.(BOOKMARK_STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function writeMap(map, storage = globalThis.localStorage) {
  try {
    storage?.setItem?.(BOOKMARK_STORAGE_KEY, JSON.stringify(map));
  } catch {}
}

export function listBookmarks(storage = globalThis.localStorage) {
  const map = readMap(storage);
  return Object.values(map)
    .filter((b) => b && b.symbol && b.date)
    .sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
}

export function getBookmark(symbol, date, storage = globalThis.localStorage) {
  const key = bookmarkKey(symbol, date);
  const map = readMap(storage);
  return map[key] || null;
}

export function isBookmarked(symbol, date, storage = globalThis.localStorage) {
  return Boolean(getBookmark(symbol, date, storage));
}

export function saveBookmark({ symbol, date, sector = "", tags = [], remark = "" } = {}, storage = globalThis.localStorage) {
  const sym = String(symbol || "").trim().toUpperCase();
  const dt = String(date || "").trim();
  if (!sym || !dt) return null;
  const key = bookmarkKey(sym, dt);
  const map = readMap(storage);
  const cleanTags = [...new Set((Array.isArray(tags) ? tags : []).filter((t) => BOOKMARK_TAGS.includes(t)))];
  const entry = {
    key,
    symbol: sym,
    date: dt,
    sector: String(sector || "").trim(),
    tags: cleanTags,
    remark: String(remark || "").trim(),
    savedAt: Date.now(),
  };
  map[key] = entry;
  writeMap(map, storage);
  if (typeof window !== "undefined") {
    if (storage === globalThis.localStorage && typeof fetch === "function") {
      fetch("/api/bookmarks", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ entry }),
        keepalive: true,
      }).catch(() => {});
    }
    window.dispatchEvent(new CustomEvent("orderbook-bookmarks-changed", { detail: entry }));
  }
  return entry;
}

export function removeBookmark(symbol, date, storage = globalThis.localStorage) {
  const key = bookmarkKey(symbol, date);
  const map = readMap(storage);
  if (!map[key]) return false;
  delete map[key];
  writeMap(map, storage);
  if (typeof window !== "undefined") {
    if (storage === globalThis.localStorage && typeof fetch === "function") {
      fetch(`/api/bookmarks?key=${encodeURIComponent(key)}`, {
        method: "DELETE",
        keepalive: true,
      }).catch(() => {});
    }
    window.dispatchEvent(new CustomEvent("orderbook-bookmarks-changed", { detail: { key, removed: true } }));
  }
  return true;
}

if (typeof window !== "undefined" && typeof fetch === "function") {
  fetch("/api/bookmarks", { headers: { Accept: "application/json" }, cache: "no-store" })
    .then((res) => (res.ok ? res.json() : null))
    .then((data) => {
      const serverMap = data?.bookmarks && typeof data.bookmarks === "object" ? data.bookmarks : {};
      const localMap = readMap();
      const merged = { ...serverMap };
      let needsPush = false;
      for (const [k, v] of Object.entries(localMap)) {
        if (v && v.symbol && v.date && (!merged[k] || (v.savedAt || 0) > (merged[k].savedAt || 0))) {
          merged[k] = v;
          needsPush = true;
        }
      }
      writeMap(merged);
      if (needsPush) {
        fetch("/api/bookmarks", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ merge: localMap }),
        }).catch(() => {});
      }
      window.dispatchEvent(new CustomEvent("orderbook-bookmarks-changed", { detail: { hydrated: true } }));
    })
    .catch(() => {});
}

function esc(v) {
  return String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function renderBookmarkBtnHtml({ id = "", symbol = "", date = "" } = {}) {
  const existing = symbol && date ? getBookmark(symbol, date) : null;
  const saved = Boolean(existing);
  const tagsTxt = existing?.tags?.length ? existing.tags.join(", ") : "";
  const tip = saved
    ? `Bookmarked (${tagsTxt || "No tag"})${existing.remark ? ` · ${existing.remark}` : ""} — Click to edit`
    : "Bookmark chart to Journal";
  return `<button type="button"${id ? ` id="${esc(id)}"` : ""} class="rl-btn rl-bm-btn${saved ? " is-saved" : ""}" title="${esc(tip)}" aria-pressed="${saved ? "true" : "false"}">${saved ? "★" : "☆"}</button>`;
}

export function openBookmarkDialog({ symbol, date, sector = "", onSaved } = {}) {
  if (typeof document === "undefined" || !symbol || !date) return;
  document.getElementById("rl-bm-backdrop")?.remove();

  const existing = getBookmark(symbol, date);
  const selectedTags = new Set(existing?.tags || []);

  const backdrop = document.createElement("div");
  backdrop.id = "rl-bm-backdrop";
  backdrop.className = "rl-bm-backdrop";
  backdrop.innerHTML = `
    <div class="rl-bm-modal" role="dialog" aria-modal="true" aria-label="Bookmark ${esc(symbol)}">
      <div class="rl-bm-head">
        <span><b>${esc(symbol)}</b> · <span class="rl-muted">${esc(formatDisplayDate(date))}</span></span>
        <button type="button" class="rl-btn" id="rl-bm-close" style="padding:2px 8px">✕</button>
      </div>
      <div class="rl-bm-body">
        <div class="rl-bm-label">Tags (multi-select)</div>
        <div class="rl-bm-tags">
          ${BOOKMARK_TAGS.map(
            (t) => `<label class="rl-bm-tag-pill">
              <input type="checkbox" value="${esc(t)}" ${selectedTags.has(t) ? "checked" : ""} />
              <span>${esc(t)}</span>
            </label>`,
          ).join("")}
        </div>
        <div class="rl-bm-label" style="margin-top:10px">Remark / Notes</div>
        <textarea id="rl-bm-remark" class="rl-bm-textarea" rows="3" placeholder="Add setup notes, entry/SL remark for backtesting...">${esc(existing?.remark || "")}</textarea>
      </div>
      <div class="rl-bm-foot">
        ${existing ? `<button type="button" class="rl-btn" id="rl-bm-remove" style="color:#ff4d6d;border-color:rgba(255,77,109,0.45)">Remove</button>` : `<span></span>`}
        <div class="rl-group">
          <button type="button" class="rl-btn" id="rl-bm-cancel">Cancel</button>
          <button type="button" class="rl-btn primary" id="rl-bm-save">Save Bookmark</button>
        </div>
      </div>
    </div>
  `;
  document.body.appendChild(backdrop);

  const close = () => backdrop.remove();
  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) close();
  });
  backdrop.querySelector("#rl-bm-close")?.addEventListener("click", close);
  backdrop.querySelector("#rl-bm-cancel")?.addEventListener("click", close);
  backdrop.querySelector("#rl-bm-remove")?.addEventListener("click", () => {
    removeBookmark(symbol, date);
    close();
    if (onSaved) onSaved(null);
  });
  backdrop.querySelector("#rl-bm-save")?.addEventListener("click", () => {
    const tags = [...backdrop.querySelectorAll('.rl-bm-tags input[type="checkbox"]:checked')].map((el) => el.value);
    const remark = backdrop.querySelector("#rl-bm-remark")?.value || "";
    const saved = saveBookmark({ symbol, date, sector, tags, remark });
    close();
    if (onSaved) onSaved(saved);
  });
}
