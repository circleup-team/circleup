import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer, type ViteDevServer } from 'vite';
import type { ContactDto } from '../src/features/groups/types.ts';

const noop = () => undefined;

const CONTACTS: ContactDto[] = [
  {
    userId: '11111111-1111-4111-8111-111111111111',
    displayName: 'Asha Menon',
    sharedGroupCount: 2,
    primarySharedGroupId: 'aaaa1111-1111-4111-8111-111111111111',
    primarySharedGroupName: 'Goa Trip',
  },
  {
    userId: '22222222-2222-4222-8222-222222222222',
    displayName: 'Ravi Kumar',
    sharedGroupCount: 1,
    primarySharedGroupId: 'bbbb2222-2222-4222-8222-222222222222',
    primarySharedGroupName: 'Book Club',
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

test('ContactsPage renders shared contacts, actions, and empty state', async () => {
  const { ContactsPage, filterContacts, sharedGroupSubtitle } = await vite.ssrLoadModule(
    '/src/features/contacts/index.ts',
  );
  const { ToastProvider } = await vite.ssrLoadModule('/src/components/ui/index.ts');
  const { AuthClient, AuthProvider } = await vite.ssrLoadModule('/src/shared/auth/index.ts');

  const wrap = (contacts: ContactDto[]) =>
    renderToStaticMarkup(
      React.createElement(
        ToastProvider,
        null,
        React.createElement(
          AuthProvider,
          { client: new AuthClient(), initialSession: null },
          React.createElement(ContactsPage, { onNavigate: noop, initialContacts: contacts }),
        ),
      ),
    );

  const filled = wrap(CONTACTS);
  assert.match(filled, /Asha Menon/);
  assert.match(filled, /2 shared groups · Goa Trip/);
  assert.match(filled, /Ravi Kumar/);
  assert.match(filled, /1 shared group · Book Club/);
  assert.match(filled, /Search contacts/);
  assert.match(filled, />Chat</);
  assert.match(filled, />Call</);

  const empty = wrap([]);
  assert.match(empty, /No contacts yet/);
  assert.match(empty, /Join a group to see contacts/);

  assert.deepEqual(filterContacts(CONTACTS, 'asha').map((c: ContactDto) => c.displayName), ['Asha Menon']);
  assert.deepEqual(filterContacts(CONTACTS, 'book').map((c: ContactDto) => c.displayName), ['Ravi Kumar']);
  assert.equal(sharedGroupSubtitle(CONTACTS[0]!), '2 shared groups · Goa Trip');
});

test('contacts route is registered in NAV_ITEMS and groupsClient calls /api/groups/contacts', async () => {
  const { matchRoute, NAV_ITEMS } = await vite.ssrLoadModule('/src/app/routes.tsx');
  const { createGroupsClient } = await vite.ssrLoadModule('/src/features/groups/groupsClient.ts');

  const route = matchRoute('/contacts');
  assert.equal(route?.route.id, 'contacts');
  assert.equal(route?.route.requiresAuth, true);
  assert.equal(route?.route.showInNav, true);
  assert.ok(NAV_ITEMS.some((item: { path: string }) => item.path === '/contacts'));

  let requestedUrl = '';
  const fakeFetch = async (url: string) => {
    requestedUrl = url;
    return new Response(JSON.stringify(CONTACTS), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  const client = createGroupsClient(fakeFetch, 'https://localhost:9443/api/v1');
  const res = await client.listContacts();
  assert.equal(requestedUrl, 'https://localhost:9443/api/groups/contacts');
  assert.equal(res.length, 2);
});
