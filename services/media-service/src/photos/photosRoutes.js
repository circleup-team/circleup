import { Router } from 'express';
import { validateUuid } from '../albums/albumsValidation.js';
import { requireUser } from '../middleware/auth.js';
import { validateConfirmPhotoBody, validateUploadUrlBody } from './photosValidation.js';

export function createPhotosRouter(photosService) {
  const router = Router();

  // Generate a presigned MinIO PUT URL after checking R-MED-1, R-MED-2, R-MED-4, and MIME type.
  router.post('/api/v1/groups/:groupId/photos/upload-url', requireUser, async (req, res) => {
    const groupId = validateUuid(req.params.groupId, 'groupId');
    const body = validateUploadUrlBody(req.body);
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
    const saved = await photosService.confirmUpload({
      groupId,
      actor: req.currentUser,
      ...body,
    });
    res.status(201).json(saved);
  });

  return router;
}
