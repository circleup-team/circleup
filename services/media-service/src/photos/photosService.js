import { randomUUID } from 'node:crypto';
import { HttpError } from '../middleware/auth.js';
import {
  getExtensionForContentType,
  isThumbnailContentType,
  UNSUPPORTED_MEDIA_TYPE_MESSAGE,
} from './photosValidation.js';
import { buildThumbnailKey, createThumbnailBuffer } from './thumbnail.js';

const URL_EXPIRY_SECONDS = 600;
const BYTES_PER_MB = 1024 * 1024;

function mapPhotoRow(row) {
  return {
    id: row.id,
    albumId: row.album_id,
    groupId: row.group_id,
    uploadedBy: row.uploaded_by,
    objectKey: row.object_key,
    thumbnailKey: row.thumbnail_key ?? null,
    fileName: row.file_name ?? null,
    contentType: row.content_type,
    sizeBytes: Number(row.size_bytes),
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at,
  };
}

function collectObjectKeys(rows) {
  const keys = [];
  for (const row of rows) {
    if (row.object_key) keys.push(row.object_key);
    if (row.thumbnail_key) keys.push(row.thumbnail_key);
  }
  return keys;
}

async function safePresignedGetUrl(storage, objectKey) {
  if (!storage || !objectKey || typeof storage.presignedGetUrl !== 'function') {
    return null;
  }
  try {
    return await storage.presignedGetUrl(objectKey, URL_EXPIRY_SECONDS);
  } catch (err) {
    if (err.message === 'MinIO storage client is not configured') {
      return null;
    }
    throw err;
  }
}

export function createPhotosService({
  pool,
  rulesService,
  storage,
  albumCache = null,
  thumbnailGenerator = createThumbnailBuffer,
}) {
  return {
    async createUploadUrl({ groupId, actor, albumId, contentType, sizeBytes }) {
      const ext = getExtensionForContentType(contentType);
      if (!ext) {
        throw new HttpError(400, 'Bad Request', UNSUPPORTED_MEDIA_TYPE_MESSAGE);
      }

      // 1. Check media rules (R-MED-1 and R-MED-2).
      const rules = await rulesService.getEffectiveRules(actor.orgId, actor.region);
      if (!rules.mediaEnabled) {
        throw new HttpError(403, 'Forbidden', 'Media is disabled for this organization/region (R-MED-1)');
      }

      const maxBytes = rules.maxFileSizeMb * BYTES_PER_MB;
      if (sizeBytes > maxBytes) {
        throw new HttpError(
          400,
          'Bad Request',
          `File size exceeds the maximum allowed size of ${rules.maxFileSizeMb} MB (R-MED-2)`
        );
      }

      // 2. Make sure the album exists and belongs to this group.
      const albumRes = await pool.query(
        'SELECT id, group_id FROM albums WHERE id = $1',
        [albumId]
      );
      if (albumRes.rows.length === 0 || albumRes.rows[0].group_id !== groupId) {
        throw new HttpError(404, 'Not Found', 'Album not found');
      }

      // 3. Check max items allowed in this album (R-MED-4).
      const countRes = await pool.query(
        'SELECT COUNT(*)::int AS item_count FROM media_items WHERE album_id = $1',
        [albumId]
      );
      if (countRes.rows[0].item_count >= rules.maxItemsPerAlbum) {
        throw new HttpError(
          409,
          'Conflict',
          `Maximum items per album (${rules.maxItemsPerAlbum}) reached (R-MED-4)`
        );
      }

      // 4. Generate a safe UUID-based MinIO object key (avoids unsafe user filenames).
      const mediaId = randomUUID();
      const objectKey = `groups/${groupId}/albums/${albumId}/${mediaId}.${ext}`;

      if (!storage) {
        throw new HttpError(503, 'Service Unavailable', 'MinIO storage is not configured');
      }

      let uploadUrl;
      try {
        uploadUrl = await storage.presignedPutUrl(objectKey, URL_EXPIRY_SECONDS);
      } catch (err) {
        if (err.message === 'MinIO storage client is not configured') {
          throw new HttpError(503, 'Service Unavailable', 'MinIO storage is not configured');
        }
        throw err;
      }

      return {
        mediaId,
        albumId,
        groupId,
        objectKey,
        contentType,
        uploadUrl,
        expiresInSeconds: URL_EXPIRY_SECONDS,
      };
    },

    async confirmUpload({ groupId, actor, albumId, objectKey, contentType, fileName = null }) {
      // 1. Check MIME type and make sure objectKey belongs to this group and album.
      const ext = getExtensionForContentType(contentType);
      if (!ext) {
        throw new HttpError(400, 'Bad Request', UNSUPPORTED_MEDIA_TYPE_MESSAGE);
      }

      const expectedPrefix = `groups/${groupId}/albums/${albumId}/`;
      if (
        !objectKey.startsWith(expectedPrefix) ||
        !objectKey.endsWith(`.${ext}`) ||
        objectKey.includes('..') ||
        objectKey.includes('\\')
      ) {
        throw new HttpError(400, 'Bad Request', 'objectKey does not match this group, album, or contentType');
      }

      // 2. Check media rules (R-MED-1).
      const rules = await rulesService.getEffectiveRules(actor.orgId, actor.region);
      if (!rules.mediaEnabled) {
        throw new HttpError(403, 'Forbidden', 'Media is disabled for this organization/region (R-MED-1)');
      }

      // 3. Check the uploaded file exists in MinIO and get its real size.
      if (!storage) {
        throw new HttpError(503, 'Service Unavailable', 'MinIO storage is not configured');
      }

      let stat;
      try {
        stat = await storage.statObject(objectKey);
      } catch (err) {
        if (err.message === 'MinIO storage client is not configured') {
          throw new HttpError(503, 'Service Unavailable', 'MinIO storage is not configured');
        }
        if (err.code === 'NotFound' || err.code === 'NoSuchKey' || err.statusCode === 404) {
          throw new HttpError(404, 'Not Found', 'Uploaded file not found in MinIO');
        }
        throw err;
      }

      // 4. Verify real uploaded size is valid and within R-MED-2.
      const sizeBytes = Number(stat?.size ?? 0);
      const maxBytes = rules.maxFileSizeMb * BYTES_PER_MB;
      if (!Number.isSafeInteger(sizeBytes) || sizeBytes < 1) {
        throw new HttpError(400, 'Bad Request', 'Uploaded file is empty');
      }
      if (sizeBytes > maxBytes) {
        throw new HttpError(
          400,
          'Bad Request',
          `Uploaded file exceeds the maximum allowed size of ${rules.maxFileSizeMb} MB (R-MED-2)`
        );
      }

      // 5. Save the photo row in a transaction (checks album + R-MED-4).
      const client = await pool.connect();
      let row;
      try {
        await client.query('BEGIN');
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [albumId]);

        const albumRes = await client.query(
          'SELECT id, group_id FROM albums WHERE id = $1',
          [albumId]
        );
        if (albumRes.rows.length === 0 || albumRes.rows[0].group_id !== groupId) {
          throw new HttpError(404, 'Not Found', 'Album not found');
        }

        const countRes = await client.query(
          'SELECT COUNT(*)::int AS item_count FROM media_items WHERE album_id = $1',
          [albumId]
        );
        if (countRes.rows[0].item_count >= rules.maxItemsPerAlbum) {
          throw new HttpError(
            409,
            'Conflict',
            `Maximum items per album (${rules.maxItemsPerAlbum}) reached (R-MED-4)`
          );
        }

        const insertRes = await client.query(
          `INSERT INTO media_items (album_id, group_id, uploaded_by, object_key, content_type, size_bytes, file_name)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           RETURNING id, album_id, group_id, uploaded_by, object_key, thumbnail_key, content_type, size_bytes, file_name, created_at`,
          [albumId, groupId, actor.userId, objectKey, contentType, sizeBytes, fileName]
        );
        row = insertRes.rows[0];
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        if (err.code === '23505') {
          throw new HttpError(409, 'Conflict', 'This photo has already been confirmed');
        }
        throw err;
      } finally {
        client.release();
      }

      // 6. Generate and store a 300 px thumbnail in MinIO for raster photos only (fail-soft).
      if (
        isThumbnailContentType(contentType) &&
        typeof storage.getObjectBuffer === 'function' &&
        typeof storage.putObjectBuffer === 'function'
      ) {
        try {
          const originalBuffer = await storage.getObjectBuffer(objectKey);
          const thumbBuffer = await thumbnailGenerator(originalBuffer, contentType);
          const thumbnailKey = buildThumbnailKey(objectKey);
          await storage.putObjectBuffer(thumbnailKey, thumbBuffer, contentType);
          await pool.query(
            'UPDATE media_items SET thumbnail_key = $1 WHERE id = $2',
            [thumbnailKey, row.id]
          );
          row.thumbnail_key = thumbnailKey;
        } catch (err) {
          console.warn('Failed to generate photo thumbnail', {
            mediaId: row.id,
            objectKey,
            error: err.message,
          });
        }
      }

      // 7. Clear the cached album so itemCount updates on the next read.
      if (albumCache) {
        await albumCache.invalidate(albumId);
      }

      return mapPhotoRow(row);
    },

    async listAlbumPhotos(albumId) {
      const albumRes = await pool.query('SELECT id FROM albums WHERE id = $1', [albumId]);
      if (albumRes.rows.length === 0) {
        throw new HttpError(404, 'Not Found', 'Album not found');
      }

      const { rows } = await pool.query(
        `SELECT id, album_id, group_id, uploaded_by, object_key, thumbnail_key,
                content_type, size_bytes, file_name, created_at
         FROM media_items
         WHERE album_id = $1
         ORDER BY created_at DESC`,
        [albumId]
      );

      const items = await Promise.all(
        rows.map(async (row) => {
          const item = mapPhotoRow(row);
          const thumbnailUrl = await safePresignedGetUrl(storage, item.thumbnailKey);
          return { ...item, thumbnailUrl };
        })
      );

      return { items, total: items.length };
    },

    // Group of a photo, for the membership check before it is read or deleted.
    async getPhotoGroupId(photoId) {
      const { rows } = await pool.query('SELECT group_id FROM media_items WHERE id = $1', [photoId]);
      if (rows.length === 0) {
        throw new HttpError(404, 'Not Found', 'Photo not found');
      }
      return rows[0].group_id;
    },

    async getDownloadUrl(photoId) {
      const { rows } = await pool.query(
        `SELECT id, album_id, group_id, object_key, thumbnail_key, content_type, size_bytes, file_name
         FROM media_items
         WHERE id = $1`,
        [photoId]
      );
      if (rows.length === 0) {
        throw new HttpError(404, 'Not Found', 'Photo not found');
      }
      if (!storage) {
        throw new HttpError(503, 'Service Unavailable', 'MinIO storage is not configured');
      }

      const row = rows[0];
      let downloadUrl;
      try {
        downloadUrl = await storage.presignedGetUrl(row.object_key, URL_EXPIRY_SECONDS);
      } catch (err) {
        if (err.message === 'MinIO storage client is not configured') {
          throw new HttpError(503, 'Service Unavailable', 'MinIO storage is not configured');
        }
        throw err;
      }

      const thumbnailUrl = await safePresignedGetUrl(storage, row.thumbnail_key);

      return {
        photoId: row.id,
        albumId: row.album_id,
        groupId: row.group_id,
        objectKey: row.object_key,
        fileName: row.file_name ?? null,
        contentType: row.content_type,
        sizeBytes: Number(row.size_bytes),
        downloadUrl,
        thumbnailUrl,
        expiresInSeconds: URL_EXPIRY_SECONDS,
      };
    },

    async deletePhoto(photoId, actor, { isAdminAction = false } = {}) {
      const client = await pool.connect();
      let deletedRow;

      try {
        await client.query('BEGIN');

        const existingRes = await client.query(
          `SELECT id, album_id, group_id, uploaded_by, object_key, thumbnail_key
           FROM media_items
           WHERE id = $1
           FOR UPDATE`,
          [photoId]
        );
        if (existingRes.rows.length === 0) {
          throw new HttpError(404, 'Not Found', 'Photo not found');
        }

        deletedRow = existingRes.rows[0];
        const canDelete = actor.role === 'ADMIN' || deletedRow.uploaded_by === actor.userId;
        if (!canDelete) {
          throw new HttpError(403, 'Forbidden', 'Only the photo uploader or an admin can delete this photo');
        }

        await client.query('DELETE FROM media_items WHERE id = $1', [photoId]);

        if (isAdminAction) {
          await client.query(
            `INSERT INTO audit_log (actor_id, action, target_scope, target_scope_id, old_value, new_value)
             VALUES ($1, 'ADMIN_DELETE_PHOTO', 'PHOTO', $2, $3, $4)`,
            [
              actor.userId,
              photoId,
              JSON.stringify({
                albumId: deletedRow.album_id,
                groupId: deletedRow.group_id,
                uploadedBy: deletedRow.uploaded_by,
                objectKey: deletedRow.object_key,
              }),
              JSON.stringify({ deleted: true }),
            ]
          );
        }

        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }

      const objectKeys = collectObjectKeys([deletedRow]);
      let removedObjects = 0;
      if (objectKeys.length > 0 && storage) {
        try {
          removedObjects = await storage.removeObjects(objectKeys);
        } catch (err) {
          console.warn('Failed to remove MinIO object(s) for photo', {
            photoId,
            count: objectKeys.length,
            error: err.message,
          });
        }
      }

      if (albumCache) {
        await albumCache.invalidate(deletedRow.album_id);
      }

      return { deleted: true, photoId, albumId: deletedRow.album_id, removedObjects };
    },

    async getGroupStorageUsage(groupId) {
      const { rows } = await pool.query(
        `SELECT
           (SELECT COUNT(*)::int FROM albums WHERE group_id = $1) AS album_count,
           COUNT(id)::int AS item_count,
           COALESCE(SUM(size_bytes), 0)::bigint AS total_bytes
         FROM media_items
         WHERE group_id = $1`,
        [groupId]
      );

      const stats = rows[0] || {};
      return {
        groupId,
        albumCount: Number(stats.album_count ?? 0),
        itemCount: Number(stats.item_count ?? 0),
        totalBytes: Number(stats.total_bytes ?? 0),
      };
    },

    async deleteGroupMedia(groupId) {
      const client = await pool.connect();
      let albumIds = [];
      let objectKeys = [];
      let deletedAlbumsCount = 0;
      let deletedItemsCount = 0;

      try {
        await client.query('BEGIN');

        const albumsRes = await client.query('SELECT id FROM albums WHERE group_id = $1', [groupId]);
        albumIds = albumsRes.rows.map((r) => r.id);
        deletedAlbumsCount = albumIds.length;

        const itemsRes = await client.query(
          'SELECT object_key, thumbnail_key FROM media_items WHERE group_id = $1',
          [groupId]
        );
        deletedItemsCount = itemsRes.rows.length;
        objectKeys = collectObjectKeys(itemsRes.rows);

        if (deletedAlbumsCount > 0) {
          await client.query('DELETE FROM albums WHERE group_id = $1', [groupId]);
        }

        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }

      if (objectKeys.length > 0 && storage) {
        try {
          await storage.removeObjects(objectKeys);
        } catch (err) {
          console.warn('Failed to remove MinIO object(s) for group', {
            groupId,
            count: objectKeys.length,
            error: err.message,
          });
        }
      }

      if (albumCache) {
        for (const albumId of albumIds) {
          await albumCache.invalidate(albumId);
        }
      }

      return { deletedAlbumsCount, deletedItemsCount };
    },
  };
}
