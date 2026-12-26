import grpc from '@grpc/grpc-js';
import { createBalancesService } from '../balances/balancesService.js';
import { computeOutstandingShares } from '../balances/outstandingShares.js';
import { recordSettlement } from '../balances/settlementsRoutes.js';
import { validateUuid } from '../expenses/expensesValidation.js';
import { parseRupeesToUnits } from '../expenses/splitEngine.js';
import { HttpError } from '../middleware/auth.js';

const codes = {
  400: grpc.status.INVALID_ARGUMENT,
  403: grpc.status.PERMISSION_DENIED,
  409: grpc.status.FAILED_PRECONDITION,
  503: grpc.status.UNAVAILABLE,
};

/** What the member still owes on one expense, if the payee paid for it. */
async function shareBalance(pool, { groupId, fromUserId, toUserId }, expenseId) {
  const { rows: expenses } = await pool.query('SELECT * FROM expenses WHERE group_id = $1', [groupId]);
  const expense = expenses.find((row) => String(row.id).toLowerCase() === expenseId);
  if (!expense || expense.status === 'CANCELLED' || String(expense.paid_by).toLowerCase() !== toUserId) {
    return { amount_cents: 0, currency: 'INR' };
  }
  const { rows: splits } = await pool.query(
    'SELECT * FROM expense_splits WHERE expense_id = ANY($1::uuid[])',
    [expenses.map((row) => row.id)],
  );
  const { rows: settlements } = await pool.query('SELECT * FROM settlements WHERE group_id = $1', [groupId]);
  const outstanding = computeOutstandingShares(expenses, splits, settlements);
  return {
    amount_cents: outstanding.get(`${expense.id}:${fromUserId}`) ?? 0,
    currency: String(expense.currency ?? 'INR').trim(),
  };
}

export function paymentHandlers(deps) {
  function authenticated(handler) {
    return async (call, callback) => {
      if (call.getAuthContext()?.sslPeerCertificate?.subject?.CN !== 'payment-service') {
        return callback({ code: grpc.status.PERMISSION_DENIED, message: 'Payment service certificate required' });
      }
      try {
        const req = call.request;
        const groupId = validateUuid(req.group_id, 'group_id').toLowerCase();
        const fromUserId = validateUuid(req.payer_id, 'payer_id').toLowerCase();
        const toUserId = validateUuid(req.payee_id, 'payee_id').toLowerCase();
        if (fromUserId === toUserId) throw new HttpError(400, 'Invalid pair', 'Choose distinct members');
        await deps.groupAccess.requireMember(groupId, { userId: fromUserId });
        await deps.groupAccess.requireMember(groupId, { userId: toUserId });
        callback(null, await handler({ groupId, fromUserId, toUserId }, req));
      } catch (err) {
        const code = err instanceof HttpError && codes[err.status];
        callback({ code: code || grpc.status.INTERNAL, message: code ? err.message : 'Expense operation failed' });
      }
    };
  }

  return {
    GetPairBalance: authenticated(async ({ groupId, fromUserId, toUserId }, req) => {
      if (req.expense_id) {
        const expenseId = validateUuid(req.expense_id, 'expense_id').toLowerCase();
        return shareBalance(deps.pool, { groupId, fromUserId, toUserId }, expenseId);
      }
      // Bypass the read cache when quoting an order.
      const { simplifiedDebts } = await createBalancesService({ pool: deps.pool }).getGroupBalances(groupId);
      const debt = simplifiedDebts.find(d => d.fromUserId === fromUserId && d.toUserId === toUserId);
      return { amount_cents: debt ? parseRupeesToUnits(debt.amount) : 0, currency: 'INR' };
    }),
    RecordSettlement: authenticated(async (pair, req) => {
      const key = validateUuid(req.payment_id, 'payment_id').toLowerCase();
      const units = req.amount_cents;
      if (!Number.isSafeInteger(units) || units <= 0) {
        throw new HttpError(400, 'Invalid amount', 'Expected positive integer paise');
      }
      if (req.expense_id) {
        const expenseId = validateUuid(req.expense_id, 'expense_id').toLowerCase();
        try {
          const { id } = await recordSettlement(deps, { ...pair, units, key, expenseId, note: 'Paid online' });
          return { settlement_id: id };
        } catch (err) {
          // The money is already here. If the share was marked as paid or the expense was cancelled
          // meanwhile, it still counts towards the balance between the two.
          if (!(err instanceof HttpError) || ![404, 409].includes(err.status)) throw err;
        }
      }
      const { id } = await recordSettlement(deps, { ...pair, units, key });
      return { settlement_id: id };
    }),
  };
}
