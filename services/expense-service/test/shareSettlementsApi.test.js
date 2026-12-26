import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../src/app.js';
import { createSettlementsRouter } from '../src/balances/settlementsRoutes.js';
import { createExpensesService } from '../src/expenses/expensesService.js';

const GROUP_ID = '11111111-1111-1111-1111-111111111111';
const EXPENSE_ID = '22222222-2222-2222-2222-222222222222';
const CANCELLED_ID = '33333333-3333-3333-3333-333333333333';
const PRIYA = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const YOU = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const RAVI = 'cccccccc-cccc-cccc-cccc-cccccccccccc';
const OTHER_MEMBER = 'dddddddd-dddd-dddd-dddd-dddddddddddd';

const ROLES = new Map([
  [PRIYA, 'MEMBER'],
  [YOU, 'MEMBER'],
  [RAVI, 'MEMBER'],
  [OTHER_MEMBER, 'ADMIN'],
]);

describe('share settlements API (direct + pay for someone)', () => {
  let server;
  let baseUrl;
  const rows = [];
  let seq = 1;

  const expenseOpen = {
    id: EXPENSE_ID,
    group_id: GROUP_ID,
    paid_by: PRIYA,
    title: 'Dinner',
    description: null,
    amount_cents: '120000',
    currency: 'INR',
    split_type: 'EQUAL',
    status: 'OPEN',
    created_at: new Date('2026-12-26T00:00:00Z'),
    updated_at: new Date('2026-12-26T00:00:00Z'),
  };
  const expenseCancelled = { ...expenseOpen, id: CANCELLED_ID, status: 'CANCELLED' };
  const splits = [
    { id: 's1', expense_id: EXPENSE_ID, user_id: PRIYA, share_cents: '40000', settled: true, settled_at: new Date() },
    { id: 's2', expense_id: EXPENSE_ID, user_id: YOU, share_cents: '40000', settled: false, settled_at: null },
    { id: 's3', expense_id: EXPENSE_ID, user_id: RAVI, share_cents: '40000', settled: false, settled_at: null },
  ];

  const handleQuery = async (sql, params = []) => {
    if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql) || sql.includes('pg_advisory_xact_lock')) {
      return { rows: [] };
    }
    if (sql.includes('FROM settlements') && sql.includes('idempotency_key')) {
      return {
        rows: rows.filter(
          (r) => r.group_id === params[0] && r.from_user_id === params[1] && r.idempotency_key === params[2],
        ),
      };
    }
    if (sql.includes('SELECT id, paid_by, status FROM expenses')) {
      const match = [expenseOpen, expenseCancelled].find((e) => e.id === params[0] && e.group_id === params[1]);
      return { rows: match ? [match] : [] };
    }
    if (sql.includes('SELECT share_cents FROM expense_splits')) {
      const match = splits.find((s) => s.expense_id === params[0] && s.user_id === params[1]);
      return { rows: match ? [{ share_cents: match.share_cents }] : [] };
    }
    if (sql.includes('COALESCE(SUM(amount_cents), 0) AS paid_cents')) {
      const sum = rows
        .filter((r) => r.expense_id === params[0] && (r.on_behalf_of_user_id || r.from_user_id) === params[1])
        .reduce((acc, r) => acc + Number(r.amount_cents), 0);
      return { rows: [{ paid_cents: String(sum) }] };
    }
    if (sql.includes('INSERT INTO settlements')) {
      const row = {
        id: `99999999-9999-9999-9999-99999999990${seq++}`,
        group_id: params[0],
        from_user_id: params[1],
        to_user_id: params[2],
        amount_cents: Number(params[3]),
        idempotency_key: params[4],
        on_behalf_of_user_id: params[5],
        expense_id: params[6],
        currency: 'INR',
        note: params[7],
        recorded_by: params[8],
        created_at: new Date('2026-12-26T06:00:00Z'),
      };
      rows.push(row);
      return { rows: [row] };
    }
    if (sql.includes('FROM settlements') && sql.includes('WHERE group_id = $1')) {
      return { rows: [...rows].reverse() };
    }
    if (sql.includes('FROM settlements') && sql.includes('WHERE expense_id = ANY')) {
      return { rows: rows.filter((r) => params[0].includes(r.expense_id)) };
    }
    if (sql.includes('FROM expenses') && sql.includes('WHERE group_id = $1')) {
      return { rows: [expenseOpen] };
    }
    if (sql.includes('FROM expense_splits') && sql.includes('ANY')) {
      return { rows: splits };
    }
    return { rows: [] };
  };

  before(async () => {
    const fakePool = {
      query: handleQuery,
      async connect() {
        return { query: handleQuery, release() {} };
      },
    };
    const groupAccess = {
      enforcing: true,
      async requireMember(gid, user) {
        if (gid !== GROUP_ID) return null;
        return ROLES.get(user.userId.toLowerCase()) ?? null;
      },
    };
    const balanceCache = { async invalidate() {} };
    const expensesService = createExpensesService({ pool: fakePool, rulesService: {}, balanceCache });
    const settlementsRouter = createSettlementsRouter({ pool: fakePool, balanceCache, groupAccess });
    const app = createApp({ rulesService: {}, expensesService, settlementsRouter, groupAccess });
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  let keySeq = 1;
  const nextKey = () => `eeeeeeee-eeee-eeee-eeee-eeeeeeeeee${String(keySeq++).padStart(2, '0')}`;

  async function postSettle(actorId, body, key = nextKey()) {
    const res = await fetch(`${baseUrl}/api/v1/groups/${GROUP_ID}/settlements`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-User-Id': actorId,
        'X-User-Role': 'USER',
        'Idempotency-Key': key,
      },
      body: JSON.stringify(body),
    });
    return { status: res.status, json: await res.json() };
  }

  it('rejects invalid onBehalfOf, wrong recipient, cancelled expense, and unauthorized member', async () => {
    const samePerson = await postSettle(YOU, {
      fromUserId: YOU, toUserId: PRIYA, onBehalfOfUserId: YOU, expenseId: EXPENSE_ID, amount: 100,
    });
    assert.equal(samePerson.status, 400);

    const wrongPayee = await postSettle(YOU, {
      fromUserId: YOU, toUserId: RAVI, expenseId: EXPENSE_ID, amount: 100,
    });
    assert.equal(wrongPayee.status, 400);

    const cancelled = await postSettle(YOU, {
      fromUserId: YOU, toUserId: PRIYA, expenseId: CANCELLED_ID, amount: 100,
    });
    assert.equal(cancelled.status, 409);

    // Only Priya, who paid the bill, can say that a share was paid: not the one who owes it,
    // not another member, and not a group admin.
    for (const actor of [RAVI, YOU, OTHER_MEMBER]) {
      const share = await postSettle(actor, {
        fromUserId: RAVI, toUserId: PRIYA, expenseId: EXPENSE_ID, amount: 200,
      });
      assert.equal(share.status, 403);
      const balance = await postSettle(actor, { fromUserId: RAVI, toUserId: PRIYA, amount: 200 });
      assert.equal(balance.status, 403);
    }
    const covering = await postSettle(YOU, {
      fromUserId: YOU, toUserId: PRIYA, onBehalfOfUserId: RAVI, expenseId: EXPENSE_ID, amount: 200,
    });
    assert.equal(covering.status, 403);
  });

  it('supports direct partial payments, covering another person share, the payer marking paid, and prevents overpayment', async () => {
    // 1. YOU covered half of RAVI's share (200 of 400) to PRIYA, who records it.
    const covered = await postSettle(PRIYA, {
      fromUserId: YOU,
      toUserId: PRIYA,
      onBehalfOfUserId: RAVI,
      expenseId: EXPENSE_ID,
      amount: 200,
      note: 'Covered lunch',
    });
    assert.equal(covered.status, 201);
    assert.equal(covered.json.onBehalfOfUserId, RAVI);
    assert.equal(covered.json.note, 'Covered lunch');

    // 2. PRIYA marks the remaining 200 of RAVI's share paid directly by RAVI.
    const cash = await postSettle(PRIYA, {
      fromUserId: RAVI,
      toUserId: PRIYA,
      expenseId: EXPENSE_ID,
      amount: 200,
      note: 'Paid in cash',
    });
    assert.equal(cash.status, 201);
    assert.equal(cash.json.recordedBy, PRIYA);

    // 3. Overpaying RAVI's already-settled share fails with 409.
    const overpay = await postSettle(PRIYA, {
      fromUserId: RAVI,
      toUserId: PRIYA,
      expenseId: EXPENSE_ID,
      amount: 1,
    });
    assert.equal(overpay.status, 409);

    // 4. Payer PRIYA marks YOU's share paid directly.
    const payerMarked = await postSettle(PRIYA, {
      fromUserId: YOU,
      toUserId: PRIYA,
      expenseId: EXPENSE_ID,
      amount: 400,
      note: 'Paid via GPay',
    });
    assert.equal(payerMarked.status, 201);

    // 5. GET /groups/:groupId/expenses returns enriched per-share progress and payments.
    const expRes = await fetch(`${baseUrl}/api/v1/groups/${GROUP_ID}/expenses`, {
      headers: { 'X-User-Id': YOU, 'X-User-Role': 'USER' },
    });
    assert.equal(expRes.status, 200);
    const { items } = await expRes.json();
    const raviSplit = items[0].splits.find((s) => s.userId === RAVI);
    assert.equal(raviSplit.paidAmount, 400);
    assert.equal(raviSplit.remainingAmount, 0);
    assert.equal(raviSplit.settled, true);
    assert.equal(raviSplit.payments.length, 2);
    assert.equal(raviSplit.payments[0].onBehalfOfUserId, RAVI);

    const youSplit = items[0].splits.find((s) => s.userId === YOU);
    assert.equal(youSplit.paidAmount, 400);
    assert.equal(youSplit.settled, true);

    // 6. GET /groups/:groupId/settlements lists all 3 payments newest first.
    const settleRes = await fetch(`${baseUrl}/api/v1/groups/${GROUP_ID}/settlements`, {
      headers: { 'X-User-Id': YOU, 'X-User-Role': 'USER' },
    });
    assert.equal(settleRes.status, 200);
    const settleBody = await settleRes.json();
    assert.equal(settleBody.items.length, 3);
    assert.equal(settleBody.items[0].note, 'Paid via GPay');
  });
});
