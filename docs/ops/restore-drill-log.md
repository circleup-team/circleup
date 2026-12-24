# Restore drill log (B-21)

Each run of [`infra/backup/drill.mjs`](../../infra/backup/drill.mjs) goes here, newest first.
How to run it: [`infra/backup/README.md`](../../infra/backup/README.md#drill).

| Date | Stack | Data | Restore time | Result | Run by |
|---|---|---|---|---|---|
| 2026-12-24 | Local Docker (Engine 29.10.2), `main` at `2f453f9` | 8 databases, 882 rows, 24 MinIO objects (13.4 MB) | **37.0 s** | **PASSED** | Person D (for E-04) |

## 2026-12-24, run 7cccb1: PASSED

1. Known data through APISIX: user `drill-7cccb1@example.com`, group `a017a704-…`, album `824ad3e6-…`, photo `6c39bc14-…` (1×1 PNG, sha256 `6b7fa434f92a…`).
2. Backup with `--stop-services`: 8 databases (auth_db, call_db, events_db, expense_db, group_db, location_db, media_db, payment_db), 882 rows, 24 MinIO objects. It took 41.1 s, including stopping the services and waiting for them to be healthy again. An online backup of the same stack took 9.5 s.
3. Disaster: `DROP DATABASE … WITH (FORCE)` for every database (none left) and MinIO emptied (0 objects left).
4. Restore: **37.0 s** from checksum check to all 8 services healthy again. The databases took 0.7–0.9 s each and MinIO 2.5 s; the rest is the services starting.
5. Checks after restore:
   - PASS: row counts of every table match the backup (882 rows in 8 databases)
   - PASS: MinIO object count matches (24 objects)
   - PASS: the drill user can log in (`200`)
   - PASS: the group is back with its owner
   - PASS: the photo downloads byte for byte (sha256 matches)

The run before it (a5e654, before `--stop-services` was added; the drill stopped the services itself) also PASSED, in 38.0 s. Two earlier runs failed at the restore step; problems 1 and 2 below explain why.

### Problems the drill found

1. **`payment-service` (C-21) never becomes healthy on `main`** (fixed in #199, merged). `libs/common` brings in Spring Data Redis, so Actuator health checks Redis, but `payment.compose.yml` gave no Redis host and it tried `localhost:6379`. `docker compose up --wait`, which the restore ends with, failed. On a checkout without #199 the data is still restored correctly, but the restore reports `services did not all become healthy`.
2. **The restore stopped the whole stack when run from the drill** (fixed in this PR). The list of app services came from `docker compose ps --services`, which lists only running services. The drill had already stopped them, so the list was empty, and `docker compose stop` with no names stopped PostgreSQL too, in the middle of the restore. The list now comes from `docker compose config --services`, and an empty list is an error.
3. **A local volume from before C-21 has no `payment_db`.** `infra/postgres/init.sql` runs only on a new volume, so after pulling C-21 the service could not start until the role and database were created by hand. Anyone with an older volume needs to do the same, or run `docker compose down -v` (which loses local data) or restore a backup.
4. **Row counts in an online backup can be off by a few rows** if services write during the copy, which would make the restore check fail for no real reason. `backup.mjs --stop-services` now makes an exact copy, the manifest records which kind it is, and the restore adds a note when an online backup differs.

### Not covered yet

- Restoring onto a **brand-new machine or PostgreSQL volume** (the role-creation path through `globals.sql`). This drill dropped the databases but kept the roles and the volume.
- Copying backups **off the machine** and running a **scheduled** backup. Both are in the runbook; nobody has set them up yet (E-04).
- Redis loss: not backed up by design (see the runbook).
