# Run in a PowerShell 7 console. The standard Web instance must already be running.
[CmdletBinding()]
param(
  [ValidateRange(1,65535)][int]$Port = 3081,
  [string]$StopFile,
  [switch]$Authorize
)
$ErrorActionPreference = 'Stop'
if (-not $IsWindows) { throw 'The RedEDA companion requires Windows and PowerShell 7.' }
if ($Authorize) {
  $secret = Read-Host 'RedAgent launch token (hidden)' -AsSecureString
  $env:REDEDA_COMPANION_TOKEN = [Net.NetworkCredential]::new('', $secret).Password
}
try {
  & "$PSScriptRoot/window-follow.ps1" -BaseUrl "http://127.0.0.1:$Port/" -StopFile $StopFile
} finally {
  if ($Authorize) { Remove-Item Env:REDEDA_COMPANION_TOKEN -ErrorAction SilentlyContinue; $secret.Dispose() }
}
