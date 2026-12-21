import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createPhotosService } from '../src/photos/photosService.js';
import {
  getExtensionForContentType,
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
  it('accepts jpeg, png, and webp MIME types', () => {
    assert.equal(getExtensionForContentType('image/jpeg'), 'jpg');
    assert.equal(getExtensionForContentType(' Image/PNG '), 'png');
    assert.equal(getExtensionForContentType('image/webp'), 'webp');
    assert.equal(getExtensionForContentType('application/pdf'), null);
    assert.equal(getExtensionForContentType('toString'), null);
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
      () => validateUploadUrlBody({ albumId: 'bad', contentType: 'application/pdf', sizeBytes: 0 }),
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
