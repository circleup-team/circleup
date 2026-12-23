# Run against a disposable stack only. All thresholds are evaluated for every burst.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$OwnersFile,
    [Parameter(Mandatory)][string]$ObserverEnv,
    [Parameter(Mandatory)][string]$CaFile,
    [Parameter(Mandatory)][string]$Network,
    [string]$GeneratorCpus = '4-7'
)

$ErrorActionPreference = 'Stop'
$owners = (Resolve-Path -LiteralPath $OwnersFile).Path
$observer = (Resolve-Path -LiteralPath $ObserverEnv).Path
$ca = (Resolve-Path -LiteralPath $CaFile).Path
foreach ($file in $owners, $observer, $ca) {
    if (!(Test-Path -LiteralPath $file -PathType Leaf)) { throw "Expected a fixture file at $file" }
}
$failed = @()
foreach ($run in 1..10) {
    $preconnect = if ($run -gt 7) { '1' } else { '0' }
    Write-Output "Run $run of 10 (PRECONNECT=$preconnect)"
    $options = @(
        'run', '--rm', '--network', $Network, '--cpuset-cpus', $GeneratorCpus
        '--env-file', $observer, '-e', "PRECONNECT=$preconnect", '-e', 'BASE=https://apisix:9443'
        '-e', 'OWNERS_FILE=/data/owners.json', '-e', 'SSL_CERT_FILE=/data/ca.crt'
        '-e', 'GOMEMLIMIT=350MiB', '-e', 'GOMAXPROCS=3'
        '--mount', "type=bind,source=$PSScriptRoot,target=/suite,readonly"
        '--mount', "type=bind,source=$owners,target=/data/owners.json,readonly"
        '--mount', "type=bind,source=$ca,target=/data/ca.crt,readonly"
        'grafana/k6:1.3.0', 'run', '-q', '--summary-trend-stats', 'avg,med,p(90),p(95),p(99),max'
        '/suite/c18-location.js'
    )
    docker @options
    if ($LASTEXITCODE -ne 0) { $failed += $run }
}
if ($failed.Count) { throw "Failed k6 runs $($failed -join ', ')" }
