# Skills

Katalog zawiera skille agentowe (Agent Skills) zgodne ze standardem `SKILL.md`, wraz ze skryptami pomocniczymi automatyzującymi zadania konserwacyjne i diagnostyczne.

---

## cleanup-obsolete-apps

> **Windows only** — wymaga środowiska Node.js (v18+) oraz PowerShell.

Skill do bezpiecznego audytu i usuwania przestarzałych wersji aplikacji, pozostałości po aktualizacjach/instalatorach oraz osieroconych katalogów z folderu domowego użytkownika (`~`).

### Struktura

- **[`SKILL.md`](cleanup-obsolete-apps/SKILL.md)** — instrukcja workflow dla agenta AI (skanowanie dry-run, prezentacja tabeli wyników, obowiązkowe potwierdzenie użytkownika, bezpieczne przeniesienie do Kosza Windows oraz weryfikacja po czyszczeniu).
- **[`scripts/scan-obsolete-apps.mjs`](cleanup-obsolete-apps/scripts/scan-obsolete-apps.mjs)** — samodzielny skrypt Node.js (zero zewnętrznych zależności npm) wykonujący skanowanie i usuwanie.

### Zasada działania i kategoryzacja

1. **Indeksowanie systemu:**
   - Odczytuje listę zainstalowanych aplikacji z rejestru Windows (`HKCU`, `HKLM`, `WOW6432Node` — klucze `Uninstall`).
   - Pobiera ścieżki aktualnie uruchomionych procesów, aby nigdy nie naruszyć aktywnych programów.
2. **Skanowanie katalogów:**
   - Przeszukuje `~`, `~/AppData/Local`, `~/AppData/Local/Programs` oraz `~/AppData/Roaming`.
   - Automatycznie pomija symlinki/junctions NTFS oraz chronione katalogi systemowe i dane użytkownika (np. `Desktop`, `Documents`, `.ssh`, `.gemini`, `.claude`, `.vscode`, `Microsoft`, `Windows`).
3. **Kategoryzacja znalezisk według poziomu pewności:**
   - **High (`obsolete-version`, `upgrade-leftover`)** — starsze podkatalogi wersjonowane (`app-<wersja>`) przy obecności nowszego wydania oraz pozostałości aktualizacji (`.old`, `.bak`, `staging`, `SquirrelTemp`, `temp_update`, `installer-cache`).
   - **Medium (`orphaned-program`)** — katalogi w `AppData/Local/Programs` bez dopasowanej zainstalowanej aplikacji ani aktywnego procesu.
   - **Low (`orphaned-data`)** — niedopasowane katalogi w `AppData/Local`, `AppData/Roaming` lub `~` (mogą należeć do narzędzi CLI lub aplikacji portable — wymagają ostrożnej weryfikacji).

### Bezpieczeństwo

- Domyślnie skrypt działa wyłącznie w trybie odczytu (**dry-run**).
- Tryb usuwania (`--remove --paths-file <plik.json>`) domyślnie przenosi wskazane ścieżki do **Kosza Windows** (możliwość przywrócenia).
- Trwałe usunięcie następuje wyłącznie po jawnym podaniu flagi `--permanent`.
- Skrypt blokuje usuwanie chronionych katalogów, ścieżek spoza folderu domowego oraz folderów używanych przez uruchomione procesy.

### Użycie

```powershell
# 1. Skanowanie w trybie podglądu (dry-run)
node skills/cleanup-obsolete-apps/scripts/scan-obsolete-apps.mjs

# 2. Skanowanie z wyjściem JSON (opcjonalnie --home <ścieżka>)
node skills/cleanup-obsolete-apps/scripts/scan-obsolete-apps.mjs --json

# 3. Przeniesienie zatwierdzonych ścieżek (z pliku JSON) do Kosza Windows
node skills/cleanup-obsolete-apps/scripts/scan-obsolete-apps.mjs --remove --paths-file approved-paths.json

# 4. Trwałe usunięcie zatwierdzonych ścieżek (z pominięciem Kosza)
node skills/cleanup-obsolete-apps/scripts/scan-obsolete-apps.mjs --remove --permanent --paths-file approved-paths.json
```
