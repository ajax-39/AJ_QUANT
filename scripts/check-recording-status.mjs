#!/usr/bin/env node
/**
 * Check recording status and gaps for replay tapes
 * Usage:
 *   node scripts/check-recording-status.mjs 2026-12-15
 *   node scripts/check-recording-status.mjs --all
 *   node scripts/check-recording-status.mjs --today
 */

import { RecordingTracker } from '../server/replay/recording-tracker.mjs';
import { getISTParts } from '../server/replay/clock.mjs';

const args = process.argv.slice(2);
const checkAll = args.includes('--all');
const checkToday = args.includes('--today');
const dateArg = args.find((a) => /^\d{4}-\d{2}-\d{2}$/.test(a));

console.log('\n📊 Recording Status Check\n');

const tracker = new RecordingTracker();

if (checkAll) {
  const sessions = tracker.listSessions();
  
  if (sessions.length === 0) {
    console.log('No recording sessions found.\n');
    process.exit(0);
  }

  console.log(`Found ${sessions.length} recording session(s):\n`);

  for (const session of sessions) {
    const icon = session.gaps === 0 ? '✓' : '⚠️ ';
    const gapText = session.gaps === 0 ? '' : ` (${session.gaps} gap${session.gaps > 1 ? 's' : ''})`;
    console.log(`${icon} ${session.date} - ${session.status} - ${session.coveragePercent}% coverage${gapText}`);
    console.log(`   ${session.ranges} range(s), ${session.totalTicks.toLocaleString()} ticks, ${session.totalDuration} min recorded`);
    
    if (session.gaps > 0) {
      console.log(`   Missing: ${session.totalGaps} minutes\n`);
    } else {
      console.log('');
    }
  }

  const withGaps = sessions.filter(s => s.gaps > 0).length;
  console.log(`Summary: ${sessions.length - withGaps} complete, ${withGaps} with gaps\n`);
  process.exit(0);
}

const dateStr = checkToday ? getISTParts().dateStr : dateArg;

if (!dateStr) {
  console.error('❌ Error: Date required (YYYY-MM-DD format)');
  console.log('\nUsage:');
  console.log('  node scripts/check-recording-status.mjs 2026-12-15');
  console.log('  node scripts/check-recording-status.mjs --today');
  console.log('  node scripts/check-recording-status.mjs --all\n');
  process.exit(1);
}

console.log(`📅 Date: ${dateStr}\n`);

const status = tracker.getStatus(dateStr);

if (!status.recorded) {
  console.log('❌ No recording session found for this date.\n');
  console.log('This could mean:');
  console.log('  • Server was not running during market hours');
  console.log('  • Auto-record is disabled');
  console.log('  • Recording failed to start\n');
  process.exit(1);
}

console.log(`Status: ${status.status}`);
console.log(`Ranges: ${status.ranges} recorded period${status.ranges > 1 ? 's' : ''}`);
console.log(`Gaps: ${status.gaps} missing period${status.gaps > 1 ? 's' : ''}`);
console.log(`Total Ticks: ${status.totalTicks.toLocaleString()}`);
console.log(`Total Recorded: ${status.totalDuration} minutes`);
console.log(`Total Gaps: ${status.totalGaps} minutes`);
console.log(`Coverage: ${status.coveragePercent}%\n`);

if (status.ranges > 0) {
  console.log('Recorded Ranges:');
  for (const range of status.details.recordedRanges) {
    const start = new Date(range.start).toLocaleTimeString('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'Asia/Kolkata',
    });
    const end = new Date(range.end).toLocaleTimeString('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'Asia/Kolkata',
    });
    console.log(`  ✓ ${start} - ${end} (${range.duration_min} min, ${range.ticks.toLocaleString()} ticks)`);
  }
  console.log('');
}

if (status.gaps > 0) {
  console.log('Gaps:');
  for (const gap of status.details.gaps) {
    const start = new Date(gap.start).toLocaleTimeString('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'Asia/Kolkata',
    });
    const end = new Date(gap.end).toLocaleTimeString('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'Asia/Kolkata',
    });
    const reasonText = {
      'app_restart': 'Server restarted',
      'app_shutdown': 'Server shut down',
      'session_end': 'Recording ended',
      'unknown': 'Unknown reason',
    }[gap.reason] || gap.reason;
    console.log(`  ⚠️  ${start} - ${end} (${gap.duration_min} min) - ${reasonText}`);
  }
  console.log('\n💡 These gaps will show "Data Not Available" during replay.');
} else {
  console.log('✅ No gaps detected - complete recording!\n');
}

console.log('');
process.exit(0);
