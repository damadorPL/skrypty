function Update-PhpAndComposer {
    [CmdletBinding()]
    param(
        [string]$PhpBranch = "latest",
        [ValidateSet("stable", "2.2", "preview")]
        [string]$ComposerChannel = "stable",
        [ValidateSet("nts", "ts", "")]
        [string]$PhpThreadSafety = "",
        [string]$PhpInstallDir = "",
        [string]$ComposerInstallDir = "",
        [int]$PromptTimeoutSeconds = 5,
        [switch]$NonInteractive,
        [switch]$Embedded
    )

    if (-not $Embedded) {
        $oldOutputEncoding = [Console]::OutputEncoding
        [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
    }

    $commonScript = Join-Path $PSScriptRoot "common.ps1"
    if (Test-Path -LiteralPath $commonScript) {
        . $commonScript
    }

    $embeddedResults = [System.Collections.Generic.List[PSObject]]::new()

    try {

    function Read-HostWithTimeout {
        param(
            [Parameter(Mandatory)][string]$Prompt,
            [int]$TimeoutSeconds = 5
        )
        if ($TimeoutSeconds -le 0 -or [Console]::IsInputRedirected) {
            return (Read-Host $Prompt)
        }
        $deadline = [DateTime]::UtcNow.AddSeconds($TimeoutSeconds)
        $lastRemaining = -1
        while ([DateTime]::UtcNow -lt $deadline) {
            $remaining = [int][Math]::Ceiling(($deadline - [DateTime]::UtcNow).TotalSeconds)
            if ($remaining -ne $lastRemaining) {
                $lastRemaining = $remaining
                Write-Host -NoNewline "`r$Prompt (auto-proceed in ${remaining}s): "
            }
            if ([Console]::KeyAvailable) {
                $key = [Console]::ReadKey($true)
                if ($key.Key -eq [ConsoleKey]::Enter -or $key.Key -eq [ConsoleKey]::Spacebar) {
                    Write-Host ""
                    return ""
                }
                if ($key.KeyChar -and -not [char]::IsControl($key.KeyChar)) {
                    Write-Host -NoNewline $key.KeyChar
                    $rest = [Console]::ReadLine()
                    return ($key.KeyChar + $rest)
                }
            }
            Start-Sleep -Milliseconds 100
        }
        Write-Host "`r$Prompt (auto-proceeded after ${TimeoutSeconds}s)      "
        return ""
    }

    function Get-PhpLinkTarget {
        param([Parameter(Mandatory)][string]$Path)
        $item = Get-Item -Path $Path -Force -ErrorAction SilentlyContinue
        if (-not $item) { return $null }
        if (-not ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) { return $null }
        if ($item.Target) {
            return ($item.Target | Select-Object -First 1)
        }
        return $null
    }

    function Get-WinGetPhpPackageId {
        param([string]$TargetPath)
        if (-not $TargetPath) { return $null }
        if ($TargetPath -match '\\WinGet\\Packages\\(PHP\.PHP\.(?:NTS|TS)\.\d+\.\d+)_') {
            return $Matches[1]
        }
        return $null
    }

    function Test-DirectoryWritable {
        param([Parameter(Mandatory)][string]$Path)
        $probeDir = $Path
        while ($probeDir -and -not (Test-Path $probeDir)) {
            $probeDir = Split-Path $probeDir -Parent
        }
        if (-not $probeDir) { return $false }
        $probeFile = Join-Path $probeDir (".write-test-" + [guid]::NewGuid().ToString("N") + ".tmp")
        try {
            [IO.File]::WriteAllText($probeFile, "")
            Remove-Item $probeFile -Force -ErrorAction SilentlyContinue
            return $true
        } catch {
            return $false
        }
    }

    function Initialize-PhpIni {
        param(
            [Parameter(Mandatory)][string]$TargetDir,
            [string]$PreviousIniPath
        )
        $targetIni = Join-Path $TargetDir "php.ini"
        if ($PreviousIniPath -and (Test-Path $PreviousIniPath)) {
            Copy-Item -Path $PreviousIniPath -Destination $targetIni -Force
            return
        }
        if (Test-Path $targetIni) { return }

        $prodIni = Join-Path $TargetDir "php.ini-production"
        $devIni = Join-Path $TargetDir "php.ini-development"
        $sourceIni = if (Test-Path $prodIni) { $prodIni } elseif (Test-Path $devIni) { $devIni } else { $null }
        if (-not $sourceIni) { return }

        $content = Get-Content -Path $sourceIni -Raw -Encoding UTF8
        $content = $content -replace '(?m)^;\s*extension_dir\s*=\s*"ext"', 'extension_dir = "ext"'
        foreach ($ext in @("curl", "fileinfo", "mbstring", "openssl", "zip")) {
            $content = $content -replace "(?m)^;\s*extension=$ext\b", "extension=$ext"
        }
        [IO.File]::WriteAllText($targetIni, $content, [System.Text.UTF8Encoding]::new($false))
    }

    function Get-PhpArch {
        switch ($env:PROCESSOR_ARCHITECTURE) {
            "x86" { return "x86" }
            default { return "x64" }
        }
    }

    function Get-PhpCatalog {
        param(
            [ValidateSet("nts", "ts")]
            [string]$ThreadSafety = "nts",
            [string]$Arch = "x64"
        )
        $releases = Invoke-RestMethod -Uri "https://windows.php.net/downloads/releases/releases.json" `
            -Headers @{ "User-Agent" = "PowerShell" } -ErrorAction Stop

        $buildPattern = "^$ThreadSafety-.*-$Arch$"
        $branches = [System.Collections.Generic.List[PSObject]]::new()

        $branchKeys = $releases | Get-Member -MemberType NoteProperty |
            Select-Object -ExpandProperty Name |
            Where-Object { $_ -match '^\d+\.\d+$' } |
            Sort-Object { [version]$_ }

        foreach ($key in $branchKeys) {
            $branchObj = $releases.$key
            $buildKey = $branchObj | Get-Member -MemberType NoteProperty |
                Select-Object -ExpandProperty Name |
                Where-Object { $_ -match $buildPattern } |
                Select-Object -First 1

            if ($buildKey -and $branchObj.$buildKey.zip -and $branchObj.$buildKey.zip.path) {
                $zipInfo = $branchObj.$buildKey.zip
                $branches.Add([PSCustomObject]@{
                    Branch       = $key
                    Version      = $branchObj.version
                    ThreadSafety = $ThreadSafety
                    Arch         = $Arch
                    BuildKey     = $buildKey
                    Filename     = $zipInfo.path
                    Sha256       = $zipInfo.sha256
                    Url          = "https://windows.php.net/downloads/releases/$($zipInfo.path)"
                })
            }
        }

        if ($branches.Count -eq 0) {
            throw "Could not find any Windows $ThreadSafety $Arch PHP releases."
        }

        return $branches
    }

    function Select-PhpRelease {
        param(
            [Parameter(Mandatory)]$Catalog,
            [string]$RequestedBranch = "latest",
            [string]$CurrentVersion,
            [switch]$SkipPrompt
        )
        $latestEntry = $Catalog | Select-Object -Last 1

        if ($SkipPrompt) {
            if ($RequestedBranch -eq "latest") { return $latestEntry }
            $match = $Catalog | Where-Object { $_.Branch -eq $RequestedBranch -or $_.Version -eq $RequestedBranch } | Select-Object -First 1
            if (-not $match) {
                $available = ($Catalog | ForEach-Object { $_.Branch }) -join ', '
                throw "PHP branch '$RequestedBranch' was not found (available: $available)."
            }
            return $match
        }

        $currentBranch = if ($CurrentVersion -match '^(\d+\.\d+)\.') { $Matches[1] } else { $null }
        $defaultEntry = if ($currentBranch) {
            $found = $Catalog | Where-Object { $_.Branch -eq $currentBranch } | Select-Object -First 1
            if ($found) { $found } else { $latestEntry }
        } else {
            $latestEntry
        }

        Write-Host "`nAvailable PHP versions:" -ForegroundColor Cyan
        for ($i = 0; $i -lt $Catalog.Count; $i++) {
            $item = $Catalog[$i]
            $tags = @()
            if ($item.Branch -eq $currentBranch) { $tags += "installed: $CurrentVersion" }
            if ($item.Branch -eq $latestEntry.Branch) { $tags += "latest" }
            if ($item.Branch -eq $defaultEntry.Branch) { $tags += "default" }
            $tagStr = if ($tags.Count -gt 0) { " [" + ($tags -join ", ") + "]" } else { "" }
            Write-Host ("  [{0}] PHP {1} ({2}){3}" -f ($i + 1), $item.Branch, $item.Version, $tagStr) -ForegroundColor Gray
        }
        Write-Host "  [0] Skip PHP" -ForegroundColor DarkGray

        while ($true) {
            $choice = (Read-HostWithTimeout -Prompt "Select PHP version to install/update [Enter = $($defaultEntry.Branch)]" -TimeoutSeconds $PromptTimeoutSeconds).Trim()
            if ([string]::IsNullOrEmpty($choice)) {
                return $defaultEntry
            }
            if ($choice -eq "0" -or $choice -match '^(s|skip)$') {
                return $null
            }
            if ($choice -match '^\d+$') {
                $idx = [int]$choice - 1
                if ($idx -ge 0 -and $idx -lt $Catalog.Count) {
                    return $Catalog[$idx]
                }
            }
            $byName = $Catalog | Where-Object { $_.Branch -eq $choice -or $_.Version -eq $choice } | Select-Object -First 1
            if ($byName) {
                return $byName
            }
            Write-Host "⚠️  Invalid selection '$choice'. Enter a number (0-$($Catalog.Count)) or branch (e.g. $($defaultEntry.Branch))." -ForegroundColor Yellow
        }
    }

    function Install-PhpRelease {
        param(
            [Parameter(Mandatory)]$Release,
            [string]$ExistingPhpDir,
            [string]$CustomInstallDir
        )

        $existingItem = $null
        $parentDir = $null
        $linkTarget = $null
        $wingetPkgId = $null
        if ($ExistingPhpDir) {
            $existingItem = Get-Item -Path $ExistingPhpDir -Force -ErrorAction SilentlyContinue
            $parentDir = Split-Path $ExistingPhpDir -Parent
            $linkTarget = Get-PhpLinkTarget -Path $ExistingPhpDir
            $wingetPkgId = Get-WinGetPhpPackageId -TargetPath $linkTarget
            if (-not $wingetPkgId) {
                $wingetPkgId = Get-WinGetPhpPackageId -TargetPath $ExistingPhpDir
            }
        }

            $escapedBranch = [regex]::Escape($Release.Branch)
            if (-not $CustomInstallDir -and $wingetPkgId -and $wingetPkgId -match "\.$escapedBranch$" -and (Get-Command winget -ErrorAction SilentlyContinue)) {
                Write-Host "Detected WinGet-managed PHP ($wingetPkgId). Updating via winget..." -ForegroundColor Gray
                $previousIni = if (Test-Path (Join-Path $ExistingPhpDir "php.ini")) {
                    Join-Path $env:TEMP ("php-ini-backup-" + [guid]::NewGuid().ToString("N") + ".ini")
                } else {
                    $null
                }
                if ($previousIni) {
                    Copy-Item -Path (Join-Path $ExistingPhpDir "php.ini") -Destination $previousIni -Force
                }
                winget upgrade --id $wingetPkgId --source winget --accept-package-agreements --accept-source-agreements
                $wingetExit = $LASTEXITCODE
                if ($wingetExit -ne 0 -and $wingetExit -ne -1978335189) {
                    throw "winget upgrade for $wingetPkgId failed with exit code $wingetExit."
                }
                if ($previousIni -and (Test-Path $previousIni)) {
                    $targetIniDir = if ($linkTarget -and (Test-Path $linkTarget)) { $linkTarget } else { $ExistingPhpDir }
                    Initialize-PhpIni -TargetDir $targetIniDir -PreviousIniPath $previousIni
                    Remove-Item -Path $previousIni -Force -ErrorAction SilentlyContinue
                }
                Update-SessionPath
                return
            }

            $tempZip = Join-Path $env:TEMP $Release.Filename
        $tempExtract = Join-Path $env:TEMP ("php-extract-" + [guid]::NewGuid().ToString("N"))

        try {
            Invoke-VerifiedDownload -Uri $Release.Url -OutFile $tempZip -ExpectedSha256 $Release.Sha256

            New-Item -ItemType Directory -Path $tempExtract -Force | Out-Null
            Expand-Archive -Path $tempZip -DestinationPath $tempExtract -Force -ErrorAction Stop

            $previousIni = if ($ExistingPhpDir -and (Test-Path (Join-Path $ExistingPhpDir "php.ini"))) {
                Join-Path $ExistingPhpDir "php.ini"
            } else {
                $null
            }
            Initialize-PhpIni -TargetDir $tempExtract -PreviousIniPath $previousIni

            # Determine target directory & whether we manage a 'current' junction
            $useJunction = $false
            $junctionPath = $null
            $targetVersionDir = $null

            if ($CustomInstallDir) {
                $targetVersionDir = $CustomInstallDir
            } elseif ($ExistingPhpDir) {
                $existingItem = Get-Item -Path $ExistingPhpDir -ErrorAction SilentlyContinue
                $parentDir = Split-Path $ExistingPhpDir -Parent
                if ($existingItem -and ($existingItem.Attributes -band [IO.FileAttributes]::ReparsePoint) -and (Split-Path $ExistingPhpDir -Leaf) -ieq "current") {
                    $useJunction = $true
                    $junctionPath = $ExistingPhpDir
                    $targetVersionDir = Join-Path $parentDir "$($Release.Version)\$($Release.ThreadSafety)\$($Release.Arch)"
                } else {
                    $targetVersionDir = $ExistingPhpDir
                }
            } else {
                $baseDir = Join-Path $env:LOCALAPPDATA "Programs\PHP"
                $useJunction = $true
                $junctionPath = Join-Path $baseDir "current"
                $targetVersionDir = Join-Path $baseDir "$($Release.Version)\$($Release.ThreadSafety)\$($Release.Arch)"
            }

            $checkRoot = if ($useJunction) { Split-Path $junctionPath -Parent } else { $targetVersionDir }
            $needsElevation = -not (Test-DirectoryWritable -Path $checkRoot)

            if (-not $needsElevation) {
                if (Test-Path $targetVersionDir) {
                    Remove-Item -Path $targetVersionDir -Recurse -Force -ErrorAction Stop
                }
                $parentOfTarget = Split-Path $targetVersionDir -Parent
                if (-not (Test-Path $parentOfTarget)) {
                    New-Item -ItemType Directory -Path $parentOfTarget -Force | Out-Null
                }
                Copy-Item -Path $tempExtract -Destination $targetVersionDir -Recurse -Force -ErrorAction Stop

                if ($useJunction) {
                    if (Test-Path $junctionPath) {
                        cmd /c rmdir "`"$junctionPath`"" 2>$null | Out-Null
                        if (Test-Path $junctionPath) {
                            Remove-Item -Path $junctionPath -Recurse -Force -ErrorAction Stop
                        }
                    }
                    New-Item -ItemType Junction -Path $junctionPath -Target $targetVersionDir -Force | Out-Null
                }
            } else {
                $escapedExtract = $tempExtract -replace "'", "''"
                $escapedTarget = $targetVersionDir -replace "'", "''"
                $elevatedScript = @"
`$ErrorActionPreference = 'Stop'
if (Test-Path '$escapedTarget') { Remove-Item -Path '$escapedTarget' -Recurse -Force }
`$parent = Split-Path '$escapedTarget' -Parent
if (-not (Test-Path `$parent)) { New-Item -ItemType Directory -Path `$parent -Force | Out-Null }
Copy-Item -Path '$escapedExtract' -Destination '$escapedTarget' -Recurse -Force
"@
                if ($useJunction) {
                    $escapedJunction = $junctionPath -replace "'", "''"
                    $elevatedScript += @"

if (Test-Path '$escapedJunction') {
    cmd /c rmdir `"$escapedJunction`" 2>`$null | Out-Null
    if (Test-Path '$escapedJunction') { Remove-Item -Path '$escapedJunction' -Recurse -Force }
}
New-Item -ItemType Junction -Path '$escapedJunction' -Target '$escapedTarget' -Force | Out-Null
"@
                }

                $encodedCmd = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($elevatedScript))
                $proc = Start-Process -FilePath "powershell.exe" `
                    -ArgumentList "-NoProfile -ExecutionPolicy Bypass -EncodedCommand $encodedCmd" `
                    -Verb RunAs -Wait -PassThru
                if ($proc.ExitCode -ne 0) {
                    throw "Elevated PHP installation failed with exit code $($proc.ExitCode)."
                }
            }

            $pathDir = if ($useJunction) { $junctionPath } else { $targetVersionDir }
            if (-not $ExistingPhpDir) {
                Add-UserPathEntry -Directory $pathDir
            } else {
                Update-SessionPath
            }
        } finally {
            $ProgressPreference = $oldProgressPref
            if (Test-Path $tempZip) { Remove-Item -Path $tempZip -Force -ErrorAction SilentlyContinue }
            if (Test-Path $tempExtract) { Remove-Item -Path $tempExtract -Recurse -Force -ErrorAction SilentlyContinue }
        }
    }

    function Get-ComposerCatalog {
        $versions = Invoke-RestMethod -Uri "https://getcomposer.org/versions" -ErrorAction Stop
        $channels = [System.Collections.Generic.List[PSObject]]::new()

        foreach ($entry in @(
            @{ Channel = "stable";  Label = "stable" },
            @{ Channel = "2.2";     Label = "2.2 LTS" },
            @{ Channel = "preview"; Label = "preview" }
        )) {
            $rel = $versions.($entry.Channel) | Select-Object -First 1
            if ($rel -and $rel.version -and $rel.path) {
                $channels.Add([PSCustomObject]@{
                    Channel = $entry.Channel
                    Label   = $entry.Label
                    Version = $rel.version
                    Path    = $rel.path
                    Url     = "https://getcomposer.org$($rel.path)"
                })
            }
        }

        if ($channels.Count -eq 0) {
            throw "Could not find Composer releases from getcomposer.org."
        }
        return $channels
    }

    function Select-ComposerRelease {
        param(
            [Parameter(Mandatory)]$Catalog,
            [string]$RequestedChannel = "stable",
            [string]$CurrentVersion,
            [switch]$SkipPrompt
        )
        $defaultEntry = $Catalog | Where-Object { $_.Channel -eq "stable" } | Select-Object -First 1
        if (-not $defaultEntry) { $defaultEntry = $Catalog | Select-Object -First 1 }

        if ($SkipPrompt) {
            $match = $Catalog | Where-Object { $_.Channel -eq $RequestedChannel } | Select-Object -First 1
            if (-not $match) {
                throw "Composer channel '$RequestedChannel' was not found."
            }
            return $match
        }

        Write-Host "`nAvailable Composer versions:" -ForegroundColor Cyan
        for ($i = 0; $i -lt $Catalog.Count; $i++) {
            $item = $Catalog[$i]
            $tags = @()
            if ($CurrentVersion -and $item.Version -eq $CurrentVersion) { $tags += "installed" }
            if ($item.Channel -eq $defaultEntry.Channel) { $tags += "default" }
            $tagStr = if ($tags.Count -gt 0) { " [" + ($tags -join ", ") + "]" } else { "" }
            Write-Host ("  [{0}] Composer {1} ({2}){3}" -f ($i + 1), $item.Label, $item.Version, $tagStr) -ForegroundColor Gray
        }
        Write-Host "  [0] Skip Composer" -ForegroundColor DarkGray

        while ($true) {
            $choice = (Read-HostWithTimeout -Prompt "Select Composer version to install/update [Enter = $($defaultEntry.Channel)]" -TimeoutSeconds $PromptTimeoutSeconds).Trim()
            if ([string]::IsNullOrEmpty($choice)) {
                return $defaultEntry
            }
            if ($choice -eq "0" -or $choice -match '^(s|skip)$') {
                return $null
            }
            if ($choice -match '^\d+$') {
                $idx = [int]$choice - 1
                if ($idx -ge 0 -and $idx -lt $Catalog.Count) {
                    return $Catalog[$idx]
                }
            }
            $byName = $Catalog | Where-Object { $_.Channel -eq $choice -or $_.Version -eq $choice } | Select-Object -First 1
            if ($byName) {
                return $byName
            }
            Write-Host "⚠️  Invalid selection '$choice'. Enter a number (0-$($Catalog.Count)) or channel (stable, 2.2, preview)." -ForegroundColor Yellow
        }
    }

    function Install-ComposerRelease {
        param(
            [Parameter(Mandatory)]$Release,
            [string]$InstallDir
        )
        if (-not $InstallDir) {
            $InstallDir = Join-Path $env:LOCALAPPDATA "Programs\Composer"
        }

        if (-not (Test-Path $InstallDir)) {
            New-Item -ItemType Directory -Path $InstallDir -Force | Out-Null
        }

        $pharPath = Join-Path $InstallDir "composer.phar"
        $batPath = Join-Path $InstallDir "composer.bat"
        $tempPhar = Join-Path $env:TEMP ("composer-" + [guid]::NewGuid().ToString("N") + ".phar")

        try {
            $shaSumText = (Invoke-RestMethod -Uri "$($Release.Url).sha256sum" -ErrorAction Stop).Trim()
            if ($shaSumText -notmatch '^([a-fA-F0-9]{64})\b') {
                throw "Invalid SHA256 checksum format from $($Release.Url).sha256sum."
            }
            $expectedHash = $Matches[1].ToLowerInvariant()
            Invoke-VerifiedDownload -Uri $Release.Url -OutFile $tempPhar -ExpectedSha256 $expectedHash

            Move-Item -Path $tempPhar -Destination $pharPath -Force

            $batContent = "@echo OFF`r`n:: in case DelayedExpansion is on and a path contains !`r`nsetlocal DISABLEDELAYEDEXPANSION`r`nphp `"%~dp0composer.phar`" %*`r`n"
            [IO.File]::WriteAllText($batPath, $batContent, [System.Text.ASCIIEncoding]::new())

            Add-UserPathEntry -Directory $InstallDir
        } finally {
            if (Test-Path $tempPhar) { Remove-Item -Path $tempPhar -Force -ErrorAction SilentlyContinue }
        }
    }

    # ---------------------------------------------------------------------------
    # PHP (Install / Update)
    # ---------------------------------------------------------------------------
    Write-SectionHeader "PHP"
    $phpBefore = $null
    $phpAfter = $null
    $phpStatus = "Error"
    try {
        $phpCmd = Get-Command "php" -ErrorAction SilentlyContinue
        $existingPhpDir = if ($phpCmd) { Split-Path $phpCmd.Source -Parent } else { $null }
        $existingPhpTarget = if ($existingPhpDir) { Get-PhpLinkTarget -Path $existingPhpDir } else { $null }
        $existingWinGetId = Get-WinGetPhpPackageId -TargetPath $(if ($existingPhpTarget) { $existingPhpTarget } else { $existingPhpDir })
        $rawPhpVersion = if ($phpCmd) { (& $phpCmd.Source -v 2>$null | Out-String).Trim() } else { "" }
        $currentPhpVersion = if ($rawPhpVersion -match 'PHP\s+(\d+\.\d+\.\d+)') { $Matches[1] } else { $null }

        $detectedTs = if ($PhpThreadSafety) {
            $PhpThreadSafety
        } elseif ($rawPhpVersion -match '\bZTS\b|\bTS\b') {
            "ts"
        } else {
            "nts"
        }
        $phpArch = Get-PhpArch

        if ($currentPhpVersion) {
            Write-Host "Installed Version: $currentPhpVersion ($detectedTs, $phpArch)" -ForegroundColor Gray
            if ($existingPhpTarget) {
                Write-Host "Install Path:      $existingPhpDir -> $existingPhpTarget" -ForegroundColor Gray
            } elseif ($existingPhpDir) {
                Write-Host "Install Path:      $existingPhpDir" -ForegroundColor Gray
            }
            if ($existingWinGetId) {
                Write-Host "Source:            WinGet ($existingWinGetId)" -ForegroundColor Gray
            }
            Write-Host "🔍 Checking for PHP updates..." -ForegroundColor Gray
        } else {
            Write-Host "⚠️  'php' not found. Installing PHP..." -ForegroundColor Yellow
            Write-Host "   Docs: https://www.php.net/manual/en/install.windows.php" -ForegroundColor Gray
        }

        $phpCatalog = Get-PhpCatalog -ThreadSafety $detectedTs -Arch $phpArch
        if ($existingWinGetId -and $existingWinGetId -match '(\d+\.\d+)$') {
            $wgBranch = $Matches[1]
            $newestCatalogEntry = $phpCatalog | Select-Object -Last 1
            if ($newestCatalogEntry -and ([version]$newestCatalogEntry.Branch -gt [version]$wgBranch)) {
                Write-Host "ℹ️  Note: WinGet package $existingWinGetId only upgrades within branch $wgBranch (latest available: $($newestCatalogEntry.Branch))." -ForegroundColor DarkCyan
            }
        }
        $skipPhpPrompt = $NonInteractive -or $PSBoundParameters.ContainsKey('PhpBranch')
        $latestPhp = Select-PhpRelease -Catalog $phpCatalog -RequestedBranch $PhpBranch `
            -CurrentVersion $currentPhpVersion -SkipPrompt:$skipPhpPrompt

        if (-not $latestPhp) {
            Write-Host "⏭️  Skipped PHP." -ForegroundColor Gray
        } else {
            $needsPhpInstall = (-not $currentPhpVersion) -or ($currentPhpVersion -ne $latestPhp.Version)

            if ($needsPhpInstall) {
                if ($currentPhpVersion) {
                    Write-Host "Target Version:    $($latestPhp.Version)" -ForegroundColor Gray
                    Write-Host "⚠️  Installing/updating PHP ($currentPhpVersion -> $($latestPhp.Version))..." -ForegroundColor Yellow
                }
                $activity = if ($currentPhpVersion) { "Updating PHP" } else { "Installing PHP" }
                Write-Progress -Activity $activity -Status "Downloading and installing PHP $($latestPhp.Version)..." -PercentComplete -1
                Install-PhpRelease -Release $latestPhp -ExistingPhpDir $existingPhpDir -CustomInstallDir $PhpInstallDir
                Write-Progress -Activity $activity -Completed

                $rawNewPhp = (php -v 2>$null | Out-String).Trim()
                $newPhpVersion = if ($rawNewPhp -match 'PHP\s+(\d+\.\d+\.\d+)') { $Matches[1] } else { $currentPhpVersion }
                $phpBefore = $currentPhpVersion
                $phpAfter = $newPhpVersion
                if (-not $currentPhpVersion -and $newPhpVersion) {
                    Write-Host "✅ PHP $newPhpVersion installed successfully." -ForegroundColor Green
                    $phpStatus = "Installed"
                } elseif ($newPhpVersion -ne $currentPhpVersion) {
                    Write-Host "✅ PHP updated successfully ($currentPhpVersion -> $newPhpVersion)." -ForegroundColor Green
                    $phpStatus = "Updated"
                } else {
                    Write-Host "✅ PHP is already up to date ($newPhpVersion)." -ForegroundColor Green
                    $phpStatus = "Up to date"
                }
            } else {
                Write-Host "✅ PHP is already at $($latestPhp.Version)." -ForegroundColor Green
                $phpBefore = $currentPhpVersion
                $phpAfter = $currentPhpVersion
                $phpStatus = "Up to date"
            }
        } else {
            $phpBefore = $currentPhpVersion
            $phpAfter = $currentPhpVersion
            $phpStatus = "Skipped"
        }
    } catch {
        Write-Progress -Activity "Updating PHP" -Completed
        Write-Progress -Activity "Installing PHP" -Completed
        Write-Host "❌ Could not check/update PHP: $($_.Exception.Message)" -ForegroundColor Red
        $phpBefore = $currentPhpVersion
        $phpAfter = $currentPhpVersion
        $phpStatus = "Error"
    }
    $embeddedResults.Add([PSCustomObject]@{ Tool = "php"; Before = $phpBefore; After = $phpAfter; Status = $phpStatus })

    # ---------------------------------------------------------------------------
    # Composer (Install / Update)
    # ---------------------------------------------------------------------------
    Write-SectionHeader "Composer"
    $compBefore = $null
    $compAfter = $null
    $compStatus = "Error"
    try {
        if (-not (Get-Command "php" -ErrorAction SilentlyContinue)) {
            throw "PHP is required to install or run Composer, but 'php' was not found in PATH."
        }

        $composerCmd = Get-Command "composer" -ErrorAction SilentlyContinue
        $rawComposerVersion = if ($composerCmd) { (& $composerCmd.Source --version --no-ansi 2>$null | Out-String).Trim() } else { "" }
        $currentComposerVersion = if ($rawComposerVersion -match 'Composer\s+version\s+(\d+\.\d+\.\d+)') { $Matches[1] } else { $null }

        if ($currentComposerVersion) {
            $composerDir = Split-Path $composerCmd.Source -Parent
            $composerSource = if ($composerDir -match 'ComposerSetup') { "ComposerSetup" } else { "standalone" }
            Write-Host "Installed Version: $currentComposerVersion" -ForegroundColor Gray
            Write-Host "Install Path:      $($composerCmd.Source) ($composerSource)" -ForegroundColor Gray
            Write-Host "🔍 Checking for Composer updates..." -ForegroundColor Gray
        } else {
            Write-Host "⚠️  'composer' not found. Installing Composer..." -ForegroundColor Yellow
            Write-Host "   Docs: https://getcomposer.org/download/" -ForegroundColor Gray
        }

        $composerCatalog = Get-ComposerCatalog
        $skipComposerPrompt = $NonInteractive -or $PSBoundParameters.ContainsKey('ComposerChannel')
        $latestComposer = Select-ComposerRelease -Catalog $composerCatalog -RequestedChannel $ComposerChannel `
            -CurrentVersion $currentComposerVersion -SkipPrompt:$skipComposerPrompt

        if (-not $latestComposer) {
            Write-Host "⏭️  Skipped Composer." -ForegroundColor Gray
            $compBefore = $currentComposerVersion
            $compAfter = $currentComposerVersion
            $compStatus = "Skipped"
        } elseif (-not $currentComposerVersion) {
            Write-Progress -Activity "Installing Composer" -Status "Downloading Composer $($latestComposer.Version)..." -PercentComplete -1
            Install-ComposerRelease -Release $latestComposer -InstallDir $ComposerInstallDir
            Write-Progress -Activity "Installing Composer" -Completed

            $rawNewComposer = (composer --version --no-ansi 2>$null | Out-String).Trim()
            $newComposerVersion = if ($rawNewComposer -match 'Composer\s+version\s+(\d+\.\d+\.\d+)') { $Matches[1] } else { $latestComposer.Version }
            Write-Host "✅ Composer $newComposerVersion installed successfully." -ForegroundColor Green
            $compBefore = $null
            $compAfter = $newComposerVersion
            $compStatus = "Installed"
        } elseif ($currentComposerVersion -ne $latestComposer.Version) {
            $channelFlag = "--$($latestComposer.Channel)"
            Write-Host "Target Version:    $($latestComposer.Version) ($($latestComposer.Label))" -ForegroundColor Gray
            Write-Host "⚠️  Updating Composer ($currentComposerVersion -> $($latestComposer.Version))..." -ForegroundColor Yellow
            Write-Progress -Activity "Updating Composer" -Status "Running composer self-update $channelFlag..." -PercentComplete -1
            $updateOutput = (& $composerCmd.Source self-update $channelFlag --no-interaction --no-ansi 2>&1) | Out-String
            Write-Progress -Activity "Updating Composer" -Completed

            if ($LASTEXITCODE -ne 0) {
                $composerDir = Split-Path $composerCmd.Source -Parent
                if (-not (Test-DirectoryWritable -Path $composerDir)) {
                    $escapedComposer = $composerCmd.Source -replace "'", "''"
                    $phpDir = Split-Path (Get-Command "php" -ErrorAction Stop).Source -Parent
                    $escapedPhpDir = $phpDir -replace "'", "''"
                    Invoke-ElevatedProcess -FilePath "powershell.exe" `
                        -ArgumentList "-NoProfile -ExecutionPolicy Bypass -Command `"`$env:Path = '$escapedPhpDir;' + `$env:Path; & '$escapedComposer' self-update $channelFlag --no-interaction --no-ansi`""
                } else {
                    throw "composer self-update failed: $($updateOutput.Trim())"
                }
            }

            $rawNewComposer = (& $composerCmd.Source --version --no-ansi 2>$null | Out-String).Trim()
            $newComposerVersion = if ($rawNewComposer -match 'Composer\s+version\s+(\d+\.\d+\.\d+)') { $Matches[1] } else { $currentComposerVersion }
            $compBefore = $currentComposerVersion
            $compAfter = $newComposerVersion
            if ($currentComposerVersion -ne $newComposerVersion) {
                Write-Host "✅ Composer updated successfully ($currentComposerVersion -> $newComposerVersion)." -ForegroundColor Green
                $compStatus = "Updated"
            } else {
                Write-Host "❌ Composer update failed (remained $currentComposerVersion)." -ForegroundColor Red
                $compStatus = "Failed"
            }
        } else {
            Write-Host "✅ Composer is already at $($latestComposer.Version)." -ForegroundColor Green
            $compBefore = $currentComposerVersion
            $compAfter = $currentComposerVersion
            $compStatus = if ($currentComposerVersion) { "Up to date" } else { "Skipped" }
        }
    } catch {
        Write-Progress -Activity "Updating Composer" -Completed
        Write-Progress -Activity "Installing Composer" -Completed
        Write-Host "❌ Could not check/update Composer: $($_.Exception.Message)" -ForegroundColor Red
        $compBefore = $currentComposerVersion
        $compAfter = $currentComposerVersion
        $compStatus = "Error"
    }
    $embeddedResults.Add([PSCustomObject]@{ Tool = "composer"; Before = $compBefore; After = $compAfter; Status = $compStatus })

    if ($Embedded) {
        return $embeddedResults
    } else {
        Write-Host "`n✅ All PHP & Composer checks complete." -ForegroundColor Green
    }
    } finally {
        if (-not $Embedded -and $oldOutputEncoding) {
            [Console]::OutputEncoding = $oldOutputEncoding
        }
    }
}

# Run automatically when executed directly, but only load function when dot-sourced
if ($MyInvocation.InvocationName -ne '.') {
    Update-PhpAndComposer
}
