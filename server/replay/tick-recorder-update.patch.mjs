/**
 * Patch to add to tick-recorder.mjs:
 * 1. Add RecordingTracker import
 * 2. Add recordUntilHour config (default 12)
 * 3. Add tracker initialization
 * 4. Update recordTick to check time limit and track
 * 5. Update close to finalize tracking
 * 6. Update status to include tracking info
 */

// Add to imports (after line 9):
import { RecordingTracker } from './recording-tracker.mjs';

// Update constructor to add these fields:
export class TickRecorder {
  constructor({
    // ... existing params ...
    recordUntilHour = 12,  // NEW: Record only until 12:00 PM IST
  } = {}) {
    // ... existing init ...
    this.recordUntilHour = recordUntilHour;  // NEW
    
    // NEW: Recording tracker for gap detection
    this.tracker = new RecordingTracker();
    this.sessionActive = false;
  }

  recordTick(tick) {
    try {
      if (!tick || !tick.symbol) return false;
      if (!this.ignoreAutoRecord) {
        const cfg = loadReplayConfig(this.configPath);
        if (cfg.autoRecord === false) return false;
      }

      const tsMs = Number(tick.ts_ms) || Date.now();
      const tickDate = new Date(tsMs);
      const dateStr = getISTParts(tickDate).dateStr;
      
      // NEW: Check if we should record (09:15 to 12:00 PM IST only)
      const istHour = tickDate.getUTCHours() + 5;
      const istMinute = tickDate.getUTCMinutes() + 30;
      const adjustedHour = istMinute >= 60 ? istHour + 1 : istHour;
      const adjustedMinute = istMinute >= 60 ? istMinute - 60 : istMinute;

      // Don't record after configured hour
      if (adjustedHour >= this.recordUntilHour) {
        if (this.sessionActive) {
          console.log(`⏱️  Recording stopped at ${adjustedHour}:${adjustedMinute.toString().padStart(2, '0')} IST (reached ${this.recordUntilHour}:00 limit)`);
          this.tracker.endSession('complete');
          this.sessionActive = false;
        }
        return false;
      }

      if (this.enforceMarketHours) {
        const status = getMarketStatus(tickDate);
        if (status.phase !== 'LIVE') return false;
      }

      // NEW: Start tracking session if not already active
      if (!this.sessionActive) {
        this.tracker.startSession(dateStr);
        this.sessionActive = true;
        console.log(`📝 Started recording session for ${dateStr} (until ${this.recordUntilHour}:00 PM IST)`);
      }

      this._ensureStream(dateStr);
      this.buffer.push(formatTickCsvRow(tick));
      this.recordedCount++;
      this.lastTickAt = tsMs;
      
      // NEW: Track this tick
      this.tracker.recordTick(tsMs);

      if (this.buffer.length >= this.bufferSize) {
        this.flushBuffer();
      } else if (!this.flushTimer) {
        this.flushTimer = setTimeout(() => {
          this.flushTimer = null;
          this.flushBuffer();
        }, this.flushIntervalMs);
        this.flushTimer.unref?.();
      }
      return true;
    } catch (error) {
      this.lastError = error.message;
      return false;
    }
  }

  async close() {
    if (this._closingPromise) return this._closingPromise;
    
    // NEW: Finalize tracking session
    if (this.sessionActive) {
      this.tracker.finalizeRange(Date.now(), 'app_shutdown');
      this.tracker.endSession('interrupted');
      this.sessionActive = false;
    }
    
    // ... rest of existing close code ...
  }

  status() {
    const cfg = loadReplayConfig(this.configPath);
    const currentStatus = this.currentDate ? this.tracker.getStatus(this.currentDate) : null;  // NEW
    
    return {
      autoRecord: cfg.autoRecord !== false,
      retentionDays: cfg.retentionDays ?? 60,
      recordUntilHour: this.recordUntilHour,  // NEW
      currentDate: this.currentDate,
      sessionActive: this.sessionActive,  // NEW
      recordedCount: this.recordedCount,
      lastTickAt: this.lastTickAt,
      lastError: this.lastError,
      tapesCount: this.listDates().length,
      currentSession: currentStatus,  // NEW
    };
  }

  // NEW METHOD
  getTracker() {
    return this.tracker;
  }
}
