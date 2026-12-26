import { randomBytes, randomInt } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertSafeTarget } from './stack-safety.mjs';

function buildRandomUser(label) {
  const tag = randomBytes(4).toString('hex');
  const digits = String(randomInt(100000000, 999999999));
  return {
    name: `CP1 ${label}`,
    email: `cp1-${label.toLowerCase()}-${tag}@example.com`,
    phone: `+919${digits}`,
    // Meets auth-service rules: 8+ chars and at least one number.
    password: `${randomBytes(8).toString('hex')}1`,
    dateOfBirth: '2000-01-15',
    region: 'IN',
    orgId: 'college-a',
  };
}

async function sendJson(fetchImpl, url, { method = 'GET', token = null, body = null } = {}) {
  const headers = { Accept: 'application/json' };
  if (body !== null) {
    headers['Content-Type'] = 'application/json';
  }
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetchImpl(url, {
    method,
    headers,
    body: body === null ? undefined : JSON.stringify(body),
  });

  const text = await res.text();
  let json = null;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
  }
  return { status: res.status, json, text };
}

function assertStatus(step, res, expectedStatus) {
  if (res.status !== expectedStatus) {
    const detail = res.json?.message || res.text || 'no response body';
    throw new Error(`${step} failed: expected HTTP ${expectedStatus}, got ${res.status} (${detail})`);
  }
}

export async function runCp1Flow({
  gatewayUrl = process.env.GATEWAY_URL || 'http://127.0.0.1:9080',
  userBCreatedAtOverride = process.env.USER_B_ACCOUNT_CREATED_AT || null,
  fetchImpl = globalThis.fetch,
  log = console.log,
} = {}) {
  const base = gatewayUrl.replace(/\/+$/, '');
  const userA = buildRandomUser('Owner');
  const userB = buildRandomUser('Member');

  // Step 1: Register User A and User B via APISIX.
  const regA = await sendJson(fetchImpl, `${base}/api/v1/auth/register`, { method: 'POST', body: userA });
  assertStatus('Step 1a (register User A)', regA, 201);
  const regB = await sendJson(fetchImpl, `${base}/api/v1/auth/register`, { method: 'POST', body: userB });
  assertStatus('Step 1b (register User B)', regB, 201);
  log('[PASS] Step 1: registered User A and User B');

  // Step 2: Login User A and User B via APISIX.
  const loginA = await sendJson(fetchImpl, `${base}/api/v1/auth/login`, {
    method: 'POST',
    body: { email: userA.email, password: userA.password },
  });
  assertStatus('Step 2a (login User A)', loginA, 200);
  const loginB = await sendJson(fetchImpl, `${base}/api/v1/auth/login`, {
    method: 'POST',
    body: { email: userB.email, password: userB.password },
  });
  assertStatus('Step 2b (login User B)', loginB, 200);

  const tokenA = loginA.json?.accessToken;
  const tokenB = loginB.json?.accessToken;
  const userBCreatedAt = userBCreatedAtOverride || loginB.json?.user?.createdAt || regB.json?.user?.createdAt;
  if (!tokenA || !tokenB || !userBCreatedAt) {
    throw new Error('Step 2 failed: missing accessToken or user.createdAt in login response');
  }
  log('[PASS] Step 2: logged in User A and User B');

  // Step 3: Create a group as User A via APISIX.
  const groupRes = await sendJson(fetchImpl, `${base}/api/groups`, {
    method: 'POST',
    token: tokenA,
    body: { name: 'CP1 Test Group', description: 'Checkpoint CP1 smoke test' },
  });
  assertStatus('Step 3 (create group)', groupRes, 201);
  const groupId = groupRes.json?.id;
  if (!groupId) {
    throw new Error('Step 3 failed: missing group id in response');
  }
  log('[PASS] Step 3: created group', { groupId });

  // Step 4: Create a LINK invite as User A via APISIX.
  const inviteRes = await sendJson(fetchImpl, `${base}/api/groups/${groupId}/invites`, {
    method: 'POST',
    token: tokenA,
    body: { channel: 'LINK' },
  });
  assertStatus('Step 4 (create invite)', inviteRes, 201);
  const inviteToken = inviteRes.json?.token || inviteRes.json?.id;
  if (!inviteToken) {
    throw new Error('Step 4 failed: missing invite token or id in response');
  }
  log('[PASS] Step 4: created group invite', { inviteId: inviteRes.json?.id || null });

  // Step 5: Accept the invite as User B via APISIX.
  const acceptRes = await sendJson(fetchImpl, `${base}/api/invites/${inviteToken}/accept`, {
    method: 'POST',
    token: tokenB,
    body: { userAccountCreatedAt: userBCreatedAt },
  });
  assertStatus('Step 5 (accept invite)', acceptRes, 200);
  if (acceptRes.json?.status !== 'ACCEPTED') {
    throw new Error(`Step 5 failed: expected status ACCEPTED, got ${acceptRes.json?.status}`);
  }
  log('[PASS] Step 5: accepted invite as User B');

  return { groupId, inviteId: inviteRes.json?.id || null, status: acceptRes.json.status };
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  assertSafeTarget(process.env.GATEWAY_URL || 'http://127.0.0.1:9080');
  runCp1Flow().catch((err) => {
    console.error('[FAIL] CP1 flow stopped:', err.message);
    process.exit(1);
  });
}
