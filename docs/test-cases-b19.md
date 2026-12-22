# B-19: Test Cases Traceability (`TC-MED-01..07`, `TC-EXP-01..08`) — Part 1 of 6

Maps the test case IDs for **Media Service** and **Expense Service** to automated tests covering features finished as of **2026-12-21**.

## Media Service (`services/media-service/test/`)

| ID | Feature / Check | Status | Test File(s) |
|---|---|---|---|
| `TC-MED-01` | Effective rules (`ORG > REGION > GLOBAL`), Redis cache hit/invalidation, admin authz, `audit_log` | Covered | `rulesService.test.js`, `rulesApi.test.js` |
| `TC-MED-02` | Album CRUD, creator/admin authz, `R-MED-1` and `R-MED-3` | Covered | `albumsService.test.js`, `albumsApi.test.js` |
| `TC-MED-03` | Upload URL rules (`R-MED-1`, `R-MED-2` incl. exact boundary, `R-MED-4`, MIME allowlist, UUID `objectKey`) | Covered | `photosService.test.js`, `photosApi.test.js`, `tcMedEdgeCases.test.js` |
| `TC-MED-04` | Upload confirm (`statObject`, `R-MED-1`, empty file `0` bytes, `R-MED-2`, `R-MED-4`, duplicate `409`, cache invalidation) | Covered | `photosService.test.js`, `photosApi.test.js`, `tcMedEdgeCases.test.js` |
| `TC-MED-05` | Album delete removes originals + thumbnails; `300 px` `sharp` thumbnail generation | Partial | `albumsService.test.js` (delete cleanup on `main`); thumbnail tests on branch `feat/b-06-part3-thumbnails` (`cf667d9`) |
| `TC-MED-06` | `GetGroupStorageUsage` gRPC RPC | Planned (Parts 2–6) | — |
| `TC-MED-07` | `DeleteGroupMedia` gRPC RPC + live MinIO E2E | Planned (Parts 2–6) | — |

## Expense Service (`services/expense-service/test/`)

| ID | Feature / Check | Status | Test File(s) |
|---|---|---|---|
| `TC-EXP-01` | Effective rules (`ORG > REGION > GLOBAL`), admin authz, `audit_log` | Covered | `rulesService.test.js`, `rulesApi.test.js` |
| `TC-EXP-02` | `EQUAL` split (even, 1 participant, leftover `0.01`/`0.02`) | Covered | `splitEngine.test.js`, `expensesApi.test.js`, `tcExpEdgeCases.test.js` |
| `TC-EXP-03` | `AMOUNT` split (exact match, `0.00` share allowed, negative/mismatch rejected) | Covered | `splitEngine.test.js`, `tcExpEdgeCases.test.js` |
| `TC-EXP-04` | `PERCENT` split (largest remainder, `99.99` total rejected, duplicate participant rejected) | Covered | `splitEngine.test.js`, `tcExpEdgeCases.test.js` |
| `TC-EXP-05` | Expense rules (`R-EXP-1` disabled `403`, `R-EXP-2` max amount `400`, `R-EXP-3` max participants `400`) | Covered | `splitEngine.test.js` |
| `TC-EXP-06` | Expense CRUD (`create`, `list`, `get`, `cancel`), payer/admin authz, missing expense `404` | Covered | `expensesApi.test.js`, `splitEngine.test.js`, `tcExpEdgeCases.test.js` |
| `TC-EXP-07` | Balances and simplify-debts calculation | Planned (Parts 2–6) | — |
| `TC-EXP-08` | Settlement recording and idempotency | Planned (Parts 2–6) | — |

## Run Locally

```powershell
cd services/media-service; npm test
cd ../expense-service; npm test
```
