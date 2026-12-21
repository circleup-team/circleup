import { HttpError } from '../middleware/auth.js';

export const VALID_SCOPES = ['GLOBAL', 'REGION', 'ORG'];

function isPositiveInt(value) {
  return Number.isInteger(value) && value >= 1;
}

export function validateScopeParams(rawScope, rawScopeId) {
  const scope = String(rawScope || '').trim().toUpperCase();
  const scopeId = String(rawScopeId || '').trim();

  if (!VALID_SCOPES.includes(scope)) {
    throw new HttpError(400, 'Bad Request', `scope must be one of: ${VALID_SCOPES.join(', ')}`);
  }

  if (!scopeId || scopeId.length > 128) {
    throw new HttpError(400, 'Bad Request', 'scopeId must be between 1 and 128 characters');
  }

  if (scope === 'GLOBAL' && scopeId !== 'GLOBAL') {
    throw new HttpError(400, 'Bad Request', 'GLOBAL scope requires scopeId to be GLOBAL');
  }

  return { scope, scopeId };
}

export function validateUpdateRulesBody(scope, body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpError(400, 'Bad Request', 'Request body must be a JSON object');
  }

  const normalized = {
    mediaEnabled: body.mediaEnabled ?? null,
    maxFileSizeMb: body.maxFileSizeMb ?? null,
    maxAlbumsPerGroup: body.maxAlbumsPerGroup ?? null,
    maxItemsPerAlbum: body.maxItemsPerAlbum ?? null,
  };

  const fieldErrors = [];

  if (normalized.mediaEnabled !== null && typeof normalized.mediaEnabled !== 'boolean') {
    fieldErrors.push({ field: 'mediaEnabled', message: 'must be a boolean' });
  }
  for (const field of ['maxFileSizeMb', 'maxAlbumsPerGroup', 'maxItemsPerAlbum']) {
    if (normalized[field] !== null && !isPositiveInt(normalized[field])) {
      fieldErrors.push({ field, message: 'must be an integer >= 1' });
    }
  }

  if (scope === 'GLOBAL') {
    for (const field of ['mediaEnabled', 'maxFileSizeMb', 'maxAlbumsPerGroup', 'maxItemsPerAlbum']) {
      if (normalized[field] === null) {
        fieldErrors.push({ field, message: 'is required for GLOBAL scope' });
      }
    }
  }

  if (fieldErrors.length > 0) {
    throw new HttpError(400, 'Bad Request', 'Invalid rules payload', fieldErrors);
  }

  return normalized;
}
