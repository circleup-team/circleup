import { Router } from 'express';
import { requireUser } from '../middleware/auth.js';
import {
  validateCreateAlbumBody,
  validateUpdateAlbumBody,
  validateUuid,
} from './albumsValidation.js';

export function createAlbumsRouter(albumsService) {
  const router = Router();

  // Create an album inside a group (enforces R-MED-1 and R-MED-3).
  router.post('/api/v1/groups/:groupId/albums', requireUser, async (req, res) => {
    const groupId = validateUuid(req.params.groupId, 'groupId');
    const body = validateCreateAlbumBody(req.body);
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
    const result = await albumsService.listGroupAlbums(groupId);
    res.json(result);
  });

  // Get one album by albumId.
  router.get('/api/v1/albums/:albumId', requireUser, async (req, res) => {
    const albumId = validateUuid(req.params.albumId, 'albumId');
    const album = await albumsService.getAlbum(albumId);
    res.json(album);
  });

  // Update album name/description (creator or ADMIN).
  router.put('/api/v1/albums/:albumId', requireUser, async (req, res) => {
    const albumId = validateUuid(req.params.albumId, 'albumId');
    const patch = validateUpdateAlbumBody(req.body);
    const updated = await albumsService.updateAlbum(albumId, req.currentUser, patch);
    res.json(updated);
  });

  // Delete an album and remove its MinIO objects (creator or ADMIN).
  router.delete('/api/v1/albums/:albumId', requireUser, async (req, res) => {
    const albumId = validateUuid(req.params.albumId, 'albumId');
    const result = await albumsService.deleteAlbum(albumId, req.currentUser);
    res.json(result);
  });

  return router;
}
