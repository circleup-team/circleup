# C-19 local checks

Use Docker Desktop, PowerShell and Node 22+. Prepare an isolated CircleUp gateway on localhost port 19443 with Auth and Location running. The plan uses the gateway's host.docker.internal TLS name and a fixed list of anonymous GETs. Do not point the test at a shared deployment. No credentials or Docker socket mount are needed.

## Generate fresh reports

Use a new output directory outside the repository. Supply the actual candidate images (or build from the repository root using the commands below). To compare a locally packaged JAR, use the Dockerfile runtime stage with the packaged JAR as its COPY input. Record the image IDs. Database updates and rebuilds will change findings.

```powershell
$ErrorActionPreference = 'Stop'
$out = (New-Item -ItemType Directory ../c19-evidence).FullName
$trivy = 'aquasec/trivy@sha256:6c905f47039ccead7e05e9c452b9a880e02d5a410d7eb6b70fa71fd9f7f54a36'
$zap = 'ghcr.io/zaproxy/zaproxy@sha256:e9421ba95e28b0a901738be36ef3bc5697844185b839e1ae12ff1089a85821bc'
$cache = (New-Item -ItemType Directory "$out/cache").FullName
foreach ($flag in '--download-db-only','--download-java-db-only') {
  docker run --rm -v "${cache}:/root/.cache/trivy" $trivy image $flag
  if ($LASTEXITCODE) { throw 'Database update failed' }
}
foreach ($app in 'auth','location') {
  docker build -f "services/$app-service/Dockerfile" -t "c19/$app" .
  if ($LASTEXITCODE) { throw 'Image build failed' }
  docker save -o "$out/$app.tar" "c19/$app"
  if ($LASTEXITCODE) { throw 'Archive export failed' }
  docker run --rm --network none -v "${cache}:/root/.cache/trivy" -v "${out}:/out" $trivy image --input "/out/$app.tar" --skip-db-update --skip-java-db-update --offline-scan --parallel 1 --list-all-pkgs --scanners vuln --format json --output "/out/$app.json"
  if ($LASTEXITCODE) { throw 'Image scan failed' }
}
$work = (New-Item -ItemType Directory "$out/zap").FullName
Copy-Item tests/security/c19-passive.yaml "$work/plan.yaml"
docker run --rm -v "${work}:/zap/wrk:rw" $zap zap.sh -Xmx256m -cmd -silent -autorun /zap/wrk/plan.yaml *> "$out/zap.log"
if ($LASTEXITCODE) { throw 'Check the ZAP log for errors and warnings' }
Copy-Item "$work/gateway.json" $out
node tests/security/c19-summary.mjs $out
if ($LASTEXITCODE) { throw 'Evidence incomplete' }
```

The summary checks coverage and prints severity counts. A successful execution can still report findings. Confirm that both application JARs were analyzed, the plan completed without warnings and every response matched expectations. Compare with [the report](../../docs/C19-security-report.md). Review high and critical issues before release. Keep archives and raw reports private and dispose of them after the review.
