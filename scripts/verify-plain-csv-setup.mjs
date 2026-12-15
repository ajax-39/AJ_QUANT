#!/usr/bin/env node
/**
 * Verification script to confirm plain CSV setup is working
 * Run this to verify the migration from gzip to plain CSV
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

console.log('\n🔍 Verifying Plain CSV Setup\n');
console.log('=' .repeat(60) + '\n');

let errors = 0;
let warnings = 0;

// Check 1: Verify imports in utility-api.mjs
console.log('1️⃣  Checking server/utility-api.mjs...');
const utilityApiPath = path.join(ROOT, 'server', 'utility-api.mjs');
const utilityApiContent = fs.readFileSync(utilityApiPath, 'utf8');

if (utilityApiContent.includes('tick-recorder-plain-csv.mjs')) {
  console.log('   ✅ Imports tick-recorder-plain-csv.mjs');
} else if (utilityApiContent.includes('tick-recorder.mjs')) {
  console.log('   ❌ ERROR: Still imports old tick-recorder.mjs');
  errors++;
} else {
  console.log('   ⚠️  WARNING: TickRecorder import not found');
  warnings++;
}

// Check 2: Verify imports in replay-api.mjs
console.log('\n2️⃣  Checking server/replay/replay-api.mjs...');
const replayApiPath = path.join(ROOT, 'server', 'replay', 'replay-api.mjs');
const replayApiContent = fs.readFileSync(replayApiPath, 'utf8');

if (replayApiContent.includes('tick-recorder-plain-csv.mjs')) {
  console.log('   ✅ Imports tick-recorder-plain-csv.mjs');
} else if (replayApiContent.includes('tick-recorder.mjs')) {
  console.log('   ❌ ERROR: Still imports old tick-recorder.mjs');
  errors++;
} else {
  console.log('   ⚠️  WARNING: TickRecorder import not found');
  warnings++;
}

if (replayApiContent.includes('.csv.gz')) {
  console.log('   ❌ ERROR: Contains hardcoded .csv.gz references');
  errors++;
} else {
  console.log('   ✅ No hardcoded .csv.gz paths');
}

// Check 3: Verify validate-tape script
console.log('\n3️⃣  Checking scripts/validate-tape.mjs...');
const validateTapePath = path.join(ROOT, 'scripts', 'validate-tape.mjs');
const validateTapeContent = fs.readFileSync(validateTapePath, 'utf8');

if (validateTapeContent.includes('tick-recorder-plain-csv.mjs')) {
  console.log('   ✅ Imports tick-recorder-plain-csv.mjs');
} else if (validateTapeContent.includes('tick-recorder.mjs')) {
  console.log('   ❌ ERROR: Still imports old tick-recorder.mjs');
  errors++;
} else {
  console.log('   ⚠️  WARNING: TickRecorder import not found');
  warnings++;
}

// Check 4: Verify tape-validator supports both formats
console.log('\n4️⃣  Checking server/replay/tape-validator.mjs...');
const validatorPath = path.join(ROOT, 'server', 'replay', 'tape-validator.mjs');
const validatorContent = fs.readFileSync(validatorPath, 'utf8');

if (validatorContent.includes('isGzip')) {
  console.log('   ✅ Detects both gzip and plain CSV formats');
} else {
  console.log('   ⚠️  WARNING: May not handle both formats');
  warnings++;
}

// Check 5: Verify plain CSV recorder exists
console.log('\n5️⃣  Checking tick-recorder-plain-csv.mjs exists...');
const plainCsvPath = path.join(ROOT, 'server', 'replay', 'tick-recorder-plain-csv.mjs');

if (fs.existsSync(plainCsvPath)) {
  console.log('   ✅ Plain CSV recorder file exists');
  
  const plainCsvContent = fs.readFileSync(plainCsvPath, 'utf8');
  
  if (plainCsvContent.includes('class TickRecorderPlainCSV')) {
    console.log('   ✅ TickRecorderPlainCSV class found');
  } else {
    console.log('   ❌ ERROR: TickRecorderPlainCSV class not found');
    errors++;
  }
  
  if (plainCsvContent.includes('export const TickRecorder')) {
    console.log('   ✅ Exports TickRecorder for compatibility');
  } else {
    console.log('   ⚠️  WARNING: May not export TickRecorder alias');
    warnings++;
  }
  
  if (plainCsvContent.includes('RecordingTracker')) {
    console.log('   ✅ Includes gap tracking');
  } else {
    console.log('   ⚠️  WARNING: Gap tracking may not be integrated');
    warnings++;
  }
  
  if (plainCsvContent.includes('recordUntilHour')) {
    console.log('   ✅ Includes 12 PM time limit');
  } else {
    console.log('   ⚠️  WARNING: Time limit may not be configured');
    warnings++;
  }
} else {
  console.log('   ❌ ERROR: Plain CSV recorder file not found!');
  errors++;
}

// Check 6: Check for existing tapes
console.log('\n6️⃣  Checking existing tape files...');
const tapesDir = path.join(ROOT, 'data', 'replay-tapes');

if (fs.existsSync(tapesDir)) {
  const files = fs.readdirSync(tapesDir);
  const csvGz = files.filter(f => f.endsWith('.csv.gz'));
  const csv = files.filter(f => f.endsWith('.csv') && !f.endsWith('.csv.gz'));
  
  console.log(`   📊 Found ${csvGz.length} gzip files (.csv.gz)`);
  console.log(`   📊 Found ${csv.length} plain CSV files (.csv)`);
  
  if (csv.length > 0) {
    console.log(`   ✅ Plain CSV files already being created`);
    console.log(`      Latest: ${csv[csv.length - 1]}`);
  } else if (csvGz.length > 0) {
    console.log(`   ℹ️  Only gzip files exist (plain CSV will be created on next recording)`);
  } else {
    console.log(`   ℹ️  No tape files yet (will be created during market hours)`);
  }
} else {
  console.log('   ℹ️  Tapes directory does not exist yet (will be created on first recording)');
}

// Check 7: Verify recording logs directory
console.log('\n7️⃣  Checking recording logs setup...');
const logsDir = path.join(ROOT, 'data', 'recording-logs');

if (fs.existsSync(logsDir)) {
  const logs = fs.readdirSync(logsDir).filter(f => f.endsWith('.json'));
  console.log(`   ✅ Recording logs directory exists (${logs.length} logs)`);
  if (logs.length > 0) {
    console.log(`      Latest: ${logs[logs.length - 1]}`);
  }
} else {
  console.log('   ℹ️  Recording logs directory will be created on first recording');
}

// Summary
console.log('\n' + '='.repeat(60));
console.log('\n📊 VERIFICATION SUMMARY\n');

if (errors === 0 && warnings === 0) {
  console.log('✅ All checks passed! Plain CSV setup is complete.\n');
  console.log('Next steps:');
  console.log('  1. Start your server: npm start');
  console.log('  2. Wait for market hours (9:15-12:00 PM IST)');
  console.log('  3. Recording will automatically create .csv files');
  console.log('  4. Test crash recovery by killing and restarting the app\n');
} else {
  if (errors > 0) {
    console.log(`❌ ${errors} error(s) found - setup may not work correctly\n`);
  }
  if (warnings > 0) {
    console.log(`⚠️  ${warnings} warning(s) found - review recommended\n`);
  }
}

console.log('To test the setup:');
console.log('  node scripts/check-recording-status.mjs --today');
console.log('  node scripts/validate-tape.mjs --all\n');

process.exit(errors > 0 ? 1 : 0);
