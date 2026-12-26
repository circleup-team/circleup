import { HttpError } from '../middleware/auth.js';
import { computeNetBalances, formatNetBalances, simplifyDebts } from './debtSimplifier.js';

export function createBalancesService({ pool, balanceCache = null }) {
  return {
    async getGroupBalances(groupId) {
      if (balanceCache) {
        const cached = await balanceCache.get(groupId);
        if (cached) return cached;
      }

      const expRes = await pool.query(
        `SELECT id, paid_by, amount_cents, currency, status
         FROM expenses
         WHERE group_id = $1 AND status <> 'CANCELLED'`,
        [groupId]
      );

      const currencies = [...new Set(
        expRes.rows.map((r) => String(r.currency || 'INR').trim().toUpperCase())
      )];
      if (currencies.length > 1) {
        throw new HttpError(
          409,
          'Conflict',
          `Mixed currencies found (${currencies.join(', ')}); balances cannot be combined safely`
        );
      }

      let splitRows = [];
      if (expRes.rows.length > 0) {
        const ids = expRes.rows.map((r) => r.id);
        const splitsRes = await pool.query(
          `SELECT expense_id, user_id, share_cents
           FROM expense_splits
           WHERE expense_id = ANY($1::uuid[])`,
          [ids]
        );
        splitRows = splitsRes.rows;
      }

      const settleRes = await pool.query(
        `SELECT from_user_id, to_user_id, amount_cents
         FROM settlements
         WHERE group_id = $1`,
        [groupId]
      );

      const netByUser = computeNetBalances(expRes.rows, splitRows, settleRes.rows);
      const result = {
        groupId,
        currency: currencies[0] || 'INR',
        balances: formatNetBalances(netByUser),
        simplifiedDebts: simplifyDebts(netByUser),
      };

      if (balanceCache) {
        await balanceCache.set(groupId, result);
      }

      return result;
    },
  };
}
