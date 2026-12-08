# Emits only the non-secret loopback URL. Authentication belongs to the browser profile.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$DesignPath,
    [uri]$BaseUrl = 'http://127.0.0.1:3081/'
)
$ErrorActionPreference = 'Stop'
if (-not $BaseUrl.IsAbsoluteUri -or $BaseUrl.Scheme -notin @('http','https') -or
    $BaseUrl.DnsSafeHost -notin @('127.0.0.1','localhost','::1','[::1]') -or
    $BaseUrl.UserInfo -or $BaseUrl.Query -or $BaseUrl.Fragment) {
    throw 'Expected a loopback HTTP(S) URL without credentials, query, or fragment.'
}
$design = Get-Item -LiteralPath $DesignPath -ErrorAction Stop
if ($design -isnot [System.IO.FileInfo] -or $design.Extension -ine '.rpcb' -or $design.FullName -notmatch '^[A-Za-z]:\\') {
    throw 'Expected an existing local .rpcb file.'
}
$path = $design.FullName.Replace('\','/')
$BaseUrl.AbsoluteUri + '#rededaDesign=' + [uri]::EscapeDataString($path)
