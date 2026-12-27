import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createPhotosService } from '../src/photos/photosService.js';
import {
  getExtensionForContentType,
  isThumbnailContentType,
  validateConfirmPhotoBody,
  validateUploadUrlBody,
} from '../src/photos/photosValidation.js';

const GROUP_ID = '11111111-1111-1111-1111-111111111111';
const OTHER_GROUP_ID = '99999999-9999-9999-9999-999999999999';
const ALBUM_ID = '22222222-2222-2222-2222-222222222222';
const ACTOR = { userId: '33333333-3333-3333-3333-333333333333', role: 'USER', orgId: 'college-a', region: 'IN' };

const DEFAULT_RULES = {
  mediaEnabled: true,
  maxFileSizeMb: 5,
  maxAlbumsPerGroup: 20,
  maxItemsPerAlbum: 2,
};

function makeFakePool({ albumRow = { id: ALBUM_ID, group_id: GROUP_ID }, itemCount = 0 } = {}) {
  return {
    async query(sql) {
      if (sql.includes('FROM albums')) {
        return { rows: albumRow ? [albumRow] : [] };
      }
      if (sql.includes('COUNT(*)')) {
        return { rows: [{ item_count: itemCount }] };
      }
      throw new Error(`Unexpected SQL: ${sql}`);
    },
  };
}

function makeFakeRulesService(overrides = {}) {
  return {
    async getEffectiveRules() {
      return { ...DEFAULT_RULES, ...overrides };
    },
  };
}

describe('photosValidation', () => {
  it('accepts safe photo, video, and file MIME types and rejects dangerous ones', () => {
    assert.equal(getExtensionForContentType('image/jpeg'), 'jpg');
    assert.equal(getExtensionForContentType(' Image/PNG '), 'png');
    assert.equal(getExtensionForContentType('image/webp'), 'webp');
    assert.equal(getExtensionForContentType('image/gif'), 'gif');
    assert.equal(getExtensionForContentType('video/mp4'), 'mp4');
    assert.equal(getExtensionForContentType('video/webm; codecs=vp9'), 'webm');
    assert.equal(getExtensionForContentType('application/pdf'), 'pdf');
    assert.equal(getExtensionForContentType('text/plain'), 'txt');
    assert.equal(getExtensionForContentType('text/html'), null);
    assert.equal(getExtensionForContentType('image/svg+xml'), null);
    assert.equal(getExtensionForContentType('application/x-msdownload'), null);
    assert.equal(getExtensionForContentType('toString'), null);
    assert.equal(isThumbnailContentType('image/jpeg'), true);
    assert.equal(isThumbnailContentType('video/mp4'), false);
    assert.equal(isThumbnailContentType('application/pdf'), false);
  });

  it('validates upload-url body fields', () => {
    const valid = validateUploadUrlBody({
      albumId: ALBUM_ID,
      contentType: 'IMAGE/JPEG',
      sizeBytes: 1024,
    });
    assert.deepEqual(valid, {
      albumId: ALBUM_ID,
      contentType: 'image/jpeg',
      sizeBytes: 1024,
    });

    assert.throws(
      () => validateUploadUrlBody({ albumId: 'bad', contentType: 'text/html', sizeBytes: 0 }),
      (err) => err.status === 400 && err.fieldErrors.length === 3
    );

    assert.throws(
      () => validateUploadUrlBody({ albumId: ALBUM_ID, contentType: 'image/png', sizeBytes: 12.5 }),
      (err) => err.status === 400 && err.fieldErrors[0].field === 'sizeBytes'
    );

    assert.throws(
      () => validateUploadUrlBody([]),
      (err) => err.status === 400
    );
  });
});

describe('photosService.createUploadUrl', () => {
  it('returns 403 when media is disabled (R-MED-1)', async () => {
    const service = createPhotosService({
      pool: makeFakePool(),
      rulesService: makeFakeRulesService({ mediaEnabled: false }),
      storage: { async presignedPutUrl() { return 'http://minio.local/put'; } },
    });

    await assert.rejects(
      () => service.createUploadUrl({
        groupId: GROUP_ID,
        actor: ACTOR,
        albumId: ALBUM_ID,
        contentType: 'image/jpeg',
        sizeBytes: 1024,
      }),
      (err) => err.status === 403 && err.message.includes('R-MED-1')
    );
  });

  it('returns 400 when file exceeds maxFileSizeMb (R-MED-2)', async () => {
    const service = createPhotosService({
      pool: makeFakePool(),
      rulesService: makeFakeRulesService({ maxFileSizeMb: 5 }),
      storage: { async presignedPutUrl() { return 'http://minio.local/put'; } },
    });

    await assert.rejects(
      () => service.createUploadUrl({
        groupId: GROUP_ID,
        actor: ACTOR,
        albumId: ALBUM_ID,
        contentType: 'image/png',
        sizeBytes: 5 * 1024 * 1024 + 1,
      }),
      (err) => err.status === 400 && err.message.includes('R-MED-2')
    );
  });

  it('returns 404 when album is missing or belongs to another group', async () => {
    const missingService = createPhotosService({
      pool: makeFakePool({ albumRow: null }),
      rulesService: makeFakeRulesService(),
      storage: { async presignedPutUrl() { return 'http://minio.local/put'; } },
    });
    await assert.rejects(
      () => missingService.createUploadUrl({
        groupId: GROUP_ID,
        actor: ACTOR,
        albumId: ALBUM_ID,
        contentType: 'image/jpeg',
        sizeBytes: 1024,
      }),
      (err) => err.status === 404
    );

    const wrongGroupService = createPhotosService({
      pool: makeFakePool({ albumRow: { id: ALBUM_ID, group_id: OTHER_GROUP_ID } }),
      rulesService: makeFakeRulesService(),
      storage: { async presignedPutUrl() { return 'http://minio.local/put'; } },
    });
    await assert.rejects(
      () => wrongGroupService.createUploadUrl({
        groupId: GROUP_ID,
        actor: ACTOR,
        albumId: ALBUM_ID,
        contentType: 'image/jpeg',
        sizeBytes: 1024,
      }),
      (err) => err.status === 404
    );
  });

  it('returns 409 when album reaches maxItemsPerAlbum (R-MED-4)', async () => {
    const service = createPhotosService({
      pool: makeFakePool({ itemCount: 2 }),
      rulesService: makeFakeRulesService({ maxItemsPerAlbum: 2 }),
      storage: { async presignedPutUrl() { return 'http://minio.local/put'; } },
    });

    await assert.rejects(
      () => service.createUploadUrl({
        groupId: GROUP_ID,
        actor: ACTOR,
        albumId: ALBUM_ID,
        contentType: 'image/webp',
        sizeBytes: 1024,
      }),
      (err) => err.status === 409 && err.message.includes('R-MED-4')
    );
  });

  it('returns 503 when MinIO storage is not configured', async () => {
    const service = createPhotosService({
      pool: makeFakePool(),
      rulesService: makeFakeRulesService(),
      storage: {
        async presignedPutUrl() {
          throw new Error('MinIO storage client is not configured');
        },
      },
    });

    await assert.rejects(
      () => service.createUploadUrl({
        groupId: GROUP_ID,
        actor: ACTOR,
        albumId: ALBUM_ID,
        contentType: 'image/jpeg',
        sizeBytes: 1024,
      }),
      (err) => err.status === 503
    );
  });

  it('returns a presigned PUT URL and UUID-based objectKey', async () => {
    let signedKey;
    let signedExpiry;
    const service = createPhotosService({
      pool: makeFakePool({ itemCount: 1 }),
      rulesService: makeFakeRulesService(),
      storage: {
        async presignedPutUrl(objectKey, expirySeconds) {
          signedKey = objectKey;
          signedExpiry = expirySeconds;
          return `http://minio.local/circleup-media/${objectKey}?sig=test`;
        },
      },
    });

    const result = await service.createUploadUrl({
      groupId: GROUP_ID,
      actor: ACTOR,
      albumId: ALBUM_ID,
      contentType: 'image/jpeg',
      sizeBytes: 5 * 1024 * 1024,
    });

    assert.equal(result.groupId, GROUP_ID);
    assert.equal(result.albumId, ALBUM_ID);
    assert.equal(result.contentType, 'image/jpeg');
    assert.equal(result.expiresInSeconds, 600);
    assert.equal(result.objectKey, `groups/${GROUP_ID}/albums/${ALBUM_ID}/${result.mediaId}.jpg`);
    assert.equal(signedKey, result.objectKey);
    assert.equal(signedExpiry, 600);
    assert.ok(result.uploadUrl.startsWith('http://minio.local/circleup-media/'));
  });
});

describe('validateConfirmPhotoBody', () => {
  it('validates albumId, objectKey, and contentType and sanitizes optional fileName', () => {
    const objectKey = `groups/${GROUP_ID}/albums/${ALBUM_ID}/photo.jpg`;
    assert.deepEqual(
      validateConfirmPhotoBody({ albumId: ALBUM_ID, objectKey, contentType: 'IMAGE/JPEG' }),
      { albumId: ALBUM_ID, objectKey, contentType: 'image/jpeg' }
    );
    assert.deepEqual(
      validateConfirmPhotoBody({
        albumId: ALBUM_ID,
        objectKey: `groups/${GROUP_ID}/albums/${ALBUM_ID}/doc.pdf`,
        contentType: 'application/pdf',
        fileName: '..\\folder/report 2026.pdf',
      }),
      {
        albumId: ALBUM_ID,
        objectKey: `groups/${GROUP_ID}/albums/${ALBUM_ID}/doc.pdf`,
        contentType: 'application/pdf',
        fileName: 'report 2026.pdf',
      }
    );

    assert.throws(
      () => validateConfirmPhotoBody({ albumId: 'bad', objectKey: '../secret', contentType: 'text/html' }),
      (err) => err.status === 400 && err.fieldErrors.length === 3
    );
  });
});

describe('photosService.confirmUpload', () => {
  const validKey = `groups/${GROUP_ID}/albums/${ALBUM_ID}/44444444-4444-4444-4444-444444444444.jpg`;

  function makeTxPool({ albumRow = { id: ALBUM_ID, group_id: GROUP_ID }, itemCount = 0, insertErr = null } = {}) {
    const client = {
      async query(sql, params) {
        if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK' || sql.includes('advisory')) {
          return { rows: [] };
        }
        if (sql.includes('FROM albums')) {
          return { rows: albumRow ? [albumRow] : [] };
        }
        if (sql.includes('COUNT(*)')) {
          return { rows: [{ item_count: itemCount }] };
        }
        if (sql.startsWith('INSERT INTO media_items')) {
          if (insertErr) throw insertErr;
          return {
            rows: [{
              id: '55555555-5555-5555-5555-555555555555',
              album_id: params[0],
              group_id: params[1],
              uploaded_by: params[2],
              object_key: params[3],
              thumbnail_key: null,
              content_type: params[4],
              size_bytes: params[5],
              file_name: params[6] ?? null,
              created_at: new Date('2026-12-21T00:00:00.000Z'),
            }],
          };
        }
        throw new Error(`Unexpected SQL: ${sql}`);
      },
      release() {},
    };
    return { async connect() { return client; } };
  }

  it('rejects objectKey from another group, album, or extension', async () => {
    const service = createPhotosService({
      pool: makeTxPool(),
      rulesService: makeFakeRulesService(),
      storage: { async statObject() { return { size: 1024 }; } },
    });

    await assert.rejects(
      () => service.confirmUpload({
        groupId: GROUP_ID,
        actor: ACTOR,
        albumId: ALBUM_ID,
        objectKey: `groups/${OTHER_GROUP_ID}/albums/${ALBUM_ID}/p.jpg`,
        contentType: 'image/jpeg',
      }),
      (err) => err.status === 400
    );

    await assert.rejects(
      () => service.confirmUpload({
        groupId: GROUP_ID,
        actor: ACTOR,
        albumId: ALBUM_ID,
        objectKey: `groups/${GROUP_ID}/albums/${ALBUM_ID}/p.png`,
        contentType: 'image/jpeg',
      }),
      (err) => err.status === 400
    );
  });

  it('returns 404 when the file does not exist in MinIO', async () => {
    const service = createPhotosService({
      pool: makeTxPool(),
      rulesService: makeFakeRulesService(),
      storage: {
        async statObject() {
          const err = new Error('Not found');
          err.code = 'NotFound';
          throw err;
        },
      },
    });

    await assert.rejects(
      () => service.confirmUpload({
        groupId: GROUP_ID,
        actor: ACTOR,
        albumId: ALBUM_ID,
        objectKey: validKey,
        contentType: 'image/jpeg',
      }),
      (err) => err.status === 404
    );
  });

  it('returns 400 when real MinIO file exceeds maxFileSizeMb (R-MED-2)', async () => {
    const service = createPhotosService({
      pool: makeTxPool(),
      rulesService: makeFakeRulesService({ maxFileSizeMb: 5 }),
      storage: { async statObject() { return { size: 5 * 1024 * 1024 + 1 }; } },
    });

    await assert.rejects(
      () => service.confirmUpload({
        groupId: GROUP_ID,
        actor: ACTOR,
        albumId: ALBUM_ID,
        objectKey: validKey,
        contentType: 'image/jpeg',
      }),
      (err) => err.status === 400 && err.message.includes('R-MED-2')
    );
  });

  it('accepts a confirmed upload at the exact maxFileSizeMb boundary (R-MED-2)', async () => {
    const maxBytes = 5 * 1024 * 1024;
    const service = createPhotosService({
      pool: makeTxPool(),
      rulesService: makeFakeRulesService({ maxFileSizeMb: 5 }),
      storage: { async statObject() { return { size: maxBytes }; } },
    });

    const saved = await service.confirmUpload({
      groupId: GROUP_ID,
      actor: ACTOR,
      albumId: ALBUM_ID,
      objectKey: validKey,
      contentType: 'image/jpeg',
    });
    assert.equal(saved.sizeBytes, maxBytes);
  });

  it('returns 409 on R-MED-4 limit or duplicate confirm', async () => {
    const fullService = createPhotosService({
      pool: makeTxPool({ itemCount: 2 }),
      rulesService: makeFakeRulesService({ maxItemsPerAlbum: 2 }),
      storage: { async statObject() { return { size: 1024 }; } },
    });
    await assert.rejects(
      () => fullService.confirmUpload({
        groupId: GROUP_ID,
        actor: ACTOR,
        albumId: ALBUM_ID,
        objectKey: validKey,
        contentType: 'image/jpeg',
      }),
      (err) => err.status === 409 && err.message.includes('R-MED-4')
    );

    const dupErr = new Error('duplicate key');
    dupErr.code = '23505';
    const dupService = createPhotosService({
      pool: makeTxPool({ insertErr: dupErr }),
      rulesService: makeFakeRulesService(),
      storage: { async statObject() { return { size: 1024 }; } },
    });
    await assert.rejects(
      () => dupService.confirmUpload({
        groupId: GROUP_ID,
        actor: ACTOR,
        albumId: ALBUM_ID,
        objectKey: validKey,
        contentType: 'image/jpeg',
      }),
      (err) => err.status === 409
    );
  });

  it('saves photo metadata and invalidates album cache', async () => {
    let invalidatedAlbumId = null;
    const service = createPhotosService({
      pool: makeTxPool(),
      rulesService: makeFakeRulesService(),
      storage: { async statObject() { return { size: 2048 }; } },
      albumCache: {
        async invalidate(id) { invalidatedAlbumId = id; },
      },
    });

    const saved = await service.confirmUpload({
      groupId: GROUP_ID,
      actor: ACTOR,
      albumId: ALBUM_ID,
      objectKey: validKey,
      contentType: 'image/jpeg',
    });

    assert.equal(saved.albumId, ALBUM_ID);
    assert.equal(saved.groupId, GROUP_ID);
    assert.equal(saved.uploadedBy, ACTOR.userId);
    assert.equal(saved.objectKey, validKey);
    assert.equal(saved.thumbnailKey, null);
    assert.equal(saved.sizeBytes, 2048);
    assert.equal(invalidatedAlbumId, ALBUM_ID);
  });

  it('creates a 300 px thumbnail, uploads it to thumbs/, and updates thumbnail_key', async () => {
    const updates = [];
    const uploaded = [];
    const basePool = makeTxPool();
    const pool = {
      async connect() {
        return basePool.connect();
      },
      async query(sql, params) {
        updates.push({ sql, params });
        return { rows: [] };
      },
    };

    const service = createPhotosService({
      pool,
      rulesService: makeFakeRulesService(),
      storage: {
        async statObject() { return { size: 2048 }; },
        async getObjectBuffer() { return Buffer.from('original-image'); },
        async putObjectBuffer(key, buf, contentType) {
          uploaded.push({ key, buf, contentType });
          return key;
        },
      },
      thumbnailGenerator: async () => Buffer.from('resized-300px'),
    });

    const saved = await service.confirmUpload({
      groupId: GROUP_ID,
      actor: ACTOR,
      albumId: ALBUM_ID,
      objectKey: validKey,
      contentType: 'image/jpeg',
    });

    const expectedThumbKey = `thumbs/${GROUP_ID}/albums/${ALBUM_ID}/44444444-4444-4444-4444-444444444444.jpg`;
    assert.equal(saved.thumbnailKey, expectedThumbKey);
    assert.equal(uploaded.length, 1);
    assert.equal(uploaded[0].key, expectedThumbKey);
    assert.equal(uploaded[0].contentType, 'image/jpeg');
    assert.equal(updates.length, 1);
    assert.deepEqual(updates[0].params, [expectedThumbKey, saved.id]);
  });

  it('still returns the saved photo when thumbnail generation fails', async () => {
    const service = createPhotosService({
      pool: makeTxPool(),
      rulesService: makeFakeRulesService(),
      storage: {
        async statObject() { return { size: 2048 }; },
        async getObjectBuffer() { return Buffer.from('corrupt'); },
        async putObjectBuffer() { throw new Error('should not upload'); },
      },
      thumbnailGenerator: async () => { throw new Error('Invalid image'); },
    });

    const saved = await service.confirmUpload({
      groupId: GROUP_ID,
      actor: ACTOR,
      albumId: ALBUM_ID,
      objectKey: validKey,
      contentType: 'image/jpeg',
    });

    assert.equal(saved.objectKey, validKey);
    assert.equal(saved.thumbnailKey, null);
  });

  it('skips thumbnail generation for videos and documents and stores fileName', async () => {
    let thumbCalled = false;
    const videoKey = `groups/${GROUP_ID}/albums/${ALBUM_ID}/44444444-4444-4444-4444-444444444444.mp4`;
    const service = createPhotosService({
      pool: makeTxPool(),
      rulesService: makeFakeRulesService(),
      storage: {
        async statObject() { return { size: 4096 }; },
        async getObjectBuffer() { throw new Error('should not read video for thumbnail'); },
        async putObjectBuffer() { throw new Error('should not upload thumbnail'); },
      },
      thumbnailGenerator: async () => {
        thumbCalled = true;
        return Buffer.from('nope');
      },
    });

    const saved = await service.confirmUpload({
      groupId: GROUP_ID,
      actor: ACTOR,
      albumId: ALBUM_ID,
      objectKey: videoKey,
      contentType: 'video/mp4',
      fileName: 'trip.mp4',
    });

    assert.equal(thumbCalled, false);
    assert.equal(saved.fileName, 'trip.mp4');
    assert.equal(saved.contentType, 'video/mp4');
    assert.equal(saved.thumbnailKey, null);
  });
});

describe('B-07 photos list, download URL, delete, storage, and gRPC', () => {
  const PHOTO_ID = '55555555-5555-5555-5555-555555555555';
  const OTHER_USER = '66666666-6666-6666-6666-666666666666';

  it('listAlbumPhotos returns 404 for missing album and maps thumbnailUrl', async () => {
    const missingSvc = createPhotosService({
      pool: { async query() { return { rows: [] }; } },
      rulesService: makeFakeRulesService(),
      storage: null,
    });
    await assert.rejects(() => missingSvc.listAlbumPhotos(ALBUM_ID), (err) => err.status === 404);

    const pool = {
      async query(sql) {
        if (sql.includes('FROM albums')) return { rows: [{ id: ALBUM_ID }] };
        return {
          rows: [{
            id: PHOTO_ID,
            album_id: ALBUM_ID,
            group_id: GROUP_ID,
            uploaded_by: ACTOR.userId,
            object_key: `groups/${GROUP_ID}/albums/${ALBUM_ID}/${PHOTO_ID}.jpg`,
            thumbnail_key: `thumbs/${GROUP_ID}/albums/${ALBUM_ID}/${PHOTO_ID}.jpg`,
            content_type: 'image/jpeg',
            size_bytes: '2048',
            created_at: new Date('2026-12-22T00:00:00.000Z'),
          }],
        };
      },
    };
    const svc = createPhotosService({
      pool,
      rulesService: makeFakeRulesService(),
      storage: { async presignedGetUrl(key) { return `http://minio.local/${key}`; } },
    });

    const res = await svc.listAlbumPhotos(ALBUM_ID);
    assert.equal(res.total, 1);
    assert.equal(res.items[0].sizeBytes, 2048);
    assert.equal(res.items[0].thumbnailUrl, `http://minio.local/thumbs/${GROUP_ID}/albums/${ALBUM_ID}/${PHOTO_ID}.jpg`);
  });

  it('getDownloadUrl returns presigned GET URL and handles missing photo or MinIO', async () => {
    const missingSvc = createPhotosService({
      pool: { async query() { return { rows: [] }; } },
      rulesService: makeFakeRulesService(),
      storage: null,
    });
    await assert.rejects(() => missingSvc.getDownloadUrl(PHOTO_ID), (err) => err.status === 404);

    const pool = {
      async query() {
        return {
          rows: [{
            id: PHOTO_ID,
            album_id: ALBUM_ID,
            group_id: GROUP_ID,
            object_key: 'groups/g1/a1/p1.jpg',
            thumbnail_key: null,
            content_type: 'image/jpeg',
            size_bytes: '4096',
          }],
        };
      },
    };
    const noMinioSvc = createPhotosService({
      pool,
      rulesService: makeFakeRulesService(),
      storage: null,
    });
    await assert.rejects(() => noMinioSvc.getDownloadUrl(PHOTO_ID), (err) => err.status === 503);

    const okSvc = createPhotosService({
      pool,
      rulesService: makeFakeRulesService(),
      storage: { async presignedGetUrl(key) { return `http://minio.local/${key}`; } },
    });
    const dl = await okSvc.getDownloadUrl(PHOTO_ID);
    assert.equal(dl.downloadUrl, 'http://minio.local/groups/g1/a1/p1.jpg');
    assert.equal(dl.thumbnailUrl, null);
    assert.equal(dl.expiresInSeconds, 600);
  });

  it('deletePhoto enforces uploader/ADMIN authz, removes MinIO objects, and logs admin deletes', async () => {
    const removed = [];
    const invalidated = [];
    const queries = [];

    const pool = {
      async connect() {
        return {
          async query(sql, params) {
            queries.push({ sql, params });
            if (sql.includes('FROM media_items') && sql.includes('FOR UPDATE')) {
              return {
                rows: [{
                  id: PHOTO_ID,
                  album_id: ALBUM_ID,
                  group_id: GROUP_ID,
                  uploaded_by: ACTOR.userId,
                  object_key: 'groups/g1/a1/p1.jpg',
                  thumbnail_key: 'thumbs/g1/a1/p1.jpg',
                }],
              };
            }
            return { rows: [] };
          },
          release() {},
        };
      },
    };

    const svc = createPhotosService({
      pool,
      rulesService: makeFakeRulesService(),
      storage: {
        async removeObjects(keys) {
          removed.push(...keys);
          return keys.length;
        },
      },
      albumCache: {
        async invalidate(id) { invalidated.push(id); },
      },
    });

    await assert.rejects(
      () => svc.deletePhoto(PHOTO_ID, { userId: OTHER_USER, role: 'USER' }),
      (err) => err.status === 403
    );

    const adminRes = await svc.deletePhoto(
      PHOTO_ID,
      { userId: OTHER_USER, role: 'ADMIN' },
      { isAdminAction: true }
    );
    assert.deepEqual(adminRes, {
      deleted: true,
      photoId: PHOTO_ID,
      albumId: ALBUM_ID,
      removedObjects: 2,
    });
    assert.deepEqual(removed, ['groups/g1/a1/p1.jpg', 'thumbs/g1/a1/p1.jpg']);
    assert.deepEqual(invalidated, [ALBUM_ID]);
    assert.ok(queries.some((q) => q.sql.includes('INSERT INTO audit_log')));
  });

  it('getGroupStorageUsage and deleteGroupMedia aggregate and clean up group media', async () => {
    const removed = [];
    const invalidated = [];
    const svc = createPhotosService({
      pool: {
        async query() {
          return { rows: [{ album_count: 2, item_count: 3, total_bytes: '9000' }] };
        },
        async connect() {
          return {
            async query(sql) {
              if (sql.startsWith('SELECT id FROM albums')) {
                return { rows: [{ id: ALBUM_ID }] };
              }
              if (sql.startsWith('SELECT object_key')) {
                return {
                  rows: [{ object_key: 'groups/g1/a1/p1.jpg', thumbnail_key: 'thumbs/g1/a1/p1.jpg' }],
                };
              }
              return { rows: [] };
            },
            release() {},
          };
        },
      },
      rulesService: makeFakeRulesService(),
      storage: {
        async removeObjects(keys) {
          removed.push(...keys);
          return keys.length;
        },
      },
      albumCache: {
        async invalidate(id) { invalidated.push(id); },
      },
    });

    const usage = await svc.getGroupStorageUsage(GROUP_ID);
    assert.deepEqual(usage, {
      groupId: GROUP_ID,
      albumCount: 2,
      itemCount: 3,
      totalBytes: 9000,
    });

    const del = await svc.deleteGroupMedia(GROUP_ID);
    assert.deepEqual(del, { deletedAlbumsCount: 1, deletedItemsCount: 1 });
    assert.deepEqual(removed, ['groups/g1/a1/p1.jpg', 'thumbs/g1/a1/p1.jpg']);
    assert.deepEqual(invalidated, [ALBUM_ID]);
  });
});
