# C-19 • Security report

**Decision — remediation required.** Both scanned service images contain the same critical and high dependency findings. The gateway passed the seven expected response checks. Passive analysis also reported two low-risk header issues. Scan completion does not clear the images for release.

## Scope and provenance

Person C assessed Auth and Location on 23 December 2026 (local workstation date). The test used disposable CircleUp data, APISIX 3.9.1 on loopback port 19443, the bounded location profile, development certificates and the combined C-18/C-13 build `be71a80`. The Auth JAR came from the C-18 checkout, with unchanged Auth sources. We packaged the JARs using each Dockerfile's runtime stage on Ubuntu 22.04 with Java 21. The local gateway exercised those JARs on a shared Java runtime. The scan archives are separate packaging of the applications, not registry releases. Rebuild and rescan the exact deployment images before promotion. Other teams' images remain outside this assessment.

## Image evidence

Trivy 0.77.0 scanned OS packages and Java libraries from Docker saves offline. The vulnerability database was updated at 13:12 UTC and Java database at 00:58 UTC on 23 December. Counts are package/advisory matches per image. They include unfixed findings. The two rows share dependencies, so summing them does not give unique advisories.

| Image | Layer | Critical | High | Medium | Low |
| --- | --- | ---: | ---: | ---: | ---: |
| Auth | Ubuntu | 0 | 0 | 77 | 22 |
| Auth | Java | 1 | 1 | 0 | 0 |
| Location | Ubuntu | 0 | 0 | 77 | 22 |
| Location | Java | 1 | 1 | 0 | 0 |

| Priority | Trivy advisory | Component in both JARs | Follow-up for service maintainers |
| --- | --- | --- | --- |
| Critical | CVE-2026-118028 | tomcat-embed-core 11.0.27 | Use a compatible Spring Boot dependency set with Tomcat 11.0.29 or a later patched 11.x. Keep Tomcat modules aligned. |
| High | CVE-2026-102554 | Guava 33.6.0-android | Resolve the transitive dependency to a compatible patched release. Trivy lists 33.7.2-android. |
| Medium and low | Ubuntu package matches | 99 per image | Refresh the runtime base and rebuild. Trivy supplied fixes for 34 medium and two low matches per image. Track the remaining 63 and rescan after distribution updates. |

These are scanner matches. Neither reachability nor exploitation was established. Verify the dependency tree, rerun authentication, gRPC, map and load tests and require zero unresolved critical/high matches or a documented release-owner decision. The repository filesystem check in `.github/workflows/security.yml` has a different scope.

## Gateway evidence

ZAP 2.17.1 ran the [passive plan](../tests/security/c19-passive.yaml) against the local gateway. All seven GETs met their expected statuses. The public key returned 200. The user profile, effective auth rules, admin users, effective location rules, personal shares and admin location rules each returned 401 without credentials. This covers anonymous requests only. There was no crawling, active scanning, authenticated authorization assessment or production traffic.

| ZAP rule | Severity | Evidence | Recommended verification |
| --- | --- | --- | --- |
| 10036 Server version header | Low | Five instances on public key, admin users, admin location rules, auth rules and personal shares | Gateway owner should suppress version information on normal and error responses and repeat the plan. |
| 10035 Missing HSTS | Low | Five instances on user profile, admin users, admin location rules, auth rules and personal shares | Evaluate HSTS on the production HTTPS hostname after confirming certificate and subdomain readiness. Verify the deployment separately. |

Counts refer to reported instances. Missing alerts on other routes do not prove a control. The initial single-label Docker hostname failed TLS negotiation. The successful scan used the configured host.docker.internal name through Docker Desktop.

## Reproduction and evidence

Run [the security checks](../tests/security/README.md) against an isolated deployment. The [sanitized inventory](../tests/security/c19-findings.json) records image IDs, report hashes, component versions, package findings and alert counts. Raw scanner reports stay outside Git. Compare results using the [STRIDE model](C20-threat-model.md) and repeat after fixes.
