# TC-LOC-06 delivery benchmark

## Combined C-13 and C-18 verification on external power

All ten measured bursts passed on the warmed combined build `be71a80`
with external power. Each used 500 synthetic owners and one WSS observer.
The service code is identical to the code in this branch. The workload was
renamed to `tests/load/c18-location.js` to preserve Person D's separate D-17
workload. The threshold remains strictly below 3 seconds at p95 with
500 accepted and 500 delivered, one observer and zero HTTP errors per burst.

Each count below is both accepted and received. The first series began on
battery and transitioned to external power. It failed twice. A second series with the original three slots per worker ran entirely on external power. It delivered all 5,000 positions with no HTTP failures but missed p95 on run ten. Its p95 values were 2.58s, 2.37s, 2.12s, 2.3s, 2.58s, 2.54s, 2.2s, 2.04s, 1.95s, 3.07s. The final AC series in the table used **four slots per worker** on four APISIX workers and repeated the warm-up after gateway recreation. The server-side wait limit stayed at three seconds. Runs 1-7 use new connections, 8-10
preconnect. No failed runs were replaced.

| Run | First count | HTTP errors | First p95 | Result | AC count | HTTP errors | AC p95 | Result |
|---:|---:|---:|---:|---|---:|---:|---:|---|
| 1 | 500 | 0 | 3.43s | Fail | 500 | 0 | 2.8s | Pass |
| 2 | 446 | 54 | 4.39s | Fail | 500 | 0 | 2.11s | Pass |
| 3 | 500 | 0 | 2.52s | Pass | 500 | 0 | 2.21s | Pass |
| 4 | 500 | 0 | 2.47s | Pass | 500 | 0 | 2.24s | Pass |
| 5 | 500 | 0 | 2.28s | Pass | 500 | 0 | 2.11s | Pass |
| 6 | 500 | 0 | 2.73s | Pass | 500 | 0 | 2.27s | Pass |
| 7 | 500 | 0 | 2.24s | Pass | 500 | 0 | 2.18s | Pass |
| 8 | 500 | 0 | 1.88s | Pass | 500 | 0 | 1.83s | Pass |
| 9 | 500 | 0 | 2.21s | Pass | 500 | 0 | 2.24s | Pass |
| 10 | 500 | 0 | 1.93s | Pass | 500 | 0 | 1.81s | Pass |

The isolated gateway limits in-flight position requests. It does not change
the deployed gateway. These results depend on available CPU and service warm-up.
They do not establish the same capacity on battery or on the default stack.
A discarded Java tiered-compilation experiment with two diagnostic bursts
accepted only 180 and 71 writes. The first overlapped a scanner database download.
We reverted that experiment before both series.

### Warm-up and repeatability

Follow the setup below, including separate CPU sets. Use an isolated gateway at
https://localhost:19443 and Node 22+. Start on external power, finish unrelated
builds and scans, and keep the same resources throughout. Warm up only the
disposable synthetic shares. The warm-up writes three rounds of 500 positions
with distinct coordinates, checks every acceptance, and waits past the
two-second update interval. It runs before the observer starts. It does not
enter the latency calculation. Use fresh credentials and a shell without
preexisting GROUP_ID or VIEWER_TOKEN values.

```powershell
$env:NODE_EXTRA_CA_CERTS = (Resolve-Path ../ca.crt).Path
$env:OWNERS_FILE = (Resolve-Path ../owners.json).Path
node --env-file=../observer.env tests/load/warm-location.mjs
if ($LASTEXITCODE) { throw 'Warm-up failed' }
./tests/load/run-location-series.ps1 -OwnersFile ../owners.json -ObserverEnv ../observer.env -CaFile ../ca.crt -Network c18-perf_default -GeneratorCpus '4-7'
```

## Earlier C-13 map integration check on battery

This worktree combines C-18 commit `fd4351d` with the map functionality from
`df5765e` while retaining the current StopUserShares RPC. The C-18 checkout
alone returned 404 on the group map. Both live gateway tests passed with
the map present, including marker visibility before and after expiry.

Only one of ten bursts passed on this combined stack. The laptop was on
battery during these trials. Windows reported reduced CPU performance.
Both the service build and machine conditions differed from the C-18 run,
so the measurements cannot isolate the cause. The first three runs had
gateway queue timeouts. Runs 4-9 delivered all updates but missed the p95
limit. Runs 8-10 used preconnected senders. The same runner and thresholds
were used throughout.

| Run | Accepted | Received | HTTP failures | p95 | Result |
|---:|---:|---:|---:|---:|---|
| 1 | 250 | 250 | 250 | 5.48s | Fail |
| 2 | 383 | 383 | 117 | 4.81s | Fail |
| 3 | 460 | 460 | 40 | 4.69s | Fail |
| 4 | 500 | 500 | 0 | 4.44s | Fail |
| 5 | 500 | 500 | 0 | 4s | Fail |
| 6 | 500 | 500 | 0 | 4s | Fail |
| 7 | 500 | 500 | 0 | 3.76s | Fail |
| 8 | 500 | 500 | 0 | 3.37s | Fail |
| 9 | 500 | 500 | 0 | 3.32s | Fail |
| 10 | 500 | 500 | 0 | 2.99s | Pass |

## C-18 validation before map integration

All ten runs passed with the bounded gateway and separate CPU sets for APISIX
and k6. Each run used 500 distinct senders and one observer. All 5,000 writes
were accepted and delivered with zero HTTP failures. Run p95 ranged from
1.93 to 2.70 seconds. These are burst measurements with warm services.
They do not establish sustained throughput, cold-start performance or performance
on the shared gateway. The gateway profile is opt-in.

The location service now reads all matching rule scopes in one transactional
query. The earlier bounded profile used four workers. Each admitted three concurrent
position PUTs and waited up to three seconds for a slot before returning 503.
Queue time counts toward the original latency threshold. The location route
reuses up to 16 idle forward-auth connections per worker. Every request still
requires authorization. A separate check returned 401 for all 24 unauthenticated
PUTs followed by 200 for an authorized PUT.

Both series below used this profile and pinned APISIX to CPUs 0-3. Leaving
k6 unrestricted produced one latency failure. Pinning k6 to CPUs 4-7 kept
the load generator off the gateway CPUs. All 20 runs met all delivery counts
and had no HTTP failures.

| Run | Sender connections | Unrestricted k6 p95 | Separate CPUs p95 |
|---:|---|---:|---:|
| 1 | Fresh | 2.85s | 2.25s |
| 2 | Fresh | 2.23s | 2.42s |
| 3 | Fresh | 2.62s | 2.68s |
| 4 | Fresh | 2.42s | 2.49s |
| 5 | Fresh | 3.36s (fail) | 2.7s |
| 6 | Fresh | 2.14s | 2.65s |
| 7 | Fresh | 2.25s | 2.13s |
| 8 | Preconnected | 2.55s | 2.08s |
| 9 | Preconnected | 2s | 1.93s |
| 10 | Preconnected | 1.89s | 2.37s |

Earlier tuning runs with two workers and eight slots per worker measured
3.63, 3.63 and 3.18 seconds. Initial four-worker trials measured 3.28, 2.19
and 2.30 seconds. The table reports the two complete ten-run series.

## Method

One k6 1.3.0 process connects a separate observer over WSS, then 500 virtual users
each send one position via HTTPS to APISIX. The timer starts before the PUT and
ends at the observer. It includes connection setup for the PUT, gateway queuing,
authorization, location processing, Redis and WebSocket delivery. The observer
counts the first matching position per expected share. Each run requires
500 accepted writes, 500 distinct deliveries, one successful upgrade, no failed HTTP
requests and p95 strictly below 3000 ms. A failed run stays in the table even when
the observed subset is fast.

The test uses the C-18 branch with the WebSocket changes from 0e8cb19. The local
Docker engine reported eight CPUs and 1.92 GiB of memory. APISIX 3.9.1, Auth,
Group, Location, PostgreSQL 16, Redis 7 and k6 ran on the same machine.
The services ran the locally packaged Java 21 jars. API registration and login
created synthetic identities. Membership for this isolated group was seeded in
PostgreSQL and its membership cache invalidated before opening the LIVE shares.
Share creation, access checks, group membership RPCs, Redis publication and
delivery ran through the real services. No mocked transport was used.

## Reproduction

1. Build the service jars from the repository root with
   `mvn -B -pl services/auth-service,services/group-service,services/location-service -am package`.
   Use a disposable stack with the standard service DNS names and development mTLS
   certificates. The CP1-only stack lacks Location. No map endpoint is needed.
2. Generate separate gateway files with
   `node tests/load/location-gateway.mjs ../c18-perf-gateway bounded`. The destination
   must be new. Mount its config.yaml and apisix.yaml read-only in place of the two
   APISIX config files for this lab only. Leave the entry point and certificates intact.
3. Set APISIX Compose `cpuset` to `"0-3"` on the eight-CPU engine. Each JVM used
   `-XX:ActiveProcessorCount=2 -XX:+UseSerialGC -Xmx128m -XX:TieredStopAtLevel=1 -Xss512k`
   with Netty direct arenas 2, maxOrder 7 and Tomcat max threads 24, accept count 600.
4. Prepare the [500 owner fixtures](C12-location.md#tc-loc-06). Use fresh tokens and
   verify that all 500 shares are active. Set BASE, GROUP_ID, VIEWER_TOKEN and
   OWNERS_FILE and trust the development CA in the load generator. Keep all
   tokens out of Git and logs.
5. With the stack warm, create a private observer.env with GROUP_ID and
   VIEWER_TOKEN on separate KEY=value lines. Run from the repository root,
   substituting the actual paths and network. The runner starts a new k6
   container for every burst and fails if any run misses a threshold.

   ```powershell
   ./tests/load/run-location-series.ps1 -OwnersFile ../owners.json -ObserverEnv ../observer.env -CaFile ../ca.crt -Network c18-perf_default -GeneratorCpus '4-7'
   ```

6. Runs 1-7 use fresh connections. Runs 8-10 set `PRECONNECT=1`. Each sender first
   retrieves its own shares over HTTPS. Only the preparation GETs are staggered.
   All 500 measured PUTs use one common start deadline. A failed GET or a missed
   deadline fails the run. There are 1,000 HTTP requests in this profile.

## Limits

Values are rounded by k6. Runs use one observer, so this does not establish
capacity for 500 simultaneous viewers. Independent cold starts, sustained traffic
and deployment on different hardware can give different results.

## Historical comparison before the bounded profile

The earlier Small, Medium and Fast profiles used fixed rates of 225, 220
and 300 requests/s respectively, two, four and two workers, and a 512-entry
forward-auth connection pool. The second and third profiles used 180 preliminary
writes before measurement. No measured PUTs were excluded.

The initial unmodified run accepted and delivered all 500 positions at 14.42 s p95.
A repeat lost 454 requests to forward-auth timeouts. These two baselines preceded
the changes and the controlled profile comparisons below. A long interruption
expired the original fixtures. All 501 accounts signed in again and the owners
started 500 fresh shares for the comparison.

The following 25 runs used the revised service. The Fast profile delivered every
position across seven original bursts. Runs 3–6 passed consecutively, but
runs 1, 2 and 7 missed the latency target. The separate Fast preconnected
series passed three of four. There is no guaranteed sub-three-second p95 on
this machine. The queue settings are opt-in, not a change to the deployed gateway.

| Profile | Run | Accepted | Received | HTTP failures | p95 | Result |
|---|---:|---:|---:|---:|---:|---|
| Small | 1 | 146 | 146 | 354 | 3.1s | Fail |
| Small | 2 | 500 | 500 | 0 | 4.47s | Fail |
| Small | 3 | 500 | 500 | 0 | 2.53s | Pass |
| Small | 4 | 500 | 500 | 0 | 2.32s | Pass |
| Small | 5 | 500 | 500 | 0 | 2.53s | Pass |
| Small | 6 | 500 | 500 | 0 | 3.4s | Fail |
| Small | 7 | 500 | 500 | 0 | 2.53s | Pass |
| Medium | 1 | 500 | 500 | 0 | 7.25s | Fail |
| Medium | 2 | 500 | 500 | 0 | 3.64s | Fail |
| Medium | 3 | 500 | 500 | 0 | 2.96s | Pass |
| Medium | 4 | 500 | 500 | 0 | 3.39s | Fail |
| Medium | 5 | 500 | 500 | 0 | 3.11s | Fail |
| Medium | 6 | 500 | 500 | 0 | 3.13s | Fail |
| Medium | 7 | 500 | 500 | 0 | 3.1s | Fail |
| Fast | 1 | 500 | 500 | 0 | 6.59s | Fail |
| Fast | 2 | 500 | 500 | 0 | 4.27s | Fail |
| Fast | 3 | 500 | 500 | 0 | 2.61s | Pass |
| Fast | 4 | 500 | 500 | 0 | 2.5s | Pass |
| Fast | 5 | 500 | 500 | 0 | 2.14s | Pass |
| Fast | 6 | 500 | 500 | 0 | 2.33s | Pass |
| Fast | 7 | 500 | 500 | 0 | 3.27s | Fail |
| Fast preconnected | 1 | 500 | 500 | 0 | 2.04s | Pass |
| Fast preconnected | 2 | 500 | 500 | 0 | 3.48s | Fail |
| Fast preconnected | 3 | 500 | 500 | 0 | 1.95s | Pass |
| Fast preconnected | 4 | 500 | 500 | 0 | 2.02s | Pass |
