import { HttpError } from '../middleware/auth.js';

export const VALID_SCOPES = ['GLOBAL', 'REGION', 'ORG'];

function isSafeIntAtLeast(value, min) {
  return Number.isSafeInteger(value) && value >= min;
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
    expensesEnabled: body.expensesEnabled ?? null,
    maxExpenseAmountCents: body.maxExpenseAmountCents ?? null,
    maxParticipantsPerExpense: body.maxParticipantsPerExpense ?? null,
  };

  const fieldErrors = [];

  if (normalized.expensesEnabled !== null && typeof normalized.expensesEnabled !== 'boolean') {
    fieldErrors.push({ field: 'expensesEnabled', message: 'must be a boolean' });
  }
  if (
    normalized.maxExpenseAmountCents !== null &&
    !isSafeIntAtLeast(normalized.maxExpenseAmountCents, 1)
  ) {
    fieldErrors.push({ field: 'maxExpenseAmountCents', message: 'must be a safe integer >= 1' });
  }
  if (
    normalized.maxParticipantsPerExpense !== null &&
    !isSafeIntAtLeast(normalized.maxParticipantsPerExpense, 2)
  ) {
    fieldErrors.push({ field: 'maxParticipantsPerExpense', message: 'must be an integer >= 2' });
  }

  if (scope === 'GLOBAL') {
    for (const field of ['expensesEnabled', 'maxExpenseAmountCents', 'maxParticipantsPerExpense']) {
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
