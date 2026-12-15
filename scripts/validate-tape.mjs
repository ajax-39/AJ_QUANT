#!/usr/bin/env node
/**
 * CLI tool to validate replay tape files
 * Usage:
 *   node scripts/validate-tape.mjs 2026-12-15
 *   node scripts/validate-tape.mjs 2026-12-15 --repair
 *   node scripts/validate-tape.mjs --all
 */

import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  TapeValidator,
  attemptTapeRepair,
} from "../server/replay/tape-validator.mjs";
import {
  TickRecorder,
  DEFAULT_TAPES_DIR,
} from "../server/replay/tick-recorder-plain-csv.mjs";

const args = process.argv.slice(2);
const shouldRepair = args.includes("--repair");
const validateAll = args.includes("--all");
const dateArg = args.find((a) => /^\d{4}-\d{2}-\d{2}$/.test(a));

console.log("\n📼 Orderbook Replay Tape Validator\n");

const recorder = new TickRecorder({ tapesDir: DEFAULT_TAPES_DIR });

if (validateAll) {
  console.log("🔍 Validating all tapes...\n");
  const dates = recorder.listDates();

  if (dates.length === 0) {
    console.log("No tape files found.\n");
    process.exit(0);
  }

  let valid = 0;
  let invalid = 0;
  const issues = [];

  for (const date of dates) {
    const filePath = recorder.getFilePath(date);
    const validator = new TapeValidator();
    const result = validator.validate(filePath);

    if (result.valid) {
      valid++;
      const warnings =
        result.warnings.length > 0
          ? ` (${result.warnings.length} warnings)`
          : "";
      console.log(
        `✓ ${date}${warnings} - ${result.stats.dataRows} rows, ${result.stats.symbolCount} symbols`,
      );
    } else {
      invalid++;
      console.log(`✗ ${date} - CORRUPTED`);
      issues.push({ date, errors: result.errors });
    }
  }

  console.log(`\n📊 Summary: ${valid} valid, ${invalid} corrupted\n`);

  if (issues.length > 0) {
    console.log("❌ Corrupted tapes:\n");
    for (const { date, errors } of issues) {
      console.log(`  ${date}:`);
      for (const err of errors) {
        console.log(`    - ${err}`);
      }
    }
    console.log(
      "\n💡 To attempt repair: node scripts/validate-tape.mjs <date> --repair\n",
    );
    process.exit(1);
  }

  process.exit(0);
}

if (!dateArg) {
  console.error("❌ Error: Date required (YYYY-MM-DD format)");
  console.log("\nUsage:");
  console.log("  node scripts/validate-tape.mjs 2026-12-15");
  console.log("  node scripts/validate-tape.mjs 2026-12-15 --repair");
  console.log("  node scripts/validate-tape.mjs --all\n");
  process.exit(1);
}

const filePath = recorder.getFilePath(dateArg);
console.log(`📁 Validating: ${filePath}\n`);

const validator = new TapeValidator();
const result = validator.validate(filePath);

if (result.valid) {
  console.log("✅ Validation PASSED\n");

  if (result.stats) {
    console.log("📊 Statistics:");
    console.log(`  File size: ${result.stats.fileSizeMB} MB`);
    console.log(`  Total rows: ${result.stats.dataRows.toLocaleString()}`);
    console.log(
      `  Symbols: ${result.stats.symbolCount} (${result.stats.symbols.slice(0, 10).join(", ")}${result.stats.symbols.length > 10 ? "..." : ""})`,
    );
    if (result.stats.timeRange) {
      console.log(
        `  Time range: ${result.stats.timeRange.start} - ${result.stats.timeRange.end}`,
      );
    }
  }

  if (result.warnings.length > 0) {
    console.log("\n⚠️  Warnings:");
    for (const warning of result.warnings) {
      console.log(`  - ${warning}`);
    }
  }

  console.log("");
  process.exit(0);
} else {
  console.log("❌ Validation FAILED\n");
  console.log("Errors:");
  for (const error of result.errors) {
    console.log(`  - ${error}`);
  }
  console.log("");

  if (!shouldRepair) {
    console.log("💡 To attempt repair, run:");
    console.log(`   node scripts/validate-tape.mjs ${dateArg} --repair\n`);
    process.exit(1);
  }

  console.log("🔧 Attempting to repair...\n");
  const repair = attemptTapeRepair(filePath);

  if (repair.success) {
    console.log(
      `✅ Repair ${repair.hasErrors ? "partially" : "fully"} successful!`,
    );
    console.log(`   ${repair.message}`);
    console.log(`   Recovered ${repair.recoveredLines} data rows`);
    console.log(`   Output: ${repair.outputPath}\n`);

    console.log("📌 Next steps:");
    console.log(
      `   1. Validate the repaired file: node scripts/validate-tape.mjs ${dateArg}`,
    );
    console.log(`   2. If valid, replace the original:`);
    console.log(`      mv "${repair.outputPath}" "${filePath}"\n`);

    process.exit(0);
  } else {
    console.log(`❌ Repair failed: ${repair.reason}\n`);
    console.log(
      "The file cannot be recovered. You need to record a new tape for this date.\n",
    );
    process.exit(1);
  }
}
