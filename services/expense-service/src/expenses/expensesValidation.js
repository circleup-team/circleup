import { HttpError } from '../middleware/auth.js';
import { VALID_SPLIT_TYPES } from './splitEngine.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CURRENCY_RE = /^[A-Z]{3}$/;

export function validateUuid(value, label = 'id') {
  const id = String(value || '').trim().toLowerCase();
  if (!UUID_RE.test(id)) {
    throw new HttpError(400, 'Bad Request', `${label} must be a valid UUID`);
  }
  return id;
}

function checkParticipants(participants) {
  if (!Array.isArray(participants) || participants.length === 0) {
    throw new HttpError(400, 'Bad Request', 'participants must be a non-empty array');
  }
  return participants.map((participant, i) => {
    const uid = String(participant?.userId || '').trim().toLowerCase();
    if (!UUID_RE.test(uid)) {
      throw new HttpError(400, 'Bad Request', `participants[${i}].userId must be a valid UUID`);
    }
    return { ...participant, userId: uid };
  });
}

export function validateSplitPreviewBody(body) {
  if (!body || typeof body !== 'object') {
    throw new HttpError(400, 'Bad Request', 'Body must be JSON');
  }
  const splitType = String(body.splitType || '').trim().toUpperCase();
  if (!VALID_SPLIT_TYPES.includes(splitType)) {
    throw new HttpError(400, 'Bad Request', 'splitType must be EQUAL, AMOUNT, or PERCENT');
  }
  const currency = body.currency ? String(body.currency).trim().toUpperCase() : 'INR';
  if (!CURRENCY_RE.test(currency)) {
    throw new HttpError(400, 'Bad Request', 'currency must be a 3-letter code (like INR)');
  }
  const participants = checkParticipants(body.participants);

  return { amount: body.amount, currency, splitType, participants };
}

export function validateCreateExpenseBody(body, defaultPaidBy) {
  const base = validateSplitPreviewBody(body);

  const title = typeof body.title === 'string' ? body.title.trim() : '';
  if (!title || title.length > 160) {
    throw new HttpError(400, 'Bad Request', 'title must be 1 to 160 characters');
  }

  const description = typeof body.description === 'string' ? body.description.trim() || null : null;
  if (description && description.length > 2000) {
    throw new HttpError(400, 'Bad Request', 'description max length is 2000 characters');
  }

  const paidBy = body.paidBy ? validateUuid(body.paidBy, 'paidBy') : String(defaultPaidBy || '').trim().toLowerCase();

  return { ...base, title, description, paidBy };
}
