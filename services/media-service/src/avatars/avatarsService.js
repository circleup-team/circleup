import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { HttpError } from '../middleware/auth.js';

export const AVATAR_SIZE_PX = 320;
/** The most a request may hold, whatever R-MED-2 allows: the photo is read into memory. */
export const MAX_UPLOAD_MB = 20;
const MAX_INPUT_PIXELS = 50_000_000;
const BYTES_PER_MB = 1024 * 1024;
const ACCEPTED_FORMATS = new Set(['jpeg', 'png', 'webp']);

export function avatarObjectKey(userId, avatarId) {
  return `avatars/${userId}/${avatarId}.jpg`;
}

/**
 * A square JPEG from the middle of the photo. Goes by the bytes, not by the content type sent, and
 * leaves out the photo's metadata, such as where it was taken.
 */
export async function createAvatarBuffer(input) {
  try {
    const image = sharp(input, { limitInputPixels: MAX_INPUT_PIXELS });
    const { format } = await image.metadata();
    if (!ACCEPTED_FORMATS.has(format)) {
      throw new Error(`Unsupported format ${format}`);
    }
    return await image
      .rotate()
      .resize({ width: AVATAR_SIZE_PX, height: AVATAR_SIZE_PX, fit: 'cover' })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: 85 })
      .toBuffer();
  } catch {
    throw new HttpError(400, 'Bad Request', 'The file is not a JPEG, PNG or WebP photo we can read');
  }
}

export function createAvatarsService({ pool, rulesService, storage }) {
  async function withStorage(action) {
    try {
      return await action();
    } catch (err) {
      if (err.message === 'MinIO storage client is not configured') {
        throw new HttpError(503, 'Service Unavailable', 'MinIO storage is not configured');
      }
      throw err;
    }
  }

  /** The database no longer points at the object, so failing to delete it only wastes space. */
  async function removeObject(userId, avatarId) {
    try {
      await storage.removeObjects([avatarObjectKey(userId, avatarId)]);
    } catch (err) {
      console.warn(`Could not remove old profile photo ${avatarId}: ${err.message}`);
    }
  }

  return {
    async saveAvatar(actor, input) {
      const rules = await rulesService.getEffectiveRules(actor.orgId, actor.region);
      if (!rules.mediaEnabled) {
        throw new HttpError(403, 'Forbidden', 'Media is disabled for this organization/region (R-MED-1)');
      }
      if (input.length > rules.maxFileSizeMb * BYTES_PER_MB) {
        throw new HttpError(
          400,
          'Bad Request',
          `File size exceeds the maximum allowed size of ${rules.maxFileSizeMb} MB (R-MED-2)`
        );
      }

      const { userId } = actor;
      const avatarId = randomUUID();
      const photo = await createAvatarBuffer(input);
      await withStorage(() => storage.putObjectBuffer(avatarObjectKey(userId, avatarId), photo, 'image/jpeg'));

      let previous;
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        // One upload at a time per user, so that every replaced photo is removed.
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`avatar:${userId}`]);
        previous = await client.query('SELECT id FROM user_avatars WHERE user_id = $1', [userId]);
        await client.query(
          `INSERT INTO user_avatars (user_id, id, size_bytes) VALUES ($1, $2, $3)
           ON CONFLICT (user_id) DO UPDATE
           SET id = EXCLUDED.id, size_bytes = EXCLUDED.size_bytes, updated_at = NOW()`,
          [userId, avatarId, photo.length]
        );
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        await removeObject(userId, avatarId);
        throw err;
      } finally {
        client.release();
      }
      if (previous.rows.length > 0) {
        await removeObject(userId, previous.rows[0].id);
      }
      return { userId, avatarId, path: `/api/v1/avatars/${userId}/${avatarId}` };
    },

    async getAvatar(userId, avatarId) {
      const found = await pool.query('SELECT 1 FROM user_avatars WHERE user_id = $1 AND id = $2', [userId, avatarId]);
      if (found.rows.length === 0) {
        throw new HttpError(404, 'Not Found', 'Profile photo not found');
      }
      return withStorage(() => storage.getObjectBuffer(avatarObjectKey(userId, avatarId)));
    },

    async deleteAvatar(userId) {
      const deleted = await pool.query('DELETE FROM user_avatars WHERE user_id = $1 RETURNING id', [userId]);
      if (deleted.rows.length > 0) {
        await removeObject(userId, deleted.rows[0].id);
      }
    },
  };
}
