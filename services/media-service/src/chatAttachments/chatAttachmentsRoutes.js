import express, { Router } from 'express';
import { validateUuid } from '../albums/albumsValidation.js';
import { HttpError, requireUser } from '../middleware/auth.js';
import { noGroupAccessCheck } from '../security/groupAccess.js';
import { MAX_CHAT_UPLOAD_MB } from './chatAttachmentsService.js';

const readRawBody = express.raw({ type: '*/*', limit: `${MAX_CHAT_UPLOAD_MB}mb` });

function parseRawAttachment(req, res, next) {
  readRawBody(req, res, (err) => {
    if (err?.type === 'entity.too.large') {
      next(new HttpError(413, 'Payload Too Large', `A chat attachment can be at most ${MAX_CHAT_UPLOAD_MB} MB`));
    } else if (err) {
      next(err);
    } else if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
      next(new HttpError(400, 'Bad Request', 'Uploaded file is empty'));
    } else {
      next();
    }
  });
}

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
      const saved = await chatAttachmentsService.uploadAttachment({
        groupId,
        actor: req.currentUser,
        kind,
        fileName: req.headers['x-file-name'],
        contentType: req.headers['content-type'],
        buffer: req.body,
      });
      res.status(201).json(saved);
    }
  );

  router.get('/api/v1/chat-attachments/:attachmentId', requireUser, async (req, res) => {
    const attachmentId = validateUuid(req.params.attachmentId, 'attachmentId');
    const row = await chatAttachmentsService.getAttachmentMeta(attachmentId);
    await groupAccess.requireMember(row.group_id, req.currentUser);
    const { buffer, contentType, fileName, kind } = await chatAttachmentsService.readAttachmentBytes(row);
    res.set('Cache-Control', 'private, max-age=86400');
    res.set('X-Content-Type-Options', 'nosniff');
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
