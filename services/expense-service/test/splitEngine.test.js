import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { computeSplits, parseRupeesToUnits, toRupees } from '../src/expenses/splitEngine.js';
import { createExpensesService } from '../src/expenses/expensesService.js';

const GROUP_ID = '11111111-1111-1111-1111-111111111111';
const U1 = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const U2 = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const U3 = 'cccccccc-cccc-cccc-cccc-cccccccccccc';

describe('rupee parsing helpers', () => {
  it('parses decimal rupees exactly without float drift', () => {
    assert.equal(parseRupeesToUnits(19.99), 1999);
    assert.equal(parseRupeesToUnits('100.5'), 10050);
    assert.equal(parseRupeesToUnits('0.01'), 1);
    assert.equal(toRupees(3334), 33.34);
    assert.equal(toRupees(10000), 100);
  });

  it('rejects negative values, zero when disallowed, and >2 decimals', () => {
    assert.throws(() => parseRupeesToUnits(-5), (err) => err.status === 400);
    assert.throws(() => parseRupeesToUnits(0), (err) => err.status === 400);
    assert.throws(() => parseRupeesToUnits(10.123), (err) => err.status === 400);
    assert.equal(parseRupeesToUnits(0, 'share', { allowZero: true }), 0);
  });
});

describe('computeSplits (rupees)', () => {
  it('splits EQUAL evenly when divisible', () => {
    const res = computeSplits({
      amount: 90,
      splitType: 'EQUAL',
      participants: [{ userId: U1 }, { userId: U2 }, { userId: U3 }],
    });
    assert.equal(res.amount, 90);
    assert.equal(res.leftoverDistributed, 0);
    assert.deepEqual(
      res.splits.map((s) => s.share),
      [30, 30, 30]
    );
  });

  it('splits EQUAL with 0.01 rupee leftover given to first participants', () => {
    const res = computeSplits({
      amount: 100,
      splitType: 'EQUAL',
      participants: [{ userId: U1 }, { userId: U2 }, { userId: U3 }],
    });
    assert.equal(res.amount, 100);
    assert.equal(res.leftoverDistributed, 0.01);
    assert.deepEqual(
      res.splits.map((s) => s.share),
      [33.34, 33.33, 33.33]
    );
  });

  it('splits EQUAL for 200.00 / 3 with 0.02 leftover', () => {
    const res = computeSplits({
      amount: '200.00',
      splitType: 'equal',
      participants: [{ userId: U1 }, { userId: U2 }, { userId: U3 }],
    });
    assert.equal(res.leftoverDistributed, 0.02);
    assert.deepEqual(
      res.splits.map((s) => s.share),
      [66.67, 66.67, 66.66]
    );
  });

  it('splits AMOUNT when exact rupee sum matches total', () => {
    const res = computeSplits({
      amount: 150.75,
      splitType: 'AMOUNT',
      participants: [
        { userId: U1, amount: 50.25 },
        { userId: U2, amount: 100.5 },
      ],
    });
    assert.equal(res.leftoverDistributed, 0);
    assert.deepEqual(
      res.splits.map((s) => s.share),
      [50.25, 100.5]
    );
  });

  it('rejects AMOUNT when rupee sum does not match total', () => {
    assert.throws(
      () =>
        computeSplits({
          amount: 100,
          splitType: 'AMOUNT',
          participants: [
            { userId: U1, amount: 40 },
            { userId: U2, amount: 59.99 },
          ],
        }),
      (err) => err.status === 400 && err.message.includes('100.00')
    );
  });

  it('splits PERCENT using largest remainder so rupee total is exact', () => {
    const res = computeSplits({
      amount: 100,
      splitType: 'PERCENT',
      participants: [
        { userId: U1, percent: 33.33 },
        { userId: U2, percent: 33.33 },
        { userId: U3, percent: 33.34 },
      ],
    });
    assert.deepEqual(
      res.splits.map((s) => s.share),
      [33.33, 33.33, 33.34]
    );

    const r2 = computeSplits({
      amount: 1,
      splitType: 'PERCENT',
      participants: [
        { userId: U1, percent: 25 },
        { userId: U2, percent: 25 },
        { userId: U3, percent: 50 },
      ],
    });
    assert.deepEqual(
      r2.splits.map((s) => s.share),
      [0.25, 0.25, 0.5]
    );

    // 10.01 split 50% / 50% -> 5.005 each -> first gets 5.01, second gets 5.00
    const r3 = computeSplits({
      amount: 10.01,
      splitType: 'PERCENT',
      participants: [
        { userId: U1, percent: 50 },
        { userId: U2, percent: 50 },
      ],
    });
    assert.equal(r3.leftoverDistributed, 0.01);
    assert.deepEqual(
      r3.splits.map((s) => s.share),
      [5.01, 5]
    );
  });

  it('rejects PERCENT that does not sum to 100 and duplicate participants', () => {
    assert.throws(
      () =>
        computeSplits({
          amount: 100,
          splitType: 'PERCENT',
          participants: [
            { userId: U1, percent: 50 },
            { userId: U2, percent: 40 },
          ],
        }),
      (err) => err.status === 400
    );

    assert.throws(
      () =>
        computeSplits({
          amount: 100,
          splitType: 'EQUAL',
          participants: [{ userId: U1 }, { userId: U1 }],
        }),
      (err) => err.status === 400
    );
  });
});

describe('createExpensesService rule enforcement and authz', () => {
  it('allows an expense at the exact R-EXP-2 maximum amount', async () => {
    const now = new Date('2026-12-21T00:00:00.000Z');
    const pool = {
      async connect() {
        return {
          async query(sql, params) {
            if (sql.includes('INSERT INTO expenses')) {
              return { rows: [{
                id: '22222222-2222-2222-2222-222222222222',
                group_id: GROUP_ID,
                paid_by: U1,
                title: 'Dinner',
                description: null,
                amount_cents: String(params[4]),
                currency: 'INR',
                status: 'OPEN',
                created_at: now,
                updated_at: now,
              }] };
            }
            if (sql.includes('INSERT INTO expense_splits')) {
              return { rows: [{
                id: '99999999-9999-9999-9999-999999999999',
                user_id: params[1],
                share_cents: String(params[2]),
                settled: params[3],
                settled_at: params[4],
              }] };
            }
            return { rows: [] };
          },
          release() {},
        };
      },
    };
    const service = createExpensesService({
      pool,
      rulesService: {
        async getEffectiveRules() {
          return { expensesEnabled: true, maxExpenseAmountCents: 50000, maxParticipantsPerExpense: 5 };
        },
      },
    });

    const { expense: created } = await service.createExpense({
      groupId: GROUP_ID,
      actor: { userId: U1, role: 'USER', orgId: 'o1', region: 'IN' },
      payload: {
        title: 'Dinner', amount: 500, currency: 'INR', paidBy: U1,
        splitType: 'EQUAL', participants: [{ userId: U1 }],
      },
    });
    assert.equal(created.amount, 500);
    assert.equal(created.splits[0].share, 500);
  });

  it('enforces R-EXP-1, R-EXP-2, and R-EXP-3', async () => {
    const actor = { userId: U1, role: 'USER', orgId: 'o1', region: 'IN' };

    const sDisabled = createExpensesService({
      pool: {},
      rulesService: {
        async getEffectiveRules() {
          return { expensesEnabled: false, maxExpenseAmountCents: 100000, maxParticipantsPerExpense: 5 };
        },
      },
    });
    await assert.rejects(
      () =>
        sDisabled.createExpense({
          groupId: GROUP_ID,
          actor,
          payload: { title: 'Dinner', amount: 100, currency: 'INR', paidBy: U1, splitType: 'EQUAL', participants: [{ userId: U1 }] },
        }),
      (err) => err.status === 403
    );

    const sMaxAmt = createExpensesService({
      pool: {},
      rulesService: {
        async getEffectiveRules() {
          return { expensesEnabled: true, maxExpenseAmountCents: 50000, maxParticipantsPerExpense: 5 }; // Rs 500.00 max
        },
      },
    });
    await assert.rejects(
      () =>
        sMaxAmt.createExpense({
          groupId: GROUP_ID,
          actor,
          payload: { title: 'Hotel', amount: 500.01, currency: 'INR', paidBy: U1, splitType: 'EQUAL', participants: [{ userId: U1 }] },
        }),
      (err) => err.status === 400 && err.message.includes('500.00')
    );

    const sMaxUsers = createExpensesService({
      pool: {},
      rulesService: {
        async getEffectiveRules() {
          return { expensesEnabled: true, maxExpenseAmountCents: 100000, maxParticipantsPerExpense: 2 };
        },
      },
    });
    await assert.rejects(
      () =>
        sMaxUsers.createExpense({
          groupId: GROUP_ID,
          actor,
          payload: {
            title: 'Cab',
            amount: 300,
            currency: 'INR',
            paidBy: U1,
            splitType: 'EQUAL',
            participants: [{ userId: U1 }, { userId: U2 }, { userId: U3 }],
          },
        }),
      (err) => err.status === 400 && err.message.includes('R-EXP-3')
    );
  });

  it('prevents non-payer non-admin from cancelling an expense', async () => {
    const pool = {
      async connect() {
        return {
          async query(sql) {
            if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql) || sql.includes('pg_advisory_xact_lock')) {
              return { rows: [] };
            }
            return { rows: [{ id: GROUP_ID, group_id: GROUP_ID, paid_by: U1, status: 'OPEN' }] };
          },
          release() {},
        };
      },
    };
    const svc = createExpensesService({ pool, rulesService: {} });
    await assert.rejects(
      () => svc.cancelExpense(GROUP_ID, { userId: U2, role: 'USER' }),
      (err) => err.status === 403
    );
  });
});
