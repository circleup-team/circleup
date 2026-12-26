import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../src/app.js';
import { createBalancesService } from '../src/balances/balancesService.js';
import { buildBalanceCacheKey } from '../src/redis.js';

const GROUP_ID = '11111111-1111-1111-1111-111111111111';
const U1 = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const U2 = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const U3 = 'cccccccc-cccc-cccc-cccc-cccccccccccc';

describe('buildBalanceCacheKey', () => {
  it('matches circleup:expense:balances:<groupId>', () => {
    assert.equal(buildBalanceCacheKey(GROUP_ID), `circleup:expense:balances:${GROUP_ID}`);
  });
});

describe('expense-service balances REST API', () => {
  let server;
  let baseUrl;
  let dbQueries = 0;
  const cacheStore = new Map();

  before(async () => {
    const fakePool = {
      async query(sql) {
        dbQueries += 1;
        if (sql.includes('FROM expenses')) {
          return { rows: [{ id: 'e1', paid_by: U1, amount_cents: '10000', status: 'OPEN' }] };
        }
        if (sql.includes('FROM expense_splits')) {
          return {
            rows: [
              { expense_id: 'e1', user_id: U1, share_cents: '3334' },
              { expense_id: 'e1', user_id: U2, share_cents: '3333' },
              { expense_id: 'e1', user_id: U3, share_cents: '3333' },
            ],
          };
        }
        if (sql.includes('FROM settlements')) {
          return { rows: [] };
        }
        return { rows: [] };
      },
    };

    const balanceCache = {
      async get(gid) { return cacheStore.get(gid) || null; },
      async set(gid, val) { cacheStore.set(gid, val); },
      async invalidate(gid) { cacheStore.delete(gid); },
    };

    const balancesService = createBalancesService({ pool: fakePool, balanceCache });
    const app = createApp({ rulesService: {}, balancesService });
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  const authHeaders = {
    'X-User-Id': U1,
    'X-User-Role': 'USER',
  };

  it('requires authentication and validates groupId UUID', async () => {
    const unauth = await fetch(`${baseUrl}/api/v1/groups/${GROUP_ID}/balances`);
    assert.equal(unauth.status, 401);

    const badId = await fetch(`${baseUrl}/api/v1/groups/bad-uuid/balances`, { headers: authHeaders });
    assert.equal(badId.status, 400);
  });

  it('returns net balances + simplified debts in rupees and uses Redis cache', async () => {
    const res1 = await fetch(`${baseUrl}/api/v1/groups/${GROUP_ID}/balances`, { headers: authHeaders });
    assert.equal(res1.status, 200);
    const body1 = await res1.json();
    assert.equal(body1.groupId, GROUP_ID);
    assert.equal(body1.currency, 'INR');
    assert.deepEqual(body1.balances, [
      { userId: U1, netAmount: 66.66 },
      { userId: U2, netAmount: -33.33 },
      { userId: U3, netAmount: -33.33 },
    ]);
    assert.deepEqual(body1.simplifiedDebts, [
      { fromUserId: U2, toUserId: U1, amount: 33.33 },
      { fromUserId: U3, toUserId: U1, amount: 33.33 },
    ]);

    const queriesAfterFirst = dbQueries;
    const res2 = await fetch(`${baseUrl}/api/v1/groups/${GROUP_ID}/balances`, { headers: authHeaders });
    assert.equal(res2.status, 200);
    assert.equal(dbQueries, queriesAfterFirst);
    assert.deepEqual(await res2.json(), body1);
  });

  it('refuses to combine balances across mixed currencies', async () => {
    const mixedPool = {
      async query(sql) {
        if (sql.includes('FROM expenses')) {
          return {
            rows: [
              { id: 'e1', paid_by: U1, amount_cents: '10000', currency: 'INR', status: 'OPEN' },
              { id: 'e2', paid_by: U2, amount_cents: '5000', currency: 'USD', status: 'OPEN' },
            ],
          };
        }
        return { rows: [] };
      },
    };
    const svc = createBalancesService({ pool: mixedPool });
    await assert.rejects(
      () => svc.getGroupBalances(GROUP_ID),
      (err) => err.status === 409 && /mixed currencies/i.test(err.message)
    );
  });
});
