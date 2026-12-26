// B-21: restore a backup made by backup.mjs.
//
//   node infra/backup/restore.mjs <backup-dir> --yes [--only auth_db,group_db] [--skip-minio]
//
// Replaces the live data. It checks every file's SHA-256 against manifest.json first, stops the
// *-service containers so nothing writes during the restore, recreates each database from its
// dump (pg_restore --clean --create), replaces the MinIO volume contents, starts the services
// again, waits until they are healthy, and compares row counts with the manifest.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PG_USER, TAR_IMAGE, appServices, compose, containerOf, listDatabases, minioObjectCount,
  rowCounts, seconds, sha256File, spawnFromFile,
} from './lib.mjs';

export function verifyBackup(dir) {
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  for (const [file, sum] of Object.entries(manifest.files)) {
    const actual = sha256File(path.join(dir, file));
    if (actual !== sum) throw new Error(`${file} is damaged: checksum ${actual} does not match the manifest`);
  }
  return manifest;
}

// After the services start, APISIX and Caddy keep the old upstream addresses and return 502/403
// until they are restarted; the local dev stack has no caddy.
async function restartEdge(log) {
  const edge = ['apisix', 'caddy'].filter((name) => {
    try { return compose(['ps', '-q', name]).trim() !== ''; } catch { return false; }
  });
  if (edge.length === 0) return;
  log(`  restarting ${edge.join(', ')}`);
  try {
    compose(['restart', ...edge]);
  } catch (err) {
    log(`  could not restart ${edge.join(', ')}: ${err.message}`);
  }
  await new Promise((r) => setTimeout(r, 5000));
}

export async function runRestore(dir, { only, skipMinio = false, log = console.log } = {}) {
  const started = Date.now();
  const manifest = verifyBackup(dir);
  const dbs = Object.keys(manifest.databases).filter((db) => !only || only.includes(db));
  log(`Checksums OK for ${Object.keys(manifest.files).length} files; restoring ${dbs.join(', ')}${skipMinio ? '' : ' and MinIO'}`);

  const services = appServices();
  log(`  stopping ${services.join(', ')}`);
  compose(['stop', ...services]);
  const timings = {};
  let startError = null;
  try {
    // Roles first, for a PostgreSQL that never ran init.sql. Existing roles only give notices.
    await spawnFromFile('docker', ['compose', 'exec', '-T', 'postgres', 'psql', '-U', PG_USER, '-d', 'postgres', '-q'], path.join(dir, 'globals.sql')).catch(() => {});

    for (const db of dbs) {
      const t0 = Date.now();
      // --create with --clean drops the database (if it exists) and creates it again from the dump.
      await spawnFromFile('docker', ['compose', 'exec', '-T', 'postgres', 'pg_restore', '-U', PG_USER, '-d', 'postgres', '--clean', '--if-exists', '--create', '--exit-on-error'], path.join(dir, manifest.databases[db].file));
      timings[db] = Date.now() - t0;
      log(`  ${db} restored (${seconds(timings[db])})`);
    }

    if (!skipMinio && manifest.minio?.file) {
      const t0 = Date.now();
      const minio = containerOf('minio');
      compose(['stop', 'minio']);
      await spawnFromFile('docker', ['run', '--rm', '-i', '--volumes-from', minio, '--entrypoint', 'sh', TAR_IMAGE, '-c',
        'find /data -mindepth 1 -delete && tar xzf - -C /data'], path.join(dir, manifest.minio.file));
      compose(['start', 'minio']);
      timings.minio = Date.now() - t0;
      log(`  minio restored (${seconds(timings.minio)})`);
    }
  } finally {
    log(`  starting ${services.join(', ')}`);
    try {
      compose(['up', '-d', '--wait', ...services]);
    } catch (err) {
      // Report it with the data checks below instead of hiding them behind a Compose error.
      startError = (String(err.stdout || '') + String(err.stderr || '')).match(/container \S+ is unhealthy|[^\n]*error[^\n]*/i)?.[0] || err.message;
    }
    await restartEdge(log);
  }

  // Compare what is in the databases now with what the backup recorded.
  const mismatches = [];
  if (startError) mismatches.push(`services did not all become healthy: ${startError}`);
  const present = new Set(listDatabases());
  for (const db of dbs) {
    if (!present.has(db)) { mismatches.push(`${db}: missing after restore`); continue; }
    const now = rowCounts(db);
    for (const [table, rows] of Object.entries(manifest.databases[db].rows)) {
      if (now[table] !== rows) mismatches.push(`${db}.${table}: ${now[table]} rows, backup had ${rows}`);
    }
  }
  let objects = null;
  if (!skipMinio && manifest.minio?.file) {
    objects = minioObjectCount();
    if (objects !== manifest.minio.objects) mismatches.push(`minio: ${objects} objects, backup had ${manifest.minio.objects}`);
  }
  if (manifest.servicesStopped === false && mismatches.some((m) => m.includes(' rows, backup had '))) {
    mismatches.push('note: this backup was taken with the services running, so tables written during the copy '
      + 'can differ by a few rows; back up with --stop-services for an exact check');
  }
  const durationMs = Date.now() - started;
  log(mismatches.length ? `Restore finished with differences:\n  ${mismatches.join('\n  ')}` : `Restore verified: every table and object count matches the backup (${seconds(durationMs)})`);
  return { manifest, timings, mismatches, objects, durationMs };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = process.argv[2];
  const onlyAt = process.argv.indexOf('--only');
  if (!dir || !process.argv.includes('--yes')) {
    console.error('Usage: node infra/backup/restore.mjs <backup-dir> --yes [--only db1,db2] [--skip-minio]\nThis replaces the live databases and photos; --yes confirms it.');
    process.exit(2);
  }
  runRestore(path.resolve(dir), {
    only: onlyAt > 0 ? process.argv[onlyAt + 1].split(',') : undefined,
    skipMinio: process.argv.includes('--skip-minio'),
  }).then(({ mismatches }) => process.exit(mismatches.length ? 1 : 0)).catch((err) => {
    console.error(`Restore FAILED: ${err.message}`);
    process.exit(1);
  });
}
