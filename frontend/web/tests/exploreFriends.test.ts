import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer, type ViteDevServer } from 'vite';

let vite: ViteDevServer;
test.before(async () => {
  vite = await createServer({ server: { middlewareMode: true }, appType: 'custom', optimizeDeps: { noDiscovery: true } });
});
test.after(async () => {
  await vite.close();
});

test('renders Explore your friends, create your first group heading with Email/Phone pills', async () => {
  const { ExploreFriendsView } = await vite.ssrLoadModule('/src/features/contacts/ExploreFriendsPage.tsx');
  const html = renderToStaticMarkup(React.createElement(ExploreFriendsView, {
    mode: 'email',
    query: '',
    searching: false,
    error: null,
    result: null,
    isNewUserEmptyState: true,
    onModeChange: () => undefined,
    onQueryChange: () => undefined,
    onSubmit: (e: { preventDefault: () => void }) => e.preventDefault(),
    onCreateGroup: () => undefined,
    onOpenInvites: () => undefined,
  }));
  assert.match(html, /cu-explore-avatars/);
  assert.match(html, /Explore your friends, create your first group\./);
  assert.match(html, /Email/);
  assert.match(html, /Phone Number/);
  assert.match(html, /Enter friend&#x27;s email/);
  assert.match(html, /Search Friend/);
});

test('renders matched friend card with Send Invite and sent confirmation state', async () => {
  const { ExploreFriendsView } = await vite.ssrLoadModule('/src/features/contacts/ExploreFriendsPage.tsx');
  const foundHtml = renderToStaticMarkup(React.createElement(ExploreFriendsView, {
    mode: 'phone',
    query: '+919876543210',
    searching: false,
    error: null,
    currentUserId: 'me',
    inviteGroupName: 'Me & Priya',
    result: {
      id: 'friend-1',
      name: 'Priya Nair',
      avatarUrl: null,
      region: 'in-south',
      orgId: null,
      status: 'ACTIVE',
    },
    onModeChange: () => undefined,
    onQueryChange: () => undefined,
    onInviteGroupNameChange: () => undefined,
    onSendInvite: () => undefined,
    onSubmit: (e: { preventDefault: () => void }) => e.preventDefault(),
  }));
  assert.match(foundHtml, /Priya Nair/);
  assert.match(foundHtml, /Send Invite/);
  assert.match(foundHtml, /Me &amp; Priya/);

  const sentHtml = renderToStaticMarkup(React.createElement(ExploreFriendsView, {
    mode: 'email',
    query: 'priya@example.com',
    searching: false,
    error: null,
    currentUserId: 'me',
    sentInvite: { groupId: 'g-1', groupName: 'Me & Priya', friendName: 'Priya Nair', token: 'tok-123' },
    result: {
      id: 'friend-1',
      name: 'Priya Nair',
      avatarUrl: null,
      region: 'in-south',
      orgId: null,
      status: 'ACTIVE',
    },
    onModeChange: () => undefined,
    onQueryChange: () => undefined,
    onOpenSentGroup: () => undefined,
    onSubmit: (e: { preventDefault: () => void }) => e.preventDefault(),
  }));
  assert.match(sentHtml, /Invite request sent to Priya Nair/);
  assert.match(sentHtml, /Open group/);
});
