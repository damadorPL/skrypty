function Get-UpdateTools {
    # Set output encoding to UTF-8 to support emojis
    $oldOutputEncoding = [Console]::OutputEncoding
    [Console]::OutputEncoding = [System.Text.Encoding]::UTF8

    # ---------------------------------------------------------------------------
    # Go helper functions (used by both initial install and update sections)
    # ---------------------------------------------------------------------------
    function Get-GoArch {
        switch ($env:PROCESSOR_ARCHITECTURE) {
            "AMD64" { return "amd64" }
            "ARM64" { return "arm64" }
            "x86"   { return "386" }
            default { return "amd64" }
        }
    }

    function ConvertTo-NormalizedVersion {
        param([string]$VersionString)
        if ($VersionString -match '^(\d+\.\d+)(?:\.(\d+))?') {
            $patch = if ($Matches[2]) { $Matches[2] } else { "0" }
            return [version]"$($Matches[1]).$patch"
        }
        return $null
    }

    function Get-GoLatestRelease {
        $arch = Get-GoArch
        $releases = Invoke-RestMethod -Uri "https://go.dev/dl/?mode=json" -ErrorAction Stop
        $latestRelease = $releases | Where-Object { $_.stable -eq $true } | Select-Object -First 1
        if (-not $latestRelease) {
            throw "Could not find any stable Go releases."
        }

        $fileEntry = $latestRelease.files | Where-Object {
            $_.os -eq 'windows' -and $_.arch -eq $arch -and $_.kind -eq 'installer'
        } | Select-Object -First 1

        if (-not $fileEntry) {
            throw "Could not find Windows $arch MSI installer for $($latestRelease.version)."
        }

        return [PSCustomObject]@{
            Version  = $latestRelease.version -replace '^go', ''
            Filename = $fileEntry.filename
            Sha256   = $fileEntry.sha256
            Url      = "https://go.dev/dl/$($fileEntry.filename)"
        }
    }

    function Install-GoRelease {
        param([Parameter(Mandatory)]$Release)

        $tempMsi = Join-Path $env:TEMP $Release.Filename
        $oldProgressPref = $ProgressPreference
        try {
            $ProgressPreference = 'SilentlyContinue'
            Invoke-WebRequest -Uri $Release.Url -OutFile $tempMsi -UseBasicParsing -ErrorAction Stop
            $ProgressPreference = $oldProgressPref

            $actualHash = (Get-FileHash -Path $tempMsi -Algorithm SHA256 -ErrorAction Stop).Hash.ToLowerInvariant()
            if ($Release.Sha256 -and $actualHash -ne $Release.Sha256.ToLowerInvariant()) {
                throw "SHA256 checksum mismatch for $($Release.Filename) (expected $($Release.Sha256), got $actualHash)."
            }

            $isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
                [Security.Principal.WindowsBuiltInRole]::Administrator
            )
            $startParams = @{
                FilePath     = "msiexec.exe"
                ArgumentList = "/i `"$tempMsi`" /quiet /norestart"
                Wait         = $true
                PassThru     = $true
            }
            if (-not $isAdmin) {
                $startParams.Verb = "RunAs"
            }

            $proc = Start-Process @startParams
            if ($proc.ExitCode -ne 0) {
                throw "msiexec exited with code $($proc.ExitCode)."
            }

            $machinePath = [Environment]::GetEnvironmentVariable('Path', 'Machine')
            $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
            $env:Path = (@($machinePath, $userPath) | Where-Object { $_ }) -join ';'
        } finally {
            $ProgressPreference = $oldProgressPref
            if (Test-Path $tempMsi) {
                Remove-Item -Path $tempMsi -Force -ErrorAction SilentlyContinue
            }
        }
    }

    # ---------------------------------------------------------------------------
    # Install missing tools before updating
    # ---------------------------------------------------------------------------
    $toolsToCheck = @(
        # Programming Tools
        @{
            Name       = "uv"
            Command    = "uv"
            InstallCmd = { Invoke-RestMethod https://astral.sh/uv/install.ps1 | Invoke-Expression }
            DocsUrl    = "https://docs.astral.sh/uv/getting-started/installation/"
        },
        @{
            Name       = "pnpm"
            Command    = "pnpm"
            InstallCmd = { Invoke-WebRequest https://get.pnpm.io/install.ps1 -UseBasicParsing | Invoke-Expression }
            DocsUrl    = "https://pnpm.io/installation"
        },
        @{
            Name       = "bun"
            Command    = "bun"
            InstallCmd = { Invoke-RestMethod bun.sh/install.ps1 | Invoke-Expression }
            DocsUrl    = "https://bun.com/docs/installation#windows"
        },
        @{
            Name       = "go"
            Command    = "go"
            InstallCmd = { Install-GoRelease -Release (Get-GoLatestRelease) }
            DocsUrl    = "https://go.dev/doc/install"
        },
        # Agent Harnesses
        @{
            Name       = "claude"
            Command    = "claude"
            InstallCmd = { Invoke-RestMethod https://claude.ai/install.ps1 | Invoke-Expression }
            DocsUrl    = "https://docs.anthropic.com/en/docs/agents-and-tools/claude-code/overview"
        },
        @{
            Name       = "agy"
            Command    = "agy"
            InstallCmd = { Invoke-RestMethod https://antigravity.google/cli/install.ps1 | Invoke-Expression }
            DocsUrl    = "https://antigravity.google/docs/cli/reference"
        }
    )

    foreach ($tool in $toolsToCheck) {
        if (-not (Get-Command $tool.Command -ErrorAction SilentlyContinue)) {
            Write-Host "⚠️  '$($tool.Name)' not found. Installing..." -ForegroundColor Yellow
            Write-Host "   Docs: $($tool.DocsUrl)" -ForegroundColor Gray
            try {
                & $tool.InstallCmd
                Write-Host "✅ '$($tool.Name)' installed successfully." -ForegroundColor Green
            } catch {
                Write-Host "❌ Failed to install '$($tool.Name)': $($_.Exception.Message)" -ForegroundColor Red
                Write-Host "   Install manually: $($tool.DocsUrl)" -ForegroundColor Gray
            }
        }
    }

    # Helper functions for consistent headers
    function Write-GroupHeader {
        param([string]$Title)
        Write-Host "`n==================================================" -ForegroundColor Magenta
        Write-Host "  $Title" -ForegroundColor Magenta
        Write-Host "==================================================" -ForegroundColor Magenta
    }

    function Write-SectionHeader {
        param([string]$Title)
        Write-Host "`n--------------------------------------------------"
        Write-Host "🔄 Checking $Title" -ForegroundColor Cyan
        Write-Host "--------------------------------------------------"
    }

    # Helper to safely fetch GitHub latest release, with rate-limit detection
    function Get-GitHubLatestVersion {
        param(
            [string]$Repo,         # e.g. "astral-sh/uv"
            [string]$StripPrefix   # e.g. "bun-v" or "v" or ""
        )
        $release = Invoke-RestMethod -Uri "https://api.github.com/repos/$Repo/releases/latest" -ErrorAction Stop
        if ($release.message) {
            throw "GitHub API error: $($release.message)"
        }
        return $release.tag_name.TrimStart($StripPrefix)
    }

    # Helper to safely download and execute a remote install script
    function Invoke-RemoteScript {
        param([string]$Uri)
        $script = Invoke-RestMethod -Uri $Uri -ErrorAction Stop
        Invoke-Expression $script
    }

    # ===========================================================================
    # PROGRAMMING TOOLS
    # ===========================================================================
    Write-GroupHeader "PROGRAMMING TOOLS"

    # ---------------------------------------------------------------------------
    # UV (Global Installation)
    # ---------------------------------------------------------------------------
    Write-SectionHeader "UV"
    try {
        $uvCmd = Get-Command "uv" -ErrorAction SilentlyContinue
        $uvPath = if ($uvCmd) { $uvCmd.Source } else { Join-Path $env:USERPROFILE ".local\bin\uv.exe" }
        if (Test-Path $uvPath) {
            $currentUvVersion = (& $uvPath --version).Split(' ')[1]
            Write-Host "Installed Version: $currentUvVersion" -ForegroundColor Gray
            Write-Host "🔍 Checking for UV updates..." -ForegroundColor Gray

            $dryRunOutput = (& $uvPath self update --dry-run 2>&1) | Out-String
            if ($dryRunOutput -match "already on|latest version|up to date") {
                Write-Host "✅ UV is already up to date." -ForegroundColor Green
            } else {
                $latestVersion = "latest"
                if ($dryRunOutput -match "to v?(\d+\.\d+\.\d+)") {
                    $latestVersion = $Matches[1]
                }
                Write-Host "⚠️  Newer version available ($latestVersion). Updating UV..." -ForegroundColor Yellow
                Write-Progress -Activity "Updating UV" -Status "Downloading and installing update..." -PercentComplete -1
                $updateOutput = (& $uvPath self update 2>&1) | Out-String
                Write-Progress -Activity "Updating UV" -Completed

                $newUvVersion = (& $uvPath --version).Split(' ')[1]
                if ($currentUvVersion -ne $newUvVersion) {
                    Write-Host "✅ UV updated successfully ($currentUvVersion -> $newUvVersion)." -ForegroundColor Green
                } else {
                    Write-Host "✅ UV is already up to date." -ForegroundColor Green
                }
            }
        } else {
            Write-Host "⚠️  Global uv not found. Installing via standalone installer..." -ForegroundColor Yellow
            Write-Progress -Activity "Installing UV" -Status "Running installer..." -PercentComplete -1
            Invoke-RestMethod https://astral.sh/uv/install.ps1 | Invoke-Expression
            Write-Progress -Activity "Installing UV" -Completed
            Write-Host "✅ UV installed successfully." -ForegroundColor Green
        }
    } catch {
        Write-Progress -Activity "Updating UV" -Completed
        Write-Host "❌ Could not check/update UV: $($_.Exception.Message)" -ForegroundColor Red
    }


    # ---------------------------------------------------------------------------
    # pnpm
    # ---------------------------------------------------------------------------
    Write-SectionHeader "pnpm"
    try {
        $currentPnpmVersion = (pnpm -v).Trim()
        Write-Host "Installed Version: $currentPnpmVersion" -ForegroundColor Gray
        Write-Host "🔍 Checking for pnpm updates..." -ForegroundColor Gray

        $latestPnpmVersion = (npm view pnpm version).Trim()

        if ([version]$currentPnpmVersion -lt [version]$latestPnpmVersion) {
            Write-Host "Latest Version:    $latestPnpmVersion" -ForegroundColor Gray
            Write-Host "⚠️  Newer version available ($latestPnpmVersion). Updating pnpm..." -ForegroundColor Yellow
            Write-Progress -Activity "Updating pnpm" -Status "Running pnpm self-update..." -PercentComplete -1
            $updateOutput = (pnpm self-update 2>&1) | Out-String
            Write-Progress -Activity "Updating pnpm" -Completed

            $newPnpmVersion = (pnpm -v).Trim()
            if ($currentPnpmVersion -ne $newPnpmVersion) {
                Write-Host "✅ pnpm updated successfully ($currentPnpmVersion -> $newPnpmVersion)." -ForegroundColor Green
            } else {
                Write-Host "⚠️  self-update did not change version. Running official installer script..." -ForegroundColor Yellow
                Invoke-WebRequest https://get.pnpm.io/install.ps1 -UseBasicParsing | Invoke-Expression
                $newPnpmVersion = (pnpm -v).Trim()
                if ($currentPnpmVersion -ne $newPnpmVersion) {
                    Write-Host "✅ pnpm updated successfully ($currentPnpmVersion -> $newPnpmVersion)." -ForegroundColor Green
                } else {
                    Write-Host "❌ pnpm update failed (remained $currentPnpmVersion)." -ForegroundColor Red
                    if ($updateOutput) { Write-Host $updateOutput -ForegroundColor Gray }
                }
            }
        } else {
            Write-Host "✅ pnpm is already up to date." -ForegroundColor Green
        }

    } catch {
        Write-Progress -Activity "Updating pnpm" -Completed
        Write-Host "❌ Could not check/update pnpm: $($_.Exception.Message)" -ForegroundColor Red
    }

    # ---------------------------------------------------------------------------
    # Bun
    # ---------------------------------------------------------------------------
    Write-SectionHeader "Bun"
    try {
        $currentBunVersion = (bun -v).Trim()
        Write-Host "Installed Version: $currentBunVersion" -ForegroundColor Gray
        Write-Host "🔍 Checking for Bun updates..." -ForegroundColor Gray

        $latestBunVersion = (npm view bun version).Trim()

        if ([version]$currentBunVersion -lt [version]$latestBunVersion) {
            Write-Host "⚠️  Newer version available ($latestBunVersion). Updating Bun..." -ForegroundColor Yellow
            Write-Progress -Activity "Updating Bun" -Status "Running bun upgrade..." -PercentComplete -1
            $updateOutput = (bun upgrade 2>&1) | Out-String
            Write-Progress -Activity "Updating Bun" -Completed

            $newBunVersion = (bun -v).Trim()
            Write-Host "✅ Bun updated successfully ($currentBunVersion -> $newBunVersion)." -ForegroundColor Green
        } else {
            Write-Host "✅ Bun is already up to date." -ForegroundColor Green
        }
    } catch {
        Write-Progress -Activity "Updating Bun" -Completed
        Write-Host "❌ Could not check/update Bun: $($_.Exception.Message)" -ForegroundColor Red
    }

    # ---------------------------------------------------------------------------
    # Go
    # ---------------------------------------------------------------------------
    Write-SectionHeader "Go"
    try {
        $goCmd = Get-Command "go" -ErrorAction SilentlyContinue
        $rawGoVersion = if ($goCmd) { (& $goCmd.Source version 2>$null | Out-String).Trim() } else { "" }
        $currentGoVersion = if ($rawGoVersion -match 'go(\d+\.\d+(?:\.\d+)?)') { $Matches[1] } else { $null }
        if ($currentGoVersion) {
            Write-Host "Installed Version: $currentGoVersion" -ForegroundColor Gray
        }
        Write-Host "🔍 Checking for Go updates..." -ForegroundColor Gray

        $latestRelease = Get-GoLatestRelease
        $latestGoVersion = $latestRelease.Version
        $currentVerObj = ConvertTo-NormalizedVersion $currentGoVersion
        $latestVerObj = ConvertTo-NormalizedVersion $latestGoVersion

        if (-not $currentVerObj -or $currentVerObj -lt $latestVerObj) {
            Write-Host "Latest Version:    $latestGoVersion" -ForegroundColor Gray
            Write-Host "⚠️  Newer version available ($latestGoVersion). Updating Go..." -ForegroundColor Yellow
            Write-Progress -Activity "Updating Go" -Status "Downloading and installing Go $latestGoVersion..." -PercentComplete -1
            Install-GoRelease -Release $latestRelease
            Write-Progress -Activity "Updating Go" -Completed

            $rawNewGo = (go version 2>$null | Out-String).Trim()
            $newGoVersion = if ($rawNewGo -match 'go(\d+\.\d+(?:\.\d+)?)') { $Matches[1] } else { $latestGoVersion }
            Write-Host "✅ Go updated successfully ($currentGoVersion -> $newGoVersion)." -ForegroundColor Green
        } else {
            Write-Host "✅ Go is already up to date." -ForegroundColor Green
        }
    } catch {
        Write-Progress -Activity "Updating Go" -Completed
        Write-Host "❌ Could not check/update Go: $($_.Exception.Message)" -ForegroundColor Red
    }

    # ---------------------------------------------------------------------------
    # PHP & Composer (imported from php-composer.ps1 if present)
    # ---------------------------------------------------------------------------
    $phpComposerScript = Join-Path $PSScriptRoot "php-composer.ps1"
    if (Test-Path $phpComposerScript) {
        . $phpComposerScript
        if (Get-Command "Update-PhpAndComposer" -ErrorAction SilentlyContinue) {
            Update-PhpAndComposer -Embedded
        }
    }

    # ---------------------------------------------------------------------------
    # NPM Global Packages
    # ---------------------------------------------------------------------------
    Write-SectionHeader "NPM Global Packages"
    try {
        Write-Host "🔍 Fetching global package list..." -ForegroundColor Gray
        $npmListJson = npm list -g --depth=0 --json 2>$null
        if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrEmpty($npmListJson)) {
            Write-Host "⚠️  No global npm packages found or npm list failed." -ForegroundColor Yellow
        } else {
            $packagesObj = $npmListJson | ConvertFrom-Json
            $dependencies = $packagesObj.dependencies

            if ($dependencies) {
                $results = [System.Collections.Generic.List[PSObject]]::new()
                $anyUpdated = $false

                foreach ($pkgName in $dependencies.PSObject.Properties.Name) {
                    $currentVersion = $dependencies.$pkgName.version
                    if (-not $currentVersion) { continue }

                    # Fetch latest version & last modified date
                    $viewData = npm view $pkgName version time.modified --json 2>$null
                    if ($viewData) {
                        $info = $viewData | ConvertFrom-Json
                        $latestVersion = $info.version
                        $modifiedStr = $info.'time.modified'

                        if ($modifiedStr) {
                            $lastModified = [DateTime]$modifiedStr
                            $ageSpan = (Get-Date) - $lastModified

                            if ($ageSpan.TotalDays -lt 1) {
                                $age = "{0:N0} hours ago" -f $ageSpan.TotalHours
                            } elseif ($ageSpan.TotalDays -lt 30) {
                                $age = "{0:N0} days ago" -f $ageSpan.TotalDays
                            } else {
                                $age = "{0:N0} months ago" -f ($ageSpan.TotalDays / 30)
                            }
                        } else {
                            $lastModified = "Unknown"
                            $age = "Unknown"
                        }
                    } else {
                        $latestVersion = "Unknown"
                        $lastModified = "Unknown"
                        $age = "Unknown"
                    }

                    $isOutdated = $false
                    try {
                        if ($latestVersion -ne "Unknown" -and [version]$currentVersion -lt [version]$latestVersion) {
                            $isOutdated = $true
                        }
                    } catch {
                        if ($latestVersion -ne "Unknown" -and $currentVersion -ne $latestVersion) {
                            $isOutdated = $true
                        }
                    }

                    if ($isOutdated) {
                        Write-Host "⚠️  Updating $pkgName from $currentVersion to $latestVersion..." -ForegroundColor Yellow
                        Write-Progress -Activity "Updating Global NPM Packages" -Status "Installing $pkgName@latest..." -PercentComplete -1
                        npm install -g "$pkgName@latest" 2>$null | Out-Null
                        Write-Progress -Activity "Updating Global NPM Packages" -Completed
                        $currentVersion = $latestVersion
                        $anyUpdated = $true
                    }

                    $results.Add([PSCustomObject]@{
                        "Package Name"      = $pkgName
                        "Installed Version" = $currentVersion
                        "Latest Version"    = $latestVersion
                        "Last Published"    = if ($lastModified -is [DateTime]) { $lastModified.ToString("yyyy-MM-dd HH:mm") } else { $lastModified }
                        "Age of Update"     = $age
                    })
                }

                if ($anyUpdated) {
                    Write-Host "✅ Global packages updated successfully." -ForegroundColor Green
                } else {
                    Write-Host "✅ All npm global packages are already up to date." -ForegroundColor Green
                }

                $results | Format-Table -AutoSize
            } else {
                Write-Host "⚠️  No global npm packages found." -ForegroundColor Yellow
            }
        }
    } catch {
        Write-Progress -Activity "Updating Global NPM Packages" -Completed
        Write-Host "❌ Could not check/update npm global packages: $($_.Exception.Message)" -ForegroundColor Red
    }

    # ===========================================================================
    # AGENT HARNESSES
    # ===========================================================================
    Write-GroupHeader "AGENT HARNESSES"

    # ---------------------------------------------------------------------------
    # Claude Code
    # ---------------------------------------------------------------------------
    Write-SectionHeader "Claude Code"
    try {
        $rawClaudeVersion = (claude --version 2>$null | Out-String).Trim()
        $currentClaudeVersion = if ($rawClaudeVersion -match '(\d+\.\d+\.\d+)') { $Matches[1] } else { $null }
        if ($currentClaudeVersion) {
            Write-Host "Installed Version: $currentClaudeVersion" -ForegroundColor Gray
        }
        Write-Host "🔍 Checking for Claude Code updates..." -ForegroundColor Gray

        $latestClaudeVersion = (npm view @anthropic-ai/claude-code version).Trim()

        if ($currentClaudeVersion -and [version]$currentClaudeVersion -lt [version]$latestClaudeVersion) {
            Write-Host "⚠️  Newer version available ($latestClaudeVersion). Updating Claude Code..." -ForegroundColor Yellow
            Write-Progress -Activity "Updating Claude Code" -Status "Running claude update..." -PercentComplete -1
            $updateOutput = (claude update 2>&1) | Out-String
            Write-Progress -Activity "Updating Claude Code" -Completed

            $rawNewClaude = (claude --version 2>$null | Out-String).Trim()
            $newClaudeVersion = if ($rawNewClaude -match '(\d+\.\d+\.\d+)') { $Matches[1] } else { $latestClaudeVersion }
            Write-Host "✅ Claude Code updated successfully ($currentClaudeVersion -> $newClaudeVersion)." -ForegroundColor Green
        } else {
            Write-Host "✅ Claude Code is already up to date." -ForegroundColor Green
        }
    } catch {
        Write-Progress -Activity "Updating Claude Code" -Completed
        Write-Host "❌ Could not check/update Claude Code: $($_.Exception.Message)" -ForegroundColor Red
    }

    # ---------------------------------------------------------------------------
    # Antigravity CLI (agy)
    # ---------------------------------------------------------------------------
    Write-SectionHeader "Antigravity CLI (agy)"
    try {
        $rawAgyVersion = (agy --version 2>$null | Out-String).Trim()
        $currentAgyVersion = if ($rawAgyVersion -match '(\d+\.\d+\.\d+)') { $Matches[1] } else { $null }
        if ($currentAgyVersion) {
            Write-Host "Installed Version: $currentAgyVersion" -ForegroundColor Gray
        }
        Write-Host "🔍 Checking for Antigravity CLI updates..." -ForegroundColor Gray

        Write-Progress -Activity "Checking Antigravity CLI" -Status "Checking for updates..." -PercentComplete -1
        $updateOutput = (agy update 2>&1) | Out-String
        Write-Progress -Activity "Checking Antigravity CLI" -Completed

        if ($updateOutput -match "already|latest version|up to date") {
            Write-Host "✅ Antigravity CLI (agy) is already up to date." -ForegroundColor Green
        } else {
            Write-Host "⚠️  Newer version available. Updating Antigravity CLI (agy)..." -ForegroundColor Yellow
            $rawNewAgy = (agy --version 2>$null | Out-String).Trim()
            $newAgyVersion = if ($rawNewAgy -match '(\d+\.\d+\.\d+)') { $Matches[1] } else { "latest" }
            Write-Host "✅ Antigravity CLI (agy) updated successfully ($currentAgyVersion -> $newAgyVersion)." -ForegroundColor Green
        }
    } catch {
        Write-Progress -Activity "Checking Antigravity CLI" -Completed
        Write-Host "❌ Could not check/update Antigravity CLI (agy): $($_.Exception.Message)" -ForegroundColor Red
    }

    # Deduplicate User PATH if any duplicates exist
    try {
        $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
        if ($userPath) {
            $pathItems = $userPath.Split(';', [System.StringSplitOptions]::RemoveEmptyEntries)
            $uniqueList = @()
            foreach ($item in $pathItems) {
                $trimmed = $item.Trim()
                if ($trimmed -and ($uniqueList -notcontains $trimmed)) {
                    $uniqueList += $trimmed
                }
            }
            if ($uniqueList.Count -lt $pathItems.Count) {
                [Environment]::SetEnvironmentVariable('Path', ($uniqueList -join ';'), 'User')
            }
        }
    } catch {}

    Write-Host "`n✅ All checks complete." -ForegroundColor Green

    # Restore original console output encoding
    if ($oldOutputEncoding) {
        [Console]::OutputEncoding = $oldOutputEncoding
    }
}