# B-19: Test Cases Traceability (`TC-MED-01..07`, `TC-EXP-01..08`)

Maps the test case IDs for **Media Service** and **Expense Service** to automated tests covering all 15 case IDs. This includes the coverage added in parts 1–2 and the remaining integration coverage for parts 3–6.

## Media Service (`services/media-service/test/`)

| ID | Feature / Check | Status | Test File(s) |
|---|---|---|---|
| `TC-MED-01` | Effective rules (`ORG > REGION > GLOBAL`), Redis cache hit/invalidation, admin authz, `audit_log` | Covered | `rulesService.test.js`, `rulesApi.test.js` |
| `TC-MED-02` | Album CRUD, creator/admin authz, `R-MED-1` and `R-MED-3` | Covered | `albumsService.test.js`, `albumsApi.test.js` |
| `TC-MED-03` | Upload URL rules (`R-MED-1`, `R-MED-2` incl. exact boundary, `R-MED-4`, MIME allowlist, UUID `objectKey`) | Covered | `photosService.test.js`, `photosApi.test.js`, `tcMedEdgeCases.test.js` |
| `TC-MED-04` | Upload confirm (`statObject`, `R-MED-1`, empty file `0` bytes, `R-MED-2`, `R-MED-4`, duplicate `409`, cache invalidation) | Covered | `photosService.test.js`, `photosApi.test.js`, `tcMedEdgeCases.test.js` |
| `TC-MED-05` | Album delete removes originals + thumbnails; `300 px` `sharp` thumbnail generation | Covered | `albumsService.test.js`, `thumbnail.test.js`, `photosService.test.js`, `b19Minio.integration.test.js` |
| `TC-MED-06` | `GetGroupStorageUsage` REST/gRPC + album photo listing & download URL | Covered | `photosService.test.js`, `photosApi.test.js`, `mediaGrpcPhotos.test.js`, `tcMedEdgeCases.test.js`, `b19Minio.integration.test.js` |
| `TC-MED-07` | Photo delete, admin photo remove + `audit_log`, `DeleteGroupMedia` idempotency | Covered (unit, gRPC, and live MinIO) | `photosService.test.js`, `photosApi.test.js`, `mediaGrpcPhotos.test.js`, `tcMedEdgeCases.test.js`, `b19Minio.integration.test.js` |

## Expense Service (`services/expense-service/test/`)

| ID | Feature / Check | Status | Test File(s) |
|---|---|---|---|
| `TC-EXP-01` | Effective rules (`ORG > REGION > GLOBAL`), admin authz, `audit_log` | Covered | `rulesService.test.js`, `rulesApi.test.js` |
| `TC-EXP-02` | `EQUAL` split (even, 1 participant, leftover `0.01`/`0.02`) | Covered | `splitEngine.test.js`, `expensesApi.test.js`, `tcExpEdgeCases.test.js` |
| `TC-EXP-03` | `AMOUNT` split (exact match, `0.00` share allowed, negative/mismatch rejected) | Covered | `splitEngine.test.js`, `tcExpEdgeCases.test.js` |
| `TC-EXP-04` | `PERCENT` split (largest remainder, `99.99` total rejected, duplicate participant rejected) | Covered | `splitEngine.test.js`, `tcExpEdgeCases.test.js` |
| `TC-EXP-05` | Expense rules (`R-EXP-1` disabled `403`, `R-EXP-2` max amount `400`, `R-EXP-3` max participants `400`) | Covered | `splitEngine.test.js`, `b19Settlements.integration.test.js` |
| `TC-EXP-06` | Expense CRUD (`create`, `list`, `get`, `cancel`), payer/admin authz, missing expense `404` | Covered | `expensesApi.test.js`, `splitEngine.test.js`, `tcExpEdgeCases.test.js` |
| `TC-EXP-07` | Balances and simplify-debts calculation + Redis cache | Covered (including live Redis) | `debtSimplifier.test.js`, `balancesApi.test.js`, `b19Settlements.integration.test.js` |
| `TC-EXP-08` | Settlement recording and idempotency | Covered (concurrent retries, conflicting keys or amounts, and persisted balance changes) | `b19Settlements.integration.test.js` |

## Run Locally

```powershell
npm --prefix services/media-service ci
npm --prefix services/expense-service ci
npm --prefix services/media-service test
npm --prefix services/expense-service test
```

The **Media and Expense tests (B-19)** CI job runs both suites with PostgreSQL, Redis, and MinIO. To exercise the same integration tests locally, point these variables at dedicated test instances before running the commands above:

- `B19_DATABASE_URL` — PostgreSQL URL with permission to create test schemas.
- `B19_REDIS_URL` — Redis URL for the Expense balance-cache test.
- `B19_MINIO_URL`, `B19_MINIO_ACCESS_KEY`, `B19_MINIO_SECRET_KEY` — MinIO endpoint and credentials with permission to create test buckets.

With no integration settings, the regular unit, REST, and gRPC tests run and the two live-infrastructure tests are skipped. The live tests exercise the service handlers with real storage and databases. APISIX and Group Service deployment are outside their scope.
