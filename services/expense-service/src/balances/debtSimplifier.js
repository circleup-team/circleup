import { toRupees } from '../expenses/splitEngine.js';

// Calculate each user's net balance in integer hundredths (+ = owed money, - = owes money).
export function computeNetBalances(expenses, splits, settlements = []) {
  const netByUser = new Map();
  const activeExpenseIds = new Set();

  const addUnits = (userId, delta) => {
    netByUser.set(userId, (netByUser.get(userId) || 0) + delta);
  };

  for (const exp of expenses) {
    if (exp.status === 'CANCELLED') continue;
    activeExpenseIds.add(exp.id);
    addUnits(exp.paid_by, Number(exp.amount_cents));
  }

  for (const split of splits) {
    if (!activeExpenseIds.has(split.expense_id)) continue;
    addUnits(split.user_id, -Number(split.share_cents));
  }

  for (const settlement of settlements) {
    const units = Number(settlement.amount_cents);
    addUnits(settlement.from_user_id, units);
    addUnits(settlement.to_user_id, -units);
  }

  return netByUser;
}

// Greedy matching between biggest debtor and biggest creditor to minimize transfers.
export function simplifyDebts(netByUser) {
  const creditors = [];
  const debtors = [];

  for (const [userId, units] of netByUser.entries()) {
    if (units > 0) creditors.push({ userId, units });
    else if (units < 0) debtors.push({ userId, units: -units });
  }

  creditors.sort((a, b) => b.units - a.units || a.userId.localeCompare(b.userId));
  debtors.sort((a, b) => b.units - a.units || a.userId.localeCompare(b.userId));

  const transfers = [];
  let i = 0;
  let j = 0;

  while (i < debtors.length && j < creditors.length) {
    const debtor = debtors[i];
    const creditor = creditors[j];
    const transferUnits = Math.min(debtor.units, creditor.units);

    if (transferUnits > 0) {
      transfers.push({
        fromUserId: debtor.userId,
        toUserId: creditor.userId,
        amount: toRupees(transferUnits),
      });
    }

    debtor.units -= transferUnits;
    creditor.units -= transferUnits;
    if (debtor.units === 0) i += 1;
    if (creditor.units === 0) j += 1;
  }

  return transfers;
}

export function formatNetBalances(netByUser) {
  return Array.from(netByUser.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([userId, units]) => ({
      userId,
      netAmount: toRupees(units),
    }));
}
