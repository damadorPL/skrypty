# Cleanup Scripts

Katalog zawiera lekkie wywołanie (wrapper) zunifikowanego narzędzia konserwacyjnego dla systemu Windows. Jedyna implementacja (single source of truth) znajduje się w [`skills/cleanup-obsolete-apps/scripts/scan-obsolete-apps.mjs`](../skills/cleanup-obsolete-apps/scripts/scan-obsolete-apps.mjs).

---

## cleanup-apps-and-caches.mjs

> **Windows only** — wymaga środowiska Node.js (v18+) oraz PowerShell.

Zastępuje poprzednią wersję CommonJS (`cleanup-apps-and-caches.js`). Domyślnie uruchamia skanowanie w bezpiecznym trybie **dry-run** z włączoną flagą `--include-caches` i przekazuje wszystkie pozostałe argumenty do wspólnego silnika.

### Użycie

```powershell
# Bezpieczny audyt (dry-run): aplikacje, wersje narzędzi CLI oraz cache Node/V8/npm
node cleanup/cleanup-apps-and-caches.mjs

# Pełny audyt: + PATH, duplikaty CLI oraz tylko do odczytu skan Program Files / SDK
node cleanup/cleanup-apps-and-caches.mjs --all

# Wyjście JSON
node cleanup/cleanup-apps-and-caches.mjs --all --json

# Wygenerowanie skryptu PowerShell (Administrator) dla znalezisk systemowych
node cleanup/cleanup-apps-and-caches.mjs --audit-system --emit-admin-script "$env:USERPROFILE\Desktop\cleanup-admin.ps1"

# Przeniesienie zatwierdzonych ścieżek domowych do Kosza Windows (+ opcjonalnie pnpm store prune)
node cleanup/cleanup-apps-and-caches.mjs --remove --paths-file approved-paths.json --prune-pnpm
```

Szczegółowa dokumentacja bezpieczeństwa i flag znajduje się w [skills/README.md](../skills/README.md).
