import express, { Router } from 'express';
import { validateUuid } from '../albums/albumsValidation.js';
import { HttpError, requireUser } from '../middleware/auth.js';
import { MAX_UPLOAD_MB } from './avatarsService.js';
import { noGroupAccessCheck } from '../security/groupAccess.js';

const readPhoto = express.raw({ type: ['image/jpeg', 'image/png', 'image/webp'], limit: `${MAX_UPLOAD_MB}mb` });

function readPhotoBody(req, res, next) {
  readPhoto(req, res, (err) => {
    if (err?.type === 'entity.too.large') {
      next(new HttpError(413, 'Payload Too Large', `A profile photo can be at most ${MAX_UPLOAD_MB} MB`));
    } else if (err) {
      next(err);
    } else if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
      next(new HttpError(400, 'Bad Request', 'Only image/jpeg, image/png, and image/webp are allowed'));
    } else {
      next();
    }
  });
}

/** Profile photos. Mounted only with FEATURE_PROFILE_PHOTO on, so every path is 404 without it. */
export function createAvatarsRouter(avatarsService, groupAccess = noGroupAccessCheck) {
  const router = Router();

  const requireGroupInfoEditor = async (req, _res, next) => {
    const groupId = validateUuid(req.params.groupId, 'groupId');
    req.groupId = groupId;
    if (groupAccess.requireGroupInfoEditor) {
      await groupAccess.requireGroupInfoEditor(groupId, req.currentUser);
    } else {
      await groupAccess.requireAdmin(groupId, req.currentUser);
    }
    next();
  };

  // The body is the photo itself. Answers with the address to save in the Auth profile.
  router.put('/api/v1/avatars/me', requireUser, readPhotoBody, async (req, res) => {
    res.json(await avatarsService.saveAvatar(req.currentUser, req.body));
  });

  // Group profile photos follow edit_info_mode (OWNER_ONLY by default, or EVERYONE).
  router.put(
    '/api/v1/avatars/groups/:groupId',
    requireUser,
    requireGroupInfoEditor,
    readPhotoBody,
    async (req, res) => {
      res.json(await avatarsService.saveGroupAvatar(req.currentUser, req.groupId, req.body));
    }
  );

  router.delete('/api/v1/avatars/groups/:groupId', requireUser, requireGroupInfoEditor, async (req, res) => {
    await avatarsService.deleteGroupAvatar(req.groupId);
    res.status(204).end();
  });

  router.get('/api/v1/avatars/groups/:groupId/:avatarId', requireUser, async (req, res) => {
    const groupId = validateUuid(req.params.groupId, 'groupId');
    const avatarId = validateUuid(req.params.avatarId, 'avatarId');
    await (groupAccess.requireGroupMember
      ? groupAccess.requireGroupMember(groupId, req.currentUser)
      : groupAccess.requireMember(groupId, req.currentUser));
    const photo = await avatarsService.getGroupAvatar(groupId, avatarId);
    sendAvatarImage(res, photo);
  });

  router.delete('/api/v1/avatars/me', requireUser, async (req, res) => {
    await avatarsService.deleteAvatar(req.currentUser.userId);
    res.status(204).end();
  });

  // Any signed-in user who has the address, which member lists give to people in the same group.
  router.get('/api/v1/avatars/:userId/:avatarId', requireUser, async (req, res) => {
    const userId = validateUuid(req.params.userId, 'userId');
    const avatarId = validateUuid(req.params.avatarId, 'avatarId');
    const photo = await avatarsService.getAvatar(userId, avatarId);
    sendAvatarImage(res, photo);
  });

  return router;
}

function sendAvatarImage(res, photo) {
  res.set('Cache-Control', 'private, max-age=86400');
  res.set('X-Content-Type-Options', 'nosniff');
  res.type('image/jpeg').send(photo);
}
