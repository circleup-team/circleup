import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer, type ViteDevServer } from 'vite';
import type { BlockedUserDto } from '../src/features/blocks/types.ts';

const noop = () => undefined;

const BLOCKED: BlockedUserDto[] = [
  {
    userId: '11111111-1111-4111-8111-111111111111',
    displayName: 'Asha Menon',
    blockedAt: '2026-12-25T10:00:00Z',
  },
];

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

test('blocksClient calls /api/v1/blocks endpoints and propagates ApiError', async () => {
  const { createBlocksClient, BlocksApiError } = await vite.ssrLoadModule('/src/features/blocks/index.ts');

  const calls: Array<{ url: string; method: string }> = [];
  const fakeFetch = async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    calls.push({ url, method });
    if (url.endsWith('/status')) {
      return new Response(JSON.stringify({ blockedByMe: true }), { status: 200 });
    }
    if (method === 'GET') {
      return new Response(JSON.stringify(BLOCKED), { status: 200 });
    }
    if (method === 'POST') {
      return new Response(JSON.stringify({ blockedByMe: true }), { status: 201 });
    }
    if (method === 'DELETE') {
      return new Response(JSON.stringify({ blockedByMe: false }), { status: 200 });
    }
    return new Response('{}', { status: 500 });
  };

  const client = createBlocksClient(fakeFetch, 'https://localhost:9443/api/v1');
  const listed = await client.listBlockedUsers();
  const status = await client.getBlockStatus('user-1');
  const blocked = await client.blockUser('user-1');
  const unblocked = await client.unblockUser('user-1');

  assert.equal(listed.length, 1);
  assert.equal(status.blockedByMe, true);
  assert.equal(blocked.blockedByMe, true);
  assert.equal(unblocked.blockedByMe, false);
  assert.deepEqual(calls, [
    { url: 'https://localhost:9443/api/v1/blocks', method: 'GET' },
    { url: 'https://localhost:9443/api/v1/blocks/user-1/status', method: 'GET' },
    { url: 'https://localhost:9443/api/v1/blocks/user-1', method: 'POST' },
    { url: 'https://localhost:9443/api/v1/blocks/user-1', method: 'DELETE' },
  ]);

  const errClient = createBlocksClient(
    async () =>
      new Response(JSON.stringify({ status: 400, error: 'Bad Request', message: 'You cannot block yourself' }), {
        status: 400,
      }),
    '/api/v1',
  );
  await assert.rejects(() => errClient.blockUser('me'), (err: unknown) => {
    assert.ok(err instanceof BlocksApiError);
    assert.equal(err.status, 400);
    assert.equal(err.message, 'You cannot block yourself');
    return true;
  });
});

test('BlockedUsersPage, MemberProfileModal, SettingsModal, and /blocked-users route render cleanly', async () => {
  const { BlockedUsersPage, MemberProfileModal } = await vite.ssrLoadModule('/src/features/blocks/index.ts');
  const { SettingsModal } = await vite.ssrLoadModule('/src/components/layout/SettingsModal.tsx');
  const { matchRoute } = await vite.ssrLoadModule('/src/app/routes.tsx');
  const { ToastProvider } = await vite.ssrLoadModule('/src/components/ui/index.ts');
  const { AuthClient, AuthProvider } = await vite.ssrLoadModule('/src/shared/auth/index.ts');

  const route = matchRoute('/blocked-users');
  assert.equal(route?.route.id, 'blocked-users');
  assert.equal(route?.route.requiresAuth, true);

  const wrap = (node: React.ReactNode) =>
    renderToStaticMarkup(
      React.createElement(
        ToastProvider,
        null,
        React.createElement(AuthProvider, { client: new AuthClient(), initialSession: null }, node),
      ),
    );

  const populated = wrap(React.createElement(BlockedUsersPage, { onNavigate: noop, initialBlocked: BLOCKED }));
  assert.match(populated, /Blocked users/);
  assert.match(populated, /Asha Menon/);
  assert.match(populated, />Unblock</);

  const empty = wrap(React.createElement(BlockedUsersPage, { onNavigate: noop, initialBlocked: [] }));
  assert.match(empty, /No blocked users/);

  const profileHtml = wrap(
    React.createElement(MemberProfileModal, {
      member: { userId: '22222222-2222-4222-8222-222222222222', displayName: 'Ravi Kumar', role: 'MEMBER' },
      initialBlockedByMe: false,
      onClose: noop,
    }),
  );
  assert.match(profileHtml, /Member profile/);
  assert.match(profileHtml, /Ravi Kumar/);
  assert.match(profileHtml, /Block user/);

  const unblockedProfileHtml = wrap(
    React.createElement(MemberProfileModal, {
      member: { userId: '22222222-2222-4222-8222-222222222222', displayName: 'Ravi Kumar', role: 'MEMBER' },
      initialBlockedByMe: true,
      onClose: noop,
    }),
  );
  assert.match(unblockedProfileHtml, /Unblock user/);

  const settingsHtml = renderToStaticMarkup(
    React.createElement(SettingsModal, {
      open: true,
      onClose: noop,
      sort: 'recent',
      onSortChange: noop,
      onNavigate: noop,
    }),
  );
  assert.match(settingsHtml, /Blocked users/);
});
