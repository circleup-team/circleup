# D-17 load report

**CircleUp capacity remains unverified.** No isolated deployment with prepared
accounts and active shares was supplied. The following results validate the
[load scripts](../tests/load/README.md) only.

## Generator validation on 2026-12-23

Grafana k6 1.4.2 and a temporary Node 22 Alpine mock shared an isolated Docker
network namespace with external networking disabled. The mock returned synthetic
call responses and forwarded position timestamps to a WebSocket observer.
The two workloads ran separately. No gateway, database or LiveKit was involved.

| Measurement | Mock result | CircleUp acceptance criterion |
|---|---:|---|
| Call workload | 500 workers, 5,000 dummy identities | 500 simultaneous calls across 5,000 distinct accounts |
| Call requests | 500 starts, 1,000 joins, 4,000 reads, 500 ends | All 6,000 successful |
| Join API latency | p95 339.16 ms, max 393.28 ms | Every join under 2,000 ms |
| Positions | 500 accepted, 500 delivered | All 500 accepted and delivered |
| Position delivery | p95 170 ms | p95 under 3,000 ms |

Join latency measures request blocking plus HTTP duration through receipt of
room credentials. It excludes WebRTC connection and first audio. The workload
uses two participants and eight observers per group. A successful start count
alone cannot establish peak concurrency.

## Outstanding deployment run

Record the revision, gateway and service limits, host resources, run window,
peak active calls, both k6 summaries and cleanup outcome. Mark the deployment
as passing only if the measured peak and all thresholds above are satisfied.
