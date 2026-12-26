# D-17 load tests

Use k6 1.4.2 on one generator against an isolated test deployment with trusted TLS.
Keep fixtures outside the checkout. Use only disposable accounts and short-lived
tokens. Set BASE to the gateway origin without a trailing slash.

The scripts refuse a BASE on another computer unless ALLOW_SERVER_SMOKE=1 is set
(`k6 run -e ALLOW_SERVER_SMOKE=1 ...`). Never load the demo server.

## Calls

Set GROUPS_FILE to an absolute path to a JSON array with 500 entries of this form.

```json
[{"groupId":"<uuid>","tokens":["<caller>","<callee>","<3>","<4>","<5>","<6>","<7>","<8>","<9>","<10>"]}]
```

Use 5,000 distinct group members, one token per account. The script checks token
uniqueness but cannot verify account identity. Enable audio calls and ensure no
group already has an open call. For a two-group smoke run use CALLS=2 and a
two-row file. Unset CALLS for the full run.

Each of 500 k6 workers starts one call, batches ten authenticated requests
(two joins and eight status reads), waits 20 seconds and ends the call.
This models 5,000 identities in a burst. Verify 500 overlapping calls independently
using server telemetry. Check for leftover rooms after interruptions or timeouts.

## Location

Follow the [location fixture instructions](../../docs/C12-location.md) for
OWNERS_FILE, GROUP_ID, VIEWER_TOKEN and ORIGIN. Use 500 fresh LIVE shares.
The observer measures send-to-WebSocket delivery on the same generator.

## Capture results

Run these commands from the repository root. For simultaneous pressure start
location first and launch calls in another terminal as the observer connects.
Store the output outside the checkout.

```sh
k6 run tests/load/location.js
k6 run tests/load/calls.js
```

Record both exit codes, counts, peak active calls, latency and deployment
configuration in the [load report](../../docs/D17-load-report.md).
Revoke test tokens and stop synthetic shares after testing.

For the D-17 deployment run, use 20 groups of 25 owners and one distinct
viewer each. Add groupId to each owner object. Set VIEWERS_FILE to a private
JSON array of objects with groupId and token fields, one per group. This
replaces GROUP_ID and VIEWER_TOKEN and fits the default 50-member limit.
The same 5,000 users can hold both call and location memberships.

For the staggered profile run calls.js with RAMP_SECONDS=90 and HOLD_SECONDS=120.
Start location.js 83 seconds after calls.js starts. Its senders begin after
ten seconds. Use different k6 API ports if sharing a network namespace.
For the burst profile omit both timing variables and start both scripts
together. Allow previous calls to end and location rate limits to expire
before repeating. Check for timed-out starts that created server-side rooms.

For steady traffic set RAMP_SECONDS=120 and HOLD_SECONDS=150. Start location.js
113 seconds later with SPREAD_SECONDS=2 so the 500 senders are distributed
over one default update interval. The latency timer starts after the stagger.
Zero spread is the default synchronized burst.

During the overlap, sample the isolated call database before the first
scheduled end. Use a clean database or scope the query to the test groups.

```sql
SELECT status, count(*) FROM calls WHERE ended_at IS NULL GROUP BY status;
```

Afterward confirm zero open calls. To distinguish successful HTTP responses
from persisted starts, compare the start counter with rows created in the
run window. RINGING rows do not prove that participants joined.
