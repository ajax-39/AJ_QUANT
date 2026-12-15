import fs from "node:fs";
import path from "node:path";
import { sendJson } from "../http-response.mjs";
import {
  BaselineRecorder,
  DEFAULT_BASELINES_DIR,
  DEFAULT_REPLAY_CONFIG,
  loadReplayConfig,
  saveReplayConfig,
} from "./baseline-recorder.mjs";
import { TickRecorder, DEFAULT_TAPES_DIR } from "./tick-recorder-plain-csv.mjs";
import { TapeSimulator } from "./tape-simulator.mjs";
import { TapeValidator, attemptTapeRepair } from "./tape-validator.mjs";
import { RankLogRecorder } from "./rank-log-recorder.mjs";

function readJsonBody(req, limit = 65536) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size > limit) {
        reject(
          Object.assign(new Error("Request body too large"), { status: 413 }),
        );
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      if (!chunks.length) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(Object.assign(new Error("Invalid JSON body"), { status: 400 }));
      }
    });
    req.on("error", reject);
  });
}

function getStorageStats(tapesDir, baselinesDir) {
  let bytes = 0;
  let tapeFiles = 0;
  let baselineFiles = 0;
  for (const [dir, isTape] of [
    [tapesDir, true],
    [baselinesDir, false],
  ]) {
    if (!fs.existsSync(dir)) continue;
    for (const name of fs.readdirSync(dir)) {
      // Count both .csv and .gz files
      if (!name.endsWith(".gz") && !name.endsWith(".csv")) continue;
      try {
        const st = fs.statSync(path.join(dir, name));
        bytes += st.size;
        if (isTape) tapeFiles++;
        else baselineFiles++;
      } catch {
        // Ignore stat error
      }
    }
  }
  return {
    bytes,
    mb: Number((bytes / (1024 * 1024)).toFixed(2)),
    tapeFiles,
    baselineFiles,
  };
}

/**
 * Isolated HTTP API handler for /api/replay/*
 * Any error inside replay routes returns a clean JSON error without affecting live MarketService.
 */
export function createReplayApi({
  market,
  engines = null,
  tickRecorder = new TickRecorder(),
  baselineRecorder = new BaselineRecorder(),
  rankLogRecorder = new RankLogRecorder({ market, engines }),
  configPath = DEFAULT_REPLAY_CONFIG,
  tapesDir = DEFAULT_TAPES_DIR,
  baselinesDir = DEFAULT_BASELINES_DIR,
} = {}) {
  let activeSimulator = null;

  return async (req, res, url) => {
    const p = url.pathname;
    if (!p.startsWith("/api/replay/")) return false;

    try {
      if (req.method === "GET" && p === "/api/replay/dates") {
        const tapes = tickRecorder.listDates();
        // Quick validate each tape
        const tapeStatus = tapes.map((date) => {
          const filePath = tickRecorder.getFilePath(date);
          const quick = TapeValidator.quickCheck(filePath);
          return { date, valid: quick.valid, reason: quick.reason };
        });

        await sendJson(req, res, {
          tapes: tapeStatus.filter((t) => t.valid).map((t) => t.date),
          tapesWithStatus: tapeStatus,
          baselines: baselineRecorder.listDates(),
          config: loadReplayConfig(configPath),
          storage: getStorageStats(tapesDir, baselinesDir),
        });
        return true;
      }

      if (req.method === "GET" && p === "/api/replay/status") {
        await sendJson(req, res, {
          recorder: tickRecorder.status(),
          baseline: {
            datesCount: baselineRecorder.listDates().length,
            lastError: baselineRecorder.lastError,
          },
          simulation: activeSimulator
            ? {
                loaded: true,
                date: activeSimulator.dateStr,
                checkpointIdx: activeSimulator.currentCheckpointIdx,
                totalCheckpoints: activeSimulator.checkpoints.length,
                ticksProcessed: activeSimulator.cursor,
                totalTicks: activeSimulator.rows.length,
              }
            : { loaded: false },
        });
        return true;
      }

      if (req.method === "POST" && p === "/api/replay/config") {
        const body = await readJsonBody(req);
        const saved = saveReplayConfig(body, configPath);
        await sendJson(req, res, { ok: true, config: saved });
        return true;
      }

      if (req.method === "POST" && p === "/api/replay/load") {
        const body = await readJsonBody(req);
        const date = String(body.date || "").trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
          throw Object.assign(
            new Error("Valid date (YYYY-MM-DD) is required."),
            { status: 400 },
          );
        }

        // Validate tape before loading
        const tapePath = tickRecorder.getFilePath(date);
        const validator = new TapeValidator();
        const validation = validator.validate(tapePath);

        if (!validation.valid) {
          const errorMsg = `Tape file for ${date} is corrupted or invalid:\n${validation.errors.join("\n")}`;
          throw Object.assign(new Error(errorMsg), {
            status: 400,
            validation,
          });
        }

        if (validation.warnings.length > 0) {
          console.warn(
            `⚠️  Tape ${date} validation warnings:`,
            validation.warnings,
          );
        }

        const sim = new TapeSimulator({
          dateStr: date,
          baselinesDir,
          tapesDir,
          universe: market?.universe || [],
        });
        const meta = sim.load();
        activeSimulator = sim;
        await sendJson(req, res, {
          ok: true,
          ...meta,
          validation: {
            warnings: validation.warnings,
            stats: validation.stats,
          },
        });
        return true;
      }

      if (req.method === "POST" && p === "/api/replay/step") {
        if (!activeSimulator) {
          throw Object.assign(
            new Error(
              "No replay tape loaded. Select a date and load it first.",
            ),
            { status: 400 },
          );
        }
        const body = await readJsonBody(req);
        const target = body.checkpoint !== undefined ? body.checkpoint : 0;
        const window = body.window || "day";
        const engine = body.engine || "orderblock";
        const sort = body.sort || "SETUP_SCORE";
        const filter = body.filter || "ALL";
        const result = await activeSimulator.stepTo(target, { window, engine, sort, filter });
        await sendJson(req, res, result);
        return true;
      }

      if (req.method === "POST" && p === "/api/replay/reset") {
        if (!activeSimulator) {
          throw Object.assign(new Error("No replay tape loaded."), {
            status: 400,
          });
        }
        activeSimulator.reset();
        await sendJson(req, res, { ok: true, date: activeSimulator.dateStr });
        return true;
      }

      if (req.method === "POST" && p === "/api/replay/audit") {
        if (!activeSimulator) {
          throw Object.assign(new Error("No replay tape loaded."), {
            status: 400,
          });
        }
        const body = await readJsonBody(req);
        const audit = await activeSimulator.runFullDayAudit({
          window: body.window || "day",
        });
        await sendJson(req, res, audit);
        return true;
      }

      if (req.method === "GET" && p === "/api/replay/detail") {
        if (!activeSimulator) {
          throw Object.assign(new Error("No replay tape loaded."), {
            status: 400,
          });
        }
        const symbol = String(url.searchParams.get("symbol") || "")
          .toUpperCase()
          .trim();
        if (!symbol)
          throw Object.assign(new Error("Symbol is required."), {
            status: 400,
          });
        const window = url.searchParams.get("window") || "day";
        const detail = await activeSimulator.detail(symbol, { window });
        await sendJson(req, res, detail);
        return true;
      }

      if (req.method === "GET" && p === "/api/replay/flow") {
        if (!activeSimulator) {
          throw Object.assign(new Error("No replay tape loaded."), {
            status: 400,
          });
        }
        const window = url.searchParams.get("window") || "day";
        const flow = await activeSimulator.flow({ window });
        await sendJson(req, res, flow);
        return true;
      }

      if (req.method === "GET" && p === "/api/replay/rank-log/symbols") {
        const date = url.searchParams.get("date") || "";
        await sendJson(req, res, {
          date,
          symbols: rankLogRecorder.listSymbols(date),
        });
        return true;
      }

      if (req.method === "GET" && p === "/api/replay/rank-log") {
        const date = url.searchParams.get("date") || "";
        const engine = url.searchParams.get("engine") || "orderblock";
        const symbol = url.searchParams.get("symbol") || "";
        const result = await rankLogRecorder.getRankLog({ date, engine, symbol });
        await sendJson(req, res, result);
        return true;
      }

      throw Object.assign(new Error("Unknown replay API route"), {
        status: 404,
      });
    } catch (error) {
      res.writeHead(error.status || 400, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.end(
        req.method === "HEAD"
          ? undefined
          : JSON.stringify({ error: error.message }),
      );
      return true;
    }
  };
}
