# Replay Tape Recording System

> **Status:** ✅ Plain CSV format active (crash-safe)  
> **Last Updated:** 2026-12-15

---

## Current Implementation

### Recording Format
- **Active:** Plain CSV (`.csv`) - No compression
- **Legacy:** Gzip (`.csv.gz`) - Still supported for old files
- **Location:** `data/replay-tapes/<date>.csv`
- **Recorder:** `server/replay/tick-recorder-plain-csv.mjs`

### Key Features
1. **12 PM Time Limit** - Records 09:15-12:00 PM IST only
2. **Gap Tracking** - Logs crashes/restarts in `data/recording-logs/<date>.json`
3. **Crash Recovery** - Plain CSV preserves all data before crash
4. **Auto-Detection** - System handles both `.csv` and `.csv.gz` formats

---

## Why Plain CSV?

| Issue | Gzip (.csv.gz) | Plain CSV (.csv) |
|-------|----------------|------------------|
| App crash mid-recording | ❌ Entire file unreadable | ✅ All data before crash safe |
| Corrupted bytes | ❌ Total data loss | ✅ Only corrupted lines lost |
| Debugging | ❌ Must decompress | ✅ Open in text editor |
| File size (2.75hrs) | ~25 MB | ~150 MB |
| Write speed | Slower (compression) | ✅ Faster |

**Decision:** Plain CSV chosen due to crash-prone environment and no storage constraints.

---

## File Structure

### Tape Files
```
data/replay-tapes/
├── 2026-12-15.csv.gz  (old gzip format - still readable)
├── 2026-12-16.csv     (new plain CSV format)
└── 2026-12-17.csv
```

### Recording Logs
```
data/recording-logs/
├── 2026-12-16.json    (gap tracking)
└── 2026-12-17.json
```

**Log Structure:**
```json
{
  "dateStr": "2026-12-16",
  "ranges": [
    {
      "start": 1734240900000,
      "end": 1734242700000,
      "duration": 1800000,
      "tickCount": 12450
    }
  ],
  "gaps": [
    {
      "start": 1734242700000,
      "end": 1734243300000,
      "duration": 600000,
      "reason": "app_crash"
    }
  ],
  "status": "complete"
}
```

---

## Implementation Files

### Core Recorder
- `server/replay/tick-recorder-plain-csv.mjs` - Main recorder (plain CSV)
- `server/replay/tick-recorder.mjs` - Legacy recorder (gzip, deprecated)

### Gap Tracking
- `server/replay/recording-tracker.mjs` - Tracks sessions, gaps, ranges

### Validation & Playback
- `server/replay/tape-validator.mjs` - Validates both CSV and gzip
- `server/replay/tape-simulator.mjs` - Loads and replays tapes
- `server/replay/gap-aware-simulator.mjs` - Shows "data not available" for gaps

### Integration Points
- `server/utility-api.mjs` - Initializes TickRecorder, wires live-feed recording
- `server/replay/replay-api.mjs` - HTTP API (`/api/replay/*`)

### CLI Tools
- `scripts/validate-tape.mjs` - Validate tape integrity
- `scripts/check-recording-status.mjs` - Check gaps and recording status
- `scripts/verify-plain-csv-setup.mjs` - Verify migration setup

---

## Commands

### Validation
```bash
# Validate all tapes (both CSV and gzip)
node scripts/validate-tape.mjs --all

# Validate specific date
node scripts/validate-tape.mjs 2026-12-16
```

### Status Checking
```bash
# Check today's recording
node scripts/check-recording-status.mjs --today

# Check all sessions
node scripts/check-recording-status.mjs --all

# Check specific date
node scripts/check-recording-status.mjs 2026-12-16
```

### Setup Verification
```bash
# Verify plain CSV migration
node scripts/verify-plain-csv-setup.mjs
```

---

## Configuration

**File:** `data/configs/replay.json`

```json
{
  "autoRecord": true,
  "retentionDays": 60,
  "recordUntilHour": 12
}
```

- `autoRecord` - Enable/disable recording (default: true)
- `retentionDays` - Delete tapes older than N days (default: 60)
- `recordUntilHour` - Stop recording at this IST hour (default: 12 = 12 PM)

---

## Testing Crash Recovery

1. **During market hours:** Kill app (Ctrl+C) around 10:30 AM
2. **Restart immediately**
3. **Check tape:** `node scripts/validate-tape.mjs <date>`
4. **Expected:** File valid, gap logged in `data/recording-logs/<date>.json`
5. **Result:** All data before crash preserved!

---

## Migration Notes

### From Gzip to Plain CSV (2026-12-15)

**Files Changed:**
- ✅ `server/utility-api.mjs` - Now imports `tick-recorder-plain-csv.mjs`
- ✅ `server/replay/replay-api.mjs` - Now imports `tick-recorder-plain-csv.mjs`
- ✅ `server/replay/tape-validator.mjs` - Auto-detects both formats
- ✅ `scripts/validate-tape.mjs` - Works with both formats

**Backward Compatibility:**
- ✅ Old `.csv.gz` files still load and replay normally
- ✅ System auto-detects format during validation
- ✅ No migration of old files needed

**New Files Created:**
- `server/replay/tick-recorder-plain-csv.mjs`
- `server/replay/recording-tracker.mjs`
- `server/replay/gap-aware-simulator.mjs`
- `scripts/check-recording-status.mjs`
- `scripts/verify-plain-csv-setup.mjs`

---

## Troubleshooting

### No tapes being created
- Check: Is it market hours (9:15-12:00 PM IST)?
- Check: `data/configs/replay.json` → `autoRecord: true`
- Check: Upstox connected? (Recording only works with live data)

### Tape validation fails
- **Gzip:** File corrupted → delete and re-record (cannot recover)
- **Plain CSV:** File corrupted → check with text editor, may be partially recoverable

### Recording stops early
- Check: `recordUntilHour` in config (default: 12 PM)
- Check: App still running? (May have crashed - check recording log for gaps)

### Large file sizes
- Expected: ~150 MB per 2.75-hour session (plain CSV)
- Previous: ~25 MB per session (gzip)
- Solution: Increase disk space or reduce retentionDays

---

## Future Enhancements

- [ ] UI integration to show gaps in Replay Lab
- [ ] Automatic gap-fill from Upstox historical API
- [ ] Compression at end-of-day (best of both: safety + size)
- [ ] Real-time recording status indicator in UI
- [ ] Export tapes to external storage

---

**Reference:** See `AJAX_QUANT/ai-workspace/DATA_AND_REPLAY_SPEC.md` for advanced replay patterns.
