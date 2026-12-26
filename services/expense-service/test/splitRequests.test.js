import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createExpenseReminders } from '../src/expenses/expenseReminders.js';
import { createExpensesService } from '../src/expenses/expensesService.js';
import { computeSplits } from '../src/expenses/splitEngine.js';

const GROUP = '11111111-1111-4111-8111-111111111111';
const EXPENSE = '22222222-2222-4222-8222-222222222222';
const [PAYER, RAVI, MEERA, KIRAN] = ['a', 'b', 'c', 'd'].map((c) => `${c.repeat(8)}-${c.repeat(4)}-4${c.repeat(3)}-8${c.repeat(3)}-${c.repeat(12)}`);

describe('split by shares', () => {
  const split = (amount, ...shares) => computeSplits({
    amount, splitType: 'SHARES', participants: shares.map((count, i) => ({ userId: `user-${i}`, shares: count })),
  });

  it('gives everyone their part and never loses a paisa', () => {
    assert.deepEqual(split(500, 2, 1, 1).splits.map((s) => [s.share, s.shares]), [[250, 2], [125, 1], [125, 1]]);
    const uneven = split(100, 1, 1, 1);
    assert.deepEqual(uneven.splits.map((s) => s.share), [33.34, 33.33, 33.33]);
    assert.equal(uneven.leftoverDistributed, 0.01);
    assert.equal(split(1382, 3, 7, 1, 5).splits.reduce((sum, s) => sum + s.shareUnits, 0), 138200);
  });

  it('accepts whole shares from 1 to 1000 only', () => {
    for (const bad of [0, -1, 1.5, '', 'x', null, undefined, 1001]) {
      assert.throws(() => split(100, 1, bad), (err) => err.status === 400, String(bad));
    }
  });
});

function setup({ paid = [], remindedAt = null, notify = async () => 1 } = {}) {
  const row = {
    id: EXPENSE, group_id: GROUP, paid_by: PAYER, title: 'laban', amount_cents: 40000, currency: 'INR',
    status: 'OPEN', split_type: 'EQUAL', created_at: new Date(), updated_at: new Date(), reminded_at: remindedAt,
  };
  const splits = [PAYER, RAVI, MEERA, KIRAN].map((user_id, i) => ({
    id: String(i), expense_id: EXPENSE, user_id, share_cents: 10000, settled: user_id === PAYER, settled_at: null,
  }));
  const settlements = paid.map(({ user, expense = EXPENSE }, i) => ({
    id: `s${i}`, expense_id: expense, from_user_id: user, to_user_id: PAYER, amount_cents: 10000, created_at: new Date(),
  }));
  const pool = {
    async query(sql, params) {
      if (sql.startsWith('UPDATE expenses SET reminded_at = NOW()')) {
        if (row.reminded_at && Date.now() - row.reminded_at < 3_600_000) return { rows: [] };
        row.reminded_at = new Date();
        return { rows: [{ id: EXPENSE }] };
      }
      if (sql.startsWith('UPDATE expenses SET reminded_at = $2')) {
        row.reminded_at = params[1];
        return { rows: [] };
      }
      if (sql.includes('FROM expense_splits')) return { rows: splits };
      if (sql.includes('WHERE expense_id')) return { rows: settlements.filter((s) => s.expense_id) };
      if (sql.includes('FROM settlements')) return { rows: settlements };
      return { rows: [{ ...row }] };
    },
  };
  const sent = [];
  const reminders = createExpenseReminders({
    notifyUsers: async (note) => {
      const count = await notify(note);
      sent.push(note);
      return count;
    },
  }, { warn() {} });
  const service = createExpensesService({ pool, rulesService: {}, reminders });
  const remind = async (userId = PAYER) => service.remindUnpaid({ expense: await service.getExpense(EXPENSE), actor: { userId } });
  return { remind, sent, row };
}
const status = (code) => (err) => err.status === code;

describe('reminders', () => {
  it('go to those who have not paid, with what they owe, once an hour', async () => {
    const { remind, sent } = setup({ paid: [{ user: RAVI }] });
    assert.deepEqual(await remind(), { remindedUserIds: [MEERA, KIRAN] });
    assert.equal(sent[0].message, 'INR 100.00 is still to be paid for "laban".');
    assert.deepEqual(sent[0].data, { groupId: GROUP, expenseId: EXPENSE });
    await assert.rejects(remind(), status(429));
  });

  it('skip someone who settled up with the group without naming the expense', async () => {
    const { remind } = setup({ paid: [{ user: RAVI, expense: null }] });
    assert.deepEqual((await remind()).remindedUserIds, [MEERA, KIRAN]);
  });

  it('are for the payer only, and not once all have paid', async () => {
    await assert.rejects(setup().remind(RAVI), status(403));
    await assert.rejects(setup({ paid: [RAVI, MEERA, KIRAN].map((user) => ({ user })) }).remind(), status(409));
  });

  it('can be tried again at once when none could be sent', async () => {
    const { remind, row } = setup({ notify: async () => { throw new Error('down'); } });
    await assert.rejects(remind(), status(503));
    assert.equal(row.reminded_at, null);
  });

  it('are refused when the feature is off', async () => {
    const service = createExpensesService({ pool: {}, rulesService: {} });
    await assert.rejects(service.remindUnpaid({ expense: { paidBy: PAYER }, actor: { userId: PAYER } }), status(403));
  });
});
