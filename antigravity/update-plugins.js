#!/usr/bin/env node
/**
 * Antigravity CLI (agy) & Antigravity IDE Plugin Updater
 *
 * Updates installed plugins shared by Google Antigravity CLI (`agy`) and
 * Antigravity IDE (~/.gemini/config/plugins/).
 *
 * Features:
 *  - Dynamically discovers installed plugins via `agy plugin list --json`
 *    (with fallback to scanning ~/.gemini/config/plugins/*\/plugin.json).
 *  - Reads each plugin's `repository` field from `plugin.json` to check GitHub releases.
 *  - Updates plugins directly from GitHub (NOT from marketplace) only when a newer
 *    version is available.
 *  - Updates git-backed local plugins via `git pull --ff-only`, or clones the release
 *    tag into a temp directory and runs `agy plugin install <dir>`.
 *  - Preserves each plugin's enabled/disabled state across reinstalls.
 *  - Optionally validates updated plugins via `agy plugin validate`.
 *  - Zero external dependencies (requires Node.js 18+ and git).
 *
 * Usage:
 *  node update-plugins.js [options]
 *  node update-plugins.js --check
 *  node update-plugins.js --plugin=chrome-devtools-plugin
 *  node update-plugins.js --validate
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawnSync } = require('child_process');

// --- CLI Options ---
const ARGS = process.argv.slice(2);
const CHECK_ONLY = ARGS.includes('--check') || ARGS.includes('--dry-run');
const DO_VALIDATE = ARGS.includes('--validate');
const OUTPUT_JSON = ARGS.includes('--json');
const SHOW_HELP = ARGS.includes('--help') || ARGS.includes('-h');
const NO_COLOR = Boolean(
  process.env.NO_COLOR ||
  process.env.NODE_DISABLE_COLORS ||
  ARGS.includes('--no-color') ||
  OUTPUT_JSON
);

const FILTER_PLUGINS = ARGS
  .filter(a => a.startsWith('--plugin='))
  .flatMap(a => a.slice('--plugin='.length).split(','))
  .map(s => s.trim())
  .filter(Boolean);

// --- ANSI Colors ---
const C = {
  reset: NO_COLOR ? '' : '\x1b[0m',
  bold: NO_COLOR ? '' : '\x1b[1m',
  dim: NO_COLOR ? '' : '\x1b[2m',
  red: NO_COLOR ? '' : '\x1b[31m',
  green: NO_COLOR ? '' : '\x1b[32m',
  yellow: NO_COLOR ? '' : '\x1b[33m',
  cyan: NO_COLOR ? '' : '\x1b[36m',
  gray: NO_COLOR ? '' : '\x1b[90m'
};

function log(msg = '') {
  if (!OUTPUT_JSON) console.log(msg);
}

// --- Command Helpers ---
function runCmd(cmd, args, options = {}) {
  const res = spawnSync(cmd, args, {
    encoding: 'utf8',
    shell: false,
    windowsHide: true,
    ...options
  });
  return {
    status: res.status ?? -1,
    stdout: (res.stdout || '').trim(),
    stderr: (res.stderr || '').trim(),
    error: res.error || null
  };
}

function getAgyBin() {
  return process.platform === 'win32' ? 'agy.exe' : 'agy';
}

function runAgy(args) {
  const bin = getAgyBin();
  let res = runCmd(bin, args);
  if (res.error && process.platform === 'win32' && bin === 'agy.exe') {
    res = runCmd('agy', args);
    if (res.error) {
      res = runCmd('agy.cmd', args, { shell: true });
    }
  }
  return res;
}

function getPluginsDir() {
  const home = process.env.USERPROFILE || process.env.HOME || os.homedir();
  return path.join(home, '.gemini', 'config', 'plugins');
}

function readPluginManifest(pluginPath) {
  if (!pluginPath) return null;
  const manifestPath = path.join(pluginPath, 'plugin.json');
  try {
    if (fs.existsSync(manifestPath)) {
      return JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    }
  } catch {}
  return null;
}

/**
 * Lists installed plugins using `agy plugin list --json`, falling back to
 * scanning ~/.gemini/config/plugins/*\/plugin.json if the CLI call fails.
 */
function listInstalledPlugins() {
  const res = runAgy(['plugin', 'list', '--json']);
  if (res.status === 0 && res.stdout) {
    try {
      const parsed = JSON.parse(res.stdout);
      if (Array.isArray(parsed)) {
        return {
          viaAgy: true,
          plugins: parsed.map(p => ({
            name: p.name,
            enabled: Boolean(p.enabled),
            version: p.version || null,
            source: p.source || null,
            path: p.path || path.join(getPluginsDir(), p.name),
            skills: Array.isArray(p.skills) ? p.skills : [],
            manifest: readPluginManifest(p.path || path.join(getPluginsDir(), p.name))
          }))
        };
      }
    } catch {}
  }

  // Fallback: direct scan of plugins directory
  const dir = getPluginsDir();
  const plugins = [];
  if (fs.existsSync(dir)) {
    try {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const fullPath = path.join(dir, entry.name);
        const manifest = readPluginManifest(fullPath);
        if (!manifest) continue;
        plugins.push({
          name: manifest.name || entry.name,
          enabled: null,
          version: manifest.version || null,
          source: null,
          path: fullPath,
          skills: [],
          manifest
        });
      }
    } catch {}
  }

  return {
    viaAgy: false,
    error: res.stderr || (res.error ? res.error.message : 'Unable to query agy plugin list'),
    plugins
  };
}

/**
 * Extracts a normalized clone URL from a `plugin.json` repository field.
 */
function getRepoUrl(repoField) {
  const raw = typeof repoField === 'string'
    ? repoField.trim()
    : (repoField && typeof repoField.url === 'string' ? repoField.url.trim() : '');
  if (!raw) return null;
  return raw.replace(/^git\+/i, '');
}

/**
 * Extracts GitHub "owner/repo" from a repository URL or object.
 */
function parseGitHubRepo(repoField) {
  const raw = getRepoUrl(repoField);
  if (!raw) return null;
  const match = raw.match(/github\.com[/:]([^/\s]+)\/([^/\s#?]+?)(?:\.git)?\/?$/i);
  if (!match) return null;
  return `${match[1]}/${match[2]}`;
}

/**
 * Checks latest GitHub release tag (best-effort, non-fatal).
 * Returns { version, tagName } or null.
 */
async function fetchLatestGitHubRelease(ownerRepo) {
  if (!ownerRepo || typeof fetch !== 'function') return null;
  try {
    const headers = {
      'User-Agent': 'antigravity-update-plugins/1.0',
      'Accept': 'application/vnd.github+json'
    };
    const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }
    const res = await fetch(`https://api.github.com/repos/${ownerRepo}/releases/latest`, {
      headers,
      signal: AbortSignal.timeout(5000)
    });
    if (res.status === 403 || res.status === 429) {
      if (!JSON_OUTPUT) {
        log(`  ${C.yellow}⚠ GitHub API rate limit (${res.status}) for ${ownerRepo}${C.reset}`);
      }
      return null;
    }
    if (!res.ok) return null;
    const data = await res.json();
    if (data && typeof data.tag_name === 'string') {
      const tagName = data.tag_name.trim();
      const m = tagName.match(/(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)$/);
      return {
        tagName,
        version: m ? m[1] : tagName.replace(/^v/i, '')
      };
    }
  } catch {}
  return null;
}

/**
 * Normalizes a SemVer 2.0.0 string for equality/order checks (supports prerelease).
 */
function parseSemver(v) {
  const clean = String(v).replace(/^v/i, '').split('+')[0];
  const dashIdx = clean.indexOf('-');
  const coreStr = dashIdx === -1 ? clean : clean.slice(0, dashIdx);
  const preStr = dashIdx === -1 ? '' : clean.slice(dashIdx + 1);
  return {
    core: coreStr.split('.').map(n => parseInt(n, 10) || 0),
    pre: preStr ? preStr.split('.') : []
  };
}

function compareVersions(a, b) {
  if (!a || !b) return 0;
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  const len = Math.max(pa.core.length, pb.core.length);
  for (let i = 0; i < len; i++) {
    const va = pa.core[i] || 0;
    const vb = pb.core[i] || 0;
    if (va < vb) return -1;
    if (va > vb) return 1;
  }
  if (pa.pre.length === 0 && pb.pre.length === 0) return 0;
  if (pa.pre.length === 0) return 1;
  if (pb.pre.length === 0) return -1;
  const preLen = Math.max(pa.pre.length, pb.pre.length);
  for (let i = 0; i < preLen; i++) {
    if (i >= pa.pre.length) return -1;
    if (i >= pb.pre.length) return 1;
    const ia = pa.pre[i];
    const ib = pb.pre[i];
    const na = /^\d+$/.test(ia);
    const nb = /^\d+$/.test(ib);
    if (na && nb) {
      const diff = Number(ia) - Number(ib);
      if (diff !== 0) return diff < 0 ? -1 : 1;
    } else if (na !== nb) {
      return na ? -1 : 1;
    } else if (ia !== ib) {
      return ia < ib ? -1 : 1;
    }
  }
  return 0;
}

function getTargetId(plugin) {
  return plugin.source ? `${plugin.name}@${plugin.source}` : plugin.name;
}

function isMarketplaceSource(source) {
  if (!source) return false;
  return /official|marketplace/i.test(source);
}

function hasPluginManifest(dir) {
  const candidates = [
    path.join(dir, 'plugin.json'),
    path.join(dir, '.antigravity-plugin', 'plugin.json'),
    path.join(dir, '.gemini-plugin', 'plugin.json'),
    path.join(dir, '.claude-plugin', 'plugin.json'),
    path.join(dir, 'gemini-extension.json')
  ];
  return candidates.some(p => fs.existsSync(p));
}

function findPluginInstallDir(repoDir, pluginName) {
  if (hasPluginManifest(repoDir)) return repoDir;
  const subCandidates = [
    path.join(repoDir, pluginName),
    path.join(repoDir, 'plugins', pluginName)
  ];
  for (const dir of subCandidates) {
    if (hasPluginManifest(dir)) return dir;
  }
  return repoDir;
}

function updateFromGitHub(plugin, repoUrl, releaseInfo) {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-plugin-update-'));
  const cloneDir = path.join(tmpRoot, 'repo');

  try {
    const cloneArgs = ['clone', '--depth', '1'];
    if (releaseInfo?.tagName) {
      cloneArgs.push('--branch', releaseInfo.tagName);
    }
    cloneArgs.push(repoUrl, cloneDir);

    let cloneRes = runCmd('git', cloneArgs);
    if (cloneRes.status !== 0 && releaseInfo?.tagName) {
      try { fs.rmSync(cloneDir, { recursive: true, force: true }); } catch {}
      cloneRes = runCmd('git', ['clone', '--depth', '1', repoUrl, cloneDir]);
    }

    if (cloneRes.status !== 0) {
      return {
        ok: false,
        action: 'github-clone',
        message: cloneRes.stderr || cloneRes.stdout || `git clone failed (exit ${cloneRes.status})`
      };
    }

    const installDir = findPluginInstallDir(cloneDir, plugin.name);
    const res = runAgy(['plugin', 'install', installDir]);
    if (res.status !== 0) {
      const rawMsg = res.stderr || res.stdout || `exit code ${res.status}`;
      const isLocked = /plugin is in use by another process|Access is denied/i.test(rawMsg);
      return {
        ok: false,
        action: isLocked ? 'locked' : 'github-install',
        message: isLocked
          ? 'plugin directory is locked by a running agy/Antigravity process; close other sessions and retry'
          : rawMsg
      };
    }

    return { ok: true, action: 'github-install', message: res.stdout || 'ok' };
  } finally {
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch {}
  }
}

function updateGitPlugin(plugin) {
  const res = runCmd('git', ['-C', plugin.path, 'pull', '--ff-only']);
  if (res.status !== 0) {
    return {
      ok: false,
      action: 'git-pull',
      message: res.stderr || res.stdout || `exit code ${res.status}`
    };
  }
  return { ok: true, action: 'git-pull', message: res.stdout || 'ok' };
}

function preserveEnabledState(plugin) {
  if (plugin.enabled === null) return { restored: false };
  const afterList = listInstalledPlugins();
  if (!afterList.viaAgy) return { restored: false };
  const updated = afterList.plugins.find(p => p.name === plugin.name && (!plugin.source || p.source === plugin.source));
  if (!updated) return { restored: false };

  const target = getTargetId(plugin);
  if (plugin.enabled === false && updated.enabled === true) {
    const dis = runAgy(['plugin', 'disable', target]);
    return { restored: dis.status === 0, toState: 'disabled', afterVersion: updated.version };
  }
  if (plugin.enabled === true && updated.enabled === false) {
    const en = runAgy(['plugin', 'enable', target]);
    return { restored: en.status === 0, toState: 'enabled', afterVersion: updated.version };
  }
  return { restored: false, afterVersion: updated.version };
}

function validatePlugin(plugin) {
  const res = runAgy(['plugin', 'validate', plugin.path, '--json']);
  if (res.status === 0) return { ok: true, message: 'valid' };
  return { ok: false, message: res.stderr || res.stdout || `exit code ${res.status}` };
}

function showHelp() {
  console.log(`
${C.bold}Antigravity CLI (agy) & IDE Plugin Updater${C.reset}

Updates plugins in ${C.cyan}~/.gemini/config/plugins/${C.reset} (shared by agy CLI and Antigravity IDE).

${C.yellow}Usage:${C.reset}
  node update-plugins.js [options]

${C.yellow}Options:${C.reset}
  --check, --dry-run   Inspect installed plugins and check GitHub releases without updating
  --plugin=<names>     Comma-separated plugin name(s) to target (repeatable)
  --validate           Run \`agy plugin validate\` on each plugin after updating
  --json               Output machine-readable JSON summary
  --no-color           Disable ANSI colors (also respects NO_COLOR)
  --help, -h           Show this help message

${C.yellow}Examples:${C.reset}
  node update-plugins.js --check
  node update-plugins.js
  node update-plugins.js --plugin=chrome-devtools-plugin --validate
  node update-plugins.js --plugin=modern-web-guidance-plugin,chrome-devtools-plugin
`);
}

async function main() {
  if (SHOW_HELP) {
    showHelp();
    process.exit(0);
  }

  const discovery = listInstalledPlugins();
  if (!discovery.viaAgy) {
    log(`${C.yellow}Warning:${C.reset} ${discovery.error}`);
    log(`${C.dim}Falling back to direct scan of ${getPluginsDir()}${C.reset}\n`);
  }

  let plugins = discovery.plugins;
  if (FILTER_PLUGINS.length > 0) {
    const wanted = new Set(FILTER_PLUGINS.map(n => n.toLowerCase()));
    plugins = plugins.filter(p => wanted.has(p.name.toLowerCase()));
  }

  if (plugins.length === 0) {
    if (OUTPUT_JSON) {
      console.log(JSON.stringify({ ok: true, count: 0, results: [] }, null, 2));
    } else {
      log(FILTER_PLUGINS.length > 0
        ? `${C.yellow}No installed plugins matched:${C.reset} ${FILTER_PLUGINS.join(', ')}`
        : `${C.gray}No installed plugins found in ${getPluginsDir()}${C.reset}`);
    }
    process.exit(0);
  }

  log(`${C.bold}${C.cyan}Antigravity Plugin Updater${C.reset} ${C.dim}(${CHECK_ONLY ? 'check/dry-run' : 'update'})${C.reset}`);
  log(`${C.dim}Directory: ${getPluginsDir()}${C.reset}\n`);

  const results = [];

  for (const plugin of plugins) {
    const isGit = fs.existsSync(path.join(plugin.path, '.git'));
    const repoUrl = getRepoUrl(plugin.manifest?.repository);
    const repoSlug = parseGitHubRepo(plugin.manifest?.repository);
    const beforeVer = plugin.version || plugin.manifest?.version || 'unknown';
    const stateLabel = plugin.enabled === null ? 'unknown' : (plugin.enabled ? 'enabled' : 'disabled');
    const sourceLabel = plugin.source
      ? (isMarketplaceSource(plugin.source) ? `marketplace:${plugin.source}` : plugin.source)
      : (isGit ? 'git' : 'local');
    const isMarketplace = isMarketplaceSource(plugin.source);
    const repoLabel = repoSlug ? `github:${repoSlug}` : sourceLabel;

    const releaseInfo = await fetchLatestGitHubRelease(repoSlug);
    const latestGh = releaseInfo ? releaseInfo.version : null;
    let cmp = null;
    if (latestGh && beforeVer !== 'unknown') {
      cmp = compareVersions(beforeVer, latestGh);
    }

    if (CHECK_ONLY) {
      let status = 'installed';
      if (cmp !== null) {
        status = cmp < 0 ? 'update-available' : (cmp === 0 ? 'up-to-date' : 'ahead');
      } else if (isGit && plugin.path) {
        const fetchRes = runCmd('git', ['-C', plugin.path, 'fetch', '--quiet']);
        if (fetchRes.status === 0) {
          const behindRes = runCmd('git', ['-C', plugin.path, 'rev-list', '--count', 'HEAD..@{u}']);
          if (behindRes.status === 0) {
            const behind = parseInt(behindRes.stdout, 10) || 0;
            status = behind > 0 ? 'update-available' : 'up-to-date';
          }
        }
      }

      results.push({
        name: plugin.name,
        source: sourceLabel,
        repoSource: repoLabel,
        isMarketplace,
        marketplaceVersion: isMarketplace ? beforeVer : null,
        gitVersion: latestGh,
        enabled: plugin.enabled,
        version: beforeVer,
        latestGitHubRelease: latestGh,
        latestTag: releaseInfo ? releaseInfo.tagName : null,
        repo: repoSlug,
        repoUrl,
        isGit,
        status
      });

      const localLabel = isMarketplace ? `Marketplace: ${C.cyan}${beforeVer}${C.reset}` : `Installed: ${C.cyan}${beforeVer}${C.reset}`;
      const gitLabel = latestGh
        ? `Git: ${status === 'update-available' ? C.yellow : C.green}${latestGh}${C.reset}`
        : `Git: ${C.dim}n/a${C.reset}`;
      const statusNote = latestGh
        ? (status === 'update-available'
            ? (isMarketplace && !isGit
                ? ` ${C.dim}(update available: ${releaseInfo.tagName}, marketplace-only - skipped)${C.reset}`
                : ` ${C.yellow}(update available: ${releaseInfo.tagName})${C.reset}`)
            : (status === 'up-to-date' ? ` ${C.green}(up-to-date)${C.reset}` : ` ${C.cyan}(ahead)${C.reset}`))
        : '';
      log(`• ${C.bold}${plugin.name}${C.reset} ${C.dim}[${stateLabel}, ${sourceLabel}]${C.reset} — ${localLabel} / ${gitLabel}${statusNote}`);
      continue;
    }

    // Skip marketplace-only plugins (not git-backed)
    if (isMarketplace && !isGit) {
      results.push({
        name: plugin.name,
        source: sourceLabel,
        isMarketplace: true,
        enabled: plugin.enabled,
        beforeVersion: beforeVer,
        afterVersion: beforeVer,
        latestGitHubRelease: latestGh,
        action: 'skipped',
        status: 'skipped',
        message: 'Marketplace-only plugin (skipped)'
      });
      log(`• ${C.bold}${plugin.name}${C.reset} ${C.dim}(${beforeVer}, ${stateLabel}, ${sourceLabel})${C.reset} — ${C.yellow}↷ skipped:${C.reset} marketplace-only plugin`);
      continue;
    }

    // Perform update from GitHub only (never from marketplace)
    if (cmp !== null && cmp >= 0) {
      results.push({
        name: plugin.name,
        source: repoLabel,
        enabled: plugin.enabled,
        beforeVersion: beforeVer,
        afterVersion: beforeVer,
        latestGitHubRelease: latestGh,
        action: 'none',
        status: 'up-to-date',
        message: 'Already at latest GitHub release'
      });
      log(`• ${C.bold}${plugin.name}${C.reset} ${C.dim}(${beforeVer}, ${stateLabel}, ${repoLabel})${C.reset} — ${C.green}✔ up-to-date${C.reset}`);
      continue;
    }

    log(`→ Updating ${C.bold}${plugin.name}${C.reset} ${C.dim}(${beforeVer}${latestGh ? ` → ${latestGh}` : ''}, ${stateLabel}, ${repoLabel})${C.reset}...`);

    let outcome;
    if (isGit) {
      outcome = updateGitPlugin(plugin);
    } else if (repoUrl && releaseInfo) {
      outcome = updateFromGitHub(plugin, repoUrl, releaseInfo);
    } else if (!repoUrl) {
      outcome = { ok: false, action: 'skipped', message: 'No repository URL in plugin.json' };
    } else {
      outcome = { ok: false, action: 'skipped', message: `No GitHub release tag found for ${repoSlug || repoUrl}` };
    }

    let afterVer = beforeVer;
    let stateRestored = null;
    if (outcome.ok) {
      const stateInfo = preserveEnabledState(plugin);
      const manifestAfter = readPluginManifest(plugin.path);
      afterVer = stateInfo.afterVersion || manifestAfter?.version || beforeVer;
      if (stateInfo.restored) stateRestored = stateInfo.toState;
    }

    let validation = null;
    if (outcome.ok && DO_VALIDATE && discovery.viaAgy) {
      validation = validatePlugin(plugin);
    }

    const gitPulledChanges = outcome.ok && outcome.action === 'git-pull' && outcome.message !== 'Already up to date';
    const changed = outcome.ok && (afterVer !== beforeVer || gitPulledChanges);
    const status = outcome.action === 'skipped'
      ? 'skipped'
      : (!outcome.ok ? 'failed' : (changed ? 'updated' : 'up-to-date'));

    results.push({
      name: plugin.name,
      source: sourceLabel,
      enabled: plugin.enabled,
      stateRestored,
      beforeVersion: beforeVer,
      afterVersion: afterVer,
      action: outcome.action,
      status,
      message: outcome.message,
      validation
    });

    if (status === 'updated') {
      log(`  ${C.green}✔ updated${C.reset} ${beforeVer} → ${C.bold}${afterVer}${C.reset}${stateRestored ? C.dim + ` (restored ${stateRestored})` + C.reset : ''}`);
    } else if (status === 'up-to-date') {
      log(`  ${C.green}✔ up-to-date${C.reset} (${afterVer})${stateRestored ? C.dim + ` (restored ${stateRestored})` + C.reset : ''}`);
    } else if (status === 'skipped') {
      log(`  ${C.yellow}↷ skipped:${C.reset} ${outcome.message}`);
    } else {
      log(`  ${C.red}✖ failed:${C.reset} ${outcome.message}`);
    }

    if (validation) {
      log(validation.ok
        ? `  ${C.green}✔ validated${C.reset}`
        : `  ${C.yellow}⚠ validation warning:${C.reset} ${validation.message}`);
    }
  }

  const failedCount = results.filter(r => r.status === 'failed').length;

  if (OUTPUT_JSON) {
    console.log(JSON.stringify({ ok: failedCount === 0, mode: CHECK_ONLY ? 'check' : 'update', results }, null, 2));
  } else {
    log('');
    if (CHECK_ONLY) {
      log(`${C.dim}Run without --check to reinstall/update plugins.${C.reset}`);
    } else {
      const updated = results.filter(r => r.status === 'updated').length;
      const current = results.filter(r => r.status === 'up-to-date').length;
      const skipped = results.filter(r => r.status === 'skipped').length;
      log(`${C.bold}Summary:${C.reset} ${updated} updated, ${current} up-to-date, ${skipped} skipped, ${failedCount} failed`);
    }
  }

  process.exit(failedCount > 0 ? 1 : 0);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
