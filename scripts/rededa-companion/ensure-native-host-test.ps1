# Offline fixtures only: no live launch or shutdown.
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot/ensure-native-host.ps1"
function Assert-Equal($Actual, $Expected) {
    if ($Actual -cne $Expected) { throw "Expected $Expected; received $Actual." }
}
$owner = [pscustomobject]@{Id=$PID; Started=(Get-Process -Id $PID).StartTime.ToFileTimeUtc().ToString(); Root=$root; ProfileDir=$profileDir; Executable=$node; NativePCB=1}
function Read-ListenerProcess($number) { [pscustomobject]@{Name='pwsh.exe'; CommandLine="pwsh.exe -NoProfile -File `"$entry`" -Worker"} }
Assert-Equal (Test-Owner $owner) $true
$owner.ProfileDir = 'wrong-profile'
Assert-Equal (Test-Owner $owner) $false
$owner.ProfileDir = $profileDir
$owner.NativePCB = 0
Assert-Equal (Test-Owner $owner) $false
$owner.NativePCB = 1
$owner.Id = 170
$owner.Started = '1234'
$server = [pscustomobject]@{ProcessId=180; ParentProcessId=170; ExecutablePath=$node; CommandLine="`"$node`" $($cliArgs -join ' ')"}
function Read-Owner { $owner }
function Test-Owner($entry) { $entry.Started -eq '1234' }
function Get-HostListeners { [pscustomobject]@{LocalAddress='127.0.0.1'; OwningProcess=180} }
function Read-ListenerProcess($number) { $server }
function Test-LoginPage { $true }
function Start-NativeWorker { throw 'Unexpected launch' }
Assert-Equal (Ensure-Server) 0
$server.ParentProcessId = 999
Assert-Equal (Ensure-Server) 2
$server.ParentProcessId = 170
$server.CommandLine = 'node.exe unrelated.js --port 3081 --no-open'
Assert-Equal (Ensure-Server) 2
$server.CommandLine = "$node $($cliArgs -join ' ')"
$owner.Started = '4321'
Assert-Equal (Ensure-Server) 2
$owner.Started = '1234'
function Get-HostListeners { [pscustomobject]@{LocalAddress='0.0.0.0'; OwningProcess=180} }
Assert-Equal (Ensure-Server) 2
function Get-HostListeners { if ($script:launched) { [pscustomobject]@{LocalAddress='127.0.0.1'; OwningProcess=180} } }
function Read-Owner { if ($script:launched) { $owner } }
function Start-NativeWorker { $script:launched++; $owner }
$script:launched = 0
Assert-Equal (Ensure-Server) 0
Assert-Equal (Ensure-Server) 0
Assert-Equal $script:launched 1
$script:checks = 0
function Get-HostListeners {
    $script:checks++
    if ($script:checks -gt 1) { [pscustomobject]@{LocalAddress='127.0.0.1'; OwningProcess=180} }
}
function Start-Sleep { param($Milliseconds) }
Assert-Equal (Ensure-Server) 0
Assert-Equal $script:launched 1
function Get-HostListeners {
    $script:checks++
    [pscustomobject]@{LocalAddress='127.0.0.1'; OwningProcess=($script:checks -eq 1 ? 180 : 181)}
}
$script:checks = 0
Assert-Equal (Ensure-Server) 2
Write-Output 'Native host offline checks passed.'
