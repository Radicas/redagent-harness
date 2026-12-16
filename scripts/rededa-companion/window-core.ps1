# Cabinet title recognition is deliberately strict: an unrelated title must not select a design session.
function Get-DesignPath([string]$Title) {
    if ($Title -notmatch '^[a-zA-Z]:[\\/][^:\x00-\x1f"<>|?*]+\.rpcb$') { return }
    # The controller creates a genuine blank PCB in a private staging directory before exclusive publication.
    if ($Title -match '[\\/]\.redagent-pcb-stage-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}[\\/]') { return }
    [IO.Path]::GetFullPath($Title)
}

function Get-RededaId([string]$key) {
    $hex = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($key))).ToLowerInvariant()
    "rededa-$hex"
}

function Get-DesignId([string]$DesignPath) {
    Get-RededaId ('rededa-design:v1:' + $DesignPath.Replace('\','/').ToLowerInvariant())
}

# A missing route supports older hosts. An unreadable or inconsistent route must never select the original session.
function Get-DesignFragment([string]$DesignPath) {
    $fragment = '#rededaDesign=' + [uri]::EscapeDataString($DesignPath.Replace('\','/'))
    $designId = Get-DesignId $DesignPath
    $profileRoot = if ($env:DSH_HOME) { $env:DSH_HOME } else { Join-Path $env:USERPROFILE '.dsh-redagent' }
    $file = Join-Path $profileRoot "rededa-routes/$designId.json"
    try {
        $text = [IO.File]::ReadAllText($file)
    } catch [IO.FileNotFoundException], [IO.DirectoryNotFoundException] { return $fragment }
    catch { throw 'Invalid RedEDA execution route.' }
    $doc = $null
    try {
        $doc = [Text.Json.JsonDocument]::Parse($text, [Text.Json.JsonDocumentOptions]::new())
        $route = $doc.RootElement
        $controllerId = $route.GetProperty('controllerId').GetString()
        $childId = $route.GetProperty('childId').GetString()
        if ($route.GetProperty('designId').GetString() -cne $designId -or $controllerId -cnotmatch '\A[A-Za-z0-9_-]{1,128}\z') { throw 'Invalid route fields.' }
        if ($childId -ceq $designId) { return $fragment }
        if ($childId -cne (Get-RededaId "rededa-execution:v1:${designId}:${controllerId}")) { throw 'Unexpected child.' }
        $fragment + '&rededaController=' + [uri]::EscapeDataString($controllerId)
    } catch { throw 'Invalid RedEDA execution route.' }
    finally { if ($doc) { $doc.Dispose() } }
}

# The marker only defers launch and never grants access.
function Test-ProjectWindowPending([string]$DesignPath, [string]$Directory) {
    Test-Path -LiteralPath (Join-Path $Directory "$(Get-DesignId $DesignPath).lock") -PathType Leaf
}

# Dock the side window fully outside the editor, never overlapping it and never resizing the editor.
# When neither side has room at the side window's current width, park it just off the roomier screen
# edge; it returns on-screen once the editor moves or shrinks enough. The caller keeps the user's size.
function Get-DockedPosition([int]$Left,[int]$Top,[int]$Right,[int]$Bottom,[int]$WorkLeft,[int]$WorkTop,[int]$WorkRight,[int]$WorkBottom,[int]$Width,[int]$Height) {
    $y = [Math]::Clamp($Top, $WorkTop, [Math]::Max($WorkTop, $WorkBottom-$Height))
    $rightSpace = $WorkRight-$Right
    $leftSpace = $Left-$WorkLeft
    if ($rightSpace -ge $Width) { return @{ X=$Right; Y=$y; OnScreen=$true } }
    if ($leftSpace -ge $Width) { return @{ X=$Left-$Width; Y=$y; OnScreen=$true } }
    if ($rightSpace -ge $leftSpace) { return @{ X=$WorkRight; Y=$y; OnScreen=$false } }
    return @{ X=$WorkLeft-$Width; Y=$y; OnScreen=$false }
}
