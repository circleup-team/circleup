import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import pg from 'pg';
import { createApp } from '../src/app.js';
import { runMigrations } from '../src/migrate.js';
import { createClient } from 'redis';
import { createBalancesService } from '../src/balances/balancesService.js';
import { createSettlementsRouter } from '../src/balances/settlementsRoutes.js';
import { createExpensesService } from '../src/expenses/expensesService.js';
import { HttpError } from '../src/middleware/auth.js';
import { buildBalanceCacheKey, createBalanceCache, createRulesCache } from '../src/redis.js';
import { createRulesService } from '../src/rules/rulesService.js';

test('TC-EXP-05, 07, 08: boundary expense, cached balances and retry-safe settlement', {
  skip: !process.env.B19_DATABASE_URL,
  timeout: 60_000,
}, async (t) => {
  assert.ok(process.env.B19_REDIS_URL, 'B19_REDIS_URL must point to the test Redis instance');
  const connectionString = process.env.B19_DATABASE_URL;
  const schema = 'b19_exp_' + randomUUID().replaceAll('-', '');
  const admin = new pg.Pool({ connectionString });
  const pool = new pg.Pool({ connectionString, options: '-c search_path=' + schema });
  const redis = createClient({ url: process.env.B19_REDIS_URL, socket: { reconnectStrategy: false } });
  redis.on('error', (error) => t.diagnostic(error.message));
  const groupId = randomUUID();
  t.after(async () => {
    try {
      if (redis.isOpen) {
        try {
          if (redis.isReady) await redis.del(buildBalanceCacheKey(groupId));
        } finally {
          redis.destroy();
        }
      }
      await pool.end();
      await admin.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
    } finally {
      await admin.end();
    }
  });
  await admin.query('CREATE SCHEMA ' + schema);
  await runMigrations(pool);
  await redis.connect();

  const payer = randomUUID();
  const debtor = randomUUID();
  const outsider = randomUUID();
  const scoped = '/api/v1/groups/' + groupId;
  const groupAccess = {
    async requireMember(id, actor) {
      if (id !== groupId || ![payer, debtor].includes(actor.userId)) {
        throw new HttpError(403, 'Forbidden', 'Group membership is required');
      }
    },
  };
  await pool.query("UPDATE rules SET max_expense_amount_cents = 50000 WHERE scope = 'GLOBAL'");
  const balanceCache = createBalanceCache(redis);
  const rulesService = createRulesService({ pool, cache: createRulesCache(null) });
  const app = createApp({
    rulesService,
    groupAccess,
    expensesService: createExpensesService({ pool, rulesService, balanceCache }),
    balancesService: createBalancesService({ pool, balanceCache }),
    settlementsRouter: createSettlementsRouter({ pool, balanceCache, groupAccess }),
  });
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise((resolve, reject) => server.close((err) => err ? reject(err) : resolve())));
  await once(server, 'listening');

  function request(path, { user = debtor, method = 'GET', body, key } = {}) {
    return fetch('http://127.0.0.1:' + server.address().port + scoped + path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(user ? { 'X-User-Id': user } : {}),
        ...(key ? { 'Idempotency-Key': key } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }

  const expense = {
    title: 'Dinner',
    splitType: 'EQUAL',
    participants: [{ userId: payer }, { userId: debtor }],
  };
  const postExpense = (amount) =>
    request('/expenses', { method: 'POST', user: payer, body: { ...expense, amount } });
  assert.equal((await postExpense('500.01')).status, 400);
  const created = await postExpense('500.00');
  assert.equal(created.status, 201);
  const saved = await created.json();
  assert.equal(saved.amount, 500);
  assert.deepEqual(saved.splits.map(({ share }) => share), [250, 250]);

  const debt = { fromUserId: debtor, toUserId: payer, amount: 250 };
  const before = await (await request('/balances')).json();
  assert.deepEqual(before.simplifiedDebts, [debt]);
  const cacheKey = buildBalanceCacheKey(groupId);
  assert.deepEqual(JSON.parse(await redis.get(cacheKey)), before);

  const key = randomUUID();
  function settle(amount, { user = payer, retryKey = key } = {}) {
    return request('/settlements', { method: 'POST', user, key: retryKey, body: { fromUserId: debtor, toUserId: payer, amount } });
  }
  assert.equal((await settle(250, { user: null })).status, 401);
  assert.equal((await settle(250, { user: outsider })).status, 403);
  assert.equal((await settle(250, { user: debtor })).status, 403, 'nobody clears their own debt');
  assert.equal((await settle(250, { retryKey: '' })).status, 400);
  assert.equal((await settle(250.01)).status, 409);

  const responses = await Promise.all([settle(250), settle(250)]);
  assert.deepEqual(responses.map(({ status }) => status).sort(), [200, 201]);
  const [first, second] = await Promise.all(responses.map((response) => response.json()));
  assert.deepEqual(first, second);
  assert.equal(first.amount, 250);
  assert.equal(first.fromUserId, debtor);
  assert.equal(first.toUserId, payer);
  assert.equal((await settle(249)).status, 409);
  assert.equal((await settle(250, { retryKey: randomUUID() })).status, 409);

  const persisted = await pool.query('SELECT amount_cents FROM settlements WHERE group_id = $1', [groupId]);
  assert.deepEqual(persisted.rows, [{ amount_cents: '25000' }]);
  assert.equal(await redis.get(cacheKey), null);
  const after = await (await request('/balances')).json();
  assert.deepEqual(after.simplifiedDebts, []);
  assert.equal(after.balances.length, 2);
  assert.ok(after.balances.every(({ netAmount }) => netAmount === 0));
  assert.deepEqual(JSON.parse(await redis.get(cacheKey)), after);
});
