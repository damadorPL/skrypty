# Configs

Katalog zawiera konfiguracje środowiska terminala i promptu.

---

## `damador_shell.omp.json`

Własny motyw [Oh My Posh](https://ohmyposh.dev/) (schemat `version: 4`) z obsługą gita, czasu wykonania poleceń, zużycia pamięci RAM oraz automatycznym wykrywaniem popularnych języków i menedżerów pakietów:

- **Python** (`python`) — wykrywa środowiska `uv`, `venv` oraz wersję Pythona
- **Node.js** (`node`)
- **pnpm** (`pnpm`), **Bun** (`bun`), **npm** (`npm`, wyzwalany przez `package-lock.json`)
- **Go** (`go`), **Rust** (`rust`), **Java** (`java`), **.NET / C#** (`dotnet`), **PHP** (`php`), **Ruby** (`ruby`)

---

### 1. Instalacja Oh My Posh (Windows)

```powershell
winget install JanDeDobbeleer.OhMyPosh -s winget
```

Aktualizacja:

```powershell
winget upgrade JanDeDobbeleer.OhMyPosh -s winget
```

---

### 2. Instalacja i aktualizacja czcionek Nerd Fonts

Motyw wymaga czcionki **Nerd Font** (np. `FiraCode Nerd Font` lub `FiraMono Nerd Font`), aby ikony języków, gita i ścieżek wyświetlały się poprawnie.

```powershell
# Instalacja / aktualizacja FiraCode Nerd Font
oh-my-posh font install FiraCode

# Instalacja / aktualizacja FiraMono Nerd Font
oh-my-posh font install FiraMono

# Interaktywny wybór dowolnej innej czcionki Nerd Font
oh-my-posh font install
```

> [!IMPORTANT]
> Po instalacji ustaw wybraną czcionkę (np. `FiraCode Nerd Font`) w ustawieniach swojego terminala (Windows Terminal / VS Code `terminal.integrated.fontFamily`) i uruchom terminal ponownie.

---

### 3. Zastosowanie motywu

Skopiuj plik motywu do katalogu motywów Oh My Posh:

```powershell
Copy-Item .\damador_shell.omp.json "$env:POSH_THEMES_PATH\damador_shell.omp.json" -Force
```

Następnie dodaj inicjalizację do swojego profilu PowerShell (`notepad $PROFILE`):

```powershell
oh-my-posh init pwsh --config "$env:POSH_THEMES_PATH\damador_shell.omp.json" | Invoke-Expression
```

Możesz też wskazać ścieżkę bezpośrednio do pliku z repozytorium:

```powershell
oh-my-posh init pwsh --config "$env:USERPROFILE\Documents\Code\skrypty\configs\damador_shell.omp.json" | Invoke-Expression
```

Przeładuj profil w bieżącej sesji:

```powershell
. $PROFILE
```
