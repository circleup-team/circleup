// B-21: back up every CircleUp database and the MinIO photo store.
//
//   node infra/backup/backup.mjs [--out <dir>] [--keep <n>] [--stop-services]
//
// --stop-services stops the *-service containers during the copy (about 10-20 s of downtime)
// so every row count in the manifest is exact. Without it the backup is online: each database
// dump is consistent, but tables written during the copy can differ by a few rows from the
// counts restore.mjs checks against.
//
// Writes to backups/<UTC time>/ (ignored by Git):
//   <db>.dump          pg_dump custom format, one per *_db database
//   globals.sql        roles (pg_dumpall --globals-only), for a brand-new PostgreSQL
//   minio-data.tar.gz  the MinIO /data volume (photos, thumbnails, bucket metadata)
//   manifest.json      sizes, SHA-256 checksums and exact row counts, used by restore.mjs
// Redis is not backed up: it only holds caches and short-lived state (live positions,
// ringing calls, idempotency receipts) that the services rebuild or that expire anyway.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PG_USER, REPO_ROOT, TAR_IMAGE, appServices, compose, containerOf, listDatabases, minioObjectCount,
  rowCounts, seconds, sha256File, spawnToFile,
} from './lib.mjs';

export async function runBackup({ out, keep, stopServices = false, log = console.log } = {}) {
  const started = Date.now();
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').replace(/-\d{3}Z$/, 'Z');
  const dir = path.resolve(out || path.join(REPO_ROOT, 'backups', stamp));
  fs.mkdirSync(dir, { recursive: true });
  const manifest = { createdAt: new Date().toISOString(), gitCommit: '', servicesStopped: stopServices, databases: {}, files: {}, minio: {} };
  try {
    manifest.gitCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim();
  } catch { /* not a git checkout */ }

  const services = stopServices ? appServices() : [];
  if (services.length) {
    log(`  stopping ${services.join(', ')} for an exact copy`);
    compose(['stop', ...services]);
  }
  try {
    for (const db of listDatabases()) {
      const t0 = Date.now();
      const file = path.join(dir, `${db}.dump`);
      // -Fc: compressed and restorable table by table. Owners are kept, so each service's role
      // (auth_user, group_user, ...) owns its tables again after a restore.
      const bytes = await spawnToFile('docker', ['compose', 'exec', '-T', 'postgres', 'pg_dump', '-U', PG_USER, '-Fc', '-d', db], file);
      manifest.databases[db] = { file: path.basename(file), bytes, rows: rowCounts(db) };
      log(`  ${db}: ${bytes} bytes, ${Object.keys(manifest.databases[db].rows).length} tables (${seconds(Date.now() - t0)})`);
    }

    const globals = path.join(dir, 'globals.sql');
    await spawnToFile('docker', ['compose', 'exec', '-T', 'postgres', 'pg_dumpall', '-U', PG_USER, '--globals-only'], globals);

    const t0 = Date.now();
    const tarball = path.join(dir, 'minio-data.tar.gz');
    const bytes = await spawnToFile('docker', ['run', '--rm', '--volumes-from', containerOf('minio'), '--entrypoint', 'tar', TAR_IMAGE, 'czf', '-', '-C', '/data', '.'], tarball);
    manifest.minio = { file: path.basename(tarball), bytes, objects: minioObjectCount() };
    log(`  minio: ${bytes} bytes, ${manifest.minio.objects} objects (${seconds(Date.now() - t0)})`);
  } finally {
    if (services.length) compose(['up', '-d', '--wait', ...services]);
  }

  for (const f of fs.readdirSync(dir).filter((f) => f !== 'manifest.json')) {
    manifest.files[f] = sha256File(path.join(dir, f));
  }
  manifest.durationMs = Date.now() - started;
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));

  if (keep && !out) prune(path.dirname(dir), keep, log);
  log(`Backup written to ${dir} in ${seconds(manifest.durationMs)}`);
  return { dir, manifest };
}

/** Keeps the newest `keep` backup folders that have a manifest. */
function prune(root, keep, log) {
  const dirs = fs.readdirSync(root)
    .filter((d) => fs.existsSync(path.join(root, d, 'manifest.json')))
    .sort()
    .reverse();
  for (const old of dirs.slice(keep)) {
    fs.rmSync(path.join(root, old), { recursive: true, force: true });
    log(`  removed old backup ${old}`);
  }
}

function arg(name) {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runBackup({ out: arg('--out'), keep: Number(arg('--keep')) || 7, stopServices: process.argv.includes('--stop-services') }).catch((err) => {
    console.error(`Backup FAILED: ${err.message}`);
    process.exit(1);
  });
}
