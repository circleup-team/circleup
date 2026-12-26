import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../src/app.js';
import { createExpensesService } from '../src/expenses/expensesService.js';

const GROUP_ID = '11111111-1111-1111-1111-111111111111';
const EXPENSE_ID = '22222222-2222-2222-2222-222222222222';
const U1 = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const U2 = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const U3 = 'cccccccc-cccc-cccc-cccc-cccccccccccc';

describe('expense-service REST API (rupee split engine)', () => {
  let server;
  let baseUrl;

  before(async () => {
    const fakeExpenseRow = {
      id: EXPENSE_ID,
      group_id: GROUP_ID,
      paid_by: U1,
      title: 'Team Lunch',
      description: 'Pizza',
      amount_cents: '10000',
      currency: 'INR',
      status: 'OPEN',
      created_at: new Date('2026-12-21T00:00:00.000Z'),
      updated_at: new Date('2026-12-21T00:00:00.000Z'),
    };

    const fakePool = {
      async connect() {
        return {
          async query(sql, params) {
            if (sql.includes('SELECT group_id FROM expenses')) {
              return { rows: [{ group_id: GROUP_ID }] };
            }
            if (sql.includes('FOR UPDATE')) return { rows: [fakeExpenseRow] };
            if (sql.startsWith('SELECT * FROM expenses WHERE group_id')) return { rows: [fakeExpenseRow] };
            if (sql.includes('UPDATE expenses SET title')) {
              return { rows: [{ ...fakeExpenseRow, title: params[1], amount_cents: params[3] }] };
            }
            if (sql.includes("UPDATE expenses SET status = 'CANCELLED'")) {
              return { rows: [{ ...fakeExpenseRow, status: 'CANCELLED' }] };
            }
            if (sql.includes('INSERT INTO expenses')) {
              return { rows: [{ ...fakeExpenseRow, amount_cents: String(params[4]) }] };
            }
            if (sql.includes('INSERT INTO expense_splits')) {
              return {
                rows: [
                  {
                    id: '99999999-9999-9999-9999-999999999999',
                    expense_id: params[0],
                    user_id: params[1],
                    share_cents: String(params[2]),
                    settled: params[3],
                    settled_at: params[4],
                  },
                ],
              };
            }
            if (sql.includes('FROM expense_splits')) {
              return {
                rows: [
                  { id: '1', expense_id: EXPENSE_ID, user_id: U1, share_cents: '3334', settled: true, settled_at: new Date() },
                  { id: '2', expense_id: EXPENSE_ID, user_id: U2, share_cents: '3333', settled: false, settled_at: null },
                  { id: '3', expense_id: EXPENSE_ID, user_id: U3, share_cents: '3333', settled: false, settled_at: null },
                ],
              };
            }
            return { rows: [] };
          },
          release() {},
        };
      },
      async query(sql) {
        if (sql.includes('FROM expenses') && sql.includes('WHERE group_id')) {
          return { rows: [fakeExpenseRow] };
        }
        if (sql.includes('FROM expense_splits')) {
          return {
            rows: [
              { id: '1', expense_id: EXPENSE_ID, user_id: U1, share_cents: '3334', settled: true, settled_at: new Date() },
              { id: '2', expense_id: EXPENSE_ID, user_id: U2, share_cents: '3333', settled: false, settled_at: null },
              { id: '3', expense_id: EXPENSE_ID, user_id: U3, share_cents: '3333', settled: false, settled_at: null },
            ],
          };
        }
        if (sql.includes('FROM expenses') && sql.includes('WHERE id')) {
          return { rows: [fakeExpenseRow] };
        }
        if (sql.includes('UPDATE expenses')) {
          return { rows: [{ ...fakeExpenseRow, status: 'CANCELLED' }] };
        }
        return { rows: [] };
      },
    };

    const rulesService = {
      async getEffectiveRules() {
        return { expensesEnabled: true, maxExpenseAmountCents: 10000000, maxParticipantsPerExpense: 50 };
      },
    };
    const expensesService = createExpensesService({ pool: fakePool, rulesService });

    const app = createApp({ rulesService, expensesService });
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  const authHeaders = {
    'Content-Type': 'application/json',
    'X-User-Id': U1,
    'X-User-Role': 'USER',
    'X-User-Region': 'IN',
    'X-User-Org': 'college-a',
  };

  it('requires authentication on expense endpoints', async () => {
    const res = await fetch(`${baseUrl}/api/v1/expenses/preview-split`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(res.status, 401);
  });

  it('previews EQUAL split in decimal rupees', async () => {
    const res = await fetch(`${baseUrl}/api/v1/expenses/preview-split`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        amount: 100,
        currency: 'INR',
        splitType: 'EQUAL',
        participants: [{ userId: U1 }, { userId: U2 }, { userId: U3 }],
      }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.amount, 100);
    assert.equal(body.leftoverDistributed, 0.01);
    assert.deepEqual(
      body.splits.map((s) => s.share),
      [33.34, 33.33, 33.33]
    );
  });

  it('recalculates shares on PUT and blocks edits by another member', async () => {
    const update = (userId) => fetch(`${baseUrl}/api/v1/expenses/${EXPENSE_ID}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-User-Id': userId },
      body: JSON.stringify({
        title: 'Updated lunch', amount: 20.01, splitType: 'EQUAL',
        participants: [{ userId: U1 }, { userId: U2 }],
      }),
    });
    assert.equal((await update(U2)).status, 403);
    const result = await update(U1);
    assert.equal(result.status, 200);
    const expense = await result.json();
    assert.equal(expense.title, 'Updated lunch');
    assert.deepEqual(expense.splits.map((split) => split.share), [10.01, 10]);
  });

  it('creates, lists, gets, and cancels an expense in rupees', async () => {
    const createRes = await fetch(`${baseUrl}/api/v1/groups/${GROUP_ID}/expenses`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        title: 'Team Lunch',
        description: 'Pizza',
        amount: 100,
        currency: 'INR',
        splitType: 'EQUAL',
        participants: [{ userId: U1 }, { userId: U2 }, { userId: U3 }],
      }),
    });
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    assert.equal(created.amount, 100);
    assert.deepEqual(
      created.splits.map((s) => s.share),
      [33.34, 33.33, 33.33]
    );
    assert.equal(created.splits[0].settled, true);
    assert.equal(created.splits[1].settled, false);

    const listRes = await fetch(`${baseUrl}/api/v1/groups/${GROUP_ID}/expenses`, { headers: authHeaders });
    assert.equal(listRes.status, 200);
    assert.equal((await listRes.json()).total, 1);

    const getRes = await fetch(`${baseUrl}/api/v1/expenses/${EXPENSE_ID}`, { headers: authHeaders });
    assert.equal(getRes.status, 200);
    assert.equal((await getRes.json()).amount, 100);

    const delRes = await fetch(`${baseUrl}/api/v1/expenses/${EXPENSE_ID}`, {
      method: 'DELETE',
      headers: authHeaders,
    });
    assert.equal(delRes.status, 200);
    assert.equal((await delRes.json()).status, 'CANCELLED');
  });
});
