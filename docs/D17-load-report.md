# D-17 | CircleUp load report, 23 December 2026

**Passed with staggered traffic. Simultaneous bursts failed.** The steady run
reached 500 ACTIVE calls across 5,000 accounts. The slowdown under synchronized
traffic needs separate investigation.

## Measurements

| Traffic profile (UTC) | Call starts acknowledged | Confirmed joins | Slowest join | Positions received | Delivery p95 |
|---|---:|---:|---:|---:|---:|
| Simultaneous burst, 10:08 | 74/500 | 44/1,000 | 15.01 s | 500/500 | 15.58 s |
| 90 s ramp, 10:09 | 498/500 | 996/1,000 | 206.62 ms | 500/500 | 4.17 s |
| 120 s ramp, 10:13 | 500/500 | 1,000/1,000 | 139.22 ms | 500/500 | 1.42 s |

The gates require all 500 calls, every join below 2 seconds and location
delivery p95 below 3 seconds. [Run instructions](../tests/load/README.md)
describe the counters, fixture format and timing controls.

- **Burst failed.** 886 of 1,314 call requests failed. PostgreSQL recorded
  120 overlapping open calls including ringing calls. After 74 confirmed ends,
  46 remained pending. The location observer initially had excess iterations
  configured after its first batch. The 500 deliveries were counted before
  those redundant attempts. Later runs used one iteration per observer.
- **90-second ramp failed.** 40 earlier calls were still open at the start.
  Two call starts returned HTTP 409. This is a recovery run with carryover.
  PostgreSQL showed 498 ACTIVE calls during the synchronized location test.
  All 498 ended and the database had zero open calls before the next run.
- **120-second ramp.** PostgreSQL showed 500 ACTIVE calls at 10:15:27 UTC.
  All 6,000 call requests succeeded, including 4,000 status reads and 500 ends.
  Join p95 was 57.81 ms. The location test passed during the overlap.
  All calls were closed at 10:17:50 UTC. The isolated stack, data volumes
  and synthetic token files were removed after testing.

## What the workload measured

Five thousand synthetic accounts registered through Auth. PostgreSQL fixtures
assigned ten distinct members to each of 500 groups. Each k6 worker started
one audio call, sent two concurrent join requests and eight member status
reads, then ended the call after the hold. Join time includes HTTP blocking
and request duration through receipt of LiveKit credentials. No WebRTC clients
connected. The results cover the call API and exclude media quality and first audio.

A subset of those accounts formed 20 additional groups with 25 LIVE share
owners and one separate observer each. Shares were created through Location.
One update per owner was timed from PUT submission to WebSocket receipt.
All profiles used the same 500 shares. The last profile staggered sends over
two seconds. This is a single update cycle, not a soak test.

## Test environment

Grafana k6 1.4.2 ran alongside the services on Docker Desktop (14 logical CPUs,
7.51 GiB shared memory) using a separate Compose project, network, PostgreSQL
and Redis storage. The regular development stack remained running. JVM services
used 256 MiB max heaps and four active processors each. Requests went through
APISIX over TLS. Local image IDs were call `6786930b88b7`, location
`9edc10a06dbf`, group `479a3749c967`, auth `e94f6ba20503`.
These are existing local images with no verified source revision.
The two-group smoke test passed before the burst. Mock results are excluded.
