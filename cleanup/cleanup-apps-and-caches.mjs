#!/usr/bin/env node

/**
 * Thin CLI wrapper around the unified engine in
 * ../skills/cleanup-obsolete-apps/scripts/scan-obsolete-apps.mjs
 *
 * Defaults to dry-run scanning with --include-caches enabled so it remains
 * a drop-in replacement for the retired CommonJS cleanup-apps-and-caches.js.
 */

import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const here = path.dirname(fileURLToPath(import.meta.url));
const engine = path.resolve(
  here,
  "..",
  "skills",
  "cleanup-obsolete-apps",
  "scripts",
  "scan-obsolete-apps.mjs"
);

const userArgs = process.argv.slice(2);
const hasIncludeCaches = userArgs.includes("--include-caches") || userArgs.includes("--all");
const args = hasIncludeCaches || userArgs.includes("--remove") ? userArgs : ["--include-caches", ...userArgs];

const result = spawnSync(process.execPath, [engine, ...args], { stdio: "inherit" });
process.exit(result.status ?? 0);
