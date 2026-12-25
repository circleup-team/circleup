import { HttpError } from '../middleware/auth.js';
import { noExpenseCards } from './expenseChatCards.js';
import { computeSplits, formatRupees, toRupees } from './splitEngine.js';

// Format DB rows with rupee decimals instead of cents.
function toExpenseJson(row, splitRows = []) {
  return {
    id: row.id,
    groupId: row.group_id,
    paidBy: row.paid_by,
    title: row.title,
    description: row.description ?? null,
    amount: toRupees(Number(row.amount_cents)),
    currency: String(row.currency).trim(),
    status: row.status,
    splitType: row.split_type ?? null,
    splits: splitRows.map((s) => ({
      id: s.id,
      userId: s.user_id,
      share: toRupees(Number(s.share_cents)),
      settled: s.settled,
      settledAt: s.settled_at instanceof Date ? s.settled_at.toISOString() : s.settled_at ?? null,
    })),
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at,
    updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : row.updated_at,
  };
}

export function createExpensesService({ pool, rulesService, balanceCache = null, chatCards = noExpenseCards }) {
  async function saveExpense(groupId, actor, payload, expenseId = null) {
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

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      let expense;
      if (expenseId) {
        // Serialize balance changes with settlement recording in the same group.
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1::uuid::text, 0))', [groupId]);
        const { rows } = await client.query(
          'SELECT * FROM expenses WHERE id = $1 AND group_id = $2 FOR UPDATE',
          [expenseId, groupId]
        );
        const current = rows[0];
        if (!current) throw new HttpError(404, 'Not Found', 'Expense not found');
        if (actor.role !== 'ADMIN' && current.paid_by !== actor.userId.toLowerCase()) {
          throw new HttpError(403, 'Forbidden', 'Only the payer or an admin can edit this expense');
        }
        if (current.status !== 'OPEN') {
          throw new HttpError(409, 'Conflict', 'Only open expenses can be edited');
        }
        if (payload.paidBy.toLowerCase() !== current.paid_by) {
          throw new HttpError(400, 'Bad Request', 'The payer cannot be changed');
        }
        payload.paidBy = current.paid_by;
        const updated = await client.query(
          `UPDATE expenses SET title = $2, description = $3, amount_cents = $4,
             currency = $5, split_type = $6, updated_at = NOW() WHERE id = $1 RETURNING *`,
          [expenseId, payload.title, payload.description, calc.amountUnits, payload.currency, calc.splitType]
        );
        expense = updated.rows[0];
        await client.query('DELETE FROM expense_splits WHERE expense_id = $1', [expenseId]);
      } else {
        const expRes = await client.query(
          `INSERT INTO expenses (group_id, paid_by, title, description, amount_cents, currency, split_type, status)
           VALUES ($1, $2, $3, $4, $5, $6, $7, 'OPEN')
           RETURNING *`,
          [
            groupId, payload.paidBy, payload.title, payload.description, calc.amountUnits, payload.currency,
            calc.splitType,
          ]
        );
        expense = expRes.rows[0];
      }

      const splitRows = [];
      for (const item of calc.splits) {
        const isPayer = item.userId === payload.paidBy;
        const sRes = await client.query(
          `INSERT INTO expense_splits (expense_id, user_id, share_cents, settled, settled_at)
           VALUES ($1, $2, $3, $4, $5)
           RETURNING *`,
          [expense.id, item.userId, item.shareUnits, isPayer, isPayer ? new Date() : null]
        );
        splitRows.push(sRes.rows[0]);
      }

      await client.query('COMMIT');
      if (balanceCache) {
        await balanceCache.invalidate(groupId);
      }
      return {
        ...toExpenseJson(expense, splitRows),
        splitType: calc.splitType,
        leftoverDistributed: calc.leftoverDistributed,
      };
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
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
        splits: res.splits.map((s) => ({ userId: s.userId, share: s.share })),
      };
    },

    async createExpense({ groupId, actor, payload }) {
      const expense = await saveExpense(groupId, actor, payload);
      // Not awaited: a slow chat must not hold up the answer.
      void chatCards.expenseCreated(expense, actor);
      return expense;
    },

    updateExpense({ expenseId, groupId, actor, payload }) {
      return saveExpense(groupId, actor, payload, expenseId);
    },

    // List all expenses in a group.
    async listGroupExpenses(groupId) {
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

      const items = expRes.rows.map((row) => {
        const mySplits = splitsRes.rows.filter((s) => s.expense_id === row.id);
        return toExpenseJson(row, mySplits);
      });
      return { items, total: items.length };
    },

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
      return toExpenseJson(expRes.rows[0], splitsRes.rows);
    },

    // Cancel an expense (only the payer or an ADMIN).
    async cancelExpense(expenseId, actor) {
      const check = await pool.query('SELECT id, paid_by, group_id FROM expenses WHERE id = $1', [expenseId]);
      if (check.rows.length === 0) {
        throw new HttpError(404, 'Not Found', 'Expense not found');
      }
      if (actor.role !== 'ADMIN' && check.rows[0].paid_by !== actor.userId) {
        throw new HttpError(403, 'Forbidden', 'Only the payer or an admin can cancel this expense');
      }

      const expRes = await pool.query(
        `UPDATE expenses SET status = 'CANCELLED', updated_at = NOW() WHERE id = $1 RETURNING *`,
        [expenseId]
      );
      const splitsRes = await pool.query(
        'SELECT * FROM expense_splits WHERE expense_id = $1 ORDER BY id ASC',
        [expenseId]
      );
      if (balanceCache && check.rows[0].group_id) {
        await balanceCache.invalidate(check.rows[0].group_id);
      }
      return toExpenseJson(expRes.rows[0], splitsRes.rows);
    },
  };
}
