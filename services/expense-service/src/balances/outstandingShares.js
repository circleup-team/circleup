import { computeNetBalances } from './debtSimplifier.js';

/**
 * What each member still owes on each expense, in paise: `expenseId:userId` -> units.
 *
 * Settlements pay a group balance, not one expense, and may even go to somebody other than its payer.
 * So whatever a member has already covered (payments, and what others owe them) counts towards their
 * oldest shares first, and what they still owe the group is left on the newest ones.
 */
export function computeOutstandingShares(expenses, splits, settlements = []) {
  const net = computeNetBalances(expenses, splits, settlements);
  const active = new Map(expenses.filter((e) => e.status !== 'CANCELLED').map((e) => [e.id, e]));
  const newestFirst = splits
    .filter((s) => active.has(s.expense_id) && active.get(s.expense_id).paid_by !== s.user_id)
    .sort((a, b) =>
      new Date(active.get(b.expense_id).created_at) - new Date(active.get(a.expense_id).created_at)
        || b.expense_id.localeCompare(a.expense_id));

  const owed = new Map([...net].map(([userId, units]) => [userId, Math.max(0, -units)]));
  const outstanding = new Map();
  for (const { expense_id: expenseId, user_id: userId, share_cents: share } of newestFirst) {
    const units = Math.min(Number(share), owed.get(userId) ?? 0);
    owed.set(userId, (owed.get(userId) ?? 0) - units);
    outstanding.set(`${expenseId}:${userId}`, units);
  }
  return outstanding;
}
