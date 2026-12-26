import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import pg from 'pg';
import { createApp } from '../src/app.js';
import { createBalancesService } from '../src/balances/balancesService.js';
import { createSettlementsRouter } from '../src/balances/settlementsRoutes.js';
import { createExpensesService } from '../src/expenses/expensesService.js';
import { runMigrations } from '../src/migrate.js';
import { noGroupAccessCheck } from '../src/security/groupAccess.js';

test('a retried expense is saved once, and each expense keeps its own payment status', {
  skip: !process.env.B19_DATABASE_URL,
  timeout: 30000,
}, async (t) => {
  const schema = 'expense_' + randomUUID().replaceAll('-', '');
  const pool = new pg.Pool({ connectionString: process.env.B19_DATABASE_URL, options: '-c search_path=' + schema });
  t.after(async () => {
    try {
      await pool.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
    } finally {
      await pool.end();
    }
  });
  await pool.query('CREATE SCHEMA ' + schema);
  await runMigrations(pool);

  const [group, asha, ravi, meera] = Array.from({ length: 4 }, () => randomUUID());
  const posted = [];
  const refreshed = [];
  const payments = [];
  const chatCards = {
    expenseCreated: async (expense) => posted.push(expense.id),
    expensesChanged: async (groupId) => refreshed.push(groupId),
    paymentRecorded: async (payment) => payments.push(payment.amount),
  };
  const rulesService = {
    getEffectiveRules: async () => ({
      expensesEnabled: true, maxExpenseAmountCents: 10_000_000, maxParticipantsPerExpense: 50,
    }),
  };
  const balanceCache = { get: async () => null, set: async () => {}, invalidate: async () => {} };
  const app = createApp({
    rulesService,
    expensesService: createExpensesService({ pool, rulesService, balanceCache, chatCards }),
    settlementsRouter: createSettlementsRouter({ pool, balanceCache, groupAccess: noGroupAccessCheck, chatCards }),
  });
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await once(server, 'listening');
  const call = (path, { user = asha, role = 'USER', method = 'GET', key, body } = {}) =>
    fetch(`http://127.0.0.1:${server.address().port}/api/v1${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-User-Id': user, 'X-User-Role': role, ...(key ? { 'Idempotency-Key': key } : {}) },
      body: body && JSON.stringify(body),
    });
  const dinner = {
    title: 'dinner', amount: 500, splitType: 'EQUAL', participants: [asha, ravi, meera].map((userId) => ({ userId })),
  };
  const add = (key, changes = {}, user = asha) =>
    call(`/groups/${group}/expenses`, { method: 'POST', key, user, body: { ...dinner, ...changes } });
  const listed = async () => (await (await call(`/groups/${group}/expenses`)).json()).items;
  const left = (expense, userId) => expense.splits.find((split) => split.userId === userId).outstanding;

  const key = randomUUID();
  const answers = await Promise.all([add(key), add(key)]);
  assert.deepEqual(answers.map(({ status }) => status).sort(), [200, 201]);
  const [first, again] = await Promise.all(answers.map((answer) => answer.json()));
  assert.equal(first.id, again.id);
  assert.equal((await listed()).length, 1);
  assert.deepEqual(new Set(posted), new Set([first.id]), 'every card posted is for that one expense');

  assert.equal((await add(key, { amount: 501 })).status, 409);
  assert.equal((await add(key, { participants: dinner.participants.slice(0, 2) })).status, 409);
  assert.equal((await add('not-a-uuid')).status, 400);
  assert.equal((await add(key, {}, ravi)).status, 201, 'keys belong to one member');
  const [theirs] = await listed();
  assert.equal((await call(`/expenses/${theirs.id}`, { method: 'DELETE', user: ravi })).status, 200);

  // Ravi pays Asha, who records it, then the same expense is added again on purpose: the paid one stays settled.
  const pay = { method: 'POST', user: asha, key: randomUUID(), body: { fromUserId: ravi, toUserId: asha, amount: left(first.id && (await listed()).find(({ id }) => id === first.id), ravi) } };
  assert.equal((await call(`/groups/${group}/settlements`, pay)).status, 201);
  const second = await (await add(randomUUID())).json();
  const items = await listed();
  assert.equal(left(items.find(({ id }) => id === first.id), ravi), 0);
  assert.equal(left(items.find(({ id }) => id === second.id), ravi), 166.67);
  assert.equal(refreshed.length, 2, 'the cancellation and the payment refreshed the cards');
  assert.deepEqual(payments.map(Number), [166.67], 'the payment got one card');

  // Deleting: a paid expense only leaves the list, an open one is cancelled as well.
  const balance = async () => (await createBalancesService({ pool }).getGroupBalances(group)).balances;
  const remove = (id, user = asha, role = 'USER') => call(`/expenses/${id}?remove=true`, { method: 'DELETE', user, role });
  const meeraPays = { fromUserId: meera, toUserId: asha, amount: 166.66, expenseId: first.id };
  assert.equal((await call(`/groups/${group}/settlements`, { method: 'POST', key: randomUUID(), body: meeraPays })).status, 201);
  assert.equal((await remove(first.id, ravi)).status, 403, 'others may not delete');
  assert.equal((await remove(second.id, meera, 'ADMIN')).status, 403, 'an admin may not delete an unpaid one');
  assert.equal((await remove(theirs.id, meera, 'ADMIN')).status, 403, 'nor a cancelled one');
  assert.equal((await call(`/expenses/${first.id}`, { method: 'DELETE', user: meera, role: 'ADMIN' })).status, 403, 'nor cancel');

  // Made by Ravi, paid by Asha: only Ravi may change it.
  const forAsha = await (await add(randomUUID(), { paidBy: asha, participants: [{ userId: asha }] }, ravi)).json();
  assert.equal(forAsha.createdBy, ravi);
  const edit = (user, role) =>
    call(`/expenses/${forAsha.id}`, { method: 'PUT', user, role, body: { ...dinner, title: 'lunch', participants: [{ userId: asha }] } });
  assert.equal((await edit(asha)).status, 403);
  assert.equal((await edit(meera, 'ADMIN')).status, 403);
  assert.equal((await edit(ravi)).status, 200);
  assert.equal((await remove(forAsha.id, asha)).status, 403);
  assert.equal((await remove(forAsha.id, meera, 'ADMIN')).status, 200, 'an admin deletes a fully paid one');

  const before = await balance();
  const gone = await (await remove(first.id)).json();
  assert.equal(gone.status, 'OPEN');
  assert.ok(gone.removedAt);
  assert.deepEqual(await balance(), before, 'deleting a paid expense changes no balance');

  assert.equal((await (await remove(second.id)).json()).status, 'CANCELLED');
  assert.ok((await balance()).every(({ netAmount }) => netAmount === 0), 'nobody owes for a deleted expense');
  assert.equal((await remove(second.id)).status, 200, 'deleting twice is fine');
  assert.equal((await remove(theirs.id, ravi)).status, 200, 'a cancelled one can leave the list');
  assert.equal((await call(`/expenses/${theirs.id}`, { method: 'DELETE', user: ravi })).status, 409);
  assert.ok((await listed()).every(({ removedAt }) => removedAt));

  // Once Ravi has paid his part, the amount can go up or down while his share covers what he paid.
  const trip = await (await add(randomUUID(), { title: 'trip', amount: 300 })).json();
  const change = (amount, participants = dinner.participants, splitType = 'EQUAL') =>
    call(`/expenses/${trip.id}`, { method: 'PUT', body: { title: 'trip', amount, splitType, participants } });
  assert.equal((await change(270)).status, 200, 'nobody has paid yet');
  assert.equal((await change(300)).status, 200);
  const raviPays = { fromUserId: ravi, toUserId: asha, amount: 100, expenseId: trip.id };
  assert.equal((await call(`/groups/${group}/settlements`, { method: 'POST', key: randomUUID(), body: raviPays })).status, 201);
  const refused = await change(270);
  assert.equal(refused.status, 409);
  assert.match(JSON.stringify(await refused.json()), /share cannot be less than/);
  assert.equal((await change(600, [{ userId: asha }, { userId: meera }])).status, 409, 'whoever paid stays in it');
  const exact = [[asha, 300], [ravi, 99], [meera, 201]].map(([userId, amount]) => ({ userId, amount }));
  assert.equal((await change(600, exact, 'AMOUNT')).status, 409, 'nor less than was paid');
  const lower = [[asha, 50], [ravi, 120], [meera, 30]].map(([userId, amount]) => ({ userId, amount }));
  assert.equal((await change(200, lower, 'AMOUNT')).status, 200, 'a lower amount is fine while his share covers it');
  assert.equal(left((await listed()).find(({ id }) => id === trip.id), ravi), 20);
  assert.equal((await change(600)).status, 200, 'more is fine');
  assert.equal(left((await listed()).find(({ id }) => id === trip.id), ravi), 100);
});
