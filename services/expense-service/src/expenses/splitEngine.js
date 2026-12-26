import { HttpError } from '../middleware/auth.js';

export const VALID_SPLIT_TYPES = ['EQUAL', 'AMOUNT', 'PERCENT', 'SHARES'];
export const SPLIT_TYPE_ERROR = 'splitType must be EQUAL, AMOUNT, PERCENT, or SHARES';
const MAX_SHARES = 1000;

// Only allow numbers with up to 2 decimals (example: 100, 33.5, 33.34).
const TWO_DECIMAL_RE = /^\d+(?:\.\d{1,2})?$/;

// Turn 3334 -> 33.34 (rupees).
export function toRupees(units) {
  return Number((units / 100).toFixed(2));
}

// Turn 3334 -> "33.34" (for clear error messages).
export function formatRupees(units) {
  return (units / 100).toFixed(2);
}

// Turn a rupee number (like 100.50) into whole hundredths (10050)
// so JavaScript never messes up decimal math (like 0.1 + 0.2).
export function parseRupeesToUnits(value, fieldName = 'amount', { allowZero = false } = {}) {
  if (typeof value !== 'number' && typeof value !== 'string') {
    throw new HttpError(400, 'Bad Request', `${fieldName} must be a number`);
  }

  const text = String(value).trim();
  if (!TWO_DECIMAL_RE.test(text)) {
    throw new HttpError(400, 'Bad Request', `${fieldName} must have at most 2 decimal places`);
  }

  const [rupees, paise = ''] = text.split('.');
  const units = Number(rupees) * 100 + Number(paise.padEnd(2, '0'));

  if (!allowZero && units <= 0) {
    throw new HttpError(400, 'Bad Request', `${fieldName} must be greater than 0`);
  }
  return units;
}

// Turn a percentage (like 33.34) into hundredths (3334). 100% = 10000.
function parsePercent(value, index) {
  if (typeof value !== 'number' && typeof value !== 'string') {
    throw new HttpError(400, 'Bad Request', `participants[${index}].percent must be a number`);
  }
  const text = String(value).trim();
  if (!TWO_DECIMAL_RE.test(text)) {
    throw new HttpError(400, 'Bad Request', `participants[${index}].percent must have at most 2 decimals`);
  }
  const [whole, frac = ''] = text.split('.');
  const units = Number(whole) * 100 + Number(frac.padEnd(2, '0'));
  if (units > 10000) {
    throw new HttpError(400, 'Bad Request', `participants[${index}].percent cannot exceed 100`);
  }
  return units;
}

// Whole shares only: 1, 2, 3...
function parseShares(value, index) {
  const text = typeof value === 'number' || typeof value === 'string' ? String(value).trim() : '';
  if (!/^\d{1,4}$/.test(text) || Number(text) < 1 || Number(text) > MAX_SHARES) {
    throw new HttpError(400, 'Bad Request', `participants[${index}].shares must be a whole number from 1 to ${MAX_SHARES}`);
  }
  return Number(text);
}

/** Splits the units by weight; the paise left over go to the biggest remainders first. */
function splitByWeight(totalUnits, weights) {
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const parts = weights.map((weight, index) => {
    const raw = totalUnits * weight;
    return { index, units: Math.floor(raw / total), remainder: raw % total };
  });
  const leftover = totalUnits - parts.reduce((sum, part) => sum + part.units, 0);
  const sorted = [...parts].sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  for (let i = 0; i < leftover; i += 1) sorted[i].units += 1;
  return { units: parts.map((part) => part.units), leftover };
}

// Main function: splits a rupee amount as EQUAL, AMOUNT, PERCENT, or SHARES.
export function computeSplits({ amount, splitType, participants }) {
  const type = String(splitType || '').trim().toUpperCase();
  if (!VALID_SPLIT_TYPES.includes(type)) {
    throw new HttpError(400, 'Bad Request', SPLIT_TYPE_ERROR);
  }
  if (!Array.isArray(participants) || participants.length === 0) {
    throw new HttpError(400, 'Bad Request', 'participants cannot be empty');
  }

  // Stop duplicate users (case-insensitive so mixed-case IDs cannot bypass checks).
  const seen = new Set();
  for (const p of participants) {
    const id = typeof p?.userId === 'string' ? p.userId.trim() : '';
    if (!id) throw new HttpError(400, 'Bad Request', 'Each participant needs a userId');
    const normalized = id.toLowerCase();
    if (seen.has(normalized)) throw new HttpError(400, 'Bad Request', `Duplicate userId: ${id}`);
    seen.add(normalized);
  }

  const totalUnits = parseRupeesToUnits(amount, 'amount');
  let results = [];
  let leftover = 0;

  if (type === 'EQUAL') {
    const base = Math.floor(totalUnits / participants.length);
    leftover = totalUnits - base * participants.length;

    // Give extra 0.01 rupee to the first users until leftover is 0.
    results = participants.map((p, i) => ({
      userId: p.userId.trim(),
      units: base + (i < leftover ? 1 : 0),
    }));
  }

  if (type === 'AMOUNT') {
    let sum = 0;
    results = participants.map((p, i) => {
      const units = parseRupeesToUnits(p.amount, `participants[${i}].amount`, { allowZero: true });
      sum += units;
      return { userId: p.userId.trim(), units };
    });

    if (sum !== totalUnits) {
      throw new HttpError(
        400,
        'Bad Request',
        `Participant amounts must sum to ${formatRupees(totalUnits)} (got ${formatRupees(sum)})`
      );
    }
  }

  if (type === 'PERCENT') {
    let percentSum = 0;
    const parts = participants.map((p, i) => {
      const pct = parsePercent(p.percent, i);
      percentSum += pct;
      return pct;
    });

    if (percentSum !== 10000) {
      throw new HttpError(
        400,
        'Bad Request',
        `Percentages must add up to 100.00 (got ${formatRupees(percentSum)})`
      );
    }

    const split = splitByWeight(totalUnits, parts);
    leftover = split.leftover;
    results = participants.map((p, i) => ({ userId: p.userId.trim(), units: split.units[i] }));
  }

  if (type === 'SHARES') {
    const weights = participants.map((p, i) => parseShares(p.shares, i));
    const split = splitByWeight(totalUnits, weights);
    leftover = split.leftover;
    results = participants.map((p, i) => ({ userId: p.userId.trim(), units: split.units[i], shares: weights[i] }));
  }

  return {
    amount: toRupees(totalUnits),
    amountUnits: totalUnits,
    splitType: type,
    leftoverDistributed: toRupees(leftover),
    splits: results.map((r) => ({
      userId: r.userId,
      share: toRupees(r.units),
      shareUnits: r.units,
      ...(r.shares ? { shares: r.shares } : {}),
    })),
  };
}
