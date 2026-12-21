import { randomUUID } from 'node:crypto';
import { HttpError } from '../middleware/auth.js';
import { getExtensionForContentType } from './photosValidation.js';

const UPLOAD_URL_EXPIRY_SECONDS = 600;
const BYTES_PER_MB = 1024 * 1024;

export function createPhotosService({ pool, rulesService, storage }) {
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
  };
}
