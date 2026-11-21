# SKRYPTY

Zbiór pomocniczych skryptów Python \ PowerShell \ Bash \ JavaScript (Node.js).

---

## python/clean_pip_env.py

> **Windows only** — wymaga `python.exe` i opcjonalnie Python Launcher (`py`).

Wykrwywa wszystkie instalacje Pythona w systemie i dla każdej z nich:
- ostrzega o braku uprawnień Administratora na Windows
- aktualizuje `pip` do najnowszej wersji
- odinstalowuje wszystkie pakiety poza `pip`, `setuptools` i `wheel` masowo w jednej komendzie (znaczące przyspieszenie)

**Wykrywanie instalacji (kolejno):**
1. `py --list-paths` (Python Launcher for Windows)
2. Typowe katalogi instalacyjne (glob po wzorcach):
   - `C:\Python*`, `C:\Program Files\Python*`, `C:\Program Files (x86)\Python*`
   - `%LOCALAPPDATA%\Programs\Python\Python*`, `%APPDATA%\Python\Python*`
   - `C:\Anaconda*`, `C:\ProgramData\Anaconda*`, `C:\Miniconda*`
   - `%USERPROFILE%\Anaconda*`, `%USERPROFILE%\Miniconda*`
   - `%USERPROFILE%\AppData\Local\conda\conda\envs`
3. Wpisy w zmiennej PATH

**Filtrowanie:**
- Pomija stuby Windows Store (`WindowsApps`)
- Pomija instalacje bez działającego `pip`
- Deduplikuje wyniki (ta sama ścieżka z różnych źródeł liczy się raz)

**Użycie:**
```
python python/clean_pip_env.py           # normalne działanie
python python/clean_pip_env.py --dry-run # podgląd bez wprowadzania zmian
```

---

## python/update_pip.py

> **Windows only** — wymaga `python.exe` i opcjonalnie Python Launcher (`py`).

Wykrywa wszystkie instalacje Pythona w systemie (w tym środowiska zarządzane przez `uv` oraz środowiska z oznaczeniem PEP 668), ostrzega o braku uprawnień Administratora i aktualizuje `pip` do najnowszej wersji w każdej z nich.

**Wykrywanie instalacji (kolejno):**
1. `py --list-paths` (Python Launcher for Windows)
2. Typowe katalogi instalacyjne (glob po wzorcach):
   - `C:\Python*`, `C:\Program Files\Python*`, `C:\Program Files (x86)\Python*`
   - `%LOCALAPPDATA%\Programs\Python\Python*`, `%APPDATA%\Python\Python*`
   - `C:\Anaconda*`, `C:\ProgramData\Anaconda*`, `C:\Miniconda*`
   - `%USERPROFILE%\Anaconda*`, `%USERPROFILE%\Miniconda*`
   - `%USERPROFILE%\AppData\Local\conda\conda\envs`
3. Wpisy w zmiennej PATH

**Filtrowanie:**
- Pomija stuby Windows Store (`WindowsApps`)
- Pomija instalacje bez działającego `pip`
- Deduplikuje wyniki (ta sama ścieżka z różnych źródeł liczy się raz)

**Użycie:**
```
python python/update_pip.py           # normalne działanie
python python/update_pip.py --dry-run # podgląd bez wprowadzania zmian
```

---

## powershell/update.ps1

> **Windows only** — wymaga PowerShell z dostępem do internetu.

Definiuje funkcję `Get-UpdateTools`, która sprawdza i aktualizuje narzędzia deweloperskie:

- **Automatyczna instalacja brakujących narzędzi** — przed rozpoczęciem aktualizacji sprawdza obecność narzędzi (`uv`, `pnpm`, `bun`, `claude`, `agy`) i automatycznie instaluje brakujące z oficjalnych źródeł.
- **Weryfikacja wersji i wskaźniki postępu** — przed aktualizacją każdego narzędzia sprawdza dostępność nowej wersji (gdzie to możliwe za pomocą szybkich zapytań offline/rejestru) i wyświetla wskaźnik postępu (`Write-Progress`) oraz informację o znalezionej aktualizacji przed wykonaniem instalacji.
- **uv** — sprawdza instalację w `%USERPROFILE%\.local\bin\uv.exe`, porównuje wersję lokalną z najnowszą, pokazuje postęp i aktualizuje przez `uv self update` lub pobiera wersję standalone.
- **pnpm** — porównuje wersję lokalną z rejestrem npm, prezentuje pasek postępu i aktualizuje za pomocą natywnego `pnpm self-update` (z automatycznym fallbackiem do oficjalnego instalatora `install.ps1`, jeśli wersja nie uległa zmianie).
- **Bun** — porównuje lokalną wersję z rejestrem npm, pobiera i aktualizuje za pomocą `bun upgrade` prezentując wskaźnik postępu.
- **Claude Code** — sprawdza najnowszą wersję w rejestrze npm, aktualizuje za pomocą `claude update` z prezentacją paska postępu.
- **Antigravity CLI (agy)** — sprawdza aktualizacje za pomocą `agy update` i aktualizuje z wizualizacją postępu.
- **npm global packages** — sprawdza zainstalowane pakiety globalne npm, pobiera informacje o najnowszych wersjach i dacie publikacji z rejestru, aktualizuje przestarzałe paczki do `@latest` z paskiem postępu oraz prezentuje podsumowanie w czytelnej tabeli.
- **Deduplikacja zmiennej PATH** — po zakończeniu sprawdzania narzędzi automatycznie wykrywa i usuwa zduplikowane wpisy ze zmiennej środowiskowej PATH użytkownika.

**Użycie:**
```powershell
. .\powershell\update.ps1   # załaduj funkcję do sesji
Get-UpdateTools             # uruchom aktualizację
```

---

## cleanup/cleanup-apps-and-caches.js

> **Windows only** — wymaga środowiska Node.js.

Uniwersalny skrypt czyszczenia starych wersji aplikacji, pamięci podręcznej Node.js oraz menedżerów pakietów na systemie Windows, pozwalający na odzyskanie cennego miejsca na dysku.

**Zakres skanowania i czyszczenia:**
- **Aplikacje Squirrel i Electron** — przeszukuje katalogi `%LOCALAPPDATA%`, `%LOCALAPPDATA%\Programs` oraz `%APPDATA%`. Wykrywa wersjonowane katalogi wydań (np. `app-X.Y.Z`) oraz starsze kompilacje semver, zachowując najnowszą wersję i usuwając pozostałości po poprzednich aktualizacjach.
- **Narzędzia deweloperskie w profilu użytkownika** — skanuje wersjonowane wydania narzędzi (m.in. Archon Web Dist, CUA Driver, Copilot CLI, Claude Code, Vite Plus), usuwając nieużywane archiwalne wydania.
- **Pamięć podręczna Node.js / V8** — wykrywa i usuwa nieaktualne nagłówki C++ w `node-gyp\Cache` (niepowiązane z bieżącą wersją Node.js), tymczasowe cache kompilacji V8 (`node-compile-cache`, `<app>\compile-cache` w katalogu Temp) oraz przestarzały `v8-compile-cache`.
- **Menedżery pakietów npm i pnpm** — czyści pamięć podręczną npm (`_cacache`, `_npx`) oraz uruchamia `pnpm store prune` (jeśli narzędzie pnpm jest obecne w systemie) w celu zwolnienia nieużywanych pakietów ze wspólnego magazynu.

**Bezpieczeństwo i tryby pracy:**
- Dokładne porównywanie wersji semver gwarantuje, że aktywne/najnowsze wydanie aplikacji nigdy nie zostanie skasowane.
- Bezpieczne usuwanie plików z automatycznym zdejmowaniem atrybutów tylko do odczytu i pomijaniem zablokowanych (aktualnie uruchomionych) procesów.
- Tryb interaktywny z czytelnym podsumowaniem rozmiarów oraz żądaniem potwierdzenia przed operacją.

**Użycie:**
```powershell
node cleanup/cleanup-apps-and-caches.js             # skanowanie z pytaniem o potwierdzenie przed usunięciem
node cleanup/cleanup-apps-and-caches.js --dry-run   # bezpieczny podgląd bez wprowadzania zmian (-d)
node cleanup/cleanup-apps-and-caches.js --force     # automatyczne czyszczenie bez pytania (-f, -y)
```

---

## linux/.bash_aliases

> **Linux only** — plik z aliasami do dołączenia do `~/.bashrc` lub `~/.bash_aliases`.

Definiuje alias `update`, który kolejno uruchamia:
- `sudo apt update -y` — odświeża listę pakietów
- `sudo apt full-upgrade -y` — aktualizuje wszystkie pakiety
- `sudo apt autoremove -y` — usuwa niepotrzebne zależności
- `sudo apt clean -y` / `autoclean -y` — czyści lokalną pamięć podręczną pakietów

**Użycie:**
```bash
cat linux/.bash_aliases >> ~/.bash_aliases   # dołącz do istniejącego pliku
source ~/.bash_aliases                        # załaduj do bieżącej sesji
update                                        # uruchom aktualizację systemu
```

---

## linux/remove_old_kernels.sh

> **Linux (Debian/Ubuntu)** — wymaga `dpkg` i `apt`.

Wykrywa i usuwa stare jądra systemowe (obrazy, nagłówki, moduły), zachowując aktualnie używane i chroniąc metapakiety przed usunięciem.

**Działanie:**
1. Pobiera wersję aktywnego jądra przez `uname -r`
2. Listuje pakiety `linux-image`, `linux-headers`, `linux-modules` itp. dopasowując tylko wersjonowane paczki (ignoruje np. `linux-image-generic`)
3. Bez argumentu — tryb podglądu (wypisuje pakiety do usunięcia)
4. Z argumentem `exec` — usuwa stare jądra masowo w jednym wywołaniu `apt-get purge` (zapobiega wielokrotnemu odświeżaniu GRUB)

**Użycie:**
```bash
bash linux/remove_old_kernels.sh           # podgląd — lista pakietów do usunięcia
sudo bash linux/remove_old_kernels.sh exec # usuń stare jądra
```

---

## antigravity/statusline.js

> **Cross-platform (Windows / macOS / Linux)** — wymaga środowiska Node.js.

![Statusline Preview](antigravity/img/statusline-preview.png)

Własny, responsywny i wysoce konfigurowalny pasek stanu (statusline) dla **Antigravity CLI (`agy`)** oraz **Claude Code**. Skrypt odbiera obiekt JSON ze stanem sesji przez standardowe wejście (`stdin`) i renderuje zoptymalizowany, kolorowy pasek w stopce interfejsu TUI w układzie wielowierszowym (stacked w stylu Claude Code) lub jednoliniowym (inline).

**Kluczowe możliwości:**
- **Szczegółowe metryki tokenów** — precyzyjny licznik `Tokens X (in: X, out: X, cache: X)`.
- **Cache Hit / Miss** — procent trafień w pamięć podręczną prompt cache oraz liczby tokenów z cache vs pominięć (np. `Cache: 99.9% hit (37k hit, 2 miss)` lub `⚡ 99.9% hit`).
- **Narzędzia i podagenci** — wskaźnik liczby wywołań narzędzi (`🛠️ 86 tools`) wraz z podziałem na poszczególne narzędzia i dedykowanymi ikonami oraz licznik aktywnych podagentów (`🤖 2 subagents`).
- **Dwa tryby układu** — wielowierszowy stacked (`--layout=stacked`, 5 poziomów metryk jak w Claude Code) oraz adaptacyjny jednoliniowy (`--layout=inline`).
- **Dynamiczna adaptacja do szerokości okna (`terminal_width`)** — zapobiega zawijaniu wierszy w terminalu.
- **Wizualny pasek Context Window** — graficzny pasek zużycia tokenów (`[████░░░░] 45.8%`) z kolorystyką adaptacyjną (zielony < 60%, żółty 60–85%, czerwony > 85%).
- **Wskaźnik stanu agenta** — kolorowe odznaki ze stanami: `● IDLE`, `⚡ WORKING`, `⚙ TOOL`, `🔍 REVIEW`, `🔑 AUTH`, `⏳ INIT`, `✖ ERROR`.
- **Model i poziom myślenia** — nazwa modelu (np. `Gemini 3.8 Flash`) oraz poziom zaangażowania myślenia (`[high]`).
- **Obsługa cyklu życia sesji i zerowanie metryk (`/new` / ładowanie)** — automatyczne wykrywanie nowej sesji oraz komendy `/new`. Czyszczenie pamięci podręcznej i resetowanie wskaźników (tokeny, narzędzia, podagenci, czas trwania) przy starcie nowej sesji.
- **Integracja VCS (Git)** — aktywna gałąź (` main`) oraz wskaźnik niezacommitowanych zmian (`*`).
- **Brak zewnętrznych zależności** — czysty Node.js (moduły standardowe), czas wykonania < 20 ms.
- **Tryby zgodności i style** — obsługa trybu ASCII (`--ascii`), stylu minimalistycznego (`--style=minimal`) i wyłączania kolorów ANSI (`--no-color`).

**Aktywacja w Antigravity CLI:**
1. Przez komendę ukośnika wewnątrz CLI:
   ```text
   /statusline node <pełna-ścieżka-do-skryptu>/statusline.js
   ```
   > **Wskazówka (Windows):** Nie otaczaj ścieżki cudzysłowami (np. `"C:\..."`), ponieważ CLI przekaże znaki cudzysłowu dosłownie do interpretera Node.js, co spowoduje błąd `Cannot find module ...\"...\"`. Zamiast tego podaj ścieżkę bez cudzysłowów zewnętrznych, używając ukośników `/` lub `\\` (np. `node C:/Users/<użytkownik>/.gemini/statusline.js`).

2. Lub w konfiguracji `~/.gemini/antigravity-cli/settings.json`:
   ```json
   {
     "statusLine": {
       "type": "command",
       "command": "node <pełna-ścieżka-do-skryptu>/statusline.js"
     }
   }
   ```
   lub na Windowsie:
   ```json
   {
     "statusLine": {
       "type": "command",
       "command": "node C:\\\\Users\\\\<użytkownik>\\\\.gemini\\\\statusline.js"
     }
   }
   ```

**Testowanie i podgląd:**
```powershell
node antigravity/statusline.js --demo    # interaktywna prezentacja wszystkich stanów agenta
node antigravity/statusline.js --test    # natychmiastowy test z przykładowym ładunkiem
node antigravity/statusline.js --help    # wyświetlenie pomocy i dostępnych opcji
```

---

## cloudflare/apply-wp-settings.js

> **Cross-platform (Windows / macOS / Linux)** — wymaga środowiska Node.js (v18+, zero zewnętrznych zależności npm).

Lekki skrypt automatyzujący wdrażanie rekomendowanych i bezpiecznych ustawień Cloudflare dla stron opartych na silniku WordPress za pośrednictwem oficjalnego Cloudflare REST API.

Skrypt współpracuje z uniwersalnym szablonem konfiguracyjnym [`cloudflare/cloudflare-wordpress-template.json`](cloudflare/cloudflare-wordpress-template.json), kompatybilnym zarówno z darmowymi, jak i płatnymi planami Cloudflare. Szczegółowy opis znajduje się w [`cloudflare/README.md`](cloudflare/README.md).

**Zakres konfiguracji w szablonie:**
- **Ustawienia strefy i wydajności (Zone & Performance Settings):**
  - Wymuszenie HTTPS (`always_use_https: on`) oraz automatyczne przepisywanie linków (`automatic_https_rewrites: on`)
  - Minimalna wersja TLS 1.2 oraz obsługa TLS 1.3 z 0-RTT (`tls_1_3: zrt`, `0rtt: on`)
  - Kompresja Brotli (`brotli: on`) oraz wsparcie Early Hints (`early_hints: on`)
  - Wyłączenie Rocket Loader (`rocket_loader: off`, zapobiega konfliktom z bibliotekami jQuery i wtyczkami WordPress)
  - Agresywne buforowanie standardowe (`cache_level: aggressive`), Browser Integrity Check (`browser_check: on`) oraz Browser Cache TTL respektujący nagłówki serwera źródłowego (`browser_cache_ttl: 0`)
  - Poziom ochrony `medium`, Challenge TTL 30 minut, obsługa IPv6, WebSockets, geolokalizacji IP i ukrywania adresów e-mail
- **Ochrona przed botami (Bot Protection):**
  - Aktywacja bezpłatnego trybu **Bot Fight Mode** (`fight_mode: true`, `enable_js: true`)
- **Nagłówki odpowiedzi (Managed Response Headers):**
  - Usuwanie nagłówka `X-Powered-By` ujawniającego wersję PHP i serwera WWW
- **Niestandardowe reguły pamięci podręcznej (Cache Rules):**
  - Omijanie pamięci podręcznej dla panelu administracyjnego i logowania (`/wp-admin/`, `wp-login.php`, ciasteczko `wordpress_logged_in`)
  - Buforowanie zasobów statycznych w `/wp-content/` (obrazy, arkusze stylów, skrypty, fonty) z czasem Edge TTL wynoszącym 7 dni oraz Browser TTL wynoszącym 1 miesiąc
- **Reguły zapory sieciowej WAF (Custom WAF Rules):**
  - Blokada `/xmlrpc.php` (ochrona przed atakami multicall brute-force i amplifikacją DDoS)
  - Blokada `/wp-cron.php` wywoływanego bezpośrednio przez publiczne żądania HTTP
  - Managed Challenge dla formularza logowania (`/wp-login.php`) oraz panelu `/wp-admin/` (z wyłączeniem `admin-ajax.php` i `admin-post.php`)
  - Blokada pobierania wrażliwych rozszerzeń i kopii zapasowych (`.sql`, `.bak`, `.log`, `.env`, `.old`, `.tar`), z wyjątkiem katalogu `/wp-content/uploads/`
  - Blokada bezpośredniego uruchamiania plików `.php` poza oficjalnymi punktami wejścia WordPressa oraz blokada klientów z pustym nagłówkiem User-Agent
- **Reguły ograniczania liczby żądań (Rate Limiting Rules):**
  - Rate limiting dla żądań `POST /wp-login.php` (maks. 5 żądań w ciągu 10 sekund per IP z 10-sekundową blokadą) skutecznie zapobiegający atakom credential stuffing i brute-force

**Obsługa tokena API Cloudflare:**
Skrypt automatycznie poszukuje tokena w:
1. Parametrze wiersza poleceń: `--token <TOKEN>`
2. Zmiennej środowiskowej: `CLOUDFLARE_API_TOKEN`
3. Lokalnym pliku konfiguracyjnym narzędzia `cf` CLI (`default.json`)

**Użycie:**
```powershell
# Podgląd operacji bez wprowadzania zmian (Dry Run)
node cloudflare/apply-wp-settings.js --zone example.com --dry-run

# Wdrożenie ustawień dla domeny
node cloudflare/apply-wp-settings.js --zone example.com

# Przekazanie tokena w parametrze
node cloudflare/apply-wp-settings.js --zone example.com --token your_cf_api_token_here

# Użycie niestandardowego pliku szablonu
node cloudflare/apply-wp-settings.js --zone example.com --template ./custom-template.json
```

---

## skills/cleanup-obsolete-apps

> **Windows only** — skill agentowy (`SKILL.md`) wraz ze skryptem pomocniczym w Node.js (wymaga Node.js i PowerShell).

Skill do bezpiecznego audytu i usuwania przestarzałych wersji aplikacji, pozostałości po aktualizacjach/instalatorach oraz osieroconych katalogów z folderu domowego użytkownika (`~`).

**Zawartość:**
- [`skills/cleanup-obsolete-apps/SKILL.md`](skills/cleanup-obsolete-apps/SKILL.md) — definicja i instrukcja workflow dla agenta (skanowanie dry-run, prezentacja wyników, wymagane potwierdzenie użytkownika, bezpieczne przeniesienie do Kosza i weryfikacja).
- [`skills/cleanup-obsolete-apps/scripts/scan-obsolete-apps.mjs`](skills/cleanup-obsolete-apps/scripts/scan-obsolete-apps.mjs) — skrypt skanujący i czyszczący (zero zewnętrznych zależności npm).

**Działanie i kategoryzacja:**
1. Pobiera listę zainstalowanych aplikacji z rejestru Windows (`HKCU`, `HKLM`, `WOW6432Node` — klucze `Uninstall`) oraz ścieżki aktualnie uruchomionych procesów.
2. Skanuje `~`, `~/AppData/Local`, `~/AppData/Local/Programs` oraz `~/AppData/Roaming` (pomijając symlinki/junctions oraz chronione katalogi systemowe i dane użytkownika).
3. Grupuje znaleziska według poziomu pewności:
   - **High (`obsolete-version`, `upgrade-leftover`)** — starsze podkatalogi `app-<wersja>` przy obecności nowszej wersji oraz pozostałości aktualizacji (`.old`, `.bak`, `staging`, `SquirrelTemp`, `temp_update`).
   - **Medium (`orphaned-program`)** — katalogi w `AppData/Local/Programs` bez dopasowanej zainstalowanej aplikacji ani aktywnego procesu.
   - **Low (`orphaned-data`)** — niedopasowane katalogi w `AppData/Local`, `AppData/Roaming` lub `~` (wymagają ostrożnej weryfikacji, mogą należeć do narzędzi CLI lub aplikacji portable).

**Bezpieczeństwo:**
- Domyślnie działa wyłącznie w trybie odczytu (dry-run).
- Usuwanie (`--remove --paths-file <plik.json>`) domyślnie przenosi zatwierdzone ścieżki do **Kosza Windows** (trwałe usunięcie tylko z flagą `--permanent`).
- Blokuje usuwanie chronionych katalogów, ścieżek spoza folderu domowego oraz folderów używanych przez uruchomione procesy.

**Użycie:**
```powershell
# Skanowanie w trybie podglądu (dry-run)
node skills/cleanup-obsolete-apps/scripts/scan-obsolete-apps.mjs

# Wynik skanowania w formacie JSON (opcjonalnie własny katalog domowy przez --home)
node skills/cleanup-obsolete-apps/scripts/scan-obsolete-apps.mjs --json

# Przeniesienie zatwierdzonych ścieżek z pliku JSON do Kosza Windows
node skills/cleanup-obsolete-apps/scripts/scan-obsolete-apps.mjs --remove --paths-file approved-paths.json

# Trwałe usunięcie zatwierdzonych ścieżek (z pominięciem Kosza)
node skills/cleanup-obsolete-apps/scripts/scan-obsolete-apps.mjs --remove --permanent --paths-file approved-paths.json
```
