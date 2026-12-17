# PowerShell Scripts

Katalog zawiera zaawansowane skrypty automatyzacji i konserwacji środowiska deweloperskiego dla systemu Windows w środowisku PowerShell.

---

## update.ps1

> **Windows only** — wymaga programu PowerShell 5.1+ lub PowerShell 7+ oraz połączenia z internetem.

Skrypt definiuje funkcję `Get-UpdateTools`, która automatyzuje proces weryfikacji, instalacji oraz aktualizacji zestawu nowoczesnych narzędzi programistycznych i menedżerów środowisk.

### Kluczowe funkcjonalności

1. **Automatyczna instalacja brakujących narzędzi**
   - Przed przystąpieniem do aktualizacji funkcja weryfikuje dostępność w systemie narzędzi:
     - `uv` (szybki instalator i resolver pakietów Python)
     - `pnpm` (szybki, oszczędny dyskowo menedżer pakietów Node.js)
     - `bun` (kompleksowy runtime JavaScript / TypeScript)
     - `claude` (Claude Code CLI)
     - `agy` (Google Antigravity CLI)
     - `go` (język programowania Go)
   - W przypadku wykrycia braku któregokolwiek z narzędzi, skrypt automatycznie pobiera je i instaluje z oficjalnych skryptów instalacyjnych dostawców.

2. **Inteligentna weryfikacja i aktualizacja narzędzi**
   - **uv** — sprawdza instalację lokalną, pobiera status wersji przez `uv self update --dry-run` i dokonuje aktualizacji z wizualizacją paska postępu (`Write-Progress`).
   - **pnpm** — weryfikuje wersję lokalną względem najnowszej wersji w rejestrze npm, uruchamia natywne `pnpm self-update`, a w razie potrzeby stosuje automatyczny mechanizm awaryjny (fallback) pobierający oficjalny instalator `install.ps1`.
   - **Bun** — porównuje zainstalowaną wersję z rejestrem i wykonuje `bun upgrade` ze wskaźnikiem postępu.
   - **Claude Code (`@anthropic-ai/claude-code`)** — sprawdza rejestr npm i aktualizuje narzędzie komendą `claude update`.
   - **Antigravity CLI (`agy`)** — sprawdza i aktualizuje CLI za pomocą natywnego mechanizmu `agy update`.
   - **Go (`go`)** — sprawdza najnowszą stabilną wersję z oficjalnego API (`go.dev/dl/?mode=json`), weryfikuje sumę kontrolną SHA256 i instaluje/aktualizuje pakiet za pomocą oficjalnego instalatora MSI.

3. **Globalne pakiety npm**
   - Skanuje pakiety zainstalowane globalnie (`npm list -g --depth=0`).
   - Dla każdego pakietu odpytuje rejestr npm o najnowszą wersję oraz czas publikacji ostatniego wydania (`time.modified`).
   - Automatycznie aktualizuje przestarzałe pakiety do wersji `@latest`.
   - Prezentuje czytelną tabelę podsumowującą: nazwę pakietu, wersję zainstalowaną, najnowszą wersję, datę ostatniej publikacji oraz relatywny czas od aktualizacji.

4. **PHP i Composer (opcjonalnie z `php-composer.ps1`)**
   - Jeśli w tym samym katalogu znajduje się plik `php-composer.ps1`, `Get-UpdateTools` automatycznie go importuje i uruchamia `Update-PhpAndComposer -Embedded`.

5. **Deduplikacja zmiennej środowiskowej PATH**
   - Po zakończeniu sprawdzania narzędzi skrypt automatycznie bada zmienną środowiskową `Path` w gałęzi użytkownika.
   - Wykrywa i usuwa zduplikowane wpisy, zachowując czystość i optymalną kolejność przeszukiwania ścieżek binariów.

---

### Sposób użycia

Otwórz terminal PowerShell i załaduj funkcję do bieżącej sesji (tzw. dot-sourcing), a następnie ją wywołaj:

```powershell
# Załadowanie funkcji do sesji
. .\update.ps1

# Uruchomienie procedury aktualizacji narzędzi
Get-UpdateTools
```

> [!TIP]
> Możesz dodać wywołanie `. <ścieżka>\update.ps1` do swojego profilu PowerShell (`$PROFILE`), aby funkcja `Get-UpdateTools` była zawsze dostępna w każdej nowej sesji terminala.

---

## php-composer.ps1

> **Windows only** — wymaga programu PowerShell 5.1+ lub PowerShell 7+ oraz połączenia z internetem.

Skrypt definiuje funkcję `Update-PhpAndComposer`, która automatyzuje instalację i aktualizację **PHP** oraz **Composera** na Windows. Może działać samodzielnie lub zostać zaimportowana przez `update.ps1`.

### Kluczowe funkcjonalności

1. **PHP**
   - Wykrywa aktualnie zainstalowaną wersję PHP, architekturę (`x64`/`x86`) oraz tryb (`nts`/`ts`).
   - Pobiera listę dostępnych gałęzi z oficjalnego API (`windows.php.net/downloads/releases/releases.json`), wyświetla je w interaktywnym menu wyboru (lub pozwala pominąć krok) i weryfikuje sumę kontrolną SHA256.
   - Przy nowej instalacji rozpakowuje PHP do `%LOCALAPPDATA%\Programs\PHP\current`, konfiguruje `php.ini` (z włączonymi rozszerzeniami wymaganymi m.in. przez Composera: `curl`, `fileinfo`, `mbstring`, `openssl`, `zip`) i dodaje ścieżkę do zmiennej `Path` użytkownika.
   - Przy aktualizacji zachowuje istniejący plik `php.ini` oraz obsługuje instalacje oparte o dowiązanie `current` (junction), w razie potrzeby prosząc o podniesienie uprawnień (UAC).

2. **Composer**
   - Sprawdza dostępność `php` i pobiera dostępne kanały wydań z `https://getcomposer.org/versions` (`stable`, `2.2 LTS`, `preview`), wyświetlając menu wyboru wersji (lub możliwość pominięcia).
   - Jeśli `composer` nie jest zainstalowany, pobiera `composer.phar` (z weryfikacją SHA256, jeśli dostępna) do `%LOCALAPPDATA%\Programs\Composer`, tworzy wrapper `composer.bat` i dodaje katalog do zmiennej `Path` użytkownika.
   - Jeśli `composer` jest zainstalowany i wybrana wersja różni się od obecnej, uruchamia `composer self-update --<kanał>`.

### Sposób użycia

```powershell
# Bezpośrednie uruchomienie skryptu (interaktywny wybór wersji)
.\php-composer.ps1

# Lub załadowanie funkcji do sesji (dot-sourcing)
. .\php-composer.ps1
Update-PhpAndComposer

# Tryb nieinteraktywny lub z góry określone wersje
Update-PhpAndComposer -PhpBranch 8.4 -ComposerChannel stable
Update-PhpAndComposer -NonInteractive
```
