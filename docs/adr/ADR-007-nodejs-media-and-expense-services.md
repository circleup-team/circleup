# ADR-007: Media and Expense Services in Node.js/Express, with Their Own Migration Runner

- **Status:** Accepted (records a decision already in the code)
- **Date:** 2026-12-24
- **Deciders:** Media and Expense owner (Person B, tasks B-04 to B-19), with the team at checkpoint CP2

## Context

The build plan (`CircleUp_Requirements_and_Build_Plan.pdf`) and the first version of the Tech Stack document said all seven services would use Java 21 and Spring Boot, with Flyway for database migrations.

Five services do: `auth`, `group`, `call`, `events` and `location`. The other two, `media-service` and `expense-service`, were written in **Node.js 22 with Express 5** from their first commit (B-04, 2026-12-21, PR #44). They use:

| Concern | Spring Boot services | `media-service`, `expense-service` |
|---|---|---|
| HTTP | Spring MVC | Express 5 |
| gRPC (server and client) | grpc-java via `libs/common` (`MtlsChannelFactory`) | `@grpc/grpc-js` + `@grpc/proto-loader`, loading the same `proto/src/main/proto/*.proto` files |
| Database access | Spring Data JPA / JDBC | `pg` (node-postgres) |
| Migrations | Flyway (`classpath:db/migration/V*.sql`) | `src/migrate.js`, reading `migrations/V*.sql` |
| Redis | Spring Data Redis | `redis` (node-redis 5) |
| Object storage | — | `minio` SDK (media only) |
| Image processing | — | `sharp` for thumbnails (media only) |
| Tests | JUnit 5, Mockito, Testcontainers | `node:test`, real PostgreSQL/Redis/MinIO in the B-19 integration tests |

By CP2 (T-04, PR #151) both Node services passed the same checks as the Java ones. They serve HTTPS behind APISIX, verify the APISIX client certificate before trusting `X-User-*` headers, and call Group Service's `IsMember` over mTLS gRPC. One admin rule per service changes behaviour without a restart.

Rewriting them in Spring Boot now, four days before the 28 Dec review, would mean redoing B-04 to B-19 (albums, uploads, thumbnails, splits, balances, settlements, 67+ tests) with no change visible to users.

## Decision

1. **Keep `media-service` and `expense-service` in Node.js/Express.** CircleUp is a polyglot microservice system. The contract between services is the `.proto` files and the REST API behind APISIX, not the language.
2. **Keep their own migration runner (`src/migrate.js`)** instead of Flyway. It runs at startup (`server.js` calls `runMigrations` before the server listens) and follows Flyway's rules on purpose:
   - files named `V<number>__<description>.sql`, applied in numeric order;
   - each file runs in its own transaction, together with the row that records it;
   - applied files are recorded in a `schema_migrations` table (version, filename, SHA-256 checksum, time);
   - the service refuses to start if an already-applied file has changed (checksum mismatch). A change needs a new `V<next>__*.sql` file, the same rule as Flyway.
3. **Everything that must be the same across services stays the same in both languages:** one database per service (`media_db`, `expense_db`), gRPC contracts from `proto/`, mTLS with the shared CircleUp CA, the `ApiError` JSON error shape, and the scoped rule model (ORG over REGION over GLOBAL, cached in Redis, admin changes take effect at once).

## Why not Flyway in the Node services

Flyway is a JVM tool. Running it from Node would need either a Java runtime inside the `node:22-alpine` image, or a separate Flyway container in Compose that must finish before the service starts. Either adds a moving part that can break on demo day. The runner is about 80 lines, covered by the service tests, and keeps the same file names and rules. A team member who knows Flyway can read the `migrations/` folder without learning anything new.

## Alternatives Considered

- **Rewrite both services in Spring Boot:** matches the original plan, but costs several days of work and retesting just before the review, for no change users can see. Rejected.
- **Use the Flyway CLI image as a one-shot Compose job per Node database:** possible, but adds two containers and a startup ordering rule, and local `npm start` would no longer migrate. Rejected for now. It remains an option if the services are later deployed somewhere startup migrations are not wanted.
- **A Node migration library (node-pg-migrate, Knex, Umzug):** each brings its own file format and table, which is further from Flyway than the current runner. Rejected.

## Consequences

### Positive
- The finished, tested media and expense features ship as they are.
- `sharp` and the MinIO SDK fit naturally for thumbnails and presigned uploads.
- Shows that the gRPC and REST contracts really are language-neutral: Java and Node services call each other through the same `.proto` files.

### Negative and mitigations
- **Two toolchains** (Maven and npm). CI runs both: the Maven job and the "Media and Expense tests (B-19)" job in `.github/workflows/ci.yml`.
- **Shared Java code in `libs/common` is not reused.** The Node services have their own small copies of the error shape, gateway trust check and mTLS client (`src/security/`, `src/middleware/`). Changes to those rules must be made in both places. T-04 and the B-19 security tests check that they behave the same.
- **No Flyway features such as `repair`, `baseline` or undo.** We do not use them in the Java services either. If needed, the `schema_migrations` table can be fixed by hand, the same way as `flyway_schema_history`.
- **The plan and the Tech Stack document were out of date.** The Tech Stack document now says Spring Boot is used in five services, Node.js/Express in two, and Flyway or the Node runner depending on the service. This ADR is linked from `docs/architecture.md`.
