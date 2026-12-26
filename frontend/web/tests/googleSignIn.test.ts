import assert from 'node:assert/strict';
import test from 'node:test';
import { AuthClient, type FetchImplementation } from '../src/shared/auth/authClient.ts';
import { presentAuthError } from '../src/shared/auth/errorMapping.ts';
import { googleClientId } from '../src/shared/auth/googleIdentity.ts';
import type { KeyValueStorage } from '../src/shared/auth/tokenStorage.ts';
import { AuthApiError, type AuthResponse } from '../src/shared/auth/types.ts';

class MemoryStorage implements KeyValueStorage {
  private readonly map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
}

function fakeJwt(claims: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
  return `${header}.${payload}.sig`;
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function authResponse(): AuthResponse {
  return {
    accessToken: fakeJwt({ sub: '11111111-1111-4111-8111-111111111111', role: 'USER', region: 'in-south', jti: 'j1', exp: 2_000_000_000 }),
    refreshToken: 'refresh-1',
    tokenType: 'Bearer',
    expiresIn: 900,
    user: {
      id: '11111111-1111-4111-8111-111111111111',
      name: 'Asha Rao',
      email: 'asha@example.com',
      phone: '+919876543210',
      region: 'in-south',
      orgId: null,
      role: 'USER',
      status: 'ACTIVE',
      avatarUrl: null,
      createdAt: '2026-12-25T10:00:00Z',
    },
  };
}

function clientWith(fetchImpl: FetchImplementation, storage = new MemoryStorage()) {
  return new AuthClient({ apiBaseUrl: 'https://gw.test/api/v1', fetchImpl, storage, nowMs: () => 1_700_000_000_000 });
}

test('googleSignIn sends only the credential and stores the session for a known account', async () => {
  let seenUrl = '';
  let seenBody = '';
  const client = clientWith(async (url, init) => {
    seenUrl = String(url);
    seenBody = String(init?.body);
    return json(200, { status: 'SIGNED_IN', session: authResponse(), signupToken: null, email: null, name: null });
  });

  const result = await client.googleSignIn('google-id-token');

  assert.equal(seenUrl, 'https://gw.test/api/v1/auth/google');
  assert.deepEqual(JSON.parse(seenBody), { credential: 'google-id-token' });
  assert.equal(result.kind, 'session');
  assert.equal(client.getSession()?.user.email, 'asha@example.com');
});

test('googleSignIn for a new person returns the signup token and does not create a session', async () => {
  const client = clientWith(async () =>
    json(200, { status: 'PROFILE_REQUIRED', session: null, signupToken: 'signed.token', email: 'new@example.com', name: 'New Person' }),
  );

  const result = await client.googleSignIn('google-id-token');

  assert.deepEqual(result, { kind: 'profile-required', signupToken: 'signed.token', email: 'new@example.com', name: 'New Person' });
  assert.equal(client.getSession(), null);
});

test('googleSignIn rejects an unexpected response instead of guessing', async () => {
  const client = clientWith(async () => json(200, { status: 'SOMETHING_ELSE' }));
  await assert.rejects(client.googleSignIn('x'), (err: unknown) => err instanceof AuthApiError && err.code === 'INVALID_RESPONSE');
  assert.equal(client.getSession(), null);
});

test('googleComplete sends the token and profile fields, omits blank orgId, stores the session', async () => {
  let seenUrl = '';
  let seenBody: Record<string, unknown> = {};
  const client = clientWith(async (url, init) => {
    seenUrl = String(url);
    seenBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return json(201, authResponse());
  });

  const session = await client.googleComplete({
    signupToken: 'signed.token',
    phone: ' +919876543210 ',
    dateOfBirth: '2004-06-15',
    region: ' in-south ',
    orgId: '   ',
  });

  assert.equal(seenUrl, 'https://gw.test/api/v1/auth/google/complete');
  assert.deepEqual(seenBody, { signupToken: 'signed.token', phone: '+919876543210', dateOfBirth: '2004-06-15', region: 'in-south' });
  assert.equal(session.user.email, 'asha@example.com');
  assert.equal(client.getSession()?.user.id, session.user.id);
});

test('Google error codes map to clear messages and never clear a signed-in session', () => {
  const codes = ['INVALID_GOOGLE_TOKEN', 'GOOGLE_LOGIN_DISABLED', 'GOOGLE_ACCOUNT_MISMATCH', 'ACCOUNT_EXISTS'];
  for (const code of codes) {
    const presented = presentAuthError(new AuthApiError({ status: 401, code, message: 'x' }));
    assert.ok(presented.summary.length > 10, code);
    assert.equal(presented.shouldClearSession, false, code);
    assert.doesNotMatch(presented.summary, /session has expired/i, code);
  }
  const duplicatePhone = presentAuthError(new AuthApiError({ status: 409, code: 'DUPLICATE_PHONE', message: 'x' }));
  assert.ok(duplicatePhone.fieldErrors.phone);
});

test('googleClientId is empty when no client id is configured, which hides the button', () => {
  assert.equal(googleClientId(), '');
});
