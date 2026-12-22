import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createPhotosService } from '../src/photos/photosService.js';

const GROUP_ID = '11111111-1111-1111-1111-111111111111';
const ALBUM_ID = '22222222-2222-2222-2222-222222222222';
const ACTOR = { userId: '33333333-3333-3333-3333-333333333333', role: 'USER', orgId: 'o1', region: 'IN' };

describe('TC-MED-03 and TC-MED-04 edge cases', () => {
  it('TC-MED-04: rolls back confirmation when saving photo metadata fails', async () => {
    const queries = [];
    let released = false;
    const dbError = new Error('media insert failed');
    const pool = {
      async connect() {
        return {
          async query(sql) {
            if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql)) queries.push(sql);
            if (sql.includes('FROM albums')) return { rows: [{ id: ALBUM_ID, group_id: GROUP_ID }] };
            if (sql.includes('COUNT(*)')) return { rows: [{ item_count: 0 }] };
            if (sql.includes('INSERT INTO media_items')) throw dbError;
            return { rows: [] };
          },
          release() { released = true; },
        };
      },
    };
    const service = createPhotosService({
      pool,
      rulesService: {
        async getEffectiveRules() {
          return { mediaEnabled: true, maxFileSizeMb: 5, maxAlbumsPerGroup: 10, maxItemsPerAlbum: 10 };
        },
      },
      storage: { async statObject() { return { size: 1024 }; } },
    });

    await assert.rejects(
      () => service.confirmUpload({
        groupId: GROUP_ID,
        actor: ACTOR,
        albumId: ALBUM_ID,
        objectKey: `groups/${GROUP_ID}/albums/${ALBUM_ID}/photo.jpg`,
        contentType: 'image/jpeg',
      }),
      (err) => err === dbError
    );
    assert.ok(queries.includes('BEGIN'));
    assert.ok(queries.includes('ROLLBACK'));
    assert.ok(!queries.includes('COMMIT'));
    assert.equal(released, true);
  });

  it('TC-MED-03: allows exact maxFileSizeMb boundary for image/webp', async () => {
    const maxBytes = 5 * 1024 * 1024;
    const pool = {
      async query(sql) {
        if (sql.includes('FROM albums')) return { rows: [{ id: ALBUM_ID, group_id: GROUP_ID }] };
        if (sql.includes('COUNT(*)')) return { rows: [{ item_count: 0 }] };
        throw new Error(`Unexpected SQL: ${sql}`);
      },
    };
    const rulesService = {
      async getEffectiveRules() {
        return { mediaEnabled: true, maxFileSizeMb: 5, maxAlbumsPerGroup: 10, maxItemsPerAlbum: 10 };
      },
    };
    const service = createPhotosService({
      pool,
      rulesService,
      storage: { async presignedPutUrl(key) { return `http://minio.local/${key}`; } },
    });

    const result = await service.createUploadUrl({
      groupId: GROUP_ID,
      actor: ACTOR,
      albumId: ALBUM_ID,
      contentType: 'image/webp',
      sizeBytes: maxBytes,
    });
    assert.ok(result.objectKey.endsWith('.webp'));
    assert.equal(result.expiresInSeconds, 600);
  });

  it('TC-MED-04: rejects confirmUpload when media is disabled (R-MED-1)', async () => {
    const service = createPhotosService({
      pool: {},
      rulesService: {
        async getEffectiveRules() {
          return { mediaEnabled: false, maxFileSizeMb: 5, maxAlbumsPerGroup: 10, maxItemsPerAlbum: 10 };
        },
      },
      storage: { async statObject() { return { size: 1024 }; } },
    });

    await assert.rejects(
      () => service.confirmUpload({
        groupId: GROUP_ID,
        actor: ACTOR,
        albumId: ALBUM_ID,
        objectKey: `groups/${GROUP_ID}/albums/${ALBUM_ID}/p1.jpg`,
        contentType: 'image/jpeg',
      }),
      (err) => err.status === 403 && err.message.includes('R-MED-1')
    );
  });

  it('TC-MED-04: rejects confirmUpload when uploaded MinIO file is 0 bytes', async () => {
    const service = createPhotosService({
      pool: {},
      rulesService: {
        async getEffectiveRules() {
          return { mediaEnabled: true, maxFileSizeMb: 5, maxAlbumsPerGroup: 10, maxItemsPerAlbum: 10 };
        },
      },
      storage: { async statObject() { return { size: 0 }; } },
    });

    await assert.rejects(
      () => service.confirmUpload({
        groupId: GROUP_ID,
        actor: ACTOR,
        albumId: ALBUM_ID,
        objectKey: `groups/${GROUP_ID}/albums/${ALBUM_ID}/p1.jpg`,
        contentType: 'image/jpeg',
      }),
      (err) => err.status === 400 && err.message.includes('empty')
    );
  });
});
