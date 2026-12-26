import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import pg from 'pg';
import { createClient } from 'redis';
import { createApp } from '../src/app.js';
import { createSettlementsRouter, settlementCacheKey } from '../src/balances/settlementsRoutes.js';
import { runMigrations } from '../src/migrate.js';
import { createBalanceCache } from '../src/redis.js';
import { noGroupAccessCheck } from '../src/security/groupAccess.js';

test('settlement retries use Redis and survive eviction without a second payment', {
  skip: !process.env.B19_DATABASE_URL,
  timeout: 30000,
}, async (t) => {
  assert.ok(process.env.B19_REDIS_URL);
  const schema = 'settle_' + randomUUID().replaceAll('-', '');
  const pool = new pg.Pool({ connectionString: process.env.B19_DATABASE_URL, options: '-c search_path=' + schema });
  const redisClient = createClient({ url: process.env.B19_REDIS_URL, socket: { reconnectStrategy: false } });
  const [group, sender, recipient, key] = Array.from({ length: 4 }, () => randomUUID());
  const cacheKey = settlementCacheKey(group, sender, key);
  t.after(async () => {
    try {
      if (redisClient.isReady) await redisClient.del(cacheKey);
    } finally {
      if (redisClient.isOpen) redisClient.destroy();
      try {
        await pool.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
      } finally {
        await pool.end();
      }
    }
  });
  await pool.query('CREATE SCHEMA ' + schema);
  await runMigrations(pool);
  await redisClient.connect();
  await pool.query(
    `WITH bill AS (
       INSERT INTO expenses (group_id, paid_by, title, amount_cents)
       VALUES ($1, $2, 'Lunch', 5000) RETURNING id
     ) INSERT INTO expense_splits (expense_id, user_id, share_cents) SELECT id, $3, 5000 FROM bill`,
    [group, recipient, sender],
  );
  let connections = 0;
  const settlementsRouter = createSettlementsRouter({
    pool: { connect() { connections++; return pool.connect(); } },
    balanceCache: createBalanceCache(redisClient),
    groupAccess: noGroupAccessCheck,
    redisClient,
  });
  const server = createApp({ rulesService: {}, settlementsRouter }).listen(0, '127.0.0.1');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await once(server, 'listening');
  const pay = (amount = 50, toUserId = recipient) =>
    fetch(`http://127.0.0.1:${server.address().port}/api/v1/groups/${group}/settlements`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-User-Id': recipient, 'Idempotency-Key': key },
      body: JSON.stringify({ amount, fromUserId: sender, toUserId }),
    });
  const responses = await Promise.all([pay(), pay()]);
  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 201]);
  const receipt = await responses[0].json();
  assert.deepEqual(await responses[1].json(), receipt);
  assert.ok(await redisClient.ttl(cacheKey) > 0);
  const before = connections;
  assert.deepEqual(await (await pay()).json(), receipt);
  assert.equal((await pay(49)).status, 409);
  assert.equal((await pay(50, randomUUID())).status, 409);
  assert.equal(connections, before);
  await redisClient.del(cacheKey);
  assert.deepEqual(await (await pay()).json(), receipt);
  assert.equal(connections, before + 1);
  assert.equal((await pool.query('SELECT * FROM settlements')).rowCount, 1);
});
