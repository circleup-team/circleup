import assert from 'node:assert/strict';
import test from 'node:test';
import { safeDestination } from '../src/shared/auth/destination.ts';
import { passwordProblem, validPhone } from '../src/shared/auth/errorMapping.ts';
import {
  AuthClient,
  DEFAULT_GATEWAY_API_BASE_URL,
} from '../src/shared/auth/authClient.ts';
import {
  presentAuthError,
  validateLoginInput,
  birthDateProblem,
  latestBirthDate,
  validateRegisterInput,
} from '../src/shared/auth/errorMapping.ts';
import {
  AUTH_SESSION_STORAGE_KEY,
  decodeJwtClaims,
  loadStoredSession,
  type KeyValueStorage,
} from '../src/shared/auth/tokenStorage.ts';
import {
  AuthApiError,
  type AuthResponse,
} from '../src/shared/auth/types.ts';
import type { FetchImplementation } from '../src/shared/auth/authClient.ts';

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

function makeFakeJwt(claims: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
  return `${header}.${payload}.sig`;
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function sampleAuthResponse(overrides: Partial<AuthResponse> = {}, expSeconds = 2_000_000_000): AuthResponse {
  return {
    accessToken: makeFakeJwt({
      sub: '11111111-1111-4111-8111-111111111111',
      role: 'USER',
      region: 'in-south',
      orgId: 'org-demo',
      jti: 'jti-1',
      exp: expSeconds,
    }),
    refreshToken: 'refresh-token-1',
    tokenType: 'Bearer',
    expiresIn: 900,
    user: {
      id: '11111111-1111-4111-8111-111111111111',
      name: 'Alice Nair',
      email: 'alice@example.com',
      phone: '+919876543210',
      region: 'in-south',
      orgId: 'org-demo',
      role: 'USER',
      status: 'ACTIVE',
      avatarUrl: null,
      createdAt: '2026-12-20T10:00:00Z',
    },
    ...overrides,
  };
}

test('a date of birth must be at least 13 years ago, to the day', () => {
  assert.equal(latestBirthDate('2026-12-27'), '2013-12-27');
  assert.equal(latestBirthDate('2028-02-29'), '2015-02-28');
  assert.equal(birthDateProblem('2013-12-27', '2026-12-27'), '');
  assert.match(birthDateProblem('2013-12-28', '2026-12-27'), /at least 13 years old/);
  assert.match(birthDateProblem('2026-12-27', '2026-12-27'), /at least 13 years old/);
  assert.match(birthDateProblem('', '2026-12-27'), /required/);
});

test('client-side registration and login validators match Auth Service DTO rules', () => {
  const badReg = validateRegisterInput(
    {
      name: ' ',
      email: 'not-an-email',
      phone: '',
      password: 'abcdefg',
      dateOfBirth: '2026-12-20',
      region: '',
    },
    '2026-12-20',
  );
  assert.equal(badReg.isValid, false);
  assert.ok(badReg.fieldErrors.name);
  assert.ok(badReg.fieldErrors.email);
  assert.ok(badReg.fieldErrors.phone);
  assert.ok(badReg.fieldErrors.password);
  assert.ok(badReg.fieldErrors.dateOfBirth);
  assert.ok(badReg.fieldErrors.region);

  const noDigit = validateRegisterInput(
    {
      name: 'Alice',
      email: 'alice@example.com',
      phone: '+919876543210',
      password: 'passwordonly',
      dateOfBirth: '2004-06-15',
      region: 'in-south',
    },
    '2026-12-20',
  );
  assert.equal(noDigit.isValid, false);
  assert.match(noDigit.fieldErrors.password ?? '', /number/i);

  const goodReg = validateRegisterInput(
    {
      name: 'Alice',
      email: 'alice@example.com',
      phone: '+919876543210',
      password: 'Password1',
      dateOfBirth: '2004-06-15',
      region: 'in-south',
      orgId: 'org-demo',
    },
    '2026-12-20',
  );
  assert.equal(goodReg.isValid, true);
  assert.deepEqual(goodReg.fieldErrors, {});

  assert.equal(validateLoginInput({ email: 'bad', password: '' }).isValid, false);
  assert.equal(validateLoginInput({ email: 'alice@example.com', password: 'Password1' }).isValid, true);
});

test('AuthClient registers, persists session via APISIX gateway, and omits blank orgId', async () => {
  const storage = new MemoryStorage();
  const requests: Array<{ url: string; method?: string; body?: string }> = [];

  const fetchImpl: FetchImplementation = async (input, init) => {
    requests.push({ url: String(input), method: init?.method, body: String(init?.body ?? '') });
    return jsonResponse(201, sampleAuthResponse());
  };

  const client = new AuthClient({ storage, fetchImpl, nowMs: () => 1_797_800_000_000 });
  assert.equal(client.apiBaseUrl, DEFAULT_GATEWAY_API_BASE_URL);

  const session = await client.register({
    name: ' Alice Nair ',
    email: ' alice@example.com ',
    phone: ' +919876543210 ',
    password: 'Password1',
    dateOfBirth: '2004-06-15',
    region: ' in-south ',
    orgId: '   ',
  });

  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, 'https://localhost:9443/api/v1/auth/register');
  const sentBody = JSON.parse(requests[0].body ?? '{}') as Record<string, unknown>;
  assert.equal('role' in sentBody, false);
  assert.equal('status' in sentBody, false);
  assert.equal('orgId' in sentBody, false);
  assert.equal(session.user.email, 'alice@example.com');
  assert.ok(storage.getItem(AUTH_SESSION_STORAGE_KEY));
  assert.equal(decodeJwtClaims(session.accessToken)?.jti, 'jti-1');
});

test('maps backend rule violations, duplicate conflicts, credentials, lockout, and blocked errors', async () => {
  const cases: Array<{
    status: number;
    code: string;
    message: string;
    expectedPattern: RegExp;
    expectedField?: 'dateOfBirth' | 'email' | 'phone';
    expectedClear?: boolean;
  }> = [
    {
      status: 422,
      code: 'AGE_NOT_ALLOWED',
      message: 'User age 12 outside [13, 100]',
      expectedPattern: /12|age/i,
      expectedField: 'dateOfBirth',
    },
    {
      status: 403,
      code: 'FEATURE_DISABLED',
      message: 'Registration is disabled',
      expectedPattern: /disabled/i,
    },
    {
      status: 409,
      code: 'DUPLICATE_EMAIL',
      message: 'Email is already registered',
      expectedPattern: /email/i,
      expectedField: 'email',
    },
    {
      status: 409,
      code: 'DUPLICATE_PHONE',
      message: 'Phone number is already registered',
      expectedPattern: /phone/i,
      expectedField: 'phone',
    },
    {
      status: 401,
      code: 'INVALID_CREDENTIALS',
      message: 'Invalid email or password',
      expectedPattern: /email or password is incorrect/i,
    },
    {
      status: 429,
      code: 'ACCOUNT_LOCKED',
      message: 'Too many failed login attempts. Account is locked for 15 minutes.',
      expectedPattern: /locked|15 minutes/i,
    },
    {
      status: 403,
      code: 'ACCOUNT_BLOCKED',
      message: 'Account is blocked',
      expectedPattern: /blocked/i,
      expectedClear: true,
    },
  ];

  for (const tc of cases) {
    const client = new AuthClient({
      storage: new MemoryStorage(),
      fetchImpl: async () =>
        jsonResponse(tc.status, {
          status: tc.status,
          error: tc.code,
          message: tc.message,
          path: '/api/v1/auth/login',
        }),
    });

    await assert.rejects(
      () => client.login({ email: 'alice@example.com', password: 'WrongPassword1' }),
      (err: unknown) => {
        assert.ok(err instanceof AuthApiError);
        const presented = presentAuthError(err);
        assert.match(presented.summary, tc.expectedPattern);
        if (tc.expectedField) {
          assert.ok(presented.fieldErrors[tc.expectedField]);
        }
        if (tc.expectedClear) {
          assert.equal(presented.shouldClearSession, true);
        }
        return true;
      },
    );
  }
});

test('deduplicates concurrent refresh rotation, handles 401 retry, and clears revoked/logout sessions', async () => {
  const storage = new MemoryStorage();
  let nowSec = 1_797_800_000;
  let refreshCount = 0;

  const initial = sampleAuthResponse(
    {
      accessToken: makeFakeJwt({ sub: '11111111-1111-4111-8111-111111111111', jti: 'jti-old', exp: nowSec + 10 }),
      refreshToken: 'refresh-old',
    },
    nowSec + 10,
  );

  const rotated = sampleAuthResponse(
    {
      accessToken: makeFakeJwt({ sub: '11111111-1111-4111-8111-111111111111', jti: 'jti-new', exp: nowSec + 900 }),
      refreshToken: 'refresh-new',
    },
    nowSec + 900,
  );

  const fetchImpl: FetchImplementation = async (input, init) => {
    const url = String(input);
    if (url.endsWith('/auth/refresh')) {
      refreshCount += 1;
      await new Promise((r) => setTimeout(r, 15));
      return jsonResponse(200, rotated);
    }
    if (url.endsWith('/auth/logout')) {
      const authHeader = new Headers(init?.headers).get('Authorization');
      assert.equal(authHeader, `Bearer ${rotated.accessToken}`);
      assert.equal(JSON.parse(String(init?.body)).refreshToken, 'refresh-new');
      return jsonResponse(200, { message: 'Logged out', revokedAt: '2026-12-20T12:00:00Z' });
    }
    const authHeader = new Headers(init?.headers).get('Authorization');
    assert.equal(authHeader, `Bearer ${rotated.accessToken}`);
    return jsonResponse(200, { ok: true });
  };

  const client = new AuthClient({
    apiBaseUrl: 'https://localhost:9443/api/v1/',
    storage,
    nowMs: () => nowSec * 1000,
    fetchImpl,
  });
  assert.equal(client.apiBaseUrl, 'https://localhost:9443/api/v1');

  // Seed expiring access token into client storage
  client.setSession({
    accessToken: initial.accessToken,
    refreshToken: initial.refreshToken,
    tokenType: 'Bearer',
    expiresAtMs: (nowSec + 10) * 1000,
    user: initial.user,
  });

  // Three concurrent requests with expiring access token trigger ONLY ONE /auth/refresh rotation
  const responses = await Promise.all([
    client.authorizedFetch('/groups'),
    client.authorizedFetch('/groups/1/location'),
    client.authorizedFetch('/auth/rules/effective'),
  ]);
  assert.equal(refreshCount, 1);
  assert.deepEqual(
    responses.map((r) => r.status),
    [200, 200, 200],
  );
  assert.equal(client.getSession()?.refreshToken, 'refresh-new');

  // Logout calls /auth/logout with Bearer access token + refreshToken and clears persisted session
  const logoutRes = await client.logout();
  assert.equal(logoutRes?.message, 'Logged out');
  assert.equal(client.getSession(), null);
  assert.equal(loadStoredSession(storage), null);

  // Corrupted JSON in storage is safely discarded
  storage.setItem(AUTH_SESSION_STORAGE_KEY, '{broken-json');
  assert.equal(loadStoredSession(storage), null);
  assert.equal(storage.getItem(AUTH_SESSION_STORAGE_KEY), null);
});

test('clears session if refresh token is rejected with 401 TOKEN_REVOKED or 403 ACCOUNT_BLOCKED', async () => {
  const storage = new MemoryStorage();
  const client = new AuthClient({
    storage,
    fetchImpl: async () =>
      jsonResponse(401, {
        status: 401,
        error: 'TOKEN_REVOKED',
        message: 'Refresh token has been revoked',
      }),
  });

  client.setSession({
    accessToken: makeFakeJwt({ sub: 'u1', exp: 9_999_999_999 }),
    refreshToken: 'revoked-refresh',
    tokenType: 'Bearer',
    expiresAtMs: 9_999_999_999_000,
    user: sampleAuthResponse().user,
  });

  await assert.rejects(() => client.refresh(), (err: unknown) => err instanceof AuthApiError && err.code === 'TOKEN_REVOKED');
  assert.equal(client.getSession(), null);
  assert.equal(loadStoredSession(storage), null);
});

test('retries once on reactive 401 via rotated token and clears session on 403 ACCOUNT_BLOCKED', async () => {
  const storage = new MemoryStorage();
  const futureExp = Math.floor(Date.now() / 1000) + 600;
  const freshToken = makeFakeJwt({ sub: 'u1', jti: 'jti-fresh', exp: futureExp });
  const rotatedToken = makeFakeJwt({ sub: 'u1', jti: 'jti-rotated', exp: futureExp + 300 });
  let apiCalls = 0;

  const client = new AuthClient({
    storage,
    fetchImpl: async (input, init) => {
      const url = String(input);
      if (url.endsWith('/auth/refresh')) {
        return jsonResponse(200, sampleAuthResponse({ accessToken: rotatedToken, refreshToken: 'refresh-2' }, futureExp + 300));
      }
      apiCalls += 1;
      const bearer = new Headers(init?.headers).get('Authorization');
      if (apiCalls === 1) {
        assert.equal(bearer, `Bearer ${freshToken}`);
        return jsonResponse(401, { status: 401, error: 'TOKEN_EXPIRED', message: 'Access token expired' });
      }
      if (apiCalls === 2) {
        assert.equal(bearer, `Bearer ${rotatedToken}`);
        return jsonResponse(200, { ok: true });
      }
      return jsonResponse(403, { status: 403, error: 'ACCOUNT_BLOCKED', message: 'Account is blocked' });
    },
  });

  client.setSession({
    accessToken: freshToken,
    refreshToken: 'refresh-1',
    tokenType: 'Bearer',
    expiresAtMs: futureExp * 1000,
    user: sampleAuthResponse().user,
  });

  const retried = await client.authorizedFetch('/groups');
  assert.equal(retried.status, 200);
  assert.equal(client.getSession()?.refreshToken, 'refresh-2');

  const blocked = await client.authorizedFetch('/groups');
  assert.equal(blocked.status, 403);
  assert.equal(client.getSession(), null);
  assert.equal(loadStoredSession(storage), null);

  client.setSession({
    accessToken: freshToken,
    refreshToken: 'refresh-3',
    tokenType: 'Bearer',
    expiresAtMs: futureExp * 1000,
    user: sampleAuthResponse().user,
  });
  await assert.rejects(
    () => client.authorizedFetch('http://localhost:8081/api/v1/users/me'),
    (err: unknown) => err instanceof AuthApiError && err.code === 'INSECURE_URL',
  );
});

const credentials = { email: 'alice@example.com', password: 'example123' };

test('login posts email and password, signs in and maps rejected credentials', async () => {
  const client = new AuthClient({ storage: null, fetchImpl: async (input, init) => {
    assert.equal(String(input), DEFAULT_GATEWAY_API_BASE_URL + '/auth/login');
    assert.equal(init?.method, 'POST');
    const body = JSON.parse(String(init?.body));
    if (body.password !== credentials.password) return jsonResponse(401, { error: 'INVALID_CREDENTIALS' });
    assert.deepEqual(body, credentials);
    return jsonResponse(200, sampleAuthResponse());
  } });
  await assert.rejects(client.login({ ...credentials, password: 'incorrect' }), { code: 'INVALID_CREDENTIALS' });
  assert.equal(client.getSession(), null);
  await client.login(credentials);
  assert.equal(client.getSession()?.user.email, credentials.email);
});

test('profile loads and edits only permitted fields and publishes updated identity', async () => {
  const storage = new MemoryStorage();
  const identity = sampleAuthResponse().user;
  const client = new AuthClient({ storage, fetchImpl: async (input, init) => {
    if (String(input).endsWith('/auth/login')) return jsonResponse(200, sampleAuthResponse());
    assert.equal(String(input), DEFAULT_GATEWAY_API_BASE_URL + '/users/me');
    assert.ok(new Headers(init?.headers).has('Authorization'));
    if (init?.method === 'GET') return jsonResponse(200, identity);
    assert.equal(init?.method, 'PUT');
    const body = JSON.parse(String(init.body));
    assert.deepEqual(Object.keys(body).sort(), ['avatarUrl', 'email', 'name', 'phone']);
    return jsonResponse(200, { ...identity, ...body });
  } });
  await client.login(credentials);
  assert.deepEqual(await client.profile(), identity);
  let changed = false;
  const unsubscribe = client.subscribe(() => { changed = true; });
  const edit = { ...identity, name: 'Sample User', role: 'ADMIN', dateOfBirth: '2000-01-01' };
  await client.profile(edit);
  assert.ok(changed);
  assert.equal(client.getSession()?.user.name, edit.name);
  assert.equal(loadStoredSession(storage)?.user.role, 'USER');
  unsubscribe();
});

test('wrong current password does not rotate, success revokes local session', async () => {
  let calls = 0;
  const client = new AuthClient({ storage: null, fetchImpl: async (input, init) => {
    if (String(input).endsWith('/auth/login')) return jsonResponse(200, sampleAuthResponse());
    assert.equal(String(input), DEFAULT_GATEWAY_API_BASE_URL + '/users/me/password');
    assert.equal(init?.method, 'PUT');
    assert.deepEqual(Object.keys(JSON.parse(String(init.body))).sort(), ['currentPassword', 'newPassword']);
    return ++calls === 1 ? jsonResponse(401, { error: 'INVALID_CURRENT_PASSWORD' }) : jsonResponse(200, {});
  } });
  await client.login(credentials);
  await assert.rejects(client.changePassword('wrong', 'next-example1'), { code: 'INVALID_CURRENT_PASSWORD' });
  assert.ok(client.getSession());
  await client.changePassword(credentials.password, 'next-example1');
  assert.equal(calls, 2);
  assert.equal(client.getSession(), null);
});

test('late unauthorized responses reuse a completed rotation', async () => {
  let rotations = 0;
  const delayed = Promise.withResolvers<Response>();
  let requests = 0;
  const client = new AuthClient({ storage: null, fetchImpl: async input => {
    if (String(input).endsWith('/auth/login')) return jsonResponse(200, sampleAuthResponse());
    if (String(input).endsWith('/auth/refresh')) {
      rotations++;
      return jsonResponse(200, sampleAuthResponse({ accessToken: makeFakeJwt({ exp: 2000000000, jti: 'next' }),
        refreshToken: 'replacement' }));
    }
    if (++requests === 1) return delayed.promise;
    return jsonResponse(requests === 2 ? 401 : 200, {});
  } });
  await client.login(credentials);
  const slow = client.authorizedFetch('/users/me');
  assert.equal((await client.authorizedFetch('/groups')).status, 200);
  delayed.resolve(jsonResponse(401, {}));
  assert.equal((await slow).status, 200);
  assert.equal(rotations, 1);
  assert.equal(client.getSession()?.refreshToken, 'replacement');
});

test('logout during rotation clears immediately and revokes the rotated pair without restoring it', async () => {
  const pending = Promise.withResolvers<Response>();
  const storage = new MemoryStorage();
  let revoked = '';
  const client = new AuthClient({ storage, fetchImpl: async (input, init) => {
    if (String(input).endsWith('/auth/login')) return jsonResponse(200, sampleAuthResponse());
    if (String(input).endsWith('/auth/refresh')) return pending.promise;
    revoked = JSON.parse(String(init?.body)).refreshToken;
    return jsonResponse(200, { message: 'Logged out' });
  } });
  await client.login(credentials);
  const rotation = assert.rejects(client.refresh(), { code: 'SESSION_CHANGED' });
  const logout = client.logout();
  assert.equal(client.getSession(), null);
  pending.resolve(jsonResponse(200, sampleAuthResponse({ refreshToken: 'replacement' })));
  await Promise.all([rotation, logout]);
  assert.equal(revoked, 'replacement');
  assert.equal(loadStoredSession(storage), null);
});

test('server logout rejection and refresh network errors clear local state and report failure', async () => {
  const client = new AuthClient({ storage: null, fetchImpl: async input => {
    if (String(input).endsWith('/auth/login')) return jsonResponse(200, sampleAuthResponse());
    if (String(input).endsWith('/auth/logout')) return jsonResponse(401, {});
    throw new Error('private upstream detail');
  } });
  await client.login(credentials);
  await assert.rejects(client.logout(), { status: 401 });
  assert.equal(client.getSession(), null);
  await client.login(credentials);
  await assert.rejects(client.refresh(), { code: 'NETWORK_ERROR' });
  assert.equal(client.getSession(), null);
});

test('ordinary 403 preserves session, repeated 401 retries once, auth calls never recurse', async () => {
  let rotations = 0;
  let attempts = 0;
  const client = new AuthClient({ storage: null, fetchImpl: async input => {
    const url = String(input);
    if (url.endsWith('/auth/login')) return jsonResponse(200, sampleAuthResponse());
    if (url.endsWith('/auth/refresh')) {
      rotations++;
      return jsonResponse(200, sampleAuthResponse({ refreshToken: 'rotated' }));
    }
    if (url.endsWith('/auth/logout')) return jsonResponse(401, {});
    if (url.endsWith('/admin')) return jsonResponse(403, {});
    attempts++;
    return jsonResponse(401, {});
  } });
  await client.login(credentials);
  assert.equal((await client.authorizedFetch('/admin')).status, 403);
  assert.equal((await client.authorizedFetch('/auth/logout')).status, 401);
  assert.ok(client.getSession());
  assert.equal(rotations, 0);
  assert.equal((await client.authorizedFetch('/users/me')).status, 401);
  assert.equal(attempts, 2);
  assert.equal(rotations, 1);
  assert.equal(client.getSession(), null);
});

test('bearer requests stay on gateway, drop trusted headers, and refuse redirects', async () => {
  const client = new AuthClient({ storage: null, fetchImpl: async (input, init) => {
    if (String(input).endsWith('/auth/login')) return jsonResponse(200, sampleAuthResponse());
    assert.equal(String(input), 'https://localhost:9443/api/groups');
    assert.equal(init?.redirect, 'error');
    assert.equal(new Headers(init?.headers).has('X-User-Role'), false);
    return jsonResponse(200, {});
  } });
  await client.login(credentials);
  for (const url of ['https://other.example/api/users', 'https://localhost:8081/api/v1/users/me', '/auth/verify']) {
    await assert.rejects(client.authorizedFetch(url), { code: 'INSECURE_URL' });
  }
  await client.authorizedFetch('https://localhost:9443/api/groups', { headers: { 'X-User-Role': 'ADMIN' } });
});

test('internal destinations and profile validation reject unsafe input', () => {
  for (const value of ['//other.example', '/\\other.example', '/%2fexample', 'https://example.com', '/login', '/register', '/settings', '/settings/privacy', '/account']) {
    assert.equal(safeDestination(value), null);
  }
  assert.equal(safeDestination('/groups/abc-123'), '/groups/abc-123');
  assert.equal(validPhone('+91 98765 43210'), true);
  assert.equal(validPhone('not-a-phone'), false);
  assert.match(passwordProblem('old', 'password', 'password'), /number/);
  assert.match(passwordProblem('old', 'password1', 'password2'), /match/);
  assert.equal(passwordProblem('old', 'password1', 'password1'), '');
});
