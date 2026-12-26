function Get-UpdateTools {
    [CmdletBinding()]
    param(
        [switch]$SkipPhp,
        [switch]$SkipAgents,
        [switch]$SkipNpm
    )

    # Set output encoding to UTF-8 to support emojis
    $oldOutputEncoding = [Console]::OutputEncoding
    [Console]::OutputEncoding = [System.Text.Encoding]::UTF8

    $commonScript = Join-Path $PSScriptRoot "common.ps1"
    if (Test-Path -LiteralPath $commonScript) {
        . $commonScript
    }

    $summary = [System.Collections.Generic.List[PSObject]]::new()

    try {

    function Add-SummaryEntry {
        param(
            [string]$Group,
            [string]$Tool,
            [string]$Before,
            [string]$After,
            [string]$Status
        )
        $summary.Add([PSCustomObject]@{
            Group  = $Group
            Tool   = $Tool
            Before = if ($Before) { $Before } else { "-" }
            After  = if ($After) { $After } else { "-" }
            Status = $Status
        })
    }

    # ---------------------------------------------------------------------------
    # Version comparison helper (handles prerelease SemVer on PS 7+)
    # ---------------------------------------------------------------------------
    function Test-VersionLessThan {
        param(
            [string]$Current,
            [string]$Latest
        )
        if (-not $Current -or -not $Latest -or $Latest -eq "Unknown") { return $false }
        $cleanCurrent = $Current.TrimStart('v')
        $cleanLatest = $Latest.TrimStart('v')

        # Prefer SemanticVersion when available (PowerShell 6+/7+)
        if ($PSVersionTable.PSVersion.Major -ge 6) {
            try {
                $curSem = [System.Management.Automation.SemanticVersion]::Parse($cleanCurrent)
                $latSem = [System.Management.Automation.SemanticVersion]::Parse($cleanLatest)
                return ($curSem -lt $latSem)
            } catch {}
        }

        try {
            return ([version]$cleanCurrent -lt [version]$cleanLatest)
        } catch {
            return ($cleanCurrent -ne $cleanLatest)
        }
    }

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
        try {
            Invoke-VerifiedDownload -Uri $Release.Url -OutFile $tempMsi -ExpectedSha256 $Release.Sha256
            Invoke-ElevatedProcess -FilePath "msiexec.exe" -ArgumentList "/i `"$tempMsi`" /quiet /norestart"
            Update-SessionPath
        } finally {
            if (Test-Path -LiteralPath $tempMsi) {
                Remove-Item -LiteralPath $tempMsi -Force -ErrorAction SilentlyContinue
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
            Group      = "Programming"
            InstallCmd = { Invoke-RestMethod https://astral.sh/uv/install.ps1 | Invoke-Expression }
            DocsUrl    = "https://docs.astral.sh/uv/getting-started/installation/"
        },
        @{
            Name       = "pnpm"
            Command    = "pnpm"
            Group      = "Programming"
            InstallCmd = { Invoke-WebRequest https://get.pnpm.io/install.ps1 -UseBasicParsing | Invoke-Expression }
            DocsUrl    = "https://pnpm.io/installation"
        },
        @{
            Name       = "bun"
            Command    = "bun"
            Group      = "Programming"
            InstallCmd = { Invoke-RestMethod https://bun.sh/install.ps1 | Invoke-Expression }
            DocsUrl    = "https://bun.com/docs/installation#windows"
        },
        @{
            Name       = "go"
            Command    = "go"
            Group      = "Programming"
            InstallCmd = { Install-GoRelease -Release (Get-GoLatestRelease) }
            DocsUrl    = "https://go.dev/doc/install"
        },
        # Agent Harnesses
        @{
            Name       = "claude"
            Command    = "claude"
            Group      = "Agent"
            InstallCmd = { Invoke-RestMethod https://claude.ai/install.ps1 | Invoke-Expression }
            DocsUrl    = "https://docs.anthropic.com/en/docs/agents-and-tools/claude-code/overview"
        },
        @{
            Name       = "agy"
            Command    = "agy"
            Group      = "Agent"
            InstallCmd = { Invoke-RestMethod https://antigravity.google/cli/install.ps1 | Invoke-Expression }
            DocsUrl    = "https://antigravity.google/docs/cli/reference"
        }
    )

    foreach ($tool in $toolsToCheck) {
        if ($SkipAgents -and $tool.Group -eq "Agent") { continue }
        if (-not (Get-Command $tool.Command -ErrorAction SilentlyContinue)) {
            Write-Host "⚠️  '$($tool.Name)' not found. Installing..." -ForegroundColor Yellow
            Write-Host "   Docs: $($tool.DocsUrl)" -ForegroundColor Gray
            try {
                & $tool.InstallCmd
                Update-SessionPath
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
            $rawUvVersion = (& $uvPath --version 2>$null | Out-String).Trim()
            $currentUvVersion = if ($rawUvVersion -match '(\d+\.\d+\.\d+(?:-[\w.]+)?)') { $Matches[1] } else { $rawUvVersion }
            Write-Host "Installed Version: $currentUvVersion" -ForegroundColor Gray
            Write-Host "🔍 Checking for UV updates..." -ForegroundColor Gray

            $dryRunOutput = (& $uvPath self update --dry-run 2>&1) | Out-String
            if ($dryRunOutput -match "already on|latest version|up to date") {
                Write-Host "✅ UV is already up to date." -ForegroundColor Green
                Add-SummaryEntry "Programming" "uv" $currentUvVersion $currentUvVersion "Up to date"
            } else {
                $latestVersion = "latest"
                if ($dryRunOutput -match "to v?(\d+\.\d+\.\d+)") {
                    $latestVersion = $Matches[1]
                }
                Write-Host "⚠️  Newer version available ($latestVersion). Updating UV..." -ForegroundColor Yellow
                Write-Progress -Activity "Updating UV" -Status "Downloading and installing update..." -PercentComplete -1
                $null = (& $uvPath self update 2>&1) | Out-String
                $uvExit = $LASTEXITCODE
                Write-Progress -Activity "Updating UV" -Completed

                $rawNewUv = (& $uvPath --version 2>$null | Out-String).Trim()
                $newUvVersion = if ($rawNewUv -match '(\d+\.\d+\.\d+(?:-[\w.]+)?)') { $Matches[1] } else { $rawNewUv }
                if ($uvExit -ne 0) {
                    Write-Host "❌ UV update failed (exit $uvExit)." -ForegroundColor Red
                    Add-SummaryEntry "Programming" "uv" $currentUvVersion $newUvVersion "Failed"
                } elseif ($currentUvVersion -ne $newUvVersion) {
                    Write-Host "✅ UV updated successfully ($currentUvVersion -> $newUvVersion)." -ForegroundColor Green
                    Add-SummaryEntry "Programming" "uv" $currentUvVersion $newUvVersion "Updated"
                } else {
                    Write-Host "✅ UV is already up to date." -ForegroundColor Green
                    Add-SummaryEntry "Programming" "uv" $currentUvVersion $newUvVersion "Up to date"
                }
            }
        } else {
            Write-Host "⚠️  Global uv not found. Installing via standalone installer..." -ForegroundColor Yellow
            Write-Progress -Activity "Installing UV" -Status "Running installer..." -PercentComplete -1
            Invoke-RestMethod https://astral.sh/uv/install.ps1 | Invoke-Expression
            Update-SessionPath
            Write-Progress -Activity "Installing UV" -Completed
            $rawNewUv = (uv --version 2>$null | Out-String).Trim()
            $newUvVersion = if ($rawNewUv -match '(\d+\.\d+\.\d+(?:-[\w.]+)?)') { $Matches[1] } else { $rawNewUv }
            Write-Host "✅ UV installed successfully." -ForegroundColor Green
            Add-SummaryEntry "Programming" "uv" "-" $newUvVersion "Installed"
        }
    } catch {
        Write-Progress -Activity "Updating UV" -Completed
        Write-Host "❌ Could not check/update UV: $($_.Exception.Message)" -ForegroundColor Red
        Add-SummaryEntry "Programming" "uv" $currentUvVersion "-" "Error"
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

        if (Test-VersionLessThan -Current $currentPnpmVersion -Latest $latestPnpmVersion) {
            Write-Host "Latest Version:    $latestPnpmVersion" -ForegroundColor Gray
            Write-Host "⚠️  Newer version available ($latestPnpmVersion). Updating pnpm..." -ForegroundColor Yellow
            Write-Progress -Activity "Updating pnpm" -Status "Running pnpm self-update..." -PercentComplete -1
            $updateOutput = (pnpm self-update 2>&1) | Out-String
            Write-Progress -Activity "Updating pnpm" -Completed

            $newPnpmVersion = (pnpm -v).Trim()
            if ($currentPnpmVersion -ne $newPnpmVersion) {
                Write-Host "✅ pnpm updated successfully ($currentPnpmVersion -> $newPnpmVersion)." -ForegroundColor Green
                Add-SummaryEntry "Programming" "pnpm" $currentPnpmVersion $newPnpmVersion "Updated"
            } else {
                Write-Host "⚠️  self-update did not change version. Running official installer script..." -ForegroundColor Yellow
                Invoke-WebRequest https://get.pnpm.io/install.ps1 -UseBasicParsing | Invoke-Expression
                $newPnpmVersion = (pnpm -v).Trim()
                if ($currentPnpmVersion -ne $newPnpmVersion) {
                    Write-Host "✅ pnpm updated successfully ($currentPnpmVersion -> $newPnpmVersion)." -ForegroundColor Green
                    Add-SummaryEntry "Programming" "pnpm" $currentPnpmVersion $newPnpmVersion "Updated"
                } else {
                    Write-Host "❌ pnpm update failed (remained $currentPnpmVersion)." -ForegroundColor Red
                    if ($updateOutput) { Write-Host $updateOutput -ForegroundColor Gray }
                    Add-SummaryEntry "Programming" "pnpm" $currentPnpmVersion $newPnpmVersion "Failed"
                }
            }
        } else {
            Write-Host "✅ pnpm is already up to date." -ForegroundColor Green
            Add-SummaryEntry "Programming" "pnpm" $currentPnpmVersion $currentPnpmVersion "Up to date"
        }
    } catch {
        Write-Progress -Activity "Updating pnpm" -Completed
        Write-Host "❌ Could not check/update pnpm: $($_.Exception.Message)" -ForegroundColor Red
        Add-SummaryEntry "Programming" "pnpm" $currentPnpmVersion "-" "Error"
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

        if (Test-VersionLessThan -Current $currentBunVersion -Latest $latestBunVersion) {
            Write-Host "⚠️  Newer version available ($latestBunVersion). Updating Bun..." -ForegroundColor Yellow
            Write-Progress -Activity "Updating Bun" -Status "Running bun upgrade..." -PercentComplete -1
            $bunOut = (bun upgrade 2>&1) | Out-String
            $bunExit = $LASTEXITCODE
            Write-Progress -Activity "Updating Bun" -Completed

            $newBunVersion = (bun -v).Trim()
            if ($bunExit -ne 0) {
                Write-Host "❌ Bun update failed (exit $bunExit)." -ForegroundColor Red
                if ($bunOut.Trim()) { Write-Host $bunOut.Trim() -ForegroundColor Gray }
                Add-SummaryEntry "Programming" "bun" $currentBunVersion $newBunVersion "Failed"
            } elseif ($currentBunVersion -ne $newBunVersion) {
                Write-Host "✅ Bun updated successfully ($currentBunVersion -> $newBunVersion)." -ForegroundColor Green
                Add-SummaryEntry "Programming" "bun" $currentBunVersion $newBunVersion "Updated"
            } else {
                Write-Host "⚠️  Bun version did not change ($currentBunVersion)." -ForegroundColor Yellow
                Add-SummaryEntry "Programming" "bun" $currentBunVersion $newBunVersion "Unchanged"
            }
        } else {
            Write-Host "✅ Bun is already up to date." -ForegroundColor Green
            Add-SummaryEntry "Programming" "bun" $currentBunVersion $currentBunVersion "Up to date"
        }
    } catch {
        Write-Progress -Activity "Updating Bun" -Completed
        Write-Host "❌ Could not check/update Bun: $($_.Exception.Message)" -ForegroundColor Red
        Add-SummaryEntry "Programming" "bun" $currentBunVersion "-" "Error"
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
            Add-SummaryEntry "Programming" "go" $currentGoVersion $newGoVersion "Updated"
        } else {
            Write-Host "✅ Go is already up to date." -ForegroundColor Green
            Add-SummaryEntry "Programming" "go" $currentGoVersion $currentGoVersion "Up to date"
        }
    } catch {
        Write-Progress -Activity "Updating Go" -Completed
        Write-Host "❌ Could not check/update Go: $($_.Exception.Message)" -ForegroundColor Red
        Add-SummaryEntry "Programming" "go" $currentGoVersion "-" "Error"
    }

    # ---------------------------------------------------------------------------
    # PHP & Composer (imported from php-composer.ps1 if present)
    # ---------------------------------------------------------------------------
    if (-not $SkipPhp) {
        $phpComposerScript = Join-Path $PSScriptRoot "php-composer.ps1"
        if (Test-Path $phpComposerScript) {
            . $phpComposerScript
            if (Get-Command "Update-PhpAndComposer" -ErrorAction SilentlyContinue) {
                $phpResults = @(Update-PhpAndComposer -Embedded)
                foreach ($res in $phpResults) {
                    if ($res -and $res.Tool) {
                        Add-SummaryEntry "Programming" $res.Tool $res.Before $res.After $res.Status
                    }
                }
            }
        }
    } else {
        Add-SummaryEntry "Programming" "php / composer" "-" "-" "Skipped"
    }

    # ---------------------------------------------------------------------------
    # NPM Global Packages (parallel metadata fetch on PowerShell 7+)
    # ---------------------------------------------------------------------------
    if (-not $SkipNpm) {
        Write-SectionHeader "NPM Global Packages"
        try {
            Write-Host "🔍 Fetching global package list..." -ForegroundColor Gray
            $npmListJson = (npm list -g --depth=0 --json 2>$null | Out-String)
            $packagesObj = if (-not [string]::IsNullOrWhiteSpace($npmListJson)) {
                try { $npmListJson | ConvertFrom-Json } catch { $null }
            } else { $null }

            if (-not $packagesObj) {
                Write-Host "⚠️  No global npm packages found or npm list failed." -ForegroundColor Yellow
                Add-SummaryEntry "Programming" "npm globals" "-" "-" "None / Error"
            } else {
                $dependencies = $packagesObj.dependencies

                if ($dependencies) {
                    $pkgEntries = foreach ($prop in $dependencies.PSObject.Properties) {
                        if ($prop.Value.version) {
                            [PSCustomObject]@{ Name = $prop.Name; Current = $prop.Value.version }
                        }
                    }

                    # Fetch registry metadata in parallel on PS 7+, sequentially on PS 5.1
                    $getNpmMeta = {
                        param($pkg)
                        $viewData = npm view $pkg.Name version time.modified --json 2>$null
                        $latest = "Unknown"
                        $modifiedStr = $null
                        if ($viewData) {
                            try {
                                $info = $viewData | ConvertFrom-Json
                                $latest = $info.version
                                $modifiedStr = $info.'time.modified'
                            } catch {}
                        }
                        [PSCustomObject]@{
                            Name        = $pkg.Name
                            Current     = $pkg.Current
                            Latest      = $latest
                            ModifiedStr = $modifiedStr
                        }
                    }

                    $pkgMeta = if ($PSVersionTable.PSVersion.Major -ge 7 -and @($pkgEntries).Count -gt 1) {
                        $fnText = $getNpmMeta.ToString()
                        $pkgEntries | ForEach-Object -Parallel {
                            & ([scriptblock]::Create($using:fnText)) $_
                        } -ThrottleLimit 8
                    } else {
                        foreach ($pkg in $pkgEntries) {
                            & $getNpmMeta $pkg
                        }
                    }

                    $results = [System.Collections.Generic.List[PSObject]]::new()
                    $updatedCount = 0

                    foreach ($meta in ($pkgMeta | Sort-Object Name)) {
                        $currentVersion = $meta.Current
                        $latestVersion = $meta.Latest

                        if ($meta.ModifiedStr) {
                            $lastModified = [DateTime]$meta.ModifiedStr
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

                        if (Test-VersionLessThan -Current $currentVersion -Latest $latestVersion) {
                            Write-Host "⚠️  Updating $($meta.Name) from $currentVersion to $latestVersion..." -ForegroundColor Yellow
                            Write-Progress -Activity "Updating Global NPM Packages" -Status "Installing $($meta.Name)@latest..." -PercentComplete -1
                            npm install -g "$($meta.Name)@latest" 2>$null | Out-Null
                            $npmExit = $LASTEXITCODE
                            Write-Progress -Activity "Updating Global NPM Packages" -Completed
                            if ($npmExit -eq 0) {
                                $currentVersion = $latestVersion
                                $updatedCount++
                            } else {
                                Write-Host "❌ Failed to update $($meta.Name) (exit $npmExit)." -ForegroundColor Red
                            }
                        }

                        $results.Add([PSCustomObject]@{
                            "Package Name"      = $meta.Name
                            "Installed Version" = $currentVersion
                            "Latest Version"    = $latestVersion
                            "Last Published"    = if ($lastModified -is [DateTime]) { $lastModified.ToString("yyyy-MM-dd HH:mm") } else { $lastModified }
                            "Age of Update"     = $age
                        })
                    }

                    if ($updatedCount -gt 0) {
                        Write-Host "✅ Global packages updated successfully ($updatedCount updated)." -ForegroundColor Green
                        Add-SummaryEntry "Programming" "npm globals" "$($results.Count) pkgs" "$updatedCount updated" "Updated"
                    } else {
                        Write-Host "✅ All npm global packages are already up to date." -ForegroundColor Green
                        Add-SummaryEntry "Programming" "npm globals" "$($results.Count) pkgs" "$($results.Count) pkgs" "Up to date"
                    }

                    $results | Format-Table -AutoSize
                } else {
                    Write-Host "⚠️  No global npm packages found." -ForegroundColor Yellow
                    Add-SummaryEntry "Programming" "npm globals" "0 pkgs" "0 pkgs" "None"
                }
            }
        } catch {
            Write-Progress -Activity "Updating Global NPM Packages" -Completed
            Write-Host "❌ Could not check/update npm global packages: $($_.Exception.Message)" -ForegroundColor Red
            Add-SummaryEntry "Programming" "npm globals" "-" "-" "Error"
        }
    } else {
        Add-SummaryEntry "Programming" "npm globals" "-" "-" "Skipped"
    }

    # ===========================================================================
    # AGENT HARNESSES
    # ===========================================================================
    if (-not $SkipAgents) {
        Write-GroupHeader "AGENT HARNESSES"

        # -----------------------------------------------------------------------
        # Claude Code
        # -----------------------------------------------------------------------
        Write-SectionHeader "Claude Code"
        try {
            $rawClaudeVersion = (claude --version 2>$null | Out-String).Trim()
            $currentClaudeVersion = if ($rawClaudeVersion -match '(\d+\.\d+\.\d+(?:-[\w.]+)?)') { $Matches[1] } else { $null }
            if ($currentClaudeVersion) {
                Write-Host "Installed Version: $currentClaudeVersion" -ForegroundColor Gray
            }
            Write-Host "🔍 Checking for Claude Code updates..." -ForegroundColor Gray

            $latestClaudeVersion = (npm view @anthropic-ai/claude-code version).Trim()

            if (-not $currentClaudeVersion) {
                Write-Host "❌ Could not determine installed Claude Code version." -ForegroundColor Red
                Add-SummaryEntry "Agent" "claude" "-" "-" "Error"
            } elseif (Test-VersionLessThan -Current $currentClaudeVersion -Latest $latestClaudeVersion) {
                Write-Host "⚠️  Newer version available ($latestClaudeVersion). Updating Claude Code..." -ForegroundColor Yellow
                Write-Progress -Activity "Updating Claude Code" -Status "Running claude update..." -PercentComplete -1
                $claudeOut = (claude update 2>&1) | Out-String
                $claudeExit = $LASTEXITCODE
                Write-Progress -Activity "Updating Claude Code" -Completed

                $rawNewClaude = (claude --version 2>$null | Out-String).Trim()
                $newClaudeVersion = if ($rawNewClaude -match '(\d+\.\d+\.\d+(?:-[\w.]+)?)') { $Matches[1] } else { $currentClaudeVersion }
                if ($claudeExit -ne 0) {
                    Write-Host "❌ Claude Code update failed (exit $claudeExit)." -ForegroundColor Red
                    if ($claudeOut.Trim()) { Write-Host $claudeOut.Trim() -ForegroundColor Gray }
                    Add-SummaryEntry "Agent" "claude" $currentClaudeVersion $newClaudeVersion "Failed"
                } elseif ($newClaudeVersion -ne $currentClaudeVersion) {
                    Write-Host "✅ Claude Code updated successfully ($currentClaudeVersion -> $newClaudeVersion)." -ForegroundColor Green
                    Add-SummaryEntry "Agent" "claude" $currentClaudeVersion $newClaudeVersion "Updated"
                } else {
                    Write-Host "⚠️  Claude Code version did not change ($currentClaudeVersion)." -ForegroundColor Yellow
                    Add-SummaryEntry "Agent" "claude" $currentClaudeVersion $newClaudeVersion "Unchanged"
                }
            } else {
                Write-Host "✅ Claude Code is already up to date." -ForegroundColor Green
                Add-SummaryEntry "Agent" "claude" $currentClaudeVersion $currentClaudeVersion "Up to date"
            }
        } catch {
            Write-Progress -Activity "Updating Claude Code" -Completed
            Write-Host "❌ Could not check/update Claude Code: $($_.Exception.Message)" -ForegroundColor Red
            Add-SummaryEntry "Agent" "claude" $currentClaudeVersion "-" "Error"
        }

        # -----------------------------------------------------------------------
        # Antigravity CLI (agy)
        # -----------------------------------------------------------------------
        Write-SectionHeader "Antigravity CLI (agy)"
        try {
            $rawAgyVersion = (agy --version 2>$null | Out-String).Trim()
            $currentAgyVersion = if ($rawAgyVersion -match '(\d+\.\d+\.\d+(?:-[\w.]+)?)') { $Matches[1] } else { $null }
            if ($currentAgyVersion) {
                Write-Host "Installed Version: $currentAgyVersion" -ForegroundColor Gray
            }
            Write-Host "🔍 Checking for Antigravity CLI updates..." -ForegroundColor Gray

            Write-Progress -Activity "Checking Antigravity CLI" -Status "Checking for updates..." -PercentComplete -1
            $updateOutput = (agy update 2>&1) | Out-String
            $agyExit = $LASTEXITCODE
            Write-Progress -Activity "Checking Antigravity CLI" -Completed

            if ($agyExit -ne 0) {
                Write-Host "❌ Antigravity CLI (agy) update failed (exit $agyExit)." -ForegroundColor Red
                if ($updateOutput.Trim()) { Write-Host $updateOutput.Trim() -ForegroundColor Gray }
                Add-SummaryEntry "Agent" "agy" $currentAgyVersion "-" "Error"
            } elseif ($updateOutput -match "already|latest version|up to date") {
                Write-Host "✅ Antigravity CLI (agy) is already up to date." -ForegroundColor Green
                Add-SummaryEntry "Agent" "agy" $currentAgyVersion $currentAgyVersion "Up to date"
            } else {
                $rawNewAgy = (agy --version 2>$null | Out-String).Trim()
                $newAgyVersion = if ($rawNewAgy -match '(\d+\.\d+\.\d+(?:-[\w.]+)?)') { $Matches[1] } else { "latest" }
                if ($currentAgyVersion -and $newAgyVersion -eq $currentAgyVersion) {
                    Write-Host "✅ Antigravity CLI (agy) is already up to date." -ForegroundColor Green
                    Add-SummaryEntry "Agent" "agy" $currentAgyVersion $newAgyVersion "Up to date"
                } else {
                    Write-Host "✅ Antigravity CLI (agy) updated successfully ($currentAgyVersion -> $newAgyVersion)." -ForegroundColor Green
                    Add-SummaryEntry "Agent" "agy" $currentAgyVersion $newAgyVersion "Updated"
                }
            }
        } catch {
            Write-Progress -Activity "Checking Antigravity CLI" -Completed
            Write-Host "❌ Could not check/update Antigravity CLI (agy): $($_.Exception.Message)" -ForegroundColor Red
            Add-SummaryEntry "Agent" "agy" $currentAgyVersion "-" "Error"
        }

        # -----------------------------------------------------------------------
        # Antigravity Plugins (update-plugins.js check & auto-update)
        # -----------------------------------------------------------------------
        $pluginUpdater = Join-Path $PSScriptRoot "update-plugins.js"
        if ((Test-Path $pluginUpdater) -and (Get-Command node -ErrorAction SilentlyContinue)) {
            Write-SectionHeader "Antigravity Plugins"
            try {
                Write-Progress -Activity "Checking Antigravity Plugins" -Status "Checking Marketplace / Git versions..." -PercentComplete -1
                $pluginJson = (node $pluginUpdater --check --json 2>$null | Out-String)
                Write-Progress -Activity "Checking Antigravity Plugins" -Completed

                $pluginData = $pluginJson | ConvertFrom-Json
                $updatesAvailable = @()
                foreach ($p in $pluginData.results) {
                    $state = if ($p.enabled -eq $true) { "enabled" } elseif ($p.enabled -eq $false) { "disabled" } else { "unknown" }
                    $localText = if ($p.isMarketplace) { "Marketplace: $($p.version)" } else { "Installed: $($p.version)" }
                    $gitText = if ($p.gitVersion) { "Git: $($p.gitVersion)" } else { "Git: n/a" }
                    $isMarketplaceOnly = ($p.isMarketplace -eq $true) -and ($p.isGit -ne $true)
                    if ($p.status -eq "update-available" -and $isMarketplaceOnly) {
                        Write-Host "↷  $($p.name) [$state] — $localText / $gitText (marketplace-only, skipped)" -ForegroundColor DarkGray
                    } elseif ($p.status -eq "update-available") {
                        $updatesAvailable += $p
                        Write-Host "⚠️  $($p.name) [$state] — $localText / $gitText (update available)" -ForegroundColor Yellow
                    } else {
                        Write-Host "✅ $($p.name) [$state] — $localText / $gitText" -ForegroundColor Green
                    }
                }

                if ($updatesAvailable.Count -gt 0) {
                    Write-Host "🔄 Updating $($updatesAvailable.Count) Antigravity plugin(s) from GitHub..." -ForegroundColor Yellow
                    Write-Progress -Activity "Updating Antigravity Plugins" -Status "Updating $($updatesAvailable.Count) plugin(s)..." -PercentComplete -1
                    $updateJson = (node $pluginUpdater --json 2>$null | Out-String)
                    Write-Progress -Activity "Updating Antigravity Plugins" -Completed

                    $updateData = $updateJson | ConvertFrom-Json
                    $updatedCount = 0
                    $failedCount = 0
                    foreach ($r in $updateData.results) {
                        if ($r.status -eq "updated") {
                            $updatedCount++
                            Write-Host "✅ $($r.name) updated ($($r.beforeVersion) -> $($r.afterVersion))" -ForegroundColor Green
                        } elseif ($r.status -eq "failed") {
                            $failedCount++
                            Write-Host "❌ $($r.name) failed: $($r.message)" -ForegroundColor Red
                        } elseif ($r.status -eq "skipped") {
                            Write-Host "↷  $($r.name) skipped: $($r.message)" -ForegroundColor Yellow
                        }
                    }

                    if ($failedCount -gt 0) {
                        $statusLabel = if ($updatedCount -gt 0) { "Partial" } else { "Error" }
                        Add-SummaryEntry "Agent" "agy plugins" "$($pluginData.results.Count) checked" "$updatedCount updated, $failedCount failed" $statusLabel
                    } elseif ($updatedCount -gt 0) {
                        Add-SummaryEntry "Agent" "agy plugins" "$($pluginData.results.Count) checked" "$updatedCount updated" "Updated"
                    } else {
                        Add-SummaryEntry "Agent" "agy plugins" "$($pluginData.results.Count) checked" "up to date" "Up to date"
                    }
                } else {
                    Add-SummaryEntry "Agent" "agy plugins" "$($pluginData.results.Count) checked" "up to date" "Up to date"
                }
            } catch {
                Write-Progress -Activity "Checking Antigravity Plugins" -Completed
                Write-Progress -Activity "Updating Antigravity Plugins" -Completed
                Write-Host "❌ Could not check/update Antigravity plugins: $($_.Exception.Message)" -ForegroundColor Red
                Add-SummaryEntry "Agent" "agy plugins" "-" "-" "Error"
            }
        }

        # -----------------------------------------------------------------------
        # Cua Driver (cua-driver)
        # -----------------------------------------------------------------------
        if (Get-Command cua-driver -ErrorAction SilentlyContinue) {
            Write-SectionHeader "Cua Driver (cua-driver)"
            $currentCuaVersion = $null
            try {
                Write-Progress -Activity "Checking Cua Driver" -Status "Checking for updates..." -PercentComplete -1
                $cuaCheck = (cua-driver check-update --json 2>$null | Out-String | ConvertFrom-Json)
                Write-Progress -Activity "Checking Cua Driver" -Completed

                $currentCuaVersion = $cuaCheck.current_version
                $latestCuaVersion = $cuaCheck.latest_version
                if ($currentCuaVersion) {
                    Write-Host "Installed Version: $currentCuaVersion" -ForegroundColor Gray
                }
                if ($latestCuaVersion) {
                    Write-Host "Latest Version:    $latestCuaVersion ($($cuaCheck.selected_channel))" -ForegroundColor Gray
                }

                if ($cuaCheck.update_available) {
                    Write-Host "⚠️  Newer version available ($latestCuaVersion). Updating cua-driver..." -ForegroundColor Yellow
                    Write-Progress -Activity "Updating Cua Driver" -Status "Running cua-driver update --apply..." -PercentComplete -1
                    $cuaOut = (cua-driver update --apply 2>&1) | Out-String
                    $cuaExit = $LASTEXITCODE
                    Write-Progress -Activity "Updating Cua Driver" -Completed

                    $rawNewCua = (cua-driver --version 2>$null | Out-String).Trim()
                    $newCuaVersion = if ($rawNewCua -match '(\d+\.\d+\.\d+(?:-[\w.]+)?)') { $Matches[1] } else { $currentCuaVersion }
                    if ($cuaExit -ne 0) {
                        Write-Host "❌ cua-driver update failed (exit $cuaExit)." -ForegroundColor Red
                        if ($cuaOut.Trim()) { Write-Host $cuaOut.Trim() -ForegroundColor Gray }
                        Add-SummaryEntry "Agent" "cua-driver" $currentCuaVersion $newCuaVersion "Failed"
                    } elseif ($newCuaVersion -ne $currentCuaVersion) {
                        Write-Host "✅ cua-driver updated successfully ($currentCuaVersion -> $newCuaVersion)." -ForegroundColor Green
                        Add-SummaryEntry "Agent" "cua-driver" $currentCuaVersion $newCuaVersion "Updated"
                    } else {
                        Write-Host "⚠️  cua-driver version did not change ($currentCuaVersion)." -ForegroundColor Yellow
                        Add-SummaryEntry "Agent" "cua-driver" $currentCuaVersion $newCuaVersion "Unchanged"
                    }
                } else {
                    Write-Host "✅ cua-driver is already up to date." -ForegroundColor Green
                    Add-SummaryEntry "Agent" "cua-driver" $currentCuaVersion $currentCuaVersion "Up to date"
                }
            } catch {
                Write-Progress -Activity "Updating Cua Driver" -Completed
                Write-Host "❌ Could not check/update cua-driver: $($_.Exception.Message)" -ForegroundColor Red
                Add-SummaryEntry "Agent" "cua-driver" $currentCuaVersion "-" "Error"
            }
        }
    } else {
        Add-SummaryEntry "Agent" "claude / agy / cua-driver" "-" "-" "Skipped"
    }

    # ===========================================================================
    # SHELL & PROMPT (read-only update notice via WinGet / Store)
    # ===========================================================================
    if (Get-Command winget -ErrorAction SilentlyContinue) {
        Write-GroupHeader "SHELL & PROMPT (CHECK ONLY)"
        $shellChecks = @(
            @{ Name = "oh-my-posh"; Id = "JanDeDobbeleer.OhMyPosh" },
            @{ Name = "pwsh";       Id = "Microsoft.PowerShell" }
        )
        foreach ($sc in $shellChecks) {
            try {
                $wgOut = (winget upgrade --id $sc.Id --accept-source-agreements 2>$null | Out-String)
                if ($wgOut -match "No available upgrade|No applicable upgrade|No installed package found") {
                    Write-Host "✅ $($sc.Name): up to date (or Store-managed)." -ForegroundColor Green
                    Add-SummaryEntry "Shell" $sc.Name "-" "-" "Up to date"
                } elseif ($wgOut -match [regex]::Escape($sc.Id)) {
                    Write-Host "⚠️  $($sc.Name): update available via Microsoft Store or 'winget upgrade $($sc.Id)'" -ForegroundColor Yellow
                    Add-SummaryEntry "Shell" $sc.Name "-" "-" "Update available"
                } else {
                    Add-SummaryEntry "Shell" $sc.Name "-" "-" "Check Store"
                }
            } catch {
                Add-SummaryEntry "Shell" $sc.Name "-" "-" "Check failed"
            }
        }
    }

    # Deduplicate User PATH (normalized trailing slashes, case-insensitive)
    try { Optimize-UserPath } catch {}

    # Final summary table
    if ($summary.Count -gt 0) {
        Write-Host "`n==================================================" -ForegroundColor Cyan
        Write-Host "  SUMMARY" -ForegroundColor Cyan
        Write-Host "==================================================" -ForegroundColor Cyan
        $summary | Format-Table -AutoSize
    }

    Write-Host "✅ All checks complete." -ForegroundColor Green
    } finally {
        # Restore original console output encoding
        if ($oldOutputEncoding) {
            [Console]::OutputEncoding = $oldOutputEncoding
        }
    }
}
