# Windows PowerShell 7+: follow a local RedEDA design, without touching editor windows or global desktop settings.
[CmdletBinding()]
param(
    [uri]$BaseUrl = 'http://127.0.0.1:3081/',
    [ValidateRange(240,1600)][int]$Width = 400,
    [ValidateRange(100,3000)][int]$PollMs = 300,
    [string]$StopFile,
    [switch]$ListDesigns
)
$ErrorActionPreference = 'Stop'
if (!$IsWindows) { throw 'The RedEDA companion requires Windows and PowerShell 7.' }
if (!$BaseUrl.IsAbsoluteUri -or $BaseUrl.Scheme -ne 'http' -or $BaseUrl.Host -ne '127.0.0.1' -or
    $BaseUrl.UserInfo -or $BaseUrl.Query -or $BaseUrl.Fragment -or $BaseUrl.AbsolutePath -ne '/') { throw 'Supply a loopback server origin without credentials or URL parameters.' }
. "$PSScriptRoot/window-core.ps1"
if (-not ('RededaWindows' -as [type])) { Add-Type -Path "$PSScriptRoot/window-native.cs" }
function Get-DesignWindows {
    $processIds = @(Get-Process -Name red_pcb -ErrorAction SilentlyContinue | ForEach-Object Id)
    if (!$processIds.Count) { return }
    foreach ($handle in [RededaWindows]::ForProcesses([uint32[]]$processIds,$false)) {
        $path = Get-DesignPath ([RededaWindows]::Title($handle))
        if ($path) { [pscustomobject]@{ Handle=$handle; ProcessId=[RededaWindows]::Pid($handle); Path=$path } }
    }
}
if ($ListDesigns) { Get-DesignWindows; return }
$node = (Get-Command node -CommandType Application | Select-Object -First 1).Source
$windows = @{}
$retryAfter = @{}
function Open-Companion($design) {
    $link = [uri](& "$PSScriptRoot/session-url.ps1" -DesignPath $design.Path -BaseUrl $BaseUrl.AbsoluteUri)
    if (!$link.IsAbsoluteUri -or $link.Authority -ne $BaseUrl.Authority -or $link.Scheme -ne $BaseUrl.Scheme -or $link.UserInfo -or
        $link.Query -or $link.AbsolutePath -ne '/' -or $link.Fragment -ine ('#rededaDesign=' + [uri]::EscapeDataString($design.Path.Replace('\','/')))) { throw 'Rejected invalid or non-local design link.' }
    $info = [Diagnostics.ProcessStartInfo]::new($node)
    $info.UseShellExecute = $false
    $info.CreateNoWindow = $true
    $info.RedirectStandardInput = $true
    $info.RedirectStandardOutput = $true
    $info.StandardOutputEncoding = [Text.Encoding]::UTF8
    foreach ($arg in @("$PSScriptRoot/auth-browser.cjs",$link.AbsoluteUri)) { $info.ArgumentList.Add($arg) }
    $process = [Diagnostics.Process]::Start($info)
    try {
        $deadline = [datetime]::UtcNow.AddSeconds(50)
        $read = $process.StandardOutput.ReadLineAsync()
        $meta = $null
        do {
            if ($StopFile -and (Test-Path -LiteralPath $StopFile)) { throw 'Follower stop requested.' }
            if ($process.HasExited) { throw 'Isolated browser exited before its design session was ready. Check companion authorization.' }
            if (!$meta -and $read.IsCompleted) {
                $meta = $read.GetAwaiter().GetResult() | ConvertFrom-Json -ErrorAction Stop
                $baseTitle = [regex]::Escape(([IO.Path]::GetFileName($design.Path)) + ' — RedEDA')
                if (!$meta -or $meta.pid -le 0 -or $meta.title -cnotmatch ("^"+$baseTitle+'\u2063[\u200B\u200C]{128}$')) { throw 'Invalid browser readiness report.' }
            }
            if ($meta) {
                $handle = [RededaWindows]::BoundWindow([uint32]$meta.pid,$meta.title)
                if ($handle -ne [IntPtr]::Zero) { return @{Handle=$handle; BrowserId=[uint32]$meta.pid; VerifiedTitle=$meta.title; Process=$process; Shown=$false; Sized=$false; UserMin=$false; Rect=''} }
            }
            Start-Sleep -Milliseconds 100
        } while ([datetime]::UtcNow -lt $deadline)
        throw 'No unique verified design window appeared.'
    } catch { $process.StandardInput.Close(); $process.Dispose(); throw }
}
function Has-Companion($w) {
    if ($w.Process.HasExited) { return $false }
    $handle = [RededaWindows]::BoundWindow($w.BrowserId,$w.VerifiedTitle)
    if ($handle -eq [IntPtr]::Zero) { return $false }
    if ($handle -ne $w.Handle) { $w.Handle=$handle; $w.Rect=''; $w.Sized=$false }
    return $true
}
function Close-Companion($w) {
    # EOF releases only the transient guest context owned by our helper, never a pre-existing Edge window.
    $w.Process.StandardInput.Close()
    $w.Process.Dispose()
}
$guard = [Threading.Mutex]::new($false,"Local\RededaCompanionFollower-$($BaseUrl.Port)")
$locked = $false
$priorDpi = [IntPtr]::Zero
try {
    try { $locked = $guard.WaitOne(0) } catch [Threading.AbandonedMutexException] { $locked = $true }
    if (!$locked) { throw 'A follower is already active for this local port.' }
    $priorDpi = [RededaWindows]::SetThreadDpiAwarenessContext([IntPtr](-4))
    $activeDesignHandle = [IntPtr]::Zero
    $openOrder = [System.Collections.Generic.List[string]]::new()
    while (!$StopFile -or !(Test-Path -LiteralPath $StopFile)) {
        $designs = @(Get-DesignWindows)
        $fg = [RededaWindows]::GetForegroundWindow(); $root = [RededaWindows]::GetAncestor($fg,3)
        $fgDesign = $designs | Where-Object { $_.Handle -in @($fg,$root) -and ![RededaWindows]::IsIconic($_.Handle) } | Select-Object -First 1

        # Drop companions whose editor closed or whose isolated browser exited.
        foreach ($path in @($windows.Keys)) {
            $w = $windows[$path]
            $owners = @($designs | Where-Object Path -EQ $path)
            if (!(Has-Companion $w) -or !$owners.Count) { Close-Companion $w; $windows.Remove($path); $null = $openOrder.Remove($path) }
        }

        # Create the side window as soon as the design exists and its handoff released the pending lock,
        # without waiting for the user to focus the editor. The controller may already be dispatching work.
        foreach ($d in $designs) {
            if ([RededaWindows]::IsIconic($d.Handle)) { continue }
            $path = $d.Path
            if (!$windows.ContainsKey($path) -and (!$retryAfter.ContainsKey($path) -or $retryAfter[$path] -le [datetime]::UtcNow) -and
                !(Test-ProjectWindowPending $path (Join-Path $env:LOCALAPPDATA 'RedEDA\Companion\pending'))) {
                try {
                    $windows[$path] = Open-Companion $d
                    $retryAfter.Remove($path)
                    if (!$openOrder.Contains($path)) { $openOrder.Add($path) }
                } catch { Write-Warning $_.Exception.Message; $retryAfter[$path] = [datetime]::UtcNow.AddSeconds(30) }
            }
        }

        # The visible side window follows the foreground editor, else the last active one, else the newest open design.
        $active = $null
        if ($fgDesign) { $activeDesignHandle = $fgDesign.Handle; $active = $fgDesign }
        else {
            $active = $designs | Where-Object { $_.Handle -eq $activeDesignHandle -and ![RededaWindows]::IsIconic($_.Handle) } | Select-Object -First 1
            if (!$active) {
                foreach ($p in $openOrder) {
                    $cand = $designs | Where-Object Path -EQ $p | Select-Object -First 1
                    if ($cand -and ![RededaWindows]::IsIconic($cand.Handle)) { $active = $cand }
                }
            }
        }

        foreach ($path in @($windows.Keys)) {
            $w = $windows[$path]
            if (!$active -or $path -ne $active.Path) {
                if ([RededaWindows]::IsWindowVisible($w.Handle)) { $null = [RededaWindows]::ShowWindowAsync($w.Handle,0) }
                $w.Shown = $false; $w.UserMin = $false
                continue
            }
            # Respect a side window the user minimized; do not fight it back open every poll.
            if ([RededaWindows]::IsIconic($w.Handle)) { $w.UserMin = $true; continue }
            $editor = $designs | Where-Object Path -EQ $path | Select-Object -First 1
            $g = [RededaWindows]::Geometry($editor.Handle)
            if (!$g) { continue }
            $a,$m = $g
            $cr = [RededaWindows]::Geometry($w.Handle)
            if (!$w.Sized) {
                $cw = $Width; $ch = [Math]::Clamp($a.Bottom-$a.Top, 1, $m.Bottom-$m.Top)
            } elseif ($cr) {
                $cw = $cr[0].Right-$cr[0].Left; $ch = $cr[0].Bottom-$cr[0].Top
            } else { $cw = $Width; $ch = [Math]::Clamp($a.Bottom-$a.Top, 1, $m.Bottom-$m.Top) }
            $pos = Get-DockedPosition $a.Left $a.Top $a.Right $a.Bottom $m.Left $m.Top $m.Right $m.Bottom $cw $ch
            $key = "$($pos.X),$($pos.Y),$cw,$ch,$($pos.OnScreen)"
            $hidden = ![RededaWindows]::IsWindowVisible($w.Handle)
            if ($hidden -or !$w.Shown -or $w.Rect -ne $key) {
                if ($hidden) { $null = [RededaWindows]::ShowWindowAsync($w.Handle,4) }
                # Show and dock without stealing keyboard focus: a forced SetForegroundWindow from this background
                # follower flashes the taskbar and leaves the guest window's IME unable to switch to Chinese.
                if (!$w.Sized) {
                    if ([RededaWindows]::SetWindowPos($w.Handle,([IntPtr](-1)),$pos.X,$pos.Y,$cw,$ch,0x50)) { $w.Sized=$true; $w.Rect=$key; $w.Shown=$true }
                } else {
                    if ([RededaWindows]::SetWindowPos($w.Handle,([IntPtr](-1)),$pos.X,$pos.Y,0,0,0x51)) { $w.Rect=$key; $w.Shown=$true }
                }
            }
        }
        Start-Sleep -Milliseconds $PollMs
    }
} finally {
    foreach ($w in $windows.Values) { Close-Companion $w }
    if ($priorDpi -ne [IntPtr]::Zero) { $null=[RededaWindows]::SetThreadDpiAwarenessContext($priorDpi) }
    if ($locked) { $guard.ReleaseMutex() }; $guard.Dispose()
}