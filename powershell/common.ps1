# Shared helper functions for update.ps1 and php-composer.ps1

function Write-SectionHeader {
    param([Parameter(Mandatory)][string]$Title)
    Write-Host "`n--------------------------------------------------"
    Write-Host "🔄 Checking $Title" -ForegroundColor Cyan
    Write-Host "--------------------------------------------------"
}

function Update-SessionPath {
    $machinePath = [Environment]::GetEnvironmentVariable('Path', 'Machine')
    $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
    $env:Path = (@($machinePath, $userPath) | Where-Object { $_ }) -join ';'
}

function ConvertTo-NormalizedPathEntry {
    param([Parameter(Mandatory)][string]$Entry)
    $trimmed = $Entry.Trim()
    if (-not $trimmed) { return '' }
    if ($trimmed -notmatch '^[A-Za-z]:\\$') {
        $trimmed = $trimmed.TrimEnd('\')
    }
    return $trimmed
}

function Add-UserPathEntry {
    param([Parameter(Mandatory)][string]$Directory)
    $normalizedTarget = ConvertTo-NormalizedPathEntry $Directory
    if (-not $normalizedTarget) { return }
    $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
    $items = @()
    if ($userPath) {
        $items = $userPath.Split(';', [System.StringSplitOptions]::RemoveEmptyEntries) |
            ForEach-Object { $_.Trim() } |
            Where-Object { $_ }
    }
    $alreadyExists = $items | Where-Object { (ConvertTo-NormalizedPathEntry $_) -ieq $normalizedTarget }
    if (-not $alreadyExists) {
        $newItems = @($items) + @($normalizedTarget)
        [Environment]::SetEnvironmentVariable('Path', ($newItems -join ';'), 'User')
    }
    Update-SessionPath
}

function Optimize-UserPath {
    $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
    if (-not $userPath) { return }
    $pathItems = $userPath.Split(';', [System.StringSplitOptions]::RemoveEmptyEntries)
    $seen = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::OrdinalIgnoreCase)
    $uniqueList = [System.Collections.Generic.List[string]]::new()
    foreach ($item in $pathItems) {
        $normalized = ConvertTo-NormalizedPathEntry $item
        if (-not $normalized) { continue }
        if ($seen.Add($normalized)) {
            $uniqueList.Add($normalized)
        }
    }
    if ($uniqueList.Count -lt $pathItems.Count) {
        [Environment]::SetEnvironmentVariable('Path', ($uniqueList -join ';'), 'User')
    }
}

function Invoke-VerifiedDownload {
    param(
        [Parameter(Mandatory)][string]$Uri,
        [Parameter(Mandatory)][string]$OutFile,
        [Parameter(Mandatory)][string]$ExpectedSha256
    )
    if ([string]::IsNullOrWhiteSpace($ExpectedSha256)) {
        throw "Missing expected SHA256 checksum for $Uri."
    }
    $oldProgressPref = $ProgressPreference
    try {
        $ProgressPreference = 'SilentlyContinue'
        Invoke-WebRequest -Uri $Uri -OutFile $OutFile -UseBasicParsing -ErrorAction Stop
    } finally {
        $ProgressPreference = $oldProgressPref
    }
    $actualHash = (Get-FileHash -LiteralPath $OutFile -Algorithm SHA256 -ErrorAction Stop).Hash.ToLowerInvariant()
    if ($actualHash -ne $ExpectedSha256.Trim().ToLowerInvariant()) {
        throw "SHA256 checksum mismatch for $Uri (expected $ExpectedSha256, got $actualHash)."
    }
}

function Invoke-ElevatedProcess {
    param(
        [Parameter(Mandatory)][string]$FilePath,
        [Parameter(Mandatory)][string]$ArgumentList
    )
    $isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
        [Security.Principal.WindowsBuiltInRole]::Administrator
    )
    $startParams = @{
        FilePath     = $FilePath
        ArgumentList = $ArgumentList
        Wait         = $true
        PassThru     = $true
    }
    if (-not $isAdmin) {
        $startParams.Verb = 'RunAs'
    }
    $proc = Start-Process @startParams
    if ($proc.ExitCode -ne 0) {
        throw "$FilePath exited with code $($proc.ExitCode)."
    }
}
