# Read matching RedPCB windows. Only the exact process launched for a private staging design may be asked to close.
param([ValidateSet('lookup','open','prepare')][string]$Action, [string]$DesignPath, [int]$LaunchedPid = 0)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
function Result($status,$reason) { @{status=$status;reason=$reason;designPath=$DesignPath} | ConvertTo-Json -Compress; exit }
# Return null on an unrecognized/localized table, so the caller retains the typed Windows provider as fallback.
function Find-OwnedLoopbackListener([string[]]$Rows, [int]$OwnerId) {
    $recognized = $false
    foreach ($row in $Rows) {
        if ($row -notmatch '^\s*TCP\s+(?<local>\d+\.\d+\.\d+\.\d+):(?<port>\d+)\s+0\.0\.0\.0:0\s+LISTENING\s+(?<owner>\d+)\s*$') { continue }
        $recognized = $true
        if ($Matches.local -ceq '127.0.0.1' -and [long]$Matches.port -gt 0 -and [long]$Matches.port -le 65535 -and [long]$Matches.owner -eq $OwnerId) { return $true }
    }
    if ($recognized) { return $false }
    return $null
}
function Test-OwnedLoopbackListener([int]$OwnerId) {
    $utility = Join-Path ([Environment]::SystemDirectory) 'netstat.exe'
    try {
        $rows = @(& $utility -ano -p tcp 2>$null)
        if ($LASTEXITCODE -eq 0) {
            $present = Find-OwnedLoopbackListener $rows $OwnerId
            if ($null -ne $present) { return $present }
        }
    } catch { <# Use the typed OS TCP table provider below. #> }
    return @(Get-NetTCPConnection -OwningProcess $OwnerId -State Listen -LocalAddress '127.0.0.1' -ErrorAction SilentlyContinue).Count -gt 0
}
if ($MyInvocation.InvocationName -eq '.') { return }
try {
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
