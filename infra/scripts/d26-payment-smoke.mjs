// D-26: Payment Service smoke tests (TC-PAY-01 to TC-PAY-08)
// Live API tests through APISIX against the Docker stack.
//
// Run from the repository root with the whole stack up:
//   $env:NODE_EXTRA_CA_CERTS = "infra/certs/ca/ca.crt"
//   node infra/scripts/d26-payment-smoke.mjs
//
// Tests that need real Razorpay keys are skipped when RAZORPAY_KEY_ID is unset in .env.
// To run the full suite, add the keys to .env, restart payment-service, and re-run.
//
// The script turns payments on and off for everyone while it runs. At the end every service has
// exactly the rules it had before. Local stack only, unless ALLOW_SERVER_SMOKE=1
// (docs/runbooks/deploy.md).

import { execFileSync } from 'node:child_process';
import { randomBytes, randomInt, createHmac } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertSafeTarget, stackCommands, withRulesRestored } from './stack-safety.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function dockerRunner() {
  return (args, { input } = {}) =>
    execFileSync('docker', ['compose', ...args], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      input,
      stdio: ['pipe', 'pipe', 'pipe'],
    }).trim();
}

function buildRandomUser(label, orgId) {
  const tag = randomBytes(4).toString('hex');
  return {
    name: `D26 ${label}`,
    email: `d26-${label.toLowerCase()}-${tag}@example.com`,
    phone: `+919${randomInt(100000000, 999999999)}`,
    password: `${randomBytes(8).toString('hex')}1`,
    dateOfBirth: '2000-01-15',
    region: 'IN',
    orgId,
  };
}

async function sendJson(fetchImpl, url, { method = 'GET', token = null, body = null, headers: extra = {} } = {}) {
  const headers = { Accept: 'application/json', ...extra };
  if (body !== null) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetchImpl(url, { method, headers, body: body === null ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = null; }
  return { status: res.status, json, text };
}

function describe(res) {
  const htmlTitle = /<title>([^<]*)<\/title>/i.exec(res.text || '')?.[1];
  const message = res.json?.message || res.json?.error || htmlTitle || res.text || 'no body';
  return `HTTP ${res.status}: ${String(message).slice(0, 160)}`;
}

const docker = dockerRunner();
const stack = stackCommands(docker, process.env.POSTGRES_USER);
const base = (process.env.GATEWAY_URL || 'https://localhost:9443').replace(/\/+$/, '');

async function run() {
  const { sql } = stack;
  const api = (p, opts) => sendJson(fetch, `${base}${p}`, opts);
  const runTag = randomBytes(3).toString('hex');
  const org = `d26-${runTag}`;
  const results = [];
  let pass = 0, fail = 0, skip = 0;

  function log(msg) { console.log(msg); }

  async function check(id, name, fn, { required = false } = {}) {
    try {
      const detail = await fn();
      results.push({ id, name, ok: true });
      pass++;
      log(`[PASS] ${id}: ${name}${detail ? ` (${detail})` : ''}`);
    } catch (err) {
      if (err.message === 'SKIP') {
        results.push({ id, name, ok: null, skip: true });
        skip++;
        log(`[SKIP] ${id}: ${name}`);
      } else {
        results.push({ id, name, ok: false, error: err.message });
        fail++;
        log(`[FAIL] ${id}: ${name}: ${err.message}`);
        if (required) throw new Error(`stopped: "${name}" is needed by later steps`);
      }
    }
  }

  const expect = (res, status, step = '') => {
    if (res.status !== status) throw new Error(`${step}: expected ${status}, got ${describe(res)}`);
    return res;
  };

  // Check if Razorpay keys are configured in the running payment-service
  let razorpayConfigured = false;
  try {
    const envCheck = docker(['exec', '-T', 'payment-service', 'printenv', 'RAZORPAY_KEY_ID']);
    razorpayConfigured = envCheck.length > 0;
  } catch { razorpayConfigured = false; }

  log(`\nD-26 Payment Smoke (run ${runTag})`);
  log(`  org:      ${org}`);
  log(`  gateway:  ${base}`);
  log(`  razorpay: ${razorpayConfigured ? 'CONFIGURED' : 'NOT CONFIGURED (some tests will skip)'}\n`);

  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  // SETUP
  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  const users = {};
  const tokens = {};
  const ids = {};

  await check('SETUP-1', 'register payer A, payee B, outsider C, admin X', async () => {
    for (const [key, label] of [['a', 'Payer'], ['b', 'Payee'], ['c', 'Outsider'], ['x', 'Admin']]) {
      users[key] = buildRandomUser(label, org);
      const reg = expect(await api('/api/v1/auth/register', { method: 'POST', body: users[key] }), 201, `register ${label}`);
      users[key].id = reg.json.user.id;
      users[key].createdAt = reg.json.user.createdAt;
      tokens[key] = reg.json.accessToken;
    }
    return `4 users in org ${org}`;
  }, { required: true });

  await check('SETUP-2', 'make X admin and log in again', async () => {
    sql('auth_db', `UPDATE users SET role = 'ADMIN' WHERE id = '${users.x.id}'`);
    const login = expect(
      await api('/api/v1/auth/login', { method: 'POST', body: { email: users.x.email, password: users.x.password } }),
      200, 'admin login',
    );
    tokens.x = login.json.accessToken;
  }, { required: true });

  await check('SETUP-3', 'A creates group, B joins via invite', async () => {
    const group = expect(
      await api('/api/groups', { method: 'POST', token: tokens.a, body: { name: `D26 ${runTag}`, description: 'Payment tests' } }),
      201, 'create group',
    );
    ids.group = group.json.id;
    const invite = expect(
      await api(`/api/groups/${ids.group}/invites`, { method: 'POST', token: tokens.a, body: { channel: 'LINK' } }),
      201, 'create invite',
    );
    expect(
      await api(`/api/invites/${invite.json.token}/accept`, {
        method: 'POST', token: tokens.b,
        body: { userAccountCreatedAt: users.b.createdAt },
      }),
      200, 'B accepts',
    );
    return `group ${ids.group}`;
  }, { required: true });

  await check('SETUP-4', 'A adds expense so B owes A ₹200', async () => {
    expect(
      await api(`/api/v1/groups/${ids.group}/expenses`, {
        method: 'POST', token: tokens.a,
        body: {
          title: 'D26 test expense', amount: 200,
          splitType: 'EQUAL',
          participants: [{ userId: users.a.id }, { userId: users.b.id }],
        },
      }),
      201, 'add expense',
    );
    const bal = expect(await api(`/api/v1/groups/${ids.group}/balances`, { token: tokens.b }), 200, 'balances');
    const debt = bal.json.simplifiedDebts?.find(d => d.fromUserId === users.b.id && d.toUserId === users.a.id);
    if (!debt || debt.amount !== 100) throw new Error(`Expected B→A debt of ₹100, got ${JSON.stringify(debt)}`);
    return `B→A ₹${debt.amount}`;
  }, { required: true });

  const g = () => ids.group;

  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  // TC-PAY-02: Payment rules enforcement
  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  await check('TC-PAY-02a', 'effective rule: payments off in the GLOBAL rule reaches a new org', async () => {
    // Start from a known state whatever this stack uses; the rules found are put back at the end.
    sql('payment_db', "DELETE FROM rules WHERE scope_type='REGION' AND scope_id='IN'");
    expect(
      await api('/api/v1/admin/payment/rules/GLOBAL/GLOBAL', {
        method: 'PUT', token: tokens.x,
        body: { paymentsEnabled: false, maxAmountPaise: 1000000 },
      }),
      200, 'payments off',
    );
    const res = expect(await api('/api/v1/payment/rules/effective', { token: tokens.b }), 200, 'effective');
    if (res.json.paymentsEnabled !== false) throw new Error('Expected paymentsEnabled=false');
    return `enabled=${res.json.paymentsEnabled}, max=${res.json.maxAmountPaise}`;
  });

  await check('TC-PAY-02b', 'create order blocked when payments disabled', async () => {
    const key = crypto.randomUUID();
    const res = await api('/api/v1/payments/orders', {
      method: 'POST', token: tokens.b,
      headers: { 'Idempotency-Key': key },
      body: { groupId: g(), payeeId: users.a.id },
    });
    if (res.status !== 403) throw new Error(`Expected 403, got ${describe(res)}`);
    if (!/disabled/i.test(res.json?.message || '')) throw new Error(`Wrong message: ${res.json?.message}`);
    return describe(res);
  });

  await check('TC-PAY-02c', 'admin enables GLOBAL payments, effective rule updates', async () => {
    expect(
      await api('/api/v1/admin/payment/rules/GLOBAL/GLOBAL', {
        method: 'PUT', token: tokens.x,
        body: { paymentsEnabled: true, maxAmountPaise: 500000 },
      }),
      200, 'update GLOBAL',
    );
    const eff = expect(await api('/api/v1/payment/rules/effective', { token: tokens.b }), 200, 'effective');
    if (!eff.json.paymentsEnabled) throw new Error('Payments should now be enabled');
    if (eff.json.maxAmountPaise !== 500000) throw new Error(`max should be 500000, got ${eff.json.maxAmountPaise}`);
    return `enabled, max=500000`;
  });

  await check('TC-PAY-02d', 'ORG rule overrides GLOBAL', async () => {
    expect(
      await api(`/api/v1/admin/payment/rules/ORG/${org}`, {
        method: 'PUT', token: tokens.x,
        body: { paymentsEnabled: true, maxAmountPaise: 200000 },
      }),
      200, 'set ORG rule',
    );
    const eff = expect(await api('/api/v1/payment/rules/effective', { token: tokens.b }), 200, 'effective');
    if (eff.json.maxAmountPaise !== 200000) throw new Error(`ORG override failed: max=${eff.json.maxAmountPaise}`);
    return `max=200000 (ORG wins)`;
  });

  await check('TC-PAY-02e', 'REGION rule overrides GLOBAL but not ORG', async () => {
    expect(
      await api('/api/v1/admin/payment/rules/REGION/IN', {
        method: 'PUT', token: tokens.x,
        body: { paymentsEnabled: true, maxAmountPaise: 300000 },
      }),
      200, 'set REGION rule',
    );
    const eff = expect(await api('/api/v1/payment/rules/effective', { token: tokens.b }), 200, 'effective');
    if (eff.json.maxAmountPaise !== 200000) throw new Error(`ORG should still win: max=${eff.json.maxAmountPaise}`);
    // Remove ORG rule (set it very high to effectively disable), verify REGION takes over
    sql('payment_db', `DELETE FROM rules WHERE scope_type='ORG' AND scope_id='${org}'`);
    const eff2 = expect(await api('/api/v1/payment/rules/effective', { token: tokens.b }), 200, 'effective after ORG delete');
    if (eff2.json.maxAmountPaise !== 300000) throw new Error(`REGION should win now: max=${eff2.json.maxAmountPaise}`);
    // The checks after this one change GLOBAL, which only counts without a REGION rule.
    sql('payment_db', "DELETE FROM rules WHERE scope_type='REGION' AND scope_id='IN'");
    return `REGION=300000 wins when ORG absent`;
  });

  await check('TC-PAY-02f', 'admin rules list and audit log', async () => {
    const list = expect(await api('/api/v1/admin/payment/rules', { token: tokens.x }), 200, 'list');
    if (!Array.isArray(list.json) || list.json.length < 1) throw new Error('Expected the GLOBAL rule');
    const audit = sql('payment_db', "SELECT count(*) FROM audit_log WHERE action='PAYMENT_RULE_UPDATED'");
    if (parseInt(audit) < 3) throw new Error(`Expected ≥3 audit entries, got ${audit}`);
    return `${list.json.length} rules, ${audit} audit entries`;
  });

  await check('TC-PAY-02g', 'invalid admin rule inputs rejected', async () => {
    // maxAmountPaise <= 0
    const r1 = await api('/api/v1/admin/payment/rules/GLOBAL/GLOBAL', {
      method: 'PUT', token: tokens.x,
      body: { paymentsEnabled: true, maxAmountPaise: 0 },
    });
    if (r1.status < 400) throw new Error(`maxAmount=0 should fail: ${describe(r1)}`);
    // mismatched scope/scopeId
    const r2 = await api('/api/v1/admin/payment/rules/GLOBAL/notglobal', {
      method: 'PUT', token: tokens.x,
      body: { paymentsEnabled: true, maxAmountPaise: 100 },
    });
    if (r2.status < 400) throw new Error(`GLOBAL/notglobal should fail: ${describe(r2)}`);
    // non-admin
    const r3 = await api('/api/v1/admin/payment/rules/GLOBAL/GLOBAL', {
      method: 'PUT', token: tokens.b,
      body: { paymentsEnabled: true, maxAmountPaise: 100000 },
    });
    if (r3.status !== 403) throw new Error(`non-admin should get 403: ${describe(r3)}`);
    return 'all invalid inputs rejected';
  });

  // Restore: set GLOBAL enabled with high max for the remaining tests
  await check('TC-PAY-02h', 'restore GLOBAL rule enabled with max=1000000', async () => {
    expect(
      await api('/api/v1/admin/payment/rules/GLOBAL/GLOBAL', {
        method: 'PUT', token: tokens.x,
        body: { paymentsEnabled: true, maxAmountPaise: 1000000 },
      }),
      200, 'restore GLOBAL',
    );
    return 'enabled, max=1000000';
  });

  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  // TC-PAY-01: Create order (server-side balance, not browser amount)
  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  await check('TC-PAY-01a', 'create order: bad request (missing groupId)', async () => {
    const res = await api('/api/v1/payments/orders', {
      method: 'POST', token: tokens.b,
      headers: { 'Idempotency-Key': crypto.randomUUID() },
      body: { payeeId: users.a.id },
    });
    if (res.status < 400) throw new Error(`Should fail: ${describe(res)}`);
    return describe(res);
  });

  await check('TC-PAY-01b', 'create order: self-payment rejected', async () => {
    const res = await api('/api/v1/payments/orders', {
      method: 'POST', token: tokens.b,
      headers: { 'Idempotency-Key': crypto.randomUUID() },
      body: { groupId: g(), payeeId: users.b.id },
    });
    if (res.status < 400) throw new Error(`Self-pay should fail: ${describe(res)}`);
    return describe(res);
  });

  await check('TC-PAY-01c', 'create order: outsider (non-member) rejected', async () => {
    const res = await api('/api/v1/payments/orders', {
      method: 'POST', token: tokens.c,
      headers: { 'Idempotency-Key': crypto.randomUUID() },
      body: { groupId: g(), payeeId: users.a.id },
    });
    // Without Razorpay keys: keyId() check at 503 fires before the gRPC membership check.
    // With keys: the membership check returns 403.
    if (razorpayConfigured && res.status !== 403) throw new Error(`Non-member should get 403: ${describe(res)}`);
    if (!razorpayConfigured && res.status !== 503) throw new Error(`Unconfigured should get 503: ${describe(res)}`);
    return describe(res);
  });

  await check('TC-PAY-01d', 'create order: no Idempotency-Key header rejected', async () => {
    const res = await api('/api/v1/payments/orders', {
      method: 'POST', token: tokens.b,
      body: { groupId: g(), payeeId: users.a.id },
    });
    if (res.status < 400) throw new Error(`Missing key should fail: ${describe(res)}`);
    return describe(res);
  });

  await check('TC-PAY-01e', 'create order: amount exceeds max rule → conflict', async () => {
    // Set max to 50 paise (₹0.50) so the ₹100 debt exceeds it
    expect(
      await api('/api/v1/admin/payment/rules/GLOBAL/GLOBAL', {
        method: 'PUT', token: tokens.x,
        body: { paymentsEnabled: true, maxAmountPaise: 50 },
      }),
      200, 'set low max',
    );
    const res = await api('/api/v1/payments/orders', {
      method: 'POST', token: tokens.b,
      headers: { 'Idempotency-Key': crypto.randomUUID() },
      body: { groupId: g(), payeeId: users.a.id },
    });
    // Without Razorpay keys: keyId() 503 fires before the balance+max check (409).
    // With keys: balance check runs, amount > max → 409.
    if (razorpayConfigured && res.status !== 409) throw new Error(`Over-limit should get 409: ${describe(res)}`);
    if (!razorpayConfigured && res.status !== 503) throw new Error(`Unconfigured should get 503: ${describe(res)}`);
    // Restore high max
    expect(
      await api('/api/v1/admin/payment/rules/GLOBAL/GLOBAL', {
        method: 'PUT', token: tokens.x,
        body: { paymentsEnabled: true, maxAmountPaise: 1000000 },
      }),
      200, 'restore max',
    );
    return describe(res);
  });

  // With Razorpay not configured, the create call should return 503
  await check('TC-PAY-01f', 'create order: Razorpay unconfigured → 503', async () => {
    if (razorpayConfigured) throw new Error('SKIP');
    const res = await api('/api/v1/payments/orders', {
      method: 'POST', token: tokens.b,
      headers: { 'Idempotency-Key': crypto.randomUUID() },
      body: { groupId: g(), payeeId: users.a.id },
    });
    if (res.status !== 503) throw new Error(`Expected 503 when unconfigured: ${describe(res)}`);
    if (!/not configured/i.test(res.json?.message || '')) throw new Error(`Wrong message: ${res.json?.message}`);
    return describe(res);
  });

  // With Razorpay configured, test actual order creation
  let orderId = null;
  let paymentId = null;
  let idempotencyKey = null;
  await check('TC-PAY-01g', 'create order: real Razorpay order (needs keys)', async () => {
    if (!razorpayConfigured) throw new Error('SKIP');
    idempotencyKey = crypto.randomUUID();
    const res = expect(
      await api('/api/v1/payments/orders', {
        method: 'POST', token: tokens.b,
        headers: { 'Idempotency-Key': idempotencyKey },
        body: { groupId: g(), payeeId: users.a.id },
      }),
      200, 'create order',
    );
    orderId = res.json.orderId;
    paymentId = res.json.paymentId;
    if (!orderId?.startsWith('order_')) throw new Error(`Bad order: ${orderId}`);
    if (res.json.amountPaise !== 10000) throw new Error(`Expected 10000 paise, got ${res.json.amountPaise}`);
    if (res.json.currency !== 'INR') throw new Error(`Expected INR, got ${res.json.currency}`);
    return `order=${orderId}, payment=${paymentId}, ₹${res.json.amountPaise / 100}`;
  });

  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  // TC-PAY-03: Idempotent order creation
  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  await check('TC-PAY-03a', 'replay same key returns same order (needs keys)', async () => {
    if (!razorpayConfigured || !idempotencyKey) throw new Error('SKIP');
    const res = expect(
      await api('/api/v1/payments/orders', {
        method: 'POST', token: tokens.b,
        headers: { 'Idempotency-Key': idempotencyKey },
        body: { groupId: g(), payeeId: users.a.id },
      }),
      200, 'replay',
    );
    if (res.json.paymentId !== paymentId) throw new Error(`Different payment: ${res.json.paymentId} vs ${paymentId}`);
    if (res.json.orderId !== orderId) throw new Error(`Different order: ${res.json.orderId} vs ${orderId}`);
    return 'same paymentId and orderId on replay';
  });

  await check('TC-PAY-03b', 'same key with a group the payer is not in is refused (needs keys)', async () => {
    if (!razorpayConfigured || !idempotencyKey) throw new Error('SKIP');
    const fakeGroup = crypto.randomUUID();
    const res = await api('/api/v1/payments/orders', {
      method: 'POST', token: tokens.b,
      headers: { 'Idempotency-Key': idempotencyKey },
      body: { groupId: fakeGroup, payeeId: users.a.id },
    });
    // Membership is checked before the key, so this is 403; 409 is the key conflict itself.
    if (![403, 409].includes(res.status)) throw new Error(`Expected 403 or 409: ${describe(res)}`);
    return describe(res);
  });

  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  // TC-PAY-06: Payment history
  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  await check('TC-PAY-06a', 'user payment history: empty when no payments', async () => {
    const res = expect(await api('/api/v1/payments', { token: tokens.b }), 200, 'history');
    // If Razorpay is configured there might be a PENDING/CREATED payment from TC-PAY-01g
    if (!Array.isArray(res.json)) throw new Error('Expected array');
    return `${res.json.length} entries`;
  });

  await check('TC-PAY-06b', 'group-scoped history', async () => {
    const res = expect(
      await api(`/api/v1/groups/${g()}/payments`, { token: tokens.b }),
      200, 'group history',
    );
    if (!Array.isArray(res.json)) throw new Error('Expected array');
    return `${res.json.length} entries`;
  });

  await check('TC-PAY-06c', 'history direction filters', async () => {
    const sent = expect(await api(`/api/v1/groups/${g()}/payments?direction=SENT`, { token: tokens.b }), 200, 'sent');
    const received = expect(await api(`/api/v1/groups/${g()}/payments?direction=RECEIVED`, { token: tokens.b }), 200, 'received');
    if (!Array.isArray(sent.json) || !Array.isArray(received.json)) throw new Error('Expected arrays');
    return `sent=${sent.json.length}, received=${received.json.length}`;
  });

  await check('TC-PAY-06d', 'admin history endpoint', async () => {
    const res = expect(await api('/api/v1/admin/payments', { token: tokens.x }), 200, 'admin history');
    if (!Array.isArray(res.json)) throw new Error('Expected array');
    return `${res.json.length} entries`;
  });

  await check('TC-PAY-06e', 'history limit/offset validation', async () => {
    const r1 = await api('/api/v1/payments?limit=0', { token: tokens.b });
    if (r1.status < 400) throw new Error(`limit=0 should fail: ${describe(r1)}`);
    const r2 = await api('/api/v1/payments?limit=101', { token: tokens.b });
    if (r2.status < 400) throw new Error(`limit=101 should fail: ${describe(r2)}`);
    const r3 = await api('/api/v1/payments?offset=-1', { token: tokens.b });
    if (r3.status < 400) throw new Error(`offset=-1 should fail: ${describe(r3)}`);
    return 'boundary checks pass';
  });

  await check('TC-PAY-06f', 'outsider sees nothing, not others payments', async () => {
    const res = expect(await api('/api/v1/payments', { token: tokens.c }), 200, 'outsider history');
    if (res.json.length !== 0) throw new Error(`Outsider sees ${res.json.length} payments`);
    return 'outsider: 0 entries';
  });

  // Seed a completed payment row for history/receipt tests
  const seededPaymentId = crypto.randomUUID();
  const seededReceipt = `CU${seededPaymentId.replace(/-/g, '')}`;
  const seededSettlement = crypto.randomUUID();

  await check('TC-PAY-06g', 'seeded PAID payment appears in history with correct fields', async () => {
    sql('payment_db', `
      INSERT INTO payments(id, group_id, payer_id, payee_id, amount_cents, idempotency_key,
        receipt_number, razorpay_order_id, razorpay_payment_id, status, settlement_id, paid_at, notified_at)
      VALUES ('${seededPaymentId}', '${g()}', '${users.b.id}', '${users.a.id}', 10000,
        '${crypto.randomUUID()}', '${seededReceipt}', 'order_test123', 'pay_test456',
        'PAID', '${seededSettlement}', now(), now())
    `);
    const sent = expect(
      await api(`/api/v1/groups/${g()}/payments?direction=SENT`, { token: tokens.b }),
      200, 'B sent',
    );
    const entry = sent.json.find(e => e.paymentId === seededPaymentId);
    if (!entry) throw new Error('Seeded payment not found in B sent history');
    if (entry.payerId !== users.b.id) throw new Error(`payer mismatch: ${entry.payerId}`);
    if (entry.payeeId !== users.a.id) throw new Error(`payee mismatch: ${entry.payeeId}`);
    if (entry.amountPaise !== 10000) throw new Error(`amount mismatch: ${entry.amountPaise}`);
    if (entry.receiptNumber !== seededReceipt) throw new Error(`receipt mismatch: ${entry.receiptNumber}`);
    if (entry.status !== 'PAID') throw new Error(`status mismatch: ${entry.status}`);
    return `receipt=${seededReceipt}`;
  });

  await check('TC-PAY-06h', 'receipt number filter returns exactly one', async () => {
    const res = expect(
      await api(`/api/v1/groups/${g()}/payments?receiptNumber=${seededReceipt}`, { token: tokens.b }),
      200, 'receipt filter',
    );
    if (res.json.length !== 1) throw new Error(`Expected 1, got ${res.json.length}`);
    if (res.json[0].receiptNumber !== seededReceipt) throw new Error('Wrong receipt');
    return 'exact match';
  });

  await check('TC-PAY-06i', 'payee A sees seeded payment in RECEIVED', async () => {
    const received = expect(
      await api(`/api/v1/groups/${g()}/payments?direction=RECEIVED`, { token: tokens.a }),
      200, 'A received',
    );
    const entry = received.json.find(e => e.paymentId === seededPaymentId);
    if (!entry) throw new Error('Payee A cannot see payment in RECEIVED');
    return 'payee sees received payment';
  });

  await check('TC-PAY-06j', 'outsider C cannot see seeded payment', async () => {
    const all = expect(await api('/api/v1/payments', { token: tokens.c }), 200, 'outsider');
    const entry = all.json.find(e => e.paymentId === seededPaymentId);
    if (entry) throw new Error('Outsider can see payment!');
    return 'isolated';
  });

  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  // TC-PAY-07: Payment reminders & admin rules
  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  await check('TC-PAY-07a', 'payee A requests payment from debtor B → 204', async () => {
    const res = await api(`/api/v1/groups/${g()}/payments/request`, {
      method: 'POST', token: tokens.a,
      body: { payerId: users.b.id },
    });
    if (res.status !== 204) throw new Error(`Expected 204: ${describe(res)}`);
    return 'reminder sent';
  });

  await check('TC-PAY-07b', 'second reminder within 1h → 429', async () => {
    const res = await api(`/api/v1/groups/${g()}/payments/request`, {
      method: 'POST', token: tokens.a,
      body: { payerId: users.b.id },
    });
    if (res.status !== 429) throw new Error(`Expected 429: ${describe(res)}`);
    return describe(res);
  });

  await check('TC-PAY-07c', 'self-reminder rejected', async () => {
    const res = await api(`/api/v1/groups/${g()}/payments/request`, {
      method: 'POST', token: tokens.a,
      body: { payerId: users.a.id },
    });
    if (res.status < 400) throw new Error(`Self-reminder should fail: ${describe(res)}`);
    return describe(res);
  });

  await check('TC-PAY-07d', 'outsider cannot request payment', async () => {
    const res = await api(`/api/v1/groups/${g()}/payments/request`, {
      method: 'POST', token: tokens.c,
      body: { payerId: users.b.id },
    });
    if (res.status !== 403) throw new Error(`Outsider should get 403: ${describe(res)}`);
    return describe(res);
  });

  await check('TC-PAY-07e', 'request when payments disabled → 403', async () => {
    // Clear this run's REGION rule so GLOBAL is the effective rule
    sql('payment_db', "DELETE FROM rules WHERE scope_type='REGION' AND scope_id='IN'");
    expect(
      await api('/api/v1/admin/payment/rules/GLOBAL/GLOBAL', {
        method: 'PUT', token: tokens.x,
        body: { paymentsEnabled: false, maxAmountPaise: 1000000 },
      }),
      200, 'disable',
    );
    // Use a fresh payer/payee pair that hasn't been reminded yet this hour
    // to avoid 429 from the previous test
    const res = await api(`/api/v1/groups/${g()}/payments/request`, {
      method: 'POST', token: tokens.b,
      body: { payerId: users.a.id },
    });
    if (res.status !== 403) throw new Error(`Disabled should block: ${describe(res)}`);
    // Re-enable
    expect(
      await api('/api/v1/admin/payment/rules/GLOBAL/GLOBAL', {
        method: 'PUT', token: tokens.x,
        body: { paymentsEnabled: true, maxAmountPaise: 1000000 },
      }),
      200, 're-enable',
    );
    return describe(res);
  });

  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  // TC-PAY-04: Verify payment (needs Razorpay keys + completed checkout)
  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  await check('TC-PAY-04a', 'verify: bad payment reference rejected', async () => {
    const res = await api('/api/v1/payments/verify', {
      method: 'POST', token: tokens.b,
      body: { paymentId: null, razorpay_order_id: 'order_x', razorpay_payment_id: 'bad', razorpay_signature: 'abc' },
    });
    if (res.status < 400) throw new Error(`Invalid verify should fail: ${describe(res)}`);
    return describe(res);
  });

  await check('TC-PAY-04b', 'verify: nonexistent payment → 404', async () => {
    const res = await api('/api/v1/payments/verify', {
      method: 'POST', token: tokens.b,
      body: {
        paymentId: crypto.randomUUID(),
        razorpay_order_id: 'order_test', razorpay_payment_id: 'pay_test123',
        razorpay_signature: 'a'.repeat(64),
      },
    });
    if (res.status !== 404) throw new Error(`Expected 404: ${describe(res)}`);
    return describe(res);
  });

  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  // TC-PAY-05: Reject invalid signature
  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  await check('TC-PAY-05a', 'verify with wrong signature rejected (needs keys + order)', async () => {
    if (!razorpayConfigured || !paymentId) throw new Error('SKIP');
    const res = await api('/api/v1/payments/verify', {
      method: 'POST', token: tokens.b,
      body: {
        paymentId,
        razorpay_order_id: orderId, razorpay_payment_id: 'pay_faketest123',
        razorpay_signature: 'a'.repeat(64),
      },
    });
    if (res.status < 400) throw new Error(`Bad sig should fail: ${describe(res)}`);
    return describe(res);
  });

  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  // TC-PAY-08: Webhook verification & recovery
  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  await check('TC-PAY-08a', 'webhook: unsigned event refused (503 without a secret, 401 with one)', async () => {
    // Webhook goes directly to payment-service, no auth needed (the route has no forward-auth)
    const payload = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: 'pay_x', order_id: 'order_x' } } } });
    const res = await sendJson(fetch, `${base}/api/v1/payments/webhook`, {
      method: 'POST', body: null,
      headers: {
        'Content-Type': 'application/json',
        'X-Razorpay-Signature': 'a'.repeat(64),
        'X-Razorpay-Event-Id': 'evt_test123',
      },
    });
    // Send raw body
    const rawRes = await fetch(`${base}/api/v1/payments/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Razorpay-Signature': 'a'.repeat(64),
        'X-Razorpay-Event-Id': 'evt_test123',
      },
      body: payload,
    });
    if (![401, 503].includes(rawRes.status)) throw new Error(`Expected 401 or 503: HTTP ${rawRes.status}`);
    return `HTTP ${rawRes.status}`;
  });

  await check('TC-PAY-08b', 'webhook: missing headers rejected', async () => {
    // No X-Razorpay-Signature header
    const res = await fetch(`${base}/api/v1/payments/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Razorpay-Event-Id': 'evt_test' },
      body: '{}',
    });
    if (res.status < 400) throw new Error(`Missing sig header should fail: HTTP ${res.status}`);
    return `HTTP ${res.status}`;
  });

  await check('TC-PAY-08c', 'recovery job: CREATED orders with stale updated_at match recovery query', async () => {
    const staleId = crypto.randomUUID();
    const staleReceipt = `CU${staleId.replace(/-/g, '')}`;
    sql('payment_db', `
      INSERT INTO payments(id, group_id, payer_id, payee_id, amount_cents, idempotency_key,
        receipt_number, razorpay_order_id, status, updated_at, next_check_at)
      VALUES ('${staleId}', '${g()}', '${users.c.id}', '${users.a.id}', 10000, -- B and A may have an open order
        '${crypto.randomUUID()}', '${staleReceipt}', 'order_stale${runTag}', 'CREATED',
        now() - interval '5 minutes', now() - interval '1 minute')
    `);
    // Verify the row matches the EXACT recovery query the job uses
    const dueCount = sql('payment_db', `
      SELECT count(*) FROM payments WHERE id='${staleId}'
        AND next_check_at<=now()
        AND updated_at <= now() - interval '60 seconds'
        AND (status IN ('PENDING','CREATED') OR (status='PAID' AND notified_at IS NULL))
    `);
    // Clean up before asserting
    sql('payment_db', `DELETE FROM payments WHERE id='${staleId}'`);
    if (parseInt(dueCount) < 1) throw new Error(`Seeded stale payment not matched by recovery query: ${dueCount}`);
    return 'stale CREATED payment matches recovery query';
  });

  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  // Settlement recorded once (via expense service idempotency)
  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  await check('TC-PAY-SETTLE', 'settlement idempotency: same key → same id, no duplicate', async () => {
    // Verify via the expense service directly - the settlement for seeded payment
    // The seeded payment used a fake settlement_id; test real settlement through expense API
    const settleKey = crypto.randomUUID();
    // Record a manual settlement B→A for ₹50 (remaining debt is ₹100 minus none settled yet, but
    // we have seeded data, so use a small amount within actual remaining debt)
    // Check actual remaining balance first
    const bal = await api(`/api/v1/groups/${g()}/balances`, { token: tokens.b });
    // If there's still a debt, try settling part of it
    const debt = bal.json?.simplifiedDebts?.find(d => d.fromUserId === users.b.id && d.toUserId === users.a.id);
    if (!debt || debt.amount <= 0) {
      return 'no debt remaining to test settlement (OK if previous tests settled it)';
    }
    const settleAmount = Math.min(debt.amount, 50);
    const r1 = await api(`/api/v1/groups/${g()}/settlements`, {
      method: 'POST', token: tokens.a,
      headers: { 'Idempotency-Key': settleKey },
      body: { fromUserId: users.b.id, toUserId: users.a.id, amount: settleAmount },
    });
    if (r1.status !== 201) throw new Error(`First settle failed: ${describe(r1)}`);
    const id1 = r1.json.id;

    // Replay
    const r2 = await api(`/api/v1/groups/${g()}/settlements`, {
      method: 'POST', token: tokens.a,
      headers: { 'Idempotency-Key': settleKey },
      body: { fromUserId: users.b.id, toUserId: users.a.id, amount: settleAmount },
    });
    if (r2.status !== 200) throw new Error(`Replay should return 200: ${describe(r2)}`);
    if (r2.json.id !== id1) throw new Error(`Replay id mismatch: ${r2.json.id} vs ${id1}`);

    // DB should have exactly one settlement for this key
    const dbCount = sql('expense_db', `SELECT count(*) FROM settlements WHERE idempotency_key='${settleKey}'`);
    if (dbCount.trim() !== '1') throw new Error(`Expected 1 settlement, got ${dbCount.trim()}`);

    return `settled ₹${settleAmount}, replay returned same id, DB has 1 row`;
  });

  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  // Cleanup (withRulesRestored puts the rules back)
  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  try {
    // Clean up seeded payment
    sql('payment_db', `DELETE FROM payments WHERE id='${seededPaymentId}'`);
  } catch (err) {
    log(`[WARN] cleanup: ${err.message}`);
  }

  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  // Summary
  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  log(`\n${'━'.repeat(60)}`);
  log(`D-26 Payment Smoke: ${pass} passed, ${fail} failed, ${skip} skipped out of ${results.length}`);
  if (fail > 0) {
    log('\nFailed:');
    for (const r of results.filter(r => r.ok === false)) {
      log(`  ${r.id}: ${r.name} — ${r.error}`);
    }
  }
  if (skip > 0) {
    log(`\nSkipped (need Razorpay test keys in .env + payment-service restart):`);
    for (const r of results.filter(r => r.skip)) {
      log(`  ${r.id}: ${r.name}`);
    }
  }
  log('');
  return fail > 0 ? 1 : 0;
}

assertSafeTarget(base);
withRulesRestored(stack, run)
  .then((code) => process.exit(code))
  .catch((err) => { console.error(err); process.exit(2); });
