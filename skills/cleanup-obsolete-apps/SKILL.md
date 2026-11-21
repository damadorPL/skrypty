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

Run the helper script [scan-obsolete-apps.mjs](./scripts/scan-obsolete-apps.mjs) from the skill directory:

```powershell
node ".\skills\cleanup-obsolete-apps\scripts\scan-obsolete-apps.mjs"
```

Pass `--json` if you need structured output for filtering or reporting.

The script:
1. Queries Windows installed applications (`HKCU`, `HKLM`, `WOW6432Node` Uninstall registry keys) and active running processes.
2. Scans `~`, `~/AppData/Local`, `~/AppData/Local/Programs`, and `~/AppData/Roaming` (skipping NTFS junctions/symlinks and protected system/user-data directories).
3. Categorizes findings by confidence:
   - **High (`obsolete-version`, `upgrade-leftover`)**: Older `app-<ver>` / versioned subdirectories alongside a newer installed version, or `.old` / `.bak` / `staging` / `SquirrelTemp` / `temp_update` upgrade remnants.
   - **Medium (`orphaned-program`)**: Directories in `AppData/Local/Programs` with no matching installed app or running process.
   - **Low (`orphaned-data`)**: Unmatched app/dot-folders in `AppData/Local`, `AppData/Roaming`, or `~` (may belong to portable apps or CLI tools—require careful user review).

### 2. Present Findings & Request Confirmation

Summarize the scan results in a table showing:
- **Confidence** (`High`, `Medium`, `Low`)
- **Category** (`obsolete-version`, `upgrade-leftover`, `orphaned-program`, `orphaned-data`)
- **Path**
- **Detected vs. Installed Version** (if applicable)
- **Size (MB)**

Ask the user which categories or specific paths they want to remove (defaulting recommendation to **High** confidence items, and moving to the Recycle Bin rather than permanent deletion).

### 3. Remove Approved Items

Write the approved absolute paths to a temporary JSON array file (e.g., in the conversation scratch directory) and run:

```powershell
node ".\skills\cleanup-obsolete-apps\scripts\scan-obsolete-apps.mjs" --remove --paths-file "<path-to-approved-paths.json>"
```

- By default, `--remove` moves items to the **Windows Recycle Bin** so they can be recovered if needed.
- Only pass `--permanent` if the user explicitly asks to bypass the Recycle Bin.
- The script refuses to remove protected directories, paths outside the home folder, or folders currently locked by a running process.

### 4. Verify Cleanup

Re-run the scan (dry-run) to confirm the approved items are gone and report the total disk space reclaimed.
