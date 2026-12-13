# Read-only Windows evidence. The optional tuple describes the client's already-open socket.
param([int]$ServerPort = 0, [int]$ClientPort = 0)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
# Collect listeners and established connections together. Unknown listener formats require the typed OS table.
function Read-LoopbackRows([string[]]$Lines) {
    $rows = [Collections.Generic.List[object]]::new()
    foreach ($line in $Lines) {
        if ($line -notmatch '^\s*TCP\s+127\.0\.0\.1:') { continue }
        if ($line -notmatch '^\s*TCP\s+127\.0\.0\.1:(\d+)\s+(\d+\.\d+\.\d+\.\d+):(\d+)\s+(\S+)\s+(\d+)\s*$') { return $null }
        $local = [int]$Matches[1]
        $remote = $Matches[2]
        $peer = [int]$Matches[3]
        $state = $Matches[4]
        $ownerId = [int]$Matches[5]
        if ($remote -eq '0.0.0.0' -and $peer -eq 0) {
            if ($state -cne 'LISTENING') { return $null }
            $state = 'Listen'
        } elseif ($state -cne 'ESTABLISHED' -or $remote -ne '127.0.0.1') { continue }
        $rows.Add([pscustomobject]@{LocalPort=$local;RemoteAddress=$remote;RemotePort=$peer;State=$state;OwningProcess=$ownerId})
    }
    return $rows
}
if ($MyInvocation.InvocationName -eq '.') { return }
Add-Type @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class PcbDesignWindows {
    delegate bool Visitor(IntPtr hwnd,IntPtr data);
    [DllImport("user32")] static extern bool EnumWindows(Visitor visitor,IntPtr data);
    [DllImport("user32")] static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32")] static extern uint GetWindowThreadProcessId(IntPtr hwnd,out uint pid);
    [DllImport("user32",CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr hwnd,StringBuilder title,int limit);
    public static string[] Titles(uint process) {
        var titles=new List<string>();
        if(!EnumWindows((hwnd,unused)=>{
            uint pid; GetWindowThreadProcessId(hwnd,out pid);
            if(pid==process && IsWindowVisible(hwnd)) {
                var title=new StringBuilder(32768); GetWindowText(hwnd,title,title.Capacity); titles.Add(title.ToString());
            }
            return true;
        },IntPtr.Zero)) throw new InvalidOperationException("Window enumeration failed");
        return titles.ToArray();
    }
}
'@
# Filter by owner and exact numeric loopback binding, not by guessing ports or reading the last log entry.
$tcp = @()
try {
    $lines = @(& (Join-Path ([Environment]::SystemDirectory) 'netstat.exe') -ano -p tcp 2>$null)
    if ($LASTEXITCODE -eq 0) { $tcp = @(Read-LoopbackRows $lines) }
} catch { $tcp = @() }
if (!$tcp) { $tcp = @(Get-NetTCPConnection -LocalAddress '127.0.0.1' -ErrorAction Stop) }
$rows = @(foreach ($process in @(Get-Process -Name red_pcb -ErrorAction SilentlyContinue)) {
    $generation = $process.StartTime.ToUniversalTime().Ticks.ToString()
    $ports = @($tcp | Where-Object { $_.State -eq 'Listen' -and $_.OwningProcess -eq $process.Id } | ForEach-Object { [int]$_.LocalPort })
    foreach ($title in [PcbDesignWindows]::Titles($process.Id)) {
        if ($title -match '^[A-Za-z]:[\\/].+\.rpcb$') {
            [pscustomobject]@{path=$title; pid=$process.Id; generation=$generation; ports=$ports}
        }
    }
})
$owners = @($tcp | Where-Object { $_.State -eq 'Established' -and $_.LocalPort -eq $ServerPort -and $_.RemoteAddress -eq '127.0.0.1' -and $_.RemotePort -eq $ClientPort })
$owner = if($owners.Count -eq 1){[int]$owners[0].OwningProcess}else{0}
ConvertTo-Json -Compress -Depth 4 -InputObject @{rows=$rows; owner=$owner}
