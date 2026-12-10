# Run with pwsh -NoProfile -File scripts/rededa-companion/window-test.ps1
$ErrorActionPreference = 'Stop'
if (!(Test-Path "$PSScriptRoot/window-core.ps1")) { throw 'Design matching and placement are not implemented' }
. "$PSScriptRoot/window-core.ps1"
function Assert-Equal($actual, $expected) { if ("$actual" -cne "$expected") { throw "Expected '$expected', got '$actual'" } }
Assert-Equal (Get-DesignPath 'C:/Projects/A B/123.rpcb') 'C:\Projects\A B\123.rpcb'
foreach ($bad in '123.rpcb','C:123.rpcb','\\server\share\123.rpcb','C:\123.rpcb - editor','C:\123.rpcb.exe','https://host/123.rpcb') { Assert-Equal (Get-DesignPath $bad) $null }
Assert-Equal (Get-DesignPath 'C:/Projects/.redagent-pcb-stage-12345678-4321-4321-8321-000000000001/demo.rpcb') $null
Assert-Equal ((Get-CompanionRect 100 50 700 650 0 0 1500 1000 400) -join ',') '700,50,400,600'
Assert-Equal ((Get-CompanionRect -1000 0 -500 600 -1920 0 -300 900 400) -join ',') '-1400,0,400,600'
Assert-Equal ((Get-CompanionRect -8 -8 1928 1088 0 0 1920 1040 400) -join ',') '1520,0,400,1040'
Assert-Equal ((Get-CompanionRect 0 0 600 700 0 0 300 500 400) -join ',') '0,0,300,500'
'PASS: absolute local design paths; placement right, left, overlay and constrained monitor.'
