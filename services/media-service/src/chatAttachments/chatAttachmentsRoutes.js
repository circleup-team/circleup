import express, { Router } from 'express';
import { validateUuid } from '../albums/albumsValidation.js';
import { HttpError, requireUser } from '../middleware/auth.js';
import { noGroupAccessCheck } from '../security/groupAccess.js';
import { MAX_CHAT_UPLOAD_MB, MAX_VIDEO_PREVIEW_MB } from './chatAttachmentsService.js';

function rawBody(limitMb, what) {
  const read = express.raw({ type: '*/*', limit: `${limitMb}mb` });
  return (req, res, next) => {
    read(req, res, (err) => {
      if (err?.type === 'entity.too.large') {
        next(new HttpError(413, 'Payload Too Large', `${what} can be at most ${limitMb} MB`));
      } else if (err) {
        next(err);
      } else if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        next(new HttpError(400, 'Bad Request', 'Uploaded file is empty'));
      } else {
        next();
      }
    });
  };
}

const parseRawAttachment = rawBody(MAX_CHAT_UPLOAD_MB, 'A chat attachment');
const parseRawPreview = rawBody(MAX_VIDEO_PREVIEW_MB, 'A preview picture');

function contentDispositionAttachment(fileName) {
  const safeAscii = String(fileName || 'file').replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return `attachment; filename="${safeAscii}"; filename*=UTF-8''${encodeURIComponent(fileName || 'file')}`;
}

export function createChatAttachmentsRouter(chatAttachmentsService, groupAccess = noGroupAccessCheck) {
  const router = Router();

  router.post(
    '/api/v1/groups/:groupId/chat-attachments',
    requireUser,
    parseRawAttachment,
    async (req, res) => {
      const groupId = validateUuid(req.params.groupId, 'groupId');
      await groupAccess.requireMember(groupId, req.currentUser);
      const kind = String(req.query.kind || '').trim().toUpperCase();
      const viewOnce = String(req.query.viewOnce || '').trim().toLowerCase() === 'true';
      const encrypted = String(req.query.encrypted || '').trim().toLowerCase() === 'true';
      const saved = await chatAttachmentsService.uploadAttachment({
        groupId,
        actor: req.currentUser,
        kind,
        fileName: req.headers['x-file-name'],
        contentType: req.headers['content-type'],
        buffer: req.body,
        viewOnce,
        encrypted,
      });
      res.status(201).json(saved);
    }
  );

  router.get('/api/v1/chat-attachments/:attachmentId', requireUser, async (req, res) => {
    const attachmentId = validateUuid(req.params.attachmentId, 'attachmentId');
    const row = await chatAttachmentsService.getAttachmentMeta(attachmentId);
    await groupAccess.requireMember(row.group_id, req.currentUser);
    const { buffer, contentType, fileName, kind, viewOnce, encrypted } = await chatAttachmentsService.readAttachmentBytes(row, {
      viewerUserId: req.currentUser.userId,
    });
    res.set('X-Content-Type-Options', 'nosniff');
    if (viewOnce) {
      res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      res.set('Pragma', 'no-cache');
      res.set('Expires', '0');
      res.type(encrypted ? 'application/octet-stream' : (contentType || 'application/octet-stream')).send(buffer);
      return;
    }
    res.set('Cache-Control', 'private, max-age=86400');
    if (encrypted) {
      res.type('application/octet-stream').send(buffer);
      return;
    }
    if (kind === 'FILE') {
      res.set('Content-Disposition', contentDispositionAttachment(fileName));
      res.type(contentType || 'application/octet-stream').send(buffer);
      return;
    }
    res.type(contentType).send(buffer);
  });

  router.get('/api/v1/chat-attachments/:attachmentId/thumbnail', requireUser, async (req, res) => {
    const attachmentId = validateUuid(req.params.attachmentId, 'attachmentId');
    const row = await chatAttachmentsService.getAttachmentMeta(attachmentId);
    await groupAccess.requireMember(row.group_id, req.currentUser);
    const { buffer, contentType } = await chatAttachmentsService.readAttachmentBytes(row, { thumbnail: true });
    res.set('Cache-Control', 'private, max-age=86400');
    res.set('X-Content-Type-Options', 'nosniff');
    res.type(contentType).send(buffer);
  });

  router.put('/api/v1/chat-attachments/:attachmentId/thumbnail', requireUser, parseRawPreview, async (req, res) => {
    const attachmentId = validateUuid(req.params.attachmentId, 'attachmentId');
    const row = await chatAttachmentsService.getAttachmentMeta(attachmentId);
    await groupAccess.requireMember(row.group_id, req.currentUser);
    await chatAttachmentsService.saveVideoPreview(row, req.currentUser, req.body);
    res.status(204).end();
  });

  router.delete('/api/v1/chat-attachments/:attachmentId', requireUser, async (req, res) => {
    const attachmentId = validateUuid(req.params.attachmentId, 'attachmentId');
    const row = await chatAttachmentsService.getAttachmentMeta(attachmentId);
    if (req.currentUser.role !== 'ADMIN') {
      await groupAccess.requireMember(row.group_id, req.currentUser);
    }
    res.json(await chatAttachmentsService.deleteAttachment(attachmentId, req.currentUser));
  });

  return router;
}
