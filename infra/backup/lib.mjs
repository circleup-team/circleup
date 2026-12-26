// Shared helpers for backup.mjs, restore.mjs and drill.mjs (B-21).
// Everything runs through `docker compose`, so no PostgreSQL or MinIO tools are needed on the host.
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const PG_USER = process.env.POSTGRES_USER || 'circleup';
// postgres:16-alpine is already pulled for the stack and has tar + gzip.
export const TAR_IMAGE = process.env.BACKUP_TAR_IMAGE || 'postgres:16-alpine';

export function compose(args, { input, encoding = 'utf8' } = {}) {
  return execFileSync('docker', ['compose', ...args], {
    cwd: REPO_ROOT,
    input,
    encoding,
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
}

export function docker(args, opts = {}) {
  return execFileSync('docker', args, { cwd: REPO_ROOT, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], ...opts });
}

export const psql = (db, sql) =>
  compose(['exec', '-T', 'postgres', 'psql', '-U', PG_USER, '-d', db, '-v', 'ON_ERROR_STOP=1', '-tAc', sql]).trim();

/** Every service database (auth_db, group_db, ..., payment_db when present). */
export function listDatabases() {
  return psql('postgres', "SELECT datname FROM pg_database WHERE datname LIKE '%\\_db' ESCAPE '\\' ORDER BY 1")
    .split(/\r?\n/)
    .filter(Boolean);
}

/** Exact row count of every table in the public schema (not the planner's estimate). */
export function rowCounts(db) {
  const out = psql(
    db,
    `SELECT table_name || '=' || (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM %I.%I', table_schema, table_name), false, true, '')))[1]::text
       FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name`
  );
  return Object.fromEntries(out.split(/\r?\n/).filter(Boolean).map((line) => {
    const i = line.lastIndexOf('=');
    return [line.slice(0, i), Number(line.slice(i + 1))];
  }));
}

/** Runs a command and streams its stdout into a file; resolves with the byte count. */
export function spawnToFile(cmd, args, file) {
  return new Promise((resolve, reject) => {
    const out = fs.createWriteStream(file);
    const child = spawn(cmd, args, { cwd: REPO_ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (d) => { stderr += d; });
    child.stdout.pipe(out);
    child.on('error', reject);
    child.on('close', (code) => {
      out.close(() => {
        if (code !== 0) reject(new Error(`${cmd} ${args.join(' ')} exited ${code}: ${stderr.trim().slice(0, 400)}`));
        else resolve(fs.statSync(file).size);
      });
    });
  });
}

/** Runs a command with a file as its stdin. */
export function spawnFromFile(cmd, args, file) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd: REPO_ROOT, stdio: ['pipe', 'pipe', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (d) => { stderr += d; });
    child.stdout.resume();
    fs.createReadStream(file).pipe(child.stdin);
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve(stderr) : reject(new Error(`${cmd} ${args.join(' ')} exited ${code}: ${stderr.trim().slice(0, 400)}`))));
  });
}

export function sha256File(file) {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

export function containerOf(service) {
  const id = compose(['ps', '-q', service]).trim();
  if (!id) throw new Error(`service ${service} is not running`);
  return id;
}

/**
 * The CircleUp application services (everything named *-service in the Compose file).
 * Read from `compose config`, not `compose ps`: ps lists only running services, and after they
 * are stopped an empty list would turn `compose stop` into "stop the whole stack", PostgreSQL too.
 */
export function appServices() {
  const services = compose(['config', '--services']).split(/\r?\n/).filter((s) => s.endsWith('-service'));
  if (services.length === 0) throw new Error('No *-service found in the Compose file; run this from the repo root');
  return services;
}

export const minioObjectCount = () =>
  Number(docker(['run', '--rm', '--volumes-from', containerOf('minio'), '--entrypoint', 'sh', TAR_IMAGE, '-c',
    "find /data -type f -name xl.meta -not -path '/data/.minio.sys/*' | wc -l"]).trim());

export const seconds = (ms) => `${(ms / 1000).toFixed(1)} s`;
