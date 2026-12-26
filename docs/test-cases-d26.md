# D-26: Payment Test Cases (TC-PAY-01 to TC-PAY-08)

Tested 2026-12-25 against the Docker stack through APISIX (`https://localhost:9443`).  
The first run had no Razorpay keys. A second run the same day used **Razorpay test-mode keys** and covers everything the first one skipped, the full pay flow in the browser, and a retest of the three bugs fixed in #230. See [Results with Razorpay test mode](#results-with-razorpay-test-mode).

**Outcome:** TC-PAY-01 to 08 pass, history is correct and each payment is settled once. Two High bugs remain open: #251 and #252.

## Unit / integration tests (offline)

| Suite | Count | Result |
|---|---|---|
| `services/payment-service` (Maven, JDK 21, H2 + mocks) | 11 | 11 pass |
| `services/expense-service` (Node `--test`, payment-related: `paymentGrpc`, `b19Settlements.integration`, `settlementReplay`) | 6 (4+2 skip) | 4 pass, 2 skip (Redis) |
| `services/expense-service` (all) | 73 (71+2 skip) | 71 pass, 2 skip (Redis) |
| `frontend/web` (all) | 150 | 150 pass |
| CP2 cross-service smoke | 21 | 21 pass |

## Live API smoke (`d26-payment-smoke.mjs`), first run without keys

39 pass, 0 fail, 4 skip. Run tag shown per execution (creates fresh users/group/expense each time).

| ID | Scenario | Expected | Actual | Needs keys? |
|---|---|---|---|---|
| **TC-PAY-01a** | Missing `groupId` → 400 | 400 | **400** PASS | No |
| **TC-PAY-01b** | Self-payment → 400 | 400 | **400** PASS | No |
| **TC-PAY-01c** | Outsider (non-member) → 403 (or 503 if unconfigured) | 403/503 | **503** PASS | Partial |
| **TC-PAY-01d** | Missing `Idempotency-Key` → 400 | 400 | **400** PASS | No |
| **TC-PAY-01e** | Amount > max rule → 409 (or 503 if unconfigured) | 409/503 | **503** PASS | Partial |
| **TC-PAY-01f** | Razorpay not configured → 503 | 503 | **503** PASS | No |
| **TC-PAY-01g** | Real Razorpay order created with server-side amount | 200 | **200**, ₹100 PASS (second run) | Yes |
| **TC-PAY-02a** | Effective rule disabled by default | disabled | **disabled** PASS | No |
| **TC-PAY-02b** | Create order while disabled → 403 | 403 | **403** PASS | No |
| **TC-PAY-02c** | Admin enables GLOBAL → effective updates | enabled | **enabled** PASS | No |
| **TC-PAY-02d** | ORG overrides GLOBAL | ORG max | **ORG max** PASS | No |
| **TC-PAY-02e** | REGION overrides GLOBAL (not ORG) | REGION max | **REGION max** PASS | No |
| **TC-PAY-02f** | Admin rules list + audit log | ≥2 rules, ≥3 audits | **PASS** | No |
| **TC-PAY-02g** | Invalid rule inputs rejected (max=0, bad scope, non-admin) | 400/403 | **PASS** | No |
| **TC-PAY-03a** | Replay same `Idempotency-Key` → same order | 200 | **200** PASS (second run) | Yes |
| **TC-PAY-03b** | Same key, different group → 409 | 409 | **409** PASS (second run) | Yes |
| **TC-PAY-04a** | Verify bad payment reference → 400 | 400 | **400** PASS | No |
| **TC-PAY-04b** | Verify nonexistent payment → 404 | 404 | **404** PASS | No |
| **TC-PAY-05a** | Wrong Razorpay signature rejected | 400 | **400** PASS (second run) | Yes |
| **TC-PAY-06a–j** | History: empty, group-scoped, direction filters, receipt filter, admin, limit/offset boundaries, payee sees RECEIVED, outsider sees nothing, seeded PAID entry | Correct | **All 10 PASS** | No |
| **TC-PAY-07a** | Payee requests payment from debtor → 204 | 204 | **204** PASS | No |
| **TC-PAY-07b** | Second reminder within 1 h → 429 | 429 | **429** PASS | No |
| **TC-PAY-07c** | Self-reminder → 400 | 400 | **400** PASS | No |
| **TC-PAY-07d** | Outsider → 403 | 403 | **403** PASS | No |
| **TC-PAY-07e** | Payments disabled → 403 | 403 | **403** PASS | No |
| **TC-PAY-08a** | Webhook, no secret → 503 | 503 | **503** PASS | No |
| **TC-PAY-08b** | Webhook, missing headers → 400 | 400 | **400** PASS | No |
| **TC-PAY-08c** | Recovery query matches stale CREATED row | 1 | **1** PASS | No |
| **TC-PAY-SETTLE** | Settlement idempotency: same key → same id, DB row count 1 | replay=200, count=1 | **PASS** | No |

### How to run

```bash
# Unit tests
mvn -B -pl services/payment-service -am test
cd services/expense-service && node --test

# Live smoke (Docker stack must be up)
$env:NODE_EXTRA_CA_CERTS = "infra/certs/ca/ca.crt"
node infra/scripts/d26-payment-smoke.mjs
```

### Running the smoke script with keys

The script was written for a stack without keys. With all three `RAZORPAY_*` values set it reports 35 pass, 6 fail, 2 skip. The six failures come from the script, not from Payment Service, and each case was checked by hand in the second run:

- `01e` leaves a REGION rule from `02e` in place, so its low GLOBAL limit has no effect and an order is created. That open order then makes `01g`, `03a` and `03b` fail.
- `08a` expects no webhook secret to be set.
- `08c` inserts a second open order for the same debt, which the index added in #230 refuses.

## Results with Razorpay test mode

`main` at `aa7b9af`, Docker stack through APISIX, web app in Chrome with the real Razorpay Checkout and its demo bank. The webhook was signed with the real secret but sent by the test, because Razorpay cannot reach a laptop.

### Full pay flow

| Scenario | Result |
|---|---|
| Pay with Razorpay → demo bank "Success" → verify | **PASS**. Receipt shown, status `PAID`, ₹100 debt gone, payee notified |
| Pay, then close the browser before CircleUp is told | **PASS**. The recovery job settled it in about two minutes, once |
| Demo bank "Failure" | **PASS** for the message; "Try again" hits **#252** |
| Close the checkout, then pay again | **FAIL**, 409 for 24 hours: **#252** |
| Payment captured, but the service only looks after 24 hours | **FAIL**, money taken and debt still open: **#251** |

### Settlement recorded once

After two payments: 2 settlements and 2 payee notifications. The counts were the same after three repeated verifies (200, same receipt) and the same webhook sent twice (204).

### API checks

| ID | Check | Result |
|---|---|---|
| TC-PAY-01 | Real order; amount comes from the balance | 200, 10000 paise |
| TC-PAY-01 | Amount over the rule limit; no debt left | 409; 409 |
| TC-PAY-01 | Unknown field `amountPaise` in the request | 500, should be 400: **#253** |
| TC-PAY-03 | Same key again; same key for another group | Same order; 409 |
| TC-PAY-04 | Verify by someone other than the payer | 404 |
| TC-PAY-05 | Wrong signature; an old payment reused for a new order | 400; 400 |
| TC-PAY-05 | Valid signature, but the payment belongs to another order | 409 |
| TC-PAY-06 | History for payer (SENT) and payee (RECEIVED) | Same entries; paid ones show as settled |
| TC-PAY-08 | Signed webhook; forged webhook | 204; 401 |

### Retest of the bugs fixed in #230

| Issue | Result |
|---|---|
| #225 Payment history on phones | **Fixed**, checked at 390 px |
| #226 Abandoned orders polled forever | **Fixed**: expired after 24 hours. But an order that was paid can expire too: **#251** |
| #227 Two orders for one debt | **Fixed**: two orders sent at the same moment gave one 200 and one 409. But it also blocks honest retries: **#252** |

## Bugs found

| # | Severity | Summary | Issue |
|---|---|---|---|
| 1 | **High** | Payment-service error responses return 401 instead of real status (missing `@RestControllerAdvice`) | **Fixed** in this branch |
| 2 | Medium | GroupPaymentsPanel hidden on mobile — no `cu-groups-mobile-list` fallback | #225 |
| 3 | Low | Recovery job never expires CREATED orders that are never paid — polls indefinitely | #226 |
| 4 | Medium | Two orders for the same debt with different `Idempotency-Key` can both be created and captured — second `RecordSettlement` fails but the money is captured | #227 |
| 5 | **High** | A payment captured after the 24 h expiry is lost: money taken, debt still open | #251 |
| 6 | **High** | Closing the checkout, or a declined payment, blocks that debt for 24 h; a stuck `PENDING` order blocks it for good | #252 |
| 7 | Low | Invalid request bodies answer 500 instead of 400 | #253 |

Bugs 2 to 4 were fixed in #230. Bugs 5 to 7 are open, with steps and a suggested fix in each issue.

### Bug 1 detail (FIXED)

Payment-service had no `@RestControllerAdvice` or `GlobalExceptionHandler`. All controller exceptions (ResponseStatusException, MissingRequestHeaderException, etc.) fell through to Spring Boot's `/error` page, which is behind Spring Security's `anyRequest().authenticated()`. Since the forwarded request to `/error` doesn't carry the security context, every error returned 401. Added `PaymentExceptionHandler` handling `ResponseStatusException` and `MissingRequestHeaderException`, plus imported `GlobalExceptionHandler`.

### Bug 2 detail

`GroupPaymentsPanel.tsx` wraps the Table in `cu-groups-desktop-table` only. The responsive CSS in `groups.css` sets `.cu-groups-desktop-table { display: none }` on mobile (`@media (max-width: ...)`). Result: the payment history table is invisible on phone screens. Other panels (members, invites) have both desktop and mobile views.

### Bug 3 detail

`PaymentRecovery.check()` queries `status IN ('PENDING','CREATED')` with no upper age bound on `created_at`. A CREATED order that the user abandoned (closed the checkout without paying) will be re-checked every 60 s forever. With enough abandoned orders, recovery becomes a hot polling loop. Suggestion: mark orders older than N hours as EXPIRED.

### Bug 4 detail

`CheckoutService.create()` deduplicates by `(payer_id, idempotency_key)`. If a user sends two requests for the same group+payee debt with different keys, both pass the balance check and both create Razorpay orders. If both are paid, `RecordSettlement` on the second will fail with FAILED_PRECONDITION (the balance has already been settled), but the Razorpay capture has already happened. The money is taken but not recorded as a settlement. Suggestion: add a `(group_id, payer_id, payee_id)` guard on PENDING/CREATED rows so only one open order exists per debt pair.
