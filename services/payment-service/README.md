# Payment Service

HTTPS 8089 and mTLS gRPC 9089 are internal to circleup-net. Use APISIX for checkout.
The internal health endpoint is `GET /actuator/health`.

## Razorpay checkout (C-23)

Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in the local environment using
test credentials. Keep the secret on the server. V2 seeds a disabled GLOBAL
rule with a sample maximum of 1,000,000 paise (INR 10,000). Existing rules
are preserved. Enable payments only for the intended test scope in payment_db.
The first matching ORG, REGION or GLOBAL row supplies both settings.

1. Send an authenticated `POST /api/v1/payments/orders` with a UUID
   `Idempotency-Key` header and JSON `{"groupId":"<uuid>","payeeId":"<uuid>"}`.
   Add `"expenseId":"<uuid>"` to pay the share of one expense instead of the balance.
   Expense supplies the amount in paise. Keep the same key on retry.
   The result includes paymentId, orderId, keyId, amountPaise, currency
   and status. Only open Checkout for CREATED orders.
2. Send an authenticated `POST /api/v1/payments/verify` with paymentId
   and the Checkout fields razorpay_order_id, razorpay_payment_id and
   razorpay_signature. The server uses the saved order ID for signature
   verification and checks the captured payment with Razorpay. The receipt
   includes paymentId, receiptNumber, status, settlementId and notified.
3. After a checkout succeeds, retry verification with the same payload
   if settlement or notification is unavailable. Do not collect payment
   again. Expense deduplicates settlements by payment UUID. Notifications
   can repeat if Group accepts a message but its acknowledgement is lost.
   An ambiguous order creation leaves a PENDING reservation. Reuse the
   same key after the check-up job finds the provider order by receipt.

## Local setup

1. From the repository root run `bash infra/certs/generate-certs.sh` to add
   the payment certificate using the existing development CA.
2. Fresh PostgreSQL volumes use `infra/postgres/init.sql`. For an existing
   volume run just the payment-service block in that file once as the
   database administrator. Keep the volume and all other databases intact.
   Match PAYMENT_DB_NAME, PAYMENT_DB_USER and PAYMENT_DB_PASSWORD to the
   provisioned database if overriding development defaults.
3. With the project environment configured, run
   `docker compose up -d --build payment-service expense-service`.
   Flyway creates the four payment tables on startup. Restart APISIX
   to load the updated routes. Group Service must be available for RPCs.
4. Check `docker compose ps payment-service` for healthy status.

## Expense review for Person B

Both RPCs require the payment-service client certificate and membership
of both users. GetPairBalance returns the directed simplified debt in INR
paise (amount_cents), or zero. RecordSettlement takes the internal payment
UUID as its retry key. Call it only after payment verification. It shares
the REST settlement transaction, group lock and balance validation. Retry
the same payment UUID after a timeout. A changed amount or stale debt
returns FAILED_PRECONDITION and needs reconciliation.

Run `mvn -pl services/payment-service -am package` from the root and
`npm ci` followed by `npm test` in services/expense-service.

## History and reminders (C-26)

Use a bearer token for these requests. Amounts are in INR paise.

- `GET /api/v1/payments` and `GET /api/v1/groups/{groupId}/payments` return
  the caller's payments, newest first. Filter by `direction=SENT`,
  `direction=RECEIVED` or `direction=ALL` (default) and exact `receiptNumber`.
  A group filter never exposes other members' private transactions.
- `POST /api/v1/groups/{groupId}/payments/request` accepts `{"payerId":"<uuid>"}`.
  The caller is the payee. Expense checks membership and the balance.
  Success returns 204. A second reminder for the same pair and group
  within one hour returns 429. No payment order is created.
- `GET /api/v1/admin/payments` lists all payments for administrators.
  Optional filters are `groupId`, `receiptNumber` and `status`.
- History and admin lists accept `limit` (1-100, default 50) and
  `offset` (default 0). Entries include paymentId, groupId, payerId,
  payeeId, amountPaise, currency, receiptNumber, status, createdAt,
  paidAt and settlementId. A PAID entry can still await settlement.
- `GET /api/v1/payment/rules/effective` returns the caller's effective rule.
  Admins list rules at `GET /api/v1/admin/payment/rules` and save a rule
  with `PUT /api/v1/admin/payment/rules/{scope}/{scopeId}` and a body such
  as `{"paymentsEnabled":true,"maxAmountPaise":50000}`. Use GLOBAL/GLOBAL,
  REGION/{region} or ORG/{orgId}. Updates write an audit record.

## Webhook and recovery

Configure RAZORPAY_WEBHOOK_SECRET independently from the API key secret.
Subscribe to payment.captured and order.paid on the gateway HTTPS URL
`/api/v1/payments/webhook`. Only POST on this exact endpoint bypasses
gateway bearer authentication. The service checks X-Razorpay-Signature
against the original request bytes, deduplicates X-Razorpay-Event-Id and
checks the payment with the provider before recording a new capture.
Missing webhook configuration disables this endpoint.

Every minute the job selects up to 25 unfinished payments idle for at
least one minute. A five-minute lease spaces retries across replicas.
It looks up PENDING orders by receipt, checks CREATED orders for capture,
and resumes outstanding settlement or notification for PAID records.
It never creates a replacement order. Unmatched receipts and persistent
settlement conflicts remain eligible for retry and need operator review.
