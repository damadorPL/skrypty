# Antigravity Scripts

Katalog zawiera skrypty rozszerzające i integrujące się z narzędziem **Google Antigravity CLI (`agy`)** oraz **Claude Code**.

---

## statusline.js

> **Cross-platform (Windows / macOS / Linux)** — wymaga środowiska Node.js (v18+).

![Statusline Preview](img/statusline-preview.png)

Własny, responsywny i wysoce konfigurowalny pasek stanu (statusline) dla **Antigravity CLI (`agy`)** oraz **Claude Code**. Skrypt odbiera obiekt stanu sesji w formacie JSON ze standardowego wejścia (`stdin`) i generuje kolorowy pasek w stopce interfejsu TUI w jednym z dwóch układów: **wielowierszowym (stacked / styl Claude Code)** lub **adaptacyjnym jednoliniowym (inline)**.

### Podgląd układów

#### 1. Układ wielowierszowy (Stacked / Claude Code style) — `--layout=stacked`
![Stacked Statusline](img/statusline-stacked.png)

Odpowiada dokładnie 5-poziomowemu układowi znanemu z Claude Code:
- **Wiersz 1:** `[Model] (effort) | Użytkownik | ⏱ Czas trwania sesji | Tytuł konwersacji`
- **Wiersz 2:** `Context [bar] % | Quotas / Usage [bar] % (reset)`
- **Wiersz 3:** `Pliki reguł | MCPs | 🛠️ Narzędzia | 🤖 Podagenci | 📄 Artefakty |  VCS | 🛡️ Piaskownica`
- **Wiersz 4:** `Tokens X (in: X, out: X, cache: X) | Cache: XX% hit (hit/miss)`
- **Wiersz 5:** `✋ CONFIRM | ▸▸ Stan agenta / Tryb (auto/accept-edits/plan) | [NORMAL/INSERT] | 📬 queued | vX.Y.Z`

#### 2. Układ adaptacyjny jednoliniowy (Inline) — `--layout=inline`
Responsywny pasek jednoliniowy z dynamicznym dopasowaniem segmentów do szerokości okna (`terminal_width`), eliminujący nieestetyczne zawijanie wierszy w węższych terminalach.

---

### Kluczowe możliwości

- **Szczegółowe metryki tokenów (in / out / cache)** — precyzyjne rozbicie zużycia tokenów:
  `Tokens 37k (in: 2, out: 15, cache: 37k)`.
- **Wskaźnik Cache Hit / Miss** — procent trafień w pamięć podręczną prompt cache oraz liczby tokenów obsłużonych z cache vs przetworzonych na nowo (np. `Cache: 99.9% hit (37k hit, 2 miss)` lub `⚡ 99.9% hit`).
- **Wykorzystanie narzędzi (Tool Usage)** — sumaryczna liczba wykonanych operacji narzędziowych (`🛠️ 86 tools`), aktywne narzędzie oraz rozbicie na poszczególne narzędzia z dedykowanymi ikonami.
- **Pełna zgodność z najnowszym schematem `agy`** — obsługuje `status` (fallback: `agent_state`), mapę `quotas` (`remaining_fraction`, `remaining_amount`, `reset_in_seconds`, `disabled`), `mode` (`auto`, `accept-edits`, `plan`), `artifacts_count`, `tool_confirmation_active`, `queued_messages_count`, `title`, `vim.mode` (`NORMAL`/`INSERT`), `vcs.type` (`git`/`jj`/`hg`), relatywną ścieżkę `workspace.project_dir`, `email` oraz `version`.
- **Podagenci (Subagents)** — rozróżnia uruchomionych i łączną liczbę podagentów (`🤖 1/2 subagents`).
- **Wykrywanie MCP oraz plików reguł** — automatyczne zliczanie aktywnych serwerów MCP (`4 MCPs`) i plików konfiguracyjnych projektu (`CLAUDE.md`, `GEMINI.md`, rules).
- **Wizualny pasek Context Window** — graficzny pasek postępu zużycia tokenów z adaptacyjnymi kolorami:
  - Zielony: poniżej 60%
  - Żółty: 60% – 85%
  - Czerwony: powyżej 85%
- **Wskaźnik stanu agenta** — czytelne odznaki (`● IDLE`, `⚡ WORKING`, `⚙ TOOL`, `🔍 REVIEW`, `🔑 AUTH`, `⏳ INIT`, `✖ ERROR`, `✋ CONFIRM`).
- **Obsługa cyklu życia sesji i izolowany cache per konwersacja** — automatyczne wykrywanie nowej sesji oraz komendy `/new`. Pliki cache transkryptu w katalogu tymczasowym są rozdzielone per `conversation_id`, dzięki czemu wiele równoległych okien lub sesji `agy server` nie nadpisuje swoich metryk.
- **Wysoka wydajność i brak zależności** — czysty Node.js (moduły standardowe), przyrostowy odczyt transkryptu z cache'owaniem plikowym poniżej 2 ms.

---

### Konfiguracja w Antigravity CLI

#### Sposób 1: Bezpośrednio w CLI przez Slash Command

##### Układ wielowierszowy (stacked / Claude style):
```text
/statusline node <pełna-ścieżka-do-skryptu>/statusline.js --layout=stacked
```

##### Układ jednoliniowy (adaptacyjny):
```text
/statusline node <pełna-ścieżka-do-skryptu>/statusline.js
```

> [!NOTE]
> **Wskazówka dla Windows:** Nie otaczaj ścieżki zewnętrznymi cudzysłowami (np. `"C:\..."`), ponieważ CLI przekaże je dosłownie do procesu Node.js, powodując błąd modułu. Zamiast tego użyj ukośników `/` lub podwójnych `\\`, np.:
> ```text
> /statusline node C:/Users/TwojUzytkownik/Documents/Code/skrypty/antigravity/statusline.js --layout=stacked
> ```

#### Sposób 2: Plik konfiguracyjny `settings.json`
Dodaj lub zmodyfikuj sekcję `statusLine` w pliku `~/.gemini/antigravity-cli/settings.json`:

```json
{
  "statusLine": {
    "type": "command",
    "command": "node C:\\Users\\TwojUzytkownik\\Documents\\Code\\skrypty\\antigravity\\statusline.js --layout=stacked",
    "enabled": true,
    "stack_with_default": false
  }
}
```

> [!TIP]
> `agy` obsługuje także natywny pasek postępu **OSC 9;4** (`AGY_CLI_OSC94=on/off`) oraz opcjonalny tytuł karty terminala (`terminalTitle` w `/config`).

Możesz także zdefiniować układ domyślny za pomocą zmiennej środowiskowej:
- `STATUSLINE_LAYOUT=stacked` (lub `inline`)
- `STATUSLINE_STYLE=claude`

---

### Opcje wiersza poleceń i tryby pracy

| Opcja | Opis |
|---|---|
| `--layout=stacked` | Układ wielowierszowy (5 poziomów metryk w stylu Claude Code). |
| `--layout=inline` | Układ jednoliniowy, responsywnie dopasowujący się do szerokości okna (domyślny). |
| `--style=claude` | Synonim dla `--layout=stacked`. |
| `--demo` | Uruchamia demonstrację układu wielowierszowego Claude, metryk Antigravity oraz trybu adaptacyjnego. |
| `--test` | Wykonuje natychmiastowy test z przykładowym ładunkiem JSON. |
| `--style=<name>` | Wybór stylu separatorów: `default` (`│`), `minimal` (`•`), `powerline` (``). |
| `--ascii` | Wymusza użycie wyłącznie podstawowych znaków ASCII (brak symboli Unicode / Nerd Fonts). |
| `--no-color` | Wyłącza sekwencje kolorów ANSI (respektuje także zmienne `NO_COLOR=1` oraz `NODE_DISABLE_COLORS=1`). |
| `--help` | Wyświetla ekran pomocy ze szczegółowym opisem parametrów. |

### Przykłady uruchomienia

```bash
# Pełna demonstracja układu wielowierszowego (Claude style) i jednoliniowego
node statusline.js --demo

# Szybki test działania w układzie wielowierszowym
node statusline.js --test --layout=stacked

# Szybki test działania w układzie jednoliniowym
node statusline.js --test

# Test w trybie czystego ASCII
node statusline.js --test --ascii
```

---

## update-plugins.js

> **Cross-platform (Windows / macOS / Linux)** — wymaga środowiska Node.js (v18+).

Skrypt aktualizujący zainstalowane wtyczki współdzielone przez **Google Antigravity CLI (`agy`)** oraz **Antigravity IDE** (`~/.gemini/config/plugins/`). Ponieważ `agy plugin` nie posiada wbudowanej komendy `update`, skrypt dynamicznie pobiera listę zainstalowanych wtyczek (`agy plugin list --json`) i używa pola `repository` z pliku `plugin.json` każdej wtyczki:
- **Sprawdzanie wersji (`--check`)** — wyświetla porównanie `Marketplace: <ver> / Git: <ver>` (lub `Installed: <ver> / Git: <ver>`) względem najnowszego tagu release na GitHub (SemVer 2.0.0 z obsługą prerelease oraz prefiksów typu `chrome-devtools-mcp-v1.17.0`), a dla lokalnych wtyczek Git bez release sprawdza `git fetch` / `HEAD..@{u}`.
- **Aktualizacja wyłącznie z GitHub (bez marketplace)** — pobiera i instaluje nową wersję tylko wtedy, gdy wydanie na GitHub (lub upstream Git) jest nowsze niż zainstalowane; wspiera `GITHUB_TOKEN`/`GH_TOKEN` i ostrzega przy limitach API GitHub (403/429).
- **Lokalne wtyczki Git** — aktualizacja przez `git pull --ff-only` (z wykrywaniem zmian nawet bez podbicia wersji w `plugin.json`).
- **Wtyczki bez `.git` (w tym zainstalowane z marketplace)** — płytki klon tagu release (`git clone --depth 1 --branch <tag>`) do katalogu tymczasowego i instalacja przez `agy plugin install <dir>` (na Windows z fallbackiem `agy.cmd`).
- **Zachowanie stanu `enabled`/`disabled`** — po reinstalacji przywraca poprzedni stan wtyczki.

### Opcje

| Opcja | Opis |
|---|---|
| `--check`, `--dry-run` | Pokazuje zainstalowane wtyczki i porównuje `Marketplace`/`Installed` z wersją `Git` bez zmian na dysku. |
| `--plugin=<nazwy>` | Aktualizuje tylko wskazane wtyczki (rozdzielone przecinkami, można powtarzać). |
| `--validate` | Uruchamia `agy plugin validate` po aktualizacji każdej wtyczki. |
| `--json` | Zwraca wynik w formacie JSON (`isMarketplace`, `marketplaceVersion`, `gitVersion`, `repoSource`). |
| `--no-color` | Wyłącza kolory ANSI (respektuje `NO_COLOR`). |
| `--help`, `-h` | Wyświetla pomoc. |

### Przykłady uruchomienia

```bash
# Sprawdzenie zainstalowanych wtyczek i dostępnych wydań na GitHub
node update-plugins.js --check

# Aktualizacja wszystkich wtyczek
node update-plugins.js

# Aktualizacja wybranej wtyczki z walidacją
node update-plugins.js --plugin=chrome-devtools-plugin --validate
```
