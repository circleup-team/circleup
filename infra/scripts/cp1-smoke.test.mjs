import assert from 'node:assert/strict';
import http from 'node:http';
import { describe, it } from 'node:test';
import { runCp1Flow } from './cp1-smoke.mjs';

const GROUP_ID = '11111111-1111-1111-1111-111111111111';
const INVITE_ID = '22222222-2222-2222-2222-222222222222';
const INVITE_TOKEN = 'cp1-test-token';
const CREATED_AT = '2026-12-21T10:00:00Z';

async function readJson(req) {
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
  }
  return raw ? JSON.parse(raw) : null;
}

describe('runCp1Flow', () => {
  it('completes register -> login -> create group -> invite -> accept via gateway', async () => {
    const calls = [];
    const server = http.createServer(async (req, res) => {
      const body = await readJson(req);
      calls.push({ method: req.method, url: req.url, auth: req.headers.authorization || null, body });

      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/api/v1/auth/register') {
        const isOwner = body.name === 'CP1 Owner';
        res.statusCode = 201;
        res.end(JSON.stringify({
          accessToken: isOwner ? 'tok-a' : 'tok-b',
          user: { id: isOwner ? 'user-a' : 'user-b', createdAt: CREATED_AT },
        }));
        return;
      }
      if (req.url === '/api/v1/auth/login') {
        const isOwner = body.email.includes('owner');
        res.statusCode = 200;
        res.end(JSON.stringify({
          accessToken: isOwner ? 'tok-a' : 'tok-b',
          user: { id: isOwner ? 'user-a' : 'user-b', createdAt: CREATED_AT },
        }));
        return;
      }
      if (req.url === '/api/groups') {
        res.statusCode = 201;
        res.end(JSON.stringify({ id: GROUP_ID, name: body.name }));
        return;
      }
      if (req.url === `/api/groups/${GROUP_ID}/invites`) {
        res.statusCode = 201;
        res.end(JSON.stringify({ id: INVITE_ID, token: INVITE_TOKEN, status: 'PENDING' }));
        return;
      }
      if (req.url === `/api/invites/${INVITE_TOKEN}/accept`) {
        res.statusCode = 200;
        res.end(JSON.stringify({ id: INVITE_ID, status: 'ACCEPTED' }));
        return;
      }
      res.statusCode = 404;
      res.end(JSON.stringify({ message: 'Not found' }));
    });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const gatewayUrl = `http://127.0.0.1:${server.address().port}`;
    try {
      const result = await runCp1Flow({ gatewayUrl, log() {} });
      assert.deepEqual(result, { groupId: GROUP_ID, inviteId: INVITE_ID, status: 'ACCEPTED' });
      assert.equal(calls.length, 7);
      assert.equal(calls[4].auth, 'Bearer tok-a');
      assert.equal(calls[5].auth, 'Bearer tok-a');
      assert.deepEqual(calls[5].body, { channel: 'LINK' });
      assert.equal(calls[6].auth, 'Bearer tok-b');
      assert.deepEqual(calls[6].body, { userAccountCreatedAt: CREATED_AT });
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('uses userBCreatedAtOverride when provided for min-account-age testing', async () => {
    const olderCreatedAt = '2026-12-18T00:00:00Z';
    let acceptBody = null;
    const server = http.createServer(async (req, res) => {
      const body = await readJson(req);
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/api/v1/auth/register') {
        res.statusCode = 201;
        res.end(JSON.stringify({ accessToken: 'tok', user: { createdAt: CREATED_AT } }));
        return;
      }
      if (req.url === '/api/v1/auth/login') {
        res.statusCode = 200;
        res.end(JSON.stringify({ accessToken: 'tok', user: { createdAt: CREATED_AT } }));
        return;
      }
      if (req.url === '/api/groups') {
        res.statusCode = 201;
        res.end(JSON.stringify({ id: GROUP_ID }));
        return;
      }
      if (req.url === `/api/groups/${GROUP_ID}/invites`) {
        res.statusCode = 201;
        res.end(JSON.stringify({ id: INVITE_ID, token: INVITE_TOKEN, status: 'PENDING' }));
        return;
      }
      if (req.url === `/api/invites/${INVITE_TOKEN}/accept`) {
        acceptBody = body;
        res.statusCode = 200;
        res.end(JSON.stringify({ id: INVITE_ID, status: 'ACCEPTED' }));
        return;
      }
      res.statusCode = 404;
      res.end(JSON.stringify({ message: 'Not found' }));
    });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const gatewayUrl = `http://127.0.0.1:${server.address().port}`;
    try {
      await runCp1Flow({ gatewayUrl, userBCreatedAtOverride: olderCreatedAt, log() {} });
      assert.deepEqual(acceptBody, { userAccountCreatedAt: olderCreatedAt });
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('fails cleanly with the step name when gateway returns 404', async () => {
    const server = http.createServer(async (req, res) => {
      await readJson(req);
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/api/v1/auth/register') {
        res.statusCode = 201;
        res.end(JSON.stringify({ accessToken: 'tok', user: { createdAt: CREATED_AT } }));
        return;
      }
      if (req.url === '/api/v1/auth/login') {
        res.statusCode = 200;
        res.end(JSON.stringify({ accessToken: 'tok', user: { createdAt: CREATED_AT } }));
        return;
      }
      res.statusCode = 404;
      res.end(JSON.stringify({ message: 'No route matched' }));
    });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const gatewayUrl = `http://127.0.0.1:${server.address().port}`;
    try {
      await assert.rejects(
        () => runCp1Flow({ gatewayUrl, log() {} }),
        /Step 3 \(create group\) failed: expected HTTP 201, got 404/
      );
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
