# Run with pwsh -NoProfile -File scripts/rededa-companion/window-test.ps1
$ErrorActionPreference = 'Stop'
if (!(Test-Path "$PSScriptRoot/window-core.ps1")) { throw 'Design matching and placement are not implemented' }
. "$PSScriptRoot/window-core.ps1"
function Assert-Equal($actual, $expected) { if ("$actual" -cne "$expected") { throw "Expected '$expected', got '$actual'" } }
function Assert-Dock($p, $expected) { Assert-Equal "$($p.X),$($p.Y),$($p.OnScreen)" $expected }
Assert-Equal (Get-DesignPath 'C:/Projects/A B/123.rpcb') 'C:\Projects\A B\123.rpcb'
foreach ($bad in '123.rpcb','C:123.rpcb','\\server\share\123.rpcb','C:\123.rpcb - editor','C:\123.rpcb.exe','https://host/123.rpcb') { Assert-Equal (Get-DesignPath $bad) $null }
Assert-Equal (Get-DesignPath 'C:/Projects/.redagent-pcb-stage-12345678-4321-4321-8321-000000000001/demo.rpcb') $null
$temp = New-TemporaryFile
$dir = $null
$originalHome = $env:DSH_HOME
try {
    $env:DSH_HOME = $temp.FullName + '.home'
    $dir = [IO.Directory]::CreateDirectory((Join-Path $env:DSH_HOME 'rededa-routes'))
    $path = 'C:\Repos\EDA_Designs\RedEDADesign\123.rpcb'
    $designId = 'rededa-3e3c22de56e1a2c88a393ee2646566b643f37945a5b5c85e2a8618a37bb3aaed'
    $childId = 'rededa-1c76bce51abb27c92c8f3bafa7b39b468eb6f234f2d58f4d9e68b4bb4b5e565f'
    $file = Join-Path $dir.FullName "$designId.json"
    $legacy = '#rededaDesign=C%3A%2FRepos%2FEDA_Designs%2FRedEDADesign%2F123.rpcb'
    Assert-Equal (Get-DesignFragment $path) $legacy
    $record = @{designId=$designId;childId=$designId;controllerId='controller-A'}
    [IO.File]::WriteAllText($file,($record | ConvertTo-Json))
    Assert-Equal (Get-DesignFragment $path) $legacy
    $record.childId=$childId; $record.controllerId='controller-B'
    [IO.File]::WriteAllText($file,($record | ConvertTo-Json))
    Assert-Equal (Get-DesignFragment $path) ($legacy + '&rededaController=controller-B')
    $pcb = Join-Path $dir.Parent.FullName '样例 & 100%.rpcb'
    [IO.File]::WriteAllText($pcb,'')
    $link = 'http://127.0.0.1:3081/#rededaDesign=' + [uri]::EscapeDataString($pcb.Replace('\','/'))
    Assert-Equal (& "$PSScriptRoot/session-url.ps1" -DesignPath $pcb) $link
    $id = Get-DesignId $pcb
    $child = Get-RededaId "rededa-execution:v1:${id}:controller-B"
    $route = @{designId=$id;childId=$child;controllerId='controller-B'}
    [IO.File]::WriteAllText((Join-Path $dir.FullName "$id.json"),($route | ConvertTo-Json))
    Assert-Equal (& "$PSScriptRoot/session-url.ps1" -DesignPath $pcb) ($link + '&rededaController=controller-B')
    foreach ($bad in @('{', '[]', 'null', ($record | ConvertTo-Json).Replace('controller-B','controller-b'),
        ($record | ConvertTo-Json).Replace($designId,$childId), ($record | ConvertTo-Json).Replace('controller-B','x&token=test'))) {
        [IO.File]::WriteAllText($file,$bad)
        try { Get-DesignFragment $path; throw 'Accepted invalid route' } catch { Assert-Equal $_.Exception.Message 'Invalid RedEDA execution route.' }
    }
} finally {
    $env:DSH_HOME = $originalHome
    if ($dir -and $dir.Parent.FullName -ceq ($temp.FullName + '.home')) { $dir.Parent.Delete($true) }
    $temp.Delete()
}
# Right dock when the right side fits; left dock when only the left fits.
Assert-Dock (Get-DockedPosition 100 50 700 650 0 0 1500 1000 400 600) '700,50,True'
Assert-Dock (Get-DockedPosition 1000 0 1400 600 0 0 1500 900 400 600) '600,0,True'
# Neither side fits: park off the roomier edge, never overlap, never resize the editor.
Assert-Dock (Get-DockedPosition 0 0 1400 800 0 0 1500 900 400 800) '1500,0,False'
Assert-Dock (Get-DockedPosition 100 0 1500 800 0 0 1500 900 400 800) '-400,0,False'
# A maximized editor (shadow bounds beyond the work area) parks off-screen instead of covering the canvas.
Assert-Dock (Get-DockedPosition -8 -8 1928 1088 0 0 1920 1040 400 1040) '1920,0,False'
# Once the editor shrinks enough, the side window returns on-screen at the editor edge.
Assert-Dock (Get-DockedPosition 100 50 700 650 0 0 1500 1000 400 600) '700,50,True'
# Vertical clamp keeps the side window inside the work area even when the editor top is above it.
Assert-Dock (Get-DockedPosition 100 -50 700 650 0 0 1500 1000 400 600) '700,0,True'
'PASS: absolute local design paths, execution routes and invalid routes, docking and vertical clamp.'
