# Replay Lab Enhancement — AJAX_QUANT Pattern Implementation

> **Status:** ✅ Complete  
> **Date:** 2026-12-15  
> **Pattern Source:** AJAX_QUANT `web/tabs/replay-lab/`

---

## Overview

The Replay Lab UI has been redesigned to match the proven AJAX_QUANT pattern, providing a cleaner, more intuitive interface for replaying intraday rankings and analyzing strategy performance.

---

## What Changed

### 1. **Bullish/Bearish Split Layout** ✅

**Before:**

- Single combined table with direction filter dropdown
- Had to toggle between "All", "Bullish Only", "Bearish Only"

**After:**

- **2-column side-by-side grid**
- Left column: **▲ Bullish Leaders** (green)
- Right column: **▼ Bearish Leaders** (red)
- Both visible simultaneously
- Responsive: stacks vertically on <1100px screens

---

### 2. **Engine Selector** ✅

**Before:**

- No engine selector (hardcoded to OrderBlock)

**After:**

- Visible `<select>` dropdown with label "Engine"
- Currently shows: **"OrderBlock"** (only option)
- Ready for future engines to be added:
  - Market Lab
  - Tredye (Order Flow)
  - BlockRadar
  - OB Scan

**Location:** Top toolbar, right side (after Auto-Record badge)

---

### 3. **Top N Limit Selector** ✅

**Before:**

- Not present (showed all filtered results)

**After:**

- Dropdown selector: **Top 5 / 10 / 20**
- Default: Top 5
- Dynamically filters Bullish and Bearish lists
- Shows "Showing X of Y" badge in each column header

**Location:** Top toolbar, next to Engine selector

---

### 4. **Customizable 5 Params Picker** ✅

**Before:**

- Metrics were checkboxes always visible
- Could select unlimited metrics

**After:**

- **"Customize 5 Params"** button (collapsed by default)
- Click to expand collapsible panel
- Shows all 9 available OrderBlock metrics:
  1. **Chg%** (default ✓)
  2. **Dir Str** (default ✓)
  3. **Eff (ER)** (default ✓)
  4. **Rel Vol** (default ✓)
  5. **OB Zone** (default ✓)
  6. LTP
  7. VWAP
  8. ATR
  9. R:R
- **Maximum 5 metrics** can be selected
- **Minimum 1 metric** must remain selected
- Selected metrics highlighted with blue background
- Changes apply instantly to both columns

**Location:** Top toolbar, right side

---

### 5. **Rank Delta Animation** ✅

**Before:**

- Rank deltas shown but not animated
- No visual distinction between move types

**After:**

- Tracks rank position changes across 5-min intervals
- Shows badges next to rank number:
  - **▲+3** (green) — moved up 3 ranks
  - **▼-2** (red) — moved down 2 ranks
  - **NEW** (cyan badge) — first appearance in top N
  - **=** (muted grey) — no change
- **First checkpoint (09:20):** All show `=` (baseline)
- Smooth tracking across scrubbing and playback

**Visual:** Inline in rank column of each stock row

---

### 6. **Reorganized Toolbar** ✅

**Before:**

- "Inspect" buttons in top toolbar (cramped)
- Direction filter in filter bar

**After:**

- **Top toolbar:**
  - Tape Date selector
  - Auto-Record toggle + badges
  - Engine selector
  - Top N limit
  - Customize 5 Params button

- **Filter bar (new):**
  - Symbol search input
  - **Inspect in Order Blocks** button
  - **Inspect in Terminal** button
  - **Run 5-Min Full-Day Audit** button

- **Scrubber bar:** (unchanged)
  - Reset, Prev, Play, Next, End buttons
  - Time slider
  - Speed selector
  - Tick counter

---

## Technical Details

### Files Modified

| File                                     | Changes                                                                        |
| :--------------------------------------- | :----------------------------------------------------------------------------- |
| `public/assets/replay-lab.js`            | Complete rewrite: 2-column layout, engine selector, metrics picker, rank delta |
| `public/assets/replay-lab.css`           | Added metrics panel styles, 2-column grid, active chip highlighting            |
| `server/replay/tape-simulator.mjs`       | Fixed: import from `tick-recorder-plain-csv.mjs`, added missing `fs` import    |
| `tests/replay.test.mjs`                  | Fixed: import from `tick-recorder-plain-csv.mjs`                               |
| `ai-workspace/PROGRESS.md`               | Added session log entry for 2026-12-15                                         |
| `ai-workspace/CODEBASE_MAP.md`           | Added section 14 "Frontend — Replay Lab", renumbered subsequent sections       |
| `ai-workspace/REPLAY_LAB_ENHANCEMENT.md` | This file (summary documentation)                                              |

### Key Functions

| Function                | Purpose                                                        |
| :---------------------- | :------------------------------------------------------------- |
| `renderBoards()`        | Builds both Bullish/Bearish cards with rank delta tracking     |
| `buildCard(list, side)` | Renders single column (bull or bear) with animated rank badges |
| `renderMetricToggles()` | Renders collapsible 5-param picker with max-5 enforcement      |
| `stepTo(index)`         | Steps to checkpoint, updates rank delta state                  |

### State Management

```javascript
state = {
  // ... existing ...
  limit: 5, // Top N (5/10/20)
  selectedMetrics: ["change", "dirStr", "eff", "rvol", "zone"], // Active 5 params
  prevRanks: { bull: {}, bear: {} }, // For delta tracking
};
```

---

## Usage Guide

### Basic Workflow

1. **Load Tape:**
   - Select date from dropdown
   - Click **Load Tape**

2. **Configure View:**
   - Choose **Top 5 / 10 / 20**
   - Click **Customize 5 Params** to pick metrics
   - Use symbol search to filter

3. **Scrub Through Time:**
   - Use slider or ◀ Prev / Next ▶ buttons
   - Click **▶ Play** for auto-playback (10x speed default)
   - Watch rank deltas update: ▲ ▼ NEW =

4. **Inspect Checkpoint:**
   - Click **Inspect in Order Blocks** to overlay replay data on live board view
   - Click **Inspect in Terminal** to see full terminal view with replay data

5. **Run Audit:**
   - Click **Run 5-Min Full-Day Audit**
   - See forward returns (+15m, +30m, +60m, Close)
   - Shows MFE/MAE, win rate, avg returns

---

## Benefits Over Previous UI

| Before                                 | After                                   |
| :------------------------------------- | :-------------------------------------- |
| Toggle between Bullish/Bearish         | See both simultaneously (2 columns)     |
| All metrics always visible (cluttered) | Collapsible picker, max 5 shown         |
| No rank movement tracking              | Animated ▲/▼/NEW/= deltas               |
| No engine selector                     | Ready for multi-engine (OrderBlock now) |
| No Top N limit                         | Top 5/10/20 filter                      |
| Inspect buttons in top bar (cramped)   | Moved to filter bar (more space)        |

---

## Pattern Source

This implementation closely follows **AJAX_QUANT** `web/tabs/replay-lab/`:

| AJAX_QUANT Feature             | Orderbook-main Adaptation                          |
| :----------------------------- | :------------------------------------------------- |
| 5 engine selector              | 1 engine (OrderBlock), UI ready for more           |
| Bullish/Bearish 2-column split | ✅ Identical                                       |
| Top 5/10/20 limit              | ✅ Identical                                       |
| Customizable metrics (pick 5)  | ✅ Identical (9 OrderBlock metrics available)      |
| Rank delta (▲/▼/NEW/=)         | ✅ Identical                                       |
| Master Score (0-100)           | ❌ Not included (uses single engine score for now) |
| Data quality badge             | ❌ Not included (can be added later)               |
| Sandbox What-If audit params   | ❌ Not included (can be added later)               |

---

## Future Enhancements (Phase 3+)

When adding more engines:

1. **Backend:** Port engine logic from AJAX_QUANT `engines/` to `server/engines/`
2. **Recording:** Update tape recording to include all engine snapshots
3. **UI:** Add engine names to `<select id="rl-engine">`
4. **Metrics:** Add engine-specific metric definitions to `METRICS` array
5. **Master Score:** Optionally add 0-100 ring combining all engines

---

## Verification

✅ All 187 tests passing (`npm test`)  
✅ Replay Lab loads without errors  
✅ 2-column layout renders correctly  
✅ Metrics picker toggles (max 5 enforced)  
✅ Rank deltas track correctly across scrubbing  
✅ Top N limit filters both columns  
✅ Inspect buttons work  
✅ Full-day audit runs successfully

---

## Screenshots (Conceptual Layout)

```
┌─────────────────────────────────────────────────────────────────────────────┐
│ [Tape Date ▼] [Load] [↻]  [Auto-Record ✓] [Engine: OrderBlock ▼] [Top 5 ▼] │
│                                             [Customize 5 Params]             │
└─────────────────────────────────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────────────────────────────────┐
│ OrderBlock Params (pick 5):  [✓ Chg%] [✓ Dir Str] [✓ Eff] [✓ Rel Vol] ... │
└─────────────────────────────────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────────────────────────────────┐
│ [⏮ 09:20] [◀ -5m] [▶ Play] [+5m ▶] [15:30 ⏭]  09:35 IST  [Speed 10x ▼]   │
└─────────────────────────────────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────────────────────────────────┐
│ [Search...] [Inspect in Order Blocks] [Inspect in Terminal] [Run Audit]    │
└─────────────────────────────────────────────────────────────────────────────┘

┌──────────────────────────────────┬──────────────────────────────────┐
│ ▲ Bullish Leaders                │ ▼ Bearish Leaders                │
│ Showing 5 of 23                  │ Showing 5 of 18                  │
├──────────────────────────────────┼──────────────────────────────────┤
│ # 1 ▲+2  TCS        78.2  ...    │ # 1 NEW  HDFC       45.3  ...    │
│ # 2 =    INFY       67.8  ...    │ # 2 ▼-1  ICICI      42.1  ...    │
│ # 3 ▲+5  WIPRO      61.4  ...    │ # 3 =    AXIS       38.9  ...    │
│ # 4 ▼-1  RELIANCE   58.2  ...    │ # 4 ▲+3  SBIN       35.7  ...    │
│ # 5 NEW  BHARTI     54.6  ...    │ # 5 ▼-2  KOTAKBANK  32.4  ...    │
└──────────────────────────────────┴──────────────────────────────────┘
```

---

**End of Enhancement Summary**
