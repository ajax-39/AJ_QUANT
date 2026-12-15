import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getISTParts } from './clock.mjs';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DEFAULT_LOG_DIR = path.join(ROOT_DIR, 'data', 'recording-logs');

/**
 * Recording Tracker - Maintains a log of what time ranges were successfully recorded.
 * Helps identify gaps when app crashes/restarts and attempts backfill.
 * 
 * Log format per date:
 * {
 *   date: "2026-12-15",
 *   recordingStart: 1734241500000,  // 09:15 IST
 *   recordingEnd: 1734251400000,    // 12:00 IST (target)
 *   recordedRanges: [
 *     { start: 1734241500000, end: 1734244500000, ticks: 15420 },  // 09:15-10:05
 *     { start: 1734246000000, end: 1734248000000, ticks: 10200 }   // 10:30-11:03 (gap at 10:05-10:30)
 *   ],
 *   gaps: [
 *     { start: 1734244500000, end: 1734246000000, reason: "app_restart" }  // 10:05-10:30
 *   ],
 *   status: "complete" | "partial" | "interrupted",
 *   lastUpdate: 1734251400000
 * }
 */
export class RecordingTracker {
  constructor({ logDir = DEFAULT_LOG_DIR } = {}) {
    this.logDir = logDir;
    this.currentLog = null;
    this.currentRangeStart = null;
    this.currentTickCount = 0;
    this.autoSaveTimer = null;
  }

  /**
   * Initialize tracking for a new recording session
   */
  startSession(dateStr = getISTParts().dateStr) {
    const logPath = this._getLogPath(dateStr);
    
    // Load existing log if present (resume interrupted session)
    if (fs.existsSync(logPath)) {
      try {
        this.currentLog = JSON.parse(fs.readFileSync(logPath, 'utf8'));
        console.log(`📝 Resumed recording session for ${dateStr} with ${this.currentLog.recordedRanges.length} existing ranges`);
      } catch (err) {
        console.warn(`⚠️  Failed to load existing log for ${dateStr}, starting fresh:`, err.message);
        this.currentLog = this._freshLog(dateStr);
      }
    } else {
      this.currentLog = this._freshLog(dateStr);
      console.log(`📝 Started new recording session for ${dateStr}`);
    }

    this.currentRangeStart = Date.now();
    this.currentTickCount = 0;
    
    // Auto-save every 30 seconds
    this._startAutoSave();
  }

  /**
   * Record a tick timestamp
   */
  recordTick(ts_ms) {
    if (!this.currentLog) return;
    
    this.currentTickCount++;
    
    // Update session end time
    this.currentLog.lastUpdate = ts_ms;
  }

  /**
   * Finalize current recording range and start a new one
   * Call this when app restarts or at regular intervals
   */
  finalizeRange(endTime = Date.now(), reason = null) {
    if (!this.currentLog || !this.currentRangeStart) return;

    const range = {
      start: this.currentRangeStart,
      end: endTime,
      ticks: this.currentTickCount,
      duration_min: Math.round((endTime - this.currentRangeStart) / 60000),
    };

    // Check for gap since last range
    const lastRange = this.currentLog.recordedRanges.at(-1);
    if (lastRange && this.currentRangeStart - lastRange.end > 60000) { // Gap > 1 min
      this.currentLog.gaps.push({
        start: lastRange.end,
        end: this.currentRangeStart,
        duration_min: Math.round((this.currentRangeStart - lastRange.end) / 60000),
        reason: reason || 'unknown',
      });
    }

    this.currentLog.recordedRanges.push(range);
    this._save();

    console.log(`✓ Finalized recording range: ${this._formatTime(range.start)} - ${this._formatTime(range.end)} (${range.ticks} ticks)`);

    // Reset for next range
    this.currentRangeStart = Date.now();
    this.currentTickCount = 0;
  }

  /**
   * End recording session and update status
   */
  endSession(status = 'complete') {
    if (!this.currentLog) return;

    this.finalizeRange(Date.now(), 'session_end');
    this.currentLog.status = status;
    this.currentLog.recordingEnd = Date.now();
    this._save();
    this._stopAutoSave();

    const totalTicks = this.currentLog.recordedRanges.reduce((sum, r) => sum + r.ticks, 0);
    const totalGaps = this.currentLog.gaps.length;
    const gapDuration = this.currentLog.gaps.reduce((sum, g) => sum + g.duration_min, 0);

    console.log(`📊 Recording session complete for ${this.currentLog.date}:`);
    console.log(`   Total ticks: ${totalTicks}`);
    console.log(`   Ranges: ${this.currentLog.recordedRanges.length}`);
    console.log(`   Gaps: ${totalGaps} (${gapDuration} minutes missing)`);

    this.currentLog = null;
    this.currentRangeStart = null;
  }

  /**
   * Check if we should backfill missing data
   */
  shouldBackfill(dateStr = getISTParts().dateStr) {
    const log = this.loadLog(dateStr);
    if (!log) return { needed: false };

    const gaps = log.gaps.filter(g => g.duration_min >= 5); // Only gaps > 5 min
    if (gaps.length === 0) return { needed: false };

    return {
      needed: true,
      gaps,
      totalMissing: gaps.reduce((sum, g) => sum + g.duration_min, 0),
    };
  }

  /**
   * Get recording status for a date
   */
  getStatus(dateStr = getISTParts().dateStr) {
    const log = this.loadLog(dateStr);
    if (!log) return { recorded: false };

    const totalTicks = log.recordedRanges.reduce((sum, r) => sum + r.ticks, 0);
    const totalDuration = log.recordedRanges.reduce((sum, r) => sum + r.duration_min, 0);
    const totalGaps = log.gaps.reduce((sum, g) => sum + g.duration_min, 0);
    const coverage = totalDuration > 0 ? ((totalDuration / (totalDuration + totalGaps)) * 100).toFixed(1) : 0;

    return {
      recorded: true,
      date: log.date,
      status: log.status,
      ranges: log.recordedRanges.length,
      gaps: log.gaps.length,
      totalTicks,
      totalDuration,
      totalGaps,
      coveragePercent: parseFloat(coverage),
      details: log,
    };
  }

  /**
   * Check if data exists for a specific time
   */
  hasDataAt(dateStr, ts_ms) {
    const log = this.loadLog(dateStr);
    if (!log) return false;

    return log.recordedRanges.some(r => ts_ms >= r.start && ts_ms <= r.end);
  }

  /**
   * Get all gaps for a date (for replay UI to show "data not available")
   */
  getGaps(dateStr) {
    const log = this.loadLog(dateStr);
    return log?.gaps || [];
  }

  /**
   * Load log for a specific date
   */
  loadLog(dateStr) {
    const logPath = this._getLogPath(dateStr);
    if (!fs.existsSync(logPath)) return null;

    try {
      return JSON.parse(fs.readFileSync(logPath, 'utf8'));
    } catch (err) {
      console.error(`Failed to load recording log for ${dateStr}:`, err.message);
      return null;
    }
  }

  /**
   * List all recorded dates with their status
   */
  listSessions() {
    fs.mkdirSync(this.logDir, { recursive: true });
    const files = fs.readdirSync(this.logDir).filter(f => f.endsWith('.json'));
    
    return files.map(f => {
      const dateStr = f.replace('.json', '');
      return this.getStatus(dateStr);
    }).sort((a, b) => b.date.localeCompare(a.date));
  }

  _freshLog(dateStr) {
    return {
      date: dateStr,
      recordingStart: Date.now(),
      recordingEnd: null,
      recordedRanges: [],
      gaps: [],
      status: 'recording',
      lastUpdate: Date.now(),
    };
  }

  _getLogPath(dateStr) {
    fs.mkdirSync(this.logDir, { recursive: true });
    return path.join(this.logDir, `${dateStr}.json`);
  }

  _save() {
    if (!this.currentLog) return;
    const logPath = this._getLogPath(this.currentLog.date);
    fs.writeFileSync(logPath, JSON.stringify(this.currentLog, null, 2), 'utf8');
  }

  _startAutoSave() {
    this._stopAutoSave();
    this.autoSaveTimer = setInterval(() => {
      if (this.currentLog && this.currentRangeStart) {
        // Create a temporary range for current progress
        const tempRange = {
          start: this.currentRangeStart,
          end: Date.now(),
          ticks: this.currentTickCount,
          duration_min: Math.round((Date.now() - this.currentRangeStart) / 60000),
          temporary: true,
        };
        
        // Remove any previous temp range and add new one
        this.currentLog.recordedRanges = this.currentLog.recordedRanges.filter(r => !r.temporary);
        this.currentLog.recordedRanges.push(tempRange);
        this.currentLog.lastUpdate = Date.now();
        this._save();
      }
    }, 30000); // Every 30 seconds

    this.autoSaveTimer.unref?.();
  }

  _stopAutoSave() {
    if (this.autoSaveTimer) {
      clearInterval(this.autoSaveTimer);
      this.autoSaveTimer = null;
    }
  }

  _formatTime(ts_ms) {
    return new Date(ts_ms).toLocaleTimeString('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'Asia/Kolkata',
    });
  }
}
