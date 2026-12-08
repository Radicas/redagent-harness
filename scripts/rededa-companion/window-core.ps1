# Cabinet title recognition is deliberately strict: an unrelated title must not select a design session.
function Get-DesignPath([string]$Title) {
    if ($Title -notmatch '^[a-zA-Z]:[\\/][^:\x00-\x1f"<>|?*]+\.rpcb$') { return }
    [IO.Path]::GetFullPath($Title)
}

# Physical pixel coordinates, clamped to this monitor's work area; never resize the editor.
function Get-CompanionRect([int]$Left,[int]$Top,[int]$Right,[int]$Bottom,[int]$WorkLeft,[int]$WorkTop,[int]$WorkRight,[int]$WorkBottom,[int]$Width) {
    $w = [Math]::Min($Width, $WorkRight-$WorkLeft)
    $h = [Math]::Clamp($Bottom-$Top, 1, $WorkBottom-$WorkTop)
    $y = [Math]::Clamp($Top, $WorkTop, $WorkBottom-$h)
    $x = if ($Right+$w -le $WorkRight) { $Right } elseif ($Left-$w -ge $WorkLeft) { $Left-$w } else { $Right-$w }
    [Math]::Clamp($x, $WorkLeft, $WorkRight-$w), $y, $w, $h
}
