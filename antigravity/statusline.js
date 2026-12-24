#!/usr/bin/env node
/**
 * Antigravity CLI Custom Statusline Script
 * 
 * Generates an adaptive, color-coded, informative status bar for Google Antigravity CLI (agy)
 * and Claude Code. Receives session state JSON via stdin and prints rendered statusline to stdout.
 * 
 * Features:
 *  - Responsive priority-based layout: dynamically fits segments to terminal width without wrapping.
 *  - Token & Cache Metrics: Breakdown of total tokens, in, out, and cache tokens.
 *  - Cache Hit / Miss: Hit percentage and hit/miss token counts.
 *  - Tool Usage: Total tool invocations, active tool, and top tools breakdown.
 *  - Subagents: Active and total subagents tracking.
 *  - Layout Modes:
 *      * 'stacked' (multi-line Claude Code style with 5 distinct tiers).
 *      * 'inline' (adaptive responsive priority-based single-line layout).
 *  - MCP & Context Files: Live count of configured MCP servers and context files (CLAUDE.md, GEMINI.md, Rules).
 *  - Visual progress bar & token metrics for LLM Context Window usage.
 *  - Real-time agent status indicators (idle, working, tool_use, reviewing, authenticating, error).
 *  - Model display name and thinking effort level.
 *  - Git repository branch and dirty status.
 *  - Working directory, sandbox status, active tasks, artifacts, and estimated cost.
 *  - Multiple aesthetic styles: default (modern unicode), minimal, ascii (compatibility), powerline, claude (stacked).
 *  - Zero external dependencies (uses native Node.js standard library).
 *  - Built-in --test, --demo, and --help modes for standalone verification.
 * 
 * Configuration in Antigravity CLI (agy):
 *  - Slash command inside CLI:
 *      /statusline node <full-path-to-statusline.js> --layout=stacked
 *    or for adaptive single-line bar:
 *      /statusline node <full-path-to-statusline.js>
 *  - Or via settings.json (~/.gemini/antigravity-cli/settings.json):
 *      {
 *        "statusLine": {
 *          "type": "command",
 *          "command": "node <full-path-to-statusline.js> --layout=stacked",
 *          "enabled": true,
 *          "stack_with_default": false
 *        }
 *      }
 *  - Note: agy also supports native OSC 9;4 progress bars (AGY_CLI_OSC94=on/off)
 *    and opt-in tab titles via `terminalTitle` in /config.
 */

const fs = require('fs');
const path = require('path');
const os = require('os');

// Parse CLI options
const ARGS = process.argv.slice(2);
const USE_ASCII = ARGS.includes('--ascii') || process.env.STATUSLINE_ASCII === '1';
const STYLE_ARG = (ARGS.find(a => a.startsWith('--style=')) || '').replace('--style=', '').toLowerCase() || process.env.STATUSLINE_STYLE || '';
const LAYOUT_ARG = (ARGS.find(a => a.startsWith('--layout=')) || '').replace('--layout=', '').toLowerCase() || process.env.STATUSLINE_LAYOUT || '';
const IS_STACKED = ARGS.includes('--stacked') || ARGS.includes('--claude') || LAYOUT_ARG === 'stacked' || STYLE_ARG === 'claude';
const NO_COLOR = Boolean(
  process.env.NO_COLOR || 
  process.env.NODE_DISABLE_COLORS || 
  ARGS.includes('--no-color')
);

// --- ANSI Escape Codes & Formatting Helpers ---

const C = {
  reset: NO_COLOR ? '' : '\x1b[0m',
  bold: NO_COLOR ? '' : '\x1b[1m',
  dim: NO_COLOR ? '' : '\x1b[2m',
  italic: NO_COLOR ? '' : '\x1b[3m',
  
  // Foreground Colors
  black: NO_COLOR ? '' : '\x1b[30m',
  red: NO_COLOR ? '' : '\x1b[31m',
  green: NO_COLOR ? '' : '\x1b[32m',
  yellow: NO_COLOR ? '' : '\x1b[33m',
  blue: NO_COLOR ? '' : '\x1b[34m',
  magenta: NO_COLOR ? '' : '\x1b[35m',
  cyan: NO_COLOR ? '' : '\x1b[36m',
  white: NO_COLOR ? '' : '\x1b[37m',
  gray: NO_COLOR ? '' : '\x1b[90m',
  
  // Bright Colors
  brightRed: NO_COLOR ? '' : '\x1b[91m',
  brightGreen: NO_COLOR ? '' : '\x1b[92m',
  brightYellow: NO_COLOR ? '' : '\x1b[93m',
  brightBlue: NO_COLOR ? '' : '\x1b[94m',
  brightMagenta: NO_COLOR ? '' : '\x1b[95m',
  brightCyan: NO_COLOR ? '' : '\x1b[96m',
  brightWhite: NO_COLOR ? '' : '\x1b[97m',
  
  // Background Colors
  bgRed: NO_COLOR ? '' : '\x1b[41m',
  bgGreen: NO_COLOR ? '' : '\x1b[42m',
  bgYellow: NO_COLOR ? '' : '\x1b[43m',
  bgBlue: NO_COLOR ? '' : '\x1b[44m',
  bgMagenta: NO_COLOR ? '' : '\x1b[45m',
  bgCyan: NO_COLOR ? '' : '\x1b[46m',
  bgDarkGray: NO_COLOR ? '' : '\x1b[100m'
};

/**
 * Strips ANSI color/escape sequences to measure visible character length.
 */
function stripAnsi(str) {
  if (!str) return '';
  return str.replace(/\x1B\[[0-?]*[ -/]*[@-~]/g, '');
}

function visibleLength(str) {
  return stripAnsi(str).length;
}

/**
 * Formats token counts into human-readable compact strings (e.g. 2, 15, 37k, 1.2M).
 */
function formatTokens(count) {
  if (typeof count !== 'number' || isNaN(count)) return '0';
  if (count >= 1_000_000) {
    const val = count / 1_000_000;
    const rounded = Math.round(val * 10) / 10;
    return (rounded % 1 === 0 ? rounded.toFixed(0) : rounded.toFixed(1)) + 'M';
  }
  if (count >= 1_000) {
    const val = count / 1_000;
    const rounded = Math.round(val * 10) / 10;
    return (rounded % 1 === 0 ? rounded.toFixed(0) : rounded.toFixed(1)) + 'k';
  }
  return String(Math.round(count));
}

/**
 * Formats duration in milliseconds into human readable string (e.g. <1m, 14m, 1h 19m).
 */
function formatDuration(ms) {
  if (typeof ms !== 'number' || isNaN(ms) || ms < 0) return '<1m';
  const totalMins = Math.floor(ms / 60000);
  if (totalMins < 1) return '<1m';
  if (totalMins < 60) return `${totalMins}m`;
  const hours = Math.floor(totalMins / 60);
  const remMins = totalMins % 60;
  return remMins > 0 ? `${hours}h ${remMins}m` : `${hours}h`;
}

/**
 * Formats visual progress bar for context window and usage metrics.
 */
function renderProgressBar(percentage, length = 10, isAscii = false, filledChar = '█', emptyChar = '░', customColor = null) {
  const clamped = Math.max(0, Math.min(100, percentage));
  const filled = Math.round((clamped / 100) * length);
  const empty = length - filled;
  
  let color = customColor || C.brightGreen;
  if (!customColor) {
    if (clamped >= 85) {
      color = C.brightRed;
    } else if (clamped >= 60) {
      color = C.brightYellow;
    }
  }
  
  let bar = '';
  if (length > 0) {
    if (isAscii) {
      bar = `[${color}${'#'.repeat(filled)}${C.gray}${'-'.repeat(empty)}${C.reset}]`;
    } else {
      bar = `${color}${filledChar.repeat(filled)}${C.gray}${emptyChar.repeat(empty)}${C.reset}`;
    }
  }
  
  const pctStr = clamped % 1 === 0 ? clamped.toFixed(0) + '%' : clamped.toFixed(1) + '%';
  return { bar, color, pct: pctStr };
}

/**
 * Formats agent state with badge and color.
 */
function formatAgentState(state, isAscii = false) {
  const normState = (state || 'idle').toLowerCase();
  
  if (isAscii) {
    switch (normState) {
      case 'idle':
        return `${C.brightGreen}[IDLE]${C.reset}`;
      case 'working':
        return `${C.brightYellow}${C.bold}[WORKING]${C.reset}`;
      case 'tool_use':
        return `${C.brightCyan}${C.bold}[TOOL]${C.reset}`;
      case 'reviewing':
        return `${C.brightMagenta}${C.bold}[REVIEW]${C.reset}`;
      case 'authenticating':
        return `${C.brightYellow}${C.bold}[AUTH]${C.reset}`;
      case 'initializing':
        return `${C.gray}[INIT]${C.reset}`;
      case 'error':
        return `${C.bgRed}${C.brightWhite}${C.bold} [ERROR] ${C.reset}`;
      default:
        return `${C.cyan}[${normState.toUpperCase()}]${C.reset}`;
    }
  }

  switch (normState) {
    case 'idle':
      return `${C.brightGreen}● IDLE${C.reset}`;
    case 'working':
      return `${C.brightYellow}${C.bold}⚡ WORKING${C.reset}`;
    case 'tool_use':
      return `${C.brightCyan}${C.bold}⚙ TOOL${C.reset}`;
    case 'reviewing':
      return `${C.brightMagenta}${C.bold}🔍 REVIEW${C.reset}`;
    case 'authenticating':
      return `${C.brightYellow}${C.bold}🔑 AUTH${C.reset}`;
    case 'initializing':
      return `${C.gray}⏳ INIT${C.reset}`;
    case 'error':
      return `${C.bgRed}${C.brightWhite}${C.bold} ✖ ERROR ${C.reset}`;
    default:
      return `${C.cyan}● ${normState.toUpperCase()}${C.reset}`;
  }
}

// --- Session Lifecycle & Trans Cache Helpers ---
function sanitizeCacheKey(id) {
  if (!id || typeof id !== 'string') return 'default';
  return id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64) || 'default';
}

function getSessionStateFile(sessionId) {
  return path.join(os.tmpdir(), `agy_statusline_session_${sanitizeCacheKey(sessionId)}.json`);
}

function getTransCacheFile(sessionId) {
  return path.join(os.tmpdir(), `agy_statusline_trans_cache_${sanitizeCacheKey(sessionId)}.json`);
}

/**
 * Handles session lifecycle: detects new session on startup load or /new command,
 * and initializes scoped session state without colliding across concurrent windows.
 */
function handleSessionLifecycle(sessionId) {
  const stateFile = getSessionStateFile(sessionId);
  const transCacheFile = getTransCacheFile(sessionId);
  let savedState = null;
  try {
    if (fs.existsSync(stateFile)) {
      savedState = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    }
  } catch {}

  const isNewSession = Boolean(sessionId && (!savedState || savedState.sessionId !== sessionId));

  if (isNewSession) {
    // Clear transcript cache immediately when loading a new session or running /new
    try {
      if (fs.existsSync(transCacheFile)) {
        fs.unlinkSync(transCacheFile);
      }
    } catch {}

    const newState = {
      sessionId,
      startTime: Date.now()
    };

    try {
      fs.writeFileSync(stateFile, JSON.stringify(newState), 'utf8');
    } catch {}

    return { isNewSession: true, startTime: newState.startTime };
  }

  return { isNewSession: false, startTime: savedState?.startTime || Date.now() };
}

/**
 * Searches for active conversation transcript.
 * Strictly resolves to the current session transcript. Does NOT fall back to older
 * transcripts from other conversations, ensuring status data and usages stay clean on load and /new.
 */
function findTranscriptPath(payload) {
  const userHome = process.env.USERPROFILE || process.env.HOME || '';

  // 1. Explicit transcript path from payload
  if (payload.transcript_path) {
    const rawPath = payload.transcript_path;
    if (fs.existsSync(rawPath)) return rawPath;

    // Handle Antigravity directory path discrepancy: .gemini/antigravity -> .gemini/antigravity-cli
    const normalized = rawPath.replace(/([\\/])\.gemini[\\/]antigravity[\\/]/i, '$1.gemini$1antigravity-cli$1');
    if (fs.existsSync(normalized)) return normalized;
  }

  // 2. Antigravity conversation_id or session_id
  const convId = payload.conversation_id || payload.session_id || process.env.CONVERSATION_ID;
  if (convId) {
    const candidates = [
      path.join(userHome, '.gemini', 'antigravity-cli', 'brain', convId, '.system_generated', 'logs', 'transcript.jsonl'),
      path.join(userHome, '.gemini', 'antigravity', 'brain', convId, '.system_generated', 'logs', 'transcript.jsonl')
    ];
    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) return candidate;
    }
    // If conversation_id is specified but transcript file doesn't exist yet,
    // this is a fresh conversation (on load or /new). Never load older transcripts!
    return null;
  }

  return null;
}

/**
 * Parses transcript with incremental file caching for sub-millisecond lookups.
 */
function getTranscriptStats(filePath, sessionId) {
  if (!filePath || !fs.existsSync(filePath)) return null;

  try {
    const stat = fs.statSync(filePath);
    if (!stat.size) {
      return {
        totalIn: 0,
        totalOut: 0,
        totalCacheRead: 0,
        totalCacheCreation: 0,
        toolCounts: {},
        totalTools: 0,
        subagentsCount: 0,
        lastTool: null,
        startTime: null,
        endTime: null
      };
    }

    const cacheFile = getTransCacheFile(sessionId);
    let cache = null;

    try {
      if (fs.existsSync(cacheFile)) {
        cache = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
      }
    } catch {}

    if (cache && cache.filePath === filePath && cache.mtimeMs === stat.mtimeMs && cache.size === stat.size) {
      return cache.stats;
    }

    let stats = {
      totalIn: 0,
      totalOut: 0,
      totalCacheRead: 0,
      totalCacheCreation: 0,
      toolCounts: {},
      totalTools: 0,
      subagentsCount: 0,
      lastTool: null,
      startTime: null,
      endTime: null
    };

    let startByte = 0;
    if (cache && cache.filePath === filePath && cache.size < stat.size && cache.stats) {
      stats = cache.stats;
      startByte = cache.size;
    }

    const fd = fs.openSync(filePath, 'r');
    const bufSize = stat.size - startByte;
    const buf = Buffer.alloc(bufSize);
    fs.readSync(fd, buf, 0, bufSize, startByte);
    fs.closeSync(fd);

    const lines = buf.toString('utf8').split('\n');

    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const item = JSON.parse(line);
        if (item.created_at) {
          if (!stats.startTime) stats.startTime = item.created_at;
          stats.endTime = item.created_at;
        }

        // Antigravity format
        if (typeof item.input_tokens === 'number') stats.totalIn += item.input_tokens;
        if (typeof item.output_tokens === 'number') stats.totalOut += item.output_tokens;
        if (typeof item.cache_read_tokens === 'number') stats.totalCacheRead += item.cache_read_tokens;
        if (typeof item.cache_creation_tokens === 'number') stats.totalCacheCreation += item.cache_creation_tokens;

        // Claude Code usage format
        if (item.message && item.message.usage) {
          const u = item.message.usage;
          if (typeof u.input_tokens === 'number') stats.totalIn += u.input_tokens;
          if (typeof u.output_tokens === 'number') stats.totalOut += u.output_tokens;
          if (typeof u.cache_read_input_tokens === 'number') stats.totalCacheRead += u.cache_read_input_tokens;
          if (typeof u.cache_creation_input_tokens === 'number') stats.totalCacheCreation += u.cache_creation_input_tokens;
        }

        // Antigravity tool calls
        if (Array.isArray(item.tool_calls)) {
          for (const tc of item.tool_calls) {
            const name = tc.name || 'tool';
            stats.toolCounts[name] = (stats.toolCounts[name] || 0) + 1;
            stats.totalTools++;
            stats.lastTool = name;
            if (name === 'invoke_subagent') {
              stats.subagentsCount++;
            }
          }
        } else if (item.message && Array.isArray(item.message.content)) {
          // Claude Code tool calls
          for (const c of item.message.content) {
            if (c.type === 'tool_use') {
              const name = c.name || 'tool';
              stats.toolCounts[name] = (stats.toolCounts[name] || 0) + 1;
              stats.totalTools++;
              stats.lastTool = name;
              if (name === 'Agent' || name === 'Task' || name === 'invoke_subagent') {
                stats.subagentsCount++;
              }
            }
          }
        }
      } catch {}
    }

    try {
      fs.writeFileSync(cacheFile, JSON.stringify({
        filePath,
        mtimeMs: stat.mtimeMs,
        size: stat.size,
        stats
      }), 'utf8');
    } catch {}

    return stats;
  } catch (err) {
    return null;
  }
}

/**
 * Counts configured and active (non-disabled) MCP servers in Antigravity and Claude Code.
 */
function getMcpCount(cwd) {
  const userHome = process.env.USERPROFILE || process.env.HOME || '';
  const agyGlobalConfig = path.join(userHome, '.gemini', 'config', 'mcp_config.json');

  // Helper to count non-disabled servers from parsed JSON config
  const countActive = (cfg) => {
    if (!cfg || typeof cfg.mcpServers !== 'object' || cfg.mcpServers === null) return 0;
    return Object.values(cfg.mcpServers).filter(s => s && typeof s === 'object' && !s.disabled).length;
  };

  // 1. Antigravity global MCP configuration (~/.gemini/config/mcp_config.json)
  if (fs.existsSync(agyGlobalConfig)) {
    try {
      const cfg = JSON.parse(fs.readFileSync(agyGlobalConfig, 'utf8'));
      return countActive(cfg);
    } catch {
      return 0;
    }
  }

  // 2. Project/Workspace level Antigravity configs
  const searchDirs = [cwd, process.cwd()].filter(Boolean);
  for (const d of searchDirs) {
    for (const rel of ['.gemini/config/mcp_config.json', '.gemini/mcp_config.json', 'mcp_config.json']) {
      const candidate = path.join(d, rel);
      if (fs.existsSync(candidate)) {
        try {
          const cfg = JSON.parse(fs.readFileSync(candidate, 'utf8'));
          return countActive(cfg);
        } catch {
          return 0;
        }
      }
    }
  }

  // 3. Claude Code configuration (~/.claude.json or project .mcp.json)
  const claudeCfg = path.join(userHome, '.claude.json');
  if (fs.existsSync(claudeCfg)) {
    try {
      const cfg = JSON.parse(fs.readFileSync(claudeCfg, 'utf8'));
      return countActive(cfg);
    } catch {}
  }

  // 4. Fallback: Antigravity MCP directory if no config file found
  const agyMcpDir = path.join(userHome, '.gemini', 'antigravity-cli', 'mcp');
  if (fs.existsSync(agyMcpDir)) {
    try {
      const dirs = fs.readdirSync(agyMcpDir, { withFileTypes: true }).filter(d => d.isDirectory());
      if (dirs.length > 0) return dirs.length;
    } catch {}
  }

  return 0;
}

/**
 * Discovers instruction/rules files in cwd or project root (e.g. CLAUDE.md, GEMINI.md).
 */
function getContextFiles(cwd) {
  const targetDir = cwd || process.cwd();
  const candidates = ['CLAUDE.md', 'GEMINI.md', 'AGENTS.md', '.gemini/rules', '.claude/rules'];
  const found = [];
  for (const c of candidates) {
    try {
      if (fs.existsSync(path.join(targetDir, c))) {
        found.push(path.basename(c));
      }
    } catch {}
  }
  return found;
}

/**
 * Truncates plain text to a maximum character length with ellipsis.
 */
function truncateText(str, maxLen) {
  if (!str || typeof str !== 'string') return '';
  if (maxLen <= 0) return '';
  if (str.length <= maxLen) return str;
  return maxLen <= 3 ? str.slice(0, maxLen) : str.slice(0, maxLen - 1) + '…';
}

/**
 * Formats a workspace display path relative to project_dir when inside a subdirectory.
 */
function formatWorkspacePath(cwd, projectDir) {
  if (!cwd) return '';
  if (projectDir && cwd !== projectDir) {
    const rel = path.relative(projectDir, cwd);
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
      const base = path.basename(projectDir) || projectDir;
      return `${base}/${rel.replace(/\\/g, '/')}`;
    }
  }
  return path.basename(cwd) || cwd;
}

/**
 * Formats agy cycle mode enum into a readable label.
 */
function formatCycleMode(mode) {
  if (!mode || typeof mode !== 'string') return null;
  switch (mode.toLowerCase()) {
    case 'auto':
      return 'auto mode on (shift+tab to cycle)';
    case 'accept-edits':
      return 'accept-edits mode (shift+tab to cycle)';
    case 'plan':
      return 'plan mode (shift+tab to cycle)';
    default:
      return `${mode} mode`;
  }
}

/**
 * Parses agy `payload.quotas` map into normalized quota bucket summaries.
 * Each bucket in agy may have: remaining_fraction, remaining_amount, reset_time, reset_in_seconds, disabled.
 */
function extractQuotaBuckets(quotas) {
  if (!quotas || typeof quotas !== 'object' || Array.isArray(quotas)) return [];
  const buckets = [];
  for (const [id, info] of Object.entries(quotas)) {
    if (!info || typeof info !== 'object' || info.disabled) continue;

    let usedPct = null;
    if (typeof info.remaining_fraction === 'number' && !isNaN(info.remaining_fraction)) {
      usedPct = Math.round(Math.max(0, Math.min(100, (1 - info.remaining_fraction) * 100)) * 10) / 10;
    }

    let resetsIn = null;
    if (typeof info.reset_in_seconds === 'number' && info.reset_in_seconds > 0) {
      resetsIn = formatDuration(info.reset_in_seconds * 1000);
    } else if (info.reset_time) {
      const ts = typeof info.reset_time === 'number'
        ? (info.reset_time > 1e12 ? info.reset_time : info.reset_time * 1000)
        : Date.parse(info.reset_time);
      if (!isNaN(ts) && ts > Date.now()) {
        resetsIn = formatDuration(ts - Date.now());
      }
    }

    const label = id
      .replace(/_quota$/i, '')
      .replace(/^five_hour$/i, '5h')
      .replace(/^seven_day$/i, '7d')
      .replace(/_/g, ' ');

    if (usedPct !== null || typeof info.remaining_amount === 'number') {
      buckets.push({
        id,
        label,
        usedPct,
        remainingAmount: typeof info.remaining_amount === 'number' ? info.remaining_amount : null,
        resetsIn
      });
    }
  }
  return buckets;
}

/**
 * Aggregates all metrics from payload and transcripts.
 */
function extractMetrics(payload) {
  const convId = payload.conversation_id || payload.session_id || process.env.CONVERSATION_ID;
  const sessionInfo = handleSessionLifecycle(convId);
  const transPath = findTranscriptPath(payload);
  const trans = transPath ? getTranscriptStats(transPath, convId) : null;

  const ctx = payload.context_window || {};
  const cwd = payload.workspace?.current_dir || payload.cwd || process.cwd();
  const projectDir = payload.workspace?.project_dir || null;
  const workspaceLabel = formatWorkspacePath(cwd, projectDir);

  // Determine if this is a fresh session (loading or /new) without user message activity yet
  const hasTransData = Boolean(trans && (trans.totalIn > 0 || trans.totalOut > 0 || trans.totalTools > 0 || trans.totalCacheRead > 0));
  const hasCtxData = (typeof ctx.total_input_tokens === 'number' && ctx.total_input_tokens > 0) ||
                     (typeof ctx.total_output_tokens === 'number' && ctx.total_output_tokens > 0) ||
                     (typeof ctx.used_percentage === 'number' && ctx.used_percentage > 0);
  const isFresh = !hasTransData && !hasCtxData;

  // Agent state: prefer agy's `status`, fall back to legacy `agent_state`
  const agentState = payload.status || payload.agent_state || 'idle';

  // Tokens
  const inTokens = isFresh ? 0 : (typeof ctx.total_input_tokens === 'number'
    ? ctx.total_input_tokens
    : (payload.tokens?.in ?? trans?.totalIn ?? 0));

  const outTokens = isFresh ? 0 : (typeof ctx.total_output_tokens === 'number'
    ? ctx.total_output_tokens
    : (payload.tokens?.out ?? trans?.totalOut ?? 0));

  let cacheReadTokens = 0;
  if (!isFresh) {
    if (typeof ctx.cache_read_tokens === 'number') {
      cacheReadTokens = ctx.cache_read_tokens;
    } else if (typeof ctx.cache_read_input_tokens === 'number') {
      cacheReadTokens = ctx.cache_read_input_tokens;
    } else if (typeof ctx.current_usage?.cache_read_input_tokens === 'number') {
      cacheReadTokens = trans?.totalCacheRead ?? ctx.current_usage.cache_read_input_tokens;
    } else if (typeof payload.tokens?.cache === 'number') {
      cacheReadTokens = payload.tokens.cache;
    } else if (typeof payload.cache?.read_tokens === 'number') {
      cacheReadTokens = payload.cache.read_tokens;
    } else if (trans?.totalCacheRead) {
      cacheReadTokens = trans.totalCacheRead;
    }
  }

  let cacheCreationTokens = 0;
  if (!isFresh) {
    if (typeof ctx.cache_creation_tokens === 'number') {
      cacheCreationTokens = ctx.cache_creation_tokens;
    } else if (typeof ctx.current_usage?.cache_creation_input_tokens === 'number') {
      cacheCreationTokens = trans?.totalCacheCreation ?? ctx.current_usage.cache_creation_input_tokens;
    } else if (typeof payload.tokens?.cache_creation === 'number') {
      cacheCreationTokens = payload.tokens.cache_creation;
    } else if (typeof payload.cache?.creation_tokens === 'number') {
      cacheCreationTokens = payload.cache.creation_tokens;
    } else if (trans?.totalCacheCreation) {
      cacheCreationTokens = trans.totalCacheCreation;
    }
  }

  const totalTokens = (typeof payload.tokens?.total === 'number' && !isFresh)
    ? payload.tokens.total
    : (inTokens + outTokens + cacheReadTokens);

  // Cache hit / miss calculation
  const promptTotal = cacheReadTokens + inTokens;
  let cacheHitRate = null;
  let cacheMissRate = null;
  if (!isFresh && promptTotal > 0 && cacheReadTokens > 0) {
    cacheHitRate = (cacheReadTokens / promptTotal) * 100;
    cacheMissRate = 100 - cacheHitRate;
  } else if (!isFresh && typeof payload.cache?.hit_rate === 'number') {
    cacheHitRate = payload.cache.hit_rate;
    cacheMissRate = 100 - cacheHitRate;
  }

  // Tools
  const toolCount = isFresh ? 0 : (typeof payload.tool_count === 'number'
    ? payload.tool_count
    : (Array.isArray(payload.tools)
        ? payload.tools.length
        : (typeof payload.tools === 'number' ? payload.tools : (trans?.totalTools ?? 0))));

  const toolCounts = isFresh ? {} : (payload.tool_breakdown || payload.tool_usage || trans?.toolCounts || {});
  const activeTool = isFresh ? null : (payload.active_tool || (agentState === 'tool_use' ? trans?.lastTool : null));

  // Subagents: support agy array of { name, role, status }, count, or transcript fallback
  let subagentCount = 0;
  let subagentRunning = 0;
  let subagentActiveRoles = [];
  if (Array.isArray(payload.subagents)) {
    subagentCount = payload.subagents.length;
    const running = payload.subagents.filter(s => s && typeof s === 'object' && s.status === 'running');
    subagentRunning = running.length;
    subagentActiveRoles = running.map(s => s.role || s.name).filter(Boolean);
  } else if (!isFresh) {
    if (typeof payload.subagent_count === 'number') {
      subagentCount = payload.subagent_count;
    } else if (typeof payload.subagents === 'number') {
      subagentCount = payload.subagents;
    } else {
      subagentCount = trans?.subagentsCount ?? 0;
    }
  }

  // MCPs & Context files
  const mcpCount = typeof payload.mcp_count === 'number' ? payload.mcp_count : getMcpCount(cwd);
  const contextFiles = payload.context_files || getContextFiles(cwd);

  // Duration: use transcript startTime if available, otherwise elapsed time since session start
  let durationMs = payload.cost?.total_duration_ms || payload.duration_ms;
  if (!durationMs) {
    if (trans?.startTime) {
      durationMs = Math.max(0, Date.now() - new Date(trans.startTime).getTime());
    } else if (sessionInfo?.startTime) {
      durationMs = Math.max(0, Date.now() - sessionInfo.startTime);
    }
  }
  const durationStr = formatDuration(durationMs);

  // Quotas (agy `payload.quotas` map) with legacy `rate_limits` fallback
  const quotaBuckets = extractQuotaBuckets(payload.quotas);
  const rateLimitUsed = quotaBuckets.length > 0
    ? quotaBuckets[0].usedPct
    : (payload.rate_limits?.five_hour?.used_percentage ?? payload.usage_percentage ?? null);
  let rateLimitResetsIn = quotaBuckets.length > 0
    ? quotaBuckets[0].resetsIn
    : (payload.rate_limits?.resets_in || null);
  if (!rateLimitResetsIn && payload.rate_limits?.five_hour?.resets_at) {
    const diff = (payload.rate_limits.five_hour.resets_at * 1000) - Date.now();
    if (diff > 0) rateLimitResetsIn = formatDuration(diff);
  }

  // Context window percentage
  const maxTokens = ctx.context_window_size || 0;
  const usedPct = typeof ctx.used_percentage === 'number'
    ? ctx.used_percentage
    : (maxTokens > 0 ? (totalTokens / maxTokens) * 100 : 0);

  // User, Email & Model
  const email = payload.email || null;
  const user = payload.user || (email ? email.split('@')[0] : null) || process.env.USERNAME || process.env.USER || 'user';
  const modelName = payload.model?.display_name || payload.model?.id || 'No model';
  const effort = payload.model?.effort || null;

  // Cycle Mode (`payload.mode` or legacy `payload.mode_text`)
  const modeText = payload.mode_text || formatCycleMode(payload.mode);

  // Artifacts count (prefer agy's plural `artifacts_count`)
  const artifactCount = isFresh ? 0 : (payload.artifacts_count ?? payload.artifact_count ?? 0);

  return {
    user,
    email,
    cwd,
    workspaceLabel,
    title: typeof payload.title === 'string' && payload.title.trim() ? payload.title.trim() : null,
    version: typeof payload.version === 'string' && payload.version.trim() ? payload.version.trim() : null,
    modelName,
    effort,
    agentState,
    vimMode: payload.vim?.mode ? String(payload.vim.mode).toUpperCase() : null,
    toolConfirmationActive: Boolean(payload.tool_confirmation_active),
    queuedMessagesCount: typeof payload.queued_messages_count === 'number' ? payload.queued_messages_count : 0,
    usedPct,
    totalTokens,
    maxTokens,
    inTokens,
    outTokens,
    cacheReadTokens,
    cacheCreationTokens,
    cacheHitRate,
    cacheMissRate,
    toolCount,
    toolCounts,
    activeTool,
    subagentCount,
    subagentRunning,
    subagentActiveRoles,
    mcpCount,
    contextFiles,
    durationStr,
    quotaBuckets,
    rateLimitUsed,
    rateLimitResetsIn,
    planTier: payload.plan_tier,
    modeText,
    vcs: payload.vcs,
    sandbox: payload.sandbox,
    taskCount: isFresh ? 0 : (payload.task_count || 0),
    artifactCount,
    costEstimated: isFresh ? 0 : (payload.cost?.estimated || payload.cost?.total_cost_usd || 0),
    terminalWidth: payload.terminal_width || (process.stdout.columns || 110)
  };
}

// Tool name to icon mapping
const TOOL_ICONS = {
  // Antigravity built-ins
  run_command: '💻',
  read_file: '📖',
  edit_file: '✏️',
  write_file: '📝',
  search_web: '🌐',
  ask_question: '❓',
  invoke_subagent: '🤖',
  send_message: '💬',
  manage_task: '📋',
  schedule: '⏱️',
  call_mcp_tool: '🔌',
  list_resources: '📦',
  read_resource: '📄',
  define_subagent: '🧠',
  manage_subagents: '👥',

  // Claude Code built-ins
  bash: '💻',
  fileread: '📖',
  view: '📖',
  fileedit: '✏️',
  edit: '✏️',
  filewrite: '📝',
  write: '📝',
  glob: '🔍',
  grep: '🔍',
  websearch: '🌐',
  webfetch: '🌐',
  agent: '🤖',
  task: '🤖'
};

/**
 * Returns an icon prefix for a given tool name.
 */
function getToolIcon(name, isAscii = false) {
  if (isAscii || !name) return '';
  const key = String(name).toLowerCase();
  if (TOOL_ICONS[key]) return TOOL_ICONS[key] + ' ';
  if (key.startsWith('mcp_') || key.startsWith('mcp:') || key.includes('mcp')) return '🔌 ';
  if (key.includes('search') || key.includes('find') || key.includes('grep')) return '🔍 ';
  if (key.includes('read') || key.includes('cat') || key.includes('view') || key.includes('fetch')) return '📖 ';
  if (key.includes('edit') || key.includes('patch') || key.includes('replace') || key.includes('diff')) return '✏️ ';
  if (key.includes('write') || key.includes('save') || key.includes('create') || key.includes('add')) return '📝 ';
  if (key.includes('exec') || key.includes('cmd') || key.includes('bash') || key.includes('run') || key.includes('sh')) return '💻 ';
  if (key.includes('agent') || key.includes('bot')) return '🤖 ';
  if (key.includes('git')) return ' ';
  return '🔧 ';
}

/**
 * Stacked Layout (Claude Code multi-line style).
 * Mirrors the 5-tier status bar:
 *  1: [Model] | User | Duration
 *  2: Context [bar] % | Usage [bar] % (resets in ...)
 *  3: Files | MCPs | Tools | Subagents | VCS | Sandbox
 *  4: Tokens Xk (in: X, out: X, cache: X) | Cache: XX% hit (hit/miss)
 *  5: >> auto mode on / Agent State badge
 */
function renderStackedLayout(m, isAscii = false) {
  const sep = `${C.gray} | ${C.reset}`;
  const termWidth = m.terminalWidth || 110;

  // --- Line 1: [Model] (effort) | User | Duration | Title ---
  const effortTag = m.effort ? ` ${C.dim}(${m.effort})${C.reset}` : '';
  const modelSeg = `${C.brightCyan}[${m.modelName}]${C.reset}${effortTag}`;
  const userSeg = `${C.brightYellow}${m.user}${C.reset}`;
  const clockIcon = isAscii ? 'time:' : '⏱ ';
  const durSeg = `${C.gray}${clockIcon}${m.durationStr}${C.reset}`;
  const line1Parts = [modelSeg, userSeg, durSeg];
  if (m.title) {
    const usedLen = visibleLength(line1Parts.join(sep)) + 4;
    const avail = Math.max(12, termWidth - usedLen);
    if (avail >= 12) {
      line1Parts.push(`${C.italic}${C.white}${truncateText(m.title, Math.min(avail, 40))}${C.reset}`);
    }
  }
  const line1 = line1Parts.join(sep);

  // --- Line 2: Context Bar | Quota / Usage Bar ---
  const ctxBar = renderProgressBar(m.usedPct, 8, isAscii, '█', '░', m.usedPct >= 60 ? null : C.brightGreen);
  const ctxSeg = `${C.gray}Context ${ctxBar.bar} ${C.brightGreen}${ctxBar.pct}${C.reset}`;

  let usageSeg = '';
  if (m.quotaBuckets && m.quotaBuckets.length > 0) {
    const renderedBuckets = m.quotaBuckets.slice(0, 2).map(b => {
      if (b.usedPct !== null) {
        const usageBar = renderProgressBar(b.usedPct, 6, isAscii, '█', '░', b.usedPct >= 85 ? C.brightRed : C.brightBlue);
        const resetNote = b.resetsIn ? ` ${C.gray}(${b.resetsIn})${C.reset}` : '';
        return `${C.gray}${b.label} ${usageBar.bar} ${b.usedPct >= 85 ? C.brightRed : C.brightBlue}${usageBar.pct}${C.reset}${resetNote}`;
      }
      return `${C.gray}${b.label}: ${C.brightBlue}${b.remainingAmount} left${C.reset}`;
    });
    usageSeg = renderedBuckets.join(sep);
  } else if (typeof m.rateLimitUsed === 'number') {
    const usageBar = renderProgressBar(m.rateLimitUsed, 8, isAscii, '█', '░', C.brightBlue);
    const resetNote = m.rateLimitResetsIn ? ` ${C.gray}(resets in ${m.rateLimitResetsIn})${C.reset}` : '';
    usageSeg = `${C.gray}Usage ${usageBar.bar} ${C.brightBlue}${usageBar.pct}${C.reset}${resetNote}`;
  } else if (m.planTier) {
    usageSeg = `${C.gray}Tier: ${C.brightWhite}${m.planTier}${C.reset}`;
  } else if (m.costEstimated > 0) {
    usageSeg = `${C.gray}Cost: ${C.brightWhite}$${m.costEstimated.toFixed(3)}${C.reset}`;
  }
  const line2 = usageSeg ? [ctxSeg, usageSeg].join(sep) : ctxSeg;

  // --- Line 3: Files | MCPs | Tools | Subagents | Artifacts | VCS | Sandbox ---
  const baseLine3Parts = [];
  if (m.contextFiles && m.contextFiles.length > 0) {
    const count = m.contextFiles.length;
    const names = m.contextFiles.map(f => f.replace(/^\d+\s+/, '')).join(', ');
    baseLine3Parts.push(`${C.gray}${count} ${names}${C.reset}`);
  }
  if (m.mcpCount > 0) {
    baseLine3Parts.push(`${C.gray}${m.mcpCount} ${m.mcpCount === 1 ? 'MCP' : 'MCPs'}${C.reset}`);
  }
  let toolIdx = -1;
  if (m.toolCount > 0) {
    const icon = isAscii ? '' : '🛠️ ';
    toolIdx = baseLine3Parts.length;
    baseLine3Parts.push(`${C.cyan}${icon}${m.toolCount} ${m.toolCount === 1 ? 'tool' : 'tools'}${C.reset}`);
  }
  if (m.subagentCount > 0) {
    const icon = isAscii ? '' : '🤖 ';
    const subLabel = m.subagentRunning > 0
      ? `${m.subagentRunning}/${m.subagentCount} subagents`
      : `${m.subagentCount} ${m.subagentCount === 1 ? 'subagent' : 'subagents'}`;
    baseLine3Parts.push(`${C.brightMagenta}${icon}${subLabel}${C.reset}`);
  }
  if (m.artifactCount > 0) {
    const icon = isAscii ? '' : '📄 ';
    baseLine3Parts.push(`${C.blue}${icon}${m.artifactCount} ${m.artifactCount === 1 ? 'art' : 'arts'}${C.reset}`);
  }
  if (m.vcs && m.vcs.branch) {
    const vcsType = m.vcs.type || 'git';
    const icon = isAscii ? `${vcsType}:` : ' ';
    const dirty = m.vcs.dirty ? `${C.brightYellow}*${C.reset}` : '';
    baseLine3Parts.push(`${C.magenta}${icon}${m.vcs.branch}${dirty}${C.reset}`);
  }
  if (m.sandbox && m.sandbox.enabled) {
    baseLine3Parts.push(isAscii ? `${C.green}[sbx]${C.reset}` : `${C.green}🛡️ sandbox${C.reset}`);
  }

  // Expand tool breakdown only if it fits cleanly within terminal width
  if (toolIdx >= 0) {
    const icon = isAscii ? '' : '🛠️ ';
    const label = `${m.toolCount} ${m.toolCount === 1 ? 'tool' : 'tools'}`;
    if (m.toolCounts && Object.keys(m.toolCounts).length > 0) {
      const sorted = Object.entries(m.toolCounts)
        .filter(([_, count]) => count > 0)
        .sort((a, b) => b[1] - a[1]);
      for (let limit = sorted.length; limit >= 1; limit--) {
        const subset = sorted.slice(0, limit).map(([name, count]) => `${getToolIcon(name, isAscii)}${name}: ${count}`);
        const suffix = limit < sorted.length ? ', …' : '';
        const candidate = [...baseLine3Parts];
        candidate[toolIdx] = `${C.cyan}${icon}${label} (${subset.join(', ')}${suffix})${C.reset}`;
        if (visibleLength(candidate.join(sep)) <= termWidth) {
          baseLine3Parts[toolIdx] = candidate[toolIdx];
          break;
        }
      }
    } else if (m.activeTool) {
      const candidate = [...baseLine3Parts];
      candidate[toolIdx] = `${C.cyan}${icon}${label} (${getToolIcon(m.activeTool, isAscii)}${m.activeTool})${C.reset}`;
      if (visibleLength(candidate.join(sep)) <= termWidth) {
        baseLine3Parts[toolIdx] = candidate[toolIdx];
      }
    }
  }

  const line3 = baseLine3Parts.length > 0 ? baseLine3Parts.join(sep) : `${C.gray}${isAscii ? '' : '📁 '}${m.workspaceLabel}${C.reset}`;

  // --- Line 4: Tokens (in, out, cache) | Cache hit / miss ---
  const totalFmt = formatTokens(m.totalTokens);
  const inFmt = formatTokens(m.inTokens);
  const outFmt = formatTokens(m.outTokens);
  const cacheFmt = formatTokens(m.cacheReadTokens);

  const tokSeg = `${C.gray}Tokens ${C.bold}${C.brightWhite}${totalFmt}${C.reset} ${C.gray}(in: ${C.white}${inFmt}${C.gray}, out: ${C.white}${outFmt}${C.gray}, cache: ${C.cyan}${cacheFmt}${C.gray})${C.reset}`;

  let cacheSeg = '';
  if (m.cacheHitRate !== null && m.cacheReadTokens > 0) {
    const hitColor = m.cacheHitRate >= 80 ? C.brightGreen : (m.cacheHitRate >= 50 ? C.brightYellow : C.brightRed);
    const hitPctStr = m.cacheHitRate >= 99.9 ? '99.9%' : (m.cacheHitRate === 100 ? '100%' : m.cacheHitRate.toFixed(0) + '%');
    const missFmt = formatTokens(m.inTokens);
    const hitFmt = formatTokens(m.cacheReadTokens);
    const breakdown = m.inTokens > 0 ? ` ${C.dim}(${hitFmt} hit, ${missFmt} miss)${C.reset}` : '';
    cacheSeg = `${C.gray}Cache: ${hitColor}${hitPctStr} hit${C.reset}${breakdown}`;
  }

  const line4 = cacheSeg ? [tokSeg, cacheSeg].join(sep) : tokSeg;

  // --- Line 5: Confirm Alert | Mode / Agent State | Vim | Queued | Version ---
  const line5Parts = [];
  if (m.toolConfirmationActive) {
    line5Parts.push(isAscii
      ? `${C.bgYellow}${C.black}${C.bold} [CONFIRM] ${C.reset}`
      : `${C.bgYellow}${C.black}${C.bold} ✋ CONFIRM ${C.reset}`);
  }
  if (m.modeText) {
    const arrow = isAscii ? '>> ' : '▸▸ ';
    line5Parts.push(`${C.brightYellow}${arrow}${m.modeText}${C.reset}`);
  } else {
    line5Parts.push(`${formatAgentState(m.agentState, isAscii)} ${C.dim}(Antigravity CLI)${C.reset}`);
  }
  if (m.vimMode) {
    const vimColor = m.vimMode === 'INSERT' ? C.brightGreen : C.brightCyan;
    line5Parts.push(`${vimColor}[${m.vimMode}]${C.reset}`);
  }
  if (m.queuedMessagesCount > 0) {
    const icon = isAscii ? 'Q:' : '📬 ';
    line5Parts.push(`${C.brightYellow}${icon}${m.queuedMessagesCount} queued${C.reset}`);
  }
  if (m.version) {
    line5Parts.push(`${C.dim}v${m.version.replace(/^v/i, '')}${C.reset}`);
  }
  const line5 = line5Parts.join(sep);

  return [line1, line2, line3, line4, line5].join('\n');
}

/**
 * Adaptive Inline Layout (Single-Line).
 * Responsively packs segments according to terminal width.
 */
function renderInlineLayout(m, options = {}) {
  const isAscii = options.ascii || USE_ASCII;
  const style = options.style || STYLE_ARG || 'default';
  const termWidth = m.terminalWidth;

  // Separators
  let sep = `${C.gray} │ ${C.reset}`;
  if (style === 'minimal') sep = `${C.gray} • ${C.reset}`;
  if (style === 'powerline') sep = `${C.gray}  ${C.reset}`;
  if (isAscii) sep = `${C.gray} | ${C.reset}`;

  // 1. Agent State (+ Confirm Alert / Vim / Queued)
  const confirmSeg = m.toolConfirmationActive
    ? (isAscii ? `${C.bgYellow}${C.black}${C.bold} [CONFIRM] ${C.reset}` : `${C.bgYellow}${C.black}${C.bold} ✋ CONFIRM ${C.reset}`)
    : '';
  const stateSeg = confirmSeg || formatAgentState(m.agentState, isAscii);

  const vimSeg = m.vimMode
    ? `${m.vimMode === 'INSERT' ? C.brightGreen : C.brightCyan}[${m.vimMode}]${C.reset}`
    : '';

  const queuedSeg = m.queuedMessagesCount > 0
    ? `${C.brightYellow}${isAscii ? 'Q:' : '📬 '}${m.queuedMessagesCount}${C.reset}`
    : '';

  // 2. Model & Effort
  const effortSeg = m.effort ? `${C.dim}[${m.effort}]${C.reset}` : '';
  const modelFull = `${C.bold}${C.brightWhite}${m.modelName}${C.reset}${effortSeg ? ' ' + effortSeg : ''}`;
  const modelShort = `${C.bold}${C.brightWhite}${m.modelName.replace(/^Gemini\s+/i, '')}${C.reset}`;

  // 3. Tokens & Cache
  const totalFmt = formatTokens(m.totalTokens);
  const inFmt = formatTokens(m.inTokens);
  const outFmt = formatTokens(m.outTokens);
  const cacheFmt = formatTokens(m.cacheReadTokens);

  const tokFullSeg = `${C.gray}Tokens ${C.bold}${C.brightWhite}${totalFmt}${C.reset} ${C.dim}(in:${inFmt}, out:${outFmt}, cache:${cacheFmt})${C.reset}`;
  const tokShortSeg = `${C.gray}Tok ${C.brightWhite}${totalFmt}${C.reset}`;

  // 4. Cache Hit Rate
  let cacheHitSeg = '';
  if (m.cacheHitRate !== null && m.cacheReadTokens > 0) {
    const hitColor = m.cacheHitRate >= 80 ? C.brightGreen : (m.cacheHitRate >= 50 ? C.brightYellow : C.brightRed);
    const hitPctStr = m.cacheHitRate >= 99.9 ? '99.9%' : (m.cacheHitRate === 100 ? '100%' : m.cacheHitRate.toFixed(0) + '%');
    const icon = isAscii ? 'cache:' : '⚡ ';
    cacheHitSeg = `${hitColor}${icon}${hitPctStr} hit${C.reset}`;
  }

  // 5. Tools & Subagents
  let toolsFullSeg = '';
  let toolsShortSeg = '';
  if (m.toolCount > 0) {
    const icon = isAscii ? '' : '🛠️ ';
    const label = `${m.toolCount} ${m.toolCount === 1 ? 'tool' : 'tools'}`;
    toolsShortSeg = `${C.cyan}${icon}${label}${C.reset}`;

    let toolBreakdown = '';
    if (m.toolCounts && Object.keys(m.toolCounts).length > 0) {
      const parts = Object.entries(m.toolCounts)
        .filter(([_, count]) => count > 0)
        .sort((a, b) => b[1] - a[1])
        .map(([name, count]) => `${getToolIcon(name, isAscii)}${name}: ${count}`);
      if (parts.length > 0) {
        toolBreakdown = ` (${parts.join(', ')})`;
      }
    } else if (m.activeTool) {
      toolBreakdown = ` (${getToolIcon(m.activeTool, isAscii)}${m.activeTool})`;
    }
    toolsFullSeg = `${C.cyan}${icon}${label}${toolBreakdown}${C.reset}`;
  }

  let subagentSeg = '';
  if (m.subagentCount > 0) {
    const icon = isAscii ? '' : '🤖 ';
    const subLabel = m.subagentRunning > 0
      ? `${m.subagentRunning}/${m.subagentCount} subagents`
      : `${m.subagentCount} ${m.subagentCount === 1 ? 'subagent' : 'subagents'}`;
    subagentSeg = `${C.brightMagenta}${icon}${subLabel}${C.reset}`;
  }

  // 6. VCS (git / jj / hg)
  let gitSeg = '';
  if (m.vcs && m.vcs.branch) {
    const vcsType = m.vcs.type || 'git';
    const branch = m.vcs.branch;
    const dirty = m.vcs.dirty ? `${C.brightYellow}*${C.reset}` : '';
    const icon = isAscii ? `${vcsType}:` : ' ';
    gitSeg = `${C.magenta}${icon}${branch}${dirty}${C.reset}`;
  }

  // 7. CWD / Workspace relative path
  let cwdSeg = '';
  if (m.workspaceLabel) {
    const icon = isAscii ? '' : '📁 ';
    cwdSeg = `${C.cyan}${icon}${m.workspaceLabel}${C.reset}`;
  }

  // 8. Sandbox & Meta
  let sandboxSeg = '';
  if (m.sandbox && m.sandbox.enabled) {
    sandboxSeg = isAscii ? `${C.green}[sbx]${C.reset}` : `${C.green}🛡️ sandbox${C.reset}`;
  }

  let tasksSeg = '';
  if (m.taskCount > 0) {
    const icon = isAscii ? '' : '⚡ ';
    tasksSeg = `${C.brightYellow}${icon}${m.taskCount} ${m.taskCount === 1 ? 'task' : 'tasks'}${C.reset}`;
  }

  let artifactsSeg = '';
  if (m.artifactCount > 0) {
    const icon = isAscii ? '' : '📄 ';
    artifactsSeg = `${C.blue}${icon}${m.artifactCount} ${m.artifactCount === 1 ? 'art' : 'arts'}${C.reset}`;
  }

  let costSeg = '';
  if (m.costEstimated > 0) {
    costSeg = `${C.dim}$${m.costEstimated.toFixed(3)}${C.reset}`;
  }

  // Progress Bar lengths to attempt
  const barLengths = termWidth >= 135 ? [10, 8, 6, 0] : (termWidth >= 95 ? [8, 6, 0] : [0]);

  for (const barLen of barLengths) {
    const { bar, color, pct } = renderProgressBar(m.usedPct, barLen, isAscii);
    const tokenInfo = (barLen === 10 && m.maxTokens > 0)
      ? ` ${C.dim}(${formatTokens(m.totalTokens)}/${formatTokens(m.maxTokens)})${C.reset}`
      : '';
    const ctxSeg = barLen > 0 ? `${bar} ${color}${pct}${C.reset}${tokenInfo}` : `${color}${pct}${C.reset}`;

    // Candidate segment combinations in priority order
    const candidateSets = [
      // 1. Everything with full tool breakdown
      [stateSeg, vimSeg, queuedSeg, modelFull, ctxSeg, tokFullSeg, cacheHitSeg, toolsFullSeg, subagentSeg, gitSeg, cwdSeg, sandboxSeg, tasksSeg, artifactsSeg, costSeg],
      // 2. Drop cost, artifacts, tasks, sandbox
      [stateSeg, vimSeg, queuedSeg, modelFull, ctxSeg, tokFullSeg, cacheHitSeg, toolsFullSeg, subagentSeg, gitSeg, cwdSeg],
      // 3. Compact tools & subagents
      [stateSeg, vimSeg, queuedSeg, modelFull, ctxSeg, tokFullSeg, cacheHitSeg, toolsShortSeg, subagentSeg, gitSeg, cwdSeg],
      // 4. Drop subagents & CWD (keep full token breakdown)
      [stateSeg, vimSeg, queuedSeg, modelFull, ctxSeg, tokFullSeg, cacheHitSeg, toolsShortSeg, gitSeg],
      // 5. Compact tokens
      [stateSeg, vimSeg, queuedSeg, modelFull, ctxSeg, tokShortSeg, cacheHitSeg, toolsShortSeg, gitSeg, cwdSeg],
      // 6. Short model & drop tools
      [stateSeg, vimSeg, queuedSeg, modelShort, ctxSeg, tokShortSeg, cacheHitSeg, gitSeg, cwdSeg],
      // 7. Drop cache & CWD
      [stateSeg, queuedSeg, modelShort, ctxSeg, tokShortSeg, gitSeg],
      // 8. Minimal: State, Model, Ctx, Short Tokens
      [stateSeg, modelShort, ctxSeg, tokShortSeg],
      // 9. Bare minimum
      [stateSeg, modelShort, ctxSeg]
    ];

    for (const candidates of candidateSets) {
      const active = candidates.filter(Boolean);
      const line = active.join(sep);
      if (visibleLength(line) <= termWidth) {
        return line;
      }
    }
  }

  // Ultimate fallback
  const { color, pct } = renderProgressBar(m.usedPct, 0, isAscii);
  return `${stateSeg} ${color}${pct}${C.reset}`;
}

/**
 * Main Statusline Renderer.
 */
function renderStatusline(payload, options = {}) {
  if (!payload || typeof payload !== 'object') {
    return `${C.gray}[antigravity]${C.reset}`;
  }

  const isAscii = options.ascii || USE_ASCII;
  const metrics = extractMetrics(payload);
  const isStacked = options.stacked || IS_STACKED;

  if (isStacked) {
    return renderStackedLayout(metrics, isAscii);
  }

  return renderInlineLayout(metrics, options);
}

// --- CLI Modes: --test, --demo, --help, or Stdin Stream ---

function runDemo() {
  console.log(`\n${C.bold}${C.brightCyan}=== Antigravity & Claude CLI Statusline Demo ===${C.reset}\n`);

  const sampleStates = ['idle', 'working', 'tool_use', 'reviewing', 'error'];
  const samplePcts = [4.2, 35.8, 62.4, 88.9, 94.5];

  console.log(`${C.bold}${C.brightWhite}[Mode 1: Stacked Layout - Similar to Claude Code Screenshot]${C.reset}\n`);

  const demoClaudePayload = {
    product: 'antigravity',
    user: 'damador',
    duration_ms: 45000,
    cwd: process.cwd(),
    agent_state: 'idle',
    model: {
      id: 'claude-3-5-sonnet',
      display_name: 'Opus 5.5'
    },
    context_window: {
      total_input_tokens: 2,
      total_output_tokens: 15,
      cache_read_tokens: 37000,
      context_window_size: 200000,
      used_percentage: 4.0
    },
    rate_limits: {
      five_hour: {
        used_percentage: 47.0
      },
      resets_in: '1h 19m'
    },
    context_files: ['CLAUDE.md'],
    mcp_count: 2,
    tool_count: 8,
    tool_breakdown: { read_file: 5, run_command: 3 },
    subagent_count: 1,
    vcs: {
      branch: 'main',
      dirty: false
    },
    mode_text: 'auto mode on (shift+tab to cycle)'
  };

  console.log(renderStackedLayout(extractMetrics(demoClaudePayload), false));
  console.log('\n' + '─'.repeat(80) + '\n');

  console.log(`${C.bold}${C.brightWhite}[Mode 2: Live Antigravity CLI (agy) Schema in Stacked Layout]${C.reset}\n`);
  const demoAgyStacked = {
    email: 'damador@example.com',
    title: 'Refactor statusline payload parser',
    version: '1.6.2',
    duration_ms: 780000,
    workspace: {
      project_dir: process.cwd(),
      current_dir: path.join(process.cwd(), 'src')
    },
    status: 'working',
    mode: 'auto',
    vim: { mode: 'NORMAL' },
    queued_messages_count: 2,
    tool_confirmation_active: true,
    model: {
      id: 'gemini-3.8-flash',
      display_name: 'Gemini Helium',
      effort: 'medium'
    },
    context_window: {
      total_input_tokens: 376000,
      total_output_tokens: 31000,
      cache_read_tokens: 3840000,
      context_window_size: 1048576,
      used_percentage: 24.5
    },
    quotas: {
      five_hour: { remaining_fraction: 0.62, reset_in_seconds: 5400 },
      weekly: { remaining_fraction: 0.85, reset_in_seconds: 172800 }
    },
    tool_count: 86,
    tool_breakdown: { run_command: 42, read_file: 28, edit_file: 16 },
    subagents: [
      { name: 'research-1', role: 'Codebase Researcher', status: 'running' },
      { name: 'test-1', role: 'Test Runner', status: 'completed' }
    ],
    artifacts_count: 3,
    mcp_count: 4,
    vcs: { type: 'git', branch: 'main', dirty: true },
    sandbox: { enabled: true }
  };
  console.log(renderStackedLayout(extractMetrics(demoAgyStacked), false));
  console.log('\n' + '─'.repeat(80) + '\n');

  console.log(`${C.bold}${C.brightWhite}[Mode 3: Adaptive Inline Single-Line Layouts]${C.reset}\n`);

  sampleStates.forEach((state, i) => {
    const dummyPayload = {
      product: 'antigravity',
      cwd: process.cwd(),
      agent_state: state,
      terminal_width: 140,
      artifact_count: i === 2 ? 3 : 0,
      task_count: i === 1 ? 2 : 0,
      tool_count: 12 * (i + 1),
      subagent_count: i === 1 ? 1 : 0,
      model: {
        id: 'gemini-3.8-flash',
        display_name: 'Gemini 3.8 Flash',
        effort: 'high'
      },
      context_window: {
        total_input_tokens: Math.round(45000 * (i + 1)),
        total_output_tokens: 4200,
        cache_read_tokens: Math.round(350000 * (i + 1)),
        context_window_size: 1048576,
        used_percentage: samplePcts[i]
      },
      vcs: {
        type: 'git',
        branch: 'main',
        dirty: i % 2 === 1
      },
      sandbox: {
        enabled: true
      },
      cost: {
        estimated: 0.025 * (i + 1)
      }
    };

    console.log(`${C.dim}[State: ${state}, Width: 140]${C.reset}`);
    console.log(renderInlineLayout(extractMetrics(dummyPayload), {}));
    console.log();
  });

  console.log(`${C.dim}[Adaptive Narrow: Width 85]${C.reset}`);
  console.log(renderInlineLayout(extractMetrics({
    agent_state: 'working',
    terminal_width: 85,
    model: { display_name: 'Gemini 3.8 Flash' },
    context_window: {
      total_input_tokens: 12000,
      total_output_tokens: 1500,
      cache_read_tokens: 140000,
      used_percentage: 42.1
    },
    tool_count: 14,
    vcs: { branch: 'feat/statusline', dirty: true },
    cwd: process.cwd()
  }), {}));
  console.log();

  console.log(`${C.dim}[ASCII Compatibility Mode]${C.reset}`);
  console.log(renderInlineLayout(extractMetrics({
    agent_state: 'tool_use',
    terminal_width: 100,
    model: { display_name: 'Gemini 3.8 Flash' },
    context_window: {
      total_input_tokens: 5000,
      total_output_tokens: 800,
      cache_read_tokens: 85000,
      used_percentage: 28.0
    },
    tool_count: 5,
    subagent_count: 1,
    vcs: { branch: 'main', dirty: false },
    cwd: process.cwd()
  }), { ascii: true }));
  console.log();
}

function showHelp() {
  console.log(`
${C.bold}Antigravity & Claude CLI Statusline Script${C.reset}

${C.yellow}Konfiguracja w Antigravity CLI (agy):${C.reset}
  1. Za pomocą komendy ukośnika wewnątrz TUI:
     - Styl wielowierszowy (Claude Code stacked layout):
       ${C.cyan}/statusline node "${__filename.replace(/\\/g, '/')}" --layout=stacked${C.reset}
     
     - Styl jednoliniowy (adaptive responsive inline):
       ${C.cyan}/statusline node "${__filename.replace(/\\/g, '/')}"${C.reset}

  2. Lub w pliku konfiguracyjnym settings.json (~/.gemini/antigravity-cli/settings.json):
     {
       "statusLine": {
         "type": "command",
         "command": "node \\"${__filename.replace(/\\/g, '\\\\')}\\" --layout=stacked",
         "enabled": true,
         "stack_with_default": false
       }
     }
     Uwaga: agy wspiera także natywny pasek postępu OSC 9;4 (AGY_CLI_OSC94=on/off)
     oraz opcjonalny tytuł karty terminala (terminalTitle w /config).

${C.yellow}Opcje wiersza poleceń i tryby pracy:${C.reset}
  --layout=stacked    Układ wielowierszowy (5 wierszy z metrykami jak w Claude Code)
  --layout=inline     Układ jednoliniowy, adaptujący się do szerokości okna
  --style=claude      Synonim dla --layout=stacked
  --style=minimal     Zwarte separatory punktowe (•)
  --style=powerline   Separatory w stylu Powerline ()
  --ascii             Wymusza tryb czystego ASCII (brak symboli UTF-8/Nerd Font)
  --no-color          Wyłącza sekwencje kolorów ANSI
  --test              Wykonuje natychmiastowy test z przykładowym stanem
  --demo              Wyświetla pełną demonstrację wszystkich trybów i stanów
  --help              Wyświetla ten ekran pomocy

${C.yellow}Nowe metryki:${C.reset}
  - Tokens: total (in: ..., out: ..., cache: ...)
  - Cache Hit / Miss: procent trafień pamięci podręcznej oraz rozbicie hit/miss
  - Tool Usage: łączna liczba wywołań narzędzi oraz aktywne narzędzie
  - Subagents: liczba uruchomionych i aktywnych podagentów
  - MCPs & Files: liczba serwerów MCP oraz plików reguł (CLAUDE.md, GEMINI.md)
`);
}

// Entrypoint
function main() {
  if (ARGS.includes('--help') || ARGS.includes('-h')) {
    showHelp();
    process.exit(0);
  }

  if (ARGS.includes('--demo')) {
    runDemo();
    process.exit(0);
  }

  if (ARGS.includes('--test')) {
    const testPayload = {
      status: 'idle',
      mode: 'auto',
      version: '1.6.2',
      title: 'Statusline schema check',
      vim: { mode: 'NORMAL' },
      terminal_width: process.stdout.columns || 120,
      workspace: {
        project_dir: process.cwd(),
        current_dir: process.cwd()
      },
      model: {
        id: 'gemini-3.8-flash',
        display_name: 'Gemini Helium',
        effort: 'medium'
      },
      context_window: {
        total_input_tokens: 145000,
        total_output_tokens: 12000,
        cache_read_tokens: 1250000,
        context_window_size: 1048576,
        used_percentage: 14.97
      },
      quotas: {
        five_hour: { remaining_fraction: 0.72, reset_in_seconds: 3900 }
      },
      vcs: {
        type: 'git',
        branch: 'main',
        dirty: false
      },
      sandbox: {
        enabled: true
      },
      tool_count: 24,
      tool_breakdown: { run_command: 14, read_file: 7, edit_file: 3 },
      subagents: [
        { name: 'research-1', role: 'Researcher', status: 'running' },
        { name: 'worker-1', role: 'Editor', status: 'completed' }
      ],
      artifacts_count: 2,
      mcp_count: 4,
      cost: {
        estimated: 0.015
      }
    };
    console.log(renderStatusline(testPayload));
    process.exit(0);
  }

  // Interactive TTY fallback (when user runs `node statusline.js` directly in terminal)
  if (process.stdin.isTTY) {
    showHelp();
    process.exit(0);
  }

  // Standard Stdin ingestion mode (when invoked by Antigravity CLI or Claude Code)
  let inputData = '';
  process.stdin.setEncoding('utf8');

  process.stdin.on('data', chunk => {
    inputData += chunk;
  });

  process.stdin.on('end', () => {
    if (!inputData.trim()) {
      process.exit(0);
    }

    try {
      const payload = JSON.parse(inputData);
      const rendered = renderStatusline(payload);
      process.stdout.write(rendered + '\n');
    } catch (err) {
      process.stdout.write(`${C.gray}[antigravity statusline: invalid payload]${C.reset}\n`);
    }
  });

  process.stdin.on('error', () => {
    process.exit(0);
  });
}

main();
