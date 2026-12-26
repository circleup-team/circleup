import path from 'node:path';
import { UUID_RE } from '../albums/albumsValidation.js';
import { HttpError } from '../middleware/auth.js';

// Allowed photo, video, and document/file MIME types mapped to safe extensions.
// Dangerous active content (HTML, SVG, scripts, executables) is deliberately excluded.
const ALLOWED_MIME_TYPES = {
  // Photos
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  // Videos
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  // Audio
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'audio/ogg': 'ogg',
  'audio/wav': 'wav',
  // Documents & archives
  'application/pdf': 'pdf',
  'text/plain': 'txt',
  'text/csv': 'csv',
  'text/markdown': 'md',
  'application/json': 'json',
  'application/zip': 'zip',
  'application/x-zip-compressed': 'zip',
  'application/gzip': 'gz',
  'application/x-7z-compressed': '7z',
  'application/x-rar-compressed': 'rar',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.ms-excel': 'xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.ms-powerpoint': 'ppt',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
};

const THUMBNAIL_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

export const UNSUPPORTED_MEDIA_TYPE_MESSAGE =
  'File type is not allowed in a folder (supported: JPEG, PNG, WebP, GIF, MP4, WebM, PDF, text, CSV, JSON, archives, Office docs, and common audio)';

function normalizeMimeType(contentType) {
  if (typeof contentType !== 'string') return '';
  return contentType.split(';')[0].trim().toLowerCase();
}

export function getExtensionForContentType(contentType) {
  const cleanType = normalizeMimeType(contentType);
  return Object.hasOwn(ALLOWED_MIME_TYPES, cleanType) ? ALLOWED_MIME_TYPES[cleanType] : null;
}

export function isThumbnailContentType(contentType) {
  return THUMBNAIL_MIME_TYPES.has(normalizeMimeType(contentType));
}

export function sanitizeItemFileName(raw) {
  if (raw === undefined || raw === null || raw === '') return null;
  if (typeof raw !== 'string') return null;
  const base = path
    .basename(raw.replace(/\\/g, '/'))
    .replace(/[\u0000-\u001f\u007f"<>|:*?]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 255);
  return base && base !== '.' && base !== '..' ? base : null;
}

export function validateUploadUrlBody(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpError(400, 'Bad Request', 'Request body must be a JSON object');
  }

  const fieldErrors = [];

  const albumId = typeof body.albumId === 'string' ? body.albumId.trim() : '';
  if (!UUID_RE.test(albumId)) {
    fieldErrors.push({ field: 'albumId', message: 'must be a valid UUID' });
  }

  const contentType = normalizeMimeType(body.contentType);
  if (!getExtensionForContentType(contentType)) {
    fieldErrors.push({
      field: 'contentType',
      message: UNSUPPORTED_MEDIA_TYPE_MESSAGE,
    });
  }

  const sizeBytes = body.sizeBytes;
  if (typeof sizeBytes !== 'number' || !Number.isSafeInteger(sizeBytes) || sizeBytes < 1) {
    fieldErrors.push({ field: 'sizeBytes', message: 'must be a positive integer' });
  }

  if (fieldErrors.length > 0) {
    throw new HttpError(400, 'Bad Request', 'Invalid upload URL payload', fieldErrors);
  }

  return { albumId, contentType, sizeBytes };
}

export function validateConfirmPhotoBody(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpError(400, 'Bad Request', 'Request body must be a JSON object');
  }

  const fieldErrors = [];

  const albumId = typeof body.albumId === 'string' ? body.albumId.trim() : '';
  if (!UUID_RE.test(albumId)) {
    fieldErrors.push({ field: 'albumId', message: 'must be a valid UUID' });
  }

  const objectKey = typeof body.objectKey === 'string' ? body.objectKey.trim() : '';
  if (!objectKey || objectKey.length > 512 || objectKey.includes('..') || objectKey.includes('\\')) {
    fieldErrors.push({ field: 'objectKey', message: 'must be a valid MinIO object key' });
  }

  const contentType = normalizeMimeType(body.contentType);
  if (!getExtensionForContentType(contentType)) {
    fieldErrors.push({
      field: 'contentType',
      message: UNSUPPORTED_MEDIA_TYPE_MESSAGE,
    });
  }

  const fileName = sanitizeItemFileName(body.fileName);

  if (fieldErrors.length > 0) {
    throw new HttpError(400, 'Bad Request', 'Invalid confirm upload payload', fieldErrors);
  }

  return fileName ? { albumId, objectKey, contentType, fileName } : { albumId, objectKey, contentType };
}
