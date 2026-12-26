import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../src/app.js';
import { GroupServiceUnavailableError } from '../src/grpc/groupClient.js';
import { createGroupAccess } from '../src/security/groupAccess.js';

const GROUP_ID = '11111111-1111-1111-1111-111111111111';
const EXPENSE_ID = '22222222-2222-2222-2222-222222222222';
const MEMBER = '33333333-3333-3333-3333-333333333333';
const OUTSIDER = '55555555-5555-5555-5555-555555555555';
const GROUP_ADMIN = '77777777-7777-7777-7777-777777777777';
const OWNER = '88888888-8888-8888-8888-888888888888';
const DOWN = '66666666-6666-6666-6666-666666666666';

describe('expense-service checks group membership through Group Service', () => {
  let server;
  let baseUrl;
  const calls = [];
  let trustGateway = true;

  before(async () => {
    const expense = { id: EXPENSE_ID, groupId: GROUP_ID, title: 'Snacks', amount: 10 };
    const expensesService = {
      previewSplit() {
        calls.push('previewSplit');
        return { amount: 10, splits: [] };
      },
      async createExpense() {
        calls.push('createExpense');
        return { expense, created: true };
      },
      async listGroupExpenses() {
        calls.push('listGroupExpenses');
        return { items: [expense], total: 1 };
      },
      async getExpense() {
        return { ...expense, paidBy: MEMBER };
      },
      async updateExpense() {
        calls.push('updateExpense');
        return expense;
      },
      async cancelExpense(id, actor, { isAdmin }) {
        calls.push(isAdmin ? 'cancelExpense as admin' : 'cancelExpense');
        return { ...expense, status: 'CANCELLED' };
      },
    };
    const balancesService = {
      async getGroupBalances() {
        calls.push('getGroupBalances');
        return { groupId: GROUP_ID, balances: [], transfers: [] };
      },
    };
    const groupClient = {
      async memberRole(groupId, userId) {
        if (userId === DOWN) throw new GroupServiceUnavailableError('IsMember', new Error('UNAVAILABLE'));
        return (groupId === GROUP_ID && { [MEMBER]: 'MEMBER', [GROUP_ADMIN]: 'ADMIN', [OWNER]: 'OWNER' }[userId]) || null;
      },
    };

    const app = createApp({
      rulesService: {},
      expensesService,
      balancesService,
      gatewayTrust: () => trustGateway,
      groupAccess: createGroupAccess(groupClient),
    });
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  async function send(method, path, userId, { role = 'USER', body } = {}) {
    calls.length = 0;
    const headers = { 'X-User-Id': userId, 'X-User-Role': role };
    if (body) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${baseUrl}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, json: await res.json() };
  }

  const newExpense = {
    title: 'Snacks',
    amount: 10,
    splitType: 'EQUAL',
    participants: [{ userId: MEMBER }],
  };

  it('lets a member add, list and read expenses and balances', async () => {
    assert.equal((await send('POST', `/api/v1/groups/${GROUP_ID}/expenses`, MEMBER, { body: newExpense })).status, 201);
    assert.equal((await send('GET', `/api/v1/groups/${GROUP_ID}/expenses`, MEMBER)).status, 200);
    assert.equal((await send('GET', `/api/v1/expenses/${EXPENSE_ID}`, MEMBER)).status, 200);
    assert.equal((await send('GET', `/api/v1/groups/${GROUP_ID}/balances`, MEMBER)).status, 200);
  });

  it('refuses an outsider on every group-scoped route before touching data', async () => {
    const routes = [
      ['POST', `/api/v1/groups/${GROUP_ID}/expenses`, newExpense],
      ['GET', `/api/v1/groups/${GROUP_ID}/expenses`],
      ['GET', `/api/v1/expenses/${EXPENSE_ID}`],
      ['DELETE', `/api/v1/expenses/${EXPENSE_ID}`],
      ['GET', `/api/v1/groups/${GROUP_ID}/balances`],
    ];
    for (const [method, path, body] of routes) {
      const res = await send(method, path, OUTSIDER, { body });
      assert.equal(res.status, 403, `${method} ${path} -> ${res.status} ${JSON.stringify(res.json)}`);
      assert.match(res.json.message, /not a member/);
      assert.deepEqual(calls, [], `${method} ${path} reached the service: ${calls}`);
    }
  });

  it('keeps the split preview open to any signed-in user (it reads no group data)', async () => {
    const res = await send('POST', '/api/v1/expenses/preview-split', OUTSIDER, { body: newExpense });
    assert.equal(res.status, 200);
  });

  it('tells the service whether an admin or the owner of the group deletes an expense', async () => {
    for (const [userId, call] of [[MEMBER, 'cancelExpense'], [GROUP_ADMIN, 'cancelExpense as admin'], [OWNER, 'cancelExpense as admin']]) {
      assert.equal((await send('DELETE', `/api/v1/expenses/${EXPENSE_ID}?remove=true`, userId)).status, 200);
      assert.deepEqual(calls, [call]);
    }
  });

  it('lets a platform admin delete an expense of another group, but not edit it or read the group', async () => {
    assert.equal((await send('DELETE', `/api/v1/expenses/${EXPENSE_ID}`, OUTSIDER, { role: 'ADMIN' })).status, 200);
    assert.deepEqual(calls, ['cancelExpense as admin']);
    assert.equal((await send('PUT', `/api/v1/expenses/${EXPENSE_ID}`, OUTSIDER, { role: 'ADMIN', body: newExpense })).status, 403);
    assert.equal((await send('GET', `/api/v1/groups/${GROUP_ID}/balances`, OUTSIDER, { role: 'ADMIN' })).status, 403);
  });

  it('rejects non-member payer or participant on create and edit', async () => {
    const badPayer = await send('POST', `/api/v1/groups/${GROUP_ID}/expenses`, MEMBER, {
      body: { ...newExpense, paidBy: OUTSIDER },
    });
    assert.equal(badPayer.status, 400);
    assert.match(badPayer.json.message, /payer/i);
    assert.deepEqual(calls, []);

    const badParticipant = await send('POST', `/api/v1/groups/${GROUP_ID}/expenses`, MEMBER, {
      body: { ...newExpense, participants: [{ userId: MEMBER }, { userId: OUTSIDER }] },
    });
    assert.equal(badParticipant.status, 400);
    assert.match(badParticipant.json.message, /participant/i);
    assert.deepEqual(calls, []);

    const badEditParticipant = await send('PUT', `/api/v1/expenses/${EXPENSE_ID}`, MEMBER, {
      body: { ...newExpense, participants: [{ userId: OUTSIDER }] },
    });
    assert.equal(badEditParticipant.status, 400);
    assert.match(badEditParticipant.json.message, /participant/i);
    assert.deepEqual(calls, []);
  });

  it('answers 503 when Group Service is down', async () => {
    const res = await send('GET', `/api/v1/groups/${GROUP_ID}/expenses`, DOWN);
    assert.equal(res.status, 503);
    assert.deepEqual(calls, []);
  });

  it('rejects identity headers that did not come through APISIX', async () => {
    trustGateway = false;
    try {
      const res = await send('GET', `/api/v1/groups/${GROUP_ID}/expenses`, MEMBER);
      assert.equal(res.status, 401);
      assert.deepEqual(calls, []);
    } finally {
      trustGateway = true;
    }
  });
});
