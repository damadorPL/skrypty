#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";

const PROTECTED_HOME_DIRS = new Set([
  "appdata",
  "application data",
  "contacts",
  "cookies",
  "desktop",
  "documents",
  "downloads",
  "favorites",
  "links",
  "local settings",
  "music",
  "my documents",
  "nethood",
  "onedrive",
  "pictures",
  "printhood",
  "recent",
  "saved games",
  "searches",
  "sendto",
  "start menu",
  "templates",
  "videos",
  ".ssh",
  ".gnupg",
  ".aws",
  ".azure",
  ".config",
  ".local",
  ".gemini",
  ".claude",
  ".codex",
  ".vscode",
  ".docker",
  ".npm",
  ".nuget",
  ".dotnet",
]);

const PROTECTED_APPDATA_DIRS = new Set([
  "microsoft",
  "windows",
  "packages",
  "programs",
  "temp",
  "cache",
  "crashdumps",
  "d3dscache",
  "fontconfig",
  "google",
  "mozilla",
  "low",
  "locallow",
  "roaming",
  "local",
  "squirrel",
  "antigravity",
  "gemini",
]);

const UPGRADE_LEFTOVER_RE =
  /^(?:.*\.old|.*\.bak|old_status|old_version.*|upgrade_backup.*|staging|temp_update|update_temp|squirreltemp|installer[-_]?cache)$/i;

const VERSION_DIR_RE = /^(?:app-|v|version[-_]?)?(\d+(?:\.\d+){1,3})(?:[-+].*)?$/i;

function parseArgs(argv) {
  const opts = {
    home: os.homedir(),
    json: false,
    remove: false,
    permanent: false,
    pathsFile: null,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--home" && argv[i + 1]) {
      opts.home = path.resolve(argv[++i]);
    } else if (arg === "--json") {
      opts.json = true;
    } else if (arg === "--remove") {
      opts.remove = true;
    } else if (arg === "--permanent") {
      opts.permanent = true;
    } else if (arg === "--paths-file" && argv[i + 1]) {
      opts.pathsFile = path.resolve(argv[++i]);
    }
  }
  return opts;
}

function runPowerShellJson(script) {
  try {
    const out = execFileSync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", script],
      { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }
    ).trim();
    if (!out) return [];
    const parsed = JSON.parse(out);
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    return [];
  }
}

function getInstalledApps() {
  const psScript = `
    $paths = @(
      'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*',
      'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*',
      'HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'
    )
    $apps = Get-ItemProperty $paths -ErrorAction SilentlyContinue |
      Where-Object { $_.DisplayName } |
      Select-Object DisplayName, DisplayVersion, InstallLocation, DisplayIcon, UninstallString, Publisher
    $apps | ConvertTo-Json -Depth 2 -Compress
  `;
  return runPowerShellJson(psScript);
}

function getRunningProcessPaths() {
  const psScript = `
    Get-Process -ErrorAction SilentlyContinue |
      Where-Object { $_.Path } |
      Select-Object -ExpandProperty Path -Unique |
      ConvertTo-Json -Compress
  `;
  return runPowerShellJson(psScript).map((p) => String(p).toLowerCase());
}

function normalizeName(name) {
  return name.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function parseVersion(verStr) {
  const match = String(verStr || "").match(VERSION_DIR_RE);
  if (!match) return null;
  return match[1].split(".").map((n) => Number.parseInt(n, 10));
}

function compareVersions(a, b) {
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i += 1) {
    const av = a[i] ?? 0;
    const bv = b[i] ?? 0;
    if (av !== bv) return av - bv;
  }
  return 0;
}

function getDirSize(dirPath, maxDepth = 6, depth = 0) {
  if (depth > maxDepth) return 0;
  let total = 0;
  let entries;
  try {
    entries = fs.readdirSync(dirPath, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const full = path.join(dirPath, entry.name);
    try {
      if (entry.isDirectory()) {
        total += getDirSize(full, maxDepth, depth + 1);
      } else if (entry.isFile()) {
        total += fs.statSync(full).size;
      }
    } catch {
      // Ignore unreadable files
    }
  }
  return total;
}

function isPathRunning(targetPath, runningPaths) {
  const normTarget = targetPath.toLowerCase() + path.sep;
  return runningPaths.some((p) => p.startsWith(normTarget));
}

function safeReaddirDirs(dirPath) {
  try {
    return fs
      .readdirSync(dirPath, { withFileTypes: true })
      .filter((e) => e.isDirectory() && !e.isSymbolicLink());
  } catch {
    return [];
  }
}

function matchInstalledApp(dirName, dirPath, installedApps) {
  const normDir = normalizeName(dirName);
  const normPath = dirPath.toLowerCase();
  if (!normDir) return null;

  for (const app of installedApps) {
    const pathCandidates = [app.InstallLocation, app.DisplayIcon, app.UninstallString]
      .filter(Boolean)
      .map((p) => String(p).toLowerCase());

    if (pathCandidates.some((p) => p.includes(normPath))) {
      return app;
    }

    const normApp = normalizeName(app.DisplayName || "");
    if (!normApp) continue;

    if (normApp === normDir) {
      return app;
    }
    if (normDir.length >= 5 && normApp.length >= 5) {
      if (normApp.startsWith(normDir) || normDir.startsWith(normApp)) {
        return app;
      }
    }
  }
  return null;
}

function scanDirectoryForVersionsAndLeftovers(appDirPath, appName, installedApp, runningPaths, findings) {
  const subdirs = safeReaddirDirs(appDirPath);
  const versioned = [];

  for (const sub of subdirs) {
    const fullSub = path.join(appDirPath, sub.name);
    if (UPGRADE_LEFTOVER_RE.test(sub.name)) {
      if (!isPathRunning(fullSub, runningPaths)) {
        findings.push({
          confidence: "high",
          category: "upgrade-leftover",
          app: appName,
          path: fullSub,
          detectedVersion: sub.name,
          installedVersion: installedApp?.DisplayVersion || null,
          sizeBytes: getDirSize(fullSub),
        });
      }
      continue;
    }

    const parsed = parseVersion(sub.name);
    if (parsed) {
      versioned.push({ name: sub.name, fullPath: fullSub, parsed });
    }
  }

  if (versioned.length > 1) {
    versioned.sort((a, b) => compareVersions(b.parsed, a.parsed));
    const newest = versioned[0];
    for (let i = 1; i < versioned.length; i += 1) {
      const old = versioned[i];
      if (!isPathRunning(old.fullPath, runningPaths)) {
        findings.push({
          confidence: "high",
          category: "obsolete-version",
          app: appName,
          path: old.fullPath,
          detectedVersion: old.name,
          installedVersion: installedApp?.DisplayVersion || newest.name,
          sizeBytes: getDirSize(old.fullPath),
        });
      }
    }
  }
}

function scanHome(homeDir) {
  const installedApps = getInstalledApps();
  const runningPaths = getRunningProcessPaths();
  const findings = [];

  const scanRoots = [
    {
      dir: path.join(homeDir, "AppData", "Local", "Programs"),
      orphanConfidence: "medium",
      orphanCategory: "orphaned-program",
    },
    {
      dir: path.join(homeDir, "AppData", "Local"),
      orphanConfidence: "low",
      orphanCategory: "orphaned-data",
    },
    {
      dir: path.join(homeDir, "AppData", "Roaming"),
      orphanConfidence: "low",
      orphanCategory: "orphaned-data",
    },
  ];

  for (const root of scanRoots) {
    const dirs = safeReaddirDirs(root.dir);
    for (const dir of dirs) {
      const lower = dir.name.toLowerCase();
      if (PROTECTED_APPDATA_DIRS.has(lower)) continue;

      const fullPath = path.join(root.dir, dir.name);
      if (isPathRunning(fullPath, runningPaths)) continue;

      const matched = matchInstalledApp(dir.name, fullPath, installedApps);

      if (UPGRADE_LEFTOVER_RE.test(dir.name)) {
        findings.push({
          confidence: "high",
          category: "upgrade-leftover",
          app: dir.name,
          path: fullPath,
          detectedVersion: dir.name,
          installedVersion: matched?.DisplayVersion || null,
          sizeBytes: getDirSize(fullPath),
        });
        continue;
      }

      scanDirectoryForVersionsAndLeftovers(fullPath, dir.name, matched, runningPaths, findings);

      if (!matched && root.orphanConfidence === "medium") {
        findings.push({
          confidence: root.orphanConfidence,
          category: root.orphanCategory,
          app: dir.name,
          path: fullPath,
          detectedVersion: null,
          installedVersion: null,
          sizeBytes: getDirSize(fullPath),
        });
      }
    }
  }

  // Scan top-level home directory for leftover upgrade/versioned folders
  for (const dir of safeReaddirDirs(homeDir)) {
    const lower = dir.name.toLowerCase();
    if (PROTECTED_HOME_DIRS.has(lower)) continue;
    const fullPath = path.join(homeDir, dir.name);
    if (isPathRunning(fullPath, runningPaths)) continue;

    if (UPGRADE_LEFTOVER_RE.test(dir.name)) {
      findings.push({
        confidence: "high",
        category: "upgrade-leftover",
        app: dir.name,
        path: fullPath,
        detectedVersion: dir.name,
        installedVersion: null,
        sizeBytes: getDirSize(fullPath),
      });
    } else {
      const matched = matchInstalledApp(dir.name, fullPath, installedApps);
      scanDirectoryForVersionsAndLeftovers(fullPath, dir.name, matched, runningPaths, findings);
    }
  }

  return {
    homeDir,
    installedAppsCount: installedApps.length,
    findings,
  };
}

function isProtectedPath(targetPath, homeDir) {
  const resolved = path.resolve(targetPath);
  const resolvedHome = path.resolve(homeDir);
  if (resolved === resolvedHome || !resolved.toLowerCase().startsWith(resolvedHome.toLowerCase() + path.sep)) {
    return true;
  }
  const rel = path.relative(resolvedHome, resolved);
  const firstSegment = rel.split(path.sep)[0].toLowerCase();
  if (PROTECTED_HOME_DIRS.has(firstSegment) && rel.split(path.sep).length === 1) {
    return true;
  }
  return false;
}

function removePaths(pathsFile, homeDir, permanent) {
  if (!pathsFile || !fs.existsSync(pathsFile)) {
    console.error("Error: --paths-file is required and must point to an existing JSON array file.");
    process.exit(1);
  }
  const targets = JSON.parse(fs.readFileSync(pathsFile, "utf8"));
  if (!Array.isArray(targets)) {
    console.error("Error: paths file must contain a JSON array of absolute paths.");
    process.exit(1);
  }

  const runningPaths = getRunningProcessPaths();
  const results = [];

  for (const target of targets) {
    const resolved = path.resolve(target);
    if (isProtectedPath(resolved, homeDir)) {
      results.push({ path: resolved, status: "skipped", reason: "protected-path" });
      continue;
    }
    if (!fs.existsSync(resolved)) {
      results.push({ path: resolved, status: "skipped", reason: "not-found" });
      continue;
    }
    if (isPathRunning(resolved, runningPaths)) {
      results.push({ path: resolved, status: "skipped", reason: "process-running" });
      continue;
    }

    try {
      if (permanent) {
        fs.rmSync(resolved, { recursive: true, force: true });
        results.push({ path: resolved, status: "deleted-permanently" });
      } else {
        const escaped = resolved.replace(/'/g, "''");
        execFileSync(
          "powershell.exe",
          [
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            `Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory('${escaped}', 'OnlyErrorDialogs', 'SendToRecycleBin')`,
          ],
          { encoding: "utf8" }
        );
        results.push({ path: resolved, status: "recycled" });
      }
    } catch (err) {
      results.push({ path: resolved, status: "error", reason: err.message });
    }
  }

  console.log(JSON.stringify(results, null, 2));
}

function formatMB(bytes) {
  return (bytes / (1024 * 1024)).toFixed(2);
}

const opts = parseArgs(process.argv.slice(2));

if (opts.remove) {
  removePaths(opts.pathsFile, opts.home, opts.permanent);
} else {
  const report = scanHome(opts.home);
  if (opts.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`Home: ${report.homeDir}`);
    console.log(`Installed apps indexed: ${report.installedAppsCount}`);
    console.log(`Findings: ${report.findings.length}`);
    console.log("");
    if (report.findings.length === 0) {
      console.log("No obsolete app versions or upgrade leftovers found.");
    } else {
      for (const f of report.findings) {
        console.log(
          `[${f.confidence.toUpperCase()}] (${f.category}) ${f.path} | size=${formatMB(f.sizeBytes)} MB | detected=${f.detectedVersion ?? "-"} | installed=${f.installedVersion ?? "-"}`
        );
      }
    }
  }
}
