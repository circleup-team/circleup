import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import { AuthClient } from '../src/shared/auth/authClient.ts';
import { createAccountAdmin } from '../src/features/admin/accountAdmin.ts';
import { resolveSectionFromPath } from '../src/features/admin/adminNav.ts';
import { resolveEffectiveRules, validateRuleForm } from '../src/features/admin/serviceRules.ts';

test('user search, pagination and access changes use the signed-in auth client', async () => {
  const calls: unknown[] = [];
  const client = createAccountAdmin(async (path, init) => {
    calls.push([path, init?.method ?? 'GET', init?.body && JSON.parse(String(init.body))]);
    return Response.json({ items: [], total: 0, page: 0, size: 20 });
  });
  await client.users(' +91 & A ', 2);
  await client.users('', 0);
  await client.changeUser('a', { status: 'BLOCKED' });
  await client.changeUser('a', { status: 'ACTIVE' });
  await client.changeUser('b', { role: 'ADMIN' });
  await client.changeUser('b', { role: 'USER' });
  assert.deepEqual(calls, [
    ['/admin/users?page=2&size=20&q=%2B91+%26+A', 'GET', undefined],
    ['/admin/users?page=0&size=20', 'GET', undefined],
    ['/admin/users/a/status', 'PATCH', { status: 'BLOCKED' }],
    ['/admin/users/a/status', 'PATCH', { status: 'ACTIVE' }],
    ['/admin/users/b/role', 'PATCH', { role: 'ADMIN' }],
    ['/admin/users/b/role', 'PATCH', { role: 'USER' }],
  ]);
});

test('the real auth client routes admin requests under /api/v1 and supplies the session token', async () => {
  const auth = new AuthClient({
    storage: null,
    apiBaseUrl: 'https://localhost:9443/api/v1',
    fetchImpl: async (url, init) => {
      assert.equal(String(url), 'https://localhost:9443/api/v1/admin/users?page=0&size=20');
      assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer test-access');
      return Response.json({ items: [], total: 0, page: 0, size: 20 });
    },
  });
  auth.setSession({
    accessToken: 'test-access', refreshToken: 'test-refresh', tokenType: 'Bearer',
    expiresAtMs: Date.now() + 600000,
    user: { id: 'self', name: 'Admin', email: 'admin@example.com', phone: '+919876543210',
      region: 'IN', orgId: null, role: 'ADMIN', status: 'ACTIVE', avatarUrl: null, createdAt: '2026-12-20' },
  });
  await createAccountAdmin(auth.authorizedFetch.bind(auth)).users('', 0);
});

test('denied user requests propagate the server error', async () => {
  const client = createAccountAdmin(async () => Response.json({ message: 'Forbidden' }, { status: 403 }));
  await assert.rejects(client.users('', 0), /Forbidden/);
});

test('auth rules reject invalid ages before PUT and preserve explicit false', async () => {
  const values = { minAge: 18, maxAge: 90, registrationEnabled: false };
  const { auth } = createAccountAdmin(async (path, init) => {
    if (!init) {
      assert.equal(path, '/admin/auth/rules');
      return Response.json({ items: [values], total: 1 });
    }
    assert.equal(path, '/admin/auth/rules/GLOBAL/GLOBAL');
    assert.equal(init.method, 'PUT');
    assert.deepEqual(JSON.parse(String(init.body)), values);
    return Response.json(values);
  });
  assert.equal((await auth.loadRules()).items[0].registrationEnabled, false);
  await assert.rejects(auth.saveRules('GLOBAL', '', { ...values, minAge: 95 }), /Minimum age/);
  await assert.rejects(auth.saveRules('GLOBAL', '', { ...values, maxAge: 151 }), /150/);
  assert.deepEqual(await auth.saveRules('GLOBAL', '', values), values);
});

test('location uses nested response values, flat PUT and per-field inheritance', async () => {
  const values = { locationEnabled: false, maxLiveShareDurationMinutes: null, minSecondsBetweenUpdates: 10 };
  const row = { scope: 'ORG', scopeId: 'campus', values };
  const { location } = createAccountAdmin(async (path, init) => {
    if (!init) {
      assert.equal(path, '/admin/location/rules');
      return Response.json({ items: [row, { scope: 'REGION', scopeId: 'IN',
        values: { maxLiveShareDurationMinutes: 30 } }] });
    }
    assert.equal(path, '/admin/location/rules/ORG/campus');
    assert.equal(init.method, 'PUT');
    assert.deepEqual(JSON.parse(String(init.body)), values);
    return Response.json(row);
  });
  const { items } = await location.loadRules();
  const preview = resolveEffectiveRules(location.config, items, { orgId: 'campus', regionCode: 'IN' });
  assert.deepEqual(preview.map(r => r.value), [false, 30, 10]);
  assert.equal((await location.saveRules('ORG', 'campus', values)).locationEnabled, false);
  await assert.rejects(location.saveRules('REGION', '..', values), /region/);
  assert.equal(validateRuleForm(location.config.fields, 'GLOBAL', '', {
    locationEnabled: 'true', maxLiveShareDurationMinutes: '0', minSecondsBetweenUpdates: '1',
  }).ok, false);
});

test('admin login is public, users and rule editors require an active administrator', async t => {
  const server = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
  t.after(() => server.close());
  const { AppRouteView } = await server.ssrLoadModule('/src/app/AppRouteView.tsx');
  const { AuthContext } = await server.ssrLoadModule('/src/shared/auth/authContext.ts');
  const { ToastProvider } = await server.ssrLoadModule('/src/components/ui/Toast.tsx');
  function render(currentPath: string, role?: string) {
    const value = {
      isAuthenticated: !!role, isAdmin: role === 'ADMIN', isInitializing: false,
      apiBaseUrl: 'https://localhost:9443/api/v1', user: role && { id: 'self', role },
    };
    return renderToStaticMarkup(React.createElement(AuthContext.Provider, { value },
      React.createElement(ToastProvider, null,
        React.createElement(AppRouteView, { currentPath, onNavigate() {} }))));
  }
  assert.match(render('/admin/login'), /Administrator sign in/);
  assert.doesNotMatch(render('/admin/login'), /Create an account/);
  assert.match(render('/admin/login', 'USER'), /Administrator access required/);
  for (const [section, label] of [['users', 'Search users'], ['auth-rules', 'Minimum age'],
    ['location-rules', 'Maximum live share']]) {
    const path = '/admin/' + section;
    assert.equal(resolveSectionFromPath(path), section);
    assert.match(render(path), /Authentication required/);
    assert.match(render(path, 'USER'), /Administrator access required/);
    assert.match(render(path, 'ADMIN'), new RegExp(label));
  }
});
