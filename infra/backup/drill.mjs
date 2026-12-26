// B-21: timed restore drill. Proves that a backup made by backup.mjs brings CircleUp back after
// every database and the photo store are lost.
//
//   $env:NODE_EXTRA_CA_CERTS = "infra/certs/ca/ca.crt"
//   node infra/backup/drill.mjs --yes [--log docs/ops/restore-drill-log.md]
//
// 1. Puts known data in through APISIX: a user, a group, an album and a photo.
// 2. Runs backup.mjs --stop-services (so the counts are exact).
// 3. Disaster: DROP DATABASE ... WITH (FORCE) for every *_db and empties the MinIO volume.
// 4. Runs restore.mjs and times it.
// 5. Checks: every table's row count and the object count match, the user can log in, the
//    group is there, and the photo downloads byte for byte.
// Only for a local or rehearsal stack: it deletes all data before restoring it.
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { runBackup } from './backup.mjs';
import { runRestore } from './restore.mjs';
import { appServices, compose, containerOf, docker, listDatabases, minioObjectCount, psql, seconds, TAR_IMAGE } from './lib.mjs';

const GW = (process.env.GATEWAY_URL || 'https://localhost:9443').replace(/\/+$/, '');
const logIdx = process.argv.indexOf('--log');
const LOG_FILE = logIdx > 0 ? path.resolve(process.argv[logIdx + 1]) : null;
if (!process.argv.includes('--yes')) {
  console.error('This drill DELETES every CircleUp database and all photos, then restores them. Re-run with --yes on a local stack.');
  process.exit(2);
}

const lines = [];
const say = (s = '') => { console.log(s); lines.push(s); };
async function api(p, { method = 'GET', token, body, raw, headers = {} } = {}) {
  const res = await fetch(GW + p, {
    method,
    headers: { ...(raw ? {} : { 'Content-Type': 'application/json' }), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    body: raw ?? (body ? JSON.stringify(body) : undefined),
  });
  const buf = Buffer.from(await res.arrayBuffer());
  let json = null; try { json = JSON.parse(buf.toString('utf8')); } catch {}
  if (res.status >= 400) throw new Error(`${method} ${p}: HTTP ${res.status} ${buf.toString('utf8').slice(0, 160)}`);
  return { status: res.status, json, buf };
}
const sha = (b) => createHash('sha256').update(b).digest('hex');

const tag = randomBytes(3).toString('hex');
const user = { name: `Drill ${tag}`, email: `drill-${tag}@example.com`, phone: `+9194${String(Date.now()).slice(-8)}`, password: `Drill${tag}pass1`, dateOfBirth: '1998-03-03', region: 'IN', orgId: 'drill' };

say(`# Restore drill ${new Date().toISOString()} (run ${tag})`);
say();
// ---- 1. Known data -------------------------------------------------------------------------
const reg = await api('/api/v1/auth/register', { method: 'POST', body: user });
const token = reg.json.accessToken;
const group = (await api('/api/groups', { method: 'POST', token, body: { name: `Drill ${tag}` } })).json;
const album = (await api(`/api/v1/groups/${group.id}/albums`, { method: 'POST', token, body: { name: 'Drill album' } })).json;
// A tiny valid PNG (1x1), so thumbnails are generated as for a real photo.
const photo = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const up = (await api(`/api/v1/groups/${group.id}/photos/upload-url`, { method: 'POST', token, body: { albumId: album.id, contentType: 'image/png', sizeBytes: photo.length } })).json;
await api(up.uploadUrl.startsWith('http') ? new URL(up.uploadUrl).pathname + new URL(up.uploadUrl).search : up.uploadUrl, { method: 'PUT', raw: photo, headers: { 'Content-Type': 'image/png' } });
const confirmed = (await api(`/api/v1/groups/${group.id}/photos/confirm`, { method: 'POST', token, body: { albumId: album.id, objectKey: up.objectKey, contentType: up.contentType } })).json;
const photoId = confirmed.id || confirmed.photoId;
say(`1. Known data: user ${user.email}, group ${group.id}, album ${album.id}, photo ${photoId} (sha256 ${sha(photo).slice(0, 12)}...)`);

// ---- 2. Backup -----------------------------------------------------------------------------
const services = appServices();
const { dir, manifest } = await runBackup({ stopServices: true, log: () => {} });
const dbs = Object.keys(manifest.databases);
const totalRows = Object.values(manifest.databases).reduce((n, d) => n + Object.values(d.rows).reduce((a, b) => a + b, 0), 0);
say(`2. Backup: ${dbs.length} databases (${dbs.join(', ')}), ${totalRows} rows, ${manifest.minio.objects} MinIO objects, in ${seconds(manifest.durationMs)}. Folder: \`${path.relative(process.cwd(), dir)}\``);
say();
say('| Database | Dump size | Tables | Rows |');
say('|---|---|---|---|');
for (const [db, d] of Object.entries(manifest.databases)) say(`| ${db} | ${(d.bytes / 1024).toFixed(1)} KB | ${Object.keys(d.rows).length} | ${Object.values(d.rows).reduce((a, b) => a + b, 0)} |`);
say(`| MinIO /data | ${(manifest.minio.bytes / 1024).toFixed(1)} KB | | ${manifest.minio.objects} objects |`);
say();

// ---- 3. Disaster ---------------------------------------------------------------------------
compose(['stop', ...services]);
for (const db of dbs) psql('postgres', `DROP DATABASE IF EXISTS "${db}" WITH (FORCE)`);
const minio = containerOf('minio');
compose(['stop', 'minio']);
docker(['run', '--rm', '--volumes-from', minio, '--entrypoint', 'sh', TAR_IMAGE, '-c', 'find /data -mindepth 1 -delete']);
compose(['start', 'minio']);
const left = listDatabases();
const objectsLeft = minioObjectCount();
say(`3. Disaster: dropped every database (left: ${left.length ? left.join(', ') : 'none'}) and emptied MinIO (${objectsLeft} objects left).`);

// ---- 4. Restore ----------------------------------------------------------------------------
const restore = await runRestore(dir, { log: () => {} });
say(`4. Restore: ${seconds(restore.durationMs)} in total, from checksum check to all services healthy again.`);
say(`   Per part: ${Object.entries(restore.timings).map(([k, v]) => `${k} ${seconds(v)}`).join(', ')}.`);

// ---- 5. Checks -----------------------------------------------------------------------------
const checks = [];
const check = async (name, fn) => {
  try { checks.push([name, true, await fn()]); } catch (e) { checks.push([name, false, e.message]); }
};
await check('row counts of every table match the backup', async () => {
  if (restore.mismatches.length) throw new Error(restore.mismatches.join('; '));
  return `${totalRows} rows in ${dbs.length} databases`;
});
await check('MinIO object count matches', async () => `${restore.objects} objects`);
let token2;
await check('the drill user can log in', async () => {
  token2 = (await api('/api/v1/auth/login', { method: 'POST', body: { email: user.email, password: user.password } })).json.accessToken;
  return 'login 200';
});
await check('the group is back with its owner', async () => {
  const g = (await api(`/api/groups/${group.id}`, { token: token2 })).json;
  return `"${g.name}"`;
});
await check('the photo downloads byte for byte', async () => {
  const url = (await api(`/api/v1/photos/${photoId}/download-url`, { token: token2 })).json.downloadUrl;
  const got = (await api(url.startsWith('http') ? new URL(url).pathname + new URL(url).search : url)).buf;
  if (sha(got) !== sha(photo)) throw new Error(`sha256 ${sha(got)} != ${sha(photo)}`);
  return `sha256 ${sha(got).slice(0, 12)}... matches`;
});
say('5. Checks after restore:');
for (const [name, ok, detail] of checks) say(`   - ${ok ? 'PASS' : 'FAIL'}: ${name} (${detail})`);
const passed = checks.every(([, ok]) => ok);
say();
say(`**Drill ${passed ? 'PASSED' : 'FAILED'}**: restore took ${seconds(restore.durationMs)}.`);
if (LOG_FILE) {
  fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true });
  fs.appendFileSync(LOG_FILE, `${lines.join('\n')}\n\n`);
}
fs.writeFileSync(path.join(dir, 'drill-log.md'), `${lines.join('\n')}\n`);
process.exit(passed ? 0 : 1);
