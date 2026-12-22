import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import grpc from '@grpc/grpc-js';
import protoLoader from '@grpc/proto-loader';
import {
  validateCreateAlbumBody,
  validateUpdateAlbumBody,
  validateUuid,
} from '../src/albums/albumsValidation.js';
import { createAlbumsService } from '../src/albums/albumsService.js';
import { config } from '../src/config.js';
import { createMediaGrpcServer, startGrpcServer } from '../src/grpc/mediaGrpcServer.js';
import { createStorageHelper } from '../src/minio.js';
import { buildAlbumCacheKey } from '../src/redis.js';

const GROUP_ID = '11111111-1111-1111-1111-111111111111';
const ALBUM_ID = '22222222-2222-2222-2222-222222222222';
const OWNER_ID = '33333333-3333-3333-3333-333333333333';
const OTHER_ID = '44444444-4444-4444-4444-444444444444';

describe('albumsValidation', () => {
  it('validates UUIDs and trims strings', () => {
    assert.equal(validateUuid(` ${GROUP_ID} `, 'groupId'), GROUP_ID);
    assert.throws(() => validateUuid('bad-id', 'groupId'), (err) => err.status === 400);
  });

  it('validates create album payloads', () => {
    assert.deepEqual(validateCreateAlbumBody({ name: '  Goa Trip  ', description: '  Photos  ' }), {
      name: 'Goa Trip',
      description: 'Photos',
      eventId: null,
    });
    assert.throws(() => validateCreateAlbumBody({ name: '' }), (err) => err.status === 400);
    assert.throws(
      () => validateCreateAlbumBody({ name: 'Trip', eventId: 'not-uuid' }),
      (err) => err.status === 400 && err.fieldErrors[0].field === 'eventId'
    );
  });

  it('validates update album payloads', () => {
    assert.deepEqual(validateUpdateAlbumBody({ name: 'Renamed' }), { name: 'Renamed' });
    assert.deepEqual(validateUpdateAlbumBody({ description: null }), { description: null });
    assert.throws(() => validateUpdateAlbumBody({}), (err) => err.status === 400);
  });
});

describe('createStorageHelper (MinIO)', () => {
  it('creates missing bucket and removes objects cleanly', async () => {
    const calls = [];
    const fakeMinio = {
      async bucketExists(name) {
        calls.push(['bucketExists', name]);
        return false;
      },
      async makeBucket(name) {
        calls.push(['makeBucket', name]);
      },
      async removeObjects(bucket, keys) {
        calls.push(['removeObjects', bucket, keys]);
      },
      async statObject(bucket, key) {
        calls.push(['statObject', bucket, key]);
        return { size: 1234 };
      },
      async getObject(bucket, key) {
        calls.push(['getObject', bucket, key]);
        return (async function* () {
          yield Buffer.from('hello ');
          yield Buffer.from('world');
        })();
      },
      async putObject(bucket, key, buffer, size, meta) {
        calls.push(['putObject', bucket, key, size, meta]);
      },
    };

    const storage = createStorageHelper(fakeMinio, 'circleup-media');
    assert.equal(await storage.ensureBucket(), true);
    assert.equal(await storage.removeObjects(['g1/a1/p1.jpg']), 1);
    assert.equal(await storage.removeObjects([]), 0);
    assert.deepEqual(await storage.statObject('g1/a1/p1.jpg'), { size: 1234 });
    assert.equal((await storage.getObjectBuffer('g1/a1/p1.jpg')).toString('utf8'), 'hello world');
    assert.equal(
      await storage.putObjectBuffer('thumbs/g1/a1/p1.jpg', Buffer.from('abc'), 'image/jpeg'),
      'thumbs/g1/a1/p1.jpg'
    );
    assert.deepEqual(calls, [
      ['bucketExists', 'circleup-media'],
      ['makeBucket', 'circleup-media'],
      ['removeObjects', 'circleup-media', ['g1/a1/p1.jpg']],
      ['statObject', 'circleup-media', 'g1/a1/p1.jpg'],
      ['getObject', 'circleup-media', 'g1/a1/p1.jpg'],
      ['putObject', 'circleup-media', 'thumbs/g1/a1/p1.jpg', 3, { 'Content-Type': 'image/jpeg' }],
    ]);
  });

  it('safely no-ops when MinIO client is null', async () => {
    const storage = createStorageHelper(null, 'circleup-media');
    assert.equal(await storage.ensureBucket(), false);
    assert.equal(await storage.removeObjects(['k1']), 0);
    await assert.rejects(() => storage.presignedPutUrl('k1'));
    await assert.rejects(() => storage.statObject('k1'));
    await assert.rejects(() => storage.getObjectBuffer('k1'));
    await assert.rejects(() => storage.putObjectBuffer('k1', Buffer.from('x'), 'image/jpeg'));
  });
});

describe('buildAlbumCacheKey', () => {
  it('matches infra/redis/README.md format', () => {
    assert.equal(buildAlbumCacheKey(ALBUM_ID), `circleup:media:album:${ALBUM_ID}`);
  });
});

describe('createAlbumsService rules, caching, authz, and MinIO cleanup', () => {
  it('enforces R-MED-1 (mediaEnabled) and R-MED-3 (maxAlbumsPerGroup)', async () => {
    const disabledRules = {
      async getEffectiveRules() {
        return { mediaEnabled: false, maxFileSizeMb: 10, maxAlbumsPerGroup: 2, maxItemsPerAlbum: 100 };
      },
    };
    const svc1 = createAlbumsService({ pool: {}, rulesService: disabledRules, storage: null, albumCache: null });
    await assert.rejects(
      () => svc1.createAlbum({ groupId: GROUP_ID, userId: OWNER_ID, name: 'Trip', description: null, eventId: null }),
      (err) => err.status === 403
    );

    const limitRules = {
      async getEffectiveRules() {
        return { mediaEnabled: true, maxFileSizeMb: 10, maxAlbumsPerGroup: 2, maxItemsPerAlbum: 100 };
      },
    };
    const fakeClient = {
      async query(sql) {
        if (sql.includes('COUNT(*)')) return { rows: [{ album_count: 2 }] };
        return { rows: [] };
      },
      release() {},
    };
    const svc2 = createAlbumsService({
      pool: { async connect() { return fakeClient; } },
      rulesService: limitRules,
      storage: null,
      albumCache: null,
    });
    await assert.rejects(
      () => svc2.createAlbum({ groupId: GROUP_ID, userId: OWNER_ID, name: 'Third', description: null, eventId: null }),
      (err) => err.status === 409
    );
  });

  it('caches getAlbum, enforces creator/admin authz, and deletes MinIO objects on album delete', async () => {
    const cacheMap = new Map();
    const removedKeys = [];
    let dbSelects = 0;

    const albumRow = {
      id: ALBUM_ID,
      group_id: GROUP_ID,
      name: 'Goa Trip',
      description: 'Day 1',
      created_by: OWNER_ID,
      event_id: null,
      item_count: 2,
      created_at: new Date('2026-12-21T00:00:00.000Z'),
      updated_at: new Date('2026-12-21T00:00:00.000Z'),
    };

    const albumCache = {
      async get(id) { return cacheMap.get(id) || null; },
      async set(id, val) { cacheMap.set(id, val); },
      async invalidate(id) { cacheMap.delete(id); },
    };

    const storage = {
      async removeObjects(keys) {
        removedKeys.push(...keys);
        return keys.length;
      },
    };

    const pool = {
      async query(sql) {
        dbSelects += 1;
        if (sql.startsWith('UPDATE albums')) {
          return { rows: [{ ...albumRow, name: 'Updated' }] };
        }
        return { rows: [albumRow] };
      },
      async connect() {
        return {
          async query(sql) {
            if (sql.includes('FOR UPDATE')) return { rows: [{ id: ALBUM_ID, created_by: OWNER_ID }] };
            if (sql.includes('SELECT object_key')) {
              return {
                rows: [
                  { object_key: 'groups/g1/p1.jpg', thumbnail_key: 'thumbs/g1/p1.jpg' },
                  { object_key: 'groups/g1/p2.jpg', thumbnail_key: null },
                ],
              };
            }
            return { rows: [] };
          },
          release() {},
        };
      },
    };

    const service = createAlbumsService({ pool, rulesService: {}, storage, albumCache });

    // Cache miss -> DB read -> cache set -> cache hit skips DB
    const first = await service.getAlbum(ALBUM_ID);
    assert.equal(dbSelects, 1);
    const second = await service.getAlbum(ALBUM_ID);
    assert.equal(dbSelects, 1);
    assert.deepEqual(second, first);

    // Non-owner non-admin cannot update or delete
    await assert.rejects(
      () => service.updateAlbum(ALBUM_ID, { userId: OTHER_ID, role: 'USER' }, { name: 'Hack' }),
      (err) => err.status === 403
    );
    await assert.rejects(
      () => service.deleteAlbum(ALBUM_ID, { userId: OTHER_ID, role: 'USER' }),
      (err) => err.status === 403
    );

    // Owner delete removes MinIO originals + thumbnails and clears cache
    const delRes = await service.deleteAlbum(ALBUM_ID, { userId: OWNER_ID, role: 'USER' });
    assert.deepEqual(delRes, { deleted: true, albumId: ALBUM_ID, removedObjects: 3 });
    assert.deepEqual(removedKeys, ['groups/g1/p1.jpg', 'thumbs/g1/p1.jpg', 'groups/g1/p2.jpg']);
    assert.equal(cacheMap.size, 0);
  });
});

describe('mediaGrpcServer album RPCs', () => {
  it('serves GetAlbum and ListGroupAlbums with INVALID_ARGUMENT and NOT_FOUND errors', async () => {
    const album = {
      id: ALBUM_ID,
      groupId: GROUP_ID,
      name: 'Trip',
      description: 'Fun',
      createdBy: OWNER_ID,
      eventId: null,
      itemCount: 3,
      createdAt: '2026-12-21T01:02:03.456Z',
    };

    const fakeAlbums = {
      async getAlbum(id) {
        if (id !== ALBUM_ID) {
          const err = new Error('Album not found');
          err.status = 404;
          throw err;
        }
        return album;
      },
      async listGroupAlbums(gid) {
        return { items: gid === GROUP_ID ? [album] : [], total: gid === GROUP_ID ? 1 : 0 };
      },
    };

    const server = createMediaGrpcServer({}, config.protoPath, fakeAlbums);
    const port = await startGrpcServer(server, 0);

    const def = protoLoader.loadSync(config.protoPath, { keepCase: true, longs: Number, defaults: true });
    const MediaClient = grpc.loadPackageDefinition(def).circleup.media.v1.MediaService;
    const client = new MediaClient(`127.0.0.1:${port}`, grpc.credentials.createInsecure());

    try {
      const getRes = await new Promise((resolve, reject) => {
        client.GetAlbum({ album_id: ALBUM_ID }, (err, res) => (err ? reject(err) : resolve(res)));
      });
      assert.equal(getRes.album.album_id, ALBUM_ID);
      assert.equal(getRes.album.name, 'Trip');
      assert.equal(getRes.album.item_count, 3);
      assert.equal(getRes.album.event_id, '');

      const listRes = await new Promise((resolve, reject) => {
        client.ListGroupAlbums({ group_id: GROUP_ID }, (err, res) => (err ? reject(err) : resolve(res)));
      });
      assert.equal(listRes.albums.length, 1);

      await assert.rejects(
        () =>
          new Promise((resolve, reject) => {
            client.GetAlbum({ album_id: '' }, (err, res) => (err ? reject(err) : resolve(res)));
          }),
        (err) => err.code === grpc.status.INVALID_ARGUMENT
      );

      await assert.rejects(
        () =>
          new Promise((resolve, reject) => {
            client.GetAlbum({ album_id: OTHER_ID }, (err, res) => (err ? reject(err) : resolve(res)));
          }),
        (err) => err.code === grpc.status.NOT_FOUND
      );
    } finally {
      client.close();
      await new Promise((resolve) => server.tryShutdown(resolve));
    }
  });
});
