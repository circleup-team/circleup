import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createExpensesService } from '../src/expenses/expensesService.js';
import { computeSplits } from '../src/expenses/splitEngine.js';

const EXPENSE_ID = '22222222-2222-2222-2222-222222222222';
const U1 = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const U2 = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const U3 = 'cccccccc-cccc-cccc-cccc-cccccccccccc';

describe('TC-EXP-02 to TC-EXP-06 edge cases', () => {
  it('TC-EXP-06: rolls back expense creation when a split insert fails', async () => {
    const queries = [];
    let released = false;
    const dbError = new Error('split insert failed');
    const pool = {
      async connect() {
        return {
          async query(sql) {
            if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql)) queries.push(sql);
            if (sql.includes('INSERT INTO expenses')) {
              return { rows: [{ id: EXPENSE_ID }] };
            }
            if (sql.includes('INSERT INTO expense_splits')) throw dbError;
            return { rows: [] };
          },
          release() { released = true; },
        };
      },
    };
    const service = createExpensesService({
      pool,
      rulesService: {
        async getEffectiveRules() {
          return { expensesEnabled: true, maxExpenseAmountCents: 100000, maxParticipantsPerExpense: 10 };
        },
      },
    });

    await assert.rejects(
      () => service.createExpense({
        groupId: '11111111-1111-1111-1111-111111111111',
        actor: { userId: U1, role: 'USER', orgId: 'org-a', region: 'IN' },
        payload: { title: 'Dinner', amount: 100, currency: 'INR', paidBy: U1,
          splitType: 'EQUAL', participants: [{ userId: U1 }, { userId: U2 }] },
      }),
      (err) => err === dbError
    );

    assert.ok(queries.includes('BEGIN'));
    assert.ok(queries.includes('ROLLBACK'));
    assert.ok(!queries.includes('COMMIT'));
    assert.equal(released, true);
  });

  it('TC-EXP-02: EQUAL split with a single participant gives full amount and no leftover', () => {
    const res = computeSplits({
      amount: 75.5,
      splitType: 'EQUAL',
      participants: [{ userId: U1 }],
    });
    assert.equal(res.leftoverDistributed, 0);
    assert.deepEqual(res.splits.map((s) => s.share), [75.5]);
  });

  it('TC-EXP-03: AMOUNT split allows 0.00 share and rejects negative share', () => {
    const ok = computeSplits({
      amount: 50,
      splitType: 'AMOUNT',
      participants: [
        { userId: U1, amount: 50 },
        { userId: U2, amount: 0 },
      ],
    });
    assert.deepEqual(ok.splits.map((s) => s.share), [50, 0]);

    assert.throws(
      () =>
        computeSplits({
          amount: 50,
          splitType: 'AMOUNT',
          participants: [
            { userId: U1, amount: 60 },
            { userId: U2, amount: -10 },
          ],
        }),
      (err) => err.status === 400
    );
  });

  it('TC-EXP-04: PERCENT split rejects totals just under 100%', () => {
    assert.throws(
      () =>
        computeSplits({
          amount: 100,
          splitType: 'PERCENT',
          participants: [
            { userId: U1, percent: 50 },
            { userId: U2, percent: 49.99 },
          ],
        }),
      (err) => err.status === 400
    );
  });

  it('TC-EXP-04: distributes tied largest remainders by participant order', () => {
    const res = computeSplits({
      amount: 0.02,
      splitType: 'PERCENT',
      participants: [
        { userId: U1, percent: 33.33 },
        { userId: U2, percent: 33.33 },
        { userId: U3, percent: 33.34 },
      ],
    });

    assert.deepEqual(res.splits.map((split) => split.share), [0.01, 0, 0.01]);
    assert.equal(res.splits.reduce((sum, split) => sum + split.shareUnits, 0), 2);
  });

  it('TC-EXP-03: rejects AMOUNT splits that exceed the expense total', () => {
    assert.throws(
      () => computeSplits({
        amount: 50,
        splitType: 'AMOUNT',
        participants: [
          { userId: U1, amount: 30 },
          { userId: U2, amount: 20.01 },
        ],
      }),
      (err) => err.status === 400
    );
  });

  it('TC-EXP-06: cancelExpense is for the creator, blocks double-cancel, normalizes UUID case, and returns 404 when missing', async () => {
    const makePool = (handler) => ({
      async connect() {
        return {
          async query(sql, params) {
            if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql)) return { rows: [] };
            if (sql.includes('pg_advisory_xact_lock')) return { rows: [] };
            return handler(sql, params);
          },
          release() {},
        };
      },
    });

    const missingSvc = createExpensesService({ pool: makePool(() => ({ rows: [] })), rulesService: {} });
    await assert.rejects(
      () => missingSvc.cancelExpense(EXPENSE_ID, { userId: U1, role: 'ADMIN' }),
      (err) => err.status === 404
    );

    const adminSvc = createExpensesService({
      pool: makePool((sql) => {
        if (sql.startsWith('SELECT group_id')) {
          return { rows: [{ group_id: '11111111-1111-1111-1111-111111111111' }] };
        }
        if (sql.startsWith('SELECT id, paid_by')) {
          return { rows: [{ id: EXPENSE_ID, paid_by: U1.toUpperCase(), group_id: '11111111-1111-1111-1111-111111111111', status: 'OPEN' }] };
        }
        if (sql.startsWith('UPDATE expenses')) {
          return {
            rows: [{
              id: EXPENSE_ID,
              group_id: '11111111-1111-1111-1111-111111111111',
              paid_by: U1,
              title: 'Dinner',
              description: null,
              amount_cents: '10000',
              currency: 'INR',
              status: 'CANCELLED',
              created_at: new Date('2026-12-21T00:00:00.000Z'),
              updated_at: new Date('2026-12-21T00:00:00.000Z'),
            }],
          };
        }
        return { rows: [] };
      }),
      rulesService: {},
    });
    await assert.rejects(
      () => adminSvc.cancelExpense(EXPENSE_ID, { userId: U2, role: 'ADMIN' }, { isAdmin: true }),
      (err) => err.status === 403 && /fully paid/.test(err.message)
    );

    const payerCancelled = await adminSvc.cancelExpense(EXPENSE_ID, { userId: U1, role: 'USER' });
    assert.equal(payerCancelled.status, 'CANCELLED');
    assert.equal(payerCancelled.amount, 100);

    const alreadyCancelledSvc = createExpensesService({
      pool: makePool((sql) => {
        if (sql.startsWith('SELECT group_id')) {
          return { rows: [{ group_id: '11111111-1111-1111-1111-111111111111' }] };
        }
        if (sql.startsWith('SELECT id, paid_by')) {
          return { rows: [{ id: EXPENSE_ID, paid_by: U1, group_id: '11111111-1111-1111-1111-111111111111', status: 'CANCELLED' }] };
        }
        return { rows: [] };
      }),
      rulesService: {},
    });
    await assert.rejects(
      () => alreadyCancelledSvc.cancelExpense(EXPENSE_ID, { userId: U1, role: 'USER' }),
      (err) => err.status === 409
    );
  });

  it('rejects mixing currencies within the same group on expense creation', async () => {
    const queries = [];
    const pool = {
      async connect() {
        return {
          async query(sql) {
            if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql)) queries.push(sql);
            if (sql.includes('SELECT DISTINCT TRIM(UPPER(currency))')) {
              return { rows: [{ currency: 'INR' }] };
            }
            return { rows: [] };
          },
          release() {},
        };
      },
    };
    const svc = createExpensesService({
      pool,
      rulesService: {
        async getEffectiveRules() {
          return { expensesEnabled: true, maxExpenseAmountCents: 100000, maxParticipantsPerExpense: 10 };
        },
      },
    });
    await assert.rejects(
      () => svc.createExpense({
        groupId: '11111111-1111-1111-1111-111111111111',
        actor: { userId: U1, role: 'USER', orgId: 'org-a', region: 'IN' },
        payload: {
          title: 'Hotel', amount: 50, currency: 'USD', paidBy: U1,
          splitType: 'EQUAL', participants: [{ userId: U1 }],
        },
      }),
      (err) => err.status === 409 && /INR/.test(err.message)
    );
    assert.ok(queries.includes('ROLLBACK'));
  });

  it('treats duplicate participant IDs case-insensitively', () => {
    assert.throws(
      () => computeSplits({
        amount: 50,
        splitType: 'EQUAL',
        participants: [{ userId: U1 }, { userId: U1.toUpperCase() }],
      }),
      (err) => err.status === 400 && /Duplicate/.test(err.message)
    );
  });
});
