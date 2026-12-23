# C-18 • Auth and location verification

Run these commands from the repository root with Java 21, Maven, Docker and Node 22+.
The Java tests use isolated Testcontainers. A skipped integration test is not a pass.
The Node fixture checks validate the load generator inputs without sending traffic.

```powershell
mvn -B -pl services/auth-service,services/location-service -am test
node --test tests/load/*.test.mjs
```

## Coverage

| Case | Assertion | Evidence |
| --- | --- | --- |
| TC-AUTH-01 | A 12-year-old with a minimum age of 13 gets 422 AGE_NOT_ALLOWED | AuthControllerRestAssuredTest |
| TC-AUTH-02 | Duplicate email gets 409, including concurrent attempts | AuthControllerRestAssuredTest, AuthFlowIntegrationTest |
| TC-AUTH-03 | Five failures lock the account even for a subsequent valid password | AuthFlowIntegrationTest |
| TC-AUTH-04 | An expired signed token and a changed signature both get 401 | AuthControllerRestAssuredTest |
| TC-AUTH-05 | Logout revokes access and APISIX rejects revoked access | AuthFlowIntegrationTest, ApisixGatewayIntegrationTest, live gateway test |
| TC-AUTH-06 | Ordinary users get 403 on admin users | UserControllerTest, live gateway test |
| TC-AUTH-07 | A blocked user cannot refresh | AuthFlowIntegrationTest |
| TC-AUTH-08 | Registration and login omit password fields, hashes and the submitted secret | AuthControllerRestAssuredTest |
| TC-LOC-01 | The maximum is allowed, exceeding it creates no row and returns 422 | LocationIntegrationTest, ShareApiTest, live gateway test |
| TC-LOC-02 | A fast update cannot replace the last accepted position | LocationIntegrationTest, live gateway test |
| TC-LOC-03 | Two distinct member sessions receive the same position frame | LocationSocketTest with mocked sockets, LocationIntegrationTest for Redis publication |
| TC-LOC-04 | Expiry removes the live row from active group results while retaining pins | LocationIntegrationTest, live gateway test for the actual map |
| TC-LOC-05 | A non-member handshake gets 403 without a subscription | LocationSocketTest |
| TC-LOC-06 | 500 accepted and delivered positions, p95 below 3000 ms | tests/load/c18-location.js on an isolated deployment |

## Live gateway checks

Use a disposable test stack with APISIX, auth, groups and location including the C-13 map endpoint.
The CP1 stack alone does not serve the map. Use seeded rules, allow group creation for new
accounts and ensure test registration is enabled. The script creates synthetic users and a group.
It never needs a real user's credentials. Discard the test database with your test environment.

```powershell
$env:NODE_EXTRA_CA_CERTS = (Resolve-Path infra/certs/ca/ca.crt).Path
$env:GATEWAY_URL = "https://localhost:9443"
node --test tests/c18-gateway.mjs
```

The first test checks the same access token before and after logout. The second first requires
a visible marker, then waits 95 seconds for the one-minute share and a scheduler pass.
A failed request or an empty initial map cannot satisfy the expiry assertion.

## Delivery latency

See the [TC-LOC-06 measurements and gateway profiles](C18-location-performance.md)
for the final ten runs, earlier comparisons and the limitations of this local benchmark.

Follow the [C-12 fixture setup](C12-location.md#tc-loc-06) with 500 distinct synthetic owners
and a separate observer. Keep the fixture file outside Git. Run on one load generator.

```powershell
k6 run tests/load/c18-location.js
```

Record the commit, gateway environment, observer_connected, accepted_positions,
received_positions and position_delivery_ms p95. Require one successful upgrade,
500 accepted writes, 500 distinct matching deliveries and p95 strictly below 3000 ms.
A fixture test or k6 inspect does not measure latency.
