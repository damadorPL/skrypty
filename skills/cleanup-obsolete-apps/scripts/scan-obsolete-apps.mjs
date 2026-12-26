#!/usr/bin/env node

/**
 * Unified Windows Obsolete Apps, Caches, PATH & System Audit Script
 * Zero external dependencies. Requires Node.js 18+ on Windows.
 *
 * Modes:
 *   node scan-obsolete-apps.mjs                                 Dry-run scan of home dir (high + medium)
 *   node scan-obsolete-apps.mjs --include-caches                Include dev-tool releases & Node/V8/npm/pnpm caches
 *   node scan-obsolete-apps.mjs --include-low                   Include low-confidence orphaned-data folders
 *   node scan-obsolete-apps.mjs --audit-path                    Audit stale/duplicate PATH entries & duplicate CLIs
 *   node scan-obsolete-apps.mjs --audit-system                  Read-only audit of Program Files & duplicate SDKs
 *   node scan-obsolete-apps.mjs --all                           Enable caches, PATH audit, and system audit
 *   node scan-obsolete-apps.mjs --json                          Output structured JSON
 *   node scan-obsolete-apps.mjs --emit-admin-script <out.ps1>   Generate elevated PS1 for system-scope findings
 *   node scan-obsolete-apps.mjs --remove --paths-file <in.json> Send approved home-scope paths to Recycle Bin
 *   node scan-obsolete-apps.mjs --remove --permanent --paths-file <in.json>  Permanently delete approved paths
 *   node scan-obsolete-apps.mjs --prune-pnpm                    Run `pnpm store prune` when removing caches
 *   node scan-obsolete-apps.mjs --home <dir>                    Override home directory to scan
 */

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

const PROTECTED_SYSTEM_DIRS = new Set([
  "common files",
  "internet explorer",
  "modifiablewindowsapps",
  "msbuild",
  "reference assemblies",
  "windows defender",
  "windows defender advanced threat protection",
  "windows mail",
  "windows media player",
  "windows nt",
  "windows photo viewer",
  "windows sidebar",
  "windowsapps",
  "windowspowershell",
  "windows kits",
  "uninstall information",
  "temp",
  "microsoft",
  "microsoft office 15",
  "microsoft.net",
  "microsoft sdks",
  "microsoft visual studio",
  "microsoft gameinput",
  "hyper-v",
  "application verifier",
  "packagemanagement",
  "winget",
  "wsl",
]);

const UPGRADE_LEFTOVER_RE =
  /^(?:.*\.old|.*\.bak|old_status|old_version.*|upgrade_backup.*|staging|temp_update|update_temp|squirreltemp|installer[-_]?cache|.+\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

const VERSION_DIR_RE = /^(?:app-|v|version[-_]?)?(\d+(?:\.\d+){1,3})(-[0-9a-z.-]+)?(?:\+.*)?$/i;

const CLI_CANDIDATES = [
  "node",
  "npm",
  "pnpm",
  "bun",
  "python",
  "py",
  "uv",
  "choco",
  "winget",
  "scoop",
  "rg",
  "ffmpeg",
  "git",
  "go",
  "dotnet",
  "rustc",
];

function parseArgs(argv) {
  const opts = {
    home: os.homedir(),
    json: false,
    includeCaches: false,
    includeLow: false,
    auditPath: false,
    auditSystem: false,
    prunePnpm: false,
    emitAdminScript: null,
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
    } else if (arg === "--include-caches") {
      opts.includeCaches = true;
    } else if (arg === "--include-low") {
      opts.includeLow = true;
    } else if (arg === "--audit-path") {
      opts.auditPath = true;
    } else if (arg === "--audit-system") {
      opts.auditSystem = true;
    } else if (arg === "--all") {
      opts.includeCaches = true;
      opts.auditPath = true;
      opts.auditSystem = true;
    } else if (arg === "--prune-pnpm") {
      opts.prunePnpm = true;
    } else if (arg === "--emit-admin-script" && argv[i + 1]) {
      opts.emitAdminScript = path.resolve(argv[++i]);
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
      Select-Object DisplayName, DisplayVersion, InstallLocation, DisplayIcon, UninstallString, QuietUninstallString, Publisher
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

function normalizePathEntry(p) {
  return String(p || "").trim().replace(/[\\/]+$/, "").toLowerCase();
}

function parseVersion(verStr) {
  const match = String(verStr || "").trim().match(VERSION_DIR_RE);
  if (!match) return null;
  const parts = match[1].split(".").map((n) => Number.parseInt(n, 10));
  const pre = match[2] ? match[2].slice(1) : "";
  return { parts, pre };
}

function compareVersions(a, b) {
  const len = Math.max(a.parts.length, b.parts.length);
  for (let i = 0; i < len; i += 1) {
    const av = a.parts[i] ?? 0;
    const bv = b.parts[i] ?? 0;
    if (av !== bv) return av - bv;
  }
  if (!a.pre && b.pre) return 1;
  if (a.pre && !b.pre) return -1;
  if (a.pre && b.pre) return a.pre.localeCompare(b.pre);
  return 0;
}

function getDirStats(dirPath, maxDepth = 12, depth = 0) {
  if (depth > maxDepth) return { sizeBytes: 0, fileCount: 0 };
  let sizeBytes = 0;
  let fileCount = 0;
  let entries;
  try {
    entries = fs.readdirSync(dirPath, { withFileTypes: true });
  } catch {
    return { sizeBytes: 0, fileCount: 0 };
  }
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const full = path.join(dirPath, entry.name);
    try {
      if (entry.isDirectory()) {
        const sub = getDirStats(full, maxDepth, depth + 1);
        sizeBytes += sub.sizeBytes;
        fileCount += sub.fileCount;
      } else if (entry.isFile()) {
        sizeBytes += fs.statSync(full).size;
        fileCount += 1;
      }
    } catch {
      // Ignore unreadable files
    }
  }
  return { sizeBytes, fileCount };
}

function getDirSize(dirPath) {
  return getDirStats(dirPath).sizeBytes;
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
          scope: "home",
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
          scope: "home",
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

function scanDevToolReleases(homeDir, runningPaths, findings) {
  const localAppData = path.join(homeDir, "AppData", "Local");
  const roamingAppData = path.join(homeDir, "AppData", "Roaming");

  const knownVersionRoots = [
    { name: "Archon Web Dist", root: path.join(homeDir, ".archon", "web-dist") },
    { name: "CUA Driver Releases", root: path.join(homeDir, ".cua-driver", "packages", "releases") },
    { name: "Copilot CLI Releases", root: path.join(localAppData, "copilot", "pkg", "win32-x64") },
    { name: "Claude Code Versions", root: path.join(roamingAppData, "Claude", "claude-code") },
    { name: "Vite Plus Versions", root: path.join(localAppData, "vite-plus", "data") },
    { name: "Vite Plus Node Runtimes", root: path.join(localAppData, "vite-plus", "data", "js_runtime", "node") },
    { name: "Vite Plus Bun Versions", root: path.join(localAppData, "vite-plus", "data", "package_manager", "bun") },
    { name: "Vite Plus pnpm Versions", root: path.join(localAppData, "vite-plus", "data", "package_manager", "pnpm") },
    { name: "Vite Plus Yarn Versions", root: path.join(localAppData, "vite-plus", "data", "package_manager", "yarn") },
  ];

  for (const kv of knownVersionRoots) {
    if (!fs.existsSync(kv.root)) continue;
    let entries = [];
    try {
      entries = fs.readdirSync(kv.root, { withFileTypes: true });
    } catch {
      continue;
    }

    const dirs = entries.filter((d) => d.isDirectory() && !d.isSymbolicLink());
    const subs = dirs
      .map((d) => ({ name: d.name, fullPath: path.join(kv.root, d.name), parsed: parseVersion(d.name) }))
      .filter((x) => x.parsed !== null);

    let newest = null;
    const obsoleteNames = new Set();
    if (subs.length > 1) {
      subs.sort((a, b) => compareVersions(b.parsed, a.parsed));
      newest = subs[0];
      for (let i = 1; i < subs.length; i += 1) {
        const old = subs[i];
        if (!isPathRunning(old.fullPath, runningPaths)) {
          obsoleteNames.add(old.name);
          findings.push({
            confidence: "high",
            category: "obsolete-version",
            scope: "home",
            app: kv.name,
            path: old.fullPath,
            detectedVersion: old.name,
            installedVersion: newest.name,
            sizeBytes: getDirSize(old.fullPath),
          });
        }
      }
    } else if (subs.length === 1) {
      newest = subs[0];
    }

    // Flag leftover .tmp* staging directories inside version roots (e.g., vite-plus bun/.tmp*)
    for (const d of dirs) {
      if (/^\.tmp/i.test(d.name)) {
        const tmpPath = path.join(kv.root, d.name);
        if (!isPathRunning(tmpPath, runningPaths)) {
          findings.push({
            confidence: "high",
            category: "upgrade-leftover",
            scope: "home",
            app: kv.name,
            path: tmpPath,
            detectedVersion: d.name,
            installedVersion: newest ? newest.name : "-",
            sizeBytes: getDirSize(tmpPath),
          });
        }
      }
    }

    // Flag orphaned <version>.lock files whose version directory is missing or obsolete
    const dirNames = new Set(dirs.map((d) => d.name));
    for (const f of entries) {
      if (!f.isFile()) continue;
      const match = f.name.match(/^(.+)\.lock$/i);
      if (!match) continue;
      const baseVer = match[1];
      if (!parseVersion(baseVer)) continue;
      if (!dirNames.has(baseVer) || obsoleteNames.has(baseVer)) {
        const lockPath = path.join(kv.root, f.name);
        let sizeBytes = 0;
        try {
          sizeBytes = fs.statSync(lockPath).size;
        } catch {
          // ignore stat errors
        }
        findings.push({
          confidence: "high",
          category: "upgrade-leftover",
          scope: "home",
          app: kv.name,
          path: lockPath,
          detectedVersion: f.name,
          installedVersion: newest ? newest.name : "-",
          sizeBytes,
        });
      }
    }
  }

  // Flag leftover *.old binaries in vite-plus\bin (e.g., vp.exe.<id>.old)
  const vitePlusBin = path.join(localAppData, "vite-plus", "bin");
  if (fs.existsSync(vitePlusBin)) {
    try {
      for (const f of fs.readdirSync(vitePlusBin, { withFileTypes: true })) {
        if (f.isFile() && /\.old$/i.test(f.name)) {
          const oldBinPath = path.join(vitePlusBin, f.name);
          if (!isPathRunning(oldBinPath, runningPaths)) {
            let sizeBytes = 0;
            try {
              sizeBytes = fs.statSync(oldBinPath).size;
            } catch {
              // ignore stat errors
            }
            findings.push({
              confidence: "high",
              category: "upgrade-leftover",
              scope: "home",
              app: "Vite Plus Binaries",
              path: oldBinPath,
              detectedVersion: f.name,
              installedVersion: "-",
              sizeBytes,
            });
          }
        }
      }
    } catch {
      // ignore unreadable bin directory
    }
  }
}

function scanCaches(homeDir, findings) {
  const localAppData = path.join(homeDir, "AppData", "Local");
  const tempDir = process.env.TEMP || path.join(localAppData, "Temp");
  const currentNode = process.version;
  const currentNodeBase = currentNode.replace(/^v/, "");

  // 1. node-gyp Cache
  const nodeGypCache = path.join(localAppData, "node-gyp", "Cache");
  for (const dir of safeReaddirDirs(nodeGypCache)) {
    if (!dir.name.startsWith(currentNodeBase)) {
      const p = path.join(nodeGypCache, dir.name);
      findings.push({
        confidence: "high",
        category: "cache",
        scope: "home",
        app: "node-gyp Cache",
        path: p,
        detectedVersion: `Node ${dir.name}`,
        installedVersion: `Node ${currentNode}`,
        sizeBytes: getDirSize(p),
      });
    }
  }

  // 2. Temp node-compile-cache
  const ncc = path.join(tempDir, "node-compile-cache");
  for (const dir of safeReaddirDirs(ncc)) {
    if (!dir.name.startsWith(currentNode)) {
      const p = path.join(ncc, dir.name);
      findings.push({
        confidence: "high",
        category: "cache",
        scope: "home",
        app: "Node Bytecode Cache",
        path: p,
        detectedVersion: dir.name,
        installedVersion: currentNode,
        sizeBytes: getDirSize(p),
      });
    }
  }

  // 3. Nested compile-cache dirs inside Temp (only version-named dirs like v24.22.1-*)
  for (const top of safeReaddirDirs(tempDir)) {
    const subCache = path.join(tempDir, top.name, "compile-cache");
    for (const sub of safeReaddirDirs(subCache)) {
      if (/^v\d+\./i.test(sub.name) && !sub.name.startsWith(currentNode)) {
        const p = path.join(subCache, sub.name);
        findings.push({
          confidence: "high",
          category: "cache",
          scope: "home",
          app: `${top.name} Compile Cache`,
          path: p,
          detectedVersion: sub.name,
          installedVersion: currentNode,
          sizeBytes: getDirSize(p),
        });
      }
    }
  }

  // 4. Legacy v8-compile-cache
  const v8Legacy = path.join(tempDir, "v8-compile-cache");
  if (fs.existsSync(v8Legacy)) {
    findings.push({
      confidence: "high",
      category: "cache",
      scope: "home",
      app: "V8 Legacy Cache",
      path: v8Legacy,
      detectedVersion: "legacy",
      installedVersion: currentNode,
      sizeBytes: getDirSize(v8Legacy),
    });
  }

  // 5. npm cache (_cacache & _npx)
  const npmCache = path.join(localAppData, "npm-cache");
  const cacache = path.join(npmCache, "_cacache");
  if (fs.existsSync(cacache)) {
    const sizeBytes = getDirSize(cacache);
    if (sizeBytes > 10 * 1024 * 1024) {
      findings.push({
        confidence: "medium",
        category: "cache",
        scope: "home",
        app: "npm Cache (_cacache)",
        path: cacache,
        detectedVersion: "tarballs",
        installedVersion: null,
        sizeBytes,
      });
    }
  }

  const npxCache = path.join(npmCache, "_npx");
  if (fs.existsSync(npxCache)) {
    const sizeBytes = getDirSize(npxCache);
    if (sizeBytes > 1024 * 1024) {
      findings.push({
        confidence: "medium",
        category: "cache",
        scope: "home",
        app: "npm npx Cache",
        path: npxCache,
        detectedVersion: "temp-npx",
        installedVersion: null,
        sizeBytes,
      });
    }
  }
}

function scanHome(homeDir, opts) {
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
          scope: "home",
          app: dir.name,
          path: fullPath,
          detectedVersion: dir.name,
          installedVersion: matched?.DisplayVersion || null,
          sizeBytes: getDirSize(fullPath),
        });
        continue;
      }

      scanDirectoryForVersionsAndLeftovers(fullPath, dir.name, matched, runningPaths, findings);

      if (!matched) {
        if (root.orphanConfidence === "medium") {
          findings.push({
            confidence: root.orphanConfidence,
            category: root.orphanCategory,
            scope: "home",
            app: dir.name,
            path: fullPath,
            detectedVersion: null,
            installedVersion: null,
            sizeBytes: getDirSize(fullPath),
          });
        } else if (root.orphanConfidence === "low" && opts.includeLow) {
          findings.push({
            confidence: root.orphanConfidence,
            category: root.orphanCategory,
            scope: "home",
            app: dir.name,
            path: fullPath,
            detectedVersion: null,
            installedVersion: null,
            sizeBytes: getDirSize(fullPath),
          });
        }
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
        scope: "home",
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

  if (opts.includeCaches) {
    scanDevToolReleases(homeDir, runningPaths, findings);
    scanCaches(homeDir, findings);
  }

  const pathAudit = opts.auditPath ? auditPathAndClis() : null;
  const systemAudit = opts.auditSystem ? auditSystem(installedApps, runningPaths) : null;

  return {
    homeDir,
    installedAppsCount: installedApps.length,
    findings,
    ...(pathAudit ? { pathAudit } : {}),
    ...(systemAudit ? { systemAudit } : {}),
  };
}

function getEnvPathEntries(scope) {
  const psScript = `[Environment]::GetEnvironmentVariable('Path', '${scope}')`;
  try {
    const raw = execFileSync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", psScript],
      { encoding: "utf8" }
    ).trim();
    return raw
      .split(";")
      .map((s) => s.trim())
      .filter(Boolean);
  } catch {
    return [];
  }
}

function getCliVersion(exePath, cmdName) {
  const flag = cmdName === "node" ? "-v" : "--version";
  try {
    const out = execFileSync(exePath, [flag], {
      encoding: "utf8",
      timeout: 3000,
      stdio: ["ignore", "pipe", "pipe"],
    })
      .trim()
      .split(/\r?\n/)[0];
    return out || null;
  } catch {
    return null;
  }
}

function auditPathAndClis() {
  const machineEntries = getEnvPathEntries("Machine").map((entry) => ({ scope: "Machine", entry }));
  const userEntries = getEnvPathEntries("User").map((entry) => ({ scope: "User", entry }));
  const all = [...machineEntries, ...userEntries];

  const missing = [];
  const seen = new Map();
  const duplicates = [];

  for (const item of all) {
    if (!fs.existsSync(item.entry)) {
      missing.push(item);
    }
    const norm = normalizePathEntry(item.entry);
    if (seen.has(norm)) {
      duplicates.push({
        normalized: norm,
        first: seen.get(norm),
        duplicate: item,
      });
    } else {
      seen.set(norm, item);
    }
  }

  const duplicateClis = [];
  for (const cmd of CLI_CANDIDATES) {
    let lines = [];
    try {
      const out = execFileSync("where.exe", [cmd], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim();
      if (out) lines = out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    } catch {
      continue;
    }

    // Deduplicate paths that live in the same directory with different shim extensions (prefer .exe > .cmd/.bat > other)
    const rankExt = (p) => (/\.exe$/i.test(p) ? 3 : /\.(cmd|bat)$/i.test(p) ? 2 : 1);
    const byDir = new Map();
    for (const filePath of lines) {
      const dirKey = normalizePathEntry(path.dirname(filePath));
      if (!byDir.has(dirKey) || rankExt(filePath) > rankExt(byDir.get(dirKey))) {
        byDir.set(dirKey, filePath);
      }
    }

    if (byDir.size > 1) {
      const locations = [...byDir.values()].map((exePath) => ({
        path: exePath,
        version: getCliVersion(exePath, cmd),
      }));
      duplicateClis.push({ command: cmd, locations });
    }
  }

  return { missing, duplicates, duplicateClis };
}

function hasAnyChildEntry(dirPath) {
  try {
    return fs.readdirSync(dirPath).length > 0;
  } catch {
    return true; // Treat unreadable dirs as non-empty so we never falsely flag them
  }
}

function scanCudaAndVersionedSystemDirs(baseDir, runningPaths, findings) {
  for (const top of safeReaddirDirs(baseDir)) {
    const lower = top.name.toLowerCase();
    if (PROTECTED_SYSTEM_DIRS.has(lower)) continue;

    const fullTop = path.join(baseDir, top.name);
    if (isPathRunning(fullTop, runningPaths)) continue;

    // GUID-suffixed staging/rollback folders (e.g. LogiOptionsPlus.<uuid>)
    if (UPGRADE_LEFTOVER_RE.test(top.name)) {
      const stats = getDirStats(fullTop);
      findings.push({
        confidence: "high",
        category: "upgrade-leftover",
        scope: "system",
        app: top.name,
        path: fullTop,
        detectedVersion: top.name,
        installedVersion: null,
        sizeBytes: stats.sizeBytes,
        fileCount: stats.fileCount,
      });
      continue;
    }

    // Truly empty top-level Program Files folders (skip dirs containing NTFS junctions/symlinks like PHP\current)
    if (!hasAnyChildEntry(fullTop)) {
      findings.push({
        confidence: "high",
        category: "empty-leftover",
        scope: "system",
        app: top.name,
        path: fullTop,
        detectedVersion: null,
        installedVersion: null,
        sizeBytes: 0,
        fileCount: 0,
      });
    }
  }

  // Known multi-version system toolkit roots (read-only)
  const cudaRoot = path.join(baseDir, "NVIDIA GPU Computing Toolkit", "CUDA");
  const cudaDirs = safeReaddirDirs(cudaRoot)
    .map((d) => ({ name: d.name, fullPath: path.join(cudaRoot, d.name), parsed: parseVersion(d.name) }))
    .filter((x) => x.parsed !== null);

  if (cudaDirs.length > 1) {
    cudaDirs.sort((a, b) => compareVersions(b.parsed, a.parsed));
    const newest = cudaDirs[0];
    for (let i = 1; i < cudaDirs.length; i += 1) {
      const old = cudaDirs[i];
      const stats = getDirStats(old.fullPath);
      findings.push({
        confidence: stats.fileCount === 0 ? "high" : "medium",
        category: stats.fileCount === 0 ? "empty-leftover" : "obsolete-version",
        scope: "system",
        app: "NVIDIA CUDA Toolkit",
        path: old.fullPath,
        detectedVersion: old.name,
        installedVersion: newest.name,
        sizeBytes: stats.sizeBytes,
        fileCount: stats.fileCount,
      });
    }
  }
}

function findSupersededRegistryApps(installedApps) {
  const findings = [];

  // .NET SDK side-by-side detection
  const dotnetSdks = installedApps
    .filter((a) => /^Microsoft \.NET SDK \d+\.\d+\.\d+/i.test(a.DisplayName || ""))
    .map((a) => {
      const m = String(a.DisplayName).match(/(\d+\.\d+\.\d+)/);
      return { app: a, verStr: m ? m[1] : null, parsed: m ? parseVersion(m[1]) : null };
    })
    .filter((x) => x.parsed !== null);

  if (dotnetSdks.length > 1) {
    dotnetSdks.sort((a, b) => compareVersions(b.parsed, a.parsed));
    const newest = dotnetSdks[0];
    for (let i = 1; i < dotnetSdks.length; i += 1) {
      const old = dotnetSdks[i];
      findings.push({
        confidence: "high",
        category: "superseded-sdk",
        scope: "system",
        name: old.app.DisplayName,
        detectedVersion: old.verStr,
        installedVersion: newest.verStr,
        quietUninstallString: old.app.QuietUninstallString || null,
        uninstallString: old.app.UninstallString || null,
      });
    }
  }

  return findings;
}

function auditSystem(installedApps, runningPaths) {
  const folderFindings = [];
  const roots = [process.env.ProgramFiles, process.env["ProgramFiles(x86)"]].filter(Boolean);
  for (const r of roots) {
    scanCudaAndVersionedSystemDirs(r, runningPaths, folderFindings);
  }
  const supersededApps = findSupersededRegistryApps(installedApps);
  return { folderFindings, supersededApps };
}

function emitAdminScript(outputPath, systemAudit) {
  const lines = [
    "#Requires -RunAsAdministrator",
    "<#",
    "  Generated by scan-obsolete-apps.mjs --emit-admin-script",
    "  Review every line before running as Administrator.",
    "#>",
    "",
    "$ErrorActionPreference = 'Continue'",
    "",
  ];

  const superseded = systemAudit?.supersededApps || [];
  if (superseded.length > 0) {
    lines.push("Write-Host '=== Uninstalling superseded SDKs ===' -ForegroundColor Cyan");
    for (const s of superseded) {
      if (s.quietUninstallString) {
        const match = String(s.quietUninstallString).match(/^"([^"]+)"\s*(.*)$/);
        if (match) {
          const exe = match[1].replace(/'/g, "''");
          const args = match[2].trim();
          const argList = args
            ? args.split(/\s+/).map((a) => `'${a.replace(/'/g, "''")}'`).join(", ")
            : "";
          lines.push(`# ${s.name} (superseded by ${s.installedVersion})`);
          lines.push(`if (Test-Path -LiteralPath '${exe}') {`);
          lines.push(
            argList
              ? `  Start-Process -FilePath '${exe}' -ArgumentList ${argList} -Wait -PassThru | Out-Null`
              : `  Start-Process -FilePath '${exe}' -Wait -PassThru | Out-Null`
          );
          lines.push(`  Write-Host 'UNINSTALLED: ${s.name.replace(/'/g, "''")}' -ForegroundColor Green`);
          lines.push("}");
        }
      }
    }
    lines.push("");
  }

  const highFolders = (systemAudit?.folderFindings || []).filter((f) => f.confidence === "high");
  if (highFolders.length > 0) {
    lines.push("Write-Host '=== Removing high-confidence leftover system folders ===' -ForegroundColor Cyan");
    lines.push("$targets = @(");
    for (let i = 0; i < highFolders.length; i += 1) {
      const p = highFolders[i].path.replace(/'/g, "''");
      const comma = i < highFolders.length - 1 ? "," : "";
      lines.push(`  '${p}'${comma}`);
    }
    lines.push(")");
    lines.push("foreach ($t in $targets) {");
    lines.push("  if (Test-Path -LiteralPath $t) {");
    lines.push("    Remove-Item -LiteralPath $t -Recurse -Force -ErrorAction Continue");
    lines.push("    Write-Host \"DELETED: $t\" -ForegroundColor Green");
    lines.push("  }");
    lines.push("}");
    lines.push("");
  }

  lines.push("Write-Host 'Done.' -ForegroundColor Cyan");
  lines.push("Read-Host 'Press Enter to exit'");

  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, lines.join("\r\n") + "\r\n", "utf8");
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

function removePaths(pathsFile, homeDir, permanent, prunePnpm) {
  if (!pathsFile || !fs.existsSync(pathsFile)) {
    console.error("Error: --paths-file is required and must point to an existing JSON array file.");
    process.exit(1);
  }
  const rawJson = fs.readFileSync(pathsFile, "utf8").replace(/^\uFEFF/, "");
  const targets = JSON.parse(rawJson);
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
        fs.rmSync(resolved, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
        results.push({ path: resolved, status: "deleted-permanently" });
      } else {
        const escaped = resolved.replace(/'/g, "''");
        const isDir = fs.lstatSync(resolved).isDirectory();
        const method = isDir ? "DeleteDirectory" : "DeleteFile";
        execFileSync(
          "powershell.exe",
          [
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            `Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.FileIO.FileSystem]::${method}('${escaped}', 'OnlyErrorDialogs', 'SendToRecycleBin')`,
          ],
          { encoding: "utf8" }
        );
        results.push({ path: resolved, status: "recycled" });
      }
    } catch (err) {
      results.push({ path: resolved, status: "error", reason: err.message });
    }
  }

  if (prunePnpm) {
    try {
      const out = execFileSync("pnpm", ["store", "prune"], { encoding: "utf8" }).trim();
      results.push({ path: "pnpm store", status: "pruned", note: out });
    } catch {
      results.push({ path: "pnpm store", status: "skipped", reason: "pnpm-unavailable" });
    }
  }

  console.log(JSON.stringify(results, null, 2));
}

function formatMB(bytes) {
  return (bytes / (1024 * 1024)).toFixed(2);
}

function printTextReport(report) {
  console.log(`Home: ${report.homeDir}`);
  console.log(`Installed apps indexed: ${report.installedAppsCount}`);
  console.log(`Home findings: ${report.findings.length}`);
  console.log("");

  if (report.findings.length === 0) {
    console.log("No obsolete home-scope app versions, upgrade leftovers, or caches found.");
  } else {
    let totalBytes = 0;
    for (const f of report.findings) {
      totalBytes += f.sizeBytes;
      console.log(
        `[${f.confidence.toUpperCase()}] (${f.category}) ${f.path} | size=${formatMB(f.sizeBytes)} MB | detected=${f.detectedVersion ?? "-"} | installed=${f.installedVersion ?? "-"}`
      );
    }
    console.log(`\nTotal home-scope reclaimable: ${formatMB(totalBytes)} MB`);
  }

  if (report.pathAudit) {
    console.log("\n=== PATH & Duplicate CLI Audit ===");
    console.log(`Missing PATH entries: ${report.pathAudit.missing.length}`);
    for (const m of report.pathAudit.missing) {
      console.log(`  [MISSING] (${m.scope}) ${m.entry}`);
    }
    console.log(`Duplicate PATH entries: ${report.pathAudit.duplicates.length}`);
    for (const d of report.pathAudit.duplicates) {
      console.log(`  [DUP] (${d.duplicate.scope}) ${d.duplicate.entry} (already in ${d.first.scope})`);
    }
    console.log(`Duplicate CLI binaries: ${report.pathAudit.duplicateClis.length}`);
    for (const c of report.pathAudit.duplicateClis) {
      console.log(`  [CLI] ${c.command}:`);
      for (const loc of c.locations) {
        console.log(`    - ${loc.path} (${loc.version ?? "unknown"})`);
      }
    }
  }

  if (report.systemAudit) {
    console.log("\n=== System Audit (Read-Only) ===");
    console.log(`Superseded SDKs: ${report.systemAudit.supersededApps.length}`);
    for (const s of report.systemAudit.supersededApps) {
      console.log(`  [${s.confidence.toUpperCase()}] (${s.category}) ${s.name} -> superseded by ${s.installedVersion}`);
    }
    console.log(`Program Files leftovers: ${report.systemAudit.folderFindings.length}`);
    for (const f of report.systemAudit.folderFindings) {
      console.log(
        `  [${f.confidence.toUpperCase()}] (${f.category}) ${f.path} | size=${formatMB(f.sizeBytes)} MB | files=${f.fileCount ?? "-"}`
      );
    }
  }
}

const opts = parseArgs(process.argv.slice(2));

if (opts.remove) {
  removePaths(opts.pathsFile, opts.home, opts.permanent, opts.prunePnpm);
} else {
  const report = scanHome(opts.home, opts);
  if (opts.emitAdminScript && report.systemAudit) {
    emitAdminScript(opts.emitAdminScript, report.systemAudit);
  }
  if (opts.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    printTextReport(report);
    if (opts.emitAdminScript && report.systemAudit) {
      console.log(`\nGenerated admin script: ${opts.emitAdminScript}`);
    } else if (opts.emitAdminScript && !report.systemAudit) {
      console.log("\nNote: pass --audit-system (or --all) with --emit-admin-script to include system findings.");
    }
  }
}
