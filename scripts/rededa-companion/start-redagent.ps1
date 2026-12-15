# Start the RedAgent Web profile and its desktop follower together; the launch credential stays in memory.
[CmdletBinding()]
param([ValidateRange(1,65535)][int]$Port = 3081, [switch]$NoOpen)
$ErrorActionPreference = 'Stop'
if (!$IsWindows) { throw 'Windows and PowerShell 7 are required.' }
if (Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue) { throw "Port $Port is already in use; the existing service was not changed." }
$env:DSH_HOME = Join-Path $env:USERPROFILE '.dsh-redagent'
$root = (Resolve-Path "$PSScriptRoot/../..").Path
$env:REDEDA_HOST_REVISION = $null
if (Get-Command git -ErrorAction SilentlyContinue) {
    try {
        $revision = git -C $root rev-parse --verify HEAD 2>$null
        if ($LASTEXITCODE -eq 0 -and $revision -match '^[a-f0-9]{40}$') { $env:REDEDA_HOST_REVISION = $revision }
    } catch { Write-Warning 'RedAgent performance reports will omit the Git revision.' }
}
$reader = Get-Command pnpm -ErrorAction Stop
$follower = $null
$stopFile = Join-Path ([IO.Path]::GetTempPath()) ('rededa-stop-' + [guid]::NewGuid().ToString('N') + '.flag')
$serverArgs = @('run','start:web','--port',"$Port")
if ($NoOpen) { $serverArgs += '--no-open' }
Push-Location $root
try {
    & $reader @serverArgs 2>&1 | ForEach-Object {
        $line = [string]$_
        if (!$follower -and $line -match ('http://127\.0\.0\.1:' + $Port + '/\?token=([A-Za-z0-9_-]+)')) {
            $info = [Diagnostics.ProcessStartInfo]::new((Join-Path $PSHOME 'pwsh.exe'))
            $info.UseShellExecute = $false
            $info.CreateNoWindow = $true
            $info.Environment['REDEDA_COMPANION_TOKEN'] = $Matches[1]
            foreach($item in @('-NoProfile','-File',"$PSScriptRoot/start.ps1",'-Port',"$Port",'-StopFile',$stopFile)) { $info.ArgumentList.Add($item) }
            $follower = [Diagnostics.Process]::Start($info)
            $null = $info.Environment.Remove('REDEDA_COMPANION_TOKEN')
        }
        Write-Output ($line -replace '(?i)([?&]token=)[^\s&]+','$1[redacted]')
    }
    if ($LASTEXITCODE) { throw "RedAgent stopped with exit code $LASTEXITCODE." }
} finally {
    Pop-Location
    if ($follower) {
        $null = New-Item -ItemType File -Path $stopFile
        if (!$follower.WaitForExit(15000)) { Write-Warning "Follower still stopping; stop marker retained: $stopFile" }
        elseif ((Resolve-Path -LiteralPath $stopFile).Path -eq $stopFile) { Remove-Item -LiteralPath $stopFile }
        $follower.Dispose()
    }
}
