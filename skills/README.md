# Skills

Katalog zawiera skille agentowe (Agent Skills) zgodne ze standardem `SKILL.md`, wraz ze skryptami pomocniczymi automatyzującymi zadania konserwacyjne i diagnostyczne.

---

## cleanup-obsolete-apps

> **Windows only** — wymaga środowiska Node.js (v18+) oraz PowerShell.

Zunifikowany skill i silnik CLI do bezpiecznego audytu oraz usuwania przestarzałych wersji aplikacji, pozostałości po aktualizacjach/instalatorach, cache Node.js/V8/npm, nieaktualnych wpisów `PATH` oraz znalezisk systemowych w `Program Files` / SDK.

### Struktura

- **[`SKILL.md`](cleanup-obsolete-apps/SKILL.md)** — instrukcja workflow dla agenta AI (skanowanie dry-run, prezentacja tabeli wyników, obowiązkowe potwierdzenie użytkownika, przeniesienie do Kosza Windows oraz weryfikacja).
- **[`scripts/scan-obsolete-apps.mjs`](cleanup-obsolete-apps/scripts/scan-obsolete-apps.mjs)** — jedyny, samodzielny skrypt ESM Node.js (zero zewnętrznych zależności npm) używany zarówno przez skilla, jak i przez wrapper [`cleanup/cleanup-apps-and-caches.mjs`](../cleanup/cleanup-apps-and-caches.mjs).

### Zakres działania i flagi

1. **Skanowanie katalogu domowego (domyślne, dry-run):**
   - Indeksuje rejestr Windows (`HKCU`, `HKLM`, `WOW6432Node` — `Uninstall`) oraz uruchomione procesy.
   - Przeszukuje `~`, `~/AppData/Local`, `~/AppData/Local/Programs` oraz `~/AppData/Roaming` (pomija symlinki/junctions NTFS i chronione katalogi).
   - Wykrywa starsze wersje SemVer (z obsługą prerelease), pozostałości aktualizacji (`.old`, `.bak`, `staging`, `SquirrelTemp`, `temp_update`, `installer-cache` oraz katalogi `Nazwa.<uuid>`).
   - Kategorie pewności: **High** (`obsolete-version`, `upgrade-leftover`, `cache`), **Medium** (`orphaned-program`, `cache` dla npm), **Low** (`orphaned-data` — emitowane wyłącznie z `--include-low`).
2. **Rozszerzone moduły:**
   - `--include-caches` — skanuje wydania narzędzi deweloperskich (`.archon`, `.cua-driver`, `copilot`, `claude-code`, `vite-plus`) oraz cache `node-gyp`, `node-compile-cache`, `v8-compile-cache`, `npm-cache`.
   - `--audit-path` — wykrywa brakujące i zduplikowane wpisy `PATH` (Machine + User) oraz zduplikowane binarki CLI (`node`, `npm`, `pnpm`, `python`, `uv`, `choco`, `rg`, `ffmpeg` itd.) wraz z wersjami.
   - `--audit-system` — skanowanie tylko do odczytu `Program Files` / `Program Files (x86)` (puste katalogi, foldery `<nazwa>.<uuid>`, stare katalogi `CUDA\v*`) oraz przestarzałe równoległe instalacje `.NET SDK`.
   - `--all` — włącza `--include-caches`, `--audit-path` oraz `--audit-system`.
   - `--emit-admin-script <plik.ps1>` — generuje gotowy skrypt PowerShell (`#Requires -RunAsAdministrator`) dla znalezisk systemowych.

### Bezpieczeństwo

- Domyślnie skrypt działa wyłącznie w trybie odczytu (**dry-run**).
- Tryb usuwania (`--remove --paths-file <plik.json>`) przenosi wskazane ścieżki z katalogu domowego do **Kosza Windows**.
- Trwałe usunięcie następuje wyłącznie po podaniu `--permanent`.
- Skrypt blokuje usuwanie chronionych katalogów, ścieżek spoza katalogu domowego oraz folderów używanych przez uruchomione procesy.

### Użycie

```powershell
# 1. Podstawowy audyt (dry-run)
node skills/cleanup-obsolete-apps/scripts/scan-obsolete-apps.mjs

# 2. Pełny audyt (cache + PATH + duplikaty CLI + system)
node skills/cleanup-obsolete-apps/scripts/scan-obsolete-apps.mjs --all

# 3. Wyjście JSON (opcjonalnie --home <ścieżka>, --include-low)
node skills/cleanup-obsolete-apps/scripts/scan-obsolete-apps.mjs --all --json

# 4. Wygenerowanie skryptu Admin dla znalezisk systemowych
node skills/cleanup-obsolete-apps/scripts/scan-obsolete-apps.mjs --audit-system --emit-admin-script "$env:USERPROFILE\Desktop\cleanup-admin.ps1"

# 5. Przeniesienie zatwierdzonych ścieżek do Kosza Windows (+ opcjonalnie --prune-pnpm / --permanent)
node skills/cleanup-obsolete-apps/scripts/scan-obsolete-apps.mjs --remove --paths-file approved-paths.json
```
