import { Router } from 'express';
import { validateUuid } from '../expenses/expensesValidation.js';
import { parseRupeesToUnits, toRupees } from '../expenses/splitEngine.js';
import { HttpError, requireUser } from '../middleware/auth.js';
import { createBalancesService } from './balancesService.js';

export function createSettlementsRouter({ pool, balanceCache, groupAccess }) {
  const router = Router();

  router.post('/api/v1/groups/:groupId/settlements', requireUser, async (req, res) => {
    const groupId = validateUuid(req.params.groupId, 'groupId');
    const fromUserId = req.currentUser.userId.toLowerCase();
    const toUserId = validateUuid(req.body?.toUserId, 'toUserId').toLowerCase();
    const key = validateUuid(req.get('Idempotency-Key'), 'Idempotency-Key');
    const units = parseRupeesToUnits(req.body?.amount);
    if (fromUserId === toUserId || !Number.isSafeInteger(units)) {
      throw new HttpError(400, 'Bad Request', 'Choose another member and a valid amount');
    }

    await groupAccess.requireMember(groupId, req.currentUser);
    const client = await pool.connect();
    let row;
    let status;
    try {
      await client.query('BEGIN');
      // Recalculate debts after any concurrent settlement in this group commits.
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1::uuid::text, 0))', [groupId]);

      const existing = await client.query(
        'SELECT id, to_user_id, amount_cents FROM settlements WHERE group_id = $1 AND from_user_id = $2 AND idempotency_key = $3',
        [groupId, fromUserId, key],
      );
      if (existing.rows.length) {
        row = existing.rows[0];
        if (row.to_user_id !== toUserId || Number(row.amount_cents) !== units) {
          throw new HttpError(409, 'Conflict', 'This settlement key was already used for a different payment');
        }
        status = 200;
      } else {
        const { simplifiedDebts } = await createBalancesService({ pool: client }).getGroupBalances(groupId);
        const debt = simplifiedDebts.find((item) => item.fromUserId === fromUserId && item.toUserId === toUserId);
        if (!debt || units > parseRupeesToUnits(debt.amount)) {
          throw new HttpError(409, 'Conflict', 'This balance changed. Refresh before recording the payment');
        }
        const result = await client.query(
          `INSERT INTO settlements (group_id, from_user_id, to_user_id, amount_cents, idempotency_key)
           VALUES ($1, $2, $3, $4, $5) RETURNING id`,
          [groupId, fromUserId, toUserId, units, key],
        );
        row = result.rows[0];
        status = 201;
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
    await balanceCache.invalidate(groupId);
    res.status(status).json({ id: row.id, fromUserId, toUserId, amount: toRupees(units) });
  });

  return router;
}
