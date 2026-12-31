import { randomUUID } from 'node:crypto';
import path from 'node:path';
import sharp from 'sharp';
import { HttpError } from '../middleware/auth.js';

export const MAX_CHAT_UPLOAD_MB = 100;
export const MAX_VOICE_UPLOAD_MB = 10;
export const MAX_VIDEO_PREVIEW_MB = 2;
export const CHAT_THUMB_WIDTH_PX = 480;
const MAX_INPUT_PIXELS = 50_000_000;
const BYTES_PER_MB = 1024 * 1024;

const IMAGE_FORMATS = new Map([
  ['jpeg', { contentType: 'image/jpeg', ext: 'jpg' }],
  ['png', { contentType: 'image/png', ext: 'png' }],
  ['webp', { contentType: 'image/webp', ext: 'webp' }],
  ['gif', { contentType: 'image/gif', ext: 'gif' }],
]);

const BLOCKED_EXTENSIONS = new Set([
  'exe', 'dll', 'bat', 'cmd', 'com', 'msi', 'scr', 'pif', 'vbs', 'js', 'mjs', 'cjs',
  'ps1', 'sh', 'bash', 'hta', 'jar', 'reg', 'html', 'htm', 'xhtml', 'svg', 'xml',
]);

const BLOCKED_CONTENT_TYPES = new Set([
  'text/html',
  'application/xhtml+xml',
  'image/svg+xml',
  'application/javascript',
  'text/javascript',
  'application/x-msdownload',
  'application/x-msdos-program',
  'application/x-sh',
  'application/x-csh',
]);

const SAFE_FILE_EXTENSIONS = new Map([
  ['application/pdf', 'pdf'],
  ['text/plain', 'txt'],
  ['text/csv', 'csv'],
  ['text/markdown', 'md'],
  ['application/json', 'json'],
  ['application/zip', 'zip'],
  ['application/x-zip-compressed', 'zip'],
  ['application/gzip', 'gz'],
  ['application/x-7z-compressed', '7z'],
  ['application/x-rar-compressed', 'rar'],
  ['application/msword', 'doc'],
  ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'docx'],
  ['application/vnd.ms-excel', 'xls'],
  ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'xlsx'],
  ['application/vnd.ms-powerpoint', 'ppt'],
  ['application/vnd.openxmlformats-officedocument.presentationml.presentation', 'pptx'],
  ['audio/mpeg', 'mp3'],
  ['audio/mp4', 'm4a'],
  ['audio/ogg', 'ogg'],
  ['audio/wav', 'wav'],
  ['video/mp4', 'mp4'],
  ['video/webm', 'webm'],
  ['image/jpeg', 'jpg'],
  ['image/png', 'png'],
  ['image/webp', 'webp'],
  ['image/gif', 'gif'],
]);

export function sanitizeFileName(raw, fallback = 'file') {
  let decoded = '';
  if (typeof raw === 'string') {
    try {
      decoded = decodeURIComponent(raw);
    } catch {
      decoded = raw;
    }
  }
  const base = path.basename(decoded.replace(/\\/g, '/')).replace(/[\u0000-\u001f\u007f"<>|:*?]/g, '_').trim();
  const cleaned = base.replace(/\s+/g, ' ').slice(0, 200);
  return cleaned && cleaned !== '.' && cleaned !== '..' ? cleaned : fallback;
}

function fileExtension(name) {
  const dot = name.lastIndexOf('.');
  if (dot <= 0 || dot === name.length - 1) return '';
  return name.slice(dot + 1).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 12);
}

export function attachmentObjectKey(groupId, attachmentId, ext) {
  return `chat/${groupId}/${attachmentId}.${ext || 'bin'}`;
}

export function attachmentThumbnailKey(groupId, attachmentId, ext) {
  return `chat-thumbs/${groupId}/${attachmentId}.${ext || 'jpg'}`;
}

export function toAttachmentDto(row) {
  const isImage = row.kind === 'IMAGE';
  const viewOnce = row.view_once === true;
  const encrypted = row.encrypted === true;
  return {
    attachmentId: row.id,
    groupId: row.group_id,
    uploadedBy: row.uploaded_by,
    kind: row.kind,
    fileName: row.file_name,
    contentType: row.content_type,
    sizeBytes: Number(row.size_bytes),
    url: `/api/v1/chat-attachments/${row.id}`,
    thumbnailUrl: isImage && !viewOnce ? `/api/v1/chat-attachments/${row.id}/thumbnail` : null,
    viewOnce,
    encrypted,
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at,
  };
}

/**
 * Validates image bytes with sharp (ignores client Content-Type) and generates a rotated,
 * metadata-stripped thumbnail buffer.
 */
export async function inspectAndThumbnailImage(input) {
  try {
    const image = sharp(input, { limitInputPixels: MAX_INPUT_PIXELS });
    const { format } = await image.metadata();
    const spec = IMAGE_FORMATS.get(format);
    if (!spec) {
      throw new Error(`Unsupported format ${format}`);
    }
    const thumbPipeline = sharp(input, { limitInputPixels: MAX_INPUT_PIXELS })
      .rotate()
      .resize({ width: CHAT_THUMB_WIDTH_PX, withoutEnlargement: true });
    let thumbnail;
    let thumbContentType = spec.contentType;
    let thumbExt = spec.ext;
    if (spec.contentType === 'image/png') {
      thumbnail = await thumbPipeline.png().toBuffer();
    } else if (spec.contentType === 'image/webp') {
      thumbnail = await thumbPipeline.webp({ quality: 82 }).toBuffer();
    } else {
      thumbnail = await thumbPipeline.jpeg({ quality: 82 }).toBuffer();
      thumbContentType = 'image/jpeg';
      thumbExt = 'jpg';
    }
    return {
      contentType: spec.contentType,
      ext: spec.ext,
      thumbnail,
      thumbContentType,
      thumbExt,
    };
  } catch {
    throw new HttpError(400, 'Bad Request', 'The file is not a JPEG, PNG, WebP, or GIF image we can read');
  }
}

/**
 * Tells from the first bytes which kind of recording this is (the client's Content-Type is ignored).
 * Browsers record WebM, Ogg or MP4.
 */
export function inspectVoice(buffer) {
  if (buffer.length >= 12) {
    if (buffer.readUInt32BE(0) === 0x1a45dfa3) return { contentType: 'audio/webm', ext: 'webm' };
    if (buffer.toString('latin1', 0, 4) === 'OggS') return { contentType: 'audio/ogg', ext: 'ogg' };
    if (buffer.toString('latin1', 4, 8) === 'ftyp') return { contentType: 'audio/mp4', ext: 'm4a' };
  }
  throw new HttpError(400, 'Bad Request', 'The recording is not WebM, Ogg or MP4 audio');
}

export function validateChatFile(rawName, rawContentType) {
  const fileName = sanitizeFileName(rawName, 'file');
  const contentType = String(rawContentType || 'application/octet-stream')
    .split(';')[0]
    .trim()
    .toLowerCase();
  const ext = fileExtension(fileName);
  if (ext && BLOCKED_EXTENSIONS.has(ext)) {
    throw new HttpError(400, 'Bad Request', `Files of type .${ext} are not allowed in chat`);
  }
  if (BLOCKED_CONTENT_TYPES.has(contentType)) {
    throw new HttpError(400, 'Bad Request', `Content type ${contentType} is not allowed in chat`);
  }
  const safeContentType = SAFE_FILE_EXTENSIONS.has(contentType) ? contentType : 'application/octet-stream';
  const safeExt = ext || SAFE_FILE_EXTENSIONS.get(safeContentType) || 'bin';
  return { fileName, contentType: safeContentType, ext: safeExt };
}

const isVideoSpec = (kind, contentType, fileName) =>
  kind === 'FILE' && (/^video\/(mp4|webm)$/.test(contentType) || /\.(mp4|webm)$/i.test(fileName));

const isVideo = (row) => isVideoSpec(row.kind, row.content_type, row.file_name);

export function createChatAttachmentsService({
  pool,
  rulesService,
  storage,
  photosEnabled = true,
  filesEnabled = true,
  voiceEnabled = true,
}) {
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

  async function removeObjectsQuietly(keys) {
    const valid = keys.filter(Boolean);
    if (valid.length === 0 || !storage) return;
    try {
      await storage.removeObjects(valid);
    } catch (err) {
      console.warn(`Could not remove chat attachment object(s): ${err.message}`);
    }
  }

  return {
    photosEnabled,
    filesEnabled,
    voiceEnabled,

    async uploadAttachment({ groupId, actor, kind, fileName, contentType, buffer, viewOnce = false, encrypted = false }) {
      const isViewOnce = viewOnce === true;
      const isEncrypted = encrypted === true;
      if (kind !== 'IMAGE' && kind !== 'FILE' && kind !== 'VOICE') {
        throw new HttpError(400, 'Bad Request', 'kind must be IMAGE, FILE or VOICE');
      }
      if (kind === 'IMAGE' && !photosEnabled) {
        throw new HttpError(404, 'Not Found', 'Chat photos are turned off');
      }
      if (kind === 'FILE' && !filesEnabled) {
        throw new HttpError(404, 'Not Found', 'Chat files are turned off');
      }
      if (kind === 'VOICE' && !voiceEnabled) {
        throw new HttpError(404, 'Not Found', 'Voice messages are turned off');
      }
      if (isViewOnce && kind === 'VOICE') {
        throw new HttpError(400, 'Bad Request', 'Only photos and videos can be sent as view once');
      }

      const rules = await rulesService.getEffectiveRules(actor.orgId, actor.region);
      if (!rules.mediaEnabled) {
        throw new HttpError(403, 'Forbidden', 'Media is disabled for this organization/region (R-MED-1)');
      }
      const maxBytes = rules.maxFileSizeMb * BYTES_PER_MB;
      if (buffer.length > maxBytes) {
        throw new HttpError(
          400,
          'Bad Request',
          `File size exceeds the maximum allowed size of ${rules.maxFileSizeMb} MB (R-MED-2)`
        );
      }
      if (kind === 'VOICE' && buffer.length > MAX_VOICE_UPLOAD_MB * BYTES_PER_MB) {
        throw new HttpError(400, 'Bad Request', `A voice message can be at most ${MAX_VOICE_UPLOAD_MB} MB`);
      }

      const attachmentId = randomUUID();
      let storedName;
      let storedContentType;
      let objectKey;
      let thumbnailKey = null;
      let objectsToCleanup = [];

      if (isEncrypted) {
        storedName = 'encrypted.bin';
        storedContentType = 'application/octet-stream';
        objectKey = attachmentObjectKey(groupId, attachmentId, 'bin');
        thumbnailKey = null;
        objectsToCleanup = [objectKey];
        await withStorage(() => storage.putObjectBuffer(objectKey, buffer, storedContentType));
      } else if (kind === 'IMAGE') {
        const inspected = await inspectAndThumbnailImage(buffer);
        storedName = sanitizeFileName(fileName, `photo.${inspected.ext}`);
        storedContentType = inspected.contentType;
        objectKey = attachmentObjectKey(groupId, attachmentId, inspected.ext);
        if (isViewOnce) {
          thumbnailKey = null;
          objectsToCleanup = [objectKey];
          await withStorage(() => storage.putObjectBuffer(objectKey, buffer, storedContentType));
        } else {
          thumbnailKey = attachmentThumbnailKey(groupId, attachmentId, inspected.thumbExt);
          objectsToCleanup = [objectKey, thumbnailKey];
          await withStorage(() => storage.putObjectBuffer(objectKey, buffer, storedContentType));
          try {
            await withStorage(() => storage.putObjectBuffer(thumbnailKey, inspected.thumbnail, inspected.thumbContentType));
          } catch (err) {
            console.warn(`Failed to store chat photo thumbnail ${attachmentId}: ${err.message}`);
            thumbnailKey = null;
          }
        }
      } else if (kind === 'VOICE') {
        const inspected = inspectVoice(buffer);
        storedName = `voice-message.${inspected.ext}`;
        storedContentType = inspected.contentType;
        objectKey = attachmentObjectKey(groupId, attachmentId, inspected.ext);
        objectsToCleanup = [objectKey];
        await withStorage(() => storage.putObjectBuffer(objectKey, buffer, storedContentType));
      } else {
        const validated = validateChatFile(fileName, contentType);
        if (isViewOnce && !isVideoSpec(kind, validated.contentType, validated.fileName)) {
          throw new HttpError(400, 'Bad Request', 'Only photos and videos can be sent as view once');
        }
        storedName = validated.fileName;
        storedContentType = validated.contentType;
        objectKey = attachmentObjectKey(groupId, attachmentId, validated.ext);
        objectsToCleanup = [objectKey];
        await withStorage(() => storage.putObjectBuffer(objectKey, buffer, storedContentType));
      }

      try {
        const { rows } = await pool.query(
          `INSERT INTO chat_attachments
             (id, group_id, uploaded_by, kind, file_name, content_type, size_bytes, object_key, thumbnail_key, view_once, encrypted)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
           RETURNING *`,
          [
            attachmentId,
            groupId,
            actor.userId,
            kind,
            storedName,
            storedContentType,
            buffer.length,
            objectKey,
            thumbnailKey,
            isViewOnce,
            isEncrypted,
          ]
        );
        return toAttachmentDto(rows[0]);
      } catch (err) {
        await removeObjectsQuietly(objectsToCleanup);
        throw err;
      }
    },

    async getAttachmentMeta(attachmentId) {
      const { rows } = await pool.query('SELECT * FROM chat_attachments WHERE id = $1', [attachmentId]);
      if (rows.length === 0) {
        throw new HttpError(404, 'Not Found', 'Attachment not found');
      }
      return rows[0];
    },

    /** The picture shown for a video or encrypted photo before it is opened; the sender's browser makes it. */
    async saveVideoPreview(row, actor, buffer) {
      if (!filesEnabled && row.kind !== 'IMAGE') throw new HttpError(404, 'Not Found', 'Chat files are turned off');
      if (row.uploaded_by !== actor.userId) {
        throw new HttpError(403, 'Forbidden', 'Only the uploader can add a preview picture');
      }
      if (row.view_once === true) {
        throw new HttpError(400, 'Bad Request', 'One-time videos cannot have a preview picture');
      }
      if (row.thumbnail_key) throw new HttpError(409, 'Conflict', 'The attachment already has a preview picture');
      if (row.encrypted === true) {
        if (row.kind !== 'IMAGE' && row.kind !== 'FILE') {
          throw new HttpError(400, 'Bad Request', 'Only encrypted photos and videos can have a preview picture');
        }
        const key = attachmentThumbnailKey(row.group_id, row.id, 'bin');
        await withStorage(() => storage.putObjectBuffer(key, buffer, 'application/octet-stream'));
        await pool.query('UPDATE chat_attachments SET thumbnail_key = $2 WHERE id = $1', [row.id, key]);
        return;
      }
      if (!isVideo(row)) throw new HttpError(400, 'Bad Request', 'Only a video can have a preview picture');
      const { contentType, thumbnail } = await inspectAndThumbnailImage(buffer);
      if (contentType !== 'image/jpeg') {
        throw new HttpError(400, 'Bad Request', 'The preview picture must be a JPEG image');
      }
      const key = attachmentThumbnailKey(row.group_id, row.id, 'jpg');
      await withStorage(() => storage.putObjectBuffer(key, thumbnail, 'image/jpeg'));
      await pool.query('UPDATE chat_attachments SET thumbnail_key = $2 WHERE id = $1', [row.id, key]);
    },

    async readAttachmentBytes(row, { thumbnail = false, viewerUserId = null } = {}) {
      const viewOnce = row.view_once === true;
      if (viewOnce && thumbnail) {
        throw new HttpError(403, 'Forbidden', 'One-time media has no preview picture');
      }
      if (thumbnail && (row.kind === 'FILE' || row.encrypted === true) && !row.thumbnail_key) {
        throw new HttpError(404, 'Not Found', 'This attachment has no preview picture');
      }
      let claimedView = false;
      if (viewOnce) {
        if (!viewerUserId) {
          throw new HttpError(401, 'Unauthorized', 'Authentication required to open one-time media');
        }
        if (row.uploaded_by === viewerUserId) {
          throw new HttpError(403, 'Forbidden', 'One-time media cannot be reopened by the sender');
        }
        const claim = await pool.query(
          `INSERT INTO chat_attachment_views (attachment_id, user_id)
           VALUES ($1, $2)
           ON CONFLICT (attachment_id, user_id) DO NOTHING
           RETURNING attachment_id`,
          [row.id, viewerUserId]
        );
        if (!claim.rows || claim.rows.length === 0) {
          throw new HttpError(410, 'Gone', 'This one-time media has already been viewed');
        }
        claimedView = true;
      }
      const key = thumbnail && row.thumbnail_key ? row.thumbnail_key : row.object_key;
      let buffer;
      try {
        buffer = await withStorage(() => storage.getObjectBuffer(key));
      } catch (err) {
        if (claimedView) {
          await pool.query(
            'DELETE FROM chat_attachment_views WHERE attachment_id = $1 AND user_id = $2',
            [row.id, viewerUserId]
          ).catch(() => undefined);
        }
        throw err;
      }
      const encrypted = row.encrypted === true;
      return {
        buffer,
        contentType: encrypted
          ? 'application/octet-stream'
          : thumbnail && row.thumbnail_key && (row.content_type === 'image/gif' || row.kind === 'FILE')
            ? 'image/jpeg'
            : row.content_type,
        fileName: row.file_name,
        kind: row.kind,
        viewOnce,
        encrypted,
      };
    },

    async deleteAttachment(attachmentId, actor) {
      const { rows } = await pool.query('SELECT * FROM chat_attachments WHERE id = $1', [attachmentId]);
      if (rows.length === 0) {
        throw new HttpError(404, 'Not Found', 'Attachment not found');
      }
      const row = rows[0];
      if (actor.role !== 'ADMIN' && row.uploaded_by !== actor.userId) {
        throw new HttpError(403, 'Forbidden', 'Only the uploader or an admin can delete this attachment');
      }
      await pool.query('DELETE FROM chat_attachments WHERE id = $1', [attachmentId]);
      await removeObjectsQuietly([row.object_key, row.thumbnail_key]);
      return { deleted: true, attachmentId };
    },
  };
}
