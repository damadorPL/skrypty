# Keep $? = $false on native non-zero exit codes without throwing NativeCommandExitException
$PSNativeCommandUseErrorActionPreference = $false

# Only run interactive configuration in interactive shells
if ($Host.Name -match 'ConsoleHost|Visual Studio Code Host' -and -not [Console]::IsOutputRedirected) {
    # ---------------------------------------------------------------------------
    # Oh My Posh Prompt initialization with Caching
    # ---------------------------------------------------------------------------
    if (-not $env:POSH_THEMES_PATH) {
        $env:POSH_THEMES_PATH = "$env:LOCALAPPDATA\Programs\oh-my-posh\themes"
    }
    $configFile = Join-Path $env:POSH_THEMES_PATH "damador_shell.omp.json"
    if (-not (Test-Path $configFile)) {
        $configFile = Join-Path $env:POSH_THEMES_PATH "jandedobbeleer.omp.json"
    }
    $cacheFile = Join-Path $env:TEMP "oh-my-posh-cache.ps1"

    # Detect Oh My Posh updates reliably on MSIX (WindowsApps alias LastWriteTime stays stale)
    $ompStamp = ''
    $pkgKey = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey(
        'Software\Classes\Local Settings\Software\Microsoft\Windows\CurrentVersion\AppModel\Repository\Packages'
    )
    if ($pkgKey) {
        try {
            $ompStamp = $pkgKey.GetSubKeyNames() |
                Where-Object { $_ -like 'ohmyposh.cli_*' } |
                Select-Object -First 1
        } finally {
            $pkgKey.Dispose()
        }
    }
    if (-not $ompStamp) {
        $ompExe = (Get-Command oh-my-posh -ErrorAction SilentlyContinue).Source
        $ompStamp = if ($ompExe -and (Test-Path $ompExe)) {
            (Get-Item $ompExe).LastWriteTimeUtc.Ticks.ToString()
        } else {
            'unknown'
        }
    }
    $configStamp = if (Test-Path $configFile) { (Get-Item $configFile).LastWriteTimeUtc.Ticks.ToString() } else { 'none' }
    $expectedHeader = "# omp-cache: $ompStamp|$configStamp"

    $needsRegen = $true
    if (Test-Path $cacheFile) {
        try {
            $firstLine = [System.IO.File]::ReadLines($cacheFile) | Select-Object -First 1
            if ($firstLine -eq $expectedHeader) {
                $needsRegen = $false
            }
        } catch {
            # Ignore transient read locks from concurrent shell startups
        }
    }

    if ($needsRegen) {
        # Generate the init script cached file using --print
        $initScript = if (Test-Path $configFile) {
            oh-my-posh init pwsh --config $configFile --print
        } else {
            oh-my-posh init pwsh --print
        }
        $tmpCacheFile = "$cacheFile.$PID.tmp"
        try {
            @($expectedHeader) + $initScript | Out-File -LiteralPath $tmpCacheFile -Encoding utf8
            Move-Item -LiteralPath $tmpCacheFile -Destination $cacheFile -Force
        } catch {
            # Another concurrent pwsh process may own/lock the cache file; ignore and run from memory
        } finally {
            if (Test-Path $tmpCacheFile) {
                Remove-Item -LiteralPath $tmpCacheFile -Force -ErrorAction SilentlyContinue
            }
        }
        Invoke-Expression ($initScript -join "`n")
    } else {
        # Load the cached configuration
        . $cacheFile
    }

    # ---------------------------------------------------------------------------
    # PSReadLine Configuration
    # ---------------------------------------------------------------------------
    try {
        Import-Module CompletionPredictor -ErrorAction SilentlyContinue
        Set-PSReadLineOption -PredictionSource HistoryAndPlugin
        Set-PSReadLineOption -PredictionViewStyle ListView
        Set-PSReadLineOption -HistoryNoDuplicates:$True
        Set-PSReadLineOption -HistorySearchCursorMovesToEnd
        Set-PSReadLineOption -MaximumHistoryCount 10000
        Set-PSReadLineOption -EditMode Windows
        Set-PSReadLineOption -BellStyle None
        Set-PSReadLineKeyHandler -Key UpArrow -Function HistorySearchBackward
        Set-PSReadLineKeyHandler -Key DownArrow -Function HistorySearchForward
        Set-PSReadLineKeyHandler -Key Tab -Function MenuComplete

        $script:_ignoredHistoryCommands = [System.Collections.Generic.HashSet[string]]::new(
            [string[]]@('ls', 'dir', 'cd', 'pwd', 'cls', 'clear', 'exit', 'history'),
            [System.StringComparer]::OrdinalIgnoreCase
        )
        $script:_sensitiveHistoryPattern = '(?i)(password|secret|token|apikey|api_key|asplaintext|convertto-securestring|bearer\s+)'
        $script:_ignoredHistoryPattern = 'shellIntegration\.ps1'

        $script:_savedHistorySet = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::Ordinal)
        $historySavePath = (Get-PSReadLineOption).HistorySavePath
        if ($historySavePath -and (Test-Path -LiteralPath $historySavePath)) {
            foreach ($histLine in [System.IO.File]::ReadLines($historySavePath)) {
                $t = $histLine.Trim()
                if ($t) { [void]$script:_savedHistorySet.Add($t) }
            }
        }

        Set-PSReadLineOption -AddToHistoryHandler {
            param([string]$line)

            # Ignore empty/whitespace-only or leading-space lines (bash-style privacy)
            if ([string]::IsNullOrWhiteSpace($line) -or $line.StartsWith(' ')) {
                return 'SkipAdding'
            }

            # Ignore trivial noise commands and IDE shell integration injections
            if ($script:_ignoredHistoryCommands.Contains($line.Trim()) -or $line -match $script:_ignoredHistoryPattern) {
                return 'SkipAdding'
            }

            # Ignore syntax/parse errors
            $tokens = $null
            $errors = $null
            $ast = [System.Management.Automation.Language.Parser]::ParseInput($line, [ref]$tokens, [ref]$errors)
            if ($errors.Count -gt 0) {
                return 'SkipAdding'
            }

            # Ignore mistyped / non-existent commands
            $commandAsts = $ast.FindAll({ $args[0] -is [System.Management.Automation.Language.CommandAst] }, $true)
            foreach ($cmd in $commandAsts) {
                $cmdName = $cmd.GetCommandName()
                if ($cmdName) {
                    if ($cmdName -match '[/\\]' -or (Test-Path $cmdName -ErrorAction SilentlyContinue)) {
                        if (-not (Test-Path $cmdName -ErrorAction SilentlyContinue)) {
                            return 'SkipAdding'
                        }
                    } elseif (-not (Get-Command -Name $cmdName -ErrorAction SilentlyContinue)) {
                        return 'SkipAdding'
                    }
                }
            }

            # Keep in session memory only; `prompt` persists to disk only if execution succeeded
            return 'MemoryOnly'
        }

        $script:_lastSavedHistoryId = -1
        $script:_lastSavedLine = $null
        $script:_originalPrompt = if (Test-Path Function:\prompt) { $function:prompt } else { $null }

        function prompt {
            # Capture $? first, and invoke Oh My Posh before any cmdlet alters $?
            $lastSuccess = $?
            $promptOutput = if ($script:_originalPrompt) {
                & $script:_originalPrompt
            } else {
                "PS $($executionContext.SessionState.Path.CurrentLocation)$('>' * ($nestedPromptLevel + 1)) "
            }

            $lastCmd = Get-History -Count 1
            if ($lastSuccess -and $lastCmd -and $lastCmd.Id -ne $script:_lastSavedHistoryId) {
                $script:_lastSavedHistoryId = $lastCmd.Id
                $rawLine = $lastCmd.CommandLine
                $trimmed = $rawLine.Trim()

                $shouldSkip = [string]::IsNullOrWhiteSpace($trimmed) -or
                              $rawLine.StartsWith(' ') -or
                              $script:_ignoredHistoryCommands.Contains($trimmed) -or
                              $rawLine -match $script:_ignoredHistoryPattern -or
                              $rawLine -match $script:_sensitiveHistoryPattern

                if (-not $shouldSkip -and $trimmed -ne $script:_lastSavedLine) {
                    $encoded = $trimmed -replace "\r?\n", "```n"
                    if (-not $script:_savedHistorySet.Contains($encoded)) {
                        $historyPath = (Get-PSReadLineOption).HistorySavePath
                        try {
                            Add-Content -Path $historyPath -Value $encoded -Encoding UTF8 -ErrorAction Stop
                            $script:_lastSavedLine = $trimmed
                            [void]$script:_savedHistorySet.Add($encoded)
                        } catch {
                            # Ignore transient file lock if another session is writing
                        }
                    } else {
                        $script:_lastSavedLine = $trimmed
                    }
                }
            }

            return $promptOutput
        }
    } catch {
        # Keep non-interactive / older consoles quiet
    }
}

# ---------------------------------------------------------------------------
# Lazy Load: CommandNotFound suggestion provider
# ---------------------------------------------------------------------------
$ExecutionContext.InvokeCommand.CommandNotFoundAction = {
    param($commandName, $commandLookupEventArgs)
    # Unregister this handler to avoid recursion
    $ExecutionContext.InvokeCommand.CommandNotFoundAction = $null
    Import-Module -Name Microsoft.WinGet.CommandNotFound -ErrorAction SilentlyContinue
}

# ---------------------------------------------------------------------------
# Helper Functions
# ---------------------------------------------------------------------------
function va {
    if (Test-Path '.\.venv\Scripts\activate.ps1') {
        & '.\.venv\Scripts\activate.ps1'
    } else {
        & '.\.venv\Scripts\activate'
    }
}

function vc {
    python -m venv .venv
}

function pipup {
    $freeze = if (Get-Command uv -ErrorAction SilentlyContinue) {
        uv pip freeze
    } else {
        pip freeze
    }

    $packages = $freeze |
        Where-Object { $_ -and $_ -notmatch '^(?:-e\s|#)' -and $_ -notmatch '\s@\s' } |
        ForEach-Object { ($_ -split '==', 2)[0].Trim() } |
        Where-Object { $_ }

    if ($packages) {
        if (Get-Command uv -ErrorAction SilentlyContinue) {
            uv pip install --upgrade $packages
        } else {
            pip install --upgrade $packages
        }
    }
}

# ---------------------------------------------------------------------------
# Lazy Load: Update Function
# ---------------------------------------------------------------------------
function update {
    [CmdletBinding()]
    param(
        [switch]$SkipPhp,
        [switch]$SkipAgents,
        [switch]$SkipNpm
    )
    # Dynamically find update.ps1 (or legacy update_tools.ps1) relative to the profile directory
    $scriptDir = Split-Path $PROFILE
    $updateScript = Join-Path $scriptDir "update.ps1"
    if (-not (Test-Path $updateScript)) {
        $updateScript = Join-Path $scriptDir "update_tools.ps1"
    }
    if (Test-Path $updateScript) {
        . $updateScript
        Get-UpdateTools @PSBoundParameters
    } else {
        Write-Host "Update script not found in $scriptDir (expected update.ps1 or update_tools.ps1)" -ForegroundColor Red
    }
}
