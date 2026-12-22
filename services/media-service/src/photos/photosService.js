import { randomUUID } from 'node:crypto';
import { HttpError } from '../middleware/auth.js';
import { getExtensionForContentType } from './photosValidation.js';
import { buildThumbnailKey, createThumbnailBuffer } from './thumbnail.js';

const UPLOAD_URL_EXPIRY_SECONDS = 600;
const BYTES_PER_MB = 1024 * 1024;

function mapPhotoRow(row) {
  return {
    id: row.id,
    albumId: row.album_id,
    groupId: row.group_id,
    uploadedBy: row.uploaded_by,
    objectKey: row.object_key,
    thumbnailKey: row.thumbnail_key ?? null,
    contentType: row.content_type,
    sizeBytes: Number(row.size_bytes),
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at,
  };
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
        throw new HttpError(400, 'Bad Request', 'Only image/jpeg, image/png, and image/webp are allowed');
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
        uploadUrl = await storage.presignedPutUrl(objectKey, UPLOAD_URL_EXPIRY_SECONDS);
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
        expiresInSeconds: UPLOAD_URL_EXPIRY_SECONDS,
      };
    },

    async confirmUpload({ groupId, actor, albumId, objectKey, contentType }) {
      // 1. Check MIME type and make sure objectKey belongs to this group and album.
      const ext = getExtensionForContentType(contentType);
      if (!ext) {
        throw new HttpError(400, 'Bad Request', 'Only image/jpeg, image/png, and image/webp are allowed');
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
          `INSERT INTO media_items (album_id, group_id, uploaded_by, object_key, content_type, size_bytes)
           VALUES ($1, $2, $3, $4, $5, $6)
           RETURNING id, album_id, group_id, uploaded_by, object_key, thumbnail_key, content_type, size_bytes, created_at`,
          [albumId, groupId, actor.userId, objectKey, contentType, sizeBytes]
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

      // 6. Generate and store a 300 px thumbnail in MinIO (fail-soft so confirm still succeeds).
      if (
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
  };
}
