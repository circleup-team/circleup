# expense-service (Node.js + Express)

CircleUp Expense Service — Tasks **B-09** (V1 schema + rules `R-EXP-1` to `R-EXP-3`), **B-10** (rupee split engine: `EQUAL`, `AMOUNT`, `PERCENT` with leftover distribution, `FR-EXP-02` to `05`), and **B-12 Part 1** (group net balances, simplified debts, and Redis balance cache `FR-EXP-07, 08`). Owner: Person B.

## Tech Stack
- **Express 5** (HTTP REST on port `8086`)
- **PostgreSQL** (`pg` + checksum-verified SQL runner `src/migrate.js` for `migrations/V1__init.sql`)
- **Redis** (`redis` cache using `circleup:expense:rules:org:<orgId|_>:region:<regionCode|_>`)
- **gRPC** (`@grpc/grpc-js` + `@grpc/proto-loader` loading `proto/src/main/proto/expense.proto` on port `9086`)

## Currency Format (Rupees With Decimals)
All REST inputs and outputs use **decimal rupees** (up to 2 decimal places, e.g., `100`, `33.34`, `33.33`).
Internally, `splitEngine.js` converts to exact integer hundredths to avoid JavaScript floating-point rounding drift and persists cleanly into the existing `V1__init.sql` columns (`amount_cents`, `share_cents`).

## API Endpoints

| Method | Path | Access | Purpose |
|---|---|---|---|
| `GET` | `/health` or `/actuator/health` | Public | Health check |
| `GET` | `/api/v1/expense/rules/effective` | Authenticated (`X-User-Id`) | Returns effective rules (`ORG > REGION > GLOBAL`) |
| `GET` | `/api/v1/admin/expense/rules` | Admin (`X-User-Role: ADMIN`) | Lists all `rules` rows |
| `PUT` | `/api/v1/admin/expense/rules/:scope/:scopeId` | Admin (`X-User-Role: ADMIN`) | Creates/replaces a rule row, writes `audit_log`, invalidates Redis cache |
| `POST` | `/api/v1/expenses/preview-split` | Authenticated (`X-User-Id`) | Previews `EQUAL` / `AMOUNT` / `PERCENT` / `SHARES` rupee splits without saving |
| `POST` | `/api/v1/groups/:groupId/expenses` | Authenticated (`X-User-Id`) | Creates expense + splits (enforces `R-EXP-1` to `R-EXP-3`) |
| `GET` | `/api/v1/groups/:groupId/expenses` | Authenticated (`X-User-Id`) | Lists group expenses with rupee splits |
| `GET` | `/api/v1/expenses/:expenseId` | Authenticated (`X-User-Id`) | Gets one expense with rupee splits |
| `POST` | `/api/v1/expenses/:expenseId/remind` | Payer | Notifies everyone who has not paid their share; once an hour per expense (`FEATURE_SPLIT_REQUESTS`) |
| `DELETE` | `/api/v1/expenses/:expenseId` | Payer or `ADMIN` | Creator only: marks expense `CANCELLED`. Group owners and admins may only use `?remove=true`, on a fully paid one. With `?remove=true` it also leaves the list; a fully paid one is then not cancelled, so no balance changes |
| `GET` | `/api/v1/groups/:groupId/balances` | Authenticated (`X-User-Id`) | Returns net balances and simplified debt transfers in rupees (cached in Redis) |

**gRPC RPC implemented:** `circleup.expense.v1.ExpenseService/GetRules` (other RPCs planned for B-11+).

## Security and Group Service (T-04, CP2)

Like the Java services, expense-service only trusts what it can verify:

- **HTTPS for APISIX.** With `CIRCLEUP_CERTS_DIR` set (Docker Compose sets it), the REST port serves HTTPS with the `expense-service` certificate and accepts only clients with a certificate from the CircleUp CA (APISIX, and the container health check `src/healthcheck.js`). The `X-User-*` identity headers count only on a connection that presented the APISIX certificate (`src/security/gatewayTrust.js`, the counterpart of `ApisixGatewayTrustVerifier`). Anyone else inside `circleup-net` who sends them gets `401`.
- **mTLS gRPC server.** The gRPC port requires a client certificate issued by the CircleUp CA.
- **Expense cards in the chat.** A new expense is posted into the group's chat through `ChatService.PostCardMessage` over mTLS (`CHAT_GRPC_HOST`, `CHAT_GRPC_PORT`, `CHAT_GRPC_DEADLINE_MS`), unless `FEATURE_EXPENSE_CARDS=false`. Best effort: if Chat Service cannot answer, the expense is still created and the failure is logged. A completed settlement is posted the same way as a `PAYMENT` card (`FEATURE_PAYMENT_CARDS`); `GET /api/v1/groups/:id/settlements` lists them.
- **Personal chats.** With `FEATURE_DIRECT_CARDS` on, the ID of a personal chat works in place of a group ID: its two participants, asked with `ChatService.GetDirectParticipants`, can share expenses and settle up.
- **Group membership over gRPC.** Group-scoped routes call `GroupService.IsMember` over mTLS (`GROUP_GRPC_HOST`, `GROUP_GRPC_PORT`, `GROUP_GRPC_DEADLINE_MS`). A user who is not in the group gets `403`; if Group Service cannot answer, the route returns `503` and does nothing. Platform admins can still cancel an expense of any group, but cannot read another group's data.

Without `CIRCLEUP_CERTS_DIR` the service does not start. For a quick run on a laptop without certificates, set `CIRCLEUP_INSECURE_DEV=true`: plain HTTP and gRPC, identity headers are believed from anyone, and membership is **not** checked. Never set it in Docker.

## Run & Test Locally

```powershell
cd services/expense-service
npm install
npm test

# Run migrations standalone (requires Postgres running with expense_db)
$env:EXPENSE_DB_PASSWORD = "<your-local-password>"
npm run migrate

# Start server (runs migrations automatically on boot)
# Start the server. Without certificates it needs the insecure dev switch:
$env:CIRCLEUP_INSECURE_DEV = "true"
npm start
```

To run it with TLS like Docker does, point `CIRCLEUP_CERTS_DIR` at `infra/certs` instead (and `GROUP_GRPC_HOST=localhost` with group-service running).
