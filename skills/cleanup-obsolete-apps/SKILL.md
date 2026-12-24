---
name: cleanup-obsolete-apps
description: >-
  Scans the user's home folder (~, AppData/Local, AppData/Local/Programs, AppData/Roaming)
  against the installed applications list to find obsolete app versions, leftover upgrade/backup
  folders, and orphaned app directories, then safely removes user-approved items. Use this skill
  when the user asks to clean up old app versions, remove leftover upgrade folders, or audit
  obsolete installed software in their home directory.
---

# Cleanup Obsolete Apps

Safely audit and remove obsolete application versions, leftover upgrade/staging folders, and orphaned app directories from the user's home folder (`~`).

> [!CAUTION]
> **Never delete any folder without explicit user confirmation.** Always run a dry-run scan first, present the findings grouped by confidence level, and wait for the user to approve the exact paths to remove.

## Workflow

### 1. Scan & Cross-Reference (Dry Run)

Run the unified helper script [scan-obsolete-apps.mjs](./scripts/scan-obsolete-apps.mjs) from the skill directory:

```powershell
# Default home-scope scan (high + medium)
node ".\skills\cleanup-obsolete-apps\scripts\scan-obsolete-apps.mjs"

# Full audit (dev-tool releases, Node/V8/npm caches, PATH & duplicate CLIs, read-only system audit)
node ".\skills\cleanup-obsolete-apps\scripts\scan-obsolete-apps.mjs" --all
```

Additional flags:
- `--include-caches`: include dev-tool release dirs (`.archon`, `.cua-driver`, `copilot`, `claude-code`, `vite-plus`) and Node/V8/npm caches.
- `--include-low`: include low-confidence `orphaned-data` directories in `AppData/Local` and `AppData/Roaming`.
- `--audit-path`: check missing/duplicate `PATH` entries and duplicate CLI binaries with versions.
- `--audit-system`: read-only scan of `Program Files` / `Program Files (x86)` leftovers (empty dirs, `<name>.<uuid>` staging folders, old `CUDA\v*`) and superseded `.NET SDK` installs.
- `--emit-admin-script <file.ps1>`: generate an elevated PowerShell script for system-scope findings (never execute automatically without user review).
- `--json`: structured JSON output for filtering or reporting.

The script:
1. Queries Windows installed applications (`HKCU`, `HKLM`, `WOW6432Node` Uninstall registry keys) and active running processes.
2. Scans `~`, `~/AppData/Local`, `~/AppData/Local/Programs`, and `~/AppData/Roaming` (skipping NTFS junctions/symlinks and protected system/user-data directories).
3. Categorizes findings by confidence:
   - **High (`obsolete-version`, `upgrade-leftover`, `empty-leftover`, `superseded-sdk`, `cache`)**: Older `app-<ver>` / SemVer subdirectories (prerelease-aware), `.old` / `.bak` / `staging` / `SquirrelTemp` / `temp_update` / `<name>.<uuid>` remnants, and stale Node/V8 compile caches.
   - **Medium (`orphaned-program`, `cache`)**: Directories in `AppData/Local/Programs` with no matching installed app or running process, plus large npm `_cacache` / `_npx` folders.
   - **Low (`orphaned-data`)**: Unmatched app/dot-folders in `AppData/Local` or `AppData/Roaming` (emitted only with `--include-low`).

### 2. Present Findings & Request Confirmation

Summarize the scan results in a table showing:
- **Confidence** (`High`, `Medium`, `Low`)
- **Category** (`obsolete-version`, `upgrade-leftover`, `orphaned-program`, `orphaned-data`, `cache`, `empty-leftover`, `superseded-sdk`)
- **Path**
- **Detected vs. Installed Version** (if applicable)
- **Size (MB)**

Also report any stale/duplicate `PATH` entries and duplicate CLI binaries when `--audit-path` or `--all` was used.

Ask the user which categories or specific paths they want to remove (defaulting recommendation to **High** confidence items, and moving to the Recycle Bin rather than permanent deletion).

### 3. Remove Approved Items

Write the approved absolute paths (home scope only) to a temporary JSON array file (e.g., in the conversation scratch directory) and run:

```powershell
node ".\skills\cleanup-obsolete-apps\scripts\scan-obsolete-apps.mjs" --remove --paths-file "<path-to-approved-paths.json>"
```

- By default, `--remove` moves items to the **Windows Recycle Bin** so they can be recovered if needed.
- Pass `--prune-pnpm` to run `pnpm store prune` after cleaning.
- Only pass `--permanent` if the user explicitly asks to bypass the Recycle Bin.
- For system-scope items (`Program Files`, superseded SDKs), use `--audit-system --emit-admin-script <file.ps1>` so the user can review and run the elevated script as Administrator.
- The script refuses to remove protected directories, paths outside the home folder, or folders currently locked by a running process.

### 4. Verify Cleanup

Re-run the scan (dry-run) to confirm the approved items are gone and report the total disk space reclaimed.
