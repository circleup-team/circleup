import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import pg from 'pg';
import { createApp } from '../src/app.js';
import { runMigrations } from '../src/migrate.js';
import sharp from 'sharp';
import { createAlbumsService } from '../src/albums/albumsService.js';
import { createMinioClient, createStorageHelper } from '../src/minio.js';
import { createPhotosService } from '../src/photos/photosService.js';
import { createRulesCache } from '../src/redis.js';
import { createRulesService } from '../src/rules/rulesService.js';

test('TC-MED-03 to 07: upload, download and remove originals and thumbnails in MinIO', {
  skip: !process.env.B19_MINIO_URL,
  timeout: 60_000,
}, async (t) => {
  assert.ok(process.env.B19_DATABASE_URL, 'B19_DATABASE_URL must point to the test database');
  assert.ok(process.env.B19_MINIO_ACCESS_KEY && process.env.B19_MINIO_SECRET_KEY,
    'Set credentials for the test MinIO instance');
  const suffix = randomUUID().replaceAll('-', '');
  const connectionString = process.env.B19_DATABASE_URL;
  const schema = 'b19_media_' + suffix;
  const admin = new pg.Pool({ connectionString });
  const pool = new pg.Pool({ connectionString, options: '-c search_path=' + schema });
  t.after(async () => {
    try {
      await pool.end();
      await admin.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
    } finally {
      await admin.end();
    }
  });
  await admin.query('CREATE SCHEMA ' + schema);
  await runMigrations(pool);

  const bucket = 'b19-media-' + suffix;
  const url = new URL(process.env.B19_MINIO_URL);
  const useSSL = url.protocol === 'https:';
  const minio = createMinioClient({
    endPoint: url.hostname,
    port: url.port ? Number(url.port) : useSSL ? 443 : 80,
    useSSL,
    accessKey: process.env.B19_MINIO_ACCESS_KEY,
    secretKey: process.env.B19_MINIO_SECRET_KEY,
  });
  const storage = createStorageHelper(minio, bucket);
  await storage.ensureBucket();
  t.after(async () => {
    const keys = [];
    for await (const item of minio.listObjectsV2(bucket, '', true)) keys.push(item.name);
    await storage.removeObjects(keys);
    await minio.removeBucket(bucket);
  });

  const groupId = randomUUID();
  const userId = randomUUID();
  const adminId = randomUUID();
  const rulesService = createRulesService({ pool, cache: createRulesCache(null) });
  const photosService = createPhotosService({ pool, rulesService, storage });
  const albumsService = createAlbumsService({ pool, rulesService, storage });
  const server = createApp({ rulesService, photosService, albumsService }).listen(0, '127.0.0.1');
  t.after(() => new Promise((resolve, reject) => server.close((err) => err ? reject(err) : resolve())));
  await once(server, 'listening');
  const group = '/groups/' + groupId;

  async function request(path, { method = 'GET', body, role = 'USER', status = 200 } = {}) {
    const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/v1' + path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'X-User-Id': role === 'ADMIN' ? adminId : userId,
        'X-User-Role': role,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    assert.equal(response.status, status, method + ' ' + path + ': ' + text);
    return text ? JSON.parse(text) : null;
  }

  const image = await sharp({
    create: { width: 600, height: 400, channels: 3, background: '#4488cc' },
  }).png().toBuffer();
  const album = await request(group + '/albums', { method: 'POST', body: { name: 'Trip' }, status: 201 });

  async function upload() {
    const contentType = 'image/png';
    const info = await request(group + '/photos/upload-url', {
      method: 'POST', status: 201, body: { albumId: album.id, contentType, sizeBytes: image.length },
    });
    const put = await fetch(info.uploadUrl, { method: 'PUT', headers: { 'Content-Type': contentType }, body: image });
    assert.ok(put.ok, 'MinIO PUT failed: ' + put.status);
    const photo = await request(group + '/photos/confirm', {
      method: 'POST', status: 201, body: { albumId: album.id, contentType, objectKey: info.objectKey },
    });
    assert.ok(photo.thumbnailKey, 'Confirmation did not persist the thumbnail key');
    assert.equal(photo.sizeBytes, image.length);
    return photo;
  }

  async function assertRemoved(photo) {
    for (const key of [photo.objectKey, photo.thumbnailKey]) {
      await assert.rejects(storage.statObject(key), { code: 'NotFound' });
    }
  }

  const photo = await upload();
  const photos = await request('/albums/' + album.id + '/photos');
  assert.deepEqual(photos.items.map(({ id }) => id), [photo.id]);
  const usage = await request(group + '/storage');
  assert.deepEqual(usage, { groupId, albumCount: 1, itemCount: 1, totalBytes: image.length });
  const links = await request('/photos/' + photo.id + '/download-url');
  const original = await fetch(links.downloadUrl);
  assert.ok(original.ok);
  assert.deepEqual(Buffer.from(await original.arrayBuffer()), image);
  const thumb = await fetch(links.thumbnailUrl);
  assert.ok(thumb.ok);
  const { width, height } = await sharp(Buffer.from(await thumb.arrayBuffer())).metadata();
  assert.deepEqual({ width, height }, { width: 300, height: 200 });

  await request('/admin/photos/' + photo.id, { method: 'DELETE', status: 403 });
  const removed = await request('/admin/photos/' + photo.id, { method: 'DELETE', role: 'ADMIN' });
  assert.equal(removed.removedObjects, 2);
  await assertRemoved(photo);
  const audit = await pool.query('SELECT actor_id, action FROM audit_log WHERE target_scope_id = $1', [photo.id]);
  assert.deepEqual(audit.rows, [{ actor_id: adminId, action: 'ADMIN_DELETE_PHOTO' }]);

  const remaining = await upload();
  assert.deepEqual(await photosService.deleteGroupMedia(groupId), { deletedAlbumsCount: 1, deletedItemsCount: 1 });
  await assertRemoved(remaining);
  assert.deepEqual(await photosService.deleteGroupMedia(groupId), { deletedAlbumsCount: 0, deletedItemsCount: 0 });
  assert.deepEqual(await request(group + '/storage'), { groupId, albumCount: 0, itemCount: 0, totalBytes: 0 });
});
