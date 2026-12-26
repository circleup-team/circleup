# Restore drill log (B-21)

Each run of [`infra/backup/drill.mjs`](../../infra/backup/drill.mjs) goes here, newest first.
How to run it: [`infra/backup/README.md`](../../infra/backup/README.md#drill).

| Date | Stack | Data | Restore time | Result | Run by |
|---|---|---|---|---|---|
| 2026-12-26 05:38 UTC | Demo server (`ops/restore-restart-edge`) | 9 databases, 210 rows, 4 MinIO objects | **112.8 s** | **PASSED** | Ops (demo server) |
| 2026-12-26 05:07 UTC | Demo server (`main`, before fix) | 9 databases, 197 rows, 2 MinIO objects | **104.7 s** | **FAILED** (3 API checks; stale gateway upstreams) | Ops (demo server) |
| 2026-12-24 | Local Docker (Engine 29.10.2), `main` at `2f453f9` | 8 databases, 882 rows, 24 MinIO objects (13.4 MB) | **37.0 s** | **PASSED** | Person D (for E-04) |

## Restore drill 2026-12-26T05:38:20.062Z (run e6b0bb)

1. Known data: user drill-e6b0bb@example.com, group b13aee1e-fa67-45f2-8335-0beea729c80f, album 0ce08e4a-cc37-4ea2-832c-938c29272d75, photo 0aa127ae-6234-44a5-a744-2fe2436399d3 (sha256 6b7fa434f92a...)
2. Backup: 9 databases (auth_db, call_db, chat_db, events_db, expense_db, group_db, location_db, media_db, payment_db), 210 rows, 4 MinIO objects, in 104.3 s. Folder: `backups/2026-12-26T05-38-20Z`

| Database | Dump size | Tables | Rows |
|---|---|---|---|
| auth_db | 20.8 KB | 5 | 106 |
| call_db | 18.2 KB | 7 | 16 |
| chat_db | 23.3 KB | 10 | 26 |
| events_db | 12.9 KB | 6 | 2 |
| expense_db | 12.6 KB | 6 | 4 |
| group_db | 24.3 KB | 10 | 38 |
| location_db | 11.6 KB | 5 | 4 |
| media_db | 13.7 KB | 7 | 9 |
| payment_db | 15.0 KB | 6 | 5 |
| MinIO /data | 9.1 KB | | 4 objects |

3. Disaster: dropped every database (left: none) and emptied MinIO (0 objects left).
4. Restore: 112.8 s in total, from checksum check to all services healthy again.
   Per part: auth_db 0.3 s, call_db 0.4 s, chat_db 0.4 s, events_db 0.3 s, expense_db 0.3 s, group_db 0.4 s, location_db 0.3 s, media_db 0.3 s, payment_db 0.3 s, minio 1.0 s.
5. Checks after restore:
   - PASS: row counts of every table match the backup (210 rows in 9 databases)
   - PASS: MinIO object count matches (4 objects)
   - PASS: the drill user can log in (login 200)
   - PASS: the group is back with its owner ("Drill e6b0bb")
   - PASS: the photo downloads byte for byte (sha256 6b7fa434f92a... matches)

**Drill PASSED**: restore took 112.8 s.

## Restore drill 2026-12-26T04:58:59.862Z (run bf9f9d)

1. Known data: user drill-bf9f9d@example.com, group e5fb12b3-385e-4150-b48e-c598a65337d4, album 851534a4-1b68-4106-887a-d8e808d2222e, photo 011c44d0-fb7a-4015-a218-3c98a2e51638 (sha256 6b7fa434f92a...)
2. Backup: 9 databases (auth_db, call_db, chat_db, events_db, expense_db, group_db, location_db, media_db, payment_db), 197 rows, 2 MinIO objects, in 105.3 s. Folder: `backups/2026-12-26T04-59-00Z`

| Database | Dump size | Tables | Rows |
|---|---|---|---|
| auth_db | 20.1 KB | 5 | 97 |
| call_db | 18.1 KB | 7 | 16 |
| chat_db | 23.2 KB | 10 | 26 |
| events_db | 12.8 KB | 6 | 2 |
| expense_db | 12.5 KB | 6 | 4 |
| group_db | 24.1 KB | 10 | 36 |
| location_db | 11.6 KB | 5 | 4 |
| media_db | 13.5 KB | 7 | 7 |
| payment_db | 15.0 KB | 6 | 5 |
| MinIO /data | 7.4 KB | | 2 objects |

3. Disaster: dropped every database (left: none) and emptied MinIO (0 objects left).
4. Restore: 104.7 s in total, from checksum check to all services healthy again.
   Per part: auth_db 0.6 s, call_db 0.3 s, chat_db 0.4 s, events_db 0.3 s, expense_db 0.3 s, group_db 0.4 s, location_db 0.3 s, media_db 0.3 s, payment_db 0.3 s, minio 1.0 s.
5. Checks after restore:
   - PASS: row counts of every table match the backup (197 rows in 9 databases)
   - PASS: MinIO object count matches (2 objects)
   - FAIL: the drill user can log in (POST /api/v1/auth/login: HTTP 502 <html>
<head><title>502 Bad Gateway</title></head>
<body>
<center><h1>502 Bad Gateway</h1></center>
<hr><center>openresty</center>
<p><em>Powered by <a hre)
   - FAIL: the group is back with its owner (GET /api/groups/e5fb12b3-385e-4150-b48e-c598a65337d4: HTTP 403 <html>
<head><title>403 Forbidden</title></head>
<body>
<center><h1>403 Forbidden</h1></center>
<hr><center>openresty</center>
<p><em>Powered by <a href="h)
   - FAIL: the photo downloads byte for byte (GET /api/v1/photos/011c44d0-fb7a-4015-a218-3c98a2e51638/download-url: HTTP 403 <html>
<head><title>403 Forbidden</title></head>
<body>
<center><h1>403 Forbidden</h1></center>
<hr><center>openresty</center>
<p><em>Powered by <a href="h)

**Drill FAILED**: restore took 104.7 s.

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
