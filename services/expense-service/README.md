# expense-service (Node.js + Express)

CircleUp Expense Service — Task **B-09**: V1 PostgreSQL schema migration (`expenses`, `expense_splits`, `settlements`, `rules`, `audit_log`) and rules package (`R-EXP-1` to `R-EXP-3`). Owner: Person B.

## Tech Stack
- **Express 5** (HTTP REST on port `8086`)
- **PostgreSQL** (`pg` + versioned SQL runner `src/migrate.js` for `migrations/V1__init.sql`)
- **Redis** (`redis` cache using `circleup:expense:rules:org:<orgId|_>:region:<regionCode|_>`)
- **gRPC** (`@grpc/grpc-js` + `@grpc/proto-loader` loading `proto/src/main/proto/expense.proto` on port `9086`)

## API Endpoints

| Method | Path | Access | Purpose |
|---|---|---|---|
| `GET` | `/health` or `/actuator/health` | Public | Health check |
| `GET` | `/api/v1/expense/rules/effective` | Authenticated (`X-User-Id`) | Returns effective rules (`ORG > REGION > GLOBAL`) |
| `GET` | `/api/v1/admin/expense/rules` | Admin (`X-User-Role: ADMIN`) | Lists all `rules` rows |
| `PUT` | `/api/v1/admin/expense/rules/:scope/:scopeId` | Admin (`X-User-Role: ADMIN`) | Creates/replaces a rule row, writes `audit_log`, invalidates Redis cache |

**gRPC RPC implemented:** `circleup.expense.v1.ExpenseService/GetRules` (other RPCs planned for B-10+).

## Environment Variables

| Variable | Default | Notes |
|---|---|---|
| `PORT` | `8086` | Matches `infra/apisix/routes/expense.yaml` |
| `GRPC_PORT` | `9086` | gRPC listen port (local dev uses insecure credentials until mTLS setup) |
| `DATABASE_URL` | *(unset)* | Optional full connection string (overrides `EXPENSE_DB_*`) |
| `EXPENSE_DB_HOST` | `localhost` | Use `postgres` inside Docker |
| `EXPENSE_DB_PORT` | `5432` | PostgreSQL port |
| `EXPENSE_DB_NAME` | `expense_db` | Created by `infra/postgres/init.sql` |
| `EXPENSE_DB_USER` | `expense_user` | Created by `infra/postgres/init.sql` |
| `EXPENSE_DB_PASSWORD` | `""` | Set from `.env` (never commit real secrets) |
| `REDIS_URL` | `redis://localhost:6379` | Use `redis://redis:6379` inside Docker |
| `EXPENSE_RULES_CACHE_TTL_SECONDS` | `900` | Default `15m` TTL |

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
