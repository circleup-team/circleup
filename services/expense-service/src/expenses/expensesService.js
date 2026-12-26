import { computeOutstandingShares } from '../balances/outstandingShares.js';
import { HttpError } from '../middleware/auth.js';
import { noExpenseCards } from './expenseChatCards.js';
import { noReminders } from './expenseReminders.js';
import { computeSplits, formatRupees, toRupees } from './splitEngine.js';

/** Who made the expense; the payer for those from before that was stored. */
const creatorOf = (row) => String(row.created_by ?? row.paid_by).toLowerCase();

// Format DB rows with rupee decimals instead of cents.
// Enriches with `outstanding` (what payments have not covered yet) and per-share `paidAmount` / `payments`.
function toExpenseJson(row, splitRows = [], { outstanding = null, settlementRows = [] } = {}) {
  const payerId = String(row.paid_by).toLowerCase();
  return {
    id: row.id,
    groupId: row.group_id,
    paidBy: row.paid_by,
    createdBy: row.created_by ?? row.paid_by,
    title: row.title,
    description: row.description ?? null,
    amount: toRupees(Number(row.amount_cents)),
    currency: String(row.currency).trim(),
    status: row.status,
    splitType: row.split_type ?? null,
    splits: splitRows.map((s) => {
      const shareUnits = Number(s.share_cents);
      const userId = String(s.user_id).toLowerCase();
      const isPayer = userId === payerId;
      const matching = isPayer
        ? []
        : settlementRows.filter(
            (st) =>
              st.expense_id === row.id
              && String(st.on_behalf_of_user_id || st.from_user_id).toLowerCase() === userId,
          );
      const paidUnits = isPayer
        ? shareUnits
        : matching.reduce((sum, st) => sum + Number(st.amount_cents), 0);
      const remainingUnits = Math.max(0, shareUnits - paidUnits);
      const payments = matching.map((st) => ({
        id: st.id,
        fromUserId: st.from_user_id,
        toUserId: st.to_user_id,
        onBehalfOfUserId: st.on_behalf_of_user_id ?? null,
        amount: toRupees(Number(st.amount_cents)),
        note: st.note ?? null,
        recordedBy: st.recorded_by ?? null,
        createdAt: st.created_at instanceof Date ? st.created_at.toISOString() : st.created_at ?? null,
      }));
      const lastPayment = payments[payments.length - 1];
      return {
        id: s.id,
        userId: s.user_id,
        share: toRupees(shareUnits),
        ...(s.share_count ? { shares: Number(s.share_count) } : {}),
        ...(outstanding ? { outstanding: toRupees(outstanding.get(`${row.id}:${s.user_id}`) ?? 0) } : {}),
        paidAmount: toRupees(paidUnits),
        remainingAmount: toRupees(remainingUnits),
        settled: isPayer || Boolean(s.settled) || paidUnits >= shareUnits,
        settledAt:
          s.settled_at instanceof Date
            ? s.settled_at.toISOString()
            : s.settled_at ?? (paidUnits >= shareUnits ? lastPayment?.createdAt ?? null : null),
        payments,
      };
    }),
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at,
    updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : row.updated_at,
    removedAt: row.removed_at instanceof Date ? row.removed_at.toISOString() : row.removed_at ?? null,
  };
}

/** A retry must be the same expense; its key cannot be reused for another one. */
function checkReplay(row, splitRows, payload, calc) {
  const shares = new Map(splitRows.map((s) => [String(s.user_id).toLowerCase(), Number(s.share_cents)]));
  const same = row.title === payload.title
    && (row.description ?? null) === payload.description
    && Number(row.amount_cents) === calc.amountUnits
    && String(row.currency).trim() === payload.currency
    && String(row.paid_by).toLowerCase() === payload.paidBy.toLowerCase()
    && row.split_type === calc.splitType
    && shares.size === calc.splits.length
    && calc.splits.every((s) => shares.get(s.userId.toLowerCase()) === s.shareUnits);
  if (!same) throw new HttpError(409, 'Conflict', 'This Idempotency-Key was already used for a different expense');
}

export function createExpensesService({ pool, rulesService, balanceCache = null, chatCards = noExpenseCards, reminders = noReminders }) {
  async function saveExpense(groupId, actor, payload, { expenseId = null, key = null } = {}) {
    const rules = await rulesService.getEffectiveRules(actor.orgId, actor.region);
    if (!rules.expensesEnabled) {
      throw new HttpError(403, 'Forbidden', 'Expenses are disabled (R-EXP-1)');
    }

    const calc = computeSplits({
      amount: payload.amount,
      splitType: payload.splitType,
      participants: payload.participants,
    });

    if (calc.amountUnits > rules.maxExpenseAmountCents) {
      throw new HttpError(
        400,
        'Bad Request',
        `Max allowed amount is ${formatRupees(rules.maxExpenseAmountCents)} ${payload.currency} (R-EXP-2)`
      );
    }
    if (calc.splits.length > rules.maxParticipantsPerExpense) {
      throw new HttpError(
        400,
        'Bad Request',
        `Max allowed participants is ${rules.maxParticipantsPerExpense} (R-EXP-3)`
      );
    }

    const actorId = actor.userId.toLowerCase();
    const normalizedPaidBy = payload.paidBy.toLowerCase();
    const normalizedCurrency = String(payload.currency || 'INR').trim().toUpperCase();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // Serialize currency checks and balance changes with edits, cancels, and settlements in the same group.
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1::uuid::text, 0))', [groupId]);

      const currencyRes = await client.query(
        `SELECT DISTINCT TRIM(UPPER(currency)) AS currency
         FROM expenses
         WHERE group_id = $1 AND status <> 'CANCELLED' AND ($2::uuid IS NULL OR id <> $2::uuid)`,
        [groupId, expenseId]
      );
      const otherCurrencies = currencyRes.rows
        .map((row) => String(row.currency || '').trim().toUpperCase())
        .filter(Boolean);
      if (otherCurrencies.length > 0 && otherCurrencies.some((code) => code !== normalizedCurrency)) {
        throw new HttpError(
          409,
          'Conflict',
          `This group uses ${otherCurrencies[0]}. All expenses in a group must use ${otherCurrencies[0]}.`
        );
      }

      let expense;
      let effectivePaidBy = normalizedPaidBy;
      if (expenseId) {
        const { rows } = await client.query(
          'SELECT * FROM expenses WHERE id = $1 AND group_id = $2 FOR UPDATE',
          [expenseId, groupId]
        );
        const current = rows[0];
        if (!current) throw new HttpError(404, 'Not Found', 'Expense not found');
        if (creatorOf(current) !== actorId) {
          throw new HttpError(403, 'Forbidden', 'Only the person who created this expense can edit it');
        }
        if (current.status !== 'OPEN') {
          throw new HttpError(409, 'Conflict', 'Only open expenses can be edited');
        }
        if (normalizedPaidBy !== String(current.paid_by).toLowerCase()) {
          throw new HttpError(400, 'Bad Request', 'The payer cannot be changed');
        }
        effectivePaidBy = String(current.paid_by).toLowerCase();
        await checkPaidShares(client, groupId, current, calc);
        const updated = await client.query(
          `UPDATE expenses SET title = $2, description = $3, amount_cents = $4,
             currency = $5, split_type = $6, updated_at = NOW(), removed_at = NULL WHERE id = $1 RETURNING *`,
          [expenseId, payload.title, payload.description, calc.amountUnits, normalizedCurrency, calc.splitType]
        );
        expense = updated.rows[0];
        await client.query('DELETE FROM expense_splits WHERE expense_id = $1', [expenseId]);
      } else {
        const expRes = await client.query(
          `INSERT INTO expenses (group_id, paid_by, title, description, amount_cents, currency, split_type, status,
                                 created_by, idempotency_key)
           VALUES ($1, $2, $3, $4, $5, $6, $7, 'OPEN', $8, $9)
           ON CONFLICT (group_id, created_by, idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING
           RETURNING *`,
          [
            groupId, effectivePaidBy, payload.title, payload.description, calc.amountUnits, normalizedCurrency,
            calc.splitType, actor.userId, key,
          ]
        );
        expense = expRes.rows[0];
        if (!expense) {
          const first = await client.query(
            'SELECT * FROM expenses WHERE group_id = $1 AND created_by = $2 AND idempotency_key = $3',
            [groupId, actor.userId, key]
          );
          const { rows } = await client.query(
            'SELECT * FROM expense_splits WHERE expense_id = $1 ORDER BY id ASC', [first.rows[0].id]
          );
          checkReplay(first.rows[0], rows, payload, calc);
          await client.query('COMMIT');
          return { expense: toExpenseJson(first.rows[0], rows), created: false };
        }
      }

      const splitRows = [];
      for (const item of calc.splits) {
        const participantId = item.userId.toLowerCase();
        const isPayer = participantId === effectivePaidBy;
        const sRes = await client.query(
          `INSERT INTO expense_splits (expense_id, user_id, share_cents, settled, settled_at, share_count)
           VALUES ($1, $2, $3, $4, $5, $6)
           RETURNING *`,
          [expense.id, participantId, item.shareUnits, isPayer, isPayer ? new Date() : null, item.shares ?? null]
        );
        splitRows.push(sRes.rows[0]);
      }

      await client.query('COMMIT');
      if (balanceCache) {
        await balanceCache.invalidate(groupId);
      }
      return {
        expense: {
          ...toExpenseJson(expense, splitRows),
          splitType: calc.splitType,
          leftoverDistributed: calc.leftoverDistributed,
        },
        created: true,
      };
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  /** What each person has to pay for this expense and what is still left of it, in paise. */
  async function openShares(client, groupId, expenseId) {
    const { rows: expenses } = await client.query('SELECT * FROM expenses WHERE group_id = $1', [groupId]);
    const { rows: splits } = await client.query(
      'SELECT * FROM expense_splits WHERE expense_id = ANY($1::uuid[])',
      [expenses.map(({ id }) => id)]
    );
    const { rows: payments } = await client.query('SELECT * FROM settlements WHERE group_id = $1', [groupId]);
    const outstanding = computeOutstandingShares(expenses, splits, payments);
    return splits
      .filter((split) => split.expense_id === expenseId)
      .map((split) => ({
        userId: String(split.user_id).toLowerCase(),
        units: Number(split.share_cents),
        left: outstanding.get(`${split.expense_id}:${split.user_id}`) ?? 0,
      }));
  }

  /** Whether nobody has to pay anything for this expense any more. */
  async function isPaid(client, groupId, expenseId) {
    return (await openShares(client, groupId, expenseId)).every(({ left }) => left === 0);
  }

  /** Once somebody has paid their share, an expense can grow but not shrink, and no share below what was paid. */
  async function checkPaidShares(client, groupId, current, calc) {
    const payer = String(current.paid_by).toLowerCase();
    const paid = (await openShares(client, groupId, current.id))
      .filter(({ userId, units, left }) => userId !== payer && units > left);
    if (paid.length === 0) return;
    if (calc.amountUnits < Number(current.amount_cents)) {
      throw new HttpError(
        409,
        'Conflict',
        `Somebody has already paid, so the amount cannot be less than ₹${formatRupees(Number(current.amount_cents))}`
      );
    }
    const shares = new Map(calc.splits.map((split) => [split.userId.toLowerCase(), split.shareUnits]));
    if (paid.some(({ userId, units, left }) => (shares.get(userId) ?? 0) < units - left)) {
      throw new HttpError(409, 'Conflict', 'A share cannot be less than what that person has already paid');
    }
  }

  async function listGroupExpenses(groupId) {
    const expRes = await pool.query(
      'SELECT * FROM expenses WHERE group_id = $1 ORDER BY created_at DESC',
      [groupId]
    );
    if (expRes.rows.length === 0) return { items: [], total: 0 };

    const ids = expRes.rows.map((r) => r.id);
    const splitsRes = await pool.query(
      'SELECT * FROM expense_splits WHERE expense_id = ANY($1::uuid[]) ORDER BY id ASC',
      [ids]
    );
    const settleRes = await pool.query(
      `SELECT id, expense_id, from_user_id, to_user_id, on_behalf_of_user_id, amount_cents, note, recorded_by, created_at
       FROM settlements
       WHERE expense_id = ANY($1::uuid[])
       ORDER BY created_at ASC, id ASC`,
      [ids]
    );
    const allSettlementsRes = await pool.query(
      `SELECT id, expense_id, from_user_id, to_user_id, on_behalf_of_user_id, amount_cents, created_at
       FROM settlements WHERE group_id = $1`,
      [groupId]
    );
    const outstanding = computeOutstandingShares(expRes.rows, splitsRes.rows, allSettlementsRes.rows);

    const items = expRes.rows.map((row) => {
      const mySplits = splitsRes.rows.filter((s) => s.expense_id === row.id);
      const mySettlements = settleRes.rows.filter((st) => st.expense_id === row.id);
      return toExpenseJson(row, mySplits, { outstanding, settlementRows: mySettlements });
    });
    return { items, total: items.length };
  }

  return {
    // Just calculate splits without saving to DB.
    previewSplit({ amount, currency, splitType, participants }) {
      const res = computeSplits({ amount, splitType, participants });
      return {
        amount: res.amount,
        currency,
        splitType: res.splitType,
        leftoverDistributed: res.leftoverDistributed,
        splits: res.splits.map(({ shareUnits: _units, ...split }) => split),
      };
    },

    /**
     * @param {string|null} [key] of the request: the same key again returns the first expense
     * @returns {Promise<{ expense: object, created: boolean }>}
     */
    async createExpense({ groupId, actor, payload, key = null }) {
      const saved = await saveExpense(groupId, actor, payload, { key });
      // Not awaited: a slow chat must not hold up the answer. Safe on a retry, which also posts a
      // card that was lost the first time: Chat keeps one card per expense.
      void chatCards.expenseCreated(saved.expense, actor);
      return saved;
    },

    async updateExpense({ expenseId, groupId, actor, payload }) {
      const { expense } = await saveExpense(groupId, actor, payload, { expenseId });
      void chatCards.expensesChanged(groupId);
      return expense;
    },

    // List all expenses in a group.
    listGroupExpenses,

    // Get one expense and its splits.
    async getExpense(expenseId) {
      const expRes = await pool.query('SELECT * FROM expenses WHERE id = $1', [expenseId]);
      if (expRes.rows.length === 0) {
        throw new HttpError(404, 'Not Found', 'Expense not found');
      }
      const splitsRes = await pool.query(
        'SELECT * FROM expense_splits WHERE expense_id = $1 ORDER BY id ASC',
        [expenseId]
      );
      const settleRes = await pool.query(
        `SELECT id, expense_id, from_user_id, to_user_id, on_behalf_of_user_id, amount_cents, note, recorded_by, created_at
         FROM settlements
         WHERE expense_id = $1
         ORDER BY created_at ASC, id ASC`,
        [expenseId]
      );
      return toExpenseJson(expRes.rows[0], splitsRes.rows, { settlementRows: settleRes.rows });
    },

    /**
     * Reminds everyone who has not paid their share yet; at most once an hour for an expense.
     *
     * @returns {Promise<{ remindedUserIds: string[] }>}
     */
    async remindUnpaid({ expense, actor }) {
      if (!reminders.enabled) throw new HttpError(403, 'Forbidden', 'Reminders are turned off');
      if (expense.paidBy.toLowerCase() !== actor.userId.toLowerCase()) {
        throw new HttpError(403, 'Forbidden', 'Only the person who paid can send reminders');
      }
      if (expense.status !== 'OPEN') {
        throw new HttpError(409, 'Conflict', 'This expense is cancelled');
      }
      const { items } = await listGroupExpenses(expense.groupId);
      const unpaid = (items.find((item) => item.id === expense.id)?.splits ?? [])
        .filter((split) => split.outstanding > 0);
      if (unpaid.length === 0) throw new HttpError(409, 'Conflict', 'Everyone has already paid');

      const before = await pool.query('SELECT reminded_at FROM expenses WHERE id = $1', [expense.id]);
      const claimed = await pool.query(
        `UPDATE expenses SET reminded_at = NOW()
         WHERE id = $1 AND (reminded_at IS NULL OR reminded_at <= NOW() - INTERVAL '1 hour')
         RETURNING id`,
        [expense.id]
      );
      if (claimed.rows.length === 0) {
        throw new HttpError(429, 'Too Many Requests', 'You already sent a reminder in the last hour');
      }
      const remindedUserIds = await reminders.send(expense, unpaid);
      if (remindedUserIds.length === 0) {
        await pool.query('UPDATE expenses SET reminded_at = $2 WHERE id = $1', [
          expense.id, before.rows[0]?.reminded_at ?? null,
        ]);
        throw new HttpError(503, 'Service Unavailable', 'The reminder could not be sent; try again shortly');
      }
      return { remindedUserIds };
    },

    /**
     * Cancels an expense. With `remove` it also leaves the list; one that is cancelled or fully paid
     * already only leaves the list, which changes no balance. Only for whoever created it; an admin
     * (`isAdmin`, of the group or the platform) may remove it too, but only once it is fully paid.
     */
    async cancelExpense(expenseId, actor, { remove = false, isAdmin = false } = {}) {
      const actorId = actor.userId.toLowerCase();
      const client = await pool.connect();
      let cancelledRow;
      let splitRows;
      let groupId;
      try {
        await client.query('BEGIN');
        const lookup = await client.query('SELECT group_id FROM expenses WHERE id = $1', [expenseId]);
        if (lookup.rows.length === 0) {
          throw new HttpError(404, 'Not Found', 'Expense not found');
        }
        groupId = lookup.rows[0].group_id;
        if (groupId) {
          // Match saveExpense and recordSettlement lock order to avoid deadlocks.
          await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1::uuid::text, 0))', [groupId]);
        }

        const currentRes = await client.query(
          'SELECT id, paid_by, created_by, group_id, status FROM expenses WHERE id = $1 FOR UPDATE',
          [expenseId]
        );
        const current = currentRes.rows[0];
        if (!current) {
          throw new HttpError(404, 'Not Found', 'Expense not found');
        }
        const paid = remove && (await isPaid(client, groupId, expenseId));
        if (creatorOf(current) !== actorId) {
          if (!isAdmin) {
            throw new HttpError(403, 'Forbidden', 'Only the person who created this expense can delete it');
          }
          if (!paid || current.status !== 'OPEN') {
            throw new HttpError(403, 'Forbidden', 'An admin can delete this expense only once it is fully paid');
          }
        }
        if (current.status === 'CANCELLED' && !remove) {
          throw new HttpError(409, 'Conflict', 'Expense is already cancelled');
        }

        const expRes = remove
          ? await client.query(
            `UPDATE expenses SET status = $2, updated_at = NOW(), removed_at = COALESCE(removed_at, NOW())
             WHERE id = $1
             RETURNING *`,
            [expenseId, paid ? current.status : 'CANCELLED']
          )
          : await client.query(
            `UPDATE expenses SET status = 'CANCELLED', updated_at = NOW()
             WHERE id = $1 AND status <> 'CANCELLED'
             RETURNING *`,
            [expenseId]
          );
        if (expRes.rows.length === 0) {
          throw new HttpError(409, 'Conflict', 'Expense is already cancelled');
        }
        cancelledRow = expRes.rows[0];
        const splitsRes = await client.query(
          'SELECT * FROM expense_splits WHERE expense_id = $1 ORDER BY id ASC',
          [expenseId]
        );
        splitRows = splitsRes.rows;
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }

      if (balanceCache && groupId) {
        await balanceCache.invalidate(groupId);
      }
      void chatCards.expensesChanged(groupId);
      return toExpenseJson(cancelledRow, splitRows);
    },
  };
}
