import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer, type ViteDevServer } from 'vite';
import type { AuthSession, KeyValueStorage } from '../src/shared/auth/index.ts';

class MemoryStorage implements KeyValueStorage {
  private readonly store = new Map<string, string>();
  getItem(key: string): string | null {
    return this.store.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.store.set(key, value);
  }
  removeItem(key: string): void {
    this.store.delete(key);
  }
}

function makeSession(role: 'USER' | 'ADMIN' = 'USER'): AuthSession {
  return {
    accessToken: 'header.payload.sig',
    refreshToken: 'mock-refresh-token-001',
    tokenType: 'Bearer',
    expiresAtMs: Date.UTC(2030, 0, 1, 0, 0, 0),
    user: {
      id: '11111111-1111-4111-8111-111111111111',
      name: 'Riya Patel',
      email: 'riya@example.com',
      phone: '+919876543210',
      region: 'in-south',
      orgId: 'org-alpha',
      role,
      status: 'ACTIVE',
      avatarUrl: null,
      createdAt: '2026-12-20T10:00:00Z',
    },
  };
}

let vite: ViteDevServer;

test.before(async () => {
  vite = await createServer({
    server: { middlewareMode: true },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
  });
});

test.after(async () => {
  await vite.close();
});

test('renders LoginPage and RegisterPage with all required DTO fields and accessible labels', async () => {
  const { AuthClient, AuthProvider } = await vite.ssrLoadModule('/src/shared/auth/index.ts');
  const { LoginPage, RegisterPage } = await vite.ssrLoadModule('/src/features/auth/index.ts');

  const client = new AuthClient({ storage: new MemoryStorage() });

  const loginHtml = renderToStaticMarkup(
    React.createElement(
      AuthProvider,
      { client, initialSession: null },
      React.createElement(LoginPage, { notice: 'Session expired notice' }),
    ),
  );
  assert.match(loginHtml, /Sign in to CircleUp/);
  assert.match(loginHtml, /name="email"/);
  assert.match(loginHtml, /name="password"/);
  assert.match(loginHtml, /Create an account/);
  assert.match(loginHtml, /Session expired notice/);

  const registerHtml = renderToStaticMarkup(
    React.createElement(
      AuthProvider,
      { client, initialSession: null },
      React.createElement(RegisterPage),
    ),
  );
  assert.match(registerHtml, /Create your CircleUp account/);
  for (const fieldName of ['name', 'email', 'phone', 'dateOfBirth', 'password']) {
    assert.ok(registerHtml.includes(`name="${fieldName}"`), `Expected field ${fieldName}`);
  }
  assert.equal(registerHtml.includes('name="region"'), false);
  assert.equal(registerHtml.includes('name="orgId"'), false);
  assert.match(registerHtml, /At least 8 characters/);
  assert.match(registerHtml, /Contains a number/);
});

test('RequireAuth enforces unauthenticated and ADMIN role boundaries accurately', async () => {
  const { AuthClient, AuthProvider, RequireAuth } = await vite.ssrLoadModule('/src/shared/auth/index.ts');

  const unauthClient = new AuthClient({ storage: new MemoryStorage() });
  const unauthHtml = renderToStaticMarkup(
    React.createElement(
      AuthProvider,
      { client: unauthClient, initialSession: null },
      React.createElement(RequireAuth, null, React.createElement('div', null, 'SECRET_MEMBER_VIEW')),
    ),
  );
  assert.equal(unauthHtml.includes('SECRET_MEMBER_VIEW'), false);
  assert.match(unauthHtml, /Please sign in to access this page/);

  const userClient = new AuthClient({ storage: new MemoryStorage() });
  const userOnAdminHtml = renderToStaticMarkup(
    React.createElement(
      AuthProvider,
      { client: userClient, initialSession: makeSession('USER') },
      React.createElement(RequireAuth, { requireAdmin: true }, React.createElement('div', null, 'ADMIN_PANEL')),
    ),
  );
  assert.equal(userOnAdminHtml.includes('ADMIN_PANEL'), false);
  assert.match(userOnAdminHtml, /Administrator access is required/);

  const adminClient = new AuthClient({ storage: new MemoryStorage() });
  const adminHtml = renderToStaticMarkup(
    React.createElement(
      AuthProvider,
      { client: adminClient, initialSession: makeSession('ADMIN') },
      React.createElement(RequireAuth, { requireAdmin: true }, React.createElement('div', null, 'ADMIN_PANEL')),
    ),
  );
  assert.ok(adminHtml.includes('ADMIN_PANEL'));
});

test('AccountSessionPage and AuthFeatureRouter display user summary without exposing tokens', async () => {
  const { AuthClient, AuthProvider } = await vite.ssrLoadModule('/src/shared/auth/index.ts');
  const { AuthFeatureRouter, AUTH_ROUTES } = await vite.ssrLoadModule('/src/features/auth/index.ts');

  assert.deepEqual(
    AUTH_ROUTES.map((r: { path: string }) => r.path),
    ['/login', '/register', '/forgot-password', '/reset-password', '/account'],
  );

  const client = new AuthClient({ storage: new MemoryStorage() });
  const accountHtml = renderToStaticMarkup(
    React.createElement(
      AuthProvider,
      { client, initialSession: makeSession('USER') },
      React.createElement(AuthFeatureRouter, { initialPath: '/account' }),
    ),
  );

  assert.match(accountHtml, /Signed in as Riya Patel/);
  assert.match(accountHtml, /riya@example\.com/);
  // Debug details are not for the user.
  assert.doesNotMatch(accountHtml, /Expires|APISIX|Refresh session|in-south|org-alpha/);
  assert.match(accountHtml, /Sign out/);
  // Never leak raw JWTs or refresh tokens into rendered DOM
  assert.equal(accountHtml.includes('header.payload.sig'), false);
  assert.equal(accountHtml.includes('mock-refresh-token-001'), false);
});


test('guard waits for initialization and allows an active member', async () => {
  const { AuthClient, AuthProvider, RequireAuth } = await vite.ssrLoadModule('/src/shared/auth/index.ts');
  const guarded = (session: AuthSession) => renderToStaticMarkup(React.createElement(
    AuthProvider, { client: new AuthClient({ storage: null }), initialSession: session },
    React.createElement(RequireAuth, null, React.createElement('div', null, 'MEMBER_ONLY')),
  ));
  const loading = guarded({ ...makeSession('USER'), expiresAtMs: 0 });
  assert.match(loading, /Restoring/);
  assert.doesNotMatch(loading, /MEMBER_ONLY|Please sign in/);
  assert.match(guarded(makeSession('USER')), /MEMBER_ONLY/);
});

test('mobile auth forms identify input purpose and expose pending state', async () => {
  const { AuthClient, AuthProvider } = await vite.ssrLoadModule('/src/shared/auth/index.ts');
  const { LoginPage, RegisterPage } = await vite.ssrLoadModule('/src/features/auth/index.ts');
  for (const Page of [LoginPage, RegisterPage]) {
    const html = renderToStaticMarkup(React.createElement(
      AuthProvider, { client: new AuthClient({ storage: null }), initialSession: null },
      React.createElement(Page),
    ));
    assert.match(html, /<form[^>]+aria-busy="false"/);
    assert.match(html, /type="email"[^>]*autoCapitalize="none"/i);
    if (Page === RegisterPage) assert.match(html, /type="date"[^>]*autoComplete="bday"/i);
    assert.match(html, Page === LoginPage ? /current-password/ : /new-password/);
  }
});
