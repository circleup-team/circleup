import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../src/app.js';

const USER_ID = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const ADMIN_ID = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';

describe('expense-service REST API', () => {
  let server;
  let baseUrl;
  let lastCall;

  before(async () => {
    const fakeRulesService = {
      async listRules() {
        return {
          items: [
            {
              id: '11111111-1111-1111-1111-111111111111',
              scope: 'GLOBAL',
              scopeId: 'GLOBAL',
              expensesEnabled: true,
              maxExpenseAmountCents: 10000000,
              maxParticipantsPerExpense: 50,
              updatedBy: null,
              updatedAt: '2026-12-21T00:00:00.000Z',
            },
          ],
          total: 1,
        };
      },
      async getEffectiveRules(orgId, region) {
        lastCall = { orgId, region };
        return {
          expensesEnabled: true,
          maxExpenseAmountCents: region === 'IN' ? 500000 : 10000000,
          maxParticipantsPerExpense: 50,
        };
      },
      async updateRules(actorId, scope, scopeId, values) {
        lastCall = { actorId, scope, scopeId, values };
        return {
          id: '22222222-2222-2222-2222-222222222222',
          scope,
          scopeId,
          ...values,
          updatedBy: actorId,
          updatedAt: '2026-12-21T00:00:00.000Z',
        };
      },
    };

    const app = createApp({ rulesService: fakeRulesService });
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  it('serves public health endpoints', async () => {
    for (const path of ['/health', '/actuator/health']) {
      const res = await fetch(`${baseUrl}${path}`);
      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), { status: 'UP', service: 'expense-service' });
    }
  });

  it('rejects unauthenticated and invalid X-User-Id requests in ApiError format', async () => {
    const missing = await fetch(`${baseUrl}/api/v1/expense/rules/effective`);
    assert.equal(missing.status, 401);
    const missingBody = await missing.json();
    assert.equal(missingBody.status, 401);
    assert.equal(missingBody.error, 'Unauthorized');
    assert.equal(missingBody.path, '/api/v1/expense/rules/effective');
    assert.ok(missingBody.timestamp);

    const invalid = await fetch(`${baseUrl}/api/v1/expense/rules/effective`, {
      headers: { 'X-User-Id': 'not-a-uuid' },
    });
    assert.equal(invalid.status, 401);
  });

  it('returns effective rules for authenticated users using gateway headers', async () => {
    const res = await fetch(`${baseUrl}/api/v1/expense/rules/effective`, {
      headers: {
        'X-User-Id': USER_ID,
        'X-User-Role': 'USER',
        'X-User-Region': 'IN',
        'X-User-Org': 'college-a',
      },
    });
    assert.equal(res.status, 200);
    assert.deepEqual(lastCall, { orgId: 'college-a', region: 'IN' });
    assert.equal((await res.json()).maxExpenseAmountCents, 500000);
  });

  it('restricts admin endpoints to ADMIN role', async () => {
    const forbidden = await fetch(`${baseUrl}/api/v1/admin/expense/rules`, {
      headers: { 'X-User-Id': USER_ID, 'X-User-Role': 'USER' },
    });
    assert.equal(forbidden.status, 403);

    const ok = await fetch(`${baseUrl}/api/v1/admin/expense/rules`, {
      headers: { 'X-User-Id': ADMIN_ID, 'X-User-Role': 'ADMIN' },
    });
    assert.equal(ok.status, 200);
    const body = await ok.json();
    assert.equal(body.total, 1);
    assert.equal(body.items[0].scope, 'GLOBAL');
  });

  it('validates and updates rules for ADMIN role', async () => {
    const badScope = await fetch(`${baseUrl}/api/v1/admin/expense/rules/GLOBAL/WRONG`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-User-Id': ADMIN_ID,
        'X-User-Role': 'ADMIN',
      },
      body: JSON.stringify({
        expensesEnabled: true,
        maxExpenseAmountCents: 100000,
        maxParticipantsPerExpense: 10,
      }),
    });
    assert.equal(badScope.status, 400);

    const badBody = await fetch(`${baseUrl}/api/v1/admin/expense/rules/REGION/IN`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-User-Id': ADMIN_ID,
        'X-User-Role': 'ADMIN',
      },
      body: JSON.stringify({ maxParticipantsPerExpense: 1 }),
    });
    assert.equal(badBody.status, 400);
    const badJson = await badBody.json();
    assert.equal(badJson.fieldErrors[0].field, 'maxParticipantsPerExpense');

    const ok = await fetch(`${baseUrl}/api/v1/admin/expense/rules/REGION/IN`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-User-Id': ADMIN_ID,
        'X-User-Role': 'ADMIN',
      },
      body: JSON.stringify({ maxExpenseAmountCents: 250000 }),
    });
    assert.equal(ok.status, 200);
    const updated = await ok.json();
    assert.equal(updated.scope, 'REGION');
    assert.equal(updated.scopeId, 'IN');
    assert.equal(updated.maxExpenseAmountCents, 250000);
    assert.equal(updated.updatedBy, ADMIN_ID);
  });

  it('returns 404 in ApiError format for unknown routes', async () => {
    const res = await fetch(`${baseUrl}/api/v1/does-not-exist`);
    assert.equal(res.status, 404);
    const body = await res.json();
    assert.equal(body.status, 404);
    assert.equal(body.error, 'Not Found');
  });
});
