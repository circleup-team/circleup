import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildRandomUser, isRefusal, runCp2Flow } from './cp2-smoke.mjs';

describe('cp2-smoke', () => {
  it('counts a rule or permission refusal, not a missing route or a broken service', () => {
    for (const status of [400, 403, 409, 422]) assert.equal(isRefusal(status), true, String(status));
    for (const status of [200, 201, 401, 404, 405, 500, 502, 503]) assert.equal(isRefusal(status), false, String(status));
  });

  it('builds users that auth-service accepts, in the run org', () => {
    const user = buildRandomUser('Owner', 'cp2-abc');
    assert.equal(user.orgId, 'cp2-abc');
    assert.match(user.password, /\d/);
    assert.ok(user.password.length >= 8);
    assert.match(user.email, /^cp2-owner-[0-9a-f]{8}@example\.com$/);
    assert.notEqual(buildRandomUser('Owner', 'x').email, user.email);
  });

  it('stops at setup when the gateway is down instead of reporting every later step', async () => {
    const lines = [];
    const fetchImpl = async () => new Response('<html><title>502 Bad Gateway</title></html>', { status: 502 });
    const docker = () => {
      throw new Error('docker must not be called when setup fails');
    };
    await assert.rejects(
      runCp2Flow({ gatewayUrl: 'https://gateway.test', fetchImpl, docker, log: (line) => lines.push(line) }),
      /stopped: "setup: register/
    );
    assert.equal(lines.filter((line) => line.startsWith('[FAIL]')).length, 1);
    assert.match(lines.find((line) => line.startsWith('[FAIL]')), /HTTP 502: 502 Bad Gateway/);
  });
});
