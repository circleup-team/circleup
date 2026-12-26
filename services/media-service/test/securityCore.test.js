// Same file in media-service and expense-service: it tests the shared security modules.
import assert from 'node:assert/strict';
import { X509Certificate } from 'node:crypto';
import { describe, it } from 'node:test';
import { ChatServiceUnavailableError } from '../src/grpc/chatClient.js';
import { GroupServiceUnavailableError } from '../src/grpc/groupClient.js';
import { HttpError } from '../src/middleware/auth.js';
import { createApisixGatewayTrust, failClosedGatewayTrust } from '../src/security/gatewayTrust.js';
import { createChatAccess, createGroupAccess, noGroupAccessCheck } from '../src/security/groupAccess.js';
import { createSecurityRuntime } from '../src/security/runtime.js';
import { apisixPem, apisixServerOnlyPem, caPem, groupServicePem, rogueApisixPem } from './fixtures/gatewayCerts.js';

const ca = new X509Certificate(caPem);

function requestFrom(pem, { encrypted = true, authorized = true } = {}) {
  return {
    socket: {
      encrypted,
      authorized,
      getPeerX509Certificate: () => (pem ? new X509Certificate(pem) : undefined),
    },
  };
}

describe('APISIX gateway trust', () => {
  const trust = createApisixGatewayTrust(ca);

  it('trusts a connection that presented the APISIX certificate of the CircleUp CA', () => {
    assert.equal(trust(requestFrom(apisixPem)), true);
  });

  it('does not trust another service certificate from the same CA', () => {
    assert.equal(trust(requestFrom(groupServicePem)), false);
  });

  it('does not trust an apisix certificate without the client-auth key usage', () => {
    assert.equal(trust(requestFrom(apisixServerOnlyPem)), false);
  });

  it('does not trust an apisix certificate issued by another CA', () => {
    assert.equal(trust(requestFrom(rogueApisixPem)), false);
  });

  it('does not trust the CA certificate itself', () => {
    assert.equal(trust(requestFrom(caPem)), false);
  });

  it('does not trust a certificate that failed TLS verification', () => {
    assert.equal(trust(requestFrom(apisixPem, { authorized: false })), false);
  });

  it('does not trust plain HTTP or a TLS connection without a client certificate', () => {
    assert.equal(trust({ socket: { encrypted: false } }), false);
    assert.equal(trust(requestFrom(null)), false);
    assert.equal(trust({}), false);
  });

  it('fails closed without a CA', () => {
    assert.equal(createApisixGatewayTrust(null), failClosedGatewayTrust);
    assert.equal(createApisixGatewayTrust(new X509Certificate(apisixPem)), failClosedGatewayTrust);
  });
});

describe('group membership check', () => {
  const user = { userId: '33333333-3333-3333-3333-333333333333' };

  it('returns the role of a member', async () => {
    const access = createGroupAccess({ memberRole: async () => 'OWNER' });
    assert.equal(await access.requireMember('g', user), 'OWNER');
    assert.equal(access.enforcing, true);
  });

  it('refuses a user who is not a member with 403', async () => {
    const access = createGroupAccess({ memberRole: async () => null });
    await assert.rejects(access.requireMember('g', user), (err) => err instanceof HttpError && err.status === 403);
  });

  it('answers 503 when Group Service cannot be reached', async () => {
    const access = createGroupAccess({
      memberRole: async () => {
        throw new GroupServiceUnavailableError('IsMember', new Error('UNAVAILABLE'));
      },
    });
    await assert.rejects(access.requireMember('g', user), (err) => err instanceof HttpError && err.status === 503);
  });

  it('lets other errors through unchanged', async () => {
    const boom = new Error('boom');
    const access = createGroupAccess({
      memberRole: async () => {
        throw boom;
      },
    });
    await assert.rejects(access.requireMember('g', user), (err) => err === boom);
  });

  it('the unit-test default does not check', async () => {
    assert.equal(noGroupAccessCheck.enforcing, false);
    assert.equal(await noGroupAccessCheck.requireMember('g', user), null);
  });
});

describe('who may see what is sent in a chat', () => {
  const user = { userId: '33333333-3333-3333-3333-333333333333' };
  const status = (expected) => (err) => err instanceof HttpError && err.status === expected;
  const access = (role, isDirectParticipant) =>
    createChatAccess({ memberRole: async () => role }, { isDirectParticipant });

  it('lets in group members without asking Chat Service', async () => {
    const chat = access('ADMIN', () => assert.fail('not needed'));
    assert.equal(await chat.requireMember('g', user), 'ADMIN');
  });

  it('lets in the two people of a direct chat and nobody else', async () => {
    assert.equal(await access(null, async () => true).requireMember('c', user), 'MEMBER');
    await assert.rejects(access(null, async () => false).requireMember('c', user), status(403));
  });

  it('answers 503 when Group or Chat Service cannot be reached', async () => {
    const down = async () => {
      throw new ChatServiceUnavailableError('IsDirectParticipant', new Error('UNAVAILABLE'));
    };
    await assert.rejects(access(null, down).requireMember('c', user), status(503));
    const groupDown = createChatAccess({
      memberRole: async () => {
        throw new GroupServiceUnavailableError('IsMember', new Error('UNAVAILABLE'));
      },
    }, { isDirectParticipant: async () => true });
    await assert.rejects(groupDown.requireMember('c', user), status(503));
  });
});

describe('security runtime', () => {
  const quiet = { warn() {} };
  const baseConfig = {
    serviceName: 'media-service',
    certsDir: '',
    insecureDev: false,
    groupService: { host: 'group-service', port: 9087, deadlineMs: 1000 },
    groupProtoPath: 'unused.proto',
  };

  it('refuses to start without certificates', () => {
    assert.throws(() => createSecurityRuntime(baseConfig, quiet), /CIRCLEUP_CERTS_DIR is not set/);
  });

  it('fails at startup when the certificate directory has no certificates', () => {
    assert.throws(
      () => createSecurityRuntime({ ...baseConfig, certsDir: 'does-not-exist' }, quiet),
      /Cannot read TLS file/
    );
  });

  it('runs without TLS only when CIRCLEUP_INSECURE_DEV is set', () => {
    const runtime = createSecurityRuntime({ ...baseConfig, insecureDev: true }, quiet);
    assert.equal(runtime.tls, null);
    assert.equal(runtime.groupAccess, noGroupAccessCheck);
    assert.equal(runtime.chatAccess, noGroupAccessCheck);
    assert.equal(runtime.gatewayTrust({}), true);
  });
});
