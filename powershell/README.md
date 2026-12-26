# PowerShell & Oh My Posh

Kompletne środowisko **PowerShell 7 + Oh My Posh** wraz ze skryptami aktualizacji narzędzi deweloperskich — gotowe do odtworzenia na nowym komputerze z Windows.

---

## Zawartość katalogu

| Plik | Opis |
|---|---|
| `setup.ps1` | Jednorazowy skrypt instalacyjny — odtwarza całe środowisko na nowym PC |
| `Microsoft.PowerShell_profile.ps1` | Profil PowerShell (`$PROFILE`): Oh My Posh z cache MSIX-aware, PSReadLine, filtrowanie historii, lazy `CommandNotFound`, helpery `va` / `vc` / `pipup` / `update` |
| `damador_shell.omp.json` | Własny motyw [Oh My Posh](https://ohmyposh.dev/) (`version: 4`, `streaming: 100`, `shell_integration`, `transient_prompt`, `tooltips`, `palette`) |
| `powershell.config.json` | Konfiguracja PowerShell 7 (`ExecutionPolicy`) |
| `common.ps1` | Wspólne helpery dla `update.ps1` i `php-composer.ps1` (`Update-SessionPath`, `Optimize-UserPath`, `Invoke-VerifiedDownload`, `Invoke-ElevatedProcess`) |
| `update.ps1` | Funkcja `Get-UpdateTools` — instalacja i aktualizacja narzędzi dev (`uv`, `pnpm`, `bun`, `claude`, `agy`, `cua-driver`, `go`, globalne pakiety npm, deduplikacja `PATH`) |
| `php-composer.ps1` | Funkcja `Update-PhpAndComposer` — interaktywna instalacja i aktualizacja PHP oraz Composera (używana też przez `update.ps1`) |
| `../antigravity/update-plugins.js` | Sprawdzanie i aktualizacja wtyczek Antigravity (`agy` / IDE) bezpośrednio z GitHub na podstawie `plugin.json` (kopiowana przez `setup.ps1` i używana przez `update.ps1`) |

---

## Wymagane wersje i moduły (stan referencyjny)

| Komponent | Wersja | Instalacja |
|---|---|---|
| **PowerShell** | `7.7.1` | `winget install Microsoft.PowerShell` *(lub Microsoft Store / MSIX)* |
| **Oh My Posh** | `33.6.1` | `winget install JanDeDobbeleer.OhMyPosh --source winget` *(lub Microsoft Store / MSIX)* |
| **PSReadLine** | `2.4.5` | Wbudowany w PowerShell 7.7.1 |
| **CompletionPredictor** | `0.1.1` | `Install-Module CompletionPredictor -Scope CurrentUser` |
| **Microsoft.WinGet.CommandNotFound** | `1.0.6.0` | `Install-Module Microsoft.WinGet.CommandNotFound -Scope CurrentUser` |
| **PHP** | `8.5.14` (NTS x64) | `C:\Program Files\PHP\current` → junction do pakietu WinGet `PHP.PHP.NTS.8.5` |
| **Composer** | `2.11.4` | `C:\ProgramData\ComposerSetup\bin` (`ComposerSetup`), `vendor\bin` w `%APPDATA%\Composer\vendor\bin` |
| **Nerd Fonts** | `FiraCode`, `FiraMono` | `oh-my-posh font install FiraCode` / `oh-my-posh font install FiraMono` |

> [!NOTE]
> Przy instalacji Oh My Posh jako pakietu **MSIX** (Microsoft Store) polecenie `oh-my-posh upgrade` nie jest obsługiwane — aktualizacje idą przez Microsoft Store lub `winget upgrade JanDeDobbeleer.OhMyPosh`. W motywie ustawiono `"upgrade": { "auto": false, "notice": false }`.
>
> Profil `$PROFILE` wykrywa aktualizacje MSIX poprzez klucz rejestru `HKCU:\Software\Classes\Local Settings\Software\Microsoft\Windows\CurrentVersion\AppModel\Repository\Packages\ohmyposh.cli_*` (zamiast `LastWriteTime` aliasu w `WindowsApps`), dzięki czemu `%TEMP%\oh-my-posh-cache.ps1` automatycznie odświeża się po aktualizacji.

---

## Odtworzenie na nowym komputerze

```powershell
git clone https://github.com/damadorPL/skrypty.git
cd skrypty\powershell
.\setup.ps1
```

Dostępne przełączniki `setup.ps1`:
- `-SkipWinget` — pomiń instalację Oh My Posh i PowerShell 7 przez `winget`
- `-SkipFonts` — pomiń instalację czcionek `FiraCode` i `FiraMono` Nerd Font
- `-SkipModules` — pomiń instalację modułów PowerShell (`CompletionPredictor`, `Microsoft.WinGet.CommandNotFound`)

Istniejące pliki docelowe (jeśli już istnieją i nie mają jeszcze kopii `*.bak`) są automatycznie zabezpieczane kopią `*.bak`. Po instalacji przez `winget` skrypt odświeża `PATH` przed instalacją czcionek oraz modułów `pwsh` i weryfikuje kody wyjścia.

> [!IMPORTANT]
> Po instalacji ustaw czcionkę **FiraCode Nerd Font** w ustawieniach terminala (Windows Terminal / VS Code `terminal.integrated.fontFamily`) i uruchom ponownie `pwsh`.

---

## `damador_shell.omp.json`

Własny motyw Oh My Posh (`version: 4`) z:
- **`streaming: 100`** — progresywne renderowanie promptu (daemon `oh-my-posh serve`) oraz `placeholder` dla wolniejszych segmentów (`git`, `docker`, `kubectl`)
- **`shell_integration: true`** — znaczniki OSC dla nawigacji między poleceniami w Windows Terminal
- **`transient_prompt`** — zwija poprzedni prompt po naciśnięciu `Enter` (kolor miętowy dla kodu `0`, czerwony dla błędu)
- **`palette`** — scentralizowane kolory (`white`, `pink`, `hotpink`, `peach`, `lavender`, `orchid`, `cyan`, `mint`, `red`)
- **`tooltips`** — `docker` (`docker`, `docker-compose`, `dc`) i `kubectl` (`kubectl`, `k`, `helm`, cache sesyjny `5m`) pojawiają się dynamicznie tylko podczas wpisywania odpowiednich poleceń
- **Segmenty języków** — `python` (`uv` / `venv`, `display_mode: "environment"` bez cache folderowego, aby unikać nieaktualnego venv) oraz z `cache: { duration: "30m", strategy: "folder" }`: `node`, `pnpm`, `bun`, `npm` (`package-lock.json`), `go`, `rust`, `java`, `dotnet`, `php`, `ruby`
- **Prawy blok**: `executiontime` (próg `500 ms`, `style: "dallas"`), `root`, `sysinfo` (RAM zaokrąglony do 1 miejsca po przecinku, `precision: 1`, cache sesyjny `10s`)
- **Ścieżka**: `agnoster_short` (`max_depth: 3`) + `status`

> [!TIP]
> Nie nadpisuj handlera `Enter` w `PSReadLine` (np. `Set-PSReadLineKeyHandler -Key Enter -Function ValidateAndAcceptLine`), ponieważ wyłącza to obsługę `transient_prompt` z Oh My Posh.

---

## `update.ps1`

> **Windows only** — wymaga programu PowerShell 5.1+ lub PowerShell 7+ oraz połączenia z internetem.

Skrypt definiuje funkcję `Get-UpdateTools`, która automatyzuje weryfikację, instalację oraz aktualizację narzędzi podzielonych na dwie grupy:

1. **Programming Tools**:
   - `uv` (`uv self update --dry-run` + pasek postępu)
   - `pnpm` (`pnpm self-update` + fallback `install.ps1`)
   - `bun` (`bun upgrade`)
   - `go` (oficjalne API `go.dev/dl/?mode=json`, weryfikacja SHA256, instalator MSI)
   - **PHP i Composer** — automatycznie importuje `php-composer.ps1` i uruchamia `Update-PhpAndComposer -Embedded`
   - **Globalne pakiety npm** (`npm list -g --depth=0`, aktualizacja przestarzałych do `@latest` + tabela podsumowująca)
2. **Agent Harnesses**:
   - `claude` (`@anthropic-ai/claude-code` → `claude update`)
   - `agy` (`agy update`)
   - `cua-driver` (`cua-driver check-update --json` + `cua-driver update --apply`)
   - **Antigravity Plugins** — sprawdza wtyczki przez `node update-plugins.js --check --json` (`Marketplace: <ver> / Git: <ver>` lub `Installed: <ver> / Git: <ver>`), a gdy są dostępne aktualizacje, automatycznie aktualizuje je z GitHub przez `node update-plugins.js --json`
3. **Shell & Prompt (tylko sprawdzanie)** — informuje o aktualizacjach `oh-my-posh` i `pwsh` przez `winget` (MSIX / Store)
4. **Równoległe pobieranie metadanych npm** (`ForEach-Object -Parallel` w PowerShell 7+), bezpieczne porównywanie wersji SemVer, weryfikacja `$LASTEXITCODE` i zmiany wersji przed raportowaniem `Updated`, fail-closed weryfikacja SHA256 (`common.ps1`), znormalizowana deduplikacja `Path` (z zachowaniem wpisów typu `C:\`) oraz **tabela podsumowująca** na końcu

Użycie:

```powershell
# Jeśli zainstalowano przez setup.ps1 (funkcja w $PROFILE):
update

# Szybkie częściowe uruchomienie (przełączniki):
update -SkipPhp
update -SkipAgents -SkipNpm

# Lub ręczne załadowanie:
. .\update.ps1
Get-UpdateTools
```

---

## `php-composer.ps1`

> **Windows only** — wymaga programu PowerShell 5.1+ lub PowerShell 7+ oraz połączenia z internetem.

Skrypt definiuje funkcję `Update-PhpAndComposer` — instalacja i aktualizacja **PHP** oraz **Composera**:

- **PHP** — wykrywa instalacje zarządzane przez **WinGet** (w tym junction `C:\Program Files\PHP\current` → `WinGet\Packages\PHP.PHP.*`): przy aktualizacji tej samej gałęzi wykonuje kopię `php.ini`, uruchamia `winget upgrade` i przywraca `php.ini`. Dla pozostałych gałęzi / nowych instalacji pobiera archiwum z `windows.php.net` z weryfikacją SHA256.
- **Composer** — rozpoznaje instalacje **ComposerSetup** (`C:\ProgramData\ComposerSetup\bin`) oraz standalone; aktualizuje przez `composer self-update` (z podniesieniem uprawnień UAC w razie potrzeby) lub instaluje z `getcomposer.org/versions`.

```powershell
# Bezpośrednie uruchomienie (interaktywne menu)
.\php-composer.ps1

# Tryb z parametrami / nieinteraktywny
Update-PhpAndComposer -PhpBranch 8.4 -ComposerChannel stable
Update-PhpAndComposer -NonInteractive
```
