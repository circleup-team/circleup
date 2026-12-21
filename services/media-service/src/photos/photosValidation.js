import { UUID_RE } from '../albums/albumsValidation.js';
import { HttpError } from '../middleware/auth.js';

// Allowed image MIME types mapped to safe file extensions.
const ALLOWED_MIME_TYPES = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

export function getExtensionForContentType(contentType) {
  if (typeof contentType !== 'string') return null;
  const cleanType = contentType.trim().toLowerCase();
  return Object.hasOwn(ALLOWED_MIME_TYPES, cleanType) ? ALLOWED_MIME_TYPES[cleanType] : null;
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

  const contentType = typeof body.contentType === 'string' ? body.contentType.trim().toLowerCase() : '';
  if (!getExtensionForContentType(contentType)) {
    fieldErrors.push({
      field: 'contentType',
      message: 'must be one of image/jpeg, image/png, image/webp',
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
