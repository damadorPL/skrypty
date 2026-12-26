# SKRYPTY

Zbiór pomocniczych skryptów (Python, PowerShell, Bash, JavaScript / Node.js) oraz skilli agentowych. Szczegółowa dokumentacja i instrukcje użycia znajdują się w plikach `README.md` wewnątrz poszczególnych katalogów.

## Katalogi

| Katalog | Platforma | Zawartość | Dokumentacja |
|---|---|---|---|
| `antigravity/` | Cross-platform | Pasek stanu (`statusline.js`) oraz aktualizator wtyczek (`update-plugins.js`) dla Antigravity CLI (`agy`), Antigravity IDE i Claude Code | [antigravity/README.md](antigravity/README.md) |
| `cleanup/` | Windows | Wrapper CLI (`cleanup-apps-and-caches.mjs`) wywołujący zunifikowany silnik z `skills/cleanup-obsolete-apps/` z włączonym skanowaniem cache | [cleanup/README.md](cleanup/README.md) |
| `cloudflare/` | Cross-platform | Szablon v1.2.0 (`cloudflare-wordpress-template.json`), osobne profile Cache Rules (`cloudflare-wp-cache-rules.json`) i Security/TLS (`cloudflare-wp-security-optimizations.json`) oraz skrypt wdrażający `apply-wp-settings.js` | [cloudflare/README.md](cloudflare/README.md) |
| `linux/` | Linux (Debian/Ubuntu) | Alias aktualizacji APT (`.bash_aliases`) oraz usuwanie starych jąder (`remove_old_kernels.sh`) | [linux/README.md](linux/README.md) |
| `powershell/` | Windows | Kompletne środowisko PowerShell 7 + Oh My Posh (`setup.ps1`, profil, motyw `damador_shell.omp.json`, `powershell.config.json`) oraz skrypty aktualizacji (`common.ps1`, `update.ps1`, `php-composer.ps1`) | [powershell/README.md](powershell/README.md) |
| `python/` | Windows | Wykrywanie instalacji Pythona, czyszczenie środowisk (`clean_pip_env.py`) i aktualizacja `pip` (`update_pip.py`) | [python/README.md](python/README.md) |
| `skills/` | Windows | Skille agentowe (`cleanup-obsolete-apps/` — audyt i bezpieczne usuwanie starych wersji aplikacji) | [skills/README.md](skills/README.md) |
