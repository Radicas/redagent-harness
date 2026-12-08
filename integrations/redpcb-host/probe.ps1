# Read-only Windows evidence. The optional tuple describes the client's already-open socket.
param([int]$ServerPort = 0, [int]$ClientPort = 0)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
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
$tcp = @(Get-NetTCPConnection -LocalAddress '127.0.0.1' -ErrorAction Stop)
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
