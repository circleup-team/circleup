import { Router } from 'express';
import { validateUuid } from '../expenses/expensesValidation.js';
import { parseRupeesToUnits, toRupees } from '../expenses/splitEngine.js';
import { noExpenseCards } from '../expenses/expenseChatCards.js';
import { HttpError, requireUser } from '../middleware/auth.js';
import { createBalancesService } from './balancesService.js';

export function settlementCacheKey(groupId, fromUserId, key) {
  return `circleup:expense:settlements:${groupId}:${fromUserId}:${key}`.toLowerCase();
}

function checkPayment(row, toUserId, units) {
  if (row.to_user_id !== toUserId || Number(row.amount_cents) !== units) {
    throw new HttpError(409, 'Conflict', 'This settlement key was already used for a different payment');
  }
}

export function createSettlementsRouter({ pool, balanceCache, groupAccess, redisClient = null, chatCards = noExpenseCards }) {
  const router = Router();

  router.post('/api/v1/groups/:groupId/settlements', requireUser, async (req, res) => {
    const groupId = validateUuid(req.params.groupId, 'groupId').toLowerCase();
    const fromUserId = req.currentUser.userId.toLowerCase();
    const toUserId = validateUuid(req.body?.toUserId, 'toUserId').toLowerCase();
    const key = validateUuid(req.get('Idempotency-Key'), 'Idempotency-Key');
    const units = parseRupeesToUnits(req.body?.amount);
    if (fromUserId === toUserId || !Number.isSafeInteger(units)) {
      throw new HttpError(400, 'Bad Request', 'Choose another member and a valid amount');
    }

    await groupAccess.requireMember(groupId, req.currentUser);
    const { id, status } = await recordSettlement(
      { pool, balanceCache, redisClient, chatCards },
      { groupId, fromUserId, toUserId, units, key, payer: { ...req.currentUser, userId: fromUserId } }
    );
    res.status(status).json({ id, fromUserId, toUserId, amount: toRupees(units) });
  });

  // The latest payments, newest first; the payment cards in the chat show them.
  router.get('/api/v1/groups/:groupId/settlements', requireUser, async (req, res) => {
    const groupId = validateUuid(req.params.groupId, 'groupId').toLowerCase();
    await groupAccess.requireMember(groupId, req.currentUser);
    const { rows } = await pool.query(
      `SELECT id, from_user_id, to_user_id, amount_cents, currency, created_at FROM settlements
        WHERE group_id = $1 ORDER BY created_at DESC, id DESC LIMIT 500`,
      [groupId],
    );
    res.json({
      items: rows.map((row) => ({
        id: row.id,
        fromUserId: row.from_user_id,
        toUserId: row.to_user_id,
        amount: toRupees(Number(row.amount_cents)),
        currency: String(row.currency).trim(),
        createdAt: row.created_at,
      })),
    });
  });

  return router;
}

/** @param payer who paid, with `orgId` and `region` for the chat rules when they are known */
export async function recordSettlement(
  { pool, balanceCache, redisClient, chatCards = noExpenseCards },
  { groupId, fromUserId, toUserId, units, key, payer = { userId: fromUserId } }
) {
  const cacheKey = settlementCacheKey(groupId, fromUserId, key);
  if (redisClient?.isReady) {
    let cached;
    try {
      cached = JSON.parse(await redisClient.get(cacheKey));
    } catch (error) {
      console.warn('Settlement cache read failed, using PostgreSQL:', error.message);
    }
    if (cached?.id && cached.to_user_id && Number.isSafeInteger(cached.amount_cents)) {
      checkPayment(cached, toUserId, units);
      return { id: cached.id, status: 200 };
    }
  }

  // The database lock and unique index also protect concurrent misses and expired keys.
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
      checkPayment(row, toUserId, units);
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
  if (status === 201) {
    void chatCards.expensesChanged(groupId);
    void chatCards.paymentRecorded({ id: row.id, groupId, amount: toRupees(units) }, payer);
  }
  if (redisClient?.isReady) {
    try {
      const payment = { id: row.id, to_user_id: toUserId, amount_cents: units };
      await redisClient.set(cacheKey, JSON.stringify(payment), { EX: 86400 });
    } catch (error) {
      // The payment is committed. A retry can recover its receipt from PostgreSQL.
      console.warn('Settlement cache write failed:', error.message);
    }
  }
  return { id: row.id, status };
}
