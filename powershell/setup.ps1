<#
.SYNOPSIS
    Odtwarza środowisko PowerShell 7 + Oh My Posh (motyw damador_shell) na nowym komputerze z Windows.

.DESCRIPTION
    Skrypt instaluje wymagane zależności (Oh My Posh, czcionki Nerd Fonts, moduły PowerShell),
    kopiuje konfigurację profilu, motyw Oh My Posh oraz skrypty aktualizacyjne (update.ps1, php-composer.ps1)
    do katalogu profilu użytkownika i czyści cache inicjalizacji.

.EXAMPLE
    .\setup.ps1

.EXAMPLE
    .\setup.ps1 -SkipFonts -SkipWinget
#>
[CmdletBinding()]
param(
    [switch]$SkipWinget,
    [switch]$SkipFonts,
    [switch]$SkipModules
)

$ErrorActionPreference = 'Stop'
$repoDir = $PSScriptRoot

Write-Host '=== Setup PowerShell + Oh My Posh ===' -ForegroundColor Cyan

# 1. Oh My Posh & PowerShell 7 (winget)
if (-not $SkipWinget) {
    $wingetInstalled = $false
    if (-not (Get-Command oh-my-posh -ErrorAction SilentlyContinue)) {
        Write-Host 'Instalowanie Oh My Posh przez winget...' -ForegroundColor Yellow
        winget install --id JanDeDobbeleer.OhMyPosh --source winget --accept-package-agreements --accept-source-agreements
        if ($LASTEXITCODE -ne 0) { throw "winget install OhMyPosh failed (exit $LASTEXITCODE)." }
        $wingetInstalled = $true
    } else {
        Write-Host "Oh My Posh juz zainstalowany: $(oh-my-posh version)" -ForegroundColor Green
    }

    if (-not (Get-Command pwsh -ErrorAction SilentlyContinue)) {
        Write-Host 'Instalowanie PowerShell 7 przez winget...' -ForegroundColor Yellow
        winget install --id Microsoft.PowerShell --source winget --accept-package-agreements --accept-source-agreements
        if ($LASTEXITCODE -ne 0) { throw "winget install Microsoft.PowerShell failed (exit $LASTEXITCODE)." }
        $wingetInstalled = $true
    } else {
        $pwshVer = pwsh -NoProfile -Command '$PSVersionTable.PSVersion.ToString()'
        Write-Host "PowerShell 7 juz zainstalowany: $pwshVer" -ForegroundColor Green
    }

    if ($wingetInstalled) {
        $machinePath = [Environment]::GetEnvironmentVariable('Path', 'Machine')
        $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
        $env:Path = (@($machinePath, $userPath) | Where-Object { $_ }) -join ';'
    }
}

# 2. Czcionki Nerd Fonts
if (-not $SkipFonts -and (Get-Command oh-my-posh -ErrorAction SilentlyContinue)) {
    foreach ($font in @('FiraCode', 'FiraMono')) {
        Write-Host "Instalacja / aktualizacja czcionki Nerd Font: $font..." -ForegroundColor Yellow
        oh-my-posh font install $font
        if ($LASTEXITCODE -ne 0) { Write-Warning "oh-my-posh font install $font zakonczone kodem $LASTEXITCODE." }
    }
}

# 3. Moduly PowerShell (w PowerShell 7)
if (-not $SkipModules) {
    $modules = @(
        'CompletionPredictor',
        'Microsoft.WinGet.CommandNotFound'
    )
    if (-not (Get-Command pwsh -ErrorAction SilentlyContinue)) {
        throw "PowerShell 7 (pwsh) nie jest dostepny w PATH. Uruchom ponownie terminal i ponow setup.ps1."
    }
    foreach ($mod in $modules) {
        Write-Host "Sprawdzanie modulu: $mod..." -ForegroundColor Yellow
        pwsh -NoProfile -Command "
            if (-not (Get-Module -ListAvailable -Name '$mod')) {
                Install-Module -Name '$mod' -Scope CurrentUser -Force -AllowClobber -ErrorAction Stop
                Write-Host 'Zainstalowano: $mod' -ForegroundColor Green
            } else {
                Write-Host 'Juz obecny: $mod' -ForegroundColor Green
            }
        "
        if ($LASTEXITCODE -ne 0) { throw "Instalacja modulu $mod nie powiodla sie (exit $LASTEXITCODE)." }
    }
}

# 4. Kopiowanie plikow motywu i profilu
$themesDir = Join-Path $env:LOCALAPPDATA 'Programs\oh-my-posh\themes'
New-Item -ItemType Directory -Path $themesDir -Force | Out-Null

$profileDir = Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'PowerShell'
New-Item -ItemType Directory -Path $profileDir -Force | Out-Null

$copies = @(
    @{ Src = 'damador_shell.omp.json';           Dst = Join-Path $themesDir 'damador_shell.omp.json' },
    @{ Src = 'Microsoft.PowerShell_profile.ps1'; Dst = Join-Path $profileDir 'Microsoft.PowerShell_profile.ps1' },
    @{ Src = 'powershell.config.json';           Dst = Join-Path $profileDir 'powershell.config.json' },
    @{ Src = 'update.ps1';                       Dst = Join-Path $profileDir 'update.ps1' },
    @{ Src = 'php-composer.ps1';                 Dst = Join-Path $profileDir 'php-composer.ps1' },
    @{ Src = 'common.ps1';                       Dst = Join-Path $profileDir 'common.ps1' },
    @{ Src = '..\antigravity\update-plugins.js'; Dst = Join-Path $profileDir 'update-plugins.js' }
)

foreach ($item in $copies) {
    $srcPath = [IO.Path]::GetFullPath((Join-Path $repoDir $item.Src))
    $dstPath = [IO.Path]::GetFullPath($item.Dst)
    if (Test-Path -LiteralPath $srcPath) {
        if ($srcPath -ieq $dstPath) { continue }
        if ((Test-Path -LiteralPath $dstPath) -and -not (Test-Path -LiteralPath "$dstPath.bak")) {
            Copy-Item -LiteralPath $dstPath -Destination "$dstPath.bak" -Force
        }
        Copy-Item -LiteralPath $srcPath -Destination $dstPath -Force
        Write-Host "Skopiowano: $($item.Src) -> $dstPath" -ForegroundColor Green
    } else {
        Write-Warning "Brak pliku zrodlowego: $srcPath"
    }
}

# 5. Wyczysc cache inicjalizacji Oh My Posh
$ompCacheFile = Join-Path $env:TEMP 'oh-my-posh-cache.ps1'
if (Test-Path $ompCacheFile) {
    Remove-Item $ompCacheFile -Force
    Write-Host "Usunieto cache inicjalizacji: $ompCacheFile" -ForegroundColor Green
}

Write-Host ''
Write-Host 'Gotowe! Ustaw czcionke "FiraCode Nerd Font" w Windows Terminal / VS Code i uruchom ponownie pwsh.' -ForegroundColor Cyan
