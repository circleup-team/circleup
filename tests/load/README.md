# D-17 load tests

Use k6 1.4.2 on one generator against an isolated test deployment with trusted TLS.
Keep fixtures outside the checkout. Use only disposable accounts and short-lived
tokens. Set BASE to the gateway origin without a trailing slash.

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
