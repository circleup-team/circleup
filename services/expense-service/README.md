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
| `POST` | `/api/v1/expenses/preview-split` | Authenticated (`X-User-Id`) | Previews `EQUAL` / `AMOUNT` / `PERCENT` rupee splits without saving |
| `POST` | `/api/v1/groups/:groupId/expenses` | Authenticated (`X-User-Id`) | Creates expense + splits (enforces `R-EXP-1` to `R-EXP-3`) |
| `GET` | `/api/v1/groups/:groupId/expenses` | Authenticated (`X-User-Id`) | Lists group expenses with rupee splits |
| `GET` | `/api/v1/expenses/:expenseId` | Authenticated (`X-User-Id`) | Gets one expense with rupee splits |
| `DELETE` | `/api/v1/expenses/:expenseId` | Payer or `ADMIN` | Marks expense `CANCELLED` |
| `GET` | `/api/v1/groups/:groupId/balances` | Authenticated (`X-User-Id`) | Returns net balances and simplified debt transfers in rupees (cached in Redis) |

**gRPC RPC implemented:** `circleup.expense.v1.ExpenseService/GetRules` (other RPCs planned for B-11+).

## Run & Test Locally

```powershell
cd services/expense-service
npm install
npm test

# Run migrations standalone (requires Postgres running with expense_db)
$env:EXPENSE_DB_PASSWORD = "<your-local-password>"
npm run migrate

# Start server (runs migrations automatically on boot)
npm start
```
