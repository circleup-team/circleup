const lower = (id) => String(id).toLowerCase();
const timeOf = (row) => (row.created_at ? new Date(row.created_at).getTime() : Infinity);

/**
 * What each member still owes on each expense, in paise: `expenseId:userId` -> units.
 *
 * Only payments make a share smaller. Being owed money elsewhere in the group does not, or people
 * would show as having paid before they did. So expenses and payments are replayed in order:
 * - a payment for one expense counts on that share only;
 * - any other payment covers the shares open at that time: those the receiver paid for first, then the
 *   oldest. Settle up asks for the balance, so a payment that brings someone from owing to even closes
 *   all their shares, and also the receiver's when that makes them even too;
 * - what was paid beyond that counts towards the next shares.
 */
export function computeOutstandingShares(expenses, splits, settlements = []) {
  const active = expenses.filter((expense) => expense.status !== 'CANCELLED');
  const activeIds = new Set(active.map(({ id }) => id));
  const splitsOf = Map.groupBy(splits, (split) => split.expense_id);

  const net = new Map();
  const credit = new Map();
  /** Oldest first, as they are added in order. */
  const shares = [];
  const add = (map, userId, units) => map.set(userId, (map.get(userId) ?? 0) + units);
  const sharesOf = (userId) => shares.filter((share) => share.userId === userId);
  const close = (userId) => sharesOf(userId).forEach((share) => { share.units = 0; });

  function addExpense(expense) {
    const payer = lower(expense.paid_by);
    add(net, payer, Number(expense.amount_cents));
    for (const split of splitsOf.get(expense.id) ?? []) {
      const userId = lower(split.user_id);
      const units = Number(split.share_cents);
      add(net, userId, -units);
      if (userId === payer) continue;
      const covered = Math.min(units, credit.get(userId) ?? 0);
      add(credit, userId, -covered);
      shares.push({ key: `${expense.id}:${split.user_id}`, expenseId: expense.id, payer, userId, units: units - covered });
    }
  }

  function addPayment(payment) {
    const from = lower(payment.from_user_id);
    const to = lower(payment.to_user_id);
    const units = Number(payment.amount_cents);
    const before = net.get(from) ?? 0;
    add(net, from, units);
    add(net, to, -units);

    if (activeIds.has(payment.expense_id)) {
      const userId = lower(payment.on_behalf_of_user_id ?? from);
      const share = shares.find((item) => item.expenseId === payment.expense_id && item.userId === userId);
      if (share) share.units = Math.max(0, share.units - units);
      return;
    }

    const after = net.get(from);
    let left = units;
    if (before < 0 && after >= 0) {
      close(from);
      left = after;
    } else {
      const open = sharesOf(from);
      for (const share of [...open.filter(({ payer }) => payer === to), ...open.filter(({ payer }) => payer !== to)]) {
        const paid = Math.min(share.units, left);
        share.units -= paid;
        left -= paid;
      }
    }
    add(credit, from, Math.min(left, Math.max(0, after)));
    // Money going back uses up what the receiver had paid too much.
    credit.set(to, Math.max(0, (credit.get(to) ?? 0) - units));
    if (net.get(to) === 0) close(to);
  }

  [
    ...active.map((row) => ({ at: timeOf(row), order: 0, id: row.id, run: () => addExpense(row) })),
    ...settlements.map((row) => ({ at: timeOf(row), order: 1, id: row.id, run: () => addPayment(row) })),
  ]
    .sort((a, b) => (a.at === b.at ? 0 : a.at < b.at ? -1 : 1) || a.order - b.order || String(a.id).localeCompare(String(b.id)))
    .forEach((event) => event.run());

  return new Map(shares.map(({ key, units }) => [key, units]));
}
