# HOME calls this entry without arguments. The hidden worker drains private CLI output.
[CmdletBinding()]
param([switch]$Worker)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path "$PSScriptRoot/../..").Path
$entry = Join-Path $PSScriptRoot 'ensure-native-host.ps1'
$profileDir = Join-Path $env:USERPROFILE '.dsh-redagent'
$receipt = Join-Path $profileDir 'native-web-3081.json'
$node = (Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Path
$cli = Join-Path $root 'apps/cli/src/bin.ts'
$cliArgs = @('--import','tsx/esm',$cli,'web','--port','3081','--no-open')

function Read-Owner {
    if (Test-Path -LiteralPath $receipt) { return [IO.File]::ReadAllText($receipt) | ConvertFrom-Json }
}

function Read-ListenerProcess([int]$number) {
    Get-CimInstance Win32_Process -Filter "ProcessId=$number"
}

function Test-Owner($entryInfo) {
    if (!$entryInfo -or $entryInfo.NativePCB -ne 1 -or $entryInfo.Root -ne $root -or
        $entryInfo.ProfileDir -ne $profileDir -or $entryInfo.Executable -ne $node) { return $false }
    $workerProcess = Get-Process -Id $entryInfo.Id -ErrorAction SilentlyContinue
    if (!$workerProcess -or $workerProcess.StartTime.ToFileTimeUtc().ToString() -ne $entryInfo.Started) { return $false }
    $workerInfo = Read-ListenerProcess $entryInfo.Id
    return $workerInfo.Name -eq 'pwsh.exe' -and $workerInfo.CommandLine.Replace('"','').EndsWith(" -NoProfile -File $entry -Worker", [StringComparison]::OrdinalIgnoreCase)
}

function Get-HostListeners {
    Get-NetTCPConnection -State Listen | Where-Object LocalPort -eq 3081
}

function Test-LoginPage {
    try {
        $response = Invoke-WebRequest -Uri 'http://127.0.0.1:3081/' -NoProxy -SkipHttpErrorCheck -MaximumRedirection 0 -TimeoutSec 3
        return $response.StatusCode -eq 401 -and $response.Content.Contains('id="qr-notice"') -and $response.Content.Contains('RedEDA')
    } catch { return $false }
}

function Start-NativeWorker {
    $info = [Diagnostics.ProcessStartInfo]::new((Join-Path $PSHOME 'pwsh.exe'))
    $info.WorkingDirectory = $root
    $info.UseShellExecute = $false
    $info.CreateNoWindow = $true
    foreach ($arg in @('-NoProfile','-File',$entry,'-Worker')) { $info.ArgumentList.Add($arg) }
    $child = [Diagnostics.Process]::Start($info)
    try {
        $record = [pscustomobject]@{Id=$child.Id; Started=$child.StartTime.ToFileTimeUtc().ToString(); Root=$root; ProfileDir=$profileDir; Executable=$node; NativePCB=1}
        [IO.File]::WriteAllText($receipt, ($record | ConvertTo-Json -Compress))
        return $record
    } finally { $child.Dispose() }
}

function Ensure-Server {
    $record = Read-Owner
    $clock = [Diagnostics.Stopwatch]::StartNew()
    $launched = $false
    do {
        $listeners = @(Get-HostListeners)
        $ours = Test-Owner $record
        if ($listeners.Count) {
            if (!$ours -or $listeners.Count -ne 1 -or $listeners[0].LocalAddress -ne '127.0.0.1') { return 2 }
            $server = Read-ListenerProcess $listeners[0].OwningProcess
            if (!$server -or $server.ParentProcessId -ne $record.Id -or $server.ExecutablePath -ne $node -or
                $server.CommandLine.Replace('"','') -ne "$node $($cliArgs -join ' ')") { return 2 }
            if (Test-LoginPage) {
                $after = @(Get-HostListeners)
                if ($after.Count -eq 1 -and $after[0].LocalAddress -eq '127.0.0.1' -and $after[0].OwningProcess -eq $server.ProcessId) { return 0 }
                return 2
            }
        } elseif (!$ours) {
            if ($launched) { return 3 }
            $record = Start-NativeWorker
            $launched = $true
            continue
        }
        Start-Sleep -Milliseconds 350
    } while ($clock.Elapsed.TotalSeconds -lt 90)
    return 4
}

if ($MyInvocation.InvocationName -eq '.') { return }
try {
    if (!$IsWindows -or !$node) { exit 3 }
    if ($Worker) {
        $env:DSH_HOME = $profileDir
        $env:REDAGENT_NATIVE_PCB = '1'
        $env:REDEDA_HOST_REVISION = $null
        Set-Location -LiteralPath $root
        & $node @cliArgs *> $null
        exit $LASTEXITCODE
    }
    $null = [IO.Directory]::CreateDirectory($profileDir)
    $lock = [Threading.Mutex]::new($false, 'Global\RedAgent.Native.Web.3081')
    try {
        try { $held = $lock.WaitOne(45000) } catch [Threading.AbandonedMutexException] { $held = $true }
        if (!$held) { exit 4 }
        try { $result = Ensure-Server } finally { $lock.ReleaseMutex() }
    } finally { $lock.Dispose() }
    exit $result
} catch { exit 3 }
