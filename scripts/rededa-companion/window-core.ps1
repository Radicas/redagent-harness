# Cabinet title recognition is deliberately strict: an unrelated title must not select a design session.
function Get-DesignPath([string]$Title) {
    if ($Title -notmatch '^[a-zA-Z]:[\\/][^:\x00-\x1f"<>|?*]+\.rpcb$') { return }
    # The controller creates a genuine blank PCB in a private staging directory before exclusive publication.
    if ($Title -match '[\\/]\.redagent-pcb-stage-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}[\\/]') { return }
    [IO.Path]::GetFullPath($Title)
}

# Match the stable rededa-design:v1 identity; the marker only defers launch and never grants access.
function Test-ProjectWindowPending([string]$DesignPath, [string]$Directory) {
    $key = 'rededa-design:v1:' + $DesignPath.Replace('\','/').ToLowerInvariant()
    $hex = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($key))).ToLowerInvariant()
    Test-Path -LiteralPath (Join-Path $Directory "rededa-$hex.lock") -PathType Leaf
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
