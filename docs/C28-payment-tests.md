# C-28: Payment Service Test Cases (TC-PAY-01 to TC-PAY-08)

| ID | Scenario | Status |
|---|---|---|
| TC-PAY-01 | Create Razorpay order using server-side Expense balance (never browser amount) | Covered by `CheckoutTest` |
| TC-PAY-02 | Enforce payment rules (`enabled`, `maxAmount`) on order creation | Covered by `CheckoutTest` |
| TC-PAY-03 | Idempotent order creation with `Idempotency-Key` | Covered by `CheckoutTest` |
| TC-PAY-04 | Verify Razorpay signature, mark `PAID`, record settlement, notify payee | Covered by `CheckoutTest` |
| TC-PAY-05 | Reject invalid Razorpay signature | Covered by `CheckoutTest` |
| TC-PAY-06 | Payment history (group, sent/received, receipt number) | Covered by `CheckoutTest` |
| TC-PAY-07 | Request payment reminder & admin payment rules | Covered by `CheckoutTest` |
| TC-PAY-08 | Webhook verification & recovery job for unfinished payments | Covered by `CheckoutTest` |

## Verification
- `mvn test -pl services/payment-service -am -q` passed (exit code `0`).
