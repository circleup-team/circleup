import { HttpError } from '../middleware/auth.js';

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function validateUuid(value, label = 'id') {
  const cleaned = String(value || '').trim();
  if (!UUID_RE.test(cleaned)) {
    throw new HttpError(400, 'Bad Request', `${label} must be a valid UUID`);
  }
  return cleaned;
}

export function validateCreateAlbumBody(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpError(400, 'Bad Request', 'Request body must be a JSON object');
  }

  const fieldErrors = [];
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (!name || name.length > 120) {
    fieldErrors.push({ field: 'name', message: 'must be a non-empty string up to 120 characters' });
  }

  let description = null;
  if (body.description !== undefined && body.description !== null) {
    if (typeof body.description !== 'string' || body.description.length > 2000) {
      fieldErrors.push({ field: 'description', message: 'must be a string up to 2000 characters' });
    } else {
      description = body.description.trim() || null;
    }
  }

  let eventId = null;
  if (body.eventId !== undefined && body.eventId !== null && body.eventId !== '') {
    if (typeof body.eventId !== 'string' || !UUID_RE.test(body.eventId.trim())) {
      fieldErrors.push({ field: 'eventId', message: 'must be a valid UUID' });
    } else {
      eventId = body.eventId.trim();
    }
  }

  if (fieldErrors.length > 0) {
    throw new HttpError(400, 'Bad Request', 'Invalid album payload', fieldErrors);
  }

  return { name, description, eventId };
}

export function validateUpdateAlbumBody(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpError(400, 'Bad Request', 'Request body must be a JSON object');
  }

  const hasName = Object.hasOwn(body, 'name');
  const hasDescription = Object.hasOwn(body, 'description');
  if (!hasName && !hasDescription) {
    throw new HttpError(400, 'Bad Request', 'Provide at least one field to update: name or description');
  }

  const fieldErrors = [];
  const patch = {};

  if (hasName) {
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name || name.length > 120) {
      fieldErrors.push({ field: 'name', message: 'must be a non-empty string up to 120 characters' });
    } else {
      patch.name = name;
    }
  }

  if (hasDescription) {
    if (body.description === null) {
      patch.description = null;
    } else if (typeof body.description !== 'string' || body.description.length > 2000) {
      fieldErrors.push({ field: 'description', message: 'must be a string up to 2000 characters' });
    } else {
      patch.description = body.description.trim() || null;
    }
  }

  if (fieldErrors.length > 0) {
    throw new HttpError(400, 'Bad Request', 'Invalid album update payload', fieldErrors);
  }

  return patch;
}
