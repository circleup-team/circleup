# Payment Service (C-21)

The service exposes HTTPS 8089 and an mTLS gRPC listener on 9089 inside
circleup-net. The only application check available at this stage is
`GET /actuator/health`. APISIX reserves the payment, group payment and
admin routes for C-23 and C-26. No Razorpay keys are required for C-21.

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
