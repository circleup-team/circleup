# media-service (Node.js + Express)

CircleUp Media Service — Task **B-04**: V1 PostgreSQL schema migration (`albums`, `media_items`, `rules`, `audit_log`) and rules package (`R-MED-1` to `R-MED-4`). Owner: Person B.

## Tech Stack
- **Express 5** (HTTP REST on port `8083`)
- **PostgreSQL** (`pg` + versioned SQL runner `src/migrate.js` for `migrations/V1__init.sql`)
- **Redis** (`redis` cache using `circleup:media:rules:org:<orgId|_>:region:<regionCode|_>`)
- **gRPC** (`@grpc/grpc-js` + `@grpc/proto-loader` loading `proto/src/main/proto/media.proto` on port `9083`)

## API Endpoints

| Method | Path | Access | Purpose |
|---|---|---|---|
| `GET` | `/health` or `/actuator/health` | Public | Health check |
| `GET` | `/api/v1/media/rules/effective` | Authenticated (`X-User-Id`) | Returns effective rules (`ORG > REGION > GLOBAL`) |
| `GET` | `/api/v1/admin/media/rules` | Admin (`X-User-Role: ADMIN`) | Lists all `rules` rows |
| `PUT` | `/api/v1/admin/media/rules/:scope/:scopeId` | Admin (`X-User-Role: ADMIN`) | Creates/replaces a rule row, writes `audit_log`, invalidates Redis cache |

**gRPC RPC implemented:** `circleup.media.v1.MediaService/GetRules` (other RPCs planned for B-05+).

## Environment Variables

| Variable | Default | Notes |
|---|---|---|
| `PORT` | `8083` | Matches `infra/apisix/routes/media.yaml` |
| `GRPC_PORT` | `9083` | gRPC listen port (local dev uses insecure credentials until mTLS setup) |
| `DATABASE_URL` | *(unset)* | Optional full connection string (overrides `MEDIA_DB_*`) |
| `MEDIA_DB_HOST` | `localhost` | Use `postgres` inside Docker |
| `MEDIA_DB_PORT` | `5432` | PostgreSQL port |
| `MEDIA_DB_NAME` | `media_db` | Created by `infra/postgres/init.sql` |
| `MEDIA_DB_USER` | `media_user` | Created by `infra/postgres/init.sql` |
| `MEDIA_DB_PASSWORD` | `""` | Set from `.env` (never commit real secrets) |
| `REDIS_URL` | `redis://localhost:6379` | Use `redis://redis:6379` inside Docker |
| `MEDIA_RULES_CACHE_TTL_SECONDS` | `900` | Default `15m` TTL |

## Run & Test Locally

```powershell
cd services/media-service
npm install
npm test

# Run migrations standalone (requires Postgres running with media_db)
$env:MEDIA_DB_PASSWORD = "<your-local-password>"
npm run migrate

# Start server (runs migrations automatically on boot)
npm start
```
