# TC-LOC-06 delivery benchmark

## Method

One k6 1.3.0 process connects a separate observer over WSS, then 500 virtual users
each send one position via HTTPS to APISIX. The timer starts before the PUT and
ends at the observer. It includes connection setup for the PUT, gateway queuing,
authorization, location processing, Redis and WebSocket delivery. The observer
counts the first matching position per expected share. Each run requires
500 accepted writes, 500 distinct deliveries, one successful upgrade, no failed HTTP
requests and p95 strictly below 3000 ms. A failed run stays in the table even when
the observed subset is fast.

The test uses the C-18 branch with the WebSocket changes in this commit. The local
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
   `node tests/load/location-gateway.mjs ../c18-perf-gateway fast`. The destination
   must be new. Mount its config.yaml and apisix.yaml read-only in place of the two
   APISIX config files for this lab only. Leave the entry point and certificates intact.
   The profiles use a 512-entry forward-auth connection pool. They do not cache
   authorization decisions. The position-only queue admits a burst of 500.
   Requests above the queue capacity can receive 429. Do not apply these settings
   to a shared deployment without separate capacity testing.
3. Small uses two workers and 225 requests/s, Medium four and 220/s, Fast two and
   300/s. The gateway used the same number of CPUs as workers. Each JVM used
   `-XX:ActiveProcessorCount=2 -XX:+UseSerialGC -Xmx128m -XX:TieredStopAtLevel=1 -Xss512k`
   with Netty direct arenas 2, maxOrder 7 and Tomcat max threads 24, accept count 600.
4. Prepare the [500 owner fixtures](C12-location.md#tc-loc-06). Use fresh tokens and
   verify that all 500 shares are active. Set BASE, GROUP_ID, VIEWER_TOKEN and
   OWNERS_FILE and trust the development CA in the load generator. Keep all
   tokens out of Git and logs.
5. Run `k6 run --summary-trend-stats 'avg,med,p(90),p(95),p(99),max' tests/load/location.js`
   repeatedly with a fresh process each time. Keep PRECONNECT unset for the original burst.
   The second and third profile series used 180 preliminary position writes to
   exercise the restarted gateway before the first measured run. No k6 PUT
   is excluded from the reported runs.
6. For the separate active-client check, set `PRECONNECT=1`. Each sender first
   retrieves its own shares over HTTPS. Only the preparation GETs are staggered.
   All 500 measured PUTs use one common start deadline. A failed GET or a missed
   deadline fails the run. There are 1,000 HTTP requests in this profile.

## Measurements

Values are rounded by k6. Runs use one observer, so this does not establish
capacity for 500 simultaneous viewers. Independent cold starts, sustained traffic
and deployment on different hardware can give different results.

## Result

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
