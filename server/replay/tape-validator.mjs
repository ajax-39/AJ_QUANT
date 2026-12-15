import fs from "node:fs";
import zlib from "node:zlib";

/**
 * Tape validation utility to check integrity before loading.
 * Prevents corrupted tapes from crashing the replay engine.
 */

export class TapeValidator {
  constructor() {
    this.errors = [];
    this.warnings = [];
  }

  /**
   * Validates a tape file for:
   * 1. File exists and is readable
   * 2. Format integrity (gzip or plain CSV)
   * 3. CSV format validity
   * 4. Data completeness
   * 5. Timestamp ordering
   *
   * @param {string} filePath - Path to the .csv.gz or .csv tape file
   * @returns {Object} Validation result with status, errors, warnings, and stats
   */
  validate(filePath) {
    this.errors = [];
    this.warnings = [];

    try {
      // Check 1: File existence and readability
      if (!fs.existsSync(filePath)) {
        this.errors.push(`File not found: ${filePath}`);
        return this._buildResult(false);
      }

      const stats = fs.statSync(filePath);
      if (stats.size === 0) {
        this.errors.push("File is empty (0 bytes)");
        return this._buildResult(false);
      }

      if (stats.size < 100) {
        this.warnings.push(
          `File is unusually small (${stats.size} bytes) - may contain no data`,
        );
      }

      // Check 2: Determine format and read content
      const rawBuf = fs.readFileSync(filePath);
      const isGzip = rawBuf[0] === 0x1f && rawBuf[1] === 0x8b;
      let text;

      if (isGzip) {
        // Gzip compressed file
        try {
          text = zlib.gunzipSync(rawBuf).toString("utf8");
        } catch (gzipError) {
          this.errors.push(`Gzip decompression failed: ${gzipError.message}`);
          this.errors.push(
            "The tape file is corrupted. This likely happened because:",
          );
          this.errors.push("  • Recording was interrupted mid-write");
          this.errors.push("  • The gzip stream was not properly closed");
          this.errors.push("  • File system issue during write");
          this.errors.push(
            "Action: Delete this tape file and record a new one.",
          );
          return this._buildResult(false);
        }
      } else {
        // Plain CSV file
        text = rawBuf.toString("utf8");
      }

      // Check 3: CSV format validation
      const lines = text.split(/\r?\n/).filter((l) => l.trim());
      if (lines.length === 0) {
        this.errors.push("Decompressed file contains no data");
        return this._buildResult(false);
      }

      const headerLine = lines[0];
      if (!headerLine.startsWith("ts_ms,")) {
        this.errors.push(
          'Missing or invalid CSV header (expected to start with "ts_ms,")',
        );
        return this._buildResult(false);
      }

      const headerCols = headerLine.split(",");
      if (headerCols.length < 32) {
        this.errors.push(
          `Header has only ${headerCols.length} columns (expected at least 32)`,
        );
        return this._buildResult(false);
      }

      // Check 4: Data rows validation
      const dataLines = lines.slice(1);
      if (dataLines.length === 0) {
        this.warnings.push("No data rows found (header only)");
        return this._buildResult(true, {
          fileSizeBytes: stats.size,
          totalLines: lines.length,
          dataRows: 0,
          symbols: [],
          timeRange: null,
        });
      }

      // Sample validation - check first, middle, and last rows
      const samplesToCheck = [
        { idx: 0, label: "first" },
        { idx: Math.floor(dataLines.length / 2), label: "middle" },
        { idx: dataLines.length - 1, label: "last" },
      ];

      const timestamps = [];
      const symbols = new Set();
      let malformedRows = 0;

      for (const { idx, label } of samplesToCheck) {
        const line = dataLines[idx];
        const parts = line.split(",");

        if (parts.length < 32) {
          this.errors.push(
            `Row ${idx + 2} (${label}) has only ${parts.length} columns (expected at least 32)`,
          );
          malformedRows++;
          continue;
        }

        const ts_ms = Number(parts[0]);
        const symbol = parts[1];

        if (!Number.isFinite(ts_ms) || ts_ms <= 0) {
          this.errors.push(
            `Row ${idx + 2} (${label}) has invalid timestamp: ${parts[0]}`,
          );
          malformedRows++;
        } else {
          timestamps.push(ts_ms);
        }

        if (!symbol || symbol.trim() === "") {
          this.warnings.push(`Row ${idx + 2} (${label}) has empty symbol`);
        } else {
          symbols.add(symbol.toUpperCase());
        }
      }

      if (malformedRows > 0 && malformedRows === samplesToCheck.length) {
        this.errors.push(
          "All sampled rows are malformed - tape is likely corrupted",
        );
        return this._buildResult(false);
      }

      // Check 5: Timestamp ordering
      if (timestamps.length >= 2) {
        for (let i = 1; i < timestamps.length; i++) {
          if (timestamps[i] < timestamps[i - 1]) {
            this.warnings.push(
              "Timestamps are not strictly increasing (data may be out of order)",
            );
            break;
          }
        }
      }

      // Full scan for symbols (sample first 1000 rows to avoid heavy processing)
      const scanLimit = Math.min(1000, dataLines.length);
      for (let i = 0; i < scanLimit; i++) {
        const parts = dataLines[i].split(",");
        if (parts[1]) symbols.add(parts[1].toUpperCase());
      }

      const timeRange =
        timestamps.length >= 2
          ? {
              start: new Date(timestamps[0]).toISOString().slice(11, 19),
              end: new Date(timestamps[timestamps.length - 1])
                .toISOString()
                .slice(11, 19),
            }
          : null;

      return this._buildResult(true, {
        fileSizeBytes: stats.size,
        fileSizeMB: (stats.size / (1024 * 1024)).toFixed(2),
        totalLines: lines.length,
        dataRows: dataLines.length,
        symbols: Array.from(symbols).sort(),
        symbolCount: symbols.size,
        timeRange,
        hasWarnings: this.warnings.length > 0,
      });
    } catch (error) {
      this.errors.push(`Validation failed: ${error.message}`);
      return this._buildResult(false);
    }
  }

  _buildResult(isValid, stats = null) {
    return {
      valid: isValid,
      errors: this.errors.slice(),
      warnings: this.warnings.slice(),
      stats: stats || null,
    };
  }

  /**
   * Quick check if a tape file is likely readable (checks both plain CSV and gzip)
   */
  static quickCheck(filePath) {
    try {
      if (!fs.existsSync(filePath))
        return { valid: false, reason: "File not found" };
      const stats = fs.statSync(filePath);
      if (stats.size === 0) return { valid: false, reason: "Empty file" };

      const buf = Buffer.alloc(2);
      const fd = fs.openSync(filePath, "r");
      fs.readSync(fd, buf, 0, 2, 0);
      fs.closeSync(fd);

      // Check if gzip (0x1f 0x8b) or plain CSV (should start with text)
      const isGzip = buf[0] === 0x1f && buf[1] === 0x8b;
      const isText = buf[0] >= 0x20 && buf[0] <= 0x7e; // Printable ASCII

      if (!isGzip && !isText) {
        return { valid: false, reason: "Not a valid CSV or gzip file" };
      }

      return { valid: true, format: isGzip ? "gzip" : "csv" };
    } catch (error) {
      return { valid: false, reason: error.message };
    }
  }
}

/**
 * Attempts to repair a corrupted tape file by:
 * 1. Attempting to decompress up to the corruption point
 * 2. Saving the recoverable portion
 *
 * @param {string} filePath - Path to corrupted .csv.gz file
 * @param {string} outputPath - Path to save repaired file (optional, defaults to .repaired.csv.gz)
 * @returns {Object} Repair result
 */
export function attemptTapeRepair(filePath, outputPath = null) {
  const output = outputPath || filePath.replace(".csv.gz", ".repaired.csv.gz");

  try {
    const rawBuf = fs.readFileSync(filePath);

    // Try to decompress with error tolerance
    const gunzip = zlib.createGunzip();
    let recoveredData = "";
    let errorOccurred = false;

    gunzip.on("data", (chunk) => {
      recoveredData += chunk.toString("utf8");
    });

    gunzip.on("error", (err) => {
      errorOccurred = true;
      console.error("Decompression error (attempting recovery):", err.message);
    });

    gunzip.write(rawBuf);
    gunzip.end();

    if (recoveredData.length === 0) {
      return {
        success: false,
        reason: "No data could be recovered",
      };
    }

    // Split into lines and validate
    const lines = recoveredData.split(/\r?\n/).filter((l) => l.trim());
    if (lines.length <= 1) {
      return {
        success: false,
        reason: "Only header recovered, no data rows",
      };
    }

    // Re-compress the recovered data
    const recompressed = zlib.gzipSync(lines.join("\n") + "\n");
    fs.writeFileSync(output, recompressed);

    return {
      success: true,
      recoveredLines: lines.length - 1, // Exclude header
      outputPath: output,
      hasErrors: errorOccurred,
      message: errorOccurred
        ? "Partial recovery - some data may be missing"
        : "Full recovery successful",
    };
  } catch (error) {
    return {
      success: false,
      reason: error.message,
    };
  }
}
