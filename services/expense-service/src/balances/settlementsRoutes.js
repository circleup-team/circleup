import { Router } from 'express';
import { noExpenseCards } from '../expenses/expenseChatCards.js';
import { validateUuid } from '../expenses/expensesValidation.js';
import { formatRupees, parseRupeesToUnits, toRupees } from '../expenses/splitEngine.js';
import { HttpError, requireUser } from '../middleware/auth.js';
import { createBalancesService } from './balancesService.js';

export function settlementCacheKey(groupId, fromUserId, key) {
  return `circleup:expense:settlements:${groupId}:${fromUserId}:${key}`.toLowerCase();
}

function normalizeOptionalId(value) {
  return value ? String(value).trim().toLowerCase() : null;
}

function formatSettlementRow(row) {
  return {
    id: row.id,
    groupId: row.group_id,
    fromUserId: row.from_user_id,
    toUserId: row.to_user_id,
    onBehalfOfUserId: row.on_behalf_of_user_id ?? null,
    expenseId: row.expense_id ?? null,
    amount: toRupees(Number(row.amount_cents)),
    currency: String(row.currency || 'INR').trim(),
    note: row.note ?? null,
    recordedBy: row.recorded_by ?? null,
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at ?? null,
  };
}

function toReceipt(row) {
  return {
    id: row.id,
    fromUserId: String(row.from_user_id).toLowerCase(),
    toUserId: String(row.to_user_id).toLowerCase(),
    onBehalfOfUserId: normalizeOptionalId(row.on_behalf_of_user_id),
    expenseId: normalizeOptionalId(row.expense_id),
    amount: toRupees(Number(row.amount_cents)),
    note: row.note ?? null,
    recordedBy: normalizeOptionalId(row.recorded_by),
  };
}

function checkPayment(row, { toUserId, units, onBehalfOfUserId = null, expenseId = null }) {
  if (
    String(row.to_user_id).toLowerCase() !== toUserId
    || Number(row.amount_cents) !== units
    || normalizeOptionalId(row.on_behalf_of_user_id) !== normalizeOptionalId(onBehalfOfUserId)
    || normalizeOptionalId(row.expense_id) !== normalizeOptionalId(expenseId)
  ) {
    throw new HttpError(409, 'Conflict', 'This settlement key was already used for a different payment');
  }
}

async function assertThirdPartyMembers(groupAccess, groupId, actorId, users) {
  if (!groupAccess?.enforcing) return;
  const checked = new Set([actorId.toLowerCase()]);
  for (const { id, label } of users) {
    if (!id || checked.has(id)) continue;
    try {
      await groupAccess.requireMember(groupId, { userId: id });
    } catch (err) {
      if (err instanceof HttpError && err.status === 403) {
        throw new HttpError(400, 'Bad Request', `The selected ${label} is not a member of this group`);
      }
      throw err;
    }
    checked.add(id);
  }
}

export function createSettlementsRouter({ pool, balanceCache, groupAccess, redisClient = null, chatCards = noExpenseCards }) {
  const router = Router();

  // The latest payments, newest first; the payment cards in chat and Expenses tab show them.
  router.get('/api/v1/groups/:groupId/settlements', requireUser, async (req, res) => {
    const groupId = validateUuid(req.params.groupId, 'groupId');
    await groupAccess.requireMember(groupId, req.currentUser);
    const { rows } = await pool.query(
      `SELECT id, group_id, from_user_id, to_user_id, on_behalf_of_user_id, expense_id,
              amount_cents, currency, note, recorded_by, created_at
       FROM settlements
       WHERE group_id = $1
       ORDER BY created_at DESC, id DESC
       LIMIT 500`,
      [groupId],
    );
    res.json({ items: rows.map(formatSettlementRow) });
  });

  router.post('/api/v1/groups/:groupId/settlements', requireUser, async (req, res) => {
    const groupId = validateUuid(req.params.groupId, 'groupId');
    const actorId = req.currentUser.userId.toLowerCase();
    const fromUserId = req.body?.fromUserId ? validateUuid(req.body.fromUserId, 'fromUserId') : actorId;
    const toUserId = validateUuid(req.body?.toUserId, 'toUserId');
    const onBehalfOfUserId = req.body?.onBehalfOfUserId
      ? validateUuid(req.body.onBehalfOfUserId, 'onBehalfOfUserId')
      : null;
    const expenseId = req.body?.expenseId ? validateUuid(req.body.expenseId, 'expenseId') : null;
    const key = validateUuid(req.get('Idempotency-Key'), 'Idempotency-Key');
    const units = parseRupeesToUnits(req.body?.amount);
    const note = typeof req.body?.note === 'string' ? req.body.note.trim() || null : null;

    if (fromUserId === toUserId || !Number.isSafeInteger(units)) {
      throw new HttpError(400, 'Bad Request', 'Choose another member and a valid amount');
    }
    if (onBehalfOfUserId && (onBehalfOfUserId === fromUserId || onBehalfOfUserId === toUserId)) {
      throw new HttpError(400, 'Bad Request', 'Choose a third member whose share is being covered');
    }
    if (note && note.length > 300) {
      throw new HttpError(400, 'Bad Request', 'note max length is 300 characters');
    }

    const groupRole = await groupAccess.requireMember(groupId, req.currentUser);
    await assertThirdPartyMembers(groupAccess, groupId, actorId, [
      { id: fromUserId, label: 'payer' },
      { id: toUserId, label: 'recipient' },
      { id: onBehalfOfUserId, label: 'covered member' },
    ]);

    const { receipt, status } = await recordSettlement(
      { pool, balanceCache, redisClient, chatCards },
      {
        groupId,
        fromUserId,
        toUserId,
        onBehalfOfUserId,
        expenseId,
        units,
        key,
        note,
        recordedBy: actorId,
        actor: req.currentUser,
        groupRole,
        payer: { ...req.currentUser, userId: fromUserId },
      },
    );
    res.status(status).json(receipt);
  });

  return router;
}

/** @param payer who paid, with `orgId` and `region` for the chat rules when they are known */
export async function recordSettlement(
  { pool, balanceCache, redisClient, chatCards = noExpenseCards },
  {
    groupId,
    fromUserId,
    toUserId,
    onBehalfOfUserId = null,
    expenseId = null,
    units,
    key,
    note = null,
    recordedBy = null,
    actor = null,
    groupRole = null,
    payer = { userId: fromUserId },
  },
) {
  const normalizedFrom = fromUserId.toLowerCase();
  const normalizedTo = toUserId.toLowerCase();
  const normalizedBehalf = normalizeOptionalId(onBehalfOfUserId);
  const normalizedExpense = normalizeOptionalId(expenseId);
  const normalizedRecordedBy = normalizeOptionalId(recordedBy);
  const actorId = actor?.userId ? actor.userId.toLowerCase() : null;
  const isAdmin = Boolean(actor && (actor.role === 'ADMIN' || groupRole === 'OWNER' || groupRole === 'ADMIN'));

  const cacheKey = settlementCacheKey(groupId, normalizedFrom, key);
  if (redisClient?.isReady) {
    let cached;
    try {
      cached = JSON.parse(await redisClient.get(cacheKey));
    } catch (error) {
      console.warn('Settlement cache read failed, using PostgreSQL:', error.message);
    }
    if (cached?.id && cached.to_user_id && Number.isSafeInteger(cached.amount_cents)) {
      checkPayment(cached, {
        toUserId: normalizedTo,
        units,
        onBehalfOfUserId: normalizedBehalf,
        expenseId: normalizedExpense,
      });
      return { id: cached.id, receipt: toReceipt(cached), status: 200 };
    }
  }

  // The database lock and unique index also protect concurrent misses and expired keys.
  const client = await pool.connect();
  let row;
  let status;
  try {
    await client.query('BEGIN');
    // Recalculate debts/shares after any concurrent settlement in this group commits.
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1::uuid::text, 0))', [groupId]);

    const existing = await client.query(
      `SELECT id, from_user_id, to_user_id, on_behalf_of_user_id, expense_id, amount_cents, note, recorded_by
       FROM settlements
       WHERE group_id = $1 AND from_user_id = $2 AND idempotency_key = $3`,
      [groupId, normalizedFrom, key],
    );
    if (existing.rows.length) {
      row = existing.rows[0];
      checkPayment(row, {
        toUserId: normalizedTo,
        units,
        onBehalfOfUserId: normalizedBehalf,
        expenseId: normalizedExpense,
      });
      status = 200;
    } else {
      if (normalizedExpense) {
        const expRes = await client.query(
          'SELECT id, paid_by, status FROM expenses WHERE id = $1 AND group_id = $2 FOR UPDATE',
          [normalizedExpense, groupId],
        );
        const expense = expRes.rows[0];
        if (!expense) {
          throw new HttpError(404, 'Not Found', 'Expense not found in this group');
        }
        if (expense.status !== 'OPEN') {
          throw new HttpError(409, 'Conflict', 'Cannot record a share payment on a cancelled expense');
        }
        const expensePayer = String(expense.paid_by).toLowerCase();
        if (normalizedTo !== expensePayer) {
          throw new HttpError(400, 'Bad Request', 'Expense share payments must be paid to the expense payer');
        }
        const isExpensePayer = Boolean(actorId && actorId === expensePayer);
        if (actorId && actorId !== normalizedFrom && !isExpensePayer && !isAdmin) {
          throw new HttpError(
            403,
            'Forbidden',
            'Only the payer, the person paying, or an admin can mark this share as paid',
          );
        }

        const shareOwnerId = normalizedBehalf || normalizedFrom;
        if (shareOwnerId === expensePayer) {
          throw new HttpError(400, 'Bad Request', 'The expense payer has already paid their own share');
        }
        const splitRes = await client.query(
          'SELECT share_cents FROM expense_splits WHERE expense_id = $1 AND user_id = $2',
          [normalizedExpense, shareOwnerId],
        );
        if (splitRes.rows.length === 0) {
          throw new HttpError(400, 'Bad Request', 'That person does not have a share in this expense');
        }
        const paidRes = await client.query(
          `SELECT COALESCE(SUM(amount_cents), 0) AS paid_cents
           FROM settlements
           WHERE expense_id = $1
             AND COALESCE(on_behalf_of_user_id, from_user_id) = $2`,
          [normalizedExpense, shareOwnerId],
        );
        const remainingUnits = Number(splitRes.rows[0].share_cents) - Number(paidRes.rows[0]?.paid_cents || 0);
        if (units > remainingUnits) {
          throw new HttpError(
            409,
            'Conflict',
            remainingUnits <= 0
              ? 'This share is already fully paid'
              : `Only ${formatRupees(remainingUnits)} remains on this share`,
          );
        }
      } else {
        if (actorId && actorId !== normalizedFrom && actorId !== normalizedTo && !isAdmin) {
          throw new HttpError(
            403,
            'Forbidden',
            'Only the sender, recipient, or an admin can record this payment',
          );
        }
        const debtOwnerId = normalizedBehalf || normalizedFrom;
        const { simplifiedDebts } = await createBalancesService({ pool: client }).getGroupBalances(groupId);
        const debt = simplifiedDebts.find((item) => item.fromUserId === debtOwnerId && item.toUserId === normalizedTo);
        if (!debt || units > parseRupeesToUnits(debt.amount)) {
          throw new HttpError(409, 'Conflict', 'This balance changed. Refresh before recording the payment');
        }
      }

      const result = await client.query(
        `INSERT INTO settlements
           (group_id, from_user_id, to_user_id, amount_cents, idempotency_key, on_behalf_of_user_id, expense_id, note, recorded_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING id, from_user_id, to_user_id, on_behalf_of_user_id, expense_id, amount_cents, note, recorded_by`,
        [
          groupId,
          normalizedFrom,
          normalizedTo,
          units,
          key,
          normalizedBehalf,
          normalizedExpense,
          note,
          normalizedRecordedBy,
        ],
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
      const payment = {
        id: row.id,
        from_user_id: String(row.from_user_id).toLowerCase(),
        to_user_id: String(row.to_user_id).toLowerCase(),
        on_behalf_of_user_id: normalizeOptionalId(row.on_behalf_of_user_id),
        expense_id: normalizeOptionalId(row.expense_id),
        amount_cents: Number(row.amount_cents),
        note: row.note ?? null,
        recorded_by: normalizeOptionalId(row.recorded_by),
      };
      await redisClient.set(cacheKey, JSON.stringify(payment), { EX: 86400 });
    } catch (error) {
      // The payment is committed. A retry can recover its receipt from PostgreSQL.
      console.warn('Settlement cache write failed:', error.message);
    }
  }
  return { id: row.id, receipt: toReceipt(row), status };
}
