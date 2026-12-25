import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer, type ViteDevServer } from 'vite';
import type { AuthSession } from '../src/shared/auth/index.ts';
import { hasNewMessageToHear } from '../src/features/groups/useMessageSound.ts';
import type { GroupPreviews } from '../src/features/groups/groupPreviews.ts';
import type { ChatMessageDto } from '../src/features/chat/index.ts';
import { createPreference } from '../src/shared/preferences/index.ts';

const ME = '11111111-1111-4111-8111-111111111111';
const session = (role: 'USER' | 'ADMIN'): AuthSession => ({
  accessToken: 'header.payload.sig', refreshToken: 'secret-refresh', tokenType: 'Bearer', expiresAtMs: Date.UTC(2030, 0, 1),
  user: {
    id: ME, name: 'Riya Patel', email: 'riya@example.com', phone: '+919876543210', region: 'in-south', orgId: 'org-alpha',
    role, status: 'ACTIVE', avatarUrl: null, createdAt: '2026-12-20T10:00:00Z',
  },
});

let vite: ViteDevServer;
test.before(async () => {
  vite = await createServer({
    server: { middlewareMode: true, hmr: false }, appType: 'custom', optimizeDeps: { noDiscovery: true },
  });
});
test.after(async () => {
  await vite.close();
});

async function render(section?: string, role: 'USER' | 'ADMIN' = 'USER'): Promise<string> {
  const { AuthClient, AuthProvider } = await vite.ssrLoadModule('/src/shared/auth/index.ts');
  const { ToastProvider } = await vite.ssrLoadModule('/src/components/ui/index.ts');
  const { SettingsPage } = await vite.ssrLoadModule('/src/features/settings/index.ts');
  return renderToStaticMarkup(
    React.createElement(ToastProvider, null,
      React.createElement(AuthProvider, { client: new AuthClient({ storage: null }), initialSession: session(role) },
        React.createElement(SettingsPage, { section, onNavigate: () => undefined }))),
  );
}

test('settings open with who you are, the menu and sign out last, without debug details', async () => {
  const html = await render();
  const order = ['Riya Patel', 'online', '+919876543210', 'riya@example.com', 'My Profile', 'Appearance', 'Privacy and Security',
    'Notifications and Sounds', 'Data and Storage', 'Language', 'Help', 'Sign out'];
  let at = -1;
  for (const text of order) {
    const next = html.indexOf(text, at + 1);
    assert.ok(next > at, `${text} comes next`);
    at = next;
  }
  assert.match(html, /aria-label="(Add a|Change) photo"/);
  assert.doesNotMatch(html, /Expires|APISIX|Refresh session|header\.payload|secret-refresh|org-alpha/);
});

test('only admins see the admin portal', async () => {
  assert.doesNotMatch(await render(), /Admin portal/);
  assert.match(await render(undefined, 'ADMIN'), /Admin portal/);
});

test('every section renders; language is English only and help shows the version', async () => {
  const { SETTINGS_SECTIONS } = await vite.ssrLoadModule('/src/features/settings/index.ts');
  for (const { id } of SETTINGS_SECTIONS) assert.ok((await render(id)).length > 100, id);
  assert.match(await render('language'), /English[\s\S]*The only language for now/);
  assert.match(await render('help'), /Version (\d+\.\d+\.\d+|development)/);
  assert.match(await render('notifications'), /Message sounds/);
  assert.match(await render('privacy'), /Blocked users[\s\S]*Change password/);
});

test('settings have their own addresses; the old account address still works', async () => {
  const { matchRoute } = await vite.ssrLoadModule('/src/app/routes.tsx');
  assert.equal(matchRoute('/settings').route.label, 'Settings');
  assert.equal(matchRoute('/account').route.label, 'Settings');
  assert.equal(matchRoute('/settings/privacy').route.label, 'Privacy and Security');
  assert.equal(matchRoute('/settings/privacy').route.requiresAuth, true);
  assert.equal(matchRoute('/settings/nothing'), undefined);
});

test('a preference is kept, checked and announced', () => {
  const store = new Map<string, string>([['k', 'nonsense']]);
  const storage = () => ({ getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) });
  const make = () => createPreference<'a' | 'b'>('k', ['a', 'b'], 'a', storage);
  const first = make();
  assert.equal(first.get(), 'a', 'an unknown value is ignored');
  let calls = 0;
  const stop = first.subscribe(() => (calls += 1));
  first.set('b');
  stop();
  first.set('b');
  assert.equal(calls, 1);
  assert.equal(make().get(), 'b');
});

test('a message is heard once, unless it is yours, muted, or in the open chat', () => {
  const last = (messageId: string, over: Partial<ChatMessageDto> = {}): GroupPreviews => ({
    g: {
      unread: 1,
      last: {
        messageId, groupId: 'g', senderId: 'ravi', type: 'TEXT', body: 'hi', deleted: false,
        createdAt: `2026-12-26T10:00:0${messageId}Z`, ...over,
      },
    },
  });
  const heard = (before: GroupPreviews, after: GroupPreviews, over: { openGroupId?: string; muted?: boolean } = {}) =>
    hasNewMessageToHear(before, after, {
      userId: ME, openGroupId: over.openGroupId,
      settings: new Map([['g', { groupId: 'g', muted: over.muted ?? false, archived: false }]]) as never,
    });
  assert.equal(heard(last('1'), last('2')), true);
  assert.equal(heard({ g: { unread: 0, last: null } }, last('1')), true, 'the first message of a group');
  assert.equal(heard({}, last('1')), false, 'the list was just loaded');
  assert.equal(heard(last('2'), last('2')), false);
  assert.equal(heard(last('2'), last('1')), false, 'the newest one was deleted');
  assert.equal(heard(last('1'), last('2', { senderId: ME })), false);
  assert.equal(heard(last('1'), last('2', { type: 'SYSTEM' })), false);
  assert.equal(heard(last('1'), last('2'), { muted: true }), false);
  assert.equal(heard(last('1'), last('2'), { openGroupId: 'g' }), false);
});
