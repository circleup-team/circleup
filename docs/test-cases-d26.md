# D-26: Payment Test Cases (TC-PAY-01 to TC-PAY-08)

Tested 2026-12-25 against the Docker stack through APISIX (`https://localhost:9443`).  
Razorpay test-mode keys were **not** available; tests that need them are marked SKIP and must be re-run once keys are in `.env`.

## Unit / integration tests (offline)

| Suite | Count | Result |
|---|---|---|
| `services/payment-service` (Maven, JDK 21, H2 + mocks) | 11 | 11 pass |
| `services/expense-service` (Node `--test`, payment-related: `paymentGrpc`, `b19Settlements.integration`, `settlementReplay`) | 6 (4+2 skip) | 4 pass, 2 skip (Redis) |
| `services/expense-service` (all) | 73 (71+2 skip) | 71 pass, 2 skip (Redis) |
| `frontend/web` (all) | 150 | 150 pass |
| CP2 cross-service smoke | 21 | 21 pass |

## Live API smoke (`d26-payment-smoke.mjs`)

39 pass, 0 fail, 4 skip. Run tag shown per execution (creates fresh users/group/expense each time).

| ID | Scenario | Expected | Actual | Needs keys? |
|---|---|---|---|---|
| **TC-PAY-01a** | Missing `groupId` → 400 | 400 | **400** PASS | No |
| **TC-PAY-01b** | Self-payment → 400 | 400 | **400** PASS | No |
| **TC-PAY-01c** | Outsider (non-member) → 403 (or 503 if unconfigured) | 403/503 | **503** PASS | Partial |
| **TC-PAY-01d** | Missing `Idempotency-Key` → 400 | 400 | **400** PASS | No |
| **TC-PAY-01e** | Amount > max rule → 409 (or 503 if unconfigured) | 409/503 | **503** PASS | Partial |
| **TC-PAY-01f** | Razorpay not configured → 503 | 503 | **503** PASS | No |
| **TC-PAY-01g** | Real Razorpay order created with server-side amount | 200 | **SKIP** | Yes |
| **TC-PAY-02a** | Effective rule disabled by default | disabled | **disabled** PASS | No |
| **TC-PAY-02b** | Create order while disabled → 403 | 403 | **403** PASS | No |
| **TC-PAY-02c** | Admin enables GLOBAL → effective updates | enabled | **enabled** PASS | No |
| **TC-PAY-02d** | ORG overrides GLOBAL | ORG max | **ORG max** PASS | No |
| **TC-PAY-02e** | REGION overrides GLOBAL (not ORG) | REGION max | **REGION max** PASS | No |
| **TC-PAY-02f** | Admin rules list + audit log | ≥2 rules, ≥3 audits | **PASS** | No |
| **TC-PAY-02g** | Invalid rule inputs rejected (max=0, bad scope, non-admin) | 400/403 | **PASS** | No |
| **TC-PAY-03a** | Replay same `Idempotency-Key` → same order | 200 | **SKIP** | Yes |
| **TC-PAY-03b** | Same key, different group → 409 | 409 | **SKIP** | Yes |
| **TC-PAY-04a** | Verify bad payment reference → 400 | 400 | **400** PASS | No |
| **TC-PAY-04b** | Verify nonexistent payment → 404 | 404 | **404** PASS | No |
| **TC-PAY-05a** | Wrong Razorpay signature rejected | 400 | **SKIP** | Yes |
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

### What still needs Razorpay test keys

Add `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, and `RAZORPAY_WEBHOOK_SECRET` to `.env`, then:

```bash
docker compose up -d payment-service   # picks up new env
node infra/scripts/d26-payment-smoke.mjs   # 4 previously-skipped tests run
```

The skipped tests cover: real order creation (TC-PAY-01g), idempotent replay (TC-PAY-03a/b), and signature rejection (TC-PAY-05a). The full Razorpay checkout flow (browser Checkout.js → capture → verify → settlement) also requires these keys and a manual or Puppeteer-driven browser session.

## Bugs found

| # | Severity | Summary | Issue |
|---|---|---|---|
| 1 | **High** | Payment-service error responses return 401 instead of real status (missing `@RestControllerAdvice`) | **Fixed** in this branch |
| 2 | Medium | GroupPaymentsPanel hidden on mobile — no `cu-groups-mobile-list` fallback | #225 |
| 3 | Low | Recovery job never expires CREATED orders that are never paid — polls indefinitely | #226 |
| 4 | Medium | Two orders for the same debt with different `Idempotency-Key` can both be created and captured — second `RecordSettlement` fails but the money is captured | #227 |

### Bug 1 detail (FIXED)

Payment-service had no `@RestControllerAdvice` or `GlobalExceptionHandler`. All controller exceptions (ResponseStatusException, MissingRequestHeaderException, etc.) fell through to Spring Boot's `/error` page, which is behind Spring Security's `anyRequest().authenticated()`. Since the forwarded request to `/error` doesn't carry the security context, every error returned 401. Added `PaymentExceptionHandler` handling `ResponseStatusException` and `MissingRequestHeaderException`, plus imported `GlobalExceptionHandler`.

### Bug 2 detail

`GroupPaymentsPanel.tsx` wraps the Table in `cu-groups-desktop-table` only. The responsive CSS in `groups.css` sets `.cu-groups-desktop-table { display: none }` on mobile (`@media (max-width: ...)`). Result: the payment history table is invisible on phone screens. Other panels (members, invites) have both desktop and mobile views.

### Bug 3 detail

`PaymentRecovery.check()` queries `status IN ('PENDING','CREATED')` with no upper age bound on `created_at`. A CREATED order that the user abandoned (closed the checkout without paying) will be re-checked every 60 s forever. With enough abandoned orders, recovery becomes a hot polling loop. Suggestion: mark orders older than N hours as EXPIRED.

### Bug 4 detail

`CheckoutService.create()` deduplicates by `(payer_id, idempotency_key)`. If a user sends two requests for the same group+payee debt with different keys, both pass the balance check and both create Razorpay orders. If both are paid, `RecordSettlement` on the second will fail with FAILED_PRECONDITION (the balance has already been settled), but the Razorpay capture has already happened. The money is taken but not recorded as a settlement. Suggestion: add a `(group_id, payer_id, payee_id)` guard on PENDING/CREATED rows so only one open order exists per debt pair.
