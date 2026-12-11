# Read matching RedPCB windows and the verified HOME responder. Only the exact process launched for a private staging design may be asked to close.
param([ValidateSet('lookup','open','prepare','home-lookup','home-wait')][string]$Action, [string]$DesignPath, [int]$LaunchedPid = 0, [string]$HomePath = '')
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
function Result($status,$reason) { @{status=$status;reason=$reason;designPath=$DesignPath} | ConvertTo-Json -Compress; exit }
# Return null on an unrecognized/localized table, so the caller retains the typed Windows provider as fallback.
function Find-OwnedLoopbackListener([string[]]$Rows, [int]$OwnerId, [int]$LocalPort = 0) {
    $recognized = $false
    foreach ($row in $Rows) {
        if ($row -notmatch '^\s*TCP\s+(?<local>\d+\.\d+\.\d+\.\d+):(?<port>\d+)\s+0\.0\.0\.0:0\s+LISTENING\s+(?<owner>\d+)\s*$') { continue }
        $recognized = $true
        if ($Matches.local -ceq '127.0.0.1' -and [long]$Matches.port -gt 0 -and [long]$Matches.port -le 65535 -and [long]$Matches.owner -eq $OwnerId -and ($LocalPort -eq 0 -or [long]$Matches.port -eq $LocalPort)) { return $true }
    }
    if ($recognized) { return $false }
    return $null
}
function Test-OwnedLoopbackListener([int]$OwnerId, [int]$LocalPort = 0) {
    $utility = Join-Path ([Environment]::SystemDirectory) 'netstat.exe'
    try {
        $rows = @(& $utility -ano -p tcp 2>$null)
        if ($LASTEXITCODE -eq 0) {
            $present = Find-OwnedLoopbackListener $rows $OwnerId $LocalPort
            if ($null -ne $present) { return $present }
        }
    } catch { <# Use the typed OS TCP table provider below. #> }
    $listeners = @(Get-NetTCPConnection -OwningProcess $OwnerId -State Listen -LocalAddress '127.0.0.1' -ErrorAction SilentlyContinue)
    if ($LocalPort -gt 0) { $listeners = @($listeners | Where-Object LocalPort -eq $LocalPort) }
    return $listeners.Count -gt 0
}
function Find-LatestHomeResponderPort([string[]]$Rows) {
    $latest = $null
    foreach ($row in $Rows) {
        if ($row -match 'Add service:\s+HomeIpcResponder:(?<port>\d+)\s+\[Home\]') {
            $candidate = [long]$Matches.port
            if ($candidate -gt 0 -and $candidate -le 65535) { $latest = [int]$candidate }
        }
    }
    return $latest
}
function Get-ExactHomeProcesses([string]$Executable) {
    $required = [IO.Path]::GetFullPath($Executable)
    $name = [IO.Path]::GetFileNameWithoutExtension($required)
    return @(Get-Process -Name $name -ErrorAction SilentlyContinue | Where-Object {
        try { $_.Path -and [IO.Path]::GetFullPath($_.Path) -ieq $required } catch { $false }
    })
}
function Test-HomeResponderListener([object[]]$Processes, [int]$LocalPort, [string[]]$Rows) {
    foreach ($homeProcess in $Processes) {
        if ($PSBoundParameters.ContainsKey('Rows')) {
            if (Find-OwnedLoopbackListener $Rows $homeProcess.Id $LocalPort) { return $true }
        } elseif (Test-OwnedLoopbackListener $homeProcess.Id $LocalPort) { return $true }
    }
    return $false
}
function Test-HomeReady([string]$Executable) {
    $log = Join-Path ([IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($Executable))) 'ipcnet\RedIpcnetRegistry.log'
    $rows = @(Get-Content -LiteralPath $log -Tail 512 -ErrorAction SilentlyContinue)
    $port = Find-LatestHomeResponderPort $rows
    if ($null -eq $port) { return $false }
    return Test-HomeResponderListener @(Get-ExactHomeProcesses $Executable) $port
}
if ($MyInvocation.InvocationName -eq '.') { return }
try {
    if ($Action -eq 'home-lookup' -or $Action -eq 'home-wait') {
        if (!$HomePath -or ![IO.Path]::IsPathFullyQualified($HomePath) -or !(Test-Path -LiteralPath $HomePath -PathType Leaf)) { Result 'unavailable' 'home_observation_failed' }
        if ($Action -eq 'home-lookup') {
            if (Test-HomeReady $HomePath) { Result 'ready' $null }
            if (@(Get-ExactHomeProcesses $HomePath).Count -gt 0) { Result 'unavailable' 'home_starting' }
            Result 'unavailable' 'home_not_running'
        }
        $until = [DateTime]::UtcNow.AddSeconds(60)
        $seenHome = $false
        do {
            if (Test-HomeReady $HomePath) { Result 'ready' $null }
            $homes = @(Get-ExactHomeProcesses $HomePath)
            if ($homes.Count -gt 0) { $seenHome = $true }
            if ($seenHome -and $homes.Count -eq 0) { Result 'unavailable' 'home_start_failed' }
            if ($LaunchedPid -gt 0 -and $homes.Count -eq 0 -and !(Get-Process -Id $LaunchedPid -ErrorAction SilentlyContinue)) { Result 'unavailable' 'home_start_failed' }
            Start-Sleep -Milliseconds 250
        } while ([DateTime]::UtcNow -lt $until)
        Result 'unavailable' 'home_not_ready'
    }
    $required = [IO.Path]::GetFullPath($DesignPath)
    $until = [DateTime]::UtcNow.AddSeconds(100)
    $launched = if ($LaunchedPid -gt 0) { Get-Process -Id $LaunchedPid -ErrorAction Stop }
    do {
        $matchesNow = @(Get-Process -Name red_pcb -ErrorAction SilentlyContinue | Where-Object {
            $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -and $_.MainWindowTitle.Replace('/','\') -ieq $required
        })
        if ($matchesNow.Count -gt 1) { Result 'unavailable' 'ambiguous' }
        if ($matchesNow.Count -eq 1) {
            if ($Action -eq 'lookup' -or $Action -eq 'open') { Result 'ready' $null }
            $item=Get-Item -LiteralPath $required -ErrorAction SilentlyContinue
            if ($item -and $item.Length -gt 0) {
                $launched.Refresh()
                if ($launched.HasExited -or $launched.ProcessName -ne 'red_pcb' -or $matchesNow[0].Id -ne $launched.Id -or $launched.MainWindowTitle.Replace('/','\') -ine $required) { Result 'unavailable' 'staging_identity_changed' }
                # The editor displays its title and creates its file before its plugin initialization finishes. Wait for
                # its own IPv4 MCP listener to come up before asking it to exit, never interrupt native startup.
                if (!(Test-OwnedLoopbackListener $launched.Id)) { Start-Sleep -Milliseconds 250; continue }
                $launched.Refresh()
                if ($launched.HasExited -or $launched.MainWindowTitle.Replace('/','\') -ine $required) { Result 'unavailable' 'staging_identity_changed' }
                if (!$launched.CloseMainWindow() -or !$launched.WaitForExit(30000)) { Result 'unavailable' 'staging_close_unconfirmed' }
                $item=Get-Item -LiteralPath $required
                if ($item.Length -gt 0) { Result 'ready' $null }
                Result 'unavailable' 'invalid_file'
            }
        }
        if ($Action -eq 'lookup') { Result 'unavailable' 'not_open' }
        Start-Sleep -Milliseconds 250
    } while ([DateTime]::UtcNow -lt $until)
    Result 'unavailable' 'launch_unconfirmed'
} catch { Result 'unavailable' 'observation_failed' }
