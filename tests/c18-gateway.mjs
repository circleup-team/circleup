// Run only against an isolated development stack. No persistent credentials are needed.
import assert from 'node:assert/strict';
import { randomBytes, randomInt } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import test from 'node:test';
import { assertSafeTarget } from '../infra/scripts/stack-safety.mjs';

const gateway = new URL(process.env.GATEWAY_URL || 'https://localhost:9443');
assert.equal(gateway.protocol, 'https:');
assertSafeTarget(gateway.href);

async function request(path, status, token, method = 'GET', body) {
  const headers = {};
  if (token) headers.Authorization = 'Bearer ' + token;
  if (body) headers['Content-Type'] = 'application/json';
  const response = await fetch(new URL(path, gateway), {
    method, headers, body: JSON.stringify(body), signal: AbortSignal.timeout(15000), redirect: 'error',
  });
  assert.equal(response.status, status, method + ' ' + path + ' returned ' + response.status);
  if (status === 401 || status === 403 || status === 204) {
    await response.body?.cancel();
    return;
  }
  return response.json();
}

async function register() {
  const password = randomBytes(12).toString('hex') + '1';
  const result = await request('/api/v1/auth/register', 201, null, 'POST', {
    name: 'C18 Tester', email: 'c18-' + randomBytes(9).toString('hex') + '@example.com',
    phone: '+919' + randomInt(100000000, 1000000000), dateOfBirth: '2000-01-01',
    password, region: 'IN', orgId: 'college-a',
  });
  assert.ok(result.accessToken && result.refreshToken);
  assert.ok(!JSON.stringify(result).includes(password));
  return result;
}

test('TC-AUTH-05/06: USER cannot administer accounts and logout invalidates access at APISIX', async () => {
  const { accessToken, refreshToken } = await register();
  await request('/api/v1/users/me', 200, accessToken);
  await request('/api/v1/admin/users', 403, accessToken);
  await request('/api/v1/auth/logout', 200, accessToken, 'POST', { refreshToken });
  await request('/api/v1/users/me', 401, accessToken);
});

test('TC-LOC-01/02/04: enforce duration and throttle, then remove the expired marker', async () => {
  const { accessToken } = await register();
  const { id } = await request('/api/groups', 201, accessToken, 'POST', { name: 'C18 expiry test' });
  assert.ok(id);
  const map = '/api/v1/groups/' + id + '/location';
  const rules = await request('/api/v1/location/rules/effective', 200, accessToken);
  assert.equal(rules.minSecondsBetweenUpdates, 2, 'Use the seeded two-second interval');
  assert.ok(Number.isInteger(rules.maxLiveShareDurationMinutes));
  const rejection = await request(map + '/shares', 422, accessToken, 'POST',
    { durationMinutes: rules.maxLiveShareDurationMinutes + 1 });
  assert.equal(rejection.code, 'INVALID_SHARE_DURATION');
  const share = await request(map + '/shares', 201, accessToken, 'POST', { durationMinutes: 1 });
  assert.ok(share.id);
  const position = '/api/v1/location/shares/' + share.id + '/position';
  const began = performance.now();
  const first = await request(position, 200, accessToken, 'PUT', { lat: 1, lng: 2 });
  const next = await request(position, 200, accessToken, 'PUT', { lat: 3, lng: 4 });
  assert.ok(performance.now() - began < 2000, 'Throttle probe missed its two-second window');
  assert.equal(first.accepted, true);
  assert.equal(next.accepted, false);
  async function marker() {
    const rows = await request(map, 200, accessToken);
    return rows.find(row => row.shareId === share.id);
  }
  const active = await marker();
  assert.ok(active && Math.abs(active.lat - 1) < 0.00001 && Math.abs(active.lng - 2) < 0.00001);
  // One minute of sharing plus one full scheduler cycle and a small timing margin.
  await sleep(95000);
  assert.equal(await marker(), undefined);
});
