import { Router } from 'express';
import { validateUuid } from '../albums/albumsValidation.js';
import { requireAdmin, requireUser } from '../middleware/auth.js';
import { noGroupAccessCheck } from '../security/groupAccess.js';
import { validateConfirmPhotoBody, validateUploadUrlBody } from './photosValidation.js';

export function createPhotosRouter(photosService, groupAccess = noGroupAccessCheck, albumsService = null) {
  const router = Router();

  async function requirePhotoGroupMember(photoId, user, { allowPlatformAdmin = false } = {}) {
    if (!groupAccess.enforcing || (allowPlatformAdmin && user.role === 'ADMIN')) {
      return;
    }
    const groupId = await photosService.getPhotoGroupId(photoId);
    await groupAccess.requireMember(groupId, user);
  }

  // Generate a presigned MinIO PUT URL after checking R-MED-1, R-MED-2, R-MED-4, and MIME type.
  router.post('/api/v1/groups/:groupId/photos/upload-url', requireUser, async (req, res) => {
    const groupId = validateUuid(req.params.groupId, 'groupId');
    const body = validateUploadUrlBody(req.body);
    await groupAccess.requireMember(groupId, req.currentUser, { adding: true });
    const result = await photosService.createUploadUrl({
      groupId,
      actor: req.currentUser,
      ...body,
    });
    res.status(201).json(result);
  });

  // Confirm an uploaded file exists in MinIO, check rules/size, and save it to media_items.
  router.post('/api/v1/groups/:groupId/photos/confirm', requireUser, async (req, res) => {
    const groupId = validateUuid(req.params.groupId, 'groupId');
    const body = validateConfirmPhotoBody(req.body);
    await groupAccess.requireMember(groupId, req.currentUser, { adding: true });
    const saved = await photosService.confirmUpload({
      groupId,
      actor: req.currentUser,
      ...body,
    });
    res.status(201).json(saved);
  });

  // List photos in an album (FR-MED-04).
  router.get('/api/v1/albums/:albumId/photos', requireUser, async (req, res) => {
    const albumId = validateUuid(req.params.albumId, 'albumId');
    if (groupAccess.enforcing) {
      const album = await albumsService.getAlbum(albumId);
      await groupAccess.requireMember(album.groupId, req.currentUser);
    }
    const result = await photosService.listAlbumPhotos(albumId);
    res.json(result);
  });

  // Generate a presigned MinIO GET URL for downloading a photo (FR-MED-04).
  router.get('/api/v1/photos/:photoId/download-url', requireUser, async (req, res) => {
    const photoId = validateUuid(req.params.photoId, 'photoId');
    await requirePhotoGroupMember(photoId, req.currentUser);
    const result = await photosService.getDownloadUrl(photoId);
    res.json(result);
  });

  // Delete a photo (uploader or ADMIN, FR-MED-05).
  router.delete('/api/v1/photos/:photoId', requireUser, async (req, res) => {
    const photoId = validateUuid(req.params.photoId, 'photoId');
    await requirePhotoGroupMember(photoId, req.currentUser, { allowPlatformAdmin: true });
    const result = await photosService.deletePhoto(photoId, req.currentUser);
    res.json(result);
  });

  // Admin remove photo with audit log (FR-MED-06).
  router.delete('/api/v1/admin/photos/:photoId', requireAdmin, async (req, res) => {
    const photoId = validateUuid(req.params.photoId, 'photoId');
    const result = await photosService.deletePhoto(photoId, req.currentUser, { isAdminAction: true });
    res.json(result);
  });

  // Get aggregate album/item/bytes storage usage for a group.
  router.get('/api/v1/groups/:groupId/storage', requireUser, async (req, res) => {
    const groupId = validateUuid(req.params.groupId, 'groupId');
    await groupAccess.requireMember(groupId, req.currentUser);
    const usage = await photosService.getGroupStorageUsage(groupId);
    res.json(usage);
  });

  return router;
}
