# B-19: Test Cases Traceability (`TC-MED-01..07`, `TC-EXP-01..08`) — Part 2 of 6

Maps the test case IDs for **Media Service** and **Expense Service** to automated tests covering features finished as of **2026-12-22**.

## Media Service (`services/media-service/test/`)

| ID | Feature / Check | Status | Test File(s) |
|---|---|---|---|
| `TC-MED-01` | Effective rules (`ORG > REGION > GLOBAL`), Redis cache hit/invalidation, admin authz, `audit_log` | Covered | `rulesService.test.js`, `rulesApi.test.js` |
| `TC-MED-02` | Album CRUD, creator/admin authz, `R-MED-1` and `R-MED-3` | Covered | `albumsService.test.js`, `albumsApi.test.js` |
| `TC-MED-03` | Upload URL rules (`R-MED-1`, `R-MED-2` incl. exact boundary, `R-MED-4`, MIME allowlist, UUID `objectKey`) | Covered | `photosService.test.js`, `photosApi.test.js`, `tcMedEdgeCases.test.js` |
| `TC-MED-04` | Upload confirm (`statObject`, `R-MED-1`, empty file `0` bytes, `R-MED-2`, `R-MED-4`, duplicate `409`, cache invalidation) | Covered | `photosService.test.js`, `photosApi.test.js`, `tcMedEdgeCases.test.js` |
| `TC-MED-05` | Album delete removes originals + thumbnails; `300 px` `sharp` thumbnail generation | Covered | `albumsService.test.js`, `thumbnail.test.js`, `photosService.test.js` |
| `TC-MED-06` | `GetGroupStorageUsage` REST/gRPC + album photo listing & download URL | Covered | `photosService.test.js`, `photosApi.test.js`, `mediaGrpcPhotos.test.js`, `tcMedEdgeCases.test.js` |
| `TC-MED-07` | Photo delete, admin photo remove + `audit_log`, `DeleteGroupMedia` idempotency | Covered (unit/gRPC; live MinIO E2E in Parts 3–6) | `photosService.test.js`, `photosApi.test.js`, `mediaGrpcPhotos.test.js`, `tcMedEdgeCases.test.js` |

## Expense Service (`services/expense-service/test/`)

| ID | Feature / Check | Status | Test File(s) |
|---|---|---|---|
| `TC-EXP-01` | Effective rules (`ORG > REGION > GLOBAL`), admin authz, `audit_log` | Covered | `rulesService.test.js`, `rulesApi.test.js` |
| `TC-EXP-02` | `EQUAL` split (even, 1 participant, leftover `0.01`/`0.02`) | Covered | `splitEngine.test.js`, `expensesApi.test.js`, `tcExpEdgeCases.test.js` |
| `TC-EXP-03` | `AMOUNT` split (exact match, `0.00` share allowed, negative/mismatch rejected) | Covered | `splitEngine.test.js`, `tcExpEdgeCases.test.js` |
| `TC-EXP-04` | `PERCENT` split (largest remainder, `99.99` total rejected, duplicate participant rejected) | Covered | `splitEngine.test.js`, `tcExpEdgeCases.test.js` |
| `TC-EXP-05` | Expense rules (`R-EXP-1` disabled `403`, `R-EXP-2` max amount `400`, `R-EXP-3` max participants `400`) | Covered | `splitEngine.test.js` |
| `TC-EXP-06` | Expense CRUD (`create`, `list`, `get`, `cancel`), payer/admin authz, missing expense `404` | Covered | `expensesApi.test.js`, `splitEngine.test.js`, `tcExpEdgeCases.test.js` |
| `TC-EXP-07` | Balances and simplify-debts calculation + Redis cache | On branch `feat/b-12-expense-balances-part1` | `debtSimplifier.test.js`, `balancesApi.test.js` |
| `TC-EXP-08` | Settlement recording and idempotency | Planned (Parts 3–6) | — |

## Run Locally

```powershell
cd services/media-service; npm test
cd ../expense-service; npm test
```
