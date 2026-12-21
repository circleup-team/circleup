import { HttpError } from '../middleware/auth.js';

function mapAlbumRow(row) {
  return {
    id: row.id,
    groupId: row.group_id,
    name: row.name,
    description: row.description ?? null,
    createdBy: row.created_by,
    eventId: row.event_id ?? null,
    itemCount: Number(row.item_count ?? 0),
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at,
    updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : row.updated_at,
  };
}

function canModifyAlbum(album, actor) {
  return actor.role === 'ADMIN' || album.createdBy === actor.userId;
}

export function createAlbumsService({ pool, rulesService, storage, albumCache }) {
  return {
    async createAlbum({ groupId, userId, orgId, region, name, description, eventId }) {
      const rules = await rulesService.getEffectiveRules(orgId, region);
      if (!rules.mediaEnabled) {
        throw new HttpError(403, 'Forbidden', 'Media is disabled for this organization/region (R-MED-1)');
      }

      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        // Serialize concurrent album creation for the same group so R-MED-3 holds reliably.
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [groupId]);

        const countRes = await client.query(
          'SELECT COUNT(*)::int AS album_count FROM albums WHERE group_id = $1',
          [groupId]
        );
        if (countRes.rows[0].album_count >= rules.maxAlbumsPerGroup) {
          throw new HttpError(
            409,
            'Conflict',
            `Maximum albums per group (${rules.maxAlbumsPerGroup}) reached (R-MED-3)`
          );
        }

        const insertRes = await client.query(
          `INSERT INTO albums (group_id, name, description, created_by, event_id)
           VALUES ($1, $2, $3, $4, $5)
           RETURNING id, group_id, name, description, created_by, event_id, created_at, updated_at, 0 AS item_count`,
          [groupId, name, description, userId, eventId]
        );

        await client.query('COMMIT');
        return mapAlbumRow(insertRes.rows[0]);
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    },

    async listGroupAlbums(groupId) {
      const { rows } = await pool.query(
        `SELECT a.id, a.group_id, a.name, a.description, a.created_by, a.event_id,
                a.created_at, a.updated_at, COUNT(m.id)::int AS item_count
         FROM albums a
         LEFT JOIN media_items m ON m.album_id = a.id
         WHERE a.group_id = $1
         GROUP BY a.id
         ORDER BY a.created_at DESC`,
        [groupId]
      );
      const items = rows.map(mapAlbumRow);
      return { items, total: items.length };
    },

    async getAlbum(albumId) {
      const cached = await albumCache.get(albumId);
      if (cached) return cached;

      const { rows } = await pool.query(
        `SELECT a.id, a.group_id, a.name, a.description, a.created_by, a.event_id,
                a.created_at, a.updated_at, COUNT(m.id)::int AS item_count
         FROM albums a
         LEFT JOIN media_items m ON m.album_id = a.id
         WHERE a.id = $1
         GROUP BY a.id`,
        [albumId]
      );
      if (rows.length === 0) {
        throw new HttpError(404, 'Not Found', 'Album not found');
      }

      const album = mapAlbumRow(rows[0]);
      await albumCache.set(albumId, album);
      return album;
    },

    async updateAlbum(albumId, actor, patch) {
      const existingRes = await pool.query(
        `SELECT id, group_id, name, description, created_by, event_id, created_at, updated_at
         FROM albums
         WHERE id = $1`,
        [albumId]
      );
      if (existingRes.rows.length === 0) {
        throw new HttpError(404, 'Not Found', 'Album not found');
      }

      const existing = mapAlbumRow(existingRes.rows[0]);
      if (!canModifyAlbum(existing, actor)) {
        throw new HttpError(403, 'Forbidden', 'Only the album creator or an admin can update this album');
      }

      const nextName = Object.hasOwn(patch, 'name') ? patch.name : existing.name;
      const nextDescription = Object.hasOwn(patch, 'description')
        ? patch.description
        : existing.description;

      const updateRes = await pool.query(
        `UPDATE albums
         SET name = $1, description = $2, updated_at = NOW()
         WHERE id = $3
         RETURNING id, group_id, name, description, created_by, event_id, created_at, updated_at,
                   (SELECT COUNT(*)::int FROM media_items m WHERE m.album_id = albums.id) AS item_count`,
        [nextName, nextDescription, albumId]
      );

      const updated = mapAlbumRow(updateRes.rows[0]);
      await albumCache.invalidate(albumId);
      return updated;
    },

    async deleteAlbum(albumId, actor) {
      const client = await pool.connect();
      let objectKeys = [];

      try {
        await client.query('BEGIN');

        const existingRes = await client.query(
          'SELECT id, created_by FROM albums WHERE id = $1 FOR UPDATE',
          [albumId]
        );
        if (existingRes.rows.length === 0) {
          throw new HttpError(404, 'Not Found', 'Album not found');
        }
        if (!canModifyAlbum({ createdBy: existingRes.rows[0].created_by }, actor)) {
          throw new HttpError(403, 'Forbidden', 'Only the album creator or an admin can delete this album');
        }

        const keysRes = await client.query(
          'SELECT object_key, thumbnail_key FROM media_items WHERE album_id = $1',
          [albumId]
        );
        objectKeys = [];
        for (const row of keysRes.rows) {
          objectKeys.push(row.object_key);
          if (row.thumbnail_key) {
            objectKeys.push(row.thumbnail_key);
          }
        }

        // Cascade removes media_items rows in PostgreSQL.
        await client.query('DELETE FROM albums WHERE id = $1', [albumId]);
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }

      let removedObjects = 0;
      if (objectKeys.length > 0 && storage) {
        try {
          removedObjects = await storage.removeObjects(objectKeys);
        } catch (err) {
          console.warn('Failed to remove MinIO object(s) for album', {
            albumId,
            count: objectKeys.length,
            error: err.message,
          });
        }
      }

      await albumCache.invalidate(albumId);
      return { deleted: true, albumId, removedObjects };
    },
  };
}
