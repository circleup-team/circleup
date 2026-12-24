import grpc from '@grpc/grpc-js';
import { createBalancesService } from '../balances/balancesService.js';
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
    GetPairBalance: authenticated(async ({ groupId, fromUserId, toUserId }) => {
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
      const { id } = await recordSettlement(deps, { ...pair, units, key });
      return { settlement_id: id };
    }),
  };
}
