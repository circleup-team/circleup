import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer, type ViteDevServer } from 'vite';
import type { InviteDto } from '../src/features/groups/types.ts';
import { usableInviteLink } from '../src/features/groups/validation.ts';
import { AuthClient } from '../src/shared/auth/authClient.ts';

const noop = () => undefined;

let vite: ViteDevServer;
test.before(async () => {
  vite = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom', optimizeDeps: { noDiscovery: true } });
});
test.after(async () => {
  await vite.close();
});

const SESSION = {
  accessToken: 'old-access',
  refreshToken: 'old-refresh',
  tokenType: 'Bearer',
  expiresAtMs: 9_999_999_999_000,
  user: { id: 'u1', email: 'a@example.com', displayName: 'Asha', role: 'USER', status: 'ACTIVE' },
};

function clientRefusing(): AuthClient {
  const refuse = async () =>
    new Response(JSON.stringify({ status: 401, error: 'TOKEN_REVOKED', message: 'Revoked' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  const client = new AuthClient({ storage: null, fetchImpl: refuse as typeof fetch });
  client.setSession(SESSION as never);
  return client;
}

test('several refused requests report the end of the session once', async () => {
  const client = clientRefusing();
  let turnedOn = 0;
  let before = client.hasExpired();
  client.subscribe(() => {
    if (!before && client.hasExpired()) turnedOn += 1;
    before = client.hasExpired();
  });

  await Promise.allSettled(['/a', '/b', '/c', '/d'].map((path) => client.authorizedFetch(path)));
  assert.equal(client.getSession(), null);
  assert.equal(turnedOn, 1);

  client.acknowledgeExpired();
  await Promise.allSettled([client.authorizedFetch('/e')]);
  assert.equal(client.hasExpired(), false, 'it does not come back once it was closed');
});

test('signing in again or signing out does not say that the session expired', async () => {
  const client = clientRefusing();
  await Promise.allSettled([client.authorizedFetch('/a')]);
  assert.equal(client.hasExpired(), true);
  client.setSession(SESSION as never);
  assert.equal(client.hasExpired(), false);
  client.setSession(null);
  assert.equal(client.hasExpired(), false);
});

test('the session dialog leads to sign-in and back to the page that was open', async () => {
  const { SessionExpiredDialog } = await vite.ssrLoadModule('/src/app/SessionExpiredDialog.tsx');
  const { AuthContext } = await vite.ssrLoadModule('/src/shared/auth/authContext.ts');
  const { RouterContext } = await vite.ssrLoadModule('/src/app/routerContext.ts');

  const open = (currentPath: string) => {
    const calls: string[] = [];
    let element: React.ReactElement<{ onClose: () => void }> | null = null;
    function Probe() {
      element = SessionExpiredDialog();
      return null;
    }
    renderToStaticMarkup(
      React.createElement(
        AuthContext.Provider,
        {
          value: {
            sessionExpired: true,
            acknowledgeSessionExpired: () => calls.push('closed'),
            rememberDestination: (path: string) => calls.push(`remember ${path}`),
          },
        },
        React.createElement(
          RouterContext.Provider,
          { value: { currentPath, navigate: (path: string) => calls.push(`go ${path}`), back: noop } },
          React.createElement(Probe),
        ),
      ),
    );
    (element as React.ReactElement<{ onClose: () => void }> | null)?.props.onClose();
    return calls;
  };

  assert.deepEqual(open('/groups/g1/chat'), ['remember /groups/g1/chat', 'closed', 'go /login']);
  assert.deepEqual(open('/admin/reports'), ['remember /admin/reports', 'closed', 'go /admin/login']);
  assert.deepEqual(open('/login'), [], 'nothing is shown on the sign-in page');
});

/** Finds an element by the name of its component in what a component returned. */
function findElement(node: unknown, name: string): React.ReactElement<Record<string, unknown>> | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findElement(child, name);
      if (found) return found;
    }
    return null;
  }
  if (!React.isValidElement<Record<string, unknown>>(node)) return null;
  if (typeof node.type === 'function' && node.type.name === name) return node;
  return findElement(node.props.children, name);
}

test('a created group opens straight away', async () => {
  const { GroupSidebar } = await vite.ssrLoadModule('/src/features/groups/GroupSidebar.tsx');
  const { ExploreFriendsPage } = await vite.ssrLoadModule('/src/features/contacts/ExploreFriendsPage.tsx');
  const { AuthProvider } = await vite.ssrLoadModule('/src/shared/auth/index.ts');
  const { NotificationsContext } = await vite.ssrLoadModule('/src/features/notifications/notificationsContext.ts');

  for (const page of [GroupSidebar, ExploreFriendsPage]) {
    const opened: string[] = [];
    let tree: unknown = null;
    function Probe() {
      tree = page({ currentPath: '/groups', navItems: [], isNewUserEmptyState: true, onNavigate: (path: string) => opened.push(path) });
      return null;
    }
    renderToStaticMarkup(
      React.createElement(
        AuthProvider,
        { client: new AuthClient({ storage: null }), initialSession: null },
        React.createElement(NotificationsContext.Provider, { value: { notifications: [], unreadCount: 0 } }, React.createElement(Probe)),
      ),
    );
    const form = findElement(tree, 'GroupFormModal');
    assert.ok(form, `${page.name} has the create form`);
    (form.props.onSaved as (group: { id: string }) => void)({ id: 'g 1' });
    assert.deepEqual(opened, ['/groups/g%201/chat']);
  }
});

test('the invite card offers a link and members, and uses a link that still works', async () => {
  const { InvitePeopleCard } = await vite.ssrLoadModule('/src/features/groups/InvitePeopleCard.tsx');
  const { ToastProvider } = await vite.ssrLoadModule('/src/components/ui/index.ts');
  const html = renderToStaticMarkup(
    React.createElement(
      ToastProvider,
      null,
      React.createElement(InvitePeopleCard, { client: {}, groupId: 'g', invites: [], onCreated: noop, onAddMembers: noop }),
    ),
  );
  for (const text of ['Invite people', 'Copy link', 'Add members']) assert.match(html, new RegExp(text));

  const now = Date.parse('2026-12-31T10:00:00Z');
  const invite = (id: string, change: Partial<InviteDto>) =>
    ({ id, channel: 'LINK', status: 'PENDING', expiresAt: '2027-01-02T10:00:00Z', ...change }) as InviteDto;
  const old = invite('old', { expiresAt: '2026-12-30T10:00:00Z' });
  const revoked = invite('revoked', { status: 'REVOKED' as InviteDto['status'] });
  assert.equal(usableInviteLink([old, revoked, invite('ok', {})], now)?.id, 'ok');
  assert.equal(usableInviteLink([old, revoked], now), undefined);
});
