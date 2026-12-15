/**
 * Extension to TapeSimulator that's aware of recording gaps
 * Shows "Data Not Available" for time ranges that weren't recorded
 */

import { RecordingTracker } from './recording-tracker.mjs';

export class GapAwareSimulator {
  constructor(simulator, tracker = null) {
    this.simulator = simulator;
    this.tracker = tracker || new RecordingTracker();
    this.recordingLog = null;
  }

  /**
   * Load with gap awareness
   */
  load() {
    const result = this.simulator.load();
    
    // Load recording log to know what gaps exist
    this.recordingLog = this.tracker.loadLog(this.simulator.dateStr);
    
    if (this.recordingLog) {
      console.log(`📊 Recording coverage for ${this.simulator.dateStr}:`);
      console.log(`   Recorded ranges: ${this.recordingLog.recordedRanges.length}`);
      console.log(`   Gaps: ${this.recordingLog.gaps.length}`);
      
      if (this.recordingLog.gaps.length > 0) {
        console.log('\n⚠️  Data gaps detected:');
        for (const gap of this.recordingLog.gaps) {
          console.log(`   ${this._formatTime(gap.start)} - ${this._formatTime(gap.end)} (${gap.duration_min} min) - ${gap.reason}`);
        }
      }
    }
    
    return {
      ...result,
      recordingLog: this.recordingLog,
      hasGaps: this.recordingLog?.gaps.length > 0,
    };
  }

  /**
   * Step with gap detection
   */
  async stepTo(target, options = {}) {
    const result = await this.simulator.stepTo(target, options);
    
    // Check if this checkpoint falls in a gap
    const cp = this.simulator.checkpoints[this.simulator.currentCheckpointIdx];
    const gapInfo = this._checkGap(cp.ts_ms);
    
    if (gapInfo.inGap) {
      return {
        ...result,
        dataAvailable: false,
        gapInfo,
        warning: `⚠️  No data recorded for this time period (${gapInfo.reason})`,
      };
    }
    
    // Check data quality for this checkpoint
    const qualityInfo = this._checkDataQuality(cp.ts_ms, result);
    
    return {
      ...result,
      dataAvailable: true,
      gapInfo,
      qualityInfo,
    };
  }

  /**
   * Check if timestamp falls in a recording gap
   */
  _checkGap(ts_ms) {
    if (!this.recordingLog || !this.recordingLog.gaps) {
      return { inGap: false };
    }

    for (const gap of this.recordingLog.gaps) {
      if (ts_ms >= gap.start && ts_ms <= gap.end) {
        return {
          inGap: true,
          gap,
          start: this._formatTime(gap.start),
          end: this._formatTime(gap.end),
          duration: gap.duration_min,
          reason: gap.reason || 'unknown',
        };
      }
    }

    return { inGap: false };
  }

  /**
   * Check data quality for this checkpoint
   */
  _checkDataQuality(ts_ms, stepResult) {
    if (!this.recordingLog || !this.recordingLog.recordedRanges) {
      return { quality: 'unknown', message: 'No recording log available' };
    }

    // Find the range this checkpoint belongs to
    const range = this.recordingLog.recordedRanges.find(
      r => ts_ms >= r.start && ts_ms <= r.end
    );

    if (!range) {
      return { 
        quality: 'missing', 
        message: 'No data recorded for this time'
      };
    }

    // Check if we have a reasonable amount of ticks
    const expectedTicksPerMin = 50; // Rough estimate for 218 stocks
    const expectedTicks = range.duration_min * expectedTicksPerMin;
    const actualTicks = range.ticks;
    const coveragePercent = (actualTicks / expectedTicks) * 100;

    let quality, message;
    if (coveragePercent >= 80) {
      quality = 'good';
      message = 'Full data coverage';
    } else if (coveragePercent >= 50) {
      quality = 'partial';
      message = `Partial data (${Math.round(coveragePercent)}% coverage)`;
    } else {
      quality = 'poor';
      message = `Poor data quality (${Math.round(coveragePercent)}% coverage)`;
    }

    return {
      quality,
      message,
      actualTicks,
      expectedTicks,
      coveragePercent: Math.round(coveragePercent),
      range: {
        start: this._formatTime(range.start),
        end: this._formatTime(range.end),
        duration: range.duration_min,
      },
    };
  }

  /**
   * Get all gaps for UI to display
   */
  getGaps() {
    if (!this.recordingLog) return [];
    
    return (this.recordingLog.gaps || []).map(gap => ({
      start: this._formatTime(gap.start),
      startMs: gap.start,
      end: this._formatTime(gap.end),
      endMs: gap.end,
      duration: gap.duration_min,
      reason: gap.reason || 'unknown',
    }));
  }

  /**
   * Get recording summary for UI
   */
  getRecordingSummary() {
    if (!this.recordingLog) {
      return {
        available: false,
        message: 'No recording log found',
      };
    }

    const totalTicks = this.recordingLog.recordedRanges.reduce((sum, r) => sum + r.ticks, 0);
    const totalRecorded = this.recordingLog.recordedRanges.reduce((sum, r) => sum + r.duration_min, 0);
    const totalGaps = this.recordingLog.gaps.reduce((sum, g) => sum + g.duration_min, 0);
    const coveragePercent = totalRecorded / (totalRecorded + totalGaps) * 100;

    return {
      available: true,
      date: this.recordingLog.date,
      status: this.recordingLog.status,
      totalTicks,
      totalRecorded: `${totalRecorded} minutes`,
      totalGaps: `${totalGaps} minutes`,
      coveragePercent: Math.round(coveragePercent),
      ranges: this.recordingLog.recordedRanges.length,
      gaps: this.recordingLog.gaps.length,
      message: totalGaps === 0 
        ? '✓ Complete recording with no gaps'
        : `⚠️  ${this.recordingLog.gaps.length} gap(s) detected (${totalGaps} minutes missing)`,
    };
  }

  _formatTime(ts_ms) {
    return new Date(ts_ms).toLocaleTimeString('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'Asia/Kolkata',
    });
  }

  // Delegate all other methods to the simulator
  reset() { return this.simulator.reset(); }
  detail(...args) { return this.simulator.detail(...args); }
  flow(...args) { return this.simulator.flow(...args); }
  play(...args) { return this.simulator.play(...args); }
  pause() { return this.simulator.pause(); }
  async runFullDayAudit(...args) { return this.simulator.runFullDayAudit(...args); }
  
  get dateStr() { return this.simulator.dateStr; }
  get checkpoints() { return this.simulator.checkpoints; }
  get currentCheckpointIdx() { return this.simulator.currentCheckpointIdx; }
  get cursor() { return this.simulator.cursor; }
  get rows() { return this.simulator.rows; }
  get lastSnapshot() { return this.simulator.lastSnapshot; }
  get lastBoard() { return this.simulator.lastBoard; }
}
