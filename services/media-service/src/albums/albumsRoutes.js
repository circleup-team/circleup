import { Router } from 'express';
import { requireUser } from '../middleware/auth.js';
import { noGroupAccessCheck } from '../security/groupAccess.js';
import {
  validateCreateAlbumBody,
  validateUpdateAlbumBody,
  validateUuid,
} from './albumsValidation.js';

export function createAlbumsRouter(albumsService, groupAccess = noGroupAccessCheck) {
  const router = Router();

  // Platform admins may moderate (edit or delete) albums of groups they are not in.
  async function requireAlbumGroupMember(albumId, user, { allowPlatformAdmin = false } = {}) {
    if (!groupAccess.enforcing || (allowPlatformAdmin && user.role === 'ADMIN')) {
      return;
    }
    const album = await albumsService.getAlbum(albumId);
    await groupAccess.requireMember(album.groupId, user);
  }

  // Create an album inside a group (enforces R-MED-1 and R-MED-3).
  router.post('/api/v1/groups/:groupId/albums', requireUser, async (req, res) => {
    const groupId = validateUuid(req.params.groupId, 'groupId');
    const body = validateCreateAlbumBody(req.body);
    await groupAccess.requireMember(groupId, req.currentUser, { adding: true });
    const created = await albumsService.createAlbum({
      groupId,
      userId: req.currentUser.userId,
      orgId: req.currentUser.orgId,
      region: req.currentUser.region,
      ...body,
    });
    res.status(201).json(created);
  });

  // List all albums belonging to a group.
  router.get('/api/v1/groups/:groupId/albums', requireUser, async (req, res) => {
    const groupId = validateUuid(req.params.groupId, 'groupId');
    await groupAccess.requireMember(groupId, req.currentUser);
    const result = await albumsService.listGroupAlbums(groupId);
    res.json(result);
  });

  // Get one album by albumId.
  router.get('/api/v1/albums/:albumId', requireUser, async (req, res) => {
    const albumId = validateUuid(req.params.albumId, 'albumId');
    const album = await albumsService.getAlbum(albumId);
    await groupAccess.requireMember(album.groupId, req.currentUser);
    res.json(album);
  });

  // Update album name/description (creator or ADMIN).
  router.put('/api/v1/albums/:albumId', requireUser, async (req, res) => {
    const albumId = validateUuid(req.params.albumId, 'albumId');
    const patch = validateUpdateAlbumBody(req.body);
    await requireAlbumGroupMember(albumId, req.currentUser, { allowPlatformAdmin: true });
    const updated = await albumsService.updateAlbum(albumId, req.currentUser, patch);
    res.json(updated);
  });

  // Delete an album and remove its MinIO objects (creator or ADMIN).
  router.delete('/api/v1/albums/:albumId', requireUser, async (req, res) => {
    const albumId = validateUuid(req.params.albumId, 'albumId');
    await requireAlbumGroupMember(albumId, req.currentUser, { allowPlatformAdmin: true });
    const result = await albumsService.deleteAlbum(albumId, req.currentUser);
    res.json(result);
  });

  return router;
}
