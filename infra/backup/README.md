# Backups and restore (B-21)

Scripts that back up every CircleUp database and the MinIO photo store, restore them, and
prove the restore works with a timed drill. They only need Node 22+ and Docker on the host:
PostgreSQL and MinIO tools run inside the existing containers through `docker compose`.

Run every command from the repo root, with the stack up (`docker compose up -d`).

| Script | What it does |
|---|---|
| [`backup.mjs`](backup.mjs) | Writes one backup folder under `backups/` (ignored by Git) |
| [`restore.mjs`](restore.mjs) | Checks a backup's checksums, replaces the live data with it, and verifies the result |
| [`drill.mjs`](drill.mjs) | Puts in known data, backs up, deletes everything, restores, and checks it all came back |
| [`lib.mjs`](lib.mjs) | Shared helpers |

## What is in a backup

| File | Contents |
|---|---|
| `<db>.dump` | `pg_dump -Fc` of each `*_db` database (auth, group, call, events, location, media, expense, payment). Table owners are kept. |
| `globals.sql` | Roles (`pg_dumpall --globals-only`), needed only on a brand-new PostgreSQL volume |
| `minio-data.tar.gz` | The whole MinIO `/data` volume: photos, thumbnails and bucket metadata |
| `manifest.json` | Git commit, SHA-256 of every file, exact row count of every table, MinIO object count, and whether the services were stopped |

**Not in a backup:**

- **Redis.** It holds only caches and short-lived state: rules caches, live positions, ringing calls, settlement receipts and the JWT blacklist. The services rebuild or expire all of it, and PostgreSQL keeps the settlement idempotency keys. The restore does not touch Redis. If Redis itself is lost, the one gap is the blacklist: a token revoked by logout keeps working until it expires.
- **Secrets and certificates.** `.env` and `infra/certs/` (the CA key and service keys) are not copied. Keep them in the team's password manager. Without the same `.env` passwords and CA, a restored stack will not start. If the CA is lost, run `infra/certs/generate-certs.sh` to make a new one and every service certificate.
- **LiveKit and APISIX.** They have no data to keep. Their config is in Git.

## Back up

```bash
node infra/backup/backup.mjs                   # online: services keep running
node infra/backup/backup.mjs --stop-services   # exact copy: about 10-20 s of downtime
node infra/backup/backup.mjs --keep 14         # keep the newest 14 folders (default 7)
node infra/backup/backup.mjs --out D:/cu-backup/2026-12-24
```

Online backups are safe to restore: each database dump is one consistent snapshot. The row
counts in the manifest are read just after each dump, though, so a table written during the
copy can differ by a few rows, and `restore.mjs` reports that as a difference with a note.
Use `--stop-services` when you want the restore check to be exact (the drill does).

The local stack is about 14 MB and takes about 10 s online. Copy the folder off the machine
(another disk or cloud storage), because a backup on the same disk does not survive a lost disk.

**Schedule:** once a day is enough for the demo stack (at most a day of data is lost). On
Windows, add a Task Scheduler task that runs `node infra/backup/backup.mjs --keep 7` in the repo
folder; on Linux, use a cron line such as `30 2 * * * cd /srv/circleup && node infra/backup/backup.mjs --keep 7`.

## Nightly backup to S3

[`backup-to-s3.sh`](backup-to-s3.sh) is the server's nightly job: it runs `backup.mjs` (services stay
up), uploads the newest `backups/` folder to S3 with `aws s3 cp --recursive`, and only then deletes
local backup folders older than 7 days. It uses the server's IAM role, so there are no keys in the
script.

Set `BACKUP_BUCKET` to the bucket name (the script fails if it is empty); `AWS_REGION` defaults to
`ap-southeast-2`.

Install it as `/etc/cron.d/circleup-backup`:

```
30 21 * * * root BACKUP_BUCKET=circleup-demo-backups-611065451014 /home/ssm-user/circleup/infra/backup/backup-to-s3.sh >> /var/log/circleup-backup.log 2>&1
```

21:30 UTC is 03:00 IST. The server role can upload to the bucket but not delete from it, so old
backups are pruned locally here and kept in S3 (expire them with a bucket lifecycle rule if needed).

## Restore

```bash
node infra/backup/restore.mjs backups/2026-12-24T06-52-20Z --yes
node infra/backup/restore.mjs backups/2026-12-24T06-52-20Z --yes --only auth_db,group_db
node infra/backup/restore.mjs backups/2026-12-24T06-52-20Z --yes --skip-minio
```

`--yes` is required because this **replaces** the live data. In order, the script:

1. Checks every file's SHA-256 against `manifest.json` and stops before changing anything if one is damaged.
2. Stops the `*-service` containers so nothing writes during the restore. PostgreSQL, Redis and MinIO stay up.
3. Applies `globals.sql`. Existing roles only produce notices.
4. Runs `pg_restore --clean --if-exists --create` for each database, which drops it and creates it again from the dump.
5. Empties the MinIO volume and unpacks the archive into it, with MinIO stopped.
6. Runs `docker compose up -d --wait` for the services, then restarts APISIX and Caddy (if present) so the gateway and front door pick up the new upstream addresses instead of returning 502/403.
7. Compares every table's row count and the MinIO object count with the manifest.

It exits 0 only when every count matches and every service is healthy. Otherwise it lists the
differences and exits 1.

**Restoring on a new machine:** clone the repo at the backup's `gitCommit` (in `manifest.json`),
put back `.env` and `infra/certs/`, run `docker compose up -d --wait`, then run the restore. On
the new volume `init.sql` first creates empty databases; the restore replaces them.

## Drill

```bash
NODE_EXTRA_CA_CERTS=infra/certs/ca/ca.crt node infra/backup/drill.mjs --yes [--log <file>]
```

**Only for a local or rehearsal stack:** it deletes all data on purpose. It signs up a user
through APISIX and creates a group, an album and a photo. Then it takes a backup with
`--stop-services`, drops every database (`DROP DATABASE ... WITH (FORCE)`) and empties MinIO.
Next it runs the restore and times it. Finally it checks that the counts match, the user can
log in, the group is there, and the photo downloads byte for byte. It writes `drill-log.md`
into the backup folder.

Run it again after a schema or Compose change, and at least once before a release. Record each
run in [`docs/ops/restore-drill-log.md`](../../docs/ops/restore-drill-log.md).

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| `checksum ... does not match the manifest` | The backup file is damaged or was edited. Use another backup. |
| `services did not all become healthy` | The data is restored, but a service did not start. Check its log with `docker compose logs <service>`. Before #199, `payment-service` stayed unhealthy because it had no Redis host. |
| `database "payment_db" does not exist` when starting the stack | An old PostgreSQL volume from before C-21. `init.sql` runs only on a new volume, so create the role and database by hand as `init.sql` does, or restore a backup that has `payment_db`. |
| `Missing certificates` from a new service | Docker created the missing `.crt`/`.key` mount paths as empty folders. Delete them and run `infra/certs/generate-certs.sh`, which keeps the CA and adds missing leaf certificates. |
